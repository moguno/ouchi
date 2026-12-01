import type {
  PortalInterface,
  PortalService,
} from "./types";

function normalizePath(path: string): string {
  const trimmed = path.trim();
  if (!trimmed || trimmed === "/") {
    return "/";
  }
  return `/${trimmed.replace(/^\/+/, "")}`;
}

export function buildServiceUrl(
  service: Pick<
    PortalService,
    "scheme" | "port" | "topPath" | "serviceUrl" | "username"
  >,
  iface: Pick<PortalInterface, "ip">,
): string | null {
  if (service.scheme === "none" || service.scheme === "rdp") {
    return null;
  }
  const explicitUrl = service.serviceUrl?.trim();
  if (explicitUrl) {
    return explicitUrl;
  }
  const ip = iface.ip.trim();
  if (!ip) {
    return null;
  }
  if (service.scheme === "ssh") {
    const user = service.username?.trim();
    const authority = user ? `${user}@${ip}` : ip;
    return `ssh://${authority}:${service.port}`;
  }
  return `${service.scheme}://${ip}:${service.port}${normalizePath(
    service.topPath,
  )}`;
}

/**
 * The SFTP variant of an SSH service's URL. SFTP rides on the same
 * connection as SSH (same host, port and username), so no separate
 * service or scheme exists for it; the chooser menu on SSH tiles
 * offers both. An explicit ssh:// URL keeps its authority with the
 * scheme swapped; any other explicit URL has no SFTP form.
 */
export function buildSftpUrl(
  service: Pick<
    PortalService,
    "scheme" | "port" | "serviceUrl" | "username"
  >,
  iface: Pick<PortalInterface, "ip">,
): string | null {
  if (service.scheme !== "ssh") {
    return null;
  }
  const explicitUrl = service.serviceUrl?.trim();
  if (explicitUrl) {
    return explicitUrl.startsWith("ssh://")
      ? `sftp://${explicitUrl.slice("ssh://".length)}`
      : null;
  }
  const ip = iface.ip.trim();
  if (!ip) {
    return null;
  }
  const user = service.username?.trim();
  const authority = user ? `${user}@${ip}` : ip;
  return `sftp://${authority}:${service.port}`;
}

export function buildMonitorUrl(
  service: Pick<
    PortalService,
    "scheme" | "port" | "topPath" | "monitorPath" | "serviceUrl"
  >,
  iface: Pick<PortalInterface, "ip">,
): string | null {
  if (
    service.scheme === "none" ||
    service.scheme === "ssh" ||
    service.scheme === "rdp"
  ) {
    return null;
  }
  const explicitUrl = service.serviceUrl?.trim();
  if (explicitUrl) {
    return explicitUrl;
  }
  const ip = iface.ip.trim();
  if (!ip) {
    return null;
  }
  const monitorPath = service.monitorPath.trim() || service.topPath;
  return `${service.scheme}://${ip}:${service.port}${normalizePath(
    monitorPath,
  )}`;
}

export interface RdpFile {
  filename: string;
  content: string;
}

export function buildRdpFile(
  service: Pick<PortalService, "scheme" | "port" | "username" | "petname">,
  iface: Pick<PortalInterface, "ip">,
): RdpFile | null {
  if (service.scheme !== "rdp") {
    return null;
  }
  const ip = iface.ip.trim();
  if (!ip) {
    return null;
  }
  const lines = [`full address:s:${ip}:${service.port}`];
  const user = service.username?.trim();
  if (user) {
    lines.push(`username:s:${user}`);
  }
  const base = (service.petname.trim() || "service").replace(
    /[\\/:*?"<>|]/g,
    "_",
  );
  return { filename: `${base}.rdp`, content: `${lines.join("\r\n")}\r\n` };
}

export function downloadRdpFile(file: RdpFile): void {
  const blob = new Blob([file.content], {
    type: "application/octet-stream",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = file.filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
