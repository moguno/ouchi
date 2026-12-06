// SSH 方式の情報取得。exporter が使えない場合のフォールバック
// （2026-12-06 決定）。接続ユーザーは ouchi 固定（デバイスごとの設定は
// 持たない）。システムの ssh クライアントを子プロセスで使うことで
// npm 依存ゼロを保つ。
import { execFile } from "node:child_process";
import { cpuUsagePercent, buildReportFromValues } from "./metrics.js";
import { iconForOs } from "./os-icons.js";

// 1回の SSH セッションで CPU を2回読む（差分で使用率を出す）。
// df は -T（fstype 付き）-P（POSIX形式）-B1（バイト単位）。
// 静的情報として /etc/os-release、uname -r、/proc/cpuinfo、nproc も読む。
// /proc/device-tree/model（ボード名）も読むが、CPU model とは別キー
// （Board）として報告する。SSH 経路は x86 でも使う汎用経路なので、
// ボード名を CPU model と読み替えるような解釈は混ぜない。末尾の NUL を
// 除き、次のマーカーと行が繋がらないよう echo で改行を足す。
// USB は /sys/bus/usb/devices/ の sysfs を直接読む（lsusb は usbutils
// 依存なので使わない）。1デバイス1行で product|manufacturer|idVendor。
// ストレージの型番は /sys/block/<dev>/device/model（SATA・NVMe 共通）
// を読み、無い場合（MMC/SD）は device/name に倒す。loop・ram は対象外。
// 1デバイス1行で デバイス名|型番。
export const REMOTE_COMMAND = [
  "echo __STAT1__; grep '^cpu ' /proc/stat; sleep 1",
  "echo __STAT2__; grep '^cpu ' /proc/stat",
  "echo __MEM__; cat /proc/meminfo",
  "echo __OS__; cat /etc/os-release 2>/dev/null; echo __UNAME__; uname -r",
  "echo __CPUINFO__; cat /proc/cpuinfo; echo __NPROC__; nproc",
  "echo __DTMODEL__; cat /proc/device-tree/model 2>/dev/null | tr -d '\\000'; echo",
  "echo __USB__; for d in /sys/bus/usb/devices/*/; do printf '%s|%s|%s\\n' \"$(cat \"$d/product\" 2>/dev/null)\" \"$(cat \"$d/manufacturer\" 2>/dev/null)\" \"$(cat \"$d/idVendor\" 2>/dev/null)\"; done",
  "echo __STORAGE__; for d in /sys/block/*/; do dev=${d%/}; dev=${dev##*/}; case \"$dev\" in loop*|ram*) continue;; esac; m=$(cat \"$d/device/model\" 2>/dev/null); [ -z \"$m\" ] && m=$(cat \"$d/device/name\" 2>/dev/null); printf '%s|%s\\n' \"$dev\" \"$m\"; done",
  "echo __DF__; df -PT -B1",
].join("; ");

// ディスクとして扱わない疑似ファイルシステム（metrics.js と同じ基準）。
const EXCLUDED_FSTYPES = new Set(["tmpfs", "devtmpfs", "ramfs", "squashfs", "autofs", "fuse.gvfsd-fuse"]);

/** /proc/stat の "cpu" 行から {total, idle} スナップショットを作る。 */
export function parseCpuLine(line) {
  const parts = (line ?? "").trim().split(/\s+/);
  if (parts[0] !== "cpu") return null;
  const values = parts.slice(1).map(Number);
  if (values.length < 5 || values.some((v) => !Number.isFinite(v))) return null;
  return { total: values.reduce((a, b) => a + b, 0), idle: values[3] };
}

/** /proc/meminfo から MemTotal / MemAvailable（バイト）を取る。 */
export function parseMeminfo(text) {
  const read = (name) => {
    const match = new RegExp(`^${name}:\\s+(\\d+)\\s*kB`, "m").exec(text ?? "");
    return match ? Number(match[1]) * 1024 : undefined;
  };
  return { memTotalBytes: read("MemTotal"), memAvailableBytes: read("MemAvailable") };
}

/** df -PT -B1 の出力からディスク配列を作る。 */
export function parseDf(text) {
  const disks = [];
  for (const line of (text ?? "").split("\n")) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 7) continue;
    const [, fstype, sizeRaw, usedRaw, , , mountpoint] = parts;
    if (mountpoint === "Mounted" || fstype === "Type") continue; // ヘッダ行
    if (EXCLUDED_FSTYPES.has(fstype)) continue;
    const sizeBytes = Number(sizeRaw);
    const usedBytes = Number(usedRaw);
    if (!Number.isFinite(sizeBytes) || !Number.isFinite(usedBytes) || sizeBytes <= 0) continue;
    disks.push({
      mountpoint,
      usedBytes: Math.max(0, usedBytes),
      sizeBytes,
      percent: (Math.max(0, usedBytes) / sizeBytes) * 100,
    });
  }
  return disks;
}

/** /etc/os-release から PRETTY_NAME と ID を取る。 */
export function parseOsRelease(text) {
  const fields = {};
  for (const line of (text ?? "").split("\n")) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (!match) continue;
    let value = match[2].trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1).replace(/\\(.)/g, "$1");
    }
    fields[match[1]] = value;
  }
  return {
    prettyName: fields.PRETTY_NAME || undefined,
    id: fields.ID || undefined,
  };
}

/**
 * /proc/device-tree/model（ボード名）を読む。末尾 NUL が残っていても
 * 除去し、最初の非空行を返す。ファイルが無い環境では undefined。
 * NanoPi R2S の実測では "FriendlyElec NanoPi R2S" が返る。
 */
export function parseDeviceTreeModel(text) {
  const cleaned = (text ?? "").replace(/\0/g, "");
  for (const line of cleaned.split("\n")) {
    const value = line.trim();
    if (value) return value;
  }
  return undefined;
}

/**
 * /proc/cpuinfo から CPU 型番と物理コア数を取る。
 * 型番は x86 の "model name" を優先し、ARM の "Model" / "Hardware" に倒す。
 * 物理コア数は (physical id, core id) の相異なる組の数。core id が無い
 * 環境では数えない（cores は undefined）。
 */
export function parseCpuinfo(text) {
  let modelName;
  let modelFallback;
  let physicalId = "";
  const corePairs = new Set();
  for (const line of (text ?? "").split("\n")) {
    const match = /^([^:]+):\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1].trim().toLowerCase();
    const value = match[2].trim();
    if (!value) continue;
    if (key === "model name" && !modelName) modelName = value;
    else if ((key === "model" || key === "hardware") && !modelFallback) modelFallback = value;
    else if (key === "physical id") physicalId = value;
    else if (key === "core id") corePairs.add(`${physicalId}|${value}`);
  }
  return {
    cpuModel: modelName || modelFallback || undefined,
    cores: corePairs.size > 0 ? corePairs.size : undefined,
  };
}

/**
 * __USB__ セクション（1行 = product|manufacturer|idVendor）から
 * USB デバイス名の配列を作る。各要素は「メーカー名 製品名」の連結
 * （メーカー名が取れなければ製品名のみ）。product が空のものと、
 * ルートハブ（idVendor 1d6b = Linux Foundation）は除く。同じ製品が
 * 複数あればそのまま複数回並べる（array は重複可の列挙）。
 */
export function parseUsbDevices(text) {
  const names = [];
  for (const line of (text ?? "").split("\n")) {
    const [product, manufacturer, idVendor] = line.split("|").map((part) => (part ?? "").trim());
    if (!product) continue;
    if (idVendor.toLowerCase() === "1d6b") continue;
    names.push(manufacturer ? `${manufacturer} ${product}` : product);
  }
  return names;
}

/**
 * __STORAGE__ セクション（1行 = デバイス名|型番）からストレージの
 * 型番リスト [{device, model}] を作る。型番は空白を丸めて正規化する。
 * 型番が空のもの、16進IDや数値だけの「名前でない」値（virtio の
 * vendor 数値など）、loop・ram のような疑似デバイスは除く。
 * （device/name へのフォールバックはリモート側で済ませてある。）
 */
export function parseStorageDevices(text) {
  const devices = [];
  for (const line of (text ?? "").split("\n")) {
    const [device, ...rest] = line.split("|");
    const name = (device ?? "").trim();
    const model = rest.join("|").replace(/\s+/g, " ").trim();
    if (!name || name.startsWith("loop") || name.startsWith("ram")) continue;
    if (!model) continue;
    if (/^0x[0-9a-f]+$/i.test(model) || /^\d+$/.test(model)) continue;
    devices.push({ device: name, model });
  }
  return devices;
}

/** nproc の出力からスレッド数を取る。 */
export function parseNproc(text) {
  const match = /(\d+)/.exec(text ?? "");
  const value = match ? Number(match[1]) : NaN;
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

const SECTION_MARKERS = {
  __STAT1__: "stat1",
  __STAT2__: "stat2",
  __MEM__: "mem",
  __OS__: "os",
  __UNAME__: "uname",
  __CPUINFO__: "cpuinfo",
  __NPROC__: "nproc",
  __DTMODEL__: "dtmodel",
  __USB__: "usb",
  __STORAGE__: "storage",
  __DF__: "df",
};

/**
 * SSH 実行結果のテキスト全体を {properties, percents} へ変換する。
 * osIcons は OS の ID → アイコン識別子の対応表（無くても動く）。
 */
export function buildSshReport(text, osIcons) {
  const sections = { stat1: "", stat2: "", mem: "", os: "", uname: "", cpuinfo: "", nproc: "", dtmodel: "", usb: "", storage: "", df: "" };
  let current = null;
  for (const line of (text ?? "").split("\n")) {
    if (Object.hasOwn(SECTION_MARKERS, line)) current = SECTION_MARKERS[line];
    else if (current) sections[current] += `${line}\n`;
  }
  const snap1 = parseCpuLine(sections.stat1.split("\n")[0]);
  const snap2 = parseCpuLine(sections.stat2.split("\n")[0]);
  const cpuUsage = cpuUsagePercent(snap1, snap2);
  const { memTotalBytes, memAvailableBytes } = parseMeminfo(sections.mem);
  const disks = parseDf(sections.df);
  if (memTotalBytes === undefined && disks.length === 0 && cpuUsage === null) {
    throw new Error("SSH の出力を解釈できませんでした");
  }
  const { prettyName, id } = parseOsRelease(sections.os);
  const kernel = sections.uname.trim().split("\n")[0]?.trim() || undefined;
  const { cpuModel, cores } = parseCpuinfo(sections.cpuinfo);
  // CPU 名は cpuinfo の model name → Model → Hardware（parseCpuinfo 内）
  // のみ。device-tree のボード名は CPU model へ読み替えず、別キー
  // Board としてそのまま渡す（device-tree が無い環境では省かれる）。
  const board = parseDeviceTreeModel(sections.dtmodel);
  const threads = parseNproc(sections.nproc);
  const usb = parseUsbDevices(sections.usb);
  const storage = parseStorageDevices(sections.storage);
  return buildReportFromValues({
    cpuUsage,
    memTotalBytes,
    memAvailableBytes,
    disks,
    os: prettyName ? { name: prettyName, icon: iconForOs(osIcons, id) } : undefined,
    kernel,
    cpuModel,
    cores,
    threads,
    board,
    usb,
    storage,
  });
}

/**
 * ssh で対象に接続して情報を取る。失敗時は例外。
 * 戻り値は buildSshReport と同じ {properties, percents}。
 */
export function collectViaSsh(ip, { keyPath, knownHostsPath, user = "ouchi", timeoutMs = 15000, exec = execFile, osIcons } = {}) {
  const args = [
    "-i", keyPath,
    "-o", "BatchMode=yes",
    "-o", "StrictHostKeyChecking=accept-new",
    "-o", `ConnectTimeout=${Math.max(1, Math.ceil(timeoutMs / 1000))}`,
  ];
  if (knownHostsPath) args.push("-o", `UserKnownHostsFile=${knownHostsPath}`);
  args.push(`${user}@${ip}`, REMOTE_COMMAND);
  return new Promise((resolve, reject) => {
    exec("ssh", args, { timeout: timeoutMs + 5000 }, (error, stdout, stderr) => {
      if (error) {
        const detail = (stderr ?? "").trim().split("\n").pop() || error.message;
        reject(new Error(`SSH 接続に失敗しました: ${detail}`));
        return;
      }
      try {
        resolve(buildSshReport(stdout ?? "", osIcons));
      } catch (parseError) {
        reject(parseError);
      }
    });
  });
}
