import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Clock, Search as SearchIcon, Trash2, User, X } from 'lucide-react';
import { PosterCard } from '../components/home/PosterCard';
import { useNuvio } from '../context/NuvioContext';
import { addonSupportsResource, fetchAddonCatalog } from '../lib/addons';
import { searchTmdbPeople, type TmdbPerson } from '../lib/tmdb';
import type { MetaPreview } from '../types/nuvio';

export function SearchPage() {
  const navigate = useNavigate();
  const { addons, appearance, integrationSettings, searchHistory, addSearchHistory, clearSearchHistory } = useNuvio();
  const [query, setQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'movie' | 'series' | 'people'>('all');
  const [results, setResults] = useState<MetaPreview[]>([]);
  const [people, setPeople] = useState<TmdbPerson[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setPeople([]);
      setLoading(false);
      return;
    }

    const timer = window.setTimeout(async () => {
      setLoading(true);
      addSearchHistory(trimmed);
      try {
        const searchableCatalogs: Array<{ addon: (typeof addons)[number]; type: string; catalogId: string }> = [];
        for (const addon of addons) {
          if (!addon.enabled || !addon.manifest) continue;
          if (!addonSupportsResource(addon.manifest, 'catalog')) continue;
          for (const cat of addon.manifest.catalogs || []) {
            if (cat.extra?.some((e) => e.name === 'search')) {
              searchableCatalogs.push({ addon, type: cat.type, catalogId: cat.id });
            }
          }
        }

        const [catResults, peopleRes] = await Promise.all([
          Promise.allSettled(
            searchableCatalogs.map((c) => fetchAddonCatalog(c.addon, c.type, c.catalogId, { search: trimmed })),
          ),
          searchTmdbPeople(trimmed, integrationSettings.tmdbApiKey),
        ]);

        const seen = new Set<string>();
        const merged: MetaPreview[] = [];
        for (const r of catResults) {
          if (r.status === 'fulfilled') {
            for (const item of r.value) {
              const key = `${item.type}:${item.id}`;
              if (!seen.has(key)) {
                seen.add(key);
                merged.push(item);
              }
            }
          }
        }
        setResults(merged);
        setPeople(peopleRes);
      } finally {
        setLoading(false);
      }
    }, 320);

    return () => window.clearTimeout(timer);
  }, [query, addons, integrationSettings.tmdbApiKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const filteredItems = results.filter((r) => filterType === 'all' || r.type === filterType);

  return (
    <div className={`nuvio-page ${appearance.navLayout === 'TopBar' ? 'with-topbar' : ''}`}>
      <div style={{ maxWidth: 820, margin: '0 auto 28px' }}>
        <h1 style={{ margin: '0 0 18px', fontSize: 28, fontWeight: 700, letterSpacing: '-0.02em' }}>Search</h1>

        <div style={{ position: 'relative' }}>
          <SearchIcon size={18} style={{ position: 'absolute', left: 16, top: 15, color: 'var(--text-muted)' }} />
          <input
            ref={inputRef}
            className="nuvio-input"
            style={{ height: 48, paddingLeft: 44, paddingRight: 44, fontSize: 15, borderRadius: 16 }}
            placeholder="Search movies, series, cast & crew..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              style={{ position: 'absolute', right: 14, top: 14, color: 'var(--text-muted)' }}
            >
              <X size={18} />
            </button>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
          {(['all', 'movie', 'series', 'people'] as const).map((t) => (
            <button
              key={t}
              type="button"
              className={`nuvio-pill ${filterType === t ? 'active' : ''}`}
              onClick={() => setFilterType(t)}
            >
              {t === 'all' ? 'All' : t === 'movie' ? 'Movies' : t === 'series' ? 'Series' : 'People'}
            </button>
          ))}
        </div>
      </div>

      {!query.trim() && searchHistory.length > 0 && (
        <div style={{ maxWidth: 820, margin: '0 auto 28px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--text-muted)' }}>
              <Clock size={14} /> Recent Searches
            </div>
            <button type="button" className="nuvio-btn nuvio-btn-ghost" onClick={clearSearchHistory} style={{ height: 28, fontSize: 12 }}>
              <Trash2 size={13} /> Clear
            </button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {searchHistory.map((h) => (
              <button key={h} type="button" className="nuvio-pill" onClick={() => setQuery(h)}>
                {h}
              </button>
            ))}
          </div>
        </div>
      )}

      {loading && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(164px, 1fr))', gap: 18 }}>
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i}>
              <div className="nuvio-skeleton" style={{ aspectRatio: '2/3', borderRadius: 14 }} />
              <div className="nuvio-skeleton" style={{ height: 14, width: '75%', marginTop: 8 }} />
            </div>
          ))}
        </div>
      )}

      {!loading && filterType !== 'people' && filteredItems.length > 0 && (
        <div style={{ marginBottom: 36 }}>
          <div style={{ fontSize: 14, color: 'var(--text-muted)', marginBottom: 14 }}>
            {filteredItems.length} title{filteredItems.length === 1 ? '' : 's'} found
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(164px, 1fr))', gap: 20 }}>
            {filteredItems.map((item) => (
              <PosterCard key={`${item.type}:${item.id}`} item={item} width={164} />
            ))}
          </div>
        </div>
      )}

      {!loading && (filterType === 'all' || filterType === 'people') && people.length > 0 && (
        <div>
          <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 14 }}>People</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 16 }}>
            {people.map((person) => (
              <button
                key={person.id}
                type="button"
                className="nuvio-card"
                onClick={() => navigate(`/person/${person.id}`)}
                style={{
                  padding: 14,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 10,
                  textAlign: 'center',
                }}
              >
                {person.profile_path ? (
                  <img
                    src={person.profile_path}
                    alt={person.name}
                    style={{ width: 76, height: 76, borderRadius: 99, objectFit: 'cover' }}
                  />
                ) : (
                  <div
                    style={{
                      width: 76,
                      height: 76,
                      borderRadius: 99,
                      background: 'rgba(255,255,255,0.08)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <User size={28} />
                  </div>
                )}
                <div style={{ fontSize: 13, fontWeight: 600 }}>{person.name}</div>
                {person.known_for_department && (
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{person.known_for_department}</div>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {!loading && query.trim().length >= 2 && filteredItems.length === 0 && people.length === 0 && (
        <div style={{ textAlign: 'center', padding: '56px 16px', color: 'var(--text-muted)' }}>
          No results found for "{query.trim()}".
        </div>
      )}
    </div>
  );
}
