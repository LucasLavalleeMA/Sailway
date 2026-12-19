import type { CellFormat, GridRange } from './model';

/**
 * Per-cell decoration, stored in the script as `Format("B2:D5", FontWeight="bold", ...)` lines and
 * `ColumnWidth(3, 140)` lines. Cells are addressed by absolute sheet coordinates (column,row; 0-based).
 */
export const CELL_FORMAT_KEYS = ['FontWeight', 'FontAngle', 'FontUnderline', 'Color', 'BackgroundColor', 'HorizontalAlignment', 'FontSize', 'Borders', 'BorderStyle', 'BorderColor'] as const;
export const MAX_FORMAT_CELLS = 250_000;

export const TABLE_STYLES = {
  slate: { label: 'Slate', header: '#46545d', band: '#e7edf0', border: '#b7c5cb' },
  rose: { label: 'Rose', header: '#8a5b5c', band: '#f6e8e7', border: '#d9bcba' },
  teal: { label: 'Teal', header: '#3e696a', band: '#e2f0ef', border: '#aacbc8' },
} as const;
export type TableStyle = keyof typeof TABLE_STYLES;

export const cellKey = (col: number, row: number) => `${col},${row}`;

export function columnName(index: number): string {
  let n = index, out = '';
  do { out = String.fromCharCode(65 + (n % 26)) + out; n = Math.floor(n / 26) - 1; } while (n >= 0);
  return out;
}
function columnIndex(letters: string): number {
  let n = 0;
  for (const c of letters.toUpperCase()) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

export function rangeText(range: GridRange): string {
  const a = `${columnName(range.x)}${range.y + 1}`;
  return range.width === 1 && range.height === 1 ? a : `${a}:${columnName(range.x + range.width - 1)}${range.y + range.height}`;
}

/** Parses "B2:D5, F1" into ranges. */
export function parseRanges(text: string): GridRange[] {
  const ranges: GridRange[] = [];
  for (const part of text.split(',').map((item) => item.trim()).filter(Boolean)) {
    const m = /^([A-Za-z]{1,3})(\d{1,5})(?::([A-Za-z]{1,3})(\d{1,5}))?$/.exec(part);
    if (!m) throw new Error(`"${part}" is not a cell range such as B2:D5`);
    const c1 = columnIndex(m[1]), r1 = Number(m[2]) - 1;
    const c2 = m[3] ? columnIndex(m[3]) : c1, r2 = m[4] ? Number(m[4]) - 1 : r1;
    if (r1 < 0 || r2 < 0) throw new Error(`"${part}" is not a cell range`);
    ranges.push({ x: Math.min(c1, c2), y: Math.min(r1, r2), width: Math.abs(c2 - c1) + 1, height: Math.abs(r2 - r1) + 1 });
  }
  if (!ranges.length) throw new Error('Format needs a cell range such as "B2:D5"');
  if (ranges.reduce((sum, r) => sum + r.width * r.height, 0) > MAX_FORMAT_CELLS) throw new Error('Select at most 250,000 cells to format at once.');
  return ranges;
}

const BORDER_LETTERS = 'TRBL';
export function bordersToLetters(b?: CellFormat['borders']): string {
  if (!b) return '';
  return (b.top ? 'T' : '') + (b.right ? 'R' : '') + (b.bottom ? 'B' : '') + (b.left ? 'L' : '');
}
export function lettersToBorders(text: string): NonNullable<CellFormat['borders']> {
  const upper = text.toUpperCase();
  for (const c of upper) if (!BORDER_LETTERS.includes(c)) throw new Error('Borders is made of the letters T, R, B and L');
  return { top: upper.includes('T'), right: upper.includes('R'), bottom: upper.includes('B'), left: upper.includes('L') };
}

/** Converts parsed option values into a CellFormat patch, validating each. */
export function cellFormatFromOptions(options: Record<string, unknown>): CellFormat {
  const out: CellFormat = {};
  const bad = (key: string) => new Error(`Invalid ${key}`);
  for (const [key, value] of Object.entries(options)) {
    switch (key) {
      case 'FontWeight': if (value !== 'bold' && value !== 'normal') throw bad(key); out.bold = value === 'bold'; break;
      case 'FontAngle': if (value !== 'italic' && value !== 'normal') throw bad(key); out.italic = value === 'italic'; break;
      case 'FontUnderline': if (typeof value !== 'boolean') throw bad(key); out.underline = value; break;
      case 'Color': if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw bad(key); out.textColor = value; break;
      case 'BackgroundColor': if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw bad(key); out.fillColor = value; break;
      case 'HorizontalAlignment': if (value !== 'left' && value !== 'center' && value !== 'right') throw bad(key); out.alignment = value; break;
      case 'FontSize': if (typeof value !== 'number' || value < 6 || value > 96) throw bad(key); out.fontSize = value; break;
      case 'Borders': if (typeof value !== 'string') throw bad(key); out.borders = lettersToBorders(value); break;
      case 'BorderStyle': if (value !== 'solid' && value !== 'dashed' && value !== 'dotted' && value !== 'double') throw bad(key); out.borderStyle = value; break;
      case 'BorderColor': if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw bad(key); out.borderColor = value; break;
      default: throw new Error(`Unknown Format option "${key}"`);
    }
  }
  return out;
}

export function applyRangesFormat(formats: Record<string, CellFormat>, ranges: GridRange[], patch: CellFormat): void {
  for (const r of ranges) for (let row = r.y; row < r.y + r.height; row++) for (let col = r.x; col < r.x + r.width; col++) {
    const key = cellKey(col, row);
    formats[key] = { ...formats[key], ...patch };
  }
}

/** Patch the format of a range. `border` writes per-edge borders; `clear` removes all formatting in the range. */
export function formatSelection(formats: Record<string, CellFormat>, ranges: GridRange[], patch: Partial<CellFormat>, border?: 'all' | 'outer' | 'none', clear = false): void {
  for (const range of ranges) {
    for (let row = range.y; row < range.y + range.height; row++) {
      for (let col = range.x; col < range.x + range.width; col++) {
        const key = cellKey(col, row);
        if (clear) { delete formats[key]; continue; }
        const borders = border && {
          top: border === 'all' || (border === 'outer' && row === range.y),
          right: border === 'all' || (border === 'outer' && col === range.x + range.width - 1),
          bottom: border === 'all' || (border === 'outer' && row === range.y + range.height - 1),
          left: border === 'all' || (border === 'outer' && col === range.x),
        };
        formats[key] = { ...formats[key], ...patch, ...(borders ? { borders } : {}) };
      }
    }
  }
}

export function formatTableSelection(formats: Record<string, CellFormat>, ranges: GridRange[], style: TableStyle): void {
  const preset = TABLE_STYLES[style];
  if (!preset) throw new Error('Unknown table style.');
  for (const range of ranges) {
    for (let offset = 0; offset < range.height; offset++) {
      formatSelection(formats, [{ ...range, y: range.y + offset, height: 1 }], {
        fillColor: offset === 0 ? preset.header : offset % 2 ? preset.band : '#ffffff',
        textColor: offset === 0 ? '#ffffff' : '#202020',
        bold: offset === 0,
        borderStyle: 'solid',
        borderColor: preset.border,
      }, 'all');
    }
  }
}

export function moveCellFormats(formats: Record<string, CellFormat>, moves: Array<{ cells: Array<{ col: number; row: number }>; colDelta: number; rowDelta: number }>): void {
  const taken = moves.flatMap(({ cells, colDelta, rowDelta }) => cells.map(({ col, row }) => ({
    from: cellKey(col, row), to: cellKey(col + colDelta, row + rowDelta), format: formats[cellKey(col, row)],
  })));
  for (const cell of taken) delete formats[cell.from];
  for (const cell of taken) { if (cell.format) formats[cell.to] = cell.format; else delete formats[cell.to]; }
}

const optionText = (format: CellFormat): string[] => {
  const parts: string[] = [];
  if (format.bold !== undefined) parts.push(`FontWeight="${format.bold ? 'bold' : 'normal'}"`);
  if (format.italic !== undefined) parts.push(`FontAngle="${format.italic ? 'italic' : 'normal'}"`);
  if (format.underline !== undefined) parts.push(`FontUnderline=${format.underline}`);
  if (format.textColor) parts.push(`Color="${format.textColor}"`);
  if (format.fillColor) parts.push(`BackgroundColor="${format.fillColor}"`);
  if (format.alignment) parts.push(`HorizontalAlignment="${format.alignment}"`);
  if (format.fontSize) parts.push(`FontSize=${format.fontSize}`);
  if (format.borders) parts.push(`Borders="${bordersToLetters(format.borders)}"`);
  if (format.borderStyle) parts.push(`BorderStyle="${format.borderStyle}"`);
  if (format.borderColor) parts.push(`BorderColor="${format.borderColor}"`);
  return parts;
};

/** Canonical script lines for a set of cell formats: one `Format(...)` line per rectangle of identical cells. */
export function cellFormatLines(formats: Record<string, CellFormat>, widths: Record<string, number> = {}): string[] {
  const groups = new Map<string, Set<string>>();
  for (const [key, format] of Object.entries(formats)) {
    const signature = optionText(format).join(', ');
    if (!signature) continue;
    if (!groups.has(signature)) groups.set(signature, new Set());
    groups.get(signature)!.add(key);
  }
  const lines: string[] = [];
  const sorted = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  for (const [signature, keys] of sorted) {
    const remaining = new Set(keys);
    const cells = [...keys].map((key) => key.split(',').map(Number) as [number, number]).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    for (const [col, row] of cells) {
      if (!remaining.has(cellKey(col, row))) continue;
      let width = 1;
      while (remaining.has(cellKey(col + width, row))) width++;
      let height = 1;
      grow: while (true) {
        for (let c = 0; c < width; c++) if (!remaining.has(cellKey(col + c, row + height))) break grow;
        height++;
      }
      for (let r = 0; r < height; r++) for (let c = 0; c < width; c++) remaining.delete(cellKey(col + c, row + r));
      lines.push(`Format("${rangeText({ x: col, y: row, width, height })}", ${signature})`);
    }
  }
  for (const [col, width] of Object.entries(widths).sort((a, b) => Number(a[0]) - Number(b[0]))) lines.push(`ColumnWidth(${Number(col) + 1}, ${Math.round(width)})`);
  return lines;
}

/** Splits `Format(...)` / `ColumnWidth(...)` arguments at top-level commas. */
export function splitArguments(text: string): string[] {
  const parts: string[] = [];
  let depth = 0, quote = '', start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) { parts.push(text.slice(start, i).trim()); start = i + 1; }
  }
  parts.push(text.slice(start).trim());
  return parts.filter((part) => part.length);
}

/** Inline CSS for one decorated cell (shared by the sheet and the node view). */
export function cellFormatStyle(fmt: CellFormat | undefined): Record<string, string | number> {
  if (!fmt) return {};
  const edges = fmt.borders;
  const line = `1px ${fmt.borderStyle ?? 'solid'} ${fmt.borderColor ?? '#202020'}`;
  const none = '1px solid transparent';
  return {
    ...(fmt.alignment ? { textAlign: fmt.alignment } : {}),
    ...(fmt.textColor ? { color: fmt.textColor } : {}),
    ...(fmt.fillColor ? { backgroundColor: fmt.fillColor } : {}),
    ...(fmt.fontSize ? { fontSize: `${fmt.fontSize}px` } : {}),
    ...(fmt.bold !== undefined ? { fontWeight: fmt.bold ? 700 : 400 } : {}),
    ...(fmt.italic !== undefined ? { fontStyle: fmt.italic ? 'italic' : 'normal' } : {}),
    ...(fmt.underline !== undefined ? { textDecoration: fmt.underline ? 'underline' : 'none' } : {}),
    ...(edges ? { borderTop: edges.top ? line : none, borderRight: edges.right ? line : none, borderBottom: edges.bottom ? line : none, borderLeft: edges.left ? line : none } : {}),
  };
}
