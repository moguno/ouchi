// SSH で収集した値の組から、ouchi の構造化 properties
// （2026-12-05 設計）を作る。純粋関数のみ（項目定義は
// items.js から読む）。
import { COLLECTION_ITEMS } from "./items.js";
import { packageUpdatesItems } from "./updates.js";

const ITEM_BY_NAME = new Map(COLLECTION_ITEMS.map((item) => [item.name, item]));

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

/**
 * 文字列系プロパティ（short-string / long-string）を作る。ouchi の上限
 * （100文字）に合わせて切り詰め、空文字列なら null（キーごと省く印）。
 * long-string は short-string と同ルールで、表示だけ最大2行に折り返される。
 * 長いと分かっている事実（OS 名・カーネル版数・CPU 型番）に使う。
 */
export function stringProperty(value, icon, type = "short-string") {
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
 * 物理 NIC 1件分の表示文字列を作る。up なら速度と duplex
 * （例: "1000 Mbps / full"）。速度が不明（sysfs の speed が -1 や
 * 読めない場合）なら速度を出さず "up"（duplex だけ分かれば
 * "up / full"）。duplex が unknown・不明なら省く。up 以外
 * （down / unknown / dormant 等）は operstate そのままで、速度は
 * 出さない（down でも sysfs が速度を返すことがあるため）。
 */
function nicValueText(entry) {
  const operstate =
    typeof entry?.operstate === "string" ? entry.operstate.trim().toLowerCase() : "";
  if (operstate !== "up") return operstate || "unknown";
  const duplex =
    entry?.duplex === "full" || entry?.duplex === "half" ? entry.duplex : null;
  const speed =
    Number.isInteger(entry?.speedMbps) && entry.speedMbps > 0
      ? `${entry.speedMbps} Mbps`
      : "up";
  return duplex ? `${speed} / ${duplex}` : speed;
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
 * ファンの読み取り値 [{label, rpm}]。温度は上限（100℃）のある
 * ラベル付き範囲の並びなので range-map-int で出し、ファンは
 * 上限の無い RPM なので map のまま。センサーが無い
 * 機種では渡されない（キーごと省く）。
 * topCpu / topMemory はプロセス Top3 [{name, percent}]（名前で
 * 合算済み、値の降順）。上限100%のラベル付き範囲の並びなので
 * range-map-double で出す。材料が無い機種では渡されない
 * （キーごと省く）。
 * nics は物理 NIC の読み取り値 [{name, operstate, speedMbps?,
 * duplex?}]。インターフェース名で引く map で、値は表示文字列
 * （up なら「1000 Mbps / full」、down なら「down」等）。表示のみで
 * 警報には参加させない。物理 NIC が無い機種では渡されない
 * （キーごと省く）。
 * tcpPorts / udpPorts は開いているポート番号の配列（lo 向け
 * バインド除外・重複統合済み）。番号だけを昇順に short-array で
 * 出す（名前解決はしない。要素は short-string、各32文字まで）。
 * 表示のみで警報には参加させない。0件ではキーごと省く。
 * iowait は CPU 時間のうち I/O 完了待ちの割合 %（CPU と
 * 同じ区間の差分から出した値）。差分が取れない場合は
 * 渡されない（キーごと省く）。
 * updates はパッケージアップデートチェックの結果
 * （src/updates.js の parseUpdatesSection）。対象ディストリ
 * （Debian 系・RHEL 系・Arch 系・OpenWrt）だけ渡され、「Package updates」
 * map 1項目に件数（数値型）・再起動要否（文字列）・
 * キャッシュ鮮度（何日前の数値型）をラベル付きの行として
 * 並べる。警告は要素警報として該当行にだけ付く
 * （セキュリティ更新あり・再起動要・キャッシュ1週間以上
 * 未更新。src/updates.js の packageUpdatesItems）。nowMs は
 * 鮮度の経過判定に使う現在時刻（省略時は組み立て時点）。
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
    swapTotalBytes,
    swapFreeBytes,
    disks,
    temps,
    fans,
    nics,
    tcpPorts,
    udpPorts,
    updates,
    nowMs,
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
    // 表示は GB 単位の小数1桁（range-double）。警報判定と
    // description は従来どおり使用率 %（percents.memory）で、
    // 表示単位の変更には引きずられない。総量が小さくて max が
    // 0.0 に丸まる場合は、契約（max は0より大）に合わないので
    // キーごと省く（Disks の要素と同じ扱い）。
    const max = Math.round((memTotalBytes / GIB) * 10) / 10;
    if (max > 0) {
      properties.Memory = {
        type: "range-double",
        current: Math.round((used / GIB) * 10) / 10,
        max,
        unit: "GB",
      };
    }
    percents.memory = (used / memTotalBytes) * 100;
  }

  // Swap は Memory の直後。形は Memory と同じ GB 単位・小数1桁の
  // range-double（使用量 = SwapTotal − SwapFree）。スワップ総量が
  // 0 の機器では項目自体を出さない。警報判定は使用率 %
  // （percents.swap）で、description には含めない。総量が小さくて
  // max が 0.0 に丸まる場合は Memory と同じくキーごと省く。
  if (
    on("Swap") &&
    Number.isFinite(swapTotalBytes) &&
    Number.isFinite(swapFreeBytes) &&
    swapTotalBytes > 0
  ) {
    const used = Math.max(0, swapTotalBytes - swapFreeBytes);
    const max = Math.round((swapTotalBytes / GIB) * 10) / 10;
    if (max > 0) {
      properties.Swap = {
        type: "range-double",
        current: Math.round((used / GIB) * 10) / 10,
        max,
        unit: "GB",
      };
    }
    percents.swap = (used / swapTotalBytes) * 100;
  }

  // ouchi のコレクションは最大16件。大きい順に残す（表示順＝この順）。
  // Disks はマウントポイントをラベルにした上限付き範囲の並びなので
  // range-map-int（2026-12-13 新設。折りたたみ時は要素ゲージが
  // 横に並び、要素ごとに警報を付けられる）。ラベルは契約上限の
  // 64文字で切り詰める（超えると報告全体が 400 になるため）。
  // 要素警報の材料として、要素と同順の使用率を percents.diskElements
  // にも入れる（しきい値判定は alarmsForItems 側）。
  const sorted = [...(disks ?? [])].sort((a, b) => b.sizeBytes - a.sizeBytes);
  const kept = sorted.slice(0, 16);
  if (on("Disks") && kept.length > 0) {
    const value = [];
    const elements = [];
    for (const disk of kept) {
      const label = `${disk.mountpoint ?? ""}`.trim().slice(0, 64);
      if (!label) continue;
      // 1 GiB 未満（OpenWrt の /overlay 等）は GB 整数に丸めると
      // max が 0 になって要素ごと消えるため、MB 整数で出す。
      // それ以上は従来どおり GB 整数。MB でも 0 に丸まる極小
      // サイズだけ省く（契約上 max は 0 より大）。
      const small = disk.sizeBytes < GIB;
      const divisor = small ? MIB : GIB;
      const max = Math.round(disk.sizeBytes / divisor);
      if (max <= 0) continue;
      value.push({
        label,
        current: Math.round(disk.usedBytes / divisor),
        max,
        unit: small ? "MB" : "GB",
      });
      elements.push({ label, percent: disk.percent });
    }
    if (value.length > 0) {
      properties.Disks = { type: "range-map-int", value };
      percents.diskMax = Math.max(...kept.map((d) => d.percent));
      percents.diskElements = elements;
    }
  }

  // 温度・ファンは稼働系なので Disks の後ろ（静的情報の前）に付ける。
  // 温度は上限100℃のラベル付き範囲の並びなので range-map-int
  // （要素に icon は付けられない契約）、ファンは上限が無いので
  // センサーラベルで引く map のまま。どちらも上限16件・先着順で、
  // 同名ラベルは最初の値を残す。温度の値は℃の整数に丸め、最大値は
  // 警報判定用に percents.tempMax へ入れる（16件に収まらなかった分
  // も判定には使う）。要素警報の材料として、要素と同順の温度を
  // percents.tempElements にも入れる。
  if (on("Temp") && Array.isArray(temps)) {
    const value = [];
    const elements = [];
    const seen = new Set();
    let tempMax;
    for (const entry of temps) {
      const label = typeof entry?.label === "string" ? entry.label.trim() : "";
      if (!label || !Number.isFinite(entry?.celsius)) continue;
      const celsius = Math.round(entry.celsius);
      if (tempMax === undefined || celsius > tempMax) tempMax = celsius;
      if (seen.has(label) || value.length >= 16) continue;
      seen.add(label);
      const shortLabel = label.slice(0, 64);
      value.push({ label: shortLabel, current: celsius, max: 100, unit: "℃" });
      elements.push({ label: shortLabel, celsius });
    }
    if (value.length > 0) {
      properties.Temp = { type: "range-map-int", value };
      percents.tempMax = tempMax;
      percents.tempElements = elements;
    }
  }

  // ファンは回転数（RPM）の int。0 RPM（停止中）も事実として含める。
  // range-map は max（0より大）が必須で、ファンには自然な上限が
  // 無いため map のまま残す。ファンは警報対象にしない（0 RPM が
  // 正常な機種もあるため）。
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

  // 物理 NIC は Fans の後ろ。インターフェース名で引く map（上限16件、
  // 先着順。同名は最初の値を残す）で、値は表示文字列（nicValueText）。
  // 表示のみで警報には参加させない（percents には入れない）。
  if (on("NIC") && Array.isArray(nics)) {
    const items = {};
    for (const entry of nics) {
      const name = typeof entry?.name === "string" ? entry.name.trim() : "";
      if (!name || Object.hasOwn(items, name) || Object.keys(items).length >= 16) continue;
      const property = stringProperty(nicValueText(entry), "iconify:mdi:ethernet");
      if (property) items[name] = property;
    }
    if (Object.keys(items).length > 0) {
      properties.NIC = { type: "map", items };
    }
  }

  // プロセス Top3 は NIC の後ろ（SSH 経路のみ）。名前（comm）で
  // 合算済みの [{name, percent}] を、プロセス名をラベルにした
  // range-map-double にする（値はマシン全体に対する割合 %、
  // 上限100）。稼働系の参考情報なので警報には参加させない
  // （percents には入れない。要素警報も付けない）。
  for (const [key, list] of [
    ["Top CPU", topCpu],
    ["Top Memory", topMemory],
  ]) {
    if (!on(key) || !Array.isArray(list)) continue;
    const value = [];
    const seen = new Set();
    for (const entry of list) {
      const name = typeof entry?.name === "string" ? entry.name.trim() : "";
      if (!name || !Number.isFinite(entry?.percent) || entry.percent <= 0) continue;
      if (seen.has(name) || value.length >= 3) continue;
      seen.add(name);
      value.push({
        label: name.slice(0, 64),
        current: Math.round(entry.percent * 10) / 10,
        max: 100,
        unit: "%",
      });
    }
    if (value.length > 0) properties[key] = { type: "range-map-double", value };
  }

  // 開いているポートは Top 系の後ろ（ステータスの最後）。番号だけを
  // 昇順の short-array（上限16件、超えたら小さい順に16件まで）で
  // 出す。表示のみで警報には参加させない（percents には入れない）。
  // 0件ではキーごと省く。
  for (const [key, list] of [
    ["TCP ports", tcpPorts],
    ["UDP ports", udpPorts],
  ]) {
    if (!on(key) || !Array.isArray(list)) continue;
    const ports = [
      ...new Set(
        list.filter((port) => Number.isInteger(port) && port > 0 && port <= 65535),
      ),
    ]
      .sort((a, b) => a - b)
      .slice(0, 16);
    if (ports.length === 0) continue;
    properties[key] = {
      type: "short-array",
      value: ports.map((port) => ({ type: "short-string", value: `${port}` })),
    };
  }

  // パッケージ更新はポートの後ろ。「Package updates」map
  // 1項目に件数・再起動要否・キャッシュ鮮度をラベル付きの
  // 行として並べ、警告は要素警報として該当行にだけ付ける
  // （トップレベル alarm は付けない）。値は型付きスカラーで、
  // 件数とキャッシュ鮮度は数値型（int）、再起動要否は
  // short-string（src/updates.js の packageUpdatesItems）。
  if (on("Package updates") && updates) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    const items = packageUpdatesItems(updates, now);
    if (items && Object.keys(items).length > 0) {
      properties["Package updates"] = { type: "map", items };
    }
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
  // 機種名は名前系なので long-string、ホスト名は識別子なので short-string。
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

  // 探索APIのサービスのかけら用に、表示上限（16件）で切る前の
  // TCP Listen ポート一覧も返す。項目が hidden（収集自体を省く）
  // または材料が無い場合は null（不明）で、0件（空配列）と区別する。
  const collectedTcpPorts =
    on("TCP ports") && Array.isArray(tcpPorts)
      ? [
          ...new Set(
            tcpPorts.filter(
              (port) => Number.isInteger(port) && port > 0 && port <= 65535,
            ),
          ),
        ].sort((a, b) => a - b)
      : null;
  return { properties, percents, tcpPorts: collectedTcpPorts };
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
 * 行き先はキーで固定（設定で動かせない）。送る／送らないは
 * 収集側（display「なし」で enabled から外す）で決まるので、
 * ここでは落とさない。ステータス項目で重要フラグがオンの
 * ものには property へ important: true を付ける（カード表示用。
 * spec には付けない）。
 */
export function splitProperties(properties) {
  const statusProperties = {};
  const specProperties = {};
  for (const [key, value] of Object.entries(properties ?? {})) {
    if (SPEC_PROPERTY_KEYS.has(key)) {
      specProperties[key] = value;
    } else if (ITEM_BY_NAME.get(key)?.defaultImportant) {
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
 * 判定から外れる。ファン・NIC・IOWait・Top 系・ポートは警報対象にしない。
 * Package updates の警告は要素警報として組み立て時に付くので、
 * ここでは扱わない（src/updates.js）。
 * itemThresholds は {cpu, memory, swap, disk, temp} → {warn, err} | null。
 * 戻り値はプロパティキー → alarm の対応（警報が無いキーは含まない）。
 */
function percentAlarm(value, threshold, format) {
  if (typeof value !== "number" || !Number.isFinite(value) || !threshold) {
    return null;
  }
  const level =
    value >= threshold.err ? "err" : value >= threshold.warn ? "warning" : null;
  if (!level) return null;
  return { level, message: format(value).slice(0, 100) };
}

export function alarmsForItems(percents, itemThresholds = {}) {
  const alarms = {};
  const cpu = percentAlarm(percents.cpu, itemThresholds.cpu, (v) => `CPU ${v.toFixed(1)}%`);
  if (cpu) alarms.CPU = cpu;
  const memory = percentAlarm(
    percents.memory,
    itemThresholds.memory,
    (v) => `メモリ ${v.toFixed(1)}%`,
  );
  if (memory) alarms.Memory = memory;
  const swap = percentAlarm(
    percents.swap,
    itemThresholds.swap,
    (v) => `スワップ ${v.toFixed(1)}%`,
  );
  if (swap) alarms.Swap = swap;
  // Disks は最大使用率で判定してトップのキーに付ける（要素ごとの
  // 警報は elementAlarmsForItems が別に決める）。
  const disk = percentAlarm(
    percents.diskMax,
    itemThresholds.disk,
    (v) => `ディスク ${v.toFixed(1)}%`,
  );
  if (disk) alarms.Disks = disk;
  // Temp は最大温度（16件キャップを超えたセンサーも含む）で判定して
  // トップのキーに付ける。温度は % ではなく℃。
  const temp = percentAlarm(
    percents.tempMax,
    itemThresholds.temp,
    (v) => `温度 ${Math.round(v)}℃`,
  );
  if (temp) alarms.Temp = temp;
  return alarms;
}

/**
 * range-map の要素ごとの警報を決める（2026-12-13 の要素警報への
 * 追随）。Disks はディスクごと、Temp はセンサーごとに、トップ
 * レベルと同じデバイス単位しきい値で判定する。戻り値は
 * プロパティキー → 要素と同順の (alarm | null) 配列の対応
 * （警報が1つも無いキーは含まない）。メッセージにはラベルを
 * 含める（最悪の要素がキーの代表として吹き出しに出るため）。
 * トップレベルの警報（alarmsForItems）は従来どおり最悪値で付く。
 */
export function elementAlarmsForItems(percents, itemThresholds = {}) {
  const elementAlarms = {};
  const diskAlarms = (percents.diskElements ?? []).map((element) =>
    percentAlarm(
      element.percent,
      itemThresholds.disk,
      (v) => `ディスク ${element.label} ${v.toFixed(1)}%`,
    ),
  );
  if (diskAlarms.some(Boolean)) elementAlarms.Disks = diskAlarms;
  const tempAlarms = (percents.tempElements ?? []).map((element) =>
    percentAlarm(
      element.celsius,
      itemThresholds.temp,
      (v) => `温度 ${element.label} ${Math.round(v)}℃`,
    ),
  );
  if (tempAlarms.some(Boolean)) elementAlarms.Temp = tempAlarms;
  return elementAlarms;
}

/**
 * alarmsForItems / elementAlarmsForItems の結果を status の
 * properties へ重ねる。alarm はトップレベルのキーに付き、
 * range-map の要素にも要素警報が付く（array の要素警報は
 * 組み立て時に付いているので、ここでは触らない）。important など
 * 既存のフィールドはそのまま
 * 残す（alarm と important は同じ property に両方付き得る）。
 * 元のオブジェクトは書き換えず、対象キーが properties に無い
 * 警報は捨てる。
 */
export function applyAlarms(statusProperties, alarms, elementAlarms = null) {
  const result = { ...statusProperties };
  for (const [key, alarm] of Object.entries(alarms ?? {})) {
    if (result[key]) {
      result[key] = { ...result[key], alarm };
    }
  }
  for (const [key, list] of Object.entries(elementAlarms ?? {})) {
    const property = result[key];
    if (!property || !Array.isArray(property.value)) continue;
    result[key] = {
      ...property,
      value: property.value.map((element, index) =>
        list[index] ? { ...element, alarm: list[index] } : element,
      ),
    };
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
