import { useEffect, useRef, useState } from 'preact/hooks';
import type { PlotGraph, PlotSeries } from '../core/model';
import { DEFAULT_PLOT_SETTINGS, isMatrixPlot, makePlotFigure, PLOT_NUMBERS, PLOT_OPTIONS, type PlotSettings } from '../core/plots';
import type { WorkspaceStore } from '../core/store';
import { ChartEditor } from './ChartEditor';
import './GraphPanel.css';

type Props = { store: WorkspaceStore; onClose: () => void };
const optionalNumbers = ['xMin', 'xMax', 'yMin', 'yMax', 'zMin', 'zMax', 'colorMin', 'colorMax', 'histogramBinWidth'];
const fields: Array<[string, Array<keyof PlotSettings>]> = [
  ['Chart', ['type', 'showTitle', 'showLegend']],
  ['Axes', ['xLabel', 'yLabel', 'zLabel', 'xScale', 'yScale', 'zScale', 'xReverse', 'yReverse', 'zReverse',
    'xMin', 'xMax', 'yMin', 'yMax', 'zMin', 'zMax', 'showGrid', 'gridColor', 'tickFontSize', 'xTickAngle', 'yTickAngle']],
  ['Series appearance', ['lineColor', 'lineWidth', 'lineDash', 'lineShape', 'showMarkers', 'markerSymbol', 'markerSize', 'markerLineColor', 'markerLineWidth']],
  ['Histogram', ['histogramBins', 'histogramBinWidth', 'histogramNorm']],
  ['Bars', ['barOrientation', 'barMode', 'barGap']],
  ['Color scale', ['colorScale', 'showColorScale', 'colorMin', 'colorMax']],
  ['Figure', ['opacity', 'fontSize', 'background', 'transparentBackground']],
];
const label = (key: string) => key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
const fieldLabels: Partial<Record<keyof PlotSettings, string>> = {
  type: 'Chart type', lineColor: 'Primary color', lineDash: 'Line style', lineShape: 'Interpolation',
  markerSymbol: 'Marker shape', markerLineColor: 'Marker outline color', markerLineWidth: 'Marker outline width',
  histogramBins: 'Bin count (0 = automatic)', histogramBinWidth: 'Bin width (overrides count)',
  histogramNorm: 'Normalization', barOrientation: 'Orientation', barMode: 'Arrangement',
  colorScale: 'Palette', fontSize: 'Plot font size',
};
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

type Plotted = HTMLElement & { on(name: string, handler: (event: never) => void): void; removeAllListeners?(name: string): void };

/** Writes what was typed into a chart's title, axis titles or legend back to its Graph line. */
function bindEdits(element: Plotted, store: WorkspaceStore, id: string, onPick: (series: number) => void) {
  const current = () => store.workspace.peek().plots?.find((item) => item.id === id);
  const change = (patch: (plot: PlotGraph) => Parameters<WorkspaceStore['updatePlot']>[1]) => {
    // Plotly is still handling the edit; redraw from the new text once it has finished.
    queueMicrotask(() => { const plot = current(); if (plot) try { store.updatePlot(id, patch(plot)); } catch { /* the text has an error; the chart keeps its old title */ } });
  };
  for (const name of ['plotly_relayout', 'plotly_restyle', 'plotly_click']) element.removeAllListeners?.(name);
  element.on('plotly_relayout', (event: Record<string, unknown>) => {
    const title = event['title.text'] as string | undefined, x = event['xaxis.title.text'] as string | undefined, y = event['yaxis.title.text'] as string | undefined;
    if (title !== undefined) change((plot) => title.trim() ? { title: title.trim() } : { settings: { ...plot.settings, showTitle: false } });
    if (x !== undefined) change((plot) => ({ settings: { ...plot.settings, xLabel: x.trim() } }));
    if (y !== undefined) change((plot) => ({ settings: { ...plot.settings, yLabel: y.trim() } }));
  });
  element.on('plotly_restyle', (event: [Record<string, unknown>, number[]]) => {
    // Plotly reports the new name as a string, or as one per trace.
    const given = event[0].name as string | string[] | undefined, name = Array.isArray(given) ? given[0] : given, index = event[1][0];
    if (name === undefined) return;
    change((plot) => index === 0 ? { settings: { ...plot.settings, yName: name.trim() } } : { series: plot.series.map((series, i) => (i === index - 1 ? { ...series, label: name.trim() } : series)) });
  });
  element.on('plotly_click', (event: { points: Array<{ curveNumber: number; data: { meta?: number } }> }) => {
    const point = event.points[0];
    if (point) onPick(point.data.meta ?? point.curveNumber);
  });
}

export function PlotFigure({ store, plot, editable = false, onPick }: { store: WorkspaceStore; plot: PlotGraph; editable?: boolean; onPick?: (series: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const plotlyRef = useRef<typeof import('plotly.js-dist-min').default>();
  const [error, setError] = useState('');
  const workspace = store.workspace.value;
  useEffect(() => {
    const element = ref.current;
    return () => { if (element && plotlyRef.current) plotlyRef.current.purge(element); };
  }, []);
  useEffect(() => {
    let active = true;
    const element = ref.current;
    if (!element) return;
    let observer: ResizeObserver | undefined;
    let plotting: typeof import('plotly.js-dist-min').default | undefined;
    try {
      const figure = makePlotFigure(plot, workspace, document.documentElement.classList.contains('dark'));
      setError('');
      void import('plotly.js-dist-min').then(({ default: Plotly }) => {
        if (!active) return;
        plotting = Plotly;
        plotlyRef.current = Plotly;
        const edits = editable ? { titleText: plot.settings.showTitle, axisTitleText: true, legendText: true } : {};
        // The toolbar runs down the side so that it does not cover the title when that is clicked.
        return Plotly.react(element, figure.data, { ...figure.layout, modebar: { orientation: 'v', bgcolor: 'transparent' } }, { responsive: true, displaylogo: false, edits, modeBarButtonsToRemove: ['sendDataToCloud', 'sendChartToCloud'] } as never);
      }).then(() => {
        if (!active || !plotting) return;
        if (editable) bindEdits(element as unknown as Plotted, store, plot.id, (series) => pick.current?.(series));
        if (typeof ResizeObserver === 'undefined') return;
        observer = new ResizeObserver(() => { if (element.clientWidth && element.clientHeight) plotting?.Plots.resize(element); });
        observer.observe(element);
      }).catch((err: unknown) => { if (active) setError(message(err)); });
    } catch (err) {
      setError(message(err));
      if (plotlyRef.current) plotlyRef.current.purge(element);
    }
    return () => { active = false; observer?.disconnect(); };
  }, [workspace, plot]);
  return <div class="sail-plot-figure">{error && <div class="sail-plot-error" role="alert">{error}</div>}<div ref={ref} class="sail-plot-render" /></div>;
}

/** Place inside the same transformed canvas layer as nodes. Geometry is in workspace coordinates. */
export function GraphView({ store, plotId, scale = 1, onSelect, onSettings }: { store: WorkspaceStore; plotId: string; scale?: number; onSelect?: (id: string) => void; onSettings?: (id: string) => void }) {
  const plot = store.workspace.value.plots?.find((item) => item.id === plotId);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState<{ focus: number | null } | null>(null);
  if (!plot) return null;
  const drag = (event: PointerEvent, resize: boolean) => {
    if (event.button !== 0 || !Number.isFinite(scale) || scale <= 0) return;
    event.preventDefault(); event.stopPropagation();
    const element = (event.currentTarget as HTMLElement).closest<HTMLElement>('.sail-graph-view');
    if (!element) return;
    const startX = event.clientX, startY = event.clientY, position = { ...plot.position }, size = { ...plot.size };
    const move = (pointer: PointerEvent) => {
      const dx = (pointer.clientX - startX) / scale, dy = (pointer.clientY - startY) / scale;
      if (resize) {
        element.style.width = `${Math.max(100, size.width + dx)}px`;
        element.style.height = `${Math.max(100, size.height + dy)}px`;
      } else {
        element.style.left = `${position.x + dx}px`;
        element.style.top = `${position.y + dy}px`;
      }
    };
    const reset = () => {
      element.style.left = `${position.x}px`; element.style.top = `${position.y}px`;
      element.style.width = `${size.width}px`; element.style.height = `${size.height}px`;
    };
    const removeListeners = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', cancel);
    };
    const end = (up: PointerEvent) => {
      removeListeners();
      const dx = (up.clientX - startX) / scale, dy = (up.clientY - startY) / scale;
      try {
        if (resize) store.updatePlot(plot.id, { size: { width: Math.max(100, size.width + dx), height: Math.max(100, size.height + dy) } });
        else store.updatePlot(plot.id, { position: { x: position.x + dx, y: position.y + dy } });
        setError('');
      } catch (err) { reset(); setError(message(err)); }
    };
    const cancel = () => { removeListeners(); reset(); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end); window.addEventListener('pointercancel', cancel);
    store.selectPlot(plot.id);
    onSelect?.(plot.id);
  };
  return <section class="sail-graph-view" style={{ left: plot.position.x, top: plot.position.y, width: plot.size.width, height: plot.size.height }} onPointerDown={(event) => event.stopPropagation()} onWheel={(event) => { if (editor) event.stopPropagation(); }}>
    <header onPointerDown={(event) => drag(event, false)}><button type="button" onClick={() => { store.selectPlot(plot.id); onSelect?.(plot.id); }}>{plot.title}</button><span>Drag to move</span>
      <button type="button" class="sail-graph-action" title="Edit series and type" aria-label="Edit chart" aria-pressed={!!editor} onPointerDown={(event) => event.stopPropagation()} onClick={() => setEditor(editor ? null : { focus: null })}>✎</button>
      <button type="button" class="sail-graph-action" title="Graph settings" aria-label="Graph settings" onPointerDown={(event) => event.stopPropagation()} onClick={() => { store.selectPlot(plot.id); onSettings?.(plot.id); }}>⚙</button>
      <button type="button" class="sail-graph-action" title="Delete graph" aria-label="Delete graph" onPointerDown={(event) => event.stopPropagation()} onClick={() => { try { store.removePlot(plot.id); } catch (err) { setError(message(err)); } }}>×</button></header>
    {error && <div class="sail-plot-error" role="alert">{error}</div>}
    <PlotFigure store={store} plot={plot} editable onPick={(focus) => setEditor({ focus })} />
    {editor && <ChartEditor store={store} plot={plot} focus={editor.focus} onClose={() => setEditor(null)} onSettings={onSettings && (() => { store.selectPlot(plot.id); onSettings(plot.id); })} />}
    <button class="sail-graph-resize" type="button" aria-label="Resize graph" onPointerDown={(event) => drag(event, true)}>◢</button>
  </section>;
}

function TextField({ name, value, onCommit, type = 'text', min, max, step }: { name: string; value: string | number | undefined; onCommit: (value: string) => void; type?: string; min?: number; max?: number; step?: string }) {
  const [draft, setDraft] = useState(String(value ?? ''));
  useEffect(() => setDraft(String(value ?? '')), [value]);
  return <label>{name}<input aria-label={name} type={type} value={draft} min={min} max={max} step={step} onInput={(event) => setDraft(event.currentTarget.value)}
    onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
    onBlur={() => onCommit(draft)} /></label>;
}

export function GraphPanel({ store, onClose }: Props) {
  const workspace = store.workspace.value, plots = workspace.plots ?? [];
  const [error, setError] = useState('');
  const plot = plots.find((item) => item.id === store.selectedPlotId.value) ?? plots[0];
  const symbols = workspace.nodes.filter((node) => node.source === 'calculator' && node.parameters === undefined).map((node) => node.outputs[0]?.name).filter(Boolean);
  const run = (action: () => void) => { try { action(); setError(''); } catch (err) { setError(message(err)); } };
  const update = (patch: Partial<PlotGraph>) => { if (plot) run(() => store.updatePlot(plot.id, patch)); };
  const setting = (key: keyof PlotSettings, value: string | number | boolean | undefined) => {
    if (!plot) return;
    update({ settings: { ...plot.settings, [key]: value } });
  };
  const replaceSeries = (index: number, patch: Partial<PlotSeries>) => {
    if (plot) update({ series: plot.series.map((s, i) => i === index ? { ...s, ...patch } : s) });
  };
  const visible = (key: keyof PlotSettings) => {
    if (!plot) return false;
    const type = plot.settings.type, matrix = isMatrixPlot(type);
    if (key === 'showLegend') return !matrix;
    if (['zLabel', 'zScale', 'zReverse', 'zMin', 'zMax'].includes(key)) return type === 'surface';
    if (['lineColor', 'lineWidth', 'lineDash', 'lineShape', 'showMarkers', 'markerSymbol', 'markerSize', 'markerLineColor', 'markerLineWidth'].includes(key) && matrix) return false;
    if (['lineWidth'].includes(key)) return ['line', 'area', 'box'].includes(type);
    if (['lineDash', 'lineShape', 'showMarkers'].includes(key)) return ['line', 'area'].includes(type);
    if (['markerSymbol', 'markerSize', 'markerLineColor', 'markerLineWidth'].includes(key)) return type === 'scatter' || (['line', 'area'].includes(type) && plot.settings.showMarkers);
    if (key.startsWith('histogram')) return type === 'histogram';
    if (['barOrientation', 'barMode', 'barGap'].includes(key)) return type === 'bar';
    if (['colorScale', 'showColorScale', 'colorMin', 'colorMax'].includes(key)) return matrix;
    if (key === 'gridColor') return plot.settings.showGrid;
    return true;
  };
  return <aside class="sail-graph-panel" aria-label="Graph settings" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
    <header><strong>Graphs</strong><button type="button" aria-label="Close graph settings" onClick={onClose}>×</button></header>
    <div class="sail-graph-fields">
      {error && <div class="sail-plot-error" role="alert">{error}</div>}
      <div class="sail-graph-row"><label>Graph<select value={plot?.id ?? ''} onChange={(event) => store.selectPlot(event.currentTarget.value || null)}><option value="">None</option>{plots.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}</select></label>
        <button type="button" onClick={() => run(() => { store.createPlot(); })}>New graph</button>
        {plot && <button type="button" onClick={() => run(() => store.removePlot(plot.id))}>Delete</button>}</div>
      {plot && <>
        <div class="sail-graph-preview"><PlotFigure store={store} plot={plot} /></div>
        <fieldset><legend>Data and placement</legend>
          <TextField name="Title" value={plot.title} onCommit={(title) => update({ title })} />
          {!isMatrixPlot(plot.settings.type) && !['histogram', 'box'].includes(plot.settings.type) && <label>X variable<select value={plot.xSymbol} onChange={(event) => update({ xSymbol: event.currentTarget.value })}><option value="">Index</option>{symbols.map((symbol) => <option key={symbol} value={symbol}>{symbol}</option>)}</select></label>}
          <label>{isMatrixPlot(plot.settings.type) ? 'Matrix variable' : ['histogram', 'box'].includes(plot.settings.type) ? 'Sample variable' : 'Y variable'}<select value={plot.ySymbol} onChange={(event) => update({ ySymbol: event.currentTarget.value })}>{symbols.map((symbol) => <option key={symbol} value={symbol}>{symbol}</option>)}</select></label>
          {(['x', 'y', 'width', 'height'] as const).map((key) => <TextField key={key} name={label(key)} type="number" step="any" value={key === 'x' || key === 'y' ? plot.position[key] : plot.size[key]} onCommit={(raw) => {
            if (!raw.trim() || !Number.isFinite(Number(raw))) { setError('Enter a finite number'); return; }
            const value = Number(raw);
            if (key === 'x' || key === 'y') update({ position: { ...plot.position, [key]: value } });
            else update({ size: { ...plot.size, [key]: value } });
          }} />)}
          {!isMatrixPlot(plot.settings.type) && plot.series.map((series, index) => <fieldset key={index}><legend>Series {index + 2}</legend>
            <label>Variable<select value={series.ySymbol} onChange={(event) => replaceSeries(index, { ySymbol: event.currentTarget.value })}>{symbols.map((symbol) => <option key={symbol} value={symbol}>{symbol}</option>)}</select></label>
            <TextField name={`Series ${index + 2} label`} value={series.label} onCommit={(value) => replaceSeries(index, { label: value })} />
            <label>Color<input type="color" aria-label={`Series ${index + 2} color`} value={series.color} onInput={(event) => replaceSeries(index, { color: event.currentTarget.value })} /></label>
            <button type="button" onClick={() => update({ series: plot.series.filter((_, i) => i !== index) })}>Remove series</button>
          </fieldset>)}
          {!isMatrixPlot(plot.settings.type) && <button type="button" onClick={() => update({ series: [...plot.series, { ySymbol: symbols.find((symbol) => symbol !== plot.ySymbol && !plot.series.some((s) => s.ySymbol === symbol)) ?? plot.ySymbol, label: '', color: '#49838a' }] })}>Add series</button>}
        </fieldset>
        {fields.map(([title, keys]) => keys.some(visible) && <fieldset key={title}><legend>{title}</legend>{keys.filter(visible).map((key) => {
          const value = plot.settings[key];
          const name = fieldLabels[key] ?? label(key);
          if (PLOT_OPTIONS[key]) return <label key={key}>{name}<select aria-label={name} value={String(value ?? '')} onChange={(event) => setting(key, event.currentTarget.value)}>{PLOT_OPTIONS[key].map((option) => <option key={option} value={option}>{option || 'Automatic / count'}</option>)}</select></label>;
          if (typeof value === 'boolean') return <label key={key} class="sail-graph-check"><input type="checkbox" checked={value} onChange={(event) => setting(key, event.currentTarget.checked)} />{name}</label>;
          if (['lineColor', 'markerLineColor', 'gridColor', 'background'].includes(key)) {
            const setColor = (color: string) => {
              if (key === 'background') update({ settings: { ...plot.settings, background: color, transparentBackground: false } });
              else setting(key, color);
            };
            return <div key={key}><label>{name}<input type="color" aria-label={name} value={String(value || (key === 'gridColor' ? '#888888' : '#ffffff'))} onInput={(event) => setColor(event.currentTarget.value)} /></label>
              {(key === 'gridColor' || key === 'background') && <button type="button" onClick={() => setColor('')}>{key === 'gridColor' ? 'Use automatic grid color' : 'Use theme background'}</button>}</div>;
          }
          if (PLOT_NUMBERS[key]) {
            const [min, max, integer] = PLOT_NUMBERS[key];
            return <TextField key={key} name={name} type="number" min={min} max={max} step={integer ? '1' : 'any'} value={value as number | undefined} onCommit={(raw) => {
              if (!raw.trim() && optionalNumbers.includes(key)) { setting(key, undefined); return; }
              const number = Number(raw);
              if (!raw.trim() || !Number.isFinite(number) || number < min || number > max || integer && !Number.isInteger(number)) { setError(`Invalid ${name}`); return; }
              setting(key, number);
            }} />;
          }
          return <TextField key={key} name={name} value={String(value ?? '')} onCommit={(raw) => setting(key, raw)} />;
        })}</fieldset>)}
      </>}
      {!plot && <p>Define a variable, then create a graph.</p>}
      {store.parseError.value && <p>Fix the script before editing graphs.</p>}
    </div>
  </aside>;
}

export { DEFAULT_PLOT_SETTINGS };
