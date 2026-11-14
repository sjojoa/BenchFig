import './dom-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { projectCatalog, validatePreviewIndex } from '../scripts/cache/runtime-data.mjs';
import { prepareRuntime } from '../scripts/cache/prepare-runtime.mjs';
import { matchesApprovedAsset } from '../app/src/domain/assets/reviewedCatalog.ts';
import { svgFingerprint } from '../app/src/domain/assets/svgFingerprint.ts';
import { getSeedPreview } from '../app/src/assets/previews.ts';
import manifest from '../app/src/assets/packs/library-manifest.json' with {type:'json'};
import archived from '../app/src/assets/packs/archived-approved.json' with {type:'json'};
import legacy from '../app/src/assets/packs/local-cc0.json' with {type:'json'};
import gallery from '../app/src/assets/packs/runtime-gallery.json' with {type:'json'};
import approved from '../app/src/assets/packs/runtime-approved.json' with {type:'json'};

test('runtime projections cover active and archived catalog with exact precedence and no audit evidence',()=>{
  const expected=projectCatalog(manifest,archived);
  assert.deepEqual(gallery,expected.gallery);
  assert.deepEqual(approved,expected.approved);
  for(const record of gallery) {
    assert.equal(Object.hasOwn(record,'evidence'),false);
    assert.equal(Object.hasOwn(record,'verified'),false);
  }
  const replacement={...manifest[0],fingerprint:'f'.repeat(64)};
  assert.deepEqual(projectCatalog([replacement],[manifest[0]]).approved,projectCatalog([replacement],[]).approved);
});

test('compact approvals preserve exact original decisions for every provenance field and structure',async()=>{
  const trusted=new Map([...archived,...manifest].map(record=>[record.id,record]));
  function previous(asset) {
    const original=trusted.get(asset.id);
    return Boolean(original&&svgFingerprint(asset.svg)===original.fingerprint&&
      JSON.stringify(asset.source)===JSON.stringify(original.source)&&
      JSON.stringify(asset.creator)===JSON.stringify(original.creator)&&
      JSON.stringify(asset.license)===JSON.stringify(original.license)&&
      JSON.stringify(asset.licenseNotices??[])===JSON.stringify(original.licenseNotices??[])&&
      asset.attribution.text===original.attribution.text);
  }
  const samples=[manifest[0],manifest.find(record=>record.licenseNotices?.length),...archived].filter(Boolean);
  for(const record of samples) {
    const asset={...record,svg:record.svg??legacy.find(item=>item.id===record.id)?.svg??await readFile('app/public-browser/artwork/'+record.integrity.slice(7).toLowerCase()+'.svg','utf8')};
    const mutations=[asset,{...asset,verified:false},{...asset,id:'unknown'},
      {...asset,source:{...asset.source,revision:'untrusted'}},
      {...asset,source:Object.fromEntries(Object.entries(asset.source).reverse())},
      {...asset,creator:{...asset.creator,name:'forged'}},
      {...asset,license:{...asset.license,attributionRequired:!asset.license.attributionRequired}},
      {...asset,licenseNotices:[]},
      {...asset,licenseNotices:[{kind:'MIT',text:'forged',sha256:'0'.repeat(64)}]},
      {...asset,attribution:{...asset.attribution,text:'forged'}},
      {...asset,svg:'<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L1 1"/></svg>'}];
    assert.equal(previous(asset),true,record.id);
    for(const item of mutations) assert.equal(matchesApprovedAsset(item),previous(item),record.id);
  }
});

test('preview generation inventory is complete, content-addressed, and runtime projections are fresh',async()=>{
  await prepareRuntime({packDirectory:'app/src/assets/packs',publicDirectory:'app/public-browser',check:true});
  const bytes=await readFile('app/src/assets/packs/library-manifest.json');
  const index=JSON.parse(await readFile('app/src/assets/packs/preview-index.json'));
  assert.throws(()=>validatePreviewIndex({...index,manifestSha256:'0'.repeat(64)},manifest,bytes));
  const tampered=structuredClone(index);
  tampered.records[Object.keys(tampered.records)[0]].card.url='https://evil.invalid/';
  assert.throws(()=>validatePreviewIndex(tampered,manifest,bytes));
  for(const record of manifest) {
    const preview=getSeedPreview(record);
    assert.match(preview.src,/^\/(?:artwork\/[a-f0-9]{64}\.svg|thumbnails\/[a-f0-9]{64}\.webp)$/);
    assert.deepEqual(getSeedPreview({...record,integrity:'forged',source:{assetUrl:'https://evil.invalid/'}}),preview);
  }
  assert.throws(()=>getSeedPreview({id:'unknown'}));
});
