import { Hono, type Context } from "hono";
import type {
  PortalDeviceInput,
  PortalInterfaceInput,
  PortalNetworkInput,
  PortalProjectInput,
  PortalProperties,
  PortalRelationInput,
  PortalRelationNameInput,
  PortalServiceInput,
  ValidationIssue,
} from "../src/portal/types";
import {
  isIpWithinCidr,
  validateDevicePayload,
  validateInterfacePayload,
  validateNetworkPayload,
  validateProjectPayload,
  validateRelationPayload,
  validateRelationNamePayload,
  validatePropertiesPayload,
  validateServicePayload,
  validateSettingsPayload,
} from "../src/portal/validation";
import { PortalDatabase } from "./db";
import {
  isStatusLevel,
  statusPropertyIssue,
  StatusStore,
  worstStatusLevel,
  type StatusProperties,
  type StatusReport,
} from "./status";
import {
  exportLedgerYaml,
  importLedgerYaml,
  LedgerValidationError,
} from "./ledgerTransfer";

function parseId(value: string): number | undefined {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : undefined;
}

async function jsonBody(context: Context): Promise<unknown> {
  try {
    return await context.req.json();
  } catch {
    return undefined;
  }
}

function invalid(issues: ValidationIssue[]) {
  return {
    status: 400 as const,
    body: { issues },
  };
}

function conflict(message: string, details?: Record<string, unknown>) {
  return {
    status: 409 as const,
    body: { error: message, ...details },
  };
}

function databaseConflict(error: unknown): {
  status: 409;
  body: { error: string; detail?: string };
} {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("UNIQUE constraint failed")) {
    return {
      status: 409,
      body: { error: "一意制約に違反しています", detail: message },
    };
  }
  if (message.includes("FOREIGN KEY constraint failed")) {
    return {
      status: 409,
      body: { error: "参照中のデータがあるため変更できません" },
    };
  }
  return {
    status: 409,
    body: { error: "データベース制約により保存できません" },
  };
}

export interface CreateAppOptions {
  /**
   * Upstream Iconify API the /iconify proxy forwards to. Defaults to
   * the public API; the shipped compose setup points it at the
   * self-hosted iconify service instead.
   */
  iconifyApiBase?: string;
  /** In-memory status store. Injectable for tests; the server uses
   * one store per process, created at startup. */
  statusStore?: StatusStore;
}

const DEFAULT_ICONIFY_API_BASE = "https://api.iconify.design";

export function createApp(
  database: PortalDatabase,
  options: CreateAppOptions = {},
) {
  const app = new Hono();
  const iconifyApiBase = (
    options.iconifyApiBase ?? DEFAULT_ICONIFY_API_BASE
  ).replace(/\/+$/, "");
  const statusStore = options.statusStore ?? new StatusStore();

  app.get("/api/health", (context) =>
    context.json({
      ok: true,
      service: "ouchi.local",
    }),
  );

  // Iconify icons are served through the portal origin so the browser
  // never talks to the public API directly: the upstream is the
  // self-hosted API when one is configured, the public API otherwise.
  app.get("/iconify/*", async (context) => {
    const url = new URL(context.req.url);
    const upstream =
      iconifyApiBase + url.pathname.slice("/iconify".length) + url.search;
    try {
      const response = await fetch(upstream, {
        signal: AbortSignal.timeout(10_000),
      });
      const headers: Record<string, string> = {};
      const contentType = response.headers.get("content-type");
      if (contentType) {
        headers["Content-Type"] = contentType;
      }
      const cacheControl = response.headers.get("cache-control");
      if (cacheControl) {
        headers["Cache-Control"] = cacheControl;
      }
      return new Response(await response.arrayBuffer(), {
        status: response.status,
        headers,
      });
    } catch {
      return context.json(
        { error: "Iconify API に接続できません" },
        502,
      );
    }
  });

  app.get("/api/portal", (context) =>
    context.json(database.getPortalData()),
  );

  app.get("/api/export", (context) => {
    // Exports are per project: ?project=<id> picks the project,
    // omitted exports the first project.
    const projectParam = context.req.query("project");
    let projectId: number | undefined;
    if (projectParam !== undefined) {
      const parsed = Number(projectParam);
      if (!Number.isInteger(parsed) || !database.getProject(parsed)) {
        return context.json(
          {
            issues: [
              {
                path: "project",
                message: "プロジェクトが存在しません",
              },
            ],
          },
          404,
        );
      }
      projectId = parsed;
    }
    const timestamp = new Date()
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}Z$/, "Z");
    return context.body(
      exportLedgerYaml(database.database, new Date(), projectId),
      200,
      {
      "Content-Type": "application/yaml; charset=utf-8",
      "Content-Disposition":
        `attachment; filename="ouchi-ledger-${timestamp}.yaml"`,
      "Cache-Control": "no-store",
    });
  });

  app.post("/api/import", async (context) => {
    const yaml = await context.req.text();
    try {
      const imported = importLedgerYaml(database.database, yaml);
      return context.json({ ok: true, imported });
    } catch (error) {
      if (error instanceof LedgerValidationError) {
        return context.json({ issues: error.issues }, 400);
      }
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });

  // A well-formed projectId must name an existing project. Malformed
  // values (non-integer etc.) are already flagged by the shared
  // payload validators; this adds the existence check.
  const projectExistenceIssues = (input: unknown): ValidationIssue[] => {
    if (typeof input !== "object" || input === null) {
      return [];
    }
    const projectId = (input as { projectId?: unknown }).projectId;
    if (
      typeof projectId === "number" &&
      Number.isInteger(projectId) &&
      projectId > 0 &&
      !database.getProject(projectId)
    ) {
      return [
        { path: "projectId", message: "プロジェクトが存在しません" },
      ];
    }
    return [];
  };

  app.get("/api/settings", (context) =>
    context.json(database.getSettings()),
  );

  app.get("/api/projects", (context) =>
    context.json(database.listProjects()),
  );

  app.get("/api/projects/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const project = database.getProject(id);
    return project
      ? context.json(project)
      : context.json({ error: "プロジェクトが見つかりません" }, 404);
  });

  const projectIssues = (
    input: unknown,
    editingId?: number,
  ): ValidationIssue[] => {
    const issues = validateProjectPayload(input);
    if (
      issues.length > 0 ||
      typeof input !== "object" ||
      input === null
    ) {
      return issues;
    }
    const value = input as PortalProjectInput;
    const duplicate = database.findProject(value.name);
    if (duplicate && duplicate.id !== editingId) {
      issues.push({
        path: "name",
        message: "同じプロジェクト名が登録されています",
      });
    }
    if (editingId && !database.getProject(editingId)) {
      issues.push({ path: "id", message: "プロジェクトが見つかりません" });
    }
    return issues;
  };

  app.post("/api/projects", async (context) => {
    const input = await jsonBody(context);
    const issues = projectIssues(input);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      return context.json(
        database.createProject(input as PortalProjectInput),
        201,
      );
    } catch (error) {
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.put("/api/projects/:id", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const input = await jsonBody(context);
    const issues = projectIssues(input, id);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      const project = database.updateProject(
        id,
        input as PortalProjectInput,
      );
      return project
        ? context.json(project)
        : context.json({ error: "プロジェクトが見つかりません" }, 404);
    } catch (error) {
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.delete("/api/projects/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    return database.deleteProject(id)
      ? context.json({ ok: true })
      : context.json({ error: "プロジェクトが見つかりません" }, 404);
  });

  app.put("/api/settings", async (context) => {
    const input = await jsonBody(context);
    const issues = validateSettingsPayload(input);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    const settingsInput = input as {
      title: string;
      properties?: PortalProperties;
      statusTimeoutSeconds?: number;
      statusCardKeys?: Array<{ key: string; label?: string }>;
    };
    return context.json(
      database.updateSettings(
        settingsInput.title,
        Object.hasOwn(settingsInput, "properties")
          ? settingsInput.properties
          : undefined,
        Object.hasOwn(settingsInput, "statusTimeoutSeconds")
          ? settingsInput.statusTimeoutSeconds
          : undefined,
        Object.hasOwn(settingsInput, "statusCardKeys")
          ? settingsInput.statusCardKeys
          : undefined,
      ),
    );
  });

  // ---- Runtime status (external monitors report, portal reads) ----
  // Status is runtime-only state: it is kept in the StatusStore's
  // memory, never written to the ledger DB or the YAML export.
  const statusReportIssues = (input: unknown): ValidationIssue[] => {
    if (typeof input !== "object" || input === null) {
      return [{ path: "level", message: "ステータスを指定してください" }];
    }
    const value = input as {
      level?: unknown;
      description?: unknown;
      message?: unknown;
      properties?: unknown;
    };
    const issues: ValidationIssue[] = [];
    if (!isStatusLevel(value.level)) {
      issues.push({
        path: "level",
        message:
          "ステータスは healthy / debug / info / notice / warning / err / crit / alert / emerg のいずれかで指定してください",
      });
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
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    const report = input as StatusReport;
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

  // Device spec reports (2026-12-06): near-static identity
  // properties (OS, kernel, CPU model, …) live apart from the
  // status. The payload is properties only — the status fields
  // are rejected so the two never mix in one report, mirroring
  // how the interface monitoring payload rejects properties.
  const specReportIssues = (input: unknown): ValidationIssue[] => {
    if (typeof input !== "object" || input === null) {
      return [
        { path: "properties", message: "スペックを指定してください" },
      ];
    }
    const value = input as Record<string, unknown>;
    const issues: ValidationIssue[] = [];
    for (const field of ["level", "description", "message"] as const) {
      if (Object.hasOwn(value, field) && value[field] !== undefined) {
        issues.push({
          path: field,
          message: `スペックに ${field} は含められません（デバイスのステータスで報告してください）`,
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
    const issues = specReportIssues(input);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    const properties = (input as { properties: StatusProperties })
      .properties;
    const view = statusStore.reportSpec(id, properties);
    return context.json({ id, ...view });
  });

  // Reachability monitoring reports, one per interface (2026-12-05
  // payload separation). The payload is level / description /
  // message only: properties belong to the device status and are
  // rejected here so the two never mix in one entry.
  const monitoringReportIssues = (input: unknown): ValidationIssue[] => {
    if (typeof input !== "object" || input === null) {
      return [{ path: "level", message: "監視結果を指定してください" }];
    }
    const value = input as {
      level?: unknown;
      description?: unknown;
      message?: unknown;
      properties?: unknown;
    };
    const issues: ValidationIssue[] = [];
    if (!isStatusLevel(value.level)) {
      issues.push({
        path: "level",
        message:
          "ステータスは healthy / debug / info / notice / warning / err / crit / alert / emerg のいずれかで指定してください",
      });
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
    if (Object.hasOwn(value, "properties")) {
      issues.push({
        path: "properties",
        message:
          "監視ペイロードにプロパティは含められません（デバイスのステータスで報告してください）",
      });
    }
    return issues;
  };

  app.put("/api/interfaces/:id/monitoring", async (context) => {
    const id = parseId(context.req.param("id") ?? "");
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    if (!database.getInterface(id)) {
      return context.json(
        { error: "インターフェースが見つかりません" },
        404,
      );
    }
    const input = await jsonBody(context);
    const issues = monitoringReportIssues(input);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    const report = input as StatusReport;
    const view = statusStore.reportInterface(id, {
      ...report,
      properties: {},
    });
    return context.json({ id, ...view });
  });

  // Monitoring targets for external checkers (2026-12-05 design):
  // monitoring (reachability) and information retrieval are separate
  // concerns. Reachability targets are the monitored interfaces,
  // service targets carry their probe URL, and info targets are the
  // devices with an information-retrieval interface configured.
  // Checkers pull this list and report back through the status PUTs;
  // severity judgements are the checker's responsibility.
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
      version: 1,
      timeoutSeconds: settings.statusTimeoutSeconds ?? 300,
      report: {
        interfaceMonitoring: "PUT /api/interfaces/{id}/monitoring",
        deviceStatus: "PUT /api/devices/{id}/status",
        deviceSpec: "PUT /api/devices/{id}/spec",
        serviceStatus: "PUT /api/services/{id}/status",
      },
      reachability: devices.flatMap((device) =>
        (device.interfaces ?? [])
          .filter((iface) => iface.monitorEnabled && iface.ip)
          .map((iface) => ({
            deviceId: device.id,
            deviceName: deviceName(device),
            interfaceId: iface.id,
            interfaceName: iface.name,
            ip: iface.ip,
          })),
      ),
      services: services
        .filter((service) => service.monitorEnabled)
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
      // Information retrieval: ouchi hands over only the IP address
      // of the device's designated interface. How the checker
      // fetches the metrics from that address is its own business.
      info: devices.flatMap((device) => {
        if (device.infoInterfaceId === null) {
          return [];
        }
        const iface = (device.interfaces ?? []).find(
          (item) => item.id === device.infoInterfaceId,
        );
        if (!iface || !iface.ip) {
          return [];
        }
        return [
          {
            deviceId: device.id,
            deviceName: deviceName(device),
            interfaceId: iface.id,
            interfaceName: iface.name,
            ip: iface.ip,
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
    const serviceViews = services.map((service) => {
      const view = statusStore.serviceView(service.id, timeoutMs);
      // Unmonitored services take no part in the status feature: no
      // timeout judgement (and the aggregation below skips them).
      return {
        id: service.id,
        deviceId: deviceIdByInterface.get(service.interfaceId) ?? null,
        monitorEnabled: service.monitorEnabled,
        ...(service.monitorEnabled
          ? view
          : { ...view, timedOut: false, effectiveLevel: view.level }),
      };
    });
    // Reachability monitoring views, one per interface. Unmonitored
    // interfaces take no part: no timeout judgement, no aggregation.
    const interfaceViews = devices.flatMap((device) =>
      (device.interfaces ?? []).map((iface) => {
        const view = statusStore.interfaceView(iface.id, timeoutMs);
        return {
          id: iface.id,
          deviceId: device.id,
          monitorEnabled: iface.monitorEnabled,
          ...(iface.monitorEnabled
            ? view
            : { ...view, timedOut: false, effectiveLevel: view.level }),
        };
      }),
    );
    const deviceViews = devices.map((device) => {
      const own = statusStore.deviceView(device.id, timeoutMs);
      // A device status is only expected (and only takes part in
      // the judgement) when an information-retrieval interface is
      // configured for the device (2026-12-05 separation).
      const statusExpected = device.infoInterfaceId !== null;
      // Aggregation for display: the device's judgement is the worst
      // of its own effective level (when expected), its services'
      // effective levels and its interfaces' reachability.
      const monitoredServiceIds = new Set(
        services
          .filter((service) => service.monitorEnabled)
          .map((service) => service.id),
      );
      const aggregated = worstStatusLevel([
        statusExpected ? own.effectiveLevel : null,
        ...serviceViews
          .filter(
            (view) =>
              view.deviceId === device.id &&
              monitoredServiceIds.has(view.id),
          )
          .map((view) => view.effectiveLevel),
        ...interfaceViews
          .filter(
            (view) => view.deviceId === device.id && view.monitorEnabled,
          )
          .map((view) => view.effectiveLevel),
      ]);
      return {
        id: device.id,
        ...own,
        statusExpected,
        aggregatedLevel: aggregated,
        // The device spec rides along for the future detail view;
        // cards and judgements never read it.
        spec: statusStore.specView(device.id),
      };
    });
    return context.json({
      timeoutSeconds,
      devices: deviceViews,
      services: serviceViews,
      interfaces: interfaceViews,
    });
  });

  app.get("/api/networks", (context) =>
    context.json(database.listNetworks()),
  );

  app.post("/api/networks", async (context) => {
    const input = await jsonBody(context);
    const issues = validateNetworkPayload(input);
    issues.push(...projectExistenceIssues(input));
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      return context.json(
        database.createNetwork(input as PortalNetworkInput),
        201,
      );
    } catch (error) {
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.put("/api/networks/order", async (context) => {
    const input = await jsonBody(context);
    const ids = (input as { ids?: unknown })?.ids;
    if (
      !Array.isArray(ids) ||
      !ids.every(
        (id) => typeof id === "number" && Number.isInteger(id) && id > 0,
      )
    ) {
      return context.json(
        { error: "並び順の指定が不正です" },
        400,
      );
    }
    const networks = database.reorderNetworks(ids as number[]);
    return networks
      ? context.json(networks)
      : context.json(
          { error: "並び順には全ネットワークを指定してください" },
          400,
        );
  });

  app.post("/api/projects/:id/renumber-display-order", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const input = await jsonBody(context);
    const step = (input as { step?: unknown })?.step;
    if (
      typeof step !== "number" ||
      !Number.isInteger(step) ||
      step < 1 ||
      step > 1000
    ) {
      return context.json(
        { error: "間隔は1〜1000の整数で指定してください" },
        400,
      );
    }
    const counts = database.renumberDisplayOrder(id, step);
    return counts
      ? context.json({ step, counts })
      : context.json({ error: "プロジェクトが見つかりません" }, 404);
  });

  app.put("/api/networks/:id", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const input = await jsonBody(context);
    const issues = validateNetworkPayload(input);
    issues.push(...projectExistenceIssues(input));
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      const network = database.updateNetwork(id, input as PortalNetworkInput);
      return network
        ? context.json(network)
        : context.json({ error: "ネットワークが見つかりません" }, 404);
    } catch (error) {
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.delete("/api/networks/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const blockers = database.networkDeletionBlockers(id);
    if (blockers.interfaces > 0) {
      const failure = conflict(
        "紐づくインターフェースが残っているためネットワークを削除できません",
        { blockers },
      );
      return context.json(failure.body, failure.status);
    }
    return database.deleteNetwork(id)
      ? context.json({ ok: true })
      : context.json({ error: "ネットワークが見つかりません" }, 404);
  });

  app.get("/api/devices", (context) =>
    context.json(database.listDevices()),
  );

  app.get("/api/devices/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const device = database.getDevice(id);
    return device
      ? context.json(device)
      : context.json({ error: "デバイスが見つかりません" }, 404);
  });

  app.post("/api/devices", async (context) => {
    const input = await jsonBody(context);
    const issues = validateDevicePayload(input);
    issues.push(...projectExistenceIssues(input));
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      return context.json(
        database.createDevice(input as PortalDeviceInput),
        201,
      );
    } catch (error) {
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.put("/api/devices/:id", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const input = await jsonBody(context);
    const issues = validateDevicePayload(input);
    issues.push(...projectExistenceIssues(input));
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    const existingDevice = database.getDevice(id);
    if (!existingDevice) {
      return context.json({ error: "デバイスが見つかりません" }, 404);
    }
    if (
      (input as PortalDeviceInput).category === "service" &&
      existingDevice.interfaces.some((iface) => iface.ip)
    ) {
      const failure = invalid([
        {
          path: "category",
          message:
            "サービスカテゴリーへ変更する前にインターフェースのIPを空にしてください",
        },
      ]);
      return context.json(failure.body, failure.status);
    }
    try {
      const device = database.updateDevice(id, input as PortalDeviceInput);
      return device
        ? context.json(device)
        : context.json({ error: "デバイスが見つかりません" }, 404);
    } catch (error) {
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.delete("/api/devices/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    return database.deleteDevice(id)
      ? context.json({ ok: true })
      : context.json({ error: "デバイスが見つかりません" }, 404);
  });

  app.get("/api/interfaces", (context) =>
    context.json(database.listInterfaces()),
  );

  const interfaceIssues = (
    input: unknown,
    existingId?: number,
  ): ValidationIssue[] => {
    const issues = validateInterfacePayload(input);
    issues.push(...projectExistenceIssues(input));
    if (issues.length > 0 || typeof input !== "object" || input === null) {
      return issues;
    }
    const value = input as PortalInterfaceInput;
    const device = database.getDevice(value.deviceId);
    if (!device) {
      issues.push({ path: "deviceId", message: "デバイスが存在しません" });
    } else if (
      device.category === "service" &&
      typeof value.ip === "string" &&
      value.ip.trim() !== ""
    ) {
      issues.push({
        path: "ip",
        message: "サービスカテゴリーのインターフェースIPはNULLにしてください",
      });
    }
    if (value.networkId !== null && value.networkId !== undefined) {
      const network = database.getNetwork(value.networkId);
      if (!network) {
        issues.push({
          path: "networkId",
          message: "ネットワークが存在しません",
        });
      } else if (
        network.cidr &&
        value.ip?.trim() &&
        !isIpWithinCidr(value.ip.trim(), network.cidr)
      ) {
        issues.push({
          path: "ip",
          message: `IPは ${network.cidr} の範囲内で入力してください`,
        });
      }
    }
    if (
      existingId &&
      !database.getInterface(existingId)
    ) {
      issues.push({ path: "id", message: "インターフェースが見つかりません" });
    }
    return issues;
  };

  app.post("/api/interfaces", async (context) => {
    const input = await jsonBody(context);
    const issues = interfaceIssues(input);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      return context.json(
        database.createInterface(input as PortalInterfaceInput),
        201,
      );
    } catch (error) {
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.put("/api/interfaces/:id", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const input = await jsonBody(context);
    const issues = interfaceIssues(input, id);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      const iface = database.updateInterface(
        id,
        input as PortalInterfaceInput,
      );
      return iface
        ? context.json(iface)
        : context.json({ error: "インターフェースが見つかりません" }, 404);
    } catch (error) {
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.delete("/api/interfaces/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const serviceCount = database.interfaceServiceCount(id);
    const relationCount = database.interfaceRelationCount(id);
    if (serviceCount > 0 || relationCount > 0) {
      const failure = conflict(
        "サービスや関係が紐づいているためインターフェースを削除できません",
        { blockers: { services: serviceCount, relations: relationCount } },
      );
      return context.json(failure.body, failure.status);
    }
    return database.deleteInterface(id)
      ? context.json({ ok: true })
      : context.json({ error: "インターフェースが見つかりません" }, 404);
  });

  app.get("/api/services", (context) =>
    context.json(database.listServices()),
  );

  app.get("/api/services/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const service = database.getService(id);
    return service
      ? context.json(service)
      : context.json({ error: "サービスが見つかりません" }, 404);
  });


  const serviceIssues = (
    input: unknown,
    existingId?: number,
  ): ValidationIssue[] => {
    const issues = validateServicePayload(input);
    issues.push(...projectExistenceIssues(input));
    if (issues.length > 0 || typeof input !== "object" || input === null) {
      return issues;
    }
    const value = input as PortalServiceInput;
    if (!database.getInterface(value.interfaceId)) {
      issues.push({
        path: "interfaceId",
        message: "インターフェースが見つかりません",
      });
    }
    if (
      existingId &&
      !database.getService(existingId)
    ) {
      issues.push({ path: "id", message: "サービスが見つかりません" });
    }
    return issues;
  };

  app.post("/api/services", async (context) => {
    const input = await jsonBody(context);
    const issues = serviceIssues(input);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      return context.json(
        database.createService(input as PortalServiceInput),
        201,
      );
    } catch (error) {
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.put("/api/services/:id", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const input = await jsonBody(context);
    const issues = serviceIssues(input, id);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      const service = database.updateService(id, input as PortalServiceInput);
      return service
        ? context.json(service)
        : context.json({ error: "サービスが見つかりません" }, 404);
    } catch (error) {
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.delete("/api/services/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    return database.deleteService(id)
      ? context.json({ ok: true })
      : context.json({ error: "サービスが見つかりません" }, 404);
  });

  app.get("/api/relations", (context) =>
    context.json(database.listRelations()),
  );

  app.get("/api/relation-names", (context) =>
    context.json(database.listRelationNames()),
  );

  app.get("/api/relation-names/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const relationName = database.getRelationName(id);
    return relationName
      ? context.json(relationName)
      : context.json({ error: "関係名が見つかりません" }, 404);
  });

  const relationNameIssues = (
    input: unknown,
    editingId?: number,
  ): ValidationIssue[] => {
    const issues = validateRelationNamePayload(input);
    issues.push(...projectExistenceIssues(input));
    if (
      issues.length > 0 ||
      typeof input !== "object" ||
      input === null
    ) {
      return issues;
    }
    const value = input as PortalRelationNameInput;
    const duplicate = database
      .listRelationNames()
      .find(
        (relationName) =>
          relationName.id !== editingId &&
          relationName.name === value.name.trim(),
      );
    if (duplicate) {
      issues.push({ path: "name", message: "同じ関係名が登録されています" });
    }
    if (editingId && !database.getRelationName(editingId)) {
      issues.push({ path: "id", message: "関係名が見つかりません" });
    }
    return issues;
  };

  app.post("/api/relation-names", async (context) => {
    const input = await jsonBody(context);
    const issues = relationNameIssues(input);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      return context.json(
        database.createRelationName(input as PortalRelationNameInput),
        201,
      );
    } catch (error) {
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.put("/api/relation-names/:id", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const input = await jsonBody(context);
    const issues = relationNameIssues(input, id);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      const relationName = database.updateRelationName(
        id,
        input as PortalRelationNameInput,
      );
      return relationName
        ? context.json(relationName)
        : context.json({ error: "関係名が見つかりません" }, 404);
    } catch (error) {
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.delete("/api/relation-names/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    if (!database.getRelationName(id)) {
      return context.json({ error: "関係名が見つかりません" }, 404);
    }
    const blockers = database.relationNameDeletionBlocker(id);
    if (blockers.relationCount > 0) {
      const failure = conflict(
        "使用中の関係名は削除できません",
        { blockers },
      );
      return context.json(failure.body, failure.status);
    }
    return database.deleteRelationName(id)
      ? context.json({ ok: true })
      : context.json({ error: "関係名が見つかりません" }, 404);
  });

  const relationIssues = (
    input: unknown,
    editingId?: number,
  ): ValidationIssue[] => {
    const issues = validateRelationPayload(input);
    issues.push(...projectExistenceIssues(input));
    if (issues.length > 0 || typeof input !== "object" || input === null) {
      return issues;
    }
    const value = input as PortalRelationInput;
    const fromInterface = value.fromInterfaceId
      ? database.getInterface(value.fromInterfaceId)
      : undefined;
    if (value.fromInterfaceId && !fromInterface) {
      issues.push({
        path: "fromInterfaceId",
        message: "関係元のインターフェースが存在しません",
      });
    }
    if (value.fromServiceId && !database.getService(value.fromServiceId)) {
      issues.push({
        path: "fromServiceId",
        message: "関係元のサービスが存在しません",
      });
    }
    const toInterface = value.toInterfaceId
      ? database.getInterface(value.toInterfaceId)
      : undefined;
    if (value.toInterfaceId && !toInterface) {
      issues.push({
        path: "toInterfaceId",
        message: "関係先のインターフェースが存在しません",
      });
    }
    if (value.toServiceId && !database.getService(value.toServiceId)) {
      issues.push({
        path: "toServiceId",
        message: "関係先のサービスが存在しません",
      });
    }
    if (
      fromInterface &&
      toInterface &&
      fromInterface.deviceId === toInterface.deviceId
    ) {
      issues.push({
        path: "toInterfaceId",
        message: "同じデバイスのインターフェース同士は結べません",
      });
    }
    const relationName = database.findRelationName(value.relationName);
    if (!relationName) {
      issues.push({
        path: "relationName",
        message: "関係名が存在しません",
      });
    } else if (
      database.relationDuplicate(
        relationName.id,
        value.fromInterfaceId ?? null,
        value.fromServiceId ?? null,
        value.toInterfaceId ?? null,
        value.toServiceId ?? null,
        value.fromLabel?.trim() ?? "",
        value.toLabel?.trim() ?? "",
        value.port ?? null,
        value.protocol ?? null,
        editingId,
      )
    ) {
      issues.push({
        path: "relationName",
        message:
          "同じ関係名・始点・終点・ラベル・ポートの関係はすでに登録されています",
      });
    }
    return issues;
  };

  app.post("/api/relations", async (context) => {
    const input = await jsonBody(context);
    const issues = relationIssues(input);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      return context.json(
        database.createRelation(input as PortalRelationInput),
        201,
      );
    } catch (error) {
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.get("/api/relations/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const relation = database.getRelation(id);
    return relation
      ? context.json(relation)
      : context.json({ error: "関係が見つかりません" }, 404);
  });

  app.put("/api/relations/:id", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const input = await jsonBody(context);
    const issues = relationIssues(input, id);
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      const relation = database.updateRelation(
        id,
        input as PortalRelationInput,
      );
      return relation
        ? context.json(relation)
        : context.json({ error: "関係が見つかりません" }, 404);
    } catch (error) {
      const failure = databaseConflict(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.delete("/api/relations/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    return database.deleteRelation(id)
      ? context.json({ ok: true })
      : context.json({ error: "関係が見つかりません" }, 404);
  });

  app.get("/api/devices/:id/relations", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const depth = Number(context.req.query("depth") ?? "1");
    if (!Number.isInteger(depth) || depth < 1) {
      return context.json(
        { issues: [{ path: "depth", message: "depthは1以上です" }] },
        400,
      );
    }
    const result = database.traverseRelations(id, depth);
    return result
      ? context.json(result)
      : context.json({ error: "デバイスが見つかりません" }, 404);
  });

  app.notFound((context) =>
    context.json({ error: "APIエンドポイントが見つかりません" }, 404),
  );

  return app;
}
