# Files and the desktop app

## `.sail` files

A workspace is saved as a plain UTF-8 text file with the `.sail` extension. It is exactly the text you
see in the Text pane, including `Node`, `Graph`, property and `Format` lines, so it diffs and merges
well in version control. Invalid text can be saved.

## Saving and opening

- **Desktop app**: the native Open and Save dialogs. Save writes back to the same file.
- **Chrome and Edge**: the File System Access API saves back to the file you picked.
- **Other browsers**: Save asks for a name and downloads a copy into the Downloads folder, and Open
  uses a file chooser.

Unsaved changes prompt before the workspace is replaced (a new document, a template or another file).
Blank workspaces and untouched templates have no changes, so they never prompt.

## Startup: Fresh and Project

Choose in Preferences.

- **Fresh** (default): each app launch or new browser tab starts a new workspace. Reloading a tab
  keeps it. A new workspace you have typed in is kept automatically and listed as "New workspace N"
  under Recent and New workspaces on Home until you save it to a file. Moving on from one does not
  ask you to save, because nothing is lost. The newest 100 are kept. The desktop app also writes a
  copy of each to the `New workspaces` folder in its app data directory (New workspaces > Show folder).
- **Project**: one workspace that comes back every time, until you replace it.

In both modes the app remembers which file a workspace belongs to, so Save writes back to it after a
restart. Preferences are stored per user, not per file.

## Scratchpad (desktop app)

The installer adds a **Sailway (Scratchpad)** shortcut (the portable executable accepts
`--scratchpad`). It opens a small window with only the text and output, and always starts Fresh. It has
tabs as in Notepad, which you can drag to reorder. The menu button creates, opens and saves
workspaces, the gear holds the angle unit and theme, and the arrow in the top left corner grows it
into the full app. **View > Scratchpad** switches the full app to this window.

## Recent and pinned files

Home lists up to 30 recent files with relative timestamps; pinned files stay on top. Handles to files
are stored locally (IndexedDB) so one click can reopen them; the browser may ask for permission again.
In the desktop app the full path is stored instead. Browsers without the File System Access API cannot
reopen files from history because they never see a path; open the file again to relink it.

## Windows

The installer registers `.sail` so double-clicking a file opens Sailway, and a `.sail` path on the
command line opens it directly. The app is not code-signed, so SmartScreen can warn on first run. It
requires the Microsoft Edge WebView2 Runtime.
