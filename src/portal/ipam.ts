import { parseCidr, parseIpv4 } from "./validationFormats";
import type {
  PortalDataV2,
  PortalDeviceCategory,
  PortalDhcpRange,
  PortalNetwork,
} from "./types";

/**
 * Pure address-space math for the IPAM view. Everything is computed
 * from the ledger: a network's used addresses are the IPs of the
 * interfaces assigned to it, and its DHCP ranges (a network attribute)
 * are subtracted from the free space. Intervals are used instead of
 * per-address sets so even a /8 stays cheap.
 */

export interface IpamRange {
  /** First address of the CIDR block (the network address). */
  networkValue: number;
  /** Last address of the CIDR block (the broadcast address). */
  broadcastValue: number;
  prefix: number;
  /** First address that counts as usable space. */
  firstUsable: number;
  /** Last address that counts as usable space. */
  lastUsable: number;
  usableCount: number;
}

export function ipamRange(cidr: string): IpamRange | undefined {
  const parsed = parseCidr(cidr);
  if (!parsed) {
    return undefined;
  }
  const size = 2 ** (32 - parsed.prefix);
  const networkValue = parsed.networkValue;
  const broadcastValue = networkValue + size - 1;
  // /31 and /32 have no network/broadcast pair to exclude.
  const excludeEdges = parsed.prefix <= 30;
  const firstUsable = excludeEdges ? networkValue + 1 : networkValue;
  const lastUsable = excludeEdges ? broadcastValue - 1 : broadcastValue;
  return {
    networkValue,
    broadcastValue,
    prefix: parsed.prefix,
    firstUsable,
    lastUsable,
    usableCount: lastUsable - firstUsable + 1,
  };
}

export function ipv4ToString(value: number): string {
  return [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ].join(".");
}

export interface IpamInterval {
  start: number;
  end: number;
}

export interface IpamUsedEntry {
  ip: number;
  ipText: string;
  deviceId: string;
  interfaceId: string;
  deviceName: string;
  interfaceName: string;
  category: PortalDeviceCategory;
  mac?: string;
}

/** Device categories in legend order, with their Japanese labels. */
export const IPAM_CATEGORY_ORDER: PortalDeviceCategory[] = [
  "network",
  "physical",
  "vm",
  "service",
];

export const IPAM_CATEGORY_LABELS: Record<PortalDeviceCategory, string> = {
  network: "ネットワーク機器",
  physical: "物理マシン",
  vm: "VM",
  // Label only: the category key stays "service" (see types.ts).
  service: "SaaS",
};

export interface IpamSummary {
  range: IpamRange;
  used: IpamUsedEntry[];
  /** DHCP intervals clipped to the usable range, merged and sorted. */
  reserved: IpamInterval[];
  freeRanges: Array<IpamInterval & { count: number }>;
  usedCount: number;
  reservedCount: number;
  freeCount: number;
  usagePercent: number;
}

function mergeIntervals(intervals: IpamInterval[]): IpamInterval[] {
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  const merged: IpamInterval[] = [];
  for (const interval of sorted) {
    const last = merged[merged.length - 1];
    if (last && interval.start <= last.end + 1) {
      last.end = Math.max(last.end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  }
  return merged;
}

function clipInterval(
  interval: IpamInterval,
  first: number,
  last: number,
): IpamInterval | undefined {
  const start = Math.max(interval.start, first);
  const end = Math.min(interval.end, last);
  return start <= end ? { start, end } : undefined;
}

export function summarizeIpam(
  network: PortalNetwork,
  data: PortalDataV2,
): IpamSummary | undefined {
  if (!network.cidr) {
    return undefined;
  }
  const range = ipamRange(network.cidr);
  if (!range) {
    return undefined;
  }
  const deviceById = new Map(
    data.devices.map((device) => [device.id, device]),
  );
  const usedByIp = new Map<number, IpamUsedEntry>();
  for (const iface of data.interfaces) {
    if (iface.networkId !== network.id || !iface.ip) {
      continue;
    }
    const parsed = parseIpv4(iface.ip);
    if (!parsed) {
      continue;
    }
    if (!usedByIp.has(parsed.value)) {
      const device = deviceById.get(iface.deviceId);
      usedByIp.set(parsed.value, {
        ip: parsed.value,
        ipText: iface.ip,
        deviceId: iface.deviceId,
        interfaceId: iface.id,
        deviceName: device ? device.petname || device.name : iface.deviceId,
        interfaceName: iface.name,
        category: device?.category ?? "physical",
        ...(iface.mac?.trim() ? { mac: iface.mac.trim() } : {}),
      });
    }
  }
  const used = [...usedByIp.values()].sort((a, b) => a.ip - b.ip);
  const usedInRange = used.filter(
    (entry) => entry.ip >= range.firstUsable && entry.ip <= range.lastUsable,
  );

  const reserved = mergeIntervals(
    (network.dhcpRanges ?? []).flatMap((dhcpRange: PortalDhcpRange) => {
      const start = parseIpv4(dhcpRange.start);
      const end = parseIpv4(dhcpRange.end);
      if (!start || !end) {
        return [];
      }
      const clipped = clipInterval(
        { start: start.value, end: end.value },
        range.firstUsable,
        range.lastUsable,
      );
      return clipped ? [clipped] : [];
    }),
  );

  const blocked = mergeIntervals([
    ...reserved,
    ...usedInRange.map((entry) => ({ start: entry.ip, end: entry.ip })),
  ]);
  const freeRanges: IpamSummary["freeRanges"] = [];
  let cursor = range.firstUsable;
  for (const block of blocked) {
    if (block.start > cursor) {
      freeRanges.push({
        start: cursor,
        end: block.start - 1,
        count: block.start - cursor,
      });
    }
    cursor = Math.max(cursor, block.end + 1);
  }
  if (cursor <= range.lastUsable) {
    freeRanges.push({
      start: cursor,
      end: range.lastUsable,
      count: range.lastUsable - cursor + 1,
    });
  }

  const reservedCount = reserved.reduce((total, interval) => {
    const span = interval.end - interval.start + 1;
    const usedInside = usedInRange.filter(
      (entry) => entry.ip >= interval.start && entry.ip <= interval.end,
    ).length;
    return total + span - usedInside;
  }, 0);
  const usedCount = usedInRange.length;
  const freeCount = range.usableCount - usedCount - reservedCount;
  return {
    range,
    used,
    reserved,
    freeRanges,
    usedCount,
    reservedCount,
    freeCount,
    usagePercent:
      range.usableCount > 0
        ? Math.round((usedCount / range.usableCount) * 1000) / 10
        : 0,
  };
}

export type IpamLevel = 0 | 8 | 16 | 24;

export const IPAM_LEVELS: IpamLevel[] = [0, 8, 16, 24];

/** The fixed level right below the given one, if any. */
export function ipamNextLevel(level: IpamLevel): IpamLevel | undefined {
  return IPAM_LEVELS[IPAM_LEVELS.indexOf(level) + 1];
}

function ipamCellSize(level: IpamLevel): number {
  return level === 0 ? 2 ** 24 : level === 8 ? 2 ** 16 : level === 16 ? 2 ** 8 : 1;
}

/**
 * The level a network opens at: the deepest fixed level at or above
 * its prefix, so the whole network fits on one screen (a /20 opens
 * at /16, a /12 at /8). Networks broader than a /8 open at /0, the
 * only view wide enough to contain them.
 */
export function ipamInitialLevel(prefix: number): IpamLevel {
  if (prefix < 8) {
    return 0;
  }
  if (prefix < 16) {
    return 8;
  }
  if (prefix < 24) {
    return 16;
  }
  return 24;
}

export interface IpamCrumb {
  level: IpamLevel;
  label: string;
  blockStart: number;
}

export function ipamCrumbs(focusValue: number): IpamCrumb[] {
  return IPAM_LEVELS.map((level) => {
    const blockStart =
      level === 0
        ? 0
        : level === 8
          ? focusValue & 0xff000000
          : level === 16
            ? focusValue & 0xffff0000
            : focusValue & 0xffffff00;
    return {
      level,
      label: `${ipv4ToString(blockStart >>> 0)}/${level}`,
      blockStart: blockStart >>> 0,
    };
  });
}

export type IpamCellState = "gap" | "edge" | "used" | "reserved" | "free";

export interface IpamCell {
  start: number;
  /** The octet that varies at this level (the cell's big number). */
  octet: number;
  usedCount: number;
  reservedCount: number;
  /** Address-level state; only meaningful at the /24 level. */
  state: IpamCellState;
  /** Block-level: the cell lies fully outside the network's range. */
  outside: boolean;
}

export function ipamCells(
  summary: IpamSummary,
  level: IpamLevel,
  focusValue: number,
): IpamCell[] {
  const { range } = summary;
  const cellSize = ipamCellSize(level);
  const viewStart = (focusValue & (~(cellSize * 256 - 1) >>> 0)) >>> 0;
  const cells: IpamCell[] = [];
  for (let index = 0; index < 256; index += 1) {
    const start = viewStart + index * cellSize;
    const end = start + cellSize - 1;
    const usedCount = summary.used.filter(
      (entry) => entry.ip >= start && entry.ip <= end,
    ).length;
    const reservedCount = summary.reserved.reduce((total, interval) => {
      const overlapStart = Math.max(interval.start, start);
      const overlapEnd = Math.min(interval.end, end);
      return overlapEnd >= overlapStart
        ? total + (overlapEnd - overlapStart + 1)
        : total;
    }, 0);
    const outside = end < range.networkValue || start > range.broadcastValue;
    let state: IpamCellState = "free";
    if (level === 24) {
      if (outside) {
        state = "gap";
      } else if (start === range.networkValue || start === range.broadcastValue) {
        state = "edge";
      } else if (usedCount > 0) {
        state = "used";
      } else if (reservedCount > 0) {
        state = "reserved";
      }
    }
    cells.push({
      start,
      octet: (start >>> (24 - level)) & 0xff,
      usedCount,
      reservedCount,
      state,
      outside,
    });
  }
  return cells;
}

/** The used entries inside one block cell, in address order. */
export function ipamUsedInCell(
  summary: IpamSummary,
  level: IpamLevel,
  cellStart: number,
): IpamUsedEntry[] {
  const end = cellStart + ipamCellSize(level) - 1;
  return summary.used.filter(
    (entry) => entry.ip >= cellStart && entry.ip <= end,
  );
}
