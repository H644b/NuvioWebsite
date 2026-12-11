import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Puzzle } from 'lucide-react';
import { CatalogRow } from '../components/home/CatalogRow';
import { ContinueWatchingRow } from '../components/home/ContinueWatchingRow';
import { HeroCarousel } from '../components/home/HeroCarousel';
import { StreamPickerModal, type StreamPickerTarget } from '../components/streams/StreamPickerModal';
import { useNuvio } from '../context/NuvioContext';
import { addonSupportsResource, fetchAddonCatalog, fetchMetaFromAddons } from '../lib/addons';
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

export function HomePage() {
  const navigate = useNavigate();
  const { addons, appearance, catalogPrefs } = useNuvio();
  const [rows, setRows] = useState<LoadedCatalogRow[]>([]);
  const [streamTarget, setStreamTarget] = useState<StreamPickerTarget | null>(null);

  const catalogDefs = useMemo(() => {
    const list: Array<{
      key: string;
      addon: ManagedAddon;
      type: string;
      catalogId: string;
      title: string;
    }> = [];

    for (const addon of addons) {
      if (!addon.enabled || !addon.manifest) continue;
      if (!addonSupportsResource(addon.manifest, 'catalog')) continue;
      for (const cat of addon.manifest.catalogs || []) {
        const hasRequiredExtra = cat.extra?.some((e) => e.isRequired);
        if (hasRequiredExtra) continue;
        const key = `${addon.manifestUrl}::${cat.type}::${cat.id}`;
        const pref = catalogPrefs.find((p) => p.key === key);
        if (pref && !pref.visible) continue;
        list.push({
          key,
          addon,
          type: cat.type,
          catalogId: cat.id,
          title: pref?.customTitle || cat.name || cat.id,
        });
      }
    }
    return list;
  }, [addons, catalogPrefs]);

  useEffect(() => {
    let cancelled = false;
    if (catalogDefs.length === 0) {
      setRows([]);
      return;
    }

    setRows(
      catalogDefs.map((d) => ({
        ...d,
        items: [],
        loading: true,
      })),
    );

    for (const def of catalogDefs.slice(0, 12)) {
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

  const handlePlayPreview = async (item: MetaPreview) => {
    if (item.type === 'series') {
      const meta = await fetchMetaFromAddons(addons, item.type, item.id);
      const firstEp = meta?.videos?.find((v) => (v.season ?? 0) > 0) || meta?.videos?.[0];
      if (firstEp) {
        setStreamTarget({
          contentId: item.id,
          contentType: item.type,
          videoId: firstEp.id,
          title: item.name,
          subtitle: `S${firstEp.season ?? 1} · E${firstEp.episode ?? firstEp.number ?? 1} — ${firstEp.title || firstEp.name || ''}`,
          poster: item.poster,
          background: item.background,
          tmdbId: meta?.moviedb_id,
          season: firstEp.season ?? 1,
          episode: firstEp.episode ?? firstEp.number ?? 1,
        });
        return;
      }
    }
    setStreamTarget({
      contentId: item.id,
      contentType: item.type,
      videoId: item.id,
      title: item.name,
      poster: item.poster,
      background: item.background,
    });
  };

  const handleResumeEntry = (entry: WatchProgressEntry) => {
    setStreamTarget({
      contentId: entry.contentId,
      contentType: entry.contentType,
      videoId: entry.videoId,
      title: entry.title || entry.contentId,
      subtitle:
        typeof entry.season === 'number' && typeof entry.episode === 'number'
          ? `Resume S${entry.season} · E${entry.episode}`
          : 'Resume playback',
      poster: entry.poster,
      background: entry.background,
      season: entry.season,
      episode: entry.episode,
    });
  };

  return (
    <div style={{ paddingBottom: 96 }}>
      {appearance.heroEnabled && <HeroCarousel items={heroItems} onPlayItem={(item) => void handlePlayPreview(item)} />}

      <div style={{ paddingTop: appearance.heroEnabled ? 12 : appearance.navLayout === 'TopBar' ? 88 : 28 }}>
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
              subtitle={`${row.type} · ${row.addon.manifest?.name || ''}`}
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
