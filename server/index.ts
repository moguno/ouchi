import { getRequestListener, serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { createApp } from "./app";
import { PortalDatabase } from "./db";
import {
  OUCHI_SOCKET_NAME,
  prepareSocketPath,
  restrictSocketPermissions,
} from "./unixSocket";

const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOST ?? "0.0.0.0";
const database = new PortalDatabase({
  filename: process.env.OUCHI_DB_PATH
    ? resolve(process.env.OUCHI_DB_PATH)
    : undefined,
});
const app = createApp(database, {
  startPluginTransport: true,
});

app.get("/api/*", (context) =>
  context.json({ error: "APIエンドポイントが見つかりません" }, 404),
);
// index.html references hashed assets; never let a browser heuristically
// cache it, or a deploy keeps serving the previous bundle.
const noCacheIndex = (path: string, context: { header: (name: string, value: string) => void }) => {
  if (path.endsWith("index.html")) {
    context.header("Cache-Control", "no-cache");
  }
};
app.use(
  "/*",
  serveStatic({
    root: "./demo-dist",
    onFound: noCacheIndex,
  }),
);
app.get(
  "*",
  serveStatic({
    path: "./index.html",
    root: "./demo-dist",
    onFound: noCacheIndex,
  }),
);

const server = serve(
  {
    fetch: app.fetch,
    hostname,
    port,
  },
  (info) => {
    console.log(
      `ouchi.local v1 listening on http://${hostname}:${info.port}`,
    );
    console.log(
      `SQLite ledger: ${
        process.env.OUCHI_DB_PATH
          ? resolve(process.env.OUCHI_DB_PATH)
          : resolve(process.cwd(), "data", "ouchi.sqlite")
      }`,
    );
  },
);

// TCP + Unix socket hybrid (2026-12-22): the same app (same
// process, same database) also listens on a Unix socket in
// the directory shared with the bundled containers, so MCP
// and pochi reach the API without a published TCP port. The
// socket is opt-in by environment: OUCHI_SOCKET_PATH names it
// directly, OUCHI_SOCKET_DIR names the shared directory (the
// socket is ouchi.sock inside it, and plugin sockets live
// there too). Without either, TCP only, as before.
const socketPath =
  process.env.OUCHI_SOCKET_PATH ??
  (process.env.OUCHI_SOCKET_DIR
    ? join(process.env.OUCHI_SOCKET_DIR, OUCHI_SOCKET_NAME)
    : null);
let socketServer: ReturnType<typeof createServer> | null = null;
if (socketPath) {
  try {
    prepareSocketPath(socketPath);
    socketServer = createServer(getRequestListener(app.fetch));
    socketServer.on("error", (error) => {
      console.error(`Unixソケットの待ち受けに失敗しました: ${error.message}`);
    });
    socketServer.listen(socketPath, () => {
      restrictSocketPermissions(socketPath);
      console.log(`ouchi.local listening on unix://${socketPath}`);
    });
  } catch (error) {
    console.error(
      `Unixソケットを用意できませんでした: ${error instanceof Error ? error.message : error}`,
    );
    socketServer = null;
  }
}

function shutdown() {
  socketServer?.close();
  server.close(() => {
    database.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
