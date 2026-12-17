// openwrt.local — OpenWrt リース観測プラグインの入口。
//
// 動き:
// 1. データボリュームに ed25519 鍵ペアを用意し（初回生成）、
//    設定（ルーターアドレス・対象ネットワーク）を読み込む
// 2. HTTP サーバを立てる（POST /events = メールスロット、
//    GET / = 設定画面）
// 3. ouchi にポート登録してもらうと connect / tick が届き、
//    tick 応答で join（名前・説明・設定画面の宣言）を返す
// 4. 60秒周期（tick 駆動）でルーターへ SSH して
//    /tmp/dhcp.leases を読み、対象ネットワークへ
//    active-macs として報告する（observer.js）
//
// 環境変数:
//   OPENWRT_WEB_PORT        待ち受けポート（既定 8093）
//   OPENWRT_SETTINGS_PORT   join で発表する設定画面のポート
//                           （既定は WEB_PORT と同じ。ホスト側
//                           ポートが違う場合に指定する）
//   OPENWRT_DATA_DIR        鍵・設定・known_hosts の置き場
//                           （既定 ./data、compose では /data）
//   OPENWRT_ROUTER_ADDRESS  ルーターアドレスの初期値
//                           （既定 192.168.0.1。設定画面が正）
//   OPENWRT_NETWORK_ID      対象ネットワーク ID の初期値
//                           （既定は未選択。設定画面が正）
//   OPENWRT_INTERVAL_SECONDS 観測周期（既定 60）
//   OUCHI_URL               connect が届くまでの ouchi API の
//                           仮の接続先（既定
//                           http://ouchi-portal:3000、connect で
//                           上書きされる）

import path from "node:path";
import { OuchiClient } from "./ouchi.js";
import { MailSlot, TICK_SECONDS } from "./slot.js";
import { LeaseObserver } from "./observer.js";
import { ensureKeypair } from "./keys.js";
import { loadSettings, saveSettings } from "./settings.js";
import { createWebServer } from "./web.js";

const log = (message) => console.log(`[openwrt.local] ${message}`);
const logError = (message) => console.error(`[openwrt.local] ${message}`);

const webPort = Number(process.env.OPENWRT_WEB_PORT) || 8093;
const settingsPort = Number(process.env.OPENWRT_SETTINGS_PORT) || webPort;
const dataDir =
  process.env.OPENWRT_DATA_DIR ?? path.join(process.cwd(), "data");
const intervalSeconds =
  Number(process.env.OPENWRT_INTERVAL_SECONDS) || 60;

const envDefaults = {
  routerAddress: process.env.OPENWRT_ROUTER_ADDRESS,
  networkId: process.env.OPENWRT_NETWORK_ID
    ? Number(process.env.OPENWRT_NETWORK_ID)
    : null,
};
let settings = await loadSettings(dataDir, envDefaults);
const keypair = await ensureKeypair(dataDir);
if (!keypair) {
  logError("SSH 鍵ペアを用意できませんでした。観測は行いません");
} else {
  log(`SSH 公開鍵: ${keypair.fingerprint || "(fingerprint 不明)"}`);
}

const client = new OuchiClient({
  baseUrl: process.env.OUCHI_URL ?? "http://ouchi-portal:3000",
});
const observer = new LeaseObserver({
  client,
  getSettings: () => settings,
  keypair,
  dataDir,
  log,
  logError,
});
const slot = new MailSlot({
  ticksPerCycle: Math.max(1, Math.round(intervalSeconds / TICK_SECONDS)),
  settingsPort,
  onConnect: (apiBaseUrl) => {
    client.setBaseUrl(apiBaseUrl);
    log(`ouchi の接続先を connect の apiBaseUrl に切り替えました: ${apiBaseUrl}`);
  },
  onPluginId: (pluginId) => client.setPluginId(pluginId),
  log,
  logError,
});
const server = createWebServer({
  slot,
  client,
  observer,
  keypair,
  getSettings: () => settings,
  saveSettings: async (input) => {
    settings = await saveSettings(dataDir, input);
    log(
      `設定を保存しました (router=${settings.routerAddress}, network=${settings.networkId ?? "未選択"})`,
    );
    return settings;
  },
  onCycleDue: () => {
    void observer.runOnce();
  },
});
server.listen(webPort, () => {
  log(
    `listening on :${webPort} (settings announced as :${settingsPort}, 観測周期 ${intervalSeconds}秒)`,
  );
});
