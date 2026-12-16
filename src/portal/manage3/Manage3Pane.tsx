// 3-pane management screen (2026-12-11): left tabs, middle
// hierarchy column, right property editor. Principle: pick in
// the middle, edit on the right; add and delete live in the
// middle. Edits save immediately; validation errors revert
// the editor and show the reason above the panes.

import "../styles/manage-3pane.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  PortalApiError,
  createDevice,
  createInterface,
  createNetwork,
  createRelation,
  createRelationName,
  createService,
  deleteDevice,
  deleteInterface,
  deleteNetwork,
  deleteRelation,
  deleteRelationName,
  deleteService,
  fetchPlugins,
  updateDevice,
  updateInterface,
  updateNetwork,
  updateProject,
  updateRelation,
  updateRelationName,
  updateService,
  type PluginViewData,
} from "../apiClient";
import {
  toDeviceInput,
  toInterfaceInput,
  toRelationInput,
  toServiceInput,
} from "../portalInputs";
import type {
  PortalDataV2,
  PortalDevice,
  PortalInterfaceKind,
  PortalNetworkInput,
} from "../types";
import type { ManageSelection, ManageTab } from "../managementTypes";
import { DeviceCategoryIcon } from "../DeviceCard";
import { ServiceIcon } from "../icons";
import { PropertyGrid, type PropertyRow } from "./PropertyGrid";
import { UtilityTab, type LedgerImportFile } from "../UtilityTab";
import { PluginsTab } from "../PluginsTab";
import { ConfirmDialog } from "../ConfirmDialog";
import { ManageDialog } from "../ManageDialog";
import type { ChangeEvent } from "react";
import { pluginPropertyRows } from "./pluginProperties";
import {
  deviceRows,
  endpointList,
  interfaceRows,
  networkRows,
  relationNameRows,
  relationRows,
  serviceRows,
  settingsRows,
  type Manage3Context,
} from "./definitions";

type Tab = ManageTab;
type SelectionKind =
  | "device"
  | "interface"
  | "service"
  | "network"
  | "relation"
  | "relationName";

interface Selection {
  kind: SelectionKind;
  id: string;
}

function InterfaceBadge({
  text,
  fill,
  foreground,
}: {
  text: string;
  fill: string;
  foreground: string;
}) {
  return (
    <svg viewBox="0 0 48 48">
      <rect fill={fill} height="26" rx="7" width="42" x="3" y="11" />
      <text
        fill={foreground}
        fontFamily="sans-serif"
        fontSize={text.length > 2 ? 13 : 16}
        fontWeight="800"
        textAnchor="middle"
        x="24"
        y="30"
      >
        {text}
      </text>
    </svg>
  );
}

function InterfaceIcon({ kind }: { kind: PortalInterfaceKind }) {
  let content: React.ReactNode;
  switch (kind) {
    case "wireguard":
      content = (
        <InterfaceBadge fill="#3b2d5c" foreground="#ffffff" text="WG" />
      );
      break;
    case "vpn":
      content = (
        <InterfaceBadge fill="#e6e2f2" foreground="#4b3a75" text="VPN" />
      );
      break;
    case "tailscale":
      content = (
        <InterfaceBadge fill="#1c1c1e" foreground="#ffffff" text="TS" />
      );
      break;
    case "vlan":
      content = (
        <InterfaceBadge fill="#e8f0e4" foreground="#3d621f" text="VLAN" />
      );
      break;
    case "internet":
      content = (
        <svg viewBox="0 0 48 48">
          <circle
            cx="24"
            cy="24"
            fill="none"
            r="16"
            stroke="#27545c"
            strokeWidth="3.5"
          />
          <ellipse
            cx="24"
            cy="24"
            fill="none"
            rx="7.5"
            ry="16"
            stroke="#4f8ea3"
            strokeWidth="3"
          />
          <path
            d="M8.5 19h31M8.5 29h31"
            fill="none"
            stroke="#4f8ea3"
            strokeWidth="3"
          />
        </svg>
      );
      break;
    case "lag":
      content = (
        <svg viewBox="0 0 48 48">
          <path
            d="M8 8h13v10h-3v5h-7v-5H8zM27 8h13v10h-3v5h-7v-5h-3z"
            fill="none"
            stroke="#27545c"
            strokeLinejoin="round"
            strokeWidth="3"
          />
          <path
            d="M14 27v6a4 4 0 0 0 4 4h12a4 4 0 0 0 4-4v-6M24 37v5"
            fill="none"
            stroke="#4f8ea3"
            strokeLinecap="round"
            strokeWidth="3.5"
          />
        </svg>
      );
      break;
    case "bridge":
      // Hub glyph, OpenWrt style: a box with a row of ports.
      content = (
        <svg viewBox="0 0 48 48">
          <rect
            fill="none"
            height="20"
            rx="3"
            stroke="#27545c"
            strokeWidth="3.5"
            width="40"
            x="4"
            y="16"
          />
          <path
            d="M11 21v5M18 21v5M25 21v5M32 21v5"
            stroke="#4f8ea3"
            strokeLinecap="round"
            strokeWidth="3.5"
          />
          <path
            d="M10 10v3M17 10v3M24 10v3M31 10v3M38 10v3"
            stroke="#27545c"
            strokeLinecap="round"
            strokeWidth="3"
          />
        </svg>
      );
      break;
    default:
      content = (
        <svg viewBox="0 0 48 48">
          <path
            d="M12 9h24v17h-6v8H18v-8h-6z"
            fill="none"
            stroke="#27545c"
            strokeDasharray={kind === "logical" ? "5 4" : undefined}
            strokeLinejoin="round"
            strokeWidth="3.5"
          />
          <path
            d="M18 15v6M24 15v6M30 15v6"
            stroke="#4f8ea3"
            strokeLinecap="round"
            strokeWidth="3.5"
          />
        </svg>
      );
  }
  return (
    <span aria-hidden="true" className="ouchi-m3-interface-icon">
      {content}
    </span>
  );
}

function NetworkIcon() {
  return (
    <span aria-hidden="true" className="ouchi-m3-interface-icon">
      <svg viewBox="0 0 24 24">
        <g fill="none" stroke="#3a6ea5" strokeWidth="1.8">
          <circle cx="12" cy="5" r="2.6" />
          <circle cx="5" cy="19" r="2.6" />
          <circle cx="19" cy="19" r="2.6" />
          <path d="M10.5 7.2 6.5 16.8M13.5 7.2l4 9.6M7.6 19h8.8" />
        </g>
      </svg>
    </span>
  );
}

function RelationNameIcon() {
  return (
    <span aria-hidden="true" className="ouchi-m3-interface-icon">
      <svg viewBox="0 0 24 24">
        <g
          fill="none"
          stroke="#3a6ea5"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.9"
        >
          <path d="M4 8h13M13 4l4 4-4 4" />
          <path d="M20 16H7M11 12l-4 4 4 4" />
        </g>
      </svg>
    </span>
  );
}

const TABS: { id: Tab; label: string }[] = [
  { id: "networks", label: "ネットワーク" },
  { id: "devices", label: "デバイス" },
  { id: "services", label: "サービス" },
  { id: "relations", label: "関係" },
  { id: "plugins", label: "プラグイン" },
  { id: "settings", label: "共通設定" },
  { id: "utility", label: "ユーティリティ" },
];

interface Manage3PaneProps {
  activeTab?: ManageTab;
  externalSelection?: ManageSelection;
  onTabChange?: (tab: ManageTab) => void;
  data: PortalDataV2;
  apiBaseUrl: string;
  activeProjectId: number | null;
  savingDisabled?: boolean;
  onReloadData: () => Promise<void>;
  portalTitle?: string;
  onSavePortalTitle?: (title: string) => Promise<void>;
  onSaveStatusTimeout?: (seconds: number) => Promise<void>;
  utility?: {
    importFile?: LedgerImportFile;
    onApplyImport: () => void;
    onExportLedger: () => void;
    onRenumberDisplayOrder: (step: number) => void;
    onSelectImportFile: (event: ChangeEvent<HTMLInputElement>) => void;
    transferBusy: boolean;
    transferError?: string;
    transferNotice?: string;
  };
}

export function Manage3Pane({
  activeTab,
  externalSelection,
  onTabChange,
  data,
  apiBaseUrl,
  activeProjectId,
  savingDisabled = false,
  onReloadData,
  portalTitle = "",
  onSavePortalTitle,
  onSaveStatusTimeout,
  utility,
}: Manage3PaneProps) {
  const [innerTab, setInnerTab] = useState<Tab>("devices");
  const tab = activeTab ?? innerTab;
  const setTab = (next: Tab) => {
    setInnerTab(next);
    onTabChange?.(next);
  };
  const [selection, setSelection] = useState<Selection>();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  // Selection handed in from outside (IPAM): apply it whenever a
  // new object arrives, expanding the owning device for an
  // interface. Internal picking afterwards is untouched; data
  // changes alone never re-apply it.
  const dataRef = useRef(data);
  dataRef.current = data;
  useEffect(() => {
    if (!externalSelection) return;
    setSelection({ kind: externalSelection.kind, id: externalSelection.id });
    if (externalSelection.kind === "interface") {
      const iface = dataRef.current.interfaces.find(
        (item) => item.id === externalSelection.id,
      );
      if (iface) {
        setExpanded((prev) => ({ ...prev, [iface.deviceId]: true }));
      }
    }
  }, [externalSelection]);
  const [confirmDelete, setConfirmDelete] = useState<{
    kind: SelectionKind;
    id: string;
    label: string;
  }>();
  const [error, setError] = useState<string>();
  const [plugins, setPlugins] = useState<PluginViewData[]>([]);

  // Plugin property schemas drive extra categories in the
  // grid; refresh on mount and whenever the tab changes (a
  // plugin may have joined or been registered meanwhile).
  useEffect(() => {
    if (savingDisabled) {
      // Demo mode has no API behind it; fetching would only
      // leave a 404 in the static hosting.
      setPlugins([]);
      return;
    }
    let cancelled = false;
    fetchPlugins(apiBaseUrl)
      .then((list) => {
        if (!cancelled) setPlugins(list);
      })
      .catch(() => {
        if (!cancelled) setPlugins([]);
      });
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, tab, savingDisabled]);
  const [focus, setFocus] = useState<{ key: string; nonce: number }>();
  const [dragging, setDragging] = useState<{
    group: string;
    id: string;
  }>();
  const [dropTarget, setDropTarget] = useState<{
    group: string;
    id: string;
    before: boolean;
  }>();

  const fail = useCallback((cause: unknown) => {
    if (cause instanceof PortalApiError) {
      setError(
        cause.issues.length > 0
          ? cause.issues.map((issue) => issue.message).join(" / ")
          : cause.message,
      );
    } else {
      setError(
        cause instanceof Error ? cause.message : "保存に失敗しました",
      );
    }
  }, []);

  /** Run a mutation, reload, and surface failures. Rethrows so
   * editors can revert. */
  const mutate = useCallback(
    async (action: () => Promise<unknown>) => {
      setError(undefined);
      try {
        const result = await action();
        await onReloadData();
        return result;
      } catch (cause) {
        fail(cause);
        throw cause;
      }
    },
    [fail, onReloadData],
  );

  const ctx: Manage3Context = useMemo(
    () => ({
      data,
      plugins,
      saveDevice: (device, patch) =>
        mutate(() =>
          updateDevice(apiBaseUrl, device.id, {
            ...toDeviceInput(device),
            ...patch,
          }),
        ).then(() => undefined),
      saveInterface: (iface, patch) =>
        mutate(() =>
          updateInterface(apiBaseUrl, iface.id, {
            ...toInterfaceInput(iface),
            ...patch,
          }),
        ).then(() => undefined),
      saveService: (service, patch) =>
        mutate(() =>
          updateService(apiBaseUrl, service.id, {
            ...toServiceInput(service),
            ...patch,
          }),
        ).then(() => undefined),
      saveNetwork: (network, patch) =>
        mutate(() =>
          updateNetwork(apiBaseUrl, network.id, {
            ...toNetworkInput(network),
            ...patch,
          }),
        ).then(() => undefined),
      saveRelation: (relation, patch) =>
        mutate(() =>
          updateRelation(apiBaseUrl, relation.id, {
            ...toRelationInput(
              relation,
              relation.properties ?? {},
              relation.instructionProperties ?? {},
            ),
            ...patch,
          }),
        ).then(() => undefined),
      saveRelationName: (relationName, patch) =>
        mutate(() =>
          updateRelationName(apiBaseUrl, relationName.id, {
            name: relationName.name,
            color: relationName.color,
            lineStart: relationName.lineStart,
            lineEnd: relationName.lineEnd,
            sortOrder: relationName.sortOrder,
            ...patch,
          }),
        ).then(() => undefined),
    }),
    [apiBaseUrl, data, mutate, plugins],
  );

  const devices = useMemo(
    () =>
      [...data.devices].sort(
        (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0),
      ),
    [data.devices],
  );
  const interfacesOf = (deviceId: string) =>
    data.interfaces.filter((iface) => iface.deviceId === deviceId);

  /** Ordered ids per reorderable group, for drag & drop and
   * Alt+arrow moves. All groups are flat lists. */
  function groupIds(group: string): string[] {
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
    if (group === "services") {
      return [...data.services]
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
        .map((s) => s.id);
    }
    return [];
  }

  /** Persist a group's new order as sortOrder in steps of 10. */
  async function applyOrder(group: string, orderedIds: string[]) {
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
        } else if (group === "services") {
          for (const [index, id] of orderedIds.entries()) {
            const service = data.services.find((s) => s.id === id);
            if (service && service.sortOrder !== (index + 1) * 10) {
              await updateService(apiBaseUrl, id, {
                ...toServiceInput(service),
                sortOrder: (index + 1) * 10,
              });
            }
          }
        }
      });
    } catch {
      // mutate already surfaced the reason.
    }
  }

  function moveInGroup(group: string, id: string, delta: number) {
    const ids = groupIds(group);
    const from = ids.indexOf(id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= ids.length) return;
    const next = [...ids];
    next.splice(from, 1);
    next.splice(to, 0, id);
    void applyOrder(group, next);
  }

  function dropInGroup(
    group: string,
    targetId: string,
    before: boolean,
  ) {
    if (!dragging || dragging.group !== group) return;
    const ids = groupIds(group).filter((id) => id !== dragging.id);
    const at = ids.indexOf(targetId) + (before ? 0 : 1);
    ids.splice(at, 0, dragging.id);
    setDragging(undefined);
    setDropTarget(undefined);
    void applyOrder(group, ids);
  }

  /** Alt+↑↓ moves the selected row inside its group. */
  function onMiddleKeyDown(event: React.KeyboardEvent) {
    if (!event.altKey || !selection) return;
    const delta =
      event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (!delta) return;
    const group =
      selection.kind === "device"
        ? "devices"
        : selection.kind === "network"
          ? "networks"
          : selection.kind === "relationName"
            ? "relationNames"
            : selection.kind === "service"
              ? (() => {
                  const service = data.services.find(
                    (s) => s.id === selection.id,
                  );
                  const iface = data.interfaces.find(
                    (i) => i.id === service?.interfaceId,
                  );
                  return iface ? `services:${iface.deviceId}` : undefined;
                })()
              : undefined;
    if (!group) return;
    event.preventDefault();
    moveInGroup(group, selection.id, delta);
  }

  function select(kind: SelectionKind, id: string) {
    setSelection({ kind, id });
    setConfirmDelete(undefined);
  }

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
    // Open the new device's tree so the interface-add button
    // is right there for the next step.
    setExpanded((prev) => ({ ...prev, [String(created.id)]: true }));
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
    setExpanded((prev) => ({ ...prev, [device.id]: true }));
    select("interface", String(created.id));
    setFocus({ key: "name", nonce: Date.now() });
  }

  async function addService() {
    const parent = parentDeviceForService();
    const iface = parent ? interfacesOf(parent.id)[0] : undefined;
    if (!parent || !iface) {
      setError(
        "サービスを追加するには、インターフェースのあるデバイスを選んでください",
      );
      return;
    }
    const created = (await mutate(() =>
      createService(apiBaseUrl, {
        projectId: activeProjectId ?? undefined,
        interfaceId: Number(iface.id),
        petname: "新規サービス",
        port: 80,
        protocol: "tcp",
        scheme: "http",
      }),
    )) as { id: number };
    setExpanded((prev) => ({ ...prev, [parent.id]: true }));
    select("service", String(created.id));
    setFocus({ key: "petname", nonce: Date.now() });
  }

  function parentDeviceForService(): PortalDevice | undefined {
    if (selection?.kind === "device") {
      return devices.find((d) => d.id === selection.id);
    }
    if (selection?.kind === "service") {
      const service = data.services.find((s) => s.id === selection.id);
      const iface = data.interfaces.find(
        (i) => i.id === service?.interfaceId,
      );
      return devices.find((d) => d.id === iface?.deviceId);
    }
    if (selection?.kind === "interface") {
      const iface = data.interfaces.find((i) => i.id === selection.id);
      return devices.find((d) => d.id === iface?.deviceId);
    }
    return devices.find((d) => interfacesOf(d.id).length > 0);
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

  async function addRelation(relationNameId: string) {
    const endpoints = endpointList(ctx);
    const relationName = data.relationNames.find(
      (name) => name.id === relationNameId,
    )?.name;
    if (!relationName || endpoints.length < 2) {
      setError(
        "関係を追加するには、2つ以上の端点（インターフェース／サービス）が必要です",
      );
      return;
    }
    const parse = (value: string) => {
      const [kind, id] = value.split(":");
      return kind === "interface"
        ? { interfaceId: Number(id), serviceId: null }
        : { interfaceId: null, serviceId: Number(id) };
    };
    const from = parse(endpoints[0].value);
    const to = parse(endpoints[1].value);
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
    setExpanded((prev) => ({
      ...prev,
      [`rn:${relationNameId}`]: true,
    }));
    select("relation", String(created.id));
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
    // Same as a new device: open the tree so the relation-add
    // button is visible right away.
    setExpanded((prev) => ({ ...prev, [`rn:${created.id}`]: true }));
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

  const grid = gridForSelection();

  function gridForSelection(): { title: string; rows: PropertyRow[] } {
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
              title: `${endpointLabel(relation.fromInterfaceId, relation.fromServiceId)} → ${endpointLabel(relation.toInterfaceId, relation.toServiceId)}`,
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

  /** Why deleting this row is blocked, mirroring the server:
   * nothing cascades; dependents must be deleted first. */
  function deletionImpact(
    kind: SelectionKind,
    id: string,
  ): { text: string; blocked: boolean } | undefined {
    const relationsTouching = (
      interfaceIds: Set<string>,
      serviceIds: Set<string>,
    ) =>
      data.relations.filter(
        (r) =>
          (r.fromInterfaceId && interfaceIds.has(r.fromInterfaceId)) ||
          (r.toInterfaceId && interfaceIds.has(r.toInterfaceId)) ||
          (r.fromServiceId && serviceIds.has(r.fromServiceId)) ||
          (r.toServiceId && serviceIds.has(r.toServiceId)),
      ).length;
    const parts: string[] = [];
    if (kind === "device") {
      const ifaces = data.interfaces.filter((i) => i.deviceId === id);
      const services = data.services.filter((sv) =>
        ifaces.some((i) => i.id === sv.interfaceId),
      );
      const relations = relationsTouching(
        new Set(ifaces.map((i) => i.id)),
        new Set(services.map((sv) => sv.id)),
      );
      if (ifaces.length) parts.push(`I/F ${ifaces.length}`);
      if (services.length) parts.push(`サービス ${services.length}`);
      if (relations) parts.push(`関係 ${relations}`);
    } else if (kind === "service") {
      const relations = relationsTouching(new Set(), new Set([id]));
      if (relations) parts.push(`関係 ${relations}`);
    } else if (kind === "interface") {
      const services = data.services.filter(
        (sv) => sv.interfaceId === id,
      ).length;
      const relations = relationsTouching(new Set([id]), new Set());
      if (services) parts.push(`サービス ${services}`);
      if (relations) parts.push(`関係 ${relations}`);
    } else if (kind === "network") {
      const ifaces = data.interfaces.filter(
        (i) => i.networkId === id,
      ).length;
      if (ifaces) parts.push(`I/F ${ifaces}`);
    } else if (kind === "relationName") {
      const relations = data.relations.filter(
        (r) => r.relationNameId === id,
      ).length;
      if (relations) parts.push(`関係 ${relations}`);
    }
    if (parts.length === 0) return undefined;
    return {
      text: `${parts.join("・")} が紐づくため削除できません`,
      blocked: true,
    };
  }

  function middleRow(
    kind: SelectionKind,
    id: string,
    label: string,
    sublabel?: string,
    indent = false,
    expander?: { open: boolean; onToggle: () => void },
    dragGroup?: string,
    icon?: React.ReactNode,
  ) {
    const key = `${kind}:${id}`;
    const isSelected =
      selection?.kind === kind && selection.id === id;
    const isDragging =
      dragging?.group === dragGroup && dragging?.id === id;
    const dropClass =
      dropTarget?.group === dragGroup && dropTarget?.id === id
        ? dropTarget.before
          ? " drop-before"
          : " drop-after"
        : "";
    return (
      <div
        className={`ouchi-m3-item${indent ? " is-indent" : ""}${
          isSelected ? " is-selected" : ""
        }${isDragging ? " is-dragging" : ""}${dropClass}`}
        draggable={!!dragGroup && !savingDisabled}
        key={key}
        onDragEnd={() => {
          setDragging(undefined);
          setDropTarget(undefined);
        }}
        onDragOver={
          dragGroup
            ? (event) => {
                if (dragging?.group !== dragGroup) return;
                event.preventDefault();
                const rect =
                  event.currentTarget.getBoundingClientRect();
                setDropTarget({
                  group: dragGroup,
                  id,
                  before:
                    event.clientY < rect.top + rect.height / 2,
                });
              }
            : undefined
        }
        onDragStart={
          dragGroup
            ? (event) => {
                setDragging({ group: dragGroup, id });
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", key);
              }
            : undefined
        }
        onDrop={
          dragGroup
            ? (event) => {
                event.preventDefault();
                const rect =
                  event.currentTarget.getBoundingClientRect();
                dropInGroup(
                  dragGroup,
                  id,
                  event.clientY < rect.top + rect.height / 2,
                );
              }
            : undefined
        }
      >
        {expander ? (
          <button
            aria-expanded={expander.open}
            aria-label={expander.open ? "折りたたむ" : "展開する"}
            className="ouchi-m3-expander"
            onClick={expander.onToggle}
            type="button"
          >
            {expander.open ? "▼" : "▶"}
          </button>
        ) : (
          <span className="ouchi-m3-expander-spacer" />
        )}
        <button
          className="ouchi-m3-item-label"
          onClick={() => select(kind, id)}
          title={sublabel ? `${label} ${sublabel}` : label}
          type="button"
        >
          {icon}
          <span>{label}</span>
          {sublabel && <small>{sublabel}</small>}
        </button>
        <button
          aria-label={`${label}を削除`}
          className="ouchi-m3-delete"
          disabled={savingDisabled}
          onClick={() => setConfirmDelete({ kind, id, label })}
          type="button"
        >
          ✖
        </button>
      </div>
    );
  }

  function deviceTree() {
    return devices.map((device) => {
      const open = !!expanded[device.id];
      const children = interfacesOf(device.id).map((iface) =>
        middleRow(
          "interface",
          iface.id,
          iface.name,
          iface.ip || undefined,
          true,
          undefined,
          undefined,
          <InterfaceIcon key="icon" kind={iface.kind ?? "physical"} />,
        ),
      );
      return (
        <div key={device.id}>
          {middleRow(
            "device",
            device.id,
            device.petname || device.name,
            device.petname ? device.name : undefined,
            false,
            {
              open,
              onToggle: () =>
                setExpanded((prev) => ({
                  ...prev,
                  [device.id]: !prev[device.id],
                })),
            },
            "devices",
            <DeviceCategoryIcon
              category={device.category}
              key="icon"
            />,
          )}
          {open && (
            <>
              {children}
              <button
                className="ouchi-m3-add is-indent"
                disabled={savingDisabled}
                onClick={() => void addInterface(device)}
                type="button"
              >
                ＋ インターフェースを追加
              </button>
            </>
          )}
        </div>
      );
    });
  }

  return (
    <div className="ouchi-m3">
      {error && (
        <div className="ouchi-m3-error" role="alert">
          {error}
        </div>
      )}
      <div className="ouchi-m3-panes">
        <nav aria-label="管理タブ" className="ouchi-m3-tabs">
          {TABS.map((entry) => (
            <button
              aria-selected={tab === entry.id}
              className={tab === entry.id ? "is-active" : ""}
              key={entry.id}
              onClick={() => {
                setTab(entry.id);
                setConfirmDelete(undefined);
              }}
              role="tab"
              type="button"
            >
              {entry.label}
            </button>
          ))}
        </nav>

        {tab === "plugins" ? (
          <div className="ouchi-m3-own">
            <div className="ouchi-m3-grid-title">プラグイン</div>
            <PluginsTab activeProjectId={activeProjectId} saveDisabled={savingDisabled} />
          </div>
        ) : tab === "utility" && utility ? (
          <div className="ouchi-m3-own">
            <div className="ouchi-m3-grid-title">ユーティリティ</div>
            <UtilityTab
              data={data}
              hideRenumber
              importFile={utility.importFile}
              onApplyImport={utility.onApplyImport}
              onExportLedger={utility.onExportLedger}
              onRenumberDisplayOrder={utility.onRenumberDisplayOrder}
              onSelectImportFile={utility.onSelectImportFile}
              saveDisabled={savingDisabled}
              transferBusy={utility.transferBusy}
              transferError={utility.transferError}
              transferNotice={utility.transferNotice}
            />
          </div>
        ) : (
          <>
        <div
          aria-disabled={tab === "settings" || undefined}
          className={`ouchi-m3-middle${
            tab === "settings" ? " is-disabled" : ""
          }`}
          onKeyDown={onMiddleKeyDown}
        >
          <div className="ouchi-m3-list">
            {tab === "networks" && data.networks.length === 0 && (
              <p className="ouchi-m3-empty">
                ネットワークを追加してください。
              </p>
            )}
            {tab === "devices" && data.devices.length === 0 && (
              <p className="ouchi-m3-empty">
                デバイスを追加してください。
              </p>
            )}
            {tab === "services" && data.services.length === 0 && (
              <p className="ouchi-m3-empty">
                サービスを追加してください。
              </p>
            )}
            {tab === "relations" && data.relationNames.length === 0 && (
              <p className="ouchi-m3-empty">
                関係名を追加してください。
              </p>
            )}
            {tab === "devices" && deviceTree()}
            {tab === "services" &&
              [...data.services]
                .sort(
                  (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0),
                )
                .map((service) =>
                  middleRow(
                    "service",
                    service.id,
                    service.petname,
                    `${service.scheme} :${service.port}`,
                    false,
                    undefined,
                    "services",
                    <ServiceIcon
                      iconKey={service.iconKey ?? null}
                      key="icon"
                      size={26}
                    />,
                  ),
                )}
            {tab === "networks" &&
              [...data.networks]
                .sort(
                  (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0),
                )
                .map((network) =>
                  middleRow(
                    "network",
                    network.id,
                    network.name,
                    network.cidr,
                    false,
                    undefined,
                    "networks",
                    <NetworkIcon key="icon" />,
                  ),
                )}
            {tab === "relations" &&
              [...data.relationNames]
                .sort(
                  (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0),
                )
                .map((relationName) => {
                  const open = !!expanded[`rn:${relationName.id}`];
                  const children = data.relations.filter(
                    (r) => r.relationNameId === relationName.id,
                  );
                  return (
                    <div key={relationName.id}>
                      {middleRow(
                        "relationName",
                        relationName.id,
                        relationName.name,
                        `${children.length} 件`,
                        false,
                        {
                          open,
                          onToggle: () =>
                            setExpanded((prev) => ({
                              ...prev,
                              [`rn:${relationName.id}`]: !prev[
                                `rn:${relationName.id}`
                              ],
                            })),
                        },
                        "relationNames",
                        <RelationNameIcon key="icon" />,
                      )}
                      {open && (
                        <>
                          {children.map((relation) =>
                            middleRow(
                              "relation",
                              relation.id,
                              `${endpointLabel(relation.fromInterfaceId, relation.fromServiceId)} → ${endpointLabel(relation.toInterfaceId, relation.toServiceId)}`,
                              undefined,
                              true,
                            ),
                          )}
                          <button
                            className="ouchi-m3-add is-indent"
                            disabled={savingDisabled}
                            onClick={() =>
                              void addRelation(relationName.id)
                            }
                            type="button"
                          >
                            ＋ 関係を追加
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
          </div>
          <div className="ouchi-m3-middle-footer">
            {tab === "devices" && (
              <button
                className="ouchi-m3-add"
                disabled={savingDisabled}
                onClick={() => void addDevice()}
                type="button"
              >
                ＋ 新規デバイス
              </button>
            )}
            {tab === "services" && (
              <button
                className="ouchi-m3-add"
                disabled={savingDisabled}
                onClick={() => void addService()}
                type="button"
              >
                ＋ 新規サービス
              </button>
            )}
            {tab === "networks" && (
              <button
                className="ouchi-m3-add"
                disabled={savingDisabled}
                onClick={() => void addNetwork()}
                type="button"
              >
                ＋ 新規ネットワーク
              </button>
            )}
            {tab === "relations" && (
              <button
                className="ouchi-m3-add"
                disabled={savingDisabled}
                onClick={() => void addRelationName()}
                type="button"
              >
                ＋ 新規関係名
              </button>
            )}
          </div>
        </div>

        <PropertyGrid
          disabled={savingDisabled}
          focusKey={focus?.key}
          focusNonce={focus?.nonce}
          rows={grid.rows}
          title={grid.title}
        />
          </>
        )}
      </div>
      {confirmDelete &&
        (() => {
          const impact = deletionImpact(
            confirmDelete.kind,
            confirmDelete.id,
          );
          if (impact?.blocked) {
            return (
              <ManageDialog
                onClose={() => setConfirmDelete(undefined)}
                role="alertdialog"
                title="削除できません"
              >
                <div className="ouchi-manage-form">
                  <p>{impact.text}</p>
                  <div className="ouchi-manage-form-actions">
                    <button
                      onClick={() => setConfirmDelete(undefined)}
                      type="button"
                    >
                      OK
                    </button>
                  </div>
                </div>
              </ManageDialog>
            );
          }
          return (
            <ConfirmDialog
              confirmDisabled={savingDisabled}
              description={`${confirmDelete.label}を削除します。`}
              onCancel={() => setConfirmDelete(undefined)}
              onConfirm={() => {
                const { kind, id } = confirmDelete;
                setConfirmDelete(undefined);
                void remove(kind, id);
              }}
              title="削除しますか"
            />
          );
        })()}
    </div>
  );

  function endpointLabel(
    interfaceId: string | null,
    serviceId: string | null,
  ): string {
    if (serviceId) {
      return (
        data.services.find((s) => s.id === serviceId)?.petname ??
        serviceId
      );
    }
    const iface = data.interfaces.find((i) => i.id === interfaceId);
    const device = data.devices.find((d) => d.id === iface?.deviceId);
    return iface
      ? `${device?.petname || device?.name || ""} / ${iface.name}`
      : "?";
  }
}

function toNetworkInput(
  network: PortalDataV2["networks"][number],
): PortalNetworkInput {
  return {
    name: network.name,
    cidr: network.cidr ?? null,
    accent: network.accent,
    description: network.description ?? null,
    properties: network.properties ?? {},
    instructionProperties: network.instructionProperties ?? {},
    dhcpRanges: network.dhcpRanges ?? [],
    sortOrder: network.sortOrder,
  };
}

export function uniqueName(
  base: string,
  taken: string[],
  numericSuffix = false,
): string {
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = numericSuffix
      ? base.replace(/\d+$/, String(n))
      : `${base}-${n}`;
    if (!taken.includes(candidate)) return candidate;
  }
}
