# <img src="marketplace/icon.png" width="36" height="36" alt=""> omniNote

**DOWNLOAD HERE:** [https://sourcream206.github.io/omniNote/](https://sourcream206.github.io/omniNote/)

Write by hand, type notes and annotate documents on an infinite canvas. Your notebooks stay on your device. No account required.

[![A physics notebook in omniNote with vector ink, a wave diagram and a sticky note](marketplace/preview.png)](https://sourcream206.github.io/omniNote/#demo)

[Watch the 10-second demo](https://sourcream206.github.io/omniNote/#demo) · [Desktop guide](docs/USER_GUIDE.md) · [Latest release](https://github.com/SourCream206/omniNote/releases/latest)

## In the notebook

- Open a textbook beside your notes, or draw directly on a PDF or Word printout.
- Combine pressure-sensitive ink, formatted text, images and attachments on one page.
- On Windows, search handwritten notes with **Ctrl+F** or write with **Ink to text** and pause to turn strokes into editable text.
- Choose **Paper → A4 pages** for page guides, or print the whole canvas with **Export → Print / Save as PDF**.

**Ink to text**, font selection and A4 printing require v0.1.16 or later.

## Development

Install Node.js 24, Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
npm ci
npm ci --prefix tauri-v2
npm start
```

Run `npm test` for renderer checks and `cargo test --manifest-path tauri-v2/src-tauri/Cargo.toml --lib` for native tests.

[Extensions](docs/EXTENSIONS.md) · [Distribution](docs/DISTRIBUTION.md) · [Mobile progress](docs/MOBILE_PORT.md)
