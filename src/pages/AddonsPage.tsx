import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Code2,
  ExternalLink,
  FlaskConical,
  Plus,
  Puzzle,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useNuvio } from '../context/NuvioContext';
import { RECOMMENDED_ADDONS } from '../lib/addons';
import { executePluginScraper } from '../lib/plugins';

export function AddonsPage() {
  const {
    addons,
    appearance,
    installAddon,
    installPluginRepo,
    moveAddon,
    plugins,
    refreshAddon,
    removeAddon,
    removePluginRepo,
    showToast,
    toggleAddon,
    togglePluginScraper,
  } = useNuvio();

  const [tab, setTab] = useState<'addons' | 'plugins'>('addons');
  const [addonUrl, setAddonUrl] = useState('');
  const [pluginUrl, setPluginUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [testOutput, setTestOutput] = useState<string>('');

  const handleInstallAddon = async (urlToInstall: string) => {
    if (!urlToInstall.trim()) return;
    setBusy(true);
    try {
      await installAddon(urlToInstall);
      setAddonUrl('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to install addon', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleInstallPlugin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pluginUrl.trim()) return;
    setBusy(true);
    try {
      await installPluginRepo(pluginUrl);
      setPluginUrl('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to install plugin repo', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleTestScraper = async (repoIndex: number, scraperId: string) => {
    const repo = plugins[repoIndex];
    const scraper = repo?.scrapers.find((s) => s.id === scraperId);
    if (!repo || !scraper) return;
    setTestOutput(`Testing "${scraper.name}" on Inception (tmdb: 27205)...`);
    try {
      const res = await executePluginScraper(repo, scraper, '27205', 'movie');
      setTestOutput(`${scraper.name}: returned ${res.length} stream(s).`);
    } catch (err) {
      setTestOutput(`${scraper.name} error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className={`nuvio-page ${appearance.navLayout === 'TopBar' ? 'with-topbar' : ''}`}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 14, marginBottom: 24 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 28, fontWeight: 700, letterSpacing: '-0.02em' }}>Addons &amp; Plugins</h1>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
            Bring your own Stremio addons and Nuvio JS scraper repositories
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className={`nuvio-pill ${tab === 'addons' ? 'active' : ''}`}
            onClick={() => setTab('addons')}
          >
            <Puzzle size={14} /> Stremio Addons ({addons.length})
          </button>
          <button
            type="button"
            className={`nuvio-pill ${tab === 'plugins' ? 'active' : ''}`}
            onClick={() => setTab('plugins')}
          >
            <Code2 size={14} /> JS Plugins ({plugins.length})
          </button>
        </div>
      </div>

      {tab === 'addons' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 26 }}>
          {/* Install Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleInstallAddon(addonUrl);
            }}
            className="nuvio-card"
            style={{ padding: 18, display: 'flex', gap: 12, flexWrap: 'wrap' }}
          >
            <input
              className="nuvio-input"
              style={{ flex: 1, minWidth: 240 }}
              placeholder="Paste addon manifest URL (https://... or stremio://...)"
              value={addonUrl}
              onChange={(e) => setAddonUrl(e.target.value)}
            />
            <button type="submit" className="nuvio-btn nuvio-btn-primary" disabled={busy || !addonUrl.trim()}>
              <Plus size={16} />
              {busy ? 'Installing...' : 'Install Addon'}
            </button>
          </form>

          {/* Installed Addons */}
          <div>
            <h2 style={{ fontSize: 17, fontWeight: 700, marginBottom: 12 }}>Installed Addons</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {addons.map((addon, idx) => {
                const name = addon.userSetName || addon.manifest?.name || addon.manifestUrl;
                const resNames = (addon.manifest?.resources || []).map((r) => (typeof r === 'string' ? r : r.name));
                return (
                  <div
                    key={addon.manifestUrl}
                    className="nuvio-card"
                    style={{
                      padding: 16,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 16,
                      flexWrap: 'wrap',
                      opacity: addon.enabled ? 1 : 0.6,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14, flex: 1, minWidth: 240 }}>
                      {addon.manifest?.logo ? (
                        <img
                          src={addon.manifest.logo}
                          alt={name}
                          style={{ width: 44, height: 44, borderRadius: 12, objectFit: 'contain', background: 'rgba(255,255,255,0.06)', padding: 4 }}
                        />
                      ) : (
                        <div style={{ width: 44, height: 44, borderRadius: 12, background: 'rgba(255,255,255,0.06)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <Puzzle size={20} />
                        </div>
                      )}
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 15, fontWeight: 700 }}>{name}</span>
                          {addon.manifest?.version && <span className="nuvio-badge">v{addon.manifest.version}</span>}
                          {resNames.map((rn) => (
                            <span key={rn} className="nuvio-badge" style={{ textTransform: 'capitalize' }}>
                              {rn}
                            </span>
                          ))}
                        </div>
                        <div style={{ fontSize: 12, color: addon.errorMessage ? 'var(--error)' : 'var(--text-muted)', marginTop: 4, wordBreak: 'break-all' }}>
                          {addon.errorMessage || addon.manifest?.description || addon.manifestUrl}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <button
                        type="button"
                        title="Move Up"
                        className="nuvio-btn nuvio-btn-glass"
                        style={{ width: 34, height: 34, padding: 0 }}
                        disabled={idx === 0}
                        onClick={() => moveAddon(idx, -1)}
                      >
                        <ArrowUp size={15} />
                      </button>
                      <button
                        type="button"
                        title="Move Down"
                        className="nuvio-btn nuvio-btn-glass"
                        style={{ width: 34, height: 34, padding: 0 }}
                        disabled={idx === addons.length - 1}
                        onClick={() => moveAddon(idx, 1)}
                      >
                        <ArrowDown size={15} />
                      </button>
                      <button
                        type="button"
                        title="Refresh Manifest"
                        className="nuvio-btn nuvio-btn-glass"
                        style={{ width: 34, height: 34, padding: 0 }}
                        onClick={() => void refreshAddon(addon.manifestUrl)}
                      >
                        <RefreshCw size={15} />
                      </button>
                      {addon.manifest?.behaviorHints?.configurable && (
                        <a
                          title="Configure Addon"
                          href={addon.manifestUrl.replace(/\/manifest\.json.*/, '/configure')}
                          target="_blank"
                          rel="noreferrer"
                          className="nuvio-btn nuvio-btn-glass"
                          style={{ width: 34, height: 34, padding: 0 }}
                        >
                          <ExternalLink size={15} />
                        </a>
                      )}
                      <button
                        type="button"
                        className={`nuvio-pill ${addon.enabled ? 'active' : ''}`}
                        onClick={() => toggleAddon(addon.manifestUrl, !addon.enabled)}
                      >
                        {addon.enabled ? 'Enabled' : 'Disabled'}
                      </button>
                      <button
                        type="button"
                        title="Remove Addon"
                        className="nuvio-btn nuvio-btn-glass"
                        style={{ width: 34, height: 34, padding: 0, color: 'var(--error)' }}
                        onClick={() => removeAddon(addon.manifestUrl)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Recommended Public Addons */}
          <div>
            <h2 style={{ fontSize: 17, fontWeight: 700, marginBottom: 12 }}>Recommended Official &amp; Community Addons</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 14 }}>
              {RECOMMENDED_ADDONS.map((rec) => {
                const installed = addons.some((a) => a.manifestUrl === rec.url);
                return (
                  <div key={rec.url} className="nuvio-card" style={{ padding: 18, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                        <span style={{ fontSize: 15, fontWeight: 700 }}>{rec.name}</span>
                        <span className="nuvio-badge">{rec.category}</span>
                      </div>
                      <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                        {rec.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      className={`nuvio-btn ${installed ? 'nuvio-btn-glass' : 'nuvio-btn-primary'}`}
                      disabled={installed || busy}
                      onClick={() => void handleInstallAddon(rec.url)}
                    >
                      {installed ? 'Installed' : 'Install'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
          <form onSubmit={handleInstallPlugin} className="nuvio-card" style={{ padding: 18, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <input
              className="nuvio-input"
              style={{ flex: 1, minWidth: 240 }}
              placeholder="Paste Nuvio JS Plugin Repository manifest URL..."
              value={pluginUrl}
              onChange={(e) => setPluginUrl(e.target.value)}
            />
            <button type="submit" className="nuvio-btn nuvio-btn-primary" disabled={busy || !pluginUrl.trim()}>
              <Plus size={16} /> Add Repository
            </button>
          </form>

          {testOutput && (
            <div className="nuvio-card" style={{ padding: 14, fontSize: 13, color: 'var(--accent)' }}>
              {testOutput}
            </div>
          )}

          {plugins.length === 0 ? (
            <div className="nuvio-card" style={{ padding: 42, textAlign: 'center', color: 'var(--text-muted)' }}>
              <Code2 size={36} style={{ color: 'var(--accent)', marginBottom: 10 }} />
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)' }}>
                No JS Plugin repositories installed
              </div>
              <div style={{ fontSize: 13, marginTop: 4 }}>
                Add a Nuvio plugin repository manifest URL above to run custom JS scrapers right inside your browser.
              </div>
            </div>
          ) : (
            plugins.map((repo, rIdx) => (
              <div key={repo.manifestUrl} className="nuvio-card" style={{ padding: 18 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                  <div>
                    <div style={{ fontSize: 16, fontWeight: 700 }}>{repo.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{repo.description || repo.manifestUrl}</div>
                  </div>
                  <button
                    type="button"
                    className="nuvio-btn nuvio-btn-glass"
                    style={{ color: 'var(--error)' }}
                    onClick={() => removePluginRepo(repo.manifestUrl)}
                  >
                    <Trash2 size={15} /> Remove
                  </button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {repo.scrapers.map((scraper) => (
                    <div
                      key={scraper.id}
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
                        <div style={{ fontSize: 14, fontWeight: 600 }}>{scraper.name}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          Types: {scraper.supportedTypes.join(', ')}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          className="nuvio-btn nuvio-btn-glass"
                          style={{ height: 32 }}
                          onClick={() => void handleTestScraper(rIdx, scraper.id)}
                        >
                          <FlaskConical size={14} /> Test
                        </button>
                        <button
                          type="button"
                          className={`nuvio-pill ${scraper.enabled ? 'active' : ''}`}
                          onClick={() => togglePluginScraper(repo.manifestUrl, scraper.id, !scraper.enabled)}
                        >
                          {scraper.enabled ? 'On' : 'Off'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
