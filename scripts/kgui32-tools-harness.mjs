import {endGraphicalTask} from './kgui32-task-controls.mjs';
// Test client only: no HTTP server or preview process is started here.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
import {inspectGUI} from './kgui32-inspect.mjs';
import {inspectExpanded} from './kgui32-expanded-inspect.mjs';
import {inspectWorkspace} from './kgui32-workspace-inspect.mjs';
import {guiCleanupPublished} from './gui-cleanup-state.mjs';
import {E2E_CLOCK} from './e2e-clock.mjs';
export const sha=b=>createHash('sha256').update(b).digest('hex');
export const fnv=b=>{let h=2166136261;for(const c of Buffer.from(b))h=Math.imul(h^c,16777619)>>>0;return h;};
export async function toolsHarness(base,output,video,options={}){
 assert(['pegc','cirrus'].includes(video));await mkdir(output,{recursive:true});
 const manifest=JSON.parse(await readFile(new URL('../public/kgui32/manifest.json',import.meta.url))),distribution=manifest.application_distribution;assert(distribution);
 const root=new URL('../public/kgui32/',import.meta.url),fd=await readFile(new URL(distribution.image,root)),hdd=await readFile(new URL(distribution.hdd.image,root)),legacy=await readFile(new URL(manifest.image,root));
 assert.equal(sha(fd),distribution.sha256);assert.equal(sha(hdd),distribution.hdd.sha256);assert.equal(manifest.workspace_recovery_api,1);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/usr/bin/chromium',args:process.env.WEBNP2_NO_SANDBOX==='1'?['--no-sandbox']:[]});
 let page,ctx,errors=[],fdBefore=fd,last;const results=[];
 const inspect=()=>inspectWorkspace(page);
 async function until(f,label){console.log('CHECK',label);let s,observerError;for(let end=Date.now()+120000;Date.now()<end;){s=await inspect().catch(e=>{observerError=String(e);return null;});if(s&&f(s)){last=s;return s;}await page.waitForTimeout(100);}throw Error(label+' '+JSON.stringify({observerError,editors:s?.editors,imes:s?.imes,gui:s?.gui.app,canvases:s?.canvases,states:s?.cpu.views.map(v=>({state:v.state,generation:v.generation}))}));}
 async function guiUntil(predicate,label){
  console.log('CHECK',label);
  let gui;
  for(const deadline=Date.now()+120000;Date.now()<deadline;){
   gui=await inspectGUI(page,{pageTables:false});
   if(gui?.app&&predicate(gui.app))return gui;
   await page.waitForTimeout(40);
  }
  throw Error(label+' '+JSON.stringify(gui?.app));
 }
 async function key(value){await page.evaluate(v=>window.np2debug.np2.sendKeys(v),value);await page.waitForTimeout(200);}
 async function type(value){await page.evaluate(v=>window.np2debug.np2.typeText(v),value);await page.waitForTimeout(200);}
 async function enterCommand(value){
  let gui=await guiUntil(app=>app.frames,'command input ready'),events=gui.app.events;
  await key('CTRL+L');gui=await guiUntil(app=>app.events>events&&app.lastKey===12,'Run command editor');
  for(const c of value){
   events=gui.app.events;await type(c);
   gui=await guiUntil(app=>app.events>events&&app.lastKey===c.charCodeAt(0),'command character '+c);
  }
  await key('ENTER');
 }
 async function chord(modifier,value,holdMs=60){await page.evaluate(({modifier,value,holdMs})=>window.np2debug.np2.runKeySequence([{type:'down',keys:modifier},{type:'wait',ms:200},{type:'press',keys:value,holdMs},{type:'wait',ms:700},{type:'up',keys:modifier}]),{modifier,value,holdMs});}
 async function point(x,y){await page.evaluate(p=>window.np2debug.np2.mouseMoveTo(p.x,p.y),{x,y});return guiUntil(app=>app.mx===x&&app.my===y,'pointer');}
 async function button(d){const hb=(await guiUntil(app=>app.frames,'mouse input ready')).app.heartbeat;await page.evaluate(d=>window.Module.ccall('webnp2_mouse_button',null,['number','number'],[0,d]),d);await guiUntil(app=>app.heartbeat>=hb+3,'mouse '+d);}
 async function click(x,y){await point(x,y);await button(1);await button(0);}
 async function focusTaskbar(id){
  let gui=await guiUntil(app=>app.frames,'focus ready');
  if(gui.app.active===id+2)return;
  let layout;
  for(const end=Date.now()+120000;Date.now()<end&&!layout;){
   layout=await inspectExpanded(page,{compact:true,clients:true});
   if(!layout)await page.waitForTimeout(40);
  }
  assert(layout,'taskbar layout available');
  function client(slot){
   const entry=layout.bridge?.clients[slot.id];
   return entry?.token&&entry.generation===slot.generation;
  }
  const target=layout.slots[id];
  const peers=target?.usage.program&&client(target)
   ?layout.slots.filter(slot=>client(slot)&&slot.usage.program===target.usage.program)
   :[];
  const leader=peers[0]?.id??id,step=layout.capacity===2?146:Math.floor((gui.width-300)/4);
  for(let attempt=0;attempt<Math.max(peers.length,1);attempt++){
   const previous=gui.app.active;
   await click(330+step*leader,gui.height-16);
   gui=await guiUntil(app=>app.active!==previous,'taskbar changes focus');
   if(gui.app.active===id+2)return;
  }
  throw Error('Could not focus slot '+id);
 }
 async function focus(id){
  const s=await inspect();
  if(s?.gui.app?.active===id+2)return s;
  await focusTaskbar(id);
  return until(s=>s.gui.app.active===id+2,'active '+id);
 }
 function origin(s,id){const b=s.layers?.primary[id]?.bounds;if(b)return {x:b.x,y:b.y};const c=s.primaryCanvases[id]??s.canvases[id];return {x:id?s.gui.width-c.width-32:16,y:id?Math.max(40,s.gui.height-c.height-104):40};}
 function canvasOrigin(s,id){const p=s.canvases[id]?.origin;if(p)return p;const o=origin(s,id);return {x:o.x+8,y:o.y+30};}
 async function control(id,code){
  await focus(id);const s=await until(s=>s.canvases[id]?.buttons.some(b=>b.id===code),'control '+code);
  const b=s.canvases[id].buttons.find(b=>b.id===code),o=canvasOrigin(s,id);
  await click(o.x+b.x+Math.floor(b.w/2),o.y+b.y+Math.floor(b.h/2));
 }
 async function input(id,x,y,value,oldLength=12){
  await focus(id);const s=await inspect(),o=canvasOrigin(s,id);await click(o.x+x,o.y+y);
  const fields=(await inspect()).canvases[id].draws.filter(d=>d.x<=x&&d.y<=y&&y-d.y<20).sort((a,b)=>b.x-a.x||b.y-a.y),field=fields[0];assert(field,'retained input field');
  const shown=s=>s.canvases[id]?.draws.find(d=>d.x===field.x&&d.y===field.y)?.text;
  await key('HOME');let text=shown(await inspect());
  // Wait for actual retained input after each real key. A 200 ms host delay
  // cannot acknowledge a CPL3 frame while another large window is painting.
  for(let i=0;i<oldLength&&text;i++){const c=text.charCodeAt(0),unit=(c>=0x81&&c<=0x9f||c>=0xe0&&c<=0xef)?2:1;text=text.slice(unit);await key('DEL');await until(s=>shown(s)===text,'input deletion '+id);}
  for(const c of value){text+=c;await type(c);await until(s=>shown(s)===text,'input character '+id+' '+text.length);}
 }
 async function boot(bytes=hdd,floppy=fd,memory=16){
  ctx=await browser.newContext({viewport:options.viewport??{width:1280,height:1000},hasTouch:!!options.touch});page=await ctx.newPage();errors=[];fdBefore=floppy;page.on('pageerror',e=>errors.push(e.message));
  if(bytes)await page.route('**/kgui32/'+distribution.hdd.image,r=>r.fulfill({body:bytes,contentType:'application/octet-stream'}));
  if(!floppy.equals(fd))await page.route('**/kgui32/'+distribution.image,r=>r.fulfill({body:floppy,contentType:'application/octet-stream'}));
  await page.goto(new URL(`?fd1=./kgui32/${distribution.image}${bytes?'&hdd=./kgui32/'+distribution.hdd.image:''}&run=1&mem=${memory}&clk=${E2E_CLOCK}&worklet=0${video==='cirrus'?'&video=cirrus':''}`,base).href);
  await until(s=>s.gui.ready&&s.gui.app?.frames&&s.bridge?.ready,'desktop');return page.evaluate(()=>window.np2debug.np2.readMemoryBase64(0x24*4,4).base64);
 }
 async function launchEditor(id=0){const before=await inspect(),generation=before.cpu.views[id].generation;await key('F2');await click(130,266);return until(s=>s.cpu.views[id].generation>generation&&[1,2].includes(s.cpu.views[id].state)&&s.bridge.generation[id]===s.cpu.views[id].generation&&s.bridge.tokens[id]>0&&s.editors[id]?.frames>0,'Editor '+id);}
 async function bootHdd(bytes,ready=true,memory=16){
  const profile=manifest.standalone_hdd;assert(profile?.hdd_boot_supported);
  if(bytes===undefined)bytes=await readFile(new URL(profile.image,root));
  ctx=await browser.newContext({viewport:options.viewport??{width:1280,height:1000},hasTouch:!!options.touch});page=await ctx.newPage();errors=[];fdBefore=null;page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/kgui32/'+profile.image,r=>r.fulfill({body:bytes,contentType:'application/octet-stream'}));
  await page.goto(base);
  const choice=page.locator(memory===32?(video==='cirrus'?'.start-btn-kgui32-expanded-highcolor':'.start-btn-kgui32-expanded'):(video==='cirrus'?'.start-btn-kgui32-highcolor':'.start-btn-kgui32'));
  const target=new URL(await choice.getAttribute('href'),base);
  assert.equal(target.searchParams.get('hdd'),'./kgui32/'+profile.image);
  assert(!target.searchParams.has('fd1')&&!target.searchParams.has('fd2'),'Shipping start choice boots HDD only');
  target.searchParams.set('mem',String(memory));target.searchParams.set('clk',String(E2E_CLOCK));target.searchParams.set('worklet','0');
  await page.goto(target.href);
  if(!ready)return null;
  await until(s=>s.gui.ready&&s.gui.app?.frames&&s.bridge?.ready,'HDD-only desktop');
  return page.evaluate(()=>window.np2debug.np2.readMemoryBase64(0x24*4,4).base64);
 }
 async function setText(id,value){await focus(id);await key('CTRL+A');await until(s=>s.editors[id]?.anchor===0&&s.editors[id]?.cursor===s.editors[id]?.bytes,'selection');let prefix='';for(const c of value){await type(c==='\n'?'\r':c);prefix+=c;await until(s=>s.editors[id]?.bytes===prefix.length&&s.editors[id]?.hash===fnv(prefix),'typed '+prefix.length+'/'+value.length);}}
 async function open(id,name){await focus(id);await key('CTRL+O');await until(s=>s.editors[id]?.mode===1,'Open dialog');await type(name);await key('TAB');await key('ENTER');return until(s=>s.editors[id]?.mode===0&&!s.editors[id].dirty,'Open '+name);}
 async function save(id,raw){await focus(id);await key('CTRL+S');return until(s=>s.editors[id]?.mode===0&&!s.editors[id].dirty&&s.editors[id].hash===fnv(raw.toString().replaceAll('\r','')),'Saved');}
 async function end(id){await focus(id);const s=await inspect(),o=origin(s,id);await endGraphicalTask(click,s.layers?.primary[id]?.bounds??{...o,h:s.primaryCanvases[id].height+64});return until(s=>s.cpu.views[id].state===0,'End '+id);}
 async function run(id,command){await focus(id);const generation=(await inspect()).cpu.views[id].generation;await enterCommand(command);return until(s=>s.cpu.views[id].generation>generation,'Run '+command);}
 async function disk(slot){if(slot==='fd1')return Buffer.from((await page.evaluate(()=>window.np2debug.np2.exportDiskBase64('fd1'))).base64,'base64');const wait=page.waitForEvent('download');await page.evaluate(()=>window.np2debug.np2.exportDisk('hdd'));return readFile(await(await wait).path());}
 async function exit(vector, {discardImages=false}={}){
  await key('F10');
  const closingImage=s=>{
   const id=(s.gui.app?.active??0)-2;
   return s.bridge.tokens[id]&&s.canvases[id]?.texts.includes('Unsaved image');
  };
  if(discardImages)for(;;){
   const s=await until(s=>guiCleanupPublished(s.gui)||closingImage(s),'Image close confirmation or cleanup');
   if(guiCleanupPublished(s.gui))break;
   const id=s.gui.app.active-2;
   const token=s.bridge.tokens[id];
   await key('d');
   await until(s=>s.bridge.tokens[id]!==token||guiCleanupPublished(s.gui),'Explicit image discard');
  }
  const s=await until(s=>guiCleanupPublished(s.gui)&&s.gui.state===3,'DOS and complete cleanup');assert.equal(s.bridge.ready,0);assert.equal(s.bridge.arena,0);assert.equal(s.bridge.currentVector,s.bridge.oldVector);assert.equal(s.gui.cpu.freeBefore,s.gui.cpu.freeAfter);assert.equal(s.gui.cpu.largestBefore,s.gui.cpu.largestAfter);assert.equal(s.gui.cpu.handle,0);assert.equal(s.gui.cpu.tablesCleared,1);assert.equal(s.gui.dosBefore,s.gui.dosAfter);assert(s.cpu.views.every(v=>v.state===0));assert.equal(await page.evaluate(()=>window.np2debug.np2.readMemoryBase64(0x24*4,4).base64),vector);assert.deepEqual(errors,[]);return s;}
 async function unchangedFd(){if(fdBefore===null){const mounted=await page.evaluate(()=>window.np2debug.np2.getMountedImages());assert(!mounted.some(m=>m.slot==='fd1'||m.slot==='fd2'),'No FD is attached to the HDD-only boot');}else assert.equal(sha(await disk('fd1')),sha(fdBefore));}
 async function shot(name){for(let i=0;i<2;i++){const s=await inspect();await point(s.gui.app.mx===10?12:10,s.gui.height-48);await until(t=>t.gui.app.frames>s.gui.app.frames&&t.gui.app.heartbeat>=s.gui.app.heartbeat+2,'compose');}await page.screenshot({path:join(output,name)});}
 async function dragToMaximum(id){await focus(id);const s=await inspect(),o=origin(s,id),c=s.canvases[id];await point(o.x+c.width+8,o.y+c.height+56);await button(1);await point(s.gui.width-8,s.gui.height-48);await button(0);return until(t=>t.canvases[id]?.width>c.width||t.canvases[id]?.height>c.height,'Expanded Editor');}
 function pass(name){results.push(name);console.log('PASS',name);}
 async function finish(){await writeFile(join(output,'verification.json'),JSON.stringify({video,source:manifest.source_commit,results},null,2)+'\n');}
 async function fail(e){const raw=await page?.evaluate(()=>({registers:window.np2debug.np2.dbgReadRegs(),conventionalBase:0x10000,conventional:window.np2debug.np2.readMemoryBase64(0x10000,0x90000).base64})).catch(()=>null);await writeFile(join(output,'failure.json'),JSON.stringify({error:String(e),last:await inspect().catch(()=>last),results,raw},null,2)+'\n');await page?.screenshot({path:join(output,'failure.png')}).catch(()=>{});}
 return {manifest,distribution,fd,hdd,legacy,inspect,until,guiUntil,key,type,enterCommand,chord,click,point,button,focus,focusTaskbar,origin,canvasOrigin,control,input,boot,bootHdd,launchEditor,setText,open,save,end,run,disk,exit,unchangedFd,shot,dragToMaximum,pass,finish,fail,closeContext:()=>ctx.close(),close:()=>browser.close(),page:()=>page,output};
}
