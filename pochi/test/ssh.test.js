import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseCpuLine,
  parseMeminfo,
  parseDf,
  parseOsRelease,
  parseCpuinfo,
  parseDeviceTreeModel,
  parseUsbDevices,
  parseStorageDevices,
  parseNproc,
  buildSshReport,
} from "../src/ssh.js";

test("parseCpuLine は cpu 行から total / idle を作る", () => {
  const snap = parseCpuLine("cpu  100 0 100 800 20 0 10 0 0 0");
  assert.equal(snap.total, 1030);
  assert.equal(snap.idle, 800);
  assert.equal(parseCpuLine("cpu0 1 2 3 4"), null);
  assert.equal(parseCpuLine(""), null);
});

test("parseMeminfo は kB をバイトへ変換する", () => {
  const { memTotalBytes, memAvailableBytes } = parseMeminfo(
    "MemTotal:        1015808 kB\nMemAvailable:     507904 kB\n",
  );
  assert.equal(memTotalBytes, 1015808 * 1024);
  assert.equal(memAvailableBytes, 507904 * 1024);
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
  assert.equal(properties.Memory.max, Math.round((1000000 * 1024) / (1024 * 1024)));
  assert.equal(properties.Disks.items["/"].max, 10);
  assert.equal(properties.Disks.items["/"].current, 5);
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
  // メーカー名があれば「メーカー名 製品名」、無ければ製品名のみ（Keyboard）
  assert.deepEqual(parseUsbDevices(text), ["Logitech USB Receiver", "Logitech USB Receiver", "Keyboard"]);
  assert.deepEqual(parseUsbDevices(""), []);
  assert.deepEqual(parseUsbDevices(undefined), []);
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
  // Disks は map 形式になっている
  assert.equal(properties.Disks.type, "map");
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
  assert.deepEqual(parseStorageDevices(text), [
    { device: "sda", model: "WDC WD10EZEX-08WN4A0" },
    { device: "nvme0n1", model: "Samsung SSD 970 EVO Plus 500GB" },
    { device: "sdb", model: "INTEL SSDSC2KW256G8" },
  ]);
});

test("parseStorageDevices は MMC の name 由来の値もそのまま使う", () => {
  // device/model が無い MMC/SD はリモート側で device/name に倒してある
  assert.deepEqual(parseStorageDevices("mmcblk0|USD00\n"), [
    { device: "mmcblk0", model: "USD00" },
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
    { device: "sda", model: "ST2000DM008-2FR102" },
  ]);
  assert.deepEqual(parseStorageDevices(""), []);
  assert.deepEqual(parseStorageDevices(undefined), []);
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
      sda: { type: "long-string", value: "WDC WD10EZEX-08WN4A0" },
      nvme0n1: { type: "long-string", value: "Samsung SSD 970 EVO Plus 500GB" },
    },
  });
  const keys = Object.keys(properties);
  assert.ok(keys.indexOf("USB") < keys.indexOf("Storage"));
});

test("buildSshReport は型番が1つも取れなければ Storage を省く", () => {
  const { properties } = buildSshReport(SAMPLE);
  assert.equal(properties.Storage, undefined);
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
