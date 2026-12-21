// pochi.local — ouchi.local 同梱の簡易監視プログラム。
//
// 監視はデバイスごとに上から順番に試す統一フロー:
// 1. SSH（設定のユーザー＋pochi の公開鍵で /proc と df を読む。
//    ユーザー名は設定タブで変更でき、既定は ouchi）
// 2. ping（死活のみ。ping は最低のフォールバック）
// 情報が入手できた時点で打ち切る。SSH でアクセスできた
// デバイスは生きているものとして扱い、到達確認は ping なしで
// active: true にする。踏み台（jumpDeviceId）が指定された
// デバイスは targets の jumpRoute を受けて明示 ProxyCommand で多段接続
// し、届かなければ直接 ping には落とさず到達不可として扱う。
// 報告先は資源ごとに分かれる（2026-12-10 の API 分割）:
// 到達確認はデバイス単位で PUT /api/devices/:id/active、稼働系
// （CPU・Memory・Disks）は PUT /api/devices/:id/status、属性
// （spec = OS・型番等の構成＋機種名・ホスト名の識別情報）は
// PUT /api/devices/:id/spec。レジストリ指定ファイルの宣言は
// status の properties に同梱する。情報取得が全滅したデバイス
// の死活は active 側の ping が担い、status は送らない。
// 属性も status と同じ周期で毎回送る（ouchi 側の属性はメモリ内保持で
// 再起動すると消えるため、送り忘れの心配がないよう単純に毎周期送る
// 方式にした）。
//
// プラグイン基盤（メールスロット）にも対応する: スロット POST /events
// で connect / tick を受け、tick 駆動で周期を作る（src/slot.js）。
// 純粋な tick 駆動で、tick が届くまでは収集サイクルを回さない。
//
// レジストリの指示キー（pochi.file.files / pochi.log.files）で指定
// されたファイルは、コールバックパス方式で扱う: status 報告の
// properties に中身を載せず、Files = 全文 / Logs = 末尾300行の
// 宣言（{type:"file", name, path}、path は
// /file/<デバイスID><元のパス> 形式のコールバックパス）だけを
// 同梱する。ポータルが報告プラグインのポート + path へ取りに来
// たら、その時点で対象デバイスへ SSH して中身を返す。応答する
// のは直近の報告で申告したパスだけ（許可リスト方式、
// src/files.js）。レジストリは毎周期、デバイスのエンティティ
// 取得 API で読み直す。
//
// スペック項目の表示3値（プロジェクト指示層の pochi.display.*）が
// hidden の項目は、pochi が収集・送信自体を省く（ステータス項目は
// 全て送り、ouchi 側が出し分ける）。
//
// ネットワーク巡回（src/discovery.js）は監視とは別周期（既定
// 5分）で CIDR のあるネットワークを ping スイープし、応答の
// あったアドレスを揮発エンティティ「アクティブIPアドレス」へ
// 書き込む。設定タブでオフにできる（既定オン）。
//
// 対象は毎周期 ouchi から取得し直すので、台帳の変更に自動で追随する。
// pochi は対象を管理しない: 永続化するのは SSH 鍵ペアと、ユーザーが
// 編集できる OS→アイコン対応表（os-icons.yaml）、案内ページの設定
// タブで編集する送信項目の設定（settings.yaml）だけ。

import {
  splitProperties,
  alarmsForItems,
  elementAlarmsForItems,
  applyAlarms,
  describeReport,
} from "./metrics.js";
import { runPing } from "./ping.js";
import { collectViaSsh, collectFilesViaSsh } from "./ssh.js";
import {
  buildFileDeclarations,
  FileCallbackRegistry,
  registryFilePaths,
  truncateUtf8,
  FILE_MAX_BYTES,
} from "./files.js";
import {
  resolveThresholds,
  resolveSshTimeoutMs,
  thresholdSeedDiff,
  hiddenSpecItemNames,
} from "./properties.js";
import { ensureKeypair } from "./keys.js";
import { ensureOsIconsFile, loadOsIcons } from "./os-icons.js";
import {
  SETTING_ITEMS,
  defaultSettings,
  enabledItemNames,
  loadSettings,
  saveSettings,
  validateSettingsInput,
} from "./settings.js";
import { createWebServer } from "./web.js";
import { OuchiClient, parseJumpRoute } from "./ouchi.js";
import { runDiscovery, DISCOVERY_INTERVAL_SECONDS } from "./discovery.js";
import { MailSlot, TICK_SECONDS } from "./slot.js";
import { randomUUID } from "node:crypto";

function readConfig(env) {
  const number = (name, fallback) => {
    const value = Number(env[name]);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  return {
    ouchiUrl: env.OUCHI_URL ?? "http://ouchi-portal:3000",
    intervalSeconds: number("POCHI_INTERVAL_SECONDS", 60),
    // ネットワーク巡回（アクティブIP探索）の周期と初期オン/オフ。
    // オン/オフは設定画面でも変えられ、保存済みの設定が優先する。
    discoveryIntervalSeconds: number(
      "POCHI_DISCOVERY_INTERVAL_SECONDS",
      DISCOVERY_INTERVAL_SECONDS,
    ),
    networkDiscovery: !["off", "false", "0"].includes(
      String(env.POCHI_NETWORK_DISCOVERY ?? "").toLowerCase(),
    ),
    pingCount: number("POCHI_PING_COUNT", 3),
    thresholds: {
      warn: number("POCHI_WARN_PERCENT", 85),
      err: number("POCHI_ERR_PERCENT", 95),
    },
    tempThresholds: {
      warn: number("POCHI_WARN_TEMP_C", 85),
      err: number("POCHI_ERR_TEMP_C", 95),
    },
    concurrency: number("POCHI_CONCURRENCY", 5),
    dataDir: env.POCHI_DATA_DIR ?? "data",
    sshUser: env.POCHI_SSH_USER ?? "ouchi",
    // "0" を明示したら静的ページを出さない。
    webPort: env.POCHI_WEB_PORT === "0" ? 0 : number("POCHI_WEB_PORT", 8080),
    // 参入（join）で名乗る設定画面のホスト側ポート。ポータルが
    // ブラウザのホスト名と組み合わせて URL を作る。
    slotSettingsPort: number("POCHI_SETTINGS_PORT", 8091),
  };
}

const log = (message) => console.log(`[pochi] ${new Date().toISOString()} ${message}`);
const logError = (message) => console.error(`[pochi] ${new Date().toISOString()} ${message}`);

/** 簡易な同時実行プール。 */
async function runPool(items, size, worker) {
  const queue = [...items];
  const runners = Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length > 0) {
      const item = queue.shift();
      await worker(item);
    }
  });
  await Promise.all(runners);
}

export function createPochi(config, deps = {}) {
  const client = deps.client ?? new OuchiClient(config.ouchiUrl);
  const ping = deps.ping ?? runPing;
  const keypair = deps.keypair ?? null; // {keyPath, publicKey, fingerprint} | null
  const sshCollect =
    deps.sshCollect ??
    (keypair
      ? (ip, osIcons, enabled, sshPort, sshUser, jumpRoute, sshTimeoutMs) =>
          collectViaSsh(ip, {
            keyPath: keypair.keyPath,
            // 接続ユーザーは毎周期読み直した設定の値を使う
            // （collectInfo が settings.sshUser を渡す）。鍵ペアは
            // ユーザー名が変わっても pochi のものをそのまま使う。
            user: sshUser ?? config.sshUser,
            port: sshPort,
            // 踏み台経路（targets の info.jumpRoute）。あれば
            // 明示 ProxyCommand で多段接続する。ユーザーと鍵は経路全体で共通。
            jumpRoute,
            // デバイス単位の ssh.timeout（指示層、既定20秒）。
            // ConnectTimeout とプロセス打ち切りの両方に効き、
            // 踏み台ホップにも同じ値が伝わる。
            timeoutMs: sshTimeoutMs,
            osIcons,
            enabled,
          })
      : null);
  // レジストリ指定ファイル（pochi.file.files / pochi.log.files）の
  // 取得。報告時には行わず、コールバック（GET /file/... ・
  // /log/...）が来た時点で、情報収集とは別の SSH 接続で行う。
  const sshFilesCollect =
    deps.sshFilesCollect ??
    (keypair
      ? (ip, requests, sshPort, sshUser, jumpRoute, sshTimeoutMs) =>
          collectFilesViaSsh(ip, requests, {
            keyPath: keypair.keyPath,
            user: sshUser ?? config.sshUser,
            port: sshPort,
            // 宣言時に保持した踏み台経路。情報収集と同じ経路を通す。
            jumpRoute,
            // 宣言時に保持したデバイス単位の ssh.timeout。
            timeoutMs: sshTimeoutMs,
          })
      : null);
  const loadIcons = deps.loadOsIcons ?? (() => loadOsIcons(config.dataDir));
  // 送信項目の設定。既定値のしきい値と SSH ユーザー名は環境変数
  // 由来（readConfig で config.thresholds / config.tempThresholds /
  // config.sshUser に入っている）。
  const settingsDefaults = defaultSettings({
    percent: config.thresholds,
    temp: config.tempThresholds,
    sshUser: config.sshUser,
    networkDiscovery: config.networkDiscovery,
  });
  const loadSettingsDep =
    deps.loadSettings ?? (() => loadSettings(config.dataDir, settingsDefaults));
  const saveSettingsDep =
    deps.saveSettings ?? ((settings) => saveSettings(config.dataDir, settings));
  let currentSettings = settingsDefaults;
  let settingsBroken = false;
  let lastCycleAt = null; // 最後に収集サイクルが回った時刻（ms）
  let lastTargetCount = null; // 直近の targets の情報取得件数

  /**
   * 設定を読み直して現在値にする（起動時と毎周期）。パース失敗時は
   * 既定値に倒れ、警告は状態が変わったときだけ出す（os-icons と同じ）。
   */
  async function refreshSettings() {
    const { settings, error } = await loadSettingsDep();
    currentSettings = settings;
    if (error && !settingsBroken) {
      settingsBroken = true;
      logError(`settings.yaml を解釈できません。既定の設定で動作します: ${error.message}`);
    } else if (!error) {
      settingsBroken = false;
    }
    return currentSettings;
  }
  /**
   * 公開鍵レポートに載せる監視開始手順（Markdown）。
   * ユーザー名は設定値 sshUser を反映する（検証済みの
   * /^[a-z][a-z0-9_-]{0,31}$/ 形式なのでコマンドへそのまま埋め込める）。
   * 公開鍵そのものはここには入れない（単体ブロックでコピーしてもらう）。
   */
  function buildSetupGuide(sshUser) {
    return [
      "## 監視を始める手順",
      "",
      "### 1. 監視対象デバイスで監視用ユーザーを作成する",
      "",
      "対象デバイスに管理者権限でログインし、監視用ユーザーを作ります（既にあれば不要です）。パスワードは設定しません（鍵認証のみで接続します）。",
      "",
      "```sh",
      `sudo useradd -m -s /bin/sh ${sshUser}`,
      "```",
      "",
      "`useradd` が無い環境（Alpine、OpenWrt 等）では `adduser` など、その環境の方法で同名ユーザーを作ってください。",
      "",
      "### 2. 公開鍵を authorized_keys へ配置する",
      "",
      "上の公開鍵ブロックを「ブロックをコピー」でコピーし、次のコマンドの `<公開鍵>` の場所に貼って実行します。",
      "",
      "```sh",
      `sudo install -d -m 700 -o ${sshUser} -g ${sshUser} /home/${sshUser}/.ssh`,
      `echo '<公開鍵>' | sudo tee -a /home/${sshUser}/.ssh/authorized_keys >/dev/null`,
      "```",
      "",
      "### 3. 権限を設定する",
      "",
      "```sh",
      `sudo chown ${sshUser}:${sshUser} /home/${sshUser}/.ssh/authorized_keys`,
      `sudo chmod 700 /home/${sshUser}/.ssh`,
      `sudo chmod 600 /home/${sshUser}/.ssh/authorized_keys`,
      `sudo chmod go-w /home/${sshUser}`,
      "```",
      "",
      "あわせて、対象デバイスで SSH サーバ（sshd）が有効で、pochi から届くことを確認してください。SSH のポートが 22 以外の場合は、手順4で ouchi 側にもそのポートを指定します。",
      "",
      "### 4. ouchi 側で監視対象として登録する",
      "",
      "1. ouchi の管理画面でデバイスを登録する（既に登録済みならそのデバイスを開く）",
      "2. ネットワークにインターフェースを追加し、IP アドレスを設定する",
      "3. そのインターフェースをデバイスの「管理インターフェース」に指定する（指定が無いと SSH 収集の対象になりません）",
      "4. 「監視を有効にする」をオンにする",
      "5. SSH のポートが 22 以外なら、デバイスの SSH ポートにその番号を指定する",
      "",
      "登録後、約1分で pochi の収集周期が回り、ステータス画面に情報が出ます。ping しか通らない場合は、ユーザー名・公開鍵の配置・権限・sshd の状態を確認してください。",
    ].join("\n");
  }
  /**
   * アクション「デバイス監視用のSSH公開鍵を入手」の実行。
   * 設定の SSH ユーザー名（key-value）、公開鍵（text ブロック
   * 単体、鍵だけコピー用）、監視開始手順（text ブロック）を
   * レポートとして投函する。
   * 秘密鍵には触らない（keypair.publicKey は .pub の中身）。
   * 失敗は例外として slot へ伝え、notify にしてもらう。
   */
  async function sendPublicKeyReport(event) {
    if (!keypair?.publicKey) {
      throw new Error("公開鍵がまだ生成されていません");
    }
    if (!Number.isInteger(event.projectId) || event.projectId <= 0) {
      throw new Error("プロジェクトが特定できません");
    }
    const settings = await refreshSettings();
    const requestId = typeof event.requestId === "string" && event.requestId ? event.requestId : randomUUID();
    await client.postReport({
      id: `send-public-key-${requestId}`,
      projectId: event.projectId,
      title: "pochi.local SSH公開鍵",
      level: "info",
      blocks: [
        {
          type: "key-value",
          items: [{ key: "SSHユーザー名", value: settings.sshUser }],
        },
        { type: "text", text: keypair.publicKey },
        { type: "text", text: buildSetupGuide(settings.sshUser) },
      ],
    });
    log("SSH公開鍵をレポートとして送信しました");
  }
  // メールスロット（プラグイン基盤の受け口）。connect で apiBaseUrl を
  // 受けたら、以後の API 呼び出しはそちらを使う（OUCHI_URL より優先）。
  const slot =
    deps.slot ??
    new MailSlot({
      ticksPerCycle: Math.max(1, Math.round(config.intervalSeconds / TICK_SECONDS)),
      settingsPort: config.slotSettingsPort ?? 8091,
      onConnect: (apiBaseUrl) => {
        if (typeof client.setBaseUrl === "function") {
          client.setBaseUrl(apiBaseUrl);
          log(`ouchi の接続先を connect の apiBaseUrl に切り替えました: ${apiBaseUrl}`);
        }
      },
      onPluginId: (pluginId) => {
        if (typeof client.setPluginId === "function") {
          client.setPluginId(pluginId);
        }
      },
      onAction: sendPublicKeyReport,
      log,
      logError,
    });
  // コールバックの許可リスト（直近の file 報告で申告したパスと、
  // 取得に必要な接続情報）。報告のたびにデバイス単位で入れ替える。
  const fileCallbacks = deps.fileCallbacks ?? new FileCallbackRegistry();
  // 直近に成功したレジストリ読み取りによるファイル宣言（deviceId
  // -> properties）。レジストリ取得に失敗した周期は、status 報告
  // に前回の宣言を維持するために使う。
  const lastFileDeclarations = new Map();
  // 直近に成功したプロジェクト表示設定の読み取りによる、送信を
  // 抑制するスペック項目（deviceId -> 項目名の Set）。読み取りに
  // 失敗した周期はこれを使い、無ければ全て送る（fail-open）。
  const lastHiddenSpecByDevice = new Map();
  // 今周期、情報取得に成功した deviceId -> 方式名。到達確認で使う。
  let aliveByInfo = new Map();
  let pingUnavailableWarned = false;
  let attributeSkipWarned = false;
  let osIconsBroken = false;

  /**
   * デバイス単位の到達確認（PUT /api/devices/:id/active）。
   * ボディは {active: boolean, message?} だけ（2026-12-10 の契約
   * 簡素化）。今周期に情報取得（SSH）が成功したデバイス
   * は ping なしで active: true。そうでなければデバイスの IP へ
   * ping する: 全成功・部分ロスは到達しているので active: true
   * （部分ロスは message で知らせる）、全ロスは active: false。
   * ping が実行できない環境では送らない（ouchi 側のタイムアウト
   * 判定に委ねる）。
   * 踏み台経路（jumpRoute）のあるデバイスは直接 ping に落とさ
   * ない: 経路の先にしか居ない前提なので、踏み台経由の SSH で
   * 届かなければ対象も到達不可（active: false）として扱う。
   * SSH 自体が使えない（鍵ペアを用意できなかった）場合は pochi
   * 側の都合なので、従来どおり ping に倒す。
   */
  async function checkActive(target) {
    const aliveMethod = aliveByInfo.get(target.deviceId);
    if (aliveMethod) {
      const response = await client.reportDeviceActive(target, { active: true });
      if (!response.ok && response.status !== 404) {
        logError(`到達確認の報告に失敗しました (${target.deviceName}): HTTP ${response.status}`);
      }
      return;
    }
    if (sshCollect && parseJumpRoute(target.jumpRoute)) {
      const response = await client.reportDeviceActive(target, {
        active: false,
        message: "踏み台経由で到達できません",
      });
      if (!response.ok && response.status !== 404) {
        logError(`到達確認の報告に失敗しました (${target.deviceName}): HTTP ${response.status}`);
      }
      return;
    }
    const result = await ping(target.ip, { count: config.pingCount });
    if (result.kind === "unavailable") {
      if (!pingUnavailableWarned) {
        pingUnavailableWarned = true;
        logError(`到達確認をスキップします: ${result.reason}`);
      }
      return;
    }
    pingUnavailableWarned = false;
    let report;
    if (result.lossPercent >= 100) {
      report = { active: false, message: "ping 応答なし" };
    } else if (result.lossPercent > 0) {
      report = { active: true, message: `ping ロス ${result.lossPercent}%` };
    } else {
      report = { active: true };
    }
    const response = await client.reportDeviceActive(target, report);
    if (!response.ok && response.status !== 404) {
      logError(`到達確認の報告に失敗しました (${target.deviceName}): HTTP ${response.status}`);
    }
  }

  async function reportDevice(target, report) {
    const response = await client.reportDeviceStatus(target, report);
    if (!response.ok) {
      logError(`ステータス報告に失敗しました (${target.deviceName}): HTTP ${response.status}`);
    }
  }

  /**
   * spec を status と同じ周期で毎回送る。ouchi 側の属性はメモリ内
   * 保持で再起動すると消えるので、送信タイミングの管理は持たず、
   * 情報取得に成功した周期では必ず送る。取れたキーが0件なら送ら
   * ない。宛先テンプレートが無い（旧 ouchi）場合はスキップして
   * ログに残す（警告は状態が変わるまで1回だけ）。
   * 失敗（404・400・通信エラー）はログに残すだけで、ステータス報告・
   * 到達確認に影響させない（例外は外へ出さない）。
   */
  async function reportSpec(target, properties) {
    if (Object.keys(properties).length === 0) return;
    try {
      const response = await client.reportDeviceSpec(target, properties);
      if (response === null) {
        if (!attributeSkipWarned) {
          attributeSkipWarned = true;
          logError(
            "spec 報告をスキップします: targets に deviceSpec テンプレートがありません（ouchi が旧バージョンの可能性があります）",
          );
        }
        return;
      }
      attributeSkipWarned = false;
      if (!response.ok) {
        logError(`spec 報告に失敗しました (${target.deviceName}): HTTP ${response.status}`);
      }
    } catch (error) {
      logError(
        `spec 報告に失敗しました (${target.deviceName}): ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  /**
   * デバイスのレジストリを毎周期読み直す。ファイル系の指示
   * （pochi.file.files / pochi.log.files）と警報しきい値
   * （pochi.threshold.*）は同じエンティティ取得で読む。戻り値は
   * 成功時に {entity, filePaths, logPaths}（entity はレジストリ
   * 2層を含むデバイスそのもの。エンティティ取得を持たない
   * クライアントでは null）、取得に失敗した周期は null（呼び出し
   * 側はその周期、前回成功時のファイル宣言を維持し、しきい値は
   * 種の値で判定する）。取得の失敗で収集全体は落とさない。
   * クライアントがレジストリ取得を持たない場合（テスト用の
   * 差し替え等）は指定なし（成功・空）として扱う。
   */
  async function fetchRegistry(target) {
    try {
      if (typeof client.fetchDeviceRegistry === "function") {
        const entity = await client.fetchDeviceRegistry(target.deviceId);
        return { entity, ...registryFilePaths(entity) };
      }
      if (typeof client.fetchDeviceRegistryFiles === "function") {
        const result = await client.fetchDeviceRegistryFiles(target.deviceId);
        return {
          entity: null,
          filePaths: Array.isArray(result?.filePaths) ? result.filePaths : [],
          logPaths: Array.isArray(result?.logPaths) ? result.logPaths : [],
        };
      }
      if (typeof client.fetchDeviceFilePaths === "function") {
        const filePaths = await client.fetchDeviceFilePaths(target.deviceId);
        return {
          entity: null,
          filePaths: Array.isArray(filePaths) ? filePaths : [],
          logPaths: [],
        };
      }
      return { entity: null, filePaths: [], logPaths: [] };
    } catch (error) {
      logError(
        `レジストリの取得に失敗しました (${target.deviceName}): ${error instanceof Error ? error.message : error}`,
      );
      return null;
    }
  }

  /**
   * 警報しきい値の種（settings.yaml の現行値）をデバイスの
   * プラグイン層へ書き込む。値が変わったキーだけを書き、指示層
   * （利用者の編集）には触らない。書き込みの失敗はログに残す
   * だけで、収集・報告は止めない（次周期に再試行される）。
   */
  async function seedThresholds(target, entity, settings) {
    if (!entity || typeof client.setPluginProperty !== "function") return;
    for (const entry of thresholdSeedDiff(entity, settings.thresholds)) {
      try {
        const response = await client.setPluginProperty(
          target.deviceId,
          entry.key,
          entry.value,
        );
        if (response && !response.ok) {
          logError(
            `しきい値の種書き込みに失敗しました (${target.deviceName} ${entry.key}): HTTP ${response.status}`,
          );
        }
      } catch (error) {
        logError(
          `しきい値の種書き込みに失敗しました (${target.deviceName} ${entry.key}): ${error instanceof Error ? error.message : error}`,
        );
      }
    }
  }

  /**
   * プロジェクト指示層の表示3値（pochi.display.*）から、送信を
   * 抑制するスペック項目名の集合を返す。デバイス→プロジェクトの
   * 対応はデバイスエンティティの projectId で引く（targets は
   * projectId を運ばない）。同じ周期に同じプロジェクトのデバイス
   * が複数あっても、取得は周期内キャッシュ（projectCache:
   * projectId -> Promise<Set|null>）で1回にまとめる。デバイスは
   * 1つのプロジェクトにだけ属するので、収集はデバイス単位のまま
   * プロジェクトごとに分かれる。
   * 読み取りに失敗した周期（デバイス取得失敗で projectId が
   * 分からない場合を含む）は、直前に読めた設定があればそれを
   * 使い、無ければ空集合（全て送る、fail-open）。報告自体は
   * 止めない。プロジェクト取得を持たないクライアント（テスト用
   * の差し替え等）では指定なし（空集合）として扱う。
   */
  async function fetchHiddenSpecItems(target, entity, projectCache) {
    const fallback = () =>
      lastHiddenSpecByDevice.get(target.deviceId) ?? new Set();
    const projectId = entity?.projectId;
    if (
      typeof client.fetchProject !== "function" ||
      !Number.isInteger(projectId) ||
      projectId <= 0
    ) {
      return fallback();
    }
    let pending = projectCache.get(projectId);
    if (!pending) {
      pending = (async () => {
        try {
          return hiddenSpecItemNames(await client.fetchProject(projectId));
        } catch (error) {
          logError(
            `プロジェクト表示設定の取得に失敗しました (project ${projectId}): ${error instanceof Error ? error.message : error}`,
          );
          return null;
        }
      })();
      projectCache.set(projectId, pending);
    }
    const hidden = await pending;
    if (hidden === null) return fallback();
    lastHiddenSpecByDevice.set(target.deviceId, hidden);
    return hidden;
  }

  /**
   * レジストリ指定のファイルから、status 報告へ同梱する宣言
   * （Files / Logs の properties）を組み立て、コールバックの
   * 許可リストを申告内容へ合わせて更新する。報告に中身は載せ
   * ないので、この時点では SSH 取得はしない。パスが1つも設定
   * されていなければ空の properties になり、status の全量置き
   * 換えで前回までのファイル表示が消える（許可リストのその
   * デバイス分も空になる）。
   */
  function prepareFileDeclarations(target, settings, registryFiles, sshTimeoutMs) {
    const { properties, entries } = buildFileDeclarations(
      registryFiles,
      target.deviceId,
    );
    fileCallbacks.replaceForDevice(
      target.deviceId,
      entries.map((entry) => ({
        ...entry,
        ip: target.ip,
        sshPort: target.sshPort ?? null,
        sshUser: settings.sshUser,
        // 宣言時点の踏み台経路を保持し、コールバック取得でも
        // 情報収集と同じ経路を通す。
        jumpRoute: target.jumpRoute ?? null,
        // 宣言時点のデバイス単位 SSH タイムアウトを保持し、
        // コールバック取得でも情報収集と同じ値を使う。
        sshTimeoutMs,
      })),
    );
    return properties;
  }

  /**
   * コールバック（GET /file/... ・ /log/...）への応答。許可リスト
   * に完全一致するパスだけに応答し、そのエントリの情報（デバイ
   * ス・元のパス・種別）で対象デバイスへ SSH して中身を取る
   * （リクエストされたパス文字列をそのまま読み取りには使わな
   * い）。通常ファイルは全文、ログは末尾300行。応答は text/plain
   * 前提の文字列で、上限は従来どおり1ファイル 1MB（UTF-8 安全に
   * 切り詰め）。ステータスの判断:
   * - 申告外のパス: 404
   * - 対象ファイルが無い・読めない（SSH は通ったが中身が取れな
   *   い）: 404（消滅扱い）
   * - デバイス到達不可・SSH 自体の失敗: 502
   * この関数自体は例外を外へ出さない。
   */
  async function serveFileCallback(requestPath) {
    const rawPath = String(requestPath ?? "").split(/[?#]/)[0];
    let entry = fileCallbacks.lookup(rawPath);
    if (!entry) {
      try {
        entry = fileCallbacks.lookup(decodeURIComponent(rawPath));
      } catch {
        entry = null;
      }
    }
    if (!entry) return { status: 404 };
    if (!sshFilesCollect) {
      logError(`ファイルを取得できません (${entry.originalPath}): SSH が使えません`);
      return { status: 502 };
    }
    let fetched;
    try {
      fetched = await sshFilesCollect(
        entry.ip,
        [{ path: entry.originalPath, mode: entry.kind === "logs" ? "tail" : "full" }],
        entry.sshPort,
        entry.sshUser,
        entry.jumpRoute ?? null,
        entry.sshTimeoutMs,
      );
    } catch (error) {
      logError(
        `ファイル取得に失敗しました (${entry.originalPath}): ${error instanceof Error ? error.message : error}`,
      );
      return { status: 502 };
    }
    const found = (fetched ?? []).find((item) => item?.path === entry.originalPath) ?? fetched?.[0];
    if (!found) return { status: 404 };
    return { status: 200, content: truncateUtf8(found.content ?? "", FILE_MAX_BYTES) };
  }

  async function collectInfo(target, osIcons, settings, projectCache) {
    // 設定で無効な項目は取得自体を省く（SSH はセクション単位で
    // 組み立てる）。
    const enabled = enabledItemNames(settings);
    // レジストリ（ファイル指定としきい値）は毎周期読み直す
    // （変更は次の周期から自然に効く）。取得に失敗した周期は
    // null になり、ファイル宣言は前回分を維持する。しきい値の
    // 種書き込みは SSH の成否と無関係に行う。
    const registry = await fetchRegistry(target);
    if (registry) await seedThresholds(target, registry.entity, settings);
    // SSH タイムアウトはデバイス単位の ssh.timeout（指示層）。
    // レジストリ取得に失敗した周期・未設定・不正値は既定20秒。
    const sshTimeoutMs = resolveSshTimeoutMs(registry?.entity);
    // スペック項目の表示3値が hidden のものは送信しない。項目
    // オフと同じく収集自体も省く（有効集合から外すと SSH
    // セクションが組み立てられず、結果にも入らない）。スペック
    // のセクションはステータス項目と共有していないので、収集を
    // 省いてもステータス側に影響しない。ステータス項目は値に
    // よらず全て送る（ouchi 側が出し分ける）。
    const hiddenSpec = await fetchHiddenSpecItems(
      target,
      registry?.entity,
      projectCache,
    );
    const effectiveEnabled =
      hiddenSpec.size === 0
        ? enabled
        : new Set([...enabled].filter((name) => !hiddenSpec.has(name)));
    if (sshCollect) {
      try {
        const { properties, percents } = await sshCollect(
          target.ip,
          osIcons,
          effectiveEnabled,
          target.sshPort,
          settings.sshUser,
          target.jumpRoute ?? null,
          sshTimeoutMs,
        );
        aliveByInfo.set(target.deviceId, "SSH");
        // properties の送り先はキーで固定（稼働系は status、
        // 素性は spec）。到達確認の active 判定は情報取得の成否に
        // 紐づけ、属性の成否は影響させない。
        const { statusProperties, specProperties } = splitProperties(properties, settings);
        // 警報計算は項目が有効かどうかだけで決まる（ユーザー決定）。
        // percents には有効な項目の値だけが入っている。しきい値は
        // デバイスごとの threshold.*（指示層＞プラグイン層の種＞
        // settings.yaml の値）で解決する。深刻度は status 本体では
        // なく、該当キーの property に付けた alarm {level, message}
        // が担う（ouchi 側の再設計）。
        const thresholds = resolveThresholds(
          registry?.entity,
          settings.thresholds,
        );
        const itemThresholds = {
          cpu: thresholds.CPU,
          memory: thresholds.Memory,
          swap: thresholds.Swap,
          disk: thresholds.Disks,
          temp: thresholds.Temp,
        };
        const alarms = alarmsForItems(percents, itemThresholds);
        // Disks / Temp は range-map なので、要素ごとの警報も
        // 同じしきい値で付ける（トップレベルは最悪値のまま）。
        const elementAlarms = elementAlarmsForItems(percents, itemThresholds);
        // description は取れた項目だけで組み立てる（本体に必須）。
        const description = describeReport(percents);
        const report = {
          description,
          properties: applyAlarms(statusProperties, alarms, elementAlarms),
        };
        // レジストリ指定ファイルの宣言は status の properties に
        // 同梱する（警報計算には参加させない）。レジストリ取得に
        // 失敗した周期（registry が null）は前回成功時の宣言を
        // 維持し、許可リストも前回のままにしておく。
        if (registry !== null) {
          const fileProperties = prepareFileDeclarations(
            target,
            settings,
            registry,
            sshTimeoutMs,
          );
          lastFileDeclarations.set(target.deviceId, fileProperties);
          Object.assign(report.properties, fileProperties);
        } else {
          const previous = lastFileDeclarations.get(target.deviceId);
          if (previous) Object.assign(report.properties, previous);
        }
        await reportDevice(target, report);
        await reportSpec(target, specProperties);
        return;
      } catch (error) {
        // SSH で情報を入手できない: status は送らない。死活確認は
        // 到達確認（checkActive）が ping で行う。原因を docker log
        // で追えるよう、対象・段階・詳細を1行で残す（成功時は
        // 従来どおり静かにする。同じ失敗が毎サイクル出るのは許容）。
        const oneLine = (value) =>
          String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
        const stage = oneLine(error?.stage) || "収集";
        const detail =
          oneLine(error?.detail) ||
          oneLine(error instanceof Error ? error.message : error) ||
          "不明なエラー";
        const port = target.sshPort ? `:${target.sshPort}` : "";
        const viaJump =
          parseJumpRoute(target.jumpRoute) && !stage.includes("踏み台経由")
            ? ", 踏み台経由"
            : "";
        logError(
          `情報取得に失敗しました: ${oneLine(target.deviceName)} (id=${target.deviceId}, ${settings.sshUser}@${target.ip}${port}${viaJump}) 段階=${stage} 詳細=${detail}`,
        );
      }
    }
  }

  // ネットワーク巡回（アクティブIP探索）の状態。監視周期とは
  // 別の周期で回し、スイープが長引いても監視を塞がないよう
  // 収集サイクルとは並行に走らせる（多重実行はしない）。
  let lastDiscoveryAt = null; // 最後に巡回を始めた時刻（ms）
  let discoveryPromise = null; // 実行中の巡回（多重実行防止と完了待ち用）
  const discoveryIntervalMs =
    (config.discoveryIntervalSeconds ?? DISCOVERY_INTERVAL_SECONDS) * 1000;

  /**
   * 巡回が期日なら始める（待たない）。設定でオフの間は回さず、
   * オンに戻した次の周期で即座に回る（lastDiscoveryAt を
   * 進めないため）。失敗は runDiscovery 側でログに残り、
   * 監視本体には影響しない。戻り値は開始した巡回の Promise
   * （テストと検証用。開始しなければ null）。
   */
  function maybeRunDiscovery(settings) {
    if (settings.networkDiscovery === false) return null;
    if (discoveryPromise) return discoveryPromise;
    if (lastDiscoveryAt !== null && Date.now() - lastDiscoveryAt < discoveryIntervalMs) {
      return null;
    }
    if (
      typeof client.fetchNetworks !== "function" ||
      typeof client.reportActiveIps !== "function"
    ) {
      return null;
    }
    // pluginId 未判明の間は runDiscovery 側でスキップされる。
    // その場合は期日を進めず、判明した次の周期ですぐ巡回する。
    if (client.pluginId) lastDiscoveryAt = Date.now();
    discoveryPromise = runDiscovery({ client, ping, log, logError })
      .catch((error) =>
        logError(
          `ネットワーク巡回で例外: ${error instanceof Error ? error.message : error}`,
        ),
      )
      .finally(() => {
        discoveryPromise = null;
      });
    return discoveryPromise;
  }

  async function runCycle() {
    let targets;
    try {
      targets = await client.fetchTargets();
    } catch (error) {
      logError(`ouchi に接続できません: ${error instanceof Error ? error.message : error}`);
      return;
    }
    // 到達確認の対象はデバイス単位: reachability と情報取得の対象を
    // デバイスで union する（IP は reachability 側を優先する）。
    const activeByDevice = new Map();
    for (const target of targets.info) {
      activeByDevice.set(target.deviceId, {
        deviceId: target.deviceId,
        deviceName: target.deviceName,
        ip: target.ip,
        // 踏み台経路は info 側にだけ載る。到達確認で直接 ping に
        // 落とさない判定に使うので、reachability 側で上書きする
        // ときも落とさない。
        jumpRoute: target.jumpRoute ?? null,
      });
    }
    for (const target of targets.reachability) {
      const existing = activeByDevice.get(target.deviceId);
      activeByDevice.set(target.deviceId, {
        deviceId: target.deviceId,
        deviceName: target.deviceName,
        ip: target.ip,
        jumpRoute: existing?.jumpRoute ?? null,
      });
    }
    const activeTargets = [...activeByDevice.values()];
    log(
      `対象: 到達確認 ${activeTargets.length} 件 / 情報取得 ${targets.info.length} 件`,
    );
    lastCycleAt = Date.now();
    lastTargetCount = targets.info.length;
    // 送信項目の設定も毎周期読み直す（設定画面での保存が次周期から
    // 反映される）。解釈できないときは既定の設定で動く。
    const settings = await refreshSettings();
    // ネットワーク巡回は監視と並行に走らせる（期日でなければ
    // 何もしない）。設定のオン/オフはこの周期の読み直しで効く。
    void maybeRunDiscovery(settings);
    // OS→アイコン対応表は毎周期読み直す（編集が再起動なしで反映される）。
    // 解釈できないときは既定表で動き、警告は状態が変わったときだけ出す。
    const { table: osIcons, error: osIconsError } = await loadIcons();
    if (osIconsError && !osIconsBroken) {
      osIconsBroken = true;
      logError(
        `os-icons.yaml を解釈できません。既定の対応表で動作します: ${osIconsError.message}`,
      );
    } else if (!osIconsError) {
      osIconsBroken = false;
    }
    // 情報取得を先に行い、成功したデバイスは到達確認で ping を省く。
    aliveByInfo = new Map();
    // プロジェクト表示設定の取得は周期内でプロジェクトごとに
    // 1回にまとめる（同じプロジェクトのデバイスで共有する）。
    const projectCache = new Map();
    await runPool(targets.info, config.concurrency, (target) =>
      collectInfo(target, osIcons, settings, projectCache).catch((error) => logError(`情報取得で例外: ${error}`)),
    );
    await runPool(activeTargets, config.concurrency, (target) =>
      checkActive(target).catch((error) => logError(`到達確認で例外: ${error}`)),
    );
  }

  return {
    runCycle,
    /** ネットワーク巡回が期日なら始める（検証用に Promise を返す）。 */
    runDiscoveryIfDue: () => maybeRunDiscovery(currentSettings),
    /** スロットのイベント処理（web.js の POST /events から呼ばれる）。 */
    handleSlotEvent: (event) => slot.handleEvent(event),
    /** コールバック（GET /file/... ・ /log/...）への応答（web.js から呼ばれる）。{status, content?} を返す。 */
    serveFileCallback,
    /** 設定を読み直して現在値にする（起動時に案内ページの初期値へ反映するため）。 */
    refreshSettings,
    /** 現在有効な設定（設定タブの初期値用）。 */
    getSettings: () => currentSettings,
    /** 既定の設定（設定タブの「デフォルトに戻す」用）。 */
    getDefaultSettings: () => settingsDefaults,
    /** 設定タブの項目定義（表示順・グループ）。 */
    getSettingItems: () => SETTING_ITEMS,
    /**
     * 設定の保存（web.js の POST /settings から呼ばれる）。
     * 検証して不正なら例外（400 で返る）、正しければファイルへ
     * 書き出して現在値にする。反映は次の収集サイクルから。
     */
    saveSettings: async (input) => {
      const normalized = validateSettingsInput(input, settingsDefaults);
      // しきい値は設定画面では編集しない（種の元として保持する
      // だけ）ので、保存で現在値を巻き戻さないよう、ファイルの
      // 最新値を読み直して引き継ぐ。
      const latest = await refreshSettings();
      normalized.thresholds = latest.thresholds;
      await saveSettingsDep(normalized);
      currentSettings = normalized;
      log("設定を保存しました（次の収集サイクルから反映されます）");
      return normalized;
    },
    /** 案内ページ「いまの状態」用の現在値。 */
    getState: () => ({
      tickReceivedAt: slot.lastTickAt ?? null,
      intervalSeconds: config.intervalSeconds,
      ticksPerCycle:
        slot.ticksPerCycle ?? Math.max(1, Math.round(config.intervalSeconds / TICK_SECONDS)),
      targetCount: lastTargetCount,
      lastCycleAt,
    }),
  };
}

async function main() {
  const config = readConfig(process.env);
  const keypair = await ensureKeypair(config.dataDir);
  if (keypair) {
    log(`SSH 公開鍵: ${keypair.fingerprint || "(フィンガープリント不明)"}`);
  } else {
    logError("SSH 鍵ペアを用意できませんでした。SSH 方式は無効で起動します");
  }
  const osIconsPath = await ensureOsIconsFile(config.dataDir);
  log(`OS→アイコン対応表: ${osIconsPath}（無ければ既定表で生成、編集可）`);
  const pochi = createPochi(config, { keypair });
  log(
    `起動しました (ouchi=${config.ouchiUrl}, 周期=${config.intervalSeconds}秒)`,
  );
  // 駆動方式: 純粋な tick 駆動。収集サイクルはスロットの tick が
  // 起点になるときだけ回る。tick が届くまでは（未登録の間は）収集
  // しない。Web サーバーは起動直後から動かし、connect / tick を
  // 受けられるようにしておく。
  let running = false;
  let rerunRequested = false;
  const runGuarded = async () => {
    if (running) {
      rerunRequested = true;
      return;
    }
    running = true;
    try {
      await pochi.runCycle();
    } finally {
      running = false;
      if (rerunRequested) {
        rerunRequested = false;
        void runGuarded();
      }
    }
  };
  const onCycleDue = () => void runGuarded();
  // 案内ページの設定タブの初期値に、保存済みの設定を反映する。
  await pochi.refreshSettings();
  if (config.webPort > 0) {
    const server = createWebServer({
      publicKey: keypair?.publicKey ?? "",
      fingerprint: keypair?.fingerprint ?? "",
      slotHandler: (body) => pochi.handleSlotEvent(body),
      fileCallbackHandler: (requestPath) => pochi.serveFileCallback(requestPath),
      onCycleDue,
      stateProvider: () => pochi.getState(),
      settingsProvider: () => ({
        items: pochi.getSettingItems(),
        current: pochi.getSettings(),
        defaults: pochi.getDefaultSettings(),
      }),
      saveSettingsHandler: (body) => pochi.saveSettings(body),
    });
    server.listen(config.webPort, () => log(`静的ページを :${config.webPort} で公開しました`));
    server.on("error", (error) => logError(`静的ページの公開に失敗しました: ${error.message}`));
  }
  log("tick の到着を待っています（tick が届くまで収集は始まりません）");
  const stop = () => process.exit(0);
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
