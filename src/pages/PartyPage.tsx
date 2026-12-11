import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, LogOut, Play, Users } from 'lucide-react';
import { useNuvio } from '../context/NuvioContext';
import { endWatchParty, joinWatchParty, leaveWatchParty } from '../lib/party';

export function PartyPage() {
  const navigate = useNavigate();
  const { activeParty, activeProfile, appearance, setActiveParty, showToast, user } = useNuvio();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      showToast('Sign in to join a Watch Party', 'info');
      return;
    }
    if (!code.trim()) return;
    setBusy(true);
    try {
      const party = await joinWatchParty(code, activeProfile.name, activeProfile.profileIndex);
      setActiveParty(party);
      showToast(`Joined Watch Party ${party.code}`, 'success');
      if (party.media?.content_id) {
        navigate(
          `/details/${encodeURIComponent(party.media.content_type)}/${encodeURIComponent(party.media.content_id)}`,
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not join Watch Party', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleLeaveOrEnd = async () => {
    if (!activeParty) return;
    const isHost = activeParty.host_member_id === activeParty.member_id;
    try {
      if (isHost) {
        await endWatchParty(activeParty.id);
      } else {
        await leaveWatchParty(activeParty.id);
      }
      setActiveParty(null);
      showToast(isHost ? 'Watch Party ended' : 'Left Watch Party', 'info');
    } catch {
      setActiveParty(null);
    }
  };

  return (
    <div className={`nuvio-page ${appearance.navLayout === 'TopBar' ? 'with-topbar' : ''}`}>
      <div style={{ maxWidth: 680 }}>
        <h1 style={{ margin: '0 0 8px', fontSize: 28, fontWeight: 700, letterSpacing: '-0.02em' }}>Watch Party</h1>
        <p style={{ margin: '0 0 26px', fontSize: 14, color: 'var(--text-muted)' }}>
          Watch movies and shows in real-time sync with friends across Nuvio Desktop, Mobile, and Web.
        </p>

        {activeParty ? (
          <div className="nuvio-card" style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>ACTIVE ROOM CODE</div>
                <div style={{ fontSize: 30, fontWeight: 700, letterSpacing: '0.12em', color: 'var(--accent)' }}>
                  {activeParty.code}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  className="nuvio-btn nuvio-btn-glass"
                  onClick={() => {
                    void navigator.clipboard.writeText(activeParty.code);
                    showToast('Copied party code', 'success');
                  }}
                >
                  <Copy size={15} /> Copy Code
                </button>
                <button
                  type="button"
                  className="nuvio-btn nuvio-btn-glass"
                  style={{ color: 'var(--error)' }}
                  onClick={() => void handleLeaveOrEnd()}
                >
                  <LogOut size={15} />
                  {activeParty.host_member_id === activeParty.member_id ? 'End Party' : 'Leave'}
                </button>
              </div>
            </div>

            {activeParty.media && (
              <div style={{ padding: 14, borderRadius: 14, background: 'rgba(255,255,255,0.04)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>NOW PLAYING</div>
                  <div style={{ fontSize: 15, fontWeight: 600 }}>{activeParty.media.title}</div>
                </div>
                <button
                  type="button"
                  className="nuvio-btn nuvio-btn-primary"
                  onClick={() =>
                    navigate(
                      `/details/${encodeURIComponent(activeParty.media!.content_type)}/${encodeURIComponent(activeParty.media!.content_id)}`,
                    )
                  }
                >
                  <Play size={15} fill="currentColor" /> Open Title
                </button>
              </div>
            )}

            <div>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>
                Members ({activeParty.members.length})
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                {activeParty.members.map((m) => (
                  <span key={m.id} className="nuvio-pill">
                    {m.name} {m.id === activeParty.host_member_id ? '(Host)' : ''}
                  </span>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="nuvio-card" style={{ padding: 26, display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Users size={22} style={{ color: 'var(--accent)' }} />
              <div style={{ fontSize: 17, fontWeight: 700 }}>Join a Watch Party</div>
            </div>
            <form onSubmit={handleJoin} style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <input
                className="nuvio-input"
                style={{ flex: 1, minWidth: 200, textTransform: 'uppercase', letterSpacing: '0.1em' }}
                placeholder="Enter 6-character code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
              <button type="submit" className="nuvio-btn nuvio-btn-primary" disabled={busy || !code.trim()}>
                {busy ? 'Joining...' : 'Join Party'}
              </button>
            </form>
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              To start a new Watch Party, open any Movie or Series and click <strong>Watch Party</strong>.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
