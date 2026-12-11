import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Eye, EyeOff, KeyRound, Mail, QrCode, Server, Sparkles, X } from 'lucide-react';
import { useNuvio } from '../context/NuvioContext';
import {
  exchangeDeviceLinkSession,
  pollDeviceLinkOnce,
  sendPasswordReset,
  signInWithEmail,
  signUpWithEmail,
  startDeviceLinkLogin,
  type DeviceLoginSession,
} from '../lib/auth';
import {
  loadServerConfiguration,
  resetToOfficialServer,
  saveCustomServerConfiguration,
} from '../lib/supabase';
import { getThemeDefinition } from '../styles/themes';

type AuthTab = 'signin' | 'signup' | 'forgot' | 'device';

export function AuthPage() {
  const { appearance, enterGuestMode, handleAuthenticated, showToast } = useNuvio();
  const [tab, setTab] = useState<AuthTab>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  // Device Link state
  const [deviceSession, setDeviceSession] = useState<DeviceLoginSession | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [deviceStatus, setDeviceStatus] = useState('');
  const pollTimerRef = useRef<number | null>(null);

  // Custom Server modal
  const [showServerModal, setShowServerModal] = useState(false);
  const currentServer = loadServerConfiguration();
  const [serverUrl, setServerUrl] = useState(currentServer.backendUrl);
  const [serverKey, setServerKey] = useState(currentServer.publishableKey);

  const themeDef = getThemeDefinition(appearance.theme);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
    };
  }, []);

  const stopDevicePolling = () => {
    if (pollTimerRef.current) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const beginDeviceLogin = async () => {
    stopDevicePolling();
    setError('');
    setDeviceStatus('Generating link code...');
    setBusy(true);
    try {
      const session = await startDeviceLinkLogin();
      setDeviceSession(session);
      const qr = await QRCode.toDataURL(session.verificationUrl, {
        width: 220,
        margin: 1,
        color: { dark: '#0D0D0D', light: '#FFFFFF' },
      });
      setQrDataUrl(qr);
      setDeviceStatus('Waiting for approval on nuvio.tv...');

      const pollLoop = async (attempts = 0) => {
        if (attempts > 120) {
          setDeviceStatus('Code expired. Generate a new code.');
          return;
        }
        try {
          const status = await pollDeviceLinkOnce(session);
          if (status === 'approved') {
            setDeviceStatus('Approved! Signing you in...');
            const authed = await exchangeDeviceLinkSession(session);
            await handleAuthenticated(authed);
            return;
          }
          if (status === 'expired') {
            setDeviceStatus('Code expired. Generate a new code.');
            return;
          }
        } catch {
          // Retry on transient poll error
        }
        pollTimerRef.current = window.setTimeout(
          () => void pollLoop(attempts + 1),
          session.pollIntervalSeconds * 1000,
        );
      };

      pollTimerRef.current = window.setTimeout(() => void pollLoop(0), session.pollIntervalSeconds * 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start Device Link login.');
      setDeviceStatus('');
    } finally {
      setBusy(false);
    }
  };

  const switchTab = (next: AuthTab) => {
    setTab(next);
    setError('');
    setInfo('');
    if (next === 'device') {
      void beginDeviceLogin();
    } else {
      stopDevicePolling();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setBusy(true);
    try {
      if (tab === 'signin') {
        const user = await signInWithEmail(email, password);
        await handleAuthenticated(user);
        showToast('Signed in to Nuvio', 'success');
      } else if (tab === 'signup') {
        const res = await signUpWithEmail(email, password);
        if (res.needsConfirmation) {
          setInfo('Check your inbox to confirm your email address, then sign in.');
        } else if (res.user) {
          await handleAuthenticated(res.user);
          showToast('Account created', 'success');
        }
      } else if (tab === 'forgot') {
        await sendPasswordReset(email);
        setInfo('Password reset link sent to your email.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        position: 'relative',
        overflow: 'hidden',
        background:
          'radial-gradient(circle at 20% 20%, color-mix(in srgb, var(--accent) 18%, transparent) 0%, transparent 45%), radial-gradient(circle at 80% 80%, rgba(49, 133, 245, 0.14) 0%, transparent 50%), var(--bg)',
      }}
    >
      <div
        className="nuvio-glass"
        style={{
          width: '100%',
          maxWidth: 460,
          borderRadius: 26,
          padding: '34px 32px 28px',
          boxShadow: '0 32px 96px rgba(0, 0, 0, 0.65)',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: 24 }}>
          <img
            src={themeDef.wordmark}
            alt="Nuvio"
            style={{ height: 42, objectFit: 'contain', marginBottom: 10 }}
          />
          <div style={{ fontSize: 13, color: 'var(--text-muted)', textAlign: 'center' }}>
            Sync addons, watch progress, library &amp; watch parties across every screen
          </div>
        </div>

        {/* Mode Tabs */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: 6,
            padding: 4,
            borderRadius: 14,
            background: 'rgba(255,255,255,0.05)',
            marginBottom: 20,
          }}
        >
          {(
            [
              { id: 'signin', label: 'Sign In' },
              { id: 'signup', label: 'Sign Up' },
              { id: 'device', label: 'QR / Code' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => switchTab(item.id)}
              style={{
                height: 34,
                borderRadius: 10,
                fontSize: 13,
                fontWeight: 600,
                background: tab === item.id ? 'var(--accent)' : 'transparent',
                color: tab === item.id ? 'var(--on-accent)' : 'var(--text-secondary)',
                transition: 'all 160ms var(--ease-nuvio)',
              }}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab === 'device' ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, textAlign: 'center' }}>
            {qrDataUrl ? (
              <div style={{ padding: 12, borderRadius: 18, background: '#fff' }}>
                <img src={qrDataUrl} alt="Device Link QR Code" style={{ width: 180, height: 180, display: 'block' }} />
              </div>
            ) : (
              <div className="nuvio-skeleton" style={{ width: 204, height: 204, borderRadius: 18 }} />
            )}

            {deviceSession && (
              <div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>
                  Or visit nuvio.tv/link and enter code
                </div>
                <div
                  style={{
                    fontSize: 28,
                    fontWeight: 700,
                    letterSpacing: '0.14em',
                    color: 'var(--accent)',
                  }}
                >
                  {deviceSession.formattedCode}
                </div>
              </div>
            )}

            {deviceStatus && (
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{deviceStatus}</div>
            )}

            <div style={{ display: 'flex', gap: 10, width: '100%' }}>
              {deviceSession && (
                <a
                  href={deviceSession.verificationUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="nuvio-btn nuvio-btn-primary"
                  style={{ flex: 1 }}
                >
                  <QrCode size={16} />
                  Open Link Page
                </a>
              )}
              <button
                type="button"
                className="nuvio-btn nuvio-btn-glass"
                onClick={() => void beginDeviceLogin()}
                disabled={busy}
              >
                New Code
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Email
              </label>
              <div style={{ position: 'relative' }}>
                <Mail
                  size={16}
                  style={{ position: 'absolute', left: 13, top: 14, color: 'var(--text-muted)' }}
                />
                <input
                  className="nuvio-input"
                  style={{ paddingLeft: 38 }}
                  type="email"
                  required
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </div>

            {tab !== 'forgot' && (
              <div>
                <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                  Password
                </label>
                <div style={{ position: 'relative' }}>
                  <KeyRound
                    size={16}
                    style={{ position: 'absolute', left: 13, top: 14, color: 'var(--text-muted)' }}
                  />
                  <input
                    className="nuvio-input"
                    style={{ paddingLeft: 38, paddingRight: 40 }}
                    type={showPass ? 'text' : 'password'}
                    required
                    minLength={6}
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    aria-label="Toggle password visibility"
                    style={{
                      position: 'absolute',
                      right: 12,
                      top: 13,
                      color: 'var(--text-muted)',
                    }}
                  >
                    {showPass ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                style={{
                  padding: '10px 12px',
                  borderRadius: 12,
                  background: 'rgba(227, 106, 138, 0.14)',
                  border: '1px solid rgba(227, 106, 138, 0.35)',
                  color: '#FCA5B8',
                  fontSize: 13,
                }}
              >
                {error}
              </div>
            )}

            {info && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 12,
                  background: 'rgba(34, 211, 124, 0.14)',
                  border: '1px solid rgba(34, 211, 124, 0.35)',
                  color: '#7BF08D',
                  fontSize: 13,
                }}
              >
                {info}
              </div>
            )}

            <button type="submit" className="nuvio-btn nuvio-btn-primary" disabled={busy} style={{ height: 44 }}>
              {busy
                ? 'Please wait...'
                : tab === 'signin'
                  ? 'Sign In'
                  : tab === 'signup'
                    ? 'Create Account'
                    : 'Send Reset Email'}
            </button>

            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-muted)' }}>
              {tab === 'signin' ? (
                <button type="button" onClick={() => switchTab('forgot')} style={{ color: 'var(--text-secondary)' }}>
                  Forgot password?
                </button>
              ) : (
                <button type="button" onClick={() => switchTab('signin')} style={{ color: 'var(--text-secondary)' }}>
                  Back to Sign In
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowServerModal(true)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--text-secondary)' }}
              >
                <Server size={13} />
                {currentServer.isCustom ? 'Custom Server' : 'Official Server'}
              </button>
            </div>
          </form>
        )}

        <div
          style={{
            marginTop: 22,
            paddingTop: 18,
            borderTop: '1px solid var(--border)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <button
            type="button"
            className="nuvio-btn nuvio-btn-glass"
            onClick={enterGuestMode}
            style={{ width: '100%', height: 42 }}
          >
            <Sparkles size={15} />
            Continue as Guest
          </button>
        </div>
      </div>

      {showServerModal && (
        <div className="nuvio-modal-backdrop" onClick={() => setShowServerModal(false)}>
          <div className="nuvio-modal" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '18px 22px',
                borderBottom: '1px solid var(--border)',
              }}
            >
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Nuvio Server Configuration</h3>
              <button type="button" onClick={() => setShowServerModal(false)}>
                <X size={18} />
              </button>
            </div>
            <div style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                  Supabase Backend URL
                </label>
                <input
                  className="nuvio-input"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="https://api.nuvio.tv"
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                  Publishable Anon Key
                </label>
                <input
                  className="nuvio-input"
                  value={serverKey}
                  onChange={(e) => setServerKey(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 6 }}>
                <button
                  type="button"
                  className="nuvio-btn nuvio-btn-glass"
                  onClick={() => {
                    const official = resetToOfficialServer();
                    setServerUrl(official.backendUrl);
                    setServerKey(official.publishableKey);
                    setShowServerModal(false);
                    showToast('Reset to Official Nuvio Server', 'info');
                  }}
                >
                  Use Official
                </button>
                <button
                  type="button"
                  className="nuvio-btn nuvio-btn-primary"
                  onClick={() => {
                    saveCustomServerConfiguration(serverUrl, serverKey);
                    setShowServerModal(false);
                    showToast('Saved custom server configuration', 'success');
                  }}
                >
                  Save Server
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
