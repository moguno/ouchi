-- Migration 035 (2026-12-09): the device connect menu's switches.
-- The portal's per-device connect button offers SSH/SFTP and the
-- device's admin web UI; which entries appear is configured on
-- the device itself, next to its information-retrieval settings.
-- ssh_enabled defaults to on so every device that shows the
-- button today keeps it; the admin web UI is opt-in (scheme and
-- port stay NULL until registered). The SSH flag governs the
-- connect menu only — monitoring (checkers reading the SSH port
-- from targets) is unaffected.
ALTER TABLE devices ADD COLUMN ssh_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE devices ADD COLUMN admin_web_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE devices ADD COLUMN admin_web_scheme TEXT
  CHECK (admin_web_scheme IN ('http', 'https'));
ALTER TABLE devices ADD COLUMN admin_web_port INTEGER
  CHECK (admin_web_port BETWEEN 1 AND 65535);
