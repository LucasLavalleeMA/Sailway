import { parseCsv } from './core/sheet';

const isExcel = (name: string) => /\.(xlsx|xlsm)$/i.test(name);

const cellText = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    const item = value as { result?: unknown; text?: unknown; richText?: Array<{ text: string }>; error?: unknown };
    if (item.richText) return item.richText.map((part) => part.text).join('');
    if (item.result !== undefined) return cellText(item.result);
    if (item.text !== undefined) return cellText(item.text);
    if (item.error !== undefined) return '';
  }
  return String(value);
};


/** Rows of a CSV or Excel file. For Excel, `sheet` picks a sheet by name (default: the first). */
export async function readRows(name: string, bytes: Uint8Array, sheet?: string): Promise<{ rows: string[][]; sheets: string[] }> {
  if (!isExcel(name)) {
    const text = new TextDecoder().decode(bytes);
    const delimiter = /\.tsv$/i.test(name) ? '\t' : undefined;
    return { rows: parseCsv(delimiter ? text.replace(/\t/g, ',') : text), sheets: [] };
  }
  const module = await import('exceljs');
  const ExcelJS = (module as unknown as { default?: typeof import('exceljs') }).default ?? module;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
  const sheets = workbook.worksheets.map((item) => item.name);
  const target = sheet ? workbook.getWorksheet(sheet) : workbook.worksheets[0];
  if (!target) throw new Error(sheet ? `The workbook has no sheet named "${sheet}".` : 'The workbook has no sheets.');
  const rows: string[][] = [];
  const width = target.actualColumnCount;
  target.eachRow({ includeEmpty: false }, (row) => {
    const cells = Array.from({ length: width }, (_, c) => cellText(row.getCell(c + 1).value));
    if (cells.some((cell) => cell !== '')) rows.push(cells);
  });
  return { rows, sheets };
}
