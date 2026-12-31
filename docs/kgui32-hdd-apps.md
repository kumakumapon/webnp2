# KGUI32 applications on HDD

The following records the stage-3 FD+APPS-HDD pair, which remains available.
The current default is the [standalone HDD boot profile](hdd-boot.md); the full
FD is also offered through the explicit FD compatibility start choice.

The stage-3 KGUI32 PEGC/Cirrus startup choices pair a compact boot FD with a
new marked FAT16 HDD. DOS, K386, K32HOST, KGUILDR and KGUI32 remain on FD;
Calculator, Clock, Files, Editor, COUNT32 and ARGS32 live only in `APPS` on HDD.
This is FD boot with HDD applications, not HDD-only boot.

The native manager and PM32 loader use the same application resolver. A bare
8.3 name first checks A:\, then APPS on a KHD98 drive verified through DOS's DPB.
Only missing files permit fallback; invalid packages, devices and I/O errors do
not. Explicit paths retain their existing meaning. Host DOS CWD/default drive
remain unchanged. V86 now has private drive/CWD state and limited creation of DOS*.TXT in the verified Work directory with K32IO. See [V86 HDD access](v86-hdd-readonly.md).
ELF/package and ownership checks still apply.
The HDD drive letter is discovered, not hardcoded to B: or C:.

`public/kgui32/manifest.json` records `application_distribution.image`, its SHA256,
FD free capacity, and `application_distribution.hdd` with per-application sizes
and SHA256. The normal startup links select this exact pair. The former complete
FD remains at `manifest.image`; `KGUI32_FD_BOOT_URL` is the explicit standalone
compatibility link. A compact FD without its application HDD cannot launch the
relocated clients: use the complete FD for standalone use.

The new HDD is built offline, never by changing an existing user's volume.
Applications are read-only files. WORK is independent and writable by guest DOS.
Export the HDD as THD to keep documents; reconnect it with the corresponding FD
on the next start. An older workspace HDD lacks APPS: retain its original full FD
pair rather than replacing it with the compact FD. No automatic user-disk upgrade
or formatting occurs. Files now switches between the read-only A: root and Work and can open a selected
TXT in Editor; see [Files / Editor integration](kgui32-files-editor.md).
Editor Tools now provides explicit Work recovery and search/replace, Shift
selection, LF/CRLF selection and expanded text display; see
[Recovery and Editor tools](kgui32-recovery-editor.md). Japanese remains later work.

## Verification

```sh
bash scripts/prepare-msdos4-cpanel-ci.sh
npm ci
npm test
npm run build
npm run preview -- --host 127.0.0.1 --port 4173 --strictPort --base /webnp2/
# Another terminal; repeat with cirrus.
WEBNP2_NO_SANDBOX=1 node scripts/verify-kgui32-hdd-apps.mjs http://127.0.0.1:4173/webnp2/ test-results/hdd-apps-pegc pegc
```

The dedicated CI runs both PEGC/Cirrus on the shipping pair, asserts every moved
application is absent from FD, exercises actual CPL3 calculator/clock, Files and
Editor, saves/reopens a document across cold boot, verifies quoted PM32 arguments
and restart, rejects missing/corrupt apps and absent/foreign HDDs, and checks
complete memory/vector/handle recovery. Exported bytes are independently checked
for both FAT copies, unshared allocation chains, protected APPS files, WORK
contents and FD invariance. JSON, screenshots and saved THD are CI artifacts.
Existing full-FD and HDD workspace suites remain separate regression coverage.

The distribution was merged and verified in both #47 PRs. Files/Editor
integration and recovery were subsequently merged in #49/#50. MS-DOS #31
tracks subsequent work. Integration order remains MS-DOS, successful main CI,
then webnp2, post-merge CI and publication.

## D13 スマホでの操作

KGUI32 起動後に画面下の **Kuma** をタップします。閉じるとゲストの画面に戻ります。縦画面でも全画面ボタンを利用できます。操作パネルは上下にスクロールできます。

- 上端の操作パッドを左右にスワイプすると表示中のアプリを切り替えます。パッド上で 2 本の指を開閉すると 1～3 倍に拡大縮小し、同時に指の中心を動かすと表示位置を調整できます。ゲスト画面の長押しや 2 本指スクロールは従来通りです。
- 「最大/復元」またはタイトルバーのダブルタップで表示を切り替えます。「最前面」は 1 ウィンドウを固定し、もう一度押すと解除します。
- 面 1～4 で作業スペースを切り替えます。「面へ移動」または「面の名前」を押してから面を選びます。表示名はブラウザ内に保存し、HDD には書き込みません。「大ボタン」「左右入替」は操作パネルに適用されます。
- 起動 URL に `&kgapp=editor` を追加すると初回に Editor の起動キーを送ります。指定できる名前は files、editor、image、calc、calendar、packages です。任意の DOS コマンドは送れません。
- 文字共有は「端末から」または入力欄への直接入力 →「ゲストへ」→「貼付」の順です。逆方向ではゲスト内で選択して「コピー」→「ゲストから」→ 内容を確認して「端末へ」と進みます。端末のクリップボードは最後の端末操作時だけ読み書きします。ブラウザの許可がない場合は入力欄で直接貼り付け・コピーしてください。改行は LF に正規化します。Shift-JIS で往復できない文字と 1024 バイトを超える送信は拒否します。

### 窓の切替とデスクトップの復元

- 「窓一覧」を押すか、ゲストのタスクバーを長押しすると、現在の作業スペースの窓を 6 枚ずつ表示します。選びたい窓をタップしてください。縮小画像は一覧を開いたときに作られ、メモリ不足時にはタイトルで選べます。
- 「窓の配置」またはタイトルバーの長押しで最大化・左右分割・復元などを選択できます。背景を長押しすると Kuma メニューが開きます。文書内ではアプリの長押しメニューが優先されます。
- 最小化したアプリのアイコンと件数が、タスクバーの Welcome と System の間に表示されます。タップすると、そのアプリのある作業スペースに移って窓を復元します。点は未読通知の印です。
- 自分の画像を背景にするには Work フォルダに `WALL.BMP`（非圧縮、最大 384×256）を保存し、Settings の Desktop and startup で WALL.BMP を選んで Apply preferences を押します。画像が読めない場合やメモリ不足、高コントラスト時は標準背景を使います。
- 同じ設定画面で Start: Last session を選んで適用し、作業を保存後にゲストを正常終了すると、次の起動時に最大 16 枚の対象ウィンドウが復元されます。Editor と Images は Work 内の TXT と BMP を窓ごとに再読込します。未保存の内容や編集履歴は含みません。削除済みの文書は読み込みエラーとなり、元の場所にファイルを作成しません。

### HDD を分けてアプリを試す

1. 保存処理の終了を確認して「HDD控え」でファイルを保存し、元のファイルは保管します。実行中のメモリや未保存の編集は含まれません。
2. 「KGP を別の HDD に追加」でアプリ配布用 THD と信頼できる KGP2 を選びます。「複製を保存」は独立したコピーにのみ APPS/KXxxxxxx.KGP を新規作成し、再読込して検査します。既存 ID の KGP は上書きできません。検査値は署名ではありません。
3. 複製に別名を付け、対応する起動 FD と組み合わせるか、起動可能な THD なら単独で起動します。「導入」からパッケージを選択して Install を確認します。元に戻す場合は保存しておいた THD を別の環境として起動します。マウント中の HDD へのファイル注入は行いません。

### デスクトップとファイルの受け渡し

Kuma →「検索」でアプリの Pin を押すか、Ctrl+K で選択して Ctrl+P でピン留めすると、デスクトップ左にショートカットが表示されます。最大で PEGC 6 個、Cirrus 10 個です。Settings のデスクトップ設定でタスクバーを上または下に置き、高さを 32 または 40 ピクセルにして適用できます。上に置くと Kuma と状態表示は下に移ります。

1. Kuma →「Work とファイル転送」で、端末から送る場合はファイルを選び、Work から受け取る場合はファイル名を入力します。Work 直下の英数字または下線 1～8 文字と、TXT / CSV / BMP / BIN のいずれかの拡張子を指定してください。1 回の上限は 1 MiB です。文字コードの変換は行いません。
2. 「Work へ送る」または「Work から受取」を押すと Files が開きます。ゲスト画面で名前と方向を確認し、Allow または Cancel を選びます。受取時はブラウザがダウンロードします。
3. 送信先に同名ファイルがあるときは新しい名前を入力してください。ゲスト側が一時ファイルを使って保存し、既存ファイルを上書きしません。転送中は環境の切替とスナップショットの操作を待ってください。応答が途切れたときは、再送の前に Work を確認してください。

### 環境の複製と復元

起動画面の「KGUI32 の起動オプション」→「KGUI32 環境管理」、または起動後の Kuma →「環境管理」を開きます。

1. ゲストの保存処理が終わったことを確認し、環境名を入力して「現在の HDD を複製」を選びます。「HDD控え」で保存した THD を使う場合は、環境名とファイルを指定し「控えから別環境に復元」を押します。信頼できる KGUI32 用 THD（128 MiB 以下）を指定してください。
2. 一覧から環境を選んで「選んだ環境で起動」を押します。切替時は実行中のセッションが終了します。未保存の編集は先に保存してください。単独起動 THD は直接起動し、アプリ配布用 THD には同梱の起動 FD が付きます。
3. 複製と復元は毎回、同じ名前でも別の HDD をブラウザ内に作ります。一覧の末尾の識別番号で区別できます。名前の変更や削除にはディスクライブラリを使います。

この控えは HDD の内容のみです。メモリ、未保存の編集、別の FD は含みません。別のブラウザや端末で使う場合は、THD をダウンロードして移動先で復元してください。ブラウザのサイトデータを消すと、このブラウザだけに保存した環境は失われます。

### スナップショットで編集中の状態に戻る

1. HDD の読み書きとファイル転送が完了してから、Kuma → スナップショットを開きます。番号 1～3 を選んで「状態を保存」を押し、置き換えを確認します。エミュレーターのメモリと CPU などの実行状態がブラウザ内の IndexedDB に保存されます。編集中の未保存テキストも含まれます。
2. 同じ環境で番号を選び、「状態を復元」を押します。確認すると、現在の未保存の作業は保存時の内容に戻ります。HDD や FD への書き戻しは行いません。不要になった状態は「状態を削除」で削除できます。
3. 保存時からディスクの内容、構成、ROM、起動設定、webnp2 のビルドが変わった場合、またはスナップショットが壊れている場合は復元を拒否します。ファイルを保存した後は新たにスナップショットを作成してください。長く残したいデータには HDD の控えも保管してください。

HTTPS または localhost で、HOSTDRV を無効にした HDD 環境が対象です。保存容量は構成によって異なります。検証時のメモリ 16 MiB 環境では 1 件あたり約 24 MB でした。復元後にコアが警告を返した場合は番号も表示します。
