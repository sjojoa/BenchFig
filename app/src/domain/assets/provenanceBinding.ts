import type { ProjectAsset } from "./schema";
import { sha256 } from "./svgFingerprint";

// Bind the same ordered serializations used by the original approval check.
// Hashing these fields keeps audit/provenance records out of startup and worker
// bundles without trusting any document-supplied reviewed/verified flag.
export function provenanceBinding(asset: Pick<ProjectAsset, "source" | "creator" | "license" | "licenseNotices" | "attribution">): string {
  return sha256(JSON.stringify([
    JSON.stringify(asset.source), JSON.stringify(asset.creator),
    JSON.stringify(asset.license), JSON.stringify(asset.licenseNotices ?? []),
    asset.attribution.text,
  ]));
}
