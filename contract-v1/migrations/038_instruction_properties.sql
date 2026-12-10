-- Instruction properties (2026-12-09): the user-written layer of
-- the registry. plugin_properties (036) is written by plugins
-- through the dedicated API; instruction_properties is written by
-- the user through ordinary saves, on the same entities. The two
-- layers are independent namespaces — the same key may exist in
-- both, and the instruction layer wins when a reader resolves an
-- effective value. Same storage shape as properties and
-- plugin_properties: a JSON object of key -> string.
ALTER TABLE projects ADD COLUMN instruction_properties TEXT NOT NULL DEFAULT '{}';
ALTER TABLE networks ADD COLUMN instruction_properties TEXT NOT NULL DEFAULT '{}';
ALTER TABLE devices ADD COLUMN instruction_properties TEXT NOT NULL DEFAULT '{}';
ALTER TABLE interfaces ADD COLUMN instruction_properties TEXT NOT NULL DEFAULT '{}';
ALTER TABLE services ADD COLUMN instruction_properties TEXT NOT NULL DEFAULT '{}';
ALTER TABLE relations ADD COLUMN instruction_properties TEXT NOT NULL DEFAULT '{}';
