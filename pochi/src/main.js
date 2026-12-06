// pochi.local — ouchi.local 同梱の簡易監視プログラム。
//
// 監視はデバイスごとに上から順番に試す統一フロー（2026-12-06 決定）:
// 1. Prometheus Node Exporter（:9100/metrics、pochi 側の知識）
// 2. SSH（ouchi ユーザー＋pochi の公開鍵で /proc と df を読む）
// 3. ping（死活のみ。ping は最低のフォールバック）
// 情報が入手できた時点で打ち切る。Exporter / SSH でアクセスできた
// デバイスは生きているものとして扱い、そのインターフェースの到達性
// 報告は ping なしで healthy にする。
// 報告先: デバイスの稼働系（CPU・Memory・Disks）は
// PUT /api/devices/:id/status、静的情報（OS・型番等）は
// PUT /api/devices/:id/spec、インターフェースの到達性は
// PUT /api/interfaces/:id/monitoring。spec も status と同じ周期で
// 毎回送る（ouchi 側の spec はメモリ内保持で再起動すると消えるため、
// 送り忘れの心配がないよう単純に毎周期送る方式にした）。
//
// 対象は毎周期 ouchi から取得し直すので、台帳の変更に自動で追随する。
// pochi は何も管理しない: 永続化するのは SSH 鍵ペアと、ユーザーが編集
// できる OS→アイコン対応表（os-icons.yaml）だけで、成功した方式や
// CPU カウンタの前回値はメモリにしか持たない。

import {
  parseMetrics,
  cpuSnapshot,
  cpuUsagePercent,
  buildDeviceReport,
  splitProperties,
  levelForPercents,
  describeReport,
} from "./metrics.js";
import { runPing, levelForPingLoss } from "./ping.js";
import { collectViaSsh } from "./ssh.js";
import { ensureKeypair } from "./keys.js";
import { ensureOsIconsFile, loadOsIcons } from "./os-icons.js";
import { createWebServer } from "./web.js";
import { OuchiClient } from "./ouchi.js";
import path from "node:path";

function readConfig(env) {
  const number = (name, fallback) => {
    const value = Number(env[name]);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  return {
    ouchiUrl: env.OUCHI_URL ?? "http://ouchi-portal:3000",
    intervalSeconds: number("POCHI_INTERVAL_SECONDS", 60),
    exporterPort: number("POCHI_EXPORTER_PORT", 9100),
    exporterPath: env.POCHI_EXPORTER_PATH ?? "/metrics",
    exporterTimeoutMs: number("POCHI_EXPORTER_TIMEOUT_MS", 5000),
    pingCount: number("POCHI_PING_COUNT", 3),
    thresholds: {
      warn: number("POCHI_WARN_PERCENT", 85),
      err: number("POCHI_ERR_PERCENT", 95),
    },
    concurrency: number("POCHI_CONCURRENCY", 5),
    dataDir: env.POCHI_DATA_DIR ?? "data",
    sshUser: env.POCHI_SSH_USER ?? "ouchi",
    sshTimeoutMs: number("POCHI_SSH_TIMEOUT_MS", 15000),
    // "0" を明示したら静的ページを出さない。
    webPort: env.POCHI_WEB_PORT === "0" ? 0 : number("POCHI_WEB_PORT", 8080),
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
  const fetchImpl = deps.fetchImpl ?? fetch;
  const keypair = deps.keypair ?? null; // {keyPath, publicKey, fingerprint} | null
  const sshCollect =
    deps.sshCollect ??
    (keypair
      ? (ip, osIcons) =>
          collectViaSsh(ip, {
            keyPath: keypair.keyPath,
            knownHostsPath: path.join(config.dataDir, "known_hosts"),
            user: config.sshUser,
            timeoutMs: config.sshTimeoutMs,
            osIcons,
          })
      : null);
  const loadIcons = deps.loadOsIcons ?? (() => loadOsIcons(config.dataDir));
  const previousCpu = new Map(); // deviceId -> cpuSnapshot
  const lastMethod = new Map(); // deviceId -> "exporter" | "ssh"（メモリ内だけ）
  // 今周期、情報取得に成功した deviceId|ip -> 方式名。到達性報告で使う。
  let aliveByInfo = new Map();
  let pingUnavailableWarned = false;
  let osIconsBroken = false;

  async function checkReachability(target) {
    const aliveMethod = aliveByInfo.get(`${target.deviceId}|${target.ip}`);
    if (aliveMethod) {
      const response = await client.reportInterfaceMonitoring(target, {
        level: "healthy",
        description: `${aliveMethod} で到達確認`,
      });
      if (!response.ok && response.status !== 404) {
        logError(
          `監視報告に失敗しました (${target.deviceName}/${target.interfaceName}): HTTP ${response.status}`,
        );
      }
      return;
    }
    const result = await ping(target.ip, { count: config.pingCount });
    if (result.kind === "unavailable") {
      if (!pingUnavailableWarned) {
        pingUnavailableWarned = true;
        logError(`到達性チェックをスキップします: ${result.reason}`);
      }
      return;
    }
    pingUnavailableWarned = false;
    const level = levelForPingLoss(result.lossPercent);
    const report = { level, description: `ping loss ${result.lossPercent}%` };
    if (level !== "healthy") {
      report.message = `ping ロス ${result.lossPercent}%`;
    }
    const response = await client.reportInterfaceMonitoring(target, report);
    if (!response.ok && response.status !== 404) {
      logError(
        `監視報告に失敗しました (${target.deviceName}/${target.interfaceName}): HTTP ${response.status}`,
      );
    }
  }

  async function tryExporter(target, osIcons) {
    const url = `http://${target.ip}:${config.exporterPort}${config.exporterPath}`;
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(config.exporterTimeoutMs),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const byName = parseMetrics(await response.text());
    const snapshot = cpuSnapshot(byName);
    const usage = cpuUsagePercent(previousCpu.get(target.deviceId), snapshot);
    if (snapshot) previousCpu.set(target.deviceId, snapshot);
    return buildDeviceReport(byName, usage, osIcons);
  }

  async function reportDevice(target, report) {
    const response = await client.reportDeviceStatus(target, report);
    if (!response.ok) {
      logError(`ステータス報告に失敗しました (${target.deviceName}): HTTP ${response.status}`);
    }
  }

  /**
   * spec（静的情報）を status と同じ周期で毎回送る。ouchi 側の spec は
   * メモリ内保持で再起動すると消えるので、送信タイミングの管理は持たず
   * 情報取得に成功した周期では必ず送る。取れたキーが0件なら送らない。
   * 失敗（404・400・通信エラー）はログに残すだけで、ステータス報告・
   * 到達性報告に影響させない（例外は外へ出さない）。
   */
  async function reportSpec(target, specProperties) {
    if (Object.keys(specProperties).length === 0) return;
    try {
      const response = await client.reportDeviceSpec(target, specProperties);
      if (!response.ok) {
        logError(`spec 報告に失敗しました (${target.deviceName}): HTTP ${response.status}`);
      }
    } catch (error) {
      logError(
        `spec 報告に失敗しました (${target.deviceName}): ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  async function collectInfo(target, osIcons) {
    // 前回成功した方式を先に試す（メモリ内だけの記憶）。
    const methods = [
      { name: "exporter", label: "Prometheus Node Exporter", run: () => tryExporter(target, osIcons) },
      ...(sshCollect ? [{ name: "ssh", label: "SSH", run: () => sshCollect(target.ip, osIcons) }] : []),
    ];
    const preferred = lastMethod.get(target.deviceId);
    if (preferred) methods.sort((a, b) => (a.name === preferred ? -1 : b.name === preferred ? 1 : 0));

    let lastError = null;
    for (const method of methods) {
      try {
        const { properties, percents } = await method.run();
        lastMethod.set(target.deviceId, method.name);
        aliveByInfo.set(`${target.deviceId}|${target.ip}`, method.label);
        // properties は稼働系（status）と静的情報（spec）に送り分ける。
        // 到達性の healthy 判定は従来どおり情報取得と status 報告の
        // 成否に紐づけ、spec の成否は影響させない。
        const { statusProperties, specProperties } = splitProperties(properties);
        const levelInfo = levelForPercents(percents, config.thresholds);
        const { description, message } = describeReport(percents, levelInfo);
        const report = { level: levelInfo.level, description, properties: statusProperties };
        if (message) report.message = message;
        await reportDevice(target, report);
        await reportSpec(target, specProperties);
        return;
      } catch (error) {
        lastError = error;
      }
    }

    // どちらの方法でも情報を入手できない: 最後の手段として ping で
    // 死活だけを確認する（ping は最低のフォールバック）。
    previousCpu.delete(target.deviceId);
    lastMethod.delete(target.deviceId);
    const result = await ping(target.ip, { count: config.pingCount }).catch(() => ({
      kind: "unavailable",
      reason: "ping 実行に失敗しました",
    }));
    if (result.kind === "result" && result.lossPercent < 100) {
      await reportDevice(target, {
        level: "warning",
        description: "情報取得不可（ping 応答あり）",
        message: "情報を取得できません",
      });
      return;
    }
    const reason = lastError instanceof Error ? lastError.message : String(lastError ?? "不明");
    await reportDevice(target, {
      level: "err",
      description: `到達不能: ${reason}`.slice(0, 200),
      message: "通信不能",
    });
  }

  async function runCycle() {
    let targets;
    try {
      targets = await client.fetchTargets();
    } catch (error) {
      logError(`ouchi に接続できません: ${error instanceof Error ? error.message : error}`);
      return;
    }
    log(
      `対象: 到達性 ${targets.reachability.length} 件 / 情報取得 ${targets.info.length} 件`,
    );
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
    // 情報取得を先に行い、成功したデバイスは到達性で ping を省く。
    aliveByInfo = new Map();
    await runPool(targets.info, config.concurrency, (target) =>
      collectInfo(target, osIcons).catch((error) => logError(`情報取得で例外: ${error}`)),
    );
    await runPool(targets.reachability, config.concurrency, (target) =>
      checkReachability(target).catch((error) => logError(`到達性チェックで例外: ${error}`)),
    );
  }

  return { runCycle };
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
  if (config.webPort > 0) {
    const server = createWebServer({
      publicKey: keypair?.publicKey ?? "",
      fingerprint: keypair?.fingerprint ?? "",
    });
    server.listen(config.webPort, () => log(`静的ページを :${config.webPort} で公開しました`));
    server.on("error", (error) => logError(`静的ページの公開に失敗しました: ${error.message}`));
  }
  log(
    `起動しました (ouchi=${config.ouchiUrl}, 周期=${config.intervalSeconds}秒, exporter=:${config.exporterPort}${config.exporterPath})`,
  );
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await pochi.runCycle();
    } finally {
      running = false;
    }
  };
  await tick();
  const timer = setInterval(tick, config.intervalSeconds * 1000);
  const stop = () => {
    clearInterval(timer);
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
