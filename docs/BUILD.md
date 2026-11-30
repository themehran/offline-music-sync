# Building Offline Music Sync

## Prerequisites

- Node.js 24 and npm on every platform.
- **macOS**: Xcode command line tools (`xcode-select --install`). Package on an Apple
  Silicon Mac for the arm64 DMG.
- **Windows**: Visual Studio Build Tools are not required (no native modules), but
  building an NSIS installer needs internet access so electron-builder can fetch NSIS on
  first run.
- **Linux**: standard build utilities (`build-essential`, `libnss3`, and friends) that
  Electron normally needs at runtime.

## Setup

```bash
npm ci
npm run tools:fetch
```

`tools:fetch` downloads the pinned yt-dlp, Deno, and uv binaries for your host platform
into `resources/bin/`. These binaries are not committed to the repository.

## Development

```bash
npm run dev
```

## Validation

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

The test suite includes integration tests that synthesize audio with ffmpeg, so
`npm run tools:fetch` must have completed successfully first.

## Packaging

```bash
npm run dist:win     # Windows x64 NSIS installer
npm run dist:linux   # Linux x64 AppImage
npm run dist:mac     # macOS arm64 DMG
```

Do not cross-build macOS arm64 from an Intel Mac. The bundled static tools
(`ffmpeg-static`, `ffprobe-static`, yt-dlp, Deno, uv) follow the host architecture, so an
Intel host would package x64 tools inside an arm64 app. Use an Apple Silicon Mac or the
CI workflow.

Before packaging, make sure these exist:

- `resources/licenses/` with the third-party license texts.
- `THIRD_PARTY_NOTICES.md` at the repository root.

Both are copied into every package by `electron-builder.yml`.

## Tool binaries

The packaged app bundles yt-dlp, Deno, uv, and ffmpeg/ffprobe. `resources/bin/` takes
precedence; the `ffmpeg-static`/`ffprobe-static` npm packages are the fallback. An
`afterPack` hook prunes `ffprobe-static` to the target platform/architecture to keep the
package small.

## Unsigned builds

None of the packaged artifacts are code-signed.

- **Windows**: SmartScreen shows "Windows protected your PC". Click **More info**, then
  **Run anyway**.
- **macOS**: Gatekeeper blocks unsigned apps downloaded from the internet. Right-click
  the app and choose **Open**, or allow it in System Settings → Privacy & Security.
- **Linux**: `chmod +x <file>.AppImage`, then run it.

## Troubleshooting

- **Missing tools in Settings** — run `npm run tools:fetch` and check `resources/bin/`.
  In a packaged app, Settings → Tools shows the resolved path for each tool.
- **A source returns nothing** — run Settings → Check all and read Logs. Sites change;
  adapters are isolated per source.
- **Packaging fails on `afterPack`** — the hook logs the path it expects. Verify
  `app.asar.unpacked/node_modules/ffprobe-static/bin` exists in the output.
- **Tests fail with ffmpeg errors** — rerun `npm run tools:fetch`; the test pipeline needs
  a working ffmpeg for the host platform.
