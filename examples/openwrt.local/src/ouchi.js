// ouchi API の最小クライアント。このプラグインが使うのは
// GET /api/networks（対象ネットワークの選択肢と CIDR）と
// PUT /api/networks/:id/active-macs（リース観測の報告）だけ。
//
// pluginId は登録済みプラグインの数値 ID で、connect / tick
// イベントで ouchi から知らされる（active-macs 契約は必須。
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

  /** リース観測を報告する。戻り値は ouchi のスロット確認応答。 */
  reportActiveMacs(networkId, entries) {
    if (!this.pluginId) {
      throw new Error("プラグイン ID が未判明のため報告できません");
    }
    return this.request(`/api/networks/${networkId}/active-macs`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(buildReportBody(this.pluginId, entries)),
    });
  }
}
