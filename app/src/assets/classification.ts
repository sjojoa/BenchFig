import sidecar from "./packs/library-classification.json" with { type: "json" };
import { validateClassification } from "../domain/assets/classification";
import { seedCatalog } from "./catalog";

export const libraryClassification = validateClassification(sidecar, seedCatalog.map(asset => asset.id)).records;
const byId = new Map(libraryClassification.map(record => [record.assetId, record]));
export const getAssetClassification = (assetId: string) => byId.get(assetId);
