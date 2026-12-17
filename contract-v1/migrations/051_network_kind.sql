-- Migration 051 (2026-12-17): networks gain a kind
-- (local / trunk / internet / vpn). The icon is derived from
-- the kind and never stored; the kind is never inferred from
-- the name. Existing rows start as local. The ledger format
-- advances to ouchi-ledger/24 with the network key kind
-- (omitted when local).
-- The server checks PRAGMA table_info(networks) for the kind
-- column before applying this migration.

ALTER TABLE networks ADD COLUMN kind TEXT NOT NULL DEFAULT 'local';
