import { isUnit } from 'mathjs';
import type { PlotGraph, PlotSeries, Workspace } from './model';
import { valueRows } from './grid';
import { isBlank } from './blanks';
import { variableLabel } from './charts';
import { fitData, type FitType } from './fits';

// Plotly settings follow TinClay, with Sailway's blue as the primary color.
export const DEFAULT_PLOT_SETTINGS = {
  type: 'line', xLabel: '', yLabel: '', zLabel: '', showTitle: false, showLegend: false, showGrid: true,
  gridColor: '', tickFontSize: 11, xTickAngle: 0, yTickAngle: 0,
  xScale: 'linear', yScale: 'linear', zScale: 'linear', xReverse: false, yReverse: false, zReverse: false,
  yName: '', lineColor: '#0073d4', lineWidth: 2, lineDash: 'solid', lineShape: 'linear',
  markerSymbol: 'circle', markerSize: 7, markerLineColor: '#0073d4', markerLineWidth: 0, showMarkers: true, opacity: 1,
  histogramBins: 0, histogramNorm: '', barOrientation: 'v', barMode: 'group', barGap: .2,
  colorScale: 'Viridis', showColorScale: true, fontSize: 11, background: '', transparentBackground: false,
} as const;

export type PlotSettings = {
  [K in keyof typeof DEFAULT_PLOT_SETTINGS]: (typeof DEFAULT_PLOT_SETTINGS)[K] extends boolean ? boolean :
    (typeof DEFAULT_PLOT_SETTINGS)[K] extends number ? number : string
} & Partial<Record<'xMin' | 'xMax' | 'yMin' | 'yMax' | 'zMin' | 'zMax' | 'colorMin' | 'colorMax' | 'histogramBinWidth', number>>;

export const PLOT_OPTIONS: Record<string, readonly string[]> = {
  type: ['line', 'scatter', 'bar', 'histogram', 'box', 'area', 'heatmap', 'contour', 'surface'],
  xScale: ['linear', 'log'], yScale: ['linear', 'log'], zScale: ['linear', 'log'],
  lineDash: ['solid', 'dash', 'dot', 'dashdot'], lineShape: ['linear', 'spline', 'hv', 'vh'],
  markerSymbol: ['circle', 'square', 'diamond', 'cross', 'x', 'triangle-up'],
  histogramNorm: ['', 'percent', 'probability', 'density', 'probability density'],
  barOrientation: ['v', 'h'], barMode: ['group', 'stack', 'overlay'],
  colorScale: ['Viridis', 'Cividis', 'Jet', 'Hot', 'Blues', 'RdBu'],
};
export const PLOT_NUMBERS: Record<string, [number, number, boolean]> = {
  lineWidth: [0, 20, false], markerSize: [1, 50, false], opacity: [0, 1, false],
  markerLineWidth: [0, 10, false], barGap: [0, 1, false], histogramBins: [0, 1000, true],
  histogramBinWidth: [Number.MIN_VALUE, Number.MAX_VALUE, false], fontSize: [8, 36, true],
  tickFontSize: [8, 36, true], xTickAngle: [-90, 90, false], yTickAngle: [-90, 90, false],
  ...Object.fromEntries(['xMin', 'xMax', 'yMin', 'yMax', 'zMin', 'zMax', 'colorMin', 'colorMax']
    .map((key) => [key, [-Number.MAX_VALUE, Number.MAX_VALUE, false] as [number, number, boolean]])),
};

export function validatePlotSetting(key: string, value: unknown): void {
  if (PLOT_OPTIONS[key]) {
    if (typeof value !== 'string' || !PLOT_OPTIONS[key].includes(value)) throw new Error(`Invalid ${key}`);
  } else if (PLOT_NUMBERS[key]) {
    const [min, max, integer] = PLOT_NUMBERS[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || integer && !Number.isInteger(value)) throw new Error(`Invalid ${key}`);
  } else if (key in DEFAULT_PLOT_SETTINGS) {
    const expected = typeof DEFAULT_PLOT_SETTINGS[key as keyof typeof DEFAULT_PLOT_SETTINGS];
    if (typeof value !== expected) throw new Error(`Invalid ${key}`);
    if (['lineColor', 'markerLineColor', 'background', 'gridColor'].includes(key) &&
      !(typeof value === 'string' && (/^#[0-9a-f]{6}$/i.test(value) || (value === '' && ['background', 'gridColor'].includes(key))))) throw new Error(`Invalid ${key}`);
  } else throw new Error(`Unknown Graph option "${key}"`);
}

export function isMatrixPlot(type: string): boolean {
  return ['heatmap', 'contour', 'surface'].includes(type);
}

/** A number that can be drawn; NaN is a gap in the data and is left undrawn. */
const isNumber = (value: unknown): value is number => typeof value === 'number' && (Number.isFinite(value) || Number.isNaN(value));

/** Text for a Plotly label, which reads a few HTML tags. */
const plain = (text: string) => text.replace(/</g, '‹').replace(/>/g, '›');

/** Lines with more points than this draw without markers: thousands of markers merge into a thick band. */
const DENSE_LINE = 1000;

/** Build the same Plotly traces and axis behavior used by TinClay. */
export function makePlotFigure(plot: PlotGraph, workspace: Workspace, dark = false): { data: Record<string, unknown>[]; layout: Record<string, unknown> } {
  const s = plot.settings, matrix = isMatrixPlot(s.type);
  /** The variable's numbers; quantities come in `into` when given, else in the unit of the first one. */
  const get = (symbol: string, into?: string) => {
    const cell = workspace.nodes.find((node) => node.source === 'calculator' && node.outputs.some((output) => output.name === symbol))?.outputs[0];
    if (!cell) throw new Error(symbol ? `Variable "${symbol}" is missing.` : 'Choose a Y variable to plot.');
    if (cell.error) throw new Error(`Variable ${symbol}: ${cell.error}`);
    if (cell.value === undefined) throw new Error(`Add values to ${symbol} before plotting.`);
    const rows = valueRows(cell.value);
    if (!rows.length || rows.some((row) => row.some((value) => value === undefined || value === null))) throw new Error(`Add values to ${symbol} before plotting.`);
    // Quantities are plotted as their numbers, all in the unit of the first one.
    const first = rows[0]?.[0];
    if (!isUnit(first)) return rows;
    const unit = into || first.formatUnits();
    return rows.map((row) => row.map((value) => isUnit(value) ? isBlank(value) ? Number.NaN : value.toNumber(unit) : value));
  };
  const entries: PlotSeries[] = [{ ySymbol: plot.ySymbol, label: s.yName, color: s.lineColor, fit: plot.fit, errorY: plot.errorY, errorX: plot.errorX }, ...(matrix ? [] : plot.series)];
  const unitOf = (symbol: string) => {
    const value = workspace.nodes.find((node) => node.source === 'calculator' && node.outputs.some((output) => output.name === symbol))?.outputs[0]?.value;
    const first = value === undefined ? undefined : valueRows(value)[0]?.[0];
    return isUnit(first) ? first.formatUnits() : undefined;
  };
  /** Plotly error bars from a variable, a constant or a percentage of each value. */
  const errorBars = (source: string | undefined, against: string, length: number) => {
    if (!source) return undefined;
    if (source.endsWith('%')) return { type: 'percent', value: Number(source.slice(0, -1)), visible: true };
    if (Number.isFinite(Number(source))) return { type: 'constant', value: Number(source), visible: true };
    const values = get(source, against ? unitOf(against) : undefined).flat();
    if (values.length === 1) return { type: 'constant', value: values[0], visible: true };
    if (values.length !== length) throw new Error(`Error bars from ${source} need one value per point.`);
    if (!values.every(isNumber)) throw new Error(`Variable ${source} must contain numbers to be used as error bars.`);
    return { type: 'data', array: values, visible: true };
  };
  const fits: Array<Record<string, unknown>> = [], notes: string[] = [];
  const named = (symbol: string) => (symbol ? variableLabel(workspace, symbol) : '');
  const ys = entries.map((entry) => get(entry.ySymbol));
  const flat = ys.map((rows) => rows.flat());
  const categoricalBars = s.type === 'bar' && flat.some((items) => items.some((v) => typeof v === 'string'));
  if (categoricalBars && flat.some((items) => items.some((v) => typeof v !== 'string'))) throw new Error('A categorical bar chart cannot mix string and numeric Y series.');
  const usesX = !matrix && s.type !== 'histogram' && s.type !== 'box' && !categoricalBars;
  const x = usesX && plot.xSymbol ? get(plot.xSymbol).flat() : undefined;
  const categoryX = !!x?.some((v) => typeof v === 'string');
  if (categoryX && (x!.some((v) => typeof v !== 'string') || s.xScale === 'log' || s.xMin !== undefined || s.xMax !== undefined)) throw new Error('Categorical X data cannot use logarithmic scale or numeric axis limits.');
  if (categoryX && s.type === 'bar' && s.barOrientation === 'h') throw new Error('Categorical X data requires vertical bar orientation.');
  if (categoricalBars && (s.barOrientation === 'h' ? s.yScale === 'log' || s.yMin !== undefined || s.yMax !== undefined : s.xScale === 'log' || s.xMin !== undefined || s.xMax !== undefined)) throw new Error('Categorical axes cannot use logarithmic scale or numeric axis limits.');
  const checkScale = (values: unknown[], scale: string, axis: string) => {
    if (scale === 'log' && values.some((v) => typeof v === 'number' && v <= 0)) throw new Error(`${axis} data must be positive for a logarithmic axis.`);
  };
  if (matrix && (s.colorMin !== undefined || s.colorMax !== undefined) && (s.colorMin === undefined || s.colorMax === undefined || s.colorMin >= s.colorMax)) throw new Error('Color limits require a minimum below the maximum.');
  const data = entries.map((entry, i): Record<string, unknown> => {
    const values = flat[i], name = entry.label || named(entry.ySymbol);
    if (matrix) {
      if (!values.every(isNumber)) throw new Error(`Variable ${entry.ySymbol} must contain numeric data for a matrix chart.`);
      if (s.type === 'surface') checkScale(values, s.zScale, 'Z');
      return { type: s.type, z: ys[i], x: (ys[i][0] ?? []).map((_, j) => j + 1), y: ys[i].map((_, j) => j + 1), colorscale: s.colorScale, showscale: s.showColorScale, opacity: s.opacity, ...(s.colorMin !== undefined ? { zmin: s.colorMin, zmax: s.colorMax } : {}) };
    }
    if (categoricalBars) {
      const counts = new Map<string, number>();
      for (const v of values as string[]) counts.set(v, (counts.get(v) ?? 0) + 1);
      const labels = [...counts.keys()], frequency = [...counts.values()];
      checkScale(frequency, s.barOrientation === 'h' ? s.xScale : s.yScale, 'Count');
      return { type: 'bar', x: s.barOrientation === 'h' ? frequency : labels, y: s.barOrientation === 'h' ? labels : frequency, name, marker: { color: entry.color }, opacity: s.opacity, ...(s.barOrientation === 'h' ? { orientation: 'h' } : {}) };
    }
    if (!values.every(isNumber)) throw new Error(`Variable ${entry.ySymbol} must contain numeric data for this chart.`);
    const marker = { color: entry.color, size: s.markerSize, symbol: s.markerSymbol, line: { color: s.markerLineColor, width: s.markerLineWidth } };
    if (s.type === 'histogram') {
      checkScale(values, s.xScale, 'X');
      return { type: 'histogram', x: values, name, marker: { color: entry.color }, opacity: s.opacity, ...(s.histogramBinWidth ? { xbins: { size: s.histogramBinWidth } } : { nbinsx: s.histogramBins || undefined }), histnorm: s.histogramNorm };
    }
    if (s.type === 'box') {
      checkScale(values, s.yScale, 'Y');
      return { type: 'box', y: values, name, marker: { color: entry.color }, line: { color: entry.color, width: s.lineWidth }, opacity: s.opacity };
    }
    const xv = x ?? values.map((_, j) => j + 1), horizontal = s.type === 'bar' && s.barOrientation === 'h';
    const bars = () => {
      const along = errorBars(entry.errorY, entry.ySymbol, values.length), across = errorBars(entry.errorX, plot.xSymbol, values.length);
      return { ...(along ? { [horizontal ? 'error_x' : 'error_y']: along } : {}), ...(across && !categoryX ? { [horizontal ? 'error_y' : 'error_x']: across } : {}) };
    };
    if (xv.length !== values.length) throw new Error(`X and ${entry.ySymbol} must have the same number of values.`);
    if (!categoryX && !xv.every(isNumber)) throw new Error(`Variable ${plot.xSymbol} must contain numeric data.`);
    if (!categoryX) checkScale(horizontal ? values : xv, s.xScale, 'X');
    checkScale(horizontal ? xv : values, s.yScale, 'Y');
    if (entry.fit && !categoryX && !horizontal) {
      try {
        const fit = fitData(entry.fit as FitType, xv as number[], values as number[]);
        const known = (xv as number[]).filter((v) => Number.isFinite(v));
        const low = Math.min(...known), high = Math.max(...known);
        const at = Array.from({ length: 200 }, (_, j) => (s.xScale === 'log' && low > 0 ? low * (high / low) ** (j / 199) : low + ((high - low) * j) / 199));
        fits.push({ type: 'scatter', mode: 'lines', x: at, y: at.map(fit.predict), name: `${name} fit`, meta: i, showlegend: false, line: { color: entry.color, width: 1.5, dash: 'dash' }, hoverinfo: 'x+y+name' });
        notes.push(`<span style="color:${entry.color}">${entries.length > 1 ? `${plain(name)}: ` : ''}${fit.equation}<br>R² = ${Number(fit.r2.toFixed(4))}</span>`);
      } catch (error) {
        notes.push(`${plain(name)}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (s.type === 'bar') return { type: 'bar', ...bars(), x: horizontal ? values : xv, y: horizontal ? xv : values, name, marker: { color: entry.color }, opacity: s.opacity, ...(horizontal ? { orientation: 'h' } : {}) };
    // WebGL draws large series without stalling the page; SVG keeps area fills and spline shapes for small ones.
    const webgl = values.length > 5000 && s.type !== 'area' && s.lineShape !== 'spline';
    return { type: webgl ? 'scattergl' : 'scatter', ...bars(), x: xv, y: values, name, mode: s.type === 'scatter' ? 'markers' : s.showMarkers && values.length <= DENSE_LINE ? 'lines+markers' : 'lines', marker, line: { color: entry.color, width: s.lineWidth, dash: s.lineDash, shape: s.lineShape }, opacity: s.opacity, ...(s.type === 'area' ? { fill: 'tozeroy' } : {}) };
  });
  const range = (min: number | undefined, max: number | undefined, scale: string, reverse: boolean) => {
    if (min === undefined && max === undefined) return undefined;
    if (min === undefined || max === undefined || min >= max || scale === 'log' && min <= 0) throw new Error('Axis limits require a minimum below the maximum; logarithmic limits must be positive.');
    const bounds = scale === 'log' ? [Math.log10(min), Math.log10(max)] : [min, max];
    return reverse ? bounds.reverse() : bounds;
  };
  const horizontal = s.type === 'bar' && s.barOrientation === 'h';
  // With several series the legend names them, so the value axis is left for the user to title.
  const valueName = plot.series.length && s.showLegend ? '' : named(plot.ySymbol);
  const xLabel = s.xLabel || (categoricalBars ? horizontal ? 'Count' : named(plot.ySymbol) : matrix ? 'Column' : s.type === 'histogram' || horizontal ? named(plot.ySymbol) : named(plot.xSymbol) || 'Index');
  const yLabel = s.yLabel || (categoricalBars ? horizontal ? named(plot.ySymbol) : 'Count' : matrix ? 'Row' : s.type === 'histogram' ? s.histogramNorm || 'Count' : horizontal ? named(plot.xSymbol) || 'Index' : valueName);
  const axis = (title: string, scale: string, min: number | undefined, max: number | undefined, reverse: boolean, angle = 0) => {
    const bounds = scale === 'category' ? undefined : range(min, max, scale, reverse);
    return { title: { text: title }, type: scale, showgrid: s.showGrid, automargin: true, tickfont: { size: s.tickFontSize }, tickangle: angle, ...(s.gridColor ? { gridcolor: s.gridColor } : {}), ...(bounds ? { range: bounds } : { autorange: reverse ? 'reversed' : true }) };
  };
  const xa = axis(xLabel, categoryX || categoricalBars && !horizontal ? 'category' : s.xScale, s.xMin, s.xMax, s.xReverse, s.xTickAngle);
  const ya = axis(yLabel, categoricalBars && horizontal ? 'category' : s.yScale, s.yMin, s.yMax, s.yReverse, s.yTickAngle);
  const background = s.transparentBackground ? 'rgba(0,0,0,0)' : s.background || (dark ? '#2b2b2f' : '#ffffff');
  data.push(...fits);
  return { data, layout: { ...(notes.length ? { annotations: [{ xref: 'paper', yref: 'paper', x: 0.02, y: 0.98, xanchor: 'left', yanchor: 'top', showarrow: false, align: 'left', text: notes.join('<br>'), bgcolor: dark ? 'rgba(43,43,47,0.8)' : 'rgba(255,255,255,0.8)' }],
    // The equations sit at the top left, so the legend moves to the opposite corner of the plot.
    legend: { x: 0.98, y: 0.02, xanchor: 'right', yanchor: 'bottom', bgcolor: dark ? 'rgba(43,43,47,0.8)' : 'rgba(255,255,255,0.8)' } } : {}), autosize: true, margin: { l: 50, r: 12, t: s.showTitle ? 40 : 12, b: 42 }, title: { text: s.showTitle ? plot.title : '' }, paper_bgcolor: background, plot_bgcolor: background, font: { family: 'Segoe UI, sans-serif', size: s.fontSize, color: dark ? '#e5dada' : '#705b5c' }, xaxis: xa, yaxis: ya,
    ...(s.type === 'surface' ? { scene: { xaxis: xa, yaxis: ya, zaxis: axis(s.zLabel || named(plot.ySymbol), s.zScale, s.zMin, s.zMax, s.zReverse) } } : {}),
    showlegend: s.showLegend, barmode: s.barMode, bargap: s.barGap, uirevision: `${plot.id}:${s.type}:${s.xScale}:${s.yScale}:${s.zScale}:${s.xMin}:${s.xMax}:${s.yMin}:${s.yMax}:${s.zMin}:${s.zMax}:${s.xReverse}:${s.yReverse}:${s.zReverse}` } };
}
