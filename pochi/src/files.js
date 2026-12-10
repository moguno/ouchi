// レジストリ指示キー pochi.file.files / pochi.log.files で指定
// されたファイルの取り扱い。レジストリの読み取りは ouchi.js、
// SSH での実取得は ssh.js が担う。ここはパスの解釈と、
// status 報告へ同梱する file 宣言（コールバックパス方式:
// 中身は載せず、ポータルが後から取りに来るパスだけを埋め込む）
// の組み立て、応答してよいパスの許可リストを持つ。
//
// コールバック方式（2026-12-10 確定）: 報告の各エントリは
// {type, name, path} で、通常ファイルは type:"file"、ログは
// type:"logfile"（ログ特化の処理を型で伝える）。path は pochi
// のベース URL 配下の
// /file/<デバイスID><元の絶対パス>（ログは /log/...）。ポータルは
// 報告プラグインのベース URL + path へ取得に来る。pochi は直近の
// 報告で申告したパスにだけ応答し（許可リスト方式）、GET が来た
// 時点で対象デバイスへ SSH して中身を返す。

/** レジストリでファイル指定を読むキー。 */
export const FILE_FILES_KEY = "pochi.file.files";
/** レジストリでログファイル指定を読むキー（末尾300行を取る）。 */
export const LOG_FILES_KEY = "pochi.log.files";
/** ログファイルで取得する末尾の行数。 */
export const LOG_TAIL_LINES = 300;

/** 応答するファイル内容の上限: 1ファイル 1MB（UTF-8 バイト）。 */
export const FILE_MAX_BYTES = 1024 * 1024;
/** ouchi の array 種別の上限（Files / Logs それぞれ）。 */
export const FILES_MAX_ITEMS = 16;

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * エンティティのレジストリからキーの有効値を取る。2層の解決規則は
 * ouchi 側の契約どおりで、同名キーは instructionProperties
 * （利用者の指示層）が pluginProperties（プラグイン層）に優先する。
 * 指示層にキーがあれば、値が空でもそちらが有効値になる。
 */
export function effectiveRegistryValue(entity, key) {
  if (!isRecord(entity)) return undefined;
  if (isRecord(entity.instructionProperties) && Object.hasOwn(entity.instructionProperties, key)) {
    return entity.instructionProperties[key];
  }
  if (isRecord(entity.pluginProperties) && Object.hasOwn(entity.pluginProperties, key)) {
    return entity.pluginProperties[key];
  }
  return undefined;
}

/**
 * コロン区切りのファイルパス文字列をパス配列にする。空白は
 * 前後を trim し、空要素は捨て、重複は最初の出現だけを残す。
 * 文字列でない値は指定なし（空配列）として扱う。
 */
export function parseFilePaths(value) {
  if (typeof value !== "string") return [];
  const paths = [];
  const seen = new Set();
  for (const part of value.split(":")) {
    const filePath = part.trim();
    if (!filePath || seen.has(filePath)) continue;
    seen.add(filePath);
    paths.push(filePath);
  }
  return paths;
}

/** エンティティのレジストリから、指定キーのパス配列を解決する。 */
export function filePathsFromRegistry(entity, key = FILE_FILES_KEY) {
  return parseFilePaths(effectiveRegistryValue(entity, key));
}

/**
 * エンティティのレジストリからファイル系の指示をまとめて解決する。
 * file.files（全文）と log.files（末尾300行）は読み方（2層の解決・
 * パース規則）を共通にするため、ここで一括して返す。
 */
export function registryFilePaths(entity) {
  return {
    filePaths: filePathsFromRegistry(entity, FILE_FILES_KEY),
    logPaths: filePathsFromRegistry(entity, LOG_FILES_KEY),
  };
}

/**
 * UTF-8 として maxBytes 以内に切り詰める。マルチバイト文字の途中で
 * 切れた末尾は、その文字ごと落とす（壊れた文字を送らない）。
 * 入力は文字列またはバイト列（Buffer / Uint8Array）。
 */
export function truncateUtf8(value, maxBytes = FILE_MAX_BYTES) {
  const buffer = Buffer.isBuffer(value)
    ? value
    : value instanceof Uint8Array
      ? Buffer.from(value)
      : Buffer.from(String(value ?? ""), "utf8");
  if (buffer.length <= maxBytes) return buffer.toString("utf8");
  let end = maxBytes;
  // 末尾が不完全な UTF-8 シーケンスなら、先行バイトまで戻して落とす。
  let index = end - 1;
  let continuations = 0;
  while (index >= 0 && (buffer[index] & 0xc0) === 0x80 && continuations < 3) {
    index -= 1;
    continuations += 1;
  }
  if (index >= 0) {
    const lead = buffer[index];
    const expected =
      lead < 0x80
        ? 1
        : (lead & 0xe0) === 0xc0
          ? 2
          : (lead & 0xf0) === 0xe0
            ? 3
            : (lead & 0xf8) === 0xf0
              ? 4
              : 1;
    if (end - index < expected) end = index;
  }
  return buffer.subarray(0, end).toString("utf8");
}

/** リモートのパス（POSIX）からファイル名（basename）を取る。 */
export function fileNameForPath(filePath) {
  const trimmed = String(filePath ?? "").replace(/\/+$/, "");
  const name = trimmed.split("/").pop() ?? "";
  return name;
}

/**
 * 元の絶対パスから、報告に埋め込むコールバックパスを作る。
 * 通常ファイルは /file/<デバイスID><元のパス>、ログは
 * /log/<デバイスID><元のパス>。
 */
export function callbackPathFor(deviceId, kind, filePath) {
  const prefix = kind === "logs" ? "/log/" : "/file/";
  return `${prefix}${deviceId}${filePath}`;
}

/**
 * レジストリで解決したパス一覧から、ファイル宣言を作る。
 * 報告には中身（content）を載せず、コールバックパスだけを
 * 埋め込む。戻り値:
 * - properties: status 報告へ同梱する {Files?, Logs?}
 *   （エントリは {type, name, path} のみで、通常ファイルは
 *   type:"file"、ログは type:"logfile"。1件も無ければその
 *   キーは付けない）
 * - entries: 許可リストへ登録する申告内容
 *   [{callbackPath, deviceId, kind, originalPath}]
 * 上限の適用（ouchi の検証に合わせる）:
 * - 最大16件（array 上限。Files / Logs それぞれ）
 * - name（basename）が空・100文字超のものは省く
 * - コールバックパスが1024文字超のものは省く
 */
export function buildFileDeclarations({ filePaths = [], logPaths = [] } = {}, deviceId) {
  const entries = [];
  const build = (paths, kind) => {
    const values = [];
    for (const filePath of paths ?? []) {
      if (values.length >= FILES_MAX_ITEMS) break;
      if (typeof filePath !== "string" || !filePath) continue;
      const name = fileNameForPath(filePath);
      if (!name || name.length > 100) continue;
      const callbackPath = callbackPathFor(deviceId, kind, filePath);
      if (callbackPath.length > 1024) continue;
      values.push({
        type: kind === "logs" ? "logfile" : "file",
        name,
        path: callbackPath,
      });
      entries.push({ callbackPath, deviceId, kind, originalPath: filePath });
    }
    return values.length > 0 ? { type: "array", value: values } : null;
  };
  const properties = {};
  const files = build(filePaths, "files");
  if (files) properties.Files = files;
  const logs = build(logPaths, "logs");
  if (logs) properties.Logs = logs;
  return { properties, entries };
}

/**
 * コールバックの許可リスト。pochi が直近の報告で申告したパス
 * だけを保持し、GET への応答はこのリストとの完全一致でだけ
 * 行う（リクエストされたパス文字列をそのまま読み取りに使わ
 * ない＝任意ファイル読み取り口にしない、という番人条件）。
 * 報告のたびに、そのデバイス分を最新の申告内容へ丸ごと
 * 入れ替える（レジストリからパスが外れたら応答対象からも
 * 外れる）。
 */
export class FileCallbackRegistry {
  #byCallbackPath = new Map();

  /** デバイス1台分の申告を入れ替える。entries は buildFileDeclarations の形に接続情報（ip 等）を足したもの。 */
  replaceForDevice(deviceId, entries) {
    for (const [callbackPath, entry] of this.#byCallbackPath) {
      if (entry.deviceId === deviceId) this.#byCallbackPath.delete(callbackPath);
    }
    for (const entry of entries ?? []) {
      if (entry && typeof entry.callbackPath === "string" && entry.callbackPath) {
        this.#byCallbackPath.set(entry.callbackPath, entry);
      }
    }
  }

  /** コールバックパスの完全一致で申告エントリを引く。無ければ null。 */
  lookup(callbackPath) {
    return this.#byCallbackPath.get(callbackPath) ?? null;
  }

  /** 現在の申告件数（テスト・診断用）。 */
  get size() {
    return this.#byCallbackPath.size;
  }
}
