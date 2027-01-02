import assert from 'node:assert/strict';
import {inspectHdd,withHddFile,assertHddProtected,fullHdd} from './kgui32-hdd-fat.mjs';
import {fnv,sha} from './practical32-harness.mjs';
import {inspectHeadless,inspectProcess} from './process32-inspect.mjs';
const proc=s=>s.process,active=s=>proc(s)?.tasks.filter(t=>t.token)??[],raw=(s,id=0)=>s.appRaw?.[id]??s.expanded.slots[id].pm?.samples??[];
function reclaimed(s){
 assert.equal(proc(s).stackOk,1);
 assert(active(s).every(t=>!t.fds.some(f=>f.token)&&!t.messages));
 assert(proc(s).pipes.every(p=>!p.used&&!p.count));
 if(!active(s).length)assert(proc(s).pages.every(p=>!p.handle&&!p.used),'all process XMS pages returned');
}
async function prime(p){await p.launch('editor');await p.end(0);}
// Hold more owners and messages than K32PROC2 could track at once.
// End the parent through its own console so orphan reclamation is exercised.
async function processPressure(p){
 await p.run(0,'PROCTEST.EXE grow');
 const s=await p.untilProcess(s=>{
  const a=raw(s);
  assert(!a[15],'process pressure failure line '+a[15]);
  const done=active(s).find(t=>t.state===3);
  assert(!done,'unexpected child exit '+JSON.stringify(done));
  return a[1]===50&&active(s).filter(t=>t.state===2).length===13;
 },'twelve simultaneous children with independent process, IPC and stream backing');
 const owner=active(s).find(t=>!t.parent);
 assert(owner);
 assert.equal(owner.slot,0);
 assert.equal(owner.fds.length,16);
 const children=active(s).filter(t=>t.parent===owner.token);
 assert.equal(new Set(children.map(c=>c.slot)).size,12);
 assert(children.every(t=>t.messages===2));
 assert.equal(proc(s).pipes.filter(pipe=>pipe.used&&pipe.count===4).length,8);
 const pages=proc(s).pages.filter(page=>page.handle);
 assert.equal(new Set(pages.map(page=>page.handle)).size,5);
 assert.equal(new Set(active(s).map(t=>t.physical)).size,13);
 await p.h.type('q');
 const clean=await p.untilProcess(s=>!active(s).length&&s.expanded.slots.every(x=>!x.state),'owner exit reclaims all children and XMS pages');
 assert.equal(clean.expanded.slots[0].pm.exitCode,0);
 reclaimed(clean);
 // Reuse slot zero and exercise the real Tasks menu after the desktop
 // has grown beyond the fixed manager view.
 await prime(p);
 reclaimed(await p.untilProcess(s=>!active(s).length,'reused owner cleared after expansion'));
 p.pass('12 live children, 24 queued messages and eight nonempty pipes release all five XMS pages',{slots:children.map(t=>t.slot),pages});
}
export async function processTests(p,video,suite){
 const {h,until,samples}=p,capacity=suite==='process4'?4:2,vector=await h.bootHdd(undefined,true,capacity===4?32:16);await prime(p);await p.run(0,'PROCTEST.EXE '+capacity);
 let peerProof=null;
 // Observe the CPU-published counter and process owners during the transfer.
 // Bitmap contents and the I/O broker's unrelated busy flag are unnecessary.
 let s=await p.untilProcess(s=>{
  const a=raw(s);
  assert(!a[15],'PROCTEST failure line '+a[15]);
  assert.notEqual(s.expanded.slots[0].state,4);
  if(capacity===4&&a[1]===3&&a[10]){
   const peer=active(s).find(t=>t.token===a[10]&&t.parent===a[2]&&t.state===2);
   const slot=peer&&s.expanded.slots[peer.slot];
   const counter=peer&&raw(s,peer.slot)[2];
   if(slot&&slot.generation===peer.generation&&Number.isInteger(counter)){
    if(!peerProof)peerProof={token:peer.token,slot:peer.slot,generation:peer.generation,runs:slot.usage.runs,counter};
    else if(peerProof.token===peer.token&&peerProof.generation===peer.generation&&slot.usage.runs>peerProof.runs&&counter>peerProof.counter)peerProof.progress=true;
   }
  }
  return a[0]===0x3250434b&&a[1]===6;
 },'real lifecycle/IPC/70001-byte binary pipe/backpressure/EOF/cancel/fault/capacity '+capacity,600000);
 const a=raw(s),owner=active(s).find(t=>t.token===a[2]);assert(owner);assert.equal(owner.slot,0);assert.equal(owner.generation,s.expanded.slots[0].generation);assert.equal(owner.physical,s.expanded.slots[0].physical);assert.equal(a[3],owner.generation);assert.equal(a[4],0);assert.equal(a[6],70001);assert.equal(a[7],fnv(Buffer.from(Array.from({length:70001},(_,i)=>(i*13+7)&255))));assert.equal(a[9],6);assert.equal(s.expanded.slots[0].pm.features,783);assert.equal(s.expanded.slots[0].pm.frame.cs,59);assert.equal(active(s).length,1);if(capacity===4)assert(peerProof?.progress,'count peer progresses while binary pipe blocks');reclaimed(s);
 p.pass('Real CPL3 '+capacity+'-slot process lifecycle, parent-owned 64-byte IPC, 70001 binary bytes, EOF/backpressure, exit37, isolated #PF142, cancellation130, six pointer/permission checks and exhaustion recovery',{stats:a,owner,peerProof,launches:proc(s).launches});
 const old={token:owner.token,generation:owner.generation,physical:owner.physical};await p.end(0);await until(s=>proc(s)&&active(s).length===0,'root End reclaims process identity');
 // Parent End and a genuine parent guard fault must cancel/reap the held child.
 for(const mode of ['h','f']){
  await p.run(0,'PROCTEST.EXE '+capacity+' '+mode);
  s=await until(s=>{const a=raw(s);assert(!a[15],'PROCTEST orphan setup '+a[15]);return a[1]===20&&a[8]&&active(s).some(t=>t.token===a[8]&&t.state===2)||mode==='f'&&s.expanded.slots[0].state===4;},'parent '+mode+' has owned child',600000);
  const generation=s.expanded.slots[0].generation;assert.notEqual(generation,old.generation);
  if(mode==='h')await p.end(0);else{s=await until(s=>s.expanded.slots[0].state===4,'real parent guard fault');assert.equal(s.expanded.slots[0].pm.reason,14);await p.end(0);}
  s=await until(s=>proc(s)&&active(s).length===0&&s.expanded.slots.every(x=>x.state===0),'orphan tree and backing reclaimed');reclaimed(s);assert(s.expanded.slots.every(x=>!x.pm||!x.pm.handle));
 }
 if(capacity===4)await processPressure(p);
 assert.equal(sha(await h.disk('hdd')),sha(p.original));p.pass('Parent End and actual parent #PF cancel descendants; repeated generations reclaim every endpoint, queued message, pipe and XMS handle');await p.cleanup(vector,true);
 // Observe a real DOS client after the GUI's cleanup. No GUI pump is active.
 await h.type('KPRUN\r');let headless;for(let deadline=Date.now()+180000;Date.now()<deadline;){headless=await inspectHeadless(h.page());if(headless?.phase===3)break;await h.page().waitForTimeout(100);}assert.equal(headless?.phase,3);assert.equal(headless.error,0);assert.equal(headless.exitCode,0);assert(headless.steps>0);assert.equal(headless.largestBefore,headless.largestAfter);const broker=await inspectProcess(h.page());assert.equal(broker.stackOk,1);assert(broker.pages.every(p=>!p.handle&&!p.used));assert(broker.tasks.every(t=>!t.token));assert(broker.pipes.every(x=>!x.used));p.pass('The same protected shell and inherited streams run through a real DOS scheduler without the GUI, restoring the DOS allocation maximum',headless);await h.closeContext();
 if(capacity===2){
  const pair=await h.bootHdd();
  await p.launch('editor',0);await p.launch('editor',1);await p.end(0);await p.end(1);
  await p.run(0,'PROCTEST.EXE send');
  s=await until(s=>raw(s)[1]===40&&raw(s)[2],'independent sender publishes its token');
  const sender=raw(s)[2];
  await p.run(1,'PROCTEST.EXE receive '+sender);
  s=await until(s=>raw(s,1)[1]===41&&raw(s,1)[2],'independent receiver opts in');
  const receiver=raw(s,1)[2];
  const roots=active(s).filter(t=>t.token===sender||t.token===receiver);
  assert.equal(roots.length,2);
  assert(roots.every(t=>t.parent===0));
  await p.focus(0);await h.type(String(receiver)+'\r');
  await until(s=>raw(s)[1]===43&&raw(s,1)[1]===42,'receiver reads exact six bytes and revokes admission');
  await h.type('r');
  await until(s=>raw(s)[1]===44&&!raw(s)[15]&&!raw(s,1)[15],'send after revocation is rejected');
  await p.cleanup(pair);
  p.pass('Independent CPL3 roots exchange one authorized message, reject sends after revoke, and reclaim both owners');
 }
 if(capacity===2){const source=Buffer.from(inspectHdd(p.original).files.get('APPS/PROCTEST.EXE'));source.writeUInt32LE(271,92);const fixture=withHddFile(p.original,'NOPROC.EXE',source),v=await h.bootHdd(fixture);await prime(p);await p.run(0,'A:\\WORK\\NOPROC.EXE noapi');s=await until(s=>raw(s)[0]===0x3250434b&&raw(s)[1]===30,'real process capability refusal');assert.equal(s.expanded.slots[0].pm.frame.cs,59);assert.equal(active(s).length,0);assert.equal(sha(await h.disk('hdd')),sha(fixture));await p.cleanup(v);p.pass('A preboot capability-disabled executable receives ENOSYS from actual CPL3 without registering a process');
 const f=await h.boot(null,h.legacy);await prime(p);await p.run(0,'PROCTEST.EXE 2');s=await until(s=>{assert(!raw(s)[15]);return raw(s)[1]===6;},'complete FD same process/pipe diagnostics',600000);assert.equal(raw(s)[6],70001);assert.equal(sha(await h.disk('fd1')),sha(h.legacy));await p.cleanup(f);p.pass('Complete FD fallback runs the same process and binary-pipe diagnostics without media changes');}
}
export async function shellInput(p,text){
 // The key counter remains available while a foreground child waits on stdin.
 const {h,untilProcess}=p;
 let acknowledged;
 for(const c of text){
  await p.focus(0);
  const before=await untilProcess(s=>raw(s)[0]===0x3248534b,'shell input ready');
  const events=raw(before)[9],generation=before.expanded.slots[0].generation,key=c.charCodeAt(0);
  if(c==='\r')await h.key('ENTER');else await h.type(c);
  acknowledged=await untilProcess(s=>s.expanded.slots[0].generation===generation&&raw(s)[9]>events&&raw(s)[11]===key,'shell acknowledges key '+key);
 }
 return acknowledged;
}
async function command(p,line,expected=0){const before=raw(await p.untilProcess(s=>raw(s)[1]===1,'shell prompt'))[8];await shellInput(p,line+'\r');const s=await p.untilProcess(s=>raw(s)[8]>before&&raw(s)[1]===1,'foreground completes '+line,600000);assert.equal(raw(s)[7]|0,expected);assert.equal(active(s).length,1);reclaimed(s);return s;}
async function shell(p){await p.h.key('F2');await p.h.click(130,302);return p.untilProcess(s=>raw(s)[0]===0x3248534b&&raw(s)[10]===0,'F2 protected shell tile');}
export async function shellTests(p,video){
 const {h,untilProcess:until}=p,input=Buffer.from(Array.from({length:70001},(_,i)=>(i*11+3)&255)),original=Buffer.from('ORIGINAL\r\n');let fixture=withHddFile(p.original,'IN.BIN',input);fixture=withHddFile(fixture,'OUT.TXT',original);fixture=withHddFile(fixture,'LOCK.TXT',original,33);fixture=withHddFile(fixture,'STALE.TXT',original);
 const jp=Buffer.from([0x82,0xa0,0x81,0x7c]);
 fixture=withHddFile(fixture,'WORKFLOW.TXT',Buffer.concat([
  Buffer.from('mkdir BOX\r\ncopy RAW.TXT BOX\\DATA.TXT\ncd BOX\nsort DATA.TXT >SORT.TXT\nfind apple <SORT.TXT >HITS.TXT\ndir H?TS.* >LIST.TXT\nmove DATA.TXT OLD.TXT\ndel OLD.TXT\ntry KTOOL32 exit 7\nif errorlevel 7 echo caught >RESULT.TXT\nif exist HITS.TXT echo ok >>RESULT.TXT\nrepeat 2 echo '),
  jp,Buffer.from(' >>RESULT.TXT\nKTOOL32 error 2>DIAG.TXT >STD.TXT\ncd ..\n')]));
 fixture=withHddFile(fixture,'RAW.TXT',Buffer.from('pear\napple\napples'));
 fixture=withHddFile(fixture,'KSHINIT.TXT',Buffer.from('set boot=ready\r\n'));
 fixture=withHddFile(fixture,'DAILY.TXT',Buffer.from('rem profile\r\npath tools;apps\r\nset app=KVTERM.COM\necho %app% 2 4 3 >DOSCFG.TXT\necho next | upper >>DOSCFG.TXT\r\n'));
 fixture=withHddFile(fixture,'STOP.TXT',Buffer.from('KTOOL32 exit 37 >>DOSCFG.TXT\necho unexpected >DOSCFG.TXT'));
 let vector=await h.bootHdd(fixture,true,32);await shell(p);
 await command(p,'batch WORKFLOW.TXT');
 const work=assertHddProtected(fixture,await h.disk('hdd')).files;
 assert.equal(work.get('WORK/BOX/SORT.TXT').toString(),'apple\r\napples\r\npear\r\n');
 assert.equal(work.get('WORK/BOX/HITS.TXT').toString(),'apple\r\napples\r\n');
 assert.equal(work.get('WORK/BOX/LIST.TXT').toString(),'HITS.TXT 15\r\n');
 assert.deepEqual(work.get('WORK/KTRASH/BOX/OLD.TXT'),work.get('WORK/RAW.TXT'));
 assert(!work.has('WORK/BOX/OLD.TXT')&&!work.has('WORK/BOX/DATA.TXT'));
 const nl=Buffer.from('\r\n');
 assert.deepEqual(work.get('WORK/BOX/RESULT.TXT'),Buffer.concat([Buffer.from('caught\r\nok\r\n'),jp,nl,jp,nl]));
 assert.equal(work.get('WORK/BOX/DIAG.TXT').toString(),'KTOOL32 diagnostic\r\n');
 assert.equal(work.get('WORK/BOX/STD.TXT').length,0);
 p.pass('KSH32 Work workflow, wildcard list, trash, conditions, Shift-JIS repeat and stderr');
 await command(p,'batch DAILY.TXT');
 await command(p,'saveenv');
 await shellInput(p,'ec');
 await h.key('TAB');
 await until(s=>raw(s)[10]===5,'Tab completes echo and a space');
 await h.key('UP');
 await until(s=>raw(s)[10]===7,'Up recalls saveenv');
 await h.key('DOWN');
 await until(s=>raw(s)[10]===5,'Down restores the draft');
 await h.key('CTRL+C');
 await until(s=>raw(s)[10]===0,'clear recalled draft');
 await command(p,'batch STOP.TXT',-37);
 const daily=assertHddProtected(fixture,await h.disk('hdd'));
 assert.equal(daily.files.get('WORK/KSHENV.TXT').toString(),'PATH=TOOLS;APPS\r\nBOOT=ready\r\nAPP=KVTERM.COM\r\n');
 assert.deepEqual(daily.files.get('WORK/DOSCFG.TXT'),Buffer.from('KVTERM.COM 2 4 3\r\nNEXT\r\n'));
 p.pass('Work batch, PATH, variables, append pipeline and failure preservation');
 let s=await command(p,'KTOOL32.EXE echo mixed | KTOOL32.EXE upper >OUT.TXT');assert.equal(raw(s)[4],7);await command(p,'KTOOL32.EXE cat <IN.BIN >COPY.BIN');let exported=await h.disk('hdd'),disk=assertHddProtected(fixture,exported);assert.deepEqual(disk.files.get('WORK/OUT.TXT'),Buffer.from('MIXED\r\n'));assert.deepEqual(disk.files.get('WORK/COPY.BIN'),input);
 await command(p,'KTOOL32.EXE echo one two | KTOOL32.EXE upper | KTOOL32.EXE wc >COUNT.TXT');
 disk=assertHddProtected(fixture,await h.disk('hdd'));
 assert.deepEqual(disk.files.get('WORK/COUNT.TXT'),Buffer.from('1 lines 2 words 9 bytes\r\n'));
 await command(p,'KTOOL32.EXE error >ERR.TXT');
 disk=assertHddProtected(fixture,await h.disk('hdd'));
 assert.equal(disk.files.get('WORK/ERR.TXT')?.length,0,'console diagnostic is separate from redirected stdout');
 await shellInput(p,'bg KTOOL32.EXE wait\r');
 s=await until(s=>raw(s)[12]&&active(s).some(t=>t.token===raw(s)[12]&&t.state===2),'owned shell background job');
 const job=raw(s)[12];
 await shellInput(p,'bg KTOOL32.EXE wait\r');
 const liveJobs=s=>active(s).filter(t=>t.parent&&t.state===2);
 s=await until(s=>liveJobs(s).length===2,'two simultaneous background jobs');
 const second=liveJobs(s).find(t=>t.token!==job);
 assert.equal(second.parent,liveJobs(s).find(t=>t.token===job).parent);
 // The process tree uses real owner generations, not list indices.
 const first=liveJobs(s).find(t=>t.token===job);
 const priority=s=>s.expanded.slots[first.slot].usage.priority;
 const initial=priority(s),sibling=s.expanded.slots[second.slot].usage.priority;
 await h.click(205,13);await h.click(375,76);
 await h.click(522,144);
 s=await until(s=>priority(s)===(initial+1)%3,'tree changes the first child priority');
 assert.equal(s.expanded.slots[second.slot].usage.priority,sibling);
 assert.deepEqual(liveJobs(s).map(t=>t.token),[job,second.token]);
 await h.key('ESC');
 p.pass('Task tree priority change targets one live generation only');
 await shellInput(p,'jobs\r');
 await until(s=>[job,second.token].every(t=>s.expanded.slots[0].screen.includes('Job '+t+' running')),'jobs lists both tokens');
 await shellInput(p,'cancel\r');
 await until(s=>s.expanded.slots[0].screen.includes('Specify a job token')&&liveJobs(s).length===2,'ambiguous cancel preserves both jobs');
 await shellInput(p,'cancel '+second.token+'\r');
 await until(s=>raw(s)[13]===130&&raw(s)[14]===2&&liveJobs(s).length===1&&liveJobs(s)[0].token===job,
  'targeted cancellation leaves its sibling running');
 await shellInput(p,'wait '+second.token+'\r');
 await until(s=>(raw(s)[7]|0)===-130&&raw(s)[12]===job,'wait returns the retained exit code');
 await shellInput(p,'cancel\r');
 await until(s=>active(s).some(t=>t.token===job&&t.state===3)||(!raw(s)[12]&&raw(s)[13]===130),'background job cancel arrives at broker');
 await shellInput(p,'jobs\r');
 s=await until(s=>!raw(s)[12]&&raw(s)[13]===130&&active(s).length===1,'background cancellation reaps child');
 reclaimed(s);
 p.pass('Three-stage pipeline, byte/word/line counts, separate diagnostics, multi-job listing, targeted wait/cancel and single-job cancel');
 const done=raw(s)[15];
 await shellInput(p,'bg KTOOL32 wait\r');
 s=await until(s=>raw(s)[12]&&liveJobs(s).length===1,'background command resolved through APPS');
 await shellInput(p,'fg '+raw(s)[12]+'\r');
 await h.key('CTRL+C');
 s=await until(s=>raw(s)[15]>done&&!raw(s)[12]&&(raw(s)[7]|0)===-130&&active(s).length===1,'fg cancellation returns status and reaps child');
 reclaimed(s);
 p.pass('fg forwards Ctrl+C cancellation to a live job');
 // The interactive prompt must keep pumping I/O even with no more keys.
 // Wait for the CPU-side result before looking at the exported Work volume.
 const beforeBackground=raw(s)[15];
 await shellInput(p,'bg KTOOL32.EXE cat <COUNT.TXT | KTOOL32.EXE upper >ASYNC.TXT\r');
 s=await until(s=>raw(s)[15]>beforeBackground&&!raw(s)[12],'background pipeline reaches EOF while prompt is idle');
 assert.equal(raw(s)[13],0);
 assert.equal(raw(s)[14],0);
 assert.equal(active(s).length,1);
 reclaimed(s);
 disk=assertHddProtected(fixture,await h.disk('hdd'));
 assert.deepEqual(disk.files.get('WORK/ASYNC.TXT'),Buffer.from('1 LINES 2 WORDS 9 BYTES\r\n'));
 assert.deepEqual(disk.files.get('WORK/COUNT.TXT'),Buffer.from('1 lines 2 words 9 bytes\r\n'));
 p.pass('Background pipeline reads from Work, publishes exact output and reclaims all endpoints without polling jobs');
 for(const [line,error] of [['KTOOL32.EXE exit 7 | KTOOL32.EXE cat | KTOOL32.EXE wc >OUT.TXT',-7],['ARGS32.EXE >OUT.TXT',-38],['KTOOL32.EXE echo changed >LOCK.TXT',-13]]){const before=await h.disk('hdd');await command(p,line,error);const after=assertHddProtected(before,await h.disk('hdd'));assert.deepEqual(after.files.get('WORK/OUT.TXT'),Buffer.from('MIXED\r\n'));assert.deepEqual(after.files.get('WORK/LOCK.TXT'),original);assert(![...after.files.keys()].some(n=>/\.(TMP|BAK)$/.test(n)));}
 const staleCommand=raw(await until(s=>raw(s)[1]===1,'shell prompt before stale redirection'))[8];
 const submitted=await shellInput(p,'KTOOL32.EXE cat >STALE.TXT\r');
 const capturesRevision=s=>raw(s)[1]===2&&active(s).some(t=>t.parent&&t.state===2);
 if(!capturesRevision(submitted))await until(capturesRevision,'redirect captures original revision');
 await p.launch('editor',2);await p.end(2);await p.run(2,'KGEDIT.EXE work STALE.TXT');await until(s=>p.samples(s,2)[0]===0x3345474b&&p.samples(s,2)[4]===original.toString().replaceAll('\r','').length,'peer editor opens captured destination');await p.appKey(2,'Z');await p.appKey(2,'CTRL+S');await until(s=>p.samples(s,2)[8]===0&&!p.samples(s,2)[12],'peer publishes newer revision');await p.end(2);const newer=Buffer.from(inspectHdd(await h.disk('hdd')).files.get('WORK/STALE.TXT'));assert.notDeepEqual(newer,original);
 await p.focus(0);await h.key('CTRL+D');s=await until(s=>raw(s)[8]>staleCommand&&raw(s)[1]===1,'stale redirection refuses commit',600000);assert.equal(raw(s)[7]|0,-116);assert.deepEqual(assertHddProtected(fixture,await h.disk('hdd')).files.get('WORK/STALE.TXT'),newer);reclaimed(s);p.pass('A peer edits the captured destination while cat waits; stale shell commit retains the newer original and closes all stream/file handles');
 p.pass('F2 launches actual CPL3 shell; quoted single pipeline redirects exact output and 70001 binary input bytes; nonzero child, incompatible legacy writer and read-only destination preserve originals and leave no TMP/BAK');
 const completed=raw(s)[8];await shellInput(p,'KTOOL32.EXE cat\r');await until(s=>raw(s)[1]===2,'interactive inherited stdin');await shellInput(p,'abc\r');await h.key('CTRL+D');s=await until(s=>raw(s)[8]>completed&&raw(s)[1]===1,'Ctrl+D closes inherited stdin');assert.equal(raw(s)[7],0);assert.equal(raw(s)[4],5);
 const before=raw(s)[8];await shellInput(p,'KTOOL32.EXE wait\r');await until(s=>raw(s)[1]===2&&active(s).some(t=>t.parent&&t.state===2),'foreground child running');await h.key('CTRL+C');s=await until(s=>raw(s)[8]>before&&raw(s)[1]===1&&active(s).length===1,'Ctrl+C returns shell prompt and reaps child');assert.equal(raw(s)[7]|0,-130);reclaimed(s);
 const generation=s.expanded.slots[0].generation;await shellInput(p,'KTOOL32.EXE wait\r');await until(s=>active(s).some(t=>t.parent&&t.state===2),'child before shell End');await p.end(0);s=await until(s=>!active(s).length&&s.expanded.slots.every(x=>!x.state),'shell End cascades cancellation');assert.equal(s.expanded.slots[0].generation,generation);exported=await h.disk('hdd');await p.cleanup(vector);p.pass('Interactive stdin and EOF flow through inherited capabilities; Ctrl+C reaps the foreground and returns the prompt; End reclaims the entire shell tree');
 // Exercise both two- and four-slot starting profiles. A missing heap
 // budget used to exhaust XMS before the fifth blocked child could start.
 const memoryMiB=video==='pegc'?16:32;
 vector=await h.bootHdd(exported,true,memoryMiB);await shell(p);
 await command(p,'echo %app% >RESTORE.TXT');
 assert.deepEqual(assertHddProtected(exported,await h.disk('hdd')).files.get('WORK/RESTORE.TXT'),Buffer.from('KVTERM.COM\r\n'));
 p.pass('KSH32 startup file, completion, history draft and saved environment across boot');
 await command(p,'KTOOL32.EXE cat <COPY.BIN >COLD.BIN');disk=assertHddProtected(exported,await h.disk('hdd'));assert.deepEqual(disk.files.get('WORK/COLD.BIN'),input);
 p.pass('Exported HDD cold boot reloads exact redirected binary bytes');
 // Block all five children on inherited stdin before writing. A short echo
 // could finish in an earlier slot and never exercise dynamic expansion.
 const pipeline=raw(await until(s=>raw(s)[1]===1,'shell ready for five commands'))[8];
 await shellInput(p,'KTOOL32.EXE cat|KTOOL32.EXE cat|KTOOL32.EXE upper|KTOOL32.EXE cat|KTOOL32.EXE wc >FIVE.TXT\r');
 s=await until(s=>{
  assert.equal(raw(s)[8],pipeline,'pipeline exited before input, status '+(raw(s)[7]|0));
  return liveJobs(s).length===5&&proc(s).pipes.filter(pipe=>pipe.used).length===6;
 },'five live pipeline children and six stream buffers');
 const slots=liveJobs(s).map(t=>t.slot);
 assert.equal(new Set(slots).size,5);
 assert.ok(slots.some(i=>i>=5));
 await shellInput(p,'one two\r');
 await h.key('CTRL+D');
 s=await until(s=>raw(s)[8]>pipeline&&raw(s)[1]===1,'five-stage EOF and shell prompt');
 assert.equal(raw(s)[7],0);
 assert.equal(raw(s)[6],5);
 assert.equal(active(s).length,1);
 reclaimed(s);
 disk=assertHddProtected(exported,await h.disk('hdd'));
 assert.deepEqual(disk.files.get('WORK/FIVE.TXT'),Buffer.from('1 lines 2 words 9 bytes\r\n'));
 p.pass('Five live protected children use expanded slots, redirect exact bytes and release all six pipes',{memoryMiB,slots});
 for(let count=1;count<=4;count++){
  await shellInput(p,'bg KTOOL32.EXE wait\r');
  await until(s=>liveJobs(s).length===count,'hold child before shell exit '+count);
 }
 const jobs=liveJobs(await until(s=>liveJobs(s).length===4,'four running jobs')).map(t=>t.token);
 await shellInput(p,'service start KTOOL32.EXE wait\r');
 s=await until(s=>liveJobs(s).length===5,'fifth job grows the job table');
 const service=liveJobs(s).find(t=>!jobs.includes(t.token));
 assert.ok(service);
 assert.deepEqual(liveJobs(s).filter(t=>t.token!==service.token).map(t=>t.token),jobs);
 await shellInput(p,'service list\r');
 await until(s=>s.expanded.slots[0].screen.includes('Service '+service.token+' running'),'service listed by its immutable token');
 const stops=raw(s)[15];
 await shellInput(p,'service stop '+service.token+'\r');
 s=await until(s=>raw(s)[15]>stops&&active(s).length===5,'stop only the selected service');
 assert.equal(raw(s)[13],130);
 assert.equal(raw(s)[14],2);
 assert.deepEqual(liveJobs(s).map(t=>t.token),jobs);
 // An exiting shell can release its page table before the final key sample.
 await shellInput(p,'exit');
 await h.key('ENTER');
 s=await until(s=>!active(s).length&&s.expanded.slots.every(t=>!t.state),'exit reclaims four background children');
 reclaimed(s);
 await p.cleanup(vector);
 p.pass('Dynamic fifth job starts and stops as a service, then shell exit reaps all four original children');
 const full=fullHdd(withHddFile(p.original,'OUT.TXT',original));vector=await h.bootHdd(full,true,32);await shell(p);await command(p,'KTOOL32.EXE echo changed >OUT.TXT',-28);disk=assertHddProtected(full,await h.disk('hdd'));assert.deepEqual(disk.files.get('WORK/OUT.TXT'),original);assert.deepEqual(disk.files.get('WORK/OUT.TMP'),Buffer.alloc(0),'failed empty TMP remains available for explicit inspection');assert(!disk.files.has('WORK/OUT.BAK'));await p.cleanup(vector);p.pass('Full HDD redirection retains exact original bytes and inspectable TMP, with every writer closed');
}
