import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import locales from '../app/src/i18n/locales.json' with { type: 'json' };
import product from '../product.json' with { type: 'json' };
import { flagImage } from '../app/src/i18n/flags.ts';
import { FIGURE_TEMPLATES } from '../app/src/domain/templates/catalog.ts';
import { createElement } from '../app/node_modules/react/index.js';
import { renderToStaticMarkup } from '../app/node_modules/react-dom/server.node.js';
import { ArrowRight, Check, FilePlus2, FolderOpen, Github, Settings } from '../app/node_modules/lucide-react/dist/esm/lucide-react.js';
import { injectMetadata, publicPath, robots, sitemap } from './seo.mjs';
const escape = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const resourceRoot = new URL('../app/src/i18n/resources/', import.meta.url);
const dictionary = async (locale, namespace) => JSON.parse(await readFile(new URL(`${locale}/${namespace}.json`, resourceRoot), 'utf8'));
function languageLinks(locale, kind, label) {
  return `<nav class="static-language-picker" aria-label="${escape(label)}">${locales.map(item => `<a href="${publicPath(item.code,kind)}" lang="${item.code}" hreflang="${item.code}" aria-label="${escape(item.name)}" title="${escape(item.name)}"${locale===item.code?' aria-current="page"':''}><img class="language-flag" src="${flagImage(item.code)}" alt=""></a>`).join('')}</nav>`;
}
export async function publicHome(locale) {
  const copy=await dictionary(locale,'common'), text=key=>{if(!copy[key])throw new Error('Missing public text: '+locale+'/'+key);return escape(copy[key]);};
  const current=locales.find(item=>item.code===locale);
  const icon=component=>renderToStaticMarkup(createElement(component,{'aria-hidden':true}));
  // Inert controls reserve their final geometry until React attaches handlers.
  // Language and documentation links remain usable without JavaScript.
  const button=(label,component,classes='button quiet')=>`<button class="${classes}" type="button" inert aria-disabled="true">${icon(component)}${text(label)}</button>`;
  // This content is visible while the JS/language resources load and without JS.
  // Use the real home layout's classes so the first paint is already styled.
  return `<main class="start-screen" data-startup-shell>
    <header class="start-header">
      <div class="brand-mark" aria-label="${escape(product.displayName)}"><svg class="brand-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="2.8" y="2.8" width="18.4" height="18.4"/><path d="M11.5 21.2v-6.4h9.7M11.5 18h9.7M16.4 14.8v6.4M6.2 6.2h6.4"/></svg><strong>${escape(product.displayName)}</strong><span class="version">${text('Rev')}${escape(product.version)}</span></div>
      <div class="start-header-actions"><nav class="language-picker" aria-label="${text('Language')}"><details><summary aria-label="${text('Language')}: ${escape(current.name)}" title="${escape(current.name)}"><img class="language-flag" src="${flagImage(locale)}" alt=""></summary><div class="language-picker-options">${locales.map(item=>`<a href="${publicPath(item.code)}" lang="${item.code}" hreflang="${item.code}" aria-label="${escape(item.name)}" title="${escape(item.name)}"${locale===item.code?' aria-current="page"':''}><img class="language-flag" src="${flagImage(item.code)}" alt=""></a>`).join('')}</div></details></nav><a class="button quiet" href="https://github.com/GPTchatly/DrawPlotia" target="_blank" rel="noreferrer">${icon(Github)}${text('Source code')}</a>${button('Settings',Settings)}</div>
    </header>
    <div class="start-content">
      <p class="settings-info-banner">${text("Used the previous website? Your saved figures stay in that browser's storage.")} <a href="${product.legacySiteOrigin}/">${text('Open the previous website')}</a> ${text('to save portable project files, then open them here.')}</p>
      <div class="sheet-frame">
        <ol class="sheet-zones is-columns" aria-hidden="true">${['1','2','3','4','5','6'].map(zone=>`<li>${zone}</li>`).join('')}</ol>
        <ol class="sheet-zones is-rows" aria-hidden="true">${['A','B','C','D'].map(zone=>`<li>${zone}</li>`).join('')}</ol>
        <div class="start-hero-layout">
          <section class="start-intro" aria-labelledby="start-title"><h1 id="start-title">${text('Create an editable scientific figure')}</h1><p>${text('Build clear vector figures with reusable scientific assets. Keep provenance attached and export locally—without an account.')}</p><div class="start-actions">${button('New figure',FilePlus2,'button primary large')}${button('Open project',FolderOpen,'button large')}</div><ul class="start-trust-line">${['Local-first','Local file export','No telemetry'].map(key=>`<li>${icon(Check)}${text(key)}</li>`).join('')}</ul></section>
          <aside class="start-companion" aria-labelledby="companion-title"><h2 id="companion-title">${text('Your first figure')}</h2><ol class="start-steps">${[['Choose a starting point','Blank canvas or editable template'],['Find scientific assets','Use scientific shapes or import a local SVG'],['Export with confidence','SVG, PNG, and attribution report']].map(([title,description])=>`<li><strong>${text(title)}</strong><small>${text(description)}</small></li>`).join('')}</ol></aside>
        </div>
        <section class="start-section" aria-labelledby="templates-title">
          <div class="section-heading"><h2 id="templates-title">${text('Figure templates')}</h2><span>${text('Fully editable')}</span></div>
          <div class="start-template-grid">${FIGURE_TEMPLATES.map(template=>`<button class="start-template" type="button" inert aria-disabled="true"><span class="start-template-sheet" aria-hidden="true"><span class="start-template-preview template-${template.preview}" style="aspect-ratio:${template.width}/${template.height}"><i></i><i></i><i></i><i></i></span></span><strong>${text(template.title)}</strong><small>${text(template.description)}</small></button>`).join('')}</div>
        </section>
        <section class="start-section recent-section" aria-labelledby="recent-title">
          <div class="section-heading"><h2 id="recent-title">${text('Recent projects')}</h2><span>${text('Stored only on this device')}</span></div>
          <div class="empty-state"><span class="empty-state-icon">${icon(FolderOpen)}</span><div><strong>${text('No recent projects yet')}</strong><p>${text('Create a figure or open a project to see it here.')}</p></div><button class="button quiet" type="button" inert aria-disabled="true">${text('Create your first figure')}${icon(ArrowRight)}</button></div>
        </section>
        <dl class="sheet-title-block"><div class="is-title"><dt>${text('Drawn with')}</dt><dd>${escape(product.displayName)}</dd></div><div><dt>${text('Rev')}</dt><dd>${escape(product.version)}</dd></div><div><dt>${text('Exports')}</dt><dd>${text('SVG · PNG · PDF')}</dd></div><div><dt>${text('Files')}</dt><dd>${text('This device only')}</dd></div><div><dt>${text('Code')}</dt><dd>Apache-2.0</dd></div></dl>
      </div>
      <noscript><p class="settings-info-banner">${text('Enable JavaScript to use the editor. Your files stay on your device.')} <a href="${publicPath(locale,'help')}">${text('Documentation')}</a></p></noscript>
    </div>
  </main>`;
}
export async function generateLanguagePages(directory, origin) {
  const template=await readFile(resolve(directory,'index.html'),'utf8');
  for(const {code:locale} of locales) {
    const folder=resolve(directory,locale==='en'?'':locale); await mkdir(folder,{recursive:true});
    const home=template.replace(/<body>[\s\S]*?<\/body>/, `<body><div id="root">${await publicHome(locale)}</div></body>`);
    await writeFile(resolve(folder,'index.html'),injectMetadata(home,locale,{origin}));
    const common=await dictionary(locale,'common'), help=await dictionary(locale,'help');
    const sections=Object.keys(help).filter(key=>key.endsWith('.title')).map(key=>key.slice(0,-6));
    const body=`<main class="start-content"><header><h1>${escape(product.displayName)} — ${escape(help.title)}</h1><p><a href="${publicPath(locale)}">${escape(common['Back to home'])}</a></p>${languageLinks(locale,'help',common.Language)}</header>${sections.map(key=>`<section id="${key}"><h2>${escape(help[key+'.title'])}</h2><p>${escape(help[key+'.body'])}</p></section>`).join('\n')}</main>`;
    const css=[...template.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)].map(match=>match[0]).join('\n');
    await writeFile(resolve(folder,'help.html'),injectMetadata(`<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="/icon.svg">${css}</head><body>${body}</body></html>`,locale,{origin,kind:'help'}));
  }
  await writeFile(resolve(directory,'robots.txt'),robots(origin));
  await writeFile(resolve(directory,'sitemap.xml'),sitemap(origin));
}
