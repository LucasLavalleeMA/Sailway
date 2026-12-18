import { dump, load } from 'js-yaml';
import type { CellModel, GraphNode, NodeGroup, Point, Size, Workspace, Wire } from './model';

type Data = Record<string, unknown>;

const isRecord = (value: unknown): value is Data =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${label} must be a non-empty string`);
  }
  return value;
}

function optionalNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number`);
  }
  return value;
}

function slug(value: string): string {
  const result = value.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return result || 'item';
}

function generatedId(prefix: string, seed: string, used: Set<string>): string {
  const base = `${prefix}-${slug(seed)}`;
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) candidate = `${base}-${suffix++}`;
  used.add(candidate);
  return candidate;
}

function asList(value: unknown, label: string): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${label} must be a list`);
  return value;
}

function parseCellList(value: unknown, nodeId: string, direction: string, usedIds: Set<string>): CellModel[] {
  return asList(value, `Node "${nodeId}" ${direction}`).map((item, index) => {
    if (!isRecord(item)) throw new Error(`Node "${nodeId}" ${direction}[${index}] must be a mapping`);
    const name = requiredString(item.name, `Node "${nodeId}" ${direction}[${index}].name`);
    let id: string;
    if (item.id === undefined) {
      id = generatedId('cell', name, usedIds);
    } else {
      id = requiredString(item.id, `Node "${nodeId}" ${direction}[${index}].id`);
      if (usedIds.has(id)) throw new Error(`Duplicate cell id "${id}" on node "${nodeId}"`);
      usedIds.add(id);
    }
    if (item.formula !== undefined && typeof item.formula !== 'string') {
      throw new Error(`Cell "${nodeId}.${id}" formula must be a string`);
    }
    if (item.latex !== undefined && typeof item.latex !== 'string') {
      throw new Error(`Cell "${nodeId}.${id}" latex must be a string`);
    }
    const cell: CellModel = { id, name };
    if (item.formula !== undefined) cell.formula = item.formula;
    if (item.latex !== undefined) cell.latex = item.latex;
    if (Object.prototype.hasOwnProperty.call(item, 'value')) cell.value = item.value;
    return cell;
  });
}

function parsePoint(value: unknown, label: string): Point {
  if (Array.isArray(value) && value.length === 2) {
    return { x: optionalNumber(value[0], `${label}[0]`), y: optionalNumber(value[1], `${label}[1]`) };
  }
  if (!isRecord(value)) throw new Error(`${label} must be a mapping with x and y`);
  return { x: optionalNumber(value.x, `${label}.x`), y: optionalNumber(value.y, `${label}.y`) };
}

function parseSize(value: unknown, label: string): Size {
  if (Array.isArray(value) && value.length === 2) {
    const width = optionalNumber(value[0], `${label}[0]`);
    const height = optionalNumber(value[1], `${label}[1]`);
    if (width <= 0 || height <= 0) throw new Error(`${label} width and height must be greater than zero`);
    return { width, height };
  }
  if (!isRecord(value)) throw new Error(`${label} must be a mapping with width and height`);
  const width = optionalNumber(value.width, `${label}.width`);
  const height = optionalNumber(value.height, `${label}.height`);
  if (width <= 0 || height <= 0) throw new Error(`${label} width and height must be greater than zero`);
  return { width, height };
}

function parsePort(value: unknown, label: string): { nodeId: string; cellId: string } {
  if (typeof value === 'string') {
    const separator = value.lastIndexOf('.');
    if (separator <= 0 || separator === value.length - 1) {
      throw new Error(`${label} string must be in "nodeId.cellId" form`);
    }
    return { nodeId: value.slice(0, separator), cellId: value.slice(separator + 1) };
  }
  if (!isRecord(value)) throw new Error(`${label} must be a port reference mapping or "nodeId.cellId"`);
  return {
    nodeId: requiredString(value.nodeId, `${label}.nodeId`),
    cellId: requiredString(value.cellId, `${label}.cellId`),
  };
}

function parseNodes(value: unknown): GraphNode[] {
  const entries = Array.isArray(value)
    ? value
    : isRecord(value)
      ? Object.entries(value).map(([id, node]) => {
          if (!isRecord(node)) return node;
          return { ...node, id: node.id ?? id };
        })
      : value === undefined
        ? []
        : (() => { throw new Error('"nodes" must be a list or mapping'); })();

  const usedIds = new Set<string>();
  const nodes = entries.map((item, index) => {
    if (!isRecord(item)) throw new Error(`nodes[${index}] must be a mapping`);
    const rawTitle = item.title ?? item.name;
    let id: string;
    if (item.id === undefined) {
      const title = requiredString(rawTitle, `nodes[${index}].title`);
      id = generatedId('node', title, usedIds);
    } else {
      id = requiredString(item.id, `nodes[${index}].id`);
      if (usedIds.has(id)) throw new Error(`Duplicate node id "${id}"`);
      usedIds.add(id);
    }
    const title = rawTitle === undefined ? id : requiredString(rawTitle, `nodes[${index}].title`);

    const cellIds = new Set<string>();
    const inputs = parseCellList(item.inputs ?? item.in, id, 'inputs', cellIds);
    const outputs = parseCellList(item.outputs ?? item.out, id, 'outputs', cellIds);
    const cellNames = new Set<string>();
    for (const cell of [...inputs, ...outputs]) {
      if (cellNames.has(cell.name)) throw new Error(`Duplicate cell name "${cell.name}" on node "${id}"`);
      cellNames.add(cell.name);
    }

    const position = item['@pos'] === undefined ? { x: Number.NaN, y: Number.NaN } : parsePoint(item['@pos'], `Node "${id}" @pos`);
    const size = item['@size'] === undefined
      ? { width: Number.NaN, height: Number.NaN }
      : parseSize(item['@size'], `Node "${id}" @size`);
    const groupId = item['@group'] === undefined ? undefined : requiredString(item['@group'], `Node "${id}" @group`);
    const node: GraphNode = { id, title, position, size, inputs, outputs };
    if (item.calculator === true) node.source = 'calculator';
    if (item.parameters !== undefined) {
      node.parameters = asList(item.parameters, `Node "${id}" parameters`)
        .map((parameter, index) => requiredString(parameter, `Node "${id}" parameters[${index}]`));
    }
    if (groupId !== undefined) node.groupId = groupId;
    return node;
  });
  return nodes;
}

export function validateWorkspace(workspace: Workspace): void {
  if (!workspace || !Array.isArray(workspace.nodes) || !Array.isArray(workspace.wires) || !Array.isArray(workspace.groups)) {
    throw new Error('Workspace must contain nodes, wires, and groups lists');
  }
  const nodes = new Map<string, GraphNode>();
  for (const node of workspace.nodes) {
    if (nodes.has(node.id)) throw new Error(`Duplicate node id "${node.id}"`);
    nodes.set(node.id, node);
    const ids = new Set<string>();
    for (const cell of [...node.inputs, ...node.outputs]) {
      if (ids.has(cell.id)) throw new Error(`Duplicate cell id "${cell.id}" on node "${node.id}"`);
      ids.add(cell.id);
    }
  }
  const groups = new Map<string, NodeGroup>();
  for (const group of workspace.groups) {
    if (groups.has(group.id)) throw new Error(`Duplicate group id "${group.id}"`);
    groups.set(group.id, group);
    const members = new Set<string>();
    for (const nodeId of group.nodeIds) {
      if (!nodes.has(nodeId)) throw new Error(`Group "${group.id}" references unknown node "${nodeId}"`);
      if (members.has(nodeId)) throw new Error(`Group "${group.id}" contains node "${nodeId}" more than once`);
      members.add(nodeId);
      if (nodes.get(nodeId)?.groupId !== group.id) {
        throw new Error(`Group membership mismatch: node "${nodeId}" must have @group "${group.id}"`);
      }
    }
  }
  for (const node of workspace.nodes) {
    if (node.groupId !== undefined) {
      const group = groups.get(node.groupId);
      if (!group) throw new Error(`Node "${node.id}" references unknown group "${node.groupId}"`);
      if (!group.nodeIds.includes(node.id)) throw new Error(`Group "${node.groupId}" does not list node "${node.id}"`);
    }
  }
  const wires = new Set<string>();
  const targets = new Set<string>();
  for (const wire of workspace.wires) {
    if (wires.has(wire.id)) throw new Error(`Duplicate wire id "${wire.id}"`);
    wires.add(wire.id);
    const source = nodes.get(wire.from.nodeId);
    if (!source) throw new Error(`Wire "${wire.id}" references unknown source node "${wire.from.nodeId}"`);
    if (!source.outputs.some((cell) => cell.id === wire.from.cellId)) {
      throw new Error(`Wire "${wire.id}" source "${wire.from.nodeId}.${wire.from.cellId}" is not an output`);
    }
    const target = nodes.get(wire.to.nodeId);
    if (!target) throw new Error(`Wire "${wire.id}" references unknown target node "${wire.to.nodeId}"`);
    if (!target.inputs.some((cell) => cell.id === wire.to.cellId)) {
      throw new Error(`Wire "${wire.id}" target "${wire.to.nodeId}.${wire.to.cellId}" is not an input`);
    }
    const targetKey = `${wire.to.nodeId}\u0000${wire.to.cellId}`;
    if (targets.has(targetKey)) throw new Error(`Input "${wire.to.nodeId}.${wire.to.cellId}" has more than one wire`);
    targets.add(targetKey);
  }
}

export function textToWorkspace(text: string): Workspace {
  let raw: unknown;
  try {
    raw = load(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid YAML: ${message}`);
  }
  if (raw === undefined) raw = {};
  if (!isRecord(raw)) throw new Error('Workspace YAML must be a mapping');

  const nodes = parseNodes(raw.nodes);
  const rawGroups = asList(raw.groups, 'groups');
  const groups: NodeGroup[] = rawGroups.map((entry, index) => {
    if (!isRecord(entry)) throw new Error(`groups[${index}] must be a mapping`);
    const id = requiredString(entry.id, `groups[${index}].id`);
    const nodeIdsValue = asList(entry.nodeIds ?? entry.nodes, `groups[${index}].nodeIds`)
      .map((nodeId, memberIndex) => requiredString(nodeId, `groups[${index}].nodeIds[${memberIndex}]`));
    return { id, nodeIds: nodeIdsValue };
  });
  const groupsById = new Map(groups.map((group) => [group.id, group]));
  for (const node of nodes) {
    if (node.groupId === undefined) continue;
    const group = groupsById.get(node.groupId);
    if (!group) {
      const created = { id: node.groupId, nodeIds: [node.id] };
      groups.push(created);
      groupsById.set(created.id, created);
    } else if (!group.nodeIds.includes(node.id)) {
      group.nodeIds.push(node.id);
    }
  }
  for (const group of groups) {
    for (const nodeId of group.nodeIds) {
      const node = nodes.find((candidate) => candidate.id === nodeId);
      if (!node) continue;
      if (node.groupId !== undefined && node.groupId !== group.id) {
        throw new Error(`Node "${nodeId}" belongs to multiple groups`);
      }
      node.groupId = group.id;
    }
  }
  const usedWireIds = new Set<string>();
  const wires: Wire[] = asList(raw.wires, 'wires').map((entry, index) => {
    if (!isRecord(entry)) throw new Error(`wires[${index}] must be a mapping`);
    const from = parsePort(entry.from, `wires[${index}].from`);
    const to = parsePort(entry.to, `wires[${index}].to`);
    const source = nodes.find((node) => node.id === from.nodeId);
    const sourceCell = source?.outputs.find((cell) => cell.id === from.cellId || cell.name === from.cellId);
    if (!sourceCell) throw new Error(`wires[${index}].from references unknown output "${from.nodeId}.${from.cellId}"`);
    const target = nodes.find((node) => node.id === to.nodeId);
    const targetCell = target?.inputs.find((cell) => cell.id === to.cellId || cell.name === to.cellId);
    if (!targetCell) throw new Error(`wires[${index}].to references unknown input "${to.nodeId}.${to.cellId}"`);
    from.cellId = sourceCell.id;
    to.cellId = targetCell.id;
    const seed = `${from.nodeId}-${from.cellId}-to-${to.nodeId}-${to.cellId}`;
    let id: string;
    if (entry.id === undefined) {
      id = generatedId('wire', seed, usedWireIds);
    } else {
      id = requiredString(entry.id, `wires[${index}].id`);
      if (usedWireIds.has(id)) throw new Error(`Duplicate wire id "${id}"`);
      usedWireIds.add(id);
    }
    return { id, from, to };
  });

  const workspace: Workspace = { nodes, wires, groups };
  validateWorkspace(workspace);
  return workspace;
}

export function workspaceToText(workspace: Workspace): string {
  validateWorkspace(workspace);
  const document = {
    nodes: workspace.nodes.map((node) => {
      const result: Data = { id: node.id, title: node.title };
      if (node.source === 'calculator') result.calculator = true;
      if (node.parameters?.length) result.parameters = node.parameters;
      if (Number.isFinite(node.position.x) && Number.isFinite(node.position.y)) {
        result['@pos'] = [node.position.x, node.position.y];
      }
      if (Number.isFinite(node.size.width) && Number.isFinite(node.size.height)) {
        result['@size'] = [node.size.width, node.size.height];
      }
      if (node.groupId !== undefined) result['@group'] = node.groupId;
      result.inputs = node.inputs.map((cell) => serializeCell(
        cell,
        !workspace.wires.some((wire) => wire.to.nodeId === node.id && wire.to.cellId === cell.id),
      ));
      result.outputs = node.outputs.map((cell) => serializeCell(cell, true));
      return result;
    }),
    wires: workspace.wires.map((wire) => ({
      id: wire.id,
      from: portName(workspace, wire.from.nodeId, wire.from.cellId, 'outputs'),
      to: portName(workspace, wire.to.nodeId, wire.to.cellId, 'inputs'),
    })),
    groups: workspace.groups.map((group) => ({ id: group.id, nodeIds: [...group.nodeIds] })),
  };
  return dump(document, { noRefs: true, lineWidth: 100, sortKeys: false, noCompatMode: true });
}

function serializeCell(cell: CellModel, preserveLiteralValue: boolean): Data {
  const result: Data = { id: cell.id, name: cell.name };
  if (cell.formula !== undefined) result.formula = cell.formula;
  if (cell.latex !== undefined) result.latex = cell.latex;
  if (preserveLiteralValue && cell.formula === undefined && cell.value !== undefined) {
    const value = cell.value;
    result.value = typeof value === 'object' && value !== null && 'toArray' in value && typeof value.toArray === 'function'
      ? value.toArray()
      : value;
  }
  return result;
}

function portName(workspace: Workspace, nodeId: string, cellId: string, direction: 'inputs' | 'outputs'): string {
  const node = workspace.nodes.find((candidate) => candidate.id === nodeId);
  const cell = node?.[direction].find((candidate) => candidate.id === cellId);
  if (!cell) throw new Error(`Cannot serialize unknown port "${nodeId}.${cellId}"`);
  return `${nodeId}.${cell.name}`;
}
