import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {checkTranslations} from '../scripts/i18n-check.mjs';
import {locales,localeFromPath,localePath} from '../app/src/i18n/registry.ts';
import {scienceLabel,subcategoryLabel} from '../app/src/i18n/taxonomy.ts';
import {searchAssets} from '../app/src/domain/assets/search.ts';
import {seedCatalog} from '../app/src/assets/catalog.ts';
import {getAssetClassification} from '../app/src/assets/classification.ts';
import {scienceRegistry} from '../app/src/domain/assets/classification.ts';
import {createInstance} from '../app/node_modules/i18next/dist/esm/i18next.js';
import {i18n} from '../app/src/i18n/runtime.ts';
import {dataText} from '../app/src/i18n/messages.ts';
import {assetTitle,assetVariantTitle,artworkName} from '../app/src/i18n/assetNames.ts';

test('all published language resources have complete keys, variables, plurals and taxonomy overlays',async()=>{
 assert.equal((await checkTranslations()).languages,9);
 for(const locale of locales){assert.equal(localeFromPath(locale.path),locale.code);assert.equal(localePath(locale.code),locale.path);}
 for(const path of ['/xx/','/EN/','/fr/help.html','/fr/elsewhere','//ru/'])assert.equal(localeFromPath(path),null);
});
test('Russian and Polish counts follow their plural rules',async()=>{
 const i18n=createInstance(),resources={};
 for(const locale of ['ru','pl'])resources[locale]={common:JSON.parse(await readFile(`app/src/i18n/resources/${locale}/common.json`,'utf8'))};
 await i18n.init({resources,lng:'ru',fallbackLng:false,defaultNS:'common'});
 for(const locale of ['ru','pl'])for(const base of ['objectCount','projectCount','conceptCount','drawingCount'])for(const count of [0,1,2,5,11,21,22,25]){
  const category=new Intl.PluralRules(locale).select(count),expected=resources[locale].common[base+'_'+category].replace('{{count}}',count);
  assert.equal(i18n.t(base,{lng:locale,count}),expected);
 }
});
test('translated science/subcategory queries match original asset IDs',()=>{
 const asset=seedCatalog.find(item=>getAssetClassification(item.id)?.primaryPlacement.scienceId==='biology');
 assert(asset);const placement=getAssetClassification(asset.id).primaryPlacement;
 const filters={query:'',category:'',provider:'',license:'',attribution:'all'};
 for(const locale of locales){
  for(const query of [scienceLabel(placement.scienceId,locale.code),subcategoryLabel(placement.scienceId,placement.subcategoryId,locale.code)])
   assert(searchAssets([asset],{...filters,query}).some(item=>item.id===asset.id),locale.code+' '+query);
 }
 assert(scienceRegistry.every(item=>Object.keys(item.labels).sort().join(',')==='en,fr'));
});
test('known recovery notices and diagnostic parameters retain their meaning',async()=>{
 const resources={};
 for(const locale of ['en','ru'])resources[locale]={common:JSON.parse(await readFile(`app/src/i18n/resources/${locale}/common.json`,'utf8')),data:JSON.parse(await readFile(`app/src/i18n/resources/${locale}/data.json`,'utf8'))};
 await i18n.init({resources,lng:'en',fallbackLng:false,defaultNS:'common',keySeparator:false,nsSeparator:false,interpolation:{escapeValue:false}});
 const notice='This saved figure is missing or damaged and could not be opened.';
 assert.equal(dataText('en',notice),notice);
 assert.equal(dataText('ru',notice),resources.ru.common[notice]);
 assert.match(dataText('ru','Malformed quotes at row 12, column 3.'),/12.*3/);
 assert.match(dataText('ru','PNG exported at 2×'),/2×/);
});

test('every built-in image and variant has a translated display name without changing its source metadata',async()=>{
 const resources={};
 for(const {code}of locales)resources[code]={assets:JSON.parse(await readFile(`app/src/i18n/resources/${code}/assets.json`,'utf8'))};
 await i18n.init({resources,lng:'en',fallbackLng:false,keySeparator:false,nsSeparator:false});
 const original=JSON.stringify(seedCatalog);
 for(const {code}of locales)for(const asset of seedCatalog){
  assert.equal(assetTitle(asset,code),resources[code].assets[asset.id],code+' '+asset.id);
  assert.equal(artworkName(asset.title,asset.id,code),resources[code].assets[asset.id]);
  assert.equal(artworkName('My custom label',asset.id,code),'My custom label');
  if(getAssetClassification(asset.id)?.variantLabel)assert.equal(assetVariantTitle(asset,code),resources[code].assets[asset.id+'@variant']);
 }
 assert.equal(JSON.stringify(seedCatalog),original);
 assert.equal(assetTitle({id:'local-import',title:'My local image'},'ru'),'My local image');
 const filters={query:'',category:'',provider:'',license:'',attribution:'all'};
 for(const {code}of locales)for(const title of ['Mouse','DNA double helix','Mitochondrion','IEC Capacitor','Snow (weather symbol)']){
  const asset=seedCatalog.find(asset=>asset.title===title);assert(asset,title);
  const query=assetTitle(asset,code);
  assert(searchAssets(seedCatalog,{...filters,query},false,getAssetClassification,code).some(item=>item.id===asset.id),code+' '+query);
 }
});
