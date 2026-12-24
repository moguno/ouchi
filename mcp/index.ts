import { serve } from "@hono/node-server";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  createUnixFetch,
  OUCHI_SOCKET_NAME,
} from "../server/unixSocket";
import { createMcpApp, MCP_SERVER_NAME } from "./protocol";
import { LedgerRestClient, type FetchImplementation } from "./restClient";

const port = Number(process.env.MCP_PORT ?? 3333);
const hostname = process.env.MCP_HOST ?? "0.0.0.0";
const restApiUrl =
  process.env.OUCHI_REST_URL?.trim() || "http://127.0.0.1:3000";
// Upstream over the shared Unix socket when one is configured
// (OUCHI_SOCKET_PATH, or OUCHI_SOCKET_DIR + ouchi.sock) and
// present; TCP (OUCHI_REST_URL) otherwise, so a standalone MCP
// against a TCP-only ouchi keeps working. The check is per
// request, so ouchi starting after MCP is picked up.
const socketPath =
  process.env.OUCHI_SOCKET_PATH ??
  (process.env.OUCHI_SOCKET_DIR
    ? join(process.env.OUCHI_SOCKET_DIR, OUCHI_SOCKET_NAME)
    : null);
const upstreamFetch: FetchImplementation = socketPath
  ? (input, init) =>
      existsSync(socketPath)
        ? createUnixFetch(socketPath)(input, init)
        : globalThis.fetch(input, init)
  : globalThis.fetch;
const client = new LedgerRestClient(restApiUrl, upstreamFetch);
const app = createMcpApp(client);

const server = serve(
  {
    fetch: app.fetch,
    hostname,
    port,
  },
  (info) => {
    console.log(
      `${MCP_SERVER_NAME} listening on http://${hostname}:${info.port}/mcp`,
    );
    console.log(
      socketPath
        ? `REST API upstream: unix://${socketPath} (fallback ${restApiUrl})`
        : `REST API upstream: ${restApiUrl}`,
    );
    console.log(
      "WARNING: authentication is disabled. Keep this endpoint on the LAN; never expose it to the WAN.",
    );
  },
);

function shutdown() {
  server.close(() => process.exit(0));
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
