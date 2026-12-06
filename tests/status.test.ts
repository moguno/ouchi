// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";
import { StatusStore, worstStatusLevel } from "../server/status";

const fixtureSeedPath = fileURLToPath(
  new URL("./fixtures/home-lab-seed.sql", import.meta.url),
);

describe("StatusStore", () => {
  it("uses the startup time as lastModified and is timed out before any report", () => {
    let now = 1_000_000;
    const store = new StatusStore(() => now);
    const view = store.deviceView(1, 300_000);
    expect(view.level).toBeNull();
    expect(view.lastModified).toBe(new Date(1_000_000).toISOString());
    // Unreported is the unknown state from the very start.
    expect(view.timedOut).toBe(true);
    expect(view.effectiveLevel).toBe("err");

    now += 300_001;
    const stale = store.deviceView(1, 300_000);
    expect(stale.timedOut).toBe(true);
    expect(stale.effectiveLevel).toBe("err");
    expect(stale.level).toBeNull();
  });

  it("refreshes lastModified on every report, even an unchanged one", () => {
    let now = 5_000;
    const store = new StatusStore(() => now);
    store.reportDevice(7, {
      level: "healthy",
      description: "ok",
      properties: {},
    });
    now = 9_000;
    const view = store.reportDevice(7, {
      level: "healthy",
      description: "ok",
      properties: {},
    });
    expect(view.lastModified).toBe(new Date(9_000).toISOString());
  });

  it("keeps the reported level when timed out and clears on the next report", () => {
    let now = 0;
    const store = new StatusStore(() => now);
    store.reportService(3, {
      level: "warning",
      description: "hot",
      properties: { CPU: { type: "int", value: 92, unit: "%" } },
    });
    now = 61_000;
    const stale = store.serviceView(3, 60_000);
    expect(stale.timedOut).toBe(true);
    expect(stale.level).toBe("warning");
    expect(stale.effectiveLevel).toBe("err");
    expect(stale.properties).toEqual({
      CPU: { type: "int", value: 92, unit: "%" },
    });

    store.reportService(3, {
      level: "healthy",
      description: "ok",
      properties: {},
    });
    const fresh = store.serviceView(3, 60_000);
    expect(fresh.timedOut).toBe(false);
    expect(fresh.effectiveLevel).toBe("healthy");
  });

  it("picks the worst level for aggregation", () => {
    expect(worstStatusLevel(["healthy", "notice", null])).toBe("notice");
    expect(worstStatusLevel(["warning", "err"])).toBe("err");
    expect(worstStatusLevel([null, undefined])).toBeNull();
  });
});

describe("status API", () => {
  let directory: string;
  let database: PortalDatabase;
  let now: number;
  let store: StatusStore;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-status-test-"));
    database = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: join(directory, "ledger.sqlite"),
    });
    now = 1_700_000_000_000;
    store = new StatusStore(() => now);
    app = createApp(database, { statusStore: store });
  });

  afterEach(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  async function firstIds() {
    const portal = (await (
      await app.request("/api/portal")
    ).json()) as {
      devices: Array<{ id: number }>;
      services: Array<{ id: number }>;
    };
    return { deviceId: portal.devices[0].id, serviceId: portal.services[0].id };
  }

  it("accepts a report and reads it back aggregated", async () => {
    const { deviceId, serviceId } = await firstIds();
    const fixtureService = database.getService(serviceId)!;
    database.updateService(serviceId, {
      ...fixtureService,
      monitorEnabled: true,
    });
    const put = await app.request(`/api/services/${serviceId}/status`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        level: "warning",
        description: "CPU 92%",
        properties: { CPU: { type: "int", value: 92, unit: "%" } },
      }),
    });
    expect(put.status).toBe(200);

    const status = (await (await app.request("/api/status")).json()) as {
      timeoutSeconds: number;
      devices: Array<{
        id: number;
        aggregatedLevel: string | null;
      }>;
      services: Array<{
        id: number;
        level: string | null;
        description: string | null;
        properties: Record<string, unknown>;
        timedOut: boolean;
      }>;
    };
    expect(status.timeoutSeconds).toBe(300);
    const service = status.services.find((item) => item.id === serviceId)!;
    expect(service.level).toBe("warning");
    expect(service.description).toBe("CPU 92%");
    expect(service.properties).toEqual({
      CPU: { type: "int", value: 92, unit: "%" },
    });
    expect(service.timedOut).toBe(false);
    // The owning device never reported itself. Its own status only
    // counts once an information-retrieval interface is configured
    // (2026-12-05 separation): without one, the aggregation is just
    // the service's warning.
    const owner = status.devices.find(
      (item) => item.id === (service as { deviceId?: number }).deviceId,
    )!;
    expect(owner.aggregatedLevel).toBe("warning");
    void deviceId;
  });

  it("round-trips the bubble message and clears it when omitted", async () => {
    const { serviceId } = await firstIds();
    const put = await app.request(`/api/services/${serviceId}/status`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        level: "warning",
        description: "CPU 92%",
        message: "熱い",
      }),
    });
    expect(put.status).toBe(200);
    expect((await put.json()).message).toBe("熱い");

    const readBack = async () => {
      const status = (await (await app.request("/api/status")).json()) as {
        services: Array<{ id: number; message: string | null }>;
      };
      return status.services.find((item) => item.id === serviceId)!;
    };
    expect((await readBack()).message).toBe("熱い");

    // A report without a message clears it (full-replace semantics).
    const cleared = await app.request(`/api/services/${serviceId}/status`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ level: "healthy", description: "ok" }),
    });
    expect(cleared.status).toBe(200);
    expect((await readBack()).message).toBeNull();

    const badMessage = await app.request(`/api/services/${serviceId}/status`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        level: "warning",
        description: "x",
        message: "あ".repeat(101),
      }),
    });
    expect(badMessage.status).toBe(400);
  });

  it("excludes unmonitored services from timeout and aggregation", async () => {
    const { deviceId, serviceId } = await firstIds();
    const service = database.getService(serviceId)!;
    database.updateService(serviceId, {
      ...service,
      monitorEnabled: false,
    });
    // Unmonitor every other service in the ledger too: unreported
    // monitored services are timed out from startup and would
    // legitimately aggregate to err on their own devices.
    for (const other of database.listServices()) {
      if (other.id !== serviceId && other.monitorEnabled) {
        database.updateService(other.id, {
          ...other,
          monitorEnabled: false,
        });
      }
    }
    const report = (path: string, body: unknown) =>
      app.request(path, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    await report(`/api/services/${serviceId}/status`, {
      level: "warning",
      description: "hot",
    });
    now += 10 * 60_000;
    // The owning device reports fresh after the service went stale.
    const peek = (await (await app.request("/api/status")).json()) as {
      services: Array<{ id: number; deviceId: number | null }>;
    };
    const ownerId = peek.services.find((item) => item.id === serviceId)!
      .deviceId!;
    // The device's own status counts only when an information-
    // retrieval interface is configured (2026-12-05 separation).
    const ownerDevice = database.getDevice(ownerId)!;
    database.updateDevice(ownerId, {
      ...ownerDevice,
      infoInterfaceId: ownerDevice.interfaces[0]?.id ?? null,
    });
    await report(`/api/devices/${ownerId}/status`, {
      level: "healthy",
      description: "ok",
    });

    const status = (await (await app.request("/api/status")).json()) as {
      devices: Array<{
        id: number;
        aggregatedLevel: string | null;
        timedOut: boolean;
      }>;
      services: Array<{
        id: number;
        monitorEnabled: boolean;
        timedOut: boolean;
        effectiveLevel: string | null;
      }>;
    };
    const serviceView = status.services.find((item) => item.id === serviceId)!;
    expect(serviceView.monitorEnabled).toBe(false);
    // No timeout judgement for unmonitored services, even long after
    // their last report, and they do not feed the device aggregation.
    expect(serviceView.timedOut).toBe(false);
    expect(serviceView.effectiveLevel).toBe("warning");
    const deviceView = status.devices.find((item) => item.id === ownerId)!;
    expect(deviceView.timedOut).toBe(false);
    // The stale warning of the unmonitored service is excluded.
    expect(deviceView.aggregatedLevel).toBe("healthy");
    void deviceId;
  });

  it("rejects an unknown level, a missing description and a missing entity", async () => {
    const { deviceId } = await firstIds();
    const badLevel = await app.request(`/api/devices/${deviceId}/status`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ level: "down", description: "x" }),
    });
    expect(badLevel.status).toBe(400);

    const noDescription = await app.request(
      `/api/devices/${deviceId}/status`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ level: "err" }),
      },
    );
    expect(noDescription.status).toBe(400);

    const missing = await app.request(`/api/devices/999999/status`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ level: "err", description: "x" }),
    });
    expect(missing.status).toBe(404);
  });

  it("judges stale reports as err after the configured timeout", async () => {
    const { deviceId } = await firstIds();
    // Configure a 60 second timeout through the settings API.
    const settings = await app.request("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "テスト",
        statusTimeoutSeconds: 60,
      }),
    });
    expect(settings.status).toBe(200);
    expect(
      ((await settings.json()) as { statusTimeoutSeconds: number })
        .statusTimeoutSeconds,
    ).toBe(60);
    expect(database.getSettings().statusTimeoutSeconds).toBe(60);

    await app.request(`/api/devices/${deviceId}/status`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ level: "healthy", description: "ok" }),
    });
    now += 61_000;
    const status = (await (await app.request("/api/status")).json()) as {
      devices: Array<{
        id: number;
        level: string | null;
        effectiveLevel: string | null;
        timedOut: boolean;
      }>;
    };
    const device = status.devices.find((item) => item.id === deviceId)!;
    expect(device.timedOut).toBe(true);
    expect(device.level).toBe("healthy");
    expect(device.effectiveLevel).toBe("err");
  });

  it("accepts every structured property type and rejects mismatches", async () => {
    const { deviceId } = await firstIds();
    const put = (properties: unknown) =>
      app.request(`/api/devices/${deviceId}/status`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          level: "healthy",
          description: "ok",
          properties,
        }),
      });
    const good = await put({
      CPU: { type: "int", value: 28, unit: "%" },
      LoadAvg: { type: "double", value: 0.42 },
      MemFree: { type: "range-int", current: 10, max: 128, unit: "GB" },
      DiskUsed: { type: "range-double", current: 201.5, max: 240, unit: "GB" },
      LastBackup: { type: "timestamp", value: "2026-12-07T10:03:00Z" },
      Uptime: { type: "duration", seconds: 1_123_200 },
      OS: { type: "string", value: "Debian GNU/Linux 12" },
      Disks: {
        type: "map",
        items: {
          sda: { type: "range-int", current: 20, max: 240, unit: "GB" },
          sdb: { type: "range-int", current: 310, max: 400, unit: "GB" },
        },
      },
      Kernels: {
        type: "map",
        items: { boot: { type: "string", value: "6.1.0-26-amd64" } },
      },
      USB: {
        type: "array",
        value: [
          { type: "string", value: "USB Flash Drive" },
          { type: "string", value: "USB Flash Drive" },
        ],
      },
    });
    expect(good.status).toBe(200);
    const echoed = (await good.json()) as { properties: unknown };
    expect(echoed.properties).toMatchObject({
      MemFree: { type: "range-int", current: 10, max: 128 },
      LastBackup: { type: "timestamp", value: "2026-12-07T10:03:00Z" },
    });

    // The old free-form string format is gone (2026-12-05).
    expect((await put({ CPU: "28%" })).status).toBe(400);
    // Type and payload must agree.
    expect(
      (await put({ CPU: { type: "int", value: 1.5 } })).status,
    ).toBe(400);
    expect(
      (await put({ Mem: { type: "range-int", current: 1 } })).status,
    ).toBe(400);
    // The old epoch-seconds shape is gone (2026-12-07: instants
    // are ISO strings everywhere in the API).
    expect(
      (await put({ At: { type: "timestamp", epoch: 1_796_637_780 } })).status,
    ).toBe(400);
    expect(
      (await put({ At: { type: "timestamp", value: 1_796_637_780 } })).status,
    ).toBe(400);
    expect(
      (await put({ At: { type: "timestamp", value: "not-a-date" } })).status,
    ).toBe(400);
    expect(
      (await put({ Up: { type: "duration", seconds: -1 } })).status,
    ).toBe(400);
    expect((await put({ X: { type: "text", value: "hi" } })).status).toBe(
      400,
    );
    // Strings: the value must be a string of at most 100 characters
    // (the message cap), as with every other type's payload rules.
    expect(
      (await put({ OS: { type: "string", value: 12 } })).status,
    ).toBe(400);
    expect(
      (await put({ OS: { type: "string", value: "x".repeat(101) } }))
        .status,
    ).toBe(400);
    expect(
      (await put({ OS: { type: "string", value: "x".repeat(100) } }))
        .status,
    ).toBe(200);
    // The optional icon must be an ouchi icon identifier
    // (iconify:<prefix>:<name>); anything else is a 400.
    expect(
      (
        await put({
          OS: {
            type: "string",
            value: "Debian GNU/Linux 12",
            icon: "iconify:simple-icons:debian",
          },
        })
      ).status,
    ).toBe(200);
    for (const icon of [
      "debian",
      "url:https://example.com/os.png",
      "iconify:Debian:linux",
      "iconify:simple-icons:",
      "iconify::debian",
      42,
    ]) {
      expect(
        (await put({ OS: { type: "string", value: "x", icon } })).status,
      ).toBe(400);
    }
    // long-string follows the same value/icon rules as string.
    expect(
      (
        await put({
          "CPU model": {
            type: "long-string",
            value: "QEMU Virtual CPU version 2.5+",
          },
        })
      ).status,
    ).toBe(200);
    expect(
      (await put({ "CPU model": { type: "long-string", value: 42 } }))
        .status,
    ).toBe(400);
    expect(
      (
        await put({
          "CPU model": { type: "long-string", value: "x".repeat(101) },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await put({
          "CPU model": { type: "long-string", value: "x", icon: "cpu" },
        })
      ).status,
    ).toBe(400);
    // Maps: no nesting, no empty item maps, elements still typed,
    // and an items array is a form error.
    expect(
      (
        await put({
          Disks: {
            type: "map",
            items: { sda: { type: "map", items: {} } },
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (await put({ Disks: { type: "map", items: {} } })).status,
    ).toBe(400);
    expect(
      (
        await put({
          Disks: {
            type: "map",
            items: { sda: { type: "range-int", current: 1 } },
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (await put({ Disks: { type: "map", items: [] } })).status,
    ).toBe(400);
    // Arrays: the value must be a JSON array of scalars — the old
    // label-keyed object form is rejected, as are empty lists and
    // nested containers.
    expect(
      (
        await put({
          USB: { type: "array", items: { a: { type: "string", value: "x" } } },
        })
      ).status,
    ).toBe(400);
    expect((await put({ USB: { type: "array", value: [] } })).status).toBe(
      400,
    );
    expect(
      (
        await put({
          USB: { type: "array", value: [{ type: "array", value: [] }] },
        })
      ).status,
    ).toBe(400);
  });

  it("round-trips the status card keys setting", async () => {
    const put = await app.request("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "テスト",
        statusCardKeys: [
          { key: "CPU" },
          { key: "MemFree", label: "空きメモリ" },
        ],
      }),
    });
    expect(put.status).toBe(200);
    const settings = (await (
      await app.request("/api/portal")
    ).json()) as {
      settings: {
        statusCardKeys?: Array<{ key: string; label?: string }>;
      };
    };
    expect(settings.settings.statusCardKeys).toEqual([
      { key: "CPU" },
      { key: "MemFree", label: "空きメモリ" },
    ]);

    // Bare strings from the first version are read as key-only.
    const legacy = await app.request("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "テスト",
        statusCardKeys: ["CPU", "MemFree"],
      }),
    });
    expect(legacy.status).toBe(200);
    const legacySettings = (await (
      await app.request("/api/portal")
    ).json()) as {
      settings: {
        statusCardKeys?: Array<{ key: string; label?: string }>;
      };
    };
    expect(legacySettings.settings.statusCardKeys).toEqual([
      { key: "CPU" },
      { key: "MemFree" },
    ]);

    const bad = await app.request("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "テスト",
        statusCardKeys: [{ key: "CPU" }, { key: "CPU" }],
      }),
    });
    expect(bad.status).toBe(400);
  });

  it("serves monitoring targets with the info IP only", async () => {
    const portal = (await (await app.request("/api/portal")).json()) as {
      devices: Array<Record<string, unknown> & {
        interfaces: Array<Record<string, unknown>>;
      }>;
      services: Array<Record<string, unknown>>;
    };
    const device = portal.devices[0];
    const iface = (device.interfaces as Array<Record<string, unknown>>)[0];
    expect(iface.ip).toBeTruthy();

    const putJson = async (url: string, body: unknown) => {
      const res = await app.request(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(200);
      return res.json();
    };

    // Enable reachability monitoring on the interface, monitoring
    // on the first service, and point the device's information-
    // retrieval interface at the interface.
    await putJson(`/api/interfaces/${iface.id}`, {
      ...iface,
      monitorEnabled: true,
    });
    const service = portal.services[0];
    await putJson(`/api/services/${service.id}`, {
      ...service,
      monitorEnabled: true,
    });
    await putJson(`/api/devices/${device.id}`, {
      ...device,
      infoInterfaceId: iface.id,
    });

    const targets = (await (
      await app.request("/api/monitoring/targets")
    ).json()) as {
      version: number;
      timeoutSeconds: number;
      report: Record<string, string>;
      reachability: Array<{ deviceId: number; ip: string }>;
      services: Array<{ id: number; url: string }>;
      info: Array<{ deviceId: number; ip: string }>;
    };
    expect(targets.version).toBe(1);
    expect(targets.timeoutSeconds).toBe(300);
    expect(targets.report.interfaceMonitoring).toBe(
      "PUT /api/interfaces/{id}/monitoring",
    );
    expect(targets.reachability).toEqual([
      expect.objectContaining({ deviceId: device.id, ip: iface.ip }),
    ]);
    expect(targets.services).toHaveLength(1);
    expect(targets.services[0].id).toBe(service.id);
    expect(targets.services[0].url).toContain(String(iface.ip));
    // ouchi hands over only the IP address: no URL, no port, no
    // path — fetching is the checker's business.
    expect(targets.info).toEqual([
      {
        deviceId: device.id,
        deviceName: expect.any(String),
        interfaceId: iface.id,
        interfaceName: expect.any(String),
        ip: iface.ip,
      },
    ]);

    // The info reference survives a YAML export/import round trip
    // (interface ids are remapped, the IP follows).
    const yaml = await (await app.request("/api/export")).text();
    expect(yaml).toContain("infoInterface:");
    const imported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "text/yaml" },
      body: yaml,
    });
    expect(imported.status).toBe(200);
    const after = (await (
      await app.request("/api/monitoring/targets")
    ).json()) as typeof targets;
    expect(after.info).toHaveLength(1);
    expect(after.info[0].ip).toBe(iface.ip);
  });

  it("keeps interface monitoring separate from device status", async () => {
    const portal = (await (await app.request("/api/portal")).json()) as {
      devices: Array<Record<string, unknown> & {
        interfaces: Array<Record<string, unknown>>;
      }>;
    };
    const device = portal.devices[0];
    const iface = (device.interfaces as Array<Record<string, unknown>>)[0];
    const putJson = async (
      url: string,
      body: unknown,
      expected = 200,
    ) => {
      const res = await app.request(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(expected);
      return res.json();
    };

    await putJson(`/api/interfaces/${iface.id}`, {
      ...iface,
      monitorEnabled: true,
    });

    // A monitoring report carrying properties is rejected: the two
    // payloads never mix.
    await putJson(
      `/api/interfaces/${iface.id}/monitoring`,
      {
        level: "healthy",
        description: "ping ok",
        properties: { CPU: { type: "double", value: 1 } },
      },
      400,
    );
    // Unknown interface 404s.
    await putJson(
      "/api/interfaces/999999/monitoring",
      { level: "healthy", description: "ping ok" },
      404,
    );

    const reported = (await putJson(
      `/api/interfaces/${iface.id}/monitoring`,
      { level: "err", description: "ping timeout", message: "到達不可" },
    )) as { level: string; properties: Record<string, unknown> };
    expect(reported.level).toBe("err");
    expect(reported.properties).toEqual({});

    const status = (await (
      await app.request("/api/status")
    ).json()) as {
      devices: Array<{
        id: number;
        statusExpected: boolean;
        aggregatedLevel: string | null;
      }>;
      interfaces: Array<{
        id: number;
        deviceId: number;
        monitorEnabled: boolean;
        level: string | null;
        effectiveLevel: string | null;
      }>;
    };
    const ifaceView = status.interfaces.find(
      (entry) => entry.id === iface.id,
    );
    expect(ifaceView).toMatchObject({
      deviceId: device.id,
      monitorEnabled: true,
      level: "err",
      effectiveLevel: "err",
    });
    // The reachability failure aggregates onto the device even
    // though no device status is expected for it.
    const deviceView = status.devices.find(
      (entry) => entry.id === device.id,
    );
    expect(deviceView?.statusExpected).toBe(false);
    expect(deviceView?.aggregatedLevel).toBe("err");
  });

  it("does not leak status into the ledger export", async () => {
    const { deviceId } = await firstIds();
    await app.request(`/api/devices/${deviceId}/status`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        level: "emerg",
        description: "should stay runtime-only",
      }),
    });
    const exported = await (await app.request("/api/export")).text();
    expect(exported).not.toContain("should stay runtime-only");
  });

  it("accepts a device spec and reads it back without touching the status judgement", async () => {
    const { deviceId } = await firstIds();
    const putSpec = (body: unknown) =>
      app.request(`/api/devices/${deviceId}/spec`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

    const put = await putSpec({
      properties: {
        OS: { type: "long-string", value: "Debian 13" },
        Cores: { type: "int", value: 4 },
      },
    });
    expect(put.status).toBe(200);
    const view = (await put.json()) as {
      id: number;
      properties: Record<string, unknown>;
      lastModified: string;
    };
    expect(view.id).toBe(deviceId);
    expect(view.properties).toEqual({
      OS: { type: "long-string", value: "Debian 13" },
      Cores: { type: "int", value: 4 },
    });
    expect(view.lastModified).toBe(new Date(now).toISOString());

    // A later report replaces the properties wholesale and
    // refreshes the received time.
    now += 60_000;
    const replaced = await putSpec({
      properties: { OS: { type: "long-string", value: "Debian 14" } },
    });
    expect(replaced.status).toBe(200);

    const status = (await (await app.request("/api/status")).json()) as {
      devices: Array<{
        id: number;
        level: string | null;
        properties: Record<string, unknown>;
        spec: {
          properties: Record<string, unknown>;
          lastModified: string;
        } | null;
      }>;
    };
    const device = status.devices.find((item) => item.id === deviceId)!;
    // The spec rides along on the device entry, but the status
    // side is untouched: no level, no properties, no judgement.
    expect(device.spec).toEqual({
      properties: { OS: { type: "long-string", value: "Debian 14" } },
      lastModified: new Date(now).toISOString(),
    });
    expect(device.level).toBeNull();
    expect(device.properties).toEqual({});

    // Devices that never reported a spec read back null.
    const other = status.devices.find((item) => item.id !== deviceId)!;
    expect(other.spec).toBeNull();

    // The spec is runtime-only state: it never reaches the ledger.
    const exported = await (await app.request("/api/export")).text();
    expect(exported).not.toContain("Debian 14");
  });

  it("rejects status fields and invalid properties in a spec", async () => {
    const { deviceId } = await firstIds();
    const putSpec = (url: string, body: unknown) =>
      app.request(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

    // level / description belong to the status report, not the spec.
    expect(
      (
        await putSpec(`/api/devices/${deviceId}/spec`, {
          level: "healthy",
          description: "mixed payload",
          properties: {},
        })
      ).status,
    ).toBe(400);
    // Properties follow the same type rules as the status payload.
    expect(
      (
        await putSpec(`/api/devices/${deviceId}/spec`, {
          properties: { Cores: { type: "int", value: 1.5 } },
        })
      ).status,
    ).toBe(400);
    // Properties are required.
    expect(
      (await putSpec(`/api/devices/${deviceId}/spec`, {})).status,
    ).toBe(400);
    // Unknown devices are a 404, like the status routes.
    expect(
      (
        await putSpec("/api/devices/999999/spec", { properties: {} })
      ).status,
    ).toBe(404);
  });

  it("advertises the spec endpoint in the monitoring targets", async () => {
    const targets = (await (
      await app.request("/api/monitoring/targets")
    ).json()) as { report: Record<string, string> };
    expect(targets.report.deviceSpec).toBe("PUT /api/devices/{id}/spec");
  });
});
