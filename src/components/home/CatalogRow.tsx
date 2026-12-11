import { useRef, useState } from 'react';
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
  const [hovered, setHovered] = useState(false);

  const scrollBy = (dir: -1 | 1) => {
    const el = railRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(420, el.clientWidth * 0.78), behavior: 'smooth' });
  };

  if (!loading && items.length === 0) return null;

  return (
    <section
      style={{ marginBottom: 30, position: 'relative' }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 44px',
          marginBottom: 12,
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 22, lineHeight: '26px', fontWeight: 700, letterSpacing: '-0.02em' }}>
            {title}
          </h2>
          {subtitle && (
            <span style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'capitalize' }}>
              {subtitle}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              opacity: hovered ? 1 : 0,
              transition: 'opacity 160ms ease',
            }}
          >
            <button
              type="button"
              aria-label={`Scroll ${title} left`}
              className="nuvio-btn nuvio-btn-glass"
              style={{ width: 30, height: 30, padding: 0, borderRadius: 999 }}
              onClick={() => scrollBy(-1)}
            >
              <ChevronLeft size={15} />
            </button>
            <button
              type="button"
              aria-label={`Scroll ${title} right`}
              className="nuvio-btn nuvio-btn-glass"
              style={{ width: 30, height: 30, padding: 0, borderRadius: 999 }}
              onClick={() => scrollBy(1)}
            >
              <ChevronRight size={15} />
            </button>
          </div>

          {seeAllTo && (
            <Link
              to={seeAllTo}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 2,
                fontSize: 13,
                fontWeight: 600,
                color: 'var(--text-muted)',
              }}
            >
              See All <ChevronRight size={14} />
            </Link>
          )}
        </div>
      </div>

      <div
        ref={railRef}
        className="no-scrollbar"
        style={{
          display: 'flex',
          gap: 14,
          overflowX: 'auto',
          padding: '4px 44px 8px',
        }}
      >
        {loading && items.length === 0
          ? Array.from({ length: 8 }).map((_, i) => (
              <div key={i} style={{ width: 158, flexShrink: 0 }}>
                <div className="nuvio-skeleton" style={{ width: 158, height: 237, borderRadius: 12 }} />
                <div className="nuvio-skeleton" style={{ width: '78%', height: 13, marginTop: 8 }} />
              </div>
            ))
          : items.slice(0, 24).map((item) => <PosterCard key={`${item.type}:${item.id}`} item={item} />)}
      </div>
    </section>
  );
}
