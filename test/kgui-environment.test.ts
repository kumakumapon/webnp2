import { describe, expect, it, vi } from 'vitest';
import { createFormattedHdd, fatMakeDir, fatWriteFile, openDiskImage } from '../src/api/fat.ts';
import { environmentNeedsFd, environmentUrl, saveEnvironment, takeEnvironment } from '../src/api/kgui-environment.ts';
import { restoreImages } from '../src/storage/db.ts';

vi.mock('../src/storage/db.ts', () => ({ restoreImages: vi.fn() }));

describe('KGUI32 local environments', () => {
  it('rejects malformed backups and duplicate media names never reuse a key', async () => {
    const disk = createFormattedHdd();
    const vol = openDiskImage(disk, 'source.thd');
    const data = new TextEncoder().encode('KGA1');
    const bytes = disk.buffer as ArrayBuffer;
    await expect(saveEnvironment('bad', bytes)).rejects.toThrow();
    fatMakeDir(vol, 'APPS');
    fatWriteFile(vol, 'APPS/KGAPPS.DAT', data);
    expect(environmentNeedsFd(disk)).toBe(true);
    expect(() => environmentNeedsFd(disk.subarray(0, disk.length - 1))).toThrow();
    await expect(saveEnvironment('   ', bytes)).rejects.toThrow();
    expect(restoreImages).not.toHaveBeenCalled();
    for (const path of ['IO.SYS','MSDOS.SYS','COMMAND.COM','AUTOEXEC.BAT']) fatWriteFile(vol, path, data);
    expect(environmentNeedsFd(disk)).toBe(false);
    const first = await saveEnvironment('作業用', bytes);
    const second = await saveEnvironment('作業用', bytes);
    expect(first).not.toEqual(second);
    expect(restoreImages).toHaveBeenCalledTimes(2);
    const [[record]] = vi.mocked(restoreImages).mock.calls[0];
    expect(record.displayName).toBe('作業用');
    expect(record.sourceKey).toBe(first);
    expect(record.name.endsWith('.thd')).toBe(true);
  });

  it('requires a one-time tab-local ticket and does not forward arbitrary URL arguments', () => {
    const data = new Map<string,string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    };
    const key = 'kg-env:' + '0'.repeat(32);
    const url = new URL('https://localhost/webnp2/?video=cirrus&bridge=untrusted&hdd=other&run=1#token');
    expect(() => environmentUrl('unrelated', url, storage)).toThrow();
    const next = environmentUrl(key, url, storage);
    expect(next.searchParams.get('video')).toBe('cirrus');
    expect([...next.searchParams.keys()].sort()).toEqual(['kgboot', 'video']);
    expect(next.href).not.toContain(key);
    expect(next.hash).toBe('');
    const ticket = next.searchParams.get('kgboot')!;
    expect(takeEnvironment('invalid',storage)).toBeUndefined();
    expect(takeEnvironment(ticket,storage)).toBe(key);
    expect(takeEnvironment(ticket,storage)).toBeUndefined();
  });
});
