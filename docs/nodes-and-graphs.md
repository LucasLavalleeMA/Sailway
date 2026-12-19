# Nodes and graphs

## Node canvas

Every variable is a node with a name, an optional formula and its values. Wires show dependencies.

- Drag empty space to pan; flick and let go to throw the canvas, which glides and slows down (no glide with reduced motion). Shift+drag or Ctrl+drag selects several nodes (adding to the selection), then move, delete or format them together. Click empty space to clear the selection. The hand button in the zoom controls turns the pan default off, so plain drags select instead; the middle mouse button, Alt+drag and Space+drag always pan. Scroll to zoom. Edge-hold while dragging a node pans the view.
- Drag a node by its name to move it; drag the bottom-right corner to resize it. Data inside a node
  has its own resize handle that keeps or continues values like the sheet does.
- Drag from an output notch to an input notch (either direction) to wire variables together. If the
  source is defined below the destination, the definitions are reordered in the text (the source and
  what it depends on move up) so it still works.
- Drop nodes onto each other to combine their variables into one multi-variable node; use the arrow
  above a variable to separate it again. Dependencies are kept.
- A node draws at most 20 cells per variable (change this in Preferences) and notes the full size below,
  so vectors with 100,000 values stay fast. Large values (CSV columns longer than 20 lines) start
  collapsed; use the collapse toggle on any node.
- Delete or Backspace removes the selected node. Deleting a node that holds several variables follows
  your preference (ask, node only, or node and variables). Variables other lines depend on can be
  deleted too; the dependents then report an error.
- Copy and paste nodes with Ctrl+C and Ctrl+V; a multi-variable node pastes as one.
- Click a node title or variable label to rename it. Renaming a variable renames its symbol in the text.

Everything you do here rewrites the text (`Node(...)`, positions, wires), so the layout is
reproducible.

## Plots

Open the Graph pane or write `Graph(...)` in the text. The plot types are line, scatter, bar,
histogram, box, area, heatmap, contour and surface. Plots can sit on the node canvas as graph nodes
and in the Graph pane. Line and scatter series with more than 5,000 points draw with WebGL, and lines
with more than 1,000 points leave out markers. On the sheet they snap to cells and scroll with the grid (`cell=` and `span=` in the Graph line).

### Plot settings

- Chart and axes: `type`, `showTitle`, `showLegend`, `xLabel`, `yLabel`, `zLabel`, `xScale`, `yScale`,
  `zScale`, `xReverse`, `yReverse`, `zReverse`, `xMin`, `xMax`, `yMin`, `yMax`, `zMin`, `zMax`,
  `showGrid`, `gridColor`, `tickFontSize`, `xTickAngle`, `yTickAngle`.
- Series: `lineColor`, `lineWidth`, `lineDash`, `lineShape`, `showMarkers`, `markerSymbol`,
  `markerSize`, `markerLineColor`, `markerLineWidth`, `opacity`.
- Histogram and bars: `histogramBins`, `histogramBinWidth`, `histogramNorm`, `barOrientation`,
  `barMode`, `barGap`.
- Matrix and figure: `colorScale`, `showColorScale`, `colorMin`, `colorMax`, `fontSize`,
  `background`, `transparentBackground`.
- Placement: `name` (the title), `pos` and `size`.

The graph panel presents the values each chart type supports and writes the same text. Categorical
(string) values are supported in bar charts.
