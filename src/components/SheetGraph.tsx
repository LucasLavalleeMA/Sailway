import { useState } from 'preact/hooks';
import type { PlotGraph } from '../core/model';
import type { WorkspaceStore } from '../core/store';
import { PlotFigure } from './GraphPanel';
import { ChartEditor } from './ChartEditor';

/** Measured edges of the sheet grid, in scroll-content pixels. */
export interface SheetGeometry {
  /** Left edge of each column, plus one final entry for the right edge of the last column. */
  colEdges: number[];
  /** Top edge of each row, plus one final entry for the bottom edge of the last row. */
  rowEdges: number[];
}

export type SheetRect = NonNullable<PlotGraph['sheet']>;

const MIN_COLS = 2, MIN_ROWS = 4;

/** Index of the edge nearest to a pixel position. */
function nearest(edges: number[], position: number): number {
  let best = 0;
  for (let i = 1; i < edges.length; i++) if (Math.abs(edges[i] - position) < Math.abs(edges[best] - position)) best = i;
  return best;
}

export function rectPixels(geometry: SheetGeometry, rect: SheetRect) {
  const { colEdges, rowEdges } = geometry;
  const left = colEdges[Math.min(rect.col, colEdges.length - 1)];
  const top = rowEdges[Math.min(rect.row, rowEdges.length - 1)];
  const right = colEdges[Math.min(rect.col + rect.cols, colEdges.length - 1)];
  const bottom = rowEdges[Math.min(rect.row + rect.rows, rowEdges.length - 1)];
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

/**
 * A graph placed on the sheet. It sits on whole cells: moving or resizing it snaps its edges to the
 * grid, and the position is saved as `cell=(col, row)` and `span=(cols, rows)` in the Graph statement.
 */
export function SheetGraph({ store, plot, rect, geometry, onSelect, onSettings, onFail }: {
  store: WorkspaceStore;
  plot: PlotGraph;
  rect: SheetRect;
  geometry: SheetGeometry;
  onSelect?: (id: string) => void;
  onSettings?: (id: string) => void;
  onFail?: (message: string) => void;
}) {
  const [preview, setPreview] = useState<SheetRect | null>(null);
  const [editor, setEditor] = useState<{ focus: number | null } | null>(null);
  const shown = preview ?? rect;
  const pixels = rectPixels(geometry, shown);
  const fail = (error: unknown) => onFail?.(error instanceof Error ? error.message : String(error));
  const commit = (next: SheetRect) => {
    if (next.col === rect.col && next.row === rect.row && next.cols === rect.cols && next.rows === rect.rows) return;
    try { store.updatePlot(plot.id, { sheet: next }); } catch (error) { fail(error); }
  };
  const drag = (event: PointerEvent, resize: boolean) => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    const frame = (event.currentTarget as HTMLElement).closest<HTMLElement>('.sheet-graph');
    const layer = frame?.parentElement;
    if (!frame || !layer) return;
    store.selectPlot(plot.id);
    onSelect?.(plot.id);
    const origin = layer.getBoundingClientRect();
    const start = rectPixels(geometry, rect);
    const grab = { x: event.clientX - origin.left - start.left, y: event.clientY - origin.top - start.top };
    let latest: SheetRect = rect;
    const compute = (pointer: PointerEvent): SheetRect => {
      const x = pointer.clientX - origin.left, y = pointer.clientY - origin.top;
      if (resize) {
        const right = nearest(geometry.colEdges, x), bottom = nearest(geometry.rowEdges, y);
        return { ...rect, cols: Math.max(MIN_COLS, right - rect.col), rows: Math.max(MIN_ROWS, bottom - rect.row) };
      }
      const col = nearest(geometry.colEdges, x - grab.x), row = nearest(geometry.rowEdges, y - grab.y);
      return { ...rect, col: Math.min(col, geometry.colEdges.length - 2), row: Math.min(row, geometry.rowEdges.length - 2) };
    };
    const move = (pointer: PointerEvent) => { latest = compute(pointer); setPreview(latest); };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
    };
    const up = () => { stop(); setPreview(null); commit(latest); };
    const cancel = () => { stop(); setPreview(null); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  };
  return (
    <section data-plot={plot.id} class={`sail-graph-view sheet-graph ${preview ? 'sheet-graph-moving' : ''}`} style={{ left: pixels.left, top: pixels.top, width: pixels.width, height: pixels.height }} onPointerDown={(event) => event.stopPropagation()}>
      <header onPointerDown={(event) => drag(event, false)}>
        <button type="button" onClick={() => { store.selectPlot(plot.id); onSelect?.(plot.id); }}>{plot.title}</button><span>Drag to move</span>
        <button type="button" class="sail-graph-action" title="Edit series and type" aria-label="Edit chart" aria-pressed={!!editor} onPointerDown={(event) => event.stopPropagation()} onClick={() => setEditor(editor ? null : { focus: null })}>✎</button>
        <button type="button" class="sail-graph-action" title="Graph settings" aria-label="Graph settings" onPointerDown={(event) => event.stopPropagation()} onClick={() => { store.selectPlot(plot.id); onSettings?.(plot.id); }}>⚙</button>
        <button type="button" class="sail-graph-action" title="Delete graph" aria-label="Delete graph" onPointerDown={(event) => event.stopPropagation()} onClick={() => { try { store.removePlot(plot.id); } catch (error) { fail(error); } }}>×</button>
      </header>
      <PlotFigure store={store} plot={plot} editable onPick={(focus) => setEditor({ focus })} />
      {editor && <ChartEditor store={store} plot={plot} focus={editor.focus} onClose={() => setEditor(null)} onSettings={onSettings && (() => { store.selectPlot(plot.id); onSettings(plot.id); })} />}
      <button class="sail-graph-resize" type="button" aria-label="Resize graph to whole cells" onPointerDown={(event) => drag(event, true)}>◢</button>
    </section>
  );
}
