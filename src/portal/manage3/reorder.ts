// Drag & drop / Alt+arrow reordering for the flat
// management lists: ordered ids per group, persisted as
// sortOrder values.

import {
  updateDevice, updateNetwork, updateRelationName, updateService,
} from "../apiClient";
import { toDeviceInput, toServiceInput } from "../portalInputs";
import type { PortalDataV2 } from "../types";
import { toNetworkInput } from "./manageSelection";

/** Ordered ids per reorderable group, for drag & drop and
 * Alt+arrow moves. All groups are flat lists. */
export function groupIds(
  data: PortalDataV2,
  devices: PortalDataV2["devices"],
  group: string,
): string[] {
  if (group === "devices") return devices.map((d) => d.id);
  if (group === "networks") {
    return [...data.networks]
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .map((n) => n.id);
  }
  if (group === "relationNames") {
    return [...data.relationNames]
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .map((n) => n.id);
  }
  if (group.startsWith("services:")) {
    // One reorderable list per owning device.
    const owner = group.slice("services:".length);
    return [...data.services]
      .filter((service) => service.deviceId === owner)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .map((s) => s.id);
  }
  return [];
}

/** Persist a group's new order as sortOrder in steps of 10. */
export async function applyOrder({
  data, apiBaseUrl, mutate, group, orderedIds,
}: {
  data: PortalDataV2; apiBaseUrl: string;
  mutate: (action: () => Promise<unknown>) => Promise<unknown>;
  group: string; orderedIds: string[];
}) {
  try {
    await mutate(async () => {
      if (group === "devices") {
        for (const [index, id] of orderedIds.entries()) {
          const device = data.devices.find((d) => d.id === id);
          if (device && device.sortOrder !== (index + 1) * 10) {
            await updateDevice(apiBaseUrl, id, {
              ...toDeviceInput(device),
              sortOrder: (index + 1) * 10,
            });
          }
        }
      } else if (group === "networks") {
        for (const [index, id] of orderedIds.entries()) {
          const network = data.networks.find((n) => n.id === id);
          if (network && network.sortOrder !== (index + 1) * 10) {
            await updateNetwork(apiBaseUrl, id, {
              ...toNetworkInput(network),
              sortOrder: (index + 1) * 10,
            });
          }
        }
      } else if (group === "relationNames") {
        for (const [index, id] of orderedIds.entries()) {
          const name = data.relationNames.find((n) => n.id === id);
          if (name && name.sortOrder !== (index + 1) * 10) {
            await updateRelationName(apiBaseUrl, id, {
              name: name.name,
              color: name.color,
              lineStart: name.lineStart,
              lineEnd: name.lineEnd,
              sortOrder: (index + 1) * 10,
            });
          }
        }
      } else if (group.startsWith("services:")) {
        // Reordering inside one owner's list keeps that
        // list's existing sortOrder values (just permuted),
        // so other owners' services keep their places in
        // the global order.
        const values = orderedIds
          .map(
            (id) =>
              data.services.find((s) => s.id === id)?.sortOrder ?? 0,
          )
          .sort((a, b) => a - b);
        const distinct = values.every(
          (value, index) => index === 0 || value > values[index - 1],
        );
        for (const [index, id] of orderedIds.entries()) {
          const service = data.services.find((s) => s.id === id);
          const sortOrder = distinct
            ? values[index]
            : (values[0] ?? 0) + (index + 1) * 10;
          if (service && service.sortOrder !== sortOrder) {
            await updateService(apiBaseUrl, id, {
              ...toServiceInput(service),
              sortOrder,
            });
          }
        }
      }
    });
  } catch {
    // mutate already surfaced the reason.
  }
}

