import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { ArrowLeft, Eye, EyeOff, KeyRound, Mail, QrCode, Server, X } from 'lucide-react';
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
import './AuthPage.css';

type AuthMode = 'signin' | 'signup' | 'forgot' | 'device';

export function AuthPage() {
  const { appearance, enterGuestMode, handleAuthenticated, showToast } = useNuvio();
  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const [deviceSession, setDeviceSession] = useState<DeviceLoginSession | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [deviceStatus, setDeviceStatus] = useState('');
  const pollTimerRef = useRef<number | null>(null);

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
    setMode('device');
    setError('');
    setInfo('');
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
      setDeviceStatus('Scan QR code or visit nuvio.tv/link to approve');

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

  const switchMode = (next: AuthMode) => {
    stopDevicePolling();
    setMode(next);
    setError('');
    setInfo('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setBusy(true);
    try {
      if (mode === 'signin') {
        const user = await signInWithEmail(email, password);
        await handleAuthenticated(user);
        showToast('Signed in to Nuvio', 'success');
      } else if (mode === 'signup') {
        const res = await signUpWithEmail(email, password);
        if (res.needsConfirmation) {
          setInfo('Check your inbox to confirm your email address, then sign in.');
        } else if (res.user) {
          await handleAuthenticated(res.user);
          showToast('Account created', 'success');
        }
      } else if (mode === 'forgot') {
        await sendPasswordReset(email);
        setInfo('Password reset link sent to your email.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const headingTitle =
    mode === 'signup'
      ? 'Create account'
      : mode === 'forgot'
        ? 'Reset password'
        : mode === 'device'
          ? 'Sign in with QR code'
          : 'Welcome back';

  const headingSubtitle =
    mode === 'signup'
      ? 'Sign up to sync your library, addons, and progress.'
      : mode === 'forgot'
        ? 'Enter your email to receive a password reset link.'
        : mode === 'device'
          ? 'Scan with your phone or enter the code on nuvio.tv/link.'
          : 'Sign in to access your synced media library.';

  return (
    <div className="nuvio-auth-root">
      {/* Top-Left Server Connection Menu (AuthScreen.kt ServerConnectionMenu) */}
      <button
        type="button"
        onClick={() => setShowServerModal(true)}
        style={{
          position: 'absolute',
          top: 16,
          left: 20,
          zIndex: 10,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 7,
          padding: '8px 14px',
          borderRadius: 999,
          background: 'rgba(255,255,255,0.05)',
          border: '1px solid rgba(255,255,255,0.08)',
          color: '#969CA3',
          fontSize: 12,
          fontWeight: 600,
        }}
      >
        <Server size={13} />
        {currentServer.isCustom ? 'Custom Server' : 'Official Server'}
      </button>

      {/* Left Brand Pane (Desktop >= 900px) */}
      <section className="nuvio-auth-brand-pane">
        <img
          src={themeDef.wordmark}
          alt="Nuvio"
          style={{ height: 48, width: 'auto', objectFit: 'contain', objectPosition: 'left center', alignSelf: 'flex-start', marginBottom: 20 }}
        />
        <p style={{ margin: 0, maxWidth: 460, fontSize: 16, lineHeight: 1.55, color: '#969CA3' }}>
          Bring your own sources. Nuvio turns them into a library with artwork, ratings, subtitles, and your place saved on every screen.
        </p>
      </section>

      {/* Right Form Pane */}
      <section className="nuvio-auth-form-pane">
        <div className="nuvio-auth-mobile-logo">
          <img src={themeDef.wordmark} alt="Nuvio" style={{ height: 38, objectFit: 'contain' }} />
        </div>

        <h1 style={{ margin: 0, fontSize: 28, lineHeight: '32px', fontWeight: 600, color: '#F5F7F8' }}>
          {headingTitle}
        </h1>
        <p style={{ margin: '8px 0 28px', fontSize: 15, lineHeight: '21px', color: '#969CA3' }}>
          {headingSubtitle}
        </p>

        {mode === 'device' ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, textAlign: 'center' }}>
            {qrDataUrl ? (
              <div style={{ padding: 12, borderRadius: 18, background: '#fff' }}>
                <img src={qrDataUrl} alt="Device Link QR Code" style={{ width: 188, height: 188, display: 'block' }} />
              </div>
            ) : (
              <div className="nuvio-skeleton" style={{ width: 212, height: 212, borderRadius: 18 }} />
            )}

            {deviceSession && (
              <div>
                <div style={{ fontSize: 12, color: '#969CA3', marginBottom: 4 }}>
                  Or visit nuvio.tv/link and enter code
                </div>
                <div style={{ fontSize: 30, fontWeight: 700, letterSpacing: '0.14em', color: '#F5F7F8' }}>
                  {deviceSession.formattedCode}
                </div>
              </div>
            )}

            {deviceStatus && <div style={{ fontSize: 13, color: '#969CA3' }}>{deviceStatus}</div>}
            {error && (
              <div role="alert" style={{ color: '#FCA5B8', fontSize: 13 }}>
                {error}
              </div>
            )}

            <div style={{ display: 'flex', gap: 10, width: '100%' }}>
              {deviceSession && (
                <a
                  href={deviceSession.verificationUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="nuvio-auth-primary-btn"
                  style={{ flex: 1 }}
                >
                  Open Link Page
                </a>
              )}
              <button
                type="button"
                className="nuvio-auth-secondary-btn"
                style={{ width: 'auto', padding: '0 18px' }}
                onClick={() => void beginDeviceLogin()}
                disabled={busy}
              >
                New Code
              </button>
            </div>

            <button
              type="button"
              onClick={() => switchMode('signin')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                marginTop: 6,
                fontSize: 14,
                fontWeight: 600,
                color: '#969CA3',
              }}
            >
              <ArrowLeft size={15} /> Back to email sign in
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="nuvio-auth-field">
              <Mail size={19} className="nuvio-auth-field-icon" />
              <input
                className="nuvio-auth-input"
                type="email"
                required
                placeholder="Email address"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            {mode !== 'forgot' && (
              <div className="nuvio-auth-field">
                <KeyRound size={19} className="nuvio-auth-field-icon" />
                <input
                  className="nuvio-auth-input"
                  type={showPass ? 'text' : 'password'}
                  required
                  minLength={mode === 'signup' ? 6 : undefined}
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label="Toggle password visibility"
                  style={{
                    position: 'absolute',
                    right: 16,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: '#969CA3',
                  }}
                >
                  {showPass ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
              </div>
            )}

            {error && (
              <div
                role="alert"
                style={{
                  padding: '10px 14px',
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
                  padding: '10px 14px',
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

            <button type="submit" className="nuvio-auth-primary-btn" disabled={busy} style={{ marginTop: 10 }}>
              {busy
                ? 'Please wait...'
                : mode === 'signin'
                  ? 'Sign In'
                  : mode === 'signup'
                    ? 'Sign Up'
                    : 'Send Reset Link'}
            </button>

            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 14 }}>
              <span style={{ color: '#969CA3' }}>
                {mode === 'signup'
                  ? 'Already have an account?'
                  : mode === 'forgot'
                    ? 'Remembered your password?'
                    : "Don't have an account?"}
              </span>
              <button
                type="button"
                onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')}
                style={{ color: '#F5F7F8', fontWeight: 600 }}
              >
                {mode === 'signin' ? 'Sign up' : 'Sign in'}
              </button>
            </div>

            {mode === 'signin' && (
              <div style={{ textAlign: 'center' }}>
                <button
                  type="button"
                  onClick={() => switchMode('forgot')}
                  style={{ fontSize: 13, color: '#6E7178' }}
                >
                  Forgot password?
                </button>
              </div>
            )}

            {/* Hairline Divider */}
            <div style={{ display: 'flex', alignItems: 'center', margin: '14px 0 10px' }}>
              <div style={{ flex: 1, height: 1, background: 'rgba(255,255,255,0.10)' }} />
              <span style={{ padding: '0 16px', fontSize: 13, color: '#6E7178' }}>or</span>
              <div style={{ flex: 1, height: 1, background: 'rgba(255,255,255,0.10)' }} />
            </div>

            <button
              type="button"
              className="nuvio-auth-secondary-btn"
              onClick={() => void beginDeviceLogin()}
              disabled={busy}
            >
              <QrCode size={18} />
              Sign in with QR code
            </button>

            <button
              type="button"
              className="nuvio-auth-secondary-btn"
              onClick={enterGuestMode}
            >
              Continue without account
            </button>
          </form>
        )}
      </section>

      {showServerModal && (
        <div className="nuvio-modal-backdrop" onClick={() => setShowServerModal(false)}>
          <div className="nuvio-modal" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '18px 22px',
                borderBottom: '0.5px solid var(--border)',
              }}
            >
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Nuvio Server Configuration</h3>
              <button type="button" aria-label="Close" onClick={() => setShowServerModal(false)}>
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
