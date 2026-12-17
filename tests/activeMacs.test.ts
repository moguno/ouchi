// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";
import { ActiveMacStore } from "../server/activeMacs";
import { EventApi, type OutboundEvent } from "../server/eventApi";

const fixtureSeedPath = fileURLToPath(
  new URL("./fixtures/home-lab-seed.sql", import.meta.url),
);

// Fixture: network 2 is おうちLAN 192.168.0.0/24; network 1
// has no CIDR. Active MACs are observations (DHCP leases, ARP
// tables), not a liveness check, and stay a separate resource
// from active-ips. Slots are keyed by network + reporting
// plugin: each source replaces only its own list, freshness is
// per source, and the read merges fresh sources only.
describe("volatile active MACs", () => {
  let directory: string;
  let database: PortalDatabase;
  let app: ReturnType<typeof createApp>;
  let nowMs: number;
  let outbound: OutboundEvent[];
  let pluginA: number;
  let pluginB: number;

  const putRaw = (networkId: number, body: unknown) =>
    app.request(`/api/networks/${networkId}/active-macs`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const put = (networkId: number, body: Record<string, unknown>) =>
    putRaw(networkId, { pluginId: pluginA, ...body });
  const get = (networkId: number) =>
    app.request(`/api/networks/${networkId}/active-macs`);

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-active-macs-test-"));
    database = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: join(directory, "ledger.sqlite"),
    });
    pluginA = database.listPlugins()[0].id;
    pluginB = database.createPlugin(9999).id;
    nowMs = Date.parse("2026-12-17T00:00:00.000Z");
    outbound = [];
    const eventApi = new EventApi();
    eventApi.onOutbound((event) => outbound.push(event));
    app = createApp(database, {
      eventApi,
      activeMacStore: new ActiveMacStore(() => nowMs),
    });
  });

  afterEach(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it("GET before any report is 200 with updatedAt null and no sources", async () => {
    const response = await get(2);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      networkId: 2,
      updatedAt: null,
      stale: true,
      sources: [],
      entries: [],
    });
  });

  it("404s for a missing network on both PUT and GET", async () => {
    expect((await get(9999)).status).toBe(404);
    expect((await put(9999, { entries: [] })).status).toBe(404);
  });

  it("rejects a report without pluginId (no anonymous slot)", async () => {
    expect((await putRaw(2, { entries: [] })).status).toBe(400);
    expect(
      (await putRaw(2, { pluginId: null, entries: [] })).status,
    ).toBe(400);
  });

  it("PUT answers with the reporter's own slot receipt, GET merges", async () => {
    const response = await put(2, {
      entries: [
        {
          mac: "B8-27-EB-12-34-56",
          ip: "192.168.0.99",
          hostname: "raspberrypi",
        },
        { mac: "AA:BB:CC:DD:EE:FF" },
      ],
    });
    expect(response.status).toBe(200);
    // Receipt only: no merged entries, ttl defaults to 300.
    expect(await response.json()).toEqual({
      networkId: 2,
      pluginId: pluginA,
      updatedAt: "2026-12-17T00:00:00.000Z",
      ttlSeconds: 300,
      count: 2,
    });
    const view = await (await get(2)).json();
    expect(view).toEqual({
      networkId: 2,
      updatedAt: "2026-12-17T00:00:00.000Z",
      stale: false,
      sources: [
        {
          pluginId: pluginA,
          updatedAt: "2026-12-17T00:00:00.000Z",
          ttlSeconds: 300,
          stale: false,
          count: 2,
        },
      ],
      entries: [
        {
          mac: "b8:27:eb:12:34:56",
          ip: "192.168.0.99",
          sources: [{ pluginId: pluginA, hostname: "raspberrypi" }],
        },
        {
          mac: "aa:bb:cc:dd:ee:ff",
          sources: [{ pluginId: pluginA }],
        },
      ],
    });
    // No assigned flag and no vendor name in the API.
    expect(view.entries[0]).not.toHaveProperty("assigned");
    expect(view.entries[0]).not.toHaveProperty("vendor");
  });

  it("keeps the same MAC with several IPs, deduplicates per (mac, ip)", async () => {
    const response = await put(2, {
      entries: [
        { mac: "aa:bb:cc:dd:ee:01", ip: "192.168.0.99", hostname: "first" },
        { mac: "AA-BB-CC-DD-EE-01", ip: "192.168.0.99", hostname: "second" },
        { mac: "aa:bb:cc:dd:ee:01", ip: "192.168.0.98" },
        { mac: "aa:bb:cc:dd:ee:01" },
        { mac: "aa:bb:cc:dd:ee:01", hostname: "" },
      ],
    });
    expect(response.status).toBe(200);
    expect((await response.json()).count).toBe(3);
    expect((await (await get(2)).json()).entries).toEqual([
      {
        mac: "aa:bb:cc:dd:ee:01",
        ip: "192.168.0.99",
        sources: [{ pluginId: pluginA, hostname: "first" }],
      },
      {
        mac: "aa:bb:cc:dd:ee:01",
        ip: "192.168.0.98",
        sources: [{ pluginId: pluginA }],
      },
      {
        mac: "aa:bb:cc:dd:ee:01",
        sources: [{ pluginId: pluginA }],
      },
    ]);
  });

  it("keeps sources in separate slots and merges the same (mac, ip)", async () => {
    await put(2, {
      entries: [
        { mac: "aa:bb:cc:dd:ee:01", ip: "192.168.0.99", hostname: "from-a" },
      ],
    });
    await putRaw(2, {
      pluginId: pluginB,
      entries: [
        { mac: "aa:bb:cc:dd:ee:01", ip: "192.168.0.99", hostname: "from-b" },
        { mac: "aa:bb:cc:dd:ee:02", ip: "192.168.0.98" },
      ],
    });
    let view = await (await get(2)).json();
    expect(view.sources.map((source: { pluginId: number }) => source.pluginId)).toEqual(
      [pluginA, pluginB].sort((a, b) => a - b),
    );
    expect(view.entries).toEqual([
      {
        mac: "aa:bb:cc:dd:ee:01",
        ip: "192.168.0.99",
        sources: [
          { pluginId: pluginA, hostname: "from-a" },
          { pluginId: pluginB, hostname: "from-b" },
        ],
      },
      {
        mac: "aa:bb:cc:dd:ee:02",
        ip: "192.168.0.98",
        sources: [{ pluginId: pluginB }],
      },
    ]);
    // A clearing its own slot leaves B's observations standing.
    await put(2, { entries: [] });
    view = await (await get(2)).json();
    expect(view.entries).toHaveLength(2);
    expect(view.entries[0].sources).toEqual([
      { pluginId: pluginB, hostname: "from-b" },
    ]);
    expect(view.sources).toHaveLength(2);
  });

  it("judges freshness per source: stale sources list but do not merge", async () => {
    await put(2, {
      ttlSeconds: 60,
      entries: [{ mac: "aa:bb:cc:dd:ee:01", ip: "192.168.0.99" }],
    });
    nowMs += 30_000;
    await putRaw(2, {
      pluginId: pluginB,
      ttlSeconds: 60,
      entries: [{ mac: "aa:bb:cc:dd:ee:02", ip: "192.168.0.98" }],
    });
    nowMs += 31_000; // A is 61s old (stale), B is 31s old (fresh)
    let view = await (await get(2)).json();
    expect(view.stale).toBe(false);
    expect(view.updatedAt).toBe("2026-12-17T00:00:30.000Z");
    expect(
      view.sources.map(
        (source: { pluginId: number; stale: boolean }) =>
          [source.pluginId, source.stale] as const,
      ),
    ).toEqual([
      [pluginA, true],
      [pluginB, false],
    ]);
    expect(view.entries.map((entry: { mac: string }) => entry.mac)).toEqual([
      "aa:bb:cc:dd:ee:02",
    ]);
    nowMs += 30_000; // both stale now; nothing is deleted
    view = await (await get(2)).json();
    expect(view.stale).toBe(true);
    expect(view.entries).toEqual([]);
    expect(view.sources).toHaveLength(2);
    expect(view.sources.every((source: { stale: boolean }) => source.stale)).toBe(
      true,
    );
  });

  it("rejects unknown fields, bad MAC/IP/hostname and bad ttl/pluginId with 400", async () => {
    const cases: unknown[] = [
      { pluginId: pluginA, entries: [], extra: 1 },
      { pluginId: pluginA, entries: [{ mac: "aa:bb:cc:dd:ee:ff", vendor: "x" }] },
      { pluginId: pluginA, entries: [{ ip: "192.168.0.99" }] },
      { pluginId: pluginA, entries: [{ mac: "aa:bb:cc:dd:ee" }] },
      { pluginId: pluginA, entries: [{ mac: "aabb.ccdd.eeff" }] },
      { pluginId: pluginA, entries: [{ mac: "aa:bb-cc:dd-ee:ff" }] },
      { pluginId: pluginA, entries: [{ mac: "gg:bb:cc:dd:ee:ff" }] },
      { pluginId: pluginA, entries: [{ mac: "aa:bb:cc:dd:ee:ff", ip: "999.168.0.1" }] },
      { pluginId: pluginA, entries: [{ mac: "aa:bb:cc:dd:ee:ff", ip: "::1" }] },
      { pluginId: pluginA, entries: [{ mac: "aa:bb:cc:dd:ee:ff", hostname: "a".repeat(256) }] },
      { pluginId: pluginA, entries: [{ mac: "aa:bb:cc:dd:ee:ff", hostname: "bad\nname" }] },
      { pluginId: pluginA, entries: [{ mac: "aa:bb:cc:dd:ee:ff", hostname: 42 }] },
      { pluginId: pluginA, entries: "aa:bb:cc:dd:ee:ff" },
      { pluginId: pluginA },
      { pluginId: pluginA, ttlSeconds: 0, entries: [] },
      { pluginId: pluginA, ttlSeconds: 1.5, entries: [] },
      { pluginId: 9999, entries: [] },
      { pluginId: "1", entries: [] },
    ];
    for (const body of cases) {
      expect((await putRaw(2, body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it("rejects IPs outside the network CIDR, but not when CIDR is unset", async () => {
    expect(
      (
        await put(2, {
          entries: [{ mac: "aa:bb:cc:dd:ee:ff", ip: "10.0.0.5" }],
        })
      ).status,
    ).toBe(400);
    // Network 1 has no CIDR: no range check. No IP at all is
    // also fine on a CIDR network.
    const response = await put(1, {
      entries: [{ mac: "aa:bb:cc:dd:ee:ff", ip: "10.0.0.5" }],
    });
    expect(response.status).toBe(200);
    expect(
      (await put(2, { entries: [{ mac: "aa:bb:cc:dd:ee:ff" }] })).status,
    ).toBe(200);
  });

  it("fires no ledger event and no notice, and stays out of the YAML export", async () => {
    const response = await put(2, {
      entries: [
        { mac: "aa:bb:cc:dd:ee:ff", ip: "192.168.0.99", hostname: "lease-host" },
      ],
    });
    expect(response.status).toBe(200);
    expect(outbound).toEqual([]);
    const notices = await (await app.request("/api/notices")).json();
    expect(notices.notices).toEqual([]);
    const exported = await (
      await app.request("/api/export?project=1")
    ).text();
    expect(exported).not.toContain("aa:bb:cc:dd:ee:ff");
    expect(exported).not.toContain("lease-host");
    expect(exported).not.toContain("active");
  });
});
