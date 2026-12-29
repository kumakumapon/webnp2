import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { inspectHdd, assertHddProtected } from './kgui32-hdd-fat.mjs';

// Use a private real THD, actual guest Files and the browser's regular UI.
export async function verifyDesktopLink(h, tap) {
  const source = new URL('../public/kgui32/' + h.manifest.standalone_hdd.image, import.meta.url);
  const original = await readFile(source);
  await h.bootHdd(original);
  const page = h.page();
  const dock = page.locator('#kg-tools');
  const transfer = dock.locator('#kg-link');
  const status = dock.locator('section > output');
  const data = Buffer.from(Array.from({length:4033}, (_,i) => i * 17 + 3));
  const name = 'BRIDGE.BIN';
  async function link(bytes, allow, expected) {
    const generation=(await h.inspect()).cpu.views[0].generation;
    if (bytes) await transfer.locator('input[type=file]').setInputFiles({name,mimeType:'application/octet-stream',buffer:bytes});
    await transfer.getByText(bytes?'Work へ送る':'Work から受取',{exact:true}).tap();
    // Retained canvas data can outlive a closed process. Only approve a fresh
    // Files window for this direction, after it has acquired focus.
    const prompt = bytes ? 'New file in Work' : 'Share from Work';
    await h.until(s=>s.cpu.views[0].generation>generation && s.cpu.views[0].state &&
      s.gui.app.active===2 && s.bridge.tokens[0] && s.bridge.generation[0]===s.cpu.views[0].generation &&
      s.canvases[0]?.texts.includes(prompt) && s.canvases[0].buttons.some(b=>b.id===690),
      'Guest approval '+expected);
    if (!bytes && allow) await h.key('ENTER');
    else await h.control(0,allow?690:691);
    await status.filter({hasText:expected}).waitFor({timeout:30000});
    await h.until(s=>!s.cpu.views[0].state && !s.bridge.tokens[0],'Transfer service released');
  }
  await dock.getByText('Kuma',{exact:true}).tap();
  await transfer.locator('summary').tap();
  await link(data,false,'中止');
  assert(!inspectHdd(await h.disk('hdd')).files.has('WORK/'+name));
  await link(data,true,'転送完了');
  await link(Buffer.from('collision'),true,'拒否');
  const [received]=await Promise.all([
    page.waitForEvent('download',{timeout:60000}),
    link(null,true,'転送完了'),
  ]);
  assert.equal(received.suggestedFilename(),name);
  assert.deepEqual(await readFile(await received.path()),data);
  const saved=assertHddProtected(original,await h.disk('hdd'));
  assert.deepEqual(saved.files.get('WORK/'+name),data);
  assert(!saved.entries.has('WORK/BRIDGE.TMP'));
  await dock.getByText('閉じる',{exact:true}).tap();
  h.pass('Files confirms each transfer, cancels, refuses overwrites and exports exact bytes');

  await h.key('CTRL+K');await h.type('calc');await h.key('CTRL+P');await h.key('ESC');
  await h.key('CTRL+K');await h.type('settings');await h.key('ENTER');
  await h.until(s=>s.canvases[0]?.controls.includes(522),'Settings');
  for(const id of [522,540,541,526])await h.control(0,id);
  await h.until(s=>!s.canvases[0]?.controls.includes(526),'Taskbar settings saved');
  await h.control(0,527);await h.control(0,519);
  await h.until(s=>!s.cpu.views[0].state,'Settings closed');
  const pref=inspectHdd(await h.disk('hdd')).files.get('WORK/KGUIPREF.DAT');
  assert.equal(pref.readUInt32LE(48),3);
  await dock.getByText('Kuma',{exact:true}).tap();
  await dock.getByText('環境管理',{exact:true}).tap();
  const list=page.locator('#kg-environment-list');
  await page.locator('#kg-environment-name').fill('Mobile copy');
  page.once('dialog',d=>d.accept());
  await page.locator('#kg-environment-clone').tap();
  await list.locator('option').first().waitFor({state:'attached'});
  const copyKey=await list.inputValue();
  assert.match(copyKey,/^kg-env:/);
  await page.locator('#kg-environment-name').fill('Backup');
  const paired = new URL('../public/kgui32/' + h.manifest.application_distribution.hdd.image, import.meta.url);
  await page.locator('#kg-environment-file').setInputFiles(fileURLToPath(paired));
  await page.locator('#kg-environment-restore').tap();
  await list.locator('option').nth(1).waitFor({state:'attached'});
  const backupKey=await list.inputValue();
  assert.match(backupKey,/^kg-env:/);
  assert.notEqual(copyKey,backupKey);
  async function bootSelected(key) {
    await list.selectOption(key);
    page.once('dialog',d=>d.accept());
    await Promise.all([page.waitForEvent('domcontentloaded',{timeout:60000}),page.locator('#kg-environment-start').tap()]);
    await h.until(s=>s.gui.ready&&s.gui.app?.frames&&s.bridge?.ready,'KGUI32 environment '+key);
    assert.equal(await page.evaluate(()=>window.np2debug.np2.getMountedImages().find(m=>m.slot==='hdd')?.sourceKey),key);
    assert(!page.url().includes('kgboot'));
  }
  await bootSelected(copyKey);
  assert.deepEqual(inspectHdd(await h.disk('hdd')).files.get('WORK/'+name),data);
  await h.shot('desktop-pins.png');
  await tap(160,35);
  await h.guiUntil(app=>app.active===1,'Upper large taskbar focuses System');
  await tap(24,65);
  await h.until(s=>s.resources.usage[0].program==='KGCALC.EXE'&&s.bridge.tokens[0],'Restored shortcut launches Calculator');
  await h.until(s=>s.canvases[0]?.buttons.length>=10,'Calculator keypad rendered');
  await page.screenshot({path:join(h.output,'desktop-shortcut.png')});
  await dock.getByText('Kuma',{exact:true}).tap();
  await dock.getByText('環境管理',{exact:true}).tap();
  await bootSelected(backupKey);
  assert.equal(await page.evaluate(()=>window.np2debug.np2.getMountedImages().find(m=>m.slot==='fd1')?.sourceKey),
    'kg-fd:'+backupKey+':./kgui32/'+h.manifest.application_distribution.image);
  assert(!inspectHdd(await h.disk('hdd')).files.has('WORK/'+name));
  await h.closeContext();
  h.pass('Independent HDD copy and backup restore, persisted shortcuts and large upper taskbar');
}
