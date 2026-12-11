import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bookmark, Check, Star } from 'lucide-react';
import { useNuvio } from '../../context/NuvioContext';
import type { MetaPreview } from '../../types/nuvio';

export function PosterCard({
  item,
  width = 164,
}: {
  item: MetaPreview;
  width?: number;
}) {
  const navigate = useNavigate();
  const { isInLibrary, isWatched, toggleLibrary } = useNuvio();
  const [imgFailed, setImgFailed] = useState(false);
  const inLibrary = isInLibrary(item.id, item.type);
  const watched = isWatched(item.id);

  const openDetails = () => {
    navigate(`/details/${encodeURIComponent(item.type)}/${encodeURIComponent(item.id)}`, {
      state: { preview: item },
    });
  };

  return (
    <div
      style={{
        width,
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        cursor: 'pointer',
      }}
      onClick={openDetails}
    >
      <div
        className="nuvio-poster-frame"
        style={{
          position: 'relative',
          width: '100%',
          aspectRatio: item.posterShape === 'LANDSCAPE' ? '16 / 9' : item.posterShape === 'SQUARE' ? '1 / 1' : '2 / 3',
          borderRadius: 14,
          overflow: 'hidden',
          background: 'var(--bg-card)',
          border: '1px solid var(--border)',
          boxShadow: '0 10px 26px rgba(0, 0, 0, 0.38)',
          transition: 'transform 220ms var(--ease-nuvio), border-color 220ms var(--ease-nuvio), box-shadow 220ms var(--ease-nuvio)',
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.transform = 'translateY(-4px) scale(1.02)';
          e.currentTarget.style.borderColor = 'rgba(255,255,255,0.28)';
          e.currentTarget.style.boxShadow = '0 18px 38px rgba(0,0,0,0.6)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.transform = 'none';
          e.currentTarget.style.borderColor = 'var(--border)';
          e.currentTarget.style.boxShadow = '0 10px 26px rgba(0,0,0,0.38)';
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
              background: 'linear-gradient(160deg, rgba(255,255,255,0.06), rgba(255,255,255,0.01))',
            }}
          >
            {item.name}
          </div>
        )}

        {item.imdbRating && Number(item.imdbRating) > 0 && (
          <div
            style={{
              position: 'absolute',
              top: 8,
              left: 8,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '3px 7px',
              borderRadius: 8,
              background: 'rgba(10, 10, 12, 0.78)',
              backdropFilter: 'blur(8px)',
              fontSize: 11,
              fontWeight: 700,
              color: '#FFD45C',
            }}
          >
            <Star size={11} fill="#FFD45C" strokeWidth={0} />
            {Number(item.imdbRating).toFixed(1)}
          </div>
        )}

        {watched && (
          <div
            title="Watched"
            style={{
              position: 'absolute',
              bottom: 8,
              left: 8,
              width: 24,
              height: 24,
              borderRadius: 99,
              background: 'var(--success)',
              color: '#08150E',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Check size={14} strokeWidth={3} />
          </div>
        )}

        <button
          type="button"
          title={inLibrary ? 'Remove from Library' : 'Add to Library'}
          onClick={(e) => {
            e.stopPropagation();
            toggleLibrary(item);
          }}
          style={{
            position: 'absolute',
            top: 8,
            right: 8,
            width: 28,
            height: 28,
            borderRadius: 99,
            background: inLibrary ? 'var(--accent)' : 'rgba(10, 10, 12, 0.72)',
            color: inLibrary ? 'var(--on-accent)' : '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backdropFilter: 'blur(8px)',
          }}
        >
          <Bookmark size={14} fill={inLibrary ? 'currentColor' : 'none'} />
        </button>
      </div>

      <div style={{ padding: '0 2px' }}>
        <div
          style={{
            fontSize: 13,
            fontWeight: 600,
            lineHeight: 1.3,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {item.name}
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
          {item.releaseInfo || item.year || (item.type === 'series' ? 'Series' : 'Movie')}
        </div>
      </div>
    </div>
  );
}
