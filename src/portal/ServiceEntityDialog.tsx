import {
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import {
  type PortalIconReference,
  type PortalService,
  type PortalServiceProtocol,
  type PortalServiceScheme,
  type ValidationIssue,
} from "./types";
import {
  generateId,
  normalizeProperties,
  validatePropertyEntries,
  validateServiceInput,
} from "./validation";
import { buildRdpFile, buildServiceUrl } from "./urls";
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
import { IconPicker } from "./IconPicker";
import { SettingsPane, SettingsTabs } from "./SettingsTabs";
import type {
  EntityFormProps,
  PropertyDraft,
} from "./entityDialogTypes";

type LinkKind = "none" | "web" | "ssh" | "rdp";

const LINK_KIND_OPTIONS: Array<{
  kind: LinkKind;
  label: string;
  description: string;
}> = [
  {
    kind: "none",
    label: "リンクなし",
    description: "タイルは表示のみ。ポートとプロトコルだけ出ます",
  },
  {
    kind: "web",
    label: "Web（http / https）",
    description: "ブラウザで開くリンク",
  },
  {
    kind: "ssh",
    label: "SSH",
    description: "ターミナルで接続するリンク",
  },
  {
    kind: "rdp",
    label: "リモートデスクトップ（RDP）",
    description: "クリックで .rdp ファイルをダウンロード",
  },
];

function kindOfScheme(scheme: PortalServiceScheme): LinkKind {
  if (scheme === "http" || scheme === "https") {
    return "web";
  }
  return scheme;
}

function defaultPort(kind: LinkKind, webScheme: "http" | "https"): number {
  if (kind === "ssh") {
    return 22;
  }
  if (kind === "rdp") {
    return 3389;
  }
  if (kind === "web") {
    return webScheme === "https" ? 443 : 80;
  }
  return 80;
}

/**
 * The one service settings dialog: the basic fields (name,
 * description, interface, display order) and the link settings
 * (kind, scheme, port, protocol, paths, sshUsername) live on the
 * 基本 tab, the icon on the アイコン tab and the memo
 * (properties) on the メモ tab. Everything is saved together by
 * the one submit.
 */
export function ServiceEntityDialog({
  data,
  editing,
  firstFieldRef,
  onClose,
  onSave,
  saveDisabled = false,
}: EntityFormProps<PortalService>) {
  const [petname, setPetname] = useState(editing?.petname ?? "");
  const [description, setDescription] = useState(
    editing?.description ?? "",
  );
  const [monitorEnabled, setMonitorEnabled] = useState(
    editing?.monitorEnabled ?? false,
  );
  const [interfaceId, setInterfaceId] = useState(
    editing ? (editing.interfaceId ?? "") : (data.interfaces[0]?.id ?? ""),
  );
  const initialKind: LinkKind = editing
    ? kindOfScheme(editing.scheme)
    : "web";
  const initialWebScheme: "http" | "https" =
    editing?.scheme === "https" ? "https" : "http";
  const [kind, setKind] = useState<LinkKind>(initialKind);
  const [webScheme, setWebScheme] = useState<"http" | "https">(
    initialWebScheme,
  );
  const [protocol, setProtocol] = useState<PortalServiceProtocol>(
    editing?.protocol ?? "tcp",
  );
  const [port, setPort] = useState(String(editing?.port ?? 80));
  const [topPath, setTopPath] = useState(editing?.topPath ?? "/");
  // 監視パスは後のマイルストーンのためUIを持たない。保存時は既存値を保持する。
  const monitorPath = editing?.monitorPath ?? "/";
  const [serviceUrl, setServiceUrl] = useState(editing?.serviceUrl ?? "");
  const [sshUsername, setSshUsername] = useState(editing?.sshUsername ?? "");
  const [forwardInterfaceId, setForwardInterfaceId] = useState(
    editing?.forwardInterfaceId ?? "",
  );
  const [forwardPort, setForwardPort] = useState(
    editing?.forwardPort != null ? String(editing.forwardPort) : "",
  );
  // アイコンはアイコンタブで編集する（新規作成時は未設定）。
  const [iconKey, setIconKey] = useState<PortalIconReference | null>(
    editing ? editing.iconKey : null,
  );
  const [activeTab, setActiveTab] = useState("base");
  const [propertyDrafts, setPropertyDrafts] = useState<PropertyDraft[]>(
    () => propertyDraftsFrom(editing?.properties),
  );
  const pluginPropertyEntries = pluginPropertyEntriesFrom(editing);
  const [instructionDrafts, setInstructionDrafts] =
    useState<PropertyDraft[]>(() => instructionDraftsFrom(editing));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formIssues, setFormIssues] = useState<ValidationIssue[]>([]);
  // 種類を切り替えたとき、ポートが前の種類の既定値のままなら
  // 新しい種類の既定値に寄せる。手で変えたポートはそのまま残す。
  const lastDefaultRef = useRef(
    defaultPort(initialKind, initialWebScheme),
  );

  const scheme: PortalServiceScheme = kind === "web" ? webScheme : kind;
  const usesUsername = kind === "ssh" || kind === "rdp";
  const effectiveSshUsername = usesUsername
    ? sshUsername.trim()
    : (editing?.sshUsername ?? "");

  function switchContext(nextKind: LinkKind, nextWebScheme: "http" | "https") {
    const nextDefault = defaultPort(nextKind, nextWebScheme);
    if (port.trim() === "" || port === String(lastDefaultRef.current)) {
      setPort(String(nextDefault));
    }
    lastDefaultRef.current = nextDefault;
    setKind(nextKind);
    setWebScheme(nextWebScheme);
  }

  const selectedIface = data.interfaces.find(
    (item) => item.id === interfaceId,
  );
  const forwardIface = data.interfaces.find(
    (item) => item.id === forwardInterfaceId,
  );
  const candidate = {
    scheme,
    port: Number(port),
    topPath,
    serviceUrl: serviceUrl.trim() || undefined,
    sshUsername: effectiveSshUsername || undefined,
    forwardPort: forwardInterfaceId
      ? Number(forwardPort) || null
      : null,
    forwardIp: forwardIface?.ip || null,
    petname,
  };
  const servicePreview = buildServiceUrl(
    candidate,
    selectedIface ?? { ip: "" },
  );
  const rdpPreview =
    kind === "rdp" && selectedIface
      ? buildRdpFile(candidate, selectedIface)
      : null;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saveDisabled) {
      return;
    }
    const input = {
      petname,
      description,
      deviceId: selectedIface?.deviceId ?? editing?.deviceId ?? "",
      interfaceId: interfaceId || null,
      scheme,
      port: Number(port),
      protocol,
      topPath: topPath.trim(),
      monitorPath: monitorPath.trim(),
      serviceUrl: serviceUrl.trim() || undefined,
      sshUsername: effectiveSshUsername || undefined,
      forwardInterfaceId: forwardInterfaceId || null,
      forwardPort: forwardInterfaceId
        ? Number(forwardPort) || null
        : null,
      iconKey,
      // 表示順はGUIに出さない。既存値をそのまま保持する。
      sortOrder: editing?.sortOrder,
    };
    const issues = validateServiceInput(input, data);
    if (issues.length > 0) {
      setIssues(issues, setErrors);
      setFormIssues(issues);
      // Base fields are validated first; anything else from this
      // validator (link kind onward, icon) lives on the launcher tab.
      const basePaths = new Set(["petname", "interfaceId", "deviceId"]);
      setActiveTab(
        issues.some((issue) => basePaths.has(issue.path))
          ? "base"
          : "launcher",
      );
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
    onSave("service", {
      id: editing?.id ?? generateId("service"),
      petname: petname.trim(),
      description: description.trim() || undefined,
      announcement: editing?.announcement ?? null,
      properties: normalizeProperties(
        propertiesFromDrafts(propertyDrafts),
      ),
      instructionProperties: normalizeProperties(
        propertiesFromDrafts(instructionDrafts),
      ),
      deviceId: selectedIface?.deviceId ?? editing?.deviceId ?? "",
      interfaceId: interfaceId || null,
      scheme,
      port: Number(port),
      protocol,
      topPath: topPath.trim(),
      monitorPath: monitorPath.trim(),
      serviceUrl: serviceUrl.trim() || undefined,
      sshUsername: effectiveSshUsername || undefined,
      forwardInterfaceId: forwardInterfaceId || null,
      forwardPort: forwardInterfaceId
        ? Number(forwardPort) || null
        : null,
      forwardIp: forwardIface?.ip || null,
      monitorEnabled,
      iconKey,
      sortOrder: editing?.sortOrder,
    });
  }

  const portField = (
    <label className="ouchi-field">
      <span>ポート</span>
      <input
        aria-describedby={errors.port ? "service-port-error" : undefined}
        aria-invalid={Boolean(errors.port)}
        inputMode="numeric"
        onChange={(event) => setPort(event.target.value)}
        value={port}
      />
      <FieldError id="service-port-error">{errors.port}</FieldError>
    </label>
  );
  const protocolField = (
    <label className="ouchi-field">
      <span>プロトコル</span>
      <select
        onChange={(event) =>
          setProtocol(event.target.value as PortalServiceProtocol)
        }
        value={protocol}
      >
        <option value="tcp">TCP</option>
        <option value="udp">UDP</option>
      </select>
    </label>
  );
  const sshUsernameField = (
    <label className="ouchi-field">
      <span>ユーザー名</span>
      <input
        aria-describedby={errors.sshUsername ? "service-ssh-username-error" : undefined}
        aria-invalid={Boolean(errors.sshUsername)}
        onChange={(event) => setSshUsername(event.target.value)}
        placeholder={
          kind === "rdp" ? "空欄なら接続時に入力" : "空欄ならクライアント側の既定ユーザー"
        }
        value={sshUsername}
      />
      <FieldError id="service-ssh-username-error">{errors.sshUsername}</FieldError>
    </label>
  );

  return (
    <form className="ouchi-entity-form" onSubmit={handleSubmit}>
      <FormNotice issues={formIssues} />
      <SettingsTabs
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: "base", label: "基本" },
          { id: "launcher", label: "ランチャー" },
          { id: "memo", label: "メモ" },
          ...(editing ? [{ id: "registry", label: "レジストリ" }] : []),
        ]}
      />
      <div className="ouchi-settings-panes">
      <SettingsPane active={activeTab === "base"}>
        <>
      <label className="ouchi-field">
        <span id="service-petname-label">名前</span>
        <input
          aria-labelledby="service-petname-label"
          aria-describedby={
            errors.petname ? "service-petname-error" : undefined
          }
          aria-invalid={Boolean(errors.petname)}
          onChange={(event) => setPetname(event.target.value)}
          placeholder="例: おうちGit"
          ref={firstFieldRef as RefObject<HTMLInputElement | null>}
          required
          value={petname}
        />
        <FieldError id="service-petname-error">
          {errors.petname}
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

      <label className="ouchi-checkbox-field">
        <input
          checked={monitorEnabled}
          onChange={(event) => setMonitorEnabled(event.target.checked)}
          type="checkbox"
        />
        <span>
          <strong>監視する</strong>
        </span>
      </label>

      <label className="ouchi-field">
        <span>配置先のインターフェース</span>
        <select
          aria-describedby={
            errors.interfaceId ? "service-interface-error" : undefined
          }
          aria-invalid={Boolean(errors.interfaceId)}
          onChange={(event) => setInterfaceId(event.target.value)}
          value={interfaceId}
        >
          <option value="">（なし）</option>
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

        </>
      </SettingsPane>
      <SettingsPane active={activeTab === "launcher"}>
        <>
      <div className="ouchi-field">
        <span>リンクの種類</span>
        <div className="ouchi-icon-picker-options">
          {LINK_KIND_OPTIONS.map((option) => (
            <label className="ouchi-icon-picker-option" key={option.kind}>
              <input
                checked={kind === option.kind}
                name="service-link-kind"
                onChange={() => switchContext(option.kind, webScheme)}
                type="radio"
              />
              <span>
                <strong>{option.label}</strong>
                <small>{option.description}</small>
              </span>
            </label>
          ))}
        </div>
      </div>

      {kind === "web" && (
        <div className="ouchi-field">
          <span>スキーム</span>
          <div className="ouchi-inline-radios">
            {(["http", "https"] as const).map((value) => (
              <label key={value}>
                <input
                  checked={webScheme === value}
                  name="service-web-scheme"
                  onChange={() => switchContext("web", value)}
                  type="radio"
                />
                {value.toUpperCase()}
              </label>
            ))}
          </div>
        </div>
      )}

      {kind === "web" && (
        <>
          <div className="ouchi-form-grid ouchi-form-grid--url">
            {portField}
            {protocolField}
          </div>
          <label className="ouchi-field">
            <span>トップパス</span>
            <input
              aria-describedby={
                errors.topPath ? "service-top-path-error" : undefined
              }
              aria-invalid={Boolean(errors.topPath)}
              onChange={(event) => setTopPath(event.target.value)}
              placeholder="/"
              value={topPath}
            />
            <FieldError id="service-top-path-error">
              {errors.topPath}
            </FieldError>
          </label>
          <label className="ouchi-field">
            <span>サービスURL（任意）</span>
            <input
              aria-describedby={
                errors.serviceUrl ? "service-url-error" : "service-url-help"
              }
              aria-invalid={Boolean(errors.serviceUrl)}
              disabled={Boolean(forwardInterfaceId)}
              onChange={(event) => setServiceUrl(event.target.value)}
              placeholder="空欄なら所属IPから自動生成"
              type="url"
              value={serviceUrl}
            />
            <small id="service-url-help">
              空欄の場合はスキーム、IP、ポート、トップパスから生成します。
            </small>
            <FieldError id="service-url-error">{errors.serviceUrl}</FieldError>
          </label>
        </>
      )}

      {kind === "none" && (
        <div className="ouchi-form-grid ouchi-form-grid--url">
          {portField}
          {protocolField}
        </div>
      )}

      {usesUsername && (
        <div className="ouchi-form-grid ouchi-form-grid--url">
          {portField}
          {sshUsernameField}
        </div>
      )}

      <div className="ouchi-form-grid ouchi-form-grid--url">
        <label className="ouchi-field">
          <span>転送元インターフェース</span>
          <select
            aria-describedby={
              errors.forwardInterfaceId
                ? "service-forward-interface-error"
                : undefined
            }
            aria-invalid={Boolean(errors.forwardInterfaceId)}
            disabled={Boolean(serviceUrl.trim())}
            onChange={(event) => {
              setForwardInterfaceId(event.target.value);
              if (event.target.value && !forwardPort) {
                setForwardPort(port);
              }
              if (!event.target.value) {
                setForwardPort("");
              }
            }}
            value={forwardInterfaceId}
          >
            <option value="">（なし）</option>
            {data.devices.map((device) => (
              <optgroup
                key={device.id}
                label={device.petname || device.name}
              >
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
          <FieldError id="service-forward-interface-error">
            {errors.forwardInterfaceId}
          </FieldError>
        </label>
        <label className="ouchi-field">
          <span>転送元ポート</span>
          <input
            aria-describedby={
              errors.forwardPort
                ? "service-forward-port-error"
                : undefined
            }
            aria-invalid={Boolean(errors.forwardPort)}
            disabled={!forwardInterfaceId}
            inputMode="numeric"
            onChange={(event) => setForwardPort(event.target.value)}
            value={forwardPort}
          />
          <FieldError id="service-forward-port-error">
            {errors.forwardPort}
          </FieldError>
        </label>
      </div>

      {selectedIface && kind !== "rdp" && (
        <div className="ouchi-url-preview">
          <span>サービス</span>
          <code>{servicePreview ?? "（リンクなし）"}</code>
        </div>
      )}
      {kind === "rdp" && (
        <div className="ouchi-url-preview">
          <span>ダウンロード</span>
          <code>
            {rdpPreview
              ? `${rdpPreview.filename}\n${rdpPreview.content.trim()}`
              : "（IPが未設定のため生成できません）"}
          </code>
        </div>
      )}
        <IconPicker
          onChange={setIconKey}
          serviceUrl={servicePreview || undefined}
          value={iconKey}
        />
        </>
      </SettingsPane>
      <SettingsPane active={activeTab === "memo"}>
        <PropertiesEditor
          drafts={propertyDrafts}
          setDrafts={setPropertyDrafts}
        />
      </SettingsPane>
      <SettingsPane active={activeTab === "registry"}>
        <RegistryPane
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
