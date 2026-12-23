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
import { parseAtomSpec } from '../app/src/domain/scientific/atomSpec.ts';
import { structureAsset, structureScale } from '../app/src/domain/scientific/structureAsset.ts';
import { membraneLipids, parseHighlights, principalRotation, renderStructure, residuesOf, SCALE, structureParts, turn } from '../app/src/domain/scientific/structureSvg.ts';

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
  for (const style of ['surface', 'cartoon', 'spheres', 'sticks']) for (const outline of [true, false]) {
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
  // ChimeraX atom specs, and the older "A:64-68" and "10"; lines that do not read are left out.
  const lines = parseHighlights('A:64-68 #2ca02c\n10 #F00\n/A:20-25 | :CRO #123456\nnonsense\n/A:@CA #000');
  assert.deepEqual(lines.map(line => [line.spec, line.color]), [['/A:64-68', '#2ca02c'], [':10', '#ff0000'], ['/A:20-25 | :CRO', '#123456']]);
  const at = (seq, name = 'ALA') => ({ chain: 'A', seq, name, polymer: name !== 'CRO', nucleic: false, ss: 'coil' });
  assert.ok(lines[0].match(at(66)) && !lines[0].match(at(70)) && lines[2].match(at(1, 'CRO')));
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

// Helix A of bacteriorhodopsin (PDB 1C3W) as OPM places it in the membrane, with its membrane markers on a 4 Å
// grid (OPM, opm.phar.umich.edu, CC BY 3.0).
const opm = parseStructure(readFileSync(new URL('./fixtures/1c3w-opm-fragment.pdb', import.meta.url), 'utf8'));
const SIDE = [1, 0, 0, 0, 0, 1, 0, -1, 0];

test('an OPM file gives the membrane: its half-thickness and marker atoms, which are not drawn as atoms', () => {
  assert.equal(opm.membrane.half, 15);
  assert.ok(opm.membrane.points.length > 100 && opm.membrane.points.every(([, , z]) => Math.abs(z) === 15));
  assert.ok(opm.atoms.length > 400 && opm.atoms.every(atom => atom.resName !== 'DUM'));
  assert.equal(gfp.membrane, undefined, 'a plain PDB file has no membrane');
});

test('lipids stand one per 8 Å just outside the membrane boundary, leaving room for the protein', () => {
  const lipids = membraneLipids(opm.membrane, opm.atoms);
  assert.ok(lipids.length > 20);
  for (const { head, tails } of lipids) {
    assert.equal(Math.abs(head[2]), 18, 'the head sits 3 Å outside the 15 Å boundary');
    assert.ok(tails.every(([a, b]) => Math.abs(b[2]) < Math.abs(a[2])), 'tails run toward the midplane');
    const near = opm.atoms.filter(atom => Math.hypot(atom.x - head[0], atom.y - head[1]) < 5 && atom.z * Math.sign(head[2]) > -2 && Math.abs(atom.z) < 25);
    assert.equal(near.length, 0, 'no lipid where the protein is');
  }
  const leaflet = lipids.filter(lipid => lipid.head[2] > 0);
  for (const a of leaflet) for (const b of leaflet) if (a !== b) assert.ok(Math.hypot(a.head[0] - b.head[0], a.head[1] - b.head[1]) >= 7.9);
});

test('in its membrane, the drawing has lipids that turn and flip with the protein', () => {
  const settings = spec({ source: { kind: 'pdb', id: '1C3W' }, membrane: true, rotation: SIDE, ligands: false });
  const plain = renderStructure(opm, { ...settings, membrane: false }), placed = renderStructure(opm, settings);
  assert.ok(sanitizeSvg(placed.svg).elements > plain.ops.length);
  assert.ok(placed.box.height >= 36 * SCALE, 'the bilayer spans its 36 Å, head to head');
  const flipped = renderStructure(opm, { ...settings, rotation: turn(SIDE, 0, Math.PI) });
  assert.ok(Math.abs(flipped.box.height - placed.box.height) <= 4, 'flipping keeps the size');
  assert.notEqual(flipped.box.y, placed.box.y, 'but turns it over');
});

test('a structure placed with OPM credits OPM (CC BY 3.0), and to-scale structures share a scale', () => {
  const settings = spec({ source: { kind: 'pdb', id: '1C3W' }, membrane: true, toScale: true, rotation: SIDE });
  const asset = structureAsset(opm, settings, renderStructure(opm, settings).svg);
  assert.equal(asset.license.id, 'CC-BY-3.0');
  assert.match(asset.attribution.text, /OPM database.*Lomize/);
  const project = createProject();
  project.assets.push(asset);
  const object = (id, scale, structure) => ({ id, name: id, kind: 'svg', assetId: asset.id, x: 0, y: 0, width: 100, height: 80, scaleX: scale, scaleY: scale,
    angle: 0, opacity: 1, visible: true, locked: false, fill: null, stroke: null, strokeWidth: 0, structure });
  project.objects.push(object('a', 0.5, settings), object('b', 0.9, { ...settings, toScale: false }));
  const parsed = parseProject(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(parsed.objects[0].structure, settings);
  assert.equal(checkPublication(parsed).incompleteCount, 0);
  assert.equal(structureScale(parsed.objects), 0.5, 'the to-scale structure, not the other one');
  assert.equal(structureScale(parsed.objects, 'a'), null, 'none besides itself');
  const group = { ...object('g', 2, undefined), kind: 'group', children: [object('c', 0.25, settings)] };
  delete group.assetId; delete group.structure; delete group.fill; delete group.stroke; delete group.strokeWidth;
  assert.equal(structureScale([...parsed.objects, group]), 0.5, 'inside a group, its scale is the group\'s times its own');
});

test('ChimeraX atom specs select residues: chains, numbers, names, keywords and ~ & | ( )', () => {
  const residue = (chain, seq, name, extra = {}) => ({ chain, seq, name, polymer: true, nucleic: false, ss: 'coil', ...extra });
  const cases = [
    ['/A', residue('A', 5, 'GLY'), true], ['/A', residue('B', 5, 'GLY'), false], ['/a', residue('A', 5, 'GLY'), false],
    ['/A,C', residue('C', 1, 'GLY'), true], ['/A-C', residue('B', 1, 'GLY'), true], ['/*', residue('Z', 1, 'GLY'), true],
    [':10-20', residue('B', 15, 'GLY'), true], [':10-20', residue('B', 21, 'GLY'), false], [':12,15-20', residue('A', 12, 'GLY'), true],
    [':-5--1', residue('A', -3, 'GLY'), true], ['/A:10-20', residue('B', 15, 'GLY'), false], ['#1/A:15', residue('A', 15, 'GLY'), true],
    [':hem', residue('A', 900, 'HEM', { polymer: false }), true], [':HO*', residue('A', 900, 'HOX', { polymer: false }), true],
    ['ligand', residue('A', 900, 'HEM', { polymer: false }), true], ['ligand', residue('A', 901, 'ZN', { polymer: false }), false],
    ['ions', residue('A', 901, 'ZN', { polymer: false }), true], ['protein', residue('A', 1, 'GLY'), true],
    ['helix', residue('A', 1, 'GLY', { ss: 'helix' }), true], ['strand', residue('A', 1, 'GLY', { ss: 'helix' }), false],
    ['~/A', residue('A', 1, 'GLY'), false], ['/A & :1-5', residue('A', 3, 'GLY'), true], ['/A & :1-5', residue('A', 9, 'GLY'), false],
    ['/B | :1-5', residue('A', 3, 'GLY'), true], ['/A :HEM', residue('B', 1, 'HEM'), true], ['~(/A | /B) & protein', residue('C', 1, 'GLY'), true],
    ['protein & ~helix', residue('A', 1, 'GLY', { ss: 'helix' }), false],
  ];
  for (const [text, residue, expected] of cases) assert.equal(parseAtomSpec(text)(residue), expected, text);
  assert.equal(parseAtomSpec('  '), null);
  for (const bad of ['/A:@CA', 'nonsense', '/A &', '(/A', '/A )', ':1-2-3', '/A:x+y']) assert.throws(() => parseAtomSpec(bad), /atom spec/, bad);
});

test('Show and Hide choose the residues drawn', () => {
  const all = renderStructure(gfp, spec()), some = renderStructure(gfp, spec({ show: '/A:1-30 | :CRO' }));
  assert.ok(some.commands < all.commands * 0.7);
  assert.ok(renderStructure(gfp, spec({ hide: 'ligand' })).commands < all.commands);
  assert.throws(() => renderStructure(gfp, spec({ hide: 'all' })), /Nothing is shown/);
  assert.throws(() => renderStructure(gfp, spec({ show: '/A:@CA' })), /atom spec/);
});

test('lipids that would cover the protein are left out unless kept', () => {
  const settings = spec({ source: { kind: 'pdb', id: '1C3W' }, membrane: true, rotation: SIDE, ligands: false });
  const front = renderStructure(opm, settings), kept = renderStructure(opm, { ...settings, lipidsOverProtein: true });
  assert.ok(front.commands < kept.commands, 'some lipids were left out');
});

test('a surface draws the protein as lit discs and keeps ligands as ball-and-stick', () => {
  const withLigands = renderStructure(gfp, spec({ style: 'surface' })), without = renderStructure(gfp, spec({ style: 'surface', ligands: false }));
  assert.ok(!/stroke=/.test(without.svg), 'the surface itself is filled shapes only');
  assert.match(withLigands.svg, /stroke=/, 'the chromophore is drawn as sticks');
  // Lit by the way it faces: a single-colour surface comes in several shades of that colour.
  const shades = new Set(renderStructure(gfp, spec({ style: 'surface', color: 'single', ligands: false, outline: false })).svg.match(/#[0-9a-f]{6}/g));
  assert.ok(shades.size > 4);
});
