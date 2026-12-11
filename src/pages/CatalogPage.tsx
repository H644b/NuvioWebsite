import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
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
  const [skip, setSkip] = useState(0);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(true);

  useEffect(() => {
    if (!addon) return;
    setLoading(true);
    setSkip(0);
    fetchAddonCatalog(addon, decodedType, decodedCatalogId, selectedGenre ? { genre: selectedGenre } : undefined)
      .then((res) => {
        setItems(res);
        setHasMore(res.length >= 20);
      })
      .finally(() => setLoading(false));
  }, [addon, decodedType, decodedCatalogId, selectedGenre]);

  const loadMore = async () => {
    if (!addon || loading) return;
    const nextSkip = items.length;
    setLoading(true);
    try {
      const more = await fetchAddonCatalog(addon, decodedType, decodedCatalogId, {
        ...(selectedGenre ? { genre: selectedGenre } : {}),
        skip: nextSkip,
      });
      setItems((prev) => [...prev, ...more]);
      setSkip(nextSkip);
      setHasMore(more.length >= 20);
    } finally {
      setLoading(false);
    }
  };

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

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(164px, 1fr))', gap: 20 }}>
        {items.map((item, idx) => (
          <PosterCard key={`${item.id}-${idx}-${skip}`} item={item} width={164} />
        ))}
      </div>

      {hasMore && items.length > 0 && (
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 32 }}>
          <button type="button" className="nuvio-btn nuvio-btn-glass" onClick={() => void loadMore()} disabled={loading}>
            {loading ? 'Loading...' : 'Load More'}
          </button>
        </div>
      )}
    </div>
  );
}
