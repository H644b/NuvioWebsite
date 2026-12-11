import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { MetaPreview } from '../../types/nuvio';
import { PosterCard } from './PosterCard';

export function CatalogRow({
  title,
  subtitle,
  items,
  loading,
  seeAllTo,
}: {
  title: string;
  subtitle?: string;
  items: MetaPreview[];
  loading?: boolean;
  seeAllTo?: string;
}) {
  const railRef = useRef<HTMLDivElement>(null);

  const scrollBy = (dir: -1 | 1) => {
    const el = railRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(420, el.clientWidth * 0.78), behavior: 'smooth' });
  };

  if (!loading && items.length === 0) return null;

  return (
    <section style={{ marginBottom: 32 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 36px',
          marginBottom: 14,
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 19, fontWeight: 700, letterSpacing: '-0.015em' }}>{title}</h2>
          {subtitle && (
            <span style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'capitalize' }}>
              {subtitle}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {seeAllTo && (
            <Link
              to={seeAllTo}
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: 'var(--text-secondary)',
                marginRight: 4,
              }}
            >
              See All
            </Link>
          )}
          <button
            type="button"
            aria-label={`Scroll ${title} left`}
            className="nuvio-btn nuvio-btn-glass"
            style={{ width: 32, height: 32, padding: 0 }}
            onClick={() => scrollBy(-1)}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            aria-label={`Scroll ${title} right`}
            className="nuvio-btn nuvio-btn-glass"
            style={{ width: 32, height: 32, padding: 0 }}
            onClick={() => scrollBy(1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div
        ref={railRef}
        className="no-scrollbar"
        style={{
          display: 'flex',
          gap: 16,
          overflowX: 'auto',
          padding: '4px 36px 8px',
        }}
      >
        {loading && items.length === 0
          ? Array.from({ length: 8 }).map((_, i) => (
              <div key={i} style={{ width: 164, flexShrink: 0 }}>
                <div className="nuvio-skeleton" style={{ width: 164, height: 246, borderRadius: 14 }} />
                <div className="nuvio-skeleton" style={{ width: '80%', height: 13, marginTop: 8 }} />
              </div>
            ))
          : items.slice(0, 24).map((item) => <PosterCard key={`${item.type}:${item.id}`} item={item} />)}
      </div>
    </section>
  );
}
