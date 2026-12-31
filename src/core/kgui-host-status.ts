import { encodeSjis } from '../api/sjis.ts';
import { isAudioMuted } from './audio.ts';
import { coreMouseMove, coreMousePending, coreReadMemory, coreWriteMemory } from './module.ts';

type Memory = {
  read(address: number, length: number): Uint8Array;
  write(address: number, bytes: Uint8Array): void;
};

const start = 0x10000;
const end = 0xa0000;
const size = 256;
const volumeOffset = 252;
const absoluteOffset = 253;
const wheelAckOffset = 254;
const wheelWriteOffset = 255;
const signature = new TextEncoder().encode('KG32DRV1');

function identify(view: DataView, offset: number, address: number): number {
  if (!signature.every((byte, i) => view.getUint8(offset + i) === byte)) return 0;
  if (view.getUint16(offset + 8, true) !== 1 || view.getUint16(offset + 10, true) !== size ||
      view.getUint16(offset + 14, true) !== 1 || view.getUint32(offset + 24, true) !== 1 ||
      view.getUint32(offset + 60, true) !== 1 || view.getUint32(offset + 248, true) !== 0x314c4f56) return 0;
  const owner = view.getUint32(offset + 16, true) * 16;
  const runtime = view.getUint32(offset + 64, true);
  if (owner < start || owner > address || address + size > owner + 0x10000 ||
      runtime < owner || runtime >= owner + 0x10000) return 0;
  return view.getUint32(offset + 20, true);
}

function dataView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export class KguiHostStatus {
  private address = 0;
  private cookie = 0;
  private nextSearch = 0;
  private absoluteUntil = 0;

  constructor(private readonly memory: Memory) {}

  sync(muted: boolean, now: number): void {
    if (!this.address && now < this.nextSearch) return;
    try {
      if (this.address) {
        const view = dataView(this.memory.read(this.address, size));
        if (identify(view, 0, this.address) === this.cookie) {
          this.publish(view, 0, muted);
          if (now >= this.absoluteUntil && view.getUint8(absoluteOffset) && coreMousePending() === 0) {
            this.memory.write(this.address + absoluteOffset, Uint8Array.of(0));
          }
          return;
        }
        this.address = this.cookie = 0;
      }
      this.nextSearch = now + 1000;
      const bytes = this.memory.read(start, end - start);
      const view = dataView(bytes);
      let found = -1;
      let cookie = 0;
      for (let i = 0; i <= bytes.length - size; i++) {
        if (bytes[i] !== signature[0]) continue;
        const match = identify(view, i, start + i);
        if (!match) continue;
        if (found >= 0) return;
        found = i;
        cookie = match;
      }
      if (found < 0) return;
      this.address = start + found;
      this.cookie = cookie;
      this.publish(view, found, muted);
    } catch {
      // RAM is unavailable while the emulator is starting or being reset.
      this.address = this.cookie = 0;
      this.nextSearch = now + 1000;
    }
  }

  // Each side writes its own byte. Up to 63 signed detents can remain
  // pending across a paused or slow guest without wrapping direction.
  sampledButtons(): number | null {
    if (!this.address) return null;
    try {
      const view = dataView(this.memory.read(this.address, size));
      if (identify(view, 0, this.address) !== this.cookie) return null;
      // The driver reuses its shutdown stack check field while running.
      const value = view.getUint32(152, true);
      return (value & ~3) === 0x80 ? value & 3 : null;
    } catch {
      return null;
    }
  }

  gesture(steps = 0): boolean {
    if (!this.address) return false;
    try {
      const view = dataView(this.memory.read(this.address, size));
      if (identify(view, 0, this.address) !== this.cookie) {
        this.address = this.cookie = 0;
        return false;
      }
      const ack = view.getUint8(wheelAckOffset);
      if (!(ack & 0x80)) return false;
      if (steps) {
        const current = view.getUint8(wheelWriteOffset);
        const pending = ((current - ack + 64) & 127) - 64;
        const total = Math.max(-63, Math.min(63, pending + steps));
        this.memory.write(this.address + wheelWriteOffset, Uint8Array.of((ack + total) & 127));
      }
      return true;
    } catch {
      this.address = this.cookie = 0;
      return false;
    }
  }

  // KG32DRV1 samples Shift when the guest reads Ctrl+K, not at key down.
  // Hold it until that read, or the shell can interpret the next key as a search.
  async openKuma(shift: (down: boolean) => void, press: () => Promise<void>) {
    if (!this.gesture()) throw new Error('KGUI32 が起動していません');
    const { address, cookie } = this;
    const read = () => {
      const view = dataView(this.memory.read(address, size));
      if (identify(view, 0, address) !== cookie) throw new Error('ゲストが切り替わりました');
      return { events: view.getUint32(48, true), key: view.getUint32(144, true) };
    };
    const before = read();
    shift(true);
    try {
      await press();
      const end = performance.now() + 3000;
      do {
        const current = read();
        if (current.key === 11 && current.events !== before.events) return;
        await new Promise(resolve => setTimeout(resolve, 16));
      } while (performance.now() < end);
      throw new Error('Kuma メニューから応答がありません');
    } finally {
      shift(false);
    }
  }

  // Resolve again on each explicit exchange. Never cache arena addresses across resets.
  private sharedPage(link: boolean) {
    if (!this.gesture()) throw new Error('KGUI32 が起動していません');
    const owner = dataView(this.memory.read(this.address, size)).getUint32(16, true) * 16;
    const block = this.memory.read(owner, Math.min(65536, end - owner));
    const view = dataView(block);
    const magic = new TextEncoder().encode('KGCLNT01');
    let offset = -1;
    for (let i = 0; i <= block.length - 96; i++) {
      if (block[i] !== magic[0] || !magic.every((b, j) => block[i + j] === b)) continue;
      if (view.getUint32(i + 8, true) !== 1 || view.getUint32(i + 12, true) !== 84 ||
          view.getUint32(i + 16, true) * 16 !== owner || view.getUint16(i + 30, true) * 16 !== owner ||
          view.getUint32(i + 32, true) !== 1 || view.getUint32(i + 84, true) !== 0x3154584b) continue;
      if (offset >= 0) throw new Error('共有先が複数あります');
      offset = i;
    }
    if (offset < 0) throw new Error('D13 対応の KGUI32 が必要です');
    const arena = view.getUint32(offset + 20, true) * 16;
    const pages = view.getUint32(offset + 88, true);
    const length = view.getUint32(offset + 92, true);
    const address = arena + pages * 4096;
    if ((pages !== 2 && pages !== 4) || length > 1024 || arena < start || address + 4096 > end ||
        (arena < owner + block.length && address + 4096 > owner)) throw new Error('共有領域が不正です');
    if (link && (offset + 100 > block.length || view.getUint32(offset + 96, true) !== 0x314c464b)) {
      throw new Error('ファイル転送対応の KGUI32 が必要です');
    }
    return { address, length, lengthAddress: owner + offset + 92 };
  }

  fileChannel() {
    const { address } = this.sharedPage(true);
    const cookie = this.cookie;
    const validate = () => {
      if (this.sharedPage(true).address !== address || this.cookie !== cookie) throw new Error('ゲストが切り替わりました');
    };
    return {
      send: (packet: Uint8Array) => {
        if (packet.length !== 1024) throw new Error('転送サイズが不正です');
        validate();
        this.memory.write(address + 1024, packet);
      },
      receive: () => {
        validate();
        return this.memory.read(address + 2048, 1024);
      },
    };
  }

  exchange(text?: string): string {
    const { address, length, lengthAddress } = this.sharedPage(false);
    const decode = (data: Uint8Array) => new TextDecoder('shift_jis', { fatal: true }).decode(data);
    if (text === undefined) return decode(this.memory.read(address, length));
    const normalized = text.replace(/\r\n?/g, '\n');
    if (!normalized || normalized.length > 1024) throw new Error('1～1024 バイトの文字列を指定してください');
    const { bytes, skipped } = encodeSjis(normalized);
    const payload = Uint8Array.from(bytes, b => b === 13 ? 10 : b);
    if (skipped.length || decode(payload) !== normalized) throw new Error('Shift-JIS で表現できない文字があります');
    if (payload.length > 1024) throw new Error('Shift-JIS で 1024 バイトを超えています');
    this.memory.write(address, payload);
    this.memory.write(lengthAddress, Uint8Array.of(payload.length, payload.length >> 8, 0, 0));
    return normalized;
  }

  setAbsolute(enabled: boolean, now: number): void {
    this.absoluteUntil = enabled ? now + 250 : 0;
    if (!this.address) this.sync(isAudioMuted(), now);
    if (!this.address) return;
    try {
      const view = dataView(this.memory.read(this.address, size));
      if (identify(view, 0, this.address) !== this.cookie) {
        this.address = this.cookie = 0;
        return;
      }
      if (view.getUint8(absoluteOffset) !== Number(enabled)) {
        this.memory.write(this.address + absoluteOffset, Uint8Array.of(Number(enabled)));
      }
    } catch {
      this.address = this.cookie = 0;
    }
  }

  private publish(view: DataView, offset: number, muted: boolean): void {
    // Zero means no compatible host. Values 1 through 101 encode 0 through 100 percent.
    const value = muted ? 1 : 101;
    if (view.getUint8(offset + volumeOffset) !== value) {
      this.memory.write(this.address + volumeOffset, Uint8Array.of(value));
    }
  }
}

const kguiStatus = new KguiHostStatus({ read: coreReadMemory, write: coreWriteMemory });
export function openKuma(shift: (down: boolean) => void, press: () => Promise<void>) {
  return kguiStatus.openKuma(shift, press);
}
export function kguiFileChannel() { return kguiStatus.fileChannel(); }
export function exchangeKguiText(text?: string): string { return kguiStatus.exchange(text); }
export function kguiButtons() { return kguiStatus.sampledButtons(); }
export function kguiGesture(steps = 0): boolean { return kguiStatus.gesture(steps); }
export function syncKguiHostStatus(now: number): void {
  kguiStatus.sync(isAudioMuted(), now);
}


// Absolute host tracking sends screen deltas and must keep its 1:1 calibration.
// The guest still applies its speed preference to the relative PC-98 mouse.
export function moveAbsoluteGuestMouse(dx: number, dy: number): void {
  kguiStatus.setAbsolute(true, performance.now());
  coreMouseMove(dx, dy);
}
export function resumeRelativeGuestMouse(): void {
  kguiStatus.setAbsolute(false, performance.now());
}
