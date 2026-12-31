import { Hono } from "hono";
import { PortalDatabase } from "./db";
import { EventApi } from "./eventApi";
import { NoticeStore, sanitizeNotifyEvent } from "./notices";
import { MailSlotTransport } from "./plugins";
import { StatusStore } from "./status";
import { DiscoveryStore } from "./discovery";
import { TipsStore } from "./tips";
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
import { registerDiscoveryRoutes } from "./routes/discovery";
import { registerTipsRoutes } from "./routes/tips";
import {
  terminalSessionsFromEnv,
  type TerminalSessions,
} from "./terminal";
import { registerTerminalRoutes } from "./routes/terminal";
import { ReportStore } from "./reports";
import { registerReportsRoutes } from "./routes/reports";
import { KeyStore } from "./keys";
import { registerKeyRoutes } from "./routes/keys";
import type { TerminalKeyFile, TerminalSessionRequest } from "./terminal";
import { IconifyStore } from "./iconify";

export interface CreateAppOptions {
  /** Bundled Iconify data store. Injectable for tests. */
  iconifyStore?: IconifyStore;
  /** In-memory status store. Injectable for tests; the server uses
   * one store per process, created at startup. */
  statusStore?: StatusStore;
  /** In-memory volatile discovery store. Injectable for tests. */
  discoveryStore?: DiscoveryStore;
  /** In-memory volatile Tips store. Injectable for tests. */
  tipsStore?: TipsStore;
  /** Internal event API. Injectable for tests. */
  eventApi?: EventApi;
  /** Mail-slot transport. Injectable for tests. */
  pluginTransport?: MailSlotTransport;
  /** API base URL handed to plugins in the connect event. Defaults
   * to the compose service address (OUCHI_API_BASE_URL overrides). */
  pluginApiBaseUrl?: string;
  /** Start the plugin tick timer (the real server only). */
  startPluginTransport?: boolean;
  /** Built-in terminal sessions. Injectable for tests; the
   * server builds them from the environment (opt-in). */
  terminalSessions?: TerminalSessions;
  /** Server-held SSH keys. Injectable for tests. */
  keyStore?: KeyStore;
}

export function createApp(
  database: PortalDatabase,
  options: CreateAppOptions = {},
) {
  const app = new Hono();
  const iconifyStore = options.iconifyStore ?? new IconifyStore();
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
          pluginName: plugin?.displayName ?? plugin?.name ?? null,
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

  // Iconify icons are served by the portal itself from the bundled
  // @iconify/json data (every set), in the URL shape the frontend
  // already uses: /iconify/<prefix>/<name>.svg and /iconify/search.
  app.get("/iconify/search", (context) => {
    const query = context.req.query("query") ?? "";
    const limitParam = Number(context.req.query("limit") ?? 48);
    const limit =
      Number.isFinite(limitParam) && limitParam > 0
        ? Math.min(Math.floor(limitParam), 999)
        : 48;
    return context.json(iconifyStore.search(query, limit));
  });
  app.get("/iconify/:prefix/:file", (context) => {
    const file = context.req.param("file");
    if (!file.endsWith(".svg")) {
      return context.json({ error: "アイコンが見つかりません" }, 404);
    }
    const svg = iconifyStore.renderSvg(
      context.req.param("prefix"),
      file.slice(0, -".svg".length),
      {
        width: context.req.query("width"),
        height: context.req.query("height"),
      },
    );
    if (svg === null) {
      return context.json({ error: "アイコンが見つかりません" }, 404);
    }
    return new Response(svg, {
      headers: {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "public, max-age=604800",
      },
    });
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
  registerDiscoveryRoutes(app, {
    database,
    discoveryStore: options.discoveryStore ?? new DiscoveryStore(),
  });
  registerTipsRoutes(app, {
    database,
    tipsStore: options.tipsStore ?? new TipsStore(),
  });
  registerDevicesRoutes(app, database);
  registerInterfacesRoutes(app, database);
  registerServicesRoutes(app, database);
  registerRelationsRoutes(app, database);
  registerPluginPropertyRoutes(app, database);
  const keyStore = options.keyStore ?? new KeyStore();
  if (process.env.OUCHI_SSH_AGENT_DIR) void keyStore.startAgent();
  registerKeyRoutes(app, keyStore);
  const keyFilesFor = (session: TerminalSessionRequest): TerminalKeyFile[] => {
    const files: TerminalKeyFile[] = [];
    if (session.global) {
      // All ouchi-held keys in ~/.ssh with .pub beside them and
      // a config listing them, so ssh / ssh-copy-id work plainly.
      // The default monitor key also takes the conventional
      // id_ed25519 name when it is ed25519, so a bare
      // `ssh-copy-id user@host` picks it up.
      const config: string[] = ["Host *"];
      for (const key of keyStore.list()) {
        const priv = keyStore.privateKey(key.id);
        if (!priv) continue;
        const base =
          key.purpose === "monitor" && key.isDefault && key.publicKey.startsWith("ssh-ed25519")
            ? "id_ed25519"
            : `id_ouchi_${key.purpose}_${key.id.slice(0, 8)}`;
        files.push({ name: `.ssh/${base}`, content: priv, mode: 0o600 });
        files.push({ name: `.ssh/${base}.pub`, content: key.publicKey, mode: 0o644 });
        config.push(`  IdentityFile ~/.ssh/${base}`);
      }
      if (files.length) {
        files.push({ name: ".ssh/config", content: config.join("\n"), mode: 0o600 });
      }
      return files;
    }
    const key = session.keyId
      ? keyStore.get(session.keyId)
      : keyStore.defaultFor("terminal");
    const priv = key ? keyStore.privateKey(key.id) : undefined;
    if (key && priv) {
      files.push({ name: ".ssh/id_ouchi", content: priv, mode: 0o600 });
      files.push({ name: ".ssh/id_ouchi.pub", content: key.publicKey, mode: 0o644 });
    }
    return files;
  };
  registerTerminalRoutes(
    app,
    options.terminalSessions ?? terminalSessionsFromEnv(keyFilesFor),
  );
  registerReportsRoutes(app, {
    database,
    reportStore: new ReportStore(database),
    noticeStore,
  });

  app.notFound((context) =>
    context.json({ error: "APIエンドポイントが見つかりません" }, 404),
  );

  return app;
}
