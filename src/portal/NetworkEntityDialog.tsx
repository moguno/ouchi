import {
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import type {
  PortalNetwork,
  ValidationIssue,
} from "./types";
import { ColorField } from "./ColorField";
import {
  generateId,
  validateNetworkInput,
} from "./validation";
import {
  FieldError,
  FormActions,
  FormNotice,
  setIssues,
} from "./EntityFormParts";
import type { EntityFormProps } from "./entityDialogTypes";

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
      return;
    }

    setErrors({});
    setFormIssues([]);
    onSave("network", {
      id: editing?.id ?? generateId("network"),
      name: name.trim(),
      cidr: cidr.trim() || undefined,
      accent: accent.trim(),
      sortOrder: parsedSortOrder,
    });
  }

  return (
    <form className="ouchi-entity-form" onSubmit={handleSubmit}>
      <FormNotice issues={formIssues} />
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

      <FormActions
        disabled={saveDisabled}
        disabledReason="デモモードでは保存されません。"
        onClose={onClose}
        submitLabel={editing ? "保存" : "追加する"}
      />
    </form>
  );
}
