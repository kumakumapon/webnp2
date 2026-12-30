import {endGraphicalTask} from './kgui32-task-controls.mjs';
// Run the shell, media operations and shared picker in the packaged PC-98 guest.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { toolsHarness } from './kgui32-tools-harness.mjs';
import { assertHddProtected, inspectHdd, withHddFile } from './kgui32-hdd-fat.mjs';
import { sampleGuiSurface } from './kgui32-live-surface.mjs';

const [base = 'http://127.0.0.1:4173/webnp2/', output = 'test-results/kgui32-shell-files', video = 'pegc'] =
  process.argv.slice(2);
const h = await toolsHarness(base, output, video, { touch: true, viewport: { width: 390, height: 844 } });
const button = id => h.control(0, id);
const waitText = value => h.until(s => s.canvases[0]?.texts.some(text => text.includes(value)), value);
const owned = (name, id = 0) => h.until(s => s.cpu.views[id]?.state &&
  s.resources.usage[id]?.program === name && s.bridge.tokens[id], name);

async function tap(x, y) {
  const { gui } = await h.inspect();
  const canvas = h.page().locator('#canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  assert.ok(box);
  await h.page().touchscreen.tap(box.x + x * box.width / gui.width, box.y + y * box.height / gui.height);
}
async function windowRect(id, expectedWindow) {
  const s = await h.guiUntil(app => app.frames, "Desktop window geometry");
  const handle = await h.page().waitForFunction(sampleGuiSurface, {
    address: s.address, cookie: s.cookie, capacity: 2, id, expectedWindow,
  }, { timeout: 15_000 });
  try { return (await handle.jsonValue()).window; }
  finally { await handle.dispose(); }
}
async function tapControl(id) {
  const state = await h.until(s => s.canvases[0]?.controls.includes(id), 'Touchable control ' + id);
  const control = state.canvases[0].buttons.find(b => b.id === id);
  const origin = h.canvasOrigin(state, 0);
  await tap(origin.x + control.x + control.w / 2, origin.y + control.y + control.h / 2);
}
const crumb = (id, label) => h.until(s => s.canvases[0]?.buttons.some(b => b.id === id && b.text === label), label + ' breadcrumb');
async function find(name) {
  await h.key('CTRL+K');
  await h.type(name);
  await h.key('ENTER');
}
async function choose(name) {
  const list = await h.until(s => s.canvases[0]?.controls.includes(412), 'File list');
  const o = await windowRect(0);
  const findRow = s => s.canvases[0]?.draws.find(draw =>
    draw.y >= 66 && draw.y < s.canvases[0].height - 93 && draw.text.startsWith(name + ' '));
  let row = findRow(list);
  if (!row) {
    const { width, draws } = list.canvases[0];
    const down = draws.find(draw => draw.text === 'v');
    assert.ok(down, `A scroll button is available for ${name}`);
    let first = draws.find(draw => draw.y === 66).text;
    for (let i = 0; !row && i < 8; i++) {
      await tap(o.x + 8 + width - 18, o.y + 30 + down.y + 8);
      const frame = await h.until(s => s.canvases[0]?.draws.some(draw =>
        draw.y === 66 && draw.text !== first), `List scrolled for ${name}`);
      row = findRow(frame);
      first = frame.canvases[0].draws.find(draw => draw.y === 66).text;
    }
  }
  assert.ok(row, name + ' row is reachable by scrolling');
  await h.click(o.x + 24, o.y + 30 + row.y + 8);
}
async function operation(id, value, result) {
  await button(id);
  const s = await h.until(s => s.canvases[0]?.controls.includes(410), 'File operation confirmation');
  if (value) await h.input(0, 32, Math.floor((s.canvases[0].height - 152) / 2) + 42, value, 12);
  await button(410);
  await waitText(result);
}

async function renderedCrop(x, y, width, height, previous = null) {
  const handle = await h.page().waitForFunction(({ x, y, width, height, previous }) => {
    const crop = document.createElement('canvas');
    crop.width = width;
    crop.height = height;
    crop.getContext('2d').drawImage(document.querySelector('#canvas'), x, y, width, height, 0, 0, width, height);
    const frame = crop.toDataURL();
    return frame !== previous && frame;
  }, { x, y, width, height, previous }, { polling: 120, timeout: 20_000 });
  try { return await handle.jsonValue(); }
  finally { await handle.dispose(); }
}

async function disabledContrast(origin, button) {
  const colors = await h.page().evaluate(({ x, y, w }) => {
    const source = document.querySelector('#canvas');
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = 16;
    const context = canvas.getContext('2d');
    context.drawImage(source, x, y, w, 16, 0, 0, w, 16);
    const pixels = context.getImageData(0, 0, w, 16).data;
    const counts = new Map();
    for (let i = 0; i < pixels.length; i += 4) {
      const color = pixels[i] << 16 | pixels[i+1] << 8 | pixels[i+2];
      counts.set(color, (counts.get(color) ?? 0) + 1);
    }
    return [...counts].sort((a,b) => b[1] - a[1]).slice(0,2);
  }, {x:origin.x + button.x + 5, y:origin.y + button.y + Math.floor((button.h-16)/2), w:button.w - 10});
  assert(colors.length === 2 && colors[1][1] >= 32, 'The disabled label has visible glyphs');
  const luminance = color => [16,8,0].map(shift => ((color >>> shift) & 255) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    .reduce((sum, value, i) => sum + value * [0.2126,0.7152,0.0722][i],0);
  const [low, high] = colors.map(([color]) => luminance(color)).sort((a,b) => a-b);
  return (high + 0.05) / (low + 0.05);
}

const menuCaption = previous => renderedCrop(16, 39, 128, 16, previous);

// A changed caption alone can be the previous focus repaint. Wait for the
// complementary left/right placement glyphs before comparing the title.
async function placementMenu(expected = null) {
  const handle = await h.page().waitForFunction(expected => {
    const c=document.createElement('canvas');
    c.width=200;c.height=144;
    const ctx=c.getContext('2d');
    ctx.drawImage(document.querySelector('#canvas'),0,0);
    const row=ctx.getImageData(0,135,200,1).data;
    const blue=x=>row[x*4+2]>row[x*4]+60;
    if(!blue(29)||blue(41)||blue(179)||!blue(191))return false;
    const title=ctx.getImageData(16,39,112,16);
    c.width=112;c.height=16;
    ctx.putImageData(title,0,0);
    const frame=c.toDataURL();
    return (!expected||expected===frame)&&frame;
  },expected,{timeout:20000});
  try{return await handle.jsonValue();}finally{await handle.dispose();}
}

async function shell() {
  const desktop = await menuCaption();
  await tap(45, 16);
  await menuCaption(desktop);
  // Fourth row of the touchable Kuma menu opens the built-in search.
  const menu = await menuCaption();
  await tap(100, 212);
  await menuCaption(menu);
  await h.type('KGCALC');
  await h.key('ENTER');
  await owned('KGCALC.EXE');
  await find('clock');
  await owned('KGCLOCK.EXE', 1);
  await h.guiUntil(app => app.active === 3, 'Clock focused');
  await h.chord('GRPH', 'TAB');
  await h.guiUntil(app => app.active === 2, 'Alt+Tab release focused Calculator');
  await h.page().setViewportSize({ width: 844, height: 390 });
  const beforeSwitch = await menuCaption();
  await tap(45, 16);
  const switchMenu = await menuCaption(beforeSwitch);
  await tap(100, 246);
  await menuCaption(switchMenu);
  // The cursor and pressed menu row may change before the switcher is
  // presented. Require its wide header and two distinct rendered samples.
  await h.page().waitForFunction(() => {
    const c=document.createElement('canvas');
    c.width=600;
    const ctx=c.getContext('2d');
    ctx.drawImage(document.querySelector('#canvas'),0,35,600,1,0,0,600,1);
    const header=ctx.getImageData(0,0,600,1).data;
    if(header[42]<150 || header[40]>=header[42] ||
       ![0,1,2].every(i=>header[40+i]===header[2160+i]))return false;
    function thumbnail(x) {
      ctx.drawImage(document.querySelector('#canvas'),x,100,160,82,0,0,160,82);
      return new Uint32Array(ctx.getImageData(0,0,160,82).data.buffer);
    }
    const first=thumbnail(29),second=thumbnail(219);
    return new Set(first).size>4 && new Set(second).size>4 && first.some((v,i)=>v!==second[i]);
  }, null, {timeout:20000});
  await h.page().screenshot({path:join(output,'window-switcher.png')});
  await tap(298, 144);
  await h.guiUntil(app => app.active === 3, 'Landscape touch selected Clock');
  const clock=await windowRect(1);
  const {gui: screen}=await h.inspect();
  await tap(clock.x+clock.w-39,clock.y+15);
  await h.until(s=>s.layers.primary[1].hidden===1,'Clock minimized in tray');
  await tap(120,screen.height-16);
  await h.until(s=>!s.layers.primary[1].hidden&&s.gui.app.active===3,'Clock restored from tray');
  await h.chord('GRPH', 'TAB');
  await h.guiUntil(app => app.active === 2, 'Calculator refocused');
  const position = await windowRect(0);
  await touchDrag(screen,{x:position.x+150,y:position.y+14});
  const layoutHeader=await placementMenu();
  await tap(220,86); // Maximize from the desktop placement menu.
  await h.until(s=>s.layers.primary[0].bounds.w===screen.width-16,'Title long press maximizes via placement menu');
  const dock=h.page().locator('#kg-tools');
  await dock.getByRole('button',{name:'Kuma',exact:true}).tap();
  await dock.getByRole('button',{name:'窓の配置',exact:true}).tap();
  await placementMenu(layoutHeader);
  await tap(92,86);
  await windowRect(0,position);
  h.pass('Task tray, live window thumbnails, long press and touch placement restore');
  await h.point(position.x + 160, position.y + 14);
  await h.button(1);
  await h.point(position.x + 204, position.y + 38);
  await h.button(0);
  const moved = await windowRect(0);
  assert.equal(moved.x, position.x + 44);
  const { gui } = await h.inspect();
  assert.equal(moved.y, Math.min(position.y + 24, gui.height - 40 - position.h));
  h.pass('Kuma menu and switcher taps in portrait and landscape, executable-name search, PC-98 GRPH+Tab and moving a window');
  return moved;
}

async function files() {
  await find('files');
  await owned('KGFILES.EXE');
  await h.until(s => s.canvases[0]?.controls.includes(106), 'Files root shows Drives');
  await h.chord('SHIFT', 'TAB');
  await h.key('ENTER');
  await waitText('Drive root / read only');
  h.pass('Shift+Tab from Filter reaches Drives and Enter opens the drive root');
  await choose('APPS');
  await button(408);
  await crumb(431, 'APPS');
  await button(430);
  await h.until(s => s.canvases[0]?.controls.includes(430) && !s.canvases[0].controls.includes(431), 'Tap returns to the drive root');
  await button(416);
  await button(440);
  await crumb(430, 'A:\\WORK');
  await operation(403, 'BOX', 'Folder created');
  await choose('SOURCE.BIN');
  await operation(404, 'BOX\\COPY.BIN', 'Copied');
  await operation(403, 'PARENT', 'Folder created');
  await choose('BOX');
  await operation(406, 'RENAMED', 'Renamed');
  await choose('RENAMED');
  await operation(404, 'COPYBOX', 'Folder operation complete');
  await choose('COPYBOX');
  await operation(405, 'PARENT\\MOVED', 'Folder operation complete');
  await choose('RENAMED');
  await operation(407, '', 'In Trash');
  await button(402);
  await choose('RENAMED');
  await operation(407, '', 'Restored');
  await button(402);
  await button(400);
  await button(103);
  await h.until(s => s.cpu.views[0].state === 0, 'Files closed');
  h.pass('Read-only drive view and Work directory rename, copy, cross-parent move, trash and restore');
}

async function imagePicker() {
  await find('images');
  await owned('KGIMAGE.EXE');
  await h.key('CTRL+O');
  await h.until(s => s.canvases[0]?.controls.includes(701), 'Bitmap picker');
  await h.key('CTRL+W');
  await waitText('Open / A: root');
  await h.type('SAMPLE');
  await h.key('TAB');
  await h.key('ENTER');
  await h.until(s => !s.canvases[0]?.controls.includes(701) && s.canvases[0]?.controls.includes(19), 'Bitmap opened');
  await h.key('CTRL+SHIFT+S');
  let s = await h.until(s => s.canvases[0]?.controls.includes(701), 'Shared BMP Save As');
  assert(s.layers.windows.some(w=>w.kind===2&&w.owner===0&&w.title==='Save As'));
  assert(s.primaryCanvases[0].controls.includes(19));
  await h.input(0, 32, s.canvases[0].height - 65, 'PICKED.BMP', 12);
  await button(701);
  await waitText('Saved to Work');
  await button(105); // Invert the first image only.
  await waitText('Modified');
  await h.key('CTRL+SHIFT+O');
  await h.until(s=>s.layers.windows.some(w=>w.kind===2&&w.owner===0&&w.title==='Open in new window'&&w.frame?.revision),'New BMP child picker');
  await h.type('PICKED');await h.key('TAB');await h.key('ENTER');
  await owned('KGIMAGE.EXE',1);
  s=await h.until(s=>s.canvases[1]?.controls.includes(19)&&s.canvases[0]?.texts.some(t=>t.includes('Modified')),'Second image leaves original dirty');
  assert.notEqual(s.cpu.views[0].cr3,s.cpu.views[1].cr3);
  await h.key('Q');await h.until(s=>s.cpu.views[1].state===0,'Close second image only');
  await h.focus(0);await h.key('Q');
  await h.until(s=>s.layers.windows.some(w=>w.kind===2&&w.owner===0&&w.title==='Unsaved image'&&w.frame?.revision),'Independent close confirmation');
  await h.key('ESC');await waitText('Modified');
  await button(117); // Undo
  await h.until(s=>!s.canvases[0]?.texts.some(t=>t.includes('Modified')),'First image undo');
  await h.key('Q');
  await h.until(s => s.cpu.views[0].state === 0, 'Images closed');
  h.pass('Images uses the shared open/save picker and publishes a new BMP in Work');
}

async function preferences() {
  await find('settings');
  await owned('KGSET.EXE');
  await button(522);
  await button(524);
  await button(525);
  await button(525);
  await button(523);
  const { gui } = await h.inspect();
  const x = gui.width - 32, y = gui.height - 36;
  const classic = await renderedCrop(x, y, 12, 3);
  await button(526);
  await renderedCrop(x, y, 12, 3, classic);
  await h.until(s => s.canvases[0]?.buttons.some(control =>
    control.id === 523 && Array.from(control.text).some(ch => ch.charCodeAt(0) > 127)), 'Japanese applied live');
  const bounds = await windowRect(0);
  const titleX = bounds.x + Math.floor(bounds.w / 2);
  const contrast = await renderedCrop(titleX, bounds.y + 12, 8, 4);
  await button(524);
  const pending = await h.until(s => s.canvases[0]?.controls.includes(526), 'Dark theme ready to apply');
  const apply = pending.canvases[0].buttons.find(button => button.id === 526);
  const origin = h.canvasOrigin(pending, 0);
  await button(526);
  await h.until(s => !s.canvases[0]?.controls.includes(526), 'Apply becomes disabled');
  await h.point(bounds.x+10, bounds.y+10);
  await renderedCrop(titleX, bounds.y + 12, 8, 4, contrast);
  const contrastRatio = await disabledContrast(origin, apply);
  assert(contrastRatio >= 4.5, 'Disabled text contrast is ' + contrastRatio.toFixed(2));
  await h.page().screenshot({path:join(output,'dark-theme.png')});
  h.pass('Dark title and disabled text with contrast ' + contrastRatio.toFixed(2) + ' to one');
  await button(527);
  await button(519);
  await h.until(s => s.cpu.views[0].state === 0, 'Settings closed');
}

async function touchDrag(gui, start, end) {
  const canvas=h.page().locator('#canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box=await canvas.boundingBox();
  function map({x,y}) {
    return {x:box.x+x*box.width/gui.width, y:box.y+y*box.height/gui.height};
  }
  const cdp=await h.page().context().newCDPSession(h.page());
  try {
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[map(start)]});
    await h.page().waitForTimeout(610);
    if(end)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[map(end)]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  } finally {await cdp.detach();}
}

async function dropFile(name, operation) {
  const s = await h.until(s => s.canvases[0]?.controls.includes(468) &&
    [name, 'BOX'].every(label => s.canvases[0].draws.some(d => d.text === label)), 'Icon for '+name);
  const origin=h.canvasOrigin(s,0);
  function position(label) {
    const d=s.canvases[0].draws.find(d=>d.text===label);
    assert(d,label);
    return {x:origin.x+d.x+12,
            y:origin.y+d.y+8};
  }
  await touchDrag(s.gui, position(name), position('BOX'));
  await waitText('Copy or move?');
  await waitText('BOX\\'+name);
  if(operation==='cancel'){
    await tapControl(411);
    await h.until(s => s.canvases[0]?.controls.includes(468), 'Drop cancelled and icons restored');
    return;
  }
  await tapControl(operation==='move'?405:404);
  await waitText(operation==='move'?'Moved':'Copied');
}

async function desktopTools(disk) {
  const keep = Buffer.from('existing capture');
  const fixture = withHddFile(disk, 'SHOT001.BMP', keep);
  const vector = await h.bootHdd(fixture);
  await find('files');
  const initial = await owned('KGFILES.EXE');
  const {width, height} = initial.gui;
  const original = initial.layers.primary[0].bounds;
  async function choose(i) {
    for (const [x,y] of [[36,16], [210,46], [82+150*(i%2),88+50*Math.floor(i/2)]]) {
      const caption = await menuCaption();
      await tap(x,y);
      // The touch queue moves the guest pointer over several frames before clicking.
      await h.guiUntil(a => Math.abs(a.mx-x) <= 3 && Math.abs(a.my-y) <= 3, 'Desktop target ' + i);
      await menuCaption(caption);
      await h.page().waitForTimeout(240); // Allow the press and release pulse to finish.
    }
  }
  await choose(4);
  const w = (width-24)/2, hgt = (height-88)/2;
  const at = (x,y) => h.until(s => {
    const b = s.layers?.primary[0]?.bounds;
    return b?.x === x && b.y === y && b.w === w && b.h === hgt;
  }, 'Quarter at '+x+','+y);
  await at(8,40);
  await h.until(s => s.canvases[0]?.width === Math.max(344,w-16) &&
    s.canvases[0].height === Math.max(168,hgt-64), 'Quarter reflow');
  if (width === 640) {
    await tap(8+161,40+hgt-18);
    await h.guiUntil(a => Math.abs(a.mx-169) <= 3 && Math.abs(a.my-(hgt+22)) <= 3, 'Scroll target');
    await h.page().waitForTimeout(240);
  }
  await tap(8+w-60,40+30+38);
  await h.until(s => s.canvases[0]?.buttons.some(b => b.id === 468 && b.text === 'Details'), 'Compact button hit');
  await h.page().screenshot({path:join(output,'quarter-files.png')});
  await touchDrag(initial.gui, {x:116,y:54}, {x:14,y:height/2});
  await h.until(s => s.layers.primary[0].bounds.h === height-80 && s.layers.primary[0].bounds.w === w, 'Drag to left edge');
  await h.page().setViewportSize({width:844,height:390});
  await touchDrag(initial.gui, {x:116,y:54}, {x:width-14,y:height-52});
  await at(width-8-w,height-40-hgt);
  await choose(9);
  await choose(0);
  await h.until(s => {
    const b = s.layers?.primary[0]?.bounds;
    return b && ['x','y','w','h'].every(k => b[k] === original[k]);
  }, 'Previous placement restored');
  await choose(8);
  await h.until(s => s.canvases[0]?.controls.includes(468), 'Files after capture');
  await h.end(0);
  await find('images');
  await owned('KGIMAGE.EXE');
  await h.key('CTRL+W');
  await waitText('Work /');
  await h.input(0,32,16,'SHOT003.BMP',12);
  await button(111);
  await waitText('Preview /');
  await h.shot('capture-preview.png');
  await button(19);
  await h.until(s => s.canvases[0]?.controls.includes(701), 'Preview Save As');
  await button(701);
  await waitText('Saved to Work');
  await button(111);
  await waitText('100%');
  await h.exit(vector);
  const saved = assertHddProtected(fixture, await h.disk('hdd'));
  assert.deepEqual(saved.files.get('WORK/SHOT001.BMP'),keep);
  for (const [name,x,y] of [['SHOT002',w,hgt],['SHOT003',width,height]]) {
    const data = saved.files.get('WORK/'+name+'.BMP');
    assert.ok(data,name);
    assert.equal(data.toString('ascii',0,2),'BM');
    const bytes = video === 'pegc' ? 1 : 2;
    const offset = bytes === 1 ? 1078 : 66;
    assert.equal(data.readUInt32LE(2),data.length);
    assert.equal(data.readUInt32LE(10),offset);
    assert.equal(data.readUInt32LE(18),x);
    assert.equal(data.readUInt32LE(22),y);
    assert.equal(data.readUInt16LE(28),bytes*8);
    assert.equal(data.readUInt32LE(30),bytes === 1 ? 0 : 3);
    assert.equal(data.length,offset+((x*bytes+3)&~3)*y);
    assert.ok(new Set(data.subarray(offset)).size > 5);
    assert.ok(!saved.files.has('WORK/'+name+'.TMP'));
  }
  const small = saved.files.get('WORK/SMALL.BMP');
  assert.ok(small);
  assert.equal(small.readUInt32LE(18),320);
  assert.equal(small.readUInt32LE(22),height*320/width);
  assert.equal(small.readUInt16LE(28),24);
  assert.ok(!saved.files.has('WORK/SMALL.TMP'));
  const source = saved.files.get('WORK/SHOT003.BMP');
  const rows = small.readUInt32LE(22);
  const offset = source.readUInt32LE(10);
  // Both images store rows bottom-up. Compare in RGB565, the editor's working format.
  const rgb = (data,i) => (data[i+2]>>3)<<11 | (data[i+1]>>2)<<5 | data[i]>>3;
  for (let y=0; y<rows; y++) {
    const base = (height-1-Math.floor(y*height/rows))*width;
    for (let x=0; x<320; x++) {
      const i = base+Math.floor(x*width/320);
      const color = video === 'pegc' ? rgb(source,54+4*source[offset+i]) : source.readUInt16LE(offset+2*i);
      assert.equal(rgb(small,54+3*((rows-1-y)*320+x)),color);
    }
  }
  h.pass('Quarter placement, restore and non-overwriting window and desktop BMP captures');
}

async function managers(disk) {
  const body=Buffer.from('Drag this file');
  const fixture=withHddFile(withHddFile(disk,'KEEP.TXT',body),'MOVE.TXT',body);
  const vector=await h.bootHdd(fixture);
  await find('files');await owned('KGFILES.EXE');
  await tapControl(104);
  await waitText('KEEP.TXT');
  await tapControl(106);
  await tapControl(403);
  await waitText('New folder');
  await h.type('BOX');
  await tapControl(410);
  await waitText('Folder created');
  await tapControl(468);
  await dropFile('KEEP.TXT','cancel');
  await dropFile('KEEP.TXT','copy');
  await h.page().setViewportSize({width:844,height:390});
  await dropFile('MOVE.TXT','move');
  await h.key('CTRL+B');
  await waitText('KEEP.TXT ');
  h.pass('Touch copy and move in the icon grid, return to details');
  await find('editor');await owned('KGEDIT.EXE',1);
  await h.type('draft');
  const draft = await h.until(s => s.editors[1]?.dirty && s.editors[1].bytes === 5 &&
    s.layers?.primary[1]?.open, 'All draft characters entered');
  const {height} = draft.gui;
  const sameDraft = s => s.editors[1]?.dirty && s.editors[1].hash === draft.editors[1].hash &&
    s.layers?.primary.slice(0,2).every((w,i) => w.open && w.generation === draft.layers.primary[i].generation);
  const before = await menuCaption();
  await tap(36,16);
  const kuma = await menuCaption(before);
  await tap(210,46);
  await menuCaption(kuma);
  await tap(203,46); // Move the editor and follow it to the second workspace.
  await h.until(s => sameDraft(s) && s.gui.app.active === 3 &&
    s.layers.primary[0].hidden === 2 && !s.layers.primary[1].hidden, 'Editor moved to workspace 2');
  await h.page().setViewportSize({width:390,height:844});
  await tap(230,height-16);
  await h.until(s => sameDraft(s) && s.gui.app.active === 2 &&
    !s.layers.primary[0].hidden && s.layers.primary[1].hidden === 2, 'Files alone on workspace 1');
  await h.page().screenshot({path:join(output,'workspace-files.png')});
  await tap(250,height-16);
  await h.until(s => sameDraft(s) && s.gui.app.active === 3 &&
    s.layers.primary[0].hidden === 2 && !s.layers.primary[1].hidden, 'Dirty editor restored');
  await h.page().setViewportSize({width:844,height:390});
  h.pass('Touch workspace switching preserves tasks, focus and unsaved text');
  let historyChecked = false;
  async function endEditor(){
    const {gui}=await h.inspect();
    await h.click(201,gui.height-16);
    const system=await h.guiUntil(a=>a.active===1,'System focused');
    await h.click(system.app.x1+80,system.app.y1+42);
    await h.guiUntil(a=>a.heartbeat>=system.app.heartbeat+6,'Manager rows presented');
    await h.point(gui.width-20,50);
    const usage = (await h.inspect()).resources.usage.slice(0,2).map(u => u.memoryKiB);
    assert.ok(usage.every(kib => kib > 0));
    const scale = Math.max(1024, ...usage);
    // Read actual guest pixels, independent of the CSS scaling in landscape.
    const graph = await h.page().waitForFunction(expected => {
      const crop = document.createElement('canvas');
      crop.width = 120;
      crop.height = 1;
      const ctx = crop.getContext('2d');
      return expected.every((length,i) => {
        ctx.drawImage(document.querySelector('#canvas'),456,110+i*34,120,1,0,0,120,1);
        const pixels = ctx.getImageData(0,0,120,1).data;
        let width = 0;
        while (width < 120 && pixels[4*width] < 100) width++;
        return Math.abs(width-length) <= 1;
      });
    }, usage.map(kib => Math.ceil(120*kib/scale)), {timeout:20000});
    await graph.dispose();
    await h.page().screenshot({path:join(output,'task-manager.png')});
    if (!historyChecked) {
      await h.click(480,46); // Stop test must leave both interactive tasks running.
      await h.until(s => sameDraft(s) && s.bridge.tokens[0] && s.bridge.tokens[1], 'Diagnostic stop isolated');
      await h.click(206,46);
      const series = await h.page().waitForFunction(() => {
        const crop = document.createElement('canvas');
        crop.width = 120;
        crop.height = 1;
        const ctx = crop.getContext('2d');
        // The two most recent memory samples have a one-pixel gap.
        ctx.drawImage(document.querySelector('#canvas'),456,117,120,1,0,0,120,1);
        const data = ctx.getImageData(0,0,120,1).data;
        return data[110*4] < 100 && data[113*4] > 140 && data[116*4] < 100;
      }, null, {timeout:20000});
      await series.dispose();
      await h.page().screenshot({path:join(output,'task-history.png')});
      await h.click(206,46);
      historyChecked = true;
      h.pass('Live meters and time series with two running applications');
    }
    await h.click(274,144);
    await h.click(98,109);
    await h.until(s=>s.editors[1]?.mode===2,'End offers to save the modified document');
  }
  await endEditor();
  await h.key('ESC');
  await h.until(s=>s.editors[1]?.mode===0&&s.editors[1].dirty,'Cancellation preserves edits');
  await endEditor();
  await h.control(1,801);
  await h.until(s=>s.cpu.views[1].state===0&&s.bridge.tokens[0],'Only Editor ended');
  await h.exit(vector);
  const saved=assertHddProtected(fixture,await h.disk('hdd'));
  for(const path of ['KEEP.TXT','BOX/KEEP.TXT','BOX/MOVE.TXT'])assert.deepEqual(saved.files.get('WORK/'+path),body);
  assert(!saved.files.has('WORK/MOVE.TXT'));
  h.pass('Task manager negotiates unsaved changes and targets the selected slot');
}

async function pairedDrives() {
  const vector = await h.boot(h.hdd);
  await find('files');
  await owned('KGFILES.EXE');
  await button(106);
  await waitText('Drive root / read only');
  await tapControl(416);
  await tapControl(442);
  await crumb(430, 'B:\\');
  await h.page().setViewportSize({ width: 844, height: 390 });
  await tapControl(416);
  await tapControl(440);
  await crumb(430, 'B:\\WORK');
  await tapControl(400);
  await tapControl(103);
  await h.until(s => s.cpu.views[0].state === 0, 'Files closed on paired media');
  await h.unchangedFd();
  await h.exit(vector);
  h.pass('Portrait and landscape taps select B: directly from the drive panel and return to B:\\WORK');
}

try {
  const disk = await readFile(new URL('../public/kgui32/' + h.manifest.standalone_hdd.image, import.meta.url));
  const content = Buffer.from(Array.from({ length: 131073 }, (_, i) => (i * 17 + 3) & 255));
  const fixture = withHddFile(disk, 'SOURCE.BIN', content);
  let vector = await h.bootHdd(fixture);
  const moved = await shell();
  await h.exit(vector);
  let saved = await h.disk('hdd');
  assert.ok(inspectHdd(saved).files.has('WORK/KGUILAY.DAT'));
  await h.closeContext();

  vector = await h.bootHdd(saved);
  await find('calc');
  await owned('KGCALC.EXE');
  assert.deepEqual(await windowRect(0, moved), moved);
  await endGraphicalTask(h.click,moved);
  await h.until(s => s.cpu.views[0].state === 0, 'Calculator ended');
  await files();
  await imagePicker();
  await preferences();
  await h.exit(vector);
  saved = await h.disk('hdd');
  const fat = assertHddProtected(fixture, saved);
  assert.deepEqual(fat.files.get('WORK/SOURCE.BIN'), content);
  assert.deepEqual(fat.files.get('WORK/RENAMED/COPY.BIN'), content);
  assert.deepEqual(fat.files.get('WORK/PARENT/MOVED/COPY.BIN'), content);
  assert.equal(fat.entries.get('WORK/COPYBOX').attr & 6, 6);
  assert.equal(fat.files.get('WORK/PICKED.BMP').subarray(0, 2).toString(), 'BM');
  const pref = fat.files.get('WORK/KGUIPREF.DAT');
  assert.deepEqual([pref.readUInt32LE(8), pref.readUInt32LE(12), pref.readUInt32LE(16)], [1, 2, 2]);
  assert.ok(![...fat.entries.keys()].some(name => name.endsWith('.TMP')));
  await h.closeContext();

  vector = await h.bootHdd(saved);
  await find('editor');
  await h.until(s => s.editors[0]?.frames && s.imes[0]?.scheme === 2, 'Persisted JIS kana default');
  await h.end(0);
  await h.exit(vector);
  h.pass('Cold HDD boot restores Calculator layout and the saved Japanese input preference');
  await h.closeContext();
  await pairedDrives();
  await h.closeContext();
  await managers(disk);
  await h.closeContext();
  await desktopTools(disk);
  await h.finish();
} catch (error) {
  await h.fail(error);
  throw error;
} finally {
  await h.close();
}
