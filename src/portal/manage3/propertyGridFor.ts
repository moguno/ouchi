// Builds the right-pane property grid (title and rows)
// for the current tab and selection, including the
// common-settings tab with its plugin categories.

import { updateProject, type PluginViewData } from "../apiClient";
import type { ManageTab } from "../managementTypes";
import type { PortalDataV2 } from "../types";
import type { PropertyRow } from "./PropertyGrid";
import {
  deviceRows, interfaceRows, networkRows, relationNameRows,
  relationRows, serviceRows, settingsRows, type Manage3Context,
} from "./definitions";
import { endpointLabel, type Selection } from "./manageSelection";
import { pluginPropertyRows } from "./pluginProperties";

export function gridForSelection({
  tab, selection, data, ctx, plugins, activeProjectId, apiBaseUrl,
  mutate, portalTitle, onSavePortalTitle, onSaveStatusTimeout,
}: {
  tab: ManageTab; selection?: Selection; data: PortalDataV2;
  ctx: Manage3Context; plugins: PluginViewData[];
  activeProjectId: number | null; apiBaseUrl: string;
  mutate: (action: () => Promise<unknown>) => Promise<unknown>;
  portalTitle: string;
  onSavePortalTitle?: (title: string) => Promise<void>;
  onSaveStatusTimeout?: (seconds: number) => Promise<void>;
}): { title: string; rows: PropertyRow[] } {
  if (tab === "settings") {
    // Projects-target plugin declarations (display.* etc.)
    // edit here, in the active project's instruction layer,
    // as plugin-named categories under the common rows.
    const project =
      data.projects?.find(
        (item) => item.id === String(activeProjectId),
      ) ?? data.projects?.[0];
    const pluginRows = project
      ? pluginPropertyRows(
          "projects",
          plugins,
          data,
          project.instructionProperties ?? {},
          (next) =>
            mutate(() =>
              updateProject(apiBaseUrl, project.id, {
                name: project.name,
                title: project.title,
                instructionProperties: next,
              }),
            ).then(() => undefined),
        ).rows
      : [];
    return {
      title: "共通設定",
      rows: [
        ...settingsRows(
          project?.name ?? "",
          async (name) => {
            if (!project) return;
            await mutate(() =>
              updateProject(apiBaseUrl, project.id, {
                name,
                title: project.title,
              }),
            );
          },
          portalTitle,
          data.settings?.statusTimeoutSeconds ?? 300,
          async (title) => {
            await mutate(async () => {
              await onSavePortalTitle?.(title);
            });
          },
          async (seconds) => {
            await mutate(async () => {
              await onSaveStatusTimeout?.(seconds);
            });
          },
        ),
        ...pluginRows,
      ],
    };
  }
  if (!selection) return { title: "プロパティ", rows: [] };
  switch (selection.kind) {
    case "device": {
      const device = data.devices.find((d) => d.id === selection.id);
      return device
        ? {
            title: device.petname || device.name,
            rows: deviceRows(device, ctx),
          }
        : { title: "プロパティ", rows: [] };
    }
    case "interface": {
      const iface = data.interfaces.find((i) => i.id === selection.id);
      const device = data.devices.find((d) => d.id === iface?.deviceId);
      return iface
        ? {
            title: `${device?.petname || device?.name || ""} / ${iface.name}`,
            rows: interfaceRows(iface, ctx),
          }
        : { title: "プロパティ", rows: [] };
    }
    case "service": {
      const service = data.services.find((s) => s.id === selection.id);
      return service
        ? { title: service.petname, rows: serviceRows(service, ctx) }
        : { title: "プロパティ", rows: [] };
    }
    case "network": {
      const network = data.networks.find((n) => n.id === selection.id);
      return network
        ? { title: network.name, rows: networkRows(network, ctx) }
        : { title: "プロパティ", rows: [] };
    }
    case "relation": {
      const relation = data.relations.find(
        (r) => r.id === selection.id,
      );
      return relation
        ? {
            title: `${endpointLabel(data, relation.fromInterfaceId, relation.fromServiceId)} → ${endpointLabel(data, relation.toInterfaceId, relation.toServiceId)}`,
            rows: relationRows(relation, ctx),
          }
        : { title: "プロパティ", rows: [] };
    }
    case "relationName": {
      const relationName = data.relationNames.find(
        (n) => n.id === selection.id,
      );
      return relationName
        ? {
            title: relationName.name,
            rows: relationNameRows(relationName, ctx),
          }
        : { title: "プロパティ", rows: [] };
    }
  }
}

