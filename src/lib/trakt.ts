import { buildProxyUrl } from './addons';

export interface TraktDeviceCode {
  device_code: string;
  user_code: string;
  verification_url: string;
  expires_in: number;
  interval: number;
}

export async function startTraktDeviceAuth(clientId: string): Promise<TraktDeviceCode> {
  const res = await fetch(buildProxyUrl('https://api.trakt.tv/oauth/device/code'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: clientId.trim() }),
  });
  if (!res.ok) throw new Error(`Trakt error (${res.status}). Check your Trakt Client ID.`);
  return res.json() as Promise<TraktDeviceCode>;
}

export async function scrobbleTrakt(
  action: 'start' | 'pause' | 'stop',
  clientId: string,
  accessToken: string,
  payload: {
    type: 'movie' | 'episode';
    imdbId: string;
    season?: number;
    episode?: number;
    progress: number;
  },
): Promise<void> {
  if (!clientId || !accessToken || !payload.imdbId.startsWith('tt')) return;
  const body =
    payload.type === 'movie'
      ? { movie: { ids: { imdb: payload.imdbId } }, progress: payload.progress }
      : {
          show: { ids: { imdb: payload.imdbId } },
          episode: { season: payload.season ?? 1, number: payload.episode ?? 1 },
          progress: payload.progress,
        };

  await fetch(
    buildProxyUrl(`https://api.trakt.tv/scrobble/${action}`, {
      Authorization: `Bearer ${accessToken}`,
      'trakt-api-version': '2',
      'trakt-api-key': clientId,
    }),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  ).catch(() => undefined);
}
