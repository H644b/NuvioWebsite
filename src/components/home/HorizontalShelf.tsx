import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export function HorizontalShelf({
  children,
  gap = 16,
  padding = '4px 44px 10px',
  label,
}: {
  children: React.ReactNode;
  gap?: number;
  padding?: string;
  label?: string;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [dragging, setDragging] = useState(false);

  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startScrollLeft: number;
    moved: boolean;
  }>({ active: false, startX: 0, startScrollLeft: 0, moved: false });
  const suppressClickRef = useRef(false);

  const updateScrollBounds = useCallback(() => {
    const el = railRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    const el = railRef.current;
    if (!el) return;
    updateScrollBounds();
    const ro = new ResizeObserver(updateScrollBounds);
    ro.observe(el);
    if (el.firstElementChild) {
      ro.observe(el.firstElementChild);
    }
    el.addEventListener('scroll', updateScrollBounds, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', updateScrollBounds);
    };
  }, [updateScrollBounds, children]);

  const scrollByDirection = (dir: -1 | 1) => {
    const el = railRef.current;
    if (!el) return;
    const distance = Math.max(360, Math.round(el.clientWidth * 0.78));
    el.scrollBy({ left: dir * distance, behavior: 'smooth' });
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = railRef.current;
    if (!el) return;
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startScrollLeft: el.scrollLeft,
      moved: false,
    };
  };

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      const ds = dragStateRef.current;
      if (!ds.active) return;
      const dx = e.clientX - ds.startX;
      if (!ds.moved && Math.abs(dx) > 6) {
        ds.moved = true;
        setDragging(true);
      }
      if (ds.moved && railRef.current) {
        railRef.current.scrollLeft = ds.startScrollLeft - dx;
      }
    };

    const handleMouseUp = () => {
      const ds = dragStateRef.current;
      if (!ds.active) return;
      if (ds.moved) {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 120);
      }
      ds.active = false;
      ds.moved = false;
      setDragging(false);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, []);

  const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = railRef.current;
    if (!el) return;
    if (e.shiftKey && Math.abs(e.deltaY) > 0 && Math.abs(e.deltaX) === 0) {
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    }
  };

  return (
    <div
      style={{ position: 'relative' }}
      onMouseEnter={() => {
        setHovered(true);
        updateScrollBounds();
      }}
      onMouseLeave={() => setHovered(false)}
    >
      <div
        ref={railRef}
        className="no-scrollbar"
        onMouseDown={handleMouseDown}
        onClickCapture={handleClickCapture}
        onWheel={handleWheel}
        style={{
          display: 'flex',
          gap,
          overflowX: 'auto',
          padding,
          cursor: dragging ? 'grabbing' : undefined,
          userSelect: dragging ? 'none' : undefined,
          scrollBehavior: dragging ? 'auto' : 'smooth',
        }}
      >
        {children}
      </div>

      {canScrollLeft && (
        <button
          type="button"
          aria-label={label ? `Scroll ${label} left` : 'Scroll left'}
          onClick={(e) => {
            e.stopPropagation();
            scrollByDirection(-1);
          }}
          style={{
            position: 'absolute',
            left: 12,
            top: '50%',
            transform: 'translateY(-60%)',
            zIndex: 6,
            width: 42,
            height: 42,
            borderRadius: 999,
            background: 'rgba(16, 16, 18, 0.86)',
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            color: '#FFFFFF',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 8px 24px rgba(0,0,0,0.55)',
            opacity: hovered ? 1 : 0.72,
            transition: 'opacity 160ms ease, transform 160ms ease, background-color 160ms ease',
          }}
        >
          <ChevronLeft size={20} />
        </button>
      )}

      {canScrollRight && (
        <button
          type="button"
          aria-label={label ? `Scroll ${label} right` : 'Scroll right'}
          onClick={(e) => {
            e.stopPropagation();
            scrollByDirection(1);
          }}
          style={{
            position: 'absolute',
            right: 12,
            top: '50%',
            transform: 'translateY(-60%)',
            zIndex: 6,
            width: 42,
            height: 42,
            borderRadius: 999,
            background: 'rgba(16, 16, 18, 0.86)',
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            color: '#FFFFFF',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 8px 24px rgba(0,0,0,0.55)',
            opacity: hovered ? 1 : 0.72,
            transition: 'opacity 160ms ease, transform 160ms ease, background-color 160ms ease',
          }}
        >
          <ChevronRight size={20} />
        </button>
      )}
    </div>
  );
}
