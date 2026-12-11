/**
 * Pure TypeScript Matroska (.mkv) -> fMP4 (CMAF) / Apple HLS v7 on-the-fly remuxer.
 *
 * Designed for Cloudflare Workers (zero transcoding, minimal memory, stateless segment generation)
 * so Apple Safari on iPhone, iPad, and macOS can natively play MKV streams via HLS fMP4.
 *
 * Supported Video Codecs:
 *   - V_MPEG4/ISO/AVC   -> avc1 + avcC
 *   - V_MPEGH/ISO/HEVC  -> hvc1 + hvcC  (hvc1 required by Apple AVFoundation)
 *   - V_AV1             -> av01 + av1C
 *
 * Supported Audio Codecs (Safari-compatible):
 *   - A_AAC*            -> mp4a + esds
 *   - A_EAC3            -> ec-3 + dec3
 *   - A_AC3             -> ac-3 + dac3
 *   - A_FLAC            -> fLaC + dfLa
 *   - A_OPUS            -> Opus + dOps
 *   - A_MPEG/L3         -> mp4a + esds (objectType 0x6B)
 */

export interface MkvVideoTrack {
  trackNumber: number;
  codecId: string;
  fourcc: 'avc1' | 'hvc1' | 'av01';
  codecPrivate?: Uint8Array;
  defaultDurationNs?: number;
  width: number;
  height: number;
  displayWidth?: number;
  displayHeight?: number;
  headerStripBytes?: Uint8Array;
  isDefault: boolean;
}

export interface MkvAudioTrack {
  trackNumber: number;
  codecId: string;
  fourcc: 'mp4a' | 'ec-3' | 'ac-3' | 'fLaC' | 'Opus' | null;
  safariSupported: boolean;
  codecLabel: string;
  codecPrivate?: Uint8Array;
  defaultDurationNs?: number;
  codecDelayNs?: number;
  sampleRate: number;
  channels: number;
  bitDepth?: number;
  languageCode: string; // 3-letter ISO-639-2
  name: string;
  headerStripBytes?: Uint8Array;
  isDefault: boolean;
  unsupportedCompression?: boolean;
}

export interface MkvCuePoint {
  timeSec: number;
  clusterOffset: number; // absolute file byte offset
}

export interface MkvHeaderScan {
  segmentDataOffset: number;
  timestampScale: number; // ns per tick (default 1_000_000)
  durationSec: number;
  videoTracks: MkvVideoTrack[];
  audioTracks: MkvAudioTrack[];
  cues: MkvCuePoint[];
  seekInfoOffset?: number;
  seekTracksOffset?: number;
  seekCuesOffset?: number;
  firstClusterOffset?: number;
  cuesFileOffset?: number;
}

export interface MkvSegmentPlanItem {
  seq: number;
  startByte: number;
  endByte: number; // inclusive
  startTimeSec: number;
  durationSec: number;
  nextTimeSec: number;
}

export interface ExtractedSample {
  data: Uint8Array;
  ptsNs: number;
  keyframe: boolean;
  durationNs?: number;
}

const VIDEO_TIMESCALE = 90_000;

// ─── EBML Low-Level Primitives ────────────────────────────────────────────────

interface EbmlHeader {
  id: number;
  size: number; // -1 if unknown size
  dataOffset: number;
  nextOffset: number;
}

function readEbmlId(buf: Uint8Array, pos: number): { id: number; len: number } | null {
  if (pos >= buf.length) return null;
  const first = buf[pos];
  if (first === 0) return null;
  let mask = 0x80;
  let len = 1;
  while (len <= 4 && (first & mask) === 0) {
    mask >>= 1;
    len += 1;
  }
  if (len > 4 || pos + len > buf.length) return null;
  let id = 0;
  for (let i = 0; i < len; i += 1) {
    id = id * 256 + buf[pos + i];
  }
  return { id, len };
}

function readEbmlVint(buf: Uint8Array, pos: number): { value: number; len: number; unknown: boolean } | null {
  if (pos >= buf.length) return null;
  const first = buf[pos];
  if (first === 0) return null;
  let mask = 0x80;
  let len = 1;
  while (len <= 8 && (first & mask) === 0) {
    mask >>= 1;
    len += 1;
  }
  if (len > 8 || pos + len > buf.length) return null;

  const firstPayload = first & (mask - 1);
  let val = firstPayload;
  let allOnes = firstPayload === mask - 1;
  for (let i = 1; i < len; i += 1) {
    const b = buf[pos + i];
    if (b !== 0xff) allOnes = false;
    val = val * 256 + b;
  }
  return { value: allOnes ? -1 : val, len, unknown: allOnes };
}

function readSignedEbmlVint(buf: Uint8Array, pos: number): { value: number; len: number } | null {
  const raw = readEbmlVint(buf, pos);
  if (!raw) return null;
  // Bias is (2^(7*len - 1)) - 1
  const bias = Math.pow(2, 7 * raw.len - 1) - 1;
  return { value: raw.value - bias, len: raw.len };
}

function readEbmlElement(buf: Uint8Array, pos: number, limit: number): EbmlHeader | null {
  if (pos >= limit) return null;
  const idRes = readEbmlId(buf, pos);
  if (!idRes) return null;
  const szRes = readEbmlVint(buf, pos + idRes.len);
  if (!szRes) return null;
  const dataOffset = pos + idRes.len + szRes.len;
  const nextOffset = szRes.unknown ? limit : Math.min(limit, dataOffset + szRes.value);
  return {
    id: idRes.id,
    size: szRes.value,
    dataOffset,
    nextOffset,
  };
}

function readUintBE(buf: Uint8Array, start: number, len: number): number {
  let val = 0;
  for (let i = 0; i < len; i += 1) {
    val = val * 256 + buf[start + i];
  }
  return val;
}

function readFloatBE(buf: Uint8Array, start: number, len: number): number {
  const view = new DataView(buf.buffer, buf.byteOffset + start, len);
  if (len === 4) return view.getFloat32(0, false);
  if (len === 8) return view.getFloat64(0, false);
  return 0;
}

function readAscii(buf: Uint8Array, start: number, len: number): string {
  let end = start + len;
  while (end > start && buf[end - 1] === 0) end -= 1;
  let s = '';
  for (let i = start; i < end; i += 1) s += String.fromCharCode(buf[i]);
  return s;
}

function readUtf8(buf: Uint8Array, start: number, len: number): string {
  let end = start + len;
  while (end > start && buf[end - 1] === 0) end -= 1;
  return new TextDecoder('utf-8').decode(buf.subarray(start, end));
}

// ─── Codec Classification ─────────────────────────────────────────────────────

function mapVideoCodec(codecId: string): MkvVideoTrack['fourcc'] | null {
  const upper = codecId.toUpperCase();
  if (upper === 'V_MPEG4/ISO/AVC') return 'avc1';
  if (upper === 'V_MPEGH/ISO/HEVC') return 'hvc1';
  if (upper === 'V_AV1') return 'av01';
  return null;
}

function mapAudioCodec(codecId: string): {
  fourcc: MkvAudioTrack['fourcc'];
  safariSupported: boolean;
  label: string;
} {
  const upper = codecId.toUpperCase();
  if (upper.startsWith('A_AAC')) return { fourcc: 'mp4a', safariSupported: true, label: 'AAC' };
  if (upper === 'A_EAC3') return { fourcc: 'ec-3', safariSupported: true, label: 'E-AC-3' };
  if (upper === 'A_AC3') return { fourcc: 'ac-3', safariSupported: true, label: 'AC-3' };
  if (upper === 'A_FLAC') return { fourcc: 'fLaC', safariSupported: true, label: 'FLAC' };
  if (upper === 'A_OPUS') return { fourcc: 'Opus', safariSupported: true, label: 'Opus' };
  if (upper === 'A_MPEG/L3') return { fourcc: 'mp4a', safariSupported: true, label: 'MP3' };
  if (upper === 'A_TRUEHD') return { fourcc: null, safariSupported: false, label: 'TrueHD' };
  if (upper.startsWith('A_DTS')) return { fourcc: null, safariSupported: false, label: 'DTS' };
  if (upper.startsWith('A_PCM')) return { fourcc: null, safariSupported: false, label: 'PCM' };
  if (upper === 'A_VORBIS') return { fourcc: null, safariSupported: false, label: 'Vorbis' };
  return { fourcc: null, safariSupported: false, label: codecId.replace(/^A_/, '') };
}

function normalizeIso3Lang(raw?: string): string {
  const clean = (raw || '').trim().toLowerCase().split(/[-_]/)[0];
  if (!clean) return 'und';
  const map2to3: Record<string, string> = {
    en: 'eng',
    ja: 'jpn',
    jp: 'jpn',
    ko: 'kor',
    es: 'spa',
    fr: 'fra',
    de: 'deu',
    it: 'ita',
    pt: 'por',
    ru: 'rus',
    zh: 'zho',
    ar: 'ara',
    hi: 'hin',
    tr: 'tur',
    pl: 'pol',
    nl: 'nld',
    sv: 'swe',
    th: 'tha',
    vi: 'vie',
    id: 'ind',
  };
  if (clean.length === 2 && map2to3[clean]) return map2to3[clean];
  if (clean.length === 3 && /^[a-z]{3}$/.test(clean)) return clean;
  return 'und';
}

// ─── MKV Section Parsers ──────────────────────────────────────────────────────

function parseSeekHeadSection(
  buf: Uint8Array,
  start: number,
  end: number,
  segmentDataOffset: number,
  out: Partial<Pick<MkvHeaderScan, 'seekInfoOffset' | 'seekTracksOffset' | 'seekCuesOffset'>>,
): void {
  let pos = start;
  while (pos < end) {
    const el = readEbmlElement(buf, pos, end);
    if (!el || el.nextOffset <= pos) break;
    if (el.id === 0x4dbb) {
      // Seek
      let sPos = el.dataOffset;
      let seekId = 0;
      let seekRelPos = -1;
      while (sPos < el.nextOffset) {
        const sub = readEbmlElement(buf, sPos, el.nextOffset);
        if (!sub || sub.nextOffset <= sPos) break;
        if (sub.id === 0x53ab) {
          seekId = readUintBE(buf, sub.dataOffset, sub.nextOffset - sub.dataOffset);
        } else if (sub.id === 0x53ac) {
          seekRelPos = readUintBE(buf, sub.dataOffset, sub.nextOffset - sub.dataOffset);
        }
        sPos = sub.nextOffset;
      }
      if (seekRelPos >= 0) {
        const abs = segmentDataOffset + seekRelPos;
        if (seekId === 0x1549a966 && out.seekInfoOffset === undefined) out.seekInfoOffset = abs;
        else if (seekId === 0x1654ae6b && out.seekTracksOffset === undefined) out.seekTracksOffset = abs;
        else if (seekId === 0x1c53bb6b && out.seekCuesOffset === undefined) out.seekCuesOffset = abs;
      }
    }
    pos = el.nextOffset;
  }
}

export function parseInfoSection(
  buf: Uint8Array,
  start: number,
  end: number,
): { timestampScale: number; durationTicks: number } {
  let timestampScale = 1_000_000;
  let durationTicks = 0;
  let pos = start;
  while (pos < end) {
    const el = readEbmlElement(buf, pos, end);
    if (!el || el.nextOffset <= pos) break;
    const len = el.nextOffset - el.dataOffset;
    if (el.id === 0x2ad7b1 && len > 0 && len <= 8) {
      timestampScale = readUintBE(buf, el.dataOffset, len) || 1_000_000;
    } else if (el.id === 0x4489 && (len === 4 || len === 8)) {
      durationTicks = readFloatBE(buf, el.dataOffset, len);
    }
    pos = el.nextOffset;
  }
  return { timestampScale, durationTicks };
}

export function parseTracksSection(
  buf: Uint8Array,
  start: number,
  end: number,
): { videoTracks: MkvVideoTrack[]; audioTracks: MkvAudioTrack[] } {
  const videoTracks: MkvVideoTrack[] = [];
  const audioTracks: MkvAudioTrack[] = [];

  let pos = start;
  while (pos < end) {
    const entry = readEbmlElement(buf, pos, end);
    if (!entry || entry.nextOffset <= pos) break;
    if (entry.id === 0xae) {
      let trackNumber = 0;
      let trackType = 0;
      let isDefault = true; // Matroska default for FlagDefault is 1
      let defaultDurationNs: number | undefined;
      let codecDelayNs: number | undefined;
      let codecId = '';
      let codecPrivate: Uint8Array | undefined;
      let language = '';
      let name = '';
      let width = 0;
      let height = 0;
      let displayWidth: number | undefined;
      let displayHeight: number | undefined;
      let sampleRate = 48000;
      let outputSampleRate = 0;
      let channels = 2;
      let bitDepth: number | undefined;
      let headerStripBytes: Uint8Array | undefined;
      let unsupportedCompression = false;

      let p = entry.dataOffset;
      while (p < entry.nextOffset) {
        const sub = readEbmlElement(buf, p, entry.nextOffset);
        if (!sub || sub.nextOffset <= p) break;
        const len = sub.nextOffset - sub.dataOffset;
        switch (sub.id) {
          case 0xd7:
            trackNumber = readUintBE(buf, sub.dataOffset, len);
            break;
          case 0x83:
            trackType = readUintBE(buf, sub.dataOffset, len);
            break;
          case 0x88:
            isDefault = readUintBE(buf, sub.dataOffset, len) !== 0;
            break;
          case 0x23e383:
            defaultDurationNs = readUintBE(buf, sub.dataOffset, len);
            break;
          case 0x56aa:
            codecDelayNs = readUintBE(buf, sub.dataOffset, len);
            break;
          case 0x86:
            codecId = readAscii(buf, sub.dataOffset, len);
            break;
          case 0x63a2:
            codecPrivate = buf.slice(sub.dataOffset, sub.nextOffset);
            break;
          case 0x22b59c:
            if (!language) language = readAscii(buf, sub.dataOffset, len);
            break;
          case 0x22b59d:
            language = readUtf8(buf, sub.dataOffset, len);
            break;
          case 0x536e:
            name = readUtf8(buf, sub.dataOffset, len);
            break;
          case 0xe0: {
            // Video
            let vp = sub.dataOffset;
            while (vp < sub.nextOffset) {
              const ve = readEbmlElement(buf, vp, sub.nextOffset);
              if (!ve || ve.nextOffset <= vp) break;
              const vlen = ve.nextOffset - ve.dataOffset;
              if (ve.id === 0xb0) width = readUintBE(buf, ve.dataOffset, vlen);
              else if (ve.id === 0xba) height = readUintBE(buf, ve.dataOffset, vlen);
              else if (ve.id === 0x54b0) displayWidth = readUintBE(buf, ve.dataOffset, vlen);
              else if (ve.id === 0x54ba) displayHeight = readUintBE(buf, ve.dataOffset, vlen);
              vp = ve.nextOffset;
            }
            break;
          }
          case 0xe1: {
            // Audio
            let ap = sub.dataOffset;
            while (ap < sub.nextOffset) {
              const ae = readEbmlElement(buf, ap, sub.nextOffset);
              if (!ae || ae.nextOffset <= ap) break;
              const alen = ae.nextOffset - ae.dataOffset;
              if (ae.id === 0xb5 && (alen === 4 || alen === 8)) {
                sampleRate = Math.round(readFloatBE(buf, ae.dataOffset, alen));
              } else if (ae.id === 0x78b5 && (alen === 4 || alen === 8)) {
                outputSampleRate = Math.round(readFloatBE(buf, ae.dataOffset, alen));
              } else if (ae.id === 0x9f) {
                channels = readUintBE(buf, ae.dataOffset, alen);
              } else if (ae.id === 0x6264) {
                bitDepth = readUintBE(buf, ae.dataOffset, alen);
              }
              ap = ae.nextOffset;
            }
            break;
          }
          case 0x6d80: {
            // ContentEncodings -> ContentEncoding (0x6240) -> ContentCompression (0x5034)
            let ep = sub.dataOffset;
            while (ep < sub.nextOffset) {
              const enc = readEbmlElement(buf, ep, sub.nextOffset);
              if (!enc || enc.nextOffset <= ep) break;
              if (enc.id === 0x6240) {
                let cp = enc.dataOffset;
                while (cp < enc.nextOffset) {
                  const ce = readEbmlElement(buf, cp, enc.nextOffset);
                  if (!ce || ce.nextOffset <= cp) break;
                  if (ce.id === 0x5034) {
                    let algo = 0; // default zlib
                    let settings: Uint8Array | undefined;
                    let mp = ce.dataOffset;
                    while (mp < ce.nextOffset) {
                      const me = readEbmlElement(buf, mp, ce.nextOffset);
                      if (!me || me.nextOffset <= mp) break;
                      if (me.id === 0x4254) algo = readUintBE(buf, me.dataOffset, me.nextOffset - me.dataOffset);
                      else if (me.id === 0x4255) settings = buf.slice(me.dataOffset, me.nextOffset);
                      mp = me.nextOffset;
                    }
                    if (algo === 3 && settings && settings.length > 0) {
                      headerStripBytes = settings;
                    } else if (algo !== 3) {
                      unsupportedCompression = true;
                    }
                  }
                  cp = ce.nextOffset;
                }
              }
              ep = enc.nextOffset;
            }
            break;
          }
          default:
            break;
        }
        p = sub.nextOffset;
      }

      if (trackType === 1 && trackNumber > 0) {
        const fourcc = mapVideoCodec(codecId);
        if (fourcc && !unsupportedCompression) {
          videoTracks.push({
            trackNumber,
            codecId,
            fourcc,
            codecPrivate,
            defaultDurationNs,
            width: width || 1920,
            height: height || 1080,
            displayWidth,
            displayHeight,
            headerStripBytes,
            isDefault,
          });
        }
      } else if (trackType === 2 && trackNumber > 0) {
        const mapped = mapAudioCodec(codecId);
        audioTracks.push({
          trackNumber,
          codecId,
          fourcc: unsupportedCompression ? null : mapped.fourcc,
          safariSupported: !unsupportedCompression && mapped.safariSupported,
          codecLabel: mapped.label,
          codecPrivate,
          defaultDurationNs,
          codecDelayNs,
          sampleRate: outputSampleRate || sampleRate || 48000,
          channels: channels || 2,
          bitDepth,
          languageCode: normalizeIso3Lang(language),
          name,
          headerStripBytes,
          isDefault,
          unsupportedCompression,
        });
      }
    }
    pos = entry.nextOffset;
  }

  return { videoTracks, audioTracks };
}

export function parseCuesSection(
  buf: Uint8Array,
  start: number,
  end: number,
  segmentDataOffset: number,
  timestampScale: number,
  preferredVideoTrack?: number,
): MkvCuePoint[] {
  const byTrack: MkvCuePoint[] = [];
  const allPoints: MkvCuePoint[] = [];

  let pos = start;
  while (pos < end) {
    const cp = readEbmlElement(buf, pos, end);
    if (!cp || cp.nextOffset <= pos) break;
    if (cp.id === 0xbb) {
      // CuePoint
      let cueTimeTicks = -1;
      let matchedClusterRel = -1;
      let fallbackClusterRel = -1;
      let p = cp.dataOffset;
      while (p < cp.nextOffset) {
        const sub = readEbmlElement(buf, p, cp.nextOffset);
        if (!sub || sub.nextOffset <= p) break;
        if (sub.id === 0xb3) {
          cueTimeTicks = readUintBE(buf, sub.dataOffset, sub.nextOffset - sub.dataOffset);
        } else if (sub.id === 0xb7) {
          // CueTrackPositions
          let cueTrack = 0;
          let clusterRel = -1;
          let tp = sub.dataOffset;
          while (tp < sub.nextOffset) {
            const te = readEbmlElement(buf, tp, sub.nextOffset);
            if (!te || te.nextOffset <= tp) break;
            if (te.id === 0xf7) cueTrack = readUintBE(buf, te.dataOffset, te.nextOffset - te.dataOffset);
            else if (te.id === 0xf1) clusterRel = readUintBE(buf, te.dataOffset, te.nextOffset - te.dataOffset);
            tp = te.nextOffset;
          }
          if (clusterRel >= 0) {
            if (fallbackClusterRel < 0) fallbackClusterRel = clusterRel;
            if (preferredVideoTrack && cueTrack === preferredVideoTrack && matchedClusterRel < 0) {
              matchedClusterRel = clusterRel;
            }
          }
        }
        p = sub.nextOffset;
      }

      if (cueTimeTicks >= 0) {
        const timeSec = (cueTimeTicks * timestampScale) / 1e9;
        if (matchedClusterRel >= 0) {
          byTrack.push({ timeSec, clusterOffset: segmentDataOffset + matchedClusterRel });
        }
        if (fallbackClusterRel >= 0) {
          allPoints.push({ timeSec, clusterOffset: segmentDataOffset + fallbackClusterRel });
        }
      }
    }
    pos = cp.nextOffset;
  }

  const chosen = byTrack.length > 0 ? byTrack : allPoints;
  chosen.sort((a, b) => a.clusterOffset - b.clusterOffset || a.timeSec - b.timeSec);

  // Deduplicate by clusterOffset (keep earliest timeSec for a given cluster)
  const deduped: MkvCuePoint[] = [];
  for (const pt of chosen) {
    if (deduped.length === 0 || deduped[deduped.length - 1].clusterOffset !== pt.clusterOffset) {
      deduped.push(pt);
    }
  }
  return deduped;
}

/**
 * Parses the initial MKV buffer (starting at byte 0) to extract Segment offset,
 * SeekHead offsets, Info, Tracks, first Cluster offset, and any inline Cues.
 */
export function scanMkvHead(buf: Uint8Array): MkvHeaderScan | null {
  if (buf.length < 16) return null;
  // Must start with EBML header 0x1A45DFA3
  if (buf[0] !== 0x1a || buf[1] !== 0x45 || buf[2] !== 0xdf || buf[3] !== 0xa3) {
    return null;
  }

  const ebml = readEbmlElement(buf, 0, buf.length);
  if (!ebml || ebml.id !== 0x1a45dfa3) return null;

  const seg = readEbmlElement(buf, ebml.nextOffset, buf.length);
  if (!seg || seg.id !== 0x18538067) return null;

  const segmentDataOffset = seg.dataOffset;
  let timestampScale = 1_000_000;
  let durationTicks = 0;
  let videoTracks: MkvVideoTrack[] = [];
  let audioTracks: MkvAudioTrack[] = [];
  let cues: MkvCuePoint[] = [];
  let firstClusterOffset: number | undefined;
  let cuesFileOffset: number | undefined;
  const seeks: Partial<Pick<MkvHeaderScan, 'seekInfoOffset' | 'seekTracksOffset' | 'seekCuesOffset'>> = {};

  let pos = seg.dataOffset;
  while (pos < buf.length) {
    const el = readEbmlElement(buf, pos, buf.length);
    if (!el || el.nextOffset <= pos) break;
    const isComplete = el.size >= 0 && el.dataOffset + el.size <= buf.length;

    if (el.id === 0x114d9b74 && isComplete) {
      parseSeekHeadSection(buf, el.dataOffset, el.nextOffset, segmentDataOffset, seeks);
    } else if (el.id === 0x1549a966 && isComplete) {
      const info = parseInfoSection(buf, el.dataOffset, el.nextOffset);
      timestampScale = info.timestampScale;
      durationTicks = info.durationTicks;
    } else if (el.id === 0x1654ae6b && isComplete) {
      const parsed = parseTracksSection(buf, el.dataOffset, el.nextOffset);
      videoTracks = parsed.videoTracks;
      audioTracks = parsed.audioTracks;
    } else if (el.id === 0x1c53bb6b) {
      cuesFileOffset = pos;
      if (isComplete) {
        cues = parseCuesSection(
          buf,
          el.dataOffset,
          el.nextOffset,
          segmentDataOffset,
          timestampScale,
          videoTracks[0]?.trackNumber,
        );
      }
    } else if (el.id === 0x1f43b675) {
      if (firstClusterOffset === undefined) {
        firstClusterOffset = pos;
      }
      // Once we hit Clusters in the head buffer, stop scanning forward
      break;
    }

    if (!isComplete) break;
    pos = el.nextOffset;
  }

  return {
    segmentDataOffset,
    timestampScale,
    durationSec: durationTicks > 0 ? (durationTicks * timestampScale) / 1e9 : 0,
    videoTracks,
    audioTracks,
    cues,
    seekInfoOffset: seeks.seekInfoOffset,
    seekTracksOffset: seeks.seekTracksOffset,
    seekCuesOffset: seeks.seekCuesOffset,
    firstClusterOffset,
    cuesFileOffset,
  };
}

/**
 * Finds and parses a standalone EBML element (Info, Tracks, or Cues) inside a fetched Range slice.
 */
export function findEbmlElementInSlice(buf: Uint8Array, targetId: number): EbmlHeader | null {
  // Fast check at byte 0 first
  const direct = readEbmlElement(buf, 0, buf.length);
  if (direct && direct.id === targetId) return direct;

  // Otherwise scan for the 4-byte element ID signature
  const b0 = (targetId >>> 24) & 0xff;
  const b1 = (targetId >>> 16) & 0xff;
  const b2 = (targetId >>> 8) & 0xff;
  const b3 = targetId & 0xff;
  for (let i = 0; i <= buf.length - 6; i += 1) {
    if (buf[i] === b0 && buf[i + 1] === b1 && buf[i + 2] === b2 && buf[i + 3] === b3) {
      const el = readEbmlElement(buf, i, buf.length);
      if (el && el.id === targetId && el.size > 0) return el;
    }
  }
  return null;
}

// ─── Track Selection & Segment Planning ───────────────────────────────────────

export function selectRemuxTracks(
  scan: MkvHeaderScan,
  requestedAudioTrackNumber?: number,
): {
  video: MkvVideoTrack | null;
  audio: MkvAudioTrack | null;
  audioWarning?: string;
} {
  const video = scan.videoTracks.find((t) => t.isDefault) || scan.videoTracks[0] || null;
  if (scan.audioTracks.length === 0) {
    return { video, audio: null };
  }

  const audioRank = (t: MkvAudioTrack): number => {
    if (!t.safariSupported) return -1;
    switch (t.fourcc) {
      case 'mp4a':
        return t.codecLabel === 'AAC' ? 60 : 30;
      case 'ec-3':
        return 55;
      case 'ac-3':
        return 50;
      case 'fLaC':
        return 45;
      case 'Opus':
        return 40;
      default:
        return 10;
    }
  };

  if (requestedAudioTrackNumber && requestedAudioTrackNumber > 0) {
    const req = scan.audioTracks.find((t) => t.trackNumber === requestedAudioTrackNumber);
    if (req) {
      if (req.safariSupported) {
        return { video, audio: req };
      }
      // Requested track is unsupported (e.g. TrueHD/DTS); fallback to best compatible track with warning
      const fallback = [...scan.audioTracks]
        .filter((t) => t.safariSupported)
        .sort((a, b) => (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0) || audioRank(b) - audioRank(a))[0];
      if (fallback) {
        return {
          video,
          audio: fallback,
          audioWarning: `Track ${req.trackNumber} (${req.codecLabel}) is unsupported in Safari; using ${fallback.codecLabel} instead.`,
        };
      }
      return {
        video,
        audio: null,
        audioWarning: `Audio codec ${req.codecLabel} is not natively supported by Safari (video-only remux).`,
      };
    }
  }

  // Prefer default track if Safari-supported, otherwise highest-ranked Safari-supported track
  const defAudio = scan.audioTracks.find((t) => t.isDefault && t.safariSupported);
  if (defAudio) return { video, audio: defAudio };

  const best = [...scan.audioTracks]
    .filter((t) => t.safariSupported)
    .sort((a, b) => audioRank(b) - audioRank(a))[0];
  if (best) {
    const origDef = scan.audioTracks.find((t) => t.isDefault);
    return {
      video,
      audio: best,
      ...(origDef && !origDef.safariSupported
        ? {
            audioWarning: `Default audio (${origDef.codecLabel}) is unsupported in Safari; auto-selected ${best.codecLabel}.`,
          }
        : {}),
    };
  }

  const first = scan.audioTracks[0];
  return {
    video,
    audio: null,
    audioWarning: `Audio codec (${first.codecLabel}) is not natively supported by Safari. Video will play muted — switch to an AAC/E-AC-3/AC-3 source for audio.`,
  };
}

export function buildSegmentPlan(
  scan: MkvHeaderScan,
  totalFileSize: number,
  targetDurationSec = 5.0,
  maxSegmentBytes = 12 * 1024 * 1024,
): MkvSegmentPlanItem[] {
  const rawCues = [...scan.cues];

  // Ensure initial cluster is included if first CuePoint is after firstClusterOffset
  if (
    scan.firstClusterOffset !== undefined &&
    (rawCues.length === 0 || scan.firstClusterOffset + 32 < rawCues[0].clusterOffset)
  ) {
    rawCues.unshift({ timeSec: 0, clusterOffset: scan.firstClusterOffset });
  }

  if (rawCues.length === 0) return [];

  // Media clusters end at Cues (if Cues is located after the clusters) or EOF
  const lastCueOffset = rawCues[rawCues.length - 1].clusterOffset;
  let mediaEndOffset = totalFileSize;
  const cuesPos = scan.cuesFileOffset ?? scan.seekCuesOffset;
  if (cuesPos && cuesPos > lastCueOffset && cuesPos < totalFileSize) {
    mediaEndOffset = cuesPos;
  }

  const segments: MkvSegmentPlanItem[] = [];
  let i = 0;
  let seq = 0;

  while (i < rawCues.length) {
    const startCue = rawCues[i];
    let j = i + 1;

    while (j < rawCues.length) {
      const candidateEnd = rawCues[j].clusterOffset;
      const candidateDur = rawCues[j].timeSec - startCue.timeSec;
      const candidateBytes = candidateEnd - startCue.clusterOffset;

      if (candidateDur >= targetDurationSec || candidateBytes >= maxSegmentBytes) {
        // Stop before exceeding maxSegmentBytes (if we already have at least 1 cluster)
        if (candidateBytes > maxSegmentBytes && j > i + 1) {
          j -= 1;
        }
        break;
      }
      j += 1;
    }

    const endByteExclusive = j < rawCues.length ? rawCues[j].clusterOffset : mediaEndOffset;
    const nextTimeSec =
      j < rawCues.length
        ? rawCues[j].timeSec
        : Math.max(startCue.timeSec + 0.5, scan.durationSec || startCue.timeSec + targetDurationSec);

    if (endByteExclusive > startCue.clusterOffset) {
      segments.push({
        seq,
        startByte: startCue.clusterOffset,
        endByte: endByteExclusive - 1,
        startTimeSec: startCue.timeSec,
        durationSec: Math.max(0.04, nextTimeSec - startCue.timeSec),
        nextTimeSec,
      });
      seq += 1;
    }

    i = j;
  }

  return segments;
}

// ─── Cluster Demuxer ──────────────────────────────────────────────────────────

function estimateAudioFrameDurationNs(audio: MkvAudioTrack): number {
  if (audio.defaultDurationNs && audio.defaultDurationNs > 0) return audio.defaultDurationNs;
  const sr = audio.sampleRate || 48000;
  switch (audio.fourcc) {
    case 'mp4a':
      return audio.codecLabel === 'MP3' ? (1152 * 1e9) / sr : (1024 * 1e9) / sr;
    case 'ec-3':
    case 'ac-3':
      return (1536 * 1e9) / sr;
    case 'Opus':
      return 20_000_000; // 20ms default
    case 'fLaC':
      return (4096 * 1e9) / sr;
    default:
      return (1024 * 1e9) / sr;
  }
}

function prependHeaderStrip(frame: Uint8Array, strip?: Uint8Array): Uint8Array {
  if (!strip || strip.length === 0) return frame;
  const out = new Uint8Array(strip.length + frame.length);
  out.set(strip, 0);
  out.set(frame, strip.length);
  return out;
}

function unpackBlockFrames(buf: Uint8Array, blockStart: number, blockEnd: number): {
  trackNumber: number;
  relTime: number;
  keyframe: boolean;
  frames: Uint8Array[];
} | null {
  const trkVint = readEbmlVint(buf, blockStart);
  if (!trkVint) return null;
  const hdrPos = blockStart + trkVint.len;
  if (hdrPos + 3 > blockEnd) return null;

  const rawRel = (buf[hdrPos] << 8) | buf[hdrPos + 1];
  const relTime = rawRel >= 0x8000 ? rawRel - 0x10000 : rawRel;
  const flags = buf[hdrPos + 2];
  const keyframe = (flags & 0x80) !== 0;
  const lacing = (flags >> 1) & 0x03;

  let pos = hdrPos + 3;
  const frames: Uint8Array[] = [];

  if (lacing === 0) {
    if (pos < blockEnd) {
      frames.push(buf.subarray(pos, blockEnd));
    }
  } else {
    if (pos >= blockEnd) return null;
    const numFrames = buf[pos] + 1;
    pos += 1;

    if (lacing === 2) {
      // Fixed-size lacing
      const totalPayload = blockEnd - pos;
      const frameLen = Math.floor(totalPayload / numFrames);
      if (frameLen <= 0) return null;
      for (let i = 0; i < numFrames; i += 1) {
        const s = pos + i * frameLen;
        frames.push(buf.subarray(s, Math.min(blockEnd, s + frameLen)));
      }
    } else if (lacing === 1) {
      // Xiph lacing
      const sizes: number[] = [];
      let sum = 0;
      for (let i = 0; i < numFrames - 1; i += 1) {
        let sz = 0;
        while (pos < blockEnd) {
          const b = buf[pos++];
          sz += b;
          if (b !== 255) break;
        }
        sizes.push(sz);
        sum += sz;
      }
      const lastSize = blockEnd - pos - sum;
      if (lastSize < 0) return null;
      sizes.push(lastSize);
      for (const sz of sizes) {
        frames.push(buf.subarray(pos, Math.min(blockEnd, pos + sz)));
        pos += sz;
      }
    } else if (lacing === 3) {
      // EBML lacing
      const sizes: number[] = [];
      let sum = 0;
      const first = readEbmlVint(buf, pos);
      if (!first || first.unknown) return null;
      pos += first.len;
      let prev = first.value;
      sizes.push(prev);
      sum += prev;

      for (let i = 1; i < numFrames - 1; i += 1) {
        const delta = readSignedEbmlVint(buf, pos);
        if (!delta) return null;
        pos += delta.len;
        prev += delta.value;
        if (prev < 0) return null;
        sizes.push(prev);
        sum += prev;
      }
      const lastSize = blockEnd - pos - sum;
      if (lastSize < 0) return null;
      sizes.push(lastSize);
      for (const sz of sizes) {
        frames.push(buf.subarray(pos, Math.min(blockEnd, pos + sz)));
        pos += sz;
      }
    }
  }

  return { trackNumber: trkVint.value, relTime, keyframe, frames };
}

/**
 * Demuxes all MKV Clusters in a fetched Range buffer and extracts video + audio samples.
 */
export function parseClusterRange(
  buf: Uint8Array,
  videoTrack: MkvVideoTrack,
  audioTrack: MkvAudioTrack | null,
  timestampScale: number,
): { videoSamples: ExtractedSample[]; audioSamples: ExtractedSample[] } {
  const videoSamples: ExtractedSample[] = [];
  const audioSamples: ExtractedSample[] = [];
  const audioFrameDurNs = audioTrack ? estimateAudioFrameDurationNs(audioTrack) : 0;

  let pos = 0;
  // Find first Cluster if buffer doesn't begin cleanly at 0x1F43B675
  if (
    buf.length >= 4 &&
    !(buf[0] === 0x1f && buf[1] === 0x43 && buf[2] === 0xb6 && buf[3] === 0x75)
  ) {
    for (let i = 0; i <= buf.length - 4; i += 1) {
      if (buf[i] === 0x1f && buf[i + 1] === 0x43 && buf[i + 2] === 0xb6 && buf[i + 3] === 0x75) {
        pos = i;
        break;
      }
    }
  }

  while (pos < buf.length) {
    const cluster = readEbmlElement(buf, pos, buf.length);
    if (!cluster || cluster.nextOffset <= pos) break;

    if (cluster.id === 0x1c53bb6b || cluster.id === 0x1254c367 || cluster.id === 0x1941a469) {
      // Cues / Tags / Attachments -> end of media clusters
      break;
    }

    if (cluster.id !== 0x1f43b675) {
      pos = cluster.nextOffset;
      continue;
    }

    let clusterTimecode = 0;
    let cPos = cluster.dataOffset;
    const cEnd = cluster.nextOffset;

    while (cPos < cEnd) {
      // Stop if an unknown-size Cluster runs into the next Cluster or Cues
      if (
        cPos + 4 <= cEnd &&
        ((buf[cPos] === 0x1f && buf[cPos + 1] === 0x43 && buf[cPos + 2] === 0xb6 && buf[cPos + 3] === 0x75) ||
          (buf[cPos] === 0x1c && buf[cPos + 1] === 0x53 && buf[cPos + 2] === 0xbb && buf[cPos + 3] === 0x6b))
      ) {
        break;
      }

      const sub = readEbmlElement(buf, cPos, cEnd);
      if (!sub || sub.nextOffset <= cPos) break;

      if (sub.id === 0xe7) {
        clusterTimecode = readUintBE(buf, sub.dataOffset, sub.nextOffset - sub.dataOffset);
      } else if (sub.id === 0xa3) {
        // SimpleBlock
        const parsed = unpackBlockFrames(buf, sub.dataOffset, sub.nextOffset);
        if (parsed) {
          const basePtsNs = (clusterTimecode + parsed.relTime) * timestampScale;
          if (parsed.trackNumber === videoTrack.trackNumber) {
            for (let i = 0; i < parsed.frames.length; i += 1) {
              videoSamples.push({
                data: prependHeaderStrip(parsed.frames[i], videoTrack.headerStripBytes),
                ptsNs: basePtsNs + i * (videoTrack.defaultDurationNs || 0),
                keyframe: parsed.keyframe && i === 0,
              });
            }
          } else if (audioTrack && parsed.trackNumber === audioTrack.trackNumber) {
            for (let i = 0; i < parsed.frames.length; i += 1) {
              audioSamples.push({
                data: prependHeaderStrip(parsed.frames[i], audioTrack.headerStripBytes),
                ptsNs: basePtsNs + i * audioFrameDurNs,
                keyframe: true,
              });
            }
          }
        }
      } else if (sub.id === 0xa0) {
        // BlockGroup
        let blockStart = -1;
        let blockEnd = -1;
        let blockDurationTicks = 0;
        let hasRef = false;
        let bp = sub.dataOffset;
        while (bp < sub.nextOffset) {
          const be = readEbmlElement(buf, bp, sub.nextOffset);
          if (!be || be.nextOffset <= bp) break;
          if (be.id === 0xa1) {
            blockStart = be.dataOffset;
            blockEnd = be.nextOffset;
          } else if (be.id === 0x9b) {
            blockDurationTicks = readUintBE(buf, be.dataOffset, be.nextOffset - be.dataOffset);
          } else if (be.id === 0xfb) {
            hasRef = true;
          }
          bp = be.nextOffset;
        }
        if (blockStart >= 0 && blockEnd > blockStart) {
          const parsed = unpackBlockFrames(buf, blockStart, blockEnd);
          if (parsed) {
            const basePtsNs = (clusterTimecode + parsed.relTime) * timestampScale;
            const durNs = blockDurationTicks > 0 ? blockDurationTicks * timestampScale : undefined;
            const isKey = !hasRef;
            if (parsed.trackNumber === videoTrack.trackNumber) {
              for (let i = 0; i < parsed.frames.length; i += 1) {
                videoSamples.push({
                  data: prependHeaderStrip(parsed.frames[i], videoTrack.headerStripBytes),
                  ptsNs: basePtsNs + i * (videoTrack.defaultDurationNs || 0),
                  keyframe: isKey && i === 0,
                  durationNs: parsed.frames.length === 1 ? durNs : undefined,
                });
              }
            } else if (audioTrack && parsed.trackNumber === audioTrack.trackNumber) {
              const perFrameDur =
                durNs && parsed.frames.length > 0 ? durNs / parsed.frames.length : audioFrameDurNs;
              for (let i = 0; i < parsed.frames.length; i += 1) {
                audioSamples.push({
                  data: prependHeaderStrip(parsed.frames[i], audioTrack.headerStripBytes),
                  ptsNs: basePtsNs + i * perFrameDur,
                  keyframe: true,
                  durationNs: perFrameDur,
                });
              }
            }
          }
        }
      }

      cPos = sub.nextOffset;
    }

    pos = cluster.size < 0 ? cPos : cluster.nextOffset;
  }

  return { videoSamples, audioSamples };
}

/**
 * Extracts the first audio sample from a small initial cluster slice (used to build
 * spec-compliant dec3 / dac3 boxes for E-AC-3 / AC-3 tracks that lack CodecPrivate).
 */
export function extractFirstAudioFrame(
  buf: Uint8Array,
  audioTrack: MkvAudioTrack,
  timestampScale: number,
): Uint8Array | undefined {
  const dummyVideo: MkvVideoTrack = {
    trackNumber: -1,
    codecId: '',
    fourcc: 'avc1',
    width: 0,
    height: 0,
    isDefault: false,
  };
  const { audioSamples } = parseClusterRange(buf, dummyVideo, audioTrack, timestampScale);
  return audioSamples[0]?.data;
}

// ─── ISO BMFF (fMP4) Box Helpers ──────────────────────────────────────────────

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function u16be(n: number): Uint8Array {
  return new Uint8Array([(n >>> 8) & 0xff, n & 0xff]);
}

function u32be(n: number): Uint8Array {
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}

function u64be(n: number): Uint8Array {
  const safe = Math.max(0, Math.round(n));
  const hi = Math.floor(safe / 0x100000000);
  const lo = safe >>> 0;
  return new Uint8Array([
    (hi >>> 24) & 0xff,
    (hi >>> 16) & 0xff,
    (hi >>> 8) & 0xff,
    hi & 0xff,
    (lo >>> 24) & 0xff,
    (lo >>> 16) & 0xff,
    (lo >>> 8) & 0xff,
    lo & 0xff,
  ]);
}

function asciiBytes(s: string): Uint8Array {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) b[i] = s.charCodeAt(i) & 0xff;
  return b;
}

function box(type: string, ...payloads: Uint8Array[]): Uint8Array {
  let size = 8;
  for (const p of payloads) size += p.length;
  const out = new Uint8Array(size);
  out[0] = (size >>> 24) & 0xff;
  out[1] = (size >>> 16) & 0xff;
  out[2] = (size >>> 8) & 0xff;
  out[3] = size & 0xff;
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  let off = 8;
  for (const p of payloads) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function fullBox(type: string, version: number, flags: number, ...payloads: Uint8Array[]): Uint8Array {
  const vf = new Uint8Array([version & 0xff, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff]);
  return box(type, vf, ...payloads);
}

function packIsoLang(lang3: string): number {
  const s = (lang3 || 'und').toLowerCase().padEnd(3, 'u').slice(0, 3);
  const c0 = Math.max(1, Math.min(31, s.charCodeAt(0) - 0x60));
  const c1 = Math.max(1, Math.min(31, s.charCodeAt(1) - 0x60));
  const c2 = Math.max(1, Math.min(31, s.charCodeAt(2) - 0x60));
  return (c0 << 10) | (c1 << 5) | c2;
}

const IDENTITY_MATRIX = new Uint8Array([
  0x00, 0x01, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0x00, 0x01, 0x00, 0x00, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0x40, 0x00, 0x00, 0x00,
]);

// ─── Audio Codec Specific Boxes (esds, dec3, dac3, dfLa, dOps) ───────────────

const AAC_SAMPLE_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
];

function synthesizeAacConfig(sampleRate: number, channels: number): Uint8Array {
  let srIdx = AAC_SAMPLE_RATES.indexOf(sampleRate);
  if (srIdx < 0) srIdx = 3; // 48000 fallback
  const objType = 2; // AAC-LC
  const chCfg = Math.max(1, Math.min(7, channels || 2));
  const b0 = ((objType & 0x1f) << 3) | ((srIdx & 0x0e) >> 1);
  const b1 = ((srIdx & 0x01) << 7) | ((chCfg & 0x0f) << 3);
  return new Uint8Array([b0, b1]);
}

function buildEsdsBox(audio: MkvAudioTrack): Uint8Array {
  const isMp3 = audio.codecLabel === 'MP3';
  const objectType = isMp3 ? 0x6b : 0x40;
  const asc = isMp3
    ? new Uint8Array(0)
    : audio.codecPrivate && audio.codecPrivate.length >= 2
      ? audio.codecPrivate
      : synthesizeAacConfig(audio.sampleRate, audio.channels);

  const dsi = asc.length > 0 ? concatBytes([new Uint8Array([0x05, asc.length]), asc]) : new Uint8Array(0);
  const decCfgBody = concatBytes([
    new Uint8Array([
      objectType,
      0x15, // streamType=5 (audio) << 2 | upstream=0 | reserved=1
      0x00, 0x00, 0x00, // bufferSizeDB
      0x00, 0x03, 0xe8, 0x00, // maxBitrate (256kbps hint)
      0x00, 0x01, 0xf4, 0x00, // avgBitrate (128kbps hint)
    ]),
    dsi,
  ]);
  const decCfg = concatBytes([new Uint8Array([0x04, decCfgBody.length]), decCfgBody]);
  const slCfg = new Uint8Array([0x06, 0x01, 0x02]);
  const esDescBody = concatBytes([new Uint8Array([0x00, 0x02, 0x00]), decCfg, slCfg]);
  const esDesc = concatBytes([new Uint8Array([0x03, esDescBody.length]), esDescBody]);
  return fullBox('esds', 0, 0, esDesc);
}

function buildDec3Box(audio: MkvAudioTrack, firstFrame?: Uint8Array): Uint8Array {
  // Default synthesized values from track metadata
  let fscod = audio.sampleRate === 44100 ? 1 : audio.sampleRate === 32000 ? 2 : 0;
  let bsid = 16;
  let bsmod = 0;
  let acmod = audio.channels >= 6 ? 7 : audio.channels === 1 ? 1 : 2;
  let lfeon = audio.channels >= 6 ? 1 : 0;
  let dataRateKbps = audio.channels >= 6 ? 640 : 256;

  if (firstFrame && firstFrame.length >= 8 && firstFrame[0] === 0x0b && firstFrame[1] === 0x77) {
    const frmsiz = ((firstFrame[2] & 0x07) << 8) | firstFrame[3];
    const frameBytes = (frmsiz + 1) * 2;
    const rawFscod = (firstFrame[4] >> 6) & 0x03;
    const fscod2OrNumblk = (firstFrame[4] >> 4) & 0x03;
    acmod = (firstFrame[4] >> 1) & 0x07;
    lfeon = firstFrame[4] & 0x01;
    bsid = (firstFrame[5] >> 3) & 0x1f;
    fscod = rawFscod === 3 ? fscod2OrNumblk : rawFscod;
    const numBlocks = rawFscod === 3 ? 6 : [1, 2, 3, 6][fscod2OrNumblk] || 6;
    const sr = [48000, 44100, 32000, 48000][fscod] || audio.sampleRate || 48000;
    const calcKbps = Math.round((frameBytes * 8 * sr) / (numBlocks * 256 * 1000));
    if (calcKbps > 0 && calcKbps < 8191) dataRateKbps = calcKbps;
  }

  // dec3 payload: 2 bytes (data_rate:13, num_ind_sub:3) + 3 bytes per independent substream
  const b0 = (dataRateKbps >> 5) & 0xff;
  const b1 = ((dataRateKbps & 0x1f) << 3) | 0; // num_ind_sub = 0 (1 substream)
  const b2 = ((fscod & 0x03) << 6) | ((bsid & 0x1f) << 1) | 0;
  const b3 = ((bsmod & 0x07) << 4) | ((acmod & 0x07) << 1) | (lfeon & 0x01);
  const b4 = 0x00; // num_dep_sub = 0
  return box('dec3', new Uint8Array([b0, b1, b2, b3, b4]));
}

function buildDac3Box(audio: MkvAudioTrack, firstFrame?: Uint8Array): Uint8Array {
  let fscod = audio.sampleRate === 44100 ? 1 : audio.sampleRate === 32000 ? 2 : 0;
  let bsid = 8;
  let bsmod = 0;
  let acmod = audio.channels >= 6 ? 7 : audio.channels === 1 ? 1 : 2;
  let lfeon = audio.channels >= 6 ? 1 : 0;
  let bitRateCode = audio.channels >= 6 ? 15 : 10; // 448kbps / 192kbps

  if (firstFrame && firstFrame.length >= 8 && firstFrame[0] === 0x0b && firstFrame[1] === 0x77) {
    fscod = (firstFrame[4] >> 6) & 0x03;
    const frmsizecod = firstFrame[4] & 0x3f;
    bitRateCode = (frmsizecod >> 1) & 0x1f;
    bsid = (firstFrame[5] >> 3) & 0x1f;
    bsmod = firstFrame[5] & 0x07;
    // Bit reader starting at byte 6 for acmod(3), optional mix levels, lfeon(1)
    let bitPos = 48;
    const readBits = (n: number): number => {
      let v = 0;
      for (let i = 0; i < n; i += 1) {
        const byteIdx = bitPos >> 3;
        const bitIdx = 7 - (bitPos & 7);
        v = (v << 1) | ((firstFrame[byteIdx] >> bitIdx) & 1);
        bitPos += 1;
      }
      return v;
    };
    acmod = readBits(3);
    if ((acmod & 1) && acmod !== 1) readBits(2); // cmixlev
    if (acmod & 4) readBits(2); // surmixlev
    if (acmod === 2) readBits(2); // dsurmod
    lfeon = readBits(1);
  }

  // 24 bits: fscod(2) | bsid(5) | bsmod(3) | acmod(3) | lfeon(1) | bit_rate_code(5) | reserved(5)
  const val =
    ((fscod & 0x03) << 22) |
    ((bsid & 0x1f) << 17) |
    ((bsmod & 0x07) << 14) |
    ((acmod & 0x07) << 11) |
    ((lfeon & 0x01) << 10) |
    ((bitRateCode & 0x1f) << 5);
  return box('dac3', new Uint8Array([(val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff]));
}

function buildDflaBox(audio: MkvAudioTrack): Uint8Array {
  const priv = audio.codecPrivate;
  if (priv && priv.length >= 42 && priv[0] === 0x66 && priv[1] === 0x4c && priv[2] === 0x61 && priv[3] === 0x43) {
    // Strip leading 'fLaC' 4-byte magic; keep STREAMINFO block (38 bytes) marked as last-metadata-block
    const streamInfo = priv.slice(4, 42);
    streamInfo[0] = (streamInfo[0] & 0x7f) | 0x80;
    return fullBox('dfLa', 0, 0, streamInfo);
  }
  if (priv && priv.length >= 38) {
    const streamInfo = priv.slice(0, 38);
    streamInfo[0] = (streamInfo[0] & 0x7f) | 0x80;
    return fullBox('dfLa', 0, 0, streamInfo);
  }
  return fullBox('dfLa', 0, 0, new Uint8Array(0));
}

function buildDopsBox(audio: MkvAudioTrack): Uint8Array {
  const priv = audio.codecPrivate;
  let channels = audio.channels || 2;
  let preSkip = 312;
  let inputSampleRate = audio.sampleRate || 48000;
  let outputGain = 0;
  let mappingFamily = 0;
  let mappingTail = new Uint8Array(0);

  if (priv && priv.length >= 19 && readAscii(priv, 0, 8) === 'OpusHead') {
    const view = new DataView(priv.buffer, priv.byteOffset, priv.byteLength);
    channels = priv[9];
    preSkip = view.getUint16(10, true);
    inputSampleRate = view.getUint32(12, true);
    outputGain = view.getUint16(16, true);
    mappingFamily = priv[18];
    if (mappingFamily !== 0 && priv.length > 19) {
      mappingTail = priv.slice(19);
    }
  }

  return box(
    'dOps',
    new Uint8Array([0, channels]),
    u16be(preSkip),
    u32be(inputSampleRate),
    u16be(outputGain),
    new Uint8Array([mappingFamily]),
    mappingTail,
  );
}

// ─── Init Segment (ftyp + moov) Builder ───────────────────────────────────────

function buildVideoTrackBox(trackId: number, video: MkvVideoTrack): Uint8Array {
  const width = video.displayWidth || video.width || 1920;
  const height = video.displayHeight || video.height || 1080;

  const tkhd = fullBox(
    'tkhd',
    0,
    0x000003, // enabled | in_movie
    u32be(0), // creation_time
    u32be(0), // modification_time
    u32be(trackId),
    u32be(0), // reserved
    u32be(0), // duration
    new Uint8Array(8), // reserved
    u16be(0), // layer
    u16be(0), // alternate_group
    u16be(0), // volume
    u16be(0), // reserved
    IDENTITY_MATRIX,
    u32be((width & 0xffff) << 16),
    u32be((height & 0xffff) << 16),
  );

  const mdhd = fullBox(
    'mdhd',
    0,
    0,
    u32be(0),
    u32be(0),
    u32be(VIDEO_TIMESCALE),
    u32be(0),
    u16be(packIsoLang('und')),
    u16be(0),
  );

  const hdlr = fullBox(
    'hdlr',
    0,
    0,
    u32be(0),
    asciiBytes('vide'),
    new Uint8Array(12),
    asciiBytes('VideoHandler\0'),
  );

  const vmhd = fullBox('vmhd', 0, 1, new Uint8Array(8));
  const dref = fullBox('dref', 0, 0, u32be(1), fullBox('url ', 0, 1));
  const dinf = box('dinf', dref);

  const codecBoxName = video.fourcc === 'hvc1' ? 'hvcC' : video.fourcc === 'av01' ? 'av1C' : 'avcC';
  const codecCfgBox = video.codecPrivate ? box(codecBoxName, video.codecPrivate) : new Uint8Array(0);

  // VisualSampleEntry
  const visualEntry = box(
    video.fourcc,
    new Uint8Array(6), // reserved
    u16be(1), // data_reference_index
    new Uint8Array(16), // pre_defined + reserved
    u16be(video.width || width),
    u16be(video.height || height),
    u32be(0x00480000), // horizresolution 72 dpi
    u32be(0x00480000), // vertresolution 72 dpi
    u32be(0), // reserved
    u16be(1), // frame_count
    new Uint8Array(32), // compressorname
    u16be(0x0018), // depth 24
    u16be(0xffff), // pre_defined = -1
    codecCfgBox,
  );

  const stsd = fullBox('stsd', 0, 0, u32be(1), visualEntry);
  const stts = fullBox('stts', 0, 0, u32be(0));
  const stsc = fullBox('stsc', 0, 0, u32be(0));
  const stsz = fullBox('stsz', 0, 0, u32be(0), u32be(0));
  const stco = fullBox('stco', 0, 0, u32be(0));
  const stbl = box('stbl', stsd, stts, stsc, stsz, stco);
  const minf = box('minf', vmhd, dinf, stbl);
  const mdia = box('mdia', mdhd, hdlr, minf);

  return box('trak', tkhd, mdia);
}

function getAudioTimescale(audio: MkvAudioTrack): number {
  if (audio.fourcc === 'Opus') return 48000;
  return audio.sampleRate || 48000;
}

function buildAudioTrackBox(trackId: number, audio: MkvAudioTrack, firstAudioFrame?: Uint8Array): Uint8Array {
  const timescale = getAudioTimescale(audio);

  const tkhd = fullBox(
    'tkhd',
    0,
    0x000003,
    u32be(0),
    u32be(0),
    u32be(trackId),
    u32be(0),
    u32be(0),
    new Uint8Array(8),
    u16be(0),
    u16be(1), // alternate_group
    u16be(0x0100), // volume 1.0
    u16be(0),
    IDENTITY_MATRIX,
    u32be(0),
    u32be(0),
  );

  const mdhd = fullBox(
    'mdhd',
    0,
    0,
    u32be(0),
    u32be(0),
    u32be(timescale),
    u32be(0),
    u16be(packIsoLang(audio.languageCode)),
    u16be(0),
  );

  const hdlr = fullBox(
    'hdlr',
    0,
    0,
    u32be(0),
    asciiBytes('soun'),
    new Uint8Array(12),
    asciiBytes('SoundHandler\0'),
  );

  const smhd = fullBox('smhd', 0, 0, new Uint8Array(4));
  const dref = fullBox('dref', 0, 0, u32be(1), fullBox('url ', 0, 1));
  const dinf = box('dinf', dref);

  let codecChild: Uint8Array;
  switch (audio.fourcc) {
    case 'ec-3':
      codecChild = buildDec3Box(audio, firstAudioFrame);
      break;
    case 'ac-3':
      codecChild = buildDac3Box(audio, firstAudioFrame);
      break;
    case 'fLaC':
      codecChild = buildDflaBox(audio);
      break;
    case 'Opus':
      codecChild = buildDopsBox(audio);
      break;
    case 'mp4a':
    default:
      codecChild = buildEsdsBox(audio);
      break;
  }

  const entrySampleRate = timescale > 65535 ? 0 : timescale;
  const audioEntry = box(
    audio.fourcc || 'mp4a',
    new Uint8Array(6), // reserved
    u16be(1), // data_reference_index
    new Uint8Array(8), // reserved
    u16be(audio.channels || 2), // channelcount
    u16be(audio.bitDepth || 16), // samplesize
    u16be(0), // pre_defined
    u16be(0), // reserved
    u32be(((entrySampleRate & 0xffff) << 16) >>> 0), // samplerate 16.16 fixed point
    codecChild,
  );

  const stsd = fullBox('stsd', 0, 0, u32be(1), audioEntry);
  const stts = fullBox('stts', 0, 0, u32be(0));
  const stsc = fullBox('stsc', 0, 0, u32be(0));
  const stsz = fullBox('stsz', 0, 0, u32be(0), u32be(0));
  const stco = fullBox('stco', 0, 0, u32be(0));
  const stbl = box('stbl', stsd, stts, stsc, stsz, stco);
  const minf = box('minf', smhd, dinf, stbl);
  const mdia = box('mdia', mdhd, hdlr, minf);

  return box('trak', tkhd, mdia);
}

export function buildInitSegment(
  video: MkvVideoTrack,
  audio: MkvAudioTrack | null,
  firstAudioFrame?: Uint8Array,
): Uint8Array {
  const ftyp = box(
    'ftyp',
    asciiBytes('isom'),
    u32be(0x00000200),
    asciiBytes('isom'),
    asciiBytes('iso5'),
    asciiBytes('iso6'),
    asciiBytes('mp41'),
    asciiBytes('dash'),
    asciiBytes('cmfc'),
  );

  const nextTrackId = audio ? 3 : 2;
  const mvhd = fullBox(
    'mvhd',
    0,
    0,
    u32be(0), // creation
    u32be(0), // modification
    u32be(1000), // timescale
    u32be(0), // duration (0 for fragmented MP4)
    u32be(0x00010000), // rate 1.0
    u16be(0x0100), // volume 1.0
    new Uint8Array(10), // reserved
    IDENTITY_MATRIX,
    new Uint8Array(24), // pre_defined
    u32be(nextTrackId),
  );

  const videoTrak = buildVideoTrackBox(1, video);
  const trexVideo = fullBox('trex', 0, 0, u32be(1), u32be(1), u32be(0), u32be(0), u32be(0x01010000));

  const moovChildren: Uint8Array[] = [mvhd, videoTrak];
  const mvexChildren: Uint8Array[] = [trexVideo];

  if (audio && audio.safariSupported && audio.fourcc) {
    moovChildren.push(buildAudioTrackBox(2, audio, firstAudioFrame));
    mvexChildren.push(fullBox('trex', 0, 0, u32be(2), u32be(1), u32be(0), u32be(0), u32be(0x02000000)));
  }

  moovChildren.push(box('mvex', ...mvexChildren));
  const moov = box('moov', ...moovChildren);
  return concatBytes([ftyp, moov]);
}

// ─── Media Segment (moof + mdat) Builder ──────────────────────────────────────

interface ComputedVideoTrunEntry {
  duration: number;
  size: number;
  flags: number;
  cts: number; // signed int32
}

interface ComputedAudioTrunEntry {
  duration: number;
  size: number;
}

function buildVideoTrackSchedule(
  samples: ExtractedSample[],
  video: MkvVideoTrack,
  nextSegStartSec?: number,
): { baseDts: number; entries: ComputedVideoTrunEntry[] } {
  const n = samples.length;
  const ptsTicks = samples.map((s) => Math.max(0, Math.round((s.ptsNs * VIDEO_TIMESCALE) / 1e9)));
  const sortedPts = [...ptsTicks].sort((a, b) => a - b);

  // Estimate nominal frame duration in 90kHz ticks
  let nominalDur = video.defaultDurationNs ? Math.round((video.defaultDurationNs * VIDEO_TIMESCALE) / 1e9) : 0;
  if (nominalDur <= 0 && n > 1) {
    const diffs: number[] = [];
    for (let i = 1; i < n; i += 1) {
      const d = sortedPts[i] - sortedPts[i - 1];
      if (d > 0) diffs.push(d);
    }
    diffs.sort((a, b) => a - b);
    nominalDur = diffs.length > 0 ? diffs[Math.floor(diffs.length / 2)] : 3754;
  }
  if (nominalDur <= 0) nominalDur = 3754; // ~23.976fps fallback

  // Assign strictly monotonic DTS using sortedPts so DTS + CTS === exact PTS!
  const dts: number[] = new Array(n);
  for (let i = 0; i < n; i += 1) {
    if (i === 0) {
      dts[0] = sortedPts[0];
    } else {
      dts[i] = Math.max(dts[i - 1] + 1, sortedPts[i]);
    }
  }

  const baseDts = dts[0];
  const entries: ComputedVideoTrunEntry[] = new Array(n);

  for (let i = 0; i < n; i += 1) {
    let dur: number;
    if (i + 1 < n) {
      dur = Math.max(1, dts[i + 1] - dts[i]);
    } else if (nextSegStartSec !== undefined) {
      const nextTick = Math.round(nextSegStartSec * VIDEO_TIMESCALE);
      const diff = nextTick - dts[i];
      dur = diff > 0 && diff < nominalDur * 4 ? diff : nominalDur;
    } else {
      dur = nominalDur;
    }

    const cts = ptsTicks[i] - dts[i];
    const isSync = samples[i].keyframe || i === 0;
    const flags = isSync ? 0x02000000 : 0x01010000;
    entries[i] = {
      duration: dur,
      size: samples[i].data.length,
      flags,
      cts,
    };
  }

  return { baseDts, entries };
}

function buildAudioTrackSchedule(
  samples: ExtractedSample[],
  audio: MkvAudioTrack,
  nextSegStartSec?: number,
): { baseDts: number; entries: ComputedAudioTrunEntry[] } {
  const timescale = getAudioTimescale(audio);
  const n = samples.length;
  const ptsTicks = samples.map((s) => Math.max(0, Math.round((s.ptsNs * timescale) / 1e9)));

  const nominalDur = Math.max(1, Math.round((estimateAudioFrameDurationNs(audio) * timescale) / 1e9));
  const baseDts = ptsTicks[0];
  const entries: ComputedAudioTrunEntry[] = new Array(n);

  // Track cumulative decode cursor to prevent any drift across frames
  let cursor = baseDts;
  for (let i = 0; i < n; i += 1) {
    let dur: number;
    if (i + 1 < n) {
      const delta = ptsTicks[i + 1] - cursor;
      dur = delta > 0 && delta < nominalDur * 4 ? delta : nominalDur;
    } else if (nextSegStartSec !== undefined) {
      const nextTick = Math.round(nextSegStartSec * timescale);
      const delta = nextTick - cursor;
      dur = delta > 0 && delta < nominalDur * 4 ? delta : nominalDur;
    } else {
      dur = nominalDur;
    }
    cursor += dur;
    entries[i] = {
      duration: dur,
      size: samples[i].data.length,
    };
  }

  return { baseDts, entries };
}

function buildVideoTraf(
  trackId: number,
  baseDts: number,
  entries: ComputedVideoTrunEntry[],
  dataOffsetPlaceholder: number,
): { traf: Uint8Array; dataOffsetPatchIndex: number } {
  // tfhd: flags = 0x020000 (default-base-is-moof)
  const tfhd = fullBox('tfhd', 0, 0x020000, u32be(trackId));
  // tfdt v1 (64-bit baseMediaDecodeTime)
  const tfdt = fullBox('tfdt', 1, 0, u64be(baseDts));

  // trun v1 (signed CTS): flags = 0x000F01 (data-offset | duration | size | flags | cts)
  const trunPayload = new Uint8Array(8 + entries.length * 16);
  const view = new DataView(trunPayload.buffer);
  view.setUint32(0, entries.length, false);
  view.setInt32(4, dataOffsetPlaceholder, false);
  let off = 8;
  for (const e of entries) {
    view.setUint32(off, e.duration, false);
    view.setUint32(off + 4, e.size, false);
    view.setUint32(off + 8, e.flags, false);
    view.setInt32(off + 12, e.cts, false);
    off += 16;
  }
  const trun = fullBox('trun', 1, 0x000f01, trunPayload);

  const traf = box('traf', tfhd, tfdt, trun);
  // Offset of data_offset field inside traf:
  // traf header (8) + tfhd.length + tfdt.length + trun header (12) + sample_count (4)
  const dataOffsetPatchIndex = 8 + tfhd.length + tfdt.length + 12 + 4;
  return { traf, dataOffsetPatchIndex };
}

function buildAudioTraf(
  trackId: number,
  baseDts: number,
  entries: ComputedAudioTrunEntry[],
  dataOffsetPlaceholder: number,
): { traf: Uint8Array; dataOffsetPatchIndex: number } {
  const tfhd = fullBox('tfhd', 0, 0x020000, u32be(trackId));
  const tfdt = fullBox('tfdt', 1, 0, u64be(baseDts));

  // trun v0: flags = 0x000301 (data-offset | duration | size)
  const trunPayload = new Uint8Array(8 + entries.length * 8);
  const view = new DataView(trunPayload.buffer);
  view.setUint32(0, entries.length, false);
  view.setInt32(4, dataOffsetPlaceholder, false);
  let off = 8;
  for (const e of entries) {
    view.setUint32(off, e.duration, false);
    view.setUint32(off + 4, e.size, false);
    off += 8;
  }
  const trun = fullBox('trun', 0, 0x000301, trunPayload);

  const traf = box('traf', tfhd, tfdt, trun);
  const dataOffsetPatchIndex = 8 + tfhd.length + tfdt.length + 12 + 4;
  return { traf, dataOffsetPatchIndex };
}

export function buildMediaSegment(
  seqNumber: number,
  video: MkvVideoTrack,
  audio: MkvAudioTrack | null,
  videoSamples: ExtractedSample[],
  audioSamples: ExtractedSample[],
  nextSegStartSec?: number,
): Uint8Array {
  const mfhd = fullBox('mfhd', 0, 0, u32be(seqNumber + 1));

  const trafBoxes: Uint8Array[] = [];
  let videoPatchInMoof = -1;
  let audioPatchInMoof = -1;

  let videoPayloadBytes = 0;
  let audioPayloadBytes = 0;

  let moofCursor = 8 + mfhd.length;

  if (videoSamples.length > 0) {
    const sched = buildVideoTrackSchedule(videoSamples, video, nextSegStartSec);
    const { traf, dataOffsetPatchIndex } = buildVideoTraf(1, sched.baseDts, sched.entries, 0);
    videoPatchInMoof = moofCursor + dataOffsetPatchIndex;
    trafBoxes.push(traf);
    moofCursor += traf.length;
    for (const s of videoSamples) videoPayloadBytes += s.data.length;
  }

  if (audio && audio.safariSupported && audioSamples.length > 0) {
    const sched = buildAudioTrackSchedule(audioSamples, audio, nextSegStartSec);
    const { traf, dataOffsetPatchIndex } = buildAudioTraf(2, sched.baseDts, sched.entries, 0);
    audioPatchInMoof = moofCursor + dataOffsetPatchIndex;
    trafBoxes.push(traf);
    moofCursor += traf.length;
    for (const s of audioSamples) audioPayloadBytes += s.data.length;
  }

  const moof = box('moof', mfhd, ...trafBoxes);
  const moofView = new DataView(moof.buffer, moof.byteOffset, moof.byteLength);
  const mdatHeaderSize = 8;

  if (videoPatchInMoof >= 0) {
    moofView.setInt32(videoPatchInMoof, moof.length + mdatHeaderSize, false);
  }
  if (audioPatchInMoof >= 0) {
    moofView.setInt32(audioPatchInMoof, moof.length + mdatHeaderSize + videoPayloadBytes, false);
  }

  const mdatSize = mdatHeaderSize + videoPayloadBytes + audioPayloadBytes;
  const out = new Uint8Array(moof.length + mdatSize);
  out.set(moof, 0);

  let pos = moof.length;
  out[pos] = (mdatSize >>> 24) & 0xff;
  out[pos + 1] = (mdatSize >>> 16) & 0xff;
  out[pos + 2] = (mdatSize >>> 8) & 0xff;
  out[pos + 3] = mdatSize & 0xff;
  out[pos + 4] = 0x6d; // 'm'
  out[pos + 5] = 0x64; // 'd'
  out[pos + 6] = 0x61; // 'a'
  out[pos + 7] = 0x74; // 't'
  pos += 8;

  for (const s of videoSamples) {
    out.set(s.data, pos);
    pos += s.data.length;
  }
  if (audio && audio.safariSupported) {
    for (const s of audioSamples) {
      out.set(s.data, pos);
      pos += s.data.length;
    }
  }

  return out;
}

// ─── HLS v7 Playlist Generator ────────────────────────────────────────────────

export function buildHlsVodPlaylist(
  initUrl: string,
  segments: MkvSegmentPlanItem[],
  buildSegmentUrl: (seg: MkvSegmentPlanItem) => string,
): string {
  let maxDur = 1;
  for (const s of segments) {
    if (s.durationSec > maxDur) maxDur = s.durationSec;
  }
  const targetDuration = Math.max(1, Math.ceil(maxDur));

  const lines: string[] = [
    '#EXTM3U',
    '#EXT-X-VERSION:7',
    `#EXT-X-TARGETDURATION:${targetDuration}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD',
    '#EXT-X-INDEPENDENT-SEGMENTS',
    `#EXT-X-MAP:URI="${initUrl}"`,
  ];

  for (const seg of segments) {
    lines.push(`#EXTINF:${seg.durationSec.toFixed(6)},`);
    lines.push(buildSegmentUrl(seg));
  }

  lines.push('#EXT-X-ENDLIST');
  return `${lines.join('\n')}\n`;
}
