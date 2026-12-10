import {
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import type {
  PortalDhcpRange,
  PortalNetwork,
  ValidationIssue,
} from "./types";
import { ColorField } from "./ColorField";
import {
  generateId,
  normalizeProperties,
  validateDhcpRangesPayload,
  validateNetworkInput,
  validatePropertyEntries,
} from "./validation";
import {
  FieldError,
  FormActions,
  FormNotice,
  PropertiesEditor,
  RegistryPane,
  propertiesFromDrafts,
  propertyDraftsFrom,
  setIssues,
  instructionDraftsFrom,
  pluginPropertyEntriesFrom,
} from "./EntityFormParts";
import { SettingsPane, SettingsTabs } from "./SettingsTabs";
import type {
  EntityFormProps,
  PropertyDraft,
} from "./entityDialogTypes";

interface DhcpRangeDraft {
  start: string;
  end: string;
}

export function NetworkEntityDialog({
  data,
  editing,
  firstFieldRef,
  onClose,
  onSave,
  saveDisabled = false,
}: EntityFormProps<PortalNetwork>) {
  const [name, setName] = useState(editing?.name ?? "");
  const [cidr, setCidr] = useState(editing?.cidr ?? "");
  const [accent, setAccent] = useState(editing?.accent ?? "#5b9bd6");
  const [sortOrder, setSortOrder] = useState(
    editing?.sortOrder !== undefined ? String(editing.sortOrder) : "",
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formIssues, setFormIssues] = useState<ValidationIssue[]>([]);
  const [activeTab, setActiveTab] = useState("base");
  const [dhcpDrafts, setDhcpDrafts] = useState<DhcpRangeDraft[]>(() =>
    (editing?.dhcpRanges ?? []).map((range) => ({
      start: range.start,
      end: range.end,
    })),
  );
  const [propertyDrafts, setPropertyDrafts] = useState<PropertyDraft[]>(
    () => propertyDraftsFrom(editing?.properties),
  );
  const pluginPropertyEntries = pluginPropertyEntriesFrom(editing);
  const [instructionDrafts, setInstructionDrafts] =
    useState<PropertyDraft[]>(() => instructionDraftsFrom(editing));

  function updateDhcpDraft(index: number, patch: Partial<DhcpRangeDraft>) {
    setDhcpDrafts((current) =>
      current.map((draft, i) =>
        i === index ? { ...draft, ...patch } : draft,
      ),
    );
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saveDisabled) {
      return;
    }
    const parsedSortOrder =
      sortOrder.trim() === "" ? undefined : Number(sortOrder);
    const input = {
      name,
      cidr: cidr.trim() || undefined,
      accent,
      sortOrder: parsedSortOrder,
    };
    const issues = validateNetworkInput(input, data, editing?.id);
    if (issues.length > 0) {
      setIssues(issues, setErrors);
      setFormIssues(issues);
      setActiveTab("base");
      return;
    }

    const halfFilled = dhcpDrafts.some(
      (draft) => (draft.start.trim() === "") !== (draft.end.trim() === ""),
    );
    const ranges: PortalDhcpRange[] = dhcpDrafts
      .filter(
        (draft) => draft.start.trim() !== "" && draft.end.trim() !== "",
      )
      .map((draft) => ({
        start: draft.start.trim(),
        end: draft.end.trim(),
      }));
    const dhcpIssues = validateDhcpRangesPayload(
      ranges,
      cidr.trim() || undefined,
    );
    if (halfFilled) {
      dhcpIssues.unshift({
        path: "dhcpRanges",
        message: "開始IPと終了IPの両方を入力してください",
      });
    }
    if (dhcpIssues.length > 0) {
      setErrors({});
      setFormIssues(dhcpIssues);
      setActiveTab("dhcp");
      return;
    }

    const propertyIssues = validatePropertyEntries(
      propertyDrafts.map((draft) => [draft.key, draft.value]),
    );
    if (propertyIssues.length > 0) {
      setErrors({});
      setFormIssues(propertyIssues);
      setActiveTab("memo");
      return;
    }

    setErrors({});
    setFormIssues([]);
    onSave("network", {
      id: editing?.id ?? generateId("network"),
      name: name.trim(),
      cidr: cidr.trim() || undefined,
      accent: accent.trim(),
      note: editing?.note,
      properties: normalizeProperties(
        propertiesFromDrafts(propertyDrafts),
      ),
      instructionProperties: normalizeProperties(
        propertiesFromDrafts(instructionDrafts),
      ),
      dhcpRanges: ranges,
      sortOrder: parsedSortOrder,
    });
  }

  return (
    <form className="ouchi-entity-form" onSubmit={handleSubmit}>
      <FormNotice issues={formIssues} />
      <SettingsTabs
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: "base", label: "基本" },
          { id: "dhcp", label: "DHCP" },
          { id: "memo", label: "メモ" },
          ...(editing ? [{ id: "registry", label: "レジストリ" }] : []),
        ]}
      />
      <div className="ouchi-settings-panes">
      <SettingsPane active={activeTab === "base"}>
        <>
      <label className="ouchi-field">
        <span>ネットワーク名</span>
        <input
          aria-describedby={errors.name ? "network-name-error" : undefined}
          aria-invalid={Boolean(errors.name)}
          onChange={(event) => setName(event.target.value)}
          placeholder="例: インターネット"
          ref={firstFieldRef as RefObject<HTMLInputElement | null>}
          required
          value={name}
        />
        <FieldError id="network-name-error">{errors.name}</FieldError>
      </label>

      <label className="ouchi-field">
        <span id="network-cidr-label">CIDR</span>
        <input
          aria-labelledby="network-cidr-label"
          aria-describedby={
            errors.cidr ? "network-cidr-error" : "network-cidr-help"
          }
          aria-invalid={Boolean(errors.cidr)}
          onChange={(event) => setCidr(event.target.value)}
          placeholder="例: 192.168.0.0/24"
          value={cidr}
        />
        <small id="network-cidr-help">
          「インターネット」など範囲を限定しない場合は空欄にします。
        </small>
        <FieldError id="network-cidr-error">{errors.cidr}</FieldError>
      </label>

      <ColorField
        label="アクセント色"
        value={accent}
        onChange={setAccent}
        error={errors.accent}
        errorId="network-accent-error"
        colorAriaLabel="ネットワークのアクセント色"
        codeAriaLabel="ネットワークのアクセント色コード"
        placeholder="#5b9bd6"
        fieldClassName="ouchi-field"
      />

      <label className="ouchi-field">
        <span>表示順</span>
        <input
          aria-describedby={
            errors.sortOrder
              ? "network-sort-order-error"
              : "network-sort-order-hint"
          }
          aria-invalid={Boolean(errors.sortOrder)}
          inputMode="numeric"
          min={0}
          onChange={(event) => setSortOrder(event.target.value)}
          placeholder="例: 10"
          type="number"
          value={sortOrder}
        />
        <small id="network-sort-order-hint">
          小さいほど上に表示されます。同値のときは名前順です。
        </small>
        <FieldError id="network-sort-order-error">
          {errors.sortOrder}
        </FieldError>
      </label>
        </>
      </SettingsPane>
      <SettingsPane active={activeTab === "dhcp"}>
        <div className="ouchi-dhcp-rows">
          {dhcpDrafts.map((draft, index) => (
            <div className="ouchi-dhcp-row" key={index}>
              <input
                aria-label="開始IP"
                onChange={(event) =>
                  updateDhcpDraft(index, { start: event.target.value })
                }
                placeholder="開始IP"
                value={draft.start}
              />
              <span aria-hidden="true">–</span>
              <input
                aria-label="終了IP"
                onChange={(event) =>
                  updateDhcpDraft(index, { end: event.target.value })
                }
                placeholder="終了IP"
                value={draft.end}
              />
              <button
                aria-label={`${index + 1}番目のDHCP範囲を削除`}
                onClick={() =>
                  setDhcpDrafts((current) =>
                    current.filter((_, i) => i !== index),
                  )
                }
                type="button"
              >
                削除
              </button>
            </div>
          ))}
          <button
            className="ouchi-dhcp-add"
            onClick={() =>
              setDhcpDrafts((current) => [
                ...current,
                { start: "", end: "" },
              ])
            }
            type="button"
          >
            ＋ 範囲を追加
          </button>
          <p className="ouchi-dhcp-note">
            範囲は複数設定できます。設定した範囲は IPアドレス管理
            の空き計算から除外されます。
          </p>
        </div>
      </SettingsPane>
      <SettingsPane active={activeTab === "memo"}>
        <PropertiesEditor
          drafts={propertyDrafts}
          setDrafts={setPropertyDrafts}
        />
      </SettingsPane>
      <SettingsPane active={activeTab === "registry"}>
        <RegistryPane
          entityId={editing?.id}
          entityType="networks"
          instructionDrafts={instructionDrafts}
          pluginEntries={pluginPropertyEntries}
          setInstructionDrafts={setInstructionDrafts}
        />
      </SettingsPane>
      </div>

      <FormActions
        disabled={saveDisabled}
        disabledReason="デモモードでは保存されません。"
        onClose={onClose}
        submitLabel={editing ? "保存" : "追加する"}
      />
    </form>
  );
}
