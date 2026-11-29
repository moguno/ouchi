import { describe, expect, it } from "vitest";
import {
  ipamCells,
  ipamCrumbs,
  ipamInitialLevel,
  ipamRange,
  ipamUsedInCell,
  summarizeIpam,
} from "../src/portal/ipam";
import { validateDhcpRangesPayload } from "../src/portal/validation";
import type { PortalDataV2 } from "../src/portal/types";

const data: PortalDataV2 = {
  version: 2,
  networks: [
    {
      id: "n1",
      name: "おうちLAN",
      cidr: "192.168.0.0/24",
      accent: "#5a54c4",
      dhcpRanges: [{ start: "192.168.0.201", end: "192.168.0.254" }],
    },
    { id: "n2", name: "別ネット", cidr: "10.0.0.0/24", accent: "#4ba755" },
  ],
  devices: [
    { id: "d1", name: "fortigate", category: "network" },
    { id: "d2", name: "proxmox1", petname: "pve1", category: "physical" },
  ],
  interfaces: [
    { id: "i1", deviceId: "d1", name: "lan", networkId: "n1", ip: "192.168.0.1" },
    { id: "i2", deviceId: "d2", name: "eth0", networkId: "n1", ip: "192.168.0.11" },
    { id: "i3", deviceId: "d2", name: "eth1", networkId: "n2", ip: "10.0.0.5" },
    { id: "i4", deviceId: "d1", name: "wan", networkId: "n1", ip: "" },
  ],
  relationNames: [],
  relations: [],
  services: [],
  settings: { domain: "ouchi.local", title: "テスト" },
};

describe("ipamRange", () => {
  it("computes the usable span of a /24", () => {
    const range = ipamRange("192.168.0.0/24");
    expect(range?.prefix).toBe(24);
    expect(range?.usableCount).toBe(254);
    expect(range && range.lastUsable - range.firstUsable).toBe(253);
  });

  it("keeps every address usable for /31 and /32", () => {
    expect(ipamRange("192.168.0.0/31")?.usableCount).toBe(2);
    expect(ipamRange("192.168.0.7/32")?.usableCount).toBe(1);
  });

  it("rejects invalid CIDRs", () => {
    expect(ipamRange("192.168.0.0")).toBeUndefined();
    expect(ipamRange("2001:db8::/64")).toBeUndefined();
  });
});

describe("summarizeIpam", () => {
  it("counts used, DHCP-reserved and free addresses", () => {
    const summary = summarizeIpam(data.networks[0], data);
    expect(summary?.usedCount).toBe(2);
    expect(summary?.reservedCount).toBe(54);
    expect(summary?.freeCount).toBe(254 - 2 - 54);
    expect(summary?.usagePercent).toBe(0.8);
  });

  it("lists used addresses with their devices and compresses free ranges", () => {
    const summary = summarizeIpam(data.networks[0], data);
    expect(summary?.used.map((entry) => entry.ipText)).toEqual([
      "192.168.0.1",
      "192.168.0.11",
    ]);
    expect(summary?.used[1].deviceName).toBe("pve1");
    expect(summary?.used.map((entry) => entry.category)).toEqual([
      "network",
      "physical",
    ]);
    expect(
      summary?.freeRanges.map((free) => [free.start, free.end, free.count]),
    ).toEqual([
      [summary!.range.networkValue + 2, summary!.range.networkValue + 10, 9],
      [summary!.range.networkValue + 12, summary!.range.networkValue + 200, 189],
    ]);
  });

  it("returns undefined without a CIDR", () => {
    expect(
      summarizeIpam({ id: "n9", name: "x", accent: "#000000" }, data),
    ).toBeUndefined();
  });
});

describe("ipamCells", () => {
  it("marks network and broadcast as edge cells in a /24 view", () => {
    const summary = summarizeIpam(data.networks[0], data)!;
    const cells = ipamCells(summary, 24, summary.range.networkValue);
    expect(cells[0].state).toBe("edge");
    expect(cells[255].state).toBe("edge");
    expect(cells[1].state).toBe("used");
    expect(cells[201].state).toBe("reserved");
    expect(cells[2].state).toBe("free");
  });

  it("keeps out-of-range cells as position-preserving gaps for a /25", () => {
    const network = {
      id: "n25",
      name: "半分",
      cidr: "192.168.0.128/25",
      accent: "#000000",
    };
    const summary = summarizeIpam(network, { ...data, networks: [network] })!;
    const cells = ipamCells(summary, 24, summary.range.networkValue);
    expect(cells[0].state).toBe("gap");
    expect(cells[127].state).toBe("gap");
    expect(cells[128].state).toBe("edge");
    expect(cells[255].state).toBe("edge");
    expect(cells[129].state).toBe("free");
  });

  it("treats the far /24 edges as ordinary addresses inside a /23", () => {
    const network = {
      id: "n23",
      name: "広い",
      cidr: "192.168.0.0/23",
      accent: "#000000",
    };
    const summary = summarizeIpam(network, { ...data, networks: [network] })!;
    const first = ipamCells(summary, 24, summary.range.networkValue);
    expect(first[0].state).toBe("edge");
    expect(first[255].state).toBe("free");
    const second = ipamCells(
      summary,
      24,
      summary.range.networkValue + 256,
    );
    expect(second[0].state).toBe("free");
    expect(second[255].state).toBe("edge");
  });

  it("aggregates block cells and flags blocks outside the network", () => {
    const summary = summarizeIpam(data.networks[0], data)!;
    const cells = ipamCells(summary, 16, summary.range.networkValue);
    const home = cells.find((cell) => cell.octet === 0);
    expect(home?.usedCount).toBe(2);
    expect(home?.outside).toBe(false);
    const neighbour = cells.find((cell) => cell.octet === 1);
    expect(neighbour?.outside).toBe(true);
  });

  it("aggregates /8 blocks at the /0 level", () => {
    const summary = summarizeIpam(data.networks[0], data)!;
    const cells = ipamCells(summary, 0, 0);
    const home = cells.find((cell) => cell.octet === 192);
    expect(home?.usedCount).toBe(2);
    expect(home?.outside).toBe(false);
    expect(cells.find((cell) => cell.octet === 10)?.outside).toBe(true);
    expect(ipamUsedInCell(summary, 0, home!.start).map((e) => e.ipText)).toEqual(
      ["192.168.0.1", "192.168.0.11"],
    );
    expect(ipamUsedInCell(summary, 16, summary.range.networkValue)).toHaveLength(
      2,
    );
  });
});

describe("ipamCrumbs and ipamInitialLevel", () => {
  it("builds the fixed /0, /8, /16, /24 breadcrumb", () => {
    const focus = ipamRange("192.168.0.0/24")!.networkValue + 5;
    expect(ipamCrumbs(focus).map((crumb) => crumb.label)).toEqual([
      "0.0.0.0/0",
      "192.0.0.0/8",
      "192.168.0.0/16",
      "192.168.0.0/24",
    ]);
  });

  it("opens at the fixed level at or above the prefix", () => {
    expect(ipamInitialLevel(0)).toBe(0);
    expect(ipamInitialLevel(3)).toBe(0);
    expect(ipamInitialLevel(7)).toBe(0);
    expect(ipamInitialLevel(8)).toBe(8);
    expect(ipamInitialLevel(9)).toBe(8);
    expect(ipamInitialLevel(12)).toBe(8);
    expect(ipamInitialLevel(16)).toBe(16);
    expect(ipamInitialLevel(17)).toBe(16);
    expect(ipamInitialLevel(20)).toBe(16);
    expect(ipamInitialLevel(24)).toBe(24);
    expect(ipamInitialLevel(25)).toBe(24);
  });
});

describe("validateDhcpRangesPayload", () => {
  const cidr = "192.168.0.0/24";

  it("accepts valid ranges inside the CIDR", () => {
    expect(
      validateDhcpRangesPayload(
        [{ start: "192.168.0.201", end: "192.168.0.254" }],
        cidr,
      ),
    ).toEqual([]);
    expect(validateDhcpRangesPayload([], cidr)).toEqual([]);
  });

  it("rejects malformed, reversed, overlapping and out-of-CIDR ranges", () => {
    expect(
      validateDhcpRangesPayload(
        [{ start: "192.168.0.300", end: "192.168.0.254" }],
        cidr,
      ).length,
    ).toBeGreaterThan(0);
    expect(
      validateDhcpRangesPayload(
        [{ start: "192.168.0.200", end: "192.168.0.100" }],
        cidr,
      ).length,
    ).toBeGreaterThan(0);
    expect(
      validateDhcpRangesPayload(
        [
          { start: "192.168.0.100", end: "192.168.0.150" },
          { start: "192.168.0.140", end: "192.168.0.160" },
        ],
        cidr,
      ).length,
    ).toBeGreaterThan(0);
    expect(
      validateDhcpRangesPayload(
        [{ start: "192.168.1.10", end: "192.168.1.20" }],
        cidr,
      ).length,
    ).toBeGreaterThan(0);
    expect(validateDhcpRangesPayload("nope", cidr).length).toBeGreaterThan(0);
  });
});
