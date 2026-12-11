import { Fragment, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Code2,
  Database,
  Download,
  ExternalLink,
  Film,
  FlaskConical,
  Info,
  KeyRound,
  Layout,
  LogIn,
  LogOut,
  Palette,
  Plus,
  Puzzle,
  RefreshCw,
  Server,
  Sparkles,
  Trash2,
  Upload,
  User,
  Users,
} from 'lucide-react';
import { useNuvio } from '../context/NuvioContext';
import { RECOMMENDED_ADDONS } from '../lib/addons';
import { testDebridConnection } from '../lib/debrid';
import { endWatchParty, joinWatchParty, leaveWatchParty } from '../lib/party';
import { executePluginScraper } from '../lib/plugins';
import { loadServerConfiguration, resetToOfficialServer, saveCustomServerConfiguration } from '../lib/supabase';
import { startTraktDeviceAuth } from '../lib/trakt';
import { NUVIO_THEMES } from '../styles/themes';
import type { AppThemeId, DesktopNavLayout, NavBarStyle, PlayerSettings } from '../types/nuvio';

type SettingsSection =
  | 'account'
  | 'party'
  | 'appearance'
  | 'catalogs'
  | 'addons'
  | 'plugins'
  | 'playback'
  | 'debrid'
  | 'integrations'
  | 'about';

export function SettingsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialSection = (searchParams.get('section') as SettingsSection) || 'account';
  const [section, setSection] = useState<SettingsSection>(initialSection);

  const {
    activeParty,
    activeProfile,
    addons,
    appearance,
    catalogPrefs,
    debridSettings,
    installAddon,
    installPluginRepo,
    integrationSettings,
    lastSyncedAt,
    moveAddon,
    playerSettings,
    plugins,
    refreshAddon,
    removeAddon,
    removePluginRepo,
    setActiveParty,
    setShowProfileGate,
    showToast,
    signOut,
    syncing,
    syncNow,
    toggleAddon,
    togglePluginScraper,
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
  const [addonUrl, setAddonUrl] = useState('');
  const [pluginUrl, setPluginUrl] = useState('');
  const [busyAddon, setBusyAddon] = useState(false);
  const [testOutput, setTestOutput] = useState('');
  const [partyCodeInput, setPartyCodeInput] = useState('');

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

  const groups: Array<{
    items: Array<{ id?: SettingsSection; label: string; desc: string; icon: typeof User; onClick?: () => void }>;
  }> = [
    {
      items: [
        { id: 'account', label: 'Account', desc: user ? user.email : 'Guest Mode & Cloud Sync', icon: User },
        {
          label: 'Switch Profile',
          desc: `Active: ${activeProfile.name}`,
          icon: Users,
          onClick: () => setShowProfileGate(true),
        },
        { id: 'party', label: 'Watch Party', desc: activeParty ? `Room ${activeParty.code}` : 'Join or manage room', icon: Users },
      ],
    },
    {
      items: [
        { id: 'appearance', label: 'Appearance', desc: 'Theme, AMOLED & Accent', icon: Palette },
        { id: 'catalogs', label: 'Home & Catalogs', desc: 'Hero & catalog visibility', icon: Layout },
      ],
    },
    {
      items: [
        { id: 'addons', label: 'Addons', desc: `${addons.length} installed`, icon: Puzzle },
        { id: 'plugins', label: 'Plugins', desc: `${plugins.length} JS repositories`, icon: Code2 },
        { id: 'playback', label: 'Playback & Subtitles', desc: 'Speed, subtitles & external player', icon: Film },
      ],
    },
    {
      items: [
        { id: 'debrid', label: 'Debrid', desc: 'Real-Debrid, AllDebrid, TorBox', icon: KeyRound },
        { id: 'integrations', label: 'Integrations', desc: 'TMDB & Trakt scrobbling', icon: Sparkles },
      ],
    },
    {
      items: [{ id: 'about', label: 'Data & About', desc: 'Backup, export & version', icon: Info }],
    },
  ];

  return (
    <div className={`nuvio-page ${appearance.navLayout === 'TopBar' ? 'with-topbar' : ''}`}>
      <h1 className="nuvio-page-title" style={{ marginBottom: 24 }}>Settings</h1>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 330px) 1fr', gap: 24, alignItems: 'start' }}>
        {/* Left SettingsRootPage Grouped Cards */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {groups.map((group, gIdx) => (
            <div key={gIdx} className="nuvio-card" style={{ overflow: 'hidden' }}>
              {group.items.map((item, iIdx) => {
                const Icon = item.icon;
                const active = item.id ? section === item.id : false;
                return (
                  <Fragment key={item.label}>
                    {iIdx > 0 && (
                      <div style={{ height: '0.5px', background: 'var(--border)', marginLeft: 56 }} />
                    )}
                    <button
                      type="button"
                      onClick={() => (item.onClick ? item.onClick() : item.id && selectSection(item.id))}
                      style={{
                        width: '100%',
                        padding: '14px 16px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 14,
                        textAlign: 'left',
                        background: active ? 'color-mix(in srgb, var(--accent) 14%, transparent)' : 'transparent',
                        transition: 'background-color 150ms ease',
                      }}
                    >
                      <span
                        style={{
                          width: 30,
                          height: 30,
                          borderRadius: 10,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: active ? 'var(--accent)' : 'var(--text-secondary)',
                          flexShrink: 0,
                        }}
                      >
                        <Icon size={18} />
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 14.5, fontWeight: 600, color: active ? 'var(--accent)' : 'var(--text-primary)' }}>
                          {item.label}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.desc}
                        </div>
                      </div>
                      <ChevronRight size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                    </button>
                  </Fragment>
                );
              })}
            </div>
          ))}
        </div>

        {/* Right Detail Pane */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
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

          {section === 'party' && (
            <div className="nuvio-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ fontSize: 17, fontWeight: 700 }}>Watch Party</div>
              {activeParty ? (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>ACTIVE CODE</div>
                      <div style={{ fontSize: 28, fontWeight: 700, color: 'var(--accent)' }}>{activeParty.code}</div>
                    </div>
                    <button
                      type="button"
                      className="nuvio-btn nuvio-btn-glass"
                      style={{ color: 'var(--error)' }}
                      onClick={async () => {
                        const isHost = activeParty.host_member_id === activeParty.member_id;
                        if (isHost) await endWatchParty(activeParty.id).catch(() => undefined);
                        else await leaveWatchParty(activeParty.id).catch(() => undefined);
                        setActiveParty(null);
                      }}
                    >
                      Leave / End
                    </button>
                  </div>
                </>
              ) : (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!user) {
                      showToast('Sign in to join a Watch Party', 'info');
                      return;
                    }
                    try {
                      const p = await joinWatchParty(partyCodeInput, activeProfile.name, activeProfile.profileIndex);
                      setActiveParty(p);
                      showToast(`Joined Watch Party ${p.code}`, 'success');
                      if (p.media?.content_id) {
                        navigate(`/details/${encodeURIComponent(p.media.content_type)}/${encodeURIComponent(p.media.content_id)}`);
                      }
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : 'Failed to join party', 'error');
                    }
                  }}
                  style={{ display: 'flex', gap: 10 }}
                >
                  <input
                    className="nuvio-input"
                    placeholder="Enter 6-character Watch Party code"
                    value={partyCodeInput}
                    onChange={(e) => setPartyCodeInput(e.target.value)}
                  />
                  <button type="submit" className="nuvio-btn nuvio-btn-primary" disabled={!partyCodeInput.trim()}>
                    Join
                  </button>
                </form>
              )}
            </div>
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
                          border: selected ? '1.5px solid var(--accent)' : '0.5px solid var(--border)',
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
                      Switch between NuvioDesktop Left Sidebar and Floating Top Bar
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

          {section === 'addons' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!addonUrl.trim()) return;
                  setBusyAddon(true);
                  try {
                    await installAddon(addonUrl);
                    setAddonUrl('');
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : 'Failed to install addon', 'error');
                  } finally {
                    setBusyAddon(false);
                  }
                }}
                className="nuvio-card"
                style={{ padding: 18, display: 'flex', gap: 10, flexWrap: 'wrap' }}
              >
                <input
                  className="nuvio-input"
                  style={{ flex: 1, minWidth: 220 }}
                  placeholder="Paste addon manifest URL (https://... or stremio://...)"
                  value={addonUrl}
                  onChange={(e) => setAddonUrl(e.target.value)}
                />
                <button type="submit" className="nuvio-btn nuvio-btn-primary" disabled={busyAddon || !addonUrl.trim()}>
                  <Plus size={16} /> Install
                </button>
              </form>

              <div className="nuvio-card" style={{ overflow: 'hidden' }}>
                {addons.map((addon, idx) => {
                  const name = addon.userSetName || addon.manifest?.name || addon.manifestUrl;
                  return (
                    <Fragment key={addon.manifestUrl}>
                      {idx > 0 && <div style={{ height: '0.5px', background: 'var(--border)' }} />}
                      <div
                        style={{
                          padding: 16,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12,
                          flexWrap: 'wrap',
                        }}
                      >
                        <div style={{ flex: 1, minWidth: 200 }}>
                          <div style={{ fontSize: 15, fontWeight: 700 }}>{name}</div>
                          <div style={{ fontSize: 12, color: addon.errorMessage ? 'var(--error)' : 'var(--text-muted)', marginTop: 2 }}>
                            {addon.errorMessage || addon.manifest?.description || addon.manifestUrl}
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <button type="button" className="nuvio-btn nuvio-btn-glass" style={{ width: 32, height: 32, padding: 0 }} disabled={idx === 0} onClick={() => moveAddon(idx, -1)}>
                            <ArrowUp size={14} />
                          </button>
                          <button type="button" className="nuvio-btn nuvio-btn-glass" style={{ width: 32, height: 32, padding: 0 }} disabled={idx === addons.length - 1} onClick={() => moveAddon(idx, 1)}>
                            <ArrowDown size={14} />
                          </button>
                          <button type="button" className="nuvio-btn nuvio-btn-glass" style={{ width: 32, height: 32, padding: 0 }} onClick={() => void refreshAddon(addon.manifestUrl)}>
                            <RefreshCw size={14} />
                          </button>
                          {addon.manifest?.behaviorHints?.configurable && (
                            <a href={addon.manifestUrl.replace(/\/manifest\.json.*/, '/configure')} target="_blank" rel="noreferrer" className="nuvio-btn nuvio-btn-glass" style={{ width: 32, height: 32, padding: 0 }}>
                              <ExternalLink size={14} />
                            </a>
                          )}
                          <button type="button" className={`nuvio-pill ${addon.enabled ? 'active' : ''}`} onClick={() => toggleAddon(addon.manifestUrl, !addon.enabled)}>
                            {addon.enabled ? 'On' : 'Off'}
                          </button>
                          <button type="button" className="nuvio-btn nuvio-btn-glass" style={{ width: 32, height: 32, padding: 0, color: 'var(--error)' }} onClick={() => removeAddon(addon.manifestUrl)}>
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    </Fragment>
                  );
                })}
              </div>

              <div className="nuvio-card" style={{ padding: 18 }}>
                <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 12 }}>Recommended Addons</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 12 }}>
                  {RECOMMENDED_ADDONS.map((rec) => {
                    const installed = addons.some((a) => a.manifestUrl === rec.url);
                    return (
                      <div key={rec.url} style={{ padding: 14, borderRadius: 16, background: 'rgba(255,255,255,0.04)', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 10 }}>
                        <div>
                          <div style={{ fontSize: 14, fontWeight: 700 }}>{rec.name}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>{rec.description}</div>
                        </div>
                        <button
                          type="button"
                          className={`nuvio-btn ${installed ? 'nuvio-btn-glass' : 'nuvio-btn-primary'}`}
                          style={{ height: 34 }}
                          disabled={installed || busyAddon}
                          onClick={async () => {
                            setBusyAddon(true);
                            try {
                              await installAddon(rec.url);
                            } finally {
                              setBusyAddon(false);
                            }
                          }}
                        >
                          {installed ? 'Installed' : 'Install'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {section === 'plugins' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!pluginUrl.trim()) return;
                  try {
                    await installPluginRepo(pluginUrl);
                    setPluginUrl('');
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : 'Failed to install plugin repo', 'error');
                  }
                }}
                className="nuvio-card"
                style={{ padding: 18, display: 'flex', gap: 10, flexWrap: 'wrap' }}
              >
                <input
                  className="nuvio-input"
                  style={{ flex: 1, minWidth: 220 }}
                  placeholder="Paste Nuvio JS Plugin Repository manifest URL..."
                  value={pluginUrl}
                  onChange={(e) => setPluginUrl(e.target.value)}
                />
                <button type="submit" className="nuvio-btn nuvio-btn-primary" disabled={!pluginUrl.trim()}>
                  <Plus size={16} /> Add Repo
                </button>
              </form>

              {testOutput && (
                <div className="nuvio-card" style={{ padding: 14, fontSize: 13, color: 'var(--accent)' }}>
                  {testOutput}
                </div>
              )}

              {plugins.map((repo) => (
                <div key={repo.manifestUrl} className="nuvio-card" style={{ padding: 18 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <div style={{ fontSize: 16, fontWeight: 700 }}>{repo.name}</div>
                    <button type="button" className="nuvio-btn nuvio-btn-glass" style={{ color: 'var(--error)' }} onClick={() => removePluginRepo(repo.manifestUrl)}>
                      <Trash2 size={14} /> Remove
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {repo.scrapers.map((sc) => (
                      <div key={sc.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 10, borderRadius: 12, background: 'rgba(255,255,255,0.04)' }}>
                        <span style={{ fontSize: 14, fontWeight: 600 }}>{sc.name}</span>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            type="button"
                            className="nuvio-btn nuvio-btn-glass"
                            style={{ height: 30 }}
                            onClick={async () => {
                              setTestOutput(`Testing ${sc.name}...`);
                              try {
                                const res = await executePluginScraper(repo, sc, '27205', 'movie');
                                setTestOutput(`${sc.name}: returned ${res.length} stream(s).`);
                              } catch (err) {
                                setTestOutput(`${sc.name} error: ${err instanceof Error ? err.message : String(err)}`);
                              }
                            }}
                          >
                            <FlaskConical size={13} /> Test
                          </button>
                          <button
                            type="button"
                            className={`nuvio-pill ${sc.enabled ? 'active' : ''}`}
                            onClick={() => togglePluginScraper(repo.manifestUrl, sc.id, !sc.enabled)}
                          >
                            {sc.enabled ? 'On' : 'Off'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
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
                    Browser Edition · NuvioDesktop Parity · GNU GPLv3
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
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
