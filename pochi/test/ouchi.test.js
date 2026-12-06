import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeTargets, OuchiClient } from "../src/ouchi.js";

test("normalizeTargets: ip 形式（確定設計）を通す", () => {
  const targets = normalizeTargets({
    version: 1,
    timeoutSeconds: 300,
    reachability: [
      { deviceId: 1, deviceName: "host-a", interfaceId: 10, interfaceName: "eth0", ip: "192.168.0.19" },
      { deviceId: 1, interfaceId: 11, ip: "" },
    ],
    info: [{ deviceId: 1, deviceName: "host-a", ip: "192.168.0.19" }],
  });
  assert.equal(targets.reachability.length, 1);
  assert.equal(targets.info.length, 1);
  assert.equal(targets.info[0].ip, "192.168.0.19");
});

test("normalizeTargets: 旧形式 info.url からホストを取り出す", () => {
  const targets = normalizeTargets({
    info: [{ deviceId: 2, url: "http://192.168.0.32:9100/metrics" }],
  });
  assert.equal(targets.info[0].ip, "192.168.0.32");
});

test("normalizeTargets: 不正な応答でも落ちない", () => {
  const empty = normalizeTargets(null);
  assert.equal(empty.timeoutSeconds, null);
  assert.deepEqual(empty.reachability, []);
  assert.deepEqual(empty.info, []);
  assert.deepEqual(normalizeTargets("x").info, []);
});

test("normalizeTargets: トップレベルの report テンプレートを読む", () => {
  const targets = normalizeTargets({
    report: {
      interfaceMonitoring: "PUT /api/interfaces/{id}/monitoring",
      deviceStatus: "PUT /api/devices/{id}/status",
      serviceStatus: "PUT /api/services/{id}/status",
    },
  });
  assert.equal(targets.reportTemplates.interfaceMonitoring, "/api/interfaces/{id}/monitoring");
  assert.equal(targets.reportTemplates.deviceStatus, "/api/devices/{id}/status");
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

test("OuchiClient: 報告先 URL を組み立てる", async () => {
  const calls = [];
  const client = new OuchiClient("http://ouchi:3000/", {
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200 };
    },
  });
  await client.reportInterfaceMonitoring({ interfaceId: 10 }, { level: "healthy" });
  await client.reportDeviceStatus({ deviceId: 1 }, { level: "healthy", description: "ok" });
  assert.equal(calls[0].url, "http://ouchi:3000/api/interfaces/10/monitoring");
  assert.equal(calls[1].url, "http://ouchi:3000/api/devices/1/status");
  assert.equal(calls[0].init.method, "PUT");
});

test("normalizeTargets: report テンプレートの deviceSpec を読む", () => {
  const targets = normalizeTargets({
    report: { deviceSpec: "PUT /api/devices/{id}/spec" },
  });
  assert.equal(targets.reportTemplates.deviceSpec, "/api/devices/{id}/spec");
});

test("OuchiClient: reportDeviceSpec は {properties} だけを PUT する", async () => {
  const calls = [];
  const client = new OuchiClient("http://ouchi:3000", {
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200 };
    },
  });
  await client.reportDeviceSpec({ deviceId: 3 }, { OS: { type: "long-string", value: "Debian" } });
  assert.equal(calls[0].url, "http://ouchi:3000/api/devices/3/spec");
  assert.equal(calls[0].init.method, "PUT");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    properties: { OS: { type: "long-string", value: "Debian" } },
  });
});

test("OuchiClient: reportDeviceSpec は targets のテンプレートを使う", async () => {
  const calls = [];
  const client = new OuchiClient("http://ouchi:3000", {
    fetchImpl: async (url, init) => {
      calls.push(url);
      if (url.endsWith("/api/monitoring/targets")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            report: { deviceSpec: "PUT /api/v2/devices/{id}/spec" },
            info: [],
            reachability: [],
          }),
        };
      }
      return { ok: true, status: 200 };
    },
  });
  await client.fetchTargets();
  await client.reportDeviceSpec({ deviceId: 7 }, {});
  assert.equal(calls[1], "http://ouchi:3000/api/v2/devices/7/spec");
});
