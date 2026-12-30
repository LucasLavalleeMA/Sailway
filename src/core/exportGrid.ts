import type { CellFormat, VariableFormat, Workspace } from './model';
import { cellKey } from './cellFormat';
import { formatNumber, sheetColumns } from './sheet';
import { isBlank } from './blanks';

/** One cell of the exported sheet: what is shown, its raw value and its decoration. */
export interface ExportCell {
  kind: 'name' | 'data';
  /** The displayed text (numbers follow the variable's number format). */
  text: string;
  /** The underlying value, written as a number, text or boolean where possible. */
  value: number | string | boolean | null;
  /** Variable-level formatting (bold, colors, number format...). */
  format?: VariableFormat;
  /** Per-cell decoration from Format(...) lines (fills, borders, table styles). */
  deco?: CellFormat;
  /** A name cell that stands over several matrix columns. */
  span?: number;
  /** The formula, kept as a note on the name cell. */
  note?: string;
}

export interface ExportGrid {
  cells: Map<string, ExportCell>;
  cols: number;
  rows: number;
}

const plainValue = (value: unknown): number | string | boolean | null => {
  if (value === undefined || value === null || isBlank(value)) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'boolean' || typeof value === 'string') return value;
  return String(value);
};

/** The sheet as a plain grid, shared by the Excel export and the printable report. */
export function exportGrid(workspace: Workspace): ExportGrid {
  const decorations = workspace.cellFormats ?? {};
  const cells = new Map<string, ExportCell>();
  let cols = 0, rows = 0;
  for (const column of sheetColumns(workspace)) {
    if (column.cell.error) continue;
    const unit = column.format?.Unit;
    if (column.sub === 0) {
      cells.set(cellKey(column.gridCol, column.gridRow), {
        kind: 'name', text: unit ? `${column.name} (${unit})` : column.name, value: unit ? `${column.name} (${unit})` : column.name,
        format: column.format, deco: decorations[cellKey(column.gridCol, column.gridRow)], span: column.span > 1 ? column.span : undefined,
        note: column.cell.formula && !column.literal ? column.cell.formula : undefined,
      });
    } else {
      cells.set(cellKey(column.gridCol, column.gridRow), { kind: 'name', text: '', value: null, format: column.format, deco: decorations[cellKey(column.gridCol, column.gridRow)] });
    }
    const height = Math.max(1, column.rowCount);
    for (let r = 0; r < height; r++) {
      const value = column.values[r];
      const at = cellKey(column.gridCol, column.gridRow + 1 + r);
      cells.set(at, { kind: 'data', text: value === undefined ? '' : formatNumber(value, column.format), value: plainValue(value), format: column.format, deco: decorations[at] });
    }
    cols = Math.max(cols, column.gridCol + 1);
    rows = Math.max(rows, column.gridRow + 1 + height);
  }
  // Decoration on otherwise empty cells (fills and borders) is kept too.
  for (const [key, deco] of Object.entries(decorations)) {
    if (cells.has(key)) continue;
    const [c, r] = key.split(',').map(Number);
    if (!Number.isFinite(c) || !Number.isFinite(r) || c > 200 || r > 5000) continue;
    cells.set(key, { kind: 'data', text: '', value: null, deco });
    cols = Math.max(cols, c + 1); rows = Math.max(rows, r + 1);
  }
  return { cells, cols, rows };
}

/** Excel number format code for a variable's number format. */
export function excelNumberFormat(format?: VariableFormat): string | undefined {
  if (!format) return undefined;
  const places = format.Decimals;
  const zeros = (count: number) => (count > 0 ? `.${'0'.repeat(count)}` : '');
  switch (format.NumberFormat) {
    case 'number': return `0${zeros(places ?? 2)}`;
    case 'percent': return `0${zeros(places ?? 1)}%`;
    case 'scientific': return `0${zeros(places ?? 2)}E+00`;
    default: return places !== undefined ? `0${zeros(places)}` : undefined;
  }
}
