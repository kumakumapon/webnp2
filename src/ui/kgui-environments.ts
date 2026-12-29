import { environmentPrefix, environmentUrl, isEnvironment, maxEnvironmentBytes, saveEnvironment } from '../api/kgui-environment.ts';
import type { WebNP2 } from '../api/webnp2.ts';
import { listNamesByPrefix } from '../storage/db.ts';
import './kgui-environments.css';

export function openKguiEnvironments(np2: WebNP2): void {
  if (document.querySelector('#kg-environment-dialog')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'kg-environment-dialog';
  dialog.setAttribute('aria-labelledby', 'kg-env-title');
  dialog.innerHTML = `
    <h2 id="kg-env-title">KGUI32 環境管理</h2>
    <label>保存した環境<select id="kg-environment-list"></select></label>
    <button type="button" id="kg-environment-start">選んだ環境で起動</button>
    <p>別の HDD として保存します。未保存の編集やメモリは含みません。</p>
    <label>新しい環境名<input id="kg-environment-name" type="text" maxlength="40" autocomplete="off"></label>
    <button type="button" id="kg-environment-clone">現在の HDD を複製</button>
    <label>信頼できる THD の控え<input id="kg-environment-file" type="file" accept=".thd"></label>
    <button type="button" id="kg-environment-restore">控えから別環境に復元</button>
    <output aria-live="polite"></output>
    <button type="button" id="kg-environment-close">閉じる</button>`;
  const list = dialog.querySelector('select')!;
  const name = dialog.querySelector<HTMLInputElement>('#kg-environment-name')!;
  const file = dialog.querySelector<HTMLInputElement>('#kg-environment-file')!;
  const status = dialog.querySelector('output')!;
  const start = dialog.querySelector<HTMLButtonElement>('#kg-environment-start')!;
  const clone = dialog.querySelector<HTMLButtonElement>('#kg-environment-clone')!;
  const restore = dialog.querySelector<HTMLButtonElement>('#kg-environment-restore')!;
  const active = np2.getMountedImages().find(disk => disk.slot === 'hdd')?.sourceKey;
  dialog.querySelector<HTMLButtonElement>('#kg-environment-close')!.onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  clone.hidden = !active;
  let busy = false;
  function update() {
    start.disabled = busy || !list.value || list.value === active;
    clone.disabled = busy || !name.value.trim();
    restore.disabled = clone.disabled || !file.files?.length;
  }
  async function action(operation: () => Promise<void>) {
    if (busy) return;
    busy = true;
    status.value = '処理中…';
    update();
    try { await operation(); }
    catch (error) { status.value = error instanceof Error ? error.message : String(error); }
    finally { busy = false; update(); }
  }
  function option(key: string, label: string) {
    return new Option(label + ' · ' + key.slice(-6) + (active === key ? '（使用中）' : ''), key);
  }
  async function create(bytes: ArrayBuffer) {
    const label = name.value.trim();
    const key = await saveEnvironment(label, bytes);
    list.add(option(key, label));
    list.value = key;
    name.value = file.value = '';
    status.value = '保存しました。ディスクライブラリで名前の変更と削除ができます。';
  }
  name.oninput = file.onchange = list.onchange = update;
  clone.onclick = () => action(async () => {
    if (!confirm('ゲストのディスク書き込みが完了したことを確認してください。HDD を複製しますか？')) {
      status.value = ''; return;
    }
    await create(np2.copyHddBytes());
  });
  restore.onclick = () => action(async () => {
    const source = file.files?.[0];
    if (!source || !/\.thd$/i.test(source.name) || source.size > maxEnvironmentBytes) throw new Error('128 MiB 以下の THD を選択してください');
    await create(await source.arrayBuffer());
  });
  start.onclick = () => action(async () => {
    const key = list.value;
    if (active === key || !isEnvironment(key)) return;
    if (np2.isBooted()) {
      if (!confirm('現在の実行を終了します。未保存の編集は失われます。環境を切り替えますか？')) {
        status.value = ''; return;
      }
      await np2.persistForEnvironmentSwitch();
    }
    if (!dialog.open) return;
    location.assign(environmentUrl(key, new URL(location.href), sessionStorage));
  });
  document.body.append(dialog);
  dialog.showModal();
  void action(async () => {
    const names = await listNamesByPrefix(environmentPrefix);
    for (const entry of names) if (isEnvironment(entry.sourceKey)) list.add(option(entry.sourceKey, entry.name));
    if (active && isEnvironment(active)) list.value = active;
    status.value = list.length ? '' : 'まだ環境がありません';
  });
}
