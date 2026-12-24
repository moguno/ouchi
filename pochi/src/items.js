// pochi が収集する項目の定義と、SSH ユーザー名・警報しきい値の
// 検証。設定そのものは ouchi 側のプラグインプロパティに置く
// （2026-12-22、設定画面と settings.yaml を廃止）:
// - 項目の送る／送らないと表示の出し分けは、プロジェクト単位の
//   display.*（重要／通常／なし）。「なし」は収集自体を省く
//   （src/properties.js の hiddenItemNames と main.js）。
// - 警報しきい値はデバイス単位の threshold.*。
// - SSH ユーザー名はプロジェクト単位の ssh.user。
// ここは項目定義の単一の源として、properties.js（宣言の組み立て）
// と metrics.js（送り先の判定）が読む。

/** 項目のグループ（行き先で固定。ステータス = status 報告、スペック = spec 報告）。 */
export const ITEM_GROUPS = ["status", "spec"];

/** SSH ユーザー名の組み込み既定値。 */
export const DEFAULT_SSH_USER = "ouchi";

// SSH ユーザー名の形式: 英小文字で始まり、英小文字・数字・_・- が
// 続く32文字まで（一般的な Linux ユーザー名の規則に合わせる）。
const SSH_USER_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;

/**
 * SSH ユーザー名を検証する。正しければそのまま返し、不正なら
 * 理由を添えて例外にする。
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

/** SSH ユーザー名として妥当ならそのまま、不正なら null。 */
export function sanitizeSshUser(value) {
  try {
    return validateSshUser(value);
  } catch {
    return null;
  }
}

/**
 * 収集する項目の定義（表示順 = この順。ステータスグループが先）。
 * group は行き先（"status" = PUT /api/devices/:id/status、
 * "spec" = PUT /api/devices/:id/spec）で固定。
 * threshold はしきい値の種類（"percent" = 使用率 %、"temp" = 温度 ℃、
 * null = しきい値なし）。defaultImportant はステータス項目の
 * 表示既定（display.* のスキーマ default と、移行期間中に送る
 * important フラグの元。スペック項目は持たない）。
 */
export const COLLECTION_ITEMS = [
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

/** しきい値の許容範囲（種類ごと）。warning < err は別途必須。 */
const THRESHOLD_RANGES = {
  percent: { min: 0, max: 100 },
  temp: { min: -50, max: 200 },
};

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
