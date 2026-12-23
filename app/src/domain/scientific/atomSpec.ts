import { InputError } from "../security/input";

// ChimeraX atom specs, at the level of residues (a drawing shows or hides whole residues):
//   /A  /A,B  /A-C        chains            :10-50  :12,15-20  :HEM  :LYS,ARG  :HO*   residues
//   /A:10-50              chain and residues   #1/A:10   the (only) model may be named
//   protein nucleic ligand ions solvent helix strand coil all   keywords
//   ~ not, & and, | or, ( ), and specs side by side are either one ("/A :HEM").

/** What a spec tests: one residue of a structure. */
export interface SpecResidue { chain: string; seq: number; name: string; polymer: boolean; nucleic: boolean; ss: "helix" | "sheet" | "coil" }
export type Matcher = (residue: SpecResidue) => boolean;

const IONS = new Set(["NA", "K", "CL", "CA", "MG", "ZN", "FE", "FE2", "MN", "CU", "CU1", "CO", "NI", "CD", "HG", "BR", "IOD", "SR", "BA", "CS", "LI", "RB", "F", "AG", "AU", "PT", "PB", "YB", "SM", "GD"]);
const KEYWORDS: Record<string, Matcher> = {
  all: () => true,
  protein: residue => residue.polymer && !residue.nucleic,
  nucleic: residue => residue.polymer && residue.nucleic,
  ligand: residue => !residue.polymer && !IONS.has(residue.name.toUpperCase()),
  ions: residue => !residue.polymer && IONS.has(residue.name.toUpperCase()),
  solvent: () => false, // water is never read
  helix: residue => residue.polymer && residue.ss === "helix",
  strand: residue => residue.polymer && residue.ss === "sheet",
  coil: residue => residue.polymer && residue.ss === "coil",
};

const fail = (text: string, why: string) => new InputError("structure_spec", `“${text.length > 60 ? text.slice(0, 59) + "…" : text}” is not an atom spec ChimeraX would read here: ${why}`);
const wildcard = (value: string, flags = "") => new RegExp(`^${value.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, flags);

function chainList(text: string, word: string): (chain: string) => boolean {
  const tests = text.split(",").map(item => {
    if (item === "*") return () => true;
    const range = /^([A-Za-z0-9])-([A-Za-z0-9])$/.exec(item);
    if (range) return (chain: string) => chain.length === 1 && chain >= range[1]! && chain <= range[2]!;
    if (!/^[A-Za-z0-9*?]{1,4}$/.test(item)) throw fail(word, `“${item}” is not a chain ID.`);
    // Chain IDs are case-sensitive in ChimeraX.
    const pattern = wildcard(item);
    return (chain: string) => pattern.test(chain);
  });
  return chain => tests.some(test => test(chain));
}

function residueList(text: string, word: string): (residue: SpecResidue) => boolean {
  const tests = text.split(",").map(item => {
    const range = /^(-?\d+)(?:-(-?\d+))?$/.exec(item);
    if (range) {
      const [from, to] = [Number(range[1]), Number(range[2] ?? range[1])];
      return (residue: SpecResidue) => residue.seq >= Math.min(from, to) && residue.seq <= Math.max(from, to);
    }
    if (!/^[A-Za-z0-9_*?]{1,5}$/.test(item)) throw fail(word, `“${item}” is not a residue number, range or name.`);
    // Residue names are not.
    const pattern = wildcard(item, "i");
    return (residue: SpecResidue) => pattern.test(residue.name);
  });
  return residue => tests.some(test => test(residue));
}

function word(text: string): Matcher {
  const keyword = KEYWORDS[text.toLowerCase()];
  if (keyword) return keyword;
  if (text.includes("@")) throw fail(text, "atom names (@) are not used; a drawing shows whole residues.");
  const parts = /^(?:#1(?:\.1)?)?(?:\/([^:/]+))?(?::([^:/]+))?$/.exec(text);
  if (!parts || (!parts[1] && !parts[2])) throw fail(text, "use /chain, :residues or a keyword such as ligand.");
  const chains = parts[1] ? chainList(parts[1], text) : null, residues = parts[2] ? residueList(parts[2], text) : null;
  return residue => (!chains || chains(residue.chain)) && (!residues || residues(residue));
}

/** A matcher for a ChimeraX atom spec, or null for a blank one. Throws an InputError saying what it could not read. */
export function parseAtomSpec(text: string): Matcher | null {
  if (!text.trim()) return null;
  if (text.length > 4000) throw new InputError("structure_spec", "This atom spec is too long.");
  const tokens = [...text.matchAll(/[()|&~]|[^\s()|&~]+/g)].map(match => match[0]);
  let i = 0;
  const expression = (): Matcher => {
    let left = term();
    while (tokens[i] === "|") { i++; const a = left, b = term(); left = residue => a(residue) || b(residue); }
    return left;
  };
  const term = (): Matcher => {
    let left = factor();
    while (tokens[i] === "&") { i++; const a = left, b = factor(); left = residue => a(residue) && b(residue); }
    return left;
  };
  const factor = (): Matcher => {
    const token = tokens[i];
    if (token === undefined) throw fail(text, "it ends too soon.");
    if (token === "~") { i++; const inner = factor(); return residue => !inner(residue); }
    if (token === "(") {
      i++;
      const inner = expression();
      if (tokens[i++] !== ")") throw fail(text, "a bracket is not closed.");
      return inner;
    }
    if (token === ")" || token === "|" || token === "&") throw fail(text, `“${token}” is out of place.`);
    // Specs side by side select either one.
    const words: Matcher[] = [];
    while (tokens[i] !== undefined && !["(", ")", "|", "&", "~"].includes(tokens[i]!)) words.push(word(tokens[i++]!));
    return residue => words.some(test => test(residue));
  };
  const matcher = expression();
  if (i < tokens.length) throw fail(text, `“${tokens[i]}” is out of place.`);
  return matcher;
}
