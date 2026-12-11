import { getSupabaseClient, getSyncOriginClientId } from './supabase';
import type {
  HomeCatalogPref,
  LibraryItem,
  NuvioProfile,
  WatchedItem,
  WatchProgressEntry,
} from '../types/nuvio';

export const MAX_PROFILES = 6;

export const PROFILE_COLORS = [
  '#1E88E5',
  '#E53935',
  '#43A047',
  '#FB8C00',
  '#8E24AA',
  '#00ACC1',
  '#F4511E',
  '#3949AB',
  '#C0CA33',
  '#D81B60',
  '#00897B',
  '#5E35B1',
];

export interface RemoteAddonRow {
  url: string;
  name?: string | null;
  enabled: boolean;
  sort_order: number;
}

export async function pullProfilesFromServer(): Promise<NuvioProfile[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('sync_pull_profiles');
  if (error) throw new Error(error.message);

  const lockMap = new Map<number, boolean>();
  try {
    const locks = await supabase.rpc('sync_pull_profile_locks');
    if (!locks.error && Array.isArray(locks.data)) {
      for (const row of locks.data as Array<{ profile_index?: number; pin_enabled?: boolean }>) {
        if (typeof row.profile_index === 'number') {
          lockMap.set(row.profile_index, Boolean(row.pin_enabled));
        }
      }
    }
  } catch {
    // Ignore optional lock check failures
  }

  const rows = Array.isArray(data) ? data : [];
  return rows.map((row: Record<string, unknown>) => {
    const profileIndex = Number(row.profile_index ?? 1);
    return {
      id: String(row.id ?? `profile-${profileIndex}`),
      userId: String(row.user_id ?? ''),
      profileIndex,
      name: String(row.name ?? `Profile ${profileIndex}`),
      avatarColorHex: String(row.avatar_color_hex ?? '#1E88E5'),
      avatarId: (row.avatar_id as string | null | undefined) ?? null,
      avatarUrl: (row.avatar_url as string | null | undefined) ?? null,
      usesPrimaryAddons: Boolean(row.uses_primary_addons),
      usesPrimaryPlugins: Boolean(row.uses_primary_plugins),
      pinEnabled: lockMap.get(profileIndex) ?? Boolean(row.pin_enabled),
    };
  });
}

export async function pushProfilesToServer(profiles: NuvioProfile[]): Promise<void> {
  const supabase = getSupabaseClient();
  const payload = profiles.map((p) => ({
    profile_index: p.profileIndex,
    name: p.name,
    avatar_color_hex: p.avatarColorHex,
    uses_primary_addons: p.usesPrimaryAddons,
    uses_primary_plugins: p.usesPrimaryPlugins,
    avatar_id: p.avatarId ?? null,
    avatar_url: p.avatarUrl ?? null,
  }));
  const { error } = await supabase.rpc('sync_push_profiles', {
    p_client_max_profiles: MAX_PROFILES,
    p_profiles: payload,
    p_origin_client_id: getSyncOriginClientId(),
  });
  if (error) throw new Error(error.message);
}

export async function verifyProfilePin(profileIndex: number, pin: string): Promise<boolean> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('verify_profile_pin', {
    p_profile_index: profileIndex,
    p_pin: pin,
  });
  if (error) throw new Error(error.message);
  const row = Array.isArray(data) ? data[0] : data;
  return Boolean(row?.unlocked);
}

export async function pullAddonsFromServer(profileId: number): Promise<RemoteAddonRow[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('addons')
    .select('url,name,enabled,sort_order')
    .eq('profile_id', profileId)
    .order('sort_order', { ascending: true });
  if (error) throw new Error(error.message);
  return (data || []) as RemoteAddonRow[];
}

export async function pushAddonsToServer(profileId: number, addons: RemoteAddonRow[]): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('sync_push_addons', {
    p_profile_id: profileId,
    p_addons: addons,
    p_origin_client_id: getSyncOriginClientId(),
  });
  if (error) throw new Error(error.message);
}

export async function pullLibraryFromServer(profileId: number): Promise<LibraryItem[]> {
  const supabase = getSupabaseClient();
  const pageSize = 200;
  let offset = 0;
  const all: LibraryItem[] = [];

  while (true) {
    const { data, error } = await supabase.rpc('sync_pull_library', {
      p_profile_id: profileId,
      p_limit: pageSize,
      p_offset: offset,
    });
    if (error) throw new Error(error.message);
    const rows = Array.isArray(data) ? data : [];
    for (const row of rows as Array<Record<string, unknown>>) {
      all.push({
        contentId: String(row.content_id ?? ''),
        contentType: String(row.content_type ?? 'movie'),
        name: String(row.name ?? ''),
        poster: (row.poster as string | undefined) ?? undefined,
        posterShape: (row.poster_shape as LibraryItem['posterShape']) ?? 'POSTER',
        background: (row.background as string | undefined) ?? undefined,
        logo: (row.logo as string | undefined) ?? undefined,
        description: (row.description as string | undefined) ?? undefined,
        releaseInfo: (row.release_info as string | undefined) ?? undefined,
        imdbRating: typeof row.imdb_rating === 'number' ? row.imdb_rating : undefined,
        genres: Array.isArray(row.genres) ? (row.genres as string[]) : [],
        addonBaseUrl: (row.addon_base_url as string | undefined) ?? undefined,
        addedAt: Number(row.added_at ?? Date.now()),
      });
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }
  return all;
}

export async function pushLibraryItemsToServer(profileId: number, items: LibraryItem[]): Promise<void> {
  if (items.length === 0) return;
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('sync_push_library_items', {
    p_profile_id: profileId,
    p_items: items.map((item) => ({
      content_id: item.contentId,
      content_type: item.contentType,
      name: item.name,
      poster: item.poster ?? null,
      poster_shape: item.posterShape ?? 'POSTER',
      background: item.background ?? null,
      logo: item.logo ?? null,
      description: item.description ?? null,
      release_info: item.releaseInfo ?? null,
      imdb_rating: item.imdbRating ?? null,
      genres: item.genres ?? [],
      addon_base_url: item.addonBaseUrl ?? null,
      added_at: item.addedAt,
    })),
    p_origin_client_id: getSyncOriginClientId(),
  });
  if (error) throw new Error(error.message);
}

export async function deleteLibraryItemsFromServer(
  profileId: number,
  keys: Array<{ content_id: string; content_type: string }>,
): Promise<void> {
  if (keys.length === 0) return;
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('sync_delete_library_items', {
    p_profile_id: profileId,
    p_keys: keys,
    p_origin_client_id: getSyncOriginClientId(),
  });
  if (error) throw new Error(error.message);
}

export async function pullWatchProgressFromServer(profileId: number): Promise<WatchProgressEntry[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('sync_pull_watch_progress', {
    p_profile_id: profileId,
  });
  if (error) throw new Error(error.message);
  const rows = Array.isArray(data) ? data : [];
  return rows.map((row: Record<string, unknown>) => ({
    progressKey: String(row.progress_key || `${row.content_id}:${row.video_id || row.content_id}`),
    contentId: String(row.content_id ?? ''),
    contentType: String(row.content_type ?? 'movie'),
    videoId: String(row.video_id ?? row.content_id ?? ''),
    season: typeof row.season === 'number' ? row.season : undefined,
    episode: typeof row.episode === 'number' ? row.episode : undefined,
    positionMs: Number(row.position ?? 0),
    durationMs: Number(row.duration ?? 0),
    lastUpdatedEpochMs: Number(row.last_watched ?? Date.now()),
  }));
}

export async function pushWatchProgressToServer(
  profileId: number,
  entries: WatchProgressEntry[],
): Promise<void> {
  if (entries.length === 0) return;
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('sync_push_watch_progress', {
    p_profile_id: profileId,
    p_entries: entries.map((e) => ({
      content_id: e.contentId,
      content_type: e.contentType,
      video_id: e.videoId,
      season: e.season ?? null,
      episode: e.episode ?? null,
      position: Math.round(e.positionMs),
      duration: Math.round(e.durationMs),
      last_watched: Math.round(e.lastUpdatedEpochMs),
      progress_key: e.progressKey,
    })),
    p_origin_client_id: getSyncOriginClientId(),
  });
  if (error) throw new Error(error.message);
}

export async function deleteWatchProgressFromServer(profileId: number, progressKeys: string[]): Promise<void> {
  if (progressKeys.length === 0) return;
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('sync_delete_watch_progress', {
    p_profile_id: profileId,
    p_keys: progressKeys,
    p_origin_client_id: getSyncOriginClientId(),
  });
  if (error) throw new Error(error.message);
}

export async function pullWatchedItemsFromServer(profileId: number): Promise<WatchedItem[]> {
  const supabase = getSupabaseClient();
  const pageSize = 200;
  let page = 1;
  const items: WatchedItem[] = [];

  while (true) {
    const { data, error } = await supabase.rpc('sync_pull_watched_items', {
      p_profile_id: profileId,
      p_page: page,
      p_page_size: pageSize,
    });
    if (error) throw new Error(error.message);
    const rows = Array.isArray(data) ? data : [];
    for (const row of rows as Array<Record<string, unknown>>) {
      const rawAt = Number(row.watched_at ?? Date.now());
      items.push({
        id: String(row.content_id ?? ''),
        type: String(row.content_type ?? 'movie'),
        name: String(row.title ?? ''),
        season: typeof row.season === 'number' ? row.season : undefined,
        episode: typeof row.episode === 'number' ? row.episode : undefined,
        markedAtEpochMs: rawAt > 0 && rawAt < 10_000_000_000 ? rawAt * 1000 : rawAt,
      });
    }
    if (rows.length < pageSize) break;
    page += 1;
  }
  return items;
}

export async function pushWatchedItemsToServer(profileId: number, items: WatchedItem[]): Promise<void> {
  if (items.length === 0) return;
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('sync_push_watched_items', {
    p_profile_id: profileId,
    p_items: items.map((item) => ({
      content_id: item.id,
      content_type: item.type,
      title: item.name,
      season: item.season ?? null,
      episode: item.episode ?? null,
      watched_at: Math.round(item.markedAtEpochMs),
    })),
    p_origin_client_id: getSyncOriginClientId(),
  });
  if (error) throw new Error(error.message);
}

export async function deleteWatchedItemsFromServer(profileId: number, items: WatchedItem[]): Promise<void> {
  if (items.length === 0) return;
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('sync_delete_watched_items', {
    p_profile_id: profileId,
    p_keys: items.map((item) => ({
      content_id: item.id,
      season: item.season ?? null,
      episode: item.episode ?? null,
    })),
    p_origin_client_id: getSyncOriginClientId(),
  });
  if (error) throw new Error(error.message);
}

export async function pullProfileSettingsBlob(profileId: number): Promise<Record<string, unknown> | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('sync_pull_profile_settings_blob', {
    p_profile_id: profileId,
    p_platform: 'desktop',
  });
  if (error) return null;
  const row = Array.isArray(data) ? data[0] : data;
  return (row?.settings_json as Record<string, unknown> | undefined) ?? null;
}

export async function pushProfileSettingsBlob(
  profileId: number,
  settingsJson: Record<string, unknown>,
): Promise<void> {
  const supabase = getSupabaseClient();
  await supabase.rpc('sync_push_profile_settings_blob', {
    p_profile_id: profileId,
    p_platform: 'desktop',
    p_settings_json: settingsJson,
    p_origin_client_id: getSyncOriginClientId(),
  });
}

export async function pullHomeCatalogSettings(profileId: number): Promise<HomeCatalogPref[] | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('sync_pull_home_catalog_settings', {
    p_profile_id: profileId,
    p_platform: 'shared',
  });
  if (error) return null;
  const row = Array.isArray(data) ? data[0] : data;
  const items = row?.settings_json?.items;
  if (!Array.isArray(items)) return null;
  return items.map((item: Record<string, unknown>) => ({
    key: String(item.key ?? `${item.addon_url}:${item.type}:${item.catalog_id}`),
    addonUrl: String(item.addon_url ?? ''),
    catalogId: String(item.catalog_id ?? ''),
    type: String(item.type ?? 'movie'),
    title: String(item.custom_title || item.catalog_id || ''),
    customTitle: String(item.custom_title || ''),
    visible: item.enabled !== false,
  }));
}
