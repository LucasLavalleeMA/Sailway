import * as math from 'mathjs';
import { format, isUnit } from 'mathjs';
import type { CellModel, VariableFormat, Workspace } from './model';
import { entrySource, isLiteralCell, joinSources, literalSources, valueData, valueRows } from './grid';
import { isBlank } from './blanks';

export { entrySource };

/**
 * Pure helpers behind the spreadsheet view. The sheet never owns data: every edit is turned into a
 * new formula for one variable, and the text editor stays the single source of truth.
 */
export interface SheetColumn {
  /** Unique key: `${nodeId}#${sub}` */
  key: string;
  nodeId: string;
  cellId: string;
  name: string;
  /** The display name (`x.name = "..."`), or the symbol when it has none. */
  label: string;
  cell: CellModel;
  /** For a literal variable, each row's formula text (`3 m / s`, `"trial 1"`). */
  sources?: string[];
  /** Column index inside a matrix variable (0 for scalars and vectors). */
  sub: number;
  /** Number of sheet columns the variable spans. */
  span: number;
  /** True when every value is a typed-in literal that can be edited cell by cell. */
  literal: boolean;
  shape: 'scalar' | 'vector' | 'matrix';
  rowCount: number;
  values: unknown[];
  format?: VariableFormat;
  /** Absolute sheet position (0-based) of this column; the variable's name cell is at gridRow. */
  gridCol: number;
  gridRow: number;
}

/** The formula text of a blank cell. */
export const GAP = '""';

export function columnLetter(index: number): string {
  let n = index, out = '';
  do { out = String.fromCharCode(65 + (n % 26)) + out; n = Math.floor(n / 26) - 1; } while (n >= 0);
  return out;
}

export function columnIndexFromLetters(letters: string): number {
  let n = 0;
  for (const c of letters.toUpperCase()) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

function toData(value: unknown): unknown {
  return valueData(value);
}

function shapeOf(value: unknown): 'scalar' | 'vector' | 'matrix' {
  const data = toData(value);
  if (!Array.isArray(data)) return 'scalar';
  return data.length > 0 && Array.isArray(data[0]) ? 'matrix' : 'vector';
}

/** Variables shown on the sheet: plain (non-function) calculator definitions, in source order. */
export function sheetColumns(workspace: Workspace): SheetColumn[] {
  const columns: SheetColumn[] = [];
  const placed: Array<{ col: number; row: number; span: number; height: number }> = [];
  const free = (col: number, row: number, span: number, height: number) => !placed.some((b) =>
    col < b.col + b.span && col + span > b.col && row < b.row + b.height && row + height > b.row);
  const nodes = workspace.nodes
    .filter((node) => node.source === 'calculator' && node.parameters === undefined)
    .sort((a, b) => (a.calculatorLine ?? 0) - (b.calculatorLine ?? 0));
  const entries = nodes.flatMap((node) => {
    const cell = node.outputs.find((output) => output.id === 'result');
    if (!cell) return [];
    const shape = cell.value === undefined ? 'scalar' : shapeOf(cell.value);
    const rows = cell.value === undefined || cell.error ? [] : valueRows(cell.value);
    const span = shape === 'matrix' ? Math.max(1, ...rows.map((row) => row.length)) : 1;
    return [{ node, cell, shape, rows, span, height: 1 + Math.max(1, rows.length) }];
  });
  // Variables with an explicit x.Column / x.Row keep that spot unless it is taken; the rest fill the
  // first free spot in source order, so the layout is deterministic.
  const spot = new Map<string, { col: number; row: number }>();
  for (const entry of entries) {
    const { Column, Row } = entry.node.format ?? {};
    if (Column === undefined) continue;
    const col = Column - 1, row = (Row ?? 1) - 1;
    if (free(col, row, entry.span, entry.height)) { placed.push({ col, row, span: entry.span, height: entry.height }); spot.set(entry.node.id, { col, row }); }
  }
  for (const entry of entries) {
    if (spot.has(entry.node.id)) continue;
    const row = (entry.node.format?.Row ?? 1) - 1;
    let col = 0;
    while (!free(col, row, entry.span, entry.height)) col++;
    placed.push({ col, row, span: entry.span, height: entry.height });
    spot.set(entry.node.id, { col, row });
  }
  for (const { node, cell, shape, rows, span } of entries) {
    const at = spot.get(node.id)!;
    const literal = isLiteralCell(cell) && !cell.error && node.inputs.every((input) => input.id === 'arg-self');
    const sources = literal ? literalSources(cell.formula, cell.value) : undefined;
    for (let sub = 0; sub < span; sub++) {
      columns.push({
        key: `${node.id}#${sub}`, nodeId: node.id, cellId: cell.id, name: cell.name, label: node.title, cell, sub, span,
        ...(sources ? { sources: sources.map((row) => row[sub]) } : {}),
        literal, shape, rowCount: rows.length,
        values: rows.map((row) => row[sub]), format: node.format, gridCol: at.col + sub, gridRow: at.row,
      });
    }
  }
  return columns.sort((a, b) => a.gridCol - b.gridCol || a.gridRow - b.gridRow);
}

export function formatValue(value: unknown): string {
  if (value === undefined || value === null || isBlank(value)) return '';
  if (typeof value === 'number') return format(value, { precision: 10 });
  if (typeof value === 'string') return value;
  try { return format(value as never, { precision: 10 }); } catch { return String(value); }
}

/** What a user sees when editing: raw strings, numbers at full precision. */
export function rawValue(value: unknown): string {
  if (isBlank(value)) return '';
  if (typeof value === 'number') return String(value);
  // A string that would read back as a number or quantity keeps its quotes.
  if (typeof value === 'string') return entrySource(value) === JSON.stringify(value.trim()) ? value : JSON.stringify(value);
  return formatValue(value);
}

/** The text to edit for one data row of a column. */
export function cellText(column: SheetColumn, row: number): string {
  const value = column.values[row];
  return isUnit(value) && !isBlank(value) && column.sources?.[row] !== undefined ? column.sources[row] : rawValue(value);
}

/**
 * A symbol for a display name: the initials of several words ("Kinetic Energy (J)" is KE) or the one
 * word there is. Falls back to ans when that is taken or a built-in name.
 */
export function symbolFromLabel(label: string, used: Set<string>): string {
  const words = label.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').match(/[A-Za-z][A-Za-z0-9]*/g) ?? [];
  const symbol = words.length > 1 ? words.map((word) => word[0]).join('') : words[0] ?? '';
  if (symbol && !used.has(symbol) && !(symbol in math)) { used.add(symbol); return symbol; }
  return sanitizeName('ans', used, 'ans');
}

/** True for text that is a number or a quantity rather than a word. */
export function isValueText(text: string): boolean {
  const trimmed = text.trim();
  return trimmed !== '' && !entrySource(trimmed).startsWith('"');
}

/** A pasted block starts with a header row when its first row is all words and numbers or quantities follow. */
export function hasHeaderRow(rows: string[][]): boolean {
  if (rows.length < 2) return false;
  const [first, ...rest] = rows;
  return first.some((cell) => cell.trim() !== '')
    && first.every((cell) => !isValueText(cell) && !isFormulaEntry(cell))
    && rest.some((row) => row.some(isValueText));
}

export function parseEntry(text: string): number | string {
  const trimmed = text.trim();
  if (trimmed !== '' && Number.isFinite(Number(trimmed))) return Number(trimmed);
  return trimmed;
}


export function isFormulaEntry(text: string): boolean {
  const t = text.trim();
  return t.startsWith('=') || t.startsWith('[');
}

export function entryFormula(text: string): string {
  const t = text.trim();
  return t.startsWith('=') ? t.slice(1).trim() : t;
}

/**
 * Write a rectangular block of text cells into the sheet starting at (startColumn, startRow).
 * Returns the new formula for each variable that changed; throws when the write is not possible.
 */
export function writeBlock(columns: SheetColumn[], startColumn: number, startRow: number, block: string[][]): Map<string, string> {
  const result = new Map<string, string>();
  const byNode = new Map<string, SheetColumn[]>();
  for (let c = 0; c < block[0].length; c++) {
    const column = columns[startColumn + c];
    if (!column) throw new Error('Paste would extend past the last variable; create the variables first');
    byNode.set(column.nodeId, [...(byNode.get(column.nodeId) ?? []), column]);
  }
  for (const [nodeId, cols] of byNode) {
    const first = cols[0];
    if (!first.literal) throw new Error(`"${first.name}" is computed from a formula; edit the formula instead`);
    const width = first.span;
    const rows = first.cell.value === undefined ? [] : literalSources(first.cell.formula, first.cell.value).map((row) => [...row]);
    for (let r = 0; r < block.length; r++) {
      const rowIndex = startRow + r;
      while (rows.length <= rowIndex) rows.push(Array(width).fill(GAP));
      for (const column of cols) {
        const blockColumn = columns.indexOf(column) - startColumn;
        const text = block[r][blockColumn];
        if (text === undefined || text === '') continue;
        rows[rowIndex][column.sub] = entrySource(text);
      }
    }
    result.set(nodeId, joinSources(rows, first.shape));
  }
  return result;
}

/** Clear a range: truncate trailing rows when the range reaches the end, otherwise blank the cells. */
export function clearBlock(columns: SheetColumn[], startColumn: number, endColumn: number, startRow: number, endRow: number): Map<string, string> {
  const result = new Map<string, string>();
  const nodeIds = new Set(columns.slice(startColumn, endColumn + 1).map((column) => column.nodeId));
  for (const nodeId of nodeIds) {
    const cols = columns.filter((column) => column.nodeId === nodeId);
    const first = cols[0];
    if (!first.literal || first.cell.value === undefined) continue;
    const rows = literalSources(first.cell.formula, first.cell.value).map((row) => [...row]);
    const touched = cols.filter((column) => columns.indexOf(column) >= startColumn && columns.indexOf(column) <= endColumn);
    const wholeWidth = touched.length === cols.length;
    if (wholeWidth && endRow >= rows.length - 1 && first.shape !== 'scalar') {
      const kept = rows.slice(0, Math.max(0, startRow));
      if (!kept.length) { result.set(nodeId, '0'); continue; }
      result.set(nodeId, joinSources(kept, first.shape));
      continue;
    }
    const empty = first.shape === 'scalar' ? '0' : GAP;
    for (let r = startRow; r <= Math.min(endRow, rows.length - 1); r++) for (const column of touched) rows[r][column.sub] = empty;
    result.set(nodeId, joinSources(rows, first.shape));
  }
  return result;
}

export function blockToTsv(columns: SheetColumn[], startColumn: number, endColumn: number, startRow: number, endRow: number, raw = true): string {
  const lines: string[] = [];
  for (let r = startRow; r <= endRow; r++) {
    const cells: string[] = [];
    for (let c = startColumn; c <= endColumn; c++) {
      const column = columns[c];
      cells.push(r < 0 ? (column?.name ?? '') : column ? (raw ? rawValue(column.values[r]) : formatValue(column.values[r])) : '');
    }
    lines.push(cells.join('\t'));
  }
  return lines.join('\n');
}

export function parseClipboard(text: string): string[][] {
  const rows = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map((line) => line.split('\t'));
  return rows.length ? rows : [['']];
}

/** Minimal RFC 4180 CSV parser (quotes, doubled quotes, embedded commas/newlines). */
export function parseCsv(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  const input = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') { field += '"'; i++; } else if (c === '"') quoted = false; else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && input[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((cell) => cell !== ''));
}

export function toCsv(columns: SheetColumn[]): string {
  const escape = (value: string) => /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const height = Math.max(0, ...columns.map((column) => column.rowCount));
  const lines = [columns.map((column) => escape(column.span > 1 ? `${column.name}_${column.sub + 1}` : column.name)).join(',')];
  for (let r = 0; r < Math.max(height, 1); r++) lines.push(columns.map((column) => escape(rawValue(column.values[r]))).join(','));
  return lines.join('\n') + '\n';
}

export function sanitizeName(raw: string, used: Set<string>, fallback = 'col'): string {
  let name = raw.trim().replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (!/^[A-Za-z]/.test(name)) name = `${fallback}${name ? `_${name}` : ''}`;
  let candidate = name, i = 2;
  while (used.has(candidate)) candidate = `${name}_${i++}`;
  used.add(candidate);
  return candidate;
}

/** Turn a parsed CSV (header row + data) into Sailway text lines. */
export function csvToDefinitions(rows: string[][], usedNames: Set<string>): string[] {
  if (rows.length < 1) return [];
  const width = Math.max(...rows.map((row) => row.length));
  const header = rows[0];
  const hasHeader = header.some((cell) => cell.trim() !== '' && !Number.isFinite(Number(cell)));
  const body = hasHeader ? rows.slice(1) : rows;
  const lines: string[] = [];
  for (let c = 0; c < width; c++) {
    const name = sanitizeName(hasHeader ? (header[c] ?? '') : '', usedNames, 'col');
    const items = body.map((row) => entrySource(row[c] ?? ''));
    lines.push(`${name} = ${items.length === 1 ? items[0] : `[${items.join(',')}]`}`);
    if (items.length > 20) lines.push(`${name}.Collapsed = true`);
  }
  return lines;
}

/** New formula for a literal variable resized to rows x cols (new cells are 0). */
export function resizeLiteral(value: unknown, rows: number, cols: number, formula?: string): string {
  const existing = valueRows(value);
  const sources = literalSources(formula, value);
  // New cells continue an arithmetic sequence of at least two numbers in their row or column, else are blank.
  const sequence = (items: unknown[], index: number): number | undefined => {
    const known = items.filter((item) => item !== undefined);
    if (known.length < 2 || !known.every((item) => typeof item === 'number' && Number.isFinite(item))) return undefined;
    const numbers = known as number[];
    const step = numbers[1] - numbers[0];
    if (!numbers.every((item, i) => i === 0 || Math.abs(item - numbers[i - 1] - step) < 1e-9)) return undefined;
    return Math.round((numbers[0] + step * index) * 1e10) / 1e10;
  };
  const grid = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => {
    const old = sources[r]?.[c];
    if (old !== undefined) return old;
    const next = r >= existing.length && c < (existing[0]?.length ?? 0) ? sequence(existing.map((row) => row[c]), r)
      : c >= (existing[0]?.length ?? 0) && r < existing.length ? sequence(existing[r], c) : undefined;
    return next === undefined ? GAP : String(next);
  }));
  if (cols === 1) return joinSources(grid, rows === 1 ? 'scalar' : 'vector');
  return joinSources(grid, 'matrix');
}

export function isIndependentLiteral(node: { inputs: Array<{ id: string }>; parameters?: unknown; outputs: CellModel[] }): boolean {
  return node.parameters === undefined && node.inputs.length === 1 && node.inputs[0].id === 'arg-self' && node.outputs[0] !== undefined && isLiteralCell(node.outputs[0]);
}

export const FUNCTION_REFERENCE: Array<{ name: string; signature: string; summary: string; group: string }> = [
  { group: 'Statistics', name: 'mean', signature: 'mean(x)', summary: 'Average of the values in x.' },
  { group: 'Statistics', name: 'median', signature: 'median(x)', summary: 'Middle value of x.' },
  { group: 'Statistics', name: 'std', signature: 'std(x)', summary: 'Sample standard deviation.' },
  { group: 'Statistics', name: 'variance', signature: 'variance(x)', summary: 'Sample variance.' },
  { group: 'Statistics', name: 'sum', signature: 'sum(x)', summary: 'Sum of all values.' },
  { group: 'Statistics', name: 'prod', signature: 'prod(x)', summary: 'Product of all values.' },
  { group: 'Statistics', name: 'min', signature: 'min(x)', summary: 'Smallest value.' },
  { group: 'Statistics', name: 'max', signature: 'max(x)', summary: 'Largest value.' },
  { group: 'Statistics', name: 'cumsum', signature: 'cumsum(x)', summary: 'Running total.' },
  { group: 'Math', name: 'sqrt', signature: 'sqrt(x)', summary: 'Square root, element-wise.' },
  { group: 'Math', name: 'abs', signature: 'abs(x)', summary: 'Absolute value.' },
  { group: 'Math', name: 'exp', signature: 'exp(x)', summary: 'e raised to x.' },
  { group: 'Math', name: 'log', signature: 'log(x)', summary: 'Natural logarithm.' },
  { group: 'Math', name: 'round', signature: 'round(x, n)', summary: 'Round to n decimals.' },
  { group: 'Math', name: 'sin', signature: 'sin(x)', summary: 'Sine (radians). Also cos, tan.' },
  { group: 'Arrays', name: 'range', signature: 'range(a, b, step)', summary: 'Numbers from a up to (not including) b.' },
  { group: 'Arrays', name: 'size', signature: 'size(x)', summary: 'Dimensions of x.' },
  { group: 'Arrays', name: 'transpose', signature: 'transpose(m)', summary: 'Swap rows and columns.' },
  { group: 'Arrays', name: 'dot', signature: 'dot(a, b)', summary: 'Dot product of two vectors.' },
  { group: 'Arrays', name: 'det', signature: 'det(m)', summary: 'Determinant of a square matrix.' },
  { group: 'Arrays', name: 'inv', signature: 'inv(m)', summary: 'Matrix inverse.' },
  { group: 'Operators', name: '.*', signature: 'a .* b', summary: 'Element-wise multiply (also ./ and .^).' },
  { group: 'Operators', name: '^', signature: 'a ^ b', summary: 'Power of a number or square matrix. Use .^ to raise each element of a vector.' },
];

/** Display text for one value under the variable's number format. */
export function formatNumber(value: unknown, format?: VariableFormat): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || !format) return formatValue(value);
  const decimals = format.Decimals;
  switch (format.NumberFormat) {
    case 'number': return value.toFixed(decimals ?? 2);
    case 'percent': return `${(value * 100).toFixed(decimals ?? 1)}%`;
    case 'scientific': return value.toExponential(decimals ?? 2);
    default: return decimals !== undefined ? value.toFixed(decimals) : formatValue(value);
  }
}

export function formatStyle(format?: VariableFormat): Record<string, string | number | undefined> {
  if (!format) return {};
  return {
    fontWeight: format.FontWeight === 'bold' ? 700 : undefined,
    fontStyle: format.FontAngle === 'italic' ? 'italic' : undefined,
    textDecoration: format.FontUnderline ? 'underline' : undefined,
    color: format.Color,
    backgroundColor: format.BackgroundColor,
    textAlign: format.HorizontalAlignment,
    fontSize: format.FontSize ? `${format.FontSize}px` : undefined,
  };
}
