# ouchi.local 技術リファレンス

利用者向けの案内は [README](../README.md) を、pochi の仕様は
[pochi の README](../pochi/README.md) を見てください。ここは構成・
REST API・MCP・YAML 形式などの技術情報です。

## 構成

- `src/portal/`: 表示・編集 UI、API クライアント、共有型・検証
- `server/`: Hono API、SQLite リポジトリ、SPA 静的配信
- `mcp/`: REST API 上に載る MCP サーバー、地図テキスト、MCP ツール
- `pochi/`: 同梱の監視プログラム（[pochi の README](../pochi/README.md)）
- `contract-v1/`: 台帳スキーマ、シード、起動時移行、検証スクリプト
- `docs/design-notes.md`: 設計上の決定事項と未決事項（開発者向け）
- `data/ouchi.sqlite`: 台帳 DB（Git 管理外。Docker ではボリューム内）

API は `node:sqlite` を使うためネイティブ npm モジュールが不要です。
Node.js 22 以降を想定しています。

## データモデル

台帳の階層は **プロジェクト → ネットワーク → デバイス → サービス** です。

- **プロジェクト**: ouchi 全体を切り替える単位。識別子である「名前」と
  表示用の「タイトル」は別値で、色は作成時に名前のハッシュで決まります。
  新規インストール時は、空のデフォルトプロジェクト（チュートリアル付き）と
  サンプル台帳のプロジェクトができます
- **デバイス**: 物理マシン、VM、ネットワーク機器のほか、インターフェースを
  持たない SaaS の疑似デバイスも登録できます。種別の表示名は
  ネットワーク機器／物理マシン／VM／SaaS です
- **インターフェース**: デバイスの接続点。ネットワークは最大1つ、IP は
  最大1つ（IP のないものは NULL）。関係はデバイス同士ではなく
  インターフェース同士を結びます（サービスを端点にすることもできます）
- **サービス**: デバイスにぶら下がる Web 画面や DB など。名前は必須で、
  重複もできます
- **関係**: 関係名（名前と色のカテゴリー）と、始点／終点の
  インターフェース、両端の自由文ラベル、宛先ポート＋プロトコル
  （tcp／udp、両方セットか両方未指定）を持ちます
- 一意性が要るのはネットワーク名・ホスト名・関係名だけです
- 全エンティティに自由なメモ欄（properties）があります

DB の移行は起動時に自動適用されます（移行番号 033 まで）。
旧イメージで新しい DB を開く巻き戻しは想定していません。

## 起動

開発時は API と Vite を別プロセスで起動します。

```bash
npm install
npm run dev:api
npm run dev
```

Vite は `/api` を `http://127.0.0.1:3000` へプロキシします。

本番相当の単一プロセスでは、SPA と API を同じ Hono サーバーから配信します。

```bash
npm run build
npm start
```

| 変数 | 既定値 |
| --- | --- |
| `PORT` | `3000` |
| `HOST` | `0.0.0.0` |
| `OUCHI_DB_PATH` | `data/ouchi.sqlite` |

バックアップは稼働中に `sqlite3 .backup` を使ってください。

## Docker

GHCR でマルチアーキイメージ（linux/amd64 / linux/arm64）を公開しています。
このリポジトリの `compose.yaml` を取得して起動するだけです。

```bash
docker compose up -d
```

ポータルは `http://<ホスト>:3000`、MCP は別サービスとして
`http://<ホスト>:3333/mcp` を公開します。台帳は `ouchi-data` ボリューム
（`/app/data`）に保存されます。監視プログラム pochi は profile 付きの
任意サービスです（`docker compose --profile pochi up -d`）。

## 画面とビュー

ポータルはハッシュ URL で画面を切り替えます（`?project=` でプロジェクト指定）。

- **地図**（ポータル）: ネットワークごとにカードとタイルが並び、関係が線で
  描かれます。カードやタイルを選ぶと関係先だけが浮かび上がります
- **ランチャー**: サービスへのリンク集
- **メモ**: 全エンティティのメモをツリー表示・検索・編集
- **ステータス**: 監視報告のカード一覧と詳細ポップアップ（後述）
- **IPアドレス管理**: ネットワークごとのアドレス使用状況を階層マップで表示。
  DHCP 範囲はネットワークの属性として持ち、空き計算から除きます
- **管理**: ネットワーク／デバイス／サービス／関係の CRUD と、タブ式の
  設定ダイアログ（共通設定／監視／ユーティリティ／プラグイン）

サービスのリンク種類は なし／Web／SSH／RDP です。スキームが「なし」の
サービスはタイル表示だけで、クリックしても遷移しません。

### アイコン

サービスやデバイスのアイコンは Iconify の参照（`iconify:<prefix>:<name>`）で
持ちます。SVG 本体は同梱せず、ポータルが同梱のセルフホスト Iconify API
（`iconify/api`）を `/iconify/*` で中継して読みます（Pages デモだけ公開 API
を使います）。サイト全体の favicon はメインアイコンです。
出典とライセンスは [ICON_LICENSES](../ICON_LICENSES.md) を参照してください。

## 稼働ステータス（監視）

ouchi 本体は「チェックする側」ではなく、外部ツールからの報告の受け口です。

- 報告はメモリ内だけに保持し、DB には保存しません
- 報告が一定時間途絶えた報告対象は「タイムアウト」として扱います
  （既定 300 秒、管理画面の監視タブで変更可）
- 「監視する」かどうかはインターフェースとサービスごとに選べます
  （初期状態はオフ＝オプトイン）。オフの対象は判定から除外されます
- ポータルのカードには最も重い状態が吹き出しで出ます
  （異常＝赤、タイムアウト＝紫の「ステータス不明」、警告＝黄）
- ステータスビューの詳細ポップアップは節ごとに分かれ、各節は対応する
  報告だけを表示します（ヘルスチェック／リソース／ファイル／スペック）

### 報告 API

デバイスに紐づく定期監視の情報は3資源です（active／status／spec）。
ファイルは独立資源を持たず、status の file 値が参照だけを持ち、
内容は表示時に報告プラグインから取得します（下記）。

| メソッド・パス | 役割 |
| --- | --- |
| `PUT /api/devices/:id/status` | デバイスの稼働系（CPU・メモリ・ディスク・温度・ファン等）を報告 |
| `PUT /api/devices/:id/active` | デバイスの到達確認を報告（到達できたかの真偽値 `active` と任意の `message` のみ。ステータスとは別口） |
| `PUT /api/devices/:id/spec` | デバイスの属性（構成・識別情報。Machine/Hostname もここ）を報告 |
| `PUT /api/services/:id/status` | サービスの状態を報告 |
| `GET /api/status` | 全対象の最新報告と集約状態 |
| `GET /api/monitoring/targets` | 監視対象の一覧（報告先テンプレート付き、version 4） |

status の本体は事実のみ（`description` と `properties`）で、レベルも
吹き出し文も持ちません。深刻度は各プロパティに付ける `alarm`
（`level` は warning 以上、`message` は100文字以内）で宣言します。
`alarm` はトップレベルのキーにだけ付けられ、map 型でも要素ごとでは
なくキー全体に付けます。読み出し時のレベルはアラーム群の最悪値から
導出されます（アラームが無ければ healthy）。

デバイスの集約レベルは status と active の実効レベルの最悪値です。
吹き出しの優先順位は別に決まっていて、①タイムアウト（紫・固定表示、
アラーム循環は止まる）→ ②到達不可（active）→ ③ステータスアラームの
循環表示（3秒周期、色は最悪レベル）の順です。詳細ポップアップでは
循環させず、全アラームを警報帯に列挙します。

監視と情報取得は分離されています。到達性はデバイス単位で扱い
（インターフェースごとの死活監視はサポートしません）、
機器の情報は「管理インターフェース」（デバイスに1つ）経由で扱います。

### 構造化プロパティ

status／spec の `properties` は型明示の構造化値です。

| 型 | 意味 |
| --- | --- |
| `string` / `long-string` | 文字列（long-string は表示時に最大2行まで折り返し）。`icon` 属性でアイコンを付けられます |
| `int` / `double` | 数値 |
| `range-int` / `range-double` | 上限付きの値（使用率などのゲージ表示） |
| `timestamp` | ISO 文字列の時刻 |
| `duration` | 秒数の期間 |
| `file` | 報告されたファイルへの参照（`name`／`path` の複合種別で、スカラーではありません）。置けるのはトップレベルと `array` の要素だけで、`map` の値には置けません。`path` はコールバックパス（`/file/<デバイスID>/<実パス>`）で、デバイスIDは報告先と一致しなければなりません。本文は報告に乗りません。報告プラグインが status 本体の `pluginId` で名乗り、ouchi は報告ごとに報告プラグインを記録します。ポータルはビューアを開くときに、そのプラグインが join で発表したポートへ現在のホスト名で接続し、`path` の内容（text/plain、消滅時は 404）を取得します。プラグインは自分が申告したパスにだけ応答します（許可リスト方式） |
| `logfile` | 報告されたログファイルへの参照。形は `file` と同じですが、報告側がログ特化の扱い（末尾だけを返す等）をするものを型で伝えます。`path` は `/log/<デバイスID>/<実パス>` で、型と接頭辞が食い違う宣言は 400 です。ポータルのビューアは `logfile` をテーリング表示します（開いた直後から末尾へ追従し、3秒ごとに取り直す。上スクロールかトグルで停止） |
| `map` | ラベル付きのスカラーの集合（最大16件） |
| `array` | ラベルなしの値の並び（最大16件） |

旧来の単なる文字列値は受け付けません（HTTP 400）。
各プロパティは任意フィールド `important`（boolean、既定 false）を
持てます。ステータスビューでどのキーをデバイスのカードに出すかは、
報告側が `important` を立てたキーで決まります（報告順に表示）。
詳細ポップアップはフラグと無関係に全キーを表示します。

## プラグイン基盤（メールスロット）

ouchi は、同じホストに同居するプラグインとイベントで連携できます。
ブローカーは置かず、各プラグインが持つ受け口（メールスロット）へ
ouchi が HTTP POST でイベントを投函する方式です。

- ouchi 内部のイベント API（`server/eventApi.ts`）が正で、発行と購読は
  その口を通します。タイミング源は ouchi 内部に固定し、メールスロットへの
  輸送（`server/plugins.ts`）と、受けたイベントへの反応は API の裏側に分離します
- **登録は GUI の儀式**です。管理画面の「プラグイン」タブでプラグインの
  ベース URL（スキーム＋ホスト＋ポートまででよい）を
  登録／解除します（登録は DB に残ります、移行 033）。ouchi は登録された
  プラグインだけを知ります。プラグインは ouchi と同じホストに同居する
  ものだけが対象で、リモートプラグインは扱いません
- **接続イベント**は登録時と手動送信のときだけ投函します（起動時には
  送りません）。API ベース URL を含みます
- **tick** は5秒ごとに投函します。ouchi の起動 ID と連番を含み、
  プラグインは起動 ID の変化で ouchi の再起動（再接続）を判定し、
  連番の欠けでイベントの欠落を検知できます。イベントの欠落は許容し、
  再送や到達保証はしません
- **プラグイン → ouchi** は非対称です。ouchi にメールスロットは設けず、
  プラグインは今ある API（status／active／spec／targets 等）を使います。
  プラグイン発のイベント（参入など）は、tick への HTTP 応答ボディに
  相乗りして届きます。投函への応答で情報を返すのは、この相乗りだけです
- **参入イベント**でプラグインが名前・説明・設定画面のポート＋パスを
  知らせると、管理画面のカードが埋まります。設定画面へのボタンは、
  発表されたポート＋パスから、ポータルが現在のホスト名で URL を組み立てます
- **お知らせ（notify）**: プラグインが tick 応答に `notify` イベント
  （kind／requestId／message）を相乗りさせると、message を含むものは
  お知らせとしてメモリ内に貯まり（直近50件）、ポータルがスナックバーで
  表示します
- **アクション**: プラグインは参入イベントで、自分が提供するアクション
  （ボタン／メニュー、パラメータ宣言つき）を宣言できます（移行 034、
  プラグイン情報と一緒に全量置き換え）。ポータルがプラグインカードに
  描画し、押されるとアクションイベントがそのプラグインだけへ投函
  されます。文脈としてアクティブプロジェクトの ID が常に付き、
  パラメータは宣言に照らして検証されます。結果は notify で戻ります。
  コミットのような操作は、この仕組みで各プラグインが用意します

管理 API:

| メソッド・パス | 役割 |
| --- | --- |
| `GET /api/plugins` | 登録済みプラグインの一覧 |
| `POST /api/plugins` | ベース URL を登録（重複は 409、不正な URL は 400） |
| `DELETE /api/plugins/:id` | 登録を解除 |
| `POST /api/plugins/:id/connect` | 接続イベントを手動で投函 |
| `POST /api/plugins/:id/actions/:actionId` | 宣言済みアクションを発火（結果はお知らせで戻る） |
| `GET /api/notices` | プラグインのお知らせ（`?since=<id>` で未読分のみ） |

同梱の pochi がこの基盤の最初のプラグインです。

## MCP サーバー

AI エージェント（Claude など）を接続すると、台帳の構成を「地図」として
AI に渡せます。MCP は公式 `@modelcontextprotocol/sdk` のサーバー／
Streamable HTTP トランスポートを使い、REST API の薄いクライアントとして
動作します。ドメイン検証は REST 側だけにあります。MCP には認証を
設けていません。**LAN 内利用だけを前提とし、ポート `3333` を WAN や
インターネットへ公開しないでください。**

| 変数 | 既定値 | 用途 |
| --- | --- | --- |
| `MCP_HOST` | `0.0.0.0` | 待ち受けるホスト |
| `MCP_PORT` | `3333` | MCP の待受ポート |
| `OUCHI_REST_URL` | `http://127.0.0.1:3000` | REST API のベース URL |

接続先は `http://<LAN IP>:3333/mcp` です。利用できるツールは次の系統です。

- 読み取り: `get_network_map`、`get_device_neighborhood`、
  `search_devices`、`search_services`、`resolve_service_url`
  （読み取り系は任意の `projectId` フィルタを受け付けます）
- 台帳 CRUD: `list/get/create/update/delete` の
  `network`、`device`、`interface`、`service`、`relation_name`、`relation`
- 関係: `get_device_relations`、`create_relation`、`update_relation`、
  `delete_relation`
- 一括転送: `export_ledger_yaml`、`import_ledger_yaml`

書き込みツールは REST の POST/PUT/DELETE をそのまま呼び、REST の検証エラー
（HTTP 400 の `{error, issues}`、削除時の 409）は MCP のエラーとして同じ内容を返します。
`export_ledger_yaml` は `project_id` が必須です。

## REST API

ベースパスは `/api` です。API の正となる定義は OpenAPI の二冊
（[openapi.yaml](openapi.yaml) が本体 API、
[openapi-plugin.yaml](openapi-plugin.yaml) がプラグイン向け API）で、
この節は概要です。

### API 規約（2026-12-08 是正で統一）

- **エラー応答は全て `{ "error": "要約文", "issues"?: [{ "path": "...", "message": "..." }] }`** です。検証エラーは要約文＋ `issues` を返します。
- ステータスコード: 作成・更新・削除の成功は 200（201 は使いません）。入力不正と不正な ID は 400、存在しないリソースは 404、一意性や使用中などの競合は 409。
- **検証は二系統**です。報告系（`PUT /api/devices/:id/status`、`PUT /api/devices/:id/active`、`PUT /api/devices/:id/spec`、`PUT /api/services/:id/status`）は厳格で、定義外のトップレベルフィールドが混入すると 400 です（報告の取り違えを防ぐため）。台帳 CRUD 系は `issues` 検証で、未知フィールドは無視します。
- `GET /api/monitoring/targets` の `report` テンプレート文字列（`"PUT /api/devices/{id}/status"` 等）は**契約として固定**です。利用者（pochi）が文字列のまま宛先解決に使うため、エンドポイントの改名は互換破壊として扱い、固定テストで守ります。
- `GET /api/export` は `?project=<id>` が必須です（省略時の暗黙デフォルトはありません）。

台帳 CRUD の中心は次のとおりです（監視系は前節）。

| メソッド・パス | 役割 |
| --- | --- |
| `GET /api/portal` | SPA 初期表示用スナップショット |
| `GET/POST /api/networks`、`GET/PUT/DELETE /api/networks/:id` | ネットワーク CRUD |
| `GET/POST /api/devices`、`GET/PUT/DELETE /api/devices/:id` | デバイス CRUD（削除は配下も一括） |
| `GET/POST /api/interfaces`、`GET/PUT/DELETE /api/interfaces/:id` | インターフェース CRUD |
| `GET/POST /api/services`、`GET/PUT/DELETE /api/services/:id` | サービス CRUD |
| `GET/POST /api/relation-names`、`GET/PUT/DELETE /api/relation-names/:id` | 関係名 CRUD（使用中は削除 409） |
| `GET/POST /api/relations`、`GET/PUT/DELETE /api/relations/:id` | 関係 CRUD |
| `GET /api/devices/:id/relations?depth=1` | 双方向の関係トラバース |
| `GET/PUT /api/settings` | 全体設定（タイトル、監視タイムアウト等） |
| `GET /api/export?project=<id>` | 台帳一式を YAML でダウンロード（project 必須） |
| `POST /api/import` | YAML を全件検証し、トランザクションで全置き換え |
| `GET /api/health` | ヘルスチェック |

デバイスとサービスのメモ（`properties`）はキー文字列→値文字列のマップで、
作成・更新で指定すると全量置換、省略すると既存値を保持します。

**平文の秘密情報は入力しないこと。** 値は SQLite に平文で保存され、
ouchi は暗号化も復号も行いません。

## YAML エクスポート／インポート

形式は `ouchi-ledger/21` です。参照は主キー ID で持ち、インポート時に
新しい ID へ再マッピングします（プロジェクトだけはヘッダーの名前で
識別します）。旧形式は段階変換で取り込めます。

`POST /api/import` は YAML 全体の形式、入力検証、自然キーの一意性、
参照、CIDR 内の IP を先に検証し、1件でも不正なら HTTP 400 と
`{error, issues}` を返して DB を変更しません。検証後はトランザクションで
台帳を全置き換えします。

## GitHub Pages 向け YAML デモ

`npm run build:pages` は静的なデモを `pages-dist/` へ出力します。
`main` への push 時は `.github/workflows/pages.yml` が自動配備します。
公開 URL は https://moguno.github.io/ouchi/ です。
デモは架空のサンプル台帳で動き、管理画面は開けますが保存はできません。

## テストとビルド

```bash
npm run typecheck
npm test
npm run build
```

## ライセンス

本プロジェクトは [Apache License 2.0](../LICENSE) の下で提供されます。
