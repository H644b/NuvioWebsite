import { Fragment, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronRight,
  Code2,
  Database,
  Download,
  ExternalLink,
  Film,
  FlaskConical,
  HardDrive,
  Info,
  KeyRound,
  LayoutGrid,
  Link2,
  Lock,
  LogIn,
  LogOut,
  Palette,
  Play,
  Plus,
  Puzzle,
  RefreshCw,
  Server,
  Settings as SettingsIcon,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  User,
  Users,
} from 'lucide-react';
import { ProfileAvatar } from '../components/ProfileAvatar';
import { useNuvio } from '../context/NuvioContext';
import { RECOMMENDED_ADDONS } from '../lib/addons';
import { testDebridConnection } from '../lib/debrid';
import { endWatchParty, joinWatchParty, leaveWatchParty } from '../lib/party';
import { executePluginScraper } from '../lib/plugins';
import { loadServerConfiguration, resetToOfficialServer, saveCustomServerConfiguration } from '../lib/supabase';
import { startTraktDeviceAuth } from '../lib/trakt';
import { NUVIO_THEMES } from '../styles/themes';
import type { AppThemeId, DesktopNavLayout, NavBarStyle, PlayerSettings } from '../types/nuvio';

type CategoryId = 'you' | 'look' | 'media' | 'services' | 'system';

type SubPageId =
  | null
  | 'account'
  | 'profiles'
  | 'party'
  | 'appearance'
  | 'layout'
  | 'playback'
  | 'addons'
  | 'plugins'
  | 'debrid'
  | 'integrations'
  | 'server'
  | 'about';

function mapQuerySection(raw: string | null): { category: CategoryId; subpage: SubPageId } {
  switch (raw) {
    case 'account':
      return { category: 'you', subpage: 'account' };
    case 'party':
      return { category: 'you', subpage: 'party' };
    case 'appearance':
      return { category: 'look', subpage: 'appearance' };
    case 'catalogs':
    case 'layout':
      return { category: 'look', subpage: 'layout' };
    case 'playback':
      return { category: 'media', subpage: 'playback' };
    case 'addons':
      return { category: 'services', subpage: 'addons' };
    case 'plugins':
      return { category: 'services', subpage: 'plugins' };
    case 'debrid':
      return { category: 'services', subpage: 'debrid' };
    case 'integrations':
      return { category: 'services', subpage: 'integrations' };
    case 'services':
      return { category: 'services', subpage: null };
    case 'about':
      return { category: 'system', subpage: 'about' };
    default:
      return { category: 'look', subpage: null };
  }
}

export function SettingsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const mapped = mapQuerySection(searchParams.get('section'));
  const [category, setCategory] = useState<CategoryId>(mapped.category);
  const [subpage, setSubpage] = useState<SubPageId>(mapped.subpage);

  useEffect(() => {
    const m = mapQuerySection(searchParams.get('section'));
    setCategory(m.category);
    setSubpage(m.subpage);
  }, [searchParams]);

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
    updateProfilePinSetting,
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
  const [newPin, setNewPin] = useState('');
  const [currentPinInput, setCurrentPinInput] = useState('');
  const [busyPin, setBusyPin] = useState(false);

  const openCategory = (cat: CategoryId) => {
    setCategory(cat);
    setSubpage(null);
    setSearchParams({}, { replace: true });
  };

  const openSubpage = (sub: Exclude<SubPageId, null>) => {
    setSubpage(sub);
    setSearchParams({ section: sub }, { replace: true });
  };

  const discoveredCatalogs = useMemo(() => {
    const list: Array<{ key: string; addonUrl: string; catalogId: string; type: string; title: string; visible: boolean }> = [];
    for (const addon of addons) {
      if (!addon.enabled || !addon.manifest) continue;
      for (const cat of addon.manifest.catalogs || []) {
        if (cat.extra?.some((e) => e.isRequired)) continue;
        const key = `${addon.manifestUrl}::${cat.type}::${cat.id}`;
        const pref = catalogPrefs.find(
          (p) => p.key === key || (p.catalogId === cat.id && p.type === cat.type && (p.addonId === addon.manifest?.id || p.addonUrl === addon.manifestUrl)),
        );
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

  const categories: Array<{ id: CategoryId; label: string; Icon: typeof User }> = [
    { id: 'you', label: 'You', Icon: User },
    { id: 'look', label: 'Look', Icon: Palette },
    { id: 'media', label: 'Media', Icon: Play },
    { id: 'services', label: 'Services', Icon: Link2 },
    { id: 'system', label: 'System', Icon: SettingsIcon },
  ];

  const categoryRows: Record<
    CategoryId,
    Array<{
      id: Exclude<SubPageId, null>;
      title: string;
      subtitle: string;
      Icon: typeof User;
      onClick?: () => void;
    }>
  > = {
    you: [
      {
        id: 'account',
        title: 'Account & Cloud Sync',
        subtitle: user ? `${user.email} · Synced` : 'Guest mode · Sign in to sync',
        Icon: User,
      },
      {
        id: 'profiles',
        title: 'Profiles & PIN Lock',
        subtitle: `Active: ${activeProfile.name}${activeProfile.pinEnabled ? ' · PIN protected' : ''}`,
        Icon: Users,
      },
      {
        id: 'party',
        title: 'Watch Party',
        subtitle: activeParty ? `Active Room: ${activeParty.code}` : 'Host or join synchronized room',
        Icon: Sparkles,
      },
    ],
    look: [
      {
        id: 'appearance',
        title: 'Appearance',
        subtitle: 'Themes, app icon, and language',
        Icon: Palette,
      },
      {
        id: 'layout',
        title: 'Layout',
        subtitle: 'Home, cards, details, streams, and navigation',
        Icon: LayoutGrid,
      },
    ],
    media: [
      {
        id: 'playback',
        title: 'Playback & Subtitles',
        subtitle: 'Default speed, subtitle styling & external players',
        Icon: Film,
      },
    ],
    services: [
      {
        id: 'addons',
        title: 'Addons',
        subtitle: `${addons.length} installed metadata, catalog & stream addons`,
        Icon: Puzzle,
      },
      {
        id: 'plugins',
        title: 'JS Plugins',
        subtitle: `${plugins.length} repositories configured`,
        Icon: Code2,
      },
      {
        id: 'debrid',
        title: 'Debrid',
        subtitle: 'Real-Debrid, AllDebrid, TorBox, Premiumize',
        Icon: KeyRound,
      },
      {
        id: 'integrations',
        title: 'Integrations',
        subtitle: 'TMDB enrichment & Trakt scrobbling',
        Icon: Sliders,
      },
    ],
    system: [
      {
        id: 'server',
        title: 'Server Configuration',
        subtitle: currentServer.isCustom ? currentServer.backendUrl : 'Official Nuvio Server (api.nuvio.tv)',
        Icon: Server,
      },
      {
        id: 'about',
        title: 'Backup & About',
        subtitle: 'Export/import settings · Version 1.1.41',
        Icon: HardDrive,
      },
    ],
  };

  const activeCategoryMeta = categories.find((c) => c.id === category)!;

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'grid',
        gridTemplateColumns: 'minmax(240px, 280px) minmax(0, 1fr)',
        paddingTop: appearance.navLayout === 'TopBar' ? 68 : 0,
      }}
    >
      {/* Left Settings Rail matching desktop_settings_clean.png */}
      <aside
        style={{
          background: '#141414',
          borderRight: '0.5px solid var(--border)',
          padding: '36px 16px 28px',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <h1
          style={{
            margin: '0 0 22px',
            padding: '0 10px',
            fontSize: 34,
            lineHeight: '40px',
            fontWeight: 800,
            letterSpacing: '-0.8px',
            color: '#F5F7F8',
          }}
        >
          Settings
        </h1>

        <div style={{ height: '0.5px', background: 'rgba(255,255,255,0.09)', marginBottom: 14 }} />

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {categories.map(({ id, label, Icon }) => {
            const active = category === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => openCategory(id)}
                style={{
                  width: '100%',
                  height: 46,
                  padding: '0 14px',
                  borderRadius: 14,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 14,
                  fontSize: 15,
                  fontWeight: active ? 600 : 500,
                  color: active ? '#FFFFFF' : '#969CA3',
                  background: active ? 'color-mix(in srgb, var(--accent) 16%, transparent)' : 'transparent',
                  transition: 'background-color 140ms ease, color 140ms ease',
                }}
              >
                <Icon size={18} style={{ color: active ? 'var(--accent)' : '#969CA3', flexShrink: 0 }} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right Content Pane matching desktop_settings_clean.png */}
      <section style={{ padding: '42px 48px 96px', minWidth: 0, maxWidth: 960 }}>
        {!subpage ? (
          <>
            <h2
              style={{
                margin: '0 0 20px',
                fontSize: 24,
                lineHeight: '30px',
                fontWeight: 700,
                color: '#F5F7F8',
              }}
            >
              {activeCategoryMeta.label}
            </h2>

            <div
              style={{
                background: '#151517',
                borderRadius: 20,
                border: '1px solid rgba(255,255,255,0.06)',
                overflow: 'hidden',
              }}
            >
              {categoryRows[category].map((row, idx) => {
                const Icon = row.Icon;
                return (
                  <Fragment key={row.id}>
                    {idx > 0 && <div style={{ height: '0.5px', background: 'rgba(255,255,255,0.06)' }} />}
                    <button
                      type="button"
                      onClick={() => (row.onClick ? row.onClick() : openSubpage(row.id))}
                      style={{
                        width: '100%',
                        padding: '18px 20px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 16,
                        textAlign: 'left',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 16, minWidth: 0 }}>
                        <span
                          style={{
                            width: 38,
                            height: 38,
                            borderRadius: 10,
                            background: 'color-mix(in srgb, var(--accent) 18%, transparent)',
                            color: 'var(--accent)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}
                        >
                          <Icon size={18} />
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 15, fontWeight: 600, color: '#F5F7F8' }}>{row.title}</div>
                          <div style={{ fontSize: 13, color: '#969CA3', marginTop: 2 }}>{row.subtitle}</div>
                        </div>
                      </div>
                      <ChevronRight size={17} style={{ color: '#6E7178', flexShrink: 0 }} />
                    </button>
                  </Fragment>
                );
              })}
            </div>

            {/* Footer Wordmark matching desktop_settings_clean.png */}
            <div style={{ marginTop: 48, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
              <img src="/assets/app_logo_wordmark.png" alt="Nuvio" style={{ height: 32, objectFit: 'contain' }} />
              <div style={{ fontSize: 13, color: '#969CA3', marginTop: 4 }}>
                Made with ❤️ by Tapframe and friends
              </div>
              <div style={{ fontSize: 12, color: '#6E7178' }}>
                Version 1.1.41 · Nuvio Web Edition
              </div>
            </div>
          </>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <button
                type="button"
                onClick={() => openCategory(category)}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 12,
                  background: '#171719',
                  border: '0.5px solid var(--border)',
                  color: '#F5F7F8',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                aria-label={`Back to ${activeCategoryMeta.label}`}
              >
                <ArrowLeft size={17} />
              </button>
              <h2 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>
                {categoryRows[category].find((r) => r.id === subpage)?.title || activeCategoryMeta.label}
              </h2>
            </div>

            {subpage === 'account' && (
              <div className="nuvio-card" style={{ padding: 22 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    <ProfileAvatar profile={activeProfile} size={52} ringWidth={2.5} showLock />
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
            )}

            {subpage === 'profiles' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="nuvio-card" style={{ padding: 22, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 14 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    <ProfileAvatar profile={activeProfile} size={50} ringWidth={2} showLock />
                    <div>
                      <div style={{ fontSize: 16, fontWeight: 700 }}>{activeProfile.name}</div>
                      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                        Switch, create, or manage profiles across your account
                      </div>
                    </div>
                  </div>
                  <button type="button" className="nuvio-btn nuvio-btn-primary" onClick={() => setShowProfileGate(true)}>
                    Open Profile Switcher
                  </button>
                </div>

                {user && (
                  <div className="nuvio-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16, fontWeight: 700 }}>
                      <Lock size={17} style={{ color: 'var(--accent)' }} /> Profile PIN ({activeProfile.name})
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                      {activeProfile.pinEnabled
                        ? 'This profile is currently protected by a 4-digit PIN.'
                        : 'Set a 4-digit PIN to protect this profile on launch.'}
                    </div>
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                      {activeProfile.pinEnabled && (
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={4}
                          className="nuvio-input"
                          style={{ width: 160 }}
                          placeholder="Current PIN"
                          value={currentPinInput}
                          onChange={(e) => setCurrentPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                        />
                      )}
                      <input
                        type="password"
                        inputMode="numeric"
                        maxLength={4}
                        className="nuvio-input"
                        style={{ width: 160 }}
                        placeholder="New 4-digit PIN"
                        value={newPin}
                        onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      />
                      <button
                        type="button"
                        className="nuvio-btn nuvio-btn-primary"
                        disabled={busyPin || newPin.length !== 4}
                        onClick={async () => {
                          setBusyPin(true);
                          try {
                            const res = await updateProfilePinSetting(
                              activeProfile.profileIndex,
                              newPin,
                              activeProfile.pinEnabled ? currentPinInput : undefined,
                            );
                            if (res.unlocked) {
                              showToast('Profile PIN updated', 'success');
                              setNewPin('');
                              setCurrentPinInput('');
                            } else {
                              showToast(res.message || 'Could not update PIN', 'error');
                            }
                          } finally {
                            setBusyPin(false);
                          }
                        }}
                      >
                        Set PIN
                      </button>
                      {activeProfile.pinEnabled && (
                        <button
                          type="button"
                          className="nuvio-btn nuvio-btn-glass"
                          disabled={busyPin || currentPinInput.length !== 4}
                          onClick={async () => {
                            setBusyPin(true);
                            try {
                              const res = await updateProfilePinSetting(activeProfile.profileIndex, null, currentPinInput);
                              if (res.unlocked) {
                                showToast('Profile PIN cleared', 'info');
                                setCurrentPinInput('');
                              } else {
                                showToast(res.message || 'Could not clear PIN', 'error');
                              }
                            } finally {
                              setBusyPin(false);
                            }
                          }}
                        >
                          Remove PIN
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {subpage === 'party' && (
              <div className="nuvio-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div style={{ fontSize: 17, fontWeight: 700 }}>Watch Party</div>
                {activeParty ? (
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

            {subpage === 'appearance' && (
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

                <div className="nuvio-card" style={{ padding: 22, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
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
              </>
            )}

            {subpage === 'layout' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="nuvio-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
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
              </div>
            )}

            {subpage === 'playback' && (
              <div className="nuvio-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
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

            {subpage === 'addons' && (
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

            {subpage === 'plugins' && (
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

            {subpage === 'debrid' && (
              <div className="nuvio-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div>
                  <div style={{ fontSize: 16, fontWeight: 700 }}>Debrid Providers</div>
                  <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
                    Synced with your Nuvio account and stored locally. Unlocks instant HTTPS playback for infoHash streams.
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

            {subpage === 'integrations' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="nuvio-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ fontSize: 16, fontWeight: 700 }}>TMDB Metadata Enrichment</div>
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

            {subpage === 'server' && (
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
            )}

            {subpage === 'about' && (
              <div className="nuvio-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <Database size={20} style={{ color: 'var(--accent)' }} />
                  <div>
                    <div style={{ fontSize: 16, fontWeight: 700 }}>Nuvio Web v1.1.41</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      Browser Edition · NuvioDesktop Parity · MIT License
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <a
                    href="https://github.com/H644b/NuvioWebsite"
                    target="_blank"
                    rel="noreferrer"
                    className="nuvio-btn nuvio-btn-glass"
                    style={{ textDecoration: 'none' }}
                  >
                    GitHub Repository
                  </a>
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

                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--text-muted)' }}>
                  <Info size={14} /> Built with React + Vite + Cloudflare Workers
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
