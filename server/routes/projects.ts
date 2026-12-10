import type { Hono } from "hono";
import type { PortalDatabase } from "../db";
import {
  databaseConflict,
  saveFailure,
  invalid,
  jsonBody,
  parseId,
  projectExistenceIssues,
} from "../http";
import type {
  PortalProjectInput,
  PortalProperties,
  ValidationIssue,
} from "../../src/portal/types";
import {
  validateProjectPayload,
  validateSettingsPayload,
} from "../../src/portal/validation";

// Project and settings routes (split out of server/app.ts,
// 2026-12-09). Behaviour is unchanged; the handlers moved as-is.
export function registerProjectRoutes(
  app: Hono,
  database: PortalDatabase,
) {

  app.get("/api/settings", (context) =>
    context.json(database.getSettings()),
  );

  app.get("/api/projects", (context) =>
    context.json(database.listProjects()),
  );

  app.get("/api/projects/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const project = database.getProject(id);
    return project
      ? context.json(project)
      : context.json({ error: "プロジェクトが見つかりません" }, 404);
  });

  const projectIssues = (
    input: unknown,
    editingId?: number,
  ): ValidationIssue[] => {
    const issues = validateProjectPayload(input);
    if (
      issues.length > 0 ||
      typeof input !== "object" ||
      input === null
    ) {
      return issues;
    }
    const value = input as PortalProjectInput;
    const duplicate = database.findProject(value.name);
    if (duplicate && duplicate.id !== editingId) {
      issues.push({
        path: "name",
        message: "同じプロジェクト名が登録されています",
      });
    }
    if (editingId && !database.getProject(editingId)) {
      issues.push({ path: "id", message: "プロジェクトが見つかりません" });
    }
    return issues;
  };

  app.post("/api/projects", async (context) => {
    const input = await jsonBody(context);
    const issues = projectIssues(input);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      return context.json(
        database.createProject(input as PortalProjectInput),
        201,
      );
    } catch (error) {
      const failure = saveFailure(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.put("/api/projects/:id", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const input = await jsonBody(context);
    const issues = projectIssues(input, id);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      const project = database.updateProject(
        id,
        input as PortalProjectInput,
      );
      return project
        ? context.json(project)
        : context.json({ error: "プロジェクトが見つかりません" }, 404);
    } catch (error) {
      const failure = saveFailure(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.delete("/api/projects/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    return database.deleteProject(id)
      ? context.json({ ok: true })
      : context.json({ error: "プロジェクトが見つかりません" }, 404);
  });

  app.put("/api/settings", async (context) => {
    const input = await jsonBody(context);
    const issues = validateSettingsPayload(input);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    const settingsInput = input as {
      title: string;
      properties?: PortalProperties;
      statusTimeoutSeconds?: number;
      pluginProperties?: unknown;
      instructionProperties?: unknown;
    };
    try {
      return context.json(
        database.updateSettings(
          settingsInput.title,
          Object.hasOwn(settingsInput, "properties")
            ? settingsInput.properties
            : undefined,
          Object.hasOwn(settingsInput, "statusTimeoutSeconds")
            ? settingsInput.statusTimeoutSeconds
            : undefined,
          Object.hasOwn(settingsInput, "pluginProperties")
            ? settingsInput.pluginProperties
            : undefined,
          Object.hasOwn(settingsInput, "instructionProperties")
            ? settingsInput.instructionProperties
            : undefined,
        ),
      );
    } catch (error) {
      const failure = saveFailure(error);
      return context.json(failure.body, failure.status);
    }
  });
}
