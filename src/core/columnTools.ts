import * as math from 'mathjs';
import { isUnit, type MathNode } from 'mathjs';
import { isBlank } from './blanks';
import { joinSources, literalSources } from './grid';
import { entrySource, formatValue, sanitizeName, sheetColumns, type SheetColumn } from './sheet';
import type { WorkspaceStore } from './store';

/**
 * The work behind the sheet's column buttons. Each one produces ordinary Sailway text, so the result
 * can be read, edited and undone like anything typed by hand.
 */

const mentions = (formula: string, names: Set<string>) => (formula.replace(/"[^"]*"|'[^']*'/g, ' ').match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []).some((word) => names.has(word));

/**
 * A column formula as typed in a spreadsheet, where `*`, `/` and `^` work row by row: those between
 * columns become `.*`, `./` and `.^`.
 */
export function elementwise(formula: string, columns: Set<string>): string {
  let tree: MathNode;
  try { tree = math.parse(formula); } catch { return formula; }
  type Op = MathNode & { op: string; fn: string; args: MathNode[]; implicit?: boolean };
  const usesColumn = (node: MathNode) => node.filter((child) => child.type === 'SymbolNode' && columns.has((child as math.SymbolNode).name)).length > 0;
  let changed = false;
  const next = tree.transform((node) => {
    const operator = node as Op;
    if (node.type !== 'OperatorNode' || operator.args.length !== 2 || operator.implicit) return node;
    const [left, right] = operator.args;
    const wanted = operator.op === '*' ? usesColumn(left) && usesColumn(right) : operator.op === '/' ? usesColumn(right) : operator.op === '^' ? usesColumn(left) : false;
    if (!wanted) return node;
    changed = true;
    const [op, fn] = operator.op === '*' ? ['.*', 'dotMultiply'] : operator.op === '/' ? ['./', 'dotDivide'] : ['.^', 'dotPow'];
    const copy = operator.cloneDeep() as Op;
    copy.op = op; copy.fn = fn;
    copy.args = operator.args.map((arg) => arg);
    return copy;
  });
  // Rewritten only when needed, so that what was typed is kept as typed.
  return changed ? next.toString() : formula;
}

/** The columns side by side with `column` that share its first row and length, itself included. */
export function tableOf(columns: SheetColumn[], column: SheetColumn): SheetColumn[] {
  const peers = columns.filter((item) => item.gridRow === column.gridRow && item.rowCount === column.rowCount);
  const at = new Map(peers.map((item) => [item.gridCol, item]));
  let first = column.gridCol, last = column.gridCol;
  while (at.has(first - 1)) first--;
  while (at.has(last + 1)) last++;
  return Array.from({ length: last - first + 1 }, (_, i) => at.get(first + i)!);
}

/** Numbers in the unit of the first quantity; anything else is left as it is. */
function comparable(values: unknown[]): unknown[] {
  const first = values.find((value) => isUnit(value) && !isBlank(value)) as math.Unit | undefined;
  const unit = first?.formatUnits();
  return values.map((value) => (isBlank(value) ? undefined : unit && isUnit(value) ? value.toNumber(unit) : value));
}

/** A typed list with one unit for all of it, such as `[3, 1, 2] m/s`: its items and what follows them. */
function unitList(column: SheetColumn): { items: string[]; suffix: string } | undefined {
  const match = /^\s*\[([-+0-9.eE,\s"]*)\]\s*([A-Za-z][A-Za-z0-9^/*\s-]*)$/.exec(column.cell.formula ?? '');
  if (!match || column.span > 1) return undefined;
  const items = match[1].split(',').map((item) => item.trim());
  return items.length === column.rowCount ? { items, suffix: match[2].trim() } : undefined;
}

export interface SortResult {
  /** New formula for each variable whose rows moved. */
  formulas: Array<{ nodeId: string; cellId: string; formula: string }>;
  moved: string[];
  /** Columns beside the table that do not depend on it and so keep their order. */
  stayed: string[];
}

/** Sorts the rows of the table around `key` by its values; blank cells go last either way. */
export function sortTable(columns: SheetColumn[], key: SheetColumn, descending: boolean): SortResult {
  const table = tableOf(columns, key);
  const values = comparable(key.values);
  const rank = (value: unknown) => (value === undefined || value === '' ? 2 : typeof value === 'number' ? 0 : 1);
  const order = values.map((_, i) => i).sort((a, b) => {
    const x = values[a], y = values[b];
    if (rank(x) !== rank(y)) return rank(x) - rank(y);
    if (rank(x) === 2) return a - b;
    const difference = typeof x === 'number' ? x - (y as number) : String(x).localeCompare(String(y), undefined, { numeric: true });
    return (descending ? -difference : difference) || a - b;
  });
  const variables = table.filter((column) => column.sub === 0);
  const literal = variables.filter((column) => (column.literal || unitList(column)) && column.rowCount > 1);
  if (!literal.length) throw new Error('Sorting rearranges typed or imported columns, and there are none here');
  const names = new Set(literal.map((column) => column.name));
  return {
    formulas: literal.map((column) => {
      const list = unitList(column);
      if (list) return { nodeId: column.nodeId, cellId: column.cellId, formula: `[${order.map((i) => list.items[i]).join(',')}] ${list.suffix}` };
      const rows = literalSources(column.cell.formula, column.cell.value);
      return { nodeId: column.nodeId, cellId: column.cellId, formula: joinSources(order.map((i) => rows[i]), column.shape) };
    }),
    moved: literal.map((column) => column.label),
    stayed: variables.filter((column) => !literal.includes(column) && !mentions(column.cell.formula ?? '', names)).map((column) => column.label),
  };
}

export const FILTER_TESTS = ['=', '≠', '>', '≥', '<', '≤'] as const;
export type FilterTest = (typeof FILTER_TESTS)[number];

/** Lines that copy the rows of a table passing a test into new columns, leaving the original alone. */
export function filterDefinitions(columns: SheetColumn[], key: SheetColumn, test: FilterTest, value: string, used: Set<string>): { lines: string[]; names: string[] } {
  if (key.span > 1) throw new Error('Filter by a single column rather than a matrix');
  const table = tableOf(columns, key).filter((column) => column.sub === 0);
  const text = key.values.some((item) => typeof item === 'string' && item !== '');
  let condition: string;
  if (text) {
    if (test !== '=' && test !== '≠') throw new Error(`"${key.label}" holds text, which can only be = or ≠`);
    const equal = `equalText(${key.name}, ${JSON.stringify(value)})`;
    condition = test === '=' ? equal : `not(${equal})`;
  } else {
    const source = entrySource(value);
    if (source.startsWith('"')) throw new Error('Enter a number or a quantity to compare with');
    const symbol = { '=': '==', '≠': '!=', '>': '>', '≥': '>=', '<': '<', '≤': '<=' }[test];
    // A bare number is read in the column's own unit.
    const first = key.values.find((item) => isUnit(item) && !isBlank(item)) as math.Unit | undefined;
    const unit = first && Number.isFinite(Number(value)) ? ` ${first.formatUnits()}` : '';
    condition = `${key.name} ${symbol} ${source}${unit}`;
  }
  const lines: string[] = [], names: string[] = [];
  for (const column of table) {
    const name = sanitizeName(`${column.name}_f`, used);
    names.push(name);
    lines.push(`${name} = where(${column.name}, ${condition})`, `${name}.name = ${JSON.stringify(`${column.label} (filtered)`)}`);
  }
  return { lines, names };
}

export const STATS = [
  ['Average', 'mean'], ['Median', 'median'], ['Standard deviation', 'std'], ['Minimum', 'min'], ['Maximum', 'max'], ['Sum', 'sum'],
] as const;

/** Lines that compute statistics of columns as named values, such as `d_mean = mean(d)`. */
export function statDefinitions(columns: SheetColumn[], functions: string[], used: Set<string>): { lines: string[]; names: string[] } {
  const lines: string[] = [], names: string[] = [];
  for (const column of columns) {
    if (column.values.some((value) => typeof value === 'string' && value !== '')) continue;
    for (const fn of functions) {
      const name = sanitizeName(`${column.name}_${fn}`, used);
      names.push(name);
      lines.push(`${name} = ${fn}(${column.name}${column.span > 1 ? ', 1' : ''})`);
    }
  }
  if (!lines.length) throw new Error('Select a column of numbers');
  return { lines, names };
}

/** Charts sitting where new columns landed step to the right of them. */
export function clearPlotsOfColumns(store: WorkspaceStore, names: string[]): void {
  const all = sheetColumns(store.workspace.value);
  const added = all.filter((column) => names.includes(column.name));
  if (!added.length) return;
  const edge = Math.max(...all.map((column) => column.gridCol)) + 2;
  for (const plot of store.workspace.value.plots ?? []) {
    const rect = plot.sheet;
    if (!rect || !added.some((column) => column.gridCol >= rect.col && column.gridCol < rect.col + rect.cols && column.gridRow + column.rowCount >= rect.row)) continue;
    store.updatePlot(plot.id, { sheet: { ...rect, col: edge } });
  }
}

export interface SelectionStats { count: number; sum: string; average: string; min: string; max: string }

/** Totals for the selected cells, or null when fewer than two of them hold numbers. */
export function selectionStats(values: unknown[]): SelectionStats | null {
  const known = values.filter((value) => !isBlank(value) && (typeof value === 'number' || isUnit(value)));
  if (known.length < 2) return null;
  const first = known.find((value) => isUnit(value)) as math.Unit | undefined;
  const unit = first?.formatUnits();
  let numbers: number[];
  try {
    // A mix of quantities and plain numbers has no total.
    if (unit && known.some((value) => !isUnit(value))) return null;
    numbers = known.map((value) => (unit ? (value as math.Unit).toNumber(unit) : value as number));
  } catch { return null; }
  const show = (value: number) => `${formatValue(Number(value.toPrecision(8)))}${unit ? ` ${unit}` : ''}`;
  const sum = numbers.reduce((total, value) => total + value, 0);
  return {
    count: numbers.length, sum: show(sum), average: show(sum / numbers.length),
    min: show(numbers.reduce((low, value) => Math.min(low, value), Infinity)),
    max: show(numbers.reduce((high, value) => Math.max(high, value), -Infinity)),
  };
}
