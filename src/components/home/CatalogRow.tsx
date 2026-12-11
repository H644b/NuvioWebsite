import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import type { MetaPreview } from '../../types/nuvio';
import { PosterCard } from './PosterCard';

export function CatalogRow({
  title,
  items,
  loading,
  seeAllTo,
}: {
  title: string;
  items: MetaPreview[];
  loading?: boolean;
  seeAllTo?: string;
}) {
  const railRef = useRef<HTMLDivElement>(null);

  if (!loading && items.length === 0) return null;

  return (
    <section style={{ marginBottom: 28, position: 'relative' }}>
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
        <h2
          style={{
            margin: 0,
            fontSize: 21,
            lineHeight: '26px',
            fontWeight: 700,
            letterSpacing: '-0.02em',
            color: 'var(--text-primary)',
          }}
        >
          {title}
        </h2>

        {seeAllTo && (
          <Link
            to={seeAllTo}
            aria-label={`See all ${title}`}
            title={`See all ${title}`}
            style={{
              width: 32,
              height: 32,
              borderRadius: 999,
              background: 'rgba(255, 255, 255, 0.08)',
              color: 'var(--text-secondary)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'background-color 150ms ease, color 150ms ease',
            }}
          >
            <ChevronRight size={16} />
          </Link>
        )}
      </div>

      <div
        ref={railRef}
        className="no-scrollbar"
        style={{
          display: 'flex',
          gap: 16,
          overflowX: 'auto',
          padding: '4px 44px 8px',
        }}
      >
        {loading && items.length === 0
          ? Array.from({ length: 8 }).map((_, i) => (
              <div key={i} style={{ width: 180, flexShrink: 0 }}>
                <div className="nuvio-skeleton" style={{ width: 180, height: 266, borderRadius: 12 }} />
                <div className="nuvio-skeleton" style={{ width: '78%', height: 13, marginTop: 8 }} />
              </div>
            ))
          : items.slice(0, 24).map((item) => <PosterCard key={`${item.type}:${item.id}`} item={item} />)}
      </div>
    </section>
  );
}
