import { expect, it, vi } from 'vitest';
import { runKguiSnapshot, type SnapshotOperation } from '../src/api/kgui-snapshot.ts';
import type { EmscriptenFS } from '../src/core/module.ts';
import type { StoredImage } from '../src/storage/db.ts';

const state = vi.hoisted(() => ({
  load: vi.fn(() => 128), paused: 0, saved: undefined as StoredImage | undefined,
}));
vi.mock('../src/core/module.ts', () => ({
  coreDbgPaused: () => state.paused,
  coreDbgSetPaused: (enabled: boolean) => { state.paused = Number(enabled); },
  coreStatSave: () => 0,
  coreStatLoad: state.load,
  readDiskFile: (fs: EmscriptenFS, name: string) => fs.readFile(name),
  statDiskFile: () => ({size: 3, mtimeMs: 1}),
}));
vi.mock('../src/storage/db.ts', () => ({
  get: async (key: string) => state.saved?.sourceKey === key ? state.saved : undefined,
  put: async (record: StoredImage) => { state.saved = record; },
  del: async () => { state.saved = undefined; },
}));

it('restores only on the matching machine and media, with an intact state payload', async () => {
  const files: Record<string, Uint8Array> = {
    '/np21kai.cfg': Uint8Array.of(16), '/kgui-snapshot.sav': Uint8Array.of(7,8),
    'work.thd': Uint8Array.of(1,2,3), 'boot.xdf': Uint8Array.of(4,5,6),
  };
  const writes = vi.fn();
  const fs = {
    readFile: (path: string) => files[path], writeFile: writes, unlink: vi.fn(),
    analyzePath: () => ({ exists: true }),
  } as unknown as EmscriptenFS;
  let environment = 'one';
  const call = (operation: SnapshotOperation) => runKguiSnapshot(fs, () => [
    {slot:'hdd', name:'work.thd', sourceKey:environment},
    {slot:'fd1', name:'boot.xdf', sourceKey:'boot'},
  ], [], operation, 1);

  await call('save');
  environment = 'two';
  await expect(call('restore')).rejects.toThrow(/保存/);
  environment = 'one';
  for (const name of ['work.thd', 'boot.xdf', '/np21kai.cfg']) {
    files[name][0]++;
    await expect(call('restore')).rejects.toThrow(/復元できません/);
    files[name][0]--;
  }
  expect(state.paused).toBe(0);
  const saved = new Uint8Array(state.saved!.bytes);
  saved[saved.length - 1]++;
  await expect(call('restore')).rejects.toThrow(/復元できません/);
  saved[saved.length - 1]--;
  expect(writes).not.toHaveBeenCalled();
  expect(state.load).not.toHaveBeenCalled();
  state.paused = 1;
  await expect(call('restore')).resolves.toEqual(128);
  expect(state.paused).toBe(1);
  expect(writes).toHaveBeenCalledExactlyOnceWith('/kgui-snapshot.sav', files['/kgui-snapshot.sav']);
  await call('delete');
  await expect(call('restore')).rejects.toThrow(/保存/);
});
