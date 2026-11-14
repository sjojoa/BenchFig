import { identityTransform, plotTransform, type LinearTransform } from './transform';
import type { OpenBioFigureProject, ProjectObject } from '../project/schema';
import { hasPreparedPlot, rememberPlotScene, type PlotScene } from './scene';
import { preflightValue, INPUT_LIMITS, InputError } from '../security/input';
import { allPlots, walkSemantic, type SemanticVisit } from '../project/semantic';

// The bundled figure faces. `document.fonts.ready` only waits for faces already requested, so they are
// requested explicitly before any text is measured, laid out, cached or drawn with them.
const FIGURE_FONTS = ['400 16px "IBM Plex Sans"', '500 16px "IBM Plex Sans"', '600 16px "IBM Plex Sans"',
  '500 16px "IBM Plex Mono"', '400 16px "STIX Two Text"', '600 16px "STIX Two Text"'];

/** Loads the bundled figure faces (local files only); resolves when they can be measured. */
export async function loadFigureFonts(): Promise<void> {
  const fonts = globalThis.document?.fonts;
  if (!fonts?.load) return;
  await Promise.all(FIGURE_FONTS.map(font => fonts.load(font).catch(() => [])));
  await fonts.ready;
}

export interface PreparedPlot { id: string; scene: PlotScene }
export interface TextMeasurement { id: string; text: string; size: number; width: number }
export interface PreparedProject { project: OpenBioFigureProject; plots: PreparedPlot[] }
/**
 * Requests prepared plots until every text the scenes draw has a loaded-font measurement. The first pass
 * estimates widths; label thinning can then draw other labels once real widths are known, so each further pass
 * measures the texts that newly appear. Measured texts only accumulate, and at most `passes` measured passes run.
 */
export async function prepareWithMeasurements(request: (measurements?: TextMeasurement[]) => Promise<PreparedProject>,
  measure: (project: OpenBioFigureProject, plotId: string, text: string, size: number) => number, passes = 4): Promise<PreparedProject> {
  let prepared = await request();
  const measurements: TextMeasurement[] = [], measured = new Set<string>();
  for (let pass = 0; pass < passes; pass++) {
    const before = measurements.length;
    for (const plot of prepared.plots) for (const primitive of plot.scene.primitives) {
      if (primitive.kind !== 'text') continue;
      const key = JSON.stringify([plot.id, primitive.text, primitive.size]);
      if (measured.has(key)) continue;
      measured.add(key);
      measurements.push({ id: plot.id, text: primitive.text, size: primitive.size, width: measure(prepared.project, plot.id, primitive.text, primitive.size) });
    }
    if (measurements.length === before) return prepared;
    prepared = await request(measurements);
  }
  return prepared;
}
/** Heavy imports and analyses run off-thread; the second pass uses actual loaded-font measurements. */
export async function prepareProjectPlots(project: OpenBioFigureProject | unknown, signal?: AbortSignal): Promise<void> {
  if (typeof Worker === 'undefined' || typeof document === 'undefined') return;
  if (!project || typeof project !== 'object' || !('objects' in project) || !Array.isArray(project.objects)) return;
  // Plots may sit in groups, in component definitions and in repeat sources; all are found before any work.
  const roots = [project.objects, ...('components' in project && Array.isArray(project.components) ? project.components.map(definition => [definition && typeof definition === 'object' && 'object' in definition ? definition.object : null]) : [])];
  const pending: {objects: unknown[]; depth: number}[] = roots.map(objects => ({ objects, depth: 0 })); let found = false, count = 0;
  while (pending.length) { const entry = pending.pop()!; if (entry.depth > INPUT_LIMITS.jsonDepth) throw new InputError('input_complexity', 'Project nesting exceeds the supported limit.'); for (const object of entry.objects) { if (++count > INPUT_LIMITS.objects) throw new InputError('object_limit', 'Project object count exceeds the supported limit.'); if (!object || typeof object !== 'object') continue; if ('kind' in object && object.kind === 'plot') found = true; if ('children' in object && Array.isArray(object.children)) pending.push({objects: object.children, depth: entry.depth + 1}); if ('source' in object && object.source && typeof object.source === 'object') pending.push({objects: [object.source], depth: entry.depth + 1}); } }
  if (!found) return;
  preflightValue(project);
  const candidate = project as OpenBioFigureProject;
  // Cached only when every plot is prepared at every size it is drawn (instances and copies included).
  let cached = true;
  try {
    walkSemantic(candidate.objects, { components: candidate.components ?? [], visit: (object: ProjectObject, context: SemanticVisit) => {
      if (object.kind !== 'plot' || !cached) return;
      const { scaleX, scaleY } = plotTransform(context.parent, object);
      const dataset = candidate.datasets?.find(dataset => dataset.id === object.plot.datasetId), source = candidate.dataSources?.find(source => source.id === dataset?.sourceId);
      cached = hasPreparedPlot(source, dataset, object.plot, object.width * scaleX, object.height * scaleY);
    } }, identityTransform as LinearTransform);
  } catch { cached = false; /* The worker's strict parse reports what is wrong. */ }
  if (cached) return;
  if (signal?.aborted) throw new InputError('plot_cancelled', 'Plot preparation was cancelled.');
  await loadFigureFonts();
  if (signal?.aborted) throw new InputError('plot_cancelled', 'Plot preparation was cancelled.');
  const worker = new Worker(new URL('../../workers/dataWorker.ts', import.meta.url), { type: 'module' });
  try {
    const request = (measurements?: TextMeasurement[]) => new Promise<{ project: OpenBioFigureProject; plots: PreparedPlot[] }>((resolve, reject) => {
      const stop = () => { done(); reject(new InputError('plot_cancelled', 'Plot preparation was cancelled.')); };
      signal?.addEventListener('abort', stop, { once: true });
      const timeout = setTimeout(() => { done(); reject(new InputError('plot_timeout', 'The plot took too long to prepare. Reduce the data.')); }, 60_000);
      const done = () => { clearTimeout(timeout); signal?.removeEventListener('abort', stop); };
      worker.onmessage = event => { done(); if (event.data?.ok) resolve(event.data.value); else reject(new InputError(event.data?.code ?? 'plot_prepare', event.data?.error ?? 'The plot could not be prepared.')); };
      worker.onerror = () => { done(); reject(new InputError('plot_prepare', 'Local plot preparation failed.')); };
      if (signal?.aborted) { stop(); return; }
      worker.postMessage({ kind: 'prepare-project', project, ...(measurements ? { measurements } : {}) });
    });
    let byId: Map<string, Extract<ProjectObject, {kind:'plot'}>> | undefined;
    const plotsOf = (prepared: OpenBioFigureProject) => byId ??= new Map(allPlots(prepared.objects, prepared.components).map(plot => [plot.id, plot]));
    const context = document.createElement('canvas').getContext('2d');
    const final = await prepareWithMeasurements(request, (prepared, id, text, size) => {
      if (!context) return text.length * size * .6;
      context.font = `${size}px ${plotsOf(prepared).get(id)!.plot.appearance.fontFamily}`;
      return context.measureText(text).width;
    });
    const known = plotsOf(final.project);
    final.plots.forEach(plot => { const object = known.get(plot.id)!; const dataset = final.project.datasets.find(dataset => dataset.id === object.plot.datasetId), source = final.project.dataSources.find(source => source.id === dataset?.sourceId); rememberPlotScene(source, dataset, object.plot, plot.scene); });
  } finally { worker.terminate(); }
}
/** Packed revisions are independent. A bad current record must not prevent previous recovery. */
export async function prepareStoredPlots(value: unknown): Promise<void> {
  if (!value || typeof value !== 'object') return;
  const state = value as {version?:number; current?:unknown; previous?:unknown; recent?:{project?:unknown}[]; media?:{id?:string}[]; dataSources?:{id?:string}[]};
  for (const candidate of [state.current, state.previous, ...(Array.isArray(state.recent) ? state.recent.map(item => item?.project) : [])]) {
    let project = candidate;
    if ([3,4].includes(state.version ?? 0) && candidate && typeof candidate === 'object' && 'body' in candidate && candidate.body && typeof candidate.body === 'object') {
      const packed = candidate as {body:object;mediaIds?:string[];dataSourceIds?:string[]};
      project = { ...packed.body, media: state.media?.filter(image => packed.mediaIds?.includes(image.id ?? '')) ?? [], dataSources: state.dataSources?.filter(source => packed.dataSourceIds?.includes(source.id ?? '')) ?? [] };
    }
    try { await prepareProjectPlots(project); } catch { /* The strict revision decoder decides recovery. */ }
  }
}
