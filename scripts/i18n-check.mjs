import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import locales from '../app/src/i18n/locales.json' with {type:'json'};
import invariants from '../app/src/i18n/invariants.json' with {type:'json'};
const root=new URL('../app/src/i18n/resources/',import.meta.url);
const read=async(locale,namespace)=>JSON.parse(await readFile(new URL(`${locale}/${namespace}.json`,root),'utf8'));
const variables=value=>[...value.matchAll(/{{\s*(\w+)\s*}}/g)].map(match=>match[1]).sort();
const plural=key=>/^(?:objectCount|projectCount|conceptCount|drawingCount)_(?:zero|one|two|few|many|other)$/.test(key);
export async function checkTranslations(){
 const errors=[],counts={};
 for(const namespace of ['common','data','help']) {
  const english=await read('en',namespace);counts[namespace]=Object.keys(english).length;
  for(const {code:locale}of locales){
   const copy=await read(locale,namespace);
   const expected=Object.keys(english).filter(key=>!plural(key)),actual=Object.keys(copy).filter(key=>!plural(key));
   for(const key of expected)if(!Object.hasOwn(copy,key))errors.push(`${locale}/${namespace}: missing ${key}`);
   for(const key of actual)if(!Object.hasOwn(english,key))errors.push(`${locale}/${namespace}: unexpected ${key}`);
   for(const [key,value] of Object.entries(copy)) {
    if(typeof value!=='string'||!value.trim()){errors.push(`${locale}/${namespace}: empty ${key}`);continue;}
    if(english[key]&&JSON.stringify(variables(value))!==JSON.stringify(variables(english[key])))errors.push(`${locale}/${namespace}: placeholders ${key}`);
    if(locale!=='en'&&value===english[key]&&!(invariants[namespace]?.[locale]??[]).includes(key))errors.push(`${locale}/${namespace}: unreviewed English ${key}`);
   }
   if(namespace==='common')for(const base of ['objectCount','projectCount','conceptCount','drawingCount'])for(const category of new Intl.PluralRules(locale).resolvedOptions().pluralCategories)
    if(!copy[base+'_'+category]||JSON.stringify(variables(copy[base+'_'+category]))!==JSON.stringify(['count']))errors.push(`${locale}: missing plural ${base}_${category}`);
  }
 }
 const taxonomy=JSON.parse(await readFile(new URL('../app/src/assets/packs/library-taxonomy.json',import.meta.url),'utf8'));
 const overlay=JSON.parse(await readFile(new URL('../app/src/i18n/taxonomy.json',import.meta.url),'utf8'));
 for(const science of taxonomy.sciences)for(const id of [science.id,...science.subcategories.map(category=>science.id+'/'+category.id)])for(const {code}of locales)
  if(!overlay[id]?.[code])errors.push(`${code}: missing taxonomy ${id}`);
 const catalog=JSON.parse(await readFile(new URL('../app/src/assets/packs/runtime-gallery.json',import.meta.url),'utf8'));
 const records=JSON.parse(await readFile(new URL('../app/src/assets/packs/library-classification.json',import.meta.url),'utf8')).records;
 const assetKeys=new Set([...catalog.map(asset=>asset.id),...records.filter(record=>record.variantLabel).map(record=>record.assetId+'@variant')]);
 const englishNames=await read('en','assets');
 const nameInvariants=JSON.parse(await readFile(new URL('../app/src/i18n/asset-name-invariants.json',import.meta.url),'utf8'));
 for(const {code}of locales){
  const names=await read(code,'assets');
  for(const key of assetKeys)if(typeof names[key]!=='string'||!names[key].trim()||names[key].length>500)errors.push(`${code}/assets: missing or invalid image name ${key}`);
  for(const key of Object.keys(names))if(!assetKeys.has(key))errors.push(`${code}/assets: unknown image ${key}`);
  if(code!=='en')for(const key of assetKeys)if(typeof names[key]==='string'&&names[key].toLowerCase()===englishNames[key]?.toLowerCase()&&!(nameInvariants[code]??[]).includes(englishNames[key]))errors.push(`${code}/assets: unreviewed English image name ${key}`);
 }
 if(errors.length)throw new Error(errors.join('\n'));
 return {languages:locales.length,namespaces:counts,taxonomyLabels:Object.keys(overlay).length,imageNames:catalog.length,variantNames:assetKeys.size-catalog.length};
}
if(process.argv[1]===fileURLToPath(import.meta.url))console.log(JSON.stringify(await checkTranslations()));
