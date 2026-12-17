-- Migration 052 (2026-12-18): devices gain an admin-web
-- forward (port-forward) source pair: admin_forward_interface_id
-- references an interface in the same project (typically the
-- jump host's LAN interface) and admin_forward_port is the
-- forwarded port on it. The pair is both set or both null;
-- violations are rejected at write time by the API (400). It
-- applies to the admin web URL only (SSH reachability is the
-- jump device's job). An interface referenced as an admin
-- forward source cannot be deleted (409). Existing rows stay
-- null. The ledger format advances to ouchi-ledger/25 with the
-- device keys adminForwardInterface / adminForwardPort.
-- The server checks PRAGMA table_info(devices) for the
-- admin_forward_interface_id column before applying this
-- migration.

ALTER TABLE devices ADD COLUMN admin_forward_interface_id INTEGER;
ALTER TABLE devices ADD COLUMN admin_forward_port INTEGER;
