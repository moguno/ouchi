import type { DatabaseSync } from "node:sqlite";
import { stringify } from "yaml";
import { normalizeServiceIconReference } from "../src/portal/iconCatalog";
import { normalizeAnnouncement } from "../src/portal/announcement";
import { resolveDeviceMonitorSwitches } from "../src/portal/types";
import type {
  PortalDeviceInput,
  PortalLineEndpointShape,
  PortalProperties,
  PortalServiceInput,
  PortalInterfaceKind,
} from "../src/portal/types";
import { LEDGER_FORMAT } from "./ledgerTypes";
import type {
  LedgerDocument,
  LedgerImportCounts,
  LedgerInterface,
  LedgerRelationEndpoint,
} from "./ledgerTypes";
import { parseStoredProperties, parseYamlRoot } from "./ledgerValues";
import { parseDhcpRanges, parseProperties, serializeDhcpRanges, serializeProperties } from "./dbRows";
import {
  upgradeLegacyLedgerDocument,
  upgradeV10LedgerDocument,
  upgradeV11LedgerDocument,
  upgradeV12LedgerDocument,
  upgradeV13LedgerDocument,
  upgradeV14LedgerDocument,
  splitV15LedgerDocuments,
  upgradeV16LedgerDocument,
  upgradeV17LedgerDocument,
  upgradeV18LedgerDocument,
  upgradeV19LedgerDocument,
  upgradeV20LedgerDocument,
  upgradeV21LedgerDocument,
  upgradeV22LedgerDocument,
  upgradeV23LedgerDocument,
  upgradeV24LedgerDocument,
  upgradeV25LedgerDocument,
  upgradeV26LedgerDocument,
  upgradeV27LedgerDocument,
  upgradeV2LedgerDocument,
  upgradeV3LedgerDocument,
  upgradeV4LedgerDocument,
  upgradeV5LedgerDocument,
  upgradeV6LedgerDocument,
  upgradeV7LedgerDocument,
  upgradeV8LedgerDocument,
  upgradeV9LedgerDocument,
} from "./ledgerUpgrade";
import { validateDocument } from "./ledgerValidate";

export * from "./ledgerTypes";
export * from "./ledgerUpgrade";

type ProjectRow = {
  id: number;
  name: string;
  title: string;
  color: string;
  properties: string;
  plugin_properties: string | null;
  instruction_properties: string | null;
};

type NetworkRow = {
  id: number;
  project_id: number;
  name: string;
  icon_key: string | null;
  cidr: string | null;
  accent: string | null;
  description: string | null;
  properties: string;
  plugin_properties: string | null;
  instruction_properties: string | null;
  dhcp_ranges: string;
  sort_order: number;
};

type DeviceRow = {
  id: number;
  project_id: number;
  hostname: string;
  petname: string | null;
  category: PortalDeviceInput["category"];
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
  management_interface_id: number | null;
  jump_device_id: number | null;
  admin_forward_interface_id: number | null;
  admin_forward_port: number | null;
};

type InterfaceRow = {
  id: number;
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

type RelationNameRow = {
  id: number;
  project_id: number;
  name: string;
  color: string;
  line_start: PortalLineEndpointShape;
  line_end: PortalLineEndpointShape;
};

type RelationRow = {
  project_id: number;
  from_interface_id: number | null;
  from_service_id: number | null;
  to_interface_id: number | null;
  to_service_id: number | null;
  relation_name_id: number;
  from_label: string;
  to_label: string;
  properties: string;
  plugin_properties: string | null;
  instruction_properties: string | null;
};

type ServiceRow = {
  id: number;
  project_id: number;
  device_id: number;
  interface_id: number | null;
  petname: string;
  description: string | null;
  announcement: string | null;
  port: number;
  protocol: PortalServiceInput["protocol"];
  scheme: PortalServiceInput["scheme"];
  top_path: string | null;
  monitor_path: string | null;
  service_url: string | null;
  ssh_username: string | null;
  forward_interface_id: number | null;
  forward_port: number | null;
  icon_key: string | null;
  favicon_url: string | null;
  monitor_enabled: number;
  properties: string;
  plugin_properties: string | null;
  instruction_properties: string | null;
};

type SshKeyRow = {
  id: number;
  owner: string;
  purpose: string;
  key_type: string;
  public_key: string;
  fingerprint: string | null;
  expires_at: string | null;
  enabled: number;
  note: string | null;
};

type DeviceKeyRow = {
  device_id: number;
  key_id: number;
};

export function parseLedgerYaml(input: string): LedgerDocument[] {
  const root =
    upgradeV14LedgerDocument(
      upgradeV13LedgerDocument(
        upgradeV12LedgerDocument(
          upgradeV11LedgerDocument(
            upgradeV10LedgerDocument(
              upgradeV9LedgerDocument(
                upgradeV8LedgerDocument(
                  upgradeV7LedgerDocument(
                    upgradeV6LedgerDocument(
                      upgradeV5LedgerDocument(
                        upgradeV4LedgerDocument(
                          upgradeV3LedgerDocument(
                            upgradeV2LedgerDocument(
                              upgradeLegacyLedgerDocument(
                                parseYamlRoot(input),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  // /15 and older upgrade into one flat document holding every
  // project; /16 is one document per project. Splitting keeps each
  // project independently importable.
  return splitV15LedgerDocuments(root).map((doc) =>
    validateDocument(
      upgradeV27LedgerDocument(
      upgradeV26LedgerDocument(
      upgradeV25LedgerDocument(
      upgradeV24LedgerDocument(
      upgradeV23LedgerDocument(
      upgradeV22LedgerDocument(
        upgradeV21LedgerDocument(
        upgradeV20LedgerDocument(
        upgradeV19LedgerDocument(
          upgradeV18LedgerDocument(
            upgradeV17LedgerDocument(upgradeV16LedgerDocument(doc)),
          ),
        ),
        ),
        ),
      ),
      ),
      ),
      ),
      ),
      ),
    ),
  );
}

/** pluginProperties emission for one entity: the stored
 * plugin-property map, only when non-empty (ledger/20). */
function emittedPluginProperties(
  pluginPropertiesColumn: string | null,
): { pluginProperties?: PortalProperties } {
  const map = parseProperties(pluginPropertiesColumn);
  return Object.keys(map).length > 0 ? { pluginProperties: map } : {};
}

/** instructionProperties emission for one entity: the stored
 * instruction map (the registry's user-written layer), only
 * when non-empty (ledger/20). */
function emittedInstructionProperties(
  instructionPropertiesColumn: string | null,
): { instructionProperties?: PortalProperties } {
  const map = parseProperties(instructionPropertiesColumn);
  return Object.keys(map).length > 0 ? { instructionProperties: map } : {};
}

export function createLedgerDocument(
  database: DatabaseSync,
  exportedAt = new Date(),
  projectId?: number,
): LedgerDocument {
  const settings = database
    .prepare("SELECT domain FROM settings WHERE id = 1")
    .get() as { domain: string } | undefined;
  const projectRow = (
    projectId === undefined
      ? database
          .prepare(
            `SELECT id, name, title, color, properties, plugin_properties, instruction_properties FROM projects ORDER BY id LIMIT 1`,
          )
          .get()
      : database
          .prepare(
            `SELECT id, name, title, color, properties, plugin_properties, instruction_properties FROM projects WHERE id = ?`,
          )
          .get(projectId)
  ) as ProjectRow | undefined;
  if (!projectRow) {
    throw new Error("プロジェクトが存在しません");
  }
  const pid = projectRow.id;
  const networks = database
    .prepare(
      `SELECT id, project_id, name, icon_key, cidr, accent, description, properties, plugin_properties, instruction_properties, dhcp_ranges, sort_order
       FROM networks WHERE project_id = ? ORDER BY sort_order, name, id`,
    )
    .all(pid) as NetworkRow[];
  const devices = database
    .prepare(
      `SELECT id, project_id, hostname, petname, category, ssh_user, ssh_port,
              ssh_enabled, monitor_enabled, active_enabled, status_enabled, admin_web_enabled, admin_web_scheme, admin_web_port,
              meter_enabled, description, announcement, icon_key, properties, plugin_properties, instruction_properties, sort_order,
              management_interface_id, jump_device_id,
              admin_forward_interface_id, admin_forward_port
       FROM devices WHERE project_id = ?
       ORDER BY sort_order, COALESCE(NULLIF(petname, ''), hostname), id`,
    )
    .all(pid) as DeviceRow[];
  const interfaces = database
    .prepare(
      `SELECT i.id, i.device_id, i.name, i.kind, i.network_id, i.ip, i.mac, i.monitor_enabled, i.properties, i.plugin_properties, i.instruction_properties
       FROM interfaces i
       JOIN devices d ON d.id = i.device_id
       WHERE d.project_id = ?
       ORDER BY i.id`,
    )
    .all(pid) as InterfaceRow[];
  const relationNames = database
    .prepare(
      `SELECT id, project_id, name, color, line_start, line_end, sort_order
       FROM relation_names WHERE project_id = ?
       ORDER BY sort_order, name, id`,
    )
    .all(pid) as RelationNameRow[];
  const relations = database
    .prepare(
      `SELECT r.project_id,
              r.from_interface_id, r.from_service_id,
              r.to_interface_id, r.to_service_id,
              r.relation_name_id,
              r.from_label, r.to_label, r.properties, r.plugin_properties, r.instruction_properties
       FROM relations r
       WHERE r.project_id = ?
       ORDER BY r.sort_order, r.id`,
    )
    .all(pid) as RelationRow[];
  const services = database
    .prepare(
      `SELECT s.id, s.project_id, s.device_id, s.interface_id,
              s.petname, s.description, s.announcement, s.port, s.protocol, s.scheme,
              s.top_path, s.monitor_path, s.service_url, s.ssh_username, s.icon_key,
              s.forward_interface_id, s.forward_port,
              s.favicon_url, s.monitor_enabled, s.properties, s.plugin_properties, s.instruction_properties, s.sort_order
       FROM services s
       WHERE s.project_id = ?
       ORDER BY s.sort_order, s.petname, s.id`,
    )
    .all(pid) as ServiceRow[];
  const sshKeys = database
    .prepare(
      `SELECT DISTINCT k.id, k.owner, k.purpose, k.key_type, k.public_key,
              k.fingerprint, k.expires_at, k.enabled, k.note
       FROM ssh_keys k
       JOIN device_keys dk ON dk.key_id = k.id
       JOIN devices d ON d.id = dk.device_id
       WHERE d.project_id = ?
       ORDER BY k.id`,
    )
    .all(pid) as SshKeyRow[];
  const deviceKeys = database
    .prepare(
      `SELECT dk.device_id, dk.key_id
       FROM device_keys dk
       JOIN devices d ON d.id = dk.device_id
       WHERE d.project_id = ?
       ORDER BY dk.device_id, dk.key_id`,
    )
    .all(pid) as DeviceKeyRow[];

  const interfacesByDevice = new Map<number, LedgerInterface[]>();
  const interfaceDevice = new Map<number, number>();
  for (const iface of interfaces) {
    interfaceDevice.set(iface.id, iface.device_id);
    const list = interfacesByDevice.get(iface.device_id) ?? [];
    const properties = parseStoredProperties(iface.properties);
    list.push({
      id: iface.id,
      name: iface.name,
      ...(iface.kind && iface.kind !== "physical"
        ? { kind: iface.kind as PortalInterfaceKind }
        : {}),
      network: iface.network_id,
      ip: iface.ip,
      mac: iface.mac,
      monitorEnabled: Boolean(iface.monitor_enabled),
      // Interfaces sit nested inside devices, so an empty memo map is
      // omitted from the YAML instead of adding a properties: {} line
      // to every interface (top-level entities always carry theirs).
      ...(Object.keys(properties).length > 0 ? { properties } : {}),
      ...emittedPluginProperties(iface.plugin_properties),
      ...emittedInstructionProperties(iface.instruction_properties),
    } as LedgerInterface);
    interfacesByDevice.set(iface.device_id, list);
  }

  return {
    format: LEDGER_FORMAT,
    exportedAt: exportedAt.toISOString(),
    project: projectRow.name,
    settings: {
      domain: settings?.domain ?? "ouchi.local",
      title: projectRow.title,
      color: projectRow.color,
      properties: parseStoredProperties(projectRow.properties),
      ...emittedPluginProperties(projectRow.plugin_properties),
      ...emittedInstructionProperties(projectRow.instruction_properties),
    },
    networks: networks.map((network) => ({
      id: network.id,
      name: network.name,
      // Network icon (ledger/27): emitted only when set.
      ...(normalizeServiceIconReference(network.icon_key)
        ? { iconKey: normalizeServiceIconReference(network.icon_key)! }
        : {}),
      cidr: network.cidr,
      accent: network.accent ?? "",
      description: network.description,
      properties: parseStoredProperties(network.properties),
      ...emittedPluginProperties(network.plugin_properties),
      ...emittedInstructionProperties(network.instruction_properties),
      dhcpRanges: parseDhcpRanges(network.dhcp_ranges),
    })),
    devices: devices.map((device) => ({
      id: device.id,
      hostname: device.hostname,
      petname: device.petname,
      category: device.category,
      sshUser: device.ssh_user,
      sshPort: device.ssh_port,
      // Connect-menu switches (ledger/19): emitted only when they
      // differ from the defaults (SSH on, admin web off), like
      // managementInterface below.
      ...(device.ssh_enabled ? {} : { sshEnabled: false }),
      // Monitoring switches (ledger/28): each emitted only
      // when false; the legacy monitorEnabled is never emitted.
      ...(device.active_enabled ? {} : { activeEnabled: false }),
      ...(device.status_enabled ? {} : { statusEnabled: false }),
      ...(device.admin_web_enabled ? { adminWebEnabled: true } : {}),
      ...(device.admin_web_scheme === "http" ||
      device.admin_web_scheme === "https"
        ? { adminWebScheme: device.admin_web_scheme }
        : {}),
      ...(device.admin_web_port !== null &&
      device.admin_web_port !== undefined
        ? { adminWebPort: device.admin_web_port }
        : {}),
      meterEnabled: Boolean(device.meter_enabled),
      description: device.description,
      // Announcement (ledger/26): emitted only when set.
      ...(device.announcement
        ? { announcement: device.announcement }
        : {}),
      // Device icon (ledger/27): emitted only when set.
      ...(normalizeServiceIconReference(device.icon_key)
        ? { iconKey: normalizeServiceIconReference(device.icon_key)! }
        : {}),
      properties: parseStoredProperties(device.properties),
      ...emittedPluginProperties(device.plugin_properties),
      ...emittedInstructionProperties(device.instruction_properties),
      // The management interface is emitted only when
      // configured, to keep everyday exports free of empty fields.
      ...(device.management_interface_id !== null &&
      device.management_interface_id !== undefined
        ? { managementInterface: device.management_interface_id }
        : {}),
      // The jump device (ledger/22) is emitted only when
      // configured, like managementInterface above.
      ...(device.jump_device_id !== null &&
      device.jump_device_id !== undefined
        ? { jumpDevice: device.jump_device_id }
        : {}),
      // The admin-web forward pair (ledger/25) is emitted only
      // when configured, like jumpDevice.
      ...(device.admin_forward_interface_id !== null &&
      device.admin_forward_interface_id !== undefined &&
      device.admin_forward_port !== null &&
      device.admin_forward_port !== undefined
        ? {
            adminForwardInterface: device.admin_forward_interface_id,
            adminForwardPort: device.admin_forward_port,
          }
        : {}),
      interfaces: interfacesByDevice.get(device.id) ?? [],
    })),
    relationNames: relationNames.map((relationName) => ({
      id: relationName.id,
      name: relationName.name,
      color: relationName.color,
      ...(relationName.line_start !== "circle"
        ? { lineStart: relationName.line_start }
        : {}),
      ...(relationName.line_end !== "circle"
        ? { lineEnd: relationName.line_end }
        : {}),
    })),
    relations: relations.map((relation) => ({
      from: relation.from_service_id
        ? { service: relation.from_service_id }
        : {
            device: interfaceDevice.get(relation.from_interface_id!)!,
            interface: relation.from_interface_id!,
          },
      to: relation.to_service_id
        ? { service: relation.to_service_id }
        : {
            device: interfaceDevice.get(relation.to_interface_id!)!,
            interface: relation.to_interface_id!,
          },
      relationName: relation.relation_name_id,
      ...(relation.from_label
        ? { fromLabel: relation.from_label }
        : {}),
      ...(relation.to_label
        ? { toLabel: relation.to_label }
        : {}),
      properties: parseStoredProperties(relation.properties),
      ...emittedPluginProperties(relation.plugin_properties),
      ...emittedInstructionProperties(relation.instruction_properties),
    })),
    services: services.map((service) => ({
      id: service.id,
      // Ledger/27: device always, interface only when
      // restricted.
      device: service.device_id,
      ...(service.interface_id !== null &&
      service.interface_id !== undefined
        ? { interface: service.interface_id }
        : {}),
      petname: service.petname,
      description: service.description,
      ...(service.announcement
        ? { announcement: service.announcement }
        : {}),
      port: service.port,
      protocol: service.protocol,
      scheme: service.scheme,
      topPath: service.top_path,
      monitorPath: service.monitor_path,
      serviceUrl: service.service_url,
      sshUsername: service.ssh_username,
      // The forward pair (ledger/23) is emitted only when
      // configured, like jumpDevice.
      ...(service.forward_interface_id !== null &&
      service.forward_interface_id !== undefined &&
      service.forward_port !== null &&
      service.forward_port !== undefined
        ? {
            forwardInterface: service.forward_interface_id,
            forwardPort: service.forward_port,
          }
        : {}),
      iconKey: normalizeServiceIconReference(
        service.icon_key,
        service.favicon_url,
      ),
      monitorEnabled: Boolean(service.monitor_enabled),
      properties: parseStoredProperties(service.properties),
      ...emittedPluginProperties(service.plugin_properties),
      ...emittedInstructionProperties(service.instruction_properties),
    })),
    sshKeys: sshKeys.map((key) => ({
      id: key.id,
      owner: key.owner,
      purpose: key.purpose,
      keyType: key.key_type,
      publicKey: key.public_key,
      fingerprint: key.fingerprint,
      expiresAt: key.expires_at,
      enabled: Boolean(key.enabled),
      note: key.note,
    })),
    deviceKeys: deviceKeys.map((deviceKey) => ({
      device: deviceKey.device_id,
      sshKey: deviceKey.key_id,
    })),
  };
}

export function serializeLedgerDocument(document: LedgerDocument): string {
  return stringify(document, {
    lineWidth: 0,
    defaultStringType: "QUOTE_DOUBLE",
    defaultKeyType: "PLAIN",
  });
}

export function exportLedgerYaml(
  database: DatabaseSync,
  exportedAt = new Date(),
  projectId?: number,
): string {
  return serializeLedgerDocument(
    createLedgerDocument(database, exportedAt, projectId),
  );
}

function asNumber(value: number | bigint): number {
  return typeof value === "bigint" ? Number(value) : value;
}

export function importLedgerYaml(
  database: DatabaseSync,
  yaml: string,
): LedgerImportCounts {
  const documents = parseLedgerYaml(yaml);
  const counts: LedgerImportCounts = {
    projects: documents.length,
    networks: 0,
    devices: 0,
    interfaces: 0,
    relationNames: 0,
    relations: 0,
    services: 0,
    sshKeys: 0,
    deviceKeys: 0,
  };
  for (const document of documents) {
    counts.networks += document.networks.length;
    counts.devices += document.devices.length;
    counts.interfaces += document.devices.reduce(
      (count, device) => count + device.interfaces.length,
      0,
    );
    counts.relationNames += document.relationNames.length;
    counts.relations += document.relations.length;
    counts.services += document.services.length;
    counts.sshKeys += document.sshKeys.length;
    counts.deviceKeys += document.deviceKeys.length;
  }

  database.exec("BEGIN IMMEDIATE");
  try {
    for (const document of documents) {
      importProjectDocument(database, document);
    }
    database.exec("COMMIT");
    return counts;
  } catch (error) {
    try {
      database.exec("ROLLBACK");
    } catch {
      // Preserve the original import failure.
    }
    throw error;
  }
}

/**
 * Applies one project document: the named project is created when
 * absent, and only that project's contents are replaced. Other
 * projects are never touched, so projects stay independent.
 */
function importProjectDocument(
  database: DatabaseSync,
  document: LedgerDocument,
): void {
  const existingProject = database
    .prepare("SELECT id FROM projects WHERE name = ?")
    .get(document.project) as { id: number } | undefined;
  let projectId: number;
  if (existingProject) {
    projectId = asNumber(existingProject.id);
    database
      .prepare(
        "UPDATE projects SET title = ?, color = ?, properties = ?, plugin_properties = ?, instruction_properties = ? WHERE id = ?",
      )
      .run(
        document.settings.title,
        document.settings.color,
        JSON.stringify(document.settings.properties),
        serializeProperties(document.settings.pluginProperties ?? {}),
        serializeProperties(document.settings.instructionProperties ?? {}),
        projectId,
      );
  } else {
    const result = database
      .prepare(
        "INSERT INTO projects (name, title, color, properties, plugin_properties, instruction_properties) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(
        document.project,
        document.settings.title,
        document.settings.color,
        JSON.stringify(document.settings.properties),
        serializeProperties(document.settings.pluginProperties ?? {}),
        serializeProperties(document.settings.instructionProperties ?? {}),
      );
    projectId = asNumber(result.lastInsertRowid);
  }

  // Keys this project's devices reference now; after the replacement
  // any of them left unreferenced anywhere are removed with it.
  const beforeKeyIds = (
    database
      .prepare(
        `SELECT DISTINCT dk.key_id AS id FROM device_keys dk
         JOIN devices d ON d.id = dk.device_id
         WHERE d.project_id = ?`,
      )
      .all(projectId) as Array<{ id: number }>
  ).map((row) => asNumber(row.id));

  const scopedDelete = (sql: string) => database.prepare(sql).run(projectId);
  scopedDelete(
    "DELETE FROM device_keys WHERE device_id IN (SELECT id FROM devices WHERE project_id = ?)",
  );
  scopedDelete("DELETE FROM relations WHERE project_id = ?");
  scopedDelete("DELETE FROM services WHERE project_id = ?");
  scopedDelete("DELETE FROM interfaces WHERE project_id = ?");
  scopedDelete("DELETE FROM devices WHERE project_id = ?");
  scopedDelete("DELETE FROM relation_names WHERE project_id = ?");
  scopedDelete("DELETE FROM networks WHERE project_id = ?");

  if (beforeKeyIds.length > 0) {
    const placeholders = beforeKeyIds.map(() => "?").join(", ");
    database
      .prepare(
        `DELETE FROM ssh_keys
         WHERE id IN (${placeholders})
           AND id NOT IN (SELECT key_id FROM device_keys)`,
      )
      .run(...beforeKeyIds);
  }

  database
    .prepare(
      `INSERT INTO settings (id, domain) VALUES (1, ?)
       ON CONFLICT(id) DO UPDATE SET domain = excluded.domain`,
    )
    .run(document.settings.domain);

  const networkIds = new Map<number, number>();
  const insertNetwork = database.prepare(
    `INSERT INTO networks (project_id, name, icon_key, cidr, accent, description, properties, plugin_properties, instruction_properties, dhcp_ranges, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  document.networks.forEach((network, index) => {
    const result = insertNetwork.run(
      projectId,
      network.name,
      network.iconKey ?? null,
      network.cidr,
      network.accent,
      network.description,
      JSON.stringify(network.properties),
      serializeProperties(network.pluginProperties ?? {}),
      serializeProperties(network.instructionProperties ?? {}),
      serializeDhcpRanges(network.dhcpRanges ?? []),
      (index + 1) * 10,
    );
    networkIds.set(network.id, asNumber(result.lastInsertRowid));
  });

  const deviceIds = new Map<number, number>();
  const insertDevice = database.prepare(
    `INSERT INTO devices
      (project_id, hostname, petname, category, ssh_user, ssh_port,
       ssh_enabled, monitor_enabled, active_enabled, status_enabled, admin_web_enabled, admin_web_scheme, admin_web_port,
       meter_enabled, description, announcement, icon_key, properties, plugin_properties, instruction_properties, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  document.devices.forEach((device, index) => {
    const monitor = resolveDeviceMonitorSwitches(device);
    const result = insertDevice.run(
      projectId,
      device.hostname,
      device.petname,
      device.category,
      device.sshUser,
      device.sshPort,
      device.sshEnabled === false ? 0 : 1,
      // monitor_enabled is the compatibility column (the OR).
      monitor.activeEnabled || monitor.statusEnabled ? 1 : 0,
      monitor.activeEnabled ? 1 : 0,
      monitor.statusEnabled ? 1 : 0,
      device.adminWebEnabled ? 1 : 0,
      device.adminWebScheme ?? null,
      device.adminWebPort ?? null,
      device.meterEnabled ? 1 : 0,
      device.description,
      normalizeAnnouncement(device.announcement),
      device.iconKey ?? null,
      JSON.stringify(device.properties),
      serializeProperties(device.pluginProperties ?? {}),
      serializeProperties(device.instructionProperties ?? {}),
      (index + 1) * 10,
    );
    deviceIds.set(device.id, asNumber(result.lastInsertRowid));
  });

  const interfaceIds = new Map<number, number>();
  const insertInterface = database.prepare(
    `INSERT INTO interfaces (project_id, device_id, name, kind, network_id, ip, mac, monitor_enabled, properties, plugin_properties, instruction_properties)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const device of document.devices) {
    for (const iface of device.interfaces) {
      const result = insertInterface.run(
        projectId,
        deviceIds.get(device.id)!,
        iface.name,
        iface.kind ?? "physical",
        iface.network === null ? null : networkIds.get(iface.network)!,
        iface.ip,
        iface.mac,
        iface.monitorEnabled === true ? 1 : 0,
        JSON.stringify(iface.properties ?? {}),
        serializeProperties(iface.pluginProperties ?? {}),
        serializeProperties(iface.instructionProperties ?? {}),
      );
      interfaceIds.set(iface.id, asNumber(result.lastInsertRowid));
    }
  }

  // Information-retrieval references point at interfaces, so they
  // are applied only now that the interface ids have been remapped.
  const updateDeviceInfo = database.prepare(
    `UPDATE devices SET management_interface_id = ? WHERE id = ?`,
  );
  for (const device of document.devices) {
    if (device.managementInterface === undefined) {
      continue;
    }
    const mapped = interfaceIds.get(device.managementInterface);
    if (mapped === undefined) {
      continue;
    }
    updateDeviceInfo.run(mapped, deviceIds.get(device.id)!);
  }

  // Jump-device references point at devices, so they are applied
  // now that device ids have been remapped. Validation has
  // already rejected self references, unknown ids and cycles.
  const updateDeviceJump = database.prepare(
    `UPDATE devices SET jump_device_id = ? WHERE id = ?`,
  );
  for (const device of document.devices) {
    if (device.jumpDevice === undefined) {
      continue;
    }
    const mapped = deviceIds.get(device.jumpDevice);
    if (mapped === undefined) {
      continue;
    }
    updateDeviceJump.run(mapped, deviceIds.get(device.id)!);
  }

  // Admin-web forward references point at interfaces, so they
  // are applied now that interface ids have been remapped.
  // Validation has already rejected a half pair, a bad port
  // and unknown interface ids.
  const updateDeviceAdminForward = database.prepare(
    `UPDATE devices
     SET admin_forward_interface_id = ?, admin_forward_port = ?
     WHERE id = ?`,
  );
  for (const device of document.devices) {
    if (
      device.adminForwardInterface === undefined ||
      device.adminForwardPort === undefined
    ) {
      continue;
    }
    const mapped = interfaceIds.get(device.adminForwardInterface);
    if (mapped === undefined) {
      continue;
    }
    updateDeviceAdminForward.run(
      mapped,
      device.adminForwardPort,
      deviceIds.get(device.id)!,
    );
  }

  const relationNameIds = new Map<number, number>();
  const insertRelationName = database.prepare(
    `INSERT INTO relation_names (project_id, name, color, line_start, line_end, sort_order)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  document.relationNames.forEach((relationName, index) => {
    const result = insertRelationName.run(
      projectId,
      relationName.name,
      relationName.color,
      relationName.lineStart ?? "circle",
      relationName.lineEnd ?? "circle",
      (index + 1) * 10,
    );
    relationNameIds.set(relationName.id, asNumber(result.lastInsertRowid));
  });

  const insertService = database.prepare(
    `INSERT INTO services
      (project_id, device_id, interface_id, petname, description, announcement, port, protocol,
       scheme, top_path, monitor_path, service_url, ssh_username, icon_key, favicon_url,
       monitor_enabled, properties, plugin_properties, instruction_properties, sort_order,
       forward_interface_id, forward_port)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const serviceIds = new Map<number, number>();
  document.services.forEach((service, index) => {
    const result = insertService.run(
      projectId,
      deviceIds.get(service.device)!,
      service.interface !== undefined
        ? interfaceIds.get(service.interface)!
        : null,
      service.petname,
      service.description,
      normalizeAnnouncement(service.announcement),
      service.port,
      service.protocol,
      service.scheme,
      service.topPath,
      service.monitorPath,
      service.serviceUrl,
      service.sshUsername,
      service.iconKey,
      null,
      service.monitorEnabled === true ? 1 : 0,
      JSON.stringify(service.properties),
      serializeProperties(service.pluginProperties ?? {}),
      serializeProperties(service.instructionProperties ?? {}),
      (index + 1) * 10,
      service.forwardInterface !== undefined
        ? interfaceIds.get(service.forwardInterface)!
        : null,
      service.forwardPort ?? null,
    );
    serviceIds.set(service.id, asNumber(result.lastInsertRowid));
  });

  const insertRelation = database.prepare(
    `INSERT INTO relations
      (project_id, relation_name_id, from_interface_id, from_service_id,
       to_interface_id, to_service_id,
       from_label, to_label, properties, plugin_properties, instruction_properties, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const endpointIds = (endpoint: LedgerRelationEndpoint) =>
    "service" in endpoint
      ? {
          interfaceId: null,
          serviceId: serviceIds.get(endpoint.service)!,
        }
      : {
          interfaceId: interfaceIds.get(endpoint.interface)!,
          serviceId: null,
        };
  document.relations.forEach((relation, index) => {
    const from = endpointIds(relation.from);
    const to = endpointIds(relation.to);
    insertRelation.run(
      projectId,
      relationNameIds.get(relation.relationName)!,
      from.interfaceId,
      from.serviceId,
      to.interfaceId,
      to.serviceId,
      relation.fromLabel ?? "",
      relation.toLabel ?? "",
      JSON.stringify(relation.properties),
      serializeProperties(relation.pluginProperties ?? {}),
      serializeProperties(relation.instructionProperties ?? {}),
      // No sortOrder key in the YAML: appearance order is the
      // display order, like the other entities.
      (index + 1) * 10,
    );
  });

  // SSH keys are shared definitions: reuse an existing key with the
  // same public key instead of duplicating it across projects.
  const sshKeyIds = new Map<number, number>();
  const findSshKey = database.prepare(
    "SELECT id FROM ssh_keys WHERE public_key = ?",
  );
  const insertSshKey = database.prepare(
    `INSERT INTO ssh_keys
      (owner, purpose, key_type, public_key, fingerprint, expires_at,
       enabled, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const key of document.sshKeys) {
    const found = findSshKey.get(key.publicKey) as
      | { id: number }
      | undefined;
    if (found) {
      sshKeyIds.set(key.id, asNumber(found.id));
      continue;
    }
    const result = insertSshKey.run(
      key.owner,
      key.purpose,
      key.keyType,
      key.publicKey,
      key.fingerprint,
      key.expiresAt,
      key.enabled ? 1 : 0,
      key.note,
    );
    sshKeyIds.set(key.id, asNumber(result.lastInsertRowid));
  }

  const insertDeviceKey = database.prepare(
    "INSERT INTO device_keys (device_id, key_id) VALUES (?, ?)",
  );
  for (const deviceKey of document.deviceKeys) {
    insertDeviceKey.run(
      deviceIds.get(deviceKey.device)!,
      sshKeyIds.get(deviceKey.sshKey)!,
    );
  }
}
