export type AppThemeId =
  | 'WHITE'
  | 'ARCTIC_BLUE'
  | 'GOLD'
  | 'JADE'
  | 'ROSE_GOLD'
  | 'GRAPHITE'
  | 'CRIMSON'
  | 'OCEAN'
  | 'VIOLET'
  | 'EMERALD'
  | 'AMBER'
  | 'ROSE'
  | 'CUSTOM';

export type DesktopNavLayout = 'Sidebar' | 'TopBar';
export type NavBarStyle = 'ADAPTIVE' | 'EXPANDED' | 'COMPACT';
export type PosterShape = 'POSTER' | 'LANDSCAPE' | 'SQUARE';
export type ContentType = 'movie' | 'series' | 'channel' | 'tv' | string;

export interface ServerConfiguration {
  backendUrl: string;
  publishableKey: string;
  fallbackBackendUrl?: string;
  isCustom: boolean;
  capabilities: {
    emailPasswordAuth: boolean;
    tvLogin: boolean;
    watchParty: boolean;
  };
}

export interface NuvioUser {
  id: string;
  email: string;
}

export interface NuvioProfile {
  id: string;
  userId: string;
  profileIndex: number;
  name: string;
  avatarColorHex: string;
  avatarId?: string | null;
  avatarUrl?: string | null;
  profileBackgroundId?: string | null;
  profileBackgroundUrl?: string | null;
  usesPrimaryAddons: boolean;
  usesPrimaryPlugins: boolean;
  pinEnabled: boolean;
}

export interface AvatarCatalogItem {
  id: string;
  displayName: string;
  storagePath: string;
  category: string;
  sortOrder: number;
  bgColor?: string | null;
  imageUrl?: string;
  memberOnly?: boolean;
}

export interface PinVerifyResult {
  unlocked: boolean;
  retryAfterSeconds: number;
  message?: string;
}

export interface AddonCatalogDef {
  type: string;
  id: string;
  name?: string;
  extra?: Array<{
    name: string;
    isRequired?: boolean;
    options?: string[];
    optionsLimit?: number;
  }>;
}

export interface AddonManifest {
  id: string;
  name: string;
  version?: string;
  description?: string;
  logo?: string;
  background?: string;
  types?: string[];
  resources?: Array<string | { name: string; types?: string[]; idPrefixes?: string[] }>;
  catalogs?: AddonCatalogDef[];
  idPrefixes?: string[];
  behaviorHints?: {
    configurable?: boolean;
    configurationRequired?: boolean;
    adult?: boolean;
  };
}

export interface ManagedAddon {
  manifestUrl: string;
  userSetName?: string;
  enabled: boolean;
  manifest?: AddonManifest;
  isRefreshing: boolean;
  errorMessage?: string;
}

export interface MetaPreview {
  id: string;
  type: ContentType;
  name: string;
  poster?: string;
  posterShape?: PosterShape;
  background?: string;
  logo?: string;
  description?: string;
  releaseInfo?: string;
  year?: string | number;
  imdbRating?: string | number;
  ageRating?: string;
  certification?: string;
  genres?: string[];
  runtime?: string;
  addonBaseUrl?: string;
}

export interface MetaVideo {
  id: string;
  title?: string;
  name?: string;
  season?: number;
  episode?: number;
  number?: number;
  overview?: string;
  description?: string;
  thumbnail?: string;
  released?: string;
  firstAired?: string;
  rating?: string | number;
  imdbRating?: string | number;
  runtime?: string | number;
}

export interface MetaAppExtrasCast {
  id?: number;
  name: string;
  character?: string;
  photo?: string;
  profile_path?: string;
  profilePath?: string;
}

export interface MetaSeasonInfo {
  season_number?: number;
  season?: number;
  number?: number;
  name?: string;
  poster?: string;
  poster_path?: string;
}

export interface MetaAppExtras {
  cast?: MetaAppExtrasCast[];
  directors?: MetaAppExtrasCast[];
  writers?: MetaAppExtrasCast[];
  certification?: string;
  ageRating?: string;
  seasonPosters?: Array<string | null>;
  seasons?: MetaSeasonInfo[];
  originCountry?: string | string[];
  status?: string;
  trailers?: Array<{ source?: string; ytId?: string; title?: string; name?: string; type?: string }>;
}

export interface MetaDetails extends MetaPreview {
  imdb_id?: string;
  moviedb_id?: number;
  cast?: string[];
  director?: string[];
  writer?: string[];
  country?: string;
  originCountry?: string | string[];
  awards?: string;
  status?: string;
  trailers?: Array<{ source: string; type?: string; title?: string; name?: string }>;
  trailerStreams?: Array<{ title?: string; ytId?: string; type?: string }>;
  links?: Array<{ name: string; category: string; url: string }>;
  videos?: MetaVideo[];
  seasons?: MetaSeasonInfo[];
  seasonPosters?: Record<number, string> | Array<string | null>;
  app_extras?: MetaAppExtras;
  castDetails?: Array<{
    id?: number;
    name: string;
    character?: string;
    profilePath?: string;
    photo?: string;
  }>;
}

export interface StreamBehaviorHints {
  bingeGroup?: string;
  filename?: string;
  videoSize?: number;
  notWebReady?: boolean;
  proxyHeaders?: {
    request?: Record<string, string>;
    response?: Record<string, string>;
  };
}

export interface RawStream {
  name?: string;
  title?: string;
  description?: string;
  url?: string;
  ytId?: string;
  infoHash?: string;
  fileIdx?: number;
  externalUrl?: string;
  sources?: string[];
  subtitles?: SubtitleTrack[];
  behaviorHints?: StreamBehaviorHints;
}

export interface StreamBadges {
  resolution?: string;
  hdr?: string;
  audio?: string;
  source?: string;
  format?: 'MP4' | 'HLS' | 'MKV' | 'WEBM';
  videoCodec?: 'AVC' | 'HEVC' | 'AV1';
  sizeText?: string;
  sizeBytes?: number;
  seeders?: number;
  languages?: string[];
  isDualAudio?: boolean;
  isDubbed?: boolean;
  isSubbed?: boolean;
  browserAudioRisk?: boolean;
  isCached: boolean;
  isTorrent: boolean;
  isHls: boolean;
  isDirect: boolean;
}

export interface NormalizedStream {
  id: string;
  addonName: string;
  addonLogo?: string;
  name: string;
  description: string;
  url?: string;
  ytId?: string;
  infoHash?: string;
  fileIdx?: number;
  externalUrl?: string;
  headers?: Record<string, string>;
  subtitles?: SubtitleTrack[];
  badges: StreamBadges;
  qualityScore: number;
  raw: RawStream;
}

export interface SubtitleTrack {
  id: string;
  url: string;
  lang: string;
  label?: string;
  addonName?: string;
  isEmbedded?: boolean;
  trackIndex?: number;
}

export interface WatchProgressEntry {
  progressKey: string;
  contentId: string;
  contentType: ContentType;
  videoId: string;
  season?: number;
  episode?: number;
  positionMs: number;
  durationMs: number;
  lastUpdatedEpochMs: number;
  title?: string;
  poster?: string;
  background?: string;
  logo?: string;
  episodeTitle?: string;
  episodeThumbnail?: string;
  imdbId?: string;
}

export interface EnrichedMetaRecord {
  key: string;
  id: string;
  type: ContentType;
  title: string;
  poster?: string;
  background?: string;
  logo?: string;
  imdbId?: string;
  releaseInfo?: string;
  videos?: Array<{
    id: string;
    season?: number;
    episode?: number;
    title?: string;
    thumbnail?: string;
    released?: string;
  }>;
  updatedAt: number;
}

export interface WatchedItem {
  id: string;
  type: ContentType;
  name: string;
  season?: number;
  episode?: number;
  markedAtEpochMs: number;
}

export interface LibraryItem {
  contentId: string;
  contentType: ContentType;
  name: string;
  poster?: string;
  posterShape?: PosterShape;
  background?: string;
  logo?: string;
  description?: string;
  releaseInfo?: string;
  imdbRating?: number;
  genres?: string[];
  addonBaseUrl?: string;
  addedAt: number;
}

export interface PluginScraper {
  id: string;
  name: string;
  filename: string;
  supportedTypes: string[];
  enabled: boolean;
  version?: string;
  description?: string;
  logo?: string;
}

export interface PluginRepo {
  manifestUrl: string;
  name: string;
  description?: string;
  version?: string;
  scrapers: PluginScraper[];
  enabled: boolean;
  lastUpdated?: number;
  errorMessage?: string;
}

export interface HomeCatalogPref {
  key: string;
  addonId?: string;
  addonUrl: string;
  catalogId: string;
  type: string;
  title: string;
  customTitle?: string;
  visible: boolean;
  order?: number;
  isCollection?: boolean;
  collectionId?: string;
}

export interface HomeCatalogSyncResult {
  showCatalogType: boolean;
  hideUnreleasedContent: boolean;
  items: HomeCatalogPref[];
}

export interface DebridSettings {
  realDebridKey: string;
  allDebridKey: string;
  torBoxKey: string;
  premiumizeKey: string;
  preferredService: 'auto' | 'realdebrid' | 'alldebrid' | 'torbox' | 'premiumize';
}

export interface PlayerSettings {
  defaultSpeed: number;
  autoPlayNext: boolean;
  skipIntroAuto: boolean;
  defaultVolume: number;
  subtitleFontSize: number;
  subtitleColor: string;
  subtitleBgOpacity: number;
  subtitleBottomPercent: number;
  preferredSubtitleLang: string;
  externalPlayerScheme: 'none' | 'vlc' | 'iina' | 'mpv' | 'infuse';
}

export interface AppearanceSettings {
  theme: AppThemeId;
  customAccentHex: string;
  amoled: boolean;
  navLayout: DesktopNavLayout;
  navBarStyle: NavBarStyle;
  navBarGlow: boolean;
  heroEnabled: boolean;
}

export interface IntegrationSettings {
  tmdbApiKey: string;
  tmdbLanguage: string;
  traktClientId: string;
  traktAccessToken: string;
  traktUsername: string;
}

export interface PartyMember {
  id: string;
  name: string;
  avatar_url?: string | null;
  avatar_color?: string | null;
  is_host?: boolean;
}

export interface PartyPlayback {
  paused: boolean;
  position_ms: number;
  rate: number;
  at: number;
  seq: number;
  media_key?: string;
  member_id?: string;
}

export interface PartyMedia {
  key: string;
  content_id: string;
  content_type: string;
  title: string;
  poster?: string;
  season?: number;
  episode?: number;
  stream_url?: string;
}

export interface ActiveParty {
  id: string;
  code: string;
  host_member_id: string;
  member_id: string;
  host_only: boolean;
  members: PartyMember[];
  media?: PartyMedia;
  playback?: PartyPlayback;
}

export interface PartyChatMessage {
  id: string;
  member_id: string;
  member_name: string;
  body: string;
  created_at: string;
}
