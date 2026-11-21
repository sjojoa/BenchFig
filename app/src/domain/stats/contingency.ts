import { chiSquareSurvival, logGamma } from './distributions';
import { notComputable } from './twoSample';
import type { TestResult } from './schema';

// Tests for count data: a table of counts, rows = groups (x) and columns = outcomes (series).

const total = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0);

function checkTable(table: readonly (readonly number[])[], test: string): TestResult | null {
  if (table.length < 2 || table.some(row => row.length < 2)) return notComputable(test, 'Count tests need at least two groups and two outcomes.');
  if (table.flat().some(count => !Number.isInteger(count) || count < 0)) return notComputable(test, 'Counts must be whole numbers of zero or more.');
  if (table.some(row => total(row) === 0) || table[0]!.some((_, column) => total(table.map(row => row[column]!)) === 0)) return notComputable(test, 'Every group and every outcome needs at least one count.');
  return null;
}

/** Pearson chi-square test of independence, with Yates' continuity correction for 2 × 2 tables (as R's chisq.test). Effect: Cramér's V. */
export function chiSquareTest(table: readonly (readonly number[])[]): TestResult {
  const invalid = checkTable(table, 'Chi-square'); if (invalid) return invalid;
  const rows = table.map(total), columns = table[0]!.map((_, column) => total(table.map(row => row[column]!))), n = total(rows);
  const yates = table.length === 2 && table[0]!.length === 2;
  let statistic = 0, smallExpected = 0;
  table.forEach((row, r) => row.forEach((observed, c) => {
    const expected = rows[r]! * columns[c]! / n;
    if (expected < 5) smallExpected++;
    const difference = yates ? Math.max(0, Math.abs(observed - expected) - 0.5) : observed - expected;
    statistic += difference * difference / expected;
  }));
  const df = (table.length - 1) * (table[0]!.length - 1), cells = table.length * table[0]!.length;
  const cramersV = Math.sqrt(statistic / (n * Math.min(table.length - 1, table[0]!.length - 1)));
  return { test: 'Chi-square', statistic, df, p: chiSquareSurvival(statistic, df), effect: cramersV,
    method: yates ? 'Pearson, Yates continuity correction' : 'Pearson',
    reason: smallExpected / cells > 0.2 ? 'More than 20% of expected counts are below 5; consider Fisher’s exact test.' : null };
}

/** Fisher's exact test for a 2 × 2 table, two-sided as R's fisher.test. Effect: sample odds ratio with a Woolf 95% CI. */
export function fisherExact(table: readonly (readonly number[])[]): TestResult {
  const invalid = checkTable(table, 'Fisher exact'); if (invalid) return invalid;
  if (table.length !== 2 || table[0]!.length !== 2) return notComputable('Fisher exact', 'Fisher’s exact test here supports 2 × 2 tables; use chi-square for larger tables.');
  const [[a, b], [c, d]] = table as [[number, number], [number, number]];
  const row1 = a + b, column1 = a + c, n = a + b + c + d;
  const logChoose = (k: number, r: number) => logGamma(k + 1) - logGamma(r + 1) - logGamma(k - r + 1);
  const probability = (x: number) => Math.exp(logChoose(column1, x) + logChoose(n - column1, row1 - x) - logChoose(n, row1));
  const observed = probability(a);
  let p = 0;
  for (let x = Math.max(0, row1 + column1 - n); x <= Math.min(row1, column1); x++) {
    const px = probability(x);
    if (px <= observed * (1 + 1e-7)) p += px;
  }
  // Haldane–Anscombe 0.5 correction when a cell is zero, so the odds ratio and its interval stay finite.
  const [ca, cb, cc, cd] = [a, b, c, d].some(value => value === 0) ? [a + .5, b + .5, c + .5, d + .5] : [a, b, c, d];
  const odds = ca * cd / (cb * cc), se = Math.sqrt(1 / ca + 1 / cb + 1 / cc + 1 / cd);
  return { test: 'Fisher exact', statistic: null, df: null, p: Math.min(1, p), effect: odds,
    ciLow: Math.exp(Math.log(odds) - 1.959963984540054 * se), ciHigh: Math.exp(Math.log(odds) + 1.959963984540054 * se),
    method: 'two-sided; sample odds ratio, Woolf 95% CI', reason: null };
}
