-- Migration 039 (2026-12-09): split the connect menu's SFTP entry
-- out of ssh_enabled, and add the device-level monitoring switch.
-- sftp_enabled starts as a copy of ssh_enabled so every device
-- keeps exactly the menu it shows today; afterwards the two flags
-- are independent. monitor_enabled defaults to on: a device takes
-- part in monitoring (targets and status judgement) unless the
-- user turns it off in the device settings.
ALTER TABLE devices ADD COLUMN sftp_enabled INTEGER NOT NULL DEFAULT 1;
UPDATE devices SET sftp_enabled = ssh_enabled;
ALTER TABLE devices ADD COLUMN monitor_enabled INTEGER NOT NULL DEFAULT 1;
