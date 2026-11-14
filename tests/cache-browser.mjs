import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {chromium,webkit} from '../app/node_modules/playwright/index.mjs';

const engine=process.env.OPENRENDER_BROWSER??'chromium';
if(!['chromium','webkit'].includes(engine))throw new Error('Unsupported browser.');
const libraryUi=process.env.OPENRENDER_LIBRARY_UI??'science';
if(!['science','shelves'].includes(libraryUi))throw new Error('Unsupported library UI.');
const manifest=JSON.parse(await readFile('app/src/assets/packs/library-manifest.json'));
const previews=JSON.parse(await readFile('app/src/assets/packs/preview-index.json'));
const byId=new Map(manifest.map(record=>[record.id,record]));
const reportDirectory='reports/cache-optimization/'+engine;
await mkdir(reportDirectory,{recursive:true});
const browser=await ({chromium,webkit}[engine]).launch({headless:true});
const results=[];
try {
  for(const dpr of [1,2]) {
    const context=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:dpr,acceptDownloads:true});
    const page=await context.newPage(),errors=[],requests=[];
    const base='http://127.0.0.1:'+(process.env.OPENRENDER_PORT??4174);
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',request=>requests.push(request.url()));
    await page.goto(base);
    await page.getByRole('button',{name:'New figure',exact:true}).click();
    await page.getByRole('button',{name:'Create figure',exact:true}).click();
    await page.getByText('Saved locally',{exact:true}).waitFor();
    const panel=page.locator(libraryUi==='science'?'.science-assets-panel':'.left-panel');
    const openGallery=async()=>{
      if(libraryUi==='shelves'){
        await panel.getByRole('textbox',{name:'Search scientific assets'}).fill('cell');
      }else{
        if(!await panel.locator('[data-navigation-id="science-biology"]').count())
          await panel.getByRole('navigation',{name:'Library location'}).getByRole('button',{name:'All sciences',exact:true}).click();
        await panel.locator('[data-navigation-id="science-biology"]').click();
        await panel.locator('[data-navigation-id="category-cells"]').click();
      }
      await panel.locator('.asset-results[aria-busy=false]').waitFor();
      // Keep the original fixed 60-drawing measurement as the gallery now appends.
      while(await panel.locator('.asset-card').count()<60) {
        const more=panel.getByRole('button',{name:'Load more',exact:true});
        await more.evaluate(button=>button.focus({preventScroll:true}));
        await more.press('Enter');
      }
    };
    await openGallery();
    await panel.locator('.asset-results[aria-busy=false]').waitFor();
    assert.equal(await panel.locator('.asset-card').count(),60);
    for(const card of (await panel.locator('.asset-card').all()).slice(0,60)) {
      await card.scrollIntoViewIfNeeded();
      await card.locator('img').evaluate(image=>image.decode());
      assert.equal(await card.locator('img').evaluate(image=>{
        const box=image.getBoundingClientRect(),container=image.parentElement.getBoundingClientRect();
        return box.width>0&&box.height>0&&box.left>=container.left&&box.right<=container.right+1&&box.top>=container.top&&box.bottom<=container.bottom+1;
      }),true,'Preview must fit inside its card without clipping.');
    }
    const cards=await panel.locator('.asset-card').evaluateAll(elements=>elements.slice(0,60).map(card=>({id:card.getAttribute('data-asset-id'),src:new URL(card.querySelector('img').currentSrc).pathname})));
    let originalBytes=0,previewBytes=0;
    const seen=new Set();
    for(const card of cards) {
      const original=byId.get(card.id).integrity.slice(7).toLowerCase();
      if(seen.has(original))continue;seen.add(original);
      originalBytes+=gzipSync(await readFile('app/public-browser/artwork/'+original+'.svg')).length;
      const bytes=await readFile('app/public-browser'+card.src);
      previewBytes+=card.src.endsWith('.svg')?gzipSync(bytes).length:bytes.length;
      if(card.src.startsWith('/thumbnails/'))assert.equal(requests.some(url=>url===base+'/artwork/'+original+'.svg'),false,'Raster card downloaded its original');
      const response=await context.request.get(base+card.src);
      assert.equal(response.status(),200);
      assert.match(response.headers()['cache-control'],/max-age=31536000, immutable/);
      assert.equal(response.headers()['content-type'],card.src.endsWith('.svg')?'image/svg+xml':'image/webp');
      assert.equal(response.headers()['set-cookie'],undefined);
      assert.equal(createHash('sha256').update(await response.body()).digest('hex'),card.src.split('/').pop().split('.')[0]);
    }
    const missing=await context.request.get(base+'/thumbnails/'+'0'.repeat(64)+'.webp');
    assert.equal(missing.status(),404);assert.equal(missing.headers()['cache-control'],'no-store');
    await panel.locator('.asset-card').first().scrollIntoViewIfNeeded();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await page.screenshot({path:reportDirectory+'/gallery-dpr'+dpr+'.png'});
    for(const card of (await panel.locator('.asset-card').all()).slice(0,3)) {
      await card.locator('.asset-add').click();
      await page.getByText('Saved locally',{exact:true}).waitFor();
    }
    const downloading=page.waitForEvent('download');
    await page.getByTestId('save-project').click();
    const download=await downloading,file=reportDirectory+'/figure-dpr'+dpr+'.obf.json';await download.saveAs(file);
    const project=JSON.parse(await readFile(file));
    assert.equal(project.assets.length,3);
    for(const asset of project.assets){assert.ok(asset.svg.includes('<svg'));assert.equal(asset.verified,true);assert.equal(asset.svg.includes('image/webp'),false);}
    assert.deepEqual(errors,[]);
    assert.equal(requests.some(url=>!url.startsWith(base+'/')&&!url.startsWith('data:')&&!url.startsWith('blob:')),false);
    // Native cache remains enabled throughout; navigation in the same context must reuse immutable images.
    const imagePaths=new Set(cards.map(card=>card.src));
    await page.reload();
    await page.getByTestId('workspace').waitFor();
    await page.getByText('Saved locally',{exact:true}).waitFor();
    await panel.locator('.asset-results[aria-busy=false]').waitFor();
    await openGallery();
    await panel.locator('.asset-results[aria-busy=false]').waitFor();
    for(const card of (await panel.locator('.asset-card').all()).slice(0,60)) {
      await card.scrollIntoViewIfNeeded();await card.locator('img').evaluate(image=>image.decode());
    }
    const entries=await page.evaluate(()=>performance.getEntriesByType('resource').map(entry=>({path:new URL(entry.name).pathname,transferSize:entry.transferSize,decodedBodySize:entry.decodedBodySize})));
    const imageEntries=entries.filter(entry=>imagePaths.has(entry.path));
    await writeFile(reportDirectory+'/warm-resources-dpr'+dpr+'.json',JSON.stringify(imageEntries,null,2)+'\n');
    assert.ok(imageEntries.length>0,'Warm revisit must request the same gallery images.');
    assert.equal(imageEntries.some(entry=>entry.transferSize>0),false,'Warm gallery retransferred immutable images: '+JSON.stringify(imageEntries.filter(entry=>entry.transferSize>0)));
    results.push({dpr,cards:cards.length,originalGzipBytes:originalBytes,selectedPreviewBytes:previewBytes,reduction:1-previewBytes/originalBytes,warmImages:imageEntries.length,warmTransferBytes:imageEntries.reduce((sum,entry)=>sum+entry.transferSize,0),inserted:project.assets.length,errors});
    await context.close();
  }
  await writeFile(reportDirectory+'/results.json',JSON.stringify({engine,results},null,2)+'\n');
  console.log(JSON.stringify({engine,results}));
} finally {await browser.close();}
