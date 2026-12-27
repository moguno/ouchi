// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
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

describe("device iconKey （デバイス任意アイコン）", () => {
  let directory: string;
  let database: PortalDatabase;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-device-icon-test-"));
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

  it("stores, defaults to null, keeps on omission, clears on null/empty, rejects invalid", async () => {
    const created = await json<any>(
      await post("/api/devices", {
        hostname: "icon-host",
        category: "physical",
        meterEnabled: false,
        iconKey: "iconify:mdi:server",
      }),
    );
    expect(created.iconKey).toBe("iconify:mdi:server");

    const plain = await json<any>(
      await post("/api/devices", {
        hostname: "icon-plain",
        category: "vm",
        meterEnabled: false,
      }),
    );
    expect(plain.iconKey).toBeNull();

    // Invalid format is a 400, on create and update.
    expect(
      (
        await post("/api/devices", {
          hostname: "icon-bad",
          category: "physical",
          meterEnabled: false,
          iconKey: "server",
        })
      ).status,
    ).toBe(400);

    const { id, interfaces, iconKey, ...rest } = created;
    rest.sshUser = "pi";
    expect(
      (await put(`/api/devices/${id}`, { ...rest, iconKey: "wan" }))
        .status,
    ).toBe(400);

    // Omitted on update: kept.
    const kept = await json<any>(await put(`/api/devices/${id}`, rest));
    expect(kept.iconKey).toBe("iconify:mdi:server");

    // Explicit null clears; empty clears after setting again.
    const cleared = await json<any>(
      await put(`/api/devices/${id}`, { ...rest, iconKey: null }),
    );
    expect(cleared.iconKey).toBeNull();
    await put(`/api/devices/${id}`, {
      ...rest,
      iconKey: "url:https://icons.example/host.svg",
    });
    const clearedByEmpty = await json<any>(
      await put(`/api/devices/${id}`, { ...rest, iconKey: "" }),
    );
    expect(clearedByEmpty.iconKey).toBeNull();
  });

  it("round-trips through ledger/27, omits when null, imports /26 as null, stays out of targets", async () => {
    const created = await json<any>(
      await post("/api/devices", {
        hostname: "icon-ledger",
        category: "network",
        meterEnabled: false,
        iconKey: "iconify:mdi:switch",
      }),
    );
    await post("/api/interfaces", {
      deviceId: created.id,
      name: "eth0",
      networkId: 1,
      ip: "192.168.0.71",
    });

    const exported = await (
      await app.request("/api/export?project=1")
    ).text();
    const document = parseYaml(exported) as any;
    expect(document.format).toBe("ouchi-ledger/27");
    expect(
      document.devices.find((d: any) => d.hostname === "icon-ledger")
        .iconKey,
    ).toBe("iconify:mdi:switch");
    expect(
      document.devices
        .filter((d: any) => d.hostname !== "icon-ledger")
        .every((d: any) => !("iconKey" in d)),
    ).toBe(true);

    // Re-import keeps the iconKey.
    const imported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: exported,
    });
    expect(imported.status).toBe(200);
    expect(
      database.listDevices().find((d) => d.hostname === "icon-ledger")
        ?.iconKey,
    ).toBe("iconify:mdi:switch");

    // A /26 document (no device iconKey) imports as null.
    const legacyDoc = parseYaml(exported) as any;
    legacyDoc.format = "ouchi-ledger/26";
    for (const device of legacyDoc.devices) {
      delete device.iconKey;
    }
    for (const network of legacyDoc.networks) {
      delete network.iconKey;
    }
    const legacyImported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(legacyDoc),
    });
    expect(legacyImported.status).toBe(200);
    expect(
      database.listDevices().find((d) => d.hostname === "icon-ledger")
        ?.iconKey,
    ).toBeNull();

    // Monitoring targets never carry the icon.
    const targets = await (
      await app.request("/api/monitoring/targets")
    ).text();
    expect(targets).not.toContain("iconKey");
  });
});
