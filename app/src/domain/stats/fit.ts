import { tCritical } from './distributions';

// Least-squares curve fits for scatter and line plots. Logistic models use X on a log10 scale
// (Prism's "log(agonist) vs. response"), so EC50 is reported in the units of X.

export type FitModel = 'linear' | 'poly2' | 'poly3' | '3pl' | '4pl';
export interface FitParameter { name: string; value: number; se: number | null; ciLow: number | null; ciHigh: number | null }
export interface FitResult { model: FitModel; parameters: FitParameter[]; r2: number; n: number; df: number; predict: (x: number) => number; inverse: (y: number) => number | null; reason: string | null }

/** Solves A·x = b by Gaussian elimination with partial pivoting; null when singular. */
function solve(a: number[][], b: number[]): number[] | null {
  const n = b.length, m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(m[row]![col]!) > Math.abs(m[pivot]![col]!)) pivot = row;
    if (Math.abs(m[pivot]![col]!) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    for (let row = 0; row < n; row++) if (row !== col) {
      const factor = m[row]![col]! / m[col]![col]!;
      for (let k = col; k <= n; k++) m[row]![k]! -= factor * m[col]![k]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}

function invert(a: number[][]): number[][] | null {
  const columns = a.map((_, i) => solve(a, a.map((__, j) => (i === j ? 1 : 0))));
  return columns.some(column => !column) ? null : a.map((_, row) => columns.map(column => column![row]!));
}

// Gauss–Newton with Levenberg–Marquardt damping. `jacobian` returns d(model)/d(parameter) at x.
function leastSquares(xs: number[], ys: number[], start: number[], model: (p: number[], x: number) => number, jacobian: (p: number[], x: number) => number[]) {
  let p = [...start], lambda = 1e-3;
  const sse = (q: number[]) => xs.reduce((sum, x, i) => sum + (ys[i]! - model(q, x)) ** 2, 0);
  let current = sse(p);
  for (let iteration = 0; iteration < 500; iteration++) {
    const jtj = p.map(() => p.map(() => 0)), jtr = p.map(() => 0);
    xs.forEach((x, i) => {
      const j = jacobian(p, x), r = ys[i]! - model(p, x);
      j.forEach((a, row) => { jtr[row]! += a * r; j.forEach((b, col) => { jtj[row]![col]! += a * b; }); });
    });
    const step = solve(jtj.map((row, i) => row.map((value, k) => (i === k ? value * (1 + lambda) : value))), jtr);
    if (!step) { lambda *= 10; continue; }
    const next = p.map((value, i) => value + step[i]!), nextSse = sse(next);
    if (nextSse < current) {
      const done = Math.abs(current - nextSse) <= 1e-12 * Math.max(1, current);
      p = next; current = nextSse; lambda = Math.max(lambda / 10, 1e-12);
      if (done) break;
    } else if ((lambda *= 10) > 1e12) break;
  }
  const jtj = p.map(() => p.map(() => 0));
  xs.forEach(x => { const j = jacobian(p, x); j.forEach((a, row) => j.forEach((b, col) => { jtj[row]![col]! += a * b; })); });
  return { p, sse: current, covariance: invert(jtj) };
}

function parameters(names: string[], values: number[], covariance: number[][] | null, sse: number, df: number): FitParameter[] {
  const variance = df > 0 ? sse / df : NaN, t = df > 0 ? tCritical(df) : NaN;
  return names.map((name, i) => {
    const se = covariance && Number.isFinite(variance) ? Math.sqrt(Math.max(0, covariance[i]![i]! * variance)) : null;
    return { name, value: values[i]!, se, ciLow: se === null ? null : values[i]! - t * se, ciHigh: se === null ? null : values[i]! + t * se };
  });
}

// Solves predict(x) = y for x by bisection on the fitted X range.
function bisect(predict: (x: number) => number, y: number, low: number, high: number) {
  const f = (x: number) => predict(x) - y;
  if (f(low) * f(high) > 0) return null;
  for (let i = 0; i < 200; i++) { const mid = (low + high) / 2; if (f(low) * f(mid) <= 0) high = mid; else low = mid; }
  return (low + high) / 2;
}

/** Fits `model` to the points; logistic models need every x > 0. */
export function fitCurve(model: FitModel, x: readonly number[], y: readonly number[]): FitResult | { model: FitModel; reason: string } {
  const pairs = x.map((value, i) => [value, y[i]!] as const).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  const logistic = model === '3pl' || model === '4pl', count = { linear: 2, poly2: 3, poly3: 4, '3pl': 3, '4pl': 4 }[model];
  if (logistic && pairs.some(([a]) => a <= 0)) return { model, reason: 'Logistic fits need concentrations above zero (they are fitted on log10 X).' };
  if (pairs.length <= count) return { model, reason: `This fit needs more than ${count} points.` };
  const xs = pairs.map(([a]) => (logistic ? Math.log10(a) : a)), ys = pairs.map(([, b]) => b), n = xs.length, df = n - count;
  const mean = ys.reduce((a, b) => a + b, 0) / n, sst = ys.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  const [xmin, xmax] = [Math.min(...xs), Math.max(...xs)];
  if (xmin === xmax) return { model, reason: 'All X values are equal.' };

  if (!logistic) {
    const degree = count - 1, power = (v: number, k: number) => v ** k;
    const fit = leastSquares(xs, ys, Array(count).fill(0), (p, v) => p.reduce((sum, c, k) => sum + c * power(v, k), 0), (_, v) => Array.from({ length: count }, (__, k) => power(v, k)));
    const predict = (v: number) => fit.p.reduce((sum, c, k) => sum + c * power(v, k), 0);
    const names = degree === 1 ? ['Intercept', 'Slope'] : ['b0', 'b1', 'b2', 'b3'].slice(0, count);
    return { model, parameters: parameters(names, fit.p, fit.covariance, fit.sse, df), r2: sst ? 1 - fit.sse / sst : 1, n, df, predict,
      inverse: value => degree === 1 ? (fit.p[1] ? (value - fit.p[0]!) / fit.p[1] : null) : bisect(predict, value, xmin, xmax), reason: null };
  }

  // y = Bottom + (Top − Bottom) / (1 + 10^((logEC50 − x)·Hill)); 3PL fixes Hill at 1.
  const sorted = [...xs.keys()].sort((a, b) => xs[a]! - xs[b]!), low = ys[sorted[0]!]!, high = ys[sorted.at(-1)!]!;
  const halfway = (Math.min(...ys) + Math.max(...ys)) / 2, nearest = xs.reduce((best, _value, i) => (Math.abs(ys[i]! - halfway) < Math.abs(ys[best]! - halfway) ? i : best), 0);
  const curve = (b: number, t: number, e: number, h: number, v: number) => b + (t - b) / (1 + 10 ** ((e - v) * h));
  const grad = (b: number, t: number, e: number, h: number, v: number) => {
    const u = 10 ** ((e - v) * h), d = 1 + u, g = (t - b) * u * Math.LN10 / (d * d);
    return [1 - 1 / d, 1 / d, -g * h, -g * (e - v)];
  };
  const four = model === '4pl';
  const start = four ? [low, high, xs[nearest]!, 1] : [low, high, xs[nearest]!];
  const fit = leastSquares(xs, ys, start, (p, v) => curve(p[0]!, p[1]!, p[2]!, four ? p[3]! : 1, v), (p, v) => grad(p[0]!, p[1]!, p[2]!, four ? p[3]! : 1, v).slice(0, four ? 4 : 3));
  const [b, t, e, h = 1] = fit.p as [number, number, number, number?];
  const params = parameters(four ? ['Bottom', 'Top', 'logEC50', 'HillSlope'] : ['Bottom', 'Top', 'logEC50'], fit.p, fit.covariance, fit.sse, df);
  const log = params[2]!;
  params.splice(3, 0, { name: 'EC50', value: 10 ** log.value, se: null, ciLow: log.ciLow === null ? null : 10 ** log.ciLow, ciHigh: log.ciHigh === null ? null : 10 ** log.ciHigh });
  return { model, parameters: params, r2: sst ? 1 - fit.sse / sst : 1, n, df, predict: v => curve(b, t, e, h, Math.log10(v)),
    // Unknowns: only responses strictly between Bottom and Top have a concentration.
    inverse: value => { const ratio = (t - b) / (value - b) - 1; return ratio > 0 && Number.isFinite(ratio) ? 10 ** (e - Math.log10(ratio) / h) : null; },
    reason: Math.abs(h) > 10 ? 'The Hill slope is very steep; check the fit.' : null };
}
