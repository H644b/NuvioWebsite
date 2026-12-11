# Nuvio Web

[![Live Instance](https://img.shields.io/badge/Live%20Instance-nuvio.timsfun.com-16a34a?style=for-the-badge)](https://nuvio.timsfun.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=for-the-badge)](LICENSE)

A web client for **Nuvio** built with React, Vite, TypeScript, and Cloudflare Workers. Designed for visual and structural parity with Nuvio Desktop, with Stremio addon support, cloud profile sync, Watch Party, multi-audio track switching, and an on-the-fly **MKV → Apple Safari HLS (fMP4) translator**.

## Publicly Hosted Instance

Try Nuvio Web directly in your browser without self-hosting:

- **Live Site**: [https://nuvio.timsfun.com](https://nuvio.timsfun.com)

> Want to run your own private instance on Cloudflare Workers? Follow the [Deployment](#deployment-cloudflare-workers) steps below.

## Features

- **1:1 Nuvio Desktop Experience**: Collapsible sidebar shell, Hero carousel, horizontal scrollable catalog shelves, Continue Watching with automatic metadata enrichment, full-bleed movie/series/anime Overview pages, and a minimal desktop-style Player HUD.
- **Stremio Addon Ecosystem**: Install and manage Stremio-compatible catalog, metadata, stream, and subtitle addons (Cinemeta, OpenSubtitles v3, WatchHub, Debrid-backed stream addons, etc.).
- **Source Attribute Filtering**: Filter stream sources by container format (**MP4 & HLS**, MP4, HLS, MKV), resolution, video codec, audio codec, language, Dual Audio, and sort order.
- **Multi-Audio Track Probing & Switching**: Client-first + Worker-assisted MKV/MP4 container track inspection with audio track switching directly from the Player Audio Tracks overlay.
- **On-the-Fly MKV → Safari HLS (fMP4) Translator**:
  - Pure TypeScript Matroska demuxer + CMAF/fMP4 muxer running directly in Cloudflare Workers (`worker/mkvRemux.ts`) — zero transcoding, Range-based seeking via MKV `Cues`, and audio track switching.
  - Supports **H.264 (`avc1`)**, **HEVC (`hvc1`)**, and **AV1 (`av01`)** video with B-frame `trun` v1 CTS reconstruction, plus **AAC**, **E-AC-3**, **AC-3**, **FLAC**, **Opus**, and **MP3** audio.
  - Enableable directly from the iPhone / iPad / macOS Safari MKV playback notice popup (with an optional *"Always auto-translate MKV on Apple devices"* toggle) or from the Player Stream Info overlay.
- **Subtitles & Intro Skip**: Addon + local `.srt`/`.vtt` subtitles with language filtering, timing offset, customizable font size/color/background/position, and IntroDB intro/recap/outro skip prompts.
- **Account Sync, Profiles & Watch Party**: Sign in with a Nuvio account (or point to your own custom Supabase-compatible backend in Settings), switch PIN-protected profiles, sync library/progress/addons, and host or join synchronized Watch Parties with live chat.
- **Optional Integrations**: TMDB metadata enrichment, Trakt scrobbling, and Real-Debrid / AllDebrid / TorBox / Premiumize magnet resolution.

## Architecture

```
├── src/                    # React 19 + Vite SPA frontend
│   ├── components/         # Shell, home shelves, stream picker, subtitles, profiles
│   ├── context/            # NuvioContext state & cloud sync
│   ├── lib/                # Addons, auth, sync, Debrid, TMDB, Trakt, Watch Party
│   ├── pages/              # Home, Search, Library, Details, Player, Calendar, Settings
│   └── styles/             # Themes & global design tokens
├── worker/                 # Cloudflare Worker API & static asset host
│   ├── index.ts            # /api/* routes (proxy, stream, tracks, mkv, subtitle, tmdb, ratings, introdb)
│   ├── mkvRemux.ts         # On-the-fly MKV -> fMP4 / HLS v7 remuxer
│   ├── tracks.ts           # MKV & MP4 container audio/subtitle track parser
│   ├── hls.ts              # HLS playlist rewriter
│   ├── subtitles.ts        # SRT/ASS -> WebVTT converter
│   └── ssrf.ts             # URL & redirect SSRF validator
└── wrangler.jsonc          # Cloudflare Workers deployment config
```

## Getting Started

### Prerequisites

- **Node.js 20+** (or 22+)
- **npm**
- A [Cloudflare](https://dash.cloudflare.com/) account (only required for deployment)

### Local Development

1. Clone the repository and install dependencies:

   ```bash
   git clone https://github.com/H644b/NuvioWebsite.git
   cd NuvioWebsite
   npm install
   ```

2. (Optional) Configure a local TMDB API key for metadata enrichment:

   ```bash
   cp .dev.vars.example .dev.vars
   # Edit .dev.vars and set TMDB_API_KEY=your_tmdb_v3_key
   ```

3. Run the Cloudflare Worker backend and Vite frontend in two terminals:

   ```bash
   # Terminal 1 — Worker API on http://127.0.0.1:8787
   npm run dev:worker

   # Terminal 2 — Vite dev server on http://localhost:5173 (proxies /api/* to :8787)
   npm run dev
   ```

### Typecheck & Build

```bash
npm run typecheck
npm run build
```

## Deployment (Cloudflare Workers)

1. Authenticate with Wrangler:

   ```bash
   npx wrangler login
   ```

2. (Optional) Set a server-side TMDB API key secret:

   ```bash
   npx wrangler secret put TMDB_API_KEY
   ```

3. Build and deploy to `*.workers.dev`:

   ```bash
   npm run deploy
   ```

### Custom Domain

To deploy to your own custom domain without committing personal routes to git, create a gitignored `wrangler.local.jsonc` based on `wrangler.jsonc` with your `routes` block and run:

```bash
npm run build && npx wrangler deploy -c wrangler.local.jsonc
```

## Worker API Endpoints

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Health check and TMDB configuration status |
| `GET/POST /api/proxy` | SSRF-protected CORS proxy for Stremio addons |
| `GET/HEAD /api/stream` | Range-capable media stream proxy with HLS rewriting & container audio default-track patching |
| `GET/POST /api/tracks` | Inspects MKV/MP4 audio and subtitle tracks via Range requests |
| `GET /api/mkv/info` | Probes an MKV stream for Safari HLS translation compatibility |
| `GET /api/mkv/playlist.m3u8` | Generates an Apple HLS v7 VOD playlist backed by fMP4 segments |
| `GET /api/mkv/init.mp4` | Generates the fMP4 (`ftyp` + `moov`) init segment |
| `GET /api/mkv/seg.m4s` | Remuxes a single MKV cluster byte range into a `moof` + `mdat` fMP4 segment |
| `GET /api/subtitle` | Proxies and normalizes SRT/ASS/VTT subtitles to WebVTT |
| `GET /api/introdb` | Fetches intro/recap/outro skip segments from IntroDB |
| `GET /api/ratings` | Fetches title ratings |
| `GET /api/tmdb/*` | Proxies TMDB v3 requests using `X-TMDB-Key` or Worker `TMDB_API_KEY` |

## Legal Disclaimer

Nuvio Web is a media catalog browser and video player interface. It does not host, store, index, or distribute any media files or copyrighted content. All catalogs, streams, and subtitles are provided by third-party Stremio addons configured by the user. Users are solely responsible for complying with applicable laws and terms of service for any addons or external services they connect.

## License

This project is licensed under the [MIT License](LICENSE).
