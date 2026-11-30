import { useState, type FormEvent } from "react";
import { ManageDialog } from "./ManageDialog";
import { FormActions } from "./EntityFormParts";
import { deviceName } from "./portalPresentation";
import type { PortalDevice } from "./types";

export type IpamRegisterChoice =
  | { mode: "new" }
  | { mode: "existing"; deviceId: string };

interface IpamRegisterDialogProps {
  ipText: string;
  devices: PortalDevice[];
  onClose: () => void;
  onNext: (choice: IpamRegisterChoice) => void;
}

/** Step 1 of registering a free IPAM address: choose whether the
 * address lands on a brand-new device or as a new interface on an
 * existing device. Step 2 is the device dialog itself, opened with
 * the new interface pre-added. */
export function IpamRegisterDialog({
  ipText,
  devices,
  onClose,
  onNext,
}: IpamRegisterDialogProps) {
  const sortedDevices = [...devices].sort((a, b) =>
    deviceName(a).localeCompare(deviceName(b), "ja"),
  );
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [deviceId, setDeviceId] = useState<string>(
    sortedDevices[0]?.id ?? "",
  );

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === "new") {
      onNext({ mode: "new" });
    } else if (deviceId) {
      onNext({ mode: "existing", deviceId });
    }
  }

  return (
    <ManageDialog onClose={onClose} title={`${ipText} の登録`}>
      <form className="ouchi-entity-form" onSubmit={handleSubmit}>
        <div className="ouchi-icon-picker-options" style={{ marginTop: 0 }}>
          <label className="ouchi-icon-picker-option">
            <input
              checked={mode === "new"}
              name="ipam-register-mode"
              onChange={() => setMode("new")}
              type="radio"
            />
            <span>
              デバイスを新規追加
              <small>
                新しいデバイスを作り、このIPのインターフェースを持たせます。
              </small>
            </span>
          </label>
          <label className="ouchi-icon-picker-option">
            <input
              checked={mode === "existing"}
              name="ipam-register-mode"
              onChange={() => setMode("existing")}
              type="radio"
            />
            <span>
              既存のデバイスにインターフェース追加
              <small>
                選んだデバイスに、このIPのインターフェースを足します。
              </small>
            </span>
          </label>
        </div>

        {mode === "existing" && (
          <label className="ouchi-field">
            <span>デバイス</span>
            <select
              aria-label="デバイス"
              onChange={(event) => setDeviceId(event.target.value)}
              value={deviceId}
            >
              {sortedDevices.map((device) => (
                <option key={device.id} value={device.id}>
                  {deviceName(device)}
                </option>
              ))}
            </select>
          </label>
        )}

        <FormActions onClose={onClose} submitLabel="次へ" />
      </form>
    </ManageDialog>
  );
}
