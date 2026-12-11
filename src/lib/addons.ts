import type {
  AddonManifest,
  ContentType,
  ManagedAddon,
  MetaDetails,
  MetaPreview,
  NormalizedStream,
  RawStream,
  StreamBadges,
  SubtitleTrack,
} from '../types/nuvio';

export const DEFAULT_ADDON_URLS = [
  'https://v3-cinemeta.strem.io/manifest.json',
  'https://opensubtitles-v3.strem.io/manifest.json',
];

export const RECOMMENDED_ADDONS: Array<{ name: string; description: string; url: string; category: string }> = [
  {
    name: 'Cinemeta',
    description: 'Official metadata & popular movie/series catalogs (IMDb, cast, episodes).',
    url: 'https://v3-cinemeta.strem.io/manifest.json',
    category: 'Metadata & Catalogs',
  },
  {
    name: 'OpenSubtitles v3',
    description: 'Multi-language subtitles across movies and series.',
    url: 'https://opensubtitles-v3.strem.io/manifest.json',
    category: 'Subtitles',
  },
  {
    name: 'WatchHub',
    description: 'Official streaming platform links and availability lookup.',
    url: 'https://watchhub.strem.io/manifest.json',
    category: 'Streaming Links',
  },
  {
    name: 'Torrentio',
    description: 'Community torrent & Debrid stream provider (configure with Debrid for instant browser playback).',
    url: 'https://torrentio.strem.fun/manifest.json',
    category: 'Streams (Debrid)',
  },
];

const jsonCache = new Map<string, { expiresAt: number; data: unknown }>();
const CACHE_TTL_MS = 5 * 60_000;

export function normalizeManifestUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new Error('Enter an addon manifest URL.');

  let withScheme = trimmed;
  if (trimmed.startsWith('stremio://')) {
    withScheme = `https://${trimmed.slice('stremio://'.length)}`;
  } else if (!/^https?:\/\//i.test(trimmed)) {
    withScheme = `https://${trimmed}`;
  }

  const withoutHash = withScheme.split('#')[0];
  const qIndex = withoutHash.indexOf('?');
  const pathPart = (qIndex >= 0 ? withoutHash.slice(0, qIndex) : withoutHash).replace(/\/+$/, '');
  const queryPart = qIndex >= 0 ? withoutHash.slice(qIndex) : '';
  const manifestPath = pathPart.endsWith('/manifest.json') ? pathPart : `${pathPart}/manifest.json`;
  return manifestPath + queryPart;
}

export function addonTransportBaseUrl(manifestUrl: string): string {
  const qIndex = manifestUrl.indexOf('?');
  const pathPart = qIndex >= 0 ? manifestUrl.slice(0, qIndex) : manifestUrl;
  return pathPart.replace(/\/manifest\.json$/i, '');
}

export function buildAddonResourceUrl(
  manifestUrl: string,
  resource: string,
  type: string,
  id: string,
  extra?: Record<string, string | number | undefined>,
): string {
  const baseUrl = addonTransportBaseUrl(manifestUrl);
  const qIndex = manifestUrl.indexOf('?');
  const query = qIndex >= 0 ? manifestUrl.slice(qIndex) : '';
  const encodedId = encodeURIComponent(id);

  let extraSegment = '';
  if (extra) {
    const pairs = Object.entries(extra)
      .filter(([, v]) => v !== undefined && String(v).trim() !== '')
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
    if (pairs.length > 0) {
      extraSegment = `/${pairs.join('&')}`;
    }
  }

  return `${baseUrl}/${resource}/${encodeURIComponent(type)}/${encodedId}${extraSegment}.json${query}`;
}

export function buildProxyUrl(targetUrl: string, headers?: Record<string, string>): string {
  const params = new URLSearchParams();
  params.set('url', targetUrl);
  if (headers && Object.keys(headers).length > 0) {
    const json = JSON.stringify(headers);
    const bytes = new TextEncoder().encode(json);
    let binary = '';
    bytes.forEach((b) => {
      binary += String.fromCharCode(b);
    });
    const b64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    params.set('h', b64);
  }
  return `/api/proxy?${params.toString()}`;
}

export function buildStreamProxyUrl(
  targetUrl: string,
  headers?: Record<string, string>,
  audioTrack?: number,
): string {
  const params = new URLSearchParams();
  params.set('url', targetUrl);
  if (headers && Object.keys(headers).length > 0) {
    const json = JSON.stringify(headers);
    const bytes = new TextEncoder().encode(json);
    let binary = '';
    bytes.forEach((b) => {
      binary += String.fromCharCode(b);
    });
    const b64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    params.set('h', b64);
  }
  if (typeof audioTrack === 'number' && Number.isFinite(audioTrack) && audioTrack > 0) {
    params.set('audioTrack', String(audioTrack));
  }
  return `/api/stream?${params.toString()}`;
}

export function buildTracksUrl(targetUrl: string, headers?: Record<string, string>): string {
  const params = new URLSearchParams();
  params.set('url', targetUrl);
  if (headers && Object.keys(headers).length > 0) {
    const json = JSON.stringify(headers);
    const bytes = new TextEncoder().encode(json);
    let binary = '';
    bytes.forEach((b) => {
      binary += String.fromCharCode(b);
    });
    const b64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    params.set('h', b64);
  }
  return `/api/tracks?${params.toString()}`;
}

export function buildMkvHlsPlaylistUrl(
  targetUrl: string,
  headers?: Record<string, string>,
  audioTrack?: number,
): string {
  const params = new URLSearchParams();
  params.set('url', targetUrl);
  if (headers && Object.keys(headers).length > 0) {
    const json = JSON.stringify(headers);
    const bytes = new TextEncoder().encode(json);
    let binary = '';
    bytes.forEach((b) => {
      binary += String.fromCharCode(b);
    });
    const b64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    params.set('h', b64);
  }
  if (typeof audioTrack === 'number' && Number.isFinite(audioTrack) && audioTrack > 0) {
    params.set('audioTrack', String(audioTrack));
  }
  return `/api/mkv/playlist.m3u8?${params.toString()}`;
}

export function buildMkvInfoUrl(
  targetUrl: string,
  headers?: Record<string, string>,
  audioTrack?: number,
): string {
  const params = new URLSearchParams();
  params.set('url', targetUrl);
  if (headers && Object.keys(headers).length > 0) {
    const json = JSON.stringify(headers);
    const bytes = new TextEncoder().encode(json);
    let binary = '';
    bytes.forEach((b) => {
      binary += String.fromCharCode(b);
    });
    const b64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    params.set('h', b64);
  }
  if (typeof audioTrack === 'number' && Number.isFinite(audioTrack) && audioTrack > 0) {
    params.set('audioTrack', String(audioTrack));
  }
  return `/api/mkv/info?${params.toString()}`;
}

export function buildSubtitleProxyUrl(targetUrl: string, headers?: Record<string, string>): string {
  const params = new URLSearchParams();
  params.set('url', targetUrl);
  if (headers && Object.keys(headers).length > 0) {
    const json = JSON.stringify(headers);
    const bytes = new TextEncoder().encode(json);
    let binary = '';
    bytes.forEach((b) => {
      binary += String.fromCharCode(b);
    });
    const b64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    params.set('h', b64);
  }
  return `/api/subtitle?${params.toString()}`;
}

export async function fetchAddonJson<T>(url: string, forceRefresh = false): Promise<T> {
  if (!forceRefresh) {
    const cached = jsonCache.get(url);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data as T;
    }
  }

  let data: unknown = null;
  let lastError: unknown = null;

  // Try direct fetch first for CORS-enabled public addons (fast, edge cached)
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) {
      data = await res.json();
    } else {
      lastError = new Error(`HTTP ${res.status}`);
    }
  } catch (err) {
    lastError = err;
  }

  // Fallback to Cloudflare Worker /api/proxy for CORS-restricted or geo-filtered addons
  if (!data) {
    const proxyRes = await fetch(buildProxyUrl(url), {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!proxyRes.ok) {
      const msg = lastError instanceof Error ? lastError.message : `Proxy HTTP ${proxyRes.status}`;
      throw new Error(msg);
    }
    data = await proxyRes.json();
  }

  jsonCache.set(url, { expiresAt: Date.now() + CACHE_TTL_MS, data });
  return data as T;
}

export async function fetchAddonManifest(manifestUrl: string, forceRefresh = false): Promise<AddonManifest> {
  const normalized = normalizeManifestUrl(manifestUrl);
  const manifest = await fetchAddonJson<AddonManifest>(normalized, forceRefresh);
  if (!manifest || !manifest.id || !manifest.name) {
    throw new Error('Invalid Stremio addon manifest.');
  }
  return manifest;
}

export function addonSupportsResource(
  manifest: AddonManifest | undefined,
  resourceName: string,
  type?: string,
  id?: string,
): boolean {
  if (!manifest?.resources) return false;
  for (const res of manifest.resources) {
    if (typeof res === 'string') {
      if (res !== resourceName) continue;
      if (type && manifest.types && !manifest.types.includes(type)) continue;
      if (id && manifest.idPrefixes?.length && !manifest.idPrefixes.some((p) => id.startsWith(p))) continue;
      return true;
    }
    if (res.name !== resourceName) continue;
    const types = res.types ?? manifest.types ?? [];
    if (type && types.length > 0 && !types.includes(type)) continue;
    const prefixes = res.idPrefixes ?? manifest.idPrefixes ?? [];
    if (id && prefixes.length > 0 && !prefixes.some((p) => id.startsWith(p))) continue;
    return true;
  }
  return false;
}

export async function fetchAddonCatalog(
  addon: ManagedAddon,
  type: string,
  catalogId: string,
  extra?: Record<string, string | number | undefined>,
): Promise<MetaPreview[]> {
  const url = buildAddonResourceUrl(addon.manifestUrl, 'catalog', type, catalogId, extra);
  const res = await fetchAddonJson<{ metas?: MetaPreview[] }>(url);
  const baseUrl = addonTransportBaseUrl(addon.manifestUrl);
  return (res.metas || []).map((m) => ({
    ...m,
    type: m.type || type,
    addonBaseUrl: baseUrl,
  }));
}

export async function fetchMetaFromAddons(
  addons: ManagedAddon[],
  type: ContentType,
  id: string,
): Promise<MetaDetails | null> {
  const attempts: Array<{ addon: ManagedAddon; queryType: string }> = [];
  const seen = new Set<string>();

  const addAttempt = (addon: ManagedAddon, queryType: string) => {
    const key = `${addon.manifestUrl}::${queryType}`;
    if (seen.has(key)) return;
    seen.add(key);
    attempts.push({ addon, queryType });
  };

  // 1. Exact resource+type+prefix matches
  for (const addon of addons) {
    if (!addon.enabled || !addon.manifest) continue;
    if (addonSupportsResource(addon.manifest, 'meta', type, id)) {
      addAttempt(addon, type);
    }
  }

  // 2. Alternate types (helpful for anime mal:/kitsu:/anilist: stored as 'series' vs 'anime')
  const isAnimePrefix = /^(mal|kitsu|anilist|anidb):/i.test(id);
  const altTypes = isAnimePrefix ? ['anime', 'series', 'movie'] : ['series', 'movie', 'anime'];
  for (const altType of altTypes) {
    for (const addon of addons) {
      if (!addon.enabled || !addon.manifest) continue;
      if (addonSupportsResource(addon.manifest, 'meta', altType, id)) {
        addAttempt(addon, altType);
      }
    }
  }

  // 3. Any enabled meta addon regardless of idPrefix (e.g. AIOMetadata supporting custom prefixes)
  for (const addon of addons) {
    if (!addon.enabled || !addon.manifest) continue;
    if (addonSupportsResource(addon.manifest, 'meta')) {
      addAttempt(addon, type);
    }
  }

  // 4. Cinemeta fallback (especially for tt... IDs when user uses AIOMetadata or Cinemeta isn't installed)
  const fallbackCinemeta: ManagedAddon = {
    manifestUrl: 'https://v3-cinemeta.strem.io/manifest.json',
    enabled: true,
    isRefreshing: false,
  };
  addAttempt(fallbackCinemeta, type);
  if (type !== 'series') addAttempt(fallbackCinemeta, 'series');

  for (const { addon, queryType } of attempts) {
    try {
      const url = buildAddonResourceUrl(addon.manifestUrl, 'meta', queryType, id);
      const res = await fetchAddonJson<{ meta?: MetaDetails }>(url);
      if (res.meta && res.meta.name) {
        return {
          ...res.meta,
          id: res.meta.id || id,
          type: res.meta.type || queryType,
          addonBaseUrl: addonTransportBaseUrl(addon.manifestUrl),
        };
      }
    } catch {
      // Try next meta addon
    }
  }
  return null;
}

const SMALL_CAPS_MAP: Record<string, string> = {
  ᴀ: 'a', ʙ: 'b', ᴄ: 'c', ᴅ: 'd', ᴇ: 'e', ꜰ: 'f', ɢ: 'g', ʜ: 'h', ɪ: 'i',
  ᴊ: 'j', ᴋ: 'k', ʟ: 'l', ᴍ: 'm', ɴ: 'n', ᴏ: 'o', ᴘ: 'p', ǫ: 'q', ʀ: 'r',
  s: 's', ᴛ: 't', ᴜ: 'u', ᴠ: 'v', ᴡ: 'w', ʏ: 'y', ᴢ: 'z',
};

function normalizeStreamMetaText(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀᴛᴜᴠᴡʏᴢ]/g, (ch) => SMALL_CAPS_MAP[ch] || ch);
}

function parseSizeToBytes(sizeText?: string, fallbackBytes?: number): number | undefined {
  if (typeof fallbackBytes === 'number' && Number.isFinite(fallbackBytes) && fallbackBytes > 0) {
    return fallbackBytes;
  }
  if (!sizeText) return undefined;
  const m = sizeText.match(/(\d+(?:\.\d+)?)\s*(TB|TiB|GB|GiB|MB|MiB|KB|KiB)/i);
  if (!m) return undefined;
  const val = Number(m[1]);
  if (!Number.isFinite(val)) return undefined;
  const unit = m[2].toUpperCase();
  if (unit.startsWith('T')) return val * 1024 * 1024 * 1024 * 1024;
  if (unit.startsWith('G')) return val * 1024 * 1024 * 1024;
  if (unit.startsWith('M')) return val * 1024 * 1024;
  return val * 1024;
}

export function parseStreamBadges(raw: RawStream): StreamBadges {
  const rawText = [raw.name, raw.title, raw.description, raw.behaviorHints?.filename]
    .filter(Boolean)
    .join(' ');
  const text = normalizeStreamMetaText(rawText);

  const resMatch = text.match(/\b(2160p|4K|UHD|1080p|FHD|720p|HD|480p|SD)\b/i);
  const resolution = resMatch
    ? resMatch[1].toUpperCase() === 'UHD' || resMatch[1].toUpperCase() === '2160P'
      ? '4K'
      : resMatch[1].toUpperCase() === 'FHD'
        ? '1080P'
        : resMatch[1].toUpperCase() === 'HD'
          ? '720P'
          : resMatch[1].toUpperCase() === 'SD'
            ? '480P'
            : resMatch[1].toUpperCase()
    : undefined;

  const hdrMatch = text.match(/\b(Dolby\s*Vision|DoVi|DV|HDR10\+|HDR10|HDR|HLG)\b/i);
  const hdr = hdrMatch
    ? /vision|dovi|dv/i.test(hdrMatch[1])
      ? 'DV'
      : hdrMatch[1].toUpperCase()
    : undefined;

  const audioMatch = text.match(/\b(Atmos|TrueHD|DTS-HD(?:\s*MA)?|DTS|EAC3|DD\+|AC3|FLAC|AAC|OPUS|7\.1|5\.1)\b/i);
  const audio = audioMatch ? audioMatch[1].toUpperCase() : undefined;

  const videoCodec: StreamBadges['videoCodec'] = /\b(AV1)\b/i.test(text)
    ? 'AV1'
    : /\b(HEVC|H\.?265|x265)\b/i.test(text)
      ? 'HEVC'
      : /\b(AVC|H\.?264|x264)\b/i.test(text)
        ? 'AVC'
        : undefined;

  const hasBrowserCodec = /\b(AAC|OPUS|FLAC|MP3|VORBIS)\b/i.test(text);
  const hasUnsupportedAudio = /\b(TrueHD|DTS-HD|DTS)\b/i.test(text);
  const browserAudioRisk = hasUnsupportedAudio && !hasBrowserCodec;

  const srcMatch = text.match(/\b(REMUX|BluRay|BDRip|WEB-DL|WEBRip|HDTV|CAM)\b/i);
  const source = srcMatch ? srcMatch[1].toUpperCase() : undefined;

  const sizeMatch = text.match(/(\d+(?:\.\d+)?\s*(?:GB|MB|GiB|MiB))/i);
  const sizeText =
    sizeMatch?.[1] ||
    (raw.behaviorHints?.videoSize
      ? `${(raw.behaviorHints.videoSize / (1024 * 1024 * 1024)).toFixed(2)} GB`
      : undefined);
  const sizeBytes = parseSizeToBytes(sizeText, raw.behaviorHints?.videoSize);

  const seederMatch = text.match(/(?:👤|seeders?:?\s*|S:\s*)(\d+)/i);
  const seeders = seederMatch ? Number(seederMatch[1]) : undefined;

  const isDualAudio = /\b(Dual[\s._-]*Audio|Multi[\s._-]*Audio)\b/i.test(text);
  const isDubbed = /\b(Dubbed|DUB)\b/i.test(text);
  const isSubbed = /\b(Subbed|SUB)\b/i.test(text);

  const langSet = new Set<string>();
  const langChecks: Array<[RegExp, string]> = [
    [/\b(JPN|JP|JA|Japanese)\b/i, 'JA'],
    [/\b(ENG|EN|English)\b/i, 'EN'],
    [/\b(SPA|ES|Spanish|Latino|Castellano)\b/i, 'ES'],
    [/\b(FRE|FRA|FR|French)\b/i, 'FR'],
    [/\b(GER|DEU|DE|German)\b/i, 'DE'],
    [/\b(ITA|IT|Italian)\b/i, 'IT'],
    [/\b(POR|PT|Portuguese)\b/i, 'PT'],
    [/\b(KOR|KO|Korean)\b/i, 'KO'],
    [/\b(CHI|ZHO|ZH|Chinese)\b/i, 'ZH'],
    [/\b(RUS|RU|Russian)\b/i, 'RU'],
  ];
  for (const [re, code] of langChecks) {
    if (re.test(text)) langSet.add(code);
  }
  const languages = langSet.size > 0 ? Array.from(langSet) : undefined;

  const isCached = /⚡|\[\s*(?:RD|AD|PM|TB|ED)\+\s*\]|instant|cached/i.test(text);
  const isTorrent = Boolean(raw.infoHash && !raw.url);
  const url = raw.url || '';
  const filename = raw.behaviorHints?.filename || '';
  const urlAndFile = `${url} ${filename}`;
  const isHls = /\.m3u8($|\?)/i.test(url) || /\bHLS\b/i.test(text);
  const format: StreamBadges['format'] = isHls
    ? 'HLS'
    : /\.(mp4|m4v|mov)($|\?|\b)/i.test(urlAndFile) || /\b(MP4|M4V)\b/i.test(text)
      ? 'MP4'
      : /\.webm($|\?|\b)/i.test(urlAndFile) || /\bWEBM\b/i.test(text)
        ? 'WEBM'
        : /\.mkv($|\?|\b)/i.test(urlAndFile) || /\b(MKV|REMUX)\b/i.test(text)
          ? 'MKV'
          : undefined;
  const isDirect = Boolean(url && !isTorrent);

  return {
    resolution,
    hdr,
    audio,
    source,
    format,
    videoCodec,
    sizeText,
    sizeBytes,
    seeders,
    languages,
    isDualAudio: isDualAudio || (languages ? languages.length >= 2 : false),
    isDubbed,
    isSubbed,
    browserAudioRisk,
    isCached,
    isTorrent,
    isHls,
    isDirect,
  };
}

function computeQualityScore(badges: StreamBadges): number {
  let score = 0;
  if (badges.isDirect) score += 1000;
  if (badges.isCached) score += 500;
  if (badges.resolution === '4K') score += 400;
  else if (badges.resolution === '1080P') score += 300;
  else if (badges.resolution === '720P') score += 200;
  else if (badges.resolution === '480P') score += 100;
  if (badges.hdr) score += 40;
  if (badges.audio?.includes('ATMOS') || badges.audio?.includes('TRUEHD')) score += 25;
  if (badges.seeders) score += Math.min(badges.seeders, 100);
  return score;
}

export async function fetchStreamsFromAddon(
  addon: ManagedAddon,
  type: ContentType,
  videoId: string,
): Promise<NormalizedStream[]> {
  const url = buildAddonResourceUrl(addon.manifestUrl, 'stream', type, videoId);
  const res = await fetchAddonJson<{ streams?: RawStream[] }>(url, true);
  const addonName = addon.userSetName || addon.manifest?.name || 'Addon';
  const addonLogo = addon.manifest?.logo;

  return (res.streams || []).map((raw, idx) => {
    const badges = parseStreamBadges(raw);
    return {
      id: `${addon.manifest?.id || addonName}-${idx}-${raw.infoHash || raw.url || raw.externalUrl || idx}`,
      addonName,
      addonLogo,
      name: raw.name || addonName,
      description: raw.title || raw.description || raw.behaviorHints?.filename || raw.url || 'Stream',
      url: raw.url,
      ytId: raw.ytId,
      infoHash: raw.infoHash,
      fileIdx: raw.fileIdx,
      externalUrl: raw.externalUrl,
      headers: raw.behaviorHints?.proxyHeaders?.request,
      subtitles: raw.subtitles,
      badges,
      qualityScore: computeQualityScore(badges),
      raw,
    };
  });
}

export async function fetchSubtitlesFromAddons(
  addons: ManagedAddon[],
  type: ContentType,
  videoId: string,
  extra?: Record<string, string | number | undefined>,
  imdbFallback?: { imdbId?: string; season?: number; episode?: number },
): Promise<SubtitleTrack[]> {
  const videoCandidates = [videoId];
  if (
    imdbFallback?.imdbId &&
    !videoId.startsWith('tt') &&
    typeof imdbFallback.season === 'number' &&
    typeof imdbFallback.episode === 'number'
  ) {
    videoCandidates.push(`${imdbFallback.imdbId}:${imdbFallback.season}:${imdbFallback.episode}`);
  } else if (imdbFallback?.imdbId && !videoId.startsWith('tt')) {
    videoCandidates.push(imdbFallback.imdbId);
  }

  const tasks: Array<Promise<SubtitleTrack[]>> = [];
  for (const vid of videoCandidates) {
    const targets = addons.filter((a) => a.enabled && addonSupportsResource(a.manifest, 'subtitles', type, vid));
    for (const addon of targets) {
      tasks.push(
        (async () => {
          try {
            const url = buildAddonResourceUrl(addon.manifestUrl, 'subtitles', type, vid, extra);
            const res = await fetchAddonJson<{ subtitles?: Array<{ id?: string; url?: string; lang?: string }> }>(url, true);
            const addonName = addon.userSetName || addon.manifest?.name || 'Subtitles';
            return (res.subtitles || [])
              .filter((s) => Boolean(s.url))
              .map((s, idx) => ({
                id: `${addonName}-${vid}-${s.id || idx}-${s.lang || 'und'}`,
                url: s.url!,
                lang: s.lang || 'und',
                label: `${(s.lang || 'Unknown').toUpperCase()} · ${addonName}`,
                addonName,
              }));
          } catch {
            return [];
          }
        })(),
      );
    }
  }

  const results = await Promise.allSettled(tasks);
  const seen = new Set<string>();
  const tracks: SubtitleTrack[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled') {
      for (const t of r.value) {
        if (!seen.has(t.url)) {
          seen.add(t.url);
          tracks.push(t);
        }
      }
    }
  }
  return tracks;
}
