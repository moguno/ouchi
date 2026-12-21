// プラグインプロパティ宣言（join の propertySchema）と、
// デバイス単位の警報しきい値（threshold.*）の解決・種書き込み。
//
// 表示3値（2026-12-13）: ステータス／スペック項目の出し分けは
// プロジェクト単位の好みなので、projects 向けに項目ごとの
// display.<スラッグ> select（重要／通常／なし）を宣言し、値は
// プロジェクト指示層に置かれる。ステータス項目は pochi が全て
// 送り、ouchi が報告者の宣言を読み、プロパティキーのスラッグ
// （小文字化、英数字以外の連続→「-」、前後の「-」除去）で対応
// 付けてカード・詳細・吹き出し・集約・警報帯を出し分ける。
// map / array 項目（Disks / Temp / Fans / NIC / Top 系 /
// TCP ports / UDP ports）も全体で1つの選択になる。スペック項目は
// ouchi 側で出し分けず、pochi が
// プロジェクト指示層の値を読んで「なし（hidden）」の項目を
// 送信しない（収集自体も省く。hiddenSpecItemNames と main.js）。
// スペックにカード表示はないので important と normal の差は
// なく、どちらも従来どおり送る。ステータス項目のスキーマ
// default は項目の重要既定を写し、スペック項目は全て normal
// なので、宣言しただけでは現行表示は変わらない。
//
// 閾値は対象デバイスの性質なのでデバイス単位: devices 向けに
// threshold.<スラッグ>.warning / .err の number を宣言し、判定は
// pochi が行う。有効値はレジストリの2層解決（指示層＞プラグイン
// 層）で読み、無ければ settings.yaml の値（種の元）、それも
// 無ければスキーマ default（85 / 95）を使う。settings.yaml の
// 現行値は各デバイスのプラグイン層へ種として書き込み、利用者の
// 指示層編集が上書きする。種書き込みは値が変わったキーだけに
// 限り、指示層には触らない。
//
// SSH タイムアウトもデバイス単位（2026-12-21）: devices 向けに
// ssh.timeout の number（秒）を宣言し、値は指示層に置かれる。
// 未設定・不正値・範囲外はスキーマ default（20秒）に倒す
// （閾値と同じく、読めない値で収集は落とさない）。環境変数
// POCHI_SSH_TIMEOUT_MS による全体指定は廃止した。
import { SETTING_ITEMS, validateThreshold } from "./settings.js";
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
const THRESHOLD_ITEMS = SETTING_ITEMS.filter((item) => item.threshold);

/** SSH タイムアウトの既定値（秒）と許容範囲。 */
export const SSH_TIMEOUT_DEFAULT_SECONDS = 20;
export const SSH_TIMEOUT_MIN_SECONDS = 1;
export const SSH_TIMEOUT_MAX_SECONDS = 300;

/** デバイスのレジストリで SSH タイムアウトを読むキー。 */
export const SSH_TIMEOUT_REGISTRY_KEY = "pochi.ssh.timeout";

/** デバイスのレジストリでしきい値を読むキー（指示層・プラグイン層共通）。 */
export function thresholdRegistryKey(itemName, level) {
  return `pochi.threshold.${itemSlug(itemName)}.${level}`;
}

/** プロジェクトのレジストリで表示3値を読むキー（指示層・プラグイン層共通）。 */
export function displayRegistryKey(itemName) {
  return `pochi.display.${itemSlug(itemName)}`;
}

/**
 * プロジェクトエンティティのレジストリから、送信を抑制する
 * スペック項目名の集合を返す。値が hidden のスペック項目だけが
 * 対象で、important / normal / 未設定 / 不正値は送る側に倒す。
 * ステータス項目は値によらず対象にしない（ouchi 側が出し分ける）。
 * 有効値の解決はレジストリの2層規則（指示層＞プラグイン層）で、
 * しきい値・ファイル指定と同じ読み方にする。
 */
export function hiddenSpecItemNames(projectEntity) {
  const hidden = new Set();
  for (const item of SETTING_ITEMS) {
    if (item.group !== "spec") continue;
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

function displayDeclarations() {
  // SETTING_ITEMS が項目定義の単一の源。ステータス項目は重要既定を
  // 写し、defaultImportant を持たないスペック項目は normal になる。
  return SETTING_ITEMS.map((item) => ({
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
 * join で送る propertySchema 全体。projects 向けが表示3値、
 * devices 向けがファイル指定（log.files / file.files）と
 * 警報しきい値（threshold.*）と SSH タイムアウト
 * （ssh.timeout、既定20秒）、networks 向けがネットワーク
 * 巡回の有効化（discovery、既定オフ。2026-12-17）。
 * join は全量置き換えなので、毎回この完全な形を送る。
 */
export function buildPropertySchema() {
  return {
    projects: displayDeclarations(),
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

/** 種（settings.yaml の値）のしきい値。不正ならスキーマ default に倒す。 */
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
 * プラグイン層へ種として書くべきキーと値の一覧（settings.yaml の
 * 現行値から作る）。値はレジストリの文字列形式。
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
 * 種書き込みが必要な分だけを返す。プラグイン層の現在値と種が
 * 一致するキーは書かない（毎周期の無駄な書き込みを避ける）。
 * 指示層は見ない・触らない（利用者の編集を邪魔しない）。
 */
export function thresholdSeedDiff(entity, seedThresholds = {}) {
  const pluginLayer =
    entity && typeof entity === "object" && entity.pluginProperties
      ? entity.pluginProperties
      : {};
  return thresholdSeedEntries(seedThresholds).filter(
    (entry) => pluginLayer[entry.key] !== entry.value,
  );
}
