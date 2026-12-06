-- The information-retrieval interface holds only which interface
-- to use (and thereby its IP address) (2026-12-05 revision): how
-- the metrics are fetched is the checker's business, so the port
-- and path columns added by migration 031 go away again. 031 was
-- never deployed anywhere, so no data depends on them.
ALTER TABLE devices DROP COLUMN info_port;
ALTER TABLE devices DROP COLUMN info_path;
