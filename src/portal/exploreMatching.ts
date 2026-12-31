import type {
  DiscoveryInterfaceFragment,
  DiscoveryNetworkFragment,
  DiscoveryServiceFragment,
  DiscoveryView,
} from "./apiClient";
import { PROBED_PORT_KINDS } from "./openPorts";
import { deviceName } from "./portalPresentation";
import type {
  PortalDataV2,
  PortalDevice,
  PortalInterface,
  PortalNetwork,
  PortalService,
} from "./types";
import { isIpWithinCidr, parseCidr } from "./validationFormats";

// Ledger matching for the 探索 view (2026-12-22, route
// redesigned 2026-12-23): computed in the portal from the
// scoped ledger data, never stored on the volatile fragments.
// The observation route is a list of device IDs (last = the
// observing device, earlier = jump devices, empty = the
// reporter's own direct observation). A network fragment is
// resolved only when the observing device has an interface
// bound to a ledger network with the same CIDR: the same CIDR
// behind another route can be a different LAN, so a bare CIDR
// match proves nothing, and a direct (empty-route) network
// fragment is never resolved. Interfaces match by IP;
// services match by endpoint (IP + port + protocol) against
// the ledger services reachable at that address. Candidate
// devices are the devices holding an interface with the
// fragment's IP; exactly one candidate is the resolved
// （名寄せ済み） device.

export type ExploreKind = "networks" | "interfaces" | "services";

export interface ExploreCandidate {
  device: PortalDevice;
  /** The candidate's interfaces holding the fragment's IP. */
  interfaces: PortalInterface[];
}

export interface ExploreRow {
  /** Stable identity: kind + reporter + route + key. */
  id: string;
  kind: ExploreKind;
  pluginId: number;
  route: number[];
  network?: DiscoveryNetworkFragment;
  iface?: DiscoveryInterfaceFragment;
  service?: DiscoveryServiceFragment;
  /** Ledger already holds this fragment. */
  registered: boolean;
  candidates: ExploreCandidate[];
  /** The single candidate device, when resolution is unique. */
  resolvedDevice?: PortalDevice;
  /** The ledger network a network fragment resolved to. */
  resolvedNetwork?: PortalNetwork;
  /** The ledger interface a registered interface fragment
   * resolved to (unique candidate, unique interface). */
  resolvedInterface?: PortalInterface;
  /** The ledger service a registered service fragment
   * matched, when exactly one service matches. */
  resolvedService?: PortalService;
  /** Open probed ports (22/80/443) reported for this
   * interface fragment's address by the same reporter through
   * the same route, as service fragments (2026-12-31). */
  openPorts?: number[];
}

export interface ExploreCounts {
  networks: number;
  interfaces: number;
  services: number;
  total: number;
}

function ipSortKey(ip: string): number {
  return ip
    .split(".")
    .reduce((value, octet) => value * 256 + Number(octet), 0);
}

function candidatesForIp(
  data: PortalDataV2,
  ip: string,
): ExploreCandidate[] {
  const byDevice = new Map<string, PortalInterface[]>();
  for (const iface of data.interfaces) {
    if (iface.ip !== ip) {
      continue;
    }
    const list = byDevice.get(iface.deviceId) ?? [];
    list.push(iface);
    byDevice.set(iface.deviceId, list);
  }
  const candidates: ExploreCandidate[] = [];
  for (const [deviceId, interfaces] of byDevice) {
    const device = data.devices.find((item) => item.id === deviceId);
    if (device) {
      candidates.push({ device, interfaces });
    }
  }
  return candidates.sort((a, b) =>
    deviceName(a.device).localeCompare(deviceName(b.device), "ja"),
  );
}

function matchedServices(
  data: PortalDataV2,
  fragment: DiscoveryServiceFragment,
): PortalService[] {
  const interfaceById = new Map(
    data.interfaces.map((iface) => [iface.id, iface]),
  );
  return data.services.filter((service) => {
    if (
      service.port !== fragment.port ||
      service.protocol !== fragment.protocol
    ) {
      // A forward source answers on its own port: the observed
      // endpoint can be the forward side of a ledger service
      // whose own port differs.
      if (
        service.forwardPort === fragment.port &&
        service.forwardIp === fragment.ip
      ) {
        return true;
      }
      return false;
    }
    if (service.forwardIp === fragment.ip && service.forwardPort === fragment.port) {
      return true;
    }
    if (service.interfaceId) {
      return interfaceById.get(service.interfaceId)?.ip === fragment.ip;
    }
    return data.interfaces.some(
      (iface) => iface.deviceId === service.deviceId && iface.ip === fragment.ip,
    );
  });
}

/** Normalize a CIDR to network-address form for comparison. */
function normalizedCidr(cidr: string | null | undefined): string | null {
  if (!cidr) {
    return null;
  }
  const parsed = parseCidr(cidr);
  if (!parsed) {
    return null;
  }
  const value = parsed.networkValue;
  const octets = [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ];
  return `${octets.join(".")}/${parsed.prefix}`;
}

/** The ledger network a network fragment resolves to: a
 * network with the same CIDR that the observing device (the
 * route's last device) is bound to through one of its
 * interfaces. Empty route (reporter direct) never resolves. */
function resolvedNetworkFor(
  data: PortalDataV2,
  fragment: DiscoveryNetworkFragment,
): PortalNetwork | undefined {
  const observerId = fragment.route[fragment.route.length - 1];
  if (observerId === undefined) {
    return undefined;
  }
  const cidr = normalizedCidr(fragment.cidr);
  if (!cidr) {
    return undefined;
  }
  const boundNetworkIds = new Set(
    data.interfaces
      .filter(
        (iface) =>
          iface.deviceId === String(observerId) && iface.networkId !== null,
      )
      .map((iface) => iface.networkId),
  );
  return data.networks.find(
    (network) =>
      boundNetworkIds.has(network.id) &&
      normalizedCidr(network.cidr) === cidr,
  );
}

export function exploreRows(
  data: PortalDataV2,
  discovery: DiscoveryView | null,
): Record<ExploreKind, ExploreRow[]> {
  const rows: Record<ExploreKind, ExploreRow[]> = {
    networks: [],
    interfaces: [],
    services: [],
  };
  if (
    !discovery ||
    !Array.isArray(discovery.networks) ||
    !Array.isArray(discovery.interfaces) ||
    !Array.isArray(discovery.services)
  ) {
    return rows;
  }
  for (const fragment of discovery.networks) {
    const resolvedNetwork = resolvedNetworkFor(data, fragment);
    rows.networks.push({
      id: `networks|${fragment.pluginId}|${fragment.route.join(">")}|${fragment.cidr}`,
      kind: "networks",
      pluginId: fragment.pluginId,
      route: fragment.route,
      network: fragment,
      registered: resolvedNetwork !== undefined,
      candidates: [],
      resolvedNetwork,
    });
  }
  // Open probed ports per interface identity: service
  // fragments from the same reporter through the same route
  // at the same address. A registered device's listen ports
  // (route ends at that device) never attach to an
  // unregistered interface card.
  const openPortsByInterface = new Map<string, Set<number>>();
  for (const fragment of discovery.services) {
    if (
      fragment.protocol !== "tcp" ||
      !(fragment.port in PROBED_PORT_KINDS)
    ) {
      continue;
    }
    const key = `${fragment.pluginId}|${fragment.route.join(">")}|${fragment.ip}`;
    const ports = openPortsByInterface.get(key) ?? new Set<number>();
    ports.add(fragment.port);
    openPortsByInterface.set(key, ports);
  }
  for (const fragment of discovery.interfaces) {
    const candidates = candidatesForIp(data, fragment.ip);
    rows.interfaces.push({
      id: `interfaces|${fragment.pluginId}|${fragment.route.join(">")}|${fragment.ip}`,
      kind: "interfaces",
      pluginId: fragment.pluginId,
      route: fragment.route,
      iface: fragment,
      registered: candidates.length > 0,
      candidates,
      resolvedDevice:
        candidates.length === 1 ? candidates[0].device : undefined,
      resolvedInterface:
        candidates.length === 1 && candidates[0].interfaces.length === 1
          ? candidates[0].interfaces[0]
          : undefined,
      openPorts: [
        ...(openPortsByInterface.get(
          `${fragment.pluginId}|${fragment.route.join(">")}|${fragment.ip}`,
        ) ?? []),
      ].sort((a, b) => a - b),
    });
  }
  for (const fragment of discovery.services) {
    const candidates = candidatesForIp(data, fragment.ip);
    const matched = matchedServices(data, fragment);
    rows.services.push({
      id: `services|${fragment.pluginId}|${fragment.route.join(">")}|${fragment.ip}|${fragment.port}|${fragment.protocol}`,
      kind: "services",
      pluginId: fragment.pluginId,
      route: fragment.route,
      service: fragment,
      registered: matched.length > 0,
      resolvedService: matched.length === 1 ? matched[0] : undefined,
      candidates,
      resolvedDevice:
        candidates.length === 1 ? candidates[0].device : undefined,
    });
  }
  const byUnregisteredThenKey = (
    keyOf: (row: ExploreRow) => [number, number, string],
  ) =>
    (a: ExploreRow, b: ExploreRow) => {
      if (a.registered !== b.registered) {
        return a.registered ? 1 : -1;
      }
      const [aIp, aPort, aRest] = keyOf(a);
      const [bIp, bPort, bRest] = keyOf(b);
      return (
        aIp - bIp ||
        aPort - bPort ||
        aRest.localeCompare(bRest) ||
        a.pluginId - b.pluginId ||
        a.route.join(">").localeCompare(b.route.join(">"))
      );
    };
  rows.networks.sort(
    byUnregisteredThenKey((row) => [
      ipSortKey(row.network!.cidr.split("/")[0]),
      Number(row.network!.cidr.split("/")[1] ?? 0),
      "",
    ]),
  );
  rows.interfaces.sort(
    byUnregisteredThenKey((row) => [ipSortKey(row.iface!.ip), 0, ""]),
  );
  rows.services.sort(
    byUnregisteredThenKey((row) => [
      ipSortKey(row.service!.ip),
      row.service!.port,
      row.service!.protocol,
    ]),
  );
  return rows;
}

/** Unregistered counts for the tab / nav badges. */
export function exploreCounts(
  rows: Record<ExploreKind, ExploreRow[]>,
): ExploreCounts {
  const counts = {
    networks: rows.networks.filter((row) => !row.registered).length,
    interfaces: rows.interfaces.filter((row) => !row.registered).length,
    services: rows.services.filter((row) => !row.registered).length,
  };
  return {
    ...counts,
    total: counts.networks + counts.interfaces + counts.services,
  };
}

/** Ledger device for a route entry, when it still exists. */
export function routeDevice(
  data: PortalDataV2,
  deviceId: number,
): PortalDevice | undefined {
  return data.devices.find((device) => device.id === String(deviceId));
}

/** Management IP of a route device, when designated. */
export function routeDeviceManagementIp(
  data: PortalDataV2,
  deviceId: number,
): string | undefined {
  const device = routeDevice(data, deviceId);
  if (!device?.managementInterfaceId) {
    return undefined;
  }
  return data.interfaces.find(
    (iface) => iface.id === device.managementInterfaceId,
  )?.ip;
}

/** Ledger networks whose CIDR contains the address. */
export function networksContainingIp(data: PortalDataV2, ip: string) {
  return data.networks.filter(
    (network) => network.cidr && isIpWithinCidr(ip, network.cidr),
  );
}
