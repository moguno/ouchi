import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { resolve } from "node:path";
import { createApp } from "./app";
import { PortalDatabase } from "./db";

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

function shutdown() {
  server.close(() => {
    database.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
