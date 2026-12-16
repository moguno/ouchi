import type { Context, Hono } from "hono";
import type { PortalDatabase } from "../db";
import { invalid, jsonBody, parseId } from "../http";
import {
  statusFileDeviceIssue,
  statusPropertyIssue,
  worstStatusLevel,
  type StatusProperties,
  type StatusReport,
  type StatusStore,
} from "../status";
import type {
  PortalProperties,
  ValidationIssue,
} from "../../src/portal/types";
import { validatePropertiesPayload } from "../../src/portal/validation";

export interface MonitoringRouteDeps {
  database: PortalDatabase;
  statusStore: StatusStore;
}

// Monitoring routes (split out of server/app.ts, 2026-12-09):
// status / report / monitoring PUTs from external checkers, the
// targets list they pull, and the aggregated status read.
// Behaviour is unchanged; the handlers moved as-is.
export function registerMonitoringRoutes(
  app: Hono,
  { database, statusStore }: MonitoringRouteDeps,
) {
  // ---- Runtime status (external monitors report, portal reads) ----
  // Status is runtime-only state: it is kept in the StatusStore's
  // memory, never written to the ledger DB or the YAML export.
  const statusReportIssues = (input: unknown): ValidationIssue[] => {
    if (typeof input !== "object" || input === null) {
      return [{ path: "description", message: "ステータスを指定してください" }];
    }
    const value = input as {
      description?: unknown;
      properties?: unknown;
      pluginId?: unknown;
    };
    const issues: ValidationIssue[] = [];
    // Reporting payloads are strict (2026-12-08 API governance):
    // unknown top-level fields are rejected, as in the attribute
    // report and the active payload. Since the 2026-12-10 alarm
    // redesign the body is facts only — description and
    // properties; severity rides on the properties' alarms, so
    // the body's old level / message fields are rejected here
    // like any other unknown field.
    for (const key of Object.keys(value)) {
      if (!["description", "properties", "pluginId"].includes(key)) {
        issues.push({
          path: key,
          message: `ステータス報告に ${key} は含められません`,
        });
      }
    }
    if (
      typeof value.description !== "string" ||
      value.description.trim() === ""
    ) {
      issues.push({
        path: "description",
        message: "説明（description）は必須です",
      });
    }
    // A reporting plugin names itself so the portal can call
    // back for the report's file contents; the id must be a
    // registered plugin's.
    if (value.pluginId !== undefined) {
      if (
        typeof value.pluginId !== "number" ||
        !Number.isInteger(value.pluginId) ||
        value.pluginId < 1 ||
        !database.getPlugin(value.pluginId)
      ) {
        issues.push({
          path: "pluginId",
          message: "pluginId は登録済みプラグインのIDで指定してください",
        });
      }
    }
    if (Object.hasOwn(value, "properties") && value.properties !== undefined) {
      // Status properties are structured metric values (2026-12-05),
      // not the ledger's free-form string properties.
      if (
        typeof value.properties !== "object" ||
        value.properties === null ||
        Array.isArray(value.properties)
      ) {
        issues.push({
          path: "properties",
          message: "プロパティはオブジェクトで指定してください",
        });
      } else {
        for (const [key, propertyValue] of Object.entries(value.properties)) {
          const issue = statusPropertyIssue(propertyValue);
          if (issue) {
            issues.push({ path: `properties.${key}`, message: issue });
          }
        }
      }
    }
    return issues;
  };

  const putStatus = async (
    context: Context,
    kind: "devices" | "services",
  ) => {
    const id = parseId(context.req.param("id") ?? "");
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const exists =
      kind === "devices"
        ? database.getDevice(id)
        : database.getService(id);
    if (!exists) {
      return context.json(
        {
          error:
            kind === "devices"
              ? "デバイスが見つかりません"
              : "サービスが見つかりません",
        },
        404,
      );
    }
    const input = await jsonBody(context);
    const issues = statusReportIssues(input);
    // File values are callback references: their paths must
    // name the reported device itself (for a service, the
    // device it sits on) — a reporter never points at another
    // device's files.
    const report = input as StatusReport;
    if (issues.length === 0 && report.properties) {
      const fileDeviceId =
        kind === "devices"
          ? id
          : (database
              .listDevices()
              .find((device) =>
                (device.interfaces ?? []).some(
                  (iface) =>
                    iface.id ===
                    (exists as { interfaceId: number }).interfaceId,
                ),
              )?.id ?? null);
      if (fileDeviceId !== null) {
        const fileIssue = statusFileDeviceIssue(
          report.properties,
          fileDeviceId,
        );
        if (fileIssue) {
          issues.push({ path: "properties", message: fileIssue });
        }
      }
    }
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    const view =
      kind === "devices"
        ? statusStore.reportDevice(id, report)
        : statusStore.reportService(id, report);
    return context.json({ id, ...view });
  };

  app.put("/api/devices/:id/status", (context) =>
    putStatus(context, "devices"),
  );
  app.put("/api/services/:id/status", (context) =>
    putStatus(context, "services"),
  );

  // Device spec reports (2026-12-06 as the spec endpoint,
  // unified behind a category field on 2026-12-07, split back
  // into per-resource endpoints on 2026-12-10 — user decision):
  // near-static facts live apart from the status — capability
  // and naming facts (the former identity folded in). The
  // payload is properties only — the status fields are rejected
  // so the two never mix in one report, mirroring how the
  // active payload rejects properties. (The /file resource of
  // the same split was retired the same day: file contents are
  // fetched from the reporting plugin by callback instead, and
  // the references ride the status properties.)
  const attributeReportIssues = (input: unknown): ValidationIssue[] => {
    if (typeof input !== "object" || input === null) {
      return [
        {
          path: "properties",
          message: "属性レポート（properties）を指定してください",
        },
      ];
    }
    const value = input as Record<string, unknown>;
    const issues: ValidationIssue[] = [];
    for (const field of ["level", "description", "message"] as const) {
      if (Object.hasOwn(value, field) && value[field] !== undefined) {
        issues.push({
          path: field,
          message: `属性レポートに ${field} は含められません`,
        });
      }
    }
    for (const key of Object.keys(value)) {
      if (
        !["properties", "level", "description", "message"].includes(key)
      ) {
        issues.push({
          path: key,
          message: `属性レポートに ${key} は含められません`,
        });
      }
    }
    if (
      !Object.hasOwn(value, "properties") ||
      value.properties === undefined
    ) {
      issues.push({
        path: "properties",
        message: "プロパティ（properties）は必須です",
      });
    } else if (
      typeof value.properties !== "object" ||
      value.properties === null ||
      Array.isArray(value.properties)
    ) {
      issues.push({
        path: "properties",
        message: "プロパティはオブジェクトで指定してください",
      });
    } else {
      for (const [key, propertyValue] of Object.entries(
        value.properties,
      )) {
        const issue = statusPropertyIssue(propertyValue);
        if (issue) {
          issues.push({ path: `properties.${key}`, message: issue });
        }
      }
    }
    return issues;
  };

  app.put("/api/devices/:id/spec", async (context) => {
    const id = parseId(context.req.param("id") ?? "");
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    if (!database.getDevice(id)) {
      return context.json({ error: "デバイスが見つかりません" }, 404);
    }
    const input = await jsonBody(context);
    const issues = attributeReportIssues(input);
    if (issues.length === 0) {
      const { properties } = input as { properties: StatusProperties };
      const fileIssue = statusFileDeviceIssue(properties, id);
      if (fileIssue) {
        issues.push({ path: "properties", message: fileIssue });
      }
    }
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    const { properties } = input as { properties: StatusProperties };
    const view = statusStore.reportSpec(id, properties);
    return context.json({ id, ...view });
  });

  // Reachability ("active") payloads (2026-12-05 payload
  // separation, per-interface then; per-device and simplified
  // to a plain boolean on 2026-12-10 — user decision): the
  // sender states only whether the device answered, plus an
  // optional bubble message. Levels and descriptions belong to
  // the device status and are rejected here, as are properties,
  // so the two channels never mix in one entry.
  const activeReportIssues = (input: unknown): ValidationIssue[] => {
    if (typeof input !== "object" || input === null) {
      return [{ path: "active", message: "到達確認を指定してください" }];
    }
    const value = input as Record<string, unknown>;
    const issues: ValidationIssue[] = [];
    for (const key of Object.keys(value)) {
      if (!["active", "message"].includes(key)) {
        issues.push({
          path: key,
          message: `到達確認ペイロードに ${key} は含められません`,
        });
      }
    }
    if (typeof value.active !== "boolean") {
      issues.push({
        path: "active",
        message: "到達可否（active）は真偽値で指定してください",
      });
    }
    if (
      Object.hasOwn(value, "message") &&
      value.message !== undefined &&
      (typeof value.message !== "string" || value.message.length > 100)
    ) {
      issues.push({
        path: "message",
        message: "吹き出し文（message）は100文字以内の文字列で指定してください",
      });
    }
    return issues;
  };

  // Device reachability reports ("active", 2026-12-10): one per
  // device, replacing the per-interface monitoring reports —
  // per-interface liveness is not supported (user premise). The
  // channel is separate from the device status on purpose:
  // reachability must be reportable exactly when the status
  // could not be collected, and the status's wholesale replace
  // would otherwise eat or resurrect its properties.
  app.put("/api/devices/:id/active", async (context) => {
    const id = parseId(context.req.param("id") ?? "");
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    if (!database.getDevice(id)) {
      return context.json({ error: "デバイスが見つかりません" }, 404);
    }
    const input = await jsonBody(context);
    const issues = activeReportIssues(input);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    const { active, message } = input as {
      active: boolean;
      message?: string;
    };
    const view = statusStore.reportActive(id, { active, message });
    return context.json({ id, ...view });
  });

  // Monitoring targets for external checkers (2026-12-05 design,
  // reachability made device-level and the /file template
  // retired on 2026-12-10 — contract v4):
  // monitoring (reachability) and information retrieval are
  // separate concerns. Reachability targets are the devices
  // themselves (one address each: the management interface's
  // when designated, else the first addressed interface),
  // service targets carry their probe URL, and info targets are
  // the devices with an management interface configured.
  // Checkers pull this list and report back through the report
  // PUTs; severity judgements are the checker's responsibility.
  app.get("/api/monitoring/targets", (context) => {
    const settings = database.getSettings();
    const devices = database.listDevices();
    const services = database.listServices();
    const deviceName = (device: (typeof devices)[number]) =>
      device.petname || device.hostname;
    const deviceIdByInterface = new Map<number, number>();
    for (const device of devices) {
      for (const iface of device.interfaces ?? []) {
        deviceIdByInterface.set(iface.id, device.id);
      }
    }
    return context.json({
      version: 4,
      timeoutSeconds: settings.statusTimeoutSeconds ?? 300,
      report: {
        deviceActive: "PUT /api/devices/{id}/active",
        deviceStatus: "PUT /api/devices/{id}/status",
        deviceSpec: "PUT /api/devices/{id}/spec",
        serviceStatus: "PUT /api/services/{id}/status",
      },
      // A device whose monitoring switch is off takes no part:
      // it appears in none of the three target lists below.
      reachability: devices.flatMap((device) => {
        if (!device.monitorEnabled) {
          return [];
        }
        const addressed = (device.interfaces ?? []).filter(
          (iface) => iface.ip,
        );
        if (addressed.length === 0) {
          return [];
        }
        const chosen =
          addressed.find(
            (iface) => iface.id === device.managementInterfaceId,
          ) ?? addressed[0];
        return [
          {
            deviceId: device.id,
            deviceName: deviceName(device),
            interfaceId: chosen.id,
            interfaceName: chosen.name,
            ip: chosen.ip,
          },
        ];
      }),
      services: services
        .filter(
          (service) =>
            service.monitorEnabled &&
            (devices.find(
              (device) =>
                device.id ===
                deviceIdByInterface.get(service.interfaceId),
            )?.monitorEnabled ?? true),
        )
        .flatMap((service) => {
          const url = service.monitorUrl ?? service.url;
          return url
            ? [
                {
                  id: service.id,
                  name: service.petname,
                  deviceId:
                    deviceIdByInterface.get(service.interfaceId) ?? null,
                  url,
                },
              ]
            : [];
        }),
      // Information retrieval: ouchi hands over the IP address of
      // the device's designated interface — and, when the device
      // designates one, its SSH port (2026-12-09), since reaching
      // the box over SSH is how checkers fetch. How the checker
      // fetches the metrics from that address is its own business.
      // The device's SSH *user* does not ride along: that is the
      // login user for interactive connections, while checkers
      // connect with their own monitoring account.
      // Jump route resolution (2026-12-16): follow jumpDeviceId
      // from the device; the route is in connection order (the
      // first hop to connect to comes first), so A via B via C
      // resolves to [C, B]. Each hop's address follows the
      // reachability rule (management interface's IP when
      // designated, else the first addressed interface), and a
      // hop device need not itself qualify for the info list.
      // If any hop has no address, the whole route is omitted
      // rather than handing over a partial path.
      info: devices.flatMap((device) => {
        if (!device.monitorEnabled) {
          return [];
        }
        if (device.managementInterfaceId === null) {
          return [];
        }
        const iface = (device.interfaces ?? []).find(
          (item) => item.id === device.managementInterfaceId,
        );
        if (!iface || !iface.ip) {
          return [];
        }
        const jumpRoute = (() => {
          if (device.jumpDeviceId === null) {
            return undefined;
          }
          const byId = new Map(devices.map((item) => [item.id, item]));
          const chain: typeof devices = [];
          const seen = new Set<number>([device.id]);
          let current = byId.get(device.jumpDeviceId);
          while (current) {
            if (seen.has(current.id)) {
              return undefined;
            }
            seen.add(current.id);
            chain.push(current);
            current =
              current.jumpDeviceId === null
                ? undefined
                : byId.get(current.jumpDeviceId);
          }
          const hops = chain.reverse().map((hop) => {
            const addressed = (hop.interfaces ?? []).filter(
              (item) => item.ip,
            );
            const chosen =
              addressed.find(
                (item) => item.id === hop.managementInterfaceId,
              ) ?? addressed[0];
            return chosen?.ip
              ? {
                  deviceId: hop.id,
                  deviceName: deviceName(hop),
                  ip: chosen.ip,
                  ...(hop.sshPort ? { sshPort: hop.sshPort } : {}),
                }
              : null;
          });
          return hops.every((hop) => hop !== null)
            ? (hops as NonNullable<(typeof hops)[number]>[])
            : undefined;
        })();
        return [
          {
            deviceId: device.id,
            deviceName: deviceName(device),
            interfaceId: iface.id,
            interfaceName: iface.name,
            ip: iface.ip,
            ...(device.sshPort ? { sshPort: device.sshPort } : {}),
            ...(jumpRoute ? { jumpRoute } : {}),
          },
        ];
      }),
    });
  });

  app.get("/api/status", (context) => {
    const timeoutSeconds =
      database.getSettings().statusTimeoutSeconds ?? 300;
    const timeoutMs = timeoutSeconds * 1000;
    const devices = database.listDevices();
    const services = database.listServices();
    // Services reach their device through the interface they sit on.
    const deviceIdByInterface = new Map<number, number>();
    for (const device of devices) {
      for (const iface of device.interfaces ?? []) {
        deviceIdByInterface.set(iface.id, device.id);
      }
    }
    const deviceById = new Map(devices.map((device) => [device.id, device]));
    const serviceViews = services.map((service) => {
      const view = statusStore.serviceView(service.id, timeoutMs);
      // Unmonitored services take no part in the status feature: no
      // timeout judgement (and the aggregation below skips them).
      // A service on a device whose monitoring switch is off takes
      // no part either; its monitorEnabled reads as the effective
      // (folded) value.
      const owner = deviceById.get(
        deviceIdByInterface.get(service.interfaceId) ?? -1,
      );
      const monitored =
        service.monitorEnabled && (owner?.monitorEnabled ?? true);
      return {
        id: service.id,
        deviceId: deviceIdByInterface.get(service.interfaceId) ?? null,
        monitorEnabled: monitored,
        ...(monitored
          ? view
          : { ...view, timedOut: false, effectiveLevel: view.level }),
      };
    });
    const deviceViews = devices.map((device) => {
      const own = statusStore.deviceView(device.id, timeoutMs);
      const active = statusStore.activeView(device.id, timeoutMs);
      // A device status is only expected (and only takes part in
      // the judgement) when an management interface is
      // configured for the device (2026-12-05 separation).
      const statusExpected =
        device.monitorEnabled && device.managementInterfaceId !== null;
      // Reachability is expected from every monitored device
      // that has an addressed interface to check against.
      const activeExpected =
        device.monitorEnabled &&
        (device.interfaces ?? []).some((iface) => iface.ip);
      // Aggregation for display (2026-12-10): the device's
      // summary level is the worst of its two channels — the
      // status's effective level (derived from its properties'
      // alarms, err on timeout) and the reachability's (err
      // when unreachable or timed out). Which source the
      // portal's bubble leads with is a presentation order
      // (timeouts, then reachability, then alarms); the summary
      // level itself is a plain worst-of. Services never
      // aggregate into their device.
      const aggregated = worstStatusLevel([
        statusExpected ? own.effectiveLevel : null,
        activeExpected ? active.effectiveLevel : null,
      ]);
      return {
        id: device.id,
        ...own,
        // A monitoring-off device is never judged: no timeout,
        // and its last reported level stays a plain fact.
        ...(device.monitorEnabled
          ? {}
          : { timedOut: false, effectiveLevel: own.level }),
        monitorEnabled: device.monitorEnabled,
        statusExpected,
        // The reachability view rides along, de-judged for
        // monitoring-off devices like the status itself: no
        // timeout, and the level is the plain reported fact
        // (unreachable reads err, reachable healthy).
        active: device.monitorEnabled
          ? active
          : {
              ...active,
              timedOut: false,
              effectiveLevel:
                active.active === null
                  ? null
                  : active.active
                    ? "healthy"
                    : "err",
            },
        activeExpected,
        aggregatedLevel: aggregated,
        // The device spec rides along for the detail popup;
        // cards and judgements never read it.
        spec: statusStore.specView(device.id),
      };
    });
    return context.json({
      timeoutSeconds,
      devices: deviceViews,
      services: serviceViews,
    });
  });
}
