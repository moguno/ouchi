// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";
import { DiscoveryStore } from "../server/discovery";
import { EventApi, type OutboundEvent } from "../server/eventApi";

const fixtureSeedPath = fileURLToPath(
  new URL("./fixtures/home-lab-seed.sql", import.meta.url),
);

// Volatile discovery fragments: slots keyed by project +
// reporting plugin, whole-set replacement, reporter rows kept
// separate, stale = absent. Identity is reporter + observation
// route + key. The route is a list of device IDs in connection
// order (last = observing device, empty = the reporter's own
// direct observation); a route device is recognized only in
// this project and only with a management IPv4 address.
describe("volatile discovery fragments", () => {
  let directory: string;
  let database: PortalDatabase;
  let app: ReturnType<typeof createApp>;
  let nowMs: number;
  let outbound: OutboundEvent[];
  let pluginA: number;
  let pluginB: number;

  const empty = { networks: [], interfaces: [], services: [] };
  const putRaw = (projectId: number, body: unknown) =>
    app.request(`/api/projects/${projectId}/discovery`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const put = (body: Record<string, unknown>) =>
    putRaw(1, { pluginId: pluginA, ...empty, ...body });
  const get = (projectId = 1) =>
    app.request(`/api/projects/${projectId}/discovery`);

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-discovery-test-"));
    database = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: join(directory, "ledger.sqlite"),
    });
    // The fixture designates no management interfaces; give
    // every device with an IP one so route device IDs validate
    // (the SaaS pseudo-devices stay without one).
    database.database.exec(
      `UPDATE devices SET management_interface_id = (
         SELECT id FROM interfaces
         WHERE interfaces.device_id = devices.id AND ip IS NOT NULL
         ORDER BY id LIMIT 1
       )`,
    );
    pluginA = database.listPlugins()[0].id;
    pluginB = database.createPlugin(9999).id;
    nowMs = Date.parse("2026-12-22T00:00:00.000Z");
    outbound = [];
    const eventApi = new EventApi();
    eventApi.onOutbound((event) => outbound.push(event));
    app = createApp(database, {
      eventApi,
      discoveryStore: new DiscoveryStore(() => nowMs),
    });
  });

  afterEach(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it("GET before any report is 200 with updatedAt null and no sources", async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      projectId: 1,
      updatedAt: null,
      stale: true,
      sources: [],
      networks: [],
      interfaces: [],
      services: [],
    });
  });

  it("404s for a missing project on both PUT and GET", async () => {
    expect((await get(9999)).status).toBe(404);
    expect((await putRaw(9999, { pluginId: pluginA, ...empty })).status).toBe(
      404,
    );
  });

  it("PUT answers with the reporter's own slot receipt, GET returns fragments", async () => {
    const response = await put({
      networks: [{ cidr: "192.168.50.9/24", route: [5] }],
      interfaces: [{ ip: "192.168.0.5", route: [] }],
      services: [
        {
          ip: "192.168.50.7",
          port: 80,
          protocol: "tcp",
          scheme: "http",
          route: [6, 5],
        },
      ],
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      projectId: 1,
      pluginId: pluginA,
      updatedAt: "2026-12-22T00:00:00.000Z",
      ttlSeconds: 300,
      counts: { networks: 1, interfaces: 1, services: 1 },
    });
    const view = await (await get()).json();
    // The CIDR is normalized to network-address form.
    expect(view.networks).toEqual([
      { cidr: "192.168.50.0/24", route: [5], pluginId: pluginA },
    ]);
    // Empty route: the reporter's own direct observation.
    expect(view.interfaces).toEqual([
      { ip: "192.168.0.5", route: [], pluginId: pluginA },
    ]);
    expect(view.services).toEqual([
      {
        ip: "192.168.50.7",
        port: 80,
        protocol: "tcp",
        scheme: "http",
        route: [6, 5],
        pluginId: pluginA,
      },
    ]);
    expect(view.sources).toHaveLength(1);
    expect(view.sources[0]).toMatchObject({
      pluginId: pluginA,
      stale: false,
      count: 3,
    });
    // A write fires no ledger event.
    expect(outbound).toEqual([]);
  });

  it("keeps reporters and routes in separate rows, never merged", async () => {
    const fragment = { ip: "192.168.0.5", route: [] };
    await put({ interfaces: [fragment] });
    await putRaw(1, {
      pluginId: pluginB,
      ...empty,
      interfaces: [fragment],
    });
    let view = await (await get()).json();
    expect(view.interfaces).toHaveLength(2);
    expect(
      view.interfaces.map((item: { pluginId: number }) => item.pluginId),
    ).toEqual([pluginA, pluginB].sort((a, b) => a - b));
    // Same reporter, same key, different route: two rows.
    await put({
      interfaces: [fragment, { ip: "192.168.0.5", route: [5] }],
    });
    view = await (await get()).json();
    expect(
      view.interfaces.filter(
        (item: { pluginId: number }) => item.pluginId === pluginA,
      ),
    ).toHaveLength(2);
    // A clearing its own slot leaves B standing.
    await put({});
    view = await (await get()).json();
    expect(view.interfaces).toEqual([{ ...fragment, pluginId: pluginB }]);
    expect(view.sources).toHaveLength(2);
  });

  it("judges freshness per reporter: stale sources list but contribute nothing", async () => {
    await put({
      ttlSeconds: 60,
      interfaces: [{ ip: "192.168.0.5", route: [] }],
    });
    nowMs += 30_000;
    await putRaw(1, {
      pluginId: pluginB,
      ttlSeconds: 60,
      ...empty,
      interfaces: [{ ip: "192.168.0.6", route: [] }],
    });
    nowMs += 31_000;
    let view = await (await get()).json();
    expect(view.stale).toBe(false);
    expect(
      view.sources.map(
        (source: { pluginId: number; stale: boolean }) =>
          [source.pluginId, source.stale] as const,
      ),
    ).toEqual([
      [pluginA, true],
      [pluginB, false],
    ]);
    expect(view.interfaces.map((item: { ip: string }) => item.ip)).toEqual([
      "192.168.0.6",
    ]);
    nowMs += 30_000;
    view = await (await get()).json();
    expect(view.stale).toBe(true);
    expect(view.interfaces).toEqual([]);
    expect(view.sources).toHaveLength(2);
  });

  it("deduplicates identical fragments within a report, first wins", async () => {
    const response = await put({
      networks: [
        { cidr: "192.168.50.0/24", route: [5] },
        { cidr: "192.168.50.99/24", route: [5] },
        { cidr: "192.168.50.0/24", route: [] },
      ],
      services: [
        { ip: "192.168.0.5", port: 80, protocol: "tcp", scheme: "http", route: [] },
        { ip: "192.168.0.5", port: 80, protocol: "tcp", route: [] },
        { ip: "192.168.0.5", port: 80, protocol: "udp", route: [] },
      ],
    });
    expect(response.status).toBe(200);
    const receipt = await response.json();
    expect(receipt.counts.networks).toBe(2);
    expect(receipt.counts.services).toBe(2);
    const view = await (await get()).json();
    expect(view.services[0].scheme).toBe("http");
  });

  it("rejects route devices without a management IP, in another project, or repeated", async () => {
    const other = database.createProject({ name: "other" });
    const otherDevice = database.createDevice({
      projectId: other.id,
      hostname: "elsewhere",
      category: "vm",
      meterEnabled: false,
    });
    const otherIface = database.createInterface({
      deviceId: otherDevice.id,
      name: "eth0",
      networkId: null,
      ip: "10.0.0.5",
    });
    database.database
      .prepare("UPDATE devices SET management_interface_id = ? WHERE id = ?")
      .run(otherIface.id, otherDevice.id);
    const cases: unknown[] = [
      // 15 is a SaaS pseudo-device: no management interface.
      { interfaces: [{ ip: "192.168.0.5", route: [15] }] },
      // Unknown device.
      { interfaces: [{ ip: "192.168.0.5", route: [99999] }] },
      // A device of another project, management IP and all.
      { interfaces: [{ ip: "192.168.0.5", route: [otherDevice.id] }] },
      // Repeated device in one route.
      { interfaces: [{ ip: "192.168.0.5", route: [5, 5] }] },
      // Non-integer / non-positive route entries.
      { interfaces: [{ ip: "192.168.0.5", route: ["5"] }] },
      { interfaces: [{ ip: "192.168.0.5", route: [0] }] },
      // Route longer than the cap.
      {
        interfaces: [
          {
            ip: "192.168.0.5",
            route: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 1, 2, 3],
          },
        ],
      },
    ];
    for (const body of cases) {
      const response = await put(body as Record<string, unknown>);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
  });

  it("rejects unknown fields, bad keys and missing kinds with 400", async () => {
    const cases: unknown[] = [
      { pluginId: pluginA, ...empty, extra: 1 },
      { pluginId: pluginA, interfaces: [], services: [] },
      { pluginId: pluginA, networks: [], services: [] },
      { ...empty },
      { pluginId: 99999, ...empty },
      { pluginId: pluginA, ttlSeconds: 0, ...empty },
      {
        pluginId: pluginA,
        ...empty,
        networks: [{ cidr: "192.168.50.0", route: [] }],
      },
      {
        pluginId: pluginA,
        ...empty,
        networks: [{ cidr: "192.168.50.0/33", route: [] }],
      },
      {
        pluginId: pluginA,
        ...empty,
        networks: [{ cidr: "2001:db8::/32", route: [] }],
      },
      {
        pluginId: pluginA,
        ...empty,
        networks: [{ cidr: "192.168.50.0/24", route: [], name: "x" }],
      },
      {
        pluginId: pluginA,
        ...empty,
        interfaces: [{ ip: "::1", route: [] }],
      },
      {
        pluginId: pluginA,
        ...empty,
        interfaces: [{ ip: "192.168.0.5", route: ["192.168.0.32"] }],
      },
      {
        pluginId: pluginA,
        ...empty,
        interfaces: [{ ip: "192.168.0.5", mac: "not-a-mac", route: [] }],
      },
      {
        pluginId: pluginA,
        ...empty,
        interfaces: [{ ip: "192.168.0.5", mac: 42, route: [] }],
      },
      {
        pluginId: pluginA,
        ...empty,
        services: [{ ip: "192.168.0.5", port: 0, protocol: "tcp", route: [] }],
      },
      {
        pluginId: pluginA,
        ...empty,
        services: [{ ip: "192.168.0.5", port: 80, protocol: "sctp", route: [] }],
      },
      {
        pluginId: pluginA,
        ...empty,
        services: [
          {
            ip: "192.168.0.5",
            port: 80,
            protocol: "tcp",
            scheme: "ftp",
            route: [],
          },
        ],
      },
      {
        pluginId: pluginA,
        ...empty,
        services: [
          {
            ip: "192.168.0.5",
            port: 80,
            protocol: "tcp",
            title: "x",
            route: [],
          },
        ],
      },
    ];
    for (const body of cases) {
      const response = await putRaw(1, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
  });

  it("accepts an optional interface MAC, normalized; absent stays absent", async () => {
    const response = await put({
      interfaces: [
        { ip: "192.168.0.5", mac: "B8-27-EB-12-34-56", route: [] },
        { ip: "192.168.0.6", route: [] },
      ],
    });
    expect(response.status).toBe(200);
    const view = await (await get()).json();
    expect(view.interfaces).toEqual([
      {
        ip: "192.168.0.5",
        mac: "b8:27:eb:12:34:56",
        route: [],
        pluginId: pluginA,
      },
      { ip: "192.168.0.6", route: [], pluginId: pluginA },
    ]);
  });

  it("the abolished active-ips / active-macs routes are 404", async () => {
    // 2026-12-27: both volatile resources were abolished and
    // unified into discovery fragments (breaking change; old
    // reporters get a plain 404 and must not be retried into
    // a crash loop).
    for (const path of [
      "/api/networks/1/active-ips",
      "/api/networks/1/active-macs",
    ]) {
      const getResponse = await app.request(path);
      expect(getResponse.status, path).toBe(404);
      const putResponse = await app.request(path, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pluginId: pluginA }),
      });
      expect(putResponse.status, path).toBe(404);
    }
  });

  it("slots are per project", async () => {
    const other = database.createProject({ name: "other" });
    await put({
      interfaces: [{ ip: "192.168.0.5", route: [] }],
    });
    const view = await (await get(other.id)).json();
    expect(view.interfaces).toEqual([]);
    expect(view.sources).toEqual([]);
  });
});
