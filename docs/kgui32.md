# KGUI32: KDESKから独立した32bitデスクトップ

現在のタップ操作とアプリ拡充は [ウインドウメニュー](kgui32-window-menu.md) を参照してください。

KGUI32は、PC-98ゲスト内の32bitプロテクトモードで描画・ウィンドウ管理・入力判定を
実行する独自GUIの基盤です。KDESKを起動せず、ブラウザのHTMLウィンドウも使いません。
webnp2の公開版では、KGUI32を標準のデスクトップとして配布します。

## 起動・操作

起動画面の先頭にある「KGUI32 で起動」を選ぶと、専用HDDからPEGC（640×400・256色）、拡張メモリ16 MiBで起動します。
「KGUI32 の起動オプション」から、Cirrus（800×600・65,536色）、PEGC／CirrusのFD起動、HDDの拡張メモリ32 MiB・アプリ4枠を選べます。
「KDESK（互換用）で起動」はMS-DOS 4.0 + RetroBasicのFDから従来のデスクトップを開きます。
HDD起動時のEditorの保存先はA:\WORKです。拡張メモリの詳細は[実行枠・メモリ拡張](kgui32-expanded.md)を参照してください。
詳しくは[HDD単独起動](hdd-boot.md)と[HDD保存基盤](kgui32-hdd-workspace.md)。

- **Kuma** からシステム情報、設定、DOS、アプリ検索、最近使ったアプリ／文書、ウィンドウ切替、再起動を開けます。対応HDDにアプリ履歴、Workの文書履歴、固定、ウィンドウ配置を保存します。「固定」または Ctrl+P で文書を4件まで固定できます。「除外」またはDeleteで履歴を個別に消し、文書は媒体に残します。FilesでWorkの文書や親フォルダを移動・改名すると、履歴のパスと固定を引き継ぎます。読取専用ドライブの文書履歴は起動中に保持します。
- Alt+Tab（PC-98のGRPH+Tab）と一覧のタップで切り替えます。Alt+矢印で左右への配置、最大化・復元ができ、Alt+F4で閉じます。再起動時は未保存のアプリを順に確認します。
- Filesの **Drives** でドライブパネルを開き、Work・A:・認識済みの対応HDDを選びます。ここでシステムファイルの表示も切り替えられます。パンくずはタップまたはTabとEnterで移動できます。Workの **TMP** ではサブフォルダを移動し、最大1 MiBのShift-JIS TXTやBMPを読み取り専用で確認できます。TXTはPage Up／Downでページ送りし、Ctrl+Fまたは「検索」で文字列を探せます。**Recover** はTMPフォルダ全体を別名で復旧します。
- EditorとImagesは共通ダイアログでドライブやフォルダを移動でき、Work内のサブフォルダに保存できます。ImagesのCtrl+C／Ctrl+Vは、同じKGUI32セッションのウィンドウ間で最大128×128の画像を共有します。
- Editor と Images では、メニューの「別のウィンドウで開く」（Ctrl+Shift+O）から TXT／BMP を選びます。Editor は「ツール」からも開けます。元の文書に未保存の変更があっても保持し、ウィンドウごとに編集・保存・取り消しができます。通常の Ctrl+O は現在の文書を切り替えます。
- Files では、一覧の行を長押しまたは右クリックすると、その項目の名前と操作が表示されます。キー操作は選択後に Ctrl+Y、上下キー、Enter です。プロパティで種類・サイズ・更新日時・DOS属性を確認できます。Work の書き込み可能な項目では名前変更・コピー・削除も選べます。「次へ」で続きの操作を表示し、Esc で閉じます。削除は確認後にごみ箱へ移します。
- EditorとImagesの「名前を付けて保存」と保存確認は、編集中の内容を表示したまま別ウィンドウで操作できます。EditorのIME候補はポップアップに表示します。外側をタップすると、入力中の読みを保持して候補一覧を閉じます。
- Settingsの **Desktop preferences** でコントラスト、日英、IMEの既定値、文字サイズを保存できます。大きい文字はFiles、Calculatorの結果、Calendar、Imagesのファイル名、ユーザー辞書にも適用します。Calculator・Clock・Calendar・ユーザー辞書の操作は Tab／Shift+Tab とEnterに対応します。上部バーのFD・HDDは、ファイルブローカー経由の操作を表示します。
- ImagesとKDESKの画像ウィンドウは、Ctrl+B／Ctrl+Jまたはメニューの操作で、対応HDDの `WORK/KGCLIP.BMP` を共有します。最大256×192のRGB565相当の色を保持します。KGUI32のEditorは Ctrl+Shift+B／Ctrl+Shift+J、KDESKのText Editorは Ctrl+B／Ctrl+Jで、`WORK/KGTEXT.TXT` に最大1,024バイトのShift-JIS文字列を共有します。
- **Desktop preferences → Desktop and startup** で壁紙、JIS／USの記号配列、相対マウス速度、日付・時刻形式、起動時のアプリを選べます。壁紙はグラデーション・単色・格子からタップまたは左右キーで1つだけ選びます。キー配列と時刻形式はスイッチで切り替えます。「設定を適用」でWorkに保存されます。スマホのタップ位置はマウス速度にかかわらず画面座標に対応します。
- 上部バーにフォーカス中のEditor／ユーザー辞書のIME状態、XMSの空き容量、webnp2の音量（ミュート時0%、通常時100%）を表示します。同じアプリは下部バーのボタン1個にまとまり、タップするたびにウィンドウが切り替わります。
- 保存・コピーの結果は画面下に通知します。Filesのコピー・TXT復旧プレビューとImagesの大きいBMP読込・保存は、中止ボタンまたはEscで取り消せます。PEGCとCirrusのCIは、HDD起動・描画・入力応答の計測値を `performance.json` に出力します。
- KGUI32のFDに収録する `KDESK.TXT` は互換起動と主要操作の早見表です。完全版は起動HDDとKDESK起動FDに収録しています。
- FDの作業領域を確保するため、`KRESCHK.COM`・`K32MEM.EXE`・`K32CPU.COM`・`K386TEST.COM`・`XARRAY.EXE` は起動HDDとK386配布版に収録しています。ローダー診断用の `BADABI.EXE`・`BADENT.EXE`・`BADELF.EXE`・`BADOVR.EXE`・`BADSIZE.EXE`・`BADPTR32.EXE` も同じ媒体で利用できます。
- 大きい文字はDOS端末のテキスト表示とアプリメニューにも反映します。DOS端末ではCtrl+Tabで操作ボタンに入り、Tab／Shift+TabとEnterで操作します。Escで端末の入力に戻ります。
- Welcome のアイコンと名前はボタン全体をタップできます。上段の「アプリを探す」（Ctrl+K）と「メモ」（F4）も直接開けます。
- F2 で Welcome の電卓に選択を移し、矢印でアプリを選びます。選択中のボタンには左端に縦線が付きます。Enter または空白で起動、Esc で選択を解除してウィンドウ移動に戻ります。
- Kuma メニューや検索は右上の × で閉じます。「次へ」は最終ページから先頭へ戻ります。Tab／Shift+Tab で項目を順に選べます。
- **New DOS 1 / 2** で空き枠にKSHを起動。既存ウィンドウは復元。
- DOSウィンドウのRun（Ctrl+L）でコマンドを入力しEnter。実行中のルートは先にEnd。
  例: `COUNT32.EXE 1`、`VIEW32.EXE VIEWDATA.TXT`。Escで入力を取り消し。
- Stop（Ctrl+P）、Resume（Ctrl+R）、End（Ctrl+E）、Again（直前の成功したルートを再起動）。
- 最小化しても処理を継続。下部タスクバーで復元。閉じる操作は所有するセッションを終了。
- DOSウィンドウ右下のグリップでサイズ変更。下部Left/Right/Up/Downで画面をスクロール。
- キーはフォーカス先だけに転送。通常のQ/T/Sもアプリへ届きます。SDK1のTab、Ctrl+L/P/R/Eは予約。FilesのTabはアプリ内移動。
- F10 / Exit to DOSでGUI全体を終了。組み込みウィンドウではEsc/Qも終了。
  DOSで`KDESK`を入力すれば従来GUIを起動可能。

80×25文字の画面を保持し、ウィンドウ内にはその一部を表示します。入力時はカーソル位置を
追従します。表示はASCII・8×16で、PEGCでは一部の行・列をスクロールして操作します。
アプリ枠は既存の2本、GUI専用枠は別に維持します。DOSシェル2本、DOSとPM32、PM32同士を
組み合わせられます。初版GUI SDKの電卓・時計も起動できます。詳細は[kgui32-client-sdk.md](kgui32-client-sdk.md)。

SystemのTest CPU（T）は2つのCOUNT32診断タスクを起動します。既存の実行枠が使用中なら
開始を拒否します。System Stop（S）はこのローダーが所有する対話セッションも終了します。
別の所有者のタスクは表示だけが可能で、入力・停止・終了・置換は拒否します。

## HDDのアプリ登録と関連付け

配布用FDと組み合わせるアプリHDD、単独起動HDDの両方に `APPS/KGAPPS.DAT` が入ります。
起動時に登録表を読み、アプリ名（日英）、アイコン、コマンド、対応形式を使います。
Kuma → 管理（Ctrl+Shift+K の後に A）で全登録アプリを起動・ピン留めできます。
「ようこそ」には最初の追加枠も表示します。Ctrl+K では英語名またはコマンドで全枠を検索できます。
「管理」の TXT／BMP をタップするか左右キーで切り替え、アプリ名をタップするか Enter で既定にします。
同じアプリを再選択すると解除します。ピン留めと既定の設定は書き込み可能な作業用HDDに保存します。
Files の「Open app」や最近使った文書では、TXT／BMP を開けるアプリが1つなら直接起動し、
複数なら既定のアプリで開きます。既定がない場合は「アプリを選択」でタップまたは上下キーと Enter で選びます。Esc で取り消せます。

配布版は標準11枠です。追加9枠を含む最大20枠で、履歴は直近12件です。履歴・ピン留め・既定の設定を引き継ぐには登録順を保ってください。
追加枠には、起動できるEXEをあらかじめ用意します。登録表がない旧HDD、FD単独、
破損した登録表では組み込みの一覧を使用します。配布HDDを直接編集せず、複製を使ってください。
[登録表の作成方法と形式](https://github.com/kumakumapon/MS-DOS/blob/main/tools/kgui32/APP-REGISTRY.md)

## 通知センター

上部バーの「!」と未読件数をタップするか Ctrl+Shift+K の後に N を押すと、
起動中の最新12件が表示されます。行をタップするか Enter で既読にし、「削除」または D で1件ずつ消せます。
通知の一時表示が消えても履歴に残り、再起動すると消えます。

## 構成・責務

| モジュール | 実行場所と役割 |
| --- | --- |
| KGUI32.EXE | CPL3/32bit。画面合成、ダメージ領域、フォント、カーソル、座標・入力判定。 |
| KGUILDR.EXE | 専用DOS割り当て。検証付き描画・入力API、XMS・ページテーブル・終了処理。 |
| 共通host-engine.S | 既存K32HOSTと共有する386モード移行、IRQ0による実行中断、CPU復帰処理。 |
| K32HOST/K386 | 既存のPM32/V86アプリ2枠。GUI専用枠とは別のCPU状態・アドレス空間。 |
| WebNP2/NP2kai | PC-98 CPU、メモリ、マウス、PEGC/Cirrusのハードウェアエミュレーション。 |

GUIは専用4 MiBのXMS領域・GDT/IDT/TSS・スタック・ページテーブルを持ちます。
低位メモリは監督者専用、コード/引数ページは読み取り専用、スタックには未割り当て
ガードページを設けます。GUI用feature bit 16とシステムコール64〜72は専用ローダー
だけが受理し、通常のK32RUN/K32HOSTはGUIパッケージを拒否します。

描画は、検証したダメージ矩形を32 KiBの専用中間バッファ経由で既存ネイティブドライバへ
転送します。1ピクセルごとのトラップや、ユーザーへのVRAM/I/O直接公開はありません。
DOS呼び出しとアプリのスケジュールは実モードへ戻った安全な境界で直列に実行します。
イベントキューは32件で移動をまとめ、あふれを計数し、最終ボタン解放を取り込みます。

GUIの正常終了・ページフォールト・無限ループの強制終了では、自分が起動した世代の
アプリと、描画/フォント/パレット/XMS/通常メモリを回収します。既存所有者には
終了要求を送りません。A:ルートの閲覧は読み取り専用、Editorの保存は検証済みWork内に限定します。

これはGUI専用の保護モードクライアントと実モード管理層による最初の基盤です。
常時プロテクトモードで動く新カーネルやWindows互換環境ではありません。

## ビルド・同期

`scripts/prepare-msdos4-cpanel-ci.sh`はMS-DOSの完全なコミットSHAを取得し、通常版と
KDESK/386を生成後、`scripts/update-kgui32.py`で専用イメージを追加生成します。
専用manifestにはネイティブSHA、元KDESKイメージと新イメージのSHA-256、各ファイルの
ハッシュを記録します。通常版のバイナリ・ライセンスを引き継ぎ、AUTOEXECを
`K386.EXE → K32HOST.EXE → KGUILDR.EXE`に変更します。HDD単独起動は専用IO.SYSへ
HDDドライバを組み込み、FD＋データHDD構成ではCONFIGから読み込みます。
同梱THDも専用manifestのSHA-256で管理します。

```
bash scripts/prepare-msdos4-cpanel-ci.sh
npm ci
npm test
npm run build
```

ブラウザE2EはGitHub Actionsで実行します。`Bundled PC-98 DOS disks`がGUI・セッション・
部品・Editor・保存を、専用ワークフローがHDD起動・Files連携・復旧・V86 HDDを検証します。
このチャットではpreviewサーバーを起動しません。

生成画像・manifest・ライセンス出力はPages/CI成果物とし、生成済みイメージをコミット
しません。MS-DOS側をマージしてmain CI成功を確認してからWebNP2側をマージします。
SHA固定により未完了のネイティブ変更が別バージョンへ置き換わることを防ぎます。

## 検証と残る段階

PlaywrightはGUIの実CPUフレーム、CR3/物理メモリ、CPUが取得したアプリRAMの状態、
ページ保護、描画ピクセル、キー/マウス操作、バックグラウンドカウンタを検査します。
正常終了・不正API・実際の#PF・IRQ0で中断する無限ループ・4 MiBでの割り当て拒否を
検証し、最後に従来KDESKの電卓を操作して全FAT12のハッシュ一致を確認します。
`KGPROOF.COM`は生きたDOS親から4回GUIをEXECし、事前に起動した2アプリの世代・
ページテーブル・ヒープが残り、通常/XMS空き量が戻ることも検査します。
セッションE2EではKSH×2、KSH/COUNTER＋COUNT32、VIEW32＋COUNT32の入力分離、
非アクティブ実行、停止・再開・最小化、実ファイル読み取り、起動失敗、#PFと再起動を検証します。
CIはPEGC/Cirrusの専用E2Eを実施し、既存のKDESK/K386テストも維持します。

通常の起動は[HDD単独起動](hdd-boot.md)です。起動メニューにはFD互換起動も残しています。

実装済みの対象はWelcome/Systemと2つのDOS/PM32混在ウィンドウ、GUI SDK4、電卓・時計、
A:ルート／Workを閲覧するFiles、Shift-JISエディタとHDD/FDのWork保存です。
[Files／Editor連携](kgui32-files-editor.md)で選択文書を編集できます。部品・一覧・TXTプレビューは[kgui32-browser.md](kgui32-browser.md)、編集/保存は[kgui32-save.md](kgui32-save.md)を参照。
独立Editor間のクリップボードとUndo/Redoは[GUI SDK3](kgui32-editor.md)、検索・置換、
Shift選択、改行形式、表示拡大とTMP/BAKの明示的復旧は[復旧・Editor操作](kgui32-recovery-editor.md)、
DOSアプリの検証済みHDD読み取りは[V86 HDD](v86-hdd-readonly.md)を参照してください。
ホストのクリップボードは操作しません。
[日本語表示・Shift-JIS読書](kgui32-japanese.md)にも対応します。
Editorのかな／ローマ字IME・変換候補にも対応します。
[DOS端末の日本語・文字属性](kgui32-terminal.md)はPC-98の文字／属性両面を描画します。
文節解析・学習辞書、直接GDCを操作する
外部グラフィックアプリの仮想化、共有ディスク書き込み、実行枠の拡大は後続段階です。
従来KDESKの既存機能も引き続き利用できます。
ネイティブ設計はMS-DOSの`tools/kgui32/README.md`と`SESSIONS.md`を参照してください。
