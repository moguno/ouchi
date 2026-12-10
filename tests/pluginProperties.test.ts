// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";
import type {
  PortalApiDevice,
  PortalApiProject,
} from "../src/portal/types";
import { LedgerRestClient } from "../mcp/restClient";
import { callTool } from "../mcp/tools";

describe("plugin properties", () => {
  let directory: string;
  let database: PortalDatabase;
  let app: ReturnType<typeof createApp>;
  let deviceId: number;

  async function json<T>(response: Response): Promise<T> {
    return (await response.json()) as T;
  }

  async function put(path: string, body: unknown): Promise<Response> {
    return app.request(path, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async function getDevice(): Promise<PortalApiDevice> {
    return json<PortalApiDevice>(
      await app.request(`/api/devices/${deviceId}`),
    );
  }

  function deviceBody(
    properties: Record<string, string>,
    extra: Record<string, unknown> = {},
  ) {
    return {
      hostname: "memo-host",
      petname: null,
      category: "physical",
      sshUser: null,
      sshPort: null,
      meterEnabled: false,
      note: null,
      properties,
      ...extra,
    };
  }

  async function setPluginProperty(key: string, value: string) {
    const set = await put(`/api/plugin-properties/devices/${deviceId}`, {
      key,
      value,
    });
    expect(set.status).toBe(200);
    return set;
  }

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-plugin-property-test-"));
    database = new PortalDatabase({
      filename: join(directory, "ledger.sqlite"),
    });
    app = createApp(database);
    const created = await app.request("/api/devices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: 1,
        hostname: "memo-host",
        petname: null,
        category: "physical",
        sshUser: null,
        sshPort: null,
        meterEnabled: false,
        note: null,
        properties: { user_note: "hello" },
      }),
    });
    expect(created.status).toBe(201);
    deviceId = (await json<PortalApiDevice>(created)).id;
  });

  afterEach(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it("writes a plugin property into its own map through the dedicated API", async () => {
    const set = await setPluginProperty("owner_plugin", "docker-dock");
    const body = await json<{
      properties: Record<string, string>;
      pluginProperties: Record<string, string>;
    }>(set);
    expect(body.properties).toEqual({ user_note: "hello" });
    expect(body.pluginProperties).toEqual({
      owner_plugin: "docker-dock",
    });

    const device = await getDevice();
    expect(device.properties).toEqual({ user_note: "hello" });
    expect(device.pluginProperties).toEqual({
      owner_plugin: "docker-dock",
    });
  });

  it("keeps plugin properties in their map across ordinary saves", async () => {
    await setPluginProperty("owner_plugin", "docker-dock");
    const update = await put(
      `/api/devices/${deviceId}`,
      deviceBody({ user_note: "edited", another: "x" }),
    );
    expect(update.status).toBe(200);
    const device = await getDevice();
    expect(device.properties).toEqual({
      user_note: "edited",
      another: "x",
    });
    expect(device.pluginProperties).toEqual({
      owner_plugin: "docker-dock",
    });
  });

  it("allows a user memo to reuse a registry key (independent namespaces)", async () => {
    await setPluginProperty("owner_plugin", "docker-dock");
    const update = await put(
      `/api/devices/${deviceId}`,
      deviceBody({ user_note: "hello", owner_plugin: "user copy" }),
    );
    expect(update.status).toBe(200);
    const device = await getDevice();
    expect(device.properties).toEqual({
      user_note: "hello",
      owner_plugin: "user copy",
    });
    expect(device.pluginProperties).toEqual({
      owner_plugin: "docker-dock",
    });
  });

  it("rejects ordinary saves carrying a different pluginProperties map", async () => {
    await setPluginProperty("owner_plugin", "docker-dock");
    const forged = await put(
      `/api/devices/${deviceId}`,
      deviceBody(
        { user_note: "hello" },
        { pluginProperties: { owner_plugin: "forged" } },
      ),
    );
    expect(forged.status).toBe(400);

    const same = await put(
      `/api/devices/${deviceId}`,
      deviceBody(
        { user_note: "edited" },
        { pluginProperties: { owner_plugin: "docker-dock" } },
      ),
    );
    expect(same.status).toBe(200);
    expect((await getDevice()).pluginProperties).toEqual({
      owner_plugin: "docker-dock",
    });
  });

  it("rejects creates that carry a pluginProperties map", async () => {
    const created = await app.request("/api/devices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: 1,
        hostname: "memo-host-2",
        petname: null,
        category: "physical",
        sshUser: null,
        sshPort: null,
        meterEnabled: false,
        note: null,
        properties: {},
        pluginProperties: { owner_plugin: "docker-dock" },
      }),
    });
    expect(created.status).toBe(400);
  });

  it("leaves a same-named user memo in place when a plugin property is set", async () => {
    await setPluginProperty("user_note", "plugin copy");
    const device = await getDevice();
    expect(device.properties).toEqual({ user_note: "hello" });
    expect(device.pluginProperties).toEqual({
      user_note: "plugin copy",
    });
  });

  it("deletes a plugin property, and only a plugin property", async () => {
    await setPluginProperty("owner_plugin", "docker-dock");
    const userKey = await app.request(
      `/api/plugin-properties/devices/${deviceId}/user_note`,
      { method: "DELETE" },
    );
    expect(userKey.status).toBe(400);

    const deleted = await app.request(
      `/api/plugin-properties/devices/${deviceId}/owner_plugin`,
      { method: "DELETE" },
    );
    expect(deleted.status).toBe(200);
    const device = await getDevice();
    expect(device.properties).toEqual({ user_note: "hello" });
    expect(device.pluginProperties).toEqual({});

    const again = await app.request(
      `/api/plugin-properties/devices/${deviceId}/owner_plugin`,
      { method: "DELETE" },
    );
    expect(again.status).toBe(400);
  });

  it("round-trips keys that need URL encoding in the DELETE path", async () => {
    // Governance condition: keys are user-chosen strings, so the
    // DELETE path must survive /, Japanese text, %, and spaces
    // when the caller percent-encodes the key segment.
    for (const key of ["a/b", "所有プラグイン", "100%", "with space"]) {
      await setPluginProperty(key, "v");
      const deleted = await app.request(
        `/api/plugin-properties/devices/${deviceId}/${encodeURIComponent(key)}`,
        { method: "DELETE" },
      );
      expect(deleted.status).toBe(200);
      expect(
        (await getDevice()).pluginProperties,
      ).not.toHaveProperty(key);
    }
  });

  it("validates the dedicated endpoints", async () => {
    const badType = await put("/api/plugin-properties/widgets/1", {
      key: "k",
      value: "v",
    });
    expect(badType.status).toBe(400);
    const missing = await put("/api/plugin-properties/devices/99999", {
      key: "k",
      value: "v",
    });
    expect(missing.status).toBe(404);
    const emptyKey = await put(`/api/plugin-properties/devices/${deviceId}`, {
      key: "  ",
      value: "v",
    });
    expect(emptyKey.status).toBe(400);
    const missingDelete = await app.request(
      "/api/plugin-properties/devices/99999/k",
      { method: "DELETE" },
    );
    expect(missingDelete.status).toBe(404);
  });

  it("guards the settings save path for project plugin properties", async () => {
    const set = await put("/api/plugin-properties/projects/1", {
      key: "seed_mark",
      value: "system",
    });
    expect(set.status).toBe(200);

    const reuse = await put("/api/settings", {
      title: "タイトル",
      properties: { seed_mark: "user copy" },
    });
    expect(reuse.status).toBe(200);

    const forgedMap = await put("/api/settings", {
      title: "タイトル",
      properties: { other: "x" },
      pluginProperties: { seed_mark: "forged" },
    });
    expect(forgedMap.status).toBe(400);

    const omit = await put("/api/settings", {
      title: "タイトル",
      properties: { other: "x" },
    });
    expect(omit.status).toBe(200);
    const project = await json<PortalApiProject>(
      await app.request("/api/projects/1"),
    );
    expect(project.properties).toEqual({ other: "x" });
    expect(project.pluginProperties).toEqual({ seed_mark: "system" });

    const settings = await json<{
      pluginProperties: Record<string, string>;
    }>(await app.request("/api/settings"));
    expect(settings.pluginProperties).toEqual({ seed_mark: "system" });
  });

  it("round-trips pluginProperties through ledger YAML", async () => {
    await setPluginProperty("owner_plugin", "docker-dock");
    const exported = await app.request("/api/export?project=1");
    expect(exported.status).toBe(200);
    const doc = parseYaml(await exported.text()) as Record<string, any>;
    expect(doc.format).toBe("ouchi-ledger/21");
    const device = (doc.devices as any[]).find(
      (item) => item.id === deviceId,
    );
    expect(device.pluginProperties).toEqual({
      owner_plugin: "docker-dock",
    });
    expect(device.properties).not.toHaveProperty("owner_plugin");

    // Remove the mark, re-import, and the document restores it.
    const removed = await app.request(
      `/api/plugin-properties/devices/${deviceId}/owner_plugin`,
      { method: "DELETE" },
    );
    expect(removed.status).toBe(200);
    const imported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(doc),
    });
    expect(imported.status).toBe(200);
    const after = await getDevice();
    expect(after.pluginProperties).toEqual({
      owner_plugin: "docker-dock",
    });
    expect(after.properties).toEqual({ user_note: "hello" });
  });

  it("imports a document that puts one key in both memo maps", async () => {
    await setPluginProperty("owner_plugin", "docker-dock");
    const exported = await app.request("/api/export?project=1");
    const doc = parseYaml(await exported.text()) as Record<string, any>;
    const device = (doc.devices as any[]).find(
      (item) => item.id === deviceId,
    );
    device.properties = { owner_plugin: "user copy" };
    const imported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(doc),
    });
    expect(imported.status).toBe(200);
    const after = await getDevice();
    expect(after.properties).toEqual({ owner_plugin: "user copy" });
    expect(after.pluginProperties).toEqual({
      owner_plugin: "docker-dock",
    });
  });

  it("imports a /19 document with empty registry maps", async () => {
    const exported = await app.request("/api/export?project=1");
    const doc = parseYaml(await exported.text()) as Record<string, any>;
    doc.format = "ouchi-ledger/19";
    const imported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(doc),
    });
    expect(imported.status).toBe(200);
    const device = await getDevice();
    expect(device.pluginProperties).toEqual({});
  });

  it("writes and deletes plugin properties through the MCP tools", async () => {
    const client = new LedgerRestClient(
      "http://mcp.test",
      async (input, init) =>
        app.request(String(input).replace("http://mcp.test", ""), init),
    );
    const set = await callTool(
      "set_plugin_property",
      {
        entity_type: "devices",
        entity_id: deviceId,
        key: "owner_plugin",
        value: "docker-dock",
      },
      client,
    );
    expect(set.isError).toBeFalsy();
    expect((await getDevice()).pluginProperties).toEqual({
      owner_plugin: "docker-dock",
    });

    const deleted = await callTool(
      "delete_plugin_property",
      { entity_type: "devices", entity_id: deviceId, key: "owner_plugin" },
      client,
    );
    expect(deleted.isError).toBeFalsy();
    expect((await getDevice()).pluginProperties).toEqual({});
  });

  it("stores instruction properties through ordinary saves, apart from both other maps", async () => {
    await setPluginProperty("pochi.disabled", "true");
    const withInstructions = await put(
      `/api/devices/${deviceId}`,
      deviceBody(
        { user_note: "hello" },
        { instructionProperties: { "pochi.disabled": "false" } },
      ),
    );
    expect(withInstructions.status).toBe(200);
    let device = await getDevice();
    expect(device.instructionProperties).toEqual({
      "pochi.disabled": "false",
    });
    expect(device.pluginProperties).toEqual({ "pochi.disabled": "true" });
    expect(device.properties).toEqual({ user_note: "hello" });

    // A plugin write to the same key touches only the plugin layer.
    await setPluginProperty("pochi.disabled", "true");
    device = await getDevice();
    expect(device.instructionProperties).toEqual({
      "pochi.disabled": "false",
    });

    // Omitting the field keeps the stored instructions; sending a
    // map replaces them wholesale.
    const omitted = await put(
      `/api/devices/${deviceId}`,
      deviceBody({ user_note: "hello" }),
    );
    expect(omitted.status).toBe(200);
    expect((await getDevice()).instructionProperties).toEqual({
      "pochi.disabled": "false",
    });
    const cleared = await put(
      `/api/devices/${deviceId}`,
      deviceBody({ user_note: "hello" }, { instructionProperties: {} }),
    );
    expect(cleared.status).toBe(200);
    expect((await getDevice()).instructionProperties).toEqual({});
  });

  it("round-trips instruction properties through ledger YAML and settings", async () => {
    const saved = await put(
      `/api/devices/${deviceId}`,
      deviceBody(
        { user_note: "hello" },
        { instructionProperties: { "pochi.syslog.level": "warning" } },
      ),
    );
    expect(saved.status).toBe(200);
    const exported = await app.request("/api/export?project=1");
    const doc = parseYaml(await exported.text()) as Record<string, any>;
    expect(doc.format).toBe("ouchi-ledger/21");
    const device = (doc.devices as any[]).find(
      (item) => item.id === deviceId,
    );
    expect(device.instructionProperties).toEqual({
      "pochi.syslog.level": "warning",
    });

    const wiped = await put(
      `/api/devices/${deviceId}`,
      deviceBody({ user_note: "hello" }, { instructionProperties: {} }),
    );
    expect(wiped.status).toBe(200);
    const imported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(doc),
    });
    expect(imported.status).toBe(200);
    expect((await getDevice()).instructionProperties).toEqual({
      "pochi.syslog.level": "warning",
    });

    const settingsSaved = await put("/api/settings", {
      title: "タイトル",
      instructionProperties: { "discover.autoupdate": "0" },
    });
    expect(settingsSaved.status).toBe(200);
    const settings = await json<{
      instructionProperties: Record<string, string>;
    }>(await app.request("/api/settings"));
    expect(settings.instructionProperties).toEqual({
      "discover.autoupdate": "0",
    });
  });

  it("upgrades a ledger/20 document's infoInterface key to managementInterface", async () => {
    const ifaceResponse = await app.request("/api/interfaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId,
        name: "eth0",
        networkId: null,
      }),
    });
    expect(ifaceResponse.status).toBe(201);
    const iface = await json<{ id: number }>(ifaceResponse);
    const updated = await put(
      `/api/devices/${deviceId}`,
      deviceBody({ user_note: "hello" }, { managementInterfaceId: iface.id }),
    );
    expect(updated.status).toBe(200);
    expect((await getDevice()).managementInterfaceId).toBe(iface.id);

    const exported = await app.request("/api/export?project=1");
    const doc = parseYaml(await exported.text()) as Record<string, any>;
    expect(doc.format).toBe("ouchi-ledger/21");
    const device = (doc.devices as any[]).find(
      (item) => item.id === deviceId,
    );
    expect(device.managementInterface).toBe(iface.id);
    expect(device).not.toHaveProperty("infoInterface");

    // Rewrite the document as a /20 export and re-import: the old
    // key is renamed by the upgrade step, not dropped or rejected.
    doc.format = "ouchi-ledger/20";
    device.infoInterface = device.managementInterface;
    delete device.managementInterface;
    const imported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(doc),
    });
    expect(imported.status).toBe(200);
    expect((await getDevice()).managementInterfaceId).toBe(iface.id);

    // The same rename happens in the /19 -> /20 step itself: a /19
    // document carrying the old key imports with the management
    // interface intact (the two changes share /20).
    doc.format = "ouchi-ledger/19";
    const device19 = (doc.devices as any[]).find(
      (item) => item.id === deviceId,
    );
    // device19 still carries the old key from the /20 case above.
    expect(device19.infoInterface).toBe(iface.id);
    expect(device19).not.toHaveProperty("managementInterface");
    const imported19 = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(doc),
    });
    expect(imported19.status).toBe(200);
    expect((await getDevice()).managementInterfaceId).toBe(iface.id);
  });

  it("resets one plugin's registry keys across both layers", async () => {
    await setPluginProperty("pochi.syslog.level", "err");
    await setPluginProperty("pochi.disabled", "0");
    await setPluginProperty("discover.autoupdate", "1");
    // Instruction keys live in their own layer, written through an
    // ordinary save.
    const saved = await put(
      `/api/devices/${deviceId}`,
      deviceBody(
        { user_note: "hello" },
        {
          instructionProperties: {
            "pochi.syslog.filenames": "/var/log/messages",
            "other.note": "keep",
          },
        },
      ),
    );
    expect(saved.status).toBe(200);

    const reset = await app.request(
      `/api/plugin-properties/devices/${deviceId}/reset`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plugin: "pochi" }),
      },
    );
    expect(reset.status).toBe(200);
    expect(await json(reset)).toEqual({
      entityType: "devices",
      id: deviceId,
      plugin: "pochi",
      deleted: 3,
    });

    const device = await getDevice();
    expect(device.pluginProperties).toEqual({
      "discover.autoupdate": "1",
    });
    expect(device.instructionProperties).toEqual({ "other.note": "keep" });
    expect(device.properties).toEqual({ user_note: "hello" });

    // Idempotent: a second reset is a successful no-op.
    const again = await app.request(
      `/api/plugin-properties/devices/${deviceId}/reset`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plugin: "pochi" }),
      },
    );
    expect(again.status).toBe(200);
    expect((await json<{ deleted: number }>(again)).deleted).toBe(0);

    // An unregistered plugin name is not an error either.
    const unknown = await app.request(
      `/api/plugin-properties/devices/${deviceId}/reset`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plugin: "nope" }),
      },
    );
    expect(unknown.status).toBe(200);

    // Validation: missing plugin name is a 400, a missing entity a
    // 404, an unknown entity type a 400.
    const noName = await app.request(
      `/api/plugin-properties/devices/${deviceId}/reset`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    expect(noName.status).toBe(400);
    const noEntity = await app.request(
      `/api/plugin-properties/devices/99999/reset`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plugin: "pochi" }),
      },
    );
    expect(noEntity.status).toBe(404);
    const badType = await app.request(
      `/api/plugin-properties/widgets/${deviceId}/reset`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plugin: "pochi" }),
      },
    );
    expect(badType.status).toBe(400);
  });

  it("notifies the registered plugin about a registry reset", async () => {
    const { EventApi } = await import("../server/eventApi");
    const eventApi = new EventApi();
    const outbound: unknown[] = [];
    eventApi.onOutbound((event) => outbound.push(event));
    const localApp = createApp(database, { eventApi });
    const plugin = database.createPlugin("http://plugin.invalid");
    database.updatePluginInfo(plugin.id, { name: "pochi" });
    await setPluginProperty("pochi.disabled", "0");

    const reset = await localApp.request(
      `/api/plugin-properties/devices/${deviceId}/reset`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plugin: "pochi" }),
      },
    );
    expect(reset.status).toBe(200);
    expect(outbound).toContainEqual({
      type: "registry-reset",
      pluginId: plugin.id,
      entityType: "devices",
      entityId: deviceId,
      plugin: "pochi",
      deleted: 1,
      keys: ["pochi.disabled"],
    });
  });
});
