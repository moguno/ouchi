-- Migration 024 (2026-11-29): networks gain DHCP pool ranges, stored
-- as a JSON array of {"start": "...", "end": "..."} IPv4 pairs. The
-- IPAM view subtracts these ranges from the free address space; the
-- ranges are edited from the management screen's per-network DHCP
-- dialog. Existing networks start with no ranges.
-- The server checks PRAGMA table_info(networks) before applying this
-- migration.
ALTER TABLE networks ADD COLUMN dhcp_ranges TEXT NOT NULL DEFAULT '[]';
