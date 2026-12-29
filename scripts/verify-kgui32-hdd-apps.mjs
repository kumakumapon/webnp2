import {endGraphicalTask} from './kgui32-task-controls.mjs';
// Real CPL3 Editor + DOS broker + PC-98 block driver; inspect exported FAT bytes.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
import {inspectWorkspace} from './kgui32-workspace-inspect.mjs';
import {guiCleanupPublished} from './gui-cleanup-state.mjs';
import {inspectHdd,assertHddProtected,withHddFile,fullHdd,blockedWork,legacyHdd} from './kgui32-hdd-fat.mjs';
import {inspectFat,assertProtected} from './kgui32-workspace-fat.mjs';
import {E2E_CLOCK} from './e2e-clock.mjs';
const [base='http://127.0.0.1:4183/',output='test-results/hdd-apps',video='pegc',only='all']=process.argv.slice(2);
const manifest=JSON.parse(await readFile(new URL('../public/kgui32/manifest.json',import.meta.url)));
const distribution=manifest.application_distribution;assert(distribution);
const legacyImage=manifest.image;
manifest.image=distribution.image;manifest.sha256=distribution.sha256;manifest.workspace_hdd=distribution.hdd;
const original=await readFile(new URL('../public/kgui32/'+manifest.image,import.meta.url));
const hdd=await readFile(new URL('../public/kgui32/'+manifest.workspace_hdd.image,import.meta.url));
const sha=b=>createHash('sha256').update(b).digest('hex');
const fnv=b=>{let h=2166136261;for(const c of Buffer.from(b))h=Math.imul(h^c,16777619)>>>0;return h;};
assert.equal(sha(original),manifest.sha256);assert.equal(sha(hdd),manifest.workspace_hdd.sha256);
await mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??'/usr/bin/chromium',args:process.env.WEBNP2_NO_SANDBOX==='1'?['--no-sandbox']:[]});
let page,ctx,errors=[],results=[],last;
const inspect=()=>inspectWorkspace(page);
async function until(f,label){console.log('CHECK',label);let s;for(let end=Date.now()+120000;Date.now()<end;){s=await inspect().catch(()=>null);if(s&&f(s)){last=s;return s;}await page.waitForTimeout(100);}throw Error(label+' '+JSON.stringify({editors:s?.editors,gui:s?.gui.app,programs:s?.resources.usage.map(u=>u.program),states:s?.cpu.views.map(v=>v.state)}));}
const key=async s=>{await page.evaluate(s=>window.np2debug.np2.sendKeys(s),s);await page.waitForTimeout(200);};
const type=async s=>{await page.evaluate(s=>window.np2debug.np2.typeText(s),s);await page.waitForTimeout(200);};
async function click(x,y){await page.evaluate(p=>window.np2debug.np2.mouseMoveTo(p.x,p.y),{x,y});await until(s=>s.gui.app.mx===x&&s.gui.app.my===y,'pointer');for(let d of [1,0]){const hb=(await inspect()).gui.app.heartbeat;await page.evaluate(d=>window.Module.ccall('webnp2_mouse_button',null,['number','number'],[0,d]),d);await until(s=>s.gui.app.heartbeat>=hb+3,'mouse transition '+d);}}
const vector=()=>page.evaluate(()=>window.np2debug.np2.readMemoryBase64(0x24*4,4).base64);
async function disk(slot){if(slot==='fd1')return Buffer.from((await page.evaluate(()=>window.np2debug.np2.exportDiskBase64('fd1'))).base64,'base64');const wait=page.waitForEvent('download');await page.evaluate(()=>window.np2debug.np2.exportDisk('hdd'));return readFile(await (await wait).path());}
async function boot(bytes=hdd,fd=original,mobile=false){
 ctx=await browser.newContext({hasTouch:mobile,viewport:{width:1280,height:1000}});page=await ctx.newPage();errors=[];page.on('pageerror',e=>errors.push(e.message));
 if(bytes)await page.route('**/kgui32/'+manifest.workspace_hdd.image,r=>r.fulfill({body:bytes,contentType:'application/octet-stream'}));
 if(!fd.equals(original))await page.route('**/kgui32/'+manifest.image,r=>r.fulfill({body:fd,contentType:'application/octet-stream'}));
 await page.goto(new URL(`?fd1=./kgui32/${manifest.image}${bytes?'&hdd=./kgui32/'+manifest.workspace_hdd.image:''}&run=1&mem=16&clk=${E2E_CLOCK}&worklet=0${video==='cirrus'?'&video=cirrus':''}`,base).href);
 await until(s=>s.gui.ready&&s.gui.app?.frames&&s.bridge?.ready,'desktop');return vector();
}
async function editor(id=0){await key('F2');await click(130,266);return until(s=>s.editors[id]?.frames>0,'Editor '+id);}
function location(s,id,drive,hddTarget=true){const e=s.editors[id];assert.equal(e.version,4);assert.equal(e.workspace>>>8,drive);assert.equal(e.workspace&3,hddTarget?1:2);assert.notEqual(s.cpu.views[id].cr3,s.gui.cpu.pd);assert.equal(s.cpu.diagnostics[id].frame.cs,59);assert.equal(s.cpu.diagnostics[id].frame.eflags&0x20000,0);}
async function text(id,value,expected=value){await type(value.replaceAll('\n','\r'));return until(s=>s.editors[id]?.bytes===expected.length&&s.editors[id]?.hash===fnv(expected),'typed document');}
async function picker(id,mode,drive){return until(s=>s.editors[id]?.mode===mode&&s.canvases[id]?.texts.some(t=>t.includes(String.fromCharCode(65+drive)+':\\WORK'))&&s.canvases[id]?.texts.some(t=>t.startsWith('Free ')||t.includes('unavailable')),'workspace picker');}
async function saveAs(id,name,drive){await key('CTRL+W');await picker(id,3,drive);await key('HOME');for(let i=0;i<12;i++)await key('DEL');await type(name);await key('ENTER');}
async function open(id,name,drive){await key('CTRL+O');await picker(id,1,drive);await type(name);await key('TAB');await key('ENTER');return until(s=>s.editors[id]?.mode===0&&!s.editors[id]?.dirty,'workspace file opened');}
function reclaimed(s){assert.equal(s.bridge.ready,0);assert.equal(s.bridge.arena,0);assert.equal(s.bridge.currentVector,s.bridge.oldVector);assert.equal(s.gui.cpu.freeBefore,s.gui.cpu.freeAfter);assert.equal(s.gui.cpu.largestBefore,s.gui.cpu.largestAfter);assert.equal(s.gui.cpu.handle,0);assert.equal(s.gui.cpu.tablesCleared,1);assert.equal(s.gui.dosBefore,s.gui.dosAfter);assert(s.cpu.views.every(v=>v.state===0));}
async function exit(oldVector,discard=false){if(discard){await key('ENTER');await key('F10');await until(s=>s.editors.some(e=>e?.mode===2),'dirty close');await key('d');}else await key('F10');const s=await until(s=>guiCleanupPublished(s.gui)&&s.gui.state===3,'DOS and resource reclamation');reclaimed(s);assert.equal(await vector(),oldVector);assert.deepEqual(errors,[]);return s;}
function pass(name,more={}){results.push({name,...more});console.log('PASS',name);}
const fdFat=inspectFat(original),hdFat=inspectHdd(hdd);
for(const name of distribution.relocated){assert(!fdFat.files.has(name),name+' absent from distribution FD');assert(hdFat.files.has('APPS/'+name));}
async function end(id){
 const s=await inspect();await click(330+146*id,s.gui.height-16);
 // Editor owns Ctrl+E (end of line); use the desktop's explicit End button.
 if(s.editors[id])await endGraphicalTask(click,s.layers.primary[id].bounds);
 else await key('CTRL+E');
 return until(s=>s.cpu.views[id].state===0,'end slot '+id);
}
async function launch(x,y){await key('F2');await click(x,y);}
async function command(id,value){await launch(130,230);await until(s=>s.cpu.views[id].state!==0,'V86 command window');await end(id);await key('CTRL+L');await type(value+'\r');}
function protectedImages(bytes,fd){const state=assertHddProtected(hdd,bytes);assert.equal(sha(fd),sha(original));return state;}
// Install one additional launcher on a disposable copy, without rebuilding KGUI32.
function catalogFixture(slot,label,total=12){
 const {path,sha256,entries}=distribution.hdd.registry;
 const originalCatalog=hdFat.files.get(path);
 assert.equal(sha(originalCatalog),sha256);
 assert.equal(originalCatalog.toString('ascii',0,4),'KGA1');
 assert.equal(entries,11);
 const bytes=Buffer.from(hdd);
 const offset=c=>hdFat.data+(c-2)*hdFat.clusterBytes;
 const start=offset(hdFat.chains.get(path)[0]);
 assert(8+68*total<=hdFat.clusterBytes);
 for(let i=entries;i<total-1;i++){
  const at=start+4+i*68;
  originalCatalog.copy(bytes,at,4,72);
  bytes[at]=i;
 }
 const record=start+4+(total-1)*68;
 const directory=offset(hdFat.chains.get('APPS')[0]);
 const entry=bytes.indexOf(hdFat.entries.get(path).raw,directory);
 assert(entry>=directory&&entry<directory+hdFat.clusterBytes);
 const source=4+slot*68;
 originalCatalog.copy(bytes,record,source,source+68);
 bytes[record]=total-1;
 bytes.fill(0,record+4,record+24);
 bytes.write(label,record+4,'ascii');
 bytes.writeUInt32LE(fnv(bytes.subarray(start,record+68)),record+68);
 bytes.writeUInt32LE(8+68*total,entry+28);
 return bytes;
}
// Only the requested user-installed EXEs may be added under APPS. The full
// consistency scan also checks file lengths, cross-links and lost clusters.
function packagesOn(bytes, source, installed){
 const state=inspectHdd(bytes),before=inspectHdd(source);
 for(const [path,entry] of before.entries){
  if(path.startsWith('WORK/')||path==='WORK')continue;
  assert.deepEqual(state.entries.get(path)?.raw,entry.raw,path);
  assert.deepEqual(state.files.get(path),before.files.get(path),path);
 }
 for(const path of state.entries.keys()){
  if(path.startsWith('WORK/'))continue;
  assert.ok(before.entries.has(path)||installed.some(name=>path==='APPS/'+name+'.EXE'),path);
 }
 for(const name of installed){
  assert.deepEqual(state.files.get('APPS/'+name+'.EXE'),before.files.get('APPS/'+name+'.KGP'),name);
 }
 return state;
}
const csvId='KXCSV001',csvSource='APPS/'+csvId+'.KGP',csvExe='APPS/'+csvId+'.EXE',csvOld='APPS/'+csvId+'.OLD';
const sjisJapan=Buffer.from('93fa967b','hex'); // 日本
const csvBody=Buffer.concat([Buffer.from('Name,Place,Count\r\nBeta,"East,West",2\r\nAki,'),sjisJapan,Buffer.from(',3\r\n')]);
function csvUpgrade(bytes,state){
 const at=state.data+(state.chains.get(csvSource)[0]-2)*state.clusterBytes;
 const pkg=Buffer.from(state.files.get(csvSource));
 assert.equal(pkg.toString('ascii',160,164),'KGP2');
 assert.equal(pkg.readUInt32LE(164),2);
 pkg.writeUInt32LE(3,164);
 const check=fnv(Buffer.concat([pkg.subarray(0,48),pkg.subarray(56)]));
 pkg.write(check.toString(16).padStart(8,'0').toUpperCase(),48,'ascii');
 pkg.copy(bytes,at,0,168); // only the first cluster changes
 return pkg;
}
async function csvInFiles(){
 await launch(268,230);
 await until(s=>s.apps[0]?.magic===0x3246474b&&s.apps[0].frames>0,'Files for CSV association');
 await key('CTRL+W');
 await until(s=>{
  const values=s.cpu.diagnostics[0].pm32?.samples;
  return values&&(values[9]&34)===32&&values[14]===fnv('DATA.CSV');
 },'Work CSV selected');
 await key('CTRL+O');
 const cell=(s,id)=>s.canvases[1]?.buttons.find(b=>b.id===id)?.text;
 const s=await until(s=>s.resources.usage[1].program===csvId+'.EXE'&&cell(s,103)==='Beta','Files opens external CSV handler');
 assert.equal(s.cpu.diagnostics[1].frame.cs,59);
 assert.equal(cell(s,104),'East,West');
 assert.equal(cell(s,107),sjisJapan.toString('latin1'));
 await key('ENTER');
 await until(s=>cell(s,103)==='Aki'&&cell(s,106)==='Beta','CSV ascending sort');
 await type('eta');
 await until(s=>cell(s,103)==='Beta'&&!cell(s,106),'CSV filtered to one row');
 await page.screenshot({path:join(output,'hdd-csv.png')});
 await key('CTRL+C');
 await until(s=>s.canvases[1]?.texts.includes('Cell copied'),'CSV copy selected cell');
 await key('ESC');
 await until(s=>cell(s,103)==='Aki'&&cell(s,106)==='Beta','clear CSV filter');
 await key('RIGHT');await key('RIGHT');
 const edit=(await inspect()).canvases[1],button=edit.buttons.find(b=>b.id===7);
 await click(edit.origin.x+button.x+12,edit.origin.y+button.y+10);
 await until(s=>s.canvases[1]?.buttons.some(b=>b.text==='Apply'),'cell editor opens');
 await key('BS');await type('=7-2');await key('ENTER');
 await until(s=>cell(s,108)==='5','integer formula on the sorted row');
 await key('CTRL+T');
 await until(s=>s.canvases[1]?.texts.includes('Sum 7 / 2 numeric cells'),'sum of visible rows');
 await key('CTRL+S');
 await until(s=>s.canvases[1]?.texts.includes('Saved Work/SHEET00.CSV'),'save new CSV generation');
 const files=inspectHdd(await disk('hdd')).files;
 assert.deepEqual(files.get('WORK/DATA.CSV'),csvBody);
 assert.deepEqual(files.get('WORK/SHEET00.CSV'),Buffer.concat([csvBody.subarray(0,-3),Buffer.from('=7-2')]));
 await key('ESC');await until(s=>!s.cpu.views[1].state,'CSV closed');
 await end(0);
}
async function packages(){
 const manage=async()=>{await click(42,16);await click(275,75);await click(215,47);};
 const choose=async(row,remove=false)=>{
  await click(98,110+34*row);
  await click(100,remove?212:178);
 };
 async function start(query,program,pin=false){
  await key('CTRL+K');if(query)await type(query);
  if(pin)await key('CTRL+P');
  await key('ENTER');
  await until(s=>s.resources.usage[0].program===program&&s.canvases[0]?.buttons?.length>0,'registered '+program);
 }
 const fixture=withHddFile(hdd,'DATA.CSV',csvBody);
 const old=await boot(fixture);
 await manage();
 await page.screenshot({path:join(output,'hdd-packages.png')});
 await click(98,110);await key('ENTER'); // default selection is Cancel
 packagesOn(await disk('hdd'),hdd,[]);
 await choose(0);
 packagesOn(await disk('hdd'),hdd,['KGTIMER']);
 await key('ESC');
 await start('kgtimer','KGTIMER.EXE');
 await key('S');await until(s=>s.canvases[0]?.texts.includes('Counting down'),'timer running');
 await manage();await choose(0,true); // running owner blocks removal
 packagesOn(await disk('hdd'),hdd,['KGTIMER']);
 await key('ESC');await end(0);
 await manage();await choose(2);await key('ESC');
 await start('kxcsv',csvId+'.EXE',true);
 await until(s=>s.canvases[0]?.texts.includes('Sample / open a CSV in Files'),'external app launched by ID search');
 await key('ESC');await until(s=>!s.cpu.views[0].state,'sample closed');
 await exit(old);
 const installed=await disk('hdd');await ctx.close();
 const state=packagesOn(installed,hdd,['KGTIMER',csvId]);
 const pin=state.files.get('WORK/KGUIPINS.DAT');
 assert.equal(pin.toString('ascii',0,4),'KGP2');
 assert.equal(pin.readUInt32LE(20),20+Number.parseInt(csvId.slice(2),36),'pin uses package ID');
 // Model a different release by changing only the DOS stub message and
 // recomputing its package check. The PM32 payload stays executable.
 const name='APPS/KGTIMER.KGP',upgrade=Buffer.from(installed);
 const csvV3=csvUpgrade(upgrade,state);
 const offset=c=>state.data+(c-2)*state.clusterBytes;
 const startAt=offset(state.chains.get(name)[0]);
 const pkg=Buffer.from(state.files.get(name));
 pkg[112]^=32;
 pkg.write(fnv(pkg.subarray(96)).toString(16).padStart(8,'0').toUpperCase(),48,'ascii');
 pkg.copy(upgrade,startAt,0,96+32);
 // A power loss after EXE -> BAK must not implicitly publish or erase it.
 const interrupted=Buffer.from(installed);
 const oldExe='APPS/KGTIMER.EXE',backup='APPS/KGTIMER.BAK';
 const directory=offset(state.chains.get('APPS')[0]);
 const entry=interrupted.indexOf(state.entries.get(oldExe).raw,directory);
 assert(entry>=directory&&entry+32<=directory+state.clusterBytes);
 interrupted.write('BAK',entry+8,'ascii');
 const recovery=await boot(interrupted);
 await manage();
 const untouched=inspectHdd(await disk('hdd'));
 assert.ok(!untouched.files.has(oldExe));
 assert.deepEqual(untouched.files.get(backup),state.files.get(oldExe));
 await choose(0);await key('ESC');
 const restored=inspectHdd(await disk('hdd'));
 assert.deepEqual(restored.files.get(oldExe),state.files.get(oldExe));
 assert.ok(!restored.files.has(backup));
 await exit(recovery);await ctx.close();
 const again=await boot(upgrade);
 // The first unfiltered launcher result must still be the pinned client.
 await start('',csvId+'.EXE');await key('ESC');
 await until(s=>!s.cpu.views[0].state,'pinned external app launched after reboot');
 await start('kgtimer','KGTIMER.EXE');await end(0);
 await manage();await choose(0);
 const updated=inspectHdd(await disk('hdd'));
 assert.deepEqual(updated.files.get('APPS/KGTIMER.EXE'),pkg);
 await choose(1);await choose(0,true);
 await choose(2);
 const changed=inspectHdd(await disk('hdd'));
 assert.deepEqual(changed.files.get(csvExe),csvV3);
 assert.deepEqual(changed.files.get(csvOld),state.files.get(csvSource));
 await click(98,178);await click(100,280); // restore previous release
 const rolledBack=inspectHdd(await disk('hdd'));
 assert.deepEqual(rolledBack.files.get(csvExe),state.files.get(csvSource));
 assert.deepEqual(rolledBack.files.get(csvOld),csvV3);
 await key('ESC');
 await csvInFiles();
 await manage();await choose(2,true);await key('ESC');
 await start('kgnotes','KGNOTES.EXE');
 await type('KEEP');await until(s=>s.canvases[0]?.texts.includes('KEEP'),'Quick Notes input');
 await key('CTRL+S');await until(s=>s.canvases[0]?.texts.includes('Saved in Work'),'Quick Notes saved');
 await key('ESC');await until(s=>!s.cpu.views[0].state,'clean notes close');
 await manage();await choose(1,true);await key('ESC');
 await key('CTRL+K');await type('kgnotes');await key('ENTER');await key('ESC');
 assert.equal((await inspect()).cpu.views[0].state,0);
 await exit(again);
 const final=await disk('hdd');
 const reference=Buffer.from(hdd);
 const originalOffset=hdFat.data+(hdFat.chains.get(name)[0]-2)*hdFat.clusterBytes;
 pkg.copy(reference,originalOffset,0,128);
 const csvOffset=hdFat.data+(hdFat.chains.get(csvSource)[0]-2)*hdFat.clusterBytes;
 csvV3.copy(reference,csvOffset,0,168);
 const saved=assertHddProtected(reference,final);
 assert.equal(saved.files.get('WORK/KGNOTES.TXT').toString(),'KEEP');
 assert.deepEqual(saved.files.get('WORK/DATA.CSV'),csvBody);
 assert.equal(saved.files.get('WORK/KGUIPINS.DAT').toString('ascii',0,4),'KGP1','removed pin cleared');
 pass('External KGP2 install and stable pin, reboot, update, rollback, Shift-JIS CSV in Files, sort, filter, copy and remove');
 assert.equal(sha(await disk('fd1')),sha(original));await ctx.close();
 pass('Install, run, block in-use removal, recover BAK, reload, update and uninstall optional HDD apps while keeping Work');
}
async function registeredHandler(){
 const body=Buffer.from('Choose a text handler');
 const bytes=withHddFile(catalogFixture(4,'QuickEdit',20),'CHOICE.TXT',body);
 const old=await boot(bytes);
 await launch(268,230);
 await until(s=>s.apps[0]?.magic===0x3246474b&&s.apps[0].frames>0,'Files for registered handler');
 await key('CTRL+W');
 const selected=s=>{
  const values=s.cpu.diagnostics[0].pm32?.samples;
  return values&&(values[9]&34)===32&&values[14]===fnv('CHOICE.TXT');
 };
 await until(selected,'Work TXT selected');
 await key('CTRL+O');
 await until(s=>selected(s)&&s.gui.app.active===2&&s.cpu.views[1].state===0,'Files waits for handler selection');
 await click(100,144); // second matching handler
 await until(s=>s.editors[1]?.hash===fnv(body),'tap additional TXT handler');
 await end(1);await end(0);
 await click(42,16);await click(275,75);await click(111,74);
 await click(100,144);
 await page.screenshot({path:join(output,'app-default.png')});
 await key('ESC');await exit(old);
 const updated=await disk('hdd');
 const saved=assertHddProtected(bytes,updated);
 assert.equal((saved.files.get('WORK/KGUIPINS.DAT').readUInt32LE(4)>>>20)&31,20);
 await ctx.close();
 const again=await boot(updated);
 await launch(268,230);
 await until(s=>s.apps[0]?.magic===0x3246474b&&s.apps[0].frames>0,'Files after reboot');
 await key('CTRL+W');await until(selected,'Work TXT after reboot');
 await key('CTRL+O');
 await until(s=>s.editors[1]?.hash===fnv(body),'preferred handler skips chooser after reboot');
 await end(1);await end(0);await exit(again);
 assertHddProtected(updated,await disk('hdd'));
 assert.deepEqual(saved.files.get('WORK/CHOICE.TXT'),body);
 await ctx.close();pass('Files uses both TXT registrations and opens the selected document unchanged');
}
async function registeredApp(){
 const bytes=catalogFixture(0,'QuickCalc');
 const old=await boot(bytes);
 await key('CTRL+K');await type('quickcalc');await key('ENTER');
 await until(s=>s.apps[0]?.magic===0x3243474b&&s.apps[0].frames>0,'HDD-only search registration');
 await type('6*7=');
 await until(s=>s.apps[0]?.value===42,'registered calculator accepts input');
 await end(0);
 const generation=(await inspect()).cpu.views[0].generation;
 await launch(320,118);
 await until(s=>s.cpu.views[0].generation>generation&&s.apps[0]?.magic===0x3243474b&&s.apps[0].frames>0,'additional Welcome launcher button');
 await end(0);await exit(old);
 assertHddProtected(bytes,await disk('hdd'));assert.equal(sha(await disk('fd1')),sha(original));await ctx.close();
 pass('An additional APPS record launches by search and by tap without changing the FD');
}
async function shipped(){
 let old=await boot();await launch(118,192);await type('6*7=');let s=await until(s=>s.apps[0]?.magic===0x3243474b&&s.apps[0].value===42,'HDD calculator 42');
 await launch(268,192);s=await until(s=>s.apps[1]?.magic===0x324b474b&&s.apps[1].frames>0,'HDD clock');const seconds=s.apps[1].seconds;
 s=await until(s=>s.apps[1].seconds!==seconds,'HDD clock background progress');
 for(let id=0;id<2;id++){assert.equal(s.cpu.views[id].kind,1);assert.equal(s.cpu.diagnostics[id].frame.cs,59);assert.equal(s.cpu.diagnostics[id].frame.eflags&0x20000,0);assert.equal(s.cpu.diagnostics[id].pm32.openFiles,0);}
 assert.notEqual(s.cpu.views[0].cr3,s.cpu.views[1].cr3);assert.notEqual(s.cpu.views[0].physical,s.cpu.views[1].physical);
 await page.screenshot({path:join(output,'hdd-calculator-clock.png')});await end(1);await end(0);
 pass('HDD-only calculator and clock: actual CPL3, independent CR3/RAM, input and background progress');
 await editor();location(await inspect(),0,1);await text(0,'application HDD document');await key('CTRL+S');await picker(0,3,1);await type('APPDOC.TXT');await key('ENTER');await until(s=>!s.editors[0]?.dirty&&s.editors[0]?.mode===0,'HDD Editor save');
 await launch(268,230);s=await until(s=>s.apps[1]?.magic===0x3246474b&&s.apps[1].frames>0,'HDD Files');assert.equal(s.cpu.diagnostics[1].pm32.samples[13],0);assert.notEqual(s.cpu.views[0].cr3,s.cpu.views[1].cr3);
 const saved=await disk('hdd');assert.equal(protectedImages(saved,await disk('fd1')).files.get('WORK/APPDOC.TXT').toString(),'application HDD document');await page.screenshot({path:join(output,'hdd-files-editor.png')});await end(1);await end(0);
 pass('HDD-only Files and Editor, real DOS save, unchanged distribution apps and FD');
 await exit(old);protectedImages(await disk('hdd'),await disk('fd1'));await writeFile(join(output,'saved.thd'),saved);await ctx.close();
 old=await boot(saved);await editor();await open(0,'APPDOC.TXT',1);s=await until(s=>s.editors[0]?.hash===fnv('application HDD document'),'cold boot app and saved document');assert.equal(sha(await disk('hdd')),sha(saved));await page.screenshot({path:join(output,'hdd-app-cold-boot.png')});await exit(old);await ctx.close();pass('cold boot with distributed FD/HDD retains document and launches HDD Editor');
}
async function textApps(){let s;const old=await boot();
 await command(0,'ARGS32.EXE "two words" three');s=await until(s=>s.cpu.views[0].state===0&&s.cpu.diagnostics[0].pm32?.argc===3,'HDD quoted arguments');assert.equal(s.cpu.diagnostics[0].pm32.exitCode,0);
 await key('CTRL+L');await type('COUNT32.EXE 7\r');s=await until(s=>s.cpu.views[0].kind===1&&s.cpu.views[0].state===1&&s.cpu.views[0].counter>0,'HDD PM32 text application');
 await key('CTRL+E');await until(s=>s.cpu.views[0].state===0,'end HDD text app');
 await click(310,88);s=await until(s=>s.cpu.views[0].state===1&&s.cpu.views[0].counter>0,'restart HDD text app');await end(0);
 await exit(old);protectedImages(await disk('hdd'),await disk('fd1'));await ctx.close();
 pass('PM32 HDD text app, quoted startup arguments, restart and complete resource reclamation');
}

function brokenApp(corrupt){
 const bytes=Buffer.from(hdd),s=inspectHdd(bytes),name='APPS/KGCALC.EXE';
 if(corrupt){const at=s.data+(s.chains.get(name)[0]-2)*s.clusterBytes;bytes[at+bytes.readUInt32LE(at+84)]=0;}
 else{const c=s.chains.get('APPS')[0],at=s.data+(c-2)*s.clusterBytes+64;bytes[at]='X'.charCodeAt(0);}
 inspectHdd(bytes);return bytes;
}
async function rejection(kind){
 const bytes=kind==='missing-hdd'?null:kind==='foreign'?Buffer.from(hdd):brokenApp(kind==='corrupt');if(kind==='foreign')bytes[528]^=1;
 const old=await boot(bytes);await launch(118,192);await until(s=>s.gui.app?.heartbeat>10,'refused launch completes');await page.waitForTimeout(800);const s=await inspect();assert(s.cpu.views.every(v=>v.state===0));assert(!s.apps.some(a=>a?.magic===0x3243474b&&a.frames>0));assert.equal(sha(await disk('fd1')),sha(original));if(bytes)assert.equal(sha(await disk('hdd')),sha(bytes));await exit(old);await ctx.close();pass(kind+' rejects launch and preserves media and resources');
}
async function workSearch(){
 const source=Buffer.from('Paper receipt');
 const fixture=withHddFile(withHddFile(hdd,'ORDER.TXT',source),'ORDER2.TXT',source);
 const first=await boot(fixture);
 await launch(268,230);
 await until(s=>s.apps[0]?.magic===0x3246474b&&s.apps[0].frames>0,'Files');
 await key('CTRL+W');
 await until(s=>(s.cpu.diagnostics[0].pm32?.samples?.[9]&34)===32,'Work');
 await key('F7');
 const textIn=(s,str)=>s.canvases[0]?.texts.some(t=>t.includes(str));
 await until(s=>s.canvases[0]?.buttons.some(b=>b.text==='Mkdir'||b.text==='New folder')&&!textIn(s,'Loading'),'Work manager');
 await key('CTRL+F');
 await until(s=>textIn(s,'Name or contents'),'find files');
 await type('receipt');await key('ENTER');
 await until(s=>textIn(s,'1 of 2')&&textIn(s,'Space marks'),'find two matches by content');
 await type(' ');await key('DOWN');await type(' ');
 await until(s=>textIn(s,'marked 2'),'two files marked');
 await type('c');await until(s=>textIn(s,'Copied to Work'),'copy to new folder');
 const copied=assertHddProtected(fixture,await disk('hdd')).files;
 for(const name of ['ORDER.TXT','ORDER2.TXT']){
  assert.deepEqual(copied.get('WORK/'+name),source);
  assert.deepEqual(copied.get('WORK/COLLECT/'+name),source);
 }
 await key('ESC');await exit(first);await ctx.close();
 pass('Search by content and copy two selected files without changing the originals');
}
async function drafts(){
 const source=Buffer.from('Original');
 const fixture=withHddFile(hdd,'PLAN.TXT',source);
 const first=await boot(fixture);
 await editor();await text(0,'Draft version');
 await key('CTRL+D');
 await until(s=>s.canvases[0]?.texts.some(t=>t.includes('KGD0000.TXT')),'explicit draft saved');
 const exported=await disk('hdd');
 assert.deepEqual(inspectHdd(exported).files.get('WORK/KGD0000.TXT'),Buffer.from('Draft version'));
 await exit(first,true);await ctx.close();
 const second=await boot(exported);
 await editor();await open(0,'PLAN.TXT',1);
 await key('CTRL+Q');
 await until(s=>s.editors[0].mode===9,'compare a draft after reboot');
 await key('ENTER');
 await until(s=>s.editors[0].mode===0&&s.editors[0].dirty&&s.editors[0].bytes===13,'restore into memory');
 await saveAs(0,'KEPT.TXT',1);await until(s=>s.editors[0]?.mode===0&&!s.editors[0]?.dirty,'draft saved as');
 const files=inspectHdd(await disk('hdd')).files;
 assert.deepEqual(files.get('WORK/PLAN.TXT'),source);
 assert.deepEqual(files.get('WORK/KEPT.TXT'),Buffer.from('Draft version'));
 await exit(second);await ctx.close();
 pass('Draft compare, restore and Save As preserve original after restart');
}
async function standalone(){
 const legacy=await readFile(new URL('../public/kgui32/'+legacyImage,import.meta.url));
 const old=await boot(null,legacy);await editor();location(await inspect(),0,0,false);await exit(old);assert.equal(sha(await disk('fd1')),sha(legacy));await ctx.close();pass('explicit standalone FD compatibility still launches Editor without HDD');
}
async function mobileTools(){
 const old=await boot(hdd,original,true);
 await page.setViewportSize({width:390,height:844});
 const dock=page.locator('#kg-tools');
 async function tap(name){
  console.log('TAP',name);
  await dock.getByRole('button',{name,exact:true}).tap({timeout:6000});
  await page.waitForTimeout(400);
 }
 await tap('Kuma');await tap('Editor');
 await until(s=>s.editors[0]?.frames>0,'touch Editor');
 await dock.locator('summary').first().tap();
 const shared=dock.locator('textarea');
 await shared.fill('日本abc');await tap('ゲストへ');
 assert.match(await dock.locator('section > output').innerText(),/共有しました/);
 await shared.fill('');await tap('ゲストから');assert.equal(await shared.inputValue(),'日本abc');
 await page.setViewportSize({width:844,height:390});
 await tap('貼付');
 await until(s=>s.editors[0]?.bytes===7,'paste SJIS');
 const pkg=Buffer.from(hdFat.files.get(csvSource));
 pkg.write('KXMOB001',40,'ascii');
 pkg.write(fnv(Buffer.concat([pkg.subarray(0,48),pkg.subarray(56)])).toString(16).padStart(8,'0').toUpperCase(),48,'ascii');
 await dock.locator('#kg-package summary').tap();
 const files=dock.locator('#kg-package input');
 await files.first().setInputFiles(fileURLToPath(new URL('../public/kgui32/'+manifest.workspace_hdd.image,import.meta.url)));
 await files.last().setInputFiles({name:'KXMOB001.KGP',mimeType:'application/octet-stream',buffer:pkg});
 const download=page.waitForEvent('download',{timeout:15000});
 await tap('複製を保存');
 const staged=inspectHdd(await readFile(await (await download).path()));
 assert.deepEqual(staged.files.get('APPS/KXMOB001.KGP'),pkg);
 assert.ok(!staged.files.has('APPS/KXMOB001.EXE'));
 for(const [path,bytes] of hdFat.files)assert.deepEqual(staged.files.get(path),bytes,path);
 assert.ok(!inspectHdd(await disk('hdd')).files.has('APPS/KXMOB001.KGP'));
 await tap('閉じる');await exit(old,true);await ctx.close();
 pass('Portrait and landscape KGUI32 tools, explicit Japanese clipboard and paste');
}
try{
 if(only==='all'||only==='mobile')await mobileTools();
 if(only==='all'||only==='search')await workSearch();
 if(only==='all'||only==='drafts')await drafts();
 if(only==='all'||only==='packages')await packages();
 if(only==='all'||only==='shipped'||only==='registry')await registeredApp();
 if(only==='all'||only==='handler')await registeredHandler();
 if(only==='all'||only==='shipped')await shipped();
 if(only==='all'||only==='text')await textApps();
 for(const kind of ['missing','corrupt','missing-hdd','foreign'])if(only==='all'||only===kind)await rejection(kind);
 if(only==='all'||only==='standalone'){
  const repeats=Number(process.env.KGUI32_STANDALONE_REPEATS??1);assert(Number.isInteger(repeats)&&repeats>=1&&repeats<=20);
  for(let i=0;i<repeats;i++)await standalone();
 }
 await writeFile(join(output,'verification.json'),JSON.stringify({video,source:manifest.source_commit,fd:manifest.sha256,hdd:manifest.workspace_hdd.sha256,fdFree:distribution.fd_free_bytes,results},null,2)+'\n');
}catch(e){await writeFile(join(output,'failure.json'),JSON.stringify({error:String(e),last:await inspect().catch(()=>null),results},null,2)+'\n');await page?.screenshot({path:join(output,'failure.png')}).catch(()=>{});throw e;}finally{await browser.close();}
