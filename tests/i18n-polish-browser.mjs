import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {chromium,webkit} from '../app/node_modules/playwright/index.mjs';
import locales from '../app/src/i18n/locales.json' with {type:'json'};
import catalog from '../app/src/assets/packs/runtime-gallery.json' with {type:'json'};
const engine=process.env.OPENRENDER_BROWSER??'chromium';
if(!['chromium','webkit'].includes(engine))throw new Error('Unsupported browser');
const base='http://127.0.0.1:'+(process.env.OPENRENDER_PORT??4174),directory='reports/i18n/polish-'+engine;
await mkdir(directory,{recursive:true});
const browser=await ({chromium,webkit}[engine]).launch({headless:true}),results=[];
const dictionary=async(locale,namespace)=>JSON.parse(await readFile(`app/src/i18n/resources/${locale}/${namespace}.json`,'utf8'));
try{
 for(const {code,path,name}of locales){
  console.log('Checking',engine,code);
  const common=await dictionary(code,'common'),names=await dictionary(code,'assets');
  const context=await browser.newContext({viewport:{width:1600,height:1000},colorScheme:'dark',acceptDownloads:true});
  const page=await context.newPage(),errors=[],external=[],requests=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{const url=new URL(request.url());requests.push(url.pathname);if(url.origin!==base&&!['data:','blob:'].includes(url.protocol))external.push(request.url());});
  await page.goto(base+path);await page.locator('.brand-mark').waitFor();
  assert.equal(await page.getByRole('link',{name:common['Source code'],exact:true}).getAttribute('href'),'https://github.com/GPTchatly/DrawPlotia');
  assert(!requests.some(path=>/\/assets\/assets-.*\.json$/.test(path)),'Home must not load image names');
  const picker=page.locator('.start-header .language-picker');
  assert.equal(await picker.locator('summary').innerText(),'');
  assert.equal(await picker.locator('summary').getAttribute('title'),name);
  await picker.locator('summary').click();
  assert.equal(await picker.locator('.language-picker-options img').count(),9);
  assert.equal((await picker.locator('.language-picker-options').innerText()).trim(),'');
  for(const language of locales)assert.equal(await picker.getByRole('link',{name:language.name,exact:true}).getAttribute('href'),language.path);
  const dark=await picker.locator('.language-picker-options').evaluate(element=>{
   const style=getComputedStyle(element),root=getComputedStyle(document.documentElement);
   return {background:style.backgroundColor,color:style.color,raised:root.getPropertyValue('--color-surface-raised').trim(),selected:getComputedStyle(element.querySelector('[aria-current]')).backgroundColor};
  });
  assert.equal(dark.background,'rgb(23, 36, 64)');assert.equal(dark.color,'rgb(227, 234, 244)');assert.equal(dark.selected,'rgb(34, 50, 79)');
  if(code==='en'){
   await page.screenshot({path:directory+'/dark-flags.png'});
   await page.emulateMedia({colorScheme:'light'});
   assert.equal(await picker.locator('.language-picker-options').evaluate(element=>getComputedStyle(element).backgroundColor),'rgb(251, 252, 252)');
   await page.evaluate(()=>document.documentElement.dataset.theme='dark');
   assert.equal(await picker.locator('.language-picker-options').evaluate(element=>getComputedStyle(element).backgroundColor),'rgb(23, 36, 64)');
  }
  await picker.locator('summary').click();
  await page.getByRole('button',{name:common['New figure'],exact:true}).click();
  await page.getByRole('button',{name:common['Create figure'],exact:true}).click();
  await page.locator('.science-assets-panel').waitFor();
  await page.waitForFunction(()=>{
   const input=document.querySelector('[data-asset-search]');
   return input && !input.closest('[inert]');
  });
  const search=page.locator('[data-asset-search]');
  for(const sourceTitle of ['Mouse','DNA double helix','IEC Capacitor','Snow (weather symbol)']){
   const asset=catalog.find(asset=>asset.title===sourceTitle);assert(asset,sourceTitle);
   const title=names[asset.id];
   await search.fill(title);
   const card=page.locator(`.asset-card[data-asset-id="${asset.id}"]`);
   try{await card.waitFor({timeout:15000});}catch(error){
    await page.screenshot({path:directory+'/failure-'+code+'.png'});
    await writeFile(directory+'/failure-'+code+'.json',JSON.stringify({locale:code,sourceTitle,title,url:page.url(),errors,requests,search:await search.inputValue(),cards:await page.locator('.asset-card').evaluateAll(cards=>cards.map(card=>({id:card.dataset.assetId,text:card.textContent}))),alerts:await page.getByRole('alert').allTextContents()},null,2));
    throw error;
   }assert.equal(await card.locator('.asset-card-copy strong').innerText(),title);
   await card.locator('.asset-details').click();
   const details=page.locator('.asset-detail-dialog');
   assert.equal(await details.locator('h2').innerText(),title);
   assert.equal(await details.locator('.asset-detail-preview').getAttribute('alt'),title);
   if(sourceTitle==='IEC Capacitor'){
    const options=await details.locator('select option').evaluateAll(elements=>elements.map(element=>({id:element.value,text:element.textContent})));
    assert(options.length>1,'Capacitor variants are available');
    for(const option of options)assert(option.text.startsWith(names[option.id+'@variant']??names[option.id]),code+' variant '+option.id);
   }
   await details.getByRole('button',{name:common['Close details'],exact:true}).click();
   if(sourceTitle==='DNA double helix'){
    await card.locator('.asset-add').click();await page.locator('.save-status').filter({hasText:common['Saved locally']}).waitFor();
    assert.equal(await page.getByRole('textbox',{name:common['Layer name'],exact:true}).inputValue(),title);
    assert((await page.locator('.status-center .status-value').innerText()).includes(title));
    await page.locator('.right-panel [role=tab]').nth(1).click();
    assert.equal(await page.locator('.layer-main strong').innerText(),title);
    const download=page.waitForEvent('download');await page.getByTestId('save-project').click();
    const file=await download,project=JSON.parse(await readFile(await file.path(),'utf8'));
    assert.equal(project.assets[0].title,sourceTitle);assert.equal(project.objects[0].name,sourceTitle);
    assert.equal(project.assets[0].attribution.text,asset.attribution.text);
    await page.locator('.right-panel [role=tab]').nth(0).click();
    await page.getByRole('textbox',{name:common['Layer name'],exact:true}).fill('My custom image');
    await page.locator('.application-menu-bar .language-picker summary').click();
    const next=code==='en'?'ru':'en';await page.locator(`.application-menu-bar .language-picker a[lang=${next}]`).click();
    await page.waitForFunction(code=>document.documentElement.lang===code,next);
    assert.equal(await page.locator('.inspector-content input').first().inputValue(),'My custom image');
    await page.locator('.application-menu-bar .language-picker summary').click();await page.locator(`.application-menu-bar .language-picker a[lang=${code}]`).click();
    await page.waitForFunction(code=>document.documentElement.lang===code,code);
   }
  }
  if(code==='ru')await page.screenshot({path:directory+'/russian-names.png'});
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  results.push({locale:code,flagsOnly:true,darkTheme:true,localizedCardsDetailsVariantsAndLayers:true,originalAttributionPreserved:true,renamedLayerPreserved:true});
  await context.close();
 }
 const buildIdentifier=createHash('sha256').update(await readFile('app/dist/index.html')).digest('hex');
 await writeFile(directory+'/report.json',JSON.stringify({engine,buildIdentifier,results},null,2)+'\n');
 console.log(JSON.stringify({engine,languages:results.length,passed:true}));
}finally{await browser.close();}
