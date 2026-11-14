import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const {chromium} = await import(process.env.OPENRENDER_PLAYWRIGHT_MODULE ?? '../app/node_modules/playwright/index.mjs');
const base = 'http://127.0.0.1:' + (process.env.OPENRENDER_PORT ?? 4173);
const directory = 'reports/artwork';
await mkdir(directory, {recursive:true});
const browser = await chromium.launch({headless:true, ...(process.env.OPENRENDER_BROWSER_EXECUTABLE ? {executablePath:process.env.OPENRENDER_BROWSER_EXECUTABLE} : {})});
const page = await browser.newPage({viewport:{width:1440,height:1000}, acceptDownloads:true});
page.setDefaultTimeout(10000);
const errors = [], external = [], results = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
page.on('request', request => { if (!request.url().startsWith(base) && !request.url().startsWith('data:')) external.push(request.url()); });
const saved = () => page.getByText('Saved locally', {exact:true}).waitFor();
const dialog = page.getByRole('dialog', {name:'Edit artwork', exact:true});
const button = name => dialog.getByRole('button', {name,exact:true});
const part = name => dialog.locator('.artwork-part').filter({hasText:name});
const download = async (id, name) => {
  const waiting = page.waitForEvent('download'); await page.getByTestId(id).click();
  const file = await waiting; await file.saveAs(`${directory}/${name}`); return readFile(`${directory}/${name}`);
};
const projectFile = async () => JSON.parse(await download('save-project','current.obf.json'));
const png = async () => createHash('sha256').update(await download('export-png','roundtrip.png')).digest('hex');
const openEditor = async () => {
  await page.getByRole('tab',{name:'Style',exact:true}).click();
  await page.getByRole('complementary',{name:'Figure inspector'}).getByRole('button',{name:'Edit artwork',exact:true}).click(); await dialog.waitFor();
};
const check = async (name, action) => {
  await action(); results.push({name,pass:true}); console.log('PASS '+name);
};
const source = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 180"><defs><linearGradient id="art-paint"><stop offset="0" stop-color="#65c8bb"/><stop offset="1" stop-color="#167f88"/></linearGradient><clipPath id="art-clip"><rect x="0" y="0" width="200" height="160"/></clipPath></defs><rect id="art-background" x="10" y="10" width="220" height="160" rx="18" fill="#e8f4f4"/><g id="art-cell" transform="translate(40 20)" clip-path="url(#art-clip)"><ellipse id="art-membrane" cx="65" cy="65" rx="60" ry="48" fill="url(#art-paint)" stroke="#11636c" stroke-width="3"/><path id="art-nucleus" d="M40 50 C40 25 90 25 90 50 C90 78 40 78 40 50 Z" fill="#783b8b"/></g><text id="art-label" x="68" y="153" font-family="IBM Plex Sans" font-size="16" fill="#164951">Cell model</text></svg>';
let original, applied, baseline;
try {
  await page.goto(base);
  await page.getByRole('button',{name:'New figure',exact:true}).click();
  await page.getByRole('button',{name:'Create figure',exact:true}).click(); await saved();
  await check('imported SVG opens with its gradient, clipping, structure and independent copies', async () => {
    await page.locator('input[type=file][accept*=".svg"]').setInputFiles({name:'editable-cell.svg',mimeType:'image/svg+xml',buffer:Buffer.from(source)});
    await page.getByRole('heading',{name:'Provenance metadata'}).waitFor();
    await page.getByLabel('Creator',{exact:true}).fill('Local researcher');
    await page.getByRole('button',{name:'Import SVG',exact:true}).click(); await saved();
    await page.locator('.toolbar-group').getByRole('button',{name:'Duplicate selection',exact:true}).click(); await saved();
    await page.getByRole('tab',{name:'Style',exact:true}).click();
    await page.getByLabel('X',{exact:true}).fill('820');
    await page.getByLabel('Rotation',{exact:true}).fill('25'); await saved();
    baseline = await projectFile(); original = baseline.assets[0];
    assert.equal(baseline.objects.length,2);
    await openEditor();
    assert.equal(await dialog.locator('.artwork-part').count(),7);
    assert.equal(await dialog.locator('.artwork-paper linearGradient').count(),1);
    assert.equal(await dialog.locator('.artwork-paper clipPath').count(),1);
    assert.equal(await page.locator('.app-shell').getAttribute('inert'),'');
    await part('art-nucleus').click();
    await page.screenshot({path:`${directory}/artwork-editor.png`,fullPage:true,animations:'disabled'});
  });
  await check('local changes, keyboard undo and discard never mutate the underlying figure', async () => {
    await dialog.getByLabel('Part fill color',{exact:true}).fill('#cc5577');
    await button('Undo artwork change').click();
    assert.equal(await dialog.getByLabel('Part fill value',{exact:true}).inputValue(),'#783b8b');
    await button('Redo artwork change').click();
    await button('Duplicate part').focus(); await page.keyboard.press('Control+z');
    assert.equal(await dialog.getByLabel('Part fill value',{exact:true}).inputValue(),'#783b8b');
    await button('Redo artwork change').click();
    await button('Cancel').click();
    await button('Keep editing').click();
    assert.equal(await dialog.getByLabel('Part fill value',{exact:true}).inputValue(),'#cc5577');
    await page.keyboard.press('Escape');
    await button('Discard changes').click();
    assert.deepEqual(await projectFile(),baseline);
    await openEditor(); await part('art-nucleus').click();
  });
  await check('style, shape transforms, pointer dragging, text and safe path validation work', async () => {
    await dialog.getByLabel('Part fill color',{exact:true}).fill('#cc5577');
    await dialog.getByLabel('Part stroke color',{exact:true}).fill('#482953');
    await dialog.getByLabel('Outline width',{exact:true}).fill('2'); await dialog.getByLabel('Outline width',{exact:true}).press('Tab');
    await dialog.getByLabel('Offset X',{exact:true}).fill('8');
    const path = dialog.locator('.artwork-paper path');
    const rectangle = await path.boundingBox();
    await page.mouse.move(rectangle.x+rectangle.width/2,rectangle.y+rectangle.height/2);
    await page.mouse.down(); await page.mouse.move(rectangle.x+rectangle.width/2+18,rectangle.y+rectangle.height/2+12,{steps:4}); await page.mouse.up();
    assert.ok(Number(await dialog.getByLabel('Offset X',{exact:true}).inputValue()) > 8);
    await dialog.getByLabel('Part width',{exact:true}).fill('60'); await dialog.getByLabel('Part width',{exact:true}).press('Tab');
    await button('Rotate part 15 degrees').click();
    await button('Flip part horizontally').click();
    await button('Duplicate part').click();
    assert.equal(await dialog.locator('.artwork-paper path').count(),2);
    await button('Delete part').click();
    assert.equal(await dialog.locator('.artwork-paper path').count(),1);
    await part('art-nucleus').click();
    await dialog.locator('summary').filter({hasText:'Path geometry'}).click();
    await dialog.getByLabel('Path commands').fill('M0 0 L'); await button('Update path').click();
    await dialog.getByRole('alert').filter({hasText:'incomplete path'}).waitFor();
    assert.match(await path.getAttribute('d'),/^M40/);
    await dialog.getByLabel('Path commands').fill('M40 50 C40 25 90 25 90 50 C90 78 40 78 40 50 Z'); await button('Update path').click();
    await part('art-label').click();
    await dialog.getByLabel('Part text',{exact:true}).fill('Edited cell'); await dialog.getByLabel('Part text',{exact:true}).press('Tab');
    assert.equal(await dialog.locator('.artwork-paper text').textContent(),'Edited cell');
    await part('Gradient stop 0').click();
    await dialog.getByLabel('Gradient color color',{exact:true}).fill('#ffcc77');
    assert.equal(await dialog.locator('.artwork-paper stop').first().getAttribute('stop-color'),'#ffcc77');
    await button('Add artwork ellipse').click();
    await button('Hide part').click(); await button('Show part').click();
    await button('Delete part').click();
    await part('art-nucleus').click();
    await page.screenshot({path:`${directory}/artwork-edited.png`,fullPage:true,animations:'disabled'});
  });
  await check('apply creates one independent variant with provenance, placement and size intact', async () => {
    await button('Apply to figure').click(); await dialog.waitFor({state:'hidden'}); await saved();
    applied = await projectFile();
    assert.deepEqual(applied.assets[0],original);
    assert.equal(applied.objects[0].assetId,original.id);
    assert.notEqual(applied.objects[1].assetId,original.id);
    assert.equal(applied.assets.length,2);
    const variant = applied.assets[1];
    assert.equal(variant.creator.name,'Local researcher'); assert.equal(variant.verified,false);
    assert.equal(variant.attribution.modified,true); assert.match(variant.svg,/Edited cell/);
    const before = baseline.objects[1], after = applied.objects[1];
    for (const field of ['id','name','x','y','angle','opacity']) assert.equal(after[field],before[field]);
    assert.ok(Math.abs(before.width*before.scaleX-after.width*after.scaleX)<0.01);
    assert.ok(Math.abs(before.height*before.scaleY-after.height*after.scaleY)<0.01);
    await page.getByTestId('undo').click(); await saved();
    assert.deepEqual((await projectFile()).assets,baseline.assets);
    await page.getByTestId('redo').click(); await saved();
    assert.deepEqual((await projectFile()).assets,applied.assets);
  });
  await check('edited artwork survives portable reload, autosave, SVG export and reopening for more edits', async () => {
    const before = await png();
    const exported = (await download('export-svg','edited-figure.svg')).toString();
    assert.match(exported,/Edited cell/); assert.doesNotMatch(exported,/data-artwork-key|preview-|<script/);
    await page.locator('input[type=file][accept*=".obf"]').setInputFiles({name:'edited.obf.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(applied))});
    await page.getByText('Project opened',{exact:true}).waitFor(); await saved();
    assert.equal(await png(),before);
    await page.reload(); await page.getByTestId('workspace').waitFor(); await saved();
    assert.equal(await png(),before);
    await page.getByRole('tab',{name:/^Layers/}).click();
    await page.locator('.layer-row').first().getByRole('button').first().click();
    await openEditor();
    await part('art-label').click(); assert.equal(await dialog.getByLabel('Part text',{exact:true}).inputValue(),'Edited cell');
    await button('Cancel').click();
  });
  await check('production CSP stays intact and artwork causes no external requests or browser errors', async () => {
    assert.deepEqual(errors,[]); assert.deepEqual(external,[]);
    const response = await page.request.get(base); assert.match(response.headers()['content-security-policy'],/script-src 'self'/);
  });
  await check('double-click opens artwork and an empty apply keeps the original figure intact', async () => {
    const canvas = page.locator('canvas.upper-canvas');
    const box = await canvas.boundingBox();
    const object = applied.objects[1];
    await canvas.dblclick({position:{x:object.x*box.width/applied.document.width,y:object.y*box.height/applied.document.height}});
    await dialog.waitFor();
    for (const name of ['art-background','art-cell','art-label']) { await part(name).click(); await button('Delete part').click(); }
    await button('Apply to figure').click();
    await dialog.getByRole('alert').filter({hasText:'Keep at least one drawable part'}).waitFor();
    await button('Cancel').click(); await button('Discard changes').click();
    assert.deepEqual((await projectFile()).assets,applied.assets);
  });
  await check('a real library icon can be customized at tablet size and retains original reviewed provenance', async () => {
    await page.getByRole('textbox',{name:'Search scientific assets'}).fill('Mitochondria');
    await page.locator('.asset-card').filter({has:page.getByText('Mitochondria',{exact:true})}).first().locator('.asset-add').click(); await saved();
    const before = await projectFile(); const original = before.assets.at(-1);
    assert.equal(original.verified,true);
    await openEditor();
    await dialog.locator('.artwork-part').last().click();
    await dialog.getByLabel('Part fill color',{exact:true}).fill('#dc8855');
    await page.setViewportSize({width:1024,height:768}); await page.emulateMedia({colorScheme:'dark'});
    await page.screenshot({path:`${directory}/artwork-tablet-dark.png`,fullPage:true,animations:'disabled'});
    const panel = await dialog.boundingBox(); assert.ok(panel.x>=0 && panel.y>=0 && panel.x+panel.width<=1024 && panel.y+panel.height<=768);
    await button('Apply to figure').click(); await dialog.waitFor({state:'hidden'}); await saved();
    const after = await projectFile();
    assert.deepEqual(after.assets.find(asset=>asset.id===original.id),original);
    assert.equal(after.assets.at(-1).verified,false);
    assert.deepEqual(after.assets.at(-1).license,original.license);
    assert.deepEqual(errors,[]); assert.deepEqual(external,[]);
  });
  // ---- Points: anchors and handles of one path, with real pointer and keyboard input ----
  const points = () => dialog.getByRole('application', {name:/^Path points/});
  const anchor = key => dialog.locator(`[data-anchor="${key}"]`);
  const handle = key => dialog.locator(`[data-handle="${key}"]`);
  const pathText = () => dialog.getByLabel('Path commands',{exact:true}).inputValue();
  const centre = async locator => { const box = await locator.boundingBox(); return {x:box.x+box.width/2, y:box.y+box.height/2}; };
  // A path point on screen, as the editor maps it.
  const onScreen = (x, y) => points().evaluate((svg, [x, y]) => { const point = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM());
    return {x:point.x, y:point.y}; }, [x, y]);
  // Presses on `locator`, drags by (dx, dy) screen pixels, holding `modifier` once the press has landed;
  // `cancel` presses Escape before the release.
  const dragBy = async (locator, dx, dy, {modifier, cancel} = {}) => {
    const from = await centre(locator);
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    if (modifier) await page.keyboard.down(modifier);
    await page.mouse.move(from.x+dx/2, from.y+dy/2, {steps:3}); await page.mouse.move(from.x+dx, from.y+dy, {steps:3});
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
    if (modifier) await page.keyboard.up(modifier);
  };
  const shiftClick = async locator => { const at = await centre(locator); await page.keyboard.down('Shift'); await page.mouse.click(at.x, at.y); await page.keyboard.up('Shift'); };
  const pointsSource = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><defs><clipPath id="pt-clip"><rect x="0" y="0" width="200" height="200"/></clipPath></defs>'
    + '<path id="pt-blob" d="M40 100 C40 60 100 60 100 100 S160 140 160 100 Z" fill="#2a9d8f" fill-rule="evenodd" clip-path="url(#pt-clip)"/>'
    + '<path id="pt-wave" d="M20 170 q20 -20 40 0 t40 0 M120 170 l30 0 l20 10" fill="none" stroke="#264653" stroke-width="3"/>'
    + '<path id="pt-arc" d="M150 40 a20 20 0 0 1 20 20" fill="none" stroke="#e76f51"/></svg>';
  const wave = 'M20 170 q20 -20 40 0 t40 0 M120 170 l30 0 l20 10', blob = 'M40 100 C40 60 100 60 100 100 S160 140 160 100 Z';
  let pointsBefore;
  await check('opening Points and applying nothing keeps the raw path; a press without a move writes nothing', async () => {
    await page.setViewportSize({width:1440,height:1000}); await page.emulateMedia({colorScheme:'light'});
    await page.locator('input[type=file][accept*=".svg"]').setInputFiles({name:'points.svg',mimeType:'image/svg+xml',buffer:Buffer.from(pointsSource)});
    await page.getByRole('heading',{name:'Provenance metadata'}).waitFor();
    await page.getByLabel('Creator',{exact:true}).fill('Local researcher');
    await page.getByRole('button',{name:'Import SVG',exact:true}).click(); await saved();
    pointsBefore = await projectFile();
    await openEditor(); await part('pt-wave').click(); await points().waitFor();
    assert.equal(await dialog.locator('[data-anchor]').count(), 6);
    await anchor('1:2').click();
    assert.equal(await pathText(), wave);
    assert.equal(await button('Apply to figure').isDisabled(), true, 'nothing to apply');
    await button('Cancel').click(); await dialog.waitFor({state:'hidden'});
    assert.deepEqual(await projectFile(), pointsBefore);
  });
  await check('a Shift drag stays horizontal and rewrites only its own segment; Escape abandons a drag with no history; multi-select nudges', async () => {
    await openEditor(); await part('pt-wave').click(); await points().waitFor();
    await anchor('1:2').click();
    await dragBy(anchor('1:2'), 40, 6, {modifier:'Shift'});
    const dragged = await pathText();
    assert.ok(dragged.startsWith('M20 170 q20 -20 40 0 t40 0 M120 170 l30 0 L'), dragged);
    assert.match(dragged, / 180$/, 'Shift kept the drag on the horizontal');
    // Escape during a drag: nothing changes, nothing is recorded, and the release does nothing.
    await dragBy(anchor('0:0'), 30, 30, {cancel:true});
    assert.equal(await pathText(), dragged);
    assert.equal(await dialog.count(), 1, 'Escape ended the drag, not the editor');
    await button('Undo artwork change').click();
    assert.equal(await pathText(), wave, 'one undo removes the drag; the cancelled one left no step');
    // Two anchors selected with Shift move together with the keyboard.
    await anchor('1:1').click(); await shiftClick(anchor('1:2'));
    await page.keyboard.press('ArrowUp');
    assert.equal(await pathText(), 'M20 170 q20 -20 40 0 t40 0 M120 170 L150 169 L170 179');
    await button('Undo artwork change').click();
    assert.equal(await pathText(), wave);
  });
  await check('handles come before anchors; a smooth anchor turns its twin, Alt moves one handle and makes a corner', async () => {
    await part('pt-blob').click(); await points().waitFor();
    await anchor('0:1').click();
    assert.equal(await dialog.getByRole('button',{name:'Smooth',exact:true}).getAttribute('aria-pressed'), 'true', 'S draws a smooth anchor');
    const unit = await points().evaluate(svg => 1 / svg.getScreenCTM().a);
    await dragBy(handle('0:1:out'), 20 / unit, 0);
    const turned = await pathText();
    assert.ok(!turned.startsWith('M40 100 C40 60 100 60 100 100 '), 'the twin handle of the smooth anchor turned');
    await button('Undo artwork change').click();
    await anchor('0:1').click();
    await dragBy(handle('0:1:out'), 20 / unit, 0, {modifier:'Alt'});
    const free = await pathText();
    assert.ok(free.startsWith('M40 100 C40 60 100 60 100 100 C'), `Alt left the incoming segment byte for byte (${free})`);
    assert.ok(free.endsWith(' Z'), 'the path stays closed');
    await anchor('0:1').click();
    assert.equal(await dialog.getByRole('button',{name:'Corner',exact:true}).getAttribute('aria-pressed'), 'true');
    await button('Undo artwork change').click();
    assert.equal(await pathText(), blob);
  });
  await check('double-click adds a point on a segment, Delete removes one, Split and Join rebuild subpaths, and an unrepresentable value is refused visibly', async () => {
    const before = await dialog.locator('[data-anchor]').count();
    const middle = await onScreen(70, 70);
    await page.mouse.dblclick(middle.x, middle.y);
    assert.equal(await dialog.locator('[data-anchor]').count(), before + 1);
    await anchor('0:1').click(); await page.keyboard.press('Delete');
    assert.equal(await dialog.locator('[data-anchor]').count(), before);
    await button('Undo artwork change').click(); await button('Undo artwork change').click();
    assert.equal(await pathText(), blob);
    await part('pt-wave').click(); await points().waitFor();
    await anchor('1:1').click(); await button('Split').click();
    assert.equal((await pathText()).match(/M/gi).length, 3);
    // Both ends of the split share one place: a marquee selects them together, then Join.
    const from = await onScreen(141, 161), to = await onScreen(159, 176);
    await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, {steps:4}); await page.mouse.up();
    await button('Join').click();
    assert.equal((await pathText()).match(/M/gi).length, 2);
    await button('Undo artwork change').click(); await button('Undo artwork change').click();
    assert.equal(await pathText(), wave);
    // A change the model cannot make is refused visibly (the X field itself clamps to ±1 000 000, a coordinate
    // the path accepts): joining endpoints that do not coincide. The path and the draft stay as they were.
    await anchor('0:2').click(); await shiftClick(anchor('1:0'));
    await button('Join').click();
    await dialog.getByRole('alert').filter({hasText:'Endpoints must coincide to be joined.'}).waitFor();
    assert.equal(await pathText(), wave);
    assert.equal(await button('Undo artwork change').isDisabled(), true, 'no step was recorded');
  });
  await check('an applied Points edit becomes a variant with notes, keeps closure, fill rule, clip and sibling bytes, and survives undo, redo, save and reopen', async () => {
    await part('pt-blob').click(); await points().waitFor();
    await anchor('0:2').click(); await page.keyboard.press('ArrowRight');
    const edited = await pathText();
    assert.ok(edited.startsWith('M40 100 C40 60 100 60 100 100 ') && edited.endsWith(' Z'), edited);
    await button('Apply to figure').click(); await dialog.waitFor({state:'hidden'}); await saved();
    const after = await projectFile();
    const variant = after.assets.at(-1), source = pointsBefore.assets.at(-1);
    assert.deepEqual(after.assets.find(asset => asset.id === source.id), source, 'the original artwork is untouched');
    assert.equal(variant.verified, false); assert.equal(variant.attribution.modified, true);
    assert.match(variant.attribution.modificationNotes, /Artwork parts edited in/);
    assert.ok(variant.svg.includes(`d="${edited}"`), 'the edited path');
    assert.ok(variant.svg.includes(`d="${wave}"`) && variant.svg.includes('d="M150 40 a20 20 0 0 1 20 20"'), 'sibling paths keep their bytes');
    assert.match(variant.svg, /fill-rule="evenodd"/); assert.match(variant.svg, /<clipPath/); assert.match(variant.svg, /clip-path="url\(#/);
    await page.getByTestId('undo').click(); await saved();
    assert.deepEqual((await projectFile()).assets, pointsBefore.assets);
    await page.getByTestId('redo').click(); await saved();
    const redone = await projectFile();
    assert.deepEqual(redone.assets, after.assets);
    await page.locator('input[type=file][accept*=".obf"]').setInputFiles({name:'points.obf.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(redone))});
    await page.getByText('Project opened',{exact:true}).waitFor(); await saved();
    await page.getByRole('tab',{name:/^Layers/}).click();
    await page.locator('.layer-row').first().getByRole('button').first().click();
    await openEditor(); await part('pt-blob').click(); await points().waitFor();
    assert.equal(await pathText(), edited, 'the reopened artwork has the edited path');
    await button('Cancel').click();
  });
  await check('Points edits on reviewed library artwork demote the copy, keep its licence and credit it once', async () => {
    await page.getByRole('textbox',{name:'Search scientific assets'}).fill('Mitochondria');
    await page.locator('.asset-card').filter({has:page.getByText('Mitochondria',{exact:true})}).first().locator('.asset-add').click(); await saved();
    const before = await projectFile(); const reviewed = before.assets.find(asset => asset.verified);
    assert.ok(reviewed);
    await openEditor();
    const count = await dialog.locator('.artwork-part').count();
    for (let index = 0; index < count && !(await points().count()); index++) await dialog.locator('.artwork-part').nth(index).click();
    await points().waitFor();
    // An inner anchor: a library drawing may close a subpath with its last anchor on its first.
    await dialog.locator('[data-anchor="0:1"]').click(); await page.keyboard.press('ArrowRight');
    await button('Apply to figure').click(); await dialog.waitFor({state:'hidden'}); await saved();
    const after = await projectFile(), variant = after.assets.at(-1);
    assert.deepEqual(after.assets.find(asset => asset.id === reviewed.id), reviewed);
    assert.equal(variant.verified, false); assert.deepEqual(variant.license, reviewed.license);
    assert.match(variant.attribution.modificationNotes, /Artwork parts edited in/);
    assert.deepEqual(errors,[]); assert.deepEqual(external,[]);
  });
} catch (error) {
  console.error(error); results.push({pass:false,error:error.message});
  await page.screenshot({path:`${directory}/failure.png`,fullPage:true}); process.exitCode=1;
} finally {
  await writeFile(`${directory}/results.json`,JSON.stringify({buildIdentifier:createHash('sha256').update(await readFile('app/dist/index.html')).digest('hex'),results,errors,external},null,2));
  await browser.close();
}
