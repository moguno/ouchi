// @vitest-environment node

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";

const fixtureSeedPath = fileURLToPath(
  new URL("./fixtures/home-lab-seed.sql", import.meta.url),
);

// Orphan services are abolished (2026-12-20): deviceId is
// required on create/update (interfaceId alone still derives
// it), the ledger/27 device key is required, and migration
// 059 makes services.device_id NOT NULL. SaaS services belong
// to a pseudo-device.
describe("service device required （所属なしサービス廃止）", () => {
  let directory: string;
  let database: PortalDatabase;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-service-device-required-"));
    database = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: join(directory, "ledger.sqlite"),
    });
    app = createApp(database);
  });

  afterEach(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  async function json<T>(response: Response): Promise<T> {
    return (await response.json()) as T;
  }

  function post(path: string, body: unknown) {
    return app.request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  function put(path: string, body: unknown) {
    return app.request(path, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  const base = {
    petname: "所属必須",
    port: 443,
    protocol: "tcp",
    scheme: "https",
  };

  it("rejects create/update without a device and keeps derivation", async () => {
    // Neither key, explicit null, and null beside a
    // restriction are all 400 on create.
    expect((await post("/api/services", base)).status).toBe(400);
    expect(
      (await post("/api/services", { ...base, deviceId: null })).status,
    ).toBe(400);
    expect(
      (
        await post("/api/services", {
          ...base,
          deviceId: null,
          interfaceId: null,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post("/api/services", {
          ...base,
          deviceId: null,
          interfaceId: 1,
        })
      ).status,
    ).toBe(400);

    // interfaceId alone still derives the owning device.
    const derived = await json<any>(
      await post("/api/services", { ...base, interfaceId: 1 }),
    );
    expect(derived.deviceId).toBe(1);
    expect(derived.interfaceId).toBe(1);

    const {
      id,
      url: _url,
      monitorUrl: _monitorUrl,
      forwardIp: _forwardIp,
      ...rest
    } = derived;
    // No detach path: deviceId null (alone or with
    // interfaceId null) is 400 on update.
    expect(
      (await put(`/api/services/${id}`, { ...rest, deviceId: null }))
        .status,
    ).toBe(400);
    expect(
      (
        await put(`/api/services/${id}`, {
          ...rest,
          deviceId: null,
          interfaceId: null,
        })
      ).status,
    ).toBe(400);
    // Omitting both keeps the pair; interfaceId null alone
    // only lifts the restriction.
    const { deviceId: _d, interfaceId: _i, ...omitted } = rest;
    const kept = await json<any>(await put(`/api/services/${id}`, omitted));
    expect(kept.deviceId).toBe(1);
    expect(kept.interfaceId).toBe(1);
    const unrestricted = await json<any>(
      await put(`/api/services/${id}`, { ...omitted, interfaceId: null }),
    );
    expect(unrestricted.deviceId).toBe(1);
    expect(unrestricted.interfaceId).toBeNull();

    // A relation endpoint service resolves to its owner.
    const relation = await json<any>(
      await post("/api/relations", {
        relationName: "ホストOS",
        fromInterfaceId: 2,
        fromServiceId: null,
        toInterfaceId: null,
        toServiceId: id,
      }),
    );
    expect(relation.toDeviceId).toBe(1);
  });

  it("requires the device key in ledger/27 and derives it for legacy formats", async () => {
    await post("/api/services", { ...base, deviceId: 1 });
    const exported = await (
      await app.request("/api/export?project=1")
    ).text();
    const document = parseYaml(exported) as any;
    expect(document.format).toBe("ouchi-ledger/27");
    // Export always carries the device key.
    for (const service of document.services) {
      expect(typeof service.device).toBe("number");
    }

    const importDoc = (doc: unknown) =>
      app.request("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/yaml" },
        body: stringifyYaml(doc),
      });

    // /27 with the device key missing is a validation error,
    // even when an interface is named (no derivation here).
    const missing = parseYaml(exported) as any;
    const missingTarget = missing.services.find(
      (s: any) => s.petname === "所属必須",
    );
    delete missingTarget.device;
    expect((await importDoc(missing)).status).toBe(400);
    const ifaceOnly = parseYaml(exported) as any;
    const ifaceTarget = ifaceOnly.services.find(
      (s: any) => s.petname === "所属必須",
    );
    delete ifaceTarget.device;
    ifaceTarget.interface = 2;
    expect((await importDoc(ifaceOnly)).status).toBe(400);

    // A legacy (/26) document names the interface and the
    // device is derived from its owner.
    const legacy = parseYaml(exported) as any;
    legacy.format = "ouchi-ledger/26";
    for (const device of legacy.devices) {
      delete device.iconKey;
    }
    for (const network of legacy.networks) {
      delete network.iconKey;
    }
    for (const service of legacy.services) {
      if (service.interface === undefined) {
        service.interface = 1;
      }
      delete service.device;
    }
    expect((await importDoc(legacy)).status).toBe(200);
    expect(
      database.listServices().find((s) => s.petname === "所属必須")
        ?.deviceId,
    ).toBe(1);

    // A legacy service without an interface is rejected.
    const legacyMissing = parseYaml(exported) as any;
    legacyMissing.format = "ouchi-ledger/26";
    for (const device of legacyMissing.devices) {
      delete device.iconKey;
    }
    for (const network of legacyMissing.networks) {
      delete network.iconKey;
    }
    const legacyTarget = legacyMissing.services.find(
      (s: any) => s.petname === "所属必須",
    );
    delete legacyTarget.interface;
    expect((await importDoc(legacyMissing)).status).toBe(400);
  });

  it("makes device_id NOT NULL and refuses to migrate orphan rows", () => {
    const columns = database.database
      .prepare("PRAGMA table_info(services)")
      .all() as Array<{ name: string; notnull: number }>;
    expect(
      columns.find((column) => column.name === "device_id")?.notnull,
    ).toBe(1);
    expect(() =>
      database.database.exec(
        `INSERT INTO services (project_id, device_id, petname, port, protocol, scheme)
         VALUES (1, NULL, 'orphan', 80, 'tcp', 'http')`,
      ),
    ).toThrow();
    database.close();

    // Simulate a pre-059 database holding an orphan row:
    // opening it with migration 059 fails instead of
    // dropping the row, and the row survives for repair.
    const filename = join(directory, "legacy.sqlite");
    const emptyMigration = join(directory, "empty.sql");
    writeFileSync(emptyMigration, "-- pre-059 simulation\n");
    const legacy = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename,
      serviceDeviceRequiredMigrationPath: emptyMigration,
    });
    legacy.database.exec(
      `INSERT INTO services (project_id, device_id, interface_id, petname, port, protocol, scheme)
       VALUES (1, NULL, NULL, 'orphan', 80, 'tcp', 'http')`,
    );
    legacy.close();
    expect(
      () =>
        new PortalDatabase({ seedPath: fixtureSeedPath, filename }),
    ).toThrow();
    const repaired = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename,
      serviceDeviceRequiredMigrationPath: emptyMigration,
    });
    repaired.database.exec(
      "DELETE FROM services WHERE device_id IS NULL",
    );
    repaired.close();
    database = new PortalDatabase({ seedPath: fixtureSeedPath, filename });
    const migrated = database.database
      .prepare("PRAGMA table_info(services)")
      .all() as Array<{ name: string; notnull: number }>;
    expect(
      migrated.find((column) => column.name === "device_id")?.notnull,
    ).toBe(1);
  });
});
