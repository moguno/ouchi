// Presentation helpers for the volatile status feature (backend:
// server/status.ts). Statuses arrive from GET /api/status and the
// portal turns them into a speech bubble on cards and tiles:
//   warning        -> yellow bubble
//   err and above  -> red bubble
//   timed out      -> purple bubble labelled ステータス不明
// A live entry's message rides in its bubble; a timed-out entry
// never shows its stored message (it would look alive) — the
// timeout label replaces it, and a reported err that later times
// out keeps the red colour but drops the text. Anything milder
// shows nothing; timeout outranks warning.

/** Structured status property value (mirrors server/status.ts;
 * 2026-12-05 design). Behaviour is selected by the type alone. */
export type StatusPropertyScalar =
  | { type: "int"; value: number; unit?: string }
  | { type: "double"; value: number; unit?: string }
  | { type: "range-int"; current: number; max: number; unit?: string }
  | { type: "range-double"; current: number; max: number; unit?: string }
  | { type: "timestamp"; value: string }
  | { type: "duration"; seconds: number }
  | { type: "string"; value: string; icon?: string }
  | { type: "long-string"; value: string; icon?: string };

export type StatusPropertyValue =
  | StatusPropertyScalar
  | { type: "map"; items: Record<string, StatusPropertyScalar> }
  | { type: "array"; value: StatusPropertyScalar[] };

/** Display lines for one property: a single line for scalars, one
 * labelled line per element for arrays. */
/** One display-profile entry (mirrors the settings shape). */
export interface StatusCardKeyView {
  key: string;
  label?: string;
}

/** Resolves the display profile against the keys one device
 * actually reported (2026-12-06 user semantics): an unset
 * profile shows nothing — never everything — and a "*" entry
 * expands, at its position, to every reported key the profile
 * does not name, in report order. Named keys always render
 * (as "—" while unreported). */
export function resolveStatusCardKeys(
  configured: StatusCardKeyView[],
  reportedKeys: string[],
): StatusCardKeyView[] {
  const named = new Set(configured.map((entry) => entry.key));
  const resolved: StatusCardKeyView[] = [];
  for (const entry of configured) {
    if (entry.key === "*") {
      for (const key of reportedKeys) {
        if (!named.has(key)) {
          resolved.push({ key });
        }
      }
    } else {
      resolved.push(entry);
    }
  }
  return resolved;
}

export function statusPropertyRows(
  value: StatusPropertyValue,
  nowMs: number = Date.now(),
): Array<{
  label?: string;
  text: string;
  ratio?: number;
  icon?: string;
  wrap?: boolean;
}> {
  if (value.type === "map") {
    return Object.entries(value.items).map(([label, item]) => ({
      label,
      ...formatStatusProperty(item, nowMs),
    }));
  }
  if (value.type === "array") {
    return value.value.map((item) => formatStatusProperty(item, nowMs));
  }
  return [formatStatusProperty(value, nowMs)];
}

export interface StatusEntryView {
  id: number;
  deviceId?: number | null;
  monitorEnabled?: boolean;
  /** Device entries only: a status report is expected because an
   * information-retrieval interface is configured. Unexpected
   * device entries never drive a bubble (2026-12-05 separation). */
  statusExpected?: boolean;
  level: string | null;
  description?: string | null;
  message?: string | null;
  properties?: Record<string, StatusPropertyValue>;
  /** ISO timestamp of the last report (startup time before the
   * first one). */
  lastModified?: string;
  /** Device spec (2026-12-06): near-static identity properties
   * reported via PUT /api/devices/:id/spec. Read by the future
   * detail view; cards show status properties only. */
  spec?: {
    properties: Record<string, StatusPropertyValue>;
    lastModified: string;
  } | null;
  effectiveLevel: string;
  aggregatedLevel?: string;
  timedOut?: boolean;
}

/** One-line rendering of a structured property value. Range types
 * also carry a 0..1 ratio for the meter (current against max). */
export function formatStatusProperty(
  value: StatusPropertyScalar,
  nowMs: number = Date.now(),
): { text: string; ratio?: number; icon?: string; wrap?: boolean } {
  const unit = "unit" in value && value.unit ? ` ${value.unit}` : "";
  switch (value.type) {
    case "int":
      return { text: `${Math.trunc(value.value)}${unit}` };
    case "double":
      return { text: `${value.value}${unit}` };
    case "range-int":
    case "range-double": {
      const format =
        value.type === "range-int"
          ? (n: number) => `${Math.trunc(n)}`
          : (n: number) => `${n}`;
      return {
        text: `${format(value.current)} / ${format(value.max)}${unit}`,
        ratio: value.max > 0 ? value.current / value.max : undefined,
      };
    }
    case "timestamp": {
      const atMs = Date.parse(value.value);
      const absolute = new Date(atMs).toLocaleString("ja-JP");
      return { text: `${formatElapsed(nowMs - atMs)}（${absolute}）` };
    }
    case "duration":
      return { text: formatDuration(value.seconds) };
    case "string":
      return { text: value.value, icon: value.icon };
    case "long-string":
      return { text: value.value, icon: value.icon, wrap: true };
    default:
      return { text: "" };
  }
}

/** "3分前" style elapsed label; negative spans (clock skew) read as
 * "たった今". */
export function formatElapsed(ms: number): string {
  if (ms < 60_000) return "たった今";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}分前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}時間前`;
  const days = Math.floor(hours / 24);
  return `${days}日前`;
}

/** "13日" / "3時間" / "45分" / "30秒" — the largest whole unit. */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  if (total < 60) return `${total}秒`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes}分`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}時間`;
  const days = Math.floor(hours / 24);
  return `${days}日`;
}

export interface StatusResponseView {
  timeoutSeconds: number;
  devices: StatusEntryView[];
  services: StatusEntryView[];
  /** Reachability monitoring entries, one per interface. */
  interfaces?: StatusEntryView[];
}

const STATUS_SEVERITY: Record<string, number> = {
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

export type StatusBubbleKind = "warning" | "alert" | "timeout";

const KIND_RANK: Record<StatusBubbleKind, number> = {
  warning: 1,
  timeout: 2,
  alert: 3,
};

function variantOf(level?: string | null): StatusBubbleKind | null {
  if (!level) {
    return null;
  }
  const severity = STATUS_SEVERITY[level];
  if (severity === undefined || severity < STATUS_SEVERITY.warning) {
    return null;
  }
  return severity >= STATUS_SEVERITY.err ? "alert" : "warning";
}

// One entry's own bubble: a timeout turns the bubble purple unless a
// genuine err+ was reported (that stays red).
export function statusBubbleKind(
  entry: Pick<StatusEntryView, "level" | "effectiveLevel" | "timedOut">,
): StatusBubbleKind | null {
  if (entry.timedOut) {
    return variantOf(entry.level) === "alert" ? "alert" : "timeout";
  }
  return variantOf(entry.effectiveLevel);
}

export interface StatusBubbleInfo {
  kind: StatusBubbleKind;
  /** Bubble text from the entry that drives this bubble, if any. */
  message?: string;
}

function infoOf(
  entry: Pick<StatusEntryView, "level" | "effectiveLevel" | "timedOut" | "message">,
): StatusBubbleInfo | null {
  const kind = statusBubbleKind(entry);
  if (!kind) {
    return null;
  }
  // Timed-out entries never surface their stored message: the
  // bubble reads ステータス不明 (or colour only for a reported err
  // that stays red). The message itself is kept server-side and
  // the next report overwrites it.
  return {
    kind,
    message: entry.timedOut ? undefined : (entry.message ?? undefined),
  };
}

// The worse of two bubble infos. Ties keep the first (callers pass
// the entity itself before its children, so its own message wins).
function worseInfo(
  a: StatusBubbleInfo | null,
  b: StatusBubbleInfo | null,
): StatusBubbleInfo | null {
  if (!a) return b;
  if (!b) return a;
  return KIND_RANK[b.kind] > KIND_RANK[a.kind] ? b : a;
}

export interface StatusBubbleMaps {
  byDevice: Map<string, StatusBubbleInfo>;
  byService: Map<string, StatusBubbleInfo>;
}

export function statusBubbleMaps(
  response: StatusResponseView,
): StatusBubbleMaps {
  const byService = new Map<string, StatusBubbleInfo>();
  const serviceInfoByDevice = new Map<string, StatusBubbleInfo>();
  for (const entry of response.services) {
    // Unmonitored services never bubble and never feed aggregation.
    if (entry.monitorEnabled !== true) {
      continue;
    }
    const info = infoOf(entry);
    if (!info) {
      continue;
    }
    byService.set(String(entry.id), info);
    if (entry.deviceId !== null && entry.deviceId !== undefined) {
      const key = String(entry.deviceId);
      serviceInfoByDevice.set(
        key,
        worseInfo(serviceInfoByDevice.get(key) ?? null, info)!,
      );
    }
  }
  const interfaceInfoByDevice = new Map<string, StatusBubbleInfo>();
  for (const entry of response.interfaces ?? []) {
    // Unmonitored interfaces never bubble and never feed aggregation.
    if (entry.monitorEnabled !== true) {
      continue;
    }
    const info = infoOf(entry);
    if (!info) {
      continue;
    }
    if (entry.deviceId !== null && entry.deviceId !== undefined) {
      const key = String(entry.deviceId);
      interfaceInfoByDevice.set(
        key,
        worseInfo(interfaceInfoByDevice.get(key) ?? null, info)!,
      );
    }
  }
  const byDevice = new Map<string, StatusBubbleInfo>();
  for (const entry of response.devices) {
    // The device's own status counts only when a report is expected
    // (an information-retrieval interface is configured). Reachability
    // and services merge in afterwards; ties keep the earlier source,
    // so the device's own message wins over its children's.
    const own =
      entry.statusExpected === false ? null : infoOf(entry);
    const info = worseInfo(
      worseInfo(own, interfaceInfoByDevice.get(String(entry.id)) ?? null),
      serviceInfoByDevice.get(String(entry.id)) ?? null,
    );
    if (info) {
      byDevice.set(String(entry.id), info);
    }
  }
  return { byDevice, byService };
}
