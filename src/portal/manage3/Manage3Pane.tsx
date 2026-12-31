// Two-column management screen: tabs on top, then a fixed
// left list column and the right property editor for every
// entity tab, so the editor's left edge never moves. The
// devices tab stacks devices, interfaces, and services in
// three tiers in the left column (services are subordinate
// to devices), and the relations tab stacks relation names
// over the relations using the picked name. Edits save
// immediately; validation errors
// revert the editor and show the reason above.

import "../styles/manage-3pane.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import {
  PortalApiError,
  fetchPlugins,
  updateDevice,
  updateInterface,
  updateNetwork,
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
import type { PortalDataV2 } from "../types";
import type { ManageSelection, ManageTab } from "../managementTypes";
import { DeviceIcon } from "../DeviceCard";
import { NetworkIcon, ServiceIcon } from "../icons";
import { PropertyGrid } from "./PropertyGrid";
import { UtilityTab, type LedgerImportFile } from "../UtilityTab";
import { PluginsTab } from "../PluginsTab";
import { KeysTab } from "../terminal/KeysTab";
import { ConfirmDialog } from "../ConfirmDialog";
import { ManageDialog } from "../ManageDialog";
import { endpointList, type Manage3Context } from "./definitions";
import { RelationDraftEditor } from "./RelationDraftEditor";
import { InterfaceIcon, RelationNameIcon } from "./manageIcons";
import {
  deletionImpact,
  endpointLabel,
  ownerDeviceId,
  toNetworkInput,
  type Selection,
  type SelectionKind,
} from "./manageSelection";
import {
  ManageListRow,
  PaneHeader,
  type DragState,
  type DropState,
} from "./ManageListRow";
import { gridForSelection } from "./propertyGridFor";
import { applyOrder, groupIds } from "./reorder";
import { createManageActions } from "./manageActions";

type Tab = ManageTab;

const TABS: { id: Tab; label: string }[] = [
  { id: "networks", label: "ネットワーク" },
  { id: "devices", label: "デバイス" },
  { id: "relations", label: "関係" },
  { id: "plugins", label: "プラグイン" },
  { id: "keys", label: "鍵" },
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
  // The device whose interfaces and services fill the lower
  // left tiers. Picking a device, interface, or service moves it
  // to that selection's owning device.
  const [contextDeviceId, setContextDeviceId] = useState<string>();
  // The relation name whose relations fill the relations
  // tab's lower tier, mirroring contextDeviceId.
  const [contextRelationNameId, setContextRelationNameId] =
    useState<string>();
  // Switching tabs selects the top row of the new tab (the
  // lower tiers follow it: a device's interfaces/services, a
  // relation name's relations). Tabs without a list clear the
  // selection. A selection handed in from outside (IPAM, edit
  // menus) wins over the top row: a jump that changes the tab
  // and the selection together lands on the jump target, and
  // only a later plain tab switch returns to the top row.
  const dataRef = useRef(data);
  dataRef.current = data;
  const prevTabRef = useRef<Tab | undefined>(undefined);
  const prevExternalRef = useRef<ManageSelection | undefined>(undefined);
  useEffect(() => {
    const externalChanged = externalSelection !== prevExternalRef.current;
    const tabChanged = prevTabRef.current !== tab;
    prevExternalRef.current = externalSelection;
    prevTabRef.current = tab;
    if (!externalChanged && !tabChanged) return;
    setRelationDraft(undefined);
    const source = dataRef.current;
    const bySortOrder = <T extends { sortOrder?: number }>(rows: T[]) =>
      [...rows].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    const topRow =
      tab === "networks"
        ? bySortOrder(source.networks)[0]
        : tab === "devices"
          ? bySortOrder(source.devices)[0]
          : tab === "relations"
            ? bySortOrder(source.relationNames)[0]
            : undefined;
    const top: Selection | undefined = topRow && {
      kind:
        tab === "networks"
          ? "network"
          : tab === "devices"
            ? "device"
            : "relationName",
      id: topRow.id,
    };
    const next =
      externalChanged && externalSelection
        ? { kind: externalSelection.kind, id: externalSelection.id }
        : top;
    setSelection(next);
    if (!next) return;
    const owner = ownerDeviceId(source, next.kind, next.id);
    if (owner) setContextDeviceId(owner);
    if (next.kind === "relationName") {
      setContextRelationNameId(next.id);
    } else if (next.kind === "relation") {
      const relation = source.relations.find((r) => r.id === next.id);
      const name = source.relationNames.find(
        (n) => n.name === relation?.relationName,
      );
      if (name) setContextRelationNameId(name.id);
    }
  }, [tab, externalSelection]);
  // Unsaved relation draft: opened by 関係 ＋追加 and
  // registered only after both endpoints are picked.
  const [relationDraft, setRelationDraft] = useState<{
    relationName: string;
    nonce: number;
  }>();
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
  const [dragging, setDragging] = useState<DragState>();
  const [dropTarget, setDropTarget] = useState<DropState>();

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

  function moveInGroup(group: string, id: string, delta: number) {
    const ids = groupIds(data, devices, group);
    const from = ids.indexOf(id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= ids.length) return;
    const next = [...ids];
    next.splice(from, 1);
    next.splice(to, 0, id);
    void applyOrder({ data, apiBaseUrl, mutate, group, orderedIds: next });
  }

  function dropInGroup(
    group: string,
    targetId: string,
    before: boolean,
  ) {
    if (!dragging || dragging.group !== group) return;
    const ids = groupIds(data, devices, group).filter((id) => id !== dragging.id);
    const at = ids.indexOf(targetId) + (before ? 0 : 1);
    ids.splice(at, 0, dragging.id);
    setDragging(undefined);
    setDropTarget(undefined);
    void applyOrder({ data, apiBaseUrl, mutate, group, orderedIds: ids });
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
                  return service
                    ? `services:${service.deviceId}`
                    : undefined;
                })()
              : undefined;
    if (!group) return;
    event.preventDefault();
    moveInGroup(group, selection.id, delta);
  }

  function select(kind: SelectionKind, id: string) {
    setRelationDraft(undefined);
    setSelection({ kind, id });
    setConfirmDelete(undefined);
    const owner = ownerDeviceId(data, kind, id);
    if (owner) setContextDeviceId(owner);
    if (kind === "relationName") {
      setContextRelationNameId(id);
    } else if (kind === "relation") {
      const relation = data.relations.find((r) => r.id === id);
      const name = data.relationNames.find(
        (n) => n.name === relation?.relationName,
      );
      if (name) setContextRelationNameId(name.id);
    }
  }

  // The lower left tiers follow the selection's owner when it
  // has one (so moving a service to another device moves the
  // tiers with it); otherwise the last picked device stays.
  const effectiveContextDeviceId =
    (selection
      ? ownerDeviceId(data, selection.kind, selection.id)
      : undefined) ?? contextDeviceId;
  const contextDevice = devices.find(
    (device) => device.id === effectiveContextDeviceId,
  );
  const sortedRelationNames = useMemo(
    () =>
      [...data.relationNames].sort(
        (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0),
      ),
    [data.relationNames],
  );
  // The lower tier follows the selection when it names a
  // relation or relation name; otherwise the last picked
  // name stays, defaulting to the first so the tier is
  // never blank while names exist.
  const effectiveContextRelationNameId =
    (selection?.kind === "relationName"
      ? selection.id
      : selection?.kind === "relation"
        ? data.relationNames.find(
            (n) =>
              n.name ===
              data.relations.find((r) => r.id === selection.id)
                ?.relationName,
          )?.id
        : undefined) ??
    (sortedRelationNames.some((n) => n.id === contextRelationNameId)
      ? contextRelationNameId
      : sortedRelationNames[0]?.id);
  const contextRelationName = sortedRelationNames.find(
    (n) => n.id === effectiveContextRelationNameId,
  );

  const {
    addDevice,
    addInterface,
    addService,
    addNetwork,
    addRelation,
    addRelationName,
    remove,
  } = createManageActions({
    data,
    apiBaseUrl,
    activeProjectId,
    mutate,
    ctx,
    contextDevice,
    interfacesOf,
    selection,
    select,
    setContextDeviceId,
    setFocus,
    setError,
    setConfirmDelete,
    setSelection,
  });

  const grid = gridForSelection({
    tab,
    selection,
    data,
    ctx,
    plugins,
    activeProjectId,
    apiBaseUrl,
    mutate,
    portalTitle,
    onSavePortalTitle,
    onSaveStatusTimeout,
  });

  function listRow(
    kind: SelectionKind,
    id: string,
    label: string,
    sublabel?: string,
    dragGroup?: string,
    icon?: React.ReactNode,
    isContext = false,
  ) {
    return (
      <ManageListRow
        dragGroup={dragGroup}
        dragging={dragging}
        dropTarget={dropTarget}
        icon={icon}
        id={id}
        isContext={isContext}
        key={`${kind}:${id}`}
        kind={kind}
        label={label}
        onDelete={(k, i, l) => setConfirmDelete({ kind: k, id: i, label: l })}
        onDropInGroup={dropInGroup}
        onSelect={select}
        savingDisabled={savingDisabled}
        selected={selection?.kind === kind && selection.id === id}
        setDragging={setDragging}
        setDropTarget={setDropTarget}
        sublabel={sublabel}
      />
    );
  }

  function paneHeader(
    title: string,
    add?: {
      label: string;
      ariaLabel: string;
      onAdd: () => void;
      disabled?: boolean;
    },
  ) {
    return (
      <PaneHeader add={add} savingDisabled={savingDisabled} title={title} />
    );
  }

  function serviceRow(service: PortalDataV2["services"][number]) {
    return listRow(
      "service",
      service.id,
      service.petname,
      undefined,
      `services:${service.deviceId}`,
      <ServiceIcon
        iconKey={service.iconKey ?? null}
        key="icon"
        size={26}
      />,
    );
  }

  const sortedServices = [...data.services].sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0),
  );
  function leftList() {
    if (tab === "networks") {
      return (
        <>
          {paneHeader("ネットワーク", {
            label: "＋新規",
            ariaLabel: "新規ネットワーク",
            onAdd: () => void addNetwork(),
          })}
          <div className="ouchi-m3-list">
            {data.networks.length === 0 && (
              <p className="ouchi-m3-empty">
                ネットワークを追加してください。
              </p>
            )}
            {[...data.networks]
              .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
              .map((network) =>
                listRow(
                  "network",
                  network.id,
                  network.name,
                  network.cidr,
                  "networks",
                  <NetworkIcon key="icon" iconKey={network.iconKey} />,
                ),
              )}
          </div>
        </>
      );
    }
    if (tab === "devices") {
      const ownInterfaces = contextDevice
        ? interfacesOf(contextDevice.id)
        : [];
      const ownServices = contextDevice
        ? sortedServices.filter(
            (service) => service.deviceId === contextDevice.id,
          )
        : [];
      return (
        <>
          <div className="ouchi-m3-tier is-devices">
            {paneHeader("デバイス", {
              label: "＋新規",
              ariaLabel: "新規デバイス",
              onAdd: () => void addDevice(),
            })}
            <div className="ouchi-m3-list">
              {data.devices.length === 0 && (
                <p className="ouchi-m3-empty">
                  デバイスを追加してください。
                </p>
              )}
              {devices.map((device) =>
                listRow(
                  "device",
                  device.id,
                  device.petname || device.name,
                  undefined,
                  "devices",
                  <DeviceIcon
                    category={device.category}
                    iconKey={device.iconKey}
                    key="icon"
                    size={26}
                  />,
                  device.id === effectiveContextDeviceId,
                ),
              )}
            </div>
          </div>
          <div className="ouchi-m3-tier">
            {paneHeader("インターフェース", {
              label: "＋追加",
              ariaLabel: "インターフェースを追加",
              onAdd: () => {
                if (contextDevice) void addInterface(contextDevice);
              },
              disabled: !contextDevice,
            })}
            <div className="ouchi-m3-list">
              {ownInterfaces.map((iface) => {
                const isManagement =
                  contextDevice?.managementInterfaceId === iface.id;
                return listRow(
                  "interface",
                  iface.id,
                  isManagement ? `${iface.name}（管理）` : iface.name,
                  undefined,
                  undefined,
                  <InterfaceIcon
                    key="icon"
                    kind={iface.kind ?? "physical"}
                  />,
                );
              })}
            </div>
          </div>
          <div className="ouchi-m3-tier">
            {paneHeader("サービス", {
              label: "＋追加",
              ariaLabel: "新規サービス",
              onAdd: () => void addService(),
              disabled: !contextDevice,
            })}
            <div className="ouchi-m3-list">
              {ownServices.map((service) => serviceRow(service))}
            </div>
          </div>
        </>
      );
    }
    if (tab === "relations") {
      const ownRelations = contextRelationName
        ? data.relations.filter(
            (relation) =>
              relation.relationName === contextRelationName.name,
          )
        : [];
      return (
        <>
          <div className="ouchi-m3-tier is-relation-names">
            {paneHeader("関係名", {
              label: "＋新規",
              ariaLabel: "新規関係名",
              onAdd: () => void addRelationName(),
            })}
            <div className="ouchi-m3-list">
              {sortedRelationNames.length === 0 && (
                <p className="ouchi-m3-empty">
                  関係名を追加してください。
                </p>
              )}
              {sortedRelationNames.map((relationName) =>
                listRow(
                  "relationName",
                  relationName.id,
                  relationName.name,
                  `使用 ${relationName.relationCount}件`,
                  "relationNames",
                  <RelationNameIcon key="icon" />,
                  relationName.id === effectiveContextRelationNameId,
                ),
              )}
            </div>
          </div>
          <div className="ouchi-m3-tier">
            {paneHeader("関係", {
              label: "＋追加",
              ariaLabel: "関係を追加",
              onAdd: () => {
                if (!contextRelationName) return;
                if (endpointList(ctx).length < 2) {
                  setError(
                    "関係を追加するには、関係名と2つ以上の端点（インターフェース／サービス）が必要です",
                  );
                  return;
                }
                setError(undefined);
                setRelationDraft({
                  relationName: contextRelationName.name,
                  nonce: Date.now(),
                });
              },
              disabled: !contextRelationName,
            })}
            <div className="ouchi-m3-list">
              {contextRelationName && ownRelations.length === 0 && !relationDraft && (
                <p className="ouchi-m3-empty">
                  関係を追加してください。
                </p>
              )}
              {ownRelations.map((relation) =>
                listRow(
                  "relation",
                  relation.id,
                  `${endpointLabel(data, relation.fromInterfaceId, relation.fromServiceId)} → ${endpointLabel(data, relation.toInterfaceId, relation.toServiceId)}`,
                  undefined,
                  undefined,
                  <RelationNameIcon key="icon" />,
                ),
              )}
              {relationDraft && (
                <div className="ouchi-m3-item is-selected">
                  <span className="ouchi-m3-item-label">
                    <RelationNameIcon />
                    <span className="ouchi-m3-item-name">
                      新しい関係（未登録）
                    </span>
                  </span>
                </div>
              )}
            </div>
          </div>
        </>
      );
    }
    return null;
  }

  return (
    <div className="ouchi-m3">
      {error && (
        <div className="ouchi-m3-error" role="alert">
          {error}
        </div>
      )}
      <nav aria-label="管理タブ" className="ouchi-m3-tabs">
        {TABS.map((entry) => (
          <button
            aria-selected={tab === entry.id}
            className={tab === entry.id ? "is-active" : ""}
            key={entry.id}
            onClick={() => {
              setTab(entry.id);
              setRelationDraft(undefined);
              setConfirmDelete(undefined);
            }}
            role="tab"
            type="button"
          >
            {entry.label}
          </button>
        ))}
      </nav>
      <div className="ouchi-m3-panes">
        {tab === "plugins" ? (
          <div className="ouchi-m3-own">
            <div className="ouchi-m3-grid-title">プラグイン</div>
            <PluginsTab activeProjectId={activeProjectId} saveDisabled={savingDisabled} />
          </div>
        ) : tab === "keys" ? (
          <div className="ouchi-m3-own">
            <div className="ouchi-m3-grid-title">鍵</div>
            <KeysTab />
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
              className={`ouchi-m3-left${tab === "settings" ? " is-blank" : ""}`}
              onKeyDown={onMiddleKeyDown}
            >
              {leftList()}
            </div>
            {tab === "relations" && relationDraft ? (
              <RelationDraftEditor
                ctx={ctx}
                data={data}
                disabled={savingDisabled}
                initialRelationName={relationDraft.relationName}
                key={relationDraft.nonce}
                onCreate={async (relationName, from, to) => {
                  const created = await addRelation(
                    relationName,
                    from,
                    to,
                  );
                  if (created) setRelationDraft(undefined);
                  return created;
                }}
              />
            ) : (
            <PropertyGrid
              // Remount on selection change so category
              // open/closed state returns to its initial
              // layout for the newly selected entity.
              key={`${tab}:${
                selection ? `${selection.kind}:${selection.id}` : "none"
              }`}
              disabled={savingDisabled}
              focusKey={focus?.key}
              focusNonce={focus?.nonce}
              rows={grid.rows}
              title={grid.title}
            />
            )}
          </>
        )}
      </div>
      {confirmDelete &&
        (() => {
          const impact = deletionImpact(
            data,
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

}
