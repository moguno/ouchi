// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";
import { EventApi } from "../server/eventApi";
import {
  MailSlotTransport,
  sanitizeJoinInfo,
  type PluginPoster,
} from "../server/plugins";

const fixtureSeedPath = fileURLToPath(
  new URL("./fixtures/home-lab-seed.sql", import.meta.url),
);

const SLOT_URL = "http://host.docker.internal:18091/events";

describe("plugins (mail-slot events)", () => {
  let directory: string;
  let database: PortalDatabase;
  let app: ReturnType<typeof createApp>;
  let eventApi: EventApi;
  let posts: { url: string; body: Record<string, unknown> }[];
  let stubEvents: unknown[];
  let failPosts: boolean;

  const poster: PluginPoster = async (url, body) => {
    posts.push({ url, body: body as Record<string, unknown> });
    if (failPosts) {
      return { ok: false, json: null };
    }
    const record = body as { type?: string };
    if (record.type === "tick" && stubEvents.length > 0) {
      const events = stubEvents.splice(0, stubEvents.length);
      return { ok: true, json: { events } };
    }
    return { ok: true, json: null };
  };

  const flush = () =>
    new Promise((resolve) => setTimeout(resolve, 15));

  const register = (body: unknown = { port: 18091 }) =>
    app.request("/api/plugins", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const registerLegacy = (slotUrl: unknown) => register({ slotUrl });

  const listPlugins = async () => {
    const response = await app.request("/api/plugins");
    return (await response.json()) as {
      plugins: Record<string, unknown>[];
    };
  };

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-plugins-test-"));
    database = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: join(directory, "ledger.sqlite"),
    });
    // Remove the default pochi registration (port 8091) so the
    // stub plugin is the only delivery target.
    for (const plugin of database.listPlugins()) {
      database.deletePlugin(plugin.id);
    }
    posts = [];
    stubEvents = [];
    failPosts = false;
    eventApi = new EventApi();
    const transport = new MailSlotTransport(database, eventApi, {
      apiBaseUrl: "http://ouchi-portal:3000",
      poster,
    });
    app = createApp(database, { eventApi, pluginTransport: transport });
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("registers a plugin and delivers the connect event", async () => {
    const response = await register();
    expect(response.status).toBe(200);
    await flush();
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toBe(SLOT_URL);
    expect(posts[0].body.type).toBe("connect");
    expect(posts[0].body.apiBaseUrl).toBe("http://ouchi-portal:3000");
    expect(typeof posts[0].body.bootId).toBe("string");

    const { plugins } = await listPlugins();
    expect(plugins).toHaveLength(1);
    // The connect event tells the plugin its own registered id
    // (status reports name it for file callbacks).
    expect(posts[0].body.pluginId).toBe(plugins[0].id);
    // The view carries the registered port; delivery goes to
    // http://<delivery host>:<port>/events.
    expect(plugins[0].port).toBe(18091);
    expect(plugins[0].name).toBeNull();
    expect(plugins[0].lastOkAt).not.toBeNull();
  });

  it("accepts a legacy slotUrl body by extracting its port", async () => {
    const response = await registerLegacy("http://stub-plugin:18091");
    expect(response.status).toBe(200);
    await flush();
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toBe(SLOT_URL);
    expect(posts[0].body.type).toBe("connect");
    const { plugins } = await listPlugins();
    expect(plugins[0].port).toBe(18091);
  });

  it("treats a legacy slotUrl for the same port as a duplicate", async () => {
    expect((await register()).status).toBe(200);
    expect(
      (await registerLegacy("http://stub-plugin:18091/events")).status,
    ).toBe(409);
  });

  it("rejects duplicates and invalid ports", async () => {
    expect((await register()).status).toBe(200);
    expect((await register()).status).toBe(409);
    expect((await register({ port: 0 })).status).toBe(400);
    expect((await register({ port: 65536 })).status).toBe(400);
    expect((await register({ port: 1.5 })).status).toBe(400);
    expect((await register({})).status).toBe(400);
    expect((await registerLegacy("not a url")).status).toBe(400);
    expect((await registerLegacy("ftp://example.com/slot")).status).toBe(400);
    // A legacy URL without an explicit port cannot be read across.
    expect((await registerLegacy("http://stub-plugin")).status).toBe(400);
    expect((await registerLegacy("")).status).toBe(400);
  });

  it("registers pochi on port 8091 by default, once only", async () => {
    const fresh = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: join(directory, "fresh.sqlite"),
    });
    expect(fresh.listPlugins().map((plugin) => plugin.port)).toEqual([
      8091,
    ]);
    const pochi = fresh.listPlugins()[0];
    fresh.deletePlugin(pochi.id);
    const reopened = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: join(directory, "fresh.sqlite"),
    });
    expect(reopened.listPlugins()).toHaveLength(0);
  });

  it("fills plugin information from the join event on a tick", async () => {
    await register();
    await flush();
    posts = [];
    stubEvents = [
      {
        type: "join",
        name: "pochi",
        description: "ホームラボの収集役",
        settings: { port: 8091, path: "/" },
      },
      { type: "something-else", note: "accepted and dropped" },
    ];
    eventApi.publishOutbound({ type: "tick" });
    await flush();
    expect(posts).toHaveLength(1);
    expect(posts[0].body.type).toBe("tick");
    expect(posts[0].body.tick).toBe(1);
    expect(typeof posts[0].body.bootId).toBe("string");

    const { plugins } = await listPlugins();
    // Ticks restate the recipient's own plugin id.
    expect(posts[0].body.pluginId).toBe(plugins[0].id);
    expect(plugins[0].name).toBe("pochi");
    expect(plugins[0].description).toBe("ホームラボの収集役");
    expect(plugins[0].settingsPort).toBe(8091);
    expect(plugins[0].settingsPath).toBe("/");
  });

  it("records failed deliveries as liveness only", async () => {
    failPosts = true;
    await register();
    await flush();
    const { plugins } = await listPlugins();
    expect(plugins[0].lastOkAt).toBeNull();
    expect(plugins[0].lastAttemptAt).not.toBeNull();
  });

  it("unregisters a plugin and 404s afterwards", async () => {
    await register();
    const { plugins } = await listPlugins();
    const id = plugins[0].id as number;
    const removed = await app.request(`/api/plugins/${id}`, {
      method: "DELETE",
    });
    expect(removed.status).toBe(200);
    expect((await listPlugins()).plugins).toHaveLength(0);
    const again = await app.request(`/api/plugins/${id}`, {
      method: "DELETE",
    });
    expect(again.status).toBe(404);
    const connect = await app.request(`/api/plugins/${id}/connect`, {
      method: "POST",
    });
    expect(connect.status).toBe(404);
  });

  it("broadcasts the initial-setup event with hostname and port", async () => {
    await register();
    await flush();
    posts.length = 0;
    const response = await app.request("/api/projects/1/initial-setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hostname: "192.168.0.32", port: 3001 }),
    });
    expect(response.status).toBe(200);
    const { requestId } = (await response.json()) as {
      requestId: string;
    };
    expect(requestId).toMatch(/^setup-/);
    await flush();
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toEqual({
      type: "initial-setup",
      requestId,
      projectId: 1,
      hostname: "192.168.0.32",
      port: 3001,
    });
  });

  it("validates the initial-setup request", async () => {
    const post = (path: string, body: unknown) =>
      app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect(
      (await post("/api/projects/9999/initial-setup", {
        hostname: "host.local",
        port: 3000,
      })).status,
    ).toBe(404);
    expect(
      (await post("/api/projects/1/initial-setup", {
        hostname: "http://host.local",
        port: 3000,
      })).status,
    ).toBe(400);
    expect(
      (await post("/api/projects/1/initial-setup", {
        hostname: "host.local",
        port: 0,
      })).status,
    ).toBe(400);
    expect(
      (await post("/api/projects/1/initial-setup", {
        hostname: "host.local",
        port: 3000,
        extra: true,
      })).status,
    ).toBe(400);
  });

  it("answers 400 for malformed plugin ids", async () => {
    const removed = await app.request("/api/plugins/abc", {
      method: "DELETE",
    });
    expect(removed.status).toBe(400);
    expect(await removed.json()).toEqual({ error: "IDが不正です" });
    const connect = await app.request("/api/plugins/abc/connect", {
      method: "POST",
    });
    expect(connect.status).toBe(400);
    expect(await connect.json()).toEqual({ error: "IDが不正です" });
  });
});

describe("sanitizeJoinInfo", () => {
  it("keeps valid fields and drops invalid ones", () => {
    expect(
      sanitizeJoinInfo({
        type: "join",
        name: "pochi",
        settings: { port: 70000, path: "relative" },
      }),
    ).toEqual({ name: "pochi", actions: [], propertySchema: {} });
    expect(
      sanitizeJoinInfo({
        type: "join",
        settings: { port: 8091, path: "/settings" },
      }),
    ).toEqual({
      settingsPort: 8091,
      settingsPath: "/settings",
      actions: [],
      propertySchema: {},
    });
    // Port only: the callback-port announcement of a plugin
    // without a settings page (pochi since 2026-12-22). The
    // port is kept for file/log callbacks, no path is invented.
    expect(
      sanitizeJoinInfo({
        type: "join",
        settings: { port: 8091 },
      }),
    ).toEqual({
      settingsPort: 8091,
      actions: [],
      propertySchema: {},
    });
    expect(sanitizeJoinInfo({ type: "notify" })).toBeNull();
    expect(sanitizeJoinInfo("join")).toBeNull();
  });

  it("keeps a valid property schema and drops malformed entries", () => {
    const info = sanitizeJoinInfo({
      type: "join",
      name: "pochi",
      displayName: "pochi.local",
      propertySchema: {
        devices: [
          {
            name: "log.files",
            displayName: "ログファイル",
            type: "array",
            placeholder: "/var/log/...",
            description: "ログとして宣言するファイル",
          },
          { name: "Bad Name", type: "string" },
          { name: "log.files", type: "string" },
          { name: "watch.enabled", type: "boolean", default: "yes" },
          {
            name: "watch.level",
            type: "select",
            options: [
              { value: "error", displayName: "エラー" },
              { value: "error", displayName: "重複" },
              { value: "has:colon" },
            ],
            default: "error",
          },
          { name: "watch.device", type: "select", source: "devices" },
          {
            name: "watch.both",
            type: "select",
            options: [{ value: "a" }],
            source: "devices",
          },
          { name: "watch.none", type: "select" },
          { name: "accent", type: "color", default: "#D97706" },
          { name: "ports", type: "array", items: "number", default: [80, 443] },
          { name: "env", type: "map", default: { HOME: "/root" } },
          { name: "unknown", type: "funky" },
        ],
        nowhere: [{ name: "x", type: "string" }],
      },
    });
    expect(info?.displayName).toBe("pochi.local");
    expect(info?.propertySchema).toEqual({
      devices: [
        {
          name: "log.files",
          displayName: "ログファイル",
          type: "array",
          placeholder: "/var/log/...",
          description: "ログとして宣言するファイル",
        },
        { name: "watch.enabled", displayName: "watch.enabled", type: "boolean" },
        {
          name: "watch.level",
          displayName: "watch.level",
          type: "select",
          options: [{ value: "error", displayName: "エラー" }],
          default: "error",
        },
        {
          name: "watch.device",
          displayName: "watch.device",
          type: "select",
          source: "devices",
        },
        {
          name: "accent",
          displayName: "accent",
          type: "color",
          default: "#d97706",
        },
        {
          name: "ports",
          displayName: "ports",
          type: "array",
          items: "number",
          default: [80, 443],
        },
        {
          name: "env",
          displayName: "env",
          type: "map",
          default: { HOME: "/root" },
        },
      ],
    });
  });

  it("drops the schema when the plugin name is not a slug", () => {
    const info = sanitizeJoinInfo({
      type: "join",
      name: "Pochi!",
      propertySchema: { devices: [{ name: "x", type: "string" }] },
    });
    expect(info?.propertySchema).toEqual({});
  });
});
