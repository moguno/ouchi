// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";
import { ActiveIpStore } from "../server/activeIps";
import { EventApi, type OutboundEvent } from "../server/eventApi";

const fixtureSeedPath = fileURLToPath(
  new URL("./fixtures/home-lab-seed.sql", import.meta.url),
);

// Fixture: network 2 is おうちLAN 192.168.0.0/24 with interfaces
// holding .19/.11/.12/.21/.222/.32; network 1 has no CIDR.
// Slots are keyed by network + reporting plugin: each source
// replaces only its own list, freshness is per source, and the
// read merges fresh sources only.
describe("volatile active IPs", () => {
  let directory: string;
  let database: PortalDatabase;
  let app: ReturnType<typeof createApp>;
  let nowMs: number;
  let outbound: OutboundEvent[];
  let pluginA: number;
  let pluginB: number;

  const putRaw = (networkId: number, body: unknown) =>
    app.request(`/api/networks/${networkId}/active-ips`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const put = (networkId: number, body: Record<string, unknown>) =>
    putRaw(networkId, { pluginId: pluginA, ...body });
  const get = (networkId: number) =>
    app.request(`/api/networks/${networkId}/active-ips`);

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-active-ips-test-"));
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
      activeIpStore: new ActiveIpStore(() => nowMs),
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
      addresses: [],
    });
  });

  it("404s for a missing network on both PUT and GET", async () => {
    expect((await get(9999)).status).toBe(404);
    expect((await put(9999, { addresses: [] })).status).toBe(404);
  });

  it("rejects a report without pluginId (no anonymous slot)", async () => {
    expect((await putRaw(2, { addresses: [] })).status).toBe(400);
    expect(
      (await putRaw(2, { pluginId: null, addresses: [] })).status,
    ).toBe(400);
  });

  it("PUT answers with the reporter's own slot receipt, GET merges", async () => {
    const response = await put(2, {
      addresses: [
        { ip: "192.168.0.11" },
        { ip: "192.168.0.99", mac: "AA:BB:CC:DD:EE:FF" },
      ],
    });
    expect(response.status).toBe(200);
    // Receipt only: no merged addresses, ttl defaults to 300.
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
      addresses: [
        { ip: "192.168.0.11", assigned: true, sources: [{ pluginId: pluginA }] },
        {
          ip: "192.168.0.99",
          assigned: false,
          sources: [{ pluginId: pluginA, mac: "aa:bb:cc:dd:ee:ff" }],
        },
      ],
    });
  });

  it("keeps sources in separate slots: one report never overwrites another", async () => {
    await put(2, { addresses: [{ ip: "192.168.0.99" }] });
    await putRaw(2, {
      pluginId: pluginB,
      addresses: [{ ip: "192.168.0.98", mac: "aa:bb:cc:dd:ee:98" }],
    });
    let view = await (await get(2)).json();
    expect(view.sources.map((source: { pluginId: number }) => source.pluginId)).toEqual(
      [pluginA, pluginB].sort((a, b) => a - b),
    );
    expect(view.addresses.map((entry: { ip: string }) => entry.ip)).toEqual([
      "192.168.0.99",
      "192.168.0.98",
    ]);
    // A clearing its own slot leaves B's observations standing.
    await put(2, { addresses: [] });
    view = await (await get(2)).json();
    expect(view.addresses).toEqual([
      {
        ip: "192.168.0.98",
        assigned: false,
        sources: [{ pluginId: pluginB, mac: "aa:bb:cc:dd:ee:98" }],
      },
    ]);
    expect(view.sources).toHaveLength(2);
  });

  it("merges the same IP across sources, MAC riding on each source", async () => {
    await put(2, {
      addresses: [{ ip: "192.168.0.99", mac: "aa:bb:cc:dd:ee:01" }],
    });
    await putRaw(2, {
      pluginId: pluginB,
      addresses: [{ ip: "192.168.0.99", mac: "aa:bb:cc:dd:ee:02" }],
    });
    const view = await (await get(2)).json();
    expect(view.addresses).toEqual([
      {
        ip: "192.168.0.99",
        assigned: false,
        sources: [
          { pluginId: pluginA, mac: "aa:bb:cc:dd:ee:01" },
          { pluginId: pluginB, mac: "aa:bb:cc:dd:ee:02" },
        ],
      },
    ]);
    expect(view.addresses[0]).not.toHaveProperty("mac");
  });

  it("judges freshness per source: stale sources list but do not merge", async () => {
    await put(2, { ttlSeconds: 60, addresses: [{ ip: "192.168.0.99" }] });
    nowMs += 30_000;
    await putRaw(2, {
      pluginId: pluginB,
      ttlSeconds: 60,
      addresses: [{ ip: "192.168.0.98" }],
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
    expect(view.addresses.map((entry: { ip: string }) => entry.ip)).toEqual([
      "192.168.0.98",
    ]);
    nowMs += 30_000; // both stale now; nothing is deleted
    view = await (await get(2)).json();
    expect(view.stale).toBe(true);
    expect(view.addresses).toEqual([]);
    expect(view.sources).toHaveLength(2);
    expect(view.sources.every((source: { stale: boolean }) => source.stale)).toBe(
      true,
    );
  });

  it("deduplicates duplicate IPs within a report, first occurrence wins", async () => {
    const response = await put(2, {
      addresses: [
        { ip: "192.168.0.99", mac: "aa:bb:cc:dd:ee:01" },
        { ip: "192.168.0.99", mac: "aa:bb:cc:dd:ee:02" },
        { ip: "192.168.0.99" },
      ],
    });
    expect(response.status).toBe(200);
    expect((await response.json()).count).toBe(1);
    expect((await (await get(2)).json()).addresses).toEqual([
      {
        ip: "192.168.0.99",
        assigned: false,
        sources: [{ pluginId: pluginA, mac: "aa:bb:cc:dd:ee:01" }],
      },
    ]);
  });

  it("rejects unknown fields, bad IP/MAC, IPv6 and bad ttl/pluginId with 400", async () => {
    const cases: unknown[] = [
      { pluginId: pluginA, addresses: [], extra: 1 },
      { pluginId: pluginA, addresses: [{ ip: "192.168.0.99", hostname: "x" }] },
      { pluginId: pluginA, addresses: [{ ip: "999.168.0.1" }] },
      { pluginId: pluginA, addresses: [{ ip: "not-an-ip" }] },
      { pluginId: pluginA, addresses: [{ ip: "::1" }] },
      { pluginId: pluginA, addresses: [{ ip: "192.168.0.99", mac: "aa-bb-cc-dd-ee-ff" }] },
      { pluginId: pluginA, addresses: [{ mac: "aa:bb:cc:dd:ee:ff" }] },
      { pluginId: pluginA, addresses: "192.168.0.99" },
      { pluginId: pluginA },
      { pluginId: pluginA, ttlSeconds: 0, addresses: [] },
      { pluginId: pluginA, ttlSeconds: 1.5, addresses: [] },
      { pluginId: 9999, addresses: [] },
      { pluginId: "1", addresses: [] },
    ];
    for (const body of cases) {
      expect((await putRaw(2, body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it("rejects addresses outside the network CIDR, but not when CIDR is unset", async () => {
    expect(
      (await put(2, { addresses: [{ ip: "10.0.0.5" }] })).status,
    ).toBe(400);
    // Network 1 has no CIDR: no range check.
    const response = await put(1, { addresses: [{ ip: "10.0.0.5" }] });
    expect(response.status).toBe(200);
    expect((await (await get(1)).json()).addresses).toEqual([
      { ip: "10.0.0.5", assigned: false, sources: [{ pluginId: pluginA }] },
    ]);
  });

  it("fires no ledger event and no notice, and stays out of the YAML export", async () => {
    const response = await put(2, {
      addresses: [{ ip: "192.168.0.99", mac: "aa:bb:cc:dd:ee:ff" }],
    });
    expect(response.status).toBe(200);
    expect(outbound).toEqual([]);
    const notices = await (await app.request("/api/notices")).json();
    expect(notices.notices).toEqual([]);
    const exported = await (
      await app.request("/api/export?project=1")
    ).text();
    expect(exported).not.toContain("192.168.0.99");
    expect(exported).not.toContain("active");
  });
});
