import { Hono } from "hono";
import { PortalDatabase } from "./db";
import { EventApi } from "./eventApi";
import { NoticeStore, sanitizeNotifyEvent } from "./notices";
import { MailSlotTransport } from "./plugins";
import { StatusStore } from "./status";
import { registerPluginRoutes } from "./routes/plugins";
import { registerMonitoringRoutes } from "./routes/monitoring";
import { registerProjectRoutes } from "./routes/projects";
import { registerTransferRoutes } from "./routes/transfer";
import { registerNetworksRoutes } from "./routes/networks";
import { registerDevicesRoutes } from "./routes/devices";
import { registerInterfacesRoutes } from "./routes/interfaces";
import { registerServicesRoutes } from "./routes/services";
import { registerRelationsRoutes } from "./routes/relations";
import { registerPluginPropertyRoutes } from "./routes/pluginProperties";

export interface CreateAppOptions {
  /**
   * Upstream Iconify API the /iconify proxy forwards to. Defaults to
   * the public API; the shipped compose setup points it at the
   * self-hosted iconify service instead.
   */
  iconifyApiBase?: string;
  /** In-memory status store. Injectable for tests; the server uses
   * one store per process, created at startup. */
  statusStore?: StatusStore;
  /** Internal event API. Injectable for tests. */
  eventApi?: EventApi;
  /** Mail-slot transport. Injectable for tests. */
  pluginTransport?: MailSlotTransport;
  /** API base URL handed to plugins in the connect event. Defaults
   * to the compose service address (OUCHI_API_BASE_URL overrides). */
  pluginApiBaseUrl?: string;
  /** Start the plugin tick timer (the real server only). */
  startPluginTransport?: boolean;
}

const DEFAULT_ICONIFY_API_BASE = "https://api.iconify.design";

export function createApp(
  database: PortalDatabase,
  options: CreateAppOptions = {},
) {
  const app = new Hono();
  const iconifyApiBase = (
    options.iconifyApiBase ?? DEFAULT_ICONIFY_API_BASE
  ).replace(/\/+$/, "");
  const statusStore =
    options.statusStore ??
    new StatusStore(Date.now, (pluginId) => {
      try {
        return database.getPlugin(pluginId)?.settingsPort ?? null;
      } catch {
        return null;
      }
    });
  const eventApi = options.eventApi ?? new EventApi();
  const pluginTransport =
    options.pluginTransport ??
    new MailSlotTransport(database, eventApi, {
      apiBaseUrl:
        options.pluginApiBaseUrl ??
        process.env.OUCHI_API_BASE_URL ??
        "http://ouchi-portal:3000",
      deliveryHost: process.env.OUCHI_PLUGIN_HOST || undefined,
    });
  // Inbound consumers: a join event fills the plugin's registry
  // row; a notify event carrying a message becomes a notice the
  // portal shows as a snackbar (memory only, see server/notices.ts).
  const noticeStore = new NoticeStore();
  eventApi.onInbound((event) => {
    if (event.type === "join") {
      database.updatePluginInfo(event.pluginId, event.info);
    }
    if (event.type === "notify") {
      const payload = sanitizeNotifyEvent(event.event);
      if (payload !== null) {
        const plugin = database
          .listPlugins()
          .find((item) => item.id === event.pluginId);
        noticeStore.add({
          pluginId: event.pluginId,
          pluginName: plugin?.name ?? null,
          payload,
        });
      }
    }
  });
  if (options.startPluginTransport) {
    pluginTransport.start();
  }

  app.get("/api/health", (context) =>
    context.json({
      ok: true,
      service: "ouchi.local",
    }),
  );

  // Iconify icons are served through the portal origin so the browser
  // never talks to the public API directly: the upstream is the
  // self-hosted API when one is configured, the public API otherwise.
  app.get("/iconify/*", async (context) => {
    const url = new URL(context.req.url);
    const upstream =
      iconifyApiBase + url.pathname.slice("/iconify".length) + url.search;
    try {
      const response = await fetch(upstream, {
        signal: AbortSignal.timeout(10_000),
      });
      const headers: Record<string, string> = {};
      const contentType = response.headers.get("content-type");
      if (contentType) {
        headers["Content-Type"] = contentType;
      }
      const cacheControl = response.headers.get("cache-control");
      if (cacheControl) {
        headers["Cache-Control"] = cacheControl;
      }
      return new Response(await response.arrayBuffer(), {
        status: response.status,
        headers,
      });
    } catch {
      return context.json(
        { error: "Iconify API に接続できません" },
        502,
      );
    }
  });

  app.get("/api/portal", (context) =>
    context.json(database.getPortalData()),
  );

  registerPluginRoutes(app, {
    database,
    pluginTransport,
    eventApi,
    noticeStore,
  });

  registerTransferRoutes(app, database);

  registerProjectRoutes(app, database);

  registerMonitoringRoutes(app, { database, statusStore });

  registerNetworksRoutes(app, database);
  registerDevicesRoutes(app, database);
  registerInterfacesRoutes(app, database);
  registerServicesRoutes(app, database);
  registerRelationsRoutes(app, database);
  registerPluginPropertyRoutes(app, database);

  app.notFound((context) =>
    context.json({ error: "APIエンドポイントが見つかりません" }, 404),
  );

  return app;
}
