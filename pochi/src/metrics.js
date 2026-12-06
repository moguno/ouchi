// node_exporter の Prometheus テキスト形式を解析し、ouchi の構造化
// properties（2026-12-05 設計）へ変換する。依存なし・純粋関数のみ。
import { iconForOs } from "./os-icons.js";

/** 1行を {name, labels, value} に分解する。コメント行と不正行は null。 */
export function parseMetricLine(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  const match = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{([^}]*)\})?\s+(-?[0-9.eE+]+)(?:\s+\d+)?$/.exec(trimmed);
  if (!match) return null;
  const labels = {};
  if (match[2]) {
    for (const part of match[2].split(",")) {
      const kv = /^([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"$/.exec(part.trim());
      if (kv) labels[kv[1]] = kv[2].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    }
  }
  const value = Number(match[3]);
  if (!Number.isFinite(value)) return null;
  return { name: match[1], labels, value };
}

/** テキスト全体を metric 名 → [{labels, value}] の Map にする。 */
export function parseMetrics(text) {
  const byName = new Map();
  for (const line of text.split("\n")) {
    const metric = parseMetricLine(line);
    if (!metric) continue;
    const list = byName.get(metric.name) ?? [];
    list.push(metric);
    byName.set(metric.name, list);
  }
  return byName;
}

const MIB = 1024 * 1024;
const GIB = 1024 * 1024 * 1024;

/**
 * 文字列系プロパティ（string / long-string）を作る。ouchi の上限
 * （100文字）に合わせて切り詰め、空文字列なら null（キーごと省く印）。
 * long-string は string と同ルールで、表示だけ最大2行に折り返される。
 * 長いと分かっている事実（OS 名・カーネル版数・CPU 型番）に使う。
 */
export function stringProperty(value, icon, type = "string") {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return null;
  const property = { type, value: text.slice(0, 100) };
  if (icon) property.icon = icon;
  return property;
}

/**
 * OS・カーネル・CPU の静的情報を metrics から取り出す。
 * 取れない項目は undefined のまま返す（報告側でキーごと省く）。
 * osIcons は OS の ID → アイコン識別子の対応表（無くても動く）。
 * 戻り値 {os: {name, icon?} | undefined, kernel, cpuModel, cores, threads}
 */
export function systemInfoFromMetrics(byName, osIcons) {
  const osLabels = (byName.get("node_os_info") ?? [])[0]?.labels ?? {};
  const unameLabels = (byName.get("node_uname_info") ?? [])[0]?.labels ?? {};

  const cpuInfos = byName.get("node_cpu_info") ?? [];
  const cpuModel = cpuInfos
    .map((metric) => metric.labels.model_name)
    .find((value) => typeof value === "string" && value.trim());
  // 物理コア数 = (パッケージ, コア) の相異なる組の数。ラベルが揃わない
  // 環境（ARM 等）では数えない。
  let cores;
  if (
    cpuInfos.length > 0 &&
    cpuInfos.every((metric) => {
      const pkg = metric.labels.physical_package_id ?? metric.labels.package_id;
      return pkg !== undefined && metric.labels.core_id !== undefined;
    })
  ) {
    cores = new Set(
      cpuInfos.map(
        (metric) =>
          `${metric.labels.physical_package_id ?? metric.labels.package_id}|${metric.labels.core_id}`,
      ),
    ).size;
    if (cores <= 0) cores = undefined;
  }
  // スレッド数 = node_cpu_seconds_total の cpu ラベルの種類数。
  const threadIds = new Set(
    (byName.get("node_cpu_seconds_total") ?? [])
      .map((metric) => metric.labels.cpu)
      .filter((value) => value !== undefined),
  );

  const osName = osLabels.pretty_name?.trim();
  return {
    os: osName
      ? { name: osName, icon: iconForOs(osIcons, osLabels.id) }
      : undefined,
    kernel: unameLabels.release?.trim() || undefined,
    cpuModel: cpuModel?.trim() || undefined,
    cores,
    threads: threadIds.size > 0 ? threadIds.size : undefined,
  };
}

/**
 * node_cpu_seconds_total のスナップショットを作る。
 * 戻り値 {total, idle}（全CPU・全モード合算の秒、idle モード分）。
 */
export function cpuSnapshot(byName) {
  const series = byName.get("node_cpu_seconds_total") ?? [];
  let total = 0;
  let idle = 0;
  for (const metric of series) {
    total += metric.value;
    if (metric.labels.mode === "idle") idle += metric.value;
  }
  return series.length > 0 ? { total, idle } : null;
}

/**
 * 前回スナップショットとの差分から CPU 使用率（%）を出す。
 * カウンタが巻き戻った（再起動等）場合は null（この周期は CPU を出さない）。
 */
export function cpuUsagePercent(previous, current) {
  if (!previous || !current) return null;
  const totalDelta = current.total - previous.total;
  const idleDelta = current.idle - previous.idle;
  if (totalDelta <= 0 || idleDelta < 0) return null;
  const usage = (1 - idleDelta / totalDelta) * 100;
  return Math.min(100, Math.max(0, usage));
}

// ディスクとして扱わない疑似ファイルシステム。
const EXCLUDED_FSTYPES = new Set([
  "tmpfs",
  "devtmpfs",
  "ramfs",
  "squashfs",
  "autofs",
  "fuse.gvfsd-fuse",
]);

/**
 * metrics から ouchi へ送る properties と使用率サマリを作る。
 * cpuUsage は cpuUsagePercent の結果（null なら CPU キーを出さない）。
 * 戻り値 {properties, percents: {cpu?, memory?, diskMax?}}
 */
export function buildDeviceReport(byName, cpuUsage, osIcons) {
  const memTotal = (byName.get("node_memory_MemTotal_bytes") ?? [])[0]?.value;
  const memAvailable = (byName.get("node_memory_MemAvailable_bytes") ?? [])[0]?.value;

  const sizes = byName.get("node_filesystem_size_bytes") ?? [];
  const avails = new Map(
    (byName.get("node_filesystem_avail_bytes") ?? []).map((m) => [
      `${m.labels.device}|${m.labels.mountpoint}`,
      m.value,
    ]),
  );
  const disks = [];
  for (const size of sizes) {
    const { device, mountpoint, fstype } = size.labels;
    if (!mountpoint || EXCLUDED_FSTYPES.has(fstype ?? "")) continue;
    if (!(size.value > 0)) continue;
    const avail = avails.get(`${device}|${mountpoint}`);
    if (!Number.isFinite(avail)) continue;
    const used = Math.max(0, size.value - avail);
    disks.push({
      mountpoint,
      usedBytes: used,
      sizeBytes: size.value,
      percent: (used / size.value) * 100,
    });
  }
  return buildReportFromValues({
    cpuUsage,
    memTotalBytes: memTotal,
    memAvailableBytes: memAvailable,
    disks,
    ...systemInfoFromMetrics(byName, osIcons),
  });
}

/**
 * 値の組（CPU使用率・メモリバイト数・ディスク配列・静的情報）から
 * properties を作る。exporter 経路と SSH 経路で共用する。
 * disks: [{mountpoint, usedBytes, sizeBytes, percent}]
 * os: {name, icon?} / kernel / cpuModel / board は文字列、cores / threads は
 * 物理コア数・スレッド数。board はボード名（SSH 経路の device-tree 由来
 * のみ。CPU model とは別キーで、読み替えはしない）。
 * usb は USB デバイス名（「メーカー名 製品名」の連結文字列）の配列
 * （SSH 経路のみ）。名前は一意とは限らない列挙データなので、ラベル
 * 付きの map ではなく array でそのまま並べる。
 * storage はストレージの型番 [{device, model}]（SSH 経路のみ）。
 * デバイス名という意味のあるラベルで引くので map で出す。
 * 取れなかった項目は渡さない（キーごと省く）。
 */
export function buildReportFromValues({
  cpuUsage,
  memTotalBytes,
  memAvailableBytes,
  disks,
  os,
  kernel,
  cpuModel,
  cores,
  threads,
  board,
  usb,
  storage,
}) {
  const properties = {};
  const percents = {};

  if (cpuUsage !== null && cpuUsage !== undefined) {
    properties.CPU = {
      type: "range-double",
      current: Math.round(cpuUsage * 10) / 10,
      max: 100,
      unit: "%",
    };
    percents.cpu = cpuUsage;
  }

  if (Number.isFinite(memTotalBytes) && Number.isFinite(memAvailableBytes) && memTotalBytes > 0) {
    const used = Math.max(0, memTotalBytes - memAvailableBytes);
    properties.Memory = {
      type: "range-int",
      current: Math.round(used / MIB),
      max: Math.round(memTotalBytes / MIB),
      unit: "MB",
    };
    percents.memory = (used / memTotalBytes) * 100;
  }

  // ouchi の map は最大16件。大きい順に残す（表示順＝この順）。
  // Disks はマウントポイントという意味のあるラベルで引くので map
  // （2026-12-06 に array から分離された新契約）。
  const sorted = [...(disks ?? [])].sort((a, b) => b.sizeBytes - a.sizeBytes);
  const kept = sorted.slice(0, 16);
  if (kept.length > 0) {
    const items = {};
    for (const disk of kept) {
      const max = Math.round(disk.sizeBytes / GIB);
      if (max <= 0) continue;
      items[disk.mountpoint] = {
        type: "range-int",
        current: Math.round(disk.usedBytes / GIB),
        max,
        unit: "GB",
      };
    }
    if (Object.keys(items).length > 0) {
      properties.Disks = { type: "map", items };
      percents.diskMax = Math.max(...kept.map((d) => d.percent));
    }
  }

  // 静的情報は使用率の後ろに付ける。取れたものだけ。ここでは1つの
  // properties に混ぜて組み立て、status / spec への送り分けは
  // splitProperties が担う。
  // OS 名・カーネル版数・CPU 型番は長くなりがちなので long-string
  // （2行表示）にする。
  if (os) {
    const property = stringProperty(os.name, os.icon, "long-string");
    if (property) properties.OS = property;
  }
  const kernelProperty = stringProperty(kernel, undefined, "long-string");
  if (kernelProperty) properties.Kernel = kernelProperty;
  const cpuModelProperty = stringProperty(cpuModel, undefined, "long-string");
  if (cpuModelProperty) properties["CPU model"] = cpuModelProperty;
  if (Number.isInteger(cores) && cores > 0) {
    properties.Cores = { type: "int", value: cores };
  }
  if (Number.isInteger(threads) && threads > 0) {
    properties.Threads = { type: "int", value: threads };
  }
  // ボード名は CPU 系の後ろ。名前系なので long-string で出す。
  const boardProperty = stringProperty(board, undefined, "long-string");
  if (boardProperty) properties.Board = boardProperty;

  // USB デバイス名は Board の後ろ。重複を許す列挙なので array（上限16件、
  // 超えたら打ち切る）。要素は名前系なので long-string。空名は落とし、
  // 1件もなければキーごと省く。
  if (Array.isArray(usb)) {
    const values = [];
    for (const name of usb) {
      const property = stringProperty(name, undefined, "long-string");
      if (property) values.push(property);
      if (values.length >= 16) break;
    }
    if (values.length > 0) properties.USB = { type: "array", value: values };
  }

  // ストレージの型番は spec の最後（USB の後ろ）。デバイス名をラベルに
  // した map（上限16件）で、型番は名前系なので long-string。型番が
  // 取れたデバイスが1つもなければキーごと省く。
  if (Array.isArray(storage)) {
    const items = {};
    for (const entry of storage) {
      const property = stringProperty(entry?.model, undefined, "long-string");
      if (!entry?.device || !property) continue;
      items[entry.device] = property;
      if (Object.keys(items).length >= 16) break;
    }
    if (Object.keys(items).length > 0) properties.Storage = { type: "map", items };
  }

  return { properties, percents };
}

// spec（静的情報）として送るキー。OS や型番のような「そのマシンの
// 素性」はステータス（稼働系）と I/F を分けて PUT /api/devices/:id/spec
// へ送る（2026-12-06 決定）。ここに無いキーはすべてステータス行き。
const SPEC_PROPERTY_KEYS = new Set([
  "OS",
  "Kernel",
  "CPU model",
  "Cores",
  "Threads",
  "Board",
  "USB",
  "Storage",
]);

/**
 * 組み立てた properties をステータス行き（CPU・Memory・Disks 等の
 * 稼働系）と spec 行き（静的情報）に分ける。どちらも取れたキーだけを
 * 含む（空なら空オブジェクト）。
 */
export function splitProperties(properties) {
  const statusProperties = {};
  const specProperties = {};
  for (const [key, value] of Object.entries(properties ?? {})) {
    if (SPEC_PROPERTY_KEYS.has(key)) specProperties[key] = value;
    else statusProperties[key] = value;
  }
  return { statusProperties, specProperties };
}

/** 使用率からレベルを決める（pochi の責任、2026-12-05 設計）。 */
export function levelForPercents(percents, thresholds) {
  const values = [percents.cpu, percents.memory, percents.diskMax].filter(
    (v) => typeof v === "number" && Number.isFinite(v),
  );
  if (values.length === 0) return { level: "healthy", worst: null };
  const max = Math.max(...values);
  const worst =
    max === percents.diskMax && percents.diskMax !== undefined
      ? "disk"
      : max === percents.memory && percents.memory !== undefined
        ? "memory"
        : "cpu";
  if (max >= thresholds.err) return { level: "err", worst };
  if (max >= thresholds.warn) return { level: "warning", worst };
  return { level: "healthy", worst: null };
}

/** description / message を組み立てる（message は100文字以内の制約つき）。 */
export function describeReport(percents, levelInfo) {
  const parts = [];
  if (percents.cpu !== undefined) parts.push(`CPU ${percents.cpu.toFixed(1)}%`);
  if (percents.memory !== undefined) parts.push(`Mem ${percents.memory.toFixed(1)}%`);
  if (percents.diskMax !== undefined) parts.push(`Disk ${percents.diskMax.toFixed(1)}%`);
  const description = parts.length > 0 ? parts.join(" / ") : "指標なし";
  let message;
  if (levelInfo.level !== "healthy" && levelInfo.worst) {
    const labels = { cpu: "CPU", memory: "メモリ", disk: "ディスク" };
    const value =
      levelInfo.worst === "cpu"
        ? percents.cpu
        : levelInfo.worst === "memory"
          ? percents.memory
          : percents.diskMax;
    message = `${labels[levelInfo.worst]} ${value.toFixed(1)}%`.slice(0, 100);
  }
  return { description, message };
}
