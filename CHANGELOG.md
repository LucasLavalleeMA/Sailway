# Changelog

## 1.2.0 - 2026-12-30

### Added

- Two startup modes, set in Preferences. Fresh (the default) opens a new workspace each session and
  keeps unsaved ones as "New workspace N" on Home. Project reopens the workspace you were working on.
- Scratchpad (desktop): a compact window with tabs, text and output, opened from its own Start menu
  and desktop shortcut or with `sailway.exe --scratchpad`.
- Sheet and Nodes ribbon tabs for the settings that apply to one view.
- Charts from a selection: select columns and choose Chart. Titles, axis titles and legend names are
  edited by clicking them, and clicking a data point edits the series.
- Number formats below the line: `x.NumberFormat` and `x.Decimals` now apply to the output panel, and
  `NumberFormat("percent", 2)` (or the project settings) sets the default for the lines after it.
- Importing CSV, TSV or Excel files shows a preview first: separator, title lines, units row, decimal
  comma, and which columns to keep with what names and units.
- Column tools above the sheet: formula column, statistics, sort and filter (with the new
  `where(values, condition)` function), and totals for the selected cells.
- Trendlines (linear, polynomial, exponential, power, logarithmic) with equation and R², and error
  bars from a column, a number or a percentage. `polyfit`, `polyval` and `rsquared` accept values
  with units.
- Scratchpad tabs can be dragged to reorder them, and View > Scratchpad switches to it from the full app.
- Units: `3 m/s`, `m = 3kg` and arithmetic on quantities, in the sheet, nodes and text.
- Variable names separate from symbols in the sheet: words typed in an empty cell name the variable,
  and the ribbon has a Name box next to Symbol.
- Pasting a table with a header row names the new variables.

### Changed

- Honey keeps the dark ribbon and bars and uses shades of orange elsewhere.
- Borders, table styles, Align decimals and Unit moved from Home to the Sheet tab; the node canvas
  controls moved from View to the Nodes tab.

### Fixed

- Blank cells in data stay blank through calculations and are left out of sums, averages, fits and
  graphs, instead of turning into zero or breaking `AVERAGE`.
- Typing a new name in the box beside the formula bar renames the variable instead of jumping to the
  last column.
- A selected value shows only itself in the formula bar, and the resize arrow is visible again.
- Clicking the node canvas saves the value being edited.
- The file you were editing is remembered after the app closes, so Save writes back to it.
- Turning off "open on the Home page" now works.
- Blank workspaces and untouched templates no longer ask you to save changes.

## 1.1.0 - 2026-12-18

### Added

- Honey theme, and the Text and Node editors now follow the selected theme.
- Select several nodes by Shift- or Ctrl-dragging on empty canvas (it adds to the selection). Move, delete or format them together.
- The Help function list and the Insert > Function menu now cover every documented Math.js function.
- Scrollbars reserve their own gutter instead of overlaying content.
- Numbers in the Node view use the variable's number format, and per-cell borders, fills and table styles show there too.
- Borders and table styles in the Home ribbon now also work on selected nodes.
- Graphs on the sheet snap to cells, scroll with the grid and are saved as `cell=` and `span=`.
- Matrices from the equation box are inserted as `[[1, 2], [3, 4]]` (vectors as `[1, 2, 3]`).
- Node view zoom controls: a hand button toggles the pan tool (drag the canvas to move it), and a zoom-to-fit button sits next to the origin button.
- Linked data: link CSV or Excel columns as variables (`x.Source`, `x.SourceColumn`, `x.SourceSheet`), then Refresh or Relink from the File tab.
- Solvers and numerical tools: `solve`, `fzero`, `fsolve`, `fminbnd`, `fminsearch`, `polyfit`, `polyval`, `polyder`, `polyint`, `roots`, `lsqcurvefit`, `rsquared`, `interp1`, `trapz`, `cumtrapz` and `integral`.
- Export to Excel (.xlsx with formatting, graphs and the workspace text) and Print / PDF reports, from File > Export.
- Pause button next to OUTPUT in the Text pane: stop evaluating while you type, press play to evaluate again.
- Preference for how many cells a node draws per variable (default 20).
- Node view pans by default when you drag empty canvas, with momentum: flick to throw the canvas. Shift or Ctrl+drag selects; the hand button switches plain drags back to selecting.
- Wiring a variable to one defined later moves the definitions (and what they depend on) into dependency order.

### Fixed

- The node collapse and expand buttons act on their own node instead of whichever node was selected.
- Preferences and Help text was unreadable in the dark theme.
- Honey theme: unreadable Symbol and Unit fields and table-style labels.
- The node close and collapse buttons stay right-aligned.
- Node values no longer overflow their cells, and the leftover strip below node values is gone.
- The dark theme uses neutral greys that match the ribbon; the Home page no longer shows a Welcome heading or Back to Document button.
- Saving is no longer blocked by text left in an entry field.

### Changed

- Large data: 100,000 point vectors now evaluate in about 0.1 s instead of seconds. The output column
  summarises long arrays, nodes draw only the first cells, the sheet draws only the rows in view, and
  big line graphs use WebGL without markers.

- Visible keyboard focus rings, larger hit areas, higher-contrast hints and line numbers, 11px minimum text, and reduced-motion support.
- Alt+arrow keys move the selected sheet variable block.

## 1.0.0

First public release.

### Added

- Text editor, spreadsheet and node graph as live views over one deterministic model, with shared
  undo and redo, and `.sail` save and load.
- Pane system with a bottom tab bar: pin, reorder, multi-select and view panes side by side.
- Home screen with templates, recent and pinned files, unsaved-change prompts and missing-file
  recovery, and a version marker.
- Freeform sheet with draggable variable blocks, swap by dropping one name on another, multi-variable
  moves and sequence-continuing resize.
- Per-variable properties (`x.Unit`, `x.NumberFormat`, `x.Decimals`, `x.AlignDecimal`,
  `x.HeaderAlignment`, fonts, colors) and per-cell decoration (`Format(...)`, `ColumnWidth(...)`),
  borders and the Slate, Rose and Teal table styles.
- Spreadsheet functions alongside Math.js, element-wise scalar functions on vectors, function
  autocomplete and a searchable reference.
- Per-project angle mode (`AngleMode("degrees")`), light, dark and system themes.
- Windows installer and standalone executable with `.sail` file association.
