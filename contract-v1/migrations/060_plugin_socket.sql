-- Migration 060 (2026-12-22): plugin registration gains an
-- optional Unix socket name (a plain file name inside the
-- shared socket directory). Co-located plugins that share the
-- directory with ouchi (the bundled pochi) receive mail-slot
-- events over the socket instead of a published host port;
-- the port stays as the fallback for plugins that only
-- publish one. The bundled pochi row (name 'pochi' on the
-- default port 8091) is pointed at its well-known socket so
-- existing installs switch over without re-registering.
-- The server checks PRAGMA table_info(plugins) for the socket
-- column before applying this migration.

ALTER TABLE plugins ADD COLUMN socket TEXT;

UPDATE plugins
SET socket = 'pochi.sock'
WHERE name = 'pochi' AND port = 8091 AND socket IS NULL;

CREATE UNIQUE INDEX plugins_socket_unique
  ON plugins (socket) WHERE socket IS NOT NULL;
