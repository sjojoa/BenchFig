import test from 'node:test';
import assert from 'node:assert/strict';
import { chiSquareTest, fisherExact } from '../app/src/domain/stats/contingency.ts';

// Reference values from R 4: chisq.test() and fisher.test() on the same tables.
const close = (actual, expected, digits = 6) => assert.ok(Math.abs(actual - expected) < 10 ** -digits, `${actual} ≉ ${expected}`);

test('chi-square matches R, with Yates correction for 2 × 2', () => {
  const twoByTwo = chiSquareTest([[12, 5], [7, 9]]);
  close(twoByTwo.statistic, 1.455996); close(twoByTwo.p, 0.2275682); assert.equal(twoByTwo.df, 1);
  const threeByTwo = chiSquareTest([[20, 15], [30, 25], [10, 40]]);
  close(threeByTwo.statistic, 16.65152, 4); close(threeByTwo.p, 0.0002421974); assert.equal(threeByTwo.df, 2);
  assert.ok(threeByTwo.effect > 0 && threeByTwo.effect < 1, "Cramér's V is between 0 and 1");
});

test("Fisher's exact matches R and refuses tables it does not support", () => {
  close(fisherExact([[3, 1], [1, 3]]).p, 0.4857143);
  close(fisherExact([[12, 5], [7, 9]]).p, 0.1663201);
  const zero = fisherExact([[10, 0], [3, 7]]);
  close(zero.p, 0.003095975);
  assert.ok(Number.isFinite(zero.effect) && zero.ciLow < zero.effect && zero.effect < zero.ciHigh, 'a zero cell still gives a finite odds ratio and interval');
  assert.equal(fisherExact([[1, 2, 3], [4, 5, 6]]).p, null);
  assert.equal(chiSquareTest([[1.5, 2], [3, 4]]).p, null, 'counts must be whole numbers');
  assert.equal(chiSquareTest([[0, 0], [3, 4]]).p, null, 'an empty group cannot be tested');
});
