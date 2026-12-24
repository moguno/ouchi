import type { Hono } from "hono";
import type { PortalDatabase } from "../db";
import { invalid, jsonBody, parseId } from "../http";
import { tipsReportIssues, type TipsReport, type TipsStore } from "../tips";

export interface TipsRouteDeps {
  database: PortalDatabase;
  tipsStore: TipsStore;
}

// Volatile Tips (2026-12-24): PUT/GET /api/projects/:id/tips,
// slotted by project + reporting plugin like discovery. PUT
// replaces the reporter's whole set (empty = explicit clear,
// no DELETE); GET returns fresh reporters' tips. Memory only.
export function registerTipsRoutes(
  app: Hono,
  { database, tipsStore }: TipsRouteDeps,
) {
  app.put("/api/projects/:id/tips", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) return context.json({ error: "IDが不正です" }, 400);
    if (!database.getProject(id)) {
      return context.json({ error: "プロジェクトが見つかりません" }, 404);
    }
    const input = await jsonBody(context);
    const deviceIds = new Set(
      database
        .listDevices()
        .filter((device) => device.projectId === id)
        .map((device) => device.id),
    );
    const issues = tipsReportIssues(input, {
      pluginExists: (pluginId) => database.getPlugin(pluginId) !== null,
      deviceInProject: (deviceId) => deviceIds.has(deviceId),
      declaredActionIds: (pluginId) =>
        database.getPlugin(pluginId)?.actions.map((action) => action.id) ??
        [],
    });
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    return context.json(tipsStore.report(id, input as TipsReport));
  });

  app.get("/api/projects/:id/tips", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) return context.json({ error: "IDが不正です" }, 400);
    if (!database.getProject(id)) {
      return context.json({ error: "プロジェクトが見つかりません" }, 404);
    }
    return context.json(
      tipsStore.view(id, (pluginId) => {
        const plugin = database.getPlugin(pluginId);
        return plugin?.displayName ?? plugin?.name ?? null;
      }),
    );
  });
}
