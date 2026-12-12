import "./styles/manage-simple.css";
import { useState, type ChangeEvent } from "react";
import type { PortalDataV2 } from "./types";
import { PortalApiError } from "./apiClient";
import type { ManageSelection, ManageTab } from "./managementTypes";
import type { LedgerImportFile } from "./UtilityTab";
import { Manage3Pane } from "./manage3/Manage3Pane";

interface ManageViewProps {
  activeTab: ManageTab;
  externalSelection?: ManageSelection;
  activeProjectId?: number | null;
  data: PortalDataV2;
  portalTitle?: string;
  warning?: string;
  message?: string;
  onSavePortalTitle: (title: string) => Promise<void>;
  onSaveStatusTimeout: (seconds: number) => Promise<void>;
  onExportLedger: () => Promise<string>;
  onImportLedger: (yaml: string) => Promise<string>;
  onTabChange: (tab: ManageTab) => void;
  onRenumberDisplayOrder: (step: number) => void;
  savingDisabled?: boolean;
  apiBaseUrl?: string;
  onReloadData: () => Promise<void>;
}

export function ManageView({
  activeTab,
  externalSelection,
  activeProjectId,
  data,
  portalTitle,
  warning,
  message,
  onSavePortalTitle,
  onSaveStatusTimeout,
  onExportLedger,
  onImportLedger,
  onTabChange,
  onRenumberDisplayOrder,
  savingDisabled = false,
  apiBaseUrl = "",
  onReloadData,
}: ManageViewProps) {
  const [importFile, setImportFile] = useState<LedgerImportFile>();
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferNotice, setTransferNotice] = useState<string>();
  const [transferError, setTransferError] = useState<string>();

  function transferFailure(cause: unknown) {
    if (cause instanceof PortalApiError) {
      if (cause.issues.length > 0) {
        return cause.issues.map((issue) => issue.message).join(" / ");
      }
      return cause.message;
    }
    return cause instanceof Error
      ? cause.message
      : "設定の移行処理に失敗しました";
  }

  async function selectImportFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setTransferNotice(undefined);
    setTransferError(undefined);
    if (!file) {
      setImportFile(undefined);
      return;
    }
    try {
      setImportFile({ name: file.name, yaml: await file.text() });
    } catch (cause) {
      setImportFile(undefined);
      setTransferError(transferFailure(cause));
    }
  }

  async function exportLedgerFile() {
    setTransferBusy(true);
    setTransferNotice(undefined);
    setTransferError(undefined);
    try {
      const filename = await onExportLedger();
      setTransferNotice(`${filename} をダウンロードしました。`);
    } catch (cause) {
      setTransferError(transferFailure(cause));
    } finally {
      setTransferBusy(false);
    }
  }

  async function applyImport() {
    if (savingDisabled || !importFile) {
      return;
    }
    setTransferBusy(true);
    setTransferNotice(undefined);
    setTransferError(undefined);
    try {
      const result = await onImportLedger(importFile.yaml);
      setTransferNotice(result);
      setImportFile(undefined);
    } catch (cause) {
      setTransferError(transferFailure(cause));
    } finally {
      setTransferBusy(false);
    }
  }

  return (
    <section
      aria-label="ouchiを管理"
      className="ouchi-manage-view"
      role="region"
    >
      <header className="ouchi-manage-view-header">
        <h1>ouchiを管理</h1>
      </header>

      {savingDisabled && (
        <div className="ouchi-manage-demo-notice" role="note">
          デモモードでは保存されません。入力や画面操作は試せますが、追加・編集・削除・インポート・タイトル保存は無効です。YAMLエクスポートは利用できます。
        </div>
      )}

      {(warning || message) && (
        <div
          className={`ouchi-manage-notice${message ? " ouchi-manage-notice--error" : ""}`}
          role="status"
        >
          {message ?? warning}
        </div>
      )}

      <Manage3Pane
        activeProjectId={activeProjectId ?? null}
        activeTab={activeTab}
        externalSelection={externalSelection}
        apiBaseUrl={apiBaseUrl}
        data={data}
        onReloadData={onReloadData}
        onSavePortalTitle={onSavePortalTitle}
        onSaveStatusTimeout={onSaveStatusTimeout}
        onTabChange={onTabChange}
        portalTitle={portalTitle}
        utility={{
          importFile,
          onApplyImport: () => void applyImport(),
          onExportLedger: () => void exportLedgerFile(),
          onRenumberDisplayOrder,
          onSelectImportFile: (event) => void selectImportFile(event),
          transferBusy,
          transferError,
          transferNotice,
        }}
        savingDisabled={savingDisabled}
      />
    </section>
  );
}
