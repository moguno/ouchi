import "./styles/status-view.css";
import { Fragment, useEffect, useRef, useState } from "react";
import { deviceName } from "./portalPresentation";
import { sortNetworksForDisplay } from "./networkOrder";
import { DeviceCategoryIcon, StatusBubble } from "./DeviceCard";
import {
  DEVICE_CATEGORY_LABELS,
  PORTAL_DEVICE_CATEGORIES,
} from "./types";
import {
  alarmVariant,
  cardPropertyKeys,
  fileDisplayPath,
  formatElapsed,
  isFilePropertyValue,
  isRangeMapValue,
  NO_NETWORK_KEY,
  propertyAlarm,
  resolveDisplayModes,
  statusPropertyRows,
  statusBubbleMaps,
  statusBubbleStructure,
  type ActiveEntryView,
  type StatusBubbleInfo,
  type DisplayMode,
  type StatusDisplayContext,
  type StatusEntryView,
  type StatusPropertyFile,
  type StatusPropertyLogFile,
  type StatusPropertyValue,
  type StatusResponseView,
} from "./statusPresentation";
import type { PortalDataV2, PortalDevice } from "./types";
import { iconifyIconUrl, parseIconReference } from "./iconCatalog";
import { DeviceConnectButton } from "./SshConnectMenu";
import { PluginActionMenuButton } from "./PluginActionMenu";
import {
  buildDeviceConnectUrls,
  type DeviceConnectTargets,
} from "./urls";


/** A text-height segmented meter (2026-12-09): five segments of
 * 20% each, the current segment filled partway. It sits at the
 * right edge of the card line instead of a full-width bar, so a
 * gauged line stays one row tall. */
function SegmentMeter({ ratio }: { ratio: number }) {
  const percent = Math.min(100, Math.max(0, ratio * 100));
  // The whole gauge takes the usage band's colour (2026-12-13
  // user decision): under 20% black, then blue, green, yellow,
  // and red from 80%. An unknown ratio keeps the CSS colour.
  const color = !Number.isFinite(ratio)
    ? undefined
    : percent < 20
      ? "#222222"
      : percent < 40
        ? "#2f6fd0"
        : percent < 60
          ? "#3d9b4f"
          : percent < 80
            ? "#e8c832"
            : "#d43a2f";
  return (
    <span aria-hidden="true" className="ouchi-status-segmeter">
      {[0, 1, 2, 3, 4].map((index) => {
        const fill = Math.min(
          100,
          Math.max(0, (percent - index * 20) * 5),
        );
        return (
          <span className="ouchi-status-segmeter-seg" key={index}>
            <span
              className="ouchi-status-segmeter-fill"
              style={{ height: `${fill}%`, background: color }}
            />
          </span>
        );
      })}
    </span>
  );
}

/** A range-map folded (2026-12-13): the element gauges stand
 * in a row, right-aligned — the card form, and the detail
 * popup's folded form. */
function RangeMapGauges({ value }: { value: StatusPropertyValue }) {
  if (!isRangeMapValue(value)) {
    return null;
  }
  return (
    <span className="ouchi-status-range-map-gauges">
      {value.value.map((element, index) => (
        <SegmentMeter
          key={`${element.label}-${index}`}
          ratio={element.max > 0 ? element.current / element.max : NaN}
        />
      ))}
    </span>
  );
}

/** One property value as display lines: scalars are one line,
 * arrays stack one labelled line per element (sda / sdb / …).
 * Every line is one row (2026-12-09, cards and detail alike):
 * label, right-aligned value, and a text-height segmented meter
 * at the right edge; lines of a property without a ratio reserve
 * the meter's slot when a sibling line has one, so the values
 * stay in one column. Long strings wrap to two lines
 * (long-string) or truncate with an ellipsis on cards, and read
 * in full via the tooltip; the detail popup unwraps them via
 * its own overrides. */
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
  if (isRangeMapValue(value)) {
    return (
      <span className="ouchi-status-metric-value">
        <span className="ouchi-status-metric-line">
          <RangeMapGauges value={value} />
        </span>
      </span>
    );
  }
  const rows = statusPropertyRows(value);
  const anyRatio = rows.some((row) => row.ratio !== undefined);
  return (
    <span className="ouchi-status-metric-value">
      {rows.map((row, index) => (
        <span
          className={`ouchi-status-metric-item${
            alarmClass(row.alarmLevel)
              ? ` ${alarmClass(row.alarmLevel)}`
              : ""
          }`}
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
            {row.ratio !== undefined ? (
              <SegmentMeter ratio={row.ratio} />
            ) : anyRatio ? (
              <span
                aria-hidden="true"
                className="ouchi-status-segmeter ouchi-status-segmeter--empty"
              />
            ) : null}
          </span>
        </span>
      ))}
    </span>
  );
}

/** The tint class for an alarmed property's value area. */
function alarmClass(level?: string): string | undefined {
  const variant = alarmVariant(level);
  return variant ? `ouchi-status-metric-alarm--${variant}` : undefined;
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
  display,
  status,
  onEditDevice,
}: {
  onEditDevice?: (deviceId: string) => void;
  data: PortalDataV2;
  /** display.* resolution inputs (project instruction layer +
   * plugin declarations); absent = important-flag behaviour. */
  display?: StatusDisplayContext;
  status: StatusResponseView | null;
}) {
  // The detail popup is opened from one card, and its integrated
  // band mirrors that card's bubble — so the click's network is
  // part of the selection, not just the device (2026-12-08).
  const [detailCard, setDetailCard] = useState<{
    deviceId: string;
    networkKey: string;
  } | null>(null);
  const deviceEntries = new Map(
    (status?.devices ?? []).map((entry) => [entry.id, entry]),
  );
  const interfacesByDevice = new Map<string, typeof data.interfaces>();
  for (const iface of data.interfaces) {
    const list = interfacesByDevice.get(iface.deviceId) ?? [];
    list.push(iface);
    interfacesByDevice.set(iface.deviceId, list);
  }
  const devices = [...data.devices].sort(
    (a, b) =>
      (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
      deviceName(a).localeCompare(deviceName(b), "ja"),
  );
  // Cards are sectioned like the map view (2026-12-07): network
  // sections on the outside, device categories inside each
  // network. A device appears under every network it has an
  // interface on; devices without a networked interface gather
  // in the trailing no-network section.
  const categorize = (members: PortalDevice[]) =>
    PORTAL_DEVICE_CATEGORIES.map((category) => ({
      category,
      devices: members.filter((device) => device.category === category),
    })).filter((group) => group.devices.length > 0);
  const knownNetworkIds = new Set(data.networks.map((n) => n.id));
  // Interfaces of the member devices that belong to one
  // section — the same scoping the cards' IP lines use.
  const scopedIfaceCount = (members: PortalDevice[], key: string) =>
    members.reduce(
      (sum, device) =>
        sum +
        (interfacesByDevice.get(device.id) ?? []).filter((iface) =>
          key === "__none__"
            ? !iface.networkId || !knownNetworkIds.has(iface.networkId)
            : iface.networkId === key,
        ).length,
      0,
    );
  const networkGroups = (() => {
    const groups: Array<{
      key: string;
      name: string;
      cidr?: string;
      accent?: string;
      count: number;
      interfaceCount: number;
      categories: ReturnType<typeof categorize>;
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
          count: members.length,
          interfaceCount: scopedIfaceCount(members, network.id),
          categories: categorize(members),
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
        count: noNetwork.length,
        interfaceCount: scopedIfaceCount(noNetwork, "__none__"),
        categories: categorize(noNetwork),
      });
    }
    return groups;
  })();
  const bubbleMaps = status
    ? statusBubbleMaps(
        status,
        statusBubbleStructure({
          interfaces: data.interfaces.map((iface) => ({
            id: Number(iface.id),
            deviceId: Number(iface.deviceId),
            networkKey:
              iface.networkId && knownNetworkIds.has(iface.networkId)
                ? iface.networkId
                : NO_NETWORK_KEY,
          })),
        }),
        display,
      )
    : null;

  // The connect button's URLs for one device against one of its
  // interfaces (the card's section interface, or the detail
  // popup's primary interface). Null hides the button.
  const connectUrlsFor = (
    device: PortalDevice,
    iface: (typeof data.interfaces)[number] | undefined,
  ) => {
    const deviceIfaceIds = new Set(
      (interfacesByDevice.get(device.id) ?? []).map((item) => item.id),
    );
    const sshServices = data.services.filter(
      (service) =>
        service.scheme === "ssh" && deviceIfaceIds.has(service.interfaceId),
    );
    return buildDeviceConnectUrls(device, sshServices, iface, {
      devices: data.devices,
      interfaces: data.interfaces,
    });
  };

  const cardFor = (device: PortalDevice, networkKey: string) => {
    const entry = deviceEntries.get(Number(device.id));
    const modes = entry
      ? resolveDisplayModes(entry, display)
      : new Map<string, DisplayMode>();
    const bubble = bubbleMaps?.byDeviceNetwork.get(
      `${device.id}:${networkKey}`,
    );
    // The card shows the important keys, in report order: the
    // display.* select when the reporter declares it, else the
    // reported important flag (2026-12-10 / 2026-12-13).
    const keys = cardPropertyKeys(entry?.properties, modes);
    // The card sits inside one network's section, so its IP line
    // lists only that network's interfaces (2026-12-07) — the
    // no-network section lists interfaces without a known
    // network. The detail popup still shows them all.
    const ifaces = (interfacesByDevice.get(device.id) ?? []).filter(
      (iface) =>
        networkKey === "__none__"
          ? !iface.networkId || !knownNetworkIds.has(iface.networkId)
          : iface.networkId === networkKey,
    );
    const connect = connectUrlsFor(
      device,
      ifaces.find((iface) => iface.ip.trim()),
    );
    const statusExpected =
      entry?.statusExpected ?? Boolean(device.managementInterfaceId);
    const stale =
      bubble?.kind === "timeout" || (statusExpected && entry?.timedOut);
    return (
      <article
        className={`ouchi-status-card${stale ? " is-stale" : ""}${
          device.monitorEnabled === false ? " is-unmonitored" : ""
        }`}
        key={device.id}
        onClick={() => setDetailCard({ deviceId: device.id, networkKey })}
      >
        {/* The map view's alarm bubble, shared as-is (2026-12-14):
            warning yellow, err+ red, timeout purple, several
            alarms cycling every three seconds. The bubble info
            already excludes hidden keys. */}
        <StatusBubble info={bubble} />
        <header>
          <h3>{deviceName(device)}</h3>
          <PluginActionMenuButton
            label={`${deviceName(device)}へのプラグインアクション`}
            menuAlign="right"
            target={{ type: "device", deviceId: Number(device.id) }}
          />
          {connect && (
            <DeviceConnectButton
              deviceName={deviceName(device)}
              menuAlign="right"
              onEdit={
                onEditDevice ? () => onEditDevice(device.id) : undefined
              }
              targets={connect}
            />
          )}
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
          {keys.map((key) => (
            <div className="ouchi-status-metric-row" key={key}>
              <dt title={key}>{key}</dt>
              <dd
                className={alarmClass(
                  entry?.properties?.[key]
                    ? entry.properties[key].type === "array" ||
                        entry.properties[key].type === "map"
                      ? entry.properties[key].alarm?.level
                      : propertyAlarm(entry.properties[key])?.level
                    : undefined,
                )}
              >
                <MetricValue entry={entry} propertyKey={key} />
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

  const detailDevice = detailCard
    ? data.devices.find((device) => device.id === detailCard.deviceId)
    : undefined;

  return (
    <main className="ouchi-status-view">
      <header className="ouchi-status-view-head">
        <h1>ステータス</h1>
      </header>
      <div className="ouchi-status-view-body">
      {status === null ? (
        <p className="ouchi-status-empty">
          ステータスを取得できませんでした
        </p>
      ) : (
        networkGroups.map((group) => (
          <section className="ouchi-status-network" key={group.key}>
            <h2 className="ouchi-status-network-title">
              <span className="ouchi-status-network-label">
                <span
                  aria-hidden="true"
                  className="ouchi-status-network-bar"
                  style={{ background: group.accent ?? "#aab4bf" }}
                />
                <span
                  style={
                    group.accent ? { color: group.accent } : undefined
                  }
                >
                  {group.name}
                </span>
              </span>
              <span className="ouchi-status-network-meta">
                {group.cidr && <code>{group.cidr}</code>}
                <small>
                  {group.count}台 / I/F {group.interfaceCount}件
                </small>
              </span>
            </h2>
            {group.categories.map((categoryGroup) => (
              <div
                className="ouchi-status-category"
                key={categoryGroup.category}
              >
                <h3 className="ouchi-status-category-title">
                  <DeviceCategoryIcon category={categoryGroup.category} />
                  {DEVICE_CATEGORY_LABELS[categoryGroup.category]}
                  <span className="ouchi-status-category-count">
                    {categoryGroup.devices.length}
                  </span>
                </h3>
                <div className="ouchi-status-grid">
                  {categoryGroup.devices.map((device) =>
                    cardFor(device, group.key),
                  )}
                </div>
              </div>
            ))}
          </section>
        ))
      )}
      </div>
      {detailDevice && detailCard && (
        <DeviceDetailDialog
          bubble={bubbleMaps?.byDeviceNetwork.get(
            `${detailDevice.id}:${detailCard.networkKey}`,
          )}
          connectUrls={connectUrlsFor(
            detailDevice,
            (() => {
              const all = interfacesByDevice.get(detailDevice.id) ?? [];
              return (
                all.find(
                  (iface) =>
                    iface.id === detailDevice.managementInterfaceId &&
                    iface.ip.trim(),
                ) ?? all.find((iface) => iface.ip.trim())
              );
            })(),
          )}
          device={detailDevice}
          displayModes={(() => {
            const entry = deviceEntries.get(
              Number(detailDevice.id),
            );
            return entry
              ? resolveDisplayModes(entry, display)
              : new Map<string, DisplayMode>();
          })()}
          entry={deviceEntries.get(Number(detailDevice.id))}
          ifaces={interfacesByDevice.get(detailDevice.id) ?? []}
          onClose={() => setDetailCard(null)}
          onEditDevice={onEditDevice}
        />
      )}
    </main>
  );
}



/** The device's reachability in the detail popup's health
 * section: always a plain line now. The coloured state lives in
 * the single integrated band under the popup header (the bubble
 * mirror), so this section keeps only its own API's facts — the
 * active report's message when it carries one, the plain fact
 * otherwise, or the unknown marker when nothing has been
 * reported (2026-12-08; the report became a device-level
 * boolean on 2026-12-10). */
function ReachabilityLine({
  entry,
}: {
  entry: ActiveEntryView | undefined;
}) {
  // The health line is a solid band in the alarm band's visual
  // language (2026-12-10): healthy reads yellow-green, down
  // red, unknown the timeout purple.
  const kind =
    entry?.active === true
      ? "is-healthy"
      : entry?.active === false
        ? "is-down"
        : "is-unknown";
  const text =
    entry?.active === true
      ? (entry.message ?? "到達しています")
      : entry?.active === false
        ? (entry.message ?? "到達できません")
        : "ステータス不明";
  return <p className={`ouchi-status-reach-line ${kind}`}>{text}</p>;
}

type FileProperty = StatusPropertyFile | StatusPropertyLogFile;

function FileGlyph() {
  return (
    <svg
      aria-hidden="true"
      className="ouchi-status-file-glyph"
      fill="none"
      height="20"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.7"
      viewBox="0 0 24 24"
      width="20"
    >
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
    </svg>
  );
}

/** One reported file in the detail popup's file section: its
 * name, the directory it lives in, and an open button — the
 * content itself opens in the viewer, never inline. The row
 * shows the on-device path (the callback prefix stripped). */
function FileRow({
  file,
  onOpen,
}: {
  file: FileProperty;
  onOpen: (file: FileProperty) => void;
}) {
  const displayPath = fileDisplayPath(file.path);
  const slash = displayPath.lastIndexOf("/");
  const dir = slash > 0 ? displayPath.slice(0, slash) : "";
  const tint = alarmClass(file.alarm?.level);
  return (
    <div
      className={`ouchi-status-file-row${tint ? ` ${tint}` : ""}`}
    >
      <FileGlyph />
      <span className="ouchi-status-file-name">{file.name}</span>
      {dir && <span className="ouchi-status-file-dir">{dir}</span>}
      <button
        aria-label={`${file.name}を開く`}
        className="ouchi-status-file-open"
        onClick={() => onOpen(file)}
        type="button"
      >
        <svg
          aria-hidden="true"
          fill="none"
          height="17"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2"
          viewBox="0 0 24 24"
          width="17"
        >
          <path d="M14 4h6v6" />
          <path d="M20 4 11 13" />
          <path d="M20 14v5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19V6a1.5 1.5 0 0 1 1.5-1.5H10" />
        </svg>
      </button>
    </div>
  );
}

/** The file viewer (2026-12-10): a wide, read-only modal over
 * the detail popup. The head carries the file name and, under
 * it, the device name and the full on-device path — nothing
 * else. The body is the content with line numbers, one colour
 * throughout, in a monospace face. The content is not part of
 * the report: opening the viewer fetches it from the reporting
 * plugin (its announced port on the current host, plus the
 * file's callback path), and a plugin that is down or has
 * dropped the file leaves the viewer in its error state.
 * Logfiles are tailed while the viewer follows: the same fetch
 * repeats every three seconds and the view keeps the newest
 * line in sight, until the reader scrolls up or toggles the
 * tailing off. */
function FileViewerDialog({
  deviceLabel,
  file,
  onClose,
  reporter,
}: {
  deviceLabel: string;
  file: FileProperty;
  onClose: () => void;
  reporter: { pluginId: number; port: number | null } | null;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [content, setContent] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // Logs are live text: while the viewer follows, it re-fetches
  // the callback path every few seconds and keeps the newest
  // lines in view (tail -f behaviour). Scrolling up — or the
  // header toggle — pauses the follow and freezes the snapshot;
  // plain files never poll.
  const isLog = file.type === "logfile";
  const [following, setFollowing] = useState(isLog);
  const followingRef = useRef(following);
  followingRef.current = following;
  const url = reporter?.port
    ? `${window.location.protocol}//${window.location.hostname}:${reporter.port}${file.path}`
    : null;
  const loadRef = useRef<() => void>(() => {});
  loadRef.current = () => {
    if (!url) {
      setFailed(true);
      return;
    }
    fetch(url)
      .then((response) => {
        if (!response.ok) {
          throw new Error(`status ${response.status}`);
        }
        return response.text();
      })
      .then((text) => {
        setContent(text);
        setFailed(false);
      })
      .catch(() => {
        // A failed re-fetch keeps the last good content on
        // screen; only a failed first load shows the error.
        setContent((current) => {
          if (current === null) {
            setFailed(true);
          }
          return current;
        });
      });
  };
  useEffect(() => {
    closeRef.current?.focus();
  }, []);
  useEffect(() => {
    setContent(null);
    setFailed(false);
    setFollowing(isLog);
    loadRef.current();
  }, [file.path, reporter?.port, isLog]);
  useEffect(() => {
    if (!isLog || !following) {
      return;
    }
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        loadRef.current();
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [isLog, following, url]);
  // While following, each fresh body of text lands scrolled to
  // the newest line (the initial load included).
  useEffect(() => {
    if (followingRef.current && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [content]);
  const handleBodyScroll = () => {
    const body = bodyRef.current;
    if (!body || !isLog) {
      return;
    }
    const atBottom =
      body.scrollHeight - body.scrollTop - body.clientHeight < 48;
    if (atBottom !== followingRef.current) {
      setFollowing(atBottom);
    }
  };
  const rawLines = content?.split("\n") ?? [];
  const lines =
    rawLines.length > 1 && rawLines.at(-1) === ""
      ? rawLines.slice(0, -1)
      : rawLines;
  return (
    <div
      className="ouchi-file-viewer-backdrop"
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) {
          onClose();
        }
      }}
      role="presentation"
    >
      <section
        aria-label={file.name}
        aria-modal="true"
        className="ouchi-file-viewer-dialog"
        role="dialog"
      >
        <header className="ouchi-file-viewer-head">
          <FileGlyph />
          <div className="ouchi-file-viewer-title">
            <h3>{file.name}</h3>
            <p>
              {deviceLabel} • {fileDisplayPath(file.path)}
            </p>
          </div>
          {isLog && content !== null && (
            <button
              aria-pressed={following}
              className={`ouchi-file-viewer-tail${following ? " is-tailing" : ""}`}
              onClick={() => {
                const next = !following;
                setFollowing(next);
                if (next) {
                  loadRef.current();
                  if (bodyRef.current) {
                    bodyRef.current.scrollTop =
                      bodyRef.current.scrollHeight;
                  }
                }
              }}
              type="button"
            >
              テーリング
            </button>
          )}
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
        <div
          className="ouchi-file-viewer-body"
          onScroll={handleBodyScroll}
          ref={bodyRef}
        >
          {failed ? (
            <p className="ouchi-status-empty">取得できませんでした</p>
          ) : content === null ? (
            <p className="ouchi-status-empty">取得中です</p>
          ) : (
            lines.map((line, index) => (
              <div className="ouchi-file-viewer-line" key={index}>
                <span className="ouchi-file-viewer-no">{index + 1}</span>
                <span className="ouchi-file-viewer-text">{line}</span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}

/** The per-device detail popup (2026-12-06): card values truncate
 * even with long-string's two lines, so the full status and spec
 * live here — every reported property in report order,
 * untruncated. Esc, a backdrop click, or the close button
 * dismisses it, mirroring the other dialogs. */
function DeviceDetailDialog({
  bubble,
  connectUrls,
  device,
  displayModes,
  entry,
  ifaces,
  onClose,
  onEditDevice,
}: {
  onEditDevice?: (deviceId: string) => void;
  /** The bubble of the card this popup was opened from. The
   * integrated band under the header mirrors it exactly — same
   * tier winner, same colours, same text (2026-12-08 user rule:
   * the health-check and device bands are one band, ruled like
   * the bubble). No bubble on the card, no band here. */
  bubble: StatusBubbleInfo | undefined;
  /** The title's connect button (SSH/SFTP/管理画面), or null to hide it. */
  connectUrls: DeviceConnectTargets | null;
  device: PortalDevice;
  /** Per-key display modes: hidden keys leave no row (and no
   * file row) in the popup. */
  displayModes: ReadonlyMap<string, DisplayMode>;
  entry: StatusEntryView | undefined;
  ifaces: PortalDataV2["interfaces"];
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  /** The file open in the viewer above this popup, if any. */
  const [viewingFile, setViewingFile] = useState<FileProperty | null>(
    null,
  );
  /** Range-array keys expanded in the popup (folded by
   * default); section-qualified so resources and spec keys
   * never share a toggle. */
  const [expandedRangeMaps, setExpandedRangeMaps] = useState<
    ReadonlySet<string>
  >(new Set());
  const viewingFileRef = useRef<FileProperty | null>(null);
  viewingFileRef.current = viewingFile;

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // Escape peels one layer: the viewer first, then the popup.
        if (viewingFileRef.current) {
          setViewingFile(null);
        } else {
          onCloseRef.current();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    closeRef.current?.focus();
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  const statusProperties = Object.entries(
    entry?.properties ?? {},
  ).filter(([key]) => displayModes.get(key) !== "hidden");
  // Reported files ride the status as callback references
  // (2026-12-10): the file section collects the status's file
  // values — singles and all-file arrays — and the viewer
  // fetches the content from the reporting plugin. They live
  // in that section alone: the resources section's generic
  // rows exclude them, so Files / Logs never show twice.
  const fileProperties = statusProperties.filter(([, value]) =>
    isFilePropertyValue(value),
  );
  const resourceProperties = statusProperties.filter(
    ([, value]) => !isFilePropertyValue(value),
  );
  const spec = entry?.spec ?? null;
  const specProperties = Object.entries(spec?.properties ?? {});
  // The popup grew long as sections accumulated, so it lays out
  // in two columns when the right side (files, spec) has
  // anything to show; otherwise it keeps the single-column
  // width (2026-12-10). Narrow viewports collapse back to one
  // column in CSS.
  const twoColumn =
    fileProperties.length > 0 || specProperties.length > 0;
  // The section heads carry only the elapsed time (たった今 /
  // 5分前) — no label, no absolute datetime (2026-12-07).
  const elapsedOnly = (iso: string) =>
    formatElapsed(Date.now() - Date.parse(iso));
  // Detail rows are table-like (2026-12-13, mock A): a scalar
  // property is one line — name left, value right — while a
  // collection (several value lines) gets a small group head
  // with its lines indented under it. Cards keep the stacked
  // layout; only the popup reads this way.
  const propertyRows = (
    properties: Array<[string, StatusPropertyValue]>,
    section: string,
  ) => (
    <dl className="ouchi-status-metrics ouchi-status-detail-metrics">
      {properties.map(([key, value]) => {
        if (isRangeMapValue(value)) {
          // Folded by default (2026-12-13): name + the element
          // gauges in a row, tinted by the worst element alarm;
          // expanded, the header keeps the gauges and each
          // element gets its own indented line, tinted by its
          // own alarm.
          const toggleKey = `${section}:${key}`;
          const expanded = expandedRangeMaps.has(toggleKey);
          const headerAlarm = alarmClass(
            expanded
              ? value.alarm?.level
              : propertyAlarm(value)?.level,
          );
          return (
            <Fragment key={key}>
              <div
                className={`ouchi-status-metric-row is-range-map${
                  headerAlarm ? ` ${headerAlarm}` : ""
                }`}
                key={key}
              >
                <dt>
                  <button
                    aria-expanded={expanded}
                    className="ouchi-status-range-map-toggle"
                    onClick={() =>
                      setExpandedRangeMaps((current) => {
                        const next = new Set(current);
                        if (next.has(toggleKey)) {
                          next.delete(toggleKey);
                        } else {
                          next.add(toggleKey);
                        }
                        return next;
                      })
                    }
                    type="button"
                  >
                    <span
                      aria-hidden="true"
                      className="ouchi-status-range-map-tri"
                    >
                      {expanded ? "▼" : "▶"}
                    </span>
                    {key}
                  </button>
                </dt>
                <dd>
                  <RangeMapGauges value={value} />
                </dd>
              </div>
              {expanded &&
                statusPropertyRows(value).map((row, index) => {
                  const rowAlarm = alarmClass(row.alarmLevel);
                  return (
                    <div
                      className={`ouchi-status-metric-row is-range-map-item${
                        rowAlarm ? ` ${rowAlarm}` : ""
                      }`}
                      key={`${key}-${index}`}
                    >
                      <dt title={row.label}>{row.label}</dt>
                      <dd>
                        <span className="ouchi-status-metric-line">
                          <span
                            className="ouchi-status-metric-text"
                            title={row.text}
                          >
                            {row.text}
                          </span>
                          {row.ratio !== undefined && (
                            <SegmentMeter ratio={row.ratio} />
                          )}
                        </span>
                      </dd>
                    </div>
                  );
                })}
            </Fragment>
          );
        }
        const collection = statusPropertyRows(value).length > 1;
        const alarm = alarmClass(value.alarm?.level);
        return (
          <div
            className={`ouchi-status-metric-row${
              collection ? " is-collection" : ""
            }${alarm ? ` ${alarm}` : ""}`}
            key={key}
          >
            <dt>{key}</dt>
            <dd>
              <PropertyValueLines value={value} />
            </dd>
          </div>
        );
      })}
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
        className={`ouchi-status-detail-dialog${twoColumn ? " is-two-column" : ""}`}
        role="dialog"
      >
        <header className="ouchi-status-detail-head">
          {connectUrls && (
            <DeviceConnectButton
              deviceName={deviceName(device)}
              onEdit={
                onEditDevice ? () => onEditDevice(device.id) : undefined
              }
              targets={connectUrls}
            />
          )}
          <PluginActionMenuButton
            label={`${deviceName(device)}へのプラグインアクション`}
            target={{ type: "device", deviceId: Number(device.id) }}
          />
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

        <div className="ouchi-status-detail-body">
        {bubble?.alarms?.length ? (
          // The popup never cycles: every raised alarm is listed
          // in the band (2026-12-10).
          <div
            className={`ouchi-status-reach ouchi-status-reach--${bubble.kind}`}
          >
            {bubble.alarms.map((alarm) => (
              <p className="ouchi-status-reach-alarm" key={alarm.key}>
                {alarm.message ?? alarm.key}
              </p>
            ))}
          </div>
        ) : bubble ? (
          <p
            className={`ouchi-status-reach ouchi-status-reach--${bubble.kind}`}
          >
            {bubble.message ?? bubble.label}
          </p>
        ) : null}

        <div className="ouchi-status-detail-columns">
          <div className="ouchi-status-detail-column">
          <div className="ouchi-status-detail-section-head">
            <h4 className="ouchi-status-detail-section">ヘルスチェック</h4>
            {entry?.active?.active != null && entry?.active?.lastModified && (
              <span className="ouchi-status-detail-meta">
                {elapsedOnly(entry.active.lastModified)}
              </span>
            )}
          </div>
          {entry?.activeExpected ? (
            <div className="ouchi-status-reach-row">
              <ReachabilityLine entry={entry.active} />
              {device.managementInterfaceId != null && (
                <PluginActionMenuButton
                  label={`${deviceName(device)}の管理I/Fへのプラグインアクション`}
                  target={{
                    type: "device-management-interface",
                    deviceId: Number(device.id),
                    interfaceId: Number(device.managementInterfaceId),
                  }}
                />
              )}
            </div>
          ) : (
            <p className="ouchi-status-reach-line is-none">
              到達確認の対象ではありません
            </p>
          )}

          <div className="ouchi-status-detail-section-head">
            <h4 className="ouchi-status-detail-section">リソース</h4>
            {entry?.lastModified && (
              <span className="ouchi-status-detail-meta">
                {elapsedOnly(entry.lastModified)}
              </span>
            )}
          </div>
          {resourceProperties.length > 0 ? (
            propertyRows(resourceProperties, "resources")
          ) : (
            !entry && (
              <p className="ouchi-status-empty">
                リソースは報告されていません
              </p>
            )
          )}

          </div>
          <div className="ouchi-status-detail-column">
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
              propertyRows(specProperties, "spec")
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
          <div className="ouchi-status-detail-section-head">
            <h4 className="ouchi-status-detail-section">ファイル</h4>
            {entry?.lastModified && (
              <span className="ouchi-status-detail-meta">
                {elapsedOnly(entry.lastModified)}
              </span>
            )}
          </div>
          {entry ? (
            fileProperties.length > 0 ? (
              fileProperties.map(([key, value]) =>
                value.type === "file" || value.type === "logfile" ? (
                  <FileRow file={value} key={key} onOpen={setViewingFile} />
                ) : value.type === "array" ? (
                  <div className="ouchi-status-file-group" key={key}>
                    <div className="ouchi-status-file-group-label">{key}</div>
                    {value.value.map((item, index) =>
                      item.type === "file" || item.type === "logfile" ? (
                        <FileRow
                          file={item}
                          key={index}
                          onOpen={setViewingFile}
                        />
                      ) : null,
                    )}
                  </div>
                ) : null,
              )
            ) : (
              <p className="ouchi-status-empty">
                ファイルは報告されていません
              </p>
            )
          ) : (
            <p className="ouchi-status-empty">
              ファイルはまだ報告されていません
            </p>
          )}

          </div>
        </div>
        </div>
      </section>
      {viewingFile && (
        <FileViewerDialog
          deviceLabel={deviceName(device)}
          file={viewingFile}
          onClose={() => setViewingFile(null)}
          reporter={entry?.reporter ?? null}
        />
      )}
    </div>
  );
}
