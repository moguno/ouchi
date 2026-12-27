import "./styles/portal-board.css";
import "./styles/portal-board-v2.css";
import type { CSSProperties } from "react";
import { ExternalLinkIcon, NetworkIcon } from "./icons";
import {
  DEVICE_CATEGORY_LABELS,
  PORTAL_DEVICE_CATEGORIES,
  type PortalDataV2,
  type PortalInterface,
  type PortalNetwork,
  type PortalService,
} from "./types";
import { sortNetworksForDisplay } from "./networkOrder";
import {
  DeviceCard,
  DeviceCategoryIcon,
  DeviceIcon,
  StatusBubble,
} from "./DeviceCard";
import {
  deviceName,
  deviceVisual,
  serviceName,
} from "./portalPresentation";
import type { StatusBubbleInfo } from "./statusPresentation";
import {
  RELATION_DISPLAY_MODE_LABELS,
  relationDisplayMode,
  type RelationDisplayModes,
} from "./relationDisplay";
import type { PortalRelationName } from "./types";
import {
  JUMP_RELATION_COLOR,
  JUMP_RELATION_MODE_KEY,
  JUMP_RELATION_NAME,
  jumpSystemRelations,
} from "./systemRelations";
import { NetworkMenuButton } from "./SshConnectMenu";
import { isServicePressableOnInterface } from "./serviceReachability";

export function RelationFilterBar({
  modes,
  onCycle,
  relationNames,
  showJumpRelation = false,
}: {
  modes?: RelationDisplayModes;
  onCycle: (relationName: string) => void;
  relationNames: PortalRelationName[];
  /** Show the system relation 「踏み台」 chip (square mark)
   * after the user relation names. */
  showJumpRelation?: boolean;
}) {
  if (relationNames.length === 0 && !showJumpRelation) {
    return null;
  }
  const jumpMode = relationDisplayMode(modes, JUMP_RELATION_MODE_KEY);
  return (
    <div aria-label="関係フィルター" className="ouchi-relation-filter" role="group">
      {relationNames.map((relationName) => {
        const mode = relationDisplayMode(modes, relationName.name);
        return (
          <button
            aria-label={`関係フィルター ${relationName.name}（${RELATION_DISPLAY_MODE_LABELS[mode]}）`}
            className={`ouchi-relation-filter-chip ouchi-relation-filter-chip--${mode}`}
            key={relationName.id}
            onClick={() => onCycle(relationName.name)}
            style={
              {
                "--ouchi-relation-color": relationName.color,
              } as CSSProperties
            }
            title={`${relationName.name}: ${RELATION_DISPLAY_MODE_LABELS[mode]}（クリックで切り替え）`}
            type="button"
          >
            <span className="ouchi-relation-filter-dot" />
            {relationName.name}
          </button>
        );
      })}
      {showJumpRelation && (
        <button
          aria-label={`関係フィルター ${JUMP_RELATION_NAME}（${RELATION_DISPLAY_MODE_LABELS[jumpMode]}）`}
          className={`ouchi-relation-filter-chip ouchi-relation-filter-chip--${jumpMode}`}
          onClick={() => onCycle(JUMP_RELATION_MODE_KEY)}
          style={
            {
              "--ouchi-relation-color": JUMP_RELATION_COLOR,
            } as CSSProperties
          }
          title={`${JUMP_RELATION_NAME}: ${RELATION_DISPLAY_MODE_LABELS[jumpMode]}（クリックで切り替え）`}
          type="button"
        >
          <span className="ouchi-relation-filter-dot ouchi-relation-filter-dot--system" />
          {JUMP_RELATION_NAME}
        </button>
      )}
    </div>
  );
}

function visibleData(
  data: PortalDataV2,
  relationModes?: RelationDisplayModes,
): PortalDataV2 {
  return {
    ...data,
    relations: [
      ...data.relations.filter(
        (relation) =>
          relationDisplayMode(relationModes, relation.relationName) !==
          "hidden",
      ),
      // The derived system relation joins the relation list
      // here so the counterpart card highlights on selection
      // like a user relation's. It goes last, so a user
      // relation's color wins when both relate the same pair.
      ...(relationDisplayMode(relationModes, JUMP_RELATION_MODE_KEY) !==
      "hidden"
        ? jumpSystemRelations(data)
        : []),
    ],
  };
}

/** Services shown on an interface's device card: those
 * restricted to this interface, plus the owning device's
 * unrestricted (INADDR_ANY) services on every one of its
 * interfaces. Only the copy on the management interface's
 * frame is pressable; the other copies are dimmed
 * (2026-12-20). A device with no management interface shows
 * its unrestricted services dimmed on every frame, and a
 * SaaS pseudo-device with no interface in a network frame
 * does not appear on the map at all. */
function servicesForInterface(
  data: PortalDataV2,
  iface: PortalInterface,
): PortalService[] {
  return data.services.filter(
    (service) =>
      service.interfaceId === iface.id ||
      (service.interfaceId === null &&
        service.deviceId === iface.deviceId),
  );
}

function NetworkCard({
  network,
  data,
  selectedDeviceId,
  onSelect,
  onEditDevice,
  onEditService,
  onEditDeviceAnnouncement,
  onEditServiceAnnouncement,
  onViewDeviceStatus,
  onEditNetwork,
  selectedServiceId,
  onSelectService,
  demoMode,
  iconBaseUrl,
  allowRemoteIcons,
  onDemoServiceClick,
  deviceStatusInfo,
  serviceStatusInfo,
}: {
  network: PortalNetwork;
  data: PortalDataV2;
  selectedDeviceId?: string;
  onSelect: (deviceId: string) => void;
  onEditDevice?: (deviceId: string) => void;
  onEditService?: (serviceId: string) => void;
  onEditDeviceAnnouncement?: (deviceId: string) => void;
  onEditServiceAnnouncement?: (serviceId: string) => void;
  onViewDeviceStatus?: (deviceId: string) => void;
  onEditNetwork?: (networkId: string) => void;
  selectedServiceId?: string;
  onSelectService: (serviceId: string) => void;
  demoMode: boolean;
  iconBaseUrl: string;
  allowRemoteIcons: boolean;
  onDemoServiceClick: () => void;
  deviceStatusInfo?: ReadonlyMap<string, StatusBubbleInfo>;
  serviceStatusInfo?: ReadonlyMap<string, StatusBubbleInfo>;
}) {
  const interfaces = data.interfaces.filter(
    (iface) => iface.networkId === network.id,
  );
  const interfaceCounts = new Map<string, number>();
  for (const iface of data.interfaces) {
    if (iface.networkId === null) {
      continue;
    }
    interfaceCounts.set(
      iface.deviceId,
      (interfaceCounts.get(iface.deviceId) ?? 0) + 1,
    );
  }

  return (
    <article
      aria-labelledby={`network-${network.id}`}
      className="ouchi-network-card"
      style={
        {
          "--network-color": network.accent,
          "--network-bg": `color-mix(in srgb, ${network.accent} 8%, transparent)`,
          "--network-line": `color-mix(in srgb, ${network.accent} 50%, transparent)`,
        } as CSSProperties
      }
    >
      <header className="ouchi-network-header">
        <span className="ouchi-network-heading">
          <span className="ouchi-network-label">
            <span className="ouchi-network-glyph" aria-hidden="true">
              {network.name.slice(0, 1)}
            </span>
            <NetworkIcon iconKey={network.iconKey} size={20} />
            <span id={`network-${network.id}`}>{network.name}</span>
          </span>
          <span className="ouchi-network-meta">
            {network.cidr && <code>{network.cidr}</code>}
            <small>
              {new Set(interfaces.map((item) => item.deviceId)).size}台 / I/F{" "}
              {interfaces.length}件
            </small>
          </span>
        </span>
        {onEditNetwork && (
          <NetworkMenuButton
            networkName={network.name}
            onEdit={() => onEditNetwork(network.id)}
          />
        )}
      </header>

      {interfaces.length > 0 && (
        <div className="ouchi-device-category-stack">
          {PORTAL_DEVICE_CATEGORIES.filter((category) =>
            interfaces.some(
              (iface) =>
                data.devices.find(
                  (device) => device.id === iface.deviceId,
                )?.category === category,
            ),
          ).map((category) => {
            const categoryInterfaces = interfaces.filter(
              (iface) =>
                data.devices.find(
                  (device) => device.id === iface.deviceId,
                )?.category === category,
            );
            return (
              <div
                className={`ouchi-device-category ouchi-device-category--${category}`}
                key={category}
              >
                <header className="ouchi-device-category-header">
                  <DeviceCategoryIcon category={category} />
                  <h3 id={`category-${network.id}-${category}`}>
                    {DEVICE_CATEGORY_LABELS[category]}
                  </h3>
                  <span>{categoryInterfaces.length}</span>
                </header>
                {categoryInterfaces.length === 0 ? (
                  <p className="ouchi-device-category-empty">登録なし</p>
                ) : (
                  <div className="ouchi-node-grid">
                    {categoryInterfaces.map((iface) => {
                      const device = data.devices.find(
                        (item) => item.id === iface.deviceId,
                      );
                      if (!device) {
                        return null;
                      }
                      const services = servicesForInterface(
                        data,
                        iface,
                      );
                      return (
                        <DeviceCard
                          allDevices={data.devices}
                          allInterfaces={data.interfaces}
                          key={iface.id}
                          demoMode={demoMode}
                          device={device}
                          allowRemoteIcons={allowRemoteIcons}
                          iconBaseUrl={iconBaseUrl}
                          iface={iface}
                          onDemoServiceClick={onDemoServiceClick}
                          onEditDevice={onEditDevice}
                          onEditService={onEditService}
                          onEditDeviceAnnouncement={onEditDeviceAnnouncement}
                          onEditServiceAnnouncement={onEditServiceAnnouncement}
                          onViewDeviceStatus={onViewDeviceStatus}
                          onSelect={onSelect}
                          onSelectService={onSelectService}
                          sameDevice={
                            (interfaceCounts.get(device.id) ?? 0) > 1
                          }
                          selectedDeviceId={selectedDeviceId}
                          selectedServiceId={selectedServiceId}
                          serviceStatusInfo={serviceStatusInfo}
                          services={services}
                          statusInfo={deviceStatusInfo?.get(
                            `${device.id}:${network.id}`,
                          )}
                          visual={deviceVisual(
                            device.id,
                            selectedDeviceId,
                            data.relations,
                          )}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </article>
  );
}

export function IconBoard({
  data,
  relationModes,
  selectedDeviceId,
  onSelect,
  onEditDevice,
  onEditService,
  onEditDeviceAnnouncement,
  onEditServiceAnnouncement,
  onViewDeviceStatus,
  onEditNetwork,
  selectedServiceId,
  onSelectService,
  demoMode,
  iconBaseUrl,
  allowRemoteIcons,
  onDemoServiceClick,
  deviceStatusInfo,
  serviceStatusInfo,
}: {
  data: PortalDataV2;
  relationModes?: RelationDisplayModes;
  selectedDeviceId?: string;
  onSelect: (deviceId: string) => void;
  onEditDevice?: (deviceId: string) => void;
  onEditService?: (serviceId: string) => void;
  onEditDeviceAnnouncement?: (deviceId: string) => void;
  onEditServiceAnnouncement?: (serviceId: string) => void;
  onViewDeviceStatus?: (deviceId: string) => void;
  onEditNetwork?: (networkId: string) => void;
  selectedServiceId?: string;
  onSelectService: (serviceId: string) => void;
  demoMode: boolean;
  iconBaseUrl: string;
  allowRemoteIcons: boolean;
  onDemoServiceClick: () => void;
  deviceStatusInfo?: ReadonlyMap<string, StatusBubbleInfo>;
  serviceStatusInfo?: ReadonlyMap<string, StatusBubbleInfo>;
}) {
  return (
    <div className="ouchi-network-stack">
      {sortNetworksForDisplay(data.networks).map((network) => (
        <NetworkCard
          data={visibleData(data, relationModes)}
          demoMode={demoMode}
          allowRemoteIcons={allowRemoteIcons}
          deviceStatusInfo={deviceStatusInfo}
          iconBaseUrl={iconBaseUrl}
          key={network.id}
          network={network}
          onDemoServiceClick={onDemoServiceClick}
          serviceStatusInfo={serviceStatusInfo}
          onEditDevice={onEditDevice}
          onEditNetwork={onEditNetwork}
          onEditService={onEditService}
          onEditDeviceAnnouncement={onEditDeviceAnnouncement}
          onEditServiceAnnouncement={onEditServiceAnnouncement}
          onViewDeviceStatus={onViewDeviceStatus}
          onSelect={onSelect}
          onSelectService={onSelectService}
          selectedDeviceId={selectedDeviceId}
          selectedServiceId={selectedServiceId}
        />
      ))}
    </div>
  );
}

function ListService({
  service,
  iface,
  demoMode,
  onDemoClick,
  selected,
  onSelect,
  pressable,
}: {
  service: PortalService;
  iface: PortalInterface;
  demoMode: boolean;
  onDemoClick: () => void;
  selected: boolean;
  onSelect: (serviceId: string) => void;
  pressable: boolean;
}) {
  const href = service.url ?? "";
  const name = serviceName(service);
  // The external-link mark is the jump target; the row itself
  // selects the service, mirroring the tile board's split.
  const jump = !pressable ? null : demoMode ? (
    <button
      aria-label={`${name}を開く`}
      className="ouchi-list-service-jump"
      onClick={(event) => {
        event.stopPropagation();
        onDemoClick();
      }}
      type="button"
    >
      <ExternalLinkIcon size={14} />
    </button>
  ) : href ? (
    <a
      aria-label={`${name}を開く`}
      className="ouchi-list-service-jump"
      href={href}
      onClick={(event) => event.stopPropagation()}
      rel="noreferrer"
      target="_blank"
    >
      <ExternalLinkIcon size={14} />
    </a>
  ) : null;
  return (
    <div
      aria-disabled={pressable ? undefined : true}
      className={[
        "ouchi-list-service",
        selected ? "ouchi-list-service--selected" : "",
        pressable ? "" : "ouchi-list-service--unpressable",
      ]
        .filter(Boolean)
        .join(" ")}
      onClick={(event) => {
        event.stopPropagation();
        if (pressable) {
          onSelect(service.id);
        }
      }}
    >
      <span className="ouchi-list-service-name">{name}</span>
      <small>
        {service.port}/{service.protocol}
      </small>
      {jump}
    </div>
  );
}

export function ListBoard({
  data,
  relationModes,
  selectedDeviceId,
  onSelect,
  onEditNetwork,
  selectedServiceId,
  onSelectService,
  demoMode,
  onDemoServiceClick,
  deviceStatusInfo,
}: {
  data: PortalDataV2;
  relationModes?: RelationDisplayModes;
  selectedDeviceId?: string;
  onSelect: (deviceId: string) => void;
  onEditDevice?: (deviceId: string) => void;
  onEditService?: (serviceId: string) => void;
  onEditDeviceAnnouncement?: (deviceId: string) => void;
  onEditServiceAnnouncement?: (serviceId: string) => void;
  onEditNetwork?: (networkId: string) => void;
  selectedServiceId?: string;
  onSelectService: (serviceId: string) => void;
  demoMode: boolean;
  onDemoServiceClick: () => void;
  deviceStatusInfo?: ReadonlyMap<string, StatusBubbleInfo>;
}) {
  const interfaceCounts = new Map<string, number>();
  for (const iface of data.interfaces) {
    if (iface.networkId === null) {
      continue;
    }
    interfaceCounts.set(
      iface.deviceId,
      (interfaceCounts.get(iface.deviceId) ?? 0) + 1,
    );
  }

  return (
    <div className="ouchi-list-stack">
      {sortNetworksForDisplay(data.networks).map((network) => {
        const interfaces = data.interfaces.filter(
          (iface) => iface.networkId === network.id,
        );

        return (
          <section
            className="ouchi-list-network"
            key={network.id}
            style={
                    {
                      "--network-color": network.accent,
                      "--network-bg": `color-mix(in srgb, ${network.accent} 8%, transparent)`,
                      "--network-line": `color-mix(in srgb, ${network.accent} 50%, transparent)`,
                    } as CSSProperties
                  }
          >
            <header className="ouchi-list-network-header">
              <div className="ouchi-network-heading">
                <span>
                  <span className="ouchi-network-label">
                    <span className="ouchi-network-glyph" aria-hidden="true">
                      {network.name.slice(0, 1)}
                    </span>
                    <NetworkIcon iconKey={network.iconKey} size={20} />
                    <strong>{network.name}</strong>
                  </span>
                  <p>{network.cidr || "CIDRなし"}</p>
                </span>
                <span className="ouchi-list-count">
                  デバイス{" "}
                  {new Set(interfaces.map((item) => item.deviceId)).size}台 /
                  I/F {interfaces.length}件
                </span>
              </div>
              {onEditNetwork && (
                <NetworkMenuButton
                  networkName={network.name}
                  onEdit={() => onEditNetwork(network.id)}
                />
              )}
            </header>

            {interfaces.length > 0 && (
              <div className="ouchi-list-category-stack">
                {PORTAL_DEVICE_CATEGORIES.filter((category) =>
                  interfaces.some(
                    (iface) =>
                      data.devices.find(
                        (device) => device.id === iface.deviceId,
                      )?.category === category,
                  ),
                ).map((category) => {
                  const categoryInterfaces = interfaces.filter(
                    (iface) =>
                      data.devices.find(
                        (device) => device.id === iface.deviceId,
                      )?.category === category,
                  );
                  return (
                    <section
                      className={`ouchi-list-category ouchi-list-category--${category}`}
                      key={category}
                    >
                      <header className="ouchi-list-category-header">
                        <DeviceCategoryIcon category={category} />
                        <strong>{DEVICE_CATEGORY_LABELS[category]}</strong>
                        <span>{categoryInterfaces.length}</span>
                      </header>
                      {categoryInterfaces.length === 0 ? (
                        <p className="ouchi-list-category-empty">登録なし</p>
                      ) : (
                        <div className="ouchi-list-node-list">
                          {categoryInterfaces.map((iface) => {
                            const device = data.devices.find(
                              (item) => item.id === iface.deviceId,
                            );
                            if (!device) {
                              return null;
                            }
                            const visual = deviceVisual(
                              device.id,
                              selectedDeviceId,
                              visibleData(data, relationModes).relations,
                            );
                            const services = servicesForInterface(
                              data,
                              iface,
                            );
                            const selected =
                              device.id === selectedDeviceId;
                            const petname = device.petname?.trim();
                            const displayName = deviceName(device);
                            return (
                              <div
                                className={[
                                  "ouchi-list-node",
                                  device.category === "vm" ? "ouchi-list-node--vm" : "",
                                  `ouchi-list-node--${visual.mode}`,
                                ]
                                  .filter(Boolean)
                                  .join(" ")}
                                data-device-id={device.id}
                                data-interface-id={iface.id}
                                key={iface.id}
                                onClick={(event) => {
                                  if (
                                    event.target instanceof Element &&
                                    event.target.closest("a, button")
                                  ) {
                                    return;
                                  }
                                  onSelect(device.id);
                                }}
                                style={
                                  visual.mode === "related" &&
                                  visual.color
                                    ? ({
                                        "--ouchi-relation-color":
                                          visual.color,
                                      } as CSSProperties)
                                    : undefined
                                }
                              >
                                <StatusBubble
                                  announcement={device.announcement}
                                  info={deviceStatusInfo?.get(
                                    `${device.id}:${network.id}`,
                                  )}
                                />
                                <div className="ouchi-list-node-summary">
                                  <div className="ouchi-list-node-meta">
                                    <DeviceIcon
                                      category={device.category}
                                      iconKey={device.iconKey}
                                      size={18}
                                    />
                                    <button
                                      aria-label={`${displayName}を${selected ? "選択解除" : "選択"}`}
                                      aria-pressed={selected}
                                      className="ouchi-list-select-button"
                                      onClick={() => onSelect(device.id)}
                                      type="button"
                                    >
                                      <strong>{displayName}</strong>
                                    </button>
                                    {selected &&
                                      (interfaceCounts.get(device.id) ?? 0) >
                                        1 && (
                                        <span className="ouchi-same-device-badge">
                                          同一デバイス
                                        </span>
                                      )}
                                    <code>{iface.ip || "IP未登録"}</code>
                                    {petname && <small>{device.name}</small>}
                                    <small>{iface.name}</small>
                                  </div>
                                  <div className="ouchi-list-services">
                                    {services.length === 0 ? (
                                      <span className="ouchi-list-service-empty">
                                        サービス未登録
                                      </span>
                                    ) : (
                                      services.map((service) => (
                                        <ListService
                                          demoMode={demoMode}
                                          key={service.id}
                                          iface={iface}
                                          onDemoClick={onDemoServiceClick}
                                          onSelect={onSelectService}
                                          pressable={isServicePressableOnInterface(
                                            service,
                                            device,
                                            iface,
                                          )}
                                          selected={
                                            service.id === selectedServiceId
                                          }
                                          service={service}
                                        />
                                      ))
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
