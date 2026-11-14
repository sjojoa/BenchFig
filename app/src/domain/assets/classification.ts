import { z } from "zod";
import taxonomy from "../../assets/packs/library-taxonomy.json" with { type: "json" };

const stableId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,127}$/);
const labels = z.object({ en: z.string().min(1).max(200), fr: z.string().min(1).max(200) }).strict();
const taxonomySchema = z.object({
  schemaVersion: z.literal(1),
  sciences: z.array(z.object({
    id: stableId, labels, discipline: z.boolean(),
    minimumConcepts: z.number().int().min(1).max(100),
    minimumSubcategories: z.number().int().min(1).max(20),
    subcategories: z.array(z.object({ id: stableId, labels }).strict()).min(1).max(30),
  }).strict()).min(1).max(20),
}).strict().superRefine((value, context) => {
  if (new Set(value.sciences.map(science => science.id)).size !== value.sciences.length)
    context.addIssue({ code: "custom", message: "Duplicate science ID." });
  for (const science of value.sciences)
    if (new Set(science.subcategories.map(category => category.id)).size !== science.subcategories.length)
      context.addIssue({ code: "custom", message: "Duplicate subcategory ID." });
});

export const scienceRegistry = taxonomySchema.parse(taxonomy).sciences;
export const getScience = (id: string) => scienceRegistry.find(science => science.id === id);
export const getSubcategory = (scienceId: string, subcategoryId: string) =>
  getScience(scienceId)?.subcategories.find(category => category.id === subcategoryId);

export const placementSchema = z.object({ scienceId: stableId, subcategoryId: stableId }).strict()
  .refine(value => Boolean(getSubcategory(value.scienceId, value.subcategoryId)), "Unknown science/subcategory placement.");
export const drawingKinds = ["illustration", "symbol", "pattern-swatch", "diagram"] as const;
export const drawingStyles = ["flat", "shaded", "outline", "wireframe", "silhouette"] as const;
export const classificationRecordSchema = z.object({
  assetId: stableId, conceptId: stableId,
  primaryPlacement: placementSchema,
  additionalPlacements: z.array(placementSchema).max(12),
  kind: z.enum(drawingKinds), style: z.enum(drawingStyles),
  variantLabel: z.string().min(1).max(200).nullable(),
  standard: z.string().min(1).max(500).nullable(),
  scientificReview: z.enum(["not-assessed", "curator-reviewed"]),
  featuredRank: z.number().int().min(0).max(1000).optional(),
}).strict().superRefine((value, context) => {
  const placements = [value.primaryPlacement, ...value.additionalPlacements];
  if (new Set(placements.map(p => p.scienceId + "/" + p.subcategoryId)).size !== placements.length)
    context.addIssue({ code: "custom", message: "Duplicate classification placement." });
});
export const classificationSchema = z.object({
  schemaVersion: z.literal(1), records: z.array(classificationRecordSchema).max(100_000),
}).strict().superRefine((value, context) => {
  if (new Set(value.records.map(record => record.assetId)).size !== value.records.length)
    context.addIssue({ code: "custom", message: "Duplicate classification asset ID." });
});
export type Classification = z.infer<typeof classificationRecordSchema>;
export type Placement = z.infer<typeof placementSchema>;

export function validateClassification(input: unknown, assetIds: readonly string[]) {
  const data = classificationSchema.parse(input);
  const expected = new Set(assetIds);
  const actual = new Set(data.records.map(record => record.assetId));
  if (actual.size !== expected.size || [...actual].some(id => !expected.has(id)))
    throw new Error("Classification must account for every catalog asset, with no dangling IDs.");
  return data;
}

export function hasPlacement(record: Classification, scienceId: string, subcategoryId = "") {
  return [record.primaryPlacement, ...record.additionalPlacements].some(placement =>
    placement.scienceId === scienceId && (!subcategoryId || placement.subcategoryId === subcategoryId));
}

/** Counts concepts and variants once per science, including cross-listed records. */
export function classificationCounts(records: readonly Classification[], scienceId: string, subcategoryId = "") {
  const matching = records.filter(record => hasPlacement(record, scienceId, subcategoryId));
  return { concepts: new Set(matching.map(record => record.conceptId)).size, drawings: matching.length };
}

export function availableSciences(records: readonly Classification[]) {
  return scienceRegistry.filter(science => science.discipline &&
    classificationCounts(records, science.id).concepts >= science.minimumConcepts &&
    science.subcategories.filter(category => classificationCounts(records, science.id, category.id).concepts > 0).length >= science.minimumSubcategories);
}
