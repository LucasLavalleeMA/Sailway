import { CELL_FORMAT_KEYS, applyRangesFormat, cellFormatFromOptions, cellFormatLines, parseRanges, splitArguments as splitCommandArguments } from './cellFormat';
import type { CellFormat } from './model';
import { SPREADSHEET_SCOPE } from './spreadsheetFunctions';
import { mayHaveGaps, withBlanks } from './blanks';
import { FIT_TYPES } from './fits';
import { effectiveDisplay, numberWriter, parseNumberFormatLine, type NumberDisplay } from './numberFormat';
import { DEGREE_FUNCTIONS, parseAngleModeLine, type AngleMode } from './angles';
import * as math from 'mathjs';
import { UNIT_SCOPE, isUnitName, unitSymbols, withUnits } from './units';
import type { GraphNode, NodeGroup, PlotGraph, PlotSeries, SeriesExtras, VariableFormat, Workspace, Wire } from './model';
import { textToWorkspace } from './parser';
import { inferDagLayout } from './layout';
import { DEFAULT_PLOT_SETTINGS, validatePlotSetting, type PlotSettings } from './plots';

const separator = /\r?\n---\r?\n/;
const identifier = /^[A-Za-z][A-Za-z0-9_]*$/;
type Definition = { expression: string; parameters: string[]; line: number };
type Command = { line: number; alias?: string; members: string[]; options: Map<string, string> };

function splitComment(line: string): [string, string] {
  let quote = '', escaped = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (escaped) { escaped = false; continue; }
    if (quote && c === '\\') { escaped = true; continue; }
    if (quote && c === quote) { quote = ''; continue; }
    if (!quote && (c === '"' || c === "'")) { quote = c; continue; }
    if (!quote && c === '#') return [line.slice(0, i), line.slice(i)];
  }
  return [line, ''];
}

/** MATLAB-style property names: `x.FontWeight = "bold"`, `x.Color = "#c00000"`. */
export const FORMAT_KEYS = ['FontWeight', 'FontAngle', 'FontUnderline', 'Color', 'BackgroundColor', 'HorizontalAlignment', 'FontSize', 'Collapsed', 'Column', 'Row', 'NumberFormat', 'Decimals', 'AlignDecimal', 'Unit', 'HeaderAlignment', 'Source', 'SourceColumn', 'SourceSheet'] as const;
export type FormatKey = (typeof FORMAT_KEYS)[number];

function parseFormatValue(key: string, expression: string): unknown {
  let value: unknown;
  try { value = math.evaluate(expression); } catch { throw new Error(`${key} must be a literal value`); }
  const bad = () => new Error(`Invalid ${key}`);
  switch (key) {
    case 'FontWeight': if (value !== 'normal' && value !== 'bold') throw bad(); break;
    case 'FontAngle': if (value !== 'normal' && value !== 'italic') throw bad(); break;
    case 'NumberFormat': if (value !== 'general' && value !== 'number' && value !== 'percent' && value !== 'scientific') throw bad(); break;
    case 'Decimals': if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 12) throw bad(); break;
    case 'Unit': if (typeof value !== 'string' || value.length > 24) throw bad(); break;
    case 'Source': case 'SourceColumn': case 'SourceSheet': if (typeof value !== 'string' || !value.trim() || value.length > 260) throw bad(); break;
    case 'AlignDecimal': if (typeof value !== 'boolean') throw bad(); break;
    case 'HeaderAlignment': case 'HorizontalAlignment': if (value !== 'left' && value !== 'center' && value !== 'right') throw bad(); break;
    case 'FontUnderline': case 'Collapsed': if (typeof value !== 'boolean') throw bad(); break;
    case 'Color': case 'BackgroundColor': if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw bad(); break;
    case 'FontSize': if (typeof value !== 'number' || !Number.isFinite(value) || value < 6 || value > 96) throw bad(); break;
    case 'Column': if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 200) throw bad(); break;
    case 'Row': if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5000) throw bad(); break;
    default: throw bad();
  }
  return value;
}

const scriptParts = (text: string) => {
  const sections = text.split(separator);
  return { lines: sections[0].split(/\r?\n/), rest: sections.length > 1 ? `\n---\n${sections.slice(1).join('\n---\n')}` : '' };
};

/** Set (or with null, remove) `symbol.Property = value` in the script. */
export function writeVariableProperty(text: string, symbol: string, property: string, value: string | null): string {
  const { lines, rest } = scriptParts(text);
  const existing = new RegExp(`^\\s*${symbol}\\.${property}\\s*=`);
  let index = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (existing.test(splitComment(lines[i])[0])) { index = i; break; }
  if (value === null) {
    if (index >= 0) lines.splice(index, 1);
  } else if (index >= 0) {
    const comment = splitComment(lines[index])[1];
    lines[index] = `${symbol}.${property} = ${value}${comment ? ` ${comment}` : ''}`;
  } else {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    lines.push(`${symbol}.${property} = ${value}`);
  }
  return lines.join('\n') + rest;
}

/** "name = expr" typed in an expression box renames the variable to name; a leading "=" is ignored. */
export function parseNameAssignment(input: string): { name?: string; formula: string } {
  let formula = input;
  const leading = /^\s*=(?!=)\s*([\s\S]*)$/.exec(formula);
  if (leading) formula = leading[1];
  const named = /^\s*([A-Za-z][A-Za-z0-9_]*)\s*=(?!=)\s*(\S[\s\S]*)$/.exec(formula);
  if (named) return { name: named[1], formula: named[2] };
  return { formula };
}

/** Rename a variable's actual symbol everywhere: definitions, formulas, Node/Graph arguments, property lines. */
export function renameCalculatorSymbol(text: string, from: string, to: string): string {
  if (!identifier.test(to)) throw new Error('A variable name starts with a letter and uses letters, digits and _');
  if (from === to) return text;
  if (to in math) throw new Error(`"${to}" is a built-in name`);
  const before = calculatorToWorkspace(text);
  if (before.nodes.some((node) => node.id === `calc-${to}`) || before.groups.some((g) => g.calculatorAlias === to)
    || (before.plots ?? []).some((p) => p.alias === to)) throw new Error(`"${to}" is already defined`);
  const { lines, rest } = scriptParts(text);
  const next = renameSymbolInLines(lines, from, to).join('\n') + rest;
  calculatorToWorkspace(next);
  return next;
}

/** Token-aware rename inside script lines; does not validate the result. */
export function renameSymbolInLines(lines: string[], from: string, to: string): string[] {
  return lines.map((raw) => {
    const [code, comment] = splitComment(raw);
    const fn = /^\s*[A-Za-z][A-Za-z0-9_]*\s*\(([^()]*)\)\s*=/.exec(code);
    if (fn && fn[1].split(',').map((p) => p.trim()).includes(from)) return raw;
    const isCommand = /^\s*(?:[A-Za-z][A-Za-z0-9_]*\s*=\s*)?(?:Node|Graph)\s*\(/.test(code);
    // Occurrences of `from` that are units (the m of `3 m/s`) keep their spelling.
    const unitUses = new Set<number>();
    const definition = isUnitName(from) && !isCommand ? DEFINITION_LINE.exec(code) : null;
    if (definition) {
      try {
        const tree = math.parse(definition[4]);
        const units = unitSymbols(tree, definition[4], [from]);
        let occurrence = code.slice(0, code.length - definition[4].length).split(/[^A-Za-z0-9_]+/).filter((word) => word === from).length;
        tree.traverse((node) => {
          if (node.type !== 'SymbolNode' || (node as math.SymbolNode).name !== from) return;
          if (units.has(node)) unitUses.add(occurrence);
          occurrence += 1;
        });
      } catch { /* an unfinished line has no units to keep */ }
    }
    let seen = 0;
    let result = '', i = 0;
    while (i < code.length) {
      const c = code[i];
      if (c === '"' || c === "'") {
        let j = i + 1;
        while (j < code.length && code[j] !== c) j += code[j] === '\\' ? 2 : 1;
        result += code.slice(i, j + 1); i = j + 1; continue;
      }
      if (/[0-9]/.test(c)) { let j = i; while (j < code.length && /[0-9A-Za-z_.]/.test(code[j])) j++; result += code.slice(i, j); i = j; continue; }
      if (/[A-Za-z_]/.test(c)) {
        let j = i; while (j < code.length && /[A-Za-z0-9_]/.test(code[j])) j++;
        const word = code.slice(i, j);
        const previous = result.trimEnd().slice(-1);
        const optionKey = isCommand && /^\s*=(?!=)/.test(code.slice(j)) && (previous === '(' || previous === ',');
        const unitUse = word === from && unitUses.has(seen++);
        const renamed = word === from && previous !== '.' && !optionKey && !unitUse;
        // `2 mass` renamed to `2 m` would read as metres, so the product is written out.
        if (renamed && isUnitName(to) && /(?<![A-Za-z_])[0-9.]+\s*$/.test(result)) result = `${result.trimEnd()} * `;
        result += renamed ? to : word;
        i = j; continue;
      }
      result += c; i++;
    }
    return result + comment;
  });
}

export function replaceCalculatorVariableName(text: string, symbol: string, definitionLine: number, name: string): string {
  const sections = text.split(separator);
  const lines = sections[0].split(/\r?\n/);
  const assignment = new RegExp(`^(\\s*${symbol}\\.name\\s*=\\s*)`);
  let index = -1;
  for (let i = lines.length - 1; i >= definitionLine; i--) {
    if (assignment.test(splitComment(lines[i])[0])) { index = i; break; }
  }
  if (index >= 0) {
    const [code, comment] = splitComment(lines[index]);
    const prefix = assignment.exec(code)![1];
    lines[index] = `${prefix}${JSON.stringify(name)}${code.match(/\s*$/)?.[0] ?? ''}${comment}`;
  } else {
    lines.splice(definitionLine, 0, `${symbol}.name = ${JSON.stringify(name)}`);
  }
  return lines.join('\n') + (sections.length > 1 ? `\n---\n${sections.slice(1).join('\n---\n')}` : '');
}

function splitArguments(text: string): string[] {
  const result: string[] = [];
  let depth = 0, quote = '', escaped = false, start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (escaped) { escaped = false; continue; }
    if (quote && c === '\\') { escaped = true; continue; }
    if (quote && c === quote) { quote = ''; continue; }
    if (!quote && (c === '"' || c === "'")) { quote = c; continue; }
    if (quote) continue;
    if ('([{'.includes(c)) depth++;
    if (')]}'.includes(c)) depth--;
    if (depth < 0) throw new Error('Unbalanced brackets');
    if (c === ',' && depth === 0) { result.push(text.slice(start, i).trim()); start = i + 1; }
  }
  if (depth || quote) throw new Error('Unbalanced brackets or string');
  if (text.slice(start).trim()) result.push(text.slice(start).trim());
  else if (result.length) throw new Error('Missing argument');
  return result;
}

function commandFromLine(line: string, lineNumber: number): Command | undefined {
  const match = /^(?:([A-Za-z][A-Za-z0-9_]*)\s*=\s*)?Node\s*\(([\s\S]*)\)\s*$/.exec(line.trim());
  if (!match) return undefined;
  const members: string[] = [], options = new Map<string, string>();
  for (const arg of splitArguments(match[2])) {
    const option = /^([A-Za-z][A-Za-z0-9_]*)\s*=\s*([\s\S]+)$/.exec(arg);
    if (option) {
      if (!['pos', 'size', 'name'].includes(option[1])) throw new Error(`Unknown Node option "${option[1]}"`);
      if (options.has(option[1])) throw new Error(`Duplicate Node option "${option[1]}"`);
      options.set(option[1], option[2].trim());
    } else {
      if (options.size || !identifier.test(arg)) throw new Error(`Invalid Node member "${arg}"`);
      if (members.includes(arg)) throw new Error(`Duplicate Node member "${arg}"`);
      members.push(arg);
    }
  }
  if (!members.length) throw new Error('Node needs at least one variable');
  return { line: lineNumber, alias: match[1], members, options };
}

type PlotCommand = { alias?: string; y: string; series: PlotSeries[]; seriesOptions: Array<Map<string, string>>; options: Map<string, string> };

const EXTRA_KEYS = ['fit', 'errorY', 'errorX'] as const;

/** `fit="linear"`, `errorY=sd`, `errorY=0.5` and `errorY="5%"`, checked. */
function seriesExtras(options: Map<string, string>, defined: (symbol: string) => boolean): SeriesExtras {
  const extras: SeriesExtras = {};
  for (const key of EXTRA_KEYS) {
    const source = options.get(key);
    if (source === undefined) continue;
    if (key === 'fit') {
      const type = stringValue(source);
      if (!(FIT_TYPES as readonly string[]).includes(type)) throw new Error(`fit must be one of ${FIT_TYPES.join(', ')}`);
      extras.fit = type;
    } else if (identifier.test(source)) {
      if (!defined(source)) throw new Error(`"${source}" must be defined before Graph`);
      extras[key] = source;
    } else {
      let value: unknown;
      try { value = math.evaluate(source); } catch { value = undefined; }
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) extras[key] = String(value);
      else if (typeof value === 'string' && /^\d+(\.\d+)?%$/.test(value)) extras[key] = value;
      else throw new Error(`${key} must be a variable, a number or a percentage such as "5%"`);
    }
  }
  return extras;
}

const extraSource = (key: (typeof EXTRA_KEYS)[number], value: string) => (key === 'fit' || value.endsWith('%') ? JSON.stringify(value) : value);
const extraArguments = (extras: SeriesExtras) => EXTRA_KEYS.flatMap((key) => (extras[key] ? [`${key}=${extraSource(key, extras[key]!)}`] : []));

function plotCommandFromLine(line: string): PlotCommand | undefined {
  const match = /^(?:([A-Za-z][A-Za-z0-9_]*)\s*=\s*)?Graph\s*\(([\s\S]*)\)\s*$/.exec(line.trim());
  if (!match) return undefined;
  const args = splitArguments(match[2]), y = args.shift() ?? '';
  if (!identifier.test(y)) throw new Error('Graph needs a Y variable as its first argument');
  const series: PlotSeries[] = [], seriesOptions: Array<Map<string, string>> = [], options = new Map<string, string>();
  for (const arg of args) {
    const option = /^([A-Za-z][A-Za-z0-9_]*)\s*=\s*([\s\S]+)$/.exec(arg);
    if (option) {
      if (options.has(option[1])) throw new Error(`Duplicate Graph option "${option[1]}"`);
      options.set(option[1], option[2].trim());
      continue;
    }
    const seriesMatch = /^Series\s*\(([\s\S]*)\)$/.exec(arg);
    if (!seriesMatch || options.size) throw new Error(`Invalid Graph argument "${arg}"`);
    const parts: string[] = [], extras = new Map<string, string>();
    for (const part of splitArguments(seriesMatch[1])) {
      const named = /^(fit|errorY|errorX)\s*=\s*([\s\S]+)$/.exec(part.trim());
      if (named) extras.set(named[1], named[2].trim());
      else parts.push(part);
    }
    if (!identifier.test(parts[0] ?? '') || parts.length > 3) throw new Error('Series requires a variable, optional label, and optional color');
    seriesOptions.push(extras);
    const label = parts[1] === undefined ? '' : stringValue(parts[1]);
    const color = parts[2] === undefined ? '#49838a' : stringValue(parts[2]);
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error('Series color must be a hex color');
    series.push({ ySymbol: parts[0], label, color });
  }
  return { alias: match[1], y, series, seriesOptions, options };
}

/** Replaces one graph statement without changing unrelated commands or unchanged expressions. */
export function writePlotCommand(text: string, plot: PlotGraph, previous?: PlotGraph): string {
  const sections = text.split(separator), lines = sections[0].split(/\r?\n/);
  const index = previous ? previous.line - 1 : -1;
  const [code, comment] = index >= 0 ? splitComment(lines[index] ?? '') : ['', ''];
  const old = code ? plotCommandFromLine(code) : undefined;
  if (previous && !old) throw new Error('Cannot locate Graph statement');
  const options = new Map(old?.options ?? []);
  const set = (key: string, value: unknown, before: unknown, defaultValue?: unknown) => {
    if (previous && Object.is(value, before)) return;
    if (value === undefined || Object.is(value, defaultValue)) options.delete(key);
    else options.set(key, JSON.stringify(value));
  };
  if (!previous || plot.xSymbol !== previous.xSymbol) {
    if (plot.xSymbol) options.set('x', plot.xSymbol); else options.delete('x');
  }
  if (!previous || plot.position.x !== previous.position.x || plot.position.y !== previous.position.y) options.set('pos', `(${plot.position.x}, ${plot.position.y})`);
  if (!previous || plot.size.width !== previous.size.width || plot.size.height !== previous.size.height) options.set('size', `(${plot.size.width}, ${plot.size.height})`);
  for (const key of EXTRA_KEYS) {
    if (previous && plot[key] === previous[key]) continue;
    if (plot[key]) options.set(key, extraSource(key, plot[key]!)); else options.delete(key);
  }
  const sameSheet = previous && previous.sheet?.col === plot.sheet?.col && previous.sheet?.row === plot.sheet?.row && previous.sheet?.cols === plot.sheet?.cols && previous.sheet?.rows === plot.sheet?.rows;
  if (!sameSheet) {
    if (plot.sheet) { options.set('cell', `(${plot.sheet.col}, ${plot.sheet.row})`); options.set('span', `(${plot.sheet.cols}, ${plot.sheet.rows})`); }
    else { options.delete('cell'); options.delete('span'); }
  }
  let nameProperty = -1;
  if (previous?.alias && plot.title !== previous.title) {
    for (let i = previous.line; i < lines.length; i++) {
      if (new RegExp(`^\\s*${previous.alias}\\.name\\s*=`).test(splitComment(lines[i])[0])) nameProperty = i;
    }
  }
  if (nameProperty >= 0) {
    const [propertyCode, suffix] = splitComment(lines[nameProperty]);
    const prefix = /^(\s*[A-Za-z][A-Za-z0-9_]*\.name\s*=\s*)/.exec(propertyCode)?.[1] ?? '';
    lines[nameProperty] = `${prefix}${JSON.stringify(plot.title)}${suffix ? ` ${suffix}` : ''}`;
  } else set('name', plot.title, previous?.title, plot.alias ?? 'Graph');
  for (const [key, value] of Object.entries(plot.settings)) {
    set(key, value, previous?.settings[key as keyof PlotSettings], DEFAULT_PLOT_SETTINGS[key as keyof typeof DEFAULT_PLOT_SETTINGS]);
  }
  // Optional settings deleted from a patch must not remain in the source.
  if (previous) for (const key of Object.keys(previous.settings)) {
    if (!(key in plot.settings)) options.delete(key);
  }
  const args = [plot.ySymbol, ...plot.series.map((s) => `Series(${[s.ySymbol, JSON.stringify(s.label), JSON.stringify(s.color), ...extraArguments(s)].join(', ')})`),
    ...[...options].map(([key, value]) => `${key}=${value}`)];
  const statement = `${plot.alias ? `${plot.alias} = ` : ''}Graph(${args.join(', ')})`;
  if (index >= 0) {
    lines[index] = `${code.match(/^\s*/)?.[0] ?? ''}${statement}${comment ? ` ${comment}` : ''}`;
    // A graph now using a variable defined further down moves to the end, below that definition.
    const used = new Set([plot.ySymbol, plot.xSymbol, plot.errorY, plot.errorX, ...plot.series.flatMap((s) => [s.ySymbol, s.errorY, s.errorX])]);
    if (lines.slice(index + 1).some((line) => used.has(DEFINITION_LINE.exec(splitComment(line)[0])?.[1] ?? ''))) {
      const own = plot.alias ? new RegExp(`^\\s*${plot.alias}\\.[A-Za-z]+\\s*=`) : undefined;
      const moved = lines.filter((line, i) => i === index || own?.test(splitComment(line)[0]));
      const rest = lines.filter((line) => !moved.includes(line));
      while (rest.length && !rest[rest.length - 1].trim()) rest.pop();
      lines.splice(0, lines.length, ...rest, ...moved);
    }
  } else {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    lines.push(statement);
  }
  return lines.join('\n') + (sections.length > 1 ? `\n---\n${sections.slice(1).join('\n---\n')}` : '');
}

function stringValue(expression: string): string {
  let value: unknown;
  try { value = math.evaluate(expression); } catch { throw new Error('name must be a quoted string'); }
  if (typeof value !== 'string' || !/^["']/.test(expression.trim())) throw new Error('name must be a quoted string');
  return value;
}

function pair(
  expression: string, scope: Map<string, unknown>, label: string,
  definitions: Map<string, Definition>, failures: Map<string, string>,
): [number, number] {
  const match = /^\(([\s\S]*)\)$/.exec(expression.trim());
  if (!match) throw new Error(`${label} must be a pair like (2, 5)`);
  const parts = splitArguments(match[1]);
  if (parts.length !== 2) throw new Error(`${label} must have two coordinates`);
  const values = parts.map((part) => {
    const node = math.parse(part);
    node.traverse((child) => {
      if (child.type !== 'SymbolNode') return;
      const symbol = child.toString();
      const failure = failures.get(symbol);
      if (failure) throw new Error(`${label} dependency "${symbol}" failed: ${failure}`);
      if (!definitions.has(symbol) && !(symbol in math)) throw new Error(`"${symbol}" must be defined before ${label}`);
    });
    let value: unknown;
    try { value = math.evaluate(part, scope); }
    catch (error) { throw new Error(`${label} expression "${part}" failed: ${error instanceof Error ? error.message : String(error)}`); }
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label} coordinates must be finite numbers`);
    return value;
  });
  if (label === 'size' && values.some((value) => value <= 0)) throw new Error('size must be positive');
  return [values[0], values[1]];
}

export function isCalculatorText(text: string): boolean {
  const first = text.split(/\r?\n/).map((line) => line.trim()).find((line) => line && !line.startsWith('#'));
  return first === undefined || !/^(?:nodes|wires|groups)\s*:/.test(first);
}

type LineResult =
  | { kind: 'command'; command: Command; group: NodeGroup }
  | { kind: 'plot'; plot: PlotGraph }
  | { kind: 'property'; text: string }
  | { kind: 'definition'; node: GraphNode }
  | { kind: 'empty' };

// Shared, incremental interpreter: each source line is parsed exactly once.
function createCalculatorReader(metadata: Workspace) {
  const definitions = new Map<string, Definition>();
  const scope = new Map<string, unknown>(Object.entries(SPREADSHEET_SCOPE));
  const failures = new Map<string, string>();
  const aliases = new Map<string, NodeGroup>();
  const plotAliases = new Map<string, PlotGraph>();
  const plots: PlotGraph[] = [];
  const nodes: GraphNode[] = metadata.nodes.filter((node) => node.source !== 'calculator');
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const viewsByCanonical = new Map<string, GraphNode[]>();
  const existing = new Map(metadata.nodes.filter((node) => node.source === 'calculator').map((node) => [node.id, node]));
  const wires: Wire[] = [];
  const dependencyWires = new Map<string, Wire>();
  const groups: NodeGroup[] = [];
  const claimed = new Set<string>();
  let angleMode: AngleMode = 'radians';
  const cellFormats: Record<string, CellFormat> = {};
  const columnWidths: Record<string, number> = {};

  function process(raw: string, lineNumber: number): LineResult {
    const line = splitComment(raw)[0].trim();
    if (!line) return { kind: 'empty' };
    try {
      const plotCommand = plotCommandFromLine(line);
      if (plotCommand) {
        const { alias, y, series, seriesOptions, options } = plotCommand;
        if (alias && (definitions.has(alias) || aliases.has(alias) || plotAliases.has(alias))) throw new Error(`"${alias}" is defined more than once`);
        const x = options.get('x') ?? '';
        for (const symbol of [y, ...series.map((item) => item.ySymbol), ...(x ? [x] : [])]) {
          if (!identifier.test(symbol) || !definitions.has(symbol)) throw new Error(`"${symbol}" must be defined before Graph`);
        }
        const pos = options.has('pos') ? pair(options.get('pos')!, scope, 'pos', definitions, failures) : [Number.NaN, Number.NaN];
        const size = options.has('size') ? pair(options.get('size')!, scope, 'size', definitions, failures) : [600, 400];
        let sheet: PlotGraph['sheet'];
        if (options.has('cell') || options.has('span')) {
          const cell = options.has('cell') ? pair(options.get('cell')!, scope, 'cell', definitions, failures) : [0, 0];
          const span = options.has('span') ? pair(options.get('span')!, scope, 'span', definitions, failures) : [7, 18];
          if (![...cell, ...span].every(Number.isInteger) || cell.some((value) => value < 0) || span.some((value) => value < 1)) throw new Error('cell must be whole non-negative numbers and span at least 1 by 1');
          sheet = { col: cell[0], row: cell[1], cols: span[0], rows: span[1] };
        }
        const settings: PlotSettings = { ...DEFAULT_PLOT_SETTINGS };
        for (const [key, expression] of options) {
          if (['x', 'pos', 'size', 'name', 'cell', 'span', ...EXTRA_KEYS].includes(key)) continue;
          let value: unknown;
          const parsed = math.parse(expression);
          parsed.traverse((child) => {
            if (child.type !== 'SymbolNode') return;
            const symbol = child.toString();
            if (symbol === 'true' || symbol === 'false') return;
            if (failures.has(symbol)) throw new Error(`${key} dependency "${symbol}" failed: ${failures.get(symbol)}`);
            if (!definitions.has(symbol) && !(symbol in math)) throw new Error(`"${symbol}" must be defined before ${key}`);
          });
          try { value = math.evaluate(expression, scope); } catch (error) { throw new Error(`${key}: ${error instanceof Error ? error.message : String(error)}`); }
          validatePlotSetting(key, value);
          Object.assign(settings, { [key]: value });
        }
        const plot: PlotGraph = { id: alias ? `plot-${alias}` : `plot-line-${lineNumber}`, line: lineNumber, ...(alias ? { alias } : {}),
          title: options.has('name') ? stringValue(options.get('name')!) : alias ?? 'Graph', xSymbol: x, ySymbol: y,
          series: series.map((item, i) => ({ ...item, ...seriesExtras(seriesOptions[i], (symbol) => definitions.has(symbol)) })),
          ...seriesExtras(options, (symbol) => definitions.has(symbol)),
          position: { x: pos[0], y: pos[1] }, size: { width: size[0], height: size[1] }, ...(sheet ? { sheet } : {}), settings };
        plots.push(plot);
        if (alias) plotAliases.set(alias, plot);
        return { kind: 'plot', plot };
      }
      const command = commandFromLine(line, lineNumber);
      if (command) {
        if (command.alias && (definitions.has(command.alias) || aliases.has(command.alias) || plotAliases.has(command.alias))) throw new Error(`"${command.alias}" is defined more than once`);
        for (const member of command.members) if (!definitions.has(member)) throw new Error(`"${member}" must be defined before Node`);
        const pos = command.options.has('pos') ? pair(command.options.get('pos')!, scope, 'pos', definitions, failures) : undefined;
        const size = command.options.has('size') ? pair(command.options.get('size')!, scope, 'size', definitions, failures) : undefined;
        const group: NodeGroup = {
          id: command.alias ? `calc-group-${command.alias}` : `calc-group-line-${lineNumber}`,
          nodeIds: [], calculatorLine: lineNumber,
          ...(command.alias ? { calculatorAlias: command.alias } : {}),
          ...(command.options.has('name') ? { name: stringValue(command.options.get('name')!) } : {}),
        };
        let x = pos?.[0] ?? Number.NaN;
        const y = pos?.[1] ?? Number.NaN;
        const width = size ? size[0] / command.members.length : 200;
        const visualMembers = new Map<string, GraphNode>();
        for (const member of command.members) {
          const canonical = nodesById.get(`calc-${member}`)!;
          let visual = canonical;
          if (claimed.has(member)) {
            const id = `calc-view-${command.alias ?? `line-${lineNumber}`}-${member}`;
            visual = {
              id, canonicalId: canonical.id, source: 'calculator-view', title: canonical.title, ...(canonical.format ? { format: canonical.format } : {}),
              ...(canonical.parameters ? { parameters: [...canonical.parameters] } : {}),
              position: { x, y }, size: { width, height: size?.[1] ?? Number.NaN },
              inputs: canonical.inputs.map((cell) => ({ ...cell })),
              outputs: canonical.outputs.map((cell) => ({ ...cell })),
            };
            nodes.push(visual);
            nodesById.set(id, visual);
            const views = viewsByCanonical.get(canonical.id) ?? [];
            views.push(visual);
            viewsByCanonical.set(canonical.id, views);
          }
          visualMembers.set(member, visual);
          claimed.add(member);
          if (command.members.length > 1) visual.groupId = group.id;
          else visual.calculatorCommand = {
            line: lineNumber, ...(command.alias ? { alias: command.alias } : {}),
            ...(group.name !== undefined ? { name: group.name } : {}),
          };
          visual.position = { x, y };
          visual.size = { width, height: size?.[1] ?? Number.NaN };
          group.nodeIds.push(visual.id);
          x += width;
        }
        // Wire each real dependency to the local projection when available.
        // Dependency edges always follow definition order, even if the visual
        // members are listed in the opposite order.
        for (const [member, visual] of visualMembers) {
          for (const input of visual.inputs) {
            if (input.id === 'arg-self') continue;
            const source = visualMembers.get(input.name) ?? nodesById.get(`calc-${input.name}`);
            if (!source) throw new Error(`Unknown dependency "${input.name}" of "${member}"`);
            if (visual.source === 'calculator') {
              const wire = dependencyWires.get(`${visual.id}\0${input.id}`);
              if (wire) wire.from.nodeId = source.id;
            } else {
              const wire: Wire = {
                id: `calc-view-wire-${visual.id}-${input.name}`,
                from: { nodeId: source.id, cellId: 'result' }, to: { nodeId: visual.id, cellId: input.id },
              };
              wires.push(wire);
              dependencyWires.set(`${visual.id}\0${input.id}`, wire);
            }
          }
        }
        if (command.members.length > 1) groups.push(group);
        if (command.alias) aliases.set(command.alias, group);
        return { kind: 'command', command, group };
      }
      const decorate = /^(Format|ColumnWidth)\s*\(([\s\S]*)\)$/.exec(line);
      if (decorate) {
        const args = splitCommandArguments(decorate[2]);
        if (decorate[1] === 'Format') {
          const ranges = parseRanges(stringValue(args[0] ?? ''));
          const options: Record<string, unknown> = {};
          for (const arg of args.slice(1)) {
            const eq = /^([A-Za-z]+)\s*=\s*([\s\S]+)$/.exec(arg);
            if (!eq || !(CELL_FORMAT_KEYS as readonly string[]).includes(eq[1])) throw new Error(`Unknown Format option "${arg}"`);
            try { options[eq[1]] = math.evaluate(eq[2]); } catch { throw new Error(`${eq[1]} must be a literal value`); }
          }
          applyRangesFormat(cellFormats, ranges, cellFormatFromOptions(options));
          return { kind: 'property', text: 'cell format' };
        }
        const column = Number(args[0]), width = Number(args[1]);
        if (!Number.isInteger(column) || column < 1 || column > 200 || !Number.isFinite(width) || width < 30 || width > 800) throw new Error('ColumnWidth(column, pixels) needs a column from 1 and a width from 30 to 800');
        columnWidths[String(column - 1)] = width;
        return { kind: 'property', text: `${width}px` };
      }
      const numberLine = parseNumberFormatLine(line);
      if (numberLine) return { kind: 'property', text: [numberLine.NumberFormat ?? 'general', numberLine.Decimals === undefined ? '' : `${numberLine.Decimals} decimals`].filter(Boolean).join(', ') };
      const angleLine = parseAngleModeLine(line);
      if (angleLine) {
        angleMode = angleLine;
        for (const name of Object.keys(DEGREE_FUNCTIONS)) { if (angleMode === 'degrees') scope.set(name, DEGREE_FUNCTIONS[name]); else if (SPREADSHEET_SCOPE[name]) scope.set(name, SPREADSHEET_SCOPE[name]); else scope.delete(name); }
        return { kind: 'property', text: angleMode };
      }
      const formatLine = new RegExp(`^([A-Za-z][A-Za-z0-9_]*)\\.(${FORMAT_KEYS.join('|')})\\s*=\\s*([\\s\\S]+)$`).exec(line);
      if (formatLine) {
        const variable = nodesById.get(`calc-${formatLine[1]}`);
        if (!variable) throw new Error(`"${formatLine[1]}" must be defined before ${formatLine[2]}`);
        const value = parseFormatValue(formatLine[2], formatLine[3]);
        variable.format = { ...variable.format, [formatLine[2]]: value } as VariableFormat;
        for (const view of viewsByCanonical.get(variable.id) ?? []) view.format = variable.format;
        return { kind: 'property', text: String(value) };
      }
      const property = /^([A-Za-z][A-Za-z0-9_]*)\.name(?:\s*=\s*([\s\S]+))?$/.exec(line);
      if (property) {
        const target = aliases.get(property[1]);
        const plot = plotAliases.get(property[1]);
        const variable = nodesById.get(`calc-${property[1]}`);
        if (!target && !variable && !plot) throw new Error(`"${property[1]}" must be defined before its name`);
        if (property[2] !== undefined) {
          const name = stringValue(property[2]);
          if (target) {
            target.name = name;
            const singleton = target.nodeIds.length === 1 ? nodesById.get(target.nodeIds[0]) : undefined;
            if (singleton?.calculatorCommand) singleton.calculatorCommand.name = name;
          }
          else if (plot) plot.title = name;
          else {
            variable!.title = name;
            for (const view of viewsByCanonical.get(variable!.id) ?? []) view.title = name;
          }
        }
        return { kind: 'property', text: target ? (target.name ?? target.calculatorAlias ?? '') : plot?.title ?? variable!.title };
      }
      const match = /^([A-Za-z][A-Za-z0-9_]*)(?:\s*\(([^()]*)\))?\s*=\s*(.+)$/.exec(line);
      const name = match?.[1] ?? `ans${lineNumber}`;
      const expression = match?.[3] ?? line;
      const isFunction = match?.[2] !== undefined;
      const parameters = isFunction && match![2].trim() ? match![2].split(',').map((item) => item.trim()) : [];
      if (parameters.some((p) => !identifier.test(p)) || new Set(parameters).size !== parameters.length) throw new Error('invalid function parameters');
      if (definitions.has(name) || aliases.has(name) || plotAliases.has(name)) throw new Error(`"${name}" is defined more than once`);
      const parsed = math.parse(expression);
      const dependencies = new Set<string>();
      let missing: string | undefined;
      const units = unitSymbols(parsed, expression, definitions.keys(), parameters);
      parsed.traverse((node) => {
        if (node.type !== 'SymbolNode' || units.has(node)) return;
        const symbol = node.toString();
        if (parameters.includes(symbol)) return;
        if (definitions.has(symbol)) { dependencies.add(symbol); return; }
        if (symbol in math) return;
        missing ??= symbol;
      });
      const id = `calc-${name}`;
      if (nodesById.has(id)) throw new Error(`Node ID "${id}" is already in use`);
      definitions.set(name, { expression, parameters, line: lineNumber });
      try {
        if (missing) throw new Error(`"${missing}" is not defined`);
        const failed = [...dependencies].find((dependency) => failures.has(dependency));
        if (failed) throw new Error(`dependency "${failed}" failed: ${failures.get(failed)}`);
        const gaps = mayHaveGaps(expression);
        if (units.size || gaps) {
          if (units.size) for (const [key, value] of Object.entries(UNIT_SCOPE)) scope.set(key, value);
          const body = gaps ? withBlanks(withUnits(parsed, units)) : withUnits(parsed, units);
          (isFunction ? new math.FunctionAssignmentNode(name, parameters, body) : new math.AssignmentNode(new math.SymbolNode(name), body as never)).compile().evaluate(scope);
        } else math.evaluate(isFunction ? `${name}(${parameters.join(',')}) = ${expression}` : `${name} = ${expression}`, scope);
      } catch (error) {
        scope.delete(name);
        failures.set(name, error instanceof Error ? error.message : String(error));
      }
      const previous = existing.get(id);
      const inputs = [...dependencies].map((symbol) => {
        const old = previous?.inputs.find((cell) => cell.id === `arg-${symbol}`);
        return { ...old, id: `arg-${symbol}`, name: symbol };
      });
      if (!isFunction && !dependencies.size) inputs.push({ id: 'arg-self', name: 'input' });
      const formula = isFunction ? `${name}(${parameters.join(', ')}) = ${expression}` : expression;
      const node: GraphNode = {
        id, title: previous?.title ?? name, source: 'calculator', calculatorLine: lineNumber,
        ...(angleMode === 'degrees' ? { angleMode: 'degrees' as const } : {}),
        ...(isFunction ? { parameters } : {}),
        position: previous?.position ?? { x: Number.NaN, y: Number.NaN },
        size: previous?.size ?? { width: Number.NaN, height: Number.NaN },
        inputs, outputs: [{ ...previous?.outputs.find((cell) => cell.id === 'result'), id: 'result', name, formula }],
      };
      nodes.push(node);
      nodesById.set(id, node);
      for (const symbol of dependencies) {
        const wire: Wire = {
          id: `calc-wire-${symbol}-to-${name}`, from: { nodeId: `calc-${symbol}`, cellId: 'result' },
          to: { nodeId: id, cellId: `arg-${symbol}` },
        };
        wires.push(wire);
        dependencyWires.set(`${id}\0arg-${symbol}`, wire);
      }
      return { kind: 'definition', node };
    } catch (error) {
      throw new Error(`Line ${lineNumber}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  function workspace(): Workspace {
    // Old metadata remains importable, including its non-calculator graph.
    for (const wire of metadata.wires) {
      if (wire.id.startsWith('calc-wire-') || !nodesById.has(wire.from.nodeId) || !nodesById.has(wire.to.nodeId)) continue;
      if (nodesById.get(wire.to.nodeId)?.source === 'calculator') continue;
      wires.push(wire);
    }
    for (const group of metadata.groups) {
      const members = group.nodeIds.filter((id) => nodesById.has(id) && !nodesById.get(id)?.groupId);
      if (members.length > 1) {
        groups.push({ ...group, nodeIds: members });
        for (const id of members) nodesById.get(id)!.groupId = group.id;
      }
    }
    return { nodes, wires, groups, plots, ...(Object.keys(cellFormats).length ? { cellFormats } : {}), ...(Object.keys(columnWidths).length ? { columnWidths } : {}) };
  }
  return { process, workspace };
}

/** Index of a project setting among the settings calls that precede the first definition, or -1. */
function settingLine(lines: string[], matches: (code: string) => boolean): number {
  for (let index = 0; index < lines.length; index++) {
    const code = splitComment(lines[index])[0].trim();
    if (!code) continue;
    if (matches(code)) return index;
    if (!/^(AngleMode|NumberFormat)\s*\(/i.test(code)) break;
  }
  return -1;
}

const withScript = (text: string, lines: string[]) => {
  const sections = text.split(separator);
  return lines.join('\n') + (sections.length > 1 ? `\n---\n${sections.slice(1).join('\n---\n')}` : '');
};

/** The project's angle unit: the `AngleMode(...)` call that precedes the first definition (radians when absent). */
export function readAngleMode(text: string): AngleMode {
  const lines = text.split(separator)[0].split(/\r?\n/);
  const index = settingLine(lines, (code) => !!parseAngleModeLine(code));
  return index < 0 ? 'radians' : parseAngleModeLine(splitComment(lines[index])[0].trim())!;
}

/** The project's number format: the `NumberFormat(...)` call that precedes the first definition. */
export function readNumberFormat(text: string): NumberDisplay {
  const lines = text.split(separator)[0].split(/\r?\n/);
  const index = settingLine(lines, (code) => CALL_NUMBER_FORMAT.test(code));
  try { return index < 0 ? {} : parseNumberFormatLine(splitComment(lines[index])[0].trim()) ?? {}; } catch { return {}; }
}

/** Sets the top-of-file `NumberFormat(...)` line; the plain general format removes it. */
export function writeNumberFormat(text: string, display: NumberDisplay): string {
  const lines = text.split(separator)[0].split(/\r?\n/);
  const index = settingLine(lines, (code) => CALL_NUMBER_FORMAT.test(code));
  const plain = !display.NumberFormat && display.Decimals === undefined;
  if (plain) {
    if (index < 0) return text;
    lines.splice(index, 1);
  } else {
    const statement = `NumberFormat("${display.NumberFormat ?? 'general'}"${display.Decimals === undefined ? '' : `, ${display.Decimals}`})`;
    const angle = settingLine(lines, (code) => !!parseAngleModeLine(code));
    if (index >= 0) lines[index] = statement; else lines.splice(angle + 1, 0, statement);
  }
  return withScript(text, lines);
}

/** Sets the top-of-file `AngleMode(...)` line, adding it when needed. Switching back to radians edits it in place. */
export function writeAngleMode(text: string, mode: AngleMode): string {
  const sections = text.split(separator);
  const lines = sections[0].split(/\r?\n/);
  const first = settingLine(lines, (code) => !!parseAngleModeLine(code));
  const statement = `AngleMode("${mode}")`;
  if (first >= 0) lines[first] = statement;
  else if (mode === 'radians') return text;
  else lines.unshift(statement);
  return lines.join('\n') + (sections.length > 1 ? `\n---\n${sections.slice(1).join('\n---\n')}` : '');
}

const CALL_NUMBER_FORMAT = /^NumberFormat\s*\(/;
const DECORATION_LINE = /^\s*(?:Format|ColumnWidth)\s*\(/;

/** Replaces every Format(...) and ColumnWidth(...) line with the canonical lines for the given decoration. */
export function writeCellDecoration(text: string, formats: Record<string, CellFormat>, widths: Record<string, number>): string {
  const sections = text.split(separator);
  const lines = sections[0].split(/\r?\n/).filter((line) => !DECORATION_LINE.test(splitComment(line)[0]));
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  lines.push(...cellFormatLines(formats, widths));
  return lines.join('\n') + '\n' + (sections.length > 1 ? `---\n${sections.slice(1).join('\n---\n')}` : '');
}

export function calculatorToWorkspace(text: string): Workspace {
  const sections = text.split(separator);
  if (sections.length > 2) throw new Error('Only one workspace metadata section is allowed');
  const metadata: Workspace = sections.length === 2 ? textToWorkspace(sections[1]) : { nodes: [], wires: [], groups: [] };
  const reader = createCalculatorReader(metadata);
  sections[0].split(/\r?\n/).forEach((line, index) => reader.process(line, index + 1));
  return reader.workspace();
}

export function replaceCalculatorFormula(text: string, variableName: string, formula: string): string {
  const sections = text.split(separator);
  const lines = sections[0].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const [code, comment] = splitComment(lines[i]);
    const match = /^(\s*)([A-Za-z][A-Za-z0-9_]*)(\s*\([^()]*\))?(\s*=\s*)([\s\S]*?)(\s*)$/.exec(code);
    if (!match || match[2] !== variableName || /^(?:Node|Graph)\s*\(/.test(match[5])) continue;
    const full = /^([A-Za-z][A-Za-z0-9_]*)\s*\([^()]*\)\s*=\s*([\s\S]*)$/.exec(formula.trim());
    const replacement = full && full[1] === variableName ? `${match[1]}${formula.trim()}` : `${match[1]}${match[2]}${match[3] ?? ''}${match[4]}${formula}`;
    lines[i] = replacement + match[6] + comment;
    return lines.join('\n') + (sections.length > 1 ? `\n---\n${sections.slice(1).join('\n---\n')}` : '');
  }
  throw new Error(`Calculator definition "${variableName}" not found`);
}

function geometry(nodes: GraphNode[]): { x: number; y: number; width: number; height: number } {
  return {
    x: Math.min(...nodes.map((node) => node.position.x)),
    y: Math.min(...nodes.map((node) => node.position.y)),
    width: nodes.reduce((sum, node) => sum + node.size.width, 0),
    height: Math.max(...nodes.map((node) => node.size.height)),
  };
}
function sameNumbers(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((value, i) => Object.is(value, b[i]) || Math.abs(value - b[i]) < 1e-8);
}
function commandText(members: string[], alias: string | undefined, options: Map<string, string>): string {
  const args = [...members, ...[...options].map(([key, value]) => `${key}=${value}`)];
  return `${alias ? `${alias} = ` : ''}Node(${args.join(', ')})`;
}
function allGroups(workspace: Workspace): NodeGroup[] {
  return [
    ...workspace.groups,
    ...workspace.nodes.filter((node) => node.calculatorCommand && !node.groupId).map((node) => ({
      id: `calc-single-${node.id}`, nodeIds: [node.id],
      calculatorLine: node.calculatorCommand!.line,
      calculatorAlias: node.calculatorCommand!.alias,
      name: node.calculatorCommand!.name,
    })),
  ];
}

/** Reconcile graph edits with the source, preserving all unrelated script lines. */
export function workspaceToCalculator(workspace: Workspace, originalText?: string, previousWorkspace?: Workspace): string {
  if (workspace.nodes.some((node) => node.source !== 'calculator' && node.source !== 'calculator-view')) {
    throw new Error('Cannot serialize non-calculator nodes as calculator text');
  }
  if (workspace.wires.some((wire) => !wire.id.startsWith('calc-wire-') && !wire.id.startsWith('calc-view-wire-'))) {
    throw new Error('Cannot serialize external wires as calculator text');
  }
  const original = originalText?.split(separator)[0];
  const migrating = originalText !== undefined && separator.test(originalText);
  let text = original ?? workspace.nodes.filter((node) => node.source === 'calculator').map((node) => {
    const output = node.outputs.find((cell) => cell.id === 'result');
    if (!output?.formula) throw new Error(`Calculator node "${node.id}" has no expression`);
    return node.parameters ? output.formula : `${output.name} = ${output.formula}`;
  }).join('\n');
  let baseline = previousWorkspace;
  if (!baseline && original !== undefined) {
    baseline = inferDagLayout(calculatorToWorkspace(original));
  }
  if (original !== undefined) {
    for (const node of workspace.nodes.filter((item) => item.source === 'calculator')) {
      const output = node.outputs.find((cell) => cell.id === 'result');
      if (!output?.formula) throw new Error(`Calculator node "${node.id}" has no expression`);
      const old = baseline?.nodes.find((item) => item.id === node.id)?.outputs.find((cell) => cell.id === 'result');
      if (old && old.formula !== output.formula) {
        const lineIndex = (node.calculatorLine ?? 0) - 1;
        const sourceLines = text.split(/\r?\n/);
        const code = lineIndex >= 0 ? splitComment(sourceLines[lineIndex] ?? '')[0].trim() : '';
        if (code && !/^[A-Za-z][A-Za-z0-9_]*(?:\s*\([^()]*\))?\s*=/.test(code)) {
          const [oldCode, comment] = splitComment(sourceLines[lineIndex]);
          sourceLines[lineIndex] = `${oldCode.match(/^\s*/)?.[0] ?? ''}${output.formula}${oldCode.match(/\s*$/)?.[0] ?? ''}${comment}`;
          text = sourceLines.join('\n');
        } else text = replaceCalculatorFormula(text, output.name, output.formula);
      } else if (!old) {
        text += `${text && !text.endsWith('\n') ? '\n' : ''}${node.parameters ? output.formula : `${output.name} = ${output.formula}`}`;
      }
    }
  }
  const lines = text.split(/\r?\n/);
  if (original !== undefined && baseline) {
    for (const old of baseline.nodes.filter((node) => node.source === 'calculator')) {
      if (workspace.nodes.some((node) => node.id === old.id)) continue;
      const index = (old.calculatorLine ?? 0) - 1;
      if (index < 0 || index >= lines.length) throw new Error(`Cannot locate definition for "${old.id}"`);
      lines[index] = splitComment(lines[index])[1];
      const symbol = old.outputs.find((cell) => cell.id === 'result')?.name;
      if (symbol) {
        const property = new RegExp(`^\\s*${symbol}\\.(?:name|${FORMAT_KEYS.join('|')})\\s*=`);
        for (let i = 0; i < lines.length; i++) if (property.test(splitComment(lines[i])[0])) lines[i] = splitComment(lines[i])[1];
      }
    }
  }
  const used = new Set<string>();
  const append: string[] = [];
  const groups = allGroups(workspace).map((group) => ({
    group, members: group.nodeIds.map((id) => workspace.nodes.find((node) => node.id === id)).filter((node): node is GraphNode => !!node),
  }));
  // When an aliased group is split, retain its identity on a surviving
  // ungrouped member so existing A.name references do not become dangling.
  if (baseline) for (const oldGroup of allGroups(baseline)) {
    if (!oldGroup.calculatorAlias || groups.some(({ group }) => group.id === oldGroup.id)) continue;
    const candidates = oldGroup.nodeIds.map((id) => workspace.nodes.find((node) => node.id === id))
      .filter((node): node is GraphNode => !!node && !node.groupId && !node.calculatorCommand);
    if (!candidates.length) continue;
    const oldMembers = oldGroup.nodeIds.map((id) => baseline!.nodes.find((node) => node.id === id))
      .filter((node): node is GraphNode => !!node);
    const origin = geometry(oldMembers);
    candidates.sort((a, b) => Math.hypot(a.position.x - origin.x, a.position.y - origin.y)
      - Math.hypot(b.position.x - origin.x, b.position.y - origin.y));
    groups.push({ group: { ...oldGroup, nodeIds: [candidates[0].id] }, members: [candidates[0]] });
  }
  for (const { group, members } of groups) {
    if (!members.length) throw new Error(`Group "${group.id}" has no members`);
    const names = members.map((node) => {
      used.add(node.id);
      const canonical = workspace.nodes.find((item) => item.id === (node.canonicalId ?? node.id));
      const name = canonical?.outputs.find((cell) => cell.id === 'result')?.name;
      if (!name) throw new Error(`Group member "${node.id}" has no calculator variable`);
      return name;
    });
    const oldGroup = baseline && allGroups(baseline).find((item) => item.id === group.id);
    const oldNodes = oldGroup?.nodeIds.map((id) => baseline!.nodes.find((node) => node.id === id)).filter((node): node is GraphNode => !!node) ?? [];
    const oldLine = group.calculatorLine ?? oldGroup?.calculatorLine;
    const lineIndex = oldLine === undefined ? -1 : oldLine - 1;
    const [oldCode, comment] = lineIndex >= 0 && lineIndex < lines.length ? splitComment(lines[lineIndex]) : ['', ''];
    const oldCommand = oldCode.trim() ? commandFromLine(oldCode.trim(), oldLine!) : undefined;
    const changedMembers = !oldGroup || oldGroup.nodeIds.join('\0') !== group.nodeIds.join('\0');
    const g = geometry(members), before = oldNodes.length ? geometry(oldNodes) : undefined;
    const posChanged = migrating && !oldCommand || !before || !sameNumbers([g.x, g.y], [before.x, before.y]);
    const sizeChanged = migrating && !oldCommand || !before || !sameNumbers([g.width, g.height], [before.width, before.height]);
    const options = new Map(oldCommand?.options ?? []);
    if ((posChanged || !oldCommand) && Number.isFinite(g.x) && Number.isFinite(g.y)) options.set('pos', `(${g.x}, ${g.y})`);
    if ((sizeChanged || !oldCommand) && Number.isFinite(g.width) && Number.isFinite(g.height)) options.set('size', `(${g.width}, ${g.height})`);
    if (group.name !== oldGroup?.name) {
      const alias = group.calculatorAlias ?? oldCommand?.alias;
      let propertyIndex = -1;
      if (alias) for (let i = lines.length - 1; i >= 0; i--) {
        if (new RegExp(`^\\s*${alias}\\.name\\s*=`).test(splitComment(lines[i])[0])) { propertyIndex = i; break; }
      }
      if (propertyIndex >= 0 && group.name !== undefined) {
        const [code, suffix] = splitComment(lines[propertyIndex]);
        const prefix = /^(\s*[A-Za-z][A-Za-z0-9_]*\.name\s*=\s*)/.exec(code)?.[1] ?? '';
        lines[propertyIndex] = `${prefix}${JSON.stringify(group.name)}${code.match(/\s*$/)?.[0] ?? ''}${suffix}`;
      } else if (group.name === undefined) options.delete('name');
      else options.set('name', JSON.stringify(group.name));
    }
    if (oldCommand && !changedMembers && !posChanged && !sizeChanged && group.name === oldGroup?.name) continue;
    const statement = commandText(names, group.calculatorAlias ?? oldCommand?.alias, options);
    if (oldCommand) lines[lineIndex] = `${oldCode.match(/^\s*/)?.[0] ?? ''}${statement}${comment ? ` ${comment}` : ''}`;
    else append.push(statement);
  }
  // Remove obsolete commands rather than leaving stale projections after ungrouping.
  if (baseline) for (const group of allGroups(baseline)) {
    if (group.calculatorLine && !groups.some((item) => item.group.id === group.id)) {
      const i = group.calculatorLine - 1;
      if (i < lines.length && commandFromLine(splitComment(lines[i])[0].trim(), i + 1)) {
        const comment = splitComment(lines[i])[1];
        lines[i] = comment;
      }
    }
  }
  for (const node of workspace.nodes.filter((item) => item.source === 'calculator' && !used.has(item.id))) {
    const old = baseline?.nodes.find((item) => item.id === node.id);
    if (migrating || !old || (!sameNumbers([node.position.x, node.position.y], [old.position.x, old.position.y])
      || !sameNumbers([node.size.width, node.size.height], [old.size.width, old.size.height]))) {
      const g = geometry([node]), options = new Map<string, string>();
      if (Number.isFinite(g.x) && Number.isFinite(g.y)) options.set('pos', `(${g.x}, ${g.y})`);
      if (Number.isFinite(g.width) && Number.isFinite(g.height)) options.set('size', `(${g.width}, ${g.height})`);
      if (options.size) append.push(commandText([node.outputs[0].name], undefined, options));
    }
  }
  if (append.length) {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    lines.push(...append);
  }
  const result = lines.join('\n');
  // Never emit a script with dangling references after a graph edit.
  calculatorToWorkspace(result);
  return result;
}

const PREVIEW_ITEMS = 12;

/**
 * Text for the output column. Large arrays are summarised (first values, the last value and the
 * size) so formatting never scales with the data: formatting every element of a 100,000 element
 * vector on each keystroke took seconds.
 */
export function previewValue(value: unknown, display: NumberDisplay = {}): string {
  const write = numberWriter(display);
  const data = math.isMatrix(value) ? value.valueOf() : value;
  if (!Array.isArray(data)) return write(value);
  const one = (item: unknown): string => Array.isArray(item) ? row(item) : write(item);
  const row = (items: unknown[]): string => items.length <= PREVIEW_ITEMS + 1
    ? `[${items.map(one).join(', ')}]`
    : `[${items.slice(0, PREVIEW_ITEMS).map(one).join(', ')}, …, ${one(items[items.length - 1])}]`;
  const matrix = Array.isArray(data[0]);
  const count = matrix ? data.length * (data[0] as unknown[]).length : data.length;
  if (count <= 64) return write(value);
  const size = matrix ? `${data.length}×${(data[0] as unknown[]).length}` : `${data.length} values`;
  return `${row(data)}  (${size})`;
}

export function calculatorLineOutputs(text: string, evaluatedWorkspace: Workspace): Array<{ line: number; text: string; error?: string }> {
  const script = text.split(separator)[0];
  const lines = script.split(/\r?\n/);
  const results: Array<{ line: number; text: string; error?: string }> = [];
  const reader = createCalculatorReader({ nodes: [], wires: [], groups: [] });
  const priorById = new Map(evaluatedWorkspace.nodes.filter((node) => node.source === 'calculator').map((node) => [node.id, node]));
  const priorByLine = new Map([...priorById.values()].map((node) => [node.calculatorLine, node]));
  const priorGroups = new Map(allGroups(evaluatedWorkspace).filter((group) => group.calculatorAlias)
    .map((group) => [group.calculatorAlias!, group]));
  // The NumberFormat(...) call in force, which changes how the lines after it are written.
  let numbers: NumberDisplay = {};
  const show = (value: unknown, node?: GraphNode) => previewValue(value, effectiveDisplay(node?.format, numbers));
  for (let index = 0; index < lines.length; index++) {
    const line = index + 1, code = splitComment(lines[index])[0].trim();
    const entry: { line: number; text: string; error?: string } = { line, text: '' };
    if (code) {
      // The supplied workspace is the last successful evaluation; keep its values visible
      // even while this line or a preceding line is temporarily incomplete.
      const definition = /^([A-Za-z][A-Za-z0-9_]*)(?:\s*\([^()]*\))?\s*=/.exec(code);
      const priorNode = definition ? priorById.get(`calc-${definition[1]}`) : priorByLine.get(line);
      const priorOutput = priorNode?.outputs.find((cell) => cell.id === 'result');
      if (priorOutput?.value !== undefined) entry.text = show(priorOutput.value, priorNode);
      if (priorOutput?.error) entry.error = priorOutput.error;
      const priorProperty = /^([A-Za-z][A-Za-z0-9_]*)\.name\b/.exec(code);
      if (priorProperty) {
        const group = priorGroups.get(priorProperty[1]);
        const node = priorById.get(`calc-${priorProperty[1]}`);
        entry.text = group ? (group.name ?? group.calculatorAlias ?? '') : (node?.title ?? '');
      }
      try {
        const result = reader.process(lines[index], line);
        if (result.kind === 'command') {
          entry.text = result.group.name ?? result.command.alias ?? `Node(${result.command.members.join(', ')})`;
        } else if (result.kind === 'plot') {
          entry.text = result.plot.title;
        } else if (result.kind === 'property') {
          numbers = parseNumberFormatLine(code) ?? numbers;
          entry.text = result.text;
        } else if (result.kind === 'definition') {
          const output = priorById.get(result.node.id)?.outputs.find((cell) => cell.id === 'result');
          if (output?.error) entry.error = output.error;
          else if (output?.value !== undefined) entry.text = show(output.value, priorById.get(result.node.id));
        }
      } catch (error) {
        entry.error = error instanceof Error ? error.message : String(error);
      }
    }
    results.push(entry);
  }
  return results;
}

export function appendCalculatorExpression(text: string, expression: string): string {
  if (!isCalculatorText(text)) return `${expression.trim()}\n---\n${text}`;
  const sections = text.split(separator);
  const script = sections[0];
  const next = `${script.trimEnd()}${script.trim() ? '\n' : ''}${expression.trim()}\n`;
  return sections.length > 1 ? `${next.trimEnd()}\n---\n${sections.slice(1).join('\n---\n')}` : next;
}

const DEFINITION_LINE = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*(\(([^()]*)\))?\s*=(?!=)(.*)$/;

function identifiersIn(code: string): string[] {
  return code.replace(/"[^"]*"|'[^']*'/g, ' ').match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
}

/** The variables a definition reads: its identifiers without the ones that are units. */
function variablesIn(expression: string, names: Set<string>, params: Set<string>): string[] {
  try {
    const tree = math.parse(expression);
    const units = unitSymbols(tree, expression, names, params);
    if (!units.size) return identifiersIn(expression);
    const found: string[] = [];
    tree.traverse((node) => { if (node.type === 'SymbolNode' && !units.has(node)) found.push((node as math.SymbolNode).name); });
    return found;
  } catch {
    return identifiersIn(expression);
  }
}

/**
 * Reorders definition lines so every variable is defined after the variables it uses (a stable
 * topological sort). Property, Node and comment lines follow the definition they belong to. The
 * text is returned unchanged when it is already in dependency order, has duplicate definitions, or
 * contains a cycle, so the deterministic text is never rewritten needlessly.
 */
export function sortCalculatorDefinitions(text: string): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const trailing = lines.length > 0 && lines[lines.length - 1] === '';
  if (trailing) lines.pop();
  const defs: Array<{ index: number; name: string; deps: Set<string>; params: Set<string>; expression: string }> = [];
  const names = new Set<string>();
  for (let index = 0; index < lines.length; index++) {
    const match = DEFINITION_LINE.exec(splitComment(lines[index])[0]);
    if (!match) continue;
    if (names.has(match[1])) return text;
    names.add(match[1]);
    const params = new Set((match[3] ?? '').split(',').map((part) => part.trim()).filter(Boolean));
    defs.push({ index, name: match[1], deps: new Set(), params, expression: match[4] });
  }
  for (const def of defs) def.deps = new Set(variablesIn(def.expression, names, def.params).filter((id) => !def.params.has(id) && names.has(id) && id !== def.name));
  const sorted: typeof defs = [];
  const done = new Set<string>();
  let remaining = defs.slice();
  while (remaining.length) {
    const next = remaining.find((def) => [...def.deps].every((id) => done.has(id)));
    if (!next) return text;
    sorted.push(next);
    done.add(next.name);
    remaining = remaining.filter((def) => def !== next);
  }
  if (sorted.every((def, i) => def === defs[i])) return text;
  const position = new Map(sorted.map((def, i) => [def.name, i]));
  const defAt = new Map(defs.map((def) => [def.index, def]));
  const anchored = new Map<number, string[]>();
  const head: string[] = [];
  let previous = -1;
  lines.forEach((line, index) => {
    if (defAt.has(index)) { previous = position.get(defAt.get(index)!.name)!; return; }
    const code = splitComment(line)[0];
    let anchor = -1;
    if (code.trim()) {
      for (const id of identifiersIn(code)) if (position.has(id)) anchor = Math.max(anchor, position.get(id)!);
      if (anchor < 0) anchor = previous;
    } else anchor = previous;
    if (anchor < 0) head.push(line);
    else anchored.set(anchor, [...(anchored.get(anchor) ?? []), line]);
  });
  const out = [...head];
  sorted.forEach((def, i) => { out.push(lines[def.index], ...(anchored.get(i) ?? [])); });
  return out.join(eol) + (trailing ? eol : '');
}
