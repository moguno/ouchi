// openwrt.local 自身の設定。プラグインのデータボリュームに
// settings.json として保存する（台帳には入れない）。
//   routerAddress: ルーターのアドレス（既定 192.168.0.1）
//   networkId:     報告先ネットワークの ID（未選択は null。
//                  未選択の間は報告しない）
// ファイルが無い・壊れている場合は既定値で動く（pochi の
// settings.yaml と同じ流儀）。環境変数は既定値の初期値だけに使う。
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import path from "node:path";

export const SETTINGS_FILENAME = "settings.json";
export const DEFAULT_ROUTER_ADDRESS = "192.168.0.1";

// ルーターアドレスは ssh の接続先引数になる。IPv4・IPv6 と
// ホスト名だけを許し、先頭ダッシュ（オプション化）や空白・
// シェル記号は弾く。数字とドットだけの値は IPv4 として厳密に
// 検証する（999.1.1.1 のような値をホスト名として通さない）。
const HOSTNAME_LABEL_PATTERN = /^[A-Za-z0-9_](?:[A-Za-z0-9_-]*[A-Za-z0-9_])?$/;

function isValidHostname(address) {
  const hostname = address.endsWith(".") ? address.slice(0, -1) : address;
  if (hostname.length === 0 || hostname.length > 253) return false;
  return hostname
    .split(".")
    .every(
      (label) =>
        label.length >= 1 &&
        label.length <= 63 &&
        HOSTNAME_LABEL_PATTERN.test(label),
    );
}

/** ルーターアドレスを検証する。不正なら理由を添えて例外。 */
export function validateRouterAddress(value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error("OpenWrtのIPアドレスを入力してください");
  }
  const address = value.trim();
  const valid =
    isIP(address) !== 0 ||
    (!/^[0-9.]+$/.test(address) &&
      !address.includes(":") &&
      isValidHostname(address));
  if (!valid) {
    throw new Error(
      "OpenWrtのIPアドレスは IP アドレスまたはホスト名で指定してください",
    );
  }
  return address;
}

/** ネットワーク ID を検証する。null（未選択）はそのまま許す。 */
export function validateNetworkId(value) {
  if (value === null || value === undefined || value === "") return null;
  const id = Number(value);
  if (!Number.isInteger(id) || id < 1) {
    throw new Error("対象ネットワークの指定が不正です");
  }
  return id;
}

export function defaultSettings(envDefaults = {}) {
  let routerAddress = DEFAULT_ROUTER_ADDRESS;
  try {
    routerAddress = validateRouterAddress(
      envDefaults.routerAddress ?? DEFAULT_ROUTER_ADDRESS,
    );
  } catch {
    routerAddress = DEFAULT_ROUTER_ADDRESS;
  }
  let networkId = null;
  try {
    networkId = validateNetworkId(envDefaults.networkId ?? null);
  } catch {
    networkId = null;
  }
  return { routerAddress, networkId };
}

/** 保存済み設定を読み、既定値に重ねる。読めなければ既定値。 */
export async function loadSettings(dataDir, envDefaults = {}) {
  const settings = defaultSettings(envDefaults);
  try {
    const parsed = JSON.parse(
      await readFile(path.join(dataDir, SETTINGS_FILENAME), "utf8"),
    );
    if (parsed && typeof parsed === "object") {
      try {
        settings.routerAddress = validateRouterAddress(parsed.routerAddress);
      } catch {
        // 壊れた値は既定値のまま。
      }
      try {
        settings.networkId = validateNetworkId(parsed.networkId);
      } catch {
        settings.networkId = null;
      }
    }
  } catch {
    // ファイルが無い・JSON でない場合は既定値。
  }
  return settings;
}

/** 設定を検証して保存する。保存した設定を返す。 */
export async function saveSettings(dataDir, input) {
  const settings = {
    routerAddress: validateRouterAddress(input?.routerAddress),
    networkId: validateNetworkId(input?.networkId),
  };
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const filePath = path.join(dataDir, SETTINGS_FILENAME);
  const tmpPath = `${filePath}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(settings, null, 2)}\n`, {
    mode: 0o600,
  });
  await rename(tmpPath, filePath);
  return settings;
}
