// ouchi API クライアント。契約（2026-12-10 の API 分割）:
// - GET /api/monitoring/targets が対象リストを返す（version 4）。
//   reachability: 監視対象のデバイス（デバイス単位。deviceId + ip）
//   info: 情報取得IFが割り当てられたデバイス（deviceId + ip。
//         URL・パスは渡されない。取得方法は pochi の責務。デバイスが
//         SSH ポートを指定している場合だけ sshPort が付く）
//   踏み台（jumpDeviceId）が指定されたデバイスでは info に
//   jumpRoute（接続順の配列、各ホップ {deviceId, deviceName, ip,
//   sshPort?}）が付き、pochi は明示 ProxyCommand で多段接続する
//   （経路の解決・循環検出は ouchi 側の責務）。
// - 到達確認の報告先は PUT /api/devices/:id/active
//   {active: boolean, message?} のみ（level / description は持たない。
//   2026-12-10 の契約簡素化）
// - ステータスの報告先は PUT /api/devices/:id/status
//   {description, properties}（properties は稼働系のみ）。本体に
//   level / message は無く、深刻度は各 property の alarm
//   {level, message} が担う（2026-12-10 のアラーム再設計）
// - 属性の報告先は資源ごとの個別エンドポイント（report の
//   category 方式は廃止）:
//   spec（構成＋識別情報）: PUT /api/devices/:id/spec {properties}
//   宛先は targets の report テンプレート（deviceSpec）からのみ
//   解決し、テンプレートが無い（旧 ouchi）場合は報告自体を
//   スキップする。
// - レジストリ指定ファイルの宣言（Files / Logs）は独立資源では
//   なく、status 報告の properties に同梱する（コールバック
//   パス方式。/api/devices/:id/file は廃止）。
// - サービスの報告先は PUT /api/services/:id/status（不変）
// targets が報告先テンプレートや旧形式（到達性の I/F 単位エントリ、
// info の url）を返してきた場合も受けられるよう、pochi 側で吸収する。
// レジストリの指示キー（pochi.file.files / pochi.log.files と
// デバイスごとの警報しきい値 pochi.threshold.*）は targets には
// 載らないため、エンティティ取得 API（GET /api/devices/:id）で
// 毎周期読み直す。しきい値の種はプラグイン層への書き込み API
// （PUT /api/plugin-properties/:entityType/:id、1キーずつ）で書く。
// 表示3値（pochi.display.*）と SSH ユーザー名（pochi.ssh.user）は
// プロジェクト指示層にあり、targets は projectId を運ばないため、
// デバイスエンティティの projectId から GET /api/projects/:id で
// 毎周期読み直す（hidden の項目は pochi が収集・送信しない。
// src/properties.js）。旧 settings.yaml の移行ではプロジェクト／
// デバイス一覧（GET /api/projects・GET /api/devices）も使う。
// ネットワーク巡回（src/discovery.js）は GET /api/networks で
// ネットワーク一覧を取り（応答にはレジストリ2層が含まれるので、
// ネットワークごとの有効化 pochi.discovery もここで読める）、
// 有効化され CIDR のあるものを ping スイープして結果を
// 探索かけら（PUT /api/projects/:id/discovery）へ報告する
// （pluginId は status 報告と同じ名乗り方式）。

import { existsSync } from "node:fs";
import { registryFilePaths } from "./files.js";
import { createUnixFetch } from "./unix.js";

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

/**
 * targets トップレベルの report テンプレート（"PUT /api/..." 形式）から
 * パスだけを取り出す。{id} は報告時に実IDへ置換する。
 */
export function parseReportTemplate(value) {
  if (typeof value !== "string") return null;
  const match = /^PUT\s+(\/\S+)$/.exec(value.trim());
  return match ? match[1] : null;
}

/**
 * targets の info に付く sshPort（任意）を検証する。1〜65535 の
 * 整数だけを採用し、それ以外（未指定・文字列・範囲外・小数）は
 * null（= 未指定。SSH の既定ポート 22 を使う）にする。不正値で
 * 収集全体を落とさないための吸収で、黙って既定に倒す。
 */
export function parseSshPort(value) {
  return Number.isInteger(value) && value >= 1 && value <= 65535 ? value : null;
}

// jumpRoute のホップ数上限。これを超える配列は不正として無視する
// （経路の解決は ouchi 側で済んでいるので、通常は数段に収まる）。
const JUMP_ROUTE_MAX_HOPS = 32;

/**
 * targets の info に付く jumpRoute（任意）を検証する。接続順の
 * 配列で、各ホップは {deviceId, deviceName, ip, sshPort?}。
 * 配列でない・空・32超、ホップがオブジェクトでない、ip が
 * 文字列でない・空・ホスト名／IP に使えない文字（空白・カンマ・@・
 * シェルのメタ文字等。ProxyCommand へ埋め込むため）を含む、
 * のいずれかなら全体を不正として null（= 踏み台なし。現行経路に
 * 落とす）にする。sshPort は parseSshPort で検証し、不正なら
 * 未指定（22）として扱う。不正な経路で収集・報告を止めないための
 * 吸収で、黙って直接接続に倒す。
 */
export function parseJumpRoute(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > JUMP_ROUTE_MAX_HOPS) {
    return null;
  }
  const hops = [];
  for (const hop of value) {
    if (!hop || typeof hop !== "object") return null;
    const ip = typeof hop.ip === "string" ? hop.ip.trim() : "";
    if (!ip || ip.startsWith("-") || !/^[A-Za-z0-9._:%[\]-]+$/.test(ip)) return null;
    hops.push({
      deviceId: hop.deviceId ?? null,
      deviceName: typeof hop.deviceName === "string" ? hop.deviceName : "",
      ip,
      sshPort: parseSshPort(hop.sshPort),
    });
  }
  return hops;
}

/** targets の応答を pochi の内部形式へ正規化する。 */
export function normalizeTargets(payload) {
  const root = payload && typeof payload === "object" ? payload : {};
  // 到達性はデバイス単位（v3）。旧形式の I/F 単位エントリが混ざって
  // いても、デバイスごとに最初の1件へ畳んで吸収する。
  const reachabilityByDevice = new Map();
  for (const entry of asArray(root.reachability)) {
    if (!entry || entry.deviceId == null || typeof entry.ip !== "string" || !entry.ip) {
      continue;
    }
    if (reachabilityByDevice.has(entry.deviceId)) continue;
    reachabilityByDevice.set(entry.deviceId, {
      deviceId: entry.deviceId,
      deviceName: entry.deviceName ?? "",
      ip: entry.ip,
    });
  }
  const reachability = [...reachabilityByDevice.values()];
  const info = asArray(root.info)
    .filter((entry) => entry && entry.deviceId != null)
    .map((entry) => {
      let ip = typeof entry.ip === "string" && entry.ip ? entry.ip : null;
      if (!ip && typeof entry.url === "string") {
        // 旧形式（b891432）: infoUrl からホスト部だけ取り出す。
        try {
          ip = new URL(entry.url).hostname || null;
        } catch {
          ip = null;
        }
      }
      return ip
        ? {
            deviceId: entry.deviceId,
            deviceName: entry.deviceName ?? "",
            ip,
            sshPort: parseSshPort(entry.sshPort),
            jumpRoute: parseJumpRoute(entry.jumpRoute),
            reportUrl: typeof entry.reportUrl === "string" ? entry.reportUrl : null,
          }
        : null;
    })
    .filter(Boolean);
  const report = root.report && typeof root.report === "object" ? root.report : {};
  return {
    version: typeof root.version === "number" ? root.version : null,
    timeoutSeconds: typeof root.timeoutSeconds === "number" ? root.timeoutSeconds : null,
    reportTemplates: {
      deviceActive: parseReportTemplate(report.deviceActive),
      deviceStatus: parseReportTemplate(report.deviceStatus),
      deviceSpec: parseReportTemplate(report.deviceSpec),
      serviceStatus: parseReportTemplate(report.serviceStatus),
    },
    reachability,
    info,
  };
}

export class OuchiClient {
  constructor(baseUrl, { fetchImpl = fetch, timeoutMs = 10000, socketPath = null } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    // Unix ソケットが設定されていれば API 呼び出しはそちらを
    // 優先する（共有ボリューム上の ouchi.sock）。ソケット
    // ファイルが無い間（ouchi 未起動・TCP のみの旧構成）は
    // 従来の TCP（baseUrl）へフォールバックする。判定は
    // 要求ごとに行うので、後から ouchi が起動しても拾える。
    this.socketPath = socketPath;
    this.fetch = socketPath
      ? (url, init) =>
          existsSync(socketPath)
            ? createUnixFetch(socketPath)(url, init)
            : fetchImpl(url, init)
      : fetchImpl;
    this.timeoutMs = timeoutMs;
    this.pluginId = null;
    this.reportTemplates = {
      deviceActive: null,
      deviceStatus: null,
      deviceSpec: null,
      serviceStatus: null,
    };
  }

  /**
   * ベース URL の差し替え（プラグイン基盤の connect イベントで
   * apiBaseUrl を受けたとき）。以後の API 呼び出しは新しい先を使う。
   * ソケットモードでは TCP フォールバック先の差し替えになる。
   */
  setBaseUrl(baseUrl) {
    this.baseUrl = String(baseUrl).replace(/\/+$/, "");
  }

  /**
   * 自分のプラグイン ID の差し替え（connect イベントで知らされる）。
   * status 報告に pluginId として同梱し、ファイルのコールバック
   * 先として ouchi に記録させる。未設定なら同梱しない。
   */
  setPluginId(pluginId) {
    this.pluginId =
      typeof pluginId === "number" && Number.isInteger(pluginId) && pluginId > 0
        ? pluginId
        : null;
  }

  async fetchKeys() {
    const response = await this.fetch(`${this.baseUrl}/api/keys`, {
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new Error(`鍵一覧の取得に失敗しました: HTTP ${response.status}`);
    const payload = await response.json();
    return Array.isArray(payload?.keys) ? payload.keys : [];
  }

  async createKey(body) {
    const response = await this.postJson(`${this.baseUrl}/api/keys`, body);
    if (!response.ok) throw new Error(`鍵の登録に失敗しました: HTTP ${response.status}`);
    return response.json();
  }

  async fetchTargets() {
    const response = await this.fetch(`${this.baseUrl}/api/monitoring/targets`, {
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`targets の取得に失敗しました: HTTP ${response.status}`);
    }
    const targets = normalizeTargets(await response.json());
    // 報告先は targets 同梱のテンプレートが正。無い間は既定パスで動く。
    this.reportTemplates = targets.reportTemplates;
    return targets;
  }

  /** デバイスのエンティティ（レジストリを含む）を1件取得する。 */
  async fetchDevice(deviceId) {
    const response = await this.fetch(`${this.baseUrl}/api/devices/${deviceId}`, {
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`デバイスの取得に失敗しました: HTTP ${response.status}`);
    }
    const payload = await response.json();
    // 応答はデバイスそのもの。将来のラップ形式（{device: ...}）も吸収する。
    return payload && typeof payload === "object" && payload.device && typeof payload.device === "object"
      ? payload.device
      : payload;
  }

  /**
   * プロジェクトのエンティティ（レジストリ2層を含む）を1件取得
   * する。スペック項目の表示3値（pochi.display.*）を読むため。
   * 取得の失敗は例外として伝える（呼び出し側は直前の設定か
   * 全送信に倒す）。
   */
  async fetchProject(projectId) {
    const response = await this.fetch(`${this.baseUrl}/api/projects/${projectId}`, {
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`プロジェクトの取得に失敗しました: HTTP ${response.status}`);
    }
    const payload = await response.json();
    // 応答はプロジェクトそのもの。将来のラップ形式（{project: ...}）も吸収する。
    return payload && typeof payload === "object" && payload.project && typeof payload.project === "object"
      ? payload.project
      : payload;
  }

  /**
   * デバイスのエンティティ（レジストリ2層を含む）をそのまま返す。
   * ファイル系の指示としきい値の解決は呼び出し側（files.js /
   * properties.js）が行う。取得の失敗は例外として伝える。
   */
  async fetchDeviceRegistry(deviceId) {
    return this.fetchDevice(deviceId);
  }

  /**
   * デバイスのレジストリからファイル系の指示（pochi.file.files と
   * pochi.log.files のパス配列）を解決する。有効値の解決（指示層が
   * 優先）は files.js の規則どおり。取得の失敗は例外として呼び出し
   * 側へ伝える（呼び出し側はファイル無しで通常の収集を続ける）。
   */
  async fetchDeviceRegistryFiles(deviceId) {
    return registryFilePaths(await this.fetchDevice(deviceId));
  }

  /**
   * プラグイン層へ1キー書き込む（しきい値の種書き込みと旧
   * settings.yaml の移行用）。ボディは {key, value} で値は文字列。
   * 指示層には触らない。
   */
  async setPluginPropertyFor(entityType, entityId, key, value) {
    return this.putJson(
      `${this.baseUrl}/api/plugin-properties/${entityType}/${entityId}`,
      { key, value },
    );
  }

  /** デバイスのプラグイン層へ1キー書き込む（しきい値の種書き込み用）。 */
  async setPluginProperty(deviceId, key, value) {
    return this.setPluginPropertyFor("devices", deviceId, key, value);
  }

  /** プロジェクト一覧（レジストリ2層を含む）を取得する。旧 settings.yaml の移行用。 */
  async fetchProjects() {
    const response = await this.fetch(`${this.baseUrl}/api/projects`, {
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`プロジェクト一覧の取得に失敗しました: HTTP ${response.status}`);
    }
    const payload = await response.json();
    return Array.isArray(payload) ? payload : [];
  }

  /** デバイス一覧（レジストリ2層を含む）を取得する。旧 settings.yaml の移行用。 */
  async fetchDevices() {
    const response = await this.fetch(`${this.baseUrl}/api/devices`, {
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`デバイス一覧の取得に失敗しました: HTTP ${response.status}`);
    }
    const payload = await response.json();
    return Array.isArray(payload) ? payload : [];
  }

  /** pochi.file.files のパス配列だけを解決する（fetchDeviceRegistryFiles の部分）。 */
  async fetchDeviceFilePaths(deviceId) {
    return (await this.fetchDeviceRegistryFiles(deviceId)).filePaths;
  }

  reportUrlFromTemplate(template, id, fallbackPath) {
    if (template) {
      return `${this.baseUrl}${template.replace("{id}", String(id))}`;
    }
    return `${this.baseUrl}${fallbackPath}`;
  }

  /** サービス一覧（全プロジェクト分）を取得する。初期セットアップの冪等判定用。 */
  async fetchServices() {
    const response = await this.fetch(`${this.baseUrl}/api/services`, {
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`サービス一覧の取得に失敗しました: HTTP ${response.status}`);
    }
    const payload = await response.json();
    return Array.isArray(payload) ? payload : [];
  }

  async postJson(url, body) {
    const response = await this.fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    return response;
  }

  /**
   * 台帳への作成・更新（初期セットアップ用）。失敗は HTTP
   * ステータスと応答本文の要約を例外にして伝える。
   */
  async createEntity(path, body) {
    const response = await this.postJson(`${this.baseUrl}${path}`, body);
    if (!response.ok) {
      throw new Error(`${path} の作成に失敗しました: HTTP ${response.status}`);
    }
    return response.json();
  }

  async updateEntity(path, body) {
    const response = await this.putJson(`${this.baseUrl}${path}`, body);
    if (!response.ok) {
      throw new Error(`${path} の更新に失敗しました: HTTP ${response.status}`);
    }
    return response.json();
  }

  async putJson(url, body) {
    const response = await this.fetch(url, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    return response;
  }

  /** 到達確認（デバイス単位）の報告。報告先が未実装（404）の間は失敗として返すだけにする。 */
  async reportDeviceActive(target, report) {
    const url =
      target.reportUrl ??
      this.reportUrlFromTemplate(
        this.reportTemplates.deviceActive,
        target.deviceId,
        `/api/devices/${target.deviceId}/active`,
      );
    return this.putJson(url, report);
  }

  async reportDeviceStatus(target, report) {
    const url =
      target.reportUrl ??
      this.reportUrlFromTemplate(
        this.reportTemplates.deviceStatus,
        target.deviceId,
        `/api/devices/${target.deviceId}/status`,
      );
    return this.putJson(
      url,
      this.pluginId ? { ...report, pluginId: this.pluginId } : report,
    );
  }

  /**
   * spec（構成＋識別情報）の報告。ボディは {properties} のみ。
   * 宛先は targets の deviceSpec テンプレートのみから解決する。
   * テンプレートが無い（旧 ouchi）場合は送信せず、null を返して
   * 「スキップ」を呼び出し側へ伝える。
   */
  async reportDeviceSpec(target, properties) {
    const template = this.reportTemplates.deviceSpec;
    if (!template) return null;
    const url = `${this.baseUrl}${template.replace("{id}", String(target.deviceId))}`;
    return this.putJson(url, { properties });
  }

  /**
   * ネットワーク一覧（全プロジェクト分）を取得する。ネットワーク
   * 巡回（src/discovery.js）が CIDR のあるネットワークを探す
   * ために使う。応答はネットワークの配列で、各要素は
   * {id, name, cidr, ...}。
   */
  async fetchNetworks() {
    const response = await this.fetch(`${this.baseUrl}/api/networks`, {
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`ネットワーク一覧の取得に失敗しました: HTTP ${response.status}`);
    }
    const payload = await response.json();
    return Array.isArray(payload) ? payload : [];
  }

  /**
   * 探索結果（インターフェース／サービスのかけら）の報告
   * （PUT /api/projects/:id/discovery、プロジェクト＋プラグイン
   * ごとのスロット全量置換）。report は {ttlSeconds, interfaces,
   * services} で、pluginId は必須（送信元ごとにスロットが
   * 分かれる）なのでここで名乗る。未判明の間は呼び出し側
   * （src/discovery.js のかけら報告）が送らない。
   */
  async reportDiscovery(projectId, report) {
    const body = { ...report };
    if (this.pluginId) body.pluginId = this.pluginId;
    return this.putJson(
      `${this.baseUrl}/api/projects/${projectId}/discovery`,
      body,
    );
  }

  /** Tips（揮発）の報告（PUT /api/projects/:id/tips、全量置換）。 */
  async reportTips(projectId, report) {
    const body = { ...report };
    if (this.pluginId) body.pluginId = this.pluginId;
    return this.putJson(`${this.baseUrl}/api/projects/${projectId}/tips`, body);
  }

  /**
   * レポートを ouchi の受信箱へ投函する（POST /api/plugin-events、
   * CloudEvents 1.0 structured）。冪等キーは (source, id) で、id は
   * 呼び出し側が実行ごとに一意な値を渡す。pluginId は登録済みの
   * 自分の ID が必須なので、未判明なら送らずに例外にする。
   * 失敗（HTTP エラー含む）は例外として伝える。
   */
  async postReport({ id, projectId, title, blocks, level = "info" }) {
    if (!this.pluginId) {
      throw new Error("プラグインIDが未判明のためレポートを送れません");
    }
    const response = await this.fetch(`${this.baseUrl}/api/plugin-events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        specversion: "1.0",
        id,
        source: "pochi.local",
        type: "report",
        time: new Date().toISOString(),
        data: { pluginId: this.pluginId, projectId, level, title, blocks },
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`レポートの投函に失敗しました: HTTP ${response.status}`);
    }
    return response;
  }
}
