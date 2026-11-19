import type { OpenBioFigureProject, ProjectObject } from "../project/schema";

export interface PreflightFinding {
  kind: "small-text" | "low-resolution" | "off-page";
  objectId: string;
  name: string;
  /** Points for text, the lower axis's effective DPI for images, and 0 for off-page objects. */
  value: number;
}

export interface PreflightOptions { minFontPt?: number; minImageDpi?: number; regionId?: string | null }

/** Minimum printed text size and photo resolution per journal (see PHYSICAL_PRESETS for sources). */
export const JOURNAL_CHECKS = {
  general: { label: "General (6 pt text, 300 dpi images)", minFontPt: 6, minImageDpi: 300 },
  nature: { label: "Nature (5 pt text, 300 dpi images)", minFontPt: 5, minImageDpi: 300 },
  cell: { label: "Cell Press (6 pt text, 300 dpi images)", minFontPt: 6, minImageDpi: 300 },
} as const;
export type JournalCheck = keyof typeof JOURNAL_CHECKS;

/** A 2D affine transform [a, b, c, d, e, f] mapping local to document coordinates. */
type Affine = readonly [number, number, number, number, number, number];
const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

// Objects are placed by their centre, rotated, then scaled; group members are relative to the group's centre.
function compose(parent: Affine, object: ProjectObject): Affine {
  const radians = object.angle * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians);
  const a = cos * object.scaleX, b = sin * object.scaleX, c = -sin * object.scaleY, d = cos * object.scaleY;
  const [pa, pb, pc, pd, pe, pf] = parent;
  return [pa * a + pc * b, pb * a + pd * b, pa * c + pc * d, pb * c + pd * d, pa * object.x + pc * object.y + pe, pb * object.x + pd * object.y + pf];
}

/**
 * An advisory publication check, separate from licensing and credits: text smaller than `minFontPt`
 * as printed (every ancestor scale included, measured along the text's own vertical axis), images
 * whose effective resolution (crop pixels over printed inches) falls below `minImageDpi` on either
 * composed axis, and top-level objects reaching beyond the page. Export always proceeds.
 */
export function preflight(project: OpenBioFigureProject, options: PreflightOptions = {}): PreflightFinding[] {
  const minFont = options.minFontPt ?? 6, minDpi = options.minImageDpi ?? 300;
  const findings: PreflightFinding[] = [];
  const { width: pageWidth, height: pageHeight } = project.document;
  const visit = (objects: ProjectObject[], parent: Affine, top: boolean) => {
    for (const object of objects) {
      if (!object.visible) continue;
      const world = compose(parent, object);
      const axisX = Math.hypot(world[0], world[1]), axisY = Math.hypot(world[2], world[3]);
      if (object.kind === "text" && object.text.trim()) {
        const points = object.fontSize * axisY * 72 / 96;
        if (points < minFont) findings.push({ kind: "small-text", objectId: object.id, name: object.name, value: Math.round(points * 100) / 100 });
      }
      if (object.kind === "image") {
        const dpi = Math.min(object.cropWidth / (object.width * axisX / 96), object.cropHeight / (object.height * axisY / 96));
        if (dpi < minDpi) findings.push({ kind: "low-resolution", objectId: object.id, name: object.name, value: Math.round(dpi) });
      }
      if (top && !options.regionId) {
        const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
          const x = sx! * object.width / 2, y = sy! * object.height / 2;
          return { x: world[0] * x + world[2] * y + world[4], y: world[1] * x + world[3] * y + world[5] };
        });
        if (corners.some(corner => corner.x < -0.5 || corner.y < -0.5 || corner.x > pageWidth + 0.5 || corner.y > pageHeight + 0.5))
          findings.push({ kind: "off-page", objectId: object.id, name: object.name, value: 0 });
      }
      if (object.kind === "group") visit(object.children, world, false);
    }
  };
  visit(options.regionId ? project.objects.filter(object => object.id === options.regionId) : project.objects, IDENTITY, true);
  return findings;
}
