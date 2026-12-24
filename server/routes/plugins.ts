import { randomUUID } from "node:crypto";
import type { Hono } from "hono";
import type { PluginActionTarget, PortalDatabase } from "../db";
import type { EventApi } from "../eventApi";
import { invalid, jsonBody, parseId } from "../http";
import type { NoticeStore } from "../notices";
import { pluginPortFromSlotUrl, type MailSlotTransport } from "../plugins";
import { isPluginSocketName } from "../unixSocket";
import type { ValidationIssue } from "../../src/portal/types";

export interface ActionTargetContext {
  type: PluginActionTarget;
  deviceId: number | null;
  interfaceId: number | null;
  serviceId: number | null;
}

const PROJECT_TARGET: ActionTargetContext = {
  type: "project",
  deviceId: null,
  interfaceId: null,
  serviceId: null,
};

function integerId(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : null;
}

/**
 * Validates the invocation target against the ledger: the target
 * must exist and hang together (an interface belongs to the named
 * device, a management interface is the device's designated one,
 * the device belongs to the context project when one is given).
 * Problems are collected as issues; the returned context is the
 * normalized form the plugin receives.
 */
function resolveActionTarget(
  database: PortalDatabase,
  type: PluginActionTarget,
  raw: Record<string, unknown>,
  projectId: number | null,
  issues: ValidationIssue[],
): ActionTargetContext {
  if (type === "project") {
    return PROJECT_TARGET;
  }
  const checkProject = (deviceProjectId: number | undefined) => {
    if (
      projectId !== null &&
      deviceProjectId !== undefined &&
      deviceProjectId !== projectId
    ) {
      issues.push({
        path: "target",
        message: "対象がプロジェクトに属していません",
      });
    }
  };
  if (type === "device" || type === "device-management-interface") {
    const deviceId = integerId(raw.deviceId);
    if (deviceId === null) {
      issues.push({
        path: "target.deviceId",
        message: "対象デバイスが指定されていません",
      });
      return { type, deviceId: null, interfaceId: null, serviceId: null };
    }
    const device = database.getDevice(deviceId);
    if (!device) {
      issues.push({
        path: "target.deviceId",
        message: "対象デバイスが存在しません",
      });
      return { type, deviceId, interfaceId: null, serviceId: null };
    }
    checkProject(device.projectId);
    if (type === "device") {
      return { type, deviceId, interfaceId: null, serviceId: null };
    }
    const managementInterfaceId = device.managementInterfaceId ?? null;
    if (managementInterfaceId === null) {
      issues.push({
        path: "target",
        message: "デバイスに管理I/Fが設定されていません",
      });
      return { type, deviceId, interfaceId: null, serviceId: null };
    }
    const carried = integerId(raw.interfaceId);
    if (carried !== null && carried !== managementInterfaceId) {
      issues.push({
        path: "target.interfaceId",
        message: "対象がデバイスの管理I/Fではありません",
      });
    }
    return {
      type,
      deviceId,
      interfaceId: managementInterfaceId,
      serviceId: null,
    };
  }
  if (type === "interface") {
    const interfaceId = integerId(raw.interfaceId);
    if (interfaceId === null) {
      issues.push({
        path: "target.interfaceId",
        message: "対象インターフェースが指定されていません",
      });
      return { type, deviceId: null, interfaceId: null, serviceId: null };
    }
    const iface = database.getInterface(interfaceId);
    if (!iface) {
      issues.push({
        path: "target.interfaceId",
        message: "対象インターフェースが存在しません",
      });
      return { type, deviceId: null, interfaceId, serviceId: null };
    }
    const carried = integerId(raw.deviceId);
    if (carried !== null && carried !== iface.deviceId) {
      issues.push({
        path: "target.deviceId",
        message: "対象インターフェースがデバイスに属していません",
      });
    }
    checkProject(database.getDevice(iface.deviceId)?.projectId);
    return {
      type,
      deviceId: iface.deviceId,
      interfaceId,
      serviceId: null,
    };
  }
  // service
  const serviceId = integerId(raw.serviceId);
  if (serviceId === null) {
    issues.push({
      path: "target.serviceId",
      message: "対象サービスが指定されていません",
    });
    return { type, deviceId: null, interfaceId: null, serviceId: null };
  }
  const service = database.getService(serviceId);
  if (!service) {
    issues.push({
      path: "target.serviceId",
      message: "対象サービスが存在しません",
    });
    return { type, deviceId: null, interfaceId: null, serviceId: null };
  }
  const deviceId = service.deviceId;
  const carried = integerId(raw.deviceId);
  if (carried !== null && carried !== deviceId) {
    issues.push({
      path: "target.deviceId",
      message: "対象サービスがデバイスに属していません",
    });
  }
  checkProject(database.getDevice(deviceId)?.projectId);
  return {
    type,
    deviceId,
    interfaceId: service.interfaceId,
    serviceId,
  };
}

export interface PluginRouteDeps {
  database: PortalDatabase;
  pluginTransport: MailSlotTransport;
  eventApi: EventApi;
  noticeStore: NoticeStore;
}

// Plugin management routes (split out of server/app.ts,
// 2026-12-09): registration, connect, action firing and the
// notice feed. Behaviour is unchanged; the handlers moved as-is.
export function registerPluginRoutes(
  app: Hono,
  { database, pluginTransport, eventApi, noticeStore }: PluginRouteDeps,
) {
  // Registered plugins (mail-slot events, 2026-12-08 design):
  // the user registers a plugin by the host port it publishes
  // (port-only registration, 2026-12-12), or — since
  // 2026-12-22 — by the Unix socket file name it listens on
  // inside the shared socket directory, or both (socket
  // delivery wins while the socket file exists, the port is
  // the fallback). ouchi delivers events through the internal
  // event API. Plugin information arrives later via join
  // events and is reflected in these responses.
  app.get("/api/plugins", (context) =>
    context.json({ plugins: pluginTransport.list() }),
  );

  app.post("/api/plugins", async (context) => {
    const input = await jsonBody(context);
    const record =
      typeof input === "object" && input !== null
        ? (input as { port?: unknown; slotUrl?: unknown; socket?: unknown })
        : {};
    let port: number | null = null;
    if (
      typeof record.port === "number" &&
      Number.isInteger(record.port) &&
      record.port >= 1 &&
      record.port <= 65535
    ) {
      port = record.port;
    } else if (typeof record.slotUrl === "string") {
      // Legacy body (one release): extract the port from the
      // old base/slot URL. A URL without an explicit port
      // cannot be read across and is rejected.
      port = pluginPortFromSlotUrl(record.slotUrl);
    }
    // Unix socket registration (2026-12-22): a plain file name
    // inside the shared socket directory, never a path.
    let socket: string | null = null;
    if (record.socket !== undefined && record.socket !== null) {
      if (!isPluginSocketName(record.socket)) {
        return context.json(
          { error: "プラグインのソケット名が不正です" },
          400,
        );
      }
      socket = record.socket;
    }
    if (port === null && socket === null) {
      return context.json(
        { error: "プラグインのポート番号が必要です" },
        400,
      );
    }
    const duplicate = database
      .listPlugins()
      .some(
        (plugin) =>
          (port !== null && plugin.port === port) ||
          (socket !== null && plugin.socket === socket),
      );
    if (duplicate) {
      return context.json(
        { error: "そのポートは登録済みです" },
        409,
      );
    }
    let plugin: ReturnType<PortalDatabase["createPlugin"]>;
    try {
      plugin = database.createPlugin(port, socket);
    } catch {
      return context.json(
        { error: "そのポートは登録済みです" },
        409,
      );
    }
    eventApi.publishOutbound({ type: "connect", pluginId: plugin.id });
    return context.json({ plugin: pluginTransport.view(plugin.id) });
  });

  app.delete("/api/plugins/:id", (context) => {
    const id = parseId(context.req.param("id") ?? "");
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    if (!pluginTransport.unregister(id)) {
      return context.json({ error: "プラグインが見つかりません" }, 404);
    }
    return context.json({ ok: true });
  });

  app.post("/api/plugins/:id/connect", (context) => {
    const id = parseId(context.req.param("id") ?? "");
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    if (!database.getPlugin(id)) {
      return context.json({ error: "プラグインが見つかりません" }, 404);
    }
    eventApi.publishOutbound({ type: "connect", pluginId: id });
    return context.json({ plugin: pluginTransport.view(id) });
  });

  // Fire one of the plugin's declared actions (2026-12-08). The
  // portal sends the active project as context, the invocation
  // target the action was picked on (2026-12-09), and the values
  // for the declared parameters; all are validated here, then
  // the invocation travels as an action event. The outcome
  // returns as a notify event echoing the request id.
  app.post("/api/plugins/:id/actions/:actionId", async (context) => {
    const id = parseId(context.req.param("id") ?? "");
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const plugin = database.getPlugin(id);
    if (!plugin) {
      return context.json({ error: "プラグインが見つかりません" }, 404);
    }
    const action = plugin.actions.find(
      (item) => item.id === context.req.param("actionId"),
    );
    if (!action) {
      return context.json({ error: "アクションが見つかりません" }, 404);
    }
    const input = await jsonBody(context);
    const record =
      typeof input === "object" && input !== null
        ? (input as Record<string, unknown>)
        : {};
    const issues: ValidationIssue[] = [];
    let projectId: number | null = null;
    if (record.projectId !== undefined && record.projectId !== null) {
      if (
        typeof record.projectId === "number" &&
        Number.isInteger(record.projectId) &&
        database.getProject(record.projectId) !== undefined
      ) {
        projectId = record.projectId;
      } else {
        issues.push({
          path: "projectId",
          message: "プロジェクトが存在しません",
        });
      }
    }
    // Invocation target: beside params, as context. Actions that
    // declare target kinds require one and validate it against
    // the ledger; actions without a declaration keep the original
    // project-only behaviour (target omitted, or type project).
    const declaredTargets: PluginActionTarget[] =
      action.targets && action.targets.length > 0
        ? action.targets
        : ["project"];
    let target: ActionTargetContext = PROJECT_TARGET;
    if (record.target !== undefined && record.target !== null) {
      if (
        typeof record.target !== "object" ||
        Array.isArray(record.target)
      ) {
        issues.push({ path: "target", message: "対象が不正です" });
      } else {
        const rawTarget = record.target as Record<string, unknown>;
        const targetType = rawTarget.type;
        if (
          typeof targetType !== "string" ||
          !(declaredTargets as string[]).includes(targetType)
        ) {
          // Every problem with the target specification —
          // undeclared kind, nonexistent entity, belonging
          // mismatch — is a 400; 404 is reserved for the path
          // resources themselves (the plugin and the action)
          // (user decision, 2026-12-10).
          issues.push({
            path: "target.type",
            message: "宣言されていない対象です",
          });
        } else {
          target = resolveActionTarget(
            database,
            targetType as PluginActionTarget,
            rawTarget,
            projectId,
            issues,
          );
        }
      }
    } else if (!declaredTargets.includes("project")) {
      issues.push({ path: "target", message: "対象の指定が必要です" });
    }
    const params: Record<string, unknown> = {};
    const provided =
      typeof record.params === "object" && record.params !== null
        ? (record.params as Record<string, unknown>)
        : {};
    if (
      record.params !== undefined &&
      (typeof record.params !== "object" || record.params === null)
    ) {
      issues.push({ path: "params", message: "パラメータが不正です" });
    }
    const declared = action.params ?? [];
    for (const key of Object.keys(provided)) {
      if (!declared.some((param) => param.name === key)) {
        issues.push({
          path: `params.${key}`,
          message: "宣言されていないパラメータです",
        });
      }
    }
    for (const param of declared) {
      const value = provided[param.name];
      if (value === undefined) {
        if (param.default !== undefined) {
          params[param.name] = param.default;
        }
        continue;
      }
      const valid =
        (param.type === "string" && typeof value === "string") ||
        (param.type === "number" &&
          typeof value === "number" &&
          Number.isFinite(value)) ||
        (param.type === "boolean" && typeof value === "boolean") ||
        (param.type === "select" &&
          typeof value === "string" &&
          (param.options ?? []).includes(value)) ||
        (param.type === "password" &&
          typeof value === "string" &&
          value.length <= 1024);
      if (!valid) {
        issues.push({
          path: `params.${param.name}`,
          message: "パラメータの型が宣言と一致しません",
        });
      } else {
        params[param.name] = value;
      }
    }
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    const requestId = `act-${randomUUID().slice(0, 12)}`;
    eventApi.publishOutbound({
      type: "action",
      pluginId: id,
      actionId: action.id,
      requestId,
      projectId,
      params,
      target,
    });
    return context.json({ requestId });
  });

  // Initial setup (2026-12-23): the empty-project tutorial's
  // 初期セットアップ button. The portal sends the outward
  // hostname/port the browser opened it on; the event is
  // broadcast to every registered plugin and the bundled pochi
  // draws the network / device / service ouchi runs on into
  // the project, reporting the outcome (success or failure) to
  // the report inbox. This route only validates and publishes.
  app.post("/api/projects/:id/initial-setup", async (context) => {
    const id = parseId(context.req.param("id") ?? "");
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    if (!database.getProject(id)) {
      return context.json(
        { error: "プロジェクトが見つかりません" },
        404,
      );
    }
    const input = await jsonBody(context);
    const record =
      typeof input === "object" && input !== null && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : {};
    const issues: ValidationIssue[] = [];
    for (const key of Object.keys(record)) {
      if (key !== "hostname" && key !== "port") {
        issues.push({
          path: key,
          message: "宣言されていないパラメータです",
        });
      }
    }
    const hostname =
      typeof record.hostname === "string" ? record.hostname.trim() : "";
    const hostnameValid =
      hostname.length > 0 &&
      hostname.length <= 253 &&
      (/^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*\.?$/.test(
        hostname,
      ) ||
        // IPv6 literal (window.location.hostname strips the
        // brackets); pochi is IPv4-only and reports the failure.
        (/^[0-9A-Fa-f:]+$/.test(hostname) && hostname.includes(":")));
    if (!hostnameValid) {
      issues.push({
        path: "hostname",
        message: "ホスト名が不正です",
      });
    }
    const port = record.port;
    if (
      typeof port !== "number" ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535
    ) {
      issues.push({ path: "port", message: "ポートが不正です" });
    }
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    const requestId = `setup-${randomUUID().slice(0, 12)}`;
    eventApi.publishOutbound({
      type: "initial-setup",
      requestId,
      projectId: id,
      hostname,
      port: port as number,
    });
    return context.json({ requestId });
  });

  // File/log callback proxy (2026-12-22): the portal fetches a
  // reporting plugin's declared file contents through ouchi
  // instead of the browser calling the plugin's published
  // port directly, so a socket-only plugin (the bundled
  // pochi) needs no published port at all. Only the declared
  // callback shapes (/file/... and /log/...) are forwarded;
  // the plugin's own allowlist still decides what answers.
  app.get("/api/plugins/:id/callback/*", async (context) => {
    const id = parseId(context.req.param("id") ?? "");
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const plugin = database.getPlugin(id);
    if (!plugin) {
      return context.json({ error: "プラグインが見つかりません" }, 404);
    }
    const prefix = `/api/plugins/${id}/callback`;
    const path = context.req.path.slice(prefix.length);
    if (!path.startsWith("/file/") && !path.startsWith("/log/")) {
      return context.json({ error: "コールバックパスが不正です" }, 400);
    }
    const query = new URL(context.req.url).search;
    // The plugin may SSH to the device to answer (pochi's
    // per-device SSH timeout caps at 300s), so wait that long.
    const result = await pluginTransport.fetchCallback(
      plugin,
      `${path}${query}`,
      310_000,
    );
    if (result === null) {
      return context.text("unavailable\n", 502, {
        "content-type": "text/plain; charset=utf-8",
      });
    }
    return new Response(new Uint8Array(result.body), {
      status: result.status,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  });

  // Notices from plugins (notify events with a message), newest
  // last. ?since=<id> returns only what the caller has not seen.
  app.get("/api/notices", (context) => {
    const sinceRaw = context.req.query("since");
    const since =
      sinceRaw !== undefined && /^\d+$/.test(sinceRaw)
        ? Number(sinceRaw)
        : 0;
    return context.json({ notices: noticeStore.list(since) });
  });
}
