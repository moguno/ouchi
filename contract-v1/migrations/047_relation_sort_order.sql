-- Migration 047 (2026-12-16): relations gain a display order
-- (sort_order), joining networks (016), devices / services /
-- relation_names (026). Smaller values display first; duplicates
-- are allowed and ties fall back to id. Existing rows are spaced
-- by id within each project. The ledger YAML carries no
-- sortOrder key for relations: export order is the order, and
-- import reassigns it by appearance (ouchi-ledger/21 unchanged).
-- The server checks PRAGMA table_info(relations) for the
-- sort_order column before applying this migration.

ALTER TABLE relations ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
UPDATE relations
SET sort_order = (
  SELECT COUNT(*) * 10
  FROM relations AS earlier
  WHERE earlier.project_id = relations.project_id
    AND earlier.id <= relations.id
);
