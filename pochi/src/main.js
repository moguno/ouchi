// pochi.local — ouchi.local 同梱の簡易監視プログラム。
//
// 監視はデバイスごとに上から順番に試す統一フロー:
// 1. SSH（デバイス単位 ssh.user、無ければプロジェクト単位の
//    ssh.user ＋ pochi の公開鍵で /proc と
//    df を読む。既定ユーザーは ouchi、環境変数 POCHI_SSH_USER が
//    初期値）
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
// 設定はすべて ouchi 側のプラグインプロパティに置く
// （2026-12-22、設定画面と settings.yaml を廃止）:
// - SSH ユーザー名: デバイス単位の pochi.ssh.user（上書き）、
//   無ければプロジェクト単位の pochi.ssh.user（全体設定）
// - 項目の送る／送らないと表示: プロジェクト単位の
//   pochi.display.*（「なし」はステータス／スペックを問わず
//   収集自体を省く）
// - 警報しきい値: デバイス単位の pochi.threshold.*（種は環境変数
//   由来で、プラグイン層にキーが無い場合だけ書き込む）
// - SSH タイムアウト: デバイス単位の pochi.ssh.timeout
// - ネットワーク巡回: ネットワーク単位の pochi.discovery のみ
//   （全体マスタースイッチは廃止）
// 旧 settings.yaml が残っていれば、初回周期にプラグイン層へ
// 移行して settings.yaml.migrated へ退避する
// （src/legacy-settings.js）。移行が済むまでは旧値を
// フォールバックとして使い、静かに既定へ戻さない。
//
// ネットワーク巡回（src/discovery.js）は監視とは別周期（既定
// 5分）で、discovery が有効なネットワークを ping スイープし、
// 応答のあったアドレスを探索かけらとして報告する。
//
// 対象は毎周期 ouchi から取得し直すので、台帳の変更に自動で追随する。
// pochi は対象を管理しない: 永続化するのは SSH 鍵ペアと、ユーザーが
// 編集できる OS→アイコン対応表（os-icons.yaml）だけ。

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
  resolveSshUser,
  resolveDeviceSshUser,
  thresholdSeedDiff,
  thresholdRegistryKey,
  hiddenItemNames,
  displayRegistryKey,
  SSH_USER_REGISTRY_KEY,
} from "./properties.js";
import { ensureKeypair } from "./keys.js";
import { ensureOsIconsFile, loadOsIcons } from "./os-icons.js";
import { COLLECTION_ITEMS, sanitizeSshUser } from "./items.js";
import {
  loadLegacySettings,
  archiveLegacySettings,
} from "./legacy-settings.js";
import { createWebServer } from "./web.js";
import { prepareSocketPath, restrictSocketPermissions } from "./unix.js";
import { join as joinPath } from "node:path";
import { OuchiClient, parseJumpRoute } from "./ouchi.js";
import {
  runDiscovery,
  DISCOVERY_INTERVAL_SECONDS,
  DiscoveryFragmentReporter,
} from "./discovery.js";
import { MailSlot, TICK_SECONDS } from "./slot.js";
import { handleInitialSetup } from "./initial-setup.js";
import {
  buildMonitoringOffTip,
  buildSshKeyTip,
  TipsReporter,
} from "./tips.js";
import { randomUUID } from "node:crypto";

function readConfig(env) {
  const number = (name, fallback) => {
    const value = Number(env[name]);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  return {
    ouchiUrl: env.OUCHI_URL ?? "http://ouchi-portal:3000",
    intervalSeconds: number("POCHI_INTERVAL_SECONDS", 60),
    // ネットワーク巡回（探索かけら）の周期。有効化は
    // ネットワーク単位の pochi.discovery のみ（全体スイッチは
    // 2026-12-22 に廃止。POCHI_NETWORK_DISCOVERY も効かない）。
    discoveryIntervalSeconds: number(
      "POCHI_DISCOVERY_INTERVAL_SECONDS",
      DISCOVERY_INTERVAL_SECONDS,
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
    // SSH ユーザー名の初期値（プロジェクト単位 ssh.user の
    // スキーマ default と、未設定時のフォールバック）。
    sshUser: env.POCHI_SSH_USER ?? "ouchi",
    // 受け口（POST /events とファイルコールバック）の待ち受け
    // ポート（コンテナ内）。"0" を明示したらサーバー自体を
    // 出さない（tick もコールバックも受けられなくなる）。
    webPort: env.POCHI_WEB_PORT === "0" ? 0 : number("POCHI_WEB_PORT", 8080),
    // 参入（join）で名乗るコールバック先のホスト側ポート。
    // ポータルがブラウザのホスト名と組み合わせてファイル／ログ
    // 取得の URL を作る。旧名 POCHI_SETTINGS_PORT も受ける。
    callbackPort: number(
      "POCHI_CALLBACK_PORT",
      number("POCHI_SETTINGS_PORT", 8091),
    ),
    // Unix ソケット（2026-12-22）: OUCHI_SOCKET_DIR は ouchi と
    // 共有するソケット置き場。ouchi 本体は ouchi.sock、pochi の
    // 受け口は pochi.sock をそこに置く。個別パスは
    // OUCHI_SOCKET_PATH / POCHI_SOCKET_PATH で上書きできる。
    // ソケットが設定されると、ouchi への API 呼び出しは
    // ソケット優先（無ければ TCP フォールバック）になり、
    // 受け口はソケットだけで待ち受ける（8091 の公開が不要に
    // なる）。POCHI_WEB_PORT を明示した場合だけ TCP でも
    // 待ち受ける。
    socketDir: env.OUCHI_SOCKET_DIR || null,
    ouchiSocketPath:
      env.OUCHI_SOCKET_PATH ||
      (env.OUCHI_SOCKET_DIR ? joinPath(env.OUCHI_SOCKET_DIR, "ouchi.sock") : null),
    pochiSocketPath:
      env.POCHI_SOCKET_PATH ||
      (env.OUCHI_SOCKET_DIR ? joinPath(env.OUCHI_SOCKET_DIR, "pochi.sock") : null),
    webPortExplicit: env.POCHI_WEB_PORT !== undefined,
    agentSocket:
      env.SSH_AUTH_SOCK ||
      env.OUCHI_SSH_AGENT_SOCKET ||
      "/run/ouchi-agent/pochi.sock",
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
  const client =
    deps.client ??
    new OuchiClient(config.ouchiUrl, {
      socketPath: config.ouchiSocketPath ?? null,
    });
  const ping = deps.ping ?? runPing;
  const keypair = deps.keypair ?? null; // {keyPath, publicKey, fingerprint} | null
  const sshCollect =
    deps.sshCollect ??
    (keypair
      ? (ip, osIcons, enabled, sshPort, sshUser, jumpRoute, sshTimeoutMs, jumpSshUser) =>
          collectViaSsh(ip, {
            keyPath: keypair.keyPath,
            agentSocket: keypair.agentSocket ?? null,
            // 接続ユーザーはデバイス上書き＞プロジェクト設定
            // （collectInfo が解決して渡す）。鍵ペアはユーザー名が
            // 変わっても pochi のものをそのまま使う。
            user: sshUser ?? config.sshUser,
            // 踏み台側はプロジェクト設定のまま。
            jumpUser: jumpSshUser ?? sshUser ?? config.sshUser,
            port: sshPort,
            // 踏み台経路（targets の info.jumpRoute）。あれば
            // 明示 ProxyCommand で多段接続する。鍵は経路全体で共通。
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
      ? (ip, requests, sshPort, sshUser, jumpRoute, sshTimeoutMs, jumpSshUser) =>
          collectFilesViaSsh(ip, requests, {
            keyPath: keypair.keyPath,
            agentSocket: keypair.agentSocket ?? null,
            user: sshUser ?? config.sshUser,
            jumpUser: jumpSshUser ?? sshUser ?? config.sshUser,
            port: sshPort,
            // 宣言時に保持した踏み台経路。情報収集と同じ経路を通す。
            jumpRoute,
            // 宣言時に保持したデバイス単位の ssh.timeout。
            timeoutMs: sshTimeoutMs,
          })
      : null);
  const loadIcons = deps.loadOsIcons ?? (() => loadOsIcons(config.dataDir));
  // 探索APIへのかけら報告の保持係。インターフェース（巡回、
  // 5分周期）とサービス（収集、60秒周期）の直近を保持し、
  // プロジェクトごとに合わせて全量置換で報告する。
  const tipsReporter =
    deps.tipsReporter ?? new TipsReporter({ client, logError });
  const fragmentReporter =
    deps.fragmentReporter ??
    new DiscoveryFragmentReporter({
      client,
      log,
      logError,
      // サービスかけらの保持期限は収集周期の3倍。
      serviceExpiryMs: Math.max(180, (config.intervalSeconds ?? 60) * 3) * 1000,
    });
  // SSH ユーザー名の初期値（環境変数 POCHI_SSH_USER 由来）。
  // プロジェクト単位 ssh.user のスキーマ default と、未設定・
  // 不正値・プロジェクトが読めない周期のフォールバックに使う。
  const sshUserDefault = sanitizeSshUser(config.sshUser) ?? "ouchi";
  // 警報しきい値の種（環境変数 POCHI_WARN_* / POCHI_ERR_* 由来）。
  // デバイスのプラグイン層にキーが無い場合だけ書き込み、解決の
  // フォールバックにも使う。不正な組み合わせは properties.js 側で
  // スキーマ default（85 / 95）に倒れる。
  const envThresholdSeeds = {};
  for (const item of COLLECTION_ITEMS) {
    if (!item.threshold) continue;
    envThresholdSeeds[item.name] =
      item.threshold === "temp" ? config.tempThresholds : config.thresholds;
  }
  // 旧 settings.yaml の移行状態。undefined = 未読み込み、
  // null = ファイル無し（または移行済み）、オブジェクト =
  // 移行待ちの明示値。移行が済むまでは旧値をフォールバックに
  // 使い、静かに既定へ戻さない。
  const loadLegacyDep =
    deps.loadLegacySettings ?? (() => loadLegacySettings(config.dataDir));
  const archiveLegacyDep =
    deps.archiveLegacySettings ??
    (() => archiveLegacySettings(config.dataDir));
  let legacySettings;
  let legacyMigrationWarned = false;

  async function ensureLegacyLoaded() {
    if (legacySettings === undefined) {
      try {
        legacySettings = await loadLegacyDep();
      } catch {
        legacySettings = null;
      }
      if (legacySettings) {
        log(
          "旧 settings.yaml が残っています。プラグインプロパティへ移行します" +
            "（移行が済むまでは旧値をそのまま使います）",
        );
      }
    }
    return legacySettings;
  }

  /** SSH ユーザー名のフォールバック（移行待ちの旧値があればそれ、無ければ初期値）。 */
  function sshUserFallback() {
    return legacySettings?.sshUser ?? sshUserDefault;
  }

  /** しきい値の種（移行待ちの旧値があれば項目ごとにそれを優先）。 */
  function thresholdSeeds() {
    if (!legacySettings) return envThresholdSeeds;
    return { ...envThresholdSeeds, ...legacySettings.thresholds };
  }

  /**
   * 旧 settings.yaml の明示値をプラグイン層へ移行する。
   * - sshUser と項目 off（display hidden）: 全プロジェクトへ。
   *   指示層・プラグイン層のどちらかに既に値があるキーは
   *   触らない（利用者の設定を上書きしない）。
   * - しきい値: 全デバイスへ種として（キーが無い場合だけ）。
   * 全て書けたらファイルを settings.yaml.migrated へ退避する。
   * 失敗した周期はファイルを残し、次周期に再試行する（旧値は
   * フォールバックとして効き続ける）。networkDiscovery の
   * 全体オフは移行先が無いので、完了ログで知らせる。
   */
  async function migrateLegacySettings() {
    const legacy = await ensureLegacyLoaded();
    if (!legacy) return;
    try {
      if (
        typeof client.fetchProjects !== "function" ||
        typeof client.fetchDevices !== "function" ||
        typeof client.setPluginPropertyFor !== "function"
      ) {
        throw new Error("移行に必要な API がクライアントにありません");
      }
      const writes = [];
      const queueWrite = (entity, entityType, key, value) => {
        const pluginLayer = entity?.pluginProperties ?? {};
        const instructionLayer = entity?.instructionProperties ?? {};
        if (pluginLayer[key] !== undefined) return;
        if (instructionLayer[key] !== undefined) return;
        writes.push({ entityType, entityId: entity.id, key, value });
      };
      const projects = await client.fetchProjects();
      for (const project of projects) {
        if (!project || !Number.isInteger(project.id)) continue;
        if (legacy.sshUser) {
          queueWrite(project, "projects", SSH_USER_REGISTRY_KEY, legacy.sshUser);
        }
        for (const itemName of legacy.disabledItems) {
          queueWrite(
            project,
            "projects",
            displayRegistryKey(itemName),
            "hidden",
          );
        }
      }
      // しきい値は旧ファイルに明示された項目だけを移す
      // （書かれていない項目の種は通常の収集時の種書き込みに任せる）
      const legacyThresholdKeys = new Set(
        Object.keys(legacy.thresholds).flatMap((itemName) => [
          thresholdRegistryKey(itemName, "warning"),
          thresholdRegistryKey(itemName, "err"),
        ]),
      );
      const devices = await client.fetchDevices();
      for (const device of devices) {
        if (!device || !Number.isInteger(device.id)) continue;
        for (const entry of thresholdSeedDiff(device, legacy.thresholds)) {
          if (!legacyThresholdKeys.has(entry.key)) continue;
          // thresholdSeedDiff はプラグイン層に無いキーだけを返す。
          // 指示層に値があるキーは種を書かない（利用者の編集が正）。
          if (device.instructionProperties?.[entry.key] !== undefined) continue;
          writes.push({
            entityType: "devices",
            entityId: device.id,
            key: entry.key,
            value: entry.value,
          });
        }
      }
      for (const write of writes) {
        const response = await client.setPluginPropertyFor(
          write.entityType,
          write.entityId,
          write.key,
          write.value,
        );
        if (response && !response.ok) {
          throw new Error(
            `${write.entityType}/${write.entityId} ${write.key} の書き込みに失敗しました: HTTP ${response.status}`,
          );
        }
      }
      const archived = await archiveLegacyDep();
      legacySettings = null;
      legacyMigrationWarned = false;
      log(
        `旧 settings.yaml をプラグインプロパティへ移行しました` +
          `（書き込み ${writes.length} 件、ファイルは ${archived} へ退避）`,
      );
      if (legacy.networkDiscovery === false) {
        logError(
          "旧 settings.yaml の networkDiscovery: off（全体マスタースイッチ）は廃止されました。" +
            "巡回を止める場合は、ネットワークごとの pochi.discovery をオフにしてください",
        );
      }
    } catch (error) {
      if (!legacyMigrationWarned) {
        legacyMigrationWarned = true;
        logError(
          `旧 settings.yaml の移行に失敗しました。旧値で動作を続け、次周期に再試行します: ${error instanceof Error ? error.message : error}`,
        );
      }
    }
  }
  /**
   * 公開鍵レポートに載せる監視開始手順（Markdown）。
   * ユーザー名は解決済みの sshUser を反映する（検証済みの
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
      "4. 「ステータス監視」をオンにする",
      "5. SSH のポートが 22 以外なら、デバイスの SSH ポートにその番号を指定する",
      "",
      "登録後、約1分で pochi の収集周期が回り、ステータス画面に情報が出ます。ping しか通らない場合は、ユーザー名・公開鍵の配置・権限・sshd の状態を確認してください。",
    ].join("\n");
  }
  /**
   * アクション「デバイス監視用のSSH公開鍵を入手」の実行。
   * 対象プロジェクトの SSH ユーザー名（key-value）、公開鍵
   * （text ブロック単体、鍵だけコピー用）、監視開始手順
   * （text ブロック）をレポートとして投函する。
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
    await ensureLegacyLoaded();
    let projectEntity = null;
    if (typeof client.fetchProject === "function") {
      try {
        projectEntity = await client.fetchProject(event.projectId);
      } catch {
        // 読めなければ初期値（移行待ちの旧値があればそれ）で出す。
        projectEntity = null;
      }
    }
    const sshUser = resolveSshUser(projectEntity, sshUserFallback());
    const requestId = typeof event.requestId === "string" && event.requestId ? event.requestId : randomUUID();
    await client.postReport({
      id: `send-public-key-${requestId}`,
      projectId: event.projectId,
      title: "pochi.local SSH公開鍵",
      level: "info",
      blocks: [
        {
          type: "key-value",
          items: [{ key: "SSHユーザー名", value: sshUser }],
        },
        { type: "text", text: keypair.publicKey },
        { type: "text", text: buildSetupGuide(sshUser) },
      ],
    });
    log("SSH公開鍵をレポートとして送信しました");
  }
  /** アクションイベントの振り分け。公開鍵入手だけを受ける。 */
  async function handlePluginAction(event) {
    await sendPublicKeyReport(event);
  }
  // メールスロット（プラグイン基盤の受け口）。connect で apiBaseUrl を
  // 受けたら、以後の API 呼び出しはそちらを使う（OUCHI_URL より優先）。
  const slot =
    deps.slot ??
    new MailSlot({
      ticksPerCycle: Math.max(1, Math.round(config.intervalSeconds / TICK_SECONDS)),
      // ソケットだけで待ち受ける構成ではコールバックポートを
      // 名乗らない（ouchi の中継がソケット越しに取る）。
      callbackPort:
        config.pochiSocketPath && !config.webPortExplicit
          ? null
          : (config.callbackPort ?? 8091),
      sshUserDefault,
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
      onAction: handlePluginAction,
      onInitialSetup: (event) =>
        handleInitialSetup(event, { client }).then((result) => {
          if (result) {
            log("初期セットアップが完了しました");
          }
        }),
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
  // 直近に成功したプロジェクト設定の読み取りによる、収集を抑制
  // する項目と SSH ユーザー名（deviceId -> {hidden, sshUser}）。
  // 読み取りに失敗した周期はこれを使い、無ければ全て送って
  // ユーザー名は初期値に倒す（fail-open）。
  const lastProjectSettingsByDevice = new Map();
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
   * 警報しきい値の種（環境変数由来、移行待ちの間は旧
   * settings.yaml の値）をデバイスのプラグイン層へ書き込む。
   * キーがまだ無い場合だけ書き、既にある値と指示層（利用者の
   * 編集）には触らない。書き込みの失敗はログに残すだけで、
   * 収集・報告は止めない（次周期に再試行される）。
   */
  async function seedThresholds(target, entity) {
    if (!entity || typeof client.setPluginProperty !== "function") return;
    for (const entry of thresholdSeedDiff(entity, thresholdSeeds())) {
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
   * プロジェクト単位の設定（表示3値 pochi.display.* と SSH
   * ユーザー名 pochi.ssh.user）を解決する。戻り値は
   * {hidden: 収集を抑制する項目名の Set, sshUser: 文字列}。
   * デバイス→プロジェクトの対応はデバイスエンティティの
   * projectId で引く（targets は projectId を運ばない）。同じ
   * 周期に同じプロジェクトのデバイスが複数あっても、取得は
   * 周期内キャッシュ（projectCache: projectId ->
   * Promise<projectEntity|null>）で1回にまとめる。
   * 読み取りに失敗した周期（デバイス取得失敗で projectId が
   * 分からない場合を含む）は、直前に読めた設定があればそれを
   * 使い、無ければ全て送ってユーザー名は初期値（fail-open）。
   * 旧 settings.yaml の移行待ちの間は、旧値（項目 off と
   * sshUser）をフォールバックとして重ねる。報告自体は止めない。
   * プロジェクト取得を持たないクライアント（テスト用の差し替え
   * 等）では指定なしとして扱う。
   */
  async function fetchProjectSettings(target, entity, projectCache) {
    const fallback = () =>
      lastProjectSettingsByDevice.get(target.deviceId) ?? {
        hidden: new Set(legacySettings?.disabledItems ?? []),
        sshUser: sshUserFallback(),
      };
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
          return await client.fetchProject(projectId);
        } catch (error) {
          logError(
            `プロジェクト設定の取得に失敗しました (project ${projectId}): ${error instanceof Error ? error.message : error}`,
          );
          return null;
        }
      })();
      projectCache.set(projectId, pending);
    }
    const projectEntity = await pending;
    if (projectEntity === null) return fallback();
    const hidden = hiddenItemNames(projectEntity);
    // 移行待ちの旧項目 off は、移行が済むまで抑制として重ねる
    // （プラグイン層へ書かれた後は hiddenItemNames が拾う）。
    for (const itemName of legacySettings?.disabledItems ?? []) {
      hidden.add(itemName);
    }
    const resolved = {
      hidden,
      sshUser: resolveSshUser(projectEntity, sshUserFallback()),
    };
    lastProjectSettingsByDevice.set(target.deviceId, resolved);
    return resolved;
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
  function prepareFileDeclarations(target, sshUser, registryFiles, sshTimeoutMs, jumpSshUser) {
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
        sshUser,
        jumpSshUser: jumpSshUser ?? sshUser,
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
        entry.jumpSshUser ?? entry.sshUser,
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

  async function collectInfo(target, osIcons, projectCache) {
    // レジストリ（ファイル指定としきい値）は毎周期読み直す
    // （変更は次の周期から自然に効く）。取得に失敗した周期は
    // null になり、ファイル宣言は前回分を維持する。しきい値の
    // 種書き込みは SSH の成否と無関係に行う。
    const registry = await fetchRegistry(target);
    if (registry) await seedThresholds(target, registry.entity);
    // SSH タイムアウトはデバイス単位の ssh.timeout（指示層）。
    // レジストリ取得に失敗した周期・未設定・不正値は既定20秒。
    const sshTimeoutMs = resolveSshTimeoutMs(registry?.entity);
    // プロジェクト単位の設定: 表示3値が hidden（なし）の項目は
    // ステータス／スペックを問わず収集自体を省く（有効集合から
    // 外すと SSH セクションが組み立てられず、結果・警報・
    // description にも入らない）。SSH ユーザー名もここで解決する。
    const projectSettings = await fetchProjectSettings(
      target,
      registry?.entity,
      projectCache,
    );
    // デバイス上書き（pochi.ssh.user）があればそれ、無ければ
    // プロジェクト全体設定。踏み台側は全体設定のまま使う。
    const jumpSshUser = projectSettings.sshUser;
    const sshUser = resolveDeviceSshUser(registry?.entity, jumpSshUser);
    const enabled = new Set(
      COLLECTION_ITEMS.map((item) => item.name).filter(
        (name) => !projectSettings.hidden.has(name),
      ),
    );
    if (sshCollect) {
      try {
        const { properties, percents, tcpPorts } = await sshCollect(
          target.ip,
          osIcons,
          enabled,
          target.sshPort,
          sshUser,
          target.jumpRoute ?? null,
          sshTimeoutMs,
          jumpSshUser,
        );
        aliveByInfo.set(target.deviceId, "SSH");
        // properties の送り先はキーで固定（稼働系は status、
        // 素性は spec）。到達確認の active 判定は情報取得の成否に
        // 紐づけ、属性の成否は影響させない。
        const { statusProperties, specProperties } = splitProperties(properties);
        // 警報計算は収集した項目だけで決まる（hidden の項目は
        // percents に入らない）。しきい値はデバイスごとの
        // threshold.*（指示層＞プラグイン層の種＞種の値）で解決
        // する。深刻度は status 本体では
        // なく、該当キーの property に付けた alarm {level, message}
        // が担う（ouchi 側の再設計）。
        const thresholds = resolveThresholds(
          registry?.entity,
          thresholdSeeds(),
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
            sshUser,
            registry,
            sshTimeoutMs,
            jumpSshUser,
          );
          lastFileDeclarations.set(target.deviceId, fileProperties);
          Object.assign(report.properties, fileProperties);
        } else {
          const previous = lastFileDeclarations.get(target.deviceId);
          if (previous) Object.assign(report.properties, previous);
        }
        await reportDevice(target, report);
        await reportSpec(target, specProperties);
        // TCP Listen ポートはサービスのかけらとして保持する
        // （探索APIへは周期の終わりにまとめて報告する）。
        // tcpPorts が null は項目 hidden で収集を省いた場合で、
        // そのデバイス分を消す。undefined（材料不明）は直近を
        // 保持し、期限切れで落とす。
        tipsReporter.clear(registry?.entity?.projectId, target.deviceId);
        fragmentReporter.updateServices({
          deviceId: target.deviceId,
          projectId: registry?.entity?.projectId,
          ip: target.ip,
          ports: tcpPorts,
          jumpRoute: target.jumpRoute ?? null,
        });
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
          `情報取得に失敗しました: ${oneLine(target.deviceName)} (id=${target.deviceId}, ${sshUser}@${target.ip}${port}${viaJump}) 段階=${stage} 詳細=${detail}`,
        );
        // 認証失敗だけ Tips を出す（到達不可・タイムアウトと区別）。
        if (stage.includes("認証") && keypair?.publicKey) {
          tipsReporter.set(
            registry?.entity?.projectId,
            buildSshKeyTip({
              deviceId: target.deviceId,
              sshUser,
              publicKey: keypair.publicKey,
            }),
          );
        } else {
          tipsReporter.clear(registry?.entity?.projectId, target.deviceId);
        }
      }
    }
  }

  // ネットワーク巡回（探索かけら）の状態。監視周期とは
  // 別の周期で回し、スイープが長引いても監視を塞がないよう
  // 収集サイクルとは並行に走らせる（多重実行はしない）。
  let lastDiscoveryAt = null; // 最後に巡回を始めた時刻（ms）
  let discoveryPromise = null; // 実行中の巡回（多重実行防止と完了待ち用）
  const discoveryIntervalMs =
    (config.discoveryIntervalSeconds ?? DISCOVERY_INTERVAL_SECONDS) * 1000;

  /**
   * 巡回が期日なら始める（待たない）。有効化はネットワーク単位の
   * pochi.discovery のみで、全体スイッチは無い。ただし旧
   * settings.yaml の移行待ちで全体オフが書かれている間だけは
   * 回さない（移行完了のログで知らせてから通常に戻る）。
   * 失敗は runDiscovery 側でログに残り、監視本体には影響しない。
   * 戻り値は開始した巡回の Promise（テストと検証用。開始しな
   * ければ null）。
   */
  function maybeRunDiscovery() {
    if (legacySettings?.networkDiscovery === false) return null;
    if (discoveryPromise) return discoveryPromise;
    if (lastDiscoveryAt !== null && Date.now() - lastDiscoveryAt < discoveryIntervalMs) {
      return null;
    }
    if (typeof client.fetchNetworks !== "function") {
      return null;
    }
    // pluginId 未判明の間は runDiscovery 側でスキップされる。
    // その場合は期日を進めず、判明した次の周期ですぐ巡回する。
    if (client.pluginId) lastDiscoveryAt = Date.now();
    discoveryPromise = runDiscovery({
      client,
      ping,
      log,
      logError,
      fragments: fragmentReporter,
    })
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

  /**
   * ステータス監視OFFデバイスへ、有効化手順と公開鍵・実行
   * コマンドのPREを埋めたTipsを報告する。対象外はtargetsに
   * 載らないので、台帳のデバイス一覧で毎周期照合する。監視ONへ
   * 戻ったデバイスの monitoring-off だけ消し、同周期に認証失敗で
   * 立った ssh-key は残す。取得に失敗した周期は直近の報告を
   * 保持する（ttlで自然に消える）。公開鍵が無い・一覧取得を
   * 持たないクライアントでは何もしない。
   */
  async function reconcileMonitoringOffTips() {
    if (!keypair?.publicKey) return;
    if (typeof client.fetchDevices !== "function") return;
    let devices;
    try {
      devices = await client.fetchDevices();
    } catch (error) {
      logError(
        `監視OFFデバイスの照合に失敗しました: ${error instanceof Error ? error.message : error}`,
      );
      return;
    }
    if (!Array.isArray(devices)) return;
    let projectsById = new Map();
    if (typeof client.fetchProjects === "function") {
      try {
        const projects = await client.fetchProjects();
        if (Array.isArray(projects)) {
          projectsById = new Map(
            projects
              .filter((project) => Number.isInteger(project?.id))
              .map((project) => [project.id, project]),
          );
        }
      } catch {
        // 読めなければSSHユーザー名は初期値で出す。
        projectsById = new Map();
      }
    }
    for (const device of devices) {
      if (!Number.isInteger(device?.id)) continue;
      if (!Number.isInteger(device.projectId) || device.projectId <= 0) {
        continue;
      }
      // 詳細収集はステータス監視側: 死活のみのデバイスにも
      // 有効化手順を出す（旧 ouchi は monitorEnabled のみ）。
      if (
        (device.statusEnabled ?? device.monitorEnabled) === false
      ) {
        tipsReporter.set(
          device.projectId,
          buildMonitoringOffTip({
            deviceId: device.id,
            sshUser: resolveDeviceSshUser(
              device,
              resolveSshUser(
                projectsById.get(device.projectId) ?? null,
                sshUserFallback(),
              ),
            ),
            publicKey: keypair.publicKey,
          }),
        );
      } else {
        tipsReporter.clearIfId(device.projectId, device.id, "monitoring-off");
      }
    }
  }

  async function runCycle() {
    let targets;
    try {
      targets = await client.fetchTargets();
    } catch (error) {
      logError(`ouchi に接続できません: ${error instanceof Error ? error.message : error}`);
      return;
    }
    // 到達確認の対象は reachability だけ（死活監視とステータス
    // 監視は独立で、ステータスのみのデバイスへ ping しない）。
    // 踏み台経路は info 側にだけ載るので、両方に載るデバイスは
    // info 側の jumpRoute を借りる（直接 ping に落とさない判定）。
    const jumpRouteByDevice = new Map(
      targets.info.map((target) => [
        target.deviceId,
        target.jumpRoute ?? null,
      ]),
    );
    const activeTargets = targets.reachability.map((target) => ({
      deviceId: target.deviceId,
      deviceName: target.deviceName,
      ip: target.ip,
      jumpRoute: jumpRouteByDevice.get(target.deviceId) ?? null,
    }));
    log(
      `対象: 到達確認 ${activeTargets.length} 件 / 情報取得 ${targets.info.length} 件`,
    );
    // 旧 settings.yaml が残っていれば、収集の前にプラグイン層へ
    // 移行する（済むまでは旧値がフォールバックとして効く）。
    await migrateLegacySettings();
    // ネットワーク巡回は監視と並行に走らせる（期日でなければ
    // 何もしない）。
    void maybeRunDiscovery();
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
    // プロジェクト設定の取得は周期内でプロジェクトごとに
    // 1回にまとめる（同じプロジェクトのデバイスで共有する）。
    const projectCache = new Map();
    await runPool(targets.info, config.concurrency, (target) =>
      collectInfo(target, osIcons, projectCache).catch((error) => logError(`情報取得で例外: ${error}`)),
    );
    // サービスかけらを直近のインターフェースかけらと合わせて
    // プロジェクトごとに報告する。情報取得対象から外れた
    // デバイス分は落とす。失敗は保持係側でログに残り、例外は
    // 外へ出ない。
    fragmentReporter.retainServiceDevices(
      new Set(targets.info.map((target) => target.deviceId)),
    );
    await fragmentReporter.flush();
    await reconcileMonitoringOffTips();
    await tipsReporter.flush();
    await runPool(activeTargets, config.concurrency, (target) =>
      checkActive(target).catch((error) => logError(`到達確認で例外: ${error}`)),
    );
  }

  return {
    runCycle,
    /** ネットワーク巡回が期日なら始める（検証用に Promise を返す）。 */
    runDiscoveryIfDue: () => maybeRunDiscovery(),
    /** スロットのイベント処理（web.js の POST /events から呼ばれる）。 */
    handleSlotEvent: (event) => slot.handleEvent(event),
    /** コールバック（GET /file/... ・ /log/...）への応答（web.js から呼ばれる）。{status, content?} を返す。 */
    serveFileCallback,
    /** 旧 settings.yaml の移行を試みる（検証用。通常は周期の冒頭で走る）。 */
    migrateLegacySettings,
  };
}

async function resolveKeypair(config) {
  const { existsSync } = await import("node:fs");
  const { readFile, rm } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const client = new OuchiClient(config.ouchiUrl, {
    socketPath: config.ouchiSocketPath ?? null,
  });
  try {
    let keys = await client.fetchKeys();
    let monitor =
      keys.find((k) => k.purpose === "monitor" && k.isDefault) ??
      keys.find((k) => k.purpose === "monitor");
    if (!monitor) {
      const localPath = join(config.dataDir, "id_ed25519");
      if (existsSync(localPath)) {
        monitor = await client.createKey({
          name: "監視用",
          purpose: "monitor",
          privateKey: await readFile(localPath, "utf8"),
        });
        await rm(localPath, { force: true });
        await rm(`${localPath}.pub`, { force: true });
        log("pochi の鍵を ouchi へ移しました");
      } else {
        monitor = await client.createKey({ name: "監視用", purpose: "monitor" });
      }
    }
    // Wait briefly for the agent socket + identity.
    for (let i = 0; i < 50 && !existsSync(config.agentSocket); i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    if (existsSync(config.agentSocket)) {
      const { execFile } = await import("node:child_process");
      for (let i = 0; i < 50; i++) {
        const loaded = await new Promise((resolve) => {
          execFile("ssh-add", ["-l"], { env: { ...process.env, SSH_AUTH_SOCK: config.agentSocket } }, (error, stdout) =>
            resolve(!error && stdout.includes(monitor.fingerprint)),
          );
        });
        if (loaded) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      return {
        keyPath: null,
        agentSocket: config.agentSocket,
        publicKey: monitor.publicKey,
        fingerprint: monitor.fingerprint,
      };
    }
    logError("ouchi の SSH エージェントに接続できません。ローカル鍵へフォールバックします");
  } catch (error) {
    logError(`ouchi の鍵を取得できませんでした: ${error instanceof Error ? error.message : error}`);
  }
  return ensureKeypair(config.dataDir);
}

async function main() {
  const config = readConfig(process.env);
  // Keys live in ouchi (2026-12-28): pochi only borrows the
  // ssh-agent socket. A pre-existing local key is imported as
  // the monitor key once (authorized_keys on devices keep
  // working), then the local copy is removed. Fallback to the
  // local key only when ouchi / the agent is unreachable.
  const keypair = await resolveKeypair(config);
  if (keypair) {
    log(`SSH 公開鍵: ${keypair.fingerprint || "(フィンガープリント不明)"}${keypair.agentSocket ? " (ouchi エージェント)" : ""}`);
  } else {
    logError("SSH 鍵ペアを用意できませんでした。SSH 方式は無効で起動します");
  }
  const osIconsPath = await ensureOsIconsFile(config.dataDir);
  log(`OS→アイコン対応表: ${osIconsPath}（無ければ既定表で生成、編集可）`);
  const pochi = createPochi(config, { keypair });
  log(
    `起動しました (ouchi=${
      config.ouchiSocketPath
        ? `unix://${config.ouchiSocketPath} (fallback ${config.ouchiUrl})`
        : config.ouchiUrl
    }, 周期=${config.intervalSeconds}秒)`,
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
  // 受け口は POST /events とファイルコールバックだけ
  // （設定画面は廃止。設定は ouchi 側のプラグインプロパティ）。
  // Unix ソケットが設定されていればソケットで待ち受ける。
  // TCP は、ソケットが無い構成か POCHI_WEB_PORT を明示した
  // 場合だけ開く（同梱 compose はソケットのみで、8091 の
  // 公開は無い）。
  const webHandlers = {
    slotHandler: (body) => pochi.handleSlotEvent(body),
    fileCallbackHandler: (requestPath) => pochi.serveFileCallback(requestPath),
    onCycleDue,
  };
  if (config.pochiSocketPath) {
    try {
      prepareSocketPath(config.pochiSocketPath);
      const socketServer = createWebServer(webHandlers);
      socketServer.on("error", (error) =>
        logError(`受け口ソケットの公開に失敗しました: ${error.message}`),
      );
      socketServer.listen(config.pochiSocketPath, () => {
        restrictSocketPermissions(config.pochiSocketPath);
        log(`受け口を unix://${config.pochiSocketPath} で公開しました`);
      });
    } catch (error) {
      logError(
        `受け口ソケットを用意できませんでした: ${error instanceof Error ? error.message : error}`,
      );
    }
  }
  if (config.webPort > 0 && (!config.pochiSocketPath || config.webPortExplicit)) {
    const server = createWebServer(webHandlers);
    server.listen(config.webPort, () => log(`受け口を :${config.webPort} で公開しました`));
    server.on("error", (error) => logError(`受け口の公開に失敗しました: ${error.message}`));
  }
  log("tick の到着を待っています（tick が届くまで収集は始まりません）");
  const stop = () => process.exit(0);
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
