export type PortalStatus = "up" | "down" | "maintenance";


export type PortalServiceScheme = "http" | "https" | "none" | "ssh" | "rdp";

export type PortalServiceProtocol = "tcp" | "udp";

export type PortalProperties = Record<string, string>;

export type PortalDeviceCategory =
  | "network"
  | "physical"
  | "vm"
  | "service";

export type PortalLegacyPresetIconKey =
  | "gitea"
  | "gatus"
  | "proxmox"
  | "omv"
  | "server"
  | "database"
  | "monitor"
  | "container"
  | "globe";

export type PortalGenericIconKey =
  | "applications"
  | "bookmark"
  | "calendar"
  | "camera"
  | "chart"
  | "chat"
  | "cloud"
  | "code"
  | "download"
  | "folder"
  | "home"
  | "key"
  | "lock"
  | "mail"
  | "music"
  | "printer"
  | "shield"
  | "switch"
  | "terminal"
  | "upload"
  | "users"
  | "video"
  | PortalLegacyPresetIconKey;

export type PortalIconKey = PortalLegacyPresetIconKey;

export type PortalIconKind = "url" | "iconify" | "unset";

/**
 * A service icon is an explicit HTTP(S) image URL, or unset (null),
 * which renders one bundled placeholder icon. Legacy `generic:` /
 * `preset:` references normalize to unset; legacy `dashboard:slug`
 * values normalize to the corresponding jsDelivr SVG URL; the
 * retired `favicon` reference also normalizes to unset.
 */
export type PortalIconReference = `url:${string}` | `iconify:${string}`;

/** Default network icon when iconKey is unset (null). */
export const DEFAULT_NETWORK_ICON = "mdi:lan-connect";

export interface PortalNetwork {
  projectId?: string;
  id: string;
  name: string;
  iconKey?: PortalIconReference | null;
  cidr?: string;
  accent: string;
  description?: string;
  properties?: PortalProperties;
  pluginProperties?: PortalProperties;
  instructionProperties?: PortalProperties;
  dhcpRanges?: PortalDhcpRange[];
  sortOrder?: number;
}

export interface PortalDeviceResources {
  memoryPercent: number;
  diskPercent: number;
}

export interface PortalSshInfo {
  user: string;
  port: number;
}

export interface PortalDevice {
  projectId?: string;
  id: string;
  name: string;
  petname?: string;
  properties?: PortalProperties;
  pluginProperties?: PortalProperties;
  instructionProperties?: PortalProperties;
  sortOrder?: number;
  category: PortalDeviceCategory;
  meterEnabled?: boolean;
  description?: string;
  /** Human announcement (ledger/26): newline-separated lines,
   * one announcement per line (max five, 100 chars each),
   * shown as speech bubbles. Absent/null = none. */
  announcement?: string | null;
  /** Optional device icon (ledger/27); null/absent = the
   * category default derived on the display side. */
  iconKey?: PortalIconReference | null;
  ssh?: PortalSshInfo;
  /** Connect-menu switches (absent = SSH on, admin web off). */
  sshEnabled?: boolean;
  /** Legacy combined monitoring switch: the OR of the two
   * switches below, kept for compatibility (absent = on). */
  monitorEnabled?: boolean;
  /** Reachability (active) monitoring switch (absent = on,
   * or monitorEnabled when only that is carried). */
  activeEnabled?: boolean;
  /** Status (info) monitoring switch (absent = on, or
   * monitorEnabled when only that is carried). Service
   * monitoring follows this switch too. */
  statusEnabled?: boolean;
  adminWebEnabled?: boolean;
  adminWebScheme?: "http" | "https" | null;
  adminWebPort?: number | null;
  /** Admin-web forward source (ledger/25): the interface whose
   * IP the admin web URL is built against, paired with
   * adminForwardPort. Client-side string id, like
   * managementInterfaceId. Null/absent = direct. */
  adminForwardInterfaceId?: string | null;
  adminForwardPort?: number | null;
  /** Explicitly configured SSH port (null = unset). ssh.port
   * carries the effective port (22 when unset); this keeps the
   * distinction for the jump command, which only prints a port
   * when one is configured. Absent = unknown (demo data), in
   * which case ssh.port is taken as configured. */
  sshPort?: number | null;
  resources?: PortalDeviceResources;
  /** Information-retrieval interface (client-side string id). */
  managementInterfaceId?: string | null;
  /** Jump (bastion) device id, or null for a direct connection. */
  jumpDeviceId?: number | null;
}

/** What sort of interface this is (migration 041). */
export type PortalInterfaceKind =
  | "physical"
  | "logical"
  | "bridge"
  | "lag"
  | "wireguard"
  | "vlan"
  | "tailscale"
  | "vpn"
  | "internet";

export const PORTAL_INTERFACE_KIND_LABELS: Record<PortalInterfaceKind, string> = {
  physical: "物理",
  logical: "論理",
  bridge: "ブリッジ",
  lag: "LAG",
  wireguard: "WireGuard",
  vlan: "VLAN",
  tailscale: "Tailscale",
  vpn: "VPN",
  internet: "インターネット",
};

export const PORTAL_INTERFACE_KINDS: PortalInterfaceKind[] = [
  "physical",
  "logical",
  "bridge",
  "lag",
  "wireguard",
  "vlan",
  "tailscale",
  "vpn",
  "internet",
];

export interface PortalInterface {
  projectId?: string;
  id: string;
  deviceId: string;
  name: string;
  kind?: PortalInterfaceKind;
  networkId: string | null;
  ip: string;
  mac?: string;
  monitorEnabled?: boolean;
  properties?: PortalProperties;
  pluginProperties?: PortalProperties;
  instructionProperties?: PortalProperties;
}

export type PortalLineEndpointShape =
  | "none"
  | "arrow"
  | "circle"
  | "square"
  | "diamond";

export interface PortalRelationName {
  projectId?: string;
  id: string;
  name: string;
  color: string;
  lineStart: PortalLineEndpointShape;
  lineEnd: PortalLineEndpointShape;
  relationCount: number;
  sortOrder?: number;
}

export interface PortalRelation {
  projectId?: string;
  id: string;
  relationNameId: string;
  relationName: string;
  fromDeviceId: string | null;
  toDeviceId: string | null;
  fromInterfaceId: string | null;
  toInterfaceId: string | null;
  fromServiceId: string | null;
  toServiceId: string | null;
  fromLabel: string;
  toLabel: string;
  properties?: PortalProperties;
  pluginProperties?: PortalProperties;
  instructionProperties?: PortalProperties;
  sortOrder?: number;
  color: string;
  lineStart: PortalLineEndpointShape;
  lineEnd: PortalLineEndpointShape;
}

export interface PortalService {
  projectId?: string;
  id: string;
  /** Owning device; every service belongs to a device
   * (SaaS services belong to a pseudo-device). */
  deviceId: string;
  /** Optional interface restriction within the owning device;
   * null = not restricted to one interface. */
  interfaceId: string | null;
  petname: string;
  description?: string;
  announcement?: string | null;
  properties?: PortalProperties;
  pluginProperties?: PortalProperties;
  instructionProperties?: PortalProperties;
  sortOrder?: number;
  scheme: PortalServiceScheme;
  port: number;
  protocol: PortalServiceProtocol;
  topPath: string;
  monitorPath: string;
  serviceUrl?: string;
  sshUsername?: string;
  /** Forward (port-forward) source interface id, paired with
   * forwardPort. When set, URLs are built from that interface's
   * IP and forwardPort instead of the service's own. */
  forwardInterfaceId?: string | null;
  forwardPort?: number | null;
  /** Resolved IP of the forward interface (null when it has no
   * IP, in which case no URL is built). */
  forwardIp?: string | null;
  monitorEnabled?: boolean;
  iconKey: PortalIconReference | null;
  url?: string | null;
  monitorUrl?: string | null;
  status?: PortalStatus;
}

export interface PortalSettings {
  domain: string;
  title: string;
  properties?: PortalProperties;
  pluginProperties?: PortalProperties;
  instructionProperties?: PortalProperties;
  /** Seconds without a status update before a device or service is
   * judged stale (err). Deployment-wide, not part of the ledger.
   * Always present in API responses; optional here because demo and
   * YAML data sources do not carry it. */
  statusTimeoutSeconds?: number;
}

export interface PortalProject {
  id: string;
  name: string;
  title: string;
  color: string;
  properties: PortalProperties;
  pluginProperties?: PortalProperties;
  instructionProperties?: PortalProperties;
}

export interface PortalDataV2 {
  version: 2;
  networks: PortalNetwork[];
  devices: PortalDevice[];
  interfaces: PortalInterface[];
  relationNames: PortalRelationName[];
  relations: PortalRelation[];
  services: PortalService[];
  settings?: PortalSettings;
  projects?: PortalProject[];
}

export interface OuchiPortalProps {
  data?: PortalDataV2;
  apiBaseUrl?: string;
  /**
   * Enables the static YAML data source. When set, the portal loads this file
   * instead of the REST API. Management screens remain available for demo,
   * but mutations are disabled.
   */
  yamlUrl?: string;
  /** Hide all management UI. YAML demo mode still exposes save-disabled UI. */
  readOnly?: boolean;
  showTitle?: boolean;
  /**
   * When given, the portal registers its "back to the portal top"
   * handler here so a brand header rendered outside the portal (the
   * app shell) can send the user home from any sub-view.
   */
  goHomeRef?: { current: (() => void) | null };
  initialSelectedDeviceId?: string;
  onDataChange?: (data: PortalDataV2) => void;
  className?: string;
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export interface ValidationResult<T> {
  value?: T;
  issues: ValidationIssue[];
}

/**
 * REST API response model. IDs are SQLite INTEGER ids and are intentionally
 * kept numeric at the API boundary; the SPA stringifies them in its adapter.
 */
export interface PortalApiProject {
  id: number;
  name: string;
  title: string;
  color: string;
  properties: PortalProperties;
  pluginProperties: PortalProperties;
  instructionProperties: PortalProperties;
}

/** One DHCP pool range on a network, as IPv4 address strings. */
export interface PortalDhcpRange {
  start: string;
  end: string;
}

export interface PortalApiNetwork {
  id: number;
  projectId: number;
  name: string;
  iconKey: PortalIconReference | null;
  cidr: string | null;
  accent: string;
  description: string | null;
  properties: PortalProperties;
  pluginProperties: PortalProperties;
  instructionProperties: PortalProperties;
  dhcpRanges: PortalDhcpRange[];
  sortOrder: number;
}

export interface PortalApiInterface {
  id: number;
  projectId: number;
  deviceId: number;
  name: string;
  kind: PortalInterfaceKind;
  networkId: number | null;
  ip: string | null;
  mac: string | null;
  monitorEnabled: boolean;
  properties: PortalProperties;
  pluginProperties: PortalProperties;
  instructionProperties: PortalProperties;
}

export interface PortalApiDevice {
  id: number;
  projectId: number;
  hostname: string;
  petname: string | null;
  properties: PortalProperties;
  pluginProperties: PortalProperties;
  instructionProperties: PortalProperties;
  category: PortalDeviceCategory;
  sshUser: string | null;
  sshPort: number | null;
  /** Whether the connect menu offers SSH for this device. */
  sshEnabled: boolean;
  /** Legacy combined switch, always the OR of activeEnabled
   * and statusEnabled; false only when both are off. */
  monitorEnabled: boolean;
  /** Reachability monitoring: targets.reachability and the
   * active judgement skip the device when false. */
  activeEnabled: boolean;
  /** Status monitoring: targets.info / targets.services and
   * the status judgement skip the device (and its services)
   * when false. */
  statusEnabled: boolean;
  /** The admin web UI offered next to SSH in the connect
   * menu: enabled flag plus its scheme and port (port null =
   * the scheme's default). */
  adminWebEnabled: boolean;
  adminWebScheme: "http" | "https" | null;
  adminWebPort: number | null;
  /** Admin-web forward source: interface id + forwarded port,
   * both set or both null. When set, the admin web URL is
   * built from that interface's IP and adminForwardPort
   * (adminWebPort is the device-side port and loses). */
  adminForwardInterfaceId: number | null;
  adminForwardPort: number | null;
  meterEnabled: boolean;
  description: string | null;
  /** Human announcement (ledger/26), null = none. */
  announcement: string | null;
  /** Optional device icon (ledger/27); null = category default. */
  iconKey: PortalIconReference | null;
  sortOrder: number;
  /** Information-retrieval interface: the device interface whose
   * IP address an external checker pulls this device's metrics
   * from. How it fetches them is the checker's business; ouchi
   * holds only the reference. Null when not configured. */
  managementInterfaceId: number | null;
  /** Jump (bastion) device in the same project; null = direct. */
  jumpDeviceId: number | null;
  interfaces: PortalApiInterface[];
}

export interface PortalApiRelationName {
  id: number;
  projectId: number;
  name: string;
  color: string;
  lineStart: PortalLineEndpointShape;
  lineEnd: PortalLineEndpointShape;
  relationCount: number;
  sortOrder: number;
}

export interface PortalApiRelation {
  id: number;
  projectId: number;
  relationNameId: number;
  relationName: string;
  fromDeviceId: number;
  toDeviceId: number;
  fromInterfaceId: number | null;
  toInterfaceId: number | null;
  fromInterfaceName: string | null;
  toInterfaceName: string | null;
  fromServiceId: number | null;
  toServiceId: number | null;
  fromServiceName: string | null;
  toServiceName: string | null;
  fromLabel: string;
  toLabel: string;
  properties: PortalProperties;
  pluginProperties: PortalProperties;
  instructionProperties: PortalProperties;
  sortOrder: number;
  color: string;
  lineStart: PortalLineEndpointShape;
  lineEnd: PortalLineEndpointShape;
}

export interface PortalApiService {
  id: number;
  projectId: number;
  deviceId: number;
  interfaceId: number | null;
  petname: string;
  description: string | null;
  announcement: string | null;
  properties: PortalProperties;
  pluginProperties: PortalProperties;
  instructionProperties: PortalProperties;
  port: number;
  protocol: PortalServiceProtocol;
  scheme: PortalServiceScheme;
  topPath: string | null;
  monitorPath: string | null;
  serviceUrl: string | null;
  sshUsername: string | null;
  forwardInterfaceId: number | null;
  forwardPort: number | null;
  forwardIp: string | null;
  iconKey: PortalIconReference | null;
  monitorEnabled: boolean;
  sortOrder: number;
  url: string | null;
  monitorUrl: string | null;
  status?: PortalStatus;
}

export interface PortalApiData {
  version: 2;
  projects: PortalApiProject[];
  networks: PortalApiNetwork[];
  devices: PortalApiDevice[];
  services: PortalApiService[];
  relationNames: PortalApiRelationName[];
  relations: PortalApiRelation[];
  settings: PortalSettings;
}

export interface PortalSettingsInput {
  title: string;
  properties?: PortalProperties;
  statusTimeoutSeconds?: number;
}

export interface PortalProjectInput {
  name: string;
  title?: string;
  color?: string;
  properties?: PortalProperties;
  instructionProperties?: PortalProperties;
}

export interface PortalNetworkInput {
  projectId?: number;
  name: string;
  iconKey?: PortalIconReference | null;
  cidr?: string | null;
  accent: string;
  description?: string | null;
  properties?: PortalProperties;
  instructionProperties?: PortalProperties;
  dhcpRanges?: PortalDhcpRange[];
  sortOrder?: number;
}

export interface PortalDeviceInput {
  projectId?: number;
  hostname: string;
  petname?: string | null;
  properties?: PortalProperties;
  instructionProperties?: PortalProperties;
  category: PortalDeviceCategory;
  sshUser?: string | null;
  sshPort?: number | null;
  sshEnabled?: boolean;
  /** Legacy combined switch: when specified it sets both
   * activeEnabled and statusEnabled (compatibility). New
   * clients send the two switches below instead. */
  monitorEnabled?: boolean;
  activeEnabled?: boolean;
  statusEnabled?: boolean;
  adminWebEnabled?: boolean;
  adminWebScheme?: "http" | "https" | null;
  adminWebPort?: number | null;
  adminForwardInterfaceId?: number | null;
  adminForwardPort?: number | null;
  meterEnabled: boolean;
  description?: string | null;
  /** Announcement: omitted keeps the stored value on update;
   * explicit null or "" clears it. Newline-separated, at most
   * five non-empty lines of at most 100 characters each. */
  announcement?: string | null;
  /** Device icon: omitted keeps the stored value on update;
   * explicit null or "" clears it. */
  iconKey?: PortalIconReference | null;
  sortOrder?: number;
  managementInterfaceId?: number | null;
  jumpDeviceId?: number | null;
}

export interface PortalInterfaceInput {
  projectId?: number;
  deviceId: number;
  name: string;
  kind?: PortalInterfaceKind;
  networkId: number | null;
  ip?: string | null;
  mac?: string | null;
  monitorEnabled?: boolean;
  properties?: PortalProperties;
  instructionProperties?: PortalProperties;
}

export interface PortalRelationInput {
  projectId?: number;
  relationName: string;
  fromInterfaceId?: number | null;
  toInterfaceId?: number | null;
  fromServiceId?: number | null;
  toServiceId?: number | null;
  fromLabel?: string;
  toLabel?: string;
  properties?: PortalProperties;
  instructionProperties?: PortalProperties;
  sortOrder?: number;
}

export interface PortalRelationNameInput {
  projectId?: number;
  name: string;
  color: string;
  lineStart?: PortalLineEndpointShape;
  lineEnd?: PortalLineEndpointShape;
  sortOrder?: number;
}

export interface PortalServiceInput {
  projectId?: number;
  /** Owning device (required). Omitted on create derives
   * from interfaceId, and is a 400 without either; omitted
   * on update = keep (or derived when interfaceId alone is
   * given); explicit null is a 400. */
  deviceId?: number | null;
  /** Optional interface restriction within deviceId. Omitted
   * on update = keep; explicit null lifts the restriction
   * and keeps the device. */
  interfaceId?: number | null;
  petname: string;
  description?: string | null;
  announcement?: string | null;
  properties?: PortalProperties;
  instructionProperties?: PortalProperties;
  port: number;
  protocol: PortalServiceProtocol;
  scheme: PortalServiceScheme;
  topPath?: string | null;
  monitorPath?: string | null;
  serviceUrl?: string | null;
  sshUsername?: string | null;
  forwardInterfaceId?: number | null;
  forwardPort?: number | null;
  monitorEnabled?: boolean;
  iconKey?: PortalIconReference | null;
  sortOrder?: number;
}

export const PORTAL_STATUSES: PortalStatus[] = [
  "up",
  "down",
  "maintenance",
];

export const PORTAL_SERVICE_SCHEMES: PortalServiceScheme[] = [
  "http",
  "https",
  "none",
  "ssh",
  "rdp",
];

export const PORTAL_DEVICE_CATEGORIES: PortalDeviceCategory[] = [
  "network",
  "physical",
  "vm",
  "service",
];

export const PORTAL_ICON_KEYS: PortalIconKey[] = [
  "gitea",
  "gatus",
  "proxmox",
  "omv",
  "server",
  "database",
  "monitor",
  "container",
  "globe",
];

export const PORTAL_GENERIC_ICON_KEYS: PortalGenericIconKey[] = [
  "applications",
  "bookmark",
  "calendar",
  "camera",
  "chart",
  "chat",
  "cloud",
  "code",
  "download",
  "folder",
  "home",
  "key",
  "lock",
  "mail",
  "music",
  "printer",
  "shield",
  "terminal",
  "upload",
  "users",
  "video",
  ...PORTAL_ICON_KEYS,
];

export const DEVICE_CATEGORY_LABELS: Record<PortalDeviceCategory, string> = {
  network: "ネットワーク機器",
  physical: "物理マシン",
  vm: "VM",
  // The category key stays "service" in data, but the label is
  // SaaS: the word サービス already means the service entity, and
  // this category is for SaaS pseudo-devices (Notion, pCloud).
  service: "SaaS",
};

/**
 * Resolve a device's two monitoring switches from an input
 * that may carry the legacy combined monitorEnabled, the
 * individual activeEnabled / statusEnabled, or neither.
 * A specified monitorEnabled sets both (the compatibility
 * rule: older clients flipping it — including ones spreading
 * a GET response that also carries the individual fields —
 * keep working). Otherwise each switch falls back to the
 * current stored value when updating, or to on when creating
 * / importing.
 */
export function resolveDeviceMonitorSwitches(
  input: {
    monitorEnabled?: boolean;
    activeEnabled?: boolean;
    statusEnabled?: boolean;
  },
  current?: { activeEnabled: boolean; statusEnabled: boolean },
): { activeEnabled: boolean; statusEnabled: boolean } {
  if (typeof input.monitorEnabled === "boolean") {
    return {
      activeEnabled: input.monitorEnabled,
      statusEnabled: input.monitorEnabled,
    };
  }
  return {
    activeEnabled:
      typeof input.activeEnabled === "boolean"
        ? input.activeEnabled
        : (current?.activeEnabled ?? true),
    statusEnabled:
      typeof input.statusEnabled === "boolean"
        ? input.statusEnabled
        : (current?.statusEnabled ?? true),
  };
}
