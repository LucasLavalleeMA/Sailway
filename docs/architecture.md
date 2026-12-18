# Architecture

Sailway is a Preact single-page app (`src/`) with a thin Tauri shell for the Windows build
(`src-tauri/`). All of the maths and layout live in framework-free TypeScript under `src/core/`.

```text
 text ──parse──▶ Workspace model ──evaluate──▶ values ──▶ Text / Sheet / Nodes / Graph views
   ▲                                                              │
   └───────────── edits rewrite the text ◀────────────────────────┘
```

## Source of truth

The script text is the only state that matters. Every view is derived from it, and every edit made in
a view (typing in a cell, dragging a node, setting a color) is turned into a text change, then the whole
workspace is rebuilt from the new text. That is why the result is deterministic and why undo, redo and
save are all just text operations.

## Core (`src/core`)

| File | Role |
| --- | --- |
| `model.ts` | Types: `Workspace`, `GraphNode`, `Wire`, `PlotGraph`, `VariableFormat`, `CellFormat`. |
| `calculator.ts` | Reads the text line by line (`createCalculatorReader`): definitions, `Node`, `Graph`, `AngleMode`, `x.Property`, `Format`, `ColumnWidth`, and writes canonical lines back. |
| `parser.ts` | Parses the `---`-separated legacy and node sections into a workspace. |
| `evaluator.ts` | Evaluates expressions with Math.js, with scope helpers for spreadsheet functions and degree mode. |
| `spreadsheetFunctions.ts`, `vectorMath.ts`, `angles.ts` | Spreadsheet function set, element-wise scalar functions and degree-based trig. |
| `store.ts` | `WorkspaceStore`: signals for the text, workspace and parse error; undo/redo; transactions; the edit methods the views call. |
| `sheet.ts` | Turns variables into sheet blocks, places them on the grid, formats numbers, resizes literals. |
| `cellFormat.ts` | Range parsing, border letters, table styles and the `Format(...)` round trip. |
| `layout.ts` | Deterministic left-to-right layout of nodes from dependencies. |
| `plots.ts` | Plot settings, defaults and validation. |
| `templates.ts` | The bundled Home templates. |

## Store and undo

`WorkspaceStore` holds the text in a Preact signal and derives the workspace from it. Multi-step edits
run inside a `transaction` so one user action is one undo step; typing coalesces by group. Pending
geometry changes (moving a node while the text is invalid) are kept until the text is valid and then
written out.

## Views (`src/components`)

- `App.tsx`: the pane system, ribbon, text editor, node canvas, dialogs, files and preferences.
- `SheetView.tsx`: the freeform sheet, selection, editing, drag, swap and resize.
- `GraphPanel.tsx`: plot configuration and rendering with Plotly.
- `HomeView.tsx`: the start page. `Ribbon.tsx`: ribbon building blocks and icons.
- `SuggestInput.tsx`: input with function-name suggestions.

Other app-level modules: `prefs.ts` (preferences), `recentFiles.ts` (recent list, IndexedDB handles),
`desktop.ts` (Tauri bridge).

## Desktop bridge

In the installed app `desktop.ts` replaces `showOpenFilePicker` and `showSaveFilePicker` with native
dialogs (`@tauri-apps/plugin-dialog`) and returns small handle objects that read and write through
three Rust commands in `src-tauri/src/lib.rs`: `startup_workspace_path`, `read_workspace_file` and
`write_workspace_file`. Only absolute `.sail` and `.txt` paths are accepted. The rest of the app does
not know whether it is running in a browser or in Tauri.

## Tests

`npm test` bundles the core modules with esbuild and runs Node's built-in test runner
(`tests/*.test.mjs`). The tests cover parsing, evaluation, round-tripping text, sheet layout, number
formats, cell formats and templates.
