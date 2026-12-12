-- Plugin property schema (2026-12-11): a plugin declares typed
-- properties in its join event; ouchi renders editors for them
-- in the management screen and stores values in the registry
-- instruction layer. The schema itself is runtime information
-- (not part of the ledger YAML), kept while the plugin is
-- registered so settings stay editable while it is stopped.
ALTER TABLE plugins ADD COLUMN display_name TEXT;
ALTER TABLE plugins ADD COLUMN property_schema TEXT NOT NULL DEFAULT '{}';
