// リース観測の本体。60秒周期（tick 駆動、slot.js）で:
// 1. ルーターへ SSH し /tmp/dhcp.leases を読む
// 2. 期限切れ等を除いて entries にする（leases.js）
// 3. 設定で選んだネットワークのプロジェクトへ探索かけらとして報告する
//
// 資格情報は専用鍵のみ（keys.js）。SSH はシステム ssh の
// 子プロセスで、鍵認証だけを許しパスワード認証へは落ちない。
// known_hosts はデータボリュームに置き TOFU（accept-new）。
// 失敗しても例外を外へ投げず、状態に残して次周期に任せる
// （ルーター再起動や鍵未登録の間もプラグイン自体は落ちない）。
import { execFile } from "node:child_process";
import path from "node:path";
import { parseLeases } from "./leases.js";

/** ssh の引数を組み立てる。接続先は root（OpenWrt の管理ユーザー）。 */
export function buildSshArgs(routerAddress, { keyPath, knownHostsPath }) {
  return [
    "-i", keyPath,
    "-o", "BatchMode=yes",
    "-o", "IdentitiesOnly=yes",
    "-o", "PreferredAuthentications=publickey",
    "-o", "PasswordAuthentication=no",
    "-o", "StrictHostKeyChecking=accept-new",
    "-o", `UserKnownHostsFile=${knownHostsPath}`,
    "-o", "ConnectTimeout=10",
    `root@${routerAddress}`,
    "cat /tmp/dhcp.leases",
  ];
}

function readLeasesViaSsh(routerAddress, { keyPath, knownHostsPath, exec }) {
  const args = buildSshArgs(routerAddress, { keyPath, knownHostsPath });
  return new Promise((resolve, reject) => {
    exec(
      "ssh",
      args,
      { timeout: 20000, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          const detail =
            (stderr ?? "").trim().split("\n").filter(Boolean).pop() ||
            error.message;
          reject(new Error(`ルーターへの SSH に失敗しました: ${detail}`));
          return;
        }
        resolve(stdout ?? "");
      },
    );
  });
}

export class LeaseObserver {
  constructor({
    client,
    getSettings,
    keypair,
    dataDir,
    exec = execFile,
    now = () => Date.now(),
    log = () => {},
    logError = () => {},
  } = {}) {
    this.client = client;
    this.getSettings = getSettings;
    this.keypair = keypair; // ensureKeypair の戻り値。null なら鍵なし
    this.knownHostsPath = path.join(dataDir, "known_hosts");
    this.exec = exec;
    this.now = now;
    this.log = log;
    this.logError = logError;
    this.running = false;
    // 設定画面の「いまの状態」用。
    this.lastAttemptAt = null;
    this.lastReportAt = null;
    this.lastCount = null;
    this.lastError = null;
  }

  state() {
    return {
      lastAttemptAt: this.lastAttemptAt,
      lastReportAt: this.lastReportAt,
      lastCount: this.lastCount,
      lastError: this.lastError,
    };
  }

  /**
   * 観測を1回回す。戻り値は結果の要約で、例外は投げない。
   * 未選択ネットワーク・pluginId 未判明の間は報告しない
   * （エラーではなく待ち状態として扱う）。
   */
  async runOnce() {
    if (this.running) return { skipped: "running" };
    const settings = this.getSettings();
    if (!settings.networkId) return { skipped: "no-network" };
    if (!this.client.pluginId) return { skipped: "no-plugin-id" };
    if (!this.keypair) {
      this.lastError = "SSH 鍵ペアを用意できていません";
      return { error: this.lastError };
    }
    this.running = true;
    this.lastAttemptAt = this.now();
    try {
      // 対象ネットワークの存在と CIDR を毎回確認する。CIDR 外の
      // リースを送ると報告全体が 400 になるため、絞り込みにも使う。
      const networks = await this.client.listNetworks();
      const network = (Array.isArray(networks) ? networks : []).find(
        (candidate) => Number(candidate.id) === settings.networkId,
      );
      if (!network) {
        throw new Error(
          `対象ネットワーク（id: ${settings.networkId}）が ouchi に見つかりません`,
        );
      }
      const text = await readLeasesViaSsh(settings.routerAddress, {
        keyPath: this.keypair.keyPath,
        knownHostsPath: this.knownHostsPath,
        exec: this.exec,
      });
      const entries = parseLeases(text, {
        nowSeconds: Math.floor(this.now() / 1000),
        cidr: network.cidr ?? null,
      });
      if (!Number.isInteger(network.projectId)) {
        throw new Error(
          `対象ネットワーク（id: ${settings.networkId}）のプロジェクトが分かりません`,
        );
      }
      await this.client.reportDiscovery(network.projectId, entries);
      this.lastReportAt = this.now();
      this.lastCount = entries.length;
      this.lastError = null;
      this.log(
        `リース観測を報告しました (network=${network.name}, ${entries.length}件)`,
      );
      return { reported: entries.length };
    } catch (error) {
      this.lastError =
        error instanceof Error ? error.message : String(error);
      this.logError(`リース観測に失敗しました: ${this.lastError}`);
      return { error: this.lastError };
    } finally {
      this.running = false;
    }
  }
}
