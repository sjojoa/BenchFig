import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {chromium,webkit} from '../app/node_modules/playwright/index.mjs';

const engine=process.env.OPENRENDER_BROWSER??'chromium';
if(!['chromium','webkit'].includes(engine))throw new Error('Unsupported browser.');
const base='http://127.0.0.1:'+(process.env.OPENRENDER_PORT??46183);
const candidateArgument=process.argv.indexOf('--candidate');
const candidate=candidateArgument<0?null:process.argv[candidateArgument+1];
if(candidate!==null&&!/^pilot-[a-z0-9-]{1,60}$/.test(candidate))throw new Error('Invalid preview candidate.');
const staging=candidate?'.local-audit/artwork-staging/'+candidate:null;
const pack=staging??'app/src/assets/packs';
const publicDirectory=staging?staging+'/build':'app/dist';
const manifest=JSON.parse(await readFile(pack+'/library-manifest.json'));
const indexBytes=await readFile(pack+'/preview-index.json'),index=JSON.parse(indexBytes);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const buildIdentifier=sha(await readFile(publicDirectory+'/index.html'));
assert.equal(sha(Buffer.from(await (await fetch(base)).arrayBuffer())),buildIdentifier,'Server differs from the preview candidate.');
const directory=staging?staging+'/preview-'+engine:'reports/cache-optimization/'+engine;
await mkdir(directory,{recursive:true});
const browser=await ({chromium,webkit}[engine]).launch({headless:true});
try{
  const page=await browser.newPage({viewport:{width:1000,height:1100}});
  await page.goto(base+'/help.html');
  const previews=[...new Map(Object.values(index.records).flatMap(pair=>[pair.card,pair.detail]).filter(row=>row.format==='webp').map(row=>[row.digest,row])).values()];
  const decoded=await page.evaluate(async previews=>{
    const errors=[];let cursor=0;
    await Promise.all(Array.from({length:8},async()=>{
      while(cursor<previews.length){const preview=previews[cursor++];
        try{const image=new Image();image.src='/thumbnails/'+preview.digest+'.webp';await image.decode();
          if(image.naturalWidth!==preview.width||image.naturalHeight!==preview.height)throw new Error('Dimension mismatch.');}
        catch(error){errors.push({digest:preview.digest,error:String(error)});}
      }
    }));return {count:previews.length,errors};
  },previews);
  assert.deepEqual(decoded.errors,[]);
  const byProvider=new Map();
  for(const record of manifest){const provider=record.source.provider;if(!byProvider.has(provider))byProvider.set(provider,record);}
  const largest=await Promise.all(manifest.map(async record=>({record,bytes:(await stat(publicDirectory+'/artwork/'+record.integrity.slice(7).toLowerCase()+'.svg')).size})));
  largest.sort((a,b)=>b.bytes-a.bytes);
  const samples=[...new Map([...byProvider.values(),...largest.slice(0,6).map(row=>row.record)].map(record=>[record.id,record])).values()].slice(0,18);
  const metrics=[];
  for(let offset=0;offset<samples.length;offset+=4){
    const rows=samples.slice(offset,offset+4).map(record=>({id:record.id,title:record.title,original:record.integrity.slice(7).toLowerCase(),preview:index.records[record.integrity.slice(7).toLowerCase()].card}));
    await page.setContent('<!doctype html><main></main>');
    metrics.push(...await page.evaluate(async rows=>{
      const main=document.querySelector('main');main.style.cssText='font:14px sans-serif;color:#222;background:#eee;padding:16px;';
      const metrics=[];
      for(const row of rows){
        const label=document.createElement('p');label.textContent=row.title+' — original / prepared preview';main.append(label);
        const reference=new Image(),preview=new Image();reference.src='/artwork/'+row.original+'.svg';preview.src='/'+(row.preview.format==='svg'?'artwork/':'thumbnails/')+row.preview.digest+'.'+row.preview.format;
        await Promise.all([reference.decode(),preview.decode()]);
        const images=[];
        for(const image of [reference,preview]){
          const canvas=document.createElement('canvas');canvas.width=row.preview.width;canvas.height=row.preview.height;
          const context=canvas.getContext('2d',{willReadFrequently:true});context.drawImage(image,0,0,canvas.width,canvas.height);images.push(context.getImageData(0,0,canvas.width,canvas.height).data);
          canvas.style.cssText='width:192px;height:192px;object-fit:contain;background:white;margin-right:20px;border:1px solid #aaa;';main.append(canvas);
        }
        let error=0;for(let i=0;i<images[0].length;i++)error+=Math.abs(images[0][i]-images[1][i]);
        metrics.push({id:row.id,meanAbsoluteChannelError:error/images[0].length});
      }return metrics;
    },rows));
    await page.screenshot({path:directory+'/fidelity-'+(offset/4+1)+'.png',fullPage:true});
  }
  const result={candidate,engine,buildIdentifier,indexSha256:sha(indexBytes),harnessSha256:sha(await readFile(new URL(import.meta.url))),decoded,metrics};
  await writeFile(staging?staging+'/preview-'+engine+'.json':directory+'/preview-validation.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
}finally{await browser.close();}
