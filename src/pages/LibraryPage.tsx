import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarDays, Maximize2, Search } from 'lucide-react';
import { PosterCard } from '../components/home/PosterCard';
import { useNuvio } from '../context/NuvioContext';
import type { MetaPreview } from '../types/nuvio';

export function LibraryPage() {
  const navigate = useNavigate();
  const { appearance, getEnrichedMeta, library, watchProgress, watchedItems } = useNuvio();
  const [tab, setTab] = useState<'all' | 'movie' | 'series' | 'progress' | 'watched'>('all');
  const [sort, setSort] = useState<'added' | 'title' | 'rating'>('added');
  const [filterText, setFilterText] = useState('');

  const items = useMemo<MetaPreview[]>(() => {
    let base: MetaPreview[] = [];
    if (tab === 'progress') {
      const seen = new Set<string>();
      base = [...watchProgress]
        .sort((a, b) => b.lastUpdatedEpochMs - a.lastUpdatedEpochMs)
        .filter((p) => {
          if (seen.has(p.contentId)) return false;
          seen.add(p.contentId);
          return true;
        })
        .map((p) => {
          const enriched = getEnrichedMeta(p.contentType, p.contentId);
          return {
            id: p.contentId,
            type: p.contentType,
            name: p.title || enriched?.title || p.contentId,
            poster: p.poster || enriched?.poster || p.background || enriched?.background,
            background: p.background || enriched?.background,
            releaseInfo: enriched?.releaseInfo,
          };
        });
    } else if (tab === 'watched') {
      const seen = new Set<string>();
      base = [...watchedItems]
        .sort((a, b) => b.markedAtEpochMs - a.markedAtEpochMs)
        .filter((w) => {
          if (seen.has(w.id)) return false;
          seen.add(w.id);
          return true;
        })
        .map((w) => {
          const libMatch = library.find((l) => l.contentId === w.id);
          const enriched = getEnrichedMeta(w.type, w.id);
          return {
            id: w.id,
            type: w.type,
            name: libMatch?.name || enriched?.title || w.name || w.id,
            poster: libMatch?.poster || enriched?.poster || enriched?.background,
            background: libMatch?.background || enriched?.background,
            imdbRating: libMatch?.imdbRating,
            releaseInfo: libMatch?.releaseInfo || enriched?.releaseInfo,
          };
        });
    } else {
      base = library
        .filter((l) => tab === 'all' || l.contentType === tab)
        .map((l) => {
          const enriched = getEnrichedMeta(l.contentType, l.contentId);
          return {
            id: l.contentId,
            type: l.contentType,
            name: l.name,
            poster: l.poster || enriched?.poster,
            posterShape: l.posterShape,
            background: l.background || enriched?.background,
            logo: l.logo || enriched?.logo,
            description: l.description,
            releaseInfo: l.releaseInfo || enriched?.releaseInfo,
            imdbRating: l.imdbRating,
            genres: l.genres,
          };
        });
    }

    if (filterText.trim()) {
      const q = filterText.trim().toLowerCase();
      base = base.filter((i) => i.name.toLowerCase().includes(q));
    }

    if (sort === 'title') {
      base = [...base].sort((a, b) => a.name.localeCompare(b.name));
    } else if (sort === 'rating') {
      base = [...base].sort((a, b) => Number(b.imdbRating || 0) - Number(a.imdbRating || 0));
    }

    return base;
  }, [tab, sort, filterText, library, watchProgress, watchedItems, getEnrichedMeta]);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      // Ignore
    }
  };

  return (
    <div className={`nuvio-page ${appearance.navLayout === 'TopBar' ? 'with-topbar' : ''}`}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16, marginBottom: 16 }}>
        <h1 className="nuvio-page-title">Library</h1>

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', width: 220 }}>
            <Search size={15} style={{ position: 'absolute', left: 12, top: 12, color: 'var(--text-muted)' }} />
            <input
              className="nuvio-input"
              style={{ height: 38, paddingLeft: 34, borderRadius: 12 }}
              placeholder="Filter library..."
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
            />
          </div>
          <select
            className="nuvio-input"
            aria-label="Sort library"
            style={{ width: 'auto', minWidth: 164, height: 38, borderRadius: 12, whiteSpace: 'nowrap' }}
            value={sort}
            onChange={(e) => setSort(e.target.value as 'added' | 'title' | 'rating')}
          >
            <option value="added">Recently Added</option>
            <option value="title">Title A–Z</option>
            <option value="rating">Highest Rated</option>
          </select>
          <button
            type="button"
            title="Fullscreen"
            aria-label="Fullscreen"
            onClick={() => void toggleFullscreen()}
            style={{
              width: 38,
              height: 38,
              borderRadius: 12,
              background: 'var(--bg-elevated)',
              border: '0.5px solid var(--border)',
              color: 'var(--text-primary)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Maximize2 size={16} />
          </button>
          <button
            type="button"
            title="Release Calendar"
            aria-label="Release Calendar"
            onClick={() => navigate('/calendar')}
            style={{
              width: 38,
              height: 38,
              borderRadius: 12,
              background: 'var(--bg-elevated)',
              border: '0.5px solid var(--border)',
              color: 'var(--text-primary)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <CalendarDays size={16} />
          </button>
        </div>
      </div>

      {/* Tabs matching desktop_library_clean.png */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 20 }}>
        {(
          [
            { id: 'all', label: 'Saved' },
            { id: 'movie', label: 'Movies' },
            { id: 'series', label: 'Series' },
            { id: 'progress', label: 'In Progress' },
            { id: 'watched', label: 'Watched' },
          ] as const
        ).map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              style={{
                height: 34,
                padding: '0 16px',
                borderRadius: 999,
                fontSize: 13,
                fontWeight: 600,
                background: active
                  ? 'color-mix(in srgb, var(--accent) 24%, transparent)'
                  : 'rgba(255,255,255,0.06)',
                border: active ? '1px solid var(--accent)' : '0.5px solid var(--border)',
                color: active ? '#FFFFFF' : 'var(--text-secondary)',
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {items.length === 0 ? (
        <div
          style={{
            padding: '22px 24px',
            borderRadius: 18,
            background: '#151517',
            border: '0.5px solid var(--border)',
            textAlign: 'left',
          }}
        >
          <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 4 }}>
            Your library is empty
          </div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            Saved titles will appear here after you tap Save on a details screen.
          </div>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 18 }}>
          {items.map((item) => (
            <PosterCard key={`${item.type}:${item.id}`} item={item} width={180} />
          ))}
        </div>
      )}
    </div>
  );
}
