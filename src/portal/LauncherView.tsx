import { useMemo } from "react";
import "./styles/launcher-view.css";
import { ServiceIcon } from "./icons";
import { deviceName, serviceName } from "./portalPresentation";
import { buildRdpFile, buildSftpUrl, downloadRdpFile } from "./urls";
import { SshConnectMenuButton } from "./SshConnectMenu";
import { PluginActionMenuButton } from "./PluginActionMenu";
import { StatusBubble } from "./DeviceCard";
import type { PortalDataV2, PortalService } from "./types";
import { isServicePressable } from "./serviceReachability";

interface LauncherViewProps {
  data: PortalDataV2;
  /** Read-only demo: tiles show the demo notice instead of opening. */
  demoMode?: boolean;
  onDemoServiceClick?: () => void;
  allowRemoteIcons?: boolean;
  /** Open the service in the management screen (menu's サービスを編集). */
  onEditService?: (serviceId: string) => void;
  onEditServiceAnnouncement?: (serviceId: string) => void;
}

/**
 * The launcher: the services that can actually be opened or
 * connected to — web (http/https) and SSH links, plus RDP services
 * whose tile downloads an .rdp file — as one flat list in
 * device order (device sortOrder, then service sortOrder). Only
 * pressable services appear (2026-12-20): a service restricted
 * to a non-management interface has no pressable path and is
 * left out, as is an unrestricted service whose device has no
 * management interface (an explicit URL or forward source
 * still counts). These are
 * the maintenance access paths, so SSH/RDP belong here too.
 * Each tile shows
 * the service name, the owning device and the URL or target.
 */
export function LauncherView({
  data,
  demoMode = false,
  onDemoServiceClick,
  allowRemoteIcons = true,
  onEditService,
  onEditServiceAnnouncement,
}: LauncherViewProps) {
  // The interface a service's address comes from: its
  // restriction when set, else the owning device's
  // management interface.
  const hostIfaceFor = (service: PortalService) => {
    if (service.interfaceId !== null) {
      return data.interfaces.find(
        (item) => item.id === service.interfaceId,
      );
    }
    const device = data.devices.find(
      (item) => item.id === service.deviceId,
    );
    return data.interfaces.find(
      (item) => item.id === device?.managementInterfaceId,
    );
  };
  const rdpFileFor = (service: PortalService) => {
    if (service.scheme !== "rdp") {
      return null;
    }
    if (service.forwardPort != null && service.forwardIp?.trim()) {
      return buildRdpFile(
        { ...service, port: service.forwardPort },
        { ip: service.forwardIp },
      );
    }
    const iface = hostIfaceFor(service);
    return iface ? buildRdpFile(service, iface) : null;
  };
  const services = useMemo<PortalService[]>(() => {
    const deviceOrder = new Map(
      data.devices.map((device) => [device.id, device.sortOrder ?? 0]),
    );
    return data.services
      .filter((service) => {
        const device = data.devices.find(
          (item) => item.id === service.deviceId,
        );
        if (!isServicePressable(service, device)) {
          return false;
        }
        if (
          service.scheme === "http" ||
          service.scheme === "https" ||
          service.scheme === "ssh"
        ) {
          return Boolean(service.url);
        }
        if (service.scheme === "rdp") {
          return rdpFileFor(service) !== null;
        }
        return false;
      })
      .sort((a, b) => {
        const byDevice =
          (deviceOrder.get(a.deviceId) ?? 0) -
          (deviceOrder.get(b.deviceId) ?? 0);
        if (byDevice !== 0) {
          return byDevice;
        }
        return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      });
  }, [data]);

  const deviceNameFor = (service: PortalService): string => {
    const device = data.devices.find(
      (item) => item.id === service.deviceId,
    );
    return device ? deviceName(device) : "";
  };

  return (
    <div className="ouchi-launcher-view">
      <header className="ouchi-launcher-header">
        <h1>ランチャー</h1>
      </header>

      <div className="ouchi-launcher-body">
        {services.length === 0 ? (
          <p className="ouchi-launcher-empty">
            クリックで開けるサービスはまだ登録されていません。
          </p>
        ) : (
          <div className="ouchi-launcher-grid">
            {services.map((service) => {
              const name = serviceName(service);
              const url = service.url ?? "";
              const iface = hostIfaceFor(service);
              const rdpFile = rdpFileFor(service);
              const rdpTarget =
                service.forwardPort != null &&
                service.forwardIp?.trim()
                  ? `${service.forwardIp.trim()}:${service.forwardPort}`
                  : `${iface?.ip}:${service.port}`;
              const targetLabel = rdpFile
                ? `${service.sshUsername ? `${service.sshUsername}@` : ""}${rdpTarget}`
                : url;
              const content = (
                <>
                  <span className="ouchi-launcher-icon">
                    <ServiceIcon
                      allowRemoteAssets={allowRemoteIcons}
                      iconKey={service.iconKey}
                      serviceUrl={url}
                      size={42}
                    />
                  </span>
                  <span className="ouchi-launcher-name">{name}</span>
                  <span className="ouchi-launcher-device">
                    {deviceNameFor(service)}
                  </span>
                  <span className="ouchi-launcher-url">{targetLabel}</span>
                </>
              );
              // SSH tiles open the SSH/SFTP chooser; SFTP
              // shares the same connection.
              const sftpUrl =
                service.scheme === "ssh" && iface
                  ? buildSftpUrl(service, iface)
                  : null;
              let tileNode;
              if (demoMode) {
                tileNode = (
                  <button
                    className="ouchi-launcher-tile"
                    onClick={onDemoServiceClick}
                    type="button"
                  >
                    {content}
                  </button>
                );
              } else if (rdpFile) {
                tileNode = (
                  <button
                    className="ouchi-launcher-tile"
                    onClick={() => downloadRdpFile(rdpFile)}
                    type="button"
                  >
                    {content}
                  </button>
                );
              } else if (service.scheme === "ssh" && sftpUrl) {
                tileNode = (
                  <SshConnectMenuButton
                    menuAlign="left"
                    sftpUrl={sftpUrl}
                    sshUrl={url}
                    triggerClassName="ouchi-launcher-tile"
                  >
                    {content}
                  </SshConnectMenuButton>
                );
              } else {
                tileNode = (
                  <a
                    className="ouchi-launcher-tile"
                    href={url}
                    rel="noreferrer"
                    target="_blank"
                  >
                    {content}
                  </a>
                );
              }
              return (
                <span
                  className="ouchi-launcher-tile-wrap"
                  key={service.id}
                >
                  {tileNode}
                  <StatusBubble
                    announcement={service.announcement}
                    small
                  />
                  <PluginActionMenuButton
                    label={`${name}のメニュー`}
                    onEdit={
                      onEditService
                        ? () => onEditService(service.id)
                        : undefined
                    }
                    onEditAnnouncement={
                      onEditServiceAnnouncement
                        ? () => onEditServiceAnnouncement(service.id)
                        : undefined
                    }
                    target={{
                      type: "service",
                      serviceId: Number(service.id),
                    }}
                    triggerVariant="hamburger"
                  />
                </span>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
