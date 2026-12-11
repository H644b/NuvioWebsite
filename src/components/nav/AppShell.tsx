import React, { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Plus, Users } from 'lucide-react';
import { useNuvio } from '../../context/NuvioContext';
import {
  NuvioHomeIcon,
  NuvioLibraryIcon,
  NuvioSearchIcon,
  NuvioSettingsIcon,
} from '../icons/NuvioIcons';
import { ProfileGateModal } from '../ProfileGateModal';
import './AppShell.css';

const PRIMARY_TABS = [
  { to: '/', label: 'Home', Icon: NuvioHomeIcon },
  { to: '/search', label: 'Search', Icon: NuvioSearchIcon },
  { to: '/library', label: 'Library', Icon: NuvioLibraryIcon },
  { to: '/settings', label: 'Settings', Icon: NuvioSettingsIcon },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    appearance,
    activeProfile,
    profiles,
    setShowProfileGate,
    showProfileGate,
    switchProfile,
    toasts,
  } = useNuvio();
  const location = useLocation();
  const [scrolledDown, setScrolledDown] = useState(false);
  const [profileStackOpen, setProfileStackOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setScrolledDown(window.scrollY > 35);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const isHome = location.pathname === '/';
  const isSettings = location.pathname.startsWith('/settings') || location.pathname.startsWith('/addons');
  const isTopBar = appearance.navLayout === 'TopBar';
  const compactTopBar =
    appearance.navBarStyle === 'COMPACT' ||
    (appearance.navBarStyle === 'ADAPTIVE' && isHome && (appearance.heroEnabled || scrolledDown));
  const isFrosted = ((isHome || isSettings) && scrolledDown) || profileStackOpen;

  return (
    <div className="nuvio-shell">
      {!isTopBar ? (
        <aside
          className={`nuvio-sidebar ${profileStackOpen ? 'expanded' : ''}`}
          aria-label="Primary navigation"
          onMouseLeave={() => setProfileStackOpen(false)}
        >
          <div className="nuvio-sidebar-profile-wrap">
            <button
              type="button"
              className="nuvio-sidebar-profile-trigger"
              onClick={() => setProfileStackOpen((v) => !v)}
              aria-label={`Profile: ${activeProfile.name}`}
              title={`Profile: ${activeProfile.name}`}
            >
              <span className="nuvio-sidebar-slot">
                <span
                  className="nuvio-avatar"
                  style={{ backgroundColor: activeProfile.avatarColorHex || '#1E88E5' }}
                >
                  {activeProfile.name.slice(0, 1).toUpperCase()}
                </span>
              </span>
              <span className="nuvio-sidebar-label">{activeProfile.name}</span>
            </button>

            {profileStackOpen && (
              <div className="nuvio-sidebar-profile-stack">
                {profiles.map((p) => (
                  <button
                    key={p.profileIndex}
                    type="button"
                    className={`nuvio-sidebar-stack-row ${p.profileIndex === activeProfile.profileIndex ? 'active' : ''}`}
                    onClick={() => {
                      setProfileStackOpen(false);
                      void switchProfile(p.profileIndex);
                    }}
                  >
                    <span
                      className="nuvio-avatar"
                      style={{
                        width: 24,
                        height: 24,
                        fontSize: 11,
                        backgroundColor: p.avatarColorHex || '#1E88E5',
                      }}
                    >
                      {p.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</span>
                  </button>
                ))}
                <button
                  type="button"
                  className="nuvio-sidebar-stack-row"
                  onClick={() => {
                    setProfileStackOpen(false);
                    setShowProfileGate(true);
                  }}
                >
                  <Plus size={16} />
                  <span>Manage Profiles</span>
                </button>
              </div>
            )}
          </div>

          <nav className="nuvio-sidebar-nav">
            {PRIMARY_TABS.map(({ to, label, Icon }) => (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                onClick={() => setProfileStackOpen(false)}
                className={({ isActive }) => `nuvio-sidebar-item ${isActive ? 'active' : ''}`}
                aria-label={label}
              >
                <span className="nuvio-sidebar-slot">
                  <Icon size={24} />
                </span>
                <span className="nuvio-sidebar-label">{label}</span>
              </NavLink>
            ))}
          </nav>
        </aside>
      ) : (
        <div className="nuvio-topbar-wrap">
          <nav
            className={`nuvio-topbar-pill ${compactTopBar ? 'compact' : ''} ${isFrosted ? 'frosted' : ''} ${appearance.navBarGlow ? 'glow' : ''}`}
            aria-label="Primary navigation"
          >
            {PRIMARY_TABS.map(({ to, label, Icon }) => (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                className={({ isActive }) => `nuvio-topbar-item ${isActive ? 'active' : ''}`}
              >
                <Icon size={18} />
                <span className="nuvio-topbar-label">{label}</span>
              </NavLink>
            ))}
            <button
              type="button"
              className="nuvio-topbar-item"
              onClick={() => setShowProfileGate(true)}
              aria-label={`Profile: ${activeProfile.name}`}
              title={`Profile: ${activeProfile.name}`}
              style={{ padding: '0 8px' }}
            >
              <span
                className="nuvio-avatar"
                style={{
                  width: 26,
                  height: 26,
                  fontSize: 12,
                  backgroundColor: activeProfile.avatarColorHex || '#1E88E5',
                }}
              >
                {activeProfile.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="nuvio-topbar-label">{activeProfile.name}</span>
            </button>
          </nav>
        </div>
      )}

      <main className={`nuvio-main ${isTopBar ? 'topbar-mode' : ''}`}>{children}</main>

      <nav className="nuvio-mobile-bar" aria-label="Mobile navigation">
        {PRIMARY_TABS.map(({ to, label, Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) => `nuvio-mobile-item ${isActive ? 'active' : ''}`}
          >
            <Icon size={20} />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>

      {showProfileGate && <ProfileGateModal onClose={() => setShowProfileGate(false)} />}

      <div className="nuvio-toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`nuvio-toast ${t.tone || 'info'}`}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              {t.text.includes('Party') && <Users size={14} />}
              {t.text}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
