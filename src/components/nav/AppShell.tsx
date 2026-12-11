import React, { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  Bookmark,
  CalendarDays,
  Home,
  Puzzle,
  RefreshCw,
  Search,
  Settings,
  Users,
} from 'lucide-react';
import { useNuvio } from '../../context/NuvioContext';
import { getThemeDefinition } from '../../styles/themes';
import { ProfileGateModal } from '../ProfileGateModal';
import './AppShell.css';

const NAV_ITEMS = [
  { to: '/', label: 'Home', icon: Home },
  { to: '/search', label: 'Search', icon: Search },
  { to: '/library', label: 'Library', icon: Bookmark },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/addons', label: 'Addons', icon: Puzzle },
  { to: '/party', label: 'Party', icon: Users },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    appearance,
    activeProfile,
    setShowProfileGate,
    showProfileGate,
    syncing,
    syncNow,
    toasts,
    user,
  } = useNuvio();
  const location = useLocation();
  const [scrolledDown, setScrolledDown] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setScrolledDown(window.scrollY > 45);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const themeDef = getThemeDefinition(appearance.theme);
  const isHome = location.pathname === '/';
  const isTopBar = appearance.navLayout === 'TopBar';
  const compactTopBar =
    appearance.navBarStyle === 'COMPACT' ||
    (appearance.navBarStyle === 'ADAPTIVE' && isHome && (appearance.heroEnabled || scrolledDown));

  return (
    <div className="nuvio-shell">
      {!isTopBar ? (
        <aside className="nuvio-sidebar" aria-label="Primary navigation">
          <NavLink to="/" className="nuvio-sidebar-brand">
            <img src={themeDef.icon} alt="Nuvio" />
            <span className="nuvio-sidebar-brand-title">Nuvio</span>
          </NavLink>

          <nav className="nuvio-sidebar-nav">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) => `nuvio-nav-item ${isActive ? 'active' : ''}`}
                >
                  <Icon />
                  <span className="nuvio-nav-label">{item.label}</span>
                </NavLink>
              );
            })}
          </nav>

          <div className="nuvio-sidebar-footer">
            {user && (
              <button
                type="button"
                className="nuvio-nav-item"
                onClick={() => void syncNow()}
                title="Sync with Nuvio Cloud"
              >
                <RefreshCw className={syncing ? 'spin' : ''} />
                <span className="nuvio-nav-label">{syncing ? 'Syncing...' : 'Sync Cloud'}</span>
              </button>
            )}
            <button
              type="button"
              className="nuvio-profile-btn"
              onClick={() => setShowProfileGate(true)}
              title="Switch Profile"
            >
              <span
                className="nuvio-avatar"
                style={{ backgroundColor: activeProfile.avatarColorHex || '#3185F5' }}
              >
                {activeProfile.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="nuvio-nav-label" style={{ textAlign: 'left' }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{activeProfile.name}</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {user ? user.email : 'Guest Profile'}
                </div>
              </span>
            </button>
          </div>
        </aside>
      ) : (
        <div className="nuvio-topbar-wrap">
          <nav
            className={`nuvio-topbar-pill ${compactTopBar ? 'compact' : ''} ${appearance.navBarGlow ? 'glow' : ''}`}
            aria-label="Primary navigation"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) => `nuvio-topbar-item ${isActive ? 'active' : ''}`}
                >
                  <Icon />
                  <span className="nuvio-topbar-label">{item.label}</span>
                </NavLink>
              );
            })}
            <button
              type="button"
              className="nuvio-topbar-item"
              onClick={() => setShowProfileGate(true)}
              title={`Profile: ${activeProfile.name}`}
              style={{ padding: '0 8px' }}
            >
              <span
                className="nuvio-avatar"
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 99,
                  fontSize: 12,
                  backgroundColor: activeProfile.avatarColorHex || '#3185F5',
                }}
              >
                {activeProfile.name.slice(0, 1).toUpperCase()}
              </span>
            </button>
          </nav>
        </div>
      )}

      <main className={`nuvio-main ${isTopBar ? 'topbar-mode' : ''}`}>{children}</main>

      <nav className="nuvio-mobile-bar" aria-label="Mobile navigation">
        {NAV_ITEMS.slice(0, 5).map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) => `nuvio-mobile-item ${isActive ? 'active' : ''}`}
            >
              <Icon />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
        <NavLink
          to="/settings"
          className={({ isActive }) => `nuvio-mobile-item ${isActive ? 'active' : ''}`}
        >
          <Settings />
          <span>Settings</span>
        </NavLink>
      </nav>

      {showProfileGate && <ProfileGateModal onClose={() => setShowProfileGate(false)} />}

      <div className="nuvio-toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`nuvio-toast ${t.tone || 'info'}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
