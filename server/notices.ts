// Plugin notices (2026-12-08): a plugin reports a fact worth
// showing to the user (e.g. the outcome of a commit request) by
// riding a notify event on a tick response. ouchi keeps the latest
// notices in memory only — like the status store, they are gone
// when the process stops — and the portal polls them to render
// snackbars. ouchi does not interpret the content beyond carrying
// the plugin's name and the arrival time.

export interface Notice {
  id: number;
  pluginId: number;
  pluginName: string | null;
  kind: string | null;
  requestId: string | null;
  message: string;
  receivedAt: string;
}

export interface NotifyPayload {
  kind: string | null;
  requestId: string | null;
  message: string;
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
  return {
    kind: textOrNull(record.kind, MAX_FIELD_LENGTH),
    requestId: textOrNull(record.requestId, MAX_FIELD_LENGTH),
    message,
  };
}

export class NoticeStore {
  private notices: Notice[] = [];
  private nextId = 1;

  add(input: {
    pluginId: number;
    pluginName: string | null;
    payload: NotifyPayload;
  }): Notice {
    const notice: Notice = {
      id: this.nextId,
      pluginId: input.pluginId,
      pluginName: input.pluginName,
      kind: input.payload.kind,
      requestId: input.payload.requestId,
      message: input.payload.message,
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
