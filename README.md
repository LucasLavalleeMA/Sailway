# Sailway: a text-first math workspace

[![Latest release](https://img.shields.io/github/v/release/LucasLavalleeMA/Sailway)](https://github.com/LucasLavalleeMA/Sailway/releases/latest)
[![License: MIT](https://img.shields.io/github/license/LucasLavalleeMA/Sailway)](LICENSE)
[![Try it online](https://img.shields.io/badge/try%20it-online-2563eb)](https://lucaslavallee.com/sailway/app/)

**Sailway is a free, open-source math workspace.** You write one plain-text script that defines your
variables, and a spreadsheet, a node graph and plots are live, editable views of it. Think of a cross
between Desmos, Excel, MATLAB and a node editor, where the text is always the single deterministic
source of truth. It runs in any modern browser and as a Windows desktop app.

[Try it in your browser](https://lucaslavallee.com/sailway/app/) | [Download for Windows](https://github.com/LucasLavalleeMA/Sailway/releases/latest) | [Documentation](docs/README.md)

![Sailway: a text-first math workspace](docs/media/social-preview.png)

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

## Frequently asked questions

### What is Sailway?

A free, MIT-licensed workspace for calculations and data. Instead of clicking
cells or wiring boxes, you write variables in a short MATLAB-style script and Sailway shows the same
model as a spreadsheet, a node graph and plots at once.

### Is it an alternative to MATLAB, Excel or Desmos?

It covers the everyday part of each: vectors and
matrices with Math.js, spreadsheet functions and formatting, and live plots. It does not replace
toolboxes or Simulink.

### Can it handle large data?

Yes. A 100,000 point vector evaluates in about 0.1 seconds per edit. Nodes
draw only the first cells (20 by default, adjustable in Preferences), the sheet draws only the rows in
view, and big line graphs use WebGL. A pause button next to the output column stops evaluating while you
type.

### Does it need an account or an internet connection?

No. Everything runs locally; files are plain
`.sail` text you can keep in Git.

### Which platforms does it run on?

Any modern browser (Chrome or Edge can save back to a chosen file)
and Windows 10 or 11 x64 as a desktop app.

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
