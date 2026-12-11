import { buildProxyUrl } from './addons';
import type { DebridSettings } from '../types/nuvio';

const VIDEO_EXT_RE = /\.(mp4|mkv|webm|mov|avi|m4v|ts|m2ts)$/i;

async function debridFetchJson<T>(
  url: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: BodyInit;
  } = {},
): Promise<T> {
  const res = await fetch(buildProxyUrl(url, options.headers), {
    method: options.method || 'GET',
    headers: options.body && !(options.body instanceof FormData)
      ? { 'Content-Type': 'application/x-www-form-urlencoded' }
      : undefined,
    body: options.body,
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Debrid error ${res.status}: ${text.slice(0, 140)}`);
  }
  return res.json() as Promise<T>;
}

export function hasConfiguredDebrid(settings: DebridSettings): boolean {
  return Boolean(
    settings.realDebridKey.trim() ||
      settings.allDebridKey.trim() ||
      settings.torBoxKey.trim() ||
      settings.premiumizeKey.trim(),
  );
}

export async function testDebridConnection(
  service: 'realdebrid' | 'alldebrid' | 'torbox' | 'premiumize',
  apiKey: string,
): Promise<string> {
  const key = apiKey.trim();
  if (!key) throw new Error('Enter an API key first.');

  if (service === 'realdebrid') {
    const user = await debridFetchJson<{ username?: string; type?: string }>('https://api.real-debrid.com/rest/1.0/user', {
      headers: { Authorization: `Bearer ${key}` },
    });
    return `Connected as ${user.username || 'Real-Debrid User'} (${user.type || 'account'})`;
  }

  if (service === 'alldebrid') {
    const res = await debridFetchJson<{ status?: string; data?: { user?: { username?: string } } }>(
      `https://api.alldebrid.com/v4/user?agent=nuvio-web&apikey=${encodeURIComponent(key)}`,
    );
    if (res.status !== 'success') throw new Error('AllDebrid rejected the API key.');
    return `Connected as ${res.data?.user?.username || 'AllDebrid User'}`;
  }

  if (service === 'torbox') {
    const res = await debridFetchJson<{ success?: boolean; data?: { email?: string } }>(
      'https://api.torbox.app/v1/api/user/me',
      { headers: { Authorization: `Bearer ${key}` } },
    );
    if (!res.success) throw new Error('TorBox rejected the API key.');
    return `Connected as ${res.data?.email || 'TorBox User'}`;
  }

  const res = await debridFetchJson<{ status?: string; customer_id?: string }>(
    `https://www.premiumize.me/api/account/info?apikey=${encodeURIComponent(key)}`,
  );
  if (res.status !== 'success') throw new Error('Premiumize rejected the API key.');
  return `Connected (Customer ${res.customer_id || 'OK'})`;
}

async function resolveWithRealDebrid(infoHash: string, fileIdx: number | undefined, apiKey: string): Promise<string> {
  const headers = { Authorization: `Bearer ${apiKey}` };
  const magnet = `magnet:?xt=urn:btih:${infoHash}`;

  const addRes = await debridFetchJson<{ id: string }>('https://api.real-debrid.com/rest/1.0/torrents/addMagnet', {
    method: 'POST',
    headers,
    body: new URLSearchParams({ magnet }).toString(),
  });

  const info = await debridFetchJson<{
    files?: Array<{ id: number; path: string; bytes: number }>;
    links?: string[];
  }>(`https://api.real-debrid.com/rest/1.0/torrents/info/${addRes.id}`, { headers });

  const files = info.files || [];
  let selectedIds = 'all';
  if (files.length > 0) {
    const byIdx = typeof fileIdx === 'number' ? files[fileIdx] : undefined;
    const videoFiles = files.filter((f) => VIDEO_EXT_RE.test(f.path)).sort((a, b) => b.bytes - a.bytes);
    const chosen = byIdx || videoFiles[0] || files[0];
    selectedIds = String(chosen.id);
  }

  await fetch(buildProxyUrl(`https://api.real-debrid.com/rest/1.0/torrents/selectFiles/${addRes.id}`, headers), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ files: selectedIds }).toString(),
  });

  const updated = await debridFetchJson<{ links?: string[]; status?: string }>(
    `https://api.real-debrid.com/rest/1.0/torrents/info/${addRes.id}`,
    { headers },
  );

  const firstLink = updated.links?.[0];
  if (!firstLink) {
    throw new Error(`Torrent is not instantly cached on Real-Debrid (status: ${updated.status || 'queued'}).`);
  }

  const unrestrict = await debridFetchJson<{ download?: string }>(
    'https://api.real-debrid.com/rest/1.0/unrestrict/link',
    {
      method: 'POST',
      headers,
      body: new URLSearchParams({ link: firstLink }).toString(),
    },
  );

  if (!unrestrict.download) throw new Error('Real-Debrid did not return a download URL.');
  return unrestrict.download;
}

async function resolveWithAllDebrid(infoHash: string, apiKey: string): Promise<string> {
  const magnet = `magnet:?xt=urn:btih:${infoHash}`;
  const add = await debridFetchJson<{
    status: string;
    data?: { magnets?: Array<{ id: number; ready?: boolean }> };
  }>(
    `https://api.alldebrid.com/v4/magnet/upload?agent=nuvio-web&apikey=${encodeURIComponent(apiKey)}&magnets[]=${encodeURIComponent(magnet)}`,
  );

  const mag = add.data?.magnets?.[0];
  if (!mag?.id) throw new Error('AllDebrid failed to add magnet.');
  if (!mag.ready) throw new Error('Torrent is not cached on AllDebrid yet.');

  const status = await debridFetchJson<{
    data?: { magnets?: { links?: Array<{ link: string; filename: string; size: number }> } };
  }>(`https://api.alldebrid.com/v4/magnet/status?agent=nuvio-web&apikey=${encodeURIComponent(apiKey)}&id=${mag.id}`);

  const links = status.data?.magnets?.links || [];
  const best = links.filter((l) => VIDEO_EXT_RE.test(l.filename)).sort((a, b) => b.size - a.size)[0] || links[0];
  if (!best?.link) throw new Error('No playable files returned by AllDebrid.');

  const unlocked = await debridFetchJson<{ data?: { link?: string } }>(
    `https://api.alldebrid.com/v4/link/unlock?agent=nuvio-web&apikey=${encodeURIComponent(apiKey)}&link=${encodeURIComponent(best.link)}`,
  );
  if (!unlocked.data?.link) throw new Error('AllDebrid failed to unlock stream.');
  return unlocked.data.link;
}

async function resolveWithTorBox(infoHash: string, fileIdx: number | undefined, apiKey: string): Promise<string> {
  const headers = { Authorization: `Bearer ${apiKey}` };
  const magnet = `magnet:?xt=urn:btih:${infoHash}`;
  const form = new URLSearchParams({ magnet });
  const created = await debridFetchJson<{ success: boolean; data?: { torrent_id?: number } }>(
    'https://api.torbox.app/v1/api/torrents/createtorrent',
    { method: 'POST', headers, body: form.toString() },
  );

  const torrentId = created.data?.torrent_id;
  if (!torrentId) throw new Error('TorBox could not create torrent.');

  const list = await debridFetchJson<{
    data?: Array<{ id: number; files?: Array<{ id: number; name: string; size: number }> }>;
  }>(`https://api.torbox.app/v1/api/torrents/mylist?id=${torrentId}`, { headers });

  const item = Array.isArray(list.data) ? list.data[0] : undefined;
  const files = item?.files || [];
  const chosen =
    (typeof fileIdx === 'number' ? files[fileIdx] : undefined) ||
    files.filter((f) => VIDEO_EXT_RE.test(f.name)).sort((a, b) => b.size - a.size)[0] ||
    files[0];

  if (!chosen) throw new Error('TorBox torrent is not cached/ready yet.');

  const dl = await debridFetchJson<{ data?: string }>(
    `https://api.torbox.app/v1/api/torrents/requestdl?token=${encodeURIComponent(apiKey)}&torrent_id=${torrentId}&file_id=${chosen.id}`,
  );
  if (!dl.data) throw new Error('TorBox failed to generate stream link.');
  return dl.data;
}

async function resolveWithPremiumize(infoHash: string, apiKey: string): Promise<string> {
  const magnet = `magnet:?xt=urn:btih:${infoHash}`;
  const res = await debridFetchJson<{
    status: string;
    content?: Array<{ stream_link?: string; link?: string; size?: number; path?: string }>;
  }>(`https://www.premiumize.me/api/transfer/directdl?apikey=${encodeURIComponent(apiKey)}&src=${encodeURIComponent(magnet)}`, {
    method: 'POST',
  });
  const content = res.content || [];
  const best =
    content.filter((c) => c.path && VIDEO_EXT_RE.test(c.path)).sort((a, b) => (b.size || 0) - (a.size || 0))[0] ||
    content[0];
  const link = best?.stream_link || best?.link;
  if (!link) throw new Error('Premiumize did not return a playable stream.');
  return link;
}

export async function resolveTorrentViaDebrid(
  infoHash: string,
  fileIdx: number | undefined,
  settings: DebridSettings,
): Promise<string> {
  const pref = settings.preferredService;
  const order: Array<'realdebrid' | 'alldebrid' | 'torbox' | 'premiumize'> =
    pref !== 'auto'
      ? [pref, 'realdebrid', 'alldebrid', 'torbox', 'premiumize']
      : ['realdebrid', 'alldebrid', 'torbox', 'premiumize'];

  const tried = new Set<string>();
  let lastError: Error | null = null;

  for (const service of order) {
    if (tried.has(service)) continue;
    tried.add(service);

    try {
      if (service === 'realdebrid' && settings.realDebridKey.trim()) {
        return await resolveWithRealDebrid(infoHash, fileIdx, settings.realDebridKey.trim());
      }
      if (service === 'alldebrid' && settings.allDebridKey.trim()) {
        return await resolveWithAllDebrid(infoHash, settings.allDebridKey.trim());
      }
      if (service === 'torbox' && settings.torBoxKey.trim()) {
        return await resolveWithTorBox(infoHash, fileIdx, settings.torBoxKey.trim());
      }
      if (service === 'premiumize' && settings.premiumizeKey.trim()) {
        return await resolveWithPremiumize(infoHash, settings.premiumizeKey.trim());
      }
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastError || new Error('No Debrid service API key configured.');
}
