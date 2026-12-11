import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { PosterCard } from '../components/home/PosterCard';
import { useNuvio } from '../context/NuvioContext';
import { fetchAddonCatalog } from '../lib/addons';
import type { MetaPreview } from '../types/nuvio';

export function CatalogPage() {
  const navigate = useNavigate();
  const { addonUrl, type, catalogId } = useParams<{ addonUrl: string; type: string; catalogId: string }>();
  const { addons, appearance } = useNuvio();

  const decodedAddonUrl = decodeURIComponent(addonUrl || '');
  const decodedType = decodeURIComponent(type || 'movie');
  const decodedCatalogId = decodeURIComponent(catalogId || '');

  const addon = useMemo(
    () => addons.find((a) => a.manifestUrl === decodedAddonUrl),
    [addons, decodedAddonUrl],
  );
  const catalogDef = useMemo(
    () => addon?.manifest?.catalogs?.find((c) => c.id === decodedCatalogId && c.type === decodedType),
    [addon, decodedCatalogId, decodedType],
  );
  const genreOptions = useMemo(
    () => catalogDef?.extra?.find((e) => e.name === 'genre')?.options || [],
    [catalogDef],
  );

  const [selectedGenre, setSelectedGenre] = useState<string>('');
  const [items, setItems] = useState<MetaPreview[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const guardRef = useRef(false);
  const itemIdsRef = useRef<Set<string>>(new Set());
  const skipRef = useRef(0);

  useEffect(() => {
    if (!addon) return;
    let cancelled = false;
    guardRef.current = false;
    itemIdsRef.current = new Set();
    skipRef.current = 0;
    setItems([]);
    setHasMore(true);
    setLoading(true);
    fetchAddonCatalog(addon, decodedType, decodedCatalogId, selectedGenre ? { genre: selectedGenre } : undefined)
      .then((res) => {
        if (cancelled) return;
        const seen = new Set<string>();
        const unique = res.filter((item) => {
          const k = `${item.type}:${item.id}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        itemIdsRef.current = seen;
        skipRef.current = res.length;
        setItems(unique);
        setHasMore(res.length > 0);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [addon, decodedType, decodedCatalogId, selectedGenre]);

  const loadMore = useCallback(async () => {
    if (!addon || loading || loadingMore || !hasMore || guardRef.current) return;
    guardRef.current = true;
    setLoadingMore(true);
    try {
      const nextSkip = skipRef.current || items.length;
      const more = await fetchAddonCatalog(addon, decodedType, decodedCatalogId, {
        ...(selectedGenre ? { genre: selectedGenre } : {}),
        skip: nextSkip,
      });
      const fresh: MetaPreview[] = [];
      for (const item of more) {
        const k = `${item.type}:${item.id}`;
        if (!itemIdsRef.current.has(k)) {
          itemIdsRef.current.add(k);
          fresh.push(item);
        }
      }
      skipRef.current = nextSkip + more.length;
      if (fresh.length > 0) {
        setItems((prev) => [...prev, ...fresh]);
      }
      setHasMore(more.length > 0 && fresh.length > 0);
    } catch {
      setHasMore(false);
    } finally {
      guardRef.current = false;
      setLoadingMore(false);
    }
  }, [addon, loading, loadingMore, hasMore, items.length, decodedType, decodedCatalogId, selectedGenre]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || loading || !hasMore) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      { rootMargin: '500px 0px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [loading, hasMore, loadMore]);

  return (
    <div className={`nuvio-page ${appearance.navLayout === 'TopBar' ? 'with-topbar' : ''}`}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 20 }}>
        <button type="button" className="nuvio-btn nuvio-btn-glass" onClick={() => navigate(-1)}>
          <ArrowLeft size={16} /> Back
        </button>
        <div>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>
            {catalogDef?.name || decodedCatalogId}
          </h1>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'capitalize' }}>
            {decodedType} · {addon?.manifest?.name || 'Addon'}
          </div>
        </div>
      </div>

      {genreOptions.length > 0 && (
        <div className="no-scrollbar" style={{ display: 'flex', gap: 8, overflowX: 'auto', marginBottom: 22, paddingBottom: 4 }}>
          <button
            type="button"
            className={`nuvio-pill ${selectedGenre === '' ? 'active' : ''}`}
            onClick={() => setSelectedGenre('')}
          >
            All Genres
          </button>
          {genreOptions.map((g) => (
            <button
              key={g}
              type="button"
              className={`nuvio-pill ${selectedGenre === g ? 'active' : ''}`}
              onClick={() => setSelectedGenre(g)}
            >
              {g}
            </button>
          ))}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 18 }}>
        {items.map((item) => (
          <PosterCard key={`${item.type}:${item.id}`} item={item} width={180} />
        ))}
      </div>

      <div
        ref={sentinelRef}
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
        {(loading || loadingMore) && (
          <>
            <Loader2 size={16} className="spin" /> Loading titles...
          </>
        )}
      </div>
    </div>
  );
}
