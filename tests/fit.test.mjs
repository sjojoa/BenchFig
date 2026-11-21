import test from 'node:test';
import assert from 'node:assert/strict';
import { fitCurve } from '../app/src/domain/stats/fit.ts';

// Reference values from R 4: nls() on the same model (Prism's log(agonist) vs. response) and lm().
const close = (actual, expected, tolerance = 1e-4) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} ≉ ${expected}`);
const dose = [0.001, 0.01, 0.1, 1, 10, 100, 1000].flatMap(x => [x, x]), response = [3, 1, 6, 4, 16, 13, 48, 53, 84, 87, 96, 93, 97, 99];
const value = (fit, name) => fit.parameters.find(p => p.name === name);

test('4PL matches R nls estimates, standard errors and the logEC50 interval', () => {
  const fit = fitCurve('4pl', dose, response);
  close(value(fit, 'Bottom').value, 2.1217062); close(value(fit, 'Top').value, 97.532287); close(value(fit, 'logEC50').value, -0.01270584, 1e-3); close(value(fit, 'HillSlope').value, 0.82299258);
  close(value(fit, 'Bottom').se, 1.1157731, 1e-3); close(value(fit, 'HillSlope').se, 0.05083727, 1e-3); close(value(fit, 'logEC50').se, 0.03374524, 1e-3);
  close(value(fit, 'logEC50').ciLow, -0.08789492, 1e-3); close(value(fit, 'logEC50').ciHigh, 0.06248324, 1e-3);
  close(value(fit, 'EC50').value, 10 ** -0.01270584, 1e-3);
  // Standard curve: a response read back gives the concentration that produced it.
  close(fit.inverse(fit.predict(3.7)), 3.7, 1e-6);
  assert.equal(fit.inverse(200), null, 'a response above Top has no concentration');
});

test('3PL, linear and quadratic fits match R', () => {
  const three = fitCurve('3pl', dose, response);
  close(value(three, 'Bottom').value, 3.8330616); close(value(three, 'Top').value, 95.840469); close(value(three, 'logEC50').value, -0.01234528, 1e-3);
  const x = [1, 2, 3, 4, 5, 6], y = [2.1, 3.9, 6.2, 7.8, 10.1, 12.2];
  const line = fitCurve('linear', x, y);
  close(value(line, 'Intercept').value, -0.02); close(value(line, 'Slope').value, 2.02); close(line.r2, 0.9982107);
  close(line.inverse(line.predict(4.5)), 4.5);
  const quad = fitCurve('poly2', x, y);
  close(quad.parameters[0].value, 0.23); close(quad.parameters[1].value, 1.8325); close(quad.parameters[2].value, 0.02678571);
});

test('fits refuse data they cannot handle', () => {
  assert.match(fitCurve('4pl', [0, 1, 2, 3, 4], [1, 2, 3, 4, 5]).reason, /above zero/);
  assert.match(fitCurve('linear', [1, 2], [1, 2]).reason, /more than 2 points/);
});
