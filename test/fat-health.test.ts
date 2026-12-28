import { expect, it } from 'vitest';
import { createFormattedFd, fatList, fatMakeDir, fatWriteFile, inspectFatUsage, openFat } from '../src/api/fat.ts';

it('reports directory contents and FAT mirror damage without modifying the disk', () => {
  const bytes = createFormattedFd();
  const vol = openFat(bytes);
  fatMakeDir(vol, 'WORK');
  fatWriteFile(vol, 'WORK/A.TXT', new Uint8Array([1, 2, 3]));
  const before = bytes.slice();
  expect(inspectFatUsage(vol)).toMatchObject({ documents: 3, unowned: 0, problems: 0 });
  expect(bytes).toEqual(before);
  bytes[vol.fatStartByte + vol.sectorsPerFat * vol.bytesPerSector] ^= 1;
  expect(inspectFatUsage(vol).problems).toBe(1);
});

it('detects a cross-linked file and the orphaned allocation', () => {
  const bytes = createFormattedFd();
  const v = openFat(bytes);
  for (const name of ['A.TXT', 'B.TXT']) fatWriteFile(v, name, new Uint8Array([1]));
  const a = fatList(v, '').find(e => e.name === 'A.TXT')!;
  for (let at = v.rootStartByte; at < v.rootStartByte + v.rootDirBytes; at += 32) {
    if (bytes[at] === 66) new DataView(bytes.buffer).setUint16(at + 26, a.cluster, true);
  }
  expect(inspectFatUsage(v)).toMatchObject({ problems: 1, unowned: 1 });
});
