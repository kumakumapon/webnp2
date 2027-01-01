// Exercises the shipped HDD, guest settings and host status without starting a server.
import assert from 'node:assert/strict';
import { verifyDesktopLink } from './kgui32-desktop-link.mjs';
import { verifyKguiSnapshot } from './kgui32-snapshot.mjs';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {toolsHarness, fnv} from './kgui32-tools-harness.mjs';
import {assertHddProtected, withHddFile} from './kgui32-hdd-fat.mjs';

const [base = 'http://127.0.0.1:4173/webnp2/', output = 'test-results/kgui32-desktop-settings', video = 'pegc'] = process.argv.slice(2);
const h = await toolsHarness(base, output, video, {touch:true, viewport:{width:390,height:844}});
const retained = (id, text) => h.until(s => {
  const canvas=s.canvases[id];
  return canvas && [...canvas.texts,...canvas.buttons.map(b=>b.text)].some(value=>value.includes(text));
}, text);
const has = (id, code) => h.until(s => s.canvases[id]?.controls.includes(code), 'control '+code);
const owned = (id, program) => h.until(s => s.resources.usage[id]?.program === program && s.bridge.tokens[id], program);
const gone = id => h.until(s => s.cpu.views[id].state === 0, 'closed '+id);

async function launch(query, program, id = 0) {
  await h.key('CTRL+K');
  await h.type(query);
  await h.key('ENTER');
  return owned(id, program);
}
async function tap(x, y) {
  const {gui} = await h.inspect();
  const canvas = h.page().locator('#canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  assert.ok(box);
  await h.page().touchscreen.tap(box.x + x*box.width/gui.width, box.y + y*box.height/gui.height);
}
async function tapControl(code) {
  const s = await has(0, code);
  const b = s.canvases[0].buttons.find(b => b.id === code);
  const o = h.origin(s, 0);
  await tap(o.x+8+b.x+b.w/2, o.y+30+b.y+b.h/2);
}
async function crop(x, y, width, height, previous = '') {
  const result = await h.page().waitForFunction(({x,y,width,height,previous}) => {
    const canvas = document.createElement('canvas');
    canvas.width=width; canvas.height=height;
    canvas.getContext('2d').drawImage(document.querySelector('#canvas'),x,y,width,height,0,0,width,height);
    const image = canvas.toDataURL();
    return image!==previous && image;
  }, {x,y,width,height,previous}, {timeout:20000});
  try { return await result.jsonValue(); }
  finally { await result.dispose(); }
}
async function meter(gui) {
  const result = await h.page().waitForFunction(({owner,cookie}) => {
    const ram = atob(window.np2debug.np2.readMemoryBase64(0x10000,0x90000).base64);
    const word = i => (ram.charCodeAt(i)|ram.charCodeAt(i+1)<<8|ram.charCodeAt(i+2)<<16|ram.charCodeAt(i+3)<<24)>>>0;
    for(let at=ram.indexOf('KGPERF01');at>=0;at=ram.indexOf('KGPERF01',at+1)){
      if(word(at+8)!==1 || word(at+12)!==68 || word(at+16)!==owner || word(at+20)!==cookie ||
          word(at+28)!==1 || !word(at+36))continue;
      const keys=['hz','ready','startup','frames','paintLast','paintMax','pixelsLast','pixelsTotal','inputCount','inputLast','inputMax'];
      return Object.fromEntries(keys.map((name,i)=>[name,word(at+24+i*4)]));
    }
    return null;
  }, {owner:gui.owner,cookie:gui.cookie}, {timeout:15000});
  try { return await result.jsonValue(); }
  finally { await result.dispose(); }
}
async function hostByte(offset, value) {
  const {gui} = await h.inspect();
  await h.page().waitForFunction(({address,offset,value}) =>
    atob(window.np2debug.np2.readMemoryBase64(address+offset,1).base64).charCodeAt(0)===value,
    {address:gui.address,offset,value}, {timeout:15000});
}
async function toggleMute() {
  await h.page().getByRole('button',{name:/^(More|その他)$/}).click();
  const menu=h.page().locator('.toolbar-overflow-menu');
  await menu.getByText(/^(Sound|サウンド)$/).click();
  await menu.getByText(/^(Mute|ミュート)$/).click();
}
async function toastColor(success) {
  const {gui} = await h.inspect();
  // PEGC approximates the theme palette. Both devices preserve the dominant hue.
  const result = await h.page().waitForFunction(({x,y,success}) => {
    const c = document.createElement('canvas');
    c.width=c.height=1;
    const ctx=c.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(document.querySelector('#canvas'),x,y,1,1,0,0,1,1);
    const [r,g,b]=ctx.getImageData(0,0,1,1).data;
    return success?g>r&&g>b&&g>=64:r>2*g&&r>2*b&&r>=96;
  }, {x:(gui.width-512)/2+3,y:gui.height-58,success}, {timeout:25000});
  await result.dispose();
}
async function choose(name) {
  let s=await has(0,412);
  for(let i=0;i<8;i++){
    const draws=s.canvases[0].draws, o=h.origin(s,0);
    const row=draws.find(d=>d.y>=66&&d.text.startsWith(name+' '));
    if(row){await h.click(o.x+24,o.y+30+row.y+7);return;}
    const first=draws.find(d=>d.y===66&&d.x===12)?.text;
    const down=draws.find(d=>d.text==='v');
    assert.ok(down,name+' is reachable by scrolling');
    await h.click(o.x+8+down.x+4,o.y+30+down.y+7);
    s=await h.until(t=>t.canvases[0]?.draws.some(d=>d.y===66&&d.x===12&&d.text!==first),'scroll to '+name);
  }
  throw Error('Missing Work file '+name);
}
async function copyTo(name) {
  await h.control(0,404);
  const s = await has(0,410);
  await h.input(0,40,(s.canvases[0].height-152)/2+48,name);
  // Let the verifier observe the progress frame before it dismisses it.
  await h.key('ENTER');
}

function wallpaper() {
  // Bottom-up BMP with two distinct rows and two bytes of padding per row.
  const bmp = Buffer.alloc(70);
  bmp.write('BM');
  for (const [offset,value] of [[2,70],[10,54],[14,40],[18,2],[22,2],[34,16]]) bmp.writeUInt32LE(value,offset);
  bmp.writeUInt16LE(1,26); bmp.writeUInt16LE(24,28);
  bmp[56]=bmp[59]=255;
  bmp[62]=bmp[65]=255;
  return bmp;
}
async function redWallpaper() {
  const {gui} = await h.inspect();
  const result = await h.page().waitForFunction(({x,y}) => {
    const c=document.createElement('canvas');
    const ctx=c.getContext('2d');
    ctx.drawImage(document.querySelector('#canvas'),x,y,1,1,0,0,1,1);
    const [r,g,b]=ctx.getImageData(0,0,1,1).data;
    return r>210 && g<25 && b<25;
  }, {x:gui.width-4,y:gui.height-37}, {timeout:20000});
  await result.dispose();
}
async function sessionRoundTrip(original) {
  const source = withHddFile(withHddFile(original,'WALL.BMP',wallpaper()),'DOSCFG.TXT',
    Buffer.from('KVTERM.COM 1 8 0\r\nKSH.EXE 1 8 1\n'));
  let vector = await h.bootHdd(source);
  await launch('settings','KGSET.EXE');
  await tapControl(550);
  await tapControl(555);
  await tapControl(559);await retained(0,'CPU High');
  await tapControl(560);await retained(0,'EMS+XMS 1 MiB');
  await tapControl(561);await retained(0,'80 x 20');
  await tapControl(562);await retained(0,'Saved for next launch');
  await tapControl(555);
  await tapControl(563);await has(0,555);
  const profiles = assertHddProtected(source,await h.disk('hdd')).files;
  assert.deepEqual(profiles.get('WORK/DOSCFG.TXT'),Buffer.from('KVTERM.COM 2 1 1\r\n'));
  h.pass('Touch DOS profile editing, per-program reset and preservation of other settings');
  await tapControl(554);
  await tapControl(522);
  await tapControl(529);
  await tapControl(539);
  for (const label of ['Files','Editor','Clock','Calendar','Images','Last session']) {
    await tapControl(535);
    await retained(0,'Start: '+label);
  }
  await tapControl(526);
  await h.until(s => !s.canvases[0]?.controls.includes(526),'Session preference applied');
  await redWallpaper(); // wait for the desktop to finish applying before the next tap
  await tapControl(536);
  await tapControl(527);
  await tapControl(519);
  await gone(0);
  const files = await launch('files','KGFILES.EXE');
  const {width,height} = files.gui;
  await h.chord('GRPH','LEFT');
  const tiled = await h.until(s => s.layers.primary[0].bounds.w === (width-24)/2,'Files tiled on D1');
  await tap(290,height-16);
  await h.until(s => s.layers.primary[0].hidden === 2,'D4 hides Files');
  await launch('clock','KGCLOCK.EXE',1);
  await h.exit(vector);
  const saved = await h.disk('hdd');
  const {files: work} = assertHddProtected(source,saved);
  assert.deepEqual(work.get('WORK/WALL.BMP'),wallpaper());
  assert.equal(work.get('WORK/KGUIPREF.DAT').readUInt32LE(24),3);
  assert.equal(work.get('WORK/KGUILAY.DAT').readUInt32LE(4),2);
  assert.equal(work.get('WORK/KGUIPREF.DAT').readUInt32LE(44),6);
  await h.closeContext();

  const started = Date.now();
  vector = await h.bootHdd(saved);
  const restored = await h.until(s => ['KGCLOCK.EXE','KGFILES.EXE'].every(program =>
    s.resources.usage.some((u,i) => u.program === program && s.bridge.tokens[i] && s.layers.primary[i]?.open)),
    'Both graphical applications relaunched');
  const f = restored.resources.usage.findIndex(u => u.program === 'KGFILES.EXE');
  const c = 1-f;
  await h.until(s => s.layers.primary[f].hidden === 2 && !s.layers.primary[c].hidden,'D4 restored with Clock');
  await redWallpaper();
  h.pass('Custom BMP pixels and wallpaper preference survive a cold boot');
  const restoreMs = Date.now()-started;
  const ready = await meter(restored.gui);
  await h.page().setViewportSize({width:844,height:390});
  await tap(230,height-16);
  const switched = await h.until(s => !s.layers.primary[f].hidden && s.layers.primary[c].hidden === 2,'D1 restores Files');
  assert.deepEqual(switched.layers.primary[f].bounds,tiled.layers.primary[0].bounds);
  await h.shot('restored-session.png');
  const switchedPerf = await meter(switched.gui);
  assert(switchedPerf.frames > ready.frames && switchedPerf.inputCount > ready.inputCount);
  console.log('Restored session', JSON.stringify({restoreMs,ready,switchedPerf}));
  await h.exit(vector);
  await h.unchangedFd();
  h.pass('Last session restores the active workspace, both applications and tiled geometry after a cold HDD boot');
  await h.closeContext();
  // Start another detached volume with the same preference but no wallpaper.
  // Two instances of one program must not share a placement or last path.
  let docs=withHddFile(original,'KGUIPREF.DAT',work.get('WORK/KGUIPREF.DAT'));
  docs=withHddFile(docs,'FIRST.TXT',Buffer.from('first page'));
  docs=withHddFile(docs,'SECOND.TXT',Buffer.from('second page'));
  vector=await h.bootHdd(docs);
  await launch('editor','KGEDIT.EXE');
  await h.open(0,'FIRST.TXT');
  await h.chord('GRPH','LEFT');
  const left=await h.until(s=>s.editors[0]?.hash===fnv('first page')&&s.layers.primary[0].bounds.w===(width-24)/2,'First document on D1');
  await tap(270,height-16);
  await h.until(s=>s.layers.primary[0].hidden===2,'D3 hides first document');
  await launch('editor','KGEDIT.EXE',1);
  await h.open(1,'SECOND.TXT');
  await h.chord('GRPH','RIGHT');
  const right=await h.until(s=>s.editors[1]?.hash===fnv('second page')&&s.layers.primary[1].bounds.x>width/3,'Second document on D3');
  await h.exit(vector);
  const snapshot=await h.disk('hdd');
  const workDocs=assertHddProtected(docs,snapshot).files;
  const session=workDocs.get('WORK/KGUILAY.DAT');
  assert.equal(session.toString('ascii',624,628),'KLS1');
  assert.equal(session.readUInt32LE(628),2);
  await h.closeContext();
  vector=await h.bootHdd(snapshot);
  const reopened=await h.until(s=>['first page','second page'].every(t=>s.editors.some(e=>e?.hash===fnv(t)&&!e.dirty)),'Both saved Editor documents restored');
  const a=reopened.editors.findIndex(e=>e?.hash===fnv('first page')), b=1-a;
  await h.until(s=>s.layers.primary[a].hidden===2&&!s.layers.primary[b].hidden,'D3 restores second document');
  assert.deepEqual(reopened.layers.primary[b].bounds,right.layers.primary[1].bounds);
  await tap(230,height-16);
  const first=await h.until(s=>!s.layers.primary[a].hidden&&s.layers.primary[b].hidden===2,'D1 restores first document');
  assert.deepEqual(first.layers.primary[a].bounds,left.layers.primary[0].bounds);
  await h.exit(vector);
  const roundtrip=assertHddProtected(snapshot,await h.disk('hdd'));
  for(const name of ['FIRST.TXT','SECOND.TXT'])assert.deepEqual(roundtrip.files.get('WORK/'+name),workDocs.get('WORK/'+name));
  h.pass('Independent Editor windows recover paths, contents and tiles without modifying documents');
  return {restoreMs,ready,switchedPerf};
}

try {
  const original=await readFile(new URL('../public/kgui32/'+h.manifest.standalone_hdd.image,import.meta.url));
  const old=Buffer.alloc(24);
  old.write('KFP1',0);old.writeUInt32LE(2,4);
  const large=Buffer.alloc(896*1024,0x5a),seed=Buffer.from('note');
  let fixture=withHddFile(original,'KGUIPREF.DAT',old);
  fixture=withHddFile(fixture,'LARGE.BIN',large);
  fixture=withHddFile(fixture,'NOTE.TXT',seed);

  let vector=await h.bootHdd(fixture);
  const browserBootMs=await h.page().evaluate(()=>Math.round(window.performance.now()));
  const first=await h.inspect(), startup=await meter(first.gui);
  assert.equal(startup.hz,307200);
  assert(startup.startup>0 && startup.paintMax>0 && startup.pixelsTotal>=first.gui.width*first.gui.height);
  const wall=await crop(first.gui.width-32,first.gui.height-40,12,3);
  const date=await crop(96,16,80,15);

  await hostByte(252,101);
  const volume=await crop(208,18,65,13);
  await toggleMute();
  await hostByte(252,1);
  await crop(208,18,65,13,volume);
  await toggleMute();
  await hostByte(252,101);
  h.pass('The native status follows the webnp2 mute toggle');

  await launch('settings','KGSET.EXE');
  await retained(0,'XMS on');
  await tapControl(510);
  const disabled=await retained(0,'XMS off');
  assert(!disabled.canvases[0].controls.includes(511), 'EMS becomes inert when XMS is off');
  await h.key('SPACE');
  await retained(0,'XMS on');
  await has(0,511);
  h.pass('Settings checkboxes accept taps and Space and remove the disabled EMS target');
  await tapControl(522);
  await tapControl(529);
  const radio = id => h.until(s => {
    const group = s.canvases[0]?.buttons.filter(b => [530,537,538,539].includes(b.id)) ?? [];
    return group.length === 4 && group.every(b => (b.color & ~4) === 0x2768d8 + Number(b.id === id));
  }, 'Exclusive wallpaper selection ' + id);
  await radio(530);
  await tapControl(537);
  await radio(537);
  await h.key('RIGHT');
  await radio(538);
  await h.key('LEFT');
  await radio(537);
  await tapControl(538);
  await radio(538);
  for(const [code,label] of [
    [531,'Keyboard: US'],
    [532,'Mouse: Slow'],[532,'Mouse: Fast'],[533,'Date: YYYY/MM/DD'],[533,'Date: DD/MM/YYYY'],
    [534,'Time: 12-hour'],[535,'Start: Files'],[535,'Start: Editor'],[535,'Start: Clock'],
  ]){
    await tapControl(code);
    await retained(0,label);
  }
  const options = await h.inspect();
  for (const id of [531,534]) {
    const control = options.canvases[0].buttons.find(b => b.id === id);
    assert.equal(control.color & ~4, 0x2768db, 'Switch on ' + id);
  }
  h.pass('Wallpaper radios follow arrows and taps, keyboard and time switches show the new state');
  await tapControl(526);
  await crop(first.gui.width-32,first.gui.height-40,12,3,wall);
  await crop(96,16,80,15,date);
  await h.page().setViewportSize({width:844,height:390});
  await tapControl(536);
  await retained(0,'Desktop preferences');
  await tapControl(527);
  await tapControl(519);await gone(0);
  await launch('editor','KGEDIT.EXE');
  await h.open(0,'NOTE.TXT');
  await h.key('HELP');
  const beforeText=await h.until(s=>s.canvases[0]?.draws.some(d=>d.text==='note'),'document rendered before input');
  const line=beforeText.canvases[0].draws.find(d=>d.text==='note'), origin=h.origin(beforeText,0);
  const textX=origin.x+8+line.x+32,textY=origin.y+30+line.y;
  const beforeInput=await meter(first.gui);
  await h.page().evaluate(() => window.Module.ccall('webnp2_key',null,['number','number'],[0x70,1]));
  await h.page().waitForTimeout(180);
  const editorInputMs=await h.page().evaluate(async ({textX,textY}) => {
    const source=document.querySelector('#canvas'), sample=document.createElement('canvas');
    sample.width=16;sample.height=16;
    const ctx=sample.getContext('2d',{willReadFrequently:true});
    const ink=()=>{
      ctx.drawImage(source,textX,textY,16,16,0,0,16,16);
      return ctx.getImageData(0,0,16,16).data;
    };
    const before=ink();
    const key=(scan,down)=>window.Module.ccall('webnp2_key',null,['number','number'],[scan,down]);
    const started=performance.now();
    key(0x02,1);
    const released=new Promise(resolve=>setTimeout(()=>{key(0x02,0);key(0x70,0);resolve();},35));
    try {
      while(performance.now()-started<20000){
        await new Promise(resolve=>requestAnimationFrame(resolve));
        if(ink().some((byte,i)=>byte!==before[i]))return Math.round(performance.now()-started);
      }
      throw Error('The Editor did not present the translated character');
    } finally {await released;}
  },{textX,textY});
  await h.until(s => s.editors[0]?.hash===fnv('note@')&&s.canvases[0]?.texts.includes('note@'),
                'US keyboard produces @ for Shift+2');
  await h.save(0,Buffer.from('note@'));
  await toastColor(true);
  const unread=await crop(282,5,38,21);
  const background=await crop(18,38,120,16);
  await tap(302,16);
  await crop(18,38,120,16,background);
  await tap(112,108);
  await crop(282,5,38,21,unread);
  await h.page().screenshot({path:join(output,'notification-center.png')});
  const row=await crop(19,105,8,9);
  await tap(275,107);
  await crop(19,105,8,9,row);
  await h.key('ESC');
  h.pass('Notification center marks a save as read and deletes it');
  // Direct relative input and mouseHome bypass the touch tracker's position.
  await hostByte(253,0);
  let gui=await h.guiUntil(a=>a.frames,'relative mouse ready');
  const previous=gui.app.mx,direction=previous+18<gui.width?1:-1;
  await h.page().evaluate(dx=>window.Module.ccall('webnp2_mouse_move',null,['number','number'],[dx,0]),9*direction);
  await h.guiUntil(a=>a.mx===previous+18*direction,'2x relative mouse movement');
  await h.page().evaluate(()=>window.np2debug.np2.mouseHome());
  h.pass('Legacy preferences load, new wallpaper applies, and landscape taps still work at 2x relative speed');

  const away=await crop(148,0,32,15);
  await h.key('F4');
  await h.until(s=>s.imes[0]?.scheme===1,'Editor IME active');
  const romaji=await crop(148,0,32,15,away);
  await h.type('k');
  await crop(148,0,32,15,romaji);
  await h.key('ESC');
  h.pass('Editor save notice and focused native IME mode and composition');

  await launch('editor','KGEDIT.EXE',1);
  await h.guiUntil(a=>a.active===3,'second editor active');
  gui=await h.guiUntil(a=>a.frames,'group button rendered');
  await h.click(330,gui.height-16);
  await h.guiUntil(a=>a.active===2,'first grouped editor');
  await h.click(330,gui.height-16);
  await h.guiUntil(a=>a.active===3,'second grouped editor');
  await h.chord('GRPH','TAB');
  await h.guiUntil(a=>a.active===2,'Alt+Tab selects individual window');
  await h.end(0);
  await h.end(1);
  h.pass('One taskbar button switches both Editor windows');

  const finalPerf=await meter(first.gui);
  assert(finalPerf.frames>startup.frames && finalPerf.inputCount>beforeInput.inputCount);
  assert(finalPerf.paintMax>=finalPerf.paintLast && finalPerf.inputMax>=finalPerf.inputLast && finalPerf.inputMax>0);

  await launch('files','KGFILES.EXE');
  await h.control(0,104);await h.control(0,106);
  await choose('LARGE.BIN');
  await copyTo('ABORT.BIN');
  await retained(0,'Copying file');
  await h.control(0,411);
  await retained(0,'Copy cancelled');
  await choose('NOTE.TXT');
  await copyTo('COPY.TXT');
  await retained(0,'Copied');
  await choose('NOTE.TXT');
  await copyTo('COPY.TXT');
  await toastColor(false);
  await h.exit(vector);
  const saved=await h.disk('hdd'), fat=assertHddProtected(fixture,saved);
  assert.deepEqual(fat.files.get('WORK/LARGE.BIN'),large);
  assert(!fat.entries.has('WORK/ABORT.BIN') && !fat.entries.has('WORK/ABORT.TMP'));
  assert.equal(fat.files.get('WORK/NOTE.TXT').toString(),'note@');
  assert.equal(fat.files.get('WORK/COPY.TXT').toString(),'note@');
  const pref=fat.files.get('WORK/KGUIPREF.DAT');
  assert.equal(pref.length,48);
  assert.deepEqual(Array.from({length:7},(_,i)=>pref.readUInt32LE(i?20+i*4:4)),[3,2,1,2,2,1,3]);
  h.pass('Copy progress cancels safely, successful copy publishes, and failure preserves the target');
  await h.closeContext();

  vector=await h.bootHdd(saved);
  await owned(0,'KGCLOCK.EXE');
  await h.until(s=>s.cpu.diagnostics[0].pm32?.samples?.[13]===1,'autostart Clock uses saved 12-hour format');
  await h.exit(vector);
  await h.unchangedFd();
  h.pass('The chosen application opens on the next HDD boot');
  await h.closeContext();
  const session = await sessionRoundTrip(original);
  await writeFile(join(output,'performance.json'),JSON.stringify({video,browserBootMs,editorInputMs,startup,finalPerf,session},null,2)+'\n');
  await h.closeContext();
  await verifyDesktopLink(h, tap);
  await verifyKguiSnapshot(h);
  await h.finish();
} catch (error) {
  await h.fail(error);
  throw error;
} finally {
  await h.close();
}
