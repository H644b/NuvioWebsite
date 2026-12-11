import { getSupabaseClient, getSyncOriginClientId, loadServerConfiguration } from './supabase';
import type {
  AvatarCatalogItem,
  HomeCatalogPref,
  HomeCatalogSyncResult,
  LibraryItem,
  NuvioProfile,
  PinVerifyResult,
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

export interface RemotePluginRow {
  url: string;
  name?: string | null;
  enabled: boolean;
  sort_order: number;
}

// ---------------------------------------------------------------------------
// SyncPreferenceJson helpers (matches NuvioDesktop SyncPreferenceJson.kt)
// ---------------------------------------------------------------------------

export function encodeSyncString(value: string): { type: 'string'; value: string } {
  return { type: 'string', value };
}

export function encodeSyncBoolean(value: boolean): { type: 'boolean'; value: boolean } {
  return { type: 'boolean', value };
}

export function decodeSyncString(obj: Record<string, unknown> | null | undefined, key: string): string | null {
  if (!obj || !(key in obj)) return null;
  const entry = obj[key];
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object') {
    const rec = entry as { type?: unknown; value?: unknown };
    if (rec.type === 'string' && typeof rec.value === 'string') {
      return rec.value;
    }
    if (typeof rec.value === 'string') {
      return rec.value;
    }
  }
  return null;
}

export function decodeSyncBoolean(obj: Record<string, unknown> | null | undefined, key: string): boolean | null {
  if (!obj || !(key in obj)) return null;
  const entry = obj[key];
  if (typeof entry === 'boolean') return entry;
  if (entry && typeof entry === 'object') {
    const rec = entry as { type?: unknown; value?: unknown };
    if (rec.type === 'boolean' && typeof rec.value === 'boolean') {
      return rec.value;
    }
    if (typeof rec.value === 'boolean') {
      return rec.value;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Profiles & Avatars
// ---------------------------------------------------------------------------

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
  return rows
    .map((row: Record<string, unknown>) => {
      const profileIndex = Number(row.profile_index ?? 1);
      return {
        id: String(row.id ?? `profile-${profileIndex}`),
        userId: String(row.user_id ?? ''),
        profileIndex,
        name: String(row.name ?? `Profile ${profileIndex}`),
        avatarColorHex: String(row.avatar_color_hex ?? '#1E88E5'),
        avatarId: (row.avatar_id as string | null | undefined) ?? null,
        avatarUrl: (row.avatar_url as string | null | undefined) ?? null,
        profileBackgroundId: (row.profile_background_id as string | null | undefined) ?? null,
        profileBackgroundUrl: (row.profile_background_url as string | null | undefined) ?? null,
        usesPrimaryAddons: Boolean(row.uses_primary_addons),
        usesPrimaryPlugins: Boolean(row.uses_primary_plugins),
        pinEnabled: lockMap.get(profileIndex) ?? Boolean(row.pin_enabled),
      };
    })
    .sort((a, b) => a.profileIndex - b.profileIndex);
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
    profile_background_id: p.profileBackgroundId ?? null,
    profile_background_url: p.profileBackgroundUrl ?? null,
  }));
  const { error } = await supabase.rpc('sync_push_profiles', {
    p_client_max_profiles: MAX_PROFILES,
    p_profiles: payload,
    p_origin_client_id: getSyncOriginClientId(),
  });
  if (error) throw new Error(error.message);
}

export async function deleteProfileFromServer(profileIndex: number): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('sync_delete_profile_data', {
    p_profile_id: profileIndex,
    p_origin_client_id: getSyncOriginClientId(),
  });
  if (error) throw new Error(error.message);
}

export async function verifyProfilePin(profileIndex: number, pin: string): Promise<PinVerifyResult> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('verify_profile_pin', {
    p_profile_id: profileIndex,
    p_pin: pin,
  });
  if (error) throw new Error(error.message);
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
  return {
    unlocked: Boolean(row?.unlocked),
    retryAfterSeconds: Number(row?.retry_after_seconds ?? 0),
    message: typeof row?.message === 'string' ? row.message : undefined,
  };
}

export async function setProfilePin(profileIndex: number, pin: string, currentPin?: string): Promise<PinVerifyResult> {
  const supabase = getSupabaseClient();
  const params: Record<string, unknown> = {
    p_profile_id: profileIndex,
    p_pin: pin,
  };
  if (currentPin) params.p_current_pin = currentPin;
  const { error } = await supabase.rpc('set_profile_pin', params);
  if (error) {
    return { unlocked: false, retryAfterSeconds: 0, message: error.message };
  }
  return { unlocked: true, retryAfterSeconds: 0 };
}

export async function clearProfilePin(profileIndex: number, currentPin?: string): Promise<PinVerifyResult> {
  const supabase = getSupabaseClient();
  const params: Record<string, unknown> = {
    p_profile_id: profileIndex,
  };
  if (currentPin) params.p_current_pin = currentPin;
  const { error } = await supabase.rpc('clear_profile_pin', params);
  if (error) {
    return { unlocked: false, retryAfterSeconds: 0, message: error.message };
  }
  return { unlocked: true, retryAfterSeconds: 0 };
}

export async function pullAvatarCatalog(): Promise<AvatarCatalogItem[]> {
  const supabase = getSupabaseClient();
  const backendUrl = loadServerConfiguration().backendUrl.replace(/\/+$/, '');
  const items: AvatarCatalogItem[] = [];

  try {
    const { data, error } = await supabase.rpc('get_avatar_catalog');
    if (!error && Array.isArray(data)) {
      for (const row of data as Array<Record<string, unknown>>) {
        if (row.is_active === false) continue;
        const storagePath = String(row.storage_path ?? '');
        const imageUrl = /^https?:\/\//i.test(storagePath)
          ? storagePath
          : storagePath
            ? `${backendUrl}/storage/v1/object/public/avatars/${storagePath.replace(/^\/+/, '')}`
            : undefined;
        items.push({
          id: String(row.id ?? ''),
          displayName: String(row.display_name ?? ''),
          storagePath,
          category: String(row.category ?? 'character'),
          sortOrder: Number(row.sort_order ?? 0),
          bgColor: (row.bg_color as string | null | undefined) ?? null,
          imageUrl,
          memberOnly: false,
        });
      }
    }
  } catch {
    // Ignore optional catalog errors
  }

  try {
    const { data, error } = await supabase.rpc('get_member_profile_avatar_catalog');
    if (!error && Array.isArray(data) && data.length > 0) {
      const signed = await Promise.all(
        (data as Array<Record<string, unknown>>).map(async (row) => {
          const storagePath = String(row.storage_path ?? '');
          let imageUrl: string | undefined;
          if (storagePath) {
            try {
              const res = await supabase.storage.from('membership-profile-avatars').createSignedUrl(storagePath, 86400);
              imageUrl = res.data?.signedUrl;
            } catch {
              imageUrl = undefined;
            }
          }
          return {
            id: String(row.id ?? ''),
            displayName: String(row.display_name ?? ''),
            storagePath,
            category: String(row.category ?? 'member'),
            sortOrder: Number(row.sort_order ?? 0),
            bgColor: (row.bg_color as string | null | undefined) ?? null,
            imageUrl,
            memberOnly: true,
          } satisfies AvatarCatalogItem;
        }),
      );
      items.push(...signed.filter((i) => Boolean(i.imageUrl)));
    }
  } catch {
    // Non-members or unavailable endpoint: silently skip
  }

  return items;
}

export function resolveProfileAvatarUrl(profile: NuvioProfile, catalog: AvatarCatalogItem[]): string | null {
  const directUrl = profile.avatarUrl?.trim();
  if (directUrl && /^https?:\/\//i.test(directUrl) && !/\s/.test(directUrl)) {
    return directUrl;
  }
  if (profile.avatarId) {
    const match = catalog.find((a) => a.id === profile.avatarId);
    if (match?.imageUrl) return match.imageUrl;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Addons & Plugins
// ---------------------------------------------------------------------------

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

export async function pullPluginsFromServer(profileId: number): Promise<RemotePluginRow[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('plugins')
    .select('url,name,enabled,sort_order')
    .eq('profile_id', profileId)
    .order('sort_order', { ascending: true });
  if (error) throw new Error(error.message);
  return (data || []) as RemotePluginRow[];
}

export async function pushPluginsToServer(profileId: number, plugins: RemotePluginRow[]): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.rpc('sync_push_plugins', {
    p_profile_id: profileId,
    p_plugins: plugins,
  });
  if (error) throw new Error(error.message);
}

// ---------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Watch Progress & Watched Items
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Profile Settings Blob, Provider Credentials, Home Catalogs & Collections
// ---------------------------------------------------------------------------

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

export async function pullHomeCatalogSettings(profileId: number): Promise<HomeCatalogSyncResult | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('sync_pull_home_catalog_settings', {
    p_profile_id: profileId,
    p_platform: 'home_catalog_shared',
  });
  if (error) return null;
  const row = Array.isArray(data) ? data[0] : data;
  const settingsJson = row?.settings_json as Record<string, unknown> | undefined;
  const rawItems = settingsJson?.items;
  if (!Array.isArray(rawItems)) return null;

  const items: HomeCatalogPref[] = rawItems.map((raw: Record<string, unknown>, idx: number) => {
    const addonId = typeof raw.addon_id === 'string' ? raw.addon_id : undefined;
    const addonUrl = typeof raw.addon_url === 'string' ? raw.addon_url : '';
    const catalogId = String(raw.catalog_id ?? '');
    const type = String(raw.type ?? 'movie');
    const customTitle = String(raw.custom_title || '');
    const rawKey = String(raw.key || `${addonId || addonUrl}:${type}:${catalogId}`);
    return {
      key: rawKey,
      addonId,
      addonUrl,
      catalogId,
      type,
      title: customTitle || catalogId,
      customTitle,
      visible: raw.enabled !== false,
      order: typeof raw.order === 'number' ? raw.order : idx,
      isCollection: Boolean(raw.is_collection),
      collectionId: typeof raw.collection_id === 'string' ? raw.collection_id : undefined,
    };
  });

  return {
    showCatalogType: settingsJson?.show_catalog_type !== false,
    hideUnreleasedContent: Boolean(settingsJson?.hide_unreleased_content),
    items: items.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
  };
}

export async function pullProviderCredentialsFromServer(
  profileId: number,
): Promise<Array<{ provider: string; value: string }>> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('sync_pull_provider_credentials', {
    p_profile_id: profileId,
  });
  if (error || !Array.isArray(data)) return [];

  const result: Array<{ provider: string; value: string }> = [];
  for (const row of data as Array<Record<string, unknown>>) {
    const provider = String(row.provider ?? '');
    const cred = row.credential_json as Record<string, unknown> | null | undefined;
    if (!provider || !cred) continue;
    const val =
      (typeof cred.api_key === 'string' ? cred.api_key : undefined) ??
      (typeof cred.client_id === 'string' ? cred.client_id : undefined) ??
      '';
    result.push({ provider, value: val.trim() });
  }
  return result;
}

export async function pullCollectionsFromServer(profileId: number): Promise<unknown[] | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('sync_pull_collections', {
    p_profile_id: profileId,
  });
  if (error) return null;
  const row = Array.isArray(data) ? data[0] : data;
  const collectionsJson = row?.collections_json as { collections?: unknown[] } | unknown[] | undefined;
  if (Array.isArray(collectionsJson)) return collectionsJson;
  if (collectionsJson && Array.isArray(collectionsJson.collections)) return collectionsJson.collections;
  return null;
}
