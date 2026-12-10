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

const SLOT_URL = "http://stub-plugin:8091/events";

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

  const register = (slotUrl: unknown = SLOT_URL) =>
    app.request("/api/plugins", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slotUrl }),
    });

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
    // The view shows the base URL (the full slot URL without the
    // trailing /events), while delivery still goes to the slot.
    expect(plugins[0].slotUrl).toBe("http://stub-plugin:8091");
    expect(plugins[0].name).toBeNull();
    expect(plugins[0].lastOkAt).not.toBeNull();
  });

  it("registers by base URL alone and delivers to base + /events", async () => {
    const response = await register("http://stub-plugin:8091");
    expect(response.status).toBe(200);
    await flush();
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toBe(SLOT_URL);
    expect(posts[0].body.type).toBe("connect");
    const { plugins } = await listPlugins();
    expect(plugins[0].slotUrl).toBe("http://stub-plugin:8091");
  });

  it("treats the base URL and the full slot URL as the same plugin", async () => {
    expect((await register("http://stub-plugin:8091")).status).toBe(200);
    expect((await register(SLOT_URL)).status).toBe(409);
    expect((await register("http://stub-plugin:8091/")).status).toBe(409);
  });

  it("rejects duplicates and invalid slot URLs", async () => {
    expect((await register()).status).toBe(200);
    expect((await register()).status).toBe(409);
    expect((await register("not a url")).status).toBe(400);
    expect((await register("ftp://example.com/slot")).status).toBe(400);
    expect((await register("")).status).toBe(400);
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
    ).toEqual({ name: "pochi", actions: [] });
    expect(
      sanitizeJoinInfo({
        type: "join",
        settings: { port: 8091, path: "/settings" },
      }),
    ).toEqual({
      settingsPort: 8091,
      settingsPath: "/settings",
      actions: [],
    });
    expect(sanitizeJoinInfo({ type: "notify" })).toBeNull();
    expect(sanitizeJoinInfo("join")).toBeNull();
  });
});
