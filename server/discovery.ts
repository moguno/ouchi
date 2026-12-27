import {
  isCidr,
  isIpv4,
  parseCidr,
} from "../src/portal/validationFormats";
import type { ValidationIssue } from "../src/portal/types";

// Volatile discovery fragments (2026-12-22, route redesigned
// 2026-12-23): network / interface / service pieces a discovery
// plugin observed, kept out of the ledger until the user
// promotes one through the ordinary creation APIs. Slots are
// keyed by project + reporting plugin: each reporter
// replaces its whole set, freshness
// is per reporter, and reads return only fresh reporters'
// fragments (stale = absent, but the source stays listed for
// freshness display). Reporters are never merged into one row:
// the same key observed by two reporters, or through two
// observation routes, stays two fragments. Identity is
// reporter + observation route + key.
//
// The observation route is the one unified notion of "where
// this was seen from": a list of ledger device IDs in
// connection order. The last entry is the observing device;
// earlier entries are the jump devices traversed to reach it.
// An empty route is the reporter's own direct observation
// (pochi seeing something itself needs no device ID). A route
// device is only recognized when it belongs to the project
// and has a management interface with an IPv4 address:
// observation is recognized from the management IP only, never
// from another interface address. There is no separate
// observed-IP field, and route entries are never IP addresses.
//
// Memory only, like the other volatile entities: never the
// ledger DB or YAML, and a write fires no ledger event and no
// notice. Ledger matching (registered or not, candidate
// devices) is computed by the portal from the ledger it
// already holds; this API returns the raw observations.

const MAC_PATTERN = /^[0-9a-fA-F]{2}(?::[0-9a-fA-F]{2}){5}$/;
const MAC_HYPHEN_PATTERN = /^[0-9a-fA-F]{2}(?:-[0-9a-fA-F]{2}){5}$/;

/** Normalize a MAC to lowercase colon form, or null when the
 * shape is not a MAC. Colon and hyphen separators, any case.
 * (Moved here when the active-macs resource was abolished
 * 2026-12-27; interface fragments are the remaining MAC
 * carrier.) */
export function normalizeMac(mac: string): string | null {
  if (!MAC_PATTERN.test(mac) && !MAC_HYPHEN_PATTERN.test(mac)) {
    return null;
  }
  return mac.replace(/-/g, ":").toLowerCase();
}

/** Default freshness window when the reporter omits ttlSeconds. */
export const DISCOVERY_DEFAULT_TTL_SECONDS = 300;

/** Longest observation route accepted (empty = reporter direct). */
export const DISCOVERY_ROUTE_MAX_LENGTH = 16;

/** Per-kind fragment cap in one report. */
export const DISCOVERY_MAX_FRAGMENTS_PER_KIND = 4096;

export type DiscoveryServiceScheme = "http" | "https";

export interface DiscoveryNetworkFragment {
  /** Network address in CIDR form, normalized server-side. */
  cidr: string;
  route: number[];
}

export interface DiscoveryInterfaceFragment {
  ip: string;
  /** Optional MAC observed for this address (ARP table etc.),
   * normalized server-side to lowercase colon form. Absent
   * when the reporter could not observe one. Vendor names are
   * a display concern, never part of this API. */
  mac?: string;
  route: number[];
}

export interface DiscoveryServiceFragment {
  ip: string;
  port: number;
  protocol: "tcp" | "udp";
  /** Set only when the reporter identified the service kind as
   * HTTP/HTTPS; titles and server names are never carried. */
  scheme?: DiscoveryServiceScheme;
  route: number[];
}

export interface DiscoveryReport {
  /** Required: the reporting plugin names itself, and the slot
   * is keyed by it. There is no anonymous slot; multiple
   * instances naming the same pluginId share one slot. */
  pluginId: number;
  ttlSeconds?: number;
  networks: DiscoveryNetworkFragment[];
  interfaces: DiscoveryInterfaceFragment[];
  services: DiscoveryServiceFragment[];
}

export interface DiscoverySourceView {
  pluginId: number;
  /** Reporter name at read time (display name, else plugin
   * name, else null). */
  pluginName: string | null;
  /** ISO timestamp stamped by ouchi at receipt. */
  updatedAt: string;
  ttlSeconds: number;
  /** True when this reporter's report is older than its TTL.
   * The server never deletes on TTL; stale sources stay listed
   * here but contribute no fragments. */
  stale: boolean;
  /** Fragments in this reporter's latest report (all kinds). */
  count: number;
}

export interface DiscoveryNetworkView extends DiscoveryNetworkFragment {
  pluginId: number;
}

export interface DiscoveryInterfaceView
  extends DiscoveryInterfaceFragment {
  pluginId: number;
}

export interface DiscoveryServiceView extends DiscoveryServiceFragment {
  pluginId: number;
}

export interface DiscoveryView {
  projectId: number;
  /** Latest receipt across all reporters; null when never
   * reported. */
  updatedAt: string | null;
  /** True when no reporter is fresh (including never reported). */
  stale: boolean;
  /** Every reporter that has reported, stale ones included. */
  sources: DiscoverySourceView[];
  /** Fresh reporters' fragments, reporter rows kept separate. */
  networks: DiscoveryNetworkView[];
  interfaces: DiscoveryInterfaceView[];
  services: DiscoveryServiceView[];
}

/** PUT response: confirmation of the reporter's own slot only. */
export interface DiscoveryReceipt {
  projectId: number;
  pluginId: number;
  updatedAt: string;
  ttlSeconds: number;
  counts: { networks: number; interfaces: number; services: number };
}

interface StoredDiscovery {
  ttlSeconds: number;
  updatedAtMs: number;
  networks: DiscoveryNetworkFragment[];
  interfaces: DiscoveryInterfaceFragment[];
  services: DiscoveryServiceFragment[];
}

/** Normalize a CIDR to its network address form
 * ("192.168.50.7/24" -> "192.168.50.0/24"), or null. */
export function normalizeCidr(cidr: string): string | null {
  const parsed = parseCidr(cidr);
  if (!parsed) {
    return null;
  }
  const value = parsed.networkValue;
  const octets = [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ];
  return `${octets.join(".")}/${parsed.prefix}`;
}

function routeIssues(
  route: unknown,
  path: string,
  routeDeviceValid: (deviceId: number) => boolean,
): ValidationIssue[] {
  if (
    !Array.isArray(route) ||
    route.length > DISCOVERY_ROUTE_MAX_LENGTH
  ) {
    return [
      {
        path,
        message: `route は0〜${DISCOVERY_ROUTE_MAX_LENGTH}件のデバイスID配列で指定してください`,
      },
    ];
  }
  const issues: ValidationIssue[] = [];
  const seen = new Set<number>();
  route.forEach((entry, index) => {
    if (
      typeof entry !== "number" ||
      !Number.isInteger(entry) ||
      entry < 1
    ) {
      issues.push({
        path: `${path}[${index}]`,
        message: "route の各要素はデバイスIDで指定してください",
      });
      return;
    }
    if (seen.has(entry)) {
      issues.push({
        path: `${path}[${index}]`,
        message: "route に同じデバイスを重複して含められません",
      });
      return;
    }
    seen.add(entry);
    if (!routeDeviceValid(entry)) {
      issues.push({
        path: `${path}[${index}]`,
        message:
          "route のデバイスは管理IPのある同一プロジェクトのデバイスで指定してください",
      });
    }
  });
  return issues;
}

function fragmentIssues(
  value: Record<string, unknown>,
  kind: "networks" | "interfaces" | "services",
  issues: ValidationIssue[],
  routeDeviceValid: (deviceId: number) => boolean,
): void {
  const list = value[kind];
  if (!Array.isArray(list)) {
    issues.push({ path: kind, message: `${kind} は配列で指定してください` });
    return;
  }
  if (list.length > DISCOVERY_MAX_FRAGMENTS_PER_KIND) {
    issues.push({
      path: kind,
      message: `${kind} は${DISCOVERY_MAX_FRAGMENTS_PER_KIND}件以内で指定してください`,
    });
  }
  const allowed =
    kind === "networks"
      ? ["cidr", "route"]
      : kind === "interfaces"
        ? ["ip", "mac", "route"]
        : ["ip", "port", "protocol", "scheme", "route"];
  list.forEach((entry, index) => {
    const path = `${kind}[${index}]`;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      issues.push({
        path,
        message: "かけらはオブジェクトで指定してください",
      });
      return;
    }
    const fragment = entry as Record<string, unknown>;
    for (const key of Object.keys(fragment)) {
      if (!allowed.includes(key)) {
        issues.push({
          path: `${path}.${key}`,
          message: `かけらに ${key} は含められません`,
        });
      }
    }
    issues.push(
      ...routeIssues(fragment.route, `${path}.route`, routeDeviceValid),
    );
    if (kind === "networks") {
      if (typeof fragment.cidr !== "string" || !isCidr(fragment.cidr)) {
        issues.push({
          path: `${path}.cidr`,
          message: "cidr はCIDR形式で指定してください",
        });
      }
      return;
    }
    if (typeof fragment.ip !== "string" || !isIpv4(fragment.ip)) {
      issues.push({
        path: `${path}.ip`,
        message: "ip はIPv4アドレスで指定してください",
      });
    }
    if (
      kind === "interfaces" &&
      fragment.mac !== undefined &&
      (typeof fragment.mac !== "string" ||
        normalizeMac(fragment.mac) === null)
    ) {
      issues.push({
        path: `${path}.mac`,
        message: "mac は aa:bb:cc:dd:ee:ff 形式で指定してください",
      });
    }
    if (kind === "services") {
      if (
        typeof fragment.port !== "number" ||
        !Number.isInteger(fragment.port) ||
        fragment.port < 1 ||
        fragment.port > 65535
      ) {
        issues.push({
          path: `${path}.port`,
          message: "port は1〜65535の整数で指定してください",
        });
      }
      if (fragment.protocol !== "tcp" && fragment.protocol !== "udp") {
        issues.push({
          path: `${path}.protocol`,
          message: "protocol は tcp または udp で指定してください",
        });
      }
      if (
        fragment.scheme !== undefined &&
        fragment.scheme !== "http" &&
        fragment.scheme !== "https"
      ) {
        issues.push({
          path: `${path}.scheme`,
          message: "scheme は http または https で指定してください",
        });
      }
    }
  });
}

export interface DiscoveryReportValidation {
  pluginExists: (pluginId: number) => boolean;
  /** A route device is recognized only in the report's project
   * and only with a management IPv4 address. */
  routeDeviceValid: (deviceId: number) => boolean;
}

/**
 * Strict report validation, same posture as the other volatile
 * reports: unknown fields (top level and inside a fragment)
 * are rejected, v1 is IPv4 only. All three kinds are required
 * (possibly empty) so a report is always the reporter's whole
 * set; an all-empty report is the explicit clear of that
 * slot. Duplicate fragments (same route + key, scheme aside
 * for services) are deduplicated by the store, first wins.
 */
export function discoveryReportIssues(
  input: unknown,
  validation: DiscoveryReportValidation,
): ValidationIssue[] {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return [{ path: "networks", message: "探索結果を指定してください" }];
  }
  const value = input as Record<string, unknown>;
  const issues: ValidationIssue[] = [];
  for (const key of Object.keys(value)) {
    if (
      !["pluginId", "ttlSeconds", "networks", "interfaces", "services"].includes(
        key,
      )
    ) {
      issues.push({
        path: key,
        message: `探索報告に ${key} は含められません`,
      });
    }
  }
  if (
    typeof value.pluginId !== "number" ||
    !Number.isInteger(value.pluginId) ||
    value.pluginId < 1 ||
    !validation.pluginExists(value.pluginId)
  ) {
    issues.push({
      path: "pluginId",
      message: "pluginId は登録済みプラグインのIDで指定してください",
    });
  }
  if (value.ttlSeconds !== undefined) {
    if (
      typeof value.ttlSeconds !== "number" ||
      !Number.isInteger(value.ttlSeconds) ||
      value.ttlSeconds < 1 ||
      value.ttlSeconds > 86400
    ) {
      issues.push({
        path: "ttlSeconds",
        message: "ttlSeconds は1〜86400の整数で指定してください",
      });
    }
  }
  fragmentIssues(value, "networks", issues, validation.routeDeviceValid);
  fragmentIssues(value, "interfaces", issues, validation.routeDeviceValid);
  fragmentIssues(value, "services", issues, validation.routeDeviceValid);
  return issues;
}

function dedupe<T>(items: T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  const kept: T[] = [];
  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    kept.push(item);
  }
  return kept;
}

export class DiscoveryStore {
  private readonly byProject = new Map<
    number,
    Map<number, StoredDiscovery>
  >();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** Wholesale replace of one reporter's set for a project;
   * other reporters' slots are untouched. */
  report(projectId: number, report: DiscoveryReport): DiscoveryReceipt {
    const networks = dedupe(
      report.networks.map((fragment) => ({
        cidr: normalizeCidr(fragment.cidr) ?? fragment.cidr,
        route: [...fragment.route],
      })),
      (fragment) => `${fragment.route.join(">")}|${fragment.cidr}`,
    );
    const interfaces = dedupe(
      report.interfaces.map((fragment) => {
        const normalized: DiscoveryInterfaceFragment = {
          ip: fragment.ip,
          route: [...fragment.route],
        };
        const mac = fragment.mac ? normalizeMac(fragment.mac) : null;
        if (mac) {
          normalized.mac = mac;
        }
        return normalized;
      }),
      (fragment) => `${fragment.route.join(">")}|${fragment.ip}`,
    );
    const services = dedupe(
      report.services.map((fragment) => {
        const normalized: DiscoveryServiceFragment = {
          ip: fragment.ip,
          port: fragment.port,
          protocol: fragment.protocol,
          route: [...fragment.route],
        };
        if (fragment.scheme) {
          normalized.scheme = fragment.scheme;
        }
        return normalized;
      }),
      (fragment) =>
        `${fragment.route.join(">")}|${fragment.ip}|${fragment.port}|${fragment.protocol}`,
    );
    let slots = this.byProject.get(projectId);
    if (!slots) {
      slots = new Map();
      this.byProject.set(projectId, slots);
    }
    const stored: StoredDiscovery = {
      ttlSeconds: report.ttlSeconds ?? DISCOVERY_DEFAULT_TTL_SECONDS,
      updatedAtMs: this.now(),
      networks,
      interfaces,
      services,
    };
    slots.set(report.pluginId, stored);
    return {
      projectId,
      pluginId: report.pluginId,
      updatedAt: new Date(stored.updatedAtMs).toISOString(),
      ttlSeconds: stored.ttlSeconds,
      counts: {
        networks: networks.length,
        interfaces: interfaces.length,
        services: services.length,
      },
    };
  }

  view(
    projectId: number,
    pluginName: (pluginId: number) => string | null,
  ): DiscoveryView {
    const slots = this.byProject.get(projectId);
    if (!slots || slots.size === 0) {
      return {
        projectId,
        updatedAt: null,
        stale: true,
        sources: [],
        networks: [],
        interfaces: [],
        services: [],
      };
    }
    const nowMs = this.now();
    const entries = [...slots.entries()].sort((a, b) => a[0] - b[0]);
    const sources: DiscoverySourceView[] = entries.map(
      ([pluginId, stored]) => ({
        pluginId,
        pluginName: pluginName(pluginId),
        updatedAt: new Date(stored.updatedAtMs).toISOString(),
        ttlSeconds: stored.ttlSeconds,
        stale: nowMs - stored.updatedAtMs > stored.ttlSeconds * 1000,
        count:
          stored.networks.length +
          stored.interfaces.length +
          stored.services.length,
      }),
    );
    const networks: DiscoveryNetworkView[] = [];
    const interfaces: DiscoveryInterfaceView[] = [];
    const services: DiscoveryServiceView[] = [];
    entries.forEach(([pluginId, stored], index) => {
      if (sources[index].stale) {
        return;
      }
      for (const fragment of stored.networks) {
        networks.push({ ...fragment, route: [...fragment.route], pluginId });
      }
      for (const fragment of stored.interfaces) {
        interfaces.push({ ...fragment, route: [...fragment.route], pluginId });
      }
      for (const fragment of stored.services) {
        services.push({ ...fragment, route: [...fragment.route], pluginId });
      }
    });
    return {
      projectId,
      updatedAt: new Date(
        Math.max(...entries.map(([, stored]) => stored.updatedAtMs)),
      ).toISOString(),
      stale: sources.every((source) => source.stale),
      sources,
      networks,
      interfaces,
      services,
    };
  }
}
