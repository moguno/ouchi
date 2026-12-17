import type { Hono } from "hono";
import type { PortalDatabase } from "../db";
import { invalid, jsonBody, parseId } from "../http";
import {
  activeIpsReportIssues,
  type ActiveIpStore,
  type ActiveIpsReport,
} from "../activeIps";

export interface ActiveIpsRouteDeps {
  database: PortalDatabase;
  activeIpStore: ActiveIpStore;
}

// Volatile active-IP lists (2026-12-17): a volatile subresource
// of the network, slotted by network + reporting plugin. PUT
// replaces the reporter's own list (pluginId required; an empty
// list is that slot's explicit clear; there is no DELETE) and
// answers with the slot receipt. GET merges the fresh sources
// with server-computed assigned flags and per-source staleness.
// Writes are memory-only: no ledger event, no notice, nothing
// in the YAML.
export function registerActiveIpsRoutes(
  app: Hono,
  { database, activeIpStore }: ActiveIpsRouteDeps,
) {
  const assignedIps = (networkId: number): Set<string> => {
    const ips = new Set<string>();
    for (const device of database.listDevices()) {
      for (const iface of device.interfaces ?? []) {
        if (iface.networkId === networkId && iface.ip) {
          ips.add(iface.ip);
        }
      }
    }
    return ips;
  };

  app.put("/api/networks/:id/active-ips", async (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    const network = database.getNetwork(id);
    if (!network) {
      return context.json(
        { error: "ネットワークが見つかりません" },
        404,
      );
    }
    const input = await jsonBody(context);
    const issues = activeIpsReportIssues(
      input,
      network.cidr,
      (pluginId) => database.getPlugin(pluginId) !== null,
    );
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    return context.json(
      activeIpStore.report(id, input as ActiveIpsReport),
    );
  });

  app.get("/api/networks/:id/active-ips", (context) => {
    const id = parseId(context.req.param("id"));
    if (!id) {
      return context.json({ error: "IDが不正です" }, 400);
    }
    if (!database.getNetwork(id)) {
      return context.json(
        { error: "ネットワークが見つかりません" },
        404,
      );
    }
    // Never reported is not an error: updatedAt null, empty list.
    return context.json(activeIpStore.view(id, assignedIps(id)));
  });
}
