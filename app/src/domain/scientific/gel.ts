import type { GelSpec, ProjectObject } from "../project/schema";

// An agarose gel drawn from its settings (after JustFig's gel): a ladder, lanes of bands typed as sizes
// ("3000, 1500:0.4" is a 3 kb band and a fainter 1.5 kb one) placed on a log scale of size, as DNA
// migrates. The group keeps the settings, so the gel is redrawn when they change.

export const GEL_LADDERS = {
  "1kb": [10000, 8000, 6000, 5000, 4000, 3000, 2500, 2000, 1500, 1000, 750, 500, 250],
  "100bp": [1500, 1200, 1000, 900, 800, 700, 600, 500, 400, 300, 200, 100],
  none: [] as number[],
} as const;

export const defaultGelSpec = (): GelSpec => ({
  kind: "gel", ladder: "1kb", look: "stained", sizeLabels: true,
  lanes: [{ label: "1", bands: "3000" }, { label: "2", bands: "3000, 1500:0.5" }, { label: "3", bands: "1500" }, { label: "−", bands: "" }],
});

/** Bands typed as "size" or "size:intensity" (0–1), separated by commas or spaces; at most 20 per lane. */
export function parseBands(text: string): { size: number; intensity: number }[] {
  return text.split(/[\s,;]+/).filter(Boolean).slice(0, 20).flatMap(item => {
    const [size, intensity] = item.split(":").map(Number);
    return size !== undefined && Number.isFinite(size) && size > 0 ? [{ size, intensity: Number.isFinite(intensity) ? Math.min(1, Math.max(0.05, intensity!)) : 1 }] : [];
  });
}

const newId = () => globalThis.crypto.randomUUID();
const base = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false };
const rect = (name: string, x: number, y: number, width: number, height: number, fill: string): ProjectObject =>
  ({ id: newId(), name, kind: "rect", x, y, width, height, ...base, fill, stroke: null, strokeWidth: 0, cornerRadius: Math.min(1.5, height / 2) } as ProjectObject);
const label = (name: string, value: string, x: number, y: number, size: number, align: "center" | "right", fill: string): ProjectObject => {
  const width = Math.max(10, value.length * size * 0.6);
  return { id: newId(), name, kind: "text", text: value, x: align === "right" ? x - width / 2 : x, y, width, height: size * 1.3, ...base,
    fill, stroke: null, strokeWidth: 0, fontFamily: "IBM Plex Sans", fontSize: size, fontWeight: 500, textAlign: align } as ProjectObject;
};

// Mixes two #rrggbb colours: intensity is a colour blend (not opacity), so faint bands export as solid fills.
const mix = (a: string, b: string, t: number) => "#" + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0")).join("");

const formatSize = (size: number) => (size >= 1000 ? `${+(size / 1000).toFixed(2)} kb` : `${size} bp`);

/** The gel's parts, centred on 0,0 (a group's own coordinates), and its size. */
export function gelParts(spec: GelSpec): { width: number; height: number; children: ProjectObject[] } {
  const ladder = [...GEL_LADDERS[spec.ladder]];
  const lanes = [...(ladder.length ? [{ label: "L", bands: ladder.join(","), ladder: true }] : []), ...spec.lanes.map(lane => ({ ...lane, ladder: false }))];
  const sizes = lanes.flatMap(lane => parseBands(lane.bands).map(band => band.size));
  const [low, high] = sizes.length ? [Math.min(...sizes) * 0.8, Math.max(...sizes) * 1.25] : [100, 10000];
  const laneWidth = 30, gap = 12, margin = spec.sizeLabels && ladder.length ? 46 : 14, top = 34, run = 200;
  const width = margin + lanes.length * (laneWidth + gap) - gap + 14, height = top + run + 16;
  const [body, band, text] = spec.look === "stained" ? ["#1e2a32", "#f4f6f2", "#263238"] : ["#eef1f3", "#1e2a32", "#263238"];
  const left = -width / 2, upper = -height / 2;
  const y = (size: number) => upper + top + 12 + (Math.log(high) - Math.log(size)) / (Math.log(high) - Math.log(low)) * (run - 24);
  const gelLeft = left + margin - 6, children: ProjectObject[] = [rect("Gel", (gelLeft + left + width) / 2, upper + top + run / 2, left + width - gelLeft, run, body)];
  let lastLabel = -Infinity;
  lanes.forEach((lane, index) => {
    const x = left + margin + index * (laneWidth + gap) + laneWidth / 2;
    children.push(rect(`Well ${lane.label}`, x, upper + top + 5, laneWidth, 5, mix(body, band, 0.25)));
    children.push(label(`Lane label ${lane.label}`, lane.label, x, upper + top - 12, 11, "center", text));
    for (const { size, intensity } of parseBands(lane.bands)) {
      if (size < low || size > high) continue;
      children.push(rect(`${lane.ladder ? "Ladder" : `Lane ${lane.label}`} ${formatSize(size)}`, x, y(size), laneWidth - 4, 3.5, mix(body, band, lane.ladder ? 0.75 : intensity)));
      // Size labels that would overlap the one above are left out (the top of a 1 kb ladder is dense).
      if (lane.ladder && spec.sizeLabels && y(size) - lastLabel >= 9) { children.push(label(`Size ${formatSize(size)}`, formatSize(size), left + margin - 10, y(size), 8, "right", text)); lastLabel = y(size); }
    }
  });
  return { width, height, children };
}

/** A new gel group at x, y. */
export function gelObject(spec: GelSpec, x: number, y: number): ProjectObject {
  const { width, height, children } = gelParts(spec);
  return { id: newId(), name: "Agarose gel", kind: "group", x, y, width, height, ...base, fill: null, stroke: null, strokeWidth: 0, children, generator: spec } as ProjectObject;
}
