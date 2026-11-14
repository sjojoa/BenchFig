import type { AssetMetadata } from "./schema";
import { getAssetTaxonomyForCategory, getAssetTaxonomyGroup } from "./taxonomy";
import { getAssetClassification } from "../../assets/classification";
import { getScience, getSubcategory, hasPlacement, type Classification } from "./classification";
import { getLicensePolicy } from "../licensing/licensePolicies";
import { taxonomySearchTerms } from '../../i18n/taxonomy';
import { assetTitle } from '../../i18n/assetNames';
import { i18n } from '../../i18n/runtime';
import type { Locale } from '../../i18n/registry';

export interface AssetFilters {
  query: string;
  taxonomy?: string;
  category: string;
  provider: string;
  license: string;
  attribution: "all" | "required" | "not-required";
  scienceId?: string;
  subcategoryId?: string;
  queryScope?: "all" | "current";
  kind?: "" | Classification["kind"];
  style?: "" | Classification["style"];
  shareAlike?: "all" | "included" | "excluded";
}

const normalize = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en")
    .trim();

const collator = new Intl.Collator("en", { sensitivity: "base" });

const synonyms = [
  ["mitochondria", "mitochondrion", "mitochondrial"],
  ["cell", "cells", "cellular"],
  ["antibody", "antibodies", "immunoglobulin", "immunoglobulins"],
  ["bacterium", "bacteria", "bacterial"],
  ["virus", "viruses", "viral"],
  ["neuron", "neurons", "neuronal"],
  ["dna", "deoxyribonucleic"],
  ["rna", "ribonucleic"],
  ["microscope", "microscopes", "microscopy", "imaging"],
  ["protein", "proteins", "peptide", "peptides"],
  ["mouse", "mice", "murine"],
  ["color", "colour"],
  ["fiber", "fibre", "fibers", "fibres"],
  ["analyzer", "analyser"],
] as const;

const contextualSynonyms: Record<string, readonly (readonly string[])[]> = {
  biology: [["nucleus", "nuclei"], ["er", "endoplasmic reticulum"]],
  physics: [["lens", "lenses"], ["laser", "lasers"]],
  earth: [["rock", "rocks", "lithology", "lithological"]],
  engineering: [["capacitor", "capacitors", "capacitance"]],
  mathematics: [["graph", "graphs", "network", "networks"]],
  computing: [["graph", "graphs", "network", "networks"]],
};

const synonymLookup = new Map<string, readonly string[]>();
for (const group of synonyms) {
  for (const term of group) synonymLookup.set(term, group);
}

interface SearchDocument {
  haystack: string;
  title: string;
  description: string;
  category: string;
  provider: string;
  keywords: string[];
}

export type ClassificationLookup = (assetId: string) => Classification | undefined;
const searchDocuments = new WeakMap<ClassificationLookup, Map<string, WeakMap<AssetMetadata, SearchDocument>>>();

function createSearchDocument(asset: AssetMetadata, lookup: ClassificationLookup, locale: Locale): SearchDocument {
  const taxonomy = getAssetTaxonomyForCategory(asset.category);
  const classification = lookup(asset.id);
  const placements = classification ? [classification.primaryPlacement, ...classification.additionalPlacements] : [];
  const searchableValues = [
    asset.title,
    assetTitle(asset, locale),
    asset.description,
    asset.category,
    asset.source.provider,
    ...asset.keywords,
    taxonomy?.label ?? "",
    taxonomy?.description ?? "",
    ...placements.flatMap(placement => [
      ...taxonomySearchTerms(placement.scienceId, placement.subcategoryId),
      ...Object.values(getScience(placement.scienceId)?.labels ?? {}),
      ...Object.values(getSubcategory(placement.scienceId, placement.subcategoryId)?.labels ?? {}),
    ]),
  ].map(normalize);
  const expanded = new Set(searchableValues);
  const contextual = placements.flatMap(placement => contextualSynonyms[placement.scienceId] ?? []);
  for (const value of searchableValues) {
    for (const word of value.split(/\s+/)) {
      for (const synonym of synonymLookup.get(word) ?? [])
        expanded.add(synonym);
      for (const group of contextual) if (group.includes(word)) for (const synonym of group) expanded.add(synonym);
    }
  }
  return {
    haystack: [...expanded].join(" "),
    title: normalize(assetTitle(asset, locale)),
    description: normalize(asset.description),
    category: normalize(asset.category),
    provider: normalize(asset.source.provider),
    keywords: asset.keywords.map(normalize),
  };
}

function getSearchDocument(asset: AssetMetadata, lookup: ClassificationLookup, locale: Locale) {
  let languages = searchDocuments.get(lookup);
  if (!languages) { languages = new Map(); searchDocuments.set(lookup, languages); }
  const key = locale + '/' + (i18n.isInitialized && i18n.hasResourceBundle(locale, 'assets'));
  let documents = languages.get(key);
  if (!documents) { documents = new WeakMap(); languages.set(key, documents); }
  const cached = documents.get(asset);
  if (cached) return cached;
  const document = createSearchDocument(asset, lookup, locale);
  documents.set(asset, document);
  return document;
}

function relevance(asset: AssetMetadata, terms: string[], lookup: ClassificationLookup, locale: Locale): number {
  if (!terms.length) return 0;
  const { title, description, category, provider, keywords } =
    getSearchDocument(asset, lookup, locale);

  return terms.reduce((score, term) => {
    if (title === term) return score;
    if (title.startsWith(term)) return score + 10;
    if (title.includes(term)) return score + 20;
    if (keywords.includes(term)) return score + 30;
    if (keywords.some((keyword) => keyword.startsWith(term))) return score + 40;
    if (keywords.some((keyword) => keyword.includes(term))) return score + 50;
    if (category.includes(term)) return score + 60;
    if (provider.includes(term)) return score + 70;
    if (description.includes(term)) return score + 80;
    return score + 100;
  }, 0);
}

export function searchAssets(
  assets: AssetMetadata[],
  filters: AssetFilters,
  preserveOrder = false,
  classificationForAsset: ClassificationLookup = getAssetClassification,
  locale: Locale = 'en',
): AssetMetadata[] {
  const query = normalize(filters.query);
  const terms = query.split(/\s+/).filter(Boolean);

  const matches = assets.filter((asset) => {
    const { haystack } = getSearchDocument(asset, classificationForAsset, locale);
    const matchesQuery = terms.every((term) => haystack.includes(term));
    const taxonomy = getAssetTaxonomyGroup(filters.taxonomy ?? "");
    const matchesTaxonomy =
      !taxonomy || taxonomy.categories.includes(asset.category);
    const matchesCategory =
      !filters.category || asset.category === filters.category;
    const matchesProvider =
      !filters.provider || asset.source.provider === filters.provider;
    const matchesLicense =
      !filters.license || asset.license.id === filters.license;
    const policy = getLicensePolicy(asset.license.id);
    const requiresAttribution = policy?.attributionRequired ?? asset.license.attributionRequired;
    const matchesAttribution =
      filters.attribution === "all" ||
      (filters.attribution === "required" &&
        requiresAttribution) ||
      (filters.attribution === "not-required" &&
        !requiresAttribution);
    const classification = classificationForAsset(asset.id);
    const constrainLocation = !query || filters.queryScope === "current";
    const matchesLocation = !constrainLocation || !filters.scienceId || Boolean(classification &&
      hasPlacement(classification, filters.scienceId, filters.subcategoryId));
    const matchesKind = !filters.kind || classification?.kind === filters.kind;
    const matchesStyle = !filters.style || classification?.style === filters.style;
    const matchesShareAlike = !filters.shareAlike || filters.shareAlike === "all" ||
      (filters.shareAlike === "included" ? Boolean(policy?.shareAlike) : !policy?.shareAlike);
    return (
      matchesQuery &&
      matchesTaxonomy &&
      matchesCategory &&
      matchesProvider &&
      matchesLicense &&
      matchesAttribution && matchesLocation && matchesKind && matchesStyle && matchesShareAlike
    );
  });

  if (preserveOrder) return matches;

  return [...matches].sort((left, right) => {
    const score = relevance(left, terms, classificationForAsset, locale) - relevance(right, terms, classificationForAsset, locale);
    const featured = (classificationForAsset(left.id)?.featuredRank ?? 1001) - (classificationForAsset(right.id)?.featuredRank ?? 1001);
    return score || featured || collator.compare(left.title, right.title) || left.id.localeCompare(right.id, "en");
  });
}
