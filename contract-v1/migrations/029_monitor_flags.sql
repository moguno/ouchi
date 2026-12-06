-- "監視する" (monitor) flags for interfaces and services
-- (2026-12-04). Monitored entities take part in the runtime status
-- feature: timeout judgement, device aggregation and portal bubbles.
-- Monitoring is opt-in (2026-12-04 user decision): existing rows
-- default to not monitored (0); users enable it per entity.
ALTER TABLE interfaces ADD COLUMN monitor_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE services ADD COLUMN monitor_enabled INTEGER NOT NULL DEFAULT 0;
