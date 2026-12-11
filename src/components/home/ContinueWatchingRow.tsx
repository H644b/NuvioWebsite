import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Info, Trash2 } from 'lucide-react';
import { useNuvio } from '../../context/NuvioContext';
import type { WatchProgressEntry } from '../../types/nuvio';
import { HorizontalShelf } from './HorizontalShelf';

function formatRemainingText(durationMs: number, positionMs: number): string | null {
  if (durationMs <= 0) {
    return null;
  }
  const remainingMinutes = Math.max(1, Math.floor(Math.max(0, durationMs - positionMs) / 60_000));
  const hours = Math.floor(remainingMinutes / 60);
  const mins = remainingMinutes % 60;
  return hours > 0 ? `${hours}h ${mins}m left` : `${remainingMinutes}m left`;
}

interface ContinueCardModel {
  entry: WatchProgressEntry;
  isUpNext: boolean;
}

export function ContinueWatchingRow({
  onSelectEntry,
}: {
  onSelectEntry: (entry: WatchProgressEntry) => void;
}) {
  const navigate = useNavigate();
  const { getEnrichedMeta, watchProgress, removeProgress } = useNuvio();
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  // Deduplicate per contentId (keep most recently watched) and resolve Up Next for completed series episodes
  const activeItems = (() => {
    const byContent = new Map<string, WatchProgressEntry>();
    const sorted = [...watchProgress].sort((a, b) => b.lastUpdatedEpochMs - a.lastUpdatedEpochMs);
    for (const p of sorted) {
      if (!byContent.has(p.contentId)) {
        byContent.set(p.contentId, p);
      }
    }

    const cards: ContinueCardModel[] = [];
    const now = Date.now();
    for (const p of byContent.values()) {
      const ratio = p.durationMs > 0 ? p.positionMs / p.durationMs : 0;
      if (ratio < 0.94) {
        cards.push({ entry: p, isUpNext: false });
      } else if (
        (p.contentType === 'series' || p.contentType === 'anime' || typeof p.season === 'number') &&
        typeof p.season === 'number' &&
        typeof p.episode === 'number'
      ) {
        const meta = getEnrichedMeta(p.contentType, p.contentId);
        const videos = meta?.videos;
        if (videos && videos.length > 0) {
          const ordered = [...videos]
            .filter((v) => typeof v.season === 'number' && typeof v.episode === 'number' && (v.season ?? 0) > 0)
            .sort((a, b) => ((a.season ?? 0) - (b.season ?? 0)) || ((a.episode ?? 0) - (b.episode ?? 0)));
          const nextEp = ordered.find(
            (v) =>
              ((v.season === p.season && (v.episode ?? 0) > p.episode!) ||
                (v.season ?? 0) > p.season!) &&
              (!v.released || new Date(v.released).getTime() <= now),
          );
          if (nextEp) {
            cards.push({
              isUpNext: true,
              entry: {
                progressKey: `${p.contentId}:${nextEp.id}`,
                contentId: p.contentId,
                contentType: p.contentType,
                videoId: nextEp.id,
                season: nextEp.season,
                episode: nextEp.episode,
                positionMs: 0,
                durationMs: 0,
                lastUpdatedEpochMs: p.lastUpdatedEpochMs,
                title: p.title || meta?.title,
                poster: p.poster || meta?.poster,
                background: p.background || meta?.background,
                logo: p.logo || meta?.logo,
                imdbId: p.imdbId || meta?.imdbId,
                episodeTitle: nextEp.title,
                episodeThumbnail: nextEp.thumbnail,
              },
            });
          }
        }
      }
    }
    return cards.slice(0, 20);
  })();

  if (activeItems.length === 0) return null;

  return (
    <section style={{ marginBottom: 28 }}>
      <div style={{ padding: '0 44px', marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: 21, lineHeight: '26px', fontWeight: 700, letterSpacing: '-0.02em' }}>
          Continue Watching
        </h2>
      </div>

      <HorizontalShelf gap={16} padding="4px 44px 10px" label="Continue Watching">
        {activeItems.map(({ entry, isUpNext }) => {
          const pct = isUpNext
            ? 0
            : entry.durationMs > 0
              ? Math.max(2, Math.min(100, Math.round((entry.positionMs / entry.durationMs) * 100)))
              : 5;
          const badgeText = isUpNext
            ? 'Up Next'
            : formatRemainingText(entry.durationMs, entry.positionMs) || 'Resume';
          const isHovered = hoveredKey === entry.progressKey;
          const artworkUrl = entry.episodeThumbnail || entry.background || entry.poster;

          return (
            <div
              key={entry.progressKey}
              style={{
                width: 356,
                flexShrink: 0,
                cursor: 'pointer',
              }}
              onMouseEnter={() => setHoveredKey(entry.progressKey)}
              onMouseLeave={() => setHoveredKey(null)}
              onClick={() => onSelectEntry(entry)}
            >
              <div
                style={{
                  position: 'relative',
                  width: '100%',
                  aspectRatio: '16 / 9',
                  borderRadius: 12,
                  overflow: 'hidden',
                  background: '#171719',
                  boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
                  transform: isHovered ? 'scale(1.02)' : 'none',
                  transition: 'transform 180ms var(--ease-nuvio)',
                }}
              >
                {artworkUrl ? (
                  <img
                    src={artworkUrl}
                    alt={entry.title || entry.contentId}
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (entry.background && img.src !== entry.background) {
                        img.src = entry.background;
                      } else if (entry.poster && img.src !== entry.poster) {
                        img.src = entry.poster;
                      }
                    }}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                ) : (
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      background: 'linear-gradient(135deg, #1a1b1f 0%, #101012 100%)',
                    }}
                  />
                )}

                {/* Bottom scrim matching HomeContinueWatchingSection.kt */}
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    background:
                      'linear-gradient(180deg, transparent 42%, rgba(13,13,13,0.72) 76%, rgba(13,13,13,0.96) 100%)',
                  }}
                />

                {/* Top-right status badge + hover quick-actions */}
                <div
                  style={{
                    position: 'absolute',
                    top: 8,
                    right: 8,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  {isHovered && (
                    <>
                      <button
                        type="button"
                        title="Details"
                        aria-label="Details"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigate(`/details/${encodeURIComponent(entry.contentType)}/${encodeURIComponent(entry.contentId)}`);
                        }}
                        style={{
                          width: 24,
                          height: 24,
                          borderRadius: 6,
                          background: 'rgba(13,13,13,0.82)',
                          color: '#fff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Info size={12} />
                      </button>
                      {!isUpNext && (
                        <button
                          type="button"
                          title="Remove"
                          aria-label="Remove"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeProgress(entry.progressKey);
                          }}
                          style={{
                            width: 24,
                            height: 24,
                            borderRadius: 6,
                            background: 'rgba(13,13,13,0.82)',
                            color: '#fff',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </>
                  )}
                  <span
                    style={{
                      padding: '3px 7px',
                      borderRadius: 4,
                      background: isUpNext ? 'var(--accent)' : 'rgba(13, 13, 13, 0.84)',
                      color: isUpNext ? 'var(--on-accent)' : '#FFFFFF',
                      fontSize: 11,
                      fontWeight: 700,
                      lineHeight: '14px',
                    }}
                  >
                    {badgeText}
                  </span>
                </div>

                {/* Bottom-left 3-line metadata stack (S2 E2 / Series Title / Episode Title) */}
                <div
                  style={{
                    position: 'absolute',
                    left: 12,
                    right: 12,
                    bottom: 13,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                  }}
                >
                  {typeof entry.season === 'number' && typeof entry.episode === 'number' && (
                    <div style={{ fontSize: 11, fontWeight: 700, color: '#FFFFFF', lineHeight: '13px' }}>
                      {`S${entry.season} E${entry.episode}`}
                    </div>
                  )}
                  <div
                    style={{
                      fontSize: 15,
                      fontWeight: 700,
                      color: '#FFFFFF',
                      lineHeight: '19px',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {entry.title || entry.contentId}
                  </div>
                  {entry.episodeTitle && (
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 500,
                        color: 'rgba(255,255,255,0.72)',
                        lineHeight: '14px',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {entry.episodeTitle}
                    </div>
                  )}
                </div>

                {/* Inset progress bar matching ContinueWatchingCard */}
                {pct > 0 && (
                  <div
                    style={{
                      position: 'absolute',
                      left: 9,
                      right: 9,
                      bottom: 4,
                      height: 3,
                      borderRadius: 999,
                      background: 'rgba(255,255,255,0.22)',
                      overflow: 'hidden',
                    }}
                  >
                    <div style={{ width: `${pct}%`, height: '100%', background: 'var(--accent)', borderRadius: 999 }} />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </HorizontalShelf>
    </section>
  );
}
