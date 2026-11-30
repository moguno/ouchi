import { useRef, useState, type FormEvent } from "react";
import {
  type PortalDataV2,
  type PortalService,
  type PortalServiceProtocol,
  type PortalServiceScheme,
  type ValidationIssue,
} from "./types";
import { validateServiceInput } from "./validation";
import { buildRdpFile, buildServiceUrl } from "./urls";
import {
  FieldError,
  FormActions,
  FormNotice,
  setIssues,
} from "./EntityFormParts";
import { ManageDialog } from "./ManageDialog";

export interface ServiceTopPatch {
  scheme: PortalServiceScheme;
  port: number;
  protocol: PortalServiceProtocol;
  topPath: string;
  serviceUrl?: string;
  username?: string;
}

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

interface ServiceTopDialogProps {
  data: PortalDataV2;
  service: PortalService;
  onClose: () => void;
  onSave: (serviceId: string, patch: ServiceTopPatch) => void;
  saveDisabled?: boolean;
}

export function ServiceTopDialog({
  data,
  service,
  onClose,
  onSave,
  saveDisabled = false,
}: ServiceTopDialogProps) {
  const displayName = service.petname?.trim() || service.subdomain;
  const [kind, setKind] = useState<LinkKind>(kindOfScheme(service.scheme));
  const [webScheme, setWebScheme] = useState<"http" | "https">(
    service.scheme === "https" ? "https" : "http",
  );
  const [port, setPort] = useState(String(service.port));
  const [protocol, setProtocol] = useState<PortalServiceProtocol>(
    service.protocol,
  );
  const [topPath, setTopPath] = useState(service.topPath);
  const [serviceUrl, setServiceUrl] = useState(service.serviceUrl ?? "");
  const [username, setUsername] = useState(service.username ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formIssues, setFormIssues] = useState<ValidationIssue[]>([]);
  // 種類を切り替えたとき、ポートが前の種類の既定値のままなら
  // 新しい種類の既定値に寄せる。手で変えたポートはそのまま残す。
  const lastDefaultRef = useRef(
    defaultPort(kindOfScheme(service.scheme), service.scheme === "https" ? "https" : "http"),
  );

  const scheme: PortalServiceScheme = kind === "web" ? webScheme : kind;
  const usesUsername = kind === "ssh" || kind === "rdp";
  const effectiveUsername = usesUsername
    ? username.trim()
    : (service.username ?? "");

  function switchContext(nextKind: LinkKind, nextWebScheme: "http" | "https") {
    const nextDefault = defaultPort(nextKind, nextWebScheme);
    if (port.trim() === "" || port === String(lastDefaultRef.current)) {
      setPort(String(nextDefault));
    }
    lastDefaultRef.current = nextDefault;
    setKind(nextKind);
    setWebScheme(nextWebScheme);
  }

  const iface = data.interfaces.find(
    (item) => item.id === service.interfaceId,
  );
  const candidate = {
    scheme,
    port: Number(port),
    topPath,
    serviceUrl: serviceUrl.trim() || undefined,
    username: effectiveUsername || undefined,
    subdomain: service.subdomain,
    petname: service.petname,
  };
  const servicePreview = iface ? buildServiceUrl(candidate, iface) : "";
  const rdpPreview =
    kind === "rdp" && iface ? buildRdpFile(candidate, iface) : null;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saveDisabled) {
      return;
    }
    const issues = validateServiceInput(
      {
        subdomain: service.subdomain,
        petname: service.petname ?? "",
        description: service.description ?? "",
        interfaceId: service.interfaceId,
        scheme,
        port: Number(port),
        protocol,
        topPath: topPath.trim(),
        monitorPath: service.monitorPath,
        serviceUrl: serviceUrl.trim() || undefined,
        username: effectiveUsername || undefined,
        iconKey: service.iconKey,
        enabled: service.enabled,
      },
      data,
    );
    if (issues.length > 0) {
      setIssues(issues, setErrors);
      setFormIssues(issues);
      return;
    }
    setErrors({});
    setFormIssues([]);
    onSave(service.id, {
      scheme,
      port: Number(port),
      protocol,
      topPath: topPath.trim(),
      serviceUrl: serviceUrl.trim() || undefined,
      username: effectiveUsername || undefined,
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
  const usernameField = (
    <label className="ouchi-field">
      <span>ユーザー名</span>
      <input
        aria-describedby={errors.username ? "service-username-error" : undefined}
        aria-invalid={Boolean(errors.username)}
        onChange={(event) => setUsername(event.target.value)}
        placeholder={
          kind === "rdp" ? "空欄なら接続時に入力" : "空欄ならクライアント側の既定ユーザー"
        }
        value={username}
      />
      <FieldError id="service-username-error">{errors.username}</FieldError>
    </label>
  );

  return (
    <ManageDialog onClose={onClose} title={`${displayName}のトップ`}>
      <form className="ouchi-entity-form" onSubmit={handleSubmit}>
        <FormNotice issues={formIssues} />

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
            {usernameField}
          </div>
        )}

        {iface && kind !== "rdp" && (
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

        <FormActions
          disabled={saveDisabled}
          disabledReason="デモモードでは保存されません。"
          onClose={onClose}
          submitLabel="保存"
        />
      </form>
    </ManageDialog>
  );
}
