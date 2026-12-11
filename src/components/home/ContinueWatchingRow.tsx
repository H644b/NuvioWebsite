import { useNavigate } from 'react-router-dom';
import { Info, Play, Trash2 } from 'lucide-react';
import { useNuvio } from '../../context/NuvioContext';
import type { WatchProgressEntry } from '../../types/nuvio';

export function ContinueWatchingRow({
  onSelectEntry,
}: {
  onSelectEntry: (entry: WatchProgressEntry) => void;
}) {
  const navigate = useNavigate();
  const { watchProgress, removeProgress } = useNuvio();

  const activeItems = watchProgress
    .filter((p) => p.durationMs <= 0 || p.positionMs / p.durationMs < 0.94)
    .sort((a, b) => b.lastUpdatedEpochMs - a.lastUpdatedEpochMs)
    .slice(0, 16);

  if (activeItems.length === 0) return null;

  return (
    <section style={{ marginBottom: 32 }}>
      <div style={{ padding: '0 36px', marginBottom: 14 }}>
        <h2 style={{ margin: 0, fontSize: 19, fontWeight: 700, letterSpacing: '-0.015em' }}>
          Continue Watching
        </h2>
      </div>

      <div
        className="no-scrollbar"
        style={{
          display: 'flex',
          gap: 16,
          overflowX: 'auto',
          padding: '4px 36px 8px',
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

          return (
            <div
              key={entry.progressKey}
              style={{
                width: 274,
                flexShrink: 0,
                cursor: 'pointer',
              }}
              onClick={() => onSelectEntry(entry)}
            >
              <div
                style={{
                  position: 'relative',
                  width: '100%',
                  aspectRatio: '16 / 9',
                  borderRadius: 14,
                  overflow: 'hidden',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border)',
                }}
              >
                {(entry.background || entry.poster) && (
                  <img
                    src={entry.background || entry.poster}
                    alt={entry.title || entry.contentId}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                )}
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    background: 'linear-gradient(180deg, rgba(0,0,0,0.12) 0%, rgba(0,0,0,0.75) 100%)',
                  }}
                />
                <div
                  style={{
                    position: 'absolute',
                    top: 8,
                    right: 8,
                    display: 'flex',
                    gap: 6,
                  }}
                >
                  <button
                    type="button"
                    title="Details"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate(`/details/${encodeURIComponent(entry.contentType)}/${encodeURIComponent(entry.contentId)}`);
                    }}
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 99,
                      background: 'rgba(10,10,12,0.72)',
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
                    title="Remove from Continue Watching"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeProgress(entry.progressKey);
                    }}
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 99,
                      background: 'rgba(10,10,12,0.72)',
                      color: '#fff',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>

                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    pointerEvents: 'none',
                  }}
                >
                  <div
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 99,
                      background: 'rgba(255,255,255,0.2)',
                      backdropFilter: 'blur(10px)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Play size={18} fill="#fff" />
                  </div>
                </div>

                <div
                  style={{
                    position: 'absolute',
                    left: 12,
                    right: 12,
                    bottom: 10,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: 11,
                    fontWeight: 600,
                    color: 'rgba(255,255,255,0.88)',
                  }}
                >
                  <span>
                    {typeof entry.season === 'number' && typeof entry.episode === 'number'
                      ? `S${entry.season} · E${entry.episode}`
                      : 'Resume'}
                  </span>
                  {remainingMin !== null && <span>{remainingMin}m left</span>}
                </div>

                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    bottom: 0,
                    height: 3.5,
                    background: 'rgba(255,255,255,0.2)',
                  }}
                >
                  <div style={{ width: `${pct}%`, height: '100%', background: 'var(--accent)' }} />
                </div>
              </div>

              <div
                style={{
                  marginTop: 8,
                  fontSize: 13,
                  fontWeight: 600,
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
                    color: 'var(--text-muted)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {entry.episodeTitle}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
