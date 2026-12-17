// ネットワーク巡回（アクティブIP探索）。ouchi の台帳にある
// ネットワーク（GET /api/networks）のうち、巡回が有効化され
// CIDR が設定されたものについて、範囲内のアドレスへ ping
// スイープし、応答のあったアドレスのリストを揮発エンティティ
// 「アクティブIPアドレス」（PUT /api/networks/:id/active-ips）
// へ全量置換で書き込む。消滅は管理しない: 毎回いま応答した
// ものだけを送り、台帳に無いアドレスの出現（ドリフト）は
// ouchi 側が assigned で判定する。
//
// 設計の線引き:
// - 有効化はネットワーク単位（2026-12-17）。pochi が networks
//   向け boolean プロパティ discovery（既定オフ）を宣言し、
//   管理画面のネットワーク右ペインでオンにしたネットワーク
//   だけ巡回する。値はレジストリ2層解決（指示層優先）で読み、
//   GET /api/networks の応答に含まれる instructionProperties /
//   pluginProperties から取る。未設定・オフ・不正値は巡回
//   しない。設定タブの全体オン/オフはマスタースイッチで、
//   両方オンのネットワークだけ回る（main.js が全体オフで
//   巡回自体を始めない）。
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
// - MAC アドレスは付けない。pochi は bridge ネットワークの
//   コンテナで動き、LAN の ARP テーブルは見えない（見えるのは
//   コンテナ側ネットワークの分だけ）ため、取れる範囲で付ける
//   と誤った対応付けになりかねない。MAC が要る場合は LAN に
//   直接居る探索プラグインの仕事とする。
// - ping 自体が実行できない環境（権限なし等）では、その
//   ネットワークの書き込み自体をしない。空リストを書くと
//   前回の結果を消してしまうためで、「探索できなかった」と
//   「探索して何も無かった」を区別する。
// - 失敗（ouchi 到達不可・PUT 失敗）はログに残すだけで、
//   監視本体は止めない。
// - active-ips の PUT は pluginId 必須（送信元ごとにスロットが
//   分かれるため）。connect / tick で自分の pluginId を知る前は
//   書いても 400 になるので、巡回自体をスキップしてログに残す。
import { effectiveRegistryValue } from "./files.js";

/** 巡回周期の既定値（秒）。監視周期とは別に長めに取る。 */
export const DISCOVERY_INTERVAL_SECONDS = 300;

/** 書き込みに付ける ttlSeconds（周期の2倍。1回欠けても stale にならない）。 */
export const DISCOVERY_TTL_SECONDS = 600;

/** ping スイープの同時実行数上限。 */
export const DISCOVERY_CONCURRENCY = 32;

/** ネットワークのレジストリで巡回有効化を読むキー。 */
export const DISCOVERY_REGISTRY_KEY = "pochi.discovery";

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

/**
 * 巡回を1回行う: ネットワーク一覧を取得し、巡回が有効化され
 * CIDR のあるものごとにスイープして active-ips へ書き込む。
 * 有効化されていないネットワークは対象外（スキップ数にも
 * 数えない）。個々の失敗はログに残して次へ進み、例外は外へ
 * 出さない。戻り値は
 * {networks: 書き込んだ件数, skipped: スキップした件数}。
 */
export async function runDiscovery({ client, ping, log, logError }) {
  if (!client.pluginId) {
    log(
      "ネットワーク巡回: 自分の pluginId が未判明のためスキップします（active-ips の書き込みには pluginId が必須です）",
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
  let written = 0;
  let skipped = 0;
  // 同じ CIDR のネットワークが複数プロジェクトにあっても、
  // スイープは1回だけ行い結果を共有する（書き込みは
  // ネットワークごと）。
  const sweepByCidr = new Map();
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
    try {
      const response = await client.reportActiveIps(
        network.id,
        sweep.addresses.map((ip) => ({ ip })),
        DISCOVERY_TTL_SECONDS,
      );
      if (!response.ok) {
        skipped += 1;
        logError(
          `ネットワーク巡回: ${label} のアクティブIP報告に失敗しました: HTTP ${response.status}`,
        );
        continue;
      }
      written += 1;
      log(
        `ネットワーク巡回: ${label} で ${sweep.addresses.length} 件の応答を報告しました`,
      );
    } catch (error) {
      skipped += 1;
      logError(
        `ネットワーク巡回: ${label} のアクティブIP報告に失敗しました: ${error instanceof Error ? error.message : error}`,
      );
    }
  }
  return { networks: written, skipped };
}
