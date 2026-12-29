import { fatList, fatReadFile, openDiskImage } from './fat.ts';
import * as db from '../storage/db.ts';

export const environmentPrefix = 'kg-env:';
export const maxEnvironmentBytes = 128 * 1024 * 1024;

export function isEnvironment(key: string): boolean {
  return /^kg-env:[a-f0-9]{32}$/.test(key);
}

function newId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
}

/** Standalone THDs boot directly. Distribution APPS THDs need the accompanying FD. */
export function environmentNeedsFd(image: Uint8Array): boolean {
  const cylinders = image[0] | (image[1] << 8);
  if (!cylinders || image.length > maxEnvironmentBytes || image.length !== 256 + cylinders * 8 * 33 * 256) {
    throw new Error('THD のサイズが不正です');
  }
  const vol = openDiskImage(image, 'environment.thd');
  const registry = fatList(vol, 'APPS').find(f => f.name === 'KGAPPS.DAT' && !f.isDir);
  if (!registry || registry.size > 65536 ||
      String.fromCharCode(...fatReadFile(vol, 'APPS/KGAPPS.DAT').subarray(0, 4)) !== 'KGA1') {
    throw new Error('KGUI32 のアプリ HDD を選択してください');
  }
  const root = new Set(fatList(vol, '').filter(f => !f.isDir && f.size).map(f => f.name));
  return !['IO.SYS', 'MSDOS.SYS', 'COMMAND.COM', 'AUTOEXEC.BAT'].every(name => root.has(name));
}

/** Input must be detached from MEMFS. IDB add() rejects even a random key collision. */
export async function saveEnvironment(label: string, bytes: ArrayBuffer): Promise<string> {
  const displayName = label.trim();
  if (!displayName || displayName.length > 40) throw new Error('環境名を 1～40 文字で入力してください');
  environmentNeedsFd(new Uint8Array(bytes));
  const id = newId();
  const sourceKey = environmentPrefix + id;
  await db.restoreImages([{sourceKey, name: 'kg-' + id.slice(0, 8) + '.thd', displayName, bytes, savedAt: Date.now()}]);
  return sourceKey;
}

// The local disk key stays out of shareable URLs. Only the tab which initiated
// this navigation holds the single-use ticket. Never forward an old bridge/URL.
type TicketStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const ticketPrefix = 'webnp2:kg-boot:';
export function environmentUrl(key: string, current: URL, storage: TicketStore): URL {
  if (!isEnvironment(key)) throw new Error('環境を選択してください');
  const url = new URL('./', current);
  for (const option of ['lang', 'mem', 'video', 'clk', 'worklet', 'aspect']) {
    const value = current.searchParams.get(option);
    if (value) url.searchParams.set(option, value);
  }
  const ticket = newId();
  storage.setItem(ticketPrefix + ticket, key);
  url.searchParams.set('kgboot', ticket);
  return url;
}

export function takeEnvironment(ticket: string, storage: TicketStore): string | undefined {
  if (!/^[0-9a-f]{32}$/.test(ticket)) return undefined;
  const id = ticketPrefix + ticket;
  const key = storage.getItem(id);
  storage.removeItem(id);
  return key && isEnvironment(key) ? key : undefined;
}
