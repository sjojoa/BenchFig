// Shared fixtures for the command registry tests.
export const state = (overrides = {}) => ({ view: 'editor', busy: false, blockingDialog: false, selection: null, canUndo: false, canRedo: false, ...overrides });
const one = { count: 1, kind: 'rect', locked: false };

export const FIXTURES = {
  'no selection': state(),
  'one object': state({ selection: one }),
  'a locked object': state({ selection: { ...one, locked: true } }),
  'a group': state({ selection: { count: 1, kind: 'group', locked: false } }),
  'a multi-selection': state({ selection: { count: 3, kind: 'mixed', locked: false } }),
  busy: state({ busy: true, selection: one, canUndo: true, canRedo: true }),
  'a blocking dialog': state({ busy: true, blockingDialog: true, selection: one, canUndo: true }),
  // The palette is its own invocation context, not a blocking dialog, so the figure is not busy.
  'the palette open': state({ selection: one, canUndo: true }),
  home: state({ view: 'home' }),
};

/** A context whose every operation, and every editor operation, is recorded. */
export function recorder({ editor: withEditor = true } = {}) {
  const calls = [];
  const record = name => (...args) => { calls.push([name, ...args]); };
  const editor = new Proxy({}, { get: (_, name) => typeof name === 'string' ? record('editor.' + name) : undefined });
  const context = new Proxy({ editor: () => withEditor ? editor : null, onError: record('onError'), nudgeStep: () => 1 }, {
    get: (target, name) => name in target ? target[name] : typeof name === 'string' ? record(name) : undefined,
  });
  return { calls, context };
}

const box = object => ({ left: object.x - object.width * object.scaleX / 2, top: object.y - object.height * object.scaleY / 2,
  width: object.width * object.scaleX, height: object.height * object.scaleY });

/**
 * A model of the editor over the project JSON, so registry dispatch, history labels and undo can be
 * checked without a canvas. Each successful step command produces exactly one history step.
 */
export class ModelEditor {
  constructor(project, layout) { this.project = structuredClone(project); this.selected = []; this.clipboard = []; this.style = null; this.key = null; this.next = 1; this.layout = layout; }
  id() { return 'model-' + this.next++; }
  objects() { return this.project.objects; }
  chosen() { return this.objects().filter(object => this.selected.includes(object.id)); }
  selection() {
    const chosen = this.chosen();
    if (!chosen.length) return null;
    const kinds = new Set(chosen.map(object => object.kind));
    return { count: chosen.length, kind: kinds.size === 1 ? chosen[0].kind : 'mixed', locked: chosen.every(object => object.locked) };
  }
  add(kind, extra = {}) {
    const object = { id: this.id(), name: kind, kind, x: 400, y: 300, width: 120, height: 80, scaleX: 1, scaleY: 1, angle: 0,
      opacity: 1, visible: true, locked: false, fill: '#dff4f5', stroke: '#066f79', strokeWidth: 2, ...extra };
    this.objects().push(object);
    this.selected = [object.id];
  }
  addText() { this.add('text', { text: 'Scientific label', fontFamily: 'IBM Plex Sans', fontSize: 30, fontWeight: 'normal', textAlign: 'left' }); }
  addRect() { this.add('rect'); }
  addEllipse() { this.add('ellipse'); }
  addArrow() { this.add('line', { name: 'Arrow', points: [-60, 0, 60, 0], fill: null, ends: { start: 'none', end: 'arrow', scale: 1 } }); }
  addLine(kind = 'line') { this.add(kind, { points: [-60, 0, 60, 0], fill: null }); }
  async addShape(shapeId) { this.add('shape', { shapeId, adjustment: 0.4, label: '' }); }
  async addScientificElement(kind) { this.add('rect', { name: kind }); }
  copy() { this.clipboard = structuredClone(this.chosen()); }
  async paste() {
    if (!this.clipboard.length) return;
    const renew = object => ({ ...object, id: this.id(), ...(object.children ? { children: object.children.map(renew) } : {}) });
    const copies = this.clipboard.map(object => ({ ...renew(structuredClone(object)), x: object.x + 18, y: object.y + 18 }));
    this.objects().push(...copies);
    this.selected = copies.map(object => object.id);
  }
  async duplicate() { this.copy(); await this.paste(); }
  async pasteInPlace(position) {
    if (!this.clipboard.length) return;
    const renew = object => ({ ...object, id: this.id(), ...(object.children ? { children: object.children.map(renew) } : {}) });
    const copies = this.clipboard.map(object => renew(structuredClone(object)));
    const indices = this.selected.map(id => this.objects().findIndex(object => object.id === id)).filter(index => index >= 0);
    const at = position === 'front' && indices.length ? Math.max(...indices) + 1 : position === 'behind' && indices.length ? Math.min(...indices) : this.objects().length;
    this.objects().splice(at, 0, ...copies);
    this.selected = copies.map(object => object.id);
  }
  enterSelectedGroup() {
    const [object] = this.chosen();
    if (this.chosen().length !== 1 || object.kind !== 'group') return false;
    this.isolated = [...(this.isolated ?? []), object.id];
    return true;
  }
  // Components and repeats in the model: one step each, on the selected top-level object.
  async makeComponentFromSelection() {
    const [object] = this.chosen();
    if (this.chosen().length !== 1) return false;
    this.project.components = [...(this.project.components ?? []), { id: 'model-component-' + this.next, name: object.name, naturalSize: { width: object.width, height: object.height }, object: { ...structuredClone(object), x: 0, y: 0 } }];
    // The instance keeps only the common fields, as the real editor's instance does (a line's points go with its definition).
    for (const key of Object.keys(object)) if (!['id', 'name', 'x', 'y', 'width', 'height', 'scaleX', 'scaleY', 'angle', 'opacity', 'visible', 'locked', 'fill', 'stroke', 'strokeWidth'].includes(key)) delete object[key];
    Object.assign(object, { kind: 'component', componentId: this.project.components.at(-1).id, tint: null });
    return true;
  }
  async insertComponent(id) { this.add('component', { componentId: id, tint: null, fill: null }); return true; }
  async makeRepeatFromSelection(kind) {
    const [object] = this.chosen();
    if (this.chosen().length !== 1) return false;
    const source = { ...structuredClone(object), x: 0, y: 0 };
    for (const key of Object.keys(object)) if (!['id', 'name', 'x', 'y', 'width', 'height', 'scaleX', 'scaleY', 'angle', 'opacity', 'visible', 'locked'].includes(key)) delete object[key];
    Object.assign(object, { kind: 'repeat', fill: null, stroke: null, strokeWidth: 0, source,
      arrangement: kind === 'grid' ? { kind, rows: 3, columns: 3, spacingX: 50, spacingY: 50 } : kind === 'radial' ? { kind, count: 8, radius: 60, startAngle: 0, endAngle: 360 } : { kind, count: 5, spacingX: 50, spacingY: 0 } });
    return true;
  }
  async setRepeatArrangement(arrangement) { const [object] = this.chosen(); if (object?.kind !== 'repeat') return false; object.arrangement = structuredClone(arrangement); return true; }
  async expandSelection() {
    const [object] = this.chosen();
    if (!object || (object.kind !== 'component' && object.kind !== 'repeat')) return false;
    const child = object.kind === 'repeat' ? object.source : this.project.components.find(item => item.id === object.componentId).object;
    for (const key of ['componentId', 'tint', 'source', 'arrangement']) delete object[key];
    Object.assign(object, { kind: 'group', id: this.id(), children: [{ ...structuredClone(child), id: this.id() }] });
    this.selected = [object.id];
    return true;
  }
  exitGroup(all = false) {
    if (!this.isolated?.length) return false;
    this.isolated = all ? [] : this.isolated.slice(0, -1);
    return true;
  }
  deleteSelection() { this.project.objects = this.objects().filter(object => !this.selected.includes(object.id)); this.selected = []; }
  group() {
    const children = this.chosen();
    if (children.length < 2) return;
    const group = { id: this.id(), name: 'Group', kind: 'group', x: 400, y: 300, width: 200, height: 200, scaleX: 1, scaleY: 1, angle: 0,
      opacity: 1, visible: true, locked: false, fill: null, stroke: null, strokeWidth: 0, children };
    this.project.objects = [...this.objects().filter(object => !this.selected.includes(object.id)), group];
    this.selected = [group.id];
  }
  ungroup() {
    const group = this.objects().find(object => object.kind === 'group' && this.selected.includes(object.id));
    if (!group) return;
    this.project.objects = this.objects().flatMap(object => object === group ? group.children : [object]);
    this.selected = group.children.map(object => object.id);
  }
  arrange(action) {
    const objects = this.objects(), index = objects.findIndex(object => this.selected.includes(object.id));
    if (index < 0) return;
    const [object] = objects.splice(index, 1);
    const target = action === 'front' ? objects.length : action === 'back' ? 0
      : Math.max(0, Math.min(objects.length, index + (action === 'forward' ? 1 : -1)));
    objects.splice(target, 0, object);
  }
  nudgeSelection(x, y) { for (const object of this.chosen()) { object.x += x; object.y += y; } }
  setTitle(title) { this.project.metadata.title = title || 'Untitled figure'; }
  setBackground(color) { this.project.document.background = color; }
  cancelGesture() { return false; }
  #move(objects, offsets) {
    if (offsets.every(offset => Math.abs(offset.dx) < 1e-6 && Math.abs(offset.dy) < 1e-6)) return;
    objects.forEach((object, index) => { object.x += offsets[index].dx; object.y += offsets[index].dy; });
  }
  align(mode, { to = 'selection' } = {}) {
    const objects = this.chosen();
    if (!objects.length || (to !== 'page' && objects.length < 2)) return;
    const boxes = objects.map(box), keyIndex = objects.findIndex(object => object.id === this.key);
    if (to === 'key' && keyIndex < 0) return;
    const reference = to === 'page' ? { left: 0, top: 0, width: this.project.document.width, height: this.project.document.height }
      : to === 'key' ? boxes[keyIndex] : this.layout.unionBox(boxes);
    this.#move(objects, this.layout.alignOffsets(boxes, mode, reference));
  }
  distribute(axis, { mode = 'centers', gap } = {}) {
    const objects = this.chosen();
    if (objects.length < (mode === 'gap' ? 2 : 3)) return;
    const anchor = objects.findIndex(object => object.id === this.key);
    this.#move(objects, this.layout.distributeOffsets(objects.map(box), axis, mode, { gap, anchor: anchor >= 0 ? anchor : undefined }));
  }
  setKeyObject(id) { this.key = id && this.selected.length > 1 && this.selected.includes(id) ? id : null; }
  copyStyle() { const [first] = this.chosen(); if (first) this.style = { fill: first.fill, stroke: first.stroke, opacity: first.opacity }; }
  pasteStyle() { if (this.style) for (const object of this.chosen()) this.applyValues(object, object.kind === 'group' ? { opacity: this.style.opacity } : this.style); }
  resetCrop() {}
  flip() {}
  stepFontSize(delta) { for (const object of this.chosen()) if (object.kind === 'text') object.fontSize = Math.min(240, Math.max(6, object.fontSize + delta)); }
  toggleLock() { const lock = this.chosen().some(object => !object.locked); for (const object of this.chosen()) object.locked = lock; if (lock) this.selected = []; }
  applyValues(object, values) {
    // Recolouring a drawing records the modification in its asset's provenance, as the editor does.
    if (object.kind === 'svg' && (values.fill !== undefined || values.stroke !== undefined)) {
      const asset = this.project.assets.find(item => item.id === object.assetId);
      if (asset) { asset.attribution.modified = true; asset.attribution.modificationNotes = 'Visual style adjusted.'; asset.verified = false; }
    }
    for (const [key, value] of Object.entries(values)) {
      if (['fill', 'stroke', 'opacity', 'strokeWidth', 'name', 'angle'].includes(key) && value !== undefined) object[key] = value;
      if ((key === 'x' || key === 'y') && value !== undefined) object[key] = value;
      if (key === 'fontSize' && object.kind === 'text') object.fontSize = value;
    }
  }
  updateSelection(values) { for (const object of this.chosen()) this.applyValues(object, values); }
}
