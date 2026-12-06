// ouchi API クライアント。契約（2026-12-05 確定設計）:
// - GET /api/monitoring/targets が対象リストを返す。
//   reachability: 監視フラグのあるインターフェース（interfaceId + ip）
//   info: 情報取得IFが割り当てられたデバイス（deviceId + ip のみ。
//         URL・ポート・パスは渡されない。取得方法は pochi の責務）
// - 監視（到達性）の報告先は PUT /api/interfaces/:id/monitoring
//   {level, description?, message?}（properties は持たない）
// - ステータスの報告先は PUT /api/devices/:id/status
//   {level, description, properties?, message?}（properties は稼働系のみ）
// - spec（静的情報）の報告先は PUT /api/devices/:id/spec
//   {properties} のみ（level 等を含めると 400）
// targets が報告先テンプレートや旧形式（info の url）を返してきた場合も
// 受けられるよう、pochi 側で吸収する。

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

/** targets の応答を pochi の内部形式へ正規化する。 */
export function normalizeTargets(payload) {
  const root = payload && typeof payload === "object" ? payload : {};
  const reachability = asArray(root.reachability)
    .filter((entry) => entry && entry.interfaceId != null && typeof entry.ip === "string" && entry.ip)
    .map((entry) => ({
      deviceId: entry.deviceId ?? null,
      deviceName: entry.deviceName ?? "",
      interfaceId: entry.interfaceId,
      interfaceName: entry.interfaceName ?? "",
      ip: entry.ip,
      reportUrl: typeof entry.reportUrl === "string" ? entry.reportUrl : null,
    }));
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
            reportUrl: typeof entry.reportUrl === "string" ? entry.reportUrl : null,
          }
        : null;
    })
    .filter(Boolean);
  const report = root.report && typeof root.report === "object" ? root.report : {};
  return {
    timeoutSeconds: typeof root.timeoutSeconds === "number" ? root.timeoutSeconds : null,
    reportTemplates: {
      interfaceMonitoring: parseReportTemplate(report.interfaceMonitoring),
      deviceStatus: parseReportTemplate(report.deviceStatus),
      deviceSpec: parseReportTemplate(report.deviceSpec),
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
    this.reportTemplates = { interfaceMonitoring: null, deviceStatus: null, deviceSpec: null };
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

  /** 到達性の報告。報告先が未実装（404）の間は失敗として返すだけにする。 */
  async reportInterfaceMonitoring(target, report) {
    const url =
      target.reportUrl ??
      this.reportUrlFromTemplate(
        this.reportTemplates.interfaceMonitoring,
        target.interfaceId,
        `/api/interfaces/${target.interfaceId}/monitoring`,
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
    return this.putJson(url, report);
  }

  /** spec（静的情報）の報告。ボディは {properties} のみ。 */
  async reportDeviceSpec(target, properties) {
    const url = this.reportUrlFromTemplate(
      this.reportTemplates.deviceSpec,
      target.deviceId,
      `/api/devices/${target.deviceId}/spec`,
    );
    return this.putJson(url, { properties });
  }
}
