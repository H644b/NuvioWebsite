import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, User } from 'lucide-react';
import { PosterCard } from '../components/home/PosterCard';
import { useNuvio } from '../context/NuvioContext';
import { fetchTmdbPersonDetail, type TmdbPerson } from '../lib/tmdb';

export function PersonPage() {
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const { appearance, integrationSettings } = useNuvio();
  const [person, setPerson] = useState<TmdbPerson | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const numId = Number(id);
    if (!numId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    fetchTmdbPersonDetail(numId, integrationSettings.tmdbApiKey)
      .then(setPerson)
      .finally(() => setLoading(false));
  }, [id, integrationSettings.tmdbApiKey]);

  return (
    <div className={`nuvio-page ${appearance.navLayout === 'TopBar' ? 'with-topbar' : ''}`}>
      <button type="button" className="nuvio-btn nuvio-btn-glass" onClick={() => navigate(-1)} style={{ marginBottom: 22 }}>
        <ArrowLeft size={16} /> Back
      </button>

      {loading ? (
        <div className="nuvio-skeleton" style={{ height: 240, borderRadius: 18 }} />
      ) : !person ? (
        <div style={{ color: 'var(--text-muted)' }}>
          Person details require a TMDB API key configured in Settings &rarr; Integrations.
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 28, marginBottom: 36, alignItems: 'flex-start' }}>
            {person.profile_path ? (
              <img
                src={person.profile_path}
                alt={person.name}
                style={{ width: 180, height: 240, borderRadius: 18, objectFit: 'cover' }}
              />
            ) : (
              <div
                style={{
                  width: 180,
                  height: 240,
                  borderRadius: 18,
                  background: 'var(--bg-card)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <User size={48} />
              </div>
            )}
            <div style={{ flex: 1, minWidth: 260 }}>
              <h1 style={{ margin: '0 0 8px', fontSize: 32, fontWeight: 700 }}>{person.name}</h1>
              <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14 }}>
                {[person.known_for_department, person.birthday, person.place_of_birth].filter(Boolean).join(' · ')}
              </div>
              {person.biography && (
                <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65, color: 'var(--text-secondary)', maxWidth: 780 }}>
                  {person.biography}
                </p>
              )}
            </div>
          </div>

          {person.credits.length > 0 && (
            <div>
              <h2 style={{ fontSize: 19, fontWeight: 700, marginBottom: 16 }}>Known For</h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(164px, 1fr))', gap: 20 }}>
                {person.credits.map((c) => (
                  <PosterCard key={`${c.type}:${c.id}`} item={c} />
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
