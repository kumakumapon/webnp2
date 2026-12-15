import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {toolsHarness, fnv} from './kgui32-tools-harness.mjs';
import {sjis} from './practical32-fixtures.mjs';
import {withHddFile} from './kgui32-hdd-fat.mjs';

const [base, output, video] = process.argv.slice(2);
const h = await toolsHarness(base, output, video, {touch:true, viewport:{width:390,height:844}});
const first = 'alpha bravo\n' + Array.from({length:64}, (_, i) => 'Document line '+i+'\n').join('');
const second = '日本語、'.repeat(32) + '\n';
const secondHash = fnv(sjis(second));
const dirtyFirst = 'X' + first;
const toDisk = text => sjis(text.replaceAll('\n','\r\n'));
const editor = (s,id) => s.editors[id];
const menuBack = 24608, menuNext = 24610, firstCommand = 24576;
const isMenu = state => state.canvases[0]?.controls.includes(menuBack);
const popup = s => isMenu(s) && s.layers.windows.some(w =>
  w.kind===3 && w.owner===0 && w.id===s.canvases[0].window && w.frame?.revision) &&
  s.primaryCanvases[0].controls.includes(602) && !s.primaryCanvases[0].controls.includes(menuBack);

async function location(x, y) {
  const state = await h.inspect();
  const origin = h.canvasOrigin(state, 0);
  const element = h.page().locator('#canvas');
  await element.scrollIntoViewIfNeeded();
  const canvas = await element.boundingBox();
  return {
    x: canvas.x + (origin.x + x) * canvas.width / state.gui.width,
    y: canvas.y + (origin.y + y) * canvas.height / state.gui.height,
  };
}

async function hold(x, y) {
  const cdp = await h.page().context().newCDPSession(h.page());
  try {
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x,y}]});
    await h.page().waitForTimeout(580);
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
  } finally {
    await cdp.detach();
  }
}

async function tapButton(button) {
  const point = await location(button.x + button.w / 2, button.y + button.h / 2);
  await h.page().touchscreen.tap(point.x, point.y);
}

async function menuItem(label) {
  for (let page = 0; page < 24; page++) {
    const state = await h.until(isMenu, 'App menu');
    const menu = state.canvases[0];
    const item = menu.buttons.find(button => button.text.trim() === label);
    if (item) {
      await tapButton(item);
      return;
    }
    const first = menu.controls.find(id => id >= firstCommand && id < firstCommand + 24);
    const next = menu.buttons.find(button => button.id === menuNext);
    assert(first !== undefined && next, 'Another menu page must exist');
    await tapButton(next);
    await h.until(s => isMenu(s) && !s.canvases[0].controls.includes(first), 'Next commands');
  }
  assert.fail('Missing app command ' + label);
}

try {
  const hdd = await readFile(new URL('../public/kgui32/' + h.manifest.standalone_hdd.image, import.meta.url));
  const fixture = withHddFile(withHddFile(hdd, 'FIRST.TXT', toDisk(first)), 'SECOND.TXT', toDisk(second));
  const vector = await h.bootHdd(fixture);
  await h.launchEditor();
  await h.open(0,'FIRST.TXT');
  let s=await h.until(s=>editor(s,0)?.hash===fnv(first),'First Shift-JIS document');
  const root=s.layers.primary[0].bounds;
  assert.equal(h.canvasOrigin(s,0).y-root.y,30);
  assert.equal(s.canvases[0].height,root.h-64);
  await h.key('CTRL+F');
  s=await h.until(s=>s.layers?.windows.some(w=>w.kind===2&&w.title==='Find'&&w.frame?.revision),'Independent Find dialog');
  assert(s.primaryCanvases[0].controls.includes(602));
  await h.type('bravo');
  await h.key('ENTER');
  await h.until(s=>!s.layers.windows.length&&editor(s,0)?.cursor===11,'Search selected its match');
  await h.key('HOME');
  await h.type('X');
  await h.until(s=>editor(s,0)?.dirty&&editor(s,0).hash===fnv(dirtyFirst),'First document has an unsaved edit');

  const pt=await location(23,46);
  await h.page().mouse.move(pt.x,pt.y);
  await h.page().mouse.wheel(0,120);
  await h.until(s=>editor(s,0)?.top>0,'Real canvas wheel scrolls the guest');
  await h.page().mouse.wheel(0,-240);
  await h.until(s=>editor(s,0)?.top===0,'Reverse wheel returns to the first row');
  for(let click=0;click<2;click++){
    await h.page().mouse.down();
    await h.page().waitForTimeout(65);
    await h.page().mouse.up();
    await h.page().waitForTimeout(65);
  }
  await h.until(s=>editor(s,0)?.anchor===0&&editor(s,0).cursor===6,'Double click selects the word Xalpha');
  await h.page().mouse.down({button:'right'});
  await h.page().waitForTimeout(75);
  await h.page().mouse.up({button:'right'});
  await h.until(popup,'Right click opens an independent Editor popup');
  await h.key('ESC');
  await h.until(s=>!isMenu(s),'Context menu dismissed');
  await hold(pt.x,pt.y);
  s=await h.until(popup,'Portrait stationary long press preserves the document under a popup');
  const sheet=s.canvases[0].window;
  await tapButton(s.canvases[0].buttons.find(b=>b.id===24614));
  s=await h.until(s=>popup(s)&&s.canvases[0].controls.includes(firstCommand+4)&&
    !s.canvases[0].controls.includes(firstCommand),'Tap Edit to filter commands');
  assert.equal(s.canvases[0].window,sheet);
  await h.key('LEFT');
  s=await h.until(s=>popup(s)&&s.canvases[0].controls.includes(firstCommand)&&
    !s.canvases[0].controls.includes(menuNext),'Left switches to the four File commands');
  assert.equal(editor(s,0).hash,fnv(dirtyFirst));
  await h.page().screenshot({path:join(output,'portrait-long-press.png')});
  const outside=await location(-12,-10);
  await h.page().touchscreen.tap(outside.x,outside.y);
  s=await h.until(s=>!isMenu(s)&&!s.layers.windows.some(w=>w.id===sheet),'Tap outside dismisses popup');
  assert.equal(editor(s,0).hash,fnv(dirtyFirst));
  assert.equal(editor(s,0).cursor,6,'Outside tap does not reach the document');
  await h.page().setViewportSize({width:844,height:390});
  const landscape=await location(23,46);
  await hold(landscape.x,landscape.y);
  s=await h.until(popup,'Landscape long press opens the same commands');
  assert.notEqual(s.canvases[0].window,sheet);
  await h.page().screenshot({path:join(output,'landscape-long-press.png')});
  await menuItem('Open in new window');
  await h.until(s=>editor(s,0)?.mode===1&&s.layers.windows.some(w=>w.owner===0&&w.kind===2&&
    w.title==='Open in new window'&&w.frame?.revision)&&s.primaryCanvases[0].controls.includes(602),'Pick a second document in a child dialog');
  await h.type('SECOND.TXT');
  await h.key('TAB');
  await h.key('ENTER');
  await h.until(s=>editor(s,1)?.hash===secondHash&&editor(s,0)?.dirty,'Second independent document window');
  s=await h.until(s=>s.canvases[1]?.draws.some(d=>d.x===8&&d.y===56),'Japanese paragraph wraps into a second visual line');
  const decoder=new TextDecoder('shift_jis',{fatal:true});
  const lines=s.canvases[1].draws.filter(d=>d.x===8&&d.y>=40&&d.y<40+4*16&&((d.y-40)%16===0));
  assert(lines.length>=2);
  for(const line of lines){
    const text=decoder.decode(Buffer.from(line.text,'latin1'));
    assert(text.length&&!text.startsWith('、'),'A complete Japanese character starts each visual line');
  }
  assert.notEqual(s.cpu.views[0].cr3, s.cpu.views[1].cr3, 'Each document owns a separate address space');
  assert.equal(editor(s,0).hash,fnv(dirtyFirst));
  await h.chord('GRPH','TAB');
  await h.until(s=>s.gui.app.active===2,'First document focused');
  await h.key('CTRL+Z');
  await h.until(s=>editor(s,0)?.hash===fnv(first)&&!editor(s,0).dirty&&editor(s,1)?.hash===secondHash,'Undo touches only the first document');
  await h.page().screenshot({path:join(output,'document-windows.png')});
  await h.exit(vector);
  await h.unchangedFd();
  h.pass('Independent document undo, Japanese wrapping, wheel, double click, right click and long press in both orientations');
  await h.closeContext();
  const filesBoot=await h.bootHdd(fixture);
  await h.key('CTRL+K');await h.type('files');await h.key('ENTER');
  await h.until(s=>s.canvases[0]?.controls.includes(104),'Files ready');
  await h.key('CTRL+W');
  s=await h.until(s=>s.canvases[0]?.draws.some(d=>d.text.includes('SECOND.TXT')),'Two Work documents');
  const row=s.canvases[0].draws.find(d=>d.text.includes('SECOND.TXT'));
  const spot=await location(45,row.y+8);
  await hold(spot.x,spot.y);
  const actions=s=>isMenu(s)&&s.canvases[0].texts.includes('SECOND.TXT')&&
    s.layers.windows.some(w=>w.owner===0&&w.kind===3&&w.frame?.revision);
  s=await h.until(actions,'Long press targets second file without a prior tap');
  await h.guiUntil(a=>a.heartbeat>=s.gui.app.heartbeat+4,'File menu composed');
  await h.page().screenshot({path:join(output,'file-actions.png')});
  await menuItem('Properties');
  await h.until(s=>s.canvases[0]?.texts.includes('Properties')&&s.canvases[0].texts.includes('SECOND.TXT'),'Second file metadata');
  await h.key('ESC');
  await h.key('CTRL+Y');await h.until(actions,'Keyboard opens row actions');
  await menuItem('Rename');
  await h.until(s=>s.canvases[0]?.controls.includes(410)&&s.canvases[0].texts.some(t=>t.includes('SECOND.TXT')),'Manager confirms the targeted file');
  await h.key('ESC');
  await h.until(s=>s.canvases[0]?.controls.includes(406),'Rename cancelled');
  await h.key('CTRL+Y');await h.until(actions,'Manager retains the selected file');
  await menuItem('Copy');
  await h.until(s=>s.canvases[0]?.controls.includes(410)&&s.canvases[0].texts.includes('Copy to Work path'),'Copy prompts for a destination');
  await h.key('ESC');
  await h.key('CTRL+Y');await h.until(actions,'Copy cancelled');
  await menuItem('Delete');
  await h.until(s=>s.canvases[0]?.controls.includes(410),'Trash requires confirmation');
  await h.key('ESC');
  await h.key('CTRL+Y');await h.until(actions,'Deletion cancelled');
  await menuItem('Open');
  await h.until(s=>editor(s,1)?.hash===secondHash,'Open selected document after cancellation');
  await h.exit(filesBoot);
  h.pass('Files row actions respect selection and confirmation');
  await h.finish();
} catch (error) {
  await h.fail(error);
  throw error;
} finally {
  await h.close();
}
