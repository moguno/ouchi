-- Migration 050 (2026-12-17): services gain a forward
-- (port-forward) source: forward_interface_id references an
-- interface in the same project (typically the VM host's LAN
-- interface) and forward_port is the forwarded port on it.
-- The pair is both set or both null, and mutually exclusive
-- with an explicit service_url; violations are rejected at
-- write time by the API (400). An interface referenced as a
-- forward source cannot be deleted (409). Existing rows stay
-- null. The ledger format advances to ouchi-ledger/23 with
-- the service keys forwardInterface / forwardPort.
-- The server checks PRAGMA table_info(services) for the
-- forward_interface_id column before applying this migration.

ALTER TABLE services ADD COLUMN forward_interface_id INTEGER;
ALTER TABLE services ADD COLUMN forward_port INTEGER;
