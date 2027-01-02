import assert from 'node:assert/strict';
import { summarizeEndurance } from './kgui32-endurance.mjs';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assertHddProtected } from './kgui32-hdd-fat.mjs';
import { inspectGUI } from './kgui32-inspect.mjs';
import { inspectTerminal } from './kgui32-terminal-inspect.mjs';
import { toolsHarness } from './kgui32-tools-harness.mjs';

const [base = 'http://127.0.0.1:4173/webnp2/', output = 'test-results/dynamic', video = 'pegc'] = process.argv.slice(2);
// An explicit duration selects the 16 MiB endurance scenario. CI runs
// all three scenarios with the same invariants and five pressure cycles.
const minutes = Number(process.argv[5] ?? 0);
assert.ok(Number.isInteger(minutes) && minutes >= 0 && minutes <= 240, 'Expected 0..240 endurance minutes');
const h = await toolsHarness(base, output, video, {touch:true,viewport:{width:390,height:844}});
async function tap(gui,x,y,radius=10) {
  const canvas = h.page().locator('#canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  await h.page().touchscreen.tap(box.x+x*box.width/gui.width,box.y+y*box.height/gui.height);
  const {app} = await h.guiUntil(a => Math.abs(a.mx-x)<=radius && Math.abs(a.my-y)<=10, 'Task control '+x+','+y);
  await h.guiUntil(a => a.heartbeat >= app.heartbeat + 3 && a.frames > app.frames, 'Compose after touch');
}
const apps = [
  ['calculator', 'KGCALC.EXE'], ['clock', 'KGCLOCK.EXE'], ['calendar', 'KGCAL.EXE'],
  ['settings', 'KGSET.EXE'], ['dictionary', 'KGWORDS.EXE'], ['files', 'KGFILES.EXE'],
  ['editor', 'KGEDIT.EXE'], ['images', 'KGIMAGE.EXE'],
];

// Follow the native process directory and the desktop's own CPL3 page table.
// The backing is discovered from CPU-published samples by the shared harness.
async function inspect() {
  const gui = await inspectGUI(h.page(), { pageTables: false });
  if (!gui?.ready || !gui.app?.frames) return null;
  if (!await h.page().evaluate(() => Number.isInteger(window.kguiTerminalXmsBacking))) {
    if (!(await inspectTerminal(h.page()))?.terminals) return null;
  }
  return h.page().evaluate(gui => {
    const n = window.np2debug.np2;
    const read = (address, bytes) => atob(n.readMemoryBase64(address, bytes).base64);
    const word = (s, at) => s.charCodeAt(at) | s.charCodeAt(at + 1) << 8;
    const dword = (s, at) => (word(s, at) | word(s, at + 2) << 16) >>> 0;
    const manager = read(0x10000, 0x90000);
    let directory;
    for (let at = manager.indexOf('K32MUX03'); at !== -1; at = manager.indexOf('K32MUX03', at + 1)) {
      const capacity = word(manager, at + 12);
      if (word(manager, at + 8) !== 3 || word(manager, at + 10) !== 24 || capacity < 2 || capacity > 256) continue;
      const legacy = dword(manager, at + 20);
      if (read(legacy, 8) !== 'K32MUX02' || word(read(legacy + 22, 2), 0)) return null;
      directory = { address: at + 0x10000, capacity, limit: word(manager, at + 14), entries: dword(manager, at + 16) };
      break;
    }
    const backing = window.kguiTerminalXmsBacking;
    if (!directory || !Number.isInteger(backing)) return null;
    const table = read(gui.cpu.pd + 8192, 4096);
    const heap = window.Module.HEAPU8;
    function desktop(address, bytes) {
      if (address < 0x800000 || address > 0xc00000 - bytes) return null;
      const data = new Uint8Array(bytes);
      for (let offset = 0; offset < bytes;) {
        const virtual = address + offset;
        const page = dword(table, ((virtual - 0x800000) >>> 12) * 4);
        const inside = virtual & 4095;
        const length = Math.min(bytes - offset, 4096 - inside);
        const start = backing + (page & 0xfffff000) + inside;
        if ((page & 5) !== 5 || start < 0 || start + length > heap.length) return null;
        data.set(heap.subarray(start, start + length), offset);
        offset += length;
      }
      return new DataView(data.buffer);
    }
    const firstWritable = Array.from({ length: 1024 }, (_, i) => i).find(i => (dword(table, i * 4) & 7) === 7);
    const state = desktop(0x800000 + firstWritable * 4096, 504);
    const get = (s, at) => s.getUint32(at, true);
    if (!state || get(state, 0) !== 0x3147554b || get(state, 256) !== 0x3157474b) return null;
    const windows = get(state, 260), stride = get(state, 264), count = get(state, 268);
    if (stride !== 36 || count !== directory.capacity + 2) return null;
    const windowRows = desktop(windows, count * stride);
    if (!windowRows) return null;
    const slots = [];
    for (let i = 0; i < directory.capacity; i++) {
      const entry = read(directory.entries + i * 8, 8);
      const view = read(dword(entry, 0), 44), usage = read(dword(entry, 4), 60);
      const pm = read(dword(entry, 0) + 2176, 1024);
      const client = desktop(get(state, 208) + i * 3144, 40);
      if (!client) return null;
      const at = (i + 2) * stride;
      slots.push({
        index: i, state: word(view, 0), physical: dword(view, 16),
        echoed: i === 11 && read(dword(entry, 0) + 44, 2000).split('TWELVE').length >= 3,
        generation: dword(usage, 0), cpuTicks: dword(usage, 4), runs: dword(usage, 8), kib: word(usage, 20),
        program: usage.slice(44, 60).split('\0')[0],
        handle: word(pm, 40), locked: word(pm, 42), cs: dword(pm, 380), error: dword(pm, 16),
        window: { open: get(windowRows, at + 16), hidden: get(windowRows, at + 20),
          id: get(windowRows, at + 24), owner: get(windowRows, at + 28), generation: get(windowRows, at + 32) },
        client: { generation: get(client, 16), token: get(client, 20), revision: get(client, 24) },
      });
    }
    if (get(state, 328) !== 0x314d474b) return null;
    const ram = { free: get(state, 332), largest: get(state, 336), dos: get(state, 340), estimate: get(state, 344) };
    if (get(state, 348) !== 0x3142474b) return null;
    const background = { full: get(state, 352), reused: get(state, 356), inactive: get(state, 360), suppressed: get(state, 364) };
    if (get(state, 368) !== 0x3143504b) return null;
    if (get(state, 488) !== 0x3152474b) return null;
    if (get(state, 472) !== 0x3155474b) return null;
    if (get(state, 396) !== 0x3145474b) return null;
    const pressureStats = {
      focusedReads:get(state,492), coveredBands:get(state,496), manualTrims:get(state,500),
      trimDelay:get(state,476), scratchPages:get(state,480), peakGapKiB:get(state,484),
      latency: { peak: get(state,420), queue: get(state,424), work: get(state,428),
        paint: get(state,432), source: get(state,436), launches: get(state,440), maxLaunch: get(state,444), searchMerges: get(state,448) },
      close: { sent:get(state,452), done:get(state,456), cancelled:get(state,460),
        feedbackTicks:get(state,464), releaseTicks:get(state,468) },
      queueChecks: get(state, 412), paintYields: get(state, 416),
      compactViews: get(state, 400), compactBackground: get(state, 404),
      framePages: get(state, 408), conventionalSavedKiB: get(state, 408)*3,
      cacheBytes: get(state, 304), hits: get(state, 308), builds: get(state, 312), evictions: get(state, 316),
      budget: get(state, 372), hiddenPages: get(state, 376), allocationMisses: get(state, 380),
      extentGapKiB: get(state, 384), samples: get(state, 388), automatic: get(state, 392),
      heapPages: gui.cpu.heapPages, allocations: gui.cpu.allocations, frees: gui.cpu.frees,
    };
    // Verify the real DOS allocations independently of the desktop counters.
    for (let at = manager.indexOf('KGCLNT01'); at >= 0; at = manager.indexOf('KGCLNT01',at+1)) {
      if (dword(manager,at+12)!==84 || dword(manager,at+16)!==gui.owner || !dword(manager,at+32)) continue;
      const base = dword(manager,at+88);
      const rows = dword(manager,at+20)*16 + base*4096 + 3072 - 0x10000;
      pressureStats.frames = [];
      for (let i = base; i < directory.capacity; i++) {
        const address = word(manager,rows+4*i+2)*4096;
        if (!address) continue;
        const seg = word(manager,rows+4*i)+192;
        const mcb = read((seg-1)*16,16);
        pressureStats.frames.push({slot:i, address, paragraphs:word(mcb,3), mapped:!!desktop(address,4096)});
      }
      break;
    }
    for (let at = manager.indexOf('KGPERF01'); at >= 0; at = manager.indexOf('KGPERF01', at + 1)) {
      if (dword(manager, at+16) !== gui.owner || dword(manager, at+20) !== gui.cookie ||
          dword(manager, at+12) !== 68 || dword(manager, at+28) !== 1) continue;
      pressureStats.timing = { hz: dword(manager, at+24), startup: dword(manager, at+32),
        frames: dword(manager, at+36), maxPaint: dword(manager, at+44),
        inputs: dword(manager, at+56), maxInput: dword(manager, at+64) };
      break;
    }
    return { gui, count, directory, windows, slots, ram, background, pressureStats, result: state.getInt32(272, true) };
  }, gui);
}

function verifyPressure({pressureStats:p, ram}) {
  assert.equal(p.timing?.hz, 307200);
  const {peak, queue, work, paint, source, launches, maxLaunch} = p.latency;
  assert(peak > 0 && source >= 1 && source <= 4);
  assert.equal((queue + work + paint) & 0xffffff, peak, 'Peak input phases use the same 24-bit clock');
  assert(launches >= 8 && maxLaunch > 0);
  assert(p.timing.frames > 0 && p.timing.inputs > 0 && p.samples > 0);
  assert(p.peakGapKiB >= p.extentGapKiB);
  assert.equal(p.extentGapKiB, ram.free-ram.largest);
  assert([0,192*1024,448*1024].includes(p.budget));
  assert(p.cacheBytes <= p.budget);
  if (ram.largest < 1024) assert.equal(p.budget, 0);
  if (ram.largest >= 2304) assert.equal(p.budget, 448*1024);
}

let last;
async function until(predicate, label, timeoutMs = 120_000) {
  console.log('CHECK', label);
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline;) {
    const state = await inspect();
    if (state) {
      last = state;
      if (predicate(state)) return state;
    }
    await h.page().waitForTimeout(120);
  }
  throw Error(label + ' timed out');
}

async function launch(query) {
  await h.key('CTRL+K');
  await h.type(query);
  await h.key('ENTER');
}

const registered = slot => [1, 2].includes(slot?.state) && slot.window.open && slot.window.owner === slot.index + 1 &&
  slot.window.generation === slot.generation && slot.client.generation === slot.generation &&
  slot.client.token && slot.client.revision > 1;

async function closeExtraDos() {
  await h.chord('GRPH', 'F4');
  await until(s => s.slots[5].state === 0, 'Close sixth');
  await h.click(200, 14);
  await h.click(80, 246);
  await h.guiUntil(a => a.active === 6, 'Focus fifth');
  await h.chord('GRPH', 'F4');
  await until(s => s.slots[4].state === 0, 'Close fifth');
}

async function verifyDos() {
  const original = await readFile(new URL('../public/kgui32/' + h.manifest.standalone_hdd.image, import.meta.url));
  const vector = await h.bootHdd(original, true, 16);
  for (let i = 0; i < 12; i++) {
    await h.click(200, 14);
    await h.key('D');
    await until(s => s.slots[i]?.state === 2 && s.gui.app.active === i + 2, 'DOS ' + (i + 1));
  }
  const twelve = await until(s => s.slots.length === 12 && s.slots.every(v => v.state === 2 && v.kib > 0), 'Twelve DOS sessions');
  assert.equal(new Set(twelve.slots.map(v => v.physical)).size, 12);
  assert.equal(new Set(twelve.slots.map(v => v.generation)).size, 12);
  await h.type('ECHO TWELVE\r');
  await until(s => s.slots[11].runs > twelve.slots[11].runs && s.slots[11].state === 2 && s.slots[11].echoed, 'Read back twelfth DOS output');
  await h.shot('twelve-dos.png');
  await h.chord('GRPH', 'F4');
  await until(s => s.slots[11].state === 0, 'Close twelfth');
  await h.click(200, 14);
  await h.click(260, 75);
  await h.click(80, 246);
  await h.guiUntil(a => a.active === 12, 'Focus eleventh on page two');
  await h.chord('GRPH', 'F4');
  await until(s => s.slots[10].state === 0, 'Close eleventh');
  await h.click(200, 14);
  await h.key('M');
  const reclaimed = await until(s => s.directory.capacity === 10, 'Release sixth DOS bank');
  assert.ok(reclaimed.slots.every((v, i) => v.generation === twelve.slots[i].generation && v.state === 2));
  await h.key('ESC');
  await h.click(200, 14);
  await h.click(260, 75);
  await h.click(80, 212);
  await h.guiUntil(a => a.active === 11, 'Return to tenth');
  const ten = await until(s => s.slots.length === 10 && s.slots.every(v => v.state === 2 && v.kib > 0), 'Ten DOS sessions');
  assert.equal(new Set(ten.slots.map(v => v.physical)).size, 10);
  assert.equal(new Set(ten.slots.map(v => v.generation)).size, 10);
  await h.type('ECHO TENTH\r');
  await until(s => s.slots[9].runs > ten.slots[9].runs && s.slots[9].state === 2, 'Run in tenth DOS slot');
  await h.shot('ten-dos.png');
  await h.chord('GRPH', 'F4');
  await until(s => s.slots[9].state === 0, 'Close tenth');
  await h.click(200, 14);
  await h.click(260, 75);
  await h.click(80, 178);
  await h.guiUntil(a => a.active === 10, 'Focus ninth on page two');
  await h.chord('GRPH', 'F4');
  await until(s => s.slots[8].state === 0, 'Close ninth');
  await h.click(200, 14);
  await h.key('M');
  const reduced = await until(s => s.directory.capacity === 8 && s.gui.cpu.heapPages < ten.gui.cpu.heapPages,
    'Release fifth DOS bank and desktop heap pages');
  assert.ok(reduced.slots.every((v, i) => v.generation === ten.slots[i].generation && v.state === 2));
  await h.key('ESC');
  await h.click(200, 14);
  await h.click(260, 75);
  await h.click(80, 144);
  await h.guiUntil(a => a.active === 9, 'Return to eighth');
  const eight = await until(s => s.slots.length === 8 && s.slots.every(v => v.state === 2 && v.kib > 0), 'Eight DOS sessions');
  assert.equal(new Set(eight.slots.map(v => v.physical)).size, 8);
  assert.equal(new Set(eight.slots.map(v => v.generation)).size, 8);
  await h.type('ECHO EIGHTH\r');
  await until(s => s.slots[7].runs > eight.slots[7].runs && s.slots[7].state === 2, 'Run in eighth DOS slot');
  await h.shot('eight-dos.png');
  await h.chord('GRPH', 'F4');
  await until(s => s.slots[7].state === 0, 'Close eighth');
  await h.click(200, 14);
  await h.click(260, 75);
  await h.click(80, 110);
  await h.guiUntil(a => a.active === 8, 'Focus seventh on page two');
  await h.chord('GRPH', 'F4');
  await until(s => s.slots[6].state === 0, 'Close seventh');
  await h.click(200, 14);
  await h.key('M');
  const six = await until(s => s.directory.capacity === 6, 'Release fourth DOS bank');
  assert.ok(six.slots.every((v, i) => v.generation === eight.slots[i].generation && v.state === 2));
  await h.key('ESC');
  await h.click(200, 14);
  await h.click(80, 280);
  await h.guiUntil(a => a.active === 7, 'Return to sixth');
  await h.type('ECHO SIXTH\r');
  await until(s => s.slots[5].runs > six.slots[5].runs && s.slots[5].state === 2, 'Run in sixth DOS slot');
  await closeExtraDos();
  await h.click(200, 14);
  await h.key('M');
  const four = await until(s => s.directory.capacity === 4, 'Release third DOS bank');
  assert.ok(four.slots.every((v, i) => v.generation === six.slots[i].generation && v.state === 2));
  await h.shot('free-xms.png');
  await h.key('ESC');
  await h.exit(vector);
  assertHddProtected(original, await h.disk('hdd'));
  await h.closeContext();
  h.pass('Twelve V86 sessions at 16 MiB with pairwise reclamation');
}

async function verify(memory) {
  const profile = h.manifest.standalone_hdd;
  const original = await readFile(new URL('../public/kgui32/' + profile.image, import.meta.url));
  const vector = await h.bootHdd(original,true,memory);
  const recovery = [];
  const empty = await until(s => s.directory.capacity === (memory===32?4:2), 'Automatic expansion at '+memory+' MiB');
  assert.equal(empty.directory.limit, h.manifest.runtime_profiles.slot_limit);
  assert.ok(empty.directory.limit > 40);

  for (const [i, [query, program]] of apps.entries()) {
    await launch(query);
    await until(s => registered(s.slots[i]) && s.slots[i].program === program, program);
    if (memory === 32 && i === 3) {
      const peers = await until(s => s.slots.every(registered), 'Four live PM32 peers');
      for (const id of [4, 5]) {
        await h.click(200, 14);
        await h.click(70, 311);
        await until(s => s.slots[id]?.state === 2 && s.gui.app.active === id + 2, 'Add DOS beside PM32');
      }
      await h.click(200, 14);
      await h.key('M');
      await h.key('ESC');
      const mixed = await until(s => peers.slots.every((old, j) =>
        registered(s.slots[j]) && s.slots[j].generation === old.generation && s.slots[j].runs > old.runs), 'PM32 progress beside V86');
      assert.ok(mixed.slots.slice(4).every(v => v.state === 2 && v.kib > 0));
      await closeExtraDos();
    }
  }
  const eight = await until(s => s.count === 10 && s.slots.every(registered), 'Eight live process and window entries');
  assert.notEqual(eight.windows, empty.windows);
  for (const values of [eight.slots.map(s => s.physical), eight.slots.map(s => s.window.id), eight.slots.map(s => s.client.token)]) {
    assert.equal(new Set(values).size, 8);
  }
  for (const s of eight.slots) {
    assert.equal(s.cs, 59);
    assert.equal(s.error, 0);
    assert(s.handle && s.locked && s.kib > 0);
    assert(s.physical >= 0x100000 && s.physical + s.kib * 1024 <= memory*0x100000);
  }
  await until(s => eight.slots.every((old, i) => s.slots[i].generation === old.generation && s.slots[i].runs > old.runs), 'All eight continue to run');
  assert.ok(eight.background.full > 0);
  // The 32 MiB run reuses the two conventional slots previously grown for DOS.
  const expanded = memory === 16 ? 6 : 2;
  assert.ok(eight.pressureStats.framePages >= expanded);
  const pages=eight.pressureStats.frames;
  assert.equal(pages.length,eight.pressureStats.framePages);
  assert.equal(new Set(pages.map(p=>p.address)).size,pages.length);
  for(const page of pages) {
    assert.equal(page.paragraphs,64,'DOS client allocation is 1024 bytes');
    assert(page.mapped,'Retained frame is in mapped desktop memory');
  }
  const observed = await until(s => s.pressureStats.compactBackground > eight.pressureStats.compactBackground,
    'Only retrieve GUI metadata for registered background owners');
  assert(observed.pressureStats.compactViews >= observed.pressureStats.compactBackground);
  h.pass('Compact GUI snapshots and XMS frames save '+eight.pressureStats.conventionalSavedKiB+' KiB of DOS memory');
  await until(s => s.background.reused > eight.background.reused && s.background.inactive > eight.background.inactive,
    'Reuse unchanged snapshots for background windows');
  // Capture launcher latency before task controls and teardown can set a new peak.
  const {latency, timing} = observed.pressureStats;
  await writeFile(join(output, `launcher-${memory}.json`), JSON.stringify({
    memoryMiB: memory, hz: timing.hz, ...latency, peakMs: latency.peak * 1000 / timing.hz
  }));
  await h.shot(`eight-gui-apps-${memory}.png`);
  h.pass('Eight distinct graphical applications progress concurrently at '+memory+' MiB with private XMS and generation-owned windows');

  await tap(eight.gui,200,14);
  await tap(eight.gui,260,75);
  const sampled = await until(s => s.ram.free < empty.ram.free && s.ram.dos < empty.ram.dos, 'Task manager memory sample');
  verifyPressure(sampled);
  assert(sampled.pressureStats.queueChecks > 0, 'Check queued input between paint bands');
  assert(sampled.pressureStats.paintYields <= sampled.pressureStats.queueChecks);
  assert.ok(sampled.ram.free <= memory * 1024 && sampled.ram.largest <= sampled.ram.free);
  assert.ok(sampled.ram.dos <= 640 && sampled.ram.estimate <= empty.directory.limit);
  if (memory === 32) assert.ok(sampled.ram.largest < sampled.ram.free, 'Separate XMS pools are not one contiguous block');
  await h.page().screenshot({path:join(output,'task-page-two-'+memory+'.png')});
  await tap(eight.gui,90,110);
  await h.guiUntil(app=>app.active===8,'Task page two focuses Editor');
  await h.page().setViewportSize({width:844,height:390});
  const step = Math.floor((eight.gui.width - 300) / 8);
  await tap(eight.gui,300 + 7 * step + Math.floor(step/2),eight.gui.height-16);
  await h.guiUntil(app => app.active === 9, 'Focus eighth window');
  await h.chord('GRPH', 'TAB');
  await h.guiUntil(app => app.active !== 9, 'Alt+Tab from eighth window');
  await tap(eight.gui,300 + 7 * step + Math.floor(step/2),eight.gui.height-16);
  await h.guiUntil(app => app.active === 9, 'Refocus eighth window');
  await h.chord('GRPH', 'F4');
  const closed = await until(s => s.slots[7].state === 0 && !s.slots[7].window.open && !s.slots[7].handle, 'Close and release eighth owner');
  const close = closed.pressureStats.close;
  assert.equal(close.sent, sampled.pressureStats.close.sent + 1);
  assert.equal(close.done, sampled.pressureStats.close.done + 1);
  assert.equal(close.cancelled, sampled.pressureStats.close.cancelled);
  assert(close.feedbackTicks > 0 && close.releaseTicks > 0);
  await writeFile(join(output, `close-${memory}.json`), JSON.stringify({
    memoryMiB:memory, hz:timing.hz, ...close,
    feedbackMs:close.feedbackTicks * 1000 / timing.hz, releaseMs:close.releaseTicks * 1000 / timing.hz
  }));
  await launch('images');
  const recycled = await until(s => registered(s.slots[7]) && s.slots[7].program === 'KGIMAGE.EXE' &&
    s.slots[7].generation !== eight.slots[7].generation, 'Register a replacement owner');
  assert.notEqual(recycled.slots[7].window.id, eight.slots[7].window.id);
  assert.notEqual(recycled.slots[7].client.token, eight.slots[7].client.token);

  if (memory === 32) {
    for (let i = 8; i < 13; i++) {
      await launch('calculator');
      await until(s => registered(s.slots[i]) && s.slots[i].program === 'KGCALC.EXE', 'Calculator '+(i+1));
    }
    const full = await until(s => s.count === 15 && s.slots.every(registered), 'Thirteen simultaneous owners');
    for (const key of [s=>s.generation,s=>s.physical,s=>s.window.id,s=>s.client.token]) {
      assert.equal(new Set(full.slots.map(key)).size,13);
    }
    await until(s=>full.slots.every((v,i)=>s.slots[i].generation===v.generation && s.slots[i].runs>v.runs),'All thirteen scheduled');
    assert.notEqual(full.directory.entries,eight.directory.entries);
    await h.chord('GRPH','TAB');
    await h.guiUntil(a=>a.active!==14,'Leave thirteenth window');
    await tap(full.gui,200,14);
    await tap(full.gui,260,75);
    await tap(full.gui,275,75);
    await h.page().screenshot({path:join(output,'thirteen-owners.png')});
    await tap(full.gui,90,110);
    await h.guiUntil(a=>a.active===14,'Focus thirteenth owner on page three');
    await h.chord('GRPH','F4');
    await until(s=>s.slots[12].state===0&&!s.slots[12].handle&&!s.slots[12].window.open,'Release thirteenth owner');
    await tap(full.gui,200,14);
    await tap(full.gui,212,311);
    const trimmed=await until(s=>s.directory.capacity===12&&s.count===14,'Reclaim closed thirteenth host and GUI pages');
    assert.ok(trimmed.slots.every((v,i)=>registered(v)&&v.generation===full.slots[i].generation));
    await h.key('ESC');
    await launch('clock');
    const next=await until(s=>registered(s.slots[12])&&s.slots[12].program==='KGCLOCK.EXE','Recycle thirteenth slot');
    for (const key of [s=>s.generation,s=>s.window.id,s=>s.client.token]) assert.notEqual(key(next.slots[12]),key(full.slots[12]));
    for (let i=0;i<12;i++)assert.equal(next.slots[i].generation,full.slots[i].generation);
    h.pass('Thirteen scheduled owners with distinct generations and windows, isolated replacement beyond twelve');
  }
  let pressure = recycled;
  if (memory === 16) {
    for (let i = 8; i < empty.directory.limit; i++) {
      await launch('files');
      // The desktop may report -8 before it has published the trimmed
      // directory or polled XMS again. Wait for the same workload as the
      // last successful launch before recording the low-memory sample.
      pressure = await until(s => (s.result === -8 && s.directory.capacity === i &&
        s.ram.free < sampled.ram.free && s.slots.every(registered)) ||
        (registered(s.slots[i]) && s.slots[i].program === 'KGFILES.EXE'),
        'Launch Files or roll back the refused entry');
      if (pressure.result === -8) break;
    }
    assert.equal(pressure.result, -8, 'XMS pressure refuses the next process before reaching the slot limit');
    assert(pressure.directory.capacity < empty.directory.limit);
    // The failed launch must roll back its speculative host and GUI entries.
    const count = pressure.directory.capacity;
    assert.ok(count > recycled.slots.length && pressure.slots.every(registered));
    const tail = count - 1;
    assert.equal(pressure.slots[tail].program, 'KGFILES.EXE');
    for (const [i, slot] of recycled.slots.entries()) {
      assert.equal(pressure.slots[i].generation, slot.generation);
      assert.equal(pressure.slots[i].window.id, slot.window.id);
      assert.equal(pressure.slots[i].client.token, slot.client.token);
    }
    let current = pressure;
    const samples = [];
    const log = join(output, 'endurance.jsonl');
    await writeFile(log, '');
    const start = performance.now(), deadline = start + minutes * 60_000;
    for (let cycle = 0; cycle < 5 || performance.now() < deadline; cycle++) {
      if (cycle >= 5) await h.page().waitForTimeout(Math.min(60_000, Math.max(0, deadline - performance.now())));
      await until(s => s.gui.app.active === tail + 2, 'Files still focused after launch or refusal');
      const closing = performance.now();
      await h.chord('GRPH', 'F4');
      await until(s => !s.slots[tail] || (!s.slots[tail].handle && !s.slots[tail].state && !s.slots[tail].window.open),
        'Close Files and release its XMS handle');
      const closeMs = Math.round(performance.now() - closing);
      const automatic = cycle % 4 === 0;
      if (automatic) {
        const idle = await until(s => s.directory.capacity === tail &&
          s.pressureStats.automatic > current.pressureStats.automatic,
          'Idle GUI owner returns conventional client pages without Free RAM', 240_000);
        verifyPressure(idle);
        assert([2,4,8].includes(idle.pressureStats.trimDelay), 'Short grace period at high occupancy');
        assert.equal(idle.pressureStats.framePages, current.pressureStats.framePages-1);
        assert(idle.slots.every(registered));
      }
      const releaseMs = Math.round(performance.now() - closing);
      await tap(current.gui, 200, 14);
      await h.key('M');
      // inspectGUI reads the CPU heap before the separate desktop observation.
      // Establish the trim boundary first, then read fresh CPU counters.
      await until(s => s.pressureStats.manualTrims > current.pressureStats.manualTrims,
        'Free RAM acknowledged');
      const trimmed = await until(s => s.directory.capacity === tail && s.ram.free > pressure.ram.free &&
        s.pressureStats.manualTrims > current.pressureStats.manualTrims && !s.pressureStats.cacheBytes,
        'Return conventional pages and XMS after pressure');
      assert.equal(trimmed.directory.entries, pressure.directory.entries);
      if (tail === sampled.slots.length) assert.equal(trimmed.ram.free, sampled.ram.free, 'Return to eight-app XMS usage');
      if (cycle) {
        assert.equal(trimmed.ram.free, recovery[0].ram.free, 'No XMS lost across equal workloads');
        assert.equal(trimmed.ram.largest, recovery[0].ram.largest, 'Largest free XMS block restored');
        assert.equal(trimmed.ram.dos, recovery[0].ram.dos, 'Largest free DOS block restored');
      }
      verifyPressure(trimmed);
      const stats = trimmed.pressureStats;
      assert(stats.focusedReads > current.pressureStats.focusedReads, 'Focused route used during close');
      assert(stats.coveredBands > 0, 'Skip compositing beneath an opaque window');
      assert(stats.allocations >= stats.frees);
      const liveBlocks = stats.allocations - stats.frees;
      const closes = trimmed.pressureStats.close;
      assert.equal(closes.sent, close.sent + cycle + 1);
      assert.equal(closes.done, closes.sent, 'One acknowledgement per close across recycled generations');
      assert.equal(closes.cancelled, close.cancelled);
      recovery.push({ ram: trimmed.ram, pressureStats: trimmed.pressureStats, generation: current.slots[tail].generation });
      await h.key('ESC');
      await launch('files');
      const next = await until(s => registered(s.slots[tail]) && s.slots[tail].generation !== current.slots[tail].generation,
        'Reopen Files after pressure, cycle ' + (cycle + 1));
      assert.equal(next.result, 0);
      assert.equal(next.pressureStats.framePages, current.pressureStats.framePages);
      assert.equal(next.directory.entries, pressure.directory.entries);
      assert.equal(next.slots[tail].program, 'KGFILES.EXE');
      assert.notEqual(next.slots[tail].client.token, current.slots[tail].client.token);
      const live = await until(s => trimmed.slots.every((peer, i) => registered(s.slots[i]) &&
        s.slots[i].generation === peer.generation && s.slots[i].runs > peer.runs), 'Surviving windows keep running');
      for (const [i, original] of pressure.slots.slice(0, tail).entries()) {
        assert.equal(live.slots[i].generation, original.generation);
        assert.equal(live.slots[i].client.token, original.client.token);
        assert.equal(live.slots[i].window.id, original.window.id);
      }
      assert.equal(live.gui.app.error, 0);
      // Compare only surviving owners. The tail has a fresh CPU counter.
      const {hz, maxPaint, maxInput, startup} = live.pressureStats.timing;
      const milliseconds = ticks => Math.round(ticks * 1e6 / hz) / 1000;
      const peers = live.slots.slice(0, tail).map((slot, i) => {
        const before = current.slots[i];
        assert.equal(slot.generation,before.generation);
        assert(slot.cpuTicks >= before.cpuTicks);
        const ticks = slot.cpuTicks - before.cpuTicks;
        const runs = slot.runs - before.runs;
        assert(runs > 0);
        return { program:slot.program, kib:slot.kib, runs,
          cpuMs:slot.cpuTicks===0xffffffff ? null : milliseconds(ticks),
          usPerRun:slot.cpuTicks===0xffffffff ? null : Math.round(ticks * 1e6 / (hz * runs)) };
      });
      const {queue, work, paint, source, maxLaunch, searchMerges} = live.pressureStats.latency;
      const sample = { cycle: cycle + 1, liveBlocks, closeMs, automatic, releaseMs, elapsedMs: Math.round(performance.now() - start),
        inputPeak: { source: ['none','pointer','enter','menu','key'][source],
          queueMs:milliseconds(queue), workMs:milliseconds(work), paintMs:milliseconds(paint) },
        maxLaunchMs:milliseconds(maxLaunch), searchMerges,
        peers, startupMs:milliseconds(startup), maxPaintMs:milliseconds(maxPaint), maxInputMs:milliseconds(maxInput),
        released: trimmed.ram, pressureStats: trimmed.pressureStats, generation: next.slots[tail].generation,
        heartbeat: live.gui.app.heartbeat, events: live.gui.app.events, background: live.background,
        runs: live.slots.map(slot => slot.runs) };
      samples.push({pages: stats.heapPages, blocks: liveBlocks, gap: stats.extentGapKiB, closeMs});
      await appendFile(log, JSON.stringify(sample) + '\n');
      current = live;
    }
    // The monitor may still be publishing a frame at the instant of a trim.
    // Compare low water marks rather than treating a transient allocation as a leak.
    const summary = summarizeEndurance(samples);
    await writeFile(join(output,'endurance-summary.json'), JSON.stringify(summary, null, 2)+'\n');
    assert.deepEqual(summary.growth, [], 'Persistent growth after repeated Free RAM');
    h.pass('XMS refusal rolls back, peers survive and repeated launch, trim and recovery preserve memory');
  }
  await h.exit(vector);
  const released = Buffer.from(await h.page().evaluate(address =>
    window.np2debug.np2.readMemoryBase64(address + 12, 8).base64, empty.directory.address), 'base64');
  assert.equal(released.readUInt16LE(0), 0);
  assert.equal(released.readUInt32LE(4), 0);
  await h.unchangedFd();
  assertHddProtected(original, await h.disk('hdd'));
  await writeFile(join(output, `dynamic-resources-${memory}.json`), JSON.stringify({ eight, recycled, pressure, recovery, initial: empty.ram, sampled: sampled.ram }, null, 2) + '\n');
  h.pass('Exit restores DOS conventional memory, XMS, driver vectors and protected HDD contents');
  await h.closeContext();
}
try {
  if (!minutes) await verifyDos();
  await verify(16);
  if (!minutes) await verify(32);
  await h.finish();
} catch (error) {
  await writeFile(join(output, 'dynamic-failure.json'), JSON.stringify(last, null, 2) + '\n');
  await h.fail(error);
  throw error;
} finally {
  await h.close();
}
