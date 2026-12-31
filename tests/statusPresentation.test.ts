import { describe, expect, it } from "vitest";
import {
  cardPropertyKeys,
  displaySlug,
  formatStatusProperty,
  isFilePropertyValue,
  resolveDisplayModes,
  statusAlarms,
  statusBubbleKind,
  statusBubbleMaps,
  statusBubbleStructure,
  statusPropertyRows,
  visibleStatusLevel,
  type StatusDisplayContext,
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

  it("classifies file properties for the popup's file section", () => {
    const file = {
      type: "file",
      name: "hosts",
      path: "/file/3/etc/hosts",
    } as const;
    const log = {
      type: "logfile",
      name: "messages",
      path: "/log/3/var/log/messages",
    } as const;
    expect(isFilePropertyValue(file)).toBe(true);
    expect(isFilePropertyValue(log)).toBe(true);
    expect(isFilePropertyValue({ type: "array", value: [file, log] })).toBe(
      true,
    );
    // A mixed or empty array stays a generic resource row.
    expect(
      isFilePropertyValue({
        type: "array",
        value: [file, { type: "short-string", value: "x" }],
      }),
    ).toBe(false);
    expect(isFilePropertyValue({ type: "array", value: [] })).toBe(false);
    expect(isFilePropertyValue({ type: "short-string", value: "x" })).toBe(false);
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

  it("keeps reachability and status alarms as independent items", () => {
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
    // Device 1: the active NG and the status alarm coexist as
    // independent items on every card; neither masks the other.
    const expected1 = {
      kind: "alert",
      message: "ping 応答なし",
      level: "err",
      items: [
        { kind: "alert", message: "ping 応答なし", level: "err" },
        {
          kind: "alert",
          alarms: [{ key: "Disks", level: "err", message: "ディスク満杯" }],
          level: "err",
        },
      ],
    };
    expect(maps.byDeviceNetwork.get("1:net-a")).toEqual(expected1);
    expect(maps.byDeviceNetwork.get("1:net-b")).toEqual(expected1);
    // Device 2: the active timeout with its fixed wording.
    expect(maps.byDeviceNetwork.get("2:net-a")).toEqual({
      kind: "timeout",
      label: "到達ステータス不明",
      items: [{ kind: "timeout", label: "到達ステータス不明" }],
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
    const timedOutExpected = {
      kind: "timeout",
      label: "ステータス取得できません",
      items: [{ kind: "timeout", label: "ステータス取得できません" }],
    };
    expect(timedOut.byDeviceNetwork.get("1:net-a")).toEqual(timedOutExpected);
    expect(timedOut.byDeviceNetwork.get("1:net-b")).toEqual(timedOutExpected);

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
      items: [
        {
          kind: "alert",
          alarms: [
            { key: "Disks", level: "err", message: "Disk 98%" },
            { key: "CPU", level: "warning", message: "CPU 99%" },
          ],
          level: "err",
        },
      ],
    };
    expect(ng.byDeviceNetwork.get("1:net-a")).toEqual(expected);
    expect(ng.byDeviceNetwork.get("1:net-b")).toEqual(expected);
  });

  it("a device status timeout and an active NG coexist", () => {
    // Independent items (2026-12-28): the red reachability
    // message and the purple status-unavailable label cycle;
    // stale alarms themselves never appear.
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
      kind: "alert",
      message: "到達不可",
      level: "err",
      items: [
        { kind: "alert", message: "到達不可", level: "err" },
        { kind: "timeout", label: "ステータス取得できません" },
      ],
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
        type: "short-string",
        value: "Debian GNU/Linux 12",
      }),
    ).toEqual({ text: "Debian GNU/Linux 12", icon: undefined });
    expect(
      formatStatusProperty({
        type: "short-string",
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
        OS: { type: "short-string", value: "Debian" },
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
        { type: "short-string", value: "USB Flash Drive" },
        { type: "short-string", value: "USB Flash Drive" },
      ],
    });
    expect(listRows.map((row) => row.label)).toEqual([undefined, undefined]);
    expect(listRows.map((row) => row.text)).toEqual([
      "USB Flash Drive",
      "USB Flash Drive",
    ]);
    // short-array stays one inline row, comma-separated.
    expect(
      statusPropertyRows({
        type: "short-array",
        value: [
          { type: "short-string", value: "22" },
          { type: "short-string", value: "80" },
        ],
      }),
    ).toEqual([{ text: "22, 80" }]);
    // range-map expands into labelled rows carrying each
    // element's ratio and alarm level (2026-12-13).
    const rangeRows = statusPropertyRows({
      type: "range-map-int",
      value: [
        { label: "/", current: 49, max: 94, unit: "GB" },
        {
          label: "/data",
          current: 182,
          max: 200,
          unit: "GB",
          alarm: { level: "warning", message: "/data 91%" },
        },
      ],
    });
    expect(rangeRows.map((row) => row.label)).toEqual(["/", "/data"]);
    expect(rangeRows[0].text).toBe("49 / 94 GB");
    expect(rangeRows[1].ratio).toBeCloseTo(182 / 200);
    expect(rangeRows[1].alarmLevel).toBe("warning");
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

describe("display.* three-mode resolution (2026-12-13)", () => {
  const plugin = {
    id: 7,
    name: "pochi",
    propertySchema: {
      projects: [
        { name: "display.cpu", default: "important" },
        { name: "display.memory", default: "important" },
        { name: "display.temp", default: "normal" },
      ],
    },
  };
  const entry = {
    reporter: { pluginId: 7, port: 8091 },
    properties: {
      CPU: { type: "int" as const, value: 10, important: true },
      Memory: { type: "int" as const, value: 50 },
      Temp: {
        type: "int" as const,
        value: 95,
        alarm: { level: "err", message: "熱い" },
      },
      Uptime: { type: "duration" as const, seconds: 60 },
    },
  };

  it("slugs keys: lowercase, non-alphanumerics to one dash, trimmed", () => {
    expect(displaySlug("CPU")).toBe("cpu");
    expect(displaySlug("Package id 0")).toBe("package-id-0");
    expect(displaySlug("  Load (1m) ")).toBe("load-1m");
    expect(displaySlug("温度")).toBe("");
  });

  it("resolves instruction > schema default > important flag > normal", () => {
    const display: StatusDisplayContext = {
      plugins: [plugin],
      instructionProperties: { "pochi.display.cpu": "hidden" },
    };
    const modes = resolveDisplayModes(entry, display);
    expect(modes.get("CPU")).toBe("hidden"); // instruction wins
    expect(modes.get("Memory")).toBe("important"); // schema default
    expect(modes.get("Temp")).toBe("normal"); // schema default
    expect(modes.get("Uptime")).toBe("normal"); // undeclared, no flag
    expect(cardPropertyKeys(entry.properties, modes)).toEqual([
      "Memory",
    ]);
  });

  it("falls back to the important flag without declarations", () => {
    const modes = resolveDisplayModes(entry, {
      plugins: [{ id: 7, name: "pochi", propertySchema: {} }],
      instructionProperties: { "pochi.display.cpu": "hidden" },
    });
    expect(modes.get("CPU")).toBe("important");
    expect(modes.get("Memory")).toBe("normal");
    // No context at all: same flag behaviour.
    expect(resolveDisplayModes(entry).get("CPU")).toBe("important");
    // A reporter that is not a registered plugin: flag too.
    expect(
      resolveDisplayModes(
        { ...entry, reporter: { pluginId: 99, port: null } },
        { plugins: [plugin], instructionProperties: {} },
      ).get("CPU"),
    ).toBe("important");
  });

  it("ignores invalid stored values and falls through", () => {
    const modes = resolveDisplayModes(entry, {
      plugins: [plugin],
      instructionProperties: { "pochi.display.cpu": "loud" },
    });
    expect(modes.get("CPU")).toBe("important"); // schema default
  });

  it("first declaration wins on a slug collision", () => {
    const modes = resolveDisplayModes(entry, {
      plugins: [
        {
          id: 7,
          name: "pochi",
          propertySchema: {
            projects: [
              { name: "display.CPU", default: "hidden" },
              { name: "display.cpu", default: "important" },
            ],
          },
        },
      ],
      instructionProperties: {},
    });
    expect(modes.get("CPU")).toBe("hidden");
  });

  it("hidden alarms leave the bubble, aggregate and alarm list", () => {
    const display: StatusDisplayContext = {
      plugins: [plugin],
      instructionProperties: { "pochi.display.temp": "hidden" },
    };
    const modes = resolveDisplayModes(entry, display);
    expect(statusAlarms(entry, modes)).toEqual([]);
    expect(
      visibleStatusLevel({ level: "err", properties: entry.properties }, modes),
    ).toBe("healthy");
    const structure = statusBubbleStructure({
      interfaces: [{ id: 11, deviceId: 1, networkKey: "net-a" }],
    });
    const maps = statusBubbleMaps(
      {
        timeoutSeconds: 300,
        devices: [
          {
            id: 1,
            level: "err",
            effectiveLevel: "err",
            statusExpected: true,
            ...entry,
          },
        ],
        services: [],
      },
      structure,
      display,
    );
    expect(maps.byDeviceNetwork.size).toBe(0);
    // Without the hidden setting the same report bubbles red.
    const loud = statusBubbleMaps(
      {
        timeoutSeconds: 300,
        devices: [
          {
            id: 1,
            level: "err",
            effectiveLevel: "err",
            statusExpected: true,
            ...entry,
          },
        ],
        services: [],
      },
      structure,
      { plugins: [plugin], instructionProperties: {} },
    );
    expect(loud.byDeviceNetwork.get("1:net-a")).toEqual({
      kind: "alert",
      alarms: [{ key: "Temp", level: "err", message: "熱い" }],
      level: "err",
      items: [
        {
          kind: "alert",
          alarms: [{ key: "Temp", level: "err", message: "熱い" }],
          level: "err",
        },
      ],
    });
  });
});

describe("array element alarms (2026-12-14)", () => {
  it("the worst element alarm speaks for the key", () => {
    const entry = {
      properties: {
        Fans: {
          type: "array" as const,
          value: [
            {
              type: "int" as const,
              value: 0,
              alarm: { level: "warning", message: "fan1 低速" },
            },
            {
              type: "int" as const,
              value: 0,
              alarm: { level: "err", message: "fan2 停止" },
            },
          ],
        },
        USB: {
          type: "array" as const,
          alarm: { level: "crit", message: "hot" },
          value: [
            {
              type: "short-string" as const,
              value: "hub",
              alarm: { level: "warning" },
            },
          ],
        },
      },
    };
    expect(statusAlarms(entry)).toEqual([
      { key: "Fans", level: "err", message: "fan2 停止" },
      { key: "USB", level: "crit", message: "hot" },
    ]);
    // Element rows carry their own alarm level for tinting.
    const rows = statusPropertyRows(entry.properties.Fans);
    expect(rows.map((row) => row.alarmLevel)).toEqual([
      "warning",
      "err",
    ]);
  });
});

describe("range-map element alarms (2026-12-13)", () => {
  it("the worst element alarm speaks for the key", () => {
    const entry = {
      properties: {
        Disks: {
          type: "range-map-int" as const,
          value: [
            {
              label: "/",
              current: 90,
              max: 100,
              alarm: { level: "warning", message: "/ 90%" },
            },
            {
              label: "/data",
              current: 99,
              max: 100,
              alarm: { level: "err", message: "/data 99%" },
            },
          ],
        },
        Cores: {
          type: "range-map-double" as const,
          alarm: { level: "crit", message: "hot" },
          value: [
            {
              label: "cpu0",
              current: 99,
              max: 100,
              alarm: { level: "warning" },
            },
          ],
        },
      },
    };
    expect(statusAlarms(entry)).toEqual([
      { key: "Disks", level: "err", message: "/data 99%" },
      { key: "Cores", level: "crit", message: "hot" },
    ]);
  });
});

describe("map element alarms (2026-12-14)", () => {
  it("the worst item alarm speaks for the key", () => {
    const entry = {
      properties: {
        Temp: {
          type: "map" as const,
          items: {
            cpu: {
              type: "double" as const,
              value: 75,
              alarm: { level: "warning", message: "cpu 75°C" },
            },
            nvme: {
              type: "double" as const,
              value: 82,
              alarm: { level: "err", message: "nvme 82°C" },
            },
          },
        },
        Fans: {
          type: "map" as const,
          alarm: { level: "crit", message: "hot" },
          items: {
            fan1: {
              type: "int" as const,
              value: 1200,
              alarm: { level: "warning" },
            },
          },
        },
      },
    };
    expect(statusAlarms(entry)).toEqual([
      { key: "Temp", level: "err", message: "nvme 82°C" },
      { key: "Fans", level: "crit", message: "hot" },
    ]);
    // Item rows carry their own alarm level for tinting.
    const rows = statusPropertyRows(entry.properties.Temp);
    expect(rows.map((row) => row.alarmLevel)).toEqual([
      "warning",
      "err",
    ]);
  });
});
