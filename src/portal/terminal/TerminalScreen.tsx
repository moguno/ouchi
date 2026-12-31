import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { TerminalIcon } from "../icons";
import "./terminal.css";

const USERNAME_STORAGE_KEY = "ouchi.terminal.username.v1";

/** The classic terminal size every session starts at
 * (2026-12-29). The separate window is sized to fit exactly
 * this many cells; resizing the window afterwards refits as
 * before. */
export const INITIAL_TERMINAL_COLS = 80;
export const INITIAL_TERMINAL_ROWS = 24;

/** Width FitAddon reserves for the scrollbar when fitting
 * (its default overview-ruler width). The window sizing below
 * must include it or the fit lands one column short. */
const TERMINAL_SCROLLBAR_WIDTH = 14;

/** Inner window size that makes the terminal host exactly
 * INITIAL_TERMINAL_COLS x INITIAL_TERMINAL_ROWS cells, given
 * the current inner size, the host's current size, and the
 * measured cell size. Everything around the host (window and
 * screen padding, the destination line) is carried over from
 * the current layout, so it stays correct whatever the label
 * does. Cell size is measured, not assumed: Consolas, Menlo
 * and DejaVu Sans Mono all advance differently at 14px. */
export function terminalWindowInnerSize(current: {
  innerWidth: number;
  innerHeight: number;
  hostWidth: number;
  hostHeight: number;
  cellWidth: number;
  cellHeight: number;
}): { width: number; height: number } {
  return {
    width: Math.ceil(
      current.innerWidth -
        current.hostWidth +
        INITIAL_TERMINAL_COLS * current.cellWidth +
        TERMINAL_SCROLLBAR_WIDTH +
        // A spare pixel: the measured cell width comes from a
        // rounded screen width, and FitAddon floors, so an
        // exact-looking fit can land one column short.
        1,
    ),
    height: Math.ceil(
      current.innerHeight -
        current.hostHeight +
        INITIAL_TERMINAL_ROWS * current.cellHeight,
    ),
  };
}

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
  host?: string;
  /** Global terminal: plain shell, all ouchi keys in ~/.ssh. */
  global?: boolean;
  keyId?: string;
  username?: string;
  /** Prompt default inside the terminal when username is
   * omitted (Enter accepts it). */
  defaultUsername?: string;
  port?: number;
  jump?: Array<{ host: string; username?: string; port?: number }>;
}

/** Heading beside the terminal icon at the top of the window
 * (2026-12-30): the destination (device name, jump route, or
 * host) for a device terminal, and ouchi.localターミナル for
 * the global one, which has no destination of its own. */
export function terminalHeadingLabel(
  target: TerminalTarget,
  destinationLabel?: string | null,
): string {
  return (
    destinationLabel?.trim() ||
    target.host ||
    (target.global ? "ouchi.localターミナル" : "")
  );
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


/** Whether a paste needs the confirmation window first
 * (2026-12-28, Tera Term style): anything containing a line
 * break, including a single line with a trailing newline —
 * pasting it runs the command immediately, which is exactly
 * the accident the window guards against. A plain single
 * line pastes straight through. */
export function pasteNeedsConfirmation(text: string): boolean {
  return /[\r\n]/.test(text);
}

/** Right-click behaviour, VS Code / Windows Terminal style:
 * with a selection it copies (and the caller clears the
 * selection, so the next right-click pastes); without one it
 * pastes where the async Clipboard API can read. On insecure
 * origins the API is absent, so a no-selection right-click
 * falls through to the browser's own menu, whose Paste still
 * works — copying needs no such fallback because the legacy
 * execCommand path covers it. */
export function terminalRightClickAction(
  hasSelection: boolean,
  canReadClipboard: boolean,
): "copy" | "paste" | "native" {
  if (hasSelection) return "copy";
  return canReadClipboard ? "paste" : "native";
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

/** The built-in terminal screen, filling its own browser
 * window (TerminalWindow.tsx opens it; it used to be a modal
 * over the portal until 2026-12-29). Creates a disposable
 * sandbox session on mount, streams its tty over SSE into
 * xterm.js (full VT emulation, so vi / less / top work),
 * sends keystrokes and tty resizes back, and destroys the
 * session (container + key) when the window closes or ssh
 * exits. xterm.js is bundled, not a CDN. */
export function TerminalScreen({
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
  const termRef = useRef<Terminal | null>(null);
  /** Multi-line paste held for confirmation; null when the
   * confirmation window is closed. Nothing reaches the tty
   * until the user presses 送信. */
  const [pendingPaste, setPendingPaste] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let source: EventSource | null = null;
    let observer: ResizeObserver | null = null;
    const term = new Terminal({
      cols: INITIAL_TERMINAL_COLS,
      rows: INITIAL_TERMINAL_ROWS,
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
      // Size the window to the initial 80x24 before fitting:
      // openTerminalWindow can only guess the cell size (it
      // depends on the OS monospace font), so measure the
      // rendered cells here and resize to match. resizeTo
      // only takes effect on a window script opened; in a tab
      // it is ignored and the fit below simply fills the tab.
      const screen =
        hostRef.current.querySelector(".xterm-screen");
      if (screen) {
        const hostRect = hostRef.current.getBoundingClientRect();
        const screenRect = screen.getBoundingClientRect();
        const inner = terminalWindowInnerSize({
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          hostWidth: hostRect.width,
          hostHeight: hostRect.height,
          cellWidth: screenRect.width / INITIAL_TERMINAL_COLS,
          cellHeight: screenRect.height / INITIAL_TERMINAL_ROWS,
        });
        window.resizeTo(
          inner.width + (window.outerWidth - window.innerWidth),
          inner.height + (window.outerHeight - window.innerHeight),
        );
      }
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
    // Clipboard: Ctrl+Shift+V / right-click paste and
    // Ctrl+Shift+C / right-click-with-selection copy, via
    // the async Clipboard API where available (secure
    // contexts). On plain-HTTP LAN origins that API is absent,
    // so leave the native behaviour alone there: the browser's
    // own paste (Ctrl+V / context-menu Paste) fires a paste
    // event on xterm.js's textarea, which it already handles.
    // TS lib types clipboard as always present; on insecure
    // origins it is actually undefined at runtime.
    const clipboard = navigator.clipboard as Clipboard | undefined;
    // Every paste path funnels through here: multi-line text
    // is held for the confirmation window, a single line
    // goes straight to the tty.
    const requestPaste = (text: string) => {
      if (!text) return;
      if (pasteNeedsConfirmation(text)) {
        setPendingPaste(text);
      } else {
        term.paste(text);
      }
    };
    const pasteFromClipboard = () => {
      void clipboard
        ?.readText()
        .then((text) => {
          if (text) requestPaste(text);
        })
        .catch(() => undefined);
    };
    // Native paste (Ctrl+V, context-menu Paste, middle-click)
    // lands on xterm.js's textarea, which would send it
    // straight to the tty. Intercept in the capture phase on
    // the host — before xterm.js sees it — and hold
    // multi-line text for confirmation. Single-line paste is
    // left alone for xterm.js to handle as before.
    const onPaste = (event: ClipboardEvent) => {
      const text =
        event.clipboardData?.getData("text/plain") ??
        event.clipboardData?.getData("text") ??
        "";
      if (!pasteNeedsConfirmation(text)) return;
      event.preventDefault();
      event.stopPropagation();
      setPendingPaste(text);
    };
    hostRef.current?.addEventListener("paste", onPaste, true);
    // Shared by Ctrl+Shift+C and right-click-with-selection.
    const copySelection = () => {
      const selection = term.getSelection();
      if (!selection) return;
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
        copySelection();
        return false;
      }
      return true;
    });
    const onContextMenu = (event: MouseEvent) => {
      const action = terminalRightClickAction(
        term.hasSelection(),
        Boolean(clipboard?.readText),
      );
      if (action === "native") return;
      event.preventDefault();
      if (action === "copy") {
        copySelection();
        // Clear so the next right-click pastes instead of
        // copying the same text again.
        term.clearSelection();
      } else {
        pasteFromClipboard();
      }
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
    // Closing the window does not unmount React, so destroy
    // the session on pagehide too (keepalive lets the DELETE
    // outlive the page). A reload therefore starts a fresh
    // session instead of orphaning the old one.
    const onPageHide = () => {
      if (sessionIdRef.current) {
        void fetch(`/api/terminal/sessions/${sessionIdRef.current}`, {
          method: "DELETE",
          keepalive: true,
        });
        sessionIdRef.current = null;
      }
    };
    window.addEventListener("pagehide", onPageHide);

    void (async () => {
      try {
        // Let the window resize above land and refit before
        // creating the session, so the tty starts at the
        // fitted size (80x24 in its own window) instead of
        // being resized a moment later.
        await new Promise((resolve) =>
          requestAnimationFrame(resolve),
        );
        if (cancelled) return;
        fit.fit();
        const response = await fetch("/api/terminal/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ...target,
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
        // Sync the tty size in case the window was resized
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
      window.removeEventListener("pagehide", onPageHide);
      host?.removeEventListener("wheel", onWheel);
      host?.removeEventListener("contextmenu", onContextMenu);
      host?.removeEventListener("paste", onPaste, true);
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
    // The target is fixed for the window's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div aria-label="ターミナル" className="ouchi-terminal-window">
      <p className="ouchi-terminal-sub">
        <TerminalIcon size={18} />
        <span>
          {terminalHeadingLabel(target, destinationLabel)}
          {status === "error" && error ? `（${error}）` : ""}
        </span>
      </p>
      <div aria-label="ターミナル画面" className="ouchi-terminal-screen">
        {/* xterm.js opens in this inner host, not the padded
            screen: FitAddon measures the terminal element's
            parent, so padding on the parent itself would be
            counted as usable rows/cols and the last line
            (vi's status line) would clip under the padding. */}
        <div className="ouchi-terminal-host" ref={hostRef} />
      </div>
      {pendingPaste !== null && (
        <div
          className="ouchi-terminal-paste-backdrop"
          onClick={() => {
            setPendingPaste(null);
            termRef.current?.focus();
          }}
        >
          <div
            aria-label="複数行の貼り付け"
            className="ouchi-terminal-paste-confirm"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setPendingPaste(null);
                termRef.current?.focus();
              }
            }}
            role="alertdialog"
          >
            <h3>複数行の貼り付け</h3>
            <pre className="ouchi-terminal-paste-preview">
              {pendingPaste}
            </pre>
            <div className="ouchi-terminal-paste-actions">
              <button
                autoFocus
                className="ouchi-terminal-paste-cancel"
                onClick={() => {
                  setPendingPaste(null);
                  termRef.current?.focus();
                }}
                type="button"
              >
                キャンセル
              </button>
              <button
                className="ouchi-terminal-paste-send"
                onClick={() => {
                  const text = pendingPaste;
                  setPendingPaste(null);
                  termRef.current?.paste(text);
                  termRef.current?.focus();
                }}
                type="button"
              >
                送信
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
