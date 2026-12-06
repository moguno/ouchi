import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseMetrics,
  cpuSnapshot,
  cpuUsagePercent,
  buildDeviceReport,
  buildReportFromValues,
  splitProperties,
  levelForPercents,
  describeReport,
} from "../src/metrics.js";

const SAMPLE = `# HELP node_cpu_seconds_total Seconds the CPUs spent in each mode.
# TYPE node_cpu_seconds_total counter
node_cpu_seconds_total{cpu="0",mode="idle"} 1000
node_cpu_seconds_total{cpu="0",mode="user"} 200
node_cpu_seconds_total{cpu="0",mode="system"} 100
node_cpu_seconds_total{cpu="1",mode="idle"} 1000
node_cpu_seconds_total{cpu="1",mode="user"} 200
node_cpu_seconds_total{cpu="1",mode="system"} 100
node_memory_MemTotal_bytes 1.7179869184e+10
node_memory_MemAvailable_bytes 8.589934592e+09
node_filesystem_size_bytes{device="/dev/sda1",fstype="ext4",mountpoint="/"} 2.577e+11
node_filesystem_avail_bytes{device="/dev/sda1",fstype="ext4",mountpoint="/"} 5.154e+10
node_filesystem_size_bytes{device="tmpfs",fstype="tmpfs",mountpoint="/run"} 1e+09
node_filesystem_avail_bytes{device="tmpfs",fstype="tmpfs",mountpoint="/run"} 5e+08
`;

test("parseMetrics: ラベルと指数表記を読める", () => {
  const byName = parseMetrics(SAMPLE);
  assert.equal(byName.get("node_cpu_seconds_total").length, 6);
  assert.equal(byName.get("node_memory_MemTotal_bytes")[0].value, 17179869184);
});

test("cpuUsagePercent: idle 差分から使用率を出す", () => {
  const before = { total: 2600, idle: 2000 };
  const after = { total: 2800, idle: 2100 };
  // total +200, idle +100 → 使用率 50%
  assert.equal(cpuUsagePercent(before, after), 50);
  assert.equal(cpuUsagePercent(null, after), null);
  assert.equal(cpuUsagePercent(after, before), null); // 巻き戻り
});

test("cpuSnapshot: 全CPU合算と idle 合算", () => {
  const snapshot = cpuSnapshot(parseMetrics(SAMPLE));
  assert.equal(snapshot.total, 2600);
  assert.equal(snapshot.idle, 2000);
});

test("buildDeviceReport: Memory と Disks（tmpfs除外）を構造化する", () => {
  const { properties, percents } = buildDeviceReport(parseMetrics(SAMPLE), 42.34);
  assert.deepEqual(properties.CPU, { type: "range-double", current: 42.3, max: 100, unit: "%" });
  assert.equal(properties.Memory.type, "range-int");
  assert.equal(properties.Memory.max, 16384);
  assert.equal(properties.Memory.current, 8192);
  assert.equal(percents.memory, 50);
  const disks = properties.Disks;
  assert.equal(disks.type, "map");
  assert.deepEqual(Object.keys(disks.items), ["/"]);
  assert.equal(disks.items["/"].unit, "GB");
  assert.equal(disks.items["/"].max, 240);
});

const EXTENDED = `# HELP node_os_info OS information.
node_os_info{id="debian",name="Debian GNU/Linux",pretty_name="Debian GNU/Linux 12 (bookworm)",version_id="12"} 1
node_uname_info{machine="x86_64",release="6.1.0-21-amd64",sysname="Linux"} 1
node_cpu_info{core_id="0",cpu="0",model_name="Intel(R) Core(TM) i5-9500",package_id="0"} 1
node_cpu_info{core_id="1",cpu="1",model_name="Intel(R) Core(TM) i5-9500",package_id="0"} 1
node_cpu_info{core_id="0",cpu="2",model_name="Intel(R) Core(TM) i5-9500",package_id="0"} 1
node_cpu_info{core_id="1",cpu="3",model_name="Intel(R) Core(TM) i5-9500",package_id="0"} 1
node_cpu_seconds_total{cpu="0",mode="idle"} 100
node_cpu_seconds_total{cpu="1",mode="idle"} 100
node_cpu_seconds_total{cpu="2",mode="idle"} 100
node_cpu_seconds_total{cpu="3",mode="idle"} 100
node_memory_MemTotal_bytes 1.7179869184e+10
node_memory_MemAvailable_bytes 8.589934592e+09
`;

test("buildDeviceReport: OS / Kernel / CPU model / Cores / Threads を付ける", () => {
  const { properties } = buildDeviceReport(parseMetrics(EXTENDED), null, {
    debian: "iconify:simple-icons:debian",
  });
  assert.deepEqual(properties.OS, {
    type: "long-string",
    value: "Debian GNU/Linux 12 (bookworm)",
    icon: "iconify:simple-icons:debian",
  });
  assert.deepEqual(properties.Kernel, { type: "long-string", value: "6.1.0-21-amd64" });
  assert.deepEqual(properties["CPU model"], {
    type: "long-string",
    value: "Intel(R) Core(TM) i5-9500",
  });
  // 物理コア = (package 0, core 0/1) の2組、スレッド = cpu 0..3 の4つ
  assert.deepEqual(properties.Cores, { type: "int", value: 2 });
  assert.deepEqual(properties.Threads, { type: "int", value: 4 });
});

test("buildDeviceReport: 対応表に無い OS は icon なし、取れない項目は省く", () => {
  const { properties } = buildDeviceReport(parseMetrics(EXTENDED), null, {});
  assert.equal(properties.OS.icon, undefined);
  assert.equal(properties.OS.value, "Debian GNU/Linux 12 (bookworm)");

  const plain = buildDeviceReport(parseMetrics(SAMPLE), null);
  assert.equal(plain.properties.OS, undefined);
  assert.equal(plain.properties.Kernel, undefined);
  assert.equal(plain.properties["CPU model"], undefined);
  assert.equal(plain.properties.Cores, undefined);
});

test("buildDeviceReport: OS 名は100文字で切り詰める", () => {
  const longName = "X".repeat(150);
  const text = `node_os_info{id="debian",pretty_name="${longName}"} 1`;
  const { properties } = buildDeviceReport(parseMetrics(text), null, {});
  assert.equal(properties.OS.value.length, 100);
});

test("buildReportFromValues: USB は array で並べ、重複を保持する", () => {
  const { properties } = buildReportFromValues({
    usb: ["USB Receiver", "USB Receiver", "Keyboard"],
  });
  assert.deepEqual(properties.USB, {
    type: "array",
    value: [
      { type: "long-string", value: "USB Receiver" },
      { type: "long-string", value: "USB Receiver" },
      { type: "long-string", value: "Keyboard" },
    ],
  });
});

test("buildReportFromValues: USB は16件で打ち切り、空名は落とし、0件なら省く", () => {
  const many = Array.from({ length: 20 }, (_, i) => `Device ${i}`);
  const { properties } = buildReportFromValues({ usb: many });
  assert.equal(properties.USB.value.length, 16);
  assert.equal(properties.USB.value[15].value, "Device 15");

  const withEmpty = buildReportFromValues({ usb: ["", "  ", "Mouse"] });
  assert.deepEqual(withEmpty.properties.USB.value, [{ type: "long-string", value: "Mouse" }]);

  assert.equal(buildReportFromValues({ usb: [] }).properties.USB, undefined);
  assert.equal(buildReportFromValues({}).properties.USB, undefined);
});

test("buildReportFromValues: Storage は map でデバイス名→型番にする", () => {
  const { properties } = buildReportFromValues({
    storage: [
      { device: "sda", model: "WDC WD10EZEX-08WN4A0" },
      { device: "nvme0n1", model: "Samsung SSD 970 EVO Plus 500GB" },
    ],
  });
  assert.deepEqual(properties.Storage, {
    type: "map",
    items: {
      sda: { type: "long-string", value: "WDC WD10EZEX-08WN4A0" },
      nvme0n1: { type: "long-string", value: "Samsung SSD 970 EVO Plus 500GB" },
    },
  });
});

test("buildReportFromValues: Storage は16件で打ち切り、0件なら省く", () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ device: `sd${i}`, model: `Model ${i}` }));
  const { properties } = buildReportFromValues({ storage: many });
  assert.equal(Object.keys(properties.Storage.items).length, 16);
  assert.equal(properties.Storage.items.sd15.value, "Model 15");

  assert.equal(buildReportFromValues({ storage: [] }).properties.Storage, undefined);
  assert.equal(
    buildReportFromValues({ storage: [{ device: "sda", model: "  " }] }).properties.Storage,
    undefined,
  );
  assert.equal(buildReportFromValues({}).properties.Storage, undefined);
});

test("levelForPercents: 85で warning、95で err", () => {
  const thresholds = { warn: 85, err: 95 };
  assert.equal(levelForPercents({ memory: 50 }, thresholds).level, "healthy");
  assert.equal(levelForPercents({ memory: 85 }, thresholds).level, "warning");
  assert.equal(levelForPercents({ diskMax: 96 }, thresholds).level, "err");
  assert.equal(levelForPercents({ diskMax: 96 }, thresholds).worst, "disk");
  assert.equal(levelForPercents({}, thresholds).level, "healthy");
});

test("describeReport: 異常時のみ message が付く", () => {
  const ok = describeReport({ cpu: 10, memory: 20 }, { level: "healthy", worst: null });
  assert.equal(ok.message, undefined);
  const bad = describeReport(
    { memory: 90 },
    { level: "warning", worst: "memory" },
  );
  assert.ok(bad.message.includes("メモリ"));
  assert.ok(bad.message.length <= 100);
});

test("splitProperties: 稼働系は status、静的情報は spec に分かれる", () => {
  const { properties } = buildReportFromValues({
    cpuUsage: 12.3,
    memTotalBytes: 16 * 1024 * 1024 * 1024,
    memAvailableBytes: 8 * 1024 * 1024 * 1024,
    disks: [{ mountpoint: "/", usedBytes: 3 * 1024 ** 3, sizeBytes: 8 * 1024 ** 3, percent: 37.5 }],
    os: { name: "Debian GNU/Linux 12 (bookworm)", icon: "iconify:simple-icons:debian" },
    kernel: "6.1.0",
    cpuModel: "Some CPU",
    cores: 4,
    threads: 8,
    board: "Some Board",
    usb: ["Logitech USB Receiver"],
    storage: [{ device: "sda", model: "WDC WD10EZEX-08WN4A0" }],
  });
  const { statusProperties, specProperties } = splitProperties(properties);
  assert.deepEqual(Object.keys(statusProperties).sort(), ["CPU", "Disks", "Memory"]);
  assert.deepEqual(Object.keys(specProperties).sort(), [
    "Board",
    "CPU model",
    "Cores",
    "Kernel",
    "OS",
    "Storage",
    "Threads",
    "USB",
  ]);
});

test("splitProperties: 空でも落ちない", () => {
  assert.deepEqual(splitProperties({}), { statusProperties: {}, specProperties: {} });
  assert.deepEqual(splitProperties(undefined), { statusProperties: {}, specProperties: {} });
});
