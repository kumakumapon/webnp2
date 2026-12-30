// Read the running desktop's table through its actual CPL3 page mappings.
export async function inspectLayers(page, gui) {
  if (!gui?.ready || !gui.app?.frames) return null;
  return page.evaluate(({ runtime, pd }) => {
    const read = (address, bytes) => atob(window.np2debug.np2.readMemoryBase64(address, bytes).base64);
    const dword = (s, at) =>
      (s.charCodeAt(at) | s.charCodeAt(at + 1) << 8 | s.charCodeAt(at + 2) << 16 | s.charCodeAt(at + 3) << 24) >>> 0;
    const record = read(runtime, 1024);
    if (dword(record, 880) !== 0x3147554b || dword(record, 944) !== 16) return null;
    const table = read(pd + 8192, 4096);
    let first = 0;
    while (first < 1024 && (dword(table, first * 4) & 7) !== 7) first++;
    if (first === 1024) return null;
    const physical = dword(table, first * 4) & 0xfffff000;
    const heap = window.Module.HEAPU8;
    const desktop = at => heap[at]===0x4b&&heap[at+1]===0x55&&heap[at+2]===0x47&&heap[at+3]===0x31&&
      heap[at+64]===0x4b&&heap[at+65]===0x47&&heap[at+66]===0x54&&heap[at+67]===0x32;
    let backing = window.kguiTerminalXmsBacking;
    if (backing === undefined || !desktop(backing+physical)) {
      const samples = Array.from(record.slice(880, 944), c => c.charCodeAt(0));
      const matches = [];
      for (let at = heap.indexOf(0x4b); at >= 0; at = heap.indexOf(0x4b, at + 1)) {
        if (desktop(at) && samples.every((byte, i) => heap[at + i] === byte)) matches.push(at);
      }
      if (matches.length !== 1) return null;
      backing = matches[0] - physical;
      window.kguiTerminalXmsBacking = backing;
    }
    function memory(address, bytes) {
      if (address < 0x800000 || address > 0xc00000 - bytes) return null;
      const view = new Uint8Array(bytes);
      for (let offset = 0; offset < bytes;) {
        const virtual = address + offset;
        const pte = dword(table, ((virtual - 0x800000) >>> 12) * 4);
        const within = virtual & 4095;
        const count = Math.min(bytes - offset, 4096 - within);
        const start = backing + (pte & 0xfffff000) + within;
        if ((pte & 5) !== 5 || start < 0 || start + count > heap.length) return null;
        view.set(heap.subarray(start, start + count), offset);
        offset += count;
      }
      return new DataView(view.buffer);
    }
    const state = memory(0x800000 + first * 4096, 396);
    const u = (v, at) => v.getUint32(at, true);
    if (!state || u(state, 0) !== 0x3147554b || u(state, 276) !== 0x3257474b ||
      u(state, 284) !== 112 || u(state, 288) < 2 || u(state, 288) > 128 || u(state, 300) !== 0x3143474b) return null;
    const title = (v, at, bytes) =>
      String.fromCharCode(...new Uint8Array(v.buffer, at, bytes)).split('\0')[0];
    const rect = (v, at) => ({
      x: v.getInt32(at, true), y: v.getInt32(at + 4, true), w: u(v, at + 8), h: u(v, at + 12),
    });
    function frame(v, at) {
      const bytes = u(v, at + 8);
      const revision = u(v, at + 20);
      const commands = [];
      if (bytes) {
        if (bytes > 8192) return null;
        const stream = memory(u(v, at), bytes);
        if (!stream) return null;
        for (let offset = 0; offset < bytes;) {
          if (bytes - offset < 4) return null;
          const op = stream.getUint16(offset, true);
          const size = stream.getUint16(offset + 2, true);
          if (size < (op === 10 ? 4 : 20) || size > bytes - offset || size % 4) return null;
          if (op === 10) commands.push({ op });
          else commands.push({
            op, x: stream.getInt16(offset + 4, true), y: stream.getInt16(offset + 6, true),
            w: stream.getInt16(offset + 8, true), h: stream.getInt16(offset + 10, true),
            color: u(stream, offset + 12), id: u(stream, offset + 16),
            text: op === 2 || op === 3 || op === 6 ? title(stream, offset + 20, size - 20) : undefined,
          });
          offset += size;
        }
      }
      return { bytes, revision, commands };
    }
    const count = u(state, 268);
    if (count < 4 || count > 34) return null;
    const roots = memory(u(state, 260), count * 36);
    const capacity = u(state, 288);
    const extra = memory(u(state, 280), capacity * 112);
    const frames = memory(u(state, 292), (count - 2) * 24);
    if (!roots || !extra || !frames) return null;
    const primary = Array.from({ length: count - 2 }, (_, slot) => {
      const at = (slot + 2) * 36;
      return { bounds: rect(roots, at), open: !!u(roots, at + 16), hidden: u(roots, at + 20), id: u(roots, at + 24), generation: u(roots, at + 32), frame: frame(frames, slot * 24) };
    });
    const windows = [];
    for (let at = 0; at < extra.byteLength; at += 112) {
      const id = u(extra, at);
      if (id) windows.push({
        id, owner: u(extra, at + 4), generation: u(extra, at + 8), token: u(extra, at + 12),
        kind: u(extra, at + 16), z: u(extra, at + 20), bounds: rect(extra, at + 40),
        frame: frame(extra, at + 56), title: title(extra, at + 80, 32),
      });
    }
    const counters = ['bytes', 'hits', 'builds', 'evictions', 'cursor', 'paint'];
    const cache = Object.fromEntries(counters.map((k, i) => [k, u(state, 304 + i * 4)]));
    if (u(state, 368) === 0x3143504b) {
      cache.budget = u(state, 372);
      cache.hiddenPages = u(state, 376);
    }
    return { primary, windows, capacity, focus: u(state, 296), cache };
  }, { runtime: gui.runtime, pd: gui.cpu.pd });
}

export function layerCanvas(commands, width, height, origin, window = 0) {
  const buttons = commands.filter(d => d.op === 3);
  const draws = commands.filter(d => d.op === 2);
  return { width, height, origin, window, count: commands.length, buttons, draws,
    controls: buttons.map(d => d.id), texts: draws.map(d => d.text),
    largeText: commands.filter(d => d.op === 6).map(d => d.text) };
}
