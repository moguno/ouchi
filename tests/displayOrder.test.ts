import { describe, expect, it } from "vitest";
import {
  sortDevicesForDisplay,
  sortRelationNamesForDisplay,
  sortServicesForDisplay,
} from "../src/portal/displayOrder";
import { sortNetworksForDisplay } from "../src/portal/networkOrder";
import type {
  PortalDevice,
  PortalNetwork,
  PortalRelationName,
  PortalService,
} from "../src/portal/types";

function network(id: string, name: string, sortOrder?: number): PortalNetwork {
  return { id, name, accent: "#000000", sortOrder };
}

function device(
  id: string,
  name: string,
  sortOrder?: number,
  petname?: string,
): PortalDevice {
  return { id, name, petname, category: "physical", sortOrder };
}

function service(
  id: string,
  subdomain: string,
  sortOrder?: number,
  petname?: string,
): PortalService {
  return {
    id,
    interfaceId: "1",
    subdomain,
    petname,
    scheme: "http",
    port: 80,
    protocol: "tcp",
    topPath: "/",
    monitorPath: "/",
    iconKey: null,
    enabled: true,
    sortOrder,
  };
}

function relationName(
  id: string,
  name: string,
  sortOrder?: number,
): PortalRelationName {
  return {
    id,
    name,
    color: "#000000",
    lineStart: "circle",
    lineEnd: "circle",
    relationCount: 0,
    sortOrder,
  };
}

describe("display order", () => {
  it("sorts by sortOrder, then display name, then id", () => {
    const networks = sortNetworksForDisplay([
      network("3", "gamma", 20),
      network("2", "beta", 10),
      network("1", "alpha", 10),
      network("4", "delta", 30),
    ]);
    expect(networks.map((item) => item.id)).toEqual(["1", "2", "3", "4"]);

    const devices = sortDevicesForDisplay([
      device("9", "host-b", 10, "同じ"),
      device("5", "host-a", 10, "同じ"),
      device("7", "host-c", 5),
    ]);
    // Same sortOrder and same display name fall back to id order.
    expect(devices.map((item) => item.id)).toEqual(["7", "5", "9"]);

    const services = sortServicesForDisplay([
      service("2", "zeta", 10),
      service("1", "alpha", 10, "表示名"),
    ]);
    // Services compare by petname when present.
    expect(services.map((item) => item.id)).toEqual(["2", "1"]);

    const names = sortRelationNamesForDisplay([
      relationName("2", "b", 10),
      relationName("1", "a", 10),
    ]);
    expect(names.map((item) => item.id)).toEqual(["1", "2"]);
  });

  it("falls back to array position when sortOrder is missing", () => {
    const devices = sortDevicesForDisplay([
      device("2", "second"),
      device("1", "first"),
    ]);
    expect(devices.map((item) => item.id)).toEqual(["2", "1"]);
  });
});
