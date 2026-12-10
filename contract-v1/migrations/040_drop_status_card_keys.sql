-- The status view's display profile is abolished (2026-12-10):
-- which keys appear on a device card is now declared by the
-- reporter through each property's `important` flag, so the
-- stored profile (migration 030) has no reader left. Drop the
-- column outright — the line is unreleased, no data to keep.
ALTER TABLE settings DROP COLUMN status_card_keys;
