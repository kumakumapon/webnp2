import {endGraphicalTask} from './kgui32-task-controls.mjs';
// CI client only. Real keys/mouse exercise the shipped HDD/FD and native CPU.
import assert from 'node:assert/strict';
import {writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {toolsHarness,sha} from './kgui32-tools-harness.mjs';
import {inspectExpanded} from './kgui32-expanded-inspect.mjs';
const [base='http://127.0.0.1:4173/',output='test-results/expanded',video='pegc',suite='runtime']=process.argv.slice(2);
assert(['runtime','lifecycle','compact'].includes(suite));
const h=await toolsHarness(base,output,video),m=h.manifest;assert.equal(m.runtime_profiles.expanded.application_slots,4);
let last;const results=[];
async function until(f,label){console.log('CHECK',label);for(let end=Date.now()+120000;Date.now()<end;){const s=await inspectExpanded(h.page());if(s){last=s;if(f(s))return s;}await h.page().waitForTimeout(100);}throw Error(label+'; see expanded-failure.json');}
const pass=name=>{results.push(name);console.log('PASS',name);};
async function focus(id){
 await h.focusTaskbar(id);
 return until(s=>s.gui.app.active===id+2,'focus '+id);
}
async function run(id,command){await focus(id);const generation=last.slots[id].generation;await h.enterCommand(command);return until(s=>s.slots[id].generation!==generation&&[1,2,4].includes(s.slots[id].state),'run '+id+' '+command);}
async function stop(id){
 const s=await focus(id),c=s.bridge?.clients[id];
 if(c?.token&&s.slots[id].kind){const x=id?s.gui.width-c.width-32:16,y=id?Math.max(40,s.gui.height-c.height-104):40;await endGraphicalTask(h.click,{x,y,h:c.height+64});}else await h.key('CTRL+E');
 return until(s=>s.slots[id].state===0,'end '+id);
}
async function finish(vector,before,floppy=false){
 assert.equal(sha(await h.disk(floppy?'fd1':'hdd')),sha(before));
 await h.exit(vector);const s=await until(s=>s.capacity===2&&s.gui.completed===1,'release expansion');assert.equal(s.gui.stackGuard,1);assert.equal(s.gui.owned,0);await h.unchangedFd();await h.closeContext();
}
function separate(s,profile=32){
 assert.equal(s.capacity,4);assert.equal(s.profile,profile);assert.equal(s.gui.cpu.frame.cs,59);
 // Every V86 bank keeps its own tables. New PM32 tasks on the 32 MiB
 // automatic profile restore private XMS snapshots into one working area.
 const staged=s.slots.filter(v=>profile===32 && v.kind===1);
 if(staged.length)assert(staged.every(v=>v.pd && v.pd===staged[0].pd));
 assert.equal(new Set(s.slots.map(v=>v.pd)).size,4-Math.max(0,staged.length-1));
 assert.equal(new Set(s.slots.map(v=>v.physical)).size,4);
 const pm=s.slots.filter(v=>v.kind===1);
 assert(pm.every(v=>v.pm.handle&&v.pm.locked));
 assert.equal(new Set(pm.map(v=>v.pm.handle)).size,pm.length);
 assert.equal(new Set(s.slots.map(v=>v.generation)).size,4);
 for(const v of s.slots){assert.notEqual(v.pd,s.gui.cpu.pd);assert(v.physical>=0x100000&&v.physical<profile*0x100000);assert.equal(v.generation,v.usage.generation);assert(v.usage.runs>0&&v.usage.ticks>0);}
}
async function progress(before,ids){return until(s=>ids.every(id=>s.slots[id].generation===before.slots[id].generation&&s.slots[id].counter!==before.slots[id].counter&&s.slots[id].usage.runs>before.slots[id].usage.runs),'peer progress '+ids);}
async function runtime(){
 const vector=await h.bootHdd(undefined,true,32),original=await readFile(new URL('../public/kgui32/'+m.standalone_hdd.image,import.meta.url));
 await until(s=>s.capacity===4,'four-slot shipping profile');await h.key('F2');await h.key('T');
 let s=await until(s=>s.slots.length===4&&s.slots.every(v=>v.kind===1&&v.state===1&&v.counter>0&&v.pm.samples?.[2]===0x50333221),'four actual CPL3 counters');
 separate(s);for(const v of s.slots){assert.equal(v.pm.frame.cs,59);assert.equal(v.pm.frame.eflags&0x20000,0);assert.equal(v.pde0&7,3);assert.equal(v.pde2&7,7);assert.equal(v.ptes[0]&7,5);assert.equal(v.ptes[1023]&7,7);assert.equal(v.ptes[1022],0);assert.equal(v.pm.error,0);}
 await progress(s,[0,1,2,3]);await h.shot('four-pm32.png');pass('32 MiB shipping HDD boots four independent CPL3 counters with real page tables, permissions, CPU samples and fair progress');
 // Proof workers do not open windows. Open their existing slots through New DOS.
 for(let id=0;id<4;id++)await h.click(s.gui.width-360+id*56+24,15);
 await focus(2);await h.key('CTRL+P');s=await until(s=>s.slots[2].state===3,'pause slot 3');const counter=s.slots[2].counter;
 s=await progress(s,[0,1,3]);assert.equal(s.slots[2].counter,counter);await h.key('CTRL+R');await until(s=>s.slots[2].state===1&&s.slots[2].counter!==counter,'resume slot 3');
 await stop(3);s=await run(3,'FAULT32.EXE');s=await until(s=>s.slots[3].state===4&&s.slots[3].pm.handle===0&&s.slots[3].pm.openFiles===0,'fourth slot protected fault');
 assert(s.events.some(e=>e.session===3&&e.type===3&&e.generation===s.slots[3].generation));await progress(s,[0,1,2]);pass('Third-slot pause/resume and fourth-slot fault reclaim their own resources while all peers continue');
 const faultGeneration=s.slots[3].generation;
 await h.key('F2');await h.key('S');
 s=await until(s=>s.slots.slice(0,3).every(v=>v.state===0),'stop the three remaining CPU test workers');
 assert.equal(s.slots[3].generation,faultGeneration);
 assert.equal(s.slots[3].state,4);
 await stop(3);
 pass('Stopping CPU tests preserves the replacement task and its fault until explicitly cleared');
 for(let id=0;id<4;id++)await run(id,'COUNTER.EXE');
 s=await until(s=>s.slots.every(v=>v.kind===0&&v.state===1&&v.counter>0&&v.screen.includes('V86 COUNTER')),'four V86 counters');separate(s);for(const v of s.slots)assert(v.frame.eflags&0x20000);
 await progress(s,[0,1,2,3]);await h.shot('four-v86.png');pass('All four V86 banks preserve private CPU frames, RAM, generation and concurrent counter progress');
 await stop(1);await run(1,'COUNT32.EXE 2');await stop(3);await run(3,'COUNT32.EXE 4');
 s=await until(s=>s.slots.map(v=>v.kind).join('')==='0101'&&s.slots.every(v=>v.state===1&&v.counter>0),'mixed four slots');separate(s);await progress(s,[0,1,2,3]);pass('Four mixed V86/PM32 slots remain isolated and runnable after cross-mode replacement');
 await finish(vector,original);pass('GUI exit restores conventional memory, XMS, vectors, stack guards and the original two-slot manager; whole HDD is unchanged');
}
async function openGraphicalClients(){
 const commands=['KGCALC.EXE','KGCLOCK.EXE','KGFILES.EXE','KGEDIT.EXE'];
 for(let id=0;id<4;id++){let s=await until(s=>s.gui.app?.frames,'ready');await h.click(s.gui.width-360+id*56+24,15);await until(s=>s.slots[id].state===2,'shell slot '+id);await stop(id);await run(id,commands[id]);await until(s=>s.bridge?.clients[id]?.token&&s.slots[id].pm?.samples?.[2]>0,'graphical slot '+id);}
 return until(s=>s.bridge.clients.length===4&&s.bridge.clients.every((c,i)=>c.token&&c.generation===s.slots[i].generation&&c.revision>1),'four independent graphical clients');
}
async function lifecycle(){
 const original=await readFile(new URL('../public/kgui32/'+m.standalone_hdd.image,import.meta.url));
 let vector=await h.bootHdd(undefined,true,32);await until(s=>s.capacity===4,'expanded desktop');
 let s=await openGraphicalClients();
 separate(s);assert.equal(new Set(s.bridge.clients.map(c=>c.token)).size,4);await h.shot('four-graphical-clients.png');
 const old=s.slots[3].generation;await focus(3);await h.key('a');await h.key('BS');await stop(3);await run(3,'KGCLOCK.EXE');s=await until(s=>s.slots[3].generation!==old&&s.bridge.clients[3].token&&s.bridge.clients[3].generation===s.slots[3].generation,'fourth slot graphical recycle');
 assert(s.bridge.clients.slice(0,3).every((c,i)=>c.generation===s.slots[i].generation));pass('Four real GUI clients own separate queues/tokens and recycle the fourth slot without changing peers');
 await finish(vector,original);pass('Four graphical clients, heap and handles are reclaimed at desktop exit with unchanged media');
 // 24 MiB is intentionally below the expanded profile; the rejected request
 // must not leak any partially allocated control bank or change the old ABI.
 vector=await h.bootHdd(undefined,true,24);s=await until(s=>s.gui.app?.frames&&s.capacity===2,'24 MiB two-slot fallback');await h.key('F2');await h.key('T');await until(s=>s.slots.length===2&&s.slots.every(v=>v.state===1&&v.counter>0),'fallback workers');await h.exit(vector);await h.closeContext();pass('24 MiB rejects expansion, retains both working slots and restores memory exactly');
 vector=await h.boot(null,h.legacy,32);s=await until(s=>s.capacity===4,'complete FD four-slot boot');await h.key('F2');await h.key('T');await until(s=>s.slots.every(v=>v.state===1&&v.counter>0),'FD four workers');await finish(vector,h.legacy,true);pass('The complete standalone FD also supports four slots without any HDD');
}
async function expandDos(){
 const openTasks=()=>h.click(200,14);
 const add=async id=>{
  await openTasks();
  if(id&1)await h.key('D');else await h.click(70,311);
  return until(s=>s.gui.app?.active===id+2&&s.slots[id]?.kind===0&&s.slots[id].state===2,'DOS shell '+(id+1));
 };
 const close=async id=>{
  await h.chord('GRPH','F4');
  await until(s=>s.slots[id]?.state===0&&s.gui.app.active!==id+2,'Close DOS '+(id+1));
 };
 await add(0);
 const pair=await add(1);
 await add(2);
 const four=await add(3);
 assert.equal(four.capacity,4);
 assert.equal(new Set(four.slots.map(v=>v.pd)).size,4);
 assert.equal(new Set(four.slots.map(v=>v.physical)).size,4);
 await h.type('ECHO BANK4\r');
 await until(s=>s.slots[3].screen.includes('BANK4')&&s.slots[3].state===2,'Input to fourth DOS shell');
 await h.shot('four-dos-on-demand.png');
 await openTasks();await h.key('M');
 await h.key('ESC');
 await until(s=>s.capacity===4&&s.slots.every((v,i)=>v.state===2&&v.generation===four.slots[i].generation),'Reclaim preserves live DOS owners');
 await close(3);
 await h.click(four.gui.width-360+2*56+24,15);
 await until(s=>s.gui.app.active===4,'Focus third DOS shell');
 await close(2);
 await openTasks();await h.click(212,311);
 const reduced=await until(s=>s.capacity===2&&s.slots.every((v,i)=>v.generation===pair.slots[i].generation&&v.state===2),'Release DOS bank and keep first pair');
 assert.equal(reduced.gui.cookie,pair.gui.cookie);
 await h.key('ESC');
 const again=await add(2);
 assert.notEqual(again.slots[2].generation,four.slots[2].generation);
 pass('16 MiB normal boot expands to four DOS owners, trims to two and reopens without replacing peers');
}
async function compact(){
 const original=await readFile(new URL('../public/kgui32/'+m.standalone_hdd.image,import.meta.url));
 const vector=await h.bootHdd(original);
 const defaultSession=await until(s=>s.capacity===2&&s.profile===16&&s.gui.ready,'default 16 MiB desktop');
 await expandDos();
 // The reloaded guest resets its relative mouse origin, the browser does not.
 await h.point(320,200); // Initial guest coordinates on both PEGC and Cirrus.
 await h.exit(vector);
 await h.page().waitForFunction(()=>window.np2debug.np2.getScreenText().text.includes('KGUI32 DONE'));
 await h.page().evaluate(cookie=>{
  window.kgui32ExcludedCookie=cookie;
  delete window.kgui32Address;
 },defaultSession.gui.cookie);
 await h.type('KGUILDR KGUI32.EXE /4\r');
 await until(s=>s.gui.cookie!==defaultSession.gui.cookie&&s.gui.app?.frames&&s.bridge?.ready&&s.capacity===4,'explicit four-slot 16 MiB desktop');
 const s=await openGraphicalClients();
 separate(s,16);
 assert.equal(new Set(s.bridge.clients.map(c=>c.token)).size,4);
 for(const {usage,pm,physical} of s.slots){
  assert(pm.handle&&pm.locked);
  assert(usage.memory>0&&usage.memory<4100);
  assert(physical+usage.memory*1024<=0x1000000);
 }
 const kib=s.slots.map(v=>v.usage.memory);
 pass('Four simultaneous 16 MiB GUI clients use '+kib.join(' / ')+' KiB of XMS');
 await stop(3);
 await run(3,'COUNT32.EXE 4');
 const legacy=await until(s=>s.slots[3].counter>0&&s.slots[3].pm?.handle,'legacy owner in the compact profile');
 assert.equal(legacy.slots[3].usage.memory,4100);
 for(let i=0;i<3;i++){
  assert.equal(legacy.slots[i].generation,s.slots[i].generation);
  assert.equal(legacy.bridge.clients[i].token,s.bridge.clients[i].token);
 }
 await finish(vector,original);
 pass('Legacy allocation still works alongside budgeted clients; exit reclaims both memory pools and restores the two-slot manager');
}
try{
 if(suite==='runtime')await runtime();else if(suite==='lifecycle')await lifecycle();else await compact();
 await writeFile(join(output,'expanded-verification.json'),JSON.stringify({video,suite,source:m.source_commit,results},null,2)+'\n');
}catch(e){
 const raw=await h.page().evaluate(()=>{
  const n=window.np2debug?.np2;if(!n)return null;const s=atob(n.readMemoryBase64(0,0xa0000).base64),w=o=>s.charCodeAt(o)|s.charCodeAt(o+1)<<8;
  const records=[];for(const sig of ['K32MUX01','K32MUX02','K386EXT1','KX32MEM1','KX32BOOT']){let at=-1;while((at=s.indexOf(sig,at+1))>=0)records.push({sig,address:at,words:Array.from({length:132},(_,i)=>w(at+i*2))});}
  return {url:location.href,above16:w(0x594),records};
 }).catch(String);
 await writeFile(join(output,'expanded-native-raw.json'),JSON.stringify(raw,null,2)+'\n');
 await writeFile(join(output,'expanded-failure.json'),JSON.stringify({error:String(e),last:(await inspectExpanded(h.page()).catch(()=>null))??last,results},null,2)+'\n');await h.fail(e);throw e;}
finally{await h.close();}
