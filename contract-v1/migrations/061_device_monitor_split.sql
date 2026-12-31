-- Migration 061 (2026-12-28): the device monitoring switch
-- splits in two — active_enabled (reachability) and
-- status_enabled (status / info retrieval, services
-- included). Existing rows inherit the combined
-- monitor_enabled value for both. monitor_enabled stays as
-- the compatibility column and is kept at the OR of the two
-- on every write. The ledger format advances to
-- ouchi-ledger/28 (activeEnabled / statusEnabled keys,
-- emitted only when false; a pre-/28 monitorEnabled sets
-- both). The server checks PRAGMA table_info(devices) for
-- the active_enabled column before applying this migration.

ALTER TABLE devices ADD COLUMN active_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE devices ADD COLUMN status_enabled INTEGER NOT NULL DEFAULT 1;
UPDATE devices
   SET active_enabled = monitor_enabled,
       status_enabled = monitor_enabled;
