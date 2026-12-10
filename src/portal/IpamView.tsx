import { useMemo, useState } from "react";
import "./styles/ipam-view.css";
import {
  IPAM_CATEGORY_LABELS,
  IPAM_CATEGORY_ORDER,
  ipamCells,
  ipamCrumbs,
  ipamInitialLevel,
  ipamNextLevel,
  ipamUsedInCell,
  ipv4ToString,
  summarizeIpam,
  type IpamLevel,
} from "./ipam";
import { sortNetworksForDisplay } from "./networkOrder";
import { EntityDialog } from "./EntityDialog";
import { PluginActionMenuButton } from "./PluginActionMenu";
import type { EntitySaveHandler } from "./entityDialogTypes";
import {
  IpamRegisterDialog,
  type IpamRegisterChoice,
} from "./IpamRegisterDialog";
import { generateId } from "./validation";
import type { PortalDataV2, PortalInterface } from "./types";

interface IpamViewProps {
  data: PortalDataV2;
  onSaveEntity?: EntitySaveHandler;
  saveDisabled?: boolean;
}

type IpamFlow =
  | { type: "choose"; ipText: string; networkId: string }
  | {
      type: "device";
      editingId?: string;
      initialInterfaces?: PortalInterface[];
      highlightInterfaceId?: string;
    };

const NETWORK_STORAGE_KEY = "ouchi.ipam.networkId.v1";

function loadStoredNetworkId(): string | undefined {
  try {
    return window.localStorage.getItem(NETWORK_STORAGE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

function storeNetworkId(id: string) {
  try {
    window.localStorage.setItem(NETWORK_STORAGE_KEY, id);
  } catch {
    // Storage may be unavailable; the selection just will not persist.
  }
}

/** Popup placement inside a grid cell: always above the cell so it
 * never sits under the mouse pointer; flip horizontally near the
 * grid's right edge. */
function popupClassName(index: number): string {
  const column = index % 16;
  return "ouchi-ipam-popup" + (column >= 12 ? " is-left" : "");
}

export function IpamView({
  data,
  onSaveEntity,
  saveDisabled = false,
}: IpamViewProps) {
  const networks = useMemo(
    () => sortNetworksForDisplay(data.networks),
    [data.networks],
  );
  const [selectedNetworkId, setSelectedNetworkId] = useState<
    string | undefined
  >(() => {
    const stored = loadStoredNetworkId();
    return networks.some((network) => network.id === stored)
      ? stored
      : networks[0]?.id;
  });
  const network =
    networks.find((item) => item.id === selectedNetworkId) ?? networks[0];
  const summary = useMemo(
    () => (network ? summarizeIpam(network, data) : undefined),
    [network, data],
  );
  const [level, setLevel] = useState<IpamLevel>(() =>
    summary ? ipamInitialLevel(summary.range.prefix) : 24,
  );
  const [focusValue, setFocusValue] = useState<number>(
    () => summary?.range.networkValue ?? 0,
  );
  const [viewNetworkId, setViewNetworkId] = useState<string | undefined>(
    network?.id,
  );
  const [hoverStart, setHoverStart] = useState<number | undefined>(undefined);
  const [flow, setFlow] = useState<IpamFlow | null>(null);

  function openDevice(deviceId: string) {
    setFlow({ type: "device", editingId: deviceId });
  }

  function handleRegisterNext(
    choice: IpamRegisterChoice,
    ipText: string,
    networkId: string,
  ) {
    const provisional: PortalInterface = {
      id: generateId("interface"),
      deviceId: choice.mode === "existing" ? choice.deviceId : "",
      name: "",
      networkId,
      ip: ipText,
    };
    if (choice.mode === "new") {
      setFlow({
        type: "device",
        initialInterfaces: [provisional],
        highlightInterfaceId: provisional.id,
      });
    } else {
      const existing = data.interfaces.filter(
        (iface) => iface.deviceId === choice.deviceId,
      );
      setFlow({
        type: "device",
        editingId: choice.deviceId,
        initialInterfaces: [...existing, provisional],
        highlightInterfaceId: provisional.id,
      });
    }
  }

  // When the selected network changes, restart at the level matching
  // its prefix, focused on its first address.
  if (network && summary && viewNetworkId !== network.id) {
    setViewNetworkId(network.id);
    setLevel(ipamInitialLevel(summary.range.prefix));
    setFocusValue(summary.range.networkValue);
    setHoverStart(undefined);
  }

  function selectNetwork(id: string) {
    setSelectedNetworkId(id);
    storeNetworkId(id);
  }

  const crumbs = summary ? ipamCrumbs(focusValue) : [];
  const cells = summary ? ipamCells(summary, level, focusValue) : [];
  const nextLevel = ipamNextLevel(level);
  const usedByIp = new Map(
    (summary?.used ?? []).map((entry) => [entry.ip, entry]),
  );

  return (
    <div className="ouchi-ipam-view">
      <header className="ouchi-ipam-header">
        <h1>IPアドレス管理</h1>
      </header>

      <div className="ouchi-ipam-body">
        {networks.length === 0 ? (
          <p className="ouchi-ipam-empty">
            ネットワークはまだ登録されていません。
          </p>
        ) : (
          <>
            <select
              aria-label="ネットワーク"
              className="ouchi-ipam-network-select"
              onChange={(event) => selectNetwork(event.target.value)}
              value={network?.id ?? ""}
            >
              {networks.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.cidr
                    ? `${item.name}（${item.cidr}）`
                    : `${item.name}（CIDRなし）`}
                </option>
              ))}
            </select>

            {!summary ? (
              <p className="ouchi-ipam-empty">
                このネットワークにはCIDRが設定されていないため、IPアドレス管理を表示できません。
              </p>
            ) : (
              <>
                <nav aria-label="階層" className="ouchi-ipam-crumbs">
                  {crumbs
                    .filter((crumb) => crumb.level <= level)
                    .map((crumb, index) => (
                      <span className="ouchi-ipam-crumb-wrap" key={crumb.level}>
                        {index > 0 && (
                          <span aria-hidden="true" className="ouchi-ipam-sep">
                            /
                          </span>
                        )}
                        {crumb.level < level ? (
                          <button
                            className="ouchi-ipam-crumb-link"
                            onClick={() => {
                              setHoverStart(undefined);
                              setLevel(crumb.level);
                              setFocusValue(crumb.blockStart);
                            }}
                            type="button"
                          >
                            {crumb.label}
                          </button>
                        ) : (
                          <span
                            aria-current="true"
                            className="ouchi-ipam-crumb-current"
                          >
                            {crumb.label}
                          </span>
                        )}
                      </span>
                    ))}
                </nav>

                <div className="ouchi-ipam-stats">
                  <div className="ouchi-ipam-stat">
                    <span>使用中</span>
                    <strong>
                      {summary.usedCount}
                      <small>アドレス</small>
                    </strong>
                  </div>
                  <div className="ouchi-ipam-stat">
                    <span>空き</span>
                    <strong>
                      {summary.freeCount}
                      <small>アドレス</small>
                    </strong>
                  </div>
                  <div className="ouchi-ipam-stat">
                    <span>予約（DHCP）</span>
                    <strong>
                      {summary.reservedCount}
                      <small>アドレス</small>
                    </strong>
                  </div>
                  <div className="ouchi-ipam-stat">
                    <span>使用率</span>
                    <strong>
                      {summary.usagePercent}
                      <small>%</small>
                    </strong>
                  </div>
                </div>

                <div
                  className={
                    level === 24
                      ? "ouchi-ipam-grid"
                      : "ouchi-ipam-grid is-blocks"
                  }
                >
                  {cells.map((cell, index) =>
                    level === 24 ? (
                      <div
                        className={`ouchi-ipam-cell is-${cell.state === "gap" ? "out" : cell.state}${
                          cell.state === "used" && usedByIp.get(cell.start)
                            ? ` is-cat-${usedByIp.get(cell.start)!.category}`
                            : ""
                        }${
                          cell.state === "used" || cell.state === "free"
                            ? " is-clickable"
                            : ""
                        }`}
                        key={cell.start}
                        onClick={
                          cell.state === "used"
                            ? () => {
                                const entry = usedByIp.get(cell.start);
                                if (entry) {
                                  openDevice(entry.deviceId);
                                }
                              }
                            : cell.state === "free" && network
                              ? () =>
                                  setFlow({
                                    type: "choose",
                                    ipText: ipv4ToString(cell.start),
                                    networkId: network.id,
                                  })
                              : undefined
                        }
                        onMouseEnter={
                          cell.state === "used"
                            ? () => setHoverStart(cell.start)
                            : undefined
                        }
                        onMouseLeave={
                          cell.state === "used"
                            ? () => setHoverStart(undefined)
                            : undefined
                        }
                      >
                        {cell.state !== "gap" ? cell.octet : ""}
                        {cell.state === "used" &&
                          hoverStart === cell.start &&
                          usedByIp.get(cell.start) && (
                            <span className={popupClassName(index)}>
                              <span className="ouchi-ipam-popup-title">
                                {usedByIp.get(cell.start)!.deviceName}
                                <span
                                  className={`ouchi-ipam-popup-chip is-cat-${usedByIp.get(cell.start)!.category}`}
                                >
                                  {
                                    IPAM_CATEGORY_LABELS[
                                      usedByIp.get(cell.start)!.category
                                    ]
                                  }
                                </span>
                              </span>
                              <span className="ouchi-ipam-popup-sub">
                                {usedByIp.get(cell.start)!.interfaceName} ・{" "}
                                {usedByIp.get(cell.start)!.ipText}
                              </span>
                            </span>
                          )}
                      </div>
                    ) : cell.outside ? (
                      <div className="ouchi-ipam-cell is-out" key={cell.start} />
                    ) : (
                      <button
                        className={
                          cell.usedCount > 0
                            ? "ouchi-ipam-cell is-block-used"
                            : cell.reservedCount > 0
                              ? "ouchi-ipam-cell is-block-reserved"
                              : "ouchi-ipam-cell is-block"
                        }
                        key={cell.start}
                        onClick={() => {
                          setHoverStart(undefined);
                          setFocusValue(cell.start);
                          if (nextLevel !== undefined) {
                            setLevel(nextLevel);
                          }
                        }}
                        onMouseEnter={() => setHoverStart(cell.start)}
                        onMouseLeave={() => setHoverStart(undefined)}
                        type="button"
                      >
                        <span className="ouchi-ipam-cell-octet">
                          {cell.octet}
                        </span>
                        {cell.usedCount > 0 && (
                          <span className="ouchi-ipam-cell-count">
                            使用 {cell.usedCount}
                          </span>
                        )}
                        {hoverStart === cell.start && (
                          <span className={popupClassName(index)}>
                            <span className="ouchi-ipam-popup-title">
                              {ipv4ToString(cell.start)}/{nextLevel}
                              {cell.usedCount > 0
                                ? `（使用 ${cell.usedCount}）`
                                : ""}
                            </span>
                            {ipamUsedInCell(summary, level, cell.start)
                              .slice(0, 5)
                              .map((entry) => (
                                <span
                                  className="ouchi-ipam-popup-line"
                                  key={entry.ip}
                                >
                                  {entry.ipText}　{entry.deviceName}（
                                  {entry.interfaceName}）
                                </span>
                              ))}
                            {ipamUsedInCell(summary, level, cell.start).length >
                              5 && (
                              <span className="ouchi-ipam-popup-more">
                                ほか{" "}
                                {ipamUsedInCell(summary, level, cell.start)
                                  .length - 5}{" "}
                                件
                              </span>
                            )}
                            {cell.usedCount === 0 &&
                              cell.reservedCount > 0 && (
                                <span className="ouchi-ipam-popup-line">
                                  DHCP予約 {cell.reservedCount} アドレス
                                </span>
                              )}
                            {cell.usedCount === 0 &&
                              cell.reservedCount === 0 && (
                                <span className="ouchi-ipam-popup-line">
                                  使用中なし
                                </span>
                              )}
                          </span>
                        )}
                      </button>
                    ),
                  )}
                </div>

                <div className="ouchi-ipam-legend">
                  {IPAM_CATEGORY_ORDER.map((category) => (
                    <span key={category}>
                      <i className={`is-cat-${category}`} />
                      {IPAM_CATEGORY_LABELS[category]}
                    </span>
                  ))}
                  <span>
                    <i className="is-free" />
                    空き
                  </span>
                  <span>
                    <i className="is-reserved" />
                    予約レンジ
                  </span>
                  <span>
                    <i className="is-edge" />
                    ネットワーク / ブロードキャスト
                  </span>
                  <span>
                    <i className="is-out" />
                    レンジ外
                  </span>
                  <span>その他 使用中</span>
                </div>

                {level === 24 && (
                <div className="ouchi-ipam-lists">
                  <section>
                    <h2>使用中</h2>
                    {summary.used.length === 0 ? (
                      <p className="ouchi-ipam-none">なし</p>
                    ) : (
                      <ul>
                        {summary.used.map((entry) => (
                          <li key={entry.ip}>
                            <span className="ouchi-ipam-ip">
                              {entry.ipText}
                            </span>
                            <span>
                              {entry.deviceName}（{entry.interfaceName}）
                            </span>
                            <PluginActionMenuButton
                              label={`${entry.interfaceName}へのプラグインアクション`}
                              target={{
                                type: "interface",
                                interfaceId: Number(entry.interfaceId),
                                deviceId: Number(entry.deviceId),
                              }}
                            />
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                  <section>
                    <h2>空きレンジ</h2>
                    {summary.freeRanges.length === 0 ? (
                      <p className="ouchi-ipam-none">なし</p>
                    ) : (
                      <ul>
                        {summary.freeRanges.map((freeRange) => (
                          <li key={freeRange.start}>
                            <span className="ouchi-ipam-ip">
                              {freeRange.start === freeRange.end
                                ? ipv4ToString(freeRange.start)
                                : `${ipv4ToString(freeRange.start)} – ${ipv4ToString(freeRange.end)}`}
                            </span>
                            <span>{freeRange.count}個</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </div>
                )}
              </>
            )}
          </>
        )}
      </div>

      {flow?.type === "choose" && (
        <IpamRegisterDialog
          devices={data.devices}
          ipText={flow.ipText}
          onClose={() => setFlow(null)}
          onNext={(choice) =>
            handleRegisterNext(choice, flow.ipText, flow.networkId)
          }
        />
      )}
      {flow?.type === "device" && (
        <EntityDialog
          data={data}
          editingId={flow.editingId}
          highlightInterfaceId={flow.highlightInterfaceId}
          initialInterfaces={flow.initialInterfaces}
          kind="device"
          onClose={() => setFlow(null)}
          onSave={(kind, entity) => {
            setFlow(null);
            onSaveEntity?.(kind, entity);
          }}
          saveDisabled={saveDisabled}
        />
      )}
    </div>
  );
}
