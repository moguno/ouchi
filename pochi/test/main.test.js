import { test } from "node:test";
import assert from "node:assert/strict";
import { createPochi } from "../src/main.js";
import { buildReportFromValues } from "../src/metrics.js";

const CONFIG = {
  ouchiUrl: "http://ouchi:3000",
  intervalSeconds: 60,
  pingCount: 3,
  thresholds: { warn: 85, err: 95 },
  concurrency: 5,
  dataDir: "data",
  sshUser: "ouchi",
  sshTimeoutMs: 15000,
  webPort: 0,
};

// SSH 取得が返す値の組（buildReportFromValues への入力）。
const VALUES_WITH_OS = {
  memTotalBytes: 17179869184,
  memAvailableBytes: 8589934592,
  os: { name: "Debian GNU/Linux 12 (bookworm)", icon: "iconify:simple-icons:debian" },
  kernel: "6.1.0-21-arm64",
  cpuModel: "ARMv8 Processor rev 4 (v8l)",
  threads: 2,
  hostname: "host-a",
};

const VALUES_WITH_OS_CHANGED = {
  ...VALUES_WITH_OS,
  os: { ...VALUES_WITH_OS.os, name: "Debian GNU/Linux 13 (trixie)" },
};

const VALUES_WITHOUT_OS = {
  memTotalBytes: 17179869184,
  memAvailableBytes: 8589934592,
};

// 値の組（またはそれを返す関数）から SSH 取得の代わりを作る。
// 本物の collectViaSsh と同じく、enabled で無効な項目を落とす。
function fakeSshCollect(valuesSource) {
  const getValues = typeof valuesSource === "function" ? valuesSource : () => valuesSource;
  return async (_ip, _osIcons, enabled) => buildReportFromValues(getValues(), enabled);
}

function fakeClient({
  statusResults = [],
  specResults = [],
  specError = null,
  specMissing = false,
  activeResults = [],
  info = null,
  reachability = [],
  registryFiles = null,
  registryError = null,
} = {}) {
  const statusReports = [];
  const specReports = [];
  const activeReports = [];
  return {
    statusReports,
    specReports,
    activeReports,
    async fetchTargets() {
      return {
        reachability,
        info: info ?? [{ deviceId: 1, deviceName: "host-a", ip: "192.0.2.10" }],
        timeoutSeconds: 300,
        reportTemplates: {
          deviceActive: "/api/devices/{id}/active",
          deviceStatus: null,
          deviceSpec: "/api/devices/{id}/spec",
        },
      };
    },
    async reportDeviceStatus(_target, report) {
      statusReports.push(report);
      return statusResults.shift() ?? { ok: true, status: 200 };
    },
    // specMissing のときは実クライアントの「テンプレート無し」と
    // 同じく null を返す（送信自体は起きない想定のシミュレーション）。
    async reportDeviceSpec(_target, properties) {
      specReports.push(properties);
      if (specMissing) return null;
      if (specError) throw specError;
      return specResults.shift() ?? { ok: true, status: 200 };
    },
    async reportDeviceActive(target, report) {
      activeReports.push({ target, report });
      return activeResults.shift() ?? { ok: true, status: 200 };
    },
    // レジストリのファイル指定。registryFiles が無ければ指定なし。
    // 関数を渡すと周期ごとに評価する（途中で指定が変わる再現用）。
    async fetchDeviceRegistryFiles() {
      if (registryError) throw registryError;
      const resolved = typeof registryFiles === "function" ? registryFiles() : registryFiles;
      return resolved ?? { filePaths: [], logPaths: [] };
    },
  };
}

function makePochi(client, valuesSource) {
  return createPochi(CONFIG, {
    client,
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: fakeSshCollect(valuesSource),
    loadOsIcons: async () => ({
      table: { debian: "iconify:simple-icons:debian" },
      source: "file",
      error: null,
    }),
  });
}

test("createPochi: 稼働系は status、素性は spec（Hostname を含む）へ送り分ける", async () => {
  const client = fakeClient();
  await makePochi(client, VALUES_WITH_OS).runCycle();
  assert.equal(client.statusReports.length, 1);
  const statusProperties = client.statusReports[0].properties;
  // status には稼働系だけが入る（fixture に CPU 使用率は無い）
  assert.equal(statusProperties.Memory.type, "range-int");
  assert.equal(statusProperties.OS, undefined);
  assert.equal(statusProperties.Kernel, undefined);
  assert.equal(statusProperties["CPU model"], undefined);
  assert.equal(statusProperties.Threads, undefined);
  assert.equal(statusProperties.Hostname, undefined);
  // 既定で重要フラグがオンの Memory には important: true が付く
  assert.equal(statusProperties.Memory.important, true);
  // spec には OS・Kernel・CPU model・Threads と Hostname が入る
  // （identity は spec へ統合。Machine は fixture に無いので付かない）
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
  assert.deepEqual(spec.Hostname, { type: "string", value: "host-a" });
  assert.equal(spec.Memory, undefined);
  assert.equal(spec.CPU, undefined);
  assert.equal(spec.Disks, undefined);
});

test("createPochi: spec は status と同じ周期で毎回送る", async () => {
  const client = fakeClient();
  const pochi = makePochi(client, VALUES_WITH_OS);
  await pochi.runCycle();
  await pochi.runCycle();
  await pochi.runCycle();
  assert.equal(client.statusReports.length, 3);
  assert.equal(client.specReports.length, 3);
});

test("createPochi: spec は内容が変わったら次の周期で新しい内容が送られる", async () => {
  const client = fakeClient();
  let values = VALUES_WITH_OS;
  const pochi = makePochi(client, () => values);
  await pochi.runCycle();
  values = VALUES_WITH_OS_CHANGED;
  await pochi.runCycle();
  assert.equal(client.specReports.length, 2);
  assert.equal(client.specReports[1].OS.value, "Debian GNU/Linux 13 (trixie)");
});

test("createPochi: spec の送信失敗（HTTP エラー）でも毎周期試み、status 報告は影響を受けない", async () => {
  const client = fakeClient({
    specResults: Array.from({ length: 3 }, () => ({ ok: false, status: 404 })),
  });
  const pochi = makePochi(client, VALUES_WITH_OS);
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
  const pochi = makePochi(client, VALUES_WITH_OS);
  await pochi.runCycle();
  await pochi.runCycle();
  assert.equal(client.statusReports.length, 2);
  assert.equal(client.specReports.length, 2);
});

test("createPochi: spec が空（静的情報が取れない）なら送らない", async () => {
  const client = fakeClient();
  const pochi = makePochi(client, VALUES_WITHOUT_OS);
  await pochi.runCycle();
  await pochi.runCycle();
  assert.equal(client.statusReports.length, 2);
  // spec は送らない（ファイル宣言は status 側に同梱される）
  assert.equal(client.specReports.length, 0);
});

test("createPochi: deviceSpec テンプレートが無い（null が返る）場合は spec をスキップし、status は送られる", async () => {
  const client = fakeClient({ specMissing: true });
  const pochi = makePochi(client, VALUES_WITH_OS);
  await pochi.runCycle();
  await pochi.runCycle();
  // spec はスキップされるが、周期も status 報告も止まらない
  assert.equal(client.statusReports.length, 2);
});

test("createPochi: status の 400 では再送しない", async () => {
  const client = fakeClient({ statusResults: [{ ok: false, status: 400 }] });
  await makePochi(client, VALUES_WITH_OS).runCycle();
  assert.equal(client.statusReports.length, 1);
});

const VALUES_WITH_HWMON = {
  memTotalBytes: 17179869184,
  memAvailableBytes: 8589934592,
  temps: [{ label: "platform_coretemp_0 temp1", celsius: 92 }],
  fans: [{ label: "platform_nct6775_0 fan1", rpm: 0 }],
};

test("createPochi: Temp / Fans は status に入り、温度しきい値で警報になる", async () => {
  const client = fakeClient();
  const pochi = createPochi(
    { ...CONFIG, tempThresholds: { warn: 85, err: 95 } },
    {
      client,
      ping: async () => ({ kind: "result", lossPercent: 0 }),
      keypair: null,
      sshCollect: fakeSshCollect(VALUES_WITH_HWMON),
      loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
    },
  );
  await pochi.runCycle();
  assert.equal(client.statusReports.length, 1);
  const report = client.statusReports[0];
  // status 本体は description と properties だけ（level / message は持たない）
  assert.deepEqual(Object.keys(report).sort(), ["description", "properties"]);
  // Temp / Fans は稼働系として status に入り、属性（spec）には行かない
  // （Temp は既定で重要フラグがオンなので important: true が付き、
  // 92℃ は warning（85℃以上）なので alarm も付く）
  assert.deepEqual(report.properties.Temp, {
    type: "map",
    important: true,
    alarm: { level: "warning", message: "温度 92℃" },
    items: {
      "platform_coretemp_0 temp1": { type: "range-int", current: 92, max: 100, unit: "℃", icon: "iconify:mdi:thermometer" },
    },
  });
  assert.deepEqual(report.properties.Fans, {
    type: "map",
    items: {
      "platform_nct6775_0 fan1": { type: "int", value: 0, icon: "iconify:mdi:fan" },
    },
  });
  // Temp は既定で重要フラグがオン、Fans はオフ
  assert.equal(report.properties.Temp.important, true);
  assert.equal(report.properties.Fans.important, undefined);
  assert.equal(client.specReports.length, 0);
});

// ---- 設定（settings.yaml / 設定 GUI）の反映 ----

import { defaultSettings } from "../src/settings.js";

function makePochiWithSettings(client, valuesSource, settings, extraDeps = {}) {
  return createPochi(CONFIG, {
    client,
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: fakeSshCollect(valuesSource),
    loadOsIcons: async () => ({
      table: { debian: "iconify:simple-icons:debian" },
      source: "file",
      error: null,
    }),
    loadSettings: async () => ({ settings, source: "file", error: null }),
    ...extraDeps,
  });
}

test("createPochi: 無効な項目は送られず、重要フラグは設定どおりに付く", async () => {
  const settings = defaultSettings();
  settings.items.OS.enabled = false; // OS は送らない
  settings.items.Memory.important = false; // 既定オンをオフにする
  settings.items.Hostname.enabled = false; // Hostname も送らない
  const client = fakeClient();
  await makePochiWithSettings(client, VALUES_WITH_OS, settings).runCycle();
  assert.equal(client.specReports.length, 1);
  const spec = client.specReports[0];
  assert.equal(spec.OS, undefined);
  assert.equal(spec.Hostname, undefined);
  // status 側にも OS は混ざらない
  assert.equal(client.statusReports[0].properties.OS, undefined);
  // 重要フラグを切った Memory には important が付かない
  assert.equal(client.statusReports[0].properties.Memory.important, undefined);
});

test("createPochi: 重要フラグを切っても警報計算には影響しない（Temp）", async () => {
  const settings = defaultSettings();
  settings.items.Temp.important = false; // カード表示から外しても警報は効く
  const client = fakeClient();
  const pochi = createPochi(
    { ...CONFIG, tempThresholds: { warn: 85, err: 95 } },
    {
      client,
      ping: async () => ({ kind: "result", lossPercent: 0 }),
      keypair: null,
      sshCollect: fakeSshCollect(VALUES_WITH_HWMON),
      loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
      loadSettings: async () => ({ settings, source: "file", error: null }),
    },
  );
  await pochi.runCycle();
  const report = client.statusReports[0];
  // 92℃ の警報は Temp の alarm として付くまま
  assert.deepEqual(report.properties.Temp.alarm, { level: "warning", message: "温度 92℃" });
  // Temp は status に残り、important だけが付かない
  assert.ok(report.properties.Temp);
  assert.equal(report.properties.Temp.important, undefined);
  assert.equal(client.specReports.length, 0);
});

test("createPochi: 無効な項目は警報からも外れる", async () => {
  const settings = defaultSettings();
  settings.items.Temp.enabled = false; // 92℃ のセンサーがあっても無効なら healthy
  const client = fakeClient();
  const pochi = createPochi(
    { ...CONFIG, tempThresholds: { warn: 85, err: 95 } },
    {
      client,
      ping: async () => ({ kind: "result", lossPercent: 0 }),
      keypair: null,
      sshCollect: fakeSshCollect(VALUES_WITH_HWMON),
      loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
      loadSettings: async () => ({ settings, source: "file", error: null }),
    },
  );
  await pochi.runCycle();
  const report = client.statusReports[0];
  // 無効な項目は properties からも警報からも外れる
  assert.equal(report.properties.Temp, undefined);
  for (const value of Object.values(report.properties)) {
    assert.equal(value.alarm, undefined);
  }
  assert.equal(client.specReports.length, 0);
});

test("createPochi: CPU を無効にすると description から外れ、警報にも効かない", async () => {
  const settings = defaultSettings();
  settings.items.CPU.enabled = false;
  // CPU 使用率 90%（有効なら警報級）＋メモリ 50% の値の組
  const values = {
    cpuUsage: 90,
    memTotalBytes: 17179869184,
    memAvailableBytes: 8589934592,
  };
  const client = fakeClient();
  const pochi = makePochiWithSettings(client, values, settings);
  await pochi.runCycle();
  const report = client.statusReports[0];
  // CPU は無効なので警報にならず、description は Memory だけ
  assert.equal(report.properties.Memory.alarm, undefined);
  assert.equal(report.description, "Mem 50.0%");
  assert.equal(report.properties.CPU, undefined);
  // spec にも CPU は行かない（行き先は固定で、無効なら送らない）
  for (const spec of client.specReports) {
    assert.equal(spec.CPU, undefined);
  }
});

test("createPochi: SSH の iowait は IOWait として送られ、無効化すると送られない", async () => {
  const values = {
    iowait: 25,
    memTotalBytes: 17179869184,
    memAvailableBytes: 8589934592,
  };
  const client = fakeClient();
  const pochi = makePochiWithSettings(client, values, defaultSettings());
  await pochi.runCycle();
  assert.deepEqual(client.statusReports[0].properties.IOWait, {
    type: "range-double",
    current: 25,
    max: 100,
    unit: "%",
  });
  // iowait が高くても警報には効かない
  assert.equal(client.statusReports[0].properties.IOWait.alarm, undefined);

  // 設定で無効化した場合は送られない
  const settings = defaultSettings();
  settings.items.IOWait.enabled = false;
  const client2 = fakeClient();
  const pochi2 = makePochiWithSettings(client2, values, settings);
  await pochi2.runCycle();
  assert.equal(client2.statusReports[0].properties.IOWait, undefined);
});

test("createPochi: saveSettings は検証して保存し、現在値へ反映する。不正な入力は例外", async () => {
  const saved = [];
  const client = fakeClient();
  const pochi = makePochiWithSettings(client, VALUES_WITH_OS, defaultSettings(), {
    saveSettings: async (settings) => {
      saved.push(settings);
    },
  });
  const normalized = await pochi.saveSettings({
    items: { CPU: { enabled: false }, Fans: { important: true } },
    thresholds: { Temp: { warn: 80, err: 90 } },
  });
  assert.equal(saved.length, 1);
  assert.equal(normalized.items.CPU.enabled, false);
  assert.equal(normalized.items.Fans.important, true);
  assert.equal(pochi.getSettings().items.CPU.enabled, false);
  assert.deepEqual(pochi.getSettings().thresholds.Temp, { warn: 80, err: 90 });
  await assert.rejects(
    () => pochi.saveSettings({ items: { OS: { important: true } } }),
    /重要フラグはありません/,
  );
  await assert.rejects(
    () => pochi.saveSettings({ thresholds: { CPU: { warn: 95, err: 85 } } }),
    /warning < err/,
  );
  // 失敗した保存は現在値を変えない
  assert.equal(saved.length, 1);
  assert.equal(pochi.getSettings().items.CPU.enabled, false);
});

test("createPochi: getState は tick 受信・周期・対象件数・前回収集を返す", async () => {
  const client = fakeClient();
  const pochi = makePochi(client, VALUES_WITH_OS);
  const before = pochi.getState();
  assert.equal(before.tickReceivedAt, null);
  assert.equal(before.targetCount, null);
  assert.equal(before.lastCycleAt, null);
  assert.equal(before.intervalSeconds, 60);
  assert.equal(before.ticksPerCycle, 12);
  pochi.handleSlotEvent({ type: "tick", tick: 1, bootId: "b1", at: new Date().toISOString() });
  assert.equal(typeof pochi.getState().tickReceivedAt, "number");
  await pochi.runCycle();
  const after = pochi.getState();
  assert.equal(after.targetCount, 1);
  assert.equal(typeof after.lastCycleAt, "number");
});

// ---- 到達確認（PUT /api/devices/:id/active、デバイス単位） ----

// SSH 取得が失敗する代わり（情報取得の全滅を再現する）。
const SSH_FAIL = async () => {
  throw new Error("ssh unreachable");
};

function makePochiForActive(client, { pingImpl, sshCollect }) {
  return createPochi(CONFIG, {
    client,
    ping: pingImpl,
    keypair: null,
    sshCollect,
    loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
  });
}

test("createPochi: 情報取得に成功したデバイスは ping なしで active: true を送る", async () => {
  let pingCalls = 0;
  const client = fakeClient();
  const pochi = makePochiForActive(client, {
    pingImpl: async () => {
      pingCalls += 1;
      return { kind: "result", lossPercent: 0 };
    },
    sshCollect: fakeSshCollect(VALUES_WITH_OS),
  });
  await pochi.runCycle();
  assert.equal(pingCalls, 0);
  assert.equal(client.activeReports.length, 1);
  assert.equal(client.activeReports[0].target.deviceId, 1);
  assert.deepEqual(client.activeReports[0].report, { active: true });
});

test("createPochi: 情報取得が全滅しても ping が応答すれば active: true で、status は送らない", async () => {
  const client = fakeClient();
  const pochi = makePochiForActive(client, {
    pingImpl: async () => ({ kind: "result", lossPercent: 0 }),
    sshCollect: SSH_FAIL,
  });
  await pochi.runCycle();
  assert.equal(client.statusReports.length, 0);
  assert.equal(client.activeReports.length, 1);
  assert.deepEqual(client.activeReports[0].report, { active: true });
});

test("createPochi: ping の部分ロスは到達しているので active: true（message 付き）", async () => {
  const client = fakeClient();
  const pochi = makePochiForActive(client, {
    pingImpl: async () => ({ kind: "result", lossPercent: 33 }),
    sshCollect: SSH_FAIL,
  });
  await pochi.runCycle();
  assert.equal(client.activeReports.length, 1);
  assert.deepEqual(client.activeReports[0].report, {
    active: true,
    message: "ping ロス 33%",
  });
});

test("createPochi: ping の全ロスは active: false", async () => {
  const client = fakeClient();
  const pochi = makePochiForActive(client, {
    pingImpl: async () => ({ kind: "result", lossPercent: 100 }),
    sshCollect: SSH_FAIL,
  });
  await pochi.runCycle();
  assert.equal(client.statusReports.length, 0);
  assert.equal(client.activeReports.length, 1);
  assert.deepEqual(client.activeReports[0].report, {
    active: false,
    message: "ping 応答なし",
  });
});

test("createPochi: ping が実行できない環境では active を送らない", async () => {
  const client = fakeClient();
  const pochi = makePochiForActive(client, {
    pingImpl: async () => ({ kind: "unavailable", reason: "ping コマンドが見つかりません" }),
    sshCollect: SSH_FAIL,
  });
  await pochi.runCycle();
  await pochi.runCycle();
  assert.equal(client.activeReports.length, 0);
});

test("createPochi: reachability だけのデバイスもデバイス単位で active を送り、info と重なるデバイスは1件にまとまる", async () => {
  const pinged = [];
  const client = fakeClient({
    reachability: [
      { deviceId: 1, deviceName: "host-a", ip: "192.0.2.10" },
      { deviceId: 2, deviceName: "host-b", ip: "192.0.2.11" },
    ],
  });
  const pochi = makePochiForActive(client, {
    pingImpl: async (ip) => {
      pinged.push(ip);
      return { kind: "result", lossPercent: 0 };
    },
    sshCollect: fakeSshCollect(VALUES_WITH_OS),
  });
  await pochi.runCycle();
  // device 1 は情報取得成功（ping なし）、device 2 は ping で確認
  assert.deepEqual(pinged, ["192.0.2.11"]);
  assert.equal(client.activeReports.length, 2);
  const byDevice = new Map(client.activeReports.map((entry) => [entry.target.deviceId, entry.report]));
  assert.deepEqual(byDevice.get(1), { active: true });
  assert.deepEqual(byDevice.get(2), { active: true });
});

test("createPochi: targets の sshPort が SSH 収集へ伝わる", async () => {
  const calls = [];
  const pochi = createPochi(CONFIG, {
    client: fakeClient({
      info: [{ deviceId: 1, deviceName: "host-a", ip: "192.0.2.10", sshPort: 2222 }],
    }),
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: async (ip, _osIcons, _enabled, sshPort) => {
      calls.push({ ip, sshPort });
      return { properties: {}, percents: {} };
    },
    loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
  });
  await pochi.runCycle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].ip, "192.0.2.10");
  assert.equal(calls[0].sshPort, 2222);
});

test("createPochi: sshPort 未指定のデバイスでは SSH 収集へ未指定が伝わる", async () => {
  const calls = [];
  const pochi = createPochi(CONFIG, {
    client: fakeClient({
      info: [{ deviceId: 1, deviceName: "host-a", ip: "192.0.2.10", sshPort: null }],
    }),
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: async (ip, _osIcons, _enabled, sshPort) => {
      calls.push({ ip, sshPort });
      return { properties: {}, percents: {} };
    },
    loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
  });
  await pochi.runCycle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].sshPort, null);
});

test("createPochi: 設定の SSH ユーザー名が SSH 収集へ伝わる", async () => {
  const settings = defaultSettings();
  settings.sshUser = "monitor";
  const calls = [];
  const pochi = createPochi(CONFIG, {
    client: fakeClient(),
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: async (ip, _osIcons, _enabled, _sshPort, sshUser) => {
      calls.push({ ip, sshUser });
      return { properties: {}, percents: {} };
    },
    loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
    loadSettings: async () => ({ settings, source: "file", error: null }),
  });
  await pochi.runCycle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].sshUser, "monitor");
});

test("createPochi: SSH ユーザー名の既定値は config（環境変数）由来で、設定が無ければそれが伝わる", async () => {
  const calls = [];
  const pochi = createPochi(
    { ...CONFIG, sshUser: "envuser" },
    {
      client: fakeClient(),
      ping: async () => ({ kind: "result", lossPercent: 0 }),
      keypair: null,
      sshCollect: async (_ip, _osIcons, _enabled, _sshPort, sshUser) => {
        calls.push(sshUser);
        return { properties: {}, percents: {} };
      },
      loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
      // 設定ファイルが無い場合の読み込み（既定値がそのまま返る）を模す
      loadSettings: async () => ({
        settings: defaultSettings({ sshUser: "envuser" }),
        source: "default",
        error: null,
      }),
    },
  );
  assert.equal(pochi.getDefaultSettings().sshUser, "envuser");
  await pochi.runCycle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0], "envuser");
});

// ---- レジストリ指定ファイル（pochi.file.files / pochi.log.files） ----

function makePochiWithFiles(client, { sshFilesCollect } = {}) {
  return createPochi(CONFIG, {
    client,
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: async () =>
      buildReportFromValues({ memTotalBytes: 17179869184, memAvailableBytes: 8589934592 }),
    sshFilesCollect,
    loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
  });
}

test("createPochi: レジストリ指定ファイルは content を載せず、コールバックパスの宣言を status に同梱する", async () => {
  const client = fakeClient({
    registryFiles: {
      filePaths: ["/var/log/messages"],
      logPaths: ["/var/log/app.log"],
    },
  });
  let fetchCalls = 0;
  const pochi = makePochiWithFiles(client, {
    sshFilesCollect: async () => {
      fetchCalls += 1;
      return [];
    },
  });
  await pochi.runCycle();
  assert.equal(client.statusReports.length, 1);
  // 宣言は status の properties に同梱される（{type, name, path}
  // だけ。path は /file/<デバイスID><元のパス>、ログは /log/）
  const properties = client.statusReports[0].properties;
  assert.deepEqual(properties.Files, {
    type: "array",
    value: [{ type: "file", name: "messages", path: "/file/1/var/log/messages" }],
  });
  assert.deepEqual(properties.Logs, {
    type: "array",
    value: [{ type: "logfile", name: "app.log", path: "/log/1/var/log/app.log" }],
  });
  // 報告の時点では中身を取りに行かない（宣言だけ）
  assert.equal(fetchCalls, 0);
  // ファイルが付いても警報には影響しない
  for (const value of Object.values(client.statusReports[0].properties)) {
    assert.equal(value.alarm, undefined);
  }
});

test("createPochi: コールバックは申告済みパスにだけ SSH で取得した中身を返し、ログは tail で取る", async () => {
  const client = fakeClient({
    registryFiles: {
      filePaths: ["/var/log/messages"],
      logPaths: ["/var/log/app.log"],
    },
  });
  const calls = [];
  const pochi = makePochiWithFiles(client, {
    sshFilesCollect: async (ip, requests, sshPort, sshUser) => {
      calls.push({ ip, requests, sshPort, sshUser });
      return requests.map((request) => ({
        path: request.path,
        mode: request.mode,
        content: Buffer.from(request.mode === "tail" ? "tail text" : "full text"),
      }));
    },
  });
  await pochi.runCycle();
  // 通常ファイルは全文（full）
  const file = await pochi.serveFileCallback("/file/1/var/log/messages");
  assert.deepEqual(file, { status: 200, content: "full text" });
  // ログは末尾300行（tail）
  const log = await pochi.serveFileCallback("/log/1/var/log/app.log");
  assert.deepEqual(log, { status: 200, content: "tail text" });
  assert.deepEqual(
    calls.map((call) => call.requests),
    [[{ path: "/var/log/messages", mode: "full" }], [{ path: "/var/log/app.log", mode: "tail" }]],
  );
  // 申告外のパスは 404（取得自体を試みない）
  const callsBefore = calls.length;
  assert.deepEqual(await pochi.serveFileCallback("/file/1/etc/passwd"), { status: 404 });
  assert.deepEqual(await pochi.serveFileCallback("/log/1/var/log/messages"), { status: 404 });
  assert.equal(calls.length, callsBefore);
});

test("createPochi: コールバックで対象ファイルが消えていれば 404、SSH 自体の失敗は 502", async () => {
  const client = fakeClient({
    registryFiles: { filePaths: ["/var/log/messages"], logPaths: [] },
  });
  // SSH は通るがファイルが読めない（結果に含まれない）→ 消滅扱いの 404
  const gone = makePochiWithFiles(client, { sshFilesCollect: async () => [] });
  await gone.runCycle();
  assert.deepEqual(await gone.serveFileCallback("/file/1/var/log/messages"), { status: 404 });
  // SSH 接続自体の失敗 → 502
  const down = makePochiWithFiles(client, {
    sshFilesCollect: async () => {
      throw new Error("SSH 接続に失敗しました");
    },
  });
  await down.runCycle();
  assert.deepEqual(await down.serveFileCallback("/file/1/var/log/messages"), { status: 502 });
});

test("createPochi: コールバックの応答は1MBで切り詰められる", async () => {
  const client = fakeClient({
    registryFiles: { filePaths: ["/big.log"], logPaths: [] },
  });
  const pochi = makePochiWithFiles(client, {
    sshFilesCollect: async () => [
      { path: "/big.log", mode: "full", content: Buffer.from("x".repeat(1024 * 1024 + 10)) },
    ],
  });
  await pochi.runCycle();
  const result = await pochi.serveFileCallback("/file/1/big.log");
  assert.equal(result.status, 200);
  assert.equal(Buffer.byteLength(result.content, "utf8"), 1024 * 1024);
});

test("createPochi: レジストリにキーが無ければ宣言は付かず、ファイル取得はしない", async () => {
  const client = fakeClient({ registryFiles: { filePaths: [], logPaths: [] } });
  let called = 0;
  const pochi = makePochiWithFiles(client, {
    sshFilesCollect: async () => {
      called += 1;
      return [];
    },
  });
  await pochi.runCycle();
  assert.equal(called, 0);
  // 宣言が付かない status の全量置き換えで、古いファイル表示は消える
  assert.equal(client.statusReports[0].properties.Files, undefined);
  assert.equal(client.statusReports[0].properties.Logs, undefined);
});

test("createPochi: ファイル指定が無くなると宣言が消えて前回の表示が消え、コールバックも 404 になる", async () => {
  let registry = { filePaths: ["/var/log/messages"], logPaths: [] };
  const client = fakeClient({ registryFiles: () => registry });
  const pochi = makePochiWithFiles(client, {
    sshFilesCollect: async () => [
      { path: "/var/log/messages", mode: "full", content: Buffer.from("full text") },
    ],
  });
  await pochi.runCycle();
  assert.equal((await pochi.serveFileCallback("/file/1/var/log/messages")).status, 200);
  registry = { filePaths: [], logPaths: [] };
  await pochi.runCycle();
  assert.equal(client.statusReports.length, 2);
  assert.ok(client.statusReports[0].properties.Files);
  assert.equal(client.statusReports[1].properties.Files, undefined);
  // 許可リストも入れ替わり、外れたパスには応答しない
  assert.deepEqual(await pochi.serveFileCallback("/file/1/var/log/messages"), { status: 404 });
});

test("createPochi: レジストリ取得の失敗では宣言は付かず、通常の報告は行われる", async () => {
  const client = fakeClient({ registryError: new Error("API エラー") });
  const pochi = makePochiWithFiles(client, {
    sshFilesCollect: async () => [{ path: "/x", mode: "full", content: "x" }],
  });
  await pochi.runCycle();
  assert.equal(client.statusReports.length, 1);
  assert.equal(client.statusReports[0].properties.Files, undefined);
  assert.equal(client.statusReports[0].properties.Logs, undefined);
});

test("createPochi: レジストリ取得に失敗した周期は宣言と許可リストを前回のまま維持する", async () => {
  let fail = false;
  const client = fakeClient({
    registryFiles: () => {
      if (fail) throw new Error("API エラー");
      return { filePaths: ["/var/log/messages"], logPaths: [] };
    },
  });
  const pochi = makePochiWithFiles(client, {
    sshFilesCollect: async () => [
      { path: "/var/log/messages", mode: "full", content: Buffer.from("full text") },
    ],
  });
  await pochi.runCycle();
  fail = true;
  await pochi.runCycle();
  // 2周期目も前回の宣言が status に同梱され続け、応答もできる
  assert.equal(client.statusReports.length, 2);
  assert.ok(client.statusReports[1].properties.Files);
  assert.deepEqual(await pochi.serveFileCallback("/file/1/var/log/messages"), {
    status: 200,
    content: "full text",
  });
});

test("createPochi: 宣言の同梱は SSH の状態に左右されない（取得はコールバック時だけ）", async () => {
  const client = fakeClient({
    registryFiles: { filePaths: ["/var/log/messages"], logPaths: [] },
  });
  const pochi = makePochiWithFiles(client, {
    sshFilesCollect: async () => {
      throw new Error("SSH 接続に失敗しました");
    },
  });
  await pochi.runCycle();
  assert.equal(client.statusReports.length, 1);
  assert.ok(client.statusReports[0].properties.Memory);
  // SSH が失敗していても、宣言（コールバックパス）は status に同梱される
  assert.deepEqual(client.statusReports[0].properties.Files.value, [
    { type: "file", name: "messages", path: "/file/1/var/log/messages" },
  ]);
});

test("createPochi: SSH 経路のデバイスでも宣言は status に同梱し、array は最大16件", async () => {
  const filePaths = Array.from({ length: 20 }, (_, i) => `/file${i}`);
  const client = fakeClient({
    registryFiles: { filePaths, logPaths: ["/tail.log"] },
  });
  const pochi = createPochi(CONFIG, {
    client,
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: async () => ({ properties: {}, percents: {} }),
    sshFilesCollect: async () => [],
    loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
  });
  await pochi.runCycle();
  // SSH 経路では status 本体は空でも、宣言だけは同梱される
  const properties = client.statusReports[0].properties;
  // 宣言は中身を持たないので件数上限（16件）だけが効く
  assert.equal(properties.Files.value.length, 16);
  assert.equal(properties.Files.value[0].path, "/file/1/file0");
  assert.deepEqual(properties.Logs.value, [
    { type: "logfile", name: "tail.log", path: "/log/1/tail.log" },
  ]);
});

test("createPochi: saveSettings は sshUser を検証して反映し、不正な名前は例外にする", async () => {
  const saved = [];
  const client = fakeClient();
  const pochi = makePochiWithSettings(client, VALUES_WITH_OS, defaultSettings(), {
    saveSettings: async (settings) => {
      saved.push(settings);
    },
  });
  const normalized = await pochi.saveSettings({ sshUser: "monitor" });
  assert.equal(normalized.sshUser, "monitor");
  assert.equal(pochi.getSettings().sshUser, "monitor");
  assert.equal(saved.length, 1);
  await assert.rejects(() => pochi.saveSettings({ sshUser: "" }), /入力してください/);
  await assert.rejects(() => pochi.saveSettings({ sshUser: "Bad Name" }), /SSH ユーザー名/);
  // 失敗した保存は現在値を変えない
  assert.equal(saved.length, 1);
  assert.equal(pochi.getSettings().sshUser, "monitor");
});
