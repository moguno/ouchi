import type { Hono } from "hono";
import type { PortalDatabase } from "../db";
import { databaseConflict, parseId } from "../http";
import {
  exportLedgerYaml,
  importLedgerYaml,
  LedgerValidationError,
} from "../ledgerTransfer";

// Ledger transfer routes (split out of server/app.ts, 2026-12-09):
// YAML export / import. Behaviour is unchanged.
export function registerTransferRoutes(
  app: Hono,
  database: PortalDatabase,
) {
  app.get("/api/export", (context) => {
    // Exports are per project: ?project=<id> is required (2026-12-08
    // API governance: no silent default project).
    const projectParam = context.req.query("project");
    if (projectParam === undefined) {
      return context.json(
        {
          error: "プロジェクトを指定してください",
          issues: [
            {
              path: "project",
              message: "プロジェクトを指定してください",
            },
          ],
        },
        400,
      );
    }
    const parsed = Number(projectParam);
    if (!Number.isInteger(parsed) || !database.getProject(parsed)) {
      return context.json(
        {
          error: "プロジェクトが存在しません",
          issues: [
            {
              path: "project",
              message: "プロジェクトが存在しません",
            },
          ],
        },
        404,
      );
    }
    const projectId = parsed;
    const timestamp = new Date()
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}Z$/, "Z");
    return context.body(
      exportLedgerYaml(database.database, new Date(), projectId),
      200,
      {
      "Content-Type": "application/yaml; charset=utf-8",
      "Content-Disposition":
        `attachment; filename="ouchi-ledger-${timestamp}.yaml"`,
      "Cache-Control": "no-store",
    });
  });

  app.post("/api/import", async (context) => {
    const yaml = await context.req.text();
    try {
      const imported = importLedgerYaml(database.database, yaml);
      return context.json({ ok: true, imported });
    } catch (error) {
      if (error instanceof LedgerValidationError) {
        return context.json(
          { error: "台帳の検証に失敗しました", issues: error.issues },
          400,
        );
      }
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });
}
