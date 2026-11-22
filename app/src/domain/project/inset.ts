import { InputError } from "../security/input";
import type { OpenBioFigureProject, ProjectObject } from "./schema";

type ImageObject = Extract<ProjectObject, { kind: "image" }>;
const newId = () => globalThis.crypto.randomUUID();
const STROKE = "#D55E00";

/**
 * A zoom inset for a top-level image: a frame on the middle third of the image, a magnified copy of
 * that region (the same image, cropped) beside it, and two lines joining them. Move or re-crop the
 * inset afterwards with its Crop fields; the frame does not follow a re-crop.
 */
export function makeZoomInset(source: OpenBioFigureProject, imageId: string): { project: OpenBioFigureProject; ids: string[] } {
  const project = structuredClone(source);
  const index = project.objects.findIndex(object => object.id === imageId);
  const image = project.objects[index] as ImageObject | undefined;
  if (!image || image.kind !== "image") throw new InputError("inset_target", "Select one image on the page (not inside a group) to add a zoom inset.");
  if (image.angle % 360 !== 0) throw new InputError("inset_target", "Straighten the image (rotation 0) before adding a zoom inset.");
  const shownWidth = image.width * Math.abs(image.scaleX), shownHeight = image.height * Math.abs(image.scaleY);
  // The region: the middle third of what the image shows now, in source pixels and on the page.
  const crop = { x: image.cropX + Math.floor(image.cropWidth / 3), y: image.cropY + Math.floor(image.cropHeight / 3),
    width: Math.max(1, Math.floor(image.cropWidth / 3)), height: Math.max(1, Math.floor(image.cropHeight / 3)) };
  const region = { x: image.x, y: image.y, width: shownWidth / 3, height: shownHeight / 3 };
  // The inset: the region at 3× (so as large as the image itself), to the right of the image.
  const insetWidth = shownWidth, insetHeight = shownHeight;
  const inset = { x: image.x + shownWidth / 2 + 40 + insetWidth / 2, y: image.y };
  const common = { scaleX: 1, scaleY: 1, angle: 0, opacity: 1, visible: true, locked: false };
  const frame = (name: string, box: { x: number; y: number; width: number; height: number }): ProjectObject =>
    ({ id: newId(), name, kind: "rect", ...box, ...common, fill: null, stroke: STROKE, strokeWidth: 2 });
  const join = (name: string, x1: number, y1: number, x2: number, y2: number): ProjectObject => {
    const left = Math.min(x1, x2), top = Math.min(y1, y2), width = Math.max(1, Math.abs(x2 - x1)), height = Math.max(1, Math.abs(y2 - y1));
    return { id: newId(), name, kind: "line", x: left + width / 2, y: top + height / 2, width, height, ...common, fill: null, stroke: STROKE, strokeWidth: 1.5,
      points: [x1 - left, y1 - top, x2 - left, y2 - top] };
  };
  const magnified: ImageObject = { ...structuredClone(image), id: newId(), name: `${image.name} (zoom)`, x: inset.x, y: inset.y,
    width: crop.width, height: crop.height, scaleX: insetWidth / crop.width, scaleY: insetHeight / crop.height,
    cropX: crop.x, cropY: crop.y, cropWidth: crop.width, cropHeight: crop.height };
  delete magnified.round; // the inset is rectangular, matching its frame
  const added = [
    frame("Zoom region", region),
    join("Zoom line (top)", region.x + region.width / 2, region.y - region.height / 2, inset.x - insetWidth / 2, inset.y - insetHeight / 2),
    join("Zoom line (bottom)", region.x + region.width / 2, region.y + region.height / 2, inset.x - insetWidth / 2, inset.y + insetHeight / 2),
    magnified,
    frame("Zoom inset frame", { ...inset, width: insetWidth, height: insetHeight }),
  ];
  project.objects.splice(index + 1, 0, ...added);
  return { project, ids: added.map(object => object.id) };
}
