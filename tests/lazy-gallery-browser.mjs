import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {chromium,webkit} from '../app/node_modules/playwright/index.mjs';

const engine=process.env.OPENRENDER_BROWSER??'chromium';
if(!['chromium','webkit'].includes(engine))throw new Error('Unsupported browser.');
const base='http://127.0.0.1:'+(process.env.OPENRENDER_PORT??4174);
const directory='reports/lazy-gallery/'+engine;
await mkdir(directory,{recursive:true});
const browser=await ({chromium,webkit}[engine]).launch({headless:true});
const reports=[];
try {
  for(const dpr of [1,2]) {
    const context=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:dpr,acceptDownloads:true});
    const page=await context.newPage(),images=[],errors=[],external=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',request=>{
      const url=new URL(request.url());
      if(url.origin!==base&&!['blob:','data:'].includes(url.protocol))external.push(request.url());
      if(/^\/(artwork|thumbnails)\//.test(url.pathname))images.push(url.pathname);
    });
    const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const panel=page.locator('.science-assets-panel'),cards=panel.locator('.asset-card'),scroll=panel.locator('.asset-results');
    const ready=()=>panel.locator('.asset-results[aria-busy=false]').waitFor();
    const decoded=async()=>{
      await page.waitForFunction(()=>{
        const images=[...document.querySelectorAll('.science-assets-panel .asset-card img')];
        return images.length>0&&images.every(image=>image.complete&&image.naturalWidth>0);
      });
      await frame();
    };
    const root=()=>panel.getByRole('navigation',{name:'Library location'}).getByRole('button',{name:'All sciences',exact:true}).click();
    await page.goto(base);await frame();assert.deepEqual(images,[],'Home must not request library pictures.');
    await page.getByRole('button',{name:'New figure',exact:true}).click();
    await page.getByRole('button',{name:'Create figure',exact:true}).click();
    await page.getByText('Saved locally',{exact:true}).waitFor();await ready();await frame();
    assert.equal(await cards.count(),0);assert.deepEqual(images,[],'Science navigation must not request thumbnails.');
    await panel.locator('[data-navigation-id="science-biology"]').click();await ready();await frame();
    assert.deepEqual(images,[],'Unopened subcategories must not request thumbnails.');
    await panel.locator('[data-navigation-id="category-microbiology"]').click();await ready();await decoded();
    assert.equal(await cards.count(),12,'Opening a category starts with one small batch.');
    const firstId=await cards.first().getAttribute('data-asset-id');
    const initialImages=await panel.locator('.asset-card img').count();
    assert.ok(initialImages>0&&initialImages<12,'Only nearby cards may acquire image URLs.');
    assert.equal(new Set(images).size,initialImages,'No image requests for unmounted or offscreen cards.');
    assert.equal(await cards.last().locator('img').count(),0,'Far cards have no image element or URL.');
    const initialRequests=images.length;
    await scroll.evaluate(element=>element.scrollTop=element.scrollHeight);
    await page.waitForFunction(()=>document.querySelectorAll('.science-assets-panel .asset-card').length===24);
    await decoded();
    assert.equal(await cards.first().getAttribute('data-asset-id'),firstId,'Scrolling appends; it must not replace the current page.');
    assert.ok(images.length>initialRequests);assert.ok(images.length<24);
    const oldPosition=await scroll.evaluate(element=>element.scrollTop);
    await panel.getByRole('textbox',{name:'Search scientific assets'}).fill('cell');await ready();await decoded();
    assert.equal(await cards.count(),12,'Search starts with one small batch.');
    assert.equal(await scroll.evaluate(element=>element.scrollTop),0,'New queries start at the top.');
    await scroll.evaluate(element=>element.scrollTop=element.scrollHeight);
    await page.waitForFunction(()=>document.querySelectorAll('.science-assets-panel .asset-card').length===24);
    await panel.getByRole('textbox',{name:'Search scientific assets'}).fill('neuron');await ready();await decoded();
    assert.equal(await cards.count(),12,'Changing a query discards its previous batch size.');
    // Keyboard fallback appends exactly one batch without replacing focused controls.
    const more=panel.getByRole('button',{name:'Load more',exact:true});
    await more.evaluate(button=>button.focus({preventScroll:true}));await more.press('Enter');
    assert.equal(await cards.count(),24);
    assert.equal(await more.evaluate(button=>button===document.activeElement),true);
    await panel.getByRole('textbox',{name:'Search scientific assets'}).fill('');await ready();await frame();
    assert.equal(await cards.count(),24,'Clearing search restores the expanded category.');
    assert.equal(await scroll.evaluate(element=>element.scrollTop),oldPosition,'Clearing search restores its scroll position.');
    await page.getByRole('tab',{name:'Data',exact:true}).click();await frame();
    const hiddenRequests=images.length;
    await scroll.evaluate(element=>element.scrollTop=element.scrollHeight);
    await page.waitForTimeout(250);
    assert.equal(images.length,hiddenRequests,'Hidden Assets tab must not initiate more thumbnails.');
    await page.getByRole('tab',{name:'Assets',exact:true}).click();await ready();
    await root();await panel.locator('[data-navigation-id="science-earth"]').click();
    await panel.locator('[data-navigation-id="category-patterns"]').click();await ready();await decoded();
    assert.equal(await cards.count(),10,'Switching categories cannot retain the previous result batch.');
    await cards.first().locator('.asset-add').click();await page.getByText('Saved locally',{exact:true}).waitFor();
    const pending=page.waitForEvent('download');await page.getByTestId('save-project').click();
    const download=await pending,file=directory+'/figure-dpr'+dpr+'.obf.json';await download.saveAs(file);
    const project=JSON.parse(await readFile(file));assert.equal(project.assets.length,1);
    assert.equal(project.assets[0].verified,true);assert.ok(project.assets[0].svg.includes('<svg'));
    assert.equal(project.assets[0].svg.includes('image/webp'),false);
    await page.screenshot({path:directory+'/gallery-dpr'+dpr+'.png'});
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    reports.push({dpr,initialCards:12,initialImageRequests:initialRequests,initialImages,categoryAndSearchAppend:true,hiddenTabNoRequests:true,scrollRestored:true,originalInsertion:true,errors});
    await context.close();
  }
  const buildIdentifier=createHash('sha256').update(await readFile('app/dist/index.html')).digest('hex');
  await writeFile(directory+'/report.json',JSON.stringify({engine,buildIdentifier,reports},null,2)+'\n');
  console.log(JSON.stringify({engine,reports}));
} finally {await browser.close();}
