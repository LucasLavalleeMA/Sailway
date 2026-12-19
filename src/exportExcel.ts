import type { Border, Workbook, Worksheet } from 'exceljs';
import type { CellFormat, VariableFormat, Workspace } from './core/model';
import { excelNumberFormat, exportGrid, type ExportCell } from './core/exportGrid';
import { plotImage } from './exportPlots';

const DEFAULT_COLUMN_PX = 96;
const ROW_PX = 20;

const argb = (hex: string | undefined): { argb: string } | undefined => (hex && /^#[0-9a-f]{6}$/i.test(hex) ? { argb: `FF${hex.slice(1).toUpperCase()}` } : undefined);
const BORDER_STYLES: Record<string, Border['style']> = { solid: 'thin', dashed: 'dashed', dotted: 'dotted', double: 'double' };

function styleCell(target: { font?: object; fill?: object; alignment?: object; border?: object; numFmt?: string }, cell: ExportCell, name: boolean) {
  const format: VariableFormat = cell.format ?? {};
  const deco: CellFormat = cell.deco ?? {};
  const bold = deco.bold ?? (format.FontWeight === 'bold' || name);
  const italic = deco.italic ?? format.FontAngle === 'italic';
  const underline = deco.underline ?? format.FontUnderline === true;
  target.font = {
    name: 'Calibri', size: deco.fontSize ?? format.FontSize ?? 11, bold, italic, underline,
    ...(argb(deco.textColor ?? format.Color) ? { color: argb(deco.textColor ?? format.Color) } : {}),
  };
  const fill = argb(deco.fillColor ?? format.BackgroundColor) ?? (name ? { argb: 'FFE7E6E6' } : undefined);
  if (fill) target.fill = { type: 'pattern', pattern: 'solid', fgColor: fill };
  const horizontal = deco.alignment ?? (name ? format.HeaderAlignment : format.HorizontalAlignment);
  if (horizontal) target.alignment = { horizontal };
  if (deco.borders) {
    const side = deco.borderStyle ? BORDER_STYLES[deco.borderStyle] : 'thin';
    const color = argb(deco.borderColor) ?? { argb: 'FF202020' };
    const edge = (on: boolean) => (on ? { style: side, color } : undefined);
    target.border = { top: edge(deco.borders.top), right: edge(deco.borders.right), bottom: edge(deco.borders.bottom), left: edge(deco.borders.left) };
  }
  if (!name) {
    const numFmt = excelNumberFormat(format);
    if (numFmt && typeof cell.value === 'number') target.numFmt = numFmt;
  }
}

function fillSheet(sheet: Worksheet, workspace: Workspace) {
  const grid = exportGrid(workspace);
  const widths = workspace.columnWidths ?? {};
  for (let c = 0; c < Math.max(grid.cols, 1); c++) sheet.getColumn(c + 1).width = Math.max(6, (widths[String(c)] ?? DEFAULT_COLUMN_PX) / 7);
  for (const [key, cell] of grid.cells) {
    const [c, r] = key.split(',').map(Number);
    const target = sheet.getCell(r + 1, c + 1);
    if (cell.value !== null) target.value = cell.value;
    styleCell(target as never, cell, cell.kind === 'name');
    if (cell.note) target.note = cell.note;
    if (cell.span && cell.span > 1) sheet.mergeCells(r + 1, c + 1, r + 1, c + cell.span);
  }
  return grid;
}

/** The workspace as an .xlsx file: the sheet with its formatting, the text script and the graphs as pictures. */
export async function workbookBytes(workspace: Workspace, script: string): Promise<Uint8Array> {
  const module = await import('exceljs');
  const ExcelJS = (module as unknown as { default?: typeof import('exceljs') }).default ?? module;
  const workbook: Workbook = new ExcelJS.Workbook();
  workbook.creator = 'Sailway';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('Sheet', { views: [{ showGridLines: true }] });
  const grid = fillSheet(sheet, workspace);

  const widths = workspace.columnWidths ?? {};
  const widthOf = (from: number, count: number) => Array.from({ length: count }, (_, i) => widths[String(from + i)] ?? DEFAULT_COLUMN_PX).reduce((sum, value) => sum + value, 0);
  let nextRow = 0;
  for (const plot of workspace.plots ?? []) {
    const place = plot.sheet ?? { col: grid.cols + 1, row: nextRow, cols: 7, rows: 18 };
    if (!plot.sheet) nextRow += place.rows + 1;
    const width = Math.round(widthOf(place.col, place.cols)), height = place.rows * ROW_PX;
    const image = await plotImage(plot, workspace, width, height);
    if (!image) continue;
    const id = workbook.addImage({ base64: image, extension: 'png' });
    sheet.addImage(id, { tl: { col: place.col, row: place.row }, ext: { width, height } });
  }

  const source = workbook.addWorksheet('Workspace text');
  source.getColumn(1).width = 110;
  script.replace(/\r\n/g, '\n').split('\n').forEach((line, index) => {
    const cell = source.getCell(index + 1, 1);
    cell.value = line;
    cell.font = { name: 'Consolas', size: 10 };
  });
  const data = await workbook.xlsx.writeBuffer();
  return new Uint8Array(data as ArrayBuffer);
}
