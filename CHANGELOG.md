# Changelog

## Unreleased

### Added

- Honey theme, and the Text and Node editors now follow the selected theme.
- Numbers in the Node view use the variable's number format, and per-cell borders, fills and table styles show there too.
- Borders and table styles in the Home ribbon now also work on selected nodes.
- Graphs on the sheet snap to cells, scroll with the grid and are saved as `cell=` and `span=`.
- Matrices from the equation box are inserted as `[[1, 2], [3, 4]]` (vectors as `[1, 2, 3]`).

### Fixed

- Preferences and Help text was unreadable in the dark theme.
- Honey theme: unreadable Symbol and Unit fields and table-style labels.
- The node close and collapse buttons stay right-aligned.
- Saving is no longer blocked by text left in an entry field.

### Changed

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
