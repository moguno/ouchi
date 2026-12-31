import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { projectColorFromName } from "../src/portal/colorValue";

export type DbOptions = {
  filename?: string;
  schemaPath?: string;
  seedPath?: string;
  devicePetnameMigrationPath?: string;
  relationNamesMigrationPath?: string;
  relationPlaceholdersMigrationPath?: string;
  relationLabelsMigrationPath?: string;
  interfacesMigrationPath?: string;
  interfaceMacMigrationPath?: string;
  interfaceDropLabelMigrationPath?: string;
  networkAccentMigrationPath?: string;
  deviceDropIsVmMigrationPath?: string;
  relationNameLineEndsMigrationPath?: string;
  serviceIconChoicesMigrationPath?: string;
  relationPropertiesMigrationPath?: string;
  networkSettingsPropertiesMigrationPath?: string;
  networkSortOrderMigrationPath?: string;
  relationServiceEndpointsMigrationPath?: string;
  projectsMigrationPath?: string;
  interfacePropertiesMigrationPath?: string;
  projectOuchiMigrationPath?: string;
  projectColorMigrationPath?: string;
  metaMigrationPath?: string;
  networkDhcpRangesMigrationPath?: string;
  serviceSshRdpMigrationPath?: string;
  displayOrderMigrationPath?: string;
  serviceDropSubdomainMigrationPath?: string;
  statusTimeoutSettingMigrationPath?: string;
  monitorFlagsMigrationPath?: string;
  statusCardKeysMigrationPath?: string;
  deviceInfoInterfaceMigrationPath?: string;
  deviceInfoIpOnlyMigrationPath?: string;
  deviceConnectMenuMigrationPath?: string;
  pluginPropertiesMigrationPath?: string;
  deviceManagementInterfaceMigrationPath?: string;
  instructionPropertiesMigrationPath?: string;
  deviceMenuSplitMigrationPath?: string;
  pluginsMigrationPath?: string;
  pluginActionsMigrationPath?: string;
  dropStatusCardKeysMigrationPath?: string;
  interfaceKindMigrationPath?: string;
  pluginPropertySchemaMigrationPath?: string;
  dropRelationPortProtocolMigrationPath?: string;
  pluginPortMigrationPath?: string;
  serviceSshUsernameMigrationPath?: string;
  deviceNetworkDescriptionMigrationPath?: string;
  relationSortOrderMigrationPath?: string;
  deviceJumpDeviceMigrationPath?: string;
  reportsMigrationPath?: string;
  serviceForwardMigrationPath?: string;
  networkKindMigrationPath?: string;
  deviceAdminForwardMigrationPath?: string;
  projectScopedUniqueNamesMigrationPath?: string;
  announcementMigrationPath?: string;
  networkIconMigrationPath?: string;
  deviceIconMigrationPath?: string;
  orphanServiceMigrationPath?: string;
  serviceDeviceMigrationPath?: string;
  serviceDeviceRequiredMigrationPath?: string;
  pluginSocketMigrationPath?: string;
  deviceMonitorSplitMigrationPath?: string;
};

export function applySchemaAndMigrations(
  database: DatabaseSync,
  options: DbOptions,
): void {
  const root = process.cwd();
      const schemaPath =
        options.schemaPath ?? resolve(root, "contract-v1", "schema.sql");
      const seedPath =
        options.seedPath ?? resolve(root, "contract-v1", "seed.sql");
      database.exec(readFileSync(schemaPath, "utf8"));
      const devicePetnameMigrationPath =
        options.devicePetnameMigrationPath ??
        resolve(
          root,
          "contract-v1",
          "migrations",
          "001_add_device_petname.sql",
        );
      const deviceColumns = database
        .prepare("PRAGMA table_info(devices)")
        .all() as Array<{ name: string }>;
      if (!deviceColumns.some((column) => column.name === "petname")) {
        database.exec(readFileSync(devicePetnameMigrationPath, "utf8"));
      }
      const ensureColumn = (
        table: "devices" | "services",
        column: "properties",
        migrationFile: string,
      ) => {
        const columns = database
          .prepare(`PRAGMA table_info(${table})`)
          .all() as Array<{ name: string }>;
        if (!columns.some((item) => item.name === column)) {
          database.exec(
            readFileSync(
              resolve(root, "contract-v1", "migrations", migrationFile),
              "utf8",
            ),
          );
        }
      };
      ensureColumn("devices", "properties", "002_add_device_properties.sql");
      ensureColumn("services", "properties", "003_add_service_properties.sql");
      let relationColumns = database
        .prepare("PRAGMA table_info(relations)")
        .all() as Array<{ name: string }>;
      if (relationColumns.some((column) => column.name === "tag")) {
        const relationNamesMigrationPath =
          options.relationNamesMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "004_relation_names.sql",
          );
        database.exec(readFileSync(relationNamesMigrationPath, "utf8"));
        relationColumns = database
          .prepare("PRAGMA table_info(relations)")
          .all() as Array<{ name: string }>;
      }
      if (
        (!relationColumns.some(
          (column) => column.name === "from_placeholder",
        ) ||
          !relationColumns.some(
            (column) => column.name === "to_placeholder",
          )) &&
        // Databases born from the current schema already carry the label
        // columns that supersede placeholders; they must skip this step.
        !relationColumns.some((column) => column.name === "from_label")
      ) {
        const relationPlaceholdersMigrationPath =
          options.relationPlaceholdersMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "005_relation_placeholders.sql",
          );
        database.exec(
          readFileSync(relationPlaceholdersMigrationPath, "utf8"),
        );
        relationColumns = database
          .prepare("PRAGMA table_info(relations)")
          .all() as Array<{ name: string }>;
      }
      const relationNameColumns = database
        .prepare("PRAGMA table_info(relation_names)")
        .all() as Array<{ name: string }>;
      if (
        relationColumns.some(
          (column) => column.name === "from_placeholder",
        ) ||
        relationNameColumns.some((column) => column.name === "from_label")
      ) {
        const relationLabelsMigrationPath =
          options.relationLabelsMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "006_relation_labels.sql",
          );
        database.exec(
          readFileSync(relationLabelsMigrationPath, "utf8"),
        );
      }

      const legacyMembershipTable = database
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'device_networks'",
        )
        .get() as { name: string } | undefined;
      if (legacyMembershipTable) {
        const interfacesMigrationPath =
          options.interfacesMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "007_interfaces.sql",
          );
        database.exec(readFileSync(interfacesMigrationPath, "utf8"));
      }

      const interfaceColumns = database
        .prepare("PRAGMA table_info(interfaces)")
        .all() as Array<{ name: string }>;
      if (!interfaceColumns.some((column) => column.name === "mac")) {
        const interfaceMacMigrationPath =
          options.interfaceMacMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "008_interface_mac.sql",
          );
        database.exec(readFileSync(interfaceMacMigrationPath, "utf8"));
      }

      const interfaceColumnsAfterMac = database
        .prepare("PRAGMA table_info(interfaces)")
        .all() as Array<{ name: string }>;
      if (interfaceColumnsAfterMac.some((column) => column.name === "label")) {
        const interfaceDropLabelMigrationPath =
          options.interfaceDropLabelMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "009_interface_drop_label.sql",
          );
        database.exec(
          readFileSync(interfaceDropLabelMigrationPath, "utf8"),
        );
      }

      const legacyAccent = database
        .prepare(
          "SELECT COUNT(*) AS count FROM networks WHERE accent IN ('blue', 'green', 'orange', 'violet', 'slate')",
        )
        .get() as { count: number };
      if (legacyAccent.count > 0) {
        const networkAccentMigrationPath =
          options.networkAccentMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "010_network_accent_color.sql",
          );
        database.exec(readFileSync(networkAccentMigrationPath, "utf8"));
      }

      const deviceColumnsCurrent = database
        .prepare("PRAGMA table_info(devices)")
        .all() as Array<{ name: string }>;
      if (deviceColumnsCurrent.some((column) => column.name === "is_vm")) {
        const deviceDropIsVmMigrationPath =
          options.deviceDropIsVmMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "011_device_drop_is_vm.sql",
          );
        database.exec(readFileSync(deviceDropIsVmMigrationPath, "utf8"));
      }

      const relationNameColumnsCurrent = database
        .prepare("PRAGMA table_info(relation_names)")
        .all() as Array<{ name: string }>;
      if (
        !relationNameColumnsCurrent.some(
          (column) => column.name === "line_start",
        )
      ) {
        const relationNameLineEndsMigrationPath =
          options.relationNameLineEndsMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "012_relation_name_line_ends.sql",
          );
        database.exec(
          readFileSync(relationNameLineEndsMigrationPath, "utf8"),
        );
      }

      const legacyIconRow = database
        .prepare(
          `SELECT COUNT(*) AS count FROM services
           WHERE icon_key LIKE 'generic:%'
             OR icon_key LIKE 'preset:%'
             OR icon_key LIKE 'dashboard:%'
             OR icon_key = ''
             OR (icon_key NOT LIKE '%:%' AND icon_key <> 'favicon')`,
        )
        .get() as { count: number };
      if (legacyIconRow.count > 0) {
        const serviceIconChoicesMigrationPath =
          options.serviceIconChoicesMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "013_service_icon_choices.sql",
          );
        database.exec(
          readFileSync(serviceIconChoicesMigrationPath, "utf8"),
        );
      }

      const relationColumnsCurrent = database
        .prepare("PRAGMA table_info(relations)")
        .all() as Array<{ name: string }>;
      if (
        !relationColumnsCurrent.some((column) => column.name === "properties")
      ) {
        const relationPropertiesMigrationPath =
          options.relationPropertiesMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "014_relation_properties.sql",
          );
        database.exec(
          readFileSync(relationPropertiesMigrationPath, "utf8"),
        );
      }

      const networkColumnsCurrent = database
        .prepare("PRAGMA table_info(networks)")
        .all() as Array<{ name: string }>;
      if (
        !networkColumnsCurrent.some((column) => column.name === "properties")
      ) {
        const networkSettingsPropertiesMigrationPath =
          options.networkSettingsPropertiesMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "015_network_settings_properties.sql",
          );
        database.exec(
          readFileSync(networkSettingsPropertiesMigrationPath, "utf8"),
        );
      }
      if (
        !networkColumnsCurrent.some((column) => column.name === "sort_order")
      ) {
        const networkSortOrderMigrationPath =
          options.networkSortOrderMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "016_network_sort_order.sql",
          );
        database.exec(
          readFileSync(networkSortOrderMigrationPath, "utf8"),
        );
      }
      const relationColumnsFor017 = database
        .prepare("PRAGMA table_info(relations)")
        .all() as Array<{ name: string }>;
      if (
        !relationColumnsFor017.some(
          (column) => column.name === "from_service_id",
        )
      ) {
        const relationServiceEndpointsMigrationPath =
          options.relationServiceEndpointsMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "017_relation_service_endpoints.sql",
          );
        database.exec(
          readFileSync(relationServiceEndpointsMigrationPath, "utf8"),
        );
      }

      const projectsTable = database
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'projects'",
        )
        .get() as { name: string } | undefined;
      if (!projectsTable) {
        const projectsMigrationPath =
          options.projectsMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "019_projects.sql",
          );
        database.exec(readFileSync(projectsMigrationPath, "utf8"));
      }

      const interfaceColumnsCurrent = database
        .prepare("PRAGMA table_info(interfaces)")
        .all() as Array<{ name: string }>;
      if (
        !interfaceColumnsCurrent.some((column) => column.name === "properties")
      ) {
        const interfacePropertiesMigrationPath =
          options.interfacePropertiesMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "020_interface_properties.sql",
          );
        database.exec(
          readFileSync(interfacePropertiesMigrationPath, "utf8"),
        );
      }

      const projectColumnsCurrent = database
        .prepare("PRAGMA table_info(projects)")
        .all() as Array<{ name: string }>;
      if (
        !projectColumnsCurrent.some((column) => column.name === "title")
      ) {
        const projectOuchiMigrationPath =
          options.projectOuchiMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "021_project_ouchi.sql",
          );
        database.exec(readFileSync(projectOuchiMigrationPath, "utf8"));
      }

      const projectColumnsWithColor = database
        .prepare("PRAGMA table_info(projects)")
        .all() as Array<{ name: string }>;
      if (
        !projectColumnsWithColor.some((column) => column.name === "color")
      ) {
        const projectColorMigrationPath =
          options.projectColorMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "022_project_color.sql",
          );
        database.exec(readFileSync(projectColorMigrationPath, "utf8"));
      }
      // Backfill: a project's color is decided at creation from its
      // name. Rows that predate the column (or a seed) carry the
      // empty default and receive the same derivation here.
      const colorlessProjects = database
        .prepare("SELECT id, name FROM projects WHERE color = ''")
        .all() as Array<{ id: number; name: string }>;
      const backfillColor = database.prepare(
        "UPDATE projects SET color = ? WHERE id = ?",
      );
      for (const project of colorlessProjects) {
        backfillColor.run(projectColorFromName(project.name), project.id);
      }

      const metaTable = database
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'",
        )
        .get() as { name: string } | undefined;
      if (!metaTable) {
        const metaMigrationPath =
          options.metaMigrationPath ??
          resolve(root, "contract-v1", "migrations", "023_meta.sql");
        database.exec(readFileSync(metaMigrationPath, "utf8"));
      }

      const networkColumnsWithDhcp = database
        .prepare("PRAGMA table_info(networks)")
        .all() as Array<{ name: string }>;
      if (
        !networkColumnsWithDhcp.some((column) => column.name === "dhcp_ranges")
      ) {
        const networkDhcpRangesMigrationPath =
          options.networkDhcpRangesMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "024_network_dhcp_ranges.sql",
          );
        database.exec(readFileSync(networkDhcpRangesMigrationPath, "utf8"));
      }

      const serviceColumns = database
        .prepare("PRAGMA table_info(services)")
        .all() as Array<{ name: string }>;
      if (
        !serviceColumns.some(
          (column) =>
            column.name === "username" || column.name === "ssh_username",
        )
      ) {
        const serviceSshRdpMigrationPath =
          options.serviceSshRdpMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "025_service_ssh_rdp.sql",
          );
        database.exec(readFileSync(serviceSshRdpMigrationPath, "utf8"));
      }

      const deviceColumnsForOrder = database
        .prepare("PRAGMA table_info(devices)")
        .all() as Array<{ name: string }>;
      if (!deviceColumnsForOrder.some((column) => column.name === "sort_order")) {
        const displayOrderMigrationPath =
          options.displayOrderMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "026_display_order.sql",
          );
        database.exec(readFileSync(displayOrderMigrationPath, "utf8"));
      }

      const serviceColumnsForDrop = database
        .prepare("PRAGMA table_info(services)")
        .all() as Array<{ name: string }>;
      if (serviceColumnsForDrop.some((column) => column.name === "subdomain")) {
        const serviceDropSubdomainMigrationPath =
          options.serviceDropSubdomainMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "027_service_drop_subdomain.sql",
          );
        database.exec(
          readFileSync(serviceDropSubdomainMigrationPath, "utf8"),
        );
      }

      const settingsColumns = database
        .prepare("PRAGMA table_info(settings)")
        .all() as Array<{ name: string }>;
      if (
        !settingsColumns.some(
          (column) => column.name === "status_timeout_seconds",
        )
      ) {
        const statusTimeoutSettingMigrationPath =
          options.statusTimeoutSettingMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "028_status_timeout_setting.sql",
          );
        database.exec(
          readFileSync(statusTimeoutSettingMigrationPath, "utf8"),
        );
      }

      const interfaceColumnsForMonitor = database
        .prepare("PRAGMA table_info(interfaces)")
        .all() as Array<{ name: string }>;
      if (
        !interfaceColumnsForMonitor.some(
          (column) => column.name === "monitor_enabled",
        )
      ) {
        const monitorFlagsMigrationPath =
          options.monitorFlagsMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "029_monitor_flags.sql",
          );
        database.exec(readFileSync(monitorFlagsMigrationPath, "utf8"));
      }

      if (
        !settingsColumns.some((column) => column.name === "status_card_keys")
      ) {
        const statusCardKeysMigrationPath =
          options.statusCardKeysMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "030_status_card_keys.sql",
          );
        database.exec(readFileSync(statusCardKeysMigrationPath, "utf8"));
      }

      let deviceColumnsForInfo = database
        .prepare("PRAGMA table_info(devices)")
        .all() as Array<{ name: string }>;
      if (
        !deviceColumnsForInfo.some(
          (column) => column.name === "info_interface_id",
        ) &&
        !deviceColumnsForInfo.some(
          (column) => column.name === "management_interface_id",
        )
      ) {
        const deviceInfoInterfaceMigrationPath =
          options.deviceInfoInterfaceMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "031_device_info_interface.sql",
          );
        database.exec(
          readFileSync(deviceInfoInterfaceMigrationPath, "utf8"),
        );
        deviceColumnsForInfo = database
          .prepare("PRAGMA table_info(devices)")
          .all() as Array<{ name: string }>;
      }
      if (
        deviceColumnsForInfo.some((column) => column.name === "info_port")
      ) {
        const deviceInfoIpOnlyMigrationPath =
          options.deviceInfoIpOnlyMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "032_device_info_ip_only.sql",
          );
        database.exec(readFileSync(deviceInfoIpOnlyMigrationPath, "utf8"));
      }
      if (
        !deviceColumnsForInfo.some(
          (column) => column.name === "ssh_enabled",
        )
      ) {
        const deviceConnectMenuMigrationPath =
          options.deviceConnectMenuMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "035_device_connect_menu.sql",
          );
        database.exec(
          readFileSync(deviceConnectMenuMigrationPath, "utf8"),
        );
      }
      if (
        !deviceColumnsForInfo.some(
          (column) => column.name === "plugin_properties",
        )
      ) {
        const pluginPropertiesMigrationPath =
          options.pluginPropertiesMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "036_plugin_properties.sql",
          );
        database.exec(readFileSync(pluginPropertiesMigrationPath, "utf8"));
      }
      if (
        deviceColumnsForInfo.some(
          (column) => column.name === "info_interface_id",
        ) &&
        !deviceColumnsForInfo.some(
          (column) => column.name === "management_interface_id",
        )
      ) {
        const deviceManagementInterfaceMigrationPath =
          options.deviceManagementInterfaceMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "037_device_management_interface.sql",
          );
        database.exec(
          readFileSync(deviceManagementInterfaceMigrationPath, "utf8"),
        );
        deviceColumnsForInfo = database
          .prepare("PRAGMA table_info(devices)")
          .all() as Array<{ name: string }>;
      }
      if (
        !deviceColumnsForInfo.some(
          (column) => column.name === "instruction_properties",
        )
      ) {
        const instructionPropertiesMigrationPath =
          options.instructionPropertiesMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "038_instruction_properties.sql",
          );
        database.exec(
          readFileSync(instructionPropertiesMigrationPath, "utf8"),
        );
      }

      if (
        !deviceColumnsForInfo.some(
          (column) => column.name === "sftp_enabled",
        )
      ) {
        const deviceMenuSplitMigrationPath =
          options.deviceMenuSplitMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "039_device_menu_split.sql",
          );
        database.exec(readFileSync(deviceMenuSplitMigrationPath, "utf8"));
      }

      const pluginTable = database
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'plugins'",
        )
        .get() as { name: string } | undefined;
      if (!pluginTable) {
        const pluginsMigrationPath =
          options.pluginsMigrationPath ??
          resolve(root, "contract-v1", "migrations", "033_plugins.sql");
        database.exec(readFileSync(pluginsMigrationPath, "utf8"));
      }

      const pluginColumns = database
        .prepare("PRAGMA table_info(plugins)")
        .all() as Array<{ name: string }>;
      if (
        pluginColumns.length > 0 &&
        !pluginColumns.some((column) => column.name === "actions")
      ) {
        const pluginActionsMigrationPath =
          options.pluginActionsMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "034_plugin_actions.sql",
          );
        database.exec(readFileSync(pluginActionsMigrationPath, "utf8"));
      }

      // The display profile's column (030) is dropped again by
      // 040: the profile was abolished in favour of the reported
      // `important` flag (2026-12-10). Runs after 030 above, so a
      // database of any age converges to no column.
      const settingsColumnsAfter = database
        .prepare("PRAGMA table_info(settings)")
        .all() as Array<{ name: string }>;
      if (
        settingsColumnsAfter.some(
          (column) => column.name === "status_card_keys",
        )
      ) {
        const dropStatusCardKeysMigrationPath =
          options.dropStatusCardKeysMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "040_drop_status_card_keys.sql",
          );
        database.exec(readFileSync(dropStatusCardKeysMigrationPath, "utf8"));
      }

      const interfaceColumnsForKind = database
        .prepare("PRAGMA table_info(interfaces)")
        .all() as Array<{ name: string }>;
      if (
        !interfaceColumnsForKind.some((column) => column.name === "kind")
      ) {
        const interfaceKindMigrationPath =
          options.interfaceKindMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "041_interface_kind.sql",
          );
        database.exec(readFileSync(interfaceKindMigrationPath, "utf8"));
      }

      const pluginColumnsForSchema = database
        .prepare("PRAGMA table_info(plugins)")
        .all() as Array<{ name: string }>;
      if (
        !pluginColumnsForSchema.some(
          (column) => column.name === "property_schema",
        )
      ) {
        const pluginPropertySchemaMigrationPath =
          options.pluginPropertySchemaMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "042_plugin_property_schema.sql",
          );
        database.exec(
          readFileSync(pluginPropertySchemaMigrationPath, "utf8"),
        );
      }

      // Relations' destination port/protocol (018) are abolished
      // (2026-12-12): unused for display and monitoring. The
      // initial schema no longer creates the columns and 018 is
      // no longer applied, so only older databases carry them;
      // 043 rebuilds the table without them.
      const relationColumnsFor043 = database
        .prepare("PRAGMA table_info(relations)")
        .all() as Array<{ name: string }>;
      if (
        relationColumnsFor043.some((column) => column.name === "port")
      ) {
        const dropRelationPortProtocolMigrationPath =
          options.dropRelationPortProtocolMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "043_drop_relation_port_protocol.sql",
          );
        database.exec(
          readFileSync(dropRelationPortProtocolMigrationPath, "utf8"),
        );
      }

      // Plugin registration is port-only (044, 2026-12-12): the
      // table is rebuilt without slot_url, reading existing rows
      // across (announced settings port first, then the URL's
      // port; undeterminable rows keep port NULL and receive no
      // deliveries).
      const pluginColumnsForPort = database
        .prepare("PRAGMA table_info(plugins)")
        .all() as Array<{ name: string }>;
      if (
        pluginColumnsForPort.some((column) => column.name === "slot_url")
      ) {
        const pluginPortMigrationPath =
          options.pluginPortMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "044_plugin_port.sql",
          );
        database.exec(readFileSync(pluginPortMigrationPath, "utf8"));
      }

      // The service username column is renamed to ssh_username
      // (045, 2026-12-12), matching the API field sshUsername.
      const serviceColumnsForSshUsername = database
        .prepare("PRAGMA table_info(services)")
        .all() as Array<{ name: string }>;
      if (
        serviceColumnsForSshUsername.some(
          (column) => column.name === "username",
        )
      ) {
        const serviceSshUsernameMigrationPath =
          options.serviceSshUsernameMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "045_service_ssh_username.sql",
          );
        database.exec(
          readFileSync(serviceSshUsernameMigrationPath, "utf8"),
        );
      }

      // The device and network note columns are renamed to
      // description (046, 2026-12-12), matching the API field
      // description. Applied per table so a partially migrated
      // database still converges.
      for (const table of ["devices", "networks"] as const) {
        const columns = database
          .prepare(`PRAGMA table_info(${table})`)
          .all() as Array<{ name: string }>;
        if (columns.some((column) => column.name === "note")) {
          const migrationPath =
            options.deviceNetworkDescriptionMigrationPath ??
            resolve(
              root,
              "contract-v1",
              "migrations",
              "046_device_network_description.sql",
            );
          const statement = readFileSync(migrationPath, "utf8")
            .split(";")
            .find((part) =>
              part.includes(`ALTER TABLE ${table} RENAME COLUMN`),
            );
          if (statement) {
            database.exec(`${statement};`);
          }
        }
      }

      // Relations gain a display order (047, 2026-12-16), like
      // the other entities. Existing rows are spaced by id
      // within each project; the ledger YAML carries the order
      // by array position only (ouchi-ledger/21 unchanged).
      const relationColumnsFor047 = database
        .prepare("PRAGMA table_info(relations)")
        .all() as Array<{ name: string }>;
      if (
        !relationColumnsFor047.some(
          (column) => column.name === "sort_order",
        )
      ) {
        const relationSortOrderMigrationPath =
          options.relationSortOrderMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "047_relation_sort_order.sql",
          );
        database.exec(
          readFileSync(relationSortOrderMigrationPath, "utf8"),
        );
      }

      // Devices gain a jump (bastion) device reference (048,
      // 2026-12-16): jump_device_id, null = direct connection.
      // Existing rows stay null.
      const deviceColumnsFor048 = database
        .prepare("PRAGMA table_info(devices)")
        .all() as Array<{ name: string }>;
      if (
        !deviceColumnsFor048.some(
          (column) => column.name === "jump_device_id",
        )
      ) {
        const deviceJumpDeviceMigrationPath =
          options.deviceJumpDeviceMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "048_device_jump_device.sql",
          );
        database.exec(
          readFileSync(deviceJumpDeviceMigrationPath, "utf8"),
        );
      }

      // Plugin report inbox (049, 2026-12-17): reports are
      // operational history in the database, outside the ledger
      // YAML. Applied when the table is missing.
      const reportsTable = database
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'reports'",
        )
        .get() as { name: string } | undefined;
      if (!reportsTable) {
        const reportsMigrationPath =
          options.reportsMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "049_reports.sql",
          );
        database.exec(readFileSync(reportsMigrationPath, "utf8"));
      }

      // Services gain a forward (port-forward) source pair
      // (050, 2026-12-17): forward_interface_id + forward_port,
      // both null when unset.
      const serviceColumnsFor050 = database
        .prepare("PRAGMA table_info(services)")
        .all() as Array<{ name: string }>;
      if (
        !serviceColumnsFor050.some(
          (column) => column.name === "forward_interface_id",
        )
      ) {
        const serviceForwardMigrationPath =
          options.serviceForwardMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "050_service_forward.sql",
          );
        database.exec(
          readFileSync(serviceForwardMigrationPath, "utf8"),
        );
      }

      // Networks gain a kind (051, 2026-12-17):
      // local / trunk / internet / vpn, existing rows local.
      const networkColumnsFor051 = database
        .prepare("PRAGMA table_info(networks)")
        .all() as Array<{ name: string }>;
      if (
        !networkColumnsFor051.some((column) => column.name === "kind")
      ) {
        const networkKindMigrationPath =
          options.networkKindMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "051_network_kind.sql",
          );
        database.exec(readFileSync(networkKindMigrationPath, "utf8"));
      }

      // Devices gain an admin-web forward source pair (052,
      // 2026-12-18): admin_forward_interface_id +
      // admin_forward_port, both null when unset.
      const deviceColumnsFor052 = database
        .prepare("PRAGMA table_info(devices)")
        .all() as Array<{ name: string }>;
      if (
        !deviceColumnsFor052.some(
          (column) => column.name === "admin_forward_interface_id",
        )
      ) {
        const deviceAdminForwardMigrationPath =
          options.deviceAdminForwardMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "052_device_admin_forward.sql",
          );
        database.exec(
          readFileSync(deviceAdminForwardMigrationPath, "utf8"),
        );
      }

      // Name uniqueness becomes project-scoped (053, 2026-12-18):
      // networks.name / devices.hostname / relation_names.name
      // move from global UNIQUE to UNIQUE (project_id, ...), so
      // another project may reuse the same name. Detected by the
      // composite constraint in the networks table definition.
      const networksTableSql = database
        .prepare(
          "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'networks'",
        )
        .get() as { sql: string } | undefined;
      if (
        networksTableSql &&
        !networksTableSql.sql.includes("UNIQUE (project_id")
      ) {
        const projectScopedUniqueNamesMigrationPath =
          options.projectScopedUniqueNamesMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "053_project_scoped_unique_names.sql",
          );
        database.exec(
          readFileSync(projectScopedUniqueNamesMigrationPath, "utf8"),
        );
      }

      // Devices and services gain an announcement (054,
      // 2026-12-20): one human-written line shown as a speech
      // bubble. Existing rows stay null.
      const deviceColumnsFor054 = database
        .prepare("PRAGMA table_info(devices)")
        .all() as Array<{ name: string }>;
      if (
        !deviceColumnsFor054.some(
          (column) => column.name === "announcement",
        )
      ) {
        const announcementMigrationPath =
          options.announcementMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "054_announcement.sql",
          );
        database.exec(readFileSync(announcementMigrationPath, "utf8"));
      }

      // Networks trade their kind for an optional icon_key
      // (055, 2026-12-20): non-local kinds convert to the icon
      // they used to derive, local becomes null, and the kind
      // column is dropped.
      const networkColumnsFor055 = database
        .prepare("PRAGMA table_info(networks)")
        .all() as Array<{ name: string }>;
      if (
        !networkColumnsFor055.some(
          (column) => column.name === "icon_key",
        )
      ) {
        const networkIconMigrationPath =
          options.networkIconMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "055_network_icon.sql",
          );
        database.exec(readFileSync(networkIconMigrationPath, "utf8"));
      }

      // Devices gain an optional icon_key (056, 2026-12-20):
      // null keeps the category default icon, derived on the
      // display side and never stored. Existing rows stay null.
      const deviceColumnsFor056 = database
        .prepare("PRAGMA table_info(devices)")
        .all() as Array<{ name: string }>;
      if (
        !deviceColumnsFor056.some(
          (column) => column.name === "icon_key",
        )
      ) {
        const deviceIconMigrationPath =
          options.deviceIconMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "056_device_icon.sql",
          );
        database.exec(readFileSync(deviceIconMigrationPath, "utf8"));
      }

      // Services may have no owning interface (057, 2026-12-20):
      // interface_id becomes nullable via a table rebuild.
      const serviceColumnsFor057 = database
        .prepare("PRAGMA table_info(services)")
        .all() as Array<{ name: string; notnull: number }>;
      if (
        serviceColumnsFor057.some(
          (column) =>
            column.name === "interface_id" && column.notnull === 1,
        )
      ) {
        const orphanServiceMigrationPath =
          options.orphanServiceMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "057_orphan_service.sql",
          );
        database.exec(readFileSync(orphanServiceMigrationPath, "utf8"));
      }

      // Services become subordinate to a device (058,
      // 2026-12-20): device_id is the owner, interface_id an
      // optional restriction within it. Existing rows derive
      // the device from their interface.
      const serviceColumnsFor058 = database
        .prepare("PRAGMA table_info(services)")
        .all() as Array<{ name: string }>;
      if (
        !serviceColumnsFor058.some(
          (column) => column.name === "device_id",
        )
      ) {
        const serviceDeviceMigrationPath =
          options.serviceDeviceMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "058_service_device.sql",
          );
        database.exec(readFileSync(serviceDeviceMigrationPath, "utf8"));
      }

      // Orphan services are abolished (059, 2026-12-20):
      // device_id becomes NOT NULL via a table rebuild. A
      // row with neither device nor interface fails the
      // rebuild rather than being dropped.
      const serviceColumnsFor059 = database
        .prepare("PRAGMA table_info(services)")
        .all() as Array<{ name: string; notnull: number }>;
      if (
        serviceColumnsFor059.some(
          (column) =>
            column.name === "device_id" && column.notnull === 0,
        )
      ) {
        const serviceDeviceRequiredMigrationPath =
          options.serviceDeviceRequiredMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "059_service_device_required.sql",
          );
        database.exec(
          readFileSync(serviceDeviceRequiredMigrationPath, "utf8"),
        );
      }

      // Plugin registration gains an optional Unix socket name
      // (060, 2026-12-22): co-located plugins sharing the socket
      // directory with ouchi receive events over the socket;
      // the host port stays as the fallback.
      const pluginColumnsForSocket = database
        .prepare("PRAGMA table_info(plugins)")
        .all() as Array<{ name: string }>;
      if (
        pluginColumnsForSocket.length > 0 &&
        !pluginColumnsForSocket.some((column) => column.name === "socket")
      ) {
        const pluginSocketMigrationPath =
          options.pluginSocketMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "060_plugin_socket.sql",
          );
        database.exec(readFileSync(pluginSocketMigrationPath, "utf8"));
      }

      // The device monitoring switch splits into active_enabled
      // (reachability) and status_enabled (status / info)
      // (061, 2026-12-28): existing rows inherit monitor_enabled
      // for both, and monitor_enabled stays as the OR.
      const deviceColumnsFor061 = database
        .prepare("PRAGMA table_info(devices)")
        .all() as Array<{ name: string }>;
      if (
        !deviceColumnsFor061.some(
          (column) => column.name === "active_enabled",
        )
      ) {
        const deviceMonitorSplitMigrationPath =
          options.deviceMonitorSplitMigrationPath ??
          resolve(
            root,
            "contract-v1",
            "migrations",
            "061_device_monitor_split.sql",
          );
        database.exec(
          readFileSync(deviceMonitorSplitMigrationPath, "utf8"),
        );
      }

      // The seed is a first-run convenience only. Once a ledger has
      // been seeded (or populated), the 'seeded' marker keeps it from
      // ever coming back — even when the user deletes every project
      // and network on purpose.
      const seeded = database
        .prepare("SELECT value FROM meta WHERE key = 'seeded'")
        .get() as { value: string } | undefined;
      const row = database
        .prepare("SELECT COUNT(*) AS count FROM networks")
        .get() as { count: number };
      if (row.count === 0 && !seeded) {
        database.exec(readFileSync(seedPath, "utf8"));
        // The seed runs after the color backfill above, so its
        // project would keep the empty default until the next
        // restart — and export an empty settings.color that the
        // import then has to derive. Derive it here instead.
        const seedColorlessProjects = database
          .prepare("SELECT id, name FROM projects WHERE color = ''")
          .all() as Array<{ id: number; name: string }>;
        const seedBackfillColor = database.prepare(
          "UPDATE projects SET color = ? WHERE id = ?",
        );
        for (const project of seedColorlessProjects) {
          seedBackfillColor.run(
            projectColorFromName(project.name),
            project.id,
          );
        }
        // The bundled pochi is registered by default in the
        // initial database (port 8091, 2026-12-12; socket
        // pochi.sock since 2026-12-22, with the port kept as
        // the fallback). It is part of the seed only: existing
        // databases are untouched, and unregistering it never
        // brings it back.
        database
          .prepare(
            "INSERT INTO plugins (port, socket, created_at) VALUES (8091, 'pochi.sock', ?)",
          )
          .run(Date.now());
        database
          .prepare(
            "INSERT OR IGNORE INTO meta (key, value) VALUES ('seeded', '1')",
          )
          .run();
      } else if (row.count > 0 && !seeded) {
        database
          .prepare(
            "INSERT OR IGNORE INTO meta (key, value) VALUES ('seeded', '1')",
          )
          .run();
      }
}
