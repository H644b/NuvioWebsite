import { Fragment, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Maximize2, Minimize2 } from 'lucide-react';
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
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen error
    }
  };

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
          height: 'clamp(490px, 75vh, 700px)',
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
  const row1Parts: string[] = [typeLabel];
  if (current.genres?.[0]) row1Parts.push(current.genres[0]);
  if (current.runtime) row1Parts.push(current.runtime);
  if (current.releaseInfo || current.year) row1Parts.push(String(current.releaseInfo || current.year));

  const ageBadge = current.ageRating || current.certification;
  const hasImdb = Boolean(current.imdbRating && Number(current.imdbRating) > 0);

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
        height: 'clamp(490px, 75vh, 700px)',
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
          objectPosition: 'center 20%',
          transition: 'opacity 500ms var(--ease-nuvio)',
        }}
      />

      {/* Top, left & bottom fades matching user's live desktop screenshot */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 150,
          background: 'linear-gradient(180deg, color-mix(in srgb, var(--bg) 68%, transparent) 0%, transparent 100%)',
        }}
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'linear-gradient(90deg, color-mix(in srgb, var(--bg) 96%, transparent) 0%, color-mix(in srgb, var(--bg) 76%, transparent) 16%, color-mix(in srgb, var(--bg) 30%, transparent) 38%, transparent 56%)',
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: 240,
          background: 'linear-gradient(180deg, transparent 0%, var(--bg) 100%)',
        }}
      />

      {/* Top-Right Circular Fullscreen Action Button */}
      <button
        type="button"
        onClick={() => void toggleFullscreen()}
        aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
        style={{
          position: 'absolute',
          top: 28,
          right: 36,
          zIndex: 4,
          width: 44,
          height: 44,
          borderRadius: 999,
          background: 'rgba(34, 34, 38, 0.82)',
          color: '#F5F7F8',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          backdropFilter: 'blur(10px)',
        }}
      >
        {isFullscreen ? <Minimize2 size={19} /> : <Maximize2 size={19} />}
      </button>

      {/* Bottom-left Hero Content Block */}
      <div
        style={{
          position: 'relative',
          zIndex: 2,
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-end',
          padding: '0 44px 36px',
          maxWidth: 680,
        }}
      >
        <div
          role="button"
          tabIndex={0}
          onClick={openDetails}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') openDetails();
          }}
          style={{ cursor: 'pointer', outline: 'none' }}
        >
          {showLogo ? (
            <div style={{ height: 108, display: 'flex', alignItems: 'center', marginBottom: 12 }}>
              <img
                src={current.logo}
                alt={current.name}
                onError={() => setLogoFailedIds((prev) => new Set(prev).add(current.id))}
                style={{
                  maxHeight: 108,
                  maxWidth: 'min(420px, 56vw)',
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
                lineHeight: 1.06,
                fontWeight: 800,
                letterSpacing: 0,
                color: 'var(--text-primary)',
                textShadow: '0 4px 24px rgba(0,0,0,0.75)',
              }}
            >
              {current.name}
            </h1>
          )}
        </div>

        {/* Row 1: Type • Genre • Runtime • Year */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            marginBottom: ageBadge || hasImdb ? 8 : 12,
            fontSize: 14,
            fontWeight: 700,
            color: '#F5F7F8',
          }}
        >
          {row1Parts.map((text, i) => (
            <Fragment key={`${text}-${i}`}>
              {i > 0 && (
                <span
                  aria-hidden="true"
                  style={{
                    width: 4,
                    height: 4,
                    borderRadius: 99,
                    background: 'rgba(255, 255, 255, 0.55)',
                    display: 'inline-block',
                  }}
                />
              )}
              <span>{text}</span>
            </Fragment>
          ))}
        </div>

        {/* Row 2: Certification badge + IMDb rating */}
        {(ageBadge || hasImdb) && (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 8,
              marginBottom: 12,
              fontSize: 14,
              fontWeight: 700,
            }}
          >
            {ageBadge && (
              <span
                style={{
                  padding: '1px 7px',
                  borderRadius: 5,
                  border: '1px solid rgba(255,255,255,0.45)',
                  color: '#F5F7F8',
                  fontSize: 12,
                  fontWeight: 700,
                  lineHeight: '16px',
                }}
              >
                {ageBadge}
              </span>
            )}
            {ageBadge && hasImdb && (
              <span
                aria-hidden="true"
                style={{
                  width: 4,
                  height: 4,
                  borderRadius: 99,
                  background: 'rgba(255, 255, 255, 0.55)',
                  display: 'inline-block',
                }}
              />
            )}
            {hasImdb && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: '#F5C518', fontWeight: 700 }}>
                <img src="/assets/rating_imdb.png" alt="IMDb" style={{ height: 14 }} />
                {Number(current.imdbRating).toFixed(1)}
              </span>
            )}
          </div>
        )}

        {current.description && (
          <p
            style={{
              margin: '0 0 20px',
              fontSize: 15,
              lineHeight: '22px',
              color: 'rgba(245, 247, 248, 0.90)',
              display: '-webkit-box',
              WebkitLineClamp: 3,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              maxWidth: 600,
            }}
          >
            {current.description}
          </p>
        )}

        <div>
          <button
            type="button"
            onClick={openDetails}
            style={{
              height: 46,
              padding: '0 26px',
              borderRadius: 999,
              background: '#FFFFFF',
              color: '#0D0D0D',
              fontSize: 15,
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
            }}
          >
            View Details
          </button>
        </div>
      </div>

      {/* Bottom-right HeroPageIndicatorRow */}
      {heroItems.length > 1 && (
        <div
          style={{
            position: 'absolute',
            right: 36,
            bottom: 38,
            zIndex: 3,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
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
                  width: active ? 28 : 6,
                  height: 6,
                  borderRadius: 999,
                  background: '#FFFFFF',
                  opacity: active ? 0.95 : 0.4,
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
