import {
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import {
  PORTAL_SERVICE_SCHEMES,
  type PortalIconReference,
  type PortalService,
  type PortalServiceProtocol,
  type PortalServiceScheme,
  type ValidationIssue,
} from "./types";
import {
  generateId,
  validateServiceInput,
} from "./validation";
import {
  FieldError,
  FormActions,
  FormNotice,
  setIssues,
} from "./EntityFormParts";
import type { EntityFormProps } from "./entityDialogTypes";

export function ServiceEntityDialog({
  data,
  editing,
  firstFieldRef,
  onClose,
  onSave,
  saveDisabled = false,
}: EntityFormProps<PortalService>) {
  const [subdomain, setSubdomain] = useState(editing?.subdomain ?? "");
  const [petname, setPetname] = useState(editing?.petname ?? "");
  const [description, setDescription] = useState(
    editing?.description ?? "",
  );
  const [interfaceId, setInterfaceId] = useState(
    editing?.interfaceId ?? data.interfaces[0]?.id ?? "",
  );
  const [scheme, setScheme] = useState<PortalServiceScheme>(
    editing?.scheme ?? "http",
  );
  const [protocol, setProtocol] = useState<PortalServiceProtocol>(
    editing?.protocol ?? "tcp",
  );
  const [port, setPort] = useState(String(editing?.port ?? 80));
  const [topPath, setTopPath] = useState(editing?.topPath ?? "/");
  // 監視パスは後のマイルストーンのためUIを持たない。保存時は既存値を保持する。
  const monitorPath = editing?.monitorPath ?? "/";
  const [serviceUrl, setServiceUrl] = useState(editing?.serviceUrl ?? "");
  // アイコンはアイコンダイアログが所有する。ここでは既存値を保持し、
  // 新規作成時は未設定にする。
  const [iconKey, setIconKey] = useState<PortalIconReference | null>(
    editing ? editing.iconKey : null,
  );
  const [enabled, setEnabled] = useState(editing?.enabled ?? true);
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
    const input = {
      subdomain,
      petname,
      description,
      interfaceId,
      scheme,
      port: Number(port),
      protocol,
      topPath: topPath.trim(),
      monitorPath: monitorPath.trim(),
      serviceUrl: serviceUrl.trim() || undefined,
      // ユーザー名はトップダイアログが所有する。保存時は既存値を保持する。
      username: editing?.username,
      iconKey,
      enabled,
      sortOrder:
        sortOrder.trim() === "" ? undefined : Number(sortOrder),
    };
    const issues = validateServiceInput(input, data);
    if (issues.length > 0) {
      setIssues(issues, setErrors);
      setFormIssues(issues);
      return;
    }

    setErrors({});
    setFormIssues([]);
    onSave("service", {
      id: editing?.id ?? generateId("service"),
      subdomain: subdomain.trim().toLowerCase(),
      petname: petname.trim() || undefined,
      description: description.trim() || undefined,
      // プロパティはメモダイアログが所有する。保存時は既存値を保持する。
      properties: editing?.properties ?? {},
      interfaceId,
      scheme,
      port: Number(port),
      protocol,
      topPath: topPath.trim(),
      monitorPath: monitorPath.trim(),
      serviceUrl: serviceUrl.trim() || undefined,
      username: editing?.username,
      iconKey,
      enabled,
      sortOrder:
        sortOrder.trim() === "" ? undefined : Number(sortOrder),
    });
  }

  return (
    <form className="ouchi-entity-form" onSubmit={handleSubmit}>
      <FormNotice issues={formIssues} />
      <label className="ouchi-field">
        <span id="service-petname-label">名前</span>
        <input
          aria-labelledby="service-petname-label"
          onChange={(event) => setPetname(event.target.value)}
          placeholder="例: おうちGit"
          ref={firstFieldRef as RefObject<HTMLInputElement | null>}
          value={petname}
        />
        <small>未入力ならサブドメインを表示します。</small>
      </label>

      <label className="ouchi-field">
        <span>サブドメイン</span>
        <input
          aria-label="サブドメイン"
          aria-describedby={
            errors.subdomain ? "service-subdomain-error" : undefined
          }
          aria-invalid={Boolean(errors.subdomain)}
          onChange={(event) => setSubdomain(event.target.value)}
          placeholder="例: gitea"
          required
          value={subdomain}
        />
        <small>`ouchi.local/&lt;サブドメイン&gt;` のパス名になります。</small>
        <FieldError id="service-subdomain-error">
          {errors.subdomain}
        </FieldError>
      </label>

      <label className="ouchi-field">
        <span>説明</span>
        <input
          onChange={(event) => setDescription(event.target.value)}
          placeholder="例: Gitサーバ"
          value={description}
        />
      </label>

      <label className="ouchi-field">
        <span>配置先のインターフェース</span>
        <select
          aria-describedby={
            errors.interfaceId ? "service-interface-error" : undefined
          }
          aria-invalid={Boolean(errors.interfaceId)}
          onChange={(event) => setInterfaceId(event.target.value)}
          required
          value={interfaceId}
        >
          {data.devices.map((device) => (
            <optgroup key={device.id} label={device.petname || device.name}>
              {data.interfaces
                .filter((iface) => iface.deviceId === device.id)
                .map((iface) => (
                  <option key={iface.id} value={iface.id}>
                    {device.name} / {iface.name} /{" "}
                    {iface.ip || "IPなし"}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        <FieldError id="service-interface-error">
          {errors.interfaceId}
        </FieldError>
      </label>

      <label className="ouchi-field">
        <span>表示順</span>
        <input
          aria-describedby={
            errors.sortOrder
              ? "service-sort-order-error"
              : "service-sort-order-hint"
          }
          aria-invalid={Boolean(errors.sortOrder)}
          inputMode="numeric"
          min={0}
          onChange={(event) => setSortOrder(event.target.value)}
          placeholder="例: 10"
          type="number"
          value={sortOrder}
        />
        <small id="service-sort-order-hint">
          小さいほど上に表示されます。同値のときは名前順です。
        </small>
        <FieldError id="service-sort-order-error">
          {errors.sortOrder}
        </FieldError>
      </label>

      <div className="ouchi-form-grid">
        <label className="ouchi-checkbox-field">
          <input
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
            type="checkbox"
          />
          <span>
            <strong>サービスを有効にする</strong>
            <small>リダイレクトの対象にします。</small>
          </span>
        </label>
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
