import { useMemo, useState, type FormEvent } from "react";
import {
  PortalApiError,
  createDevice,
  createInterface,
  createNetwork,
  createService,
  updateDevice,
} from "./apiClient";
import { ColorField } from "./ColorField";
import { FormActions } from "./EntityFormParts";
import {
  networksContainingIp,
  routeDevice,
  type ExploreRow,
} from "./exploreMatching";
import { ManageDialog } from "./ManageDialog";
import { deviceName } from "./portalPresentation";
import type {
  PortalDataV2,
  PortalServiceScheme,
} from "./types";

// Promotion popups for the 探索 view (2026-12-22), one per
// fragment kind. Everything is created through the ordinary
// ledger APIs; the volatile fragment itself is left alone and
// disappears on the reporter's next set replacement. Service
// promotion is three-stage: a uniquely resolved device is
// fixed, several candidates are picked from, and no candidate
// creates a new device (with its interface) plus the service.

const NEW_NETWORK_VALUE = "__new_network__";
const NO_NETWORK_VALUE = "";

function routeLabel(data: PortalDataV2, route: number[]): string {
  const observerId = route[route.length - 1];
  if (observerId === undefined) {
    return "";
  }
  const device = routeDevice(data, observerId);
  return `観測デバイス ${device ? deviceName(device) : observerId}`;
}

function errorText(cause: unknown): string {
  if (cause instanceof PortalApiError && cause.issues.length > 0) {
    return cause.issues.map((issue) => issue.message).join(" / ");
  }
  return cause instanceof Error ? cause.message : "登録に失敗しました";
}

function defaultNetworkValue(data: PortalDataV2, ip: string): string {
  const containing = networksContainingIp(data, ip);
  return containing.length === 1 ? containing[0].id : NO_NETWORK_VALUE;
}

function newNetworkCidr(ip: string): string {
  const parts = ip.split(".");
  return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
}

interface ExploreRegisterDialogProps {
  data: PortalDataV2;
  projectId: number;
  apiBaseUrl: string;
  row: ExploreRow;
  reporterName: string;
  onClose: () => void;
  onRegistered: () => Promise<void>;
}

export function ExploreRegisterDialog({
  data,
  projectId,
  apiBaseUrl,
  row,
  reporterName,
  onClose,
  onRegistered,
}: ExploreRegisterDialogProps) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();

  // Network fragment fields.
  const [networkName, setNetworkName] = useState("");
  const [cidr, setCidr] = useState(row.network?.cidr ?? "");
  const [accent, setAccent] = useState("#5b9bd6");

  // Interface / new-device fields.
  const fragmentIp = row.iface?.ip ?? row.service?.ip ?? "";
  const [interfaceMode, setInterfaceMode] = useState<"new" | "existing">(
    "new",
  );
  const sortedDevices = useMemo(
    () =>
      [...data.devices].sort((a, b) =>
        deviceName(a).localeCompare(deviceName(b), "ja"),
      ),
    [data.devices],
  );
  const [existingDeviceId, setExistingDeviceId] = useState(
    sortedDevices[0]?.id ?? "",
  );
  const [deviceNameInput, setDeviceNameInput] = useState("");
  const [networkValue, setNetworkValue] = useState(() =>
    defaultNetworkValue(data, fragmentIp),
  );
  const [newNetworkName, setNewNetworkName] = useState("");
  const [interfaceName, setInterfaceName] = useState("eth0");

  // Service fields.
  const [serviceName, setServiceName] = useState("");
  const [scheme, setScheme] = useState<PortalServiceScheme>(() => {
    if (row.service?.scheme) return row.service.scheme;
    if (row.service?.port === 22) return "ssh";
    if (row.service?.port === 3389) return "rdp";
    return "none";
  });
  const candidates = row.candidates;
  const [candidateChoice, setCandidateChoice] = useState<string>(() =>
    candidates.length === 1
      ? candidates[0].device.id
      : candidates.length > 1
        ? candidates[0].device.id
        : "new",
  );
  const [serviceInterfaceId, setServiceInterfaceId] = useState("");

  const chosenCandidate = candidates.find(
    (candidate) => candidate.device.id === candidateChoice,
  );

  async function resolveNetworkId(): Promise<number | null> {
    if (networkValue === NO_NETWORK_VALUE) {
      return null;
    }
    if (networkValue !== NEW_NETWORK_VALUE) {
      return Number(networkValue);
    }
    const created = (await createNetwork(apiBaseUrl, {
      projectId,
      name: newNetworkName.trim(),
      cidr: newNetworkCidr(fragmentIp),
      accent: "#5b9bd6",
      iconKey: null,
    })) as { id: number };
    return created.id;
  }

  async function createDeviceWithInterface(): Promise<number> {
    const hostname = deviceNameInput.trim();
    if (!hostname) {
      throw new Error("デバイス名を入力してください");
    }
    if (data.devices.some((device) => device.name === hostname)) {
      throw new Error("同じデバイス名が登録されています");
    }
    const networkId = await resolveNetworkId();
    const created = (await createDevice(apiBaseUrl, {
      projectId,
      hostname,
      category: "physical",
      meterEnabled: false,
    })) as { id: number };
    const createdInterface = (await createInterface(apiBaseUrl, {
      projectId,
      deviceId: created.id,
      name: interfaceName.trim() || "eth0",
      networkId,
      ip: fragmentIp,
    })) as { id: number };
    // A device born from 探索 gets this interface as its
    // management interface; adding to an existing device
    // never touches that device's management interface.
    await updateDevice(apiBaseUrl, String(created.id), {
      projectId,
      hostname,
      category: "physical",
      meterEnabled: false,
      managementInterfaceId: createdInterface.id,
    });
    return created.id;
  }

  async function submitNetwork() {
    if (!networkName.trim()) {
      throw new Error("ネットワーク名を入力してください");
    }
    if (data.networks.some((network) => network.name === networkName.trim())) {
      throw new Error("同じネットワーク名が登録されています");
    }
    await createNetwork(apiBaseUrl, {
      projectId,
      name: networkName.trim(),
      cidr: cidr.trim() || null,
      accent: accent.trim() || "#5b9bd6",
      iconKey: null,
    });
  }

  async function submitInterface() {
    if (interfaceMode === "new") {
      await createDeviceWithInterface();
      return;
    }
    if (!existingDeviceId) {
      throw new Error("デバイスを選択してください");
    }
    const networkId = await resolveNetworkId();
    await createInterface(apiBaseUrl, {
      projectId,
      deviceId: Number(existingDeviceId),
      name: interfaceName.trim() || "eth0",
      networkId,
      ip: fragmentIp,
    });
  }

  async function submitService() {
    if (!serviceName.trim()) {
      throw new Error("サービス名を入力してください");
    }
    const fragment = row.service!;
    let deviceId: number;
    let interfaceId: number | null = null;
    if (candidateChoice === "new") {
      deviceId = await createDeviceWithInterface();
    } else {
      deviceId = Number(candidateChoice);
      interfaceId = serviceInterfaceId
        ? Number(serviceInterfaceId)
        : null;
    }
    await createService(apiBaseUrl, {
      projectId,
      deviceId,
      interfaceId,
      petname: serviceName.trim(),
      port: fragment.port,
      protocol: fragment.protocol,
      scheme,
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) {
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      if (row.kind === "networks") {
        await submitNetwork();
      } else if (row.kind === "interfaces") {
        await submitInterface();
      } else {
        await submitService();
      }
      await onRegistered();
      onClose();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  }

  const targetLabel =
    row.kind === "networks"
      ? row.network!.cidr
      : row.kind === "interfaces"
        ? row.iface!.ip
        : `${row.service!.ip}:${row.service!.port}/${row.service!.protocol}`;

  const networkSelect = (
    <label className="ouchi-field">
      <span>所属ネットワーク</span>
      <select
        aria-label="所属ネットワーク"
        onChange={(event) => setNetworkValue(event.target.value)}
        value={networkValue}
      >
        <option value={NO_NETWORK_VALUE}>（なし）</option>
        {data.networks.map((network) => (
          <option key={network.id} value={network.id}>
            {network.name}
            {network.cidr ? `（${network.cidr}）` : ""}
          </option>
        ))}
        <option value={NEW_NETWORK_VALUE}>
          {newNetworkCidr(fragmentIp)}（新規）
        </option>
      </select>
    </label>
  );

  const newNetworkNameField = networkValue === NEW_NETWORK_VALUE && (
    <label className="ouchi-field">
      <span>ネットワーク名</span>
      <input
        aria-label="ネットワーク名"
        onChange={(event) => setNewNetworkName(event.target.value)}
        placeholder="ネットワーク名を入力"
        required
        value={newNetworkName}
      />
    </label>
  );

  const newDeviceFields = (
    <>
      <label className="ouchi-field">
        <span>{row.kind === "services" ? "新規デバイス名" : "デバイス名"}</span>
        <input
          aria-label={row.kind === "services" ? "新規デバイス名" : "デバイス名"}
          onChange={(event) => setDeviceNameInput(event.target.value)}
          placeholder="デバイス名を入力"
          required
          value={deviceNameInput}
        />
      </label>
      <div className="ouchi-form-grid">
        {networkSelect}
        <label className="ouchi-field">
          <span>インターフェース名</span>
          <input
            aria-label="インターフェース名"
            onChange={(event) => setInterfaceName(event.target.value)}
            required
            value={interfaceName}
          />
        </label>
      </div>
      {newNetworkNameField}
    </>
  );

  const linkSelect = (
    <label className="ouchi-field">
      <span>リンク</span>
      <select
        aria-label="リンク"
        onChange={(event) =>
          setScheme(event.target.value as PortalServiceScheme)
        }
        value={scheme}
      >
        <option value="none">リンクなし</option>
        <option value="http">Web（http）</option>
        <option value="https">Web（https）</option>
        <option value="ssh">SSH</option>
        <option value="rdp">RDP</option>
      </select>
    </label>
  );

  const submitLabel =
    row.kind === "networks"
      ? "ネットワークとして登録"
      : row.kind === "interfaces"
        ? interfaceMode === "new"
          ? "デバイスとして登録"
          : "インターフェースとして追加"
        : candidateChoice === "new"
          ? "デバイスとサービスを登録"
          : "サービスとして登録";

  return (
    <ManageDialog onClose={onClose} title="台帳に登録">
      <form className="ouchi-entity-form" onSubmit={handleSubmit}>
        <div className="ouchi-explore-dialog-target">
          <strong>{targetLabel}</strong>
          {row.service?.scheme && (
            <span
              className={`ouchi-explore-scheme is-${row.service.scheme}`}
            >
              {row.service.scheme.toUpperCase()}
            </span>
          )}
          <small>
            {routeLabel(data, row.route) ? `${routeLabel(data, row.route)}・` : ""}報告者 {reporterName}
          </small>
        </div>
        {error && (
          <p className="ouchi-explore-dialog-error" role="alert">
            {error}
          </p>
        )}

        {row.kind === "networks" && (
          <>
            <label className="ouchi-field">
              <span>ネットワーク名</span>
              <input
                aria-label="ネットワーク名"
                onChange={(event) => setNetworkName(event.target.value)}
                placeholder="ネットワーク名を入力"
                required
                value={networkName}
              />
            </label>
            <label className="ouchi-field">
              <span>CIDR</span>
              <input
                aria-label="CIDR"
                onChange={(event) => setCidr(event.target.value)}
                required
                value={cidr}
              />
            </label>
            <ColorField
              colorAriaLabel="色"
              errorId="explore-network-accent-error"
              codeAriaLabel="色コード"
              fieldClassName="ouchi-field"
              label="色"
              onChange={setAccent}
              placeholder="#5b9bd6"
              value={accent}
            />
          </>
        )}

        {row.kind === "interfaces" && (
          <>
            <div className="ouchi-explore-radio-list">
              <label className="ouchi-explore-radio">
                <input
                  checked={interfaceMode === "new"}
                  name="explore-interface-mode"
                  onChange={() => setInterfaceMode("new")}
                  type="radio"
                />
                <span>新規デバイスとして登録</span>
              </label>
              <label className="ouchi-explore-radio">
                <input
                  checked={interfaceMode === "existing"}
                  name="explore-interface-mode"
                  onChange={() => setInterfaceMode("existing")}
                  type="radio"
                />
                <span>既存デバイスのインターフェースとして追加</span>
              </label>
            </div>
            {interfaceMode === "new" ? (
              newDeviceFields
            ) : (
              <>
                <label className="ouchi-field">
                  <span>既存デバイス</span>
                  <select
                    aria-label="既存デバイス"
                    onChange={(event) =>
                      setExistingDeviceId(event.target.value)
                    }
                    value={existingDeviceId}
                  >
                    {sortedDevices.map((device) => (
                      <option key={device.id} value={device.id}>
                        {deviceName(device)}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="ouchi-form-grid">
                  {networkSelect}
                  <label className="ouchi-field">
                    <span>インターフェース名</span>
                    <input
                      aria-label="インターフェース名"
                      onChange={(event) =>
                        setInterfaceName(event.target.value)
                      }
                      required
                      value={interfaceName}
                    />
                  </label>
                </div>
                {newNetworkNameField}
              </>
            )}
          </>
        )}

        {row.kind === "services" && (
          <>
            <label className="ouchi-field">
              <span>サービス名</span>
              <input
                aria-label="サービス名"
                onChange={(event) => setServiceName(event.target.value)}
                placeholder="サービス名を入力"
                required
                value={serviceName}
              />
            </label>
            {candidates.length === 1 && chosenCandidate && (
              <>
                <div className="ouchi-field">
                  <span>所属デバイス</span>
                  <div className="ouchi-explore-resolved">
                    <span>✓ {deviceName(chosenCandidate.device)}</span>
                    <span className="ouchi-explore-resolved-chip">
                      名寄せ済み
                    </span>
                    <span className="ouchi-explore-resolved-ip">
                      {fragmentIp}
                    </span>
                  </div>
                </div>
                <div className="ouchi-form-grid">
                  <label className="ouchi-field">
                    <span>インターフェース</span>
                    <select
                      aria-label="インターフェース"
                      onChange={(event) =>
                        setServiceInterfaceId(event.target.value)
                      }
                      value={serviceInterfaceId}
                    >
                      <option value="">すべて</option>
                      {chosenCandidate.interfaces.map((iface) => (
                        <option key={iface.id} value={iface.id}>
                          {iface.name}（{iface.ip}）
                        </option>
                      ))}
                    </select>
                  </label>
                  {linkSelect}
                </div>
              </>
            )}
            {candidates.length > 1 && (
              <>
                <div className="ouchi-field">
                  <span>所属デバイス</span>
                  <div className="ouchi-explore-radio-list">
                    {candidates.map((candidate) => (
                      <label
                        className="ouchi-explore-radio"
                        key={candidate.device.id}
                      >
                        <input
                          checked={candidateChoice === candidate.device.id}
                          name="explore-service-device"
                          onChange={() => {
                            setCandidateChoice(candidate.device.id);
                            setServiceInterfaceId("");
                          }}
                          type="radio"
                        />
                        <span>{deviceName(candidate.device)}</span>
                        <small>
                          {fragmentIp}
                          {candidate.interfaces[0]?.networkId
                            ? ` ${
                                data.networks.find(
                                  (network) =>
                                    network.id ===
                                    candidate.interfaces[0].networkId,
                                )?.name ?? ""
                              }`
                            : ""}
                        </small>
                      </label>
                    ))}
                    <label className="ouchi-explore-radio">
                      <input
                        checked={candidateChoice === "new"}
                        name="explore-service-device"
                        onChange={() => setCandidateChoice("new")}
                        type="radio"
                      />
                      <span>新規デバイスを作成</span>
                    </label>
                  </div>
                </div>
                {candidateChoice === "new" ? (
                  <>
                    {newDeviceFields}
                    {linkSelect}
                  </>
                ) : (
                  <div className="ouchi-form-grid">
                    <label className="ouchi-field">
                      <span>インターフェース</span>
                      <select
                        aria-label="インターフェース"
                        onChange={(event) =>
                          setServiceInterfaceId(event.target.value)
                        }
                        value={serviceInterfaceId}
                      >
                        <option value="">すべて</option>
                        {(chosenCandidate?.interfaces ?? []).map((iface) => (
                          <option key={iface.id} value={iface.id}>
                            {iface.name}（{iface.ip}）
                          </option>
                        ))}
                      </select>
                    </label>
                    {linkSelect}
                  </div>
                )}
              </>
            )}
            {candidates.length === 0 && (
              <>
                {newDeviceFields}
                {linkSelect}
              </>
            )}
          </>
        )}

        <FormActions
          onClose={onClose}
          saving={saving}
          submitLabel={submitLabel}
        />
      </form>
    </ManageDialog>
  );
}
