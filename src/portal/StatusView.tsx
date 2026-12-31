import "./styles/status-view.css";
import { Fragment, useEffect, useRef, useState } from "react";
import { deviceName } from "./portalPresentation";
import { sortNetworksForDisplay } from "./networkOrder";
import {
  DeviceCategoryIcon,
  DeviceIcon,
  StatusBubble,
} from "./DeviceCard";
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
import { StatusIcon } from "./icons";
import { DeviceConnectButton } from "./SshConnectMenu";
import { buildDeviceConnectUrls } from "./urls";


import { MetricValue, PropertyValueLines, RangeMapGauges, SegmentMeter, alarmClass } from "./StatusMetric";
export function StatusView({
  data,
  display,
  status,
  onEditDevice,
  onEditDeviceAnnouncement,
  onDetailDeviceChange,
  focusDeviceId,
}: {
  /** Card to select and scroll to on arrival (the map menu's
   * ステータスを見る, 2026-12-27). */
  focusDeviceId?: string | null;
  onEditDevice?: (deviceId: string) => void;
  /** Selection for the Tips popup; mirrors the detail device. */
  onDetailDeviceChange?: (deviceId: string | null) => void;
  onEditDeviceAnnouncement?: (deviceId: string) => void;
  data: PortalDataV2;
  /** display.* resolution inputs (project instruction layer +
   * plugin declarations); absent = important-flag behaviour. */
  display?: StatusDisplayContext;
  status: StatusResponseView | null;
}) {
  const [detailDeviceId, setDetailDeviceId] = useState<string | null>(
    null,
  );
  // Selection outlives the detail popup so the modeless Tips
  // popup stays usable after the detail is closed.
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(
    focusDeviceId ?? null,
  );
  // Arriving from the map: bring the focused card into view
  // once it is rendered (status may land after first paint).
  useEffect(() => {
    if (!focusDeviceId) {
      return;
    }
    document
      .querySelector(
        `[data-status-device-id="${CSS.escape(focusDeviceId)}"]`,
      )
      ?.scrollIntoView({ block: "center" });
  }, [focusDeviceId, status]);
  useEffect(() => {
    onDetailDeviceChange?.(selectedDeviceId);
  }, [selectedDeviceId, onDetailDeviceChange]);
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
  // Cards are grouped by category only (2026-12-20 A案): no
  // network sections, and a multi-NIC device gets one card.
  // Its networks are named on the card instead.
  const categorize = (members: PortalDevice[]) =>
    PORTAL_DEVICE_CATEGORIES.map((category) => ({
      category,
      devices: members.filter((device) => device.category === category),
    })).filter((group) => group.devices.length > 0);
  const categoryGroups = categorize(devices);
  const knownNetworkIds = new Set(data.networks.map((n) => n.id));
  const networksById = new Map(data.networks.map((n) => [n.id, n]));
  const networkOrder = new Map(
    sortNetworksForDisplay(data.networks).map((n, index) => [
      n.id,
      index,
    ]),
  );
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
  // popup's primary interface). Null means no maintenance
  // items; the button still shows for edit / announcement.
  const connectUrlsFor = (
    device: PortalDevice,
    iface: (typeof data.interfaces)[number] | undefined,
  ) => {
    const sshServices = data.services.filter(
      (service) =>
        service.scheme === "ssh" && service.deviceId === device.id,
    );
    return buildDeviceConnectUrls(device, sshServices, iface, {
      devices: data.devices,
      interfaces: data.interfaces,
    });
  };

  // The judgement is device-level, filed under every network
  // key the device sits on; any one of them reads the same.
  const bubbleFor = (device: PortalDevice) => {
    if (!bubbleMaps) {
      return undefined;
    }
    for (const iface of interfacesByDevice.get(device.id) ?? []) {
      const key =
        iface.networkId && knownNetworkIds.has(iface.networkId)
          ? iface.networkId
          : NO_NETWORK_KEY;
      const bubble = bubbleMaps.byDeviceNetwork.get(
        `${device.id}:${key}`,
      );
      if (bubble) {
        return bubble;
      }
    }
    return bubbleMaps.byDeviceNetwork.get(
      `${device.id}:${NO_NETWORK_KEY}`,
    );
  };

  const cardFor = (device: PortalDevice) => {
    const entry = deviceEntries.get(Number(device.id));
    const modes = entry
      ? resolveDisplayModes(entry, display)
      : new Map<string, DisplayMode>();
    const bubble = bubbleFor(device);
    // The card shows the important keys, in report order: the
    // display.* select when the reporter declares it, else the
    // reported important flag (2026-12-10 / 2026-12-13).
    const keys = cardPropertyKeys(entry?.properties, modes);
    // Every interface gets one row on the one card
    // (2026-12-20 A案), the management interface marked.
    const ifaces = interfacesByDevice.get(device.id) ?? [];
    // One tuple row per interface: its network (coloured) on
    // the left, its IP on the right, so the pairing reads
    // directly instead of two separate lists (2026-12-29 mock).
    // Rows follow the network display order; interfaces with
    // no (known) network keep their IP row with a blank left
    // side, after the networked rows.
    const networkIpRows = ifaces
      .map((iface, index) => ({
        iface,
        index,
        network:
          iface.networkId && knownNetworkIds.has(iface.networkId)
            ? networksById.get(iface.networkId)
            : undefined,
      }))
      .sort((a, b) => {
        const orderA = a.network
          ? (networkOrder.get(a.network.id) ?? 0)
          : Number.MAX_SAFE_INTEGER;
        const orderB = b.network
          ? (networkOrder.get(b.network.id) ?? 0)
          : Number.MAX_SAFE_INTEGER;
        return orderA - orderB || a.index - b.index;
      });
    const connect = connectUrlsFor(
      device,
      ifaces.find(
        (iface) =>
          iface.id === device.managementInterfaceId &&
          iface.ip.trim(),
      ) ?? ifaces.find((iface) => iface.ip.trim()),
    );
    const statusExpected =
      entry?.statusExpected ??
      ((device.statusEnabled ?? device.monitorEnabled ?? true) &&
        Boolean(device.managementInterfaceId));
    // Dimmed only when both monitoring switches are off; a
    // device monitored on either channel reads as monitored.
    const unmonitored =
      (device.activeEnabled ?? device.monitorEnabled ?? true) ===
        false &&
      (device.statusEnabled ?? device.monitorEnabled ?? true) ===
        false;
    const stale =
      bubble?.kind === "timeout" || (statusExpected && entry?.timedOut);
    return (
      <article
        className={`ouchi-status-card${
          device.id === selectedDeviceId ? " is-selected" : ""
        }${stale ? " is-stale" : ""}${
          unmonitored ? " is-unmonitored" : ""
        }`}
        data-status-device-id={device.id}
        key={device.id}
        onClick={() => { setSelectedDeviceId(device.id); setDetailDeviceId(device.id); }}
      >
        {/* The map view's alarm bubble, shared as-is (2026-12-14):
            warning yellow, err+ red, timeout purple, several
            alarms cycling every three seconds. The bubble info
            already excludes hidden keys. */}
        <StatusBubble announcement={device.announcement} info={bubble} />
        <header>
          <DeviceIcon
            category={device.category}
            iconKey={device.iconKey}
            size={20}
          />
          <h3>{deviceName(device)}</h3>
          <DeviceConnectButton
            deviceId={Number(device.id)}
            deviceName={deviceName(device)}
            menuAlign="right"
            onEdit={
              onEditDevice ? () => onEditDevice(device.id) : undefined
            }
            onEditAnnouncement={
              onEditDeviceAnnouncement
                ? () => onEditDeviceAnnouncement(device.id)
                : undefined
            }
            targets={connect}
          />
        </header>
        <div className="ouchi-status-card-network-ips">
          {networkIpRows.length > 0 ? (
            networkIpRows.map(({ iface, network }) => (
              <p className="ouchi-status-card-network-ip" key={iface.id}>
                <span
                  className="ouchi-status-card-network-name"
                  style={
                    network ? { color: network.accent } : undefined
                  }
                  title={network?.name}
                >
                  {network?.name ?? ""}
                </span>
                <span className="ouchi-status-card-network-ip-value">
                  {iface.ip.trim() ? iface.ip : iface.name}
                  {iface.id === device.managementInterfaceId
                    ? "（管理）"
                    : ""}
                </span>
              </p>
            ))
          ) : (
            <p className="ouchi-status-card-sub">
              インターフェースなし
            </p>
          )}
          {statusExpected && entry?.timedOut && entry.level !== null && (
            <p className="ouchi-status-card-sub">
              {`最終受信 ${entry.lastModified ? formatElapsed(Date.now() - Date.parse(entry.lastModified)) : ""}`}
            </p>
          )}
        </div>
        <dl className="ouchi-status-metrics ouchi-status-card-metrics">
          {keys.map((key) => {
            const alarm = alarmClass(
              entry?.properties?.[key]
                ? entry.properties[key].type === "array" ||
                    entry.properties[key].type === "map"
                  ? entry.properties[key].alarm?.level
                  : propertyAlarm(entry.properties[key])?.level
                : undefined,
            );
            return (
              <div
                className={`ouchi-status-metric-row${alarm ? ` ${alarm}` : ""}`}
                key={key}
              >
                <dt title={key}>{key}</dt>
                <dd>
                  <MetricValue entry={entry} propertyKey={key} />
                </dd>
              </div>
            );
          })}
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

  return (
    <main className="ouchi-status-view">
      <header className="ouchi-status-view-head">
        <StatusIcon className="ouchi-view-header-icon" size={24} />
        <h1>ステータス</h1>
      </header>
      <div className="ouchi-status-view-body">
      {status === null ? (
        <p className="ouchi-status-empty">
          ステータスを取得できませんでした
        </p>
      ) : (
        categoryGroups.map((categoryGroup) => (
          <div
            className="ouchi-status-category"
            key={categoryGroup.category}
          >
            <h2 className="ouchi-status-category-title">
              <DeviceCategoryIcon category={categoryGroup.category} />
              {DEVICE_CATEGORY_LABELS[categoryGroup.category]}
              <span className="ouchi-status-category-count">
                {categoryGroup.devices.length}
              </span>
            </h2>
            <div className="ouchi-status-grid">
              {categoryGroup.devices.map((device) => cardFor(device))}
            </div>
          </div>
        ))
      )}
      </div>
      {detailDevice && (
        <DeviceDetailDialog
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
          onClose={() => setDetailDeviceId(null)}
        />
      )}
    </main>
  );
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
 * plugin through ouchi's callback proxy (2026-12-22; the
 * browser no longer calls the plugin's published port, so a
 * socket-only plugin needs no published port), and a plugin
 * that is down or has dropped the file leaves the viewer in
 * its error state.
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
  const url = reporter
    ? `/api/plugins/${reporter.pluginId}/callback${file.path}`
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
  }, [file.path, reporter?.pluginId, isLog]);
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
  device,
  displayModes,
  entry,
  ifaces,
  onClose,
  onDetailDeviceChange,
}: {
  /** Selection for the Tips popup; mirrors the detail device. */
  onDetailDeviceChange?: (deviceId: string | null) => void;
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
  // with its lines indented under it. Cards use the one-row summary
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
        <div className="ouchi-status-detail-columns">
          <div className="ouchi-status-detail-column">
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
