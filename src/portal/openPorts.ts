// Open-port display for unregistered addresses (2026-12-31):
// pochi TCP-probes 22 (SSH banner) / 80 / 443 on responding
// addresses that do not resolve to the ledger and reports the
// open ones as ordinary service fragments (scheme unset — a
// bare connect does not identify HTTP/HTTPS). The portal
// derives the SSH/HTTP/HTTPS labels from the port number.

export type OpenPortKind = "ssh" | "http" | "https";

export const PROBED_PORT_KINDS: Record<number, OpenPortKind> = {
  22: "ssh",
  80: "http",
  443: "https",
};

export const OPEN_PORT_LABELS: Record<OpenPortKind, string> = {
  ssh: "SSH",
  http: "HTTP",
  https: "HTTPS",
};

/** Probed kinds present in a port list, in SSH/HTTP/HTTPS order. */
export function openPortKinds(ports: Iterable<number>): OpenPortKind[] {
  const present = new Set<OpenPortKind>();
  for (const port of ports) {
    const kind = PROBED_PORT_KINDS[port];
    if (kind) {
      present.add(kind);
    }
  }
  return (["ssh", "http", "https"] as OpenPortKind[]).filter((kind) =>
    present.has(kind),
  );
}
