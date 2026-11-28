# Desktop installers and updates

The Tauri 2 app uses signed updater artifacts. The in-app updater reads `latest.json` from the latest published GitHub release, verifies the downloaded installer with the public key bundled into the app, then installs it. A commit or push to `main` alone does not create an app update.

## Release procedure

1. Keep the private signing key at `tauri-v2/.tools/omninote-updater.key` outside Git. Back it up securely. Losing it prevents existing installs from accepting future updates signed with a replacement key.
2. Keep the repository Actions secret `TAURI_SIGNING_PRIVATE_KEY` set to the **contents** of that private key. The public key is in `tauri-v2/src-tauri/tauri.conf.json`.
3. Increase the version in the root and `tauri-v2` package files, `tauri-v2/src-tauri/tauri.conf.json`, and `tauri-v2/src-tauri/Cargo.toml` together. Push the completed changes and a matching `vX.Y.Z` tag only when the Tauri app is ready for release.
4. The tag workflow tests and builds Windows NSIS, Linux AppImage, `.deb`, `.rpm`, and Arch packages, plus a universal macOS DMG. It signs the updater artifacts, adds a separate `linux-x86_64-arch` manifest entry, and keeps the release as a draft until every package and updater entry passes verification.
5. Inspect the published assets and install the Windows `.exe` once. Later versions can be installed from **Settings → Check for updates** or the update indicator above Settings. The app offers Install, Ignore, and Cancel.

Each release must include signed Windows, Linux, and macOS updater entries in `latest.json`; a source commit alone never triggers an in-app update.

## Local build

On Windows, after installing [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/):

```powershell
npm ci
npm ci --prefix tauri-v2
npm --prefix tauri-v2 run tauri -- build --bundles nsis
```

The updater signing key must be available to the build through `TAURI_SIGNING_PRIVATE_KEY`. Never commit it or include it in logs. The NSIS installer is written under `tauri-v2/src-tauri/target/release/bundle/nsis/`.

AppImage is a portable Linux bundle; `.deb`, `.rpm`, and Arch packages install launchers that can be pinned in a desktop environment. Arch installs before v0.1.9 (including v0.1.5) need one manual upgrade: download the latest `omninote-bin-*.pkg.tar.zst` from the release and run `sudo pacman -U` with its full path. Their embedded updater selects a Debian package, and a new release cannot change that older installed code. Current Arch releases use a signed Arch artifact and PolicyKit (`pkexec`) to run `pacman -U` after the user confirms the update. The Linux packages still need an installed-desktop smoke test before broad distribution.

The macOS DMG supports Apple Silicon and Intel. CI uses ad hoc signing because no Apple Developer ID certificate or notarization credentials are configured. macOS may require **System Settings → Privacy & Security → Open Anyway** on first launch. A macOS install, update, pen, and document-viewer smoke test remains open; add Developer ID signing and notarization before treating the macOS build as a frictionless public installer. Mobile store delivery remains future work. Workspace backups use relative paths and a platform-independent SQLite schema so data can move across these targets.
