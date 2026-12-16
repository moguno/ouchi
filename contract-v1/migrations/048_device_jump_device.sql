-- Migration 048 (2026-12-16): devices gain a jump (bastion)
-- device reference. jump_device_id points at another device in
-- the same project that SSH connections hop through; null means
-- a direct connection. Self references, cross-project references
-- and cycles are rejected at write time by the API (400), and a
-- device referenced as a jump device cannot be deleted (409).
-- Existing rows stay null. The ledger format advances to
-- ouchi-ledger/22 with the device key jumpDevice.
-- The server checks PRAGMA table_info(devices) for the
-- jump_device_id column before applying this migration.

ALTER TABLE devices ADD COLUMN jump_device_id INTEGER;
