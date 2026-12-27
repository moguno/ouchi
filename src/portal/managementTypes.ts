export type ManageTab =
  | "networks"
  | "devices"
  | "relations"
  | "relationNames"
  | "settings"
  | "plugins"
  | "keys"
  | "utility";

export type EntityKind = "network" | "device" | "service";


/** Selection handed to the 3-pane management screen from
 * outside (e.g. IPAM): applied when the object identity
 * changes, so re-sending the same target re-selects it. */
export interface ManageSelection {
  kind: "device" | "interface" | "service" | "network" | "relation" | "relationName";
  id: string;
}
