import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  PortalApiData,
  PortalApiDevice,
  PortalApiInterface,
  PortalApiNetwork,
  PortalApiProject,
  PortalApiRelation,
  PortalApiRelationName,
  PortalApiService,
  PortalInterfaceInput,
  PortalNetworkInput,
  PortalProjectInput,
  PortalProperties,
  PortalRelationInput,
  PortalRelationNameInput,
  PortalServiceInput,
  PortalServiceProtocol,
  PortalDeviceInput,
} from "../src/portal/types";
import { normalizeServiceIconReference } from "../src/portal/iconCatalog";
import { buildMonitorUrl, buildServiceUrl } from "../src/portal/urls";
import { normalizeProperties } from "../src/portal/validation";
import { LedgerValidationError } from "./ledgerTypes";
import { projectColorFromName } from "../src/portal/colorValue";
import { applySchemaAndMigrations, type DbOptions } from "./dbSchema";
import {
  asNumber,
  nullableText,
  parseProperties,
  RELATION_NAME_SELECT,
  RELATION_SELECT,
  serializeDhcpRanges,
  serializeProperties,
  toApiDevice,
  toApiInterface,
  toApiNetwork,
  toApiProject,
  toApiRelation,
  toApiRelationName,
  toApiService,
} from "./dbRows";
import type {
  DeviceRow,
  InterfaceRow,
  NetworkRow,
  ProjectRow,
  RelationNameRow,
  RelationRow,
  ServiceRow,
} from "./dbRows";

/** One parameter of a plugin action (migration 034): the portal
 * renders a small form from these declarations and sends the
 * values back with the action event. */
export interface PluginActionParam {
  name: string;
  label: string;
  type: "string" | "number" | "boolean" | "select";
  default?: string | number | boolean;
  options?: string[];
}

/** What a plugin action applies to. An action may declare
 * several kinds; the portal offers it on each matching surface
 * and the invocation carries the picked target as context. An
 * action without targets applies to the project as a whole. */
export type PluginActionTarget =
  | "project"
  | "device"
  | "device-management-interface"
  | "interface"
  | "service";

/** One action a plugin offers (migration 034), declared in its
 * join event and rendered by the portal as a button or a menu
 * entry. ouchi carries invocations without interpreting them. */
export interface PluginAction {
  id: string;
  label: string;
  icon?: string;
  presentation: "button" | "menu";
  params?: PluginActionParam[];
  targets?: PluginActionTarget[];
}

/** Property types a plugin may declare (2026-12-11). Values
 * live in the registry instruction layer as strings; the type
 * only drives the portal editor and its encoding. */
export type PluginPropertyType =
  | "string"
  | "number"
  | "boolean"
  | "select"
  | "color"
  | "icon"
  | "array"
  | "map";

/** Element/value types for array and map declarations. */
export type PluginPropertyItemType =
  | "string"
  | "number"
  | "boolean"
  | "select"
  | "color";

/** Entity kinds a property schema may target (entityType
 * vocabulary, plural). */
export type PluginPropertyTarget =
  | "projects"
  | "networks"
  | "devices"
  | "interfaces"
  | "services"
  | "relations";

/** One typed property a plugin declares for a target kind.
 * The registry key is the plugin name + "." + name. */
export interface PluginPropertyDeclaration {
  name: string;
  displayName: string;
  type: PluginPropertyType;
  description?: string;
  placeholder?: string;
  items?: PluginPropertyItemType;
  options?: { value: string; displayName: string }[];
  source?: PluginPropertyTarget;
  default?: unknown;
}

export type PluginPropertySchema = Partial<
  Record<PluginPropertyTarget, PluginPropertyDeclaration[]>
>;

export interface PluginRecord {
  id: number;
  /** Host port the plugin publishes; null for legacy rows whose
   * port could not be read across (migration 044) — registered
   * but undeliverable. */
  port: number | null;
  name: string | null;
  displayName: string | null;
  description: string | null;
  icon: string | null;
  settingsPort: number | null;
  settingsPath: string | null;
  actions: PluginAction[];
  propertySchema: PluginPropertySchema;
  createdAt: number;
}

export interface PluginInfoInput {
  name?: string;
  displayName?: string;
  description?: string;
  icon?: string;
  settingsPort?: number;
  settingsPath?: string;
  actions?: PluginAction[];
  propertySchema?: PluginPropertySchema;
}

/** The stored actions JSON is written by updatePluginInfo from
 * already-sanitized declarations; parsing stays defensive so a
 * hand-edited database cannot break the registry read. */
function parsePluginActions(raw: string): PluginAction[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PluginAction[]) : [];
  } catch {
    return [];
  }
}

function parsePluginPropertySchema(raw: string): PluginPropertySchema {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as PluginPropertySchema)
      : {};
  } catch {
    return {};
  }
}

/**
 * Guards an ordinary save against the entity's stored plugin
 * properties (migration 036). The user-memo map and the registry
 * are independent namespaces — the same key may live in both —
 * so the only rule left is about the registry itself: a save
 * that carries a pluginProperties field must match the stored
 * map exactly, because plugin properties are written only
 * through the dedicated plugin-property API / MCP tools.
 * Returns the normalized user-memo map to store.
 */
export function assertUserSaveAllowed(
  current: { pluginProperties: PortalProperties },
  inputProperties: unknown,
  inputPluginProperties?: unknown,
): PortalProperties {
  const next = normalizeProperties(inputProperties);
  if (inputPluginProperties !== undefined) {
    const carried = normalizeProperties(inputPluginProperties);
    const stored = current.pluginProperties;
    const same =
      Object.keys(carried).length === Object.keys(stored).length &&
      Object.entries(carried).every(
        ([key, value]) => stored[key] === value,
      );
    if (!same) {
      throw new LedgerValidationError([
        {
          path: "pluginProperties",
          message: "レジストリは通常の保存では変更できません",
        },
      ]);
    }
  }
  return next;
}

/** The instruction layer's serialized form for a save: present
 * in the input it replaces the stored map wholesale (it is user
 * data, saved through the ordinary paths); absent it keeps the
 * stored map, so partial saves that predate the field cannot
 * wipe it. */
export function instructionPropertiesForSave(input: object): string | null {
  const record = input as { instructionProperties?: unknown };
  return Object.hasOwn(record, "instructionProperties")
    ? serializeProperties(normalizeProperties(record.instructionProperties))
    : null;
}

/** Tables whose rows carry ledger memos (properties + plugin_properties). */
export const MEMO_TABLES = {
  projects: "projects",
  networks: "networks",
  devices: "devices",
  interfaces: "interfaces",
  services: "services",
  relations: "relations",
} as const;
export type MemoEntityType = keyof typeof MEMO_TABLES;

export class PortalDatabase {
  readonly database: DatabaseSync;
  readonly filename: string;

  constructor(options: DbOptions = {}) {
    const root = process.cwd();
    const filename = options.filename ?? resolve(root, "data", "ouchi.sqlite");
    this.filename = filename;
    if (filename !== ":memory:") {
      mkdirSync(dirname(filename), { recursive: true });
    }

    this.database = new DatabaseSync(filename);
    this.database.exec("PRAGMA foreign_keys = ON");
    this.database.exec("PRAGMA busy_timeout = 5000");
    if (filename !== ":memory:") {
      this.database.exec("PRAGMA journal_mode = WAL");
      this.database.exec("PRAGMA synchronous = NORMAL");
    }
    try {
      applySchemaAndMigrations(this.database, options);
    } catch (error) {
      // A failed migration (e.g. 059 refusing orphan rows)
      // must not leave the file locked or a half-applied
      // transaction behind; closing rolls it back.
      this.database.close();
      throw error;
    }
  }

  close() {
    this.database.close();
  }

  listProjects(): PortalApiProject[] {
    return (
      this.database
        .prepare(`SELECT id, name, title, color, properties, plugin_properties, instruction_properties FROM projects ORDER BY id`)
        .all() as ProjectRow[]
    ).map(toApiProject);
  }

  getProject(id: number): PortalApiProject | undefined {
    const row = this.database
      .prepare(`SELECT id, name, title, color, properties, plugin_properties, instruction_properties FROM projects WHERE id = ?`)
      .get(id) as ProjectRow | undefined;
    return row ? toApiProject(row) : undefined;
  }

  findProject(name: string): PortalApiProject | undefined {
    const row = this.database
      .prepare(`SELECT id, name, title, color, properties, plugin_properties, instruction_properties FROM projects WHERE name = ?`)
      .get(name.trim()) as ProjectRow | undefined;
    return row ? toApiProject(row) : undefined;
  }

  createProject(input: PortalProjectInput): PortalApiProject {
    // A create starts with an empty system map: carrying a
    // non-empty pluginProperties here is an ordinary-save change
    // of plugin properties and is rejected like any other.
    assertUserSaveAllowed(
      { pluginProperties: {} },
      input.properties ?? {},
      (input as { pluginProperties?: unknown }).pluginProperties,
    );
    const result = this.database
      .prepare(
        `INSERT INTO projects (name, title, color, properties, instruction_properties) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        input.name.trim(),
        input.title?.trim() || "うちのラボ",
        input.color?.trim() || projectColorFromName(input.name),
        serializeProperties(input.properties ?? {}),
        instructionPropertiesForSave(input) ?? serializeProperties({}),
      );
    return this.getProject(asNumber(result.lastInsertRowid))!;
  }

  updateProject(
    id: number,
    input: PortalProjectInput,
  ): PortalApiProject | undefined {
    const currentProject = this.getProject(id);
    if (!currentProject) {
      return undefined;
    }
    this.database
      .prepare(
        `UPDATE projects
         SET name = ?,
             title = COALESCE(?, title),
             color = COALESCE(?, color),
             properties = COALESCE(?, properties),
             instruction_properties = COALESCE(?, instruction_properties)
         WHERE id = ?`,
      )
      .run(
        input.name.trim(),
        Object.hasOwn(input, "title")
          ? (input.title?.trim() ?? null)
          : null,
        Object.hasOwn(input, "color")
          ? (input.color?.trim() ?? null)
          : null,
        Object.hasOwn(input, "properties")
          ? serializeProperties(assertUserSaveAllowed(currentProject, input.properties, (input as { pluginProperties?: unknown }).pluginProperties))
          : null,
        instructionPropertiesForSave(input),
        id,
      );
    return this.getProject(id);
  }

  firstProject(): PortalApiProject | undefined {
    return this.listProjects()[0];
  }

  /**
   * Deletes a project with everything it holds: a project is one
   * whole ouchi and shares nothing with the others, so the cascade
   * is exactly the set of rows stamped with its id (plus the device
   * key links of its devices). Deleting the last project is allowed
   * and leaves an empty ledger.
   */
  deleteProject(id: number): boolean {
    let transactionOpen = false;
    this.database.exec("BEGIN IMMEDIATE");
    transactionOpen = true;
    try {
      const project = this.database
        .prepare("SELECT id FROM projects WHERE id = ?")
        .get(id);
      if (!project) {
        this.database.exec("COMMIT");
        transactionOpen = false;
        return false;
      }

      this.database
        .prepare(
          `DELETE FROM relations
           WHERE project_id = ?
              OR from_interface_id IN (
                SELECT id FROM interfaces WHERE project_id = ?
              )
              OR to_interface_id IN (
                SELECT id FROM interfaces WHERE project_id = ?
              )
              OR from_service_id IN (
                SELECT id FROM services WHERE project_id = ?
              )
              OR to_service_id IN (
                SELECT id FROM services WHERE project_id = ?
              )`,
        )
        .run(id, id, id, id, id);
      this.database
        .prepare("DELETE FROM relation_names WHERE project_id = ?")
        .run(id);
      this.database
        .prepare("DELETE FROM services WHERE project_id = ?")
        .run(id);
      this.database
        .prepare("DELETE FROM interfaces WHERE project_id = ?")
        .run(id);
      this.database
        .prepare(
          `DELETE FROM device_keys
           WHERE device_id IN (SELECT id FROM devices WHERE project_id = ?)`,
        )
        .run(id);
      this.database
        .prepare("DELETE FROM devices WHERE project_id = ?")
        .run(id);
      this.database
        .prepare("DELETE FROM networks WHERE project_id = ?")
        .run(id);
      // Reports are operational data of the project and go with
      // it (049); they never block the deletion.
      this.database
        .prepare("DELETE FROM reports WHERE project_id = ?")
        .run(id);
      const result = this.database
        .prepare("DELETE FROM projects WHERE id = ?")
        .run(id);

      this.database.exec("COMMIT");
      transactionOpen = false;
      return asNumber(result.changes) > 0;
    } catch (error) {
      if (transactionOpen) {
        this.database.exec("ROLLBACK");
      }
      throw error;
    }
  }

  listNetworks(): PortalApiNetwork[] {
    return (
      this.database
        .prepare(
          `SELECT id, project_id, name, icon_key, cidr, accent, description, properties, plugin_properties, instruction_properties, dhcp_ranges, sort_order
           FROM networks ORDER BY sort_order, name, id`,
        )
        .all() as NetworkRow[]
    ).map(toApiNetwork);
  }

  getNetwork(id: number): PortalApiNetwork | undefined {
    const row = this.database
      .prepare(
        `SELECT id, project_id, name, icon_key, cidr, accent, description, properties, plugin_properties, instruction_properties, dhcp_ranges, sort_order
         FROM networks WHERE id = ?`,
      )
      .get(id) as NetworkRow | undefined;
    return row ? toApiNetwork(row) : undefined;
  }

  createNetwork(input: PortalNetworkInput): PortalApiNetwork {
    // A create starts with an empty system map: carrying a
    // non-empty pluginProperties here is an ordinary-save change
    // of plugin properties and is rejected like any other.
    assertUserSaveAllowed(
      { pluginProperties: {} },
      input.properties ?? {},
      (input as { pluginProperties?: unknown }).pluginProperties,
    );
    const result = this.database
      .prepare(
        `INSERT INTO networks (project_id, name, icon_key, cidr, accent, description, properties, instruction_properties, dhcp_ranges, sort_order)
         VALUES (?, ?, ?, ?, ?, ?,
                 ?, ?, ?,
                 COALESCE(?, (SELECT COALESCE(MAX(sort_order), 0) + 10 FROM networks)))`,
      )
      .run(
        input.projectId ?? 1,
        input.name.trim(),
        normalizeServiceIconReference(input.iconKey),
        nullableText(input.cidr),
        input.accent.trim(),
        nullableText(input.description),
        serializeProperties(input.properties ?? {}),
        instructionPropertiesForSave(input) ?? serializeProperties({}),
        serializeDhcpRanges(input.dhcpRanges ?? []),
        input.sortOrder ?? null,
      );
    return this.getNetwork(asNumber(result.lastInsertRowid))!;
  }

  updateNetwork(id: number, input: PortalNetworkInput): PortalApiNetwork | undefined {
    const currentNetwork = this.getNetwork(id);
    if (!currentNetwork) {
      return undefined;
    }
    this.database
      .prepare(
        `UPDATE networks
         SET project_id = COALESCE(?, project_id),
             name = ?, icon_key = ?, cidr = ?, accent = ?, description = ?,
             properties = COALESCE(?, properties),
             instruction_properties = COALESCE(?, instruction_properties),
             dhcp_ranges = COALESCE(?, dhcp_ranges),
             sort_order = COALESCE(?, sort_order)
         WHERE id = ?`,
      )
      .run(
        Object.hasOwn(input, "projectId") ? (input.projectId ?? null) : null,
        input.name.trim(),
        Object.hasOwn(input, "iconKey")
          ? normalizeServiceIconReference(input.iconKey)
          : currentNetwork.iconKey,
        nullableText(input.cidr),
        input.accent.trim(),
        nullableText(input.description),
        Object.hasOwn(input, "properties")
          ? serializeProperties(assertUserSaveAllowed(currentNetwork, input.properties, (input as { pluginProperties?: unknown }).pluginProperties))
          : null,
        instructionPropertiesForSave(input),
        Object.hasOwn(input, "dhcpRanges")
          ? serializeDhcpRanges(input.dhcpRanges ?? [])
          : null,
        Object.hasOwn(input, "sortOrder") ? (input.sortOrder ?? null) : null,
        id,
      );
    return this.getNetwork(id);
  }

  reorderNetworks(ids: number[]): PortalApiNetwork[] | undefined {
    const current = this.listNetworks();
    const currentIds = new Set(current.map((network) => network.id));
    if (
      ids.length !== currentIds.size ||
      !ids.every((id) => currentIds.has(id))
    ) {
      return undefined;
    }
    const update = this.database.prepare(
      "UPDATE networks SET sort_order = ? WHERE id = ?",
    );
    this.database.exec("BEGIN IMMEDIATE");
    try {
      ids.forEach((id, index) => {
        update.run((index + 1) * 10, id);
      });
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return this.listNetworks();
  }

  /**
   * Reassigns the display order of every network, device, service and
   * relation name in the project to step, 2*step, 3*step, ... following
   * the current display order (sort_order, display name, id), so the
   * visible order does not change. Returns the per-kind counts, or
   * undefined when the project does not exist.
   */
  renumberDisplayOrder(
    projectId: number,
    step: number,
  ):
    | { networks: number; devices: number; services: number; relationNames: number }
    | undefined {
    if (!this.getProject(projectId)) {
      return undefined;
    }
    const tables = [
      { key: "networks", table: "networks", name: "name" },
      {
        key: "devices",
        table: "devices",
        name: "COALESCE(NULLIF(petname, ''), hostname)",
      },
      {
        key: "services",
        table: "services",
        name: "petname",
      },
      { key: "relationNames", table: "relation_names", name: "name" },
    ] as const;
    const counts = { networks: 0, devices: 0, services: 0, relationNames: 0 };
    this.database.exec("BEGIN IMMEDIATE");
    try {
      for (const spec of tables) {
        const rows = this.database
          .prepare(
            `SELECT id FROM ${spec.table} WHERE project_id = ?
             ORDER BY sort_order, ${spec.name}, id`,
          )
          .all(projectId) as Array<{ id: number }>;
        const update = this.database.prepare(
          `UPDATE ${spec.table} SET sort_order = ? WHERE id = ?`,
        );
        rows.forEach((row, index) => {
          update.run(step * (index + 1), asNumber(row.id));
        });
        counts[spec.key] = rows.length;
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return counts;
  }

  networkDeletionBlockers(id: number): { interfaces: number } {
    const row = this.database
      .prepare(
        "SELECT COUNT(*) AS count FROM interfaces WHERE network_id = ?",
      )
      .get(id) as { count: number };
    return { interfaces: row.count };
  }

  deleteNetwork(id: number): boolean {
    return asNumber(
      this.database.prepare("DELETE FROM networks WHERE id = ?").run(id).changes,
    ) > 0;
  }

  listDevices(): PortalApiDevice[] {
    const rows = this.database
      .prepare(
        `SELECT id, project_id, hostname, petname, category, ssh_user, ssh_port,
                ssh_enabled, sftp_enabled, monitor_enabled, admin_web_enabled, admin_web_scheme, admin_web_port,
                meter_enabled, description, announcement, icon_key, properties, plugin_properties, instruction_properties, sort_order,
                management_interface_id, jump_device_id,
                admin_forward_interface_id, admin_forward_port
         FROM devices
         ORDER BY sort_order, COALESCE(NULLIF(petname, ''), hostname), id`,
      )
      .all() as DeviceRow[];
    const interfaceRows = this.database
      .prepare(
        `SELECT id, project_id, device_id, name, kind, network_id, ip, mac, monitor_enabled, properties, plugin_properties, instruction_properties
         FROM interfaces ORDER BY id`,
      )
      .all() as InterfaceRow[];
    const byDevice = new Map<number, PortalApiInterface[]>();
    for (const row of interfaceRows) {
      const list = byDevice.get(asNumber(row.device_id)) ?? [];
      list.push(toApiInterface(row));
      byDevice.set(asNumber(row.device_id), list);
    }
    return rows.map((row) =>
      toApiDevice(row, byDevice.get(asNumber(row.id)) ?? []),
    );
  }

  getDevice(id: number): PortalApiDevice | undefined {
    return this.listDevices().find((device) => device.id === id);
  }

  createDevice(input: PortalDeviceInput): PortalApiDevice {
    // A create starts with an empty system map: carrying a
    // non-empty pluginProperties here is an ordinary-save change
    // of plugin properties and is rejected like any other.
    assertUserSaveAllowed(
      { pluginProperties: {} },
      input.properties ?? {},
      (input as { pluginProperties?: unknown }).pluginProperties,
    );
    const result = this.database
      .prepare(
        `INSERT INTO devices
          (project_id, hostname, petname, category, ssh_user, ssh_port,
           ssh_enabled, sftp_enabled, monitor_enabled, admin_web_enabled, admin_web_scheme, admin_web_port,
           meter_enabled, description, announcement, icon_key, properties, instruction_properties, sort_order,
           management_interface_id, jump_device_id,
           admin_forward_interface_id, admin_forward_port)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                 COALESCE(?, (SELECT COALESCE(MAX(sort_order), 0) + 10
                              FROM devices WHERE project_id = ?)),
                 ?, ?, ?, ?)`,
      )
      .run(
        input.projectId ?? 1,
        input.hostname.trim(),
        nullableText(input.petname),
        input.category,
        nullableText(input.sshUser),
        input.sshPort ?? null,
        input.sshEnabled === false ? 0 : 1,
        input.sftpEnabled === false ? 0 : 1,
        input.monitorEnabled === false ? 0 : 1,
        input.adminWebEnabled ? 1 : 0,
        input.adminWebScheme ?? null,
        input.adminWebPort ?? null,
        input.meterEnabled ? 1 : 0,
        nullableText(input.description),
        nullableText(input.announcement),
        normalizeServiceIconReference(input.iconKey),
        serializeProperties(input.properties),
        instructionPropertiesForSave(input) ?? serializeProperties({}),
        input.sortOrder ?? null,
        input.projectId ?? 1,
        input.managementInterfaceId ?? null,
        input.jumpDeviceId ?? null,
        input.adminForwardInterfaceId ?? null,
        input.adminForwardPort ?? null,
      );
    return this.getDevice(asNumber(result.lastInsertRowid))!;
  }

  updateDevice(
    id: number,
    input: PortalDeviceInput,
  ): PortalApiDevice | undefined {
    const currentDevice = this.getDevice(id);
    if (!currentDevice) {
      return undefined;
    }
    this.database
      .prepare(
        `UPDATE devices
         SET project_id = COALESCE(?, project_id),
             hostname = ?, petname = ?, category = ?, ssh_user = ?,
             ssh_port = ?, ssh_enabled = ?, sftp_enabled = ?, monitor_enabled = ?, admin_web_enabled = ?,
             admin_web_scheme = ?, admin_web_port = ?,
             meter_enabled = ?, description = ?, announcement = ?, icon_key = ?,
             properties = COALESCE(?, properties),
             instruction_properties = COALESCE(?, instruction_properties),
             sort_order = COALESCE(?, sort_order),
             management_interface_id = ?,
             jump_device_id = ?,
             admin_forward_interface_id = ?,
             admin_forward_port = ?
         WHERE id = ?`,
      )
      .run(
        Object.hasOwn(input, "projectId") ? (input.projectId ?? null) : null,
        input.hostname.trim(),
        nullableText(input.petname),
        input.category,
        nullableText(input.sshUser),
        input.sshPort ?? null,
        input.sshEnabled === false ? 0 : 1,
        input.sftpEnabled === false ? 0 : 1,
        input.monitorEnabled === false ? 0 : 1,
        input.adminWebEnabled ? 1 : 0,
        input.adminWebScheme ?? null,
        input.adminWebPort ?? null,
        input.meterEnabled ? 1 : 0,
        nullableText(input.description),
        // Absent key keeps the stored announcement; explicit
        // null or "" clears it.
        Object.hasOwn(input, "announcement")
          ? nullableText(input.announcement)
          : currentDevice.announcement,
        // Absent key keeps the stored icon; explicit null or
        // "" clears it (same shape as the network icon).
        Object.hasOwn(input, "iconKey")
          ? normalizeServiceIconReference(input.iconKey)
          : currentDevice.iconKey,
        Object.hasOwn(input, "properties")
          ? serializeProperties(assertUserSaveAllowed(currentDevice, input.properties, (input as { pluginProperties?: unknown }).pluginProperties))
          : null,
        instructionPropertiesForSave(input),
        Object.hasOwn(input, "sortOrder") ? (input.sortOrder ?? null) : null,
        input.managementInterfaceId ?? null,
        // Absent key keeps the stored jump device (ordinary saves
        // from older clients must not clear it); explicit null clears.
        Object.hasOwn(input, "jumpDeviceId")
          ? (input.jumpDeviceId ?? null)
          : currentDevice.jumpDeviceId,
        // Absent keys keep the stored admin forward pair;
        // explicit nulls clear it (pair-checked in the route).
        Object.hasOwn(input, "adminForwardInterfaceId")
          ? (input.adminForwardInterfaceId ?? null)
          : currentDevice.adminForwardInterfaceId,
        Object.hasOwn(input, "adminForwardPort")
          ? (input.adminForwardPort ?? null)
          : currentDevice.adminForwardPort,
        id,
      );
    return this.getDevice(id);
  }

  deviceDeletionBlockers(
    id: number,
  ): {
    interfaces: number;
    services: number;
    relations: number;
    jumpDevices: number;
  } {
    const interfaceRow = this.database
      .prepare(
        `SELECT COUNT(*) AS count
         FROM interfaces
         WHERE device_id = ?`,
      )
      .get(id) as { count: number };
    const serviceRow = this.database
      .prepare(
        `SELECT COUNT(*) AS count
         FROM services
         WHERE device_id = ?`,
      )
      .get(id) as { count: number };
    const relationRow = this.database
      .prepare(
        `SELECT COUNT(*) AS count FROM relations
         WHERE from_interface_id IN (
           SELECT id FROM interfaces WHERE device_id = ?
         )
         OR to_interface_id IN (
           SELECT id FROM interfaces WHERE device_id = ?
         )
         OR from_service_id IN (
           SELECT id FROM services WHERE device_id = ?
         )
         OR to_service_id IN (
           SELECT id FROM services WHERE device_id = ?
         )`,
      )
      .get(id, id, id, id) as { count: number };
    const jumpRow = this.database
      .prepare(
        "SELECT COUNT(*) AS count FROM devices WHERE jump_device_id = ?",
      )
      .get(id) as { count: number };
    return {
      jumpDevices: asNumber(jumpRow.count),
      interfaces: asNumber(interfaceRow.count),
      services: asNumber(serviceRow.count),
      relations: asNumber(relationRow.count),
    };
  }

  deleteDevice(id: number): boolean {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.database
        .prepare("DELETE FROM device_keys WHERE device_id = ?")
        .run(id);
      const result = this.database
        .prepare("DELETE FROM devices WHERE id = ?")
        .run(id);
      this.database.exec("COMMIT");
      return asNumber(result.changes) > 0;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  listInterfaces(): PortalApiInterface[] {
    return (
      this.database
        .prepare(
          `SELECT id, project_id, device_id, name, kind, network_id, ip, mac, monitor_enabled, properties, plugin_properties, instruction_properties
           FROM interfaces ORDER BY id`,
        )
        .all() as InterfaceRow[]
    ).map(toApiInterface);
  }

  getInterface(id: number): PortalApiInterface | undefined {
    const row = this.database
      .prepare(
        `SELECT id, project_id, device_id, name, kind, network_id, ip, mac, monitor_enabled, properties, plugin_properties, instruction_properties
         FROM interfaces WHERE id = ?`,
      )
      .get(id) as InterfaceRow | undefined;
    return row ? toApiInterface(row) : undefined;
  }

  createInterface(input: PortalInterfaceInput): PortalApiInterface {
    // A create starts with an empty system map: carrying a
    // non-empty pluginProperties here is an ordinary-save change
    // of plugin properties and is rejected like any other.
    assertUserSaveAllowed(
      { pluginProperties: {} },
      input.properties ?? {},
      (input as { pluginProperties?: unknown }).pluginProperties,
    );
    // An interface is part of its device: without an explicit
    // projectId it inherits the device's project.
    const projectId =
      input.projectId ?? this.getDevice(input.deviceId)?.projectId ?? 1;
    const result = this.database
      .prepare(
        `INSERT INTO interfaces (project_id, device_id, name, kind, network_id, ip, mac, monitor_enabled, properties, instruction_properties)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        projectId,
        input.deviceId,
        input.name.trim(),
        input.kind ?? "physical",
        input.networkId,
        nullableText(input.ip),
        nullableText(input.mac),
        input.monitorEnabled === true ? 1 : 0,
        serializeProperties(input.properties ?? {}),
        instructionPropertiesForSave(input) ?? serializeProperties({}),
      );
    return this.getInterface(asNumber(result.lastInsertRowid))!;
  }

  updateInterface(
    id: number,
    input: PortalInterfaceInput,
  ): PortalApiInterface | undefined {
    const currentInterface = this.getInterface(id);
    if (!currentInterface) {
      return undefined;
    }
    // Moving an interface to another device re-parents the
    // services restricted to it, keeping the invariant that
    // a restricted interface belongs to the owning device.
    if (input.deviceId !== currentInterface.deviceId) {
      this.database
        .prepare(
          "UPDATE services SET device_id = ? WHERE interface_id = ?",
        )
        .run(input.deviceId, id);
    }
    this.database
      .prepare(
        `UPDATE interfaces
         SET project_id = COALESCE(?, project_id),
             device_id = ?, name = ?, kind = COALESCE(?, kind),
             network_id = ?, ip = ?, mac = ?,
             monitor_enabled = COALESCE(?, monitor_enabled),
             properties = COALESCE(?, properties),
             instruction_properties = COALESCE(?, instruction_properties)
         WHERE id = ?`,
      )
      .run(
        Object.hasOwn(input, "projectId") ? (input.projectId ?? null) : null,
        input.deviceId,
        input.name.trim(),
        Object.hasOwn(input, "kind") ? (input.kind ?? null) : null,
        input.networkId,
        nullableText(input.ip),
        nullableText(input.mac),
        Object.hasOwn(input, "monitorEnabled")
          ? input.monitorEnabled === false
            ? 0
            : 1
          : null,
        Object.hasOwn(input, "properties")
          ? serializeProperties(assertUserSaveAllowed(currentInterface, input.properties, (input as { pluginProperties?: unknown }).pluginProperties))
          : null,
        instructionPropertiesForSave(input),
        id,
      );
    return this.getInterface(id);
  }

  interfaceServiceCount(id: number): number {
    return (
      this.database
        .prepare(
          "SELECT COUNT(*) AS count FROM services WHERE interface_id = ?",
        )
        .get(id) as { count: number }
    ).count;
  }

  interfaceForwardServiceCount(id: number): number {
    return (
      this.database
        .prepare(
          "SELECT COUNT(*) AS count FROM services WHERE forward_interface_id = ?",
        )
        .get(id) as { count: number }
    ).count;
  }

  interfaceAdminForwardDeviceCount(id: number): number {
    return (
      this.database
        .prepare(
          "SELECT COUNT(*) AS count FROM devices WHERE admin_forward_interface_id = ?",
        )
        .get(id) as { count: number }
    ).count;
  }

  interfaceRelationCount(id: number): number {
    return (
      this.database
        .prepare(
          `SELECT COUNT(*) AS count FROM relations
           WHERE from_interface_id = ? OR to_interface_id = ?`,
        )
        .get(id, id) as { count: number }
    ).count;
  }

  deleteInterface(id: number): boolean {
    return asNumber(
      this.database
        .prepare("DELETE FROM interfaces WHERE id = ?")
        .run(id).changes,
    ) > 0;
  }

  listServices(): PortalApiService[] {
    return (
      this.database
        .prepare(
          `SELECT s.id, s.project_id, s.device_id, s.interface_id, s.petname,
                  s.description, s.announcement, s.port, s.protocol, s.scheme, s.top_path,
                  s.monitor_path, s.service_url, s.ssh_username, s.icon_key, s.favicon_url,
                  s.forward_interface_id, s.forward_port,
                  s.properties, s.plugin_properties, s.instruction_properties, s.sort_order, s.monitor_enabled,
                  i.ip, fi.ip AS forward_ip, mi.ip AS management_ip
           FROM services s
           LEFT JOIN interfaces i ON i.id = s.interface_id
           LEFT JOIN interfaces fi ON fi.id = s.forward_interface_id
           LEFT JOIN devices d ON d.id = s.device_id
           LEFT JOIN interfaces mi ON mi.id = d.management_interface_id
           ORDER BY s.sort_order, s.petname, s.id`,
        )
        .all() as ServiceRow[]
    ).map(toApiService);
  }

  getService(id: number): PortalApiService | undefined {
    return this.listServices().find((service) => service.id === id);
  }

  createService(input: PortalServiceInput): PortalApiService {
    // A create starts with an empty system map: carrying a
    // non-empty pluginProperties here is an ordinary-save change
    // of plugin properties and is rejected like any other.
    assertUserSaveAllowed(
      { pluginProperties: {} },
      input.properties ?? {},
      (input as { pluginProperties?: unknown }).pluginProperties,
    );
    // interfaceId alone derives the owning device; an
    // explicit deviceId is taken as given and the route has
    // already checked the pair invariant (a missing device
    // is a 400 there, and device_id is NOT NULL).
    const deviceId = Object.hasOwn(input, "deviceId")
      ? (input.deviceId ?? null)
      : input.interfaceId != null
        ? (this.getInterface(input.interfaceId)?.deviceId ?? null)
        : null;
    const result = this.database
      .prepare(
        `INSERT INTO services
          (project_id, device_id, interface_id, petname, description, announcement, port, protocol,
           scheme, top_path, monitor_path, service_url, ssh_username, icon_key,
           favicon_url, monitor_enabled, properties, instruction_properties, sort_order,
           forward_interface_id, forward_port)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                 COALESCE(?, (SELECT COALESCE(MAX(sort_order), 0) + 10
                              FROM services WHERE project_id = ?)), ?, ?)`,
      )
      .run(
        input.projectId ?? 1,
        deviceId,
        input.interfaceId ?? null,
        input.petname.trim(),
        nullableText(input.description),
        nullableText(input.announcement),
        input.port,
        input.protocol,
        input.scheme,
        nullableText(input.topPath),
        nullableText(input.monitorPath),
        nullableText(input.serviceUrl),
        nullableText(input.sshUsername),
        normalizeServiceIconReference(input.iconKey, undefined, null),
        null,
        input.monitorEnabled === true ? 1 : 0,
        serializeProperties(input.properties),
        instructionPropertiesForSave(input) ?? serializeProperties({}),
        input.sortOrder ?? null,
        input.projectId ?? 1,
        input.forwardInterfaceId ?? null,
        input.forwardPort ?? null,
      );
    return this.getService(asNumber(result.lastInsertRowid))!;
  }

  updateService(
    id: number,
    input: PortalServiceInput,
  ): PortalApiService | undefined {
    const currentService = this.getService(id);
    if (!currentService) {
      return undefined;
    }
    // Omitted keys keep the stored pair; interfaceId alone
    // re-derives the device, and interfaceId null alone only
    // lifts the restriction. There is no detach: an explicit
    // deviceId null is rejected by the route.
    const nextInterfaceId = Object.hasOwn(input, "interfaceId")
      ? (input.interfaceId ?? null)
      : currentService.interfaceId;
    const nextDeviceId = Object.hasOwn(input, "deviceId")
      ? (input.deviceId ?? null)
      : Object.hasOwn(input, "interfaceId") &&
          nextInterfaceId !== null
        ? (this.getInterface(nextInterfaceId)?.deviceId ?? null)
        : currentService.deviceId;
    this.database
      .prepare(
        `UPDATE services
         SET project_id = COALESCE(?, project_id),
             device_id = ?, interface_id = ?, petname = ?,
             description = ?, announcement = ?, port = ?, protocol = ?, scheme = ?,
             top_path = ?, monitor_path = ?, service_url = ?, ssh_username = ?, icon_key = ?,
             favicon_url = ?,
             monitor_enabled = COALESCE(?, monitor_enabled),
             properties = COALESCE(?, properties),
             instruction_properties = COALESCE(?, instruction_properties),
             sort_order = COALESCE(?, sort_order),
             forward_interface_id = ?,
             forward_port = ?
         WHERE id = ?`,
      )
      .run(
        Object.hasOwn(input, "projectId") ? (input.projectId ?? null) : null,
        nextDeviceId,
        nextInterfaceId,
        input.petname.trim(),
        nullableText(input.description),
        Object.hasOwn(input, "announcement")
          ? nullableText(input.announcement)
          : currentService.announcement,
        input.port,
        input.protocol,
        input.scheme,
        nullableText(input.topPath),
        nullableText(input.monitorPath),
        nullableText(input.serviceUrl),
        nullableText(input.sshUsername),
        normalizeServiceIconReference(input.iconKey, undefined),
        null,
        Object.hasOwn(input, "monitorEnabled")
          ? input.monitorEnabled === false
            ? 0
            : 1
          : null,
        Object.hasOwn(input, "properties")
          ? serializeProperties(assertUserSaveAllowed(currentService, input.properties, (input as { pluginProperties?: unknown }).pluginProperties))
          : null,
        instructionPropertiesForSave(input),
        Object.hasOwn(input, "sortOrder") ? (input.sortOrder ?? null) : null,
        Object.hasOwn(input, "forwardInterfaceId")
          ? (input.forwardInterfaceId ?? null)
          : currentService.forwardInterfaceId,
        Object.hasOwn(input, "forwardPort")
          ? (input.forwardPort ?? null)
          : currentService.forwardPort,
        id,
      );
    return this.getService(id);
  }

  serviceDeletionBlockers(id: number): { relations: number } {
    const row = this.database
      .prepare(
        `SELECT COUNT(*) AS count FROM relations
         WHERE from_service_id = ? OR to_service_id = ?`,
      )
      .get(id, id) as { count: number };
    return { relations: asNumber(row.count) };
  }

  deleteService(id: number): boolean {
    return asNumber(
      this.database.prepare("DELETE FROM services WHERE id = ?").run(id)
        .changes,
    ) > 0;
  }

  listRelations(): PortalApiRelation[] {
    return (
      this.database
        .prepare(
          `${RELATION_SELECT} ORDER BY r.sort_order, r.id`,
        )
        .all() as RelationRow[]
    ).map(toApiRelation);
  }

  getRelation(id: number): PortalApiRelation | undefined {
    const row = this.database
      .prepare(
        `${RELATION_SELECT} WHERE r.id = ?`,
      )
      .get(id) as RelationRow | undefined;
    return row ? toApiRelation(row) : undefined;
  }

  listRelationNames(): PortalApiRelationName[] {
    return (
      this.database
        .prepare(
          `${RELATION_NAME_SELECT}
           GROUP BY n.id
           ORDER BY n.sort_order, n.name, n.id`,
        )
        .all() as RelationNameRow[]
    ).map(toApiRelationName);
  }

  getRelationName(id: number): PortalApiRelationName | undefined {
    const row = this.database
      .prepare(
        `${RELATION_NAME_SELECT}
         WHERE n.id = ?
         GROUP BY n.id`,
      )
      .get(id) as RelationNameRow | undefined;
    return row ? toApiRelationName(row) : undefined;
  }

  findRelationName(name: string): PortalApiRelationName | undefined {
    const row = this.database
      .prepare(
        `${RELATION_NAME_SELECT}
         WHERE n.name = ?
         GROUP BY n.id`,
      )
      .get(name.trim()) as RelationNameRow | undefined;
    return row ? toApiRelationName(row) : undefined;
  }

  createRelationName(
    input: PortalRelationNameInput,
  ): PortalApiRelationName {
    const result = this.database
      .prepare(
        `INSERT INTO relation_names (project_id, name, color, line_start, line_end, sort_order)
         VALUES (?, ?, ?, ?, ?,
                 COALESCE(?, (SELECT COALESCE(MAX(sort_order), 0) + 10
                              FROM relation_names WHERE project_id = ?)))`,
      )
      .run(
        input.projectId ?? 1,
        input.name.trim(),
        input.color.trim(),
        input.lineStart ?? "circle",
        input.lineEnd ?? "circle",
        input.sortOrder ?? null,
        input.projectId ?? 1,
      );
    return this.getRelationName(asNumber(result.lastInsertRowid))!;
  }

  updateRelationName(
    id: number,
    input: PortalRelationNameInput,
  ): PortalApiRelationName | undefined {
    if (!this.getRelationName(id)) {
      return undefined;
    }
    this.database
      .prepare(
        `UPDATE relation_names
         SET project_id = COALESCE(?, project_id),
             name = ?, color = ?,
             line_start = COALESCE(?, line_start),
             line_end = COALESCE(?, line_end),
             sort_order = COALESCE(?, sort_order)
         WHERE id = ?`,
      )
      .run(
        Object.hasOwn(input, "projectId") ? (input.projectId ?? null) : null,
        input.name.trim(),
        input.color.trim(),
        input.lineStart ?? null,
        input.lineEnd ?? null,
        Object.hasOwn(input, "sortOrder") ? (input.sortOrder ?? null) : null,
        id,
      );
    return this.getRelationName(id);
  }

  relationNameDeletionBlocker(id: number): {
    relationCount: number;
  } {
    const row = this.database
      .prepare(
        `SELECT COUNT(*) AS count FROM relations
         WHERE relation_name_id = ?`,
      )
      .get(id) as { count: number };
    return { relationCount: row.count };
  }

  deleteRelationName(id: number): boolean {
    return asNumber(
      this.database
        .prepare("DELETE FROM relation_names WHERE id = ?")
        .run(id).changes,
    ) > 0;
  }

  createRelation(input: PortalRelationInput): PortalApiRelation {
    // A create starts with an empty system map: carrying a
    // non-empty pluginProperties here is an ordinary-save change
    // of plugin properties and is rejected like any other.
    assertUserSaveAllowed(
      { pluginProperties: {} },
      input.properties ?? {},
      (input as { pluginProperties?: unknown }).pluginProperties,
    );
    const relationName = this.findRelationName(input.relationName);
    if (!relationName) {
      throw new Error(`relation name not found: ${input.relationName}`);
    }
    const result = this.database
      .prepare(
        `INSERT INTO relations
          (project_id, relation_name_id, from_interface_id, from_service_id,
           to_interface_id, to_service_id,
           from_label, to_label, properties, instruction_properties, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                 COALESCE(?, (SELECT COALESCE(MAX(sort_order), 0) + 10
                              FROM relations WHERE project_id = ?)))`,
      )
      .run(
        input.projectId ?? 1,
        relationName.id,
        input.fromInterfaceId ?? null,
        input.fromServiceId ?? null,
        input.toInterfaceId ?? null,
        input.toServiceId ?? null,
        input.fromLabel?.trim() ?? "",
        input.toLabel?.trim() ?? "",
        serializeProperties(input.properties),
        instructionPropertiesForSave(input) ?? serializeProperties({}),
        input.sortOrder ?? null,
        input.projectId ?? 1,
      );
    return this.getRelation(asNumber(result.lastInsertRowid))!;
  }

  updateRelation(
    id: number,
    input: PortalRelationInput,
  ): PortalApiRelation | undefined {
    const currentRelation = this.getRelation(id);
    if (!currentRelation) {
      return undefined;
    }
    const relationName = this.findRelationName(input.relationName);
    if (!relationName) {
      throw new Error(`relation name not found: ${input.relationName}`);
    }
    this.database
      .prepare(
        `UPDATE relations
         SET project_id = COALESCE(?, project_id),
             relation_name_id = ?, from_interface_id = ?, from_service_id = ?,
             to_interface_id = ?, to_service_id = ?,
             from_label = ?, to_label = ?,
             properties = COALESCE(?, properties),
             instruction_properties = COALESCE(?, instruction_properties),
             sort_order = COALESCE(?, sort_order)
         WHERE id = ?`,
      )
      .run(
        Object.hasOwn(input, "projectId") ? (input.projectId ?? null) : null,
        relationName.id,
        input.fromInterfaceId ?? null,
        input.fromServiceId ?? null,
        input.toInterfaceId ?? null,
        input.toServiceId ?? null,
        input.fromLabel?.trim() ?? "",
        input.toLabel?.trim() ?? "",
        Object.hasOwn(input, "properties")
          ? serializeProperties(assertUserSaveAllowed(currentRelation, input.properties, (input as { pluginProperties?: unknown }).pluginProperties))
          : null,
        instructionPropertiesForSave(input),
        Object.hasOwn(input, "sortOrder") ? (input.sortOrder ?? null) : null,
        id,
      );
    return this.getRelation(id);
  }

  relationDuplicate(
    relationNameId: number,
    fromInterfaceId: number | null,
    fromServiceId: number | null,
    toInterfaceId: number | null,
    toServiceId: number | null,
    fromLabel: string,
    toLabel: string,
    excludingId?: number,
  ): PortalApiRelation | undefined {
    const row = this.database
      .prepare(
        `${RELATION_SELECT}
         WHERE r.relation_name_id = ?
           AND r.from_interface_id IS ?
           AND r.from_service_id IS ?
           AND r.to_interface_id IS ?
           AND r.to_service_id IS ?
           AND r.from_label = ?
           AND r.to_label = ?
           ${excludingId === undefined ? "" : "AND r.id <> ?"}
         LIMIT 1`,
      )
      .get(
        relationNameId,
        fromInterfaceId,
        fromServiceId,
        toInterfaceId,
        toServiceId,
        fromLabel,
        toLabel,
        ...(excludingId === undefined ? [] : [excludingId]),
      ) as RelationRow | undefined;
    return row ? toApiRelation(row) : undefined;
  }

  deleteRelation(id: number): boolean {
    return asNumber(
      this.database.prepare("DELETE FROM relations WHERE id = ?").run(id).changes,
    ) > 0;
  }

  /**
   * Reads one memo-bearing entity's raw memo state, or undefined
   * when the entity does not exist.
   */
  getMemoState(
    type: MemoEntityType,
    id: number,
  ):
    | {
        properties: PortalProperties;
        pluginProperties: PortalProperties;
        instructionProperties: PortalProperties;
      }
    | undefined {
    const row = this.database
      .prepare(
        `SELECT properties, plugin_properties, instruction_properties FROM ${MEMO_TABLES[type]} WHERE id = ?`,
      )
      .get(id) as
      | {
          properties: string;
          plugin_properties: string | null;
          instruction_properties: string | null;
        }
      | undefined;
    if (!row) {
      return undefined;
    }
    return {
      properties: parseProperties(row.properties),
      pluginProperties: parseProperties(row.plugin_properties),
      instructionProperties: parseProperties(row.instruction_properties),
    };
  }

  private writeMemoState(
    type: MemoEntityType,
    id: number,
    properties: PortalProperties,
    pluginProperties: PortalProperties,
    instructionProperties: PortalProperties,
  ): void {
    this.database
      .prepare(
        `UPDATE ${MEMO_TABLES[type]} SET properties = ?, plugin_properties = ?, instruction_properties = ? WHERE id = ?`,
      )
      .run(
        serializeProperties(properties),
        serializeProperties(pluginProperties),
        serializeProperties(instructionProperties),
        id,
      );
  }

  /**
   * Creates or replaces one plugin property (the dedicated write path
   * used by the plugin-property API and MCP tools). The registry and
   * the user-memo map are independent namespaces: a user memo with
   * the same key is left untouched. Returns the new memo state, or
   * undefined when the entity does not exist.
   */
  setPluginProperty(
    type: MemoEntityType,
    id: number,
    key: string,
    value: string,
  ):
    | { properties: PortalProperties; pluginProperties: PortalProperties }
    | undefined {
    const current = this.getMemoState(type, id);
    if (!current) {
      return undefined;
    }
    const properties: PortalProperties = { ...current.properties };
    const pluginProperties: PortalProperties = {
      ...current.pluginProperties,
      [key]: value,
    };
    this.writeMemoState(
      type,
      id,
      properties,
      pluginProperties,
      current.instructionProperties,
    );
    return { properties, pluginProperties };
  }

  /**
   * Removes one plugin property — the cleanup path for the writer
   * (a plugin or automation); the portal never calls this, it only
   * displays the registry. Returns "deleted", "not-system" (the
   * key is absent from the registry), or undefined when the
   * entity does not exist.
   */
  deletePluginProperty(
    type: MemoEntityType,
    id: number,
    key: string,
  ): "deleted" | "not-system" | undefined {
    const current = this.getMemoState(type, id);
    if (!current) {
      return undefined;
    }
    if (!Object.hasOwn(current.pluginProperties, key)) {
      return "not-system";
    }
    const pluginProperties = { ...current.pluginProperties };
    delete pluginProperties[key];
    this.writeMemoState(
      type,
      id,
      current.properties,
      pluginProperties,
      current.instructionProperties,
    );
    return "deleted";
  }


  traverseRelations(deviceId: number, depth: number) {
    const device = this.getDevice(deviceId);
    if (!device) {
      return undefined;
    }
    const rows = this.database
      .prepare(
        `SELECT * FROM (${RELATION_SELECT})
         WHERE from_device_id = ? OR to_device_id = ?
         ORDER BY sort_order, id`,
      )
      .all(deviceId, deviceId) as RelationRow[];
    const devices = this.listDevices();
    return {
      deviceId,
      depth,
      relations: rows.map((row) => {
        const relation = toApiRelation(row);
        const direction =
          relation.fromDeviceId === deviceId ? "outgoing" : "incoming";
        const relatedDeviceId =
          direction === "outgoing"
            ? relation.toDeviceId
            : relation.fromDeviceId;
        const label =
          (direction === "outgoing"
            ? relation.fromLabel
            : relation.toLabel) || relation.relationName;
        return {
          ...relation,
          direction,
          label,
          relatedDevice:
            devices.find((candidate) => candidate.id === relatedDeviceId) ??
            null,
        };
      }),
    };
  }

  // The settings view is the first project's ouchi (title + global
  // memo) plus the deployment-wide domain: since migration 021 each
  // project holds exactly one ouchi, and /api/settings keeps addressing
  // the default one.
  getSettings(): PortalApiData["settings"] {
    const row = this.database
      .prepare(
        "SELECT domain, status_timeout_seconds FROM settings WHERE id = 1",
      )
      .get() as
      | {
          domain: string;
          status_timeout_seconds: number | null;
        }
      | undefined;
    const project = this.firstProject();
    return {
      domain: row?.domain ?? "ouchi.local",
      title: project?.title ?? "うちのラボ",
      properties: project?.properties ?? {},
      pluginProperties: project?.pluginProperties ?? {},
      instructionProperties: project?.instructionProperties ?? {},
      statusTimeoutSeconds: row?.status_timeout_seconds ?? 300,
    };
  }

  updateSettings(
    title: string,
    properties?: PortalProperties,
    statusTimeoutSeconds?: number,
    pluginProperties?: unknown,
    instructionProperties?: unknown,
  ): PortalApiData["settings"] {
    const project = this.firstProject();
    if (project) {
      const instructions = instructionPropertiesForSave({
        ...(instructionProperties !== undefined
          ? { instructionProperties }
          : {}),
      });
      if (properties === undefined) {
        this.database
          .prepare(
            `UPDATE projects SET title = ?, instruction_properties = COALESCE(?, instruction_properties) WHERE id = ?`,
          )
          .run(title.trim(), instructions, project.id);
      } else {
        // Settings saves are ordinary saves too: the project's
        // plugin properties live in their own map and cannot be
        // rewritten here.
        const merged = assertUserSaveAllowed(
          project,
          properties,
          pluginProperties,
        );
        this.database
          .prepare(
            `UPDATE projects SET title = ?, properties = ?, instruction_properties = COALESCE(?, instruction_properties) WHERE id = ?`,
          )
          .run(
            title.trim(),
            serializeProperties(merged),
            instructions,
            project.id,
          );
      }
    }
    if (statusTimeoutSeconds !== undefined) {
      // The settings row is a singleton; create it on first use so a
      // timeout update never silently goes nowhere.
      this.database
        .prepare(
          `INSERT INTO settings (id, status_timeout_seconds) VALUES (1, ?)
           ON CONFLICT(id) DO UPDATE SET status_timeout_seconds = excluded.status_timeout_seconds`,
        )
        .run(statusTimeoutSeconds);
    }
    return this.getSettings();
  }

  // Registered plugins (migration 033): deployment-wide, managed in
  // the management screen. The plugin's own information is written by
  // updatePluginInfo when its join event arrives.
  listPlugins(): PluginRecord[] {
    const rows = this.database
      .prepare(
        "SELECT id, port, name, display_name, description, icon, settings_port, settings_path, actions, property_schema, created_at FROM plugins ORDER BY id",
      )
      .all() as Array<{
      id: number;
      port: number | null;
      name: string | null;
      display_name: string | null;
      description: string | null;
      icon: string | null;
      settings_port: number | null;
      settings_path: string | null;
      actions: string;
      property_schema: string;
      created_at: number;
    }>;
    return rows.map((row) => ({
      id: row.id,
      port: row.port,
      name: row.name,
      displayName: row.display_name,
      description: row.description,
      icon: row.icon,
      settingsPort: row.settings_port,
      settingsPath: row.settings_path,
      actions: parsePluginActions(row.actions),
      propertySchema: parsePluginPropertySchema(row.property_schema),
      createdAt: row.created_at,
    }));
  }

  getPlugin(id: number): PluginRecord | null {
    return this.listPlugins().find((plugin) => plugin.id === id) ?? null;
  }

  createPlugin(port: number): PluginRecord {
    const result = this.database
      .prepare("INSERT INTO plugins (port, created_at) VALUES (?, ?)")
      .run(port, Date.now());
    return this.getPlugin(Number(result.lastInsertRowid))!;
  }

  deletePlugin(id: number): boolean {
    const result = this.database
      .prepare("DELETE FROM plugins WHERE id = ?")
      .run(id);
    return result.changes > 0;
  }

  updatePluginInfo(id: number, info: PluginInfoInput): PluginRecord | null {
    this.database
      .prepare(
        `UPDATE plugins SET name = ?, display_name = ?,
         description = ?, icon = ?, settings_port = ?,
         settings_path = ?, actions = ?, property_schema = ?
         WHERE id = ?`,
      )
      .run(
        info.name ?? null,
        info.displayName ?? null,
        info.description ?? null,
        info.icon ?? null,
        info.settingsPort ?? null,
        info.settingsPath ?? null,
        JSON.stringify(info.actions ?? []),
        JSON.stringify(info.propertySchema ?? {}),
        id,
      );
    return this.getPlugin(id);
  }

  getPortalData(): PortalApiData {
    return {
      version: 2,
      projects: this.listProjects(),
      networks: this.listNetworks(),
      devices: this.listDevices(),
      services: this.listServices(),
      relationNames: this.listRelationNames(),
      relations: this.listRelations(),
      settings: this.getSettings(),
    };
  }
}
