-- Migration 028 (2026-12-04): the status feature's staleness timeout
-- is a deployment-wide setting, so it lives on the singleton settings
-- row. The status values themselves are runtime-only (in-memory on
-- the server) and are NOT stored in the database; this column is the
-- status feature's only schema change. Default 300 seconds.
-- The server checks PRAGMA table_info(settings) for this column
-- before applying this migration.

ALTER TABLE settings ADD COLUMN status_timeout_seconds INTEGER NOT NULL DEFAULT 300;
