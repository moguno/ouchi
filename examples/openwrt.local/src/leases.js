// OpenWrt (dnsmasq) の DHCP リース表 /tmp/dhcp.leases のパースと、
// active-macs 報告本体の組み立て。
//
// リース表は1行5フィールド（空白区切り）:
//   期限（epoch秒） MAC IP ホスト名 clientid
// ホスト名・clientid が無い場合は "*" が入る。期限切れ行は
// 観測対象から外す（リースは機器の生存を意味しないが、期限切れは
// 観測としても古い）。フィールド数が5でない行、期限・MAC・IP が
// 解釈できない行は読み飛ばす（1行の崩れで全体を落とさない）。

const MAC_PATTERN = /^[0-9a-fA-F]{2}(?::[0-9a-fA-F]{2}){5}$/;
const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
// ouchi 側の hostname 上限（server/activeMacs.ts と同じ）。
const HOSTNAME_MAX_LENGTH = 255;

/** IPv4 文字列を 32bit 整数にする。不正なら null。 */
export function ipv4ToInt(ip) {
  const match = IPV4_PATTERN.exec(ip ?? "");
  if (!match) return null;
  let value = 0;
  for (let i = 1; i <= 4; i += 1) {
    const octet = Number(match[i]);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

/** CIDR（"192.168.0.0/24"）を {base, prefix} にする。不正なら null。 */
export function parseCidr(cidr) {
  if (typeof cidr !== "string") return null;
  const [address, prefixText, ...rest] = cidr.split("/");
  if (rest.length > 0 || prefixText === undefined) return null;
  const base = ipv4ToInt(address);
  const prefix = Number(prefixText);
  if (base === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    return null;
  }
  return { base, prefix };
}

/** ip が cidr の範囲内か。cidr が解釈できない場合は false。 */
export function isIpWithinCidr(ip, cidr) {
  const parsed = parseCidr(cidr);
  const value = ipv4ToInt(ip);
  if (!parsed || value === null) return false;
  if (parsed.prefix === 0) return true;
  const shift = 32 - parsed.prefix;
  return Math.floor(value / 2 ** shift) === Math.floor(parsed.base / 2 ** shift);
}

/**
 * リース表テキストを active-macs の entries
 * （[{mac, ip, hostname?}]）にする。
 * nowSeconds: 期限判定の基準（epoch秒）。
 * cidr: 指定すると範囲外のリースを除外する。ルーターが複数
 * サブネットのリースを同じ表に持つ場合、対象ネットワークの
 * CIDR 外を送ると ouchi が報告全体を 400 で弾くため、ここで絞る。
 * 同じ (mac, ip) の重複は先勝ちで1件にする。
 */
export function parseLeases(text, { nowSeconds, cidr = null } = {}) {
  const now = nowSeconds ?? Math.floor(Date.now() / 1000);
  const entries = [];
  const seen = new Set();
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/).filter(Boolean);
    if (fields.length !== 5) continue;
    const [expiryText, macText, ip, hostnameText] = fields;
    const expiry = Number(expiryText);
    if (!Number.isInteger(expiry) || expiry <= now) continue;
    if (!MAC_PATTERN.test(macText)) continue;
    if (ipv4ToInt(ip) === null) continue;
    if (cidr && !isIpWithinCidr(ip, cidr)) continue;
    const mac = macText.toLowerCase();
    const key = `${mac}|${ip}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const entry = { mac, ip };
    if (
      hostnameText &&
      hostnameText !== "*" &&
      hostnameText.length <= HOSTNAME_MAX_LENGTH
    ) {
      entry.hostname = hostnameText;
    }
    entries.push(entry);
  }
  return entries;
}

/** active-macs 報告本体。ttlSeconds は 300 固定（60秒周期の5回分）。 */
export function buildReportBody(pluginId, entries) {
  return { pluginId, ttlSeconds: 300, entries };
}
