-- Migration 046 (2026-12-12): the device and network note
-- columns are renamed to description, matching the API field
-- description and the management screen label 説明. The old name
-- collided with the メモ (properties) category in the
-- management screen. The server checks PRAGMA table_info for
-- the old note column on each table before applying this
-- migration. ALTER TABLE ... RENAME COLUMN needs SQLite 3.25+;
-- the bundled node:sqlite is far newer, and no index or
-- constraint names either column, so plain renames are safe.
-- (ssh_keys.note is a different field and keeps its name.)

ALTER TABLE devices RENAME COLUMN note TO description;
ALTER TABLE networks RENAME COLUMN note TO description;
