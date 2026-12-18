import { isUnit, sin, cos, tan, sec, csc, cot, asin, acos, atan, asec, acsc, acot, atan2 } from 'mathjs';
import { elementwise } from './vectorMath';

/** Degree-based trigonometry (element-wise on vectors) for scopes where `AngleMode("degrees")` is active. */
const RAD = Math.PI / 180;
type Fn = (x: unknown, ...rest: unknown[]) => unknown;
const toRadians = (value: unknown) => (isUnit(value) ? value : (value as number) * RAD);

const forward = (fn: unknown): ((...args: never[]) => unknown) => elementwise((x) => (fn as Fn)(toRadians(x))) as never;
const inverse = (fn: unknown): ((...args: never[]) => unknown) => elementwise((x) => (fn as Fn)(x) as number / RAD) as never;

export const DEGREE_FUNCTIONS: Record<string, (...args: never[]) => unknown> = {
  sin: forward(sin), cos: forward(cos), tan: forward(tan), sec: forward(sec), csc: forward(csc), cot: forward(cot),
  asin: inverse(asin), acos: inverse(acos), atan: inverse(atan), asec: inverse(asec), acsc: inverse(acsc), acot: inverse(acot),
  atan2: ((y: unknown, x: unknown) => (atan2 as unknown as Fn)(y, x) as number / RAD) as never,
};
for (const name of Object.keys(DEGREE_FUNCTIONS)) DEGREE_FUNCTIONS[name.toUpperCase()] = DEGREE_FUNCTIONS[name];

export type AngleMode = 'radians' | 'degrees';

const ANGLE_LINE = /^\s*AngleMode\s*\(\s*(?:"([a-z]+)"|'([a-z]+)'|([a-z]+))?\s*\)\s*(?:#.*)?$/i;

/** Parses `AngleMode("degrees")`; returns null when the line is not an AngleMode call. */
export function parseAngleModeLine(line: string): AngleMode | null {
  const match = ANGLE_LINE.exec(line);
  if (!match) return null;
  const word = (match[1] ?? match[2] ?? match[3] ?? 'radians').toLowerCase();
  if (word === 'degrees' || word === 'deg') return 'degrees';
  if (word === 'radians' || word === 'rad') return 'radians';
  throw new Error('AngleMode must be "radians" or "degrees"');
}
