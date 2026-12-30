import { isUnit } from 'mathjs';
import type { PlotGraph, Workspace } from './model';
import { valueRows } from './grid';
import { isBlank } from './blanks';
import { sheetColumns, type SheetColumn } from './sheet';

export const SERIES_COLORS = ['#0073d4', '#d9534f', '#2e9e5b', '#8e5fd0', '#e08a00', '#008b8b', '#b0447c', '#6b7a8f'];

/** What a chart calls a variable: its display name, with its unit when it has one. */
export function variableLabel(workspace: Workspace, symbol: string): string {
  const node = workspace.nodes.find((item) => item.source === 'calculator' && item.outputs.some((output) => output.name === symbol));
  if (!node) return symbol;
  const value = node.outputs[0]?.value;
  const first = value === undefined ? undefined : valueRows(value).flat().find((item) => !isBlank(item));
  const unit = node.format?.Unit ?? (isUnit(first) ? first.formatUnits() : undefined);
  return unit && !/[([]/.test(node.title) ? `${node.title} (${unit})` : node.title;
}

export type ChartKind = 'auto' | 'scatter' | 'line' | 'bar' | 'histogram' | 'box' | 'heatmap';

export type NewChart = Pick<PlotGraph, 'title' | 'xSymbol' | 'ySymbol' | 'series'> & {
  sheet: NonNullable<PlotGraph['sheet']>;
  settings: Partial<PlotGraph['settings']>;
};

/**
 * A chart of the selected sheet columns, as a spreadsheet would draw it: the leftmost column is the x
 * axis and every other one a series. A single column is drawn against its row numbers.
 */
export function chartFromColumns(workspace: Workspace, selected: SheetColumn[], kind: ChartKind = 'auto'): NewChart {
  const variables = [...new Map([...selected].sort((a, b) => a.gridCol - b.gridCol || a.gridRow - b.gridRow).map((column) => [column.nodeId, column])).values()]
    .filter((column) => !column.cell.error && column.values.length > 0);
  if (!variables.length) throw new Error('Select one or more columns with values to chart');
  const sampleOnly = kind === 'histogram' || kind === 'box' || kind === 'heatmap';
  const matrixAlone = variables.length === 1 && variables[0].shape === 'matrix';
  const x = variables.length > 1 && !sampleOnly ? variables[0] : undefined;
  const ys = x ? variables.slice(1) : variables;
  const words = (column: SheetColumn) => column.values.some((value) => typeof value === 'string' && value !== '');
  const type = kind !== 'auto' ? kind : matrixAlone ? 'heatmap' : x && words(x) ? 'bar' : x ? 'scatter' : 'line';
  const label = (column: SheetColumn) => column.label;
  const yNames = ys.map(label).join(', ');
  const all = sheetColumns(workspace);
  const right = Math.max(0, ...all.map((column) => column.gridCol + 1));
  // New charts stack under the ones already beside the data.
  const below = (workspace.plots ?? []).flatMap((plot) => (plot.sheet && plot.sheet.col + plot.sheet.cols > right ? [plot.sheet.row + plot.sheet.rows + 1] : []));
  return {
    title: x ? `${yNames} vs ${label(x)}` : yNames,
    xSymbol: x?.name ?? '',
    ySymbol: ys[0].name,
    series: type === 'heatmap' ? [] : ys.slice(1).map((column, i) => ({ ySymbol: column.name, label: '', color: SERIES_COLORS[(i + 1) % SERIES_COLORS.length] })),
    sheet: { col: right + 1, row: Math.max(0, ...below), cols: 6, rows: 18 },
    settings: { type, showTitle: true, showLegend: type !== 'heatmap' && ys.length > 1 },
  };
}
