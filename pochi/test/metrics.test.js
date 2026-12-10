import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cpuUsagePercent,
  cpuIowaitPercent,
  buildReportFromValues,
  splitProperties,
  alarmsForItems,
  applyAlarms,
  describeReport,
} from "../src/metrics.js";
import { defaultSettings } from "../src/settings.js";

test("cpuUsagePercent: idle 差分から使用率を出す", () => {
  const before = { total: 2600, idle: 2000 };
  const after = { total: 2800, idle: 2100 };
  // total +200, idle +100 → 使用率 50%
  assert.equal(cpuUsagePercent(before, after), 50);
  assert.equal(cpuUsagePercent(null, after), null);
  assert.equal(cpuUsagePercent(after, before), null); // 巻き戻り
});

test("cpuIowaitPercent: iowait 差分の割合を出す", () => {
  const before = { total: 2600, idle: 2000, iowait: 100 };
  const after = { total: 2800, idle: 2100, iowait: 150 };
  // total +200, iowait +50 → 25%
  assert.equal(cpuIowaitPercent(before, after), 25);
  assert.equal(cpuIowaitPercent(null, after), null); // 初回は前回値なし
  assert.equal(cpuIowaitPercent(after, before), null); // 巻き戻り
});

test("buildReportFromValues: Memory と Disks を構造化する", () => {
  const { properties, percents } = buildReportFromValues({
    cpuUsage: 42.34,
    memTotalBytes: 17179869184,
    memAvailableBytes: 8589934592,
    disks: [
      { mountpoint: "/", usedBytes: 206158430208, sizeBytes: 257700000000, percent: 80 },
    ],
  });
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

test("buildReportFromValues: iowait を渡すと IOWait が付き、渡さなければ省く", () => {
  const { properties, percents } = buildReportFromValues({ cpuUsage: 42.34, iowait: 7.89 });
  assert.deepEqual(properties.IOWait, { type: "range-double", current: 7.9, max: 100, unit: "%" });
  // 警報の材料（percents）には入れない
  assert.equal(percents.iowait, undefined);
  // 差分が取れなかった（null）場合はキーごと省く
  const first = buildReportFromValues({ cpuUsage: null, iowait: null });
  assert.equal(first.properties.IOWait, undefined);
});

test("buildReportFromValues: IOWait は小数1桁の range-double で、無効化すると省く", () => {
  const { properties } = buildReportFromValues({ cpuUsage: 50, iowait: 12.34 });
  assert.deepEqual(properties.IOWait, { type: "range-double", current: 12.3, max: 100, unit: "%" });
  // 取れなかった周期は省く
  assert.equal(buildReportFromValues({ iowait: null }).properties.IOWait, undefined);
  assert.equal(buildReportFromValues({}).properties.IOWait, undefined);
  // 設定で無効化した項目は出さない
  const enabled = new Set(["CPU"]);
  assert.equal(buildReportFromValues({ iowait: 10 }, enabled).properties.IOWait, undefined);
});

test("buildReportFromValues: IOWait が高くても警報に効かない", () => {
  const { percents } = buildReportFromValues({ cpuUsage: 10, iowait: 99.9 });
  const alarms = alarmsForItems(percents, {
    cpu: { warn: 85, err: 95 },
    memory: { warn: 85, err: 95 },
    disk: { warn: 85, err: 95 },
    temp: { warn: 85, err: 95 },
  });
  assert.deepEqual(alarms, {});
});

test("buildReportFromValues: OS の icon はそのまま付き、取れない項目は省く", () => {
  const { properties } = buildReportFromValues({
    os: { name: "Debian GNU/Linux 12 (bookworm)", icon: "iconify:simple-icons:debian" },
    kernel: "6.1.0-21-amd64",
    cpuModel: "Intel(R) Core(TM) i5-9500",
    cores: 2,
    threads: 4,
    hostname: "host.example.jp",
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
  assert.deepEqual(properties.Cores, { type: "int", value: 2 });
  assert.deepEqual(properties.Threads, { type: "int", value: 4 });
  // ホスト名は FQDN 形式なら分離せずそのまま入れる
  assert.deepEqual(properties.Hostname, { type: "string", value: "host.example.jp" });
  assert.equal(properties.Domain, undefined);

  // icon が無い OS は icon なし、取れない項目は省く
  const plain = buildReportFromValues({ os: { name: "Some OS" } });
  assert.equal(plain.properties.OS.icon, undefined);
  assert.equal(plain.properties.Kernel, undefined);
  assert.equal(plain.properties["CPU model"], undefined);
  assert.equal(plain.properties.Cores, undefined);
  assert.equal(plain.properties.Hostname, undefined);
});

test("buildReportFromValues: OS 名は100文字で切り詰める", () => {
  const longName = "X".repeat(150);
  const { properties } = buildReportFromValues({ os: { name: longName } });
  assert.equal(properties.OS.value.length, 100);
});

test("buildReportFromValues: USB は array で並べ、重複を保持する", () => {
  const { properties } = buildReportFromValues({
    usb: [{ value: "USB Receiver" }, { value: "USB Receiver" }, { value: "Keyboard" }],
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

test("buildReportFromValues: USB は項目の icon をそのまま通す", () => {
  const { properties } = buildReportFromValues({
    usb: [
      { value: "[3.0] RTL9210 NVME", icon: "iconify:mdi:harddisk" },
      { value: "[1.1] USB Receiver", icon: "iconify:mdi:mouse" },
      { value: "Plain Device" },
    ],
  });
  assert.deepEqual(properties.USB, {
    type: "array",
    value: [
      { type: "long-string", value: "[3.0] RTL9210 NVME", icon: "iconify:mdi:harddisk" },
      { type: "long-string", value: "[1.1] USB Receiver", icon: "iconify:mdi:mouse" },
      { type: "long-string", value: "Plain Device" },
    ],
  });
});

test("buildReportFromValues: USB は16件で打ち切り、空名は落とし、0件なら省く", () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ value: `Device ${i}` }));
  const { properties } = buildReportFromValues({ usb: many });
  assert.equal(properties.USB.value.length, 16);
  assert.equal(properties.USB.value[15].value, "Device 15");

  const withEmpty = buildReportFromValues({ usb: [{ value: "" }, { value: "  " }, { value: "Mouse" }] });
  assert.deepEqual(withEmpty.properties.USB.value, [{ type: "long-string", value: "Mouse" }]);

  assert.equal(buildReportFromValues({ usb: [] }).properties.USB, undefined);
  assert.equal(buildReportFromValues({}).properties.USB, undefined);
});

test("buildReportFromValues: Storage は map でデバイス名→型番にする", () => {
  const { properties } = buildReportFromValues({
    storage: [
      { device: "sda", model: "WDC WD10EZEX-08WN4A0", icon: "iconify:mdi:harddisk" },
      { device: "nvme0n1", model: "Samsung SSD 970 EVO Plus 500GB", icon: "iconify:bi:nvme-fill" },
    ],
  });
  assert.deepEqual(properties.Storage, {
    type: "map",
    items: {
      sda: { type: "long-string", value: "WDC WD10EZEX-08WN4A0", icon: "iconify:mdi:harddisk" },
      nvme0n1: { type: "long-string", value: "Samsung SSD 970 EVO Plus 500GB", icon: "iconify:bi:nvme-fill" },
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

test("alarmsForItems: 境界値で warning / err がキーごとに付く", () => {
  const thresholds = {
    cpu: { warn: 85, err: 95 },
    memory: { warn: 85, err: 95 },
    disk: { warn: 85, err: 95 },
    temp: { warn: 85, err: 95 },
  };
  // しきい値未満なら警報なし、ちょうど warn で warning、ちょうど err で err
  assert.deepEqual(alarmsForItems({ memory: 50 }, thresholds), {});
  assert.deepEqual(alarmsForItems({ memory: 84.9 }, thresholds), {});
  assert.deepEqual(alarmsForItems({ memory: 85 }, thresholds), {
    Memory: { level: "warning", message: "メモリ 85.0%" },
  });
  assert.deepEqual(alarmsForItems({ memory: 95 }, thresholds), {
    Memory: { level: "err", message: "メモリ 95.0%" },
  });
  // ディスクは最大使用率で判定し、Disks キーの警報になる
  assert.deepEqual(alarmsForItems({ diskMax: 96 }, thresholds), {
    Disks: { level: "err", message: "ディスク 96.0%" },
  });
  // 値が無ければ何も付かない
  assert.deepEqual(alarmsForItems({}, thresholds), {});
});

test("describeReport: description だけを組み立てる", () => {
  assert.equal(describeReport({ cpu: 10, memory: 20 }), "CPU 10.0% / Mem 20.0%");
  assert.equal(describeReport({ memory: 90 }), "Mem 90.0%");
  assert.equal(describeReport({}), "指標なし");
});

test("splitProperties: 稼働系は status、素性（識別情報を含む）は spec に分かれる", () => {
  const { properties } = buildReportFromValues({
    cpuUsage: 12.3,
    memTotalBytes: 16 * 1024 * 1024 * 1024,
    memAvailableBytes: 8 * 1024 * 1024 * 1024,
    disks: [{ mountpoint: "/", usedBytes: 3 * 1024 ** 3, sizeBytes: 8 * 1024 ** 3, percent: 37.5 }],
    os: { name: "Debian GNU/Linux 12 (bookworm)", icon: "iconify:simple-icons:debian" },
    kernel: "6.1.0",
    machine: "Some Machine",
    hostname: "somehost.example.jp",
    cpuModel: "Some CPU",
    cores: 4,
    threads: 8,
    board: "Some Board",
    usb: [{ value: "Logitech USB Receiver" }],
    storage: [{ device: "sda", model: "WDC WD10EZEX-08WN4A0" }],
  });
  const { statusProperties, specProperties } = splitProperties(properties);
  assert.deepEqual(Object.keys(statusProperties).sort(), ["CPU", "Disks", "Memory"]);
  // Machine / Hostname も spec 行き（identity は spec へ統合された）
  assert.deepEqual(Object.keys(specProperties).sort(), [
    "Board",
    "CPU model",
    "Cores",
    "Hostname",
    "Kernel",
    "Machine",
    "OS",
    "Storage",
    "Threads",
    "USB",
  ]);
  assert.deepEqual(specProperties.Machine, { type: "long-string", value: "Some Machine" });
  assert.deepEqual(specProperties.Hostname, { type: "string", value: "somehost.example.jp" });
});

test("splitProperties: 空でも落ちない", () => {
  const empty = { statusProperties: {}, specProperties: {} };
  assert.deepEqual(splitProperties({}), empty);
  assert.deepEqual(splitProperties(undefined), empty);
});

test("splitProperties: 重要フラグがオンのステータス項目にだけ important: true が付く", () => {
  const settings = defaultSettings();
  settings.items.Fans.important = true; // 既定オフの項目をオンにする
  settings.items.CPU.important = false; // 既定オンの項目をオフにする
  const { properties } = buildReportFromValues({
    cpuUsage: 12.3,
    memTotalBytes: 16 * 1024 * 1024 * 1024,
    memAvailableBytes: 8 * 1024 * 1024 * 1024,
    fans: [{ label: "fan1", rpm: 1200 }],
    hostname: "somehost.example.jp",
  });
  const { statusProperties, specProperties } = splitProperties(properties, settings);
  // 既定オン（Memory）は付く
  assert.equal(statusProperties.Memory.important, true);
  // 設定でオンにした Fans にも付く
  assert.equal(statusProperties.Fans.items.fan1.value, 1200);
  assert.equal(statusProperties.Fans.important, true);
  // 設定でオフにした CPU には付かない
  assert.equal(statusProperties.CPU.important, undefined);
  // spec には付かない
  assert.equal(specProperties.Hostname.important, undefined);
  // 元の property オブジェクトは書き換えない
  assert.equal(properties.Memory.important, undefined);
});

test("splitProperties: 無効な項目はどちらの送り先にも入らない", () => {
  const settings = defaultSettings();
  settings.items.Memory.enabled = false;
  settings.items.Hostname.enabled = false;
  const { properties } = buildReportFromValues({
    memTotalBytes: 16 * 1024 * 1024 * 1024,
    memAvailableBytes: 8 * 1024 * 1024 * 1024,
    hostname: "somehost.example.jp",
  });
  const { statusProperties, specProperties } = splitProperties(properties, settings);
  assert.equal(statusProperties.Memory, undefined);
  assert.equal(specProperties.Hostname, undefined);
});

test("buildReportFromValues: 温度・ファンの読み取り値を Temp / Fans の map にする", () => {
  const { properties, percents } = buildReportFromValues({
    temps: [
      { label: "platform_coretemp_0 temp1", celsius: 92 },
      { label: "platform_coretemp_0 temp2", celsius: 47.5 },
    ],
    fans: [
      { label: "platform_nct6775_0 fan1", rpm: 1350 },
      { label: "platform_nct6775_0 fan2", rpm: 0 },
    ],
  });
  assert.deepEqual(properties.Temp, {
    type: "map",
    items: {
      // 47.5℃ は range-int 用に 48 へ丸める
      "platform_coretemp_0 temp1": { type: "range-int", current: 92, max: 100, unit: "℃", icon: "iconify:mdi:thermometer" },
      "platform_coretemp_0 temp2": { type: "range-int", current: 48, max: 100, unit: "℃", icon: "iconify:mdi:thermometer" },
    },
  });
  assert.deepEqual(properties.Fans, {
    type: "map",
    items: {
      "platform_nct6775_0 fan1": { type: "int", value: 1350, icon: "iconify:mdi:fan" },
      "platform_nct6775_0 fan2": { type: "int", value: 0, icon: "iconify:mdi:fan" },
    },
  });
  assert.equal(percents.tempMax, 92);
  // センサーが無ければキーごと省く
  const plain = buildReportFromValues({});
  assert.equal(plain.properties.Temp, undefined);
  assert.equal(plain.properties.Fans, undefined);
  assert.equal(plain.percents.tempMax, undefined);
});

test("buildReportFromValues: Temp / Fans は16件で打ち切り、同名ラベルは最初の値を残す", () => {
  const temps = Array.from({ length: 20 }, (_, i) => ({ label: `sensor ${i}`, celsius: 40 + i }));
  temps.push({ label: "sensor 0", celsius: 99 }); // 同名は map では最初の値が残る
  const { properties, percents } = buildReportFromValues({
    temps,
    fans: [{ label: "fan1", rpm: 1000.4 }],
  });
  assert.equal(Object.keys(properties.Temp.items).length, 16);
  assert.equal(properties.Temp.items["sensor 0"].current, 40);
  // tempMax は16件に収まらなかった分（最大 99）も含めて判定に使う
  assert.equal(percents.tempMax, 99);
  assert.deepEqual(properties.Fans.items.fan1, { type: "int", value: 1000, icon: "iconify:mdi:fan" });
  // センサーなし（空・未指定）ではキーごと省く
  assert.equal(buildReportFromValues({ temps: [], fans: [] }).properties.Temp, undefined);
  assert.equal(buildReportFromValues({ temps: [], fans: [] }).properties.Fans, undefined);
  assert.equal(buildReportFromValues({}).percents.tempMax, undefined);
});

test("alarmsForItems: 温度は℃のしきい値で判定し、Temp キーの警報になる", () => {
  const thresholds = {
    cpu: { warn: 85, err: 95 },
    memory: { warn: 85, err: 95 },
    disk: { warn: 85, err: 95 },
    temp: { warn: 85, err: 95 },
  };
  assert.deepEqual(alarmsForItems({ tempMax: 84 }, thresholds), {});
  assert.deepEqual(alarmsForItems({ tempMax: 85 }, thresholds), {
    Temp: { level: "warning", message: "温度 85℃" },
  });
  assert.deepEqual(alarmsForItems({ tempMax: 95 }, thresholds), {
    Temp: { level: "err", message: "温度 95℃" },
  });
  // 温度しきい値は項目ごとに差し替えられる
  assert.deepEqual(
    alarmsForItems({ tempMax: 75 }, { ...thresholds, temp: { warn: 70, err: 80 } }),
    { Temp: { level: "warning", message: "温度 75℃" } },
  );
  // 使用率と温度は独立に判定され、両方のキーに警報が付き得る
  assert.deepEqual(alarmsForItems({ cpu: 96, tempMax: 97 }, thresholds), {
    CPU: { level: "err", message: "CPU 96.0%" },
    Temp: { level: "err", message: "温度 97℃" },
  });
});

test("describeReport: 温度は description に入れない", () => {
  assert.equal(describeReport({ cpu: 10, tempMax: 92 }), "CPU 10.0%");
  assert.equal(describeReport({ tempMax: 97 }), "指標なし");
});

test("splitProperties: Temp / Fans は spec ではなく status 行き", () => {
  const { properties } = buildReportFromValues({
    temps: [{ label: "Core 0", celsius: 55 }],
    fans: [{ label: "fan1", rpm: 1200 }],
    os: { name: "Debian GNU/Linux 12 (bookworm)" },
  });
  const { statusProperties, specProperties } = splitProperties(properties);
  assert.deepEqual(Object.keys(statusProperties).sort(), ["Fans", "Temp"]);
  assert.deepEqual(Object.keys(specProperties), ["OS"]);
});

test("alarmsForItems: 項目ごとのしきい値で判定する", () => {
  const thresholds = {
    cpu: { warn: 50, err: 70 },
    memory: { warn: 85, err: 95 },
    disk: { warn: 85, err: 95 },
    temp: { warn: 85, err: 95 },
  };
  // CPU は自前の緩いしきい値（warn 50）で warning、Memory も自前の
  // しきい値で warning。全体で1つに潰さず、両キーに付く。
  assert.deepEqual(alarmsForItems({ cpu: 60, memory: 90 }, thresholds), {
    CPU: { level: "warning", message: "CPU 60.0%" },
    Memory: { level: "warning", message: "メモリ 90.0%" },
  });
  // CPU だけ超えていれば CPU だけ（60 は CPU の warn 50 以上、err 70 未満）
  assert.deepEqual(alarmsForItems({ cpu: 60, memory: 10 }, thresholds), {
    CPU: { level: "warning", message: "CPU 60.0%" },
  });
  // err を超えた項目は err で付く
  assert.deepEqual(alarmsForItems({ cpu: 75, memory: 90 }, thresholds), {
    CPU: { level: "err", message: "CPU 75.0%" },
    Memory: { level: "warning", message: "メモリ 90.0%" },
  });
  assert.deepEqual(alarmsForItems({ cpu: 10 }, thresholds), {});
  assert.deepEqual(alarmsForItems({}, thresholds), {});
});

test("alarmsForItems: しきい値が null の項目は判定から外れる", () => {
  const thresholds = { cpu: null, memory: { warn: 85, err: 95 }, disk: null, temp: null };
  assert.deepEqual(alarmsForItems({ cpu: 99, memory: 10, diskMax: 99, tempMax: 99 }, thresholds), {});
});

test("applyAlarms: トップレベルのキーにだけ付け、important と両立する", () => {
  const properties = {
    CPU: { type: "range-double", current: 96, max: 100, unit: "%", important: true },
    Disks: {
      type: "map",
      items: { "/": { type: "range-int", current: 96, max: 100, unit: "%" } },
    },
    Fans: { type: "map", items: { fan1: { type: "int", value: 1200 } } },
  };
  const result = applyAlarms(properties, {
    CPU: { level: "err", message: "CPU 96.0%" },
    Disks: { level: "err", message: "ディスク 96.0%" },
    Temp: { level: "warning", message: "温度 90℃" },
  });
  // important は残り、alarm が重なる
  assert.deepEqual(result.CPU, {
    type: "range-double",
    current: 96,
    max: 100,
    unit: "%",
    important: true,
    alarm: { level: "err", message: "CPU 96.0%" },
  });
  // map はキー自体に付き、要素には付かない
  assert.deepEqual(result.Disks.alarm, { level: "err", message: "ディスク 96.0%" });
  assert.equal(result.Disks.items["/"].alarm, undefined);
  // 対象外のキーには付かない
  assert.equal(result.Fans.alarm, undefined);
  // properties に無いキーの警報は捨てられる
  assert.equal(result.Temp, undefined);
  // 元のオブジェクトは書き換えない
  assert.equal(properties.CPU.alarm, undefined);
  assert.equal(properties.Disks.alarm, undefined);
});

test("splitProperties: 行き先はキーで固定で、設定では動かせない。無効な項目は落とす", () => {
  const settings = defaultSettings();
  settings.items.Fans.enabled = false;
  const properties = {
    CPU: { type: "range-double", current: 1, max: 100, unit: "%" },
    OS: { type: "long-string", value: "Debian" },
    Hostname: { type: "string", value: "host-a" },
    Fans: { type: "map", items: {} },
    FutureKey: { type: "int", value: 1 },
  };
  const { statusProperties, specProperties } = splitProperties(properties, settings);
  // OS / Hostname は spec 固定、設定に無いキーは status へ倒れる。
  // CPU は重要フラグの既定がオンなので important: true が付く
  assert.deepEqual(Object.keys(statusProperties).sort(), ["CPU", "FutureKey"]);
  assert.equal(statusProperties.CPU.important, true);
  assert.deepEqual(Object.keys(specProperties).sort(), ["Hostname", "OS"]);
});

test("describeReport: visible で description の項目を絞れる", () => {
  const filtered = describeReport(
    { cpu: 10, memory: 20, diskMax: 30 },
    { cpu: false, memory: true, disk: true },
  );
  assert.equal(filtered, "Mem 20.0% / Disk 30.0%");
});

test("buildReportFromValues: enabled で無効な項目は properties と percents から省かれる", () => {
  const enabled = new Set(["Memory", "OS"]);
  const { properties, percents } = buildReportFromValues(
    {
      cpuUsage: 50,
      memTotalBytes: 1024 * 1024 * 1024,
      memAvailableBytes: 512 * 1024 * 1024,
      os: { name: "Debian GNU/Linux 12" },
      kernel: "6.1.0",
    },
    enabled,
  );
  assert.deepEqual(Object.keys(properties).sort(), ["Memory", "OS"]);
  assert.equal(percents.cpu, undefined);
  assert.equal(percents.memory, 50);
});
