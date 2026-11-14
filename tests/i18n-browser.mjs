import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {JSDOM} from 'jsdom';
import {chromium} from '../app/node_modules/playwright/index.mjs';
import locales from '../app/src/i18n/locales.json' with {type:'json'};
import {publishedPages,pageMetadata} from '../scripts/seo.mjs';
import product from '../product.json' with {type:'json'};
const base='http://127.0.0.1:'+(process.env.OPENRENDER_PORT??4174),reportDirectory='reports/i18n';
const common=Object.fromEntries(await Promise.all(locales.map(async({code})=>[code,JSON.parse(await readFile(`app/src/i18n/resources/${code}/common.json`,'utf8'))])));
const browser=await chromium.launch({headless:true});
await mkdir(reportDirectory,{recursive:true});
const errors=[],artwork=[],results=[];
try {
 const context=await browser.newContext({viewport:{width:1600,height:1000},acceptDownloads:true});
 const page=await context.newPage();
 page.on('pageerror',error=>errors.push(error.message));
 page.on('request',request=>{if(/\/(artwork|thumbnails)\//.test(request.url()))artwork.push(request.url());});
 for(const entry of publishedPages){
  const response=await context.request.get(base+entry.path);assert.equal(response.status(),200,entry.path);
  const html=await response.text(),document=new JSDOM(html).window.document,expected=pageMetadata(entry.locale,entry);
  assert.equal(response.headers()['cache-control'],'no-cache');
  assert.equal(document.documentElement.lang,entry.locale);assert.equal(document.title,expected.title);
  for(const name of ['description','keywords'])assert.equal(document.querySelector(`meta[name=${name}]`).content,expected[name]);
  assert.equal(document.querySelector('link[rel=canonical]').href,expected.url);
  assert.equal(document.querySelectorAll('link[hreflang]').length,10);
  assert(!document.body.textContent.includes('undefined'));assert(document.querySelector('h1'));
  if(entry.kind==='app')assert.equal(document.querySelector('h1').textContent,common[entry.locale]['Create an editable scientific figure']);
  else assert.equal(document.querySelectorAll('section').length,10);
 }
 for(const {code,path} of locales){
  if(code!=='en'){
   const response=await context.request.get(base+'/'+code+'?test=1',{maxRedirects:0});assert.equal(response.status(),308);assert.equal(response.headers().location,path+'?test=1');
  }
  await page.goto(base+path);await page.locator('.brand-mark').waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'),code);
  assert.equal(await page.locator('h1').first().innerText(),common[code]['Create an editable scientific figure']);
  await page.getByRole('button',{name:common[code].Settings,exact:true}).click();
  await page.getByRole('button',{name:common[code].Appearance,exact:true}).click();
  await page.getByRole('heading',{name:common[code].Appearance,exact:true}).waitFor();
  results.push('home/settings '+code);
 }
 assert.deepEqual(artwork,[],'No artwork before opening gallery');
 for(const path of ['/xx/','/en/','/fr/unknown','/assets/missing.js']){const response=await context.request.get(base+path);assert.equal(response.status(),404);assert.equal(response.headers()['cache-control'],'no-store');}
 const noJs=await browser.newContext({javaScriptEnabled:false});
 const staticPage=await noJs.newPage();await staticPage.goto(base+'/ru/');
 assert.equal(await staticPage.locator('h1').innerText(),common.ru['Create an editable scientific figure']);
 assert.equal(await staticPage.getByRole('link',{name:common.ru.Documentation,exact:true}).getAttribute('href'),'/ru/help.html');await noJs.close();
 await page.goto(base);await page.locator('.brand-mark').waitFor();
 await page.getByRole('button',{name:'New figure',exact:true}).click();await page.getByRole('button',{name:'Create figure',exact:true}).click();
 await page.getByTestId('add-rectangle').waitFor();await page.getByTestId('add-rectangle').click();
 await page.locator('.save-status').filter({hasText:'Saved locally'}).waitFor();
 await page.evaluate(()=>{window.__languageCanvas=document.querySelector('canvas');});
 async function snapshot(){const download=page.waitForEvent('download');await page.getByTestId('save-project').click();const file=await download;const path=await file.path();return JSON.parse(await readFile(path,'utf8'));}
 const original=await snapshot();assert.equal(original.objects.length,1);
 async function language(code){await page.locator('.application-menu-bar .language-picker summary').click();await page.locator(`.application-menu-bar .language-picker a[lang=${code}]`).click();await page.waitForFunction(language=>document.documentElement.lang===language,code);}
 for(const {code}of locales){
  await language(code);
  assert(await page.evaluate(()=>document.querySelector('canvas')===window.__languageCanvas),code+' editor remains mounted');
  assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'),product.siteOrigin+locales.find(item=>item.code===code).path);
  assert.deepEqual(await snapshot(),original,code+' portable content is unchanged');
  assert.equal(await page.getByTestId('undo').isEnabled(),true);
  assert(await page.locator('.left-tabs').evaluate(element => [...element.querySelectorAll('.tab-label')].every(label => {
   const text=label.getBoundingClientRect(),button=label.closest('button').getBoundingClientRect();
   return text.left >= button.left && text.right <= button.right;
  })),code+' translated tab labels stay inside their buttons');
 }
 await page.goBack();await page.waitForFunction(()=>document.documentElement.lang==='pl');
 assert.deepEqual(await snapshot(),original);await page.goForward();await page.waitForFunction(()=>document.documentElement.lang==='ru');
 await page.getByTestId('undo').click();assert.equal((await snapshot()).objects.length,0);await page.getByTestId('redo').click();assert.deepEqual(await snapshot(),original);
 results.push('nine switches/back/forward preserve canvas, project and undo');
 await language('en');
 // Interrupt a language resource download; the active figure must remain mounted.
 const failContext=await browser.newContext({viewport:{width:1600,height:1000},acceptDownloads:true});
 const fail=await failContext.newPage();await fail.goto(base);await fail.locator('.brand-mark').waitFor();
 await fail.getByRole('button',{name:'New figure',exact:true}).click();await fail.getByRole('button',{name:'Create figure',exact:true}).click();await fail.getByTestId('add-rectangle').waitFor();
 await fail.getByTestId('add-rectangle').click();
 await fail.evaluate(()=>{window.__languageCanvas=document.querySelector('canvas');});
 await fail.route('**/assets/common-*.json',route=>route.abort('failed'));
 await fail.locator('.language-picker summary').click();await fail.locator('.language-picker a[lang=de]').click();await fail.locator('.language-picker [role=alert]').waitFor();
 assert.equal(await fail.locator('html').getAttribute('lang'),'en');assert.equal(new URL(fail.url()).pathname,'/');assert(await fail.evaluate(()=>document.querySelector('canvas')===window.__languageCanvas));
 await fail.unroute('**/assets/common-*.json');
 await fail.locator('.language-picker a[lang=de]').click();await fail.waitForFunction(()=>document.documentElement.lang==='de');
 assert(await fail.evaluate(()=>document.querySelector('canvas')===window.__languageCanvas));
 // Hold a slower request, then complete a newer one; the older response must
 // not overwrite the final URL, head, preference or language.
 let held,resolveHeld;const holding=new Promise(resolve=>{resolveHeld=resolve;});
 await fail.route('**/assets/common-*.json',route=>{if(!held){held=route;resolveHeld();}else return route.continue();});
 await fail.locator('.language-picker summary').click();await fail.locator('.language-picker a[lang=pl]').click();await holding;
 await fail.locator('.language-picker a[lang=fi]').click();await fail.waitForFunction(()=>document.documentElement.lang==='fi');
 await held.continue();await fail.waitForLoadState('networkidle');await fail.waitForFunction(()=>!document.querySelector('.language-picker[aria-busy="true"]'));
 assert.equal(await fail.locator('html').getAttribute('lang'),'fi');assert.equal(new URL(fail.url()).pathname,'/fi/');
 assert.equal(await fail.evaluate(()=>localStorage.getItem('drawplotia:interface-language:v1')),'fi');
 await failContext.close();results.push('failed chunk retry and overlapping switches preserve editor');
 // Import a table, hold the source draft, switch with browser history while the
 // modal owns focus, then apply a plot and verify scientific results survive.
 await page.getByTestId('insert-plot').click();await page.getByRole('button',{name:'Import data',exact:true}).click();
 const source='Group,Value\nA,1\nA,2\nA,3\nB,4\nB,5\nB,6';
 await page.getByRole('textbox',{name:'Paste data',exact:true}).fill(source);
 await page.waitForFunction(()=>document.querySelector('.data-preview-scroll tbody')?.children.length===6);
 await page.locator('.data-dialog .language-picker summary').click();await page.locator('.data-dialog .language-picker a[lang=fi]').click();await page.waitForFunction(()=>document.documentElement.lang==='fi');
 assert.equal(await page.locator('.data-dialog textarea').first().inputValue(),source);
 await page.locator('.data-dialog .language-picker summary').click();await page.locator('.data-dialog .language-picker a[lang=en]').click();await page.waitForFunction(()=>document.documentElement.lang==='en');
 await page.getByRole('button',{name:'Continue to plot',exact:true}).click();
 await page.locator('.plot-panel').first().waitFor();
 const test=page.getByRole('combobox',{name:'Statistical test',exact:true});await test.selectOption('welch');
 // The comparison configuration is independent of language and never selected automatically.
 await page.getByRole('combobox',{name:'Group A',exact:true}).selectOption({label:'A'});await page.getByRole('combobox',{name:'Group B',exact:true}).selectOption({label:'B'});
 await page.getByRole('dialog').getByRole('button',{name:'Apply',exact:true}).click();await page.locator('.data-dialog').waitFor({state:'detached'});
 const plotted=await snapshot();assert.equal(plotted.datasets.length,1);const plot=plotted.objects.find(object=>object.kind==='plot');assert(plot?.plot.result?.comparisons.length);
 await language('ru');assert.deepEqual(await snapshot(),plotted,'statistics and imported data unchanged');
 await page.locator('.save-status').filter({hasText:common.ru['Saved locally']}).waitFor();
 await page.reload();await page.getByTestId('save-project').waitFor();assert.deepEqual(await snapshot(),plotted,'localized reload restores saved figure');
 await page.screenshot({path:reportDirectory+'/russian-editor.png',fullPage:true});results.push('data draft and applied statistics survive switch and reload');
 // Expected route.abort in the separate failure context does not count as an app error.
 assert.deepEqual(errors,[]);
 const buildIdentifier=createHash('sha256').update(await readFile('app/dist/index.html')).digest('hex');
 await writeFile(reportDirectory+'/browser.json',JSON.stringify({passed:true,buildIdentifier,staticPages:publishedPages.length,results,errors},null,2)+'\n');
 console.log(JSON.stringify({passed:true,buildIdentifier,results}));
}finally{await browser.close();}
