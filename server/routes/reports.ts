import type { Hono } from "hono";
import type { ValidationIssue } from "../../src/portal/types";
import type { PortalDatabase } from "../db";
import { invalid, jsonBody, parseId } from "../http";
import {
  deriveNoticeLevel,
  type NoticeStore,
} from "../notices";
import {
  isNoticeLevel,
  REPORT_MAX_PAYLOAD_BYTES,
  validateReportData,
  type ReportStore,
} from "../reports";

export interface ReportsRouteDeps {
  database: PortalDatabase;
  reportStore: ReportStore;
  noticeStore: NoticeStore;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function envelopeText(
  record: Record<string, unknown>,
  key: string,
  max: number,
  issues: ValidationIssue[],
): string | null {
  const value = record[key];
  if (typeof value !== "string" || value.trim() === "" || value.length > max) {
    issues.push({
      path: key,
      message: `${max}文字以内の文字列で指定してください`,
    });
    return null;
  }
  return value;
}

// Plugin events and the report inbox (2026-12-17).
//
// POST /api/plugin-events is the one inbound mouth for plugin
// facts, in CloudEvents 1.0 structured mode only. type "report"
// lands in the inbox (database history) and raises an arrival
// notice for the snackbar; type "notify" becomes a notice
// directly, alongside the older tick-riding notify. Unknown
// types are accepted with 202 and discarded, so a newer plugin
// never error-loops against an older ouchi. Idempotency is the
// (source, id) pair: a resend returns the existing report and
// raises no second notice; after deletion a resend is new.
export function registerReportsRoutes(
  app: Hono,
  { database, reportStore, noticeStore }: ReportsRouteDeps,
) {
  app.post("/api/plugin-events", async (context) => {
    const raw = await context.req.text();
    if (new TextEncoder().encode(raw).length > REPORT_MAX_PAYLOAD_BYTES) {
      const failure = invalid([
        {
          path: "data",
          message: `ペイロードは${REPORT_MAX_PAYLOAD_BYTES}バイト以内で指定してください`,
        },
      ]);
      return context.json(failure.body, failure.status);
    }
    let input: unknown;
    try {
      input = JSON.parse(raw);
    } catch {
      input = undefined;
    }
    if (!isRecord(input)) {
      const failure = invalid([
        { path: "", message: "CloudEvents オブジェクトで指定してください" },
      ]);
      return context.json(failure.body, failure.status);
    }
    const issues: ValidationIssue[] = [];
    if (input.specversion !== "1.0") {
      issues.push({ path: "specversion", message: '"1.0" で指定してください' });
    }
    const eventId = envelopeText(input, "id", 200, issues);
    const source = envelopeText(input, "source", 500, issues);
    const type = envelopeText(input, "type", 100, issues);
    let eventTime: string | null = null;
    if (input.time !== undefined && input.time !== null) {
      if (
        typeof input.time !== "string" ||
        Number.isNaN(Date.parse(input.time))
      ) {
        issues.push({ path: "time", message: "日時文字列で指定してください" });
      } else {
        eventTime = input.time;
      }
    }
    if (issues.length > 0 || eventId === null || source === null || type === null) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    if (type !== "report" && type !== "notify") {
      return context.json({ ok: true, discarded: true }, 202);
    }
    const data = input.data;
    if (!isRecord(data)) {
      const failure = invalid([
        { path: "data", message: "オブジェクトで指定してください" },
      ]);
      return context.json(failure.body, failure.status);
    }
    const pluginId = data.pluginId;
    if (
      typeof pluginId !== "number" ||
      !Number.isInteger(pluginId) ||
      pluginId <= 0 ||
      !database.getPlugin(pluginId)
    ) {
      const failure = invalid([
        {
          path: "data.pluginId",
          message: "登録済みプラグインのIDで指定してください",
        },
      ]);
      return context.json(failure.body, failure.status);
    }
    const plugin = database.getPlugin(pluginId)!;
    const senderName = plugin.displayName ?? plugin.name;

    if (type === "notify") {
      const notifyIssues: ValidationIssue[] = [];
      const message =
        typeof data.message === "string" && data.message.trim() !== ""
          ? data.message.trim().slice(0, 200)
          : null;
      if (message === null) {
        notifyIssues.push({ path: "data.message", message: "必須です" });
      }
      if (
        data.level !== undefined &&
        data.level !== null &&
        !isNoticeLevel(data.level)
      ) {
        notifyIssues.push({
          path: "data.level",
          message: "info / warning / error のいずれかで指定してください",
        });
      }
      const kind =
        typeof data.kind === "string" && data.kind.trim() !== ""
          ? data.kind.trim().slice(0, 64)
          : null;
      const requestId =
        typeof data.requestId === "string" && data.requestId.trim() !== ""
          ? data.requestId.trim().slice(0, 64)
          : null;
      if (notifyIssues.length > 0 || message === null) {
        const failure = invalid(notifyIssues);
        return context.json(failure.body, failure.status);
      }
      if (!noticeStore.markNotifySeen(source, eventId)) {
        noticeStore.add({
          pluginId,
          pluginName: senderName,
          payload: {
            kind,
            requestId,
            message,
            level: deriveNoticeLevel(data.level, kind),
          },
        });
      }
      return context.json({ ok: true }, 202);
    }

    const validated = validateReportData(database, data);
    if (validated.issues.length > 0 || !validated.input) {
      const failure = invalid(validated.issues);
      return context.json(failure.body, failure.status);
    }
    const stored = reportStore.add({
      report: validated.input,
      senderName,
      source,
      eventId,
      eventTime,
    });
    if (stored.duplicate) {
      return context.json({ id: stored.id, duplicate: true }, 200);
    }
    noticeStore.add({
      pluginId,
      pluginName: senderName,
      payload: {
        kind: "report",
        requestId: validated.input.requestId,
        message: validated.input.title,
        level: validated.input.level,
      },
      reportId: stored.id,
      projectId: validated.input.projectId,
    });
    return context.json({ id: stored.id }, 201);
  });

  app.get("/api/reports", (context) => {
    const projectParam = context.req.query("project");
    const projectId = projectParam ? parseId(projectParam) : undefined;
    if (!projectId) {
      const failure = invalid([
        { path: "project", message: "プロジェクトIDを指定してください" },
      ]);
      return context.json(failure.body, failure.status);
    }
    if (!database.getProject(projectId)) {
      return context.json(
        { error: "プロジェクトが見つかりません" },
        404,
      );
    }
    const limitParam = context.req.query("limit");
    let limit = 100;
    if (limitParam !== undefined) {
      const parsed = Number(limitParam);
      if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 500) {
        const failure = invalid([
          { path: "limit", message: "1〜500の整数で指定してください" },
        ]);
        return context.json(failure.body, failure.status);
      }
      limit = parsed;
    }
    return context.json(reportStore.list(projectId, limit));
  });

  app.get("/api/reports/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const report = reportStore.get(id);
    if (!report) {
      return context.json({ error: "レポートが見つかりません" }, 404);
    }
    // Reading the body does not mark it read; PATCH does.
    return context.json(report);
  });

  app.patch("/api/reports/:id", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const input = await jsonBody(context);
    if (!isRecord(input) || typeof input.read !== "boolean") {
      const failure = invalid([
        { path: "read", message: "真偽値で指定してください" },
      ]);
      return context.json(failure.body, failure.status);
    }
    if (!reportStore.setRead(id, input.read)) {
      return context.json({ error: "レポートが見つかりません" }, 404);
    }
    return context.json(reportStore.get(id));
  });

  app.delete("/api/reports/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    if (!reportStore.delete(id)) {
      return context.json({ error: "レポートが見つかりません" }, 404);
    }
    return context.body(null, 204);
  });
}
