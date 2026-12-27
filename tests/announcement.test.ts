// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";

const fixtureSeedPath = fileURLToPath(
  new URL("./fixtures/home-lab-seed.sql", import.meta.url),
);

describe("announcement （アナウンス）", () => {
  let directory: string;
  let database: PortalDatabase;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-announcement-test-"));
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

  it("stores, keeps on omission, clears on null/empty, rejects >100", async () => {
    const created = await json<any>(
      await post("/api/devices", {
        hostname: "announce-host",
        category: "physical",
        meterEnabled: false,
        announcement: "明日22時に止めます",
      }),
    );
    expect(created.announcement).toBe("明日22時に止めます");

    const { id, interfaces, announcement, ...rest } = created;
    rest.sshUser = "pi";
    // Omitted on update: kept.
    const kept = await json<any>(await put(`/api/devices/${id}`, rest));
    expect(kept.announcement).toBe("明日22時に止めます");

    // Explicit null clears.
    const cleared = await json<any>(
      await put(`/api/devices/${id}`, { ...rest, announcement: null }),
    );
    expect(cleared.announcement).toBeNull();

    // Empty string clears too, after setting again.
    await put(`/api/devices/${id}`, {
      ...rest,
      announcement: "再開は明朝",
    });
    const clearedByEmpty = await json<any>(
      await put(`/api/devices/${id}`, { ...rest, announcement: "" }),
    );
    expect(clearedByEmpty.announcement).toBeNull();

    // Over 100 characters is a 400, on create and update.
    expect(
      (
        await post("/api/devices", {
          hostname: "announce-long",
          category: "physical",
          meterEnabled: false,
          announcement: "あ".repeat(101),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await put(`/api/devices/${id}`, {
          ...rest,
          announcement: "あ".repeat(101),
        })
      ).status,
    ).toBe(400);
    // Exactly 100 is fine; non-string is a 400.
    expect(
      (
        await put(`/api/devices/${id}`, {
          ...rest,
          announcement: "あ".repeat(100),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await put(`/api/devices/${id}`, { ...rest, announcement: 42 })
      ).status,
    ).toBe(400);
  });

  it("does the same for services", async () => {
    const device = await json<any>(
      await post("/api/devices", {
        hostname: "announce-svc-host",
        category: "physical",
        meterEnabled: false,
      }),
    );
    expect(device.announcement).toBeNull();
    const iface = await json<any>(
      await post("/api/interfaces", {
        deviceId: device.id,
        name: "eth0",
        networkId: 1,
        ip: "192.168.0.70",
      }),
    );
    const created = await json<any>(
      await post("/api/services", {
        interfaceId: iface.id,
        petname: "announce-web",
        port: 8080,
        protocol: "tcp",
        scheme: "http",
        announcement: "移行作業中",
      }),
    );
    expect(created.announcement).toBe("移行作業中");

    const { id, announcement, ...rest } = created;
    const kept = await json<any>(await put(`/api/services/${id}`, rest));
    expect(kept.announcement).toBe("移行作業中");
    const cleared = await json<any>(
      await put(`/api/services/${id}`, { ...rest, announcement: "" }),
    );
    expect(cleared.announcement).toBeNull();
    expect(
      (
        await put(`/api/services/${id}`, {
          ...rest,
          announcement: "あ".repeat(101),
        })
      ).status,
    ).toBe(400);
  });

  it("accepts multiple lines, discards empty lines, caps lines", async () => {
    // One announcement per line; empty lines and surrounding
    // whitespace are discarded on save.
    const created = await json<any>(
      await post("/api/devices", {
        hostname: "announce-multi",
        category: "physical",
        meterEnabled: false,
        announcement: " 明日22時に止めます \n\n再開は明朝\n",
      }),
    );
    expect(created.announcement).toBe("明日22時に止めます\n再開は明朝");

    const { id, interfaces, announcement, ...rest } = created;
    rest.sshUser = "pi";
    // Five lines of 100 characters each are fine (the old
    // whole-string 100-character cap no longer applies).
    const five = Array.from({ length: 5 }, () => "あ".repeat(100)).join("\n");
    const updated = await json<any>(
      await put(`/api/devices/${id}`, { ...rest, announcement: five }),
    );
    expect(updated.announcement).toBe(five);
    // Six lines, or one line over 100, is a 400.
    expect(
      (
        await put(`/api/devices/${id}`, {
          ...rest,
          announcement: "1\n2\n3\n4\n5\n6",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await put(`/api/devices/${id}`, {
          ...rest,
          announcement: `ok\n${"あ".repeat(101)}`,
        })
      ).status,
    ).toBe(400);
    // Only empty lines clears, like the empty string.
    const cleared = await json<any>(
      await put(`/api/devices/${id}`, { ...rest, announcement: "\n \n" }),
    );
    expect(cleared.announcement).toBeNull();
  });

  it("round-trips through ledger/26, omits when null, imports /25", async () => {
    const device = await json<any>(
      await post("/api/devices", {
        hostname: "announce-ledger",
        category: "physical",
        meterEnabled: false,
        announcement: "明日22時に止めます",
      }),
    );
    const iface = await json<any>(
      await post("/api/interfaces", {
        deviceId: device.id,
        name: "eth0",
        networkId: 1,
        ip: "192.168.0.71",
      }),
    );
    await post("/api/services", {
      interfaceId: iface.id,
      petname: "announce-ledger-web",
      port: 8081,
      protocol: "tcp",
      scheme: "http",
      announcement: "移行作業中",
    });
    await post("/api/devices", {
      hostname: "announce-plain",
      category: "physical",
      meterEnabled: false,
    });

    const exported = await (
      await app.request("/api/export?project=1")
    ).text();
    const document = parseYaml(exported) as any;
    expect(document.format).toBe("ouchi-ledger/27");
    expect(
      document.devices.find(
        (item: any) => item.hostname === "announce-ledger",
      ).announcement,
    ).toBe("明日22時に止めます");
    expect(
      document.devices.find(
        (item: any) => item.hostname === "announce-plain",
      ).announcement,
    ).toBeUndefined();
    expect(
      document.services.find(
        (item: any) => item.petname === "announce-ledger-web",
      ).announcement,
    ).toBe("移行作業中");

    // Re-import keeps both announcements.
    const importedDatabase = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: join(directory, "announcement-import.sqlite"),
    });
    try {
      const importedApp = createApp(importedDatabase);
      expect(
        (
          await importedApp.request("/api/import", {
            method: "POST",
            headers: { "Content-Type": "application/yaml" },
            body: exported,
          })
        ).status,
      ).toBe(200);
      const data = await json<any>(
        await importedApp.request("/api/portal?project=1"),
      );
      expect(
        data.devices.find(
          (item: any) => item.hostname === "announce-ledger",
        ).announcement,
      ).toBe("明日22時に止めます");
      expect(
        data.services.find(
          (item: any) => item.petname === "announce-ledger-web",
        ).announcement,
      ).toBe("移行作業中");

      // A /25 document (no announcement keys) imports as null.
      const downgraded = parseYaml(exported) as any;
      downgraded.format = "ouchi-ledger/25";
      for (const item of downgraded.devices) delete item.announcement;
      for (const item of downgraded.services) delete item.announcement;
      const { stringify } = await import("yaml");
      expect(
        (
          await importedApp.request("/api/import", {
            method: "POST",
            headers: { "Content-Type": "application/yaml" },
            body: stringify(downgraded),
          })
        ).status,
      ).toBe(200);
      const downgradedData = await json<any>(
        await importedApp.request("/api/portal?project=1"),
      );
      expect(
        downgradedData.devices.find(
          (item: any) => item.hostname === "announce-ledger",
        ).announcement,
      ).toBeNull();
    } finally {
      importedDatabase.close();
    }
  });
});
