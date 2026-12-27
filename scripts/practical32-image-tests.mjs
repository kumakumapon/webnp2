import assert from 'node:assert/strict';
import {withHddFile,assertHddProtected,fullHdd} from './kgui32-hdd-fat.mjs';
import {sampleGuiSurface} from './kgui32-live-surface.mjs';
import {inspectTransfer} from './process32-inspect.mjs';
import {bitmap,encode565} from './practical32-fixtures.mjs';
import {fnv,sha} from './practical32-harness.mjs';
const pixelHash=p=>{const b=Buffer.alloc(p.length*2);p.forEach((v,i)=>b.writeUInt16LE(v,i*2));return fnv(b);};
function rgba(value,video){if(video==='pegc'){const q=[value>>11,value>>5&63,value&31].map((v,i)=>Math.floor((Math.floor(v*255/(i===1?63:31))+25)/51)*51);value=(q[0]>>3)<<11|(q[1]>>2)<<5|(q[2]>>3);}const r=value>>11,g=value>>5&63,b=value&31;return [r<<3|r>>2,g<<2|g>>4,b<<3|b>>2,255];}
export async function imageTests(p,video,suite='images'){
 const {h,until,samples}=p;
 let fixture=p.original;const large=bitmap(384,256,24,2),formats=[8,16,32].map(bits=>bitmap(31,23,bits,bits));fixture=withHddFile(fixture,'LARGE.BMP',large.bytes);for(const image of formats)fixture=withHddFile(fixture,'B'+image.bits+'.BMP',image.bytes);
 const thumbnail=Array.from({length:64*48},(_,i)=>large.pixels[Math.floor(Math.floor(i/64)*256/48)*384+Math.floor((i%64)*384/64)]);
 const stress=suite==='surfaces',owners=stress?4:1;
 const cachePages=owners*Math.ceil(large.pixels.length*2/4096);
 // KXCSV001.KGP is the one external catalog entry on the shipped HDD.
 const catalogPages=1;
 const surfacePages=s=>s.bitmapHeap?s.bitmapHeap.pages-catalogPages-s.bitmapHeap.canvasBytes/4096:undefined;
 const vector=await h.bootHdd(fixture,true,stress?32:16);let s=await until(s=>s.bitmapHeap&&s.expanded.capacity===(stress?4:2),'image runtime profile');
 assert.equal(s.bitmapHeap.pages,catalogPages,'only the KGP2 catalog page is allocated at startup');
 assert.equal(s.bitmapHeap.canvasBytes,0);
 assert.equal(s.bitmapHeap.noImageBuffers,true,'no primary or secondary image banks before a surface arrives');
 async function accepted(id,expected){const hash=pixelHash(expected);return until(s=>{assert.notEqual(s.expanded.slots[id].state,4,'image owner fault');return s.bitmaps[id]?.consistent&&s.bitmaps[id].hash===hash&&samples(s,id)[8]===hash&&samples(s,id)[2]>0;},'accepted actual image '+id,600000);}
 async function rendered(id,secondary=false){
  await p.focus(id);await h.point(10,(await p.inspect()).gui.height-48);const s=await until(s=>s.bitmaps[id]?.draws.some(d=>d.op===4||d.op===5),'retained bitmap drawing'),b=s.bitmaps[id],image=secondary?b.secondary:b;
  const d=b.draws.find(d=>(d.op===4||d.op===5)&&d.handle===image.handle);assert(d,'visible requested surface');
  const left=b.window.x+8,top=b.window.y+30,x=left+d.x,y=top+d.y,sourceWidth=d.op===5?d.sourceWidth:d.w,sourceHeight=d.op===5?d.sourceHeight:d.h;
  let l=Math.max(x,left),t=Math.max(y,top),r=Math.min(x+d.w,b.window.x+b.window.w-8),bottom=Math.min(y+d.h,b.window.y+b.window.h-34);
  if(d.op===5&&d.clipW){l=Math.max(l,left+d.clipX);t=Math.max(t,top+d.clipY);r=Math.min(r,left+d.clipX+d.clipW);bottom=Math.min(bottom,top+d.clipY+d.clipH);}
  const width=r-l,height=bottom-t;assert(width>0&&height>0);const want=[];
  for(let row=t;row<bottom;row++)for(let col=l;col<r;col++){const sx=(d.color&65535)+Math.floor((col-x)*sourceWidth/d.w),sy=(d.color>>>16)+Math.floor((row-y)*sourceHeight/d.h);want.push(...rgba(image.pixels[sy*image.width+sx],video));}
  let actual;for(let deadline=Date.now()+30000;Date.now()<deadline;){actual=await h.page().evaluate(({x,y,w,h})=>{const src=document.querySelector('#canvas'),c=document.createElement('canvas');c.width=src.width;c.height=src.height;const g=c.getContext('2d');g.drawImage(src,0,0);return Array.from(g.getImageData(x,y,w,h).data);},{x:l,y:t,w:width,h:height});if(actual.length===want.length&&actual.every((v,i)=>i%4===3?v===want[i]:Math.abs(v-want[i])<=1))return;await h.page().waitForTimeout(100);}assert.deepEqual(actual,want,'actual visible Canvas pixels');
 }
 const transportBefore=await inspectTransfer(h.page(),s.gui.owner),started=Date.now();assert(transportBefore);
 for(let id=0;id<owners;id++){await p.launch('image',id);await p.end(id);await p.run(id,'KGIMAGE.EXE work LARGE.BMP');await accepted(id,large.pixels);}
 s=await until(s=>surfacePages(s)===cachePages,'Only one complete RGB565 front per owner remains allocated');
 const bitmapSdk=h.manifest.bitmap_sdk;
 assert.equal(s.bitmaps[0].surfacesVersion,bitmapSdk.cache_version);
 assert.equal(s.bitmaps[0].surfaceBudget,bitmapSdk.desktop_cache_budget_bytes);
 assert.equal(new Set(s.expanded.slots.slice(0,owners).map(s=>s.physical)).size,owners);
 assert(s.bitmaps.slice(0,owners).every(b=>b.width===384&&b.height===256));
 for(let id=0;id<owners;id++){await rendered(id);assert.deepEqual((await p.inspect()).bitmaps[id].pixels,large.pixels);}
 p.pass(stress?'Four independent 384x256 CPU-decoded surfaces use one committed cache per owner in the 32 MiB profile; cached pixels and focused Canvas rectangles match independent BMP decoding':'A maximum 384x256 surface has exact CPU-decoded bytes and visible Canvas pixels in the default 16 MiB profile',{surfaceBudget:s.bitmaps[0].surfaceBudget,heapPages:s.bitmapHeap.pages,canvasBytes:s.bitmapHeap.canvasBytes,owners:s.expanded.slots.slice(0,owners).map(s=>({physical:s.physical,pd:s.pd}))});
 if(stress){
  const before=await p.inspect(),inverted=large.pixels.map(v=>v^65535);await p.focus(3);
  // Watch before the input arrives. Playwright polls inside the page, so a
  // large snapshot or CDP response cannot hide an intermediate chunk.
  const old=before.bitmaps[3];
  const partialPromise=h.page().waitForFunction(sampleGuiSurface,{
   address:before.gui.address,cookie:before.gui.cookie,manager:before.expanded.address,
   capacity:before.expanded.capacity,id:3,
   previous:{generation:old.generation,token:old.token,handle:old.handle,revision:old.revision,front:old.front,bytes:196608},
  },{timeout:120000});
  void partialPromise.catch(()=>{});
  await h.page().evaluate(()=>window.np2debug.np2.sendKeys('i'));
  const partial=await partialPromise,observation=await partial.jsonValue();await partial.dispose();
  assert.equal(observation.hash,old.hash,'old complete front survives a real partial maximum-size transfer');
  const invertedHash=pixelHash(inverted);
  await until(s=>{
   const b=s.bitmaps[3];assert.notEqual(s.expanded.slots[3].state,4);
   return b?.consistent&&b.hash===invertedHash&&samples(s,3)[8]===b.hash;
  },'atomic maximum-size fourth-owner replacement',600000);
  await rendered(3);s=await until(s=>surfacePages(s)===cachePages,'Completed replacement releases the previous image');
  for(let id=0;id<3;id++){assert.deepEqual(s.bitmaps[id].pixels,large.pixels);assert.equal(s.expanded.slots[id].generation,before.expanded.slots[id].generation);assert(s.expanded.slots[id].usage.runs>before.expanded.slots[id].usage.runs);}
  const transportAfter=await inspectTransfer(h.page(),s.gui.owner),elapsedMs=Date.now()-started,delta=Object.fromEntries(Object.keys(transportAfter).map(k=>[k,(transportAfter[k]-transportBefore[k])>>>0]));assert(delta.statusRequests>0);assert(delta.uploads>0);assert(delta.statusBytes>=delta.statusRequests*72&&delta.statusBytes<=delta.statusRequests*144);assert(delta.uploadBytes>=delta.uploads*3144&&delta.uploadBytes<=delta.uploads*3216);p.pass('Real partial uploads preserve the previous complete front; measured live large-image traffic uses 72-byte status/control replies and at most 3216 bytes per upload; original 3144-byte ABI, pixels, peers and acknowledgements remain exact',{delta,elapsedMs,statusOldBytesPerRequest:6288,uploadOldBytesPerRequest:6288});
  assert.equal(sha(await h.disk('hdd')),sha(fixture));await p.cleanup(vector);p.pass('Editing the fourth maximum-size owner changes only its pixels while all three peers retain their complete private images and continue execution; all four owners reclaim XMS/DOS/guards with unchanged media');return;
 }
 const baseline=samples(await p.inspect(),0).slice(8,16);await p.appKey(0,'+');await until(s=>s.appRaw[0]?.[16]===200,'200 percent zoom');await rendered(0);await p.appKey(0,'+');await until(s=>s.appRaw[0]?.[16]===400,'400 percent zoom');await rendered(0);await p.appKey(0,'-');await p.appKey(0,'-');await p.appKey(0,'-');await until(s=>s.appRaw[0]?.[16]===50,'50 percent zoom');await rendered(0);await p.appKey(0,'0');await rendered(0);s=await p.inspect();assert.equal(samples(s)[8],baseline[0]);assert.equal(samples(s)[14],0);
 await p.appKey(0,'v');s=await until(s=>s.bitmaps[0].secondary?.valid&&s.bitmaps[0].draws.some(d=>d.handle===s.bitmaps[0].secondary.handle&&d.op===4),'second original-preview surface');assert.deepEqual(s.bitmaps[0].secondary.pixels,thumbnail);assert.notEqual(s.bitmaps[0].handle,s.bitmaps[0].secondary.handle);assert.equal(s.bitmaps[0].secondary.token,s.bitmaps[0].token);assert.equal(s.bitmaps[0].secondary.generation,s.bitmaps[0].generation);await rendered(0,true);await h.shot('zoom-and-secondary.png');await p.appKey(0,'v');
 p.pass('Actual 50/100/200/400 percent Canvas scaling and panel clipping preserve pixel/dirty state; a separately owned second surface presents the original preview');
 for(const image of formats){await p.end(0);await p.run(0,'KGIMAGE.EXE work B'+image.bits+'.BMP');await accepted(0,image.pixels);s=await until(s=>s.appRaw[0]?.[18]===image.bits,'decoded source bit depth '+image.bits);assert.equal(s.appRaw[0][18],image.bits);assert.deepEqual(s.bitmaps[0].pixels,image.pixels);await rendered(0);}
 p.pass('Indexed BMP8, RGB555 BMP16 and RGBX BMP32 execute in actual CPL3; all decoded bytes and visible pixels match independent fixtures');
 await p.end(0);await p.run(0,'KGIMAGE.EXE work LARGE.BMP');await accepted(0,large.pixels);const inverted=large.pixels.map(v=>v^65535);await p.appKey(0,'i',600000);await accepted(0,inverted);await p.appKey(0,'v');s=await until(s=>s.bitmaps[0].secondary?.valid&&s.bitmaps[0].draws.some(d=>d.handle===s.bitmaps[0].secondary.handle&&d.op===4),'original preview while edited');assert.deepEqual(s.bitmaps[0].secondary.pixels,thumbnail);assert.equal(s.bitmaps[0].hash,pixelHash(inverted));await rendered(0,true);await p.appKey(0,'v');await p.appKey(0,'CTRL+S',600000);await until(s=>samples(s)[14]===0&&samples(s)[13]===0,'large shared-I/O save',600000);const exported=await h.disk('hdd'),saved=assertHddProtected(fixture,exported),canonical=encode565(inverted,384,256);assert.deepEqual(saved.files.get('WORK/LARGE.BMP'),canonical);assert(!saved.files.has('WORK/LARGE.TMP')&&!saved.files.has('WORK/LARGE.BAK'));await p.appKey(0,'u',600000);await accepted(0,large.pixels);assert.equal(samples(await p.inspect())[14],1);await p.cleanup(vector);
 const cold=await h.bootHdd(exported);await p.launch('image');await p.end(0);await p.run(0,'KGIMAGE.EXE work LARGE.BMP');await accepted(0,inverted);assert.equal(sha(await h.disk('hdd')),sha(exported));await p.cleanup(cold);p.pass('A 294966-byte image uses common transactional persistence, retains Undo after save, and reloads exact pixels from exported HDD bytes after cold boot');
 const full=fullHdd(withHddFile(p.original,'LARGE.BMP',large.bytes)),fullVector=await h.bootHdd(full);await p.launch('image');await p.end(0);await p.run(0,'KGIMAGE.EXE work LARGE.BMP');await accepted(0,large.pixels);await p.appKey(0,'i',600000);await accepted(0,inverted);await p.appKey(0,'CTRL+S',600000);s=await until(s=>samples(s)[13]===28,'large image ENOSPC retains editing state',600000);assert.equal(samples(s)[14],1);assert.equal(s.bitmaps[0].hash,pixelHash(inverted));assert.deepEqual(assertHddProtected(full,await h.disk('hdd')).files.get('WORK/LARGE.BMP'),large.bytes);await p.appKey(0,'u',600000);await accepted(0,large.pixels);await p.cleanup(fullVector);p.pass('Full-volume large-image save preserves the exact original file, current edited pixels and Undo, with no leaked writer');
}
