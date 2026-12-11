export interface SubtitleCue {
  startSec: number;
  endSec: number;
  text: string;
}

function parseTimestamp(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length === 3) {
    return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  }
  if (parts.length === 2) {
    return Number(parts[0]) * 60 + Number(parts[1]);
  }
  return 0;
}

export function parseVttCues(vttText: string): SubtitleCue[] {
  const normalized = vttText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n\n+/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim() !== '');
    if (lines.length === 0) continue;
    if (lines[0].startsWith('WEBVTT') || lines[0].startsWith('NOTE')) continue;

    const arrowIdx = lines.findIndex((l) => l.includes('-->'));
    if (arrowIdx < 0) continue;

    const [startRaw, endAndSettings] = lines[arrowIdx].split('-->');
    if (!startRaw || !endAndSettings) continue;
    const endRaw = endAndSettings.trim().split(/\s+/)[0];

    const startSec = parseTimestamp(startRaw);
    const endSec = parseTimestamp(endRaw);
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) continue;

    const text = lines
      .slice(arrowIdx + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .trim();

    if (text) {
      cues.push({ startSec, endSec, text });
    }
  }

  return cues;
}

export function findActiveCues(cues: SubtitleCue[], currentTimeSec: number, offsetSec: number): SubtitleCue[] {
  const adjusted = currentTimeSec - offsetSec;
  return cues.filter((c) => adjusted >= c.startSec && adjusted <= c.endSec);
}
