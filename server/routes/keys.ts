import type { Hono } from "hono";
import { invalid, jsonBody } from "../http";
import { KEY_PURPOSES, type KeyPurpose, type KeyStore } from "../keys";

// Server-held SSH keys. GET returns metadata + public keys
// only; private keys are write-only (POST import) and never
// returned. Not in ledger YAML/DB, not in MCP.
export function registerKeyRoutes(app: Hono, keys: KeyStore) {
  app.get("/api/keys", (context) => context.json({ keys: keys.list() }));

  app.post("/api/keys", async (context) => {
    const input = (await jsonBody(context)) as Record<string, unknown> | undefined;
    const issues: Array<{ path: string; message: string }> = [];
    if (!input || typeof input !== "object") issues.push({ path: "keys", message: "リクエストが不正です" });
    else {
      for (const key of Object.keys(input)) {
        if (!["name", "purpose", "privateKey"].includes(key)) {
          issues.push({ path: key, message: `未知のフィールドです: ${key}` });
        }
      }
      if (typeof input.name !== "string" || !input.name.trim()) {
        issues.push({ path: "name", message: "名前が不正です" });
      }
      if (!KEY_PURPOSES.includes(input.purpose as KeyPurpose)) {
        issues.push({ path: "purpose", message: "用途が不正です" });
      }
      if (input.privateKey !== undefined && typeof input.privateKey !== "string") {
        issues.push({ path: "privateKey", message: "秘密鍵が不正です" });
      }
    }
    if (issues.length) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      const record = await keys.add({
        name: input!.name as string,
        purpose: input!.purpose as KeyPurpose,
        privateKey: input!.privateKey as string | undefined,
      });
      return context.json(record, 201);
    } catch (error) {
      const failure = invalid([
        { path: "keys", message: error instanceof Error ? error.message : "鍵を追加できませんでした" },
      ]);
      return context.json(failure.body, failure.status);
    }
  });

  app.patch("/api/keys/:id", async (context) => {
    const input = (await jsonBody(context)) as Record<string, unknown> | undefined;
    if (!input || typeof input !== "object") {
      const failure = invalid([{ path: "keys", message: "リクエストが不正です" }]);
      return context.json(failure.body, failure.status);
    }
    const updated = keys.update(context.req.param("id"), {
      name: typeof input.name === "string" ? input.name : undefined,
      purpose: KEY_PURPOSES.includes(input.purpose as KeyPurpose)
        ? (input.purpose as KeyPurpose)
        : undefined,
      isDefault: input.isDefault === true ? true : undefined,
    });
    if (!updated) return context.json({ error: "鍵が見つかりません" }, 404);
    return context.json(updated);
  });

  app.delete("/api/keys/:id", (context) => {
    if (!keys.remove(context.req.param("id"))) {
      return context.json({ error: "鍵が見つかりません" }, 404);
    }
    return context.body(null, 204);
  });
}
