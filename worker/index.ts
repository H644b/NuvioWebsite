import { isHlsPlaylist, rewriteHlsManifest } from './hls';
import {
  buildHlsVodPlaylist,
  buildInitSegment,
  buildMediaSegment,
  buildSegmentPlan,
  extractFirstAudioFrame,
  findEbmlElementInSlice,
  parseClusterRange,
  parseCuesSection,
  parseInfoSection,
  parseTracksSection,
  scanMkvHead,
  selectRemuxTracks,
  type MkvHeaderScan,
  type MkvSegmentPlanItem,
} from './mkvRemux';
import { buildUpstreamHeaders, decodeCustomHeaders, validateTargetUrl } from './ssrf';
import { convertSubtitleToVtt, decodeSubtitleBytes } from './subtitles';
import {
  computeAudioTrackPatches,
  parseMkvTracks,
  parseMp4Tracks,
  type BytePatch,
  type ParsedContainerTracks,
} from './tracks';

export interface Env {
  ASSETS: Fetcher;
  TMDB_API_KEY?: string;
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers':
    'Content-Length, Content-Range, Accept-Ranges, Content-Type, X-Nuvio-Mkv-Video, X-Nuvio-Mkv-Audio, X-Nuvio-Mkv-Warning',
};

interface TrackProbeResult extends ParsedContainerTracks {
  resolvedHost?: string;
  contentType?: string;
  totalSize?: number | null;
  slateTitle?: string;
  slateBody?: string;
}

const TRACKS_CACHE_TTL_MS = 5 * 60_000;
const tracksCache = new Map<string, { expiresAt: number; data: TrackProbeResult }>();

interface CachedMkvHeader {
  directUrl: string;
  totalSize: number;
  scan: MkvHeaderScan;
  segments?: MkvSegmentPlanItem[];
}

const mkvMetaCache = new Map<string, { expiresAt: number; data: CachedMkvHeader }>();

function jsonResponse(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function handleOptions(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      ...CORS_HEADERS,
      'Access-Control-Max-Age': '86400',
    },
  });
}

async function safeFetchWithRedirects(
  initialUrl: string,
  init: { method: string; headers: Headers; body?: ReadableStream<Uint8Array> | null },
  maxHops = 6,
): Promise<{ response: Response; finalUrl: string }> {
  let currentUrl = initialUrl;
  let method = init.method;
  let body = init.body;

  for (let hop = 0; hop <= maxHops; hop += 1) {
    const res = await fetch(currentUrl, {
      method,
      headers: init.headers,
      body: method !== 'GET' && method !== 'HEAD' ? body : undefined,
      redirect: 'manual',
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('Location');
      if (!loc || hop === maxHops) {
        return { response: res, finalUrl: currentUrl };
      }
      const nextUrl = new URL(loc, currentUrl).toString();
      const check = validateTargetUrl(nextUrl);
      if (!check.ok) {
        throw new Error(`Redirect target blocked: ${check.error}`);
      }
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
      }
      currentUrl = check.url.toString();
      continue;
    }

    return { response: res, finalUrl: currentUrl };
  }

  throw new Error('Too many redirects');
}

async function fetchRangeBytes(
  targetUrl: string,
  customHeaders: Record<string, string>,
  start: number,
  end: number,
  clientUa?: string | null,
): Promise<{
  bytes: Uint8Array;
  totalSize: number | null;
  rangeStart: number;
  finalUrl: string;
  contentType: string;
  slateTitle?: string;
  slateBody?: string;
}> {
  const upstreamHeaders = buildUpstreamHeaders(customHeaders, {
    Range: `bytes=${start}-${end}`,
    Accept: '*/*',
    ...(clientUa ? { 'User-Agent': clientUa } : {}),
  });

  let currentUrl = targetUrl;
  let res: Response | null = null;
  for (let hop = 0; hop < 6; hop += 1) {
    res = await fetch(currentUrl, {
      method: 'GET',
      headers: upstreamHeaders,
      redirect: 'manual',
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('Location');
      if (!loc) break;
      const nextUrl = new URL(loc, currentUrl);
      const check = validateTargetUrl(nextUrl.toString());
      if (!check.ok) {
        throw new Error(`Redirect target blocked: ${check.error}`);
      }
      if (nextUrl.hostname.toLowerCase().includes('slate.')) {
        return {
          bytes: new Uint8Array(0),
          totalSize: null,
          rangeStart: start,
          finalUrl: nextUrl.toString(),
          contentType: 'video/mp4',
          slateTitle: nextUrl.searchParams.get('title') || 'Stream slate error',
          slateBody: nextUrl.searchParams.get('body') || 'Upstream redirected to an error slate.',
        };
      }
      currentUrl = check.url.toString();
      continue;
    }
    break;
  }

  if (!res || !res.ok) {
    throw new Error(`Upstream range request failed (${res?.status ?? 'network'})`);
  }
  const cr = res.headers.get('Content-Range');
  let totalSize: number | null = null;
  let rangeStart = start;
  if (cr) {
    const m = cr.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/i);
    if (m) {
      rangeStart = Number(m[1]);
      if (m[3] !== '*') totalSize = Number(m[3]);
    }
  }
  const ab = await res.arrayBuffer();
  return {
    bytes: new Uint8Array(ab),
    totalSize,
    rangeStart,
    finalUrl: currentUrl,
    contentType: res.headers.get('Content-Type') || '',
  };
}

async function resolveContainerTracks(
  targetUrl: string,
  encodedHeaders: string | null,
  clientUa?: string | null,
): Promise<TrackProbeResult> {
  const cacheKey = `${targetUrl}|${encodedHeaders || ''}`;
  const cached = tracksCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const customHeaders = decodeCustomHeaders(encodedHeaders);
  const head = await fetchRangeBytes(targetUrl, customHeaders, 0, 262_143, clientUa);

  const resolvedHost = (() => {
    try {
      return new URL(head.finalUrl).hostname;
    } catch {
      return undefined;
    }
  })();

  if (head.slateTitle || head.slateBody) {
    return {
      container: 'unknown',
      audioTracks: [],
      subtitleTracks: [],
      resolvedHost,
      contentType: head.contentType,
      totalSize: head.totalSize,
      slateTitle: head.slateTitle,
      slateBody: head.slateBody,
    };
  }

  const directUrl = head.finalUrl || targetUrl;

  let parsed = parseMkvTracks(head.bytes, 0);
  if (parsed && parsed.audioTracks.length === 0 && parsed.seekTracksOffset !== undefined && parsed.seekTracksOffset > 0) {
    try {
      const fetchLen = Math.min(262_144, Math.max(65_536, (parsed.seekTracksSize || 65_536) + 4096));
      const tail = await fetchRangeBytes(
        directUrl,
        customHeaders,
        parsed.seekTracksOffset,
        parsed.seekTracksOffset + fetchLen - 1,
        clientUa,
      );
      const tailParsed = parseMkvTracks(tail.bytes, tail.rangeStart);
      if (tailParsed && tailParsed.audioTracks.length > 0) {
        parsed = tailParsed;
      }
    } catch {
      // Keep original
    }
  }

  if (!parsed) {
    parsed = parseMp4Tracks(head.bytes, 0);
    if (parsed && parsed.moovOffset !== undefined && parsed.moovSize && parsed.moovSize <= 8 * 1024 * 1024) {
      try {
        const fullMoov = await fetchRangeBytes(
          directUrl,
          customHeaders,
          parsed.moovOffset,
          parsed.moovOffset + parsed.moovSize - 1,
          clientUa,
        );
        const reparsed = parseMp4Tracks(fullMoov.bytes, fullMoov.rangeStart);
        if (reparsed && reparsed.audioTracks.length >= parsed.audioTracks.length) {
          parsed = reparsed;
        }
      } catch {
        // Keep initial partial parse
      }
    } else if (!parsed && head.totalSize && head.totalSize > 262_144) {
      try {
        const tailStart = Math.max(0, head.totalSize - 524_288);
        const tail = await fetchRangeBytes(directUrl, customHeaders, tailStart, head.totalSize - 1, clientUa);
        parsed = parseMp4Tracks(tail.bytes, tail.rangeStart);
        if (parsed && parsed.moovOffset !== undefined && parsed.moovSize && parsed.moovSize <= 8 * 1024 * 1024) {
          const fullMoov = await fetchRangeBytes(
            directUrl,
            customHeaders,
            parsed.moovOffset,
            parsed.moovOffset + parsed.moovSize - 1,
            clientUa,
          );
          const reparsed = parseMp4Tracks(fullMoov.bytes, fullMoov.rangeStart);
          if (reparsed && reparsed.audioTracks.length >= parsed.audioTracks.length) {
            parsed = reparsed;
          }
        }
      } catch {
        // Ignore EOF scan error
      }
    }
  }

  const result: TrackProbeResult = {
    ...(parsed || {
      container: 'unknown',
      audioTracks: [],
      subtitleTracks: [],
    }),
    resolvedHost,
    contentType: head.contentType,
    totalSize: head.totalSize,
  };

  if (tracksCache.size > 60) {
    const firstKey = tracksCache.keys().next().value;
    if (firstKey) tracksCache.delete(firstKey);
  }
  tracksCache.set(cacheKey, { expiresAt: Date.now() + TRACKS_CACHE_TTL_MS, data: result });
  return result;
}

function createBytePatchTransform(rangeStart: number, patches: BytePatch[]): TransformStream<Uint8Array, Uint8Array> {
  let cursor = rangeStart;
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const chunkStart = cursor;
      const chunkEnd = cursor + chunk.length - 1;
      cursor += chunk.length;

      let copy: Uint8Array | null = null;
      for (const p of patches) {
        if (p.offset >= chunkStart && p.offset <= chunkEnd) {
          if (!copy) copy = new Uint8Array(chunk);
          copy[p.offset - chunkStart] = p.value;
        }
      }
      controller.enqueue(copy || chunk);
    },
  });
}

async function handleTracks(request: Request, url: URL): Promise<Response> {
  let targetParam = url.searchParams.get('url');
  let encodedHeaders = url.searchParams.get('h');

  if (request.method.toUpperCase() === 'POST') {
    try {
      const body = (await request.json()) as { url?: string; headers?: Record<string, string> };
      if (typeof body?.url === 'string') targetParam = body.url;
      if (body?.headers && typeof body.headers === 'object') {
        const bytes = new TextEncoder().encode(JSON.stringify(body.headers));
        let bin = '';
        bytes.forEach((b) => {
          bin += String.fromCharCode(b);
        });
        encodedHeaders = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      }
    } catch {
      return jsonResponse({ error: 'Invalid JSON body' }, 400);
    }
  }

  const validated = validateTargetUrl(targetParam);
  if (!validated.ok) {
    return jsonResponse({ error: validated.error }, validated.error.includes('not permitted') ? 403 : 400);
  }

  try {
    const parsed = await resolveContainerTracks(
      validated.url.toString(),
      encodedHeaders,
      request.headers.get('User-Agent'),
    );
    return jsonResponse(
      {
        container: parsed.container,
        resolvedHost: parsed.resolvedHost,
        contentType: parsed.contentType,
        totalSize: parsed.totalSize,
        targetLen: validated.url.toString().length,
        ...(parsed.slateTitle ? { slateTitle: parsed.slateTitle, slateBody: parsed.slateBody } : {}),
        audioTracks: parsed.audioTracks.map((t) => ({
          trackNumber: t.trackNumber,
          language: t.language,
          languageCode: t.languageCode,
          name: t.name,
          codecLabel: t.codecLabel,
          channels: t.channels,
          isDefault: t.isDefault,
          browserSupported: t.browserSupported,
        })),
        subtitleTracks: parsed.subtitleTracks.map((t) => ({
          trackNumber: t.trackNumber,
          language: t.language,
          languageCode: t.languageCode,
          name: t.name,
          codecLabel: t.codecLabel,
          isDefault: t.isDefault,
          isForced: t.isForced,
        })),
      },
      200,
      { 'Cache-Control': parsed.slateTitle ? 'no-store' : 'public, max-age=300' },
    );
  } catch (error) {
    return jsonResponse(
      { container: 'unknown', audioTracks: [], subtitleTracks: [], error: String(error) },
      200,
    );
  }
}

async function handleProxy(request: Request, url: URL): Promise<Response> {
  const targetParam = url.searchParams.get('url');
  const validated = validateTargetUrl(targetParam);
  if (!validated.ok) {
    return jsonResponse({ error: validated.error }, validated.error.includes('not permitted') ? 403 : 400);
  }

  const customHeaders = decodeCustomHeaders(url.searchParams.get('h'));
  const contentType = request.headers.get('Content-Type');
  const authorization = request.headers.get('Authorization');
  const accept = request.headers.get('Accept');
  const upstreamHeaders = buildUpstreamHeaders(customHeaders, {
    'Content-Type': contentType,
    Authorization: authorization,
    Accept: accept || 'application/json, text/plain, */*',
  });

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';

  try {
    const { response: upstreamResponse } = await safeFetchWithRedirects(validated.url.toString(), {
      method,
      headers: upstreamHeaders,
      body: hasBody ? request.body : undefined,
    });

    const resHeaders = new Headers();
    const ct = upstreamResponse.headers.get('Content-Type');
    if (ct) resHeaders.set('Content-Type', ct);
    const cc = upstreamResponse.headers.get('Cache-Control');
    if (cc) resHeaders.set('Cache-Control', cc);
    for (const [k, v] of Object.entries(CORS_HEADERS)) {
      resHeaders.set(k, v);
    }

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: resHeaders,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Upstream fetch failed';
    return jsonResponse({ error: message }, 502);
  }
}

async function handleStream(request: Request, url: URL): Promise<Response> {
  const targetParam = url.searchParams.get('url');
  const encodedHeaders = url.searchParams.get('h');
  const audioTrackParam = url.searchParams.get('audioTrack');
  const selectedAudioTrack = audioTrackParam ? Number(audioTrackParam) : null;

  const validated = validateTargetUrl(targetParam);
  if (!validated.ok) {
    return jsonResponse({ error: validated.error }, validated.error.includes('not permitted') ? 403 : 400);
  }

  const customHeaders = decodeCustomHeaders(encodedHeaders);
  const rangeHeader = request.headers.get('Range');
  const upstreamHeaders = buildUpstreamHeaders(customHeaders, {
    Range: rangeHeader,
    Accept: '*/*',
  });

  const method = request.method.toUpperCase() === 'HEAD' ? 'HEAD' : 'GET';

  try {
    const [{ response: upstreamResponse, finalUrl: resolvedFinalUrl }, patches] = await Promise.all([
      safeFetchWithRedirects(validated.url.toString(), {
        method,
        headers: upstreamHeaders,
      }),
      method === 'GET' && selectedAudioTrack && Number.isFinite(selectedAudioTrack) && selectedAudioTrack > 0
        ? resolveContainerTracks(validated.url.toString(), encodedHeaders, request.headers.get('User-Agent'))
            .then((parsed) => computeAudioTrackPatches(parsed, selectedAudioTrack))
            .catch(() => [] as BytePatch[])
        : Promise.resolve([] as BytePatch[]),
    ]);

    const finalUrl = resolvedFinalUrl || upstreamResponse.url || validated.url.toString();
    const contentType = upstreamResponse.headers.get('Content-Type');

    if (method === 'GET' && upstreamResponse.ok && isHlsPlaylist(contentType, finalUrl)) {
      const text = await upstreamResponse.text();
      if (isHlsPlaylist(contentType, finalUrl, text.slice(0, 32))) {
        const rewritten = rewriteHlsManifest(text, finalUrl, encodedHeaders);
        return new Response(rewritten, {
          status: 200,
          headers: {
            'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
            'Cache-Control': 'no-cache',
            ...CORS_HEADERS,
          },
        });
      }
      return new Response(text, {
        status: upstreamResponse.status,
        headers: {
          'Content-Type': contentType || 'application/octet-stream',
          ...CORS_HEADERS,
        },
      });
    }

    const resHeaders = new Headers();
    const passHeaders = [
      'Content-Type',
      'Content-Length',
      'Content-Range',
      'Accept-Ranges',
      'ETag',
      'Last-Modified',
    ];
    for (const h of passHeaders) {
      const v = upstreamResponse.headers.get(h);
      if (v) resHeaders.set(h, v);
    }
    const rawCt = (resHeaders.get('Content-Type') || '').toLowerCase();
    if (!rawCt || rawCt.includes('application/octet-stream')) {
      const lowerUrl = finalUrl.toLowerCase();
      if (/\.m4v($|\?)|\.mp4($|\?)/.test(lowerUrl)) resHeaders.set('Content-Type', 'video/mp4');
      else if (/\.mov($|\?)/.test(lowerUrl)) resHeaders.set('Content-Type', 'video/quicktime');
      else if (/\.webm($|\?)/.test(lowerUrl)) resHeaders.set('Content-Type', 'video/webm');
      else if (/\.mkv($|\?)/.test(lowerUrl)) resHeaders.set('Content-Type', 'video/x-matroska');
    }
    if (!resHeaders.has('Accept-Ranges')) {
      resHeaders.set('Accept-Ranges', 'bytes');
    }
    if (selectedAudioTrack) {
      resHeaders.set('Cache-Control', 'private, max-age=60');
    }
    for (const [k, v] of Object.entries(CORS_HEADERS)) {
      resHeaders.set(k, v);
    }

    let body: ReadableStream<Uint8Array> | null = upstreamResponse.body;
    if (body && patches.length > 0 && upstreamResponse.ok) {
      const cr = upstreamResponse.headers.get('Content-Range');
      let rangeStart = 0;
      let rangeEnd = Number.MAX_SAFE_INTEGER;
      if (cr) {
        const m = cr.match(/bytes\s+(\d+)-(\d+)\//i);
        if (m) {
          rangeStart = Number(m[1]);
          rangeEnd = Number(m[2]);
        }
      } else {
        const cl = upstreamResponse.headers.get('Content-Length');
        if (cl) rangeEnd = Number(cl) - 1;
      }

      const relevant = patches.filter((p) => p.offset >= rangeStart && p.offset <= rangeEnd);
      if (relevant.length > 0) {
        body = body.pipeThrough(createBytePatchTransform(rangeStart, relevant));
      }
    }

    return new Response(body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: resHeaders,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Stream fetch failed';
    return jsonResponse({ error: message }, 502);
  }
}

async function handleSubtitle(url: URL): Promise<Response> {
  const targetParam = url.searchParams.get('url');
  const validated = validateTargetUrl(targetParam);
  if (!validated.ok) {
    return jsonResponse({ error: validated.error }, validated.error.includes('not permitted') ? 403 : 400);
  }

  const customHeaders = decodeCustomHeaders(url.searchParams.get('h'));
  const upstreamHeaders = buildUpstreamHeaders(customHeaders, {
    Accept: 'text/vtt, text/plain, */*',
  });

  try {
    const { response: upstreamResponse } = await safeFetchWithRedirects(validated.url.toString(), {
      method: 'GET',
      headers: upstreamHeaders,
    });

    if (!upstreamResponse.ok) {
      return jsonResponse({ error: `Upstream subtitle error ${upstreamResponse.status}` }, upstreamResponse.status);
    }

    const buffer = await upstreamResponse.arrayBuffer();
    const rawText = decodeSubtitleBytes(buffer);
    const vtt = convertSubtitleToVtt(rawText, validated.url.toString());

    return new Response(vtt, {
      status: 200,
      headers: {
        'Content-Type': 'text/vtt; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
        ...CORS_HEADERS,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Subtitle fetch failed';
    return jsonResponse({ error: message }, 502);
  }
}

async function handleIntroDb(url: URL): Promise<Response> {
  const imdbId = url.searchParams.get('imdbId') || url.searchParams.get('imdb_id');
  const season = url.searchParams.get('season');
  const episode = url.searchParams.get('episode');
  if (!imdbId) {
    return jsonResponse({ error: 'Missing imdbId' }, 400);
  }

  const upstream = new URL('https://api.introdb.app/segments');
  upstream.searchParams.set('imdb_id', imdbId);
  if (season) upstream.searchParams.set('season', season);
  if (episode) upstream.searchParams.set('episode', episode);

  try {
    const res = await fetch(upstream.toString(), {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return jsonResponse({ imdb_id: imdbId, intro: null, recap: null, outro: null }, 200, {
        'Cache-Control': 'public, max-age=600',
      });
    }
    const data = await res.json();
    return jsonResponse(data, 200, { 'Cache-Control': 'public, max-age=3600' });
  } catch {
    return jsonResponse({ imdb_id: imdbId, intro: null, recap: null, outro: null }, 200);
  }
}

async function handleRatings(url: URL): Promise<Response> {
  const tmdbId = url.searchParams.get('tmdbId');
  const imdbId = url.searchParams.get('imdbId');
  if (!tmdbId && !imdbId) {
    return jsonResponse({ error: 'Missing tmdbId or imdbId' }, 400);
  }

  const targets: string[] = [];
  if (tmdbId) {
    targets.push(`https://seriesgraph.com/api/shows/${encodeURIComponent(tmdbId)}/season-ratings`);
  }
  if (imdbId) {
    targets.push(`https://imdb.tapframe.space/api/shows/${encodeURIComponent(imdbId)}/season-ratings`);
  }

  for (const target of targets) {
    try {
      const res = await fetch(target, { headers: { Accept: 'application/json' } });
      if (res.ok) {
        const data = await res.json();
        return jsonResponse(data, 200, { 'Cache-Control': 'public, max-age=3600' });
      }
    } catch {
      // Try next ratings provider
    }
  }

  return jsonResponse([], 200, { 'Cache-Control': 'public, max-age=300' });
}

async function handleTmdb(request: Request, url: URL, env: Env): Promise<Response> {
  const userKey = request.headers.get('X-TMDB-Key')?.trim();
  const apiKey = userKey || env.TMDB_API_KEY?.trim();
  if (!apiKey) {
    return jsonResponse({ disabled: true, results: [] }, 200, {
      'Cache-Control': 'no-store',
    });
  }

  const tmdbPath = url.pathname.replace(/^\/api\/tmdb\/?/, '');
  const upstream = new URL(`https://api.themoviedb.org/3/${tmdbPath}`);
  url.searchParams.forEach((value, key) => {
    if (key !== 'api_key') upstream.searchParams.set(key, value);
  });
  upstream.searchParams.set('api_key', apiKey);

  try {
    const res = await fetch(upstream.toString(), {
      headers: { Accept: 'application/json' },
    });
    const body = await res.text();
    return new Response(body, {
      status: res.status,
      headers: {
        'Content-Type': res.headers.get('Content-Type') || 'application/json; charset=utf-8',
        'Cache-Control': res.ok ? 'public, max-age=1800' : 'no-store',
        ...CORS_HEADERS,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'TMDB request failed';
    return jsonResponse({ error: message }, 502);
  }
}

function serveBinaryWithRange(
  request: Request,
  data: Uint8Array,
  contentType: string,
  extraHeaders?: Record<string, string>,
): Response {
  const baseHeaders: Record<string, string> = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    ...CORS_HEADERS,
    ...extraHeaders,
  };

  if (request.method.toUpperCase() === 'HEAD') {
    return new Response(null, {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Length': String(data.byteLength),
      },
    });
  }

  const rangeHeader = request.headers.get('Range');
  if (rangeHeader) {
    const m = rangeHeader.match(/bytes=(\d*)-(\d*)/i);
    if (m) {
      let start = m[1] ? Number(m[1]) : 0;
      let end = m[2] ? Number(m[2]) : data.byteLength - 1;
      if (!m[1] && m[2]) {
        // Suffix byte range: bytes=-N
        const suffix = Number(m[2]);
        start = Math.max(0, data.byteLength - suffix);
        end = data.byteLength - 1;
      }
      if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start < data.byteLength) {
        end = Math.min(data.byteLength - 1, Math.max(start, end));
        const slice = data.subarray(start, end + 1);
        return new Response(slice, {
          status: 206,
          headers: {
            ...baseHeaders,
            'Content-Range': `bytes ${start}-${end}/${data.byteLength}`,
            'Content-Length': String(slice.byteLength),
          },
        });
      }
      return new Response(null, {
        status: 416,
        headers: {
          ...baseHeaders,
          'Content-Range': `bytes */${data.byteLength}`,
        },
      });
    }
  }

  return new Response(data, {
    status: 200,
    headers: {
      ...baseHeaders,
      'Content-Length': String(data.byteLength),
    },
  });
}

async function resolveMkvHeader(
  targetUrl: string,
  encodedHeaders: string | null,
  needCues: boolean,
  clientUa?: string | null,
): Promise<CachedMkvHeader> {
  const cacheKey = `${targetUrl}|${encodedHeaders || ''}`;
  const cached = mkvMetaCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    if (!needCues || (cached.data.segments && cached.data.segments.length > 0)) {
      return cached.data;
    }
  }

  const customHeaders = decodeCustomHeaders(encodedHeaders);
  const head = await fetchRangeBytes(targetUrl, customHeaders, 0, 262_143, clientUa);
  if (head.slateTitle || head.slateBody) {
    throw new Error(`${head.slateTitle || 'Stream error'}: ${head.slateBody || 'Upstream returned an error slate.'}`);
  }

  const directUrl = head.finalUrl || targetUrl;
  const totalSize = head.totalSize || head.bytes.byteLength;
  const scan = scanMkvHead(head.bytes);
  if (!scan) {
    throw new Error('Stream is not a valid Matroska (MKV) container.');
  }

  // Follow SeekHead if Info or Tracks were beyond the initial 256 KB (e.g. anime font attachments)
  if (scan.durationSec === 0 && scan.seekInfoOffset && scan.seekInfoOffset >= 262_144) {
    try {
      const infoEnd = Math.min(totalSize - 1, scan.seekInfoOffset + 65_535);
      const infoSlice = await fetchRangeBytes(directUrl, customHeaders, scan.seekInfoOffset, infoEnd, clientUa);
      const el = findEbmlElementInSlice(infoSlice.bytes, 0x1549a966);
      if (el) {
        const parsed = parseInfoSection(infoSlice.bytes, el.dataOffset, el.nextOffset);
        scan.timestampScale = parsed.timestampScale;
        if (parsed.durationTicks > 0) {
          scan.durationSec = (parsed.durationTicks * parsed.timestampScale) / 1e9;
        }
      }
    } catch {
      // Non-fatal
    }
  }

  if (scan.videoTracks.length === 0 && scan.seekTracksOffset && scan.seekTracksOffset > 0) {
    try {
      const tracksEnd = Math.min(totalSize - 1, scan.seekTracksOffset + 262_143);
      const tracksSlice = await fetchRangeBytes(directUrl, customHeaders, scan.seekTracksOffset, tracksEnd, clientUa);
      const el = findEbmlElementInSlice(tracksSlice.bytes, 0x1654ae6b);
      if (el) {
        const parsed = parseTracksSection(tracksSlice.bytes, el.dataOffset, el.nextOffset);
        scan.videoTracks = parsed.videoTracks;
        scan.audioTracks = parsed.audioTracks;
      }
    } catch {
      // Non-fatal
    }
  }

  let segments: MkvSegmentPlanItem[] | undefined = cached?.data.segments;

  if (needCues) {
    const primaryVideoTrackNum = (scan.videoTracks.find((t) => t.isDefault) || scan.videoTracks[0])?.trackNumber;

    if (scan.cues.length === 0 && scan.seekCuesOffset && scan.seekCuesOffset > 0) {
      const cuesStart = scan.seekCuesOffset;
      const initialLen = Math.min(524_288, Math.max(0, totalSize - cuesStart));
      if (initialLen > 0) {
        const cueSlice = await fetchRangeBytes(directUrl, customHeaders, cuesStart, cuesStart + initialLen - 1, clientUa);
        const el = findEbmlElementInSlice(cueSlice.bytes, 0x1c53bb6b);
        if (el) {
          scan.cuesFileOffset = cuesStart;
          let cueBuf = cueSlice.bytes;
          let cueEl = el;
          // If Cues is larger than 512 KB (e.g. very long 4K movie), fetch exact full Cues up to 4 MB
          if (el.size > 0 && el.dataOffset + el.size > cueBuf.length && el.size <= 4 * 1024 * 1024) {
            const exactEnd = Math.min(totalSize - 1, cuesStart + el.dataOffset + el.size - 1);
            const fullCueSlice = await fetchRangeBytes(directUrl, customHeaders, cuesStart, exactEnd, clientUa);
            const fullEl = findEbmlElementInSlice(fullCueSlice.bytes, 0x1c53bb6b);
            if (fullEl) {
              cueBuf = fullCueSlice.bytes;
              cueEl = fullEl;
            }
          }
          scan.cues = parseCuesSection(
            cueBuf,
            cueEl.dataOffset,
            cueEl.nextOffset,
            scan.segmentDataOffset,
            scan.timestampScale,
            primaryVideoTrackNum,
          );
        }
      }
    }

    // Fallback: scan the last 512 KB of the file if SeekHead omitted Cues
    if (scan.cues.length === 0 && totalSize > 262_144) {
      try {
        const tailStart = Math.max(0, totalSize - 524_288);
        const tailSlice = await fetchRangeBytes(directUrl, customHeaders, tailStart, totalSize - 1, clientUa);
        const el = findEbmlElementInSlice(tailSlice.bytes, 0x1c53bb6b);
        if (el) {
          scan.cuesFileOffset = tailStart + (el.dataOffset - 6);
          scan.cues = parseCuesSection(
            tailSlice.bytes,
            el.dataOffset,
            el.nextOffset,
            scan.segmentDataOffset,
            scan.timestampScale,
            primaryVideoTrackNum,
          );
        }
      } catch {
        // Ignore EOF scan error
      }
    }

    segments = buildSegmentPlan(scan, totalSize);
  }

  const entry: CachedMkvHeader = { directUrl, totalSize, scan, segments };
  if (mkvMetaCache.size > 40) {
    const firstKey = mkvMetaCache.keys().next().value;
    if (firstKey) mkvMetaCache.delete(firstKey);
  }
  mkvMetaCache.set(cacheKey, { expiresAt: Date.now() + TRACKS_CACHE_TTL_MS, data: entry });
  return entry;
}

async function handleMkvInfo(request: Request, url: URL): Promise<Response> {
  const validated = validateTargetUrl(url.searchParams.get('url'));
  if (!validated.ok) {
    return jsonResponse({ error: validated.error }, validated.error.includes('not permitted') ? 403 : 400);
  }
  const encodedHeaders = url.searchParams.get('h');
  const reqAudio = Number(url.searchParams.get('audioTrack') || '0') || undefined;

  try {
    const meta = await resolveMkvHeader(
      validated.url.toString(),
      encodedHeaders,
      true,
      request.headers.get('User-Agent'),
    );
    const { video, audio, audioWarning } = selectRemuxTracks(meta.scan, reqAudio);
    const segments = meta.segments || [];
    const supported = Boolean(video && segments.length > 0);
    return jsonResponse({
      supported,
      durationSec: meta.scan.durationSec,
      segmentCount: segments.length,
      video: video
        ? {
            trackNumber: video.trackNumber,
            codecId: video.codecId,
            fourcc: video.fourcc,
            width: video.width,
            height: video.height,
          }
        : null,
      audio: audio
        ? {
            trackNumber: audio.trackNumber,
            codecId: audio.codecId,
            codecLabel: audio.codecLabel,
            fourcc: audio.fourcc,
            channels: audio.channels,
            sampleRate: audio.sampleRate,
            languageCode: audio.languageCode,
            name: audio.name,
          }
        : null,
      audioWarning: audioWarning || null,
      error: !video
        ? 'No Safari-compatible video track (H.264, HEVC, or AV1) found in this MKV.'
        : segments.length === 0
          ? 'This MKV file does not contain a seek index (Cues) for on-the-fly HLS translation.'
          : null,
    });
  } catch (err) {
    return jsonResponse(
      { supported: false, error: err instanceof Error ? err.message : 'MKV inspection failed' },
      502,
    );
  }
}

async function handleMkvPlaylist(request: Request, url: URL): Promise<Response> {
  const validated = validateTargetUrl(url.searchParams.get('url'));
  if (!validated.ok) {
    return jsonResponse({ error: validated.error }, validated.error.includes('not permitted') ? 403 : 400);
  }
  const encodedHeaders = url.searchParams.get('h');
  const reqAudio = Number(url.searchParams.get('audioTrack') || '0') || undefined;

  try {
    const meta = await resolveMkvHeader(
      validated.url.toString(),
      encodedHeaders,
      true,
      request.headers.get('User-Agent'),
    );
    const { video, audio, audioWarning } = selectRemuxTracks(meta.scan, reqAudio);
    if (!video) {
      return jsonResponse({ error: 'No Safari-compatible video track (H.264 / HEVC / AV1) found in MKV.' }, 422);
    }
    const segments = meta.segments || [];
    if (segments.length === 0) {
      return jsonResponse({ error: 'MKV file has no Cues seek index for on-the-fly HLS translation.' }, 422);
    }

    // Use resolved direct URL so every init/segment fetch skips Debrid redirect hops
    const segTargetUrl = meta.directUrl || validated.url.toString();
    const baseParams = new URLSearchParams();
    baseParams.set('url', segTargetUrl);
    if (encodedHeaders) baseParams.set('h', encodedHeaders);
    if (audio) baseParams.set('audioTrack', String(audio.trackNumber));
    else baseParams.set('audioTrack', '0');

    const initParams = new URLSearchParams(baseParams);
    if (segments[0]) initParams.set('firstCluster', String(segments[0].startByte));
    const initUrl = `/api/mkv/init.mp4?${initParams.toString()}`;

    const manifest = buildHlsVodPlaylist(initUrl, segments, (seg) => {
      const sp = new URLSearchParams(baseParams);
      sp.set('seq', String(seg.seq));
      sp.set('start', String(seg.startByte));
      sp.set('end', String(seg.endByte));
      sp.set('nextTime', seg.nextTimeSec.toFixed(6));
      return `/api/mkv/seg.m4s?${sp.toString()}`;
    });

    const headers: Record<string, string> = {
      'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
      'Cache-Control': 'private, max-age=120',
      'X-Nuvio-Mkv-Video': video.fourcc,
      'X-Nuvio-Mkv-Audio': audio ? `${audio.codecLabel}:${audio.trackNumber}` : 'none',
      ...CORS_HEADERS,
    };
    if (audioWarning) headers['X-Nuvio-Mkv-Warning'] = audioWarning;

    if (request.method.toUpperCase() === 'HEAD') {
      return new Response(null, { status: 200, headers });
    }
    return new Response(manifest, { status: 200, headers });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Failed to build MKV HLS playlist' },
      502,
    );
  }
}

async function handleMkvInit(request: Request, url: URL): Promise<Response> {
  const validated = validateTargetUrl(url.searchParams.get('url'));
  if (!validated.ok) {
    return jsonResponse({ error: validated.error }, validated.error.includes('not permitted') ? 403 : 400);
  }
  const encodedHeaders = url.searchParams.get('h');
  const reqAudioRaw = url.searchParams.get('audioTrack');
  const reqAudio = reqAudioRaw !== null ? Number(reqAudioRaw) : undefined;
  const firstClusterParam = Number(url.searchParams.get('firstCluster') || '0') || 0;

  try {
    const meta = await resolveMkvHeader(
      validated.url.toString(),
      encodedHeaders,
      false,
      request.headers.get('User-Agent'),
    );
    const { video, audio } =
      reqAudio === 0
        ? { video: meta.scan.videoTracks.find((t) => t.isDefault) || meta.scan.videoTracks[0] || null, audio: null }
        : selectRemuxTracks(meta.scan, reqAudio);

    if (!video) {
      return jsonResponse({ error: 'No Safari-compatible video track found in MKV.' }, 422);
    }

    // For E-AC-3 / AC-3, grab the first audio packet from cluster 0 to populate exact dec3 / dac3 fields
    let firstAudioFrame: Uint8Array | undefined;
    if (audio && (audio.fourcc === 'ec-3' || audio.fourcc === 'ac-3')) {
      const clusterOffset = firstClusterParam || meta.scan.firstClusterOffset || 0;
      if (clusterOffset > 0) {
        try {
          const customHeaders = decodeCustomHeaders(encodedHeaders);
          const probeEnd = Math.min(meta.totalSize - 1, clusterOffset + 131_071);
          const slice = await fetchRangeBytes(
            meta.directUrl || validated.url.toString(),
            customHeaders,
            clusterOffset,
            probeEnd,
            request.headers.get('User-Agent'),
          );
          firstAudioFrame = extractFirstAudioFrame(slice.bytes, audio, meta.scan.timestampScale);
        } catch {
          // Fallback to synthesized dec3/dac3 from track metadata
        }
      }
    }

    const initBytes = buildInitSegment(video, audio, firstAudioFrame);
    return serveBinaryWithRange(request, initBytes, 'video/mp4', {
      'Cache-Control': 'public, max-age=3600',
    });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Failed to build fMP4 init segment' },
      502,
    );
  }
}

async function handleMkvSegment(request: Request, url: URL): Promise<Response> {
  const validated = validateTargetUrl(url.searchParams.get('url'));
  if (!validated.ok) {
    return jsonResponse({ error: validated.error }, validated.error.includes('not permitted') ? 403 : 400);
  }
  const encodedHeaders = url.searchParams.get('h');
  const reqAudioRaw = url.searchParams.get('audioTrack');
  const reqAudio = reqAudioRaw !== null ? Number(reqAudioRaw) : undefined;
  const seq = Number(url.searchParams.get('seq') || '0');
  const start = Number(url.searchParams.get('start') || '-1');
  const end = Number(url.searchParams.get('end') || '-1');
  const nextTimeParam = url.searchParams.get('nextTime');
  const nextTimeSec = nextTimeParam !== null && Number.isFinite(Number(nextTimeParam)) ? Number(nextTimeParam) : undefined;

  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) {
    return jsonResponse({ error: 'Invalid segment byte range' }, 400);
  }
  // Safety cap (32 MB) so Worker RAM stays within limits
  const MAX_SEG_BYTES = 32 * 1024 * 1024;
  if (end - start + 1 > MAX_SEG_BYTES) {
    return jsonResponse({ error: 'Segment byte range exceeds 32 MB Worker limit' }, 413);
  }

  try {
    const meta = await resolveMkvHeader(
      validated.url.toString(),
      encodedHeaders,
      false,
      request.headers.get('User-Agent'),
    );
    const { video, audio } =
      reqAudio === 0
        ? { video: meta.scan.videoTracks.find((t) => t.isDefault) || meta.scan.videoTracks[0] || null, audio: null }
        : selectRemuxTracks(meta.scan, reqAudio);

    if (!video) {
      return jsonResponse({ error: 'No Safari-compatible video track found in MKV.' }, 422);
    }

    const customHeaders = decodeCustomHeaders(encodedHeaders);
    const clusterSlice = await fetchRangeBytes(
      meta.directUrl || validated.url.toString(),
      customHeaders,
      start,
      end,
      request.headers.get('User-Agent'),
    );

    const { videoSamples, audioSamples } = parseClusterRange(
      clusterSlice.bytes,
      video,
      audio,
      meta.scan.timestampScale,
    );

    if (videoSamples.length === 0 && audioSamples.length === 0) {
      return jsonResponse({ error: 'No media samples found in MKV cluster range' }, 502);
    }

    const segBytes = buildMediaSegment(seq, video, audio, videoSamples, audioSamples, nextTimeSec);
    return serveBinaryWithRange(request, segBytes, 'video/mp4', {
      'Cache-Control': 'public, max-age=3600',
    });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Failed to remux MKV media segment' },
      502,
    );
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      if (request.method === 'OPTIONS') {
        return handleOptions();
      }

      if (url.pathname === '/api/health') {
        return jsonResponse({
          ok: true,
          service: 'nuvio-web',
          timestamp: new Date().toISOString(),
          tmdbConfigured: Boolean(env.TMDB_API_KEY),
        });
      }

      if (url.pathname === '/api/tracks') {
        return handleTracks(request, url);
      }

      if (url.pathname === '/api/mkv/info') {
        return handleMkvInfo(request, url);
      }

      if (url.pathname === '/api/mkv/playlist.m3u8') {
        return handleMkvPlaylist(request, url);
      }

      if (url.pathname === '/api/mkv/init.mp4') {
        return handleMkvInit(request, url);
      }

      if (url.pathname === '/api/mkv/seg.m4s') {
        return handleMkvSegment(request, url);
      }

      if (url.pathname === '/api/proxy') {
        return handleProxy(request, url);
      }

      if (url.pathname === '/api/stream') {
        return handleStream(request, url);
      }

      if (url.pathname === '/api/subtitle') {
        return handleSubtitle(url);
      }

      if (url.pathname === '/api/introdb') {
        return handleIntroDb(url);
      }

      if (url.pathname === '/api/ratings') {
        return handleRatings(url);
      }

      if (url.pathname.startsWith('/api/tmdb')) {
        return handleTmdb(request, url, env);
      }

      return jsonResponse({ error: 'Not found' }, 404);
    }

    return env.ASSETS.fetch(request);
  },
};
