import { Fragment, useEffect, useMemo, useRef, useState } from "react";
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
import { PluginActionMenuButton } from "./PluginActionMenu";
import {
  IpamRegisterDialog,
  type IpamRegisterChoice,
} from "./IpamRegisterDialog";
import type { PortalDataV2 } from "./types";
import type { ActiveIpsView, ActiveMacsView } from "./apiClient";
import { parseIpv4 } from "./validationFormats";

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
  /** Load the selected network's volatile active-IP list
   * (2026-12-17). Absent in demo mode: no active frames or
   * unknown badges. */
  fetchActiveIps?: (networkId: string) => Promise<ActiveIpsView>;
  /** Load the selected network's volatile active-MAC list
   * (2026-12-17). Absent in demo mode: no MAC lines in the
   * cell popup. */
  fetchActiveMacs?: (networkId: string) => Promise<ActiveMacsView>;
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
  fetchActiveIps,
  fetchActiveMacs,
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
  const [registerError, setRegisterError] = useState<string>();
  const [registering, setRegistering] = useState(false);
  // Volatile active-IP list of the selected network, polled like
  // the status view. Failures keep the previous snapshot.
  const [activeIps, setActiveIps] = useState<ActiveIpsView | null>(null);
  const activeNetworkId = network?.id;
  const fetchActiveIpsRef = useRef(fetchActiveIps);
  fetchActiveIpsRef.current = fetchActiveIps;
  const hasActiveIpsFetcher = fetchActiveIps !== undefined;
  useEffect(() => {
    setActiveIps(null);
    if (!hasActiveIpsFetcher || !activeNetworkId) {
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const view = await fetchActiveIpsRef.current!(activeNetworkId);
        if (!cancelled) {
          setActiveIps(view);
        }
      } catch {
        // Keep the previous snapshot on transient failures.
      }
    };
    void load();
    const timer = setInterval(() => void load(), 30000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [hasActiveIpsFetcher, activeNetworkId]);

  // Volatile active-MAC list of the selected network, polled
  // the same way. Only the hover popup reads it.
  const [activeMacs, setActiveMacs] = useState<ActiveMacsView | null>(null);
  const fetchActiveMacsRef = useRef(fetchActiveMacs);
  fetchActiveMacsRef.current = fetchActiveMacs;
  const hasActiveMacsFetcher = fetchActiveMacs !== undefined;
  useEffect(() => {
    setActiveMacs(null);
    if (!hasActiveMacsFetcher || !activeNetworkId) {
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const view = await fetchActiveMacsRef.current!(activeNetworkId);
        if (!cancelled) {
          setActiveMacs(view);
        }
      } catch {
        // Keep the previous snapshot on transient failures.
      }
    };
    void load();
    const timer = setInterval(() => void load(), 30000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [hasActiveMacsFetcher, activeNetworkId]);

  // Vendor names come from the bundled IEEE OUI table, loaded
  // as its own chunk only when there is a MAC to name.
  const [vendorByMac, setVendorByMac] = useState<Record<string, string>>({});
  const observedMacs =
    activeMacs && !activeMacs.stale
      ? activeMacs.entries.map((entry) => entry.mac)
      : [];
  const observedMacsKey = observedMacs.join(",");
  useEffect(() => {
    if (!observedMacsKey) {
      return;
    }
    let cancelled = false;
    void import("./oui").then(({ macVendorName }) => {
      if (cancelled) {
        return;
      }
      const resolved: Record<string, string> = {};
      for (const mac of observedMacsKey.split(",")) {
        const vendor = macVendorName(mac);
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
  // Fresh observed addresses get a blue frame on their cell,
  // registered or not. Unassigned ones outside the DHCP ranges
  // are drift and also carry a "?" badge; inside a DHCP
  // range an unassigned responder is expected, so no badge —
  // but the cell stays clickable for registration either way.
  // A stale list raises neither frames nor badges: it must not
  // keep marking devices that may be gone.
  const activeByIp = new Set<number>();
  const unassignedActiveByIp = new Set<number>();
  const unknownByIp = new Set<number>();
  if (activeIps && !activeIps.stale) {
    for (const entry of activeIps.addresses) {
      const parsed = parseIpv4(entry.ip);
      if (!parsed) {
        continue;
      }
      activeByIp.add(parsed.value);
      if (!entry.assigned) {
        unassignedActiveByIp.add(parsed.value);
        const inDhcpRange = (summary?.reserved ?? []).some(
          (interval) =>
            parsed.value >= interval.start && parsed.value <= interval.end,
        );
        if (!inDhcpRange) {
          unknownByIp.add(parsed.value);
        }
      }
    }
  }
  // Fresh MAC observations by IP, for the hover popup. A stale
  // list shows nothing: a lease table nobody refreshes must
  // not keep naming devices that may be gone.
  const macEntriesByIp = new Map<
    number,
    Array<{ mac: string; hostname?: string }>
  >();
  if (activeMacs && !activeMacs.stale) {
    for (const entry of activeMacs.entries) {
      if (!entry.ip) {
        continue;
      }
      const parsed = parseIpv4(entry.ip);
      if (!parsed) {
        continue;
      }
      const hostname = entry.sources.find(
        (source) => source.hostname,
      )?.hostname;
      const list = macEntriesByIp.get(parsed.value) ?? [];
      list.push(
        hostname ? { mac: entry.mac, hostname } : { mac: entry.mac },
      );
      macEntriesByIp.set(parsed.value, list);
    }
  }
  const unassignedActive = (activeIps?.addresses ?? []).filter(
    (entry) => !entry.assigned,
  );
  const staleSourceCount = (activeIps?.sources ?? []).filter(
    (source) => source.stale,
  ).length;

  return (
    <div className="ouchi-ipam-view">
      <header className="ouchi-ipam-header">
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

                {activeIps?.updatedAt && (
                  <p
                    className={`ouchi-ipam-active-freshness${
                      activeIps.stale ? " is-stale" : ""
                    }`}
                  >
                    アクティブIP 最終更新{" "}
                    {new Date(activeIps.updatedAt).toLocaleTimeString(
                      "ja-JP",
                      { hour12: false },
                    )}
                    （{activeIps.addresses.length}件、未登録{" "}
                    {unassignedActive.length}件
                    {activeIps.sources.length > 1
                      ? `、送信元${activeIps.sources.length}件${
                          staleSourceCount > 0 && !activeIps.stale
                            ? `（うち${staleSourceCount}件は古い情報）`
                            : ""
                        }`
                      : ""}
                    ）
                    {activeIps.stale
                      ? " 古い情報のため応答中表示なし"
                      : ""}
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
                          unassignedActiveByIp.has(cell.start)
                            ? " is-clickable"
                            : ""
                        }${
                          activeByIp.has(cell.start) ? " is-active" : ""
                        }${
                          unknownByIp.has(cell.start) ? " is-unknown" : ""
                        }`}
                        key={cell.start}
                        onClick={
                          cell.state === "used"
                            ? () => {
                                const entry = usedByIp.get(cell.start);
                                if (entry) {
                                  onOpenInterface?.(
                                    entry.deviceId,
                                    entry.interfaceId,
                                  );
                                }
                              }
                            : (cell.state === "free" ||
                                  unassignedActiveByIp.has(cell.start)) &&
                                network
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
                          macEntriesByIp.has(cell.start)
                            ? () => setHoverStart(cell.start)
                            : undefined
                        }
                        onMouseLeave={
                          cell.state === "used" ||
                          macEntriesByIp.has(cell.start)
                            ? () => setHoverStart(undefined)
                            : undefined
                        }
                      >
                        {cell.state !== "gap" ? cell.octet : ""}
                        {unknownByIp.has(cell.start) && (
                          <span
                            aria-label={`${ipv4ToString(cell.start)} は未登録のアクティブIP`}
                            className="ouchi-ipam-unknown-badge"
                          >
                            ?
                          </span>
                        )}
                        {hoverStart === cell.start &&
                          (usedByIp.get(cell.start) ||
                            macEntriesByIp.has(cell.start)) && (
                            <span className={popupClassName(index)}>
                              {usedByIp.get(cell.start) ? (
                                <>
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
                                    {usedByIp.get(cell.start)!.interfaceName}{" "}
                                    ・ {usedByIp.get(cell.start)!.ipText}
                                  </span>
                                </>
                              ) : (
                                <span className="ouchi-ipam-popup-title">
                                  {ipv4ToString(cell.start)}
                                </span>
                              )}
                              {(macEntriesByIp.get(cell.start) ?? []).map(
                                (entry) => (
                                  <Fragment key={entry.mac}>
                                    <span className="ouchi-ipam-popup-line">
                                      {entry.mac}
                                      {vendorByMac[entry.mac]
                                        ? ` ・ ${vendorByMac[entry.mac]}`
                                        : ""}
                                    </span>
                                    {entry.hostname ? (
                                      <span className="ouchi-ipam-popup-line">
                                        {entry.hostname}
                                      </span>
                                    ) : null}
                                  </Fragment>
                                ),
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
                  {activeIps?.updatedAt && !activeIps.stale && (
                    <>
                      <span>
                        <i className="is-active" />
                        応答中
                      </span>
                      <span>
                        <i className="is-unknown-badge">?</i>
                        未登録（応答中）
                      </span>
                    </>
                  )}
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
                  {unassignedActive.length > 0 && network && (
                    <section>
                      <h2>未登録のアクティブIP</h2>
                      <ul>
                        {unassignedActive.map((entry) => (
                          <li key={entry.ip}>
                            <span className="ouchi-ipam-ip">
                              {entry.ip}
                            </span>
                            <span>
                              {entry.sources.find((source) => source.mac)
                                ?.mac ?? ""}
                            </span>
                            <button
                              className="ouchi-ipam-register-button"
                              disabled={saveDisabled}
                              onClick={() =>
                                setFlow({
                                  type: "choose",
                                  ipText: entry.ip,
                                  networkId: network.id,
                                })
                              }
                              type="button"
                            >
                              登録
                            </button>
                          </li>
                        ))}
                      </ul>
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
