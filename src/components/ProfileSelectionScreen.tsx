import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Delete, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useNuvio } from '../context/NuvioContext';
import { MAX_PROFILES, PROFILE_COLORS } from '../lib/sync';
import type { AvatarCatalogItem, NuvioProfile } from '../types/nuvio';
import { ProfileAvatar } from './ProfileAvatar';

export function ProfileSelectionScreen({
  onClose,
  initialPinProfile,
}: {
  onClose?: () => void;
  initialPinProfile?: NuvioProfile | null;
}) {
  const {
    activeProfile,
    avatarCatalog,
    createLocalOrRemoteProfile,
    deleteLocalOrRemoteProfile,
    pinPromptProfile,
    profileUnlocked,
    profiles,
    selectUnlockedProfile,
    setPinPromptProfile,
    showToast,
    user,
    verifyAndSelectProfile,
  } = useNuvio();

  const [hoveredProfileIndex, setHoveredProfileIndex] = useState<number | null>(null);
  const [isEditMode, setIsEditMode] = useState(false);
  const [pinTarget, setPinTarget] = useState<NuvioProfile | null>(
    initialPinProfile ?? pinPromptProfile ?? null,
  );
  const [pinDigits, setPinDigits] = useState('');
  const [pinError, setPinError] = useState('');
  const [verifyingPin, setVerifyingPin] = useState(false);

  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState(PROFILE_COLORS[0]);
  const [newAvatar, setNewAvatar] = useState<AvatarCatalogItem | null>(null);
  const [busyCreate, setBusyCreate] = useState(false);

  useEffect(() => {
    if (pinPromptProfile) {
      setPinTarget(pinPromptProfile);
      setPinDigits('');
      setPinError('');
    }
  }, [pinPromptProfile]);

  const hoveredProfile = profiles.find((p) => p.profileIndex === hoveredProfileIndex);
  const ambientHex = hoveredProfile?.avatarColorHex || '#1E88E5';

  const closePinDialog = useCallback(() => {
    setPinTarget(null);
    setPinDigits('');
    setPinError('');
    setPinPromptProfile(null);
  }, [setPinPromptProfile]);

  const submitPin = useCallback(
    async (profile: NuvioProfile, code: string) => {
      if (verifyingPin) return;
      setVerifyingPin(true);
      setPinError('');
      try {
        const res = await verifyAndSelectProfile(profile.profileIndex, code);
        if (!res.unlocked) {
          setPinDigits('');
          if (res.retryAfterSeconds > 0) {
            setPinError(`Too many attempts. Try again in ${res.retryAfterSeconds}s.`);
          } else {
            setPinError(res.message || 'Incorrect PIN.');
          }
        } else {
          setPinTarget(null);
          setPinPromptProfile(null);
          onClose?.();
        }
      } catch (err) {
        setPinDigits('');
        setPinError(err instanceof Error ? err.message : 'PIN verification failed');
      } finally {
        setVerifyingPin(false);
      }
    },
    [verifyingPin, verifyAndSelectProfile, setPinPromptProfile, onClose],
  );

  const appendDigit = useCallback(
    (d: string) => {
      if (!pinTarget || verifyingPin || pinDigits.length >= 4) return;
      setPinError('');
      const next = pinDigits + d;
      setPinDigits(next);
      if (next.length === 4) {
        void submitPin(pinTarget, next);
      }
    },
    [pinTarget, verifyingPin, pinDigits, submitPin],
  );

  const backspaceDigit = useCallback(() => {
    if (!pinTarget || verifyingPin || pinDigits.length === 0) return;
    setPinError('');
    setPinDigits((prev) => prev.slice(0, -1));
  }, [pinTarget, verifyingPin, pinDigits.length]);

  useEffect(() => {
    if (!pinTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        appendDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        backspaceDigit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closePinDialog();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pinTarget, appendDigit, backspaceDigit, closePinDialog]);

  const handleProfileClick = async (profile: NuvioProfile) => {
    if (isEditMode) {
      if (profile.profileIndex === 1) {
        showToast('Primary profile cannot be deleted here.', 'info');
        return;
      }
      try {
        await deleteLocalOrRemoteProfile(profile.profileIndex);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not delete profile', 'error');
      }
      return;
    }

    if (profileUnlocked && profile.profileIndex === activeProfile.profileIndex && onClose) {
      onClose();
      return;
    }

    if (profile.pinEnabled && user) {
      setPinTarget(profile);
      setPinDigits('');
      setPinError('');
      return;
    }

    await selectUnlockedProfile(profile.profileIndex);
    onClose?.();
  };

  const handleCreateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusyCreate(true);
    try {
      await createLocalOrRemoteProfile(newName.trim(), newColor, newAvatar);
      setShowCreate(false);
      setNewName('');
      setNewAvatar(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create profile', 'error');
    } finally {
      setBusyCreate(false);
    }
  };

  const keypadRows = [
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9'],
    ['', '0', 'back'],
  ];

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 950,
        backgroundColor: '#000000',
        backgroundImage: `radial-gradient(circle at 14% 18%, color-mix(in srgb, ${ambientHex} 30%, transparent) 0%, transparent 56%)`,
        transition: 'background-image 350ms ease',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        overflowY: 'auto',
      }}
    >
      {onClose && profileUnlocked && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Back"
          style={{
            position: 'fixed',
            top: 24,
            left: 24,
            width: 44,
            height: 44,
            borderRadius: 999,
            background: 'rgba(255,255,255,0.08)',
            color: '#F5F7F8',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <ArrowLeft size={20} />
        </button>
      )}

      <img
        src="/assets/app_logo_wordmark.png"
        alt="Nuvio"
        style={{ height: 42, objectFit: 'contain', marginBottom: 22 }}
      />

      <h1
        style={{
          margin: '0 0 32px',
          fontSize: 30,
          lineHeight: '36px',
          fontWeight: 700,
          color: '#F5F7F8',
        }}
      >
        Who&apos;s watching?
      </h1>

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          gap: 32,
          marginBottom: 32,
        }}
      >
        {profiles.map((p) => {
          const isHovered = hoveredProfileIndex === p.profileIndex;
          return (
            <button
              key={p.profileIndex}
              type="button"
              onMouseEnter={() => setHoveredProfileIndex(p.profileIndex)}
              onMouseLeave={() => setHoveredProfileIndex((prev) => (prev === p.profileIndex ? null : prev))}
              onClick={() => void handleProfileClick(p)}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 12,
                transform: isHovered ? 'scale(1.06)' : 'scale(1)',
                transition: 'transform 180ms cubic-bezier(0.2, 0, 0, 1)',
              }}
            >
              <span style={{ position: 'relative', display: 'inline-flex' }}>
                <ProfileAvatar profile={p} size={116} ringWidth={4} showLock={!isEditMode} lockSize={28} />
                {isEditMode && (
                  <span
                    style={{
                      position: 'absolute',
                      inset: 0,
                      borderRadius: 999,
                      background: 'rgba(0,0,0,0.55)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#fff',
                    }}
                  >
                    {p.profileIndex === 1 ? <Pencil size={24} /> : <Trash2 size={24} />}
                  </span>
                )}
              </span>
              <span
                style={{
                  fontSize: 16,
                  fontWeight: 600,
                  color: '#F5F7F8',
                }}
              >
                {p.name}
              </span>
            </button>
          );
        })}

        {isEditMode && profiles.length < MAX_PROFILES && (
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <span
              style={{
                width: 116,
                height: 116,
                borderRadius: 999,
                border: '2px dashed rgba(255,255,255,0.28)',
                background: 'rgba(255,255,255,0.04)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#969CA3',
              }}
            >
              <Plus size={36} />
            </span>
            <span style={{ fontSize: 16, fontWeight: 600, color: '#969CA3' }}>Add Profile</span>
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={() => setIsEditMode((v) => !v)}
        style={{
          padding: '10px 24px',
          borderRadius: 24,
          border: isEditMode ? '1px solid var(--accent)' : '1px solid rgba(255,255,255,0.22)',
          background: isEditMode ? 'color-mix(in srgb, var(--accent) 16%, transparent)' : 'transparent',
          color: isEditMode ? 'var(--accent)' : '#969CA3',
          fontSize: 15,
          fontWeight: 600,
        }}
      >
        {isEditMode ? 'Done' : 'Manage Profiles'}
      </button>

      {/* PIN Entry Overlay (matches desktop_pin.png) */}
      {pinTarget && (
        <div
          onClick={closePinDialog}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 980,
            background: 'rgba(0,0,0,0.68)',
            backdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 'min(92vw, 460px)',
              borderRadius: 28,
              background: '#171718',
              border: '1px solid rgba(255,255,255,0.12)',
              boxShadow: '0 28px 80px rgba(0,0,0,0.75)',
              padding: '36px 32px 32px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              position: 'relative',
            }}
          >
            <button
              type="button"
              aria-label="Cancel PIN"
              onClick={closePinDialog}
              style={{
                position: 'absolute',
                top: 18,
                right: 18,
                width: 34,
                height: 34,
                borderRadius: 999,
                color: '#969CA3',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <X size={18} />
            </button>

            <h2 style={{ margin: 0, fontSize: 24, fontWeight: 700, color: '#F5F7F8' }}>Enter PIN</h2>
            <div style={{ marginTop: 4, fontSize: 14, color: '#969CA3' }}>{pinTarget.name}</div>

            {/* 4 PIN dots */}
            <div style={{ display: 'flex', gap: 16, marginTop: 22, marginBottom: 14 }}>
              {[0, 1, 2, 3].map((idx) => {
                const filled = idx < pinDigits.length;
                return (
                  <span
                    key={idx}
                    style={{
                      width: 14,
                      height: 14,
                      borderRadius: 999,
                      border: pinError
                        ? '1.5px solid #E36A8A'
                        : filled
                          ? 'none'
                          : '1.5px solid rgba(255,255,255,0.24)',
                      background: pinError
                        ? '#E36A8A'
                        : filled
                          ? '#FFFFFF'
                          : 'transparent',
                      transform: filled ? 'scale(1.12)' : 'scale(1)',
                      transition: 'transform 140ms ease, background-color 140ms ease',
                    }}
                  />
                );
              })}
            </div>

            {pinError && (
              <div
                role="alert"
                style={{
                  fontSize: 13,
                  color: '#E36A8A',
                  marginBottom: 12,
                  textAlign: 'center',
                }}
              >
                {pinError}
              </div>
            )}

            {/* 3x4 Circular Keypad */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 14,
                marginTop: 10,
                opacity: verifyingPin ? 0.6 : 1,
              }}
            >
              {keypadRows.map((row, rIdx) => (
                <div key={rIdx} style={{ display: 'flex', gap: 16, justifyContent: 'center' }}>
                  {row.map((key) => {
                    if (key === '') {
                      return <div key="empty" style={{ width: 64, height: 64 }} />;
                    }
                    if (key === 'back') {
                      return (
                        <button
                          key="back"
                          type="button"
                          aria-label="Backspace"
                          disabled={verifyingPin}
                          onClick={backspaceDigit}
                          style={{
                            width: 64,
                            height: 64,
                            borderRadius: 999,
                            background: '#232325',
                            color: '#F5F7F8',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Delete size={22} />
                        </button>
                      );
                    }
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={verifyingPin}
                        onClick={() => appendDigit(key)}
                        style={{
                          width: 64,
                          height: 64,
                          borderRadius: 999,
                          background: '#232325',
                          color: '#F5F7F8',
                          fontSize: 22,
                          fontWeight: 500,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {key}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Create Profile Modal */}
      {showCreate && (
        <div className="nuvio-modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="nuvio-modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '18px 22px',
                borderBottom: '0.5px solid var(--border)',
              }}
            >
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>Create Profile</h3>
              <button type="button" onClick={() => setShowCreate(false)} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateProfile} style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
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

              {avatarCatalog.length > 0 && (
                <div>
                  <label style={{ display: 'block', fontSize: 13, color: 'var(--text-secondary)', marginBottom: 8 }}>
                    Avatar
                  </label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, maxHeight: 150, overflowY: 'auto' }}>
                    {avatarCatalog.slice(0, 18).map((av) => (
                      <button
                        key={av.id}
                        type="button"
                        onClick={() => setNewAvatar((prev) => (prev?.id === av.id ? null : av))}
                        style={{
                          width: 48,
                          height: 48,
                          borderRadius: 999,
                          overflow: 'hidden',
                          border: newAvatar?.id === av.id ? '2.5px solid #fff' : '2px solid transparent',
                          background: av.bgColor || '#222',
                        }}
                      >
                        {av.imageUrl && (
                          <img src={av.imageUrl} alt={av.displayName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label style={{ display: 'block', fontSize: 13, color: 'var(--text-secondary)', marginBottom: 8 }}>
                  Ring Color
                </label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  {PROFILE_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setNewColor(hex)}
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: 999,
                        background: hex,
                        border: newColor === hex ? '2.5px solid #fff' : '2px solid transparent',
                      }}
                    />
                  ))}
                </div>
              </div>

              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <button type="button" className="nuvio-btn nuvio-btn-glass" onClick={() => setShowCreate(false)}>
                  Cancel
                </button>
                <button type="submit" className="nuvio-btn nuvio-btn-primary" disabled={busyCreate || !newName.trim()}>
                  Create Profile
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
