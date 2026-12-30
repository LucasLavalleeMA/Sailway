import { useState } from 'preact/hooks';
import type { PlotGraph, PlotSeries } from '../core/model';
import { appendCalculatorExpression } from '../core/calculator';
import { FIT_TYPES, fitDefinitions, type FitType } from '../core/fits';
import { SERIES_COLORS, variableLabel } from '../core/charts';
import { isMatrixPlot, PLOT_OPTIONS, type PlotSettings } from '../core/plots';
import type { WorkspaceStore } from '../core/store';

/** One series as the editor sees it: the first lives on the graph itself, the rest in `series`. */
interface Line { symbol: string; name: string; color: string; fit?: string; errorY?: string; errorX?: string }

/**
 * The quick editor over a chart: type, x values and each series. Everything it changes is written to
 * the Graph line in the text.
 */
export function ChartEditor({ store, plot, focus, onClose, onSettings }: {
  store: WorkspaceStore;
  plot: PlotGraph;
  /** The series that was clicked, or null. */
  focus: number | null;
  onClose: () => void;
  onSettings?: () => void;
}) {
  const [error, setError] = useState('');
  const workspace = store.workspace.value;
  const matrix = isMatrixPlot(plot.settings.type);
  const sample = matrix || plot.settings.type === 'histogram' || plot.settings.type === 'box';
  const points = !sample && plot.settings.type !== 'bar';
  const symbols = workspace.nodes.filter((node) => node.source === 'calculator' && node.parameters === undefined).map((node) => node.outputs[0]?.name).filter(Boolean) as string[];
  const lines: Line[] = [{ symbol: plot.ySymbol, name: plot.settings.yName, color: plot.settings.lineColor, fit: plot.fit, errorY: plot.errorY, errorX: plot.errorX },
    ...(matrix ? [] : plot.series.map((series) => ({ symbol: series.ySymbol, name: series.label, color: series.color, fit: series.fit, errorY: series.errorY, errorX: series.errorX })))];
  const update = (patch: Parameters<WorkspaceStore['updatePlot']>[1]) => {
    try { store.updatePlot(plot.id, patch); setError(''); } catch (problem) { setError(problem instanceof Error ? problem.message : String(problem)); }
  };
  const setting = (patch: Partial<PlotSettings>) => update({ settings: { ...plot.settings, ...patch } });
  const changeLine = (index: number, patch: Partial<Line>) => {
    const next = { ...lines[index], ...patch };
    const extras = { fit: next.fit || undefined, errorY: next.errorY || undefined, errorX: next.errorX || undefined };
    if (index === 0) update({ ySymbol: next.symbol, ...extras, settings: { ...plot.settings, yName: next.name, lineColor: next.color } });
    else update({ series: plot.series.map((series, i): PlotSeries => (i === index - 1 ? { ...series, ...extras, ySymbol: next.symbol, label: next.name, color: next.color } : series)) });
  };
  /** Accepts a variable, a number or a percentage; anything else would break the Graph line. */
  const setErrorBars = (index: number, key: 'errorY' | 'errorX', raw: string) => {
    const source = raw.trim();
    if (source && !symbols.includes(source) && !/^\d+(\.\d+)?%?$/.test(source)) { setError('Error bars take a variable, a number or a percentage such as 5%'); return; }
    changeLine(index, { [key]: source });
  };
  /** Writes the fit into the text so its numbers can be used in other calculations. */
  const addFit = (line: Line) => {
    const taken = new Set(workspace.nodes.flatMap((node) => node.outputs.map((cell) => cell.name)));
    const free = (base: string) => { let name = base; for (let i = 2; taken.has(name); i++) name = `${base}${i}`; return name; };
    let text = store.text.value;
    for (const definition of fitDefinitions(line.fit as FitType, plot.xSymbol, line.symbol, { fit: free(`${line.symbol}_fit`), r2: free(`${line.symbol}_r2`) })) {
      text = appendCalculatorExpression(text, definition);
    }
    if (store.replaceFromText(text)) setError(''); else setError(store.parseError.value ?? 'Could not add the fit');
  };
  const remove = (index: number) => {
    if (index > 0) { update({ series: plot.series.filter((_, i) => i !== index - 1) }); return; }
    const [first, ...rest] = plot.series;
    update({ ySymbol: first.ySymbol, series: rest, fit: first.fit, errorY: first.errorY, errorX: first.errorX, settings: { ...plot.settings, yName: first.label, lineColor: first.color } });
  };
  const add = (symbol: string) => update({ series: [...plot.series, { ySymbol: symbol, label: '', color: SERIES_COLORS[lines.length % SERIES_COLORS.length] }], settings: { ...plot.settings, showLegend: true } });
  const option = (symbol: string) => {
    const label = variableLabel(workspace, symbol);
    return <option key={symbol} value={symbol}>{label === symbol ? symbol : `${label} [${symbol}]`}</option>;
  };

  return (
    <div class="chart-editor" role="dialog" aria-label="Edit chart" onPointerDown={(event) => event.stopPropagation()} onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') onClose(); }}>
      <header><strong>Edit chart</strong><button type="button" aria-label="Close chart editor" onClick={onClose}>×</button></header>
      {error && <div class="sail-plot-error" role="alert">{error}</div>}
      <label>Type<select value={plot.settings.type} onChange={(event) => setting({ type: event.currentTarget.value })}>{PLOT_OPTIONS.type.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
      {!sample && <label>X values<select value={plot.xSymbol} onChange={(event) => update({ xSymbol: event.currentTarget.value })}><option value="">Row number</option>{symbols.map(option)}</select></label>}
      {lines.map((line, index) => (
        <fieldset key={index} class={focus === index ? 'chart-editor-focus' : ''}>
          <legend>{matrix ? 'Data' : `Series ${index + 1}`}</legend>
          <label>Data<select value={line.symbol} onChange={(event) => changeLine(index, { symbol: event.currentTarget.value })}>{symbols.map(option)}</select></label>
          {!matrix && <div class="chart-editor-row">
            <input aria-label="Series name" placeholder={variableLabel(workspace, line.symbol)} defaultValue={line.name} key={`${line.symbol}-${line.name}`} onChange={(event) => changeLine(index, { name: event.currentTarget.value })} />
            <input type="color" aria-label="Series color" value={line.color} onChange={(event) => changeLine(index, { color: event.currentTarget.value })} />
            {lines.length > 1 && <button type="button" title="Remove series" aria-label="Remove series" onClick={() => remove(index)}>×</button>}
          </div>}
          {points && <>
            <label>Trendline<select value={line.fit ?? ''} onChange={(event) => changeLine(index, { fit: event.currentTarget.value })}>
              <option value="">None</option>{FIT_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
            </select></label>
            {line.fit && plot.xSymbol && <button type="button" title="Write the coefficients and R² into the text as variables" onClick={() => addFit(line)}>Add fit to text</button>}
          </>}
          {!sample && (['errorY', 'errorX'] as const).map((key) => (
            <label key={key}>{key === 'errorY' ? 'Y error bars' : 'X error bars'}
              <input list={`errors-${plot.id}`} placeholder="variable, 0.5 or 5%" defaultValue={line[key] ?? ''} key={`${line.symbol}-${line[key] ?? ''}`} onChange={(event) => setErrorBars(index, key, event.currentTarget.value)} />
            </label>
          ))}
        </fieldset>
      ))}
      <datalist id={`errors-${plot.id}`}>{symbols.map((symbol) => <option key={symbol} value={symbol} />)}<option value="5%" /></datalist>
      {!matrix && <label>Add series<select value="" onChange={(event) => { if (event.currentTarget.value) add(event.currentTarget.value); event.currentTarget.value = ''; }}><option value="">Choose a variable…</option>{symbols.map(option)}</select></label>}
      {onSettings && <button type="button" onClick={() => { onClose(); onSettings(); }}>All chart settings…</button>}
    </div>
  );
}
