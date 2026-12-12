import type { Hono } from "hono";
import type { PortalDatabase } from "../db";
import {
  conflict,
  databaseConflict,
  saveFailure,
  invalid,
  jsonBody,
  normalizeLegacyNote,
  parseId,
  projectExistenceIssues,
} from "../http";
import type {
  PortalDeviceInput,
} from "../../src/portal/types";
import {
  validateDevicePayload,
} from "../../src/portal/validation";

// Devices routes (split out of server/app.ts, 2026-12-09).
// Behaviour is unchanged; the handlers moved as-is.
export function registerDevicesRoutes(
  app: Hono,
  database: PortalDatabase,
) {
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
    const input = normalizeLegacyNote(await jsonBody(context));
    const issues = validateDevicePayload(input);
    issues.push(...projectExistenceIssues(database, input));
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
      const failure = saveFailure(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.put("/api/devices/:id", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const input = normalizeLegacyNote(await jsonBody(context));
    const issues = validateDevicePayload(input);
    issues.push(...projectExistenceIssues(database, input));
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
      const failure = saveFailure(error);
      return context.json(failure.body, failure.status);
    }
  });

  app.delete("/api/devices/:id", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const blockers = database.deviceDeletionBlockers(id);
    if (
      blockers.interfaces > 0 ||
      blockers.services > 0 ||
      blockers.relations > 0
    ) {
      const failure = conflict(
        "インターフェースやサービス、関係が紐づいているためデバイスを削除できません",
        { blockers },
      );
      return context.json(failure.body, failure.status);
    }
    return database.deleteDevice(id)
      ? context.json({ ok: true })
      : context.json({ error: "デバイスが見つかりません" }, 404);
  });
}
