-- Display profile for the status view (2026-12-05): the ordered
-- property keys shown as metric rows on each device card in the
-- status overview. Stored as a JSON array of strings; NULL or an
-- empty array means "every reported key, in report order".
-- Deployment-wide like the status timeout, not part of the ledger.
ALTER TABLE settings ADD COLUMN status_card_keys TEXT;
