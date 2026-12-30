import * as math from 'mathjs';
import { isUnit } from 'mathjs';
import type { MathNode } from 'mathjs';

/**
 * Gaps in data. A blank is written `""` in a list of numbers (which is what a CSV gap or a cleared
 * sheet cell produces) and evaluates to NaN: arithmetic keeps it blank, and sums, averages, fits and
 * graphs leave it out.
 */
export function isBlank(value: unknown): boolean {
  if (typeof value === 'number') return Number.isNaN(value);
  return isUnit(value) && Number.isNaN((value as unknown as { value: unknown }).value);
}

type AnyNode = MathNode & { value?: unknown; items?: AnyNode[]; fn?: { name?: string } };

const isArray = (node: AnyNode) => node.type === 'ArrayNode';
const isGap = (node: AnyNode) => node.type === 'ConstantNode' && node.value === '';
const isText = (node: AnyNode) => node.type === 'ConstantNode' && typeof node.value === 'string' && node.value !== '';
const isQuantity = (node: AnyNode) => node.filter((child) => (child as AnyNode).type === 'FunctionNode' && (child as AnyNode).fn?.name === '__unit').length > 0;

/** NaN in the unit of a sibling quantity, so that the column stays one kind of thing. */
function blankLike(items: AnyNode[]): AnyNode {
  const quantity = items.find(isQuantity);
  if (!quantity) return new math.ConstantNode(NaN) as AnyNode;
  let replaced = false;
  return quantity.cloneDeep().transform((node) => {
    if (replaced || node.type !== 'ConstantNode' || typeof (node as AnyNode).value !== 'number') return node;
    replaced = true;
    return new math.ConstantNode(NaN);
  }) as AnyNode;
}

/** The items of one column with its gaps filled, or the items themselves when the column holds text. */
function fillColumn(items: AnyNode[]): AnyNode[] {
  if (!items.some(isGap) || items.some(isText)) return items;
  const blank = blankLike(items);
  return items.map((item) => (isGap(item) ? blank : item));
}

/** The tree with `""` gaps in lists of numbers turned into NaN. Unit symbols must already be replaced. */
export function withBlanks(tree: MathNode): MathNode {
  return tree.transform((node) => {
    const array = node as AnyNode;
    if (!isArray(array)) return node;
    const items = array.items!;
    if (items.length && items.every(isArray)) {
      // A matrix: each column decides for itself whether its gaps are numbers.
      const rows = items.map((row) => [...row.items!]);
      const width = Math.max(...rows.map((row) => row.length));
      for (let c = 0; c < width; c++) {
        const column = rows.filter((row) => row.length > c);
        fillColumn(column.map((row) => row[c])).forEach((item, r) => { column[r][c] = item; });
      }
      return new math.ArrayNode(rows.map((row) => new math.ArrayNode(row.map((item) => withBlanks(item)))));
    }
    return new math.ArrayNode(fillColumn(items.map((item) => withBlanks(item) as AnyNode)));
  });
}

/** Cheap check before rewriting a tree. */
export const mayHaveGaps = (formula: string) => formula.includes('""') || formula.includes("''");

// --- Statistics that leave blanks out -----------------------------------------------------------

type Fn = (...args: unknown[]) => unknown;
const ENGINE = math.create(math.all);
const library = (ENGINE as unknown as { expression: { mathWithTransform: Record<string, Fn> } }).expression.mathWithTransform;

const data = (value: unknown): unknown => (math.isMatrix(value) ? (value as unknown as { toArray(): unknown }).toArray() : value);
const hasBlank = (value: unknown): boolean => {
  const item = data(value);
  return Array.isArray(item) ? item.some(hasBlank) : isBlank(item);
};
const present = (items: unknown[]) => items.filter((item) => !isBlank(item));

/** `mean`, `sum`, `std`, ... over data with gaps: the gaps are left out, along the given dimension for a matrix. */
function skipping(name: string): Fn {
  const fn = library[name];
  return (...args) => {
    if (!args.some(hasBlank)) return fn(...args);
    const value = data(args[0]);
    // The list form, max(a, b, c).
    if (!Array.isArray(value)) {
      const kept = present(args);
      return kept.length ? fn(...kept) : NaN;
    }
    const rest = args.slice(1);
    const run = (items: unknown[], extra: unknown[]) => {
      const kept = present(items);
      if (kept.length) return fn(kept, ...extra);
      return name === 'sum' ? 0 : NaN;
    };
    const matrix = value.length && value.every((row) => Array.isArray(row));
    const dimension = typeof rest[0] === 'number' ? rest[0] : undefined;
    const extra = dimension === undefined ? rest : rest.slice(1);
    if (!matrix || dimension === undefined) return run(value.flat(Infinity), extra);
    const rows = value as unknown[][];
    return dimension === 1
      ? rows[0].map((_, c) => run(rows.map((row) => row[c]), extra))
      : rows.map((row) => run(row, extra));
  };
}

/** A running total passes over gaps and leaves them blank. */
function runningTotal(...args: unknown[]): unknown {
  const fn = library.cumsum;
  if (!args.some(hasBlank)) return fn(...args);
  const value = data(args[0]);
  const zeroed = (item: unknown): unknown => Array.isArray(item) ? item.map(zeroed) : isBlank(item) ? (isUnit(item) ? math.multiply(math.unit(item.formatUnits()), 0) : 0) : item;
  const restore = (total: unknown, source: unknown): unknown => {
    const item = data(total);
    return Array.isArray(item) ? item.map((entry, i) => restore(entry, (source as unknown[])[i])) : isBlank(source) ? source : item;
  };
  return restore(fn(zeroed(value), ...args.slice(1)), value);
}

export const BLANK_SAFE_SCOPE: Record<string, (...args: never[]) => unknown> = {
  ...Object.fromEntries(['sum', 'prod', 'mean', 'median', 'std', 'variance', 'min', 'max', 'mode', 'mad', 'quantileSeq'].map((name) => [name, skipping(name)])),
  cumsum: runningTotal,
} as never;
