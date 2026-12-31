// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";
import { StatusStore } from "../server/status";
import {
  statusBubbleMaps,
  statusBubbleStructure,
} from "../src/portal/statusPresentation";

const fixtureSeedPath = fileURLToPath(
  new URL("./fixtures/home-lab-seed.sql", import.meta.url),
);

// The device monitoring switch split (2026-12-28): activeEnabled
// (reachability) and statusEnabled (status / info, services
// included) are independent; the legacy monitorEnabled is
// accepted on write (sets both) and read back as the OR.
describe("device monitor split", () => {
  let directory: string;
  let database: PortalDatabase;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-monitor-split-"));
    database = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: join(directory, "ledger.sqlite"),
    });
    app = createApp(database, {
      statusStore: new StatusStore(() => 1_700_000_000_000),
    });
  });

  afterEach(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  /** A device with an addressed management interface and one
   * monitored service, in the given switch combination. */
  function makeDevice(
    hostname: string,
    switches: { activeEnabled: boolean; statusEnabled: boolean },
  ) {
    const device = database.createDevice({
      projectId: 1,
      hostname,
      category: "physical",
      meterEnabled: false,
      ...switches,
    });
    const iface = database.createInterface({
      projectId: 1,
      deviceId: device.id,
      name: "eth0",
      networkId: null,
      ip: `192.0.2.${device.id}`,
    });
    const updated = database.updateDevice(device.id, {
      projectId: 1,
      hostname,
      category: "physical",
      meterEnabled: false,
      managementInterfaceId: iface.id,
    })!;
    const service = database.createService({
      projectId: 1,
      deviceId: device.id,
      petname: `${hostname}-svc`,
      port: 8080,
      protocol: "tcp",
      scheme: "http",
      monitorEnabled: true,
    });
    return { device: updated, service };
  }

  const COMBOS = [
    { name: "both-on", activeEnabled: true, statusEnabled: true },
    { name: "active-only", activeEnabled: true, statusEnabled: false },
    { name: "status-only", activeEnabled: false, statusEnabled: true },
    { name: "both-off", activeEnabled: false, statusEnabled: false },
  ] as const;

  it("targets and status judgement follow each switch independently (4 combos)", async () => {
    const made = COMBOS.map((combo) => ({
      combo,
      ...makeDevice(combo.name, combo),
    }));

    const targets = (await (
      await app.request("/api/monitoring/targets")
    ).json()) as {
      reachability: Array<{ deviceId: number }>;
      info: Array<{ deviceId: number }>;
      services: Array<{ id: number }>;
    };
    const status = (await (await app.request("/api/status")).json()) as {
      devices: Array<Record<string, any>>;
      services: Array<Record<string, any>>;
    };

    for (const { combo, device, service } of made) {
      const inReachability = targets.reachability.some(
        (item) => item.deviceId === device.id,
      );
      const inInfo = targets.info.some(
        (item) => item.deviceId === device.id,
      );
      const serviceInTargets = targets.services.some(
        (item) => item.id === service.id,
      );
      expect(inReachability, combo.name).toBe(combo.activeEnabled);
      expect(inInfo, combo.name).toBe(combo.statusEnabled);
      // Service monitoring is status-side.
      expect(serviceInTargets, combo.name).toBe(combo.statusEnabled);

      const view = status.devices.find((item) => item.id === device.id)!;
      expect(view.activeEnabled, combo.name).toBe(combo.activeEnabled);
      expect(view.statusEnabled, combo.name).toBe(combo.statusEnabled);
      expect(view.monitorEnabled, combo.name).toBe(
        combo.activeEnabled || combo.statusEnabled,
      );
      expect(view.activeExpected, combo.name).toBe(combo.activeEnabled);
      expect(view.statusExpected, combo.name).toBe(combo.statusEnabled);
      // Nothing was ever reported: an expected channel times
      // out, a switched-off channel is never judged.
      expect(view.timedOut, combo.name).toBe(combo.statusEnabled);
      expect(view.active.timedOut, combo.name).toBe(
        combo.activeEnabled,
      );
      expect(view.aggregatedLevel, combo.name).toBe(
        combo.activeEnabled || combo.statusEnabled ? "err" : null,
      );

      const serviceView = status.services.find(
        (item) => item.id === service.id,
      )!;
      expect(serviceView.monitorEnabled, combo.name).toBe(
        combo.statusEnabled,
      );
      expect(serviceView.timedOut, combo.name).toBe(
        combo.statusEnabled,
      );
    }
  });

  it("aggregated level reads only the enabled channels", async () => {
    const activeOnly = makeDevice("agg-active", {
      activeEnabled: true,
      statusEnabled: false,
    });
    const statusOnly = makeDevice("agg-status", {
      activeEnabled: false,
      statusEnabled: true,
    });
    const put = (url: string, body: unknown) =>
      app.request(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    // Reachability fresh and healthy; no status ever reported.
    await put(`/api/devices/${activeOnly.device.id}/active`, {
      active: true,
    });
    // Status fresh and healthy; no reachability ever reported.
    await put(`/api/devices/${statusOnly.device.id}/status`, {
      description: "ok",
      properties: {},
    });
    const status = (await (await app.request("/api/status")).json()) as {
      devices: Array<Record<string, any>>;
    };
    const byId = new Map(status.devices.map((item) => [item.id, item]));
    expect(byId.get(activeOnly.device.id)!.aggregatedLevel).toBe(
      "healthy",
    );
    expect(byId.get(statusOnly.device.id)!.aggregatedLevel).toBe(
      "healthy",
    );
  });

  it("legacy monitorEnabled sets both on create and update; absent switches keep stored values", async () => {
    const created = database.createDevice({
      projectId: 1,
      hostname: "legacy-create",
      category: "physical",
      meterEnabled: false,
      monitorEnabled: false,
    });
    expect(created.activeEnabled).toBe(false);
    expect(created.statusEnabled).toBe(false);
    expect(created.monitorEnabled).toBe(false);

    // An older client spreading the GET response and flipping
    // monitorEnabled still turns both on/off.
    const { device } = makeDevice("legacy-flip", {
      activeEnabled: true,
      statusEnabled: false,
    });
    const flip = await app.request(`/api/devices/${device.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...device, monitorEnabled: false }),
    });
    expect(flip.status).toBe(200);
    const flipped = (await flip.json()) as Record<string, unknown>;
    expect(flipped.activeEnabled).toBe(false);
    expect(flipped.statusEnabled).toBe(false);
    expect(flipped.monitorEnabled).toBe(false);

    // A save carrying none of the three switches keeps them.
    const keep = await app.request(`/api/devices/${device.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: 1,
        hostname: "legacy-flip",
        category: "physical",
        meterEnabled: false,
      }),
    });
    expect(keep.status).toBe(200);
    const kept = (await keep.json()) as Record<string, unknown>;
    expect(kept.activeEnabled).toBe(false);
    expect(kept.statusEnabled).toBe(false);

    // Non-boolean switches are rejected.
    const rejected = await app.request(`/api/devices/${device.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: 1,
        hostname: "legacy-flip",
        category: "physical",
        meterEnabled: false,
        activeEnabled: "yes",
      }),
    });
    expect(rejected.status).toBe(400);
  });

  it("round-trips the split switches through ledger/28 and imports /27 monitorEnabled into both", async () => {
    for (const combo of COMBOS) {
      makeDevice(`yaml-${combo.name}`, combo);
    }
    const yaml = await (await app.request("/api/export?project=1")).text();
    const document = parseYaml(yaml) as any;
    expect(document.format).toBe("ouchi-ledger/28");
    const exportedByName = new Map<string, any>(
      document.devices.map((device: any) => [device.hostname, device]),
    );
    for (const combo of COMBOS) {
      const exported = exportedByName.get(`yaml-${combo.name}`);
      expect(exported, combo.name).not.toHaveProperty("monitorEnabled");
      // Emitted only when false.
      expect(exported.activeEnabled, combo.name).toBe(
        combo.activeEnabled ? undefined : false,
      );
      expect(exported.statusEnabled, combo.name).toBe(
        combo.statusEnabled ? undefined : false,
      );
    }

    const importYaml = (body: string) =>
      app.request("/api/import", {
        method: "POST",
        headers: { "Content-Type": "text/yaml" },
        body,
      });
    expect((await importYaml(yaml)).status).toBe(200);
    for (const combo of COMBOS) {
      const device = database
        .listDevices()
        .find((item) => item.hostname === `yaml-${combo.name}`)!;
      expect(device.activeEnabled, combo.name).toBe(combo.activeEnabled);
      expect(device.statusEnabled, combo.name).toBe(combo.statusEnabled);
      expect(device.monitorEnabled, combo.name).toBe(
        combo.activeEnabled || combo.statusEnabled,
      );
    }

    // A /27 document: monitorEnabled false sets both off,
    // true and absent both on.
    const legacy = parseYaml(yaml) as any;
    legacy.format = "ouchi-ledger/27";
    for (const device of legacy.devices) {
      delete device.activeEnabled;
      delete device.statusEnabled;
      if (device.hostname === "yaml-both-on") {
        device.monitorEnabled = false;
      } else if (device.hostname === "yaml-both-off") {
        device.monitorEnabled = true;
      }
    }
    expect((await importYaml(stringifyYaml(legacy))).status).toBe(200);
    const byName = new Map(
      database.listDevices().map((device) => [device.hostname, device]),
    );
    expect(byName.get("yaml-both-on")).toMatchObject({
      activeEnabled: false,
      statusEnabled: false,
      monitorEnabled: false,
    });
    expect(byName.get("yaml-both-off")).toMatchObject({
      activeEnabled: true,
      statusEnabled: true,
      monitorEnabled: true,
    });
    expect(byName.get("yaml-active-only")).toMatchObject({
      activeEnabled: true,
      statusEnabled: true,
    });
  });

  it("migration 061 inherits monitor_enabled into both switches", () => {
    const filename = join(directory, "legacy.sqlite");
    const first = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename,
    });
    const ids = first.listDevices().slice(0, 2).map((device) => device.id);
    first.close();

    // Rewind to the pre-061 shape.
    const raw = new DatabaseSync(filename);
    raw.exec("ALTER TABLE devices DROP COLUMN active_enabled");
    raw.exec("ALTER TABLE devices DROP COLUMN status_enabled");
    raw
      .prepare("UPDATE devices SET monitor_enabled = 0 WHERE id = ?")
      .run(ids[0]);
    raw
      .prepare("UPDATE devices SET monitor_enabled = 1 WHERE id = ?")
      .run(ids[1]);
    raw.close();

    const migrated = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename,
    });
    try {
      const byId = new Map(
        migrated.listDevices().map((device) => [device.id, device]),
      );
      expect(byId.get(ids[0])).toMatchObject({
        activeEnabled: false,
        statusEnabled: false,
        monitorEnabled: false,
      });
      expect(byId.get(ids[1])).toMatchObject({
        activeEnabled: true,
        statusEnabled: true,
        monitorEnabled: true,
      });
    } finally {
      migrated.close();
    }
  });

  it("bubble judgement respects each channel's switch", () => {
    const structure = statusBubbleStructure({
      interfaces: [{ id: 10, deviceId: 1, networkKey: "n1" }],
    });
    const alarming = {
      id: 1,
      level: "err",
      effectiveLevel: "err",
      timedOut: false,
      properties: {
        CPU: {
          type: "int" as const,
          value: 99,
          alarm: { level: "err", message: "熱い" },
        },
      },
      active: { active: false, timedOut: false, effectiveLevel: "err" },
      activeExpected: true,
      statusExpected: true,
    };
    const mapsFor = (entry: Record<string, unknown>) =>
      statusBubbleMaps(
        { timeoutSeconds: 300, devices: [entry as any], services: [] },
        structure,
      ).byDeviceNetwork.get("1:n1");

    // Both on: reachability and status items cycle together.
    expect(mapsFor({ ...alarming })?.items).toHaveLength(2);
    // Status off: only the reachability item remains.
    const activeOnly = mapsFor({ ...alarming, statusEnabled: false });
    expect(activeOnly?.items).toHaveLength(1);
    expect(activeOnly?.kind).toBe("alert");
    // Active off: only the status alarms remain.
    const statusOnly = mapsFor({ ...alarming, activeEnabled: false });
    expect(statusOnly?.items).toHaveLength(1);
    expect(statusOnly?.alarms).toHaveLength(1);
    // Both off: no bubble at all.
    expect(
      mapsFor({
        ...alarming,
        activeEnabled: false,
        statusEnabled: false,
      }),
    ).toBeUndefined();
  });
});
