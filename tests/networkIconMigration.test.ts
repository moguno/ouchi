// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { PortalDatabase } from "../server/db";

const fixtureSeedPath = fileURLToPath(
  new URL("./fixtures/home-lab-seed.sql", import.meta.url),
);

// Migration 055: networks.kind (local/trunk/internet/vpn) becomes
// networks.icon_key, non-local kinds converting to the icon they
// used to derive and local becoming null; the kind column drops.
describe("network icon migration (055)", () => {
  it("converts kind to icon_key and drops kind", () => {
    const directory = mkdtempSync(join(tmpdir(), "ouchi-network-icon-"));
    const filename = join(directory, "ledger.sqlite");
    try {
      const database = new PortalDatabase({
        seedPath: fixtureSeedPath,
        filename,
      });
      const names = database.listNetworks().map((network) => network.name);
      expect(names.length).toBeGreaterThan(0);
      database.close();

      // Rewind to the pre-055 shape: kind column back, icon_key gone.
      const raw = new DatabaseSync(filename);
      raw.exec(
        "ALTER TABLE networks ADD COLUMN kind TEXT NOT NULL DEFAULT 'local'",
      );
      const kinds = ["trunk", "internet", "vpn", "local"];
      const rows = raw
        .prepare("SELECT id FROM networks ORDER BY id")
        .all() as Array<{ id: number }>;
      rows.forEach((row, index) => {
        raw
          .prepare("UPDATE networks SET kind = ? WHERE id = ?")
          .run(kinds[index % kinds.length], row.id);
      });
      raw.exec("ALTER TABLE networks DROP COLUMN icon_key");
      raw.close();

      const migrated = new PortalDatabase({
        seedPath: fixtureSeedPath,
        filename,
      });
      try {
        const expected = [
          "iconify:mdi:transit-connection-variant",
          "iconify:mdi:web",
          "iconify:mdi:shield-lock-outline",
          null,
        ];
        // listNetworks orders by sort_order/name, not id; match
        // by the id order used above instead.
        const byId = [...migrated.listNetworks()].sort(
          (a, b) => a.id - b.id,
        );
        byId.forEach((network, index) => {
          expect(network.iconKey).toBe(expected[index % expected.length]);
          expect(network).not.toHaveProperty("kind");
        });
      } finally {
        migrated.close();
      }

      const check = new DatabaseSync(filename);
      const columns = (
        check.prepare("PRAGMA table_info(networks)").all() as Array<{
          name: string;
        }>
      ).map((column) => column.name);
      expect(columns).toContain("icon_key");
      expect(columns).not.toContain("kind");
      check.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
