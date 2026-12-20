-- Migration 056 (2026-12-20): devices gain an optional
-- icon_key (a PortalIconReference: url:<URL> or
-- iconify:<prefix>:<name>; null = the category default icon
-- derived on the display side, never stored). Existing rows
-- stay null. The ledger format stays ouchi-ledger/27 (not
-- yet released) with the device key iconKey (omitted when
-- null); older documents simply have no device iconKey.
-- The server checks PRAGMA table_info(devices) for the
-- icon_key column before applying this migration.

ALTER TABLE devices ADD COLUMN icon_key TEXT;
