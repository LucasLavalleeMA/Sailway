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

## Drafts

The current text is also kept as a draft in the browser or app profile so a closed window never loses
work. Preferences are stored in the same place and are per user, not per file.

## Recent and pinned files

Home lists up to 30 recent files with relative timestamps; pinned files stay on top. Handles to files
are stored locally (IndexedDB) so one click can reopen them; the browser may ask for permission again.
In the desktop app the full path is stored instead. Browsers without the File System Access API cannot
reopen files from history because they never see a path; open the file again to relink it.

## Windows

The installer registers `.sail` so double-clicking a file opens Sailway, and a `.sail` path on the
command line opens it directly. The app is not code-signed, so SmartScreen can warn on first run. It
requires the Microsoft Edge WebView2 Runtime.
