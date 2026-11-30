import { useState } from "react";
import { ManageDialog } from "./ManageDialog";
import { SORT_ORDER_MAX } from "./validationCore";
import type { PortalDataV2 } from "./types";

interface UtilityTabProps {
  data: PortalDataV2;
  onRenumberDisplayOrder: (step: number) => void;
  saveDisabled?: boolean;
}

const RENUMBER_KINDS = [
  "ネットワーク",
  "デバイス",
  "サービス",
  "関係名",
] as const;

export function UtilityTab({
  data,
  onRenumberDisplayOrder,
  saveDisabled = false,
}: UtilityTabProps) {
  const [stepText, setStepText] = useState("10");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const step = Number(stepText);
  const stepValid =
    stepText.trim() !== "" &&
    Number.isInteger(step) &&
    step >= 1 &&
    step <= 1000;
  const maxCount = Math.max(
    data.networks.length,
    data.devices.length,
    data.services.length,
    data.relationNames.length,
  );
  const overflow = stepValid && step * maxCount > SORT_ORDER_MAX;

  return (
    <section aria-labelledby="ouchi-utility-heading">
      <h2 id="ouchi-utility-heading">表示順の振りなおし</h2>
      <p className="ouchi-manage-note">
        ネットワーク・デバイス・サービス・関係名の表示順を、現在の並びのまま等間隔に振りなおします。
      </p>
      <label className="ouchi-utility-step">
        <span>間隔</span>
        <input
          aria-describedby={
            !stepValid || overflow
              ? "utility-step-error"
              : undefined
          }
          aria-invalid={!stepValid || overflow}
          inputMode="numeric"
          max={1000}
          min={1}
          onChange={(event) => setStepText(event.target.value)}
          type="number"
          value={stepText}
        />
        {!stepValid && (
          <small className="ouchi-field-error" id="utility-step-error">
            間隔は1〜1000の整数で入力してください。
          </small>
        )}
        {overflow && (
          <small className="ouchi-field-error" id="utility-step-error">
            間隔×件数が表示順の上限を超えます。間隔を小さくしてください。
          </small>
        )}
      </label>
      <div className="ouchi-manage-toolbar">
        <button
          disabled={saveDisabled || !stepValid || overflow}
          onClick={() => setConfirmOpen(true)}
          type="button"
        >
          表示順を振りなおす
        </button>
      </div>

      {confirmOpen && (
        <ManageDialog
          onClose={() => setConfirmOpen(false)}
          title="表示順を振りなおす"
        >
          <div className="ouchi-manage-form">
            <p>以下の表示順を{step}刻みで振りなおします。</p>
            <ul>
              {RENUMBER_KINDS.map((kind) => (
                <li key={kind}>{kind}</li>
              ))}
            </ul>
            <div className="ouchi-manage-form-actions">
              <button
                onClick={() => setConfirmOpen(false)}
                type="button"
              >
                キャンセル
              </button>
              <button
                className="primary"
                onClick={() => {
                  setConfirmOpen(false);
                  onRenumberDisplayOrder(step);
                }}
                type="button"
              >
                振りなおす
              </button>
            </div>
          </div>
        </ManageDialog>
      )}
    </section>
  );
}
