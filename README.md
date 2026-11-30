# Offline Music Sync

Cross-platform desktop app that resolves playlists and downloads audio from public
Iranian music sources into a local library.

> **Personal use only.** You are responsible for ensuring you have the right to download
> any track. Spotify and Apple Music are used for **metadata only**; no audio is downloaded
> from them and no DRM or paywall is bypassed. Do not redistribute downloaded content.

## Features

- Resolve Spotify, Apple Music, Radiojavan, and RSS podcast playlists.
- Search enabled public sources and review match candidates.
- Resumable, validated downloads with ffmpeg tagging.
- Farsi (default) and English interface.

## Supported sources

- **Radiojavan** — public JSON API, enabled by default.
- **WordPress-based Iranian music sites** (MusicDel, UpMusics, Ahaang, BehMelody), enabled
  by default.
- **Audius** — public JSON API, enabled by default.
- **YouTube** — through bundled yt-dlp, opt-in toggle in Settings.
- **Spotify and Apple Music** — metadata only; optional direct-source downloads are off by
  default and require an explicit consent step plus an external tool you install.
- **Podcasts** — any public RSS/Atom feed with audio enclosures.

Site adapters change often. Use **Settings → Check all** to see which sources are healthy
right now; a source that fails three times is disabled for the session.

## Requirements

- Node.js 24 for development
- npm
- Platform packaging tools for Windows/Linux/macOS

## Quick start

```bash
npm ci
npm run tools:fetch
npm run dev
```

## Build and package

See [docs/BUILD.md](docs/BUILD.md).

## Release

See [docs/RELEASING.md](docs/RELEASING.md).

## Third-party notices

This app bundles ffmpeg/ffprobe (GPLv3), yt-dlp (Unlicense), Deno (MIT),
uv (MIT/Apache-2.0), and the Vazirmatn font (SIL OFL 1.1). See
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and the licenses packaged with the app.

## Legal

Personal use only. The project does not host or distribute music. You are
responsible for ensuring you have the right to download any track. Spotify and
Apple Music are used for metadata only; no DRM or paywall is bypassed.

## License

MIT
