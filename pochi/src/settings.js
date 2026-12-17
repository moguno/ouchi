// pochi の設定。案内ページの設定タブで編集し、データ領域の
// settings.yaml に保存する（鍵ペア・os-icons.yaml と同じ置き場）。
// pochi が永続化する数少ないものの一つ。
// - 送信項目: 行き先で固定の2グループ（ステータス / スペック）に
//   分かれ、項目ごとに「送るかどうか」だけを選べる。表示の出し
//   分け（重要／通常／なし）は ouchi のプロジェクト設定
//   （display.* プロパティ）、警報しきい値はデバイスごとの
//   threshold.* プロパティへ移行した（2026-12-13、
//   src/properties.js）。しきい値の現行値は種書き込みの元として
//   ここに保持し続ける（設定画面では編集しない）。
// - 全体設定: SSH の接続ユーザー名（sshUser）とネットワーク巡回
//   （networkDiscovery、アクティブIP探索の全体オン/オフ。
//   マスタースイッチで、ネットワークごとの有効化
//   （pochi.discovery、既定オフ）と両方オンのときだけ巡回する。
//   src/discovery.js）。項目とは
//   別枠で持ち、既定値は環境変数 POCHI_SSH_USER（無ければ
//   ouchi）／ POCHI_NETWORK_DISCOVERY（無ければオン）。
// - しきい値による警報計算はグループと独立（ユーザー決定）:
//   項目が有効なら警報に効く。
// - ファイルが無い場合は既定値で動き、ファイルは保存時に初めて
//   書く。パース失敗時は既定値に倒す（os-icons.yaml と同じ流儀）。
// - 読み込みは毎周期行うので、保存は次周期から反映される。
// - 旧形式で書かれたファイルも読み込める: カテゴリーと
//   important|normal は捨て、identity 項目はスペックグループへ
//   寄せ、しきい値は種として読み取る。
// 形式は npm 依存ゼロの範囲で自前パースできる単純な行形式に限定する:
//   sshUser: ユーザー名
//   項目: 項目名: on/off[, warning, err]（しきい値は警報項目のみ）
// 旧形式の important|normal トークンとカテゴリーは読み捨てて吸収
// する（しきい値は種として読み取る）。
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export const SETTINGS_FILENAME = "settings.yaml";

/** 項目のグループ（行き先で固定。ステータス = status 報告、スペック = spec 報告）。 */
export const SETTING_GROUPS = ["status", "spec"];

// 旧形式（2026-12-10 の形式変更前）のカテゴリー値。読み込み時に
// 吸収するためだけに残す（カテゴリー自体は捨てる）。
const LEGACY_CATEGORY_TOKENS = new Set(["status", "spec", "identity"]);

// 廃止した項目名。settings.yaml に残っていても読み捨てて吸収する
// （2026-12-14 に Updates / Reboot / Package cache を
// Package updates 1項目へ統合した）。
const LEGACY_ITEM_NAMES = new Set(["Updates", "Reboot", "Package cache"]);

/** settings.yaml で SSH ユーザー名を書くキー（項目とは別枠の全体設定）。 */
export const SSH_USER_KEY = "sshUser";

/** settings.yaml でネットワーク巡回のオン/オフを書くキー（全体設定）。 */
export const NETWORK_DISCOVERY_KEY = "networkDiscovery";

/** SSH ユーザー名の組み込み既定値。 */
export const DEFAULT_SSH_USER = "ouchi";

// SSH ユーザー名の形式: 英小文字で始まり、英小文字・数字・_・- が
// 続く32文字まで（一般的な Linux ユーザー名の規則に合わせる）。
const SSH_USER_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;

/**
 * SSH ユーザー名を検証する。正しければそのまま返し、不正なら
 * 理由を添えて例外にする。空欄は「既定に戻す」ではなく不正として
 * 弾く（既定へ戻すのは設定画面の「デフォルトに戻す」の役割）。
 */
export function validateSshUser(value) {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("SSH ユーザー名を入力してください");
  }
  if (!SSH_USER_PATTERN.test(value)) {
    throw new Error(
      "SSH ユーザー名は英小文字で始まる英数字・_・-（32文字まで）で指定してください",
    );
  }
  return value;
}

function sanitizeSshUser(value) {
  try {
    return validateSshUser(value);
  } catch {
    return null;
  }
}

/**
 * 設定できる項目の定義（表示順 = この順。ステータスグループが先）。
 * group は行き先（"status" = PUT /api/devices/:id/status、
 * "spec" = PUT /api/devices/:id/spec）で固定。
 * threshold はしきい値の種類（"percent" = 使用率 %、"temp" = 温度 ℃、
 * null = しきい値なし）。defaultImportant はステータス項目の
 * 表示既定（display.* のスキーマ default と、移行期間中に送る
 * important フラグの元。スペック項目は持たない）。
 */
export const SETTING_ITEMS = [
  { name: "CPU", group: "status", threshold: "percent", defaultImportant: true },
  { name: "Memory", group: "status", threshold: "percent", defaultImportant: true },
  { name: "Swap", group: "status", threshold: "percent", defaultImportant: false },
  { name: "Disks", group: "status", threshold: "percent", defaultImportant: true },
  { name: "Temp", group: "status", threshold: "temp", defaultImportant: true },
  { name: "Fans", group: "status", threshold: null, defaultImportant: false },
  { name: "NIC", group: "status", threshold: null, defaultImportant: false },
  { name: "IOWait", group: "status", threshold: null, defaultImportant: false },
  { name: "Top CPU", group: "status", threshold: null, defaultImportant: false },
  { name: "Top Memory", group: "status", threshold: null, defaultImportant: false },
  { name: "TCP ports", group: "status", threshold: null, defaultImportant: false },
  { name: "UDP ports", group: "status", threshold: null, defaultImportant: false },
  { name: "Package updates", group: "status", threshold: null, defaultImportant: false },
  { name: "OS", group: "spec", threshold: null },
  { name: "Kernel", group: "spec", threshold: null },
  { name: "CPU model", group: "spec", threshold: null },
  { name: "Cores", group: "spec", threshold: null },
  { name: "Threads", group: "spec", threshold: null },
  { name: "Board", group: "spec", threshold: null },
  { name: "USB", group: "spec", threshold: null },
  { name: "Storage", group: "spec", threshold: null },
  { name: "Machine", group: "spec", threshold: null },
  { name: "Hostname", group: "spec", threshold: null },
];

const ITEM_BY_NAME = new Map(SETTING_ITEMS.map((item) => [item.name, item]));

/** しきい値の許容範囲（種類ごと）。warning < err は別途必須。 */
const THRESHOLD_RANGES = {
  percent: { min: 0, max: 100 },
  temp: { min: -50, max: 200 },
};

function cloneSettings(settings) {
  return JSON.parse(JSON.stringify(settings));
}

/**
 * しきい値 {warn, err} を検証する。正しければ整えた値を返し、
 * 不正なら理由を添えて例外にする（itemName はメッセージ用）。
 */
export function validateThreshold(kind, warn, err, itemName = "") {
  const label = itemName ? `${itemName} のしきい値` : "しきい値";
  if (
    typeof warn !== "number" ||
    typeof err !== "number" ||
    !Number.isFinite(warn) ||
    !Number.isFinite(err)
  ) {
    throw new Error(`${label}は数値で指定してください`);
  }
  const range = THRESHOLD_RANGES[kind];
  if (range && (warn < range.min || err > range.max)) {
    throw new Error(`${label}は ${range.min} から ${range.max} の範囲で指定してください`);
  }
  if (!(warn < err)) {
    throw new Error(`${label}は warning < err にしてください`);
  }
  return { warn, err };
}

function sanitizeThreshold(kind, value) {
  try {
    return validateThreshold(kind, value?.warn, value?.err);
  } catch {
    return null;
  }
}

/**
 * 既定の設定を作る。全項目オン、しきい値（種の元）は環境変数由来の
 * 値（percent = POCHI_WARN_PERCENT / POCHI_ERR_PERCENT、temp =
 * POCHI_WARN_TEMP_C / POCHI_ERR_TEMP_C）、SSH ユーザー名も環境変数
 * 由来の値（POCHI_SSH_USER。呼び出し側が envDefaults として渡す）。
 * 不正な値はしきい値 85 / 95、ユーザー名 ouchi に倒す。
 */
export function defaultSettings(envDefaults = {}) {
  const percent = sanitizeThreshold("percent", envDefaults.percent) ?? { warn: 85, err: 95 };
  const temp = sanitizeThreshold("temp", envDefaults.temp) ?? { warn: 85, err: 95 };
  const items = {};
  const thresholds = {};
  for (const definition of SETTING_ITEMS) {
    items[definition.name] = { enabled: true };
    if (definition.threshold) {
      thresholds[definition.name] = {
        ...(definition.threshold === "temp" ? temp : percent),
      };
    }
  }
  const sshUser = sanitizeSshUser(envDefaults.sshUser) ?? DEFAULT_SSH_USER;
  // ネットワーク巡回は既定オン。環境変数由来の値が真偽値の
  // ときだけ初期値にし、それ以外はオンに倒す。
  const networkDiscovery =
    typeof envDefaults.networkDiscovery === "boolean"
      ? envDefaults.networkDiscovery
      : true;
  return { items, thresholds, sshUser, networkDiscovery };
}

/** 有効な項目名の集合（収集・送信の絞り込みに使う）。 */
export function enabledItemNames(settings) {
  const names = new Set();
  for (const definition of SETTING_ITEMS) {
    if (settings?.items?.[definition.name]?.enabled) names.add(definition.name);
  }
  return names;
}

/** settings.yaml のファイル内容を作る（コメントヘッダ付き）。 */
export function serializeSettings(settings) {
  const lines = [
    "# pochi の設定",
    "# sshUser: SSH 接続に使うユーザー名",
    "# networkDiscovery: ネットワーク巡回（アクティブIP探索）の全体 on/off",
    "# 項目の書式: 項目名: on/off[, warning, err]",
    "# warning / err は警報しきい値のある項目（CPU / Memory / Swap /",
    "# Disks / Temp）だけが持ち、各デバイスの threshold.* プロパティへ種として",
    "# 書き込む元の値です（表示の出し分けとデバイスごとのしきい値は",
    "# ouchi 側で設定します）。このファイルは設定画面から保存されます。",
    "# 手で編集した場合は、解釈できないと既定値で動作します",
    "# （警告がログに出ます）。",
    "",
    `${SSH_USER_KEY}: ${settings.sshUser}`,
    `${NETWORK_DISCOVERY_KEY}: ${settings.networkDiscovery ? "on" : "off"}`,
    "",
  ];
  for (const definition of SETTING_ITEMS) {
    const item = settings.items[definition.name];
    const parts = [item.enabled ? "on" : "off"];
    if (definition.threshold) {
      const threshold = settings.thresholds[definition.name];
      parts.push(String(threshold.warn), String(threshold.err));
    }
    lines.push(`${definition.name}: ${parts.join(", ")}`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * settings.yaml の内容を解釈する。ファイルに無い項目は既定値で
 * 補い、書かれた項目は厳密に検証する（解釈できない行・未知の項目・
 * 不正な値があれば例外）。
 * 旧形式の行も吸収する: カテゴリーと important|normal トークンは
 * 読み捨て、しきい値は種として読み取る。
 */
export function parseSettingsYaml(text, defaults) {
  const settings = cloneSettings(defaults);
  const seen = new Set();
  for (const rawLine of String(text ?? "").split("\n")) {
    const line = rawLine.split("#")[0].trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    const name = colon > 0 ? line.slice(0, colon).trim() : "";
    if (name === SSH_USER_KEY) {
      // 全体設定の sshUser は項目とは別枠で解釈する。書かれていない
      // ファイル（旧形式）では既定値のままになる。
      if (seen.has(name)) {
        throw new Error(`settings.yaml で ${SSH_USER_KEY} が重複しています`);
      }
      seen.add(name);
      settings.sshUser = validateSshUser(line.slice(colon + 1).trim());
      continue;
    }
    if (name === NETWORK_DISCOVERY_KEY) {
      if (seen.has(name)) {
        throw new Error(`settings.yaml で ${NETWORK_DISCOVERY_KEY} が重複しています`);
      }
      seen.add(name);
      const token = line.slice(colon + 1).trim();
      if (token === "on" || token === "true") settings.networkDiscovery = true;
      else if (token === "off" || token === "false") settings.networkDiscovery = false;
      else {
        throw new Error(
          `settings.yaml の ${NETWORK_DISCOVERY_KEY} の有効/無効を解釈できません: ${token}`,
        );
      }
      continue;
    }
    if (LEGACY_ITEM_NAMES.has(name)) continue;
    const definition = ITEM_BY_NAME.get(name);
    if (!definition) {
      throw new Error(`settings.yaml の行を解釈できません: ${rawLine.trim()}`);
    }
    if (seen.has(name)) {
      throw new Error(`settings.yaml で項目が重複しています: ${name}`);
    }
    seen.add(name);
    const tokens = line
      .slice(colon + 1)
      .split(",")
      .map((token) => token.trim());
    const [enabledToken, ...rest] = tokens;
    let enabled;
    if (enabledToken === "on" || enabledToken === "true") enabled = true;
    else if (enabledToken === "off" || enabledToken === "false") enabled = false;
    else throw new Error(`settings.yaml の ${name} の有効/無効を解釈できません: ${enabledToken}`);
    // 旧形式のカテゴリーと重要フラグは読み捨てる（行き先は
    // グループで固定、表示は ouchi 側の display.* へ移行済み）。
    if (LEGACY_CATEGORY_TOKENS.has(rest[0])) rest.shift();
    if (rest[0] === "important" || rest[0] === "normal") rest.shift();
    settings.items[name] = { enabled };
    if (definition.threshold) {
      if (rest.length !== 0 && rest.length !== 2) {
        throw new Error(`settings.yaml の ${name} の書式が正しくありません`);
      }
      if (rest.length === 2) {
        settings.thresholds[name] = validateThreshold(
          definition.threshold,
          Number(rest[0]),
          Number(rest[1]),
          name,
        );
      }
    } else if (rest.length !== 0) {
      throw new Error(`settings.yaml の ${name} の書式が正しくありません`);
    }
  }
  return settings;
}

/**
 * 設定画面（POST /settings）から届いた JSON を検証し、正規化した
 * 設定を返す。欠けた項目は既定値で補い、未知の項目や不正な値は
 * 例外にする（呼び出し側が 400 で返す）。important と thresholds は
 * ouchi 側へ移行済みなので、旧画面から届いても読み捨てる
 * （しきい値は呼び出し側が現在値を保持する）。
 */
export function validateSettingsInput(input, defaults) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("設定の形式が正しくありません");
  }
  const settings = cloneSettings(defaults);
  const items = input.items ?? {};
  if (!items || typeof items !== "object" || Array.isArray(items)) {
    throw new Error("設定の形式が正しくありません");
  }
  for (const [name, value] of Object.entries(items)) {
    const definition = ITEM_BY_NAME.get(name);
    if (!definition) throw new Error(`未知の項目です: ${name}`);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error(`${name} の設定が正しくありません`);
    }
    if (value.enabled !== undefined) {
      if (typeof value.enabled !== "boolean") {
        throw new Error(`${name} の有効/無効は真偽値で指定してください`);
      }
      settings.items[name].enabled = value.enabled;
    }
  }
  if (input.sshUser !== undefined) {
    settings.sshUser = validateSshUser(input.sshUser);
  }
  if (input.networkDiscovery !== undefined) {
    if (typeof input.networkDiscovery !== "boolean") {
      throw new Error("ネットワーク巡回の有効/無効は真偽値で指定してください");
    }
    settings.networkDiscovery = input.networkDiscovery;
  }
  return settings;
}

/**
 * 設定を読み直す。戻り値 {settings, source, error}:
 * ファイルが読めない場合は既定値（source: "default", error: null）、
 * パース失敗時は既定値＋ error（source: "default"）。
 */
export async function loadSettings(dataDir, defaults) {
  const filePath = path.join(dataDir, SETTINGS_FILENAME);
  let text;
  try {
    text = await readFile(filePath, "utf8");
  } catch {
    return { settings: cloneSettings(defaults), source: "default", error: null };
  }
  try {
    return { settings: parseSettingsYaml(text, defaults), source: "file", error: null };
  } catch (error) {
    return { settings: cloneSettings(defaults), source: "default", error };
  }
}

/** 設定を settings.yaml へ書き出す。戻り値はファイルパス。 */
export async function saveSettings(dataDir, settings) {
  const filePath = path.join(dataDir, SETTINGS_FILENAME);
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  await writeFile(filePath, serializeSettings(settings), "utf8");
  return filePath;
}
