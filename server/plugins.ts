import { randomUUID } from "node:crypto";
import type {
  PluginAction,
  PluginActionParam,
  PluginActionTarget,
  PluginInfoInput,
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

export interface PluginView extends PluginRecord {
  lastOkAt: number | null;
  lastAttemptAt: number | null;
}

export type PluginPoster = (
  url: string,
  body: unknown,
  timeoutMs: number,
) => Promise<{ ok: boolean; json: unknown }>;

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

/** The path every plugin exposes under its base URL. Users
 * register the base URL (scheme + host + port, optionally a path
 * prefix); the events path itself never needs typing. */
export const PLUGIN_EVENTS_PATH = "/events";

/** Normalize a user-entered plugin URL to its base URL: trailing
 * slashes and a trailing "/events" are dropped, so the full slot
 * URL and the bare base are the same registration. Returns null
 * when the input is not an http(s) URL with a host. */
export function normalizePluginBaseUrl(input: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.hostname === "") {
    return null;
  }
  let path = parsed.pathname.replace(/\/+$/, "");
  if (path.endsWith(PLUGIN_EVENTS_PATH)) {
    path = path.slice(0, -PLUGIN_EVENTS_PATH.length).replace(/\/+$/, "");
  }
  return `${parsed.protocol}//${parsed.host}${path}`;
}

/** The mail-slot URL events are actually posted to. Stored rows
 * from before the base-URL form are normalized on the way in, so
 * both spellings deliver to the same place. */
export function pluginSlotUrl(stored: string): string {
  const base = normalizePluginBaseUrl(stored) ?? stored;
  return `${base}${PLUGIN_EVENTS_PATH}`;
}

const ACTION_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;
const MAX_ACTIONS = 8;
const MAX_ACTION_PARAMS = 5;

/** Action declarations from a join event: identifiers are slugs,
 * labels are short, parameter declarations are one of four kinds.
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
      record.type === "select"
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
  private readonly apiBaseUrl: string;
  private readonly tickIntervalMs: number;
  private readonly requestTimeoutMs: number;

  constructor(
    private readonly database: PortalDatabase,
    private readonly eventApi: EventApi,
    options: {
      apiBaseUrl: string;
      poster?: PluginPoster;
      tickIntervalMs?: number;
      requestTimeoutMs?: number;
    },
  ) {
    this.poster = options.poster ?? defaultPoster;
    this.apiBaseUrl = options.apiBaseUrl;
    this.tickIntervalMs = options.tickIntervalMs ?? 5000;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 1500;
    this.eventApi.onOutbound((event) => {
      void this.deliver(event);
    });
  }

  list(): PluginView[] {
    return this.database.listPlugins().map((plugin) => {
      const runtime = this.runtime.get(plugin.id);
      return {
        ...plugin,
        // Views always show the base URL, even for rows registered
        // with the full slot URL before the base form existed.
        slotUrl: normalizePluginBaseUrl(plugin.slotUrl) ?? plugin.slotUrl,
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
    if (event.type === "registry-reset") {
      const plugin = plugins.find((item) => item.id === event.pluginId);
      if (plugin) {
        await this.post(plugin, {
          type: "registry-reset",
          entityType: event.entityType,
          entityId: event.entityId,
          plugin: event.plugin,
          deleted: event.deleted,
          keys: event.keys,
        });
      }
      return;
    }
    await Promise.all(
      plugins.map((plugin) => this.post(plugin, { ...event })),
    );
  }

  private async post(
    plugin: PluginRecord,
    body: unknown,
  ): Promise<unknown> {
    const runtime = this.runtimeFor(plugin.id);
    runtime.lastAttemptAt = Date.now();
    const result = await this.poster(
      pluginSlotUrl(plugin.slotUrl),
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
