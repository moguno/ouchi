import {
  isIpWithinCidr,
  isIpv4,
} from "../src/portal/validationFormats";
import type { ValidationIssue } from "../src/portal/types";

// Volatile "active MAC addresses" (2026-12-17): MAC addresses a
// discovery plugin observed on a network — from a router's DHCP
// lease table, an ARP table, and the like. This is observation,
// not a liveness check: a lease can outlive the device, so a
// listed MAC does not mean anything answered just now. That is
// why this is a separate resource from active-ips (whose whole
// point is "answered"); the two are never merged server-side.
// Slots, freshness and merging mirror active-ips exactly:
// keyed by network + reporting plugin, each source replaces
// only its own list, reads merge fresh sources only. Runtime-
// only state: memory, never the ledger DB or YAML, and a write
// fires no ledger change event and no notice. The ledger has
// no MAC identity to match against, so there is no assigned
// flag, and vendor names are a display concern (the portal
// resolves them from the bundled IEEE OUI table), never part
// of this API.

/** Default freshness window when the reporter omits ttlSeconds. */
export const ACTIVE_MACS_DEFAULT_TTL_SECONDS = 300;

/** Hostname length cap; beyond shape this is free text. */
export const ACTIVE_MACS_HOSTNAME_MAX_LENGTH = 255;

export interface ActiveMacEntryInput {
  mac: string;
  ip?: string;
  hostname?: string;
}

export interface ActiveMacsReport {
  /** Required: the reporting plugin names itself, and the slot
   * is keyed by it. There is no anonymous slot; multiple
   * instances naming the same pluginId share one slot. */
  pluginId: number;
  ttlSeconds?: number;
  entries: ActiveMacEntryInput[];
}

export interface ActiveMacSourceView {
  pluginId: number;
  /** ISO timestamp stamped by ouchi at receipt. */
  updatedAt: string;
  ttlSeconds: number;
  /** True when this source's report is older than its TTL. The
   * server never deletes on TTL; stale sources stay listed here
   * for freshness display but contribute no entries. */
  stale: boolean;
  /** Entries in this source's latest report. */
  count: number;
}

export interface ActiveMacEntryView {
  /** Normalized lowercase colon form. */
  mac: string;
  ip?: string;
  /** Fresh sources that observed this (mac, ip) pair. Hostname,
   * when a source reported one, rides on that source's entry —
   * never on the entry itself, since sources may disagree. */
  sources: Array<{ pluginId: number; hostname?: string }>;
}

export interface ActiveMacsView {
  networkId: number;
  /** Latest receipt across all sources; null when the network
   * has never been reported. */
  updatedAt: string | null;
  /** True when no source is fresh (including never reported). */
  stale: boolean;
  /** Every source that has reported, stale ones included. */
  sources: ActiveMacSourceView[];
  /** Merged observations from fresh sources only. */
  entries: ActiveMacEntryView[];
}

/** PUT response: confirmation of the reporter's own slot only,
 * never the merged view. */
export interface ActiveMacsReceipt {
  networkId: number;
  pluginId: number;
  updatedAt: string;
  ttlSeconds: number;
  count: number;
}

interface StoredActiveMacs {
  ttlSeconds: number;
  updatedAtMs: number;
  entries: ActiveMacEntryInput[];
}

const MAC_PATTERN = /^[0-9a-fA-F]{2}(?::[0-9a-fA-F]{2}){5}$/;
const MAC_HYPHEN_PATTERN = /^[0-9a-fA-F]{2}(?:-[0-9a-fA-F]{2}){5}$/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** Normalize a MAC to lowercase colon form, or null when the
 * shape is not a MAC. Colon and hyphen separators, any case. */
export function normalizeMac(mac: string): string | null {
  if (!MAC_PATTERN.test(mac) && !MAC_HYPHEN_PATTERN.test(mac)) {
    return null;
  }
  return mac.replace(/-/g, ":").toLowerCase();
}

/**
 * Strict report validation, same posture as the active-ips
 * report: unknown fields (top level and inside an entry) are
 * rejected. mac is required and normalized server-side; ip is
 * optional but, when present, must be IPv4 and inside the
 * network CIDR when one is set. hostname is free text with
 * only a length cap and control-character rejection; an empty
 * string counts as absent. The same MAC may appear in several
 * entries (one device, several leases); deduplication is per
 * (mac, ip) pair in the store, first occurrence wins.
 */
export function activeMacsReportIssues(
  input: unknown,
  networkCidr: string | null,
  pluginExists: (pluginId: number) => boolean,
): ValidationIssue[] {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return [
      { path: "entries", message: "アクティブMACリストを指定してください" },
    ];
  }
  const value = input as Record<string, unknown>;
  const issues: ValidationIssue[] = [];
  for (const key of Object.keys(value)) {
    if (!["pluginId", "ttlSeconds", "entries"].includes(key)) {
      issues.push({
        path: key,
        message: `アクティブMAC報告に ${key} は含められません`,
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
  if (!Array.isArray(value.entries)) {
    issues.push({
      path: "entries",
      message: "entries は配列で指定してください",
    });
    return issues;
  }
  value.entries.forEach((entry, index) => {
    const path = `entries[${index}]`;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      issues.push({
        path,
        message: "エントリは {mac, ip?, hostname?} のオブジェクトで指定してください",
      });
      return;
    }
    const item = entry as Record<string, unknown>;
    for (const key of Object.keys(item)) {
      if (!["mac", "ip", "hostname"].includes(key)) {
        issues.push({
          path: `${path}.${key}`,
          message: `エントリに ${key} は含められません`,
        });
      }
    }
    if (typeof item.mac !== "string" || normalizeMac(item.mac) === null) {
      issues.push({
        path: `${path}.mac`,
        message: "mac は aa:bb:cc:dd:ee:ff 形式で指定してください",
      });
    }
    if (item.ip !== undefined) {
      if (typeof item.ip !== "string" || !isIpv4(item.ip)) {
        issues.push({
          path: `${path}.ip`,
          message: "ip はIPv4アドレスで指定してください",
        });
      } else if (networkCidr && !isIpWithinCidr(item.ip, networkCidr)) {
        issues.push({
          path: `${path}.ip`,
          message: `IP ${item.ip} は ${networkCidr} の範囲外です`,
        });
      }
    }
    if (item.hostname !== undefined) {
      if (
        typeof item.hostname !== "string" ||
        item.hostname.length > ACTIVE_MACS_HOSTNAME_MAX_LENGTH ||
        CONTROL_CHARS.test(item.hostname)
      ) {
        issues.push({
          path: `${path}.hostname`,
          message: `hostname は${ACTIVE_MACS_HOSTNAME_MAX_LENGTH}文字以内で、制御文字を含めずに指定してください`,
        });
      }
    }
  });
  return issues;
}

export class ActiveMacStore {
  private readonly byNetwork = new Map<
    number,
    Map<number, StoredActiveMacs>
  >();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** Wholesale replace of one source's list for a network; other
   * sources' slots are untouched. An empty list is the explicit
   * clear of that source's slot (there is no DELETE). Entries
   * are normalized (MAC to lowercase colon form, empty hostname
   * dropped) and deduplicated per (mac, ip) pair, first
   * occurrence wins including its hostname. */
  report(networkId: number, report: ActiveMacsReport): ActiveMacsReceipt {
    const seen = new Set<string>();
    const entries: ActiveMacEntryInput[] = [];
    for (const entry of report.entries) {
      const mac = normalizeMac(entry.mac) ?? entry.mac;
      const key = `${mac}|${entry.ip ?? ""}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const normalized: ActiveMacEntryInput = { mac };
      if (entry.ip) {
        normalized.ip = entry.ip;
      }
      if (entry.hostname) {
        normalized.hostname = entry.hostname;
      }
      entries.push(normalized);
    }
    let slots = this.byNetwork.get(networkId);
    if (!slots) {
      slots = new Map();
      this.byNetwork.set(networkId, slots);
    }
    const stored: StoredActiveMacs = {
      ttlSeconds: report.ttlSeconds ?? ACTIVE_MACS_DEFAULT_TTL_SECONDS,
      updatedAtMs: this.now(),
      entries,
    };
    slots.set(report.pluginId, stored);
    return {
      networkId,
      pluginId: report.pluginId,
      updatedAt: new Date(stored.updatedAtMs).toISOString(),
      ttlSeconds: stored.ttlSeconds,
      count: entries.length,
    };
  }

  view(networkId: number): ActiveMacsView {
    const slots = this.byNetwork.get(networkId);
    if (!slots || slots.size === 0) {
      return {
        networkId,
        updatedAt: null,
        stale: true,
        sources: [],
        entries: [],
      };
    }
    const nowMs = this.now();
    const slotEntries = [...slots.entries()].sort((a, b) => a[0] - b[0]);
    const sources: ActiveMacSourceView[] = slotEntries.map(
      ([pluginId, stored]) => ({
        pluginId,
        updatedAt: new Date(stored.updatedAtMs).toISOString(),
        ttlSeconds: stored.ttlSeconds,
        stale: nowMs - stored.updatedAtMs > stored.ttlSeconds * 1000,
        count: stored.entries.length,
      }),
    );
    const merged = new Map<string, ActiveMacEntryView>();
    slotEntries.forEach(([pluginId, stored], index) => {
      if (sources[index].stale) {
        return;
      }
      for (const entry of stored.entries) {
        const key = `${entry.mac}|${entry.ip ?? ""}`;
        let view = merged.get(key);
        if (!view) {
          view = entry.ip
            ? { mac: entry.mac, ip: entry.ip, sources: [] }
            : { mac: entry.mac, sources: [] };
          merged.set(key, view);
        }
        view.sources.push(
          entry.hostname
            ? { pluginId, hostname: entry.hostname }
            : { pluginId },
        );
      }
    });
    return {
      networkId,
      updatedAt: new Date(
        Math.max(...slotEntries.map(([, stored]) => stored.updatedAtMs)),
      ).toISOString(),
      stale: sources.every((source) => source.stale),
      sources,
      entries: [...merged.values()],
    };
  }
}
