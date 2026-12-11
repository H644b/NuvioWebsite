import { findActiveCues, type SubtitleCue } from '../../lib/vttParser';

export function SubtitleOverlay({
  cues,
  currentTimeSec,
  offsetSec,
  fontSize,
  color,
  bgOpacity,
  bottomPercent,
}: {
  cues: SubtitleCue[];
  currentTimeSec: number;
  offsetSec: number;
  fontSize: number;
  color: string;
  bgOpacity: number;
  bottomPercent: number;
}) {
  if (cues.length === 0) return null;
  const active = findActiveCues(cues, currentTimeSec, offsetSec);
  if (active.length === 0) return null;

  return (
    <div
      style={{
        position: 'absolute',
        left: '8%',
        right: '8%',
        bottom: `${bottomPercent}%`,
        zIndex: 18,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 6,
        pointerEvents: 'none',
        textAlign: 'center',
      }}
    >
      {active.map((cue, idx) => (
        <div
          key={`${cue.startSec}-${idx}`}
          style={{
            display: 'inline-block',
            padding: '5px 14px',
            borderRadius: 8,
            background: `rgba(8, 8, 10, ${bgOpacity})`,
            color,
            fontSize,
            fontWeight: 600,
            lineHeight: 1.38,
            whiteSpace: 'pre-line',
            textShadow: '0 2px 6px rgba(0,0,0,0.9)',
            maxWidth: '100%',
          }}
        >
          {cue.text}
        </div>
      ))}
    </div>
  );
}
