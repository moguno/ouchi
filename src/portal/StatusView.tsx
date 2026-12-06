import "./styles/status-view.css";
import { useEffect, useRef, useState } from "react";
import { deviceName, serviceName } from "./portalPresentation";
import { sortNetworksForDisplay } from "./networkOrder";
import {
  formatElapsed,
  resolveStatusCardKeys,
  statusPropertyRows,
  statusBubbleMaps,
  type StatusEntryView,
  type StatusPropertyValue,
  type StatusResponseView,
} from "./statusPresentation";
import type {
  PortalDataV2,
  PortalDevice,
  PortalService,
  StatusCardKey,
} from "./types";
import { iconifyIconUrl, parseIconReference } from "./iconCatalog";


type ChipKind = "ok" | "warning" | "alert" | "timeout" | "none";

interface Chip {
  kind: ChipKind;
  label: string;
}

const SEVERITY: Record<string, number> = {
  healthy: 0,
  debug: 1,
  info: 2,
  notice: 3,
  warning: 4,
  err: 5,
  crit: 6,
  alert: 7,
  emerg: 8,
};

/** The chip for one entry on its own (no aggregation). Mirrors the
 * bubble priority: a reported err+ stays red even when timed out;
 * a timeout below err reads as the purple unknown state; nothing
 * reported yet reads as 未報告. */
export function statusChip(entry: StatusEntryView | undefined): Chip {
  if (!entry) {
    return { kind: "none", label: "未報告" };
  }
  if (entry.level === null) {
    // Monitored but silent since startup: the unknown state, same
    // as the board's purple bubble. Without a timeout judgement the
    // entry simply has nothing yet.
    return entry.timedOut
      ? { kind: "timeout", label: "ステータス不明" }
      : { kind: "none", label: "未報告" };
  }
  const severity = SEVERITY[entry.level] ?? 0;
  if (entry.timedOut && severity < SEVERITY.err) {
    return { kind: "timeout", label: "ステータス不明" };
  }
  if (severity >= SEVERITY.err) return { kind: "alert", label: entry.level };
  if (severity === SEVERITY.warning) {
    return { kind: "warning", label: entry.level };
  }
  return { kind: "ok", label: entry.level };
}

function ChipView({ chip }: { chip: Chip }) {
  return (
    <span className={`ouchi-status-chip ouchi-status-chip--${chip.kind}`}>
      {chip.label}
    </span>
  );
}

/** One property value as display lines: scalars are one line,
 * arrays stack one labelled line per element (sda / sdb / …).
 * Every line is uniformly two rows when it carries a gauge
 * (2026-12-05): the value sits right-aligned on the first row —
 * its position never depends on the label's length — and the
 * meter takes the second row. Long strings never wrap; they
 * truncate with an ellipsis and read in full via the tooltip. */
/** The icon a string property may carry (an ouchi icon
 * identifier, e.g. an OS logo): rendered small beside the text.
 * Anything that does not resolve to an Iconify image renders
 * nothing — a metric row never shows a placeholder. */
function MetricIcon({ icon }: { icon: string }) {
  const parsed = parseIconReference(icon);
  const src = parsed.kind === "iconify" ? iconifyIconUrl(parsed.id) : null;
  if (!src) {
    return null;
  }
  return (
    <img
      alt=""
      className="ouchi-status-metric-icon"
      onError={(event) => {
        event.currentTarget.style.display = "none";
      }}
      src={src}
    />
  );
}

function PropertyValueLines({ value }: { value: StatusPropertyValue }) {
  const rows = statusPropertyRows(value);
  return (
    <span className="ouchi-status-metric-value">
      {rows.map((row, index) => (
        <span
          className="ouchi-status-metric-item"
          key={row.label ?? index}
        >
          <span className="ouchi-status-metric-line">
            {row.label && (
              <span
                className="ouchi-status-metric-label"
                title={row.label}
              >
                {row.label}
              </span>
            )}
            <span
              className={
                row.wrap
                  ? "ouchi-status-metric-text ouchi-status-metric-text--long"
                  : "ouchi-status-metric-text"
              }
              title={row.text}
            >
              {row.icon && <MetricIcon icon={row.icon} />}
              {row.text}
            </span>
          </span>
          {row.ratio !== undefined && (
            <span aria-hidden="true" className="ouchi-status-meter">
              <span
                className="ouchi-status-meter-fill"
                style={{
                  width: `${Math.min(100, Math.max(0, row.ratio * 100))}%`,
                }}
              />
            </span>
          )}
        </span>
      ))}
    </span>
  );
}

function MetricValue({
  entry,
  propertyKey,
}: {
  entry: StatusEntryView | undefined;
  propertyKey: string;
}) {
  const value = entry?.properties?.[propertyKey];
  if (!entry || entry.timedOut || !value) {
    return <span className="ouchi-status-metric-value">—</span>;
  }
  return <PropertyValueLines value={value} />;
}

/**
 * The status view (2026-12-05 design): an overview of device cards
 * for comparing reported metrics side by side — which machine has
 * room for the next service. Cards are devices; metrics run down
 * the card so the same row can be compared across cards.
 * Read-only; statuses are volatile. Clicking a card opens the
 * detail popup with the full, untruncated status and spec
 * (2026-12-06) — the earlier below-the-grid profile stays gone.
 */
export function StatusView({
  data,
  status,
  cardKeys,
  onOpenMonitoringSettings,
}: {
  data: PortalDataV2;
  status: StatusResponseView | null;
  /** Display profile: property keys shown on the overview cards.
   * Empty shows nothing; a "*" entry expands to every reported
   * key the profile does not name (resolveStatusCardKeys). */
  cardKeys: StatusCardKey[];
  /** Jump to the monitoring tab of the management view, offered
   * by the hidden-reports warning below. */
  onOpenMonitoringSettings?: () => void;
}) {
  const [detailDeviceId, setDetailDeviceId] = useState<string | null>(
    null,
  );
  const deviceEntries = new Map(
    (status?.devices ?? []).map((entry) => [entry.id, entry]),
  );
  const serviceEntries = new Map(
    (status?.services ?? []).map((entry) => [entry.id, entry]),
  );
  const interfacesByDevice = new Map<string, typeof data.interfaces>();
  for (const iface of data.interfaces) {
    const list = interfacesByDevice.get(iface.deviceId) ?? [];
    list.push(iface);
    interfacesByDevice.set(iface.deviceId, list);
  }
  const servicesByDevice = new Map<string, PortalService[]>();
  for (const service of data.services) {
    const iface = data.interfaces.find((item) => item.id === service.interfaceId);
    if (!iface) continue;
    const list = servicesByDevice.get(iface.deviceId) ?? [];
    list.push(service);
    servicesByDevice.set(iface.deviceId, list);
  }
  const devices = [...data.devices].sort(
    (a, b) =>
      (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
      deviceName(a).localeCompare(deviceName(b), "ja"),
  );
  // Cards are sectioned by network, launcher-style (2026-12-05):
  // a device appears under every network it has an interface on,
  // and devices without a networked interface gather at the end.
  const networkGroups = (() => {
    const knownNetworkIds = new Set(data.networks.map((n) => n.id));
    const groups: Array<{
      key: string;
      name: string;
      cidr?: string;
      accent?: string;
      devices: PortalDevice[];
    }> = [];
    for (const network of sortNetworksForDisplay(data.networks)) {
      const members = devices.filter((device) =>
        (interfacesByDevice.get(device.id) ?? []).some(
          (iface) => iface.networkId === network.id,
        ),
      );
      if (members.length > 0) {
        groups.push({
          key: network.id,
          name: network.name,
          cidr: network.cidr,
          accent: network.accent,
          devices: members,
        });
      }
    }
    const noNetwork = devices.filter(
      (device) =>
        !(interfacesByDevice.get(device.id) ?? []).some(
          (iface) => iface.networkId && knownNetworkIds.has(iface.networkId),
        ),
    );
    if (noNetwork.length > 0) {
      groups.push({
        key: "__none__",
        name: "ネットワークなし",
        devices: noNetwork,
      });
    }
    return groups;
  })();
  const interfaceEntries = new Map<number, StatusEntryView>();
  for (const entry of status?.interfaces ?? []) {
    interfaceEntries.set(entry.id, entry);
  }

  const bubbleMaps = status ? statusBubbleMaps(status) : null;

  // The header chip for a device, shared by the card and the
  // detail dialog: it follows the board bubble for this device
  // (same aggregation and priority); the label is the aggregated
  // level.
  const chipFor = (
    device: PortalDevice,
    entry: StatusEntryView | undefined,
    services: PortalService[],
  ): Chip => {
    const bubble = bubbleMaps?.byDevice.get(device.id);
    let chip: Chip;
    if (bubble?.kind === "timeout") {
      chip = { kind: "timeout", label: "ステータス不明" };
    } else if (bubble?.kind === "alert") {
      chip = { kind: "alert", label: entry?.aggregatedLevel ?? "err" };
    } else if (bubble?.kind === "warning") {
      chip = { kind: "warning", label: "warning" };
    } else if (!entry || entry.level === null) {
      // No device status to show. When a status is expected (an
      // information-retrieval interface is configured) silence is
      // the unknown state; otherwise fall back to the children's
      // reported levels, then to 未報告.
      const statusExpected =
        entry?.statusExpected ?? Boolean(device.infoInterfaceId);
      const childLevels = [
        ...(interfacesByDevice.get(device.id) ?? [])
          .filter((iface) => iface.monitorEnabled)
          .map((iface) => interfaceEntries.get(Number(iface.id))?.level),
        ...services
          .filter((service) => service.monitorEnabled)
          .map((service) => serviceEntries.get(Number(service.id))?.level),
      ].filter((level): level is string => Boolean(level));
      if (statusExpected) {
        chip = { kind: "timeout", label: "ステータス不明" };
      } else if (childLevels.length > 0) {
        const worst = childLevels.reduce((a, b) =>
          (SEVERITY[b] ?? 0) > (SEVERITY[a] ?? 0) ? b : a,
        );
        chip = statusChip({
          id: 0,
          level: worst,
          effectiveLevel: worst,
          timedOut: false,
        });
      } else {
        const monitored =
          (interfacesByDevice.get(device.id) ?? []).some(
            (iface) => iface.monitorEnabled,
          ) || services.some((service) => service.monitorEnabled);
        chip = monitored
          ? { kind: "timeout", label: "ステータス不明" }
          : { kind: "none", label: "未報告" };
      }
    } else {
      chip = statusChip(entry);
    }
    return chip;
  };

  const cardFor = (device: PortalDevice) => {
    const entry = deviceEntries.get(Number(device.id));
    const services = servicesByDevice.get(device.id) ?? [];
    const chip = chipFor(device, entry, services);
    const bubble = bubbleMaps?.byDevice.get(device.id);
    const keys = resolveStatusCardKeys(
      cardKeys,
      Object.keys(entry?.properties ?? {}),
    );
    const ifaces = interfacesByDevice.get(device.id) ?? [];
    const statusExpected =
      entry?.statusExpected ?? Boolean(device.infoInterfaceId);
    const stale =
      bubble?.kind === "timeout" || (statusExpected && entry?.timedOut);
    return (
      <article
        className={`ouchi-status-card${stale ? " is-stale" : ""}`}
        key={device.id}
        onClick={() => setDetailDeviceId(device.id)}
      >
        <header>
          <h3>{deviceName(device)}</h3>
          <ChipView chip={chip} />
        </header>
        <p className="ouchi-status-card-sub">
          {ifaces.length > 0
            ? ifaces.map((iface) => iface.ip).join(" / ")
            : "インターフェースなし"}
          {statusExpected && entry?.timedOut && entry.level !== null
            ? ` ・ 最終受信 ${entry.lastModified ? formatElapsed(Date.now() - Date.parse(entry.lastModified)) : ""}`
            : ""}
        </p>
        <dl className="ouchi-status-metrics">
          {keys.map((cardKey) => (
            <div className="ouchi-status-metric-row" key={cardKey.key}>
              <dt title={cardKey.label ?? cardKey.key}>
                {cardKey.label ?? cardKey.key}
              </dt>
              <dd>
                <MetricValue entry={entry} propertyKey={cardKey.key} />
              </dd>
            </div>
          ))}
          {keys.length === 0 && (
            <p className="ouchi-status-empty">表示する指標がありません</p>
          )}
        </dl>
      </article>
    );
  };

  const detailDevice = detailDeviceId
    ? data.devices.find((device) => device.id === detailDeviceId)
    : undefined;

  // Reports are arriving but the display profile hides every
  // metric (typically: the profile is unset). Warn once at the
  // top instead of letting the cards look broken (2026-12-06).
  const hasHiddenReports = data.devices.some((device) => {
    const reported = Object.keys(
      deviceEntries.get(Number(device.id))?.properties ?? {},
    );
    return (
      reported.length > 0 &&
      resolveStatusCardKeys(cardKeys, reported).length === 0
    );
  });

  return (
    <main className="ouchi-status-view">
      <div className="ouchi-status-view-head">
        <h2>ステータス</h2>
      </div>
      {status !== null && hasHiddenReports && (
        <p className="ouchi-status-filter-warning">
          <span>表示キーを設定してください</span>
          {onOpenMonitoringSettings && (
            <button
              className="ouchi-status-filter-warning-button"
              onClick={onOpenMonitoringSettings}
              type="button"
            >
              監視設定
            </button>
          )}
        </p>
      )}
      {status === null ? (
        <p className="ouchi-status-empty">
          ステータスを取得できませんでした
        </p>
      ) : (
        networkGroups.map((group) => (
          <section className="ouchi-status-network" key={group.key}>
            <h2 className="ouchi-status-network-title">
              <span
                aria-hidden="true"
                className="ouchi-status-network-bar"
                style={{ background: group.accent ?? "#aab4bf" }}
              />
              {group.name}
              {group.cidr && (
                <span className="ouchi-status-network-cidr">
                  {group.cidr}
                </span>
              )}
              <span className="ouchi-status-network-count">
                {group.devices.length} 台
              </span>
            </h2>
            <div className="ouchi-status-grid">
              {group.devices.map(cardFor)}
            </div>
          </section>
        ))
      )}
      {detailDevice && (
        <DeviceDetailDialog
          device={detailDevice}
          entry={deviceEntries.get(Number(detailDevice.id))}
          ifaces={interfacesByDevice.get(detailDevice.id) ?? []}
          onClose={() => setDetailDeviceId(null)}
          reachability={(
            interfacesByDevice.get(detailDevice.id) ?? []
          )
            .filter((iface) => iface.monitorEnabled)
            .map((iface) => ({
              iface,
              entry: interfaceEntries.get(Number(iface.id)),
            }))}
        />
      )}
    </main>
  );
}



/** One monitored interface in the detail popup's health
 * section. The band and its message come from this section's own
 * API (the interface monitoring report) only — problem states
 * read as a coloured band in the bubble colours (yellow warning
 * / red err+ / purple timeout), a healthy interface is a plain
 * line. Which interface a line belongs to is read from the
 * header's interface list (2026-12-06). */
function ReachabilityLine({
  entry,
}: {
  entry: StatusEntryView | undefined;
}) {
  if (!entry || entry.timedOut) {
    return (
      <p className="ouchi-status-reach ouchi-status-reach--timeout">
        ステータス不明
      </p>
    );
  }
  const severity = SEVERITY[entry.level ?? ""] ?? 0;
  if (severity >= SEVERITY.err) {
    return (
      <p className="ouchi-status-reach ouchi-status-reach--alert">
        {entry.message || entry.description || entry.level}
      </p>
    );
  }
  if (severity === SEVERITY.warning) {
    return (
      <p className="ouchi-status-reach ouchi-status-reach--warning">
        {entry.message || entry.description || entry.level}
      </p>
    );
  }
  return (
    <p className="ouchi-status-reach-line">
      {entry.description || "到達しています"}
    </p>
  );
}

/** The per-device detail popup (2026-12-06): card values truncate
 * even with long-string's two lines, so the full status and spec
 * live here — every reported property in report order,
 * untruncated. Esc, a backdrop click, or the close button
 * dismisses it, mirroring the other dialogs. */
function DeviceDetailDialog({
  device,
  entry,
  ifaces,
  reachability,
  onClose,
}: {
  device: PortalDevice;
  entry: StatusEntryView | undefined;
  ifaces: PortalDataV2["interfaces"];
  /** Monitored interfaces with their reachability entries,
   * worst first in display via the section's own ordering. */
  reachability: Array<{
    iface: PortalDataV2["interfaces"][number];
    entry: StatusEntryView | undefined;
  }>;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseRef.current();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    closeRef.current?.focus();
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  const reachabilityLatest = reachability
    .map(({ entry: reachEntry }) => reachEntry?.lastModified)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1);
  const statusProperties = Object.entries(entry?.properties ?? {});
  const spec = entry?.spec ?? null;
  const specProperties = Object.entries(spec?.properties ?? {});
  // The section heads carry only the elapsed time (たった今 /
  // 5分前) — no label, no absolute datetime (2026-12-07).
  const elapsedOnly = (iso: string) =>
    formatElapsed(Date.now() - Date.parse(iso));
  const propertyRows = (
    properties: Array<[string, StatusPropertyValue]>,
  ) => (
    <dl className="ouchi-status-metrics ouchi-status-detail-metrics">
      {properties.map(([key, value]) => (
        <div className="ouchi-status-metric-row" key={key}>
          <dt>{key}</dt>
          <dd>
            <PropertyValueLines value={value} />
          </dd>
        </div>
      ))}
    </dl>
  );

  return (
    <div
      className="ouchi-status-detail-backdrop"
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) {
          onClose();
        }
      }}
      role="presentation"
    >
      <section
        aria-labelledby="ouchi-status-detail-title"
        aria-modal="true"
        className="ouchi-status-detail-dialog"
        role="dialog"
      >
        <header className="ouchi-status-detail-head">
          <div className="ouchi-status-detail-title">
            <h3 id="ouchi-status-detail-title">{deviceName(device)}</h3>
            <p className="ouchi-status-card-sub">
              {ifaces.length > 0
                ? ifaces
                    .map((iface) =>
                      iface.ip ? `${iface.name} ${iface.ip}` : iface.name,
                    )
                    .join(" / ")
                : "インターフェースなし"}
            </p>
          </div>
          <button
            aria-label="閉じる"
            className="ouchi-status-detail-close"
            onClick={onClose}
            ref={closeRef}
            type="button"
          >
            ×
          </button>
        </header>

        <div className="ouchi-status-detail-section-head">
          <h4 className="ouchi-status-detail-section">ヘルスチェック</h4>
          {reachabilityLatest && (
            <span className="ouchi-status-detail-meta">
              {elapsedOnly(reachabilityLatest)}
            </span>
          )}
        </div>
        {reachability.length === 0 ? (
          <p className="ouchi-status-empty">
            監視するインターフェースがありません
          </p>
        ) : (
          reachability.map(({ iface, entry: ifaceEntry }) => (
            <ReachabilityLine entry={ifaceEntry} key={iface.id} />
          ))
        )}

        <div className="ouchi-status-detail-section-head">
          <h4 className="ouchi-status-detail-section">ステータス</h4>
          {entry?.lastModified && (
            <span className="ouchi-status-detail-meta">
              {elapsedOnly(entry.lastModified)}
            </span>
          )}
        </div>
        {statusProperties.length > 0 ? (
          propertyRows(statusProperties)
        ) : (
          !entry && (
            <p className="ouchi-status-empty">
              ステータスは報告されていません
            </p>
          )
        )}

        <div className="ouchi-status-detail-section-head">
          <h4 className="ouchi-status-detail-section">スペック</h4>
          {spec && (
            <span className="ouchi-status-detail-meta">
              {elapsedOnly(spec.lastModified)}
            </span>
          )}
        </div>
        {spec ? (
          specProperties.length > 0 ? (
            propertyRows(specProperties)
          ) : (
            <p className="ouchi-status-empty">
              スペックは報告されていません
            </p>
          )
        ) : (
          <p className="ouchi-status-empty">
            スペックはまだ報告されていません
          </p>
        )}
      </section>
    </div>
  );
}
