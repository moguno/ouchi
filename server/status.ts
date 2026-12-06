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

// Structured property values (2026-12-05 user design): every value
// carries an explicit type so the portal can compare and render
// metrics without guessing. Behaviour is selected by the type
// alone; there are no style option fields. A string kind joined
// on 2026-12-06 (user decision) for short reported facts that are
// not metrics — OS name / version and the like — and a long-string
// kind followed the same day for facts the sender knows are long
// (CPU model names), which wrap instead of truncating; free-form
// prose still belongs in description / message.
export type StatusPropertyScalar =
  | { type: "int"; value: number; unit?: string }
  | { type: "double"; value: number; unit?: string }
  | { type: "range-int"; current: number; max: number; unit?: string }
  | { type: "range-double"; current: number; max: number; unit?: string }
  /** A point in time as an ISO 8601 string — every instant in
   * the API uses the same representation (2026-12-07). Shown as
   * elapsed + absolute. */
  | { type: "timestamp"; value: string }
  /** A length of time in seconds (e.g. uptime); shown formatted. */
  | { type: "duration"; seconds: number }
  /** A short reported fact (e.g. OS name); shown as-is, at most
   * 100 characters — the same cap as message. The optional icon
   * is an ouchi icon identifier (iconify:<prefix>:<name>, the
   * service-icon reference form) shown beside the text. */
  | { type: "string"; value: string; icon?: string }
  /** A longer reported fact (e.g. a CPU model name). Same value
   * and icon rules as string, but the display wraps it to at
   * most two lines instead of truncating it to one (2026-12-06:
   * the sender declares length semantics through the type,
   * never through a style-like option). */
  | { type: "long-string"; value: string; icon?: string };

export type StatusPropertyValue =
  | StatusPropertyScalar
  /** A labelled set of scalar values (e.g. several disks keyed by
   * mount point). Keys are the labels — unique, meaningful
   * identifiers — and insertion order is the display order. */
  | { type: "map"; items: Record<string, StatusPropertyScalar> }
  /** An ordered list of scalar values with no labels (e.g. the
   * product names of attached USB devices). Duplicates are
   * allowed; the order is the display order. Split from map on
   * 2026-12-06 (user decision): enumeration data does not meet
   * the map premise of unique, meaningful keys. Neither nests. */
  | { type: "array"; value: StatusPropertyScalar[] };

export type StatusProperties = Record<string, StatusPropertyValue>;

const STATUS_PROPERTY_TYPES = new Set([
  "int",
  "double",
  "range-int",
  "range-double",
  "timestamp",
  "duration",
  "string",
  "long-string",
  "map",
  "array",
]);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** The icon on a string / long-string value must be an ouchi icon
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

/** Validate one structured property value; returns an error message
 * or null when the shape matches its declared type. */
export function statusPropertyIssue(value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "値は型付きオブジェクトで指定してください";
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.type !== "string" ||
    !STATUS_PROPERTY_TYPES.has(record.type)
  ) {
    return "type は int / double / range-int / range-double / timestamp / duration / string / long-string / map / array のいずれかで指定してください";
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
    case "string":
    case "long-string":
      if (typeof record.value !== "string") {
        return `${record.type} の value は文字列で指定してください`;
      }
      if (record.value.length > 100) {
        return `${record.type} の value は100文字以内で指定してください`;
      }
      return stringIconIssue(record);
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
          ((item as Record<string, unknown>).type === "array" ||
            (item as Record<string, unknown>).type === "map")
        ) {
          return "map の中には map / array を入れられません";
        }
        const issue = statusPropertyIssue(item);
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
            (item as Record<string, unknown>).type === "map")
        ) {
          return "array の中には map / array を入れられません";
        }
        const issue = statusPropertyIssue(item);
        if (issue) {
          return `array[${index}]: ${issue}`;
        }
      }
      return null;
    }
    default:
      return "type が不正です";
  }
}

export interface StatusReport {
  level: StatusLevel;
  description: string;
  /** Short text shown inside the portal's status bubble. Optional;
   * a report without it clears the previous message. */
  message?: string;
  properties: StatusProperties;
}

export interface StatusEntryView {
  /** The level as last reported, or null when nothing was reported. */
  level: StatusLevel | null;
  description: string | null;
  /** The bubble text as last reported, or null. Kept while timed out
   * (it is the last known word, shown in the purple bubble). */
  message: string | null;
  properties: StatusProperties;
  /** ISO timestamp of the last report; the startup time before the
   * first report (2026-12-03: startup counts as lastModified). */
  lastModified: string;
  /** True when now - lastModified exceeded the timeout. The reported
   * level is kept as-is; effectiveLevel carries the judgement. */
  timedOut: boolean;
  /** level with the timeout judgement applied: err when timed out. */
  effectiveLevel: StatusLevel | null;
}

interface StoredEntry extends StatusReport {
  lastModifiedMs: number;
}

/** A device's spec as read back: the reported properties and when
 * they were last received. Spec carries no level and no timeout —
 * it is reference data, not a health signal. */
export interface SpecView {
  properties: StatusProperties;
  lastModified: string;
}

export class StatusStore {
  private readonly devices = new Map<number, StoredEntry>();
  private readonly services = new Map<number, StoredEntry>();
  private readonly interfaces = new Map<number, StoredEntry>();
  private readonly specs = new Map<
    number,
    { properties: StatusProperties; lastModifiedMs: number }
  >();
  private readonly now: () => number;
  /** Process startup time; the lastModified baseline for entities
   * that have not reported yet. */
  readonly startedAtMs: number;

  constructor(now: () => number = Date.now) {
    this.now = now;
    this.startedAtMs = now();
  }

  reportDevice(id: number, report: StatusReport): StatusEntryView {
    return this.report(this.devices, id, report);
  }

  reportService(id: number, report: StatusReport): StatusEntryView {
    return this.report(this.services, id, report);
  }

  /** Device spec (2026-12-06): near-static identity properties
   * (OS, kernel, CPU model, …) reported separately from the
   * status. Memory-only like the status, but kept in its own
   * store: no level, no timeout judgement, no aggregation. Every
   * report replaces the properties wholesale and refreshes the
   * received time, mirroring the status store's semantics. */
  reportSpec(id: number, properties: StatusProperties): SpecView {
    this.specs.set(id, {
      properties: { ...properties },
      lastModifiedMs: this.now(),
    });
    return this.specView(id)!;
  }

  specView(id: number): SpecView | null {
    const entry = this.specs.get(id);
    if (!entry) {
      return null;
    }
    return {
      properties: { ...entry.properties },
      lastModified: new Date(entry.lastModifiedMs).toISOString(),
    };
  }

  /** Reachability monitoring lives in its own store (2026-12-05
   * payload separation): interface reports carry a level only,
   * never properties — metrics belong to the device status. */
  reportInterface(id: number, report: StatusReport): StatusEntryView {
    return this.report(this.interfaces, id, report);
  }

  private report(
    store: Map<number, StoredEntry>,
    id: number,
    report: StatusReport,
  ): StatusEntryView {
    // Every update refreshes lastModified, even when the level and
    // description are unchanged: it means "last received at".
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

  interfaceView(id: number, timeoutMs: number): StatusEntryView {
    return this.view(this.interfaces.get(id), timeoutMs);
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
    const level = entry?.level ?? null;
    return {
      level,
      description: entry?.description ?? null,
      message: entry?.message ?? null,
      properties: entry ? { ...entry.properties } : {},
      lastModified: new Date(lastModifiedMs).toISOString(),
      timedOut,
      effectiveLevel: timedOut ? "err" : level,
    };
  }
}
