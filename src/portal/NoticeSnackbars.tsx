import "./styles/snackbars.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchNotices, type NoticeViewData } from "./apiClient";

// Plugin notice snackbars (2026-12-08): plugins report facts
// (e.g. a commit result) as notify events riding tick responses;
// the server keeps them in memory and this hook polls them every
// five seconds. The stack shows at most three, each for six
// seconds. Right after the user fires a plugin action,
// burstNoticePolling() tightens polling to one second for a
// while, so the outcome feels immediate despite the tick's five
// seconds.

const POLL_INTERVAL_MS = 5000;
const BURST_INTERVAL_MS = 1000;
const BURST_DURATION_MS = 20_000;
const VISIBLE_MS = 6000;
const MAX_VISIBLE = 3;

const BURST_EVENT = "ouchi-notice-burst";

/** Tighten notice polling for a short window (e.g. after firing
 * a plugin action). Safe to call from anywhere in the portal. */
export function burstNoticePolling(): void {
  window.dispatchEvent(new Event(BURST_EVENT));
}

export function useNotices(enabled: boolean): {
  notices: NoticeViewData[];
  dismiss: (id: number) => void;
} {
  const [notices, setNotices] = useState<NoticeViewData[]>([]);
  const lastSeenId = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    setNotices((current) => current.filter((notice) => notice.id !== id));
    const timer = timers.current.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    let interval = POLL_INTERVAL_MS;
    let timer: ReturnType<typeof setTimeout>;
    let burstUntil = 0;

    const schedule = () => {
      timer = setTimeout(() => {
        void poll();
      }, interval);
    };

    const poll = async () => {
      try {
        const fresh = await fetchNotices(lastSeenId.current);
        if (cancelled) return;
        for (const notice of fresh) {
          lastSeenId.current = Math.max(lastSeenId.current, notice.id);
          timers.current.set(
            notice.id,
            setTimeout(() => dismiss(notice.id), VISIBLE_MS),
          );
        }
        if (fresh.length > 0) {
          setNotices((current) =>
            [...current, ...fresh].slice(-MAX_VISIBLE),
          );
        }
      } catch {
        // Notices are best-effort; a failed poll retries next round.
      }
      if (!cancelled) {
        interval =
          Date.now() < burstUntil ? BURST_INTERVAL_MS : POLL_INTERVAL_MS;
        schedule();
      }
    };

    const onBurst = () => {
      burstUntil = Date.now() + BURST_DURATION_MS;
      interval = BURST_INTERVAL_MS;
      clearTimeout(timer);
      schedule();
    };
    window.addEventListener(BURST_EVENT, onBurst);
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener(BURST_EVENT, onBurst);
    };
  }, [enabled, dismiss]);

  useEffect(() => {
    const map = timers.current;
    return () => {
      for (const timer of map.values()) {
        clearTimeout(timer);
      }
      map.clear();
    };
  }, []);

  return { notices, dismiss };
}

export function NoticeSnackbars({
  notices,
  onDismiss,
  onOpenReport,
}: {
  notices: NoticeViewData[];
  onDismiss: (id: number) => void;
  onOpenReport?: (notice: NoticeViewData) => void;
}) {
  if (notices.length === 0) {
    return null;
  }
  return (
    <div className="ouchi-snackbars" aria-live="polite">
      {notices.map((notice) => {
        // Level is the display judgement; the kind "-failed"
        // suffix only rescues notices from older servers.
        const level =
          notice.level ??
          (notice.kind?.endsWith("-failed") ? "error" : "info");
        const isReport = notice.reportId !== undefined;
        const message = isReport
          ? level === "warning"
            ? "警告レポートが届きました"
            : level === "error"
              ? "異常レポートが届きました"
              : "レポートが届きました"
          : notice.message;
        return (
          <div
            className={`ouchi-snackbar is-${level}`}
            key={notice.id}
            role="status"
          >
            <span className="ouchi-snackbar-icon" aria-hidden="true">
              {level === "info" ? "✓" : "!"}
            </span>
            <span className="ouchi-snackbar-body">
              <span className="ouchi-snackbar-who">
                {notice.pluginName ?? "プラグイン"}
              </span>
              <span className="ouchi-snackbar-message">{message}</span>
            </span>
            {!isReport && notice.requestId && (
              <span className="ouchi-snackbar-request">
                {notice.requestId}
              </span>
            )}
            {isReport && onOpenReport && (
              <button
                className="ouchi-snackbar-open"
                onClick={() => {
                  onOpenReport(notice);
                  onDismiss(notice.id);
                }}
                type="button"
              >
                開く
              </button>
            )}
            <button
              aria-label="お知らせを閉じる"
              className="ouchi-snackbar-close"
              onClick={() => onDismiss(notice.id)}
              type="button"
            >
              ×
            </button>
            <span className="ouchi-snackbar-ttl" aria-hidden="true" />
          </div>
        );
      })}
    </div>
  );
}
