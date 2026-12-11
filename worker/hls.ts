function toProxyStreamUrl(targetUrl: string, encodedHeaders: string | null): string {
  const params = new URLSearchParams();
  params.set('url', targetUrl);
  if (encodedHeaders) {
    params.set('h', encodedHeaders);
  }
  return `/api/stream?${params.toString()}`;
}

function resolveUri(rawUri: string, baseUrl: string): string {
  try {
    return new URL(rawUri, baseUrl).toString();
  } catch {
    return rawUri;
  }
}

export function isHlsPlaylist(contentType: string | null, url: string, bodyPrefix?: string): boolean {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('mpegurl') || ct.includes('x-mpegurl')) return true;
  if (/\.m3u8($|\?)/i.test(url)) return true;
  if (bodyPrefix && bodyPrefix.trimStart().startsWith('#EXTM3U')) return true;
  return false;
}

export function rewriteHlsManifest(
  manifestText: string,
  baseUrl: string,
  encodedHeaders: string | null,
): string {
  const lines = manifestText.split(/\r?\n/);
  const rewritten = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;

    // Rewrite URI="..." attributes inside #EXT-X-* tags (KEY, MAP, MEDIA, I-FRAME-STREAM-INF, etc.)
    if (trimmed.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/g, (_match, rawUri: string) => {
        if (rawUri.startsWith('data:') || rawUri.startsWith('blob:')) {
          return `URI="${rawUri}"`;
        }
        const resolved = resolveUri(rawUri, baseUrl);
        return `URI="${toProxyStreamUrl(resolved, encodedHeaders)}"`;
      });
    }

    if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
      return line;
    }

    const resolved = resolveUri(trimmed, baseUrl);
    return toProxyStreamUrl(resolved, encodedHeaders);
  });

  return rewritten.join('\n');
}
