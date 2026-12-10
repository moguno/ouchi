import { useState, type Dispatch, type SetStateAction } from "react";
import {
  registryKeyPlugin,
  registryResetHandler,
} from "./registryReset";
import type {
  PortalProperties,
  ValidationIssue,
} from "./types";
import {
  generateId,
  issuesToRecord,
  MAX_PROPERTY_KEY_LENGTH,
} from "./validation";
import type { PropertyDraft } from "./entityDialogTypes";

export function FieldError({
  id,
  children,
}: {
  id: string;
  children?: string;
}) {
  if (!children) {
    return null;
  }
  return (
    <span className="ouchi-field-error" id={id} role="alert">
      {children}
    </span>
  );
}

export function FormNotice({ issues }: { issues: ValidationIssue[] }) {
  if (issues.length === 0) {
    return null;
  }

  return (
    <div className="ouchi-form-error-summary" role="alert">
      <strong>入力内容を確認してください</strong>
      <ul>
        {issues.slice(0, 5).map((issue, index) => (
          <li key={`${issue.path}-${index}`}>{issue.message}</li>
        ))}
      </ul>
    </div>
  );
}

export function FormActions({
  disabled = false,
  disabledReason,
  onClose,
  saving = false,
  submitLabel,
}: {
  disabled?: boolean;
  disabledReason?: string;
  onClose: () => void;
  saving?: boolean;
  submitLabel: string;
}) {
  return (
    <div className="ouchi-manage-form-actions">
      <button onClick={onClose} type="button">
        キャンセル
      </button>
      <button
        className="primary"
        disabled={saving || disabled}
        title={disabled ? disabledReason : undefined}
        type="submit"
      >
        {saving ? "保存中" : submitLabel}
      </button>
    </div>
  );
}

export function propertyDraftsFrom(
  properties: PortalProperties | undefined,
): PropertyDraft[] {
  // Drafts cover user memos only: the registry's two layers live
  // in their own maps on their own tab (plugin-written entries
  // read-only there, instruction keys in their own editor).
  return Object.entries(properties ?? {}).map(([key, value]) => ({
    id: generateId("property"),
    key,
    value,
  }));
}

/** The read-only plugin-property entries of an entity being edited. */
export function pluginPropertyEntriesFrom(entity?: {
  pluginProperties?: PortalProperties;
}): { key: string; value: string }[] {
  return Object.entries(entity?.pluginProperties ?? {}).map(
    ([key, value]) => ({ key, value }),
  );
}

export function propertiesFromDrafts(
  drafts: PropertyDraft[],
): PortalProperties {
  return Object.fromEntries(
    drafts.map((draft) => [draft.key, draft.value]),
  );
}

/** The draft rows of a key/value editor, without the section
 * frame: the registry pane embeds them inside its own single
 * section, under its own header. */
export function PropertyDraftRows({
  drafts,
  setDrafts,
  labelPrefix = "プロパティ",
  keyPlaceholder = "例: vault_path",
  valuePlaceholder = "例: sops:devices/nanopi/monitor_key",
  emptyHint = "プロパティは未設定です。必要に応じて行を追加してください。",
}: {
  drafts: PropertyDraft[];
  setDrafts: Dispatch<SetStateAction<PropertyDraft[]>>;
  labelPrefix?: string;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  emptyHint?: string;
}) {
  if (drafts.length === 0) {
    return <p className="ouchi-inline-hint">{emptyHint}</p>;
  }
  return (
    <div className="ouchi-editor-stack">
      {drafts.map((draft, index) => (
        <div className="ouchi-property-row" key={draft.id}>
          <label className="ouchi-field">
            <span>キー {index + 1}</span>
            <input
              aria-label={`${labelPrefix}キー ${index + 1}`}
              maxLength={MAX_PROPERTY_KEY_LENGTH}
              onChange={(event) =>
                setDrafts((current) =>
                  current.map((item) =>
                    item.id === draft.id
                      ? { ...item, key: event.target.value }
                      : item,
                  ),
                )
              }
              placeholder={keyPlaceholder}
              value={draft.key}
            />
          </label>
          <label className="ouchi-field">
            <span>値 {index + 1}</span>
            <input
              aria-label={`${labelPrefix}値 ${index + 1}`}
              onChange={(event) =>
                setDrafts((current) =>
                  current.map((item) =>
                    item.id === draft.id
                      ? { ...item, value: event.target.value }
                      : item,
                  ),
                )
              }
              placeholder={valuePlaceholder}
              value={draft.value}
            />
          </label>
          <button
            aria-label={`${labelPrefix} ${index + 1}を削除`}
            className="ouchi-manage-danger"
            onClick={() =>
              setDrafts((current) =>
                current.filter((item) => item.id !== draft.id),
              )
            }
            type="button"
          >
            削除
          </button>
        </div>
      ))}
    </div>
  );
}

export function PropertiesEditor({
  drafts,
  setDrafts,
  headingId = "ouchi-properties-heading",
  title = "プロパティ",
  hint = "任意のキーと文字列を本体情報として保存します。保存時は行全体を一括送信します。",
  addLabel = "プロパティを追加",
  labelPrefix = "プロパティ",
  keyPlaceholder = "例: vault_path",
  valuePlaceholder = "例: sops:devices/nanopi/monitor_key",
  emptyHint = "プロパティは未設定です。必要に応じて行を追加してください。",
}: {
  drafts: PropertyDraft[];
  setDrafts: Dispatch<SetStateAction<PropertyDraft[]>>;
  headingId?: string;
  title?: string;
  hint?: string;
  addLabel?: string;
  labelPrefix?: string;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  emptyHint?: string;
}) {
  return (
    <section
      aria-labelledby={headingId}
      className="ouchi-form-section ouchi-properties-editor"
    >
      <header>
        <div>
          <strong id={headingId}>{title}</strong>
          <small>{hint}</small>
        </div>
        <button
          className="ouchi-secondary-button ouchi-secondary-button--compact"
          onClick={() =>
            setDrafts((current) => [
              ...current,
              { id: generateId("property"), key: "", value: "" },
            ])
          }
          type="button"
        >
          {addLabel}
        </button>
      </header>
      <PropertyDraftRows
        drafts={drafts}
        emptyHint={emptyHint}
        keyPlaceholder={keyPlaceholder}
        labelPrefix={labelPrefix}
        setDrafts={setDrafts}
        valuePlaceholder={valuePlaceholder}
      />
    </section>
  );
}

/** Instruction drafts for the registry tab, sorted by key so the
 * dot-prefixed keys group together (pochi.disabled,
 * pochi.syslog.level, …). */
export function instructionDraftsFrom(entity?: {
  instructionProperties?: PortalProperties;
}): PropertyDraft[] {
  return Object.entries(entity?.instructionProperties ?? {})
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => ({ id: generateId("property"), key, value }));
}

/** The entity's registry, on its own settings tab: one section,
 * two writers. Plugin-written entries （自動） are display-only —
 * no editing, no per-key deletion. The user's instruction keys
 * （指示） follow in the same section, edited with the memo
 * editor's rows; on save they travel as instructionProperties
 * and never mix with the plugin layer's keys. Both lists sort
 * by key, so dot-prefixed keys group by their plugin prefix. */
export function RegistryPane({
  pluginEntries,
  instructionDrafts,
  setInstructionDrafts,
  entityType,
  entityId,
}: {
  pluginEntries: { key: string; value: string }[];
  instructionDrafts: PropertyDraft[];
  setInstructionDrafts: Dispatch<SetStateAction<PropertyDraft[]>>;
  /** API entity type ("devices" etc.) and id, for the reset. */
  entityType?: string;
  entityId?: string;
}) {
  // Per-plugin reset (2026-12-09): the only write the portal makes
  // into the plugin-written layer. It applies immediately (it is
  // not part of the form's save), removes the plugin's keys from
  // both layers, and the server notifies the plugin. Available
  // only in API mode with a stored entity; prefixes already reset
  // in this dialog session are hidden from both layers below.
  const resetHandler = registryResetHandler();
  const numericEntityId =
    entityId !== undefined && /^\d+$/.test(entityId)
      ? Number(entityId)
      : null;
  const canReset =
    resetHandler !== null && entityType !== undefined && numericEntityId !== null;
  const [resetPlugins, setResetPlugins] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [confirming, setConfirming] = useState<string | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const visibleEntries = pluginEntries.filter(
    (entry) => !resetPlugins.has(registryKeyPlugin(entry.key)),
  );
  const sorted = [...visibleEntries].sort((left, right) =>
    left.key.localeCompare(right.key),
  );
  const resettablePlugins = canReset
    ? [
        ...new Set([
          ...visibleEntries.map((entry) => registryKeyPlugin(entry.key)),
          ...instructionDrafts
            .map((draft) => draft.key.trim())
            .filter((key) => key !== "")
            .map((key) => registryKeyPlugin(key)),
        ]),
      ]
        .filter((plugin) => !resetPlugins.has(plugin))
        .sort()
    : [];

  async function runReset(plugin: string) {
    if (!resetHandler || entityType === undefined || numericEntityId === null) {
      return;
    }
    setResetBusy(true);
    try {
      const deleted = await resetHandler(entityType, numericEntityId, plugin);
      setResetPlugins((current) => new Set([...current, plugin]));
      setInstructionDrafts((drafts) =>
        drafts.filter(
          (draft) => registryKeyPlugin(draft.key.trim()) !== plugin,
        ),
      );
      setResetNotice(
        `「${plugin}」のレジストリをリセットしました（${deleted}件のキーを削除）。`,
      );
    } catch {
      setResetNotice(
        `「${plugin}」のリセットに失敗しました。時間をおいて再度お試しください。`,
      );
    } finally {
      setResetBusy(false);
      setConfirming(null);
    }
  }

  return (
    <>
      <section
        aria-labelledby="ouchi-registry-heading"
        className="ouchi-form-section ouchi-registry"
      >
        <header>
          <div>
            <strong id="ouchi-registry-heading">レジストリ</strong>
          </div>
          <button
            className="ouchi-secondary-button ouchi-secondary-button--compact"
            onClick={() =>
              setInstructionDrafts((current) => [
                ...current,
                { id: generateId("property"), key: "", value: "" },
              ])
            }
            type="button"
          >
            指示キーを追加
          </button>
        </header>
        {sorted.length > 0 ? (
          <div className="ouchi-editor-stack ouchi-plugin-properties">
            {sorted.map((entry) => (
              <div
                className="ouchi-property-row ouchi-property-row--registry"
                key={entry.key}
              >
                <div className="ouchi-plugin-property-main">
                  <strong>{entry.key}</strong>
                  <span className="ouchi-plugin-property-value">
                    {entry.value}
                  </span>
                </div>
                <span className="ouchi-registry-writer">自動</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="ouchi-inline-hint">
            プラグインが書いた項目はまだありません。
          </p>
        )}
        <p className="ouchi-registry-group-label">指示キー</p>
        <PropertyDraftRows
          drafts={instructionDrafts}
          emptyHint="指示キーは未設定です。必要に応じて行を追加してください。"
          keyPlaceholder="例: pochi.disabled"
          labelPrefix="指示キー"
          setDrafts={setInstructionDrafts}
          valuePlaceholder="例: false"
        />
      </section>
      {resettablePlugins.length > 0 ? (
        <section
          aria-labelledby="ouchi-registry-reset-heading"
          className="ouchi-form-section ouchi-registry-reset"
        >
          <header>
            <div>
              <strong id="ouchi-registry-reset-heading">
                プラグインのリセット
              </strong>
              <small>
                そのプラグインのキーを自動・指示の両方から一括で消し、プラグインへ通知します。保存を待たず、押した時点で実行されます。
              </small>
            </div>
          </header>
          <div className="ouchi-editor-stack">
            {resettablePlugins.map((plugin) =>
              confirming === plugin ? (
                <div
                  className="ouchi-property-row"
                  key={plugin}
                >
                  <div className="ouchi-plugin-property-main">
                    <strong>{plugin}</strong>
                    <span className="ouchi-plugin-property-value">
                      本当にリセットしますか？
                    </span>
                  </div>
                  <button
                    className="ouchi-manage-danger"
                    disabled={resetBusy}
                    onClick={() => void runReset(plugin)}
                    type="button"
                  >
                    リセットする
                  </button>
                  <button
                    disabled={resetBusy}
                    onClick={() => setConfirming(null)}
                    type="button"
                  >
                    キャンセル
                  </button>
                </div>
              ) : (
                <div
                  className="ouchi-property-row"
                  key={plugin}
                >
                  <div className="ouchi-plugin-property-main">
                    <strong>{plugin}</strong>
                  </div>
                  <button
                    onClick={() => {
                      setConfirming(plugin);
                      setResetNotice(null);
                    }}
                    type="button"
                  >
                    リセット
                  </button>
                </div>
              ),
            )}
          </div>
          {resetNotice ? (
            <p className="ouchi-inline-hint" role="status">
              {resetNotice}
            </p>
          ) : null}
        </section>
      ) : null}
    </>
  );
}

export function setIssues(
  issues: ValidationIssue[],
  setter: (value: Record<string, string>) => void,
) {
  setter(issuesToRecord(issues));
}
