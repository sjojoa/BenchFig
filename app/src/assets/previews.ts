import previews from "./packs/runtime-previews.json" with { type: "json" };
import type { AssetMetadata } from "../domain/assets/schema";
import { getSeedAssetUrl } from "./catalog";
import { InputError } from "../domain/security/input";

type Preview = { format: string; digest: string; width: number; height: number };
const index: Record<string, {card: Preview; detail: Preview}> = previews;
const url = (preview: Preview) => preview.format === "svg"
  ? `/artwork/${preview.digest}.svg` : `/thumbnails/${preview.digest}.webp`;

export function getSeedPreview(asset: Pick<AssetMetadata, "id">, detail = false) {
  // Resolve identity through the trusted catalog; ignore caller-supplied URLs/hashes.
  const digest = getSeedAssetUrl(asset).slice("/artwork/".length, -4);
  const pair = index[digest];
  if (!pair) throw new InputError("missing_preview", "This drawing has no prepared preview.");
  const preview = detail ? pair.detail : pair.card;
  return {
    src: url(preview), width: preview.width, height: preview.height,
    srcSet: detail || url(pair.card) === url(pair.detail) ? undefined : `${url(pair.card)} 1x, ${url(pair.detail)} 2x`,
  };
}
