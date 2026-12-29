import { describe, expect, it } from 'vitest';
import { exchangeWorkFile, workFileName } from '../src/core/kgui-file.ts';

function mailbox(reply: (view: DataView) => void) {
  const sent: Uint8Array[] = [];
  const run = (data?: Uint8Array, signal = new AbortController().signal) => exchangeWorkFile({
    send: bytes => { sent.push(bytes.slice()); },
    receive: () => {
      const packet = sent[sent.length - 1].slice();
      reply(new DataView(packet.buffer));
      return packet;
    },
  }, 'demo.bin', data, async () => {}, () => {}, signal);
  return { run, sent };
}

describe('Work file transfer', () => {
  it('accepts a single short Work name and checks limits before sending', async () => {
    expect(workFileName('My_Doc1.txt')).toBe('MY_DOC1.TXT');
    for (const name of ['.txt', 'a.txt.exe', '../a.txt', 'A:ABC.CSV', '123456789.bmp', 'a\\b.bin']) {
      expect(() => workFileName(name)).toThrow();
    }
    const { run, sent } = mailbox(() => {});
    await expect(run(new Uint8Array(1048577))).rejects.toThrow('1 MiB');
    expect(sent).toHaveLength(0);
  });

  it('waits for matching approval, ignoring stale and repeated replies', async () => {
    let i = 0;
    const { run, sent } = mailbox(view => {
      switch (++i) {
        case 1: view.setUint32(4, 0, true); break;
        case 2: view.setUint32(8, 6, true); break;
        default:
          view.setUint32(8, i === 5 ? 5 : 4, true);
          view.setUint32(12, i === 5 ? 985 : 984, true);
      }
    });
    const data = new Uint8Array(985);
    data[984] = 23;
    await run(data);
    expect(sent).toHaveLength(3);
    expect(sent[1][40]).toBe(23);
    expect(sent[2]).toEqual(new Uint8Array(1024));
  });

  it('verifies returned bytes and permits an empty file', async () => {
    const { run } = mailbox(view => {
      view.setUint32(8, 5, true);
      view.setUint32(20, 2166136261, true);
    });
    expect(await run()).toEqual(new Uint8Array());
  });

  it('clears the request on cancellation, wrong offset, refusal or bad checksum', async () => {
    for (const [code, offset, reason] of [[5, 1, '順序'], [5, 0, '検査値'], [-17, 0, '拒否'], [-125, 0, '中止']] as const) {
      const { run, sent } = mailbox(view => {
        view.setInt32(8, code, true);
        view.setUint32(12, offset, true);
      });
      await expect(run()).rejects.toThrow(reason);
      expect(sent[1]).toEqual(new Uint8Array(1024));
    }
  });
});
