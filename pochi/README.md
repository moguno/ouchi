# pochi.local

ouchi.local に同梱する簡易監視プログラム。ouchi 本体は台帳とステータスの
受け口だけを持ち、「何をどうチェックするか」は pochi の責任、という分離
（2026-12-05 確定設計）に基づく。pochi は何も管理しない実行役で、
永続化するのは SSH 鍵ペアと OS→アイコン対応表（`os-icons.yaml`）だけ。

## 監視の方法（デバイスごとに上から順番に実施）

1. **Prometheus Node Exporter** — `GET /api/monitoring/targets` の `info`
   （情報取得IFの IP のみ）に対して、pochi 側の知識である Node Exporter
   （`:9100/metrics`）から CPU使用率・メモリ使用量・ディスク使用量
   （マウントごと）を取得する。
2. **SSH** — Exporter が使えない場合、対象の `ouchi` ユーザーへ pochi の
   公開鍵で接続し、`/proc` と `df` から同じ情報を読み取る（加えて
   `/sys/bus/usb/devices/` から USB デバイス名（メーカー名＋製品名）、
   `/sys/block/` からストレージの型番も読む）。
3. **ping** — 上記で情報が入手できない場合に限り、死活だけを確認する
   （ping は最低のフォールバック）。

正常に情報が入手できた時点で以降の方法は実施しない。使用率 85% 以上 =
warning、95% 以上 = err。Exporter / SSH でアクセスできたデバイスは
生きているものとして扱い、そのインターフェースの到達性報告
（`PUT /api/interfaces/:id/monitoring`）は ping なしで healthy にする。
情報が取れず ping にも応答がなければ到達不能（err）。
結果は構造化 properties で報告するが、稼働系（CPU・メモリ・ディスク）は
`PUT /api/devices/:id/status`、静的情報（OS・型番等）は
`PUT /api/devices/:id/spec` と、I/F を分けて送る（2026-12-06 決定）。
デバイスのカードに出るのは status のみで、spec は詳細ビュー側の情報。

対象リストは毎周期 ouchi から取得し直すため、台帳の変更に自動で追随する。
報告が止まれば ouchi 側のタイムアウト（status_timeout_seconds）で検出される。
成功した方式と CPU カウンタの前回値はメモリにしか持たない
（exporter 方式の初回周期だけ CPU 使用率は報告されない）。

## 報告する項目

取れなかった項目はキーごと省く。

### status（稼働系）— `PUT /api/devices/:id/status`、毎周期

| キー | 型 | 取得元（Exporter / SSH） |
|---|---|---|
| `CPU` / `Memory` | range | 使用率（従来どおり） |
| `Disks` | map（マウントポイント→range-int） | 使用量（従来どおり） |

### spec（静的情報）— `PUT /api/devices/:id/spec`、毎周期

| キー | 型 | 取得元（Exporter / SSH） |
|---|---|---|
| `OS` | long-string（アイコン付き） | `node_os_info` の pretty_name / `/etc/os-release` の PRETTY_NAME |
| `Kernel` | long-string | `node_uname_info` の release / `uname -r` |
| `CPU model` | long-string | `node_cpu_info` の model_name / `/proc/cpuinfo` の model name（ARM は Model / Hardware） |
| `Cores` | int | （パッケージ, コア）の組の数 / `/proc/cpuinfo` の physical id・core id（取れない環境では省く） |
| `Threads` | int | `node_cpu_seconds_total` の cpu ラベル数 / `nproc` |
| `Board` | long-string | （Exporter では取得元なし） / `/proc/device-tree/model` のボード名（device-tree が無い環境では省く） |
| `USB` | array（long-string の並び） | （Exporter では取得元なし） / `/sys/bus/usb/devices/` の「メーカー名 製品名」の連結（メーカー名が無ければ製品名のみ。空名とルートハブは除く。同じ製品はそのまま複数回並ぶ） |
| `Storage` | map（デバイス名→long-string） | （Exporter では取得元なし） / `/sys/block/<dev>/device/model` の型番（SATA・NVMe。無い場合は MMC/SD の `device/name` に倒す。空・16進IDのような名前でない値・loop/ram は除く） |

spec は status と同じ周期で毎回送る。ouchi 側の spec はメモリ内保持で、
ouchi が再起動すると消えてしまう。送信タイミングの管理（変更検知や
再送間隔）を持たず、情報取得に成功した周期では必ず送ることで、再起動後も
次の周期で自動的に復旧する単純な方式にした。送信が失敗（404・400・
通信エラー）したらログに残すだけで、次の周期でまた送る。spec の成否は
status 報告や到達性報告に影響しない。取れたキーが0件のときは送らない。

`Board` は CPU model とは別キーにする。SSH 経路は x86 でも使う汎用経路
なので、ボード名を CPU model と読み替えるような ARM 特化の解釈は混ぜない。

文字列は ouchi の上限に合わせて100文字で切り詰める。long-string は
string と同ルールで、ステータスビューでの表示だけ最大2行に折り返される
（OS 名・CPU 型番のような長い事実向け）。

## OS アイコンの対応表（os-icons.yaml）

`OS` の表示名の横に出すアイコンは、OS の ID（os-release の ID /
`node_os_info` の id）→ アイコン識別子の対応表で決まる。対応表は
データ領域（`POCHI_DATA_DIR`）の `os-icons.yaml` にあり、ユーザーが
編集できる。

- 初回起動時にファイルがなければ、主なディストリビューションを収めた
  既定表をコメント付きで書き出す。以降は既存ファイルを上書きしない
- 形式は1行1対応の `ID: iconify:<prefix>:<name>`（`#` コメント・空行可）
  のフラットマップのみ
- 毎周期読み直すので、編集は再起動なしで反映される。解釈できない行が
  あると既定表に倒れ、ログに警告が出る
- 対応表に無い OS はアイコンなしで報告される

## 静的ページ

pochi は静的ページを1枚だけ公開する（稼働中表示のような動的要素はない）:
監視の方法の提示、デバイスの初期設定の案内、SSH 公開鍵の表示と
ダウンロード（`/pochi.pub`）。設定や管理の機能は置かない。

## 対象ホスト側の用意（いずれか1つ＋ping）

- Node Exporter をインストールする（`:9100/metrics` を pochi のホストから
  読めるように。認証なし。ファイアウォールで送信元を絞るのが前提）、または
- `ouchi` ユーザーを作成し、pochi の公開鍵（静的ページから入手）を
  登録する。
- ping を受け入れるようにファイアウォールを調整する。

## 設定（環境変数）

| 変数 | 既定値 | 意味 |
|---|---|---|
| `OUCHI_URL` | `http://ouchi-portal:3000` | ouchi の API ベース URL |
| `POCHI_INTERVAL_SECONDS` | `60` | ポーリング周期（秒） |
| `POCHI_EXPORTER_PORT` | `9100` | Node Exporter のポート（pochi 側の知識） |
| `POCHI_EXPORTER_PATH` | `/metrics` | Node Exporter のパス |
| `POCHI_EXPORTER_TIMEOUT_MS` | `5000` | exporter 取得タイムアウト |
| `POCHI_SSH_TIMEOUT_MS` | `15000` | SSH 接続タイムアウト |
| `POCHI_SSH_USER` | `ouchi` | SSH の接続ユーザー（設計上 ouchi 固定） |
| `POCHI_DATA_DIR` | `data` | SSH 鍵ペア・known_hosts・os-icons.yaml の置き場 |
| `POCHI_WEB_PORT` | `8080` | 静的ページのポート（`0` で無効） |
| `POCHI_PING_COUNT` | `3` | 1回の到達性チェックの ping 回数 |
| `POCHI_WARN_PERCENT` | `85` | warning になる使用率（%） |
| `POCHI_ERR_PERCENT` | `95` | err になる使用率（%） |
| `POCHI_CONCURRENCY` | `5` | 同時チェック数 |

## 動かし方

本体の compose に profile 付きで統合されている（通常の
`docker compose up -d` では起動しない、オプトイン）:

```sh
docker compose --profile pochi up -d
```

静的ページはホストの `:8091`（`POCHI_WEB_HOST_PORT` で変更可）に公開され、
鍵ペアは名前付きボリューム `ouchi-pochi-data` に保持される。

単体では `npm start`（Node 22 以上、依存パッケージなし。ただし到達性
チェックには `ping` コマンドと CAP_NET_RAW、SSH 方式には `ssh` /
`ssh-keygen` が要る）。

## テスト

```sh
npm test   # node --test、依存なし
```
