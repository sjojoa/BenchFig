import { InputError } from "../security/input";

// A macromolecular structure read from a PDB or mmCIF file: the first model's heavy atoms (no waters or
// hydrogens, first alternate location only), its helices and strands, and the entry's title and citation.

export interface Atom { x: number; y: number; z: number; element: string; name: string; resName: string; chain: string; resSeq: number; hetero: boolean }
export interface ResidueRange { chain: string; from: number; to: number }
export interface Citation { title: string; journal: string; year: string; doi: string; authors: string[] }
/** Where an OPM file places the membrane: its marker ("DUM") atoms on the two boundary planes at z = ±half, in ångströms. */
export interface Membrane { half: number; points: [number, number, number][] }
export interface Structure { id: string; title: string; atoms: Atom[]; helices: ResidueRange[]; sheets: ResidueRange[]; citation: Citation | null; membrane?: Membrane }

export const STRUCTURE_LIMITS = { bytes: 80 * 1_048_576, atoms: 400_000 } as const;
const WATER = new Set(["HOH", "WAT", "DOD", "H2O"]);

const cleanElement = (element: string, name: string) => {
  const value = (element || name.replace(/[^A-Za-z]/g, "").slice(0, 1)).trim();
  return value ? value[0]!.toUpperCase() + value.slice(1).toLowerCase() : "C";
};

function keep(atoms: Atom[], atom: Atom, alt: string) {
  if (alt && alt !== "." && alt !== "?" && alt !== "A" && alt !== "1") return;
  if (atom.element === "H" || atom.element === "D" || WATER.has(atom.resName)) return;
  if (![atom.x, atom.y, atom.z].every(Number.isFinite) || !Number.isFinite(atom.resSeq)) return;
  if (atoms.length >= STRUCTURE_LIMITS.atoms) throw new InputError("structure_too_large", `This structure has more than ${STRUCTURE_LIMITS.atoms.toLocaleString("en")} atoms.`);
  atoms.push(atom);
}

/** Reads PDB-format text (ATOM/HETATM, HELIX, SHEET, TITLE, JRNL), and an OPM file's membrane markers. */
export function parsePdb(text: string): Structure {
  const atoms: Atom[] = [], helices: ResidueRange[] = [], sheets: ResidueRange[] = [], points: Membrane["points"] = [];
  let id = "", title = "", half = NaN;
  const jrnl: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const record = line.slice(0, 6).trim();
    if (record === "ENDMDL") break;
    if (record === "HETATM" && line.slice(17, 20).trim() === "DUM") {
      const point: [number, number, number] = [parseFloat(line.slice(30, 38)), parseFloat(line.slice(38, 46)), parseFloat(line.slice(46, 54))];
      if (point.every(Number.isFinite) && points.length < 20_000) points.push(point);
    } else if (record === "ATOM" || record === "HETATM") {
      const name = line.slice(12, 16).trim();
      keep(atoms, { name, resName: line.slice(17, 20).trim(), chain: line.slice(21, 22).trim() || "A", resSeq: parseInt(line.slice(22, 26), 10),
        x: parseFloat(line.slice(30, 38)), y: parseFloat(line.slice(38, 46)), z: parseFloat(line.slice(46, 54)),
        element: cleanElement(line.slice(76, 78).trim(), name), hetero: record === "HETATM" }, line.slice(16, 17).trim());
    } else if (record === "HELIX") helices.push({ chain: line.slice(19, 20).trim() || "A", from: parseInt(line.slice(21, 25), 10), to: parseInt(line.slice(33, 37), 10) });
    else if (record === "SHEET") sheets.push({ chain: line.slice(21, 22).trim() || "A", from: parseInt(line.slice(22, 26), 10), to: parseInt(line.slice(33, 37), 10) });
    else if (record === "HEADER") id = line.slice(62, 66).trim();
    else if (record === "REMARK" && /1\/2 of bilayer thickness:/.test(line)) half = parseFloat(line.split(":")[1] ?? "");
    else if (record === "TITLE") title += (title ? " " : "") + line.slice(10, 80).trim();
    else if (record === "JRNL") {
      const key = line.slice(12, 16).trim();
      if (["TITL", "AUTH", "REF", "DOI"].includes(key)) jrnl[key] = ((jrnl[key] ?? "") + (key === "AUTH" ? "" : " ") + line.slice(19, 80).trim()).trim();
    }
  }
  const ref = jrnl.REF ?? "";
  const citation = jrnl.TITL ? { title: jrnl.TITL, journal: ref.replace(/\s+V\..*$/, "").trim(), year: ref.match(/\b(19|20)\d{2}\b/)?.[0] ?? "",
    doi: (jrnl.DOI ?? "").trim(), authors: (jrnl.AUTH ?? "").split(",").map(name => name.trim()).filter(Boolean) } : null;
  const membrane = half > 0 && half < 60 && points.length ? { half, points } : undefined;
  return finish({ id, title: title.replace(/\s+/g, " "), atoms, helices: helices.filter(valid), sheets: sheets.filter(valid), citation, ...(membrane ? { membrane } : {}) });
}

const valid = (range: ResidueRange) => Number.isFinite(range.from) && Number.isFinite(range.to);

// mmCIF tokens: quoted strings end at a quote followed by white space; ;-delimited text fields span lines.
function cifTokens(text: string): string[] {
  const tokens: string[] = [], lines = text.split(/\r?\n/);
  const pattern = /'(?:[^']|'(?=\S))*'|"(?:[^"]|"(?=\S))*"|\S+/g;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith(";")) {
      const block = [line.slice(1)];
      while (++i < lines.length && !lines[i]!.startsWith(";")) block.push(lines[i]!);
      tokens.push(block.join(" ").trim());
      continue;
    }
    if (line.startsWith("#")) continue;
    for (const match of line.matchAll(pattern)) {
      const token = match[0];
      if (token.startsWith("#")) break;
      tokens.push(token.length > 1 && (token[0] === "'" || token[0] === '"') ? token.slice(1, -1) : token);
    }
  }
  return tokens;
}

type Table = { fields: string[]; rows: string[][] };
function cifTables(text: string): Map<string, Table> {
  const tables = new Map<string, Table>(), tokens = cifTokens(text);
  const table = (category: string) => { let found = tables.get(category); if (!found) tables.set(category, found = { fields: [], rows: [[]] }); return found; };
  for (let i = 0; i < tokens.length;) {
    const token = tokens[i]!;
    if (token === "loop_") {
      const tags: string[] = [];
      while (++i < tokens.length && tokens[i]!.startsWith("_")) tags.push(tokens[i]!);
      const category = tags[0]?.split(".")[0] ?? "";
      const rows: string[][] = [];
      while (i < tokens.length && !tokens[i]!.startsWith("_") && tokens[i] !== "loop_" && !tokens[i]!.startsWith("data_")) {
        rows.push(tokens.slice(i, i + tags.length));
        i += tags.length;
      }
      tables.set(category, { fields: tags.map(tag => tag.split(".")[1] ?? ""), rows });
    } else if (token.startsWith("_") && token.includes(".")) {
      const [category, field] = token.split(".") as [string, string];
      const found = table(category);
      found.fields.push(field);
      found.rows[0]!.push(tokens[i + 1] ?? "");
      i += 2;
    } else i++;
  }
  return tables;
}

const column = (table: Table | undefined, field: string) => table?.fields.indexOf(field) ?? -1;
const cifValue = (value: string | undefined) => (value === undefined || value === "?" || value === "." ? "" : value);

/** Reads mmCIF text: atom_site, struct_conf (helices), struct_sheet_range, struct and citation. */
export function parseCif(text: string): Structure {
  const tables = cifTables(text);
  const site = tables.get("_atom_site");
  if (!site) throw new InputError("structure_format", "This file has no atom coordinates.");
  const at = (field: string) => column(site, field);
  const [group, symbol, atomId, compId, authAsym, labelAsym, authSeq, labelSeq, x, y, z, alt, model] =
    ["group_PDB", "type_symbol", "label_atom_id", "label_comp_id", "auth_asym_id", "label_asym_id", "auth_seq_id", "label_seq_id",
      "Cartn_x", "Cartn_y", "Cartn_z", "label_alt_id", "pdbx_PDB_model_num"].map(at) as number[];
  const atoms: Atom[] = [];
  const firstModel = model! >= 0 ? site.rows[0]?.[model!] : undefined;
  for (const row of site.rows) {
    if (row.length < site.fields.length || (firstModel !== undefined && row[model!] !== firstModel)) continue;
    const name = cifValue(row[atomId!]);
    keep(atoms, { name, resName: cifValue(row[compId!]), chain: cifValue(row[authAsym!]) || cifValue(row[labelAsym!]) || "A",
      resSeq: parseInt(cifValue(row[authSeq!]) || cifValue(row[labelSeq!]), 10), x: parseFloat(row[x!]!), y: parseFloat(row[y!]!), z: parseFloat(row[z!]!),
      element: cleanElement(cifValue(row[symbol!]), name), hetero: row[group!] === "HETATM" }, cifValue(row[alt!]));
  }
  const ranges = (table: Table | undefined, filter?: (row: string[]) => boolean) => (table?.rows ?? []).filter(row => !filter || filter(row)).map(row => ({
    chain: cifValue(row[column(table, "beg_auth_asym_id")]) || "A",
    from: parseInt(cifValue(row[column(table, "beg_auth_seq_id")]), 10), to: parseInt(cifValue(row[column(table, "end_auth_seq_id")]), 10),
  })).filter(valid);
  const conf = tables.get("_struct_conf");
  const helices = ranges(conf, row => (row[column(conf, "conf_type_id")] ?? "").startsWith("HELX"));
  const sheets = ranges(tables.get("_struct_sheet_range"));
  const single = (category: string, field: string) => { const table = tables.get(category); return cifValue(table?.rows[0]?.[column(table, field)]); };
  const citations = tables.get("_citation");
  const primary = citations?.rows.find(row => row[column(citations, "id")] === "primary") ?? citations?.rows[0];
  const cite = (field: string) => cifValue(primary?.[column(citations, field)]);
  const authors = tables.get("_citation_author");
  const citationId = cite("id");
  const citation = primary ? { title: cite("title"), journal: cite("journal_abbrev"), year: cite("year"), doi: cite("pdbx_database_id_DOI"),
    authors: (authors?.rows ?? []).filter(row => row[column(authors, "citation_id")] === citationId).map(row => cifValue(row[column(authors, "name")])).filter(Boolean) } : null;
  return finish({ id: single("_entry", "id"), title: single("_struct", "title"), atoms, helices, sheets, citation: citation?.title ? citation : null });
}

function finish(structure: Structure): Structure {
  if (!structure.atoms.length) throw new InputError("structure_format", "No atoms could be read from this file.");
  return structure;
}

/** PDB or mmCIF, told apart by content. */
export function parseStructure(text: string): Structure {
  if (text.length > STRUCTURE_LIMITS.bytes) throw new InputError("structure_too_large", "This structure file is too large.");
  return /^\s*data_/m.test(text.slice(0, 2000)) || text.includes("_atom_site.") ? parseCif(text) : parsePdb(text);
}

export const isPdbId = (value: string) => /^[0-9][A-Za-z0-9]{3}$/.test(value);
