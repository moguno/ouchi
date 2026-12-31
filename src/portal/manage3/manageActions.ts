// Entity creation and deletion for the management
// screen: each add creates with defaults, selects the new
// row, and focuses its name field.

import type { Dispatch, SetStateAction } from "react";
import {
  createDevice, createInterface, createNetwork, createRelation,
  createRelationName, createService, deleteDevice, deleteInterface,
  deleteNetwork, deleteRelation, deleteRelationName, deleteService,
} from "../apiClient";
import type { PortalDataV2, PortalDevice } from "../types";
import type { Manage3Context } from "./definitions";
import { uniqueName, type Selection, type SelectionKind } from "./manageSelection";

interface ManageActionsParams {
  data: PortalDataV2; apiBaseUrl: string; activeProjectId: number | null;
  mutate: (action: () => Promise<unknown>) => Promise<unknown>;
  ctx: Manage3Context; contextDevice?: PortalDevice;
  interfacesOf: (deviceId: string) => PortalDataV2["interfaces"];
  selection?: Selection;
  select: (kind: SelectionKind, id: string) => void;
  setContextDeviceId: Dispatch<SetStateAction<string | undefined>>;
  setFocus: Dispatch<SetStateAction<{ key: string; nonce: number } | undefined>>;
  setError: Dispatch<SetStateAction<string | undefined>>;
  setConfirmDelete: Dispatch<SetStateAction<{ kind: SelectionKind; id: string; label: string } | undefined>>;
  setSelection: Dispatch<SetStateAction<Selection | undefined>>;
}

export function createManageActions(params: ManageActionsParams) {
  const {
    data, apiBaseUrl, activeProjectId, mutate, ctx, contextDevice,
    interfacesOf, selection, select, setContextDeviceId, setFocus,
    setError, setConfirmDelete, setSelection,
  } = params;

  async function addDevice() {
    const hostname = uniqueName(
      "新しいデバイス",
      data.devices.map((d) => d.name),
    );
    const created = (await mutate(() =>
      createDevice(apiBaseUrl, {
        projectId: activeProjectId ?? undefined,
        hostname,
        category: "physical",
        meterEnabled: false,
      }),
    )) as { id: number };
    setContextDeviceId(String(created.id));
    select("device", String(created.id));
    setFocus({ key: "hostname", nonce: Date.now() });
  }

  async function addInterface(device: PortalDevice) {
    const own = interfacesOf(device.id);
    const name = uniqueName(
      `eth${own.length}`,
      own.map((i) => i.name),
      true,
    );
    const created = (await mutate(() =>
      createInterface(apiBaseUrl, {
        projectId: activeProjectId ?? undefined,
        deviceId: Number(device.id),
        name,
        networkId: null,
      }),
    )) as { id: number };
    setContextDeviceId(device.id);
    select("interface", String(created.id));
    setFocus({ key: "name", nonce: Date.now() });
  }

  async function addService() {
    // A new service belongs to the selected device, with
    // no interface restriction. The button is disabled
    // without a selected device.
    if (!contextDevice) return;
    const created = (await mutate(() =>
      createService(apiBaseUrl, {
        projectId: activeProjectId ?? undefined,
        deviceId: Number(contextDevice.id),
        interfaceId: null,
        petname: "新規サービス",
        port: 80,
        protocol: "tcp",
        scheme: "http",
      }),
    )) as { id: number };
    select("service", String(created.id));
    setFocus({ key: "petname", nonce: Date.now() });
  }

  async function addNetwork() {
    const name = uniqueName(
      "新規ネットワーク",
      data.networks.map((n) => n.name),
    );
    const created = (await mutate(() =>
      createNetwork(apiBaseUrl, {
        projectId: activeProjectId ?? undefined,
        name,
        accent: "#6259d8",
      }),
    )) as { id: number };
    select("network", String(created.id));
    setFocus({ key: "name", nonce: Date.now() });
  }

  async function addRelation(
    relationName: string,
    fromValue: string,
    toValue: string,
  ): Promise<boolean> {
    // Only called from the draft editor after the user has
    // picked both endpoints; adding alone registers nothing.
    if (!relationName || !fromValue || !toValue || fromValue === toValue) {
      setError(
        "関係を追加するには、関係名と2つ以上の端点（インターフェース／サービス）が必要です",
      );
      return false;
    }
    const parse = (value: string) => {
      const [kind, id] = value.split(":");
      return kind === "interface"
        ? { interfaceId: Number(id), serviceId: null }
        : { interfaceId: null, serviceId: Number(id) };
    };
    const from = parse(fromValue);
    const to = parse(toValue);
    try {
      const created = (await mutate(() =>
        createRelation(apiBaseUrl, {
          projectId: activeProjectId ?? undefined,
          relationName,
          fromInterfaceId: from.interfaceId,
          fromServiceId: from.serviceId,
          toInterfaceId: to.interfaceId,
          toServiceId: to.serviceId,
        }),
      )) as { id: number };
      select("relation", String(created.id));
      return true;
    } catch {
      // mutate already surfaced the reason; keep the draft.
      return false;
    }
  }

  async function addRelationName() {
    const name = uniqueName(
      "新規関係名",
      data.relationNames.map((n) => n.name),
    );
    const created = (await mutate(() =>
      createRelationName(apiBaseUrl, {
        projectId: activeProjectId ?? undefined,
        name,
        color: "#6259d8",
        lineStart: "none",
        lineEnd: "arrow",
      }),
    )) as { id: number };
    select("relationName", String(created.id));
    setFocus({ key: "name", nonce: Date.now() });
  }

  async function remove(kind: SelectionKind, id: string) {
    setConfirmDelete(undefined);
    try {
      {
        const action = {
          device: () => deleteDevice(apiBaseUrl, id),
          interface: () => deleteInterface(apiBaseUrl, id),
          service: () => deleteService(apiBaseUrl, id),
          network: () => deleteNetwork(apiBaseUrl, id),
          relation: () => deleteRelation(apiBaseUrl, id),
          relationName: () => deleteRelationName(apiBaseUrl, id),
        }[kind];
        await mutate(action);
      }
      if (selection?.kind === kind && selection.id === id) {
        setSelection(undefined);
      }
    } catch {
      // mutate already surfaced the reason.
    }
  }

  return {
    addDevice, addInterface, addService, addNetwork,
    addRelation, addRelationName, remove,
  };
}
