import { useState } from "react";
import { AnnouncementDialog } from "./AnnouncementDialog";
import { normalizeAnnouncement } from "./announcement";
import { updateDevice, updateService } from "./apiClient";
import { toDeviceInput, toServiceInput } from "./portalInputs";
import type { PortalDataV2 } from "./types";
import type { NotifyLocal } from "./Snackbars";

// The announcement editor (2026-12-20): opened from the
// device/service hamburger menus, never in demo / read-only.
// Saving rewrites the whole entity input with the new
// announcement, then reloads the ledger.
export function useAnnouncement({
  apiBaseUrl,
  isReadOnly,
  reload,
  scopedData,
  notify,
}: {
  apiBaseUrl: string;
  isReadOnly: boolean;
  reload: () => Promise<unknown>;
  scopedData: PortalDataV2;
  notify: NotifyLocal;
}) {
  const [announcementTarget, setAnnouncementTarget] = useState<{
    kind: "device" | "service";
    id: string;
  } | null>(null);

  async function handleSaveAnnouncement(value: string) {
    if (!announcementTarget || isReadOnly) {
      return;
    }
    const announcement = normalizeAnnouncement(value);
    try {
      if (announcementTarget.kind === "device") {
        const device = scopedData.devices.find(
          (item) => item.id === announcementTarget.id,
        );
        if (!device) return;
        await updateDevice(apiBaseUrl, device.id, {
          ...toDeviceInput(device),
          announcement,
        });
      } else {
        const service = scopedData.services.find(
          (item) => item.id === announcementTarget.id,
        );
        if (!service) return;
        await updateService(apiBaseUrl, service.id, {
          ...toServiceInput(service),
          announcement,
        });
      }
      setAnnouncementTarget(null);
      await reload();
    } catch (cause) {
      notify({
        level: "error",
        message:
          cause instanceof Error
            ? cause.message
            : "アナウンスの保存に失敗しました",
      });
    }
  }

  const announcementDialog = announcementTarget && (
    <AnnouncementDialog
      initialValue={
        (announcementTarget.kind === "device"
          ? scopedData.devices.find(
              (item) => item.id === announcementTarget.id,
            )?.announcement
          : scopedData.services.find(
              (item) => item.id === announcementTarget.id,
            )?.announcement) ?? ""
      }
      onClose={() => setAnnouncementTarget(null)}
      onSave={handleSaveAnnouncement}
    />
  );
  const onEditDeviceAnnouncement = isReadOnly
    ? undefined
    : (deviceId: string) =>
        setAnnouncementTarget({ kind: "device", id: deviceId });
  const onEditServiceAnnouncement = isReadOnly
    ? undefined
    : (serviceId: string) =>
        setAnnouncementTarget({ kind: "service", id: serviceId });

  return {
    announcementDialog,
    onEditDeviceAnnouncement,
    onEditServiceAnnouncement,
  };
}
