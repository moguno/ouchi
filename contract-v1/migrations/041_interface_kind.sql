-- Interface kind (2026-12-11): what sort of interface this is,
-- for display (icon) and bookkeeping. Existing rows are physical.
ALTER TABLE interfaces ADD COLUMN kind TEXT NOT NULL DEFAULT 'physical'
  CHECK (kind IN ('physical', 'logical', 'bridge', 'lag',
                  'wireguard', 'vlan', 'tailscale', 'vpn', 'internet'));
