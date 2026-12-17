// Plugin notices (2026-12-08): a plugin reports a fact worth
// showing to the user (e.g. the outcome of a commit request) by
// riding a notify event on a tick response. ouchi keeps the latest
// notices in memory only — like the status store, they are gone
// when the process stops — and the portal polls them to render
// snackbars. ouchi does not interpret the content beyond carrying
// the plugin's name and the arrival time.

export type NoticeLevel = "info" | "warning" | "error";

export interface Notice {
  id: number;
  pluginId: number;
  pluginName: string | null;
  kind: string | null;
  requestId: string | null;
  message: string;
  /** Display level (syslog-derived, shared with report levels
   * and the status balloons' warning/error vocabulary). */
  level: NoticeLevel;
  /** Set on report-arrival notices: the report to open. */
  reportId?: number;
  /** Set on report-arrival notices: the report's project. */
  projectId?: number;
  receivedAt: string;
}

export interface NotifyPayload {
  kind: string | null;
  requestId: string | null;
  message: string;
  level: NoticeLevel;
}

/** Level derivation for senders that predate the level field:
 * a kind ending in "-failed" is an error, anything else info. */
export function deriveNoticeLevel(
  level: unknown,
  kind: string | null,
): NoticeLevel {
  if (level === "info" || level === "warning" || level === "error") {
    return level;
  }
  return kind?.endsWith("-failed") ? "error" : "info";
}

const MAX_NOTICES = 50;
const MAX_MESSAGE_LENGTH = 200;
const MAX_FIELD_LENGTH = 64;

const textOrNull = (value: unknown, max: number): string | null =>
  typeof value === "string" && value.trim() !== ""
    ? value.trim().slice(0, max)
    : null;

/** A notify event is only a notice when it carries a message worth
 * showing; anything else stays a plain notification and is dropped
 * here (the event API still accepts it). */
export function sanitizeNotifyEvent(event: unknown): NotifyPayload | null {
  if (typeof event !== "object" || event === null) {
    return null;
  }
  const record = event as Record<string, unknown>;
  if (record.type !== "notify") {
    return null;
  }
  const message = textOrNull(record.message, MAX_MESSAGE_LENGTH);
  if (message === null) {
    return null;
  }
  const kind = textOrNull(record.kind, MAX_FIELD_LENGTH);
  return {
    kind,
    requestId: textOrNull(record.requestId, MAX_FIELD_LENGTH),
    message,
    level: deriveNoticeLevel(record.level, kind),
  };
}

export class NoticeStore {
  private notices: Notice[] = [];
  private nextId = 1;
  /** (source, id) pairs of notify events seen via
   * POST /api/plugin-events, for in-memory deduplication. */
  private seenNotifyKeys = new Set<string>();

  /** True when this notify event was already accepted. */
  markNotifySeen(source: string, eventId: string): boolean {
    const key = `${source}\n${eventId}`;
    if (this.seenNotifyKeys.has(key)) return true;
    this.seenNotifyKeys.add(key);
    if (this.seenNotifyKeys.size > 1000) {
      this.seenNotifyKeys = new Set(
        [...this.seenNotifyKeys].slice(-500),
      );
    }
    return false;
  }

  add(input: {
    pluginId: number;
    pluginName: string | null;
    payload: NotifyPayload;
    reportId?: number;
    projectId?: number;
  }): Notice {
    const notice: Notice = {
      id: this.nextId,
      pluginId: input.pluginId,
      pluginName: input.pluginName,
      kind: input.payload.kind,
      requestId: input.payload.requestId,
      message: input.payload.message,
      level: input.payload.level,
      ...(input.reportId !== undefined
        ? { reportId: input.reportId }
        : {}),
      ...(input.projectId !== undefined
        ? { projectId: input.projectId }
        : {}),
      receivedAt: new Date().toISOString(),
    };
    this.nextId += 1;
    this.notices.push(notice);
    if (this.notices.length > MAX_NOTICES) {
      this.notices.splice(0, this.notices.length - MAX_NOTICES);
    }
    return notice;
  }

  /** Notices newer than the given id (0 = everything retained). */
  list(sinceId: number): Notice[] {
    return this.notices.filter((notice) => notice.id > sinceId);
  }
}
