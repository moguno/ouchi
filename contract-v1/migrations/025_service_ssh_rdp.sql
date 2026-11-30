-- Migration 025 (2026-11-30): services gain SSH and RDP link kinds and a
-- username for them. The scheme CHECK from the base schema only allowed
-- http/https (it also blocked 'none', which the app layer already used),
-- so the table is rebuilt with the full scheme set
-- ('http', 'https', 'none', 'ssh', 'rdp') and a nullable username column
-- (used by ssh/rdp; NULL for other schemes). The server checks
-- PRAGMA table_info(services) for the username column before applying
-- this migration.
-- relations references services(id) (migration 017), so the rename must
-- not rewrite those references (legacy_alter_table) and foreign key
-- enforcement is paused while the old table is dropped.

PRAGMA foreign_keys = OFF;
PRAGMA legacy_alter_table = ON;

ALTER TABLE services RENAME TO services_old;

CREATE TABLE services (
  id INTEGER PRIMARY KEY,
  interface_id INTEGER NOT NULL REFERENCES interfaces(id),
  subdomain TEXT UNIQUE NOT NULL,
  petname TEXT,
  description TEXT,
  port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
  protocol TEXT NOT NULL CHECK (protocol IN ('tcp', 'udp')),
  scheme TEXT NOT NULL DEFAULT 'http' CHECK (scheme IN ('http', 'https', 'none', 'ssh', 'rdp')),
  service_url TEXT,
  top_path TEXT,
  monitor_path TEXT,
  icon_key TEXT,
  favicon_url TEXT,
  properties TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1,
  project_id INTEGER NOT NULL DEFAULT 1,
  username TEXT
);

INSERT INTO services
  (id, interface_id, subdomain, petname, description, port, protocol,
   scheme, service_url, top_path, monitor_path, icon_key, favicon_url,
   properties, enabled, project_id, username)
SELECT id, interface_id, subdomain, petname, description, port, protocol,
       scheme, service_url, top_path, monitor_path, icon_key, favicon_url,
       properties, enabled, project_id, NULL
FROM services_old;

DROP TABLE services_old;

PRAGMA legacy_alter_table = OFF;
PRAGMA foreign_keys = ON;
