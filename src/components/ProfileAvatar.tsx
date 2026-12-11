import { useState } from 'react';
import { Lock } from 'lucide-react';
import { useNuvio } from '../context/NuvioContext';
import type { NuvioProfile } from '../types/nuvio';

export function ProfileAvatar({
  profile,
  size = 32,
  ringWidth = 2,
  showLock = false,
  lockSize,
}: {
  profile: NuvioProfile;
  size?: number;
  ringWidth?: number;
  showLock?: boolean;
  lockSize?: number;
}) {
  const { getProfileAvatarUrl } = useNuvio();
  const [imgError, setImgError] = useState(false);
  const avatarUrl = getProfileAvatarUrl(profile);
  const color = profile.avatarColorHex || '#1E88E5';
  const badgeSize = lockSize ?? Math.max(16, Math.round(size * 0.28));

  return (
    <span
      style={{
        position: 'relative',
        display: 'inline-flex',
        width: size,
        height: size,
        flexShrink: 0,
      }}
    >
      <span
        style={{
          width: size,
          height: size,
          borderRadius: 999,
          overflow: 'hidden',
          border: ringWidth > 0 ? `${ringWidth}px solid ${color}` : undefined,
          background: color,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: Math.max(11, Math.round(size * 0.4)),
          fontWeight: 700,
          color: '#FFFFFF',
          boxSizing: 'border-box',
        }}
      >
        {avatarUrl && !imgError ? (
          <img
            src={avatarUrl}
            alt={profile.name}
            onError={() => setImgError(true)}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              display: 'block',
            }}
          />
        ) : (
          profile.name.slice(0, 1).toUpperCase()
        )}
      </span>

      {showLock && profile.pinEnabled && (
        <span
          aria-label="PIN Locked"
          style={{
            position: 'absolute',
            right: -2,
            bottom: -2,
            width: badgeSize,
            height: badgeSize,
            borderRadius: 999,
            background: '#1C1C1E',
            border: '1.5px solid rgba(255,255,255,0.16)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#F5F7F8',
            boxShadow: '0 2px 8px rgba(0,0,0,0.6)',
          }}
        >
          <Lock size={Math.max(10, Math.round(badgeSize * 0.48))} />
        </span>
      )}
    </span>
  );
}
