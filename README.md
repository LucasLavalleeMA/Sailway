# Sailway

Sailway is a text-first mathematical workspace. One plain-text script defines your variables, and a
spreadsheet, a node graph and plots are live, editable views of it. Think of a cross between Desmos,
Excel, MATLAB and a node editor, where the text is always the single deterministic source of truth.

```text
Trials = [1, 2, 3, 4, 5]
v = [10, 20, 30, 40, 50]
v.Unit = "m/s"
m = 3
KE = 0.5 * m * v.^2
KE.NumberFormat = "number"
KE.Decimals = 2
G = Graph(KE, x=v)
```

## Download for Windows

Download the Windows x64 installer or the standalone executable from
[GitHub Releases](https://github.com/LucasLavalleeMA/Sailway/releases). The app needs the Microsoft
Edge WebView2 Runtime; the installer can download it if needed. The executables are not code-signed, so
Windows SmartScreen may show a warning. The installer associates `.sail` files with Sailway, and a
`.sail` path passed on the command line opens directly.

Sailway also runs in any modern browser. Use Chrome or Edge to save back to a chosen file; other
browsers download a copy instead.

## Features

- **One source of truth.** Edit the text, the sheet or the node graph; the others follow. Undo and
  redo cover every view, and results are deterministic.
- **Text editor** with live results beside every line, MATLAB-style syntax, comments, functions,
  `AngleMode("degrees")` and a collapsible formula box.
- **Spreadsheet** where each variable is a draggable block placed freely on the grid. Number formats,
  units, decimal alignment, fonts, colors, borders, table styles, column widths, CSV import and export,
  Excel paste, drag-to-swap and corner-drag resizing that continues number sequences.
- **Node graph** with wires for dependencies, grouping, copy and paste, collapsible nodes and plots.
- **Plots**: line, scatter, bar, histogram, box, area, heatmap, contour and surface, defined by
  `Graph(...)` lines or the graph panel.
- **Spreadsheet and Math.js functions** (`SUM`, `AVERAGE`, `STDEV`, `sin`, `range`, matrices, units...)
  with autocomplete and a searchable function reference.
- **Home screen** with a blank workspace, bundled templates, recent and pinned files.
- Light, dark or system theme, panes you can pin, reorder and view side by side.

## Documentation

Guides live in [docs](docs/README.md): a getting-started tour, the text language reference, how the
sheet, nodes and plots work, file handling, the architecture, and how releases are built.

## Develop

Requires Node.js 22 or newer.

```powershell
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests for the core engine
npm run lint
npm run build    # type-check and production build into dist/
```

Keep your working copy outside synced folders such as OneDrive so `node_modules` is not uploaded.

### Desktop app

The Windows app is built with [Tauri](https://tauri.app). It also needs Rust 1.90 or newer and the
Microsoft C++ build tools.

```powershell
npm run tauri -- dev                       # run the desktop app against the dev server
npm run tauri -- build --bundles nsis      # build the installer
```

See [docs/releasing.md](docs/releasing.md) for versioning and the release workflow.

## License

[MIT](LICENSE)
