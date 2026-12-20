-- Migration 057 (2026-12-20): a service may have no owning
-- interface (orphan service). services.interface_id becomes
-- nullable; the table is rebuilt because SQLite cannot drop a
-- NOT NULL constraint in place. Existing rows keep their
-- interface. The server checks PRAGMA table_info(services)
-- for the NOT NULL flag before applying this migration.

PRAGMA foreign_keys = OFF;

CREATE TABLE services_new (
  id INTEGER PRIMARY KEY,
  interface_id INTEGER REFERENCES interfaces(id),
  petname TEXT,
  description TEXT,
  port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
  protocol TEXT NOT NULL CHECK (protocol IN ('tcp', 'udp')),
  scheme TEXT NOT NULL DEFAULT 'http'
    CHECK (scheme IN ('http', 'https', 'none', 'ssh', 'rdp')),
  service_url TEXT,
  top_path TEXT,
  monitor_path TEXT,
  icon_key TEXT,
  favicon_url TEXT,
  properties TEXT NOT NULL DEFAULT '{}',
  project_id INTEGER NOT NULL DEFAULT 1,
  ssh_username TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  monitor_enabled INTEGER NOT NULL DEFAULT 0,
  plugin_properties TEXT,
  instruction_properties TEXT NOT NULL DEFAULT '{}',
  forward_interface_id INTEGER,
  forward_port INTEGER,
  announcement TEXT
);
INSERT INTO services_new (
  id, interface_id, petname, description, port, protocol,
  scheme, service_url, top_path, monitor_path, icon_key,
  favicon_url, properties, project_id, ssh_username,
  sort_order, monitor_enabled, plugin_properties,
  instruction_properties, forward_interface_id, forward_port,
  announcement
)
SELECT
  id, interface_id, petname, description, port, protocol,
  scheme, service_url, top_path, monitor_path, icon_key,
  favicon_url, properties, project_id, ssh_username,
  sort_order, monitor_enabled, plugin_properties,
  instruction_properties, forward_interface_id, forward_port,
  announcement
FROM services;
DROP TABLE services;
ALTER TABLE services_new RENAME TO services;

PRAGMA foreign_keys = ON;
