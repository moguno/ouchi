import "./styles/portal-board.css";
import "./styles/portal-board-v2.css";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { GenericServiceMark } from "./genericIcons";
import { ServiceIcon } from "./icons";
import { iconifyIconUrl, parseIconReference } from "./iconCatalog";
import {
  type PortalDevice,
  type PortalDeviceCategory,
  type PortalInterface,
  type PortalGenericIconKey,
  type PortalIconReference,
  type PortalService,
} from "./types";
import {
  deviceName,
  serviceName,
  type DeviceVisual,
} from "./portalPresentation";
import {
  buildDeviceConnectUrls,
  buildRdpFile,
  downloadRdpFile,
} from "./urls";
import {
  DeviceConnectButton,
  SshConnectMenuButton,
} from "./SshConnectMenu";
import type {
  StatusAlarmInfo,
  StatusBubbleInfo,
  StatusBubbleItem,
  StatusBubbleKind,
} from "./statusPresentation";
import { PluginActionMenuButton } from "./PluginActionMenu";
import { announcementLines } from "./announcement";
import { isServicePressableOnInterface } from "./serviceReachability";

// Speech bubble for problem statuses: warning is a yellow bubble
// with a triangle (mdi:alert), err and above is red with a
// circled cross (mdi:close-circle), and a timeout is a purple
// bubble with a question mark (mdi:help) whose label names the
// unknown state (device judgements carry their own wording, e.g.
// I/Fステータス不明; anything else falls back to ステータス不明).
// The aria-label keeps the state available to assistive technology.
const BUBBLE_LABELS: Record<StatusBubbleKind, string> = {
  warning: "警告ステータス",
  alert: "異常ステータス",
  timeout: "ステータス不明（タイムアウト）",
};

/** How far a small tile bubble must shift right so its left
 * edge stops at `minLeft` (relative to the tile). The pill is
 * right-anchored clear of the hamburger, so on a first-column
 * tile a wide pill spilled past the card's left edge
 * (2026-12-28); shifting right keeps the label readable
 * instead of ellipsizing it away. */
export function bubbleShiftRight(
  offsetLeft: number,
  currentShift: number,
  minLeft: number,
): number {
  const unshiftedLeft = offsetLeft - currentShift;
  return Math.max(0, minLeft - unshiftedLeft);
}

export function StatusBubble({
  info,
  announcement,
  small = false,
}: {
  info?: StatusBubbleInfo | null;
  /** Human announcement (2026-12-20, multi-line 2026-12-22):
   * each non-empty line is shown as a pale teal bubble with a
   * megaphone, cycling ahead of the alarm bubbles every three
   * seconds; a single line alone rests. */
  announcement?: string | null;
  small?: boolean;
}) {
  const announcements = announcementLines(announcement);
  // Cycle slots: one per announcement line, then the bubble
  // items in order — reachability and status are independent
  // items (2026-12-28), and an alarm item expands to one slot
  // per alarm. A service bubble is a single item.
  const bubbleItems = info
    ? info.items && info.items.length > 0
      ? info.items
      : [info]
    : [];
  const bubbleSlots: Array<{
    item: StatusBubbleItem;
    alarm?: StatusAlarmInfo;
  }> = [];
  for (const item of bubbleItems) {
    if (item.alarms && item.alarms.length > 0) {
      for (const alarm of item.alarms) {
        bubbleSlots.push({ item, alarm });
      }
    } else {
      bubbleSlots.push({ item });
    }
  }
  const slotCount = bubbleSlots.length + announcements.length;
  const cycleKey = [
    announcements.join("\n"),
    ...bubbleSlots.map(
      ({ item, alarm }) =>
        `${item.kind}:${item.message ?? ""}:${item.label ?? ""}:${
          alarm ? `${alarm.key}:${alarm.level}:${alarm.message ?? ""}` : ""
        }`,
    ),
  ].join("|");
  const [index, setIndex] = useState(0);
  // Left-edge clamp for small tile bubbles (see bubbleShiftRight):
  // measured from layout offsets, which ignore the pop/bob
  // transform, and applied as a negative right margin so the
  // animation keeps owning `transform`.
  const bubbleRef = useRef<HTMLSpanElement | null>(null);
  const [shift, setShift] = useState(0);
  const shiftRef = useRef(0);
  useLayoutEffect(() => {
    if (!small) {
      return;
    }
    const measure = () => {
      const el = bubbleRef.current;
      if (!el || !el.offsetParent) {
        return;
      }
      // -11px: the card's 13px padding minus a 2px inset, so a
      // first-column tile's pill stops at the card's left edge.
      const next = bubbleShiftRight(el.offsetLeft, shiftRef.current, -11);
      if (Math.abs(next - shiftRef.current) > 0.5) {
        shiftRef.current = next;
        setShift(next);
      }
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  });
  useEffect(() => {
    setIndex(0);
  }, [cycleKey]);
  useEffect(() => {
    if (slotCount < 2) {
      return;
    }
    const timer = setInterval(
      () => setIndex((current) => (current + 1) % slotCount),
      3000,
    );
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cycleKey]);
  if (!info && announcements.length === 0) {
    return null;
  }
  const slot = slotCount > 0 ? index % slotCount : 0;
  // Cycle position badge (2026-12-22, mock D案): inside the
  // bubble at its right end, white ground with dark text on
  // every bubble colour. A single slot shows no badge. The
  // aria-label already names every alarm, so the badge itself
  // is decorative for assistive technology.
  const indexBadge =
    slotCount >= 2 ? (
      <span aria-hidden="true" className="ouchi-status-bubble-index">
        {slot + 1}/{slotCount}
      </span>
    ) : null;
  const showingAnnouncement = slot < announcements.length;
  const clamped = small && shift > 0;
  const bubbleStyle =
    clamped ? { marginRight: -shift } : undefined;
  if (showingAnnouncement) {
    const fullText = announcements[slot];
    const text =
      !small && fullText.length > 20
        ? `${fullText.slice(0, 20)}…`
        : fullText;
    return (
      <span
        aria-label={`アナウンス：${fullText}`}
        className={[
          "ouchi-status-bubble",
          "ouchi-status-bubble--announcement",
          "ouchi-status-bubble--text",
          small ? "ouchi-status-bubble--small" : "",
          clamped ? "ouchi-status-bubble--clamped-left" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        ref={bubbleRef}
        role="img"
        style={bubbleStyle}
      >
        <span className="ouchi-status-bubble-label">
          <MegaphoneIcon size={small ? 11 : 13} />
          <span className="ouchi-status-bubble-text">{text}</span>
          {indexBadge}
        </span>
      </span>
    );
  }
  const current = bubbleSlots[slot - announcements.length];
  const { kind, message, label } = current.item;
  const currentAlarm = current.alarm;
  const alarmText = currentAlarm
    ? (currentAlarm.message ?? currentAlarm.key)
    : null;
  const fullText =
    alarmText ??
    message ??
    label ??
    (kind === "timeout" ? "ステータス不明" : null);
  // Card bubbles show at most 20 characters (2026-12-04 spec); the
  // aria-label above keeps the full message. Tile bubbles are much
  // narrower and rely on the CSS ellipsis of the label span instead.
  const text =
    fullText && !small && fullText.length > 20
      ? `${fullText.slice(0, 20)}…`
      : fullText;
  const spoken = bubbleItems
    .flatMap((item) =>
      item.alarms && item.alarms.length > 0
        ? item.alarms.map((alarm) => alarm.message ?? alarm.key)
        : [item.message ?? item.label],
    )
    .filter(Boolean)
    .join("、");
  // The icon follows the bubble kind (the worst level, like the
  // colour), not the alarm currently cycling through. A
  // colour-only bubble (no text) shows the icon alone.
  const icon = <AlarmIcon kind={kind} size={small ? 11 : 13} />;
  return (
    <span
      aria-label={
        spoken ? `${BUBBLE_LABELS[kind]}：${spoken}` : BUBBLE_LABELS[kind]
      }
      className={[
        "ouchi-status-bubble",
        `ouchi-status-bubble--${kind}`,
        small ? "ouchi-status-bubble--small" : "",
        // A colour-only bubble that cycles (announcement plus a
        // text-less alarm) widens into the labelled pill so the
        // position badge fits inside.
        text || indexBadge ? "ouchi-status-bubble--text" : "",
        icon && !text && !indexBadge ? "ouchi-status-bubble--icon" : "",
        clamped ? "ouchi-status-bubble--clamped-left" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      ref={bubbleRef}
      role="img"
      style={bubbleStyle}
    >
      {text || icon ? (
        <span className="ouchi-status-bubble-label">
          {icon}
          {text ? (
            <span className="ouchi-status-bubble-text">{text}</span>
          ) : null}
          {indexBadge}
        </span>
      ) : null}
    </span>
  );
}

function AlarmIcon({
  kind,
  size = 13,
}: {
  kind: StatusBubbleKind;
  size?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      className={`ouchi-status-bubble-icon ouchi-status-bubble-icon--${kind}`}
      fill="currentColor"
      height={size}
      viewBox="0 0 24 24"
      width={size}
    >
      {kind === "warning" ? (
        // mdi:alert
        <path d="M13 14h-2V9h2m0 9h-2v-2h2M1 21h22L12 2z" />
      ) : kind === "alert" ? (
        // mdi:close-circle
        <path d="M12 2c5.53 0 10 4.47 10 10s-4.47 10-10 10S2 17.53 2 12S6.47 2 12 2m3.59 5L12 10.59L8.41 7L7 8.41L10.59 12L7 15.59L8.41 17L12 13.41L15.59 17L17 15.59L13.41 12L17 8.41z" />
      ) : (
        // mdi:help
        <path d="M10 19h3v3h-3zm2-17c5.35.22 7.68 5.62 4.5 9.67c-.83 1-2.17 1.66-2.83 2.5C13 15 13 16 13 17h-3c0-1.67 0-3.08.67-4.08c.66-1 2-1.59 2.83-2.25C15.92 8.43 15.32 5.26 12 5a3 3 0 0 0-3 3H6a6 6 0 0 1 6-6" />
      )}
    </svg>
  );
}

function MegaphoneIcon({ size = 13 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      fill="currentColor"
      height={size}
      viewBox="0 0 24 24"
      width={size}
    >
      <path d="M3 9.5v5h3.2L14 19.6V4.4L6.2 9.5H3z" />
      <path
        d="M16.5 8.8a4.4 4.4 0 0 1 0 6.4M18.8 6.4a7.8 7.8 0 0 1 0 11.2"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.8"
      />
      <path d="M6.4 15.2 7.6 20a1.4 1.4 0 0 0 2.7-.6l-.7-3.6z" />
    </svg>
  );
}

const DEVICE_CATEGORY_ICON_KEYS: Record<
  PortalDeviceCategory,
  PortalGenericIconKey
> = {
  network: "switch",
  physical: "server",
  vm: "container",
  service: "applications",
};

export function DeviceCategoryIcon({
  category,
}: {
  category: PortalDeviceCategory;
}) {
  return (
    <span
      aria-hidden="true"
      className={`ouchi-device-category-icon ouchi-device-category-icon--${category}`}
    >
      <GenericServiceMark kind={DEVICE_CATEGORY_ICON_KEYS[category]} />
    </span>
  );
}

/** Device icon: the stored iconKey when set, otherwise the
 * category default derived here on the display side (never
 * stored). No colour is attached. */
export function DeviceIcon({
  category,
  iconKey,
  size = 26,
}: {
  category: PortalDeviceCategory;
  iconKey?: PortalIconReference | null;
  size?: number;
}) {
  const parsed = parseIconReference(iconKey ?? null);
  const src =
    parsed.kind === "url"
      ? parsed.id
      : parsed.kind === "iconify"
        ? iconifyIconUrl(parsed.id)
        : null;
  if (!src) {
    return (
      <span
        className="ouchi-device-icon"
        style={{ width: size, height: size }}
      >
        <DeviceCategoryIcon category={category} />
      </span>
    );
  }
  return (
    <span
      className="ouchi-device-icon"
      style={{ width: size, height: size }}
    >
      <img
        alt=""
        aria-hidden="true"
        height={size}
        src={src}
        width={size}
      />
    </span>
  );
}

function ServiceTile({
  service,
  iface,
  demoMode,
  iconBaseUrl,
  allowRemoteIcons,
  onDemoClick,
  selected,
  onSelect,
  onEditService,
  onEditServiceAnnouncement,
  statusInfo,
  pressable,
}: {
  service: PortalService;
  iface: PortalInterface;
  /** False on a non-management frame: dimmed, not clickable
   * (the hamburger menu still opens). */
  pressable: boolean;
  demoMode: boolean;
  iconBaseUrl: string;
  allowRemoteIcons: boolean;
  onDemoClick: () => void;
  selected: boolean;
  onSelect: (serviceId: string) => void;
  onEditService?: (serviceId: string) => void;
  onEditServiceAnnouncement?: (serviceId: string) => void;
  statusInfo?: StatusBubbleInfo | null;
}) {
  const href = service.url ?? "";
  const rdpFile = !pressable
    ? null
    : service.forwardPort != null && service.forwardIp?.trim()
      ? buildRdpFile(
          { ...service, port: service.forwardPort },
          { ip: service.forwardIp },
        )
      : buildRdpFile(service, iface);
  const name = serviceName(service);
  const icon = (
    <span className="ouchi-service-icon-wrap">
      <ServiceIcon
        allowRemoteAssets={allowRemoteIcons}
        iconKey={service.iconKey}
        serviceUrl={href}
        size={42}
      />
    </span>
  );
  // The icon is the jump target: clicking it opens the service and
  // never touches the selection. The rest of the tile selects the
  // service (and shows its relations).
  const iconTarget = !pressable ? (
    icon
  ) : demoMode ? (
    <button
      aria-label={`${name}を開く`}
      className="ouchi-service-icon-link"
      onClick={(event) => {
        event.stopPropagation();
        onDemoClick();
      }}
      type="button"
    >
      {icon}
    </button>
  ) : service.scheme === "ssh" && href ? (
    // SSH tiles open the SSH connect menu (built-in terminal).
    <SshConnectMenuButton
      sshUrl={href}
      triggerClassName="ouchi-service-icon-link"
      triggerLabel={`${name}を開く`}
    >
      {icon}
    </SshConnectMenuButton>
  ) : href ? (
    <a
      aria-label={`${name}を開く`}
      className="ouchi-service-icon-link"
      href={href}
      onClick={(event) => event.stopPropagation()}
      rel="noreferrer"
      target="_blank"
    >
      {icon}
    </a>
  ) : rdpFile ? (
    <button
      aria-label={`${name}の .rdp ファイルをダウンロード`}
      className="ouchi-service-icon-link"
      onClick={(event) => {
        event.stopPropagation();
        downloadRdpFile(rdpFile);
      }}
      type="button"
    >
      {icon}
    </button>
  ) : (
    icon
  );
  return (
    <div
      aria-disabled={pressable ? undefined : true}
      className={[
        "ouchi-service-tile",
        demoMode && pressable ? "ouchi-service-tile--demo" : "",
        pressable && !demoMode && !href && !rdpFile
          ? "ouchi-service-tile--disabled"
          : "",
        pressable ? "" : "ouchi-service-tile--unpressable",
        selected ? "ouchi-service-tile--selected" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-pressable={pressable ? "true" : "false"}
      data-service-id={service.id}
      onClick={(event) => {
        event.stopPropagation();
        if (pressable) {
          onSelect(service.id);
        }
      }}
    >
      <StatusBubble announcement={service.announcement} info={statusInfo} small />
      {iconTarget}
      <PluginActionMenuButton
        label={`${name}のメニュー`}
        menuAlign="right"
        onEdit={
          onEditService ? () => onEditService(service.id) : undefined
        }
        onEditAnnouncement={
          onEditServiceAnnouncement
            ? () => onEditServiceAnnouncement(service.id)
            : undefined
        }
        target={{ type: "service", serviceId: Number(service.id) }}
        triggerVariant="hamburger"
      />
      <span className="ouchi-service-copy">
        <strong>{name}</strong>
        <small>
          {service.scheme === "ssh" && href
            ? href
            : service.scheme === "rdp"
              ? `${service.sshUsername ? `${service.sshUsername}@` : ""}${iface.ip}:${service.port}`
              : `${service.port}/${service.protocol}`}
        </small>
      </span>
    </div>
  );
}

export function DeviceCard({
  iface,
  device,
  services,
  visual,
  sameDevice,
  selectedDeviceId,
  onSelect,
  onEditDevice,
  onEditService,
  onEditDeviceAnnouncement,
  onEditServiceAnnouncement,
  onViewDeviceStatus,
  selectedServiceId,
  onSelectService,
  demoMode,
  iconBaseUrl,
  allowRemoteIcons,
  onDemoServiceClick,
  statusInfo,
  serviceStatusInfo,
  allDevices,
  allInterfaces,
}: {
  iface: PortalInterface;
  device: PortalDevice;
  services: PortalService[];
  visual: DeviceVisual;
  sameDevice: boolean;
  selectedDeviceId?: string;
  onSelect: (deviceId: string) => void;
  onEditDevice?: (deviceId: string) => void;
  onEditService?: (serviceId: string) => void;
  onEditDeviceAnnouncement?: (deviceId: string) => void;
  onEditServiceAnnouncement?: (serviceId: string) => void;
  onViewDeviceStatus?: (deviceId: string) => void;
  selectedServiceId?: string;
  onSelectService: (serviceId: string) => void;
  demoMode: boolean;
  iconBaseUrl: string;
  allowRemoteIcons: boolean;
  onDemoServiceClick: () => void;
  statusInfo?: StatusBubbleInfo | null;
  serviceStatusInfo?: ReadonlyMap<string, StatusBubbleInfo>;
  /** Portal-wide lists for jump-route / admin-forward
   * resolution in the connect menu. */
  allDevices?: PortalDevice[];
  allInterfaces?: PortalInterface[];
}) {
  const selected = device.id === selectedDeviceId;
  const petname = device.petname?.trim();
  const displayName = deviceName(device);
  // The title's connect button (2026-12-09, replacing the
  // selection radio, whose job the card border now does alone):
  // this card's interface is the connection target.
  const connect = buildDeviceConnectUrls(
    device,
    services.filter((service) => service.scheme === "ssh"),
    iface,
    { devices: allDevices, interfaces: allInterfaces },
  );
  const style =
    visual.mode === "related" && visual.color
      ? ({ "--ouchi-relation-color": visual.color } as CSSProperties)
      : undefined;

  return (
    <article
      aria-labelledby={`device-${iface.id}`}
      className={[
        "ouchi-node-card",
        device.category === "vm" ? "ouchi-device-card--vm" : "",
        `ouchi-device-card--${visual.mode}`,
      ]
        .filter(Boolean)
        .join(" ")}
      data-device-id={device.id}
      data-interface-id={iface.id}
      onClick={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest("a, button")
        ) {
          return;
        }
        onSelect(device.id);
      }}
      style={style}
    >
      <StatusBubble announcement={device.announcement} info={statusInfo} />
      <header className="ouchi-node-header">
        <button
          aria-label={`${displayName}を${selected ? "選択解除" : "選択"}`}
          aria-pressed={selected}
          className="ouchi-node-select-button"
          onClick={() => onSelect(device.id)}
          type="button"
        >
          <span className="ouchi-device-title">
            <DeviceIcon
              category={device.category}
              iconKey={device.iconKey}
              size={20}
            />
            <span
              className="ouchi-device-title-name"
              id={`device-${iface.id}`}
            >
              {displayName}
            </span>
            {sameDevice && selected && (
              <span className="ouchi-same-device-badge">同一デバイス</span>
            )}
          </span>
          <span className="ouchi-node-address">
            {iface.ip || "IP未登録"}
            {petname ? ` / ${device.name}` : ""}
            {` / ${iface.name}`}
          </span>
        </button>
        <DeviceConnectButton
          deviceId={Number(device.id)}
          deviceName={displayName}
          menuAlign="right"
          onEdit={
            onEditDevice ? () => onEditDevice(device.id) : undefined
          }
          onEditAnnouncement={
            onEditDeviceAnnouncement
              ? () => onEditDeviceAnnouncement(device.id)
              : undefined
          }
          onViewStatus={
            onViewDeviceStatus
              ? () => onViewDeviceStatus(device.id)
              : undefined
          }
          targets={connect}
        />
      </header>

      {services.length === 0 ? (
        <p className="ouchi-node-empty">サービス未登録</p>
      ) : (
        <div className="ouchi-service-grid">
          {services.map((service) => (
            <ServiceTile
              key={service.id}
              iface={iface}
              service={service}
              demoMode={demoMode}
              iconBaseUrl={iconBaseUrl}
              allowRemoteIcons={allowRemoteIcons}
              onDemoClick={onDemoServiceClick}
              onEditService={onEditService}
              onEditServiceAnnouncement={onEditServiceAnnouncement}
              onSelect={onSelectService}
              pressable={isServicePressableOnInterface(
                service,
                device,
                iface,
              )}
              selected={service.id === selectedServiceId}
              statusInfo={serviceStatusInfo?.get(service.id)}
            />
          ))}
        </div>
      )}

    </article>
  );
}
