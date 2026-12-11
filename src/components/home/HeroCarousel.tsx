import { Fragment, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { MetaPreview } from '../../types/nuvio';

export function HeroCarousel({
  items,
}: {
  items: MetaPreview[];
}) {
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [logoFailedIds, setLogoFailedIds] = useState<Set<string>>(() => new Set());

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
          height: 'clamp(500px, 74vh, 760px)',
          borderRadius: 0,
          marginBottom: 16,
        }}
      />
    );
  }

  const current = heroItems[index % heroItems.length];
  const backdrop = current.background || current.poster;
  const showLogo = Boolean(current.logo) && !logoFailedIds.has(current.id);

  const typeLabel = current.type === 'series' ? 'Series' : current.type === 'movie' ? 'Movie' : current.type;
  const metaParts: Array<{ key: string; node: React.ReactNode }> = [
    { key: 'type', node: <span>{typeLabel}</span> },
  ];
  if (current.genres?.[0]) {
    metaParts.push({ key: 'genre', node: <span>{current.genres[0]}</span> });
  }
  if (current.runtime) {
    metaParts.push({ key: 'runtime', node: <span>{current.runtime}</span> });
  }
  if (current.releaseInfo || current.year) {
    metaParts.push({ key: 'year', node: <span>{current.releaseInfo || current.year}</span> });
  }
  if (current.imdbRating && Number(current.imdbRating) > 0) {
    metaParts.push({
      key: 'imdb',
      node: (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: '#FFD45C', fontWeight: 700 }}>
          <img src="/assets/rating_imdb.png" alt="IMDb" style={{ height: 13 }} />
          {Number(current.imdbRating).toFixed(1)}
        </span>
      ),
    });
  }

  const openDetails = () => {
    navigate(`/details/${encodeURIComponent(current.type)}/${encodeURIComponent(current.id)}`, {
      state: { preview: current },
    });
  };

  return (
    <section
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      style={{
        position: 'relative',
        width: '100%',
        height: 'clamp(500px, 74vh, 760px)',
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
          objectPosition: 'center 22%',
          transition: 'opacity 500ms var(--ease-nuvio)',
        }}
      />

      {/* Exact HomeHeroSection multi-stop vertical scrim + bottom bg fade */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'linear-gradient(180deg, rgba(13,13,13,0.02) 0%, rgba(13,13,13,0.12) 38%, rgba(13,13,13,0.34) 68%, rgba(13,13,13,0.78) 100%)',
        }}
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'linear-gradient(90deg, rgba(13,13,13,0.72) 0%, rgba(13,13,13,0.28) 45%, transparent 78%)',
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: 180,
          background: 'linear-gradient(180deg, transparent 0%, var(--bg) 100%)',
        }}
      />

      {/* Bottom-left clickable DesktopHeroContentBlock */}
      <div
        role="button"
        tabIndex={0}
        onClick={openDetails}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') openDetails();
        }}
        style={{
          position: 'relative',
          zIndex: 2,
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-end',
          padding: '0 44px 40px',
          maxWidth: 760,
          cursor: 'pointer',
          outline: 'none',
        }}
      >
        {showLogo ? (
          <div style={{ height: 112, display: 'flex', alignItems: 'center', marginBottom: 12 }}>
            <img
              src={current.logo}
              alt={current.name}
              onError={() => setLogoFailedIds((prev) => new Set(prev).add(current.id))}
              style={{
                maxHeight: 112,
                maxWidth: 'min(420px, 58vw)',
                objectFit: 'contain',
                objectPosition: 'left center',
                filter: 'drop-shadow(0 8px 24px rgba(0,0,0,0.65))',
              }}
            />
          </div>
        ) : (
          <h1
            style={{
              margin: '0 0 12px',
              fontSize: 'clamp(34px, 4.2vw, 48px)',
              lineHeight: 1.08,
              fontWeight: 800,
              letterSpacing: 0,
              color: 'var(--text-primary)',
              textShadow: '0 4px 24px rgba(0,0,0,0.75)',
            }}
          >
            {current.name}
          </h1>
        )}

        {/* HomeHeroMetaRows: single dot-separated row */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            marginBottom: 10,
            fontSize: 14,
            fontWeight: 600,
            color: 'rgba(245, 247, 248, 0.85)',
          }}
        >
          {metaParts.map((part, i) => (
            <Fragment key={part.key}>
              {i > 0 && (
                <span
                  aria-hidden="true"
                  style={{
                    width: 4,
                    height: 4,
                    borderRadius: 99,
                    background: 'rgba(255, 255, 255, 0.45)',
                    display: 'inline-block',
                  }}
                />
              )}
              {part.node}
            </Fragment>
          ))}
        </div>

        {current.description && (
          <p
            style={{
              margin: 0,
              fontSize: 16,
              lineHeight: '22px',
              color: 'rgba(245, 247, 248, 0.84)',
              display: '-webkit-box',
              WebkitLineClamp: 3,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              maxWidth: 640,
            }}
          >
            {current.description}
          </p>
        )}
      </div>

      {/* Bottom-right HeroPageIndicatorRow */}
      {heroItems.length > 1 && (
        <div
          style={{
            position: 'absolute',
            right: 44,
            bottom: 40,
            zIndex: 3,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          {heroItems.map((h, i) => {
            const active = i === index % heroItems.length;
            return (
              <button
                key={h.id}
                type="button"
                aria-label={`Slide ${i + 1}`}
                onClick={() => setIndex(i)}
                style={{
                  width: active ? 32 : 8,
                  height: 8,
                  borderRadius: 999,
                  background: 'var(--text-primary)',
                  opacity: active ? 0.92 : 0.35,
                  transition: 'width 240ms var(--ease-nuvio), opacity 240ms var(--ease-nuvio)',
                }}
              />
            );
          })}
        </div>
      )}
    </section>
  );
}
