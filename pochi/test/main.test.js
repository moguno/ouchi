import { test } from "node:test";
import assert from "node:assert/strict";
import { createPochi } from "../src/main.js";

const CONFIG = {
  ouchiUrl: "http://ouchi:3000",
  intervalSeconds: 60,
  exporterPort: 9100,
  exporterPath: "/metrics",
  exporterTimeoutMs: 5000,
  pingCount: 3,
  thresholds: { warn: 85, err: 95 },
  concurrency: 5,
  dataDir: "data",
  sshUser: "ouchi",
  sshTimeoutMs: 15000,
  webPort: 0,
};

const METRICS_WITH_OS = [
  'node_os_info{id="debian",pretty_name="Debian GNU/Linux 12 (bookworm)"} 1',
  'node_uname_info{release="6.1.0-21-arm64"} 1',
  'node_cpu_info{core_id="0",cpu="0",model_name="ARMv8 Processor rev 4 (v8l)",physical_package_id="0"} 1',
  "node_memory_MemTotal_bytes 1.7179869184e+10",
  "node_memory_MemAvailable_bytes 8.589934592e+09",
  'node_cpu_seconds_total{cpu="0",mode="idle"} 100',
  'node_cpu_seconds_total{cpu="1",mode="idle"} 100',
].join("\n");

const METRICS_WITH_OS_CHANGED = METRICS_WITH_OS.replace(
  "Debian GNU/Linux 12 (bookworm)",
  "Debian GNU/Linux 13 (trixie)",
);

const METRICS_WITHOUT_OS = [
  "node_memory_MemTotal_bytes 1.7179869184e+10",
  "node_memory_MemAvailable_bytes 8.589934592e+09",
].join("\n");

function fakeClient({ statusResults = [], specResults = [], specError = null, info = null } = {}) {
  const statusReports = [];
  const specReports = [];
  return {
    statusReports,
    specReports,
    async fetchTargets() {
      return {
        reachability: [],
        info: info ?? [{ deviceId: 1, deviceName: "host-a", ip: "192.0.2.10" }],
        timeoutSeconds: 300,
        reportTemplates: { interfaceMonitoring: null, deviceStatus: null, deviceSpec: null },
      };
    },
    async reportDeviceStatus(_target, report) {
      statusReports.push(report);
      return statusResults.shift() ?? { ok: true, status: 200 };
    },
    async reportDeviceSpec(_target, properties) {
      specReports.push(properties);
      if (specError) throw specError;
      return specResults.shift() ?? { ok: true, status: 200 };
    },
    async reportInterfaceMonitoring() {
      return { ok: true, status: 200 };
    },
  };
}

function makePochi(client, metricsSource) {
  const getMetrics = typeof metricsSource === "function" ? metricsSource : () => metricsSource;
  return createPochi(CONFIG, {
    client,
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => getMetrics() }),
    keypair: null,
    loadOsIcons: async () => ({
      table: { debian: "iconify:simple-icons:debian" },
      source: "file",
      error: null,
    }),
  });
}

test("createPochi: 稼働系は status、静的情報は spec に送り分ける", async () => {
  const client = fakeClient();
  await makePochi(client, METRICS_WITH_OS).runCycle();
  assert.equal(client.statusReports.length, 1);
  const statusProperties = client.statusReports[0].properties;
  // status には稼働系だけが入る（初回周期は CPU 使用率がまだ無い）
  assert.equal(statusProperties.Memory.type, "range-int");
  assert.equal(statusProperties.OS, undefined);
  assert.equal(statusProperties.Kernel, undefined);
  assert.equal(statusProperties["CPU model"], undefined);
  assert.equal(statusProperties.Threads, undefined);
  // spec には静的情報だけが入る
  assert.equal(client.specReports.length, 1);
  const spec = client.specReports[0];
  assert.deepEqual(spec.OS, {
    type: "long-string",
    value: "Debian GNU/Linux 12 (bookworm)",
    icon: "iconify:simple-icons:debian",
  });
  assert.deepEqual(spec.Kernel, { type: "long-string", value: "6.1.0-21-arm64" });
  assert.deepEqual(spec["CPU model"], {
    type: "long-string",
    value: "ARMv8 Processor rev 4 (v8l)",
  });
  assert.deepEqual(spec.Threads, { type: "int", value: 2 });
  assert.equal(spec.Memory, undefined);
  assert.equal(spec.CPU, undefined);
  assert.equal(spec.Disks, undefined);
});

test("createPochi: spec は status と同じ周期で毎回送る", async () => {
  const client = fakeClient();
  const pochi = makePochi(client, METRICS_WITH_OS);
  await pochi.runCycle();
  await pochi.runCycle();
  await pochi.runCycle();
  assert.equal(client.statusReports.length, 3);
  assert.equal(client.specReports.length, 3);
});

test("createPochi: spec は内容が変わったら次の周期で新しい内容が送られる", async () => {
  const client = fakeClient();
  let metrics = METRICS_WITH_OS;
  const pochi = makePochi(client, () => metrics);
  await pochi.runCycle();
  metrics = METRICS_WITH_OS_CHANGED;
  await pochi.runCycle();
  assert.equal(client.specReports.length, 2);
  assert.equal(client.specReports[1].OS.value, "Debian GNU/Linux 13 (trixie)");
});

test("createPochi: spec の送信失敗（HTTP エラー）でも毎周期試み、status 報告は影響を受けない", async () => {
  const client = fakeClient({
    specResults: [
      { ok: false, status: 404 },
      { ok: false, status: 404 },
      { ok: false, status: 404 },
    ],
  });
  const pochi = makePochi(client, METRICS_WITH_OS);
  await pochi.runCycle();
  await pochi.runCycle();
  await pochi.runCycle();
  // 失敗しても間隔を空けず、次の周期でまた試みる
  assert.equal(client.specReports.length, 3);
  // status 報告は spec の失敗に影響されず毎周期流れる
  assert.equal(client.statusReports.length, 3);
});

test("createPochi: spec の送信が例外でも周期は止まらない", async () => {
  const client = fakeClient({ specError: new Error("spec 送信に失敗") });
  const pochi = makePochi(client, METRICS_WITH_OS);
  await pochi.runCycle();
  await pochi.runCycle();
  assert.equal(client.statusReports.length, 2);
  assert.equal(client.specReports.length, 2);
});

test("createPochi: spec が空（静的情報が取れない）なら送らない", async () => {
  const client = fakeClient();
  const pochi = makePochi(client, METRICS_WITHOUT_OS);
  await pochi.runCycle();
  await pochi.runCycle();
  assert.equal(client.statusReports.length, 2);
  assert.equal(client.specReports.length, 0);
});

test("createPochi: status の 400 では再送しない", async () => {
  const client = fakeClient({ statusResults: [{ ok: false, status: 400 }] });
  await makePochi(client, METRICS_WITH_OS).runCycle();
  assert.equal(client.statusReports.length, 1);
});
