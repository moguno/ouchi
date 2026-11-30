import type { RefObject } from "react";
import type { EntityKind } from "./managementTypes";
import type {
  PortalDataV2,
  PortalDevice,
  PortalInterface,
  PortalNetwork,
  PortalService,
} from "./types";

export interface DeviceMutation {
  device: PortalDevice;
  interfaces: PortalInterface[];
}

export type PortalEntity = PortalNetwork | PortalService | DeviceMutation;

export type EntitySaveHandler = (
  kind: EntityKind,
  entity: PortalEntity,
) => void;

export type FirstFieldRef =
  | RefObject<HTMLInputElement | HTMLSelectElement | null>
  | RefObject<HTMLSelectElement | null>;

export interface EntityFormProps<T> {
  data: PortalDataV2;
  editing?: T;
  firstFieldRef: FirstFieldRef;
  onClose: () => void;
  onSave: EntitySaveHandler;
  saveDisabled?: boolean;
  /** Device form only: replaces the initial interface rows when
   * provided (e.g. an interface pre-added from the IPAM view). */
  initialInterfaces?: PortalInterface[];
  /** Device form only: interface row to mark as newly added. */
  highlightInterfaceId?: string;
}

export interface PropertyDraft {
  id: string;
  key: string;
  value: string;
}
