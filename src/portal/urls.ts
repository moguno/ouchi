import type {
  PortalDevice,
  PortalInterface,
  PortalService,
} from "./types";

type ForwardFields = Pick<PortalService, "forwardPort" | "forwardIp"> & {
  /** Owner/restriction ids; string in the portal, number in
   * the API. Absent on legacy callers. */
  deviceId?: string | number | null;
  interfaceId?: string | number | null;
};

/** The address inputs for service URL building: ip is the
 * restricted interface's IP, managementIp the owning device's
 * management interface IP. */
export interface ServiceHostAddress {
  ip: string;
  managementIp?: string | null;
}

/**
 * The authority a service URL is built against, in order:
 * an explicit serviceUrl (handled by the callers), then a
 * forward (port-forward) source's IP and forwardPort, then
 * the restricted interface's IP, then the owning device's
 * management interface IP. A configured step without an IP
 * yields null; it never falls through to a later step (a
 * restricted interface without an IP does not fall back to
 * the management address). Services carrying neither id
 * (legacy callers) use the given ip as before.
 */
function authority(
  service: ForwardFields & { port: number },
  iface: ServiceHostAddress,
): { ip: string; port: number } | null {
  if (service.forwardPort != null) {
    const ip = service.forwardIp?.trim();
    return ip ? { ip, port: service.forwardPort } : null;
  }
  const ip =
    service.interfaceId != null
      ? iface.ip.trim()
      : service.deviceId != null
        ? (iface.managementIp?.trim() ?? "")
        : iface.ip.trim();
  return ip ? { ip, port: service.port } : null;
}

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
    | "scheme"
    | "port"
    | "topPath"
    | "serviceUrl"
    | "sshUsername"
    | "forwardPort"
    | "forwardIp"
  > &
    Pick<ForwardFields, "deviceId" | "interfaceId">,
  iface: ServiceHostAddress,
): string | null {
  if (service.scheme === "none" || service.scheme === "rdp") {
    return null;
  }
  const explicitUrl = service.serviceUrl?.trim();
  if (explicitUrl) {
    return explicitUrl;
  }
  const target = authority(service, iface);
  if (!target) {
    return null;
  }
  if (service.scheme === "ssh") {
    const user = service.sshUsername?.trim();
    const host = user ? `${user}@${target.ip}` : target.ip;
    return `ssh://${host}:${target.port}`;
  }
  return `${service.scheme}://${target.ip}:${target.port}${normalizePath(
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
    | "scheme"
    | "port"
    | "serviceUrl"
    | "sshUsername"
    | "forwardPort"
    | "forwardIp"
  > &
    Pick<ForwardFields, "deviceId" | "interfaceId">,
  iface: ServiceHostAddress,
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
  const target = authority(service, iface);
  if (!target) {
    return null;
  }
  const user = service.sshUsername?.trim();
  const host = user ? `${user}@${target.ip}` : target.ip;
  return `sftp://${host}:${target.port}`;
}

export interface DeviceConnectTargets {
  sshUrl: string | null;
  sftpUrl: string | null;
  webUrl: string | null;
  /** Copyable OpenSSH commands, set instead of the URLs when
   * the device has a jump (bastion) device: an ssh:// URL
   * cannot express the jump route. */
  sshCommand: string | null;
  sftpCommand: string | null;
}

/** The portal-wide lists a device's connect targets resolve
 * against: the jump chain (devices) and the admin forward
 * source / hop addresses (interfaces). */
export interface DeviceConnectContext {
  devices?: PortalDevice[];
  interfaces?: PortalInterface[];
}

type ConnectDevice = Pick<
  PortalDevice,
  | "id"
  | "ssh"
  | "sshPort"
  | "managementInterfaceId"
  | "jumpDeviceId"
>;

// Command-string safety (2026-12-18): the copyable command is
// built from ledger values and pasted into a shell, so every
// part is validated before it is printed, and anything outside
// the safe shape suppresses the command instead of being
// quoted into submission. Usernames mirror the payload
// validator's shape (validationCore.isUsername) minus a
// leading "-", which ssh would read as an option even quoted.
// Hosts must be plain dotted-quad IPv4 without leading zeros
// (a leading zero reads as octal to some resolvers). The one
// shell-active character the username shape allows is the
// backslash (DOMAIN\user); a part containing it is wrapped in
// single quotes, which the shape itself cannot contain.
const COMMAND_USERNAME = /^[A-Za-z0-9._@\\-]{1,64}$/;

function isCommandHost(value: string): boolean {
  const parts = value.split(".");
  return (
    parts.length === 4 &&
    parts.every(
      (part) =>
        /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255,
    )
  );
}

function shellQuote(value: string): string {
  return value.includes("\\") ? `'${value}'` : value;
}

/** One hop / destination spec: [user@]ip, or null when the
 * device's maintenance user is not command-safe. */
function commandDestination(
  device: Pick<PortalDevice, "ssh">,
  ip: string,
): string | null {
  const host = ip.trim();
  if (!isCommandHost(host)) {
    return null;
  }
  const user = device.ssh?.user?.trim() ?? "";
  if (!user) {
    return host;
  }
  if (!COMMAND_USERNAME.test(user) || user.startsWith("-")) {
    return null;
  }
  return `${user}@${host}`;
}

/** The explicitly configured SSH port, or null when unset.
 * ssh.port carries the effective port (22 when unset), so the
 * explicit sshPort field wins when present. */
function commandPort(
  device: Pick<PortalDevice, "ssh" | "sshPort">,
): number | null | undefined {
  const port =
    device.sshPort !== undefined ? device.sshPort : device.ssh?.port;
  if (port === null || port === undefined) {
    return null;
  }
  return Number.isInteger(port) && port >= 1 && port <= 65_535
    ? port
    : undefined;
}

/** A device lookup that accepts both portal id shapes: the
 * API's numeric string ("12") and the YAML demo's positional
 * id ("device-12"), which jumpDeviceId (a number) must match
 * either way. */
function deviceLookup(
  devices: PortalDevice[],
): Map<string, PortalDevice> {
  const byKey = new Map<string, PortalDevice>();
  for (const device of devices) {
    byKey.set(device.id, device);
    const numeric = /(\d+)$/.exec(device.id)?.[1];
    if (numeric && !byKey.has(numeric)) {
      byKey.set(numeric, device);
    }
  }
  return byKey;
}

/** The address a hop is reached at: its management
 * interface's IP when designated, else its first addressed
 * interface — the monitoring targets rule. */
function hopAddress(
  device: ConnectDevice,
  interfaces: PortalInterface[],
): string | null {
  const addressed = interfaces.filter(
    (iface) => iface.deviceId === device.id && iface.ip.trim(),
  );
  const chosen =
    addressed.find(
      (iface) => iface.id === device.managementInterfaceId,
    ) ?? addressed[0];
  return chosen?.ip.trim() ?? null;
}

/**
 * The copyable OpenSSH command for a device behind jump
 * devices (2026-12-18): `ssh -J hop1,hop2 [-p port] dest`,
 * sftp with -P. The chain resolves from the portal device
 * list in connection order (the first hop to connect to comes
 * first, like targets' jumpRoute). Each hop and the
 * destination use that device's maintenance user (omitted
 * when unset; the monitoring user is never used) and print a
 * port only when one is configured. Null when there is no
 * jump device, the chain is broken or cyclic, a hop has no
 * address, or any part is not command-safe.
 */
export function buildSshJumpCommand(
  device: ConnectDevice,
  iface: Pick<PortalInterface, "ip"> | undefined,
  context: DeviceConnectContext,
  kind: "ssh" | "sftp",
): string | null {
  if (device.jumpDeviceId === null || device.jumpDeviceId === undefined) {
    return null;
  }
  if (!iface?.ip.trim()) {
    return null;
  }
  const devices = context.devices ?? [];
  const interfaces = context.interfaces ?? [];
  const byKey = deviceLookup(devices);
  const chain: PortalDevice[] = [];
  const seen = new Set<string>([device.id]);
  let current = byKey.get(String(device.jumpDeviceId));
  while (current) {
    if (seen.has(current.id)) {
      return null;
    }
    seen.add(current.id);
    chain.push(current);
    current =
      current.jumpDeviceId === null ||
      current.jumpDeviceId === undefined
        ? undefined
        : byKey.get(String(current.jumpDeviceId));
    // A jump reference that does not resolve is a broken
    // chain, not the end of one.
    if (
      chain[chain.length - 1].jumpDeviceId !== null &&
      chain[chain.length - 1].jumpDeviceId !== undefined &&
      !current
    ) {
      return null;
    }
  }
  if (chain.length === 0) {
    return null;
  }
  const hops: string[] = [];
  for (const hop of chain.reverse()) {
    const ip = hopAddress(hop, interfaces);
    if (!ip) {
      return null;
    }
    const destination = commandDestination(hop, ip);
    const port = commandPort(hop);
    if (!destination || port === undefined) {
      return null;
    }
    hops.push(port === null ? destination : `${destination}:${port}`);
  }
  const destination = commandDestination(device, iface.ip);
  const port = commandPort(device);
  if (!destination || port === undefined) {
    return null;
  }
  const portFlag =
    port === null
      ? ""
      : kind === "ssh"
        ? ` -p ${port}`
        : ` -P ${port}`;
  return `${kind} -J ${shellQuote(hops.join(","))}${portFlag} ${shellQuote(destination)}`;
}

/**
 * The connect-menu targets for a device itself (the status
 * cards, the detail popup, the map cards, 2026-12-09), as
 * opposed to one of its service tiles: SSH/SFTP and the admin
 * web UI, each gated by the device's own switches.
 *
 * SSH/SFTP: a device with a jump device gets copyable
 * `ssh -J` / `sftp -J` commands instead of URLs (a URL cannot
 * express the route, and the direct address is unreachable by
 * premise); when the command cannot be built safely the
 * entries are omitted rather than falling back to the direct
 * URL. Otherwise an SSH service of the device wins — built
 * against the given interface, the way the map tiles build
 * theirs — and failing that the target is the interface
 * itself: the device's own SSH info (user / port) refines it
 * when present, and a bare ssh://<ip>:22 is the floor, so any
 * device with a reachable interface offers SSH (user decision
 * 2026-12-09: usable whether or not an SSH service exists) —
 * unless the device's SSH switch is off.
 *
 * Admin web: the registered scheme against the management
 * interface (the card interface only as the same fallback
 * SSH uses), on the registered port or the scheme's default.
 * With an admin forward source configured, the URL is built
 * from the forward interface's IP and adminForwardPort
 * instead (adminWebPort is the device-side port and loses);
 * a forward interface without an IP yields no URL and no
 * fallback to the direct address.
 *
 * Null when every entry is switched off or unbuildable; the
 * menu button then carries only edit / announcement.
 */
export function buildDeviceConnectUrls(
  device: Pick<
    PortalDevice,
    | "id"
    | "ssh"
    | "sshPort"
    | "sshEnabled"
    | "sftpEnabled"
    | "adminWebEnabled"
    | "adminWebScheme"
    | "adminWebPort"
    | "adminForwardInterfaceId"
    | "adminForwardPort"
    | "managementInterfaceId"
    | "jumpDeviceId"
  >,
  sshServices: Array<
    Pick<
      PortalService,
      | "scheme"
      | "port"
      | "topPath"
      | "serviceUrl"
      | "sshUsername"
      | "forwardPort"
      | "forwardIp"
    >
  >,
  iface: Pick<PortalInterface, "ip"> | undefined,
  context: DeviceConnectContext = {},
): DeviceConnectTargets | null {
  let sshUrl: string | null = null;
  let sftpUrl: string | null = null;
  let sshCommand: string | null = null;
  let sftpCommand: string | null = null;
  const sshOffered = device.sshEnabled !== false;
  const sftpOffered = device.sftpEnabled !== false;
  // SSH/SFTP and the admin web UI always target the device's
  // management IP (2026-12-18 user correction), not whichever
  // interface the card happens to show. The given interface
  // is only the fallback when no management interface is
  // designated (or it has no address yet).
  const management = (context.interfaces ?? []).find(
    (item) =>
      item.deviceId === device.id &&
      item.id === device.managementInterfaceId &&
      item.ip.trim(),
  );
  const connectIface = management ?? iface;
  if (device.jumpDeviceId !== null && device.jumpDeviceId !== undefined) {
    if (sshOffered) {
      sshCommand = buildSshJumpCommand(device, connectIface, context, "ssh");
    }
    if (sftpOffered) {
      sftpCommand = buildSshJumpCommand(device, connectIface, context, "sftp");
    }
  } else if (connectIface?.ip.trim() && (sshOffered || sftpOffered)) {
    for (const service of sshServices) {
      if (sshOffered && !sshUrl) {
        sshUrl = buildServiceUrl(service, connectIface);
      }
      if (sftpOffered && !sftpUrl) {
        sftpUrl = buildSftpUrl(service, connectIface);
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
        sshUrl = buildServiceUrl(synthesized, connectIface);
      }
      if (sftpOffered && !sftpUrl) {
        sftpUrl = buildSftpUrl(synthesized, connectIface);
      }
    }
  }
  let webUrl: string | null = null;
  if (device.adminWebEnabled && device.adminWebScheme) {
    if (
      device.adminForwardInterfaceId != null ||
      device.adminForwardPort != null
    ) {
      const forward = (context.interfaces ?? []).find(
        (item) => item.id === device.adminForwardInterfaceId,
      );
      const ip = forward?.ip.trim();
      if (ip && device.adminForwardPort != null) {
        webUrl = `${device.adminWebScheme}://${ip}:${device.adminForwardPort}/`;
      }
    } else if (connectIface?.ip.trim()) {
      const port =
        device.adminWebPort ??
        (device.adminWebScheme === "https" ? 443 : 80);
      webUrl = `${device.adminWebScheme}://${connectIface.ip.trim()}:${port}/`;
    }
  }
  if (!sshUrl && !sftpUrl && !webUrl && !sshCommand && !sftpCommand) {
    return null;
  }
  return { sshUrl, sftpUrl, webUrl, sshCommand, sftpCommand };
}

export function buildMonitorUrl(
  service: Pick<
    PortalService,
    | "scheme"
    | "port"
    | "topPath"
    | "monitorPath"
    | "serviceUrl"
    | "forwardPort"
    | "forwardIp"
  > &
    Pick<ForwardFields, "deviceId" | "interfaceId">,
  iface: ServiceHostAddress,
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
  const target = authority(service, iface);
  if (!target) {
    return null;
  }
  const monitorPath = service.monitorPath.trim() || service.topPath;
  return `${service.scheme}://${target.ip}:${target.port}${normalizePath(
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
