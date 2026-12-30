import * as math from 'mathjs';

/**
 * Numerical solvers, fitting, interpolation and integration, in the MATLAB style. Functions that take
 * a function accept either a user-defined function (`f(x) = x^2 - 2`) or an expression string
 * (`"x^2 = 2"`). Everything is pure: the same inputs always give the same result.
 */
type Fn = (...args: unknown[]) => unknown;

const plain = (value: unknown): unknown => (math.isMatrix(value) ? (value as unknown as { toArray(): unknown }).toArray() : value);

function flatten(value: unknown): unknown[] {
  const item = plain(value);
  return Array.isArray(item) ? item.flatMap((entry) => flatten(entry)) : [item];
}

/** Quantities as plain numbers in the unit of the first one, keeping the shape, so data with units can be fitted. */
function magnitudes(value: unknown): unknown {
  const first = flatten(value).find((item) => math.isUnit(item)) as math.Unit | undefined;
  if (!first) return value;
  const unit = first.formatUnits();
  const convert = (item: unknown): unknown => {
    const entry = plain(item);
    if (Array.isArray(entry)) return entry.map(convert);
    return math.isUnit(entry) ? (entry as math.Unit).toNumber(unit) : entry;
  };
  return convert(value);
}

/** A finite number, or a one-element array holding one. */
function num(value: unknown, label: string): number {
  const flat = flatten(value);
  const item = flat.length === 1 ? flat[0] : undefined;
  if (typeof item !== 'number' || Number.isNaN(item)) throw new Error(`${label} must be a number.`);
  return item;
}

function vec(value: unknown, label: string): number[] {
  const flat = flatten(value);
  const bad = flat.findIndex((item) => typeof item !== 'number');
  if (bad >= 0) throw new Error(`${label} must contain only numbers.`);
  return flat as number[];
}

function rows(value: unknown, label: string): number[][] {
  const item = plain(value);
  if (!Array.isArray(item) || !item.length || !item.every((row) => Array.isArray(row))) throw new Error(`${label} must be a matrix.`);
  return (item as unknown[][]).map((row) => vec(row, label));
}

/** A user function, or an expression string in the named variables. A single `=` makes it `left - right`. */
function resolve(f: unknown, label: string, names: string[]): Fn {
  if (typeof f === 'function') return f as Fn;
  if (typeof f === 'string') {
    const match = /^([^=<>!]*?[^=<>!])=(?!=)([\s\S]*)$/.exec(f);
    const expression = match && !/[<>!=]$/.test(match[1]) ? `(${match[1]}) - (${match[2]})` : f;
    let code: math.EvalFunction;
    try { code = math.compile(expression); } catch (error) { throw new Error(`${label}: cannot read "${f}": ${error instanceof Error ? error.message : String(error)}`); }
    return (...args) => code.evaluate(Object.fromEntries(names.map((name, i) => [name, args[i]])));
  }
  throw new Error(`${label} needs a function such as f(x) = x^2 - 2 (or an expression in quotes).`);
}

const scalarFn = (f: unknown, label: string) => {
  const fn = resolve(f, label, ['x']);
  return (x: number) => {
    const value = num(fn(x), `${label}: the function must return a number, but at x = ${x} it returned something else; it`);
    return value;
  };
};

const mapDeep = (value: unknown, fn: (x: number) => unknown): unknown => {
  const item = plain(value);
  return Array.isArray(item) ? item.map((entry) => mapDeep(entry, fn)) : fn(item as number);
};

// --- Linear algebra ---------------------------------------------------------------------------

function solveLinear(a: number[][], b: number[]): number[] {
  const n = a.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    if (Math.abs(m[pivot][col]) < 1e-300) throw new Error('The matrix is singular, so there is no unique solution.');
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = col + 1; r < n; r++) {
      const factor = m[r][col] / m[col][col];
      for (let c = col; c <= n; c++) m[r][c] -= factor * m[col][c];
    }
  }
  const x = Array.from({ length: n }, () => 0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = m[r][n];
    for (let c = r + 1; c < n; c++) sum -= m[r][c] * x[c];
    x[r] = sum / m[r][r];
  }
  return x;
}

/** Least squares by Householder QR (more accurate than the normal equations). */
function lstsq(input: number[][], rhs: number[]): number[] {
  const m = input.length, n = input[0].length;
  if (m < n) throw new Error('There are fewer equations than unknowns.');
  const a = input.map((row) => [...row]), b = [...rhs];
  for (let k = 0; k < n; k++) {
    let norm = 0;
    for (let i = k; i < m; i++) norm += a[i][k] * a[i][k];
    norm = Math.sqrt(norm);
    if (norm < 1e-300) throw new Error('The system is rank deficient.');
    const alpha = a[k][k] > 0 ? -norm : norm;
    const v = Array.from({ length: m }, () => 0);
    for (let i = k; i < m; i++) v[i] = a[i][k];
    v[k] -= alpha;
    const vv = v.reduce((sum, item) => sum + item * item, 0);
    if (vv < 1e-300) continue;
    for (let c = k; c < n; c++) {
      let dot = 0;
      for (let i = k; i < m; i++) dot += v[i] * a[i][c];
      const scale = 2 * dot / vv;
      for (let i = k; i < m; i++) a[i][c] -= scale * v[i];
    }
    let dot = 0;
    for (let i = k; i < m; i++) dot += v[i] * b[i];
    const scale = 2 * dot / vv;
    for (let i = k; i < m; i++) b[i] -= scale * v[i];
  }
  const x = Array.from({ length: n }, () => 0);
  for (let r = n - 1; r >= 0; r--) {
    if (Math.abs(a[r][r]) < 1e-12 * Math.max(1, Math.abs(a[0][0]))) throw new Error('The system is rank deficient.');
    let sum = b[r];
    for (let c = r + 1; c < n; c++) sum -= a[r][c] * x[c];
    x[r] = sum / a[r][r];
  }
  return x;
}

// --- Root finding -----------------------------------------------------------------------------

function brent(f: (x: number) => number, lo: number, hi: number, flo: number, fhi: number, tol: number): number {
  let a = lo, b = hi, fa = flo, fb = fhi, c = a, fc = fa, d = b - a, e = d;
  for (let i = 0; i < 300; i++) {
    if ((fb > 0 && fc > 0) || (fb < 0 && fc < 0)) { c = a; fc = fa; d = b - a; e = d; }
    if (Math.abs(fc) < Math.abs(fb)) { a = b; b = c; c = a; fa = fb; fb = fc; fc = fa; }
    const tolerance = 2 * Number.EPSILON * Math.abs(b) + 0.5 * tol;
    const m = 0.5 * (c - b);
    if (Math.abs(m) <= tolerance || fb === 0) return b;
    if (Math.abs(e) >= tolerance && Math.abs(fa) > Math.abs(fb)) {
      let p: number, q: number;
      const s = fb / fa;
      if (a === c) { p = 2 * m * s; q = 1 - s; }
      else {
        const qq = fa / fc, r = fb / fc;
        p = s * (2 * m * qq * (qq - r) - (b - a) * (r - 1));
        q = (qq - 1) * (r - 1) * (s - 1);
      }
      if (p > 0) q = -q; else p = -p;
      if (2 * p < Math.min(3 * m * q - Math.abs(tolerance * q), Math.abs(e * q))) { e = d; d = p / q; }
      else { d = m; e = m; }
    } else { d = m; e = m; }
    a = b; fa = fb;
    b += Math.abs(d) > tolerance ? d : (m > 0 ? tolerance : -tolerance);
    fb = f(b);
  }
  return b;
}

function fzero(f: unknown, start: unknown, tolerance?: unknown): number {
  const g = scalarFn(f, 'fzero');
  const tol = tolerance === undefined ? 1e-14 : num(tolerance, 'fzero: tolerance');
  const given = flatten(start);
  if (given.length === 2) {
    const [a, b] = vec(given, 'fzero: the interval');
    const fa = g(a), fb = g(b);
    if (fa === 0) return a;
    if (fb === 0) return b;
    if (Math.sign(fa) === Math.sign(fb)) throw new Error(`fzero: f(${a}) and f(${b}) have the same sign, so the interval [${a}, ${b}] may not contain a root.`);
    return brent(g, a, b, fa, fb, tol);
  }
  const x0 = num(start, 'fzero: the starting point');
  const f0 = g(x0);
  if (f0 === 0) return x0;
  const base = x0 === 0 ? 0.02 : Math.abs(x0) / 50;
  for (let k = 0; k < 80; k++) {
    const step = base * Math.pow(1.4, k);
    for (const x of [x0 - step, x0 + step]) {
      const fx = g(x);
      if (fx === 0) return x;
      if (Number.isFinite(fx) && Math.sign(fx) !== Math.sign(f0)) return x < x0 ? brent(g, x, x0, fx, f0, tol) : brent(g, x0, x, f0, fx, tol);
    }
  }
  throw new Error(`fzero: no sign change found near ${x0}. Try another starting point or give an interval such as [0, 10].`);
}

function jacobian(F: (x: number[]) => number[], x: number[], fx: number[]): number[][] {
  const cols = x.map((value, j) => {
    const h = 1e-7 * Math.max(1, Math.abs(value));
    const shifted = [...x]; shifted[j] = value + h;
    return F(shifted).map((item, i) => (item - fx[i]) / h);
  });
  return fx.map((_, i) => cols.map((column) => column[i]));
}

function fsolve(f: unknown, start: unknown): unknown {
  const scalar = !Array.isArray(plain(start));
  const fn = resolve(f, 'fsolve', ['x']);
  const F = (x: number[]) => vec(fn(scalar ? x[0] : x), 'fsolve: the function must return numbers; it');
  let x = vec(start, 'fsolve: the starting point');
  let fx = F(x);
  if (fx.length !== x.length) throw new Error(`fsolve: the function returns ${fx.length} values for ${x.length} unknowns; they must match.`);
  const norm = (v: number[]) => Math.max(...v.map(Math.abs));
  for (let iteration = 0; iteration < 200; iteration++) {
    if (norm(fx) < 1e-12) break;
    const step = solveLinear(jacobian(F, x, fx), fx.map((v) => -v));
    let t = 1, next = x, fnext = fx;
    for (let tries = 0; tries < 40; tries++) {
      next = x.map((v, i) => v + t * step[i]);
      fnext = F(next);
      if (norm(fnext) < norm(fx) || !Number.isFinite(norm(fx))) break;
      t /= 2;
    }
    const moved = norm(next.map((v, i) => v - x[i]));
    x = next; fx = fnext;
    if (moved < 1e-14 * Math.max(1, norm(x))) break;
  }
  if (norm(fx) > 1e-8) throw new Error('fsolve: did not converge. Try a different starting point.');
  return scalar ? x[0] : x;
}

/** `solve(f, x0)` finds a root; `solve(A, b)` solves the linear system A x = b. */
function solve(first: unknown, second: unknown, third?: unknown): unknown {
  const a = plain(first);
  if (Array.isArray(a)) {
    const matrix = rows(a, 'solve: A');
    const b = plain(second);
    if (Array.isArray(b) && Array.isArray(b[0])) {
      const columns = rows(b, 'solve: b');
      const solved = columns[0].map((_, c) => solveColumn(matrix, columns.map((row) => row[c])));
      const result = matrix[0].map((_, i) => solved.map((column) => column[i]));
      return result[0].length === 1 ? result.map((row) => row[0]) : result;
    }
    return solveColumn(matrix, vec(b, 'solve: b'));
  }
  return fzero(first, second, third);
}

function solveColumn(a: number[][], b: number[]): number[] {
  if (a.length !== b.length) throw new Error(`solve: A has ${a.length} rows but b has ${b.length} values.`);
  return a.length === a[0].length ? solveLinear(a, b) : lstsq(a, b);
}

// --- Minimisation -----------------------------------------------------------------------------

function fminbnd(f: unknown, lo: unknown, hi: unknown, tolerance?: unknown): number {
  const g = scalarFn(f, 'fminbnd');
  let a = num(lo, 'fminbnd: the lower bound'), b = num(hi, 'fminbnd: the upper bound');
  if (a >= b) throw new Error('fminbnd: the lower bound must be below the upper bound.');
  const tol = tolerance === undefined ? 1e-10 : num(tolerance, 'fminbnd: tolerance');
  const phi = (Math.sqrt(5) - 1) / 2;
  let c = b - phi * (b - a), d = a + phi * (b - a), fc = g(c), fd = g(d);
  for (let i = 0; i < 300 && Math.abs(b - a) > tol; i++) {
    if (fc < fd) { b = d; d = c; fd = fc; c = b - phi * (b - a); fc = g(c); }
    else { a = c; c = d; fc = fd; d = a + phi * (b - a); fd = g(d); }
  }
  return (a + b) / 2;
}

function fminsearch(f: unknown, start: unknown): unknown {
  const scalar = !Array.isArray(plain(start));
  const fn = resolve(f, 'fminsearch', ['x']);
  const cost = (x: number[]) => num(fn(scalar ? x[0] : x), 'fminsearch: the function must return a number; it');
  const x0 = vec(start, 'fminsearch: the starting point');
  const n = x0.length;
  let simplex = [x0, ...x0.map((value, j) => { const p = [...x0]; p[j] = value !== 0 ? value * 1.05 : 0.00025; return p; })];
  let values = simplex.map(cost);
  for (let iteration = 0; iteration < 200 * n + 400; iteration++) {
    const order = values.map((_, i) => i).sort((p, q) => values[p] - values[q]);
    simplex = order.map((i) => simplex[i]); values = order.map((i) => values[i]);
    const spread = Math.max(...simplex.slice(1).map((p) => Math.max(...p.map((v, i) => Math.abs(v - simplex[0][i])))));
    if (spread <= 1e-10 * Math.max(1, ...simplex[0].map(Math.abs)) && Math.abs(values[n] - values[0]) <= 1e-12 * Math.max(1, Math.abs(values[0]))) break;
    const centroid = simplex[0].map((_, i) => simplex.slice(0, n).reduce((sum, p) => sum + p[i], 0) / n);
    const along = (t: number) => centroid.map((v, i) => v + t * (simplex[n][i] - v));
    const reflected = along(-1), fr = cost(reflected);
    if (fr < values[0]) {
      const expanded = along(-2), fe = cost(expanded);
      if (fe < fr) { simplex[n] = expanded; values[n] = fe; } else { simplex[n] = reflected; values[n] = fr; }
    } else if (fr < values[n - 1]) { simplex[n] = reflected; values[n] = fr; }
    else {
      const contracted = fr < values[n] ? along(-0.5) : along(0.5), fc = cost(contracted);
      if (fc < Math.min(fr, values[n])) { simplex[n] = contracted; values[n] = fc; }
      else for (let i = 1; i <= n; i++) { simplex[i] = simplex[i].map((v, k) => simplex[0][k] + 0.5 * (v - simplex[0][k])); values[i] = cost(simplex[i]); }
    }
  }
  const best = values.indexOf(Math.min(...values));
  return scalar ? simplex[best][0] : simplex[best];
}

// --- Curve fitting ----------------------------------------------------------------------------

/** Drops the points where either value is blank (NaN), as measured data often has gaps. */
function pairs(xs: number[], ys: number[]): [number[], number[]] {
  if (xs.length !== ys.length) return [xs, ys];
  const keep = xs.map((value, i) => !Number.isNaN(value) && !Number.isNaN(ys[i]));
  return [xs.filter((_, i) => keep[i]), ys.filter((_, i) => keep[i])];
}

export function polyfit(x: unknown, y: unknown, degree: unknown): number[] {
  const all = [vec(magnitudes(x), 'polyfit: x'), vec(magnitudes(y), 'polyfit: y')];
  const n = num(degree, 'polyfit: the degree');
  if (all[0].length !== all[1].length) throw new Error(`polyfit: x has ${all[0].length} values but y has ${all[1].length}.`);
  const [xs, ys] = pairs(all[0], all[1]);
  if (!Number.isInteger(n) || n < 0) throw new Error('polyfit: the degree must be a whole number of at least 0.');
  if (xs.length <= n) throw new Error(`polyfit: a degree ${n} fit needs at least ${n + 1} points.`);
  return lstsq(xs.map((value) => Array.from({ length: n + 1 }, (_, j) => Math.pow(value, n - j))), ys);
}

function polyval(p: unknown, x: unknown): unknown {
  const coefficients = vec(p, 'polyval: the coefficients');
  return mapDeep(magnitudes(x), (value) => coefficients.reduce((sum, c) => sum * value + c, 0));
}

function polyder(p: unknown): number[] {
  const c = vec(p, 'polyder: the coefficients');
  const n = c.length - 1;
  return n < 1 ? [0] : c.slice(0, n).map((value, i) => value * (n - i));
}

function polyint(p: unknown, constant: unknown = 0): number[] {
  const c = vec(p, 'polyint: the coefficients');
  const n = c.length;
  return [...c.map((value, i) => value / (n - i)), num(constant, 'polyint: the constant')];
}

function roots(p: unknown): unknown[] {
  let c = vec(p, 'roots: the coefficients');
  while (c.length && c[0] === 0) c = c.slice(1);
  let zeros = 0;
  while (c.length && c[c.length - 1] === 0) { c = c.slice(0, -1); zeros++; }
  const result: Array<{ re: number; im: number }> = Array.from({ length: zeros }, () => ({ re: 0, im: 0 }));
  const degree = c.length - 1;
  if (degree >= 1) {
    const monic = c.map((value) => value / c[0]);
    const radius = 1 + Math.max(...monic.slice(1).map(Math.abs));
    let z = Array.from({ length: degree }, (_, k) => ({ re: radius * 0.6 * Math.cos(2 * Math.PI * k / degree + 0.4), im: radius * 0.6 * Math.sin(2 * Math.PI * k / degree + 0.4) }));
    const evaluate = (point: { re: number; im: number }) => monic.reduce((acc, coefficient) => ({ re: acc.re * point.re - acc.im * point.im + coefficient, im: acc.re * point.im + acc.im * point.re }), { re: 0, im: 0 });
    for (let iteration = 0; iteration < 1000; iteration++) {
      let change = 0;
      z = z.map((point, i) => {
        let denominator = { re: 1, im: 0 };
        z.forEach((other, j) => { if (i !== j) { const dr = point.re - other.re, di = point.im - other.im; denominator = { re: denominator.re * dr - denominator.im * di, im: denominator.re * di + denominator.im * dr }; } });
        const value = evaluate(point);
        const scale = denominator.re * denominator.re + denominator.im * denominator.im || 1e-300;
        const step = { re: (value.re * denominator.re + value.im * denominator.im) / scale, im: (value.im * denominator.re - value.re * denominator.im) / scale };
        change = Math.max(change, Math.hypot(step.re, step.im));
        return { re: point.re - step.re, im: point.im - step.im };
      });
      if (change < 1e-14 * radius) break;
    }
    result.push(...z);
  }
  result.sort((p1, p2) => p1.re - p2.re || p1.im - p2.im);
  return result.map(({ re, im }) => (Math.abs(im) <= 1e-9 * Math.max(1, Math.abs(re)) ? (Math.abs(re) < 1e-14 ? 0 : re) : math.complex(re, im)));
}

function evaluateModel(fn: Fn, p: number[], x: number[]): number[] {
  try {
    const whole = flatten(fn(p, x));
    if (whole.length === x.length && whole.every((item) => typeof item === 'number')) return whole as number[];
  } catch { /* fall back to one point at a time */ }
  return x.map((value) => num(fn(p, value), 'lsqcurvefit: the model must return a number; it'));
}

/** Levenberg-Marquardt least squares: `lsqcurvefit(f, p0, x, y)` with a model such as f(p, x) = p[1] * exp(p[2] * x). */
function lsqcurvefit(f: unknown, start: unknown, x: unknown, y: unknown): number[] {
  const fn = resolve(f, 'lsqcurvefit', ['p', 'x']);
  const [xs, ys] = pairs(vec(x, 'lsqcurvefit: x'), vec(y, 'lsqcurvefit: y'));
  if (xs.length !== ys.length) throw new Error(`lsqcurvefit: x has ${xs.length} values but y has ${ys.length}.`);
  let p = vec(start, 'lsqcurvefit: the starting parameters');
  if (xs.length < p.length) throw new Error('lsqcurvefit: there are more parameters than data points.');
  const residuals = (params: number[]) => evaluateModel(fn, params, xs).map((value, i) => ys[i] - value);
  const cost = (r: number[]) => r.reduce((sum, v) => sum + v * v, 0);
  let r = residuals(p), c = cost(r), lambda = 1e-3;
  for (let iteration = 0; iteration < 300; iteration++) {
    const J = p.map((value, j) => {
      const h = 1e-7 * Math.max(1, Math.abs(value));
      const shifted = [...p]; shifted[j] = value + h;
      return residuals(shifted).map((item, i) => (item - r[i]) / h);
    });
    const JtJ = J.map((a) => J.map((b) => a.reduce((sum, v, i) => sum + v * b[i], 0)));
    const g = J.map((a) => a.reduce((sum, v, i) => sum + v * r[i], 0));
    let improved = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      let step: number[];
      try { step = solveLinear(JtJ.map((row, i) => row.map((v, j) => (i === j ? v + lambda * Math.max(v, 1e-12) : v))), g.map((v) => -v)); }
      catch { lambda *= 10; continue; }
      const candidate = p.map((v, i) => v + step[i]);
      const rc = residuals(candidate), cc = cost(rc);
      if (Number.isFinite(cc) && cc < c) {
        const relative = Math.max(...step.map((v, i) => Math.abs(v) / Math.max(1e-12, Math.abs(p[i]))));
        const gain = c - cc;
        p = candidate; r = rc; c = cc; lambda = Math.max(lambda / 10, 1e-12); improved = true;
        if (relative < 1e-12 || gain < 1e-18 * Math.max(1, c)) return p;
        break;
      }
      lambda *= 10;
    }
    if (!improved) break;
  }
  return p;
}

function rsquared(y: unknown, fitted: unknown): number {
  const [ys, fs] = pairs(vec(magnitudes(y), 'rsquared: y'), vec(magnitudes(fitted), 'rsquared: the fitted values'));
  if (ys.length !== fs.length) throw new Error('rsquared: y and the fitted values must have the same length.');
  const mean = ys.reduce((sum, v) => sum + v, 0) / ys.length;
  const residual = ys.reduce((sum, v, i) => sum + (v - fs[i]) ** 2, 0), total = ys.reduce((sum, v) => sum + (v - mean) ** 2, 0);
  return total === 0 ? 1 : 1 - residual / total;
}

// --- Interpolation and integration -------------------------------------------------------------

function interp1(x: unknown, y: unknown, query: unknown, method: unknown = 'linear'): unknown {
  const [xs, ys] = pairs(vec(x, 'interp1: x'), vec(y, 'interp1: y'));
  if (xs.length !== ys.length || xs.length < 2) throw new Error('interp1: x and y need the same length, at least 2.');
  const order = xs.map((_, i) => i).sort((a, b) => xs[a] - xs[b]);
  const sx = order.map((i) => xs[i]), sy = order.map((i) => ys[i]);
  const kind = String(method);
  if (!['linear', 'nearest', 'previous', 'next'].includes(kind)) throw new Error('interp1: the method is linear, nearest, previous or next.');
  return mapDeep(query, (q) => {
    if (!(q >= sx[0] && q <= sx[sx.length - 1])) return Number.NaN;
    let hi = sx.findIndex((value) => value >= q);
    if (hi <= 0) hi = 1;
    const lo = hi - 1;
    if (kind === 'previous') return q === sx[hi] ? sy[hi] : sy[lo];
    if (kind === 'next') return q === sx[lo] ? sy[lo] : sy[hi];
    if (kind === 'nearest') return q - sx[lo] < sx[hi] - q ? sy[lo] : sy[hi];
    return sy[lo] + (sy[hi] - sy[lo]) * (q - sx[lo]) / (sx[hi] - sx[lo]);
  });
}

function trapz(first: unknown, second?: unknown): number {
  const all = vec(second === undefined ? first : second, 'trapz: y');
  const at = second === undefined ? all.map((_, i) => i) : vec(first, 'trapz: x');
  if (at.length !== all.length) throw new Error('trapz: x and y must have the same length.');
  const [x, y] = pairs(at, all);
  let total = 0;
  for (let i = 1; i < y.length; i++) total += (x[i] - x[i - 1]) * (y[i] + y[i - 1]) / 2;
  return total;
}

function cumtrapz(first: unknown, second?: unknown): number[] {
  const y = vec(second === undefined ? first : second, 'cumtrapz: y');
  const x = second === undefined ? y.map((_, i) => i) : vec(first, 'cumtrapz: x');
  if (x.length !== y.length) throw new Error('cumtrapz: x and y must have the same length.');
  const out: number[] = [];
  let total = 0, last = -1;
  for (let i = 0; i < y.length; i++) {
    // A gap stays blank; the area carries on from the point before it.
    if (Number.isNaN(x[i]) || Number.isNaN(y[i])) { out.push(Number.NaN); continue; }
    if (last >= 0) total += (x[i] - x[last]) * (y[i] + y[last]) / 2;
    out.push(total);
    last = i;
  }
  return out;
}

const GK_NODES = [0.991455371120813, 0.949107912342759, 0.864864423359769, 0.741531185599394, 0.586087235467691, 0.405845151377397, 0.207784955007898, 0];
const GK_K = [0.022935322010529, 0.063092092629979, 0.104790010322250, 0.140653259715525, 0.169004726639267, 0.190350578064785, 0.204432940075298, 0.209482141084728];
const GK_G = [0.129484966168870, 0.279705391489277, 0.381830050505119, 0.417959183673469];

function kronrod(g: (x: number) => number, a: number, b: number): { value: number; error: number } {
  const center = (a + b) / 2, half = (b - a) / 2;
  const f0 = g(center);
  let k = f0 * GK_K[7], gauss = f0 * GK_G[3];
  for (let i = 0; i < 7; i++) {
    const dx = half * GK_NODES[i];
    const sum = g(center - dx) + g(center + dx);
    k += GK_K[i] * sum;
    if (i % 2 === 1) gauss += GK_G[(i - 1) / 2] * sum;
  }
  return { value: k * half, error: Math.abs((k - gauss) * half) };
}

function integral(f: unknown, lower: unknown, upper: unknown, tolerance?: unknown): number {
  const g0 = scalarFn(f, 'integral');
  let a = num(lower, 'integral: the lower limit'), b = num(upper, 'integral: the upper limit');
  const tol = tolerance === undefined ? 1e-10 : num(tolerance, 'integral: tolerance');
  if (a === b) return 0;
  let sign = 1;
  if (a > b) { [a, b] = [b, a]; sign = -1; }
  let g = g0, lo = a, hi = b;
  if (a === -Infinity && b === Infinity) { g = (t) => { const d = 1 - t * t; return g0(t / d) * (1 + t * t) / (d * d); }; lo = -1; hi = 1; }
  else if (b === Infinity) { g = (t) => g0(a + t / (1 - t)) / ((1 - t) * (1 - t)); lo = 0; hi = 1; }
  else if (a === -Infinity) { g = (t) => g0(b - (1 - t) / t) / (t * t); lo = 0; hi = 1; }
  const safe = (x: number) => { const v = g(x); return Number.isFinite(v) ? v : 0; };
  const refine = (left: number, right: number, depth: number, budget: number): number => {
    const { value, error } = kronrod(safe, left, right);
    if (error <= Math.max(budget, 1e-14 * Math.abs(value)) || depth > 40) return value;
    const middle = (left + right) / 2;
    return refine(left, middle, depth + 1, budget / 2) + refine(middle, right, depth + 1, budget / 2);
  };
  return sign * refine(lo, hi, 0, tol);
}

export const SOLVER_SCOPE: Record<string, (...args: never[]) => unknown> = {
  fzero, solve, fsolve, fminbnd, fminsearch, polyfit, polyval, polyder, polyint, roots, lsqcurvefit, rsquared, interp1, trapz, cumtrapz, integral,
} as never;

export interface SolverHelp { names: string[]; signature: string; description: string }
export const SOLVER_HELP: SolverHelp[] = [
  { names: ['solve'], signature: 'solve(f, x0)  or  solve(A, b)', description: 'Finds a root of f near x0 (or inside [a, b]), or solves the linear system A x = b. f can be a function or text such as "x^2 = 2".' },
  { names: ['fzero'], signature: 'fzero(f, x0)  or  fzero(f, [a, b])', description: 'A root of f. With one starting value it searches outward for a sign change, then refines with Brent\'s method.' },
  { names: ['fsolve'], signature: 'fsolve(F, x0)', description: 'Solves F(x) = 0 for several unknowns. F takes a vector and returns a vector, for example F(x) = [x[1]^2 + x[2]^2 - 1, x[1] - x[2]].' },
  { names: ['fminbnd'], signature: 'fminbnd(f, a, b)', description: 'The x between a and b where f is smallest.' },
  { names: ['fminsearch'], signature: 'fminsearch(f, x0)', description: 'Minimises f starting from x0 (a number or a vector) with the Nelder-Mead method.' },
  { names: ['polyfit'], signature: 'polyfit(x, y, n)', description: 'Least-squares polynomial of degree n; returns coefficients, highest power first.' },
  { names: ['polyval'], signature: 'polyval(p, x)', description: 'Evaluates the polynomial with coefficients p at x (a number or a vector).' },
  { names: ['polyder'], signature: 'polyder(p)', description: 'Coefficients of the derivative of a polynomial.' },
  { names: ['polyint'], signature: 'polyint(p, c)', description: 'Coefficients of the integral of a polynomial, with constant c (default 0).' },
  { names: ['roots'], signature: 'roots(p)', description: 'All roots of a polynomial, real or complex.' },
  { names: ['lsqcurvefit'], signature: 'lsqcurvefit(f, p0, x, y)', description: 'Fits parameters p so f(p, x) matches y in the least-squares sense (Levenberg-Marquardt), for example f(p, x) = p[1] * exp(p[2] * x).' },
  { names: ['rsquared'], signature: 'rsquared(y, fitted)', description: 'Coefficient of determination of a fit.' },
  { names: ['interp1'], signature: 'interp1(x, y, xq, method)', description: 'Interpolates y at xq. Method is linear (default), nearest, previous or next; values outside x give NaN.' },
  { names: ['trapz'], signature: 'trapz(y)  or  trapz(x, y)', description: 'Area under a curve by the trapezoid rule.' },
  { names: ['cumtrapz'], signature: 'cumtrapz(x, y)', description: 'Running area under a curve (trapezoid rule).' },
  { names: ['integral'], signature: 'integral(f, a, b)', description: 'Definite integral of f from a to b (adaptive Gauss-Kronrod). The limits may be Infinity or -Infinity.' },
];
