import type { WebNP2 } from '../api/webnp2.ts';

export function addKguiSnapshots(np2: WebNP2, panel: HTMLElement, inUse: () => boolean) {
  let busy = false;
  const details = document.createElement('details');
  details.id = 'kg-snapshots';
  details.innerHTML = `
    <summary>スナップショット</summary>
    <p>HDD は巻き戻しません。保存時と同じディスク内容・起動設定・バージョンで復元できます。ファイルの読み書きが終わってから操作してください。</p>
    <div class="kg-text">
      <select aria-label="状態の保存先"><option>1</option><option>2</option><option>3</option></select>
    </div>
    <p role="status"></p>`;
  const grid = details.querySelector('div')!;
  const slot = grid.querySelector('select')!;
  const status = details.querySelector('[role=status]')!;
  const prompts = {
    save: 'この番号の保存内容を現在の状態で置き換えますか？',
    restore: '現在の未保存の作業は失われます。保存した状態に戻しますか？',
    delete: 'この番号のスナップショットを削除しますか？',
  };
  const names = { save: '保存', restore: '復元', delete: '削除' };
  for (const action of ['save', 'restore', 'delete'] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '状態を' + names[action];
    button.onclick = async () => {
      if (busy || inUse()) {
        status.textContent = '処理の完了を待ってから操作してください';
        return;
      }
      const id = Number(slot.value);
      if (!confirm('スナップショット ' + id + '\n' + prompts[action])) return;
      const controls = grid.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('button,select');
      busy = true;
      controls.forEach(control => { control.disabled = true; });
      status.textContent = '処理中…';
      try {
        const rc = await np2.kguiSnapshot(action, id);
        status.textContent = id + ' 番を' + names[action] + 'しました' + (rc ? '（コア警告 ' + rc + '）' : '');
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : String(error);
      } finally {
        busy = false;
        controls.forEach(control => { control.disabled = false; });
      }
    };
    grid.append(button);
  }
  panel.append(details);
  return () => busy;
}
