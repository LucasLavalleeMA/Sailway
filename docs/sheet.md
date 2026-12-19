# Sheet

The sheet is an Excel-style grid, but a variable is a **block**, not a column. Each block has a name
row on top and its values below. Blocks can sit anywhere on the grid and never overlap.

## Creating and editing

- Select an empty cell and type. A name (`speed`) makes an empty variable, `speed = 12` or
  `d = speed * 2` makes a defined one, and a bare number makes an automatically named variable.
  After creating a variable the matching cell (value after a name, name after a value) is selected.
- Type a number in the cell directly below a scalar to turn it into a vector. The row of cells below a
  block (`+ New variable` on the name row) creates new variables.
- Editing a derived value replaces the formula with the typed value; use `=` to keep a formula.
- While editing a formula, click an existing variable to insert its name. The formula bar shows the
  whole formula and accepts function suggestions after two letters.
- Excel and clipboard paste fill a rectangular range. Text values are allowed.
- Ctrl+B, Ctrl+I and Ctrl+U format the selected cells; Delete clears them.

## Moving and resizing

- Drag a block's name to move it; it snaps to free cells and cannot overlap another block.
- Select several blocks and drag one to move them together.
- Drop a name on another block's name to swap the two, if both still fit.
- Drag the corner handle to resize. If the existing numbers form an arithmetic sequence, growing the
  block continues it; otherwise new cells are zero. A preview shows what will be lost or kept.
- Drag a column letter's right edge to set the column width; double-click it to reset.

Positions are saved as `x.Column` and `x.Row` lines, so layouts are part of the script.

## Formatting

With the Sheet visible, the ribbon formats the **selected cells**: font, size, colors, alignment,
border line style and color, All, Outside and No borders, and the Slate, Rose and Teal table styles
(header plus banded rows). Without the Sheet, the ribbon formats the selected variable instead.
Number format, decimals, "Align decimals", unit and name alignment are per variable and live in the
Number, Variable and Header groups. See [the language reference](language.md#variable-properties) for
the lines this writes.

Units appear as a small badge in the header. Decimal alignment lines up the decimal points of numbers
in a block. Formats move with a block when it is moved or swapped.

## CSV

Use Import on Home or the File tab, or drop a `.csv` file onto the sheet. Each column becomes a
variable. Export CSV writes the visible values. Imported data is plain values; it is not linked to the
file.

## Linked data

File > Data > **Link data** picks a CSV or Excel (`.xlsx`) file and adds one variable per column. The
values are written into the text like any other data, so the workspace still evaluates the same on any
computer, and three properties record where they came from:

```text
Temp = [20, 21.5, 23]
Temp.Source = "data.csv"
Temp.SourceColumn = "Temp (C)"
Temp.SourceSheet = "Sheet1"
```

`SourceColumn` is the header text (matched without regard to case) or the 1-based column number for
files without a header. A header such as `Temp (C)` also sets `Unit`. `SourceSheet` appears for
Excel files and defaults to the first sheet.

- **Refresh** re-reads every linked file and rewrites the linked variables in one undo step. Columns that
  are missing or files that cannot be found are listed in the status bar and left unchanged.
- **Relink** asks for the file again when it was moved, or when the workspace was opened on another
  computer. Only the file name is saved in the workspace; this computer remembers where the file is.
- Edit `Source`, `SourceColumn` or `SourceSheet` in the text to point a variable somewhere else, or
  delete the lines to unlink it.

## Export

File > Export writes **Excel** (an `.xlsx` with the sheet, number formats, fonts, fills, borders,
column widths, the graphs as pictures and a second sheet holding the workspace text), **Print / PDF**
(a report with the sheet, graphs and text; choose Save as PDF in the print dialog, Ctrl+P) and **CSV**.
