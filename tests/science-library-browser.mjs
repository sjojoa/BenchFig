import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const engines = await import(process.env.OPENRENDER_PLAYWRIGHT_MODULE ?? '../app/node_modules/playwright/index.mjs');
const engine = process.env.OPENRENDER_BROWSER ?? 'chromium';
if (!['chromium','webkit','firefox'].includes(engine)) throw new Error('Unsupported browser engine.');
const base = 'http://127.0.0.1:'+(process.env.OPENRENDER_PORT??4174);
const directory = 'reports/science-library/'+engine;
const candidate=process.env.OPENRENDER_CANDIDATE??null;
const buildIdentifier=createHash('sha256').update(await readFile(candidate?'.local-audit/artwork-staging/'+candidate+'/build/index.html':'app/dist/index.html')).digest('hex');
const harnessSha256=createHash('sha256').update(await readFile('tests/science-library-browser.mjs')).digest('hex');
await mkdir(directory,{recursive:true});
const browser = await engines[engine].launch({headless:true});
const context = await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true});
const page = await context.newPage();
const errors=[],externalRequests=[],results=[];
page.on('pageerror',error=>errors.push(error.message));
page.on('request',request=>{if(!request.url().startsWith(base+'/')&&!request.url().startsWith('data:'))externalRequests.push(request.url());});
page.setDefaultTimeout(12000);
const saved=()=>page.getByText('Saved locally',{exact:true}).waitFor();
const panel=page.locator('.science-assets-panel');
const search=panel.locator('[data-asset-search]');
const settled=()=>panel.locator('.asset-results[aria-busy=false]').waitFor();
const root=()=>panel.getByRole('navigation',{name:'Library location'}).getByRole('button',{name:'All sciences',exact:true}).click();
const download=async(testId,name)=>{const waiting=page.waitForEvent('download');await page.getByTestId(testId).click();const file=await waiting;const target=directory+'/'+name;await file.saveAs(target);return readFile(target);};
const projectFile=async()=>JSON.parse(await download('save-project','current.obf.json'));
const check=async(name,run)=>{try{await run();results.push({name,pass:true});console.log('PASS '+name);}catch(error){results.push({name,pass:false,error:error.message});console.error('FAIL '+name+' '+error.message);console.error(await panel.locator('.library-pagination').evaluateAll(elements=>elements.map(e=>({html:e.outerHTML,rect:e.getBoundingClientRect().toJSON()}))));await page.screenshot({path:directory+'/failure-'+results.length+'.png',fullPage:true});throw error;}};
try {
  const response=await page.goto(base);assert.equal(createHash('sha256').update(await response.body()).digest('hex'),buildIdentifier);
  await page.getByRole('button',{name:'New figure',exact:true}).click();
  await page.getByRole('button',{name:'Create figure',exact:true}).click();await saved();
  await check('science rows have bounded previews and unavailable disciplines remain hidden',async()=>{
    await panel.locator('[data-navigation-id="science-biology"]').waitFor();
    assert.equal(await panel.locator('.asset-card').count(),0);
    assert.ok(await panel.locator('.asset-results img').count()<20);
    assert.equal(await panel.locator('[data-navigation-id="science-astronomy"]').count(),0);
    await page.screenshot({path:directory+'/science-root.png'});
  });
  await check('Biology to organelles grows on scroll and back restores focus',async()=>{
    await panel.locator('[data-navigation-id="science-biology"]').click();
    await panel.locator('[data-navigation-id="category-cells"]').click();
    await settled();
    assert.equal(await panel.locator('.asset-card').count(),12);
    const firstId=await panel.locator('.asset-card').first().getAttribute('data-asset-id');
    await panel.locator('.asset-results').evaluate(element=>element.scrollTop=element.scrollHeight);
    await page.waitForFunction(()=>document.querySelectorAll('.science-assets-panel .asset-card').length===24);
    assert.equal(await panel.locator('.asset-card').first().getAttribute('data-asset-id'),firstId);
    await panel.getByRole('button',{name:'Back',exact:true}).click();
    assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('data-navigation-id')),'category-cells');
    const container=panel.locator('.asset-results');await container.evaluate(element=>element.scrollTop=element.scrollHeight);
    const scroll=await container.evaluate(element=>element.scrollTop);
    await panel.locator('[data-navigation-id="category-imaging"]').click();
    await panel.getByRole('button',{name:'Back',exact:true}).click();
    // Focus restoration does not scroll the parent back to its beginning.
    assert.equal(await container.evaluate(element=>element.scrollTop),scroll);
    await panel.locator('[data-navigation-id="category-cells"]').click();
  });
  await check('global search inside Biology, explicit scoped zero results and location restoration',async()=>{
    await search.fill('laptop');await settled();
    await panel.locator('.asset-card').filter({hasText:'Laptop'}).first().waitFor();
    await panel.getByRole('button',{name:'This category',exact:true}).click();await settled();
    assert.equal(await panel.locator('.asset-card').count(),0);
    await panel.getByRole('button',{name:'All sciences',exact:true}).first().click();await settled();
    assert.ok(await panel.locator('.asset-card').count()>0);
    await search.fill('');await settled();
    assert.ok(await panel.getByRole('navigation',{name:'Library location'}).getByText('Cells & organelles',{exact:true}).count()>0);
    assert.equal(await panel.locator('.asset-card').count(),24);
  });
  await check('persistent filters, distinct clear actions and detailed licensing',async()=>{
    await panel.locator('.filters summary').click();
    await panel.getByRole('combobox',{name:'Style',exact:true}).selectOption('wireframe');await settled();
    assert.equal(await panel.locator('.asset-card').count(),0);
    await root();await panel.locator('[data-navigation-id="science-medicine"]').click();
    assert.equal(await panel.getByRole('combobox',{name:'Style',exact:true}).inputValue(),'wireframe');
    await panel.getByRole('button',{name:'Clear filters',exact:true}).first().click();await settled();
    await panel.locator('.filters summary').click();
    await search.fill('mitochondria');await settled();
    const details=panel.locator('.asset-card .asset-details').first();await details.click();
    const dialog=page.getByRole('dialog');await dialog.getByText('Scientific review',{exact:true}).waitFor();
    assert.ok((await dialog.innerText()).includes('Not assessed'));
    await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
    assert.equal(await details.evaluate(element=>element===document.activeElement),true);
  });
  await check('favorites, details insertion, credits, settled save and portable reopen',async()=>{
    const card=panel.locator('.asset-card').first();const id=await card.getAttribute('data-asset-id');
    await card.locator('.asset-favorite').click();
    await panel.getByRole('button',{name:'Favorites',exact:true}).click();
    assert.equal(await panel.locator('.asset-card').first().getAttribute('data-asset-id'),id);
    await panel.locator('.asset-details').first().click();
    await page.getByRole('dialog').getByRole('button',{name:'Add to canvas',exact:true}).click();
    await page.getByRole('dialog').getByRole('button',{name:'Close details',exact:true}).click();await saved();
    const project=await projectFile();const asset=project.assets.find(asset=>asset.id===id);assert.ok(asset?.verified);
    assert.equal(project.formatVersion,'6.0.0'); // Portable license notices require format 4 or later.
    const svg=await download('export-svg','organelles.svg');assert.ok(svg.toString().includes(asset.creator.name));
    await download('export-png','organelles.png');
    await page.locator('input[type=file][accept*=".obf"]').setInputFiles({name:'roundtrip.obf.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
    await page.getByText('Project opened',{exact:true}).waitFor();await saved();
    assert.ok((await projectFile()).assets.find(asset=>asset.id===id)?.verified);
    assert.ok(await page.evaluate(id=>JSON.parse(localStorage.getItem('openbiofigure:asset-library:v1')).favorites.includes(id),id));
    await search.fill('');await panel.getByRole('button',{name:'Recent',exact:true}).click();
    assert.equal(await panel.locator('.asset-card').first().getAttribute('data-asset-id'),id);
  });
  await check('library arrows do not nudge a selected canvas object',async()=>{
    const before=await projectFile();
    await panel.getByRole('button',{name:'Recent',exact:true}).focus();await page.keyboard.press('ArrowRight');await saved();
    assert.deepEqual((await projectFile()).objects,before.objects);
  });
  await check('French and 200 percent zoom preserve readable navigation and details',async()=>{
    const french=await projectFile();french.settings.locale='fr';
    await page.locator('input[type=file][accept*=".obf"]').setInputFiles({name:'french.obf.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(french))});
    await page.getByText('Project opened',{exact:true}).waitFor();
    await panel.getByRole('button',{name:'Toutes les sciences',exact:true}).first().click();
    await search.fill('');
    await panel.getByRole('navigation',{name:'Emplacement dans la bibliothèque'}).getByRole('button',{name:'Toutes les sciences',exact:true}).click();
    await page.evaluate(()=>document.documentElement.style.zoom='2');
    await panel.locator('[data-navigation-id="science-biology"]').click();
    await panel.locator('[data-navigation-id="category-cells"]').click();
    assert.equal(await panel.evaluate(element=>element.scrollWidth<=element.clientWidth+1),true);
    await panel.locator('.asset-details').first().click();
    const dialog=page.getByRole('dialog');await dialog.getByText('Vérification scientifique',{exact:true}).waitFor();
    assert.equal(await dialog.evaluate(element=>element.scrollWidth<=element.clientWidth+1),true);
    await page.screenshot({path:directory+'/french-zoom-details.png'});
    await dialog.getByRole('button',{name:'Fermer les détails',exact:true}).click();
  });
  assert.deepEqual(errors,[]);assert.deepEqual(externalRequests,[]);
} finally {
  await writeFile(directory+'/report.json',JSON.stringify({candidate,engine,version:browser.version(),buildIdentifier,harnessSha256,results,errors,externalRequests},null,2)+'\n');
  await browser.close();
}
