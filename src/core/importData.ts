import { splitHeader } from './linkedData';
import { entrySource, GAP, isValueText, parseCsv, sanitizeName, symbolFromLabel } from './sheet';

/** Turns the rows of a data file into columns to preview, and the chosen ones into Sailway text. */

export interface ImportOptions {
  /** Lines before the table, such as an instrument's title block. */
  skip: number;
  header: boolean;
  /** A row of units right under the header. */
  unitsRow: boolean;
  /** `1,5` means one and a half. */
  decimalComma: boolean;
}

export interface ImportColumn {
  index: number;
  include: boolean;
  name: string;
  unit: string;
  type: 'number' | 'text';
}

const MISSING = new Set(['', 'na', 'n/a', 'nan', '#n/a', 'null', 'none', '-', '--']);
export const isMissing = (cell: string) => MISSING.has(cell.trim().toLowerCase());

/** The separator that splits the first lines most consistently. */
export function detectDelimiter(text: string): ',' | ';' | '\t' {
  const lines = text.slice(0, 20_000).split(/\r?\n/).filter((line) => line.trim()).slice(0, 30);
  let best: ',' | ';' | '\t' = ',', score = 0;
  for (const delimiter of ['\t', ';', ','] as const) {
    const counts = lines.map((line) => line.replace(/"[^"]*"/g, '').split(delimiter).length - 1).filter((count) => count > 0);
    if (!counts.length) continue;
    const common = [...new Set(counts)].map((count) => counts.filter((item) => item === count).length).reduce((a, b) => Math.max(a, b), 0);
    if (common > score) { score = common; best = delimiter; }
  }
  return best;
}

/** A cell of a number column as formula text, or null when it is not a number. */
export function numberSource(cell: string, decimalComma: boolean): string | null {
  let text = cell.trim();
  if (decimalComma) {
    if (/^[-+]?(\d{1,3}(\.\d{3})+|\d*),?\d+([eE][-+]?\d+)?$/.test(text)) text = text.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  } else if (/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) text = text.replace(/,/g, '');
  const number = Number(text);
  if (text !== '' && Number.isFinite(number)) return String(number);
  return isValueText(text) ? entrySource(text) : null;
}

/** How a file looks on first sight: where the table starts and whether it has header and unit rows. */
export function guessOptions(rows: string[][], delimiter: string): ImportOptions {
  const decimalComma = delimiter === ';' && rows.slice(0, 50).some((row) => row.some((cell) => /^[-+]?\d+,\d+$/.test(cell.trim())));
  const width = rows.slice(0, 50).reduce((most, row) => Math.max(most, row.length), 0);
  const filled = (row: string[]) => row.filter((cell) => cell.trim() !== '').length;
  // Title lines above a table have far fewer cells than the table itself.
  let skip = 0;
  if (width > 2) while (skip < Math.min(rows.length - 1, 30) && filled(rows[skip]) <= width / 3) skip++;
  const numeric = (cell: string) => numberSource(cell, decimalComma) !== null;
  const first = rows[skip] ?? [];
  const header = first.some((cell) => cell.trim() !== '' && !numeric(cell));
  const second = rows[skip + 1] ?? [], third = rows[skip + 2] ?? [];
  // Units are short words or brackets, sitting above numbers.
  const unitsRow = header && second.some((cell) => cell.trim() !== '') && third.some((cell) => cell.trim() !== '' && numeric(cell))
    && second.every((cell) => cell.trim() === '' || (!numeric(cell) && /^[([]?[A-Za-z°µ%Ω][A-Za-z0-9°µ%Ω·/^*.-]{0,11}[)\]]?$/.test(cell.trim())));
  return { skip, header, unitsRow, decimalComma };
}

function body(rows: string[][], options: ImportOptions): string[][] {
  return rows.slice(options.skip + (options.header ? 1 : 0) + (options.header && options.unitsRow ? 1 : 0));
}

/** One entry per column, with its name, unit and type guessed from the file. */
export function describeColumns(rows: string[][], options: ImportOptions): ImportColumn[] {
  const table = rows.slice(options.skip);
  const width = table.reduce((most, row) => Math.max(most, row.length), 0);
  const data = body(rows, options);
  return Array.from({ length: width }, (_, index) => {
    const title = options.header ? (table[0]?.[index] ?? '').trim() : '';
    const split = splitHeader(title);
    const under = options.header && options.unitsRow ? (table[1]?.[index] ?? '').trim().replace(/^[([]|[)\]]$/g, '') : '';
    let filled = 0, numbers = 0;
    for (let r = 0; r < data.length && filled < 500; r++) {
      const cell = data[r][index] ?? '';
      if (isMissing(cell)) continue;
      filled++;
      if (numberSource(cell, options.decimalComma) !== null) numbers++;
    }
    return { index, include: filled > 0 || !!title, name: (split.name || title).trim(), unit: under || split.unit || '', type: filled && numbers >= filled * 0.8 ? 'number' as const : 'text' as const };
  });
}

/** The preview shows the data rows under the header. */
export const previewRows = (rows: string[][], options: ImportOptions, count = 20) => body(rows, options).slice(0, count);
export const dataRowCount = (rows: string[][], options: ImportOptions) => body(rows, options).length;

/** Cells of the included number columns that will be blank because they are not numbers. */
export function unreadable(rows: string[][], options: ImportOptions, columns: ImportColumn[]): number {
  let count = 0;
  const numeric = columns.filter((column) => column.include && column.type === 'number');
  for (const row of body(rows, options)) for (const column of numeric) {
    const cell = row[column.index] ?? '';
    if (!isMissing(cell) && numberSource(cell, options.decimalComma) === null) count++;
  }
  return count;
}

export function importDefinitions(rows: string[][], options: ImportOptions, columns: ImportColumn[], used: Set<string>): string[] {
  const data = body(rows, options);
  if (!data.length) throw new Error('There are no data rows to import');
  const lines: string[] = [];
  for (const column of columns.filter((item) => item.include)) {
    const title = column.name.trim();
    const plain = /^[A-Za-z][A-Za-z0-9_]*$/.test(title) && !used.has(title);
    // A short title becomes the symbol itself; a long one keeps its words as the display name.
    const symbol = !title ? sanitizeName('col', used, 'col') : plain ? (used.add(title), title) : symbolFromLabel(title, used);
    const items = data.map((row) => {
      const cell = row[column.index] ?? '';
      if (column.type === 'text') return JSON.stringify(cell);
      return isMissing(cell) ? GAP : numberSource(cell, options.decimalComma) ?? GAP;
    });
    lines.push(`${symbol} = ${items.length === 1 ? items[0] : `[${items.join(',')}]`}`);
    if (title && title !== symbol) lines.push(`${symbol}.name = ${JSON.stringify(title)}`);
    if (column.unit.trim()) lines.push(`${symbol}.Unit = ${JSON.stringify(column.unit.trim())}`);
    if (items.length > 20) lines.push(`${symbol}.Collapsed = true`);
  }
  if (!lines.length) throw new Error('Choose at least one column');
  return lines;
}

export function parseDelimited(text: string, delimiter: string): string[][] {
  return parseCsv(text, delimiter);
}
