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
// its status. Since 2026-12-28 they are independent bubble
// items rather than tiers that mask each other:
//   - active NG — a red bubble carrying the report's message
//   - active timeout — a purple 到達ステータス不明 bubble
//   - status timeout — a purple ステータス取得できません bubble
//   - status alarms — yellow/red bubbles cycling per alarm
// When several items coexist the bubble cycles through them
// (reachability first), so a status gap never hides an
// unreachable device and vice versa. Stale alarms themselves
// never cycle: a timed-out status contributes only its fixed
// unavailable item. The status body has no level of its own:
// severity is declared per key as an alarm. Device cards exist
// per network section, but every card of a device carries this
// same judgement.
// Services never aggregate into a device; a service's own bubble
// still follows its own entry (a reported err that later times
// out keeps the red colour but drops the text).
//
// Which status keys a card shows is declared by the reporter:
// the properties carrying `important: true`, in report order
// (2026-12-10 — the portal-side display profile was abolished
// in favour of the flag). The detail popup shows every key.
// Since 2026-12-13 the reporting plugin may also declare
// display.<slug> select properties for projects (values in the
// project's instruction layer): important = card + detail +
// bubble, normal = detail + bubble, hidden = no row, no
// bubble, no share in the aggregate level or the detail alarm
// band ("that metric never makes noise"). Resolution order:
// project instruction layer, then the schema default, then the
// reported `important` flag, then normal. A reporter without
// display declarations keeps the flag behaviour exactly.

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
  | { type: "short-string"; value: string; icon?: string; important?: boolean; alarm?: StatusAlarm }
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
 * that key. Top-level keys and map / array / range-map
 * elements;
 * the status body itself has no level anymore (2026-12-10). */
export interface StatusAlarm {
  level: string;
  message?: string;
}

export type StatusPropertyLeaf = StatusPropertyScalar | StatusPropertyFileLike;

export type StatusPropertyValue =
  | StatusPropertyLeaf
  /** A labelled set of scalars; items may carry their own
   * alarm (2026-12-14), the worst speaking for the key. */
  | { type: "map"; items: Record<string, StatusPropertyScalar>; important?: boolean; alarm?: StatusAlarm }
  /** An ordered list of leaves; elements may carry their own
   * alarm (2026-12-14), the worst speaking for the key. */
  | { type: "array"; value: StatusPropertyLeaf[]; important?: boolean; alarm?: StatusAlarm }
  /** Short tokens rendered inline, comma-separated (2026-12-13). */
  | { type: "short-array"; value: Array<{ type: "short-string"; value: string }>; important?: boolean; alarm?: StatusAlarm }
  /** A labelled set of ranges (2026-12-13): folded to a row of
   * element gauges on cards and in the detail popup, expanded
   * to one labelled line per element in the popup. Elements
   * may carry their own alarm; the worst speaks for the key. */
  | { type: "range-map-int"; value: RangeMapElement[]; important?: boolean; alarm?: StatusAlarm }
  | { type: "range-map-double"; value: RangeMapElement[]; important?: boolean; alarm?: StatusAlarm };

/** One range-map element: a labelled range, optionally
 * alarmed on its own. */
export interface RangeMapElement {
  label: string;
  current: number;
  max: number;
  unit?: string;
  alarm?: StatusAlarm;
}

export function isRangeMapValue(
  value: StatusPropertyValue,
): value is Extract<
  StatusPropertyValue,
  { type: "range-map-int" | "range-map-double" }
> {
  return (
    value.type === "range-map-int" ||
    value.type === "range-map-double"
  );
}

/** Whether a property belongs in the detail popup's file
 * section: a single file/logfile, or an array made only of
 * them (pochi's Files / Logs). Such properties render there
 * alone — the resources section's generic rows skip them, so
 * a file never appears twice in the popup. A mixed array is
 * not a file property and stays a generic row. */
export function isFilePropertyValue(
  value: StatusPropertyValue,
): boolean {
  return (
    value.type === "file" ||
    value.type === "logfile" ||
    (value.type === "array" &&
      value.value.length > 0 &&
      value.value.every(
        (item) => item.type === "file" || item.type === "logfile",
      ))
  );
}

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

/** The three display modes a display.<slug> select chooses
 * (2026-12-13). */
export type DisplayMode = "important" | "normal" | "hidden";

/** The slice of a plugin declaration the display convention
 * reads (structural, so PluginViewData fits as-is). */
export interface DisplayDeclarationView {
  name: string;
  default?: unknown;
}

export interface DisplayPluginView {
  id: number;
  name: string | null;
  propertySchema?: {
    projects?: readonly DisplayDeclarationView[];
  };
}

/** What display resolution needs beyond the status snapshot:
 * the active project's instruction layer (where display.*
 * values live) and the registered plugins (their names and
 * projects declarations). Absent either, every key falls back
 * to the reported `important` flag. */
export interface StatusDisplayContext {
  instructionProperties?: Record<string, string>;
  plugins?: readonly DisplayPluginView[];
}

/** Slug form of a status key, for matching display.<slug>
 * declarations: lowercased, every run of non-alphanumerics
 * becomes one "-", leading/trailing "-" stripped. "Package
 * id 0" reads "package-id-0"; a key with no alphanumerics
 * slugs to "" and matches nothing. */
export function displaySlug(key: string): string {
  return key
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function asDisplayMode(value: unknown): DisplayMode | null {
  return value === "important" ||
    value === "normal" ||
    value === "hidden"
    ? value
    : null;
}

/** The display mode of every reported key of one entry.
 * The reporter's projects declarations named display.<slug>
 * are matched against the slug of each status key; on a slug
 * collision the first declaration wins, and status keys that
 * slug alike share that one declaration. Resolution per key:
 * the project instruction value
 * "<plugin>.display.<slug>", then the declaration's default,
 * then the reported `important` flag, then normal. Invalid
 * stored values fall through to the next source. */
export function resolveDisplayModes(
  entry: Pick<StatusEntryView, "properties" | "reporter">,
  display?: StatusDisplayContext,
): Map<string, DisplayMode> {
  const modes = new Map<string, DisplayMode>();
  const plugin = entry.reporter
    ? display?.plugins?.find(
        (candidate) => candidate.id === entry.reporter!.pluginId,
      )
    : undefined;
  const declarations = new Map<string, DisplayDeclarationView>();
  if (plugin?.name) {
    for (const declaration of plugin.propertySchema?.projects ??
      []) {
      if (!declaration.name.startsWith("display.")) continue;
      const slug = displaySlug(
        declaration.name.slice("display.".length),
      );
      if (slug && !declarations.has(slug)) {
        declarations.set(slug, declaration);
      }
    }
  }
  for (const [key, value] of Object.entries(
    entry.properties ?? {},
  )) {
    let mode: DisplayMode | null = null;
    const declaration =
      plugin?.name && declarations.size > 0
        ? declarations.get(displaySlug(key))
        : undefined;
    if (declaration && plugin?.name) {
      mode =
        asDisplayMode(
          display?.instructionProperties?.[
            `${plugin.name}.${declaration.name}`
          ],
        ) ?? asDisplayMode(declaration.default);
    }
    mode ??= value.important === true ? "important" : "normal";
    modes.set(key, mode);
  }
  return modes;
}

/** The keys a card shows under the display convention: the
 * important ones, in report order. */
export function cardPropertyKeys(
  properties: Record<string, StatusPropertyValue> | undefined,
  modes: ReadonlyMap<string, DisplayMode>,
): string[] {
  return Object.keys(properties ?? {}).filter(
    (key) => modes.get(key) === "important",
  );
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
  alarmLevel?: string;
}> {
  if (value.type === "map") {
    return Object.entries(value.items).map(([label, item]) => ({
      label,
      ...formatStatusProperty(item, nowMs),
      alarmLevel: item.alarm?.level,
    }));
  }
  if (value.type === "array") {
    return value.value.map((item) => ({
      ...formatStatusProperty(item, nowMs),
      alarmLevel: item.alarm?.level,
    }));
  }
  if (value.type === "short-array") {
    return [{ text: value.value.map((item) => item.value).join(", ") }];
  }
  if (isRangeMapValue(value)) {
    const format =
      value.type === "range-map-int"
        ? (n: number) => `${Math.trunc(n)}`
        : (n: number) => `${n}`;
    return value.value.map((element) => ({
      label: element.label,
      text: `${format(element.current)} / ${format(element.max)}${element.unit ? ` ${element.unit}` : ""}`,
      ratio:
        element.max > 0 ? element.current / element.max : undefined,
      alarmLevel: element.alarm?.level,
    }));
  }
  return [formatStatusProperty(value, nowMs)];
}

export interface StatusEntryView {
  id: number;
  deviceId?: number | null;
  monitorEnabled?: boolean;
  /** Device entries only: the split monitoring switches.
   * The bubble judgement follows these per channel (with
   * activeExpected / statusExpected); absent = derive from
   * the expected flags alone (older responses). */
  activeEnabled?: boolean;
  statusEnabled?: boolean;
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
    case "short-string":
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

/** The display variant of one property's alarm level, for
 * tinting the alarmed row's value (2026-12-12): warning is
 * amber, err and above is red, anything milder is untinted —
 * the same thresholds the bubble uses. */
export function alarmVariant(
  level?: string | null,
): "warning" | "alert" | null {
  const variant = variantOf(level);
  return variant === "timeout" ? null : variant;
}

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

/** The alarm that speaks for one property: its own, or — for an
 * map / array / range-map — the worst element alarm when
 * that is worse (2026-12-13, array and map 2026-12-14).
 * The message follows the winning alarm. */
export function propertyAlarm(
  value: StatusPropertyValue,
): StatusAlarm | undefined {
  let worst = value.alarm;
  const elements =
    value.type === "map"
      ? Object.values(value.items)
      : value.type === "array" || isRangeMapValue(value)
        ? value.value
        : [];
  for (const element of elements) {
    if (
      element.alarm &&
      (!worst ||
        (STATUS_SEVERITY[element.alarm.level] ?? 0) >
          (STATUS_SEVERITY[worst.level] ?? 0))
    ) {
      worst = element.alarm;
    }
  }
  return worst;
}

/** The alarms an entry's top-level properties raise, in report
 * order (2026-12-10: severity lives on the keys, not the body;
 * a map's / array's / range-map's worst element alarm
 * speaks for its key).
 * Hidden keys never raise: their alarms stay out of the
 * bubble, the aggregate and the detail alarm band alike. */
export function statusAlarms(
  entry: Pick<StatusEntryView, "properties">,
  modes?: ReadonlyMap<string, DisplayMode>,
): StatusAlarmInfo[] {
  return Object.entries(entry.properties ?? {})
    .filter(
      ([key, value]) =>
        propertyAlarm(value) && modes?.get(key) !== "hidden",
    )
    .map(([key, value]) => {
      const alarm = propertyAlarm(value)!;
      return { key, level: alarm.level, message: alarm.message };
    });
}

/** The entry's level with hidden keys excluded: the worst
 * visible alarm, healthy for a report whose alarms are all
 * hidden (or none), null when unreported. This is the level
 * bubbles and aggregates read, so a hidden metric cannot
 * colour them. */
export function visibleStatusLevel(
  entry: Pick<StatusEntryView, "level" | "properties">,
  modes: ReadonlyMap<string, DisplayMode>,
): string | null {
  if (entry.level === null) {
    return null;
  }
  return worstAlarmLevelOf(statusAlarms(entry, modes)) ?? "healthy";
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

export interface StatusBubbleItem {
  kind: StatusBubbleKind;
  /** Bubble text from the entry that drives this bubble, if any. */
  message?: string;
  /** Fixed bubble text for the unknown (timeout) tiers of the
   * device judgement: the wording names which source went silent. */
  label?: string;
  /** The driving entry's effective level. */
  level?: string;
  /** The raised alarms when the status tiers drive the bubble:
   * card bubbles cycle through them (colour = the worst),
   * the detail popup lists them all. */
  alarms?: StatusAlarmInfo[];
}

export interface StatusBubbleInfo extends StatusBubbleItem {
  /** Independent device bubble items (reachability and status)
   * in cycle order. The top-level fields mirror the first item
   * for consumers that only need one judgement. Service bubbles
   * omit this and are a single item. */
  items?: StatusBubbleItem[];
}

function infoOf(
  entry: StatusEntryView,
  display?: StatusDisplayContext,
): StatusBubbleInfo | null {
  const modes = resolveDisplayModes(entry, display);
  // Timed-out entries never surface their alarms' text: the
  // bubble reads ステータス不明 (or colour only for a reported
  // err that stays red) — stale words must not look alive. A
  // hidden err does not keep it red.
  if (entry.timedOut) {
    const visible = visibleStatusLevel(entry, modes);
    const kind =
      variantOf(visible) === "alert" ? "alert" : "timeout";
    return { kind, level: entry.effectiveLevel };
  }
  const alarms = statusAlarms(entry, modes);
  const worst = worstAlarmLevelOf(alarms);
  const kind = worst ? variantOf(worst) : null;
  if (!kind || !worst) {
    return null;
  }
  return { kind, alarms, level: worst };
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

/** The independent bubble items for one device (2026-12-28):
 * reachability and status never mask each other. Reachability
 * comes first in the cycle; a timed-out status contributes its
 * fixed unavailable item instead of stale alarms. */
function deviceBubble(
  entry: StatusEntryView,
  display?: StatusDisplayContext,
): StatusBubbleInfo | null {
  const items: StatusBubbleItem[] = [];
  const active = entry.active;
  // Each channel bubbles only while its own switch is on:
  // activeEnabled gates reachability, statusEnabled gates
  // the status alarms/timeout. The expected flags already
  // fold the switches in server-side; checking both keeps
  // hand-built or older entries honest too.
  const activeOn =
    entry.activeEnabled !== false && entry.activeExpected;
  const statusOn =
    entry.statusEnabled !== false &&
    entry.statusExpected !== false;
  if (activeOn && active?.timedOut) {
    items.push({ kind: "timeout", label: "到達ステータス不明" });
  } else if (activeOn && active && active.active === false) {
    // The report's own message is the bubble text; without one
    // the fixed wording still names the fact.
    items.push({
      kind: "alert",
      message: active.message ?? "到達できません",
      level: "err",
    });
  }
  if (statusOn) {
    if (entry.timedOut) {
      items.push({
        kind: "timeout",
        label: "ステータス取得できません",
      });
    } else {
      const alarms = statusAlarms(
        entry,
        resolveDisplayModes(entry, display),
      );
      if (alarms.length > 0) {
        const worst = worstAlarmLevelOf(alarms);
        const kind = worst ? variantOf(worst) : null;
        if (kind && worst) {
          items.push({ kind, alarms, level: worst });
        }
      }
    }
  }
  return items.length > 0 ? { ...items[0], items } : null;
}

export function statusBubbleMaps(
  response: StatusResponseView,
  structure: StatusBubbleStructure,
  display?: StatusDisplayContext,
): StatusBubbleMaps {
  const byService = new Map<string, StatusBubbleInfo>();
  for (const entry of response.services ?? []) {
    // Unmonitored services never bubble. Monitored ones keep their
    // own bubble but no longer aggregate into their device.
    if (entry.monitorEnabled !== true) {
      continue;
    }
    const info = infoOf(entry, display);
    if (info) {
      byService.set(String(entry.id), info);
    }
  }
  const byDeviceNetwork = new Map<string, StatusBubbleInfo>();
  for (const entry of response.devices ?? []) {
    const info = deviceBubble(entry, display);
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
