import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarDays, Tv } from 'lucide-react';
import { useNuvio } from '../context/NuvioContext';
import { fetchMetaFromAddons } from '../lib/addons';

interface CalendarEpisode {
  showId: string;
  showName: string;
  poster?: string;
  season: number;
  episode: number;
  episodeTitle: string;
  airDate: Date;
  airDateLabel: string;
}

export function CalendarPage() {
  const navigate = useNavigate();
  const { addons, appearance, library } = useNuvio();
  const [episodes, setEpisodes] = useState<CalendarEpisode[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const seriesItems = library.filter((i) => i.contentType === 'series').slice(0, 15);
    if (seriesItems.length === 0) {
      setEpisodes([]);
      return;
    }

    let cancelled = false;
    setLoading(true);
    Promise.allSettled(
      seriesItems.map(async (show) => {
        const meta = await fetchMetaFromAddons(addons, 'series', show.contentId);
        if (!meta?.videos) return [];
        const now = Date.now();
        const cutoffPast = now - 7 * 86_400_000;
        const cutoffFuture = now + 60 * 86_400_000;

        return meta.videos
          .map((v): CalendarEpisode | null => {
            const rawDate = v.firstAired || v.released;
            if (!rawDate) return null;
            const d = new Date(rawDate);
            if (Number.isNaN(d.getTime())) return null;
            if (d.getTime() < cutoffPast || d.getTime() > cutoffFuture) return null;
            return {
              showId: show.contentId,
              showName: show.name,
              poster: show.poster,
              season: v.season ?? 1,
              episode: v.episode ?? v.number ?? 1,
              episodeTitle: v.title || v.name || `Episode ${v.episode ?? v.number ?? 1}`,
              airDate: d,
              airDateLabel: d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }),
            };
          })
          .filter((x): x is CalendarEpisode => x !== null);
      }),
    )
      .then((results) => {
        if (cancelled) return;
        const all: CalendarEpisode[] = [];
        for (const r of results) {
          if (r.status === 'fulfilled') all.push(...r.value);
        }
        all.sort((a, b) => a.airDate.getTime() - b.airDate.getTime());
        setEpisodes(all);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [library, addons]);

  return (
    <div className={`nuvio-page ${appearance.navLayout === 'TopBar' ? 'with-topbar' : ''}`}>
      <div style={{ marginBottom: 24 }}>
        <h1 style={{ margin: 0, fontSize: 28, fontWeight: 700, letterSpacing: '-0.02em' }}>Release Calendar</h1>
        <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
          Recent and upcoming episodes from series in your Library
        </p>
      </div>

      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="nuvio-skeleton" style={{ height: 76, borderRadius: 14 }} />
          ))}
        </div>
      ) : episodes.length === 0 ? (
        <div className="nuvio-card" style={{ padding: 48, textAlign: 'center', color: 'var(--text-muted)' }}>
          <CalendarDays size={36} style={{ color: 'var(--accent)', marginBottom: 12 }} />
          <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 6 }}>
            No upcoming episodes found
          </div>
          <div style={{ fontSize: 13 }}>
            Add airing series to your Library to track upcoming release dates here.
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {episodes.map((ep) => (
            <button
              key={`${ep.showId}-${ep.season}-${ep.episode}`}
              type="button"
              className="nuvio-card"
              onClick={() => navigate(`/details/series/${encodeURIComponent(ep.showId)}`)}
              style={{
                padding: 14,
                display: 'flex',
                alignItems: 'center',
                gap: 16,
                textAlign: 'left',
              }}
            >
              {ep.poster ? (
                <img src={ep.poster} alt={ep.showName} style={{ width: 48, height: 70, borderRadius: 8, objectFit: 'cover' }} />
              ) : (
                <div style={{ width: 48, height: 70, borderRadius: 8, background: 'rgba(255,255,255,0.06)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Tv size={20} />
                </div>
              )}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 15, fontWeight: 700 }}>{ep.showName}</div>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 2 }}>
                  S{ep.season} · E{ep.episode} — {ep.episodeTitle}
                </div>
              </div>
              <span className="nuvio-badge nuvio-badge-accent">{ep.airDateLabel}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
