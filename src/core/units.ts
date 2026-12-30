import * as math from 'mathjs';
import { mayHaveGaps, withBlanks } from './blanks';
import type { MathNode } from 'mathjs';

/**
 * Physical quantities such as `3 m/s` or `3kg`. Math.js understands them, but a unit symbol can also be
 * a variable name (`m = 3 kg` next to `3 m/s`), so the symbols that mean units are picked out from the
 * shape of the expression and swapped for `__unit("m")` before evaluation.
 *
 * A number followed by a unit is a quantity. When a variable has the unit's name:
 * - `2t` (one symbol glued to the number) and `0.5 m v^2` (part of a longer product) mean the variable;
 * - `3 m`, `3m/s` mean the unit;
 * - `2 N * m` means the unit only when it is the whole value, not part of a bigger formula.
 */

const UNIT_FUNCTION = '__unit';
const CONSTANTS = new Set(['e', 'i', 'pi', 'phi', 'tau', 'Infinity', 'NaN', 'true', 'false', 'null']);
const unitClass = (math as unknown as { Unit: { isValuelessUnit(name: string): boolean } }).Unit;

export const isUnitName = (name: string): boolean => !CONSTANTS.has(name) && unitClass.isValuelessUnit(name);

type AnyNode = MathNode & {
  type: string; name?: string; fn?: unknown; args?: AnyNode[]; implicit?: boolean; value?: unknown;
  content?: AnyNode; items?: AnyNode[]; expr?: AnyNode; params?: string[];
};

interface Context { variables: ReadonlySet<string>; params: ReadonlySet<string>; source: string }

const isUnary = (node: AnyNode) => node.type === 'OperatorNode' && (node.fn === 'unaryMinus' || node.fn === 'unaryPlus');

function isMagnitude(node: AnyNode): boolean {
  if (node.type === 'ConstantNode') return typeof node.value === 'number';
  if (node.type === 'ParenthesisNode') return isMagnitude(node.content!);
  return isUnary(node) && isMagnitude(node.args![0]);
}

/** A product, quotient or power of unit names; collects the symbols. */
function unitExpression(node: AnyNode, context: Context, out: AnyNode[]): boolean {
  if (node.type === 'SymbolNode') {
    if (context.params.has(node.name!) || !isUnitName(node.name!)) return false;
    out.push(node);
    return true;
  }
  if (node.type === 'ParenthesisNode') return unitExpression(node.content!, context, out);
  if (node.type !== 'OperatorNode') return false;
  const [a, b] = node.args!;
  if (node.fn === 'pow') return unitExpression(a, context, out) && isMagnitude(b);
  if (node.fn === 'multiply' || node.fn === 'divide') return unitExpression(a, context, out) && unitExpression(b, context, out);
  return false;
}

/** `2t` where t is a variable: the number is glued to a single symbol that is not part of a compound unit. */
function gluedVariable(name: string, context: Context): boolean {
  return context.variables.has(name)
    && new RegExp(`(?<![A-Za-z0-9_.])(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?${name}(?![A-Za-z0-9_])(?!\\s*/)`).test(context.source);
}

/** A number with units; `whole` says the quantity is the entire value rather than part of a formula. */
function quantity(node: AnyNode, context: Context, whole: boolean, out: AnyNode[]): boolean {
  if (node.type === 'ParenthesisNode') return quantity(node.content!, context, whole, out);
  if (isUnary(node)) return quantity(node.args![0], context, whole, out);
  if (node.type !== 'OperatorNode' || (node.fn !== 'multiply' && node.fn !== 'divide') || node.args!.length !== 2) return false;
  const [a, b] = node.args!;
  const before = out.length;
  const symbols: AnyNode[] = [];
  if (!unitExpression(b, context, symbols)) return false;
  if (node.fn === 'multiply' && node.implicit && isMagnitude(a)) {
    if (symbols.length === 1 && symbols[0] === b && gluedVariable(b.name!, context)) return false;
  } else {
    if (!quantity(a, context, whole, out)) return false;
    // `* t` or `/ t` inside a formula refers to the variable t.
    if (!node.implicit && !whole && symbols.some((symbol) => context.variables.has(symbol.name!))) { out.length = before; return false; }
  }
  out.push(...symbols);
  return true;
}

function collect(node: AnyNode, context: Context, whole: boolean, insideProduct: boolean, out: AnyNode[]): void {
  if (node.type === 'OperatorNode' && node.fn === 'to') {
    collect(node.args![0], context, false, false, out);
    const target: AnyNode[] = [];
    if (unitExpression(node.args![1], context, target)) out.push(...target);
    return;
  }
  if (!insideProduct) {
    const found: AnyNode[] = [];
    if (quantity(node, context, whole, found)) { out.push(...found); return; }
  }
  const algebraicProduct = node.type === 'OperatorNode' && node.fn === 'multiply' && !!node.implicit;
  const keepsWhole = node.type === 'ArrayNode' || node.type === 'ParenthesisNode' || isUnary(node);
  node.forEach((child) => collect(child as AnyNode, context, whole && keepsWhole, algebraicProduct, out));
}

/** The symbol nodes of `tree` that name units rather than variables. */
export function unitSymbols(tree: MathNode, source: string, variables: Iterable<string> = [], params: Iterable<string> = []): Set<MathNode> {
  let root = tree as AnyNode;
  const parameters = new Set(params);
  if (root.type === 'FunctionAssignmentNode') { for (const name of root.params!) parameters.add(name); root = root.expr!; }
  const out: AnyNode[] = [];
  collect(root, { variables: new Set(variables), params: parameters, source }, true, false, out);
  return new Set(out);
}

/** The tree with unit symbols replaced by unit lookups, or the tree itself when it has none. */
export function withUnits(tree: MathNode, units: Set<MathNode>): MathNode {
  if (!units.size) return tree;
  return tree.transform((node) => units.has(node)
    ? new math.FunctionNode(new math.SymbolNode(UNIT_FUNCTION), [new math.ConstantNode((node as AnyNode).name!)])
    : node);
}

export const UNIT_SCOPE: Record<string, unknown> = { [UNIT_FUNCTION]: (name: string) => math.unit(name) };

/** Evaluates formula text in which quantities may be written. */
export function evaluateWithUnits(formula: string, scope: Record<string, unknown>, variables: Iterable<string>): unknown {
  const tree = math.parse(formula);
  const units = unitSymbols(tree, formula, variables);
  const gaps = mayHaveGaps(formula);
  if (!units.size && !gaps) return math.evaluate(formula, scope);
  if (units.size) Object.assign(scope, UNIT_SCOPE);
  const body = withUnits(tree, units);
  return (gaps ? withBlanks(body) : body).compile().evaluate(scope);
}

/** Is this a typed-in value (numbers, strings, quantities and arrays of them) rather than a calculation? */
export function isLiteralTree(tree: MathNode, source: string): boolean {
  const context: Context = { variables: new Set(), params: new Set(), source };
  const literal = (node: AnyNode): boolean => {
    if (node.type === 'ConstantNode') return true;
    if (node.type === 'ArrayNode') return node.items!.every(literal);
    if (node.type === 'ParenthesisNode') return literal(node.content!);
    if (isUnary(node)) return literal(node.args![0]);
    return quantity(node, context, true, []);
  };
  return literal(tree as AnyNode);
}

/** `3m/s` as the formula to store (`3 m / s`), or null when the text is not a quantity. */
export function quantityFormula(text: string): string | null {
  try {
    const tree = math.parse(text.trim());
    const context: Context = { variables: new Set(), params: new Set(), source: text };
    if (!quantity(tree as AnyNode, context, true, [])) return null;
    return math.isUnit(math.evaluate(text.trim())) ? tree.toString() : null;
  } catch {
    return null;
  }
}
