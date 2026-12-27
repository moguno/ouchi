# openwrt.local — OpenWrt リース観測プラグイン

OpenWrt ルーターの DHCP リース表（`/tmp/dhcp.leases`、dnsmasq 管理）を
SSH で読み、探索かけら（インターフェースかけら）として
ouchi.local へ報告するプラグインです。「探索」画面で
MAC・ベンダー名が見えるようになります。

リースは機器の生存を意味しない（期限内でも電源が落ちていることが
ある）ため、IPAM の応答中表示（pochi のスイープ観測のみから導出）
には使われません。静的 IP の機器はリースに載らないので、観測対象は
DHCP クライアントのみです。リースのホスト名はかけらに載せません
（2026-12-27 の active-macs 廃止に伴う喪失）。

## 動き

- 60秒周期でルーターへ SSH し、リース表を読みます。期限切れ行と
  解釈できない行は除外し、対象ネットワークの CIDR 外のリースも
  除外します（報告全体が弾かれるのを防ぐため）
- 対象ネットワークのプロジェクトへ
  `PUT /api/projects/:id/discovery` で
  `{pluginId, ttlSeconds: 300, networks: [], interfaces: [{ip, mac, route: []}], services: []}`
  を全量置き換えで報告します
- 対象ネットワークは設定画面で選びます。未選択の間は報告しません
- 資格情報は専用鍵のみです。初回起動時に ed25519 鍵ペアを
  データボリュームへ生成し、鍵認証だけを使います
  （パスワード認証へは落ちません）。known_hosts は同じ
  ボリュームに置き、初回接続時に受け入れる TOFU 方式です
- 基本設定（OpenWrtのIPアドレス・対象ネットワーク）はプラグイン自身の
  ボリュームに `settings.json` として保存し、台帳には入れません

## 起動

依存はありません（Node >= 22、システムの `ssh` / `ssh-keygen` を
使います）。ouchi 本体には同梱していない参考実装です。単体で
起動してください（Dockerfile もあります）。

```sh
npm start          # 既定で :8093
# OPENWRT_WEB_PORT=8093 OPENWRT_SETTINGS_PORT=8093 \
#   OPENWRT_DATA_DIR=./data OUCHI_URL=http://localhost:3000 npm start
```

起動したら、ouchi の管理画面「プラグイン」タブでポート `8093` を
登録してください。connect / tick が届くと join で名前
（openwrt.local）・説明・設定画面を宣言します。

## 初期設定

1. 設定画面（`http://<ouchi のホスト>:8093/`）を開き、公開鍵を
   ルーターの `/etc/dropbear/authorized_keys` へ追加します
2. 同じ画面の基本設定で OpenWrtのIPアドレス（既定 `192.168.0.1`）と
   対象ネットワークを選んで保存します。保存するとすぐに1回
   観測し、以降は60秒周期で報告します

## テスト

```sh
npm test
```

## ファイル

- `src/main.js` — 入口と環境変数
- `src/slot.js` — メールスロット（connect / tick、join の組み立て、周期）
- `src/observer.js` — SSH でリース表を読み、報告する本体
- `src/leases.js` — リース表のパースと報告本体（純粋関数）
- `src/ouchi.js` — ouchi API の最小クライアント
- `src/settings.js` — 設定の検証・保存（settings.json）
- `src/keys.js` — SSH 鍵ペア管理（pochi と同じ作法）
- `src/web.js` — 設定画面と HTTP サーバ（POST /events を兼ねる）
