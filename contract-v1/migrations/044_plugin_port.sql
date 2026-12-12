-- Migration 044 (2026-12-12): plugin registration becomes
-- port-only. Plugins are co-located with ouchi (2026-12-08), so
-- the registration is just the host port the plugin publishes;
-- ouchi delivers events to http://<delivery host>:<port>/events
-- (delivery host defaults to host.docker.internal, overridable
-- with OUCHI_PLUGIN_HOST; the shipped compose file maps it via
-- extra_hosts). Remote URL registration is abolished (breaking
-- change).
--
-- Existing rows are read across: the announced settings port
-- wins when present (the bundled pochi was registered by its
-- container-internal URL http://ouchi-pochi:8080 while publishing
-- 8091 on the host), otherwise the port is extracted from the
-- old slot URL. Rows whose port cannot be determined keep
-- port NULL and stay registered but undeliverable. When two rows
-- map to the same port, the older row keeps it and the rest
-- become NULL.
-- The server checks the plugins table for slot_url first.

CREATE TABLE plugins_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  port INTEGER UNIQUE,
  name TEXT,
  description TEXT,
  icon TEXT,
  settings_port INTEGER,
  settings_path TEXT,
  created_at INTEGER NOT NULL,
  actions TEXT NOT NULL DEFAULT '[]',
  display_name TEXT,
  property_schema TEXT NOT NULL DEFAULT '{}'
);

WITH mapped AS (
  SELECT
    *,
    COALESCE(
      settings_port,
      CASE
        WHEN port_text <> ''
          AND port_text NOT GLOB '*[^0-9]*'
          AND CAST(port_text AS INTEGER) BETWEEN 1 AND 65535
        THEN CAST(port_text AS INTEGER)
      END
    ) AS mapped_port
  FROM (
    SELECT
      *,
      CASE
        WHEN instr(host_port, ':') > 0
        THEN substr(host_port, instr(host_port, ':') + 1)
        ELSE ''
      END AS port_text
    FROM (
      SELECT
        *,
        CASE
          WHEN instr(rest, '/') > 0
          THEN substr(rest, 1, instr(rest, '/') - 1)
          ELSE rest
        END AS host_port
      FROM (
        SELECT
          *,
          CASE
            WHEN instr(slot_url, '://') > 0
            THEN substr(slot_url, instr(slot_url, '://') + 3)
            ELSE slot_url
          END AS rest
        FROM plugins
      )
    )
  )
)
INSERT INTO plugins_new (
  id, port, name, description, icon, settings_port, settings_path,
  created_at, actions, display_name, property_schema
)
SELECT
  id,
  CASE
    WHEN mapped_port IS NOT NULL
      AND id = (
        SELECT MIN(other.id) FROM mapped AS other
        WHERE other.mapped_port = mapped.mapped_port
      )
    THEN mapped_port
  END,
  name, description, icon, settings_port, settings_path,
  created_at, actions, display_name, property_schema
FROM mapped;

DROP TABLE plugins;
ALTER TABLE plugins_new RENAME TO plugins;
