-- Migration 036 (2026-12-09): plugin properties (the registry).
-- Each entity gains a second memo map, plugin_properties, beside
-- the user-memo map (properties). Both are flat key -> text maps
-- sharing one key namespace: a key lives in exactly one of the two
-- maps. Plugin properties are written only through the dedicated
-- plugin-property API / MCP tools (plugins marking entities as
-- their own). Ordinary saves replace the user-memo map wholesale
-- and may not touch plugin properties; naming a plugin-property
-- key as a user memo is rejected. The portal only displays plugin
-- properties (the registry): no editing, no per-key deletion.
-- Stored as a JSON object, mirroring the properties column.
ALTER TABLE projects ADD COLUMN plugin_properties TEXT;
ALTER TABLE networks ADD COLUMN plugin_properties TEXT;
ALTER TABLE devices ADD COLUMN plugin_properties TEXT;
ALTER TABLE interfaces ADD COLUMN plugin_properties TEXT;
ALTER TABLE services ADD COLUMN plugin_properties TEXT;
ALTER TABLE relations ADD COLUMN plugin_properties TEXT;
