import { useState } from 'react';
import { Lock, Plus, X } from 'lucide-react';
import { useNuvio } from '../context/NuvioContext';
import { PROFILE_COLORS, verifyProfilePin } from '../lib/sync';

export function ProfileGateModal({ onClose }: { onClose: () => void }) {
  const { profiles, activeProfile, switchProfile, createLocalOrRemoteProfile, showToast, user } = useNuvio();
  const [pinTargetIndex, setPinTargetIndex] = useState<number | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState(PROFILE_COLORS[0]);
  const [busy, setBusy] = useState(false);

  const handleSelect = async (profileIndex: number, pinEnabled: boolean) => {
    if (pinEnabled && user) {
      setPinTargetIndex(profileIndex);
      setPinInput('');
      setPinError('');
      return;
    }
    setBusy(true);
    try {
      await switchProfile(profileIndex);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pinTargetIndex === null) return;
    setBusy(true);
    setPinError('');
    try {
      const ok = await verifyProfilePin(pinTargetIndex, pinInput);
      if (!ok) {
        setPinError('Incorrect PIN.');
        return;
      }
      await switchProfile(pinTargetIndex);
      onClose();
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'PIN verification failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    try {
      await createLocalOrRemoteProfile(newName.trim(), newColor);
      setCreating(false);
      setNewName('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create profile', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="nuvio-modal-backdrop" onClick={onClose}>
      <div className="nuvio-modal" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '20px 24px',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: 19, fontWeight: 700 }}>Profiles</h2>
            <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
              {user ? `Signed in as ${user.email}` : 'Local Guest Profiles'}
            </p>
          </div>
          <button type="button" className="nuvio-btn nuvio-btn-ghost" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div style={{ padding: 24, overflowY: 'auto' }}>
          {pinTargetIndex !== null ? (
            <form onSubmit={handleVerifyPin} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ fontSize: 15, fontWeight: 600 }}>Enter Profile PIN</div>
              <input
                className="nuvio-input"
                type="password"
                inputMode="numeric"
                maxLength={8}
                placeholder="Enter PIN"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                autoFocus
              />
              {pinError && <div style={{ color: 'var(--error)', fontSize: 13 }}>{pinError}</div>}
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <button type="button" className="nuvio-btn nuvio-btn-glass" onClick={() => setPinTargetIndex(null)}>
                  Back
                </button>
                <button type="submit" className="nuvio-btn nuvio-btn-primary" disabled={busy || !pinInput}>
                  Unlock
                </button>
              </div>
            </form>
          ) : creating ? (
            <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, color: 'var(--text-secondary)', marginBottom: 8 }}>
                  Profile Name
                </label>
                <input
                  className="nuvio-input"
                  placeholder="e.g. Living Room"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  autoFocus
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 13, color: 'var(--text-secondary)', marginBottom: 8 }}>
                  Avatar Color
                </label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  {PROFILE_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setNewColor(hex)}
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 10,
                        background: hex,
                        border: newColor === hex ? '2.5px solid #fff' : '2px solid transparent',
                      }}
                    />
                  ))}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <button type="button" className="nuvio-btn nuvio-btn-glass" onClick={() => setCreating(false)}>
                  Cancel
                </button>
                <button type="submit" className="nuvio-btn nuvio-btn-primary" disabled={busy || !newName.trim()}>
                  Create Profile
                </button>
              </div>
            </form>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 14 }}>
              {profiles.map((p) => {
                const isActive = p.profileIndex === activeProfile.profileIndex;
                return (
                  <button
                    key={p.profileIndex}
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSelect(p.profileIndex, p.pinEnabled)}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 10,
                      padding: 18,
                      borderRadius: 18,
                      background: isActive ? 'rgba(255,255,255,0.09)' : 'rgba(255,255,255,0.04)',
                      border: isActive ? '1.5px solid var(--accent)' : '1px solid var(--border)',
                    }}
                  >
                    <div
                      style={{
                        width: 56,
                        height: 56,
                        borderRadius: 16,
                        background: p.avatarColorHex || '#3185F5',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 22,
                        fontWeight: 700,
                        color: '#fff',
                        position: 'relative',
                      }}
                    >
                      {p.name.slice(0, 1).toUpperCase()}
                      {p.pinEnabled && (
                        <Lock
                          size={14}
                          style={{
                            position: 'absolute',
                            bottom: -4,
                            right: -4,
                            background: '#111',
                            borderRadius: 99,
                            padding: 3,
                          }}
                        />
                      )}
                    </div>
                    <div style={{ fontSize: 14, fontWeight: 600 }}>{p.name}</div>
                    {isActive && (
                      <span className="nuvio-badge nuvio-badge-accent" style={{ fontSize: 10 }}>
                        Active
                      </span>
                    )}
                  </button>
                );
              })}
              {profiles.length < 6 && (
                <button
                  type="button"
                  onClick={() => setCreating(true)}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 10,
                    padding: 18,
                    borderRadius: 18,
                    border: '1px dashed var(--border-strong)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <Plus size={28} />
                  <span style={{ fontSize: 13, fontWeight: 600 }}>Add Profile</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
