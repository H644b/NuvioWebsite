import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Clock, Search as SearchIcon, Trash2, User, X } from 'lucide-react';
import { PosterCard } from '../components/home/PosterCard';
import { useNuvio } from '../context/NuvioContext';
import { addonSupportsResource, fetchAddonCatalog } from '../lib/addons';
import { searchTmdbPeople, type TmdbPerson } from '../lib/tmdb';
import type { MetaPreview } from '../types/nuvio';

const DISCOVER_GENRES = [
  'All',
  'Action',
  'Adventure',
  'Animation',
  'Comedy',
  'Crime',
  'Drama',
  'Fantasy',
  'Horror',
  'Sci-Fi',
  'Thriller',
];

export function SearchPage() {
  const navigate = useNavigate();
  const { addons, appearance, integrationSettings, searchHistory, addSearchHistory, clearSearchHistory } = useNuvio();
  const [query, setQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'movie' | 'series' | 'people'>('all');
  const [discoverType, setDiscoverType] = useState<'movie' | 'series'>('movie');
  const [discoverGenre, setDiscoverGenre] = useState<string>('All');
  const [discoverItems, setDiscoverItems] = useState<MetaPreview[]>([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);

  const [results, setResults] = useState<MetaPreview[]>([]);
  const [people, setPeople] = useState<TmdbPerson[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Load Discover Grid when query is empty (matching SearchScreen.kt)
  useEffect(() => {
    if (query.trim().length > 0) return;
    const catalogAddon = addons.find(
      (a) =>
        a.enabled &&
        a.manifest &&
        addonSupportsResource(a.manifest, 'catalog') &&
        a.manifest.catalogs?.some((c) => c.type === discoverType && !c.extra?.some((e) => e.isRequired)),
    );
    const catalog = catalogAddon?.manifest?.catalogs?.find(
      (c) => c.type === discoverType && !c.extra?.some((e) => e.isRequired),
    );
    if (!catalogAddon || !catalog) {
      setDiscoverItems([]);
      return;
    }

    let cancelled = false;
    setDiscoverLoading(true);
    fetchAddonCatalog(
      catalogAddon,
      discoverType,
      catalog.id,
      discoverGenre !== 'All' ? { genre: discoverGenre } : undefined,
    )
      .then((res) => {
        if (!cancelled) setDiscoverItems(res);
      })
      .finally(() => {
        if (!cancelled) setDiscoverLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [query, addons, discoverType, discoverGenre]);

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
  const isDiscoverMode = query.trim().length < 2;

  return (
    <div className={`nuvio-page ${appearance.navLayout === 'TopBar' ? 'with-topbar' : ''}`}>
      <div style={{ marginBottom: 22 }}>
        <h1 className="nuvio-page-title" style={{ marginBottom: 14 }}>
          {isDiscoverMode ? 'Discover' : 'Search'}
        </h1>

        <div style={{ position: 'relative', maxWidth: 880 }}>
          <SearchIcon size={18} style={{ position: 'absolute', left: 16, top: 15, color: 'var(--text-muted)' }} />
          <input
            ref={inputRef}
            className="nuvio-input"
            style={{ height: 48, paddingLeft: 44, paddingRight: 44, fontSize: 15 }}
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
      </div>

      {isDiscoverMode ? (
        <>
          {searchHistory.length > 0 && (
            <div style={{ marginBottom: 22 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>
                  <Clock size={13} /> Recent
                </div>
                <button type="button" className="nuvio-btn nuvio-btn-ghost" onClick={clearSearchHistory} style={{ height: 26, fontSize: 12 }}>
                  <Trash2 size={12} /> Clear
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

          {/* Discover Filters matching SearchScreen.kt */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 20 }}>
            <button
              type="button"
              className={`nuvio-pill ${discoverType === 'movie' ? 'active' : ''}`}
              onClick={() => setDiscoverType('movie')}
            >
              Movies
            </button>
            <button
              type="button"
              className={`nuvio-pill ${discoverType === 'series' ? 'active' : ''}`}
              onClick={() => setDiscoverType('series')}
            >
              Series
            </button>
            <span style={{ width: 1, height: 18, background: 'var(--border)', margin: '0 4px' }} />
            <div className="no-scrollbar" style={{ display: 'flex', gap: 8, overflowX: 'auto', flex: 1 }}>
              {DISCOVER_GENRES.map((g) => (
                <button
                  key={g}
                  type="button"
                  className={`nuvio-pill ${discoverGenre === g ? 'active' : ''}`}
                  onClick={() => setDiscoverGenre(g)}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>

          {discoverLoading ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(158px, 1fr))', gap: 18 }}>
              {Array.from({ length: 18 }).map((_, i) => (
                <div key={i}>
                  <div className="nuvio-skeleton" style={{ aspectRatio: '2/3', borderRadius: 12 }} />
                  <div className="nuvio-skeleton" style={{ height: 13, width: '75%', marginTop: 8 }} />
                </div>
              ))}
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(158px, 1fr))', gap: 18 }}>
              {discoverItems.map((item) => (
                <PosterCard key={`${item.type}:${item.id}`} item={item} width={158} />
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 8, marginBottom: 20, flexWrap: 'wrap' }}>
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

          {loading ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(158px, 1fr))', gap: 18 }}>
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i}>
                  <div className="nuvio-skeleton" style={{ aspectRatio: '2/3', borderRadius: 12 }} />
                  <div className="nuvio-skeleton" style={{ height: 13, width: '75%', marginTop: 8 }} />
                </div>
              ))}
            </div>
          ) : (
            <>
              {filterType !== 'people' && filteredItems.length > 0 && (
                <div style={{ marginBottom: 36 }}>
                  <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14 }}>
                    {filteredItems.length} title{filteredItems.length === 1 ? '' : 's'} found
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(158px, 1fr))', gap: 18 }}>
                    {filteredItems.map((item) => (
                      <PosterCard key={`${item.type}:${item.id}`} item={item} width={158} />
                    ))}
                  </div>
                </div>
              )}

              {(filterType === 'all' || filterType === 'people') && people.length > 0 && (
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

              {filteredItems.length === 0 && people.length === 0 && (
                <div style={{ textAlign: 'center', padding: '56px 16px', color: 'var(--text-muted)' }}>
                  No results found for "{query.trim()}".
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
