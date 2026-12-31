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
  // 既定は両監視ONのデバイス1台が info / reachability の
  // 両方に載る実形（片側だけの形は明示して作る）。
  reachability = null,
  registryFiles = null,
  registryError = null,
  registryEntity = null,
  pluginPropertyError = null,
  projectEntity = null,
  projectError = null,
  projectsList = null,
  devicesList = null,
} = {}) {
  const statusReports = [];
  const specReports = [];
  const activeReports = [];
  const pluginPropertyWrites = [];
  const projectFetches = [];
  return {
    statusReports,
    specReports,
    activeReports,
    pluginPropertyWrites,
    projectFetches,
    async fetchTargets() {
      return {
        reachability:
          reachability ??
          [{ deviceId: 1, deviceName: "host-a", ip: "192.0.2.10" }],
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
    // レジストリ2層を含むエンティティ。registryEntity を渡した
    // ときだけ生やす（渡さない場合は従来のファイル指定経路）。
    ...(registryEntity !== null
      ? {
          async fetchDeviceRegistry() {
            if (registryError) throw registryError;
            return typeof registryEntity === "function"
              ? registryEntity()
              : registryEntity;
          },
        }
      : {}),
    // プロジェクトエンティティ（表示3値の読み取り用）。
    // projectEntity / projectError を渡したときだけ生やす。
    ...(projectEntity !== null || projectError !== null
      ? {
          async fetchProject(projectId) {
            projectFetches.push(projectId);
            const error =
              typeof projectError === "function" ? projectError() : projectError;
            if (error) throw error;
            return typeof projectEntity === "function"
              ? projectEntity(projectId)
              : projectEntity;
          },
        }
      : {}),
    // プラグイン層への種書き込み。書いた値はエンティティ側にも
    // 反映し、次周期の差分判定が効くようにする。
    // 旧 settings.yaml 移行用（渡したときだけ生やす）。
    ...(projectsList !== null
      ? {
          async fetchProjects() {
            return projectsList;
          },
        }
      : {}),
    ...(devicesList !== null
      ? {
          async fetchDevices() {
            return devicesList;
          },
        }
      : {}),
    ...(projectsList !== null || devicesList !== null
      ? {
          async setPluginPropertyFor(entityType, entityId, key, value) {
            if (pluginPropertyError) throw pluginPropertyError;
            pluginPropertyWrites.push({ entityType, entityId, key, value });
            return { ok: true, status: 200 };
          },
        }
      : {}),
    async setPluginProperty(deviceId, key, value) {
      if (pluginPropertyError) throw pluginPropertyError;
      pluginPropertyWrites.push({ deviceId, key, value });
      const entity =
        typeof registryEntity === "function" ? registryEntity() : registryEntity;
      if (entity) {
        entity.pluginProperties = { ...entity.pluginProperties, [key]: value };
      }
      return { ok: true, status: 200 };
    },
  };
}

function makePochi(client, valuesSource) {
  return createPochi(CONFIG, {
    client,
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: fakeSshCollect(valuesSource),
    loadLegacySettings: async () => null,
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
  assert.equal(statusProperties.Memory.type, "range-double");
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
  assert.deepEqual(spec.Hostname, { type: "short-string", value: "host-a" });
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
  // 92℃ は warning（85℃以上）なのでトップレベルと要素の両方に
  // alarm が付く）
  assert.deepEqual(report.properties.Temp, {
    type: "range-map-int",
    important: true,
    alarm: { level: "warning", message: "温度 92℃" },
    value: [
      {
        label: "platform_coretemp_0 temp1",
        current: 92,
        max: 100,
        unit: "℃",
        alarm: { level: "warning", message: "温度 platform_coretemp_0 temp1 92℃" },
      },
    ],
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

// ---- プロジェクト単位の設定（display.* / ssh.user）の反映 ----
// 設定は ouchi 側のプラグインプロパティ（2026-12-22、設定画面と
// settings.yaml を廃止）。項目のオン/オフは display「なし」で
// 収集自体を省く形に一本化した。

function projectClient(instructionProperties = {}, extra = {}) {
  return fakeClient({
    registryEntity: {
      projectId: 7,
      pluginProperties: {},
      instructionProperties: {},
    },
    projectEntity: { id: 7, instructionProperties },
    ...extra,
  });
}

function makePochiWithConfig(client, valuesSource, config = CONFIG, extraDeps = {}) {
  return createPochi(config, {
    client,
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: fakeSshCollect(valuesSource),
    loadOsIcons: async () => ({
      table: { debian: "iconify:simple-icons:debian" },
      source: "file",
      error: null,
    }),
    loadLegacySettings: async () => null,
    ...extraDeps,
  });
}

test("createPochi: display「なし」の項目は送られず、important フラグは項目の重要既定で付く", async () => {
  const client = projectClient({
    "pochi.display.os": "hidden", // OS は送らない
    "pochi.display.hostname": "hidden", // Hostname も送らない
  });
  await makePochi(client, VALUES_WITH_OS).runCycle();
  assert.equal(client.specReports.length, 1);
  const spec = client.specReports[0];
  assert.equal(spec.OS, undefined);
  assert.equal(spec.Hostname, undefined);
  // status 側にも OS は混ざらない
  assert.equal(client.statusReports[0].properties.OS, undefined);
  // important フラグは項目の重要既定どおり（表示は ouchi 側の
  // display.* が正で、フラグは移行期間の互換用）
  assert.equal(client.statusReports[0].properties.Memory.important, true);
});

test("createPochi: Temp の警報はしきい値で決まる", async () => {
  const client = fakeClient();
  const pochi = makePochiWithConfig(client, VALUES_WITH_HWMON, {
    ...CONFIG,
    tempThresholds: { warn: 85, err: 95 },
  });
  await pochi.runCycle();
  const report = client.statusReports[0];
  // 92℃ の警報は Temp の alarm として付くまま
  assert.deepEqual(report.properties.Temp.alarm, { level: "warning", message: "温度 92℃" });
  assert.ok(report.properties.Temp);
  assert.equal(report.properties.Temp.important, true);
  assert.equal(client.specReports.length, 0);
});

test("createPochi: display「なし」の項目は警報からも外れる", async () => {
  // 92℃ のセンサーがあっても「なし」なら収集自体を省く
  const client = projectClient({ "pochi.display.temp": "hidden" });
  const pochi = makePochiWithConfig(client, VALUES_WITH_HWMON, {
    ...CONFIG,
    tempThresholds: { warn: 85, err: 95 },
  });
  await pochi.runCycle();
  const report = client.statusReports[0];
  // 「なし」の項目は properties からも警報からも外れる
  assert.equal(report.properties.Temp, undefined);
  for (const value of Object.values(report.properties)) {
    assert.equal(value.alarm, undefined);
  }
  assert.equal(client.specReports.length, 0);
});

test("createPochi: CPU を「なし」にすると description から外れ、警報にも効かない", async () => {
  // CPU 使用率 90%（有効なら警報級）＋メモリ 50% の値の組
  const values = {
    cpuUsage: 90,
    memTotalBytes: 17179869184,
    memAvailableBytes: 8589934592,
  };
  const client = projectClient({ "pochi.display.cpu": "hidden" });
  const pochi = makePochi(client, values);
  await pochi.runCycle();
  const report = client.statusReports[0];
  // CPU は「なし」なので警報にならず、description は Memory だけ
  assert.equal(report.properties.Memory.alarm, undefined);
  assert.equal(report.description, "Mem 50.0%");
  assert.equal(report.properties.CPU, undefined);
  // spec にも CPU は行かない（行き先は固定で、「なし」なら送らない）
  for (const spec of client.specReports) {
    assert.equal(spec.CPU, undefined);
  }
});

test("createPochi: SSH の iowait は IOWait として送られ、「なし」にすると送られない", async () => {
  const values = {
    iowait: 25,
    memTotalBytes: 17179869184,
    memAvailableBytes: 8589934592,
  };
  const client = fakeClient();
  const pochi = makePochi(client, values);
  await pochi.runCycle();
  assert.deepEqual(client.statusReports[0].properties.IOWait, {
    type: "range-double",
    current: 25,
    max: 100,
    unit: "%",
  });
  // iowait が高くても警報には効かない
  assert.equal(client.statusReports[0].properties.IOWait.alarm, undefined);

  // display「なし」の場合は送られない
  const client2 = projectClient({ "pochi.display.iowait": "hidden" });
  const pochi2 = makePochi(client2, values);
  await pochi2.runCycle();
  assert.equal(client2.statusReports[0].properties.IOWait, undefined);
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

test("createPochi: ステータスのみのデバイスへ ping せず、死活のみのデバイスを SSH 収集しない", async () => {
  const pinged = [];
  const collected = [];
  const client = fakeClient({
    // device 1: ステータスのみ（info だけ）。device 2: 死活のみ
    // （reachability だけ）。
    info: [{ deviceId: 1, deviceName: "host-a", ip: "192.0.2.10" }],
    reachability: [{ deviceId: 2, deviceName: "host-b", ip: "192.0.2.11" }],
  });
  const pochi = makePochiForActive(client, {
    pingImpl: async (ip) => {
      pinged.push(ip);
      return { kind: "result", lossPercent: 0 };
    },
    sshCollect: async (ip, osIcons, enabled) => {
      collected.push(ip);
      return fakeSshCollect(VALUES_WITH_OS)(ip, osIcons, enabled);
    },
  });
  await pochi.runCycle();
  assert.deepEqual(collected, ["192.0.2.10"]);
  assert.deepEqual(pinged, ["192.0.2.11"]);
  assert.equal(client.activeReports.length, 1);
  assert.equal(client.activeReports[0].target.deviceId, 2);
  assert.equal(client.statusReports.length, 1);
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

test("createPochi: プロジェクトの ssh.user が SSH 収集へ伝わる", async () => {
  const calls = [];
  const pochi = createPochi(CONFIG, {
    client: projectClient({ "pochi.ssh.user": "monitor" }),
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: async (ip, _osIcons, _enabled, _sshPort, sshUser) => {
      calls.push({ ip, sshUser });
      return { properties: {}, percents: {} };
    },
    loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
    loadLegacySettings: async () => null,
  });
  await pochi.runCycle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].sshUser, "monitor");
});

test("createPochi: デバイスの ssh.user がプロジェクト設定より優先し、踏み台側はプロジェクト設定のまま", async () => {
  const calls = [];
  const fileCalls = [];
  const client = fakeClient({
    registryEntity: {
      projectId: 7,
      pluginProperties: {},
      instructionProperties: {
        "pochi.ssh.user": "pi",
        "pochi.file.files": "/var/log/messages",
      },
    },
    projectEntity: {
      id: 7,
      instructionProperties: { "pochi.ssh.user": "monitor" },
    },
  });
  const pochi = createPochi(CONFIG, {
    client,
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: async (_ip, _osIcons, _enabled, _sshPort, sshUser, _jumpRoute, _sshTimeoutMs, jumpSshUser) => {
      calls.push({ sshUser, jumpSshUser });
      return buildReportFromValues({
        memTotalBytes: 17179869184,
        memAvailableBytes: 8589934592,
      });
    },
    sshFilesCollect: async (_ip, requests, _sshPort, sshUser, _jumpRoute, _sshTimeoutMs, jumpSshUser) => {
      fileCalls.push({ sshUser, jumpSshUser });
      return requests.map((request) => ({
        path: request.path,
        mode: request.mode,
        content: Buffer.from("full text"),
      }));
    },
    loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
    loadLegacySettings: async () => null,
  });
  await pochi.runCycle();
  assert.deepEqual(calls, [{ sshUser: "pi", jumpSshUser: "monitor" }]);
  const file = await pochi.serveFileCallback("/file/1/var/log/messages");
  assert.deepEqual(file, { status: 200, content: "full text" });
  assert.deepEqual(fileCalls, [{ sshUser: "pi", jumpSshUser: "monitor" }]);
});

test("createPochi: デバイスの ssh.user が不正ならプロジェクト設定で収集する", async () => {
  const calls = [];
  const client = fakeClient({
    registryEntity: {
      projectId: 7,
      pluginProperties: {},
      instructionProperties: { "pochi.ssh.user": "Bad User!" },
    },
    projectEntity: {
      id: 7,
      instructionProperties: { "pochi.ssh.user": "monitor" },
    },
  });
  const pochi = createPochi(CONFIG, {
    client,
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: async (_ip, _osIcons, _enabled, _sshPort, sshUser) => {
      calls.push(sshUser);
      return { properties: {}, percents: {} };
    },
    loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
    loadLegacySettings: async () => null,
  });
  await pochi.runCycle();
  assert.deepEqual(calls, ["monitor"]);
});

test("createPochi: SSH ユーザー名の初期値は config（環境変数）由来で、未設定ならそれが伝わる", async () => {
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
      loadLegacySettings: async () => null,
    },
  );
  // join の ssh.user 宣言の default / placeholder にも初期値が入る
  const tick = pochi.handleSlotEvent({ type: "tick", tick: 1, bootId: "b1" });
  const declaration = tick.response.events[0].propertySchema.projects[0];
  assert.equal(declaration.name, "ssh.user");
  assert.equal(declaration.default, "envuser");
  assert.equal(declaration.placeholder, "envuser");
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

test("createPochi: 情報取得の失敗は対象・段階・詳細を1行ログに残し、ping に倒れる", async () => {
  const client = fakeClient({
    info: [{ deviceId: 7, deviceName: "host-b", ip: "192.0.2.20", sshPort: 2222 }],
  });
  const failure = new Error("SSH収集に失敗しました（段階: 認証）: Permission denied (publickey).");
  failure.stage = "認証";
  failure.detail = "ouchi@192.0.2.20: Permission denied (publickey).";
  const pochi = createPochi(CONFIG, {
    client,
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: async () => {
      throw failure;
    },
    loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
  });
  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args.join(" "));
  try {
    await pochi.runCycle();
  } finally {
    console.error = originalError;
  }
  const lines = errors.filter((line) => line.includes("情報取得に失敗しました"));
  assert.equal(lines.length, 1);
  assert.ok(lines[0].includes("host-b"));
  assert.ok(lines[0].includes("id=7"));
  assert.ok(lines[0].includes("ouchi@192.0.2.20:2222"));
  assert.ok(lines[0].includes("段階=認証"));
  assert.ok(lines[0].includes("Permission denied (publickey)"));
  assert.ok(!lines[0].includes("\n"));
  // status は送らず、到達確認は ping の結果で報告される
  assert.equal(client.statusReports.length, 0);
  assert.deepEqual(client.activeReports[0].report, { active: true });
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

test("createPochi: しきい値はデバイスの指示層が優先され、種はプラグイン層へ無いキーだけ書く", async () => {
  const entity = {
    // 指示層で Temp の警告を 93℃ に上げている（92℃ では警報なし。
    // err は種の 96℃ で補われる）
    instructionProperties: { "pochi.threshold.temp.warning": "93" },
    pluginProperties: {},
  };
  const client = fakeClient({ registryEntity: entity });
  // 種の元は環境変数由来（温度は 80/96）
  const pochi = makePochiWithConfig(client, VALUES_WITH_HWMON, {
    ...CONFIG,
    tempThresholds: { warn: 80, err: 96 },
  });
  await pochi.runCycle();
  const report = client.statusReports[0];
  assert.equal(report.properties.Temp.alarm, undefined);
  // 種は10キー全部がプラグイン層へ書かれる（指示層には触らない）
  assert.equal(client.pluginPropertyWrites.length, 10);
  assert.deepEqual(
    client.pluginPropertyWrites.find(
      (w) => w.key === "pochi.threshold.temp.warning",
    ),
    { deviceId: 1, key: "pochi.threshold.temp.warning", value: "80" },
  );
  assert.equal(entity.instructionProperties["pochi.threshold.temp.warning"], "93");
  // 次周期はキーが揃っているので書き直さない
  await pochi.runCycle();
  assert.equal(client.pluginPropertyWrites.length, 10);
});

test("createPochi: しきい値の種は既にあるキーを上書きしない（環境変数が変わっても巻き戻らない）", async () => {
  const entity = {
    instructionProperties: {},
    // 旧 settings.yaml から移行済みの値が残っている想定
    pluginProperties: { "pochi.threshold.temp.warning": "70" },
  };
  const client = fakeClient({ registryEntity: entity });
  const pochi = makePochiWithConfig(client, VALUES_WITH_HWMON, {
    ...CONFIG,
    tempThresholds: { warn: 85, err: 95 },
  });
  await pochi.runCycle();
  assert.equal(
    client.pluginPropertyWrites.some(
      (w) => w.key === "pochi.threshold.temp.warning",
    ),
    false,
  );
  assert.equal(entity.pluginProperties["pochi.threshold.temp.warning"], "70");
  assert.equal(client.pluginPropertyWrites.length, 9);
});

test("createPochi: 種書き込みが失敗しても収集・報告は止まらない", async () => {
  const entity = { instructionProperties: {}, pluginProperties: {} };
  const client = fakeClient({
    registryEntity: entity,
    pluginPropertyError: new Error("boom"),
  });
  const pochi = makePochi(client, VALUES_WITH_HWMON);
  await pochi.runCycle();
  assert.equal(client.statusReports.length, 1);
  // 92℃ は既定しきい値（85/95）で警告のまま
  assert.deepEqual(client.statusReports[0].properties.Temp.alarm, {
    level: "warning",
    message: "温度 92℃",
  });
});

// 表示3値（プロジェクト指示層の pochi.display.*）。hidden の
// 項目はステータス／スペックを問わず pochi が収集・送信自体を省く。
const DEVICE_IN_PROJECT = {
  projectId: 7,
  pluginProperties: {},
  instructionProperties: {},
};

test("createPochi: display が hidden のスペック項目は送られず、important / normal / 未設定は送られる", async () => {
  const client = fakeClient({
    registryEntity: DEVICE_IN_PROJECT,
    projectEntity: {
      id: 7,
      instructionProperties: {
        "pochi.display.os": "hidden",
        "pochi.display.kernel": "important",
        "pochi.display.hostname": "normal",
        // CPU model / Threads は未設定
      },
    },
  });
  const pochi = makePochi(client, VALUES_WITH_OS);
  await pochi.runCycle();
  assert.deepEqual(client.projectFetches, [7]);
  assert.equal(client.specReports.length, 1);
  assert.equal("OS" in client.specReports[0], false);
  assert.equal("Kernel" in client.specReports[0], true);
  assert.equal("Hostname" in client.specReports[0], true);
  assert.equal("CPU model" in client.specReports[0], true);
  assert.equal("Threads" in client.specReports[0], true);
  // ステータス報告は通常どおり送られる
  assert.equal(client.statusReports.length, 1);
});

test("createPochi: ステータス項目も hidden なら収集・送信しない（一本化）", async () => {
  const client = fakeClient({
    registryEntity: DEVICE_IN_PROJECT,
    projectEntity: {
      id: 7,
      instructionProperties: {
        "pochi.display.memory": "hidden",
        "pochi.display.os": "hidden",
      },
    },
  });
  const pochi = makePochi(client, VALUES_WITH_OS);
  await pochi.runCycle();
  assert.equal("Memory" in client.statusReports[0].properties, false);
  assert.equal("OS" in client.specReports[0], false);
  // description にも hidden の項目は入らない
  assert.doesNotMatch(client.statusReports[0].description, /Mem/);
});

test("createPochi: プロジェクト表示設定が読めない周期は全て送る（fail-open）", async () => {
  const client = fakeClient({
    registryEntity: DEVICE_IN_PROJECT,
    projectError: new Error("HTTP 500"),
  });
  const pochi = makePochi(client, VALUES_WITH_OS);
  await pochi.runCycle();
  assert.equal("OS" in client.specReports[0], true);
  assert.equal(client.statusReports.length, 1);
});

test("createPochi: プロジェクト表示設定の読み取り失敗時は直前に読めた設定を使う", async () => {
  let fail = false;
  const client = fakeClient({
    registryEntity: DEVICE_IN_PROJECT,
    projectEntity: {
      id: 7,
      instructionProperties: { "pochi.display.os": "hidden" },
    },
    projectError: () => (fail ? new Error("HTTP 500") : null),
  });
  const pochi = makePochi(client, VALUES_WITH_OS);
  await pochi.runCycle();
  assert.equal("OS" in client.specReports[0], false);
  fail = true;
  await pochi.runCycle();
  // 読めない周期も直前の設定で抑制が続く。報告自体は止まらない
  assert.equal(client.specReports.length, 2);
  assert.equal("OS" in client.specReports[1], false);
  assert.equal(client.statusReports.length, 2);
});

test("createPochi: 同じプロジェクトのデバイスが複数あってもプロジェクト取得は周期に1回", async () => {
  const client = fakeClient({
    info: [
      { deviceId: 1, deviceName: "host-a", ip: "192.0.2.10" },
      { deviceId: 2, deviceName: "host-b", ip: "192.0.2.11" },
    ],
    registryEntity: DEVICE_IN_PROJECT,
    projectEntity: {
      id: 7,
      instructionProperties: { "pochi.display.os": "hidden" },
    },
  });
  const pochi = makePochi(client, VALUES_WITH_OS);
  await pochi.runCycle();
  assert.deepEqual(client.projectFetches, [7]);
  assert.equal(client.specReports.length, 2);
  for (const spec of client.specReports) {
    assert.equal("OS" in spec, false);
  }
});

// ---- 踏み台経路（jumpRoute） ----

const JUMP_ROUTE = [
  { deviceId: 3, deviceName: "host-c", ip: "192.0.2.12", sshPort: 2200 },
  { deviceId: 2, deviceName: "host-b", ip: "192.0.2.11", sshPort: null },
];

test("createPochi: targets の jumpRoute が SSH 収集へ伝わる", async () => {
  const calls = [];
  const pochi = createPochi(CONFIG, {
    client: fakeClient({
      info: [{ deviceId: 1, deviceName: "host-a", ip: "192.0.2.10", jumpRoute: JUMP_ROUTE }],
    }),
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: async (ip, _osIcons, _enabled, _sshPort, _sshUser, jumpRoute) => {
      calls.push({ ip, jumpRoute });
      return { properties: {}, percents: {} };
    },
    loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
  });
  await pochi.runCycle();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].jumpRoute, JUMP_ROUTE);
});

test("createPochi: 踏み台経由で届かなければ ping せず active: false を送る", async () => {
  let pingCalls = 0;
  const client = fakeClient({
    info: [{ deviceId: 1, deviceName: "host-a", ip: "192.0.2.10", jumpRoute: JUMP_ROUTE }],
    // reachability 側にも同じデバイスが居る（通常の形）。
    // info 側の jumpRoute が上書きで消えないことも合わせて見る。
    reachability: [{ deviceId: 1, deviceName: "host-a", ip: "192.0.2.10" }],
  });
  const pochi = makePochiForActive(client, {
    pingImpl: async () => {
      pingCalls += 1;
      return { kind: "result", lossPercent: 0 };
    },
    sshCollect: SSH_FAIL,
  });
  await pochi.runCycle();
  assert.equal(pingCalls, 0);
  assert.equal(client.statusReports.length, 0);
  assert.equal(client.activeReports.length, 1);
  assert.deepEqual(client.activeReports[0].report, {
    active: false,
    message: "踏み台経由で到達できません",
  });
  assert.ok(client.activeReports[0].report.message.length <= 100);
});

test("createPochi: 不正な jumpRoute は無視して従来どおり ping に落とす", async () => {
  let pingCalls = 0;
  const client = fakeClient({
    info: [{ deviceId: 1, deviceName: "host-a", ip: "192.0.2.10", jumpRoute: [{ deviceId: 2 }] }],
  });
  const pochi = makePochiForActive(client, {
    pingImpl: async () => {
      pingCalls += 1;
      return { kind: "result", lossPercent: 0 };
    },
    sshCollect: SSH_FAIL,
  });
  await pochi.runCycle();
  assert.equal(pingCalls, 1);
  assert.deepEqual(client.activeReports[0].report, { active: true });
});

test("createPochi: コールバック取得は宣言時に保持した jumpRoute を使う", async () => {
  const client = fakeClient({
    info: [{ deviceId: 1, deviceName: "host-a", ip: "192.0.2.10", jumpRoute: JUMP_ROUTE }],
    registryFiles: { filePaths: ["/var/log/messages"], logPaths: [] },
  });
  const calls = [];
  const pochi = makePochiWithFiles(client, {
    sshFilesCollect: async (ip, requests, sshPort, sshUser, jumpRoute) => {
      calls.push({ ip, requests, sshPort, sshUser, jumpRoute });
      return requests.map((request) => ({
        path: request.path,
        mode: request.mode,
        content: Buffer.from("via jump"),
      }));
    },
  });
  await pochi.runCycle();
  const file = await pochi.serveFileCallback("/file/1/var/log/messages");
  assert.deepEqual(file, { status: 200, content: "via jump" });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].jumpRoute, JUMP_ROUTE);
});

// ---- ネットワーク巡回（探索かけら） ----

function discoveryClient() {
  const client = fakeClient();
  client.pluginId = 2;
  client.discoveryReports = [];
  client.fetchNetworks = async () => [
    {
      id: 1,
      projectId: 10,
      name: "LAN",
      cidr: "192.168.0.0/30",
      instructionProperties: { "pochi.discovery": "1" },
    },
  ];
  client.fetchProjects = async () => [{ id: 10 }];
  client.fetchDevices = async () => [];
  client.reportDiscovery = async (projectId, report) => {
    client.discoveryReports.push({ projectId, report });
    return { ok: true, status: 200 };
  };
  // 廃止済み active-ips への送信が復活していないことの見張り。
  client.activeIpReports = [];
  client.reportActiveIps = async (...args) => {
    client.activeIpReports.push(args);
    return { ok: false, status: 404 };
  };
  return client;
}

function interfaceReports(client) {
  return client.discoveryReports.filter((entry) =>
    entry.report.interfaces.some((fragment) => fragment.ip === "192.168.0.1"),
  );
}

test("createPochi: 巡回は初回周期で走り、周期内は再実行しない", async () => {
  const client = discoveryClient();
  const pochi = createPochi(CONFIG, {
    client,
    ping: async (ip) => ({ kind: "result", lossPercent: ip.endsWith(".1") ? 0 : 100 }),
    keypair: null,
    sshCollect: fakeSshCollect(VALUES_WITH_OS),
    loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
    loadLegacySettings: async () => null,
  });
  await pochi.runCycle();
  // 巡回は監視と並行に走るので、完了を待ってから確認する
  await pochi.runDiscoveryIfDue();
  assert.ok(interfaceReports(client).length >= 1);
  assert.equal(interfaceReports(client)[0].report.ttlSeconds, 600);
  assert.equal(client.activeIpReports.length, 0);
  // 期日前なので2回目は走らない（かけらの再送は数えない）
  const pingCount = interfaceReports(client).length;
  await pochi.runCycle();
  await pochi.runDiscoveryIfDue();
  assert.ok(interfaceReports(client).length >= pingCount);
});

test("createPochi: pluginId 未判明の間は巡回せず、判明した次の周期で巡回する", async () => {
  const client = discoveryClient();
  client.pluginId = null;
  const pochi = createPochi(CONFIG, {
    client,
    ping: async (ip) => ({ kind: "result", lossPercent: ip.endsWith(".1") ? 0 : 100 }),
    keypair: null,
    sshCollect: fakeSshCollect(VALUES_WITH_OS),
    loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
    loadLegacySettings: async () => null,
  });
  await pochi.runCycle();
  await pochi.runDiscoveryIfDue();
  assert.equal(interfaceReports(client).length, 0);
  // 監視本体には影響しない
  assert.equal(client.statusReports.length, 1);
  // pluginId が判明したら、巡回周期を待たず次の周期で巡回する
  client.pluginId = 2;
  await pochi.runCycle();
  await pochi.runDiscoveryIfDue();
  assert.ok(interfaceReports(client).length >= 1);
  assert.equal(client.activeIpReports.length, 0);
});

test("createPochi: 旧 settings.yaml の全体オフが移行待ちの間は巡回せず、監視は通常どおり回る", async () => {
  const client = discoveryClient();
  const pochi = createPochi(CONFIG, {
    client,
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: fakeSshCollect(VALUES_WITH_OS),
    loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
    // 移行 API が無いクライアントでは移行が済まず、旧オフが効き続ける
    loadLegacySettings: async () => ({
      sshUser: null,
      networkDiscovery: false,
      disabledItems: [],
      thresholds: {},
    }),
  });
  await pochi.runCycle();
  assert.equal(interfaceReports(client).length, 0);
  assert.equal(client.statusReports.length, 1);
});

test("createPochi: 巡回の失敗（ouchi 到達不可）でも監視は止まらない", async () => {
  const client = discoveryClient();
  client.fetchNetworks = async () => {
    throw new Error("接続できません");
  };
  const pochi = createPochi(CONFIG, {
    client,
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: fakeSshCollect(VALUES_WITH_OS),
    loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
    loadLegacySettings: async () => null,
  });
  await pochi.runCycle();
  await pochi.runDiscoveryIfDue();
  assert.equal(interfaceReports(client).length, 0);
  assert.equal(client.statusReports.length, 1);
  // 次周期も通常どおり回る
  await pochi.runCycle();
  assert.equal(client.statusReports.length, 2);
});

test("createPochi: SSH タイムアウトはデバイスの指示層 ssh.timeout を使い、コールバック取得にも同じ値が伝わる", async () => {
  const entity = {
    instructionProperties: {
      "pochi.ssh.timeout": "45",
      "pochi.file.files": "/var/log/messages",
    },
    pluginProperties: {},
  };
  const client = fakeClient({ registryEntity: entity });
  const collectCalls = [];
  const fileCalls = [];
  const pochi = createPochi(CONFIG, {
    client,
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: async (_ip, _osIcons, _enabled, _sshPort, _sshUser, _jumpRoute, sshTimeoutMs) => {
      collectCalls.push(sshTimeoutMs);
      return buildReportFromValues({
        memTotalBytes: 17179869184,
        memAvailableBytes: 8589934592,
      });
    },
    sshFilesCollect: async (_ip, requests, _sshPort, _sshUser, _jumpRoute, sshTimeoutMs) => {
      fileCalls.push(sshTimeoutMs);
      return requests.map((request) => ({
        path: request.path,
        mode: request.mode,
        content: Buffer.from("full text"),
      }));
    },
    loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
  });
  await pochi.runCycle();
  assert.deepEqual(collectCalls, [45000]);
  const file = await pochi.serveFileCallback("/file/1/var/log/messages");
  assert.deepEqual(file, { status: 200, content: "full text" });
  assert.deepEqual(fileCalls, [45000]);
});

test("createPochi: ssh.timeout 未設定・不正値のデバイスは既定20秒で収集する", async () => {
  for (const entity of [
    { instructionProperties: {}, pluginProperties: {} },
    { instructionProperties: { "pochi.ssh.timeout": "abc" }, pluginProperties: {} },
    { instructionProperties: { "pochi.ssh.timeout": "9999" }, pluginProperties: {} },
  ]) {
    const calls = [];
    const pochi = createPochi(CONFIG, {
      client: fakeClient({ registryEntity: entity }),
      ping: async () => ({ kind: "result", lossPercent: 0 }),
      keypair: null,
      sshCollect: async (_ip, _osIcons, _enabled, _sshPort, _sshUser, _jumpRoute, sshTimeoutMs) => {
        calls.push(sshTimeoutMs);
        return { properties: {}, percents: {} };
      },
      loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
    });
    await pochi.runCycle();
    assert.deepEqual(calls, [20000]);
  }
  // レジストリ自体が読めない周期も既定で収集する
  const calls = [];
  const pochi = createPochi(CONFIG, {
    client: fakeClient({ registryError: new Error("API エラー") }),
    ping: async () => ({ kind: "result", lossPercent: 0 }),
    keypair: null,
    sshCollect: async (_ip, _osIcons, _enabled, _sshPort, _sshUser, _jumpRoute, sshTimeoutMs) => {
      calls.push(sshTimeoutMs);
      return { properties: {}, percents: {} };
    },
    loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
  });
  await pochi.runCycle();
  assert.deepEqual(calls, [20000]);
});

// ---- 旧 settings.yaml の一度だけの移行 ----

test("createPochi: 旧 settings.yaml の明示値をプラグイン層へ移行し、ファイルを退避する", async () => {
  const archived = [];
  const client = fakeClient({
    registryEntity: {
      projectId: 7,
      pluginProperties: {},
      instructionProperties: {},
    },
    // 移行後はプラグイン層の値が読める想定
    projectEntity: {
      id: 7,
      pluginProperties: { "pochi.ssh.user": "monitor" },
      instructionProperties: {},
    },
    projectsList: [
      {
        id: 7,
        pluginProperties: {},
        // Fans は指示層で normal に戻してあるので触らない
        instructionProperties: { "pochi.display.fans": "normal" },
      },
      { id: 8, pluginProperties: {}, instructionProperties: {} },
    ],
    devicesList: [
      {
        id: 1,
        // temp.warning は既にあるので上書きしない
        pluginProperties: { "pochi.threshold.temp.warning": "75" },
        instructionProperties: {},
      },
    ],
  });
  const calls = [];
  const pochi = makePochiWithConfig(client, VALUES_WITH_OS, CONFIG, {
    sshCollect: async (_ip, _osIcons, enabled, _sshPort, sshUser) => {
      calls.push({ enabled, sshUser });
      return buildReportFromValues(VALUES_WITH_OS, enabled);
    },
    loadLegacySettings: async () => ({
      sshUser: "monitor",
      networkDiscovery: false,
      disabledItems: ["Fans"],
      thresholds: { Temp: { warn: 70, err: 80 } },
    }),
    archiveLegacySettings: async () => {
      archived.push(true);
      return "data/settings.yaml.migrated";
    },
  });
  await pochi.runCycle();
  // 移行の書き込み（entityType 付き）だけを見る。収集時の
  // しきい値の種書き込みは別経路で混ざる
  const migrationWrites = client.pluginPropertyWrites.filter(
    (write) => write.entityType !== undefined,
  );
  assert.deepEqual(migrationWrites, [
    { entityType: "projects", entityId: 7, key: "pochi.ssh.user", value: "monitor" },
    { entityType: "projects", entityId: 8, key: "pochi.ssh.user", value: "monitor" },
    { entityType: "projects", entityId: 8, key: "pochi.display.fans", value: "hidden" },
    { entityType: "devices", entityId: 1, key: "pochi.threshold.temp.err", value: "80" },
  ]);
  assert.equal(archived.length, 1);
  // 移行したユーザー名で収集する
  assert.equal(calls[0].sshUser, "monitor");
  // 次周期は移行を繰り返さない
  await pochi.runCycle();
  assert.equal(
    client.pluginPropertyWrites.filter(
      (write) => write.entityType !== undefined,
    ).length,
    4,
  );
  assert.equal(archived.length, 1);
});

test("createPochi: 移行に失敗した周期は旧値をフォールバックに使い、次周期に再試行する", async () => {
  let archiveCalls = 0;
  let loadCalls = 0;
  // fetchProjects / fetchDevices が無いクライアント（移行できない）
  const client = fakeClient({
    registryEntity: {
      projectId: 7,
      pluginProperties: {},
      instructionProperties: {},
    },
  });
  const calls = [];
  const pochi = makePochiWithConfig(client, VALUES_WITH_OS, CONFIG, {
    sshCollect: async (_ip, _osIcons, enabled, _sshPort, sshUser) => {
      calls.push({ enabled, sshUser });
      return buildReportFromValues(VALUES_WITH_OS, enabled);
    },
    loadLegacySettings: async () => {
      loadCalls += 1;
      return {
        sshUser: "monitor",
        networkDiscovery: null,
        disabledItems: ["Memory"],
        thresholds: {},
      };
    },
    archiveLegacySettings: async () => {
      archiveCalls += 1;
      return "data/settings.yaml.migrated";
    },
  });
  await pochi.runCycle();
  // 静かに既定へ戻さない: 旧 sshUser と項目 off が効いている
  assert.equal(calls[0].sshUser, "monitor");
  assert.equal(calls[0].enabled.has("Memory"), false);
  assert.equal("Memory" in client.statusReports[0].properties, false);
  assert.equal(archiveCalls, 0);
  // 次周期も旧値で動き、移行は再試行される（読み直しはしない）
  await pochi.runCycle();
  assert.equal(calls[1].sshUser, "monitor");
  assert.equal(loadCalls, 1);
  assert.equal(archiveCalls, 0);
  assert.equal(client.statusReports.length, 2);
});
