import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check } from 'lucide-react';
import { useNuvio } from '../../context/NuvioContext';
import type { MetaPreview } from '../../types/nuvio';

export function PosterCard({
  item,
  width = 158,
}: {
  item: MetaPreview;
  width?: number;
}) {
  const navigate = useNavigate();
  const { isWatched } = useNuvio();
  const [imgFailed, setImgFailed] = useState(false);
  const watched = isWatched(item.id);

  const openDetails = () => {
    navigate(`/details/${encodeURIComponent(item.type)}/${encodeURIComponent(item.id)}`, {
      state: { preview: item },
    });
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={openDetails}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') openDetails();
      }}
      style={{
        width,
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        cursor: 'pointer',
        outline: 'none',
      }}
    >
      <div
        style={{
          position: 'relative',
          width: '100%',
          aspectRatio: item.posterShape === 'LANDSCAPE' ? '16 / 9' : item.posterShape === 'SQUARE' ? '1 / 1' : '2 / 3',
          borderRadius: 'var(--radius-poster)',
          overflow: 'hidden',
          background: 'var(--bg-elevated)',
          boxShadow: '0 8px 22px rgba(0, 0, 0, 0.35)',
          transition: 'transform 200ms var(--ease-nuvio), box-shadow 200ms var(--ease-nuvio)',
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.transform = 'scale(1.035)';
          e.currentTarget.style.boxShadow = '0 16px 34px rgba(0, 0, 0, 0.58)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.transform = 'none';
          e.currentTarget.style.boxShadow = '0 8px 22px rgba(0, 0, 0, 0.35)';
        }}
      >
        {item.poster && !imgFailed ? (
          <img
            src={item.poster}
            alt={item.name}
            loading="lazy"
            onError={() => setImgFailed(true)}
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          />
        ) : (
          <div
            style={{
              width: '100%',
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 14,
              textAlign: 'center',
              fontSize: 13,
              fontWeight: 600,
              color: 'var(--text-muted)',
              background: 'var(--bg-elevated)',
            }}
          >
            {item.name}
          </div>
        )}

        {watched && (
          <div
            title="Watched"
            style={{
              position: 'absolute',
              bottom: 8,
              right: 8,
              width: 22,
              height: 22,
              borderRadius: 99,
              background: 'var(--success)',
              color: '#08150E',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 2px 8px rgba(0,0,0,0.45)',
            }}
          >
            <Check size={13} strokeWidth={3} />
          </div>
        )}
      </div>

      <div style={{ padding: '0 2px' }}>
        <div
          style={{
            fontSize: 13.5,
            lineHeight: '18px',
            fontWeight: 600,
            color: 'var(--text-primary)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {item.name}
        </div>
        {(item.releaseInfo || item.year) && (
          <div style={{ fontSize: 12, lineHeight: '15px', color: 'var(--text-muted)', marginTop: 2 }}>
            {item.releaseInfo || item.year}
          </div>
        )}
      </div>
    </div>
  );
}
