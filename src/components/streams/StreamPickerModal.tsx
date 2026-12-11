import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Copy, ExternalLink, Loader2, Play, RefreshCw, Settings, Zap } from 'lucide-react';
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
  logo?: string;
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
  const [providerFilter, setProviderFilter] = useState<string>('ALL');
  const [qualityFilter, setQualityFilter] = useState<'ALL' | '4K' | '1080P'>('ALL');
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [torrentFallbackStream, setTorrentFallbackStream] = useState<NormalizedStream | null>(null);
  const [customUrlOpen, setCustomUrlOpen] = useState(false);
  const [customUrl, setCustomUrl] = useState('');
  const [logoFailed, setLogoFailed] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const loadSources = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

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
  }, [addons, plugins, target, reloadNonce]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const providerNames = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const s of streams) {
      if (!seen.has(s.addonName)) {
        seen.add(s.addonName);
        list.push(s.addonName);
      }
    }
    return list;
  }, [streams]);

  const groupedStreams = useMemo(() => {
    const filtered = streams.filter((s) => {
      if (providerFilter !== 'ALL' && s.addonName !== providerFilter) return false;
      if (qualityFilter === '4K' && s.badges.resolution !== '4K') return false;
      if (qualityFilter === '1080P' && s.badges.resolution !== '1080p') return false;
      return true;
    });

    const groups = new Map<string, NormalizedStream[]>();
    for (const s of filtered) {
      const existing = groups.get(s.addonName) || [];
      existing.push(s);
      groups.set(s.addonName, existing);
    }
    return Array.from(groups.entries());
  }, [streams, providerFilter, qualityFilter]);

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

  const backdropUrl = target.background || target.poster;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 850,
        background: 'var(--bg)',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Full-bleed blurred backdrop + cinematic scrim (matches desktop_streams.png) */}
      {backdropUrl && (
        <img
          src={backdropUrl}
          alt=""
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            objectPosition: 'center 25%',
            filter: 'brightness(0.65)',
          }}
        />
      )}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'radial-gradient(circle at 25% 50%, rgba(0,0,0,0.38) 0%, rgba(0,0,0,0.72) 100%)',
        }}
      />

      {/* Top-left circular back button */}
      <button
        type="button"
        aria-label="Back"
        onClick={onClose}
        style={{
          position: 'absolute',
          top: 28,
          left: 36,
          zIndex: 5,
          width: 48,
          height: 48,
          borderRadius: 999,
          background: 'rgba(0, 0, 0, 0.38)',
          color: '#FFFFFF',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          backdropFilter: 'blur(12px)',
        }}
      >
        <ArrowLeft size={22} />
      </button>

      {/* Two-Column Streams Screen Grid */}
      <div
        style={{
          position: 'relative',
          zIndex: 2,
          flex: 1,
          minHeight: 0,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
          alignItems: 'stretch',
          gap: 32,
          padding: '84px 36px 28px',
        }}
      >
        {/* Left Column: Centered Title / Logo & Episode Context */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            padding: '0 24px',
          }}
        >
          {target.logo && !logoFailed ? (
            <img
              src={target.logo}
              alt={target.title}
              onError={() => setLogoFailed(true)}
              style={{
                maxHeight: 110,
                maxWidth: 'min(420px, 85%)',
                objectFit: 'contain',
                marginBottom: 14,
                filter: 'drop-shadow(0 8px 24px rgba(0,0,0,0.7))',
              }}
            />
          ) : (
            <h1
              style={{
                margin: '0 0 10px',
                fontSize: 'clamp(28px, 3vw, 38px)',
                fontWeight: 800,
                color: '#FFFFFF',
                textShadow: '0 4px 20px rgba(0,0,0,0.75)',
              }}
            >
              {target.title}
            </h1>
          )}

          {target.subtitle && (
            <div
              style={{
                fontSize: 15,
                fontWeight: 600,
                color: 'rgba(245, 247, 248, 0.78)',
                maxWidth: 460,
                textShadow: '0 2px 12px rgba(0,0,0,0.7)',
              }}
            >
              {target.subtitle}
            </div>
          )}
        </div>

        {/* Right Column: Frosted Glass Stream List Container */}
        <div
          style={{
            background: 'rgba(14, 16, 18, 0.68)',
            backdropFilter: 'blur(28px) saturate(135%)',
            WebkitBackdropFilter: 'blur(28px) saturate(135%)',
            borderRadius: 24,
            border: '1px solid rgba(255,255,255,0.09)',
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
            maxHeight: 'calc(100vh - 112px)',
            overflow: 'hidden',
          }}
        >
          {/* Top Pill Controls */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
              padding: '18px 20px 14px',
              borderBottom: '0.5px solid rgba(255,255,255,0.07)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                aria-label="Refresh streams"
                onClick={loadSources}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 999,
                  background: 'rgba(255,255,255,0.09)',
                  color: '#F5F7F8',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <RefreshCw size={15} className={loadingProviders.length > 0 ? 'spin' : undefined} />
              </button>

              <button
                type="button"
                className={`nuvio-pill ${providerFilter === 'ALL' ? 'active' : ''}`}
                onClick={() => setProviderFilter('ALL')}
              >
                All
              </button>

              {providerNames.map((name) => (
                <button
                  key={name}
                  type="button"
                  className={`nuvio-pill ${providerFilter === name ? 'active' : ''}`}
                  onClick={() => setProviderFilter(name)}
                >
                  {name}
                </button>
              ))}

              {(['4K', '1080P'] as const).map((q) => (
                <button
                  key={q}
                  type="button"
                  className={`nuvio-pill ${qualityFilter === q ? 'active' : ''}`}
                  onClick={() => setQualityFilter((prev) => (prev === q ? 'ALL' : q))}
                >
                  {q}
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
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#969CA3' }}>
                <Loader2 size={14} className="spin" />
                Fetching {loadingProviders.length}...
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
                padding: '12px 20px',
                borderBottom: '0.5px solid rgba(255,255,255,0.07)',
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

          {/* Scrollable Stream Groups */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px 24px', display: 'flex', flexDirection: 'column', gap: 18 }}>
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
                      navigate('/settings?section=services');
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
            ) : groupedStreams.length === 0 && loadingProviders.length === 0 ? (
              <div style={{ padding: '48px 16px', textAlign: 'center', color: 'var(--text-muted)' }}>
                <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 6 }}>
                  No streams found
                </div>
                <div style={{ fontSize: 13, marginBottom: 18 }}>
                  Install a Stremio stream addon or Nuvio JS plugin in Addons to fetch playable sources.
                </div>
                <button
                  type="button"
                  className="nuvio-btn nuvio-btn-primary"
                  onClick={() => {
                    onClose();
                    navigate('/settings?section=services');
                  }}
                >
                  Open Services &amp; Addons
                </button>
              </div>
            ) : (
              groupedStreams.map(([provider, groupStreams]) => (
                <div key={provider} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#F5F7F8', paddingLeft: 2 }}>
                    {provider}
                  </div>
                  {groupStreams.map((s) => {
                    const isBusy = resolvingId === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        disabled={Boolean(resolvingId)}
                        onClick={() => void handleSelectStream(s)}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          padding: '15px 16px',
                          borderRadius: 16,
                          background: 'rgba(255, 255, 255, 0.06)',
                          border: '1px solid rgba(255, 255, 255, 0.06)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 14,
                          transition: 'background-color 140ms ease, border-color 140ms ease',
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = 'rgba(255, 255, 255, 0.11)';
                          e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.16)';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = 'rgba(255, 255, 255, 0.06)';
                          e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.06)';
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: 14, fontWeight: 700, color: '#FFFFFF', marginBottom: 6 }}>
                            {s.name}
                          </div>
                          <div
                            style={{
                              fontSize: 12.5,
                              color: 'rgba(245, 247, 248, 0.78)',
                              whiteSpace: 'pre-line',
                              lineHeight: 1.45,
                              wordBreak: 'break-word',
                            }}
                          >
                            {s.description}
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
                            {s.badges.sizeText && (
                              <span
                                style={{
                                  padding: '3px 8px',
                                  borderRadius: 6,
                                  background: 'rgba(0,0,0,0.45)',
                                  color: '#F5F7F8',
                                  fontSize: 11,
                                  fontWeight: 700,
                                }}
                              >
                                {`SIZE ${s.badges.sizeText.toUpperCase()}`}
                              </span>
                            )}
                            {s.badges.resolution && <span className="nuvio-badge">{s.badges.resolution}</span>}
                            {s.badges.hdr && <span className="nuvio-badge">{s.badges.hdr}</span>}
                            {s.badges.audio && <span className="nuvio-badge">{s.badges.audio}</span>}
                            {s.badges.isDualAudio && (
                              <span
                                className="nuvio-badge"
                                style={{ color: '#93C5FD', borderColor: 'rgba(147,197,253,0.45)', background: 'rgba(59,130,246,0.16)' }}
                              >
                                Dual Audio
                              </span>
                            )}
                            {s.badges.languages && s.badges.languages.length > 0 && (
                              <span
                                className="nuvio-badge"
                                style={{ color: '#E2E8F0', borderColor: 'rgba(226,232,240,0.32)' }}
                              >
                                {s.badges.languages.join(' / ')}
                              </span>
                            )}
                            {s.badges.isDubbed && !s.badges.isDualAudio && (
                              <span
                                className="nuvio-badge"
                                style={{ color: '#C4B5FD', borderColor: 'rgba(196,181,253,0.42)' }}
                              >
                                Dub
                              </span>
                            )}
                            {s.badges.isSubbed && !s.badges.isDualAudio && (
                              <span className="nuvio-badge">Sub</span>
                            )}
                            {s.badges.browserAudioRisk && (
                              <span
                                className="nuvio-badge"
                                title="TrueHD / DTS audio may require selecting a secondary AAC/FLAC/AC3 track in the browser"
                                style={{ color: '#FBBF24', borderColor: 'rgba(251,191,36,0.42)' }}
                              >
                                Codec Note
                              </span>
                            )}
                            {s.badges.isCached && (
                              <span className="nuvio-badge" style={{ color: '#22D37C', borderColor: 'rgba(34,211,124,0.4)' }}>
                                <Zap size={11} /> Instant
                              </span>
                            )}
                            {s.badges.isHls && <span className="nuvio-badge">HLS</span>}
                            {isBusy && <Loader2 size={14} className="spin" style={{ color: 'var(--accent)' }} />}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
