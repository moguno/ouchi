import {
  isIpWithinCidr,
  isIpv4,
} from "../src/portal/validationFormats";
import type { ValidationIssue } from "../src/portal/types";

// Volatile "active IP addresses" (2026-12-17): addresses a
// discovery plugin (or a user action) observed answering on a
// network. Slots are keyed by network + reporting plugin: each
// source replaces only its own list, freshness is per source,
// and reads merge the fresh sources' observations. Runtime-only state
// like the status store: kept in memory, never written to the
// ledger DB or the YAML export, and a write fires no ledger
// change event and no notice. The point is drift detection —
// an observed address with no interface assigned is a device
// the ledger does not know yet; promoting it goes through the
// ordinary device/interface creation APIs.

/** Default freshness window when the reporter omits ttlSeconds. */
export const ACTIVE_IPS_DEFAULT_TTL_SECONDS = 300;

export interface ActiveIpAddressInput {
  ip: string;
  mac?: string;
}

export interface ActiveIpsReport {
  /** Required: the reporting plugin names itself, and the slot
   * is keyed by it. There is no anonymous slot; multiple
   * instances naming the same pluginId share one slot. */
  pluginId: number;
  ttlSeconds?: number;
  addresses: ActiveIpAddressInput[];
}

export interface ActiveIpSourceView {
  pluginId: number;
  /** ISO timestamp stamped by ouchi at receipt. */
  updatedAt: string;
  ttlSeconds: number;
  /** True when this source's report is older than its TTL. The
   * server never deletes on TTL; stale sources stay listed here
   * for freshness display but contribute no addresses. */
  stale: boolean;
  /** Addresses in this source's latest report. */
  count: number;
}

export interface ActiveIpAddressView {
  ip: string;
  /** Whether an interface in this network already holds the IP
   * (computed by the server at read time, never stored). */
  assigned: boolean;
  /** Fresh sources that observed this address. MAC, when a
   * source reported one, rides on that source's entry — never
   * on the address itself, since sources may disagree. */
  sources: Array<{ pluginId: number; mac?: string }>;
}

export interface ActiveIpsView {
  networkId: number;
  /** Latest receipt across all sources; null when the network
   * has never been reported. */
  updatedAt: string | null;
  /** True when no source is fresh (including never reported). */
  stale: boolean;
  /** Every source that has reported, stale ones included. */
  sources: ActiveIpSourceView[];
  /** Merged observations from fresh sources only. */
  addresses: ActiveIpAddressView[];
}

/** PUT response: confirmation of the reporter's own slot only,
 * never the merged view. */
export interface ActiveIpsReceipt {
  networkId: number;
  pluginId: number;
  updatedAt: string;
  ttlSeconds: number;
  count: number;
}

interface StoredActiveIps {
  ttlSeconds: number;
  updatedAtMs: number;
  addresses: ActiveIpAddressInput[];
}

const MAC_PATTERN = /^[0-9a-fA-F]{2}(?::[0-9a-fA-F]{2}){5}$/;

/**
 * Strict report validation, same posture as the status/active
 * reports: unknown fields (top level and inside an address) are
 * rejected. v1 is IPv4 only. Duplicate IPs are not an error —
 * the store deduplicates them (first occurrence wins, including
 * its MAC). When the network has a CIDR, addresses outside it
 * are rejected; without a CIDR there is no range check.
 */
export function activeIpsReportIssues(
  input: unknown,
  networkCidr: string | null,
  pluginExists: (pluginId: number) => boolean,
): ValidationIssue[] {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return [
      { path: "addresses", message: "アクティブIPリストを指定してください" },
    ];
  }
  const value = input as Record<string, unknown>;
  const issues: ValidationIssue[] = [];
  for (const key of Object.keys(value)) {
    if (!["pluginId", "ttlSeconds", "addresses"].includes(key)) {
      issues.push({
        path: key,
        message: `アクティブIP報告に ${key} は含められません`,
      });
    }
  }
  if (
    typeof value.pluginId !== "number" ||
    !Number.isInteger(value.pluginId) ||
    value.pluginId < 1 ||
    !pluginExists(value.pluginId)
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
  if (!Array.isArray(value.addresses)) {
    issues.push({
      path: "addresses",
      message: "addresses は配列で指定してください",
    });
    return issues;
  }
  value.addresses.forEach((entry, index) => {
    const path = `addresses[${index}]`;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      issues.push({
        path,
        message: "アドレスは {ip, mac?} のオブジェクトで指定してください",
      });
      return;
    }
    const address = entry as Record<string, unknown>;
    for (const key of Object.keys(address)) {
      if (!["ip", "mac"].includes(key)) {
        issues.push({
          path: `${path}.${key}`,
          message: `アドレスに ${key} は含められません`,
        });
      }
    }
    if (typeof address.ip !== "string" || !isIpv4(address.ip)) {
      issues.push({
        path: `${path}.ip`,
        message: "ip はIPv4アドレスで指定してください",
      });
    } else if (networkCidr && !isIpWithinCidr(address.ip, networkCidr)) {
      issues.push({
        path: `${path}.ip`,
        message: `IP ${address.ip} は ${networkCidr} の範囲外です`,
      });
    }
    if (
      address.mac !== undefined &&
      (typeof address.mac !== "string" || !MAC_PATTERN.test(address.mac))
    ) {
      issues.push({
        path: `${path}.mac`,
        message: "mac は aa:bb:cc:dd:ee:ff 形式で指定してください",
      });
    }
  });
  return issues;
}

export class ActiveIpStore {
  private readonly byNetwork = new Map<
    number,
    Map<number, StoredActiveIps>
  >();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** Wholesale replace of one source's list for a network; other
   * sources' slots are untouched. An empty list is the explicit
   * clear of that source's slot (there is no DELETE). */
  report(networkId: number, report: ActiveIpsReport): ActiveIpsReceipt {
    const seen = new Set<string>();
    const addresses: ActiveIpAddressInput[] = [];
    for (const entry of report.addresses) {
      if (seen.has(entry.ip)) {
        continue;
      }
      seen.add(entry.ip);
      addresses.push(
        entry.mac ? { ip: entry.ip, mac: entry.mac.toLowerCase() } : { ip: entry.ip },
      );
    }
    let slots = this.byNetwork.get(networkId);
    if (!slots) {
      slots = new Map();
      this.byNetwork.set(networkId, slots);
    }
    const stored: StoredActiveIps = {
      ttlSeconds: report.ttlSeconds ?? ACTIVE_IPS_DEFAULT_TTL_SECONDS,
      updatedAtMs: this.now(),
      addresses,
    };
    slots.set(report.pluginId, stored);
    return {
      networkId,
      pluginId: report.pluginId,
      updatedAt: new Date(stored.updatedAtMs).toISOString(),
      ttlSeconds: stored.ttlSeconds,
      count: addresses.length,
    };
  }

  view(
    networkId: number,
    assignedIps: ReadonlySet<string>,
  ): ActiveIpsView {
    const slots = this.byNetwork.get(networkId);
    if (!slots || slots.size === 0) {
      return {
        networkId,
        updatedAt: null,
        stale: true,
        sources: [],
        addresses: [],
      };
    }
    const nowMs = this.now();
    const entries = [...slots.entries()].sort((a, b) => a[0] - b[0]);
    const sources: ActiveIpSourceView[] = entries.map(
      ([pluginId, stored]) => ({
        pluginId,
        updatedAt: new Date(stored.updatedAtMs).toISOString(),
        ttlSeconds: stored.ttlSeconds,
        stale: nowMs - stored.updatedAtMs > stored.ttlSeconds * 1000,
        count: stored.addresses.length,
      }),
    );
    const merged = new Map<string, ActiveIpAddressView>();
    entries.forEach(([pluginId, stored], index) => {
      if (sources[index].stale) {
        return;
      }
      for (const entry of stored.addresses) {
        let view = merged.get(entry.ip);
        if (!view) {
          view = {
            ip: entry.ip,
            assigned: assignedIps.has(entry.ip),
            sources: [],
          };
          merged.set(entry.ip, view);
        }
        view.sources.push(
          entry.mac ? { pluginId, mac: entry.mac } : { pluginId },
        );
      }
    });
    return {
      networkId,
      updatedAt: new Date(
        Math.max(...entries.map(([, stored]) => stored.updatedAtMs)),
      ).toISOString(),
      stale: sources.every((source) => source.stale),
      sources,
      addresses: [...merged.values()],
    };
  }
}
