import { buildProxyUrl, fetchAddonJson, normalizeManifestUrl, parseStreamBadges } from './addons';
import type { ContentType, NormalizedStream, PluginRepo, PluginScraper, RawStream } from '../types/nuvio';

interface RawPluginManifest {
  name?: string;
  description?: string;
  version?: string;
  scrapers?: Array<{
    id?: string;
    name?: string;
    filename?: string;
    supportedTypes?: string[];
    enabled?: boolean;
    version?: string;
    description?: string;
    logo?: string;
  }>;
}

export async function fetchPluginRepo(rawUrl: string): Promise<PluginRepo> {
  const manifestUrl = normalizeManifestUrl(rawUrl);
  const manifest = await fetchAddonJson<RawPluginManifest>(manifestUrl, true);
  if (!manifest || !Array.isArray(manifest.scrapers)) {
    throw new Error('Invalid Nuvio plugin repository manifest (missing scrapers array).');
  }

  return {
    manifestUrl,
    name: manifest.name || 'Plugin Repository',
    description: manifest.description,
    version: manifest.version,
    enabled: true,
    lastUpdated: Date.now(),
    scrapers: manifest.scrapers
      .filter((s) => Boolean(s.id && s.filename))
      .map((s) => ({
        id: String(s.id),
        name: String(s.name || s.id),
        filename: String(s.filename),
        supportedTypes: Array.isArray(s.supportedTypes) && s.supportedTypes.length > 0 ? s.supportedTypes : ['movie', 'series'],
        enabled: s.enabled !== false,
        version: s.version,
        description: s.description,
        logo: s.logo,
      })),
  };
}

function resolveScraperUrl(manifestUrl: string, filename: string): string {
  if (/^https?:\/\//i.test(filename)) return filename;
  const base = manifestUrl.split('?')[0].replace(/\/manifest\.json$/i, '');
  const cleanFile = filename.replace(/^\/+/, '');
  return `${base}/${cleanFile}`;
}

async function fetchScraperCode(url: string): Promise<string> {
  try {
    const direct = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (direct.ok) return await direct.text();
  } catch {
    // Fall back to worker proxy
  }
  const proxied = await fetch(buildProxyUrl(url), { signal: AbortSignal.timeout(15_000) });
  if (!proxied.ok) throw new Error(`Failed to fetch scraper (${proxied.status})`);
  return proxied.text();
}

export async function executePluginScraper(
  repo: PluginRepo,
  scraper: PluginScraper,
  tmdbId: string,
  mediaType: ContentType,
  season?: number,
  episode?: number,
): Promise<NormalizedStream[]> {
  const codeUrl = resolveScraperUrl(repo.manifestUrl, scraper.filename);
  const code = await fetchScraperCode(codeUrl);

  const proxiedFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const targetUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const rawHeaders: Record<string, string> = {};
    if (init?.headers) {
      new Headers(init.headers).forEach((v, k) => {
        rawHeaders[k] = v;
      });
    }
    return fetch(buildProxyUrl(targetUrl, rawHeaders), {
      method: init?.method || 'GET',
      body: init?.body,
      signal: init?.signal || AbortSignal.timeout(12_000),
    });
  };

  const moduleObj: { exports: Record<string, unknown> } = { exports: {} };
  const sandboxFn = new Function(
    'module',
    'exports',
    'fetch',
    'console',
    `${code}\n;return typeof getStreams === 'function' ? getStreams : (module.exports && (module.exports.getStreams || module.exports.default));`,
  );

  const getStreams = sandboxFn(moduleObj, moduleObj.exports, proxiedFetch, console) as
    | ((tmdbId: string, mediaType: string, season?: number, episode?: number) => Promise<RawStream[]>)
    | undefined;

  if (typeof getStreams !== 'function') {
    throw new Error(`Scraper "${scraper.name}" does not export getStreams().`);
  }

  const normalizedType = mediaType === 'series' ? 'tv' : mediaType;
  const rawResults = await Promise.race([
    getStreams(tmdbId, normalizedType, season, episode),
    new Promise<RawStream[]>((_, reject) => setTimeout(() => reject(new Error('Scraper timed out')), 15_000)),
  ]);

  if (!Array.isArray(rawResults)) return [];

  return rawResults
    .filter((item) => Boolean(item && (item.url || item.infoHash)))
    .map((raw, idx) => {
      const badges = parseStreamBadges(raw);
      return {
        id: `plugin-${scraper.id}-${idx}`,
        addonName: `${scraper.name} (Plugin)`,
        addonLogo: scraper.logo,
        name: raw.name || scraper.name,
        description: raw.title || raw.description || raw.url || scraper.name,
        url: raw.url,
        infoHash: raw.infoHash,
        fileIdx: raw.fileIdx,
        headers: raw.behaviorHints?.proxyHeaders?.request,
        subtitles: raw.subtitles,
        badges,
        qualityScore: badges.isDirect ? 950 : 400,
        raw,
      };
    });
}
