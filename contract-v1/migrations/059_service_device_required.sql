-- Migration 059 (2026-12-20): orphan services are abolished.
-- Every service belongs to a device (SaaS services belong to
-- a pseudo-device), so services.device_id becomes NOT NULL
-- via a table rebuild. Rows that still name an interface
-- derive their device from it first; a row with neither
-- fails the rebuild instead of being silently dropped, so
-- reassign or delete orphan services before upgrading. The
-- server checks PRAGMA table_info(services) for the NOT NULL
-- flag on device_id before applying this migration.

PRAGMA foreign_keys = OFF;

BEGIN IMMEDIATE;

UPDATE services
SET device_id = (
  SELECT interfaces.device_id
  FROM interfaces
  WHERE interfaces.id = services.interface_id
)
WHERE device_id IS NULL AND interface_id IS NOT NULL;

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
  announcement TEXT,
  device_id INTEGER NOT NULL REFERENCES devices(id)
);
INSERT INTO services_new (
  id, interface_id, petname, description, port, protocol,
  scheme, service_url, top_path, monitor_path, icon_key,
  favicon_url, properties, project_id, ssh_username,
  sort_order, monitor_enabled, plugin_properties,
  instruction_properties, forward_interface_id, forward_port,
  announcement, device_id
)
SELECT
  id, interface_id, petname, description, port, protocol,
  scheme, service_url, top_path, monitor_path, icon_key,
  favicon_url, properties, project_id, ssh_username,
  sort_order, monitor_enabled, plugin_properties,
  instruction_properties, forward_interface_id, forward_port,
  announcement, device_id
FROM services;
DROP TABLE services;
ALTER TABLE services_new RENAME TO services;

COMMIT;

PRAGMA foreign_keys = ON;
