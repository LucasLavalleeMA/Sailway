import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { SheetGraph, type SheetGeometry, type SheetRect } from './SheetGraph';
import { SuggestInput } from './SuggestInput';
import { resizeLiteral } from '../core/sheet';
import { signal, useSignal, type Signal } from '@preact/signals';
import type { CellFormat, GridRange } from '../core/model';
import { cellFormatStyle, cellKey, formatSelection, formatTableSelection, moveCellFormats, type TableStyle } from '../core/cellFormat';
import { WorkspaceStore } from '../core';
import { elementwise, filterDefinitions, selectionStats, sortTable, statDefinitions, STATS, type FilterTest } from '../core/columnTools';
import { FilterForm, FormulaForm, StatsReadout } from './ColumnTools';
import { appendCalculatorExpression } from '../core/calculator';
import type { ChartKind } from '../core/charts';
import { FunctionMenu } from './Ribbon';
import {
  cellText, clearBlock, columnIndexFromLetters, columnLetter, entryFormula, entrySource, formatNumber, formatStyle, hasHeaderRow,
  GAP, isFormulaEntry, isValueText, parseClipboard, sanitizeName, sheetColumns, symbolFromLabel, writeBlock, type SheetColumn,
} from '../core/sheet';
import { isUnit } from 'mathjs';
import { isBlank } from '../core/blanks';

export interface Selection { col: number; row: number; col2: number; row2: number }

/** Shared so the ribbon can follow the selection. */
export const sheetSelection = signal<Selection>({ col: 0, row: 0, col2: 0, row2: 0 });
/** Whole columns added to the selection with Ctrl+click on their letters. */
const pickedColumns = signal<number[]>([]);

export const CHART_CHOICES: Array<[string, ChartKind]> = [['Automatic', 'auto'], ['Scatter', 'scatter'], ['Line', 'line'], ['Bar', 'bar'], ['Histogram', 'histogram'], ['Box plot', 'box'], ['Heatmap', 'heatmap']];

export interface SheetActions {
  /** Selected cell rectangle(s), absolute sheet coordinates. */
  selectedRange(): GridRange;
  /** Per-cell format of the active cell. */
  activeFormat(): CellFormat;
  /** Variable format fallback shown when the active cell has no format of its own. */
  format(patch: Partial<CellFormat>, border?: 'all' | 'outer' | 'none', clear?: boolean): void;
  tableStyle(style: TableStyle): void;
  copy(): void;
  cut(): void;
  paste(): Promise<void>;
  clear(): void;
  selectedNodeId(): string | null;
  selectedNodeIds(): string[];
  /** The variables under the selection, one entry per variable, left to right. */
  selectedColumns(): SheetColumn[];
}

interface Editing { col: number; row: number; text: string; typed: boolean }
interface CellInfo { column: SheetColumn; kind: 'name' | 'data'; dr: number; ext?: boolean }
interface MoveGhost { nodeId: string; col: number; row: number; valid: boolean; swapWith?: string; set: string[]; dc: number; dr: number; reason?: string }

const MIN_ROWS = 40;
/** Sheets with more rows than this draw only the rows around the viewport. */
const VIRTUAL_ROWS = 300;
const CELL_W = 96;
const ROW_HEAD = 46;
const IDENT = /^[A-Za-z][A-Za-z0-9_]*$/;
const ASSIGNMENT = /^([A-Za-z][A-Za-z0-9_]*)\s*=(?!=)\s*([\s\S]+)$/;
/** Text typed in quotes, which is always a string value. */
const QUOTED = /^"[\s\S]*"$/;

/**
 * Freeform spreadsheet: every variable is a block with its own spot on an unbounded grid. The name
 * sits in the block's first row and the data below it. Spots are stored as `x.Column` / `x.Row`
 * lines in the text, so the text stays the single source of truth.
 */
export function SheetView({ store, selectedVar, actions, onError, onCsv, onGraphSettings, onChart }: {
  store: WorkspaceStore;
  onChart?: (kind: ChartKind) => void;
  onGraphSettings?: (id: string) => void;
  onCsv?: (file: File) => void;
  selectedVar: Signal<string | null>;
  actions: { current: SheetActions | null };
  onError: (message: string) => void;
}) {
  const sel = sheetSelection;
  const editing = useSignal<Editing | null>(null);
  const fxDraft = useSignal<string | null>(null);
  const boxDraft = useSignal<string | null>(null);
  const ghost = useSignal<MoveGhost | null>(null);
  const resize = useSignal<{ nodeId: string; rows: number; cols: number; valid: boolean } | null>(null);
  const viewWidth = useSignal(900);
  const dragging = useRef(false);
  const moveRef = useRef<{ nodeId: string; x: number; y: number; active: boolean; set: string[]; grabCol: number; grabRow: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const cancelled = useRef(false);
  const created = useRef(false);
  const boxTarget = useRef<{ nodeId?: string; shown: string; col: number; row: number }>({ shown: '', col: 0, row: 0 });

  const columns = sheetColumns(store.workspace.value);
  // Cells are looked up per sheet column rather than stored one by one, so a 100,000 row variable
  // costs nothing until its rows are drawn.
  const byCol = new Map<number, SheetColumn[]>();
  let usedCols = 0, usedRows = 0;
  for (const column of columns) {
    usedCols = Math.max(usedCols, column.gridCol + 1);
    usedRows = Math.max(usedRows, column.gridRow + Math.max(1, column.rowCount) + 2);
    byCol.set(column.gridCol, [...(byCol.get(column.gridCol) ?? []), column]);
  }
  // Graphs without a saved spot stack to the right of the variables.
  const plots = store.workspace.value.plots ?? [];
  const graphRects = new Map<string, SheetRect>();
  let nextRow = 0;
  for (const plot of plots) {
    const rect = plot.sheet ?? { col: usedCols + 1, row: nextRow, cols: 7, rows: 18 };
    if (!plot.sheet) nextRow += rect.rows + 1;
    graphRects.set(plot.id, rect);
  }
  let graphCols = 0, graphRows = 0;
  for (const rect of graphRects.values()) { graphCols = Math.max(graphCols, rect.col + rect.cols); graphRows = Math.max(graphRows, rect.row + rect.rows); }
  const totalCols = Math.max(usedCols + 2, graphCols + 2, Math.ceil((viewWidth.value - ROW_HEAD) / CELL_W));
  const rowCount = Math.max(MIN_ROWS, usedRows + 12, graphRows + 4);
  // Long sheets draw only the rows near the viewport (rows are a fixed height there); short ones draw every row.
  const virtual = rowCount > VIRTUAL_ROWS;
  const scroll = useSignal({ top: 0, height: 800 });
  const rowHeight = useRef(25);
  const firstRow = virtual ? Math.max(0, Math.min(rowCount - 1, Math.floor(scroll.value.top / rowHeight.current) - 30)) : 0;
  const lastRow = virtual ? Math.min(rowCount, firstRow + Math.ceil(scroll.value.height / rowHeight.current) + 60) : rowCount;
  const onSheetScroll = () => {
    const wrap = wrapRef.current;
    if (!wrap || !virtual) return;
    const before = scroll.peek();
    if (Math.abs(before.top - wrap.scrollTop) > rowHeight.current * 10 || before.height !== wrap.clientHeight) scroll.value = { top: wrap.scrollTop, height: wrap.clientHeight };
  };
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || !virtual) return;
    const line = wrap.querySelector('tbody > tr:not(.sheet-spacer)');
    const measured = line?.getBoundingClientRect().height ?? 0;
    const height = measured >= 10 && Math.abs(measured - rowHeight.current) > 0.5 ? measured : rowHeight.current;
    if (height !== rowHeight.current || scroll.peek().height !== wrap.clientHeight) {
      rowHeight.current = height;
      scroll.value = { top: wrap.scrollTop, height: wrap.clientHeight };
    }
  });
  const geometry = useSignal<SheetGeometry | null>(null);
  const lastGeometry = useRef('');
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    // Only graphs placed on the sheet need its cell edges.
    if (!wrap || !plots.length) return;
    const box = wrap.getBoundingClientRect();
    const round = (value: number) => Math.round(value * 10) / 10;
    const letters = [...wrap.querySelectorAll('thead th.sheet-letter')].map((item) => item.getBoundingClientRect());
    const lines = [...wrap.querySelectorAll('tbody > tr:not(.sheet-spacer)')].map((item) => item.getBoundingClientRect());
    if (!letters.length || !lines.length) return;
    const colEdges = [...letters.map((rect) => round(rect.left - box.left + wrap.scrollLeft)), round(letters[letters.length - 1].right - box.left + wrap.scrollLeft)];
    let rowEdges: number[] = [];
    let signature: string;
    if (virtual) {
      const origin = round(lines[0].top - box.top + wrap.scrollTop - firstRow * rowHeight.current);
      signature = JSON.stringify([colEdges, origin, rowHeight.current, rowCount]);
      if (signature !== lastGeometry.current) rowEdges = Array.from({ length: rowCount + 1 }, (_, r) => round(origin + r * rowHeight.current));
    } else {
      rowEdges = [...lines.map((rect) => round(rect.top - box.top + wrap.scrollTop)), round(lines[lines.length - 1].bottom - box.top + wrap.scrollTop)];
      signature = JSON.stringify([colEdges, rowEdges]);
    }
    if (signature === lastGeometry.current) return;
    lastGeometry.current = signature;
    geometry.value = { colEdges, rowEdges };
  });
  const at = (c: number, r: number): CellInfo | undefined => {
    const list = byCol.get(c);
    if (!list) return undefined;
    let found: CellInfo | undefined;
    for (const column of list) {
      if (r === column.gridRow) found = { column, kind: 'name', dr: -1 };
      else if (r > column.gridRow && r <= column.gridRow + Math.max(1, column.rowCount)) found = { column, kind: 'data', dr: r - column.gridRow - 1 };
    }
    if (found) return found;
    // The cell right under a literal block extends it when typed into.
    for (const column of list) {
      const height = Math.max(1, column.rowCount);
      if (column.literal && r === column.gridRow + 1 + height) return { column, kind: 'data', dr: height, ext: true };
    }
    return undefined;
  };

  const current = sel.value;
  const active = { col: current.col, row: current.row };
  const left = Math.min(current.col, current.col2), right = Math.max(current.col, current.col2);
  const top = Math.min(current.row, current.row2), bottom = Math.max(current.row, current.row2);
  const activeInfo = at(active.col, active.row);
  const activeColumn: SheetColumn | undefined = activeInfo?.column;

  const fail = (error: unknown) => onError(error instanceof Error ? error.message : String(error));
  const setSel = (next: Selection, keepPicked = false) => {
    if (!keepPicked && pickedColumns.peek().length) pickedColumns.value = [];
    sel.value = next;
    const column = at(next.col, next.row)?.column;
    if (column && selectedVar.peek() !== column.nodeId) selectedVar.value = column.nodeId;
  };
  const moveTo = (col: number, row: number, extend = false) => {
    const c = Math.max(0, Math.min(totalCols - 1, col));
    const r = Math.max(0, Math.min(rowCount - 1, row));
    setSel(extend ? { ...sel.peek(), col2: c, row2: r } : { col: c, row: r, col2: c, row2: r });
  };

  useEffect(() => {
    const element = wrapRef.current;
    if (!element) return;
    const measure = () => { viewWidth.value = element.clientWidth || 900; };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);

  // Follow selection made in the node view.
  useEffect(() => {
    const id = selectedVar.value;
    if (!id) return;
    if (at(sel.peek().col, sel.peek().row)?.column.nodeId === id) return;
    const column = columns.find((item) => item.nodeId === id && item.sub === 0);
    if (column) sel.value = { col: column.gridCol, row: column.gridRow, col2: column.gridCol, row2: column.gridRow };
  }, [selectedVar.value]);

  useEffect(() => {
    const wrap = wrapRef.current;
    const cell = wrap?.querySelector('.cell-active');
    if (!cell && wrap && virtual) {
      // The active row is not drawn yet: scroll near it, then draw that part of the sheet.
      wrap.scrollTop = Math.max(0, current.row * rowHeight.current - wrap.clientHeight / 2);
      scroll.value = { top: wrap.scrollTop, height: wrap.clientHeight };
      return;
    }
    cell?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current.col, current.row, current.col2, current.row2]);

  const nodeColumns = (nodeId: string) => columns.filter((column) => column.nodeId === nodeId);

  const applyFormulas = (formulas: Map<string, string>) => {
    store.transaction(() => {
      for (const [nodeId, formula] of formulas) {
        const column = columns.find((item) => item.nodeId === nodeId);
        if (column) store.setCellFormula(nodeId, column.cellId, formula);
      }
    });
    if (store.parseError.value) throw new Error(store.parseError.value);
  };

  const usedNames = () => new Set(store.workspace.value.nodes.flatMap((node) => [node.title, ...node.outputs.map((cell) => cell.name)]));

  const createVariables = (definitions: string[]) => {
    let text = store.text.value;
    for (const definition of definitions) text = appendCalculatorExpression(text, definition);
    if (!store.replaceFromText(text)) throw new Error(store.parseError.value ?? 'Could not create variable');
  };

  /** Pin a freshly created variable to the cell it was typed into (only when auto-layout would put it elsewhere). */
  const pinTo = (name: string, col: number, headerRow: number) => {
    const created = sheetColumns(store.workspace.value).find((item) => item.name === name && item.sub === 0);
    if (created && (created.gridCol !== col || created.gridRow !== headerRow)) store.setVariableFormat([created.nodeId], { Column: col + 1, Row: headerRow + 1 });
  };

  const createAt = (c: number, r: number, text: string) => {
    if (!text) return;
    const used = usedNames();
    const assignment = ASSIGNMENT.exec(text);
    let name: string, headerRow = r, named = false;
    const definitions: string[] = [];
    if (assignment) {
      // `m = 3kg` names the variable and gives it its value in one go.
      name = assignment[1];
      if (used.has(name)) throw new Error(`"${name}" is already a variable`);
      const value = assignment[2].trim();
      definitions.push(`${name} = ${isValueText(value) || QUOTED.test(value) ? entrySource(value) : entryFormula(value)}`);
    } else if (isFormulaEntry(text)) {
      name = sanitizeName('v', used, 'v');
      definitions.push(`${name} = ${entryFormula(text)}`);
    } else if (isValueText(text) || QUOTED.test(text)) {
      name = sanitizeName('v', used, 'v');
      headerRow = Math.max(0, r - 1);
      const items = r - headerRow > 1 ? [GAP, entrySource(text)] : [entrySource(text)];
      definitions.push(`${name} = ${items.length === 1 ? items[0] : `[${items.join(',')}]`}`);
    } else if (IDENT.test(text)) {
      if (used.has(text)) throw new Error(`"${text}" is already a variable`);
      name = text;
      named = true;
      definitions.push(`${name} = 0`);
    } else {
      // Any other words are the variable's name; its symbol comes from their initials.
      name = symbolFromLabel(text, used);
      named = true;
      definitions.push(`${name} = 0`, `${name}.name = ${JSON.stringify(text)}`);
    }
    store.transaction(() => { createVariables(definitions); pinTo(name, c, headerRow); });
    // A name leaves the value cell ready to type into; a value leaves the name cell ready.
    const nextRow = named ? headerRow + 1 : headerRow;
    sel.value = { col: c, row: nextRow, col2: c, row2: nextRow };
    created.current = true;
  };

  /** Whether text typed right under a variable adds to it rather than starting a new variable there. */
  const appends = (column: SheetColumn, text: string) => !isFormulaEntry(text) && !ASSIGNMENT.test(text)
    && (isValueText(text) || QUOTED.test(text) || (text !== '' && column.values.length > 0 && column.values.every((value) => typeof value === 'string')));

  const commit = (c: number, r: number, raw: string) => {
    try {
      const info = at(c, r);
      const text = raw.trim();
      if (!info || (info.ext && !appends(info.column, text))) { createAt(c, r, text); return; }
      const { column } = info;
      if (info.kind === 'name') {
        if (!text) return;
        if (isFormulaEntry(text)) applyFormulas(new Map([[column.nodeId, entryFormula(text)]]));
        else if (text !== column.label) store.setVariableLabel(column.nodeId, text);
        return;
      }
      const own = nodeColumns(column.nodeId);
      if (!text) { applyFormulas(clearBlock(own, column.sub, column.sub, info.dr, info.dr)); return; }
      if (!info.ext && text === cellText(column, info.dr)) return;
      if (isFormulaEntry(text) || !column.literal) {
        if (!isFormulaEntry(text) && !column.literal) {
          throw new Error(`"${column.name}" is computed. Type = followed by a formula to replace it, or edit its formula.`);
        }
        applyFormulas(new Map([[column.nodeId, entryFormula(text)]]));
        return;
      }
      applyFormulas(writeBlock(own, column.sub, info.dr, [[text]]));
    } catch (error) {
      fail(error);
    }
  };

  const finishEdit = (move: 'down' | 'right' | 'left' | 'up' | 'none', save = true) => {
    const edit = editing.peek();
    if (!edit) return;
    editing.value = null;
    cancelled.current = true;
    created.current = false;
    if (save) commit(edit.col, edit.row, edit.text);
    if (created.current) { created.current = false; queueMicrotask(() => { cancelled.current = false; wrapRef.current?.focus(); }); return; }
    const { col, row } = sel.peek().col === edit.col && sel.peek().row === edit.row ? edit : sel.peek();
    if (move === 'down') moveTo(col, row + 1);
    else if (move === 'up') moveTo(col, row - 1);
    else if (move === 'right') moveTo(col + 1, row);
    else if (move === 'left') moveTo(col - 1, row);
    else moveTo(col, row);
    queueMicrotask(() => { cancelled.current = false; wrapRef.current?.focus(); });
  };

  const beginEdit = (col: number, row: number, text?: string) => {
    const info = at(col, row);
    const base = !info ? '' : info.kind === 'name' ? info.column.label : info.ext ? '' : cellText(info.column, info.dr);
    editing.value = { col, row, text: text ?? base, typed: text !== undefined };
  };

  const cellRaw = (c: number, r: number): string => {
    const info = at(c, r);
    if (!info) return '';
    if (info.kind === 'name') return info.column.sub === 0 ? info.column.label : '';
    return info.ext ? '' : cellText(info.column, info.dr);
  };

  const selectionTsv = () => {
    const lines: string[] = [];
    for (let r = top; r <= bottom; r++) {
      const row: string[] = [];
      for (let c = left; c <= right; c++) row.push(cellRaw(c, r));
      lines.push(row.join('\t'));
    }
    return lines.join('\n');
  };

  const selectedNodeIdList = () => {
    const ids = new Set<string>();
    for (let c = left; c <= right; c++) for (let r = top; r <= bottom; r++) { const info = at(c, r); if (info) ids.add(info.column.nodeId); }
    return [...ids];
  };

  const selectedColumnList = (): SheetColumn[] => {
    const hit = new Set(columns.filter((column) => (column.gridCol >= left && column.gridCol <= right
      && column.gridRow <= bottom && column.gridRow + Math.max(1, column.rowCount) >= top) || pickedColumns.value.includes(column.gridCol)).map((column) => column.nodeId));
    return columns.filter((column) => column.sub === 0 && hit.has(column.nodeId)).sort((a, b) => a.gridCol - b.gridCol || a.gridRow - b.gridRow);
  };

  /** A column letter selects the column; Shift extends to it and Ctrl adds it. */
  const pickColumn = (event: PointerEvent, col: number) => {
    const whole = (from: number, to: number) => ({ col: from, row: 0, col2: to, row2: rowCount - 1 });
    if (event.ctrlKey || event.metaKey) {
      pickedColumns.value = pickedColumns.peek().includes(col) ? pickedColumns.peek().filter((item) => item !== col) : [...pickedColumns.peek(), col];
    } else if (event.shiftKey) setSel(whole(current.col, col));
    else setSel(whole(col, col));
    wrapRef.current?.focus();
  };

  // A chart that was just added is scrolled into view.
  const shownPlot = useRef(store.selectedPlotId.peek());
  useEffect(() => {
    const id = store.selectedPlotId.value;
    if (!id || shownPlot.current === id) return;
    const element = wrapRef.current?.querySelector(`[data-plot="${id}"]`);
    if (!element) return;
    shownPlot.current = id;
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [store.selectedPlotId.value, geometry.value, plots.length]);

  // ---- column tools ----
  const panel = useSignal<'formula' | 'filter' | null>(null);
  const notice = useSignal('');
  const taken = () => new Set([...usedNames(), ...store.workspace.value.nodes.flatMap((node) => node.outputs.map((cell) => cell.name))]);

  /** Charts sitting where new columns landed step to the right of them. */
  const clearOfColumns = (names: string[]) => {
    const all = sheetColumns(store.workspace.value);
    const added = all.filter((column) => names.includes(column.name));
    if (!added.length) return;
    const edge = Math.max(...all.map((column) => column.gridCol)) + 2;
    for (const plot of store.workspace.value.plots ?? []) {
      const rect = plot.sheet;
      if (!rect || !added.some((column) => column.gridCol >= rect.col && column.gridCol < rect.col + rect.cols && column.gridRow + column.rowCount >= rect.row)) continue;
      store.updatePlot(plot.id, { sheet: { ...rect, col: edge } });
    }
  };

  /** Adds lines to the text and selects the first column they made. */
  const addColumns = (lines: string[], names: string[]) => {
    store.transaction(() => { createVariables(lines); clearOfColumns(names); });
    const made = sheetColumns(store.workspace.value).find((column) => column.name === names[0]);
    if (!made) return;
    if (made.cell.error) throw new Error(made.cell.error);
    setSel({ col: made.gridCol, row: made.gridRow, col2: made.gridCol, row2: made.gridRow });
  };

  const addFormulaColumn = (title: string, formula: string) => {
    try {
      const used = taken();
      const name = !title ? sanitizeName('v', used, 'v') : IDENT.test(title) && !used.has(title) ? title : symbolFromLabel(title, used);
      const source = elementwise(formula, new Set(columns.map((column) => column.name)));
      // Try it first, so that a mistake is reported without touching the text.
      const trial = new WorkspaceStore({ nodes: [], wires: [], groups: [] });
      if (!trial.replaceFromText(appendCalculatorExpression(store.text.value, `${name} = ${source}`))) throw new Error(trial.parseError.value ?? 'That formula could not be read');
      const problem = trial.workspace.value.nodes.flatMap((node) => node.outputs).find((cell) => cell.name === name)?.error;
      if (problem) throw new Error(problem);
      addColumns([`${name} = ${source}`, ...(title && title !== name ? [`${name}.name = ${JSON.stringify(title)}`] : [])], [name]);
      panel.value = null;
      notice.value = '';
    } catch (error) { fail(error); }
  };

  const filterRows = (column: SheetColumn, test: FilterTest, value: string) => {
    try {
      const { lines, names } = filterDefinitions(columns, column, test, value, taken());
      addColumns(lines, names);
      panel.value = null;
      const rows = sheetColumns(store.workspace.value).find((item) => item.name === names[0])?.rowCount ?? 0;
      notice.value = `${rows} matching row${rows === 1 ? '' : 's'} copied into new columns`;
    } catch (error) { fail(error); }
  };

  const sortRows = (descending: boolean) => {
    try {
      const key = activeColumn ?? selectedColumnList()[0];
      if (!key) throw new Error('Click a cell in the column to sort by');
      const result = sortTable(columns, key, descending);
      store.transaction(() => { for (const item of result.formulas) store.setCellFormula(item.nodeId, item.cellId, item.formula); });
      notice.value = `Sorted ${result.moved.join(', ')} by ${key.label}${result.stayed.length ? `. ${result.stayed.join(', ')} kept its order` : ''}`;
    } catch (error) { fail(error); }
  };

  const addStats = (choice: string) => {
    try {
      const chosen = choice === 'Summary' ? ['mean', 'std', 'min', 'max'] : STATS.filter(([label]) => label === choice).map(([, fn]) => fn);
      const { lines, names } = statDefinitions(selectedColumnList(), chosen, taken());
      store.transaction(() => { createVariables(lines); clearOfColumns(names); });
      notice.value = `Added ${names.join(', ')}`;
    } catch (error) { fail(error); }
  };

  // Totals for the selection, shown above the sheet.
  const selectedValues: unknown[] = [];
  if (right > left || bottom > top || pickedColumns.value.length) {
    for (const column of columns) {
      const whole = pickedColumns.value.includes(column.gridCol);
      if (!whole && (column.gridCol < left || column.gridCol > right)) continue;
      const first = whole ? 0 : Math.max(0, top - column.gridRow - 1), last = whole ? column.rowCount - 1 : Math.min(column.rowCount - 1, bottom - column.gridRow - 1);
      for (let i = first; i <= last; i++) selectedValues.push(column.values[i]);
    }
  }
  const stats = selectionStats(selectedValues);

  const clearSelection = () => {
    try {
      const names = new Set<string>();
      const perNode = new Map<string, { subs: number[]; rows: number[] }>();
      for (let c = left; c <= right; c++) for (let r = top; r <= bottom; r++) {
        const info = at(c, r);
        if (!info) continue;
        if (info.kind === 'name') { names.add(info.column.nodeId); continue; }
        if (info.ext) continue;
        const entry = perNode.get(info.column.nodeId) ?? { subs: [], rows: [] };
        entry.subs.push(info.column.sub); entry.rows.push(info.dr);
        perNode.set(info.column.nodeId, entry);
      }
      if (names.size) { store.removeNodes([...names]); return; }
      const formulas = new Map<string, string>();
      for (const [nodeId, entry] of perNode) {
        const own = nodeColumns(nodeId);
        const result = clearBlock(own, Math.min(...entry.subs), Math.max(...entry.subs), Math.min(...entry.rows), Math.max(...entry.rows));
        for (const [id, formula] of result) formulas.set(id, formula);
      }
      if (formulas.size) applyFormulas(formulas);
    } catch (error) { fail(error); }
  };

  const pasteText = (text: string) => {
    try {
      const block = parseClipboard(text);
      const width = Math.max(...block.map((row) => row.length));
      const r0 = top, c0 = left;
      const header = hasHeaderRow(block);
      const writes = new Map<string, { sub: number; dr: number; text: string }[]>();
      const creates: Array<{ col: number; label: string; items: string[] }> = [];
      const renames: Array<{ nodeId: string; label: string }> = [];
      for (let j = 0; j < width; j++) {
        const c = c0 + j;
        const first = at(c, r0);
        if (!first) {
          // Empty target: the pasted column becomes a new variable, named by the header row if there is one.
          const items = (header ? block.slice(1) : block).map((row) => row[j] ?? '');
          while (items.length > 1 && !items[items.length - 1].trim()) items.pop();
          creates.push({ col: c, label: header ? (block[0][j] ?? '').trim() : '', items });
          continue;
        }
        const onName = first.kind === 'name';
        if (header && onName && first.column.sub === 0 && block[0][j]?.trim()) renames.push({ nodeId: first.column.nodeId, label: block[0][j].trim() });
        // The row on a name cell is never data, and neither is a header row.
        const data = block.slice(header || onName ? 1 : 0).map((row) => row[j] ?? '');
        const start = onName ? r0 + 1 : r0;
        const base = at(c, start);
        if (!base || base.kind !== 'data' || base.column.nodeId !== first.column.nodeId) continue;
        for (let i = 0; i < data.length; i++) {
          // Rows past the end extend the variable, up to the next variable below it.
          const below = at(c, start + i);
          if (below && below.column.nodeId !== base.column.nodeId) break;
          if (data[i] === '') continue;
          writes.set(base.column.nodeId, [...(writes.get(base.column.nodeId) ?? []), { sub: base.column.sub, dr: base.dr + i, text: data[i] }]);
        }
      }
      store.transaction(() => {
        const formulas = new Map<string, string>();
        for (const [nodeId, list] of writes) {
          const own = nodeColumns(nodeId);
          const minSub = Math.min(...list.map((item) => item.sub)), maxSub = Math.max(...list.map((item) => item.sub));
          const minDr = Math.min(...list.map((item) => item.dr)), maxDr = Math.max(...list.map((item) => item.dr));
          const grid = Array.from({ length: maxDr - minDr + 1 }, () => Array<string>(maxSub - minSub + 1).fill(''));
          for (const item of list) grid[item.dr - minDr][item.sub - minSub] = item.text;
          for (const [id, formula] of writeBlock(own, minSub, minDr, grid)) formulas.set(id, formula);
        }
        if (formulas.size) applyFormulas(formulas);
        for (const create of creates) {
          const used = usedNames();
          const plain = IDENT.test(create.label) && !used.has(create.label);
          const name = !create.label ? sanitizeName('v', used, 'v') : plain ? create.label : symbolFromLabel(create.label, used);
          const headerRow = header ? r0 : Math.max(0, r0 - 1);
          const lead = header ? 0 : Math.max(0, r0 - headerRow - 1);
          const items = [...Array<string>(lead).fill(GAP), ...create.items.map(entrySource)];
          createVariables([
            `${name} = ${items.length === 1 ? items[0] : `[${items.join(',')}]`}`,
            ...(create.label && name !== create.label ? [`${name}.name = ${JSON.stringify(create.label)}`] : []),
          ]);
          pinTo(name, create.col, headerRow);
        }
        for (const rename of renames) store.setVariableLabel(rename.nodeId, rename.label);
      });
      setSel({ col: c0, row: r0, col2: c0 + width - 1, row2: r0 + block.length - 1 });
    } catch (error) { fail(error); }
  };

  const startBlockResize = (event: PointerEvent, nodeId: string) => {
    event.stopPropagation();
    event.preventDefault();
    const block = blockOf(nodeId);
    const first = columns.find((item) => item.nodeId === nodeId)!;
    const plan = (e: PointerEvent) => {
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('td[data-c]') as HTMLElement | null;
      if (!target) return resize.peek();
      const rows = Math.max(1, Number(target.dataset.r) - block.row);
      const cols = Math.max(1, Number(target.dataset.c) - block.col + 1);
      const rect = { col: block.col, row: block.row, span: cols, height: 1 + rows };
      const valid = rows <= 2000 && cols <= 100 && allBlocks().every((other) => other.nodeId === nodeId || !rectsOverlap(rect, other));
      return { nodeId, rows, cols, valid };
    };
    const move = (e: PointerEvent) => { resize.value = plan(e); };
    const up = (e: PointerEvent) => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      const result = plan(e);
      resize.value = null;
      if (!result) return;
      if (!result.valid) { onError('There is not enough room: the new size overlaps another variable'); return; }
      if (result.rows === Math.max(1, first.rowCount) && result.cols === block.span) return;
      try { store.setCellFormula(nodeId, first.cellId, resizeLiteral(first.cell.value, result.rows, result.cols, first.cell.formula)); } catch (error) { fail(error); }
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  };
  const resizing = useRef<{ col: number; startX: number; startWidth: number } | null>(null);
  const startColumnResize = (event: PointerEvent, col: number) => {
    event.stopPropagation();
    event.preventDefault();
    const th = (event.currentTarget as HTMLElement).parentElement as HTMLElement;
    resizing.current = { col, startX: event.clientX, startWidth: th.getBoundingClientRect().width };
    const move = (e: PointerEvent) => {
      const state = resizing.current;
      if (!state) return;
      const width = Math.max(40, Math.min(800, Math.round(state.startWidth + e.clientX - state.startX)));
      const target = wrapRef.current?.querySelectorAll('colgroup col')[state.col + 1] as HTMLElement | undefined;
      if (target) target.style.width = `${width}px`;
    };
    const up = (e: PointerEvent) => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      const state = resizing.current;
      resizing.current = null;
      if (!state) return;
      const width = Math.max(40, Math.min(800, Math.round(state.startWidth + e.clientX - state.startX)));
      if (Math.abs(e.clientX - state.startX) > 1) decorate((_, widths) => { widths[String(state.col)] = width; });
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  };
  const decorate = (change: Parameters<WorkspaceStore['updateDecoration']>[0]) => {
    try { store.updateDecoration(change); } catch (error) { fail(error); }
  };
  const selectedRect = (): GridRange => ({ x: left, y: top, width: right - left + 1, height: bottom - top + 1 });
  const columnWidths = store.workspace.value.columnWidths ?? {};
  const cellFormats = store.workspace.value.cellFormats ?? {};

  actions.current = {
    selectedRange: selectedRect,
    activeFormat: () => cellFormats[cellKey(active.col, active.row)] ?? {},
    format: (patch, border, clear) => decorate((formats) => formatSelection(formats, [selectedRect()], patch, border, clear)),
    tableStyle: (style) => decorate((formats) => formatTableSelection(formats, [selectedRect()], style)),
    copy: () => { void navigator.clipboard?.writeText(selectionTsv()); },
    cut: () => { void navigator.clipboard?.writeText(selectionTsv()); clearSelection(); },
    paste: async () => { try { pasteText(await navigator.clipboard.readText()); } catch (error) { fail(error); } },
    clear: clearSelection,
    selectedNodeId: () => at(sel.peek().col, sel.peek().row)?.column.nodeId ?? null,
    selectedNodeIds: selectedNodeIdList,
    selectedColumns: selectedColumnList,
  };

  // ---- dragging a variable block to a new spot ----
  const blockOf = (nodeId: string) => {
    const own = columns.filter((item) => item.nodeId === nodeId);
    const first = own[0];
    return { nodeId, col: first.gridCol, row: first.gridRow, span: own.length, height: 1 + Math.max(1, first.rowCount) };
  };
  const rectsOverlap = (a: { col: number; row: number; span: number; height: number }, b: { col: number; row: number; span: number; height: number }) =>
    a.col < b.col + b.span && a.col + a.span > b.col && a.row < b.row + b.height && a.row + a.height > b.row;
  const allBlocks = () => [...new Set(columns.map((item) => item.nodeId))].map(blockOf);

  /** Where a drag would land: a plain move (one or several variables) or a swap when dropped on another name. */
  const planMove = (nodeId: string, set: string[], targetCol: number, targetRow: number, grabCol: number, grabRow: number): MoveGhost => {
    const dragged = blockOf(nodeId);
    const hit = at(targetCol, targetRow);
    if (set.length === 1 && hit?.kind === 'name' && hit.column.nodeId !== nodeId) {
      const other = blockOf(hit.column.nodeId);
      const a = { ...dragged, col: other.col, row: other.row };
      const b = { ...other, col: dragged.col, row: dragged.row };
      const rest = allBlocks().filter((block) => block.nodeId !== nodeId && block.nodeId !== other.nodeId);
      const valid = !rectsOverlap(a, b) && rest.every((block) => !rectsOverlap(a, block) && !rectsOverlap(b, block));
      return { nodeId, col: other.col, row: other.row, valid, swapWith: other.nodeId, set, dc: other.col - dragged.col, dr: other.row - dragged.row, reason: valid ? undefined : 'These two variables do not fit if their places are swapped' };
    }
    const dc = targetCol - grabCol, dr = targetRow - grabRow;
    const moved = set.map((id) => { const block = blockOf(id); return { ...block, col: block.col + dc, row: block.row + dr }; });
    const others = allBlocks().filter((block) => !set.includes(block.nodeId));
    const valid = moved.every((block) => block.col >= 0 && block.row >= 0 && others.every((other) => !rectsOverlap(block, other)));
    const me = moved.find((block) => block.nodeId === nodeId)!;
    return { nodeId, col: me.col, row: me.row, valid, set, dc, dr, reason: valid ? undefined : 'That spot overlaps another variable' };
  };

  const blockCellList = (nodeId: string) => {
    const block = blockOf(nodeId);
    const cellsOut: Array<{ col: number; row: number }> = [];
    for (let r = 0; r < block.height; r++) for (let c = 0; c < block.span; c++) cellsOut.push({ col: block.col + c, row: block.row + r });
    return cellsOut;
  };


  /** Applies a planned move or swap (used by dragging and by Alt+arrow keys). */
  const commitMove = (g: MoveGhost) => {
    if (!g.valid) { onError(g.reason ?? 'That spot overlaps another variable'); return; }
    try {
      store.transaction(() => {
        const moves = g.swapWith
          ? [{ id: g.nodeId, dc: g.dc, dr: g.dr }, { id: g.swapWith, dc: -g.dc, dr: -g.dr }]
          : g.set.map((id) => ({ id, dc: g.dc, dr: g.dr }));
        const before = new Map(moves.map(({ id }) => [id, blockOf(id)]));
        const cellMoves = moves.map(({ id, dc, dr }) => ({ cells: blockCellList(id), colDelta: dc, rowDelta: dr }));
        for (const { id, dc, dr } of moves) {
          const block = before.get(id)!;
          store.setVariableFormat([id], { Column: block.col + dc + 1, Row: block.row + dr + 1 });
        }
        if (Object.keys(store.workspace.value.cellFormats ?? {}).length) store.updateDecoration((formats) => moveCellFormats(formats, cellMoves));
      });
      sel.value = { col: g.col, row: g.row, col2: g.col, row2: g.row };
    } catch (error) { fail(error); }
  };

  useEffect(() => {
    const cellAt = (event: PointerEvent) => {
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('td[data-c]') as HTMLElement | null;
      return target ? { c: Number(target.dataset.c), r: Number(target.dataset.r) } : null;
    };
    const onMove = (event: PointerEvent) => {
      const move = moveRef.current;
      if (!move) return;
      if (!move.active && Math.hypot(event.clientX - move.x, event.clientY - move.y) < 6) return;
      if (!move.active) { move.active = true; dragging.current = false; }
      const target = cellAt(event);
      const column = columns.find((item) => item.nodeId === move.nodeId);
      if (!target || !column) return;
      const plan = planMove(move.nodeId, move.set, target.c, target.r, move.grabCol, move.grabRow);
      ghost.value = plan;
    };
    const onUp = () => {
      dragging.current = false;
      const move = moveRef.current;
      moveRef.current = null;
      const g = ghost.peek();
      ghost.value = null;
      if (!move?.active || !g) return;
      commitMove(g);
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    return () => { document.removeEventListener('pointermove', onMove); document.removeEventListener('pointerup', onUp); };
  });

  /** Typing and pasting inside a chart (its titles and editor) is not typing into cells. */
  const inChart = (event: Event) => !!(event.target as HTMLElement | null)?.closest?.('.sheet-graph-layer');

  const onKeyDown = (event: KeyboardEvent) => {
    if (editing.value || inChart(event)) return;
    if ((event.target as HTMLElement).closest('.sheet-formula-bar')) return;
    const mod = event.ctrlKey || event.metaKey;
    const extend = event.shiftKey;
    const anchor = extend ? { col: current.col2, row: current.row2 } : active;
    const jump = (dc: number, dr: number) => {
      event.preventDefault();
      if (extend) moveTo(anchor.col + dc, anchor.row + dr, true);
      else moveTo(active.col + dc, active.row + dr);
    };
    const column = activeColumn;
    if (event.altKey && !mod && column && event.key.startsWith('Arrow')) {
      // Keyboard alternative to dragging: Alt+arrows move the selected variable block one cell.
      event.preventDefault();
      const dc = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0, dr = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
      commitMove(planMove(column.nodeId, [column.nodeId], active.col + dc, active.row + dr, active.col, active.row));
      return;
    }
    switch (event.key) {
      case 'ArrowDown': if (mod && column) { event.preventDefault(); moveTo(active.col, column.gridRow + Math.max(1, column.rowCount), extend); } else jump(0, 1); return;
      case 'ArrowUp': if (mod && column) { event.preventDefault(); moveTo(active.col, column.gridRow, extend); } else jump(0, -1); return;
      case 'ArrowRight': if (mod) { event.preventDefault(); moveTo(usedCols - 1, active.row, extend); } else jump(1, 0); return;
      case 'ArrowLeft': if (mod) { event.preventDefault(); moveTo(0, active.row, extend); } else jump(-1, 0); return;
      case 'Tab': event.preventDefault(); moveTo(active.col + (event.shiftKey ? -1 : 1), active.row); return;
      case 'Enter': event.preventDefault(); moveTo(active.col, active.row + (event.shiftKey ? -1 : 1)); return;
      case 'Home': event.preventDefault(); moveTo(0, mod ? 0 : active.row, extend); return;
      case 'End': event.preventDefault(); moveTo(usedCols - 1, active.row, extend); return;
      case 'PageDown': event.preventDefault(); moveTo(active.col, active.row + 15, extend); return;
      case 'PageUp': event.preventDefault(); moveTo(active.col, active.row - 15, extend); return;
      case 'F2': event.preventDefault(); beginEdit(active.col, active.row); return;
      case 'Delete': case 'Backspace': event.preventDefault(); clearSelection(); return;
      case 'Escape': moveTo(active.col, active.row); return;
      default:
    }
    const styleKey = mod ? event.key.toLowerCase() : '';
    if (styleKey === 'b' || styleKey === 'i' || styleKey === 'u') {
      event.preventDefault();
      const now = cellFormats[cellKey(active.col, active.row)] ?? {};
      const column = at(active.col, active.row)?.column;
      const base = column?.format;
      if (styleKey === 'b') actions.current?.format({ bold: !(now.bold ?? base?.FontWeight === 'bold') });
      else if (styleKey === 'i') actions.current?.format({ italic: !(now.italic ?? base?.FontAngle === 'italic') });
      else actions.current?.format({ underline: !(now.underline ?? base?.FontUnderline === true) });
      return;
    }
    if (mod && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      setSel({ col: 0, row: 0, col2: Math.max(0, usedCols - 1), row2: Math.max(0, usedRows - 1) });
      return;
    }
    if (!mod && !event.altKey && event.key.length === 1) {
      event.preventDefault();
      beginEdit(active.col, active.row, event.key);
    }
  };

  const fxText = fxDraft.value ?? (
    !activeColumn || !activeInfo ? '' :
      // A cell among the values shows just that value; the whole formula belongs to the name cell.
      activeInfo.kind === 'name' ? (activeColumn.cell.formula ?? '') : activeInfo.ext ? '' : cellText(activeColumn, activeInfo.dr)
  );
  const fxIsFormula = !!activeColumn && activeInfo?.kind === 'name';
  const boxShown = activeColumn && activeInfo
    ? activeInfo.kind === 'name' ? activeColumn.name
      : activeColumn.span > 1 ? `${activeColumn.name}(${activeInfo.dr + 1},${activeColumn.sub + 1})` : `${activeColumn.name}(${activeInfo.dr + 1})`
    : '';

  /**
   * The symbol box: another variable's symbol (or symbol(row, column)) jumps to it, anything else renames the
   * selected variable. On an empty cell it takes a cell address or creates a variable with that symbol.
   */
  const submitBox = (text: string) => {
    const t = text.trim();
    const target = boxTarget.current;
    if (!t || t === target.shown) return;
    // MATLAB-style: name, name(row) or name(row, column)
    const indexed = /^([A-Za-z][A-Za-z0-9_]*)\s*\(\s*(\d+)\s*(?:,\s*(\d+)\s*)?\)$/.exec(t);
    const named = indexed ? indexed[1] : t;
    const first = columns.find((column) => column.name === named && column.sub === 0);
    if (first) {
      moveTo(first.gridCol + (indexed?.[3] ? Number(indexed[3]) - 1 : 0), first.gridRow + (indexed ? Number(indexed[2]) : 0));
      return;
    }
    try {
      if (target.nodeId) {
        const wasSelected = selectedVar.peek() === target.nodeId;
        store.setVariableName(target.nodeId, t);
        if (wasSelected) selectedVar.value = `calc-${t}`;
        return;
      }
      const address = /^([A-Za-z]{1,2})(\d+)$/.exec(t);
      if (address) moveTo(columnIndexFromLetters(address[1]), Number(address[2]) - 1);
      else if (IDENT.test(t)) createAt(target.col, target.row, t);
      else throw new Error(`"${t}" is not a symbol or cell`);
      created.current = false;
    } catch (error) { fail(error); }
  };

  /** While a formula is being typed, clicking a variable inserts its symbol instead of moving the selection. */
  const insertSymbol = (event: Event, name: string): boolean => {
    const input = document.activeElement;
    if (!(input instanceof HTMLInputElement)) return false;
    const inCell = input.classList.contains('cell-editor');
    const inBar = input.classList.contains('fx-input');
    if (!inCell && !inBar) return false;
    const formula = inCell ? input.value.trimStart().startsWith('=') : fxIsFormula || input.value.trimStart().startsWith('=');
    if (!formula) return false;
    event.preventDefault();
    const from = input.selectionStart ?? input.value.length, to = input.selectionEnd ?? from;
    const next = `${input.value.slice(0, from)}${name}${input.value.slice(to)}`;
    if (inCell) { const edit = editing.peek(); if (edit) editing.value = { ...edit, text: next }; } else fxDraft.value = next;
    const caret = from + name.length;
    requestAnimationFrame(() => { input.focus(); input.setSelectionRange(caret, caret); });
    return true;
  };

  const cellProps = (col: number, row: number, info?: CellInfo) => ({
    onMouseDown: (event: MouseEvent) => {
      if (info && !info.ext && insertSymbol(event, info.column.name)) event.stopPropagation();
    },
    onPointerDown: (event: PointerEvent) => {
      if (event.button !== 0) return;
      if (info && !info.ext && (document.activeElement as HTMLElement | null)?.matches?.('.cell-editor, .fx-input')) {
        const el = document.activeElement as HTMLInputElement;
        const formula = el.classList.contains('cell-editor') ? el.value.trimStart().startsWith('=') : fxIsFormula || el.value.trimStart().startsWith('=');
        if (formula) return;
      }
      if (editing.peek()) finishEdit('none');
      dragging.current = true;
      if (info?.kind === 'name' && !event.shiftKey) {
        const picked = selectedNodeIdList();
        const inSel = inSelection(col, row);
        moveRef.current = { nodeId: info.column.nodeId, x: event.clientX, y: event.clientY, active: false, set: inSel && picked.length > 1 && picked.includes(info.column.nodeId) ? picked : [info.column.nodeId], grabCol: col, grabRow: row };
      }
      if (event.shiftKey) moveTo(col, row, true); else moveTo(col, row);
      wrapRef.current?.focus();
    },
    onPointerEnter: () => { if (dragging.current && !editing.peek() && !moveRef.current?.active) moveTo(col, row, true); },
    onDblClick: () => beginEdit(col, row),
  });

  const inSelection = (col: number, row: number) => col >= left && col <= right && row >= top && row <= bottom;

  const ghostRects: Array<{ col: number; row: number; span: number; height: number }> = [];
  const ghostValid = ghost.value?.valid ?? true;
  if (ghost.value) {
    const g = ghost.value;
    const ids = g.swapWith ? [g.nodeId, g.swapWith] : g.set;
    for (const id of ids) {
      if (!columns.some((item) => item.nodeId === id)) continue;
      const block = blockOf(id);
      const sign = g.swapWith && id === g.swapWith ? -1 : 1;
      ghostRects.push({ col: block.col + sign * g.dc, row: block.row + sign * g.dr, span: block.span, height: block.height });
    }
  }

  const editor = (col: number, row: number, align: string) => {
    const edit = editing.value;
    if (!edit || edit.col !== col || edit.row !== row) return null;
    return (
      <SuggestInput
        class={`cell-editor ${align}`}
        wrapperClass="cell-editor-wrap"
        value={edit.text}
        formula={edit.text.trimStart().startsWith('=')}
        inputRef={(element) => { if (element && document.activeElement !== element) { element.focus(); if (edit.typed) element.setSelectionRange(edit.text.length, edit.text.length); else element.select(); } }}
        onValue={(text) => { editing.value = { ...edit, text }; }}
        onPointerDown={(event) => event.stopPropagation()}
        onBlur={() => { if (!cancelled.current && editing.peek()) finishEdit('none'); }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') { event.preventDefault(); finishEdit(event.shiftKey ? 'up' : 'down'); }
          else if (event.key === 'Tab') { event.preventDefault(); finishEdit(event.shiftKey ? 'left' : 'right'); }
          else if (event.key === 'Escape') { event.preventDefault(); finishEdit('none', false); }
          else if (edit.typed && ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
            event.preventDefault();
            finishEdit({ ArrowDown: 'down', ArrowUp: 'up', ArrowLeft: 'left', ArrowRight: 'right' }[event.key] as 'down' | 'up' | 'left' | 'right');
          }
        }}
      />
    );
  };

  let hintCol = 0;
  while (at(hintCol, 0)) hintCol++;

  const rows = [];
  const spacer = (rowsTall: number, id: string) => rowsTall > 0
    ? <tr class="sheet-spacer" key={id} aria-hidden="true"><td colSpan={totalCols + 1} style={{ height: `${rowsTall * rowHeight.current}px`, padding: 0, border: 0 }} /></tr>
    : null;
  if (virtual) rows.push(spacer(firstRow, 'above'));
  for (let r = firstRow; r < lastRow; r++) {
    const tds = [];
    for (let c = 0; c < totalCols; c++) {
      const info = at(c, r);
      if (info?.kind === 'name' && info.column.sub > 0) continue;
      const column = info?.column;
      const isActive = active.col === c && active.row === r;
      const classes = ['sheet-cell'];
      let style: Record<string, unknown> = {};
      let content: unknown = null;
      let title: string | undefined;
      let colSpan: number | undefined;
      if (info?.kind === 'name' && column) {
        classes.push('sheet-name');
        if (selectedVar.value === column.nodeId) classes.push('var-selected');
        colSpan = column.span;
        title = `${column.label !== column.name ? `${column.label}\n` : ''}${column.name}${column.cell.formula ? ` = ${column.cell.formula}` : ''}${column.cell.error ? `\n${column.cell.error}` : ''}\nDrag to move`;
        style = { textAlign: column.format?.HeaderAlignment ?? 'left' };
        content = editor(c, r, 'left') ?? <span class="sheet-name-text" style={{ ...formatStyle(column.format), textAlign: undefined } as never}><i class="sheet-grip" aria-hidden="true">⠿</i>{!column.literal && <i class="fx-badge">ƒ</i>}{column.label}{column.label !== column.name && <i class="symbol-badge">{column.name}</i>}{column.format?.Unit && <i class="unit-badge">{column.format.Unit}</i>}</span>;
        if (column.span > 1) classes.push('b-right');
      } else if (info?.kind === 'data' && column) {
        const value = info.ext ? undefined : column.values[info.dr];
        const align = column.format?.HorizontalAlignment ?? (typeof value === 'number' || isUnit(value) ? 'right' : 'left');
        // A typed-in quantity reads as it was entered rather than rescaled (15000 m, not 15 km).
        const text = isUnit(value) && !isBlank(value) && column.sources ? column.sources[info.dr] : formatNumber(value, column.format);
        const decimalAlign = column.format?.AlignDecimal && typeof value === 'number' && Number.isFinite(value);
        classes.push(align, 'sheet-data');
        if (!column.literal) classes.push('cell-computed');
        if (column.cell.error) classes.push('cell-error');
        if (!info.ext && info.dr === Math.max(1, column.rowCount) - 1) classes.push('b-bottom');
        if (column.sub === column.span - 1 && !info.ext) classes.push('b-right');
        if (column.sub === 0 && !info.ext) classes.push('b-left');
        style = { ...(formatStyle(column.format) as Record<string, unknown>), textAlign: align };
        title = column.cell.error && info.dr === 0 ? column.cell.error : undefined;
        const dot = text.indexOf('.');
        const lastRow = info.dr === Math.max(1, column.rowCount) - 1, lastCol = column.sub === column.span - 1;
        const handle = column.literal && lastRow && lastCol && !info.ext ? <i class="sheet-resize" title="Drag to resize the variable" onPointerDown={(event) => startBlockResize(event, column.nodeId)} /> : null;
        const body = decimalAlign ? <span class="da"><span class="da-int">{dot < 0 ? text : text.slice(0, dot)}</span><span class="da-frac">{dot < 0 ? '' : text.slice(dot)}</span></span> : text;
        content = editor(c, r, align) ?? <>{body}{handle}</>;
      } else {
        content = editor(c, r, 'left') ?? (r === 0 && c === hintCol ? <span class="sheet-new-hint">＋ New variable</span> : null);
        if (r === 0 && c === hintCol) classes.push('sheet-new');
      }
      if (info?.kind === 'name' && column) { classes.push('b-top'); if (column.sub === 0) classes.push('b-left'); classes.push('b-right'); }
      const fmt = cellFormats[cellKey(c, r)];
      if (fmt) {
        style = { ...style, ...cellFormatStyle(fmt) };
        if (fmt.borders) classes.push('cell-bordered');
      }
      if (inSelection(c, r) || pickedColumns.value.includes(c)) classes.push('cell-selected');
      if (isActive) classes.push('cell-active');
      if (resize.value) {
        const rz = resize.value, block = blockOf(rz.nodeId);
        const inNew = c >= block.col && c < block.col + rz.cols && r > block.row && r <= block.row + rz.rows;
        const inOld = info?.kind === 'data' && !info.ext && info.column.nodeId === rz.nodeId;
        if (inNew && !inOld) classes.push(rz.valid ? 'resize-new' : 'resize-bad');
        else if (inOld && !inNew) classes.push('resize-lost');
      }
      if (ghostRects.some((g) => c >= g.col && c < g.col + g.span && r >= g.row && r < g.row + g.height)) classes.push(ghostValid ? 'move-ghost' : 'move-bad');
      tds.push(
        <td key={c} data-c={c} data-r={r} colSpan={colSpan} class={classes.join(' ')} style={style as never} title={title} {...cellProps(c, r, info)}>
          {content as never}
        </td>,
      );
    }
    rows.push(<tr key={r}><th class={`sheet-rowhead ${active.row >= top && active.row <= bottom && r >= top && r <= bottom ? 'head-active' : ''}`} onPointerDown={() => { setSel({ col: 0, row: r, col2: totalCols - 1, row2: r }); wrapRef.current?.focus(); }}>{r + 1}</th>{tds}</tr>);
  }

  if (virtual) rows.push(spacer(rowCount - lastRow, 'below'));

  return (
    <div class="sheet-view">
      <div class="sheet-tools" role="toolbar" aria-label="Column tools">
        {onChart && <FunctionMenu small label="Chart" icon="chart" title="Chart the selected columns: the leftmost is the x axis" functions={CHART_CHOICES.map(([label]) => label)} onPick={(name) => onChart(CHART_CHOICES.find(([label]) => label === name)![1])} />}
        <button type="button" class="rb rb-small" title="Add a column computed from other columns" aria-expanded={panel.value === 'formula'} onClick={() => { panel.value = panel.value === 'formula' ? null : 'formula'; }}>Formula column</button>
        <FunctionMenu small label="Stats" icon="sigma" title="Write statistics of the selected columns into the text" functions={['Summary', ...STATS.map(([label]) => label)]} onPick={addStats} />
        <button type="button" class="rb rb-small" title="Sort the table by the selected column, smallest first" onClick={() => sortRows(false)}>Sort A→Z</button>
        <button type="button" class="rb rb-small" title="Sort the table by the selected column, largest first" onClick={() => sortRows(true)}>Sort Z→A</button>
        <button type="button" class="rb rb-small" title="Copy the rows that pass a test into new columns" aria-expanded={panel.value === 'filter'} onClick={() => { panel.value = panel.value === 'filter' ? null : 'filter'; }}>Filter</button>
      </div>
      {panel.value === 'formula' && <FormulaForm columns={columns} onAdd={addFormulaColumn} onClose={() => { panel.value = null; }} />}
      {panel.value === 'filter' && <FilterForm columns={columns} initial={activeColumn?.nodeId} onFilter={filterRows} onClose={() => { panel.value = null; }} />}
      <div class="sheet-formula-bar">
        <input
          class="name-box"
          aria-label="Symbol"
          placeholder="Symbol"
          title="The variable's symbol, used in formulas"
          value={boxDraft.value ?? boxShown}
          onFocus={(event) => {
            boxTarget.current = { nodeId: activeColumn?.nodeId, shown: boxShown, col: active.col, row: active.row };
            boxDraft.value = event.currentTarget.value;
            event.currentTarget.select();
          }}
          onInput={(event) => { boxDraft.value = event.currentTarget.value; }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') { event.preventDefault(); const text = boxDraft.value ?? ''; boxDraft.value = null; submitBox(text); wrapRef.current?.focus(); }
            if (event.key === 'Escape') { boxDraft.value = null; wrapRef.current?.focus(); }
          }}
          onBlur={() => {
            const text = boxDraft.peek();
            boxDraft.value = null;
            // Clicking away keeps a rename, like the other name fields.
            if (text !== null && boxTarget.current.nodeId) submitBox(text);
          }}
        />
        <span class="fx-label" title={activeColumn?.name ?? ''}>ƒx</span>
        <SuggestInput
          class="fx-input"
          wrapperClass="fx-wrap"
          aria-label="Formula bar"
          placeholder={activeColumn ? '' : 'Select a variable, or type into any empty cell to add one'}
          value={fxText}
          formula={fxIsFormula || fxText.trimStart().startsWith('=')}
          disabled={!activeColumn}
          onFocus={() => { fxDraft.value = fxText; }}
          onValue={(text) => { fxDraft.value = text; }}
          onBlur={() => { fxDraft.value = null; }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              const text = fxDraft.value ?? '';
              fxDraft.value = null;
              commit(active.col, active.row, fxIsFormula && !isFormulaEntry(text) ? `=${text}` : text);
              wrapRef.current?.focus();
            } else if (event.key === 'Escape') { fxDraft.value = null; wrapRef.current?.focus(); }
          }}
        />
        {activeColumn && <span class="fx-hint">{fxIsFormula ? 'formula for whole variable' : activeColumn.literal ? 'value' : 'computed value'}</span>}
      </div>
      <div
        class="sheet-wrap"
        ref={wrapRef}
        tabIndex={0}
        onScroll={onSheetScroll}
        onKeyDown={onKeyDown}
        onDragOver={(event) => { if (onCsv && event.dataTransfer?.types.includes('Files')) event.preventDefault(); }}
        onDrop={(event) => { const file = event.dataTransfer?.files?.[0]; if (onCsv && file && /\.csv$/i.test(file.name)) { event.preventDefault(); onCsv(file); } }}
        onCopy={(event) => { if (editing.peek() || inChart(event)) return; event.preventDefault(); event.clipboardData?.setData('text/plain', selectionTsv()); }}
        onCut={(event) => { if (editing.peek() || inChart(event)) return; event.preventDefault(); event.clipboardData?.setData('text/plain', selectionTsv()); clearSelection(); }}
        onPaste={(event) => { if (editing.peek() || inChart(event)) return; event.preventDefault(); pasteText(event.clipboardData?.getData('text/plain') ?? ''); }}
      >
        <table class="sheet sheet-free" style={{ minWidth: `${ROW_HEAD + totalCols * 64}px` }}>
          <colgroup><col style={{ width: `${ROW_HEAD}px` }} />{Array.from({ length: totalCols }, (_, c) => <col key={c} style={columnWidths[String(c)] ? { width: `${columnWidths[String(c)]}px` } : undefined} />)}</colgroup>
          <thead>
            <tr class="sheet-letters">
              <th class="sheet-corner" onPointerDown={() => setSel({ col: 0, row: 0, col2: Math.max(0, usedCols - 1), row2: Math.max(0, usedRows - 1) })} />
              {Array.from({ length: totalCols }, (_, c) => (
                <th key={c} class={`sheet-letter ${(c >= left && c <= right) || pickedColumns.value.includes(c) ? 'head-active' : ''}`} title="Click to select; Shift or Ctrl click to select several" onPointerDown={(event) => pickColumn(event, c)}>{columnLetter(c)}<i class="col-resize" title="Drag to change the column width" onPointerDown={(event) => startColumnResize(event, c)} onDblClick={(event) => { event.stopPropagation(); decorate((_, widths) => { delete widths[String(c)]; }); }} /></th>
              ))}
            </tr>
          </thead>
          <tbody>{rows}</tbody>
        </table>
        {geometry.value && plots.length > 0 && (
          <div class="sheet-graph-layer">
            {plots.map((plot) => (
              <SheetGraph key={plot.id} store={store} plot={plot} rect={graphRects.get(plot.id)!} geometry={geometry.value!} onSelect={() => { selectedVar.value = null; }} onSettings={onGraphSettings} onFail={onError} />
            ))}
          </div>
        )}
      </div>
      <div class="sheet-status" role="status"><span>{notice.value}</span>{stats && <StatsReadout stats={stats} />}</div>
    </div>
  );
}
