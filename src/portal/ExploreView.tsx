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
import {
  ExploreIcon,
  HelpCircleOutlineIcon,
  OpenInNewIcon,
} from "./icons";
import {
  OPEN_PORT_LABELS,
  openPortKinds,
  type OpenPortKind,
} from "./openPorts";
import { deviceName } from "./portalPresentation";
import { lastTerminalUsername } from "./terminal/TerminalScreen";
import { openTerminalWindow } from "./terminal/TerminalWindow";
import type { PortalDataV2 } from "./types";

// 探索 view (2026-12-22, route redesigned 2026-12-23, card
// mock 2026-12-24): volatile discovery fragments in three tabs
// (networks / interfaces / services) as cards. Only
// unregistered cards are shown; registered fragments are
// hidden. The observing device is the
// route's last device (empty route = reporter direct, shown
// blank unless self-identified upstream). No add buttons, no
// reporter filter bar, no jump counts. No detail pane: the
// card carries MAC/vendor, observing device name and reporter
// freshness, and unregistered cards carry a top-right
// hamburger menu （台帳に登録 / SSHで接続, 2026-12-27; the
// header band, management-style tabs and type match the
// other views; the state icon carries 未登録 under it).
// Cards carry a selection state
// (click to select); arriving from IPAM's 台帳に登録 selects
// and scrolls to that address's interface card. No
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
  /** Interface address to select and scroll to on arrival
   * (IPAM's 台帳に登録 jump). */
  focusIp?: string | null;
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
  focusIp,
}: ExploreViewProps) {
  const [tab, setTab] = useState<ExploreKind>("interfaces");
  const [registerRow, setRegisterRow] = useState<ExploreRow | null>(null);
  const [menuRow, setMenuRow] = useState<ExploreRow | null>(null);
  const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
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

  // Connect entries for an unregistered fragment: only the
  // ports observed open (2026-12-31). An interface card
  // carries the probed 22/80/443 of its address; a service
  // card carries its own endpoint when it is SSH/HTTP/HTTPS.
  // Networks have no host to connect to.
  const connectItems = (
    row: ExploreRow,
  ): Array<{ kind: OpenPortKind; host: string; port: number }> => {
    if (row.kind === "interfaces") {
      const host = row.iface!.ip;
      return openPortKinds(row.openPorts ?? []).map((kind) => ({
        kind,
        host,
        port: kind === "ssh" ? 22 : kind === "http" ? 80 : 443,
      }));
    }
    if (row.kind === "services") {
      const service = row.service!;
      if (service.protocol !== "tcp") return [];
      if (service.port === 22) {
        return [{ kind: "ssh", host: service.ip, port: 22 }];
      }
      const scheme =
        service.scheme ??
        (service.port === 80
          ? "http"
          : service.port === 443
            ? "https"
            : undefined);
      if (scheme) {
        return [{ kind: scheme, host: service.ip, port: service.port }];
      }
    }
    return [];
  };

  const rows = useMemo(() => exploreRows(data, discovery), [data, discovery]);

  // Arriving from IPAM: select that address's interface card
  // (unregistered first) and bring it into view once rendered.
  useEffect(() => {
    if (!focusIp) {
      return;
    }
    const matches = rows.interfaces.filter(
      (row) => row.iface!.ip === focusIp,
    );
    const target = matches.find((row) => !row.registered);
    if (!target) {
      return;
    }
    setTab("interfaces");
    setSelectedRowId(target.id);
    document
      .querySelector(
        `[data-explore-row-id="${CSS.escape(target.id)}"]`,
      )
      ?.scrollIntoView({ block: "center" });
  }, [focusIp, rows]);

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
  const counts = exploreCounts(rows);
  const visibleRows = rows[tab].filter((row) => !row.registered);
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
        <ExploreIcon className="ouchi-view-header-icon" size={24} />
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
                aria-pressed={selectedRowId === row.id}
                className={`ouchi-explore-card${selectedRowId === row.id ? " is-selected" : ""}`}
                data-explore-row-id={row.id}
                onClick={() =>
                  setSelectedRowId((current) =>
                    current === row.id ? null : row.id,
                  )
                }
              >
                <div className="ouchi-explore-card-top">
                  <span className="ouchi-explore-state">
                    <HelpCircleOutlineIcon size={24} />
                    <span className="ouchi-explore-state-label">未登録</span>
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
                {row.kind === "interfaces" &&
                  openPortKinds(row.openPorts ?? []).length > 0 && (
                    <div className="ouchi-explore-port-chips">
                      {openPortKinds(row.openPorts ?? []).map((kind) => (
                        <span
                          className="ouchi-explore-port-chip"
                          key={kind}
                        >
                          {OPEN_PORT_LABELS[kind]}
                        </span>
                      ))}
                    </div>
                  )}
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
            {connectItems(menuRow).length > 0 && (
              <div className="ouchi-connect-menu-heading">保守</div>
            )}
            {connectItems(menuRow).map((item) => (
              <button
                key={item.kind}
                onClick={() => {
                  setMenuRow(null);
                  if (item.kind === "ssh") {
                    openTerminalWindow({
                      host: item.host,
                      defaultUsername: lastTerminalUsername(),
                    });
                  } else {
                    const defaultPort = item.kind === "http" ? 80 : 443;
                    const portPart =
                      item.port === defaultPort ? "" : `:${item.port}`;
                    window.open(
                      `${item.kind}://${item.host}${portPart}/`,
                      "_blank",
                      "noopener",
                    );
                  }
                }}
                role="menuitem"
                type="button"
              >
                {item.kind === "ssh"
                  ? "SSHで接続"
                  : `${OPEN_PORT_LABELS[item.kind]}で開く`}
              </button>
            ))}
          </div>,
          document.body,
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
