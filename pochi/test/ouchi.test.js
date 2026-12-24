import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeTargets, parseSshPort, parseJumpRoute, OuchiClient } from "../src/ouchi.js";

test("normalizeTargets: v3 のデバイス単位 reachability を通す", () => {
  const targets = normalizeTargets({
    version: 3,
    timeoutSeconds: 300,
    reachability: [
      { deviceId: 1, deviceName: "host-a", ip: "192.168.0.19" },
      { deviceId: 2, deviceName: "host-b", ip: "" },
      { deviceName: "host-c", ip: "192.168.0.21" },
    ],
    info: [{ deviceId: 1, deviceName: "host-a", ip: "192.168.0.19" }],
  });
  assert.equal(targets.version, 3);
  assert.equal(targets.reachability.length, 1);
  assert.deepEqual(targets.reachability[0], {
    deviceId: 1,
    deviceName: "host-a",
    ip: "192.168.0.19",
  });
  assert.equal(targets.info.length, 1);
  assert.equal(targets.info[0].ip, "192.168.0.19");
});

test("normalizeTargets: 旧形式の I/F 単位 reachability はデバイス単位へ畳む", () => {
  const targets = normalizeTargets({
    version: 2,
    reachability: [
      { deviceId: 1, deviceName: "host-a", interfaceId: 10, interfaceName: "eth0", ip: "192.168.0.19" },
      { deviceId: 1, deviceName: "host-a", interfaceId: 11, interfaceName: "eth1", ip: "192.168.0.20" },
      { deviceId: 2, deviceName: "host-b", interfaceId: 12, interfaceName: "eth0", ip: "192.168.0.21" },
    ],
    info: [],
  });
  // 同じデバイスの複数 I/F は1件（最初の IP）へ畳まれる
  assert.deepEqual(targets.reachability, [
    { deviceId: 1, deviceName: "host-a", ip: "192.168.0.19" },
    { deviceId: 2, deviceName: "host-b", ip: "192.168.0.21" },
  ]);
});

test("normalizeTargets: 旧形式 info.url からホストを取り出す", () => {
  const targets = normalizeTargets({
    info: [{ deviceId: 2, url: "http://192.168.0.32:8080/status" }],
  });
  assert.equal(targets.info[0].ip, "192.168.0.32");
});

test("normalizeTargets: 不正な応答でも落ちない", () => {
  const empty = normalizeTargets(null);
  assert.equal(empty.timeoutSeconds, null);
  assert.equal(empty.version, null);
  assert.deepEqual(empty.reachability, []);
  assert.deepEqual(empty.info, []);
  assert.deepEqual(normalizeTargets("x").info, []);
});

test("normalizeTargets: トップレベルの report テンプレートを読む", () => {
  const targets = normalizeTargets({
    report: {
      deviceActive: "PUT /api/devices/{id}/active",
      deviceStatus: "PUT /api/devices/{id}/status",
      deviceSpec: "PUT /api/devices/{id}/spec",
      serviceStatus: "PUT /api/services/{id}/status",
    },
  });
  assert.equal(targets.reportTemplates.deviceActive, "/api/devices/{id}/active");
  assert.equal(targets.reportTemplates.deviceStatus, "/api/devices/{id}/status");
  assert.equal(targets.reportTemplates.deviceSpec, "/api/devices/{id}/spec");
  assert.equal(targets.reportTemplates.serviceStatus, "/api/services/{id}/status");
});

test("OuchiClient: fetchTargets で得たテンプレートを報告先に使う", async () => {
  const calls = [];
  const client = new OuchiClient("http://ouchi:3000", {
    fetchImpl: async (url, init) => {
      calls.push(url);
      if (url.endsWith("/api/monitoring/targets")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            report: { deviceStatus: "PUT /api/v2/devices/{id}/status" },
            info: [],
            reachability: [],
          }),
        };
      }
      return { ok: true, status: 200 };
    },
  });
  await client.fetchTargets();
  await client.reportDeviceStatus({ deviceId: 7 }, { level: "healthy", description: "ok" });
  assert.equal(calls[1], "http://ouchi:3000/api/v2/devices/7/status");
});

test("OuchiClient: 報告先 URL を組み立てる（active はデバイス単位）", async () => {
  const calls = [];
  const client = new OuchiClient("http://ouchi:3000/", {
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200 };
    },
  });
  await client.reportDeviceActive({ deviceId: 10 }, { active: true });
  await client.reportDeviceStatus({ deviceId: 1 }, { level: "healthy", description: "ok" });
  assert.equal(calls[0].url, "http://ouchi:3000/api/devices/10/active");
  assert.equal(calls[1].url, "http://ouchi:3000/api/devices/1/status");
  assert.equal(calls[0].init.method, "PUT");
  // active のボディは {active, message?} だけ（level / description は無い）
  assert.deepEqual(JSON.parse(calls[0].init.body), { active: true });
  // pluginId 未設定の status 報告には pluginId を同梱しない
  assert.deepEqual(JSON.parse(calls[1].init.body), {
    level: "healthy",
    description: "ok",
  });
});

test("OuchiClient: setPluginId 後は status 報告に pluginId を同梱する", async () => {
  const calls = [];
  const client = new OuchiClient("http://ouchi:3000", {
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200 };
    },
  });
  client.setPluginId(2);
  await client.reportDeviceStatus(
    { deviceId: 1 },
    { description: "ok", properties: {} },
  );
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    description: "ok",
    properties: {},
    pluginId: 2,
  });
  // 不正な ID は採用しない
  client.setPluginId(-1);
  assert.equal(client.pluginId, null);
});

test("OuchiClient: reportDeviceActive は targets のテンプレートを使う", async () => {
  const calls = [];
  const client = new OuchiClient("http://ouchi:3000", {
    fetchImpl: async (url, init) => {
      calls.push(url);
      if (url.endsWith("/api/monitoring/targets")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            report: { deviceActive: "PUT /api/v2/devices/{id}/active" },
            info: [],
            reachability: [],
          }),
        };
      }
      return { ok: true, status: 200 };
    },
  });
  await client.fetchTargets();
  await client.reportDeviceActive({ deviceId: 7 }, { active: false, message: "ping 応答なし" });
  assert.equal(calls[1], "http://ouchi:3000/api/v2/devices/7/active");
});

test("OuchiClient: reportDeviceSpec は {properties} だけを PUT する", async () => {
  const calls = [];
  const client = new OuchiClient("http://ouchi:3000", {
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith("/api/monitoring/targets")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            report: {
              deviceSpec: "PUT /api/devices/{id}/spec",
            },
            info: [],
            reachability: [],
          }),
        };
      }
      return { ok: true, status: 200 };
    },
  });
  await client.fetchTargets();
  await client.reportDeviceSpec({ deviceId: 3 }, {
    OS: { type: "long-string", value: "Debian" },
    Hostname: { type: "short-string", value: "host-a" },
  });
  assert.equal(calls[1].url, "http://ouchi:3000/api/devices/3/spec");
  assert.equal(calls[1].init.method, "PUT");
  assert.deepEqual(JSON.parse(calls[1].init.body), {
    properties: {
      OS: { type: "long-string", value: "Debian" },
      Hostname: { type: "short-string", value: "host-a" },
    },
  });
});

test("OuchiClient: reportDeviceSpec はテンプレートが無ければ送らず null を返す", async () => {
  const calls = [];
  const client = new OuchiClient("http://ouchi:3000", {
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith("/api/monitoring/targets")) {
        return {
          ok: true,
          status: 200,
          // 旧 ouchi の targets: deviceSpec テンプレートが無い
          json: async () => ({
            report: { deviceReport: "PUT /api/devices/{id}/report" },
            info: [],
            reachability: [],
          }),
        };
      }
      return { ok: true, status: 200 };
    },
  });
  await client.fetchTargets();
  const specResult = await client.reportDeviceSpec({ deviceId: 7 }, {
    OS: { type: "long-string", value: "Debian" },
  });
  assert.equal(specResult, null);
  // targets 取得以外にリクエストは飛んでいない
  assert.equal(calls.length, 1);
});

test("OuchiClient: fetchDeviceRegistryFiles はデバイスを取得し、指示層優先で file/log のパスを解決する", async () => {
  const calls = [];
  const client = new OuchiClient("http://ouchi:3000", {
    fetchImpl: async (url) => {
      calls.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: 5,
          pluginProperties: {
            "pochi.file.files": "/plugin.log",
            "pochi.log.files": "/plugin-tail.log",
          },
          instructionProperties: { "pochi.file.files": " /var/log/messages : /var/log/auth.log " },
        }),
      };
    },
  });
  const result = await client.fetchDeviceRegistryFiles(5);
  assert.equal(calls[0], "http://ouchi:3000/api/devices/5");
  assert.deepEqual(result, {
    filePaths: ["/var/log/messages", "/var/log/auth.log"],
    logPaths: ["/plugin-tail.log"],
  });
  // file.files だけの取得も同じ解決を通る
  assert.deepEqual(await client.fetchDeviceFilePaths(5), [
    "/var/log/messages",
    "/var/log/auth.log",
  ]);
});

test("OuchiClient: fetchDeviceRegistryFiles はレジストリが無いデバイスでは空を返す", async () => {
  const client = new OuchiClient("http://ouchi:3000", {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: 5, pluginProperties: {}, instructionProperties: {} }),
    }),
  });
  assert.deepEqual(await client.fetchDeviceRegistryFiles(5), { filePaths: [], logPaths: [] });
});

test("OuchiClient: fetchDeviceRegistryFiles は HTTP エラーで例外にする", async () => {
  const client = new OuchiClient("http://ouchi:3000", {
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }),
  });
  await assert.rejects(() => client.fetchDeviceRegistryFiles(5), /HTTP 404/);
});

test("OuchiClient: fetchDeviceRegistry はエンティティをそのまま返し、setPluginProperty は1キー書く", async () => {
  const calls = [];
  const client = new OuchiClient("http://ouchi:3000", {
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: 5,
          pluginProperties: { "pochi.threshold.cpu.warning": "80" },
          instructionProperties: {},
        }),
      };
    },
  });
  const entity = await client.fetchDeviceRegistry(5);
  assert.equal(calls[0].url, "http://ouchi:3000/api/devices/5");
  assert.equal(entity.pluginProperties["pochi.threshold.cpu.warning"], "80");
  await client.setPluginProperty(5, "pochi.threshold.cpu.warning", "85");
  assert.equal(
    calls[1].url,
    "http://ouchi:3000/api/plugin-properties/devices/5",
  );
  assert.equal(calls[1].options.method, "PUT");
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    key: "pochi.threshold.cpu.warning",
    value: "85",
  });
});

test("parseSshPort: 1〜65535 の整数だけを通し、それ以外は null（未指定）に倒す", () => {
  assert.equal(parseSshPort(22), 22);
  assert.equal(parseSshPort(2222), 2222);
  assert.equal(parseSshPort(1), 1);
  assert.equal(parseSshPort(65535), 65535);
  assert.equal(parseSshPort(undefined), null);
  assert.equal(parseSshPort(null), null);
  assert.equal(parseSshPort("2222"), null);
  assert.equal(parseSshPort(0), null);
  assert.equal(parseSshPort(65536), null);
  assert.equal(parseSshPort(-22), null);
  assert.equal(parseSshPort(22.5), null);
  assert.equal(parseSshPort(NaN), null);
});

test("normalizeTargets: info の sshPort を取り込み、不正値は未指定に倒す", () => {
  const targets = normalizeTargets({
    info: [
      { deviceId: 1, deviceName: "host-a", ip: "192.168.0.19", sshPort: 2222 },
      { deviceId: 2, deviceName: "host-b", ip: "192.168.0.20" },
      { deviceId: 3, deviceName: "host-c", ip: "192.168.0.21", sshPort: "2222" },
      { deviceId: 4, deviceName: "host-d", ip: "192.168.0.22", sshPort: 0 },
      { deviceId: 5, deviceName: "host-e", ip: "192.168.0.23", sshPort: 70000 },
    ],
  });
  assert.equal(targets.info.length, 5);
  assert.equal(targets.info[0].sshPort, 2222);
  assert.equal(targets.info[1].sshPort, null);
  assert.equal(targets.info[2].sshPort, null);
  assert.equal(targets.info[3].sshPort, null);
  assert.equal(targets.info[4].sshPort, null);
});

test("parseJumpRoute: 接続順の配列を通し、sshPort は検証して未指定に倒す", () => {
  assert.deepEqual(
    parseJumpRoute([
      { deviceId: 3, deviceName: "host-c", ip: "192.0.2.3" },
      { deviceId: 2, deviceName: "host-b", ip: "192.0.2.2", sshPort: 2222 },
    ]),
    [
      { deviceId: 3, deviceName: "host-c", ip: "192.0.2.3", sshPort: null },
      { deviceId: 2, deviceName: "host-b", ip: "192.0.2.2", sshPort: 2222 },
    ],
  );
  // 不正な sshPort はホップごと落とさず未指定（22）にする
  assert.deepEqual(parseJumpRoute([{ ip: "192.0.2.3", sshPort: "2222" }]), [
    { deviceId: null, deviceName: "", ip: "192.0.2.3", sshPort: null },
  ]);
});

test("parseJumpRoute: 不正な形は全体を null（踏み台なし）に倒す", () => {
  assert.equal(parseJumpRoute(undefined), null);
  assert.equal(parseJumpRoute(null), null);
  assert.equal(parseJumpRoute("192.0.2.3"), null);
  assert.equal(parseJumpRoute([]), null);
  assert.equal(parseJumpRoute([{ deviceId: 2 }]), null); // ip なし
  assert.equal(parseJumpRoute([{ ip: 123 }]), null); // ip が文字列でない
  assert.equal(parseJumpRoute([{ ip: "" }]), null);
  assert.equal(parseJumpRoute([{ ip: "192.0.2.3,192.0.2.4" }]), null); // 区切り混入
  assert.equal(parseJumpRoute([{ ip: "user@192.0.2.3" }]), null);
  assert.equal(parseJumpRoute([{ ip: "192.0.2.3 " }, { ip: "bad ip" }]), null);
  assert.equal(parseJumpRoute([null]), null);
  // 異常に長い配列（32超）は不正として無視する
  const long = Array.from({ length: 33 }, (_, i) => ({ ip: `192.0.2.${i + 1}` }));
  assert.equal(parseJumpRoute(long), null);
  assert.equal(parseJumpRoute(long.slice(0, 32)).length, 32);
});

test("normalizeTargets: info の jumpRoute を取り込み、不正値は踏み台なしに倒す", () => {
  const targets = normalizeTargets({
    info: [
      {
        deviceId: 1,
        deviceName: "host-a",
        ip: "192.0.2.10",
        jumpRoute: [{ deviceId: 2, deviceName: "host-b", ip: "192.0.2.11", sshPort: 2200 }],
      },
      { deviceId: 2, deviceName: "host-b", ip: "192.0.2.11" },
      { deviceId: 3, deviceName: "host-c", ip: "192.0.2.12", jumpRoute: "x" },
    ],
  });
  assert.deepEqual(targets.info[0].jumpRoute, [
    { deviceId: 2, deviceName: "host-b", ip: "192.0.2.11", sshPort: 2200 },
  ]);
  assert.equal(targets.info[1].jumpRoute, null);
  assert.equal(targets.info[2].jumpRoute, null);
});

test("OuchiClient: ネットワーク一覧取得とアクティブIP報告（pluginId 名乗り）", async () => {
  const calls = [];
  const client = new OuchiClient("http://ouchi:3000", {
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith("/api/networks")) {
        return {
          ok: true,
          status: 200,
          json: async () => [{ id: 1, name: "LAN", cidr: "192.168.0.0/24" }],
        };
      }
      return { ok: true, status: 200 };
    },
  });
  const networks = await client.fetchNetworks();
  assert.deepEqual(networks, [{ id: 1, name: "LAN", cidr: "192.168.0.0/24" }]);
  // pluginId 未設定では同梱しない
  await client.reportActiveIps(1, [{ ip: "192.168.0.10" }], 600);
  assert.equal(calls[1].url, "http://ouchi:3000/api/networks/1/active-ips");
  assert.equal(calls[1].init.method, "PUT");
  assert.deepEqual(JSON.parse(calls[1].init.body), {
    ttlSeconds: 600,
    addresses: [{ ip: "192.168.0.10" }],
  });
  client.setPluginId(2);
  await client.reportActiveIps(1, [], 600);
  assert.deepEqual(JSON.parse(calls[2].init.body), {
    ttlSeconds: 600,
    addresses: [],
    pluginId: 2,
  });
});

test("OuchiClient: 探索かけら報告（pluginId 名乗り）", async () => {
  const calls = [];
  const client = new OuchiClient("http://ouchi:3000", {
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200 };
    },
  });
  client.setPluginId(2);
  await client.reportDiscovery(10, {
    ttlSeconds: 600,
    interfaces: [{ ip: "192.168.0.11", route: ["192.168.0.32"] }],
    services: [
      { ip: "192.168.0.11", port: 22, protocol: "tcp", route: ["192.168.0.32"] },
    ],
  });
  assert.equal(calls[0].url, "http://ouchi:3000/api/projects/10/discovery");
  assert.equal(calls[0].init.method, "PUT");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    ttlSeconds: 600,
    interfaces: [{ ip: "192.168.0.11", route: ["192.168.0.32"] }],
    services: [
      { ip: "192.168.0.11", port: 22, protocol: "tcp", route: ["192.168.0.32"] },
    ],
    pluginId: 2,
  });
});

test("OuchiClient: postReport は CloudEvents 形式で plugin-events へ投函する", async () => {
  const calls = [];
  const client = new OuchiClient("http://ouchi:3000", {
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 201 };
    },
  });
  // pluginId 未判明では送らない
  await assert.rejects(
    client.postReport({ id: "x", projectId: 1, title: "t", blocks: [] }),
    /プラグインIDが未判明/,
  );
  assert.equal(calls.length, 0);
  client.setPluginId(2);
  await client.postReport({
    id: "send-public-key-req-1",
    projectId: 1,
    title: "pochi.local SSH公開鍵",
    blocks: [{ type: "text", text: "ssh-ed25519 AAAA pochi@ouchi-pochi" }],
  });
  assert.equal(calls[0].url, "http://ouchi:3000/api/plugin-events");
  assert.equal(calls[0].init.method, "POST");
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.specversion, "1.0");
  assert.equal(body.id, "send-public-key-req-1");
  assert.equal(body.source, "pochi.local");
  assert.equal(body.type, "report");
  assert.deepEqual(body.data, {
    pluginId: 2,
    projectId: 1,
    level: "info",
    title: "pochi.local SSH公開鍵",
    blocks: [{ type: "text", text: "ssh-ed25519 AAAA pochi@ouchi-pochi" }],
  });
});
