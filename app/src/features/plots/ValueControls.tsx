import { useState } from 'react';
import type { PlotSpec, ValueTransform } from '../../domain/plots/spec';
import { dataText as d, type Locale } from '../../i18n/messages';
import type { PlotGroupSummary } from './ColumnSummary';

const KINDS = ['log10', 'log2', 'ln', 'percent-control', 'minmax', 'zscore'] as const;
const CATEGORY_TYPES: readonly PlotSpec['type'][] = ['bar', 'grouped-bar', 'stacked-bar', 'box', 'violin', 'dot-bar', 'dot-column', 'grouped-dot-bar', 'cleveland', 'heatmap'];

/** Value transforms (applied in order) and the order of groups along a category axis. */
export function ValueControls({ spec, groups, locale, update }: {
  spec: PlotSpec; groups: PlotGroupSummary[]; locale: Locale; update: (patch: Partial<PlotSpec>) => void;
}) {
  const [adding, setAdding] = useState('');
  const transforms = spec.transforms ?? [], levels = [...new Set(groups.map(group => group.level))];
  const setTransforms = (next: ValueTransform[]) => update({ transforms: next.length ? next : undefined, result: null });
  const add = (kind: string) => {
    setAdding('');
    if (!kind || transforms.length >= 5) return;
    setTransforms([...transforms, kind === 'percent-control' ? { kind, control: levels[0] ?? 'Control' } : { kind: kind as Exclude<ValueTransform['kind'], 'percent-control'> }]);
  };
  const order = spec.order ?? { sort: 'original' as const };
  const custom = [...(order.custom ?? []).filter(level => levels.includes(level)), ...levels.filter(level => !order.custom?.includes(level))];
  const move = (index: number, step: -1 | 1) => {
    const next = [...custom]; [next[index], next[index + step]] = [next[index + step]!, next[index]!];
    update({ order: { sort: 'custom', custom: next } });
  };
  return <>
    <fieldset className="plot-value-transforms"><legend>{d(locale, 'valueTransforms')}</legend>
      <p className="plot-analysis-note">{d(locale, 'transformHint')}</p>
      <ol>{transforms.map((transform, index) => <li key={index}>
        <span>{transform.kind === 'log10' ? 'log10' : d(locale, transform.kind)}</span>
        {transform.kind === 'percent-control' && <select aria-label={d(locale, 'control')} value={transform.control}
          onChange={event => setTransforms(transforms.map((item, at) => at === index ? { kind: 'percent-control', control: event.target.value } : item))}>
          {[...new Set([transform.control, ...levels])].map(level => <option key={level} value={level}>{level}</option>)}
        </select>}
        <button type="button" aria-label={d(locale, 'removeTransform')} onClick={() => setTransforms(transforms.filter((_, at) => at !== index))}>×</button>
      </li>)}</ol>
      {transforms.length < 5 && <label>{d(locale, 'addTransform')}<select aria-label={d(locale, 'addTransform')} value={adding} onChange={event => add(event.target.value)}>
        <option value="">—</option>{KINDS.filter(kind => kind !== 'percent-control' || CATEGORY_TYPES.includes(spec.type)).map(kind => <option key={kind} value={kind}>{kind === 'log10' ? 'log10' : d(locale, kind)}</option>)}
      </select></label>}
    </fieldset>
    {CATEGORY_TYPES.includes(spec.type) && <fieldset className="plot-group-order"><legend>{d(locale, 'groupOrder')}</legend>
      <select aria-label={d(locale, 'groupOrder')} value={order.sort} onChange={event => update({ order: event.target.value === 'original' ? undefined
        : { sort: event.target.value as NonNullable<PlotSpec['order']>['sort'], ...(event.target.value === 'custom' ? { custom } : {}) } })}>
        {(['original', 'alphabetical', 'median', 'custom'] as const).map(sort => <option key={sort} value={sort}>{d(locale, sort === 'original' ? 'dataOrder' : sort)}</option>)}
      </select>
      {order.sort === 'custom' && <ol>{custom.map((level, index) => <li key={level}><span>{level}</span>
        <button type="button" aria-label={`${d(locale, 'moveUp')}: ${level}`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
        <button type="button" aria-label={`${d(locale, 'moveDown')}: ${level}`} disabled={index === custom.length - 1} onClick={() => move(index, 1)}>↓</button>
      </li>)}</ol>}
    </fieldset>}
  </>;
}
