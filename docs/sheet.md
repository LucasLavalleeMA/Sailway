# Sheet

The sheet is an Excel-style grid, but a variable is a **block**, not a column. Each block has a name
row on top and its values below. Blocks can sit anywhere on the grid and never overlap.

## Creating and editing

- Select an empty cell and type. Words become a variable's name (`Kinetic Energy (J)` gets the symbol
  `KE` from its initials, or `ans` if that is taken), a single word is the symbol itself, `m = 3kg` or
  `d = speed * 2` makes a defined variable, and a bare number or quantity makes an `v` variable.
- A number with units such as `3m/s` is a [quantity](language.md#units). Type `"3m/s"` to keep it as text.
- Type in the cell directly below a variable to add a value to it.
- The name row shows the variable's name; editing it changes the name, not the symbol. The **Symbol** box
  beside the formula bar renames the symbol (formulas follow), and the ribbon's Variable group has both
  Name and Symbol.
- With the name row selected the formula bar holds the whole formula. On a value it shows just that
  value. While editing a formula, click an existing variable to insert its symbol.
- Editing a computed variable needs `=`, which replaces its formula.
- Paste from Excel or the clipboard. If the first row is all words with numbers below it, it names the
  new variables.
- Ctrl+B, Ctrl+I and Ctrl+U format the selected cells; Delete clears them.

## Moving and resizing

- Drag a block's name to move it; it snaps to free cells and cannot overlap another block.
- Select several blocks and drag one to move them together.
- Drop a name on another block's name to swap the two, if both still fit.
- Drag the arrow in a block's bottom right corner to resize. If the existing numbers form an arithmetic sequence, growing the
  block continues it; otherwise new cells are blank. A preview shows what will be lost or kept.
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

## Importing data

**Import** (Home, Insert, or drop a file on the sheet) takes CSV, TSV, text and Excel files and shows
the first rows before adding anything. In the preview you can:

- set the separator, skip title lines above the table, and say whether there is a row of names and a
  row of units, and whether a comma is the decimal point (these are guessed for you);
- untick columns you do not want, rename them, give them units, and choose numbers or text.

A header such as `Temp (C)` becomes the name `Temp` with the unit `C`. Empty cells, `NA`, `N/A`,
`NaN`, `#N/A`, `null` and `-` become blank cells. **Link data** still connects a file so that
**Refresh** can reload it.

## Column tools

The bar above the sheet works on columns without any syntax; everything it does is written to the
text, so it can be read, edited and undone.

- **Formula column**: name a new column and type how to compute it from others, such as `d / t`.
  Each row is worked out on its own.
- **Stats**: writes the average, median, standard deviation, minimum, maximum or sum of the selected
  columns as values such as `d_mean = mean(d)`. **Summary** writes four of them at once.
- **Sort**: rearranges the rows of the table around the active cell by that column. Columns side by
  side that start on the same row and are the same length move together, and blank cells go last.
  Computed columns follow from the sorted data.
- **Filter**: copies the rows that pass a test into new columns, using `where(values, condition)`.
  The original columns are not changed or hidden.

Selecting two or more numbers shows their count, average, sum, minimum and maximum under the sheet.

## Charts

Select the columns to plot (click a column letter, then Shift+click to extend or Ctrl+click to add
one) and choose **Chart**, above the sheet or on the Home and Insert tabs. The leftmost selected
column is the x axis and every other column is a series; a single column is drawn against its row
numbers. The chart is written to the text as a `Graph(...)` line and sits beside the data.

- Click the title, an axis title or a legend name to type a new one.
- Click a data point, or the pencil in the chart header, to change the type, x values, series, names
  and colors. The gear opens every setting.
- Drag the header to move a chart and its corner to resize it.

### Trendlines and error bars

Open the chart editor (the pencil, or click a data point). Each series has:

- **Trendline**: linear, quadratic, cubic, exponential, power or logarithmic, drawn dashed with its
  equation and R². Blank cells are left out. As in Excel, exponential and power fits are fitted to the
  logarithms and their R² is measured there.
- **Add fit to text**: writes the coefficients and R² as variables, such as `d_fit = polyfit(t, d, 1)`,
  so other formulas can use them. It appears once the chart has x values.
- **Y and X error bars**: a column of uncertainties, one number, or a percentage such as `5%`.

In the text these are `fit="linear"`, `errorY=sigma` and `errorX="5%"`, on `Graph(...)` for the first
series and inside `Series(...)` for the others.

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
