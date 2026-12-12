import type { Hono } from "hono";
import type { PortalDatabase } from "../db";
import {
  conflict,
  databaseConflict,
  saveFailure,
  invalid,
  jsonBody,
  normalizeLegacyNote,
  parseId,
  projectExistenceIssues,
} from "../http";
import type {
  PortalNetworkInput,
} from "../../src/portal/types";
import {
  validateNetworkPayload,
} from "../../src/portal/validation";

// Networks routes (split out of server/app.ts, 2026-12-09).
// Behaviour is unchanged; the handlers moved as-is.
export function registerNetworksRoutes(
  app: Hono,
  database: PortalDatabase,
) {
  app.get("/api/networks", (context) =>
    context.json(database.listNetworks()),
  );

  app.get("/api/networks/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const network = database.getNetwork(id);
    return network
      ? context.json(network)
      : context.json({ error: "ネットワークが見つかりません" }, 404);
  });

  app.post("/api/networks", async (context) => {
    const input = normalizeLegacyNote(await jsonBody(context));
    const issues = validateNetworkPayload(input);
    issues.push(...projectExistenceIssues(database, input));
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      return context.json(
        database.createNetwork(input as PortalNetworkInput),
        201,
      );
    } catch (error) {
      const failure = saveFailure(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.put("/api/networks/order", async (context) => {
    const input = await jsonBody(context);
    const ids = (input as { ids?: unknown })?.ids;
    if (
      !Array.isArray(ids) ||
      !ids.every(
        (id) => typeof id === "number" && Number.isInteger(id) && id > 0,
      )
    ) {
      return context.json(
        { error: "並び順の指定が不正です" },
        400,
      );
    }
    const networks = database.reorderNetworks(ids as number[]);
    return networks
      ? context.json(networks)
      : context.json(
          { error: "並び順には全ネットワークを指定してください" },
          400,
        );
  });

  app.post("/api/projects/:id/renumber-display-order", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const input = await jsonBody(context);
    const step = (input as { step?: unknown })?.step;
    if (
      typeof step !== "number" ||
      !Number.isInteger(step) ||
      step < 1 ||
      step > 1000
    ) {
      return context.json(
        { error: "間隔は1〜1000の整数で指定してください" },
        400,
      );
    }
    const counts = database.renumberDisplayOrder(id, step);
    return counts
      ? context.json({ step, counts })
      : context.json({ error: "プロジェクトが見つかりません" }, 404);
  });

  app.put("/api/networks/:id", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const input = normalizeLegacyNote(await jsonBody(context));
    const issues = validateNetworkPayload(input);
    issues.push(...projectExistenceIssues(database, input));
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      const network = database.updateNetwork(id, input as PortalNetworkInput);
      return network
        ? context.json(network)
        : context.json({ error: "ネットワークが見つかりません" }, 404);
    } catch (error) {
      const failure = saveFailure(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.delete("/api/networks/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const blockers = database.networkDeletionBlockers(id);
    if (blockers.interfaces > 0) {
      const failure = conflict(
        "紐づくインターフェースが残っているためネットワークを削除できません",
        { blockers },
      );
      return context.json(failure.body, failure.status);
    }
    return database.deleteNetwork(id)
      ? context.json({ ok: true })
      : context.json({ error: "ネットワークが見つかりません" }, 404);
  });
}
