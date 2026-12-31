// ネットワーク巡回。ouchi の台帳にあるネットワーク
// （GET /api/networks）のうち、巡回が有効化され CIDR が
// 設定されたものについて、範囲内のアドレスへ ping
// スイープし、応答のあったアドレスを探索かけら
// （インターフェースかけら）として報告する。2026-12-27 に
// 揮発エンティティ「アクティブIPアドレス」
// （PUT /api/networks/:id/active-ips）は廃止され、巡回報告は
// 探索かけらだけになった。消滅は管理しない: 毎回いま
// 応答したものだけを送る。
//
// 設計の線引き:
// - 有効化はネットワーク単位（2026-12-17）。pochi が networks
//   向け boolean プロパティ discovery（既定オフ）を宣言し、
//   管理画面のネットワーク右ペインでオンにしたネットワーク
//   だけ巡回する。値はレジストリ2層解決（指示層優先）で読み、
//   GET /api/networks の応答に含まれる instructionProperties /
//   pluginProperties から取る。未設定・オフ・不正値は巡回
//   しない。全体マスタースイッチは無い（2026-12-22 に廃止。
//   止めるのはネットワークごとの discovery をオフにする）。
// - 巡回周期は監視周期（60秒）とは別に5分。書き込みの
//   ttlSeconds は600秒（周期の2倍）で、pochi が止まれば
//   ouchi 側で stale になり NEW 表示が消える。
// - CIDR サイズによるスキップはしない（2026-12-17。明示的に
//   有効化したネットワークはサイズによらず巡回する）。解釈
//   できない CIDR だけスキップしてログに残す。/31 は両端、
//   /32 はその1件を対象にし、それ以外はネットワーク／
//   ブロードキャストアドレスを除く。アドレス列挙は生成器で
//   流し、大きな範囲でも全件をメモリに載せない。
// - ping は1回・待ち1秒、同時実行は32まで。
// - 応答IPのうち台帳に名寄せできていないものだけ、22/80/443
//   へ TCP 接続確認する（2026-12-31）。22 は SSH バナー
//   （"SSH-" で始まる）まで確認し、80/443 は接続可否だけ。
//   ログインは試みない。結果は既存のサービスかけら
//   （ip/port/tcp、scheme なし、route はインターフェース
//   かけらと同じ直接観測）として報告する。scheme を付けない
//   のは、接続可否だけでは HTTP/HTTPS と特定できないためで、
//   表示側がポートから SSH/HTTP/HTTPS を導出する。
// - MAC アドレスは、スイープ後に ARP テーブル（/proc/net/arp）
//   を読み、応答IPに一致する完全エントリがあればインターフェース
//   かけらに付ける。読めない・一致しない場合は付けない
//   （MAC なし報告は従来どおり）。
// - ping 自体が実行できない環境（権限なし等）では、その
//   ネットワークの書き込み自体をしない。空リストを書くと
//   前回の結果を消してしまうためで、「探索できなかった」と
//   「探索して何も無かった」を区別する。
// - スイープで応答したIPは、探索API（PUT
//   /api/projects/:id/discovery）へインターフェースのかけら
//   としても報告する。自分の実NICのネットワーク、ステータス
//   収集の TCP Listen ポート由来のサービスかけらと合わせて、
//   プロジェクトごとに全量置換する
//   （DiscoveryFragmentReporter）。観測経路 route はデバイスID
//   の列で、pochi が直接見たものは空（IDなし）。自分の管理IPに
//   一致する台帳デバイスが一意にあれば、そのIDを観測デバイス
//   とする。サービスは踏み台チェイン＋対象デバイスID。
// - 失敗（ouchi 到達不可・PUT 失敗）はログに残すだけで、
//   監視本体は止めない。
// - 探索かけらの PUT は pluginId 必須（送信元ごとにスロットが
//   分かれるため）。connect / tick で自分の pluginId を知る前は
//   書いても 400 になるので、巡回自体をスキップしてログに残す。
import { readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { effectiveRegistryValue } from "./files.js";
import { ownInterfaces } from "./initial-setup.js";

/** 巡回周期の既定値（秒）。監視周期とは別に長めに取る。 */
export const DISCOVERY_INTERVAL_SECONDS = 300;

/** 書き込みに付ける ttlSeconds（周期の2倍。1回欠けても stale にならない）。 */
export const DISCOVERY_TTL_SECONDS = 600;

/** ping スイープの同時実行数上限。 */
export const DISCOVERY_CONCURRENCY = 32;

/** ネットワークのレジストリで巡回有効化を読むキー。 */
export const DISCOVERY_REGISTRY_KEY = "pochi.discovery";

/**
 * 探索API（PUT /api/projects/:id/discovery）へのかけら報告の
 * ttlSeconds。巡回周期（5分）の2倍。
 * スロットはプロジェクト＋プラグインごとの全量置換で、
 * ネットワーク（自分の実NIC、巡回周期）・インターフェース
 * （巡回、5分周期）・サービス（収集、60秒周期）の3種を1つの
 * スロットに載せるため、直近の3種を保持して合わせて報告する
 * （片方の更新で他方を消さない）。
 */
export const FRAGMENT_TTL_SECONDS = 600;

/** かけら1種の上限（探索APIの契約）。 */
const FRAGMENT_MAX_PER_KIND = 4096;

/**
 * ネットワーク／インターフェースのかけらの保持期限（ms）。
 * 巡回で更新されなければ、ttl と同じ600秒で落とす（報告の
 * たびに古い観測を新鮮に見せない）。
 */
const INTERFACE_FRAGMENT_EXPIRY_MS = FRAGMENT_TTL_SECONDS * 1000;

/**
 * サービスのかけらの保持期限の既定（ms）。収集周期60秒の
 * 3周期分。収集が止まったデバイスのかけらはこれで落ちる。
 */
const SERVICE_FRAGMENT_EXPIRY_MS = 180 * 1000;

/**
 * ネットワークで巡回が有効化されているか。レジストリ2層解決
 * （指示層＞プラグイン層）で読み、boolean の保存形式 "1"
 * （ポータルが書く形）と "true" / true / 1 だけをオンとする。
 * 未設定・"0"・不正値はオフ（既定オフ）。
 */
export function isDiscoveryEnabled(network) {
  const value = effectiveRegistryValue(network, DISCOVERY_REGISTRY_KEY);
  return value === "1" || value === "true" || value === true || value === 1;
}

function ipv4ToInt(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

function intToIpv4(value) {
  return [24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) % 256).join(".");
}

/**
 * CIDR 文字列（"192.168.0.0/24"）を解釈する。戻り値は
 * {network: 整数, prefix} か、解釈できなければ null。
 * ホスト部にビットが立っていてもネットワークアドレスへ丸める。
 */
export function parseCidr(cidr) {
  if (typeof cidr !== "string") return null;
  const match = /^([0-9.]+)\/([0-9]{1,2})$/.exec(cidr.trim());
  if (!match) return null;
  const address = ipv4ToInt(match[1]);
  const prefix = Number(match[2]);
  if (address === null || prefix > 32) return null;
  const size = 2 ** (32 - prefix);
  return { network: Math.floor(address / size) * size, prefix };
}

/**
 * CIDR の探索対象アドレスを順に生成する。解釈できなければ
 * null を返し、呼び出し側がログに残してスキップする。サイズ
 * による制限はない（有効化したネットワークはそのまま巡回）。
 */
export function cidrAddresses(cidr) {
  const parsed = parseCidr(cidr);
  if (!parsed) return null;
  const size = 2 ** (32 - parsed.prefix);
  // /31 は両端が実アドレス、/32 はその1件。それ以外は
  // ネットワーク／ブロードキャストアドレスを除く。
  const [first, last] =
    parsed.prefix >= 31
      ? [parsed.network, parsed.network + size - 1]
      : [parsed.network + 1, parsed.network + size - 2];
  return (function* () {
    for (let value = first; value <= last; value += 1) {
      yield intToIpv4(value);
    }
  })();
}

/** CIDR の探索対象アドレス一覧（cidrAddresses の配列版）。 */
export function expandCidr(cidr) {
  const addresses = cidrAddresses(cidr);
  return addresses ? [...addresses] : null;
}

/** 簡易な同時実行プール。items は配列でも生成器でもよい。 */
async function runPool(items, size, worker) {
  const iterator = items[Symbol.iterator]();
  const runners = Array.from({ length: size }, async () => {
    for (;;) {
      const next = iterator.next();
      if (next.done) return;
      await worker(next.value);
    }
  });
  await Promise.all(runners);
}

/**
 * 1ネットワークを ping スイープし、応答のあったアドレスを
 * アドレス順で返す。ping が実行できない（unavailable）場合は
 * {unavailable: 理由} を返し、呼び出し側は書き込みをしない。
 */
export async function sweepNetwork(addresses, ping, { concurrency = DISCOVERY_CONCURRENCY } = {}) {
  const found = [];
  let unavailableReason = null;
  await runPool(addresses, concurrency, async (ip) => {
    if (unavailableReason) return;
    const result = await ping(ip, { count: 1, timeoutSeconds: 1 });
    if (result.kind === "unavailable") {
      unavailableReason = result.reason;
      return;
    }
    if (result.lossPercent < 100) found.push(ip);
  });
  if (unavailableReason) return { unavailable: unavailableReason };
  found.sort((a, b) => ipv4ToInt(a) - ipv4ToInt(b));
  return { addresses: found };
}

/** 未登録IPへ接続確認するポート（SSH/HTTP/HTTPS）。 */
export const PROBE_PORTS = [22, 80, 443];

/** TCP 接続確認の待ち上限（ms）。接続＋22のバナー確認込み。 */
export const PROBE_TIMEOUT_MS = 800;

/**
 * 1つの ip:port へ TCP 接続確認する。22 は接続後に SSH
 * バナー（"SSH-" で始まる行）が届いて初めて開いていると
 * みなす。80/443 は接続できた時点で開いている。ログインや
 * HTTP リクエストは送らない。失敗・タイムアウトは false。
 */
export function probeTcpPort(
  ip,
  port,
  { timeoutMs = PROBE_TIMEOUT_MS, expectSshBanner = port === 22 } = {},
) {
  return new Promise((resolve) => {
    let settled = false;
    const socket = createConnection({ host: ip, port });
    const finish = (open) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.on("error", () => finish(false));
    socket.on("connect", () => {
      if (!expectSshBanner) finish(true);
      // SSH はバナーを待つ（タイムアウトで false）。
    });
    if (expectSshBanner) {
      let received = "";
      socket.on("data", (chunk) => {
        received += chunk.toString("latin1");
        if (received.startsWith("SSH-")) finish(true);
        else if (received.length >= 4 || received.includes("\n")) finish(false);
      });
    }
  });
}

/**
 * 応答IPのうち registeredIps に無いものへ PROBE_PORTS を
 * 確認し、開いていた {ip, port} をアドレス・ポート順で返す。
 * 同時実行は ping スイープと同じ上限を流用する。
 */
export async function probeUnregisteredPorts(
  addresses,
  registeredIps,
  probe = probeTcpPort,
  { concurrency = DISCOVERY_CONCURRENCY } = {},
) {
  const targets = (addresses ?? []).filter((ip) => !registeredIps.has(ip));
  const tasks = targets.flatMap((ip) =>
    PROBE_PORTS.map((port) => ({ ip, port })),
  );
  const open = [];
  await runPool(tasks, concurrency, async ({ ip, port }) => {
    if (await probe(ip, port)) open.push({ ip, port });
  });
  open.sort(
    (a, b) => ipv4ToInt(a.ip) - ipv4ToInt(b.ip) || a.port - b.port,
  );
  return open;
}

const MAC_PATTERN = /^[0-9a-fA-F]{2}(?::[0-9a-fA-F]{2}){5}$/;

/**
 * /proc/net/arp の中身を IP -> MAC（小文字コロン形）の Map に
 * する。完全エントリ（Flags の 0x2）だけを採用し、未解決
 * （00:00:00:00:00:00）は落とす。
 */
export function parseArpTable(text) {
  const byIp = new Map();
  for (const line of String(text ?? "").split("\n").slice(1)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 4) continue;
    const [ip, , flags, mac] = fields;
    if (ipv4ToInt(ip) === null) continue;
    if ((Number.parseInt(flags, 16) & 0x2) === 0) continue;
    if (!MAC_PATTERN.test(mac)) continue;
    const normalized = mac.toLowerCase();
    if (normalized === "00:00:00:00:00:00") continue;
    byIp.set(ip, normalized);
  }
  return byIp;
}

/** ARP テーブルを読む。読めなければ空の Map（MAC なしで報告）。 */
export function readArpTable(path = "/proc/net/arp") {
  try {
    return parseArpTable(readFileSync(path, "utf8"));
  } catch {
    return new Map();
  }
}

function isValidProjectId(value) {
  return Number.isInteger(value) && value > 0;
}

/**
 * 探索APIへネットワーク／インターフェース／サービスのかけら
 * を報告する保持係。
 *
 * - ネットワーク: 自分の実NICのCIDR。全プロジェクトへ同じ
 *   一式を報告する（プラグインはプロジェクトに紐付かない）。
 * - インターフェース: 巡回で応答したIP。ネットワークごとに
 *   直近の結果を保持し、所属プロジェクトへ集約する。
 * - サービス: ステータス収集で取得した TCP Listen ポート。
 *   デバイスごとに直近の結果を保持し、所属プロジェクトへ
 *   集約する。IPはデバイスの管理IP、protocol は tcp。
 *   scheme は付けない: ポート番号だけでは HTTP/HTTPS とは
 *   特定できず（名前解決もしない決め）、推測で付けない。
 * - 観測経路 route はデバイスIDの列（末尾が観測デバイス、
 *   手前が踏み台チェイン）。pochi が直接見たものは空（IDなし）
 *   が原則で、自分の実NICアドレスが台帳デバイスの管理IPに
 *   一意に一致するプロジェクトでは、そのデバイスIDを観測
 *   デバイスとする（管理IP以外のアドレスでは同定しない）。
 *   サービスは踏み台ホップのデバイスID列＋対象デバイスID。
 *   ホップのデバイスIDが取れない経路は組み立てられないので、
 *   そのデバイスのサービスかけらは報告しない。
 * - 報告前にデバイス一覧で経路を検証し、管理IPの無い（＝
 *   管理IPから観測したと認められない）デバイスを含むかけらは
 *   落とす。デバイス一覧が取れない周期は報告自体を送らない
 *   （保持は続ける）。
 * - 報告はプロジェクトごとに1回で、直近の3種を合わせて
 *   全量置換する。以前報告したプロジェクトが空になったら
 *   空の報告を1回送ってスロットを消す。
 * - 保持期限を過ぎた観測は報告から落とす（ネットワーク／
 *   インターフェース600秒、サービスは収集周期の3倍が目安）。
 *   pochi 自体が止まれば ttlSeconds（600秒）で ouchi 側が
 *   stale にする。
 * - 失敗はログに残すだけで、監視・巡回は止めない。
 */
export class DiscoveryFragmentReporter {
  constructor({
    client,
    log,
    logError,
    ownInterfacesFn = () => ownInterfaces(),
    now = () => Date.now(),
    serviceExpiryMs = SERVICE_FRAGMENT_EXPIRY_MS,
  }) {
    this.client = client;
    this.log = log;
    this.logError = logError;
    this.ownInterfacesFn = ownInterfacesFn;
    this.now = now;
    this.serviceExpiryMs = serviceExpiryMs;
    // projectId -> {cidrs, updatedAtMs}（自分の実NIC）
    this.networksByProject = new Map();
    // networkId -> {projectId, addresses, updatedAtMs}
    this.interfacesByNetwork = new Map();
    // deviceId -> {projectId, ip, ports, jumpRoute, updatedAtMs}
    this.servicesByDevice = new Map();
    // networkId -> {projectId, entries: [{ip, port}], updatedAtMs}
    // （未登録IPへの接続確認で開いていたポート）
    this.probedByNetwork = new Map();
    // 空になったプロジェクトへ消去報告を送るための記録。
    this.reportedProjects = new Set();
    // 報告の直列化（巡回と収集が並行に flush しても混ざらない）。
    this.chain = Promise.resolve();
  }

  /**
   * 自分の実NICのネットワークを全プロジェクト分差し替える。
   * projectIds は現在のプロジェクト一覧で、消えた
   * プロジェクトの保持は落とす（空報告の対象には残す）。
   */
  updateOwnNetworks(projectIds) {
    let own = [];
    try {
      own = this.ownInterfacesFn() ?? [];
    } catch {
      own = [];
    }
    const cidrs = [
      ...new Set(
        own
          .map((iface) => iface?.cidr)
          .filter((cidr) => parseCidr(cidr ?? "") !== null),
      ),
    ].sort();
    const current = new Set();
    for (const projectId of projectIds ?? []) {
      if (!isValidProjectId(projectId)) continue;
      current.add(projectId);
      this.networksByProject.set(projectId, {
        cidrs,
        updatedAtMs: this.now(),
      });
    }
    for (const projectId of [...this.networksByProject.keys()]) {
      if (!current.has(projectId)) this.networksByProject.delete(projectId);
    }
  }

  /**
   * 巡回の結果をネットワーク単位で差し替える。addresses は
   * IP 文字列、または ARP で引けた MAC 付きの {ip, mac}。
   */
  updateInterfaces(network, addresses) {
    if (!network || !Number.isInteger(network.id)) return;
    if (!isValidProjectId(network.projectId)) return;
    const byIp = new Map();
    for (const entry of addresses ?? []) {
      const ip = typeof entry === "string" ? entry : entry?.ip;
      if (!ip || byIp.has(ip)) continue;
      const mac =
        typeof entry === "object" && MAC_PATTERN.test(entry?.mac ?? "")
          ? entry.mac.toLowerCase()
          : undefined;
      byIp.set(ip, mac ? { ip, mac } : { ip });
    }
    this.interfacesByNetwork.set(network.id, {
      projectId: network.projectId,
      addresses: [...byIp.values()],
      updatedAtMs: this.now(),
    });
  }

  /**
   * 巡回対象（有効化されたネットワーク）から外れたネットワーク
   * のかけらを落とす。ネットワーク一覧が取れた巡回でのみ呼ぶ。
   */
  retainInterfaceNetworks(networkIds) {
    for (const id of [...this.interfacesByNetwork.keys()]) {
      if (!networkIds.has(id)) this.interfacesByNetwork.delete(id);
    }
    for (const id of [...this.probedByNetwork.keys()]) {
      if (!networkIds.has(id)) this.probedByNetwork.delete(id);
    }
  }

  /**
   * 未登録IPへの接続確認で開いていたポートをネットワーク
   * 単位で差し替える。entries は {ip, port}（22/80/443）。
   * 報告時はインターフェースかけらと同じ直接観測の経路で、
   * scheme なしのサービスかけらになる。
   */
  updateProbedServices(network, entries) {
    if (!network || !Number.isInteger(network.id)) return;
    if (!isValidProjectId(network.projectId)) return;
    const seen = new Set();
    const kept = [];
    for (const entry of entries ?? []) {
      if (!entry || ipv4ToInt(entry.ip ?? "") === null) continue;
      if (!PROBE_PORTS.includes(entry.port)) continue;
      const key = `${entry.ip}|${entry.port}`;
      if (seen.has(key)) continue;
      seen.add(key);
      kept.push({ ip: entry.ip, port: entry.port });
    }
    this.probedByNetwork.set(network.id, {
      projectId: network.projectId,
      entries: kept,
      updatedAtMs: this.now(),
    });
  }

  /**
   * デバイスの TCP Listen ポートを差し替える。ports が null
   * （項目 hidden で収集を省いた）はそのデバイス分を消す。
   * undefined（不明）は直近を保持し、期限切れで落とす。
   */
  updateServices({ deviceId, projectId, ip, ports, jumpRoute }) {
    if (deviceId == null) return;
    if (ports === null) {
      this.servicesByDevice.delete(deviceId);
      return;
    }
    if (!Array.isArray(ports)) return;
    if (!isValidProjectId(projectId) || ipv4ToInt(ip ?? "") === null) {
      // プロジェクトが特定できない周期（レジストリ取得失敗等）は
      // 直近を保持し、期限切れで落とす。
      return;
    }
    this.servicesByDevice.set(deviceId, {
      projectId,
      ip,
      ports: [
        ...new Set(
          ports.filter(
            (port) => Number.isInteger(port) && port > 0 && port <= 65535,
          ),
        ),
      ].sort((a, b) => a - b),
      jumpRoute: Array.isArray(jumpRoute) ? jumpRoute : null,
      updatedAtMs: this.now(),
    });
  }

  /** 情報取得対象から外れたデバイスのサービスかけらを落とす。 */
  retainServiceDevices(deviceIds) {
    for (const id of [...this.servicesByDevice.keys()]) {
      if (!deviceIds.has(id)) this.servicesByDevice.delete(id);
    }
  }

  /**
   * プロジェクトごとの報告ペイロードを組み立てる（期限切れは
   * 落とす）。devices は台帳のデバイス一覧（管理IP付き）で、
   * 経路のデバイスが同一プロジェクトで管理IPを持つことの
   * 検証と、pochi 自身の同定に使う。devices が null の場合は
   * 検証できないため何も組み立てない（null を返す）。
   */
  buildReports(devices) {
    if (!Array.isArray(devices)) return null;
    const nowMs = this.now();
    let own = [];
    try {
      own = this.ownInterfacesFn() ?? [];
    } catch {
      own = [];
    }
    const ownAddresses = new Set(
      own.map((iface) => iface?.address).filter(Boolean),
    );
    // 管理IPのあるデバイスだけが経路の要素になれる。
    const managementIpByDevice = new Map();
    const deviceById = new Map();
    for (const device of devices) {
      if (!device || !Number.isInteger(device.id)) continue;
      deviceById.set(device.id, device);
      const management = (device.interfaces ?? []).find(
        (iface) => iface?.id === device.managementInterfaceId,
      );
      if (management?.ip && ipv4ToInt(management.ip) !== null) {
        managementIpByDevice.set(device.id, management.ip);
      }
    }
    const routeDeviceValid = (projectId, deviceId) =>
      managementIpByDevice.has(deviceId) &&
      deviceById.get(deviceId)?.projectId === projectId;
    // pochi 自身の同定: 自分の実NICアドレスが管理IPに一致する
    // デバイスがプロジェクト内に一意にある場合だけ。
    const selfDeviceByProject = new Map();
    const selfCandidates = new Map();
    for (const [deviceId, ip] of managementIpByDevice) {
      if (!ownAddresses.has(ip)) continue;
      const projectId = deviceById.get(deviceId).projectId;
      const list = selfCandidates.get(projectId) ?? [];
      list.push(deviceId);
      selfCandidates.set(projectId, list);
    }
    for (const [projectId, list] of selfCandidates) {
      if (list.length === 1) selfDeviceByProject.set(projectId, list[0]);
    }
    const directRoute = (projectId) => {
      const selfId = selfDeviceByProject.get(projectId);
      return selfId ? [selfId] : [];
    };

    const byProject = new Map();
    const slotFor = (projectId) => {
      let slot = byProject.get(projectId);
      if (!slot) {
        slot = {
          networks: new Map(),
          interfaces: new Map(),
          services: new Map(),
        };
        byProject.set(projectId, slot);
      }
      return slot;
    };
    for (const [projectId, entry] of [...this.networksByProject]) {
      if (nowMs - entry.updatedAtMs > INTERFACE_FRAGMENT_EXPIRY_MS) {
        this.networksByProject.delete(projectId);
        continue;
      }
      if (entry.cidrs.length === 0) continue;
      const route = directRoute(projectId);
      const slot = slotFor(projectId);
      for (const cidr of entry.cidrs) {
        slot.networks.set(`${route.join(">")}|${cidr}`, {
          cidr,
          route: [...route],
        });
      }
    }
    for (const [networkId, entry] of [...this.interfacesByNetwork]) {
      if (nowMs - entry.updatedAtMs > INTERFACE_FRAGMENT_EXPIRY_MS) {
        this.interfacesByNetwork.delete(networkId);
        continue;
      }
      const route = directRoute(entry.projectId);
      const slot = slotFor(entry.projectId);
      for (const address of entry.addresses) {
        const fragment = { ip: address.ip, route: [...route] };
        if (address.mac) fragment.mac = address.mac;
        slot.interfaces.set(`${route.join(">")}|${address.ip}`, fragment);
      }
    }
    for (const [networkId, entry] of [...this.probedByNetwork]) {
      if (nowMs - entry.updatedAtMs > INTERFACE_FRAGMENT_EXPIRY_MS) {
        this.probedByNetwork.delete(networkId);
        continue;
      }
      const route = directRoute(entry.projectId);
      const slot = slotFor(entry.projectId);
      for (const probed of entry.entries) {
        slot.services.set(
          `${route.join(">")}|${probed.ip}|${probed.port}|tcp`,
          {
            ip: probed.ip,
            port: probed.port,
            protocol: "tcp",
            route: [...route],
          },
        );
      }
    }
    for (const [deviceId, entry] of [...this.servicesByDevice]) {
      if (nowMs - entry.updatedAtMs > this.serviceExpiryMs) {
        this.servicesByDevice.delete(deviceId);
        continue;
      }
      // 経路は踏み台ホップのデバイスID列＋対象デバイスID。
      // ホップのIDが欠ける・管理IPが無い経路は組み立てない。
      const hops = entry.jumpRoute ?? [];
      const hopIds = hops.map((hop) => hop?.deviceId);
      if (
        hopIds.some((id) => !Number.isInteger(id) || id <= 0) ||
        !routeDeviceValid(entry.projectId, deviceId) ||
        hopIds.some((id) => !routeDeviceValid(entry.projectId, id))
      ) {
        continue;
      }
      const route = [...hopIds, deviceId];
      if (new Set(route).size !== route.length) continue;
      const slot = slotFor(entry.projectId);
      for (const port of entry.ports) {
        slot.services.set(`${route.join(">")}|${entry.ip}|${port}|tcp`, {
          ip: entry.ip,
          port,
          protocol: "tcp",
          route: [...route],
        });
      }
    }
    const reports = new Map();
    for (const [projectId, slot] of byProject) {
      reports.set(projectId, {
        ttlSeconds: FRAGMENT_TTL_SECONDS,
        networks: [...slot.networks.values()]
          .sort((a, b) => a.cidr.localeCompare(b.cidr))
          .slice(0, FRAGMENT_MAX_PER_KIND),
        interfaces: [...slot.interfaces.values()]
          .sort((a, b) => ipv4ToInt(a.ip) - ipv4ToInt(b.ip))
          .slice(0, FRAGMENT_MAX_PER_KIND),
        services: [...slot.services.values()]
          .sort(
            (a, b) =>
              ipv4ToInt(a.ip) - ipv4ToInt(b.ip) || a.port - b.port,
          )
          .slice(0, FRAGMENT_MAX_PER_KIND),
      });
    }
    return reports;
  }

  /**
   * 直近の3種をプロジェクトごとに報告する。pluginId 未判明・
   * クライアント未対応の間は送らない（保持は続ける）。
   * 例外は外へ出さない。
   */
  flush() {
    this.chain = this.chain.then(() => this.flushOnce());
    return this.chain;
  }

  async flushOnce() {
    if (
      !this.client?.pluginId ||
      typeof this.client.reportDiscovery !== "function"
    ) {
      return;
    }
    // 経路のデバイスIDは台帳で検証してから送る。デバイス一覧が
    // 取れない周期は送らない（保持は続け、次周期に再送する）。
    let devices = null;
    if (typeof this.client.fetchDevices === "function") {
      try {
        devices = await this.client.fetchDevices();
      } catch {
        devices = null;
      }
    }
    const reports = this.buildReports(devices);
    if (!reports) {
      return;
    }
    // 以前報告して空になったプロジェクトは、空の報告で消す。
    for (const projectId of this.reportedProjects) {
      if (!reports.has(projectId)) {
        reports.set(projectId, {
          ttlSeconds: FRAGMENT_TTL_SECONDS,
          networks: [],
          interfaces: [],
          services: [],
        });
      }
    }
    for (const [projectId, report] of reports) {
      try {
        const response = await this.client.reportDiscovery(projectId, report);
        if (!response?.ok) {
          this.logError(
            `探索かけらの報告に失敗しました (project ${projectId}): HTTP ${response?.status}`,
          );
          continue;
        }
        if (
          report.networks.length === 0 &&
          report.interfaces.length === 0 &&
          report.services.length === 0
        ) {
          this.reportedProjects.delete(projectId);
        } else {
          this.reportedProjects.add(projectId);
        }
        this.log(
          `探索かけらを報告しました (project ${projectId}): ネットワーク ${report.networks.length} 件 / インターフェース ${report.interfaces.length} 件 / サービス ${report.services.length} 件`,
        );
      } catch (error) {
        this.logError(
          `探索かけらの報告に失敗しました (project ${projectId}): ${error instanceof Error ? error.message : error}`,
        );
      }
    }
  }
}

/**
 * 巡回を1回行う: ネットワーク一覧を取得し、巡回が有効化され
 * CIDR のあるものごとにスイープして探索かけらへ保持する。
 * 有効化されていないネットワークは対象外（スキップ数にも
 * 数えない）。個々の失敗はログに残して次へ進み、例外は外へ
 * 出さない。戻り値は
 * {networks: スイープできた件数, skipped: スキップした件数}。
 */
export async function runDiscovery({ client, ping, log, logError, fragments, arpTableFn = readArpTable, probe = probeTcpPort }) {
  if (!client.pluginId) {
    log(
      "ネットワーク巡回: 自分の pluginId が未判明のためスキップします（探索かけらの書き込みには pluginId が必須です）",
    );
    return { networks: 0, skipped: 1 };
  }
  let networks;
  try {
    networks = await client.fetchNetworks();
  } catch (error) {
    logError(
      `ネットワーク巡回: ネットワーク一覧の取得に失敗しました: ${error instanceof Error ? error.message : error}`,
    );
    return { networks: 0, skipped: 0 };
  }
  // 巡回対象から外れたネットワークのインターフェースかけらは
  // 落とす（一覧が取れた巡回でのみ。取得失敗時は直近を保持）。
  if (fragments) {
    // 自分の実NICのネットワークは全プロジェクトへ報告する。
    // プロジェクト一覧が取れない場合は保持を更新しない
    // （直近を期限切れまで残す）。
    if (typeof client.fetchProjects === "function") {
      try {
        const projects = await client.fetchProjects();
        if (Array.isArray(projects)) {
          fragments.updateOwnNetworks(
            projects.map((project) => project?.id),
          );
        }
      } catch {
        // 保持を更新しないだけ。巡回は続ける。
      }
    }
    const enabledIds = new Set(
      (Array.isArray(networks) ? networks : [])
        .filter(
          (network) =>
            network && Number.isInteger(network.id) && isDiscoveryEnabled(network),
        )
        .map((network) => network.id),
    );
    fragments.retainInterfaceNetworks(enabledIds);
  }
  let written = 0;
  let skipped = 0;
  // 同じ CIDR のネットワークが複数プロジェクトにあっても、
  // スイープは1回だけ行い結果を共有する（書き込みは
  // ネットワークごと）。
  const sweepByCidr = new Map();
  // 未登録判定用の台帳デバイス一覧は巡回で1回だけ取る。
  // 取れない周期は接続確認をしない（登録済みへ接続確認を
  // しない約束を守れないため。直近の結果は期限まで保持）。
  let devicesForProbe; // undefined=未取得、null=取得失敗
  const registeredIpsFor = async (projectId) => {
    if (devicesForProbe === undefined) {
      try {
        devicesForProbe =
          typeof client.fetchDevices === "function"
            ? await client.fetchDevices()
            : null;
      } catch {
        devicesForProbe = null;
      }
      if (!Array.isArray(devicesForProbe)) {
        devicesForProbe = null;
        log(
          "ネットワーク巡回: デバイス一覧が取れないため、未登録IPへの接続確認をスキップします",
        );
      }
    }
    if (!devicesForProbe) return null;
    const ips = new Set();
    for (const device of devicesForProbe) {
      if (device?.projectId !== projectId) continue;
      for (const iface of device.interfaces ?? []) {
        if (iface?.ip) ips.add(iface.ip);
      }
    }
    return ips;
  };
  const probeByNetworkKey = new Map();
  for (const network of Array.isArray(networks) ? networks : []) {
    if (!network || !Number.isInteger(network.id) || !network.cidr) continue;
    if (!isDiscoveryEnabled(network)) continue;
    const label = network.name ? `${network.name} (${network.cidr})` : network.cidr;
    const addresses = cidrAddresses(network.cidr);
    if (!addresses) {
      skipped += 1;
      log(
        `ネットワーク巡回: ${label} は CIDR を解釈できないためスキップします`,
      );
      continue;
    }
    let sweep = sweepByCidr.get(network.cidr);
    if (!sweep) {
      sweep = await sweepNetwork(addresses, ping);
      sweepByCidr.set(network.cidr, sweep);
    }
    if (sweep.unavailable) {
      skipped += 1;
      logError(`ネットワーク巡回: ${label} を探索できません: ${sweep.unavailable}`);
      continue;
    }
    // 応答IPはインターフェースのかけらとして保持する。
    // スイープ直後の ARP テーブルで引けた MAC を付ける。
    // 名寄せできていないIPだけ 22/80/443 の接続確認もする。
    if (fragments) {
      const registeredIps = await registeredIpsFor(network.projectId);
      if (registeredIps) {
        const probeKey = `${network.cidr}|${network.projectId}`;
        let probed = probeByNetworkKey.get(probeKey);
        if (!probed) {
          probed = await probeUnregisteredPorts(
            sweep.addresses,
            registeredIps,
            probe,
          );
          probeByNetworkKey.set(probeKey, probed);
        }
        fragments.updateProbedServices(network, probed);
        if (probed.length > 0) {
          log(
            `ネットワーク巡回: ${label} で未登録IPの開いているポートを ${probed.length} 件観測しました`,
          );
        }
      }
      let arp = new Map();
      try {
        arp = arpTableFn() ?? new Map();
      } catch {
        arp = new Map();
      }
      fragments.updateInterfaces(
        network,
        sweep.addresses.map((ip) =>
          arp.has(ip) ? { ip, mac: arp.get(ip) } : ip,
        ),
      );
    }
    written += 1;
    log(
      `ネットワーク巡回: ${label} で ${sweep.addresses.length} 件の応答を観測しました`,
    );
  }
  // 直近のサービスかけらと合わせてプロジェクトごとに報告する。
  if (fragments) await fragments.flush();
  return { networks: written, skipped };
}
