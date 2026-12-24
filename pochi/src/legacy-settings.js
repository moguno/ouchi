// 旧 settings.yaml の一度だけの読み取り移行（2026-12-22）。
//
// 設定画面と settings.yaml の廃止に伴い、既存環境の値を静かに
// 既定へ戻さないため、起動後に settings.yaml が残っていれば
// main.js がその内容を ouchi 側のプラグインプロパティ（プラグイン
// 層）へ移し、ファイルを settings.yaml.migrated へ退避する。
// ここはその読み取りだけを担う（書き込みはしない）。
//
// 解釈は移行専用に寛容にする: 読める行だけを拾い、未知の行・
// 不正な値は捨てる（旧形式のカテゴリーと important|normal
// トークン、廃止項目も読み捨てる）。拾うのは明示された値だけ:
// - sshUser: SSH ユーザー名（プロジェクト単位 ssh.user へ）
// - 項目の off: display.* の hidden へ
// - しきい値: デバイス単位 threshold.* の種へ
// - networkDiscovery: 全体マスタースイッチは廃止。off の場合は
//   移行完了のログで知らせ、ネットワークごとの discovery で
//   止め直してもらう（指示層の値は pochi からは書き換えられない）。
import { readFile, rename } from "node:fs/promises";
import path from "node:path";
import { COLLECTION_ITEMS, sanitizeSshUser, validateThreshold } from "./items.js";

export const LEGACY_SETTINGS_FILENAME = "settings.yaml";
export const ARCHIVED_SETTINGS_FILENAME = "settings.yaml.migrated";

const ITEM_BY_NAME = new Map(COLLECTION_ITEMS.map((item) => [item.name, item]));
const LEGACY_CATEGORY_TOKENS = new Set(["status", "spec", "identity"]);

/**
 * settings.yaml の内容から移行対象の明示値だけを拾う。戻り値は
 * {sshUser, networkDiscovery, disabledItems, thresholds}:
 * sshUser は妥当な場合だけ文字列（無ければ null）、
 * networkDiscovery は true / false / null（書かれていなければ
 * null）、disabledItems は off の項目名の配列、thresholds は
 * 項目名 → {warn, err}（書かれた警報項目だけ）。
 */
export function parseLegacySettings(text) {
  const legacy = {
    sshUser: null,
    networkDiscovery: null,
    disabledItems: [],
    thresholds: {},
  };
  for (const rawLine of String(text ?? "").split("\n")) {
    const line = rawLine.split("#")[0].trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim();
    const rest = line.slice(colon + 1).trim();
    if (name === "sshUser") {
      legacy.sshUser = sanitizeSshUser(rest) ?? legacy.sshUser;
      continue;
    }
    if (name === "networkDiscovery") {
      if (rest === "on" || rest === "true") legacy.networkDiscovery = true;
      else if (rest === "off" || rest === "false") legacy.networkDiscovery = false;
      continue;
    }
    const definition = ITEM_BY_NAME.get(name);
    if (!definition) continue;
    const tokens = rest.split(",").map((token) => token.trim());
    const [enabledToken, ...tail] = tokens;
    if (enabledToken === "off" || enabledToken === "false") {
      if (!legacy.disabledItems.includes(name)) legacy.disabledItems.push(name);
    } else if (enabledToken !== "on" && enabledToken !== "true") {
      continue;
    }
    if (LEGACY_CATEGORY_TOKENS.has(tail[0])) tail.shift();
    if (tail[0] === "important" || tail[0] === "normal") tail.shift();
    if (definition.threshold && tail.length === 2) {
      try {
        legacy.thresholds[name] = validateThreshold(
          definition.threshold,
          Number(tail[0]),
          Number(tail[1]),
          name,
        );
      } catch {
        // 不正なしきい値は移行対象にしない（既定の種に倒れる）。
      }
    }
  }
  return legacy;
}

/**
 * settings.yaml があれば読み取って parseLegacySettings の結果を
 * 返し、無ければ null。読めない場合も null（移行対象なしとして
 * 扱い、収集は止めない）。
 */
export async function loadLegacySettings(dataDir) {
  let text;
  try {
    text = await readFile(path.join(dataDir, LEGACY_SETTINGS_FILENAME), "utf8");
  } catch {
    return null;
  }
  return parseLegacySettings(text);
}

/**
 * 移行が済んだ settings.yaml を settings.yaml.migrated へ退避する
 * （中身は残す。再び読まれることはない）。戻り値は退避先のパス。
 */
export async function archiveLegacySettings(dataDir) {
  const from = path.join(dataDir, LEGACY_SETTINGS_FILENAME);
  const to = path.join(dataDir, ARCHIVED_SETTINGS_FILENAME);
  await rename(from, to);
  return to;
}
