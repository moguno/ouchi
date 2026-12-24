import type { ValidationIssue } from "../src/portal/types";
import type { PortalDatabase } from "./db";
import type { NoticeLevel } from "./notices";

// Plugin report inbox (2026-12-17): plugins post structured
// reports (CloudEvents, POST /api/plugin-events) and ouchi keeps
// them as history in the database — operational data, never in
// the ledger YAML, deleted with their project. Retention is a
// safety valve only: 1000 reports per project, oldest trimmed.

export const REPORT_LIMIT_PER_PROJECT = 1000;
export const REPORT_MAX_PAYLOAD_BYTES = 256 * 1024;
export const REPORT_MAX_TITLE_LENGTH = 200;
export const REPORT_MAX_BLOCKS = 50;

export type ReportBlock =
  | { type: "text"; text: string }
  | {
      type: "key-value";
      items: { key: string; value: string | number }[];
    }
  | {
      type: "table";
      columns: string[];
      rows: (string | number | null)[][];
    }
  | { type: string; [key: string]: unknown };

export interface ReportMeta {
  id: number;
  projectId: number;
  pluginId: number | null;
  senderName: string | null;
  deviceId: number | null;
  requestId: string | null;
  level: NoticeLevel;
  title: string;
  subject: string | null;
  receivedAt: string;
  read: boolean;
}

export interface ReportDetail extends ReportMeta {
  blocks: ReportBlock[];
  source: string;
  eventId: string;
  eventTime: string | null;
}

export interface ReportInput {
  pluginId: number;
  projectId: number;
  deviceId: number | null;
  requestId: string | null;
  level: NoticeLevel;
  title: string;
  subject: string | null;
  blocks: ReportBlock[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const LEVELS: readonly string[] = ["info", "warning", "error"];

export function isNoticeLevel(value: unknown): value is NoticeLevel {
  return typeof value === "string" && LEVELS.includes(value);
}

function optionalId(
  data: Record<string, unknown>,
  key: string,
  issues: ValidationIssue[],
): number | null {
  const value = data[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    issues.push({ path: `data.${key}`, message: "正の整数で指定してください" });
    return null;
  }
  return value;
}

function optionalText(
  data: Record<string, unknown>,
  key: string,
  max: number,
  issues: ValidationIssue[],
): string | null {
  const value = data[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > max) {
    issues.push({
      path: `data.${key}`,
      message: `${max}文字以内の文字列で指定してください`,
    });
    return null;
  }
  return value.trim() === "" ? null : value;
}

export function reportBlockIssues(
  block: unknown,
  index: number,
  pathPrefix = "data.blocks",
): ValidationIssue[] {
  const path = `${pathPrefix}[${index}]`;
  if (!isRecord(block) || typeof block.type !== "string" || block.type === "") {
    return [{ path, message: "type を持つオブジェクトで指定してください" }];
  }
  const issues: ValidationIssue[] = [];
  if (block.type === "text") {
    if (typeof block.text !== "string" || block.text.length > 20_000) {
      issues.push({
        path: `${path}.text`,
        message: "20000文字以内の文字列で指定してください",
      });
    }
  } else if (block.type === "key-value") {
    if (!Array.isArray(block.items) || block.items.length > 200) {
      issues.push({ path: `${path}.items`, message: "200件以内の配列で指定してください" });
    } else {
      block.items.forEach((item, itemIndex) => {
        if (
          !isRecord(item) ||
          typeof item.key !== "string" ||
          item.key.length > 200 ||
          (typeof item.value !== "string" && typeof item.value !== "number") ||
          (typeof item.value === "string" && item.value.length > 2_000)
        ) {
          issues.push({
            path: `${path}.items[${itemIndex}]`,
            message: "{key, value}（value は文字列・数値）で指定してください",
          });
        }
      });
    }
  } else if (block.type === "table") {
    const columnsOk =
      Array.isArray(block.columns) &&
      block.columns.length <= 20 &&
      block.columns.every(
        (column) => typeof column === "string" && column.length <= 200,
      );
    if (!columnsOk) {
      issues.push({
        path: `${path}.columns`,
        message: "20件以内の文字列配列で指定してください",
      });
    }
    if (!Array.isArray(block.rows) || block.rows.length > 500) {
      issues.push({ path: `${path}.rows`, message: "500行以内の配列で指定してください" });
    } else {
      block.rows.forEach((row, rowIndex) => {
        if (
          !Array.isArray(row) ||
          row.length > 20 ||
          row.some(
            (cell) =>
              cell !== null &&
              typeof cell !== "string" &&
              typeof cell !== "number",
          ) ||
          row.some(
            (cell) => typeof cell === "string" && cell.length > 2_000,
          )
        ) {
          issues.push({
            path: `${path}.rows[${rowIndex}]`,
            message: "文字列・数値・null の配列で指定してください",
          });
        }
      });
    }
  }
  // Unknown block types are accepted and stored as-is; the
  // portal renders a placeholder so one new block never drops
  // the whole history record.
  return issues;
}

/** Validates a report event's data and resolves its project.
 * Returns issues (400) or the normalized input. */
export function validateReportData(
  database: PortalDatabase,
  data: unknown,
): { issues: ValidationIssue[]; input?: ReportInput } {
  if (!isRecord(data)) {
    return { issues: [{ path: "data", message: "オブジェクトで指定してください" }] };
  }
  const issues: ValidationIssue[] = [];
  const pluginId = optionalId(data, "pluginId", issues);
  if (pluginId === null && !issues.some((issue) => issue.path === "data.pluginId")) {
    issues.push({ path: "data.pluginId", message: "必須です" });
  } else if (pluginId !== null && !database.getPlugin(pluginId)) {
    issues.push({ path: "data.pluginId", message: "登録済みプラグインを指定してください" });
  }
  const title = optionalText(data, "title", REPORT_MAX_TITLE_LENGTH, issues);
  if (title === null && !issues.some((issue) => issue.path === "data.title")) {
    issues.push({ path: "data.title", message: "必須です" });
  }
  let level: NoticeLevel = "info";
  if (data.level !== undefined && data.level !== null) {
    if (isNoticeLevel(data.level)) {
      level = data.level;
    } else {
      issues.push({
        path: "data.level",
        message: "info / warning / error のいずれかで指定してください",
      });
    }
  }
  const projectIdInput = optionalId(data, "projectId", issues);
  const deviceId = optionalId(data, "deviceId", issues);
  let projectId: number | null = projectIdInput;
  if (deviceId !== null) {
    const device = database.getDevice(deviceId);
    if (!device) {
      issues.push({ path: "data.deviceId", message: "デバイスが存在しません" });
    } else if (projectId !== null && projectId !== device.projectId) {
      issues.push({
        path: "data.projectId",
        message: "デバイスのプロジェクトと一致しません",
      });
    } else {
      projectId = device.projectId;
    }
  }
  if (projectId === null) {
    if (
      !issues.some(
        (issue) =>
          issue.path === "data.projectId" || issue.path === "data.deviceId",
      )
    ) {
      issues.push({
        path: "data.projectId",
        message: "projectId か deviceId のどちらかが必要です",
      });
    }
  } else if (!database.getProject(projectId)) {
    issues.push({ path: "data.projectId", message: "プロジェクトが存在しません" });
  }
  const requestId = optionalText(data, "requestId", 64, issues);
  const subject = optionalText(data, "subject", 200, issues);
  let blocks: ReportBlock[] = [];
  if (!Array.isArray(data.blocks) || data.blocks.length > REPORT_MAX_BLOCKS) {
    issues.push({
      path: "data.blocks",
      message: `${REPORT_MAX_BLOCKS}件以内の配列で指定してください`,
    });
  } else {
    blocks = data.blocks as ReportBlock[];
    data.blocks.forEach((block, index) => {
      issues.push(...reportBlockIssues(block, index));
    });
  }
  if (issues.length > 0 || pluginId === null || title === null || projectId === null) {
    return { issues };
  }
  return {
    issues,
    input: {
      pluginId,
      projectId,
      deviceId,
      requestId,
      level,
      title,
      subject,
      blocks,
    },
  };
}

interface ReportRow {
  id: number;
  project_id: number;
  plugin_id: number | null;
  sender_name: string | null;
  device_id: number | null;
  request_id: string | null;
  level: string;
  title: string;
  subject: string | null;
  blocks: string;
  source: string;
  event_id: string;
  event_time: string | null;
  received_at: string;
  read: number;
}

const META_COLUMNS =
  "id, project_id, plugin_id, sender_name, device_id, request_id, level, title, subject, received_at, read";

function toMeta(row: ReportRow): ReportMeta {
  return {
    id: row.id,
    projectId: row.project_id,
    pluginId: row.plugin_id,
    senderName: row.sender_name,
    deviceId: row.device_id,
    requestId: row.request_id,
    level: isNoticeLevel(row.level) ? row.level : "info",
    title: row.title,
    subject: row.subject,
    receivedAt: row.received_at,
    read: row.read !== 0,
  };
}

export class ReportStore {
  constructor(private readonly database: PortalDatabase) {}

  /** Inserts a report, or returns the existing one on a
   * (source, id) resend. After the user deletes a report, a
   * resend creates a new one. */
  add(input: {
    report: ReportInput;
    senderName: string | null;
    source: string;
    eventId: string;
    eventTime: string | null;
  }): { id: number; duplicate: boolean } {
    const db = this.database.database;
    const existing = db
      .prepare("SELECT id FROM reports WHERE source = ? AND event_id = ?")
      .get(input.source, input.eventId) as { id: number } | undefined;
    if (existing) {
      return { id: existing.id, duplicate: true };
    }
    const result = db
      .prepare(
        `INSERT INTO reports
           (project_id, plugin_id, sender_name, device_id, request_id,
            level, title, subject, blocks, source, event_id, event_time,
            received_at, read)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      )
      .run(
        input.report.projectId,
        input.report.pluginId,
        input.senderName,
        input.report.deviceId,
        input.report.requestId,
        input.report.level,
        input.report.title,
        input.report.subject,
        JSON.stringify(input.report.blocks),
        input.source,
        input.eventId,
        input.eventTime,
        new Date().toISOString(),
      );
    const id = Number(result.lastInsertRowid);
    // Retention safety valve: keep the newest 1000 per project.
    db.prepare(
      `DELETE FROM reports
        WHERE project_id = ?
          AND id NOT IN (
            SELECT id FROM reports
             WHERE project_id = ?
             ORDER BY received_at DESC, id DESC
             LIMIT ?
          )`,
    ).run(
      input.report.projectId,
      input.report.projectId,
      REPORT_LIMIT_PER_PROJECT,
    );
    return { id, duplicate: false };
  }

  list(
    projectId: number,
    limit: number,
  ): { reports: ReportMeta[]; unreadCount: number } {
    const db = this.database.database;
    const rows = db
      .prepare(
        `SELECT ${META_COLUMNS} FROM reports
          WHERE project_id = ?
          ORDER BY received_at DESC, id DESC
          LIMIT ?`,
      )
      .all(projectId, limit) as unknown as ReportRow[];
    const unread = db
      .prepare(
        "SELECT COUNT(*) AS count FROM reports WHERE project_id = ? AND read = 0",
      )
      .get(projectId) as { count: number };
    return { reports: rows.map(toMeta), unreadCount: unread.count };
  }

  get(id: number): ReportDetail | null {
    const row = this.database.database
      .prepare(
        `SELECT ${META_COLUMNS}, blocks, source, event_id, event_time
           FROM reports WHERE id = ?`,
      )
      .get(id) as unknown as ReportRow | undefined;
    if (!row) return null;
    let blocks: ReportBlock[] = [];
    try {
      const parsed: unknown = JSON.parse(row.blocks);
      if (Array.isArray(parsed)) blocks = parsed as ReportBlock[];
    } catch {
      blocks = [];
    }
    return {
      ...toMeta(row),
      blocks,
      source: row.source,
      eventId: row.event_id,
      eventTime: row.event_time,
    };
  }

  setRead(id: number, read: boolean): boolean {
    const result = this.database.database
      .prepare("UPDATE reports SET read = ? WHERE id = ?")
      .run(read ? 1 : 0, id);
    return Number(result.changes) > 0;
  }

  delete(id: number): boolean {
    const result = this.database.database
      .prepare("DELETE FROM reports WHERE id = ?")
      .run(id);
    return Number(result.changes) > 0;
  }
}
