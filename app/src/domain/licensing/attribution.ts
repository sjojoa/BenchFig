import { product } from "../../product";
import type { ProjectAsset } from "../assets/schema";
import type { OpenBioFigureProject, ProjectObject } from "../project/schema";
import { getLicensePolicy } from "./licensePolicies";
import { hasMitPermissionNotice } from "./notices";

export interface PublicationCheck {
  usedAssetCount: number;
  completeCount: number;
  incompleteCount: number;
  modifiedCount: number;
  licenseCounts: Record<string, number>;
  ready: boolean;
  requiresLicenseReview: boolean;
  obligations: string[];
  warnings: string[];
  notes: string[];
  assets: ProjectAsset[];
}

// Artwork drawn anywhere, once each: inside groups, in the definitions instances draw (each definition
// once, however many instances or copies show it) and in repeat sources.
function collectAssetIds(
  objects: ProjectObject[],
  components: OpenBioFigureProject["components"] = [],
  ids = new Set<string>(),
  visited = new Set<string>(),
): Set<string> {
  for (const object of objects) {
    if (object.kind === "svg") ids.add(object.assetId);
    if (object.kind === "group") collectAssetIds(object.children, components, ids, visited);
    if (object.kind === "repeat") collectAssetIds([object.source], components, ids, visited);
    if (object.kind === "component" && !visited.has(object.componentId)) {
      visited.add(object.componentId);
      const definition = components.find(item => item.id === object.componentId);
      if (definition) collectAssetIds([definition.object], components, ids, visited);
    }
  }
  return ids;
}

export function getUsedAssets(project: OpenBioFigureProject): ProjectAsset[] {
  const ids = collectAssetIds(project.objects, project.components ?? []);
  return [...ids]
    .map((id) => project.assets.find((asset) => asset.id === id))
    .filter((asset): asset is ProjectAsset => Boolean(asset));
}

export function hasCompleteProvenance(asset: ProjectAsset): boolean {
  const policy = getLicensePolicy(asset.license.id);
  return Boolean(
    asset.creator.name &&
    asset.source.provider &&
    asset.source.sourceUrl &&
    policy?.admitted &&
    asset.license.name &&
    asset.license.url &&
    (!policy.attributionRequired || asset.attribution.text) &&
    (!policy.noticeRequired || hasMitPermissionNotice(asset.licenseNotices ?? [])),
  );
}

export function checkPublication(
  project: OpenBioFigureProject,
): PublicationCheck {
  const assets = getUsedAssets(project);
  const incomplete = assets.filter((asset) => !hasCompleteProvenance(asset));
  const modified = assets.filter((asset) => asset.attribution.modified);
  const licenseCounts: Record<string, number> = Object.create(null);
  for (const asset of assets)
    licenseCounts[asset.license.id] =
      (licenseCounts[asset.license.id] ?? 0) + 1;
  const warnings: string[] = [];
  const notes: string[] = [];
  const shareAlike = assets.filter(asset => getLicensePolicy(asset.license.id)?.shareAlike);
  const obligations: string[] = [];
  if (shareAlike.length) obligations.push("CC BY-SA 4.0: retain attribution, license links, existing notices and changes. Distributing adapted material requires the same or compatible terms. Whether a mixed figure is an adaptation or a collection needs review; unrelated material is not automatically relicensed.");
  if (assets.some(asset => getLicensePolicy(asset.license.id)?.noticeRequired)) obligations.push("MIT artwork: retain the full copyright and permission notice with every distributed copy, including raster and printed outputs.");
  const requiresLicenseReview = shareAlike.length > 0;
  if (requiresLicenseReview) warnings.push("Share-alike artwork requires publication license review, including adaptations and mixed figures.");
  const selfDeclared = assets.filter(asset => !asset.verified);
  if (selfDeclared.length)
    warnings.push(selfDeclared.length + " asset(s) have self-declared provenance; reviewed catalogue status has not been established.");
  if (incomplete.length)
    warnings.push(
      `${incomplete.length} asset(s) have incomplete provenance or unknown licensing.`,
    );
  if (modified.length)
    notes.push(
      `${modified.length} asset(s) were modified; the generated attribution files disclose the changes.`,
    );
  if (assets.some((asset) => getLicensePolicy(asset.license.id)?.attributionRequired))
    notes.push(
      "Required attribution has been generated; keep it with the publication.",
    );
  return {
    usedAssetCount: assets.length,
    completeCount: assets.length - incomplete.length,
    incompleteCount: incomplete.length,
    modifiedCount: modified.length,
    licenseCounts,
    ready: incomplete.length === 0 && selfDeclared.length === 0 && !requiresLicenseReview,
    requiresLicenseReview,
    obligations,
    warnings,
    notes,
    assets,
  };
}

const uniqueCredits = (assets: ProjectAsset[]) => {
  const seen = new Set<string>();
  return assets.filter((asset) => {
    const key = JSON.stringify([asset.attribution.text, asset.license.id, asset.source.sourceUrl, asset.attribution.modificationNotes, asset.licenseNotices ?? []]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export function generateAttributions(project: OpenBioFigureProject) {
  const check = checkPublication(project);
  const credits = uniqueCredits(check.assets);
  const required = credits.filter((asset) => getLicensePolicy(asset.license.id)?.attributionRequired);
  const notices = [...new Map(credits.flatMap(asset => (asset.licenseNotices ?? []).map(notice => [notice.sha256, notice] as const))).values()];
  const details = credits.map((asset) => {
    const modified = asset.attribution.modified
      ? ` Modified: ${asset.attribution.modificationNotes ?? "yes (details not supplied)"}.`
      : "";
    return `${asset.attribution.text} Source: ${asset.source.sourceUrl ?? "not supplied"} License: ${asset.license.url ?? "not supplied"}.${modified}`;
  });
  const markdown = [
    `# Attributions for ${project.metadata.title}`,
    "",
    `> Generated from project metadata. ${product.displayName} helps track licensing metadata; it does not provide legal advice.`,
    "",
    "## Required attribution",
    "",
    ...(required.length
      ? required.map((asset) => `- ${asset.attribution.text}`)
      : ["No bundled asset in this figure requires attribution."]),
    "",
    "## Provenance ledger",
    "",
    ...(details.length
      ? details.map((line) => `- ${line}`)
      : ["No scientific assets are used in this figure."]),
    "",
  ].join("\n");
  const text = [
    `Attributions for ${project.metadata.title}`,
    `${product.displayName} tracks metadata and does not provide legal advice.`,
    "",
    ...(required.length
      ? required.map((asset) => asset.attribution.text)
      : ["No bundled asset in this figure requires attribution."]),
    "",
    ...details,
    "",
    "Publication obligations",
    ...check.obligations,
    ...check.warnings,
    "",
    "Retained license notices",
    ...notices.flatMap(notice => ["", notice.id + " (SHA-256: " + notice.sha256 + ")", notice.text]),
  ].join("\n");
  const legend = required.length
    ? `Assets: ${required.map((asset) => asset.attribution.text).join(" ")}`
    : "No attribution-required bundled assets are used in this figure.";
  const fence = '`'.repeat(Math.max(3, ...notices.flatMap(notice => [...notice.text.matchAll(/`+/g)].map(match => match[0].length + 1))));
  const completeMarkdown = markdown + "\n## Publication obligations\n\n" + [...check.obligations, ...check.warnings].map(line => "- " + line).join("\n") +
    "\n\n## Retained license notices\n\n" + notices.map(notice => notice.id + " (SHA-256: " + notice.sha256 + ")\n\n" + fence + "text\n" + notice.text + "\n" + fence).join("\n\n") + "\n";
  return { markdown: completeMarkdown, text, legend, check };
}
