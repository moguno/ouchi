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
  ValidationIssue,
} from "../../src/portal/types";
import {
  validateDevicePayload,
} from "../../src/portal/validation";

// Devices routes (split out of server/app.ts, 2026-12-09).
// Behaviour is unchanged; the handlers moved as-is.

/**
 * Jump-device reference checks (2026-12-16): the target must
 * exist in the same project, must not be the device itself,
 * and following the chain from the target must not come back
 * to this device. `selfId` is null on create (a new device
 * cannot be referenced yet, so no cycle is possible).
 */
function jumpDeviceIssues(
  database: PortalDatabase,
  input: PortalDeviceInput,
  selfId: number | null,
): ValidationIssue[] {
  if (input.jumpDeviceId === undefined || input.jumpDeviceId === null) {
    return [];
  }
  const jumpDeviceId = input.jumpDeviceId;
  if (typeof jumpDeviceId !== "number" || !Number.isInteger(jumpDeviceId)) {
    return []; // shape errors are validateDevicePayload's job
  }
  if (selfId !== null && jumpDeviceId === selfId) {
    return [
      {
        path: "jumpDeviceId",
        message: "踏み台デバイスに自分自身は指定できません",
      },
    ];
  }
  const devices = database.listDevices();
  const target = devices.find((device) => device.id === jumpDeviceId);
  if (!target) {
    return [
      { path: "jumpDeviceId", message: "踏み台デバイスが存在しません" },
    ];
  }
  const projectId =
    input.projectId ??
    (selfId !== null
      ? devices.find((device) => device.id === selfId)?.projectId
      : undefined) ??
    1;
  if (target.projectId !== projectId) {
    return [
      {
        path: "jumpDeviceId",
        message: "踏み台デバイスは同じプロジェクトのデバイスを指定してください",
      },
    ];
  }
  if (selfId !== null) {
    const jumpById = new Map(
      devices.map((device) => [device.id, device.jumpDeviceId]),
    );
    const seen = new Set<number>([selfId]);
    let current: number | null = jumpDeviceId;
    while (current !== null) {
      if (seen.has(current)) {
        return [
          {
            path: "jumpDeviceId",
            message: "踏み台デバイスが循環しています",
          },
        ];
      }
      seen.add(current);
      current = jumpById.get(current) ?? null;
    }
  }
  return [];
}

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
    issues.push(
      ...jumpDeviceIssues(database, input as PortalDeviceInput, null),
    );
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
    issues.push(
      ...jumpDeviceIssues(database, input as PortalDeviceInput, id),
    );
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
      blockers.relations > 0 ||
      blockers.jumpDevices > 0
    ) {
      const failure = conflict(
        blockers.jumpDevices > 0 &&
          blockers.interfaces === 0 &&
          blockers.services === 0 &&
          blockers.relations === 0
          ? "踏み台デバイスとして参照されているためデバイスを削除できません"
          : "インターフェースやサービス、関係が紐づいているためデバイスを削除できません",
        { blockers },
      );
      return context.json(failure.body, failure.status);
    }
    return database.deleteDevice(id)
      ? context.json({ ok: true })
      : context.json({ error: "デバイスが見つかりません" }, 404);
  });
}
