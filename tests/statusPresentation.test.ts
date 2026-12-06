import { describe, expect, it } from "vitest";
import {
  statusBubbleKind,
  statusBubbleMaps,
} from "../src/portal/statusPresentation";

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
  it("keys bubble infos by string id and aggregates services into their device", () => {
    const maps = statusBubbleMaps({
      timeoutSeconds: 300,
      devices: [
        { id: 1, level: "healthy", effectiveLevel: "healthy" },
        { id: 2, level: null, effectiveLevel: "err", timedOut: true },
        { id: 3, level: "healthy", effectiveLevel: "healthy" },
      ],
      services: [
        { id: 5, deviceId: 1, level: "warning", effectiveLevel: "warning", message: "熱い", monitorEnabled: true },
        { id: 6, deviceId: 3, level: "warning", effectiveLevel: "err", timedOut: true, monitorEnabled: true },
      ],
    });
    // The driving entry's message travels with the device bubble.
    expect(maps.byDevice.get("1")).toEqual({ kind: "warning", message: "熱い" });
    expect(maps.byDevice.get("2")).toEqual({ kind: "timeout", message: undefined });
    // A child's timeout raises the device to timeout (outranks warning).
    expect(maps.byDevice.get("3")).toEqual({ kind: "timeout", message: undefined });
    expect(maps.byService.get("5")).toEqual({ kind: "warning", message: "熱い" });
    expect(maps.byService.get("6")).toEqual({ kind: "timeout", message: undefined });
  });

  it("never shows a timed-out entry's stored message", () => {
    const maps = statusBubbleMaps({
      timeoutSeconds: 300,
      devices: [
        // Timed out after reporting a warning with a message.
        {
          id: 1,
          level: "warning",
          effectiveLevel: "err",
          timedOut: true,
          message: "ディスク90%",
        },
        { id: 2, level: "healthy", effectiveLevel: "healthy" },
        // Timed out after reporting an err: stays red, text dropped.
        {
          id: 3,
          level: "err",
          effectiveLevel: "err",
          timedOut: true,
          message: "落ちた",
        },
      ],
      services: [
        // A child's timeout drives device 2's bubble; its stored
        // message must not travel with it.
        {
          id: 5,
          deviceId: 2,
          level: "warning",
          effectiveLevel: "err",
          timedOut: true,
          message: "熱い",
          monitorEnabled: true,
        },
      ],
    });
    expect(maps.byDevice.get("1")).toEqual({
      kind: "timeout",
      message: undefined,
    });
    expect(maps.byDevice.get("2")).toEqual({
      kind: "timeout",
      message: undefined,
    });
    expect(maps.byDevice.get("3")).toEqual({
      kind: "alert",
      message: undefined,
    });
    expect(maps.byService.get("5")).toEqual({
      kind: "timeout",
      message: undefined,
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
    const now = Date.parse("2026-12-05T00:00:00+09:00");
    const stamp = formatStatusProperty(
      { type: "timestamp", value: new Date(now - 3 * 3_600_000).toISOString() },
      now,
    );
    expect(stamp.text).toContain("3時間前");
    expect(formatDuration(45)).toBe("45秒");
    expect(formatDuration(3_600)).toBe("1時間");
  });

  it("resolves the display profile: unset shows nothing, * expands in place", async () => {
    const { resolveStatusCardKeys } = await import(
      "../src/portal/statusPresentation"
    );
    // Unset profile: nothing is shown, never everything.
    expect(resolveStatusCardKeys([], ["CPU", "OS"])).toEqual([]);
    // "*" alone: every reported key in report order.
    expect(resolveStatusCardKeys([{ key: "*" }], ["CPU", "OS"])).toEqual([
      { key: "CPU" },
      { key: "OS" },
    ]);
    // "*" expands at its position; named keys keep their labels
    // and are not repeated by the expansion.
    expect(
      resolveStatusCardKeys(
        [{ key: "OS", label: "OS名" }, { key: "*" }],
        ["CPU", "OS", "Kernel"],
      ),
    ).toEqual([
      { key: "OS", label: "OS名" },
      { key: "CPU" },
      { key: "Kernel" },
    ]);
    expect(
      resolveStatusCardKeys([{ key: "*" }, { key: "OS" }], ["CPU", "OS"]),
    ).toEqual([{ key: "CPU" }, { key: "OS" }]);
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
    const maps = statusBubbleMaps({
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
    });
    expect(maps.byService.has("5")).toBe(false);
    expect(maps.byDevice.has("1")).toBe(false);
  });
});
