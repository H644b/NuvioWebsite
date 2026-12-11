function stripUtf8Bom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function decodeSubtitleBytes(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  // Check UTF-16 LE / BE BOM
  if (view.length >= 2 && view[0] === 0xff && view[1] === 0xfe) {
    return stripUtf8Bom(new TextDecoder('utf-16le').decode(view));
  }
  if (view.length >= 2 && view[0] === 0xfe && view[1] === 0xff) {
    return stripUtf8Bom(new TextDecoder('utf-16be').decode(view));
  }
  try {
    return stripUtf8Bom(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(view));
  } catch {
    return stripUtf8Bom(new TextDecoder('windows-1252').decode(view));
  }
}

function srtToVtt(text: string): string {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const blocks = normalized.split(/\n\n+/);
  const cues: string[] = ['WEBVTT', ''];

  for (const block of blocks) {
    const lines = block.split('\n');
    if (lines.length === 0) continue;

    let timeIdx = 0;
    if (/^\d+$/.test(lines[0].trim()) && lines.length > 1) {
      timeIdx = 1;
    }

    const timeLine = lines[timeIdx];
    if (!timeLine || !timeLine.includes('-->')) continue;

    const fixedTime = timeLine
      .replace(/(\d{1,2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
      .replace(/(\d{2}:\d{2}),(\d{3})/g, '00:$1.$2');

    const body = lines
      .slice(timeIdx + 1)
      .join('\n')
      .replace(/\{\\an\d+\}/g, '')
      .replace(/<font[^>]*>/gi, '')
      .replace(/<\/font>/gi, '');

    if (!body.trim()) continue;
    cues.push(`${fixedTime}\n${body}\n`);
  }

  return cues.join('\n');
}

function assTimeToVtt(assTime: string): string {
  const m = assTime.trim().match(/^(\d+):(\d{2}):(\d{2})[.:](\d{1,3})$/);
  if (!m) return '00:00:00.000';
  const h = m[1].padStart(2, '0');
  const min = m[2];
  const sec = m[3];
  const frac = m[4].length === 2 ? `${m[4]}0` : m[4].padEnd(3, '0').slice(0, 3);
  return `${h}:${min}:${sec}.${frac}`;
}

function assToVtt(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  let formatFields: string[] = [];
  let inEvents = false;
  const cues: string[] = ['WEBVTT', ''];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('[')) {
      inEvents = line.toLowerCase() === '[events]';
      continue;
    }
    if (!inEvents) continue;

    if (line.toLowerCase().startsWith('format:')) {
      formatFields = line
        .slice('format:'.length)
        .split(',')
        .map((f) => f.trim().toLowerCase());
      continue;
    }

    if (line.toLowerCase().startsWith('dialogue:')) {
      const rest = line.slice('dialogue:'.length).trimStart();
      const fieldCount = formatFields.length > 0 ? formatFields.length : 10;
      const parts: string[] = [];
      let current = rest;
      for (let i = 0; i < fieldCount - 1; i++) {
        const comma = current.indexOf(',');
        if (comma === -1) break;
        parts.push(current.slice(0, comma).trim());
        current = current.slice(comma + 1);
      }
      parts.push(current);

      const startIdx = formatFields.indexOf('start');
      const endIdx = formatFields.indexOf('end');
      const textIdx = formatFields.indexOf('text');

      const startRaw = parts[startIdx >= 0 ? startIdx : 1];
      const endRaw = parts[endIdx >= 0 ? endIdx : 2];
      const rawText = parts[textIdx >= 0 ? textIdx : parts.length - 1];
      if (!startRaw || !endRaw || !rawText) continue;

      const cleanedText = rawText
        .replace(/\{[^}]*\}/g, '')
        .replace(/\\N/g, '\n')
        .replace(/\\n/g, '\n')
        .replace(/\\h/g, ' ')
        .trim();

      if (!cleanedText) continue;
      cues.push(`${assTimeToVtt(startRaw)} --> ${assTimeToVtt(endRaw)}\n${cleanedText}\n`);
    }
  }

  return cues.join('\n');
}

export function convertSubtitleToVtt(rawText: string, url: string): string {
  const trimmed = stripUtf8Bom(rawText).trimStart();
  if (trimmed.startsWith('WEBVTT')) {
    return trimmed;
  }
  if (
    /\.ass($|\?)/i.test(url) ||
    /\.ssa($|\?)/i.test(url) ||
    trimmed.includes('[Script Info]') ||
    trimmed.includes('[Events]')
  ) {
    return assToVtt(trimmed);
  }
  return srtToVtt(trimmed);
}
