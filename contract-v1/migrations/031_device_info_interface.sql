-- Device information-retrieval interface (2026-12-05): where an
-- external checker fetches a device's metrics (the "okan" agent
-- endpoint). The interface reference plus port and path compose
-- the URL, so an IP change on the interface never strands it.
-- All three stay NULL when the device has no such interface.
ALTER TABLE devices ADD COLUMN info_interface_id INTEGER;
ALTER TABLE devices ADD COLUMN info_port INTEGER;
ALTER TABLE devices ADD COLUMN info_path TEXT;
