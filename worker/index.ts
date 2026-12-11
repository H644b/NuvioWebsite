import { isHlsPlaylist, rewriteHlsManifest } from './hls';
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
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Type',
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
      currentUrl = nextUrl.toString();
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
    const upstreamResponse = await fetch(validated.url.toString(), {
      method,
      headers: upstreamHeaders,
      body: hasBody ? request.body : undefined,
      redirect: 'follow',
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
    const [upstreamResponse, patches] = await Promise.all([
      fetch(validated.url.toString(), {
        method,
        headers: upstreamHeaders,
        redirect: 'follow',
      }),
      method === 'GET' && selectedAudioTrack && Number.isFinite(selectedAudioTrack) && selectedAudioTrack > 0
        ? resolveContainerTracks(validated.url.toString(), encodedHeaders, request.headers.get('User-Agent'))
            .then((parsed) => computeAudioTrackPatches(parsed, selectedAudioTrack))
            .catch(() => [] as BytePatch[])
        : Promise.resolve([] as BytePatch[]),
    ]);

    const finalUrl = upstreamResponse.url || validated.url.toString();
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
    const upstreamResponse = await fetch(validated.url.toString(), {
      method: 'GET',
      headers: upstreamHeaders,
      redirect: 'follow',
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
