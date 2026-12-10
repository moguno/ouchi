-- Migration 033 (2026-12-08): registered plugins for the mail-slot
-- event feature. A plugin is a separate program on the same host that
-- the user registered in the management screen by its mail-slot URL.
-- ouchi posts events (connect / tick / targets-changed / commit
-- requests) to the slot; the plugin's own information (name,
-- description, settings-screen port/path) arrives later in its join
-- event and is cached here. Registrations are deployment-wide, not
-- per-project. Runtime liveness (last successful tick) is in-memory
-- only and is NOT stored.
-- The server checks sqlite_master for this table before applying.

CREATE TABLE IF NOT EXISTS plugins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slot_url TEXT NOT NULL UNIQUE,
  name TEXT,
  description TEXT,
  icon TEXT,
  settings_port INTEGER,
  settings_path TEXT,
  created_at INTEGER NOT NULL
);
