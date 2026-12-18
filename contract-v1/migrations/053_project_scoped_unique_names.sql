-- Migration 053 (2026-12-18): name uniqueness becomes
-- project-scoped. networks.name, devices.hostname and
-- relation_names.name were globally unique (pre-project schema;
-- migration 019 added project_id without rescoping), so the
-- same name could not be reused in another project. Each table
-- is rebuilt with UNIQUE (project_id, name/hostname).
-- projects.name stays globally unique: it is the identifier
-- the ledger YAML header uses to name a project.
-- Existing rows satisfy global uniqueness, so they satisfy the
-- composite constraints too. IDs and references are preserved.
-- Note: once same-name rows exist across projects, older
-- versions (global unique) can no longer open the database.
-- The server checks sqlite_master for the composite constraint
-- before applying this migration.

PRAGMA foreign_keys = OFF;

CREATE TABLE networks_new (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  cidr TEXT,
  accent TEXT,
  description TEXT,
  properties TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  project_id INTEGER NOT NULL DEFAULT 1,
  dhcp_ranges TEXT NOT NULL DEFAULT '[]',
  plugin_properties TEXT,
  instruction_properties TEXT NOT NULL DEFAULT '{}',
  kind TEXT NOT NULL DEFAULT 'local',
  UNIQUE (project_id, name)
);
INSERT INTO networks_new (
  id, name, cidr, accent, description, properties, sort_order,
  project_id, dhcp_ranges, plugin_properties,
  instruction_properties, kind
)
SELECT
  id, name, cidr, accent, description, properties, sort_order,
  project_id, dhcp_ranges, plugin_properties,
  instruction_properties, kind
FROM networks;
DROP TABLE networks;
ALTER TABLE networks_new RENAME TO networks;

CREATE TABLE devices_new (
  id INTEGER PRIMARY KEY,
  hostname TEXT NOT NULL,
  petname TEXT,
  category TEXT NOT NULL DEFAULT 'physical'
    CHECK (category IN ('network', 'physical', 'vm', 'service')),
  ssh_user TEXT,
  ssh_port INTEGER CHECK (ssh_port BETWEEN 1 AND 65535),
  meter_enabled INTEGER NOT NULL DEFAULT 1,
  description TEXT,
  properties TEXT NOT NULL DEFAULT '{}',
  project_id INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  management_interface_id INTEGER,
  ssh_enabled INTEGER NOT NULL DEFAULT 1,
  admin_web_enabled INTEGER NOT NULL DEFAULT 0,
  admin_web_scheme TEXT
    CHECK (admin_web_scheme IN ('http', 'https')),
  admin_web_port INTEGER
    CHECK (admin_web_port BETWEEN 1 AND 65535),
  plugin_properties TEXT,
  instruction_properties TEXT NOT NULL DEFAULT '{}',
  sftp_enabled INTEGER NOT NULL DEFAULT 1,
  monitor_enabled INTEGER NOT NULL DEFAULT 1,
  jump_device_id INTEGER,
  admin_forward_interface_id INTEGER,
  admin_forward_port INTEGER,
  UNIQUE (project_id, hostname)
);
INSERT INTO devices_new (
  id, hostname, petname, category, ssh_user, ssh_port,
  meter_enabled, description, properties, project_id, sort_order,
  management_interface_id, ssh_enabled, admin_web_enabled,
  admin_web_scheme, admin_web_port, plugin_properties,
  instruction_properties, sftp_enabled, monitor_enabled,
  jump_device_id, admin_forward_interface_id, admin_forward_port
)
SELECT
  id, hostname, petname, category, ssh_user, ssh_port,
  meter_enabled, description, properties, project_id, sort_order,
  management_interface_id, ssh_enabled, admin_web_enabled,
  admin_web_scheme, admin_web_port, plugin_properties,
  instruction_properties, sftp_enabled, monitor_enabled,
  jump_device_id, admin_forward_interface_id, admin_forward_port
FROM devices;
DROP TABLE devices;
ALTER TABLE devices_new RENAME TO devices;

CREATE TABLE relation_names_new (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  line_start TEXT NOT NULL DEFAULT 'circle'
    CHECK (line_start IN ('none', 'arrow', 'circle', 'square', 'diamond')),
  line_end TEXT NOT NULL DEFAULT 'circle'
    CHECK (line_end IN ('none', 'arrow', 'circle', 'square', 'diamond')),
  project_id INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (project_id, name)
);
INSERT INTO relation_names_new (
  id, name, color, line_start, line_end, project_id, sort_order
)
SELECT
  id, name, color, line_start, line_end, project_id, sort_order
FROM relation_names;
DROP TABLE relation_names;
ALTER TABLE relation_names_new RENAME TO relation_names;

PRAGMA foreign_keys = ON;
