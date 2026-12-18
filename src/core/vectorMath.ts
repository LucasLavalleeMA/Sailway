import * as math from 'mathjs';

/**
 * mathjs 15 no longer applies scalar functions to vectors (sin([1,2]) throws), but this is a
 * MATLAB-style tool where they must work element by element. These wrappers restore that.
 */
export function elementwise(fn: (x: unknown, ...rest: unknown[]) => unknown): (x: unknown, ...rest: unknown[]) => unknown {
  return (x, ...rest) => {
    if (Array.isArray(x) || math.isMatrix(x)) {
      return (math as unknown as { map(value: unknown, callback: (item: unknown) => unknown): unknown }).map(x, (item) => fn(item, ...rest));
    }
    return fn(x, ...rest);
  };
}

const NAMES = [
  'sin', 'cos', 'tan', 'sec', 'csc', 'cot', 'asin', 'acos', 'atan', 'asec', 'acsc', 'acot',
  'sinh', 'cosh', 'tanh', 'sech', 'csch', 'coth', 'asinh', 'acosh', 'atanh',
  'exp', 'expm1', 'log', 'log2', 'log10', 'log1p', 'sqrt', 'cbrt', 'sign', 'gamma', 'erf', 'square', 'cube',
] as const;

export const VECTOR_SCOPE: Record<string, (...args: never[]) => unknown> = {};
for (const name of NAMES) {
  const fn = (math as unknown as Record<string, ((x: unknown, ...rest: unknown[]) => unknown) | undefined>)[name];
  if (typeof fn === 'function') VECTOR_SCOPE[name] = elementwise(fn) as never;
}
