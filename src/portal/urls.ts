import type {
  PortalDevice,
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
    "scheme" | "port" | "topPath" | "serviceUrl" | "sshUsername"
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
    const user = service.sshUsername?.trim();
    const authority = user ? `${user}@${ip}` : ip;
    return `ssh://${authority}:${service.port}`;
  }
  return `${service.scheme}://${ip}:${service.port}${normalizePath(
    service.topPath,
  )}`;
}

/**
 * The SFTP variant of an SSH service's URL. SFTP rides on the same
 * connection as SSH (same host, port and sshUsername), so no separate
 * service or scheme exists for it; the chooser menu on SSH tiles
 * offers both. An explicit ssh:// URL keeps its authority with the
 * scheme swapped; any other explicit URL has no SFTP form.
 */
export function buildSftpUrl(
  service: Pick<
    PortalService,
    "scheme" | "port" | "serviceUrl" | "sshUsername"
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
  const user = service.sshUsername?.trim();
  const authority = user ? `${user}@${ip}` : ip;
  return `sftp://${authority}:${service.port}`;
}

export interface DeviceConnectTargets {
  sshUrl: string | null;
  sftpUrl: string | null;
  webUrl: string | null;
}

/**
 * The connect-menu targets for a device itself (the status
 * cards, the detail popup, the map cards, 2026-12-09), as
 * opposed to one of its service tiles: SSH/SFTP and the admin
 * web UI, each gated by the device's own switches.
 *
 * SSH/SFTP: an SSH service of the device wins — built against
 * the given interface, the way the map tiles build theirs.
 * Otherwise the target is the interface itself: the device's
 * own SSH info (user / port) refines it when present, and a
 * bare ssh://<ip>:22 is the floor, so any device with a
 * reachable interface offers SSH (user decision 2026-12-09:
 * usable whether or not an SSH service exists) — unless the
 * device's SSH switch is off.
 *
 * Admin web: the registered scheme against the same interface,
 * on the registered port or the scheme's default.
 *
 * Null when every entry is switched off or there is no
 * interface to aim at, in which case no button is shown.
 */
export function buildDeviceConnectUrls(
  device: Pick<
    PortalDevice,
    | "ssh"
    | "sshEnabled"
    | "sftpEnabled"
    | "adminWebEnabled"
    | "adminWebScheme"
    | "adminWebPort"
  >,
  sshServices: Array<
    Pick<
      PortalService,
      "scheme" | "port" | "topPath" | "serviceUrl" | "sshUsername"
    >
  >,
  iface: Pick<PortalInterface, "ip"> | undefined,
): DeviceConnectTargets | null {
  if (!iface || !iface.ip.trim()) {
    return null;
  }
  let sshUrl: string | null = null;
  let sftpUrl: string | null = null;
  const sshOffered = device.sshEnabled !== false;
  const sftpOffered = device.sftpEnabled !== false;
  if (sshOffered || sftpOffered) {
    for (const service of sshServices) {
      if (sshOffered && !sshUrl) {
        sshUrl = buildServiceUrl(service, iface);
      }
      if (sftpOffered && !sftpUrl) {
        sftpUrl = buildSftpUrl(service, iface);
      }
      if ((!sshOffered || sshUrl) && (!sftpOffered || sftpUrl)) {
        break;
      }
    }
    if ((sshOffered && !sshUrl) || (sftpOffered && !sftpUrl)) {
      const synthesized = {
        scheme: "ssh" as const,
        port: device.ssh?.port || 22,
        topPath: "/",
        serviceUrl: undefined,
        sshUsername: device.ssh?.user || undefined,
      };
      if (sshOffered && !sshUrl) {
        sshUrl = buildServiceUrl(synthesized, iface);
      }
      if (sftpOffered && !sftpUrl) {
        sftpUrl = buildSftpUrl(synthesized, iface);
      }
    }
  }
  let webUrl: string | null = null;
  if (device.adminWebEnabled && device.adminWebScheme) {
    const port =
      device.adminWebPort ??
      (device.adminWebScheme === "https" ? 443 : 80);
    webUrl = `${device.adminWebScheme}://${iface.ip.trim()}:${port}/`;
  }
  if (!sshUrl && !sftpUrl && !webUrl) {
    return null;
  }
  return { sshUrl, sftpUrl, webUrl };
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
  service: Pick<PortalService, "scheme" | "port" | "sshUsername" | "petname">,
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
  const user = service.sshUsername?.trim();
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
