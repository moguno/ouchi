import { useEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import "./terminal.css";
import { defaultPrivateKey, loadKeys } from "./keyVault";

const USERNAME_STORAGE_KEY = "ouchi.terminal.username.v1";

/** The last username remembered in localStorage, used as the
 * terminal prompt default when the ledger has no user. */
export function lastTerminalUsername(): string | undefined {
  try {
    return (
      window.localStorage.getItem(USERNAME_STORAGE_KEY)?.trim() ||
      undefined
    );
  } catch {
    return undefined;
  }
}

export interface TerminalTarget {
  host: string;
  username?: string;
  /** Prompt default inside the terminal when username is
   * omitted (Enter accepts it). */
  defaultUsername?: string;
  port?: number;
  jump?: Array<{ host: string; username?: string; port?: number }>;
}

/** Parse an ssh:// URL or a copyable `ssh -J …` command (the
 * shapes urls.ts builds) into a terminal target, so the
 * connect menu can offer the built-in terminal next to the
 * URL / copy entries. Null when neither shape parses. */
export function terminalTargetFrom(
  sshUrl?: string | null,
  sshCommand?: string | null,
): TerminalTarget | null {
  if (sshCommand) {
    const match = sshCommand.match(
      /^ssh (?:-J '?([^'\s]+)'? )?(?:-p (\d+) )?(\S+)$/,
    );
    if (!match) return null;
    const parseDestination = (value: string) => {
      const at = value.lastIndexOf("@");
      const username = at >= 0 ? value.slice(0, at) : undefined;
      const rest = at >= 0 ? value.slice(at + 1) : value;
      const colon = rest.lastIndexOf(":");
      const host = colon >= 0 ? rest.slice(0, colon) : rest;
      const port = colon >= 0 ? Number(rest.slice(colon + 1)) : undefined;
      return { host, username, port };
    };
    const destination = parseDestination(match[3]);
    return {
      host: destination.host,
      username: destination.username,
      port: match[2] ? Number(match[2]) : destination.port,
      jump: match[1]
        ? match[1].split(",").map(parseDestination)
        : undefined,
    };
  }
  if (sshUrl?.startsWith("ssh://")) {
    try {
      const url = new URL(sshUrl);
      return {
        host: url.hostname,
        username: url.username
          ? decodeURIComponent(url.username)
          : undefined,
        port: url.port ? Number(url.port) : undefined,
      };
    } catch {
      return null;
    }
  }
  return null;
}


const TERMINAL_DIALOG_MIN_WIDTH = 480;
const TERMINAL_DIALOG_MIN_HEIGHT = 320;
/** The backdrop padding on each side; the dialog never grows
 * past the viewport minus this margin. */
const TERMINAL_DIALOG_VIEWPORT_MARGIN = 32;

/** Dialog size while dragging its bottom-right handle. The
 * dialog stays centred, so the corner moves half the size
 * change: doubling the pointer delta keeps the corner under
 * the pointer. Clamped to a minimum size and to the viewport
 * (the minimum itself yields on a viewport too small for it). */
export function terminalDialogSize(
  startWidth: number,
  startHeight: number,
  deltaX: number,
  deltaY: number,
  viewportWidth: number,
  viewportHeight: number,
): { width: number; height: number } {
  const maxWidth = viewportWidth - TERMINAL_DIALOG_VIEWPORT_MARGIN;
  const maxHeight = viewportHeight - TERMINAL_DIALOG_VIEWPORT_MARGIN;
  const clamp = (value: number, min: number, max: number) =>
    Math.min(Math.max(value, Math.min(min, max)), max);
  return {
    width: clamp(
      startWidth + deltaX * 2,
      TERMINAL_DIALOG_MIN_WIDTH,
      maxWidth,
    ),
    height: clamp(
      startHeight + deltaY * 2,
      TERMINAL_DIALOG_MIN_HEIGHT,
      maxHeight,
    ),
  };
}

/** Lock document scrolling while a modal dialog is open, so
 * wheel events that the dialog cannot consume (e.g. the
 * terminal already scrolled to its limit) do not chain into
 * scrolling the background page. Restores the prior value. */
export function useLockBodyScroll(): void {
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);
}

function base64Encode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64DecodeBytes(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/** The built-in terminal window: creates a disposable sandbox
 * session on mount, streams its tty over SSE into xterm.js
 * (full VT emulation, so vi / less / top work), sends
 * keystrokes and tty resizes back, and destroys the session
 * (container + key) on close. xterm.js is bundled, not a CDN. */
export function TerminalDialog({
  target,
  destinationLabel,
  onClose,
}: {
  target: TerminalTarget;
  /** The destination line between the title and the screen
   * (2026-12-26): a device name, or the jump route as
   * `hop (ip) → … → device (ip)`. Absent (IPAM's unregistered
   * IPs): the host itself, i.e. the IP address. Display only —
   * never sent to the session API. */
  destinationLabel?: string | null;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<"starting" | "open" | "error">(
    "starting",
  );
  const [error, setError] = useState<string>();
  const sessionIdRef = useRef<string | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  /** Explicit size once the user drags the corner handle;
   * null keeps the stylesheet's default size. The screen
   * flexes with the dialog, and the host ResizeObserver
   * below re-fits xterm (which reports the new cols/rows to
   * the session), so resizing needs no extra wiring. */
  const [size, setSize] = useState<{ width: number; height: number }>();
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
  } | null>(null);
  useLockBodyScroll();

  const onResizePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const rect = dialogRef.current?.getBoundingClientRect();
    if (!rect) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startWidth: rect.width,
      startHeight: rect.height,
    };
  };
  const onResizePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setSize(
      terminalDialogSize(
        drag.startWidth,
        drag.startHeight,
        event.clientX - drag.startX,
        event.clientY - drag.startY,
        window.innerWidth,
        window.innerHeight,
      ),
    );
  };
  const onResizePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    termRef.current?.focus();
  };

  useEffect(() => {
    let cancelled = false;
    let source: EventSource | null = null;
    let observer: ResizeObserver | null = null;
    const term = new Terminal({
      cursorBlink: true,
      fontFamily:
        "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      fontSize: 14,
      scrollback: 5000,
      theme: { background: "#10101c", foreground: "#e8e8f2" },
    });
    termRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    if (hostRef.current) {
      term.open(hostRef.current);
      fit.fit();
    }
    term.write("サンドボックスを起動しています…\r\n");

    const send = (data: string) => {
      const id = sessionIdRef.current;
      if (!id) return;
      void fetch(`/api/terminal/sessions/${id}/input`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ data: base64Encode(data) }),
      }).catch(() => undefined);
    };
    // xterm.js translates keys (arrows, Esc, Ctrl, paste, IME)
    // into the byte sequences the tty expects.
    const dataSubscription = term.onData(send);
    // Clipboard paste: Ctrl+Shift+V and right-click paste via
    // the async Clipboard API where available (secure
    // contexts). On plain-HTTP LAN origins that API is absent,
    // so leave the native behaviour alone there: the browser's
    // own paste (Ctrl+V / context-menu Paste) fires a paste
    // event on xterm.js's textarea, which it already handles.
    // TS lib types clipboard as always present; on insecure
    // origins it is actually undefined at runtime.
    const clipboard = navigator.clipboard as Clipboard | undefined;
    const pasteFromClipboard = () => {
      void clipboard
        ?.readText()
        .then((text) => {
          if (text) term.paste(text);
        })
        .catch(() => undefined);
    };
    term.attachCustomKeyEventHandler((event) => {
      if (
        event.type === "keydown" &&
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === "v" &&
        clipboard?.readText
      ) {
        event.preventDefault();
        pasteFromClipboard();
        return false;
      }
      if (
        event.type === "keydown" &&
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === "c" &&
        term.hasSelection()
      ) {
        event.preventDefault();
        const selection = term.getSelection();
        if (clipboard?.writeText) {
          void clipboard.writeText(selection).catch(() => undefined);
        } else {
          // Insecure-origin fallback: copy via a temp textarea.
          const area = document.createElement("textarea");
          area.value = selection;
          document.body.appendChild(area);
          area.select();
          document.execCommand("copy");
          area.remove();
          term.focus();
        }
        return false;
      }
      return true;
    });
    const onContextMenu = (event: MouseEvent) => {
      if (!clipboard?.readText) return;
      event.preventDefault();
      pasteFromClipboard();
    };
    hostRef.current?.addEventListener("contextmenu", onContextMenu);
    const resizeSubscription = term.onResize(({ cols, rows }) => {
      const id = sessionIdRef.current;
      if (!id) return;
      void fetch(`/api/terminal/sessions/${id}/resize`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cols, rows }),
      }).catch(() => undefined);
    });
    if (hostRef.current && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => fit.fit());
      observer.observe(hostRef.current);
    }
    // Scroll chaining guard: once the terminal viewport hits
    // its scroll limit (or has no scrollback, e.g. vi's
    // alternate screen), the browser would otherwise hand the
    // wheel gesture to the background page. preventDefault
    // only stops the native scroll; xterm.js still receives
    // the event for mouse reporting / arrow-key translation.
    const host = hostRef.current;
    const onWheel = (event: WheelEvent) => {
      const viewport =
        host?.querySelector(".xterm-scrollable-element") ??
        host?.querySelector(".xterm-viewport");
      if (!viewport) return;
      const atTop = viewport.scrollTop <= 0;
      const atBottom =
        viewport.scrollTop + viewport.clientHeight >=
        viewport.scrollHeight - 1;
      if ((event.deltaY < 0 && atTop) || (event.deltaY > 0 && atBottom)) {
        event.preventDefault();
      }
    };
    host?.addEventListener("wheel", onWheel, { passive: false });

    void (async () => {
      try {
        const privateKey = defaultPrivateKey(
          await loadKeys().catch(() => []),
        );
        const response = await fetch("/api/terminal/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ...target,
            privateKey,
            cols: term.cols,
            rows: term.rows,
          }),
        });
        const body = (await response.json().catch(() => ({}))) as {
          id?: string;
          error?: string;
        };
        if (!response.ok || !body.id) {
          throw new Error(body.error ?? "ターミナルを開始できませんでした");
        }
        if (cancelled) {
          void fetch(`/api/terminal/sessions/${body.id}`, {
            method: "DELETE",
          });
          return;
        }
        sessionIdRef.current = body.id;
        setStatus("open");
        // Sync the tty size in case the dialog was resized
        // while the sandbox was starting.
        void fetch(`/api/terminal/sessions/${body.id}/resize`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cols: term.cols, rows: term.rows }),
        }).catch(() => undefined);
        source = new EventSource(
          `/api/terminal/sessions/${body.id}/events`,
        );
        source.onmessage = (event) => {
          term.write(base64DecodeBytes(event.data as string));
        };
        // ssh exited (Ctrl+D, logout, connection closed): the
        // sandbox is gone and the window would only accept
        // keystrokes into nothing, so close it with the
        // session. The cleanup below deletes the session.
        source.addEventListener("end", () => {
          source?.close();
          if (!cancelled) onCloseRef.current();
        });
        source.addEventListener("error", (event) => {
          // A named error event from the server (session gone)
          // is terminal; a bare transport error is not —
          // EventSource reconnects on its own.
          if ((event as MessageEvent).data) {
            source?.close();
            if (!cancelled) onCloseRef.current();
          }
        });
        term.focus();
      } catch (cause) {
        if (!cancelled) {
          setStatus("error");
          const message =
            cause instanceof Error ? cause.message : "開始に失敗しました";
          setError(message);
          term.write(`\r\n${message}\r\n`);
        }
      }
    })();
    return () => {
      cancelled = true;
      host?.removeEventListener("wheel", onWheel);
      host?.removeEventListener("contextmenu", onContextMenu);
      observer?.disconnect();
      dataSubscription.dispose();
      resizeSubscription.dispose();
      source?.close();
      termRef.current = null;
      term.dispose();
      if (sessionIdRef.current) {
        void fetch(`/api/terminal/sessions/${sessionIdRef.current}`, {
          method: "DELETE",
          keepalive: true,
        });
        sessionIdRef.current = null;
      }
    };
    // The target is fixed for the dialog's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Portal to body: hosts include dimmed status cards, whose
  // opacity would otherwise wash out the whole dialog (and a
  // transformed ancestor would break the fixed backdrop).
  return createPortal(
    <div className="ouchi-terminal-backdrop" onClick={onClose}>
      <div
        aria-label="ターミナル"
        className="ouchi-terminal-dialog"
        onClick={(event) => event.stopPropagation()}
        ref={dialogRef}
        role="dialog"
        style={size}
      >
        <header className="ouchi-terminal-header">
          <h2>ターミナル</h2>
          <button
            aria-label="閉じる"
            className="ouchi-terminal-close"
            onClick={onClose}
            type="button"
          >
            ✕
          </button>
        </header>
        <p className="ouchi-terminal-sub">
          {destinationLabel?.trim() || target.host}
          {status === "error" && error ? `（${error}）` : ""}
        </p>
        <div aria-label="ターミナル画面" className="ouchi-terminal-screen">
          {/* xterm.js opens in this inner host, not the padded
              screen: FitAddon measures the terminal element's
              parent, so padding on the parent itself would be
              counted as usable rows/cols and the last line
              (vi's status line) would clip under the padding. */}
          <div className="ouchi-terminal-host" ref={hostRef} />
        </div>
        <div
          aria-hidden="true"
          className="ouchi-terminal-resize"
          onPointerCancel={onResizePointerEnd}
          onPointerDown={onResizePointerDown}
          onPointerMove={onResizePointerMove}
          onPointerUp={onResizePointerEnd}
        />
      </div>
    </div>,
    document.body,
  );
}
