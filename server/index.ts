import { getRequestListener, serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { join, resolve } from "node:path";
import { createApp } from "./app";
import { PortalDatabase } from "./db";
import {
  OUCHI_SOCKET_NAME,
  prepareSocketPath,
  restrictSocketPermissions,
} from "./unixSocket";
import {
  defaultTlsDir,
  loadTlsMaterial,
  resolveHttpsPort,
} from "./tls";

const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOST ?? "0.0.0.0";
const databasePath = process.env.OUCHI_DB_PATH
  ? resolve(process.env.OUCHI_DB_PATH)
  : resolve(process.cwd(), "data", "ouchi.sqlite");
const database = new PortalDatabase({
  filename: process.env.OUCHI_DB_PATH ? databasePath : undefined,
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
    console.log(`SQLite ledger: ${databasePath}`);
  },
);


// Self-signed HTTPS alongside HTTP (2026-12-26): the same app
// on a second TCP port, so a LAN origin becomes a secure
// context (OPFS key vault, async Clipboard API) once the user
// clicks through the browser warning. HTTP stays: plugins,
// MCP/pochi TCP fallbacks and existing bookmarks use it, and
// nothing internal needs TLS. The certificate is generated on
// first start and persisted next to the ledger database
// (OUCHI_TLS_DIR overrides; OUCHI_TLS_CERT / OUCHI_TLS_KEY
// supply a real pair). OUCHI_HTTPS_PORT=0 disables it. A TLS
// failure is logged and leaves HTTP serving, like the Unix
// socket below.
let httpsServer: ReturnType<typeof createHttpsServer> | null = null;
try {
  const httpsPort = resolveHttpsPort(process.env.OUCHI_HTTPS_PORT);
  if (httpsPort !== null) {
    if (httpsPort === port) {
      throw new Error(
        `OUCHI_HTTPS_PORT (${httpsPort}) が PORT と同じです`,
      );
    }
    const material = loadTlsMaterial({
      tlsDir: process.env.OUCHI_TLS_DIR
        ? resolve(process.env.OUCHI_TLS_DIR)
        : defaultTlsDir(databasePath),
      certPath: process.env.OUCHI_TLS_CERT,
      keyPath: process.env.OUCHI_TLS_KEY,
    });
    httpsServer = createHttpsServer(
      { cert: material.cert, key: material.key },
      getRequestListener(app.fetch),
    );
    httpsServer.on("error", (error) => {
      console.error(`HTTPSの待ち受けに失敗しました: ${error.message}`);
    });
    httpsServer.listen(httpsPort, hostname, () => {
      console.log(
        `ouchi.local listening on https://${hostname}:${httpsPort} ` +
          `(self-signed${material.generated ? ", generated" : ""}, ` +
          `SHA-256 ${material.fingerprint})`,
      );
    });
  }
} catch (error) {
  console.error(
    `HTTPSを用意できませんでした: ${error instanceof Error ? error.message : error}`,
  );
  httpsServer = null;
}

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
  httpsServer?.close();
  socketServer?.close();
  server.close(() => {
    database.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
