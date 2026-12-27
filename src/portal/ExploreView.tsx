import "./styles/explore.css";
import "./styles/connect-menu.css";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { DiscoveryView } from "./apiClient";
import {
  exploreCounts,
  exploreRows,
  routeDevice,
  type ExploreKind,
  type ExploreRow,
} from "./exploreMatching";
import { ExploreRegisterDialog } from "./ExploreRegisterDialog";
import { CheckIcon, HelpIcon, OpenInNewIcon } from "./icons";
import { deviceName } from "./portalPresentation";
import {
  TerminalDialog,
  lastTerminalUsername,
} from "./terminal/TerminalDialog";
import type { PortalDataV2 } from "./types";

// 探索 view (2026-12-22, route redesigned 2026-12-23, card
// mock 2026-12-24): volatile discovery fragments in three tabs
// (networks / interfaces / services) as cards. Unregistered
// cards first; registered cards dimmed except their name link
// into the management screen. The observing device is the
// route's last device (empty route = reporter direct, shown
// blank unless self-identified upstream). No add buttons, no
// reporter filter bar, no jump counts. No detail pane: the
// card carries MAC/vendor, observing device name and reporter
// freshness, and unregistered cards carry a top-right
// hamburger menu （台帳に登録 / SSHで接続, 2026-12-27; the
// header band, management-style tabs and type match the
// other views, and the 未登録/登録済み chips are gone —
// the state icon carries it). No selection state. No
// explanatory text in the GUI.

const TABS: Array<{ kind: ExploreKind; label: string }> = [
  { kind: "networks", label: "ネットワーク" },
  { kind: "interfaces", label: "インターフェース" },
  { kind: "services", label: "サービス" },
];

export function exploreTimeLabel(updatedAt: string, now = Date.now()): string {
  const elapsedSeconds = Math.max(
    0,
    Math.floor((now - Date.parse(updatedAt)) / 1000),
  );
  if (elapsedSeconds < 60) return "たった今";
  if (elapsedSeconds < 3600) return `${Math.floor(elapsedSeconds / 60)}分前`;
  if (elapsedSeconds < 86400) {
    return `${Math.floor(elapsedSeconds / 3600)}時間前`;
  }
  return `${Math.floor(elapsedSeconds / 86400)}日前`;
}

function rowTitle(row: ExploreRow): string {
  if (row.kind === "networks") return row.network!.cidr;
  if (row.kind === "interfaces") return row.iface!.ip;
  return `${row.service!.ip}:${row.service!.port}/${row.service!.protocol}`;
}

interface ExploreViewProps {
  data: PortalDataV2;
  discovery: DiscoveryView | null;
  projectId: number | null;
  apiBaseUrl?: string;
  disabled?: boolean;
  onRegistered: () => Promise<void>;
  onOpenNetwork?: (networkId: string) => void;
  onOpenInterface?: (interfaceId: string) => void;
  onOpenService?: (serviceId: string) => void;
}

export function ExploreView({
  data,
  discovery,
  projectId,
  apiBaseUrl = "",
  disabled = false,
  onRegistered,
  onOpenNetwork,
  onOpenInterface,
  onOpenService,
}: ExploreViewProps) {
  const [tab, setTab] = useState<ExploreKind>("interfaces");
  const [registerRow, setRegisterRow] = useState<ExploreRow | null>(null);
  const [menuRow, setMenuRow] = useState<ExploreRow | null>(null);
  const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });
  const [sshTarget, setSshTarget] = useState<{ host: string } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuRow) return;
    const close = () => setMenuRow(null);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && !menuRef.current?.contains(target)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", close);
    };
  }, [menuRow]);

  // SSH destination for an unregistered fragment: the observed
  // IP, username asked inside the terminal (as IPAM's
  // unregistered IPs). Networks have no host to connect to.
  const sshDestination = (row: ExploreRow): { host: string } | null => {
    if (row.kind === "interfaces") return { host: row.iface!.ip };
    if (row.kind === "services") return { host: row.service!.ip };
    return null;
  };

  const rows = useMemo(() => exploreRows(data, discovery), [data, discovery]);

  // MAC vendor names come from the bundled IEEE OUI table,
  // loaded as its own chunk only when a fragment carries a
  // MAC (same shape as the IPAM view).
  const [vendorByMac, setVendorByMac] = useState<Record<string, string>>({});
  const observedMacsKey = (discovery?.interfaces ?? [])
    .map((fragment) => fragment.mac)
    .filter(Boolean)
    .join(",");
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
  const counts = exploreCounts(rows);
  const visibleRows = rows[tab];
  const reporterName = (pluginId: number): string =>
    discovery?.sources.find((source) => source.pluginId === pluginId)
      ?.pluginName ?? `プラグイン ${pluginId}`;
  const reporterFreshness = (pluginId: number): string => {
    const source = discovery?.sources.find(
      (item) => item.pluginId === pluginId,
    );
    return source ? exploreTimeLabel(source.updatedAt) : "";
  };
  const observerName = (row: ExploreRow): string => {
    const observerId = row.route[row.route.length - 1];
    if (observerId === undefined) return "";
    const device = routeDevice(data, observerId);
    return device ? deviceName(device) : "";
  };

  // The card name: resolved name only. Registered cards link
  // into the management screen; an unregistered service whose
  // device resolved shows the device name without a link.
  const nameCell = (row: ExploreRow): ReactNode => {
    if (row.kind === "networks" && row.resolvedNetwork) {
      const network = row.resolvedNetwork;
      return (
        <button
          className="ouchi-explore-name-link"
          onClick={(event) => {
            event.stopPropagation();
            onOpenNetwork?.(network.id);
          }}
          type="button"
        >
          <span className="ouchi-explore-name-link-label">{network.name}</span>
          <OpenInNewIcon size={20} />
        </button>
      );
    }
    if (row.kind === "interfaces" && row.resolvedInterface) {
      const iface = row.resolvedInterface;
      const device = data.devices.find((item) => item.id === iface.deviceId);
      return (
        <button
          className="ouchi-explore-name-link"
          onClick={(event) => {
            event.stopPropagation();
            onOpenInterface?.(iface.id);
          }}
          type="button"
        >
          <span className="ouchi-explore-name-link-label">
            {device ? deviceName(device) : ""}{" "}
            <span className="ouchi-explore-name-sub">{iface.name}</span>
          </span>
          <OpenInNewIcon size={20} />
        </button>
      );
    }
    if (row.kind === "services") {
      if (row.resolvedService) {
        const service = row.resolvedService;
        const device = data.devices.find(
          (item) => item.id === service.deviceId,
        );
        return (
          <button
            className="ouchi-explore-name-link"
            onClick={(event) => {
              event.stopPropagation();
              onOpenService?.(service.id);
            }}
            type="button"
          >
            <span className="ouchi-explore-name-link-label">
              {device ? deviceName(device) : ""}{" "}
              <span className="ouchi-explore-name-sub">
                / {service.petname}
              </span>
            </span>
            <OpenInNewIcon size={20} />
          </button>
        );
      }
      if (!row.registered && row.resolvedDevice) {
        return (
          <span className="ouchi-explore-name-plain">
            {deviceName(row.resolvedDevice)}
          </span>
        );
      }
    }
    return <span className="ouchi-explore-name-empty">—</span>;
  };

  return (
    <main className="ouchi-explore-view">
      <header className="ouchi-explore-head">
        <h1>探索</h1>
      </header>
      <div className="ouchi-explore-main">
        <div className="ouchi-explore-tabs" role="tablist">
          {TABS.map(({ kind, label }) => (
            <button
              aria-selected={tab === kind}
              className={tab === kind ? "is-active" : ""}
              key={kind}
              onClick={() => setTab(kind)}
              role="tab"
              type="button"
            >
              {label}
              {counts[kind] > 0 && (
                <span className="ouchi-explore-tab-badge">
                  {counts[kind]}
                </span>
              )}
            </button>
          ))}
        </div>
        <ul className="ouchi-explore-list">
          {visibleRows.map((row) => (
            <li key={row.id}>
              <div
                className={`ouchi-explore-card${row.registered ? " is-registered" : ""}`}
              >
                <div className="ouchi-explore-card-top">
                  <span
                    className={`ouchi-explore-state-icon ${row.registered ? "is-resolved" : "is-unresolved"}`}
                  >
                    {row.registered ? (
                      <CheckIcon size={30} />
                    ) : (
                      <HelpIcon size={30} />
                    )}
                  </span>
                  <span className="ouchi-explore-card-key">
                    {rowTitle(row)}
                  </span>
                  {!row.registered && (
                    <button
                      aria-expanded={menuRow?.id === row.id}
                      aria-haspopup="menu"
                      aria-label={`${rowTitle(row)}のメニュー`}
                      className="ouchi-connect-trigger"
                      onClick={(event) => {
                        event.stopPropagation();
                        if (menuRow?.id === row.id) {
                          setMenuRow(null);
                          return;
                        }
                        const rect =
                          event.currentTarget.getBoundingClientRect();
                        setMenuPosition({
                          top: rect.bottom + 4,
                          left: rect.right,
                        });
                        setMenuRow(row);
                      }}
                      type="button"
                    >
                      <svg
                        aria-hidden="true"
                        fill="none"
                        height="14"
                        stroke="currentColor"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="2.2"
                        viewBox="0 0 24 24"
                        width="14"
                      >
                        <path d="M4 7h16" />
                        <path d="M4 12h16" />
                        <path d="M4 17h16" />
                      </svg>
                    </button>
                  )}
                </div>
                <div className="ouchi-explore-card-name">
                  {nameCell(row)}
                  {row.service?.scheme && (
                    <span
                      className={`ouchi-explore-scheme is-${row.service.scheme}`}
                    >
                      {row.service.scheme.toUpperCase()}
                    </span>
                  )}
                </div>
                <dl className="ouchi-explore-card-detail">
                  {row.kind === "interfaces" && row.iface!.mac && (
                    <div>
                      <dt>MACアドレス</dt>
                      <dd className="ouchi-explore-card-mac-value">
                        {row.iface!.mac}
                      </dd>
                    </div>
                  )}
                  {row.kind === "interfaces" &&
                    row.iface!.mac &&
                    vendorByMac[row.iface!.mac] && (
                      <div>
                        <dt>ベンダー</dt>
                        <dd>
                          <strong>{vendorByMac[row.iface!.mac]}</strong>
                        </dd>
                      </div>
                    )}
                  {observerName(row) && (
                    <div>
                      <dt>観測デバイス</dt>
                      <dd>{observerName(row)}</dd>
                    </div>
                  )}
                  <div>
                    <dt>報告者</dt>
                    <dd>
                      {reporterName(row.pluginId)}
                      {reporterFreshness(row.pluginId) &&
                        `（${reporterFreshness(row.pluginId)}）`}
                    </dd>
                  </div>
                </dl>
              </div>
            </li>
          ))}
          {visibleRows.length === 0 && (
            <li className="ouchi-explore-empty">探索結果はありません</li>
          )}
        </ul>
      </div>
      {menuRow &&
        createPortal(
          <div
            className="ouchi-connect-menu"
            onClick={(event) => event.stopPropagation()}
            ref={menuRef}
            role="menu"
            style={{
              top: menuPosition.top,
              left: menuPosition.left,
              transform: "translateX(-100%)",
            }}
          >
            <button
              disabled={disabled || projectId === null}
              onClick={() => {
                setMenuRow(null);
                setRegisterRow(menuRow);
              }}
              role="menuitem"
              type="button"
            >
              台帳に登録
            </button>
            {sshDestination(menuRow) && (
              <button
                onClick={() => {
                  setSshTarget(sshDestination(menuRow));
                  setMenuRow(null);
                }}
                role="menuitem"
                type="button"
              >
                SSHで接続
              </button>
            )}
          </div>,
          document.body,
        )}
      {sshTarget && (
        <TerminalDialog
          onClose={() => setSshTarget(null)}
          target={{
            ...sshTarget,
            defaultUsername: lastTerminalUsername(),
          }}
        />
      )}
      {registerRow && projectId !== null && (
        <ExploreRegisterDialog
          apiBaseUrl={apiBaseUrl}
          data={data}
          onClose={() => setRegisterRow(null)}
          onRegistered={onRegistered}
          projectId={projectId}
          reporterName={reporterName(registerRow.pluginId)}
          row={registerRow}
        />
      )}
    </main>
  );
}
