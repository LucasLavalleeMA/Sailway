import dagre from '@dagrejs/dagre';
import type { CellModel, GraphNode, Workspace } from './model';
import { validateWorkspace } from './parser';
import { DEGREE_FUNCTIONS } from './angles';
import { SPREADSHEET_SCOPE } from './spreadsheetFunctions';
import { evaluateWithUnits } from './units';

const functionScope = (degrees: boolean): Record<string, unknown> => ({ ...SPREADSHEET_SCOPE, ...(degrees ? DEGREE_FUNCTIONS : {}) });

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function cellScope(cells: CellModel[]): Record<string, unknown> {
  const scope: Record<string, unknown> = {};
  for (const cell of cells) {
    if (cell.value !== undefined) {
      scope[cell.name] = cell.value;
      scope[cell.id] = cell.value;
    }
  }
  return scope;
}

function evaluateCell(cell: CellModel, scope: Record<string, unknown>, variables: string[]): CellModel {
  const result: CellModel = { ...cell };
  delete result.error;
  if (result.validationError) {
    delete result.value;
    result.error = result.validationError;
    return result;
  }
  if (result.formula === undefined) return result;
  if (result.formula.trim() === '') {
    delete result.value;
    result.error = 'Formula cannot be empty';
    return result;
  }
  try {
    result.value = evaluateWithUnits(result.formula, scope, variables);
    delete result.error;
  } catch (error) {
    delete result.value;
    result.error = describeError(error);
  }
  return result;
}

function nodeWithValues(node: GraphNode, incomingByCell: Map<string, CellModel>): GraphNode {
  const inputs = node.inputs.map((input) => {
    const sourceCell = incomingByCell.get(input.id);
    if (!sourceCell) return { ...input, value: input.value, error: undefined };
    if (sourceCell.error !== undefined) {
      const result = { ...input, error: `Upstream error: ${sourceCell.error}` };
      delete result.value;
      return result;
    }
    return { ...input, value: sourceCell.value, error: undefined };
  });
  const availableCells = [...inputs, ...node.outputs];
  const variables = node.inputs.filter((input) => input.id !== 'arg-self').map((input) => input.name);
  const base = functionScope(node.angleMode === 'degrees');
  const scope = Object.assign(base, cellScope(availableCells));

  const evaluatedInputs = inputs.map((input) => {
    // A connected input reflects its source; only unconnected inputs evaluate a local formula.
    if (incomingByCell.has(input.id)) return input;
    const evaluated = evaluateCell(input, scope, variables);
    if (evaluated.value !== undefined) {
      scope[evaluated.name] = evaluated.value;
      scope[evaluated.id] = evaluated.value;
    }
    return evaluated;
  });
  const outputScope = Object.assign(functionScope(node.angleMode === 'degrees'), cellScope([...evaluatedInputs, ...node.outputs])) as Record<string, unknown>;
  const outputs = node.outputs.map((output) => {
    const evaluated = evaluateCell(output, outputScope, variables);
    if (evaluated.value !== undefined) {
      outputScope[evaluated.name] = evaluated.value;
      outputScope[evaluated.id] = evaluated.value;
    }
    return evaluated;
  });
  return { ...node, inputs: evaluatedInputs, outputs };
}

/** Evaluates node formulas in graphlib topological order and returns a new workspace. */
export function evaluateWorkspace(workspace: Workspace): Workspace {
  validateWorkspace(workspace);
  const graph = new dagre.graphlib.Graph({ directed: true });
  for (const node of workspace.nodes) graph.setNode(node.id, {});
  for (const wire of workspace.wires) graph.setEdge(wire.from.nodeId, wire.to.nodeId);

  const cycles = dagre.graphlib.alg.findCycles(graph);
  if (cycles.length > 0) {
    const detail = cycles
      .map((cycle) => [...cycle, cycle[0]].join(' -> '))
      .join('; ');
    throw new Error(`Cannot evaluate cyclic workspace: ${detail}`);
  }

  let order: string[];
  try {
    order = dagre.graphlib.alg.topsort(graph);
  } catch (error) {
    const detail = describeError(error);
    throw new Error(`Cannot evaluate cyclic workspace: ${detail}`);
  }

  const workingNodes = new Map(workspace.nodes.map((node) => [node.id, { ...node }]));
  for (const nodeId of order) {
    const node = workingNodes.get(nodeId);
    if (!node) throw new Error(`Topological order references unknown node "${nodeId}"`);
    const incomingCells = new Map<string, CellModel>();
    for (const wire of workspace.wires) {
      if (wire.to.nodeId !== nodeId) continue;
      const source = workingNodes.get(wire.from.nodeId);
      const sourceCell = source?.outputs.find((cell) => cell.id === wire.from.cellId);
      if (sourceCell) incomingCells.set(wire.to.cellId, sourceCell);
    }
    workingNodes.set(nodeId, nodeWithValues(node, incomingCells));
  }

  return { ...workspace, nodes: workspace.nodes.map((node) => workingNodes.get(node.id) ?? node) };
}
