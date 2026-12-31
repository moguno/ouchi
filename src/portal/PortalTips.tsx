import type { PluginViewData, TipsView } from "./apiClient";
import { TipsPopup } from "./TipsPopup";
import type { PortalDataV2 } from "./types";

// Tips popup for one selected device (map selection or the
// status detail selection). Monitoring-off is ledger-derived
// and kept separate from volatile plugin tips; pochi also
// reports it as a volatile tip with the public key PRE
// embedded, and that report supersedes this local fallback
// (the portal itself never holds the key). The fallback detail
// is procedure text only: the key itself is in pochi's tip
// detail PRE, so no key-fetch button is attached here either
// (the action itself stays in the project menu).
export function PortalTips({
  apiBaseUrl,
  canOpenManage,
  demoMode,
  deviceId,
  onOpenDevice,
  plugins,
  projectId,
  scopedData,
  tips,
}: {
  apiBaseUrl: string;
  canOpenManage: boolean;
  demoMode: boolean;
  deviceId: string | null | undefined;
  onOpenDevice: (deviceId: string) => void;
  plugins: PluginViewData[];
  projectId: number | null;
  scopedData: PortalDataV2;
  tips: TipsView | null;
}) {
  if (!deviceId || demoMode) return null;
  const device = scopedData.devices.find((item) => item.id === deviceId);
  if (!device) return null;
  return (
    <TipsPopup
      apiBaseUrl={apiBaseUrl}
      deviceId={Number(device.id)}
      deviceName={device.petname || device.name}
      localTip={
        // The detail-collection tip follows the status
        // switch: reachability-only devices collect nothing.
        (device.statusEnabled ?? device.monitorEnabled) === false
          ? {
              summary:
                "ステータス監視を有効にすると詳細情報を取得できます。SSH鍵を登録すると、CPUやディスクなどの詳細が表示されます。",
              detail: [
                // The jump button renders right after this
                // first block, inside the explanation.
                {
                  type: "text",
                  text: [
                    "1. ステータス監視を有効にする",
                    "",
                    "管理画面のデバイスタブでこのデバイスを開き、「ステータス監視」をオンにしてください。",
                  ].join("\n"),
                },
                {
                  type: "text",
                  text: [
                    "2. SSH鍵を登録する",
                    "",
                    "公開鍵はプロジェクトメニューの「デバイス監視用のSSH公開鍵を入手」でレポートとして受け取れます。対象デバイスで、監視ユーザー（既定は ouchi）の authorized_keys へその公開鍵を追加してください。",
                    "",
                    "```sh",
                    "sudo useradd -m -s /bin/sh ouchi 2>/dev/null || true",
                    "sudo install -d -m 700 -o ouchi -g ouchi /home/ouchi/.ssh",
                    "echo '<公開鍵>' | sudo tee -a /home/ouchi/.ssh/authorized_keys >/dev/null",
                    "sudo chown ouchi:ouchi /home/ouchi/.ssh/authorized_keys",
                    "sudo chmod 600 /home/ouchi/.ssh/authorized_keys",
                    "```",
                  ].join("\n"),
                },
              ],
              actions: [
                {
                  link: { kind: "device", deviceId: Number(device.id) },
                  label: "デバイス設定を開く",
                },
              ],
            }
          : null
      }
      onOpenDevice={
        canOpenManage
          ? (targetDeviceId) => onOpenDevice(String(targetDeviceId))
          : undefined
      }
      plugins={plugins}
      projectId={projectId}
      tips={tips?.tips ?? []}
    />
  );
}
