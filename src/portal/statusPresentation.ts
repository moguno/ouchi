// Presentation helpers for the volatile status feature (backend:
// server/status.ts). Statuses arrive from GET /api/status and the
// portal turns them into a speech bubble on cards and tiles:
//   warning        -> yellow bubble
//   err and above  -> red bubble
//   timed out      -> purple bubble (the unknown state)
// A live entry's message rides in its bubble (description as the
// fallback); a timed-out entry never shows its stored message (it
// would look alive) — the unknown label replaces it.
//
// The device judgement is per device (2026-12-10, replacing the
// per-interface tiers of 2026-12-08): a device has two report
// channels, its reachability ("active" — a plain boolean) and
// its status, and the tiers are (highest first):
//   1. 到達ステータス不明 — the active report timed out
//   2. デバイス情報不明 — the device status timed out
//   3. active NG — a received unreachable (active: false)
//   4. status alarms — the alarms its properties raise
// Timeouts lead (fixed display: stale alarms never cycle while
// a channel is silent), then reachability, then the status's
// own alarms, which the bubble cycles through (the colour is
// the worst alarm's). The status body has no level of its own
// anymore: severity is declared per key as an alarm.
// An abnormal active wins over the status because reachability
// is the more basic fact: a stale healthy status must not mask
// an unreachable device. Device cards exist per network section,
// but every card of a device carries this same judgement.
// Services never aggregate into a device; a service's own bubble
// still follows its own entry (a reported err that later times
// out keeps the red colour but drops the text).
//
// Which status keys a card shows is declared by the reporter:
// the properties carrying `important: true`, in report order
// (2026-12-10 — the portal-side display profile was abolished
// in favour of the flag). The detail popup shows every key.

/** Structured status property value (mirrors server/status.ts;
 * 2026-12-05 design). Behaviour is selected by the type alone.
 * The scalars are single primitive values; a file (2026-12-10)
 * is a composite leaf of its own kind, never a scalar: cards
 * show only its name, the detail popup lists it in its own
 * section and opens the content in a viewer. */
export type StatusPropertyScalar =
  | { type: "int"; value: number; unit?: string; important?: boolean; alarm?: StatusAlarm }
  | { type: "double"; value: number; unit?: string; important?: boolean; alarm?: StatusAlarm }
  | { type: "range-int"; current: number; max: number; unit?: string; important?: boolean; alarm?: StatusAlarm }
  | { type: "range-double"; current: number; max: number; unit?: string; important?: boolean; alarm?: StatusAlarm }
  | { type: "timestamp"; value: string; important?: boolean; alarm?: StatusAlarm }
  | { type: "duration"; seconds: number; important?: boolean; alarm?: StatusAlarm }
  | { type: "string"; value: string; icon?: string; important?: boolean; alarm?: StatusAlarm }
  | { type: "long-string"; value: string; icon?: string; important?: boolean; alarm?: StatusAlarm };

export interface StatusPropertyFile {
  type: "file";
  /** The file's display name. */
  name: string;
  /** The callback path on the reporting plugin:
   * /file/<deviceId>/<real path>. The content is fetched from
   * the plugin when the viewer opens — it never rides the
   * report. */
  path: string;
  important?: boolean;
  alarm?: StatusAlarm;
}

/** A reported log file, a reference of its own type: the
 * reporter treats logs specially (only their tail is served),
 * so the kind rides the type, and its callback path is a
 * /log/<deviceId>/<real path>. The viewer tails logfiles. */
export interface StatusPropertyLogFile {
  type: "logfile";
  /** The log's display name. */
  name: string;
  /** The callback path on the reporting plugin. */
  path: string;
  important?: boolean;
  alarm?: StatusAlarm;
}

/** Either file-like leaf (a plain file or a log file). */
export type StatusPropertyFileLike =
  | StatusPropertyFile
  | StatusPropertyLogFile;

/** The on-device path a callback path points at, for display:
 * the /file/<id>/ or /log/<id>/ prefix stripped. */
export function fileDisplayPath(path: string): string {
  const match = /^\/(?:file|log)\/\d+\/(.+)$/.exec(path);
  return match ? `/${match[1]}` : path;
}

/** An alarm declared on a status property (mirrors
 * server/status.ts): the reporter's threshold judgement for
 * that key. Top-level keys only; the status body itself has
 * no level anymore (2026-12-10). */
export interface StatusAlarm {
  level: string;
  message?: string;
}

export type StatusPropertyLeaf = StatusPropertyScalar | StatusPropertyFileLike;

export type StatusPropertyValue =
  | StatusPropertyLeaf
  | { type: "map"; items: Record<string, StatusPropertyScalar>; important?: boolean; alarm?: StatusAlarm }
  | { type: "array"; value: StatusPropertyLeaf[]; important?: boolean; alarm?: StatusAlarm };

/** Display lines for one property: a single line for scalars, one
 * labelled line per element for arrays. */
/** The keys a device card shows: the reported properties whose
 * `important` flag is set, in report order (2026-12-10). */
export function importantPropertyKeys(
  properties: Record<string, StatusPropertyValue> | undefined,
): string[] {
  return Object.entries(properties ?? {})
    .filter(([, value]) => value.important === true)
    .map(([key]) => key);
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
   * management interface is configured. Unexpected
   * device entries never drive a bubble (2026-12-05 separation). */
  statusExpected?: boolean;
  /** The derived level (server-side): the worst alarm among
   * the entry's properties, healthy for an alarm-free report,
   * null when unreported. The report body has no level. */
  level: string | null;
  description?: string | null;
  properties?: Record<string, StatusPropertyValue>;
  /** ISO timestamp of the last report (startup time before the
   * first one). */
  lastModified?: string;
  /** Device entries only: the reachability ("active") view —
   * a plain boolean fact with its timeout judgement — and
   * whether one is expected (a monitored device with an
   * addressed interface). */
  active?: ActiveEntryView;
  activeExpected?: boolean;
  /** Device attributes (2026-12-06; per-resource endpoints
   * since the 2026-12-10 split): near-static facts reported
   * via PUT /api/devices/:id/spec — capability and naming
   * facts together (the former identity folded in). Read by
   * the detail popup; cards show status properties only. */
  spec?: {
    properties: Record<string, StatusPropertyValue>;
    lastModified: string;
  } | null;
  /** The reporting plugin, resolved server-side for file
   * callbacks: its id and the browser-facing port it announced
   * at join (null port = unfetchable). Null when the last
   * report named no plugin. */
  reporter?: { pluginId: number; port: number | null } | null;
  effectiveLevel: string;
  aggregatedLevel?: string;
  timedOut?: boolean;
}

/** One-line rendering of a structured property value. Range types
 * also carry a 0..1 ratio for the meter (current against max). */
export function formatStatusProperty(
  value: StatusPropertyLeaf,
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
    case "file":
    case "logfile":
      // Cards carry the name only — the content opens from the
      // detail popup's file section, never on a card.
      return { text: value.name };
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

/** The reachability view of one device (mirrors
 * server/status.ts): the reported boolean, its bubble text,
 * and the timeout judgement. effectiveLevel is the derived
 * display level — err for unreachable or timed out, healthy
 * for reachable. */
export interface ActiveEntryView {
  /** Reachable as last reported, or null when nothing was
   * reported. */
  active: boolean | null;
  message?: string | null;
  /** ISO timestamp of the last report (startup time before
   * the first one). */
  lastModified?: string;
  timedOut?: boolean;
  effectiveLevel: string | null;
}

export interface StatusResponseView {
  timeoutSeconds: number;
  devices: StatusEntryView[];
  services: StatusEntryView[];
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

/** One raised alarm of a status entry, in report order: the
 * property key, its level, and its bubble one-liner. */
export interface StatusAlarmInfo {
  key: string;
  level: string;
  message?: string;
}

/** The alarms an entry's top-level properties raise, in report
 * order (2026-12-10: severity lives on the keys, not the body). */
export function statusAlarms(
  entry: Pick<StatusEntryView, "properties">,
): StatusAlarmInfo[] {
  return Object.entries(entry.properties ?? {})
    .filter(([, value]) => value.alarm)
    .map(([key, value]) => ({
      key,
      level: value.alarm!.level,
      message: value.alarm!.message,
    }));
}

function worstAlarmLevelOf(alarms: StatusAlarmInfo[]): string | null {
  let worst: string | null = null;
  for (const alarm of alarms) {
    if (
      worst === null ||
      (STATUS_SEVERITY[alarm.level] ?? 0) > (STATUS_SEVERITY[worst] ?? 0)
    ) {
      worst = alarm.level;
    }
  }
  return worst;
}

export interface StatusBubbleInfo {
  kind: StatusBubbleKind;
  /** Bubble text from the entry that drives this bubble, if any. */
  message?: string;
  /** Fixed bubble text for the unknown (timeout) tiers of the
   * device judgement: the wording names which source went silent. */
  label?: string;
  /** The driving entry's effective level (chip labels). */
  level?: string;
  /** The raised alarms when the status tiers drive the bubble:
   * card bubbles cycle through them (colour = the worst),
   * the detail popup lists them all. */
  alarms?: StatusAlarmInfo[];
}

function infoOf(
  entry: Pick<StatusEntryView, "level" | "effectiveLevel" | "timedOut" | "properties">,
): StatusBubbleInfo | null {
  const kind = statusBubbleKind(entry);
  if (!kind) {
    return null;
  }
  // Timed-out entries never surface their alarms' text: the
  // bubble reads ステータス不明 (or colour only for a reported
  // err that stays red) — stale words must not look alive.
  if (entry.timedOut) {
    return { kind, level: entry.effectiveLevel };
  }
  const alarms = statusAlarms(entry);
  if (alarms.length === 0) {
    return null;
  }
  return { kind, alarms, level: entry.effectiveLevel };
}

/** Network key for interfaces without a known network (the status
 * view's no-network section). */
export const NO_NETWORK_KEY = "__none__";

/** Structural context the device judgement needs beyond the
 * status response itself: which network each interface belongs
 * to, so a device's (single, device-level) judgement can be
 * filed under every network key the device has a card in. */
export interface StatusBubbleStructure {
  interfaceNetworkKey: ReadonlyMap<number, string>;
  interfaceIdsByDevice: ReadonlyMap<number, readonly number[]>;
}

/** Builds the structure context from plain id lists (callers map
 * their portal data into this shape). */
export function statusBubbleStructure(input: {
  interfaces: ReadonlyArray<{
    id: number;
    deviceId: number;
    networkKey: string;
  }>;
}): StatusBubbleStructure {
  const interfaceNetworkKey = new Map<number, string>();
  const interfaceIdsByDevice = new Map<number, number[]>();
  for (const iface of input.interfaces) {
    interfaceNetworkKey.set(iface.id, iface.networkKey);
    const list = interfaceIdsByDevice.get(iface.deviceId) ?? [];
    list.push(iface.id);
    interfaceIdsByDevice.set(iface.deviceId, list);
  }
  return { interfaceNetworkKey, interfaceIdsByDevice };
}

export interface StatusBubbleMaps {
  /** Device judgements keyed `${deviceId}:${networkKey}` — one per
   * device card (cards exist per network section). */
  byDeviceNetwork: Map<string, StatusBubbleInfo>;
  byService: Map<string, StatusBubbleInfo>;
}

/** The tiered judgement for one device (2026-12-10 rule):
 * timeouts lead with a fixed display, then reachability, then
 * the status's alarms — a silent channel must never let stale
 * alarms cycle, and an unreachable device outranks its last
 * metrics. */
function deviceBubble(entry: StatusEntryView): StatusBubbleInfo | null {
  const active = entry.active;
  // Tier 1: the reachability report is silent.
  if (entry.activeExpected && active?.timedOut) {
    return { kind: "timeout", label: "到達ステータス不明" };
  }
  // Tier 2: the device status is silent (expected ones only).
  if (entry.statusExpected !== false && entry.timedOut) {
    return { kind: "timeout", label: "デバイス情報不明" };
  }
  // Tier 3: a received unreachable. The report's own message
  // is the bubble text (the sender's one-liner for exactly
  // this); without one the bubble is colour only.
  if (entry.activeExpected && active && active.active === false) {
    return {
      kind: "alert",
      message: active.message ?? undefined,
      level: "err",
    };
  }
  // Tier 4: the status's alarms, when a status is expected.
  if (entry.statusExpected !== false) {
    const alarms = statusAlarms(entry);
    if (alarms.length > 0) {
      const worst = worstAlarmLevelOf(alarms);
      const kind = worst ? variantOf(worst) : null;
      if (kind && worst) {
        return { kind, alarms, level: worst };
      }
    }
  }
  return null;
}

export function statusBubbleMaps(
  response: StatusResponseView,
  structure: StatusBubbleStructure,
): StatusBubbleMaps {
  const byService = new Map<string, StatusBubbleInfo>();
  for (const entry of response.services ?? []) {
    // Unmonitored services never bubble. Monitored ones keep their
    // own bubble but no longer aggregate into their device.
    if (entry.monitorEnabled !== true) {
      continue;
    }
    const info = infoOf(entry);
    if (info) {
      byService.set(String(entry.id), info);
    }
  }
  const byDeviceNetwork = new Map<string, StatusBubbleInfo>();
  for (const entry of response.devices ?? []) {
    const info = deviceBubble(entry);
    if (!info) {
      continue;
    }
    const ifaceIds =
      structure.interfaceIdsByDevice.get(entry.id) ?? [];
    const networkKeys = new Set<string>();
    for (const id of ifaceIds) {
      const key = structure.interfaceNetworkKey.get(id);
      if (key !== undefined) {
        networkKeys.add(key);
      }
    }
    // A device with no interfaces still gets its judgement filed
    // under the no-network key, where its card lives.
    if (networkKeys.size === 0) {
      networkKeys.add(NO_NETWORK_KEY);
    }
    for (const key of networkKeys) {
      byDeviceNetwork.set(`${entry.id}:${key}`, info);
    }
  }
  return { byDeviceNetwork, byService };
}
