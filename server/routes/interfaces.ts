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
  PortalInterfaceInput,
  ValidationIssue,
} from "../../src/portal/types";
import {
  isIpWithinCidr,
  validateInterfacePayload,
} from "../../src/portal/validation";

// Interfaces routes (split out of server/app.ts, 2026-12-09).
// Behaviour is unchanged; the handlers moved as-is.
export function registerInterfacesRoutes(
  app: Hono,
  database: PortalDatabase,
) {
  app.get("/api/interfaces", (context) =>
    context.json(database.listInterfaces()),
  );

  app.get("/api/interfaces/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const networkInterface = database.getInterface(id);
    return networkInterface
      ? context.json(networkInterface)
      : context.json({ error: "インターフェースが見つかりません" }, 404);
  });

  const interfaceIssues = (
    input: unknown,
    existingId?: number,
  ): ValidationIssue[] => {
    const issues = validateInterfacePayload(input);
    issues.push(...projectExistenceIssues(database, input));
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
      const failure = saveFailure(error);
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
      const failure = saveFailure(error);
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
    const forwardServiceCount =
      database.interfaceForwardServiceCount(id);
    const adminForwardDeviceCount =
      database.interfaceAdminForwardDeviceCount(id);
    if (
      serviceCount > 0 ||
      relationCount > 0 ||
      forwardServiceCount > 0 ||
      adminForwardDeviceCount > 0
    ) {
      const failure = conflict(
        "サービスや関係が紐づいているためインターフェースを削除できません",
        {
          blockers: {
            services: serviceCount,
            relations: relationCount,
            forwardServices: forwardServiceCount,
            adminForwardDevices: adminForwardDeviceCount,
          },
        },
      );
      return context.json(failure.body, failure.status);
    }
    return database.deleteInterface(id)
      ? context.json({ ok: true })
      : context.json({ error: "インターフェースが見つかりません" }, 404);
  });
}
