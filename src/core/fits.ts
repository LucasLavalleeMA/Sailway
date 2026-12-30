import { polyfit } from './solvers';

/** The trendlines a chart can draw, in the order a spreadsheet lists them. */
export const FIT_TYPES = ['linear', 'quadratic', 'cubic', 'exponential', 'power', 'logarithmic'] as const;
export type FitType = (typeof FIT_TYPES)[number];

export interface Fit {
  predict(x: number): number;
  /** Such as `y = 2.01x + 0.03`. */
  equation: string;
  r2: number;
}

const DEGREES: Partial<Record<FitType, number>> = { linear: 1, quadratic: 2, cubic: 3 };

const number = (value: number): string => String(Number(value.toPrecision(4)));
/** " + 3x" or " − 3x", for the terms after the first. */
const term = (value: number, suffix: string) => ` ${value < 0 ? '−' : '+'} ${number(Math.abs(value))}${suffix}`;

function r2(actual: number[], fitted: number[]): number {
  const mean = actual.reduce((sum, value) => sum + value, 0) / actual.length;
  const residual = actual.reduce((sum, value, i) => sum + (value - fitted[i]) ** 2, 0);
  const total = actual.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  return total === 0 ? 1 : 1 - residual / total;
}

/**
 * Least-squares trendline through the points; blanks are left out. As in Excel, exponential and power
 * fits are straight-line fits of the logarithms and their R² is measured there.
 */
export function fitData(type: FitType, x: number[], y: number[]): Fit {
  const points = x.map((value, i) => [value, y[i]] as const).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  const xs = points.map((point) => point[0]), ys = points.map((point) => point[1]);
  const logX = type === 'power' || type === 'logarithmic', logY = type === 'exponential' || type === 'power';
  if (logX && xs.some((value) => value <= 0)) throw new Error(`A ${type} fit needs x values above zero`);
  if (logY && ys.some((value) => value <= 0)) throw new Error(`A ${type === 'power' ? 'power' : 'exponential'} fit needs y values above zero`);
  const u = logX ? xs.map(Math.log) : xs, v = logY ? ys.map(Math.log) : ys;
  const degree = DEGREES[type] ?? 1;
  if (new Set(u).size <= degree) throw new Error(`A ${type} fit needs at least ${degree + 1} different x values`);
  const coefficients = polyfit(u, v, degree);
  const line = (at: number) => coefficients.reduce((sum, c) => sum * at + c, 0);
  const quality = r2(v, u.map(line));
  const [first, second] = coefficients;
  switch (type) {
    case 'exponential': return { predict: (at) => Math.exp(line(at)), equation: `y = ${number(Math.exp(second))}·e^(${number(first)}x)`, r2: quality };
    case 'power': return { predict: (at) => Math.exp(line(Math.log(at))), equation: `y = ${number(Math.exp(second))}·x^${number(first)}`, r2: quality };
    case 'logarithmic': return { predict: (at) => line(Math.log(at)), equation: `y = ${number(first)}·ln(x)${term(second, '')}`, r2: quality };
    default: {
      const power = (p: number) => (p === 0 ? '' : p === 1 ? 'x' : p === 2 ? 'x²' : 'x³');
      const equation = `y = ${number(first)}${power(degree)}${coefficients.slice(1).map((c, i) => term(c, power(degree - 1 - i))).join('')}`;
      return { predict: line, equation, r2: quality };
    }
  }
}

/** Text lines that compute the same fit as variables, for using its numbers elsewhere. */
export function fitDefinitions(type: FitType, x: string, y: string, names: { fit: string; r2: string }): string[] {
  const { fit, r2: quality } = names;
  const degree = DEGREES[type];
  if (degree) return [`${fit} = polyfit(${x}, ${y}, ${degree})`, `${quality} = rsquared(${y}, polyval(${fit}, ${x}))`];
  const u = type === 'power' || type === 'logarithmic' ? `log(${x})` : x;
  const v = type === 'exponential' || type === 'power' ? `log(${y})` : y;
  return [`${fit} = polyfit(${u}, ${v}, 1)`, `${quality} = rsquared(${v}, polyval(${fit}, ${u}))`];
}
