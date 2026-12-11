import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bookmark, CalendarDays, Check, Search } from 'lucide-react';
import { PosterCard } from '../components/home/PosterCard';
import { useNuvio } from '../context/NuvioContext';
import type { MetaPreview } from '../types/nuvio';

export function LibraryPage() {
  const navigate = useNavigate();
  const { appearance, library, watchProgress, watchedItems } = useNuvio();
  const [tab, setTab] = useState<'all' | 'movie' | 'series' | 'progress' | 'watched'>('all');
  const [sort, setSort] = useState<'added' | 'title' | 'rating'>('added');
  const [filterText, setFilterText] = useState('');

  const items = useMemo<MetaPreview[]>(() => {
    let base: MetaPreview[] = [];
    if (tab === 'progress') {
      base = watchProgress.map((p) => ({
        id: p.contentId,
        type: p.contentType,
        name: p.title || p.contentId,
        poster: p.poster,
        background: p.background,
      }));
    } else if (tab === 'watched') {
      const seen = new Set<string>();
      base = watchedItems
        .filter((w) => {
          if (seen.has(w.id)) return false;
          seen.add(w.id);
          return true;
        })
        .map((w) => {
          const libMatch = library.find((l) => l.contentId === w.id);
          return {
            id: w.id,
            type: w.type,
            name: libMatch?.name || w.name || w.id,
            poster: libMatch?.poster,
            background: libMatch?.background,
            imdbRating: libMatch?.imdbRating,
            releaseInfo: libMatch?.releaseInfo,
          };
        });
    } else {
      base = library
        .filter((l) => tab === 'all' || l.contentType === tab)
        .map((l) => ({
          id: l.contentId,
          type: l.contentType,
          name: l.name,
          poster: l.poster,
          posterShape: l.posterShape,
          background: l.background,
          logo: l.logo,
          description: l.description,
          releaseInfo: l.releaseInfo,
          imdbRating: l.imdbRating,
          genres: l.genres,
        }));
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
  }, [tab, sort, filterText, library, watchProgress, watchedItems]);

  return (
    <div className={`nuvio-page ${appearance.navLayout === 'TopBar' ? 'with-topbar' : ''}`}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16, marginBottom: 22 }}>
        <h1 className="nuvio-page-title">Library</h1>

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', width: 220 }}>
            <Search size={15} style={{ position: 'absolute', left: 12, top: 13, color: 'var(--text-muted)' }} />
            <input
              className="nuvio-input"
              style={{ height: 40, paddingLeft: 34 }}
              placeholder="Filter library..."
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
            />
          </div>
          <select
            className="nuvio-input"
            style={{ width: 150, height: 40 }}
            value={sort}
            onChange={(e) => setSort(e.target.value as 'added' | 'title' | 'rating')}
          >
            <option value="added">Recently Added</option>
            <option value="title">Title A–Z</option>
            <option value="rating">Highest Rated</option>
          </select>
          <button
            type="button"
            title="Release Calendar"
            aria-label="Release Calendar"
            onClick={() => navigate('/calendar')}
            style={{
              width: 40,
              height: 40,
              borderRadius: 12,
              background: 'var(--bg-elevated)',
              border: '0.5px solid var(--border)',
              color: 'var(--text-primary)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <CalendarDays size={18} />
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 24 }}>
        {(
          [
            { id: 'all', label: 'All Saved' },
            { id: 'movie', label: 'Movies' },
            { id: 'series', label: 'Series' },
            { id: 'progress', label: 'In Progress' },
            { id: 'watched', label: 'Watched' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            className={`nuvio-pill ${tab === t.id ? 'active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.id === 'watched' && <Check size={13} />}
            {t.label}
          </button>
        ))}
      </div>

      {items.length === 0 ? (
        <div className="nuvio-card" style={{ padding: 48, textAlign: 'center', color: 'var(--text-muted)' }}>
          <Bookmark size={36} style={{ marginBottom: 12, color: 'var(--accent)' }} />
          <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 6 }}>
            Nothing here yet
          </div>
          <div style={{ fontSize: 13 }}>
            Bookmark movies or series from Home or Details to keep them synced in your Library.
          </div>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(158px, 1fr))', gap: 18 }}>
          {items.map((item) => (
            <PosterCard key={`${item.type}:${item.id}`} item={item} />
          ))}
        </div>
      )}
    </div>
  );
}
