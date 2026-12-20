import type { Hono } from "hono";
import type { PortalDatabase } from "../db";
import {
  conflict,
  databaseConflict,
  saveFailure,
  invalid,
  jsonBody,
  parseId,
  projectExistenceIssues,
} from "../http";
import type {
  PortalServiceInput,
  ValidationIssue,
} from "../../src/portal/types";
import {
  validateServicePayload,
} from "../../src/portal/validation";

// Services routes (split out of server/app.ts, 2026-12-09).
// Behaviour is unchanged; the handlers moved as-is.
export function registerServicesRoutes(
  app: Hono,
  database: PortalDatabase,
) {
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


  // Migration compatibility (2026-12-12): the field was renamed
  // username -> sshUsername; accept the old name for one cycle.
  const normalizeLegacyUsername = (input: unknown): unknown => {
    if (typeof input !== "object" || input === null) {
      return input;
    }
    const record = input as Record<string, unknown>;
    if (record.sshUsername === undefined && record.username !== undefined) {
      return { ...record, sshUsername: record.username };
    }
    return input;
  };

  const serviceIssues = (
    input: unknown,
    existingId?: number,
  ): ValidationIssue[] => {
    const issues = validateServicePayload(input);
    issues.push(...projectExistenceIssues(database, input));
    if (issues.length > 0 || typeof input !== "object" || input === null) {
      return issues;
    }
    const value = input as PortalServiceInput;
    const existing = existingId
      ? database.getService(existingId)
      : undefined;
    // Device-subordinate services (2026-12-20): deviceId is
    // the required owner, interfaceId an optional restriction
    // to one interface of that device. The pair is judged on
    // the merged final state: omitted keys keep the stored
    // values, interfaceId alone derives the device, and
    // interfaceId null alone only lifts the restriction. A
    // final state without a device (create with neither key,
    // or an explicit deviceId null) is a 400; SaaS services
    // belong to a pseudo-device.
    const projectId = value.projectId ?? existing?.projectId ?? 1;
    const interfaceId = Object.hasOwn(value, "interfaceId")
      ? (value.interfaceId ?? null)
      : (existing?.interfaceId ?? null);
    const iface =
      interfaceId === null
        ? undefined
        : database.getInterface(interfaceId);
    if (interfaceId !== null && (!iface || iface.projectId !== projectId)) {
      issues.push({
        path: "interfaceId",
        message: "インターフェースが見つかりません",
      });
    }
    const deviceId = Object.hasOwn(value, "deviceId")
      ? (value.deviceId ?? null)
      : Object.hasOwn(value, "interfaceId") && interfaceId !== null
        ? (iface?.deviceId ?? null)
        : (existing?.deviceId ?? null);
    if (deviceId === null) {
      issues.push({
        path: "deviceId",
        message: "所属デバイスは必須です",
      });
    } else {
      const device = database.getDevice(deviceId);
      if (!device || device.projectId !== projectId) {
        issues.push({
          path: "deviceId",
          message: "デバイスが見つかりません",
        });
      }
    }
    if (iface && deviceId !== null && iface.deviceId !== deviceId) {
      issues.push({
        path: "interfaceId",
        message: "インターフェースがデバイスに属していません",
      });
    }
    if (existingId && !existing) {
      issues.push({ path: "id", message: "サービスが見つかりません" });
    }
    // Forward source (2026-12-17): the pair and the serviceUrl
    // exclusion are judged on the merged state (omitted keys
    // keep the stored values), and the forward interface must
    // exist in the same project. An interface without an IP is
    // accepted; the URL simply cannot be built yet.
    const forwardInterfaceId = Object.hasOwn(value, "forwardInterfaceId")
      ? (value.forwardInterfaceId ?? null)
      : (existing?.forwardInterfaceId ?? null);
    const forwardPort = Object.hasOwn(value, "forwardPort")
      ? (value.forwardPort ?? null)
      : (existing?.forwardPort ?? null);
    if ((forwardInterfaceId === null) !== (forwardPort === null)) {
      issues.push({
        path: "forwardPort",
        message:
          "転送元インターフェースと転送元ポートは両方指定してください",
      });
    }
    const serviceUrl = Object.hasOwn(value, "serviceUrl")
      ? value.serviceUrl
      : existing?.serviceUrl;
    if (
      typeof serviceUrl === "string" &&
      serviceUrl.trim() !== "" &&
      forwardInterfaceId !== null
    ) {
      issues.push({
        path: "serviceUrl",
        message: "サービスURLと転送元は同時に指定できません",
      });
    }
    if (forwardInterfaceId !== null) {
      const forward = database.getInterface(forwardInterfaceId);
      if (!forward || forward.projectId !== projectId) {
        issues.push({
          path: "forwardInterfaceId",
          message: "転送元インターフェースが存在しません",
        });
      }
    }
    return issues;
  };

  app.post("/api/services", async (context) => {
    const input = normalizeLegacyUsername(await jsonBody(context));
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
      const failure = saveFailure(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.put("/api/services/:id", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const input = normalizeLegacyUsername(await jsonBody(context));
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
      const failure = saveFailure(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.delete("/api/services/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const blockers = database.serviceDeletionBlockers(id);
    if (blockers.relations > 0) {
      const failure = conflict(
        "関係が紐づいているためサービスを削除できません",
        { blockers },
      );
      return context.json(failure.body, failure.status);
    }
    return database.deleteService(id)
      ? context.json({ ok: true })
      : context.json({ error: "サービスが見つかりません" }, 404);
  });
}
