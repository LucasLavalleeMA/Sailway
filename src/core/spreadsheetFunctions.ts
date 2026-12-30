import * as math from 'mathjs';
import { VECTOR_SCOPE } from './vectorMath';
import { SOLVER_HELP, SOLVER_SCOPE } from './solvers';
import { BLANK_SAFE_SCOPE, isBlank } from './blanks';

/** Spreadsheet-style functions (SUM, AVERAGE, STDEV, TRIM, ...) available beside the MATLAB-style ones. */
type NumericArray = number | NumericArray[];

const need = (values: number[], minimum = 1) => {
  if (values.length < minimum) throw new Error(minimum === 1 ? 'The function needs at least one numeric value.' : `The function needs at least ${minimum} numeric values.`);
};
const finite = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('The function produced a non-finite numeric value.');
  return value;
};

const aggregates: Record<string, (values: number[]) => number> = {
  SUM: (v) => (v.length ? math.sum(v) : 0),
  PRODUCT: (v) => (v.length ? math.prod(v) : 0),
  COUNT: (v) => v.length,
  MIN: (v) => (v.length ? math.min(v) : 0),
  MAX: (v) => (v.length ? math.max(v) : 0),
  AVERAGE: (v) => { need(v); return math.mean(v); },
  MEDIAN: (v) => { need(v); return math.median(v); },
  STDEV: (v) => { need(v, 2); return finite(math.std(v)); },
  STDEVP: (v) => { need(v); return finite(math.std(v, 'uncorrected')); },
  VAR: (v) => { need(v, 2); return finite(math.variance(v)); },
  VARP: (v) => { need(v); return finite(math.variance(v, 'uncorrected')); },
};
const aggregateAliases: Record<string, string> = { MEAN: 'AVERAGE', AVG: 'AVERAGE', STDDEV: 'STDEV', STDDEVP: 'STDEVP' };

function numericValues(args: unknown[]): number[] {
  const values: number[] = [];
  const add = (value: unknown) => {
    if (math.isMatrix(value)) add((value as { toArray(): unknown }).toArray());
    else if (Array.isArray(value)) value.forEach(add);
    else if (typeof value === 'number' && Number.isFinite(value)) values.push(value);
    else if (value === '' || isBlank(value)) return;
    else throw new Error('Spreadsheet functions require finite numeric values.');
  };
  args.forEach(add);
  return values;
}

function roundValue(value: unknown, digits: unknown, mode: 'round' | 'up' | 'down'): NumericArray {
  if (typeof digits !== 'number' || !Number.isFinite(digits)) throw new Error('Decimal places must be a finite number.');
  const places = Math.trunc(digits);
  const shift = (n: number, amount: number) => { const [c, e = '0'] = n.toString().split('e'); return Number(`${c}e${Number(e) + amount}`); };
  const round = (item: unknown): NumericArray => {
    if (math.isMatrix(item)) return round((item as { toArray(): unknown }).toArray());
    if (Array.isArray(item)) return item.map(round);
    if (typeof item === 'number' && Number.isNaN(item)) return item;
    if (typeof item !== 'number' || !Number.isFinite(item)) throw new Error('Rounding requires a finite numeric value.');
    if (places > 308) return item;
    if (places < -308) return 0;
    const shifted = shift(item, places);
    if (!Number.isFinite(shifted)) return item;
    const rounded = mode === 'up' ? Math.sign(shifted) * Math.ceil(Math.abs(shifted)) : mode === 'down' ? Math.trunc(shifted) : Math.round(shifted);
    return finite(shift(rounded, -places));
  };
  return round(value);
}

function trim(args: unknown[]): NumericArray {
  if (args.length !== 3) throw new Error('TRIM requires data, a start index, and an end index.');
  const [value, start, end] = args;
  if (typeof start !== 'number' || !Number.isSafeInteger(start) || typeof end !== 'number' || !Number.isSafeInteger(end) || start < 1 || end < start) {
    throw new Error('TRIM indices must be positive integers with start no greater than end.');
  }
  const data = math.isMatrix(value) ? (value as { toArray(): unknown }).toArray() : value;
  if (typeof data === 'number') { if (end > 1) throw new Error('TRIM indices exceed the data length.'); return data; }
  if (!Array.isArray(data) || !data.length) throw new Error('TRIM requires non-empty data.');
  const rows = data.length === 1 && Array.isArray(data[0]);
  const length = rows ? (data[0] as unknown[]).length : data.length;
  if (end > length) throw new Error('TRIM indices exceed the data length.');
  return rows ? [(data[0] as NumericArray[]).slice(start - 1, end)] as NumericArray : data.slice(start - 1, end) as NumericArray;
}

/** The rows of `values` where `condition` is true, for filtering columns. Blank cells never pass. */
function where(...args: unknown[]): unknown {
  if (args.length !== 2) throw new Error('where takes data and a condition such as x > 3.');
  const plain = (value: unknown) => (math.isMatrix(value) ? (value as { toArray(): unknown }).toArray() : value);
  const values = plain(args[0]), condition = plain(args[1]);
  if (!Array.isArray(values) || !Array.isArray(condition)) throw new Error('where needs a list of values and a condition with one answer per row.');
  const passes = condition.flat();
  if (passes.length !== values.length) throw new Error(`where: there are ${values.length} rows but the condition has ${passes.length}.`);
  return values.filter((_, i) => passes[i] === true || (typeof passes[i] === 'number' && passes[i] !== 0 && !Number.isNaN(passes[i])));
}

export const SPREADSHEET_SCOPE: Record<string, (...args: never[]) => unknown> = { ...VECTOR_SCOPE, ...BLANK_SAFE_SCOPE };
const put = (name: string, fn: (...args: unknown[]) => unknown) => { SPREADSHEET_SCOPE[name] = fn as never; };
for (const [name, aggregate] of Object.entries(aggregates)) put(name, (...args) => aggregate(numericValues(args)));
for (const [alias, target] of Object.entries(aggregateAliases)) SPREADSHEET_SCOPE[alias] = SPREADSHEET_SCOPE[target];
put('ROUND', (...args) => { if (args.length < 1 || args.length > 2) throw new Error('ROUND takes a value and optional decimal places.'); return roundValue(args[0], args[1] ?? 0, 'round'); });
put('ROUNDUP', (...args) => roundValue(args[0], args[1] ?? 0, 'up'));
put('ROUNDDOWN', (...args) => roundValue(args[0], args[1] ?? 0, 'down'));
put('TRIM', (...args) => trim(args));
put('where', (...args) => where(...args));
put('PI', (...args) => { if (args.length) throw new Error('PI takes no arguments.'); return Math.PI; });
const m = { ...(math as unknown as Record<string, (...args: unknown[]) => unknown>), ...(VECTOR_SCOPE as unknown as Record<string, (...args: unknown[]) => unknown>), ...(BLANK_SAFE_SCOPE as unknown as Record<string, (...args: unknown[]) => unknown>) };
for (const [alias, target] of Object.entries({ ABS: 'abs', SQRT: 'sqrt', POWER: 'dotPow', MOD: 'mod', EXP: 'exp', LN: 'log', LOG10: 'log10', SIN: 'sin', COS: 'cos', TAN: 'tan', ASIN: 'asin', ACOS: 'acos', ATAN: 'atan', MATSUM: 'sum', MATMEAN: 'mean' })) {
  SPREADSHEET_SCOPE[alias] = m[target] as never;
}

export interface FunctionHelp { names: string[]; signature: string; description: string }
export const FUNCTION_HELP: FunctionHelp[] = [
  { names: ['where'], signature: 'where(values, condition)', description: 'Keeps the rows where the condition is true, such as where(d, t > 2).' },
  { names: ['SUM'], signature: 'SUM(values...)', description: 'Adds all numeric values.' },
  { names: ['PRODUCT'], signature: 'PRODUCT(values...)', description: 'Multiplies all numeric values.' },
  { names: ['COUNT'], signature: 'COUNT(values...)', description: 'Counts the numeric values.' },
  { names: ['MIN'], signature: 'MIN(values...)', description: 'Returns the smallest value.' },
  { names: ['MAX'], signature: 'MAX(values...)', description: 'Returns the largest value.' },
  { names: ['AVERAGE', 'MEAN', 'AVG'], signature: 'MEAN(values...)', description: 'Returns the arithmetic mean.' },
  { names: ['MEDIAN'], signature: 'MEDIAN(values...)', description: 'Returns the middle value.' },
  { names: ['STDEV', 'STDDEV'], signature: 'STDEV(values...)', description: 'Sample standard deviation; needs at least two values.' },
  { names: ['STDEVP', 'STDDEVP'], signature: 'STDEVP(values...)', description: 'Population standard deviation.' },
  { names: ['VAR'], signature: 'VAR(values...)', description: 'Sample variance; needs at least two values.' },
  { names: ['VARP'], signature: 'VARP(values...)', description: 'Population variance.' },
  { names: ['ABS'], signature: 'ABS(value)', description: 'Absolute value.' },
  { names: ['SQRT'], signature: 'SQRT(value)', description: 'Square root.' },
  { names: ['POWER'], signature: 'POWER(value, exponent)', description: 'Raises each value to a power.' },
  { names: ['MOD'], signature: 'MOD(value, divisor)', description: 'Remainder after division.' },
  { names: ['ROUND'], signature: 'ROUND(value, digits)', description: 'Rounds to the given decimal places (default 0).' },
  { names: ['ROUNDUP'], signature: 'ROUNDUP(value, digits)', description: 'Rounds away from zero.' },
  { names: ['ROUNDDOWN'], signature: 'ROUNDDOWN(value, digits)', description: 'Rounds toward zero.' },
  { names: ['PI'], signature: 'PI()', description: 'The constant pi.' },
  { names: ['EXP'], signature: 'EXP(value)', description: 'e raised to the given power.' },
  { names: ['LN'], signature: 'LN(value)', description: 'Natural logarithm.' },
  { names: ['LOG10'], signature: 'LOG10(value)', description: 'Base-10 logarithm.' },
  { names: ['SIN', 'COS', 'TAN'], signature: 'SIN(angle)', description: 'Trigonometry in the project angle unit (see AngleMode).' },
  { names: ['ASIN', 'ACOS', 'ATAN'], signature: 'ASIN(value)', description: 'Inverse trigonometry in the project angle unit.' },
  { names: ['TRIM'], signature: 'TRIM(data, start, end)', description: 'Selects an inclusive range using one-based indices.' },
  { names: ['MATSUM'], signature: 'MATSUM(matrix, dimension)', description: 'Sums a matrix along a one-based dimension.' },
  { names: ['MATMEAN'], signature: 'MATMEAN(matrix, dimension)', description: 'Averages a matrix along a one-based dimension.' },
];

// Solvers, fitting, interpolation and integration (see solvers.ts).
Object.assign(SPREADSHEET_SCOPE, SOLVER_SCOPE);
FUNCTION_HELP.push(...SOLVER_HELP);

/** Every callable name (spreadsheet and MATLAB-style) for autocomplete. */
export function allFunctionNames(): string[] {
  const names = new Set(Object.keys(SPREADSHEET_SCOPE));
  for (const key of Object.keys(math)) if (typeof (math as Record<string, unknown>)[key] === 'function' && /^[a-z][A-Za-z0-9]*$/.test(key) && !key.startsWith('_') && key.length > 1) names.add(key);
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** Suggestions for the identifier being typed at the caret; undefined when there is nothing to offer. */
export function functionSuggestions(text: string, caret: number): { start: number; end: number; matches: string[] } | undefined {
  const token = /[A-Za-z][A-Za-z0-9_]*$/.exec(text.slice(0, caret))?.[0];
  if (!token || token.length < 2) return undefined;
  const upper = token === token.toUpperCase();
  const matches = allFunctionNames().filter((name) => (upper ? name.toUpperCase().startsWith(token) : name.startsWith(token)) && name !== token).slice(0, 12);
  return matches.length ? { start: caret - token.length, end: caret, matches } : undefined;
}

const ENGINE = math.create(math.all);
let mathHelpCache: FunctionHelp[] | undefined;

/** Reference for every documented Math.js function (built on first use). */
export function mathFunctionHelp(): FunctionHelp[] {
  if (mathHelpCache) return mathHelpCache;
  const scope = (ENGINE as unknown as { expression: { mathWithTransform: Record<string, unknown> } }).expression.mathWithTransform;
  const skip = new Set(['addScalar', 'divideScalar', 'equalScalar', 'multiplyScalar', 'subtractScalar', 'apply', 'replacer', 'reviver']);
  const entries: FunctionHelp[] = [];
  for (const [name, value] of Object.entries(scope)) {
    if (typeof value !== 'function' || skip.has(name) || name.startsWith('_')) continue;
    try {
      const doc = ((ENGINE.help as unknown as (n: string) => unknown)(name) as unknown as { toJSON(): { description?: string | string[]; syntax?: string[] } }).toJSON();
      const description = Array.isArray(doc.description) ? doc.description.join(' ') : doc.description ?? '';
      if (description && doc.syntax?.[0]) entries.push({ names: [name], signature: doc.syntax[0], description });
    } catch { /* functions without help are left out */ }
  }
  return (mathHelpCache = entries.sort((a, b) => a.names[0].localeCompare(b.names[0])));
}
