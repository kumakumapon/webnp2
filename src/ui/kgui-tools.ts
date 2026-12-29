import { openKguiEnvironments } from './kgui-environments.ts';
import { addKguiSnapshots } from './kgui-snapshots.ts';
import { exchangeWorkFile, workFileName } from '../core/kgui-file.ts';
import { NAMED_KEYS } from '../api/keymap.ts';
import { exchangeKguiText, kguiGesture, kguiFileChannel, openKuma } from '../core/kgui-host-status.ts';
import { stageKguiPackage } from '../api/kgui-package.ts';
import type { WebNP2 } from '../api/webnp2.ts';

const apps = { files: 'F', editor: 'E', image: 'I', calc: 'C', calendar: 'Y', packages: 'P' };

export function createKguiTools(np2: WebNP2, canvas: HTMLCanvasElement) {
  const dock = document.createElement('aside');
  dock.id = 'kg-tools';
  dock.hidden = true;
  dock.innerHTML = `
    <section hidden aria-label="KGUI32 操作">
      <div class="kg-pad">左右スワイプでアプリ切替 · ピンチで拡大</div>
      <div class="kg-grid"></div>
      <details><summary>文字共有・入力</summary>
        <textarea rows="2" maxlength="1024" aria-label="共有テキスト" placeholder="ここに入力・貼り付け"></textarea>
        <div class="kg-text"></div>
      </details>
      <details id="kg-package"><summary>KGP を別の HDD に追加</summary>
        <p>信頼できる KGP2 のみ選択してください。複製を起動後、Packages で導入を確認します。</p>
        <label>元のアプリ HDD <input type="file" accept=".thd"></label>
        <label>追加する KGP <input type="file" accept=".kgp"></label>
        <button type="button">複製を保存</button>
      </details>
      <details id="kg-link">
        <summary>Work とファイル転送</summary>
        <p>1 MiB までの TXT・CSV・BMP・BIN。送信先は新規ファイルのみです。開始後、Files の「Allow」で許可します。</p>
        <label>送るファイル<input type="file" accept=".txt,.csv,.bmp,.bin"></label>
        <label>Work のファイル名<input type="text" placeholder="NOTE.TXT" maxlength="12" autocomplete="off"></label>
        <button type="button">Work へ送る</button>
        <button type="button">Work から受取</button>
        <button type="button" disabled>中止</button>
      </details>
      <output aria-live="polite"></output>
    </section>
    <button type="button" aria-expanded="false">Kuma</button>`;
  document.body.append(dock);
  const panel = dock.querySelector('section')!;
  const toggle = dock.querySelector<HTMLButtonElement>(':scope > button')!;
  const status = dock.querySelector('output')!;
  const input = dock.querySelector('textarea')!;
  const grid = dock.querySelector<HTMLElement>('.kg-grid')!;
  const pad = dock.querySelector<HTMLElement>('.kg-pad')!;
  const stage = canvas.closest<HTMLElement>('.stage')!;
  let zoom = 1;
  let busy = false;
  function show(open: boolean) {
    panel.hidden = !open;
    toggle.textContent = open ? '閉じる' : 'Kuma';
    toggle.setAttribute('aria-expanded', String(open));
  }
  toggle.onclick = () => show(panel.hidden);
  function report(error: unknown) {
    status.value = error instanceof Error ? error.message : String(error);
  }
  async function send(key: string, menu = false, required = false) {
    if (busy || !kguiGesture()) {
      if (required) throw new Error('KGUI32 の準備ができていません');
      return;
    }
    busy = true;
    try {
      if (menu) await openKuma(down => np2.sendKey(NAMED_KEYS.SHIFT, down), () => np2.sendKeys('CTRL+K'));
      if (key && kguiGesture()) await np2.sendKeys(key);
      else if (required) throw new Error('KGUI32 が終了しました');
      if (!required) status.value = '';
    } catch (error) {
      if (required) throw error;
      report(error);
    }
    finally { busy = false; }
  }
  function button(label: string, action: () => unknown, parent = grid) {
    const item = document.createElement('button');
    item.type = 'button';
    item.textContent = label;
    item.onclick = async () => {
      try { status.value = ''; await action(); } catch (error) { report(error); }
    };
    parent.append(item);
    return item;
  }
  function scale(factor: number) {
    zoom = Math.min(3, Math.max(1, factor));
    stage.style.translate = '';
    stage.style.scale = zoom === 1 ? '' : String(zoom);
    pad.textContent = '↔ アプリ切替 · ピンチ ' + Math.round(zoom * 100) + '%';
  }
  let centerX = 0, centerY = 0;
  let distance = 0, initial = 1, origin: number | undefined;
  function span(t: TouchList) {
    return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  }
  pad.ontouchstart = e => {
    origin = e.touches.length === 1 ? e.touches[0].clientX : undefined;
    if (e.touches.length === 2) { distance = span(e.touches); initial = zoom;
      centerX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      centerY = (e.touches[0].clientY + e.touches[1].clientY) / 2; }
  };
  pad.ontouchmove = e => {
    if (e.touches.length === 2 && distance) {
      scale(initial * span(e.touches) / distance);
      const x = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const y = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      const limit = (size: number, offset: number) => Math.sign(offset) * Math.min(Math.abs(offset), size * (zoom - 1) / 2);
      const dx = limit(stage.offsetWidth, x - centerX);
      const dy = limit(stage.offsetHeight, y - centerY);
      stage.style.translate = zoom === 1 ? '' : dx + 'px ' + dy + 'px';
    }
  };
  pad.ontouchend = e => {
    if (origin !== undefined) {
      const delta = e.changedTouches[0].clientX - origin;
      if (Math.abs(delta) > 48) void send(delta < 0 ? 'L' : 'J', true);
    }
    origin = undefined;
  };
  pad.ontouchcancel = () => { origin = undefined; };
  for (const [label, key] of Object.entries({
    '窓一覧': 'W', '窓の配置': 'D', '最近使った項目': 'R', '検索': '',
    '前へ': 'J', '次へ': 'L', '最大/復元': 'X', '最前面': 'Z',
    Files: 'F', Editor: 'E', Image: 'I', '電卓': 'C',
    '予定': 'Y', '導入': 'P', 'タスク': 'T', '通知': 'N',
  })) button(label, () => {
    if (['W','D','R',''].includes(key)) show(false);
    return key ? send(key, true) : send('CTRL+K');
  });
  let move = false, rename = false;
  for (let i = 1; i <= 4; i++) {
    const name = 'kg-space-' + i;
    const space = button('面 ' + i, () => {
      if (!rename) {
        const key = String(i + (move ? 4 : 0));
        move = false;
        mode.setAttribute('aria-pressed', 'false');
        return send(key, true);
      }
      rename = false;
      edit.setAttribute('aria-pressed', 'false');
      const label = prompt('作業スペース名', space.textContent)?.trim().slice(0, 8);
      if (label) {
        space.textContent = label;
        try { localStorage.setItem(name, label); } catch { /* session only */ }
      }
    });
    try { space.textContent = localStorage.getItem(name) || space.textContent; } catch { /* private browsing */ }
  }
  const mode = button('面へ移動', () => {
    rename = false;
    edit.setAttribute('aria-pressed', 'false');
    move = !move;
    mode.setAttribute('aria-pressed', String(move));
  });
  button('縮小', () => scale(zoom - 0.25));
  button('拡大', () => scale(zoom + 0.25));
  button('全画面', () => document.getElementById('kg-fullscreen')?.click());
  for (const [label, key] of Object.entries({
    Esc: 'ESC', Tab: 'TAB', '戻す': 'BS', Enter: 'ENTER', '←': 'LEFT', '↑': 'UP', '↓': 'DOWN', '→': 'RIGHT',
    '開く': 'CTRL+O', '保存': 'CTRL+S', 'コピー': 'CTRL+C', '貼付': 'CTRL+V',
  })) button(label, () => send(key));
  const edit = button('面の名前', () => {
    move = false;
    mode.setAttribute('aria-pressed', 'false');
    rename = !rename;
    edit.setAttribute('aria-pressed', String(rename));
  });
  button('左右入替', () => dock.classList.toggle('kg-left'));
  button('大ボタン', () => dock.classList.toggle('kg-large'));
  button('HDD控え', async () => {
    if (confirm('保存処理が完了したことを確認してください。現在の HDD をダウンロードしますか？')) {
      await np2.exportDisk('hdd');
    }
  });
  const text = dock.querySelector<HTMLElement>('.kg-text')!;
  button('ゲストへ', () => {
    exchangeKguiText(input.value);
    status.value = '共有しました。貼付で入力できます';
  }, text);
  button('ゲストから', () => { input.value = exchangeKguiText(); input.select(); }, text);
  button('端末から', async () => { input.value = await navigator.clipboard.readText(); }, text);
  button('端末へ', () => navigator.clipboard.writeText(input.value), text);
  let transfer: AbortController | undefined;
  const snapshotBusy = addKguiSnapshots(np2, panel, () => busy || !!transfer);
  button('環境管理', () => {
    if (busy || transfer || snapshotBusy()) throw new Error('処理の完了を待ってください');
    openKguiEnvironments(np2);
  });
  const [disk, pkg] = dock.querySelectorAll<HTMLInputElement>('#kg-package input');
  dock.querySelector<HTMLButtonElement>('#kg-package > button')!.onclick = async () => {
    try {
      const source = disk.files?.[0], file = pkg.files?.[0];
      if (!source || !file || file.size > 65536 || source.size > 128 * 1024 * 1024) {
        throw new Error('THD（128 MiB 以下）と KGP（64 KiB 以下）を指定してください');
      }
      const bytes = stageKguiPackage(new Uint8Array(await source.arrayBuffer()), source.name,
        new Uint8Array(await file.arrayBuffer()));
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([bytes]));
      link.download = 'copy-' + source.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      status.value = '複製を保存しました';
    } catch (error) { report(error); }
  };
  const [file, name] = dock.querySelectorAll<HTMLInputElement>('#kg-link input');
  const [upload, download, cancel] = dock.querySelectorAll<HTMLButtonElement>('#kg-link button');
  file.onchange = () => { name.value = file.files?.[0]?.name.toUpperCase() ?? ''; };
  cancel.onclick = () => transfer?.abort();
  const transferFile = async (sending: boolean) => {
    if (busy || transfer || snapshotBusy()) return;
    transfer = new AbortController();
    file.disabled = name.disabled = upload.disabled = download.disabled = true;
    cancel.disabled = false;
    try {
      const target = workFileName(name.value);
      const source = file.files?.[0];
      if (sending && (!source || source.size > 1048576)) throw new Error('1 MiB 以下のファイルを選んでください');
      const bytes = sending && source ? new Uint8Array(await source.arrayBuffer()) : undefined;
      if (transfer.signal.aborted) throw new Error('転送を中止しました');
      const channel = kguiFileChannel();
      status.value = 'Files で転送を許可してください';
      show(false);
      const data = await exchangeWorkFile(channel, target, bytes, () => send('U', true, true),
        message => { status.value = message; }, transfer.signal);
      if (data) {
        const a = document.createElement('a');
        a.download = target;
        a.href = URL.createObjectURL(new Blob([data.slice()]));
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      }
      status.value = target + ' 転送完了';
    } catch (error) { report(error); }
    finally {
      file.disabled = name.disabled = upload.disabled = download.disabled = false;
      cancel.disabled = true;
      transfer = undefined;
      if (!dock.hidden) show(true);
    }
  };
  upload.onclick = () => transferFile(true);
  download.onclick = () => transferFile(false);
  let requested = new URLSearchParams(location.search).get('kgapp');
  return (active: boolean) => {
    if (dock.hidden === !active) return;
    dock.hidden = !active;
    if (!active) { transfer?.abort(); file.value = name.value = ''; show(false); scale(1); input.value = ''; status.value = ''; }
    if (active && requested && Object.hasOwnProperty.call(apps, requested)) {
      void send(apps[requested as keyof typeof apps], true);
      requested = null;
    }
  };
}
