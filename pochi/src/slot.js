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
// - action: 宣言したアクション（デバイス監視用のSSH公開鍵を入手）が押された
//   ときに届く。応答ボディは読まれないので、実行は裏で始め、失敗は
//   notify にして次の tick で返す（requestId を写す）。
// - initial-setup: 空プロジェクトのチュートリアルで初期セットアップが
//   押されたときに届く（外向きホスト名・ポート・プロジェクトID）。
//   実行は裏で始め、成否はハンドラがレポートで通知する。レポート
//   自体が送れない失敗だけ notify にして次の tick で返す。
// - commit-request / 未知の type: 無視する（前方互換）。
//
// 応答は即座に返し、サイクルの実行は呼び出し側が応答後に行う
// （handleEvent は cycleDue フラグだけを返す）。
import { buildPropertySchema } from "./properties.js";

/** ouchi の tick 間隔（秒）。契約で固定。 */
export const TICK_SECONDS = 5;

/** 公開鍵送信アクションの id（join 宣言と action イベントで一致させる）。 */
export const ACTION_SEND_PUBLIC_KEY = "send-public-key";

/**
 * 参入イベント。ouchi 側は全量置き換え保存なので、送る回は毎回
 * 完全な情報を送る。settings はポートだけを名乗る: pochi に
 * 設定画面は無く（2026-12-22 廃止）、このポートはファイル／
 * ログのコールバック先としてだけ使われる（path を送らないと
 * ポータルは設定画面ボタンを出さない）。Unix ソケットだけで
 * 待ち受ける構成（callbackPort が null）では settings 自体を
 * 送らない: コールバックは ouchi の中継がソケット越しに取る。
 */
export function buildJoinEvent(callbackPort, { sshUserDefault } = {}) {
  return {
    type: "join",
    name: "pochi",
    displayName: "pochi.local",
    description: "デバイスの死活監視と情報収集を行うプラグイン",
    ...(callbackPort ? { settings: { port: callbackPort } } : {}),
    actions: [
      { id: ACTION_SEND_PUBLIC_KEY, label: "デバイス監視用のSSH公開鍵を入手", presentation: "button" },
    ],
    // projects 向け SSH ユーザー名（ssh.user）と表示3値
    // （display.*）、devices 向けファイル指定・警報しきい値
    // （threshold.*）・SSH タイムアウト。組み立ては properties.js。
    propertySchema: buildPropertySchema({ sshUserDefault }),
  };
}

export class MailSlot {
  constructor({
    ticksPerCycle = 12,
    callbackPort = 8091,
    sshUserDefault = undefined,
    onConnect = null,
    onPluginId = null,
    onAction = null,
    onInitialSetup = null,
    log = () => {},
    logError = () => {},
  } = {}) {
    this.ticksPerCycle = Math.max(1, Math.floor(ticksPerCycle) || 1);
    this.callbackPort = callbackPort;
    this.sshUserDefault = sshUserDefault;
    this.onConnect = onConnect;
    this.onPluginId = onPluginId;
    this.onAction = onAction;
    this.onInitialSetup = onInitialSetup;
    this.log = log;
    this.logError = logError;
    this.pluginId = null; // connect で知らされる自分のプラグイン ID
    this.bootId = null; // 最後に見た ouchi の bootId
    this.lastTick = null; // 最後に見た tick 連番
    this.ticksSinceCycle = 0;
    this.joinPending = false; // 次の tick 応答で join を返す
    this.cyclePending = false; // 次の tick でサイクルを回す（connect 由来）
    this.targetsChanged = false; // 次の tick でサイクルを早める
    this.pendingNotifies = []; // 次の tick 応答で返す notify（アクション失敗用）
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
      case "action":
        return this.handleAction(event);
      case "initial-setup":
        return this.handleInitialSetup(event);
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
      events.push(
        buildJoinEvent(this.callbackPort, {
          sshUserDefault: this.sshUserDefault,
        }),
      );
    }
    events.push(...this.pendingNotifies.splice(0));
    return { response: events.length > 0 ? { events } : {}, cycleDue };
  }

  handleAction(event) {
    if (event.actionId !== ACTION_SEND_PUBLIC_KEY) {
      return { response: {}, cycleDue: false };
    }
    // 応答は即返す。実行は裏で走り、失敗だけ次の tick で notify
    // する（成功はレポート到着のお知らせが担う）。
    void Promise.resolve()
      .then(() => this.onAction?.(event))
      .catch((error) => {
        const detail = (error instanceof Error ? error.message : String(error)).slice(0, 120);
        this.logError(`公開鍵の送信に失敗しました: ${detail}`);
        this.pendingNotifies.push({
          type: "notify",
          kind: "send-public-key-failed",
          requestId: event.requestId,
          message: `SSH公開鍵の送信に失敗しました: ${detail}`,
        });
      });
    return { response: {}, cycleDue: false };
  }

  handleInitialSetup(event) {
    // 応答は即返す。生成は裏で走り、成否はハンドラがレポートで
    // 通知する。ここに来る失敗はレポート自体が送れない場合だけ。
    void Promise.resolve()
      .then(() => this.onInitialSetup?.(event))
      .catch((error) => {
        const detail = (error instanceof Error ? error.message : String(error)).slice(0, 120);
        this.logError(`初期セットアップに失敗しました: ${detail}`);
        this.pendingNotifies.push({
          type: "notify",
          kind: "initial-setup-failed",
          requestId: event.requestId,
          message: `初期セットアップに失敗しました: ${detail}`,
        });
      });
    return { response: {}, cycleDue: false };
  }
}
