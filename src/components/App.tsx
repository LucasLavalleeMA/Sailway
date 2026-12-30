import { useEffect, useRef } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { WorkspaceStore } from '../core';
import { appendCalculatorExpression } from '../core/calculator';
import { cellRowHeight, editLiteralValue, isLiteralCell, setCellRenderLimit, valueRows, valueSize, visibleShape } from '../core/grid';
import { loadPreferences, savePreferences, type Preferences } from '../prefs';
import { readAngleMode, readNumberFormat, writeAngleMode, writeNumberFormat } from '../core/calculator';
import type { NumberDisplay } from '../core/numberFormat';
import type { AngleMode } from '../core/angles';
import type { CellFormat, CellModel, GraphNode, Point, PortRef, VariableFormat, Workspace } from '../core/model';
import { GraphPanel, GraphView } from './GraphPanel';
import { FunctionMenu, Icon, RibbonButton, RibbonColor, RibbonGroup, RibbonSelect, RibbonTabs, type RibbonTab } from './Ribbon';
import { HomeView } from './HomeView';
import { latexToExpression } from '../matrixLatex';
import { saveExport } from '../exportFile';
import { pickDataFile, readLinked, readRows } from '../dataFiles';
import { linkColumns, linkedVariables, refreshLinks, tableFromRows, type Table } from '../core/linkedData';
import { isDesktop, showTemporaryFolder, startupWorkspace } from '../desktop';
import { endSession, listTemporary, newSlot, PROJECT_SLOT, readRecord, recordLabel, removeRecord, writeRecord, type RecordPatch, type WorkspaceRecord } from '../session';
import type { DocumentMeta, OpenDocument, Shell } from './shell';
import { type Template } from '../core/templates';
import { deleteHandle, getHandle, idForHandle, putHandle, readRecentFiles, relativeTime, rememberFile, sortRecent, writeRecentFiles, type RecentFile } from '../recentFiles';
import { CHART_CHOICES, SheetView, sheetSelection, type SheetActions } from './SheetView';
import { chartFromColumns, type ChartKind } from '../core/charts';
import { TABLE_STYLES, cellFormatStyle, cellKey, formatSelection, formatTableSelection, type TableStyle } from '../core/cellFormat';
import { formatNumber, formatStyle, FUNCTION_REFERENCE, isIndependentLiteral, resizeLiteral, sanitizeName, sheetColumns, toCsv } from '../core/sheet';
import { importDefinitions, type ImportColumn, type ImportOptions } from '../core/importData';
import { ImportDialog } from './ImportDialog';
import { clearPlotsOfColumns } from '../core/columnTools';
import { FUNCTION_HELP, mathFunctionHelp } from '../core/spreadsheetFunctions';
import { calculatorToWorkspace, renameSymbolInLines } from '../core/calculator';

const CELL_WIDTH = 62;
const CELL_HEIGHT = 24;
const MIN_NODE_WIDTH = 150;
const PORT_GUTTER = 12;
const FONT_SIZES = ['8', '9', '10', '11', '12', '14', '16', '18', '24', '36'];

type PaneId = 'home' | 'text' | 'nodes' | 'sheet' | 'graph' | 'help' | 'prefs';
// Panes that exist only while open (like the graph editor); they get a close button on the bar.
const TRANSIENT: PaneId[] = ['graph', 'help', 'prefs'];
const PANE_KEY = 'sailway:panes';
// Node layout reads the cell limit, so it is set before the first workspace is laid out.
setCellRenderLimit(loadPreferences().nodeCellLimit);

const PANE_LABELS: Record<PaneId, string> = { home: 'Home', text: 'Text', nodes: 'Nodes', sheet: 'Sheet', graph: 'Graph', help: 'Help', prefs: 'Preferences' };
const PANE_ICONS: Record<PaneId, string> = { home: 'home', text: 'text', nodes: 'nodes', sheet: 'sheet', graph: 'chart', help: 'help', prefs: 'gear' };
interface PaneState { order: PaneId[]; selected: PaneId[]; pinned: PaneId[] }
function loadPanes(): PaneState {
  const startOnHome = loadPreferences().startOnHome;
  const fallback: PaneState = { order: ['home', 'text', 'nodes', 'sheet', 'graph', 'help', 'prefs'], selected: startOnHome ? ['home'] : ['text', 'sheet'], pinned: [] };
  try {
    const raw = JSON.parse(localStorage.getItem(PANE_KEY) ?? 'null') as Partial<PaneState> | null;
    const valid = (list: unknown): PaneId[] => Array.isArray(list) ? list.filter((id): id is PaneId => id in PANE_LABELS) : [];
    if (!raw) return fallback;
    const order = valid(raw.order);
    for (const id of fallback.order) if (!order.includes(id)) order.unshift(id);
    // Home is the page the app opens to unless turned off in Preferences; then it is left out even if it
    // was on screen or pinned when the app was last closed.
    const restorable = (id: PaneId) => !TRANSIENT.includes(id) && (startOnHome || id !== 'home');
    const kept = valid(raw.selected).filter(restorable);
    const selected: PaneId[] = startOnHome ? ['home'] : kept.length ? kept : ['text', 'sheet'];
    return { order, selected, pinned: valid(raw.pinned).filter(restorable) };
  } catch { return fallback; }
}
const initialPanes = loadPanes();
const WEIGHT_KEY = 'sailway:pane-weights';
const DEFAULT_WEIGHTS: Record<string, number> = { home: 1, text: 1, nodes: 1.3, sheet: 1, graph: 0.8, help: 1, prefs: 0.7 };
const PANE_SELECTORS: Record<PaneId, string> = { home: '.home-pane', text: '.text-panel', nodes: '.canvas-stage', sheet: '.sheet-pane', graph: '.graph-pane', help: '.help-pane', prefs: '.prefs-pane' };
const MIN_PANE_WIDTH = 140;
function loadWeights(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(WEIGHT_KEY) ?? 'null') as Record<string, number> | null;
    if (raw && Object.values(raw).every((value) => Number.isFinite(value) && value > 0)) return { ...DEFAULT_WEIGHTS, ...raw };
  } catch { /* use defaults */ }
  return { ...DEFAULT_WEIGHTS };
}

const APP_VERSION = __APP_VERSION__;

declare global {
  interface Window {
    showSaveFilePicker?: (options: {
      suggestedName: string;
      types: Array<{ description: string; accept: Record<string, string[]> }>;
    }) => Promise<FileSystemFileHandle>;
    showOpenFilePicker?: (options: {
      multiple: boolean;
      types: Array<{ description: string; accept: Record<string, string[]> }>;
    }) => Promise<FileSystemFileHandle[]>;
  }
}

function typingGroup(event: Event, prefix: string): string | undefined {
  if (!(event instanceof InputEvent)) return undefined;
  return ['insertText', 'deleteContentBackward', 'deleteContentForward'].includes(event.inputType)
    ? `${prefix}:${event.inputType}` : undefined;
}

interface Viewport {
  x: number;
  y: number;
  scale: number;
}

interface DragState {
  nodeId: string;
  pointerX: number;
  pointerY: number;
  start: Point;
  members: Array<{ nodeId: string; start: Point }>;
  element: HTMLElement;
  elementStart: Point;
  /** World-space offset accumulated while auto-panning at the canvas edge. */
  extra: Point;
  /** Other selected nodes that move with the dragged one. */
  others: Array<{ element: HTMLElement; start: Point }>;
  /** More than one node is moving, so merging by snapping is off. */
  multi: boolean;
}

interface PanState {
  pointerX: number;
  pointerY: number;
  start: Viewport;
  /** Recent pointer positions, for the throw velocity when the drag ends. */
  samples: Array<{ x: number; y: number; t: number }>;
  /** A plain left-button pan in pan mode: a click without a drag clears the selection. */
  clickClears: boolean;
}

/** Throw speed (px per ms) below which a released pan stops instead of gliding. */
const THROW_MIN_SPEED = 0.15;
/** How fast a thrown canvas slows down: the time constant of the exponential decay, in ms. */
const THROW_DECAY_MS = 325;

interface ResizeState {
  nodeId: string;
  cellId: string;
  pointerX: number;
  pointerY: number;
  rows: number;
  cols: number;
  value: unknown;
  axis: 'x' | 'y' | 'xy';
  cellW: number;
  formula?: string;
}

interface WireDraft {
  port: PortRef;
  direction: 'input' | 'output';
  point: Point;
}

interface SnapResult {
  position: Point;
  targetId: string;
}

const initialViewport: Viewport = { x: 90, y: 80, scale: 0.9 };
const inputColors = ['#FF9E86', '#FBC271', '#FBF071', '#FF86B4', '#FFD586'];
const outputColors = ['#86FFE3', '#86D6FF', '#B486FF', '#869EFF', '#A8FF86'];

interface VisualNode {
  id: string;
  members: GraphNode[];
  position: Point;
  width: number;
  height: number;
  inputs: Array<{ node: GraphNode; cell: CellModel }>;
  outputs: Array<{ node: GraphNode; cell: CellModel }>;
  collapsed: boolean;
}

function visualNodes(workspace: Workspace, overrides?: ReadonlyMap<string, Point>): VisualNode[] {
  const seen = new Set<string>();
  const result: VisualNode[] = [];
  for (const node of workspace.nodes) {
    if (seen.has(node.id)) continue;
    const ids = workspace.groups.find((group) => group.id === node.groupId)?.nodeIds ?? [node.id];
    const members = ids.flatMap((id) => {
      const member = workspace.nodes.find((candidate) => candidate.id === id);
      return member ? [member] : [];
    });
    if (!members.length) continue;
    members.forEach((member) => seen.add(member.id));
    const memberIds = new Set(members.map((member) => member.id));
    const positions = members.map((member) => overrides?.get(member.id) ?? member.position);
    const inputs = members.flatMap((member) => member.inputs
      .filter((cell) => !workspace.wires.some((wire) => wire.to.nodeId === member.id && wire.to.cellId === cell.id && memberIds.has(wire.from.nodeId)))
      .map((cell) => ({ node: member, cell })));
    const outputs = members.flatMap((member) => member.outputs.map((cell) => ({ node: member, cell })));
    const collapsed = members.every((member) => member.format?.Collapsed === true);
    const contentWidth = collapsed ? 0 : Math.max(0, ...members.flatMap((member) => member.outputs.map((cell) => { const size = valueSize(cell.value); return Math.max(1, visibleShape(size.rows, size.cols).cols) * CELL_WIDTH + 2; })));
    const owner = workspace.groups.find((item) => item.id === node.groupId);
    const heading = owner?.name ?? owner?.calculatorAlias ?? node.calculatorCommand?.name ?? node.calculatorCommand?.alias ?? node.title;
    // Header chrome (grip, collapse, delete, padding) plus the name, so the title always fits.
    const titleWidth = Math.ceil(heading.length * 7.8) + 112;
    result.push({
      collapsed,
      id: node.groupId ?? node.id,
      members,
      position: { x: Math.min(...positions.map((point) => point.x)), y: Math.min(...positions.map((point) => point.y)) },
      width: Math.max(titleWidth, members.length === 1 ? Math.max(contentWidth + 2 * PORT_GUTTER, MIN_NODE_WIDTH) : members.reduce((sum, member) => sum + member.size.width, 0)),
      height: collapsed ? Math.max(53 + Math.max(inputs.length, outputs.length) * 19 + 10, 122) : Math.max(53 + Math.max(inputs.length, outputs.length) * 19 + 10, ...members.map((member) => member.size.height)),
      inputs,
      outputs,
    });
  }
  return result;
}

function portPoint(nodes: VisualNode[], ref: PortRef, direction: 'input' | 'output'): Point | null {
  const visual = nodes.find((node) => node.members.some((member) => member.id === ref.nodeId));
  if (!visual) return null;
  const ports = direction === 'input' ? visual.inputs : visual.outputs;
  const index = ports.findIndex(({ node, cell }) => node.id === ref.nodeId && cell.id === ref.cellId);
  if (index < 0) return null;
  return {
    x: direction === 'input' ? visual.position.x + PORT_GUTTER / 2 : visual.position.x + visual.width - PORT_GUTTER / 2,
    y: visual.position.y + 60 + index * 19,
  };
}

function portColor(visual: VisualNode, ref: PortRef, direction: 'input' | 'output'): string {
  const ports = direction === 'input' ? visual.inputs : visual.outputs;
  const index = ports.findIndex(({ node, cell }) => node.id === ref.nodeId && cell.id === ref.cellId);
  if (index >= 0) {
    const owner = ports[index].node;
    if (owner.inputs.length === 1 && owner.inputs[0].id === 'arg-self' && owner.parameters === undefined) {
      const independent = (node: GraphNode) => node.inputs.length === 1 && node.inputs[0].id === 'arg-self' && node.parameters === undefined;
      const used = new Set(visual.outputs.flatMap(({ node }, i) => independent(node) ? [] : [outputColors[i % outputColors.length]]));
      for (const [inputIndex, port] of visual.inputs.entries()) {
        if (!independent(port.node)) {
          used.add(inputColors[inputIndex % inputColors.length]);
          continue;
        }
        const color = inputColors.find((candidate) => !used.has(candidate))
          ?? outputColors.find((candidate) => !used.has(candidate))
          ?? inputColors[inputIndex % inputColors.length];
        if (port.node.id === owner.id) return color;
        used.add(color);
      }
    }
  }
  const colors = direction === 'input' ? inputColors : outputColors;
  return colors[Math.max(0, index) % colors.length];
}

function updateWireGeometry(stage: HTMLElement | null, workspace: Workspace, nodes: VisualNode[]) {
  const paths = new Map(Array.from(stage?.querySelectorAll<SVGPathElement>('[data-wire-id]') ?? [])
    .map((element) => [element.dataset.wireId, element]));
  const gradients = new Map(Array.from(stage?.querySelectorAll<SVGLinearGradientElement>('[data-wire-gradient]') ?? [])
    .map((element) => [element.dataset.wireGradient, element]));
  for (const wire of workspace.wires) {
    const from = portPoint(nodes, wire.from, 'output');
    const to = portPoint(nodes, wire.to, 'input');
    const path = paths.get(wire.id);
    const gradient = gradients.get(wire.id);
    if (path) path.setAttribute('d', wirePath(from, to));
    if (gradient && from && to) {
      gradient.setAttribute('x1', String(from.x));
      gradient.setAttribute('y1', String(from.y));
      gradient.setAttribute('x2', String(to.x));
      gradient.setAttribute('y2', String(to.y));
    }
  }
}

function EditableName({ value, kind, color, onSave, dragThrough }: {
  dragThrough?: boolean;
  value: string;
  kind: string;
  color?: string;
  onSave: (name: string) => boolean;
}) {
  const editing = useSignal(false);
  const draft = useSignal(value);
  const cancelled = useRef(false);
  const down = useRef<{ x: number; y: number } | null>(null);
  const finish = () => {
    if (cancelled.current) { cancelled.current = false; editing.value = false; return; }
    if (draft.value === value || onSave(draft.value)) editing.value = false;
  };
  return editing.value ? (
    <input
      class="name-input"
      aria-label={`${kind} name`}
      value={draft.value}
      autoFocus
      onPointerDown={(event) => event.stopPropagation()}
      onInput={(event) => { draft.value = event.currentTarget.value; }}
      onBlur={finish}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); finish(); }
        if (event.key === 'Escape') { event.preventDefault(); cancelled.current = true; editing.value = false; }
      }}
    />
  ) : (
    <button
      class={`editable-name ${color ? 'variable-name' : ''}`}
      style={color ? { color } : undefined}
      aria-label={`Edit ${kind} name: ${value}`}
      title={`Edit ${kind} name`}
      onPointerDown={(event) => { if (dragThrough) down.current = { x: event.clientX, y: event.clientY }; else event.stopPropagation(); }}
      onClick={(event) => {
        if (dragThrough && down.current && Math.hypot(event.clientX - down.current.x, event.clientY - down.current.y) > 4) { down.current = null; return; }
        cancelled.current = false; draft.value = value; editing.value = true;
      }}
    >{value}</button>
  );
}

/** What a value cell shows: numbers follow the variable's number format, exactly like the sheet. */
function shownValue(value: unknown, format?: VariableFormat): string {
  return typeof value === 'number' && format ? formatNumber(value, format) : cellValue(value);
}

/** Every single-argument function (the curated list plus the rest of Math.js) for the Function menu. */
function oneArgumentFunctions(): string[] {
  const names = new Set<string>();
  for (const item of FUNCTION_REFERENCE) if (/^[a-z][A-Za-z0-9]*$/.test(item.name) && item.signature.endsWith('(x)')) names.add(item.name);
  for (const item of mathFunctionHelp()) if (/^[a-z][A-Za-z0-9]*\(x\)$/.test(item.signature)) names.add(item.names[0]);
  return [...names].sort((a, b) => a.localeCompare(b));
}

function cellValue(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return `[${value.map(cellValue).join(', ')}]`;
  if (typeof value === 'object' && 'toString' in value) return String(value);
  return String(value);
}

type ResizeAxis = 'x' | 'y' | 'xy';

function ValueGrid({ value, onEdit, format, cellFormatAt, collapsed, onExpand, preview, resizable, onResizeStart }: {
  value: unknown;
  onEdit?: (row: number, column: number, input: string) => void;
  format?: VariableFormat;
  /** Per-cell decoration (borders, fills, table styles) for the cell at this row and column of the value. */
  cellFormatAt?: (row: number, column: number) => CellFormat | undefined;
  collapsed?: boolean;
  onExpand?: () => void;
  preview?: { rows: number; cols: number; cellW: number } | null;
  resizable?: boolean;
  onResizeStart?: (axis: ResizeAxis, event: PointerEvent, grid: HTMLElement | null) => void;
}) {
  const wrap = useRef<HTMLDivElement | null>(null);
  const rows = valueRows(value);
  if (rows.length === 1 && rows[0].length === 1 && rows[0][0] === undefined) return null;
  const style = formatStyle(format) as Record<string, string | number>;
  const baseCols = Math.max(1, ...rows.map((row) => row.length));
  if (collapsed) {
    return <button class="collapsed-summary" title="Expand" onPointerDown={(event) => event.stopPropagation()} onClick={onExpand}>▸ {rows.length}×{baseCols} values</button>;
  }
  // Only the first cells up to the render limit are drawn; the rest stay in the value (and the sheet).
  const shown = visibleShape(preview ? Math.max(rows.length, preview.rows) : rows.length, preview ? Math.max(baseCols, preview.cols) : baseCols);
  const rowCount = shown.rows;
  const colCount = shown.cols;
  let removed = 0;
  if (preview) rows.forEach((row, r) => row.forEach((item, c) => { if ((r >= preview.rows || c >= preview.cols) && item !== undefined && cellValue(item) !== '') removed++; }));
  const changed = preview && (preview.rows !== rows.length || preview.cols !== baseCols);
  return (
    <div class={`value-wrap ${preview ? 'value-resizing' : ''}`} ref={wrap}>
      <div class="value-grid" role="table" aria-label="Variable values">
        {Array.from({ length: rowCount }, (_, rowIndex) => (
          <div class="value-grid-row" role="row" key={rowIndex}>
            {Array.from({ length: colCount }, (_, columnIndex) => {
              const original = rowIndex < rows.length && columnIndex < baseCols;
              const inside = !preview || (rowIndex < preview.rows && columnIndex < preview.cols);
              const fixed = preview ? { flex: `0 0 ${preview.cellW}px`, width: preview.cellW } : {};
              if (!original) return <span key={columnIndex} class={inside ? 'cell-new' : 'cell-void'} style={fixed} aria-hidden="true" />;
              const item = rows[rowIndex][columnIndex];
              const cls = inside ? '' : 'cell-lost';
              return onEdit && !preview ? (
                <input
                  role="cell"
                  aria-label={`Value row ${rowIndex + 1} column ${columnIndex + 1}`}
                  key={`${columnIndex}-${cellValue(item)}`}
                  style={{ ...style, ...cellFormatStyle(cellFormatAt?.(rowIndex, columnIndex)) }}
                  defaultValue={shownValue(item, format)}
                  onFocus={(event) => { event.currentTarget.value = cellValue(item); }}
                  onBlur={(event) => { event.currentTarget.value = shownValue(item, format); }}
                  onChange={(event) => onEdit(rowIndex, columnIndex, event.currentTarget.value)}
                />
              ) : <span role="cell" key={columnIndex} class={cls} style={{ ...style, ...cellFormatStyle(cellFormatAt?.(rowIndex, columnIndex)), ...fixed }} title={cellValue(item)}>{shownValue(item, format)}</span>;
            })}
          </div>
        ))}
      </div>
      {shown.truncated && !preview && <div class="value-more" title="Change how many cells a node shows in Preferences">Showing {Math.min(rows.length, rowCount)}×{Math.min(baseCols, colCount)} of {rows.length}×{baseCols}</div>}
      {resizable && !preview && onResizeStart && <>
        <div class="value-handle handle-x" title="Drag to add or remove columns" onPointerDown={(event) => onResizeStart('x', event as PointerEvent, wrap.current)} />
        <div class="value-handle handle-y" title="Drag to add or remove rows" onPointerDown={(event) => onResizeStart('y', event as PointerEvent, wrap.current)} />
        <div class="value-handle handle-xy" title="Drag to add or remove rows and columns" onPointerDown={(event) => onResizeStart('xy', event as PointerEvent, wrap.current)} />
      </>}
      {preview && <div class={`resize-badge ${removed ? 'badge-warn' : ''}`}>
        {rows.length} × {baseCols}{changed ? ` → ${preview.rows} × ${preview.cols}` : ''}
        {removed > 0 ? ` · ${removed} value${removed === 1 ? '' : 's'} removed` : changed ? ' · new cells are 0' : ''}
      </div>}
    </div>
  );
}

function FormulaInput({ cell, onEdit, onHistoryBreak }: { cell: CellModel; onEdit: (formula: string, inputType?: string) => void; onHistoryBreak: () => void }) {
  const draft = useSignal<string | null>(null);
  const submitted = useRef<string | null>(null);
  useEffect(() => {
    if (draft.peek() !== null && cell.formula !== submitted.current) {
      draft.value = cell.formula ?? '';
      submitted.current = cell.formula ?? '';
    }
  }, [cell.formula]);
  return (
    <input
      class={`cell-formula ${cell.error ? 'cell-formula-invalid' : ''}`}
      aria-label={`Output ${cell.name}`}
      aria-invalid={Boolean(cell.error)}
      title={cell.error || undefined}
      value={draft.value ?? cell.formula ?? ''}
      placeholder="value"
      onFocus={(event) => { draft.value = event.currentTarget.value; submitted.current = event.currentTarget.value; }}
      onInput={(event) => {
        const formula = event.currentTarget.value;
        draft.value = formula;
        submitted.current = formula;
        onEdit(formula, typingGroup(event, 'formula'));
      }}
      onBlur={() => { draft.value = null; onHistoryBreak(); }}
      onPointerDown={onHistoryBreak}
      onKeyDown={(event) => {
        if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) onHistoryBreak();
      }}
    />
  );
}

function AppendRow({ store, node, cell }: { store: WorkspaceStore; node: GraphNode; cell: CellModel }) {
  const error = useSignal('');
  const isMultiColumn = valueSize(cell.value).cols > 1;
  const append = (input: HTMLInputElement) => {
    const expression = input.value;
    if (!expression.trim()) return;
    try {
      store.appendCellValue(node.id, cell.id, expression);
      input.value = '';
      error.value = '';
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : String(reason);
    }
  };
  return (
    <div class="append-control">
      <div class="append-row">
        <span aria-hidden="true">＋</span>
        <input
          aria-label={`Append value to ${cell.name}`}
          aria-invalid={Boolean(error.value)}
          placeholder={isMultiColumn ? 'Full row: [4, 5]' : 'Value or row [4, 5]'}
          title="Enter a scalar expression for a scalar or column vector. For a multi-column matrix, enter a complete row such as [4, 5] with the same number of columns."
          onInput={() => { error.value = ''; }}
          onChange={(event) => append(event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              append(event.currentTarget);
            }
          }}
        />
      </div>
      {error.value && <div class="append-error" role="alert">{error.value}</div>}
    </div>
  );
}

function wirePath(from: Point | null, to: Point | null): string {
  if (!from || !to) return '';
  const bend = Math.max(52, Math.abs(to.x - from.x) * 0.48);
  return `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`;
}

function findSnap(workspace: Workspace, nodeId: string, position: Point, ignoredNodeIds = new Set<string>()): SnapResult | null {
  const node = workspace.nodes.find((item) => item.id === nodeId);
  if (!node) return null;
  const threshold = 26;
  for (const other of workspace.nodes) {
    if (ignoredNodeIds.has(other.id)) continue;
    const verticalOverlap =
      Math.min(position.y + node.size.height, other.position.y + other.size.height) -
      Math.max(position.y, other.position.y);
    const horizontalOverlap =
      Math.min(position.x + node.size.width, other.position.x + other.size.width) -
      Math.max(position.x, other.position.x);
    if (verticalOverlap > 30 && Math.abs(position.x + node.size.width - other.position.x) < threshold) {
      return { position: { x: other.position.x - node.size.width, y: position.y }, targetId: other.id };
    }
    if (verticalOverlap > 30 && Math.abs(position.x - other.position.x - other.size.width) < threshold) {
      return { position: { x: other.position.x + other.size.width, y: position.y }, targetId: other.id };
    }
    if (horizontalOverlap > 30 && Math.abs(position.y + node.size.height - other.position.y) < threshold) {
      return { position: { x: position.x, y: other.position.y - node.size.height }, targetId: other.id };
    }
    if (horizontalOverlap > 30 && Math.abs(position.y - other.position.y - other.size.height) < threshold) {
      return { position: { x: position.x, y: other.position.y + other.size.height }, targetId: other.id };
    }
  }
  return null;
}

function findDragSnap(workspace: Workspace, drag: DragState, delta: Point): SnapResult | null {
  if (drag.multi) return null;
  const movingIds = new Set(drag.members.map((member) => member.nodeId));
  for (const member of drag.members) {
    const position = { x: member.start.x + delta.x, y: member.start.y + delta.y };
    const snap = findSnap(workspace, member.nodeId, position, movingIds);
    if (snap) return {
      targetId: snap.targetId,
      position: { x: drag.start.x + delta.x + snap.position.x - position.x, y: drag.start.y + delta.y + snap.position.y - position.y },
    };
  }
  return null;
}

/** How numbers are shown below the line in this project; stored as a NumberFormat(...) line at the top. */
function NumberChoice({ store, onError }: { store: WorkspaceStore; onError: (error: unknown) => void }) {
  const current = readNumberFormat(store.text.value);
  const choose = (next: NumberDisplay) => {
    try {
      if (store.parseError.value) throw new Error('Fix the workspace text before changing the number format');
      const text = writeNumberFormat(store.text.value, next);
      if (text !== store.text.value && !store.replaceFromText(text)) throw new Error(store.parseError.value ?? 'Could not change the number format');
    } catch (error) { onError(error); }
  };
  return (
    <div class="number-choice">
      <label class="rb-select"><select aria-label="Number format" value={current.NumberFormat ?? 'general'} onChange={(event) => choose({ ...current, NumberFormat: event.currentTarget.value === 'general' ? undefined : event.currentTarget.value as NumberDisplay['NumberFormat'] })}>
        <option value="general">General</option><option value="number">Number</option><option value="percent">Percent</option><option value="scientific">Scientific</option>
      </select></label>
      <label>Decimals <input type="number" class="pref-number" min={0} max={12} step={1} placeholder="auto" aria-label="Decimals" value={current.Decimals ?? ''} onChange={(event) => {
        const raw = event.currentTarget.value.trim();
        choose({ ...current, Decimals: raw === '' ? undefined : Math.max(0, Math.min(12, Math.round(Number(raw)) || 0)) });
      }} /></label>
    </div>
  );
}

/** Radians or degrees for this project; stored as an AngleMode(...) line at the top of the file. */
function AngleChoice({ store, name, onError }: { store: WorkspaceStore; name: string; onError: (error: unknown) => void }) {
  const mode = readAngleMode(store.text.value);
  const choose = (next: AngleMode) => {
    if (next === mode) return;
    try {
      if (store.parseError.value) throw new Error('Fix the workspace text before changing the angle unit');
      if (!store.replaceFromText(writeAngleMode(store.text.value, next))) throw new Error(store.parseError.value ?? 'Could not change the angle unit');
    } catch (error) { onError(error); }
  };
  return (
    <div class="angle-choice" role="radiogroup" aria-label="Angle unit">
      {([['radians', 'Radians'], ['degrees', 'Degrees']] as const).map(([value, label]) => (
        <label key={value} class="check-row"><input type="radio" name={name} checked={mode === value} onChange={() => choose(value)} /> {label}</label>
      ))}
    </div>
  );
}


function App({ doc, shell }: { doc: OpenDocument; shell: Shell }) {
  const store = doc.store;
  const compact = shell.compact;
  const settingsOpen = useSignal(false);
  const menuOpen = useSignal(false);
  const viewport = useSignal<Viewport>(initialViewport);
  const wireDraft = useSignal<WireDraft | null>(null);
  const snapPreview = useSignal<{ nodeId: string; position: Point; targetId: string } | null>(null);
  const helpOpen = useSignal(false);
  const ribbonTab = useSignal<RibbonTab>('Home');
  const ribbonCollapsed = useSignal(false);
  const paneOrder = useSignal<PaneId[]>(initialPanes.order);
  const paneSelected = useSignal<PaneId[]>(initialPanes.selected);
  const panePinned = useSignal<PaneId[]>(initialPanes.pinned);
  const entryCollapsed = useSignal(localStorage.getItem('sailway:entry-collapsed') === '1');
  const toggleEntry = () => { entryCollapsed.value = !entryCollapsed.value; localStorage.setItem('sailway:entry-collapsed', entryCollapsed.value ? '1' : '0'); };
  const outputCollapsed = useSignal(false);
  const dragPane = useRef<PaneId | null>(null);
  const dropPane = useSignal<PaneId | null>(null);
  const panning = useSignal(false);
  // Plain drags on empty canvas pan by default; the hand button switches them to box selection.
  const panTool = useSignal(localStorage.getItem('sailway:pan-tool') !== '0');
  const setPanTool = (on: boolean) => { panTool.value = on; localStorage.setItem('sailway:pan-tool', on ? '1' : '0'); };
  const glide = useRef<number | null>(null);
  const stopGlide = () => { if (glide.current !== null) { cancelAnimationFrame(glide.current); glide.current = null; } };
  /** Nodes picked with the selection rectangle (or Shift/Ctrl+click): ids of their variables. */
  const picked = useSignal<string[]>([]);
  const marquee = useSignal<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const marqueeState = useRef<{ x: number; y: number; add: boolean } | null>(null);
  const spaceHeld = useRef(false);
  const prefs = useSignal<Preferences>(loadPreferences());
  const prefsOpen = useSignal(false);
  const fnQuery = useSignal('');
  const systemDark = useSignal(window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!query) return;
    const listener = (event: MediaQueryListEvent) => { systemDark.value = event.matches; };
    query.addEventListener('change', listener);
    return () => query.removeEventListener('change', listener);
  }, []);
  const themeClass = { get value() { const t = prefs.value.theme; return t === 'honey' ? 'theme-honey' : t === 'dark' || (t === 'system' && systemDark.value) ? 'theme-dark' : ''; } };
  const recents = useSignal<RecentFile[]>(readRecentFiles());
  const pending = useSignal<{ run: () => void | Promise<void> } | null>(null);
  const missing = useSignal<RecentFile | null>(null);
  const deleteDialog = useSignal<string[] | null>(null);
  const resizePreview = useSignal<{ nodeId: string; cellId: string; rows: number; cols: number; cellW: number } | null>(null);
  const selectedVar = useSignal<string | null>(null);
  const sheetActions = useRef<SheetActions | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const graphOpen = useSignal(false);
  const isOpen = (id: PaneId) => id === 'graph' ? graphOpen.value : id === 'help' ? helpOpen.value : id === 'prefs' ? prefsOpen.value : true;
  const setOpen = (id: PaneId, open: boolean) => { if (id === 'graph') graphOpen.value = open; else if (id === 'help') helpOpen.value = open; else if (id === 'prefs') prefsOpen.value = open; };
  const visiblePanes = (): PaneId[] => {
    if (compact) return ['text'];
    const shown = paneOrder.value.filter((id) => (!TRANSIENT.includes(id) || isOpen(id)) && (paneSelected.value.includes(id) || panePinned.value.includes(id)));
    const list: PaneId[] = shown.length ? shown : ['nodes'];
    return list;
  };
  const isVisible = (id: PaneId) => visiblePanes().includes(id);
  const showPane = (id: PaneId) => { if (!isVisible(id)) { paneSelected.value = [...paneSelected.value, id]; } };
  const selectPane = (id: PaneId, additive: boolean) => {
    if (additive) {
      paneSelected.value = paneSelected.value.includes(id) ? paneSelected.value.filter((item) => item !== id) : [...paneSelected.value, id];
    } else paneSelected.value = [id];
  };
  const togglePin = (id: PaneId) => { panePinned.value = panePinned.value.includes(id) ? panePinned.value.filter((item) => item !== id) : [...panePinned.value, id]; };
  const openPane = (id: PaneId) => { setOpen(id, true); showPane(id); };
  const closePane = (id: PaneId) => {
    setOpen(id, false);
    paneSelected.value = paneSelected.value.filter((item) => item !== id);
    panePinned.value = panePinned.value.filter((item) => item !== id);
  };
  const leaveHome = () => { if (isVisible('home') && !panePinned.value.includes('home')) paneSelected.value = ['text']; };
  const openGraph = () => openPane('graph');
  const closeGraph = () => closePane('graph');
  const movePane = (from: PaneId, to: PaneId) => {
    if (from === to) return;
    const next = paneOrder.value.filter((id) => id !== from);
    next.splice(next.indexOf(to) + (paneOrder.value.indexOf(from) < paneOrder.value.indexOf(to) ? 1 : 0), 0, from);
    paneOrder.value = next;
  };
  const paneProps = (id: PaneId) => ({ style: { order: paneOrder.value.indexOf(id) * 2, flex: `${paneWeights.value[id] ?? 1} 1 0` }, hiddenClass: isVisible(id) ? '' : 'view-hidden' });
  const startDivider = (left: PaneId, right: PaneId, event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    const widths: Record<string, number> = {};
    for (const id of visiblePanes()) widths[id] = shellRef.current?.querySelector(PANE_SELECTORS[id])?.getBoundingClientRect().width ?? 300;
    paneWeights.value = { ...paneWeights.value, ...widths };
    dividerState.current = { left, right, startX: event.clientX, l: widths[left], r: widths[right] };
  };
  const moveDivider = (event: PointerEvent) => {
    const state = dividerState.current;
    if (!state) return;
    const total = state.l + state.r;
    const left = Math.max(MIN_PANE_WIDTH, Math.min(total - MIN_PANE_WIDTH, state.l + event.clientX - state.startX));
    paneWeights.value = { ...paneWeights.value, [state.left]: left, [state.right]: total - left };
  };
  const endDivider = () => {
    if (!dividerState.current) return;
    dividerState.current = null;
    localStorage.setItem(WEIGHT_KEY, JSON.stringify(paneWeights.value));
  };
  useEffect(() => {
    if (compact) return;
    localStorage.setItem(PANE_KEY, JSON.stringify({ order: paneOrder.value, selected: paneSelected.value, pinned: panePinned.value }));
  }, [paneOrder.value, paneSelected.value, panePinned.value]);
  const operationError = useSignal('');
  const saving = useSignal(false);
  const notice = useSignal('');
  useEffect(() => {
    if (!notice.value) return;
    const timer = window.setTimeout(() => { notice.value = ''; }, 6000);
    return () => window.clearTimeout(timer);
  }, [notice.value]);
  const files = useSignal(doc.files);
  const temporary = useSignal<WorkspaceRecord[]>(listTemporary());
  const storedHandles = useRef(new Map<string, FileSystemFileHandle>());

  /** Fresh gives each new document its own temporary workspace; Project keeps reusing one. */
  const startupMode = () => (shell.scratchpad ? 'fresh' : prefs.value.startup);
  /** True when the open document is the Project workspace, or becomes it: a scratchpad tab of its own never does. */
  const inProject = () => startupMode() === 'project' && doc.slot === PROJECT_SLOT;
  const nextSlot = () => (inProject() ? PROJECT_SLOT : newSlot());
  const currentMeta = (): DocumentMeta => files.value.get(store.documentId.value) ?? { slot: nextSlot(), name: null, hasFile: false, handle: null };
  const setMeta = (meta: DocumentMeta, documentId = store.documentId.value) => { files.value = new Map(files.value).set(documentId, meta); };
  const documentName = () => {
    const meta = currentMeta();
    if (meta.name) return meta.name;
    if (meta.slot === PROJECT_SLOT) return 'workspace.sail';
    return recordLabel({ n: temporary.value.find((item) => item.id === meta.slot)?.n ?? 0, name: null });
  };
  /** A blank new workspace has nothing to lose, whatever the history says. */
  const isModified = () => store.hasUnsavedChanges && (currentMeta().hasFile || store.text.value.trim() !== '');

  /** Writes the open document to its slot so closing or reloading never loses work. */
  const persist = () => {
    const meta = files.peek().get(store.documentId.peek());
    if (!meta) return;
    doc.files = files.peek();
    if (meta.slot !== doc.slot) { const from = doc.slot; doc.slot = meta.slot; shell.moveSlot(from, meta.slot); }
    writeRecord(meta.slot, { text: store.text.peek(), saved: store.savedText ?? '\n', name: meta.name, hasFile: meta.hasFile });
    if (meta.handle && storedHandles.current.get(meta.slot) !== meta.handle) {
      storedHandles.current.set(meta.slot, meta.handle);
      void putHandle(`ws:${meta.slot}`, meta.handle).catch(() => { /* the file has to be picked again */ });
    }
    temporary.value = listTemporary();
  };

  // After a reload or restart, reconnect the file this workspace belongs to.
  useEffect(() => {
    const documentId = store.documentId.peek();
    const meta = files.peek().get(documentId);
    if (!meta?.hasFile || meta.handle) return;
    void (async () => {
      try {
        const handle = await getHandle(`ws:${meta.slot}`);
        if (!handle) return;
        storedHandles.current.set(meta.slot, handle);
        setMeta({ ...meta, handle }, documentId);
        // With nothing unsaved, show the file as it is now rather than as it was when last open.
        const granting = handle as FileSystemFileHandle & { queryPermission?(options: object): Promise<string> };
        if (await granting.queryPermission?.({ mode: 'read' }) !== 'granted') return;
        const text = await (await handle.getFile()).text();
        if (store.documentId.peek() !== documentId || store.hasUnsavedChanges || text === store.text.peek()) return;
        store.replaceFromText(text);
        store.clearHistory();
        store.markSaved();
      } catch { /* the file moved or is not readable: keep the stored copy */ }
    })();
  }, []);
  const paneWeights = useSignal<Record<string, number>>(loadWeights());
  const dividerState = useRef<{ left: PaneId; right: PaneId; startX: number; l: number; r: number } | null>(null);
  const outputWidth = useSignal(140);
  const shellWidth = useSignal(1000);
  const editorWidth = useSignal(400);
  const dragState = useRef<DragState | null>(null);
  const panState = useRef<PanState | null>(null);
  const resizeState = useRef<ResizeState | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const shellRef = useRef<HTMLElement | null>(null);
  const editorWrapRef = useRef<HTMLDivElement | null>(null);
  const equationRef = useRef<(HTMLElement & { value: string; getValue: (format: 'ascii-math') => string }) | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const draftsRef = useRef(new Map<HTMLInputElement, { value: string; text: string }>());

  const isDraftInput = (input: HTMLInputElement) =>
    !input.matches('.cell-formula, [type="file"], [type="checkbox"], [type="radio"]');
  const hasDrafts = () => {
    let changed = false;
    for (const [input, draft] of draftsRef.current) {
      if (!input.isConnected) {
        draftsRef.current.delete(input);
      } else if (document.activeElement !== input) {
        // Once a field loses focus its edit was committed or reverted, so it can no longer block saving.
        draftsRef.current.delete(input);
      } else if (input.value !== draft.value) {
        changed = true;
      }
    }
    return changed || Boolean(equationRef.current?.value.trim());
  };
  const clearDrafts = () => {
    draftsRef.current.clear();
    if (equationRef.current) equationRef.current.value = '';
  };

  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      const input = event.target;
      if (input instanceof HTMLInputElement && isDraftInput(input) && !draftsRef.current.has(input)) {
        draftsRef.current.set(input, { value: input.value, text: store.text.value });
      }
    };
    const onInput = (event: Event) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement)) return;
      const draft = draftsRef.current.get(input);
      if (draft) draft.text = store.text.value;
    };
    const onCommit = (event: Event) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement)) return;
      const draft = draftsRef.current.get(input);
      if (draft && (input.value === draft.value || store.text.value !== draft.text)) {
        draftsRef.current.delete(input);
      }
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      persist();
      // Fresh workspaces are kept in the temporary folder, so there is nothing to warn about.
      if (startupMode() === 'fresh' || (!isModified() && !hasDrafts())) return;
      event.preventDefault();
      event.returnValue = 'You have unsaved changes.';
    };
    document.addEventListener('focusin', onFocus);
    document.addEventListener('input', onInput, true);
    document.addEventListener('change', onCommit);
    document.addEventListener('focusout', onCommit);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('change', onCommit);
      document.removeEventListener('focusout', onCommit);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, []);

  const outputMax = () => Math.max(80, editorWidth.value - 43 - 100 - 8);
  const clampOutput = (width: number) => Math.round(Math.max(80, Math.min(outputMax(), width)));

  useEffect(() => {
    const measure = () => {
      if (shellRef.current) shellWidth.value = shellRef.current.clientWidth;
      if (editorWrapRef.current?.clientWidth) editorWidth.value = editorWrapRef.current.clientWidth;
      outputWidth.value = clampOutput(outputWidth.value);
    };
    const observer = new ResizeObserver(measure);
    if (shellRef.current) observer.observe(shellRef.current);
    if (editorWrapRef.current) observer.observe(editorWrapRef.current);
    window.addEventListener('resize', measure);
    measure();
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, []);

  const rename = (kind: 'variable' | 'node', nodeId: string, name: string): boolean => {
    try {
      if (kind === 'variable') { store.setVariableName(nodeId, name); if (selectedVar.value === nodeId) selectedVar.value = `calc-${name.trim()}`; }
      else store.setNodeName(nodeId, name);
      operationError.value = '';
      return true;
    } catch (error) {
      operationError.value = error instanceof Error ? error.message : String(error);
      return false;
    }
  };

  const placeInView = (name: string) => {
    const stage = stageRef.current;
    if (!stage || !isVisible('nodes')) return;
    const ws = store.workspace.value;
    const node = ws.nodes.find((candidate) => candidate.id === `calc-${name}`);
    if (!node || !Number.isFinite(node.position.x) || !Number.isFinite(node.position.y)) return;
    const v = viewport.value, rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x0 = -v.x / v.scale, y0 = -v.y / v.scale, x1 = (rect.width - v.x) / v.scale, y1 = (rect.height - v.y) / v.scale;
    const w = Number.isFinite(node.size.width) ? node.size.width : 200, h = Number.isFinite(node.size.height) ? node.size.height : 120;
    if (node.position.x >= x0 && node.position.y >= y0 && node.position.x + w <= x1 && node.position.y + h <= y1) return;
    // The deterministic spot is off screen: pin the node inside the current view with a Node line.
    let x = Math.round(x0 + (x1 - x0) / 2 - w / 2), y = Math.round(y0 + (y1 - y0) / 2 - h / 2);
    const others = visualNodes(ws).filter((item) => !item.members.some((member) => member.id === node.id));
    for (let i = 0; i < 30 && others.some((b) => x < b.position.x + b.width && x + w > b.position.x && y < b.position.y + b.height && y + h > b.position.y); i++) { x += 32; y += 32; }
    store.replaceFromText(appendCalculatorExpression(store.text.value, `Node(${name}, pos=(${x}, ${y}))`));
  };

  const performDelete = (ids: string[], mode: 'node' | 'variables') => {
    try {
      if (mode === 'node' && ids.length > 1) store.transaction(() => { for (const id of ids.slice(1)) store.ungroupNode(id); });
      else store.removeNodes(ids);
      selectedVar.value = null;
      operationError.value = '';
    } catch (error) { operationError.value = error instanceof Error ? error.message : String(error); }
  };

  const requestDelete = (ids: string[]) => {
    if (ids.length <= 1 || prefs.value.deleteGroupBehavior === 'variables') performDelete(ids, 'variables');
    else if (prefs.value.deleteGroupBehavior === 'node') performDelete(ids, 'node');
    else deleteDialog.value = ids;
  };

  const setPreferences = (next: Preferences) => {
    const relayout = next.nodeCellLimit !== prefs.value.nodeCellLimit;
    prefs.value = next;
    savePreferences(next);
    setCellRenderLimit(next.nodeCellLimit);
    // Node heights depend on how many cells they draw, so lay the nodes out again (the text is unchanged).
    if (relayout && !store.parseError.value) store.replaceFromText(store.text.value);
  };

  const setCellLimit = (input: HTMLInputElement) => {
    const value = Math.round(Number(input.value));
    if (Number.isFinite(value) && value >= 1 && value <= 10000) setPreferences({ ...prefs.value, nodeCellLimit: value });
    else input.value = String(prefs.value.nodeCellLimit);
  };

  const selectedNodeIds = (): string[] => {
    const own = selectedVar.value;
    if (own && picked.value.length > 1 && picked.value.includes(own) && isVisible('nodes')) return picked.value;
    const fromSheet = sheetActions.current?.selectedNodeIds() ?? [];
    if (own && (!isVisible('sheet') || !fromSheet.includes(own))) return [own];
    return fromSheet.length ? fromSheet : own ? [own] : [];
  };

  const currentFormat = (): VariableFormat => {
    const id = selectedNodeIds()[0];
    return store.workspace.value.nodes.find((node) => node.id === id)?.format ?? {};
  };

  const borderStyle = useSignal<'solid' | 'dashed' | 'dotted' | 'double'>('solid');
  const borderColor = useSignal('#202020');
  const cellMode = () => isVisible('sheet') && sheetActions.current !== null;
  type StyleNow = { bold: boolean; italic: boolean; underline: boolean; color: string; fill: string; size: number; align: 'left' | 'center' | 'right' };
  const styleNow = (): StyleNow => {
    void sheetSelection.value;
    void store.workspace.value;
    const v = currentFormat();
    const c = cellMode() ? sheetActions.current!.activeFormat() : {};
    return {
      bold: c.bold ?? v.FontWeight === 'bold', italic: c.italic ?? v.FontAngle === 'italic', underline: c.underline ?? v.FontUnderline === true,
      color: c.textColor ?? v.Color ?? '', fill: c.fillColor ?? v.BackgroundColor ?? '', size: c.fontSize ?? v.FontSize ?? 12, align: c.alignment ?? v.HorizontalAlignment ?? 'left',
    };
  };
  type StylePatch = { bold?: boolean; italic?: boolean; underline?: boolean; color?: string | null; fill?: string | null; size?: number | null; align?: 'left' | 'center' | 'right'; borderStyle?: 'solid' | 'dashed' | 'dotted' | 'double'; borderColor?: string };
  /** Sheet visible: decorate the selected cells (Format lines). Otherwise decorate the selected variable (x.Property lines). */
  const setStyle = (patch: StylePatch) => {
    if (cellMode()) {
      const cell: Record<string, unknown> = {};
      if (patch.bold !== undefined) cell.bold = patch.bold;
      if (patch.italic !== undefined) cell.italic = patch.italic;
      if (patch.underline !== undefined) cell.underline = patch.underline;
      if ('color' in patch) cell.textColor = patch.color ?? undefined;
      if ('fill' in patch) cell.fillColor = patch.fill ?? undefined;
      if ('size' in patch) cell.fontSize = patch.size ?? undefined;
      if (patch.align) cell.alignment = patch.align;
      if (patch.borderStyle) cell.borderStyle = patch.borderStyle;
      if (patch.borderColor) cell.borderColor = patch.borderColor;
      sheetActions.current!.format(cell);
      return;
    }
    const variable: { [K in keyof VariableFormat]?: VariableFormat[K] | null } = {};
    if (patch.bold !== undefined) variable.FontWeight = patch.bold ? 'bold' : null;
    if (patch.italic !== undefined) variable.FontAngle = patch.italic ? 'italic' : null;
    if (patch.underline !== undefined) variable.FontUnderline = patch.underline ? true : null;
    if ('color' in patch) variable.Color = patch.color ?? null;
    if ('fill' in patch) variable.BackgroundColor = patch.fill ?? null;
    if ('size' in patch) variable.FontSize = patch.size ?? null;
    if (patch.align) variable.HorizontalAlignment = patch.align === 'left' ? null : patch.align;
    if (Object.keys(variable).length) applyFormat(variable);
  };
  const clearStyle = () => {
    if (cellMode()) sheetActions.current!.format({}, undefined, true);
    else applyFormat({ FontWeight: null, FontAngle: null, FontUnderline: null, Color: null, BackgroundColor: null, HorizontalAlignment: null, FontSize: null, HeaderAlignment: null, NumberFormat: null, Decimals: null, AlignDecimal: null, Unit: null });
  };
  /** Without the sheet, borders and table styles decorate the whole block of each selected variable. */
  const blockRanges = () => {
    const ids = new Set(selectedNodeIds());
    const own = sheetColumns(store.workspace.value).filter((column) => ids.has(column.nodeId));
    const byNode = new Map<string, typeof own>();
    for (const column of own) byNode.set(column.nodeId, [...(byNode.get(column.nodeId) ?? []), column]);
    return [...byNode.values()].map((columns) => ({ x: columns[0].gridCol, y: columns[0].gridRow, width: columns.length, height: 1 + Math.max(1, columns[0].rowCount) }));
  };
  const canDecorate = () => cellMode() || selectedNodeIds().length > 0;
  const applyBorders = (mode: 'all' | 'outer' | 'none') => {
    if (cellMode()) { sheetActions.current?.format({ borderStyle: borderStyle.value, borderColor: borderColor.value }, mode); return; }
    const ranges = blockRanges();
    if (ranges.length) try { store.updateDecoration((formats) => formatSelection(formats, ranges, { borderStyle: borderStyle.value, borderColor: borderColor.value }, mode)); } catch (error) { fail(error); }
  };
  const applyTableStyle = (style: TableStyle) => {
    if (cellMode()) { sheetActions.current?.tableStyle(style); return; }
    const ranges = blockRanges();
    if (ranges.length) try { store.updateDecoration((formats) => formatTableSelection(formats, ranges, style)); } catch (error) { fail(error); }
  };
  const defaultDecimals = (format: VariableFormat) => format.NumberFormat === 'percent' ? 1 : 2;
  const selectedSymbol = (): string => {
    const id = selectedNodeIds()[0];
    const node = store.workspace.value.nodes.find((item) => item.id === id);
    return node?.outputs.find((cell) => cell.id === 'result')?.name ?? '';
  };
  const selectedLabel = (): string => {
    const id = selectedNodeIds()[0];
    const node = store.workspace.value.nodes.find((item) => item.id === id);
    const symbol = selectedSymbol();
    return node && node.title !== symbol ? node.title : '';
  };
  const labelSelected = (label: string, input: HTMLInputElement) => {
    const id = selectedNodeIds()[0];
    if (!id || label.trim() === selectedLabel()) { input.value = selectedLabel(); return; }
    try { store.setVariableLabel(id, label); operationError.value = ''; } catch (error) { input.value = selectedLabel(); operationError.value = error instanceof Error ? error.message : String(error); }
  };
  const renameSelected = (name: string, input: HTMLInputElement) => {
    const id = selectedNodeIds()[0];
    const next = name.trim();
    if (!id || !next || next === selectedSymbol()) { input.value = selectedSymbol(); return; }
    try { store.setVariableName(id, next); operationError.value = ''; } catch (error) { input.value = selectedSymbol(); operationError.value = error instanceof Error ? error.message : String(error); }
  };
  const applyFormat = (patch: { [K in keyof VariableFormat]?: VariableFormat[K] | null }, targetIds?: string[]) => {
    try {
      const ids = targetIds ?? selectedNodeIds();
      if (!ids.length) throw new Error('Select a variable first');
      store.setVariableFormat(ids, patch);
      operationError.value = '';
    } catch (error) { operationError.value = error instanceof Error ? error.message : String(error); }
  };

  const nodeClipboardText = (): string => {
    const id = selectedVar.value;
    if (!id) return '';
    const ws = store.workspace.value;
    const members = visualNodes(ws).find((item) => item.members.some((member) => member.id === id))?.members ?? [];
    const lines: string[] = [];
    for (const member of members) {
      const canonical = ws.nodes.find((node) => node.id === (member.canonicalId ?? member.id));
      const output = canonical?.outputs.find((cell) => cell.id === 'result');
      if (!canonical || !output?.formula) continue;
      lines.push(canonical.parameters ? output.formula : `${output.name} = ${output.formula}`);
      for (const [key, value] of Object.entries(canonical.format ?? {})) lines.push(`${output.name}.${key} = ${JSON.stringify(value)}`);
    }
    if (members.length > 1) {
      const names = members.map((member) => ws.nodes.find((node) => node.id === (member.canonicalId ?? member.id))?.outputs.find((cell) => cell.id === 'result')?.name).filter(Boolean);
      if (names.length > 1) lines.push(`Node(${names.join(', ')})`);
    }
    return lines.join('\n');
  };

  const pasteNodes = (text: string) => {
    try {
      if (store.parseError.value) throw new Error('Fix the workspace text before pasting nodes');
      let lines = text.replace(/\r/g, '').split('\n').filter((line) => line.trim());
      const defined = lines.flatMap((line) => { const m = /^\s*([A-Za-z][A-Za-z0-9_]*)\s*(?:\([^()]*\))?\s*=(?!=)/.exec(line); return m && !/^(?:Node|Graph)$/.test(m[1]) && !/^\s*[A-Za-z][A-Za-z0-9_]*\.[A-Za-z]/.test(line) ? [m[1]] : []; });
      if (!defined.length) throw new Error('The clipboard does not contain Sailway definitions');
      const used = new Set(store.workspace.value.nodes.flatMap((node) => [node.title, ...node.outputs.map((cell) => cell.name)]));
      const names = new Map<string, string>();
      for (const name of new Set(defined)) {
        if (!used.has(name)) { used.add(name); continue; }
        const fresh = sanitizeName(`${name}_copy`, used, 'v');
        names.set(name, fresh);
      }
      for (const [from, to] of names) lines = renameSymbolInLines(lines, from, to);
      const groupIndex = lines.findIndex((line) => /^\s*Node\(/.test(line));
      if (groupIndex >= 0) {
        // A copied multi-variable node stays one node; drop it in the middle of the current view.
        const stage = stageRef.current, v = viewport.value;
        const members = /^\s*Node\(([^)]*)\)/.exec(lines[groupIndex])?.[1].split(',').map((item) => item.trim()).filter((item) => /^[A-Za-z]\w*$/.test(item)) ?? [];
        const w = Math.max(220, members.length * 190), h = 170;
        const rect = stage?.getBoundingClientRect();
        let x = rect ? Math.round((rect.width / 2 - v.x) / v.scale - w / 2) : 0, y = rect ? Math.round((rect.height / 2 - v.y) / v.scale - h / 2) : 0;
        const others = visualNodes(store.workspace.value);
        for (let i = 0; i < 30 && others.some((b) => x < b.position.x + b.width && x + w > b.position.x && y < b.position.y + b.height && y + h > b.position.y); i++) { x += 32; y += 32; }
        lines[groupIndex] = lines[groupIndex].replace(/\)\s*$/, () => `, pos=(${x}, ${y}))`);
      }
      let next = store.text.value;
      for (const line of lines) next = appendCalculatorExpression(next, line);
      calculatorToWorkspace(next);
      if (!store.replaceFromText(next)) throw new Error(store.parseError.value ?? 'Could not paste');
      const first = names.get(defined[0]) ?? defined[0];
      selectedVar.value = `calc-${first}`;
      if (groupIndex < 0) placeInView(first);
      operationError.value = '';
    } catch (error) { operationError.value = error instanceof Error ? error.message : String(error); }
  };

  useEffect(() => {
    const editable = (target: EventTarget | null) => target instanceof HTMLElement && !!target.closest('input, textarea, select, math-field, [contenteditable="true"], .sheet-view, .modal-backdrop');
    const onKey = (event: KeyboardEvent) => {
      const letter = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && (letter === 'b' || letter === 'i' || letter === 'u')
        && !(event.target instanceof HTMLElement && event.target.closest('textarea.workspace-editor, math-field, .name-input, .modal-backdrop'))) {
        event.preventDefault();
        const format = currentFormat();
        if (letter === 'b') applyFormat({ FontWeight: format.FontWeight === 'bold' ? null : 'bold' });
        else if (letter === 'i') applyFormat({ FontAngle: format.FontAngle === 'italic' ? null : 'italic' });
        else applyFormat({ FontUnderline: format.FontUnderline ? null : true });
        return;
      }
      if ((event.key !== 'Delete' && event.key !== 'Backspace') || editable(event.target) || !isVisible('nodes')) return;
      const plotId = store.selectedPlotId.value;
      if (plotId) {
        event.preventDefault();
        try { store.removePlot(plotId); } catch (error) { operationError.value = error instanceof Error ? error.message : String(error); }
        return;
      }
      const id = selectedVar.value;
      if (!id) return;
      event.preventDefault();
      if (picked.value.length > 1 && picked.value.includes(id)) { performDelete(picked.value, 'variables'); picked.value = []; return; }
      const members = visualNodes(store.workspace.value).find((item) => item.members.some((member) => member.id === id))?.members ?? [];
      if (members.length) requestDelete(members.map((member) => member.id));
    };
    const onCopy = (event: ClipboardEvent) => {
      if (editable(event.target) || !isVisible('nodes')) return;
      const text = nodeClipboardText();
      if (!text) return;
      event.preventDefault();
      event.clipboardData?.setData('text/plain', text);
    };
    const onPaste = (event: ClipboardEvent) => {
      if (editable(event.target) || !isVisible('nodes')) return;
      const text = event.clipboardData?.getData('text/plain') ?? '';
      if (!text.trim()) return;
      event.preventDefault();
      pasteNodes(text);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('copy', onCopy);
    document.addEventListener('paste', onPaste);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('copy', onCopy); document.removeEventListener('paste', onPaste); };
  }, []);

  useEffect(() => {
    const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.tagName === 'MATH-FIELD');
    const down = (event: KeyboardEvent) => { if (event.code === 'Space' && !typing(event.target)) spaceHeld.current = true; };
    const up = (event: KeyboardEvent) => { if (event.code === 'Space') spaceHeld.current = false; };
    const blur = () => { spaceHeld.current = false; };
    document.addEventListener('keydown', down); document.addEventListener('keyup', up); window.addEventListener('blur', blur);
    return () => { document.removeEventListener('keydown', down); document.removeEventListener('keyup', up); window.removeEventListener('blur', blur); };
  }, []);

  const connectPorts = (port: PortRef, direction: 'input' | 'output') => {
    const draft = wireDraft.value;
    if (!draft || draft.direction === direction) return;
    try {
      store.connect(direction === 'output' ? port : draft.port, direction === 'input' ? port : draft.port);
      operationError.value = '';
    } catch (error) {
      operationError.value = error instanceof Error ? error.message : String(error);
    } finally {
      wireDraft.value = null;
    }
  };

  useEffect(() => {
    const lastPointer = { x: 0, y: 0 };
    let edge: { since: number; vx: number; vy: number } | null = null;
    const moveDrag = (drag: DragState, clientX: number, clientY: number) => {
      const scale = viewport.value.scale;
      const delta = { x: (clientX - drag.pointerX) / scale + drag.extra.x, y: (clientY - drag.pointerY) / scale + drag.extra.y };
      drag.element.style.left = `${drag.elementStart.x + delta.x}px`;
      drag.element.style.top = `${drag.elementStart.y + delta.y}px`;
      for (const other of drag.others) { other.element.style.left = `${other.start.x + delta.x}px`; other.element.style.top = `${other.start.y + delta.y}px`; }
      const workspace = store.workspace.value;
      const overrides = new Map(drag.members.map((member) => [member.nodeId, { x: member.start.x + delta.x, y: member.start.y + delta.y }]));
      updateWireGeometry(stageRef.current, workspace, visualNodes(workspace, overrides));
      const snap = store.parseError.value === null ? findDragSnap(workspace, drag, delta) : null;
      snapPreview.value = snap ? { nodeId: drag.nodeId, position: snap.position, targetId: snap.targetId } : null;
    };
    const detectEdge = (clientX: number, clientY: number) => {
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) return;
      const margin = 36;
      const vx = clientX < rect.left + margin ? 1 : clientX > rect.right - margin ? -1 : 0;
      const vy = clientY < rect.top + margin ? 1 : clientY > rect.bottom - margin ? -1 : 0;
      if (!vx && !vy) edge = null;
      else if (!edge || edge.vx !== vx || edge.vy !== vy) edge = { since: performance.now(), vx, vy };
    };
    // Holding a dragged node against an edge for a second pans the canvas that way.
    const edgeTimer = window.setInterval(() => {
      const drag = dragState.current;
      if (!drag || !edge || performance.now() - edge.since < 1000) return;
      const step = 10, current = viewport.value;
      viewport.value = { ...current, x: current.x + edge.vx * step, y: current.y + edge.vy * step };
      drag.extra = { x: drag.extra.x - edge.vx * step / current.scale, y: drag.extra.y - edge.vy * step / current.scale };
      moveDrag(drag, lastPointer.x, lastPointer.y);
    }, 16);
    const onPointerMove = (event: PointerEvent) => {
      const currentDrag = dragState.current;
      if (currentDrag) {
        lastPointer.x = event.clientX; lastPointer.y = event.clientY;
        detectEdge(event.clientX, event.clientY);
        moveDrag(currentDrag, event.clientX, event.clientY);
        return;
      }
      const currentResize = resizeState.current;
      if (currentResize) {
        const scale = viewport.value.scale;
        const cols = currentResize.axis === 'y' ? currentResize.cols : Math.max(1, Math.min(60, currentResize.cols + Math.round((event.clientX - currentResize.pointerX) / scale / currentResize.cellW)));
        const rows = currentResize.axis === 'x' ? currentResize.rows : Math.max(1, Math.min(500, currentResize.rows + Math.round((event.clientY - currentResize.pointerY) / scale / CELL_HEIGHT)));
        resizePreview.value = { nodeId: currentResize.nodeId, cellId: currentResize.cellId, rows, cols, cellW: currentResize.cellW };
        return;
      }
      const box = marqueeState.current;
      if (box) {
        marquee.value = { x1: box.x, y1: box.y, x2: event.clientX, y2: event.clientY };
        return;
      }
      const currentPan = panState.current;
      if (currentPan) {
        const now = performance.now();
        currentPan.samples.push({ x: event.clientX, y: event.clientY, t: now });
        while (currentPan.samples.length > 2 && now - currentPan.samples[0].t > 100) currentPan.samples.shift();
        viewport.value = {
          ...currentPan.start,
          x: currentPan.start.x + event.clientX - currentPan.pointerX,
          y: currentPan.start.y + event.clientY - currentPan.pointerY,
        };
        return;
      }
      const draft = wireDraft.value;
      const stage = stageRef.current;
      if (draft && stage) {
        const rect = stage.getBoundingClientRect();
        const currentView = viewport.value;
        wireDraft.value = {
          ...draft,
          point: {
            x: (event.clientX - rect.left - currentView.x) / currentView.scale,
            y: (event.clientY - rect.top - currentView.y) / currentView.scale,
          },
        };
      }
    };

    const onPointerUp = (event: PointerEvent) => {
      const currentDrag = dragState.current;
      if (currentDrag) {
        const delta = {
          x: (event.clientX - currentDrag.pointerX) / viewport.value.scale + currentDrag.extra.x,
          y: (event.clientY - currentDrag.pointerY) / viewport.value.scale + currentDrag.extra.y,
        };
        const position = {
          x: currentDrag.start.x + delta.x,
          y: currentDrag.start.y + delta.y,
        };
        const movingIds = new Set(currentDrag.members.map((member) => member.nodeId));
        const snap = store.parseError.value === null ? findDragSnap(store.workspace.value, currentDrag, delta) : null;
        const finalPosition = snap?.position ?? position;
        const snapDelta = { x: finalPosition.x - position.x, y: finalPosition.y - position.y };
        try {
          store.transaction(() => {
            store.updateNodePositions(currentDrag.members.map((member) => ({
              nodeId: member.nodeId,
              position: {
                x: member.start.x + delta.x + snapDelta.x,
                y: member.start.y + delta.y + snapDelta.y,
              },
            })));
            if (snap && store.parseError.value === null) {
              const target = store.workspace.value.nodes.find((node) => node.id === snap.targetId);
              const targetGroup = target?.groupId
                ? store.workspace.value.groups.find((group) => group.id === target.groupId)?.nodeIds ?? []
                : [];
              store.groupNodes([...movingIds, ...(targetGroup.length ? targetGroup : [snap.targetId])]);
            }
          });
          operationError.value = '';
        } catch (error) {
          operationError.value = error instanceof Error ? error.message : String(error);
          const workspace = store.workspace.value;
          const currentNodes = visualNodes(workspace);
          const currentVisual = currentNodes.find((item) => item.members.some((member) => member.id === currentDrag.nodeId));
          currentDrag.element.style.left = `${currentVisual?.position.x ?? currentDrag.elementStart.x}px`;
          currentDrag.element.style.top = `${currentVisual?.position.y ?? currentDrag.elementStart.y}px`;
          for (const other of currentDrag.others) { other.element.style.left = `${other.start.x}px`; other.element.style.top = `${other.start.y}px`; }
          updateWireGeometry(stageRef.current, workspace, currentNodes);
        }
        dragState.current = null;
        snapPreview.value = null;
      }
      const currentResize = resizeState.current;
      if (currentResize) {
        const preview = resizePreview.value;
        resizeState.current = null;
        resizePreview.value = null;
        if (preview && (preview.rows !== currentResize.rows || preview.cols !== currentResize.cols)) {
          try {
            store.setCellFormula(currentResize.nodeId, currentResize.cellId, resizeLiteral(currentResize.value, preview.rows, preview.cols, currentResize.formula));
            operationError.value = '';
          } catch (error) { operationError.value = error instanceof Error ? error.message : String(error); }
        }
      }
      const endedBox = marqueeState.current;
      if (endedBox) {
        marqueeState.current = null;
        marquee.value = null;
        const left = Math.min(endedBox.x, event.clientX), right = Math.max(endedBox.x, event.clientX);
        const top = Math.min(endedBox.y, event.clientY), bottom = Math.max(endedBox.y, event.clientY);
        if (right - left < 4 && bottom - top < 4) {
          // A click on the empty canvas (no drag) clears the selection.
          if (!endedBox.add) { selectedVar.value = null; picked.value = []; }
          store.selectPlot(null);
        } else {
          const hit = new Set<string>();
          stageRef.current?.querySelectorAll<HTMLElement>('.node-card').forEach((card) => {
            const rect = card.getBoundingClientRect();
            if (rect.right >= left && rect.left <= right && rect.bottom >= top && rect.top <= bottom && card.dataset.nodeId) hit.add(card.dataset.nodeId);
          });
          const ids: string[] = [];
          for (const item of visualNodes(store.workspace.value)) if (item.members.some((member) => hit.has(member.id))) ids.push(...item.members.map((member) => member.id));
          const next = endedBox.add ? [...new Set([...picked.value, ...ids])] : ids;
          picked.value = next;
          selectedVar.value = next[0] ?? null;
          store.selectPlot(null);
        }
      }
      const endedPan = panState.current;
      if (endedPan) {
        panning.value = false;
        const moved = Math.hypot(event.clientX - endedPan.pointerX, event.clientY - endedPan.pointerY);
        if (moved < 4 && endedPan.clickClears) { selectedVar.value = null; picked.value = []; store.selectPlot(null); }
        // Throw: keep gliding at the release velocity and slow down smoothly.
        const now = performance.now();
        const recent = endedPan.samples.filter((sample) => now - sample.t <= 100);
        const first = recent[0], last = recent[recent.length - 1];
        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        if (first && last && last.t - first.t > 0 && now - last.t < 60 && !reduced) {
          let vx = (last.x - first.x) / (last.t - first.t), vy = (last.y - first.y) / (last.t - first.t);
          if (Math.hypot(vx, vy) > THROW_MIN_SPEED) {
            stopGlide();
            let previous = now;
            const step = (time: number) => {
              const dt = Math.min(48, time - previous);
              previous = time;
              const decay = Math.exp(-dt / THROW_DECAY_MS);
              // Distance covered this frame under exponential decay of the velocity.
              const distance = THROW_DECAY_MS * (1 - decay);
              viewport.value = { ...viewport.value, x: viewport.value.x + vx * distance, y: viewport.value.y + vy * distance };
              vx *= decay; vy *= decay;
              glide.current = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(step) : null;
            };
            glide.current = requestAnimationFrame(step);
          }
        }
      }
      edge = null;
      panState.current = null;
      if (wireDraft.value) {
        const port = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-port-direction]');
        const direction = port?.dataset.portDirection;
        if (port?.dataset.nodeId && port.dataset.cellId && (direction === 'input' || direction === 'output')) {
          connectPorts({ nodeId: port.dataset.nodeId, cellId: port.dataset.cellId }, direction);
        }
        wireDraft.value = null;
      }
    };

    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.clearInterval(edgeTimer);
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', onPointerUp);
      document.removeEventListener('pointercancel', onPointerUp);
    };
  }, []);

  const workspace = store.workspace.value;
  const cellFormats = workspace.cellFormats ?? {};
  const placements = new Map<string, { col: number; row: number }>();
  for (const column of sheetColumns(workspace)) if (column.sub === 0) placements.set(column.nodeId, { col: column.gridCol, row: column.gridRow });
  const editorText = store.text.value.endsWith('\n') ? store.text.value : `${store.text.value}\n`;
  const outputsByLine = new Map(store.lineOutputs.value.map((output) => [output.line, output]));
  const viewStyle = {
    transform: `translate3d(${viewport.value.x}px, ${viewport.value.y}px, 0) scale(${viewport.value.scale})`,
  };
  const visual = visualNodes(workspace);
  const wireCount = workspace.wires.length;

  /** Blurs (and so saves) the field being typed in when a press elsewhere would not do it by itself. */
  const commitFocusedField = (event: Event) => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.matches('input, textarea, math-field') && !active.contains(event.target as Node)) active.blur();
  };

  const startDrag = (node: GraphNode, element: HTMLElement, event: PointerEvent) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button:not(.editable-name)')) return;
    stopGlide();
    commitFocusedField(event);
    event.preventDefault();
    const ownIds = workspace.groups.find((group) => group.id === node.groupId)?.nodeIds ?? [node.id];
    const together = picked.value.length > 1 && ownIds.some((id) => picked.value.includes(id));
    const memberIds = together ? [...new Set([...ownIds, ...picked.value.flatMap((id) => workspace.groups.find((group) => group.nodeIds.includes(id))?.nodeIds ?? [id])])] : ownIds;
    const others = together ? [...(stageRef.current?.querySelectorAll<HTMLElement>('.node-card') ?? [])].filter((card) => card !== element && card.dataset.nodeId && memberIds.includes(card.dataset.nodeId)).map((card) => ({ element: card, start: { x: Number.parseFloat(card.style.left), y: Number.parseFloat(card.style.top) } })) : [];
    const members = memberIds.flatMap((nodeId) => {
      const member = workspace.nodes.find((item) => item.id === nodeId);
      return member ? [{ nodeId, start: { ...member.position } }] : [];
    });
    dragState.current = {
      nodeId: node.id,
      pointerX: event.clientX,
      pointerY: event.clientY,
      start: { ...node.position },
      members,
      element,
      extra: { x: 0, y: 0 },
      others,
      multi: together,
      elementStart: { x: Number.parseFloat(element.style.left), y: Number.parseFloat(element.style.top) },
    };
  };

  /**
   * Drag on empty canvas pans (and can be thrown); Shift or Ctrl with a drag selects nodes. With the
   * pan tool off, plain drags select and the middle button, Alt or Space with a drag pan.
   */
  const startPan = (event: PointerEvent) => {
    stopGlide();
    if ((event.target as HTMLElement).closest('.node-card, button, textarea, .toolbar, .canvas-toolbar, .sail-graph-view, .sail-graph-panel')) return;
    const selecting = event.shiftKey || event.ctrlKey || event.metaKey;
    const pan = event.button === 1 || (event.button === 0 && ((panTool.value && !selecting) || spaceHeld.current || event.altKey));
    if (event.button === 0 && !pan) {
      marqueeState.current = { x: event.clientX, y: event.clientY, add: event.shiftKey || event.ctrlKey || event.metaKey };
      marquee.value = { x1: event.clientX, y1: event.clientY, x2: event.clientX, y2: event.clientY };
      return;
    }
    if (!pan) return;
    commitFocusedField(event);
    event.preventDefault();
    panState.current = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      start: { ...viewport.value },
      samples: [{ x: event.clientX, y: event.clientY, t: performance.now() }],
      clickClears: event.button === 0 && panTool.value && !spaceHeld.current && !event.altKey,
    };
    panning.value = true;
  };

  const startResize = (member: GraphNode, cell: CellModel, axis: 'x' | 'y' | 'xy', event: PointerEvent, grid: HTMLElement | null) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const rows = valueRows(cell.value);
    const cols = Math.max(1, ...rows.map((row) => row.length));
    const measured = grid ? grid.getBoundingClientRect().width / viewport.value.scale / cols : CELL_WIDTH;
    resizeState.current = {
      nodeId: member.id, cellId: cell.id, pointerX: event.clientX, pointerY: event.clientY, axis,
      rows: Math.max(1, rows.length), cols, value: cell.value, formula: cell.formula, cellW: Math.max(24, measured),
    };
    resizePreview.value = { nodeId: member.id, cellId: cell.id, rows: Math.max(1, rows.length), cols, cellW: Math.max(24, measured) };
  };

  const zoomAt = (event: WheelEvent) => {
    if (!stageRef.current) return;
    stopGlide();
    event.preventDefault();
    const rect = stageRef.current.getBoundingClientRect();
    const pointerX = event.clientX - rect.left;
    const pointerY = event.clientY - rect.top;
    const old = viewport.value;
    const scale = Math.min(1.7, Math.max(0.42, old.scale * (event.deltaY < 0 ? 1.08 : 0.92)));
    const ratio = scale / old.scale;
    viewport.value = {
      scale,
      x: pointerX - (pointerX - old.x) * ratio,
      y: pointerY - (pointerY - old.y) * ratio,
    };
  };

  const addEquation = async () => {
    const field = equationRef.current;
    if (!field) return;
    const { convertLatexToAsciiMath } = await import('mathlive');
    const expression = latexToExpression((field as unknown as { getValue(format: 'latex'): string }).getValue('latex'), (latex) => convertLatexToAsciiMath(latex));
    if (!expression) return;
    const next = appendCalculatorExpression(store.text.value, expression);
    if (store.replaceFromText(next)) {
      field.value = '';
      operationError.value = '';
      const defined = /^\s*([A-Za-z][A-Za-z0-9_]*)\s*=/.exec(expression)?.[1];
      if (defined) { selectedVar.value = `calc-${defined}`; placeInView(defined); }
    }
  };

  const editGridValue = (nodeId: string, cell: CellModel, row: number, column: number, input: string) => {
    try {
      store.setCellFormula(nodeId, cell.id, editLiteralValue(cell, row, column, input));
      operationError.value = '';
    } catch (error) {
      operationError.value = error instanceof Error ? error.message : String(error);
    }
  };

  const updateRecents = (next: RecentFile[]) => { recents.value = next; writeRecentFiles(next); };
  /** Remember a file the user opened or saved (handles are kept in IndexedDB so it can be reopened). */
  const rememberDocument = async (name: string, handle: FileSystemFileHandle | null, modified = Date.now()) => {
    try {
      const id = handle ? await idForHandle(handle, recents.value) : `b:${name}`;
      if (handle) await putHandle(id, handle);
      updateRecents(rememberFile(recents.value, { id, name, modified, accessed: Date.now(), reopenable: handle !== null }));
    } catch { /* history is a convenience */ }
  };
  const removeRecent = async (file: RecentFile) => {
    updateRecents(recents.value.filter((item) => item.id !== file.id));
    try { await deleteHandle(file.id); } catch { /* ignore */ }
  };
  /**
   * Run an action that replaces the document, asking first when work would be lost. A Fresh workspace that
   * was never a file stays in the temporary folder, so it needs no question.
   */
  const guard = (run: () => void | Promise<void>) => {
    persist();
    // Anything but the Project workspace and files is kept as a temporary workspace.
    const kept = !inProject() && !currentMeta().hasFile;
    if (!hasDrafts() && (kept || !isModified())) { void run(); return; }
    pending.value = { run };
  };
  /** The scratchpad keeps what is open and puts the next document in a tab of its own. */
  const openInTab = (patch: RecordPatch, handle: FileSystemFileHandle | null) => {
    persist();
    const slot = newSlot();
    writeRecord(slot, patch);
    const meta = currentMeta();
    const unused = !meta.hasFile && meta.name === null && !store.text.peek().trim() ? meta.slot : null;
    void (handle ? putHandle(`ws:${slot}`, handle) : Promise.resolve()).finally(() => {
      shell.openTab(slot);
      // An untouched empty tab is replaced rather than left behind.
      if (unused) shell.closeTab(unused);
    });
  };
  const loadDocument = (text: string, name: string, handle: FileSystemFileHandle | null, modified?: number) => {
    if (compact) {
      openInTab({ text, saved: text, name, hasFile: true }, handle);
      void rememberDocument(name, handle, modified);
      return;
    }
    const slot = nextSlot();
    store.loadFromText(text);
    store.markSaved();
    setMeta({ slot, name, handle, hasFile: true });
    clearDrafts();
    operationError.value = '';
    leaveHome();
    void rememberDocument(name, handle, modified);
  };
  const openFile = async (file: File, handle: FileSystemFileHandle | null = null) => {
    try {
      const text = await file.text();
      if (compact) loadDocument(text, file.name, handle, file.lastModified);
      else guard(() => loadDocument(text, file.name, handle, file.lastModified));
    } catch (error) {
      operationError.value = `Could not open file: ${error instanceof Error ? error.message : String(error)}`;
    }
  };
  const openRecent = async (file: RecentFile) => {
    try {
      const handle = file.reopenable ? await getHandle(file.id) : undefined;
      if (!handle) { missing.value = file; return; }
      const granting = handle as FileSystemFileHandle & { queryPermission(o: { mode: string }): Promise<string>; requestPermission(o: { mode: string }): Promise<string> };
      if (await granting.queryPermission({ mode: 'read' }) !== 'granted' && await granting.requestPermission({ mode: 'read' }) !== 'granted') throw new Error('Permission to open this file was not granted.');
      let picked: File;
      try { picked = await handle.getFile(); } catch (error) {
        if (error instanceof DOMException && error.name === 'NotFoundError') { missing.value = file; return; }
        throw error;
      }
      const text = await picked.text();
      if (compact) loadDocument(text, picked.name, handle, picked.lastModified);
      else guard(() => loadDocument(text, picked.name, handle, picked.lastModified));
    } catch (error) {
      operationError.value = `Could not open file: ${error instanceof Error ? error.message : String(error)}`;
    }
  };
  const openTemplate = (template: Template) => guard(() => {
    const slot = nextSlot();
    store.loadFromText(template.text);
    // An untouched template is not a change, so it is never asked about or kept.
    store.markSaved();
    setMeta({ slot, name: `Untitled - ${template.title}.sail`, handle: null, hasFile: false });
    clearDrafts();
    operationError.value = '';
    paneSelected.value = ['text', 'sheet'];
  });

  const blankWorkspace = () => {
    const slot = nextSlot();
    leaveHome();
    store.loadFromText('\n');
    store.markSaved();
    setMeta({ slot, name: null, handle: null, hasFile: false });
    clearDrafts();
    operationError.value = '';
  };
  const newWorkspace = () => {
    if (compact) { persist(); shell.openTab(newSlot()); return; }
    guard(blankWorkspace);
  };

  /** Open a workspace from the temporary folder. */
  const openTemporary = (record: WorkspaceRecord) => {
    if (compact) { persist(); shell.openTab(record.id); return; }
    if (record.id === currentMeta().slot) { leaveHome(); return; }
    guard(() => {
      const latest = readRecord(record.id) ?? record;
      const slot = inProject() ? PROJECT_SLOT : latest.id;
      leaveHome();
      store.loadFromText(latest.text);
      store.markSaved(latest.saved);
      setMeta({ slot, name: latest.name, hasFile: latest.hasFile, handle: null });
      if (latest.hasFile) void getHandle(`ws:${latest.id}`).then((handle) => { if (handle) setMeta({ slot, name: latest.name, hasFile: true, handle }); });
      clearDrafts();
      operationError.value = '';
    });
  };
  const deleteTemporary = (record: WorkspaceRecord) => {
    if (record.id === currentMeta().slot) { blankWorkspace(); persist(); }
    else shell.closeTab(record.id);
    removeRecord(record.id);
    temporary.value = listTemporary();
  };

  // The installed app can be started by double-clicking a .sail file.
  useEffect(() => {
    void startupWorkspace().then(async (handle) => {
      // A reload must not reopen the file over what has been edited since.
      if (!handle || sessionStorage.getItem('sailway:opened-argument') === handle.path) return;
      sessionStorage.setItem('sailway:opened-argument', handle.path);
      try { await openFile(await handle.getFile(), handle as unknown as FileSystemFileHandle); } catch (error) { operationError.value = `Could not open file: ${error instanceof Error ? error.message : String(error)}`; }
    });
  }, []);

  const chooseFile = async () => {
    if (!window.showOpenFilePicker) {
      fileInputRef.current?.click();
      return;
    }
    try {
      const handles = await window.showOpenFilePicker({
        multiple: false,
        types: [{ description: 'Sailway workspace', accept: { 'text/plain': ['.sail', '.txt'] } }],
      });
      if (handles[0]) await openFile(await handles[0].getFile(), handles[0]);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      operationError.value = `Could not open file: ${error instanceof Error ? error.message : String(error)}`;
    }
  };

  const saveFile = async (saveAs = false) => {
    if (saving.peek()) return;
    saving.value = true;
    try {
      const focused = document.activeElement;
      if (focused instanceof HTMLInputElement && isDraftInput(focused)) focused.blur();
      // Text still sitting in an entry field is not part of the workspace, so it never blocks saving.
      const text = store.textForSaving();
      const documentId = store.documentId.value;
      const meta = currentMeta();
      const file = { name: meta.name ?? `${documentName()}.sail`.replace(/\.sail\.sail$/i, '.sail'), handle: meta.handle };
      if ((file.handle && !saveAs) || window.showSaveFilePicker) {
        // Save As (and the first Save) always opens the system dialog so the file lands where the user picks.
        const handle = (saveAs ? null : file.handle) ?? await window.showSaveFilePicker!({
          id: 'sailway-workspaces',
          startIn: file.handle ?? 'documents',
          suggestedName: file.name.endsWith('.sail') ? file.name : `${file.name.replace(/\.[^.]+$/, '')}.sail`,
          excludeAcceptAllOption: true,
          types: [{ description: 'Sailway workspace (.sail)', accept: { 'text/plain': ['.sail'] } }],
        } as never);
        // A handle restored from an earlier session has to be granted again before writing.
        const granting = handle as FileSystemFileHandle & { queryPermission?(options: object): Promise<string>; requestPermission?(options: object): Promise<string> };
        if (await granting.queryPermission?.({ mode: 'readwrite' }) === 'prompt' && await granting.requestPermission?.({ mode: 'readwrite' }) !== 'granted') throw new Error('Permission to save this file was not granted.');
        const writable = await handle.createWritable();
        try {
          await writable.write(text);
          await writable.close();
        } catch (error) {
          await writable.abort();
          throw error;
        }
        setMeta({ slot: meta.slot, name: handle.name, handle, hasFile: true }, documentId);
        notice.value = `Saved to ${handle.name}`;
        void rememberDocument(handle.name, handle);
      } else {
        // This browser cannot show a folder picker, so ask for the name and use the browser's download folder.
        let name = file.name;
        if (saveAs || !meta.hasFile) {
          const answer = window.prompt('This browser cannot choose a folder, so the file goes to your Downloads folder. File name:', file.name);
          if (answer === null) return;
          name = answer.trim() || file.name;
        }
        if (!/\.sail$/i.test(name)) name = `${name.replace(/\.[^.]+$/, '')}.sail`;
        download(name, text);
        setMeta({ slot: meta.slot, name, handle: null, hasFile: true }, documentId);
        notice.value = `Saved ${name} to the Downloads folder. Use Chrome or Edge to pick any folder.`;
      }
      store.markSaved(text, documentId);
      persist();
      operationError.value = '';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      operationError.value = `Could not save file: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      saving.value = false;
    }
  };

  const setStartup = (startup: Preferences['startup']) => {
    if (startup === prefs.value.startup) return;
    setPreferences({ ...prefs.value, startup });
    if (shell.scratchpad) return;
    // The open document moves to where the new mode will look for it.
    setMeta({ ...currentMeta(), slot: startup === 'project' ? PROJECT_SLOT : newSlot() });
    persist();
  };

  const closeTab = (slot: string) => {
    if (slot !== shell.active) { shell.closeTab(slot); return; }
    // New workspaces stay in the temporary folder; a file with edits asks first.
    const close = () => { persist(); shell.closeTab(slot); };
    if (currentMeta().hasFile && isModified()) guard(close); else close();
  };

  const tabLabel = (slot: string) => {
    if (slot === shell.active) return `${documentName()}${isModified() ? ' •' : ''}`;
    const record = readRecord(slot);
    if (!record) return 'New workspace';
    const name = slot === PROJECT_SLOT && !record.name ? 'workspace.sail' : recordLabel(record);
    return `${name}${record.hasFile && record.text !== record.saved ? ' •' : ''}`;
  };

  /** Drag a tab along the row to reorder it, as in Notepad. */
  const startTabDrag = (slot: string, event: PointerEvent) => {
    if (event.button !== 0) return;
    const row = (event.currentTarget as HTMLElement).parentElement!;
    const startX = event.clientX;
    let dragged = false;
    const move = (e: PointerEvent) => {
      if (!dragged && Math.abs(e.clientX - startX) < 6) return;
      dragged = true;
      // The position is the number of other tabs whose middle is left of the pointer.
      const index = [...row.querySelectorAll<HTMLElement>('.scratch-tab')]
        .filter((tab) => tab.dataset.slot !== slot)
        .filter((tab) => { const box = tab.getBoundingClientRect(); return box.left + box.width / 2 < e.clientX; }).length;
      shell.moveTab(slot, index);
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      if (dragged && slot !== shell.active) { persist(); shell.selectTab(slot); }
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  };

  /** The compact window's only chrome: full app, menu, tabs and settings. */
  const scratchpadBar = () => {
    const item = (label: string, hint: string, run: () => void) => (
      <button role="menuitem" onClick={() => { menuOpen.value = false; run(); }}><span>{label}</span><kbd>{hint}</kbd></button>
    );
    return (
      <header class="scratch-bar">
        <button class="scratch-button" title="Open the full app" aria-label="Open the full app" onClick={() => { persist(); if (shell.scratchpad) paneSelected.value = ['text', 'sheet']; shell.expand(); }}><Icon name="popout" size={16} /></button>
        <div class="scratch-menu-wrap">
          <button class="scratch-button" title="Menu" aria-label="Menu" aria-expanded={menuOpen.value} onClick={() => { temporary.value = listTemporary(); settingsOpen.value = false; menuOpen.value = !menuOpen.value; }}><Icon name="menu" size={16} /></button>
          {menuOpen.value && <>
            <div class="rb-menu-shield" onClick={() => { menuOpen.value = false; }} />
            <div class="scratch-popover scratch-menu" role="menu">
              {item('New workspace', 'Ctrl+T', newWorkspace)}
              {item('Open…', 'Ctrl+O', () => void chooseFile())}
              {item('Save', 'Ctrl+S', () => void saveFile())}
              {item('Save As…', 'Ctrl+Shift+S', () => void saveFile(true))}
              {item('Close tab', 'Ctrl+W', () => closeTab(shell.active))}
              {temporary.value.some((record) => !shell.tabs.includes(record.id)) && <div class="scratch-heading">New workspaces</div>}
              {temporary.value.filter((record) => !shell.tabs.includes(record.id)).slice(0, 8).map((record) => item(recordLabel(record), relativeTime(record.updated), () => openTemporary(record)))}
              {recents.value.length > 0 && <div class="scratch-heading">Recent files</div>}
              {sortRecent(recents.value).slice(0, 8).map((file) => item(file.name, relativeTime(file.modified), () => void openRecent(file)))}
            </div>
          </>}
        </div>
        <div class="scratch-tabs" role="tablist" aria-label="Open workspaces">
          {shell.tabs.map((slot) => (
            <div key={slot} data-slot={slot} class={`scratch-tab ${slot === shell.active ? 'scratch-tab-active' : ''}`} role="tab" aria-selected={slot === shell.active} onPointerDown={(event) => { if (!(event.target as HTMLElement).closest('.scratch-tab-close')) startTabDrag(slot, event); }}>
              <button class="scratch-tab-name" title={tabLabel(slot)} onClick={() => { if (slot !== shell.active) { persist(); shell.selectTab(slot); } }}>{tabLabel(slot)}</button>
              <button class="scratch-tab-close" title="Close tab" aria-label={`Close ${tabLabel(slot)}`} onClick={() => closeTab(slot)}>×</button>
            </div>
          ))}
          <button class="scratch-button" title="New tab (Ctrl+T)" aria-label="New tab" onClick={newWorkspace}><Icon name="plus" size={14} /></button>
        </div>
        <div class="scratch-menu-wrap">
          <button class="scratch-button" title="Settings" aria-label="Settings" aria-expanded={settingsOpen.value} onClick={() => { menuOpen.value = false; settingsOpen.value = !settingsOpen.value; }}><Icon name="gear" size={16} /></button>
          {settingsOpen.value && <>
            <div class="rb-menu-shield" onClick={() => { settingsOpen.value = false; }} />
            <div class="scratch-popover scratch-settings">
              <div class="scratch-heading">Angle unit</div>
              <AngleChoice store={store} name="angle-scratch" onError={fail} />
              <div class="scratch-heading">Number format</div>
              <NumberChoice store={store} onError={fail} />
              <div class="scratch-heading">Theme</div>
              <label class="rb-select"><select aria-label="Theme" value={prefs.value.theme} onChange={(event) => setPreferences({ ...prefs.value, theme: event.currentTarget.value as Preferences['theme'] })}>
                <option value="system">Match system</option><option value="light">Light</option><option value="dark">Dark</option><option value="honey">Honey</option>
              </select></label>
            </div>
          </>}
        </div>
      </header>
    );
  };

  const fail = (error: unknown) => { operationError.value = error instanceof Error ? error.message : String(error); };

  const download = (name: string, text: string, type = 'text/plain') => {
    const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const baseName = () => documentName().replace(/\.[^.]+$/, '');

  /** The file being previewed before its columns are added. */
  const importing = useSignal<File | null>(null);
  const importCsv = (file: File) => {
    if (store.parseError.value) { fail(new Error('Fix the workspace text before importing')); return; }
    importing.value = file;
  };
  const finishImport = (rows: string[][], options: ImportOptions, columns: ImportColumn[]) => {
    try {
      const used = new Set(store.workspace.value.nodes.flatMap((node) => [node.title, ...node.outputs.map((cell) => cell.name)]));
      let text = store.text.value;
      const definitions = importDefinitions(rows, options, columns, used);
      for (const definition of definitions) text = appendCalculatorExpression(text, definition);
      const names = definitions.filter((line) => /^\w+ = /.test(line)).map((line) => line.slice(0, line.indexOf(' ')));
      store.transaction(() => {
        if (!store.replaceFromText(text)) throw new Error(store.parseError.value ?? 'Could not import the file');
        clearPlotsOfColumns(store, names);
      });
      // Show what arrived: the sheet scrolls to the selected variable.
      selectedVar.value = store.workspace.value.nodes.find((node) => node.outputs[0]?.name === names[0])?.id ?? selectedVar.value;
      importing.value = null;
      leaveHome();
      operationError.value = '';
    } catch (error) { importing.value = null; fail(error); }
  };

  const linking = useSignal(false);
  const linkData = async () => {
    if (linking.value) return;
    linking.value = true;
    try {
      if (store.parseError.value) throw new Error('Fix the workspace text before linking data');
      const picked = await pickDataFile();
      if (!picked) return;
      const { rows, sheets } = await readRows(picked.name, picked.bytes);
      if (!rows.length) throw new Error(`"${picked.name}" has no data`);
      const sheet = sheets[0];
      const { text, added } = linkColumns(store.text.value, store.workspace.value, { source: picked.name, sheet, rows });
      if (!added.length) { notice.value = `Every column of ${picked.name} is already linked`; return; }
      if (!store.replaceFromText(text)) throw new Error(store.parseError.value ?? 'Could not link the data');
      leaveHome();
      operationError.value = '';
      notice.value = `Linked ${added.length} ${added.length === 1 ? 'column' : 'columns'} from ${picked.name}. Use Refresh to reload them.`;
    } catch (error) { fail(error); }
    finally { linking.value = false; }
  };

  /** Re-reads every linked file and rewrites the linked variables (one undo step). With relink, asks for the file first. */
  const refreshLinked = async (relink = false) => {
    if (linking.value) return;
    linking.value = true;
    try {
      if (store.parseError.value) throw new Error('Fix the workspace text before refreshing data');
      const links = linkedVariables(store.workspace.value);
      if (!links.length) { notice.value = 'No variables are linked to a data file. Use Link data first.'; return; }
      const tables = new Map<string, Table>();
      const missing: string[] = [];
      const sources = [...new Set(links.map((link) => link.source))];
      const loaded = new Map<string, Uint8Array | null>();
      for (const source of sources) loaded.set(source, await readLinked(source));
      if (relink) {
        // Choose the file again for the first source this computer cannot read (or the first one, if all can be).
        const target = sources.find((source) => !loaded.get(source)) ?? sources[0];
        const picked = await pickDataFile(target);
        if (!picked) return;
        loaded.set(target, picked.bytes);
      }
      for (const source of sources) if (!loaded.get(source)) missing.push(source);
      for (const link of links) {
        const bytes = loaded.get(link.source);
        const id = link.sheet ? `${link.source}#${link.sheet}` : link.source;
        if (!bytes || tables.has(id)) continue;
        try { tables.set(id, tableFromRows((await readRows(link.source, bytes, link.sheet)).rows)); } catch (error) { missing.push(`${link.source}: ${error instanceof Error ? error.message : String(error)}`); }
      }
      const workspace = store.workspace.value;
      const formulaOf = (symbol: string) => workspace.nodes.find((node) => node.source === 'calculator' && node.outputs.some((cell) => cell.id === 'result' && cell.name === symbol))?.outputs.find((cell) => cell.id === 'result')?.formula;
      const report = refreshLinks(store.text.value, links, tables, formulaOf);
      if (report.updated.length && !store.replaceFromText(report.text)) throw new Error(store.parseError.value ?? 'Could not refresh the linked data');
      const problems = [...new Set([...missing.map((name) => (name.includes(': ') ? name : `"${name}" is not available on this computer. Use Relink data to choose it again`)), ...report.problems.filter((problem) => !missing.some((name) => problem.includes(`"${name}"`)))])];
      if (problems.length) operationError.value = `${report.updated.length ? `Refreshed ${report.updated.join(', ')}. ` : ''}Linked data: ${problems.join('; ')}`;
      else operationError.value = '';
      if (!problems.length || report.updated.length) notice.value = report.updated.length ? `Refreshed ${report.updated.join(', ')}` : 'Linked data is already up to date';
    } catch (error) { fail(error); }
    finally { linking.value = false; }
  };

  const exportCsv = () => {
    const columns = sheetColumns(store.workspace.value).filter((column) => !column.cell.error);
    if (!columns.length) { operationError.value = 'There are no variables to export'; return; }
    download(`${baseName()}.csv`, toCsv(columns), 'text/csv');
  };

  const exporting = useSignal<'' | 'excel' | 'print'>('');
  const exportExcel = async () => {
    if (exporting.value) return;
    const columns = sheetColumns(store.workspace.value).filter((column) => !column.cell.error);
    if (!columns.length) { operationError.value = 'There are no variables to export'; return; }
    exporting.value = 'excel';
    try {
      const { workbookBytes } = await import('../exportExcel');
      const bytes = await workbookBytes(store.workspace.value, store.text.value);
      await saveExport(`${baseName()}.xlsx`, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      operationError.value = '';
    } catch (error) { operationError.value = `Could not export Excel: ${error instanceof Error ? error.message : String(error)}`; }
    finally { exporting.value = ''; }
  };
  const printReport = async () => {
    if (exporting.value) return;
    exporting.value = 'print';
    try {
      const { reportHtml, printHtml } = await import('../exportReport');
      await printHtml(await reportHtml(store.workspace.value, store.text.value, baseName()));
      operationError.value = '';
    } catch (error) { operationError.value = `Could not print: ${error instanceof Error ? error.message : String(error)}`; }
    finally { exporting.value = ''; }
  };

  const newVariable = () => {
    try {
      if (store.parseError.value) throw new Error('Fix the workspace text before adding a variable');
      const used = new Set(store.workspace.value.nodes.flatMap((node) => [node.title, ...node.outputs.map((cell) => cell.name)]));
      const name = sanitizeName('x', used, 'x');
      if (!store.replaceFromText(appendCalculatorExpression(store.text.value, `${name} = 0`))) throw new Error(store.parseError.value ?? 'Could not add a variable');
      selectedVar.value = `calc-${name}`;
      placeInView(name);
      operationError.value = '';
    } catch (error) { fail(error); }
  };

  const deleteVariable = () => {
    try {
      const id = selectedVar.value ?? sheetActions.current?.selectedNodeId();
      if (!id) throw new Error('Select a variable first');
      store.removeNodes([id]);
      selectedVar.value = null;
      operationError.value = '';
    } catch (error) { fail(error); }
  };

  const applyFunction = (fn: string) => {
    try {
      const target = store.workspace.value.nodes.find((node) => node.id === selectedVar.value && node.source === 'calculator');
      const symbol = target?.outputs[0]?.name;
      if (!symbol) throw new Error('Select a variable to apply the function to');
      const used = new Set(store.workspace.value.nodes.flatMap((node) => [node.title, ...node.outputs.map((cell) => cell.name)]));
      const name = sanitizeName(`${fn}_${symbol}`, used);
      if (!store.replaceFromText(appendCalculatorExpression(store.text.value, `${name} = ${fn}(${symbol})`))) throw new Error(store.parseError.value ?? 'Could not insert function');
      selectedVar.value = `calc-${name}`;
      placeInView(name);
      operationError.value = '';
    } catch (error) { fail(error); }
  };

  /** Charts the selected sheet columns (or the selected variable); with neither, an empty chart to set up. */
  const insertChart = (kind: ChartKind = 'auto') => {
    try {
      let columns = isVisible('sheet') ? sheetActions.current?.selectedColumns() ?? [] : [];
      if (!columns.length) columns = sheetColumns(store.workspace.value).filter((column) => column.nodeId === selectedVar.value);
      if (columns.length) {
        const chart = chartFromColumns(store.workspace.value, columns, kind);
        store.createPlot(chart.ySymbol, chart);
        if (!isVisible('sheet') && !isVisible('nodes')) showPane('sheet');
      } else {
        store.createPlot();
        openGraph();
      }
      operationError.value = '';
    } catch (error) { fail(error); }
  };
  const chartMenu = () => <FunctionMenu label="Chart" icon="chart" title="Chart the selected columns: the leftmost is the x axis" functions={CHART_CHOICES.map(([label]) => label)} onPick={(name) => insertChart(CHART_CHOICES.find(([label]) => label === name)![1])} />;

  const fitView = () => {
    const stage = stageRef.current;
    if (!stage) return;
    const boxes = [
      ...visualNodes(store.workspace.value).map((node) => ({ x: node.position.x, y: node.position.y, w: node.width, h: node.height })),
      ...(store.workspace.value.plots ?? []).map((plot) => ({ x: plot.position.x, y: plot.position.y, w: plot.size.width, h: plot.size.height })),
    ].filter((box) => Number.isFinite(box.x) && Number.isFinite(box.y));
    if (!boxes.length) { viewport.value = initialViewport; return; }
    const minX = Math.min(...boxes.map((b) => b.x)), minY = Math.min(...boxes.map((b) => b.y));
    const maxX = Math.max(...boxes.map((b) => b.x + b.w)), maxY = Math.max(...boxes.map((b) => b.y + b.h));
    const pad = 60, rect = stage.getBoundingClientRect();
    const scale = Math.max(0.42, Math.min(1.2, (rect.width - pad * 2) / (maxX - minX), (rect.height - pad * 2) / (maxY - minY)));
    viewport.value = { scale, x: (rect.width - (maxX - minX) * scale) / 2 - minX * scale, y: (rect.height - (maxY - minY) * scale) / 2 - minY * scale };
  };

  const focusEquation = () => {
    showPane('text');
    window.setTimeout(() => equationRef.current?.focus(), 30);
  };

  // Keep the workspace stored so a closed tab never loses work.
  useEffect(() => {
    const timer = window.setTimeout(persist, 400);
    return () => window.clearTimeout(timer);
  }, [store.text.value, store.documentId.value, files.value, store.hasUnsavedChanges]);
  useEffect(() => {
    const leave = () => { persist(); endSession(); };
    window.addEventListener('pagehide', leave);
    // Switching scratchpad tabs unmounts this view; write out the last keystrokes first.
    return () => { window.removeEventListener('pagehide', leave); persist(); };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 's') { event.preventDefault(); void saveFile(event.shiftKey); return; }
      if (key === 'p' && !event.shiftKey) { event.preventDefault(); void printReport(); return; }
      if (key === 'o') { event.preventDefault(); void chooseFile(); return; }
      if (compact && (key === 't' || key === 'n')) { event.preventDefault(); newWorkspace(); return; }
      if (compact && key === 'w') { event.preventDefault(); closeTab(shell.active); return; }
      if (key !== 'z' && key !== 'y') return;
      const editable = event.composedPath().find((item) =>
        item instanceof HTMLElement && (item.matches('input, textarea, math-field, [contenteditable="true"]'))) as HTMLElement | undefined;
      if (editable && !editable.matches('.workspace-editor, .cell-formula')) return;
      event.preventDefault();
      if (key === 'y' || event.shiftKey) store.redo(); else store.undo();
      operationError.value = '';
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [compact]);

  return (
    <div class={`app-shell ${themeClass.value} ${compact ? 'scratchpad' : ''}`}>
      {compact && scratchpadBar()}
      {!compact && <header class="titlebar">
        <div class="brand-lockup">
          <img class="brand-mark" src={`${import.meta.env.BASE_URL}icon.png`} alt="" />
          <div class="brand-name">Sailway</div>
        </div>
        <div class="quick-access">
          <button title="Save (Ctrl+S)" aria-label="Save file" disabled={saving.value} onClick={() => void saveFile()}><Icon name="save" size={16} /></button>
          <button title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!store.canUndo.value} onClick={() => { store.undo(); operationError.value = ''; }}><Icon name="undo" size={16} /></button>
          <button title="Redo (Ctrl+Y)" aria-label="Redo" disabled={!store.canRedo.value} onClick={() => { store.redo(); operationError.value = ''; }}><Icon name="redo" size={16} /></button>
        </div>
        <button class="titlebar-gear" title="Preferences" aria-label="Preferences" onClick={() => { openPane('prefs'); }}><Icon name="gear" size={16} /></button>
        <div class="doc-title">{documentName()}{isModified() ? ' •' : ''}<span> — Sailway</span></div>
      </header>}
      <input ref={fileInputRef} type="file" accept=".sail,.txt,text/plain" hidden onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void openFile(file);
      }} />
      {importing.value && <ImportDialog file={importing.value} onImport={finishImport} onClose={() => { importing.value = null; }} />}
      <input ref={csvInputRef} type="file" accept=".csv,.tsv,.txt,.xlsx,.xlsm,text/csv" hidden onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) importCsv(file);
      }} />
      {!compact && <RibbonTabs tab={ribbonTab.value} onTab={(tab) => { ribbonTab.value = tab; }} collapsed={ribbonCollapsed.value} onToggle={() => { ribbonCollapsed.value = !ribbonCollapsed.value; }} />}
      {!compact && !ribbonCollapsed.value && (
        <div class="ribbon" role="tabpanel">
          {ribbonTab.value === 'File' && <>
            <RibbonGroup label="Workspace">
              <RibbonButton icon="new" label="New" onClick={newWorkspace} title="Start a blank workspace" />
              <RibbonButton icon="open" label="Open" onClick={() => void chooseFile()} hint="Ctrl+O" />
              <RibbonButton icon="save" label="Save" onClick={() => void saveFile()} disabled={saving.value} hint="Ctrl+S" />
              <RibbonButton icon="saveas" label="Save As" onClick={() => void saveFile(true)} hint="Ctrl+Shift+S" />
            </RibbonGroup>
            <RibbonGroup label="Data">
              <RibbonButton icon="csvin" label="Import" onClick={() => csvInputRef.current?.click()} title="Add each CSV column as a variable (a one-time copy)" />
              <RibbonButton icon="link" label="Link data" onClick={() => void linkData()} disabled={linking.value} title="Link a CSV or Excel file: each column becomes a variable that Refresh reloads from the file" />
              <RibbonButton icon="reset" label="Refresh" onClick={() => void refreshLinked()} disabled={linking.value} title="Reload every linked variable from its file" />
              <RibbonButton icon="open" label="Relink" onClick={() => void refreshLinked(true)} disabled={linking.value} title="Choose the file again when it moved or this computer does not know where it is" />
              <RibbonButton icon="text" label="Download text" onClick={() => download(`${baseName()}.sail`, store.text.value)} title="Download the workspace text" />
            </RibbonGroup>
            <RibbonGroup label="Export">
              <RibbonButton icon="excel" label="Excel" onClick={() => void exportExcel()} disabled={exporting.value !== ''} title="Save the sheet, its formatting and graphs as an .xlsx workbook" />
              <RibbonButton icon="print" label="Print / PDF" onClick={() => void printReport()} disabled={exporting.value !== ''} title="Print the sheet, graphs and text. Choose Save as PDF in the print dialog for a PDF." hint="Ctrl+P" />
              <RibbonButton icon="csvout" label="CSV" onClick={exportCsv} title="Download all variables as columns" />
            </RibbonGroup>
            <RibbonGroup label="Settings">
              <RibbonButton icon="gear" label="Preferences" onClick={() => { openPane('prefs'); }} />
            </RibbonGroup>
          </>}
          {ribbonTab.value === 'Home' && <>
            <RibbonGroup label="Undo">
              <RibbonButton icon="undo" label="Undo" onClick={() => { store.undo(); operationError.value = ''; }} disabled={!store.canUndo.value} hint="Ctrl+Z" />
              <RibbonButton icon="redo" label="Redo" onClick={() => { store.redo(); operationError.value = ''; }} disabled={!store.canRedo.value} hint="Ctrl+Y" />
            </RibbonGroup>
            <RibbonGroup label="Clipboard">
              <RibbonButton icon="paste" label="Paste" onClick={() => void sheetActions.current?.paste()} hint="Ctrl+V" />
              <div class="rb-stack">
                <RibbonButton small icon="cut" label="Cut" onClick={() => sheetActions.current?.cut()} hint="Ctrl+X" />
                <RibbonButton small icon="copy" label="Copy" onClick={() => sheetActions.current?.copy()} hint="Ctrl+C" />
                <RibbonButton small icon="clear" label="Clear" onClick={() => sheetActions.current?.clear()} hint="Delete" />
              </div>
            </RibbonGroup>
            <RibbonGroup label="Font">
              <div class="rb-stack">
                <div class="rb-row">
                  <RibbonSelect label="Font size" value={String(styleNow().size)} options={FONT_SIZES} width={52} onChange={(value) => setStyle({ size: value === '12' ? null : Number(value) })} />
                  <RibbonButton small glyph="b" label="" title="Bold (Ctrl+B)" hint="x.FontWeight" active={styleNow().bold} onClick={() => setStyle({ bold: !styleNow().bold })} />
                  <RibbonButton small glyph="i" label="" title="Italic (Ctrl+I)" hint="x.FontAngle" active={styleNow().italic} onClick={() => setStyle({ italic: !styleNow().italic })} />
                  <RibbonButton small glyph="u" label="" title="Underline (Ctrl+U)" hint="x.FontUnderline" active={styleNow().underline} onClick={() => setStyle({ underline: !styleNow().underline })} />
                </div>
                <div class="rb-row">
                  <RibbonColor label="Text" glyph="color" title="Text color" value={styleNow().color} onChange={(color) => setStyle({ color })} />
                  <RibbonColor label="Fill" glyph="fill" title="Fill color" value={styleNow().fill} onChange={(color) => setStyle({ fill: color })} />
                </div>
              </div>
            </RibbonGroup>
            <RibbonGroup label="Alignment">
              <div class="rb-stack">
                <div class="rb-row">
                  <RibbonButton small icon="alignleft" label="" title="Align left" active={styleNow().align === 'left'} onClick={() => setStyle({ align: 'left' })} />
                  <RibbonButton small icon="aligncenter" label="" title="Align center" active={styleNow().align === 'center'} onClick={() => setStyle({ align: 'center' })} />
                  <RibbonButton small icon="alignright" label="" title="Align right" active={styleNow().align === 'right'} onClick={() => setStyle({ align: 'right' })} />
                </div>
                <div class="rb-row"><RibbonButton small icon="clear" label="Clear format" onClick={clearStyle} /></div>
              </div>
            </RibbonGroup>
            <RibbonGroup label="Header">
              <div class="rb-stack">
                <div class="rb-row">
                  <RibbonButton small icon="alignleft" label="" title="Align the name left (x.HeaderAlignment)" active={(currentFormat().HeaderAlignment ?? 'left') === 'left'} onClick={() => applyFormat({ HeaderAlignment: null })} />
                  <RibbonButton small icon="aligncenter" label="" title="Center the name" active={currentFormat().HeaderAlignment === 'center'} onClick={() => applyFormat({ HeaderAlignment: 'center' })} />
                  <RibbonButton small icon="alignright" label="" title="Align the name right" active={currentFormat().HeaderAlignment === 'right'} onClick={() => applyFormat({ HeaderAlignment: 'right' })} />
                </div>
                <div class="rb-row rb-caption">Name alignment</div>
              </div>
            </RibbonGroup>
            <RibbonGroup label="Number">
              <div class="rb-stack">
                <div class="rb-row">
                  <label class="rb-select" title="Number format (x.NumberFormat)">
                    <select value={currentFormat().NumberFormat ?? 'general'} style={{ width: 92 }} onChange={(event) => applyFormat({ NumberFormat: event.currentTarget.value as VariableFormat['NumberFormat'] })}>
                      <option value="general">General</option><option value="number">Number</option><option value="percent">Percent</option><option value="scientific">Scientific</option>
                    </select>
                  </label>
                  <RibbonButton small glyph="+" label="" title="More decimal places (x.Decimals)" onClick={() => applyFormat({ Decimals: Math.min(12, (currentFormat().Decimals ?? defaultDecimals(currentFormat())) + 1) })} />
                  <RibbonButton small glyph="-" label="" title="Fewer decimal places" onClick={() => applyFormat({ Decimals: Math.max(0, (currentFormat().Decimals ?? defaultDecimals(currentFormat())) - 1) })} />
                </div>
              </div>
            </RibbonGroup>
            <RibbonGroup label="Variable">
              <div class="rb-stack">
                <label class="rb-field">Name <input key={`name-${selectedNodeIds()[0] ?? ''}-${selectedLabel()}`} defaultValue={selectedLabel()} placeholder={selectedSymbol()} disabled={!selectedSymbol()} aria-label="Variable name" title="The name shown in headers (x.name)" onKeyDown={(event) => { if (event.key === 'Enter') { event.currentTarget.blur(); } else if (event.key === 'Escape') { event.currentTarget.value = selectedLabel(); event.currentTarget.blur(); } }} onBlur={(event) => labelSelected(event.currentTarget.value, event.currentTarget)} /></label>
                <label class="rb-field">Symbol <input key={`sym-${selectedNodeIds()[0] ?? ''}`} defaultValue={selectedSymbol()} disabled={!selectedSymbol()} aria-label="Variable symbol" onKeyDown={(event) => { if (event.key === 'Enter') { event.currentTarget.blur(); } else if (event.key === 'Escape') { event.currentTarget.value = selectedSymbol(); event.currentTarget.blur(); } }} onBlur={(event) => renameSelected(event.currentTarget.value, event.currentTarget)} /></label>
              </div>
            </RibbonGroup>
            <RibbonGroup label="Variables">
              <RibbonButton icon="plus" label="New variable" onClick={() => { newVariable(); }} />
              <RibbonButton icon="trash" label="Delete variable" onClick={deleteVariable} />
            </RibbonGroup>
            <RibbonGroup label="Analyze">
              <FunctionMenu functions={['sum', 'mean', 'median', 'std', 'min', 'max', 'cumsum', 'sqrt', 'abs']} onPick={applyFunction} />
              {chartMenu()}
            </RibbonGroup>
          </>}
          {ribbonTab.value === 'Insert' && <>
            <RibbonGroup label="Data">
              <RibbonButton icon="plus" label="Variable" onClick={() => { newVariable(); }} />
              <RibbonButton icon="sigma" label="Equation" onClick={focusEquation} title="Type a definition with the visual equation editor" />
              <RibbonButton icon="csvin" label="CSV" onClick={() => csvInputRef.current?.click()} />
            </RibbonGroup>
            <RibbonGroup label="Functions">
              <FunctionMenu functions={oneArgumentFunctions()} onPick={applyFunction} />
            </RibbonGroup>
            <RibbonGroup label="Charts">
              {chartMenu()}
            </RibbonGroup>
          </>}
          {ribbonTab.value === 'Sheet' && <>
            <RibbonGroup label="Borders">
              <div class="rb-stack">
                <div class="rb-row">
                  <label class="rb-select" title="Border line style"><select value={borderStyle.value} style={{ width: 76 }} disabled={!canDecorate()} onChange={(event) => { borderStyle.value = event.currentTarget.value as 'solid'; setStyle({ borderStyle: borderStyle.value }); }}>
                    <option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option><option value="double">Double</option>
                  </select></label>
                  <label class="rb rb-small rb-color" title="Border color"><b class="rb-glyph" style={{ borderBottom: `3px solid ${borderColor.value}` }}>▦</b><span>Color</span><input type="color" value={borderColor.value} disabled={!cellMode()} onInput={(event) => { borderColor.value = event.currentTarget.value; setStyle({ borderColor: borderColor.value }); }} /></label>
                </div>
                <div class="rb-row">
                  <label class="rb-select" title="Apply borders to the selected cells or variables"><select value="" style={{ width: 118 }} disabled={!canDecorate()} onChange={(event) => { const v = event.currentTarget.value; if (v === 'all' || v === 'outer' || v === 'none') applyBorders(v); event.currentTarget.value = ''; }}>
                    <option value="">Borders…</option><option value="all">All borders</option><option value="outer">Outside borders</option><option value="none">No borders</option>
                  </select></label>
                </div>
              </div>
            </RibbonGroup>
            <RibbonGroup label="Table styles">
              <div class="rb-row">
                {(Object.keys(TABLE_STYLES) as TableStyle[]).map((style) => (
                  <button key={style} class="table-style-button" disabled={!canDecorate()} title={`Apply the ${TABLE_STYLES[style].label} table style to the selected cells or variables`} aria-label={`${TABLE_STYLES[style].label} table style`} onMouseDown={(event) => event.preventDefault()} onClick={() => applyTableStyle(style)}>
                    <i style={{ background: TABLE_STYLES[style].header }} /><i style={{ background: TABLE_STYLES[style].band }} /><i style={{ background: '#fff' }} /><span>{TABLE_STYLES[style].label}</span>
                  </button>
                ))}
              </div>
            </RibbonGroup>
            <RibbonGroup label="Numbers">
              <div class="rb-stack">
                <label class="rb-check" title="Line numbers up on the decimal point (x.AlignDecimal)"><input type="checkbox" checked={currentFormat().AlignDecimal === true} onChange={(event) => applyFormat({ AlignDecimal: event.currentTarget.checked ? true : null })} /> Align decimals</label>
                <label class="rb-field">Unit <input key={`unit-${selectedNodeIds()[0] ?? ''}`} defaultValue={currentFormat().Unit ?? ''} disabled={!selectedSymbol()} aria-label="Unit" placeholder="m/s" onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} onBlur={(event) => { const unit = event.currentTarget.value.trim(); if (unit !== (currentFormat().Unit ?? '')) applyFormat({ Unit: unit || null }); }} /></label>
              </div>
            </RibbonGroup>
          </>}
          {ribbonTab.value === 'Nodes' && <>
            <RibbonGroup label="Node canvas">
              <RibbonButton icon="fit" label="Fit" onClick={() => { showPane('nodes'); window.setTimeout(fitView, 30); }} />
              <RibbonButton icon="zoomin" label="Zoom in" onClick={() => { viewport.value = { ...viewport.value, scale: Math.min(1.7, viewport.value.scale + 0.1) }; }} />
              <RibbonButton icon="zoomout" label="Zoom out" onClick={() => { viewport.value = { ...viewport.value, scale: Math.max(0.42, viewport.value.scale - 0.1) }; }} />
              <RibbonButton icon="reset" label="Reset" onClick={() => { viewport.value = initialViewport; }} />
              <RibbonButton icon="hand" label="Pan" active={panTool.value} title="Drag empty canvas to pan. Turn off to make plain drags select nodes." onClick={() => setPanTool(!panTool.value)} />
            </RibbonGroup>
            <RibbonGroup label="Selected node">
              <div class="rb-stack">
                <RibbonButton small icon="restore" label="Collapse" onClick={() => applyFormat({ Collapsed: true })} title="Collapse the selected nodes (x.Collapsed)" />
                <RibbonButton small icon="maximize" label="Expand" onClick={() => applyFormat({ Collapsed: null })} title="Expand the selected nodes" />
              </div>
            </RibbonGroup>
            <RibbonGroup label="Values">
              <label class="rb-field">Cells per variable <input type="number" class="pref-number" min={1} max={10000} step={1} value={prefs.value.nodeCellLimit} onChange={(event) => setCellLimit(event.currentTarget)} /></label>
            </RibbonGroup>
          </>}
          {ribbonTab.value === 'View' && <>
            <RibbonGroup label="Views">
              {(['text', 'nodes', 'sheet'] as const).map((id) => (
                <RibbonButton key={id} icon={PANE_ICONS[id]} label={PANE_LABELS[id]} active={isVisible(id)} title={`Show or hide the ${PANE_LABELS[id]} view (Ctrl+click on the bottom bar selects several)`} onClick={() => selectPane(id, true)} />
              ))}
            </RibbonGroup>
            {(isDesktop || import.meta.env.DEV) && <RibbonGroup label="Window">
              <RibbonButton icon="popin" label="Scratchpad" title="Switch to the compact scratchpad window" onClick={() => { persist(); shell.collapse(); }} />
            </RibbonGroup>}
            <RibbonGroup label="Theme">
              <label class="rb-select" title="Worksheet colors"><select value={prefs.value.theme} style={{ width: 120 }} onChange={(event) => setPreferences({ ...prefs.value, theme: event.currentTarget.value as Preferences['theme'] })}>
                <option value="system">Match system</option><option value="light">Light</option><option value="dark">Dark</option><option value="honey">Honey</option>
              </select></label>
            </RibbonGroup>
            <RibbonGroup label="Graphs">
              <RibbonButton icon="chart" label="Graph settings" active={graphOpen.value} onClick={() => { if (graphOpen.value) closeGraph(); else openGraph(); }} />
            </RibbonGroup>
          </>}
          {ribbonTab.value === 'Help' && <>
            <RibbonGroup label="Reference">
              <RibbonButton icon="help" label="Syntax" onClick={() => { openPane('help'); }} />
              <RibbonButton icon="book" label="Functions" onClick={() => { openPane('help'); window.setTimeout(() => document.getElementById('help-functions')?.scrollIntoView(), 30); }} />
            </RibbonGroup>
            <RibbonGroup label="About">
              <div class="about-box">Sailway {APP_VERSION}<br />The text is the source of truth; Sheet and Nodes are live views of it.</div>
            </RibbonGroup>
          </>}
        </div>
      )}

      <main
        ref={shellRef}
        class="workspace-shell panes"
        style={{ '--output-width': `${outputWidth.value}px` }}
      >
        <section
          class={`canvas-stage ${paneProps('nodes').hiddenClass} ${panning.value ? 'panning' : ''} ${panTool.value ? 'pan-tool' : ''} ${marquee.value ? 'marqueeing' : ''}`}
          style={paneProps('nodes').style}
          ref={stageRef}
          onPointerDown={startPan}
          onWheel={zoomAt}
          aria-label="Node graph canvas"
        >
          <div class="canvas-grid" />
          {marquee.value && stageRef.current && (() => {
            const rect = stageRef.current!.getBoundingClientRect(), box = marquee.value!;
            return <div class="selection-box" style={{ left: Math.min(box.x1, box.x2) - rect.left, top: Math.min(box.y1, box.y2) - rect.top, width: Math.abs(box.x2 - box.x1), height: Math.abs(box.y2 - box.y1) }} />;
          })()}
          <div class="scene" style={viewStyle}>
            <svg class="wire-layer" width="4200" height="3200" aria-hidden="true">
              {workspace.wires.map((wire, wireIndex) => (
                (() => {
                  const source = workspace.nodes.find((node) => node.id === wire.from.nodeId);
                  const target = workspace.nodes.find((node) => node.id === wire.to.nodeId);
                  const internal = source?.groupId !== undefined && source.groupId === target?.groupId;
                  if (internal) return null;
                  const from = portPoint(visual, wire.from, 'output');
                  const to = portPoint(visual, wire.to, 'input');
                  const sourceVisual = visual.find((item) => item.members.some((member) => member.id === wire.from.nodeId));
                  const targetVisual = visual.find((item) => item.members.some((member) => member.id === wire.to.nodeId));
                  if (!from || !to || !sourceVisual || !targetVisual) return null;
                  const gradientId = `wire-gradient-${wireIndex}`;
                  return (
                <g key={wire.id}>
                <defs>
                  <linearGradient id={gradientId} data-wire-gradient={wire.id} gradientUnits="userSpaceOnUse" x1={from.x} y1={from.y} x2={to.x} y2={to.y}>
                    <stop offset="0%" stop-color={portColor(sourceVisual, wire.from, 'output')} />
                    <stop offset="100%" stop-color={portColor(targetVisual, wire.to, 'input')} />
                  </linearGradient>
                </defs>
                <path
                  class="wire"
                  stroke={`url(#${gradientId})`}
                  data-wire-id={wire.id}
                  d={wirePath(from, to)}
                  onClick={() => {
                    try { store.disconnect(wire.id); operationError.value = ''; }
                    catch (error) { operationError.value = error instanceof Error ? error.message : String(error); }
                  }}
                />
                </g>
                  );
                })()
              ))}
              {wireDraft.value && (
                <path class="wire wire-draft" d={wireDraft.value.direction === 'output'
                  ? wirePath(portPoint(visual, wireDraft.value.port, 'output'), wireDraft.value.point)
                  : wirePath(wireDraft.value.point, portPoint(visual, wireDraft.value.port, 'input'))} />
              )}
            </svg>

            {snapPreview.value && store.parseError.value === null && (
              <div
                class="snap-ghost"
                style={{
                  left: snapPreview.value.position.x,
                  top: snapPreview.value.position.y,
                  width: workspace.nodes.find((node) => node.id === snapPreview.value?.nodeId)?.size.width,
                  height: workspace.nodes.find((node) => node.id === snapPreview.value?.nodeId)?.size.height,
                }}
              />
            )}

            {visual.map((visualNode) => {
              const node = visualNode.members[0];
              const grouped = visualNode.members.length > 1;
              const group = workspace.groups.find((item) => item.id === node.groupId);
              const label = group?.name ?? group?.calculatorAlias ?? node.calculatorCommand?.name ?? node.calculatorCommand?.alias ?? node.title;
              const renderPort = ({ node: owner, cell }: { node: GraphNode; cell: CellModel }, direction: 'input' | 'output') => {
                const ref = { nodeId: owner.id, cellId: cell.id };
                const active = wireDraft.value?.direction === direction && wireDraft.value.port.nodeId === owner.id && wireDraft.value.port.cellId === cell.id;
                return (
                  <button
                    key={`${owner.id}-${cell.id}`}
                    class={`port ${direction}-port ${active ? 'port-active' : ''} ${wireDraft.value && wireDraft.value.direction !== direction ? 'port-ready' : ''}`}
                    style={{ backgroundColor: portColor(visualNode, ref, direction) }}
                    data-port-direction={direction}
                    data-node-id={owner.id}
                    data-cell-id={cell.id}
                    aria-label={`${direction === 'input' ? 'Input dependency' : 'Output'} ${owner.title}.${cell.name}`}
                    title={`${direction === 'input' ? 'Dependency' : 'Output'}: ${owner.title}.${cell.name}`}
                    onPointerDown={(event) => {
                      if (event.button !== 0) return;
                      event.preventDefault();
                      event.stopPropagation();
                      const point = portPoint(visual, ref, direction);
                      if (point) wireDraft.value = { port: ref, direction, point };
                    }}
                    onPointerUp={() => { connectPorts(ref, direction); }}
                  />
                );
              };
              return (
              <article
                class={`node-card ${grouped ? 'node-grouped' : ''} ${visualNode.members.some((member) => member.id === selectedVar.value || member.canonicalId === selectedVar.value || picked.value.includes(member.id)) ? 'node-selected' : ''}`}
                key={visualNode.id}
                data-node-id={node.id}
                style={{ left: visualNode.position.x, top: visualNode.position.y, width: visualNode.width, minHeight: visualNode.height }}
              >
                <header class="node-header" onPointerDown={(event) => {
                  const ids = visualNode.members.map((member) => member.id);
                  if ((event.shiftKey || event.ctrlKey || event.metaKey) && event.button === 0) {
                    const current = picked.value.length ? picked.value : selectedVar.value ? visual.find((item) => item.members.some((member) => member.id === selectedVar.value || member.canonicalId === selectedVar.value))?.members.map((member) => member.id) ?? [] : [];
                    const has = ids.every((id) => current.includes(id));
                    picked.value = has ? current.filter((id) => !ids.includes(id)) : [...new Set([...current, ...ids])];
                    selectedVar.value = picked.value[0] ?? null;
                    return;
                  }
                  if (!ids.some((id) => picked.value.includes(id))) picked.value = [];
                  selectedVar.value = node.canonicalId ?? node.id;
                  startDrag(node, event.currentTarget.parentElement as HTMLElement, event);
                }}>
                  <span class="node-drag-grip" aria-hidden="true">⠿</span>
                  <span class="node-title"><EditableName dragThrough value={label} kind="node" onSave={(name) => rename('node', node.id, name)} /></span>
                  <span class="node-type">{grouped ? `${visualNode.members.length} variables` : node.id}</span>
                  <button class="node-action" title={visualNode.collapsed ? 'Expand' : 'Collapse'} aria-label={visualNode.collapsed ? 'Expand node' : 'Collapse node'} onPointerDown={(event) => event.stopPropagation()} onClick={() => applyFormat({ Collapsed: visualNode.collapsed ? null : true }, visualNode.members.map((member) => member.id))}>{visualNode.collapsed ? '▸' : '▾'}</button>
                  <button class="node-action node-delete" title="Delete node" aria-label={`Delete ${visualNode.members.map((member) => member.title).join(', ')}`} onPointerDown={(event) => event.stopPropagation()} onClick={() => requestDelete(visualNode.members.map((member) => member.id))}>×</button>
                </header>
                <div class="node-ports input-ports">{visualNode.inputs.map((port) => renderPort(port, 'input'))}</div>
                <div class="node-ports output-ports">{visualNode.outputs.map((port) => renderPort(port, 'output'))}</div>
                <div class="node-columns">
                  {visualNode.members.flatMap((member) => member.outputs.map((cell) => (
                  <section class="node-column output-column" key={`${member.id}-${cell.id}`} style={{ flex: `${member.size.width / member.outputs.length} 1 0` }}>
                    <div class="column-heading" style={{ justifyContent: member.format?.HeaderAlignment === 'center' ? 'center' : member.format?.HeaderAlignment === 'right' ? 'flex-end' : undefined }}>
                      <span class="column-name"><EditableName value={cell.name} kind="variable" color={portColor(visualNode, { nodeId: member.id, cellId: cell.id }, 'output')} onSave={(name) => rename('variable', member.id, name)} />{member.format?.Unit && <em class="unit-badge">{member.format.Unit}</em>}</span>
                      {grouped && <button class="node-action" title={`Ungroup ${member.title}`} aria-label={`Ungroup ${member.title}`} onClick={() => {
                        try { store.ungroupNode(member.id); operationError.value = ''; }
                        catch (error) { operationError.value = error instanceof Error ? error.message : String(error); }
                      }}>↗</button>}
                    </div>
                      <div class="grid-row" style={{ minHeight: visualNode.collapsed ? 30 : cellRowHeight(cell) }}>
                        <div class="cell-content">
                        <FormulaInput
                          cell={cell}
                          onHistoryBreak={() => store.breakHistoryGroup()}
                          onEdit={(formula, group) => {
                            try { store.setCellFormula(member.id, cell.id, formula, undefined, group ? `${member.id}:${cell.id}:${group}` : undefined); operationError.value = ''; }
                            catch (error) { operationError.value = error instanceof Error ? error.message : String(error); }
                          }}
                        />
                        <ValueGrid
                          preview={resizePreview.value?.nodeId === member.id && resizePreview.value.cellId === cell.id ? resizePreview.value : null}
                          resizable={!visualNode.collapsed && isIndependentLiteral(member)}
                          onResizeStart={(axis, event, grid) => startResize(member, cell, axis, event, grid)}
                          value={cell.value}
                          format={member.format}
                          cellFormatAt={(row, column) => { const place = placements.get(member.id); return place ? cellFormats[cellKey(place.col + column, place.row + 1 + row)] : undefined; }}
                          collapsed={visualNode.collapsed}
                          onExpand={() => applyFormat({ Collapsed: null }, visualNode.members.map((member) => member.id))}
                          onEdit={isLiteralCell(cell) && member.inputs.every((input) => input.id === 'arg-self')
                            ? (row, column, input) => editGridValue(member.id, cell, row, column, input)
                            : undefined}
                        />
                        </div>
                        {cell.error && <span class="cell-error" role="img" aria-label={`Invalid formula: ${cell.error}`} title={cell.error}>!</span>}
                      </div>
                      {(member.source === 'calculator' || member.source === 'calculator-view') && member.inputs.length === 1 && member.inputs[0].id === 'arg-self' && member.parameters === undefined && !visualNode.collapsed && (
                        <AppendRow store={store} node={member} cell={cell} />
                      )}
                  </section>
                  )))}
                </div>
              </article>
              );
            })}
            {(workspace.plots ?? []).map((plot) => (
              <GraphView key={plot.id} store={store} plotId={plot.id} scale={viewport.value.scale} onSelect={() => { selectedVar.value = null; }} onSettings={openGraph} />
            ))}
          </div>
          <div class="canvas-toolbar">
            <button title="Zoom out" onClick={() => { viewport.value = { ...viewport.value, scale: Math.max(0.42, viewport.value.scale - 0.1) }; }}>−</button>
            <span>{Math.round(viewport.value.scale * 100)}%</span>
            <button title="Zoom in" onClick={() => { viewport.value = { ...viewport.value, scale: Math.min(1.7, viewport.value.scale + 0.1) }; }}>＋</button>
            <span class="toolbar-separator" />
            <button class={panTool.value ? 'active' : ''} aria-pressed={panTool.value} title={panTool.value ? 'Pan (default): drag the canvas to move it, flick to throw it; Shift or Ctrl+drag selects. Click to make plain drags select instead.' : 'Pan tool off: plain drags select nodes. Click to make drags pan (middle mouse, Alt+drag or Space+drag always pan).'} aria-label="Pan tool" onClick={() => setPanTool(!panTool.value)}><Icon name="hand" size={16} /></button>
            <span class="toolbar-separator" />
            <button title="Reset canvas view to the origin" aria-label="Reset to origin" onClick={() => { viewport.value = initialViewport; }}>⌂</button>
            <button title="Zoom to fit all nodes and graphs" aria-label="Zoom to fit" onClick={fitView}><Icon name="fit" size={16} /></button>
          </div>
          {snapPreview.value && store.parseError.value === null && <div class="snap-hint">Release to merge grids</div>}
          {!isVisible('text') && (operationError.value || store.parseError.value) && (
            <div class="canvas-error" role="alert">{operationError.value || store.parseError.value}</div>
          )}
        </section>
        <div class={`sheet-pane ${paneProps('sheet').hiddenClass}`} style={paneProps('sheet').style}>
          <SheetView store={store} selectedVar={selectedVar} actions={sheetActions} onGraphSettings={openGraph} onChart={insertChart} onCsv={importCsv} onError={(message) => { operationError.value = message; }} />
        </div>
        {graphOpen.value && <div class={`graph-pane ${paneProps('graph').hiddenClass}`} style={paneProps('graph').style}><GraphPanel store={store} onClose={closeGraph} /></div>}

        {visiblePanes().map((id, index, list) => index < list.length - 1 && (
          <div
            key={`divider-${id}`}
            class="pane-divider"
            role="separator"
            aria-orientation="vertical"
            aria-label={`Resize ${PANE_LABELS[id]} and ${PANE_LABELS[list[index + 1]]}`}
            style={{ order: paneOrder.value.indexOf(id) * 2 + 1 }}
            onPointerDown={(event) => startDivider(id, list[index + 1], event as PointerEvent)}
            onPointerMove={(event) => moveDivider(event as PointerEvent)}
            onPointerUp={endDivider}
            onPointerCancel={endDivider}
            onDblClick={() => { paneWeights.value = { ...paneWeights.value, ...DEFAULT_WEIGHTS }; localStorage.setItem(WEIGHT_KEY, JSON.stringify(paneWeights.value)); }}
            title="Drag to resize; double-click to reset the widths"
          />
        ))}
      <div class={`info-pane home-pane ${paneProps('home').hiddenClass}`} style={paneProps('home').style}>
        <HomeView
          hasDocument
          documentName={documentName()}
          unsaved={isModified()}
          temporary={temporary.value.filter((record) => record.id !== currentMeta().slot)}
          onOpenTemporary={openTemporary}
          onDeleteTemporary={deleteTemporary}
          onShowFolder={isDesktop ? () => void showTemporaryFolder().catch(fail) : undefined}
          variables={visual.length}
          files={recents.value}
          startOnHome={prefs.value.startOnHome}
          onStartOnHome={(value) => setPreferences({ ...prefs.value, startOnHome: value })}
          onBack={() => selectPane('text', false)}
          onBlank={newWorkspace}
          onTemplate={openTemplate}
          onBrowse={() => void chooseFile()}
          onImportCsv={() => csvInputRef.current?.click()}
          onOpen={(file) => void openRecent(file)}
          onPin={(file) => updateRecents(recents.value.map((item) => item.id === file.id ? { ...item, pinned: !item.pinned } : item))}
          onRemove={(file) => void removeRecent(file)}
        />
      </div>
      {prefsOpen.value && (
        <div class={`info-pane prefs-pane ${paneProps('prefs').hiddenClass}`} style={paneProps('prefs').style}>
          <section class="info-body" aria-labelledby="prefs-title">
            <div class="help-header">
              <div><div class="panel-kicker">SAVED ON THIS COMPUTER</div><h2 id="prefs-title">Preferences</h2></div>
              <button class="panel-collapse" onClick={() => closePane('prefs')} aria-label="Close preferences">×</button>
            </div>
            <div class="help-content">
              <h3>Startup</h3>
              {([['fresh', 'Fresh: a new workspace each time. Unsaved ones are kept under New workspaces on Home.'], ['project', 'Project: reopen the workspace you were last working on']] as const).map(([value, text]) => (
                <label class="check-row" key={value}><input type="radio" name="startup" checked={prefs.value.startup === value} onChange={() => setStartup(value)} /> {text}</label>
              ))}
              <label class="check-row"><input type="checkbox" checked={prefs.value.startOnHome} onChange={(event) => setPreferences({ ...prefs.value, startOnHome: event.currentTarget.checked })} /> Open on the Home page</label>
              <h3>Appearance</h3>
              {([['system', 'Match system'], ['light', 'Light worksheet'], ['dark', 'Dark worksheet'], ['honey', 'Honey']] as const).map(([value, text]) => (
                <label class="check-row" key={value}><input type="radio" name="theme" checked={prefs.value.theme === value} onChange={() => setPreferences({ ...prefs.value, theme: value })} /> {text}</label>
              ))}
              <h3>Deleting a node with several variables</h3>
              {([['ask', 'Ask every time'], ['node', 'Delete only the node (keep the variables)'], ['variables', 'Delete the node and all its variables']] as const).map(([value, text]) => (
                <label class="check-row" key={value}><input type="radio" name="delete-behavior" checked={prefs.value.deleteGroupBehavior === value} onChange={() => setPreferences({ ...prefs.value, deleteGroupBehavior: value })} /> {text}</label>
              ))}
              <h3>Nodes view</h3>
              <label class="check-row">Show at most <input type="number" class="pref-number" min={1} max={10000} step={1} value={prefs.value.nodeCellLimit} aria-label="Cells shown per variable in a node" onChange={(event) => setCellLimit(event.currentTarget)} /> cells per variable</label>
              <p class="pref-note">Larger values stay complete in the text, the sheet and graphs; a node only draws the first cells. Drawing thousands of cells slows the Nodes view.</p>
              <h3 class="project-setting">This project</h3>
              <p class="pref-note">Saved in the workspace file as an <code>AngleMode("…")</code> line at the top. You can also call it again further down to switch units for the lines after it.</p>
              <div class="pref-title">Angle unit</div>
              <AngleChoice store={store} name="angle-prefs" onError={fail} />
              <div class="pref-title">Number format</div>
              <NumberChoice store={store} onError={fail} />
              <p class="pref-note">Saved as a <code>NumberFormat("…", decimals)</code> line at the top. Move it, or call it again, to format only the lines below it. It changes what is shown, not the values.</p>
            </div>
          </section>
        </div>
      )}
      {helpOpen.value && (
        <div class={`info-pane help-pane ${paneProps('help').hiddenClass}`} style={paneProps('help').style}>
          <section class="info-body" aria-labelledby="help-title">
            <div class="help-header">
              <div><div class="panel-kicker">QUICK REFERENCE</div><h2 id="help-title">Syntax &amp; controls</h2></div>
              <button class="panel-collapse" onClick={() => closePane('help')} aria-label="Close help">×</button>
            </div>
            <div class="help-content">
              <h3>Write a workspace</h3>
              <pre><code>{`x = [1, 2, 3]
y = [4, 5, 6]
f = x + y
square(t) = t^2`}</code></pre>
              <p>Type one expression per line. Define variables and functions before using them. Each definition starts as a node, and references create dependency wires. One-dimensional vectors display vertically; <code>[[1, 2, 3]]</code> is a row vector. Use the separate Type here box for visual equation entry.</p>
              <h3>Automatic layout</h3>
              <p>Use <code>Node(x, y, pos=(2, 5), size=(400, 200))</code> to group and place variables. Without position or size, a deterministic horizontal DAG layout infers them. Explicit geometry is preserved.</p>
              <h3>Graphs</h3>
              <pre><code>{`x = [1, 2, 3]
y = [2, 4, 6]
z = [3, 6, 9]
G = Graph(y, Series(z, "Second", "#0073d4"), x=x)`}</code></pre>
              <p>Open Graphs to create and configure a plot. Choose a chart type, axes, series and appearance; all settings are saved in the Graph statement. Drag a graph header or its lower-right corner to move or resize it.</p>
              <h3>Sheet</h3>
              <ul>
                <li>Each variable is a bordered block: its name on top, its values below. Type in any cell to edit, Enter/Tab to move, F2 to edit in place, Delete to clear.</li>
                <li>Drag a block by its name to move it to any cell; the spot is saved as <code>x.Column</code> and <code>x.Row</code>. Type a name or values into any empty cell to start a new variable there.</li>
                <li>Start an entry with <code>=</code> (for example <code>=x*2</code>) to give the whole variable a formula; computed columns are shaded.</li>
                <li>Copy and paste work with Excel (tab-separated); pasting into empty columns creates new variables.</li>
                <li>The Name box accepts a cell like <code>B3</code> or a variable name.</li>
              </ul>
              <h3>Angle unit</h3>
              <pre><code>{`AngleMode("degrees")
x = sin(30)`}</code></pre>
              <p>The first line sets radians or degrees for trigonometry (<code>sin</code>, <code>cos</code>, <code>asin</code>, <code>atan2</code> and friends). Call it again further down to switch for the lines after it. Preferences edits that first line for you.</p>
              <h3>Formatting (MATLAB-style properties)</h3>
              <pre><code>{`x.FontWeight = "bold"
x.FontAngle = "italic"
x.FontUnderline = true
x.Color = "#c00000"
x.BackgroundColor = "#fff2cc"
x.HorizontalAlignment = "center"
x.FontSize = 14
x.Collapsed = true
x.NumberFormat = "number"      # general, number, percent, scientific
x.Decimals = 2
x.AlignDecimal = true
x.Unit = "m/s"
x.HeaderAlignment = "center"   # the name, independent of the values
x.Column = 3                    # sheet position
x.Row = 1`}</code></pre>
              <h3>Cell decoration (sheet)</h3>
              <pre><code>{`Format("B2:D5", FontWeight="bold", BackgroundColor="#fff2cc", Borders="TRBL")
ColumnWidth(3, 140)`}</code></pre>
              <p>With the Sheet visible, the Home ribbon (font, color, fill, alignment, borders and table styles) decorates the selected cells and writes <code>Format</code> lines. Without it, the ribbon decorates the selected variable instead. <code>Borders</code> is made of the letters T, R, B, L. Drag a column letter's right edge to set its width; double-click it to reset. Ctrl+B, Ctrl+I and Ctrl+U work in the sheet.</p>
              <p>The Home ribbon writes these lines for you; you can also type them. Typing <code>name = expr</code> in a variable's expression box renames the variable to <code>name</code>; a leading <code>=</code> is ignored.</p>
              <h3 id="help-functions">Functions</h3>
              <input class="function-search" type="search" placeholder="Search every function (for example mean, stdev, matrix)" value={fnQuery.value} onInput={(event) => { fnQuery.value = event.currentTarget.value; }} aria-label="Search functions" />
              <table class="function-table"><tbody>
                {(() => {
                  const q = fnQuery.value.trim().toLowerCase();
                  const listed = new Set([...FUNCTION_HELP.flatMap((item) => item.names), ...FUNCTION_REFERENCE.map((item) => item.name)].map((name) => name.toLowerCase()));
                  const rows = [
                    ...FUNCTION_HELP.map((item) => ({ key: `s-${item.names[0]}`, names: item.names.join(' '), signature: item.signature, text: item.description })),
                    ...FUNCTION_REFERENCE.map((item) => ({ key: `r-${item.name}`, names: item.name, signature: item.signature, text: item.summary })),
                    ...(mathFunctionHelp().filter((item) => !listed.has(item.names[0].toLowerCase())).map((item) => ({ key: `m-${item.names[0]}`, names: item.names.join(' '), signature: item.signature, text: item.description }))),
                  ].filter((row) => !q || `${row.names} ${row.signature} ${row.text}`.toLowerCase().includes(q));
                  return rows.length ? rows.map((row) => <tr key={row.key}><td><code>{row.signature}</code></td><td>{row.text}</td></tr>) : <tr><td colSpan={2}>No function matches "{fnQuery.value}".</td></tr>;
                })()}
              </tbody></table>
              <h3>Canvas controls</h3>
              <ul>
                <li>Use New, Open (Ctrl/Cmd+O), and Save (Ctrl/Cmd+S) for local workspaces. Changes that would be lost prompt before a workspace is replaced; in Fresh startup, unsaved new workspaces are kept on Home.</li>
                <li>Undo and Redo also work with Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z (or Ctrl+Y). Ctrl/Cmd+C copies selected text.</li>
                <li>Drag empty space to select several nodes (Shift or Ctrl adds). Pan with the hand tool in the zoom controls, the middle mouse button, Alt+drag or Space+drag; use the wheel or bottom controls to zoom.</li>
                <li>Drag a node header to move it, or use its lower-right corner to resize it. Drop nodes together to combine their variables; use ↗ above a variable to separate it.</li>
                <li>Drag between an input and output notch in either direction. Reconnecting an input replaces that symbol in its formula; the new source must be defined first.</li>
                <li>Colored notches identify input and output positions. Internal dependencies remain connected without visible wires.</li>
                <li>Edit plain-text formulas in cells. Changes recalculate downstream nodes.</li>
                <li>Click a node title or variable label to rename it. Drag the separators to resize the text and output panels.</li>
                <li>Edit or paste Sailway Text in the left panel to reconstruct the canvas. Line results appear to its right.</li>
              </ul>
            </div>
            <div class="help-footer"><span>SAILWAY TEXT</span><span>Round-trip, editable workspace</span></div>
          </section>
        </div>
      )}
        <aside class={`text-panel ${paneProps('text').hiddenClass}`} id="text-panel" style={paneProps('text').style}>
          <div class={`text-layout ${entryCollapsed.value ? 'entry-collapsed' : ''}`}>
          <div class="text-side">
          <div class="panel-top">
            <div>
              <div class="panel-kicker">WORKSPACE SOURCE</div>
              <h2>Sailway Text</h2>
            </div>
            <button class="panel-collapse entry-toggle" onClick={toggleEntry} aria-expanded={!entryCollapsed.value} aria-label={entryCollapsed.value ? 'Show the formula box' : 'Collapse the formula box'} title={entryCollapsed.value ? 'Show the formula box' : 'Collapse the formula box'}><span class="entry-chevron" aria-hidden="true" /></button>
          </div>
          <div class="equation-entry">
            <label for="equation-input">Type here</label>
            <div class="equation-entry-row">
              <math-field
                id="equation-input"
                aria-label="Type an equation"
                ref={(element: Element | null) => { equationRef.current = element as typeof equationRef.current; }}
                onKeyDown={(event: KeyboardEvent) => {
                  if (event.key === 'Enter') { event.preventDefault(); addEquation(); }
                }}
              />
              <button onClick={addEquation} title="Add equation">Add</button>
            </div>
            <small>Enter a definition, then press Enter</small>
          </div>
          <div class="angle-setting">
            <span>Angles in this project</span>
            <AngleChoice store={store} name="angle-side" onError={fail} />
          </div>
          <div class="angle-setting">
            <span>Numbers in this project</span>
            <NumberChoice store={store} onError={fail} />
          </div>
          {store.parseError.value && (
            <div class="parse-error" role="alert">
              <span class="error-mark">!</span>
              <div><strong>Workspace validation failed</strong><p>{store.parseError.value}</p></div>
            </div>
          )}
          {operationError.value && (
            <div class="parse-error" role="alert">
          <span class="error-mark">!</span>
          <div><strong>Canvas action failed</strong><p>{operationError.value}</p></div>
            </div>
          )}
          <div class="panel-footer">
            <span>{visual.length} nodes <b>·</b> {wireCount} wires</span>
          </div>
          <button class="syntax-link" onClick={() => { openPane('help'); }}>Open syntax reference <span>↗</span></button>
          </div>
          <div class="text-main">
          <div class="editor-toolbar">
            <span class="file-tab">{documentName()}{isModified() ? ' •' : ''}</span>
            <span class="editor-toolbar-actions">
              <button class="editor-mode editor-mode-btn" title={outputCollapsed.value ? 'Show the output column' : 'Collapse the output column'} onClick={() => { outputCollapsed.value = !outputCollapsed.value; }}>OUTPUT {outputCollapsed.value ? '▸' : '▾'}</button>
              <button class={`editor-mode editor-mode-btn run-toggle ${store.paused.value ? 'run-paused' : ''}`} aria-pressed={store.paused.value} aria-label={store.paused.value ? 'Resume updating' : 'Pause updating'} title={store.paused.value ? 'Resume: evaluate the text again as you type' : 'Pause: stop evaluating while you type (for large data)'} onClick={() => store.setPaused(!store.paused.value)}>
                {store.paused.value
                  ? <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 1l7 4-7 4z" fill="currentColor" /></svg>
                  : <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 1h2v8H2zM6 1h2v8H6z" fill="currentColor" /></svg>}
              </button>
            </span>
          </div>
          <div class={`editor-wrap ${outputCollapsed.value ? 'output-collapsed' : ''} ${store.paused.value ? 'outputs-paused' : ''}`} ref={editorWrapRef}>
            <div class="line-numbers" aria-hidden="true">
              {editorText.split('\n').map((_, index) => <span key={index}>{index + 1}</span>)}
            </div>
            <textarea
              class="workspace-editor"
              spellcheck={false}
              wrap="off"
              aria-label="Sailway workspace text"
              placeholder={'x = [1, 2, 3]\ny = [4, 5, 6]\nf = x + y'}
              value={editorText}
              onInput={(event) => {
                const input = event.currentTarget;
                let text = input.value;
                if (!text.endsWith('\n')) {
                  const start = input.selectionStart;
                  const end = input.selectionEnd;
                  const direction = input.selectionDirection;
                  text += '\n';
                  input.value = text;
                  input.setSelectionRange(start, end, direction);
                }
                store.typeText(text, typingGroup(event, 'editor'));
              }}
              onBlur={() => store.breakHistoryGroup()}
              onPointerDown={() => store.breakHistoryGroup()}
              onKeyDown={(event) => {
                if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) store.breakHistoryGroup();
              }}
              onScroll={(event) => {
                const gutter = event.currentTarget.parentElement?.querySelector<HTMLElement>('.line-numbers');
                if (gutter) gutter.scrollTop = event.currentTarget.scrollTop;
                const output = event.currentTarget.parentElement?.querySelector<HTMLElement>('.line-outputs');
                if (output) output.scrollTop = event.currentTarget.scrollTop;
              }}
            />
            <div
              class="output-separator"
              role="separator"
              tabIndex={0}
              aria-label="Resize line output column"
              aria-controls="line-outputs"
              aria-orientation="vertical"
              aria-valuemin={80}
              aria-valuemax={outputMax()}
              aria-valuenow={outputWidth.value}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.preventDefault();
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId) || !editorWrapRef.current) return;
                const width = editorWrapRef.current.getBoundingClientRect().right - event.clientX;
                if (width < 50) outputCollapsed.value = true;
                else { outputCollapsed.value = false; outputWidth.value = clampOutput(width); }
              }}
              onKeyDown={(event) => {
                const next = event.key === 'ArrowLeft' ? outputWidth.value + 10
                  : event.key === 'ArrowRight' ? outputWidth.value - 10
                    : event.key === 'Home' ? outputMax() : event.key === 'End' ? 80 : null;
                if (next !== null) { event.preventDefault(); outputWidth.value = clampOutput(next); }
              }}
            />
            <div class="line-outputs" id="line-outputs" aria-label="Line outputs">
              {editorText.split('\n').map((_, index) => {
                const output = outputsByLine.get(index + 1);
                return <div class={`line-output ${output?.error ? 'line-output-error' : ''}`} key={index} title={output?.error || output?.text || undefined}>
                  {output?.error && <span class="line-output-error-mark" aria-label="Error">!</span>}
                  {output?.text || output?.error || '\u00a0'}
                </div>;
              })}
            </div>
          </div>
          </div>
          </div>
        </aside>
      </main>

      {!compact && <footer class="statusbar">
        <div class="sheet-tabs" role="tablist" aria-label="Views">
          {paneOrder.value.filter((id) => !TRANSIENT.includes(id) || isOpen(id)).map((id) => {
            const selected = paneSelected.value.includes(id);
            const pinned = panePinned.value.includes(id);
            const shown = isVisible(id);
            return (
              <div
                key={id}
                class={`pane-tab ${shown ? 'tab-active' : ''} ${selected ? 'tab-selected' : ''} ${dropPane.value === id ? 'tab-drop' : ''}`}
                role="tab"
                aria-selected={shown}
                draggable
                onDragStart={(event) => { dragPane.current = id; event.dataTransfer?.setData('text/plain', id); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'; }}
                onDragOver={(event) => { if (dragPane.current && dragPane.current !== id) { event.preventDefault(); dropPane.value = id; } }}
                onDragLeave={() => { if (dropPane.value === id) dropPane.value = null; }}
                onDrop={(event) => { event.preventDefault(); if (dragPane.current) movePane(dragPane.current, id); dragPane.current = null; dropPane.value = null; }}
                onDragEnd={() => { dragPane.current = null; dropPane.value = null; }}
              >
                <button class="pane-tab-main" onClick={(event) => selectPane(id, event.ctrlKey || event.metaKey || event.shiftKey)} title="Click to show only this view; Ctrl+click to add or remove it. Drag to reorder.">
                  <Icon name={PANE_ICONS[id]} size={14} />{PANE_LABELS[id]}
                </button>
                {!TRANSIENT.includes(id) && <button class={`pane-pin ${pinned ? 'pinned' : ''}`} aria-pressed={pinned} title={pinned ? 'Unpin' : 'Pin so it stays visible'} aria-label={`${pinned ? 'Unpin' : 'Pin'} ${PANE_LABELS[id]}`} onClick={() => togglePin(id)}><Icon name="pin" size={12} /></button>}
                {TRANSIENT.includes(id) && <button class="pane-pin pane-close" title={`Close ${PANE_LABELS[id]}`} aria-label={`Close ${PANE_LABELS[id]}`} onClick={() => closePane(id)}><Icon name="clear" size={12} /></button>}
              </div>
            );
          })}
        </div>
        <div class={`status-message ${store.parseError.value || operationError.value ? 'status-error' : ''}`} role="status">
          {operationError.value || store.parseError.value || notice.value || (isModified() ? 'Unsaved changes' : 'Ready')}
          {(operationError.value) && <button class="status-dismiss" title="Dismiss" onClick={() => { operationError.value = ''; }}>×</button>}
        </div>
        <div class="status-right">{visual.length} variables · {wireCount} links{isVisible('nodes') ? ` · ${Math.round(viewport.value.scale * 100)}%` : ''}</div>
      </footer>}

      {pending.value && (
        <div class="document-dialog-backdrop" onKeyDown={(event) => { if (event.key === 'Escape') pending.value = null; }}>
          <div class="document-dialog" role="dialog" aria-modal="true" aria-labelledby="save-dialog-title">
            <h2 id="save-dialog-title">Save changes to {documentName()}?</h2>
            <p>Your changes will be lost if you do not save them.</p>
            <footer>
              <button autoFocus onClick={() => { pending.value = null; }}>Cancel</button>
              <button onClick={() => {
                const action = pending.value!.run;
                pending.value = null;
                // Discarding in Fresh also drops the temporary copy of the changes.
                if (startupMode() === 'fresh') { const { slot } = currentMeta(); store.markSaved(); removeRecord(slot); }
                void action();
              }}>Don’t Save</button>
              <button class="primary" onClick={() => { const action = pending.value!.run; void (async () => { await saveFile(); if (!isModified()) { pending.value = null; await action(); } })(); }}>Save</button>
            </footer>
          </div>
        </div>
      )}
      {missing.value && (
        <div class="document-dialog-backdrop" onKeyDown={(event) => { if (event.key === 'Escape') missing.value = null; }}>
          <div class="document-dialog" role="dialog" aria-modal="true" aria-labelledby="missing-dialog-title">
            <h2 id="missing-dialog-title">Can’t find {missing.value.name}</h2>
            <p>The file was moved, renamed or deleted, or this browser can no longer open it by itself. Locate it to open it again, or remove it from the list.</p>
            <footer>
              <button autoFocus onClick={() => { missing.value = null; }}>Cancel</button>
              <button onClick={() => { void removeRecent(missing.value!); missing.value = null; }}>Remove from List</button>
              <button class="primary" onClick={() => { const old = missing.value!; missing.value = null; void removeRecent(old); void chooseFile(); }}>Locate File</button>
            </footer>
          </div>
        </div>
      )}
      {deleteDialog.value && (
        <div class="modal-backdrop" onClick={() => { deleteDialog.value = null; }}>
          <section class="help-modal small-modal" role="dialog" aria-modal="true" aria-labelledby="delete-title" onClick={(event) => event.stopPropagation()}>
            <div class="help-header"><div><div class="panel-kicker">DELETE</div><h2 id="delete-title">Delete this node?</h2></div></div>
            <div class="help-content">
              <p>This node holds {deleteDialog.value.length} variables. Delete only the node (the variables stay, each in its own node), or delete the node and all of its variables?</p>
              <label class="check-row"><input type="checkbox" id="delete-remember" /> Don't ask again (change this later in Preferences)</label>
            </div>
            <div class="dialog-actions">
              <button onClick={() => { deleteDialog.value = null; }}>Cancel</button>
              {([['node', 'Delete node only'], ['variables', 'Delete node and variables']] as const).map(([mode, text]) => (
                <button key={mode} class={mode === 'variables' ? 'danger' : 'primary'} onClick={() => {
                  const ids = deleteDialog.value ?? [];
                  if ((document.getElementById('delete-remember') as HTMLInputElement | null)?.checked) setPreferences({ ...prefs.value, deleteGroupBehavior: mode });
                  deleteDialog.value = null;
                  performDelete(ids, mode);
                }}>{text}</button>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

export { App };
