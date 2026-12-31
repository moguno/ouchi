// プラグインプロパティ宣言（join の propertySchema）と、
// デバイス単位の警報しきい値（threshold.*）の解決・種書き込み。
//
// 表示3値（2026-12-13）: ステータス／スペック項目の出し分けは
// プロジェクト単位の好みなので、projects 向けに項目ごとの
// display.<スラッグ> select（重要／通常／なし）を宣言し、値は
// プロジェクト指示層に置かれる。ステータス項目は ouchi が
// 報告者の宣言を読み、プロパティキーのスラッグ（小文字化、
// 英数字以外の連続→「-」、前後の「-」除去）で対応付けて
// カード・詳細・吹き出し・集約・警報帯を出し分ける。
// map / array 項目（Disks / Temp / Fans / NIC / Top 系 /
// TCP ports / UDP ports）も全体で1つの選択になる。
// 「なし（hidden）」は送る／送らないのスイッチも兼ねる
// （2026-12-22、設定画面の項目オン/オフを一本化）: pochi が
// プロジェクト指示層の値を読んで、ステータス／スペックを問わず
// hidden の項目は収集・送信自体を省く（hiddenItemNames と
// main.js）。スペックにカード表示はないので important と
// normal の差はなく、どちらも従来どおり送る。ステータス項目の
// スキーマ default は項目の重要既定を写し、スペック項目は全て
// normal なので、宣言しただけでは現行表示は変わらない。
//
// 閾値は対象デバイスの性質なのでデバイス単位: devices 向けに
// threshold.<スラッグ>.warning / .err の number を宣言し、判定は
// pochi が行う。有効値はレジストリの2層解決（指示層＞プラグイン
// 層）で読み、無ければ種の値（環境変数 POCHI_WARN_* /
// POCHI_ERR_* 由来、無ければスキーマ default 85 / 95）を使う。
// 種は各デバイスのプラグイン層へ、キーがまだ無い場合だけ書き込む
// （2026-12-22。既にあるプラグイン層の値——旧 settings.yaml から
// 移行した種を含む——を環境変数の値で巻き戻さないため）。
// 利用者の指示層編集は種より優先され、種書き込みは指示層に
// 触らない。
//
// SSH ユーザー名はプロジェクト単位が全体設定（2026-12-22）で、
// デバイス単位の上書きもできる（2026-12-27）: projects / devices
// 向けに同名 ssh.user の string を宣言し、値はそれぞれの指示層に
// 置かれる。解決順はデバイス＞プロジェクト＞環境変数
// POCHI_SSH_USER 由来の初期値（無ければ ouchi）。未設定・空・
// 不正値は次段へ倒す。旧 settings.yaml の sshUser はプロジェクトの
// プラグイン層へ移行される（src/legacy-settings.js と main.js）。
// 踏み台ホップは従来どおりプロジェクト設定を使い、デバイス上書きは
// 接続先デバイス自身にだけ効く。
//
// SSH タイムアウトもデバイス単位（2026-12-21）: devices 向けに
// ssh.timeout の number（秒）を宣言し、値は指示層に置かれる。
// 未設定・不正値・範囲外はスキーマ default（20秒）に倒す
// （閾値と同じく、読めない値で収集は落とさない）。環境変数
// POCHI_SSH_TIMEOUT_MS による全体指定は廃止した。
import {
  COLLECTION_ITEMS,
  DEFAULT_SSH_USER,
  sanitizeSshUser,
  validateThreshold,
} from "./items.js";
import { effectiveRegistryValue } from "./files.js";

/** ステータスキー名→スラッグ（ouchi 側の正規化規則と同一）。 */
export function itemSlug(name) {
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** 表示3値の選択肢。保存値は安定スラッグ、表示ラベルは日本語。 */
export const DISPLAY_OPTIONS = [
  { value: "important", displayName: "重要" },
  { value: "normal", displayName: "通常" },
  { value: "hidden", displayName: "なし" },
];

/** しきい値のスキーマ default（種類ごと。警告 / 異常）。 */
const SCHEMA_THRESHOLD_DEFAULTS = {
  percent: { warn: 85, err: 95 },
  temp: { warn: 85, err: 95 },
};

const THRESHOLD_UNITS = { percent: "%", temp: "℃" };

/** 警報しきい値を持つ項目の定義（CPU / Memory / Swap / Disks / Temp）。 */
const THRESHOLD_ITEMS = COLLECTION_ITEMS.filter((item) => item.threshold);

/** SSH タイムアウトの既定値（秒）と許容範囲。 */
export const SSH_TIMEOUT_DEFAULT_SECONDS = 20;
export const SSH_TIMEOUT_MIN_SECONDS = 1;
export const SSH_TIMEOUT_MAX_SECONDS = 300;

/** デバイスのレジストリで SSH タイムアウトを読むキー。 */
export const SSH_TIMEOUT_REGISTRY_KEY = "pochi.ssh.timeout";

/** プロジェクト／デバイスのレジストリで SSH ユーザー名を読むキー。 */
export const SSH_USER_REGISTRY_KEY = "pochi.ssh.user";

/** デバイスのレジストリでしきい値を読むキー（指示層・プラグイン層共通）。 */
export function thresholdRegistryKey(itemName, level) {
  return `pochi.threshold.${itemSlug(itemName)}.${level}`;
}

/** プロジェクトのレジストリで表示3値を読むキー（指示層・プラグイン層共通）。 */
export function displayRegistryKey(itemName) {
  return `pochi.display.${itemSlug(itemName)}`;
}

/**
 * プロジェクトエンティティのレジストリから、収集・送信を抑制する
 * 項目名の集合を返す。値が hidden の項目が対象で、ステータス／
 * スペックを問わない（2026-12-22 に一本化。「なし」は ouchi 側の
 * 表示除外に加え、pochi 側でも取らない）。important / normal /
 * 未設定 / 不正値は送る側に倒す。有効値の解決はレジストリの
 * 2層規則（指示層＞プラグイン層）で、しきい値・ファイル指定と
 * 同じ読み方にする。
 */
export function hiddenItemNames(projectEntity) {
  const hidden = new Set();
  for (const item of COLLECTION_ITEMS) {
    const value = effectiveRegistryValue(
      projectEntity,
      displayRegistryKey(item.name),
    );
    if (typeof value === "string" && value.trim() === "hidden") {
      hidden.add(item.name);
    }
  }
  return hidden;
}

/**
 * プロジェクト1件分の SSH ユーザー名を解決する。有効値は
 * レジストリの2層解決（指示層＞プラグイン層の移行値）で読み、
 * 未設定・形式不正は fallback（環境変数 POCHI_SSH_USER 由来の
 * 初期値、旧 settings.yaml の移行待ちの間はその値）へ、それも
 * 不正なら組み込み既定 ouchi へ倒す。entity が無い（取得失敗）
 * 周期も fallback で収集する。
 */
export function resolveSshUser(projectEntity, fallback = DEFAULT_SSH_USER) {
  const raw = effectiveRegistryValue(projectEntity, SSH_USER_REGISTRY_KEY);
  return (
    sanitizeSshUser(typeof raw === "string" ? raw.trim() : raw) ??
    sanitizeSshUser(fallback) ??
    DEFAULT_SSH_USER
  );
}

/**
 * デバイス1件分の SSH ユーザー名を解決する。デバイスの
 * pochi.ssh.user（指示層＞プラグイン層）が妥当ならそれを使い、
 * 未設定・空・形式不正なら projectSshUser（プロジェクト全体設定の
 * 解決値）へ、それも不正なら組み込み既定 ouchi へ倒す。
 */
export function resolveDeviceSshUser(deviceEntity, projectSshUser) {
  return resolveSshUser(deviceEntity, projectSshUser);
}

function displayDeclarations() {
  // COLLECTION_ITEMS が項目定義の単一の源。ステータス項目は重要既定を
  // 写し、defaultImportant を持たないスペック項目は normal になる。
  return COLLECTION_ITEMS.map((item) => ({
    name: `display.${itemSlug(item.name)}`,
    displayName: item.name,
    type: "select",
    options: DISPLAY_OPTIONS.map((option) => ({ ...option })),
    default: item.defaultImportant ? "important" : "normal",
  }));
}

function thresholdDeclarations() {
  const declarations = [];
  for (const item of THRESHOLD_ITEMS) {
    const unit = THRESHOLD_UNITS[item.threshold];
    const fallback = SCHEMA_THRESHOLD_DEFAULTS[item.threshold];
    declarations.push(
      {
        name: `threshold.${itemSlug(item.name)}.warning`,
        displayName: `${item.name} 警告しきい値（${unit}）`,
        type: "number",
        default: fallback.warn,
      },
      {
        name: `threshold.${itemSlug(item.name)}.err`,
        displayName: `${item.name} 異常しきい値（${unit}）`,
        type: "number",
        default: fallback.err,
      },
    );
  }
  return declarations;
}

/**
 * join で送る propertySchema 全体。projects 向けが SSH ユーザー名
 * （ssh.user、default は環境変数 POCHI_SSH_USER 由来の初期値）と
 * 表示3値、devices 向けがファイル指定（log.files / file.files）と
 * 警報しきい値（threshold.*）と SSH ユーザー名の上書き
 * （ssh.user、未設定時はプロジェクト設定）と SSH タイムアウト
 * （ssh.timeout、既定20秒）、networks 向けがネットワーク
 * 巡回の有効化（discovery、既定オフ。2026-12-17）。
 * join は全量置き換えなので、毎回この完全な形を送る。
 */
export function buildPropertySchema({ sshUserDefault } = {}) {
  const sshUser = sanitizeSshUser(sshUserDefault) ?? DEFAULT_SSH_USER;
  return {
    projects: [
      {
        name: "ssh.user",
        displayName: "SSHユーザー名",
        type: "string",
        default: sshUser,
        placeholder: sshUser,
      },
      ...displayDeclarations(),
    ],
    networks: [
      {
        name: "discovery",
        displayName: "ネットワーク巡回",
        type: "boolean",
        default: false,
      },
    ],
    devices: [
      {
        name: "log.files",
        displayName: "ログファイル",
        type: "array",
        placeholder: "/var/log/...",
        description:
          "ログとして宣言するファイル（末尾300行、テーリング表示）",
      },
      {
        name: "file.files",
        displayName: "ファイル",
        type: "array",
        placeholder: "/etc/...",
        description: "ファイルとして宣言するファイル（全文）",
      },
      ...thresholdDeclarations(),
      {
        name: "ssh.user",
        displayName: "SSHユーザー名",
        type: "string",
        placeholder: "プロジェクト設定",
        description:
          "このデバイスだけの SSH 接続ユーザー名。" +
          "未設定・空・形式不正のときはプロジェクト設定を使う。" +
          "踏み台経由の踏み台側はプロジェクト設定のまま",
      },
      {
        name: "ssh.timeout",
        displayName: "SSHタイムアウト（秒）",
        type: "number",
        default: SSH_TIMEOUT_DEFAULT_SECONDS,
        description:
          "SSH 接続と収集のタイムアウト。踏み台経由も同じ値を使う。" +
          `未設定・不正値・${SSH_TIMEOUT_MIN_SECONDS}〜${SSH_TIMEOUT_MAX_SECONDS}秒の範囲外は` +
          `${SSH_TIMEOUT_DEFAULT_SECONDS}秒`,
      },
    ],
  };
}

function sanitizePair(kind, pair) {
  try {
    return validateThreshold(kind, pair?.warn, pair?.err);
  } catch {
    return null;
  }
}

/** 種（環境変数由来、または旧 settings.yaml の移行値）のしきい値。不正ならスキーマ default に倒す。 */
function seedPair(item, seedThresholds) {
  return (
    sanitizePair(item.threshold, seedThresholds?.[item.name]) ??
    SCHEMA_THRESHOLD_DEFAULTS[item.threshold]
  );
}

/** レジストリの文字列値を数値にする。読めなければ null。 */
function parseRegistryNumber(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * デバイス1件分の SSH タイムアウト（ミリ秒）を解決する。
 * 有効値はレジストリの2層解決（指示層＞プラグイン層）で読み、
 * 未設定・数値でない値・範囲外（1〜300秒）は既定20秒に倒す
 * （閾値と同じ作法。丸めはしない）。entity が無い（取得失敗）
 * 周期も既定で収集する。
 */
export function resolveSshTimeoutMs(entity) {
  const raw = effectiveRegistryValue(entity, SSH_TIMEOUT_REGISTRY_KEY);
  const seconds = raw === undefined ? null : parseRegistryNumber(raw);
  if (
    seconds === null ||
    seconds < SSH_TIMEOUT_MIN_SECONDS ||
    seconds > SSH_TIMEOUT_MAX_SECONDS
  ) {
    return SSH_TIMEOUT_DEFAULT_SECONDS * 1000;
  }
  return Math.round(seconds * 1000);
}

/**
 * デバイス1件分の警報しきい値を解決する。戻り値は項目名→
 * {warn, err}（CPU / Memory / Swap / Disks / Temp）。
 * 有効値はレジストリの2層解決（指示層＞プラグイン層の種）で
 * 読み、片側だけ書かれていればもう片側は種の値で補う。
 * 数値でない値、範囲外、warning >= err の組み合わせは、その
 * 項目全体を種の値（無ければスキーマ default）に倒す。報告は
 * 落とさない。entity が無い（取得失敗）周期は種の値で判定する。
 */
export function resolveThresholds(entity, seedThresholds = {}) {
  const resolved = {};
  for (const item of THRESHOLD_ITEMS) {
    const seed = seedPair(item, seedThresholds);
    const warnRaw = effectiveRegistryValue(
      entity,
      thresholdRegistryKey(item.name, "warning"),
    );
    const errRaw = effectiveRegistryValue(
      entity,
      thresholdRegistryKey(item.name, "err"),
    );
    const warn = warnRaw === undefined ? seed.warn : parseRegistryNumber(warnRaw);
    const err = errRaw === undefined ? seed.err : parseRegistryNumber(errRaw);
    resolved[item.name] =
      warn === null || err === null
        ? seed
        : (sanitizePair(item.threshold, { warn, err }) ?? seed);
  }
  return resolved;
}

/**
 * プラグイン層へ種として書くべきキーと値の一覧（種の値から作る）。
 * 値はレジストリの文字列形式。
 */
export function thresholdSeedEntries(seedThresholds = {}) {
  const entries = [];
  for (const item of THRESHOLD_ITEMS) {
    const seed = seedPair(item, seedThresholds);
    entries.push(
      {
        key: thresholdRegistryKey(item.name, "warning"),
        value: String(seed.warn),
      },
      {
        key: thresholdRegistryKey(item.name, "err"),
        value: String(seed.err),
      },
    );
  }
  return entries;
}

/**
 * 種書き込みが必要な分だけを返す。プラグイン層にキーがまだ無い
 * 場合だけ書き、既にある値は上書きしない（旧 settings.yaml から
 * 移行した種や、環境変数を変えた後の種で既存の値を巻き戻さない
 * ため。2026-12-22）。指示層は見ない・触らない（利用者の編集を
 * 邪魔しない）。
 */
export function thresholdSeedDiff(entity, seedThresholds = {}) {
  const pluginLayer =
    entity && typeof entity === "object" && entity.pluginProperties
      ? entity.pluginProperties
      : {};
  return thresholdSeedEntries(seedThresholds).filter(
    (entry) => pluginLayer[entry.key] === undefined,
  );
}
