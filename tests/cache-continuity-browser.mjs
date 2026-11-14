import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile, readdir, mkdir, writeFile} from 'node:fs/promises';
import {resolve,sep,extname} from 'node:path';
import {chromium,webkit} from '../app/node_modules/playwright/index.mjs';

const [oldArgument,nextArgument,rollbackArgument]=process.argv.slice(2);
if(!oldArgument||!nextArgument||!rollbackArgument)throw new Error('Provide old, next and retained rollback public directories.');
const directories=[oldArgument,nextArgument,rollbackArgument].map(value=>resolve(value));
const engine=process.env.OPENRENDER_BROWSER??'chromium';
if(!['chromium','webkit'].includes(engine))throw new Error('Unsupported engine.');
let current=directories[0];
const config=JSON.parse(await readFile('app/vercel.json'));
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.webp':'image/webp','.woff2':'font/woff2','.json':'application/json','.txt':'text/plain'};
const misses=[];
const server=createServer(async(request,response)=>{
  try{
    const url=new URL(request.url,'http://127.0.0.1'),pathname=decodeURIComponent(url.pathname);
    const file=resolve(current,'.'+(pathname==='/'?'/index.html':pathname));
    if(!file.startsWith(current+sep))throw new Error('Invalid path.');
    const bytes=await readFile(file);
    response.writeHead(200,{...config.routes[0].headers,'Content-Type':mime[extname(file)]??'application/octet-stream',
      'Cache-Control':/^\/(assets|artwork|thumbnails)\//.test(pathname)?'public, max-age=31536000, immutable':'no-cache'}).end(bytes);
  }catch{
    misses.push(request.url);response.writeHead(404,{'Cache-Control':'no-store'}).end();
  }
});
await new Promise(accept=>server.listen(0,'127.0.0.1',accept));
const base='http://127.0.0.1:'+server.address().port;
const browser=await ({chromium,webkit}[engine]).launch({headless:true});
const results=[];
try{
  for(const [label,start,end] of [['old-tab-after-deploy',0,1],['new-tab-after-retained-rollback',1,2]]){
    current=directories[start];
    const context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true});
    const page=await context.newPage(),errors=[],requested=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',request=>requested.push(new URL(request.url()).pathname));
    await page.goto(base);
    await page.getByRole('button',{name:'New figure',exact:true}).waitFor();
    assert.equal(requested.some(url=>url.includes('/AssetsPanel-')),false,'Gallery must remain unrequested until after deployment switch.');
    current=directories[end];
    await page.getByRole('button',{name:'New figure',exact:true}).click();
    await page.getByRole('button',{name:'Create figure',exact:true}).click();
    await page.getByText('Saved locally',{exact:true}).waitFor();
    await page.getByRole('textbox',{name:'Search scientific assets'}).fill('Mitochondria');
    const card=page.locator('.asset-card').filter({has:page.getByText('Mitochondria',{exact:true})}).first();
    await card.locator('img').evaluate(image=>image.decode());
    await card.locator('.asset-add').click();await page.getByText('Saved locally',{exact:true}).waitFor();
    const downloadEvent=page.waitForEvent('download');await page.getByTestId('save-project').click();
    const download=await downloadEvent;
    const output='reports/cache-optimization/'+engine;await mkdir(output,{recursive:true});
    const file=output+'/'+label+'.obf.json';await download.saveAs(file);
    const project=JSON.parse(await readFile(file));assert.equal(project.assets.length,1);assert.equal(project.assets[0].verified,true);
    const worker=(await readdir(resolve(directories[start],'assets'))).find(file=>/^dataWorker-.+\.js$/.test(file));
    assert.ok(worker);const response=await context.request.get(base+'/assets/'+worker);assert.equal(response.status(),200);
    assert.deepEqual(await response.body(),await readFile(resolve(directories[start],'assets',worker)));
    assert.ok(requested.some(url=>url.includes('/AssetsPanel-')));assert.deepEqual(errors,[]);assert.deepEqual(misses,[]);
    results.push({label,lazyGalleryLoaded:true,originalInserted:true,workerRetained:true,errors});await context.close();
  }
  await writeFile('reports/cache-optimization/'+engine+'/continuity.json',JSON.stringify({engine,results,misses},null,2)+'\n');
  console.log(JSON.stringify({engine,results,misses}));
}finally{await browser.close();await new Promise(accept=>server.close(accept));}
