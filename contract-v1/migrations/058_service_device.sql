-- Migration 058 (2026-12-20): services become subordinate to
-- a device. services.device_id is the owner (null = orphan
-- service); interface_id becomes an optional restriction to
-- one interface of that device. Existing rows derive the
-- device from their interface; orphan rows stay null. The
-- ledger format stays ouchi-ledger/27 (not yet released):
-- the device key is emitted whenever set and the interface
-- key only when restricted. The server checks PRAGMA
-- table_info(services) for the device_id column before
-- applying this migration.

ALTER TABLE services
  ADD COLUMN device_id INTEGER REFERENCES devices(id);

UPDATE services
SET device_id = (
  SELECT interfaces.device_id
  FROM interfaces
  WHERE interfaces.id = services.interface_id
)
WHERE interface_id IS NOT NULL;
