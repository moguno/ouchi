-- Migration 049 (2026-12-17): plugin report inbox. Reports are
-- operational data (history), not ledger data: they live in the
-- database so they survive restarts, never enter the ledger
-- YAML, and are deleted together with their project. The
-- (source, event_id) pair is the CloudEvents idempotency key.
-- The server checks sqlite_master for the reports table before
-- applying this migration.

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  plugin_id INTEGER,
  sender_name TEXT,
  device_id INTEGER,
  request_id TEXT,
  level TEXT NOT NULL DEFAULT 'info',
  title TEXT NOT NULL,
  subject TEXT,
  blocks TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_time TEXT,
  received_at TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0,
  UNIQUE (source, event_id)
);

CREATE INDEX IF NOT EXISTS reports_project_received
  ON reports (project_id, received_at DESC, id DESC);
