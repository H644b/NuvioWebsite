import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bookmark, ChevronLeft, ChevronRight, Info, Play } from 'lucide-react';
import { useNuvio } from '../../context/NuvioContext';
import type { MetaPreview } from '../../types/nuvio';

export function HeroCarousel({
  items,
  onPlayItem,
}: {
  items: MetaPreview[];
  onPlayItem: (item: MetaPreview) => void;
}) {
  const navigate = useNavigate();
  const { isInLibrary, toggleLibrary } = useNuvio();
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  const heroItems = items.filter((i) => i.background || i.poster).slice(0, 8);

  useEffect(() => {
    if (heroItems.length <= 1 || paused) return;
    const timer = window.setInterval(() => {
      setIndex((prev) => (prev + 1) % heroItems.length);
    }, 8000);
    return () => window.clearInterval(timer);
  }, [heroItems.length, paused]);

  if (heroItems.length === 0) {
    return (
      <div
        className="nuvio-skeleton"
        style={{
          height: 'clamp(420px, 64vh, 660px)',
          borderRadius: 0,
          marginBottom: 24,
        }}
      />
    );
  }

  const current = heroItems[index % heroItems.length];
  const inLib = isInLibrary(current.id, current.type);
  const backdrop = current.background || current.poster;

  return (
    <section
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      style={{
        position: 'relative',
        width: '100%',
        height: 'clamp(440px, 68vh, 690px)',
        overflow: 'hidden',
        marginBottom: 12,
      }}
    >
      <img
        key={current.id}
        src={backdrop}
        alt={current.name}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          objectPosition: 'center 25%',
          transition: 'opacity 500ms var(--ease-nuvio)',
        }}
      />

      {/* NuvioDesktop Multi-Stop Scrims */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'linear-gradient(90deg, rgba(10,10,12,0.92) 0%, rgba(10,10,12,0.62) 42%, rgba(10,10,12,0.12) 100%)',
        }}
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: 'linear-gradient(180deg, rgba(10,10,12,0.22) 0%, rgba(10,10,12,0.05) 45%, var(--bg) 100%)',
        }}
      />

      {/* Content */}
      <div
        style={{
          position: 'relative',
          zIndex: 2,
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-end',
          padding: '0 44px 48px',
          maxWidth: 780,
        }}
      >
        {current.logo ? (
          <img
            src={current.logo}
            alt={current.name}
            style={{
              maxHeight: 112,
              maxWidth: 'min(420px, 80vw)',
              objectFit: 'contain',
              objectPosition: 'left bottom',
              marginBottom: 16,
              filter: 'drop-shadow(0 8px 24px rgba(0,0,0,0.65))',
            }}
          />
        ) : (
          <h1
            style={{
              margin: '0 0 12px',
              fontSize: 'clamp(30px, 4.2vw, 52px)',
              fontWeight: 700,
              lineHeight: 1.08,
              letterSpacing: '-0.025em',
              textShadow: '0 4px 24px rgba(0,0,0,0.75)',
            }}
          >
            {current.name}
          </h1>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          {current.imdbRating && Number(current.imdbRating) > 0 && (
            <span
              className="nuvio-badge"
              style={{ background: 'rgba(255, 212, 92, 0.16)', borderColor: 'rgba(255,212,92,0.35)' }}
            >
              <img src="/assets/rating_imdb.png" alt="IMDb" style={{ height: 13 }} />
              <span style={{ color: '#FFD45C', fontWeight: 700 }}>{Number(current.imdbRating).toFixed(1)}</span>
            </span>
          )}
          {(current.releaseInfo || current.year) && (
            <span className="nuvio-badge">{current.releaseInfo || current.year}</span>
          )}
          {current.runtime && <span className="nuvio-badge">{current.runtime}</span>}
          <span className="nuvio-badge" style={{ textTransform: 'capitalize' }}>
            {current.type}
          </span>
          {(current.genres || []).slice(0, 3).map((g) => (
            <span key={g} className="nuvio-badge">
              {g}
            </span>
          ))}
        </div>

        {current.description && (
          <p
            style={{
              margin: '0 0 22px',
              fontSize: 14,
              lineHeight: 1.55,
              color: 'rgba(245, 247, 248, 0.84)',
              display: '-webkit-box',
              WebkitLineClamp: 3,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              maxWidth: 620,
            }}
          >
            {current.description}
          </p>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
          <button type="button" className="nuvio-btn nuvio-btn-primary" onClick={() => onPlayItem(current)}>
            <Play size={16} fill="currentColor" />
            Play
          </button>

          <button
            type="button"
            className="nuvio-btn nuvio-btn-glass"
            onClick={() =>
              navigate(`/details/${encodeURIComponent(current.type)}/${encodeURIComponent(current.id)}`, {
                state: { preview: current },
              })
            }
          >
            <Info size={16} />
            More Info
          </button>

          <button
            type="button"
            className="nuvio-btn nuvio-btn-glass"
            onClick={() => toggleLibrary(current)}
            style={{ padding: '0 14px' }}
          >
            <Bookmark size={16} fill={inLib ? 'currentColor' : 'none'} />
            {inLib ? 'In Library' : 'Library'}
          </button>
        </div>
      </div>

      {/* Prev / Next + Dots */}
      {heroItems.length > 1 && (
        <div
          style={{
            position: 'absolute',
            right: 36,
            bottom: 48,
            zIndex: 3,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <button
            type="button"
            aria-label="Previous featured item"
            className="nuvio-btn nuvio-btn-glass"
            style={{ width: 36, height: 36, padding: 0 }}
            onClick={() => setIndex((prev) => (prev - 1 + heroItems.length) % heroItems.length)}
          >
            <ChevronLeft size={18} />
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {heroItems.map((h, i) => (
              <button
                key={h.id}
                type="button"
                aria-label={`Slide ${i + 1}`}
                onClick={() => setIndex(i)}
                style={{
                  width: i === index ? 22 : 7,
                  height: 7,
                  borderRadius: 99,
                  background: i === index ? 'var(--accent)' : 'rgba(255,255,255,0.34)',
                  transition: 'all 220ms var(--ease-nuvio)',
                }}
              />
            ))}
          </div>
          <button
            type="button"
            aria-label="Next featured item"
            className="nuvio-btn nuvio-btn-glass"
            style={{ width: 36, height: 36, padding: 0 }}
            onClick={() => setIndex((prev) => (prev + 1) % heroItems.length)}
          >
            <ChevronRight size={18} />
          </button>
        </div>
      )}
    </section>
  );
}
