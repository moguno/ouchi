// SSH で収集した値の組から、ouchi の構造化 properties
// （2026-12-05 設計）を作る。依存なし・純粋関数のみ。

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
 * 2つのスナップショット（{total, idle, iowait}）の差分から CPU 使用率（%）を出す。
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

/**
 * 2つのスナップショットの差分から iowait 率（%）を出す。CPU 時間の
 * うち I/O の完了待ちで止まっていた割合で、cpuUsagePercent と同じ
 * スナップショット対・同じ区間で計算する。スナップショットは SSH
 * 取得時に /proc/stat の全体行から作る（src/ssh.js）。
 * カウンタが巻き戻った（再起動等）場合は null（この周期は IOWait を
 * 出さない）。初回は前回値が無いので null（CPU と同じ）。
 */
export function cpuIowaitPercent(previous, current) {
  if (!previous || !current) return null;
  const totalDelta = current.total - previous.total;
  const iowaitDelta = current.iowait - previous.iowait;
  if (totalDelta <= 0 || !(iowaitDelta >= 0)) return null;
  const percent = (iowaitDelta / totalDelta) * 100;
  return Math.min(100, Math.max(0, percent));
}

/**
 * 値の組（CPU使用率・メモリバイト数・ディスク配列・静的情報）から
 * properties を作る。
 * disks: [{mountpoint, usedBytes, sizeBytes, percent}]
 * os: {name, icon?} / kernel / cpuModel / board は文字列、cores / threads は
 * 物理コア数・スレッド数。board はボード名（device-tree 由来。
 * CPU model とは別キーで、読み替えはしない）。
 * machine は DMI の機種名、hostname は接続した
 * ホスト名（FQDN が取れれば FQDN そのまま）。
 * usb は USB の項目 [{value, icon?}] の配列。
 * value は「メーカー名 製品名」の連結で、接続バージョンが読めた
 * デバイスは名前の前に角括弧でバージョンを付ける。クラスは文字列
 * ではなく icon で表し、クラスごとに項目が分かれる（複合デバイスは
 * 値が同じで icon だけ違う項目が並ぶ）。名前は一意とは限らない
 * 列挙データなので、ラベル付きの map ではなく array でそのまま
 * 並べる。
 * storage はストレージの型番 [{device, model, icon}]。型番の
 * 後ろには容量が併記される場合がある（セクタ数が読めたデバイス
 * のみ）。icon は種類アイコン。デバイス名
 * という意味のあるラベルで引くので map で出す。
 * temps は温度センサーの読み取り値 [{label, celsius}]、fans は
 * ファンの読み取り値 [{label, rpm}]。センサー
 * ラベルという意味のある名前で引くので map で出す。センサーが無い
 * 機種では渡されない（キーごと省く）。
 * topCpu / topMemory はプロセス Top3 [{name, percent}]（名前で
 * 合算済み、値の降順）。プロセス名で引くので map
 * で出す。材料が無い機種では渡されない（キーごと省く）。
 * iowait は CPU 時間のうち I/O 完了待ちの割合 %（CPU と
 * 同じ区間の差分から出した値）。差分が取れない場合は
 * 渡されない（キーごと省く）。
 * 取れなかった項目は渡さない（キーごと省く）。
 * enabled（項目名の Set、省略時は全項目有効）が与えられた場合、
 * 無効な項目は properties にも percents にも入れない（設定で
 * 「送らない」にした項目は、警報判定の材料からも外れる）。
 */
export function buildReportFromValues(
  {
    cpuUsage,
    iowait,
    memTotalBytes,
    memAvailableBytes,
    disks,
    temps,
    fans,
    topCpu,
    topMemory,
    os,
    kernel,
    machine,
    hostname,
    cpuModel,
    cores,
    threads,
    board,
    usb,
    storage,
  },
  enabled = null,
) {
  const properties = {};
  const percents = {};
  const on = (name) => !enabled || enabled.has(name);

  if (on("CPU") && cpuUsage !== null && cpuUsage !== undefined) {
    properties.CPU = {
      type: "range-double",
      current: Math.round(cpuUsage * 10) / 10,
      max: 100,
      unit: "%",
    };
    percents.cpu = cpuUsage;
  }

  // IOWait は CPU の内訳（I/O 完了待ちで止まっていた割合）なので
  // CPU の直後に置く。稼働系の参考情報として警報には参加させない
  // （Top CPU / Top Memory と同じく percents には入れない）。
  if (on("IOWait") && typeof iowait === "number" && Number.isFinite(iowait)) {
    properties.IOWait = {
      type: "range-double",
      current: Math.round(iowait * 10) / 10,
      max: 100,
      unit: "%",
    };
  }

  if (
    on("Memory") &&
    Number.isFinite(memTotalBytes) &&
    Number.isFinite(memAvailableBytes) &&
    memTotalBytes > 0
  ) {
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
  if (on("Disks") && kept.length > 0) {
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

  // 温度・ファンは稼働系なので Disks の後ろ（静的情報の前）に付ける。
  // どちらもセンサーラベルで引く map（上限16件、先着順。同名ラベルは
  // 最初の値を残す）。温度の値は℃の整数に丸め、最大値は警報判定用に
  // percents.tempMax へ入れる（16件に収まらなかった分も判定には使う）。
  if (on("Temp") && Array.isArray(temps)) {
    const items = {};
    let tempMax;
    for (const entry of temps) {
      const label = typeof entry?.label === "string" ? entry.label.trim() : "";
      if (!label || !Number.isFinite(entry?.celsius)) continue;
      const celsius = Math.round(entry.celsius);
      if (tempMax === undefined || celsius > tempMax) tempMax = celsius;
      if (Object.hasOwn(items, label) || Object.keys(items).length >= 16) continue;
      items[label] = {
        type: "range-int",
        current: celsius,
        max: 100,
        unit: "℃",
        icon: "iconify:mdi:thermometer",
      };
    }
    if (Object.keys(items).length > 0) {
      properties.Temp = { type: "map", items };
      percents.tempMax = tempMax;
    }
  }

  // ファンは回転数（RPM）の int。0 RPM（停止中）も事実として含める。
  // ファンは警報対象にしない（0 RPM が正常な機種もあるため）。
  if (on("Fans") && Array.isArray(fans)) {
    const items = {};
    for (const entry of fans) {
      const label = typeof entry?.label === "string" ? entry.label.trim() : "";
      if (!label || !Number.isFinite(entry?.rpm)) continue;
      if (Object.hasOwn(items, label) || Object.keys(items).length >= 16) continue;
      items[label] = {
        type: "int",
        value: Math.round(entry.rpm),
        icon: "iconify:mdi:fan",
      };
    }
    if (Object.keys(items).length > 0) {
      properties.Fans = { type: "map", items };
    }
  }

  // プロセス Top3 は Fans の後ろ（SSH 経路のみ）。名前（comm）で
  // 合算済みの [{name, percent}] を、プロセス名で引く map にする
  // （値はマシン全体に対する割合 % の range-double）。稼働系の
  // 参考情報なので警報には参加させない（percents には入れない）。
  for (const [key, list] of [
    ["Top CPU", topCpu],
    ["Top Memory", topMemory],
  ]) {
    if (!on(key) || !Array.isArray(list)) continue;
    const items = {};
    for (const entry of list) {
      const name = typeof entry?.name === "string" ? entry.name.trim() : "";
      if (!name || !Number.isFinite(entry?.percent) || entry.percent <= 0) continue;
      if (Object.hasOwn(items, name) || Object.keys(items).length >= 3) continue;
      items[name] = {
        type: "range-double",
        current: Math.round(entry.percent * 10) / 10,
        max: 100,
        unit: "%",
      };
    }
    if (Object.keys(items).length > 0) properties[key] = { type: "map", items };
  }

  // 静的情報は使用率の後ろに付ける。取れたものだけ。ここでは1つの
  // properties に混ぜて組み立て、status / spec への
  // 送り分けは splitProperties が担う。
  // OS 名・カーネル版数・CPU 型番は長くなりがちなので long-string
  // （2行表示）にする。
  if (on("OS") && os) {
    const property = stringProperty(os.name, os.icon, "long-string");
    if (property) properties.OS = property;
  }
  const kernelProperty = on("Kernel") ? stringProperty(kernel, undefined, "long-string") : null;
  if (kernelProperty) properties.Kernel = kernelProperty;
  // 機種名は名前系なので long-string、ホスト名は識別子なので string。
  // 並びは OS・Kernel・Machine・Hostname・CPU model の順（組み立て順。
  // 送り先は splitProperties がキーで固定に決める）。
  const machineProperty = on("Machine") ? stringProperty(machine, undefined, "long-string") : null;
  if (machineProperty) properties.Machine = machineProperty;
  const hostnameProperty = on("Hostname") ? stringProperty(hostname) : null;
  if (hostnameProperty) properties.Hostname = hostnameProperty;
  const cpuModelProperty = on("CPU model")
    ? stringProperty(cpuModel, undefined, "long-string")
    : null;
  if (cpuModelProperty) properties["CPU model"] = cpuModelProperty;
  if (on("Cores") && Number.isInteger(cores) && cores > 0) {
    properties.Cores = { type: "int", value: cores };
  }
  if (on("Threads") && Number.isInteger(threads) && threads > 0) {
    properties.Threads = { type: "int", value: threads };
  }
  // ボード名は CPU 系の後ろ。名前系なので long-string で出す。
  const boardProperty = on("Board") ? stringProperty(board, undefined, "long-string") : null;
  if (boardProperty) properties.Board = boardProperty;

  // USB は Board の後ろ。重複を許す列挙なので array（上限16件、
  // 超えたら打ち切る）。要素は名前系なので long-string で、クラスは
  // icon で持つ。空名は落とし、1件もなければキーごと省く。
  if (on("USB") && Array.isArray(usb)) {
    const values = [];
    for (const entry of usb) {
      const property = stringProperty(entry?.value, entry?.icon, "long-string");
      if (property) values.push(property);
      if (values.length >= 16) break;
    }
    if (values.length > 0) properties.USB = { type: "array", value: values };
  }

  // ストレージの型番は spec の最後（USB の後ろ）。デバイス名をラベルに
  // した map（上限16件）で、型番は名前系なので long-string、種類は
  // icon で持つ。型番が取れたデバイスが1つもなければキーごと省く。
  if (on("Storage") && Array.isArray(storage)) {
    const items = {};
    for (const entry of storage) {
      const property = stringProperty(entry?.model, entry?.icon, "long-string");
      if (!entry?.device || !property) continue;
      items[entry.device] = property;
      if (Object.keys(items).length >= 16) break;
    }
    if (Object.keys(items).length > 0) properties.Storage = { type: "map", items };
  }

  return { properties, percents };
}

// spec として送るキー。OS や型番のような「そのマシンの素性」は
// ステータス（稼働系）と分けて、PUT /api/devices/:id/spec へ送る
// （2026-12-10 の API 分割で、旧 identity（機種名・ホスト名）も
// spec へ統合した）。ここに無いキーはすべてステータス行き。
const SPEC_PROPERTY_KEYS = new Set([
  "OS",
  "Kernel",
  "CPU model",
  "Cores",
  "Threads",
  "Board",
  "USB",
  "Storage",
  "Machine",
  "Hostname",
]);

/**
 * 組み立てた properties をステータス行きと spec 行きに分ける。
 * どれも取れたキーだけを含む（空なら空オブジェクト）。
 * 行き先はキーで固定（設定で動かせない）。settings
 * （src/settings.js）が与えられた場合は、無効な項目を落とし、
 * ステータス項目で重要フラグがオンのものには property へ
 * important: true を付ける（カード表示用。spec には付けない）。
 */
export function splitProperties(properties, settings = null) {
  const statusProperties = {};
  const specProperties = {};
  for (const [key, value] of Object.entries(properties ?? {})) {
    const item = settings?.items?.[key];
    if (item && !item.enabled) continue;
    if (SPEC_PROPERTY_KEYS.has(key)) {
      specProperties[key] = value;
    } else if (item?.important) {
      statusProperties[key] = { ...value, important: true };
    } else {
      statusProperties[key] = value;
    }
  }
  return { statusProperties, specProperties };
}

/**
 * 項目ごとのしきい値で、各キーに付ける警報（alarm）を決める
 * （2026-12-10 の ouchi 側アラーム再設計への追随）。status 本体に
 * level / message は無く、深刻度は property ごとの alarm
 * {level, message} が担う。判定は項目が有効なら効く（グループ
 * とは独立）。しきい値が null の項目と、値が取れていない項目は
 * 判定から外れる。ファン・IOWait・Top 系は警報対象にしない。
 * itemThresholds は {cpu, memory, disk, temp} → {warn, err} | null。
 * 戻り値はプロパティキー → alarm の対応（警報が無いキーは含まない）。
 */
export function alarmsForItems(percents, itemThresholds = {}) {
  const alarms = {};
  const percentAlarm = (value, threshold, format) => {
    if (typeof value !== "number" || !Number.isFinite(value) || !threshold) {
      return null;
    }
    const level =
      value >= threshold.err ? "err" : value >= threshold.warn ? "warning" : null;
    if (!level) return null;
    return { level, message: format(value).slice(0, 100) };
  };
  const cpu = percentAlarm(percents.cpu, itemThresholds.cpu, (v) => `CPU ${v.toFixed(1)}%`);
  if (cpu) alarms.CPU = cpu;
  const memory = percentAlarm(
    percents.memory,
    itemThresholds.memory,
    (v) => `メモリ ${v.toFixed(1)}%`,
  );
  if (memory) alarms.Memory = memory;
  // Disks は map なので、最大使用率で判定してトップのキーに付ける。
  const disk = percentAlarm(
    percents.diskMax,
    itemThresholds.disk,
    (v) => `ディスク ${v.toFixed(1)}%`,
  );
  if (disk) alarms.Disks = disk;
  // Temp も map なので、最大温度（16件キャップを超えたセンサーも
  // 含む）で判定してトップのキーに付ける。温度は % ではなく℃。
  const temp = percentAlarm(
    percents.tempMax,
    itemThresholds.temp,
    (v) => `温度 ${Math.round(v)}℃`,
  );
  if (temp) alarms.Temp = temp;
  return alarms;
}

/**
 * alarmsForItems の結果を status の properties へ重ねる。alarm は
 * トップレベルのキーにだけ付き、map の要素・array の要素には
 * 付けない。important など既存のフィールドはそのまま残す
 * （alarm と important は同じ property に両方付き得る）。
 * 元のオブジェクトは書き換えず、対象キーが properties に無い
 * 警報は捨てる。
 */
export function applyAlarms(statusProperties, alarms) {
  const result = { ...statusProperties };
  for (const [key, alarm] of Object.entries(alarms ?? {})) {
    if (result[key]) {
      result[key] = { ...result[key], alarm };
    }
  }
  return result;
}

/**
 * description を組み立てる（status 本体に必須の一行説明）。
 * visible（{cpu, memory, disk}、省略時は全て true）は載せる項目の
 * 絞り込み。percents には有効な項目の値だけが入っているので、
 * 通常は絞り込みなしで組み立てる。温度は description に入れない。
 */
export function describeReport(percents, visible = null) {
  const show = (key) => !visible || visible[key] !== false;
  const parts = [];
  if (show("cpu") && percents.cpu !== undefined) parts.push(`CPU ${percents.cpu.toFixed(1)}%`);
  if (show("memory") && percents.memory !== undefined) {
    parts.push(`Mem ${percents.memory.toFixed(1)}%`);
  }
  if (show("disk") && percents.diskMax !== undefined) {
    parts.push(`Disk ${percents.diskMax.toFixed(1)}%`);
  }
  return parts.length > 0 ? parts.join(" / ") : "指標なし";
}
