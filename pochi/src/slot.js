// メールスロット: プラグイン基盤（2026-12-08 設計）の pochi 側の受け口。
//
// ouchi は登録されたスロット URL へ HTTP POST でイベントを投函する。
// pochi の受け口は POST /events（web.js がここへ委譲する）。
//
// - connect: 登録時と手動送信時に届く。apiBaseUrl を ouchi API の
//   ベース URL として採用し（環境変数 OUCHI_URL より優先）、直後の
//   tick で参入（join）を返し、収集サイクルも回して spec を
//   送り直す。
// - tick: 5秒ごとに届く時報。収集周期はこのカウントで作る
//   （60秒 = 12 tick）。応答ボディ {"events":[...]} にプラグイン発の
//   イベントを相乗りさせる。bootId の変化（初回含む）は「ouchi が
//   接続し直した」合図で、join の出し直しとサイクルの実行を行う。
//   連番の欠落は tick 欠落としてサイクルを回して自己回復する
//   （サイクルは毎回 targets を取り直す）。
// - targets-changed: 次の tick で収集を早める。
// - commit-request / 未知の type: 無視する（前方互換）。
//
// 応答は即座に返し、サイクルの実行は呼び出し側が応答後に行う
// （handleEvent は cycleDue フラグだけを返す）。

/** ouchi の tick 間隔（秒）。契約で固定。 */
export const TICK_SECONDS = 5;

/** 参入イベント。ouchi 側は全量置き換え保存なので、送る回は毎回完全な情報を送る。 */
export function buildJoinEvent(settingsPort) {
  return {
    type: "join",
    name: "pochi",
    displayName: "pochi.local",
    description: "デバイスの死活監視と情報収集を行うプラグイン",
    settings: { port: settingsPort, path: "/" },
    propertySchema: {
      devices: [
        {
          name: "log.files",
          displayName: "ログファイル",
          type: "array",
          placeholder: "/var/log/...",
          description:
            "ログとして宣言するファイル（末尾300行、テーリング表示）",
        },
        {
          name: "file.files",
          displayName: "ファイル",
          type: "array",
          placeholder: "/etc/...",
          description: "ファイルとして宣言するファイル（全文）",
        },
      ],
    },
  };
}

export class MailSlot {
  constructor({
    ticksPerCycle = 12,
    settingsPort = 8091,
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
    this.pluginId = null; // connect で知らされる自分のプラグイン ID
    this.bootId = null; // 最後に見た ouchi の bootId
    this.lastTick = null; // 最後に見た tick 連番
    this.lastTickAt = null; // 最後に tick を受けた時刻（ms、案内ページの接続状態表示用）
    this.ticksSinceCycle = 0;
    this.joinPending = false; // 次の tick 応答で join を返す
    this.cyclePending = false; // 次の tick でサイクルを回す（connect 由来）
    this.targetsChanged = false; // 次の tick でサイクルを早める
  }

  /**
   * イベント1件を処理する。戻り値は { response, cycleDue }:
   * response はそのまま応答ボディにする JSON、cycleDue が true なら
   * 呼び出し側は応答後に収集サイクルを1回回す。
   */
  handleEvent(event) {
    if (!event || typeof event !== "object" || typeof event.type !== "string") {
      return { response: {}, cycleDue: false };
    }
    switch (event.type) {
      case "connect":
        return this.handleConnect(event);
      case "tick":
        return this.handleTick(event);
      case "targets-changed":
        // 応答ボディは読まれない。次の tick で収集を早める。
        this.targetsChanged = true;
        return { response: {}, cycleDue: false };
      default:
        // commit-request（pochi にコミット対象はない）・未知の type は無視。
        return { response: {}, cycleDue: false };
    }
  }

  handleConnect(event) {
    if (
      typeof event.pluginId === "number" &&
      Number.isInteger(event.pluginId) &&
      event.pluginId > 0
    ) {
      // 自分のプラグイン ID はここでしか知り得ない。status 報告で
      // 名乗るために保持し、API クライアントへ伝える。
      this.pluginId = event.pluginId;
      this.onPluginId?.(event.pluginId);
    }
    if (typeof event.apiBaseUrl === "string" && event.apiBaseUrl) {
      try {
        // 形式だけ検証してから採用する（壊れた URL で報告先を失わない）。
        new URL(event.apiBaseUrl);
        this.onConnect?.(event.apiBaseUrl);
      } catch {
        this.logError(`connect の apiBaseUrl を解釈できません: ${event.apiBaseUrl}`);
      }
    }
    if (typeof event.bootId === "string" && event.bootId) {
      this.bootId = event.bootId;
    }
    // 直後の tick で join を返し、サイクルも回して送り直す。
    this.joinPending = true;
    this.cyclePending = true;
    return { response: {}, cycleDue: false };
  }

  handleTick(event) {
    this.lastTickAt = Date.now();
    let cycleDue = false;

    if (
      typeof event.pluginId === "number" &&
      Number.isInteger(event.pluginId) &&
      event.pluginId > 0 &&
      this.pluginId !== event.pluginId
    ) {
      // tick ごとに自分のプラグイン ID が再送される（connect を
      // 受け損ねても、再起動しても、ここで知り直せる）。
      this.pluginId = event.pluginId;
      this.onPluginId?.(event.pluginId);
    }

    if (typeof event.bootId === "string" && event.bootId && this.bootId !== event.bootId) {
      // 初回、または ouchi の再起動・接続し直し。join を出し直し、
      // サイクルを回して spec を送り直す。
      this.bootId = event.bootId;
      this.joinPending = true;
      cycleDue = true;
    }

    if (typeof event.tick === "number" && Number.isFinite(event.tick)) {
      if (this.lastTick !== null && event.tick !== this.lastTick + 1) {
        // 連番が飛んだ = tick 欠落。サイクルを回して自己回復する
        // （サイクル冒頭で targets を取り直す）。
        this.log(`tick の欠落を検知しました (${this.lastTick} → ${event.tick})。サイクルを回して回復します`);
        cycleDue = true;
      }
      this.lastTick = event.tick;
    }

    if (this.cyclePending) {
      this.cyclePending = false;
      cycleDue = true;
    }
    if (this.targetsChanged) {
      this.targetsChanged = false;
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
}
