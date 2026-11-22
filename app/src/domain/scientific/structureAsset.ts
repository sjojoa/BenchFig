import type { ProjectAsset } from "../assets/schema";
import type { StructureSpec } from "../project/schema";
import { product } from "../../product";
import type { Structure } from "./structure";

const clip = (value: string, length: number) => (value.length > length ? value.slice(0, length - 1) + "…" : value);
const STYLE_NAMES = { cartoon: "cartoon", spheres: "spheres", sticks: "ball-and-stick" } as const;

/** The drawing's asset, with its credits: the PDB entry (CC0) and its primary citation, or the local file. */
export function structureAsset(structure: Structure, spec: StructureSpec, svg: string): ProjectAsset {
  const pdb = spec.source.kind === "pdb" ? spec.source.id.toUpperCase() : null;
  const name = pdb ? `PDB ${pdb}` : spec.source.kind === "file" ? spec.source.name : "Structure";
  const cite = structure.citation;
  const authors = cite?.authors.length ? (cite.authors.length > 2 ? `${cite.authors[0]} et al.` : cite.authors.join(" and ")) : "";
  const reference = cite ? [authors, cite.year && `(${cite.year})`, cite.title, cite.journal && `${cite.journal}.`, cite.doi && `doi:${cite.doi}`].filter(Boolean).join(" ") : "";
  const title = structure.title ? `${name}: ${structure.title.charAt(0) + structure.title.slice(1).toLowerCase()}` : name;
  return {
    id: `structure-${globalThis.crypto.randomUUID()}`,
    title: clip(title, 200),
    description: clip(`${STYLE_NAMES[spec.style]} drawing of ${name}, drawn from its atomic coordinates.`, 1000),
    keywords: ["protein structure", "PDB", ...(pdb ? [pdb] : [])],
    category: "Structures",
    source: pdb
      ? { provider: "RCSB Protein Data Bank", sourceUrl: `https://www.rcsb.org/structure/${pdb}`, assetUrl: `https://files.rcsb.org/download/${pdb}.cif`, retrievedAt: new Date().toISOString().slice(0, 10) }
      : { provider: "Local structure file", sourceUrl: null, assetUrl: null, retrievedAt: new Date().toISOString().slice(0, 10) },
    creator: { name: clip(authors || (pdb ? "wwPDB depositors" : "Unknown creator"), 300), url: pdb ? `https://www.rcsb.org/structure/${pdb}` : null },
    license: pdb
      ? { id: "CC0-1.0", name: "CC0 1.0 Universal", url: "https://creativecommons.org/publicdomain/zero/1.0/", attributionRequired: false }
      : { id: "UNKNOWN", name: "Unknown license", url: null, attributionRequired: false },
    attribution: {
      text: clip([`${name}${structure.title ? ` (${structure.title.toLowerCase()})` : ""}.`, reference, pdb ? "Coordinates from the RCSB PDB (rcsb.org), CC0 1.0." : ""].filter(Boolean).join(" "), 4000),
      modified: true,
      modificationNotes: `Drawn as ${STYLE_NAMES[spec.style]} vector shapes from the atomic coordinates in ${product.displayName}.`,
    },
    svg,
    verified: false,
    licenseNotices: [],
  };
}
