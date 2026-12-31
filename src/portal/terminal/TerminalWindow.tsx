import { useEffect } from "react";
import {
  TerminalScreen,
  type TerminalTarget,
} from "./TerminalScreen";

// The terminal lives in its own browser window by default
// (2026-12-29): SSH work and checking ouchi's settings side by
// side was impossible while it was a modal over the portal.
// Every entry point opens `#/terminal?…` in a new window; the
// session is born in that window and owned by it alone, so
// several terminals (the server caps them at 8) never contend.
// The target rides in the hash — host, usernames, jump hops,
// key id, never key material — so the URL is bookmarkable as a
// connection entry for that device.

export function buildTerminalHash(
  target: TerminalTarget,
  destinationLabel?: string | null,
): string {
  const params = new URLSearchParams();
  if (target.global) params.set("global", "1");
  if (target.host) params.set("host", target.host);
  if (target.username) params.set("user", target.username);
  if (target.defaultUsername) {
    params.set("defaultUser", target.defaultUsername);
  }
  if (target.port) params.set("port", String(target.port));
  if (target.keyId) params.set("key", target.keyId);
  if (target.jump?.length) {
    params.set("jump", JSON.stringify(target.jump));
  }
  if (destinationLabel?.trim()) {
    params.set("label", destinationLabel.trim());
  }
  const query = params.toString();
  return `#/terminal${query ? `?${query}` : ""}`;
}

export function parseTerminalHash(
  hash: string,
): { target: TerminalTarget; destinationLabel?: string } | null {
  if (hash !== "#/terminal" && !hash.startsWith("#/terminal?")) {
    return null;
  }
  const params = new URLSearchParams(hash.slice("#/terminal?".length));
  const port = Number(params.get("port"));
  let jump: TerminalTarget["jump"];
  try {
    const parsed = JSON.parse(params.get("jump") ?? "null") as unknown;
    if (Array.isArray(parsed)) {
      jump = parsed.filter(
        (hop): hop is { host: string; username?: string; port?: number } =>
          typeof hop === "object" &&
          hop !== null &&
          typeof (hop as { host?: unknown }).host === "string",
      );
      if (!jump.length) jump = undefined;
    }
  } catch {
    jump = undefined;
  }
  return {
    target: {
      global: params.get("global") === "1" || undefined,
      host: params.get("host") ?? undefined,
      username: params.get("user") ?? undefined,
      defaultUsername: params.get("defaultUser") ?? undefined,
      port: Number.isInteger(port) && port > 0 ? port : undefined,
      keyId: params.get("key") ?? undefined,
      jump,
    },
    destinationLabel: params.get("label") ?? undefined,
  };
}

/** Open the terminal in a separate window (a tab where the
 * browser is set to open tabs instead — that choice is the
 * browser's). Must be called from the click itself so popup
 * blockers let it through. False when the browser blocked it.
 * The size is the initial 80x24 at 14px in a typical
 * monospace font (measured: ~8.43x16px cells, plus padding,
 * the scrollbar FitAddon reserves, and the heading line);
 * the terminal page then measures its
 * actual cells and resizes the window to fit exactly. */
export function openTerminalWindow(
  target: TerminalTarget,
  destinationLabel?: string | null,
): boolean {
  const url = new URL(window.location.href);
  url.hash = buildTerminalHash(target, destinationLabel);
  // The heading line (icon + destination, or
  // ouchi.localターミナル for the global terminal) is always
  // there now, so every window opens at the labelled height.
  const height = 436;
  return (
    window.open(
      url.toString(),
      "_blank",
      `popup,width=722,height=${height}`,
    ) !== null
  );
}

/** The terminal-only page the separate window loads: no portal
 * around it, the window itself is the frame. The title carries
 * the destination so several windows stay distinguishable in
 * the taskbar. Closing the window (or ssh exiting) ends the
 * session. */
export function TerminalWindowPage() {
  const parsed = parseTerminalHash(window.location.hash);
  const label =
    parsed?.destinationLabel?.trim() || parsed?.target.host || "";
  const global = parsed?.target.global;
  useEffect(() => {
    document.title = label
      ? `${label} - ターミナル`
      : global
        ? "ouchi.localターミナル"
        : "ターミナル";
  }, [label, global]);
  if (!parsed) return null;
  return (
    <TerminalScreen
      destinationLabel={parsed.destinationLabel}
      onClose={() => window.close()}
      target={parsed.target}
    />
  );
}
