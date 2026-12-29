import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fnv, sha } from './kgui32-tools-harness.mjs';
import { inspectHdd, withHddFile } from './kgui32-hdd-fat.mjs';

// Exercise actual NP2 window/CPU restoration and a stale-volume refusal.
export async function verifyKguiSnapshot(h) {
  const base = await readFile(new URL('../public/kgui32/' + h.manifest.standalone_hdd.image, import.meta.url));
  const vector = await h.bootHdd(withHddFile(base, 'SNAP.TXT', Buffer.from('a')));
  const page = h.page();
  const dock = page.locator('#kg-tools');
  const snapshots = dock.locator('#kg-snapshots');
  async function snapshot(command, expected) {
    await dock.getByRole('button', {name:'Kuma', exact:true}).click();
    if (!await snapshots.evaluate(node => node.open)) await snapshots.locator('summary').click();
    await snapshots.locator('select').selectOption('2');
    page.once('dialog', dialog => dialog.accept());
    await snapshots.getByRole('button', {name:'状態を'+command}).click();
    await snapshots.getByRole('status').filter({hasText:expected}).waitFor({timeout:30000});
    await dock.getByRole('button', {name:'閉じる', exact:true}).click();
  }
  await h.launchEditor();
  await h.open(0,'SNAP.TXT');
  await h.key('HELP');
  await h.type('b');
  const draft = text => h.until(s=>s.editors[0]?.dirty && s.editors[0].hash===fnv(text),'Unsaved '+text);
  await draft('ab');
  const before = sha(await h.disk('hdd'));
  await snapshot('保存','2 番を保存しました');
  await h.type('c');
  await draft('abc');
  await snapshot('復元','2 番を復元しました');
  await draft('ab');
  assert.equal(sha(await h.disk('hdd')),before);
  await h.type('d');
  await draft('abd');
  await h.save(0,Buffer.from('abd'));
  await snapshot('復元','復元できません');
  await h.until(s=>s.editors[0]?.hash===fnv('abd')&&!s.editors[0].dirty,'Changed volume blocks stale snapshot');
  assert.equal(inspectHdd(await h.disk('hdd')).files.get('WORK/SNAP.TXT').toString(),'abd');
  await snapshot('削除','2 番を削除しました');
  await h.exit(vector);
  await h.closeContext();
  h.pass('Restore unsaved input from a KGUI32 snapshot, keep the HDD untouched and reject a changed volume');
}
