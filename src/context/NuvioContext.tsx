import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_ADDON_URLS,
  fetchAddonManifest,
  fetchMetaFromAddons,
  normalizeManifestUrl,
} from '../lib/addons';
import {
  getCurrentUser,
  signOutAccount,
} from '../lib/auth';
import { fetchPluginRepo } from '../lib/plugins';
import { getSupabaseClient } from '../lib/supabase';
import {
  clearProfilePin,
  decodeSyncBoolean,
  decodeSyncString,
  deleteLibraryItemsFromServer,
  deleteProfileFromServer,
  deleteWatchedItemsFromServer,
  deleteWatchProgressFromServer,
  encodeSyncBoolean,
  encodeSyncString,
  pullAddonsFromServer,
  pullAvatarCatalog,
  pullHomeCatalogSettings,
  pullLibraryFromServer,
  pullPluginsFromServer,
  pullProfilesFromServer,
  pullProfileSettingsBlob,
  pullProviderCredentialsFromServer,
  pullWatchedItemsFromServer,
  pullWatchProgressFromServer,
  pushAddonsToServer,
  pushLibraryItemsToServer,
  pushPluginsToServer,
  pushProfilesToServer,
  pushProfileSettingsBlob,
  pushWatchedItemsToServer,
  pushWatchProgressToServer,
  resolveProfileAvatarUrl,
  setProfilePin,
  verifyProfilePin,
} from '../lib/sync';
import { applyThemeToDocument } from '../styles/themes';
import type {
  ActiveParty,
  AppearanceSettings,
  AvatarCatalogItem,
  ContentType,
  DebridSettings,
  EnrichedMetaRecord,
  HomeCatalogPref,
  IntegrationSettings,
  LibraryItem,
  ManagedAddon,
  MetaPreview,
  NuvioProfile,
  NuvioUser,
  PinVerifyResult,
  PlayerSettings,
  PluginRepo,
  WatchedItem,
  WatchProgressEntry,
} from '../types/nuvio';

export interface ToastMessage {
  id: string;
  text: string;
  tone?: 'info' | 'success' | 'error';
}

const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme: 'WHITE',
  customAccentHex: '#3185F5',
  amoled: false,
  navLayout: 'Sidebar',
  navBarStyle: 'ADAPTIVE',
  navBarGlow: true,
  heroEnabled: true,
};

const DEFAULT_PLAYER_SETTINGS: PlayerSettings = {
  defaultSpeed: 1,
  autoPlayNext: true,
  skipIntroAuto: false,
  defaultVolume: 1,
  subtitleFontSize: 28,
  subtitleColor: '#FFFFFF',
  subtitleBgOpacity: 0.55,
  subtitleBottomPercent: 9,
  preferredSubtitleLang: 'eng',
  externalPlayerScheme: 'none',
};

const DEFAULT_DEBRID: DebridSettings = {
  realDebridKey: '',
  allDebridKey: '',
  torBoxKey: '',
  premiumizeKey: '',
  preferredService: 'auto',
};

const DEFAULT_INTEGRATIONS: IntegrationSettings = {
  tmdbApiKey: '',
  tmdbLanguage: 'en-US',
  traktClientId: '',
  traktAccessToken: '',
  traktUsername: '',
};

const GUEST_PROFILES: NuvioProfile[] = [
  {
    id: 'guest-1',
    userId: 'guest',
    profileIndex: 1,
    name: 'Guest',
    avatarColorHex: '#3185F5',
    usesPrimaryAddons: false,
    usesPrimaryPlugins: false,
    pinEnabled: false,
  },
];

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota errors
  }
}

function unlockSessionKey(userId: string): string {
  return `nuvio_unlocked_profile_${userId}`;
}

const ENRICHMENT_CACHE_KEY = 'nuvio_meta_enrichment_v1';
const ENRICHMENT_TTL_MS = 1000 * 60 * 60 * 24 * 7;

interface NuvioContextValue {
  authReady: boolean;
  user: NuvioUser | null;
  isGuest: boolean;
  needsAuthGate: boolean;
  needsProfileSelection: boolean;
  profileUnlocked: boolean;
  profiles: NuvioProfile[];
  avatarCatalog: AvatarCatalogItem[];
  activeProfile: NuvioProfile;
  showProfileGate: boolean;
  setShowProfileGate: (open: boolean) => void;
  pinPromptProfile: NuvioProfile | null;
  setPinPromptProfile: (profile: NuvioProfile | null) => void;
  getProfileAvatarUrl: (profile: NuvioProfile) => string | null;
  addons: ManagedAddon[];
  plugins: PluginRepo[];
  library: LibraryItem[];
  watchProgress: WatchProgressEntry[];
  watchedItems: WatchedItem[];
  catalogPrefs: HomeCatalogPref[];
  showCatalogType: boolean;
  appearance: AppearanceSettings;
  playerSettings: PlayerSettings;
  debridSettings: DebridSettings;
  integrationSettings: IntegrationSettings;
  searchHistory: string[];
  activeParty: ActiveParty | null;
  setActiveParty: React.Dispatch<React.SetStateAction<ActiveParty | null>>;
  syncing: boolean;
  lastSyncedAt: number | null;
  toasts: ToastMessage[];
  showToast: (text: string, tone?: ToastMessage['tone']) => void;
  enterGuestMode: () => void;
  handleAuthenticated: (user: NuvioUser) => Promise<void>;
  signOut: () => Promise<void>;
  selectUnlockedProfile: (profileIndex: number) => Promise<void>;
  verifyAndSelectProfile: (profileIndex: number, pin: string) => Promise<PinVerifyResult>;
  requestProfileSwitch: (profile: NuvioProfile) => void;
  createLocalOrRemoteProfile: (name: string, colorHex: string, avatar?: AvatarCatalogItem | null) => Promise<void>;
  deleteLocalOrRemoteProfile: (profileIndex: number) => Promise<void>;
  updateProfilePinSetting: (profileIndex: number, pin: string | null, currentPin?: string) => Promise<PinVerifyResult>;
  refreshProfiles: () => Promise<void>;
  syncNow: () => Promise<void>;
  installAddon: (url: string) => Promise<void>;
  removeAddon: (manifestUrl: string) => void;
  toggleAddon: (manifestUrl: string, enabled: boolean) => void;
  moveAddon: (index: number, direction: -1 | 1) => void;
  refreshAddon: (manifestUrl: string) => Promise<void>;
  installPluginRepo: (url: string) => Promise<void>;
  removePluginRepo: (manifestUrl: string) => void;
  togglePluginScraper: (repoUrl: string, scraperId: string, enabled: boolean) => void;
  toggleLibrary: (item: MetaPreview) => void;
  isInLibrary: (contentId: string, contentType: ContentType) => boolean;
  saveProgress: (entry: WatchProgressEntry) => void;
  removeProgress: (progressKey: string) => void;
  toggleWatched: (item: WatchedItem) => void;
  isWatched: (id: string, season?: number, episode?: number) => boolean;
  getEnrichedMeta: (type: ContentType, id: string) => EnrichedMetaRecord | undefined;
  updateAppearance: (patch: Partial<AppearanceSettings>) => void;
  updatePlayerSettings: (patch: Partial<PlayerSettings>) => void;
  updateDebridSettings: (patch: Partial<DebridSettings>) => void;
  updateIntegrationSettings: (patch: Partial<IntegrationSettings>) => void;
  updateCatalogPrefs: (prefs: HomeCatalogPref[]) => void;
  addSearchHistory: (query: string) => void;
  clearSearchHistory: () => void;
}

const NuvioContext = createContext<NuvioContextValue | null>(null);

export function NuvioProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<NuvioUser | null>(null);
  const [isGuest, setIsGuest] = useState<boolean>(() => localStorage.getItem('nuvio_guest_mode') === '1');
  const [profiles, setProfiles] = useState<NuvioProfile[]>(() =>
    readJson('nuvio_profiles_v1', GUEST_PROFILES),
  );
  const [avatarCatalog, setAvatarCatalog] = useState<AvatarCatalogItem[]>(() =>
    readJson('nuvio_avatar_catalog_v1', []),
  );
  const [activeProfileIndex, setActiveProfileIndex] = useState<number>(() =>
    Number(localStorage.getItem('nuvio_active_profile_idx') || '1'),
  );
  const [profileUnlocked, setProfileUnlocked] = useState<boolean>(false);
  const [showProfileGate, setShowProfileGate] = useState(false);
  const [pinPromptProfile, setPinPromptProfile] = useState<NuvioProfile | null>(null);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.profileIndex === activeProfileIndex) || profiles[0] || GUEST_PROFILES[0],
    [profiles, activeProfileIndex],
  );

  const profileKey = useCallback(
    (base: string, pid = activeProfileIndex) => `nuvio_${user?.id || 'guest'}_p${pid}_${base}`,
    [user?.id, activeProfileIndex],
  );

  const [addons, setAddons] = useState<ManagedAddon[]>([]);
  const [plugins, setPlugins] = useState<PluginRepo[]>([]);
  const [library, setLibrary] = useState<LibraryItem[]>([]);
  const [rawWatchProgress, setRawWatchProgress] = useState<WatchProgressEntry[]>([]);
  const [watchedItems, setWatchedItems] = useState<WatchedItem[]>([]);
  const [catalogPrefs, setCatalogPrefs] = useState<HomeCatalogPref[]>([]);
  const [showCatalogType, setShowCatalogType] = useState(true);
  const [searchHistory, setSearchHistory] = useState<string[]>([]);

  const [enrichmentMap, setEnrichmentMap] = useState<Record<string, EnrichedMetaRecord>>(() =>
    readJson<Record<string, EnrichedMetaRecord>>(ENRICHMENT_CACHE_KEY, {}),
  );
  const enrichmentMapRef = useRef(enrichmentMap);
  enrichmentMapRef.current = enrichmentMap;
  const inFlightEnrichRef = useRef<Set<string>>(new Set());

  const [appearance, setAppearance] = useState<AppearanceSettings>(() =>
    readJson('nuvio_appearance_v1', DEFAULT_APPEARANCE),
  );
  const [playerSettings, setPlayerSettings] = useState<PlayerSettings>(() =>
    readJson('nuvio_player_settings_v1', DEFAULT_PLAYER_SETTINGS),
  );
  const [debridSettings, setDebridSettings] = useState<DebridSettings>(() =>
    readJson('nuvio_debrid_settings_v1', DEFAULT_DEBRID),
  );
  const [integrationSettings, setIntegrationSettings] = useState<IntegrationSettings>(() =>
    readJson('nuvio_integration_settings_v1', DEFAULT_INTEGRATIONS),
  );

  const [activeParty, setActiveParty] = useState<ActiveParty | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const progressPushTimerRef = useRef<number | null>(null);
  const pendingProgressRef = useRef<Map<string, WatchProgressEntry>>(new Map());

  const showToast = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  useEffect(() => {
    applyThemeToDocument(appearance.theme, appearance.amoled, appearance.customAccentHex);
    writeJson('nuvio_appearance_v1', appearance);
  }, [appearance]);

  const getProfileAvatarUrl = useCallback(
    (profile: NuvioProfile) => resolveProfileAvatarUrl(profile, avatarCatalog),
    [avatarCatalog],
  );

  const hydrateAddonManifests = useCallback(async (list: ManagedAddon[]) => {
    const resolved = await Promise.all(
      list.map(async (addon) => {
        if (!addon.enabled) return addon;
        try {
          const manifest = await fetchAddonManifest(addon.manifestUrl);
          return { ...addon, manifest, isRefreshing: false, errorMessage: undefined };
        } catch (err) {
          return {
            ...addon,
            isRefreshing: false,
            errorMessage: err instanceof Error ? err.message : 'Failed to load manifest',
          };
        }
      }),
    );
    setAddons(resolved);
    return resolved;
  }, []);

  const hydratePluginRepos = useCallback(async (urls: Array<{ url: string; name?: string | null; enabled: boolean }>) => {
    const settled = await Promise.all(
      urls.map(async (row) => {
        try {
          const repo = await fetchPluginRepo(row.url);
          return { ...repo, name: row.name || repo.name, enabled: row.enabled !== false };
        } catch (err) {
          return {
            manifestUrl: row.url,
            name: row.name || row.url.split('/').slice(-2, -1)[0] || 'Plugin Repo',
            scrapers: [],
            enabled: row.enabled !== false,
            errorMessage: err instanceof Error ? err.message : 'Failed to load repo',
          } satisfies PluginRepo;
        }
      }),
    );
    setPlugins(settled);
    return settled;
  }, []);

  const loadLocalProfileData = useCallback(
    async (pid: number, uid = user?.id || 'guest') => {
      const k = (b: string) => `nuvio_${uid}_p${pid}_${b}`;
      const storedUrls = readJson<Array<{ url: string; enabled: boolean; userSetName?: string }>>(
        k('addons'),
        DEFAULT_ADDON_URLS.map((url) => ({ url, enabled: true })),
      );
      const initialAddons: ManagedAddon[] = storedUrls.map((a) => ({
        manifestUrl: normalizeManifestUrl(a.url),
        enabled: a.enabled !== false,
        userSetName: a.userSetName,
        isRefreshing: a.enabled !== false,
      }));
      setAddons(initialAddons);
      setPlugins(readJson<PluginRepo[]>(k('plugins'), []));
      setLibrary(readJson<LibraryItem[]>(k('library'), []));
      setRawWatchProgress(readJson<WatchProgressEntry[]>(k('progress'), []));
      setWatchedItems(readJson<WatchedItem[]>(k('watched'), []));
      setCatalogPrefs(readJson<HomeCatalogPref[]>(k('catalog_prefs'), []));
      setSearchHistory(readJson<string[]>(k('search_history'), []));
      await hydrateAddonManifests(initialAddons);
    },
    [user?.id, hydrateAddonManifests],
  );

  const syncProfileFromServer = useCallback(
    async (uid: string, pid: number, profileObj?: NuvioProfile) => {
      setSyncing(true);
      try {
        const addonPid = profileObj?.usesPrimaryAddons ? 1 : pid;
        const pluginPid = profileObj?.usesPrimaryPlugins ? 1 : pid;
        const k = (b: string) => `nuvio_${uid}_p${pid}_${b}`;

        const [
          remoteAddons,
          remotePlugins,
          remoteLib,
          remoteProg,
          remoteWatched,
          remoteCatalogs,
          remoteBlob,
          remoteCreds,
        ] = await Promise.allSettled([
          pullAddonsFromServer(addonPid),
          pullPluginsFromServer(pluginPid),
          pullLibraryFromServer(pid),
          pullWatchProgressFromServer(pid),
          pullWatchedItemsFromServer(pid),
          pullHomeCatalogSettings(pid),
          pullProfileSettingsBlob(pid),
          pullProviderCredentialsFromServer(pid),
        ]);

        if (remoteAddons.status === 'fulfilled' && remoteAddons.value.length > 0) {
          const mapped: ManagedAddon[] = remoteAddons.value.map((r) => ({
            manifestUrl: normalizeManifestUrl(r.url),
            userSetName: r.name || undefined,
            enabled: r.enabled !== false,
            isRefreshing: r.enabled !== false,
          }));
          writeJson(
            `nuvio_${uid}_p${addonPid}_addons`,
            mapped.map((a) => ({ url: a.manifestUrl, enabled: a.enabled, userSetName: a.userSetName })),
          );
          setAddons(mapped);
          void hydrateAddonManifests(mapped);
        }

        if (remotePlugins.status === 'fulfilled') {
          if (remotePlugins.value.length > 0) {
            const hydrated = await hydratePluginRepos(remotePlugins.value);
            writeJson(`nuvio_${uid}_p${pluginPid}_plugins`, hydrated);
          } else {
            setPlugins([]);
          }
        }

        if (remoteLib.status === 'fulfilled') {
          writeJson(k('library'), remoteLib.value);
          setLibrary(remoteLib.value);
        }

        if (remoteProg.status === 'fulfilled') {
          writeJson(k('progress'), remoteProg.value);
          setRawWatchProgress(remoteProg.value);
        }

        if (remoteWatched.status === 'fulfilled') {
          writeJson(k('watched'), remoteWatched.value);
          setWatchedItems(remoteWatched.value);
        }

        if (remoteCatalogs.status === 'fulfilled' && remoteCatalogs.value) {
          setShowCatalogType(remoteCatalogs.value.showCatalogType);
          writeJson(k('catalog_prefs'), remoteCatalogs.value.items);
          setCatalogPrefs(remoteCatalogs.value.items);
        }

        if (remoteBlob.status === 'fulfilled' && remoteBlob.value) {
          const features = (remoteBlob.value as { features?: Record<string, unknown> }).features;
          const themeObj = features?.theme_settings as Record<string, unknown> | undefined;
          if (themeObj) {
            const syncedTheme = decodeSyncString(themeObj, 'selected_theme');
            const syncedCustomHex = decodeSyncString(themeObj, 'custom_theme_colors');
            const syncedAmoled = decodeSyncBoolean(themeObj, 'amoled_enabled');
            const syncedNavLayout = decodeSyncString(themeObj, 'desktop_navigation_layout');
            const syncedNavStyle = decodeSyncString(themeObj, 'nav_bar_style');
            const syncedNavGlow = decodeSyncBoolean(themeObj, 'nav_bar_glow_enabled');

            setAppearance((prev) => ({
              ...prev,
              theme: (syncedTheme as AppearanceSettings['theme']) || prev.theme,
              customAccentHex: syncedCustomHex || prev.customAccentHex,
              amoled: syncedAmoled ?? prev.amoled,
              navLayout: syncedNavLayout
                ? syncedNavLayout.toLowerCase() === 'topbar'
                  ? 'TopBar'
                  : 'Sidebar'
                : prev.navLayout,
              navBarStyle: syncedNavStyle
                ? (syncedNavStyle.toUpperCase() as AppearanceSettings['navBarStyle'])
                : prev.navBarStyle,
              navBarGlow: syncedNavGlow ?? prev.navBarGlow,
            }));
          }
        }

        if (remoteCreds.status === 'fulfilled' && remoteCreds.value.length > 0) {
          const debridPatch: Partial<DebridSettings> = {};
          let remoteTmdbKey = '';
          for (const c of remoteCreds.value) {
            if (!c.value) continue;
            if (c.provider === 'debrid:realdebrid') debridPatch.realDebridKey = c.value;
            else if (c.provider === 'debrid:alldebrid') debridPatch.allDebridKey = c.value;
            else if (c.provider === 'debrid:torbox') debridPatch.torBoxKey = c.value;
            else if (c.provider === 'debrid:premiumize') debridPatch.premiumizeKey = c.value;
            else if (c.provider === 'tmdb') remoteTmdbKey = c.value;
          }
          if (Object.keys(debridPatch).length > 0) {
            setDebridSettings((prev) => {
              const next = { ...prev, ...debridPatch };
              writeJson('nuvio_debrid_settings_v1', next);
              return next;
            });
          }
          if (remoteTmdbKey) {
            setIntegrationSettings((prev) => {
              const next = { ...prev, tmdbApiKey: remoteTmdbKey };
              writeJson('nuvio_integration_settings_v1', next);
              return next;
            });
          }
        }

        setLastSyncedAt(Date.now());
      } finally {
        setSyncing(false);
      }
    },
    [hydrateAddonManifests, hydratePluginRepos],
  );

  const addonsHydrating = useMemo(
    () => addons.some((a) => a.enabled && a.isRefreshing && !a.manifest),
    [addons],
  );
  const hydratedMetaAddonsKey = useMemo(
    () =>
      addons
        .filter((a) => a.enabled && a.manifest)
        .map((a) => a.manifestUrl)
        .join('|'),
    [addons],
  );

  // Enrich WatchProgress & WatchedItems with metadata once addon manifests finish hydrating
  useEffect(() => {
    if (addonsHydrating) return;

    const currentMap = enrichmentMapRef.current;
    const candidates: Array<{ type: ContentType; id: string }> = [];
    const seenKeys = new Set<string>();

    for (const p of rawWatchProgress) {
      const k = `${p.contentType}:${p.contentId}`;
      if (!seenKeys.has(k)) {
        seenKeys.add(k);
        const existing = currentMap[k];
        const stale = !existing || Date.now() - existing.updatedAt > ENRICHMENT_TTL_MS;
        const missingTitleOrArt = !existing?.title || (!existing.background && !existing.poster);
        const missingEpisode =
          typeof p.season === 'number' &&
          typeof p.episode === 'number' &&
          !existing?.videos?.some(
            (v) =>
              v.id === p.videoId ||
              (v.season === p.season && v.episode === p.episode) ||
              (v.episode === p.episode && (p.season === 1 || v.season == null)),
          );
        if (stale || missingTitleOrArt || missingEpisode) {
          candidates.push({ type: p.contentType, id: p.contentId });
        }
      }
    }

    for (const w of watchedItems) {
      const k = `${w.type}:${w.id}`;
      if (!seenKeys.has(k)) {
        seenKeys.add(k);
        const existing = currentMap[k];
        if (!existing || (!existing.poster && !existing.background)) {
          candidates.push({ type: w.type, id: w.id });
        }
      }
    }

    const toFetch = candidates.filter((c) => !inFlightEnrichRef.current.has(`${c.type}:${c.id}`));
    if (toFetch.length === 0) return;

    let cancelled = false;
    const queue = [...toFetch];

    const runWorker = async () => {
      while (queue.length > 0 && !cancelled) {
        const next = queue.shift();
        if (!next) break;
        const k = `${next.type}:${next.id}`;
        inFlightEnrichRef.current.add(k);
        try {
          let meta = await fetchMetaFromAddons(addons, next.type, next.id);
          if (!meta && !cancelled) {
            await new Promise((r) => setTimeout(r, 1200));
            meta = await fetchMetaFromAddons(addons, next.type, next.id);
          }
          if (meta && !cancelled) {
            const record: EnrichedMetaRecord = {
              key: k,
              id: meta.id || next.id,
              type: meta.type || next.type,
              title: meta.name,
              poster: meta.poster,
              background: meta.background,
              logo: meta.logo,
              imdbId: meta.imdb_id || (next.id.startsWith('tt') ? next.id : undefined),
              releaseInfo: meta.releaseInfo || (meta.year ? String(meta.year) : undefined),
              videos: meta.videos?.map((v) => ({
                id: v.id,
                season: v.season,
                episode: v.episode ?? v.number,
                title: v.title || v.name,
                thumbnail: v.thumbnail,
                released: v.released || v.firstAired,
              })),
              updatedAt: Date.now(),
            };
            setEnrichmentMap((prev) => {
              const updated = { ...prev, [k]: record };
              writeJson(ENRICHMENT_CACHE_KEY, updated);
              return updated;
            });
          }
        } catch {
          // Ignore enrichment failures for single item
        } finally {
          inFlightEnrichRef.current.delete(k);
        }
      }
    };

    const workers = Array.from({ length: Math.min(4, toFetch.length) }, () => void runWorker());
    void workers;

    return () => {
      cancelled = true;
    };
  }, [rawWatchProgress, watchedItems, addonsHydrating, hydratedMetaAddonsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const watchProgress = useMemo<WatchProgressEntry[]>(() => {
    return rawWatchProgress.map((p) => {
      const rec = enrichmentMap[`${p.contentType}:${p.contentId}`];
      const matchedEp =
        rec?.videos?.find((v) => v.id === p.videoId) ||
        (typeof p.season === 'number' && typeof p.episode === 'number'
          ? rec?.videos?.find((v) => v.season === p.season && v.episode === p.episode)
          : undefined) ||
        (typeof p.episode === 'number'
          ? rec?.videos?.find((v) => v.episode === p.episode && (p.season === 1 || v.season == null))
          : undefined);
      return {
        ...p,
        title: p.title || rec?.title,
        poster: p.poster || rec?.poster,
        background: p.background || rec?.background || rec?.poster,
        logo: p.logo || rec?.logo,
        imdbId: p.imdbId || rec?.imdbId,
        episodeTitle: p.episodeTitle || matchedEp?.title,
        episodeThumbnail: p.episodeThumbnail || matchedEp?.thumbnail,
      };
    });
  }, [rawWatchProgress, enrichmentMap]);

  const getEnrichedMeta = useCallback(
    (type: ContentType, id: string) => enrichmentMap[`${type}:${id}`],
    [enrichmentMap],
  );

  const handleAuthenticated = useCallback(
    async (authedUser: NuvioUser) => {
      localStorage.removeItem('nuvio_guest_mode');
      setIsGuest(false);
      setUser(authedUser);

      let loadedProfiles = GUEST_PROFILES.map((p) => ({
        ...p,
        userId: authedUser.id,
        name: authedUser.email.split('@')[0] || 'Main',
      }));

      const [remoteProfilesRes, avatarRes] = await Promise.allSettled([
        pullProfilesFromServer(),
        pullAvatarCatalog(),
      ]);

      if (remoteProfilesRes.status === 'fulfilled' && remoteProfilesRes.value.length > 0) {
        loadedProfiles = remoteProfilesRes.value;
      }
      if (avatarRes.status === 'fulfilled' && avatarRes.value.length > 0) {
        setAvatarCatalog(avatarRes.value);
        writeJson('nuvio_avatar_catalog_v1', avatarRes.value);
      }

      setProfiles(loadedProfiles);
      writeJson('nuvio_profiles_v1', loadedProfiles);

      const sessionUnlockedIdx = Number(sessionStorage.getItem(unlockSessionKey(authedUser.id)) || '0');
      const storedActiveIdx = Number(localStorage.getItem('nuvio_active_profile_idx') || '0');
      const preferredIdx = sessionUnlockedIdx || storedActiveIdx || loadedProfiles[0].profileIndex;
      const targetProfile =
        loadedProfiles.find((p) => p.profileIndex === preferredIdx) || loadedProfiles[0];

      setActiveProfileIndex(targetProfile.profileIndex);
      localStorage.setItem('nuvio_active_profile_idx', String(targetProfile.profileIndex));

      const canAutoUnlock =
        (sessionUnlockedIdx > 0 && sessionUnlockedIdx === targetProfile.profileIndex) ||
        (loadedProfiles.length <= 1 && !targetProfile.pinEnabled);

      if (canAutoUnlock) {
        sessionStorage.setItem(unlockSessionKey(authedUser.id), String(targetProfile.profileIndex));
        setProfileUnlocked(true);
        await loadLocalProfileData(targetProfile.profileIndex, authedUser.id);
        await syncProfileFromServer(authedUser.id, targetProfile.profileIndex, targetProfile);
      } else {
        setProfileUnlocked(false);
      }
    },
    [loadLocalProfileData, syncProfileFromServer],
  );

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const current = await getCurrentUser();
        if (!active) return;
        if (current) {
          await handleAuthenticated(current);
        } else if (localStorage.getItem('nuvio_guest_mode') === '1') {
          setProfiles(GUEST_PROFILES);
          setProfileUnlocked(true);
          await loadLocalProfileData(1, 'guest');
        }
      } finally {
        if (active) setAuthReady(true);
      }
    };
    void init();

    const supabase = getSupabaseClient();
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        setUser(null);
        setProfileUnlocked(false);
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const enterGuestMode = useCallback(() => {
    localStorage.setItem('nuvio_guest_mode', '1');
    setIsGuest(true);
    setUser(null);
    setProfiles(GUEST_PROFILES);
    setActiveProfileIndex(1);
    setProfileUnlocked(true);
    void loadLocalProfileData(1, 'guest');
  }, [loadLocalProfileData]);

  const signOut = useCallback(async () => {
    if (user) {
      sessionStorage.removeItem(unlockSessionKey(user.id));
    }
    await signOutAccount();
    localStorage.removeItem('nuvio_guest_mode');
    setUser(null);
    setIsGuest(false);
    setProfileUnlocked(false);
    setActiveParty(null);
    showToast('Signed out', 'info');
  }, [user, showToast]);

  const selectUnlockedProfile = useCallback(
    async (profileIndex: number) => {
      const targetProfile = profiles.find((p) => p.profileIndex === profileIndex);
      setActiveProfileIndex(profileIndex);
      localStorage.setItem('nuvio_active_profile_idx', String(profileIndex));
      if (user) {
        sessionStorage.setItem(unlockSessionKey(user.id), String(profileIndex));
      }
      setProfileUnlocked(true);
      setShowProfileGate(false);
      setPinPromptProfile(null);
      await loadLocalProfileData(profileIndex, user?.id || 'guest');
      if (user) {
        await syncProfileFromServer(user.id, profileIndex, targetProfile);
      }
    },
    [profiles, user, loadLocalProfileData, syncProfileFromServer],
  );

  const verifyAndSelectProfile = useCallback(
    async (profileIndex: number, pin: string): Promise<PinVerifyResult> => {
      const res = await verifyProfilePin(profileIndex, pin);
      if (res.unlocked) {
        await selectUnlockedProfile(profileIndex);
      }
      return res;
    },
    [selectUnlockedProfile],
  );

  const requestProfileSwitch = useCallback(
    (profile: NuvioProfile) => {
      if (profile.profileIndex === activeProfileIndex && profileUnlocked) {
        setShowProfileGate(false);
        return;
      }
      if (profile.pinEnabled && user) {
        setPinPromptProfile(profile);
        setShowProfileGate(true);
        return;
      }
      void selectUnlockedProfile(profile.profileIndex).then(() => {
        showToast(`Switched to ${profile.name}`, 'info');
      });
    },
    [activeProfileIndex, profileUnlocked, user, selectUnlockedProfile, showToast],
  );

  const refreshProfiles = useCallback(async () => {
    if (!user) return;
    const remote = await pullProfilesFromServer();
    if (remote.length > 0) {
      setProfiles(remote);
      writeJson('nuvio_profiles_v1', remote);
    }
  }, [user]);

  const createLocalOrRemoteProfile = useCallback(
    async (name: string, colorHex: string, avatar?: AvatarCatalogItem | null) => {
      const used = new Set(profiles.map((p) => p.profileIndex));
      let nextIdx = 1;
      while (used.has(nextIdx) && nextIdx <= 6) nextIdx += 1;
      if (nextIdx > 6) throw new Error('Maximum of 6 profiles reached.');
      const next: NuvioProfile = {
        id: `profile-${nextIdx}-${Date.now()}`,
        userId: user?.id || 'guest',
        profileIndex: nextIdx,
        name: name.trim() || `Profile ${nextIdx}`,
        avatarColorHex: avatar?.bgColor || colorHex,
        avatarId: avatar?.id ?? null,
        avatarUrl: avatar?.imageUrl ?? null,
        usesPrimaryAddons: false,
        usesPrimaryPlugins: false,
        pinEnabled: false,
      };
      const updated = [...profiles, next];
      setProfiles(updated);
      writeJson('nuvio_profiles_v1', updated);
      if (user) {
        await pushProfilesToServer(updated);
        await refreshProfiles();
      }
      showToast(`Created profile "${next.name}"`, 'success');
    },
    [profiles, user, refreshProfiles, showToast],
  );

  const deleteLocalOrRemoteProfile = useCallback(
    async (profileIndex: number) => {
      if (profileIndex === 1) {
        throw new Error('Cannot delete the primary profile.');
      }
      if (user) {
        await deleteProfileFromServer(profileIndex);
        await refreshProfiles();
      } else {
        const updated = profiles.filter((p) => p.profileIndex !== profileIndex);
        setProfiles(updated);
        writeJson('nuvio_profiles_v1', updated);
      }
      showToast('Profile deleted', 'info');
    },
    [user, profiles, refreshProfiles, showToast],
  );

  const updateProfilePinSetting = useCallback(
    async (profileIndex: number, pin: string | null, currentPin?: string): Promise<PinVerifyResult> => {
      if (!user) {
        return { unlocked: false, retryAfterSeconds: 0, message: 'Sign in required to manage Profile PINs.' };
      }
      const res = pin
        ? await setProfilePin(profileIndex, pin, currentPin)
        : await clearProfilePin(profileIndex, currentPin);
      if (res.unlocked) {
        await refreshProfiles();
      }
      return res;
    },
    [user, refreshProfiles],
  );

  const syncNow = useCallback(async () => {
    if (!user) {
      showToast('Sign in to sync across devices', 'info');
      return;
    }
    await syncProfileFromServer(user.id, activeProfileIndex, activeProfile);
    showToast('Synced with Nuvio Cloud', 'success');
  }, [user, activeProfileIndex, activeProfile, syncProfileFromServer, showToast]);

  const effectiveAddonPid = activeProfile.usesPrimaryAddons ? 1 : activeProfileIndex;
  const effectivePluginPid = activeProfile.usesPrimaryPlugins ? 1 : activeProfileIndex;

  const persistAddons = useCallback(
    (next: ManagedAddon[]) => {
      writeJson(
        profileKey('addons', effectiveAddonPid),
        next.map((a) => ({ url: a.manifestUrl, enabled: a.enabled, userSetName: a.userSetName })),
      );
      if (user) {
        void pushAddonsToServer(
          effectiveAddonPid,
          next.map((a, idx) => ({
            url: a.manifestUrl,
            name: a.userSetName || a.manifest?.name || '',
            enabled: a.enabled,
            sort_order: idx,
          })),
        ).catch(() => undefined);
      }
    },
    [profileKey, user, effectiveAddonPid],
  );

  const installAddon = useCallback(
    async (rawUrl: string) => {
      const normalized = normalizeManifestUrl(rawUrl);
      if (addons.some((a) => a.manifestUrl === normalized)) {
        throw new Error('This addon is already installed.');
      }
      const manifest = await fetchAddonManifest(normalized, true);
      const next: ManagedAddon[] = [
        ...addons,
        {
          manifestUrl: normalized,
          manifest,
          enabled: true,
          isRefreshing: false,
        },
      ];
      setAddons(next);
      persistAddons(next);
      showToast(`Installed "${manifest.name}"`, 'success');
    },
    [addons, persistAddons, showToast],
  );

  const removeAddon = useCallback(
    (manifestUrl: string) => {
      const next = addons.filter((a) => a.manifestUrl !== manifestUrl);
      setAddons(next);
      persistAddons(next);
      showToast('Addon removed', 'info');
    },
    [addons, persistAddons, showToast],
  );

  const toggleAddon = useCallback(
    (manifestUrl: string, enabled: boolean) => {
      const next = addons.map((a) => (a.manifestUrl === manifestUrl ? { ...a, enabled } : a));
      setAddons(next);
      persistAddons(next);
      if (enabled) {
        const target = next.find((a) => a.manifestUrl === manifestUrl);
        if (target && !target.manifest) {
          void hydrateAddonManifests(next);
        }
      }
    },
    [addons, persistAddons, hydrateAddonManifests],
  );

  const moveAddon = useCallback(
    (index: number, direction: -1 | 1) => {
      const targetIndex = index + direction;
      if (targetIndex < 0 || targetIndex >= addons.length) return;
      const copy = [...addons];
      const [moved] = copy.splice(index, 1);
      copy.splice(targetIndex, 0, moved);
      setAddons(copy);
      persistAddons(copy);
    },
    [addons, persistAddons],
  );

  const refreshAddon = useCallback(
    async (manifestUrl: string) => {
      setAddons((prev) => prev.map((a) => (a.manifestUrl === manifestUrl ? { ...a, isRefreshing: true } : a)));
      try {
        const manifest = await fetchAddonManifest(manifestUrl, true);
        setAddons((prev) =>
          prev.map((a) =>
            a.manifestUrl === manifestUrl ? { ...a, manifest, isRefreshing: false, errorMessage: undefined } : a,
          ),
        );
        showToast(`Refreshed "${manifest.name}"`, 'success');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Refresh failed';
        setAddons((prev) =>
          prev.map((a) => (a.manifestUrl === manifestUrl ? { ...a, isRefreshing: false, errorMessage: msg } : a)),
        );
        showToast(msg, 'error');
      }
    },
    [showToast],
  );

  const persistPlugins = useCallback(
    (next: PluginRepo[]) => {
      writeJson(profileKey('plugins', effectivePluginPid), next);
      if (user) {
        void pushPluginsToServer(
          effectivePluginPid,
          next.map((r, idx) => ({
            url: r.manifestUrl,
            name: r.name,
            enabled: r.enabled,
            sort_order: idx,
          })),
        ).catch(() => undefined);
      }
    },
    [profileKey, effectivePluginPid, user],
  );

  const installPluginRepo = useCallback(
    async (rawUrl: string) => {
      const repo = await fetchPluginRepo(rawUrl);
      if (plugins.some((p) => p.manifestUrl === repo.manifestUrl)) {
        throw new Error('Plugin repository already installed.');
      }
      const next = [...plugins, repo];
      setPlugins(next);
      persistPlugins(next);
      showToast(`Installed plugin repo "${repo.name}" (${repo.scrapers.length} scrapers)`, 'success');
    },
    [plugins, persistPlugins, showToast],
  );

  const removePluginRepo = useCallback(
    (manifestUrl: string) => {
      const next = plugins.filter((p) => p.manifestUrl !== manifestUrl);
      setPlugins(next);
      persistPlugins(next);
      showToast('Plugin repository removed', 'info');
    },
    [plugins, persistPlugins, showToast],
  );

  const togglePluginScraper = useCallback(
    (repoUrl: string, scraperId: string, enabled: boolean) => {
      const next = plugins.map((repo) =>
        repo.manifestUrl !== repoUrl
          ? repo
          : {
              ...repo,
              scrapers: repo.scrapers.map((s) => (s.id === scraperId ? { ...s, enabled } : s)),
            },
      );
      setPlugins(next);
      persistPlugins(next);
    },
    [plugins, persistPlugins],
  );

  const isInLibrary = useCallback(
    (contentId: string, contentType: ContentType) =>
      library.some((item) => item.contentId === contentId && item.contentType === contentType),
    [library],
  );

  const toggleLibrary = useCallback(
    (item: MetaPreview) => {
      const exists = library.some((l) => l.contentId === item.id && l.contentType === item.type);
      if (exists) {
        const next = library.filter((l) => !(l.contentId === item.id && l.contentType === item.type));
        setLibrary(next);
        writeJson(profileKey('library'), next);
        if (user) {
          void deleteLibraryItemsFromServer(activeProfileIndex, [
            { content_id: item.id, content_type: item.type },
          ]).catch(() => undefined);
        }
        showToast(`Removed "${item.name}" from Library`, 'info');
      } else {
        const entry: LibraryItem = {
          contentId: item.id,
          contentType: item.type,
          name: item.name,
          poster: item.poster,
          posterShape: item.posterShape || 'POSTER',
          background: item.background,
          logo: item.logo,
          description: item.description,
          releaseInfo: item.releaseInfo || (item.year ? String(item.year) : undefined),
          imdbRating: item.imdbRating ? Number(item.imdbRating) : undefined,
          genres: item.genres || [],
          addonBaseUrl: item.addonBaseUrl,
          addedAt: Date.now(),
        };
        const next = [entry, ...library];
        setLibrary(next);
        writeJson(profileKey('library'), next);
        if (user) {
          void pushLibraryItemsToServer(activeProfileIndex, [entry]).catch(() => undefined);
        }
        showToast(`Added "${item.name}" to Library`, 'success');
      }
    },
    [library, profileKey, user, activeProfileIndex, showToast],
  );

  const saveProgress = useCallback(
    (entry: WatchProgressEntry) => {
      setRawWatchProgress((prev) => {
        const filtered = prev.filter((p) => p.progressKey !== entry.progressKey);
        const next = [entry, ...filtered].slice(0, 120);
        writeJson(profileKey('progress'), next);
        return next;
      });

      if (user) {
        pendingProgressRef.current.set(entry.progressKey, entry);
        if (progressPushTimerRef.current) window.clearTimeout(progressPushTimerRef.current);
        progressPushTimerRef.current = window.setTimeout(() => {
          const batch = Array.from(pendingProgressRef.current.values());
          pendingProgressRef.current.clear();
          if (batch.length > 0) {
            void pushWatchProgressToServer(activeProfileIndex, batch).catch(() => undefined);
          }
        }, 1200);
      }
    },
    [profileKey, user, activeProfileIndex],
  );

  const removeProgress = useCallback(
    (progressKey: string) => {
      setRawWatchProgress((prev) => {
        const next = prev.filter((p) => p.progressKey !== progressKey);
        writeJson(profileKey('progress'), next);
        return next;
      });
      if (user) {
        void deleteWatchProgressFromServer(activeProfileIndex, [progressKey]).catch(() => undefined);
      }
    },
    [profileKey, user, activeProfileIndex],
  );

  const isWatched = useCallback(
    (id: string, season?: number, episode?: number) =>
      watchedItems.some((w) => {
        if (w.id !== id) return false;
        if (season === undefined) {
          return w.season === undefined || watchedItems.some((ep) => ep.id === id);
        }
        return w.season === season && w.episode === episode;
      }),
    [watchedItems],
  );

  const toggleWatched = useCallback(
    (item: WatchedItem) => {
      const exists = watchedItems.some(
        (w) =>
          w.id === item.id &&
          (item.season === undefined ? w.season === undefined : w.season === item.season && w.episode === item.episode),
      );
      if (exists) {
        const next = watchedItems.filter(
          (w) =>
            !(
              w.id === item.id &&
              (item.season === undefined ? w.season === undefined : w.season === item.season && w.episode === item.episode)
            ),
        );
        setWatchedItems(next);
        writeJson(profileKey('watched'), next);
        if (user) {
          void deleteWatchedItemsFromServer(activeProfileIndex, [item]).catch(() => undefined);
        }
      } else {
        const next = [{ ...item, markedAtEpochMs: Date.now() }, ...watchedItems];
        setWatchedItems(next);
        writeJson(profileKey('watched'), next);
        if (user) {
          void pushWatchedItemsToServer(activeProfileIndex, [item]).catch(() => undefined);
        }
      }
    },
    [watchedItems, profileKey, user, activeProfileIndex],
  );

  const updateAppearance = useCallback(
    (patch: Partial<AppearanceSettings>) => {
      setAppearance((prev) => {
        const next = { ...prev, ...patch };
        writeJson('nuvio_appearance_v1', next);
        if (user) {
          void pushProfileSettingsBlob(activeProfileIndex, {
            version: 4,
            features: {
              theme_settings: {
                selected_theme: encodeSyncString(next.theme),
                custom_theme_colors: encodeSyncString(next.customAccentHex),
                amoled_enabled: encodeSyncBoolean(next.amoled),
                desktop_navigation_layout: encodeSyncString(next.navLayout),
                nav_bar_style: encodeSyncString(next.navBarStyle),
                nav_bar_glow_enabled: encodeSyncBoolean(next.navBarGlow),
              },
            },
          }).catch(() => undefined);
        }
        return next;
      });
    },
    [user, activeProfileIndex],
  );

  const updatePlayerSettings = useCallback((patch: Partial<PlayerSettings>) => {
    setPlayerSettings((prev) => {
      const next = { ...prev, ...patch };
      writeJson('nuvio_player_settings_v1', next);
      return next;
    });
  }, []);

  const updateDebridSettings = useCallback((patch: Partial<DebridSettings>) => {
    setDebridSettings((prev) => {
      const next = { ...prev, ...patch };
      writeJson('nuvio_debrid_settings_v1', next);
      return next;
    });
  }, []);

  const updateIntegrationSettings = useCallback((patch: Partial<IntegrationSettings>) => {
    setIntegrationSettings((prev) => {
      const next = { ...prev, ...patch };
      writeJson('nuvio_integration_settings_v1', next);
      return next;
    });
  }, []);

  const updateCatalogPrefs = useCallback(
    (prefs: HomeCatalogPref[]) => {
      setCatalogPrefs(prefs);
      writeJson(profileKey('catalog_prefs'), prefs);
    },
    [profileKey],
  );

  const addSearchHistory = useCallback(
    (query: string) => {
      const trimmed = query.trim();
      if (!trimmed) return;
      setSearchHistory((prev) => {
        const next = [trimmed, ...prev.filter((q) => q.toLowerCase() !== trimmed.toLowerCase())].slice(0, 12);
        writeJson(profileKey('search_history'), next);
        return next;
      });
    },
    [profileKey],
  );

  const clearSearchHistory = useCallback(() => {
    setSearchHistory([]);
    writeJson(profileKey('search_history'), []);
  }, [profileKey]);

  const needsAuthGate = authReady && !user && !isGuest;
  const needsProfileSelection = Boolean(
    authReady && user && !isGuest && !profileUnlocked && (profiles.length > 1 || activeProfile.pinEnabled),
  );

  const value: NuvioContextValue = {
    authReady,
    user,
    isGuest,
    needsAuthGate,
    needsProfileSelection,
    profileUnlocked,
    profiles,
    avatarCatalog,
    activeProfile,
    showProfileGate,
    setShowProfileGate,
    pinPromptProfile,
    setPinPromptProfile,
    getProfileAvatarUrl,
    addons,
    plugins,
    library,
    watchProgress,
    watchedItems,
    catalogPrefs,
    showCatalogType,
    appearance,
    playerSettings,
    debridSettings,
    integrationSettings,
    searchHistory,
    activeParty,
    setActiveParty,
    syncing,
    lastSyncedAt,
    toasts,
    showToast,
    enterGuestMode,
    handleAuthenticated,
    signOut,
    selectUnlockedProfile,
    verifyAndSelectProfile,
    requestProfileSwitch,
    createLocalOrRemoteProfile,
    deleteLocalOrRemoteProfile,
    updateProfilePinSetting,
    refreshProfiles,
    syncNow,
    installAddon,
    removeAddon,
    toggleAddon,
    moveAddon,
    refreshAddon,
    installPluginRepo,
    removePluginRepo,
    togglePluginScraper,
    toggleLibrary,
    isInLibrary,
    saveProgress,
    removeProgress,
    toggleWatched,
    isWatched,
    getEnrichedMeta,
    updateAppearance,
    updatePlayerSettings,
    updateDebridSettings,
    updateIntegrationSettings,
    updateCatalogPrefs,
    addSearchHistory,
    clearSearchHistory,
  };

  return <NuvioContext.Provider value={value}>{children}</NuvioContext.Provider>;
}

export function useNuvio(): NuvioContextValue {
  const ctx = useContext(NuvioContext);
  if (!ctx) throw new Error('useNuvio must be used inside NuvioProvider');
  return ctx;
}
