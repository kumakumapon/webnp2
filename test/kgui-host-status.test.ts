import { describe, expect, it } from 'vitest';
import { KguiHostStatus } from '../src/core/kgui-host-status.ts';

function guest() {
  const ram = new Uint8Array(0xa0000);
  const writes: number[] = [];
  const status = new KguiHostStatus({
    read: (address, length) => ram.slice(address, address + length),
    write: (address, bytes) => { writes.push(address); ram.set(bytes, address); },
  });
  function install(address: number, cookie: number, tagged = true) {
    const owner = address - 0x200;
    ram.set(new TextEncoder().encode('KG32DRV1'), address);
    const record = new DataView(ram.buffer, address, 256);
    record.setUint16(8, 1, true);
    record.setUint16(10, 256, true);
    record.setUint16(14, 1, true);
    record.setUint32(16, owner / 16, true);
    record.setUint32(20, cookie, true);
    record.setUint32(24, 1, true);
    record.setUint32(60, 1, true);
    record.setUint32(64, owner + 0x4000, true);
    if (tagged) record.setUint32(248, 0x314c4f56, true);
    return record;
  }
  return {status, writes, ram, install};
}

describe('KGUI32 host status mailbox', () => {
  it('accepts sampled buttons only for the current running guest', () => {
    const g = guest();
    const record = g.install(0x22000, 123);
    g.status.sync(false, 0);
    expect(g.status.sampledButtons()).toBeNull();
    for (const buttons of [0, 1, 3, 2, 0]) {
      record.setUint32(152, 0x80 | buttons, true);
      expect(g.status.sampledButtons()).toBe(buttons);
    }
    record.setUint32(152, 1, true);
    expect(g.status.sampledButtons()).toBeNull();
    record.setUint32(152, 0x81, true);
    record.setUint32(20, 124, true);
    expect(g.status.sampledButtons()).toBeNull();
  });
  it('writes one volume byte and preserves the absolute mouse flag', () => {
    const g = guest(), address = 0x30000;
    g.install(address, 21);
    g.status.sync(false, 0);
    g.status.setAbsolute(true, 10);
    g.status.sync(true, 20);
    g.status.sync(true, 30);
    expect(g.writes).toEqual([address + 252, address + 253, address + 252]);
    expect([...g.ram.slice(address + 252, address + 256)]).toEqual([1, 1, 0, 0]);
    g.status.setAbsolute(false, 35);
    expect(g.ram[address + 253]).toBe(0);
  });

  it('requires guest opt-in and bounds queued wheel input on slow guests', () => {
    const g = guest(), address = 0x30000;
    const driver = g.install(address, 7);
    g.status.sync(false, 0);
    expect(g.status.gesture(1)).toBe(false);
    driver.setUint8(254, 0x80);
    expect(g.status.gesture(-3)).toBe(true);
    expect(driver.getUint8(255)).toBe(125);
    g.status.gesture(-200);
    expect(driver.getUint8(255)).toBe(65);
    driver.setUint8(254, 0x80 | 65);
    g.status.gesture(1);
    expect(driver.getUint8(255)).toBe(66);
    driver.setUint16(14, 0, true);
    expect(g.status.gesture(1)).toBe(false);
    expect(driver.getUint8(255)).toBe(66);
  });

  it('keeps Shift down until Ctrl+K is consumed and releases it across failures', async () => {
    const { install, status } = guest();
    const driver = install(0x30200, 42);
    driver.setUint8(254, 128);
    status.sync(false, 0);
    const events: boolean[] = [];
    const shift = (down: boolean) => { events.push(down); };
    const pending = status.openKuma(shift, async () => {
      driver.setUint32(48, 1, true);
    });
    await Promise.resolve();
    expect(events).toEqual([true]);
    driver.setUint32(144, 11, true);
    await pending;
    expect(events).toEqual([true, false]);
    await expect(status.openKuma(shift, async () => {
      driver.setUint32(20, 43, true);
    })).rejects.toThrow('切り替わりました');
    expect(events).toEqual([true, false, true, false]);
  });

  it('ignores old, stopped and ambiguous records and follows a new session', () => {
    const g = guest(), old = 0x30000, next = 0x50000, other = 0x70000;
    g.install(old, 20, false);
    g.status.sync(false, 0);
    expect(g.writes).toEqual([]);
    const active = g.install(old, 21);
    g.status.sync(false, 1000);
    active.setUint16(14, 0, true);
    g.install(next, 22);
    const duplicate = g.install(other, 23);
    g.status.sync(true, 1010);
    expect(g.writes).toEqual([old + 252]);
    duplicate.setUint32(60, 0, true);
    g.status.sync(true, 2010);
    expect(g.writes).toEqual([old + 252, next + 252]);
    expect(g.ram[next + 252]).toBe(1);
  });
});

describe('KGUI32 D13 explicit clipboard', () => {
  it('revalidates the guest, publishes length last and rejects lossy text without writing', () => {
    const {ram, writes, status, install} = guest();
    const driver = install(0x30200, 42);
    driver.setUint8(254, 128);
    const at = 0x32000;
    const record = new DataView(ram.buffer, at);
    ram.set(new TextEncoder().encode('KGCLNT01'), at);
    for (const [index, value] of [[8, 1], [12, 84], [16, 0x3000], [20, 0x5000],
      [28, 0x30000010], [32, 1], [84, 0x3154584b], [88, 4]]) record.setUint32(index, value, true);
    status.sync(false, 0);
    writes.length = 0;
    status.exchange('日本\r\nabc');
    expect(writes).toEqual([0x54000, at + 92]);
    expect(status.exchange()).toBe('日本\nabc');
    expect(() => status.exchange('日'.repeat(513))).toThrow();
    expect(() => status.exchange('😀')).toThrow();
    expect(status.exchange()).toBe('日本\nabc');
    expect(() => status.fileChannel()).toThrow();
    record.setUint32(96, 0x314c464b, true);
    const link = status.fileChannel();
    expect(() => link.send(new Uint8Array(1025))).toThrow();
    link.send(new Uint8Array(1024).fill(7));
    expect(writes[2]).toBe(0x54400);
    ram[0x54800] = 19;
    expect(link.receive()[0]).toBe(19);
    expect(status.exchange()).toBe('日本\nabc');
    record.setUint32(20, 0x6000, true);
    expect(() => link.send(new Uint8Array(1024))).toThrow();
    record.setUint32(20, 0x3000, true);
    expect(() => status.exchange('x')).toThrow();
    driver.setUint32(20, 43, true);
    expect(() => status.exchange()).toThrow();
    expect(writes).toHaveLength(3);
  });
});
