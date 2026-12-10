-- Management interface rename (2026-12-09): the device column that
-- designates the interface an external checker fetches metrics
-- through was introduced in 031 as info_interface_id ("information-
-- retrieval interface"). The concept is renamed to the management
-- interface (管理I/F), and the column follows. SQLite renames the
-- column in place; stored values are untouched. The leftover
-- info_port / info_path columns from 031 stay as they are (unused
-- since 032).
ALTER TABLE devices RENAME COLUMN info_interface_id TO management_interface_id;
