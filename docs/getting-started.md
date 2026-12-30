# Getting started

## The window

Sailway has a ribbon on top, a pane area in the middle and a tab bar at the bottom.

- **Ribbon**: File, Home, Insert, View and Help tabs. The Home tab formats the current selection;
  the File tab opens, saves and exports; View holds panes, theme and layout options.
- **Panes**: Text, Nodes, Sheet, Graph, Help and Preferences, plus Home. The bottom tab bar toggles
  them. Click a tab to show only that pane, Ctrl-click to show several side by side, drag a tab to
  reorder, and use the pin icon to keep a pane open when you click others. Graph, Help and
  Preferences close with their X.
- **Sheet and Nodes tabs**: borders, table styles, decimal alignment and units are on Sheet; canvas
  zoom, pan, collapse and the cells-per-variable limit are on Nodes.
- **Status bar**: save state, the number of variables and links, and short notices such as "Saved".

- **Output column and pause**: the Text pane shows each line's value beside it; arrays longer than 64 values
  show their first values, the last value and their size. The pause button next to OUTPUT stops
  evaluating while you type (useful with large data); press play to evaluate the text again. Any
  edit in another pane evaluates the typed text first.

All panes edit the same text. If you type something the other views cannot represent as a change, the
text wins, and the views update from it.

## Your first workspace

1. Start from **Home** and pick Blank workspace or a template.
2. Open **Text** and type `x = [1, 2, 3]` and `y = x.^2`. Results appear beside each line.
3. Open **Sheet**. Each variable is a block; click a cell and type to edit it. Type `z = y + 1` in an
   empty cell to create a new variable.
4. Open **Nodes** to see the variables as a graph with wires for dependencies.
5. Add `G = Graph(y, x=x)` in the text to plot it.

Save with Ctrl+S. The first save asks where the `.sail` file should live.

## Home

The Home pane is the start page: New (blank workspace and templates), Open, Import CSV, and Recent and
Pinned lists. Templates open as independent, unsaved copies. "Back to Document" returns to the
workspace you were editing. Replacing a modified document asks Save, Don't Save or Cancel. If a recent
file moved or was deleted you can locate it or remove it from the list. Turn off "Show on startup" to
open directly into the Text pane. The version appears on the Home page.

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| Ctrl+S / Ctrl+Shift+S | Save / Save As |
| Ctrl+O | Open |
| Ctrl+Z / Ctrl+Y (Ctrl+Shift+Z) | Undo / Redo |
| Ctrl+B / Ctrl+I / Ctrl+U | Bold, italic, underline the selection |
| Ctrl+C / Ctrl+X / Ctrl+V | Copy, cut, paste (cells, nodes, text) |
| Delete / Backspace | Clear cells, or delete the selected node |
| Enter / Escape | Commit / cancel a cell edit |
| Tab / Enter in the suggestion list | Accept a function name |
| Alt+arrows (Sheet) | Move the selected variable block one cell, a keyboard alternative to dragging |

## Preferences

Open Preferences (the gear in the title bar) for the startup mode (see [files](files.md#startup-fresh-and-project)), the theme (system, light, dark or honey, which keeps the dark ribbon and uses shades of orange), whether Home opens
at startup, and what deleting a node with several variables does (ask, remove the node only, or remove
its variables too), and how many cells a node draws per variable in the Nodes view (20 by default; the
value itself is always complete). The angle mode is a project setting kept in the file itself; see
[the language reference](language.md#angle-mode).
