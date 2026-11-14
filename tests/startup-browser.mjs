import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {chromium, webkit} from '../app/node_modules/playwright/index.mjs';
import locales from '../app/src/i18n/locales.json' with {type:'json'};
import {publishedPages, pageMetadata} from '../scripts/seo.mjs';
import {JSDOM} from 'jsdom';
import {FIGURE_TEMPLATES} from '../app/src/domain/templates/catalog.ts';

const engine=process.env.OPENRENDER_BROWSER??'chromium';
assert(['chromium','webkit'].includes(engine));
const base='http://127.0.0.1:'+(process.env.OPENRENDER_PORT??4175);
const directory='reports/startup-complete/'+engine;
await mkdir(directory,{recursive:true});
// Screenshots of intentionally held fonts must not wait for document.fonts.ready.
process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY='1';
const browser=await ({chromium,webkit}[engine]).launch({headless:true});
const results=[];
async function completeHome(page, copy) {
  assert.equal(await page.locator('#templates-title').innerText(),copy['Figure templates']);
  assert.equal(await page.locator('#recent-title').innerText(),copy['Recent projects']);
  assert.equal(await page.locator('.start-template').count(),6);
  assert.deepEqual(await page.locator('.start-template strong').allTextContents(),FIGURE_TEMPLATES.map(item=>copy[item.title]));
  assert.deepEqual(await page.locator('.start-template small').allTextContents(),FIGURE_TEMPLATES.map(item=>copy[item.description]));
  assert.equal(await page.locator('.start-template-preview i').count(),24);
  assert.deepEqual(await page.locator('.start-actions button').allTextContents(),[copy['New figure'],copy['Open project']]);
  assert.equal(await page.locator('.start-header-actions button').innerText(),copy.Settings);
  assert(await page.locator('.recent-section .empty-state').isVisible());
  assert(await page.locator('.sheet-title-block').isVisible());
}
async function homeGeometry(page) {
  return page.evaluate(()=>{
    // The migration banner is production-only. Compare the entire sheet layout
    // relative to its hero, independently of the local test server's origin.
    const top=document.querySelector('.start-hero-layout').getBoundingClientRect().top;
    const selectors=['.start-hero-layout','.start-actions','.start-template-grid','.start-template','.recent-section','.empty-state','.sheet-title-block'];
    return Object.fromEntries(selectors.map(selector=>{
      const {x,y,width,height}=document.querySelector(selector).getBoundingClientRect();
      return [selector,{x,y:y-top,width,height}];
    }));
  });
}
function unchangedGeometry(before,after) {
  for(const selector of Object.keys(before))for(const dimension of ['x','y','width','height'])
    assert(Math.abs(before[selector][dimension]-after[selector][dimension])<2,`${selector} ${dimension}: ${before[selector][dimension]} -> ${after[selector][dimension]}`);
}
async function paintedFonts(page) {
  // WebKit's document.fonts.ready also waits for the held module/load event.
  // Check the fonts used by the painted elements without releasing that gate.
  await page.waitForFunction(()=>[...document.querySelectorAll('.start-screen *')].every(element=>{
    const font=getComputedStyle(element).font;
    return !font || document.fonts.check(font,element.textContent || 'A');
  }));
}
async function styled(page, scheme) {
  const styles=await page.locator('[data-startup-shell]').evaluate(element=>{
    const hero=element.querySelector('.start-hero-layout');
    const heading=element.querySelector('h1');
    return {grid:getComputedStyle(hero).display,headingSize:parseFloat(getComputedStyle(heading).fontSize),
      background:getComputedStyle(element.querySelector('.sheet-frame')).backgroundColor,
      color:getComputedStyle(element).color,flags:element.querySelectorAll('.language-flag').length,
      width:element.querySelector('.language-flag').getBoundingClientRect().width,
      trustList:getComputedStyle(element.querySelector('.start-trust-line')).listStyleType};
  });
  assert.equal(styles.grid,'grid');assert(styles.headingSize>=40);
  assert.equal(styles.background,scheme==='dark'?'rgb(23, 36, 64)':'rgb(251, 252, 252)');
  assert.equal(styles.color,scheme==='dark'?'rgb(227, 234, 244)':'rgb(24, 35, 58)');
  assert.equal(styles.flags,10);assert.equal(styles.width,27);assert.equal(styles.trustList,'none');
  assert(await page.locator('[data-startup-shell] h1').isVisible());
}
try {
  // Inspect real HTML with no JavaScript: translations, styles, and CSP still work.
  for(const scheme of ['light','dark']) {
    const context=await browser.newContext({javaScriptEnabled:false,colorScheme:scheme,viewport:{width:1440,height:1000}});
    const page=await context.newPage();
    for(const locale of locales) {
      await page.goto(base+locale.path);
      await styled(page,scheme);
      const copy=JSON.parse(await readFile(`app/src/i18n/resources/${locale.code}/common.json`));
      await completeHome(page,copy);
      assert.equal(await page.locator('[data-startup-shell] button:not([inert])').count(),0);
      assert.equal(await page.locator('h1').innerText(),copy['Create an editable scientific figure']);
      assert.equal(await page.getByRole('link',{name:copy.Documentation,exact:true}).getAttribute('href'),locale.path+'help.html');
      await page.locator('.language-picker summary').click();
      assert.equal((await page.locator('.language-picker-options').innerText()).trim(),'');
      for(const alternative of locales) assert.equal(await page.getByRole('link',{name:alternative.name,exact:true}).getAttribute('href'),alternative.path);
      results.push({locale:locale.code,scheme,noJavaScriptStyled:true,completeTranslatedHome:true});
    }
    await page.screenshot({path:directory+`/static-ru-${scheme}.png`});
    await context.close();
  }
  const metadataContext=await browser.newContext();
  for(const entry of publishedPages) {
    const response=await metadataContext.request.get(base+entry.path);
    const document=new JSDOM(await response.text()).window.document;
    const expected=pageMetadata(entry.locale,entry);
    assert.equal(document.title,expected.title);
    for(const key of ['description','keywords']) assert.equal(document.querySelector(`meta[name=${key}]`).content,expected[key]);
    assert.equal(document.querySelector('link[rel=canonical]').href,expected.url);
    assert.equal(document.querySelectorAll('link[hreflang]').length,10);
    assert(document.querySelector('head link[rel=stylesheet]'),'Render-blocking stylesheet on '+entry.path);
  }
  await metadataContext.close();
  // Hold the main JS request: first painted content must already use the home layout.
  const delayed=await browser.newContext({colorScheme:'dark',viewport:{width:1440,height:1000}});
  const page=await delayed.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  let release;const gate=new Promise(resolve=>{release=resolve;});
  await page.route('**/assets/index-*.js',async route=>{await gate;await route.continue();});
  await page.goto(base+'/fr/',{waitUntil:'commit'});
  await page.locator('[data-startup-shell] .sheet-frame').waitFor();
  await page.waitForFunction(()=>document.styleSheets.length>0);
  await styled(page,'dark');
  const french=JSON.parse(await readFile('app/src/i18n/resources/fr/common.json'));
  await completeHome(page,french);
  await paintedFonts(page);
  const before=await homeGeometry(page);
  await page.screenshot({path:directory+'/held-javascript.png'});
  release();
  await page.locator('[data-startup-shell]').waitFor({state:'detached'});
  await completeHome(page,french);
  unchangedGeometry(before,await homeGeometry(page));
  await page.screenshot({path:directory+'/interactive-home.png'});
  await page.locator('.start-actions button').first().click();
  await page.getByRole('dialog').waitFor();
  assert.deepEqual(errors,[]);await delayed.close();
  results.push({delayedJavaScriptStyled:true,completeHomeBeforeJavaScript:true,stableSectionGeometry:true,interactiveAfterRelease:true});

  // Long translations and wrapping must retain the same full page at narrow
  // widths too; the template card becomes usable without a second layout.
  const narrow=await browser.newContext({colorScheme:'light',viewport:{width:760,height:900}});
  const compact=await narrow.newPage();let releaseNarrow;
  const narrowGate=new Promise(resolve=>{releaseNarrow=resolve;});
  await compact.route('**/assets/index-*.js',async route=>{await narrowGate;await route.continue();});
  await compact.goto(base+'/ru/',{waitUntil:'commit'});
  await compact.locator('.start-template-grid').waitFor();
  await paintedFonts(compact);
  const russian=JSON.parse(await readFile('app/src/i18n/resources/ru/common.json'));
  await completeHome(compact,russian);
  const narrowBefore=await homeGeometry(compact);
  releaseNarrow();await compact.locator('[data-startup-shell]').waitFor({state:'detached'});
  await completeHome(compact,russian);
  unchangedGeometry(narrowBefore,await homeGeometry(compact));
  await compact.locator('.start-template').first().click();
  await compact.getByTestId('add-rectangle').waitFor();
  assert.equal(await compact.locator('[inert] .start-template').count(),0);
  await narrow.close();
  results.push({narrowRussianHomeComplete:true,stableSectionGeometry:true,templateOpensAfterRelease:true});

  // Hold translations and fonts independently. Saved dark mode must be applied,
  // and the live app must become usable even while font requests are pending.
  const held=await browser.newContext({colorScheme:'light',viewport:{width:1440,height:1000}});
  await held.addInitScript(()=>localStorage.setItem('openbiofigure:preferences:v2',JSON.stringify({theme:'dark'})));
  const live=await held.newPage();let releaseTranslations,releaseFonts;
  const translations=new Promise(resolve=>{releaseTranslations=resolve;});
  const fonts=new Promise(resolve=>{releaseFonts=resolve;});
  await live.route('**/assets/common-*.json',async route=>{await translations;await route.continue();});
  await live.route('**/*.woff2',async route=>{await fonts;await route.continue();});
  await live.goto(base,{waitUntil:'commit'});
  await live.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
  await styled(live,'dark');
  await completeHome(live,JSON.parse(await readFile('app/src/i18n/resources/en/common.json')));
  releaseTranslations();
  await live.locator('[data-startup-shell]').waitFor({state:'detached',timeout:15000});
  await live.getByRole('button',{name:'New figure',exact:true}).click();
  await live.getByRole('button',{name:'Create figure',exact:true}).click();
  await live.getByTestId('add-rectangle').waitFor();
  releaseFonts();await held.close();
  results.push({delayedTranslationsStyled:true,savedTheme:true,interactiveWithPendingFonts:true});
  const buildIdentifier=createHash('sha256').update(await readFile('app/dist/index.html')).digest('hex');
  await writeFile(directory+'/report.json',JSON.stringify({passed:true,engine,buildIdentifier,staticPages:publishedPages.length,results},null,2)+'\n');
  console.log(JSON.stringify({passed:true,engine,buildIdentifier,cases:results.length,staticPages:publishedPages.length}));
}finally{await browser.close();}
