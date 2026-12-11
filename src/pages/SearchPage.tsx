import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Clock, Loader2, Maximize2, Minimize2, Search as SearchIcon, Trash2, User, X } from 'lucide-react';
import { PosterCard } from '../components/home/PosterCard';
import { useNuvio } from '../context/NuvioContext';
import { addonSupportsResource, fetchAddonCatalog } from '../lib/addons';
import { searchTmdbPeople, type TmdbPerson } from '../lib/tmdb';
import type { ManagedAddon, MetaPreview } from '../types/nuvio';

const FALLBACK_GENRES = [
  'Action',
  'Adventure',
  'Animation',
  'Comedy',
  'Crime',
  'Documentary',
  'Drama',
  'Family',
  'Fantasy',
  'History',
  'Horror',
  'Music',
  'Mystery',
  'Romance',
  'Sci-Fi',
  'Thriller',
  'War',
  'Western',
];

function formatTypeName(t: string): string {
  const low = t.toLowerCase();
  if (low === 'movie') return 'Movies';
  if (low === 'series') return 'Series';
  return t.charAt(0).toUpperCase() + t.slice(1);
}

interface DiscoverCatalogOption {
  key: string;
  addon: ManagedAddon;
  addonName: string;
  type: string;
  catalogId: string;
  catalogName: string;
  genres: string[];
}

export function SearchPage() {
  const navigate = useNavigate();
  const { addons, appearance, integrationSettings, searchHistory, addSearchHistory, clearSearchHistory } = useNuvio();
  const [query, setQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'movie' | 'series' | 'people'>('all');
  const [discoverType, setDiscoverType] = useState<string>('movie');
  const [selectedCatalogKey, setSelectedCatalogKey] = useState<string>('');
  const [discoverGenre, setDiscoverGenre] = useState<string>('All Genres');
  const [discoverItems, setDiscoverItems] = useState<MetaPreview[]>([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverLoadingMore, setDiscoverLoadingMore] = useState(false);
  const [discoverHasMore, setDiscoverHasMore] = useState(true);

  const [results, setResults] = useState<MetaPreview[]>([]);
  const [people, setPeople] = useState<TmdbPerson[]>([]);
  const [loading, setLoading] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const loadingMoreGuardRef = useRef(false);
  const discoverIdsRef = useRef<Set<string>>(new Set());
  const discoverSkipRef = useRef(0);

  useEffect(() => {
    inputRef.current?.focus();
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      // Ignore
    }
  };

  const discoverCatalogs = useMemo<DiscoverCatalogOption[]>(() => {
    const out: DiscoverCatalogOption[] = [];
    for (const addon of addons) {
      if (!addon.enabled || !addon.manifest) continue;
      if (!addonSupportsResource(addon.manifest, 'catalog')) continue;
      const addonName = addon.userSetName || addon.manifest.name;
      for (const cat of addon.manifest.catalogs || []) {
        if (cat.extra?.some((e) => e.isRequired)) continue;
        const genreExtra = cat.extra?.find((e) => e.name === 'genre');
        out.push({
          key: `${addon.manifestUrl}::${cat.type}::${cat.id}`,
          addon,
          addonName,
          type: cat.type,
          catalogId: cat.id,
          catalogName: cat.name || cat.id,
          genres: genreExtra?.options?.length ? genreExtra.options : FALLBACK_GENRES,
        });
      }
    }
    return out;
  }, [addons]);

  const availableTypes = useMemo(() => {
    const set = new Set<string>();
    for (const c of discoverCatalogs) set.add(c.type);
    const arr = Array.from(set);
    return arr.length > 0 ? arr : ['movie', 'series'];
  }, [discoverCatalogs]);

  useEffect(() => {
    if (!availableTypes.includes(discoverType)) {
      setDiscoverType(availableTypes[0] || 'movie');
    }
  }, [availableTypes, discoverType]);

  const catalogsForType = useMemo(
    () => discoverCatalogs.filter((c) => c.type === discoverType),
    [discoverCatalogs, discoverType],
  );

  useEffect(() => {
    if (catalogsForType.length === 0) {
      setSelectedCatalogKey('');
      return;
    }
    if (!catalogsForType.some((c) => c.key === selectedCatalogKey)) {
      setSelectedCatalogKey(catalogsForType[0].key);
      setDiscoverGenre('All Genres');
    }
  }, [catalogsForType, selectedCatalogKey]);

  const activeCatalog = useMemo(
    () => catalogsForType.find((c) => c.key === selectedCatalogKey) || catalogsForType[0],
    [catalogsForType, selectedCatalogKey],
  );

  // Initial Discover Page Load
  useEffect(() => {
    if (query.trim().length > 0 || !activeCatalog) {
      if (!activeCatalog) setDiscoverItems([]);
      return;
    }

    let cancelled = false;
    loadingMoreGuardRef.current = false;
    discoverIdsRef.current = new Set();
    discoverSkipRef.current = 0;
    setDiscoverItems([]);
    setDiscoverHasMore(true);
    setDiscoverLoading(true);
    fetchAddonCatalog(
      activeCatalog.addon,
      activeCatalog.type,
      activeCatalog.catalogId,
      discoverGenre !== 'All Genres' ? { genre: discoverGenre } : undefined,
    )
      .then((res) => {
        if (!cancelled) {
          const seen = new Set<string>();
          const unique = res.filter((item) => {
            const k = `${item.type}:${item.id}`;
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
          });
          discoverIdsRef.current = seen;
          discoverSkipRef.current = res.length;
          setDiscoverItems(unique);
          setDiscoverHasMore(res.length > 0);
        }
      })
      .finally(() => {
        if (!cancelled) setDiscoverLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [query, activeCatalog, discoverGenre]);

  const loadMoreDiscover = useCallback(async () => {
    if (
      loadingMoreGuardRef.current ||
      discoverLoading ||
      discoverLoadingMore ||
      !discoverHasMore ||
      !activeCatalog ||
      query.trim().length >= 2
    ) {
      return;
    }

    loadingMoreGuardRef.current = true;
    setDiscoverLoadingMore(true);
    try {
      const nextSkip = discoverSkipRef.current || discoverItems.length;
      const more = await fetchAddonCatalog(activeCatalog.addon, activeCatalog.type, activeCatalog.catalogId, {
        ...(discoverGenre !== 'All Genres' ? { genre: discoverGenre } : {}),
        skip: nextSkip,
      });

      const fresh: MetaPreview[] = [];
      for (const item of more) {
        const k = `${item.type}:${item.id}`;
        if (!discoverIdsRef.current.has(k)) {
          discoverIdsRef.current.add(k);
          fresh.push(item);
        }
      }
      discoverSkipRef.current = nextSkip + more.length;
      if (fresh.length > 0) {
        setDiscoverItems((prev) => [...prev, ...fresh]);
      }
      setDiscoverHasMore(more.length > 0 && fresh.length > 0);
    } catch {
      setDiscoverHasMore(false);
    } finally {
      loadingMoreGuardRef.current = false;
      setDiscoverLoadingMore(false);
    }
  }, [
    discoverLoading,
    discoverLoadingMore,
    discoverHasMore,
    activeCatalog,
    query,
    discoverItems.length,
    discoverGenre,
  ]);

  // Infinite scroll IntersectionObserver for Discover
  useEffect(() => {
    const sentinel = loadMoreRef.current;
    if (!sentinel || query.trim().length >= 2 || discoverLoading || !discoverHasMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void loadMoreDiscover();
        }
      },
      { rootMargin: '500px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [query, discoverLoading, discoverHasMore, loadMoreDiscover]);

  // Search query with cross-addon deduplication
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
        const searchableCatalogs: Array<{ addon: ManagedAddon; type: string; catalogId: string }> = [];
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

        const seenIds = new Set<string>();
        const seenTitles = new Set<string>();
        const merged: MetaPreview[] = [];
        for (const r of catResults) {
          if (r.status === 'fulfilled') {
            for (const item of r.value) {
              const idKey = `${item.type}:${item.id}`;
              const normTitle = `${item.type}:${item.name.trim().toLowerCase()}:${item.year || ''}`;
              if (!seenIds.has(idKey) && !seenTitles.has(normTitle)) {
                seenIds.add(idKey);
                seenTitles.add(normTitle);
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
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <h1 className="nuvio-page-title">Search</h1>
        <button
          type="button"
          onClick={() => void toggleFullscreen()}
          aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
          style={{
            width: 38,
            height: 38,
            borderRadius: 999,
            color: 'var(--text-secondary)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
        </button>
      </div>

      <div style={{ position: 'relative', marginBottom: 24 }}>
        <SearchIcon size={18} style={{ position: 'absolute', left: 16, top: 16, color: 'var(--text-muted)' }} />
        <input
          ref={inputRef}
          className="nuvio-input"
          style={{
            height: 50,
            paddingLeft: 44,
            paddingRight: 44,
            fontSize: 15,
            borderRadius: 14,
            background: '#171719',
          }}
          placeholder="Search movies, shows..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            style={{ position: 'absolute', right: 14, top: 15, color: 'var(--text-muted)' }}
          >
            <X size={18} />
          </button>
        )}
      </div>

      {isDiscoverMode ? (
        <>
          {searchHistory.length > 0 && (
            <div style={{ marginBottom: 20 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>
                  <Clock size={13} /> Recent
                </div>
                <button type="button" className="nuvio-btn nuvio-btn-ghost" onClick={clearSearchHistory} style={{ height: 24, fontSize: 12 }}>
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

          <h2 style={{ margin: '0 0 12px', fontSize: 24, fontWeight: 700, color: 'var(--text-primary)' }}>
            Discover
          </h2>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
            <select
              className="nuvio-input"
              aria-label="Media type"
              value={discoverType}
              onChange={(e) => setDiscoverType(e.target.value)}
              style={{
                width: 'auto',
                minWidth: 112,
                height: 36,
                padding: '0 14px',
                borderRadius: 12,
                fontSize: 13.5,
                fontWeight: 600,
                background: '#171719',
              }}
            >
              {availableTypes.map((t) => (
                <option key={t} value={t}>
                  {formatTypeName(t)}
                </option>
              ))}
            </select>

            {catalogsForType.length > 0 && (
              <select
                className="nuvio-input"
                aria-label="Catalog"
                value={activeCatalog?.key || ''}
                onChange={(e) => setSelectedCatalogKey(e.target.value)}
                style={{
                  width: 'auto',
                  minWidth: 150,
                  height: 36,
                  padding: '0 14px',
                  borderRadius: 12,
                  fontSize: 13.5,
                  fontWeight: 600,
                  background: '#171719',
                }}
              >
                {catalogsForType.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.catalogName}
                  </option>
                ))}
              </select>
            )}

            <select
              className="nuvio-input"
              aria-label="Genre"
              value={discoverGenre}
              onChange={(e) => setDiscoverGenre(e.target.value)}
              style={{
                width: 'auto',
                minWidth: 124,
                height: 36,
                padding: '0 14px',
                borderRadius: 12,
                fontSize: 13.5,
                fontWeight: 600,
                background: '#171719',
              }}
            >
              <option value="All Genres">All Genres</option>
              {(activeCatalog?.genres || FALLBACK_GENRES).map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>

          {activeCatalog && (
            <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14 }}>
              {`${activeCatalog.addonName} • ${formatTypeName(activeCatalog.type)}`}
            </div>
          )}

          {discoverLoading ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 18 }}>
              {Array.from({ length: 18 }).map((_, i) => (
                <div key={i}>
                  <div className="nuvio-skeleton" style={{ aspectRatio: '0.675', borderRadius: 12 }} />
                  <div className="nuvio-skeleton" style={{ height: 13, width: '75%', marginTop: 8 }} />
                </div>
              ))}
            </div>
          ) : (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 18 }}>
                {discoverItems.map((item) => (
                  <PosterCard key={`${item.type}:${item.id}`} item={item} width={180} />
                ))}
              </div>

              <div
                ref={loadMoreRef}
                style={{
                  height: 64,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--text-muted)',
                  fontSize: 13,
                  gap: 8,
                }}
              >
                {discoverLoadingMore && (
                  <>
                    <Loader2 size={16} className="spin" /> Loading more titles...
                  </>
                )}
              </div>
            </>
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
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 18 }}>
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i}>
                  <div className="nuvio-skeleton" style={{ aspectRatio: '0.675', borderRadius: 12 }} />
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
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 18 }}>
                    {filteredItems.map((item) => (
                      <PosterCard key={`${item.type}:${item.id}`} item={item} width={180} />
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
                  No results found for &quot;{query.trim()}&quot;.
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
