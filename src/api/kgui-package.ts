import { fatReadFile, fatWriteFile, openDiskImage } from './fat.ts';

export function packageId(pkg: Uint8Array): string {
  const has = (at: number, text: string) => [...text].every((c, i) => pkg[at + i] === c.charCodeAt(0));
  const id = String.fromCharCode(...pkg.subarray(40, 48));
  const view = new DataView(pkg.buffer, pkg.byteOffset, pkg.byteLength);
  if (pkg.length < 276 || pkg.length > 65536 || !/^KX[A-Z0-9]{6}$/.test(id) ||
      !has(0, 'MZ') || !has(28, 'K386APP1') || !has(72, 'K32EXE01') || !has(160, 'KGP2') ||
      !view.getUint32(164, true) || view.getUint32(84, true) !== 224 ||
      view.getUint32(88, true) !== pkg.length - 224 || !has(224, '\x7fELF')) {
    throw new Error('KGP2 形式を確認してください');
  }
  let hash = 2166136261;
  pkg.forEach((b, i) => {
    if (i < 48 || i >= 56) hash = Math.imul(hash ^ b, 16777619) >>> 0;
  });
  if (!has(48, hash.toString(16).toUpperCase().padStart(8, '0'))) throw new Error('KGP の検査値が一致しません');
  return id;
}

// Detached bytes only. No references to mounted media, storage or the running core.
export function stageKguiPackage(source: Uint8Array, name: string, pkg: Uint8Array) {
  const path = 'APPS/' + packageId(pkg) + '.KGP';
  const copy = new Uint8Array(source);
  const vol = openDiskImage(copy, name);
  const registry = fatReadFile(vol, 'APPS/KGAPPS.DAT');
  if (String.fromCharCode(...registry.subarray(0, 4)) !== 'KGA1') throw new Error('KGUI32 アプリ HDD が必要です');
  fatWriteFile(vol, path, pkg, { createOnly: true });
  const check = fatReadFile(openDiskImage(copy, name), path);
  if (check.length !== pkg.length || !pkg.every((b, i) => check[i] === b)) throw new Error('KGP の再読込に失敗しました');
  return copy;
}
