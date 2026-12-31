import type {
  PortalDevice,
  PortalDeviceInput,
  PortalInterface,
  PortalInterfaceInput,
  PortalProperties,
  PortalRelation,
  PortalRelationInput,
  PortalService,
  PortalServiceInput,
} from "./types";

export function toInterfaceInput(
  iface: PortalInterface,
): PortalInterfaceInput {
  return {
    deviceId: Number(iface.deviceId),
    name: iface.name.trim(),
    kind: iface.kind ?? "physical",
    networkId: iface.networkId === null ? null : Number(iface.networkId),
    ip: iface.ip || null,
    mac: iface.mac || null,
    monitorEnabled: iface.monitorEnabled ?? false,
    properties: iface.properties ?? {},
    instructionProperties: iface.instructionProperties ?? {},
  };
}

export function toDeviceInput(device: PortalDevice): PortalDeviceInput {
  return {
    hostname: device.name.trim(),
    petname: device.petname?.trim() || null,
    properties: device.properties ?? {},
    instructionProperties: device.instructionProperties ?? {},
    category: device.category,
    sshUser: device.ssh?.user || null,
    // Explicitly configured port only: ssh.port defaults to
    // 22, and writing that back would turn "unset" into 22.
    sshPort:
      device.sshPort !== undefined
        ? device.sshPort
        : (device.ssh?.port ?? null),
    sshEnabled: device.sshEnabled ?? true,
    // The split switches only: sending the legacy combined
    // monitorEnabled would set both on the server. Devices
    // carrying only the combined value (demo data) seed both.
    activeEnabled: device.activeEnabled ?? device.monitorEnabled ?? true,
    statusEnabled: device.statusEnabled ?? device.monitorEnabled ?? true,
    adminWebEnabled: device.adminWebEnabled ?? false,
    adminWebScheme: device.adminWebScheme ?? null,
    adminWebPort: device.adminWebPort ?? null,
    adminForwardInterfaceId: device.adminForwardInterfaceId
      ? Number(device.adminForwardInterfaceId)
      : null,
    adminForwardPort: device.adminForwardPort ?? null,
    meterEnabled: device.meterEnabled ?? false,
    description: device.description || null,
    announcement: device.announcement || null,
    iconKey: device.iconKey ?? null,
    sortOrder: device.sortOrder,
    managementInterfaceId: device.managementInterfaceId
      ? Number(device.managementInterfaceId)
      : null,
    jumpDeviceId: device.jumpDeviceId ?? null,
  };
}

export function toRelationInput(
  relation: PortalRelation,
  properties?: PortalProperties,
  instructionProperties?: PortalProperties,
): PortalRelationInput {
  const endpointId = (value: string | null) =>
    value === null ? null : Number(value);
  return {
    fromInterfaceId: endpointId(relation.fromInterfaceId),
    toInterfaceId: endpointId(relation.toInterfaceId),
    fromServiceId: endpointId(relation.fromServiceId),
    toServiceId: endpointId(relation.toServiceId),
    relationName: relation.relationName.trim(),
    fromLabel: relation.fromLabel?.trim() ?? "",
    toLabel: relation.toLabel?.trim() ?? "",
    ...(relation.sortOrder !== undefined
      ? { sortOrder: relation.sortOrder }
      : {}),
    ...(properties !== undefined ? { properties } : {}),
    ...(instructionProperties !== undefined
      ? { instructionProperties }
      : {}),
  };
}

export function toServiceInput(service: PortalService): PortalServiceInput {
  return {
    deviceId: Number(service.deviceId),
    interfaceId:
      service.interfaceId === null ? null : Number(service.interfaceId),
    petname: service.petname,
    description: service.description || null,
    announcement: service.announcement || null,
    properties: service.properties ?? {},
    instructionProperties: service.instructionProperties ?? {},
    port: service.port,
    protocol: service.protocol,
    scheme: service.scheme,
    topPath: service.topPath || null,
    monitorPath: service.monitorPath || null,
    serviceUrl: service.serviceUrl || null,
    sshUsername: service.sshUsername || null,
    forwardInterfaceId: service.forwardInterfaceId
      ? Number(service.forwardInterfaceId)
      : null,
    forwardPort: service.forwardPort ?? null,
    monitorEnabled: service.monitorEnabled ?? false,
    iconKey: service.iconKey,
    sortOrder: service.sortOrder,
  };
}
