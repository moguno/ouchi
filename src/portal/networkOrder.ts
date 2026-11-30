import { sortByDisplayOrder } from "./displayOrder";
import type { PortalNetwork } from "./types";

/**
 * Networks display in the shared display order (sortOrder, then name,
 * then id). Entries without an order fall back to their array
 * position, which is how a YAML ledger carries the order.
 */
export function sortNetworksForDisplay(
  networks: PortalNetwork[],
): PortalNetwork[] {
  return sortByDisplayOrder(networks, (network) => network.name);
}
