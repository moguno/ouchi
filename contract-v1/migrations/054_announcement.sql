-- Migration 054 (2026-12-20): devices and services gain an
-- announcement: one human-written line (at most 100 characters,
-- enforced at write time by the API) shown as a speech bubble,
-- alternating with alarm bubbles. Null = no announcement;
-- existing rows stay null. The ledger format advances to
-- ouchi-ledger/26 with the device/service key announcement
-- (omitted when null).
-- The server checks PRAGMA table_info(devices) for the
-- announcement column before applying this migration.

ALTER TABLE devices ADD COLUMN announcement TEXT;
ALTER TABLE services ADD COLUMN announcement TEXT;
