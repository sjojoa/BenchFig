import type { StructureSpec } from "../project/schema";
import { InputError } from "../security/input";
import { normalizeHex, oklchToHex } from "../styles/colorFamilies";
import type { Atom, Structure } from "./structure";

// A structure drawn as plain vector shapes, back to front (painter's order), in an orthographic view:
// cartoon (ribbons for helices and strands, a tube for loops), spheres or ball-and-stick. Depth reads as
// fog toward white; ribbons are shaded by how much they face the viewer. One ångström is SCALE units, so
// a structure keeps its true proportions; the drawing is meant to be scaled only as a whole.

export const SCALE = 4;
const OUTLINE = "#1d2327", FOG = "#ffffff";
// ChimeraX's colours: its model and chain palette (tan, sky blue, plum…) and its element colours.
const CHAIN_PALETTE = ["#d2b48c", "#87ceeb", "#dda0dd", "#90ee90", "#fa8072", "#d3d3d3", "#ff1493", "#ffd700", "#1e90ff", "#9370db"];
export const DEFAULT_COLORS: Record<string, string> = {
  single: "#d2b48c", helix: "#ff8c69", sheet: "#87ceeb", coil: "#d3d3d3", ligand: "#d2b48c",
  "element:C": "#d2b48c", "element:N": "#3050f8", "element:O": "#ff0d0d", "element:S": "#ffff30", "element:P": "#ff8000", "element:other": "#ff69b4",
};
const ELEMENT_COLORS: Record<string, string> = { N: "#3050f8", O: "#ff0d0d", S: "#ffff30", P: "#ff8000", Se: "#ffa100", Fe: "#e06633", Zn: "#7d80b0", Mg: "#8aff00", Cl: "#1ff01f", F: "#90e050", Br: "#a62929", Cu: "#c88033", Mn: "#9c7ac7", Ca: "#3dff00", Na: "#ab5cf2", K: "#8f40d4" };
const RADIUS: Record<string, number> = { C: 1.7, N: 1.55, O: 1.52, S: 1.8, P: 1.8, H: 1.1 };
const COVALENT: Record<string, number> = { C: 0.76, N: 0.71, O: 0.66, S: 1.05, P: 1.07 };
/** Shapes one drawing may hold: a little under the imported-SVG budgets (elements, path commands). */
const BUDGET = { elements: 9_000, commands: 95_000, perPath: 20_000 };

export interface Residue { chain: string; seq: number; name: string; atoms: Atom[]; trace: Atom | null; ss: "helix" | "sheet" | "coil"; index: number; count: number }
export interface Op { fill: string | null; stroke: string | null; width: number; d: string; commands: number }
export interface Rendered { svg: string; ops: Op[]; box: { x: number; y: number; width: number; height: number }; commands: number }

type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V): V => { const length = Math.hypot(...a); return length > 1e-9 ? mul(a, 1 / length) : [0, 0, 1]; };
const pos = (atom: Atom): V => [atom.x, atom.y, atom.z];

const isNucleic = (residue: { atoms: Atom[] }) => residue.atoms.some(atom => atom.name === "P") && !residue.atoms.some(atom => atom.name === "CA");

/** Residues in file order; a polymer residue has a trace atom (CA, or P for nucleic acids). */
export function residuesOf(structure: Structure): Residue[] {
  const residues: Residue[] = [];
  const key = (atom: Atom) => `${atom.chain}|${atom.resSeq}|${atom.resName}`;
  const index = new Map<string, Residue>();
  for (const atom of structure.atoms) {
    let residue = index.get(key(atom));
    if (!residue) { residue = { chain: atom.chain, seq: atom.resSeq, name: atom.resName, atoms: [], trace: null, ss: "coil", index: 0, count: 0 }; index.set(key(atom), residue); residues.push(residue); }
    residue.atoms.push(atom);
  }
  const inRange = (ranges: Structure["helices"], residue: Residue) => ranges.some(range => range.chain === residue.chain && residue.seq >= range.from && residue.seq <= range.to);
  const perChain = new Map<string, Residue[]>();
  for (const residue of residues) {
    residue.trace = residue.atoms.find(atom => atom.name === "CA" && atom.element === "C") ?? (isNucleic(residue) ? residue.atoms.find(atom => atom.name === "P")! : null);
    if (residue.trace) {
      residue.ss = inRange(structure.helices, residue) ? "helix" : inRange(structure.sheets, residue) ? "sheet" : "coil";
      const list = perChain.get(residue.chain) ?? [];
      residue.index = list.length;
      list.push(residue);
      perChain.set(residue.chain, list);
    }
  }
  for (const list of perChain.values()) for (const residue of list) residue.count = list.length;
  return residues;
}

export const chainsOf = (structure: Structure) => [...new Set(structure.atoms.map(atom => atom.chain))];

/** The parts the colour scheme colours, each with its key in spec.colors and its colour. */
export function structureParts(structure: Structure, spec: StructureSpec): { key: string; label: string; color: string }[] {
  const pick = (key: string, fallback: string) => normalizeHex(spec.colors[key]) ?? fallback;
  const parts: { key: string; label: string }[] =
    spec.color === "chain" ? chainsOf(structure).map(chain => ({ key: `chain:${chain}`, label: `Chain ${chain}` }))
      : spec.color === "secondary" ? [{ key: "helix", label: "Helix" }, { key: "sheet", label: "Strand" }, { key: "coil", label: "Loop" }]
        : spec.color === "element" ? ["C", "N", "O", "S", "P", "other"].map(element => ({ key: `element:${element}`, label: element === "other" ? "Other elements" : element }))
          : spec.color === "single" ? [{ key: "single", label: "Structure" }] : [];
  if (spec.ligands && spec.color !== "element" && structure.atoms.some(atom => atom.hetero)) parts.push({ key: "ligand", label: "Ligands" });
  return parts.map(part => ({ ...part, color: pick(part.key, defaultColor(structure, part.key)) }));
}

const defaultColor = (structure: Structure, key: string) => key.startsWith("chain:")
  ? CHAIN_PALETTE[chainsOf(structure).indexOf(key.slice(6)) % CHAIN_PALETTE.length]! : DEFAULT_COLORS[key] ?? "#9aa0a6";

/** Highlight lines: "A:20-40 #e4572e", "A:57 #000000" or "20-40 #e4572e" (every chain). */
export function parseHighlights(text: string): { chain: string | null; from: number; to: number; color: string }[] {
  return text.split("\n").map(line => line.trim()).filter(Boolean).slice(0, 64).flatMap(line => {
    const match = /^(?:([A-Za-z0-9]{1,4}):)?\s*(-?\d+)(?:\s*-\s*(-?\d+))?\s+(#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?)$/.exec(line);
    if (!match) return [];
    const from = Number(match[2]), to = match[3] === undefined ? from : Number(match[3]);
    return [{ chain: match[1] ?? null, from: Math.min(from, to), to: Math.max(from, to), color: normalizeHex(match[4])! }];
  });
}

function colorer(structure: Structure, spec: StructureSpec) {
  const colors = Object.fromEntries(structureParts(structure, { ...spec, ligands: true }).map(part => [part.key, part.color]));
  const highlights = parseHighlights(spec.highlights);
  return (residue: Residue, atom: Atom | null): string => {
    const lit = highlights.find(item => (item.chain === null || item.chain === residue.chain) && residue.seq >= item.from && residue.seq <= item.to);
    if (lit) return lit.color;
    const element = atom?.element ?? "C";
    if (spec.color === "element") return colors[`element:${element}`] ?? colors["element:other"]!;
    // Ligands as ChimeraX shows them: carbons in the ligand colour, other atoms by element.
    if (!residue.trace) return element !== "C" && ELEMENT_COLORS[element] ? ELEMENT_COLORS[element]! : colors.ligand!;
    if (spec.color === "chain") return colors[`chain:${residue.chain}`]!;
    if (spec.color === "secondary") return colors[residue.ss]!;
    if (spec.color === "rainbow") return oklchToHex({ l: 0.68, c: 0.16, h: 255 - 225 * (residue.count > 1 ? residue.index / (residue.count - 1) : 0) });
    return colors.single!;
  };
}

// Lighting after ChimeraX's default: a key light from the upper left and in front, ambient fill, a soft
// specular highlight, and depth cueing that fades the back half toward the (white) background.
const LIGHT = norm([-0.35, 0.45, 1]), HALF = norm([LIGHT[0], LIGHT[1], LIGHT[2] + 1]);
/** Brightness and highlight of a surface facing `n` (turned toward the viewer), quantised so shapes share colours. */
export function lighting(n: V): { light: number; gloss: number } {
  const facing: V = n[2] < 0 ? mul(n, -1) : n;
  const light = 0.5 + 0.5 * Math.max(0, dot(facing, LIGHT)), gloss = Math.max(0, dot(facing, HALF)) ** 30 * 0.45;
  return { light: Math.round(light * 16) / 16, gloss: Math.round(gloss * 8) / 8 };
}
const shadeCache = new Map<string, string>();
function shade(color: string, fog: number, light = 1, gloss = 0): string {
  const key = `${color}|${fog}|${light}|${gloss}`;
  let value = shadeCache.get(key);
  if (!value) {
    const mix = (a: string, b: string, t: number) => "#" + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0")).join("");
    value = mix(mix(mix(color, "#000000", 1 - light), "#ffffff", gloss), FOG, fog);
    if (shadeCache.size > 20_000) shadeCache.clear();
    shadeCache.set(key, value);
  }
  return value;
}

/** A rotation that lays the structure's longest axis across the page (principal axes, by Jacobi). */
export function principalRotation(structure: Structure): number[] {
  const atoms = structure.atoms, n = atoms.length;
  const mean = atoms.reduce<V>((sum, atom) => add(sum, pos(atom)), [0, 0, 0]).map(v => v / n) as V;
  const c = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const atom of atoms) { const d = sub(pos(atom), mean); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c[i]![j]! += d[i]! * d[j]!; }
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) {
      off += Math.abs(c[p]![q]!);
      if (Math.abs(c[p]![q]!) < 1e-12) continue;
      const theta = (c[q]![q]! - c[p]![p]!) / (2 * c[p]![q]!), t = Math.sign(theta || 1) / (Math.abs(theta) + Math.hypot(theta, 1));
      const cos = 1 / Math.hypot(t, 1), sin = t * cos;
      for (let k = 0; k < 3; k++) { const a = c[k]![p]!, b = c[k]![q]!; c[k]![p] = cos * a - sin * b; c[k]![q] = sin * a + cos * b; }
      for (let k = 0; k < 3; k++) { const a = c[p]![k]!, b = c[q]![k]!; c[p]![k] = cos * a - sin * b; c[q]![k] = sin * a + cos * b; }
      for (let k = 0; k < 3; k++) { const a = v[k]![p]!, b = v[k]![q]!; v[k]![p] = cos * a - sin * b; v[k]![q] = sin * a + cos * b; }
    }
    if (off < 1e-9) break;
  }
  const order = [0, 1, 2].sort((a, b) => c[b]![b]! - c[a]![a]!);
  const axes = order.map(k => [v[0]![k]!, v[1]![k]!, v[2]![k]!] as V);
  axes[2] = cross(axes[0]!, axes[1]!); // a proper rotation (no mirror image)
  return axes.flat();
}

/** Turns a rotation by a screen drag: dx about the vertical axis, dy about the horizontal one (radians). */
export function turn(rotation: number[], dx: number, dy: number): number[] {
  const [cy, sy, cx, sx] = [Math.cos(dx), Math.sin(dx), Math.cos(dy), Math.sin(dy)];
  const m = [cy, 0, sy, sy * sx, cx, -cy * sx, -sy * cx, sx, cy * cx];
  const out: number[] = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out.push(m[i * 3]! * rotation[j]! + m[i * 3 + 1]! * rotation[3 + j]! + m[i * 3 + 2]! * rotation[6 + j]!);
  // Re-orthonormalise so repeated drags do not shear the view.
  const a = norm(out.slice(0, 3) as V), b = norm(sub(out.slice(3, 6) as V, mul(a, dot(a, out.slice(3, 6) as V))));
  return [...a, ...b, ...cross(a, b)];
}

const f = (value: number) => (Math.round(value * 100) / 100).toString();

interface Item { depth: number; slab: number; layer: number; fill: string | null; stroke: string | null; width: number; d: string; commands: number; unit: number }

/** Draws the structure as SVG with the spec's style, colours, visible chains and view. */
export function renderStructure(structure: Structure, spec: StructureSpec): Rendered {
  const hidden = new Set(spec.hidden);
  const residues = residuesOf(structure).filter(residue => !hidden.has(residue.chain) && (residue.trace || spec.ligands));
  const atoms = residues.flatMap(residue => residue.atoms);
  if (!atoms.length) throw new InputError("structure_empty", "Every chain is hidden. Show at least one chain.");
  const colorOf = colorer(structure, spec);
  const r = spec.rotation;
  const center = atoms.reduce<V>((sum, atom) => add(sum, pos(atom)), [0, 0, 0]).map(v => v / atoms.length) as V;
  const view = (p: V): V => { const d = sub(p, center); return [r[0]! * d[0] + r[1]! * d[1] + r[2]! * d[2], r[3]! * d[0] + r[4]! * d[1] + r[5]! * d[2], r[6]! * d[0] + r[7]! * d[1] + r[8]! * d[2]]; };
  const projected = new Map<Atom, V>(atoms.map(atom => [atom, view(pos(atom))]));
  let zMin = Infinity, zMax = -Infinity;
  for (const p of projected.values()) { zMin = Math.min(zMin, p[2]); zMax = Math.max(zMax, p[2]); }
  // Depth cueing as ChimeraX's: nothing in the front half, then a linear fade toward the background.
  const fogOf = (z: number) => Math.round(Math.max(0, (zMax - z) / Math.max(zMax - zMin, 1e-6) - 0.5) * 2 * 8) / 8 * 0.55;
  const slabOf = (z: number) => Math.floor(z / 2);
  const sx = (p: V) => p[0] * SCALE, sy = (p: V) => -p[1] * SCALE;
  const items: Item[] = [];
  // Thin silhouettes, as ChimeraX draws them.
  const w = spec.outline ? (spec.style === "sticks" ? 0.08 : spec.style === "spheres" ? 0.22 : 0.18) : 0;
  let unit = 0;

  const circle = (p: V, radius: number) => { const x = sx(p), y = sy(p), rr = radius * SCALE; return `M${f(x - rr)} ${f(y)}a${f(rr)} ${f(rr)} 0 1 0 ${f(2 * rr)} 0a${f(rr)} ${f(rr)} 0 1 0 ${f(-2 * rr)} 0Z`; };
  const line = (a: V, b: V) => `M${f(sx(a))} ${f(sy(a))}L${f(sx(b))} ${f(sy(b))}`;
  const push: Push = item => items.push({ ...item, layer: item.layer ?? 0, slab: slabOf(item.depth), unit: item.unit ?? unit++ });
  // A lit sphere: a body in mid tone, a lighter disc toward the light and a small specular spot.
  const ball = (p: V, radius: number, color: string, fog: number, outline: number) => {
    const [x, y] = [p[0], p[1]];
    push({ depth: p[2], fill: shade(color, fog, 0.72), stroke: outline ? OUTLINE : null, width: outline * SCALE, d: circle(p, radius), commands: 4 });
    push({ depth: p[2], layer: 1, fill: shade(color, fog, 0.88), stroke: null, width: 0, d: circle([x - radius * 0.14, y + radius * 0.17, p[2]], radius * 0.72), commands: 4 });
    push({ depth: p[2], layer: 2, fill: shade(color, fog, 1, 0.3), stroke: null, width: 0, d: circle([x - radius * 0.32, y + radius * 0.4, p[2]], radius * 0.2), commands: 4 });
  };

  // Ball-and-stick for these residues' atoms: half-bonds coloured by their atom, then balls.
  const sticks = (list: Residue[], radius: number, bond: number) => {
    const cells = new Map<string, Atom[]>(), cell = (p: V) => p.map(v => Math.floor(v / 2.2)).join(",");
    const members = list.flatMap(residue => residue.atoms.map(atom => ({ atom, residue })));
    for (const { atom } of members) { const key = cell(pos(atom)); const found = cells.get(key) ?? []; found.push(atom); cells.set(key, found); }
    const owner = new Map(members.map(member => [member.atom, member.residue]));
    for (const { atom, residue } of members) {
      const p = pos(atom), [cx, cy, cz] = p.map(v => Math.floor(v / 2.2)) as V;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) for (const other of cells.get(`${cx + i},${cy + j},${cz + k}`) ?? []) {
        if (other === atom) continue;
        const limit = (COVALENT[atom.element] ?? 0.8) + (COVALENT[other.element] ?? 0.8) + 0.45, d = Math.hypot(...sub(pos(other), p));
        if (d > limit || d < 0.4 || owner.get(other)!.chain !== residue.chain) continue;
        const a = projected.get(atom)!, middle = mul(add(a, projected.get(other)!), 0.5), z = (a[2] + middle[2]) / 2;
        const color = colorOf(residue, atom), fog = fogOf(z);
        if (w) push({ depth: z - 0.01, fill: null, stroke: OUTLINE, width: (bond + 2 * w) * SCALE, d: line(a, middle), commands: 2 });
        tube(push, a, middle, z, bond, color, fog);
      }
      const a = projected.get(atom)!;
      ball([a[0], a[1], a[2] + 0.02], radius, colorOf(residue, atom), fogOf(a[2]), w * 0.6);
    }
  };

  const polymer = residues.filter(residue => residue.trace), ligands = residues.filter(residue => !residue.trace);
  if (spec.style === "spheres") {
    // Atom detail up to the budget, else one sphere per residue (still to scale: about a residue's size).
    const coarse = atoms.length * (w ? 16 : 12) > BUDGET.commands;
    const spheres = coarse
      ? residues.map(residue => { const c = residue.atoms.reduce<V>((s, atom) => add(s, projected.get(atom)!), [0, 0, 0]); return { p: mul(c, 1 / residue.atoms.length), radius: isNucleic(residue) ? 3.4 : residue.trace ? 2.9 : 2.2 + Math.cbrt(residue.atoms.length) * 0.4, residue, atom: null as Atom | null }; })
      : residues.flatMap(residue => residue.atoms.map(atom => ({ p: projected.get(atom)!, radius: RADIUS[atom.element] ?? 1.8, residue, atom: atom as Atom | null })));
    if (spheres.length * (w ? 16 : 12) > BUDGET.commands) throw tooLarge();
    // The outline is every sphere a little larger, under all of them: it shows only around the silhouette.
    if (w) for (const sphere of spheres) push({ depth: -Infinity, fill: OUTLINE, stroke: null, width: 0, d: circle(sphere.p, sphere.radius + w * 1.2), commands: 4, unit: -1 });
    for (const sphere of spheres) ball(sphere.p, sphere.radius, colorOf(sphere.residue, sphere.atom), fogOf(sphere.p[2]), 0);
  } else if (spec.style === "sticks") {
    if (atoms.length > 6_000) throw tooLarge();
    sticks(residues, 0.38, 0.32);
  } else {
    cartoon(polymer, view, colorOf, fogOf, push, w, () => unit++);
    if (ligands.length) sticks(ligands, 0.42, 0.36);
  }
  return compose(items, Boolean(w) && spec.style === "cartoon");
}

const tooLarge = () => new InputError("structure_too_large", "This structure has too many parts to draw as vector shapes. Hide some chains or use the cartoon style.");

type Push = (item: Omit<Item, "slab" | "unit" | "layer"> & { unit?: number; layer?: number }) => void;

// A lit tube between two points (a loop or a bond): a darker body, a lighter core and a highlight
// line, both nudged toward the light, so it reads as round.
function tube(push: Push, a: V, b: V, z: number, diameter: number, color: string, fog: number, unit?: number) {
  const S = SCALE, dx = (b[0] - a[0]) * S, dy = -(b[1] - a[1]) * S, length = Math.hypot(dx, dy) || 1;
  let [nx, ny] = [-dy / length, dx / length];
  if (nx * -0.6 + ny * -0.8 < 0) [nx, ny] = [-nx, -ny]; // toward the upper left, where the light is
  const seg = (offset: number) => `M${f(a[0] * S + nx * offset)} ${f(-a[1] * S + ny * offset)}L${f(b[0] * S + nx * offset)} ${f(-b[1] * S + ny * offset)}`;
  push({ depth: z, fill: null, stroke: shade(color, fog, 0.6), width: diameter * S, d: seg(0), commands: 2, unit });
  push({ depth: z, layer: 1, fill: null, stroke: shade(color, fog, 0.92), width: diameter * 0.55 * S, d: seg(diameter * 0.14 * S), commands: 2, unit });
  push({ depth: z, layer: 2, fill: null, stroke: shade(color, fog, 1, 0.45), width: diameter * 0.18 * S, d: seg(diameter * 0.24 * S), commands: 2, unit });
}

// Ribbons for helices and strands (strands end in an arrow), a tube for loops, along a Catmull–Rom spline
// through the trace atoms. With an outline, each helix, strand or short stretch of loop is drawn as one
// unit over its own dark, slightly wider copy, so outlines run around units, not across joints.
function cartoon(polymer: Residue[], view: (p: V) => V, colorOf: (residue: Residue, atom: Atom | null) => string,
  fogOf: (z: number) => number, push: Push, w: number, nextUnit: () => number) {
  const fragments: Residue[][] = [];
  for (const residue of polymer) {
    const last = fragments.at(-1)?.at(-1);
    const gap = !last || last.chain !== residue.chain || Math.hypot(...sub(pos(last.trace!), pos(residue.trace!))) > (isNucleic(residue) ? 8 : 4.6);
    if (gap) fragments.push([residue]); else fragments.at(-1)!.push(residue);
  }
  const total = polymer.length, steps = Math.max(1, Math.min(6, Math.floor(BUDGET.commands / (total * (w ? 22 : 17)))));
  if (total * steps * (w ? 20 : 15) > BUDGET.commands * 1.2) throw tooLarge();
  const S = SCALE;
  for (const fragment of fragments) {
    if (fragment.length < 2) continue;
    const points = fragment.map(residue => view(pos(residue.trace!)));
    const guides = points.map((p, i) => {
      const prev = points[Math.max(0, i - 1)]!, next = points[Math.min(points.length - 1, i + 1)]!;
      return add(sub(prev, p), sub(next, p));
    });
    // The ribbon's width direction at each residue, kept from flipping between neighbours.
    const widths: V[] = [];
    points.forEach((_, i) => {
      const tangent = norm(sub(points[Math.min(points.length - 1, i + 1)]!, points[Math.max(0, i - 1)]!));
      let side = norm(cross(tangent, Math.hypot(...guides[i]!) > 1e-3 ? guides[i]! : [0, 0, 1]));
      if (i && dot(side, widths[i - 1]!) < 0) side = mul(side, -1);
      widths.push(side);
    });
    const spline = (i: number, t: number): V => {
      const p0 = points[Math.max(0, i - 1)]!, p1 = points[i]!, p2 = points[i + 1]!, p3 = points[Math.min(points.length - 1, i + 2)]!;
      const t2 = t * t, t3 = t2 * t;
      return [0, 1, 2].map(k => 0.5 * (2 * p1[k]! + (-p0[k]! + p2[k]!) * t + (2 * p0[k]! - 5 * p1[k]! + 4 * p2[k]! - p3[k]!) * t2 + (-p0[k]! + 3 * p1[k]! - 3 * p2[k]! + p3[k]!) * t3)) as V;
    };
    // Samples along the fragment: position, width direction, owning residue and half-width.
    const samples: { p: V; side: V; residue: Residue; half: number }[] = [];
    for (let i = 0; i < fragment.length - 1; i++) for (let s = 0; s < steps; s++) samples.push(sample(i, s / steps));
    samples.push(sample(fragment.length - 1, 0));
    function sample(i: number, t: number) {
      const p = i < fragment.length - 1 ? spline(i, t) : points[i]!;
      const owner = t < 0.5 || i === fragment.length - 1 ? i : i + 1;
      const side = i < fragment.length - 1 ? norm(add(mul(widths[i]!, 1 - t), mul(widths[i + 1]!, t))) : widths[i]!;
      const residue = fragment[owner]!, next = fragment[owner + 1];
      let half = residue.ss === "helix" ? 1.1 : residue.ss === "sheet" ? 1.0 : 0;
      // A strand ends in an arrowhead over its last residue.
      if (residue.ss === "sheet" && next?.ss !== "sheet") { const along = owner === i ? t + 0.5 : t - 0.5; half = 1.75 * (1 - Math.min(1, Math.max(0, along))); }
      return { p, side, residue, half };
    }
    // Units: a helix or strand, or up to four residues of loop.
    let current = nextUnit(), runStart = 0;
    for (let k = 0; k < samples.length - 1; k++) {
      const a = samples[k]!, b = samples[k + 1]!, residue = a.residue;
      const prev = samples[k - 1]?.residue;
      if (k && (residue.ss !== prev!.ss || (residue.ss === "coil" && residue !== prev && residue.index - runStart >= 4))) { current = nextUnit(); runStart = residue.index; }
      const base = colorOf(residue, residue.trace);
      const z = (a.p[2] + b.p[2]) / 2;
      if (a.half > 0.05 || b.half > 0.05) {
        const [ha, hb] = [Math.max(a.half, 0.05), Math.max(b.half, 0.05)];
        const quad = (from: number, to: number) => {
          let xy = [add(a.p, mul(a.side, ha * to)), add(b.p, mul(b.side, hb * to)), add(b.p, mul(b.side, hb * from)), add(a.p, mul(a.side, ha * from))].map(c => [c[0] * S, -c[1] * S] as [number, number]);
          // One winding for every quad, so quads merged into one path never cancel where they overlap.
          const area = xy.reduce((sum, [x, y], i) => { const [x2, y2] = xy[(i + 1) % 4]!; return sum + x * y2 - x2 * y; }, 0);
          if (area < 0) xy = xy.reverse();
          return `M${xy.map(([x, y]) => `${f(x)} ${f(y)}`).join("L")}Z`;
        };
        const normal = norm(cross(sub(b.p, a.p), a.side)), fog = fogOf(z);
        if (w) push({ depth: z, fill: OUTLINE, stroke: OUTLINE, width: (0.3 + 2 * w) * S, d: quad(-1, 1), commands: 5, unit: -current - 2 });
        // Three strips across the ribbon, the outer two turned 55° about its length: a rounded edge, as ChimeraX's ribbons have.
        for (const [from, to, tilt] of [[-1, -0.45, -1], [-0.45, 0.45, 0], [0.45, 1, 1]] as const) {
          const facing = normal[2] < 0 ? mul(normal, -1) : normal;
          const { light, gloss } = lighting(tilt ? norm(add(mul(facing, Math.cos(0.96)), mul(a.side, tilt * Math.sin(0.96)))) : facing);
          const color = shade(base, fog, light, gloss);
          push({ depth: z, fill: color, stroke: color, width: 0.25 * S, d: quad(from, to), commands: 5, unit: current });
        }
      } else {
        const d = `M${f(a.p[0] * S)} ${f(-a.p[1] * S)}L${f(b.p[0] * S)} ${f(-b.p[1] * S)}`;
        if (w) push({ depth: z, fill: null, stroke: OUTLINE, width: (0.7 + 2 * w) * S, d, commands: 2, unit: -current - 2 });
        tube(push, a.p, b.p, z, 0.7, base, fogOf(z), current);
      }
    }
  }
}

// Orders the items back to front and merges neighbours of one style into one path. Spheres and sticks
// sort by 2 Å depth slab, then style (so a slab's same-coloured shapes share a path); a cartoon with an
// outline sorts whole units by their mean depth, each unit's dark copy (unit -id-2) just before it.
function compose(items: Item[], byUnit: boolean): Rendered {
  const styleKey = (item: Item) => `${item.fill}|${item.stroke}|${item.width}`;
  if (byUnit) {
    const depth = new Map<number, { sum: number; n: number }>();
    for (const item of items) { const id = item.unit < -1 ? -item.unit - 2 : item.unit; const entry = depth.get(id) ?? { sum: 0, n: 0 }; entry.sum += item.depth; entry.n++; depth.set(id, entry); }
    const mean = (item: Item) => { const id = item.unit < -1 ? -item.unit - 2 : item.unit; const entry = depth.get(id)!; return entry.sum / entry.n; };
    const decorated = items.map(item => ({ item, mean: mean(item), under: item.unit < -1 ? 0 : 1, id: item.unit < -1 ? -item.unit - 2 : item.unit }));
    decorated.sort((a, b) => a.mean - b.mean || a.id - b.id || a.under - b.under || a.item.layer - b.item.layer || a.item.depth - b.item.depth);
    items = decorated.map(entry => entry.item);
  } else items.sort((a, b) => (a.depth === -Infinity ? -1 : 0) - (b.depth === -Infinity ? -1 : 0) || a.slab - b.slab || a.layer - b.layer || (styleKey(a) < styleKey(b) ? -1 : styleKey(a) > styleKey(b) ? 1 : 0) || a.depth - b.depth);
  const ops: Op[] = [];
  let commands = 0;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const item of items) {
    const last = ops.at(-1);
    if (last && last.fill === item.fill && last.stroke === item.stroke && last.width === item.width && last.commands + item.commands <= BUDGET.perPath) { last.d += item.d; last.commands += item.commands; }
    else ops.push({ fill: item.fill, stroke: item.stroke, width: item.width, d: item.d, commands: item.commands });
    commands += item.commands;
    const numbers = item.d.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
    // Bounds from the path's points; arcs ("a r r 0 1 0 2r 0") are spheres whose box is centre ± r.
    if (item.d.includes("a")) {
      const [x, y, rr] = [numbers[0]!, numbers[1]!, numbers[2]!];
      minX = Math.min(minX, x); maxX = Math.max(maxX, x + 2 * rr); minY = Math.min(minY, y - rr); maxY = Math.max(maxY, y + rr);
    } else for (let i = 0; i + 1 < numbers.length; i += 2) {
      const pad = item.width / 2;
      minX = Math.min(minX, numbers[i]! - pad); maxX = Math.max(maxX, numbers[i]! + pad); minY = Math.min(minY, numbers[i + 1]! - pad); maxY = Math.max(maxY, numbers[i + 1]! + pad);
    }
  }
  if (ops.length > BUDGET.elements || commands > BUDGET.commands) throw tooLarge();
  const margin = 2, box = { x: Math.floor(minX - margin), y: Math.floor(minY - margin), width: Math.ceil(maxX - minX + 2 * margin), height: Math.ceil(maxY - minY + 2 * margin) };
  const paths = ops.map(op => `<path d="${op.d}" fill="${op.fill ?? "none"}"${op.stroke ? ` stroke="${op.stroke}" stroke-width="${f(op.width)}" stroke-linecap="round" stroke-linejoin="round"` : ""}/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.x} ${box.y} ${box.width} ${box.height}" width="${box.width}" height="${box.height}">${paths}</svg>`;
  return { svg, ops, box, commands };
}

