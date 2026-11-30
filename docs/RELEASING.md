# Releasing

Releases are tag-driven. GitHub Actions builds all three platforms natively and attaches
the artifacts to a GitHub release.

## Process

1. Update `version` in `package.json` and commit.
2. Tag and push:

   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```

3. The `Release` workflow (`.github/workflows/release.yml`) runs on `windows-latest`,
   `ubuntu-latest`, and `macos-15`. Each job installs dependencies, fetches the pinned
   tools, runs typecheck, lint, and tests, builds the app, and packages:

   - Windows: NSIS installer (`offline-music-sync-<version>-windows-x64.exe`)
   - Linux: AppImage (`offline-music-sync-<version>-linux-x64.AppImage`)
   - macOS: arm64 DMG (`offline-music-sync-<version>-macos-arm64.dmg`)

4. After all three build jobs pass, a release job downloads the artifacts, attaches
   `THIRD_PARTY_NOTICES.md`, and publishes the GitHub release for the tag.

Never upload the local `dist/` directory. Local builds are for verification only; the
workflow produces the published artifacts.

## Permissions

The workflow declares `permissions: contents: write`, but repository settings can
override it. If the release job fails with `403`, enable
**Settings → Actions → General → Workflow permissions → Read and write**.

## Monitoring

```bash
gh run list --workflow=release.yml
gh run watch
gh release view v0.1.0
```

## Notes

- The builds are unsigned. The release body documents the SmartScreen and Gatekeeper
  bypass steps.
- There is no auto-update channel; publishing a release is a manual step per tag.
- `THIRD_PARTY_NOTICES.md` is attached to the release, and the license texts under
  `resources/licenses/` are packaged inside the app itself.
