export interface ContainerTrackInfo {
  trackNumber: number;
  kind: 'audio' | 'subtitle' | 'video';
  language: string;
  languageCode: string;
  name: string;
  codecId: string;
  codecLabel: string;
  channels?: number;
  isDefault: boolean;
  isForced: boolean;
  browserSupported: boolean;
  trackTypeOffset?: number;
  flagDefaultOffset?: number;
  tkhdFlagsOffset?: number;
  hdlrTypeOffset?: number;
}

export interface ParsedContainerTracks {
  container: 'mkv' | 'mp4' | 'unknown';
  audioTracks: ContainerTrackInfo[];
  subtitleTracks: ContainerTrackInfo[];
  seekTracksOffset?: number;
  seekTracksSize?: number;
  moovOffset?: number;
  moovSize?: number;
}

export interface BytePatch {
  offset: number;
  value: number;
}

const LANGUAGE_NAMES: Record<string, string> = {
  jpn: 'Japanese',
  ja: 'Japanese',
  eng: 'English',
  en: 'English',
  spa: 'Spanish',
  es: 'Spanish',
  fre: 'French',
  fra: 'French',
  fr: 'French',
  ger: 'German',
  deu: 'German',
  de: 'German',
  ita: 'Italian',
  it: 'Italian',
  por: 'Portuguese',
  pt: 'Portuguese',
  kor: 'Korean',
  ko: 'Korean',
  chi: 'Chinese',
  zho: 'Chinese',
  zh: 'Chinese',
  rus: 'Russian',
  ru: 'Russian',
  ara: 'Arabic',
  ar: 'Arabic',
  hin: 'Hindi',
  hi: 'Hindi',
  pol: 'Polish',
  pl: 'Polish',
  tur: 'Turkish',
  tr: 'Turkish',
  nld: 'Dutch',
  dut: 'Dutch',
  nl: 'Dutch',
  und: 'Original / Default',
};

export function formatLanguageLabel(raw?: string): { code: string; label: string } {
  const clean = (raw || 'und').trim().toLowerCase();
  const base = clean.split('-')[0] || 'und';
  const label = LANGUAGE_NAMES[clean] || LANGUAGE_NAMES[base] || (clean === 'und' ? 'Unknown' : clean.toUpperCase());
  const shortCode =
    base === 'und'
      ? 'UND'
      : base === 'jpn'
        ? 'JA'
        : base === 'eng'
          ? 'EN'
          : base === 'spa'
            ? 'ES'
            : base === 'fre' || base === 'fra'
              ? 'FR'
              : base === 'ger' || base === 'deu'
                ? 'DE'
                : base.slice(0, 2).toUpperCase();
  return { code: shortCode, label };
}

function normalizeAudioCodec(codecId: string): { label: string; browserSupported: boolean } {
  const upper = codecId.toUpperCase();
  if (upper.includes('AAC') || upper === 'MP4A') return { label: 'AAC', browserSupported: true };
  if (upper.includes('OPUS')) return { label: 'OPUS', browserSupported: true };
  if (upper.includes('FLAC')) return { label: 'FLAC', browserSupported: true };
  if (upper.includes('VORBIS')) return { label: 'VORBIS', browserSupported: true };
  if (upper.includes('MPEG/L3') || upper.includes('MP3')) return { label: 'MP3', browserSupported: true };
  if (upper.includes('PCM')) return { label: 'PCM', browserSupported: true };
  if (upper.includes('EAC3') || upper === 'EC-3') return { label: 'EAC3', browserSupported: false };
  if (upper.includes('AC3') || upper === 'AC-3') return { label: 'AC3', browserSupported: false };
  if (upper.includes('TRUEHD') || upper === 'MLPA') return { label: 'TrueHD', browserSupported: false };
  if (upper.includes('DTS')) return { label: 'DTS', browserSupported: false };
  return { label: codecId || 'Audio', browserSupported: true };
}

// ---------------------------------------------------------------------------
// EBML / Matroska (.mkv / .webm) parser
// ---------------------------------------------------------------------------

function readEbmlVintId(buf: Uint8Array, pos: number): { id: number; len: number } | null {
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

function readEbmlVintSize(
  buf: Uint8Array,
  pos: number,
): { size: number; len: number; unknown: boolean } | null {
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

  let val = first & (mask - 1);
  let allOnes = val === mask - 1;
  for (let i = 1; i < len; i += 1) {
    const b = buf[pos + i];
    if (b !== 0xff) allOnes = false;
    val = val * 256 + b;
  }
  return { size: val, len, unknown: allOnes };
}

function readUintBe(buf: Uint8Array, pos: number, size: number): number {
  let v = 0;
  for (let i = 0; i < size && pos + i < buf.length; i += 1) {
    v = v * 256 + buf[pos + i];
  }
  return v;
}

function readAscii(buf: Uint8Array, pos: number, size: number): string {
  const slice = buf.subarray(pos, Math.min(buf.length, pos + size));
  return new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(slice).replace(/\0+$/, '');
}

function parseMkvTrackEntry(
  buf: Uint8Array,
  start: number,
  end: number,
  baseOffset: number,
): ContainerTrackInfo | null {
  let pos = start;
  let trackNumber = 0;
  let trackType = 0;
  let trackTypeOffset: number | undefined;
  let flagDefault = true;
  let flagDefaultOffset: number | undefined;
  let flagForced = false;
  let codecId = '';
  let name = '';
  let language = 'und';
  let bcp47 = '';
  let channels: number | undefined;

  while (pos < end) {
    const elId = readEbmlVintId(buf, pos);
    if (!elId) break;
    const elSize = readEbmlVintSize(buf, pos + elId.len);
    if (!elSize || elSize.unknown) break;
    const dataStart = pos + elId.len + elSize.len;
    const dataEnd = Math.min(end, dataStart + elSize.size);

    switch (elId.id) {
      case 0xd7: // TrackNumber
        trackNumber = readUintBe(buf, dataStart, elSize.size);
        break;
      case 0x83: // TrackType (1=video, 2=audio, 17=sub)
        if (elSize.size === 1 && dataStart < buf.length) {
          trackType = buf[dataStart];
          trackTypeOffset = baseOffset + dataStart;
        }
        break;
      case 0x88: // FlagDefault
        if (elSize.size === 1 && dataStart < buf.length) {
          flagDefault = buf[dataStart] !== 0;
          flagDefaultOffset = baseOffset + dataStart;
        }
        break;
      case 0x55aa: // FlagForced
        flagForced = readUintBe(buf, dataStart, elSize.size) !== 0;
        break;
      case 0x86: // CodecID
        codecId = readAscii(buf, dataStart, elSize.size);
        break;
      case 0x536e: // Name
        name = readAscii(buf, dataStart, elSize.size);
        break;
      case 0x22b59c: // Language
        language = readAscii(buf, dataStart, elSize.size) || 'und';
        break;
      case 0x22b59d: // LanguageBCP47
        bcp47 = readAscii(buf, dataStart, elSize.size);
        break;
      case 0xe1: {
        // Audio settings
        let aPos = dataStart;
        while (aPos < dataEnd) {
          const aId = readEbmlVintId(buf, aPos);
          if (!aId) break;
          const aSize = readEbmlVintSize(buf, aPos + aId.len);
          if (!aSize || aSize.unknown) break;
          const aStart = aPos + aId.len + aSize.len;
          const aEnd = Math.min(dataEnd, aStart + aSize.size);
          if (aId.id === 0x9f) {
            channels = readUintBe(buf, aStart, aSize.size);
          }
          aPos = aEnd;
        }
        break;
      }
      default:
        break;
    }

    pos = dataEnd;
  }

  if (trackNumber <= 0) return null;
  if (trackType !== 1 && trackType !== 2 && trackType !== 0x11) return null;

  const kind: ContainerTrackInfo['kind'] =
    trackType === 2 ? 'audio' : trackType === 0x11 ? 'subtitle' : 'video';
  const langInfo = formatLanguageLabel(bcp47 || language);
  const codecInfo =
    kind === 'audio'
      ? normalizeAudioCodec(codecId)
      : { label: codecId.replace(/^S_TEXT\//i, '').replace(/^S_/, ''), browserSupported: true };

  return {
    trackNumber,
    kind,
    language: langInfo.label,
    languageCode: langInfo.code,
    name: name.trim(),
    codecId,
    codecLabel: codecInfo.label,
    channels,
    isDefault: flagDefault,
    isForced: flagForced,
    browserSupported: codecInfo.browserSupported,
    trackTypeOffset,
    flagDefaultOffset,
  };
}

export function parseMkvTracks(buf: Uint8Array, baseOffset = 0): ParsedContainerTracks | null {
  if (baseOffset === 0) {
    if (buf.length < 16 || buf[0] !== 0x1a || buf[1] !== 0x45 || buf[2] !== 0xdf || buf[3] !== 0xa3) {
      return null;
    }
  }

  const audioTracks: ContainerTrackInfo[] = [];
  const subtitleTracks: ContainerTrackInfo[] = [];
  let seekTracksOffset: number | undefined;

  let pos = 0;
  // Find Segment if starting at 0, otherwise scan top-level element directly (e.g. direct SeekHead Tracks offset)
  if (baseOffset === 0) {
    while (pos < buf.length) {
      const id = readEbmlVintId(buf, pos);
      if (!id) break;
      const sz = readEbmlVintSize(buf, pos + id.len);
      if (!sz) break;
      const dataStart = pos + id.len + sz.len;
      if (id.id === 0x18538067) {
        // Segment
        const segmentDataStart = dataStart;
        pos = dataStart;
        const limit = sz.unknown ? buf.length : Math.min(buf.length, dataStart + sz.size);
        while (pos < limit) {
          const childId = readEbmlVintId(buf, pos);
          if (!childId) break;
          const childSize = readEbmlVintSize(buf, pos + childId.len);
          if (!childSize || childSize.unknown) break;
          const cStart = pos + childId.len + childSize.len;
          const cEnd = Math.min(limit, cStart + childSize.size);

          if (childId.id === 0x114d9b74) {
            // SeekHead -> look for Tracks (0x1654AE6B) offset in case Tracks is after Clusters
            let sPos = cStart;
            while (sPos < cEnd) {
              const sId = readEbmlVintId(buf, sPos);
              if (!sId) break;
              const sSz = readEbmlVintSize(buf, sPos + sId.len);
              if (!sSz || sSz.unknown) break;
              const seStart = sPos + sId.len + sSz.len;
              const seEnd = Math.min(cEnd, seStart + sSz.size);
              if (sId.id === 0x4dbb) {
                let targetId = 0;
                let relPos = -1;
                let inner = seStart;
                while (inner < seEnd) {
                  const iId = readEbmlVintId(buf, inner);
                  if (!iId) break;
                  const iSz = readEbmlVintSize(buf, inner + iId.len);
                  if (!iSz || iSz.unknown) break;
                  const dStart = inner + iId.len + iSz.len;
                  const dEnd = Math.min(seEnd, dStart + iSz.size);
                  if (iId.id === 0x53ab) targetId = readUintBe(buf, dStart, iSz.size);
                  else if (iId.id === 0x53ac) relPos = readUintBe(buf, dStart, iSz.size);
                  inner = dEnd;
                }
                if (targetId === 0x1654ae6b && relPos >= 0) {
                  seekTracksOffset = segmentDataStart + relPos;
                }
              }
              sPos = seEnd;
            }
          } else if (childId.id === 0x1654ae6b) {
            // Tracks master
            if (cStart + childSize.size <= limit) {
              let tPos = cStart;
              while (tPos < cEnd) {
                const tId = readEbmlVintId(buf, tPos);
                if (!tId) break;
                const tSz = readEbmlVintSize(buf, tPos + tId.len);
                if (!tSz || tSz.unknown) break;
                const teStart = tPos + tId.len + tSz.len;
                const teEnd = Math.min(cEnd, teStart + tSz.size);
                if (tId.id === 0xae) {
                  const parsed = parseMkvTrackEntry(buf, teStart, teEnd, baseOffset);
                  if (parsed?.kind === 'audio') audioTracks.push(parsed);
                  else if (parsed?.kind === 'subtitle') subtitleTracks.push(parsed);
                }
                tPos = teEnd;
              }
              normalizeDefaultFlags(audioTracks);
              return { container: 'mkv', audioTracks, subtitleTracks };
            } else {
              // Tracks element started in buffer but extends beyond buffer end
              return {
                container: 'mkv',
                audioTracks,
                subtitleTracks,
                seekTracksOffset: baseOffset + pos,
                seekTracksSize: childId.len + childSize.len + childSize.size,
              };
            }
          } else if (childId.id === 0x1f43b675) {
            // Reached Cluster without seeing Tracks -> stop scanning Clusters
            break;
          }
          pos = cEnd;
        }
        break;
      }
      pos = dataStart + (sz.unknown ? 0 : sz.size);
    }
  } else {
    const id = readEbmlVintId(buf, 0);
    const sz = id ? readEbmlVintSize(buf, id.len) : null;
    if (id?.id === 0x1654ae6b && sz && !sz.unknown) {
      const cStart = id.len + sz.len;
      const cEnd = Math.min(buf.length, cStart + sz.size);
      let tPos = cStart;
      while (tPos < cEnd) {
        const tId = readEbmlVintId(buf, tPos);
        if (!tId) break;
        const tSz = readEbmlVintSize(buf, tPos + tId.len);
        if (!tSz || tSz.unknown) break;
        const teStart = tPos + tId.len + tSz.len;
        const teEnd = Math.min(cEnd, teStart + tSz.size);
        if (tId.id === 0xae) {
          const parsed = parseMkvTrackEntry(buf, teStart, teEnd, baseOffset);
          if (parsed?.kind === 'audio') audioTracks.push(parsed);
          else if (parsed?.kind === 'subtitle') subtitleTracks.push(parsed);
        }
        tPos = teEnd;
      }
      normalizeDefaultFlags(audioTracks);
      return { container: 'mkv', audioTracks, subtitleTracks };
    }
  }

  normalizeDefaultFlags(audioTracks);
  return { container: 'mkv', audioTracks, subtitleTracks, seekTracksOffset };
}

function normalizeDefaultFlags(tracks: ContainerTrackInfo[]): void {
  let seenDefault = false;
  for (const t of tracks) {
    if (t.isDefault) {
      if (seenDefault) t.isDefault = false;
      else seenDefault = true;
    }
  }
}

// ---------------------------------------------------------------------------
// MP4 / ISO-BMFF (.mp4 / .m4v / .mov) parser
// ---------------------------------------------------------------------------

function readBoxHeader(buf: Uint8Array, pos: number, end: number): { type: string; size: number; headerLen: number } | null {
  if (pos + 8 > end) return null;
  const rawSize =
    buf[pos] * 0x1000000 + (buf[pos + 1] << 16) + (buf[pos + 2] << 8) + buf[pos + 3];
  const type = String.fromCharCode(buf[pos + 4], buf[pos + 5], buf[pos + 6], buf[pos + 7]);
  if (rawSize === 1) {
    if (pos + 16 > end) return null;
    const hi = readUintBe(buf, pos + 8, 4);
    const lo = readUintBe(buf, pos + 12, 4);
    return { type, size: hi * 0x100000000 + lo, headerLen: 16 };
  }
  if (rawSize === 0) {
    return { type, size: end - pos, headerLen: 8 };
  }
  if (rawSize < 8) return null;
  return { type, size: rawSize, headerLen: 8 };
}

function decodeIso6392(packed: number): string {
  const c1 = ((packed >> 10) & 0x1f) + 0x60;
  const c2 = ((packed >> 5) & 0x1f) + 0x60;
  const c3 = (packed & 0x1f) + 0x60;
  const code = String.fromCharCode(c1, c2, c3);
  return /^[a-z]{3}$/.test(code) ? code : 'und';
}

export function parseMp4Tracks(buf: Uint8Array, baseOffset = 0): ParsedContainerTracks | null {
  if (buf.length < 16) return null;
  // Find 'moov' signature box inside buffer
  let moovStart = -1;
  let moovEnd = -1;
  let moovBoxOffset: number | undefined;
  let moovBoxSize: number | undefined;

  if (baseOffset === 0) {
    const first = readBoxHeader(buf, 0, buf.length);
    if (!first || (first.type !== 'ftyp' && first.type !== 'moov' && first.type !== 'free' && first.type !== 'wide')) {
      return null;
    }
  }

  for (let i = 4; i <= buf.length - 12; i += 1) {
    if (buf[i] === 0x6d && buf[i + 1] === 0x6f && buf[i + 2] === 0x6f && buf[i + 3] === 0x76) {
      const boxPos = i - 4;
      const box = readBoxHeader(buf, boxPos, buf.length);
      if (box && box.type === 'moov' && box.size >= 16 && box.size <= 32 * 1024 * 1024) {
        moovBoxOffset = baseOffset + boxPos;
        moovBoxSize = box.size;
        moovStart = boxPos + box.headerLen;
        moovEnd = Math.min(buf.length, boxPos + box.size);
        break;
      }
    }
  }

  if (moovStart < 0) return null;

  const audioTracks: ContainerTrackInfo[] = [];
  const subtitleTracks: ContainerTrackInfo[] = [];

  let pos = moovStart;
  while (pos < moovEnd) {
    const box = readBoxHeader(buf, pos, moovEnd);
    if (!box) break;
    const boxEnd = Math.min(moovEnd, pos + box.size);

    if (box.type === 'trak') {
      let trackId = 0;
      let tkhdFlagsOffset: number | undefined;
      let tkhdEnabled = true;
      let hdlrType = '';
      let hdlrTypeOffset: number | undefined;
      let handlerName = '';
      let langCode = 'und';
      let codecFourcc = '';
      let channels: number | undefined;

      let tPos = pos + box.headerLen;
      while (tPos < boxEnd) {
        const tBox = readBoxHeader(buf, tPos, boxEnd);
        if (!tBox) break;
        const tEnd = Math.min(boxEnd, tPos + tBox.size);

        if (tBox.type === 'tkhd' && tPos + tBox.headerLen + 20 <= tEnd) {
          const ver = buf[tPos + tBox.headerLen];
          tkhdFlagsOffset = baseOffset + tPos + tBox.headerLen + 3;
          tkhdEnabled = (buf[tPos + tBox.headerLen + 3] & 0x01) !== 0;
          const idOff = tPos + tBox.headerLen + (ver === 1 ? 20 : 12);
          if (idOff + 4 <= tEnd) {
            trackId = readUintBe(buf, idOff, 4);
          }
        } else if (tBox.type === 'mdia') {
          let mPos = tPos + tBox.headerLen;
          while (mPos < tEnd) {
            const mBox = readBoxHeader(buf, mPos, tEnd);
            if (!mBox) break;
            const mEnd = Math.min(tEnd, mPos + mBox.size);

            if (mBox.type === 'mdhd' && mPos + mBox.headerLen + 22 <= mEnd) {
              const ver = buf[mPos + mBox.headerLen];
              const langOff = mPos + mBox.headerLen + (ver === 1 ? 32 : 20);
              if (langOff + 2 <= mEnd) {
                langCode = decodeIso6392(readUintBe(buf, langOff, 2));
              }
            } else if (mBox.type === 'hdlr' && mPos + mBox.headerLen + 12 <= mEnd) {
              const htOff = mPos + mBox.headerLen + 8;
              hdlrType = String.fromCharCode(buf[htOff], buf[htOff + 1], buf[htOff + 2], buf[htOff + 3]);
              hdlrTypeOffset = baseOffset + htOff;
              const nameOff = mPos + mBox.headerLen + 24;
              if (nameOff < mEnd) {
                handlerName = readAscii(buf, nameOff, mEnd - nameOff);
              }
            } else if (mBox.type === 'minf') {
              let miPos = mPos + mBox.headerLen;
              while (miPos < mEnd) {
                const miBox = readBoxHeader(buf, miPos, mEnd);
                if (!miBox) break;
                const miEnd = Math.min(mEnd, miPos + miBox.size);
                if (miBox.type === 'stbl') {
                  let stPos = miPos + miBox.headerLen;
                  while (stPos < miEnd) {
                    const stBox = readBoxHeader(buf, stPos, miEnd);
                    if (!stBox) break;
                    const stEnd = Math.min(miEnd, stPos + stBox.size);
                    if (stBox.type === 'stsd' && stPos + stBox.headerLen + 16 <= stEnd) {
                      const entryPos = stPos + stBox.headerLen + 8;
                      const entryBox = readBoxHeader(buf, entryPos, stEnd);
                      if (entryBox) {
                        codecFourcc = entryBox.type;
                        if (entryPos + 26 <= stEnd) {
                          channels = readUintBe(buf, entryPos + 24, 2);
                        }
                      }
                    }
                    stPos = stEnd;
                  }
                }
                miPos = miEnd;
              }
            }
            mPos = mEnd;
          }
        }
        tPos = tEnd;
      }

      if (trackId > 0 && (hdlrType === 'soun' || hdlrType === 'sbtl' || hdlrType === 'text')) {
        const langInfo = formatLanguageLabel(langCode);
        const kind = hdlrType === 'soun' ? 'audio' : 'subtitle';
        const codecInfo = normalizeAudioCodec(codecFourcc);
        const entry: ContainerTrackInfo = {
          trackNumber: trackId,
          kind,
          language: langInfo.label,
          languageCode: langInfo.code,
          name: handlerName.trim(),
          codecId: codecFourcc,
          codecLabel: kind === 'audio' ? codecInfo.label : codecFourcc,
          channels,
          isDefault: tkhdEnabled,
          isForced: false,
          browserSupported: codecInfo.browserSupported,
          tkhdFlagsOffset,
          hdlrTypeOffset,
        };
        if (kind === 'audio') audioTracks.push(entry);
        else subtitleTracks.push(entry);
      }
    }
    pos = boxEnd;
  }

  const truncated = moovBoxOffset !== undefined && moovBoxSize !== undefined && moovBoxOffset + moovBoxSize > baseOffset + buf.length;
  return {
    container: 'mp4',
    audioTracks,
    subtitleTracks,
    ...(truncated ? { moovOffset: moovBoxOffset, moovSize: moovBoxSize } : {}),
  };
}

export function computeAudioTrackPatches(
  parsed: ParsedContainerTracks,
  selectedTrackNumber: number,
): BytePatch[] {
  const patches: BytePatch[] = [];
  if (!parsed.audioTracks.some((t) => t.trackNumber === selectedTrackNumber)) {
    return patches;
  }

  if (parsed.container === 'mkv') {
    for (const track of parsed.audioTracks) {
      const keep = track.trackNumber === selectedTrackNumber;
      if (track.trackTypeOffset !== undefined) {
        patches.push({ offset: track.trackTypeOffset, value: keep ? 0x02 : 0x10 });
      }
      if (track.flagDefaultOffset !== undefined) {
        patches.push({ offset: track.flagDefaultOffset, value: keep ? 0x01 : 0x00 });
      }
    }
  } else if (parsed.container === 'mp4') {
    for (const track of parsed.audioTracks) {
      const keep = track.trackNumber === selectedTrackNumber;
      if (track.hdlrTypeOffset !== undefined) {
        const replacement = keep ? 'soun' : 'data';
        for (let i = 0; i < 4; i += 1) {
          patches.push({ offset: track.hdlrTypeOffset + i, value: replacement.charCodeAt(i) });
        }
      }
      if (track.tkhdFlagsOffset !== undefined) {
        patches.push({ offset: track.tkhdFlagsOffset, value: keep ? 0x07 : 0x00 });
      }
    }
  }

  return patches;
}
