// ouchi API クライアント。契約（2026-12-10 の API 分割）:
// - GET /api/monitoring/targets が対象リストを返す（version 4）。
//   reachability: 監視対象のデバイス（デバイス単位。deviceId + ip）
//   info: 情報取得IFが割り当てられたデバイス（deviceId + ip。
//         URL・パスは渡されない。取得方法は pochi の責務。デバイスが
//         SSH ポートを指定している場合だけ sshPort が付く）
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
// レジストリの指示キー（pochi.file.files / pochi.log.files）は
// targets には載らないため、エンティティ取得 API
// （GET /api/devices/:id）で毎周期読み直す。

import { registryFilePaths } from "./files.js";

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
  constructor(baseUrl, { fetchImpl = fetch, timeoutMs = 10000 } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.fetch = fetchImpl;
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
   * デバイスのレジストリからファイル系の指示（pochi.file.files と
   * pochi.log.files のパス配列）を解決する。有効値の解決（指示層が
   * 優先）は files.js の規則どおり。取得の失敗は例外として呼び出し
   * 側へ伝える（呼び出し側はファイル無しで通常の収集を続ける）。
   */
  async fetchDeviceRegistryFiles(deviceId) {
    return registryFilePaths(await this.fetchDevice(deviceId));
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
}
