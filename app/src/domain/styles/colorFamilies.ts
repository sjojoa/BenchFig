// Colour families of a drawing (after JustFig's icon slots): its colours grouped by hue, so recolouring a
// family moves every shade of it to the new hue while keeping each shade's lightness offset from the
// family's main colour. Near-greys form one family, called Outline when it holds a dark colour.

export interface ColorUse { hex: string; weight: number }
export interface ColorFamily { id: string; label: string; base: string; members: { hex: string; tone: number }[] }

const NEUTRAL_CHROMA = 0.03, HUE_JOIN = 28, MAX_FAMILIES = 6;

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** #rgb or #rrggbb (lowercase) or null. */
export function normalizeHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!match) return null;
  const hex = match[1]!.toLowerCase();
  return "#" + (hex.length === 3 ? [...hex].map(c => c + c).join("") : hex);
}

export function hexToOklch(hex: string) {
  const n = parseInt(normalizeHex(hex)!.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => toLinear(v / 255)) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: L, c: Math.hypot(A, B), h: (Math.atan2(B, A) * 180 / Math.PI + 360) % 360 };
}

export function oklchToHex({ l, c, h }: { l: number; c: number; h: number }) {
  // Out-of-gamut colours lose chroma until they fit, so the hue and lightness hold.
  for (let chroma = c; ; chroma *= 0.92) {
    const a = chroma * Math.cos(h * Math.PI / 180), b = chroma * Math.sin(h * Math.PI / 180);
    const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3, m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3, s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_, -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_, -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_];
    if (rgb.every(v => v >= -1e-4 && v <= 1 + 1e-4) || chroma < 1e-4)
      return "#" + rgb.map(v => Math.round(Math.min(1, Math.max(0, toGamma(Math.min(1, Math.max(0, v))))) * 255).toString(16).padStart(2, "0")).join("");
  }
}

const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

/** The families of a drawing's colours, heaviest first; each member's tone is its lightness offset from the base. */
export function colorFamilies(uses: ColorUse[], names: Map<string, string> = new Map()): ColorFamily[] {
  const weights = new Map<string, number>();
  for (const use of uses) { const hex = normalizeHex(use.hex); if (hex) weights.set(hex, (weights.get(hex) ?? 0) + Math.max(use.weight, 1e-6)); }
  const colors = [...weights].map(([hex, weight]) => ({ hex, weight, ...hexToOklch(hex) }));
  const neutral = colors.filter(color => color.c < NEUTRAL_CHROMA), chromatic = colors.filter(color => color.c >= NEUTRAL_CHROMA).sort((a, b) => b.weight - a.weight);
  // Greedy hue clusters around the heaviest colours; then the closest clusters merge until few enough remain.
  let clusters: (typeof colors)[] = [];
  for (const color of chromatic) {
    const home = clusters.find(cluster => hueGap(cluster[0]!.h, color.h) <= HUE_JOIN);
    if (home) home.push(color); else clusters.push([color]);
  }
  while (clusters.length > MAX_FAMILIES) {
    let best = [0, 1], gap = Infinity;
    clusters.forEach((a, i) => clusters.forEach((b, j) => { if (j > i && hueGap(a[0]!.h, b[0]!.h) < gap) { gap = hueGap(a[0]!.h, b[0]!.h); best = [i, j]; } }));
    clusters[best[0]!]!.push(...clusters[best[1]!]!);
    clusters = clusters.filter((_, index) => index !== best[1]);
  }
  const groups = [...clusters.map(cluster => ({ members: cluster, neutral: false })), ...(neutral.length ? [{ members: neutral, neutral: true }] : [])];
  const used = new Set<string>();
  return groups.map((group, index) => {
    const base = group.members.reduce((a, b) => (b.weight > a.weight ? b : a));
    const named = group.members.map(member => names.get(member.hex)).find(name => name && !used.has(name));
    const label = named ?? (group.neutral ? (group.members.some(member => member.l < 0.45) ? "Outline" : "Neutral") : `Colour ${index + 1}`);
    used.add(label);
    return { id: base.hex, label, base: base.hex, members: group.members.map(member => ({ hex: member.hex, tone: member.l - base.l })) };
  });
}

/** The colour of every member when the family's base becomes `color`: same hue and chroma, each shade's lightness offset kept. */
export function recolorFamily(family: ColorFamily, color: string): Record<string, string> {
  const target = hexToOklch(normalizeHex(color) ?? family.base);
  const base = hexToOklch(family.base);
  return Object.fromEntries(family.members.map(member => {
    if (member.hex === family.base) return [member.hex, normalizeHex(color)!];
    const own = hexToOklch(member.hex);
    // Shades keep their chroma relative to the base, so a pale highlight stays pale.
    const chroma = base.c > 1e-4 ? target.c * own.c / base.c : target.c;
    return [member.hex, oklchToHex({ l: Math.min(0.99, Math.max(0.02, target.l + member.tone)), c: chroma, h: target.h })];
  }));
}
