import { appendCalculatorExpression, replaceCalculatorFormula, writeVariableProperty } from './calculator';
import type { Workspace } from './model';
import { parseEntry, sanitizeName } from './sheet';

/** A column of a data file: its header text (or `Column N`), and the parsed cells. */
export interface TableColumn {
  /** What `x.SourceColumn` holds: the header text, or the 1-based position when the file has no header. */
  key: string;
  header?: string;
  items: Array<number | string>;
}

export interface Table { hasHeader: boolean; columns: TableColumn[] }

/** Splits parsed rows into columns, treating the first row as headers when it holds any non-numeric text. */
export function tableFromRows(rows: string[][]): Table {
  if (!rows.length) return { hasHeader: false, columns: [] };
  const width = Math.max(...rows.map((row) => row.length));
  const header = rows[0];
  const hasHeader = header.some((cell) => cell.trim() !== '' && !Number.isFinite(Number(cell)));
  const body = hasHeader ? rows.slice(1) : rows;
  const columns: TableColumn[] = [];
  for (let c = 0; c < width; c++) {
    const text = (header[c] ?? '').trim();
    columns.push({ key: hasHeader && text ? text : String(c + 1), header: hasHeader && text ? text : undefined, items: body.map((row) => parseEntry(row[c] ?? '')) });
  }
  return { hasHeader, columns };
}

/** The column a link points at: matched by header (ignoring case), else by 1-based position. */
export function findColumn(table: Table, key: string): TableColumn | undefined {
  const wanted = key.trim().toLowerCase();
  return table.columns.find((column) => column.header?.toLowerCase() === wanted)
    ?? (/^\d+$/.test(wanted) ? table.columns[Number(wanted) - 1] : undefined);
}

/** The literal text a linked variable holds: a number for one value, an array otherwise. */
export const linkedLiteral = (items: Array<number | string>): string => JSON.stringify(items.length === 1 ? items[0] : items);

/** "Temp (C)" becomes the name "Temp" and the unit "C". */
export function splitHeader(header: string | undefined): { name: string; unit?: string } {
  const match = header ? /^(.*?)\s*\(([^()]{1,24})\)\s*$/.exec(header.trim()) : null;
  return match && match[1] ? { name: match[1], unit: match[2].trim() } : { name: header ?? '' };
}

export interface LinkedVariable { symbol: string; nodeId: string; source: string; column: string; sheet?: string }

/** Every variable whose text carries `x.Source = "file"` and `x.SourceColumn = "..."`. */
export function linkedVariables(workspace: Workspace): LinkedVariable[] {
  const found: LinkedVariable[] = [];
  for (const node of workspace.nodes) {
    if (node.source !== 'calculator' || node.parameters !== undefined) continue;
    const { Source, SourceColumn, SourceSheet } = node.format ?? {};
    const symbol = node.outputs.find((cell) => cell.id === 'result')?.name;
    if (symbol && Source && SourceColumn) found.push({ symbol, nodeId: node.id, source: Source, column: SourceColumn, sheet: SourceSheet });
  }
  return found;
}

export interface LinkRequest { source: string; sheet?: string; rows: string[][]; columns?: string[] }

/** Appends one linked variable per column (or per requested column) of a data file, skipping columns already linked. */
export function linkColumns(text: string, workspace: Workspace, request: LinkRequest): { text: string; added: string[] } {
  const table = tableFromRows(request.rows);
  const taken = new Set(workspace.nodes.flatMap((node) => [node.title, ...node.outputs.map((cell) => cell.name)]));
  const existing = linkedVariables(workspace).filter((link) => link.source === request.source && (link.sheet ?? '') === (request.sheet ?? ''));
  const added: string[] = [];
  let out = text;
  for (const column of table.columns) {
    if (request.columns && !request.columns.includes(column.key)) continue;
    if (existing.some((link) => link.column.toLowerCase() === column.key.toLowerCase())) continue;
    const { name: base, unit } = splitHeader(column.header);
    const name = sanitizeName(base, taken, 'col');
    out = appendCalculatorExpression(out, `${name} = ${linkedLiteral(column.items)}`);
    out = writeVariableProperty(out, name, 'Source', JSON.stringify(request.source));
    out = writeVariableProperty(out, name, 'SourceColumn', JSON.stringify(column.key));
    if (request.sheet) out = writeVariableProperty(out, name, 'SourceSheet', JSON.stringify(request.sheet));
    if (unit) out = writeVariableProperty(out, name, 'Unit', JSON.stringify(unit));
    added.push(name);
  }
  return { text: out, added };
}

export interface RefreshReport { text: string; updated: string[]; unchanged: string[]; problems: string[] }

/** Rewrites each linked variable from its file's rows. `tables` is keyed by `source` or `source#sheet`. */
export function refreshLinks(text: string, links: LinkedVariable[], tables: Map<string, Table>, currentFormula: (symbol: string) => string | undefined): RefreshReport {
  const report: RefreshReport = { text, updated: [], unchanged: [], problems: [] };
  for (const link of links) {
    const table = tables.get(link.sheet ? `${link.source}#${link.sheet}` : link.source);
    if (!table) { report.problems.push(`${link.symbol}: "${link.source}" is not available`); continue; }
    const column = findColumn(table, link.column);
    if (!column) { report.problems.push(`${link.symbol}: "${link.source}" has no column "${link.column}"`); continue; }
    const literal = linkedLiteral(column.items);
    if (currentFormula(link.symbol)?.replace(/\s+/g, '') === literal.replace(/\s+/g, '')) { report.unchanged.push(link.symbol); continue; }
    report.text = replaceCalculatorFormula(report.text, link.symbol, literal);
    report.updated.push(link.symbol);
  }
  return report;
}
