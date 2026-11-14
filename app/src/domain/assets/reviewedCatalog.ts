import approvedRecords from "../../assets/packs/runtime-approved.json" with { type: "json" };
import type { ProjectAsset } from "./schema";
import { sha256, svgFingerprint } from "./svgFingerprint";
import { provenanceBinding } from "./provenanceBinding";

// Generated from archived records followed by active records. Both integrity and
// pinned provenance remain locally available, including for older projects.
const approved = new Map(approvedRecords.map(record => [record[0], record]));
export function matchesApprovedAsset(asset: ProjectAsset): boolean {
  const original = approved.get(asset.id);
  return Boolean(original && sha256(svgFingerprint(asset.svg) + provenanceBinding(asset)) === original[1]);
}
