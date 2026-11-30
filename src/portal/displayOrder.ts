import type {
  PortalDevice,
  PortalNetwork,
  PortalRelationName,
  PortalService,
} from "./types";

/**
 * The display order shared by networks, devices, services and relation
 * names: sortOrder ascending (smaller first), then the display name
 * (Japanese locale), then id. A missing sortOrder falls back to the
 * item's position (index * 10), which is how YAML documents carry the
 * order implicitly by sequence.
 */
export function compareIds(a: string, b: string): number {
  const numA = Number(a);
  const numB = Number(b);
  if (Number.isFinite(numA) && Number.isFinite(numB)) {
    return numA - numB;
  }
  return a.localeCompare(b, "ja");
}

export function sortByDisplayOrder<
  T extends { id: string; sortOrder?: number },
>(items: readonly T[], displayName: (item: T) => string): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const orderA = a.item.sortOrder ?? a.index * 10;
      const orderB = b.item.sortOrder ?? b.index * 10;
      if (orderA !== orderB) {
        return orderA - orderB;
      }
      const nameDiff = displayName(a.item).localeCompare(
        displayName(b.item),
        "ja",
      );
      if (nameDiff !== 0) {
        return nameDiff;
      }
      return compareIds(a.item.id, b.item.id);
    })
    .map(({ item }) => item);
}

export function deviceDisplayName(device: PortalDevice): string {
  return device.petname?.trim() || device.name;
}

export function serviceDisplayName(service: PortalService): string {
  return service.petname?.trim() || service.subdomain;
}

export function sortDevicesForDisplay(
  devices: readonly PortalDevice[],
): PortalDevice[] {
  return sortByDisplayOrder(devices, deviceDisplayName);
}

export function sortServicesForDisplay(
  services: readonly PortalService[],
): PortalService[] {
  return sortByDisplayOrder(services, serviceDisplayName);
}

export function sortRelationNamesForDisplay(
  relationNames: readonly PortalRelationName[],
): PortalRelationName[] {
  return sortByDisplayOrder(relationNames, (item) => item.name);
}

export function sortNetworksForDisplayOrder(
  networks: readonly PortalNetwork[],
): PortalNetwork[] {
  return sortByDisplayOrder(networks, (item) => item.name);
}
