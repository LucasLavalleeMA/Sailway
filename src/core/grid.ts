import type { CellModel } from './model';
import { ArrayNode, evaluate, isArrayNode, isOperatorNode, parse } from 'mathjs';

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
    let literal = true;
    parse(cell.formula).traverse((node) => {
      if (!['ConstantNode', 'ArrayNode', 'ParenthesisNode', 'OperatorNode'].includes(node.type)) literal = false;
      if (isOperatorNode(node) && !['unaryMinus', 'unaryPlus'].includes(node.fn)) literal = false;
    });
    return literal;
  } catch {
    return false;
  }
}

export function editLiteralValue(value: unknown, row: number, column: number, input: string): string {
  const trimmed = input.trim();
  if (!trimmed) throw new Error('A grid value cannot be empty');
  const numeric = Number(trimmed);
  const item: number | string = Number.isFinite(numeric) ? numeric : trimmed;
  const raw = typeof value === 'object' && value !== null && 'toArray' in value && typeof value.toArray === 'function'
    ? value.toArray() : value;
  if (!Array.isArray(raw)) return JSON.stringify(item);
  const rows = valueRows(raw).map((cells) => [...cells]);
  if (!rows[row] || column >= rows[row].length) throw new Error('Grid cell is outside the value');
  rows[row][column] = item;
  return JSON.stringify(Array.isArray(raw[0]) ? rows : rows.map((cells) => cells[0]));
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
