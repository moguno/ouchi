import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cpuUsagePercent,
  cpuIowaitPercent,
  buildReportFromValues,
  splitProperties,
  alarmsForItems,
  elementAlarmsForItems,
  applyAlarms,
  describeReport,
} from "../src/metrics.js";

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
  assert.deepEqual(properties.Memory, {
    type: "range-double",
    current: 8,
    max: 16,
    unit: "GB",
  });
  assert.equal(percents.memory, 50);
  const disks = properties.Disks;
  assert.equal(disks.type, "range-map-int");
  assert.deepEqual(disks.value, [{ label: "/", current: 192, max: 240, unit: "GB" }]);
  // 要素警報の材料（要素と同順の使用率）も percents に入る
  assert.deepEqual(percents.diskElements, [{ label: "/", percent: 80 }]);
});

test("buildReportFromValues: Disks は 1 GiB 未満を MB で出し、極小だけ省く", () => {
  const { properties, percents } = buildReportFromValues({
    disks: [
      // OpenWrt（FortiGate 50E）の /overlay 実測形: 21632 KiB 中 19712 KiB 使用
      { mountpoint: "/overlay", usedBytes: 19712 * 1024, sizeBytes: 21632 * 1024, percent: 91 },
      { mountpoint: "/", usedBytes: 5 * 1024 ** 3, sizeBytes: 10 * 1024 ** 3, percent: 50 },
      // MB でも 0 に丸まる極小サイズは省く
      { mountpoint: "/tiny", usedBytes: 0, sizeBytes: 100 * 1024, percent: 0 },
    ],
  });
  assert.deepEqual(properties.Disks.value, [
    { label: "/", current: 5, max: 10, unit: "GB" },
    { label: "/overlay", current: 19, max: 21, unit: "MB" },
  ]);
  assert.deepEqual(percents.diskElements, [
    { label: "/", percent: 50 },
    { label: "/overlay", percent: 91 },
  ]);
});

test("buildReportFromValues: Memory は GB の小数1桁で、警報判定は使用率のまま", () => {
  const gib = 1024 * 1024 * 1024;
  // 総量 16 GiB、使用量 7.3 GiB → 7.3 / 16.0 GB
  const { properties } = buildReportFromValues({
    memTotalBytes: 16 * gib,
    memAvailableBytes: 16 * gib - Math.round(7.3 * gib),
  });
  assert.deepEqual(properties.Memory, {
    type: "range-double",
    current: 7.3,
    max: 16,
    unit: "GB",
  });
  // 使用率 90% は表示が GB になっても従来どおり warning
  const busy = buildReportFromValues({
    memTotalBytes: 16 * gib,
    memAvailableBytes: Math.round(1.6 * gib),
  });
  assert.equal(busy.properties.Memory.current, 14.4);
  assert.ok(Math.abs(busy.percents.memory - 90) < 0.01);
  assert.deepEqual(
    alarmsForItems(busy.percents, { memory: { warn: 85, err: 95 } }),
    { Memory: { level: "warning", message: "メモリ 90.0%" } },
  );
  // 総量が小さく max が 0.0 に丸まる場合はキーごと省く
  // （使用率は description 用に残る）
  const tiny = buildReportFromValues({
    memTotalBytes: 32 * 1024 * 1024,
    memAvailableBytes: 16 * 1024 * 1024,
  });
  assert.equal(tiny.properties.Memory, undefined);
  assert.equal(tiny.percents.memory, 50);
});

test("buildReportFromValues: Swap は GB の小数1桁で、総量0では省き、警報は使用率で判定する", () => {
  const gib = 1024 * 1024 * 1024;
  // 総量 4 GiB、使用量 1.5 GiB → 1.5 / 4.0 GB、使用率 37.5%
  const { properties, percents } = buildReportFromValues({
    swapTotalBytes: 4 * gib,
    swapFreeBytes: Math.round(2.5 * gib),
  });
  assert.deepEqual(properties.Swap, {
    type: "range-double",
    current: 1.5,
    max: 4,
    unit: "GB",
  });
  assert.ok(Math.abs(percents.swap - 37.5) < 0.01);
  // description には含めない
  assert.equal(describeReport(percents), "指標なし");
  // スワップ総量が0の機器では項目自体を出さない
  const none = buildReportFromValues({ swapTotalBytes: 0, swapFreeBytes: 0 });
  assert.equal(none.properties.Swap, undefined);
  assert.equal(none.percents.swap, undefined);
  // 取れなかった周期・無効化した項目も省く
  assert.equal(buildReportFromValues({}).properties.Swap, undefined);
  const disabled = buildReportFromValues(
    { swapTotalBytes: 4 * gib, swapFreeBytes: 0 },
    new Set(["Memory"]),
  );
  assert.equal(disabled.properties.Swap, undefined);
  assert.equal(disabled.percents.swap, undefined);
  // 閾値境界: 85% で warning、95% で err（既定 85 / 95）
  const thresholds = { swap: { warn: 85, err: 95 } };
  assert.deepEqual(alarmsForItems({ swap: 84.9 }, thresholds), {});
  assert.deepEqual(alarmsForItems({ swap: 85 }, thresholds), {
    Swap: { level: "warning", message: "スワップ 85.0%" },
  });
  assert.deepEqual(alarmsForItems({ swap: 95 }, thresholds), {
    Swap: { level: "err", message: "スワップ 95.0%" },
  });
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
  assert.deepEqual(properties.Hostname, { type: "short-string", value: "host.example.jp" });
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
  assert.deepEqual(specProperties.Hostname, { type: "short-string", value: "somehost.example.jp" });
});

test("splitProperties: 空でも落ちない", () => {
  const empty = { statusProperties: {}, specProperties: {} };
  assert.deepEqual(splitProperties({}), empty);
  assert.deepEqual(splitProperties(undefined), empty);
});

test("splitProperties: important フラグは項目の重要既定に基づき付く（移行期間）", () => {
  const { properties } = buildReportFromValues({
    cpuUsage: 12.3,
    memTotalBytes: 16 * 1024 * 1024 * 1024,
    memAvailableBytes: 8 * 1024 * 1024 * 1024,
    fans: [{ label: "fan1", rpm: 1200 }],
    hostname: "somehost.example.jp",
  });
  const { statusProperties, specProperties } = splitProperties(properties);
  // 重要既定の項目（CPU / Memory）には付く
  assert.equal(statusProperties.CPU.important, true);
  assert.equal(statusProperties.Memory.important, true);
  // 既定で通常の項目（Fans）には付かない
  assert.equal(statusProperties.Fans.items.fan1.value, 1200);
  assert.equal(statusProperties.Fans.important, undefined);
  // spec には付かない
  assert.equal(specProperties.Hostname.important, undefined);
  // 元の property オブジェクトは書き換えない
  assert.equal(properties.Memory.important, undefined);
});

test("buildReportFromValues: 温度は Temp の range-map-int、ファンは Fans の map にする", () => {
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
    type: "range-map-int",
    value: [
      { label: "platform_coretemp_0 temp1", current: 92, max: 100, unit: "℃" },
      // 47.5℃ は整数に丸めて 48
      { label: "platform_coretemp_0 temp2", current: 48, max: 100, unit: "℃" },
    ],
  });
  // 要素警報の材料（要素と同順の温度）も percents に入る
  assert.deepEqual(percents.tempElements, [
    { label: "platform_coretemp_0 temp1", celsius: 92 },
    { label: "platform_coretemp_0 temp2", celsius: 48 },
  ]);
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
  temps.push({ label: "sensor 0", celsius: 99 }); // 同名は最初の値が残る
  const { properties, percents } = buildReportFromValues({
    temps,
    fans: [{ label: "fan1", rpm: 1000.4 }],
  });
  assert.equal(properties.Temp.value.length, 16);
  assert.equal(properties.Temp.value[0].label, "sensor 0");
  assert.equal(properties.Temp.value[0].current, 40);
  // tempMax は16件に収まらなかった分（最大 99）も含めて判定に使う
  assert.equal(percents.tempMax, 99);
  assert.deepEqual(properties.Fans.items.fan1, { type: "int", value: 1000, icon: "iconify:mdi:fan" });
  // センサーなし（空・未指定）ではキーごと省く
  assert.equal(buildReportFromValues({ temps: [], fans: [] }).properties.Temp, undefined);
  assert.equal(buildReportFromValues({ temps: [], fans: [] }).properties.Fans, undefined);
  assert.equal(buildReportFromValues({}).percents.tempMax, undefined);
});

test("buildReportFromValues: 物理 NIC を NIC の map にする（up は速度/duplex、down は状態のみ）", () => {
  const { properties, percents } = buildReportFromValues({
    nics: [
      { name: "eth0", operstate: "up", speedMbps: 1000, duplex: "full" },
      { name: "eth1", operstate: "down", speedMbps: 1000, duplex: "full" },
      { name: "wlan0", operstate: "up" },
      { name: "eth2", operstate: "up", duplex: "half" },
      { name: "eth3", operstate: "up", speedMbps: 100 },
      { name: "eth4", operstate: "dormant" },
    ],
  });
  assert.deepEqual(properties.NIC, {
    type: "map",
    items: {
      eth0: { type: "short-string", value: "1000 Mbps / full", icon: "iconify:mdi:ethernet" },
      // down は速度が取れていても出さない
      eth1: { type: "short-string", value: "down", icon: "iconify:mdi:ethernet" },
      // 速度・duplex 不明（Wi-Fi 等）は up のみ
      wlan0: { type: "short-string", value: "up", icon: "iconify:mdi:ethernet" },
      eth2: { type: "short-string", value: "up / half", icon: "iconify:mdi:ethernet" },
      eth3: { type: "short-string", value: "100 Mbps", icon: "iconify:mdi:ethernet" },
      // up/down 以外の operstate はそのまま
      eth4: { type: "short-string", value: "dormant", icon: "iconify:mdi:ethernet" },
    },
  });
  // 表示のみで警報の材料にはしない
  assert.deepEqual(percents, {});
  // 物理 NIC が無ければキーごと省く
  assert.equal(buildReportFromValues({ nics: [] }).properties.NIC, undefined);
  assert.equal(buildReportFromValues({}).properties.NIC, undefined);
  // 設定で無効化した場合は出さない
  const disabled = buildReportFromValues(
    { nics: [{ name: "eth0", operstate: "up", speedMbps: 1000, duplex: "full" }] },
    new Set(["CPU"]),
  );
  assert.equal(disabled.properties.NIC, undefined);
});

test("buildReportFromValues: NIC は16件で打ち切り、同名は最初の値を残す", () => {
  const nics = Array.from({ length: 20 }, (_, i) => ({
    name: `eth${i}`,
    operstate: "up",
    speedMbps: 1000,
    duplex: "full",
  }));
  nics.push({ name: "eth0", operstate: "down" }); // 同名は map では最初の値が残る
  const { properties } = buildReportFromValues({ nics });
  assert.equal(Object.keys(properties.NIC.items).length, 16);
  assert.equal(properties.NIC.items.eth0.value, "1000 Mbps / full");
});

test("buildReportFromValues: 開いているポートを TCP / UDP 分けて short-array にする（昇順・番号のみ）", () => {
  // 名前解決はしない。番号だけを short-string 要素で並べる
  const { properties, percents } = buildReportFromValues({
    tcpPorts: [8006, 22, 12345, 22],
    udpPorts: [51820, 53],
  });
  assert.deepEqual(properties["TCP ports"], {
    type: "short-array",
    value: [
      { type: "short-string", value: "22" },
      { type: "short-string", value: "8006" },
      { type: "short-string", value: "12345" },
    ],
  });
  assert.deepEqual(properties["UDP ports"], {
    type: "short-array",
    value: [
      { type: "short-string", value: "53" },
      { type: "short-string", value: "51820" },
    ],
  });
  // 表示のみで警報の材料にはしない
  assert.deepEqual(percents, {});
  // 0件・未指定ではキーごと省く
  assert.equal(buildReportFromValues({ tcpPorts: [], udpPorts: [] }).properties["TCP ports"], undefined);
  assert.equal(buildReportFromValues({}).properties["UDP ports"], undefined);
  // 設定で無効化した場合は出さない
  const disabled = buildReportFromValues(
    { tcpPorts: [22], udpPorts: [53] },
    new Set(["CPU", "UDP ports"]),
  );
  assert.equal(disabled.properties["TCP ports"], undefined);
  assert.ok(disabled.properties["UDP ports"]);
});

test("buildReportFromValues: ポートは16件で打ち切り、小さい順に残す", () => {
  const tcpPorts = Array.from({ length: 20 }, (_, i) => 20000 - i * 100);
  const { properties } = buildReportFromValues({ tcpPorts });
  assert.equal(properties["TCP ports"].value.length, 16);
  // 昇順に並び、大きい方（20000 等）が落ちる
  assert.equal(properties["TCP ports"].value[0].value, "18100");
  assert.equal(properties["TCP ports"].value[15].value, "19600");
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

test("splitProperties: Temp / Fans / NIC / ポートは spec ではなく status 行き", () => {
  const { properties } = buildReportFromValues({
    temps: [{ label: "Core 0", celsius: 55 }],
    fans: [{ label: "fan1", rpm: 1200 }],
    nics: [{ name: "eth0", operstate: "up", speedMbps: 1000, duplex: "full" }],
    tcpPorts: [22],
    udpPorts: [53],
    os: { name: "Debian GNU/Linux 12 (bookworm)" },
  });
  const { statusProperties, specProperties } = splitProperties(properties);
  assert.deepEqual(Object.keys(statusProperties).sort(), [
    "Fans",
    "NIC",
    "TCP ports",
    "Temp",
    "UDP ports",
  ]);
  assert.deepEqual(Object.keys(specProperties), ["OS"]);
  // ポートは重要既定でないので important フラグは付かない
  assert.equal(statusProperties["TCP ports"].important, undefined);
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

test("elementAlarmsForItems: しきい値を超えた要素だけに警報が付く", () => {
  const thresholds = {
    disk: { warn: 85, err: 95 },
    temp: { warn: 85, err: 95 },
  };
  const percents = {
    diskMax: 96,
    diskElements: [
      { label: "/", percent: 96 },
      { label: "/data", percent: 90 },
      { label: "/boot", percent: 40 },
    ],
    tempMax: 92,
    tempElements: [
      { label: "Core 0", celsius: 92 },
      { label: "Core 1", celsius: 50 },
    ],
  };
  assert.deepEqual(elementAlarmsForItems(percents, thresholds), {
    Disks: [
      { level: "err", message: "ディスク / 96.0%" },
      { level: "warning", message: "ディスク /data 90.0%" },
      null,
    ],
    Temp: [{ level: "warning", message: "温度 Core 0 92℃" }, null],
  });
  // トップレベルは従来どおり最悪値で付く
  assert.deepEqual(alarmsForItems(percents, thresholds), {
    Disks: { level: "err", message: "ディスク 96.0%" },
    Temp: { level: "warning", message: "温度 92℃" },
  });
  // 全要素がしきい値未満・しきい値なし・材料なしでは何も付かない
  assert.deepEqual(
    elementAlarmsForItems({ diskElements: [{ label: "/", percent: 10 }] }, thresholds),
    {},
  );
  assert.deepEqual(elementAlarmsForItems(percents, { disk: null, temp: null }), {});
  assert.deepEqual(elementAlarmsForItems({}, thresholds), {});
});

test("applyAlarms: トップレベルと range-map 要素に付け、important と両立する", () => {
  const properties = {
    CPU: { type: "range-double", current: 96, max: 100, unit: "%", important: true },
    Disks: {
      type: "range-map-int",
      value: [
        { label: "/", current: 96, max: 100, unit: "GB" },
        { label: "/data", current: 40, max: 100, unit: "GB" },
      ],
    },
    Fans: { type: "map", items: { fan1: { type: "int", value: 1200 } } },
  };
  const result = applyAlarms(
    properties,
    {
      CPU: { level: "err", message: "CPU 96.0%" },
      Disks: { level: "err", message: "ディスク 96.0%" },
      Temp: { level: "warning", message: "温度 90℃" },
    },
    {
      Disks: [{ level: "err", message: "ディスク / 96.0%" }, null],
      Temp: [{ level: "warning", message: "温度 Core 0 90℃" }],
    },
  );
  // important は残り、alarm が重なる
  assert.deepEqual(result.CPU, {
    type: "range-double",
    current: 96,
    max: 100,
    unit: "%",
    important: true,
    alarm: { level: "err", message: "CPU 96.0%" },
  });
  // range-map はキー自体にも、警報のある要素にも付く
  assert.deepEqual(result.Disks.alarm, { level: "err", message: "ディスク 96.0%" });
  assert.deepEqual(result.Disks.value[0].alarm, { level: "err", message: "ディスク / 96.0%" });
  assert.equal(result.Disks.value[1].alarm, undefined);
  // 対象外のキーには付かない
  assert.equal(result.Fans.alarm, undefined);
  // properties に無いキーの警報は捨てられる（要素警報も）
  assert.equal(result.Temp, undefined);
  // 元のオブジェクトは書き換えない
  assert.equal(properties.CPU.alarm, undefined);
  assert.equal(properties.Disks.alarm, undefined);
  assert.equal(properties.Disks.value[0].alarm, undefined);
});

test("splitProperties: 行き先はキーで固定で、設定では動かせない", () => {
  const properties = {
    CPU: { type: "range-double", current: 1, max: 100, unit: "%" },
    OS: { type: "long-string", value: "Debian" },
    Hostname: { type: "short-string", value: "host-a" },
    Fans: { type: "map", items: {} },
    FutureKey: { type: "int", value: 1 },
  };
  const { statusProperties, specProperties } = splitProperties(properties);
  // OS / Hostname は spec 固定、項目定義に無いキーは status へ倒れる。
  // CPU は重要フラグの既定がオンなので important: true が付く
  assert.deepEqual(Object.keys(statusProperties).sort(), ["CPU", "Fans", "FutureKey"]);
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
