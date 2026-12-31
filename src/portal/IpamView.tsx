import { useEffect, useMemo, useState } from "react";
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
import { IpamIcon, OpenInNewIcon } from "./icons";
import { PluginActionMenuButton } from "./PluginActionMenu";
import {
  IpamRegisterDialog,
  type IpamRegisterChoice,
} from "./IpamRegisterDialog";
import type { PortalDataV2 } from "./types";
import type { DiscoveryView } from "./apiClient";
import { parseIpv4 } from "./validationFormats";
import { buildDeviceConnectUrls } from "./urls";
import {
  lastTerminalUsername,
  terminalTargetFrom,
} from "./terminal/TerminalScreen";
import { openTerminalWindow } from "./terminal/TerminalWindow";
import {
  OPEN_PORT_LABELS,
  PROBED_PORT_KINDS,
  openPortKinds,
} from "./openPorts";

interface IpamViewProps {
  data: PortalDataV2;
  /** Register a free address: creates the device (new mode) and
   * interface, then moves to the management screen. Rejects on
   * failure; the view stays and shows the error. */
  onRegisterIp?: (
    choice: IpamRegisterChoice,
    ipText: string,
    networkId: string,
  ) => Promise<void>;
  /** Open the owning interface in the management screen. */
  onOpenInterface?: (deviceId: string, interfaceId: string) => void;
  saveDisabled?: boolean;
  /** Volatile discovery fragments of the project. The IPAM
   * responding display derives from pochi's interface
   * fragments only (2026-12-27: the active-ips / active-macs
   * resources were abolished and unified into discovery).
   * Null in demo mode: no responding marks. */
  discovery?: DiscoveryView | null;
  /** Jump to the 探索 view. Registering a responding
   * unregistered address goes through 探索 only. */
  onOpenExplore?: (ip: string) => void;
}

type IpamFlow = { type: "choose"; ipText: string; networkId: string };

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
  onRegisterIp,
  onOpenInterface,
  saveDisabled = false,
  discovery = null,
  onOpenExplore,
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
  const [sshIpText, setSshIpText] = useState("");
  const [registerError, setRegisterError] = useState<string>();
  const [registering, setRegistering] = useState(false);
  // Context menu of a cell: a responding unregistered cell
  // （台帳に登録 / SSHで接続）, or a registered cell
  // （デバイスを編集 / SSHで接続, 2026-12-29 — the registered
  // cell used to jump straight to the management screen and
  // had no SSH entry, unlike the other views).
  const [cellMenu, setCellMenu] = useState<{
    kind: "used" | "responding";
    ipText: string;
    value: number;
    index: number;
  } | null>(null);
  useEffect(() => {
    if (!cellMenu) {
      return;
    }
    const onPointerDown = (event: MouseEvent) => {
      if (
        !(event.target as HTMLElement).closest(".ouchi-ipam-cell-menu")
      ) {
        setCellMenu(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setCellMenu(null);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [cellMenu]);

  async function handleRegisterNext(
    choice: IpamRegisterChoice,
    ipText: string,
    networkId: string,
  ) {
    if (saveDisabled || registering) {
      return;
    }
    setRegistering(true);
    setRegisterError(undefined);
    try {
      await onRegisterIp?.(choice, ipText, networkId);
      setFlow(null);
    } catch (cause) {
      setFlow(null);
      setRegisterError(
        cause instanceof Error ? cause.message : "登録に失敗しました",
      );
    } finally {
      setRegistering(false);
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
  // Responding display (2026-12-27 redesign): derived from
  // pochi's interface discovery fragments only — the sweep
  // observation. Lease-derived fragments (openwrt.local) are
  // not a liveness check and never mark a cell here; they
  // still appear in 探索. Registered cells show nothing; an
  // unregistered responder gets a blue dashed frame inside
  // the cell (no "?" badge). Freshness rule kept: fragments
  // of a stale source mark nothing (the server already drops
  // them from the read; the source check here keeps the rule
  // even for a hand-built view).
  const pochiSources = (discovery?.sources ?? []).filter(
    (source) => source.pluginName === "pochi.local",
  );
  const freshPochiPluginIds = new Set(
    pochiSources.filter((source) => !source.stale).map((s) => s.pluginId),
  );
  const registeredIpValues = new Set<number>();
  for (const iface of data.interfaces) {
    const parsed = iface.ip ? parseIpv4(iface.ip) : null;
    if (parsed) {
      registeredIpValues.add(parsed.value);
    }
  }
  const respondingByIp = new Map<
    number,
    { ip: string; value: number; mac?: string }
  >();
  const observedMacByIp = new Map<number, string>();
  let respondingCount = 0;
  if (summary) {
    const counted = new Set<number>();
    for (const fragment of discovery?.interfaces ?? []) {
      if (!freshPochiPluginIds.has(fragment.pluginId)) {
        continue;
      }
      const parsed = parseIpv4(fragment.ip);
      if (
        !parsed ||
        parsed.value < summary.range.networkValue ||
        parsed.value > summary.range.broadcastValue
      ) {
        continue;
      }
      if (!counted.has(parsed.value)) {
        counted.add(parsed.value);
        respondingCount += 1;
      }
      if (fragment.mac && !observedMacByIp.has(parsed.value)) {
        observedMacByIp.set(parsed.value, fragment.mac);
      }
      if (registeredIpValues.has(parsed.value)) {
        continue;
      }
      const existing = respondingByIp.get(parsed.value);
      if (!existing) {
        respondingByIp.set(parsed.value, {
          ip: fragment.ip,
          value: parsed.value,
          ...(fragment.mac ? { mac: fragment.mac } : {}),
        });
      } else if (!existing.mac && fragment.mac) {
        existing.mac = fragment.mac;
      }
    }
  }
  const unassignedActive = [...respondingByIp.values()].sort(
    (a, b) => a.value - b.value,
  );
  // Open probed ports (22/80/443, 2026-12-31) per address:
  // pochi's fresh service fragments only, same freshness rule
  // as the responding marks. Cell design is unchanged; the
  // ports show as tags in the hover and as connect entries in
  // the responding cell menu.
  const openPortsByIp = new Map<number, Set<number>>();
  for (const fragment of discovery?.services ?? []) {
    if (!freshPochiPluginIds.has(fragment.pluginId)) {
      continue;
    }
    if (
      fragment.protocol !== "tcp" ||
      !(fragment.port in PROBED_PORT_KINDS)
    ) {
      continue;
    }
    const parsed = parseIpv4(fragment.ip);
    if (!parsed || registeredIpValues.has(parsed.value)) {
      continue;
    }
    const ports = openPortsByIp.get(parsed.value) ?? new Set<number>();
    ports.add(fragment.port);
    openPortsByIp.set(parsed.value, ports);
  }
  const pochiUpdatedAt =
    pochiSources.length > 0
      ? pochiSources
          .map((source) => source.updatedAt)
          .sort()
          .at(-1)
      : undefined;
  const pochiStale =
    pochiSources.length > 0 && freshPochiPluginIds.size === 0;

  // Vendor names come from the bundled IEEE OUI table, loaded
  // as its own chunk only when there is a MAC to name.
  const [vendorByMac, setVendorByMac] = useState<Record<string, string>>({});
  const observedMacsKey = [
    ...unassignedActive.map((entry) => entry.mac),
    ...(summary?.used ?? []).map(
      (entry) => entry.mac ?? observedMacByIp.get(entry.ip),
    ),
  ]
    .filter(Boolean)
    .join(",");
  useEffect(() => {
    if (!observedMacsKey) {
      return;
    }
    let cancelled = false;
    void import("./oui").then(({ macVendorLabel }) => {
      if (cancelled) {
        return;
      }
      const resolved: Record<string, string> = {};
      for (const mac of observedMacsKey.split(",")) {
        const vendor = macVendorLabel(mac);
        if (vendor) {
          resolved[mac] = vendor;
        }
      }
      setVendorByMac(resolved);
    });
    return () => {
      cancelled = true;
    };
  }, [observedMacsKey]);

  // The registered cell menu's SSH entry resolves exactly
  // like the map / status device menus: the device's own
  // switches gate it (SSH off hides the entry and its 保守
  // heading), a jump device routes through the chain, and
  // the destination is the management IP. The admin web UI
  // entry those menus carry sits beside SSH here too
  // (2026-12-31), gated by the device's own admin switch.
  const connectForUsedCell = (value: number) => {
    const entry = usedByIp.get(value);
    const device = entry
      ? data.devices.find((item) => item.id === entry.deviceId)
      : undefined;
    if (!entry || !device) {
      return null;
    }
    const iface = data.interfaces.find(
      (item) => item.id === entry.interfaceId,
    );
    return buildDeviceConnectUrls(
      device,
      data.services.filter(
        (service) =>
          service.scheme === "ssh" && service.deviceId === device.id,
      ),
      iface,
      { devices: data.devices, interfaces: data.interfaces },
    );
  };

  return (
    <div className="ouchi-ipam-view">
      <header className="ouchi-ipam-header">
        <IpamIcon className="ouchi-view-header-icon" size={24} />
        <h1>IPアドレス管理</h1>
      </header>

      {registerError && (
        <div className="ouchi-ipam-error" role="alert">
          {registerError}
        </div>
      )}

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
                            ›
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

                {pochiUpdatedAt && (
                  <p
                    className={`ouchi-ipam-active-freshness${
                      pochiStale ? " is-stale" : ""
                    }`}
                  >
                    アクティブIP 最終更新{" "}
                    {new Date(pochiUpdatedAt).toLocaleTimeString(
                      "ja-JP",
                      { hour12: false },
                    )}
                    （{respondingCount}件、未登録 {unassignedActive.length}
                    件）
                    {pochiStale ? " 古い情報のため応答中表示なし" : ""}
                  </p>
                )}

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
                          cell.state === "used" ||
                          cell.state === "free" ||
                          respondingByIp.has(cell.start)
                            ? " is-clickable"
                            : ""
                        }${
                          respondingByIp.has(cell.start) &&
                          cell.state !== "used" &&
                          cell.state !== "edge" &&
                          cell.state !== "gap"
                            ? " is-responding"
                            : ""
                        }`}
                        key={cell.start}
                        onClick={
                          cell.state === "used" &&
                          usedByIp.get(cell.start)
                            ? () => {
                                const entry = usedByIp.get(cell.start)!;
                                setCellMenu((current) =>
                                  current?.value === cell.start
                                    ? null
                                    : {
                                        kind: "used",
                                        ipText: entry.ipText,
                                        value: cell.start,
                                        index,
                                      },
                                );
                              }
                            : respondingByIp.has(cell.start) &&
                                cell.state !== "edge" &&
                                cell.state !== "gap"
                              ? () => {
                                  const entry = respondingByIp.get(
                                    cell.start,
                                  )!;
                                  setCellMenu((current) =>
                                    current?.value === cell.start
                                      ? null
                                      : {
                                          kind: "responding",
                                          ipText: entry.ip,
                                          value: cell.start,
                                          index,
                                        },
                                  );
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
                          cell.state === "used" ||
                          (respondingByIp.has(cell.start) &&
                            cell.state !== "edge" &&
                            cell.state !== "gap")
                            ? () => setHoverStart(cell.start)
                            : undefined
                        }
                        onMouseLeave={
                          cell.state === "used" ||
                          (respondingByIp.has(cell.start) &&
                            cell.state !== "edge" &&
                            cell.state !== "gap")
                            ? () => setHoverStart(undefined)
                            : undefined
                        }
                      >
                        {cell.state !== "gap" ? cell.octet : ""}
                        {hoverStart === cell.start &&
                          cellMenu?.value !== cell.start &&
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
                              {(() => {
                                const mac =
                                  usedByIp.get(cell.start)!.mac ??
                                  observedMacByIp.get(cell.start);
                                return mac ? (
                                  <>
                                    <span className="ouchi-ipam-popup-sub">
                                      {mac}
                                    </span>
                                    {vendorByMac[mac] && (
                                      <span className="ouchi-ipam-popup-sub">
                                        {vendorByMac[mac]}
                                      </span>
                                    )}
                                  </>
                                ) : null;
                              })()}
                            </span>
                          )}
                        {hoverStart === cell.start &&
                          cellMenu?.value !== cell.start &&
                          respondingByIp.has(cell.start) &&
                          cell.state !== "edge" &&
                          cell.state !== "gap" && (
                            <span className={popupClassName(index)}>
                              <span className="ouchi-ipam-popup-title">
                                {respondingByIp.get(cell.start)!.ip}
                              </span>
                              {respondingByIp.get(cell.start)!.mac && (
                                <>
                                  <span className="ouchi-ipam-popup-sub">
                                    {respondingByIp.get(cell.start)!.mac}
                                  </span>
                                  {vendorByMac[
                                    respondingByIp.get(cell.start)!.mac!
                                  ] && (
                                    <span className="ouchi-ipam-popup-sub">
                                      {
                                        vendorByMac[
                                          respondingByIp.get(cell.start)!.mac!
                                        ]
                                      }
                                    </span>
                                  )}
                                </>
                              )}
                              {openPortKinds(
                                openPortsByIp.get(cell.start) ?? [],
                              ).length > 0 && (
                                <span className="ouchi-ipam-popup-port-tags">
                                  {openPortKinds(
                                    openPortsByIp.get(cell.start) ?? [],
                                  ).map((kind) => (
                                    <span
                                      className="ouchi-ipam-popup-port-tag"
                                      key={kind}
                                    >
                                      {OPEN_PORT_LABELS[kind]}
                                    </span>
                                  ))}
                                </span>
                              )}
                            </span>
                          )}
                        {cellMenu?.value === cell.start && (
                          <span
                            className={`ouchi-ipam-cell-menu${
                              index % 16 >= 12 ? " is-left" : ""
                            }${index >= 192 ? " is-up" : ""}`}
                            onClick={(event) => event.stopPropagation()}
                            role="menu"
                          >
                            {cellMenu.kind === "responding" ? (
                              <>
                                <button
                                  className="ouchi-ipam-cell-menu-jump"
                                  disabled={saveDisabled || !onOpenExplore}
                                  onClick={() => {
                                    setCellMenu(null);
                                    onOpenExplore?.(cellMenu.ipText);
                                  }}
                                  role="menuitem"
                                  type="button"
                                >
                                  <span>台帳に登録</span>
                                  <OpenInNewIcon size={18} />
                                </button>
                                {openPortKinds(
                                  openPortsByIp.get(cellMenu.value) ?? [],
                                ).length > 0 && (
                                  <span className="ouchi-ipam-cell-menu-heading">
                                    保守
                                  </span>
                                )}
                                {openPortKinds(
                                  openPortsByIp.get(cellMenu.value) ?? [],
                                ).map((kind) => (
                                  <button
                                    key={kind}
                                    onClick={() => {
                                      if (kind === "ssh") {
                                        openTerminalWindow({
                                          host: cellMenu.ipText,
                                          defaultUsername:
                                            lastTerminalUsername(),
                                        });
                                      } else {
                                        window.open(
                                          `${kind}://${cellMenu.ipText}/`,
                                          "_blank",
                                          "noopener",
                                        );
                                      }
                                      setCellMenu(null);
                                    }}
                                    role="menuitem"
                                    type="button"
                                  >
                                    {kind === "ssh"
                                      ? "SSHで接続"
                                      : `${OPEN_PORT_LABELS[kind]}で開く`}
                                  </button>
                                ))}
                              </>
                            ) : (
                              <>
                                <button
                                  className="ouchi-ipam-cell-menu-jump"
                                  disabled={!onOpenInterface}
                                  onClick={() => {
                                    const entry = usedByIp.get(
                                      cellMenu.value,
                                    );
                                    setCellMenu(null);
                                    if (entry) {
                                      onOpenInterface?.(
                                        entry.deviceId,
                                        entry.interfaceId,
                                      );
                                    }
                                  }}
                                  role="menuitem"
                                  type="button"
                                >
                                  <span>デバイスを編集</span>
                                  <OpenInNewIcon size={18} />
                                </button>
                                {(() => {
                                  const connect = connectForUsedCell(
                                    cellMenu.value,
                                  );
                                  const parsed = connect
                                    ? terminalTargetFrom(
                                        connect.sshUrl,
                                        connect.sshCommand,
                                      )
                                    : null;
                                  const hasSsh = Boolean(
                                    parsed ||
                                      connect?.sshUrl ||
                                      connect?.sshCommand,
                                  );
                                  if (!connect || (!hasSsh && !connect.webUrl)) {
                                    return null;
                                  }
                                  return (
                                    <>
                                      <span className="ouchi-ipam-cell-menu-heading">
                                        保守
                                      </span>
                                      {!hasSsh ? null : parsed ? (
                                        <button
                                          onClick={() => {
                                            openTerminalWindow(
                                              {
                                                ...parsed,
                                                defaultUsername:
                                                  parsed.username
                                                    ? undefined
                                                    : lastTerminalUsername(),
                                              },
                                              connect.sshDestinationLabel,
                                            );
                                            setCellMenu(null);
                                          }}
                                          role="menuitem"
                                          type="button"
                                        >
                                          SSHで接続
                                        </button>
                                      ) : connect.sshUrl ? (
                                        // Fallback only when the URL
                                        // cannot be parsed into a
                                        // terminal target (exotic
                                        // explicit serviceUrl), as in
                                        // the connect menu.
                                        <a
                                          href={connect.sshUrl}
                                          onClick={() => setCellMenu(null)}
                                          rel="noreferrer"
                                          role="menuitem"
                                          target="_blank"
                                        >
                                          SSHで接続
                                        </a>
                                      ) : (
                                        <button
                                          onClick={() => {
                                            void navigator.clipboard
                                              .writeText(
                                                connect.sshCommand!,
                                              )
                                              .catch(() => undefined);
                                            setCellMenu(null);
                                          }}
                                          role="menuitem"
                                          title={connect.sshCommand!}
                                          type="button"
                                        >
                                          SSHコマンドをコピー
                                        </button>
                                      )}
                                      {connect.webUrl && (
                                        <a
                                          className="ouchi-ipam-cell-menu-jump"
                                          href={connect.webUrl}
                                          onClick={() => setCellMenu(null)}
                                          rel="noreferrer"
                                          role="menuitem"
                                          target="_blank"
                                        >
                                          <span>管理画面を開く</span>
                                          <OpenInNewIcon size={18} />
                                        </a>
                                      )}
                                    </>
                                  );
                                })()}
                              </>
                            )}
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
                  <span>
                    <i className="is-responding" />
                    未登録（応答中）
                  </span>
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
                  {network && (
                    <section>
                      <h2>未登録のアクティブIP</h2>
                      {unassignedActive.length === 0 ? (
                        <p className="ouchi-ipam-none">なし</p>
                      ) : (
                      <ul>
                        {unassignedActive.map((entry) => (
                          <li key={entry.ip}>
                            <span className="ouchi-ipam-ip">
                              {entry.ip}
                            </span>
                            <span>{entry.mac ?? ""}</span>
                            <button
                              className="ouchi-ipam-ssh-button"
                              onClick={() =>
                                openTerminalWindow({
                                  host: entry.ip,
                                  defaultUsername: lastTerminalUsername(),
                                })
                              }
                              type="button"
                            >
                              SSHで接続
                            </button>
                            <button
                              className="ouchi-ipam-register-button"
                              disabled={saveDisabled || !onOpenExplore}
                              onClick={() => onOpenExplore?.(entry.ip)}
                              type="button"
                            >
                              登録
                            </button>
                          </li>
                        ))}
                      </ul>
                      )}
                      {/* The SSH entry stays visible even when no
                          fresh unassigned responder is known (other
                          network selected, list stale, portal just
                          restarted): type any address by hand. */}
                      <form
                        className="ouchi-ipam-ssh-manual"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const ip = sshIpText.trim();
                          if (parseIpv4(ip)) {
                            openTerminalWindow({
                              host: ip,
                              defaultUsername: lastTerminalUsername(),
                            });
                          }
                        }}
                      >
                        <input
                          aria-label="SSH接続先IPアドレス"
                          inputMode="decimal"
                          onChange={(event) =>
                            setSshIpText(event.target.value)
                          }
                          placeholder="192.168.0.5"
                          value={sshIpText}
                        />
                        <button
                          className="ouchi-ipam-ssh-button"
                          disabled={!parseIpv4(sshIpText.trim())}
                          type="submit"
                        >
                          SSHで接続
                        </button>
                      </form>
                    </section>
                  )}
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
            void handleRegisterNext(choice, flow.ipText, flow.networkId)
          }
        />
      )}
    </div>
  );
}
