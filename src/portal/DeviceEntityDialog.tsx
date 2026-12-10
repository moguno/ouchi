import {
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import {
  DEVICE_CATEGORY_LABELS,
  PORTAL_DEVICE_CATEGORIES,
  type PortalDevice,
  type PortalDeviceCategory,
  type PortalInterface,
  type ValidationIssue,
} from "./types";
import {
  generateId,
  normalizeProperties,
  validateDeviceInput,
  validateInterfaceInput,
  validatePropertyEntries,
} from "./validation";
import { sortNetworksForDisplay } from "./networkOrder";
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

function newInterface(
  deviceId: string,
  name: string,
  networkId: string | null,
): PortalInterface {
  return {
    id: generateId("interface"),
    deviceId,
    name,
    networkId,
    ip: "",
  };
}

export function DeviceEntityDialog({
  data,
  editing,
  firstFieldRef,
  onClose,
  onSave,
  saveDisabled = false,
  initialInterfaces,
  highlightInterfaceId,
}: EntityFormProps<PortalDevice>) {
  const draftDeviceId = useRef(editing?.id ?? generateId("device"));
  const [name, setName] = useState(editing?.name ?? "");
  const [petname, setPetname] = useState(editing?.petname ?? "");
  const [category, setCategory] = useState<PortalDeviceCategory>(
    editing?.category ?? "physical",
  );
  const [sortOrder, setSortOrder] = useState(
    editing?.sortOrder !== undefined ? String(editing.sortOrder) : "",
  );
  const [interfaces, setInterfaces] = useState<PortalInterface[]>(() => {
    if (initialInterfaces && initialInterfaces.length > 0) {
      return initialInterfaces;
    }
    const existing = data.interfaces.filter(
      (iface) => iface.deviceId === editing?.id,
    );
    if (existing.length > 0) {
      return existing;
    }
    return [
      newInterface(
        draftDeviceId.current,
        "eth0",
        data.networks[0]?.id ?? null,
      ),
    ];
  });
  const [managementInterfaceId, setInfoInterfaceId] = useState<string>(
    editing?.managementInterfaceId ?? "",
  );
  const [sshUser, setSshUser] = useState(editing?.ssh?.user ?? "");
  const [sshPort, setSshPort] = useState(
    editing?.ssh?.port !== undefined ? String(editing.ssh.port) : "",
  );
  const [sshEnabled, setSshEnabled] = useState(
    editing?.sshEnabled ?? true,
  );
  const [sftpEnabled, setSftpEnabled] = useState(
    editing?.sftpEnabled ?? true,
  );
  const [monitorEnabled, setMonitorEnabled] = useState(
    editing?.monitorEnabled ?? true,
  );
  const [adminWebEnabled, setAdminWebEnabled] = useState(
    editing?.adminWebEnabled ?? false,
  );
  const [adminWebScheme, setAdminWebScheme] = useState<"http" | "https">(
    editing?.adminWebScheme ?? "https",
  );
  const [adminWebPort, setAdminWebPort] = useState(
    editing?.adminWebPort !== undefined && editing?.adminWebPort !== null
      ? String(editing.adminWebPort)
      : "",
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formIssues, setFormIssues] = useState<ValidationIssue[]>([]);
  const [activeTab, setActiveTab] = useState("base");
  const [propertyDrafts, setPropertyDrafts] = useState<PropertyDraft[]>(
    () => propertyDraftsFrom(editing?.properties),
  );
  const pluginPropertyEntries = pluginPropertyEntriesFrom(editing);
  const [instructionDrafts, setInstructionDrafts] =
    useState<PropertyDraft[]>(() => instructionDraftsFrom(editing));

  function updateInterface(
    id: string,
    field: keyof Pick<PortalInterface, "name" | "networkId" | "ip" | "mac">,
    value: string,
  ) {
    setInterfaces((current) =>
      current.map((iface) => {
        if (iface.id !== id) {
          return iface;
        }
        if (field === "networkId") {
          return { ...iface, networkId: value === "" ? null : value };
        }
        return { ...iface, [field]: value };
      }),
    );
  }

  function addInterface() {
    setInterfaces((current) => [
      ...current,
      newInterface(
        draftDeviceId.current,
        `eth${current.length}`,
        data.networks[0]?.id ?? null,
      ),
    ]);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saveDisabled) {
      return;
    }
    // プロパティ（メモ）はメモタブで編集し、ここで一緒に保存する。
    const device: PortalDevice = {
      id: editing?.id ?? draftDeviceId.current,
      name: name.trim(),
      petname: petname.trim() || undefined,
      properties: normalizeProperties(
        propertiesFromDrafts(propertyDrafts),
      ),
      instructionProperties: normalizeProperties(
        propertiesFromDrafts(instructionDrafts),
      ),
      category,
      meterEnabled:
        category === "service"
          ? false
          : editing?.meterEnabled ?? false,
      // SSH connection info (editable since 2026-12-09): the port
      // is shared by monitoring (checkers read it from targets)
      // and the connect button; the user is the login user for
      // the connect button. Both blank means no SSH info.
      ssh:
        sshUser.trim() === "" && sshPort.trim() === ""
          ? undefined
          : {
              user: sshUser.trim(),
              port: sshPort.trim() === "" ? 22 : Number(sshPort),
            },
      // Connect-menu switches (2026-12-09): unchecked entries
      // leave the menu; the admin web scheme/port are retained
      // while disabled once they have been set.
      sshEnabled,
      sftpEnabled,
      monitorEnabled,
      adminWebEnabled,
      adminWebScheme:
        adminWebEnabled ||
        adminWebPort.trim() !== "" ||
        editing?.adminWebScheme
          ? adminWebScheme
          : null,
      adminWebPort:
        adminWebPort.trim() === "" ? null : Number(adminWebPort),
      sortOrder:
        sortOrder.trim() === "" ? undefined : Number(sortOrder),
      managementInterfaceId: managementInterfaceId === "" ? null : managementInterfaceId,
    };

    const issues = validateDeviceInput(
      device,
      editing?.id,
      data,
    );
    const normalizedInterfaces = interfaces.map((iface) => ({
      ...iface,
      deviceId: device.id,
      name: iface.name.trim(),
      ip: iface.ip.trim(),
      mac: iface.mac?.trim() || undefined,
    }));

    if (normalizedInterfaces.length === 0) {
      issues.push({
        path: "interfaces",
        message: "インターフェースを1件以上追加してください",
      });
    }

    normalizedInterfaces.forEach((iface, index) => {
      const interfaceIssues = validateInterfaceInput(
        iface,
        data,
        iface.id,
      ).map((issue) => ({
        ...issue,
        path: `interfaces[${index}].${issue.path}`,
      }));
      issues.push(...interfaceIssues);
    });

    const localNames = new Set<string>();
    normalizedInterfaces.forEach((iface, index) => {
      if (!iface.name) {
        return;
      }
      if (localNames.has(iface.name)) {
        issues.push({
          path: `interfaces[${index}].name`,
          message: "同じフォーム内でインターフェース名が重複しています",
        });
      }
      localNames.add(iface.name);
    });

    const localIps = new Set<string>();
    normalizedInterfaces.forEach((iface, index) => {
      if (!iface.ip) {
        return;
      }
      if (localIps.has(iface.ip)) {
        issues.push({
          path: `interfaces[${index}].ip`,
          message: "同じフォーム内でIPが重複しています",
        });
      }
      localIps.add(iface.ip);
    });

    if (
      managementInterfaceId !== "" &&
      !normalizedInterfaces.some((iface) => iface.id === managementInterfaceId)
    ) {
      issues.push({
        path: "managementInterfaceId",
        message: "管理インターフェースが存在しません",
      });
    }

    if (issues.length > 0) {
      setIssues(issues, setErrors);
      setFormIssues(issues);
      setActiveTab("base");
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
    onSave("device", {
      device,
      interfaces: normalizedInterfaces,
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
          { id: "monitor", label: "監視・管理" },
          { id: "memo", label: "メモ" },
          ...(editing ? [{ id: "registry", label: "レジストリ" }] : []),
        ]}
      />
      <div className="ouchi-settings-panes">
      <SettingsPane active={activeTab === "base"}>
        <>
      <label className="ouchi-field">
        <span id="device-petname-label">名前</span>
        <input
          aria-describedby="device-name-hint"
          aria-labelledby="device-petname-label"
          onChange={(event) => setPetname(event.target.value)}
          placeholder="例: 私のデバイス"
          ref={firstFieldRef as RefObject<HTMLInputElement | null>}
          value={petname}
        />
        <small id="device-name-hint">未入力ならホスト名を表示します。</small>
      </label>

      <label className="ouchi-field">
        <span>ホスト名</span>
        <input
          aria-describedby={errors.name ? "device-name-error" : undefined}
          aria-invalid={Boolean(errors.name)}
          aria-label="ホスト名"
          onChange={(event) => setName(event.target.value)}
          placeholder="例: my-device"
          required
          value={name}
        />
        <FieldError id="device-name-error">{errors.name}</FieldError>
      </label>

      <label className="ouchi-field">
        <span>デバイスカテゴリー</span>
        <select
          aria-label="デバイスカテゴリー"
          onChange={(event) => {
            setCategory(event.target.value as PortalDeviceCategory);
          }}
          value={category}
        >
          {PORTAL_DEVICE_CATEGORIES.map((value) => (
            <option key={value} value={value}>
              {DEVICE_CATEGORY_LABELS[value]}
            </option>
          ))}
        </select>
        <small>
          VMは独立したデバイス、サービスは外部SaaSの疑似デバイスです。
        </small>
      </label>

      <label className="ouchi-field">
        <span>表示順</span>
        <input
          aria-describedby={
            errors.sortOrder || errors["devices[0].sortOrder"]
              ? "device-sort-order-error"
              : "device-sort-order-hint"
          }
          aria-invalid={Boolean(
            errors.sortOrder || errors["devices[0].sortOrder"],
          )}
          inputMode="numeric"
          min={0}
          onChange={(event) => setSortOrder(event.target.value)}
          placeholder="例: 10"
          type="number"
          value={sortOrder}
        />
        <small id="device-sort-order-hint">
          小さいほど上に表示されます。同値のときは名前順です。
        </small>
        <FieldError id="device-sort-order-error">
          {errors.sortOrder || errors["devices[0].sortOrder"]}
        </FieldError>
      </label>

      <section className="ouchi-form-section">
        <header>
          <div>
            <strong>インターフェース</strong>
            <small>
              インターフェースごとにネットワークとIPを持ちます。スイッチのポートなどIPがないものはIPを空欄にしてください。
            </small>
          </div>
          <button
            className="ouchi-secondary-button ouchi-secondary-button--compact"
            onClick={addInterface}
            type="button"
          >
            インターフェースを追加
          </button>
        </header>
        <div className="ouchi-editor-stack">
          {interfaces.map((iface, index) => (
            <div
              className={`ouchi-editor-row${
                iface.id === highlightInterfaceId ? " is-highlight" : ""
              }`}
              key={iface.id}
            >
              <div className="ouchi-form-grid">
                <label className="ouchi-field">
                  <span>
                    インターフェース名 {index + 1}
                    {iface.id === highlightInterfaceId && (
                      <span className="ouchi-ipam-badge">IPアドレス管理から追加</span>
                    )}
                  </span>
                  <input
                    aria-label={`インターフェース名 ${index + 1}`}
                    onChange={(event) =>
                      updateInterface(iface.id, "name", event.target.value)
                    }
                    placeholder="例: eth0"
                    value={iface.name}
                  />
                </label>
                <label className="ouchi-field">
                  <span>ネットワーク {index + 1}</span>
                  <select
                    aria-label={`所属ネットワーク ${index + 1}`}
                    onChange={(event) =>
                      updateInterface(
                        iface.id,
                        "networkId",
                        event.target.value,
                      )
                    }
                    value={iface.networkId ?? ""}
                  >
                    <option value="">（なし）</option>
                    {sortNetworksForDisplay(data.networks).map((network) => (
                      <option key={network.id} value={network.id}>
                        {network.name}
                        {network.cidr ? `（${network.cidr}）` : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="ouchi-field">
                  <span>IPアドレス {index + 1}</span>
                  <input
                    aria-label={`IPアドレス ${index + 1}`}
                    inputMode="decimal"
                    onChange={(event) =>
                      updateInterface(iface.id, "ip", event.target.value)
                    }
                    placeholder="例: 192.168.0.42"
                    value={iface.ip}
                  />
                </label>
                <label className="ouchi-field">
                  <span>MACアドレス {index + 1}</span>
                  <input
                    aria-label={`MACアドレス ${index + 1}`}
                    onChange={(event) =>
                      updateInterface(iface.id, "mac", event.target.value)
                    }
                    placeholder="例: 00:11:22:33:44:55"
                    value={iface.mac ?? ""}
                  />
                </label>
              </div>
              <div className="ouchi-editor-row-foot">
                <button
                  aria-label={`インターフェース ${index + 1}を削除`}
                  className="ouchi-manage-danger"
                  disabled={interfaces.length === 1}
                  onClick={() => {
                    setInterfaces((current) =>
                      current.filter((item) => item.id !== iface.id),
                    );
                    if (managementInterfaceId === iface.id) {
                      setInfoInterfaceId("");
                    }
                  }}
                  type="button"
                >
                  削除
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

        </>
      </SettingsPane>
      <SettingsPane active={activeTab === "monitor"}>
        <>
      <section className="ouchi-form-section">
        <header>
          <div>
            <strong>管理用情報</strong>
          </div>
        </header>
        <div className="ouchi-form-grid">
          <label className="ouchi-field ouchi-field-wide">
            <span>管理インターフェース</span>
            <select
              aria-label="管理インターフェース"
              onChange={(event) => setInfoInterfaceId(event.target.value)}
              value={managementInterfaceId}
            >
              <option value="">（なし）</option>
              {interfaces.map((iface, index) => (
                <option key={iface.id} value={iface.id}>
                  {iface.name || `インターフェース ${index + 1}`}
                  {iface.ip ? `（${iface.ip}）` : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="ouchi-field">
            <span>SSHポート</span>
            <input
              aria-label="SSHポート"
              inputMode="numeric"
              onChange={(event) => setSshPort(event.target.value)}
              placeholder="22"
              value={sshPort}
            />
          </label>
          <label className="ouchi-field">
            <span>SSHユーザー</span>
            <input
              aria-label="SSHユーザー"
              onChange={(event) => setSshUser(event.target.value)}
              placeholder="（なし）"
              value={sshUser}
            />
          </label>
          <label className="ouchi-field ouchi-field-wide">
            <span>管理画面URL</span>
            <div className="ouchi-field-pair">
              <select
                aria-label="管理画面のスキーム"
                onChange={(event) =>
                  setAdminWebScheme(event.target.value as "http" | "https")
                }
                value={adminWebScheme}
              >
                <option value="http">http</option>
                <option value="https">https</option>
              </select>
              <input
                aria-label="管理画面のポート"
                inputMode="numeric"
                onChange={(event) => setAdminWebPort(event.target.value)}
                placeholder={adminWebScheme === "https" ? "443" : "80"}
                value={adminWebPort}
              />
            </div>
          </label>
        </div>
      </section>

      <section className="ouchi-form-section">
        <label className="ouchi-checkbox-field">
          <input
            aria-label="監視を有効にする"
            checked={monitorEnabled}
            onChange={(event) => setMonitorEnabled(event.target.checked)}
            type="checkbox"
          />
          <span>
            <strong>監視を有効にする</strong>
          </span>
        </label>
        <div className="ouchi-connect-group">
          <strong className="ouchi-connect-group-title">接続メニュー</strong>
          <div className="ouchi-connect-checks">
            <label className="ouchi-checkbox-field">
              <input
                aria-label="SSHを接続メニューに出す"
                checked={sshEnabled}
                onChange={(event) => setSshEnabled(event.target.checked)}
                type="checkbox"
              />
              <span>
                <strong>SSH</strong>
              </span>
            </label>
            <label className="ouchi-checkbox-field">
              <input
                aria-label="SFTPを接続メニューに出す"
                checked={sftpEnabled}
                onChange={(event) => setSftpEnabled(event.target.checked)}
                type="checkbox"
              />
              <span>
                <strong>SFTP</strong>
              </span>
            </label>
            <label className="ouchi-checkbox-field">
              <input
                aria-label="管理画面を接続メニューに出す"
                checked={adminWebEnabled}
                onChange={(event) =>
                  setAdminWebEnabled(event.target.checked)
                }
                type="checkbox"
              />
              <span>
                <strong>管理画面</strong>
              </span>
            </label>
          </div>
        </div>
      </section>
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
          entityId={editing?.id}
          entityType="devices"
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
