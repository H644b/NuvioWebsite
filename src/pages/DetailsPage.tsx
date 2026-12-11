import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Bookmark, Check, Film, Grid3X3, List, Play, Star, Tv, Users, X } from 'lucide-react';
import { PosterCard } from '../components/home/PosterCard';
import { StreamPickerModal, type StreamPickerTarget } from '../components/streams/StreamPickerModal';
import { useNuvio } from '../context/NuvioContext';
import { fetchMetaFromAddons } from '../lib/addons';
import { createWatchParty } from '../lib/party';
import {
  fetchSeriesEpisodeRatings,
  fetchTmdbRecommendations,
  type EpisodeRatingPoint,
} from '../lib/tmdb';
import type { MetaDetails, MetaPreview, MetaVideo } from '../types/nuvio';

function ratingHeatmapColor(rating: number): string {
  if (rating >= 9.0) return '#1B8A4E';
  if (rating >= 8.0) return '#38A169';
  if (rating >= 7.0) return '#C69214';
  if (rating >= 6.0) return '#D97706';
  return '#C53030';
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
  const [loading, setLoading] = useState(true);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [episodeView, setEpisodeView] = useState<'list' | 'grid' | 'heatmap'>('list');
  const [episodeRatings, setEpisodeRatings] = useState<EpisodeRatingPoint[]>([]);
  const [recommendations, setRecommendations] = useState<MetaPreview[]>([]);
  const [trailerYtId, setTrailerYtId] = useState<string | null>(null);
  const [streamTarget, setStreamTarget] = useState<StreamPickerTarget | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchMetaFromAddons(addons, decodedType, decodedId)
      .then((res) => {
        if (cancelled) return;
        if (res) {
          setMeta(res);
          const seasons = Array.from(
            new Set((res.videos || []).map((v) => v.season).filter((s): s is number => typeof s === 'number')),
          ).sort((a, b) => a - b);
          const firstNonSpecial = seasons.find((s) => s > 0) ?? seasons[0] ?? 1;
          setSelectedSeason(firstNonSpecial);

          if (res.type === 'series' && (res.moviedb_id || res.imdb_id || res.id.startsWith('tt'))) {
            void fetchSeriesEpisodeRatings(res.moviedb_id, res.imdb_id || res.id).then((pts) => {
              if (!cancelled) setEpisodeRatings(pts);
            });
          }

          void fetchTmdbRecommendations(
            res.type,
            res.imdb_id || res.id,
            res.moviedb_id,
            integrationSettings.tmdbApiKey,
          ).then((recs) => {
            if (!cancelled) setRecommendations(recs);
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
    return Array.from(set).sort((a, b) => a - b);
  }, [meta?.videos]);

  const episodesForSeason = useMemo(() => {
    return (meta?.videos || [])
      .filter((v) => v.season === selectedSeason)
      .sort((a, b) => (a.episode ?? a.number ?? 0) - (b.episode ?? b.number ?? 0));
  }, [meta?.videos, selectedSeason]);

  const ratingsMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of episodeRatings) {
      map.set(`${p.season}:${p.episode}`, p.rating);
    }
    return map;
  }, [episodeRatings]);

  const activeProgress = useMemo(() => {
    return watchProgress
      .filter((p) => p.contentId === decodedId)
      .sort((a, b) => b.lastUpdatedEpochMs - a.lastUpdatedEpochMs)[0];
  }, [watchProgress, decodedId]);

  const trailerId = meta?.trailerStreams?.[0]?.ytId || meta?.trailers?.[0]?.source;
  const inLib = isInLibrary(decodedId, decodedType);
  const movieWatched = isWatched(decodedId);

  const openPlay = (episode?: MetaVideo) => {
    if (!meta) return;
    if (decodedType === 'series') {
      const targetEp =
        episode ||
        (activeProgress
          ? meta.videos?.find((v) => v.id === activeProgress.videoId)
          : undefined) ||
        episodesForSeason[0] ||
        meta.videos?.[0];

      if (targetEp) {
        const s = targetEp.season ?? 1;
        const e = targetEp.episode ?? targetEp.number ?? 1;
        setStreamTarget({
          contentId: decodedId,
          contentType: decodedType,
          videoId: targetEp.id,
          title: meta.name,
          subtitle: `S${s} · E${e} — ${targetEp.title || targetEp.name || ''}`,
          poster: meta.poster,
          background: meta.background,
          tmdbId: meta.moviedb_id,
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
      tmdbId: meta.moviedb_id,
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
      <div style={{ padding: 36 }}>
        <div className="nuvio-skeleton" style={{ height: 420, borderRadius: 20, marginBottom: 24 }} />
        <div className="nuvio-skeleton" style={{ height: 32, width: 280, marginBottom: 12 }} />
        <div className="nuvio-skeleton" style={{ height: 80, width: '60%' }} />
      </div>
    );
  }

  if (!meta) {
    return (
      <div className="nuvio-page">
        <button type="button" className="nuvio-btn nuvio-btn-glass" onClick={() => navigate(-1)}>
          <ArrowLeft size={16} /> Back
        </button>
        <div style={{ padding: '48px 0', color: 'var(--text-muted)' }}>
          Could not load metadata for {decodedId}.
        </div>
      </div>
    );
  }

  return (
    <div style={{ paddingBottom: 96 }}>
      {/* Hero Section */}
      <section
        style={{
          position: 'relative',
          minHeight: 'clamp(460px, 64vh, 660px)',
          display: 'flex',
          alignItems: 'flex-end',
          overflow: 'hidden',
        }}
      >
        {(meta.background || meta.poster) && (
          <img
            src={meta.background || meta.poster}
            alt={meta.name}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              objectPosition: 'center 25%',
            }}
          />
        )}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'linear-gradient(90deg, rgba(10,10,12,0.95) 0%, rgba(10,10,12,0.68) 46%, rgba(10,10,12,0.2) 100%)',
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'linear-gradient(180deg, rgba(10,10,12,0.3) 0%, rgba(10,10,12,0.12) 45%, var(--bg) 100%)',
          }}
        />

        <button
          type="button"
          className="nuvio-btn nuvio-btn-glass"
          onClick={() => navigate(-1)}
          style={{ position: 'absolute', top: 24, left: 32, zIndex: 4 }}
        >
          <ArrowLeft size={16} /> Back
        </button>

        <div style={{ position: 'relative', zIndex: 2, padding: '80px 44px 36px', maxWidth: 880 }}>
          {meta.logo && !logoFailed ? (
            <img
              src={meta.logo}
              alt={meta.name}
              onError={() => setLogoFailed(true)}
              style={{
                maxHeight: 110,
                maxWidth: 'min(420px, 80vw)',
                objectFit: 'contain',
                objectPosition: 'left bottom',
                marginBottom: 16,
              }}
            />
          ) : (
            <h1 style={{ margin: '0 0 12px', fontSize: 'clamp(30px, 4vw, 48px)', fontWeight: 700 }}>{meta.name}</h1>
          )}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
            {meta.imdbRating && Number(meta.imdbRating) > 0 && (
              <span className="nuvio-badge" style={{ background: 'rgba(255,212,92,0.16)', borderColor: 'rgba(255,212,92,0.35)' }}>
                <img src="/assets/rating_imdb.png" alt="IMDb" style={{ height: 13 }} />
                <span style={{ color: '#FFD45C', fontWeight: 700 }}>{Number(meta.imdbRating).toFixed(1)}</span>
              </span>
            )}
            {(meta.releaseInfo || meta.year) && <span className="nuvio-badge">{meta.releaseInfo || meta.year}</span>}
            {meta.runtime && <span className="nuvio-badge">{meta.runtime}</span>}
            {meta.status && <span className="nuvio-badge">{meta.status}</span>}
            {(meta.genres || []).map((g) => (
              <span key={g} className="nuvio-badge">
                {g}
              </span>
            ))}
          </div>

          {meta.description && (
            <p style={{ margin: '0 0 22px', fontSize: 14.5, lineHeight: 1.6, color: 'rgba(245,247,248,0.88)', maxWidth: 700 }}>
              {meta.description}
            </p>
          )}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <button type="button" className="nuvio-btn nuvio-btn-primary" onClick={() => openPlay()}>
              <Play size={16} fill="currentColor" />
              {activeProgress ? 'Resume' : 'Play'}
            </button>

            <button
              type="button"
              className="nuvio-btn nuvio-btn-glass"
              onClick={() => toggleLibrary(meta)}
            >
              <Bookmark size={16} fill={inLib ? 'currentColor' : 'none'} />
              {inLib ? 'In Library' : 'Add to Library'}
            </button>

            {decodedType !== 'series' && (
              <button
                type="button"
                className="nuvio-btn nuvio-btn-glass"
                onClick={() =>
                  toggleWatched({
                    id: decodedId,
                    type: decodedType,
                    name: meta.name,
                    markedAtEpochMs: Date.now(),
                  })
                }
              >
                <Check size={16} />
                {movieWatched ? 'Watched' : 'Mark Watched'}
              </button>
            )}

            {trailerId && (
              <button type="button" className="nuvio-btn nuvio-btn-glass" onClick={() => setTrailerYtId(trailerId)}>
                <Film size={16} /> Trailer
              </button>
            )}

            <button type="button" className="nuvio-btn nuvio-btn-glass" onClick={() => void handleStartWatchParty()}>
              <Users size={16} /> Watch Party
            </button>
          </div>
        </div>
      </section>

      <div style={{ padding: '18px 44px 0', maxWidth: 1680 }}>
        {/* Episodes Section */}
        {decodedType === 'series' && seasons.length > 0 && (
          <section style={{ marginBottom: 42 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 12,
                marginBottom: 16,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, overflowX: 'auto' }} className="no-scrollbar">
                {seasons.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={`nuvio-pill ${selectedSeason === s ? 'active' : ''}`}
                    onClick={() => setSelectedSeason(s)}
                  >
                    {s === 0 ? 'Specials' : `Season ${s}`}
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className={`nuvio-pill ${episodeView === 'list' ? 'active' : ''}`}
                  onClick={() => setEpisodeView('list')}
                >
                  <List size={14} /> List
                </button>
                <button
                  type="button"
                  className={`nuvio-pill ${episodeView === 'grid' ? 'active' : ''}`}
                  onClick={() => setEpisodeView('grid')}
                >
                  <Grid3X3 size={14} /> Grid
                </button>
                {episodeRatings.length > 0 && (
                  <button
                    type="button"
                    className={`nuvio-pill ${episodeView === 'heatmap' ? 'active' : ''}`}
                    onClick={() => setEpisodeView('heatmap')}
                  >
                    <Star size={14} /> Ratings Heatmap
                  </button>
                )}
              </div>
            </div>

            {episodeView === 'heatmap' ? (
              <div className="nuvio-card" style={{ padding: 20, overflowX: 'auto' }}>
                <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14 }}>
                  IMDb Episode Ratings Matrix across all seasons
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
                          <div style={{ width: 64, fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)' }}>
                            S{s}
                          </div>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            {eps.map((ep) => {
                              const epNum = ep.episode ?? ep.number ?? 1;
                              const score = ratingsMap.get(`${s}:${epNum}`) ?? (ep.rating ? Number(ep.rating) : null);
                              return (
                                <button
                                  key={ep.id}
                                  type="button"
                                  title={`S${s}E${epNum}: ${ep.title || ep.name || ''}`}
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
                                    flexDirection: 'column',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                  }}
                                >
                                  <span>{score ? score.toFixed(1) : '—'}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            ) : episodeView === 'grid' ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 16 }}>
                {episodesForSeason.map((ep) => {
                  const epNum = ep.episode ?? ep.number ?? 1;
                  const epWatched = isWatched(decodedId, selectedSeason, epNum);
                  const epScore = ratingsMap.get(`${selectedSeason}:${epNum}`) ?? (ep.rating ? Number(ep.rating) : null);
                  return (
                    <div
                      key={ep.id}
                      className="nuvio-card"
                      style={{ overflow: 'hidden', cursor: 'pointer' }}
                      onClick={() => openPlay(ep)}
                    >
                      <div style={{ position: 'relative', aspectRatio: '16/9', background: '#121216' }}>
                        {ep.thumbnail ? (
                          <img src={ep.thumbnail} alt={ep.name || ''} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : (
                          <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <Tv size={28} style={{ color: 'var(--text-muted)' }} />
                          </div>
                        )}
                        {epScore && (
                          <span className="nuvio-badge" style={{ position: 'absolute', top: 8, left: 8, background: 'rgba(0,0,0,0.75)', color: '#FFD45C' }}>
                            ★ {epScore.toFixed(1)}
                          </span>
                        )}
                        {epWatched && (
                          <span className="nuvio-badge" style={{ position: 'absolute', top: 8, right: 8, background: 'var(--success)', color: '#08150E' }}>
                            <Check size={12} />
                          </span>
                        )}
                      </div>
                      <div style={{ padding: 14 }}>
                        <div style={{ fontSize: 12, color: 'var(--accent)', fontWeight: 700 }}>
                          Episode {epNum}
                        </div>
                        <div style={{ fontSize: 14, fontWeight: 600, marginTop: 3 }}>
                          {ep.title || ep.name || `Episode ${epNum}`}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {episodesForSeason.map((ep) => {
                  const epNum = ep.episode ?? ep.number ?? 1;
                  const epWatched = isWatched(decodedId, selectedSeason, epNum);
                  const epScore = ratingsMap.get(`${selectedSeason}:${epNum}`) ?? (ep.rating ? Number(ep.rating) : null);
                  const epProg = watchProgress.find((p) => p.videoId === ep.id);
                  const pct = epProg && epProg.durationMs > 0 ? Math.min(100, (epProg.positionMs / epProg.durationMs) * 100) : 0;

                  return (
                    <div
                      key={ep.id}
                      className="nuvio-card"
                      style={{
                        display: 'flex',
                        gap: 16,
                        padding: 12,
                        alignItems: 'center',
                        cursor: 'pointer',
                      }}
                      onClick={() => openPlay(ep)}
                    >
                      <div
                        style={{
                          position: 'relative',
                          width: 196,
                          aspectRatio: '16/9',
                          borderRadius: 10,
                          overflow: 'hidden',
                          background: '#111115',
                          flexShrink: 0,
                        }}
                      >
                        {ep.thumbnail ? (
                          <img src={ep.thumbnail} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : (
                          <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <Tv size={24} style={{ color: 'var(--text-muted)' }} />
                          </div>
                        )}
                        {pct > 0 && (
                          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, background: 'rgba(255,255,255,0.2)' }}>
                            <div style={{ width: `${pct}%`, height: '100%', background: 'var(--accent)' }} />
                          </div>
                        )}
                      </div>

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 4 }}>
                          <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent)' }}>
                            S{selectedSeason} · E{epNum}
                          </span>
                          <span style={{ fontSize: 15, fontWeight: 600 }}>
                            {ep.title || ep.name || `Episode ${epNum}`}
                          </span>
                          {epScore && (
                            <span className="nuvio-badge" style={{ color: '#FFD45C' }}>
                              ★ {epScore.toFixed(1)}
                            </span>
                          )}
                        </div>
                        {(ep.overview || ep.description) && (
                          <p
                            style={{
                              margin: '4px 0 0',
                              fontSize: 13,
                              color: 'var(--text-secondary)',
                              lineHeight: 1.45,
                              display: '-webkit-box',
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: 'vertical',
                              overflow: 'hidden',
                            }}
                          >
                            {ep.overview || ep.description}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        title={epWatched ? 'Mark Unwatched' : 'Mark Watched'}
                        className="nuvio-btn nuvio-btn-glass"
                        style={{
                          width: 38,
                          height: 38,
                          padding: 0,
                          background: epWatched ? 'var(--success)' : undefined,
                          color: epWatched ? '#08150E' : undefined,
                        }}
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
                        <Check size={16} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Cast */}
        {meta.cast && meta.cast.length > 0 && (
          <section style={{ marginBottom: 38 }}>
            <h2 style={{ fontSize: 19, fontWeight: 700, marginBottom: 14 }}>Cast &amp; Crew</h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              {meta.cast.slice(0, 16).map((person) => (
                <span key={person} className="nuvio-pill" style={{ cursor: 'default' }}>
                  {person}
                </span>
              ))}
            </div>
          </section>
        )}

        {/* Recommendations */}
        {recommendations.length > 0 && (
          <section style={{ marginBottom: 38 }}>
            <h2 style={{ fontSize: 19, fontWeight: 700, marginBottom: 14 }}>More Like This</h2>
            <div className="no-scrollbar" style={{ display: 'flex', gap: 16, overflowX: 'auto', paddingBottom: 8 }}>
              {recommendations.map((rec) => (
                <PosterCard key={rec.id} item={rec} />
              ))}
            </div>
          </section>
        )}
      </div>

      {trailerYtId && (
        <div className="nuvio-modal-backdrop" onClick={() => setTrailerYtId(null)}>
          <div className="nuvio-modal" style={{ maxWidth: 880 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 18px' }}>
              <span style={{ fontWeight: 700 }}>{meta.name} — Trailer</span>
              <button type="button" onClick={() => setTrailerYtId(null)}>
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
