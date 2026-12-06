import "./styles/manage-simple.css";
import {
  useEffect,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import type {
  PortalDataV2,
  PortalRelationName,
  StatusCardKey,
} from "./types";
import { PortalApiError } from "./apiClient";
import { validateSettingsTitle } from "./validation";
import type { EntityKind, ManageTab } from "./managementTypes";
import { CommonSettingsTab } from "./CommonSettingsTab";
import { MonitoringTab } from "./MonitoringTab";
import { DevicesTab } from "./DevicesTab";
import { NetworksTab } from "./NetworksTab";
import { RelationsTab } from "./RelationsTab";
import { ServicesTab } from "./ServicesTab";
import { UtilityTab, type LedgerImportFile } from "./UtilityTab";

interface ManageViewProps {
  activeTab: ManageTab;
  data: PortalDataV2;
  portalTitle?: string;
  warning?: string;
  message?: string;
  onSavePortalTitle: (title: string) => Promise<void>;
  onSaveStatusTimeout: (seconds: number) => Promise<void>;
  onSaveStatusCardKeys: (keys: StatusCardKey[]) => Promise<void>;
  onExportLedger: () => Promise<string>;
  onImportLedger: (yaml: string) => Promise<string>;
  onTabChange: (tab: ManageTab) => void;
  onAdd: (kind: EntityKind) => void;
  onEdit: (kind: EntityKind, id: string) => void;
  onDelete: (kind: EntityKind, id: string) => void;
  onRenumberDisplayOrder: (step: number) => void;
  onAddRelation: () => void;
  onEditRelation: (id: string) => void;
  onDeleteRelation: (id: string) => void;
  onDeleteRelationName: (id: string) => void;
  onSaveRelationName: (relationName: PortalRelationName) => Promise<boolean>;
  savingDisabled?: boolean;
}

const TAB_LABELS: Record<ManageTab, string> = {
  networks: "ネットワーク",
  devices: "デバイス",
  services: "サービス",
  relations: "関係",
  settings: "共通設定",
  monitoring: "監視",
  utility: "ユーティリティ",
};

export function ManageView({
  activeTab,
  data,
  portalTitle,
  warning,
  message,
  onSavePortalTitle,
  onSaveStatusTimeout,
  onSaveStatusCardKeys,
  onExportLedger,
  onImportLedger,
  onTabChange,
  onAdd,
  onEdit,
  onDelete,
  onRenumberDisplayOrder,
  onAddRelation,
  onEditRelation,
  onDeleteRelation,
  onDeleteRelationName,
  onSaveRelationName,
  savingDisabled = false,
}: ManageViewProps) {
  const [titleDraft, setTitleDraft] = useState(portalTitle ?? "");
  const [importFile, setImportFile] = useState<LedgerImportFile>();
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferNotice, setTransferNotice] = useState<string>();
  const [transferError, setTransferError] = useState<string>();
  const [titleSaving, setTitleSaving] = useState(false);
  const [titleError, setTitleError] = useState<string>();
  const statusTimeoutSeconds = data.settings?.statusTimeoutSeconds ?? 300;
  const [statusTimeoutDraft, setStatusTimeoutDraft] = useState(
    String(statusTimeoutSeconds),
  );
  const [statusTimeoutSaving, setStatusTimeoutSaving] = useState(false);
  const [statusTimeoutError, setStatusTimeoutError] = useState<string>();

  useEffect(() => {
    setTitleDraft(portalTitle ?? "");
    setTitleError(undefined);
  }, [portalTitle]);

  useEffect(() => {
    setStatusTimeoutDraft(String(statusTimeoutSeconds));
    setStatusTimeoutError(undefined);
  }, [statusTimeoutSeconds]);

  const parsedStatusTimeout = Number(statusTimeoutDraft);
  const statusTimeoutValid =
    Number.isInteger(parsedStatusTimeout) &&
    parsedStatusTimeout >= 1 &&
    parsedStatusTimeout <= 604_800;
  const statusTimeoutSaveDisabled =
    savingDisabled ||
    !statusTimeoutValid ||
    parsedStatusTimeout === statusTimeoutSeconds ||
    statusTimeoutSaving;

  async function saveStatusTimeout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingDisabled) {
      return;
    }
    if (!statusTimeoutValid) {
      setStatusTimeoutError(
        "タイムアウトは1〜604800秒の整数で指定してください",
      );
      return;
    }
    setStatusTimeoutSaving(true);
    setStatusTimeoutError(undefined);
    try {
      await onSaveStatusTimeout(parsedStatusTimeout);
    } catch (cause) {
      setStatusTimeoutError(transferFailure(cause));
    } finally {
      setStatusTimeoutSaving(false);
    }
  }

  // Status card display profile: a list of key entries, each with
  // an optional display label. Drafts are compared and saved in
  // normalized form (trimmed keys, empty labels dropped).
  const statusCardKeys = data.settings?.statusCardKeys ?? [];
  const normalizeCardKeys = (entries: StatusCardKey[]): StatusCardKey[] =>
    entries.map((entry) => {
      const label = entry.label?.trim();
      return label
        ? { key: entry.key.trim(), label }
        : { key: entry.key.trim() };
    });
  const statusCardKeysSignature = JSON.stringify(
    normalizeCardKeys(statusCardKeys),
  );
  const [statusCardKeysDraft, setStatusCardKeysDraft] =
    useState<StatusCardKey[]>(statusCardKeys);
  const [statusCardKeysSaving, setStatusCardKeysSaving] = useState(false);
  const [statusCardKeysError, setStatusCardKeysError] = useState<string>();

  useEffect(() => {
    setStatusCardKeysDraft(statusCardKeys);
    setStatusCardKeysError(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusCardKeysSignature]);

  const parsedStatusCardKeys = normalizeCardKeys(statusCardKeysDraft);
  const statusCardKeysValid =
    parsedStatusCardKeys.length <= 30 &&
    parsedStatusCardKeys.every(
      (entry) =>
        entry.key !== "" &&
        entry.key.length <= 64 &&
        (entry.label === undefined || entry.label.length <= 64),
    ) &&
    new Set(parsedStatusCardKeys.map((entry) => entry.key)).size ===
      parsedStatusCardKeys.length;
  const statusCardKeysSaveDisabled =
    savingDisabled ||
    !statusCardKeysValid ||
    JSON.stringify(parsedStatusCardKeys) === statusCardKeysSignature ||
    statusCardKeysSaving;

  async function saveStatusCardKeys(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingDisabled) {
      return;
    }
    if (!statusCardKeysValid) {
      setStatusCardKeysError(
        "表示キーは重複のないキー（64文字以内）を30件まで指定してください",
      );
      return;
    }
    setStatusCardKeysSaving(true);
    setStatusCardKeysError(undefined);
    try {
      await onSaveStatusCardKeys(parsedStatusCardKeys);
    } catch (cause) {
      setStatusCardKeysError(transferFailure(cause));
    } finally {
      setStatusCardKeysSaving(false);
    }
  }

  const entityCounts = {
    networks: data.networks.length,
    devices: data.devices.length,
    services: data.services.length,
  };
  const normalizedTitle = titleDraft.trim();
  const titleSaveDisabled =
    savingDisabled ||
    !normalizedTitle ||
    normalizedTitle === portalTitle ||
    titleSaving;
  const relationAddDisabled =
    data.devices.length < 2 || data.relationNames.length === 0;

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

  async function savePortalTitle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingDisabled) {
      return;
    }
    const issues = validateSettingsTitle(titleDraft);
    if (issues.length > 0) {
      setTitleError(issues.map((issue) => issue.message).join(" / "));
      return;
    }
    setTitleSaving(true);
    setTitleError(undefined);
    try {
      await onSavePortalTitle(normalizedTitle);
    } catch (cause) {
      setTitleError(transferFailure(cause));
    } finally {
      setTitleSaving(false);
    }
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
      aria-label="ポータルを管理"
      className="ouchi-manage-view"
      role="region"
    >
      <header className="ouchi-manage-view-header">
        <h1>ポータルを管理</h1>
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

      <nav aria-label="管理メニュー" className="ouchi-manage-tabs">
        {(Object.keys(TAB_LABELS) as ManageTab[]).map((tab) => (
          <button
            aria-controls={`ouchi-manage-panel-${tab}`}
            aria-selected={activeTab === tab}
            className={activeTab === tab ? "is-active" : ""}
            id={`ouchi-manage-tab-${tab}`}
            key={tab}
            onClick={() => onTabChange(tab)}
            role="tab"
            type="button"
          >
            {TAB_LABELS[tab]}
            {tab in entityCounts
              ? ` (${entityCounts[tab as keyof typeof entityCounts]})`
              : ""}
          </button>
        ))}
      </nav>

      <div
        aria-labelledby={`ouchi-manage-tab-${activeTab}`}
        className="ouchi-manage-view-body"
        id={`ouchi-manage-panel-${activeTab}`}
        role="tabpanel"
      >
        {activeTab === "settings" && (
          <CommonSettingsTab
            data={data}
            onSavePortalTitle={(event) => void savePortalTitle(event)}
            onTitleDraftChange={setTitleDraft}
            titleDraft={titleDraft}
            titleError={titleError}
            titleSaveDisabled={titleSaveDisabled}
            titleSaving={titleSaving}
            saveDisabled={savingDisabled}
          />
        )}
        {activeTab === "monitoring" && (
          <MonitoringTab
            onSaveStatusTimeout={(event) => void saveStatusTimeout(event)}
            onStatusTimeoutDraftChange={setStatusTimeoutDraft}
            statusTimeoutDraft={statusTimeoutDraft}
            statusTimeoutError={statusTimeoutError}
            statusTimeoutSaveDisabled={statusTimeoutSaveDisabled}
            statusTimeoutSaving={statusTimeoutSaving}
            onSaveStatusCardKeys={(event) => void saveStatusCardKeys(event)}
            onStatusCardKeysDraftChange={setStatusCardKeysDraft}
            statusCardKeysDraft={statusCardKeysDraft}
            statusCardKeysError={statusCardKeysError}
            statusCardKeysSaveDisabled={statusCardKeysSaveDisabled}
            statusCardKeysSaving={statusCardKeysSaving}
            saveDisabled={savingDisabled}
          />
        )}
        {activeTab === "networks" && (
          <NetworksTab
            data={data}
            onAdd={() => onAdd("network")}
            onDelete={(id) => onDelete("network", id)}
            onEdit={(id) => onEdit("network", id)}
            saveDisabled={savingDisabled}
          />
        )}
        {activeTab === "utility" && (
          <UtilityTab
            data={data}
            importFile={importFile}
            onApplyImport={() => void applyImport()}
            onExportLedger={() => void exportLedgerFile()}
            onRenumberDisplayOrder={onRenumberDisplayOrder}
            onSelectImportFile={(event) =>
              void selectImportFile(event)
            }
            saveDisabled={savingDisabled}
            transferBusy={transferBusy}
            transferError={transferError}
            transferNotice={transferNotice}
          />
        )}
        {activeTab === "devices" && (
          <DevicesTab
            data={data}
            onAdd={() => onAdd("device")}
            onDelete={(id) => onDelete("device", id)}
            onEdit={(id) => onEdit("device", id)}
            saveDisabled={savingDisabled}
          />
        )}
        {activeTab === "services" && (
          <ServicesTab
            data={data}
            onAdd={() => onAdd("service")}
            onDelete={(id) => onDelete("service", id)}
            onEdit={(id) => onEdit("service", id)}
            saveDisabled={savingDisabled}
          />
        )}
        {activeTab === "relations" && (
          <RelationsTab
            addDisabled={relationAddDisabled}
            data={data}
            onAdd={onAddRelation}
            onDelete={onDeleteRelation}
            onDeleteRelationName={onDeleteRelationName}
            onEdit={onEditRelation}
            onSaveRelationName={onSaveRelationName}
            saveDisabled={savingDisabled}
          />
        )}
      </div>

      <footer className="ouchi-manage-view-footer">
        {savingDisabled
          ? "デモモード: 保存無効"
          : "SQLite台帳（API）へ保存"}
      </footer>
    </section>
  );
}
