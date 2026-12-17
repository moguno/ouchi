// メールスロット: ouchi から届くイベントの処理（プラグイン契約は
// docs/openapi-plugin.yaml が正）。pochi の slot.js と同じ作法。
//
// - connect: pluginId と apiBaseUrl を採用し、直後の tick で
//   join を返す。観測周期も早める。
// - tick: 5秒の時報。観測周期（既定60秒 = 12 tick）はこの
//   カウントで作る。bootId の変化（初回含む）は ouchi の再起動
//   として join を出し直し、観測も回す。pluginId は tick でも
//   再送されるので、connect を受け損ねてもここで知り直せる。
// - 未知の type: 無視する（前方互換）。
//
// 応答は即座に返し、観測の実行は呼び出し側が応答後に行う
// （handleEvent は cycleDue フラグだけを返す）。

/** ouchi の tick 間隔（秒）。契約で固定。 */
export const TICK_SECONDS = 5;

/** 参入イベント。ouchi 側は全量置き換え保存なので毎回完全な形を送る。 */
export function buildJoinEvent(settingsPort) {
  return {
    type: "join",
    name: "openwrt",
    displayName: "openwrt.local",
    description:
      "OpenWrt ルーターの DHCP リース表を SSH で読み、アクティブMACアドレスとして報告するプラグイン",
    settings: { port: settingsPort, path: "/" },
  };
}

export class MailSlot {
  constructor({
    ticksPerCycle = 12,
    settingsPort = 8093,
    onConnect = null,
    onPluginId = null,
    log = () => {},
    logError = () => {},
  } = {}) {
    this.ticksPerCycle = Math.max(1, Math.floor(ticksPerCycle) || 1);
    this.settingsPort = settingsPort;
    this.onConnect = onConnect;
    this.onPluginId = onPluginId;
    this.log = log;
    this.logError = logError;
    this.pluginId = null; // connect / tick で知らされる自分のプラグイン ID
    this.bootId = null;
    this.lastTickAt = null;
    this.ticksSinceCycle = 0;
    this.joinPending = false;
    this.cyclePending = false; // 次の tick で観測を回す（connect 由来）
  }

  /** イベント1件を処理する。戻り値は { response, cycleDue }。 */
  handleEvent(event) {
    if (!event || typeof event !== "object" || typeof event.type !== "string") {
      return { response: {}, cycleDue: false };
    }
    switch (event.type) {
      case "connect":
        return this.handleConnect(event);
      case "tick":
        return this.handleTick(event);
      default:
        return { response: {}, cycleDue: false };
    }
  }

  adoptPluginId(pluginId) {
    if (
      typeof pluginId === "number" &&
      Number.isInteger(pluginId) &&
      pluginId > 0 &&
      this.pluginId !== pluginId
    ) {
      this.pluginId = pluginId;
      this.onPluginId?.(pluginId);
    }
  }

  handleConnect(event) {
    this.adoptPluginId(event.pluginId);
    if (typeof event.apiBaseUrl === "string" && event.apiBaseUrl) {
      try {
        new URL(event.apiBaseUrl);
        this.onConnect?.(event.apiBaseUrl);
      } catch {
        this.logError(`connect の apiBaseUrl を解釈できません: ${event.apiBaseUrl}`);
      }
    }
    if (typeof event.bootId === "string" && event.bootId) {
      this.bootId = event.bootId;
    }
    this.joinPending = true;
    this.cyclePending = true;
    return { response: {}, cycleDue: false };
  }

  handleTick(event) {
    this.lastTickAt = Date.now();
    this.adoptPluginId(event.pluginId);
    let cycleDue = false;
    if (
      typeof event.bootId === "string" &&
      event.bootId &&
      this.bootId !== event.bootId
    ) {
      this.bootId = event.bootId;
      this.joinPending = true;
      cycleDue = true;
    }
    if (this.cyclePending) {
      this.cyclePending = false;
      cycleDue = true;
    }
    if (cycleDue) {
      this.ticksSinceCycle = 0;
    } else {
      this.ticksSinceCycle += 1;
      if (this.ticksSinceCycle >= this.ticksPerCycle) {
        this.ticksSinceCycle = 0;
        cycleDue = true;
      }
    }
    const events = [];
    if (this.joinPending) {
      this.joinPending = false;
      events.push(buildJoinEvent(this.settingsPort));
    }
    return { response: events.length > 0 ? { events } : {}, cycleDue };
  }

  /** 設定画面の「いまの状態」用。 */
  state(now = Date.now()) {
    return {
      connected: this.lastTickAt !== null && now - this.lastTickAt <= 15 * 1000,
      pluginId: this.pluginId,
    };
  }
}
