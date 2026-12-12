-- Migration 045 (2026-12-12): the service username column is
-- renamed to ssh_username, matching the API field sshUsername
-- and the management screen label SSHUsername. The value is the
-- login name used to build ssh:// (and sftp:// / .rdp) links.
-- The server checks PRAGMA table_info(services) for the old
-- username column before applying this migration.
-- ALTER TABLE ... RENAME COLUMN needs SQLite 3.25+; the bundled
-- node:sqlite is far newer, and no index or constraint names the
-- column, so a plain rename is safe.

ALTER TABLE services RENAME COLUMN username TO ssh_username;
