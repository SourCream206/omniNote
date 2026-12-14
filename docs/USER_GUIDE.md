# omniNote desktop guide

## Install and update

Choose a package on the [download page](https://sourcream206.github.io/omniNote/).

- **Windows** — Run the x64 installer.
- **macOS preview** — Open the universal DMG for Apple Silicon and Intel. The app uses ad hoc signing. Until notarization is available, macOS may require approval in **System Settings → Privacy & Security** on first launch.
- **Linux x86_64** — Use the DEB for Ubuntu or Debian, the RPM for Fedora or openSUSE, or the Arch package below. The AppImage is portable.

For Arch, run `sudo pacman -U` with the full path to your download. For example, if you downloaded v0.1.16 to Downloads, use the following command. Adjust the filename for your version.

```sh
sudo pacman -U "$HOME/Downloads/omninote-bin-0.1.16-1-x86_64.pkg.tar.zst"
```

To update, open **Settings → Check for updates**. Arch installations before v0.1.9 need one manual upgrade. See [desktop installers and updates](DISTRIBUTION.md).

If a Linux VM flashes white when panning, launch with `OMNINOTE_GRAPHICS_COMPAT=1 omniNote` to enable the compatibility renderer. Set it to `0` to force the normal renderer.

## Organize a notebook

Use **+** in Explorer to create a notebook, folder or page. Drag items to reorder them or move them into another folder. Double-click a title to rename it. Right-click an item to locate it in your file manager or change a folder's icon and color. File icons come from [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme) under the MIT license.

Drag a tab to the right half of the workspace to open a second pane. Drag the center divider to resize the panes. The toolbar follows the active pane. Full screen can show the current tab or both panes.

## Write and draw

- Choose **Text**, click the paper and type. Select words to change the font, size or color. Fonts use local system families, so their appearance may vary between devices. **Sticky Note** adds a colored background with adjustable opacity.
- Choose **Pen** to keep your handwriting as vector strokes. Use **Highlight** to mark a passage. **Erase** removes whole strokes unless you enable **Partial**. **Lasso** selects objects.
- On Windows, choose **Ink to text**, write on the canvas and pause for about a second. Recognized words become editable text in place. Undo restores the strokes. If recognition fails, the ink stays on the page. Check that Windows handwriting support is installed for the language you use.
- Zoom with the mouse wheel. Hold Space and drag to pan. On long pages, use the scrollbar or focus it and press Home, End, Page Up or Page Down.
- In **Settings**, choose a theme and adjust the workspace, accent and paper colors. You can set a default paper color even with no page open.

## Shortcuts and search

Use Command in place of Ctrl on macOS. You can change tool shortcuts and mouse bindings in **Settings**.

| Default | Action |
| --- | --- |
| Ctrl+T / Ctrl+W | Open a tab / close the active tab |
| Ctrl+N | Create a page |
| Ctrl+F | Search this tab, including handwriting on Windows |
| Ctrl+Shift+F | Search typed notes, titles and filenames in the current notebook |
| Ctrl+A | Select all objects on the active page, including those outside the view |
| Ctrl+C / Ctrl+X / Ctrl+V | Copy, cut or paste objects across tabs |
| Ctrl+Z | Undo on the active page |
| Ctrl+Y or Ctrl+Shift+Z | Redo on the active page |
| V / T / P / H / E / L / G | Select, Text, Pen, Highlight, Erase, Lasso or Pan |
| Ctrl+P | Print or save the active canvas as a PDF |

While editing text, selection and undo apply to the text editor. Click the canvas to return to page shortcuts. Each open page keeps its own undo history.

## Documents and attachments

Drop a file on a notebook or folder in Explorer to open it as a document tab. You can also right-click a folder and choose **Import documents**. Use **Annotate** on a PDF or DOCX tab to draw on a printout. **View document** returns to the viewer.

Drop a file on the canvas to place it at the pointer. Shift-drop a PDF or DOCX for a printout, or choose a block or printout from **Insert file**. Select an attachment and open its arrow menu to access the original or switch presentation. Originals remain unchanged.

| Format | Preview limits |
| --- | --- |
| PDF | No fixed page-count cutoff. Nearby pages render as needed. Ink Lab uses a 300-page test file. |
| DOCX | Layout and pagination can differ from Word. |
| XLSX | Up to 200 rows and 30 cells per row on each sheet. |
| PPTX | Text and links only. |
| Audio and video | Playback depends on the system webview's codecs. |
| Other files | Use **Open original** to launch the associated app. |

Explorer imports allow up to 100 MiB per file. Large documents also depend on available memory. Link support varies by viewer.

## Paper and printing

Choose **Paper** for blank, dotted, grid or lined paper. **A4 pages** shows the printable column and page breaks. Reset the view to fit the column. Writing past the sides widens the column and adjusts the page breaks.

Choose **Export → Print / Save as PDF**. Set the system dialog to portrait A4 and 100% scale. The layout reserves 10 mm margins, scales wide content to fit, continues long notes onto additional sheets and skips empty sheets.

Ink stays vector-based. PDF printouts use page images. Embedded blocks show a preview. Media and unsupported files print as labels.

## Storage and backups

Use **Settings → Open workspace folder** to find your files. The default on Windows is `%LOCALAPPDATA%\com.sourcream206.omninote\workspaces\Default`. An older Tauri workspace in Documents is copied on first launch, leaving the original intact.

Each notebook has its own folder. The small `.omninote` files point to pages in `notes.sqlite`, which stores page content and ink. The `assets/` folder holds imported originals. Changes made outside the app to the notebook folders do not update pages.

Use **Export → Workspace backup ZIP** for a portable copy. Close omniNote before copying a live workspace or testing a restore. Extract a backup into an empty workspace directory to avoid overwriting existing notes.

## Extensions

Search the **Extensions** sidebar to install add-ons locally. Review permissions before enabling them. Installed extensions live under `extensions/` in your workspace. See the [extension guide](EXTENSIONS.md) for development and submission instructions.

## Development

See [the README](../README.md#development) for setup. Run `npm run build:tauri` to check and build the renderer. See the [Tauri plan](TAURI_PLAN.md) and [mobile port status](MOBILE_PORT.md) for testing and platform coverage.
