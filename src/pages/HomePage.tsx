import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Puzzle } from 'lucide-react';
import { CatalogRow } from '../components/home/CatalogRow';
import { ContinueWatchingRow } from '../components/home/ContinueWatchingRow';
import { HeroCarousel } from '../components/home/HeroCarousel';
import { StreamPickerModal, type StreamPickerTarget } from '../components/streams/StreamPickerModal';
import { useNuvio } from '../context/NuvioContext';
import { addonSupportsResource, fetchAddonCatalog } from '../lib/addons';
import type { ManagedAddon, MetaPreview, WatchProgressEntry } from '../types/nuvio';

interface LoadedCatalogRow {
  key: string;
  addon: ManagedAddon;
  type: string;
  catalogId: string;
  title: string;
  items: MetaPreview[];
  loading: boolean;
}

function formatCatalogTypeLabel(type: string): string {
  const lower = type.toLowerCase();
  if (lower === 'movie' || lower === 'movies') return 'Movies';
  if (lower === 'series') return 'Series';
  if (lower === 'anime') return 'Anime';
  return type.charAt(0).toUpperCase() + type.slice(1);
}

export function HomePage() {
  const navigate = useNavigate();
  const { addons, appearance, catalogPrefs, showCatalogType } = useNuvio();
  const [rows, setRows] = useState<LoadedCatalogRow[]>([]);
  const [streamTarget, setStreamTarget] = useState<StreamPickerTarget | null>(null);

  const catalogDefs = useMemo(() => {
    const discovered: Array<{
      key: string;
      altKeys: string[];
      addon: ManagedAddon;
      type: string;
      catalogId: string;
      baseName: string;
    }> = [];

    for (const addon of addons) {
      if (!addon.enabled || !addon.manifest) continue;
      if (!addonSupportsResource(addon.manifest, 'catalog')) continue;
      for (const cat of addon.manifest.catalogs || []) {
        const hasRequiredExtra = cat.extra?.some((e) => e.isRequired);
        if (hasRequiredExtra) continue;
        const key = `${addon.manifestUrl}::${cat.type}::${cat.id}`;
        const altKeys = [
          `${addon.manifest.id}:${cat.type}:${cat.id}`,
          `${addon.manifest.id}::${cat.type}::${cat.id}`,
          `${addon.manifestUrl}:${cat.type}:${cat.id}`,
        ];
        discovered.push({
          key,
          altKeys,
          addon,
          type: cat.type,
          catalogId: cat.id,
          baseName: cat.name || cat.id,
        });
      }
    }

    const withPref = discovered
      .map((d, originalIdx) => {
        const pref = catalogPrefs.find(
          (p) =>
            p.key === d.key ||
            d.altKeys.includes(p.key) ||
            (p.catalogId === d.catalogId &&
              p.type === d.type &&
              (p.addonId === d.addon.manifest?.id || p.addonUrl === d.addon.manifestUrl)),
        );
        if (pref && !pref.visible) return null;
        const rawTitle = pref?.customTitle || d.baseName;
        const typeSuffix = showCatalogType && !rawTitle.toLowerCase().includes(d.type.toLowerCase())
          ? ` - ${formatCatalogTypeLabel(d.type)}`
          : '';
        return {
          key: d.key,
          addon: d.addon,
          type: d.type,
          catalogId: d.catalogId,
          title: `${rawTitle}${typeSuffix}`,
          order: pref?.order ?? 1000 + originalIdx,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return withPref.sort((a, b) => a.order - b.order);
  }, [addons, catalogPrefs, showCatalogType]);

  useEffect(() => {
    let cancelled = false;
    if (catalogDefs.length === 0) {
      setRows([]);
      return;
    }

    setRows(
      catalogDefs.map((d) => ({
        key: d.key,
        addon: d.addon,
        type: d.type,
        catalogId: d.catalogId,
        title: d.title,
        items: [],
        loading: true,
      })),
    );

    for (const def of catalogDefs.slice(0, 14)) {
      fetchAddonCatalog(def.addon, def.type, def.catalogId)
        .then((items) => {
          if (cancelled) return;
          setRows((prev) => prev.map((r) => (r.key === def.key ? { ...r, items, loading: false } : r)));
        })
        .catch(() => {
          if (cancelled) return;
          setRows((prev) => prev.map((r) => (r.key === def.key ? { ...r, loading: false } : r)));
        });
    }

    return () => {
      cancelled = true;
    };
  }, [catalogDefs]);

  const heroItems = useMemo(() => {
    const merged: MetaPreview[] = [];
    const seen = new Set<string>();
    for (const r of rows.slice(0, 3)) {
      for (const item of r.items.slice(0, 5)) {
        if (!seen.has(item.id) && (item.background || item.poster)) {
          seen.add(item.id);
          merged.push(item);
        }
      }
    }
    return merged;
  }, [rows]);

  const handleResumeEntry = (entry: WatchProgressEntry) => {
    setStreamTarget({
      contentId: entry.contentId,
      contentType: entry.contentType,
      videoId: entry.videoId,
      title: entry.title || entry.contentId,
      subtitle:
        typeof entry.season === 'number' && typeof entry.episode === 'number'
          ? `S${entry.season} E${entry.episode}${entry.episodeTitle ? ` - ${entry.episodeTitle}` : ''}`
          : 'Resume playback',
      poster: entry.poster,
      background: entry.episodeThumbnail || entry.background || entry.poster,
      logo: entry.logo,
      season: entry.season,
      episode: entry.episode,
    });
  };

  return (
    <div style={{ paddingBottom: 96 }}>
      {appearance.heroEnabled && <HeroCarousel items={heroItems} />}

      <div style={{ paddingTop: appearance.heroEnabled ? 4 : appearance.navLayout === 'TopBar' ? 84 : 28 }}>
        <ContinueWatchingRow onSelectEntry={handleResumeEntry} />

        {rows.length === 0 && addons.every((a) => !a.isRefreshing) ? (
          <div style={{ padding: '48px 36px', maxWidth: 620, margin: '0 auto', textAlign: 'center' }}>
            <Puzzle size={42} style={{ color: 'var(--accent)', marginBottom: 12 }} />
            <h2 style={{ margin: '0 0 8px', fontSize: 22 }}>No catalogs active</h2>
            <p style={{ margin: '0 0 20px', color: 'var(--text-secondary)', fontSize: 14 }}>
              Install or enable a catalog addon (such as Cinemeta) in Addons to populate your Home feed.
            </p>
            <button type="button" className="nuvio-btn nuvio-btn-primary" onClick={() => navigate('/addons')}>
              Manage Addons
            </button>
          </div>
        ) : (
          rows.map((row) => (
            <CatalogRow
              key={row.key}
              title={row.title}
              items={row.items}
              loading={row.loading}
              seeAllTo={`/catalog/${encodeURIComponent(row.addon.manifestUrl)}/${encodeURIComponent(row.type)}/${encodeURIComponent(row.catalogId)}`}
            />
          ))
        )}
      </div>

      {streamTarget && <StreamPickerModal target={streamTarget} onClose={() => setStreamTarget(null)} />}
    </div>
  );
}
