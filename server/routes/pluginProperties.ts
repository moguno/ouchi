import type { Hono } from "hono";
import type { PortalDatabase } from "../db";
import { MEMO_TABLES, type MemoEntityType } from "../db";
import { invalid, jsonBody, parseId } from "../http";
import type { ValidationIssue } from "../../src/portal/types";
import {
  MAX_PROPERTY_KEY_LENGTH,
  MAX_PROPERTY_VALUE_BYTES,
} from "../../src/portal/validationCore";

// Plugin-property routes (migration 036, ledger/20).
//
// Plugin properties (the registry) are the one kind of ledger memo
// an ordinary save cannot write: they are created and replaced only
// here (and through the MCP tools that call this API). The DELETE
// below is the writer's own cleanup path; the portal never calls
// it — in the portal the registry is display-only per key.
export function registerPluginPropertyRoutes(
  app: Hono,
  database: PortalDatabase,
) {
  app.put("/api/plugin-properties/:entityType/:entityId", async (context) => {
    const entityType = context.req.param("entityType");
    if (!Object.hasOwn(MEMO_TABLES, entityType)) {
      return context.json({ error: "エンティティ種別が不正です" }, 400);
    }
    const entityId = parseId(context.req.param("entityId"));
    if (!entityId) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const rawBody = await jsonBody(context);
    const body: { key?: unknown; value?: unknown } =
      rawBody !== null && typeof rawBody === "object"
        ? (rawBody as { key?: unknown; value?: unknown })
        : {};
    const issues: ValidationIssue[] = [];
    const key = typeof body.key === "string" ? body.key.trim() : "";
    if (!key) {
      issues.push({ path: "key", message: "キーは必須です" });
    } else if ([...key].length > MAX_PROPERTY_KEY_LENGTH) {
      issues.push({
        path: "key",
        message: `キーは${MAX_PROPERTY_KEY_LENGTH}文字以内で指定してください`,
      });
    }
    if (typeof body.value !== "string") {
      issues.push({ path: "value", message: "値は文字列で指定してください" });
    } else if (
      new TextEncoder().encode(body.value).length > MAX_PROPERTY_VALUE_BYTES
    ) {
      issues.push({
        path: "value",
        message: "値が大きすぎます",
      });
    }
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    const state = database.setPluginProperty(
      entityType as MemoEntityType,
      entityId,
      key,
      body.value as string,
    );
    if (!state) {
      return context.json({ error: "対象が見つかりません" }, 404);
    }
    return context.json({
      entityType,
      id: entityId,
      key,
      value: body.value as string,
      properties: state.properties,
      pluginProperties: state.pluginProperties,
    });
  });

  app.delete("/api/plugin-properties/:entityType/:entityId/:key", (context) => {
    const entityType = context.req.param("entityType");
    if (!Object.hasOwn(MEMO_TABLES, entityType)) {
      return context.json({ error: "エンティティ種別が不正です" }, 400);
    }
    const entityId = parseId(context.req.param("entityId"));
    if (!entityId) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    // Hono returns path params already percent-decoded; decoding
    // again would break keys containing a literal %.
    const key = context.req.param("key");
    const result = database.deletePluginProperty(
      entityType as MemoEntityType,
      entityId,
      key,
    );
    if (result === undefined) {
      return context.json({ error: "対象が見つかりません" }, 404);
    }
    if (result === "not-system") {
      const failure = invalid([
        {
          path: "key",
          message: `「${key}」はレジストリではありません`,
        },
      ]);
      return context.json(failure.body, failure.status);
    }
    return context.json({ ok: true });
  });
}
