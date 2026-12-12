-- Migration 043 (2026-12-12): relations lose the structured
-- destination port and protocol (migration 018). The fields were
-- never used for display or monitoring and production rows are
-- all NULL, so they are abolished outright (user decision).
-- DROP COLUMN cannot remove them because the table's CHECK and
-- UNIQUE constraints reference both columns, so the table is
-- rebuilt without them, mirroring 018. The API and the ledger
-- YAML ignore port/protocol keys from older clients/documents.

CREATE TABLE relations_new (
  id INTEGER PRIMARY KEY,
  relation_name_id INTEGER NOT NULL REFERENCES relation_names(id),
  from_interface_id INTEGER REFERENCES interfaces(id),
  from_service_id INTEGER REFERENCES services(id),
  to_interface_id INTEGER REFERENCES interfaces(id),
  to_service_id INTEGER REFERENCES services(id),
  from_label TEXT NOT NULL DEFAULT '',
  to_label TEXT NOT NULL DEFAULT '',
  properties TEXT NOT NULL DEFAULT '{}',
  project_id INTEGER NOT NULL DEFAULT 1,
  plugin_properties TEXT,
  instruction_properties TEXT NOT NULL DEFAULT '{}',
  CHECK ((from_interface_id IS NULL) <> (from_service_id IS NULL)),
  CHECK ((to_interface_id IS NULL) <> (to_service_id IS NULL)),
  CHECK (
    from_interface_id IS NULL
    OR to_interface_id IS NULL
    OR from_interface_id <> to_interface_id
  ),
  CHECK (
    from_service_id IS NULL
    OR to_service_id IS NULL
    OR from_service_id <> to_service_id
  ),
  UNIQUE (
    relation_name_id,
    from_interface_id,
    from_service_id,
    to_interface_id,
    to_service_id,
    from_label,
    to_label
  )
);

INSERT INTO relations_new (
  id, relation_name_id, from_interface_id, from_service_id,
  to_interface_id, to_service_id, from_label, to_label, properties,
  project_id, plugin_properties, instruction_properties
)
SELECT
  id, relation_name_id, from_interface_id, from_service_id,
  to_interface_id, to_service_id, from_label, to_label, properties,
  project_id, plugin_properties, instruction_properties
FROM relations;

DROP TABLE relations;
ALTER TABLE relations_new RENAME TO relations;
