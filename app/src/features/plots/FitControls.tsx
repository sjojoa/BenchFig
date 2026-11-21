import { useState } from 'react';
import type { PlotSpec } from '../../domain/plots/spec';
import type { PlotScene } from '../../domain/plots/scene';
import { dataText as d, type Locale } from '../../i18n/messages';

const MODELS = ['linear', 'poly2', 'poly3', '3pl', '4pl'] as const;
const format = (value: number | null) => value === null || !Number.isFinite(value) ? '—' : Math.abs(value) >= 1e4 || (Math.abs(value) < 1e-3 && value !== 0) ? value.toExponential(3) : String(+value.toPrecision(4));

/** Curve fit choice for scatter and line plots, its parameters, and unknowns read off the curve. */
export function FitControls({ spec, scene, locale, update }: { spec: PlotSpec; scene: PlotScene | null | undefined; locale: Locale; update: (patch: Partial<PlotSpec>) => void }) {
  const [status, setStatus] = useState('');
  const fit = spec.fit, unknowns = scene?.unknowns ?? [];
  const copyUnknowns = () => {
    const rows = [['Row', 'Series', 'Response', 'Interpolated X'], ...unknowns.map(item => [String(item.row), item.series ?? '', String(item.y), item.x === null ? '' : String(item.x)])];
    void navigator.clipboard.writeText(rows.map(row => row.join('\t')).join('\n')).then(() => setStatus(d(locale, 'copied'))).catch(() => setStatus(d(locale, 'error')));
  };
  return <fieldset className="plot-fit"><legend>{d(locale, 'curveFit')}</legend>
    <label>{d(locale, 'fitModel')}<select aria-label={d(locale, 'fitModel')} value={fit?.model ?? ''} onChange={event => update({ fit: event.target.value
      ? { model: event.target.value as NonNullable<PlotSpec['fit']>['model'], logX: fit?.logX ?? (event.target.value === '4pl' || event.target.value === '3pl') } : undefined })}>
      <option value="">{d(locale, 'noFit')}</option>{MODELS.map(model => <option key={model} value={model}>{d(locale, 'fit-' + model)}</option>)}
    </select></label>
    {fit && <>
      <label><input type="checkbox" checked={fit.logX} onChange={event => update({ fit: { ...fit, logX: event.target.checked } })} />{d(locale, 'logXAxis')}</label>
      <p className="plot-analysis-note">{d(locale, 'fitHint')}</p>
      {scene?.fits?.map(item => <table key={item.series} className="plot-fit-table"><caption>{item.series} · n = {item.n} · R² = {format(item.r2)}</caption>
        <thead><tr><th>{d(locale, 'parameter')}</th><th>{d(locale, 'estimate')}</th><th>SE</th><th>95% CI</th></tr></thead>
        <tbody>{item.parameters.map(parameter => <tr key={parameter.name}><td>{parameter.name}</td><td>{format(parameter.value)}</td><td>{format(parameter.se)}</td>
          <td>{parameter.ciLow === null ? '—' : `${format(parameter.ciLow)} – ${format(parameter.ciHigh)}`}</td></tr>)}</tbody>
        {item.reason && <tfoot><tr><td colSpan={4}>{item.reason}</td></tr></tfoot>}
      </table>)}
      {unknowns.length > 0 && <div className="plot-unknowns"><p>{d(locale, 'unknownsHint')}</p>
        <table><thead><tr><th>{d(locale, 'row')}</th><th>{d(locale, 'response')}</th><th>{d(locale, 'interpolatedX')}</th></tr></thead>
          <tbody>{unknowns.slice(0, 50).map(item => <tr key={item.row}><td>{item.row}</td><td>{format(item.y)}</td><td>{item.x === null ? d(locale, 'outsideCurve') : format(item.x)}</td></tr>)}</tbody></table>
        <button type="button" onClick={copyUnknowns}>{d(locale, 'copyUnknowns')}</button>{status && <span role="status">{status}</span>}
      </div>}
    </>}
  </fieldset>;
}
