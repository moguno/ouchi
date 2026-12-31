// Selection identity and pure helpers shared by the
// management panes: which device a selection belongs to,
// endpoint labels, deletion blockers, and naming.

import type { PortalDataV2, PortalNetworkInput } from "../types";

export type SelectionKind =
  | "device"
  | "interface"
  | "service"
  | "network"
  | "relation"
  | "relationName";

export interface Selection {
  kind: SelectionKind;
  id: string;
}

export function endpointLabel(
  data: PortalDataV2,
  interfaceId: string | null,
  serviceId: string | null,
): string {
  if (serviceId) {
    return (
      data.services.find((s) => s.id === serviceId)?.petname ??
      serviceId
    );
  }
  const iface = data.interfaces.find((i) => i.id === interfaceId);
  const device = data.devices.find((d) => d.id === iface?.deviceId);
  return iface
    ? `${device?.petname || device?.name || ""} / ${iface.name}`
    : "?";
}

/** Why deleting this row is blocked, mirroring the server:
 * nothing cascades; dependents must be deleted first. */
export function deletionImpact(
  data: PortalDataV2,
  kind: SelectionKind,
  id: string,
): { text: string; blocked: boolean } | undefined {
  const relationsTouching = (
    interfaceIds: Set<string>,
    serviceIds: Set<string>,
  ) =>
    data.relations.filter(
      (r) =>
        (r.fromInterfaceId && interfaceIds.has(r.fromInterfaceId)) ||
        (r.toInterfaceId && interfaceIds.has(r.toInterfaceId)) ||
        (r.fromServiceId && serviceIds.has(r.fromServiceId)) ||
        (r.toServiceId && serviceIds.has(r.toServiceId)),
    ).length;
  const parts: string[] = [];
  if (kind === "device") {
    const ifaces = data.interfaces.filter((i) => i.deviceId === id);
    const services = data.services.filter(
      (sv) => sv.deviceId === id,
    );
    const relations = relationsTouching(
      new Set(ifaces.map((i) => i.id)),
      new Set(services.map((sv) => sv.id)),
    );
    if (ifaces.length) parts.push(`I/F ${ifaces.length}`);
    if (services.length) parts.push(`サービス ${services.length}`);
    if (relations) parts.push(`関係 ${relations}`);
  } else if (kind === "service") {
    const relations = relationsTouching(new Set(), new Set([id]));
    if (relations) parts.push(`関係 ${relations}`);
  } else if (kind === "interface") {
    const services = data.services.filter(
      (sv) => sv.interfaceId === id,
    ).length;
    const relations = relationsTouching(new Set([id]), new Set());
    if (services) parts.push(`サービス ${services}`);
    if (relations) parts.push(`関係 ${relations}`);
  } else if (kind === "network") {
    const ifaces = data.interfaces.filter(
      (i) => i.networkId === id,
    ).length;
    if (ifaces) parts.push(`I/F ${ifaces}`);
  } else if (kind === "relationName") {
    const relations = data.relations.filter(
      (r) => r.relationNameId === id,
    ).length;
    if (relations) parts.push(`関係 ${relations}`);
  }
  if (parts.length === 0) return undefined;
  return {
    text: `${parts.join("・")} が紐づくため削除できません`,
    blocked: true,
  };
}


/** The device a selection belongs to, for the middle pane:
 * a device itself, an interface's device, or a service's
 * owning device (undefined for the other kinds). */
export function ownerDeviceId(
  data: PortalDataV2,
  kind: SelectionKind,
  id: string,
): string | undefined {
  if (kind === "device") return id;
  if (kind === "interface") {
    return data.interfaces.find((iface) => iface.id === id)?.deviceId;
  }
  if (kind === "service") {
    return data.services.find((service) => service.id === id)?.deviceId;
  }
  return undefined;
}

export function toNetworkInput(
  network: PortalDataV2["networks"][number],
): PortalNetworkInput {
  return {
    name: network.name,
    iconKey: network.iconKey ?? null,
    cidr: network.cidr ?? null,
    accent: network.accent,
    description: network.description ?? null,
    properties: network.properties ?? {},
    instructionProperties: network.instructionProperties ?? {},
    dhcpRanges: network.dhcpRanges ?? [],
    sortOrder: network.sortOrder,
  };
}

export function uniqueName(
  base: string,
  taken: string[],
  numericSuffix = false,
): string {
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = numericSuffix
      ? base.replace(/\d+$/, String(n))
      : `${base}-${n}`;
    if (!taken.includes(candidate)) return candidate;
  }
}
