import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_ADDON_URLS,
  fetchAddonManifest,
  normalizeManifestUrl,
} from '../lib/addons';
import {
  getCurrentUser,
  signOutAccount,
} from '../lib/auth';
import { fetchPluginRepo } from '../lib/plugins';
import { getSupabaseClient } from '../lib/supabase';
import {
  deleteLibraryItemsFromServer,
  deleteWatchedItemsFromServer,
  deleteWatchProgressFromServer,
  pullAddonsFromServer,
  pullHomeCatalogSettings,
  pullLibraryFromServer,
  pullProfilesFromServer,
  pullProfileSettingsBlob,
  pullWatchedItemsFromServer,
  pullWatchProgressFromServer,
  pushAddonsToServer,
  pushLibraryItemsToServer,
  pushProfilesToServer,
  pushProfileSettingsBlob,
  pushWatchedItemsToServer,
  pushWatchProgressToServer,
} from '../lib/sync';
import { applyThemeToDocument } from '../styles/themes';
import type {
  ActiveParty,
  AppearanceSettings,
  ContentType,
  DebridSettings,
  HomeCatalogPref,
  IntegrationSettings,
  LibraryItem,
  ManagedAddon,
  MetaPreview,
  NuvioProfile,
  NuvioUser,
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

interface NuvioContextValue {
  authReady: boolean;
  user: NuvioUser | null;
  isGuest: boolean;
  needsAuthGate: boolean;
  profiles: NuvioProfile[];
  activeProfile: NuvioProfile;
  showProfileGate: boolean;
  setShowProfileGate: (open: boolean) => void;
  addons: ManagedAddon[];
  plugins: PluginRepo[];
  library: LibraryItem[];
  watchProgress: WatchProgressEntry[];
  watchedItems: WatchedItem[];
  catalogPrefs: HomeCatalogPref[];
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
  switchProfile: (profileIndex: number) => Promise<void>;
  createLocalOrRemoteProfile: (name: string, colorHex: string) => Promise<void>;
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
  const [activeProfileIndex, setActiveProfileIndex] = useState<number>(() =>
    Number(localStorage.getItem('nuvio_active_profile_idx') || '1'),
  );
  const [showProfileGate, setShowProfileGate] = useState(false);

  const profileKey = useCallback(
    (base: string, pid = activeProfileIndex) => `nuvio_${user?.id || 'guest'}_p${pid}_${base}`,
    [user?.id, activeProfileIndex],
  );

  const [addons, setAddons] = useState<ManagedAddon[]>([]);
  const [plugins, setPlugins] = useState<PluginRepo[]>([]);
  const [library, setLibrary] = useState<LibraryItem[]>([]);
  const [watchProgress, setWatchProgress] = useState<WatchProgressEntry[]>([]);
  const [watchedItems, setWatchedItems] = useState<WatchedItem[]>([]);
  const [catalogPrefs, setCatalogPrefs] = useState<HomeCatalogPref[]>([]);
  const [searchHistory, setSearchHistory] = useState<string[]>([]);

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

  // Apply theme CSS variables whenever appearance changes
  useEffect(() => {
    applyThemeToDocument(appearance.theme, appearance.amoled, appearance.customAccentHex);
    writeJson('nuvio_appearance_v1', appearance);
  }, [appearance]);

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
      setWatchProgress(readJson<WatchProgressEntry[]>(k('progress'), []));
      setWatchedItems(readJson<WatchedItem[]>(k('watched'), []));
      setCatalogPrefs(readJson<HomeCatalogPref[]>(k('catalog_prefs'), []));
      setSearchHistory(readJson<string[]>(k('search_history'), []));
      await hydrateAddonManifests(initialAddons);
    },
    [user?.id, hydrateAddonManifests],
  );

  const syncProfileFromServer = useCallback(
    async (uid: string, pid: number) => {
      setSyncing(true);
      try {
        const k = (b: string) => `nuvio_${uid}_p${pid}_${b}`;
        const [remoteAddons, remoteLib, remoteProg, remoteWatched, remoteCatalogs, remoteBlob] =
          await Promise.allSettled([
            pullAddonsFromServer(pid),
            pullLibraryFromServer(pid),
            pullWatchProgressFromServer(pid),
            pullWatchedItemsFromServer(pid),
            pullHomeCatalogSettings(pid),
            pullProfileSettingsBlob(pid),
          ]);

        if (remoteAddons.status === 'fulfilled' && remoteAddons.value.length > 0) {
          const mapped: ManagedAddon[] = remoteAddons.value.map((r) => ({
            manifestUrl: normalizeManifestUrl(r.url),
            userSetName: r.name || undefined,
            enabled: r.enabled !== false,
            isRefreshing: r.enabled !== false,
          }));
          writeJson(
            k('addons'),
            mapped.map((a) => ({ url: a.manifestUrl, enabled: a.enabled, userSetName: a.userSetName })),
          );
          setAddons(mapped);
          void hydrateAddonManifests(mapped);
        }

        if (remoteLib.status === 'fulfilled') {
          writeJson(k('library'), remoteLib.value);
          setLibrary(remoteLib.value);
        }

        if (remoteProg.status === 'fulfilled') {
          writeJson(k('progress'), remoteProg.value);
          setWatchProgress(remoteProg.value);
        }

        if (remoteWatched.status === 'fulfilled') {
          writeJson(k('watched'), remoteWatched.value);
          setWatchedItems(remoteWatched.value);
        }

        if (remoteCatalogs.status === 'fulfilled' && remoteCatalogs.value) {
          writeJson(k('catalog_prefs'), remoteCatalogs.value);
          setCatalogPrefs(remoteCatalogs.value);
        }

        if (remoteBlob.status === 'fulfilled' && remoteBlob.value) {
          const features = (remoteBlob.value as { features?: Record<string, unknown> }).features;
          const themeObj = features?.theme_settings as Record<string, unknown> | undefined;
          if (themeObj && typeof themeObj.selected_theme === 'string') {
            setAppearance((prev) => ({
              ...prev,
              theme: themeObj.selected_theme as AppearanceSettings['theme'],
              amoled: Boolean(themeObj.amoled ?? prev.amoled),
            }));
          }
        }

        setLastSyncedAt(Date.now());
      } finally {
        setSyncing(false);
      }
    },
    [hydrateAddonManifests],
  );

  const handleAuthenticated = useCallback(
    async (authedUser: NuvioUser) => {
      localStorage.removeItem('nuvio_guest_mode');
      setIsGuest(false);
      setUser(authedUser);
      let loadedProfiles = GUEST_PROFILES.map((p) => ({ ...p, userId: authedUser.id, name: authedUser.email.split('@')[0] || 'Main' }));
      try {
        const remoteProfiles = await pullProfilesFromServer();
        if (remoteProfiles.length > 0) {
          loadedProfiles = remoteProfiles;
        }
      } catch {
        // Keep fallback profile
      }
      setProfiles(loadedProfiles);
      writeJson('nuvio_profiles_v1', loadedProfiles);

      const targetIndex = loadedProfiles.some((p) => p.profileIndex === activeProfileIndex)
        ? activeProfileIndex
        : loadedProfiles[0].profileIndex;
      setActiveProfileIndex(targetIndex);
      localStorage.setItem('nuvio_active_profile_idx', String(targetIndex));
      if (loadedProfiles.length > 1) {
        setShowProfileGate(true);
      }

      await loadLocalProfileData(targetIndex, authedUser.id);
      await syncProfileFromServer(authedUser.id, targetIndex);
    },
    [activeProfileIndex, loadLocalProfileData, syncProfileFromServer],
  );

  // Initial auth bootstrap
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
    void loadLocalProfileData(1, 'guest');
  }, [loadLocalProfileData]);

  const signOut = useCallback(async () => {
    await signOutAccount();
    localStorage.removeItem('nuvio_guest_mode');
    setUser(null);
    setIsGuest(false);
    setActiveParty(null);
    showToast('Signed out', 'info');
  }, [showToast]);

  const switchProfile = useCallback(
    async (profileIndex: number) => {
      setActiveProfileIndex(profileIndex);
      localStorage.setItem('nuvio_active_profile_idx', String(profileIndex));
      setShowProfileGate(false);
      await loadLocalProfileData(profileIndex, user?.id || 'guest');
      if (user) {
        await syncProfileFromServer(user.id, profileIndex);
      }
      showToast('Switched profile', 'info');
    },
    [user, loadLocalProfileData, syncProfileFromServer, showToast],
  );

  const createLocalOrRemoteProfile = useCallback(
    async (name: string, colorHex: string) => {
      const used = new Set(profiles.map((p) => p.profileIndex));
      let nextIdx = 1;
      while (used.has(nextIdx) && nextIdx <= 6) nextIdx += 1;
      if (nextIdx > 6) throw new Error('Maximum of 6 profiles reached.');
      const next: NuvioProfile = {
        id: `profile-${nextIdx}-${Date.now()}`,
        userId: user?.id || 'guest',
        profileIndex: nextIdx,
        name: name.trim() || `Profile ${nextIdx}`,
        avatarColorHex: colorHex,
        usesPrimaryAddons: false,
        usesPrimaryPlugins: false,
        pinEnabled: false,
      };
      const updated = [...profiles, next];
      setProfiles(updated);
      writeJson('nuvio_profiles_v1', updated);
      if (user) {
        await pushProfilesToServer(updated);
      }
      showToast(`Created profile "${next.name}"`, 'success');
    },
    [profiles, user, showToast],
  );

  const syncNow = useCallback(async () => {
    if (!user) {
      showToast('Sign in to sync across devices', 'info');
      return;
    }
    await syncProfileFromServer(user.id, activeProfileIndex);
    showToast('Synced with Nuvio Cloud', 'success');
  }, [user, activeProfileIndex, syncProfileFromServer, showToast]);

  const persistAddons = useCallback(
    (next: ManagedAddon[]) => {
      writeJson(
        profileKey('addons'),
        next.map((a) => ({ url: a.manifestUrl, enabled: a.enabled, userSetName: a.userSetName })),
      );
      if (user) {
        void pushAddonsToServer(
          activeProfileIndex,
          next.map((a, idx) => ({
            url: a.manifestUrl,
            name: a.userSetName || a.manifest?.name || '',
            enabled: a.enabled,
            sort_order: idx,
          })),
        ).catch(() => undefined);
      }
    },
    [profileKey, user, activeProfileIndex],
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

  const installPluginRepo = useCallback(
    async (rawUrl: string) => {
      const repo = await fetchPluginRepo(rawUrl);
      if (plugins.some((p) => p.manifestUrl === repo.manifestUrl)) {
        throw new Error('Plugin repository already installed.');
      }
      const next = [...plugins, repo];
      setPlugins(next);
      writeJson(profileKey('plugins'), next);
      showToast(`Installed plugin repo "${repo.name}" (${repo.scrapers.length} scrapers)`, 'success');
    },
    [plugins, profileKey, showToast],
  );

  const removePluginRepo = useCallback(
    (manifestUrl: string) => {
      const next = plugins.filter((p) => p.manifestUrl !== manifestUrl);
      setPlugins(next);
      writeJson(profileKey('plugins'), next);
      showToast('Plugin repository removed', 'info');
    },
    [plugins, profileKey, showToast],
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
      writeJson(profileKey('plugins'), next);
    },
    [plugins, profileKey],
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
      setWatchProgress((prev) => {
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
      setWatchProgress((prev) => {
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
      watchedItems.some(
        (w) => w.id === id && (season === undefined ? w.season === undefined : w.season === season && w.episode === episode),
      ),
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
                selected_theme: next.theme,
                amoled: next.amoled,
                desktop_navigation_layout: next.navLayout,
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

  const activeProfile = useMemo(
    () => profiles.find((p) => p.profileIndex === activeProfileIndex) || profiles[0] || GUEST_PROFILES[0],
    [profiles, activeProfileIndex],
  );

  const needsAuthGate = authReady && !user && !isGuest;

  const value: NuvioContextValue = {
    authReady,
    user,
    isGuest,
    needsAuthGate,
    profiles,
    activeProfile,
    showProfileGate,
    setShowProfileGate,
    addons,
    plugins,
    library,
    watchProgress,
    watchedItems,
    catalogPrefs,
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
    switchProfile,
    createLocalOrRemoteProfile,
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
