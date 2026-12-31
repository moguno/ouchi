import "./styles/snackbars.css";
import { useCallback, useEffect, useRef, useState } from "react";

// One snackbar construction for every transient notice in the
// portal (2026-12-29): plugin notices arriving from the server
// and local notices raised by the UI itself share the item
// shape and the rendering. The sources stay separate — plugin
// notices are polled (NoticeSnackbars), local ones are raised
// through useLocalSnackbars — only the presentation is common,
// so a jump button works the same wherever it appears.

export type SnackbarLevel = "info" | "warning" | "error";

export interface SnackbarAction {
  label: string;
  onClick: () => void;
}

export interface SnackbarItem {
  id: string;
  level: SnackbarLevel;
  message: string;
  /** Who raised it (plugin name); local notices leave it out. */
  who?: string;
  /** Small trailing note (e.g. a plugin request id). */
  meta?: string;
  action?: SnackbarAction;
  /** Drives the TTL bar; omitted means no bar. */
  durationMs?: number;
  /** Default true. The relation-name error (mock B) has no ×. */
  dismissible?: boolean;
}

export function SnackbarStack({
  items,
  onDismiss,
}: {
  items: SnackbarItem[];
  onDismiss: (id: string) => void;
}) {
  if (items.length === 0) {
    return null;
  }
  return (
    <div className="ouchi-snackbars" aria-live="polite">
      {items.map((item) => (
        <div
          className={`ouchi-snackbar is-${item.level}`}
          key={item.id}
          role="status"
        >
          <span className="ouchi-snackbar-icon" aria-hidden="true">
            {item.level === "info" ? "✓" : "!"}
          </span>
          <span className="ouchi-snackbar-body">
            {item.who && (
              <span className="ouchi-snackbar-who">{item.who}</span>
            )}
            <span className="ouchi-snackbar-message">{item.message}</span>
          </span>
          {item.meta && (
            <span className="ouchi-snackbar-request">{item.meta}</span>
          )}
          {item.action && (
            <button
              className="ouchi-snackbar-open"
              onClick={() => {
                item.action?.onClick();
                onDismiss(item.id);
              }}
              type="button"
            >
              {item.action.label}
            </button>
          )}
          {item.dismissible !== false && (
            <button
              aria-label="お知らせを閉じる"
              className="ouchi-snackbar-close"
              onClick={() => onDismiss(item.id)}
              type="button"
            >
              ×
            </button>
          )}
          {item.durationMs !== undefined && (
            <span
              className="ouchi-snackbar-ttl"
              aria-hidden="true"
              style={{ animationDuration: `${item.durationMs}ms` }}
            />
          )}
        </div>
      ))}
    </div>
  );
}

// Local notices: raised by the UI itself (save outcomes, the
// relation-name error with its jump button, …). At most three
// stack; an action-bearing notice stays longer so the button
// can actually be pressed. Raising the same notice again
// replaces it and restarts its timer instead of stacking a
// duplicate.
export interface LocalSnackbarInput {
  level?: SnackbarLevel;
  message: string;
  action?: SnackbarAction;
  durationMs?: number;
  dismissible?: boolean;
}

export type NotifyLocal = (input: LocalSnackbarInput) => void;

const LOCAL_MAX_VISIBLE = 3;
const LOCAL_VISIBLE_MS = 4500;
const LOCAL_ACTION_VISIBLE_MS = 12_000;

export function useLocalSnackbars(): {
  items: SnackbarItem[];
  notify: NotifyLocal;
  dismiss: (id: string) => void;
  clear: () => void;
} {
  const [items, setItems] = useState<SnackbarItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: string) => {
    setItems((current) => current.filter((item) => item.id !== id));
    const timer = timers.current.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
  }, []);

  const clear = useCallback(() => {
    setItems([]);
    for (const timer of timers.current.values()) {
      clearTimeout(timer);
    }
    timers.current.clear();
  }, []);

  const notify = useCallback<NotifyLocal>(
    (input) => {
      const level = input.level ?? "info";
      const durationMs =
        input.durationMs ??
        (input.action ? LOCAL_ACTION_VISIBLE_MS : LOCAL_VISIBLE_MS);
      const id = `local-${nextId.current++}`;
      const item: SnackbarItem = {
        id,
        level,
        message: input.message,
        action: input.action,
        durationMs,
        dismissible: input.dismissible,
      };
      setItems((current) => {
        const kept = current.filter(
          (candidate) =>
            candidate.level !== level ||
            candidate.message !== input.message ||
            candidate.action?.label !== input.action?.label,
        );
        for (const candidate of current) {
          if (!kept.includes(candidate)) {
            const timer = timers.current.get(candidate.id);
            if (timer !== undefined) {
              clearTimeout(timer);
              timers.current.delete(candidate.id);
            }
          }
        }
        return [...kept, item].slice(-LOCAL_MAX_VISIBLE);
      });
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), durationMs),
      );
    },
    [dismiss],
  );

  useEffect(() => {
    const map = timers.current;
    return () => {
      for (const timer of map.values()) {
        clearTimeout(timer);
      }
      map.clear();
    };
  }, []);

  return { items, notify, dismiss, clear };
}
