import type { EntityKind } from "./managementTypes";
import { serviceName } from "./portalPresentation";
import type { PortalDataV2, PortalProject } from "./types";

// Delete confirmation wording: the target's display name, the
// dependents that block deletion (nothing cascades), and the
// description shown in the confirm dialog. Pure functions over
// the full (unscoped) ledger data.

export type DeleteKind =
  | EntityKind
  | "interface"
  | "relation"
  | "relationName"
  | "project";

export function entityNameFor(
  portalData: PortalDataV2,
  projects: PortalProject[],
  kind: DeleteKind,
  id: string,
): string {
  if (kind === "project") {
    return projects.find((item) => item.id === id)?.name ?? "";
  }
  if (kind === "network") {
    return portalData.networks.find((item) => item.id === id)?.name ?? "";
  }
  if (kind === "device") {
    return portalData.devices.find((item) => item.id === id)?.name ?? "";
  }
  if (kind === "relation") {
    const relation = portalData.relations.find((item) => item.id === id);
    if (!relation) {
      return "";
    }
    const endpointName = (
      deviceId: string | null,
      serviceId: string | null,
    ) =>
      portalData.devices.find((device) => device.id === deviceId)?.name ??
      portalData.services.find((service) => service.id === serviceId)
        ?.petname ??
      "";
    const from = endpointName(relation.fromDeviceId, relation.fromServiceId);
    const to = endpointName(relation.toDeviceId, relation.toServiceId);
    return `${from} → ${to}（${relation.relationName}）`;
  }
  if (kind === "relationName") {
    return portalData.relationNames.find((item) => item.id === id)?.name ?? "";
  }
  const service = portalData.services.find((item) => item.id === id);
  return service ? serviceName(service) : "";
}

/** Dependents that block deletion; nothing cascades. */
export function deleteBlockersFor(
  portalData: PortalDataV2,
  kind: DeleteKind,
  id: string,
): string[] {
  const relationsTouching = (
    interfaceIds: Set<string>,
    serviceIds: Set<string>,
  ) =>
    portalData.relations.filter(
      (r) =>
        (r.fromInterfaceId && interfaceIds.has(r.fromInterfaceId)) ||
        (r.toInterfaceId && interfaceIds.has(r.toInterfaceId)) ||
        (r.fromServiceId && serviceIds.has(r.fromServiceId)) ||
        (r.toServiceId && serviceIds.has(r.toServiceId)),
    ).length;
  const parts: string[] = [];
  if (kind === "device") {
    const ifaces = portalData.interfaces.filter(
      (iface) => iface.deviceId === id,
    );
    const services = portalData.services.filter(
      (service) => service.deviceId === id,
    );
    const relations = relationsTouching(
      new Set(ifaces.map((iface) => iface.id)),
      new Set(services.map((service) => service.id)),
    );
    if (ifaces.length) parts.push(`I/F ${ifaces.length}`);
    if (services.length) parts.push(`サービス ${services.length}`);
    if (relations) parts.push(`関係 ${relations}`);
  } else if (kind === "service") {
    const relations = relationsTouching(new Set(), new Set([id]));
    if (relations) parts.push(`関係 ${relations}`);
  } else if (kind === "interface") {
    const services = portalData.services.filter(
      (service) => service.interfaceId === id,
    ).length;
    const relations = relationsTouching(new Set([id]), new Set());
    if (services) parts.push(`サービス ${services}`);
    if (relations) parts.push(`関係 ${relations}`);
  } else if (kind === "network") {
    const ifaces = portalData.interfaces.filter(
      (iface) => iface.networkId === id,
    ).length;
    if (ifaces) parts.push(`I/F ${ifaces}`);
  } else if (kind === "relationName") {
    const relations = portalData.relations.filter(
      (r) => r.relationNameId === id,
    ).length;
    if (relations) parts.push(`関係 ${relations}`);
  }
  return parts;
}

export function deleteConfirmationDescriptionFor(
  portalData: PortalDataV2,
  projects: PortalProject[],
  kind: DeleteKind,
  id: string,
): string {
  const target = `「${entityNameFor(portalData, projects, kind, id)}」を削除します。`;
  if (kind === "project") {
    return `${target}中のネットワーク・デバイス・サービス・関係もすべて削除されます。この操作は元に戻せません。`;
  }
  const blockers = deleteBlockersFor(portalData, kind, id);
  if (blockers.length > 0) {
    return `${blockers.join("・")} が紐づくため削除できません。先にそちらを削除してください。`;
  }
  return `${target}この操作は元に戻せません。`;
}
