import type { MetaPreview } from '../types/nuvio';

export interface TmdbPerson {
  id: number;
  name: string;
  biography?: string;
  birthday?: string;
  place_of_birth?: string;
  profile_path?: string;
  known_for_department?: string;
  credits: MetaPreview[];
}

export interface EpisodeRatingPoint {
  season: number;
  episode: number;
  rating: number;
  name?: string;
  airDate?: string;
}

export interface IntroDbSegments {
  intro?: { start_sec: number; end_sec: number } | null;
  recap?: { start_sec: number; end_sec: number } | null;
  outro?: { start_sec: number; end_sec: number } | null;
}

async function tmdbFetch<T>(path: string, apiKey?: string): Promise<T | null> {
  const headers: Record<string, string> = {};
  if (apiKey?.trim()) headers['X-TMDB-Key'] = apiKey.trim();

  try {
    const res = await fetch(`/api/tmdb/${path.replace(/^\/+/, '')}`, {
      headers,
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function searchTmdbPeople(query: string, apiKey?: string): Promise<TmdbPerson[]> {
  if (!query.trim()) return [];
  const data = await tmdbFetch<{
    results?: Array<{
      id: number;
      name: string;
      profile_path?: string;
      known_for_department?: string;
    }>;
  }>(`search/person?query=${encodeURIComponent(query)}`, apiKey);
  if (!data?.results) return [];
  return data.results.slice(0, 12).map((p) => ({
    id: p.id,
    name: p.name,
    profile_path: p.profile_path ? `https://image.tmdb.org/t/p/w300${p.profile_path}` : undefined,
    known_for_department: p.known_for_department,
    credits: [],
  }));
}

export async function fetchTmdbPersonDetail(personId: number, apiKey?: string): Promise<TmdbPerson | null> {
  const data = await tmdbFetch<{
    id: number;
    name: string;
    biography?: string;
    birthday?: string;
    place_of_birth?: string;
    profile_path?: string;
    known_for_department?: string;
    combined_credits?: {
      cast?: Array<{
        id: number;
        media_type: 'movie' | 'tv';
        title?: string;
        name?: string;
        poster_path?: string;
        backdrop_path?: string;
        release_date?: string;
        first_air_date?: string;
        vote_average?: number;
        popularity?: number;
      }>;
    };
  }>(`person/${personId}?append_to_response=combined_credits`, apiKey);

  if (!data) return null;

  const credits: MetaPreview[] = (data.combined_credits?.cast || [])
    .filter((c) => c.poster_path)
    .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
    .slice(0, 40)
    .map((c) => ({
      id: `tmdb:${c.id}`,
      type: c.media_type === 'tv' ? 'series' : 'movie',
      name: c.title || c.name || 'Untitled',
      poster: `https://image.tmdb.org/t/p/w500${c.poster_path}`,
      background: c.backdrop_path ? `https://image.tmdb.org/t/p/w1280${c.backdrop_path}` : undefined,
      releaseInfo: (c.release_date || c.first_air_date || '').slice(0, 4),
      imdbRating: c.vote_average ? Number(c.vote_average.toFixed(1)) : undefined,
    }));

  return {
    id: data.id,
    name: data.name,
    biography: data.biography,
    birthday: data.birthday,
    place_of_birth: data.place_of_birth,
    profile_path: data.profile_path ? `https://image.tmdb.org/t/p/w500${data.profile_path}` : undefined,
    known_for_department: data.known_for_department,
    credits,
  };
}

export async function fetchTmdbRecommendations(
  type: string,
  imdbOrTmdbId: string,
  tmdbIdHint?: number,
  apiKey?: string,
): Promise<MetaPreview[]> {
  let resolvedTmdbId = tmdbIdHint;
  if (!resolvedTmdbId && imdbOrTmdbId.startsWith('tt')) {
    const found = await tmdbFetch<{
      movie_results?: Array<{ id: number }>;
      tv_results?: Array<{ id: number }>;
    }>(`find/${encodeURIComponent(imdbOrTmdbId)}?external_source=imdb_id`, apiKey);
    resolvedTmdbId = type === 'series' ? found?.tv_results?.[0]?.id : found?.movie_results?.[0]?.id;
  } else if (!resolvedTmdbId && imdbOrTmdbId.startsWith('tmdb:')) {
    resolvedTmdbId = Number(imdbOrTmdbId.slice('tmdb:'.length));
  }

  if (!resolvedTmdbId) return [];
  const tmdbType = type === 'series' ? 'tv' : 'movie';
  const rec = await tmdbFetch<{
    results?: Array<{
      id: number;
      title?: string;
      name?: string;
      poster_path?: string;
      backdrop_path?: string;
      release_date?: string;
      first_air_date?: string;
      vote_average?: number;
    }>;
  }>(`${tmdbType}/${resolvedTmdbId}/recommendations`, apiKey);

  return (rec?.results || []).slice(0, 16).map((r) => ({
    id: `tmdb:${r.id}`,
    type,
    name: r.title || r.name || 'Untitled',
    poster: r.poster_path ? `https://image.tmdb.org/t/p/w500${r.poster_path}` : undefined,
    background: r.backdrop_path ? `https://image.tmdb.org/t/p/w1280${r.backdrop_path}` : undefined,
    releaseInfo: (r.release_date || r.first_air_date || '').slice(0, 4),
    imdbRating: r.vote_average ? Number(r.vote_average.toFixed(1)) : undefined,
  }));
}

export interface TmdbRichDetails {
  tmdbId: number;
  seasonPosters: Record<number, string>;
  cast: Array<{
    id?: number;
    name: string;
    character?: string;
    photo?: string;
  }>;
  trailers: Array<{
    ytId: string;
    title: string;
    type: string;
  }>;
  certification?: string;
  originCountry?: string;
  status?: string;
  runtime?: string;
  numberOfSeasons?: number;
  recommendations: MetaPreview[];
}

export async function fetchTmdbRichDetails(
  type: string,
  imdbOrTmdbId: string,
  tmdbIdHint?: number,
  apiKey?: string,
): Promise<TmdbRichDetails | null> {
  let resolvedTmdbId = tmdbIdHint;
  if (!resolvedTmdbId && imdbOrTmdbId.startsWith('tt')) {
    const found = await tmdbFetch<{
      disabled?: boolean;
      movie_results?: Array<{ id: number }>;
      tv_results?: Array<{ id: number }>;
    }>(`find/${encodeURIComponent(imdbOrTmdbId)}?external_source=imdb_id`, apiKey);
    if (!found || found.disabled) return null;
    resolvedTmdbId = type === 'series' || type === 'anime' ? found.tv_results?.[0]?.id : found.movie_results?.[0]?.id;
  } else if (!resolvedTmdbId && imdbOrTmdbId.startsWith('tmdb:')) {
    resolvedTmdbId = Number(imdbOrTmdbId.slice('tmdb:'.length));
  }

  if (!resolvedTmdbId || !Number.isFinite(resolvedTmdbId)) return null;
  const isSeries = type === 'series' || type === 'anime';
  const tmdbType = isSeries ? 'tv' : 'movie';
  const append = isSeries
    ? 'credits,videos,content_ratings,recommendations'
    : 'credits,videos,release_dates,recommendations';

  const data = await tmdbFetch<{
    disabled?: boolean;
    id?: number;
    status?: string;
    runtime?: number;
    episode_run_time?: number[];
    number_of_seasons?: number;
    origin_country?: string[];
    production_countries?: Array<{ iso_3166_1?: string; name?: string }>;
    seasons?: Array<{ season_number?: number; poster_path?: string }>;
    credits?: {
      cast?: Array<{
        id?: number;
        name: string;
        character?: string;
        profile_path?: string;
      }>;
    };
    videos?: {
      results?: Array<{
        key?: string;
        site?: string;
        name?: string;
        type?: string;
        official?: boolean;
      }>;
    };
    content_ratings?: {
      results?: Array<{ iso_3166_1?: string; rating?: string }>;
    };
    release_dates?: {
      results?: Array<{
        iso_3166_1?: string;
        release_dates?: Array<{ certification?: string }>;
      }>;
    };
    recommendations?: {
      results?: Array<{
        id: number;
        title?: string;
        name?: string;
        poster_path?: string;
        backdrop_path?: string;
        release_date?: string;
        first_air_date?: string;
        vote_average?: number;
      }>;
    };
  }>(`${tmdbType}/${resolvedTmdbId}?append_to_response=${append}`, apiKey);

  if (!data || data.disabled || !data.id) return null;

  const seasonPosters: Record<number, string> = {};
  for (const s of data.seasons || []) {
    if (typeof s.season_number === 'number' && s.poster_path) {
      seasonPosters[s.season_number] = `https://image.tmdb.org/t/p/w342${s.poster_path}`;
    }
  }

  const cast = (data.credits?.cast || []).slice(0, 24).map((c) => ({
    id: c.id,
    name: c.name,
    character: c.character,
    photo: c.profile_path ? `https://image.tmdb.org/t/p/w300${c.profile_path}` : undefined,
  }));

  const trailers = (data.videos?.results || [])
    .filter((v) => v.site === 'YouTube' && Boolean(v.key))
    .map((v) => ({
      ytId: v.key!,
      title: v.name || 'Trailer',
      type: v.type || 'Trailer',
    }));

  let certification: string | undefined;
  if (isSeries) {
    const us = data.content_ratings?.results?.find((r) => r.iso_3166_1 === 'US' && r.rating);
    const anyR = data.content_ratings?.results?.find((r) => r.rating);
    certification = us?.rating || anyR?.rating || undefined;
  } else {
    const us = data.release_dates?.results?.find((r) => r.iso_3166_1 === 'US');
    const usCert = us?.release_dates?.find((rd) => rd.certification)?.certification;
    const anyCert = data.release_dates?.results
      ?.flatMap((r) => r.release_dates || [])
      .find((rd) => rd.certification)?.certification;
    certification = usCert || anyCert || undefined;
  }

  const countryNames = (data.production_countries || []).map((c) => c.name).filter(Boolean) as string[];
  const originCountry =
    countryNames.length > 0
      ? countryNames.join(', ')
      : data.origin_country && data.origin_country.length > 0
        ? data.origin_country.join(', ')
        : undefined;

  const runtimeMinutes = data.runtime || data.episode_run_time?.[0];
  let runtime: string | undefined;
  if (runtimeMinutes && runtimeMinutes > 0) {
    const h = Math.floor(runtimeMinutes / 60);
    const m = runtimeMinutes % 60;
    runtime = h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
  }

  const recommendations: MetaPreview[] = (data.recommendations?.results || []).slice(0, 16).map((r) => ({
    id: `tmdb:${r.id}`,
    type,
    name: r.title || r.name || 'Untitled',
    poster: r.poster_path ? `https://image.tmdb.org/t/p/w500${r.poster_path}` : undefined,
    background: r.backdrop_path ? `https://image.tmdb.org/t/p/w1280${r.backdrop_path}` : undefined,
    releaseInfo: (r.release_date || r.first_air_date || '').slice(0, 4),
    imdbRating: r.vote_average ? Number(r.vote_average.toFixed(1)) : undefined,
  }));

  return {
    tmdbId: data.id,
    seasonPosters,
    cast,
    trailers,
    certification,
    originCountry,
    status: data.status,
    runtime,
    numberOfSeasons: data.number_of_seasons,
    recommendations,
  };
}

export async function fetchSeriesEpisodeRatings(
  tmdbId?: number,
  imdbId?: string,
): Promise<EpisodeRatingPoint[]> {
  if (!tmdbId && !imdbId) return [];
  const params = new URLSearchParams();
  if (tmdbId) params.set('tmdbId', String(tmdbId));
  if (imdbId) params.set('imdbId', imdbId);

  try {
    const res = await fetch(`/api/ratings?${params.toString()}`, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return [];
    const seasons = (await res.json()) as Array<{
      episodes?: Array<{
        season_number?: number;
        episode_number?: number;
        vote_average?: number;
        name?: string;
        air_date?: string;
      }>;
    }>;
    const points: EpisodeRatingPoint[] = [];
    for (const s of seasons) {
      for (const ep of s.episodes || []) {
        if (typeof ep.season_number === 'number' && typeof ep.episode_number === 'number' && typeof ep.vote_average === 'number') {
          points.push({
            season: ep.season_number,
            episode: ep.episode_number,
            rating: ep.vote_average,
            name: ep.name,
            airDate: ep.air_date,
          });
        }
      }
    }
    return points;
  } catch {
    return [];
  }
}

export async function fetchIntroDbSegments(
  imdbId?: string,
  season?: number,
  episode?: number,
): Promise<IntroDbSegments> {
  if (!imdbId || !imdbId.startsWith('tt')) return {};
  const params = new URLSearchParams({ imdbId });
  if (typeof season === 'number') params.set('season', String(season));
  if (typeof episode === 'number') params.set('episode', String(episode));
  try {
    const res = await fetch(`/api/introdb?${params.toString()}`, { signal: AbortSignal.timeout(5_000) });
    if (!res.ok) return {};
    return (await res.json()) as IntroDbSegments;
  } catch {
    return {};
  }
}
