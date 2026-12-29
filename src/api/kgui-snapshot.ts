import {
  coreDbgPaused, coreDbgSetPaused, coreStatLoad, coreStatSave, readDiskFile, statDiskFile,
  type EmscriptenFS,
} from '../core/module.ts';
import { WEBNP2_BUILD_ID } from '../version.ts';
import * as db from '../storage/db.ts';
import type { MountedImage } from './webnp2.ts';

export type SnapshotOperation = 'save' | 'restore' | 'delete';
const path = '/kgui-snapshot.sav';
const digestSize = 32;

async function digest(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const data = bytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length) : bytes.slice();
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

// Bind the CPU and RAM to the exact machine configuration and all media,
// including sectors outside the filesystems. No mounted image is ever written.
async function snapshotDigest(fs: EmscriptenFS, disks: MountedImage[], roms: string[], state: Uint8Array) {
  const configuration = await digest(fs.readFile('/np21kai.cfg'));
  const sources = [];
  for (const name of roms) sources.push([name, await digest(fs.readFile('/' + name))]);
  for (const { slot, sourceKey, name } of disks) {
    sources.push([slot, sourceKey, name, await digest(readDiskFile(fs, name))]);
  }
  const header = JSON.stringify(['KGS1', WEBNP2_BUILD_ID, configuration, sources, await digest(state)]);
  return digest(new TextEncoder().encode(header));
}

export async function runKguiSnapshot(
  fs: EmscriptenFS, mounted: () => MountedImage[], roms: string[], operation: SnapshotOperation, slot: number,
): Promise<number> {
  if (!['save', 'restore', 'delete'].includes(operation) || ![1, 2, 3].includes(slot)) throw new Error('保存先を選択してください');
  const disks = mounted();
  const primary = disks.find(d => d.slot === 'hdd');
  if (!primary) throw new Error('HDD 起動時に利用できます');
  const sourceKey = 'state:kgui-snapshot:' + encodeURIComponent(primary.sourceKey) + ':' + slot;
  if (operation === 'delete') { await db.del(sourceKey); return 0; }
  if (!globalThis.crypto?.subtle) throw new Error('HTTPS または localhost で利用してください');
  const stored = operation === 'restore' ? await db.get(sourceKey) : undefined;
  if (operation === 'restore' && !stored) throw new Error('この番号に保存はありません');
  const media = () => JSON.stringify(mounted().map(d => {
    const stat = statDiskFile(fs, d.name);
    if (!stat) throw new Error('ディスクを確認できません');
    return [d.slot, d.name, d.sourceKey, stat];
  }));
  const before = media();
  if (JSON.stringify(disks) !== JSON.stringify(mounted())) throw new Error('メディアが変更されました');
  // Pause across asynchronous hashing. Reject a media swap or debugger resume
  // before entering statload; no await is allowed after that final check.
  const paused = coreDbgPaused();
  let bytes: Uint8Array<ArrayBuffer>;
  let rc = 0;
  try {
    if (!paused) coreDbgSetPaused(true);
    if (stored) {
      bytes = new Uint8Array(stored.bytes);
      if (bytes.length <= digestSize) throw new Error('保存データが壊れています');
    } else {
      rc = coreStatSave(path);
      if (rc < 0) throw new Error('状態の保存に失敗しました');
      const raw = fs.readFile(path);
      if (!raw.length) throw new Error('状態の保存に失敗しました');
      bytes = new Uint8Array(digestSize + raw.length);
      bytes.set(raw, digestSize);
    }
    const state = bytes.subarray(digestSize);
    const tag = await snapshotDigest(fs, disks, roms, state);
    if (!coreDbgPaused() || media() !== before) throw new Error('処理中に環境が変更されました');
    if (stored) {
      if (!tag.every((byte, i) => bytes[i] === byte)) {
        throw new Error('ディスク内容、起動設定、バージョンまたは保存データが異なるため復元できません');
      }
      fs.writeFile(path, state);
      rc = coreStatLoad(path);
      if (rc < 0) throw new Error('状態の復元に失敗しました');
    } else bytes.set(tag);
  } finally {
    if (!paused) coreDbgSetPaused(false);
    if (fs.analyzePath(path).exists) fs.unlink(path);
  }
  if (!stored) await db.put({ sourceKey, name: 'kgui-' + slot + '.sav', bytes: bytes.buffer, savedAt: Date.now() });
  return rc;
}
