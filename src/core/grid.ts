import type { CellModel } from './model';
import { ArrayNode, evaluate, isArrayNode, parse } from 'mathjs';
import { isLiteralTree, quantityFormula } from './units';
import { isBlank } from './blanks';

/** A value's plain array data without copying it (Math.js toArray() deep-clones the whole matrix). Do not mutate. */
export function valueData(value: unknown): unknown {
  if (typeof value === 'object' && value !== null && 'valueOf' in value && 'toArray' in value && typeof value.toArray === 'function') {
    const data = (value as { valueOf(): unknown }).valueOf();
    return Array.isArray(data) ? data : (value as { toArray(): unknown }).toArray();
  }
  return value;
}

/** Rows of a value: a scalar is 1x1, a vector a column. The rows may share the value's storage: do not mutate them. */
export function valueRows(value: unknown): unknown[][] {
  if (typeof value === 'function') return [['function']];
  const data = valueData(value);
  if (!Array.isArray(data)) return [[data]];
  if (data.length === 0) return [];
  return Array.isArray(data[0]) ? data : data.map((item) => [item]);
}

/** Rows and columns of a value, without building its rows. */
export function valueSize(value: unknown): { rows: number; cols: number } {
  if (typeof value === 'function') return { rows: 1, cols: 1 };
  const data = valueData(value);
  if (!Array.isArray(data)) return { rows: 1, cols: 1 };
  if (data.length === 0) return { rows: 0, cols: 0 };
  return Array.isArray(data[0]) ? { rows: data.length, cols: Math.max(1, ...data.map((row) => (row as unknown[]).length)) } : { rows: data.length, cols: 1 };
}

let renderLimit = 20;

/** The most value cells a node draws for one variable (a preference; default 20). */
export function cellRenderLimit(): number { return renderLimit; }
export function setCellRenderLimit(limit: number): void {
  renderLimit = Number.isFinite(limit) && limit >= 1 ? Math.floor(limit) : 20;
}

/** The part of a value a node draws: whole columns first, then as many rows as fit the cell limit. */
export function visibleShape(rows: number, cols: number, limit = renderLimit): { rows: number; cols: number; truncated: boolean } {
  const shownCols = Math.min(cols, limit);
  const shownRows = Math.min(rows, Math.max(1, Math.floor(limit / Math.max(1, shownCols))));
  return { rows: shownRows, cols: shownCols, truncated: shownRows < rows || shownCols < cols };
}

export function cellRowHeight(cell: CellModel): number {
  const size = valueSize(cell.value);
  const shown = visibleShape(size.rows, size.cols);
  return Math.max(50, 30 + shown.rows * 24 + (shown.truncated ? 24 : 0));
}

export function isLiteralCell(cell: CellModel): boolean {
  if (!cell.formula) return cell.value !== undefined;
  try {
    return isLiteralTree(parse(cell.formula), cell.formula);
  } catch {
    return false;
  }
}

/** The formula text for one typed value: a number, a quantity such as `3 m / s`, or a string. Quotes force a string. */
export function entrySource(text: string): string {
  const trimmed = text.trim();
  if (trimmed !== '' && Number.isFinite(Number(trimmed))) return String(Number(trimmed));
  if (/^"[\s\S]*"$/.test(trimmed)) {
    try { return JSON.stringify(JSON.parse(trimmed)); } catch { return JSON.stringify(trimmed.slice(1, -1)); }
  }
  return quantityFormula(trimmed) ?? JSON.stringify(trimmed);
}

function valueSource(value: unknown): string {
  if (isBlank(value)) return '""';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  return String(value);
}

/** A literal's formula text cell by cell, so rewriting one value keeps the others as they were typed. */
export function literalSources(formula: string | undefined, value: unknown): string[][] {
  const rows = valueRows(value);
  if (formula) {
    try {
      const tree = parse(formula);
      const items = isArrayNode(tree)
        ? tree.items.map((item) => isArrayNode(item) ? item.items.map(String) : [item.toString()])
        : [[tree.toString()]];
      const data = valueData(value);
      if (Array.isArray(data) === isArrayNode(tree) && items.length === rows.length && items.every((row, i) => row.length === rows[i].length)) return items;
    } catch { /* fall back to the values */ }
  }
  return rows.map((row) => row.map(valueSource));
}

/** Formula text for a variable from its cell texts: a scalar, a column vector or a matrix. */
export function joinSources(rows: string[][], shape: 'scalar' | 'vector' | 'matrix'): string {
  if (shape === 'matrix') return `[${rows.map((row) => `[${row.join(',')}]`).join(',')}]`;
  if (shape === 'scalar' && rows.length <= 1) return rows[0]?.[0] ?? '0';
  return `[${rows.map((row) => row[0]).join(',')}]`;
}

export function editLiteralValue(cell: Pick<CellModel, 'formula' | 'value'>, row: number, column: number, input: string): string {
  if (!input.trim()) throw new Error('A grid value cannot be empty');
  const rows = literalSources(cell.formula, cell.value).map((cells) => [...cells]);
  if (!rows[row] || column >= rows[row].length) throw new Error('Grid cell is outside the value');
  rows[row][column] = entrySource(input);
  const data = valueData(cell.value);
  return joinSources(rows, !Array.isArray(data) ? 'scalar' : Array.isArray(data[0]) ? 'matrix' : 'vector');
}

export function appendTensorValue(cell: CellModel, input: string): string {
  const expression = input.trim();
  if (!expression) throw new Error('Enter a value to append');
  if (!cell.formula || cell.value === undefined || cell.error) throw new Error('Fix the tensor formula before appending a value');
  let added: unknown;
  try {
    added = evaluate(expression);
  } catch (error) {
    throw new Error(`Invalid new value: ${error instanceof Error ? error.message : String(error)}`);
  }
  const arrayValue = (value: unknown): unknown => typeof value === 'object' && value !== null
    && 'toArray' in value && typeof value.toArray === 'function' ? value.toArray() : value;
  const existing = arrayValue(cell.value);
  const newValue = arrayValue(added);
  const matrix = Array.isArray(existing) && existing.length > 0 && Array.isArray(existing[0]);
  let wrapScalarRow = false;
  if (matrix) {
    const width = existing[0].length;
    wrapScalarRow = width === 1 && !Array.isArray(newValue);
    if (!wrapScalarRow && (!Array.isArray(newValue) || newValue.length !== width || newValue.some(Array.isArray))) {
      throw new Error(`Enter a row containing ${width} values, such as [${Array(width).fill('0').join(', ')}]`);
    }
    if (existing.some((row) => !Array.isArray(row) || row.length !== width || row.some(Array.isArray))) {
      throw new Error('Only rectangular two-dimensional tensors can be extended');
    }
  } else if (Array.isArray(newValue)) {
    throw new Error('Enter one scalar value');
  }

  const oldFormula = parse(cell.formula);
  const parsedValue = parse(expression);
  const newFormula = wrapScalarRow ? new ArrayNode([parsedValue]) : parsedValue;
  if (isArrayNode(oldFormula)) {
    return new ArrayNode([...oldFormula.items, newFormula]).toString();
  }
  if (!Array.isArray(existing)) return new ArrayNode([oldFormula, newFormula]).toString();
  return `concat((${cell.formula}), [${wrapScalarRow ? `[(${expression})]` : `(${expression})`}], 1)`;
}
