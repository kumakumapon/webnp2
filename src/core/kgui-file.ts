// KFL1. The host owns the request page, Files owns the reply page.
// Each chunk names its starting offset. Repeated replies never advance twice.
const tag = 0x314c464b;
const limit = 1024 * 1024;
const header = 40, chunk = 1024 - header;

type Channel = { send(block: Uint8Array): void; receive(): Uint8Array };

function checksum(bytes: Uint8Array) {
  let value = 2166136261;
  for (const b of bytes) value = Math.imul(value ^ b, 16777619) >>> 0;
  return value;
}

export function workFileName(raw: string) {
  if (!/^[a-zA-Z0-9_]{1,8}\.(txt|csv|bmp|bin)$/i.test(raw)) {
    throw new Error('英数字または _ で 1～8 文字、拡張子は TXT / CSV / BMP / BIN を指定してください');
  }
  return raw.toUpperCase();
}

export async function exchangeWorkFile(
  channel: Channel, rawName: string, upload: Uint8Array | undefined,
  launch: () => Promise<void>, progress: (message: string) => void, signal: AbortSignal,
): Promise<Uint8Array | undefined> {
  const name = workFileName(rawName);
  if (upload && upload.length > limit) throw new Error('転送できるのは 1 MiB までです');
  const packet = new Uint8Array(1024);
  const request = new DataView(packet.buffer);
  const nonce = crypto.getRandomValues(new Uint32Array(1))[0] || 1;
  request.setUint32(0, tag, true);
  request.setUint32(4, nonce, true);
  request.setUint32(8, upload ? 1 : 2, true);
  packet.set(new TextEncoder().encode(name), 24);
  if (upload) {
    request.setUint32(16, upload.length, true);
    request.setUint32(20, checksum(upload), true);
    packet.set(upload.subarray(0, chunk), header);
  }
  let offset = 0;
  let result: Uint8Array | undefined;
  let deadline = performance.now() + 120000;
  channel.send(packet);
  try {
    await launch();
    for (;;) {
      if (signal.aborted) throw new Error('転送を中止しました');
      if (performance.now() > deadline) throw new Error('Files から応答がありません。Work の内容を確認してください');
      await new Promise(resolve => setTimeout(resolve, 32));
      const block = channel.receive();
      const r = new DataView(block.buffer, block.byteOffset, block.byteLength);
      if (r.getUint32(0, true) !== tag || r.getUint32(4, true) !== nonce) continue;
      const state = r.getInt32(8, true);
      if (state === 6) continue; // Waiting for the user to approve in Files.
      if (state < 0) {
        if (state === -125) throw new Error('転送を中止しました');
        throw new Error('Files が転送を拒否しました。ファイル名・同名ファイル・空き容量を確認してください (' + state + ')');
      }
      const next = r.getUint32(12, true), size = r.getUint32(16, true);
      if (next === offset && state === 4) continue;
      const knownSize = (upload ?? result)?.length;
      if (size > limit || (knownSize !== undefined && size !== knownSize) ||
          next !== Math.min(size, offset + chunk) || state !== (next === size ? 5 : 4)) {
        throw new Error('転送の順序またはサイズが不正です');
      }
      if (!upload) {
        result ??= new Uint8Array(size);
        result.set(block.subarray(header, header + next - offset), offset);
      }
      if (state === 5) {
        const data = upload ?? result!;
        if (checksum(data) !== r.getUint32(20, true)) throw new Error('転送データの検査値が一致しません');
        return result;
      }
      offset = next;
      deadline = performance.now() + 30000;
      progress(name + '  ' + offset + ' / ' + size + ' B');
      request.setUint32(12, offset, true);
      if (upload) packet.set(upload.subarray(offset, offset + chunk), header);
      channel.send(packet);
    }
  } finally {
    // An absent request also aborts the guest writer before publication.
    channel.send(new Uint8Array(1024));
  }
}
