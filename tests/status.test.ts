// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";
import { StatusStore, worstStatusLevel } from "../server/status";
import { parse as parseYaml } from "yaml";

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

  it("resolves the reporting plugin for file callbacks", () => {
    const store = new StatusStore(
      () => 1_000,
      (pluginId) => (pluginId === 5 ? 8091 : null),
    );
    const named = store.reportDevice(7, {
      description: "ok",
      properties: {},
      pluginId: 5,
    });
    expect(named.reporter).toEqual({ pluginId: 5, port: 8091 });
    // A later report that names no plugin clears the reporter.
    const cleared = store.reportDevice(7, {
      description: "ok",
      properties: {},
    });
    expect(cleared.reporter).toBeNull();
    // Unreported entries have no reporter.
    expect(store.deviceView(8, 0).reporter).toBeNull();
  });

  it("refreshes lastModified on every report, even an unchanged one", () => {
    let now = 5_000;
    const store = new StatusStore(() => now);
    store.reportDevice(7, {
      description: "ok",
      properties: {},
    });
    now = 9_000;
    const view = store.reportDevice(7, {
      description: "ok",
      properties: {},
    });
    expect(view.lastModified).toBe(new Date(9_000).toISOString());
  });

  it("derives the level from the properties' alarms and keeps it when timed out", () => {
    let now = 0;
    const store = new StatusStore(() => now);
    store.reportService(3, {
      description: "hot",
      properties: {
        CPU: {
          type: "int",
          value: 92,
          unit: "%",
          alarm: { level: "warning", message: "熱い" },
        },
      },
    });
    now = 61_000;
    const stale = store.serviceView(3, 60_000);
    expect(stale.timedOut).toBe(true);
    // The derived level survives the timeout as a fact; the
    // effective level carries the judgement.
    expect(stale.level).toBe("warning");
    expect(stale.effectiveLevel).toBe("err");
    expect(stale.properties).toEqual({
      CPU: {
        type: "int",
        value: 92,
        unit: "%",
        alarm: { level: "warning", message: "熱い" },
      },
    });

    store.reportService(3, {
      description: "ok",
      properties: {},
    });
    const fresh = store.serviceView(3, 60_000);
    expect(fresh.timedOut).toBe(false);
    // No alarms: a plain report derives healthy.
    expect(fresh.level).toBe("healthy");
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
        description: "CPU 92%",
        properties: {
          CPU: {
            type: "int",
            value: 92,
            unit: "%",
            alarm: { level: "warning", message: "熱い" },
          },
        },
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
    // The read level is derived from the property's alarm.
    expect(service.level).toBe("warning");
    expect(service.description).toBe("CPU 92%");
    expect(service.properties).toEqual({
      CPU: {
        type: "int",
        value: 92,
        unit: "%",
        alarm: { level: "warning", message: "熱い" },
      },
    });
    expect(service.timedOut).toBe(false);
    // The owning device never reported itself, and services never
    // aggregate into their device (2026-12-08): the service keeps
    // its own warning above. The owner's summary is driven by its
    // own channels only — its reachability (active) is expected
    // (monitored, addressed interface) and silent since startup,
    // so the timeout judgement makes the summary err.
    const owner = status.devices.find(
      (item) => item.id === (service as { deviceId?: number }).deviceId,
    )!;
    expect(owner.aggregatedLevel).toBe("err");
    // Once reachability reports reachable, the summary follows
    // it; the service's warning still does not leak in.
    const activePut = await app.request(
      `/api/devices/${owner.id}/active`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: true }),
      },
    );
    expect(activePut.status).toBe(200);
    const after = (await (await app.request("/api/status")).json()) as {
      devices: Array<{ id: number; aggregatedLevel: string | null }>;
    };
    expect(
      after.devices.find((item) => item.id === owner.id)!.aggregatedLevel,
    ).toBe("healthy");
    void deviceId;
  });

  it("round-trips a property alarm and validates its shape", async () => {
    const { serviceId } = await firstIds();
    const report = (properties: unknown) =>
      app.request(`/api/services/${serviceId}/status`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description: "CPU 92%", properties }),
      });
    const put = await report({
      CPU: {
        type: "int",
        value: 92,
        unit: "%",
        alarm: { level: "warning", message: "熱い" },
      },
    });
    expect(put.status).toBe(200);

    const readBack = async () => {
      const status = (await (await app.request("/api/status")).json()) as {
        services: Array<{
          id: number;
          level: string | null;
          properties: Record<string, { alarm?: unknown }>;
        }>;
      };
      return status.services.find((item) => item.id === serviceId)!;
    };
    expect((await readBack()).properties.CPU.alarm).toEqual({
      level: "warning",
      message: "熱い",
    });
    expect((await readBack()).level).toBe("warning");

    // A report without the alarm clears it (full-replace
    // semantics) and the derived level falls back to healthy.
    const cleared = await report({
      CPU: { type: "int", value: 40, unit: "%" },
    });
    expect(cleared.status).toBe(200);
    expect((await readBack()).properties.CPU.alarm).toBeUndefined();
    expect((await readBack()).level).toBe("healthy");

    // Alarm levels start at warning: notice and below are not
    // alarms, and the message obeys the 100-character cap.
    expect(
      (
        await report({
          CPU: {
            type: "int",
            value: 1,
            alarm: { level: "notice", message: "x" },
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await report({
          CPU: {
            type: "int",
            value: 1,
            alarm: { level: "warning", message: "あ".repeat(101) },
          },
        })
      ).status,
    ).toBe(400);
    // Array elements may carry their own alarm (2026-12-14,
    // the range-map rule spread): the worst element alarm
    // derives the level, and the shape rules still apply.
    expect(
      (
        await report({
          Fans: {
            type: "array",
            value: [
              { type: "int", value: 1200, unit: "rpm" },
              {
                type: "int",
                value: 0,
                unit: "rpm",
                alarm: { level: "err", message: "fan2 停止" },
              },
            ],
          },
        })
      ).status,
    ).toBe(200);
    expect((await readBack()).level).toBe("err");
    expect(
      (
        await report({
          Fans: {
            type: "array",
            value: [
              {
                type: "int",
                value: 0,
                alarm: { level: "notice", message: "x" },
              },
            ],
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await report({
          Fans: {
            type: "array",
            value: [
              {
                type: "int",
                value: 0,
                alarm: { level: "warning", message: "あ".repeat(101) },
              },
            ],
          },
        })
      ).status,
    ).toBe(400);
    // Map items may carry their own alarm too (2026-12-14,
    // the array rule spread): the worst item alarm derives
    // the level, and the shape rules still apply.
    expect(
      (
        await report({
          Temp: {
            type: "map",
            items: {
              cpu: { type: "double", value: 55, unit: "°C" },
              nvme: {
                type: "double",
                value: 82,
                unit: "°C",
                alarm: { level: "err", message: "nvme 82°C" },
              },
            },
          },
        })
      ).status,
    ).toBe(200);
    expect((await readBack()).level).toBe("err");
    expect(
      (
        await report({
          Temp: {
            type: "map",
            items: {
              cpu: {
                type: "double",
                value: 55,
                alarm: { level: "notice", message: "x" },
              },
            },
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await report({
          Temp: {
            type: "map",
            items: {
              cpu: {
                type: "double",
                value: 55,
                alarm: { level: "warning", message: "あ".repeat(101) },
              },
            },
          },
        })
      ).status,
    ).toBe(400);
    // short-array elements still may not carry one.
    expect(
      (
        await report({
          Ports: {
            type: "short-array",
            value: [
              {
                type: "short-string",
                value: "22/tcp",
                alarm: { level: "err", message: "x" },
              },
            ],
          },
        })
      ).status,
    ).toBe(400);
    // The body's own level / message fields were abolished with
    // the alarm redesign: they are unknown fields now.
    const withLevel = await app.request(
      `/api/services/${serviceId}/status`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          level: "warning",
          description: "x",
          message: "熱い",
        }),
      },
    );
    expect(withLevel.status).toBe(400);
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
      description: "hot",
      properties: {
        CPU: {
          type: "int",
          value: 92,
          alarm: { level: "warning", message: "熱い" },
        },
      },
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
      managementInterfaceId: ownerDevice.interfaces[0]?.id ?? null,
    });
    await report(`/api/devices/${ownerId}/status`, {
      description: "ok",
    });
    // Reachability too: a silent active would win the aggregation
    // with its timeout, masking the fresh status (2026-12-10).
    await report(`/api/devices/${ownerId}/active`, { active: true });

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

  it("rejects a body level, a missing description and a missing entity", async () => {
    const { deviceId } = await firstIds();
    // The body carries no level since the alarm redesign: the
    // field is unknown and rejected like any other.
    const withLevel = await app.request(`/api/devices/${deviceId}/status`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ level: "err", description: "x" }),
    });
    expect(withLevel.status).toBe(400);

    const noDescription = await app.request(
      `/api/devices/${deviceId}/status`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ properties: {} }),
      },
    );
    expect(noDescription.status).toBe(400);

    const missing = await app.request(`/api/devices/999999/status`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ description: "x" }),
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
      body: JSON.stringify({ description: "ok" }),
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
      OS: { type: "short-string", value: "Debian GNU/Linux 12" },
      Disks: {
        type: "map",
        items: {
          sda: { type: "range-int", current: 20, max: 240, unit: "GB" },
          sdb: { type: "range-int", current: 310, max: 400, unit: "GB" },
        },
      },
      Kernels: {
        type: "map",
        items: { boot: { type: "short-string", value: "6.1.0-26-amd64" } },
      },
      USB: {
        type: "array",
        value: [
          { type: "short-string", value: "USB Flash Drive" },
          { type: "short-string", value: "USB Flash Drive" },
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
    // The string type was renamed short-string (2026-12-13,
    // breaking, no compatibility period): the old name is a 400.
    expect(
      (await put({ OS: { type: "string", value: "Debian" } })).status,
    ).toBe(400);
    // short-array: typed short-string tokens, 1-16 of at most 32
    // characters, no icons; a collection, so it never nests.
    const ports = {
      type: "short-array",
      value: [
        { type: "short-string", value: "22" },
        { type: "short-string", value: "80" },
      ],
    };
    expect((await put({ Ports: ports })).status).toBe(200);
    expect(
      (await put({ Ports: { type: "short-array", value: [] } })).status,
    ).toBe(400);
    expect(
      (
        await put({
          Ports: {
            type: "short-array",
            value: Array.from({ length: 17 }, () => ({
              type: "short-string",
              value: "22",
            })),
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await put({
          Ports: {
            type: "short-array",
            value: [{ type: "short-string", value: "x".repeat(33) }],
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (await put({ Ports: { type: "short-array", value: ["22"] } })).status,
    ).toBe(400);
    expect(
      (
        await put({
          Ports: {
            type: "short-array",
            value: [
              {
                type: "short-string",
                value: "22",
                icon: "iconify:simple-icons:debian",
              },
            ],
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (await put({ Ports: { type: "array", value: [ports] } })).status,
    ).toBe(400);
    expect(
      (
        await put({
          Ports: { type: "map", items: { tcp: ports } },
        })
      ).status,
    ).toBe(400);
    // range-map-int / -double (2026-12-13): labelled ranges,
    // 1-16 elements, element alarms allowed (the one nested
    // exception); a collection, so it never nests.
    const disks = {
      type: "range-map-int",
      value: [
        { label: "/", current: 49, max: 94, unit: "GB" },
        {
          label: "/data",
          current: 182,
          max: 200,
          unit: "GB",
          alarm: { level: "warning", message: "/data 91%" },
        },
      ],
    };
    expect((await put({ Disks: disks })).status).toBe(200);
    // The old range-array names are not accepted (renamed
    // 2026-12-14, no compatibility period).
    expect(
      (
        await put({
          Disks: { ...disks, type: "range-array-int" },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await put({
          Cores: {
            type: "range-array-double",
            value: [{ label: "cpu0", current: 87.1, max: 100, unit: "%" }],
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await put({
          Cores: {
            type: "range-map-double",
            value: [{ label: "cpu0", current: 87.1, max: 100, unit: "%" }],
          },
        })
      ).status,
    ).toBe(200);
    expect(
      (await put({ Disks: { type: "range-map-int", value: [] } })).status,
    ).toBe(400);
    expect(
      (
        await put({
          Disks: {
            type: "range-map-int",
            value: Array.from({ length: 17 }, (_, i) => ({
              label: `d${i}`,
              current: 1,
              max: 2,
            })),
          },
        })
      ).status,
    ).toBe(400);
    // int elements reject fractional numbers; double accepts them.
    expect(
      (
        await put({
          Disks: {
            type: "range-map-int",
            value: [{ label: "/", current: 1.5, max: 94 }],
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await put({
          Disks: {
            type: "range-map-int",
            value: [{ label: "/", current: 49, max: 0 }],
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await put({
          Disks: {
            type: "range-map-int",
            value: [{ current: 49, max: 94 }],
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await put({
          Disks: {
            type: "range-map-int",
            value: [
              {
                label: "/",
                current: 49,
                max: 94,
                alarm: { level: "notice" },
              },
            ],
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (await put({ Disks: { type: "array", value: [disks] } })).status,
    ).toBe(400);
    expect(
      (await put({ Disks: { type: "map", items: { d: disks } } })).status,
    ).toBe(400);
    // Strings: the value must be a string of at most 100 characters
    // (the message cap), as with every other type's payload rules.
    expect(
      (await put({ OS: { type: "short-string", value: 12 } })).status,
    ).toBe(400);
    expect(
      (await put({ OS: { type: "short-string", value: "x".repeat(101) } }))
        .status,
    ).toBe(400);
    expect(
      (await put({ OS: { type: "short-string", value: "x".repeat(100) } }))
        .status,
    ).toBe(200);
    // The optional icon must be an ouchi icon identifier
    // (iconify:<prefix>:<name>); anything else is a 400.
    expect(
      (
        await put({
          OS: {
            type: "short-string",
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
        (await put({ OS: { type: "short-string", value: "x", icon } })).status,
      ).toBe(400);
    }
    // long-string follows the same value/icon rules as short-string.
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
    // Files are callback references (2026-12-10): a name and a
    // callback path — never the content. A plain file is
    // type "file" with a /file/<deviceId>/<real path>; a log is
    // its own type "logfile" with a /log/<deviceId>/<real path>,
    // and the type and the prefix must agree. The path's device
    // segment must name the reported device, and dot segments
    // are not paths. The shape is the same standalone and as an
    // array element.
    const file = {
      type: "logfile",
      name: "messages",
      path: `/log/${deviceId}/var/log/messages`,
    };
    expect((await put({ messages: file })).status).toBe(200);
    expect(
      (await put({ ログ: { type: "array", value: [file, file] } }))
        .status,
    ).toBe(200);
    expect(
      (
        await put({
          hosts: {
            type: "file",
            name: "hosts",
            path: `/file/${deviceId}/etc/hosts`,
          },
        })
      ).status,
    ).toBe(200);
    for (const bad of [
      { ...file, name: "" },
      { ...file, name: "x".repeat(101) },
      { ...file, path: "" },
      { ...file, path: 42 },
      { ...file, path: "/var/log/messages" },
      { ...file, path: `/log/${deviceId + 999}/var/log/messages` },
      { ...file, path: `/log/${deviceId}/../etc/passwd` },
      { ...file, content: "line one\n" },
      // The type and the callback prefix must agree.
      {
        type: "file",
        name: "messages",
        path: `/log/${deviceId}/var/log/messages`,
      },
      {
        type: "logfile",
        name: "hosts",
        path: `/file/${deviceId}/etc/hosts`,
      },
    ]) {
      expect((await put({ messages: bad })).status).toBe(400);
    }
    // A file never sits in a map (keys there label measurements).
    expect(
      (await put({ ログ: { type: "map", items: { messages: file } } }))
        .status,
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
          USB: { type: "array", items: { a: { type: "short-string", value: "x" } } },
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

  it("no longer carries the retired status card keys setting", async () => {
    // The display profile was abolished (2026-12-10): card keys
    // are declared by the reporter through the `important` flag.
    // The setting is ignored on write and absent on read.
    const put = await app.request("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "テスト",
        statusCardKeys: [{ key: "CPU" }],
      }),
    });
    expect(put.status).toBe(200);
    const settings = (await (
      await app.request("/api/portal")
    ).json()) as { settings: Record<string, unknown> };
    expect(settings.settings).not.toHaveProperty("statusCardKeys");
  });

  it("accepts the important flag on properties and rejects non-boolean values", async () => {
    const { deviceId } = await firstIds();
    const put = (properties: unknown) =>
      app.request(`/api/devices/${deviceId}/status`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          description: "ok",
          properties,
        }),
      });
    const ok = await put({
      CPU: { type: "double", value: 12.5, important: true },
      Disks: {
        type: "map",
        important: true,
        items: { "/": { type: "range-double", current: 40, max: 100 } },
      },
    });
    expect(ok.status).toBe(200);
    const status = (await (await app.request("/api/status")).json()) as {
      devices: Array<{
        id: number;
        properties: Record<string, { important?: boolean }>;
      }>;
    };
    const device = status.devices.find((item) => item.id === deviceId)!;
    expect(device.properties.CPU.important).toBe(true);
    expect(device.properties.Disks.important).toBe(true);
    const bad = await put({
      CPU: { type: "double", value: 12.5, important: "yes" },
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

    // Enable monitoring on the first service, and point the
    // device's information-retrieval interface at the interface.
    // (Reachability needs no per-interface setup since 2026-12-10:
    // it is device-level — a monitored device with an addressed
    // interface is a target.)
    const service = portal.services[0];
    await putJson(`/api/services/${service.id}`, {
      ...service,
      monitorEnabled: true,
    });
    await putJson(`/api/devices/${device.id}`, {
      ...device,
      sshUser: "pi",
      managementInterfaceId: iface.id,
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
    expect(targets.version).toBe(4);
    expect(targets.timeoutSeconds).toBe(300);
    expect(targets.report.deviceActive).toBe(
      "PUT /api/devices/{id}/active",
    );
    // One reachability entry per device, addressed at the
    // management interface's IP when one is designated.
    const ownReach = targets.reachability.filter(
      (item) => item.deviceId === device.id,
    );
    expect(ownReach).toEqual([
      expect.objectContaining({ deviceId: device.id, ip: iface.ip }),
    ]);
    expect(
      new Set(targets.reachability.map((item) => item.deviceId)).size,
    ).toBe(targets.reachability.length);
    expect(targets.services).toHaveLength(1);
    expect(targets.services[0].id).toBe(service.id);
    expect(targets.services[0].url).toContain(String(iface.ip));
    // ouchi hands over the IP address (no URL, no path —
    // fetching is the checker's business). This device has no
    // designated SSH port, so none rides along either.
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
    const yaml = await (await app.request("/api/export?project=1")).text();
    expect(yaml).toContain("managementInterface:");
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

    // A designated SSH port rides along in info (2026-12-09);
    // the login user does not — checkers connect with their own
    // monitoring account. (The import above remapped the ids, so
    // re-read the current device first.)
    const current = (await (
      await app.request(`/api/devices/${after.info[0].deviceId}`)
    ).json()) as Record<string, unknown>;
    await putJson(`/api/devices/${after.info[0].deviceId}`, {
      ...current,
      sshUser: "someone",
      sshPort: 2222,
    });
    const withPort = (await (
      await app.request("/api/monitoring/targets")
    ).json()) as typeof targets;
    expect(withPort.info).toHaveLength(1);
    expect(
      (withPort.info[0] as Record<string, unknown>).sshPort,
    ).toBe(2222);
    expect(withPort.info[0]).not.toHaveProperty("sshUser");
  });

  it("stores the connect-menu switches and round-trips them through YAML", async () => {
    const portal = (await (await app.request("/api/portal")).json()) as {
      devices: Array<Record<string, unknown>>;
    };
    const device = portal.devices[0];
    // Defaults: SSH offered, no admin web UI.
    expect(device.sshEnabled).toBe(true);
    expect(device).not.toHaveProperty("sftpEnabled");
    expect(device.monitorEnabled).toBe(true);
    expect(device.adminWebEnabled).toBe(false);
    expect(device.adminWebScheme).toBeNull();
    expect(device.adminWebPort).toBeNull();

    const putJson = async (url: string, body: unknown) => {
      const res = await app.request(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(200);
      return res.json() as Promise<Record<string, unknown>>;
    };
    const updated = await putJson(`/api/devices/${device.id}`, {
      ...device,
      sshEnabled: false,
      sftpEnabled: false,
      monitorEnabled: false,
      adminWebEnabled: true,
      adminWebScheme: "https",
      adminWebPort: 8443,
    });
    expect(updated.sshEnabled).toBe(false);
    expect(updated).not.toHaveProperty("sftpEnabled");
    expect(updated.monitorEnabled).toBe(false);
    expect(updated.adminWebEnabled).toBe(true);
    expect(updated.adminWebScheme).toBe("https");
    expect(updated.adminWebPort).toBe(8443);

    // An invalid admin web scheme is rejected.
    const rejected = await app.request(`/api/devices/${device.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...device, adminWebScheme: "ftp" }),
    });
    expect(rejected.status).toBe(400);

    // The switches ride the ledger (emitted only when they
    // differ from the defaults) and survive the round trip.
    const yaml = await (await app.request("/api/export?project=1")).text();
    expect(yaml).toContain("sshEnabled: false");
    expect(yaml).not.toContain("sftpEnabled");
    // Ledger/28 emits the split switches (false only), never
    // the legacy combined key.
    expect(yaml).toContain("activeEnabled: false");
    expect(yaml).toContain("statusEnabled: false");
    // (Services/interfaces still carry their own
    // monitorEnabled; the device key is gone.)
    const exportedDevice = (
      parseYaml(yaml) as { devices: Array<Record<string, unknown>> }
    ).devices.find((item) => item.hostname === device.hostname)!;
    expect(exportedDevice).not.toHaveProperty("monitorEnabled");
    expect(exportedDevice.activeEnabled).toBe(false);
    expect(exportedDevice.statusEnabled).toBe(false);
    expect(yaml).toContain("adminWebEnabled: true");
    expect(yaml).toContain('adminWebScheme: "https"');
    expect(yaml).toContain("adminWebPort: 8443");
    // Legacy ledger sftpEnabled is accepted and ignored.
    const imported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "text/yaml" },
      body: yaml.replace(
        "sshEnabled: false",
        "sshEnabled: false\n    sftpEnabled: false",
      ),
    });
    expect(imported.status).toBe(200);
    const after = (await (await app.request("/api/portal")).json()) as {
      devices: Array<Record<string, unknown>>;
    };
    const roundTripped = after.devices.find(
      (item) => item.hostname === device.hostname,
    )!;
    expect(roundTripped.sshEnabled).toBe(false);
    expect(roundTripped).not.toHaveProperty("sftpEnabled");
    expect(roundTripped.monitorEnabled).toBe(false);
    expect(roundTripped.adminWebEnabled).toBe(true);
    expect(roundTripped.adminWebScheme).toBe("https");
    expect(roundTripped.adminWebPort).toBe(8443);

    // A /18 document (no switch keys at all) still imports,
    // with the devices sitting at the defaults.
    const legacyYaml = yaml
      .replace("ouchi-ledger/28", "ouchi-ledger/18")
      .replace(/^.*(sshEnabled|sftpEnabled|monitorEnabled|activeEnabled|statusEnabled|adminWeb).*$/gm, "");
    const legacyImported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "text/yaml" },
      body: legacyYaml,
    });
    expect(legacyImported.status).toBe(200);
    const legacyAfter = (await (
      await app.request("/api/portal")
    ).json()) as { devices: Array<Record<string, unknown>> };
    const legacyDevice = legacyAfter.devices.find(
      (item) => item.hostname === device.hostname,
    )!;
    expect(legacyDevice.sshEnabled).toBe(true);
    expect(legacyDevice).not.toHaveProperty("sftpEnabled");
    expect(legacyDevice.monitorEnabled).toBe(true);
    expect(legacyDevice.adminWebEnabled).toBe(false);
  });

  it("excludes a monitoring-off device from targets and status judgement", async () => {
    const portal = (await (await app.request("/api/portal")).json()) as {
      devices: Array<Record<string, unknown> & {
        interfaces: Array<Record<string, unknown>>;
      }>;
    };
    const device = portal.devices[0];
    // Give the device a management interface so it would normally
    // appear in every target list, then switch its monitoring off.
    const iface = device.interfaces[0];
    await app.request(`/api/devices/${device.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...device,
        sshUser: "pi",
        managementInterfaceId: iface.id,
        monitorEnabled: false,
      }),
    });
    const targets = (await (
      await app.request("/api/monitoring/targets")
    ).json()) as {
      reachability: Array<{ deviceId: number }>;
      info: Array<{ deviceId: number }>;
      services: Array<{ deviceId: number | null }>;
    };
    expect(
      targets.reachability.some((item) => item.deviceId === device.id),
    ).toBe(false);
    expect(targets.info.some((item) => item.deviceId === device.id)).toBe(
      false,
    );
    const status = (await (await app.request("/api/status")).json()) as {
      devices: Array<Record<string, unknown>>;
    };
    const deviceView = status.devices.find((item) => item.id === device.id)!;
    expect(deviceView.monitorEnabled).toBe(false);
    expect(deviceView.statusExpected).toBe(false);
    expect(deviceView.timedOut).toBe(false);
    // Reachability is out of the judgement too: not expected, no
    // timeout, and no aggregation.
    expect(deviceView.activeExpected).toBe(false);
    const active = deviceView.active as { timedOut: boolean };
    expect(active.timedOut).toBe(false);
    expect(deviceView.aggregatedLevel).toBeNull();
  });

  it("keeps device active separate from device status", async () => {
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

    // Designate the management interface so a device status is
    // expected as well — both channels then take part.
    await putJson(`/api/devices/${device.id}`, {
      ...device,
      sshUser: "pi",
      managementInterfaceId: iface.id,
    });

    // An active report carrying properties is rejected: the two
    // payloads never mix. The pre-simplification level /
    // description shape is rejected too — the payload is the
    // boolean and the optional message only (2026-12-10).
    await putJson(
      `/api/devices/${device.id}/active`,
      {
        active: true,
        properties: { CPU: { type: "double", value: 1 } },
      },
      400,
    );
    await putJson(
      `/api/devices/${device.id}/active`,
      { level: "healthy", description: "ping ok" },
      400,
    );
    // A non-boolean active is rejected.
    await putJson(
      `/api/devices/${device.id}/active`,
      { active: "yes" },
      400,
    );
    // Unknown device 404s.
    await putJson(
      "/api/devices/999999/active",
      { active: true },
      404,
    );
    // The retired per-interface monitoring endpoint is gone.
    await putJson(
      `/api/interfaces/${iface.id}/monitoring`,
      { level: "healthy", description: "ping ok" },
      404,
    );

    const reported = (await putJson(`/api/devices/${device.id}/active`, {
      active: false,
      message: "ping 応答なし",
    })) as { active: boolean; message: string | null };
    expect(reported.active).toBe(false);
    expect(reported.message).toBe("ping 応答なし");

    const status = (await (
      await app.request("/api/status")
    ).json()) as {
      devices: Array<{
        id: number;
        statusExpected: boolean;
        activeExpected: boolean;
        aggregatedLevel: string | null;
        active: {
          active: boolean | null;
          effectiveLevel: string | null;
        } | null;
      }>;
    };
    const deviceView = status.devices.find(
      (entry) => entry.id === device.id,
    )!;
    expect(deviceView.active).toMatchObject({
      active: false,
      effectiveLevel: "err",
    });
    // The reachability failure aggregates onto the device, and
    // the response carries no per-interface entries anymore.
    expect(deviceView.statusExpected).toBe(true);
    expect(deviceView.activeExpected).toBe(true);
    expect(deviceView.aggregatedLevel).toBe("err");
    const raw = (await (await app.request("/api/status")).json()) as Record<
      string,
      unknown
    >;
    expect(raw).not.toHaveProperty("interfaces");

    // The summary level is a plain worst-of across the channels
    // (2026-12-10 alarm redesign): a crit alarm outranks the
    // reachability err here. Which source the portal's bubble
    // leads with is a separate presentation order — timeouts,
    // then reachability, then alarms — not the summary level.
    await putJson(`/api/devices/${device.id}/status`, {
      description: "very bad metrics",
      properties: {
        CPU: {
          type: "int",
          value: 99,
          alarm: { level: "crit", message: "CPU 99%" },
        },
      },
    });
    const contested = (await (
      await app.request("/api/status")
    ).json()) as {
      devices: Array<{ id: number; aggregatedLevel: string | null }>;
    };
    expect(
      contested.devices.find((entry) => entry.id === device.id)
        ?.aggregatedLevel,
    ).toBe("crit");
  });

  it("does not leak status into the ledger export", async () => {
    const { deviceId } = await firstIds();
    await app.request(`/api/devices/${deviceId}/status`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        description: "should stay runtime-only",
        properties: {
          CPU: {
            type: "int",
            value: 100,
            alarm: { level: "emerg", message: "should stay runtime-only" },
          },
        },
      }),
    });
    const exported = await (await app.request("/api/export?project=1")).text();
    expect(exported).not.toContain("should stay runtime-only");
  });

  it("accepts device attribute reports per resource and reads them back without touching the status judgement", async () => {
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

    // A later report replaces the resource wholesale and
    // refreshes the received time. Naming facts (the former
    // identity) ride in spec as ordinary keys.
    now += 60_000;
    const replaced = await putSpec({
      properties: {
        OS: { type: "long-string", value: "Debian 14" },
        Machine: { type: "short-string", value: "qemu-test-machine" },
        Hostname: { type: "short-string", value: "sandbox-identity-host" },
      },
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
    // The attributes ride along on the device entry, but the
    // status side is untouched: no level, no properties, no
    // judgement. There is no separate identity field anymore.
    expect(device.spec).toEqual({
      properties: {
        OS: { type: "long-string", value: "Debian 14" },
        Machine: { type: "short-string", value: "qemu-test-machine" },
        Hostname: { type: "short-string", value: "sandbox-identity-host" },
      },
      lastModified: new Date(now).toISOString(),
    });
    expect(device).not.toHaveProperty("identity");
    expect(device.level).toBeNull();
    expect(device.properties).toEqual({});

    // Devices that never reported read back null.
    const other = status.devices.find((item) => item.id !== deviceId)!;
    expect(other.spec).toBeNull();

    // Attributes are runtime-only state: they never reach the
    // ledger.
    const exported = await (await app.request("/api/export?project=1")).text();
    expect(exported).not.toContain("Debian 14");
    expect(exported).not.toContain("sandbox-identity-host");
  });

  it("retires the file resource and records the reporting plugin for callbacks", async () => {
    const { deviceId } = await firstIds();
    // The /file resource is gone (2026-12-10 callback form):
    // file contents are fetched from the reporting plugin.
    const retired = await app.request(`/api/devices/${deviceId}/file`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ properties: {} }),
    });
    expect(retired.status).toBe(404);

    const putStatus = (body: unknown) =>
      app.request(`/api/devices/${deviceId}/status`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const file = {
      type: "logfile",
      name: "messages",
      path: `/log/${deviceId}/var/log/messages`,
    };
    // An unregistered pluginId is a 400; a report that names no
    // plugin is fine but its files cannot be called back.
    expect(
      (
        await putStatus({
          description: "ok",
          pluginId: 999999,
          properties: { Logs: { type: "array", value: [file] } },
        })
      ).status,
    ).toBe(400);

    const registered = await app.request("/api/plugins", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ port: 18091 }),
    });
    const pluginId = ((await registered.json()) as { plugin: { id: number } })
      .plugin.id;
    const put = await putStatus({
      description: "ok",
      pluginId,
      properties: { Logs: { type: "array", value: [file] } },
    });
    expect(put.status).toBe(200);

    // The entry records the reporter: the plugin's id and the
    // port it announced at join (none here, so null — the
    // portal cannot fetch until the plugin announces one).
    const status = (await (await app.request("/api/status")).json()) as {
      devices: Array<{
        id: number;
        properties: Record<string, unknown>;
        reporter: { pluginId: number; port: number | null } | null;
      }>;
    };
    const device = status.devices.find((item) => item.id === deviceId)!;
    expect(device.properties).toEqual({
      Logs: { type: "array", value: [file] },
    });
    expect(device.reporter).toEqual({ pluginId, port: null });
    expect(device).not.toHaveProperty("file");
  });

  it("rejects status fields and invalid properties in an attribute report", async () => {
    const { deviceId } = await firstIds();
    const putReport = (url: string, body: unknown) =>
      app.request(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const url = `/api/devices/${deviceId}/spec`;

    // level / description belong to the status report, not here.
    expect(
      (
        await putReport(url, {
          level: "healthy",
          description: "mixed payload",
          properties: {},
        })
      ).status,
    ).toBe(400);
    // The retired category field is an unknown field now.
    expect(
      (
        await putReport(url, { category: "spec", properties: {} })
      ).status,
    ).toBe(400);
    // Properties follow the same type rules as the status payload.
    expect(
      (
        await putReport(url, {
          properties: { Cores: { type: "int", value: 1.5 } },
        })
      ).status,
    ).toBe(400);
    // Properties are required.
    expect((await putReport(url, {})).status).toBe(400);
    // Unknown devices are a 404, like the status routes.
    expect(
      (
        await putReport("/api/devices/999999/spec", { properties: {} })
      ).status,
    ).toBe(404);
    // The retired unified report endpoint no longer exists.
    expect(
      (
        await putReport(`/api/devices/${deviceId}/report`, {
          category: "spec",
          properties: {},
        })
      ).status,
    ).toBe(404);
  });

  it("advertises the split report endpoints and version 4 in the monitoring targets", async () => {
    const targets = (await (
      await app.request("/api/monitoring/targets")
    ).json()) as { version: number; report: Record<string, string> };
    expect(targets.version).toBe(4);
    expect(targets.report).toEqual({
      deviceActive: "PUT /api/devices/{id}/active",
      deviceStatus: "PUT /api/devices/{id}/status",
      deviceSpec: "PUT /api/devices/{id}/spec",
      serviceStatus: "PUT /api/services/{id}/status",
    });
  });
});
