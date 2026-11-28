# Mobile port status

omniNote's workspace core uses platform-local files and SQLite, and the Tauri entry point supports mobile targets. Desktop builds remain the only tested installers. The macOS DMG is built for Apple Silicon and Intel; a physical macOS smoke test, Developer ID signing, and notarization are still needed.

## Groundwork in place

- Mobile builds report capabilities to the UI. The desktop window controls and extension marketplace are hidden on mobile.
- The native extension install, load, enable, settings, and export commands reject mobile callers. iOS App Review Guideline 2.5.2 restricts downloaded code that changes app features. Google Play also restricts app self-updates and downloaded executable code; mobile update delivery must use the stores.
- Mobile file selection uses the system-backed browser file input and imports selected bytes into the same local workspace format. This avoids assuming the selected item is a desktop path: Android's picker returns a content URI, while iOS returns a file URI.
- A narrow mobile layout lets the notebook sidebar overlay the canvas instead of permanently reducing its width.
- The **Check mobile builds** GitHub Actions workflow generates both native projects, builds an Android debug APK, and builds an unsigned iOS archive. Run it from the Actions tab when checking mobile changes.

## Before mobile distribution

1. Test local workspace creation, import, persistence, and backup on physical devices.
2. Replace the current whole-file import path for large documents with a bounded streaming or staged import. The current bridge reads an entire selected file into memory before import and accepts at most 512 MiB per file; that is unsuitable for memory-constrained devices.
3. Add mobile backup export through the platform document provider. The current native save dialog expects a filesystem path.
4. Test pencil and stylus input, palm rejection, panning, zooming, large PDF viewing, and background/foreground recovery on devices. Tune toolbar and split-pane layout separately for phones and tablets.
5. Prepare store metadata and privacy disclosures from the actual mobile build and dependencies. Run the [app-store-compliance](https://github.com/mjmirza/app-store-compliance) guard against the generated native projects, then verify findings against [Apple's review guidelines](https://developer.apple.com/app-store/review/guidelines/) and [Google Play's device and network abuse policy](https://support.google.com/googleplay/android-developer/answer/16559646).

Do not advertise iOS or Android downloads until these checks pass. The direct macOS DMG is outside the Mac App Store; Mac App Store distribution would need a separate review of extensions and updating.
