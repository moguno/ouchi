import { useState, type ChangeEvent } from "react";
import { ManageDialog } from "./ManageDialog";
import { SORT_ORDER_MAX } from "./validationCore";
import type { PortalDataV2 } from "./types";

export interface LedgerImportFile {
  name: string;
  yaml: string;
}

interface UtilityTabProps {
  data: PortalDataV2;
  onRenumberDisplayOrder: (step: number) => void;
  saveDisabled?: boolean;
  importFile?: LedgerImportFile;
  onApplyImport: () => void;
  onExportLedger: () => void;
  onSelectImportFile: (event: ChangeEvent<HTMLInputElement>) => void;
  transferBusy: boolean;
  transferError?: string;
  transferNotice?: string;
  /** The 3-pane screen renumbers on drag-and-drop instead. */
  hideRenumber?: boolean;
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
  importFile,
  onApplyImport,
  onExportLedger,
  onSelectImportFile,
  transferBusy,
  transferError,
  transferNotice,
  hideRenumber = false,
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
    <>
    {!hideRenumber && (
    <section aria-labelledby="ouchi-utility-heading" className="ouchi-utility-section">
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
    )}

    <section aria-labelledby="ouchi-ledger-transfer" className="ouchi-utility-section">
      <h2 id="ouchi-ledger-transfer">設定のエクスポート／インポート</h2>
      <p className="ouchi-manage-note">
        YAMLで台帳一式を移行します。公開鍵だけを出力し、秘密情報は含みません。
      </p>
      <p>
        <button
          className="primary"
          disabled={transferBusy}
          onClick={onExportLedger}
          type="button"
        >
          YAMLをエクスポート
        </button>
      </p>

      <div className="ouchi-ledger-import">
        <label className="ouchi-ledger-file-picker">
          <span>インポートするYAML</span>
          <input
            accept=".yaml,.yml,application/yaml,text/yaml"
            aria-label="インポートするYAMLファイル"
            disabled={transferBusy || saveDisabled}
            onChange={onSelectImportFile}
            title={
              saveDisabled
                ? "デモモードではYAMLをインポートできません。"
                : undefined
            }
            type="file"
          />
        </label>

        {importFile && (
          <div className="ouchi-ledger-preview">
            <div>
              <strong>{importFile.name}</strong>
              <span>{importFile.yaml.length.toLocaleString()} 文字</span>
            </div>
            <pre aria-label="インポート内容のプレビュー">
              {importFile.yaml.slice(0, 3000)}
              {importFile.yaml.length > 3000 ? "\n…" : ""}
            </pre>
            <p className="ouchi-ledger-warning" role="alert">
              適用すると現在のネットワーク、デバイス、所属IP、関係、サービス、鍵情報は
              すべて置き換わります。内容を確認してから適用してください。
            </p>
            <p>
              <button
                className="ouchi-manage-danger"
                disabled={transferBusy || saveDisabled}
                onClick={onApplyImport}
                title={
                  saveDisabled
                    ? "デモモードでは保存されません。"
                    : undefined
                }
                type="button"
              >
                内容を確認して全置き換え
              </button>
            </p>
          </div>
        )}
      </div>

      {transferError && (
        <p className="ouchi-ledger-transfer-error" role="alert">
          {transferError}
        </p>
      )}
      {transferNotice && (
        <p className="ouchi-ledger-transfer-notice" role="status">
          {transferNotice}
        </p>
      )}
    </section>
    </>
  );
}
