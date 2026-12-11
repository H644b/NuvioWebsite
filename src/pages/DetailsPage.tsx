import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  MoreVertical,
  Play,
  Plus,
  Star,
  Tv,
  Users,
  X,
} from 'lucide-react';
import { HorizontalShelf } from '../components/home/HorizontalShelf';
import { PosterCard } from '../components/home/PosterCard';
import { StreamPickerModal, type StreamPickerTarget } from '../components/streams/StreamPickerModal';
import { useNuvio } from '../context/NuvioContext';
import { fetchMetaFromAddons } from '../lib/addons';
import { createWatchParty } from '../lib/party';
import {
  fetchSeriesEpisodeRatings,
  fetchTmdbRecommendations,
  fetchTmdbRichDetails,
  type EpisodeRatingPoint,
  type TmdbRichDetails,
} from '../lib/tmdb';
import type { MetaDetails, MetaPreview, MetaVideo } from '../types/nuvio';
import './DetailsPage.css';

function ratingHeatmapColor(rating: number): string {
  if (rating >= 9.0) return '#1B8A4E';
  if (rating >= 8.0) return '#38A169';
  if (rating >= 7.0) return '#C69214';
  if (rating >= 6.0) return '#D97706';
  return '#C53030';
}

function formatRuntimeDisplay(raw?: string | number): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const mins = Math.round(raw);
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
  }
  const str = String(raw).trim();
  if (!str) return undefined;
  const minOnly = str.match(/^(\d+)\s*(?:min|mins|m)?$/i);
  if (minOnly) {
    const mins = Number(minOnly[1]);
    if (Number.isFinite(mins) && mins > 0) {
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      return h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
    }
  }
  return str;
}

function formatAirDate(raw?: string): string | undefined {
  if (!raw) return undefined;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return undefined;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

function formatImdbScore(raw?: string | number | null): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  return Number.isInteger(num) ? String(num) : num.toFixed(1);
}

function extractFirstYear(releaseInfo?: string, year?: string | number): string | undefined {
  const src = String(year || releaseInfo || '').trim();
  const m = src.match(/\b(19\d{2}|20\d{2})\b/);
  return m ? m[1] : src || undefined;
}

function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function DetailsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { type, id } = useParams<{ type: string; id: string }>();
  const {
    addons,
    activeProfile,
    integrationSettings,
    isInLibrary,
    isWatched,
    setActiveParty,
    showToast,
    toggleLibrary,
    toggleWatched,
    user,
    watchProgress,
  } = useNuvio();

  const decodedType = decodeURIComponent(type || 'movie');
  const decodedId = decodeURIComponent(id || '');
  const previewFromState = (location.state as { preview?: MetaPreview } | null)?.preview;

  const [meta, setMeta] = useState<MetaDetails | null>(
    previewFromState ? { ...previewFromState } : null,
  );
  const [tmdbRich, setTmdbRich] = useState<TmdbRichDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [seasonMode, setSeasonMode] = useState<'posters' | 'text'>('posters');
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [moreExpanded, setMoreExpanded] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);
  const [trailerTypeFilter, setTrailerTypeFilter] = useState<string>('Trailer');
  const [episodeRatings, setEpisodeRatings] = useState<EpisodeRatingPoint[]>([]);
  const [recommendations, setRecommendations] = useState<MetaPreview[]>([]);
  const [trailerYtId, setTrailerYtId] = useState<string | null>(null);
  const [streamTarget, setStreamTarget] = useState<StreamPickerTarget | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [scrollDimOpacity, setScrollDimOpacity] = useState(0);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    const onScroll = () => {
      const ratio = Math.min(1, Math.max(0, window.scrollY / 420));
      setScrollDimOpacity(ratio);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLogoFailed(false);
    setMoreExpanded(false);
    setDescExpanded(false);
    setShowHeatmap(false);
    setTmdbRich(null);
    setEpisodeRatings([]);
    setRecommendations([]);

    fetchMetaFromAddons(addons, decodedType, decodedId)
      .then((res) => {
        if (cancelled) return;
        if (res) {
          setMeta(res);
          const foundSeasons = Array.from(
            new Set((res.videos || []).map((v) => v.season).filter((s): s is number => typeof s === 'number')),
          ).sort((a, b) => a - b);
          const firstNonSpecial = foundSeasons.find((s) => s > 0) ?? foundSeasons[0] ?? 1;
          setSelectedSeason(firstNonSpecial);

          const isSeriesLike = res.type === 'series' || res.type === 'anime' || foundSeasons.length > 0;
          if (isSeriesLike && (res.moviedb_id || res.imdb_id || res.id.startsWith('tt'))) {
            void fetchSeriesEpisodeRatings(res.moviedb_id, res.imdb_id || res.id).then((pts) => {
              if (!cancelled) setEpisodeRatings(pts);
            });
          }

          void fetchTmdbRichDetails(
            res.type,
            res.imdb_id || res.id,
            res.moviedb_id,
            integrationSettings.tmdbApiKey,
          ).then((rich) => {
            if (cancelled) return;
            if (rich) {
              setTmdbRich(rich);
              if (rich.recommendations.length > 0) {
                setRecommendations(rich.recommendations);
              }
            } else {
              void fetchTmdbRecommendations(
                res.type,
                res.imdb_id || res.id,
                res.moviedb_id,
                integrationSettings.tmdbApiKey,
              ).then((recs) => {
                if (!cancelled && recs.length > 0) setRecommendations(recs);
              });
            }
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [addons, decodedType, decodedId, integrationSettings.tmdbApiKey]);

  const seasons = useMemo(() => {
    const set = new Set<number>();
    for (const v of meta?.videos || []) {
      if (typeof v.season === 'number') set.add(v.season);
    }
    const list = Array.from(set).sort((a, b) => {
      // Put regular seasons 1..N first, Specials (0) at the end just like Desktop
      if (a === 0 && b !== 0) return 1;
      if (b === 0 && a !== 0) return -1;
      return a - b;
    });
    return list;
  }, [meta?.videos]);

  const isSeriesLike = decodedType === 'series' || decodedType === 'anime' || seasons.length > 0;

  const episodesForSeason = useMemo(() => {
    return (meta?.videos || [])
      .filter((v) => v.season === selectedSeason)
      .sort((a, b) => (a.episode ?? a.number ?? 0) - (b.episode ?? b.number ?? 0));
  }, [meta?.videos, selectedSeason]);

  const ratingsMap = useMemo(() => {
    const map = new Map<string, EpisodeRatingPoint>();
    for (const p of episodeRatings) {
      map.set(`${p.season}:${p.episode}`, p);
    }
    return map;
  }, [episodeRatings]);

  const seasonPosterMap = useMemo(() => {
    const map = new Map<number, string>();
    // 1. TMDB rich details season posters
    if (tmdbRich?.seasonPosters) {
      for (const [k, url] of Object.entries(tmdbRich.seasonPosters)) {
        if (url) map.set(Number(k), url);
      }
    }
    // 2. Meta seasons / app_extras.seasons
    const seasonObjs = [...(meta?.seasons || []), ...(meta?.app_extras?.seasons || [])];
    for (const s of seasonObjs) {
      const num = s.season_number ?? s.season ?? s.number;
      const poster =
        s.poster ||
        (s.poster_path
          ? s.poster_path.startsWith('http')
            ? s.poster_path
            : `https://image.tmdb.org/t/p/w342${s.poster_path}`
          : undefined);
      if (typeof num === 'number' && poster && !map.has(num)) {
        map.set(num, poster);
      }
    }
    // 3. AIOMetadata app_extras.seasonPosters array or map
    const rawSeasonPosters = meta?.app_extras?.seasonPosters || meta?.seasonPosters;
    if (Array.isArray(rawSeasonPosters)) {
      const hasSpecials = seasons.includes(0);
      rawSeasonPosters.forEach((url, idx) => {
        if (!url) return;
        // AIOMetadata commonly aligns array index with season 0..N (if specials included) or 1..N
        const seasonNum = hasSpecials ? idx : idx + 1;
        if (!map.has(seasonNum)) map.set(seasonNum, url);
      });
    } else if (rawSeasonPosters && typeof rawSeasonPosters === 'object') {
      for (const [k, url] of Object.entries(rawSeasonPosters)) {
        if (typeof url === 'string' && url && !map.has(Number(k))) {
          map.set(Number(k), url);
        }
      }
    }
    return map;
  }, [meta, seasons, tmdbRich]);

  const castList = useMemo(() => {
    const result: Array<{ id?: number; name: string; character?: string; photo?: string }> = [];
    const seen = new Set<string>();

    const addPerson = (p: { id?: number; name?: string; character?: string; photo?: string }) => {
      const name = p.name?.trim();
      if (!name) return;
      const key = name.toLowerCase();
      if (seen.has(key)) {
        // Enrich existing entry if missing photo or character or id
        const existing = result.find((r) => r.name.toLowerCase() === key);
        if (existing) {
          if (!existing.photo && p.photo) existing.photo = p.photo;
          if (!existing.character && p.character) existing.character = p.character;
          if (!existing.id && p.id) existing.id = p.id;
        }
        return;
      }
      seen.add(key);
      result.push({ id: p.id, name, character: p.character, photo: p.photo });
    };

    // 1. AIOMetadata app_extras.cast (already has full photo + character!)
    for (const c of meta?.app_extras?.cast || []) {
      const rawPhoto = c.photo || c.profilePath || c.profile_path;
      const photo = rawPhoto
        ? rawPhoto.startsWith('http')
          ? rawPhoto
          : `https://image.tmdb.org/t/p/w300${rawPhoto}`
        : undefined;
      addPerson({ id: c.id, name: c.name, character: c.character, photo });
    }

    // 2. castDetails
    for (const c of meta?.castDetails || []) {
      const rawPhoto = c.photo || c.profilePath;
      const photo = rawPhoto
        ? rawPhoto.startsWith('http')
          ? rawPhoto
          : `https://image.tmdb.org/t/p/w300${rawPhoto}`
        : undefined;
      addPerson({ id: c.id, name: c.name, character: c.character, photo });
    }

    // 3. TMDB rich details credits
    for (const c of tmdbRich?.cast || []) {
      addPerson(c);
    }

    // 4. Plain string cast fallback (Cinemeta)
    for (const name of meta?.cast || []) {
      if (typeof name === 'string') addPerson({ name });
    }

    return result.slice(0, 24);
  }, [meta, tmdbRich]);

  const trailerItems = useMemo(() => {
    const items: Array<{ ytId: string; title: string; type: string }> = [];
    const seen = new Set<string>();
    const push = (ytId?: string, title?: string, type?: string) => {
      const cleanId = ytId?.trim();
      if (!cleanId || seen.has(cleanId)) return;
      seen.add(cleanId);
      items.push({
        ytId: cleanId,
        title: title?.trim() || 'Official Trailer',
        type: type?.trim() || 'Trailer',
      });
    };

    for (const t of tmdbRich?.trailers || []) push(t.ytId, t.title, t.type);
    for (const t of meta?.trailerStreams || []) push(t.ytId, t.title, t.type || 'Trailer');
    for (const t of meta?.app_extras?.trailers || []) push(t.ytId || t.source, t.title || t.name, t.type || 'Trailer');
    for (const t of meta?.trailers || []) push(t.source, t.title || t.name || 'Official Trailer', t.type || 'Trailer');
    return items;
  }, [meta, tmdbRich]);

  const trailerTypes = useMemo(() => {
    const types = Array.from(new Set(trailerItems.map((t) => t.type)));
    if (types.length <= 1) return types;
    return ['All', ...types];
  }, [trailerItems]);

  const filteredTrailers = useMemo(() => {
    if (trailerTypes.length <= 1 || trailerTypeFilter === 'All') return trailerItems;
    const matched = trailerItems.filter((t) => t.type === trailerTypeFilter);
    return matched.length > 0 ? matched : trailerItems;
  }, [trailerItems, trailerTypeFilter, trailerTypes.length]);

  const activeProgress = useMemo(() => {
    return watchProgress
      .filter((p) => p.contentId === decodedId)
      .sort((a, b) => b.lastUpdatedEpochMs - a.lastUpdatedEpochMs)[0];
  }, [watchProgress, decodedId]);

  const inLib = isInLibrary(decodedId, decodedType);
  const titleWatched = isWatched(decodedId);

  const openPlay = (episode?: MetaVideo) => {
    if (!meta) return;
    if (isSeriesLike) {
      const targetEp =
        episode ||
        (activeProgress ? meta.videos?.find((v) => v.id === activeProgress.videoId) : undefined) ||
        episodesForSeason[0] ||
        meta.videos?.[0];

      if (targetEp) {
        const s = targetEp.season ?? 1;
        const e = targetEp.episode ?? targetEp.number ?? 1;
        const epTitle = targetEp.title || targetEp.name || '';
        setStreamTarget({
          contentId: decodedId,
          contentType: decodedType,
          videoId: targetEp.id,
          title: meta.name,
          subtitle: `S${s} E${e}${epTitle ? ` - ${epTitle}` : ''}`,
          poster: meta.poster,
          background: meta.background,
          logo: meta.logo,
          tmdbId: meta.moviedb_id || tmdbRich?.tmdbId,
          season: s,
          episode: e,
        });
        return;
      }
    }

    setStreamTarget({
      contentId: decodedId,
      contentType: decodedType,
      videoId: decodedId,
      title: meta.name,
      poster: meta.poster,
      background: meta.background,
      logo: meta.logo,
      tmdbId: meta.moviedb_id || tmdbRich?.tmdbId,
    });
  };

  const handleStartWatchParty = async () => {
    if (!user) {
      showToast('Sign in to host a Watch Party', 'info');
      return;
    }
    if (!meta) return;
    try {
      const party = await createWatchParty(activeProfile.name, activeProfile.profileIndex, {
        key: `${decodedType}:${decodedId}`,
        content_id: decodedId,
        content_type: decodedType,
        title: meta.name,
        poster: meta.poster,
      });
      setActiveParty(party);
      showToast(`Watch Party created! Code: ${party.code}`, 'success');
      openPlay();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create Watch Party', 'error');
    }
  };

  if (loading && !meta) {
    return (
      <div className="detail-page">
        <div className="detail-content">
          <div className="nuvio-skeleton" style={{ height: 110, width: 320, borderRadius: 16, marginBottom: 20 }} />
          <div className="nuvio-skeleton" style={{ height: 24, width: 340, marginBottom: 14 }} />
          <div className="nuvio-skeleton" style={{ height: 84, width: 620, maxWidth: '100%', marginBottom: 24 }} />
          <div className="nuvio-skeleton" style={{ height: 54, width: 458, maxWidth: '100%', borderRadius: 999 }} />
        </div>
      </div>
    );
  }

  if (!meta) {
    return (
      <div className="detail-page">
        <button type="button" aria-label="Back" className="detail-float-btn left" onClick={() => navigate(-1)}>
          <ArrowLeft size={20} />
        </button>
        <div className="detail-content" style={{ color: 'var(--text-muted)' }}>
          Could not load metadata for {decodedId}.
        </div>
      </div>
    );
  }

  const displayYear = extractFirstYear(meta.releaseInfo, meta.year);
  const regularSeasonCount = tmdbRich?.numberOfSeasons || seasons.filter((s) => s > 0).length;
  const displayRuntime = formatRuntimeDisplay(meta.runtime || tmdbRich?.runtime);
  const displayCert =
    meta.certification ||
    meta.ageRating ||
    meta.app_extras?.certification ||
    meta.app_extras?.ageRating ||
    tmdbRich?.certification;
  const displayImdb = formatImdbScore(meta.imdbRating);
  const displayStatus = meta.status || meta.app_extras?.status || tmdbRich?.status;
  const displayCountry = (() => {
    const raw = meta.country || meta.originCountry || meta.app_extras?.originCountry || tmdbRich?.originCountry;
    if (Array.isArray(raw)) return raw.filter(Boolean).join(', ');
    return raw || undefined;
  })();

  const playButtonLabel = isSeriesLike
    ? activeProgress && typeof activeProgress.season === 'number' && typeof activeProgress.episode === 'number'
      ? `Resume S${activeProgress.season} E${activeProgress.episode}`
      : episodesForSeason[0]
        ? `Play S${episodesForSeason[0].season ?? selectedSeason} E${episodesForSeason[0].episode ?? episodesForSeason[0].number ?? 1}`
        : 'Play'
    : activeProgress
      ? 'Resume'
      : 'Play';

  const detailsRows: Array<{ label: string; value: string }> = [];
  if (isSeriesLike && displayStatus) detailsRows.push({ label: 'Status', value: displayStatus });
  if (meta.releaseInfo || displayYear) {
    detailsRows.push({ label: 'Release Info', value: String(meta.releaseInfo || displayYear) });
  }
  if (displayRuntime) detailsRows.push({ label: 'Runtime', value: displayRuntime });
  if (displayCert) detailsRows.push({ label: 'Certification', value: displayCert });
  if (displayCountry) detailsRows.push({ label: 'Origin Country', value: displayCountry });
  if (meta.director && meta.director.length > 0) {
    detailsRows.push({ label: 'Director', value: meta.director.join(', ') });
  }
  if (meta.writer && meta.writer.length > 0) {
    detailsRows.push({ label: 'Writer', value: meta.writer.slice(0, 4).join(', ') });
  }

  const descriptionIsLong = (meta.description?.length || 0) > 235;

  return (
    <div className="detail-page">
      {/* Persistent full-bleed backdrop matching Nuvio Desktop */}
      <div className="detail-backdrop">
        {(meta.background || meta.poster) && (
          <img src={meta.background || meta.poster} alt="" className="detail-backdrop-img" />
        )}
        <div className="detail-backdrop-scrim-left" />
        <div className="detail-backdrop-scroll-dim" style={{ opacity: scrollDimOpacity }} />
      </div>

      {/* Fixed Floating Back & Fullscreen Controls */}
      <button
        type="button"
        aria-label="Back"
        className="detail-float-btn left"
        onClick={() => navigate(-1)}
      >
        <ArrowLeft size={20} />
      </button>

      <button
        type="button"
        aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
        className="detail-float-btn right"
        onClick={() => void toggleFullscreen()}
      >
        {isFullscreen ? <Minimize2 size={19} /> : <Maximize2 size={19} />}
      </button>

      <div className="detail-content">
        {/* Hero Column */}
        <section className="detail-hero">
          {meta.logo && !logoFailed ? (
            <img
              src={meta.logo}
              alt={meta.name}
              className="detail-logo"
              onError={() => setLogoFailed(true)}
            />
          ) : (
            <h1 className="detail-title-fallback">{meta.name}</h1>
          )}

          {/* Metadata Row: 2014  14 Seasons  45m  [TV-14]  [IMDb] 7 */}
          <div className="detail-meta-row">
            {displayYear && <span>{displayYear}</span>}
            {isSeriesLike && regularSeasonCount > 0 && (
              <span>
                {regularSeasonCount} {regularSeasonCount === 1 ? 'Season' : 'Seasons'}
              </span>
            )}
            {displayRuntime && <span>{displayRuntime}</span>}
            {displayCert && <span className="detail-cert-badge">{displayCert}</span>}
            {displayImdb && (
              <span className="detail-imdb">
                <span className="detail-imdb-tag">IMDb</span>
                <span>{displayImdb}</span>
              </span>
            )}
          </div>

          {meta.genres && meta.genres.length > 0 && (
            <div className="detail-genres">{meta.genres.slice(0, 5).join(' • ')}</div>
          )}

          {meta.description && (
            <div className="detail-description-wrap">
              <p className={`detail-description ${!descExpanded && descriptionIsLong ? 'clamped' : ''}`}>
                {meta.description}
              </p>
              {descriptionIsLong && (
                <button
                  type="button"
                  className="detail-show-more"
                  onClick={() => setDescExpanded((v) => !v)}
                >
                  {descExpanded ? (
                    <>
                      Show Less <ChevronUp size={14} />
                    </>
                  ) : (
                    <>
                      Show More <ChevronDown size={14} />
                    </>
                  )}
                </button>
              )}
            </div>
          )}

          {/* Action Row: Wide White Play Pill + inline-expanding More Actions */}
          <div className="detail-action-row">
            <button
              type="button"
              className={`detail-play-pill ${moreExpanded ? 'compact' : ''}`}
              onClick={() => openPlay()}
            >
              <Play size={18} fill="currentColor" />
              <span>{playButtonLabel}</span>
            </button>

            {moreExpanded && (
              <>
                <button
                  type="button"
                  className={`detail-circle-action ${titleWatched ? 'active-success' : ''}`}
                  title={titleWatched ? 'Mark as Unwatched' : 'Mark as Watched'}
                  aria-label={titleWatched ? 'Mark as Unwatched' : 'Mark as Watched'}
                  onClick={() =>
                    toggleWatched({
                      id: decodedId,
                      type: decodedType,
                      name: meta.name,
                      markedAtEpochMs: Date.now(),
                    })
                  }
                >
                  <CheckCircle2 size={21} />
                </button>

                <button
                  type="button"
                  className={`detail-circle-action ${inLib ? 'active-accent' : ''}`}
                  title={inLib ? 'Remove from Library' : 'Add to Library'}
                  aria-label={inLib ? 'Remove from Library' : 'Add to Library'}
                  onClick={() => toggleLibrary(meta)}
                >
                  {inLib ? <Check size={21} /> : <Plus size={22} />}
                </button>

                <button
                  type="button"
                  className="detail-circle-action"
                  title="Host Watch Party"
                  aria-label="Host Watch Party"
                  onClick={() => void handleStartWatchParty()}
                >
                  <Users size={20} />
                </button>
              </>
            )}

            <button
              type="button"
              className={`detail-circle-action ${moreExpanded ? 'more-open' : ''}`}
              title="More actions"
              aria-label="More actions"
              aria-expanded={moreExpanded}
              onClick={() => setMoreExpanded((v) => !v)}
            >
              {moreExpanded ? <MoreVertical size={20} /> : <MoreHorizontal size={22} />}
            </button>
          </div>
        </section>

        {/* Seasons & Episodes Section (Series & Anime) */}
        {isSeriesLike && seasons.length > 0 && (
          <section className="detail-section">
            <div className="detail-section-header">
              <h2 className="detail-section-title">Seasons</h2>
              <button
                type="button"
                className="detail-mode-pill"
                onClick={() => {
                  setShowHeatmap(false);
                  setSeasonMode((m) => (m === 'posters' ? 'text' : 'posters'));
                }}
              >
                {seasonMode === 'posters' ? 'Posters' : 'Text'}
              </button>
              {episodeRatings.length > 0 && (
                <button
                  type="button"
                  className={`detail-mode-pill ${showHeatmap ? 'active' : ''}`}
                  onClick={() => setShowHeatmap((v) => !v)}
                >
                  <Star size={13} /> Ratings
                </button>
              )}
            </div>

            {showHeatmap ? (
              <div className="nuvio-card" style={{ padding: 20, overflowX: 'auto', marginBottom: 18 }}>
                <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14 }}>
                  IMDb Episode Ratings Matrix
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {seasons
                    .filter((s) => s > 0)
                    .map((s) => {
                      const eps = (meta.videos || [])
                        .filter((v) => v.season === s)
                        .sort((a, b) => (a.episode ?? a.number ?? 0) - (b.episode ?? b.number ?? 0));
                      return (
                        <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <div style={{ width: 54, fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)' }}>
                            S{s}
                          </div>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            {eps.map((ep) => {
                              const epNum = ep.episode ?? ep.number ?? 1;
                              const pt = ratingsMap.get(`${s}:${epNum}`);
                              const score = pt?.rating ?? (ep.rating ? Number(ep.rating) : null);
                              return (
                                <button
                                  key={ep.id}
                                  type="button"
                                  title={`S${s} E${epNum}: ${ep.title || ep.name || ''}`}
                                  onClick={() => openPlay(ep)}
                                  style={{
                                    width: 44,
                                    height: 36,
                                    borderRadius: 8,
                                    background: score ? ratingHeatmapColor(score) : 'rgba(255,255,255,0.08)',
                                    color: '#fff',
                                    fontSize: 12,
                                    fontWeight: 700,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                  }}
                                >
                                  {score ? score.toFixed(1) : '—'}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            ) : (
              <>
                {seasonMode === 'posters' ? (
                  <div style={{ marginBottom: 18 }}>
                    <HorizontalShelf gap={16} padding="4px 0 6px" label="Seasons">
                      {seasons.map((s) => {
                        const seasonPoster = seasonPosterMap.get(s);
                        const imgSrc = seasonPoster || meta.poster || meta.background;
                        const label = s === 0 ? 'Specials' : `Season ${s}`;
                        return (
                          <button
                            key={s}
                            type="button"
                            className={`detail-season-poster-card ${selectedSeason === s ? 'active' : ''}`}
                            onClick={() => setSelectedSeason(s)}
                          >
                            <div className="detail-season-poster-frame">
                              {imgSrc ? (
                                <img src={imgSrc} alt={label} className="detail-season-poster-img" loading="lazy" />
                              ) : (
                                <div
                                  style={{
                                    width: '100%',
                                    height: '100%',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: 'rgba(255,255,255,0.35)',
                                  }}
                                >
                                  <Tv size={30} />
                                </div>
                              )}
                              {!seasonPoster && (
                                <div className="detail-season-poster-fallback-tag">{label}</div>
                              )}
                            </div>
                            <span className="detail-season-poster-label">{label}</span>
                          </button>
                        );
                      })}
                    </HorizontalShelf>
                  </div>
                ) : (
                  <div className="detail-season-text-row no-scrollbar">
                    {seasons.map((s) => (
                      <button
                        key={s}
                        type="button"
                        className={`detail-season-text-btn ${selectedSeason === s ? 'active' : ''}`}
                        onClick={() => setSelectedSeason(s)}
                      >
                        {s === 0 ? 'Specials' : `Season ${s}`}
                      </button>
                    ))}
                  </div>
                )}

                {/* Horizontal Full-Bleed Overlay Episode Cards */}
                <HorizontalShelf gap={16} padding="4px 0 8px" label="Episodes">
                  {episodesForSeason.map((ep) => {
                    const epNum = ep.episode ?? ep.number ?? 1;
                    const epWatched = isWatched(decodedId, selectedSeason, epNum);
                    const ratingPt = ratingsMap.get(`${selectedSeason}:${epNum}`);
                    const epScore = formatImdbScore(ratingPt?.rating ?? ep.imdbRating ?? ep.rating);
                    const epRuntime = formatRuntimeDisplay(ep.runtime || meta.runtime || tmdbRich?.runtime);
                    const epDate = formatAirDate(ep.released || ep.firstAired || ratingPt?.airDate);
                    const epProg = watchProgress.find((p) => p.videoId === ep.id);
                    const pct =
                      epProg && epProg.durationMs > 0
                        ? Math.min(100, (epProg.positionMs / epProg.durationMs) * 100)
                        : 0;
                    const stillSrc = ep.thumbnail || meta.background || meta.poster;

                    return (
                      <div
                        key={ep.id}
                        role="button"
                        tabIndex={0}
                        className="detail-episode-card"
                        onClick={() => openPlay(ep)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            openPlay(ep);
                          }
                        }}
                      >
                        {stillSrc ? (
                          <img src={stillSrc} alt="" className="detail-episode-bg" loading="lazy" />
                        ) : (
                          <div
                            className="detail-episode-bg"
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              background: '#16161c',
                            }}
                          >
                            <Tv size={32} style={{ opacity: 0.3 }} />
                          </div>
                        )}
                        <div className="detail-episode-scrim" />

                        <button
                          type="button"
                          className={`detail-episode-watched-btn ${epWatched ? 'watched' : ''}`}
                          title={epWatched ? 'Mark Unwatched' : 'Mark Watched'}
                          aria-label={epWatched ? 'Mark Unwatched' : 'Mark Watched'}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleWatched({
                              id: decodedId,
                              type: decodedType,
                              name: meta.name,
                              season: selectedSeason,
                              episode: epNum,
                              markedAtEpochMs: Date.now(),
                            });
                          }}
                        >
                          <Check size={15} />
                        </button>

                        <div className="detail-episode-overlay">
                          <span className="detail-ep-pill">
                            S{selectedSeason} E{epNum}
                          </span>
                          <div className="detail-ep-title">
                            {ep.title || ep.name || ratingPt?.name || `Episode ${epNum}`}
                          </div>
                          {(ep.overview || ep.description) && (
                            <p className="detail-ep-desc">{ep.overview || ep.description}</p>
                          )}
                          {(epRuntime || epScore || epDate) && (
                            <div className="detail-ep-footer">
                              <div className="detail-ep-footer-left">
                                {epRuntime && <span>{epRuntime}</span>}
                                {epScore && (
                                  <span className="detail-imdb" style={{ fontSize: 12.5 }}>
                                    <span className="detail-imdb-tag" style={{ fontSize: 10 }}>
                                      IMDb
                                    </span>
                                    <span>{epScore}</span>
                                  </span>
                                )}
                              </div>
                              {epDate && <span>{epDate}</span>}
                            </div>
                          )}
                        </div>

                        {pct > 0 && (
                          <div className="detail-ep-progress">
                            <div className="detail-ep-progress-fill" style={{ width: `${pct}%` }} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </HorizontalShelf>
              </>
            )}
          </section>
        )}

        {/* Cast Section — Circular Headshots + Name + Character */}
        {castList.length > 0 && (
          <section className="detail-section">
            <div className="detail-section-header">
              <h2 className="detail-section-title">Cast</h2>
            </div>
            <HorizontalShelf gap={18} padding="4px 0 6px" label="Cast">
              {castList.map((person) => (
                <div
                  key={`${person.id || ''}-${person.name}`}
                  className={`detail-cast-card ${person.id ? 'clickable' : ''}`}
                  role={person.id ? 'button' : undefined}
                  tabIndex={person.id ? 0 : undefined}
                  onClick={() => {
                    if (person.id) navigate(`/person/${person.id}`);
                  }}
                  onKeyDown={(e) => {
                    if (person.id && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      navigate(`/person/${person.id}`);
                    }
                  }}
                >
                  <div className="detail-cast-avatar">
                    {person.photo ? (
                      <img src={person.photo} alt={person.name} loading="lazy" />
                    ) : (
                      <span>{initialsFromName(person.name)}</span>
                    )}
                  </div>
                  <div className="detail-cast-name" title={person.name}>
                    {person.name}
                  </div>
                  {person.character && (
                    <div className="detail-cast-role" title={person.character}>
                      {person.character}
                    </div>
                  )}
                </div>
              ))}
            </HorizontalShelf>
          </section>
        )}

        {/* Trailers Section */}
        {trailerItems.length > 0 && (
          <section className="detail-section">
            <div className="detail-section-header">
              <h2 className="detail-section-title">Trailers</h2>
              {trailerTypes.length > 0 && (
                <div className="detail-trailer-filter">
                  <select
                    aria-label="Filter trailer type"
                    className="detail-trailer-select"
                    value={trailerTypes.includes(trailerTypeFilter) ? trailerTypeFilter : trailerTypes[0]}
                    onChange={(e) => setTrailerTypeFilter(e.target.value)}
                  >
                    {trailerTypes.map((t) => (
                      <option key={t} value={t} style={{ background: '#141418', color: '#fff' }}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    size={14}
                    style={{
                      position: 'absolute',
                      right: 11,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      pointerEvents: 'none',
                      opacity: 0.78,
                    }}
                  />
                </div>
              )}
            </div>
            <HorizontalShelf gap={16} padding="4px 0 6px" label="Trailers">
              {filteredTrailers.map((tr) => (
                <button
                  key={tr.ytId}
                  type="button"
                  className="detail-trailer-card"
                  onClick={() => setTrailerYtId(tr.ytId)}
                >
                  <div className="detail-trailer-thumb">
                    <img
                      src={`https://i.ytimg.com/vi/${tr.ytId}/hqdefault.jpg`}
                      alt={tr.title}
                      loading="lazy"
                    />
                    <div className="detail-trailer-play-badge">
                      <span
                        style={{
                          width: 48,
                          height: 48,
                          borderRadius: 999,
                          background: 'rgba(0,0,0,0.72)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: '#fff',
                        }}
                      >
                        <Play size={20} fill="currentColor" />
                      </span>
                    </div>
                  </div>
                  <div className="detail-trailer-title">{tr.title}</div>
                </button>
              ))}
            </HorizontalShelf>
          </section>
        )}

        {/* Show Details / Movie Details Key-Value Table */}
        {detailsRows.length > 0 && (
          <section className="detail-section">
            <div className="detail-section-header">
              <h2 className="detail-section-title">{isSeriesLike ? 'Show Details' : 'Movie Details'}</h2>
            </div>
            <div className="detail-info-table">
              {detailsRows.map((row) => (
                <div key={row.label} className="detail-info-row">
                  <div className="detail-info-label">{row.label}</div>
                  <div className="detail-info-value">{row.value}</div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Recommendations */}
        {recommendations.length > 0 && (
          <section className="detail-section">
            <div className="detail-section-header">
              <h2 className="detail-section-title">More Like This</h2>
            </div>
            <HorizontalShelf gap={14} padding="4px 0 8px" label="More Like This">
              {recommendations.map((rec) => (
                <PosterCard key={rec.id} item={rec} />
              ))}
            </HorizontalShelf>
          </section>
        )}
      </div>

      {/* Trailer Modal */}
      {trailerYtId && (
        <div className="nuvio-modal-backdrop" onClick={() => setTrailerYtId(null)}>
          <div className="nuvio-modal" style={{ maxWidth: 920 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 18px' }}>
              <span style={{ fontWeight: 700 }}>{meta.name} — Trailer</span>
              <button type="button" aria-label="Close" onClick={() => setTrailerYtId(null)}>
                <X size={18} />
              </button>
            </div>
            <div style={{ position: 'relative', aspectRatio: '16/9', background: '#000' }}>
              <iframe
                title="Trailer"
                src={`https://www.youtube-nocookie.com/embed/${trailerYtId}?autoplay=1`}
                allow="autoplay; fullscreen"
                style={{ width: '100%', height: '100%', border: 0 }}
              />
            </div>
          </div>
        </div>
      )}

      {streamTarget && <StreamPickerModal target={streamTarget} onClose={() => setStreamTarget(null)} />}
    </div>
  );
}
