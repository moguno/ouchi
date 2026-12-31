import type {
  PortalApiDevice,
  PortalApiInterface,
  PortalApiNetwork,
  PortalApiProject,
  PortalApiRelation,
  PortalApiRelationName,
  PortalApiService,
  PortalLineEndpointShape,
  PortalProperties,
  PortalInterfaceKind,
  PortalServiceProtocol,
} from "../src/portal/types";
import { PORTAL_INTERFACE_KINDS } from "../src/portal/types";
import { normalizeServiceIconReference } from "../src/portal/iconCatalog";
import { buildMonitorUrl, buildServiceUrl } from "../src/portal/urls";
import { normalizeProperties } from "../src/portal/validation";

export type ProjectRow = {
  id: number;
  name: string;
  title: string;
  color: string;
  properties: string;
  plugin_properties: string | null;
  instruction_properties: string | null;
};

export type NetworkRow = {
  id: number;
  project_id: number;
  name: string;
  icon_key: string | null;
  cidr: string | null;
  accent: string;
  description: string | null;
  properties: string;
  plugin_properties: string | null;
  instruction_properties: string | null;
  dhcp_ranges: string;
  sort_order: number;
};

export type DeviceRow = {
  id: number;
  project_id: number;
  hostname: string;
  petname: string | null;
  category: PortalApiDevice["category"];
  ssh_user: string | null;
  ssh_port: number | null;
  ssh_enabled: number;
  monitor_enabled: number;
  active_enabled: number;
  status_enabled: number;
  admin_web_enabled: number;
  admin_web_scheme: string | null;
  admin_web_port: number | null;
  meter_enabled: number;
  description: string | null;
  announcement: string | null;
  icon_key: string | null;
  properties: string;
  plugin_properties: string | null;
  instruction_properties: string | null;
  sort_order: number;
  management_interface_id: number | null;
  jump_device_id: number | null;
  admin_forward_interface_id: number | null;
  admin_forward_port: number | null;
};

export type InterfaceRow = {
  id: number;
  project_id: number;
  device_id: number;
  name: string;
  kind: string;
  network_id: number | null;
  ip: string | null;
  mac: string | null;
  monitor_enabled: number;
  properties: string;
  plugin_properties: string | null;
  instruction_properties: string | null;
};

export type ServiceRow = {
  id: number;
  project_id: number;
  device_id: number;
  interface_id: number | null;
  petname: string | null;
  description: string | null;
  announcement: string | null;
  port: number;
  protocol: PortalApiService["protocol"];
  scheme: PortalApiService["scheme"];
  top_path: string | null;
  monitor_path: string | null;
  service_url: string | null;
  ssh_username: string | null;
  forward_interface_id: number | null;
  forward_port: number | null;
  forward_ip: string | null;
  icon_key: string | null;
  favicon_url: string | null;
  ip: string | null;
  management_ip: string | null;
  monitor_enabled: number;
  properties: string;
  plugin_properties: string | null;
  instruction_properties: string | null;
  sort_order: number;
};

export type RelationRow = {
  id: number;
  project_id: number;
  relation_name_id: number;
  relation_name: string;
  line_start: PortalLineEndpointShape;
  line_end: PortalLineEndpointShape;
  from_device_id: number | null;
  to_device_id: number | null;
  from_interface_id: number | null;
  to_interface_id: number | null;
  from_interface_name: string | null;
  to_interface_name: string | null;
  from_service_id: number | null;
  to_service_id: number | null;
  from_service_name: string | null;
  to_service_name: string | null;
  from_label: string;
  to_label: string;
  properties: string;
  plugin_properties: string | null;
  instruction_properties: string | null;
  sort_order: number;
  color: string;
};

export type RelationNameRow = {
  id: number;
  project_id: number;
  name: string;
  color: string;
  line_start: PortalLineEndpointShape;
  line_end: PortalLineEndpointShape;
  relation_count: number;
  sort_order: number;
};

export function asNumber(value: number | bigint): number {
  return typeof value === "bigint" ? Number(value) : value;
}

export function nullableText(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

export function parseProperties(value: string | null): PortalProperties {
  if (!value) {
    return {};
  }
  try {
    return normalizeProperties(JSON.parse(value) as unknown);
  } catch {
    return {};
  }
}

export function serializeProperties(value: unknown): string {
  return JSON.stringify(normalizeProperties(value));
}

export function parseDhcpRanges(
  value: string | null,
): PortalApiNetwork["dhcpRanges"] {
  if (!value) {
    return [];
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.flatMap((item) => {
      if (
        item !== null &&
        typeof item === "object" &&
        typeof (item as { start?: unknown }).start === "string" &&
        typeof (item as { end?: unknown }).end === "string"
      ) {
        return [
          {
            start: (item as { start: string }).start,
            end: (item as { end: string }).end,
          },
        ];
      }
      return [];
    });
  } catch {
    return [];
  }
}

export function serializeDhcpRanges(
  value: PortalApiNetwork["dhcpRanges"],
): string {
  return JSON.stringify(value.map(({ start, end }) => ({ start, end })));
}

export function toApiProject(row: ProjectRow): PortalApiProject {
  return {
    id: asNumber(row.id),
    name: row.name,
    title: row.title,
    color: row.color,
    properties: parseProperties(row.properties),
    pluginProperties: parseProperties(row.plugin_properties),
    instructionProperties: parseProperties(row.instruction_properties),
  };
}

export function toApiNetwork(row: NetworkRow): PortalApiNetwork {
  return {
    id: asNumber(row.id),
    projectId: asNumber(row.project_id),
    name: row.name,
    iconKey: normalizeServiceIconReference(row.icon_key),
    cidr: row.cidr,
    accent: row.accent,
    description: row.description,
    properties: parseProperties(row.properties),
    pluginProperties: parseProperties(row.plugin_properties),
    instructionProperties: parseProperties(row.instruction_properties),
    dhcpRanges: parseDhcpRanges(row.dhcp_ranges),
    sortOrder: asNumber(row.sort_order),
  };
}

export function toApiInterface(row: InterfaceRow): PortalApiInterface {
  return {
    id: asNumber(row.id),
    projectId: asNumber(row.project_id),
    deviceId: asNumber(row.device_id),
    name: row.name,
    kind: PORTAL_INTERFACE_KINDS.includes(
      row.kind as PortalInterfaceKind,
    )
      ? (row.kind as PortalInterfaceKind)
      : "physical",
    networkId: row.network_id === null ? null : asNumber(row.network_id),
    ip: row.ip,
    mac: row.mac,
    monitorEnabled: Boolean(row.monitor_enabled),
    properties: parseProperties(row.properties),
    pluginProperties: parseProperties(row.plugin_properties),
    instructionProperties: parseProperties(row.instruction_properties),
  };
}

export function toApiDevice(
  row: DeviceRow,
  interfaces: PortalApiInterface[],
): PortalApiDevice {
  const managementInterfaceId =
    row.management_interface_id === null
      ? null
      : asNumber(row.management_interface_id);
  return {
    id: asNumber(row.id),
    projectId: asNumber(row.project_id),
    hostname: row.hostname,
    petname: row.petname,
    category: row.category,
    sshUser: row.ssh_user,
    sshPort: row.ssh_port === null ? null : asNumber(row.ssh_port),
    sshEnabled: Boolean(row.ssh_enabled),
    // The legacy combined switch reads as the OR of the two
    // split switches (061); the stored monitor_enabled column
    // is kept at the same OR on write.
    monitorEnabled:
      Boolean(row.active_enabled) || Boolean(row.status_enabled),
    activeEnabled: Boolean(row.active_enabled),
    statusEnabled: Boolean(row.status_enabled),
    adminWebEnabled: Boolean(row.admin_web_enabled),
    adminWebScheme:
      row.admin_web_scheme === "http" || row.admin_web_scheme === "https"
        ? row.admin_web_scheme
        : null,
    adminWebPort:
      row.admin_web_port === null ? null : asNumber(row.admin_web_port),
    meterEnabled: Boolean(row.meter_enabled),
    description: row.description,
    announcement: row.announcement ?? null,
    iconKey: normalizeServiceIconReference(row.icon_key),
    properties: parseProperties(row.properties),
    pluginProperties: parseProperties(row.plugin_properties),
    instructionProperties: parseProperties(row.instruction_properties),
    sortOrder: asNumber(row.sort_order),
    managementInterfaceId,
    jumpDeviceId:
      row.jump_device_id === null ? null : asNumber(row.jump_device_id),
    adminForwardInterfaceId:
      row.admin_forward_interface_id === null
        ? null
        : asNumber(row.admin_forward_interface_id),
    adminForwardPort:
      row.admin_forward_port === null
        ? null
        : asNumber(row.admin_forward_port),
    interfaces,
  };
}

export function toApiService(row: ServiceRow): PortalApiService {
  const base = {
    scheme: row.scheme,
    port: row.port,
    topPath: row.top_path ?? "",
    monitorPath: row.monitor_path ?? "",
    serviceUrl: row.service_url ?? "",
    sshUsername: row.ssh_username ?? "",
    forwardPort:
      row.forward_port === null ? null : asNumber(row.forward_port),
    forwardIp: row.forward_ip,
    deviceId: asNumber(row.device_id),
    interfaceId:
      row.interface_id === null ? null : asNumber(row.interface_id),
  };
  return {
    id: asNumber(row.id),
    projectId: asNumber(row.project_id),
    deviceId: asNumber(row.device_id),
    interfaceId:
      row.interface_id === null ? null : asNumber(row.interface_id),
    petname: row.petname ?? "",
    description: row.description,
    announcement: row.announcement ?? null,
    properties: parseProperties(row.properties),
    pluginProperties: parseProperties(row.plugin_properties),
    instructionProperties: parseProperties(row.instruction_properties),
    port: row.port,
    protocol: row.protocol,
    scheme: row.scheme,
    topPath: row.top_path,
    monitorPath: row.monitor_path,
    serviceUrl: row.service_url,
    sshUsername: row.ssh_username,
    forwardInterfaceId:
      row.forward_interface_id === null
        ? null
        : asNumber(row.forward_interface_id),
    forwardPort:
      row.forward_port === null ? null : asNumber(row.forward_port),
    forwardIp: row.forward_ip,
    iconKey: normalizeServiceIconReference(row.icon_key, row.favicon_url),
    monitorEnabled: Boolean(row.monitor_enabled),
    sortOrder: asNumber(row.sort_order),
    url: buildServiceUrl(base, {
      ip: row.ip ?? "",
      managementIp: row.management_ip,
    }),
    monitorUrl: buildMonitorUrl(base, {
      ip: row.ip ?? "",
      managementIp: row.management_ip,
    }),
  };
}

export function nullableNumber(value: number | bigint | null): number | null {
  return value === null ? null : asNumber(value);
}

export function toApiRelation(row: RelationRow): PortalApiRelation {
  return {
    id: asNumber(row.id),
    projectId: asNumber(row.project_id),
    relationNameId: asNumber(row.relation_name_id),
    relationName: row.relation_name,
    fromDeviceId: asNumber(row.from_device_id!),
    toDeviceId: asNumber(row.to_device_id!),
    fromInterfaceId: nullableNumber(row.from_interface_id),
    toInterfaceId: nullableNumber(row.to_interface_id),
    fromInterfaceName: row.from_interface_name,
    toInterfaceName: row.to_interface_name,
    fromServiceId: nullableNumber(row.from_service_id),
    toServiceId: nullableNumber(row.to_service_id),
    fromServiceName: row.from_service_name,
    toServiceName: row.to_service_name,
    fromLabel: row.from_label,
    toLabel: row.to_label,
    properties: parseProperties(row.properties),
    pluginProperties: parseProperties(row.plugin_properties),
    instructionProperties: parseProperties(row.instruction_properties),
    sortOrder: asNumber(row.sort_order),
    color: row.color,
    lineStart: row.line_start,
    lineEnd: row.line_end,
  };
}

export function toApiRelationName(row: RelationNameRow): PortalApiRelationName {
  return {
    id: asNumber(row.id),
    projectId: asNumber(row.project_id),
    name: row.name,
    color: row.color,
    lineStart: row.line_start,
    lineEnd: row.line_end,
    relationCount: asNumber(row.relation_count),
    sortOrder: asNumber(row.sort_order),
  };
}

export const RELATION_SELECT = `
  SELECT r.id, r.project_id, n.id AS relation_name_id, n.name AS relation_name,
         n.color, n.line_start, n.line_end,
         COALESCE(fi.device_id, fs.device_id) AS from_device_id,
         COALESCE(ti.device_id, ts.device_id) AS to_device_id,
         r.from_interface_id, r.to_interface_id,
         fi.name AS from_interface_name, ti.name AS to_interface_name,
         r.from_service_id, r.to_service_id,
         fs.petname AS from_service_name,
         ts.petname AS to_service_name,
         r.from_label, r.to_label, r.properties, r.plugin_properties, r.instruction_properties, r.sort_order
  FROM relations r
  JOIN relation_names n ON n.id = r.relation_name_id
  LEFT JOIN interfaces fi ON fi.id = r.from_interface_id
  LEFT JOIN interfaces ti ON ti.id = r.to_interface_id
  LEFT JOIN services fs ON fs.id = r.from_service_id
  LEFT JOIN services ts ON ts.id = r.to_service_id
`;

export const RELATION_NAME_SELECT = `
  SELECT n.id, n.project_id, n.name, n.color, n.line_start, n.line_end,
         COUNT(r.id) AS relation_count, n.sort_order
  FROM relation_names n
  LEFT JOIN relations r ON r.relation_name_id = n.id
`;
