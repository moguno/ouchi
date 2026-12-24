import {
  type PortalApiData,
  type PortalApiDevice,
  type PortalApiProject,
  type PortalApiService,
  type PortalDataV2,
  type PortalDeviceInput,
  type PortalInterface,
  type PortalInterfaceInput,
  type PortalNetworkInput,
  type PortalProjectInput,
  type PortalRelationInput,
  type PortalRelationNameInput,
  type PortalServiceInput,
  type PortalSettings,
  type PortalSettingsInput,
  type ValidationIssue,
} from "./types";
import {
  sortDevicesForDisplay,
  sortNetworksForDisplayOrder,
  sortRelationNamesForDisplay,
  sortServicesForDisplay,
} from "./displayOrder";
import { normalizeServiceIconReference } from "./iconCatalog";
import type { StatusResponseView } from "./statusPresentation";
import {
  normalizeNetworkAccent,
  projectColorFromName,
} from "./colorValue";

export class PortalApiError extends Error {
  readonly status: number;
  readonly issues: ValidationIssue[];

  constructor(
    message: string,
    status: number,
    issues: ValidationIssue[] = [],
  ) {
    super(message);
    this.name = "PortalApiError";
    this.status = status;
    this.issues = issues;
  }
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

async function request<T>(
  baseUrl: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(`${normalizeBaseUrl(baseUrl)}${path}`, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const payload = (await response.json().catch(() => undefined)) as
    | {
        error?: string;
        issues?: ValidationIssue[];
      }
    | undefined;
  if (!response.ok) {
    throw new PortalApiError(
      payload?.error ??
        (response.status === 400
          ? "入力内容を確認してください"
          : `APIエラー（HTTP ${response.status}）`),
      response.status,
      payload?.issues ?? [],
    );
  }
  return payload as T;
}

function normalizeAccent(value: string): string {
  return normalizeNetworkAccent(value);
}

function normalizeIconKey(value: string | null) {
  return normalizeServiceIconReference(value, undefined);
}

function interfacesFrom(
  devices: PortalApiDevice[],
): PortalInterface[] {
  return devices.flatMap((device) =>
    device.interfaces.map((iface) => ({
      projectId: String(iface.projectId),
      id: String(iface.id),
      deviceId: String(iface.deviceId),
      name: iface.name,
      kind: iface.kind ?? "physical",
      networkId: iface.networkId === null ? null : String(iface.networkId),
      ip: iface.ip ?? "",
      mac: iface.mac ?? undefined,
      monitorEnabled: iface.monitorEnabled ?? false,
      properties: iface.properties ?? {},
      pluginProperties: iface.pluginProperties ?? {},
      instructionProperties: iface.instructionProperties ?? {},
    })),
  );
}

function serviceFrom(service: PortalApiService) {
  return {
    projectId: String(service.projectId),
    id: String(service.id),
    deviceId: String(service.deviceId),
    interfaceId:
      service.interfaceId === null ? null : String(service.interfaceId),
    petname: service.petname,
    description: service.description ?? undefined,
    announcement: service.announcement ?? null,
    properties: service.properties ?? {},
    pluginProperties: service.pluginProperties ?? {},
    instructionProperties: service.instructionProperties ?? {},
    scheme: service.scheme,
    port: service.port,
    protocol: service.protocol,
    topPath: service.topPath ?? "/",
    monitorPath: service.monitorPath ?? "/",
    serviceUrl: service.serviceUrl ?? undefined,
    sshUsername: service.sshUsername ?? undefined,
    forwardInterfaceId:
      service.forwardInterfaceId === null
        ? null
        : String(service.forwardInterfaceId),
    forwardPort: service.forwardPort,
    forwardIp: service.forwardIp,
    monitorEnabled: service.monitorEnabled ?? false,
    iconKey: normalizeIconKey(service.iconKey),
    sortOrder: service.sortOrder,
    url: service.url,
    monitorUrl: service.monitorUrl,
    status: service.status,
  };
}

export function normalizePortalData(data: PortalApiData): PortalDataV2 {
  return {
    version: 2,
    networks: sortNetworksForDisplayOrder(data.networks.map((network) => ({
      projectId: String(network.projectId),
      id: String(network.id),
      name: network.name,
      iconKey: normalizeIconKey(network.iconKey),
      cidr: network.cidr ?? undefined,
      accent: normalizeAccent(network.accent),
      description: network.description ?? undefined,
      properties: network.properties ?? {},
      pluginProperties: network.pluginProperties ?? {},
      instructionProperties: network.instructionProperties ?? {},
      dhcpRanges: network.dhcpRanges ?? [],
      sortOrder: network.sortOrder,
    }))),
    devices: sortDevicesForDisplay(data.devices.map((device) => ({
      projectId: String(device.projectId),
      id: String(device.id),
      name: device.hostname,
      petname: device.petname ?? undefined,
      properties: device.properties ?? {},
      pluginProperties: device.pluginProperties ?? {},
      instructionProperties: device.instructionProperties ?? {},
      category: device.category,
      meterEnabled: device.meterEnabled,
      sortOrder: device.sortOrder,
      description: device.description ?? undefined,
      announcement: device.announcement ?? null,
      iconKey: normalizeIconKey(device.iconKey),
      ssh:
        device.sshUser || device.sshPort
          ? {
              user: device.sshUser ?? "",
              port: device.sshPort ?? 22,
            }
          : undefined,
      sshEnabled: device.sshEnabled ?? true,
      sftpEnabled: device.sftpEnabled ?? true,
      monitorEnabled: device.monitorEnabled ?? true,
      adminWebEnabled: device.adminWebEnabled ?? false,
      adminWebScheme: device.adminWebScheme ?? null,
      adminWebPort: device.adminWebPort ?? null,
      adminForwardInterfaceId:
        device.adminForwardInterfaceId !== null &&
        device.adminForwardInterfaceId !== undefined
          ? String(device.adminForwardInterfaceId)
          : null,
      adminForwardPort: device.adminForwardPort ?? null,
      sshPort: device.sshPort ?? null,
      managementInterfaceId:
        device.managementInterfaceId !== null &&
        device.managementInterfaceId !== undefined
          ? String(device.managementInterfaceId)
          : null,
      jumpDeviceId: device.jumpDeviceId ?? null,
    }))),
    interfaces: interfacesFrom(data.devices),
    relationNames: sortRelationNamesForDisplay(data.relationNames.map((relationName) => ({
      projectId: String(relationName.projectId),
      id: String(relationName.id),
      name: relationName.name,
      color: relationName.color,
      lineStart: relationName.lineStart,
      lineEnd: relationName.lineEnd,
      relationCount: relationName.relationCount,
      sortOrder: relationName.sortOrder,
    }))),
    relations: data.relations.map((relation) => ({
      projectId: String(relation.projectId),
      id: String(relation.id),
      relationNameId: String(relation.relationNameId),
      relationName: relation.relationName,
      fromDeviceId: String(relation.fromDeviceId),
      toDeviceId: String(relation.toDeviceId),
      fromInterfaceId:
        relation.fromInterfaceId === null
          ? null
          : String(relation.fromInterfaceId),
      toInterfaceId:
        relation.toInterfaceId === null
          ? null
          : String(relation.toInterfaceId),
      fromServiceId:
        relation.fromServiceId === null
          ? null
          : String(relation.fromServiceId),
      toServiceId:
        relation.toServiceId === null ? null : String(relation.toServiceId),
      fromLabel: relation.fromLabel,
      toLabel: relation.toLabel,
      properties: relation.properties,
      sortOrder: relation.sortOrder,
      pluginProperties: relation.pluginProperties ?? {},
      instructionProperties: relation.instructionProperties ?? {},
      color: relation.color,
      lineStart: relation.lineStart,
      lineEnd: relation.lineEnd,
    })),
    services: sortServicesForDisplay(data.services.map(serviceFrom)),
    settings: {
      domain: data.settings.domain,
      title: data.settings.title,
      properties: data.settings.properties ?? {},
      pluginProperties: data.settings.pluginProperties ?? {},
      instructionProperties: data.settings.instructionProperties ?? {},
      // Deployment-wide status settings ride through the converter;
      // dropping them here made the common settings tab fall back
      // to defaults (300 seconds).
      statusTimeoutSeconds: data.settings.statusTimeoutSeconds,
    },
    projects: (data.projects ?? []).map((project) => ({
      id: String(project.id),
      name: project.name,
      title: project.title,
      color: project.color || projectColorFromName(project.name),
      properties: project.properties ?? {},
      pluginProperties: project.pluginProperties ?? {},
      instructionProperties: project.instructionProperties ?? {},
    })),
  };
}

export async function fetchPortal(
  apiBaseUrl = "",
): Promise<PortalDataV2> {
  const data = await request<PortalApiData>(
    apiBaseUrl,
    "/api/portal",
  );
  return normalizePortalData(data);
}

export async function fetchStatus(
  apiBaseUrl = "",
): Promise<StatusResponseView> {
  return request<StatusResponseView>(apiBaseUrl, "/api/status");
}

/** Volatile active-IP list of one network (2026-12-17): observed
 * addresses reported by discovery plugins, memory-only on the
 * server, slotted per reporting plugin. The read merges fresh
 * sources only; assigned/stale are computed server-side, and a
 * MAC rides on the observing source's entry. */
export interface ActiveIpsView {
  networkId: number;
  updatedAt: string | null;
  stale: boolean;
  sources: Array<{
    pluginId: number;
    updatedAt: string;
    ttlSeconds: number;
    stale: boolean;
    count: number;
  }>;
  addresses: Array<{
    ip: string;
    assigned: boolean;
    sources: Array<{ pluginId: number; mac?: string }>;
  }>;
}

export async function fetchActiveIps(
  apiBaseUrl: string,
  networkId: number,
): Promise<ActiveIpsView> {
  return request<ActiveIpsView>(
    apiBaseUrl,
    `/api/networks/${networkId}/active-ips`,
  );
}

/** Volatile active-MAC list of one network (2026-12-17): MAC
 * addresses a discovery plugin observed (DHCP leases, ARP
 * tables), memory-only on the server, slotted per reporting
 * plugin like active-ips. Observation, not a liveness check.
 * The read merges fresh sources only; hostname rides on the
 * observing source's entry. Vendor names are resolved in the
 * portal from the bundled IEEE OUI table, never by the API. */
export interface ActiveMacsView {
  networkId: number;
  updatedAt: string | null;
  stale: boolean;
  sources: Array<{
    pluginId: number;
    updatedAt: string;
    ttlSeconds: number;
    stale: boolean;
    count: number;
  }>;
  entries: Array<{
    mac: string;
    ip?: string;
    sources: Array<{ pluginId: number; hostname?: string }>;
  }>;
}

export async function fetchActiveMacs(
  apiBaseUrl: string,
  networkId: number,
): Promise<ActiveMacsView> {
  return request<ActiveMacsView>(
    apiBaseUrl,
    `/api/networks/${networkId}/active-macs`,
  );
}

/** Volatile discovery fragments of one project (2026-12-22,
 * route redesigned 2026-12-23): network / interface / service
 * pieces a discovery plugin observed, memory-only on the
 * server, slotted per reporting plugin. The observation route
 * is a list of device IDs in connection order (last = the
 * observing device, earlier = jump devices; empty = the
 * reporter's own direct observation). Reads return fresh
 * reporters' fragments with rows kept separate per reporter
 * and observation route; ledger matching is computed in the
 * portal. */
export interface DiscoverySourceView {
  pluginId: number;
  pluginName: string | null;
  updatedAt: string;
  ttlSeconds: number;
  stale: boolean;
  count: number;
}

export interface DiscoveryNetworkFragment {
  cidr: string;
  route: number[];
  pluginId: number;
}

export interface DiscoveryInterfaceFragment {
  ip: string;
  /** MAC observed for this address, when the reporter could
   * see one (normalized lowercase colon form). */
  mac?: string;
  route: number[];
  pluginId: number;
}

export interface DiscoveryServiceFragment {
  ip: string;
  port: number;
  protocol: "tcp" | "udp";
  scheme?: "http" | "https";
  route: number[];
  pluginId: number;
}

export interface DiscoveryView {
  projectId: number;
  updatedAt: string | null;
  stale: boolean;
  sources: DiscoverySourceView[];
  networks: DiscoveryNetworkFragment[];
  interfaces: DiscoveryInterfaceFragment[];
  services: DiscoveryServiceFragment[];
}

export async function fetchDiscovery(
  apiBaseUrl: string,
  projectId: number,
): Promise<DiscoveryView> {
  return request<DiscoveryView>(
    apiBaseUrl,
    `/api/projects/${projectId}/discovery`,
  );
}

/** Volatile Tips of one project (2026-12-24): per-device hints
 * a plugin reports, memory-only on the server, slotted per
 * reporting plugin like discovery. Detail reuses the report
 * block language; buttons reference declared plugin actions
 * or an in-ouchi jump target (link) only, never a URL. */
export interface TipLinkRefView {
  kind: "device";
  deviceId: number;
}

export type TipActionRefView =
  | { actionId: string; label?: string }
  | { link: TipLinkRefView; label?: string };

export interface TipViewData {
  deviceId: number;
  id?: string;
  summary: string;
  detail?: ReportBlock[];
  actions?: TipActionRefView[];
  pluginId: number;
  pluginName: string | null;
}

export interface TipsView {
  projectId: number;
  updatedAt: string | null;
  stale: boolean;
  sources: DiscoverySourceView[];
  tips: TipViewData[];
}

export async function fetchTips(
  apiBaseUrl: string,
  projectId: number,
): Promise<TipsView> {
  return request<TipsView>(apiBaseUrl, `/api/projects/${projectId}/tips`);
}

export interface PluginActionParamView {
  name: string;
  label: string;
  type: "string" | "number" | "boolean" | "select" | "password";
  default?: string | number | boolean;
  options?: string[];
}

export type PluginActionTargetView =
  | "project"
  | "device"
  | "device-management-interface"
  | "interface"
  | "service";

/** The invocation target the portal sends beside params: the
 * surface the action was picked on. Ids the kind does not use
 * are omitted; the server validates and normalizes. */
export interface PluginActionTargetInput {
  type: PluginActionTargetView;
  deviceId?: number;
  interfaceId?: number;
  serviceId?: number;
}

export interface PluginActionView {
  id: string;
  label: string;
  icon?: string;
  presentation: "button" | "menu";
  params?: PluginActionParamView[];
  targets?: PluginActionTargetView[];
}

export type PluginPropertyTypeView =
  | "string"
  | "number"
  | "boolean"
  | "select"
  | "color"
  | "icon"
  | "array"
  | "map";

export type PluginPropertyItemTypeView =
  | "string"
  | "number"
  | "boolean"
  | "select"
  | "color";

export type PluginPropertyTargetView =
  | "projects"
  | "networks"
  | "devices"
  | "interfaces"
  | "services"
  | "relations";

/** One typed property a plugin declares for a target kind.
 * The registry key is the plugin name + "." + name; values are
 * stored in the instruction layer as strings. */
export interface PluginPropertyDeclarationView {
  name: string;
  displayName: string;
  type: PluginPropertyTypeView;
  description?: string;
  placeholder?: string;
  items?: PluginPropertyItemTypeView;
  options?: { value: string; displayName: string }[];
  source?: PluginPropertyTargetView;
  default?: unknown;
}

export type PluginPropertySchemaView = Partial<
  Record<PluginPropertyTargetView, PluginPropertyDeclarationView[]>
>;

export interface PluginViewData {
  id: number;
  port: number | null;
  socket: string | null;
  name: string | null;
  displayName: string | null;
  description: string | null;
  icon: string | null;
  settingsPort: number | null;
  settingsPath: string | null;
  actions: PluginActionView[];
  propertySchema: PluginPropertySchemaView;
  createdAt: number;
  lastOkAt: number | null;
  lastAttemptAt: number | null;
}

export async function fetchPlugins(
  apiBaseUrl = "",
): Promise<PluginViewData[]> {
  const data = await request<{ plugins: PluginViewData[] }>(
    apiBaseUrl,
    "/api/plugins",
  );
  return data.plugins;
}

export async function registerPlugin(
  port: number,
  apiBaseUrl = "",
): Promise<PluginViewData> {
  const data = await request<{ plugin: PluginViewData }>(
    apiBaseUrl,
    "/api/plugins",
    { method: "POST", body: JSON.stringify({ port }) },
  );
  return data.plugin;
}

export async function unregisterPlugin(
  id: number,
  apiBaseUrl = "",
): Promise<void> {
  await request(apiBaseUrl, `/api/plugins/${id}`, { method: "DELETE" });
}

export async function connectPlugin(
  id: number,
  apiBaseUrl = "",
): Promise<void> {
  await request(apiBaseUrl, `/api/plugins/${id}/connect`, {
    method: "POST",
  });
}

/** Fire one of the plugin's declared actions. projectId is the
 * portal's active project (context, not a parameter); target is
 * the surface context for actions that declare target kinds.
 * The outcome arrives as a notice; returns the request id. */
export async function firePluginAction(
  id: number,
  actionId: string,
  input: {
    projectId: number | null;
    params: Record<string, unknown>;
    target?: PluginActionTargetInput;
  },
  apiBaseUrl = "",
): Promise<string> {
  const data = await request<{ requestId: string }>(
    apiBaseUrl,
    `/api/plugins/${id}/actions/${encodeURIComponent(actionId)}`,
    { method: "POST", body: JSON.stringify(input) },
  );
  return data.requestId;
}

/** Initial setup (2026-12-23): ask the registered plugins to
 * draw the network / device / service ouchi runs on into the
 * project. hostname/port are the outward address the browser
 * opened the portal on. The outcome arrives as a report. */
export async function requestInitialSetup(
  projectId: number,
  hostname: string,
  port: number,
  apiBaseUrl = "",
): Promise<string> {
  const data = await request<{ requestId: string }>(
    apiBaseUrl,
    `/api/projects/${projectId}/initial-setup`,
    {
      method: "POST",
      body: JSON.stringify({ hostname, port }),
    },
  );
  return data.requestId;
}

export type NoticeLevel = "info" | "warning" | "error";

export interface NoticeViewData {
  id: number;
  pluginId: number;
  pluginName: string | null;
  kind: string | null;
  requestId: string | null;
  message: string;
  level?: NoticeLevel;
  reportId?: number;
  projectId?: number;
  receivedAt: string;
}

export type ReportBlock =
  | { type: "text"; text: string }
  | { type: "key-value"; items: { key: string; value: string | number }[] }
  | {
      type: "table";
      columns: string[];
      rows: (string | number | null)[][];
    }
  | { type: string; [key: string]: unknown };

export interface ReportMetaViewData {
  id: number;
  projectId: number;
  pluginId: number | null;
  senderName: string | null;
  deviceId: number | null;
  requestId: string | null;
  level: NoticeLevel;
  title: string;
  subject: string | null;
  receivedAt: string;
  read: boolean;
}

export interface ReportDetailViewData extends ReportMetaViewData {
  blocks: ReportBlock[];
}

export async function fetchReports(
  projectId: number,
  apiBaseUrl = "",
): Promise<{ reports: ReportMetaViewData[]; unreadCount: number }> {
  return request(apiBaseUrl, `/api/reports?project=${projectId}`);
}

export async function fetchReport(
  id: number,
  apiBaseUrl = "",
): Promise<ReportDetailViewData> {
  return request(apiBaseUrl, `/api/reports/${id}`);
}

export async function setReportRead(
  id: number,
  read: boolean,
  apiBaseUrl = "",
): Promise<void> {
  await request(apiBaseUrl, `/api/reports/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ read }),
  });
}

export async function deleteReport(
  id: number,
  apiBaseUrl = "",
): Promise<void> {
  const response = await fetch(
    `${normalizeBaseUrl(apiBaseUrl)}/api/reports/${id}`,
    { method: "DELETE", headers: { Accept: "application/json" } },
  );
  if (!response.ok) {
    throw new PortalApiError(
      `APIエラー（HTTP ${response.status}）`,
      response.status,
    );
  }
}

export async function fetchNotices(
  since: number,
  apiBaseUrl = "",
): Promise<NoticeViewData[]> {
  const data = await request<{ notices: NoticeViewData[] }>(
    apiBaseUrl,
    `/api/notices?since=${since}`,
  );
  return data.notices;
}

export interface LedgerDownload {
  filename: string;
  yaml: string;
}

export interface LedgerImportResult {
  ok: true;
  imported: {
    networks: number;
    devices: number;
    interfaces: number;
    relationNames: number;
    relations: number;
    services: number;
    sshKeys: number;
    deviceKeys: number;
  };
}

export async function exportLedger(
  baseUrl = "",
  projectId?: string,
): Promise<LedgerDownload> {
  const query =
    projectId !== undefined
      ? `?project=${encodeURIComponent(projectId)}`
      : "";
  const response = await fetch(
    `${normalizeBaseUrl(baseUrl)}/api/export${query}`,
    {
      headers: { Accept: "application/yaml" },
    },
  );
  if (!response.ok) {
    const payload = (await response.json().catch(() => undefined)) as
      | { error?: string; issues?: ValidationIssue[] }
      | undefined;
    throw new PortalApiError(
      payload?.error ?? `エクスポートに失敗しました（HTTP ${response.status}）`,
      response.status,
      payload?.issues ?? [],
    );
  }

  const disposition = response.headers.get("Content-Disposition") ?? "";
  const filename =
    disposition.match(/filename="?([^";]+)"?/i)?.[1] ??
    "ouchi-ledger.yaml";
  return {
    filename,
    yaml: await response.text(),
  };
}

export function importLedger(
  baseUrl: string,
  yaml: string,
) {
  return request<LedgerImportResult>(baseUrl, "/api/import", {
    method: "POST",
    headers: { "Content-Type": "application/yaml; charset=utf-8" },
    body: yaml,
  });
}

export function createNetwork(
  baseUrl: string,
  input: PortalNetworkInput,
) {
  return request(baseUrl, "/api/networks", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateNetwork(
  baseUrl: string,
  id: string,
  input: PortalNetworkInput,
) {
  return request(baseUrl, `/api/networks/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export interface RenumberDisplayOrderResult {
  step: number;
  counts: {
    networks: number;
    devices: number;
    services: number;
    relationNames: number;
  };
}

export function renumberDisplayOrder(
  baseUrl: string,
  projectId: string,
  step: number,
) {
  return request<RenumberDisplayOrderResult>(
    baseUrl,
    `/api/projects/${encodeURIComponent(projectId)}/renumber-display-order`,
    {
      method: "POST",
      body: JSON.stringify({ step }),
    },
  );
}

export function deleteNetwork(baseUrl: string, id: string) {
  return request(baseUrl, `/api/networks/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function createDevice(
  baseUrl: string,
  input: PortalDeviceInput,
) {
  return request(baseUrl, "/api/devices", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateDevice(
  baseUrl: string,
  id: string,
  input: PortalDeviceInput,
) {
  return request(baseUrl, `/api/devices/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteDevice(baseUrl: string, id: string) {
  return request(baseUrl, `/api/devices/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function createInterface(
  baseUrl: string,
  input: PortalInterfaceInput,
) {
  return request(baseUrl, "/api/interfaces", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateInterface(
  baseUrl: string,
  id: string,
  input: PortalInterfaceInput,
) {
  return request(baseUrl, `/api/interfaces/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteInterface(baseUrl: string, id: string) {
  return request(baseUrl, `/api/interfaces/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function createService(
  baseUrl: string,
  input: PortalServiceInput,
) {
  return request(baseUrl, "/api/services", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateService(
  baseUrl: string,
  id: string,
  input: PortalServiceInput,
) {
  return request(baseUrl, `/api/services/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteService(baseUrl: string, id: string) {
  return request(baseUrl, `/api/services/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function createRelationName(
  baseUrl: string,
  input: PortalRelationNameInput,
) {
  return request(baseUrl, "/api/relation-names", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateRelationName(
  baseUrl: string,
  id: string,
  input: PortalRelationNameInput,
) {
  return request(baseUrl, `/api/relation-names/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteRelationName(baseUrl: string, id: string) {
  return request(baseUrl, `/api/relation-names/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function createRelation(
  baseUrl: string,
  input: PortalRelationInput,
) {
  return request(baseUrl, "/api/relations", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateRelation(
  baseUrl: string,
  id: string,
  input: PortalRelationInput,
) {
  return request(baseUrl, `/api/relations/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteRelation(baseUrl: string, id: string) {
  return request(baseUrl, `/api/relations/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function updateSettings(
  baseUrl: string,
  input: PortalSettingsInput,
) {
  return request<PortalSettings>(baseUrl, "/api/settings", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function createProject(
  baseUrl: string,
  input: PortalProjectInput,
) {
  return request<PortalApiProject>(baseUrl, "/api/projects", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateProject(
  baseUrl: string,
  id: string,
  input: PortalProjectInput,
) {
  return request<PortalApiProject>(
    baseUrl,
    `/api/projects/${encodeURIComponent(id)}`,
    {
      method: "PUT",
      body: JSON.stringify(input),
    },
  );
}

export function deleteProject(baseUrl: string, id: string) {
  return request(baseUrl, `/api/projects/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}
