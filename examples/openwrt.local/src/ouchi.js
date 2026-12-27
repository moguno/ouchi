// ouchi API の最小クライアント。このプラグインが使うのは
// GET /api/networks（対象ネットワークの選択肢と CIDR）と
// PUT /api/projects/:id/discovery（リース観測の探索かけら
// 報告）だけ。
//
// pluginId は登録済みプラグインの数値 ID で、connect / tick
// イベントで ouchi から知らされる（探索かけら契約は必須。
// 匿名スロットは無い）。未判明の間は報告しない。

import { buildReportBody } from "./leases.js";

export class OuchiClient {
  constructor({ baseUrl, fetchImpl = fetch, timeoutMs = 5000 } = {}) {
    this.baseUrl = baseUrl;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.pluginId = null;
  }

  setBaseUrl(baseUrl) {
    this.baseUrl = baseUrl;
  }

  setPluginId(pluginId) {
    this.pluginId =
      typeof pluginId === "number" && Number.isInteger(pluginId) && pluginId > 0
        ? pluginId
        : null;
  }

  async request(path, init = {}) {
    if (!this.baseUrl) throw new Error("ouchi の API ベース URL が未確定です");
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      let detail = "";
      try {
        detail = (await response.text()).slice(0, 200);
      } catch {
        detail = "";
      }
      throw new Error(
        `ouchi API ${path} が HTTP ${response.status} を返しました${detail ? `: ${detail}` : ""}`,
      );
    }
    return response.json();
  }

  listNetworks() {
    return this.request("/api/networks");
  }

  /** リース観測を探索かけらとして報告する。戻り値は ouchi の
   * スロット確認応答。 */
  reportDiscovery(projectId, entries) {
    if (!this.pluginId) {
      throw new Error("プラグイン ID が未判明のため報告できません");
    }
    return this.request(`/api/projects/${projectId}/discovery`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(buildReportBody(this.pluginId, entries)),
    });
  }
}
