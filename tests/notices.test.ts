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
  type PluginPoster,
} from "../server/plugins";

const fixtureSeedPath = fileURLToPath(
  new URL("./fixtures/home-lab-seed.sql", import.meta.url),
);

const SLOT_URL = "http://host.docker.internal:18091/events";

// Plugin notices: notify events riding tick responses become
// snackbars via GET /api/notices (2026-12-08).
describe("plugin notices", () => {
  let directory: string;
  let app: ReturnType<typeof createApp>;
  let eventApi: EventApi;
  let posts: { url: string; body: Record<string, unknown> }[];
  let stubEvents: unknown[];

  const poster: PluginPoster = async (url, body) => {
    posts.push({ url, body: body as Record<string, unknown> });
    const record = body as { type?: string };
    if (record.type === "tick" && stubEvents.length > 0) {
      const events = stubEvents.splice(0, stubEvents.length);
      return { ok: true, json: { events } };
    }
    return { ok: true, json: null };
  };

  const flush = () =>
    new Promise((resolve) => setTimeout(resolve, 15));

  const tick = async () => {
    eventApi.publishOutbound({ type: "tick" });
    await flush();
  };

  const getNotices = async (since?: number) => {
    const response = await app.request(
      since === undefined ? "/api/notices" : `/api/notices?since=${since}`,
    );
    expect(response.status).toBe(200);
    return (await response.json()) as {
      notices: Record<string, unknown>[];
    };
  };

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-notices-test-"));
    const database = new PortalDatabase({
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
    eventApi = new EventApi();
    const transport = new MailSlotTransport(database, eventApi, {
      apiBaseUrl: "http://ouchi-portal:3000",
      poster,
    });
    app = createApp(database, { eventApi, pluginTransport: transport });
    const registered = await app.request("/api/plugins", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ port: 18091 }),
    });
    expect(registered.status).toBe(200);
    await flush();
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("turns a notify event into a notice with the plugin name", async () => {
    stubEvents = [{ type: "join", name: "pochi" }];
    await tick();
    stubEvents = [
      {
        type: "notify",
        kind: "commit-succeeded",
        requestId: "req-abc",
        message: "台帳をコミットしました",
      },
    ];
    await tick();

    const { notices } = await getNotices();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      pluginName: "pochi",
      kind: "commit-succeeded",
      requestId: "req-abc",
      message: "台帳をコミットしました",
    });
    const id = notices[0].id as number;
    expect((await getNotices(id)).notices).toHaveLength(0);
    expect((await getNotices(0)).notices).toHaveLength(1);
  });

  it("drops notify events without a message", async () => {
    stubEvents = [
      { type: "notify", kind: "something-happened" },
      { type: "notify", message: "   " },
      { type: "something-else", message: "届かない" },
    ];
    await tick();
    expect((await getNotices()).notices).toHaveLength(0);
  });

});
