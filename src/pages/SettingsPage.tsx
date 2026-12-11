import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Check,
  Database,
  Download,
  Film,
  Info,
  KeyRound,
  Layout,
  LogIn,
  LogOut,
  Palette,
  RefreshCw,
  Server,
  Sparkles,
  Upload,
  User,
} from 'lucide-react';
import { useNuvio } from '../context/NuvioContext';
import { testDebridConnection } from '../lib/debrid';
import { loadServerConfiguration, resetToOfficialServer, saveCustomServerConfiguration } from '../lib/supabase';
import { startTraktDeviceAuth } from '../lib/trakt';
import { NUVIO_THEMES } from '../styles/themes';
import type { AppThemeId, DesktopNavLayout, NavBarStyle, PlayerSettings } from '../types/nuvio';

type SettingsSection = 'account' | 'appearance' | 'catalogs' | 'playback' | 'debrid' | 'integrations' | 'about';

export function SettingsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialSection = (searchParams.get('section') as SettingsSection) || 'account';
  const [section, setSection] = useState<SettingsSection>(initialSection);

  const {
    activeProfile,
    addons,
    appearance,
    catalogPrefs,
    debridSettings,
    integrationSettings,
    lastSyncedAt,
    playerSettings,
    setShowProfileGate,
    showToast,
    signOut,
    syncing,
    syncNow,
    updateAppearance,
    updateCatalogPrefs,
    updateDebridSettings,
    updateIntegrationSettings,
    updatePlayerSettings,
    user,
  } = useNuvio();

  const currentServer = loadServerConfiguration();
  const [serverUrl, setServerUrl] = useState(currentServer.backendUrl);
  const [serverKey, setServerKey] = useState(currentServer.publishableKey);
  const [testingDebrid, setTestingDebrid] = useState<string | null>(null);
  const [traktPrompt, setTraktPrompt] = useState<{ code: string; url: string } | null>(null);

  const selectSection = (s: SettingsSection) => {
    setSection(s);
    setSearchParams({ section: s }, { replace: true });
  };

  const discoveredCatalogs = useMemo(() => {
    const list: Array<{ key: string; addonUrl: string; catalogId: string; type: string; title: string; visible: boolean }> = [];
    for (const addon of addons) {
      if (!addon.enabled || !addon.manifest) continue;
      for (const cat of addon.manifest.catalogs || []) {
        if (cat.extra?.some((e) => e.isRequired)) continue;
        const key = `${addon.manifestUrl}::${cat.type}::${cat.id}`;
        const pref = catalogPrefs.find((p) => p.key === key);
        list.push({
          key,
          addonUrl: addon.manifestUrl,
          catalogId: cat.id,
          type: cat.type,
          title: pref?.customTitle || cat.name || cat.id,
          visible: pref ? pref.visible : true,
        });
      }
    }
    return list;
  }, [addons, catalogPrefs]);

  const handleTestDebrid = async (service: 'realdebrid' | 'alldebrid' | 'torbox' | 'premiumize', key: string) => {
    setTestingDebrid(service);
    try {
      const msg = await testDebridConnection(service, key);
      showToast(msg, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Debrid check failed', 'error');
    } finally {
      setTestingDebrid(null);
    }
  };

  const handleExportBackup = () => {
    const dump: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('nuvio_')) {
        dump[k] = localStorage.getItem(k) || '';
      }
    }
    const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `nuvio-web-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    showToast('Exported Nuvio settings backup', 'success');
  };

  const handleImportBackup = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}')) as Record<string, string>;
        for (const [k, v] of Object.entries(parsed)) {
          if (k.startsWith('nuvio_') && typeof v === 'string') {
            localStorage.setItem(k, v);
          }
        }
        showToast('Backup imported. Reloading...', 'success');
        window.setTimeout(() => window.location.reload(), 700);
      } catch {
        showToast('Invalid backup JSON file', 'error');
      }
    };
    reader.readAsText(file);
  };

  const navItems: Array<{ id: SettingsSection; label: string; icon: typeof User }> = [
    { id: 'account', label: 'Account & Sync', icon: User },
    { id: 'appearance', label: 'Appearance', icon: Palette },
    { id: 'catalogs', label: 'Home & Catalogs', icon: Layout },
    { id: 'playback', label: 'Playback & Subtitles', icon: Film },
    { id: 'debrid', label: 'Debrid Services', icon: KeyRound },
    { id: 'integrations', label: 'TMDB & Trakt', icon: Sparkles },
    { id: 'about', label: 'Data & About', icon: Info },
  ];

  return (
    <div className={`nuvio-page ${appearance.navLayout === 'TopBar' ? 'with-topbar' : ''}`}>
      <h1 style={{ margin: '0 0 24px', fontSize: 28, fontWeight: 700, letterSpacing: '-0.02em' }}>Settings</h1>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(210px, 250px) 1fr', gap: 24, alignItems: 'start' }}>
        {/* Left Category Pane */}
        <div className="nuvio-card" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectSection(item.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '11px 14px',
                  borderRadius: 12,
                  fontSize: 14,
                  fontWeight: 600,
                  textAlign: 'left',
                  background: active ? 'color-mix(in srgb, var(--accent) 18%, transparent)' : 'transparent',
                  color: active ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                <Icon size={17} />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Right Detail Pane */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18, minWidth: 0 }}>
          {section === 'account' && (
            <>
              <div className="nuvio-card" style={{ padding: 22 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    <div
                      className="nuvio-avatar"
                      style={{ width: 50, height: 50, borderRadius: 14, fontSize: 20, background: activeProfile.avatarColorHex }}
                    >
                      {activeProfile.name.slice(0, 1).toUpperCase()}
                    </div>
                    <div>
                      <div style={{ fontSize: 17, fontWeight: 700 }}>{activeProfile.name}</div>
                      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                        {user ? user.email : 'Guest Mode (Local Storage)'}
                      </div>
                      {lastSyncedAt && (
                        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                          Last synced: {new Date(lastSyncedAt).toLocaleTimeString()}
                        </div>
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    <button type="button" className="nuvio-btn nuvio-btn-glass" onClick={() => setShowProfileGate(true)}>
                      Switch Profile
                    </button>
                    {user ? (
                      <>
                        <button type="button" className="nuvio-btn nuvio-btn-primary" onClick={() => void syncNow()} disabled={syncing}>
                          <RefreshCw size={15} className={syncing ? 'spin' : ''} /> Sync Now
                        </button>
                        <button type="button" className="nuvio-btn nuvio-btn-glass" onClick={() => void signOut()}>
                          <LogOut size={15} /> Sign Out
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="nuvio-btn nuvio-btn-primary"
                        onClick={() => {
                          localStorage.removeItem('nuvio_guest_mode');
                          window.location.href = '/';
                        }}
                      >
                        <LogIn size={15} /> Sign In / Sync
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="nuvio-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16, fontWeight: 700 }}>
                  <Server size={18} style={{ color: 'var(--accent)' }} /> Nuvio Sync Server
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                    Backend URL
                  </label>
                  <input className="nuvio-input" value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                    Publishable Anon Key
                  </label>
                  <input className="nuvio-input" value={serverKey} onChange={(e) => setServerKey(e.target.value)} />
                </div>
                <div style={{ display: 'flex', gap: 10 }}>
                  <button
                    type="button"
                    className="nuvio-btn nuvio-btn-primary"
                    onClick={() => {
                      saveCustomServerConfiguration(serverUrl, serverKey);
                      showToast('Saved server configuration', 'success');
                    }}
                  >
                    Save Server
                  </button>
                  <button
                    type="button"
                    className="nuvio-btn nuvio-btn-glass"
                    onClick={() => {
                      const official = resetToOfficialServer();
                      setServerUrl(official.backendUrl);
                      setServerKey(official.publishableKey);
                      showToast('Reset to Official Nuvio Server', 'info');
                    }}
                  >
                    Reset to Official
                  </button>
                </div>
              </div>
            </>
          )}

          {section === 'appearance' && (
            <>
              <div className="nuvio-card" style={{ padding: 22 }}>
                <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 14 }}>Color Theme</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(136px, 1fr))', gap: 10 }}>
                  {NUVIO_THEMES.map((theme) => {
                    const selected = appearance.theme === theme.id;
                    return (
                      <button
                        key={theme.id}
                        type="button"
                        onClick={() => updateAppearance({ theme: theme.id as AppThemeId })}
                        style={{
                          padding: 12,
                          borderRadius: 14,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          background: selected ? 'rgba(255,255,255,0.09)' : 'rgba(255,255,255,0.03)',
                          border: selected ? '1.5px solid var(--accent)' : '1px solid var(--border)',
                        }}
                      >
                        <span
                          style={{
                            width: 24,
                            height: 24,
                            borderRadius: 99,
                            background: theme.gradient,
                            flexShrink: 0,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {selected && <Check size={13} color={theme.onAccent} strokeWidth={3} />}
                        </span>
                        <span style={{ fontSize: 13, fontWeight: 600 }}>{theme.label}</span>
                      </button>
                    );
                  })}
                </div>

                {appearance.theme === 'CUSTOM' && (
                  <div style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 12 }}>
                    <label style={{ fontSize: 13 }}>Custom Accent Color:</label>
                    <input
                      type="color"
                      value={appearance.customAccentHex}
                      onChange={(e) => updateAppearance({ customAccentHex: e.target.value })}
                    />
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{appearance.customAccentHex}</span>
                  </div>
                )}
              </div>

              <div className="nuvio-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: 15, fontWeight: 600 }}>AMOLED Pure Black</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Use #000000 background for OLED displays</div>
                  </div>
                  <button
                    type="button"
                    className={`nuvio-pill ${appearance.amoled ? 'active' : ''}`}
                    onClick={() => updateAppearance({ amoled: !appearance.amoled })}
                  >
                    {appearance.amoled ? 'On' : 'Off'}
                  </button>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                  <div>
                    <div style={{ fontSize: 15, fontWeight: 600 }}>Desktop Navigation Layout</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      Switch between NuvioDesktop Left Sidebar and Floating Glass Top Bar
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {(['Sidebar', 'TopBar'] as DesktopNavLayout[]).map((layout) => (
                      <button
                        key={layout}
                        type="button"
                        className={`nuvio-pill ${appearance.navLayout === layout ? 'active' : ''}`}
                        onClick={() => updateAppearance({ navLayout: layout })}
                      >
                        {layout === 'Sidebar' ? 'Sidebar' : 'Top Bar'}
                      </button>
                    ))}
                  </div>
                </div>

                {appearance.navLayout === 'TopBar' && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                    <div>
                      <div style={{ fontSize: 15, fontWeight: 600 }}>Top Bar Style</div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        Adaptive collapses labels over the Hero banner and expands on hover
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      {(['ADAPTIVE', 'EXPANDED', 'COMPACT'] as NavBarStyle[]).map((st) => (
                        <button
                          key={st}
                          type="button"
                          className={`nuvio-pill ${appearance.navBarStyle === st ? 'active' : ''}`}
                          onClick={() => updateAppearance({ navBarStyle: st })}
                        >
                          {st.charAt(0) + st.slice(1).toLowerCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: 15, fontWeight: 600 }}>Hero Featured Carousel</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Show full-bleed showcase banner on Home</div>
                  </div>
                  <button
                    type="button"
                    className={`nuvio-pill ${appearance.heroEnabled ? 'active' : ''}`}
                    onClick={() => updateAppearance({ heroEnabled: !appearance.heroEnabled })}
                  >
                    {appearance.heroEnabled ? 'On' : 'Off'}
                  </button>
                </div>
              </div>
            </>
          )}

          {section === 'catalogs' && (
            <div className="nuvio-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 16, fontWeight: 700 }}>Home Catalog Visibility</div>
              {discoveredCatalogs.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>No active catalogs found.</div>
              ) : (
                discoveredCatalogs.map((cat) => (
                  <div
                    key={cat.key}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 14px',
                      borderRadius: 12,
                      background: 'rgba(255,255,255,0.04)',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>{cat.title}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'capitalize' }}>
                        {cat.type}
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`nuvio-pill ${cat.visible ? 'active' : ''}`}
                      onClick={() => {
                        const existing = catalogPrefs.filter((p) => p.key !== cat.key);
                        updateCatalogPrefs([...existing, { ...cat, visible: !cat.visible }]);
                      }}
                    >
                      {cat.visible ? 'Visible' : 'Hidden'}
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {section === 'playback' && (
            <div className="nuvio-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ fontSize: 16, fontWeight: 700 }}>Playback &amp; Subtitles</div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>Auto-Play Next Episode</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Automatically start next episode on finish</div>
                </div>
                <button
                  type="button"
                  className={`nuvio-pill ${playerSettings.autoPlayNext ? 'active' : ''}`}
                  onClick={() => updatePlayerSettings({ autoPlayNext: !playerSettings.autoPlayNext })}
                >
                  {playerSettings.autoPlayNext ? 'On' : 'Off'}
                </button>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>Default Playback Speed</div>
                <select
                  className="nuvio-input"
                  style={{ width: 130, height: 38 }}
                  value={playerSettings.defaultSpeed}
                  onChange={(e) => updatePlayerSettings({ defaultSpeed: Number(e.target.value) })}
                >
                  {[0.75, 1, 1.25, 1.5, 2].map((sp) => (
                    <option key={sp} value={sp}>
                      {sp}x
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>Subtitle Font Size ({playerSettings.subtitleFontSize}px)</div>
                <input
                  type="range"
                  min={16}
                  max={48}
                  step={2}
                  value={playerSettings.subtitleFontSize}
                  onChange={(e) => updatePlayerSettings({ subtitleFontSize: Number(e.target.value) })}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>External Player Fallback Scheme</div>
                <select
                  className="nuvio-input"
                  style={{ width: 150, height: 38 }}
                  value={playerSettings.externalPlayerScheme}
                  onChange={(e) =>
                    updatePlayerSettings({
                      externalPlayerScheme: e.target.value as PlayerSettings['externalPlayerScheme'],
                    })
                  }
                >
                  <option value="none">None</option>
                  <option value="vlc">VLC</option>
                  <option value="iina">IINA (macOS)</option>
                  <option value="mpv">MPV</option>
                  <option value="infuse">Infuse</option>
                </select>
              </div>
            </div>
          )}

          {section === 'debrid' && (
            <div className="nuvio-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <div style={{ fontSize: 16, fontWeight: 700 }}>Debrid Providers</div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
                  Stored locally in your browser. Unlocks instant direct HTTPS playback for torrent/infoHash streams.
                </div>
              </div>

              {(
                [
                  { id: 'realdebrid', label: 'Real-Debrid API Key', field: 'realDebridKey' as const },
                  { id: 'alldebrid', label: 'AllDebrid API Key', field: 'allDebridKey' as const },
                  { id: 'torbox', label: 'TorBox API Key', field: 'torBoxKey' as const },
                  { id: 'premiumize', label: 'Premiumize API Key', field: 'premiumizeKey' as const },
                ] as const
              ).map((svc) => (
                <div key={svc.id}>
                  <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                    {svc.label}
                  </label>
                  <div style={{ display: 'flex', gap: 10 }}>
                    <input
                      type="password"
                      className="nuvio-input"
                      placeholder={`Paste ${svc.label}`}
                      value={debridSettings[svc.field]}
                      onChange={(e) => updateDebridSettings({ [svc.field]: e.target.value })}
                    />
                    <button
                      type="button"
                      className="nuvio-btn nuvio-btn-glass"
                      disabled={testingDebrid === svc.id || !debridSettings[svc.field].trim()}
                      onClick={() => void handleTestDebrid(svc.id, debridSettings[svc.field])}
                    >
                      {testingDebrid === svc.id ? 'Testing...' : 'Test'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {section === 'integrations' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="nuvio-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ fontSize: 16, fontWeight: 700 }}>TMDB Metadata Enrichment (Optional)</div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                  Add a TMDB v3 API key to unlock People search, actor filmographies, and More Like This recommendations.
                </div>
                <input
                  type="password"
                  className="nuvio-input"
                  placeholder="TMDB v3 API Key"
                  value={integrationSettings.tmdbApiKey}
                  onChange={(e) => updateIntegrationSettings({ tmdbApiKey: e.target.value })}
                />
              </div>

              <div className="nuvio-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <img src="/assets/trakt_logo_wordmark.svg" alt="Trakt" style={{ height: 20 }} />
                  <span style={{ fontSize: 16, fontWeight: 700 }}>Trakt Scrobbling</span>
                </div>
                <input
                  className="nuvio-input"
                  placeholder="Trakt Client ID"
                  value={integrationSettings.traktClientId}
                  onChange={(e) => updateIntegrationSettings({ traktClientId: e.target.value })}
                />
                <div style={{ display: 'flex', gap: 10 }}>
                  <button
                    type="button"
                    className="nuvio-btn nuvio-btn-primary"
                    disabled={!integrationSettings.traktClientId.trim()}
                    onClick={async () => {
                      try {
                        const res = await startTraktDeviceAuth(integrationSettings.traktClientId);
                        setTraktPrompt({ code: res.user_code, url: res.verification_url });
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : 'Trakt auth failed', 'error');
                      }
                    }}
                  >
                    Connect Trakt
                  </button>
                  {traktPrompt && (
                    <a href={traktPrompt.url} target="_blank" rel="noreferrer" className="nuvio-btn nuvio-btn-glass">
                      Authorize Code: {traktPrompt.code}
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}

          {section === 'about' && (
            <div className="nuvio-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <Database size={20} style={{ color: 'var(--accent)' }} />
                <div>
                  <div style={{ fontSize: 16, fontWeight: 700 }}>Nuvio Web v1.1.41</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Browser Edition inspired by NuvioDesktop · GNU GPLv3
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button type="button" className="nuvio-btn nuvio-btn-glass" onClick={handleExportBackup}>
                  <Download size={15} /> Export Settings Backup
                </button>
                <label className="nuvio-btn nuvio-btn-glass" style={{ cursor: 'pointer' }}>
                  <Upload size={15} /> Import Backup
                  <input
                    type="file"
                    accept=".json"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleImportBackup(f);
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="nuvio-btn nuvio-btn-glass"
                  onClick={() => navigate('/addons')}
                >
                  Manage Addons
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
