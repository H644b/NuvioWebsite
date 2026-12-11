import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, ExternalLink, Loader2, Play, Settings, X, Zap } from 'lucide-react';
import { useNuvio } from '../../context/NuvioContext';
import { addonSupportsResource, fetchStreamsFromAddon } from '../../lib/addons';
import { hasConfiguredDebrid, resolveTorrentViaDebrid } from '../../lib/debrid';
import { executePluginScraper } from '../../lib/plugins';
import type { ContentType, NormalizedStream } from '../../types/nuvio';

export interface StreamPickerTarget {
  contentId: string;
  contentType: ContentType;
  videoId: string;
  title: string;
  subtitle?: string;
  poster?: string;
  background?: string;
  tmdbId?: number;
  season?: number;
  episode?: number;
}

export function StreamPickerModal({
  target,
  onClose,
}: {
  target: StreamPickerTarget;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const { addons, plugins, debridSettings, playerSettings, showToast } = useNuvio();
  const [streams, setStreams] = useState<NormalizedStream[]>([]);
  const [loadingProviders, setLoadingProviders] = useState<string[]>([]);
  const [filter, setFilter] = useState<'all' | 'direct' | '4k' | '1080p'>('all');
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [torrentFallbackStream, setTorrentFallbackStream] = useState<NormalizedStream | null>(null);
  const [customUrlOpen, setCustomUrlOpen] = useState(false);
  const [customUrl, setCustomUrl] = useState('');

  useEffect(() => {
    let cancelled = false;
    const streamAddons = addons.filter(
      (a) => a.enabled && addonSupportsResource(a.manifest, 'stream', target.contentType, target.videoId),
    );
    const activePlugins = plugins
      .filter((r) => r.enabled)
      .flatMap((r) =>
        r.scrapers
          .filter((s) => s.enabled)
          .map((s) => ({ repo: r, scraper: s })),
      );

    const names = [
      ...streamAddons.map((a) => a.userSetName || a.manifest?.name || 'Addon'),
      ...activePlugins.map((p) => p.scraper.name),
    ];
    setLoadingProviders(names);
    setStreams([]);

    const finishProvider = (name: string, found: NormalizedStream[]) => {
      if (cancelled) return;
      setLoadingProviders((prev) => prev.filter((n) => n !== name));
      if (found.length > 0) {
        setStreams((prev) => [...prev, ...found].sort((a, b) => b.qualityScore - a.qualityScore));
      }
    };

    for (const addon of streamAddons) {
      const name = addon.userSetName || addon.manifest?.name || 'Addon';
      fetchStreamsFromAddon(addon, target.contentType, target.videoId)
        .then((res) => finishProvider(name, res))
        .catch(() => finishProvider(name, []));
    }

    const tmdbArg = target.tmdbId ? String(target.tmdbId) : target.contentId;
    for (const { repo, scraper } of activePlugins) {
      executePluginScraper(repo, scraper, tmdbArg, target.contentType, target.season, target.episode)
        .then((res) => finishProvider(scraper.name, res))
        .catch(() => finishProvider(scraper.name, []));
    }

    return () => {
      cancelled = true;
    };
  }, [addons, plugins, target]);

  const filtered = useMemo(() => {
    return streams.filter((s) => {
      if (filter === 'direct') return s.badges.isDirect || hasConfiguredDebrid(debridSettings);
      if (filter === '4k') return s.badges.resolution === '4K';
      if (filter === '1080p') return s.badges.resolution === '1080p';
      return true;
    });
  }, [streams, filter, debridSettings]);

  const launchPlayer = (playUrl: string, chosenStream: NormalizedStream) => {
    onClose();
    navigate('/player', {
      state: {
        target,
        playUrl,
        chosenStream,
        allStreams: streams,
      },
    });
  };

  const handleSelectStream = async (stream: NormalizedStream) => {
    if (stream.url) {
      launchPlayer(stream.url, stream);
      return;
    }

    if (stream.infoHash) {
      if (hasConfiguredDebrid(debridSettings)) {
        setResolvingId(stream.id);
        try {
          const directUrl = await resolveTorrentViaDebrid(stream.infoHash, stream.fileIdx, debridSettings);
          launchPlayer(directUrl, { ...stream, url: directUrl });
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Debrid resolution failed', 'error');
          setTorrentFallbackStream(stream);
        } finally {
          setResolvingId(null);
        }
      } else {
        setTorrentFallbackStream(stream);
      }
      return;
    }

    if (stream.externalUrl) {
      window.open(stream.externalUrl, '_blank', 'noopener,noreferrer');
      return;
    }

    if (stream.ytId) {
      window.open(`https://www.youtube.com/watch?v=${stream.ytId}`, '_blank', 'noopener,noreferrer');
    }
  };

  const magnetUrl = torrentFallbackStream?.infoHash
    ? `magnet:?xt=urn:btih:${torrentFallbackStream.infoHash}&dn=${encodeURIComponent(target.title)}`
    : '';

  return (
    <div className="nuvio-modal-backdrop" onClick={onClose}>
      <div className="nuvio-modal" style={{ maxWidth: 740 }} onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '18px 22px',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 17, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {target.title}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
              {target.subtitle || 'Select a stream source'}
            </div>
          </div>
          <button type="button" className="nuvio-btn nuvio-btn-ghost" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {/* Filters */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            padding: '12px 22px',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {(['all', 'direct', '4k', '1080p'] as const).map((f) => (
              <button
                key={f}
                type="button"
                className={`nuvio-pill ${filter === f ? 'active' : ''}`}
                onClick={() => setFilter(f)}
              >
                {f === 'all' ? `All (${streams.length})` : f === 'direct' ? 'Playable in Browser' : f.toUpperCase()}
              </button>
            ))}
            <button
              type="button"
              className={`nuvio-pill ${customUrlOpen ? 'active' : ''}`}
              onClick={() => setCustomUrlOpen((v) => !v)}
            >
              Custom URL
            </button>
          </div>

          {loadingProviders.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-muted)' }}>
              <Loader2 size={14} className="spin" />
              Fetching {loadingProviders.length} source{loadingProviders.length > 1 ? 's' : ''}...
            </div>
          )}
        </div>

        {customUrlOpen && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!customUrl.trim()) return;
              launchPlayer(customUrl.trim(), {
                id: 'custom-url',
                addonName: 'Custom Stream',
                name: 'Direct / HLS URL',
                description: customUrl.trim(),
                url: customUrl.trim(),
                badges: {
                  isCached: false,
                  isTorrent: false,
                  isHls: /\.m3u8($|\?)/i.test(customUrl.trim()),
                  isDirect: true,
                },
                qualityScore: 1000,
                raw: { url: customUrl.trim() },
              });
            }}
            style={{
              display: 'flex',
              gap: 10,
              padding: '12px 22px',
              borderBottom: '1px solid var(--border)',
              background: 'rgba(255,255,255,0.03)',
            }}
          >
            <input
              className="nuvio-input"
              style={{ height: 38, flex: 1 }}
              placeholder="Paste direct MP4 / WebM / HLS (.m3u8) URL..."
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
            />
            <button type="submit" className="nuvio-btn nuvio-btn-primary" style={{ height: 38 }}>
              <Play size={14} fill="currentColor" /> Play
            </button>
          </form>
        )}

        <div style={{ padding: 18, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {torrentFallbackStream ? (
            <div className="nuvio-card" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ fontSize: 15, fontWeight: 700 }}>Torrent Stream Requires Debrid or External Player</div>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                Browsers cannot stream raw BitTorrent peers directly. Configure a Debrid API key (Real-Debrid, AllDebrid, TorBox, or Premiumize) in Settings to unlock instant direct HTTPS playback, or open the magnet link externally.
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                <button
                  type="button"
                  className="nuvio-btn nuvio-btn-primary"
                  onClick={() => {
                    onClose();
                    navigate('/settings?section=debrid');
                  }}
                >
                  <Settings size={15} />
                  Configure Debrid
                </button>
                <button
                  type="button"
                  className="nuvio-btn nuvio-btn-glass"
                  onClick={() => {
                    void navigator.clipboard.writeText(magnetUrl);
                    showToast('Copied magnet link', 'success');
                  }}
                >
                  <Copy size={15} />
                  Copy Magnet
                </button>
                {playerSettings.externalPlayerScheme !== 'none' && (
                  <a
                    className="nuvio-btn nuvio-btn-glass"
                    href={`${playerSettings.externalPlayerScheme}://${magnetUrl}`}
                  >
                    <ExternalLink size={15} />
                    Open in {playerSettings.externalPlayerScheme.toUpperCase()}
                  </a>
                )}
                <button
                  type="button"
                  className="nuvio-btn nuvio-btn-ghost"
                  onClick={() => setTorrentFallbackStream(null)}
                >
                  Back to Streams
                </button>
              </div>
            </div>
          ) : filtered.length === 0 && loadingProviders.length === 0 ? (
            <div style={{ padding: '36px 16px', textAlign: 'center', color: 'var(--text-muted)' }}>
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 6 }}>
                No streams found
              </div>
              <div style={{ fontSize: 13, marginBottom: 16 }}>
                Install a Stremio stream addon or Nuvio JS plugin in Addons to fetch playable sources.
              </div>
              <button
                type="button"
                className="nuvio-btn nuvio-btn-primary"
                onClick={() => {
                  onClose();
                  navigate('/addons');
                }}
              >
                Open Addons Manager
              </button>
            </div>
          ) : (
            filtered.map((s) => {
              const isBusy = resolvingId === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  disabled={Boolean(resolvingId)}
                  onClick={() => void handleSelectStream(s)}
                  style={{
                    textAlign: 'left',
                    padding: '14px 16px',
                    borderRadius: 14,
                    background: 'rgba(255,255,255,0.04)',
                    border: '1px solid var(--border)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 14,
                    transition: 'background-color 140ms var(--ease-nuvio), border-color 140ms var(--ease-nuvio)',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = 'rgba(255,255,255,0.08)';
                    e.currentTarget.style.borderColor = 'var(--border-strong)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'rgba(255,255,255,0.04)';
                    e.currentTarget.style.borderColor = 'var(--border)';
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                      <span style={{ fontSize: 13, fontWeight: 700 }}>{s.name}</span>
                      {s.badges.resolution && <span className="nuvio-badge nuvio-badge-accent">{s.badges.resolution}</span>}
                      {s.badges.hdr && <span className="nuvio-badge">{s.badges.hdr}</span>}
                      {s.badges.audio && <span className="nuvio-badge">{s.badges.audio}</span>}
                      {s.badges.source && <span className="nuvio-badge">{s.badges.source}</span>}
                      {s.badges.sizeText && <span className="nuvio-badge">{s.badges.sizeText}</span>}
                      {s.badges.isCached && (
                        <span className="nuvio-badge" style={{ color: '#22D37C', borderColor: 'rgba(34,211,124,0.4)' }}>
                          <Zap size={11} /> Instant
                        </span>
                      )}
                      {s.badges.isHls && <span className="nuvio-badge">HLS</span>}
                      {s.badges.isTorrent && !s.badges.isCached && <span className="nuvio-badge">Torrent</span>}
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        color: 'var(--text-secondary)',
                        whiteSpace: 'pre-line',
                        lineHeight: 1.4,
                        wordBreak: 'break-word',
                      }}
                    >
                      {s.description}
                    </div>
                  </div>
                  <div
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 99,
                      background: 'var(--accent)',
                      color: 'var(--on-accent)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    {isBusy ? <Loader2 size={16} className="spin" /> : s.externalUrl ? <ExternalLink size={16} /> : <Play size={16} fill="currentColor" />}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
