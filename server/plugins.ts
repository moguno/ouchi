import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_SOCKET_DIR,
  isPluginSocketName,
  unixHttpRequest,
} from "./unixSocket";
import type {
  PluginAction,
  PluginActionParam,
  PluginActionTarget,
  PluginInfoInput,
  PluginPropertyDeclaration,
  PluginPropertyItemType,
  PluginPropertySchema,
  PluginPropertyTarget,
  PluginPropertyType,
  PluginRecord,
  PortalDatabase,
} from "./db";
import type { EventApi, OutboundEvent } from "./eventApi";

// Mail-slot transport (2026-12-08 design): the subscriber of the
// internal event API (server/eventApi.ts) that delivers outbound
// events to registered plugins' mail slots (HTTP endpoints on the
// same host), and publishes inbound events from what plugins return.
//
// Wire format: the transport adds the fields a plugin needs —
// apiBaseUrl and bootId on connect; bootId, the tick sequence number
// and a timestamp on tick. A plugin detects an ouchi restart by the
// bootId changing, and missed ticks by gaps in the sequence.
//
// A tick's response body may carry the plugin's queued events
// ({events: [...]}): a join event (basic plugin information) is
// sanitized and published to the event API as an inbound event;
// other event types are published as notifications. Responses to
// non-tick posts are not read.
//
// Delivery is best-effort: failures are recorded as liveness only.
// The plugin registry itself lives in the database (migration 033).
//
// Registration is port-only (2026-12-12): a plugin is identified
// by the host port it publishes, and events are posted to
// http://<delivery host>:<port>/events. The delivery host
// defaults to host.docker.internal (the shipped compose file
// maps it via extra_hosts) and can be overridden with
// OUCHI_PLUGIN_HOST. Legacy rows whose port could not be read
// across (migration 044) stay registered with port null and
// receive no deliveries.
//
// Since 2026-12-22 a registration may also name a Unix socket
// file inside the shared socket directory (migration 060).
// When that socket file exists, delivery goes over the socket
// and no host port needs publishing (the bundled pochi);
// otherwise the port path above is used unchanged, so
// port-only plugins (openwrt.local, hosts.local, ...) are
// unaffected.

/** ouchi's own version, announced on connect so a plugin can
 * tell what it is talking to. Kept in step with the OpenAPI
 * books' info.version. */
export const OUCHI_VERSION = "2.0.0-rc14";

export interface PluginView extends PluginRecord {
  lastOkAt: number | null;
  lastAttemptAt: number | null;
}

export type PluginPoster = (
  url: string,
  body: unknown,
  timeoutMs: number,
) => Promise<{ ok: boolean; json: unknown }>;

/** Delivery over a plugin's Unix socket; same result shape. */
export type PluginSocketPoster = (
  socketPath: string,
  body: unknown,
  timeoutMs: number,
) => Promise<{ ok: boolean; json: unknown }>;

const defaultSocketPoster: PluginSocketPoster = async (
  socketPath,
  body,
  timeoutMs,
) => {
  try {
    const response = await unixHttpRequest(socketPath, PLUGIN_EVENTS_PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      timeoutMs,
    });
    let json: unknown = null;
    try {
      json = JSON.parse(response.body.toString("utf8")) as unknown;
    } catch {
      json = null;
    }
    return { ok: response.status >= 200 && response.status < 300, json };
  } catch {
    return { ok: false, json: null };
  }
};

const defaultPoster: PluginPoster = async (url, body, timeoutMs) => {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    let json: unknown = null;
    try {
      json = await response.json();
    } catch {
      json = null;
    }
    return { ok: response.ok, json };
  } catch {
    return { ok: false, json: null };
  }
};

interface PluginRuntime {
  lastOkAt: number | null;
  lastAttemptAt: number | null;
}

const textOrUndefined = (value: unknown, max: number) =>
  typeof value === "string" && value.trim() !== ""
    ? value.slice(0, max)
    : undefined;

/** The path every plugin exposes for event delivery. */
export const PLUGIN_EVENTS_PATH = "/events";

/** The host events are delivered to. Plugins publish a port on
 * the host ouchi runs on; from inside the portal container that
 * host is host.docker.internal unless OUCHI_PLUGIN_HOST says
 * otherwise. */
export const DEFAULT_PLUGIN_DELIVERY_HOST = "host.docker.internal";

/** The mail-slot URL events are posted to for a registered port. */
export function pluginEventsUrl(
  port: number,
  deliveryHost: string = DEFAULT_PLUGIN_DELIVERY_HOST,
): string {
  return `http://${deliveryHost}:${port}${PLUGIN_EVENTS_PATH}`;
}

/** Legacy registration compatibility (one release): a slotUrl
 * body is accepted by extracting its port. Returns null when
 * the input is not an http(s) URL with an explicit port. */
export function pluginPortFromSlotUrl(input: string): number | null {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.hostname === "" || parsed.port === "") {
    return null;
  }
  const port = Number(parsed.port);
  return Number.isInteger(port) && port >= 1 && port <= 65535
    ? port
    : null;
}

const ACTION_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;
const MAX_ACTIONS = 8;
const MAX_ACTION_PARAMS = 5;

/** Action declarations from a join event: identifiers are slugs,
 * labels are short, parameter declarations are one of five kinds.
 * Anything malformed is dropped entry by entry; the rest of the
 * join is unaffected. */
export function sanitizePluginActions(value: unknown): PluginAction[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const actions: PluginAction[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (actions.length >= MAX_ACTIONS) break;
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.id !== "string" || !ACTION_ID_PATTERN.test(record.id)) {
      continue;
    }
    if (seen.has(record.id)) continue;
    const label = textOrUndefined(record.label, 30);
    if (label === undefined) continue;
    seen.add(record.id);
    const action: PluginAction = {
      id: record.id,
      label,
      presentation: record.presentation === "menu" ? "menu" : "button",
    };
    const icon = textOrUndefined(record.icon, 200);
    if (icon !== undefined) action.icon = icon;
    const params = sanitizeActionParams(record.params);
    if (params.length > 0) action.params = params;
    const targets = sanitizeActionTargets(record.targets);
    if (targets.length > 0) action.targets = targets;
    actions.push(action);
  }
  return actions;
}

const ACTION_TARGET_KINDS: readonly PluginActionTarget[] = [
  "project",
  "device",
  "device-management-interface",
  "interface",
  "service",
];

/** Target kinds from a join declaration: anything outside the
 * five kinds is dropped entry by entry, duplicates collapse.
 * An absent or empty result means the action applies to the
 * project as a whole (the pre-targets behaviour). */
function sanitizeActionTargets(value: unknown): PluginActionTarget[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const targets: PluginActionTarget[] = [];
  for (const entry of value) {
    if (
      typeof entry === "string" &&
      (ACTION_TARGET_KINDS as readonly string[]).includes(entry) &&
      !targets.includes(entry as PluginActionTarget)
    ) {
      targets.push(entry as PluginActionTarget);
    }
  }
  return targets;
}

function sanitizeActionParams(value: unknown): PluginActionParam[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const params: PluginActionParam[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (params.length >= MAX_ACTION_PARAMS) break;
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as Record<string, unknown>;
    if (
      typeof record.name !== "string" ||
      !ACTION_ID_PATTERN.test(record.name)
    ) {
      continue;
    }
    if (seen.has(record.name)) continue;
    const label = textOrUndefined(record.label, 30);
    if (label === undefined) continue;
    const type =
      record.type === "number" ||
      record.type === "boolean" ||
      record.type === "select" ||
      record.type === "password"
        ? record.type
        : "string";
    const param: PluginActionParam = { name: record.name, label, type };
    if (type === "select") {
      if (!Array.isArray(record.options)) continue;
      const options: string[] = [];
      for (const option of record.options) {
        if (typeof option !== "string") continue;
        const trimmed = option.trim().slice(0, 50);
        if (trimmed !== "" && !options.includes(trimmed)) {
          options.push(trimmed);
        }
        if (options.length >= 10) break;
      }
      if (options.length === 0) continue;
      param.options = options;
    }
    const fallback = record.default;
    if (
      (type === "string" &&
        typeof fallback === "string" &&
        fallback.length <= 200) ||
      (type === "number" &&
        typeof fallback === "number" &&
        Number.isFinite(fallback)) ||
      (type === "boolean" && typeof fallback === "boolean") ||
      (type === "select" &&
        typeof fallback === "string" &&
        param.options?.includes(fallback))
    ) {
      param.default = fallback;
    }
    seen.add(record.name);
    params.push(param);
  }
  return params;
}

const PLUGIN_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PROPERTY_NAME_PATTERN = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/;
const ICON_REFERENCE_PATTERN = /^iconify:[a-z0-9-]+:[a-z0-9-]+$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const PROPERTY_TARGETS: readonly PluginPropertyTarget[] = [
  "projects",
  "networks",
  "devices",
  "interfaces",
  "services",
  "relations",
];
const PROPERTY_TYPES: readonly PluginPropertyType[] = [
  "string",
  "number",
  "boolean",
  "select",
  "color",
  "icon",
  "array",
  "map",
];
const PROPERTY_ITEM_TYPES: readonly PluginPropertyItemType[] = [
  "string",
  "number",
  "boolean",
  "select",
  "color",
];
const MAX_PROPERTIES_PER_TARGET = 32;
const MAX_PROPERTIES_TOTAL = 64;
const MAX_SELECT_OPTIONS = 32;

/** One scalar default/element value checked against its type.
 * Returns the value to keep, or undefined to drop it. */
function sanitizeScalarValue(
  type: PluginPropertyItemType | "icon",
  value: unknown,
  options: { value: string; displayName: string }[] | undefined,
  source: PluginPropertyTarget | undefined,
): unknown {
  switch (type) {
    case "string":
      return typeof value === "string" && value.length <= 500
        ? value
        : undefined;
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        ? value
        : undefined;
    case "boolean":
      return typeof value === "boolean" ? value : undefined;
    case "color":
      return typeof value === "string" && COLOR_PATTERN.test(value)
        ? value.toLowerCase()
        : undefined;
    case "icon":
      return typeof value === "string" &&
        (ICON_REFERENCE_PATTERN.test(value) ||
          (value.startsWith("url:") && value.length <= 500))
        ? value
        : undefined;
    case "select":
      if (typeof value !== "string" || value.length > 50) {
        return undefined;
      }
      if (source !== undefined) return value;
      return options?.some((option) => option.value === value)
        ? value
        : undefined;
  }
}

function sanitizeSelectOptions(
  value: unknown,
): { value: string; displayName: string }[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const options: { value: string; displayName: string }[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (options.length >= MAX_SELECT_OPTIONS) break;
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as Record<string, unknown>;
    if (
      typeof record.value !== "string" ||
      record.value === "" ||
      record.value.length > 50 ||
      record.value.includes(":") ||
      seen.has(record.value)
    ) {
      continue;
    }
    seen.add(record.value);
    options.push({
      value: record.value,
      displayName:
        textOrUndefined(record.displayName, 50) ?? record.value,
    });
  }
  return options.length > 0 ? options : undefined;
}

/** The typed default of one declaration, or undefined when it
 * does not fit the declared type (only the default is dropped,
 * the declaration itself stays). */
function sanitizePropertyDefault(
  declaration: PluginPropertyDeclaration,
  value: unknown,
): unknown {
  if (value === undefined) return undefined;
  const { type, items, options, source } = declaration;
  if (type === "array") {
    if (!Array.isArray(value) || value.length > 64) return undefined;
    const elementType = items ?? "string";
    const cleaned: unknown[] = [];
    for (const element of value) {
      const kept = sanitizeScalarValue(elementType, element, options, source);
      if (kept === undefined) return undefined;
      if (typeof kept === "string" && kept.includes(":")) {
        return undefined;
      }
      cleaned.push(kept);
    }
    return cleaned;
  }
  if (type === "map") {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return undefined;
    }
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length > 64) return undefined;
    const valueType = items ?? "string";
    const cleaned: Record<string, unknown> = {};
    for (const [key, entryValue] of entries) {
      if (key === "" || key.length > 100) return undefined;
      const kept = sanitizeScalarValue(valueType, entryValue, options, source);
      if (kept === undefined) return undefined;
      cleaned[key] = kept;
    }
    return cleaned;
  }
  return sanitizeScalarValue(type, value, options, source);
}

function sanitizePropertyDeclaration(
  entry: unknown,
): PluginPropertyDeclaration | undefined {
  if (typeof entry !== "object" || entry === null) return undefined;
  const record = entry as Record<string, unknown>;
  if (
    typeof record.name !== "string" ||
    record.name.length > 64 ||
    !PROPERTY_NAME_PATTERN.test(record.name)
  ) {
    return undefined;
  }
  if (
    typeof record.type !== "string" ||
    !(PROPERTY_TYPES as readonly string[]).includes(record.type)
  ) {
    return undefined;
  }
  const type = record.type as PluginPropertyType;
  const declaration: PluginPropertyDeclaration = {
    name: record.name,
    displayName: textOrUndefined(record.displayName, 50) ?? record.name,
    type,
  };
  const description = textOrUndefined(record.description, 300);
  if (description !== undefined) declaration.description = description;
  const placeholder = textOrUndefined(record.placeholder, 100);
  if (placeholder !== undefined) declaration.placeholder = placeholder;
  if (type === "array" || type === "map") {
    if (
      typeof record.items === "string" &&
      (PROPERTY_ITEM_TYPES as readonly string[]).includes(record.items)
    ) {
      declaration.items = record.items as PluginPropertyItemType;
    }
  }
  // select (or a select element/value) needs exactly one of a
  // static option list and a built-in source reference.
  const needsSelect =
    type === "select" || declaration.items === "select";
  if (needsSelect) {
    const options = sanitizeSelectOptions(record.options);
    const source =
      typeof record.source === "string" &&
      (PROPERTY_TARGETS as readonly string[]).includes(record.source)
        ? (record.source as PluginPropertyTarget)
        : undefined;
    if ((options === undefined) === (source === undefined)) {
      return undefined;
    }
    if (options !== undefined) declaration.options = options;
    if (source !== undefined) declaration.source = source;
  }
  const fallback = sanitizePropertyDefault(declaration, record.default);
  if (fallback !== undefined) declaration.default = fallback;
  return declaration;
}

/** Property schema declarations from a join event, keyed by
 * target kind. Malformed entries drop one by one; unknown
 * targets and unknown fields are ignored (forward compatible).
 * The caller drops the whole schema when the plugin name is
 * not a slug, since registry keys are built from it. */
export function sanitizePluginPropertySchema(
  value: unknown,
): PluginPropertySchema {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }
  const schema: PluginPropertySchema = {};
  let total = 0;
  for (const target of PROPERTY_TARGETS) {
    const list = (value as Record<string, unknown>)[target];
    if (!Array.isArray(list)) continue;
    const declarations: PluginPropertyDeclaration[] = [];
    const seen = new Set<string>();
    for (const entry of list) {
      if (
        declarations.length >= MAX_PROPERTIES_PER_TARGET ||
        total >= MAX_PROPERTIES_TOTAL
      ) {
        break;
      }
      const declaration = sanitizePropertyDeclaration(entry);
      if (declaration === undefined || seen.has(declaration.name)) {
        continue;
      }
      seen.add(declaration.name);
      declarations.push(declaration);
      total += 1;
    }
    if (declarations.length > 0) schema[target] = declarations;
  }
  return schema;
}

export function sanitizeJoinInfo(event: unknown): PluginInfoInput | null {
  if (typeof event !== "object" || event === null) {
    return null;
  }
  const record = event as Record<string, unknown>;
  if (record.type !== "join") {
    return null;
  }
  const info: PluginInfoInput = {};
  info.actions = sanitizePluginActions(record.actions);
  const name = textOrUndefined(record.name, 100);
  if (name !== undefined) info.name = name;
  const displayName = textOrUndefined(record.displayName, 50);
  if (displayName !== undefined) info.displayName = displayName;
  // Registry keys are built from the plugin name, so the schema
  // only counts when the name is a slug.
  info.propertySchema =
    name !== undefined && PLUGIN_NAME_PATTERN.test(name)
      ? sanitizePluginPropertySchema(record.propertySchema)
      : {};
  const description = textOrUndefined(record.description, 300);
  if (description !== undefined) info.description = description;
  const icon = textOrUndefined(record.icon, 200);
  if (icon !== undefined) info.icon = icon;
  if (typeof record.settings === "object" && record.settings !== null) {
    const settings = record.settings as Record<string, unknown>;
    if (
      typeof settings.port === "number" &&
      Number.isInteger(settings.port) &&
      settings.port >= 1 &&
      settings.port <= 65535
    ) {
      info.settingsPort = settings.port;
    }
    const path = textOrUndefined(settings.path, 200);
    if (path !== undefined && path.startsWith("/")) {
      info.settingsPath = path;
    }
  }
  return info;
}

export class MailSlotTransport {
  readonly bootId = randomUUID();
  private tickCount = 0;
  private readonly runtime = new Map<number, PluginRuntime>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly poster: PluginPoster;
  private readonly socketPoster: PluginSocketPoster;
  private readonly socketDir: string;
  private readonly apiBaseUrl: string;
  private readonly tickIntervalMs: number;
  private readonly requestTimeoutMs: number;
  private readonly deliveryHost: string;

  constructor(
    private readonly database: PortalDatabase,
    private readonly eventApi: EventApi,
    options: {
      apiBaseUrl: string;
      poster?: PluginPoster;
      socketPoster?: PluginSocketPoster;
      /** Shared Unix socket directory (OUCHI_SOCKET_DIR). */
      socketDir?: string;
      tickIntervalMs?: number;
      requestTimeoutMs?: number;
      deliveryHost?: string;
    },
  ) {
    this.poster = options.poster ?? defaultPoster;
    this.socketPoster = options.socketPoster ?? defaultSocketPoster;
    this.socketDir =
      options.socketDir ?? process.env.OUCHI_SOCKET_DIR ?? DEFAULT_SOCKET_DIR;
    this.apiBaseUrl = options.apiBaseUrl;
    this.tickIntervalMs = options.tickIntervalMs ?? 5000;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 1500;
    this.deliveryHost =
      options.deliveryHost ?? DEFAULT_PLUGIN_DELIVERY_HOST;
    this.eventApi.onOutbound((event) => {
      void this.deliver(event);
    });
  }

  list(): PluginView[] {
    return this.database.listPlugins().map((plugin) => {
      const runtime = this.runtime.get(plugin.id);
      return {
        ...plugin,
        lastOkAt: runtime?.lastOkAt ?? null,
        lastAttemptAt: runtime?.lastAttemptAt ?? null,
      };
    });
  }

  view(id: number): PluginView | null {
    return this.list().find((plugin) => plugin.id === id) ?? null;
  }

  unregister(id: number): boolean {
    this.runtime.delete(id);
    return this.database.deletePlugin(id);
  }

  /** Start the ouchi tick: publish a tick event every interval. */
  start(): void {
    if (this.timer !== null) {
      return;
    }
    this.timer = setInterval(() => {
      this.eventApi.publishOutbound({ type: "tick" });
    }, this.tickIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async deliver(event: OutboundEvent): Promise<void> {
    const plugins = this.database.listPlugins();
    if (event.type === "connect") {
      const targets =
        event.pluginId === undefined
          ? plugins
          : plugins.filter((plugin) => plugin.id === event.pluginId);
      await Promise.all(
        targets.map((plugin) =>
          this.post(plugin, {
            type: "connect",
            apiBaseUrl: this.apiBaseUrl,
            bootId: this.bootId,
            // What this ouchi accepts back over
            // POST /api/plugin-events (no port: the plugin
            // already knows the way here, apiBaseUrl above).
            ouchi: {
              version: OUCHI_VERSION,
              accepts: ["report", "notify"],
            },
            // The plugin's own registered id: a plugin learns
            // who it is only here, and status reports name it
            // (pluginId) so the portal can call back for the
            // report's file contents.
            pluginId: plugin.id,
          }),
        ),
      );
      return;
    }
    if (event.type === "tick") {
      this.tickCount += 1;
      const tick = this.tickCount;
      await Promise.all(
        plugins.map(async (plugin) => {
          const response = await this.post(plugin, {
            type: "tick",
            tick,
            bootId: this.bootId,
            at: new Date().toISOString(),
            // Restated every tick (delivery is per plugin):
            // a restarted plugin relearns its own id without
            // waiting for a connect event.
            pluginId: plugin.id,
          });
          if (response !== null) {
            this.publishInbound(plugin.id, response);
          }
        }),
      );
      return;
    }
    if (event.type === "action") {
      const plugin = plugins.find((item) => item.id === event.pluginId);
      if (plugin) {
        await this.post(plugin, {
          type: "action",
          actionId: event.actionId,
          requestId: event.requestId,
          projectId: event.projectId,
          params: event.params,
          target: event.target,
        });
      }
      return;
    }
    if (event.type === "initial-setup") {
      // Broadcast: whichever plugin can draw the host ouchi runs
      // on (the bundled pochi) answers; the rest ignore the
      // unknown type. The outcome returns as a report.
      await Promise.all(
        plugins.map((plugin) =>
          this.post(plugin, {
            type: "initial-setup",
            requestId: event.requestId,
            projectId: event.projectId,
            hostname: event.hostname,
            port: event.port,
          }),
        ),
      );
      return;
    }
    await Promise.all(
      plugins.map((plugin) => this.post(plugin, { ...event })),
    );
  }

  /** The plugin's live Unix socket path, or null when it has
   * none registered or the socket file is not there (plugin
   * down, or an older TCP-only build). */
  socketPathFor(plugin: PluginRecord): string | null {
    if (!isPluginSocketName(plugin.socket)) return null;
    const socketPath = join(this.socketDir, plugin.socket);
    return existsSync(socketPath) ? socketPath : null;
  }

  /**
   * Fetch a plugin callback path (file/log contents) on behalf
   * of the portal, so the browser never needs the plugin's
   * published port: over the Unix socket when the plugin has
   * one live, otherwise over TCP to its announced callback
   * port (settingsPort, falling back to the registered port)
   * on the delivery host — the pre-UDS browser route, moved
   * server-side. Returns null when unreachable.
   */
  async fetchCallback(
    plugin: PluginRecord,
    path: string,
    timeoutMs: number,
  ): Promise<{ status: number; body: Buffer } | null> {
    const socketPath = this.socketPathFor(plugin);
    try {
      if (socketPath !== null) {
        const response = await unixHttpRequest(socketPath, path, {
          timeoutMs,
        });
        return { status: response.status, body: response.body };
      }
      const port = plugin.settingsPort ?? plugin.port;
      if (port === null) return null;
      const response = await fetch(
        `http://${this.deliveryHost}:${port}${path}`,
        { signal: AbortSignal.timeout(timeoutMs) },
      );
      return {
        status: response.status,
        body: Buffer.from(await response.arrayBuffer()),
      };
    } catch {
      return null;
    }
  }

  private async post(
    plugin: PluginRecord,
    body: unknown,
  ): Promise<unknown> {
    const socketPath = this.socketPathFor(plugin);
    if (socketPath === null && plugin.port === null) {
      // Legacy row without a readable port (and no live
      // socket): registered but undeliverable (migration 044).
      return null;
    }
    const runtime = this.runtimeFor(plugin.id);
    runtime.lastAttemptAt = Date.now();
    const result =
      socketPath !== null
        ? await this.socketPoster(socketPath, body, this.requestTimeoutMs)
        : await this.poster(
            pluginEventsUrl(plugin.port as number, this.deliveryHost),
            body,
            this.requestTimeoutMs,
          );
    if (result.ok) {
      runtime.lastOkAt = Date.now();
      return result.json;
    }
    return null;
  }

  private publishInbound(pluginId: number, payload: unknown): void {
    if (typeof payload !== "object" || payload === null) {
      return;
    }
    const events = (payload as { events?: unknown }).events;
    if (!Array.isArray(events)) {
      return;
    }
    for (const event of events) {
      const info = sanitizeJoinInfo(event);
      if (info !== null) {
        this.eventApi.publishInbound({ type: "join", pluginId, info });
      } else {
        this.eventApi.publishInbound({ type: "notify", pluginId, event });
      }
    }
  }

  private runtimeFor(id: number): PluginRuntime {
    let runtime = this.runtime.get(id);
    if (!runtime) {
      runtime = { lastOkAt: null, lastAttemptAt: null };
      this.runtime.set(id, runtime);
    }
    return runtime;
  }
}
