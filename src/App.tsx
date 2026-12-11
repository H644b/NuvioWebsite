import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/nav/AppShell';
import { ProfileSelectionScreen } from './components/ProfileSelectionScreen';
import { NuvioProvider, useNuvio } from './context/NuvioContext';
import { AddonsPage } from './pages/AddonsPage';
import { AuthPage } from './pages/AuthPage';
import { CalendarPage } from './pages/CalendarPage';
import { CatalogPage } from './pages/CatalogPage';
import { DetailsPage } from './pages/DetailsPage';
import { HomePage } from './pages/HomePage';
import { LibraryPage } from './pages/LibraryPage';
import { PartyPage } from './pages/PartyPage';
import { PersonPage } from './pages/PersonPage';
import { PlayerPage } from './pages/PlayerPage';
import { SearchPage } from './pages/SearchPage';
import { SettingsPage } from './pages/SettingsPage';

function AppRoutes() {
  const { authReady, needsAuthGate, needsProfileSelection } = useNuvio();

  if (!authReady) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--bg)',
        }}
      >
        <img src="/assets/app_icon_original.png" alt="Nuvio" style={{ width: 58, height: 58, opacity: 0.9 }} />
      </div>
    );
  }

  if (needsAuthGate) {
    return <AuthPage />;
  }

  if (needsProfileSelection) {
    return <ProfileSelectionScreen />;
  }

  return (
    <Routes>
      <Route path="/player" element={<PlayerPage />} />
      <Route
        path="*"
        element={
          <AppShell>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/search" element={<SearchPage />} />
              <Route path="/catalog/:addonUrl/:type/:catalogId" element={<CatalogPage />} />
              <Route path="/details/:type/:id" element={<DetailsPage />} />
              <Route path="/person/:id" element={<PersonPage />} />
              <Route path="/library" element={<LibraryPage />} />
              <Route path="/calendar" element={<CalendarPage />} />
              <Route path="/addons" element={<AddonsPage />} />
              <Route path="/party" element={<PartyPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </AppShell>
        }
      />
    </Routes>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <NuvioProvider>
        <AppRoutes />
      </NuvioProvider>
    </BrowserRouter>
  );
}
export default App;
