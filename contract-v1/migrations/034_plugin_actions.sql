-- Migration 034 (2026-12-08): plugin actions. A plugin declares
-- the actions it offers in its join event (buttons / menu entries
-- the portal renders on the plugin card); pressing one fires an
-- action event back to the plugin. The declarations are cached
-- here as JSON, replaced wholesale by every join, like the rest of
-- the plugin information. ouchi never interprets what an action
-- does — it only carries the invocation.
-- The server checks the plugins table for this column first.

ALTER TABLE plugins ADD COLUMN actions TEXT NOT NULL DEFAULT '[]';
