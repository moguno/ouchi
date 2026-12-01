-- Migration 027 (2026-12-01): services lose their subdomain and
-- enabled flag. Both existed for the subdomain redirector
-- (<subdomain>.ouchi.local), which was abandoned when mDNS turned
-- out to have no wildcard support; service URLs are built from the
-- interface IP and port, and nothing reads the enabled flag. The
-- service name (petname) becomes the single display name: rows whose
-- petname is empty inherit their subdomain as the name so no service
-- becomes nameless. The table is rebuilt without the two columns.
-- The server checks PRAGMA table_info(services) for the subdomain
-- column before applying this migration.
-- relations references services(id) (migration 017), so the rename
-- must not rewrite those references (legacy_alter_table) and foreign
-- key enforcement is paused while the old table is dropped.

PRAGMA foreign_keys = OFF;
PRAGMA legacy_alter_table = ON;

ALTER TABLE services RENAME TO services_old;

CREATE TABLE services (
  id INTEGER PRIMARY KEY,
  interface_id INTEGER NOT NULL REFERENCES interfaces(id),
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
  project_id INTEGER NOT NULL DEFAULT 1,
  username TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

INSERT INTO services
  (id, interface_id, petname, description, port, protocol,
   scheme, service_url, top_path, monitor_path, icon_key, favicon_url,
   properties, project_id, username, sort_order)
SELECT id, interface_id,
       CASE WHEN petname IS NULL OR petname = '' THEN subdomain ELSE petname END,
       description, port, protocol,
       scheme, service_url, top_path, monitor_path, icon_key, favicon_url,
       properties, project_id, username, sort_order
FROM services_old;

DROP TABLE services_old;

PRAGMA legacy_alter_table = OFF;
PRAGMA foreign_keys = ON;
