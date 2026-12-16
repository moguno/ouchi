// Runtime status reported by external monitors (2026-11-27 design,
// 2026-12-03 additions). Status is deliberately NOT part of the
// ledger: it lives in this in-memory store only, never touches the
// database or the YAML export, and is gone when the process stops.
// What gets persisted is only the staleness timeout, a normal
// deployment-wide setting (settings.status_timeout_seconds).

export const STATUS_LEVELS = [
  "healthy",
  "debug",
  "info",
  "notice",
  "warning",
  "err",
  "crit",
  "alert",
  "emerg",
] as const;

export type StatusLevel = (typeof STATUS_LEVELS)[number];

export function isStatusLevel(value: unknown): value is StatusLevel {
  return (
    typeof value === "string" &&
    (STATUS_LEVELS as readonly string[]).includes(value)
  );
}

// Severity ranking for aggregation: healthy and the syslog levels at
// or below notice are "no problem" for display purposes; warning and
// above are increasingly severe in syslog order.
const SEVERITY: Record<StatusLevel, number> = {
  healthy: 0,
  debug: 1,
  info: 2,
  notice: 3,
  warning: 4,
  err: 5,
  crit: 6,
  alert: 7,
  emerg: 8,
};

export function statusSeverity(level: StatusLevel): number {
  return SEVERITY[level];
}

export function worstStatusLevel(
  levels: Iterable<StatusLevel | null | undefined>,
): StatusLevel | null {
  let worst: StatusLevel | null = null;
  for (const level of levels) {
    if (!level) continue;
    if (worst === null || SEVERITY[level] > SEVERITY[worst]) {
      worst = level;
    }
  }
  return worst;
}

/** An alarm declared on a status property (2026-12-10 user
 * decision): the reporter's threshold judgement for that key —
 * a warning-or-worse level and a one-line message for the
 * bubble. Alarms live on the top-level keys — with exceptions
 * since 2026-12-13: range-map elements may each carry one,
 * and array (2026-12-14) and map elements followed (user
 * decisions, the same rule spread); the worst element alarm
 * speaks for the whole key. They
 * are the status's only severity signal: the report body has
 * no level of its own anymore. The schema validates the shape
 * wherever the shared property shape is used, but alarms
 * carry meaning only in a device / service status report. */
export interface StatusAlarm {
  level: "warning" | "err" | "crit" | "alert" | "emerg";
  message?: string;
}

export const ALARM_LEVELS: readonly string[] = [
  "warning",
  "err",
  "crit",
  "alert",
  "emerg",
];

// Structured property values (2026-12-05 user design): every value
// carries an explicit type so the portal can compare and render
// metrics without guessing. Behaviour is selected by the type
// alone; there are no style option fields. One cross-type field
// exists (2026-12-10 user decision): the optional `important`
// flag, by which the reporter declares "this key belongs on the
// device status card". The schema accepts it on any property —
// the shared StructuredProperties shape — but it carries display
// meaning only for the device status's top-level keys; the
// detail popup always shows every key. A short-string kind (named string until 2026-12-13) joined
// on 2026-12-06 (user decision) for short reported facts that are
// not metrics — OS name / version and the like — and a long-string
// kind followed the same day for facts the sender knows are long
// (CPU model names), which wrap instead of truncating; free-form
// prose still belongs in the description.
export type StatusPropertyScalar =
  | { type: "int"; value: number; unit?: string; important?: boolean; alarm?: StatusAlarm }
  | { type: "double"; value: number; unit?: string; important?: boolean; alarm?: StatusAlarm }
  | { type: "range-int"; current: number; max: number; unit?: string; important?: boolean; alarm?: StatusAlarm }
  | { type: "range-double"; current: number; max: number; unit?: string; important?: boolean; alarm?: StatusAlarm }
  /** A point in time as an ISO 8601 string — every instant in
   * the API uses the same representation (2026-12-07). Shown as
   * elapsed + absolute. */
  | { type: "timestamp"; value: string; important?: boolean; alarm?: StatusAlarm }
  /** A length of time in seconds (e.g. uptime); shown formatted. */
  | { type: "duration"; seconds: number; important?: boolean; alarm?: StatusAlarm }
  /** A short reported fact (e.g. OS name); shown as-is, at most
   * 100 characters — the same cap as message. The optional icon
   * is an ouchi icon identifier (iconify:<prefix>:<name>, the
   * service-icon reference form) shown beside the text. */
  | { type: "short-string"; value: string; icon?: string; important?: boolean; alarm?: StatusAlarm }
  /** A longer reported fact (e.g. a CPU model name). Same value
   * and icon rules as short-string, but the display wraps it to at
   * most two lines instead of truncating it to one (2026-12-06:
   * the sender declares length semantics through the type,
   * never through a style-like option). */
  | { type: "long-string"; value: string; icon?: string; important?: boolean; alarm?: StatusAlarm };

/** A reported file (a log, a config) as a reference (2026-12-10,
 * callback form, replacing the same day's embedded-content
 * form). Deliberately NOT a scalar (governance ruling): the
 * scalars above are single primitive values, while a file is a
 * composite of name (the file's name — the label where no key
 * names it, e.g. inside an array) and path — a callback path on
 * the reporting plugin, /file/<deviceId>/<real path> or
 * /log/<deviceId>/<real path>. The content itself never rides
 * the report: the portal fetches it from the plugin when the
 * viewer opens. It shares with the scalars only the leaf
 * property: it may stand at the top level or sit inside an
 * array — never in a map, whose key-to-measurement model a
 * document breaks. */
export interface StatusPropertyFile {
  type: "file";
  name: string;
  path: string;
  important?: boolean;
  alarm?: StatusAlarm;
}

/** A reported log file, as a reference of its own type
 * (2026-12-10): the reporter treats logs specially (pochi
 * serves only their tail), so the kind rides the type instead
 * of being recoverable only from the path prefix — a logfile's
 * path is a /log/<deviceId>/... callback, a file's is
 * /file/<deviceId>/..., and a declaration that pairs the wrong
 * prefix with the type is rejected. The portal keys its
 * tailing behaviour on this type. */
export interface StatusPropertyLogFile {
  type: "logfile";
  name: string;
  path: string;
  important?: boolean;
  alarm?: StatusAlarm;
}

/** The callback path grammar: /file/<deviceId>/<real path> or
 * /log/<deviceId>/<real path>. The device segment names the
 * device the file belongs to; the rest is the file's real path
 * on that device (the viewer shows it with the prefix stripped)
 * and may not contain dot segments. */
const FILE_CALLBACK_PATH = /^\/(file|log)\/(\d+)\/(.+)$/;

export function fileCallbackDeviceId(path: string): number | null {
  const match = FILE_CALLBACK_PATH.exec(path);
  if (!match) {
    return null;
  }
  if (match[3].split("/").some((segment) => segment === ".." || segment === ".")) {
    return null;
  }
  return Number(match[2]);
}

/** Which callback namespace a path belongs to: "file" for
 * /file/..., "log" for /log/..., null when the path does not
 * follow the grammar (dot segments included). */
export function fileCallbackKind(path: string): "file" | "log" | null {
  const match = FILE_CALLBACK_PATH.exec(path);
  if (!match || fileCallbackDeviceId(path) === null) {
    return null;
  }
  return match[1] === "log" ? "log" : "file";
}

/** The on-device path a callback path points at, for display:
 * the grammar prefix stripped ("/etc/hosts"). Null when the
 * path does not follow the grammar. */
export function fileDisplayPath(path: string): string | null {
  const match = FILE_CALLBACK_PATH.exec(path);
  return match ? `/${match[3]}` : null;
}

/** Every file leaf in a properties record (top level and array
 * elements — the only places a file may sit) whose callback
 * path names a different device than `deviceId`. A reporter
 * must only ever point at the reported device's own files. */
export function statusFileDeviceIssue(
  properties: StatusProperties,
  deviceId: number,
): string | null {
  const visit = (value: StatusPropertyValue): string | null => {
    if (value.type === "file" || value.type === "logfile") {
      return fileCallbackDeviceId(value.path) === deviceId
        ? null
        : "file の path は報告先デバイスのコールバックパスで指定してください";
    }
    if (value.type === "array") {
      for (const item of value.value) {
        const issue = visit(item);
        if (issue) return issue;
      }
    }
    return null;
  };
  for (const value of Object.values(properties)) {
    const issue = visit(value);
    if (issue) return issue;
  }
  return null;
}

/** A leaf value: a scalar, a file or a log file — what may sit
 * at the top level of a properties record or inside an array. */
export type StatusPropertyLeaf =
  | StatusPropertyScalar
  | StatusPropertyFile
  | StatusPropertyLogFile;

export type StatusPropertyValue =
  | StatusPropertyLeaf
  /** A labelled set of scalar values (e.g. several disks keyed by
   * mount point). Keys are the labels — unique, meaningful
   * identifiers — and insertion order is the display order.
   * Scalars only: a file is not a measurement and never appears
   * here. Items may carry their own alarm (2026-12-14, like
   * array elements); the worst item alarm is the key's alarm
   * for the bubble and the aggregate. */
  | { type: "map"; items: Record<string, StatusPropertyScalar>; important?: boolean; alarm?: StatusAlarm }
  /** An ordered list of leaf values with no labels (e.g. the
   * product names of attached USB devices, or a set of log
   * files). Duplicates are allowed; the order is the display
   * order. Split from map on 2026-12-06 (user decision):
   * enumeration data does not meet the map premise of unique,
   * meaningful keys. Neither nests. Elements may carry their
   * own alarm (2026-12-14, like range-map elements); the
   * worst element alarm is the key's alarm for the bubble
   * and the aggregate. */
  | { type: "array"; value: StatusPropertyLeaf[]; important?: boolean; alarm?: StatusAlarm }
  /** An ordered list of short tokens (2026-12-13, e.g. listening
   * ports "22/tcp"): typed short-string elements like array's,
   * but no icons — the portal renders them inline,
   * comma-separated, on one line instead of one row per
   * element. A collection like map / array: top level only,
   * never nested. */
  | { type: "short-array"; value: Array<{ type: "short-string"; value: string }>; important?: boolean; alarm?: StatusAlarm }
  /** A labelled set of ranges (2026-12-13, e.g. disks by mount
   * point or per-core usage): like a map of range-int /
   * range-double, but the label rides each element and the
   * portal folds it — folded, only the element gauges stand in
   * a row; expanded, one labelled line per element. Elements
   * may carry their own alarm (a nested-alarm exception);
   * the worst element alarm is the key's alarm for the bubble
   * and the aggregate. A collection like map / array: top
   * level only, never nested. */
  | { type: "range-map-int"; value: RangeMapElement[]; important?: boolean; alarm?: StatusAlarm }
  | { type: "range-map-double"; value: RangeMapElement[]; important?: boolean; alarm?: StatusAlarm };

/** One range-map element: a labelled range with an optional
 * alarm of its own. */
export interface RangeMapElement {
  label: string;
  current: number;
  max: number;
  unit?: string;
  alarm?: StatusAlarm;
}

export type StatusProperties = Record<string, StatusPropertyValue>;

const STATUS_PROPERTY_TYPES = new Set([
  "int",
  "double",
  "range-int",
  "range-double",
  "timestamp",
  "duration",
  "short-string",
  "long-string",
  "file",
  "logfile",
  "map",
  "array",
  "short-array",
  "range-map-int",
  "range-map-double",
]);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** The icon on a short-string / long-string value must be an ouchi icon
 * identifier in the service-icon reference form,
 * iconify:<prefix>:<name> with Iconify name parts (mirrors the
 * portal's iconCatalog rules). */
const ICONIFY_NAME_PART = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function stringIconIssue(value: Record<string, unknown>): string | null {
  if (value.icon === undefined) {
    return null;
  }
  const issue = `${value.type} の icon は iconify:<prefix>:<name> 形式で指定してください`;
  if (typeof value.icon !== "string" || !value.icon.startsWith("iconify:")) {
    return issue;
  }
  const id = value.icon.slice("iconify:".length);
  const separator = id.indexOf(":");
  if (separator <= 0) {
    return issue;
  }
  if (
    !ICONIFY_NAME_PART.test(id.slice(0, separator)) ||
    !ICONIFY_NAME_PART.test(id.slice(separator + 1))
  ) {
    return issue;
  }
  return null;
}

function unitIssue(value: Record<string, unknown>): string | null {
  if (
    value.unit !== undefined &&
    (typeof value.unit !== "string" || value.unit.length > 20)
  ) {
    return "unit は20文字以内の文字列で指定してください";
  }
  return null;
}

/** The alarm on one property value, validated: an alarm sits on
 * a top-level key or on a map / array / range-map element
 * (short-array elements never carry one: the key's alarm
 * speaks for the whole value), its level is warning or
 * worse, and its message
 * is the bubble one-liner of at most 100 characters. */
function alarmIssue(
  record: Record<string, unknown>,
  nested: boolean,
): string | null {
  if (record.alarm === undefined) {
    return null;
  }
  if (nested) {
    return "alarm はトップレベルのキーと map / array / range-map の要素にだけ付けられます";
  }
  const alarm = record.alarm;
  if (typeof alarm !== "object" || alarm === null || Array.isArray(alarm)) {
    return "alarm は {level, message} のオブジェクトで指定してください";
  }
  const entry = alarm as Record<string, unknown>;
  for (const key of Object.keys(entry)) {
    if (!["level", "message"].includes(key)) {
      return `alarm に ${key} は含められません`;
    }
  }
  if (
    typeof entry.level !== "string" ||
    !ALARM_LEVELS.includes(entry.level)
  ) {
    return "alarm.level は warning / err / crit / alert / emerg のいずれかで指定してください";
  }
  if (
    entry.message !== undefined &&
    (typeof entry.message !== "string" || entry.message.length > 100)
  ) {
    return "alarm.message は100文字以内の文字列で指定してください";
  }
  return null;
}

/** Validate one structured property value; returns an error message
 * or null when the shape matches its declared type. `nested`
 * marks values inside a collection that may not nest further;
 * map items and array elements are validated un-nested, since
 * they may carry an alarm. */
export function statusPropertyIssue(
  value: unknown,
  nested = false,
): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "値は型付きオブジェクトで指定してください";
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.type !== "string" ||
    !STATUS_PROPERTY_TYPES.has(record.type)
  ) {
    return "type は int / double / range-int / range-double / timestamp / duration / short-string / long-string / file / logfile / map / array / short-array / range-map-int / range-map-double のいずれかで指定してください";
  }
  if (
    record.important !== undefined &&
    typeof record.important !== "boolean"
  ) {
    return "important は真偽値で指定してください";
  }
  const alarm = alarmIssue(record, nested);
  if (alarm) {
    return alarm;
  }
  switch (record.type) {
    case "int":
      if (!Number.isInteger(record.value)) {
        return "int の value は整数で指定してください";
      }
      return unitIssue(record);
    case "double":
      if (!isFiniteNumber(record.value)) {
        return "double の value は数値で指定してください";
      }
      return unitIssue(record);
    case "range-int":
      if (!Number.isInteger(record.current) || !Number.isInteger(record.max)) {
        return "range-int の current / max は整数で指定してください";
      }
      if ((record.max as number) <= 0) {
        return "range-int の max は0より大きくしてください";
      }
      return unitIssue(record);
    case "range-double":
      if (!isFiniteNumber(record.current) || !isFiniteNumber(record.max)) {
        return "range-double の current / max は数値で指定してください";
      }
      if ((record.max as number) <= 0) {
        return "range-double の max は0より大きくしてください";
      }
      return unitIssue(record);
    case "timestamp":
      if (
        typeof record.value !== "string" ||
        Number.isNaN(Date.parse(record.value))
      ) {
        return "timestamp の value はISO 8601形式の日時文字列で指定してください";
      }
      return null;
    case "duration":
      if (!isFiniteNumber(record.seconds) || (record.seconds as number) < 0) {
        return "duration の seconds は0以上の数値（秒）で指定してください";
      }
      return null;
    case "short-string":
    case "long-string":
      if (typeof record.value !== "string") {
        return `${record.type} の value は文字列で指定してください`;
      }
      if (record.value.length > 100) {
        return `${record.type} の value は100文字以内で指定してください`;
      }
      return stringIconIssue(record);
    case "file":
    case "logfile": {
      const kind = record.type === "logfile" ? "log" : "file";
      if (
        typeof record.name !== "string" ||
        record.name.length === 0 ||
        record.name.length > 100
      ) {
        return `${record.type} の name は100文字以内の文字列で指定してください`;
      }
      if (
        typeof record.path !== "string" ||
        record.path.length === 0 ||
        record.path.length > 1024 ||
        fileCallbackKind(record.path) !== kind
      ) {
        return `${record.type} の path は /${kind}/<デバイスID>/<パス> のコールバックパスで指定してください`;
      }
      if (record.content !== undefined) {
        return `${record.type} に content は含められません（内容はコールバックで取得します）`;
      }
      return null;
    }
    case "map": {
      const items = record.items;
      if (
        typeof items !== "object" ||
        items === null ||
        Array.isArray(items)
      ) {
        return "map の items はラベルをキーにしたオブジェクトで指定してください";
      }
      const entries = Object.entries(items);
      if (entries.length === 0 || entries.length > 16) {
        return "map の items は1〜16件で指定してください";
      }
      for (const [label, item] of entries) {
        if (label === "" || label.length > 64) {
          return "map のラベルは64文字以内で指定してください";
        }
        if (
          typeof item === "object" &&
          item !== null &&
          ((item as Record<string, unknown>).type === "file" ||
            (item as Record<string, unknown>).type === "logfile")
        ) {
          return "map の中には file / logfile を入れられません";
        }
        if (
          typeof item === "object" &&
          item !== null &&
          ((item as Record<string, unknown>).type === "array" ||
            (item as Record<string, unknown>).type === "map" ||
            (item as Record<string, unknown>).type === "short-array" ||
            (item as Record<string, unknown>).type === "range-map-int" ||
            (item as Record<string, unknown>).type === "range-map-double")
        ) {
          return "map の中には map / array / short-array / range-map-int / range-map-double を入れられません";
        }
        // Items may carry their own alarm (2026-12-14), so
        // they validate like top-level scalars; collections
        // and files were already rejected above.
        const issue = statusPropertyIssue(item, false);
        if (issue) {
          return `map.${label}: ${issue}`;
        }
      }
      return null;
    }
    case "array": {
      const list = record.value;
      if (!Array.isArray(list)) {
        return "array の value は配列で指定してください";
      }
      if (list.length === 0 || list.length > 16) {
        return "array の value は1〜16件で指定してください";
      }
      for (const [index, item] of list.entries()) {
        if (
          typeof item === "object" &&
          item !== null &&
          ((item as Record<string, unknown>).type === "array" ||
            (item as Record<string, unknown>).type === "map" ||
            (item as Record<string, unknown>).type === "short-array" ||
            (item as Record<string, unknown>).type === "range-map-int" ||
            (item as Record<string, unknown>).type === "range-map-double")
        ) {
          return "array の中には map / array / short-array / range-map-int / range-map-double を入れられません";
        }
        // Elements may carry their own alarm (2026-12-14), so
        // they validate like top-level leaves; collections
        // were already rejected above, so nothing nests.
        const issue = statusPropertyIssue(item, false);
        if (issue) {
          return `array[${index}]: ${issue}`;
        }
      }
      return null;
    }
    case "short-array": {
      const list = record.value;
      if (!Array.isArray(list)) {
        return "short-array の value は配列で指定してください";
      }
      if (list.length === 0 || list.length > 16) {
        return "short-array の value は1〜16件で指定してください";
      }
      for (const [index, item] of list.entries()) {
        if (
          typeof item !== "object" ||
          item === null ||
          Array.isArray(item) ||
          (item as Record<string, unknown>).type !== "short-string" ||
          typeof (item as Record<string, unknown>).value !== "string" ||
          ((item as Record<string, unknown>).value as string).length > 32
        ) {
          return `short-array[${index}] は {type: "short-string", value: 32文字以内の文字列} で指定してください`;
        }
        if ((item as Record<string, unknown>).icon !== undefined) {
          return `short-array[${index}] に icon は付けられません`;
        }
        if ((item as Record<string, unknown>).alarm !== undefined) {
          return "alarm はトップレベルのキーと map / array / range-map の要素にだけ付けられます";
        }
      }
      return null;
    }
    case "range-map-int":
    case "range-map-double": {
      if (nested) {
        return `${record.type} はトップレベルにだけ置けます`;
      }
      const list = record.value;
      if (!Array.isArray(list)) {
        return `${record.type} の value は配列で指定してください`;
      }
      if (list.length === 0 || list.length > 16) {
        return `${record.type} の value は1〜16件で指定してください`;
      }
      const integer = record.type === "range-map-int";
      for (const [index, item] of list.entries()) {
        if (
          typeof item !== "object" ||
          item === null ||
          Array.isArray(item)
        ) {
          return `${record.type}[${index}] は {label, current, max} のオブジェクトで指定してください`;
        }
        const element = item as Record<string, unknown>;
        if (
          typeof element.label !== "string" ||
          element.label === "" ||
          element.label.length > 64
        ) {
          return `${record.type}[${index}] の label は64文字以内の文字列で指定してください`;
        }
        const numbersOk = integer
          ? Number.isInteger(element.current) &&
            Number.isInteger(element.max)
          : isFiniteNumber(element.current) &&
            isFiniteNumber(element.max);
        if (!numbersOk) {
          return `${record.type}[${index}] の current / max は${integer ? "整数" : "数値"}で指定してください`;
        }
        if ((element.max as number) <= 0) {
          return `${record.type}[${index}] の max は0より大きくしてください`;
        }
        const unit = unitIssue(element);
        if (unit) {
          return `${record.type}[${index}]: ${unit}`;
        }
        // An element alarm is validated like a top-level one.
        const elementAlarm = alarmIssue(element, false);
        if (elementAlarm) {
          return `${record.type}[${index}]: ${elementAlarm}`;
        }
      }
      return null;
    }
    default:
      return "type が不正です";
  }
}



/** A status report (2026-12-10 alarm redesign): facts only —
 * a one-line description and the structured properties. The
 * body carries no level and no bubble message of its own:
 * severity lives on the properties' alarms, and the read
 * view's level is derived from them. A reporter that is a
 * registered plugin names itself with pluginId so the portal
 * can call back for the report's file contents. */
export interface StatusReport {
  description: string;
  properties: StatusProperties;
  pluginId?: number;
}

/** The worst alarm level among a report's top-level properties,
 * or null when no key raises one. */
export function worstAlarmLevel(
  properties: StatusProperties,
): StatusLevel | null {
  let worst: StatusLevel | null = null;
  const consider = (level: StatusAlarm["level"] | undefined) => {
    if (level && (worst === null || SEVERITY[level] > SEVERITY[worst])) {
      worst = level;
    }
  };
  for (const value of Object.values(properties)) {
    consider(value.alarm?.level);
    if (value.type === "map") {
      for (const item of Object.values(value.items)) {
        consider(item.alarm?.level);
      }
    }
    if (
      value.type === "array" ||
      value.type === "range-map-int" ||
      value.type === "range-map-double"
    ) {
      for (const element of value.value) {
        consider(element.alarm?.level);
      }
    }
  }
  return worst;
}

/** A device reachability report (2026-12-10, simplified the
 * same day by user decision): a plain boolean — reachable or
 * not — plus the optional bubble text. No level, no
 * description: the sender has nothing more to say than whether
 * the device answered, and finer gradations belong to the
 * device status. */
export interface ActiveReport {
  active: boolean;
  /** Short text shown inside the portal's status bubble when
   * the device is unreachable. Optional; a report without it
   * clears the previous message. */
  message?: string;
}

/** The reachability view of one device: the last reported fact
 * with the timeout judgement applied. An unreachable report and
 * a timeout both read as err in effectiveLevel — unreachable is
 * the basic failure, and silence must not look alive either. */
export interface ActiveView {
  /** Reachable as last reported, or null when nothing was
   * reported. */
  active: boolean | null;
  /** The bubble text as last reported, or null. */
  message: string | null;
  /** ISO timestamp of the last report; the startup time before
   * the first report. */
  lastModified: string;
  /** True when now - lastModified exceeded the timeout (or
   * nothing was ever reported). */
  timedOut: boolean;
  /** err when timed out or reported unreachable, healthy when
   * reported reachable, null when unreported and unjudged. */
  effectiveLevel: StatusLevel | null;
}

export interface StatusEntryView {
  /** The derived level: the worst alarm among the report's
   * properties, healthy when a report without alarms exists,
   * or null when nothing was reported. */
  level: StatusLevel | null;
  description: string | null;
  properties: StatusProperties;
  /** ISO timestamp of the last report; the startup time before the
   * first report (2026-12-03: startup counts as lastModified). */
  lastModified: string;
  /** True when now - lastModified exceeded the timeout. The derived
   * level is kept as-is; effectiveLevel carries the judgement. */
  timedOut: boolean;
  /** level with the timeout judgement applied: err when timed out. */
  effectiveLevel: StatusLevel | null;
  /** The reporting plugin, resolved for file callbacks: its id
   * and the browser-facing port it announced at join (null when
   * it announced none — its files then cannot be fetched).
   * Null when the last report named no plugin. */
  reporter: { pluginId: number; port: number | null } | null;
}

interface StoredEntry extends StatusReport {
  lastModifiedMs: number;
}

/** A device's spec attributes as read back (PUT
 * /api/devices/:id/spec, the one attribute resource since the
 * 2026-12-10 split; the short-lived /file resource was retired
 * the same day when file contents moved to plugin callbacks):
 * near-static capability and naming facts (OS, kernel, CPU
 * model, Machine, Hostname — the former identity folded in).
 * Attributes carry no level and no timeout — they are
 * reference data, not a health signal. */
export interface AttributeView {
  properties: StatusProperties;
  lastModified: string;
}

export class StatusStore {
  private readonly devices = new Map<number, StoredEntry>();
  private readonly services = new Map<number, StoredEntry>();
  private readonly actives = new Map<
    number,
    { active: boolean; message: string | null; lastModifiedMs: number }
  >();
  private readonly specs = new Map<
    number,
    { properties: StatusProperties; lastModifiedMs: number }
  >();
  private readonly now: () => number;
  /** Resolves a reporting plugin's announced browser-facing
   * port for file callbacks; injected by the app (the store
   * itself knows nothing of the plugin registry). */
  private readonly pluginPort: (pluginId: number) => number | null;
  /** Process startup time; the lastModified baseline for entities
   * that have not reported yet. */
  readonly startedAtMs: number;

  constructor(
    now: () => number = Date.now,
    pluginPort: (pluginId: number) => number | null = () => null,
  ) {
    this.now = now;
    this.pluginPort = pluginPort;
    this.startedAtMs = now();
  }

  reportDevice(id: number, report: StatusReport): StatusEntryView {
    return this.report(this.devices, id, report);
  }

  reportService(id: number, report: StatusReport): StatusEntryView {
    return this.report(this.services, id, report);
  }

  /** Device spec attributes (2026-12-06): near-static facts
   * reported separately from the status. Memory-only like the
   * status, but kept in their own store: no level, no timeout
   * judgement, no aggregation. Every report replaces the
   * properties wholesale and refreshes the received time,
   * mirroring the status store's semantics. */
  reportSpec(id: number, properties: StatusProperties): AttributeView {
    this.specs.set(id, {
      properties: { ...properties },
      lastModifiedMs: this.now(),
    });
    return this.specView(id)!;
  }

  specView(id: number): AttributeView | null {
    const entry = this.specs.get(id);
    if (!entry) {
      return null;
    }
    return {
      properties: { ...entry.properties },
      lastModified: new Date(entry.lastModifiedMs).toISOString(),
    };
  }

  /** Device reachability ("active") lives in its own store
   * (2026-12-05 payload separation, moved from per-interface
   * monitoring to the device on 2026-12-10): the report is a
   * plain boolean plus an optional message — never properties,
   * never a level; metrics and gradations belong to the device
   * status. The channel stays separate from the status on
   * purpose: reachability must be reportable exactly when the
   * status could not be collected. */
  reportActive(id: number, report: ActiveReport): ActiveView {
    this.actives.set(id, {
      active: report.active,
      message: report.message ?? null,
      lastModifiedMs: this.now(),
    });
    return this.activeView(id, 0);
  }

  private report(
    store: Map<number, StoredEntry>,
    id: number,
    report: StatusReport,
  ): StatusEntryView {
    // Every update refreshes lastModified, even when the content
    // is unchanged: it means "last received at".
    const entry: StoredEntry = {
      ...report,
      properties: { ...report.properties },
      lastModifiedMs: this.now(),
    };
    store.set(id, entry);
    return this.view(entry, 0);
  }

  deviceView(id: number, timeoutMs: number): StatusEntryView {
    return this.view(this.devices.get(id), timeoutMs);
  }

  serviceView(id: number, timeoutMs: number): StatusEntryView {
    return this.view(this.services.get(id), timeoutMs);
  }

  activeView(id: number, timeoutMs: number): ActiveView {
    const entry = this.actives.get(id);
    const lastModifiedMs = entry?.lastModifiedMs ?? this.startedAtMs;
    // Never reported counts as timed out from the start, like
    // the status views: a monitored device is unknown until its
    // first report arrives.
    const timedOut =
      entry === undefined ||
      (timeoutMs > 0 && this.now() - lastModifiedMs > timeoutMs);
    const active = entry?.active ?? null;
    return {
      active,
      message: entry?.message ?? null,
      lastModified: new Date(lastModifiedMs).toISOString(),
      timedOut,
      effectiveLevel: timedOut
        ? "err"
        : active === null
          ? null
          : active
            ? "healthy"
            : "err",
    };
  }

  private view(
    entry: StoredEntry | undefined,
    timeoutMs: number,
  ): StatusEntryView {
    const lastModifiedMs = entry?.lastModifiedMs ?? this.startedAtMs;
    // Never reported counts as timed out from the start (2026-12-04:
    // right after ouchi starts, everything monitored is in the
    // unknown state until its first report arrives).
    const timedOut =
      entry === undefined ||
      (timeoutMs > 0 && this.now() - lastModifiedMs > timeoutMs);
    // The level is derived, never reported: the worst alarm the
    // report's properties raise, or healthy for a report that
    // raises none (2026-12-10 alarm redesign).
    const level = entry
      ? (worstAlarmLevel(entry.properties) ?? "healthy")
      : null;
    return {
      level,
      description: entry?.description ?? null,
      properties: entry ? { ...entry.properties } : {},
      lastModified: new Date(lastModifiedMs).toISOString(),
      timedOut,
      effectiveLevel: timedOut ? "err" : level,
      reporter:
        entry?.pluginId !== undefined
          ? {
              pluginId: entry.pluginId,
              port: this.pluginPort(entry.pluginId),
            }
          : null,
    };
  }
}
