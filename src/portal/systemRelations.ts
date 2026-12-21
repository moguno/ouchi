import type { PortalDataV2, PortalRelation } from "./types";

/**
 * The system relation 「踏み台」 (2026-12-21): derived on the
 * display side from each device's jump-device setting
 * (`jumpDeviceId`), which stays the single source of truth.
 * It is not a ledger relation: it never appears in the
 * management screen or the YAML export, and it cannot be
 * edited. The line runs from the jump device (start) to the
 * target device (arrow), anchored on both devices'
 * management interfaces; when either side has no management
 * interface, no line is drawn.
 */
export const JUMP_RELATION_NAME = "踏み台";
export const JUMP_RELATION_COLOR = "#e07a2f";

/**
 * Display-mode storage key for the system relation. Deliberately
 * not the plain name, so a user relation named 「踏み台」 keeps
 * its own mode and the two filter chips stay independent.
 */
export const JUMP_RELATION_MODE_KEY = "\u0000system:jump";

/** True when any device in the data has a jump device set, so
 * the map's relation filter shows the 「踏み台」 chip. */
export function hasJumpRelation(data: PortalDataV2): boolean {
  const deviceIds = new Set(data.devices.map((device) => device.id));
  return data.devices.some(
    (device) =>
      device.jumpDeviceId !== null &&
      device.jumpDeviceId !== undefined &&
      String(device.jumpDeviceId) !== device.id &&
      deviceIds.has(String(device.jumpDeviceId)),
  );
}

/**
 * The derived jump relations in the same shape as user
 * relations (start = jump device, end = target device), for
 * the places that already consume PortalRelation. Only pairs
 * where both devices have a management interface are returned.
 */
export function jumpSystemRelations(data: PortalDataV2): PortalRelation[] {
  const devicesById = new Map(
    data.devices.map((device) => [device.id, device]),
  );
  const interfacesById = new Map(
    data.interfaces.map((iface) => [iface.id, iface]),
  );
  const managementInterfaceOf = (deviceId: string) => {
    const device = devicesById.get(deviceId);
    if (!device?.managementInterfaceId) {
      return undefined;
    }
    const iface = interfacesById.get(device.managementInterfaceId);
    return iface?.deviceId === deviceId ? iface : undefined;
  };

  const relations: PortalRelation[] = [];
  for (const target of data.devices) {
    if (target.jumpDeviceId === null || target.jumpDeviceId === undefined) {
      continue;
    }
    const jumpDeviceId = String(target.jumpDeviceId);
    if (jumpDeviceId === target.id || !devicesById.has(jumpDeviceId)) {
      continue;
    }
    const fromInterface = managementInterfaceOf(jumpDeviceId);
    const toInterface = managementInterfaceOf(target.id);
    if (!fromInterface || !toInterface) {
      continue;
    }
    relations.push({
      id: `system-jump-${target.id}`,
      relationNameId: "system-jump",
      relationName: JUMP_RELATION_NAME,
      fromDeviceId: jumpDeviceId,
      toDeviceId: target.id,
      fromInterfaceId: fromInterface.id,
      toInterfaceId: toInterface.id,
      fromServiceId: null,
      toServiceId: null,
      fromLabel: "",
      toLabel: "",
      color: JUMP_RELATION_COLOR,
      lineStart: "circle",
      lineEnd: "arrow",
    });
  }
  return relations;
}
