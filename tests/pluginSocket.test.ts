// @vitest-environment node

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getRequestListener } from "@hono/node-server";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";
import { EventApi } from "../server/eventApi";
import { MailSlotTransport } from "../server/plugins";
import {
  createUnixFetch,
  isPluginSocketName,
  prepareSocketPath,
} from "../server/unixSocket";

const fixtureSeedPath = fileURLToPath(
  new URL("./fixtures/home-lab-seed.sql", import.meta.url),
);

describe("plugin Unix socket transport", () => {
  let directory: string;
  let database: PortalDatabase;
  let app: ReturnType<typeof createApp>;
  let eventApi: EventApi;
  let tcpPosts: { url: string; body: Record<string, unknown> }[];
  let socketPosts: { socketPath: string; body: Record<string, unknown> }[];
  let servers: Server[];

  const flush = () => new Promise((resolve) => setTimeout(resolve, 15));

  const register = (body: unknown) =>
    app.request("/api/plugins", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-socket-test-"));
    database = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: join(directory, "ledger.sqlite"),
    });
    for (const plugin of database.listPlugins()) {
      database.deletePlugin(plugin.id);
    }
    tcpPosts = [];
    socketPosts = [];
    servers = [];
    eventApi = new EventApi();
    const transport = new MailSlotTransport(database, eventApi, {
      apiBaseUrl: "http://ouchi-portal:3000",
      socketDir: directory,
      poster: async (url, body) => {
        tcpPosts.push({ url, body: body as Record<string, unknown> });
        return { ok: true, json: null };
      },
      socketPoster: async (socketPath, body) => {
        socketPosts.push({
          socketPath,
          body: body as Record<string, unknown>,
        });
        return { ok: true, json: null };
      },
    });
    app = createApp(database, { eventApi, pluginTransport: transport });
  });

  afterEach(async () => {
    for (const server of servers) {
      await new Promise((resolve) => server.close(resolve));
    }
    rmSync(directory, { recursive: true, force: true });
  });

  it("seeds pochi with its socket name and the port fallback", () => {
    const fresh = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: join(directory, "fresh.sqlite"),
    });
    expect(
      fresh.listPlugins().map((plugin) => [plugin.port, plugin.socket]),
    ).toEqual([[8091, "pochi.sock"]]);
  });

  it("registers by socket name, rejects paths and duplicates", async () => {
    expect((await register({ socket: "stub.sock" })).status).toBe(200);
    expect((await register({ socket: "stub.sock" })).status).toBe(409);
    expect((await register({ socket: "../evil.sock" })).status).toBe(400);
    expect((await register({ socket: "/run/ouchi/stub.sock" })).status).toBe(
      400,
    );
    expect((await register({ socket: "no-suffix" })).status).toBe(400);
    expect(isPluginSocketName("pochi.sock")).toBe(true);
    expect(isPluginSocketName("a/b.sock")).toBe(false);
  });

  it("delivers over the socket while it exists, else falls back to the port", async () => {
    await register({ port: 18091, socket: "stub.sock" });
    await flush();
    // No socket file yet: TCP delivery as before.
    expect(tcpPosts).toHaveLength(1);
    expect(socketPosts).toHaveLength(0);

    const server = createServer((_req, res) => res.end("{}"));
    servers.push(server);
    await new Promise<void>((resolve) =>
      server.listen(join(directory, "stub.sock"), resolve),
    );
    eventApi.publishOutbound({ type: "tick" });
    await flush();
    expect(socketPosts).toHaveLength(1);
    expect(socketPosts[0].socketPath).toBe(join(directory, "stub.sock"));
    expect(socketPosts[0].body.type).toBe("tick");
    expect(tcpPosts).toHaveLength(1);
  });

  it("proxies file callbacks over the socket and rejects other paths", async () => {
    const plugin = database.createPlugin(null, "stub.sock");
    const server = createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(`callback:${req.url}`);
    });
    servers.push(server);
    await new Promise<void>((resolve) =>
      server.listen(join(directory, "stub.sock"), resolve),
    );

    const response = await app.request(
      `/api/plugins/${plugin.id}/callback/file/2/etc/hosts`,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("callback:/file/2/etc/hosts");

    const rejected = await app.request(
      `/api/plugins/${plugin.id}/callback/events`,
    );
    expect(rejected.status).toBe(400);
    const missing = await app.request("/api/plugins/9999/callback/file/2/x");
    expect(missing.status).toBe(404);
  });

  it("serves the same app over a Unix socket and cleans stale sockets", async () => {
    const socketPath = join(directory, "ouchi.sock");
    prepareSocketPath(socketPath);
    const server = createServer(getRequestListener(app.fetch));
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));

    const fetchImpl = createUnixFetch(socketPath);
    const response = await fetchImpl("http://ouchi-portal:3000/api/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });

    // A stale socket file is removed; a regular file is not.
    await new Promise((resolve) => server.close(resolve));
    servers = [];
    prepareSocketPath(socketPath);
    writeFileSync(socketPath, "not a socket");
    expect(() => prepareSocketPath(socketPath)).toThrow();
  });
});
