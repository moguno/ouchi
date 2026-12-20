-- Migration 055 (2026-12-20): networks lose their kind
-- (local / trunk / internet / vpn) in favour of an optional
-- icon_key (a PortalIconReference: url:<URL> or
-- iconify:<prefix>:<name>; null = default icon). Non-local
-- kinds convert to the icon they used to derive; local
-- becomes null. The ledger format advances to
-- ouchi-ledger/27 with the network key iconKey (omitted
-- when null); the kind key is retired.
-- The server checks PRAGMA table_info(networks) for the
-- icon_key column before applying this migration.

ALTER TABLE networks ADD COLUMN icon_key TEXT;
UPDATE networks SET icon_key = CASE kind
  WHEN 'trunk' THEN 'iconify:mdi:transit-connection-variant'
  WHEN 'internet' THEN 'iconify:mdi:web'
  WHEN 'vpn' THEN 'iconify:mdi:shield-lock-outline'
  ELSE NULL
END;
ALTER TABLE networks DROP COLUMN kind;
