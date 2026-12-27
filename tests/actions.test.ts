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

// Plugin actions (2026-12-08): plugins declare actions in their
// join event; the portal renders them and pressing one fires an
// action event with the active project as context and the
// declared parameters validated.
describe("plugin actions", () => {
  let directory: string;
  let app: ReturnType<typeof createApp>;
  let eventApi: EventApi;
  let posts: { url: string; body: Record<string, unknown> }[];
  let stubEvents: unknown[];
  let pluginId: number;
  let projectId: number;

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

  const joinWith = async (actions: unknown) => {
    stubEvents = [{ type: "join", name: "pochi", actions }];
    eventApi.publishOutbound({ type: "tick" });
    await flush();
  };

  const listPlugins = async () => {
    const response = await app.request("/api/plugins");
    return (await response.json()) as {
      plugins: Record<string, unknown>[];
    };
  };

  const fire = (actionId: string, body: unknown, id: unknown = pluginId) =>
    app.request(`/api/plugins/${id}/actions/${actionId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-actions-test-"));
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
    const created = (await registered.json()) as {
      plugin: { id: number };
    };
    pluginId = created.plugin.id;
    const projects = (await (
      await app.request("/api/projects")
    ).json()) as { id: number }[];
    projectId = projects[0].id;
    await flush();
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("exposes declared actions, dropping malformed ones", async () => {
    await joinWith([
      { id: "commit", label: "コミット" },
      { id: "Bad ID", label: "落ちる" },
      { id: "commit", label: "重複も落ちる" },
      { id: "no-label" },
      {
        id: "set-interval",
        label: "収集間隔を変更",
        presentation: "menu",
        params: [
          { name: "minutes", label: "間隔（分）", type: "number", default: 1 },
          { name: "mode", label: "モード", type: "select" },
        ],
      },
    ]);
    const { plugins } = await listPlugins();
    expect(plugins[0].actions).toEqual([
      { id: "commit", label: "コミット", presentation: "button" },
      {
        id: "set-interval",
        label: "収集間隔を変更",
        presentation: "menu",
        params: [
          { name: "minutes", label: "間隔（分）", type: "number", default: 1 },
        ],
      },
    ]);
  });

  it("delivers an action event with project context and params", async () => {
    await joinWith([
      { id: "commit", label: "コミット" },
      {
        id: "set-interval",
        label: "収集間隔を変更",
        params: [
          { name: "minutes", label: "間隔（分）", type: "number", default: 1 },
        ],
      },
    ]);
    const response = await fire("set-interval", {
      projectId,
      params: { minutes: 5 },
    });
    expect(response.status).toBe(200);
    const { requestId } = (await response.json()) as { requestId: string };
    expect(requestId).toMatch(/^act-/);
    await flush();
    const delivered = posts.filter((post) => post.body.type === "action");
    expect(delivered).toHaveLength(1);
    expect(delivered[0].url).toBe(SLOT_URL);
    expect(delivered[0].body).toEqual({
      type: "action",
      actionId: "set-interval",
      requestId,
      projectId,
      params: { minutes: 5 },
      target: {
        type: "project",
        deviceId: null,
        interfaceId: null,
        serviceId: null,
      },
    });

    // Defaults fill in when a parameter is omitted.
    const second = await fire("commit", { projectId });
    expect(second.status).toBe(200);
    await flush();
    const all = posts.filter((post) => post.body.type === "action");
    expect(all[1].body.params).toEqual({});
  });

  it("rejects unknown actions, bad projects and bad params", async () => {
    await joinWith([
      {
        id: "set-interval",
        label: "収集間隔を変更",
        params: [
          { name: "minutes", label: "間隔（分）", type: "number", default: 1 },
        ],
      },
    ]);
    expect((await fire("nope", { projectId })).status).toBe(404);
    expect((await fire("set-interval", { projectId: 99999 })).status).toBe(
      400,
    );
    expect(
      (await fire("set-interval", { projectId, params: { minutes: "5" } }))
        .status,
    ).toBe(400);
    expect(
      (await fire("set-interval", { projectId, params: { bogus: 1 } }))
        .status,
    ).toBe(400);
    expect((await fire("set-interval", { projectId }, "abc")).status).toBe(
      400,
    );
    expect((await fire("set-interval", { projectId }, 99999)).status).toBe(
      404,
    );
  });

  it("sanitizes declared targets, dropping unknown kinds", async () => {
    await joinWith([
      {
        id: "inspect",
        label: "調べる",
        targets: ["device", "bogus", "device", "service", 42],
      },
      { id: "plain", label: "従来どおり" },
    ]);
    const { plugins } = await listPlugins();
    expect(plugins[0].actions).toEqual([
      {
        id: "inspect",
        label: "調べる",
        presentation: "button",
        targets: ["device", "service"],
      },
      { id: "plain", label: "従来どおり", presentation: "button" },
    ]);
  });

  it("validates and normalizes the invocation target", async () => {
    await joinWith([
      {
        id: "inspect",
        label: "調べる",
        targets: [
          "device",
          "interface",
          "device-management-interface",
          "service",
        ],
      },
    ]);
    // Device 1 (nanopi) owns interface 1; make it the management
    // interface for the management-interface target below.
    const deviceResponse = await app.request("/api/devices/1");
    const device = (await deviceResponse.json()) as Record<string, unknown>;
    const { id: _id, interfaces: _ifaces, ...deviceInput } = device;
    const updated = await app.request("/api/devices/1", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...deviceInput, sshUser: "pi", managementInterfaceId: 1 }),
    });
    expect(updated.status).toBe(200);

    // A declared target is required.
    expect((await fire("inspect", { projectId })).status).toBe(400);
    // An undeclared target kind is a 400: every problem with
    // the target specification is a 400, and 404 is reserved
    // for the path resources (plugin / action) (user decision,
    // 2026-12-10).
    expect(
      (
        await fire("inspect", {
          projectId,
          target: { type: "project" },
        })
      ).status,
    ).toBe(400);
    // Unknown device: also a 400, like belonging mismatches.
    expect(
      (
        await fire("inspect", {
          projectId,
          target: { type: "device", deviceId: 99999 },
        })
      ).status,
    ).toBe(400);
    // Interface 2 belongs to device 2, not device 1.
    expect(
      (
        await fire("inspect", {
          projectId,
          target: { type: "interface", interfaceId: 2, deviceId: 1 },
        })
      ).status,
    ).toBe(400);

    const deviceFire = await fire("inspect", {
      projectId,
      target: { type: "device", deviceId: 1 },
    });
    expect(deviceFire.status).toBe(200);
    await flush();
    let delivered = posts.filter((post) => post.body.type === "action");
    expect(delivered.at(-1)?.body.target).toEqual({
      type: "device",
      deviceId: 1,
      interfaceId: null,
      serviceId: null,
    });

    // The portal resolves the management interface; the server
    // fills (and checks) the interface id.
    const mgmtFire = await fire("inspect", {
      projectId,
      target: { type: "device-management-interface", deviceId: 1 },
    });
    expect(mgmtFire.status).toBe(200);
    await flush();
    delivered = posts.filter((post) => post.body.type === "action");
    expect(delivered.at(-1)?.body.target).toEqual({
      type: "device-management-interface",
      deviceId: 1,
      interfaceId: 1,
      serviceId: null,
    });

    // A service target derives its device through the interface.
    const servicesResponse = await app.request("/api/services");
    const services = (await servicesResponse.json()) as {
      id: number;
      interfaceId: number;
    }[];
    const service = services[0];
    const serviceFire = await fire("inspect", {
      projectId,
      target: { type: "service", serviceId: service.id },
    });
    expect(serviceFire.status).toBe(200);
    await flush();
    delivered = posts.filter((post) => post.body.type === "action");
    const serviceTarget = delivered.at(-1)?.body.target as {
      deviceId: number | null;
      interfaceId: number | null;
    };
    expect(serviceTarget.interfaceId).toBe(service.interfaceId);
    expect(serviceTarget.deviceId).not.toBeNull();
  });

  it("password parameters: default is dropped, value is delivered once", async () => {
    await joinWith([
      {
        id: "set-secret",
        label: "秘密を設定",
        presentation: "menu",
        targets: ["device"],
        params: [
          { name: "username", label: "ユーザー名", type: "string" },
          { name: "password", label: "パスワード", type: "password", default: "must-not-stick" },
        ],
      },
    ]);
    const { plugins } = await listPlugins();
    expect(JSON.stringify(plugins)).not.toContain("must-not-stick");
    expect(plugins[0].actions).toEqual([
      {
        id: "set-secret",
        label: "秘密を設定",
        presentation: "menu",
        targets: ["device"],
        params: [
          { name: "username", label: "ユーザー名", type: "string" },
          { name: "password", label: "パスワード", type: "password" },
        ],
      },
    ]);
    const response = await fire("set-secret", {
      projectId,
      target: { type: "device", deviceId: 1 },
      params: { username: "admin", password: "s3cret" },
    });
    expect(response.status).toBe(200);
    await flush();
    const delivered = posts.filter((post) => post.body.type === "action");
    expect(delivered.at(-1)?.body.params).toEqual({
      username: "admin",
      password: "s3cret",
    });
    expect(
      (
        await fire("set-secret", {
          projectId,
          target: { type: "device", deviceId: 1 },
          params: { password: 42 },
        })
      ).status,
    ).toBe(400);
  });
});
