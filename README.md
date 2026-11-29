# omniNote (working name)

**DOWNLOAD HERE:** [https://sourcream206.github.io/omniNote/](https://sourcream206.github.io/omniNote/)

A local-first desktop notebook for notes, documents, and handwriting on an infinite canvas. It uses Tauri 2, React, TypeScript, Rust, and SQLite, with no account or sync service.

## Install and update

Download the Windows x64 installer, the universal macOS DMG, or a Linux x86_64 package for Debian/Ubuntu, Fedora/openSUSE, or Arch. A portable AppImage is also available. [Latest GitHub release](https://github.com/SourCream206/omniNote/releases/latest)

On an existing desktop installation, open **Settings → Check for updates** to install the latest signed update. See the distribution guide for upgrade instructions on older Arch installations. [Desktop installers and updates](docs/DISTRIBUTION.md)

On Arch Linux, download the `.pkg.tar.zst` file and install it with `sudo pacman -U` followed by the file's full path. For example, if you downloaded v0.1.14 to Downloads, run `sudo pacman -U "$HOME/Downloads/omninote-bin-0.1.14-1-x86_64.pkg.tar.zst"`. Replace the filename with the version you downloaded.

The macOS DMG supports Apple Silicon and Intel. It uses ad hoc signing and may require approval in **System Settings → Privacy & Security** on first launch. Apple notarization is pending.

On Linux virtual machines, omniNote uses WebKitGTK's compatibility renderer to prevent blank or flashing canvas areas. If detection misses your VM, launch with `OMNINOTE_GRAPHICS_COMPAT=1 omniNote`; use `OMNINOTE_GRAPHICS_COMPAT=0 omniNote` to keep the normal renderer.

## Run

Install Node.js 24, Rust with the MSVC toolchain, and [Tauri's Windows prerequisites](https://v2.tauri.app/start/prerequisites/). On Windows, run these commands.

```powershell
npm ci
npm ci --prefix tauri-v2
npm --prefix tauri-v2 run tauri -- dev
```

The Tauri app stores its default workspace in the platform's app-local data directory. On Windows this is normally under `%LOCALAPPDATA%\com.sourcream206.omninote\workspaces\Default`. Settings shows the exact path and has an **Open workspace folder** button. If an earlier Tauri workspace exists under the system Documents directory, the app copies it to the new location on first launch and leaves the original intact. The workspace format is portable across desktop platforms. Android and iOS builds use the same format, with device testing and mobile backup export still in progress. [Mobile port status](docs/MOBILE_PORT.md)

`npm run build:tauri` checks and builds the renderer. `cargo test --manifest-path tauri-v2/src-tauri/Cargo.toml --lib` checks native commands.

Inside the workspace, each notebook is a named folder at the root, with nested folders and imported documents in the same hierarchy shown in the app. Canvas pages appear as small `.omninote` pointer files. `notes.sqlite` remains the portable source of truth for page content and ink; `assets/` holds unchanged imported originals and `extensions/` holds installed extensions. The notebook folders are maintained by omniNote, so edits made to these files outside the app are not imported back into pages. Use **Export → Workspace backup ZIP** to make a portable copy, and close omniNote before manually copying or editing the live database.

## Use

- Create notebooks and nested folders in one explorer tree. Pages and imported documents can sit directly inside a notebook or any folder. Older sections appear as folders and can contain folders. Notebook names no longer need an `NB` suffix; existing names with that suffix are shortened once during migration. Drag items to reorder or move them, double-click a title to rename it, drag the explorer's right edge to resize it, or use the chevron to collapse a container. Right-click an item to show its exact location in your file manager, or choose a gray, Docs, or Download folder icon and recolor it. Document icons come from [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme) under its MIT license.
- Open pages and imported documents appear as tabs. Drag a tab to reorder it, or drag it into the right half of the workspace to open a second editor group. Drag between groups to arrange notes beside a document. One toolbar sits between the tabs and the content and follows the active pane. The title bar uses a document icon and window controls.
- On a newly opened page, click the canvas and type directly on the paper. **Text** has no visible box when idle and grows vertically as you type; its outline and handles appear while selected. The tool switches to **Select** after placing text; choose **Text** again to place another. Use **Sticky Note** in the toolbar or right-click empty canvas to add a colored square. Click anywhere inside a note to resume typing. Use **Appearance** to change a sticky note's color and opacity. Drag a selected note's move handle to reposition it, or drag any edge or corner handle to resize it.
- Use **Pen** or **Highlight** for pressure-sensitive vector ink. Stroke smoothing steadies slow writing and fast curves, keeps tight turns continuous, and preserves the stroke shape when you lift the pen. Erase whole strokes or check **Partial** to split them. **Lasso** selects objects. Pen drawing ignores touch shortly after pen input.
- Use the mouse wheel to zoom at the pointer and hold Space while dragging to pan. On long pages, drag the vertical canvas scrollbar or focus it and use the arrow, Page Up, Page Down, Home, and End keys. Settings lets you assign middle or right drag to pan and change keyboard shortcuts.
- Use **Insert file** to choose an embedded block or a page printout for PDF/DOCX. A printout lays the preview pages on the canvas so you can draw over them. PDF printouts render as page images; DOCX printouts use the local document renderer. Drag files onto the canvas to place them at the drop point; Shift-drop uses printout mode for PDF/DOCX. Images, audio, and video are also accepted, with local players for supported media formats. Files without an available preview appear as a compact file icon and name.
- Drag files onto a notebook or folder in Explorer, or use its right-click **Import documents…** action, to add them as document tabs. PDF, DOCX, TXT, and other supported formats fill the editor pane; formats without a built-in viewer show a file tile and **Open original**. Use **Annotate** on a PDF or DOCX document tab to place a printout on that document's canvas and draw over it. **View document** returns to the full document viewer. Imported originals remain unchanged.
- Attachment actions live in the small arrow shown when an object is selected. Use it to open the unchanged original, enter document interaction mode for links and scrolling, or switch a PDF/DOCX between block and printout. The preview and original remain linked to the same local asset.
- Right-click a canvas item in any tool for Copy, Cut, Duplicate, Paste here, order, grouping, and Delete. Right-click empty paper to paste at that point or add text or a sticky note. Ctrl+C/X/V work on selected canvas objects, including copying from one page/tab and pasting into the active page; paste text or an image from another app to insert it. Text editing inside a note keeps its normal shortcuts. Use Ctrl+Z/Y for undo/redo on the active page only and Shift-click for multiple selection. Rich text has its own editor undo while focused.
- Use **Paper** on each page to choose Blank, Dots, Grid, or Lines. New pages start blank; existing workspaces keep their dotted pages when upgraded. The paper style is saved with the page and follows pan and zoom.
- The window opens maximized. In split view, the center divider resizes the two editor groups. The full screen control offers the current tab or both tabs side by side; **Tools** reveals the toolbar in that mode, and **Exit full screen** returns to the notebook layout.
- Open **Settings** from the gear at the bottom of the activity rail to choose a theme or set separate workspace, accent, and page colors. Workspace and accent choices are saved on this machine. Page color can be set even without an open page: it becomes the default for new pages, while the color of an open canvas page is saved with that page.
- The single **Export** menu offers a workspace backup ZIP (SQLite database and original assets) and a print dialog for the current view, where you can save a PDF. Pending canvas edits are saved before a backup starts and when the window closes. Test restores by extracting the ZIP into an empty workspace directory with the app closed. Exporting the entire infinite canvas across PDF pages remains future work.

## Extensions

Installed extensions live in the workspace's `extensions/` directory. The Extensions icon opens a searchable sidebar with a GitHub Pages catalog, including an optional date insertion extension. Marketplace packages install locally after integrity checks and remain disabled until you grant their permissions. API 1.0 supports commands, toolbar/sidebar contributions, canvas object types, document viewers, import/export handlers, and settings. See [docs/EXTENSIONS.md](docs/EXTENSIONS.md) for the manifest, catalog, and message contracts.

## Current limits and testing

PDF document tabs, embedded previews, and annotation printouts have no fixed page-count cutoff: they lay out the complete file and render nearby pages as needed. A 300-page PDF is used in the Ink Lab; larger files may still be limited by memory or import size. Dragging a file into the Explorer is limited to 100 MiB per file. XLSX previews show up to 200 rows and 30 cells per sheet; PPTX shows text and links rather than the full slide design. DOCX previews reflect the built-in renderer and may differ from Word pagination. Audio/video playback depends on the platform webview's codec support; **Open original** uses the default local app. Link support depends on each previewer and should be checked against real documents. Search covers page titles, notes, and file names in the current tab or notebook. OCR, sync, and account support are outside phase 1.

The HP Envy pen was checked with dense ink and a large PDF in the Ink Lab. The v0.1.14 ink changes were tested with replayed pen strokes, simulated input from 30 to 240 Hz, and pen and highlighter replays on a canvas with 1,800 strokes. Longer stress tests, input-latency measurements, and wider hardware testing remain open. [Tauri plan](docs/TAURI_PLAN.md)
