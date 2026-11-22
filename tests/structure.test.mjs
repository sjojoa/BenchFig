import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sanitizeSvg } from '../app/src/domain/assets/sanitize.ts';
import { createProject } from '../app/src/domain/project/factory.ts';
import { parseProject } from '../app/src/domain/project/schema.ts';
import { hexToOklch } from '../app/src/domain/styles/colorFamilies.ts';
import { checkPublication } from '../app/src/domain/licensing/attribution.ts';
import { parseCif, parseStructure } from '../app/src/domain/scientific/structure.ts';
import { structureAsset } from '../app/src/domain/scientific/structureAsset.ts';
import { parseHighlights, principalRotation, renderStructure, residuesOf, SCALE, structureParts, turn } from '../app/src/domain/scientific/structureSvg.ts';

// The first 72 residues of PDB 1EMA (GFP, CC0), with its HELIX/SHEET records and the chromophore.
const gfp = parseStructure(readFileSync(new URL('./fixtures/1ema-fragment.pdb', import.meta.url), 'utf8'));
const spec = (change = {}) => ({ kind: 'structure', source: { kind: 'pdb', id: '1EMA' }, style: 'cartoon', color: 'rainbow', colors: {}, highlights: '',
  hidden: [], ligands: true, outline: true, rotation: principalRotation(gfp), ...change });

test('a PDB file gives heavy atoms of the first model, secondary structure and the citation', () => {
  assert.equal(gfp.id, '1EMA');
  assert.match(gfp.title, /GREEN FLUORESCENT PROTEIN/);
  assert.ok(gfp.atoms.length > 400 && gfp.atoms.every(atom => atom.element !== 'H' && atom.resName !== 'HOH'));
  assert.ok(gfp.helices.length && gfp.sheets.length);
  assert.equal(gfp.citation.year, '1996');
  assert.equal(gfp.citation.authors[0], 'M.ORMO');
  const residues = residuesOf(gfp);
  assert.ok(residues.some(residue => residue.name === 'CRO' && !residue.trace), 'the chromophore is a ligand, not part of the trace');
  assert.ok(residues.some(residue => residue.ss === 'sheet') && residues.some(residue => residue.ss === 'helix'));
});

test('an mmCIF file: quoted values, text fields, first model and first alternate location only', () => {
  const cif = `data_TEST
_entry.id 9ZZZ
_struct.title
;A two-line
 title
;
loop_
_atom_site.group_PDB
_atom_site.type_symbol
_atom_site.label_atom_id
_atom_site.label_alt_id
_atom_site.label_comp_id
_atom_site.auth_asym_id
_atom_site.auth_seq_id
_atom_site.Cartn_x
_atom_site.Cartn_y
_atom_site.Cartn_z
_atom_site.pdbx_PDB_model_num
ATOM C CA . ALA A 1 0.0 0.0 0.0 1
ATOM C CA . GLY A 2 3.8 0.0 0.0 1
ATOM C CB B GLY A 2 4.0 1.0 0.0 1
ATOM H H . GLY A 2 4.0 1.0 1.0 1
HETATM O "O1'" . LIG A 9 9.0 9.0 9.0 1
ATOM C CA . ALA A 1 50.0 0.0 0.0 2
loop_
_citation.id
_citation.title
_citation.journal_abbrev
_citation.year
_citation.pdbx_database_id_DOI
primary 'A paper's title' Nature 2020 10.1000/xyz
`;
  const structure = parseCif(cif);
  assert.equal(structure.id, '9ZZZ');
  assert.equal(structure.title, 'A two-line  title');
  assert.deepEqual(structure.atoms.map(atom => `${atom.resName}:${atom.name}`), ['ALA:CA', 'GLY:CA', "LIG:O1'"]);
  assert.equal(structure.citation.title, "A paper's title");
  assert.equal(structure.citation.doi, '10.1000/xyz');
});

test('the drawing is vector shapes the strict SVG sanitizer accepts, in every style, to a fixed ångström scale', () => {
  for (const style of ['cartoon', 'spheres', 'sticks']) for (const outline of [true, false]) {
    const drawn = renderStructure(gfp, spec({ style, outline }));
    const clean = sanitizeSvg(drawn.svg);
    assert.ok(clean.elements > 1 && clean.pathCommands > 0, `${style} survives sanitizing`);
    assert.ok(!/<(image|use|filter|script)/.test(drawn.svg));
  }
  // Turning the view about the screen's vertical axis by 180° mirrors x but keeps the drawing's size (same ångström scale).
  const front = renderStructure(gfp, spec()), back = renderStructure(gfp, spec({ rotation: turn(spec().rotation, Math.PI, 0) }));
  assert.ok(Math.abs(front.box.width - back.box.width) <= 4 && Math.abs(front.box.height - back.box.height) <= 4);
  const xs = gfp.atoms.map(atom => atom.x);
  assert.ok(front.box.width / SCALE < Math.max(...xs) - Math.min(...xs) + 30, 'one ångström is SCALE units');
});

test('parts are coloured by the scheme, its overrides and residue highlights', () => {
  assert.deepEqual(parseHighlights('A:64-68 #2ca02c\n10 #F00\nnonsense'), [{ chain: 'A', from: 64, to: 68, color: '#2ca02c' }, { chain: null, from: 10, to: 10, color: '#ff0000' }]);
  assert.deepEqual(structureParts(gfp, spec({ color: 'secondary', ligands: false })).map(part => part.key), ['helix', 'sheet', 'coil']);
  const recoloured = structureParts(gfp, spec({ color: 'chain', colors: { 'chain:A': '#123456' } }));
  assert.equal(recoloured.find(part => part.key === 'chain:A').color, '#123456');
  // Colours are lit and depth-cued, so a part is drawn in shades of its colour: the same hue, lighter and darker.
  const hues = svg => [...new Set(svg.match(/#[0-9a-f]{6}/g))].map(hex => hexToOklch(hex)).filter(color => color.c > 0.02).map(color => color.h);
  const near = (svg, hex) => { const target = hexToOklch(hex).h; return hues(svg).every(h => Math.min(Math.abs(h - target), 360 - Math.abs(h - target)) < 12); };
  assert.ok(near(renderStructure(gfp, spec({ color: 'single', colors: { single: '#123456' }, outline: false, style: 'spheres', ligands: false })).svg, '#123456'));
  assert.ok(near(renderStructure(gfp, spec({ color: 'single', highlights: 'A:1-72 #2ca02c', outline: false, ligands: false })).svg, '#2ca02c'));
  assert.throws(() => renderStructure(gfp, spec({ hidden: ['A'] })), /chain/);
});

test('a structure drawing round-trips in a project, with its settings and PDB credits', () => {
  const settings = spec({ highlights: 'A:64-68 #2ca02c' });
  const asset = structureAsset(gfp, settings, renderStructure(gfp, settings).svg);
  assert.equal(asset.license.id, 'CC0-1.0');
  assert.match(asset.attribution.text, /1996/);
  assert.equal(asset.source.sourceUrl, 'https://www.rcsb.org/structure/1EMA');
  const project = createProject();
  project.assets.push(asset);
  project.objects.push({ id: 'gfp', name: asset.title, kind: 'svg', assetId: asset.id, x: 300, y: 300, width: 200, height: 160, scaleX: 1, scaleY: 1,
    angle: 0, opacity: 1, visible: true, locked: false, fill: null, stroke: null, strokeWidth: 0, structure: settings });
  const parsed = parseProject(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(parsed.objects[0].structure, settings);
  assert.equal(checkPublication(parsed).incompleteCount, 0, 'the PDB entry has complete provenance');
  assert.throws(() => parseProject({ ...project, objects: [{ ...project.objects[0], structure: { ...settings, source: { kind: 'pdb', id: 'nope!' } } }] }));
});
