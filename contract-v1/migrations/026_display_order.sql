-- Migration 026 (2026-11-30): devices, services and relation_names gain
-- a display order (sort_order), joining networks (migration 016).
-- Smaller values display first; duplicates are allowed and ties fall
-- back to the display name, then id. Existing rows are spaced by id,
-- the same way migration 016 seeded networks. The server checks
-- PRAGMA table_info(devices) for the sort_order column before applying
-- this migration.

ALTER TABLE devices ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
UPDATE devices SET sort_order = id * 10;

ALTER TABLE services ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
UPDATE services SET sort_order = id * 10;

ALTER TABLE relation_names ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
UPDATE relation_names SET sort_order = id * 10;
