import type { Hono } from "hono";
import type { PortalDatabase } from "../db";
import {
  conflict,
  databaseConflict,
  saveFailure,
  invalid,
  jsonBody,
  parseId,
  projectExistenceIssues,
} from "../http";
import type {
  PortalRelationInput,
  PortalRelationNameInput,
  ValidationIssue,
} from "../../src/portal/types";
import {
  validateRelationNamePayload,
  validateRelationPayload,
} from "../../src/portal/validation";

// Relations routes (split out of server/app.ts, 2026-12-09).
// Behaviour is unchanged; the handlers moved as-is.
export function registerRelationsRoutes(
  app: Hono,
  database: PortalDatabase,
) {
  app.get("/api/relations", (context) =>
    context.json(database.listRelations()),
  );

  app.get("/api/relation-names", (context) =>
    context.json(database.listRelationNames()),
  );

  app.get("/api/relation-names/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const relationName = database.getRelationName(id);
    return relationName
      ? context.json(relationName)
      : context.json({ error: "関係名が見つかりません" }, 404);
  });

  const relationNameIssues = (
    input: unknown,
    editingId?: number,
  ): ValidationIssue[] => {
    const issues = validateRelationNamePayload(input);
    issues.push(...projectExistenceIssues(database, input));
    if (
      issues.length > 0 ||
      typeof input !== "object" ||
      input === null
    ) {
      return issues;
    }
    const value = input as PortalRelationNameInput;
    // Relation names are unique within a project (migration 053);
    // another project may reuse the same name. On update without
    // an explicit projectId, the edited row's project is the scope.
    const scopeProjectId =
      value.projectId ??
      (editingId
        ? database.getRelationName(editingId)?.projectId
        : undefined) ??
      1;
    const duplicate = database
      .listRelationNames()
      .find(
        (relationName) =>
          relationName.id !== editingId &&
          relationName.projectId === scopeProjectId &&
          relationName.name === value.name.trim(),
      );
    if (duplicate) {
      issues.push({
        path: "name",
        message: "同じプロジェクト内に同じ関係名が登録されています",
      });
    }
    if (editingId && !database.getRelationName(editingId)) {
      issues.push({ path: "id", message: "関係名が見つかりません" });
    }
    return issues;
  };

  app.post("/api/relation-names", async (context) => {
    const input = await jsonBody(context);
    const issues = relationNameIssues(input);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      return context.json(
        database.createRelationName(input as PortalRelationNameInput),
        201,
      );
    } catch (error) {
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.put("/api/relation-names/:id", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const input = await jsonBody(context);
    const issues = relationNameIssues(input, id);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      const relationName = database.updateRelationName(
        id,
        input as PortalRelationNameInput,
      );
      return relationName
        ? context.json(relationName)
        : context.json({ error: "関係名が見つかりません" }, 404);
    } catch (error) {
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.delete("/api/relation-names/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    if (!database.getRelationName(id)) {
      return context.json({ error: "関係名が見つかりません" }, 404);
    }
    const blockers = database.relationNameDeletionBlocker(id);
    if (blockers.relationCount > 0) {
      const failure = conflict(
        "使用中の関係名は削除できません",
        { blockers },
      );
      return context.json(failure.body, failure.status);
    }
    return database.deleteRelationName(id)
      ? context.json({ ok: true })
      : context.json({ error: "関係名が見つかりません" }, 404);
  });

  const relationIssues = (
    input: unknown,
    editingId?: number,
  ): ValidationIssue[] => {
    const issues = validateRelationPayload(input);
    issues.push(...projectExistenceIssues(database, input));
    if (issues.length > 0 || typeof input !== "object" || input === null) {
      return issues;
    }
    const value = input as PortalRelationInput;
    const fromInterface = value.fromInterfaceId
      ? database.getInterface(value.fromInterfaceId)
      : undefined;
    if (value.fromInterfaceId && !fromInterface) {
      issues.push({
        path: "fromInterfaceId",
        message: "関係元のインターフェースが存在しません",
      });
    }
    if (value.fromServiceId && !database.getService(value.fromServiceId)) {
      issues.push({
        path: "fromServiceId",
        message: "関係元のサービスが存在しません",
      });
    }
    const toInterface = value.toInterfaceId
      ? database.getInterface(value.toInterfaceId)
      : undefined;
    if (value.toInterfaceId && !toInterface) {
      issues.push({
        path: "toInterfaceId",
        message: "関係先のインターフェースが存在しません",
      });
    }
    if (value.toServiceId && !database.getService(value.toServiceId)) {
      issues.push({
        path: "toServiceId",
        message: "関係先のサービスが存在しません",
      });
    }
    if (
      fromInterface &&
      toInterface &&
      fromInterface.deviceId === toInterface.deviceId
    ) {
      issues.push({
        path: "toInterfaceId",
        message: "同じデバイスのインターフェース同士は結べません",
      });
    }
    const relationName = database.findRelationName(value.relationName);
    if (!relationName) {
      issues.push({
        path: "relationName",
        message: "関係名が存在しません",
      });
    } else if (
      database.relationDuplicate(
        relationName.id,
        value.fromInterfaceId ?? null,
        value.fromServiceId ?? null,
        value.toInterfaceId ?? null,
        value.toServiceId ?? null,
        value.fromLabel?.trim() ?? "",
        value.toLabel?.trim() ?? "",
        editingId,
      )
    ) {
      issues.push({
        path: "relationName",
        message:
          "同じ関係名・始点・終点・ラベルの関係はすでに登録されています",
      });
    }
    return issues;
  };

  app.post("/api/relations", async (context) => {
    const input = await jsonBody(context);
    const issues = relationIssues(input);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      return context.json(
        database.createRelation(input as PortalRelationInput),
        201,
      );
    } catch (error) {
      const failure = saveFailure(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.get("/api/relations/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const relation = database.getRelation(id);
    return relation
      ? context.json(relation)
      : context.json({ error: "関係が見つかりません" }, 404);
  });

  app.put("/api/relations/:id", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const input = await jsonBody(context);
    const issues = relationIssues(input, id);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      const relation = database.updateRelation(
        id,
        input as PortalRelationInput,
      );
      return relation
        ? context.json(relation)
        : context.json({ error: "関係が見つかりません" }, 404);
    } catch (error) {
      const failure = saveFailure(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.delete("/api/relations/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    return database.deleteRelation(id)
      ? context.json({ ok: true })
      : context.json({ error: "関係が見つかりません" }, 404);
  });

  app.get("/api/devices/:id/relations", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const depth = Number(context.req.query("depth") ?? "1");
    if (!Number.isInteger(depth) || depth < 1) {
      return context.json(
        { issues: [{ path: "depth", message: "depthは1以上です" }] },
        400,
      );
    }
    const result = database.traverseRelations(id, depth);
    return result
      ? context.json(result)
      : context.json({ error: "デバイスが見つかりません" }, 404);
  });
}
