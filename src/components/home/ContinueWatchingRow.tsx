import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Info, Trash2 } from 'lucide-react';
import { useNuvio } from '../../context/NuvioContext';
import type { WatchProgressEntry } from '../../types/nuvio';

export function ContinueWatchingRow({
  onSelectEntry,
}: {
  onSelectEntry: (entry: WatchProgressEntry) => void;
}) {
  const navigate = useNavigate();
  const { watchProgress, removeProgress } = useNuvio();
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const activeItems = watchProgress
    .filter((p) => p.durationMs <= 0 || p.positionMs / p.durationMs < 0.94)
    .sort((a, b) => b.lastUpdatedEpochMs - a.lastUpdatedEpochMs)
    .slice(0, 16);

  if (activeItems.length === 0) return null;

  return (
    <section style={{ marginBottom: 32 }}>
      <div style={{ padding: '0 44px', marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: 22, lineHeight: '26px', fontWeight: 700, letterSpacing: '-0.02em' }}>
          Continue Watching
        </h2>
      </div>

      <div
        className="no-scrollbar"
        style={{
          display: 'flex',
          gap: 16,
          overflowX: 'auto',
          padding: '4px 44px 8px',
        }}
      >
        {activeItems.map((entry) => {
          const pct =
            entry.durationMs > 0
              ? Math.max(2, Math.min(100, Math.round((entry.positionMs / entry.durationMs) * 100)))
              : 5;
          const remainingMin =
            entry.durationMs > entry.positionMs
              ? Math.max(1, Math.round((entry.durationMs - entry.positionMs) / 60_000))
              : null;
          const isHovered = hoveredKey === entry.progressKey;

          return (
            <div
              key={entry.progressKey}
              style={{
                width: 306,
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
                  borderRadius: 'var(--radius-poster)',
                  overflow: 'hidden',
                  background: 'var(--bg-elevated)',
                  boxShadow: '0 8px 24px rgba(0,0,0,0.42)',
                  transform: isHovered ? 'scale(1.025)' : 'none',
                  transition: 'transform 200ms var(--ease-nuvio)',
                }}
              >
                {(entry.background || entry.poster) && (
                  <img
                    src={entry.background || entry.poster}
                    alt={entry.title || entry.contentId}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                )}
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    background: 'linear-gradient(180deg, rgba(0,0,0,0.05) 35%, rgba(0,0,0,0.84) 100%)',
                  }}
                />

                {/* Hover-only quick actions */}
                <div
                  style={{
                    position: 'absolute',
                    top: 8,
                    right: 8,
                    display: 'flex',
                    gap: 6,
                    opacity: isHovered ? 1 : 0,
                    transition: 'opacity 160ms ease',
                  }}
                >
                  <button
                    type="button"
                    title="Details"
                    aria-label="Details"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate(`/details/${encodeURIComponent(entry.contentType)}/${encodeURIComponent(entry.contentId)}`);
                    }}
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 99,
                      background: 'rgba(10,10,12,0.75)',
                      color: '#fff',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Info size={13} />
                  </button>
                  <button
                    type="button"
                    title="Remove"
                    aria-label="Remove"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeProgress(entry.progressKey);
                    }}
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 99,
                      background: 'rgba(10,10,12,0.75)',
                      color: '#fff',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>

                {/* Bottom-left title + episode overlay matching HomeContinueWatchingSection */}
                <div
                  style={{
                    position: 'absolute',
                    left: 14,
                    right: 14,
                    bottom: 12,
                  }}
                >
                  <div
                    style={{
                      fontSize: 14,
                      fontWeight: 700,
                      color: '#fff',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {entry.title || entry.contentId}
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 11.5,
                      fontWeight: 600,
                      color: 'rgba(255,255,255,0.78)',
                      marginTop: 2,
                    }}
                  >
                    <span>
                      {typeof entry.season === 'number' && typeof entry.episode === 'number'
                        ? `S${entry.season} · E${entry.episode}`
                        : 'Resume'}
                    </span>
                    {remainingMin !== null && <span>{remainingMin}m left</span>}
                  </div>
                </div>

                {/* 4px Progress Bar flush at bottom */}
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    bottom: 0,
                    height: 4,
                    background: 'rgba(255,255,255,0.22)',
                  }}
                >
                  <div style={{ width: `${pct}%`, height: '100%', background: 'var(--accent)' }} />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
