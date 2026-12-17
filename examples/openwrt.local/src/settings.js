// openwrt.local 自身の設定。プラグインのデータボリュームに
// settings.json として保存する（台帳には入れない）。
//   routerAddress: ルーターのアドレス（既定 192.168.0.1）
//   networkId:     報告先ネットワークの ID（未選択は null。
//                  未選択の間は報告しない）
// ファイルが無い・壊れている場合は既定値で動く（pochi の
// settings.yaml と同じ流儀）。環境変数は既定値の初期値だけに使う。
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const SETTINGS_FILENAME = "settings.json";
export const DEFAULT_ROUTER_ADDRESS = "192.168.0.1";

// ルーターアドレスは ssh の接続先引数になる。ホスト名・IPv4・
// IPv6（コロン区切り）だけを許し、先頭ダッシュ（オプション化）や
// 空白・シェル記号は弾く。
const ROUTER_ADDRESS_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/** ルーターアドレスを検証する。不正なら理由を添えて例外。 */
export function validateRouterAddress(value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error("ルーターアドレスを入力してください");
  }
  const address = value.trim();
  if (address.length > 255 || !ROUTER_ADDRESS_PATTERN.test(address)) {
    throw new Error(
      "ルーターアドレスはホスト名または IP アドレスで指定してください",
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
