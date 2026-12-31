import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseCpuLine,
  parseMeminfo,
  parseDf,
  parseOsRelease,
  parseCpuinfo,
  parseDeviceTreeModel,
  parseDmiProductName,
  parseHostname,
  parseUsbDevices,
  parseUsbInterfaces,
  usbVersionForSpeed,
  parseStorageDevices,
  storageIconFor,
  formatStorageCapacity,
  parseNproc,
  parseHwmon,
  parseNetworkInterfaces,
  parseListeningPorts,
  parseProcessStatLine,
  parseProcessSection,
  topProcesses,
  buildSshReport,
  buildRemoteCommand,
  collectViaSsh,
  classifySshFailure,
  buildProxyCommand,
  shellQuote,
  buildFileCommand,
  parseFileOutput,
  collectFilesViaSsh,
  REMOTE_COMMAND,
} from "../src/ssh.js";

test("parseCpuLine は cpu 行から total / idle / iowait を作る", () => {
  const snap = parseCpuLine("cpu  100 0 100 800 20 0 10 0 0 0");
  assert.equal(snap.total, 1030);
  assert.equal(snap.idle, 800);
  // iowait は5番目の値（user, nice, system, idle の次）
  assert.equal(snap.iowait, 20);
  assert.equal(parseCpuLine("cpu0 1 2 3 4"), null);
  assert.equal(parseCpuLine(""), null);
});

test("parseMeminfo は kB をバイトへ変換する", () => {
  const { memTotalBytes, memAvailableBytes, swapTotalBytes, swapFreeBytes } =
    parseMeminfo(
      "MemTotal:        1015808 kB\nMemAvailable:     507904 kB\n" +
        "SwapTotal:       2097148 kB\nSwapFree:        1048576 kB\n",
    );
  assert.equal(memTotalBytes, 1015808 * 1024);
  assert.equal(memAvailableBytes, 507904 * 1024);
  assert.equal(swapTotalBytes, 2097148 * 1024);
  assert.equal(swapFreeBytes, 1048576 * 1024);
});

test("parseDf は疑似FSを除き使用量を取る", () => {
  const text = [
    "Filesystem     Type   1B-blocks        Used   Available Use% Mounted on",
    "/dev/mmcblk0p1 ext4   7800000000 6900000000   500000000  94% /",
    "tmpfs          tmpfs   500000000        1000   499999000   1% /run",
  ].join("\n");
  const disks = parseDf(text);
  assert.equal(disks.length, 1);
  assert.equal(disks[0].mountpoint, "/");
  assert.equal(disks[0].sizeBytes, 7800000000);
});

test("parseDf は BusyBox の -k 出力（1024-blocks）をバイトへ換算する", () => {
  // OpenWrt 実測形。squashfs / tmpfs / overlay は除き、
  // jffs2 の /overlay だけが残る。
  const text = [
    "Filesystem           Type       1024-blocks    Used Available Capacity Mounted on",
    "/dev/root            squashfs        3072      3072         0 100% /rom",
    "tmpfs                tmpfs        1032764    109728    923036  11% /tmp",
    "/dev/mtdblock7       jffs2          21632     17556      4076  81% /overlay",
    "overlayfs:/overlay   overlay        21632     17556      4076  81% /",
  ].join("\n");
  const disks = parseDf(text);
  assert.equal(disks.length, 1);
  assert.equal(disks[0].mountpoint, "/overlay");
  assert.equal(disks[0].sizeBytes, 21632 * 1024);
  assert.equal(disks[0].usedBytes, 17556 * 1024);
  assert.ok(Math.abs(disks[0].percent - (17556 / 21632) * 100) < 1e-9);
});

test("parseDf は overlay / overlayfs を対象外にする", () => {
  const text = [
    "Filesystem     Type      1B-blocks        Used   Available Use% Mounted on",
    "/dev/sda1      ext4     10737418240  5368709120  5368709120  50% /",
    "overlay        overlay  10737418240  5368709120  5368709120  50% /var/lib/docker/overlay2/abc/merged",
    "overlay        overlayfs 10737418240 5368709120  5368709120  50% /run/containers/storage/overlay/merged",
  ].join("\n");
  const disks = parseDf(text);
  assert.equal(disks.length, 1);
  assert.equal(disks[0].mountpoint, "/");
});

const SAMPLE = [
  "__STAT1__",
  "cpu  100 0 100 800 20 0 10 0 0 0",
  "__STAT2__",
  "cpu  150 0 150 900 20 0 10 0 0 0",
  "__MEM__",
  "MemTotal:        1000000 kB",
  "MemAvailable:     500000 kB",
  "__DF__",
  "Filesystem     Type   1B-blocks        Used   Available Use% Mounted on",
  "/dev/sda1      ext4  10737418240 5368709120  5368709120  50% /",
].join("\n");

test("buildSshReport は構造化 properties を作る", () => {
  const { properties, percents } = buildSshReport(SAMPLE);
  // CPU: total差分 200, idle差分 100 → 使用率 50%
  assert.equal(properties.CPU.current, 50);
  assert.equal(percents.cpu, 50);
  // Memory は GB 単位の小数1桁（総量 1000000 kB ≒ 0.95 GiB → 1.0、
  // 使用量はその半分 ≒ 0.48 GiB → 0.5）
  assert.deepEqual(properties.Memory, {
    type: "range-double",
    current: 0.5,
    max: 1,
    unit: "GB",
  });
  assert.deepEqual(properties.Disks.value, [
    { label: "/", current: 5, max: 10, unit: "GB" },
  ]);
});

test("buildSshReport は /proc/stat の内訳から IOWait を出す", () => {
  const text = [
    "__STAT1__",
    "cpu  100 0 100 800 20 0 10 0 0 0",
    "__STAT2__",
    "cpu  150 0 150 900 70 0 10 0 0 0",
    "__MEM__",
    "MemTotal:        1000000 kB",
    "MemAvailable:     500000 kB",
  ].join("\n");
  const { properties, percents } = buildSshReport(text);
  // total 差分 250, idle 差分 100 → CPU 60%。iowait 差分 50 → 20%
  assert.equal(properties.CPU.current, 60);
  assert.deepEqual(properties.IOWait, { type: "range-double", current: 20, max: 100, unit: "%" });
  // 警報の材料（percents）には入れない
  assert.equal(percents.iowait, undefined);
  // 設定で無効化した場合は出さない
  const disabled = buildSshReport(text, {}, new Set(["CPU", "Memory"]));
  assert.equal(disabled.properties.IOWait, undefined);
});

test("buildSshReport は解釈できない出力で例外にする", () => {
  assert.throws(() => buildSshReport("garbage"), /解釈できませんでした/);
});

test("parseOsRelease は引用符付きの値から PRETTY_NAME と ID を取る", () => {
  const { prettyName, id } = parseOsRelease(
    [
      'PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"',
      'NAME="Debian GNU/Linux"',
      "ID=debian",
      'VERSION_ID="12"',
    ].join("\n"),
  );
  assert.equal(prettyName, "Debian GNU/Linux 12 (bookworm)");
  assert.equal(id, "debian");
  assert.deepEqual(parseOsRelease(""), { prettyName: undefined, id: undefined });
});

test("parseCpuinfo は型番と物理コア数を取る（x86）", () => {
  const text = [
    "processor\t: 0",
    "model name\t: Intel(R) Core(TM) i5-9500",
    "physical id\t: 0",
    "core id\t\t: 0",
    "processor\t: 1",
    "model name\t: Intel(R) Core(TM) i5-9500",
    "physical id\t: 0",
    "core id\t\t: 1",
    "processor\t: 2",
    "physical id\t: 0",
    "core id\t\t: 0",
    "processor\t: 3",
    "physical id\t: 0",
    "core id\t\t: 1",
  ].join("\n");
  const { cpuModel, cores } = parseCpuinfo(text);
  assert.equal(cpuModel, "Intel(R) Core(TM) i5-9500");
  assert.equal(cores, 2);
});

test("parseCpuinfo は ARM では Model に倒し、コア数は数えない", () => {
  const text = [
    "processor\t: 0",
    "model name\t: ARMv8 Processor rev 4 (v8l)",
    "Model\t\t: Raspberry Pi 4 Model B Rev 1.4",
  ].join("\n");
  // x86 形式の model name があればそちらを優先する
  assert.equal(parseCpuinfo(text).cpuModel, "ARMv8 Processor rev 4 (v8l)");
  const armOnly = parseCpuinfo("Model\t\t: Raspberry Pi 4 Model B Rev 1.4\n");
  assert.equal(armOnly.cpuModel, "Raspberry Pi 4 Model B Rev 1.4");
  assert.equal(armOnly.cores, undefined);
});

test("parseDeviceTreeModel は末尾 NUL を除いてボード名を取る", () => {
  assert.equal(parseDeviceTreeModel("FriendlyElec NanoPi R2S\0\n"), "FriendlyElec NanoPi R2S");
  assert.equal(parseDeviceTreeModel(""), undefined);
  assert.equal(parseDeviceTreeModel("\n\0\n"), undefined);
  assert.equal(parseDeviceTreeModel(undefined), undefined);
});

// NanoPi R2S の実測に寄せたサンプル: cpuinfo に名前フィールドが無く、
// ボード名は device-tree からのみ取れる。
const ARM_BOARD_SAMPLE = [
  "__STAT1__",
  "cpu  100 0 100 800 20 0 10 0 0 0",
  "__STAT2__",
  "cpu  150 0 150 900 20 0 10 0 0 0",
  "__MEM__",
  "MemTotal:        1000000 kB",
  "MemAvailable:     500000 kB",
  "__OS__",
  'PRETTY_NAME="Armbian 26.11.0-trunk.56 trixie"',
  "ID=debian",
  "__UNAME__",
  "6.18.53-current-rockchip64",
  "__CPUINFO__",
  "processor\t: 0",
  "BogoMIPS\t: 48.00",
  "CPU implementer\t: 0x41",
  "CPU part\t: 0xd03",
  "__NPROC__",
  "4",
  "__DTMODEL__",
  "FriendlyElec NanoPi R2S",
  "__DF__",
  "Filesystem     Type   1B-blocks        Used   Available Use% Mounted on",
  "/dev/sda1      ext4  10737418240 5368709120  5368709120  50% /",
].join("\n");

test("buildSshReport は device-tree のボード名を CPU model ではなく Board に入れる", () => {
  const { properties } = buildSshReport(ARM_BOARD_SAMPLE, {});
  // cpuinfo に名前が無い ARM では CPU model は立たない（読み替えしない）
  assert.equal(properties["CPU model"], undefined);
  assert.deepEqual(properties.Board, {
    type: "long-string",
    value: "FriendlyElec NanoPi R2S",
  });
  assert.deepEqual(properties.Kernel, {
    type: "long-string",
    value: "6.18.53-current-rockchip64",
  });
  assert.deepEqual(properties.Threads, { type: "int", value: 4 });
  assert.equal(properties.Cores, undefined);
});

test("buildSshReport は cpuinfo の model name と device-tree が両方あれば両キーが立つ", () => {
  const text = EXTENDED_SAMPLE.replace("__DF__", "__DTMODEL__\nSome Board\n__DF__");
  const { properties } = buildSshReport(text, {});
  assert.equal(properties["CPU model"].value, "ARMv8 Processor rev 4 (v8l)");
  assert.deepEqual(properties.Board, { type: "long-string", value: "Some Board" });
});

test("parseUsbDevices はメーカー名と製品名を連結し、空 product とルートハブを除き、重複を保持する", () => {
  const text = [
    "USB Receiver|Logitech|046d",
    "xHCI Host Controller|Linux Foundation|1d6b",
    "|Some Maker|1234",
    "USB Receiver|Logitech|046d",
    "Keyboard||0a81",
    "",
  ].join("\n");
  // メーカー名があれば「メーカー名 製品名」、無ければ製品名のみ（Keyboard）。
  // クラス情報が無ければ icon なしの項目になる
  assert.deepEqual(parseUsbDevices(text), [
    { value: "Logitech USB Receiver" },
    { value: "Logitech USB Receiver" },
    { value: "Keyboard" },
  ]);
  assert.deepEqual(parseUsbDevices(""), []);
  assert.deepEqual(parseUsbDevices(undefined), []);
});

test("parseUsbInterfaces はクラスラベルをデバイスごとにまとめ、重複を除いて出現順を保つ", () => {
  const text = [
    "2-1|03|02",
    "3-2|08|06",
    "4-1|08|06",
    "4-1|0a|00",
    "4-1|08|06",
    "5-1|04|00",
    "6-1|03|01",
    "6-2|03|00",
    "",
  ].join("\n");
  const interfaces = parseUsbInterfaces(text);
  assert.deepEqual(interfaces.get("2-1"), ["HID / Mouse"]);
  assert.deepEqual(interfaces.get("3-2"), ["Mass Storage"]);
  // 複数クラスは出現順に並び、同じラベルは1回だけ
  assert.deepEqual(interfaces.get("4-1"), ["Mass Storage", "CDC Data"]);
  // 対応表に無いクラスコード（04）は読み捨てる
  assert.equal(interfaces.get("5-1"), undefined);
  // HID はプロトコルで Keyboard / Mouse に細分し、それ以外は HID のみ
  assert.deepEqual(interfaces.get("6-1"), ["HID / Keyboard"]);
  assert.deepEqual(interfaces.get("6-2"), ["HID"]);
  assert.deepEqual(parseUsbInterfaces(""), new Map());
  assert.deepEqual(parseUsbInterfaces(undefined), new Map());
});

test("parseUsbDevices はクラスを文字列ではなく icon で持ち、複合デバイスはクラスごとに項目を分ける", () => {
  const devices = [
    "QEMU USB Tablet|QEMU|0627|2-1",
    "RTL9210 NVME||1234|3-2",
    "Composite Device|Some Maker|5678|4-1",
    "Unknown Class Device|Some Maker|9abc|5-1",
    "No Class Device|Some Maker|def0|9-9",
  ].join("\n");
  const interfaces = parseUsbInterfaces(
    ["2-1|03|02", "3-2|08|06", "4-1|08|06", "4-1|0a|00", "5-1|04|00"].join("\n"),
  );
  assert.deepEqual(parseUsbDevices(devices, interfaces), [
    // HID / Mouse はマウスのアイコン
    { value: "QEMU QEMU USB Tablet", icon: "iconify:mdi:mouse" },
    // Mass Storage はハードディスクのアイコン
    { value: "RTL9210 NVME", icon: "iconify:mdi:harddisk" },
    // 複合デバイスはクラスごとに項目が分かれ、ラベルの出現順に並ぶ
    { value: "Some Maker Composite Device", icon: "iconify:mdi:harddisk" },
    { value: "Some Maker Composite Device", icon: "iconify:mdi:serial-port" },
    // 対応表に無いクラスしか無いデバイスと、クラス情報が無いデバイスは icon なしの1項目
    { value: "Some Maker Unknown Class Device" },
    { value: "Some Maker No Class Device" },
  ]);
});

test("parseUsbDevices は全クラスのラベルに対応する icon を付ける", () => {
  // クラスコード → 期待するアイコン。HID はプロトコルで細分する
  const cases = [
    ["01|00", "iconify:mdi:headphones"], // Audio
    ["02|00", "iconify:mdi:serial-port"], // CDC Control
    ["03|01", "iconify:mdi:keyboard"], // HID / Keyboard
    ["03|02", "iconify:mdi:mouse"], // HID / Mouse
    ["03|00", "iconify:mdi:gamepad"], // HID（細分なし）
    ["05|00", "iconify:mdi:vibrate"], // Physical
    ["06|00", "iconify:mdi:scanner"], // Image
    ["07|00", "iconify:mdi:printer"], // Printer
    ["08|00", "iconify:mdi:harddisk"], // Mass Storage
    ["09|00", "iconify:mdi:hub"], // Hub
    ["0a|00", "iconify:mdi:serial-port"], // CDC Data
    ["0b|00", "iconify:mdi:smart-card"], // Smart Card
    ["0d|00", "iconify:mdi:shield"], // Content Security
    ["0e|00", "iconify:mdi:webcam"], // Video
    ["0f|00", "iconify:mdi:stethoscope"], // Personal Healthcare
    ["10|00", "iconify:mdi:monitor"], // Audio/Video
    ["dc|00", "iconify:mdi:wrench"], // Diagnostic
    ["e0|00", "iconify:mdi:bluetooth"], // Wireless
    ["ef|00", "iconify:mdi:chip"], // Miscellaneous
    ["fe|00", "iconify:mdi:chip"], // Application Specific
    ["ff|00", "iconify:mdi:chip"], // Vendor Specific
  ];
  for (const [classProtocol, icon] of cases) {
    const interfaces = parseUsbInterfaces(`1-1|${classProtocol}`);
    assert.deepEqual(
      parseUsbDevices("Dev|Maker|1234|1-1", interfaces),
      [{ value: "Maker Dev", icon }],
      classProtocol,
    );
  }
});

test("usbVersionForSpeed は speed（Mbps）を USB バージョン表記へ読み替える", () => {
  assert.equal(usbVersionForSpeed("1.5"), "1.0");
  assert.equal(usbVersionForSpeed("12"), "1.1");
  assert.equal(usbVersionForSpeed("480"), "2.0");
  assert.equal(usbVersionForSpeed("5000"), "3.0");
  assert.equal(usbVersionForSpeed("10000"), "3.1");
  assert.equal(usbVersionForSpeed("20000"), "3.2");
  assert.equal(usbVersionForSpeed("40000"), "4.0");
  // 対応表に無い速度・読めない値は併記しない
  assert.equal(usbVersionForSpeed("9999"), undefined);
  assert.equal(usbVersionForSpeed("0"), undefined);
  assert.equal(usbVersionForSpeed(""), undefined);
  assert.equal(usbVersionForSpeed("unknown"), undefined);
  assert.equal(usbVersionForSpeed(undefined), undefined);
});

test("parseUsbDevices はバージョンを角括弧で名前の前に付け、クラスは icon で持つ", () => {
  const devices = [
    "RTL9210 NVME||1234|3-2|5000",
    "QEMU USB Tablet|QEMU|0627|2-1|480",
    "Version Only Device|Some Maker|5678|4-1|480",
    "Class Only Device|Some Maker|9abc|5-1|9999",
    "Plain Device|Some Maker|def0|6-1|",
  ].join("\n");
  const interfaces = parseUsbInterfaces(
    ["3-2|08|06", "2-1|03|02", "5-1|08|06"].join("\n"),
  );
  assert.deepEqual(parseUsbDevices(devices, interfaces), [
    // バージョン（角括弧、名前の前、後ろにスペース1つ）は value に残り、クラスは icon になる
    { value: "[3.0] RTL9210 NVME", icon: "iconify:mdi:harddisk" },
    { value: "[2.0] QEMU QEMU USB Tablet", icon: "iconify:mdi:mouse" },
    // バージョンだけ分かる場合は角括弧のみで icon なし
    { value: "[2.0] Some Maker Version Only Device" },
    // 未知の速度でクラスだけある場合は icon のみ
    { value: "Some Maker Class Only Device", icon: "iconify:mdi:harddisk" },
    // どちらも分からない場合は名前のみ
    { value: "Some Maker Plain Device" },
  ]);
});

// USB セクション付きのサンプル（Board の後ろに USB が並ぶことも見る）
const USB_SAMPLE = [
  "__STAT1__",
  "cpu  100 0 100 800 20 0 10 0 0 0",
  "__STAT2__",
  "cpu  150 0 150 900 20 0 10 0 0 0",
  "__MEM__",
  "MemTotal:        1000000 kB",
  "MemAvailable:     500000 kB",
  "__DTMODEL__",
  "FriendlyElec NanoPi R2S",
  "__USB__",
  "USB Receiver|Logitech|046d",
  "xHCI Host Controller|Linux Foundation|1d6b",
  "USB Receiver|Logitech|046d",
  "__DF__",
  "Filesystem     Type   1B-blocks        Used   Available Use% Mounted on",
  "/dev/sda1      ext4  10737418240 5368709120  5368709120  50% /",
].join("\n");

test("buildSshReport は USB を array で Board の後ろに付ける", () => {
  const { properties } = buildSshReport(USB_SAMPLE, {});
  assert.deepEqual(properties.USB, {
    type: "array",
    value: [
      { type: "long-string", value: "Logitech USB Receiver" },
      { type: "long-string", value: "Logitech USB Receiver" },
    ],
  });
  const keys = Object.keys(properties);
  assert.ok(keys.indexOf("Board") < keys.indexOf("USB"));
  // Disks は range-map-int 形式になっている
  assert.equal(properties.Disks.type, "range-map-int");
});

// USB クラス付きのサンプル（__USBIF__ セクションでクラスを併記する）
const USB_CLASS_SAMPLE = [
  "__STAT1__",
  "cpu  100 0 100 800 20 0 10 0 0 0",
  "__STAT2__",
  "cpu  150 0 150 900 20 0 10 0 0 0",
  "__MEM__",
  "MemTotal:        1000000 kB",
  "MemAvailable:     500000 kB",
  "__USB__",
  "QEMU USB Tablet|QEMU|0627|2-1",
  "RTL9210 NVME||1234|3-2",
  "__USBIF__",
  "2-1|03|02",
  "3-2|08|06",
  "__DF__",
  "Filesystem     Type   1B-blocks        Used   Available Use% Mounted on",
  "/dev/sda1      ext4  10737418240 5368709120  5368709120  50% /",
].join("\n");

test("buildSshReport は USB のクラスを icon で付ける", () => {
  const { properties } = buildSshReport(USB_CLASS_SAMPLE, {});
  assert.deepEqual(properties.USB, {
    type: "array",
    value: [
      { type: "long-string", value: "QEMU QEMU USB Tablet", icon: "iconify:mdi:mouse" },
      { type: "long-string", value: "RTL9210 NVME", icon: "iconify:mdi:harddisk" },
    ],
  });
});

// 複合デバイス（Audio + HID）付きのサンプル
const USB_COMPOSITE_SAMPLE = [
  "__STAT1__",
  "cpu  100 0 100 800 20 0 10 0 0 0",
  "__STAT2__",
  "cpu  150 0 150 900 20 0 10 0 0 0",
  "__MEM__",
  "MemTotal:        1000000 kB",
  "MemAvailable:     500000 kB",
  "__USB__",
  "USB Audio and HID|CSCTEK|1234|2-1|12",
  "__USBIF__",
  "2-1|01|00",
  "2-1|03|00",
  "__DF__",
  "Filesystem     Type   1B-blocks        Used   Available Use% Mounted on",
  "/dev/sda1      ext4  10737418240 5368709120  5368709120  50% /",
].join("\n");

test("buildSshReport は複合 USB デバイスをクラスごとに項目へ分ける", () => {
  const { properties } = buildSshReport(USB_COMPOSITE_SAMPLE, {});
  assert.deepEqual(properties.USB, {
    type: "array",
    value: [
      { type: "long-string", value: "[1.1] CSCTEK USB Audio and HID", icon: "iconify:mdi:headphones" },
      { type: "long-string", value: "[1.1] CSCTEK USB Audio and HID", icon: "iconify:mdi:gamepad" },
    ],
  });
});

// USB バージョン付きのサンプル（__USB__ の speed から角括弧で併記する）
const USB_VERSION_SAMPLE = [
  "__STAT1__",
  "cpu  100 0 100 800 20 0 10 0 0 0",
  "__STAT2__",
  "cpu  150 0 150 900 20 0 10 0 0 0",
  "__MEM__",
  "MemTotal:        1000000 kB",
  "MemAvailable:     500000 kB",
  "__USB__",
  "QEMU USB Tablet|QEMU|0627|2-1|480",
  "RTL9210 NVME||1234|3-2|5000",
  "USB Receiver|Logitech|046d|4-1|12",
  "__USBIF__",
  "2-1|03|02",
  "3-2|08|06",
  "__DF__",
  "Filesystem     Type   1B-blocks        Used   Available Use% Mounted on",
  "/dev/sda1      ext4  10737418240 5368709120  5368709120  50% /",
].join("\n");

test("buildSshReport は USB に接続バージョンを角括弧で名前の前に付け、クラスは icon で付ける", () => {
  const { properties } = buildSshReport(USB_VERSION_SAMPLE, {});
  assert.deepEqual(properties.USB, {
    type: "array",
    value: [
      { type: "long-string", value: "[2.0] QEMU QEMU USB Tablet", icon: "iconify:mdi:mouse" },
      { type: "long-string", value: "[3.0] RTL9210 NVME", icon: "iconify:mdi:harddisk" },
      // クラスが無いデバイスはバージョンの角括弧を名前の前に付けるだけ
      { type: "long-string", value: "[1.1] Logitech USB Receiver" },
    ],
  });
});

test("buildSshReport は USB が1件もなければキーを省く", () => {
  const { properties } = buildSshReport(SAMPLE);
  assert.equal(properties.USB, undefined);
});

test("parseStorageDevices は SATA / NVMe の型番を取り、空白を丸める", () => {
  const text = [
    "sda|WDC WD10EZEX-08WN4A0",
    "nvme0n1|Samsung SSD 970 EVO Plus 500GB",
    "sdb|  INTEL   SSDSC2KW256G8  ",
    "",
  ].join("\n");
  // 種別情報（type / rotational）が無い行は、名前で判定できる NVMe
  // 以外は汎用アイコンに倒れる
  assert.deepEqual(parseStorageDevices(text), [
    { device: "sda", model: "WDC WD10EZEX-08WN4A0", icon: "iconify:mdi:database" },
    { device: "nvme0n1", model: "Samsung SSD 970 EVO Plus 500GB", icon: "iconify:bi:nvme-fill" },
    { device: "sdb", model: "INTEL SSDSC2KW256G8", icon: "iconify:mdi:database" },
  ]);
});

test("parseStorageDevices は MMC の name 由来の値もそのまま使う", () => {
  // device/model が無い MMC/SD はリモート側で device/name に倒してある
  assert.deepEqual(parseStorageDevices("mmcblk0|USD00\n"), [
    { device: "mmcblk0", model: "USD00", icon: "iconify:mdi:sd-card" },
  ]);
});

test("formatStorageCapacity は GB 整数と TB 小数（末尾ゼロ落とし）で整形する", () => {
  assert.equal(formatStorageCapacity(512e9), "512GB");
  assert.equal(formatStorageCapacity(256e9), "256GB");
  assert.equal(formatStorageCapacity(999e9), "999GB"); // 1000GB 未満は GB
  assert.equal(formatStorageCapacity(1000e9), "1TB"); // 境界: 1000GB から TB
  assert.equal(formatStorageCapacity(1.5e12), "1.5TB");
  assert.equal(formatStorageCapacity(2e12), "2TB");
  assert.equal(formatStorageCapacity(1.25e12), "1.25TB");
  assert.equal(formatStorageCapacity(0), undefined);
  assert.equal(formatStorageCapacity(-1), undefined);
  assert.equal(formatStorageCapacity(NaN), undefined);
  assert.equal(formatStorageCapacity(undefined), undefined);
});

test("parseStorageDevices はセクタ数から容量を型番の後ろに併記する", () => {
  // セクタ数 × 512 バイト。1000000000 セクタ = 512GB、
  // 1953125000 セクタ = 1TB、2929687500 セクタ = 1.5TB
  const text = [
    "nvme0n1|YMTC YMSS1ED02B21MC|1000000000",
    "sda|RTL9210 NVME|1953125000",
    "sdb|SOME SSD|2929687500",
  ].join("\n");
  assert.deepEqual(parseStorageDevices(text), [
    { device: "nvme0n1", model: "YMTC YMSS1ED02B21MC 512GB", icon: "iconify:bi:nvme-fill" },
    { device: "sda", model: "RTL9210 NVME 1TB", icon: "iconify:mdi:database" },
    { device: "sdb", model: "SOME SSD 1.5TB", icon: "iconify:mdi:database" },
  ]);
});

test("parseStorageDevices はセクタ数が読めなければ型番のみにする", () => {
  const text = [
    "sda|WDC WD10EZEX-08WN4A0", // セクタ数のフィールド自体が無い
    "sdb|INTEL SSDSC2KW256G8|", // 空
    "sdc|CRUCIAL CT500MX500SSD1|not-a-number", // 数値でない
    "sdd|SAMSUNG MZVLB512|0", // 0 は容量として意味を持たない
  ].join("\n");
  assert.deepEqual(parseStorageDevices(text), [
    { device: "sda", model: "WDC WD10EZEX-08WN4A0", icon: "iconify:mdi:database" },
    { device: "sdb", model: "INTEL SSDSC2KW256G8", icon: "iconify:mdi:database" },
    { device: "sdc", model: "CRUCIAL CT500MX500SSD1", icon: "iconify:mdi:database" },
    { device: "sdd", model: "SAMSUNG MZVLB512", icon: "iconify:mdi:database" },
  ]);
});

test("parseStorageDevices は name フォールバックのデバイスにも容量を併記する", () => {
  // 62500000 セクタ = 32GB
  assert.deepEqual(parseStorageDevices("mmcblk0|USD00|62500000\n"), [
    { device: "mmcblk0", model: "USD00 32GB", icon: "iconify:mdi:sd-card" },
  ]);
});

test("parseStorageDevices は名前が無いデバイスと疑似デバイスを除く", () => {
  const text = [
    "vda|", // 型番なし（virtio 等）
    "vdb|0x1af4", // 16進IDは名前ではない
    "sdc|12345", // 数値だけも名前ではない
    "loop0|SOME LOOP", // 疑似デバイス
    "ram0|SOME RAM",
    "sda|ST2000DM008-2FR102",
  ].join("\n");
  assert.deepEqual(parseStorageDevices(text), [
    { device: "sda", model: "ST2000DM008-2FR102", icon: "iconify:mdi:database" },
  ]);
  assert.deepEqual(parseStorageDevices(""), []);
  assert.deepEqual(parseStorageDevices(undefined), []);
});

test("storageIconFor は種類判定の優先順どおりにアイコンを決める", () => {
  // 1. 光学: sr* は名前で、type = 5 は名前が sr でなくても光学。
  //    rotational の値より先に判定する（rotational = 0 でも SSD にしない）
  assert.equal(storageIconFor("sr0", "5", "0"), "iconify:mdi:disc");
  assert.equal(storageIconFor("sr1", "", "1"), "iconify:mdi:disc");
  assert.equal(storageIconFor("sda", "5", "1"), "iconify:mdi:disc");
  // 2. NVMe は名前で判定し、rotational より先
  assert.equal(storageIconFor("nvme0n1", "0", "0"), "iconify:bi:nvme-fill");
  // 3. SD / MMC も名前で判定し、rotational = 0 でも SSD にしない
  assert.equal(storageIconFor("mmcblk0", "", "0"), "iconify:mdi:sd-card");
  // MTD / UBI フラッシュも rotational = 0 でも SSD にしない
  assert.equal(storageIconFor("mtdblock0", "", "0"), "iconify:mdi:chip");
  assert.equal(storageIconFor("ubiblock0_0", "", "0"), "iconify:mdi:chip");
  // 4. HDD は rotational = 1
  assert.equal(storageIconFor("sda", "0", "1"), "iconify:mdi:harddisk");
  // 5. SSD は sd* で rotational = 0
  assert.equal(storageIconFor("sdb", "0", "0"), "iconify:clarity:ssd-solid");
  // rotational = 0 だけでは SSD とは限らない（virtio 等は汎用）
  assert.equal(storageIconFor("vda", "", "0"), "iconify:mdi:database");
  // 6. 判定できない場合は汎用
  assert.equal(storageIconFor("vda", "", ""), "iconify:mdi:database");
  assert.equal(storageIconFor("sda", undefined, undefined), "iconify:mdi:database");
  assert.equal(storageIconFor("sda", "0", "unknown"), "iconify:mdi:database");
});

test("parseStorageDevices はデバイス種別と rotational から種類アイコンを付ける", () => {
  // 新形式: デバイス名|型番|セクタ数|デバイス種別|rotational
  const text = [
    "sr0|HL-DT-ST DVDRAM GH24NSD1|0|5|0", // 光学（rotational = 0 でも光学が先）
    "sda|ST2000DM008-2FR102|3907029168|0|1", // HDD
    "sdb|INTEL SSDSC2KW256G8|500118192|0|0", // SSD
    "nvme0n1|Samsung SSD 970 EVO Plus 500GB|976773168||0", // NVMe（名前が先）
    "mmcblk0|USD00|62500000||0", // SD（名前が先）
    "vda|SOME DISK|209715200||", // 判定材料なし → 汎用
  ].join("\n");
  assert.deepEqual(parseStorageDevices(text), [
    { device: "sr0", model: "HL-DT-ST DVDRAM GH24NSD1", icon: "iconify:mdi:disc" },
    { device: "sda", model: "ST2000DM008-2FR102 2TB", icon: "iconify:mdi:harddisk" },
    { device: "sdb", model: "INTEL SSDSC2KW256G8 256GB", icon: "iconify:clarity:ssd-solid" },
    { device: "nvme0n1", model: "Samsung SSD 970 EVO Plus 500GB 500GB", icon: "iconify:bi:nvme-fill" },
    { device: "mmcblk0", model: "USD00 32GB", icon: "iconify:mdi:sd-card" },
    { device: "vda", model: "SOME DISK 107GB", icon: "iconify:mdi:database" },
  ]);
});

test("parseStorageDevices は mtdblock を数値順に並べフラッシュアイコンにする", () => {
  // /sys/block の glob 順（文字列順）で届く OpenWrt の MTD 一覧
  const text = [
    "mtdblock0|u-boot|3584||0",
    "mtdblock1|firmware-info|128||0",
    "mtdblock10|part1|36864||0",
    "mtdblock11|part2|36864||0",
    "mtdblock12|config|61440||0",
    "mtdblock2|dtb|128||0",
    "mtdblock3|u-boot-env|128||0",
  ].join("\n");
  assert.deepEqual(
    parseStorageDevices(text).map((entry) => entry.device),
    [
      "mtdblock0",
      "mtdblock1",
      "mtdblock2",
      "mtdblock3",
      "mtdblock10",
      "mtdblock11",
      "mtdblock12",
    ],
  );
  assert.ok(
    parseStorageDevices(text).every(
      (entry) => entry.icon === "iconify:mdi:chip",
    ),
  );
});

// Storage セクション付きのサンプル（USB の後ろに Storage が並ぶことも見る）
const STORAGE_SAMPLE = [
  "__STAT1__",
  "cpu  100 0 100 800 20 0 10 0 0 0",
  "__STAT2__",
  "cpu  150 0 150 900 20 0 10 0 0 0",
  "__MEM__",
  "MemTotal:        1000000 kB",
  "MemAvailable:     500000 kB",
  "__USB__",
  "USB Receiver|Logitech|046d",
  "__STORAGE__",
  "sda|WDC WD10EZEX-08WN4A0",
  "nvme0n1|Samsung SSD 970 EVO Plus 500GB",
  "vda|",
  "__DF__",
  "Filesystem     Type   1B-blocks        Used   Available Use% Mounted on",
  "/dev/sda1      ext4  10737418240 5368709120  5368709120  50% /",
].join("\n");

test("buildSshReport は Storage を map で USB の後ろに付ける", () => {
  const { properties } = buildSshReport(STORAGE_SAMPLE, {});
  assert.deepEqual(properties.Storage, {
    type: "map",
    items: {
      sda: { type: "long-string", value: "WDC WD10EZEX-08WN4A0", icon: "iconify:mdi:database" },
      nvme0n1: { type: "long-string", value: "Samsung SSD 970 EVO Plus 500GB", icon: "iconify:bi:nvme-fill" },
    },
  });
  const keys = Object.keys(properties);
  assert.ok(keys.indexOf("USB") < keys.indexOf("Storage"));
});

test("buildSshReport は型番が1つも取れなければ Storage を省く", () => {
  const { properties } = buildSshReport(SAMPLE);
  assert.equal(properties.Storage, undefined);
});

// セクタ数付きの Storage サンプル（1000000000 セクタ = 512GB、
// 1953125000 セクタ = 1TB）
const STORAGE_SIZE_SAMPLE = [
  "__STAT1__",
  "cpu  100 0 100 800 20 0 10 0 0 0",
  "__STAT2__",
  "cpu  150 0 150 900 20 0 10 0 0 0",
  "__MEM__",
  "MemTotal:        1000000 kB",
  "MemAvailable:     500000 kB",
  "__STORAGE__",
  "nvme0n1|YMTC YMSS1ED02B21MC|1000000000",
  "sda|RTL9210 NVME|1953125000",
  "sdb|WDC WD10EZEX-08WN4A0|",
  "__DF__",
  "Filesystem     Type   1B-blocks        Used   Available Use% Mounted on",
  "/dev/sda1      ext4  10737418240 5368709120  5368709120  50% /",
].join("\n");

test("buildSshReport は Storage の型番に容量を併記する", () => {
  const { properties } = buildSshReport(STORAGE_SIZE_SAMPLE, {});
  assert.deepEqual(properties.Storage, {
    type: "map",
    items: {
      nvme0n1: { type: "long-string", value: "YMTC YMSS1ED02B21MC 512GB", icon: "iconify:bi:nvme-fill" },
      sda: { type: "long-string", value: "RTL9210 NVME 1TB", icon: "iconify:mdi:database" },
      sdb: { type: "long-string", value: "WDC WD10EZEX-08WN4A0", icon: "iconify:mdi:database" },
    },
  });
});

// 種別・rotational 付きの Storage サンプル（新形式の行）
const STORAGE_KIND_SAMPLE = [
  "__STAT1__",
  "cpu  100 0 100 800 20 0 10 0 0 0",
  "__STAT2__",
  "cpu  150 0 150 900 20 0 10 0 0 0",
  "__MEM__",
  "MemTotal:        1000000 kB",
  "MemAvailable:     500000 kB",
  "__STORAGE__",
  "sr0|HL-DT-ST DVDRAM GH24NSD1|0|5|0",
  "sda|ST2000DM008-2FR102|3907029168|0|1",
  "sdb|INTEL SSDSC2KW256G8|500118192|0|0",
  "__DF__",
  "Filesystem     Type   1B-blocks        Used   Available Use% Mounted on",
  "/dev/sda1      ext4  10737418240 5368709120  5368709120  50% /",
].join("\n");

test("buildSshReport は Storage に種類アイコンを付ける", () => {
  const { properties } = buildSshReport(STORAGE_KIND_SAMPLE, {});
  assert.deepEqual(properties.Storage, {
    type: "map",
    items: {
      sr0: { type: "long-string", value: "HL-DT-ST DVDRAM GH24NSD1", icon: "iconify:mdi:disc" },
      sda: { type: "long-string", value: "ST2000DM008-2FR102 2TB", icon: "iconify:mdi:harddisk" },
      sdb: { type: "long-string", value: "INTEL SSDSC2KW256G8 256GB", icon: "iconify:clarity:ssd-solid" },
    },
  });
});

test("parseNproc は整数を取る", () => {
  assert.equal(parseNproc("4\n"), 4);
  assert.equal(parseNproc(""), undefined);
  assert.equal(parseNproc("0"), undefined);
});

const EXTENDED_SAMPLE = [
  "__STAT1__",
  "cpu  100 0 100 800 20 0 10 0 0 0",
  "__STAT2__",
  "cpu  150 0 150 900 20 0 10 0 0 0",
  "__MEM__",
  "MemTotal:        1000000 kB",
  "MemAvailable:     500000 kB",
  "__OS__",
  'PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"',
  "ID=debian",
  "__UNAME__",
  "6.1.0-21-arm64",
  "__CPUINFO__",
  "processor\t: 0",
  "model name\t: ARMv8 Processor rev 4 (v8l)",
  "processor\t: 1",
  "model name\t: ARMv8 Processor rev 4 (v8l)",
  "__NPROC__",
  "4",
  "__DF__",
  "Filesystem     Type   1B-blocks        Used   Available Use% Mounted on",
  "/dev/sda1      ext4  10737418240 5368709120  5368709120  50% /",
].join("\n");

test("parseDmiProductName は機種名を取り、前後の空白を除く", () => {
  assert.equal(parseDmiProductName("Standard PC (i440FX + PIIX, 1996)\n"), "Standard PC (i440FX + PIIX, 1996)");
  assert.equal(parseDmiProductName("  ThinkPad X1 Carbon  \n"), "ThinkPad X1 Carbon");
  assert.equal(parseDmiProductName(""), undefined);
  assert.equal(parseDmiProductName("\n"), undefined);
  assert.equal(parseDmiProductName(undefined), undefined);
});

test("parseDmiProductName はプレースホルダ定型値を名前でないものとして省く", () => {
  for (const placeholder of [
    "To be filled by O.E.M.",
    "To Be Filled By O.E.M.",
    "To be determined by O.E.M.",
    "None",
    "Not Specified",
    "Not Applicable",
    "N/A",
    "Default string",
    "System Product Name",
    "O.E.M.",
    "Unknown",
  ]) {
    assert.equal(parseDmiProductName(`${placeholder}\n`), undefined, placeholder);
  }
  // 部分一致では落とさない（定型値を含む実名はそのまま残す）
  assert.equal(parseDmiProductName("NoneSuch Workstation\n"), "NoneSuch Workstation");
});

test("parseHostname は FQDN をそのまま使い、取れなければ短い名前に倒す", () => {
  // FQDN 優先（分離せず1つの値で出す）
  assert.equal(parseHostname("localhost.localdomain\n", "localhost\n"), "localhost.localdomain");
  assert.equal(parseHostname("host.sub.example.jp\n", "host\n"), "host.sub.example.jp");
  // FQDN が取れなければ短いホスト名
  assert.equal(parseHostname("", "myhost\n"), "myhost");
  assert.equal(parseHostname(undefined, "myhost\n"), "myhost");
  // どちらも無ければ undefined
  assert.equal(parseHostname("", ""), undefined);
  assert.equal(parseHostname(undefined, undefined), undefined);
});

// DMI / ホスト名セクション付きのサンプル（キー順も見る）
const MACHINE_SAMPLE = EXTENDED_SAMPLE.replace(
  "__CPUINFO__",
  [
    "__MACHINE__",
    "Standard PC (i440FX + PIIX, 1996)",
    "__HOSTNAME__",
    "localhost",
    "__FQDN__",
    "localhost.localdomain",
    "__CPUINFO__",
  ].join("\n"),
);

test("buildSshReport は Machine / Hostname を Kernel と CPU model の間に入れる", () => {
  const { properties } = buildSshReport(MACHINE_SAMPLE, {});
  assert.deepEqual(properties.Machine, {
    type: "long-string",
    value: "Standard PC (i440FX + PIIX, 1996)",
  });
  // Hostname は FQDN を分離せず1つの値で出す。Domain キーは作らない
  assert.deepEqual(properties.Hostname, { type: "short-string", value: "localhost.localdomain" });
  assert.equal(properties.Domain, undefined);
  const keys = Object.keys(properties);
  assert.ok(keys.indexOf("Kernel") < keys.indexOf("Machine"));
  assert.ok(keys.indexOf("Machine") < keys.indexOf("Hostname"));
  assert.ok(keys.indexOf("Hostname") < keys.indexOf("CPU model"));
});

test("buildSshReport はプレースホルダの機種名を省く", () => {
  const text = MACHINE_SAMPLE.replace("Standard PC (i440FX + PIIX, 1996)", "To be filled by O.E.M.");
  const { properties } = buildSshReport(text, {});
  assert.equal(properties.Machine, undefined);
  assert.deepEqual(properties.Hostname, { type: "short-string", value: "localhost.localdomain" });
});

test("buildSshReport は OS / Kernel / CPU model / Threads も構造化する", () => {
  const { properties } = buildSshReport(EXTENDED_SAMPLE, {
    debian: "iconify:simple-icons:debian",
  });
  assert.deepEqual(properties.OS, {
    type: "long-string",
    value: "Debian GNU/Linux 12 (bookworm)",
    icon: "iconify:simple-icons:debian",
  });
  assert.deepEqual(properties.Kernel, { type: "long-string", value: "6.1.0-21-arm64" });
  assert.deepEqual(properties["CPU model"], {
    type: "long-string",
    value: "ARMv8 Processor rev 4 (v8l)",
  });
  assert.deepEqual(properties.Threads, { type: "int", value: 4 });
  // core id が無い環境では Cores を省く
  assert.equal(properties.Cores, undefined);
  // device-tree が無い環境（x86 等）では Board を省く
  assert.equal(properties.Board, undefined);
});

test("parseHwmon はラベルをそのまま使い、ミリ℃を℃の整数へ換算する", () => {
  const { temps, fans } = parseHwmon(
    [
      "temp|coretemp|1|Core 0|45000",
      "temp|coretemp|2|Core 1|47500",
      "temp|nvme|1|Composite|39850",
      "fan|nct6775|1|CPU Fan|1200",
    ].join("\n"),
  );
  // 47500 ミリ℃ = 47.5℃ → 48 に丸める。39850 → 40。
  assert.deepEqual(temps, [
    { label: "Core 0", celsius: 45 },
    { label: "Core 1", celsius: 48 },
    { label: "Composite", celsius: 40 },
  ]);
  assert.deepEqual(fans, [{ label: "CPU Fan", rpm: 1200 }]);
});

test("parseHwmon はラベルが空ならチップ名と種別・番号から作る", () => {
  const { temps, fans } = parseHwmon(
    ["temp|k10temp|1||52000", "fan|nct6775|2||0"].join("\n"),
  );
  assert.deepEqual(temps, [{ label: "k10temp temp1", celsius: 52 }]);
  // 0 RPM（停止中）も有効な値として含める
  assert.deepEqual(fans, [{ label: "nct6775 fan2", rpm: 0 }]);
});

test("parseHwmon は同一ラベルが重なったらチップ名を前置して区別する", () => {
  const { temps } = parseHwmon(
    ["temp|other|1|Core 0|45000", "temp|coretemp|1|Core 0|46000"].join("\n"),
  );
  assert.deepEqual(temps, [
    { label: "Core 0", celsius: 45 },
    { label: "coretemp Core 0", celsius: 46 },
  ]);
});

test("parseHwmon は数値でない値を読み捨て、16件で打ち切る", () => {
  const lines = [
    "temp|coretemp|1|Core 0|",
    "temp|coretemp|2|Core 1|abc",
    "fan|nct6775|1||",
    "unknown|x|1|label|100",
  ];
  for (let i = 0; i < 20; i += 1) lines.push(`temp|chip${i}|1||${40000 + i * 1000}`);
  const { temps, fans } = parseHwmon(lines.join("\n"));
  assert.equal(temps.length, 16);
  assert.equal(temps[0].label, "chip0 temp1");
  assert.equal(temps[15].celsius, 55);
  assert.deepEqual(fans, []);
  assert.deepEqual(parseHwmon(""), { temps: [], fans: [] });
  assert.deepEqual(parseHwmon(undefined), { temps: [], fans: [] });
});

const HWMON_SAMPLE = [
  "__STAT1__",
  "cpu  100 0 100 800 20 0 10 0 0 0",
  "__STAT2__",
  "cpu  150 0 150 900 20 0 10 0 0 0",
  "__MEM__",
  "MemTotal:        1000000 kB",
  "MemAvailable:     500000 kB",
  "__HWMON__",
  "temp|coretemp|1|Core 0|92000",
  "temp|coretemp|2|Core 1|88000",
  "fan|nct6775|1||1350",
  "__DF__",
  "Filesystem     Type   1B-blocks        Used   Available Use% Mounted on",
  "/dev/sda1      ext4  10737418240 5368709120  5368709120  50% /",
].join("\n");

test("buildSshReport は Temp を range-map-int、Fans を map で付け、tempMax を percents に入れる", () => {
  const { properties, percents } = buildSshReport(HWMON_SAMPLE, {});
  assert.deepEqual(properties.Temp, {
    type: "range-map-int",
    value: [
      { label: "Core 0", current: 92, max: 100, unit: "℃" },
      { label: "Core 1", current: 88, max: 100, unit: "℃" },
    ],
  });
  assert.deepEqual(properties.Fans, {
    type: "map",
    items: {
      "nct6775 fan1": { type: "int", value: 1350, icon: "iconify:mdi:fan" },
    },
  });
  assert.equal(percents.tempMax, 92);
});

test("buildSshReport は hwmon が無ければ Temp / Fans を省く", () => {
  const { properties, percents } = buildSshReport(SAMPLE);
  assert.equal(properties.Temp, undefined);
  assert.equal(properties.Fans, undefined);
  assert.equal(percents.tempMax, undefined);
});

test("parseNetworkInterfaces は物理 NIC の行を読み、速度不明・duplex unknown を省く", () => {
  const nics = parseNetworkInterfaces(
    [
      "eth0|up|1000|full",
      "eth1|down|-1|unknown",
      "wlan0|up||",
      "eth2|up|2500|half",
      "eth3||100|full",
      "eth0|down||", // 同名の重複は先着を残す
      "|up|1000|full", // 名前なしは読み捨てる
      "",
    ].join("\n"),
  );
  assert.deepEqual(nics, [
    { name: "eth0", operstate: "up", speedMbps: 1000, duplex: "full" },
    // speed -1（不明）と duplex unknown は省く
    { name: "eth1", operstate: "down" },
    // speed / duplex が読めない（空欄）場合も行は残る
    { name: "wlan0", operstate: "up" },
    { name: "eth2", operstate: "up", speedMbps: 2500, duplex: "half" },
    // operstate が読めなければ unknown として残す
    { name: "eth3", operstate: "unknown", speedMbps: 100, duplex: "full" },
  ]);
  assert.deepEqual(parseNetworkInterfaces(""), []);
  assert.deepEqual(parseNetworkInterfaces(undefined), []);
});

test("buildSshReport は __NIC__ セクションから NIC を出す。無効化・欠落時は省く", () => {
  const text = `${SAMPLE}\n__NIC__\neth0|up|1000|full\neth1|down|-1|unknown\n`;
  const { properties } = buildSshReport(text);
  assert.deepEqual(properties.NIC, {
    type: "map",
    items: {
      eth0: { type: "short-string", value: "1000 Mbps / full", icon: "iconify:mdi:ethernet" },
      eth1: { type: "short-string", value: "down", icon: "iconify:mdi:ethernet" },
    },
  });
  // 設定で無効化した場合は出さない
  const disabled = buildSshReport(text, {}, new Set(["CPU", "Memory"]));
  assert.equal(disabled.properties.NIC, undefined);
  // セクションが無ければキーごと省く
  assert.equal(buildSshReport(SAMPLE).properties.NIC, undefined);
});

test("parseListeningPorts: TCP は LISTEN のみ、lo 除外、v4/v6 重複は1つにまとめる", () => {
  const text = [
    "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode",
    // 0.0.0.0:22 LISTEN
    "   0: 00000000:0016 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 12345 1 0000000000000000 100 0 0 10 0",
    // 127.0.0.1:631 は lo 向けなので除外
    "   1: 0100007F:0277 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 12346 1 0000000000000000 100 0 0 10 0",
    // 127.0.0.2:53 も 127.0.0.0/8 なので除外
    "   2: 0200007F:0035 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 12347 1 0000000000000000 100 0 0 10 0",
    // 192.168.0.11:8006 実IPバインドは対象
    "   3: 0B00A8C0:1F46 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 12348 1 0000000000000000 100 0 0 10 0",
    // ESTABLISHED（st=01）は LISTEN でないので除外
    "   4: 0B00A8C0:9C40 0100A8C0:0050 01 00000000:00000000 00:00000000 00000000  1000        0 12349 1 0000000000000000 100 0 0 10 0",
    "  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode",
    // :::22 は IPv4 の 22 と重複するので1つにまとまる
    "   0: 00000000000000000000000000000000:0016 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 12350 1 0000000000000000 100 0 0 10 0",
    // ::1:631 は lo 向けなので除外
    "   1: 00000000000000000000000001000000:0277 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 12351 1 0000000000000000 100 0 0 10 0",
    // ::ffff:127.0.0.1:80 も lo 向けなので除外
    "   2: 0000000000000000FFFF00000100007F:0050 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 12352 1 0000000000000000 100 0 0 10 0",
    // :::443
    "   3: 00000000000000000000000000000000:01BB 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 12353 1 0000000000000000 100 0 0 10 0",
  ].join("\n");
  assert.deepEqual(parseListeningPorts(text, "tcp"), [22, 443, 8006]);
  assert.deepEqual(parseListeningPorts("", "tcp"), []);
  assert.deepEqual(parseListeningPorts(undefined, "tcp"), []);
});

test("parseListeningPorts: UDP は接続先未指定のバインド済みのみ、lo 除外、重複統合", () => {
  const text = [
    "   sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode ref pointer drops",
    // 0.0.0.0:53 バインド済み（接続先未指定）
    "   0: 00000000:0035 00000000:0000 07 00000000:00000000 00:00000000 00000000     0        0 23456 2 0000000000000000 0",
    // 127.0.0.1:53 は lo 向けなので除外
    "   1: 0100007F:0035 00000000:0000 07 00000000:00000000 00:00000000 00000000     0        0 23457 2 0000000000000000 0",
    // connect 済みクライアント（接続先 8.8.8.8:53）は除外
    "   2: 0B00A8C0:14E9 08080808:0035 01 00000000:00000000 00:00000000 00000000  1000        0 23458 2 0000000000000000 0",
    // 0.0.0.0:5353
    "   3: 00000000:14E9 00000000:0000 07 00000000:00000000 00:00000000 00000000     0        0 23459 2 0000000000000000 0",
    "   sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode ref pointer drops",
    // :::53 は IPv4 の 53 と重複するので1つにまとまる
    "   0: 00000000000000000000000000000000:0035 00000000000000000000000000000000:0000 07 00000000:00000000 00:00000000 00000000     0        0 23460 2 0000000000000000 0",
    // ::1:53 は lo 向けなので除外
    "   1: 00000000000000000000000001000000:0035 00000000000000000000000000000000:0000 07 00000000:00000000 00:00000000 00000000     0        0 23461 2 0000000000000000 0",
    // :::51820
    "   2: 00000000000000000000000000000000:CA6C 00000000000000000000000000000000:0000 07 00000000:00000000 00:00000000 00000000     0        0 23462 2 0000000000000000 0",
  ].join("\n");
  assert.deepEqual(parseListeningPorts(text, "udp"), [53, 5353, 51820]);
  assert.deepEqual(parseListeningPorts("", "udp"), []);
});

test("buildSshReport は __TCPPORTS__ / __UDPPORTS__ セクションからポートを出す。無効化・欠落時は省く", () => {
  const text = [
    SAMPLE,
    "__TCPPORTS__",
    "   0: 00000000:0016 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 12345 1 0000000000000000 100 0 0 10 0",
    "__UDPPORTS__",
    "   0: 00000000:0035 00000000:0000 07 00000000:00000000 00:00000000 00000000     0        0 23456 2 0000000000000000 0",
  ].join("\n");
  const { properties } = buildSshReport(text, {});
  assert.deepEqual(properties["TCP ports"], {
    type: "short-array",
    value: [{ type: "short-string", value: "22" }],
  });
  assert.deepEqual(properties["UDP ports"], {
    type: "short-array",
    value: [{ type: "short-string", value: "53" }],
  });
  // 設定で無効化した場合は出さない（片方だけ切ることもできる）
  const disabled = buildSshReport(text, {}, new Set(["CPU", "Memory", "UDP ports"]));
  assert.equal(disabled.properties["TCP ports"], undefined);
  assert.ok(disabled.properties["UDP ports"]);
  // セクションが無ければキーごと省く
  assert.equal(buildSshReport(SAMPLE).properties["TCP ports"], undefined);
  assert.equal(buildSshReport(SAMPLE).properties["UDP ports"], undefined);
});

test("buildRemoteCommand: ポートは /proc/net を読み、オフなら省かれる", () => {
  const tcp = buildRemoteCommand(new Set(["TCP ports"]));
  assert.ok(tcp.includes("__TCPPORTS__"));
  assert.ok(tcp.includes("cat /proc/net/tcp /proc/net/tcp6"));
  assert.ok(!tcp.includes("__UDPPORTS__"));
  const udp = buildRemoteCommand(new Set(["UDP ports"]));
  assert.ok(udp.includes("__UDPPORTS__"));
  assert.ok(udp.includes("cat /proc/net/udp /proc/net/udp6"));
  assert.ok(!udp.includes("__TCPPORTS__"));
  assert.ok(!buildRemoteCommand(new Set(["CPU"])).includes("__TCPPORTS__"));
});

test("buildRemoteCommand: NIC は device リンクのあるインターフェースだけを読み、オフなら省かれる", () => {
  const command = buildRemoteCommand(new Set(["NIC"]));
  assert.ok(command.includes("__NIC__"));
  // 物理判定は device リンクの有無（bridge・veth 等の仮想を除外）
  assert.ok(command.includes('[ -e "$d/device" ]'));
  // speed / duplex が読めなくてもエラーにしない
  assert.ok(command.includes('cat "$d/speed" 2>/dev/null'));
  assert.ok(command.includes('cat "$d/duplex" 2>/dev/null'));
  assert.ok(!buildRemoteCommand(new Set(["CPU"])).includes("__NIC__"));
});

test("buildRemoteCommand: 省略時は全面コマンドと一致し、無効な項目のセクションは省かれる", () => {
  assert.equal(buildRemoteCommand(), REMOTE_COMMAND);
  const all = new Set([
    "CPU", "Memory", "Disks", "Temp", "Fans", "NIC", "Top CPU", "Top Memory",
    "TCP ports", "UDP ports", "Package updates",
    "OS", "Kernel", "CPU model",
    "Cores", "Threads", "Board", "USB", "Storage", "Machine", "Hostname",
  ]);
  assert.equal(buildRemoteCommand(all), REMOTE_COMMAND);
  const noUsb = new Set(all);
  noUsb.delete("USB");
  assert.ok(!buildRemoteCommand(noUsb).includes("__USB__"));
  assert.ok(buildRemoteCommand(noUsb).includes("__STORAGE__"));
  // /proc/stat の全体行は Top CPU の正規化にも要るので、CPU だけ
  // 切っても残り、両方切ると落ちる
  const noCpu = new Set(all);
  noCpu.delete("CPU");
  assert.ok(buildRemoteCommand(noCpu).includes("__STAT1__"));
  noCpu.delete("Top CPU");
  assert.ok(!buildRemoteCommand(noCpu).includes("__STAT1__"));
  // CPU model が有効なら cpuinfo は残り、Threads だけ切ると nproc が落ちる
  const noThreads = new Set(all);
  noThreads.delete("Threads");
  const command = buildRemoteCommand(noThreads);
  assert.ok(command.includes("__CPUINFO__"));
  assert.ok(!command.includes("__NPROC__"));
});

test("buildRemoteCommand: 各セクションは失敗しても全体を落とさず、df は BusyBox 向けに倒す", () => {
  const command = buildRemoteCommand(new Set(["Disks", "OS"]));
  // セクション単位で || true に包み、1項目の失敗で他項目を巻き込まない
  assert.ok(command.includes("( echo __OS__;"));
  assert.ok(command.includes(") || true"));
  // BusyBox df は -B1 非対応なので -k へフォールバックする
  assert.ok(command.includes("df -PT -B1 2>/dev/null || df -PT -k 2>/dev/null"));
});

test("buildRemoteCommand: IOWait だけでも /proc/stat の全体行は残る", () => {
  // IOWait は全体行の iowait 内訳から出すので、CPU と Top CPU が
  // 無効でも全体行の2回読みは残る（専用の読み取りは増えない）
  const command = buildRemoteCommand(new Set(["IOWait"]));
  assert.ok(command.includes("__STAT1__"));
  assert.ok(command.includes("__STAT2__"));
});

test("buildSshReport: OS だけの出力でも例外にせず OS を返す（項目の無効化でセクションが欠けるため）", () => {
  const text = [
    "__OS__",
    'PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"',
    "ID=debian",
  ].join("\n");
  const { properties } = buildSshReport(text, {}, new Set(["OS"]));
  assert.equal(properties.OS.value, "Debian GNU/Linux 12 (bookworm)");
  assert.equal(properties.Memory, undefined);
});

test("buildSshReport: enabled で無効な項目は結果に含めない", () => {
  const { properties, percents } = buildSshReport(SAMPLE, {}, new Set(["Memory", "Disks"]));
  assert.equal(properties.CPU, undefined);
  assert.equal(percents.cpu, undefined);
  assert.ok(properties.Memory);
  assert.ok(properties.Disks);
});

// /proc/<pid>/stat の行を組み立てる（フィールド3以降を並べる）。
// rest の [6] が flags（9番）、[11] が utime（14番）、[12] が
// stime（15番）になる並び。
function procStatLine(pid, comm, { flags = 0, utime = 0, stime = 0 } = {}) {
  const rest = ["S", 1, pid, pid, 0, -1, flags, 0, 0, 0, 0, utime, stime, 0, 0, 20, 0, 1, 0];
  return `${pid} (${comm}) ${rest.join(" ")}`;
}

test("parseProcessStatLine は comm・jiffies・カーネルスレッドを取り出す", () => {
  const parsed = parseProcessStatLine(procStatLine(100, "node", { utime: 30, stime: 12 }));
  assert.deepEqual(parsed, { pid: 100, comm: "node", ticks: 42, kernel: false });
  // comm に空白や括弧が含まれても、最後の ")" で割るので崩れない
  const weird = parseProcessStatLine(procStatLine(7, "we)ird (proc", { utime: 1, stime: 2 }));
  assert.equal(weird.comm, "we)ird (proc");
  assert.equal(weird.ticks, 3);
  // PF_KTHREAD（0x200000）が立つものはカーネルスレッド
  const kernel = parseProcessStatLine(procStatLine(2, "kthreadd", { flags: 0x200000 }));
  assert.equal(kernel.kernel, true);
  assert.equal(parseProcessStatLine("garbage"), null);
  assert.equal(parseProcessStatLine(""), null);
});

test("topProcesses は名前で合算し、降順 Top3 を返し、カーネルスレッドと消えたプロセスを除く", () => {
  const first = parseProcessSection(
    [
      `S|${procStatLine(100, "node", { utime: 1000 })}`,
      `S|${procStatLine(101, "node", { utime: 500 })}`,
      `S|${procStatLine(102, "kworker/0:1", { flags: 0x200000, utime: 9000 })}`,
      `S|${procStatLine(103, "gone", { utime: 100 })}`,
    ].join("\n"),
  );
  const second = parseProcessSection(
    [
      `S|${procStatLine(100, "node", { utime: 1100 })}`,
      "R|100|102400",
      `S|${procStatLine(101, "node", { utime: 700 })}`,
      "R|101|51200",
      `S|${procStatLine(102, "kworker/0:1", { flags: 0x200000, utime: 19000 })}`,
      // 1回目に居ないプロセスは CPU の基準が無い（メモリには載る）
      `S|${procStatLine(104, "new", { utime: 5000 })}`,
      "R|104|204800",
    ].join("\n"),
  );
  const memTotalBytes = 1024 * 1024 * 1024; // 1 GiB
  const { topCpu, topMemory } = topProcesses(first, second, {
    totalDelta: 1000,
    memTotalBytes,
  });
  // node は Δ100 + Δ200 = 300 / 1000 = 30%。カーネルスレッドと
  // 消えたプロセスと新規プロセスは CPU に載らない
  assert.equal(topCpu.length, 1);
  assert.equal(topCpu[0].name, "node");
  assert.ok(Math.abs(topCpu[0].percent - 30) < 1e-9);
  // メモリは RSS 合計: new = 200 MiB（19.53%）、node = 150 MiB（14.65%）
  assert.deepEqual(
    topMemory.map((entry) => entry.name),
    ["new", "node"],
  );
  assert.ok(Math.abs(topMemory[0].percent - (200 / 1024) * 100) < 1e-9);
  assert.ok(Math.abs(topMemory[1].percent - (150 / 1024) * 100) < 1e-9);
});

test("topProcesses は材料が欠けるとその側を空にし、差分ゼロは載せない", () => {
  const second = parseProcessSection(
    [`S|${procStatLine(100, "node", { utime: 100 })}`, "R|100|1024"].join("\n"),
  );
  // 1回目が無い（または全体差分が無い）と CPU は出ないがメモリは出る
  const noFirst = topProcesses(new Map(), second, { totalDelta: 1000, memTotalBytes: 1024 * 1024 });
  assert.deepEqual(noFirst.topCpu, []);
  assert.equal(noFirst.topMemory.length, 1);
  const noTotal = topProcesses(second, second, { totalDelta: null, memTotalBytes: null });
  assert.deepEqual(noTotal.topCpu, []);
  assert.deepEqual(noTotal.topMemory, []);
  // 同じ読み取り同士（差分ゼロ）は Top に載らない
  const zero = topProcesses(second, second, { totalDelta: 1000, memTotalBytes: 1024 * 1024 });
  assert.deepEqual(zero.topCpu, []);
});

const PROC_SAMPLE = [
  "__STAT1__",
  "cpu  100 0 100 800 20 0 10 0 0 0",
  "__STAT2__",
  "cpu  200 0 200 1600 20 0 10 0 0 0",
  "__PROC1__",
  `S|${procStatLine(100, "node", { utime: 1000 })}`,
  `S|${procStatLine(101, "postgres", { utime: 500 })}`,
  "__PROC2__",
  `S|${procStatLine(100, "node", { utime: 1300 })}`,
  "R|100|204800",
  `S|${procStatLine(101, "postgres", { utime: 600 })}`,
  "R|101|102400",
  "__MEM__",
  "MemTotal:        1048576 kB",
  "MemAvailable:     524288 kB",
].join("\n");

test("buildSshReport はプロセス Top3 を range-map-double で付け、警報の材料にはしない", () => {
  const { properties, percents } = buildSshReport(PROC_SAMPLE, {});
  // 全体差分 1000 に対して node Δ300 = 30%、postgres Δ100 = 10%
  assert.deepEqual(properties["Top CPU"], {
    type: "range-map-double",
    value: [
      { label: "node", current: 30, max: 100, unit: "%" },
      { label: "postgres", current: 10, max: 100, unit: "%" },
    ],
  });
  // RSS は MemTotal 1 GiB に対して node 200 MiB = 19.5%、postgres 100 MiB = 9.8%
  assert.deepEqual(properties["Top Memory"], {
    type: "range-map-double",
    value: [
      { label: "node", current: 19.5, max: 100, unit: "%" },
      { label: "postgres", current: 9.8, max: 100, unit: "%" },
    ],
  });
  // Top3 は percents（警報判定の材料）には入らない
  assert.deepEqual(Object.keys(percents).sort(), ["cpu", "memory"]);
});

test("buildSshReport: Top CPU / Top Memory が無効ならキーごと省く", () => {
  const onlyCpu = buildSshReport(PROC_SAMPLE, {}, new Set(["Top CPU"]));
  assert.ok(onlyCpu.properties["Top CPU"]);
  assert.equal(onlyCpu.properties["Top Memory"], undefined);
  const none = buildSshReport(PROC_SAMPLE, {}, new Set(["Memory"]));
  assert.equal(none.properties["Top CPU"], undefined);
  assert.equal(none.properties["Top Memory"], undefined);
});

test("buildRemoteCommand: Top CPU を切ると2回読みが落ち、Top Memory だけなら1回読みになる", () => {
  const all = new Set([
    "CPU", "Memory", "Disks", "Temp", "Fans", "Top CPU", "Top Memory",
    "OS", "Kernel", "CPU model",
    "Cores", "Threads", "Board", "USB", "Storage", "Machine", "Hostname",
  ]);
  // Top CPU オフ: PROC セクション自体が無く、プロセス用の sleep も無い
  const noTopCpu = new Set(all);
  noTopCpu.delete("Top CPU");
  const memOnly = buildRemoteCommand(noTopCpu);
  assert.ok(!memOnly.includes("__PROC1__"));
  assert.ok(memOnly.includes("__PROC2__"));
  assert.ok(memOnly.includes("VmRSS"));
  assert.equal(memOnly.match(/sleep 1/g).length, 1); // 全体 CPU 用の1回だけ
  // Top Memory もオフなら PROC は丸ごと落ちる
  const noTop = new Set(noTopCpu);
  noTop.delete("Top Memory");
  const none = buildRemoteCommand(noTop);
  assert.ok(!none.includes("__PROC2__"));
  assert.ok(!none.includes("VmRSS"));
  // Top CPU オンなら __PROC1__ → sleep → __PROC2__ の順で2回読む
  const full = buildRemoteCommand(all);
  const proc1At = full.indexOf("__PROC1__");
  const proc2At = full.indexOf("__PROC2__");
  assert.ok(proc1At >= 0 && proc2At > proc1At);
  assert.ok(full.slice(proc1At, proc2At).includes("sleep 1"));
});

// collectViaSsh の引数組み立てを、exec を差し替えて検証する。
// stdout は buildSshReport が解釈できる最小限（__MEM__ のみ）にする。
function capturingExec(captured) {
  return (cmd, args, _options, callback) => {
    captured.cmd = cmd;
    captured.args = args;
    callback(null, "__MEM__\nMemTotal:       16384000 kB\nMemAvailable:  8192000 kB\n", "");
  };
}

test("collectViaSsh: port 指定時は -p が付く", async () => {
  const captured = {};
  await collectViaSsh("192.0.2.10", {
    keyPath: "/tmp/key",
    port: 2222,
    exec: capturingExec(captured),
  });
  assert.equal(captured.cmd, "ssh");
  const at = captured.args.indexOf("-p");
  assert.ok(at >= 0);
  assert.equal(captured.args[at + 1], "2222");
  assert.ok(captured.args.includes("ouchi@192.0.2.10"));
});

test("collectViaSsh: port 未指定時は -p を付けない（ssh の既定 22）", async () => {
  const captured = {};
  await collectViaSsh("192.0.2.10", {
    keyPath: "/tmp/key",
    exec: capturingExec(captured),
  });
  assert.ok(!captured.args.includes("-p"));
});

test("collectViaSsh: 不正な port は無視して -p を付けない", async () => {
  for (const port of ["2222", 0, 65536, -1, 22.5, NaN]) {
    const captured = {};
    await collectViaSsh("192.0.2.10", {
      keyPath: "/tmp/key",
      port,
      exec: capturingExec(captured),
    });
    assert.ok(!captured.args.includes("-p"), `port=${String(port)}`);
  }
});

test("collectViaSsh: デバイス上書きユーザーは接続先だけ、踏み台側は jumpUser", async () => {
  const captured = {};
  await collectViaSsh("192.0.2.10", {
    keyPath: "/tmp/key",
    user: "pi",
    jumpUser: "monitor",
    jumpRoute: [{ deviceId: 2, deviceName: "jump", ip: "192.0.2.11" }],
    exec: capturingExec(captured),
  });
  assert.ok(captured.args.includes("pi@192.0.2.10"));
  const proxy = captured.args.find((arg) => arg.startsWith("ProxyCommand="));
  assert.ok(proxy.includes("'monitor@192.0.2.11'"));
  assert.ok(!proxy.includes("pi@"));
});

test("classifySshFailure: stderr から段階と詳細1行を取り出す", () => {
  const cases = [
    [{ code: 255 }, "ouchi@192.0.2.10: Permission denied (publickey).", "認証"],
    [{ code: 255 }, "ssh: connect to host 192.0.2.10 port 22: Connection refused", "接続"],
    [{ code: 255 }, "ssh: connect to host 192.0.2.10 port 22: Connection timed out", "タイムアウト"],
    [{ killed: true, signal: "SIGTERM" }, "", "タイムアウト"],
    [{ code: 255 }, "Host key verification failed.", "ホスト鍵確認"],
    [{ code: 1 }, "sh: 1: df: not found", "コマンド実行"],
  ];
  for (const [error, stderr, stage] of cases) {
    const result = classifySshFailure(error, stderr);
    assert.equal(result.stage, stage, stderr);
    assert.ok(!result.detail.includes("\n"));
  }
  // 実物の execFile エラー形: message に実行コマンド全体
  // （-o ConnectTimeout=20 を含む）が入る。分類は stderr だけを
  // 見るので、認証失敗がタイムアウトに倒れない。
  const realError = new Error(
    "Command failed: ssh -o ConnectTimeout=20 -o BatchMode=yes ouchi@192.0.2.10\n" +
      "ouchi@192.0.2.10: Permission denied (publickey,password).",
  );
  realError.code = 255;
  assert.equal(
    classifySshFailure(
      realError,
      "ouchi@192.0.2.10: Permission denied (publickey,password).",
    ).stage,
    "認証",
  );
  assert.equal(
    classifySshFailure(
      realError,
      "ssh: connect to host 192.0.2.10 port 22: Connection refused",
    ).stage,
    "接続",
  );
  // 踏み台経由は段階に明記する
  const viaJump = classifySshFailure(
    { code: 255 },
    "ouchi@192.0.2.11: Permission denied (publickey).",
    { jumpRoute: [{ deviceId: 3, deviceName: "jump", ip: "192.0.2.11" }] },
  );
  assert.equal(viaJump.stage, "踏み台経由・認証");
});

test("collectViaSsh: 失敗時は段階と詳細を付けた例外になる", async () => {
  const failingExec = (_cmd, _args, _options, callback) => {
    const error = new Error(
      "Command failed: ssh -o ConnectTimeout=20 -o BatchMode=yes ouchi@192.0.2.10",
    );
    error.code = 255;
    callback(error, "", "Warning: Permanently added '192.0.2.10' to known hosts.\nouchi@192.0.2.10: Permission denied (publickey).\n");
  };
  await assert.rejects(
    collectViaSsh("192.0.2.10", { keyPath: "/tmp/key", exec: failingExec }),
    (error) => {
      assert.equal(error.stage, "認証");
      assert.equal(error.detail, "ouchi@192.0.2.10: Permission denied (publickey).");
      assert.ok(!error.message.includes("\n"));
      return true;
    },
  );
});

test("collectViaSsh: リモートコマンドが一部失敗しても取れた項目は部分報告する", async () => {
  // df のような1項目のコマンド失敗（終了コード1）で全体を落とさない。
  // 取れた Memory は報告し、失敗した Disks はキーごと省く。
  const partialExec = (_cmd, _args, _options, callback) => {
    const error = new Error("Command failed: ssh ouchi@192.0.2.10");
    error.code = 1;
    callback(
      error,
      "__MEM__\nMemTotal:       16384000 kB\nMemAvailable:  8192000 kB\n__DF__\n",
      "df: unrecognized option: B\n",
    );
  };
  const { properties } = await collectViaSsh("192.0.2.10", {
    keyPath: "/tmp/key",
    exec: partialExec,
  });
  assert.ok(properties.Memory);
  assert.equal(properties.Disks, undefined);
});

test("collectViaSsh: 認証失敗（255）は部分出力があっても失敗にする", async () => {
  const authExec = (_cmd, _args, _options, callback) => {
    const error = new Error("Command failed: ssh ouchi@192.0.2.10");
    error.code = 255;
    callback(
      error,
      "__MEM__\nMemTotal:       16384000 kB\nMemAvailable:  8192000 kB\n",
      "ouchi@192.0.2.10: Permission denied (publickey).\n",
    );
  };
  await assert.rejects(
    collectViaSsh("192.0.2.10", { keyPath: "/tmp/key", exec: authExec }),
    (error) => error.stage === "認証",
  );
});

// ---- レジストリ指定ファイルの取得 ----

test("shellQuote: 単一引用符で安全にクォートする", () => {
  assert.equal(shellQuote("/var/log/messages"), "'/var/log/messages'");
  assert.equal(shellQuote("/var/log/a'b"), "'/var/log/a'\\''b'");
  assert.equal(shellQuote("$(rm -rf /)"), "'$(rm -rf /)'");
});

test("buildFileCommand: 全文は head -c、末尾は tail -n 300 を使い、パスをクォートする", () => {
  const command = buildFileCommand([
    { path: "/var/log/messages", mode: "full" },
    { path: "/var/log/a'b.log", mode: "tail" },
  ]);
  assert.ok(command.includes("p='/var/log/messages'"));
  assert.ok(command.includes("head -c 1048576 < \"$p\" | base64"));
  assert.ok(command.includes("p='/var/log/a'\\''b.log'"));
  assert.ok(command.includes("tail -n 300 < \"$p\" | head -c 1048576 | base64"));
  assert.ok(command.includes("__POCHI_FILE_BEGIN_0__"));
  assert.ok(command.includes("__POCHI_FILE_END_1__"));
});

test("parseFileOutput: OK のあるファイルだけを base64 から復元し、読めないファイルは飛ばす", () => {
  const requests = [
    { path: "/var/log/messages", mode: "full" },
    { path: "/var/log/missing", mode: "full" },
    { path: "/var/log/app.log", mode: "tail" },
  ];
  const text = [
    "__POCHI_FILE_BEGIN_0__",
    "__POCHI_FILE_OK_0__",
    Buffer.from("line1\nline2\n").toString("base64"),
    "__POCHI_FILE_END_0__",
    "__POCHI_FILE_BEGIN_1__",
    "__POCHI_FILE_END_1__",
    "__POCHI_FILE_BEGIN_2__",
    "__POCHI_FILE_OK_2__",
    Buffer.from("tail-line").toString("base64"),
    "__POCHI_FILE_END_2__",
  ].join("\n");
  const entries = parseFileOutput(text, requests);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].path, "/var/log/messages");
  assert.equal(entries[0].mode, "full");
  assert.equal(entries[0].content.toString("utf8"), "line1\nline2\n");
  assert.equal(entries[1].path, "/var/log/app.log");
  assert.equal(entries[1].mode, "tail");
  assert.equal(entries[1].content.toString("utf8"), "tail-line");
});

test("collectFilesViaSsh: ssh の引数（-p・ユーザー）とコマンドを組み立て、結果を復元する", async () => {
  const captured = {};
  const exec = (cmd, args, options, callback) => {
    captured.cmd = cmd;
    captured.args = args;
    captured.options = options;
    const text = [
      "__POCHI_FILE_BEGIN_0__",
      "__POCHI_FILE_OK_0__",
      Buffer.from("hello").toString("base64"),
      "__POCHI_FILE_END_0__",
    ].join("\n");
    callback(null, text, "");
  };
  const entries = await collectFilesViaSsh(
    "192.0.2.10",
    [{ path: "/var/log/messages", mode: "full" }],
    { keyPath: "/tmp/key", port: 2222, user: "monitor", exec },
  );
  assert.equal(captured.cmd, "ssh");
  const at = captured.args.indexOf("-p");
  assert.ok(at >= 0);
  assert.equal(captured.args[at + 1], "2222");
  assert.ok(captured.args.includes("monitor@192.0.2.10"));
  assert.ok(captured.args.at(-1).includes("'/var/log/messages'"));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].content.toString("utf8"), "hello");
  // リクエストが空なら接続しない
  const empty = await collectFilesViaSsh("192.0.2.10", [], {
    keyPath: "/tmp/key",
    exec: () => {
      throw new Error("呼ばれてはいけない");
    },
  });
  assert.deepEqual(empty, []);
});

// ---- 踏み台経路（jumpRoute / 明示 ProxyCommand） ----

const PROXY_OPTS = {
  keyPath: "/tmp/key",
  user: "monitor",
  timeoutMs: 15000,
};

test("buildProxyCommand: 1段は共通オプション明示の ssh -W になる", () => {
  // -J は踏み台用サブプロセスへ鍵・BatchMode・ホスト鍵設定が
  // 伝播しないため使わない。踏み台への ssh にも全部明示する。
  assert.equal(
    buildProxyCommand(
      [{ deviceId: 2, deviceName: "host-b", ip: "192.0.2.11", sshPort: 2200 }],
      "192.0.2.10",
      22,
      PROXY_OPTS,
    ),
    "'ssh' '-i' '/tmp/key' '-o' 'BatchMode=yes' " +
      "'-o' 'StrictHostKeyChecking=no' '-o' 'UserKnownHostsFile=/dev/null' " +
      "'-o' 'LogLevel=ERROR' '-o' 'ConnectTimeout=15' " +
      "'-W' '[192.0.2.10]:22' '-p' '2200' 'monitor@192.0.2.11'",
  );
  // ポート未指定のホップと宛先は既定22を明示する
  const plain = buildProxyCommand([{ ip: "192.0.2.11" }], "192.0.2.10", null, PROXY_OPTS);
  assert.ok(plain.includes("'-W' '[192.0.2.10]:22' '-p' '22' 'monitor@192.0.2.11'"));
});

test("buildProxyCommand: 多段は ProxyCommand の入れ子で、各段にオプションが伝播する", () => {
  const command = buildProxyCommand(
    [
      { deviceId: 3, deviceName: "host-c", ip: "192.0.2.12", sshPort: 2200 },
      { deviceId: 2, deviceName: "host-b", ip: "192.0.2.11" },
    ],
    "192.0.2.10",
    2222,
    PROXY_OPTS,
  );
  // 外側（最後のホップ host-b へ）は宛先へ -W、内側は host-b へ -W
  assert.ok(command.includes("'-W' '[192.0.2.10]:2222' '-p' '22' 'monitor@192.0.2.11'"));
  assert.ok(command.includes("[192.0.2.11]:22"));
  assert.ok(command.includes("monitor@192.0.2.12"));
  assert.ok(command.includes("ProxyCommand="));
  // 鍵・BatchMode・ホスト鍵無視・タイムアウトが両段にある
  for (const token of [
    "BatchMode=yes",
    "StrictHostKeyChecking=no",
    "UserKnownHostsFile=/dev/null",
    "LogLevel=ERROR",
    "ConnectTimeout=15",
    "/tmp/key",
  ]) {
    assert.equal(command.split(token).length - 1, 2, token);
  }
});

test("buildProxyCommand: IPv6 のホップと宛先、埋め込み値のクォート", () => {
  const command = buildProxyCommand(
    [{ ip: "2001:db8::1" }],
    "2001:db8::2",
    22,
    { ...PROXY_OPTS, keyPath: "/tmp/my key's" },
  );
  assert.ok(command.includes("'-W' '[2001:db8::2]:22'"));
  assert.ok(command.includes("'monitor@2001:db8::1'"));
  // 空白と単一引用符を含む鍵パスも安全にクォートされる
  assert.ok(command.includes("'/tmp/my key'\\''s'"));
});

test("buildProxyCommand: 経路が無い・不正な形は null（直接接続に倒す）", () => {
  for (const jumpRoute of [
    null,
    undefined,
    [],
    "192.0.2.11",
    [{ deviceId: 2 }],
    [{ ip: 123 }],
    [{ ip: "192.0.2.11;id" }],
    [{ ip: "$(id)" }],
    [{ ip: "-oProxyCommand=id" }],
  ]) {
    assert.equal(
      buildProxyCommand(jumpRoute, "192.0.2.10", 22, PROXY_OPTS),
      null,
      JSON.stringify(jumpRoute),
    );
  }
});

test("collectViaSsh: jumpRoute があると ProxyCommand が付き、-J は使わない", async () => {
  const captured = {};
  await collectViaSsh("192.0.2.10", {
    keyPath: "/tmp/key",
    user: "monitor",
    jumpRoute: [
      { deviceId: 3, deviceName: "host-c", ip: "192.0.2.12", sshPort: 2200 },
      { deviceId: 2, deviceName: "host-b", ip: "192.0.2.11" },
    ],
    exec: capturingExec(captured),
  });
  assert.ok(!captured.args.includes("-J"));
  const proxy = captured.args.find((arg) => arg.startsWith("ProxyCommand="));
  assert.ok(proxy);
  assert.ok(proxy.includes("monitor@192.0.2.11"));
  assert.ok(proxy.includes("monitor@192.0.2.12"));
  assert.ok(captured.args.includes("monitor@192.0.2.10"));

  for (const jumpRoute of [null, undefined, [], "x", [{ deviceId: 2 }]]) {
    const plain = {};
    await collectViaSsh("192.0.2.10", {
      keyPath: "/tmp/key",
      jumpRoute,
      exec: capturingExec(plain),
    });
    assert.ok(
      !plain.args.some((arg) => arg.startsWith("ProxyCommand=")),
      `jumpRoute=${JSON.stringify(jumpRoute)}`,
    );
  }
});

test("collectFilesViaSsh: jumpRoute があると ProxyCommand が付く（コールバック取得も同じ経路）", async () => {
  const captured = {};
  const exec = (cmd, args, options, callback) => {
    captured.cmd = cmd;
    captured.args = args;
    const text = [
      "__POCHI_FILE_BEGIN_0__",
      "__POCHI_FILE_OK_0__",
      Buffer.from("hello").toString("base64"),
      "__POCHI_FILE_END_0__",
    ].join("\n");
    callback(null, text, "");
  };
  const entries = await collectFilesViaSsh(
    "192.0.2.10",
    [{ path: "/var/log/messages", mode: "full" }],
    {
      keyPath: "/tmp/key",
      user: "monitor",
      jumpRoute: [{ deviceId: 2, deviceName: "host-b", ip: "192.0.2.11", sshPort: 2200 }],
      exec,
    },
  );
  assert.ok(!captured.args.includes("-J"));
  const proxy = captured.args.find((arg) => arg.startsWith("ProxyCommand="));
  assert.ok(proxy);
  assert.ok(proxy.includes("'-W' '[192.0.2.10]:22' '-p' '2200' 'monitor@192.0.2.11'"));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].content.toString("utf8"), "hello");
});

// ---- ホスト鍵確認の無視 ----

test("全SSH接続でホスト鍵確認を無視し、HostKeyAlias は使わない", async () => {
  const ignoreOptions = [
    "StrictHostKeyChecking=no",
    "UserKnownHostsFile=/dev/null",
    "LogLevel=ERROR",
  ];
  const jumpRoute = [
    { deviceId: 3, deviceName: "host-c", ip: "192.0.2.12", sshPort: 2200 },
    { deviceId: 2, deviceName: "host-b", ip: "192.0.2.11" },
  ];

  // 情報収集（対象＋踏み台2段）
  const info = {};
  await collectViaSsh("192.0.2.10", {
    keyPath: "/tmp/key",
    user: "monitor",
    jumpRoute,
    exec: capturingExec(info),
  });
  for (const option of ignoreOptions) {
    assert.ok(info.args.includes(option), `対象: ${option}`);
    const proxy = info.args.find((arg) => arg.startsWith("ProxyCommand="));
    // 踏み台2段分、ProxyCommand 内にも入る
    assert.equal(proxy.split(option).length - 1, 2, `踏み台: ${option}`);
  }
  assert.ok(!info.args.some((arg) => arg.includes("HostKeyAlias")));

  // ファイル／ログのコールバック取得（対象＋踏み台1段）
  const files = {};
  const exec = (cmd, args, _options, callback) => {
    files.args = args;
    const text = [
      "__POCHI_FILE_BEGIN_0__",
      "__POCHI_FILE_OK_0__",
      Buffer.from("hello").toString("base64"),
      "__POCHI_FILE_END_0__",
    ].join("\n");
    callback(null, text, "");
  };
  await collectFilesViaSsh(
    "192.0.2.10",
    [{ path: "/var/log/messages", mode: "full" }],
    { keyPath: "/tmp/key", user: "monitor", jumpRoute: [jumpRoute[1]], exec },
  );
  for (const option of ignoreOptions) {
    assert.ok(files.args.includes(option), `コールバック対象: ${option}`);
    const proxy = files.args.find((arg) => arg.startsWith("ProxyCommand="));
    assert.equal(proxy.split(option).length - 1, 1, `コールバック踏み台: ${option}`);
  }
  assert.ok(!files.args.some((arg) => arg.includes("HostKeyAlias")));
});

