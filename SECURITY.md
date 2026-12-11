# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability (for example, an SSRF bypass in the Cloudflare Worker proxy endpoints, XSS, or authentication issue), please report it privately via GitHub Security Advisories or by opening a private inquiry to the repository maintainer rather than disclosing exploit details in a public issue.

## Proxy & SSRF Protections

The Cloudflare Worker backend (`worker/index.ts` and `worker/ssrf.ts`) proxies media, subtitle, and Stremio addon requests. All user-supplied URLs and every HTTP redirect hop are validated to:

- Allow only `http:` and `https:` schemes.
- Block loopback, link-local, RFC1918 private IPv4, CGNAT, multicast, ULA/link-local IPv6, and cloud metadata hostnames (`localhost`, `169.254.169.254`, `metadata.google.internal`, `.local`, `.internal`).
- Strip hop-by-hop and forwarding headers from custom request header payloads.
- Enforce a maximum segment byte-range cap (32 MB) on the MKV remux endpoint (`/api/mkv/seg.m4s`).

If you self-host this Worker, consider adding Cloudflare Access or rate limiting in front of `/api/*` if you do not intend to operate a public proxy.
