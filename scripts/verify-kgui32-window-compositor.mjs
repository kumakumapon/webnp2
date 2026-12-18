import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { toolsHarness, sha, fnv } from './kgui32-tools-harness.mjs';
import { assertHddProtected, inspectHdd, withHddFile } from './kgui32-hdd-fat.mjs';

const [base = 'http://127.0.0.1:4173/webnp2/', output = 'test-results/window-compositor', video = 'pegc'] = process.argv.slice(2);
const h = await toolsHarness(base, output, video);
const stats = (s, id = 0) => s.cpu.diagnostics[id]?.pm32?.samples;
const windowId = (s, id) => s.layers?.windows.find(w => w.id === id);
const cacheLimit = 448 * 1024;
const rootPixels = [{x:8,y:30},{x:10,y:12},{x:30,y:80},{x:14,y:80}];

function rgba(rgb) {
  const rgb8 = [rgb >> 16, rgb >> 8 & 255, rgb & 255];
  const q = rgb8.map(v => video === 'pegc' ? Math.floor((v + 25) / 51) * 51 : v);
  const r = q[0] >> 3, g = q[1] >> 2, b = q[2] >> 3;
  return [r << 3 | r >> 2, g << 2 | g >> 4, b << 3 | b >> 2, 255];
}
function matches(actual, expected) {
  return actual.every((sample, i) => sample.length === 4 && sample.every((v, j) => Math.abs(v - expected[i][j]) <= 1));
}
function pixels(points) {
  return h.page().evaluate(points => {
    const source = document.querySelector('#canvas'), copy = document.createElement('canvas');
    copy.width = source.width;
    copy.height = source.height;
    const ctx = copy.getContext('2d');
    ctx.drawImage(source, 0, 0);
    return points.map(({x,y}) => Array.from(ctx.getImageData(x,y,1,1).data));
  }, points);
}
async function expectPixels(points, expected, compare = matches) {
  let actual;
  for (const end = Date.now() + 20_000; Date.now() < end;) {
    actual = await pixels(points);
    if (compare(actual, expected)) return;
    await h.page().waitForTimeout(80);
  }
  assert.fail(`Canvas pixel comparison failed (observed ${JSON.stringify(actual)}, reference ${JSON.stringify(expected)})`);
}
function patternPoints(bounds, primary) {
  return rootPixels.map(({x,y}) => ({x:bounds.x+(primary?8:4)+x,y:bounds.y+30+y}));
}
async function drag(x, y, dx, dy) {
  await h.point(x, y); await h.button(1); await h.point(x + dx, y + dy); await h.button(0);
}

try {
  const sdk = new URL('../test-results/practical32-sdk/', import.meta.url);
  const [pin, legacy, client, original] = await Promise.all([
    readFile(new URL('legacy-sdk-source.txt', sdk), 'utf8'),
    readFile(new URL('LEGACYC.EXE', sdk)),
    readFile(new URL('KGWTEST.EXE', sdk)),
    readFile(new URL('../public/kgui32/' + h.manifest.standalone_hdd.image, import.meta.url)),
  ]);
  const oldCommit = pin.trim();
  const shippedCalculator = inspectHdd(original).files.get('APPS/KGCALC.EXE');
  assert(shippedCalculator);
  assert.notEqual(sha(legacy), sha(shippedCalculator));
  assert.equal(oldCommit, 'a0df4c59a701b3cc0a71effce43ec32516b442a9');
  const fixture = withHddFile(withHddFile(original, 'KGWTEST.EXE', client), 'LEGACYC.EXE', legacy);
  const vector = await h.bootHdd(fixture);
  await h.launchEditor();
  await h.end(0);
  await h.run(0, 'A:\\WORK\\KGWTEST.EXE');
  let s = await h.until(s => stats(s)?.[0] === 0x32544757 && stats(s)[1] === 2 &&
    s.layers?.windows.length === 2 && s.layers.windows.every(w => w.frame?.revision), 'Two SDK windows and primary committed');
  assert.equal(s.layers.capacity, 2);
  const [, , caps, , first, second] = stats(s);
  assert.equal(caps & 768, 768);
  const parent = s.layers.primary[0];
  assert(parent.frame.bytes > 2048 && parent.frame.commands.length > 100);
  assert(parent.frame.commands.some(command => command.op === 7));
  assert(parent.frame.commands.some(command => command.op === 8));
  for (const op of [9, 11, 12]) assert(parent.frame.commands.some(command => command.op === op));
  assert.notEqual(first, second);
  assert(s.layers.windows.every(w => w.owner === 0 && w.generation === parent.generation && w.token === s.bridge.tokens[0]));
  const blue = [rgba(0x3355cc), rgba(0x3355cc), rgba(0x3355cc), rgba(0xf4f4f4)];
  const red = [rgba(0xe63333), rgba(0xe63333), rgba(0xe63333), rgba(0xf4f4f4)];
  await h.point(10, s.gui.height - 48);
  await expectPixels(patternPoints(windowId(s, second).bounds, false), blue);
  const top=windowId(s,second).bounds;
  const shapes=[[182,86],[182,102],[182,118],[232,86],[246,94]].map(([x,y])=>({x:top.x+4+x,y:top.y+30+y}));
  await expectPixels(shapes,[0xff0000,0x7f007f,0x0000ff,0xf4f4f4,0x3355cc].map(rgba));
  await h.shot('secondary-windows.png');

  const beforeMove = windowId(s, second), priorHits = s.layers.cache.hits;
  await drag(beforeMove.bounds.x + 40, beforeMove.bounds.y + 14, 16, 8);
  s = await h.until(s => windowId(s,second)?.bounds.x === beforeMove.bounds.x + 16 &&
    s.layers.cache.hits > priorHits,'Child moves using retained pixels');
  assert.deepEqual(s.layers.primary[0].bounds, parent.bounds);
  assert.equal(windowId(s,second).frame.revision,beforeMove.frame.revision);
  const child = windowId(s,second);
  await h.click(child.bounds.x+36,child.bounds.y+30+164);
  await h.until(s=>windowId(s,second)?.title==='Renamed window'&&stats(s)?.[8]===second,'Button hits only its own window');
  await h.key('b');
  s=await h.until(s=>(stats(s)?.[10]|0)===-22,'Invalid v2 frame is rejected');
  assert.deepEqual(s.layers.primary[0].frame,parent.frame);
  await h.click(s.gui.width-188,15);
  await h.until(s=>s.cpu.views[1]?.state===2,'Second DOS window');
  await h.key('CTRL+E');await h.until(s=>s.cpu.views[1]?.state===0,'End second DOS window');
  await h.run(1,'A:\\WORK\\KGWTEST.EXE '+second);
  await h.until(s=>stats(s,1)?.[1]===2&&(stats(s,1)[11]|0)===-116&&windowId(s,second)?.frame?.revision,
    'Another process cannot close a live window');
  await h.end(1);await h.focusTaskbar(0);
  const priorEvictions = s.layers.cache.evictions;
  await h.key('p');
  s=await h.until(s=>s.layers?.windows.length===4&&s.layers.windows.every(w=>w.frame?.revision)&&
    s.layers.cache.evictions>priorEvictions,'Cache pressure evicts canvas pixels');
  assert(s.layers.cache.bytes<=cacheLimit);
  assert(s.layers.capacity >= 4);
  assert.equal(windowId(s,second).owner,0);
  const beforeReveal=s.layers.cache.builds;
  await h.key('c');
  s=await h.until(s=>stats(s)?.[1]===3&&!s.layers?.windows.length&&s.layers?.cache.builds>beforeReveal,'Reveal rebuilds evicted canvas');
  assert.equal(stats(s)[13]|0,-116);
  assert.deepEqual(s.layers.primary[0].frame,parent.frame);
  const points=patternPoints(parent.bounds,true);
  await expectPixels(points,red);
  h.pass('Multiple secondary windows, over 100 v2 commands, clipped and outlined pixels, atomic malformed-frame rejection, eviction and replay');

  const a={x:26,y:s.gui.height-54},b={x:60,y:s.gui.height-54};
  await h.point(10,a.y);
  const background=await pixels([a]);
  const pointer=(await h.inspect()).layers.cache;
  await h.point(a.x,a.y);
  await h.until(s=>s.layers?.cache.cursor>pointer.cursor,'Independent cursor draws');
  await expectPixels([a],background,(actual,background)=>!matches(actual,background));
  await h.point(b.x,b.y);
  s=await h.until(s=>s.layers?.cache.cursor>=pointer.cursor+2,'Independent cursor restores');
  assert.equal(s.layers.cache.paint,pointer.paint);
  await expectPixels([a],background);

  await h.focusTaskbar(1);
  await h.run(1,'A:\\WORK\\LEGACYC.EXE');
  s=await h.until(s=>stats(s,1)?.[0]===0x3243474b&&stats(s,1)[2]>0,'Original SDK executable publishes a v1 frame');
  assert(s.canvases[1].controls.includes(52));
  await h.control(1,52);await h.until(s=>stats(s,1)?.[6]===4,'Legacy button input');
  await h.control(1,50);s=await h.until(s=>stats(s,1)?.[6]===42,'Legacy SDL drawing and calculation');
  assert.equal(s.layers.primary[0].frame.revision,parent.frame.revision);
  await h.end(1);await h.end(0);

  await h.launchEditor();
  await h.type('window data');
  await h.until(s=>s.editors[0]?.hash===fnv('window data'),'Document input');
  await h.key('CTRL+W');
  s=await h.until(s=>s.canvases[0]?.window&&s.canvases[0].controls.includes(701),'Save As owns a distinct window');
  const dialog=windowId(s,s.canvases[0].window),editor=s.layers.primary[0].bounds;
  assert.equal(dialog.kind,2);
  await drag(editor.x+18,editor.y+14,28,0);
  s=await h.until(s=>windowId(s,dialog.id)?.bounds.w,'Modal leaves the parent in place');
  assert.deepEqual(s.layers.primary[0].bounds,editor);
  await h.type('OWNED.TXT');
  await h.control(0,701);
  await h.until(s=>!s.canvases[0]?.window&&!s.editors[0]?.dirty,'Save closes only the dialog');
  const saved=assertHddProtected(fixture,await h.disk('hdd'));
  assert.equal(saved.files.get('WORK/OWNED.TXT').toString(),'window data');

  await h.key('F4');await h.type('nihongo');await h.key('SPACE');
  s=await h.until(s=>s.imes[0]?.selecting&&s.canvases[0]?.controls.includes(2200),'IME candidates have an independent popup');
  const popup=windowId(s,s.canvases[0].window);
  assert.equal(popup.kind,3);
  await h.click(editor.x+12,editor.y+64);
  await h.until(s=>!windowId(s,popup.id)&&s.imes[0]?.selecting===0&&s.imes[0]?.bytes>0,'Outside click dismisses candidates and keeps the reading');
  await h.key('ESC');
  await h.exit(vector);
  await h.unchangedFd();
  h.pass('Original v1 binary, modal save, focus ownership, popup dismissal, independent cursor and complete native cleanup');
  await h.closeContext();
  const wide = await h.bootHdd(fixture,true,32);
  const initial = await h.until(s=>s.layers?.primary.length===4,'Four mixed owners');
  const ids=[];
  for(let owner=0;owner<4;owner++){
    await h.click(initial.gui.width-360+owner*56+24,15);
    await h.guiUntil(a=>a.active===owner+2,'DOS owner '+owner);
    await h.key('CTRL+E');
    await h.guiUntil(a=>a.lastKey===5,'End DOS owner '+owner);
    await h.enterCommand('A:\\WORK\\KGWTEST.EXE');
    const ready = n => s=>s.layers?.windows.filter(w=>w.owner===owner && w.frame?.revision).length===n;
    await h.until(ready(2),'Two independent windows '+owner);
    await h.key('p');
    const current=await h.until(ready(4),'Four independent windows '+owner);
    for(const id of ids)assert(windowId(current,id)?.frame?.revision);
    ids.push(...current.layers.windows.filter(w=>w.owner===owner).map(w=>w.id));
    assert.equal(new Set(ids).size,ids.length);
    assert(current.layers.capacity>=ids.length);
  }
  await h.shot('sixteen-children.png');
  await h.key('c');
  const after=await h.until(s=>s.layers?.windows.length===12,'Close last four windows');
  for(const id of ids.slice(0,12))assert(windowId(after,id)?.frame?.revision);
  await h.exit(wide);
  assertHddProtected(fixture,await h.disk('hdd'));
  h.pass('Four owners grow the child table to sixteen, preserve earlier IDs and reclaim one group independently');
  await h.finish();
  await writeFile(join(output,'window-compositor.json'),JSON.stringify({video,legacySource:oldCommit,legacySha256:sha(legacy),cacheLimit},null,2)+'\n');
} catch (error) {
  await h.fail(error);
  throw error;
} finally {
  await h.close();
}
