import type { Hono } from "hono";
import type { PortalDatabase } from "../db";
import { invalid, jsonBody, parseId } from "../http";
import {
  activeMacsReportIssues,
  type ActiveMacStore,
  type ActiveMacsReport,
} from "../activeMacs";

export interface ActiveMacsRouteDeps {
  database: PortalDatabase;
  activeMacStore: ActiveMacStore;
}

// Volatile active-MAC lists (2026-12-17): observed MAC
// addresses (DHCP leases, ARP tables) as a volatile
// subresource of the network, slotted by network + reporting
// plugin, exactly like active-ips. Observation is not a
// liveness check — a lease can outlive the device — so this
// stays a separate resource from active-ips. PUT replaces the
// reporter's own list (pluginId required; an empty list is
// that slot's explicit clear; there is no DELETE) and answers
// with the slot receipt. GET merges the fresh sources with
// per-source staleness. Writes are memory-only: no ledger
// event, no notice, nothing in the YAML.
export function registerActiveMacsRoutes(
  app: Hono,
  { database, activeMacStore }: ActiveMacsRouteDeps,
) {
  app.put("/api/networks/:id/active-macs", async (context) => {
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
    const issues = activeMacsReportIssues(
      input,
      network.cidr,
      (pluginId) => database.getPlugin(pluginId) !== null,
    );
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    return context.json(
      activeMacStore.report(id, input as ActiveMacsReport),
    );
  });

  app.get("/api/networks/:id/active-macs", (context) => {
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
    return context.json(activeMacStore.view(id));
  });
}
