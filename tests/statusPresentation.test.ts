import { describe, expect, it } from "vitest";
import {
  formatStatusProperty,
  statusBubbleKind,
  statusBubbleMaps,
  statusBubbleStructure,
} from "../src/portal/statusPresentation";

describe("formatStatusProperty for file-like leaves", () => {
  it("shows the name for both file and logfile", () => {
    expect(
      formatStatusProperty({
        type: "file",
        name: "hosts",
        path: "/file/3/etc/hosts",
      }).text,
    ).toBe("hosts");
    expect(
      formatStatusProperty({
        type: "logfile",
        name: "messages",
        path: "/log/3/var/log/messages",
      }).text,
    ).toBe("messages");
  });
});

describe("statusBubbleKind", () => {
  it("shows nothing below warning", () => {
    expect(statusBubbleKind({ level: "healthy", effectiveLevel: "healthy" })).toBeNull();
    expect(statusBubbleKind({ level: "notice", effectiveLevel: "notice" })).toBeNull();
    expect(statusBubbleKind({ level: null, effectiveLevel: "healthy" })).toBeNull();
  });

  it("maps warning to yellow and err+ to red", () => {
    expect(statusBubbleKind({ level: "warning", effectiveLevel: "warning" })).toBe("warning");
    expect(statusBubbleKind({ level: "err", effectiveLevel: "err" })).toBe("alert");
    expect(statusBubbleKind({ level: "emerg", effectiveLevel: "emerg" })).toBe("alert");
  });

  it("turns timed-out entries purple, except a reported err stays red", () => {
    expect(
      statusBubbleKind({ level: "warning", effectiveLevel: "err", timedOut: true }),
    ).toBe("timeout");
    expect(
      statusBubbleKind({ level: null, effectiveLevel: "err", timedOut: true }),
    ).toBe("timeout");
    expect(
      statusBubbleKind({ level: "err", effectiveLevel: "err", timedOut: true }),
    ).toBe("alert");
  });
});

describe("statusBubbleMaps", () => {
  // Device 1 has interfaces in net-a (11, 14) and net-b (12);
  // device 2 sits in net-a only. The judgement is device-level
  // (2026-12-10): every card of a device carries the same bubble.
  const structure = statusBubbleStructure({
    interfaces: [
      { id: 11, deviceId: 1, networkKey: "net-a" },
      { id: 14, deviceId: 1, networkKey: "net-a" },
      { id: 12, deviceId: 1, networkKey: "net-b" },
      { id: 13, deviceId: 2, networkKey: "net-a" },
    ],
  });
  const healthyActive = {
    active: true,
    effectiveLevel: "healthy",
  };

  it("keeps a service's own bubble but never aggregates it into the device", () => {
    const maps = statusBubbleMaps(
      {
        timeoutSeconds: 300,
        devices: [
          { id: 1, level: "healthy", effectiveLevel: "healthy", statusExpected: true },
        ],
        services: [
          {
            id: 5, deviceId: 1, level: "warning", effectiveLevel: "warning", monitorEnabled: true,
            properties: {
              CPU: { type: "int", value: 92, alarm: { level: "warning", message: "熱い" } },
            },
          },
        ],
      },
      structure,
    );
    expect(maps.byService.get("5")).toEqual({
      kind: "warning",
      alarms: [{ key: "CPU", level: "warning", message: "熱い" }],
      level: "warning",
    });
    expect(maps.byDeviceNetwork.size).toBe(0);
  });

  it("ranks the tiers: active timeout, device timeout, active NG, status alarms", () => {
    const maps = statusBubbleMaps(
      {
        timeoutSeconds: 300,
        devices: [
          {
            id: 1, level: "err", effectiveLevel: "err", statusExpected: true,
            properties: {
              Disks: { type: "int", value: 98, alarm: { level: "err", message: "ディスク満杯" } },
            },
            activeExpected: true,
            active: { active: false, effectiveLevel: "err", message: "ping 応答なし" },
          },
          {
            id: 2, level: null, effectiveLevel: "err", timedOut: true, statusExpected: false,
            activeExpected: true,
            active: { active: null, effectiveLevel: "err", timedOut: true },
          },
        ],
        services: [],
      },
      structure,
    );
    // Device 1: the active NG (tier 2 — a received unreachable)
    // outranks the device NG (tier 4) on every card of the
    // device; the report's message travels with the bubble.
    expect(maps.byDeviceNetwork.get("1:net-a")).toEqual({
      kind: "alert",
      message: "ping 応答なし",
      level: "err",
    });
    expect(maps.byDeviceNetwork.get("1:net-b")).toEqual({
      kind: "alert",
      message: "ping 応答なし",
      level: "err",
    });
    // Device 2: the active timeout (tier 1) with its fixed wording.
    expect(maps.byDeviceNetwork.get("2:net-a")).toEqual({
      kind: "timeout",
      label: "到達ステータス不明",
    });
  });

  it("shows the device timeout / NG on every card of the device", () => {
    const timedOut = statusBubbleMaps(
      {
        timeoutSeconds: 300,
        devices: [
          {
            id: 1, level: "warning", effectiveLevel: "err", timedOut: true, statusExpected: true,
            properties: {
              CPU: { type: "int", value: 80, alarm: { level: "warning", message: "古い" } },
            },
            activeExpected: true, active: healthyActive,
          },
        ],
        services: [],
      },
      structure,
    );
    expect(timedOut.byDeviceNetwork.get("1:net-a")).toEqual({
      kind: "timeout",
      label: "デバイス情報不明",
    });
    expect(timedOut.byDeviceNetwork.get("1:net-b")).toEqual({
      kind: "timeout",
      label: "デバイス情報不明",
    });

    const ng = statusBubbleMaps(
      {
        timeoutSeconds: 300,
        devices: [
          {
            id: 1, level: "err", effectiveLevel: "err", statusExpected: true,
            properties: {
              Disks: {
                type: "map",
                items: { sda: { type: "range-int", current: 98, max: 100, unit: "%" } },
                alarm: { level: "err", message: "Disk 98%" },
              },
              CPU: {
                type: "int",
                value: 99,
                unit: "%",
                alarm: { level: "warning", message: "CPU 99%" },
              },
            },
            activeExpected: true, active: healthyActive,
          },
        ],
        services: [],
      },
      structure,
    );
    // Every raised alarm rides the bubble (the card cycles
    // them; the colour follows the worst — the map's err).
    const expected = {
      kind: "alert",
      alarms: [
        { key: "Disks", level: "err", message: "Disk 98%" },
        { key: "CPU", level: "warning", message: "CPU 99%" },
      ],
      level: "err",
    };
    expect(ng.byDeviceNetwork.get("1:net-a")).toEqual(expected);
    expect(ng.byDeviceNetwork.get("1:net-b")).toEqual(expected);
  });

  it("a device status timeout outranks an active NG", () => {
    // Timeouts lead the tiers (2026-12-10 priority): while the
    // status channel is silent, the fixed unknown display wins
    // over the reachability error — stale alarms never cycle,
    // and the fresher-looking active word does not mask the gap.
    const maps = statusBubbleMaps(
      {
        timeoutSeconds: 300,
        devices: [
          {
            id: 1, level: "warning", effectiveLevel: "err", timedOut: true, statusExpected: true,
            activeExpected: true,
            active: { active: false, effectiveLevel: "err", message: "到達不可" },
          },
        ],
        services: [],
      },
      structure,
    );
    expect(maps.byDeviceNetwork.get("1:net-a")).toEqual({
      kind: "timeout",
      label: "デバイス情報不明",
    });
  });

  it("ignores the active channel when no reachability is expected", () => {
    const maps = statusBubbleMaps(
      {
        timeoutSeconds: 300,
        devices: [
          {
            id: 1, level: "healthy", effectiveLevel: "healthy", statusExpected: false,
            activeExpected: false,
            active: { active: null, effectiveLevel: "err", timedOut: true },
          },
        ],
        services: [],
      },
      structure,
    );
    expect(maps.byDeviceNetwork.size).toBe(0);
  });

  it("never shows a timed-out entry's alarms", () => {
    const maps = statusBubbleMaps(
      {
        timeoutSeconds: 300,
        devices: [{ id: 1, level: "healthy", effectiveLevel: "healthy" }],
        services: [
          // Timed out after reporting a warning alarm.
          {
            id: 5,
            deviceId: 1,
            level: "warning",
            effectiveLevel: "err",
            timedOut: true,
            properties: {
              CPU: { type: "int", value: 92, alarm: { level: "warning", message: "熱い" } },
            },
            monitorEnabled: true,
          },
          // Timed out after reporting an err alarm: stays red,
          // text dropped.
          {
            id: 6,
            deviceId: 1,
            level: "err",
            effectiveLevel: "err",
            timedOut: true,
            properties: {
              CPU: { type: "int", value: 99, alarm: { level: "err", message: "落ちた" } },
            },
            monitorEnabled: true,
          },
        ],
      },
      structure,
    );
    expect(maps.byService.get("5")).toEqual({
      kind: "timeout",
      level: "err",
    });
    expect(maps.byService.get("6")).toEqual({
      kind: "alert",
      level: "err",
    });
  });

  it("formats structured property values by type", async () => {
    const { formatStatusProperty, formatDuration } = await import(
      "../src/portal/statusPresentation"
    );
    expect(formatStatusProperty({ type: "int", value: 28, unit: "%" })).toEqual(
      { text: "28 %" },
    );
    expect(formatStatusProperty({ type: "double", value: 0.42 })).toEqual({
      text: "0.42",
    });
    const range = formatStatusProperty({
      type: "range-int",
      current: 10,
      max: 128,
      unit: "GB",
    });
    expect(range.text).toBe("10 / 128 GB");
    expect(range.ratio).toBeCloseTo(10 / 128);
    expect(
      formatStatusProperty({ type: "duration", seconds: 1_123_200 }).text,
    ).toBe("13日");
    expect(
      formatStatusProperty({
        type: "string",
        value: "Debian GNU/Linux 12",
      }),
    ).toEqual({ text: "Debian GNU/Linux 12", icon: undefined });
    expect(
      formatStatusProperty({
        type: "string",
        value: "Debian GNU/Linux 12",
        icon: "iconify:simple-icons:debian",
      }),
    ).toEqual({
      text: "Debian GNU/Linux 12",
      icon: "iconify:simple-icons:debian",
      wrap: undefined,
    });
    expect(
      formatStatusProperty({
        type: "long-string",
        value: "QEMU Virtual CPU version 2.5+",
      }),
    ).toEqual({
      text: "QEMU Virtual CPU version 2.5+",
      icon: undefined,
      wrap: true,
    });
    // A file renders as its name alone — the content never
    // reaches a one-line rendering (it is not in the report
    // at all: the path is a callback reference).
    expect(
      formatStatusProperty({
        type: "file",
        name: "messages",
        path: "/file/1/var/log/messages",
      }),
    ).toEqual({ text: "messages" });
    const now = Date.parse("2026-12-05T00:00:00+09:00");
    const stamp = formatStatusProperty(
      { type: "timestamp", value: new Date(now - 3 * 3_600_000).toISOString() },
      now,
    );
    expect(stamp.text).toContain("3時間前");
    expect(formatDuration(45)).toBe("45秒");
    expect(formatDuration(3_600)).toBe("1時間");
  });

  it("picks the card keys from the important flags, in report order", async () => {
    const { importantPropertyKeys } = await import(
      "../src/portal/statusPresentation"
    );
    expect(importantPropertyKeys(undefined)).toEqual([]);
    expect(
      importantPropertyKeys({
        CPU: { type: "double", value: 1, important: true },
        OS: { type: "string", value: "Debian" },
        Memory: { type: "double", value: 2, important: true },
        Fans: { type: "map", items: {}, important: false },
      }),
    ).toEqual(["CPU", "Memory"]);
  });

  it("expands map properties into labelled rows", async () => {
    const { statusPropertyRows } = await import(
      "../src/portal/statusPresentation"
    );
    const rows = statusPropertyRows({
      type: "map",
      items: {
        sda: { type: "range-int", current: 20, max: 240, unit: "GB" },
        sdb: { type: "range-int", current: 310, max: 400, unit: "GB" },
      },
    });
    expect(rows.map((row) => row.label)).toEqual(["sda", "sdb"]);
    expect(rows[0].text).toBe("20 / 240 GB");
    expect(rows[1].ratio).toBeCloseTo(310 / 400);
    // Arrays expand into unlabelled rows in order, duplicates kept.
    const listRows = statusPropertyRows({
      type: "array",
      value: [
        { type: "string", value: "USB Flash Drive" },
        { type: "string", value: "USB Flash Drive" },
      ],
    });
    expect(listRows.map((row) => row.label)).toEqual([undefined, undefined]);
    expect(listRows.map((row) => row.text)).toEqual([
      "USB Flash Drive",
      "USB Flash Drive",
    ]);
    // Scalars stay a single unlabelled row.
    expect(statusPropertyRows({ type: "int", value: 3 })).toEqual([
      { text: "3" },
    ]);
  });

  it("skips unmonitored services entirely", () => {
    const maps = statusBubbleMaps(
      {
        timeoutSeconds: 300,
        devices: [{ id: 1, level: "healthy", effectiveLevel: "healthy" }],
        services: [
          {
            id: 5,
            deviceId: 1,
            level: "err",
            effectiveLevel: "err",
            monitorEnabled: false,
          },
        ],
      },
      structure,
    );
    expect(maps.byService.has("5")).toBe(false);
    expect(maps.byDeviceNetwork.size).toBe(0);
  });
});
