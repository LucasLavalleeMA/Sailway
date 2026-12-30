# The text language

A workspace is one text script, one statement per line. `#` starts a comment. Blank lines are fine.
The output beside each line shows its value or error. Everything else in Sailway is generated from or
written back into this text.

## Variables and functions

```text
x = [1, 2, 3]          # a vector (shown as a column)
r = [[1, 2, 3]]        # a row vector
A = [[1, 2], [3, 4]]   # a matrix
f = x + 10
square(t) = t^2        # a function
square(4)              # a bare expression is evaluated too
```

Names start with a letter and contain letters, digits and underscores. Define things before you use
them; the app keeps variables in dependency order when you create or rewire them. `=expr` and
`name = expr` typed into a sheet cell behave the same as the text line.

Sailway uses [Math.js](https://mathjs.org) for expressions, so `range(0, 10)`, `sqrt`, `det`, `inv`,
units and the rest of its library are available. Scalar functions such as `sin`, `exp` and `sqrt`
apply to vectors element by element. Use `.*`, `./` and `.^` for element-wise arithmetic.

### Spreadsheet functions

`SUM`, `PRODUCT`, `COUNT`, `MIN`, `MAX`, `AVERAGE`/`MEAN`/`AVG`, `MEDIAN`, `STDEV`/`STDEVP`,
`VAR`/`VARP`, `ROUND`, `ROUNDUP`, `ROUNDDOWN`, `TRIM`, `ABS`, `SQRT`, `POWER`, `MOD`, `EXP`, `LN`,
`LOG10`, `PI`, trigonometric functions and `MATSUM`/`MATMEAN` are available in upper or lower case.
Help has a searchable reference of all of them.

### Solvers, fitting and integration

Functions that take a function accept a user-defined function such as `f(x) = x^2 - 2`, or an
expression in quotes such as `"x^2 = 2"` (an `=` means left minus right). Vectors may be written
with `[...]`, and the unknown is `x` (or `p` and `x` for `lsqcurvefit`).

| Function | What it does |
| --- | --- |
| `fzero(f, x0)`, `fzero(f, [a, b])` | A root of `f`, from a start value (searches outward for a sign change) or an interval (Brent) |
| `solve(f, x0)`, `solve(A, b)` | A root of `f`, or the solution of the linear system `A x = b` (least squares if `A` is not square) |
| `fsolve(F, x0)` | Several equations in several unknowns; `F(x) = [x[1]^2 + x[2]^2 - 1, x[1] - x[2]]` |
| `fminbnd(f, a, b)`, `fminsearch(f, x0)` | The minimum of `f` on an interval, or from a start point (Nelder-Mead) |
| `polyfit(x, y, n)`, `polyval(p, x)` | Least-squares polynomial (highest power first) and its value |
| `polyder(p)`, `polyint(p)`, `roots(p)` | Derivative, integral and roots (real or complex) of a polynomial |
| `lsqcurvefit(f, p0, x, y)` | Fit parameters so `f(p, x)` matches `y`, e.g. `"p[1] * exp(p[2] * x)"` |
| `rsquared(y, fitted)` | Coefficient of determination |
| `where(values, condition)` | The rows of `values` where the condition is true, such as `where(d, t > 2)` |
| `interp1(x, y, xq, method)` | Interpolation: `linear` (default), `nearest`, `previous`, `next`; NaN outside the data |
| `trapz`, `cumtrapz`, `integral(f, a, b)` | Area from samples, running area, and an adaptive definite integral (limits may be `Infinity`) |

```text
f(x) = x^2 - 2
root = fzero(f, 1)
p = polyfit([0, 1, 2, 3], [1, 3, 7, 13], 2)
area = integral("exp(-x^2)", -Infinity, Infinity)
```

Everything is deterministic: the same text always gives the same numbers. Problems such as no sign
change, a singular matrix or a fit that does not converge are reported as errors on that variable.

## Units

A number followed by a unit is a quantity: `3 m/s`, `3kg`, `9.81 m/s^2`, `25 degC`. Arithmetic carries
the units (`0.5 * 3 kg * (15 m/s)^2` is `337.5 J`), and `v to km/h` converts.

A variable may share a unit's name. Then `2t` (one letter glued to the number) and `0.5 m v^2` mean the
variable, while `3 m` and `3m/s` mean the unit. Write `2 * m` when you mean the variable.

## Number formats

`NumberFormat` sets how numbers are written below the line, for the lines after it:

```
NumberFormat("number", 3)
a = 2 / 3                  # 0.667
NumberFormat("percent")
b = a                      # 66.7%
NumberFormat("general")    # back to full precision
```

The formats are `"general"`, `"number"`, `"percent"` and `"scientific"`, with 0 to 12 decimals.
A variable's own `x.NumberFormat` and `x.Decimals` win over the default. Only the display changes;
calculations keep every digit. Quantities are written as decimals under `"percent"`. The project
settings, beside radians and degrees, edit the line at the top of the file.

## Blank cells

`""` in a list of numbers is a blank, as left by a gap in a CSV file or a cleared sheet cell:
`v = [2, "", 6]`. Arithmetic keeps it blank (`v * 2` is `4`, blank, `12`), and `mean`, `sum`, `std`,
`min`, `max`, `median`, `AVERAGE`, `COUNT`, the curve fits and graphs leave it out. A blank shows as
`NaN` in text output and as an empty cell in the sheet, so a `0/0` also shows as empty there. In a
list of words, `""` stays an empty word.

## Angle mode

Trigonometry uses radians unless the file says otherwise. A line at the top of the file switches the
whole project to degrees:

```text
AngleMode("degrees")
```

The Preferences pane and the setting beside the formula box write this line for you.

## Variable properties

`name.Property = value` sets how a variable looks. Values must be literals.

| Property | Values |
| --- | --- |
| `FontWeight` | `"normal"`, `"bold"` |
| `FontAngle` | `"normal"`, `"italic"` |
| `FontUnderline`, `Collapsed`, `AlignDecimal` | `true`, `false` |
| `Color`, `BackgroundColor` | `"#rrggbb"` |
| `HorizontalAlignment`, `HeaderAlignment` | `"left"`, `"center"`, `"right"` |
| `FontSize` | 6 to 96 |
| `NumberFormat` | `"general"`, `"number"`, `"percent"`, `"scientific"` |
| `Decimals` | 0 to 12 |
| `Unit` | a short label such as `"m/s"` |
| `Column`, `Row` | integer position of the block on the sheet |
| `name` | `x.name = "Velocity"` changes the displayed label, not the symbol |
| `Source`, `SourceColumn`, `SourceSheet` | Link to a data file; see [Linked data](sheet.md#linked-data) |

`HorizontalAlignment` aligns the values; `HeaderAlignment` aligns the variable's name independently.

## Cell decoration

Formatting individual sheet cells is stored as canonical lines at the end of the script:

```text
Format("B2:D5", FontWeight="bold", BackgroundColor="#fff2cc", Borders="TRBL", BorderStyle="solid", BorderColor="#334155")
ColumnWidth(3, 140)
```

Ranges use sheet addresses (`B2:D5`, or several separated by commas). `Borders` is made of the letters
`T`, `R`, `B` and `L`. Cell formatting accepts the font, color and alignment options above. Sailway
rewrites these lines whenever the formatting changes, so edit them in the ribbon rather than by hand
when you can. Column widths are 30 to 800 pixels, columns counted from 1.

## Nodes

Variables appear on the node canvas automatically. `Node` groups variables, with an optional name and
position:

```text
x = 2
y = 3x
A = Node(x, y, pos=(2, 5), name="Inout")
```

Positions and sizes accept expressions of earlier variables. If they are omitted, Sailway lays the
graph out deterministically from the dependencies. Dragging, resizing, grouping and ungrouping in the
canvas rewrite these `Node(...)` lines; there is no hidden layout file.

## Graphs

```text
G = Graph(y, Series(z, "Second", "#0073d4"), x=x, type="line", showLegend=true)
G.name = "Comparison"
```

On the sheet a graph sits on whole cells: `cell=(col, row)` is its top-left cell (0-based, so A1 is `(0, 0)`)
and `span=(cols, rows)` its size in cells. Dragging or resizing a graph on the sheet snaps it to the grid and
rewrites these two options. `pos=` and `size=` place it on the node canvas.

The first argument is the primary Y variable, extra `Series(variable, "label", "#rrggbb")` arguments
add lines, and `x=` supplies the X values (indices if omitted). The full list of options is in
[Nodes and graphs](nodes-and-graphs.md#plot-settings).

## Errors

An invalid line shows its error beside it and does not stop the other lines that do not depend on
it. Unknown names, wrong dimensions, cycles and invalid property values are all reported in place.
Invalid text can still be saved.
