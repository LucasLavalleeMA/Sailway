import { batch, signal, type Signal } from '@preact/signals';
import type { CellFormat, GraphNode, PlotGraph, Point, PortRef, Size, VariableFormat, Workspace, Wire } from './model';
import { textToWorkspace, validateWorkspace, workspaceToText } from './parser';
import { evaluateWorkspace } from './evaluator';
import { inferDagLayout } from './layout';
import { calculatorLineOutputs, parseNameAssignment, renameCalculatorSymbol, writeVariableProperty, calculatorToWorkspace, isCalculatorText, replaceCalculatorFormula, sortCalculatorDefinitions, workspaceToCalculator, writePlotCommand, writeCellDecoration } from './calculator';
import { isSymbolNode, parse, SymbolNode } from 'mathjs';
import { appendTensorValue } from './grid';
import { DEFAULT_PLOT_SETTINGS } from './plots';

function slug(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'item';
}

function uniqueId(prefix: string, seed: string, used: Set<string>): string {
  const base = `${prefix}-${slug(seed)}`;
  let id = base;
  let index = 2;
  while (used.has(id)) id = `${base}-${index++}`;
  return id;
}

function cloneWorkspace(workspace: Workspace): Workspace {
  return {
    nodes: workspace.nodes.map((node) => ({
      ...node,
      position: { ...node.position },
      size: { ...node.size },
      inputs: node.inputs.map((cell) => ({ ...cell })),
      outputs: node.outputs.map((cell) => ({ ...cell })),
    })),
    wires: workspace.wires.map((wire) => ({
      ...wire,
      from: { ...wire.from },
      to: { ...wire.to },
    })),
    groups: workspace.groups.map((group) => ({ ...group, nodeIds: [...group.nodeIds] })),
    ...(workspace.cellFormats ? { cellFormats: Object.fromEntries(Object.entries(workspace.cellFormats).map(([key, format]) => [key, { ...format, ...(format.borders && { borders: { ...format.borders } }) }])) } : {}),
    ...(workspace.columnWidths ? { columnWidths: { ...workspace.columnWidths } } : {}),
    ...(workspace.plots ? { plots: workspace.plots.map((plot) => ({ ...plot, position: { ...plot.position }, size: { ...plot.size }, settings: { ...plot.settings }, series: plot.series.map((series) => ({ ...series })) })) } : {}),
  };
}

function calculateWorkspace(workspace: Workspace): Workspace {
  return inferDagLayout(evaluateWorkspace(workspace));
}

function portExists(workspace: Workspace, port: PortRef, direction: 'input' | 'output'): boolean {
  const node = workspace.nodes.find((candidate) => candidate.id === port.nodeId);
  if (!node) throw new Error(`Unknown node "${port.nodeId}"`);
  const cells = direction === 'input' ? node.inputs : node.outputs;
  if (!cells.some((cell) => cell.id === port.cellId)) {
    throw new Error(`Unknown ${direction} "${port.nodeId}.${port.cellId}"`);
  }
  return true;
}

interface HistoryState {
  workspace: Workspace;
  text: string;
  parseError: string | null;
  lineOutputs: Array<{ line: number; text: string; error?: string }>;
  calculatorMode: boolean;
  pendingGeometry: Array<[string, { position?: Point; size?: Size }]>;
  selectedPlotId: string | null;
  documentId: number;
  stale?: boolean;
}

/**
 * Reactive workspace state with YAML parsing/serialization and immutable editing methods.
 * A failed text replacement preserves the last valid workspace and exposes the parse error.
 */
export class WorkspaceStore {
  readonly workspace: Signal<Workspace>;
  readonly text: Signal<string>;
  readonly parseError: Signal<string | null>;
  readonly lineOutputs: Signal<Array<{ line: number; text: string; error?: string }>>;
  readonly selectedPlotId: Signal<string | null> = signal(null);
  readonly documentId = signal(0);
  readonly canUndo = signal(false);
  readonly canRedo = signal(false);
  private readonly savedTexts = signal(new Map<number, string>());
  private calculatorMode = false;
  private readonly pendingGeometry = new Map<string, { position?: Point; size?: Size }>();
  private readonly undoStack: HistoryState[] = [];
  private readonly redoStack: HistoryState[] = [];
  private lastHistoryGroup: { key: string; time: number } | null = null;
  private transactionDepth = 0;
  private transactionRecorded = false;
  private nextDocumentId = 0;
  /** Text typed while updates are paused has not been evaluated yet. */
  private stale = false;
  /** When true, typing in the text editor changes the text only; the interpreter runs again on resume. */
  readonly paused = signal(false);

  constructor(initial: Workspace) {
    validateWorkspace(initial);
    const snapshot = cloneWorkspace(calculateWorkspace(initial));
    this.workspace = signal(snapshot);
    this.text = signal(workspaceToText(snapshot));
    this.parseError = signal<string | null>(null);
    this.lineOutputs = signal([]);
    this.markSaved();
  }

  markSaved(text = this.text.value, documentId = this.documentId.value): void {
    this.savedTexts.value = new Map(this.savedTexts.value).set(documentId, text);
  }

  /** The text as last saved or opened, for the current document. */
  get savedText(): string | undefined {
    return this.savedTexts.value.get(this.documentId.value);
  }

  get hasUnsavedChanges(): boolean {
    // Pending geometry changes update the workspace even when source text is invalid.
    void this.workspace.value;
    return this.pendingGeometry.size > 0
      || this.savedTexts.value.get(this.documentId.value) !== this.text.value;
  }

  private captureHistory(): HistoryState {
    return {
      workspace: cloneWorkspace(this.workspace.value),
      text: this.text.value,
      parseError: this.parseError.value,
      lineOutputs: this.lineOutputs.value.map((output) => ({ ...output })),
      calculatorMode: this.calculatorMode,
      pendingGeometry: [...this.pendingGeometry].map(([id, geometry]) => [id, {
        ...(geometry.position ? { position: { ...geometry.position } } : {}),
        ...(geometry.size ? { size: { ...geometry.size } } : {}),
      }]),
      selectedPlotId: this.selectedPlotId.value,
      documentId: this.documentId.value,
      stale: this.stale,
    };
  }

  private recordHistory(group?: string): void {
    const now = Date.now();
    const coalesced = group !== undefined && this.lastHistoryGroup?.key === group && now - this.lastHistoryGroup.time < 750;
    if (!(this.transactionDepth && this.transactionRecorded) && !coalesced) {
      this.undoStack.push(this.captureHistory());
      if (this.undoStack.length > 200) this.undoStack.shift();
    }
    if (this.transactionDepth) this.transactionRecorded = true;
    this.lastHistoryGroup = group ? { key: group, time: now } : null;
    this.redoStack.length = 0;
    this.canUndo.value = this.undoStack.length > 0;
    this.canRedo.value = false;
  }

  breakHistoryGroup(): void {
    this.lastHistoryGroup = null;
  }

  clearHistory(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.breakHistoryGroup();
    this.canUndo.value = false;
    this.canRedo.value = false;
  }

  private restoreHistory(state: HistoryState): void {
    this.calculatorMode = state.calculatorMode;
    this.stale = state.stale === true;
    this.pendingGeometry.clear();
    for (const [id, geometry] of state.pendingGeometry) this.pendingGeometry.set(id, geometry);
    batch(() => {
      this.workspace.value = cloneWorkspace(state.workspace);
      this.text.value = state.text;
      this.parseError.value = state.parseError;
      this.lineOutputs.value = state.lineOutputs.map((output) => ({ ...output }));
      this.selectedPlotId.value = state.selectedPlotId;
      this.documentId.value = state.documentId;
      this.canUndo.value = this.undoStack.length > 0;
      this.canRedo.value = this.redoStack.length > 0;
    });
  }

  undo(): void {
    const state = this.undoStack.pop();
    if (!state) return;
    this.redoStack.push(this.captureHistory());
    this.breakHistoryGroup();
    this.restoreHistory(state);
    if (!this.paused.value) this.flushPaused();
  }

  redo(): void {
    const state = this.redoStack.pop();
    if (!state) return;
    this.undoStack.push(this.captureHistory());
    this.breakHistoryGroup();
    this.restoreHistory(state);
    if (!this.paused.value) this.flushPaused();
  }

  transaction(action: () => void): void {
    if (this.transactionDepth === 0) {
      this.breakHistoryGroup();
      this.transactionRecorded = false;
    }
    this.transactionDepth++;
    try { action(); } finally {
      this.transactionDepth--;
      if (this.transactionDepth === 0) this.breakHistoryGroup();
    }
  }

  textForSaving(): string {
    if (this.pendingGeometry.size) throw new Error('Fix the workspace text before saving pending node moves or resizes');
    return this.text.value;
  }

  loadFromText(text: string): boolean {
    const loaded = new WorkspaceStore({ nodes: [], wires: [], groups: [] });
    const valid = loaded.replaceFromText(text);
    this.recordHistory();
    this.restoreHistory({ ...loaded.captureHistory(), documentId: ++this.nextDocumentId });
    return valid;
  }

  /** Pause or resume updating the interpreter from typed text. Resuming evaluates what was typed. */
  setPaused(paused: boolean): void {
    this.paused.value = paused;
    if (!paused) this.flushPaused();
  }

  /** Text typed in the editor: evaluated at once, or only stored while updates are paused. */
  typeText(text: string, historyGroup?: string): boolean {
    if (!this.paused.value) return this.replaceFromText(text, historyGroup);
    if (text === this.text.value) return true;
    this.recordHistory(historyGroup);
    this.text.value = text;
    this.stale = true;
    return true;
  }

  /** Evaluate text typed while paused before anything else reads or changes the model. */
  private flushPaused(): void {
    if (!this.stale) return;
    this.stale = false;
    this.replaceFromText(this.text.value);
  }

  replaceFromText(text: string, historyGroup?: string): boolean {
    this.stale = false;
    if (text !== this.text.value || this.pendingGeometry.size) this.recordHistory(historyGroup);
    try {
      const calculatorMode = isCalculatorText(text);
      const parsed = calculatorMode ? calculatorToWorkspace(text) : textToWorkspace(text);
      let snapshot = cloneWorkspace(calculateWorkspace(parsed));
      let nextText = text;
      if (calculatorMode && this.pendingGeometry.size) {
        const previous = snapshot;
        snapshot = {
          ...snapshot,
          nodes: snapshot.nodes.map((node) => {
            const geometry = this.pendingGeometry.get(node.id);
            return geometry ? { ...node, ...geometry } : node;
          }),
        };
        nextText = workspaceToCalculator(snapshot, text, previous);
        snapshot = cloneWorkspace(calculateWorkspace(calculatorToWorkspace(nextText)));
      }
      const outputs = calculatorMode ? calculatorLineOutputs(nextText, snapshot) : [];
      this.pendingGeometry.clear();
      this.workspace.value = snapshot;
      this.calculatorMode = calculatorMode;
      this.text.value = nextText;
      this.parseError.value = null;
      this.lineOutputs.value = outputs;
      return true;
    } catch (error) {
      this.text.value = text;
      this.parseError.value = error instanceof Error ? error.message : String(error);
      this.updateLineOutputs(text, this.workspace.value);
      return false;
    }
  }

  replaceWorkspace(workspace: Workspace): void {
    this.flushPaused();
    if (this.parseError.value) throw new Error('Fix the workspace text before changing the canvas');
    validateWorkspace(workspace);
    const snapshot = cloneWorkspace(calculateWorkspace(workspace));
    const text = this.serialize(snapshot);
    if (text !== this.text.value) this.recordHistory();
    this.workspace.value = snapshot;
    this.text.value = text;
    this.parseError.value = null;
    this.lineOutputs.value = this.calculatorMode ? calculatorLineOutputs(this.text.value, snapshot) : [];
  }

  /** Create, update and remove plots as Graph statements in the calculator script. */
  createPlot(ySymbol?: string, init: Partial<Pick<PlotGraph, 'title' | 'xSymbol' | 'series' | 'sheet'>> & { settings?: Partial<PlotGraph['settings']> } = {}): string {
    this.flushPaused();
    if (!this.calculatorMode || this.parseError.value) throw new Error('Open valid calculator text before creating a graph');
    const workspace = this.workspace.value;
    const y = ySymbol ?? workspace.nodes.find((node) => node.source === 'calculator' && node.parameters === undefined)?.outputs[0]?.name;
    if (!y) throw new Error('Define a variable before creating a graph');
    const used = new Set([...workspace.nodes.filter((node) => node.source === 'calculator').map((node) => node.outputs[0]?.name),
      ...workspace.nodes.map((node) => node.calculatorCommand?.alias),
      ...(workspace.plots ?? []).map((plot) => plot.alias), ...workspace.groups.map((group) => group.calculatorAlias)]);
    let alias = 'Graph1', i = 2;
    while (used.has(alias)) alias = `Graph${i++}`;
    const x = Math.max(24, ...workspace.nodes.map((node) => node.position.x + node.size.width + 100),
      ...(workspace.plots ?? []).map((plot) => plot.position.x + plot.size.width + 100));
    const plot: PlotGraph = { id: `plot-${alias}`, alias, line: 0, title: init.title ?? alias, xSymbol: init.xSymbol ?? '', ySymbol: y,
      series: init.series ?? [], position: { x, y: 24 }, size: { width: 600, height: 400 }, ...(init.sheet ? { sheet: init.sheet } : {}),
      settings: { ...DEFAULT_PLOT_SETTINGS, ...init.settings } };
    const text = writePlotCommand(this.text.value, plot);
    this.applyPlotText(text);
    this.selectedPlotId.value = plot.id;
    return plot.id;
  }

  selectPlot(id: string | null): void {
    if (id !== null && !this.workspace.value.plots?.some((plot) => plot.id === id)) throw new Error(`Unknown graph "${id}"`);
    this.selectedPlotId.value = id;
  }

  updatePlot(id: string, patch: Partial<Pick<PlotGraph, 'title' | 'xSymbol' | 'ySymbol' | 'series' | 'position' | 'size' | 'sheet' | 'settings' | 'fit' | 'errorY' | 'errorX'>>): void {
    this.flushPaused();
    if (!this.calculatorMode || this.parseError.value) throw new Error('Fix the workspace text before changing a graph');
    const old = this.workspace.value.plots?.find((plot) => plot.id === id);
    if (!old) throw new Error(`Unknown graph "${id}"`);
    const next = { ...old, ...patch };
    if (('position' in patch || 'size' in patch) && (!Number.isFinite(next.position.x) || !Number.isFinite(next.position.y) || !Number.isFinite(next.size.width) || !Number.isFinite(next.size.height) || next.size.width <= 0 || next.size.height <= 0)) throw new Error('Graph position and size must be finite and size positive');
    this.applyPlotText(writePlotCommand(this.text.value, next, old));
  }

  removePlot(id: string): void {
    this.flushPaused();
    if (!this.calculatorMode || this.parseError.value) throw new Error('Fix the workspace text before changing a graph');
    const plot = this.workspace.value.plots?.find((item) => item.id === id);
    if (!plot) throw new Error(`Unknown graph "${id}"`);
    const sections = this.text.value.split(/\r?\n---\r?\n/), lines = sections[0].split(/\r?\n/);
    // Keep trailing comments, including hashes inside quoted strings.
    const commentOf = (line: string) => {
      let quote = '', escaped = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (escaped) { escaped = false; continue; }
        if (quote && c === '\\') { escaped = true; continue; }
        if (quote && c === quote) { quote = ''; continue; }
        if (!quote && (c === '"' || c === "'")) { quote = c; continue; }
        if (!quote && c === '#') return line.slice(i);
      }
      return '';
    };
    lines[plot.line - 1] = commentOf(lines[plot.line - 1]);
    if (plot.alias) {
      const property = new RegExp(`^\\s*${plot.alias}\\.name(?:\\s*=|\\s*(?:#|$))`);
      for (let i = plot.line; i < lines.length; i++) {
        if (property.test(lines[i])) lines[i] = commentOf(lines[i]);
      }
    }
    const text = lines.join('\n') + (sections.length > 1 ? `\n---\n${sections.slice(1).join('\n---\n')}` : '');
    this.applyPlotText(text);
    if (this.selectedPlotId.value === id) this.selectedPlotId.value = null;
  }

  private applyPlotText(text: string): void {
    // Validate before publishing so an invalid editor action is atomic.
    const parsed = calculatorToWorkspace(text);
    const snapshot = cloneWorkspace(calculateWorkspace(parsed));
    if (text !== this.text.value) this.recordHistory();
    this.workspace.value = snapshot;
    this.text.value = text;
    this.parseError.value = null;
    this.lineOutputs.value = calculatorLineOutputs(text, snapshot);
  }

  setVariableName(nodeId: string, name: string): void {
    this.flushPaused();
    if (this.parseError.value) throw new Error('Fix the workspace text before changing the canvas');
    const node = this.workspace.value.nodes.find((item) => item.id === nodeId);
    if (!node) throw new Error(`Unknown node "${nodeId}"`);
    const canonical = this.workspace.value.nodes.find((item) => item.id === (node.canonicalId ?? node.id));
    if (!this.calculatorMode || !canonical || canonical.source !== 'calculator' || !canonical.calculatorLine) {
      throw new Error('Variable labels require calculator text');
    }
    const symbol = canonical.outputs.find((cell) => cell.id === 'result')?.name;
    if (!symbol) throw new Error(`Node "${nodeId}" has no variable`);
    const text = renameCalculatorSymbol(this.text.value, symbol, name.trim());
    if (!this.replaceFromText(text)) throw new Error(this.parseError.value ?? 'Could not rename variable');
  }

  /** The display name shown in headers, written as `x.name = "..."`; empty or the symbol removes it. */
  setVariableLabel(nodeId: string, label: string): void {
    this.flushPaused();
    if (this.parseError.value) throw new Error('Fix the workspace text before changing the canvas');
    const node = this.workspace.value.nodes.find((item) => item.id === nodeId);
    const canonical = this.workspace.value.nodes.find((item) => item.id === (node?.canonicalId ?? node?.id));
    const symbol = canonical?.source === 'calculator' ? canonical.outputs.find((cell) => cell.id === 'result')?.name : undefined;
    if (!this.calculatorMode || !symbol) throw new Error('Variable names require calculator text');
    const name = label.trim();
    const text = writeVariableProperty(this.text.value, symbol, 'name', !name || name === symbol ? null : JSON.stringify(name));
    if (text !== this.text.value && !this.replaceFromText(text)) throw new Error(this.parseError.value ?? 'Could not set the name');
  }

  /** Apply font/alignment/collapse properties to variables as MATLAB-style property lines. null removes one. */
  setVariableFormat(nodeIds: string[], patch: { [K in keyof VariableFormat]?: VariableFormat[K] | null }): void {
    this.flushPaused();
    if (this.parseError.value) throw new Error('Fix the workspace text before formatting');
    if (!this.calculatorMode) throw new Error('Formatting requires calculator text');
    let text = this.text.value;
    for (const id of new Set(nodeIds)) {
      const node = this.workspace.value.nodes.find((item) => item.id === id);
      const canonical = this.workspace.value.nodes.find((item) => item.id === (node?.canonicalId ?? node?.id));
      const symbol = canonical?.source === 'calculator' ? canonical.outputs.find((cell) => cell.id === 'result')?.name : undefined;
      if (!symbol) continue;
      for (const [key, value] of Object.entries(patch)) {
        const neutral = value === null || value === undefined || value === 'normal' || value === false || value === '' || (key === 'HorizontalAlignment' && value === 'left') || (key === 'HeaderAlignment' && value === 'left') || (key === 'NumberFormat' && value === 'general');
        text = writeVariableProperty(text, symbol, key, neutral ? null : JSON.stringify(value));
      }
    }
    if (text !== this.text.value && !this.replaceFromText(text)) throw new Error(this.parseError.value ?? 'Could not apply format');
  }

  /**
   * Edit per-cell decoration and column widths. The callback mutates copies; the result is written back
   * as canonical Format(...) / ColumnWidth(...) lines so the text stays the source of truth.
   */
  updateDecoration(change: (formats: Record<string, CellFormat>, widths: Record<string, number>) => void): void {
    this.flushPaused();
    if (this.parseError.value) throw new Error('Fix the workspace text before formatting');
    if (!this.calculatorMode) throw new Error('Formatting requires calculator text');
    const formats: Record<string, CellFormat> = {};
    for (const [key, format] of Object.entries(this.workspace.value.cellFormats ?? {})) formats[key] = { ...format, ...(format.borders ? { borders: { ...format.borders } } : {}) };
    const widths = { ...this.workspace.value.columnWidths };
    change(formats, widths);
    const text = writeCellDecoration(this.text.value, formats, widths);
    if (text !== this.text.value && !this.replaceFromText(text)) throw new Error(this.parseError.value ?? 'Could not apply formatting');
  }

  setNodeName(nodeId: string, name: string): void {
    this.flushPaused();
    if (this.parseError.value) throw new Error('Fix the workspace text before changing the canvas');
    const workspace = this.workspace.value;
    const node = workspace.nodes.find((item) => item.id === nodeId);
    if (!node) throw new Error(`Unknown node "${nodeId}"`);
    if (node.groupId) {
      this.commit({ ...workspace, groups: workspace.groups.map((group) => group.id === node.groupId ? { ...group, name } : group) });
      return;
    }
    this.commit({
      ...workspace,
      nodes: workspace.nodes.map((item) => item.id === nodeId
        ? this.calculatorMode
          ? { ...item, calculatorCommand: { ...(item.calculatorCommand ?? { line: 0 }), name } }
          : { ...item, title: name }
        : item),
    });
  }

  updateNodePosition(nodeId: string, position: Point): void {
    this.updateNodePositions([{ nodeId, position }]);
  }

  updateNodePositions(changes: Array<{ nodeId: string; position: Point }>): void {
    this.flushPaused();
    const workspace = this.workspace.value;
    const positions = new Map<string, Point>();
    for (const { nodeId, position } of changes) {
      if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) throw new Error('Node position x and y must be finite numbers');
      if (!workspace.nodes.some((node) => node.id === nodeId)) throw new Error(`Unknown node "${nodeId}"`);
      if (positions.has(nodeId)) throw new Error(`Node "${nodeId}" appears more than once`);
      positions.set(nodeId, { ...position });
    }
    this.commitGeometry({
      ...workspace,
      nodes: workspace.nodes.map((node) => positions.has(node.id) ? { ...node, position: positions.get(node.id)! } : node),
    }, [...positions.keys()]);
  }

  updateNodeSize(nodeId: string, size: Size): void {
    this.flushPaused();
    if (!Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width <= 0 || size.height <= 0) {
      throw new Error('Node width and height must be finite positive numbers');
    }
    const workspace = this.workspace.value;
    if (!workspace.nodes.some((node) => node.id === nodeId)) throw new Error(`Unknown node "${nodeId}"`);
    this.commitGeometry({
      ...workspace,
      nodes: workspace.nodes.map((node) => node.id === nodeId
        ? { ...node, size: { width: size.width, height: size.height } }
        : node),
    }, [nodeId]);
  }

  updateNodeGroupSize(nodeIds: string[], size: Size): void {
    this.flushPaused();
    if (!Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width <= 0 || size.height <= 0) {
      throw new Error('Node width and height must be finite positive numbers');
    }
    const workspace = this.workspace.value;
    const members = nodeIds.map((id) => {
      const member = workspace.nodes.find((node) => node.id === id);
      if (!member) throw new Error(`Unknown node "${id}"`);
      return member;
    });
    if (!members.length || new Set(nodeIds).size !== members.length) throw new Error('Invalid node members');
    const group = workspace.groups.find((candidate) => candidate.id === members[0].groupId);
    if (members.length > 1 && (!group || group.nodeIds.length !== members.length || !group.nodeIds.every((id) => nodeIds.includes(id)))) {
      throw new Error('Variables must belong to the same node');
    }
    const total = members.reduce((sum, member) => sum + member.size.width, 0);
    let x = Math.min(...members.map((member) => member.position.x));
    const sizes = new Map(members.map((member) => {
      const width = member.size.width * size.width / total;
      const result = { position: { x, y: member.position.y }, size: { width, height: size.height } };
      x += width;
      return [member.id, result] as const;
    }));
    this.commitGeometry({
      ...workspace,
      nodes: workspace.nodes.map((node) => {
        const geometry = sizes.get(node.id);
        return geometry ? { ...node, ...geometry } : node;
      }),
    }, nodeIds);
  }

  setCellFormula(nodeId: string, cellId: string, formula: string, latex?: string, historyGroup?: string): void {
    this.flushPaused();
    const workspace = this.workspace.value;
    const node = workspace.nodes.find((candidate) => candidate.id === nodeId);
    if (!node) throw new Error(`Unknown node "${nodeId}"`);
    const isInput = node.inputs.some((cell) => cell.id === cellId);
    const found = isInput || node.outputs.some((cell) => cell.id === cellId);
    if (!found) throw new Error(`Unknown cell "${nodeId}.${cellId}"`);
    if (node.source === 'calculator' || node.source === 'calculator-view') {
      if (isInput) throw new Error('Edit the formula to change a calculator dependency');
      const canonical = node.source === 'calculator-view'
        ? workspace.nodes.find((candidate) => candidate.id === node.canonicalId)
        : node;
      const output = canonical?.outputs.find((cell) => cell.id === cellId);
      if (!canonical || !output) throw new Error(`Unknown calculator variable for "${nodeId}.${cellId}"`);
      const isFunctionForm = /^\s*[A-Za-z][A-Za-z0-9_]*\s*\([^()]*\)\s*=/.test(formula);
      const assignment = isFunctionForm ? { formula } : parseNameAssignment(formula);
      let baseText = this.text.value;
      let symbol = output.name;
      if (assignment.name && assignment.name !== symbol && !this.parseError.value) {
        baseText = renameCalculatorSymbol(baseText, symbol, assignment.name);
        symbol = assignment.name;
      }
      formula = assignment.formula;
      const text = sortCalculatorDefinitions(replaceCalculatorFormula(baseText, symbol, formula));
      if (!this.replaceFromText(text, historyGroup)) {
        const definitionLine = text.split(/\r?\n/).findIndex((line) =>
          new RegExp(`^\\s*${output.name}(?:\\s*\\([^()]*\\))?\\s*=`).test(line)) + 1;
        const errorLine = Number(/Line (\d+)/.exec(this.parseError.value ?? '')?.[1] ?? 0);
        const validationError = errorLine === definitionLine ? this.parseError.value : null;
        const updated = {
          ...workspace,
          nodes: workspace.nodes.map((candidate) => candidate.id === canonical.id || candidate.canonicalId === canonical.id
            ? {
              ...candidate,
              outputs: candidate.outputs.map((cell) => {
                if (cell.id !== cellId) return cell;
                const next = { ...cell, formula };
                delete next.validationError;
                if (validationError) next.validationError = validationError;
                if (latex === undefined) delete next.latex;
                else next.latex = latex;
                return next;
              }),
            }
            : candidate),
        };
        this.workspace.value = cloneWorkspace(calculateWorkspace(updated));
        this.updateLineOutputs(text, this.workspace.value);
      }
      return;
    }
    const updateCells = (cells: GraphNode['inputs']) => cells.map((cell) => {
      if (cell.id !== cellId) return { ...cell };
      const updated = { ...cell, formula };
      if (latex === undefined) delete updated.latex;
      else updated.latex = latex;
      return updated;
    });
    this.commit({
      ...workspace,
      wires: isInput
        ? workspace.wires.filter((wire) => wire.to.nodeId !== nodeId || wire.to.cellId !== cellId)
        : workspace.wires,
      nodes: workspace.nodes.map((candidate) => candidate.id === nodeId
        ? { ...candidate, inputs: updateCells(candidate.inputs), outputs: updateCells(candidate.outputs) }
        : candidate),
    });
  }

  appendCellValue(nodeId: string, cellId: string, expression: string): void {
    this.flushPaused();
    const node = this.workspace.value.nodes.find((candidate) => candidate.id === nodeId);
    if (!node) throw new Error(`Unknown node "${nodeId}"`);
    const cell = node.outputs.find((candidate) => candidate.id === cellId);
    if (!cell) throw new Error(`Unknown output "${nodeId}.${cellId}"`);
    if (node.parameters !== undefined || node.inputs.length !== 1 || node.inputs[0].id !== 'arg-self') {
      throw new Error('Only independent tensors can be extended');
    }
    this.setCellFormula(nodeId, cellId, appendTensorValue(cell, expression));
  }

  connect(from: PortRef, to: PortRef): void {
    this.flushPaused();
    const workspace = this.workspace.value;
    portExists(workspace, from, 'output');
    portExists(workspace, to, 'input');
    const fromNode = workspace.nodes.find((node) => node.id === from.nodeId);
    const toNode = workspace.nodes.find((node) => node.id === to.nodeId);
    const source = fromNode?.source === 'calculator-view'
      ? workspace.nodes.find((node) => node.id === fromNode.canonicalId)
      : fromNode;
    const target = toNode?.source === 'calculator-view'
      ? workspace.nodes.find((node) => node.id === toNode.canonicalId)
      : toNode;
    const output = source?.outputs.find((cell) => cell.id === from.cellId);
    const input = target?.inputs.find((cell) => cell.id === to.cellId);
    if (!source || !target || !output || !input) throw new Error('Unknown connection endpoint');
    if (target.source === 'calculator') {
      if (source.source !== 'calculator') throw new Error('Calculator dependencies must reference a calculator variable');
      if (target.parameters?.includes(output.name)) throw new Error(`"${output.name}" is a function parameter, not an external dependency`);
      const expression = target.outputs.find((cell) => cell.id === 'result');
      if (!expression?.formula) throw new Error(`Node "${target.title}" has no formula`);
      const transformed = input.id === 'arg-self' ? output.name : parse(expression.formula).transform((node) =>
        isSymbolNode(node) && node.name === input.name ? new SymbolNode(output.name) : node,
      ).toString();
      this.commit({
        ...workspace,
        nodes: workspace.nodes.map((node) => node.id === target.id
          ? { ...node, outputs: node.outputs.map((cell) => cell.id === expression.id ? { ...cell, formula: transformed } : cell) }
          : node),
      }, true);
      return;
    }
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(output.name)) {
      throw new Error(`Output "${output.name}" is not a valid formula symbol`);
    }
    if (output.name !== input.name && [...target.inputs, ...target.outputs].some((cell) => cell.id !== input.id && cell.name === output.name)) {
      throw new Error(`Node "${target.title}" already has a cell named "${output.name}"`);
    }
    const used = new Set(workspace.wires.map((wire) => wire.id));
    const seed = `${from.nodeId}-${from.cellId}-to-${to.nodeId}-${to.cellId}`;
    const wire: Wire = { id: uniqueId('wire', seed, used), from: { ...from }, to: { ...to } };
    const rewrite = (cell: GraphNode['outputs'][number]) => {
      if (!cell.formula || input.name === output.name) return { ...cell };
      const expression = parse(cell.formula);
      if (expression.type === 'FunctionAssignmentNode') {
        throw new Error('Reconnect function dependencies in calculator text');
      }
      return {
        ...cell,
        formula: expression.transform((node) =>
          isSymbolNode(node) && node.name === input.name ? new SymbolNode(output.name) : node,
        ).toString(),
      };
    };
    this.commit({
      ...workspace,
      nodes: workspace.nodes.map((node) => node.id === target.id ? {
        ...node,
        inputs: node.inputs.map((cell) => cell.id === input.id ? { ...cell, name: output.name } : rewrite(cell)),
        outputs: node.outputs.map(rewrite),
      } : node),
      wires: [...workspace.wires.filter((existing) => existing.to.nodeId !== to.nodeId || existing.to.cellId !== to.cellId), wire],
    });
  }

  disconnect(wireId: string): void {
    this.flushPaused();
    const workspace = this.workspace.value;
    const wire = workspace.wires.find((candidate) => candidate.id === wireId);
    if (!wire) throw new Error(`Unknown wire "${wireId}"`);
    const targetSource = workspace.nodes.find((node) => node.id === wire.to.nodeId)?.source;
    if (targetSource === 'calculator' || targetSource === 'calculator-view') {
      throw new Error('A formula dependency cannot be disconnected; reconnect its notch or edit the formula');
    }
    this.commit({ ...workspace, wires: workspace.wires.filter((wire) => wire.id !== wireId) });
  }

  removeNode(nodeId: string): void {
    this.removeNodes([nodeId]);
  }

  removeNodes(nodeIds: string[]): void {
    this.flushPaused();
    this.transaction(() => this.removeNodesNow(nodeIds));
  }

  private removeNodesNow(nodeIds: string[]): void {
    let workspace = this.workspace.value;
    const selected = new Set(nodeIds);
    for (const id of selected) {
      if (!workspace.nodes.some((node) => node.id === id)) throw new Error(`Unknown node "${id}"`);
    }
    const replacements = new Map<string, string>();
    for (const id of selected) {
      const canonical = workspace.nodes.find((node) => node.id === id);
      if (canonical?.source !== 'calculator') continue;
      const view = workspace.nodes.find((node) => node.canonicalId === id && !selected.has(node.id));
      if (view) replacements.set(view.id, id);
    }
    const retained = new Set(replacements.values());
    // Graphs that plot a deleted variable go with it; everything else keeps working and just reports errors.
    const deletedNames = new Set(workspace.nodes.filter((node) => selected.has(node.id) && !retained.has(node.id)).flatMap((node) => node.outputs.map((cell) => cell.name)));
    for (const plot of workspace.plots ?? []) {
      if ([plot.ySymbol, plot.xSymbol, ...plot.series.map((item) => item.ySymbol)].some((symbol) => deletedNames.has(symbol))) { this.removePlot(plot.id); continue; }
      // Error bars taken from a deleted variable are dropped; the chart stays.
      const kept = (source: string | undefined) => (source && deletedNames.has(source) ? undefined : source);
      const series = plot.series.map((item) => ({ ...item, errorY: kept(item.errorY), errorX: kept(item.errorX) }));
      if (kept(plot.errorY) !== plot.errorY || kept(plot.errorX) !== plot.errorX || series.some((item, i) => item.errorY !== plot.series[i].errorY || item.errorX !== plot.series[i].errorX)) {
        this.updatePlot(plot.id, { errorY: kept(plot.errorY), errorX: kept(plot.errorX), series });
      }
    }
    workspace = this.workspace.value;
    const groups = workspace.groups.map((group) => ({
      ...group,
      nodeIds: group.nodeIds.filter((id) => !selected.has(id)).map((id) => replacements.get(id) ?? id),
    }))
      .filter((group) => group.nodeIds.length > 1);
    const membership = new Map(groups.flatMap((group) => group.nodeIds.map((id) => [id, group.id] as const)));
    this.commit({
      ...workspace,
      nodes: workspace.nodes.filter((node) => (!selected.has(node.id) || retained.has(node.id)) && !replacements.has(node.id)).map((node) => {
        const viewId = [...replacements].find(([, canonicalId]) => canonicalId === node.id)?.[0];
        const view = viewId ? workspace.nodes.find((candidate) => candidate.id === viewId) : undefined;
        const result = view ? {
          ...node,
          position: { ...view.position },
          size: { ...view.size },
          calculatorCommand: view.calculatorCommand,
        } : { ...node };
        const groupId = membership.get(node.id);
        if (groupId) result.groupId = groupId;
        else delete result.groupId;
        return result;
      }),
      wires: workspace.wires.filter((wire) => (!selected.has(wire.from.nodeId) || retained.has(wire.from.nodeId)) && !selected.has(wire.to.nodeId))
        .map((wire) => ({
          ...wire,
          from: { ...wire.from, nodeId: replacements.get(wire.from.nodeId) ?? wire.from.nodeId },
          to: { ...wire.to, nodeId: replacements.get(wire.to.nodeId) ?? wire.to.nodeId },
        })),
      groups,
    });
  }

  groupNodes(nodeIds: string[]): void {
    this.flushPaused();
    const workspace = this.workspace.value;
    const selected = [...new Set(nodeIds)];
    if (selected.length !== nodeIds.length) throw new Error('A node may only appear once in a group');
    if (selected.length === 0) throw new Error('Cannot create an empty group');
    const nodeSet = new Set(workspace.nodes.map((node) => node.id));
    for (const id of selected) if (!nodeSet.has(id)) throw new Error(`Unknown node "${id}"`);

    const selectedSet = new Set(selected);
    const groups = workspace.groups
      .map((group) => ({ ...group, nodeIds: group.nodeIds.filter((id) => !selectedSet.has(id)) }))
      .filter((group) => group.nodeIds.length > 1);
    const remainingGroupedIds = new Set(groups.flatMap((group) => group.nodeIds));
    const usedIds = new Set(groups.map((group) => group.id));
    const groupId = uniqueId('group', [...selected].sort().join('-'), usedIds);
    const members = workspace.nodes.filter((node) => selectedSet.has(node.id))
      .sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y || a.id.localeCompare(b.id));
    const left = Math.min(...members.map((node) => node.position.x));
    const top = Math.min(...members.map((node) => node.position.y));
    let x = left;
    const positions = new Map(members.map((node) => {
      const position = { x, y: top };
      x += node.size.width;
      return [node.id, position] as const;
    }));
    groups.push({ id: groupId, nodeIds: members.map((node) => node.id) });
    this.commit({
      ...workspace,
      groups,
      nodes: workspace.nodes.map((node) => {
        const position = positions.get(node.id);
        if (position) return { ...node, groupId, position };
        if (!node.groupId || remainingGroupedIds.has(node.id)) return { ...node };
        const ungrouped = { ...node };
        delete ungrouped.groupId;
        return ungrouped;
      }),
    });
  }

  ungroupNode(nodeId: string): void {
    this.flushPaused();
    const workspace = this.workspace.value;
    const node = workspace.nodes.find((candidate) => candidate.id === nodeId);
    if (!node) throw new Error(`Unknown node "${nodeId}"`);
    if (node.groupId === undefined) return;
    const remaining = workspace.groups.find((group) => group.id === node.groupId)?.nodeIds
      .filter((id) => id !== nodeId) ?? [];
    const members = workspace.nodes.filter((candidate) => candidate.groupId === node.groupId);
    const left = Math.min(...members.map((candidate) => candidate.position.x));
    const top = Math.min(...members.map((candidate) => candidate.position.y));
    let x = left;
    const positions = new Map(remaining.map((id) => {
      const member = members.find((candidate) => candidate.id === id);
      if (!member) throw new Error(`Unknown node "${id}"`);
      const position = { x, y: top };
      x += member.size.width;
      return [id, position] as const;
    }));
    positions.set(nodeId, { x: x + 70, y: top });
    const dissolveGroup = remaining.length <= 1;
    const groups = workspace.groups
      .map((group) => group.id === node.groupId
        ? { ...group, nodeIds: group.nodeIds.filter((id) => id !== nodeId) }
        : { ...group, nodeIds: [...group.nodeIds] })
      .filter((group) => group.nodeIds.length > 0 && !(dissolveGroup && group.id === node.groupId));
    this.commit({
      ...workspace,
      groups,
      nodes: workspace.nodes.map((candidate) => {
        const position = positions.get(candidate.id);
        if (candidate.id !== nodeId && !(dissolveGroup && remaining.includes(candidate.id))) {
          return position ? { ...candidate, position } : { ...candidate };
        }
        const ungrouped = position ? { ...candidate, position } : { ...candidate };
        delete ungrouped.groupId;
        return ungrouped;
      }),
    });
  }

  /** `reorder` moves definitions (and the variables they depend on) so every variable comes after what it uses. */
  private commit(workspace: Workspace, reorder = false): void {
    if (this.parseError.value) throw new Error('Fix the workspace text before changing the canvas');
    validateWorkspace(workspace);
    let text = this.serialize(workspace);
    if (reorder && this.calculatorMode) text = sortCalculatorDefinitions(text);
    const prepared = this.calculatorMode ? calculatorToWorkspace(text) : workspace;
    const snapshot = cloneWorkspace(calculateWorkspace(prepared));
    if (text !== this.text.value) this.recordHistory();
    this.workspace.value = snapshot;
    this.text.value = text;
    this.parseError.value = null;
    this.lineOutputs.value = this.calculatorMode ? calculatorLineOutputs(text, snapshot) : [];
  }

  private commitGeometry(workspace: Workspace, nodeIds: string[]): void {
    if (!this.parseError.value) {
      this.commit(workspace);
      return;
    }
    const changed = nodeIds.some((id) => {
      const before = this.workspace.value.nodes.find((node) => node.id === id);
      const after = workspace.nodes.find((node) => node.id === id);
      return before && after && (before.position.x !== after.position.x || before.position.y !== after.position.y
        || before.size.width !== after.size.width || before.size.height !== after.size.height);
    });
    if (changed) this.recordHistory();
    for (const id of nodeIds) {
      const before = this.workspace.value.nodes.find((node) => node.id === id);
      const after = workspace.nodes.find((node) => node.id === id);
      if (!before || !after) throw new Error(`Unknown node "${id}"`);
      const pending = this.pendingGeometry.get(id) ?? {};
      if (before.position.x !== after.position.x || before.position.y !== after.position.y) pending.position = { ...after.position };
      if (before.size.width !== after.size.width || before.size.height !== after.size.height) pending.size = { ...after.size };
      this.pendingGeometry.set(id, pending);
    }
    this.workspace.value = cloneWorkspace(workspace);
  }

  private updateLineOutputs(text: string, workspace: Workspace): void {
    const outputs = isCalculatorText(text) ? calculatorLineOutputs(text, workspace) : [];
    const error = this.parseError.value;
    const line = Number(/Line (\d+)/.exec(error ?? '')?.[1] ?? 0);
    this.lineOutputs.value = outputs.map((output) => output.line === line && error ? { ...output, error } : output);
  }

  private serialize(workspace: Workspace): string {
    return this.calculatorMode ? workspaceToCalculator(workspace, this.text.value, this.workspace.value) : workspaceToText(workspace);
  }
}
