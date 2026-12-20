import type {
  PortalDevice,
  PortalInterface,
  PortalService,
} from "./types";

/**
 * Whether a service can be pressed (opened) at all, and on a
 * given map frame (2026-12-20 user decision).
 *
 * The pressable path is the owning device's management
 * interface: an unrestricted (INADDR_ANY) service is pressable
 * only on the management interface's network frame, and a
 * service restricted to an interface is pressable only when
 * that interface is the management one. An explicit URL or a
 * forward source is a reachable path of its own, so those
 * services stay pressable regardless of frame. A forward
 * source without an IP builds no URL, so it does not count.
 */
export function hasOwnReachablePath(service: PortalService): boolean {
  return Boolean(
    service.serviceUrl?.trim() ||
      (service.forwardPort != null && service.forwardIp?.trim()),
  );
}

/** Launcher-level: is there a pressable path to this service? */
export function isServicePressable(
  service: PortalService,
  device: PortalDevice | undefined,
): boolean {
  if (hasOwnReachablePath(service)) {
    return true;
  }
  if (!device?.managementInterfaceId) {
    return false;
  }
  return (
    service.interfaceId === null ||
    service.interfaceId === device.managementInterfaceId
  );
}

/** Map-level: is this copy of the service, shown on the given
 * interface's device card, pressable? */
export function isServicePressableOnInterface(
  service: PortalService,
  device: PortalDevice | undefined,
  iface: PortalInterface,
): boolean {
  if (hasOwnReachablePath(service)) {
    return true;
  }
  if (!device?.managementInterfaceId) {
    return false;
  }
  if (iface.id !== device.managementInterfaceId) {
    return false;
  }
  return (
    service.interfaceId === null ||
    service.interfaceId === iface.id
  );
}
