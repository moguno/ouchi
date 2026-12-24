import type { Hono } from "hono";
import { isIpv4 } from "../../src/portal/validationFormats";
import type { PortalDatabase } from "../db";
import { invalid, jsonBody, parseId } from "../http";
import {
  discoveryReportIssues,
  type DiscoveryReport,
  type DiscoveryStore,
} from "../discovery";

export interface DiscoveryRouteDeps {
  database: PortalDatabase;
  discoveryStore: DiscoveryStore;
}

// Volatile discovery fragments (2026-12-22, route redesigned
// 2026-12-23): a volatile subresource of the project, slotted
// by project + reporting plugin. PUT replaces the reporter's
// whole set (pluginId required; an all-empty set is that
// slot's explicit clear; there is no DELETE) and answers with
// the slot receipt. GET returns fresh reporters' fragments
// with reporter rows kept separate, plus per-source staleness.
// Writes are memory-only: no ledger event, no notice, nothing
// in the YAML. Promotion goes through the ordinary creation
// APIs. Route entries are device IDs; a route device is
// recognized only in this project and only with a management
// IPv4 address (observation from the management IP only).
export function registerDiscoveryRoutes(
  app: Hono,
  { database, discoveryStore }: DiscoveryRouteDeps,
) {
  app.put("/api/projects/:id/discovery", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    if (!database.getProject(id)) {
      return context.json(
        { error: "プロジェクトが見つかりません" },
        404,
      );
    }
    const input = await jsonBody(context);
    const routeDeviceIds = new Set(
      database
        .listDevices()
        .filter((device) => device.projectId === id)
        .filter((device) => {
          const management = device.interfaces.find(
            (iface) => iface.id === device.managementInterfaceId,
          );
          return management?.ip != null && isIpv4(management.ip);
        })
        .map((device) => device.id),
    );
    const issues = discoveryReportIssues(input, {
      pluginExists: (pluginId) => database.getPlugin(pluginId) !== null,
      routeDeviceValid: (deviceId) => routeDeviceIds.has(deviceId),
    });
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    return context.json(
      discoveryStore.report(id, input as DiscoveryReport),
    );
  });

  app.get("/api/projects/:id/discovery", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    if (!database.getProject(id)) {
      return context.json(
        { error: "プロジェクトが見つかりません" },
        404,
      );
    }
    // Never reported is not an error: updatedAt null, empty sets.
    return context.json(
      discoveryStore.view(id, (pluginId) => {
        const plugin = database.getPlugin(pluginId);
        return plugin?.displayName ?? plugin?.name ?? null;
      }),
    );
  });
}
