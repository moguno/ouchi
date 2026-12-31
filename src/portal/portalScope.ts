import type { PluginViewData } from "./apiClient";
import {
  NO_NETWORK_KEY,
  statusBubbleMaps,
  statusBubbleStructure,
  type StatusBubbleMaps,
  type StatusDisplayContext,
  type StatusResponseView,
} from "./statusPresentation";
import type { PortalDataV2, PortalProject } from "./types";
import { DEFAULT_PORTAL_TITLE } from "./validation";

export const EMPTY_DATA: PortalDataV2 = {
  version: 2,
  networks: [],
  devices: [],
  interfaces: [],
  relationNames: [],
  relations: [],
  services: [],
  settings: {
    domain: "ouchi.local",
    title: DEFAULT_PORTAL_TITLE,
  },
};

/**
 * A project is one whole ouchi and shares nothing with the
 * others: every view works on the active project's slice.
 * Without an active project the data passes through untouched.
 */
export function scopePortalData(
  portalData: PortalDataV2,
  activeProject: PortalProject | undefined,
): PortalDataV2 {
  if (!activeProject) {
    return portalData;
  }
  return {
    ...portalData,
    networks: portalData.networks.filter(
      (item) => item.projectId === activeProject.id,
    ),
    devices: portalData.devices.filter(
      (item) => item.projectId === activeProject.id,
    ),
    interfaces: portalData.interfaces.filter(
      (item) => item.projectId === activeProject.id,
    ),
    relationNames: portalData.relationNames.filter(
      (item) => item.projectId === activeProject.id,
    ),
    relations: portalData.relations.filter(
      (item) => item.projectId === activeProject.id,
    ),
    services: portalData.services.filter(
      (item) => item.projectId === activeProject.id,
    ),
    settings: {
      domain: portalData.settings?.domain ?? "ouchi.local",
      title: activeProject.title,
      properties: activeProject.properties ?? {},
      // Deployment-wide status settings are not project-scoped:
      // they ride along so the common settings tab and the status
      // view see the live values under any active project.
      statusTimeoutSeconds: portalData.settings?.statusTimeoutSeconds,
    },
    projects: [activeProject],
  };
}

/**
 * display.* values live in the active project's instruction
 * layer; the declarations ride the plugin list.
 */
export function statusDisplayContext(
  activeProject: PortalProject | undefined,
  plugins: PluginViewData[],
): StatusDisplayContext {
  return {
    instructionProperties: activeProject?.instructionProperties ?? {},
    plugins,
  };
}

/**
 * Bubble maps for the boards: the tiered per-card judgement
 * needs the ledger structure (interface → network, and each
 * device's management interface) alongside the volatile
 * status snapshot.
 */
export function statusLevelsFor(
  statusResponse: StatusResponseView | null,
  scopedData: PortalDataV2,
): StatusBubbleMaps {
  if (!statusResponse) {
    return { byDeviceNetwork: new Map(), byService: new Map() };
  }
  return statusBubbleMaps(
    statusResponse,
    statusBubbleStructure({
      interfaces: scopedData.interfaces.map((iface) => ({
        id: Number(iface.id),
        deviceId: Number(iface.deviceId),
        networkKey: iface.networkId ?? NO_NETWORK_KEY,
      })),
    }),
  );
}
