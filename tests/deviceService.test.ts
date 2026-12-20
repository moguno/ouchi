// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";
import { LedgerRestClient } from "../mcp/restClient";
import { callTool } from "../mcp/tools";

const fixtureSeedPath = fileURLToPath(
  new URL("./fixtures/home-lab-seed.sql", import.meta.url),
);

// Device-subordinate services (2026-12-20): deviceId is the
// owner, interfaceId an optional restriction within it.
describe("device-subordinate service （サービスのデバイス従属化）", () => {
  let directory: string;
  let database: PortalDatabase;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-device-service-test-"));
    database = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: join(directory, "ledger.sqlite"),
    });
    app = createApp(database);
    // Fixture: device 1 (nanopi-r2s) / interface 1 = 192.168.0.19,
    // device 2 (acemagic) / interface 2 = 192.168.0.11.
    database.database.exec(
      "UPDATE devices SET management_interface_id = 1 WHERE id = 1",
    );
    database.database.exec(
      "UPDATE devices SET management_interface_id = 2 WHERE id = 2",
    );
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
    petname: "従属サービス",
    port: 8080,
    protocol: "tcp",
    scheme: "http",
  };

  it("builds URLs from the management interface and carries deviceId into targets/status", async () => {
    const created = await json<any>(
      await post("/api/services", {
        ...base,
        deviceId: 1,
        monitorEnabled: true,
      }),
    );
    expect(created.deviceId).toBe(1);
    expect(created.interfaceId).toBeNull();
    expect(created.url).toBe("http://192.168.0.19:8080/");
    expect(created.monitorUrl).toBe("http://192.168.0.19:8080/");

    const targets = await json<any>(
      await app.request("/api/monitoring/targets"),
    );
    expect(
      targets.services.find((s: any) => s.id === created.id),
    ).toMatchObject({ deviceId: 1, url: "http://192.168.0.19:8080/" });

    const status = await json<any>(await app.request("/api/status"));
    expect(
      status.services.find((s: any) => s.id === created.id).deviceId,
    ).toBe(1);
  });

  it("does not fall back to the management IP when the restricted interface has no IP", async () => {
    const noIp = await json<any>(
      await post("/api/interfaces", {
        deviceId: 1,
        name: "eth1",
        networkId: null,
      }),
    );
    const restricted = await json<any>(
      await post("/api/services", {
        ...base,
        deviceId: 1,
        interfaceId: noIp.id,
      }),
    );
    expect(restricted.url).toBeNull();
    expect(restricted.monitorUrl).toBeNull();

    // Explicit serviceUrl and the forward source still win.
    const explicit = await json<any>(
      await post("/api/services", {
        ...base,
        petname: "明示URL",
        deviceId: 1,
        interfaceId: noIp.id,
        serviceUrl: "https://example.com/",
      }),
    );
    expect(explicit.url).toBe("https://example.com/");
    const forwarded = await json<any>(
      await post("/api/services", {
        ...base,
        petname: "転送",
        deviceId: 1,
        interfaceId: noIp.id,
        forwardInterfaceId: 2,
        forwardPort: 18080,
      }),
    );
    expect(forwarded.url).toBe("http://192.168.0.11:18080/");
  });

  it("derives the device from interfaceId alone and rejects contradictions", async () => {
    const derived = await json<any>(
      await post("/api/services", { ...base, interfaceId: 2 }),
    );
    expect(derived.deviceId).toBe(2);
    expect(derived.interfaceId).toBe(2);
    expect(derived.url).toBe("http://192.168.0.11:8080/");

    // Interface of another device, unknown device, and
    // deviceId null beside a restriction are all 400.
    expect(
      (
        await post("/api/services", {
          ...base,
          deviceId: 1,
          interfaceId: 2,
        })
      ).status,
    ).toBe(400);
    expect(
      (await post("/api/services", { ...base, deviceId: 99999 })).status,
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

    // A device in another project is rejected too.
    const otherProject = await json<any>(
      await post("/api/projects", { name: "別プロジェクト" }),
    );
    const otherDevice = await json<any>(
      await post("/api/devices", {
        projectId: otherProject.id,
        hostname: "other-host",
        category: "physical",
        meterEnabled: false,
      }),
    );
    expect(
      (
        await post("/api/services", {
          ...base,
          deviceId: otherDevice.id,
        })
      ).status,
    ).toBe(400);
  });

  it("judges updates on the merged final state", async () => {
    const created = await json<any>(
      await post("/api/services", {
        ...base,
        deviceId: 1,
        interfaceId: 1,
      }),
    );
    const {
      id,
      deviceId: _deviceId,
      interfaceId: _interfaceId,
      url: _url,
      monitorUrl: _monitorUrl,
      forwardIp: _forwardIp,
      ...rest
    } = created;

    // Moving the device alone leaves a foreign restriction: 400.
    expect(
      (await put(`/api/services/${id}`, { ...rest, deviceId: 2 })).status,
    ).toBe(400);
    // Moving both together works.
    const moved = await json<any>(
      await put(`/api/services/${id}`, {
        ...rest,
        deviceId: 2,
        interfaceId: 2,
      }),
    );
    expect(moved.deviceId).toBe(2);
    expect(moved.interfaceId).toBe(2);
    // interfaceId alone re-derives the device.
    const rederived = await json<any>(
      await put(`/api/services/${id}`, { ...rest, interfaceId: 1 }),
    );
    expect(rederived.deviceId).toBe(1);
    expect(rederived.interfaceId).toBe(1);
  });

  it("blocks device deletion by subordinate services and interface deletion by restricted ones", async () => {
    const device = await json<any>(
      await post("/api/devices", {
        hostname: "svc-host",
        category: "physical",
        meterEnabled: false,
      }),
    );
    const service = await json<any>(
      await post("/api/services", { ...base, deviceId: device.id }),
    );
    const blocked = await app.request(`/api/devices/${device.id}`, {
      method: "DELETE",
    });
    expect(blocked.status).toBe(409);
    expect((await json<any>(blocked)).blockers.services).toBe(1);
    await app.request(`/api/services/${service.id}`, {
      method: "DELETE",
    });
    expect(
      (
        await app.request(`/api/devices/${device.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(200);

    const iface = await json<any>(
      await post("/api/interfaces", {
        deviceId: 1,
        name: "eth9",
        networkId: null,
      }),
    );
    const restricted = await json<any>(
      await post("/api/services", {
        ...base,
        petname: "限定",
        deviceId: 1,
        interfaceId: iface.id,
      }),
    );
    const ifaceBlocked = await app.request(
      `/api/interfaces/${iface.id}`,
      { method: "DELETE" },
    );
    expect(ifaceBlocked.status).toBe(409);
    expect((await json<any>(ifaceBlocked)).blockers.services).toBe(1);
    // Lifting the restriction frees the interface; the service
    // stays subordinate to the device.
    const {
      id: _id,
      deviceId: _d,
      interfaceId: _i,
      url: _u,
      monitorUrl: _m,
      forwardIp: _f,
      ...rest
    } = restricted;
    const lifted = await json<any>(
      await put(`/api/services/${restricted.id}`, {
        ...rest,
        interfaceId: null,
      }),
    );
    expect(lifted.deviceId).toBe(1);
    expect(lifted.interfaceId).toBeNull();
    expect(
      (
        await app.request(`/api/interfaces/${iface.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(200);
  });

  it("round-trips through ledger/27 and validates the pair on import", async () => {
    await post("/api/services", { ...base, deviceId: 1 });
    const exported = await (
      await app.request("/api/export?project=1")
    ).text();
    const document = parseYaml(exported) as any;
    const deviceOnly = document.services.find(
      (s: any) => s.petname === "従属サービス",
    );
    expect(deviceOnly.device).toBe(1);
    expect("interface" in deviceOnly).toBe(false);
    const restricted = document.services.find(
      (s: any) => s.petname === "おうちGit",
    );
    expect(restricted.device).toBe(1);
    expect(restricted.interface).toBe(1);

    const imported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: exported,
    });
    expect(imported.status).toBe(200);
    const reimported = database
      .listServices()
      .find((s) => s.petname === "従属サービス");
    expect(reimported?.deviceId).toBe(1);
    expect(reimported?.interfaceId).toBeNull();
    expect(reimported?.url).toBe("http://192.168.0.19:8080/");

    // The /27 device key is required: interface alone does
    // not derive it on import (legacy formats derive it in
    // the upgrade step instead).
    const ifaceOnly = parseYaml(exported) as any;
    const target = ifaceOnly.services.find(
      (s: any) => s.petname === "従属サービス",
    );
    delete target.device;
    target.interface = 2;
    const ifaceOnlyImported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(ifaceOnly),
    });
    expect(ifaceOnlyImported.status).toBe(400);

    // A device/interface mismatch is a validation error.
    const mismatched = parseYaml(exported) as any;
    mismatched.services.find(
      (s: any) => s.petname === "従属サービス",
    ).interface = 2;
    const mismatchImported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(mismatched),
    });
    expect(mismatchImported.status).toBe(400);

    // Device-only is a /27 shape: a /26 document carrying it
    // is a validation error.
    const legacy = parseYaml(exported) as any;
    legacy.format = "ouchi-ledger/26";
    for (const device of legacy.devices) {
      delete device.iconKey;
    }
    for (const network of legacy.networks) {
      delete network.iconKey;
    }
    const legacyImported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(legacy),
    });
    expect(legacyImported.status).toBe(400);
  });

  it("passes deviceId and announcement through MCP", async () => {
    const client = new LedgerRestClient(
      "http://rest.test",
      async (input, init) => {
        const request =
          input instanceof Request ? input : new Request(input, init);
        const sourceUrl = new URL(request.url);
        return app.fetch(
          new Request(
            `http://rest.test${sourceUrl.pathname}${sourceUrl.search}`,
            request,
          ),
        );
      },
    );
    const created = await callTool(
      "create_service",
      {
        ...base,
        deviceId: 1,
        announcement: "メンテ中",
      },
      client,
    );
    const service = (created.structuredContent as any).result;
    expect(service.deviceId).toBe(1);
    expect(service.interfaceId).toBeNull();
    expect(service.announcement).toBe("メンテ中");

    const updated = await callTool(
      "update_service",
      {
        id: service.id,
        petname: service.petname,
        port: service.port,
        protocol: service.protocol,
        scheme: service.scheme,
        announcement: "復旧しました",
      },
      client,
    );
    expect(
      (updated.structuredContent as any).result.announcement,
    ).toBe("復旧しました");

    const device = await callTool(
      "create_device",
      {
        hostname: "mcp-host",
        category: "physical",
        meterEnabled: false,
        announcement: "新規投入",
      },
      client,
    );
    expect((device.structuredContent as any).result.announcement).toBe(
      "新規投入",
    );
  });
});
