import type {
  PortalDeviceInput,
  PortalDhcpRange,
  PortalLineEndpointShape,
  PortalProperties,
  PortalServiceInput,
  ValidationIssue,
  PortalIconReference,
  PortalInterfaceKind,
} from "../src/portal/types";

export const LEDGER_FORMAT = "ouchi-ledger/28";
export const V28_LEDGER_FORMAT = "ouchi-ledger/28";
export const V27_LEDGER_FORMAT = "ouchi-ledger/27";
export const V26_LEDGER_FORMAT = "ouchi-ledger/26";
export const V25_LEDGER_FORMAT = "ouchi-ledger/25";
export const V24_LEDGER_FORMAT = "ouchi-ledger/24";
export const V23_LEDGER_FORMAT = "ouchi-ledger/23";
export const V22_LEDGER_FORMAT = "ouchi-ledger/22";
export const V21_LEDGER_FORMAT = "ouchi-ledger/21";
export const V20_LEDGER_FORMAT = "ouchi-ledger/20";
export const V19_LEDGER_FORMAT = "ouchi-ledger/19";
export const V18_LEDGER_FORMAT = "ouchi-ledger/18";
export const V17_LEDGER_FORMAT = "ouchi-ledger/17";
export const V16_LEDGER_FORMAT = "ouchi-ledger/16";
export const V15_LEDGER_FORMAT = "ouchi-ledger/15";
export const V14_LEDGER_FORMAT = "ouchi-ledger/14";
export const V13_LEDGER_FORMAT = "ouchi-ledger/13";
export const V12_LEDGER_FORMAT = "ouchi-ledger/12";
export const V11_LEDGER_FORMAT = "ouchi-ledger/11";
export const V10_LEDGER_FORMAT = "ouchi-ledger/10";
export const V9_LEDGER_FORMAT = "ouchi-ledger/9";
export const V8_LEDGER_FORMAT = "ouchi-ledger/8";
export const V7_LEDGER_FORMAT = "ouchi-ledger/7";
export const V6_LEDGER_FORMAT = "ouchi-ledger/6";
export const V5_LEDGER_FORMAT = "ouchi-ledger/5";
export const V4_LEDGER_FORMAT = "ouchi-ledger/4";
export const PREVIOUS_LEDGER_FORMAT = "ouchi-ledger/3";
export const V2_LEDGER_FORMAT = "ouchi-ledger/2";
export const LEGACY_LEDGER_FORMAT = "ouchi-ledger/1";

export const DEFAULT_PROJECT_NAME = "デフォルト";
export const DEFAULT_PROJECT_TITLE = "うちのラボ";

export interface LedgerInterface {
  id: number;
  name: string;
  /** Interface kind; omitted in YAML when physical (the default). */
  kind?: PortalInterfaceKind;
  network: number | null;
  ip: string | null;
  mac: string | null;
  monitorEnabled: boolean;
  properties: PortalProperties;
  /** Plugin properties (ledger/20): a second memo map beside
   * properties. Emitted only when non-empty. */
  pluginProperties?: PortalProperties;
  instructionProperties?: PortalProperties;
}

export interface LedgerDevice {
  id: number;
  hostname: string;
  petname: string | null;
  category: PortalDeviceInput["category"];
  sshUser: string | null;
  sshPort: number | null;
  /** Connect-menu switches (ledger/19), present only when they
   * differ from the defaults (SSH offered, no admin web UI) —
   * the same emission style as managementInterface below. Absent
   * sshEnabled means true; the admin web fields describe the
   * device's admin UI next to SSH. */
  sshEnabled?: boolean;
  /** Legacy combined monitoring switch (pre-/28). On import a
   * specified value sets both switches below; /28 exports
   * never emit it. */
  monitorEnabled?: boolean;
  /** Reachability monitoring switch (ledger/28). Absent means
   * true; emitted only when false, like the connect-menu
   * switches. */
  activeEnabled?: boolean;
  /** Status monitoring switch (ledger/28). Absent means true;
   * emitted only when false. */
  statusEnabled?: boolean;
  adminWebEnabled?: boolean;
  adminWebScheme?: "http" | "https" | null;
  adminWebPort?: number | null;
  meterEnabled: boolean;
  description: string | null;
  /** Announcement (ledger/26): present only when set. */
  announcement?: string;
  /** Device icon (ledger/27): present only when set. */
  iconKey?: PortalIconReference;
  properties: PortalProperties;
  /** Plugin properties (ledger/20): a second memo map beside
   * properties. Emitted only when non-empty. */
  pluginProperties?: PortalProperties;
  instructionProperties?: PortalProperties;
  /** Management interface: the ledger id of one of this device's
   * interfaces. Present only when configured. */
  managementInterface?: number;
  /** Jump (bastion) device: the ledger id of another device in
   * the same project (ledger/22). Present only when configured;
   * absent = direct connection. */
  jumpDevice?: number;
  /** Admin-web forward source (ledger/25): the ledger id of an
   * interface in the same project plus the forwarded port.
   * Present only as a pair when configured; absent = direct. */
  adminForwardInterface?: number;
  adminForwardPort?: number;
  interfaces: LedgerInterface[];
}

export interface LedgerNetwork {
  id: number;
  name: string;
  /** Network icon (ledger/27); omitted in YAML when unset. */
  iconKey?: PortalIconReference;
  cidr: string | null;
  accent: string;
  description: string | null;
  properties: PortalProperties;
  /** Plugin properties (ledger/20): a second memo map beside
   * properties. Emitted only when non-empty. */
  pluginProperties?: PortalProperties;
  instructionProperties?: PortalProperties;
  dhcpRanges: PortalDhcpRange[];
}

export type LedgerRelationEndpoint =
  | { device: number; interface: number }
  | { service: number };

export interface LedgerRelation {
  from: LedgerRelationEndpoint;
  to: LedgerRelationEndpoint;
  relationName: number;
  fromLabel?: string;
  toLabel?: string;
  properties: PortalProperties;
  /** Plugin properties (ledger/20): a second memo map beside
   * properties. Emitted only when non-empty. */
  pluginProperties?: PortalProperties;
  instructionProperties?: PortalProperties;
}

export interface LedgerRelationName {
  id: number;
  name: string;
  color: string;
  lineStart?: PortalLineEndpointShape;
  lineEnd?: PortalLineEndpointShape;
}

export interface LedgerService {
  id: number;
  /** Owning device ledger id; required (ledger/27). */
  device: number;
  /** Interface restriction within the device; present only
   * when restricted (ledger/27). */
  interface?: number;
  petname: string;
  description: string | null;
  announcement?: string;
  port: number;
  protocol: PortalServiceInput["protocol"];
  scheme: PortalServiceInput["scheme"];
  topPath: string | null;
  monitorPath: string | null;
  serviceUrl: string | null;
  sshUsername: string | null;
  /** Forward source (ledger/23): the ledger id of an interface
   * in the same project, paired with forwardPort. Emitted only
   * when configured. */
  forwardInterface?: number;
  forwardPort?: number;
  iconKey: string | null;
  monitorEnabled: boolean;
  properties: PortalProperties;
  /** Plugin properties (ledger/20): a second memo map beside
   * properties. Emitted only when non-empty. */
  pluginProperties?: PortalProperties;
  instructionProperties?: PortalProperties;
}

export interface LedgerSshKey {
  id: number;
  owner: string;
  purpose: string;
  keyType: string;
  publicKey: string;
  fingerprint: string | null;
  expiresAt: string | null;
  enabled: boolean;
  note: string | null;
}

export interface LedgerDeviceKey {
  device: number;
  sshKey: number;
}

export interface LedgerDocument {
  format: typeof LEDGER_FORMAT;
  exportedAt: string;
  /** The one project this document describes (its name). */
  project: string;
  settings: {
    domain: string;
    title: string;
    color: string;
    properties: PortalProperties;
    /** Plugin properties (ledger/20): emitted only when non-empty. */
    pluginProperties?: PortalProperties;
    /** Instruction properties (ledger/20): emitted only when non-empty. */
    instructionProperties?: PortalProperties;
  };
  networks: LedgerNetwork[];
  devices: LedgerDevice[];
  relationNames: LedgerRelationName[];
  relations: LedgerRelation[];
  services: LedgerService[];
  sshKeys: LedgerSshKey[];
  deviceKeys: LedgerDeviceKey[];
}

export interface LedgerImportCounts {
  projects: number;
  networks: number;
  devices: number;
  interfaces: number;
  relationNames: number;
  relations: number;
  services: number;
  sshKeys: number;
  deviceKeys: number;
}

export class LedgerValidationError extends Error {
  readonly issues: ValidationIssue[];

  constructor(issues: ValidationIssue[]) {
    super("YAMLの検証に失敗しました");
    this.name = "LedgerValidationError";
    this.issues = issues;
  }
}

export type RecordValue = Record<string, unknown>;
