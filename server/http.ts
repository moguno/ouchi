import type { Context } from "hono";
import type { ValidationIssue } from "../src/portal/types";
import type { PortalDatabase } from "./db";
import { LedgerValidationError } from "./ledgerTypes";

// Shared HTTP helpers for the route modules (split out of
// server/app.ts, 2026-12-09): id parsing, JSON body reading and
// the common error shapes every route answers with.

export function parseId(value: string): number | undefined {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : undefined;
}

export async function jsonBody(context: Context): Promise<unknown> {
  try {
    return await context.req.json();
  } catch {
    return undefined;
  }
}

// Migration compatibility (2026-12-12): device/network note was
// renamed to description; accept the old name for one cycle.
export function normalizeLegacyNote(input: unknown): unknown {
  if (typeof input !== "object" || input === null) {
    return input;
  }
  const record = input as Record<string, unknown>;
  if (record.description === undefined && record.note !== undefined) {
    return { ...record, description: record.note };
  }
  return input;
}

export function invalid(issues: ValidationIssue[]) {
  return {
    status: 400 as const,
    body: { error: "入力内容を確認してください", issues },
  };
}

/**
 * Failure shape for a save: a LedgerValidationError (e.g. an
 * ordinary save trying to rewrite a plugin property) is a 400 with
 * issues; anything else falls through to the database-conflict
 * shape.
 */
export function saveFailure(error: unknown) {
  if (error instanceof LedgerValidationError) {
    return invalid(error.issues);
  }
  return databaseConflict(error);
}

export function conflict(message: string, details?: Record<string, unknown>) {
  return {
    status: 409 as const,
    body: { error: message, ...details },
  };
}

export function databaseConflict(error: unknown): {
  status: 409;
  body: { error: string; detail?: string };
} {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("UNIQUE constraint failed")) {
    // Name uniqueness is project-scoped (migration 053): say so,
    // so the user knows another project may reuse the name.
    const projectScoped = message.includes(".project_id");
    return {
      status: 409,
      body: {
        error: projectScoped
          ? "同じプロジェクト内に同名のデータがあります"
          : "一意制約に違反しています",
        detail: message,
      },
    };
  }
  if (message.includes("FOREIGN KEY constraint failed")) {
    return {
      status: 409,
      body: { error: "参照中のデータがあるため変更できません" },
    };
  }
  return {
    status: 409,
    body: { error: "データベース制約により保存できません" },
  };
}

// A well-formed projectId must name an existing project. Malformed
// values (non-integer etc.) are already flagged by the shared
// payload validators; this adds the existence check.
export function projectExistenceIssues(
  database: PortalDatabase,
  input: unknown,
): ValidationIssue[] {
  if (typeof input !== "object" || input === null) {
    return [];
  }
  const projectId = (input as { projectId?: unknown }).projectId;
  if (
    typeof projectId === "number" &&
    Number.isInteger(projectId) &&
    projectId > 0 &&
    !database.getProject(projectId)
  ) {
    return [{ path: "projectId", message: "プロジェクトが存在しません" }];
  }
  return [];
}
