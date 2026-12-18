import dagre from '@dagrejs/dagre';
import type { GraphNode, Workspace } from './model';
import { validateWorkspace } from './parser';
import { cellRowHeight } from './grid';

const DEFAULT_WIDTH = 200;
const HEADER_HEIGHT = 46;
const COLUMN_HEADING_HEIGHT = 38;
const VERTICAL_PADDING = 8;

function inferredSize(node: GraphNode): { width: number; height: number } {
  const width = Number.isFinite(node.size.width) && node.size.width > 0
    ? node.size.width
    : Math.max(DEFAULT_WIDTH, node.title.length * 9 + 40);
  const appendHeight = node.inputs.length === 1 && node.inputs[0].id === 'arg-self' && node.parameters === undefined ? 28 : 0;
  const collapsed = node.format?.Collapsed === true;
  const columnHeight = collapsed ? 30 : Math.max(0, ...node.outputs.map((cell) => cellRowHeight(cell) + appendHeight));
  const portHeight = 53 + Math.max(node.inputs.length, node.outputs.length) * 19 + 10;
  const minimumHeight = Math.max(portHeight, HEADER_HEIGHT + COLUMN_HEADING_HEIGHT + columnHeight + VERTICAL_PADDING);
  const height = !collapsed && Number.isFinite(node.size.height) && node.size.height > 0
    ? Math.max(node.size.height, minimumHeight)
    : minimumHeight;
  return { width, height };
}

/**
 * Places nodes with Dagre, retaining any explicitly specified node positions and sizes.
 * The parser represents omitted geometry with NaN, which is resolved here.
 */
export function inferDagLayout(workspace: Workspace): Workspace {
  validateWorkspace(workspace);
  const nodesById = new Map(workspace.nodes.map((node) => [node.id, node]));
  const sizes = new Map(workspace.nodes.map((node) => [node.id, inferredSize(node)]));
  const units: Array<{
    id: string;
    members: GraphNode[];
    width: number;
    height: number;
    x: number;
    y: number;
    fixedX: boolean;
    fixedY: boolean;
  }> = [];
  const unitByNode = new Map<string, string>();
  const added = new Set<string>();
  for (const node of workspace.nodes) {
    if (added.has(node.id)) continue;
    const group = workspace.groups.find((candidate) => candidate.id === node.groupId);
    const members = group
      ? group.nodeIds.map((id) => nodesById.get(id)).filter((member): member is GraphNode => member !== undefined)
      : [node];
    if (!members.length) continue;
    const id = group ? `group:${group.id}` : `node:${node.id}`;
    for (const member of members) {
      added.add(member.id);
      unitByNode.set(member.id, id);
    }
    const memberIds = new Set(members.map((member) => member.id));
    const inputCount = members.reduce((count, member) => count + member.inputs.filter((input) =>
      !workspace.wires.some((wire) => wire.to.nodeId === member.id && wire.to.cellId === input.id && memberIds.has(wire.from.nodeId))).length, 0);
    const outputCount = members.reduce((count, member) => count + member.outputs.length, 0);
    const xs = members.map((member) => member.position.x).filter(Number.isFinite);
    const ys = members.map((member) => member.position.y).filter(Number.isFinite);
    units.push({
      id, members,
      width: members.reduce((sum, member) => sum + sizes.get(member.id)!.width, 0),
      height: Math.max(53 + Math.max(inputCount, outputCount) * 19 + 10, ...members.map((member) => sizes.get(member.id)!.height)),
      x: xs.length ? Math.min(...xs) : Number.NaN,
      y: ys.length ? Math.min(...ys) : Number.NaN,
      fixedX: xs.length > 0,
      fixedY: ys.length > 0,
    });
  }
  const unitsById = new Map(units.map((unit) => [unit.id, unit]));
  const graph = new dagre.graphlib.Graph({ directed: true, multigraph: true });
  for (const unit of units) graph.setNode(unit.id, { width: unit.width, height: unit.height });
  for (const wire of workspace.wires) {
    const from = unitByNode.get(wire.from.nodeId);
    const to = unitByNode.get(wire.to.nodeId);
    if (from && to && from !== to) graph.setEdge(from, to, {}, wire.id);
  }
  let componentOffset = 0;
  for (const component of dagre.graphlib.alg.components(graph)) {
    const componentIds = new Set(component);
    const subgraph = new dagre.graphlib.Graph({ directed: true, multigraph: true });
    subgraph.setGraph({ rankdir: 'LR', nodesep: 48, ranksep: 100, marginx: 24, marginy: 24 });
    subgraph.setDefaultEdgeLabel(() => ({}));
    for (const id of component) {
      const unit = unitsById.get(id)!;
      subgraph.setNode(id, { width: unit.width, height: unit.height });
    }
    for (const edge of graph.edges()) {
      if (componentIds.has(edge.v) && componentIds.has(edge.w)) subgraph.setEdge(edge.v, edge.w, {}, edge.name);
    }
    dagre.layout(subgraph);
    for (const id of component) {
      const unit = unitsById.get(id)!;
      const laidOut = subgraph.node(id) as { x: number; y: number };
      if (!unit.fixedX) unit.x = componentOffset + laidOut.x - unit.width / 2;
      if (!unit.fixedY) unit.y = laidOut.y - unit.height / 2;
    }
    componentOffset += (subgraph.graph() as { width: number }).width + 100;
  }

  const cycles = dagre.graphlib.alg.findCycles(graph);
  const cyclicIds = new Set(cycles.flat());
  const components = [...cycles, ...graph.nodes().filter((id) => !cyclicIds.has(id)).map((id) => [id])];
  const componentOf = new Map(components.flatMap((component, index) => component.map((id) => [id, String(index)] as const)));
  const condensed = new dagre.graphlib.Graph({ directed: true });
  components.forEach((_, index) => condensed.setNode(String(index), {}));
  for (const edge of graph.edges()) {
    const from = componentOf.get(edge.v)!;
    const to = componentOf.get(edge.w)!;
    if (from !== to) condensed.setEdge(from, to);
  }
  const order = dagre.graphlib.alg.topsort(condensed);
  for (const componentId of order) {
    for (const edge of graph.edges().filter((item) => componentOf.get(item.v) === componentId && componentOf.get(item.w) !== componentId)) {
      const from = unitsById.get(edge.v)!;
      const to = unitsById.get(edge.w)!;
      if (!to.fixedX) to.x = Math.max(to.x, from.x + from.width + 100);
    }
  }
  for (const componentId of [...order].reverse()) {
    for (const edge of graph.edges().filter((item) => componentOf.get(item.w) === componentId && componentOf.get(item.v) !== componentId)) {
      const from = unitsById.get(edge.v)!;
      const to = unitsById.get(edge.w)!;
      if (!from.fixedX) from.x = Math.min(from.x, to.x - from.width - 100);
    }
  }

  const placed = units.filter((unit) => unit.fixedX && unit.fixedY);
  for (const unit of units.filter((item) => !item.fixedX || !item.fixedY)) {
    let collision = placed.find((other) =>
      unit.x < other.x + other.width + 24 && unit.x + unit.width + 24 > other.x
      && unit.y < other.y + other.height + 24 && unit.y + unit.height + 24 > other.y);
    while (collision) {
      if (!unit.fixedY) unit.y = collision.y + collision.height + 48;
      else unit.x = collision.x + collision.width + 100;
      collision = placed.find((other) =>
        unit.x < other.x + other.width + 24 && unit.x + unit.width + 24 > other.x
        && unit.y < other.y + other.height + 24 && unit.y + unit.height + 24 > other.y);
    }
    placed.push(unit);
  }
  const positions = new Map<string, { x: number; y: number }>();
  for (const unit of units) {
    let x = unit.x;
    for (const member of unit.members) {
      positions.set(member.id, {
        x: Number.isFinite(member.position.x) ? member.position.x : x,
        y: Number.isFinite(member.position.y) ? member.position.y : unit.y,
      });
      x += sizes.get(member.id)!.width;
    }
  }
  const nodes = workspace.nodes.map((node) => ({
    ...node,
    position: positions.get(node.id)!,
    size: sizes.get(node.id)!,
  }));
  let plotX = Math.max(24, ...nodes.map((node) => node.position.x + node.size.width + 100),
    ...(workspace.plots ?? []).filter((plot) => Number.isFinite(plot.position.x)).map((plot) => plot.position.x + plot.size.width + 100));
  const plots = workspace.plots?.map((plot) => {
    if (Number.isFinite(plot.position.x) && Number.isFinite(plot.position.y)) return plot;
    const position = { x: plotX, y: 24 };
    plotX += plot.size.width + 100;
    return { ...plot, position };
  });
  return {
    ...workspace,
    nodes,
    ...(plots ? { plots } : {}),
  };
}
