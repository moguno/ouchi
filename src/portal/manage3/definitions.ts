// Property row definitions for the 3-pane management
// screen: which properties each entity kind exposes in
// the right pane, grouped into categories. Commits go
// through the context's save functions (immediate save).

import {
  DEVICE_CATEGORY_LABELS,
  PORTAL_DEVICE_CATEGORIES,
  PORTAL_SERVICE_SCHEMES,
  type PortalDataV2,
  type PortalDevice,
  type PortalDeviceInput,
  type PortalInterface,
  type PortalInterfaceInput,
  PORTAL_INTERFACE_KIND_LABELS,
  PORTAL_INTERFACE_KINDS,
  type PortalInterfaceKind,
  DEFAULT_NETWORK_ICON,
  type PortalNetwork,
  type PortalNetworkInput,
  type PortalProperties,
  type PortalRelation,
  type PortalRelationInput,
  type PortalRelationName,
  type PortalRelationNameInput,
  type PortalService,
  type PortalServiceInput,
} from "../types";
import type { PluginViewData } from "../apiClient";
import type { PropertyRow } from "./PropertyGrid";
import { pluginPropertyRows } from "./pluginProperties";
import { normalizeAnnouncement } from "../announcement";

export interface Manage3Context {
  data: PortalDataV2;
  plugins: PluginViewData[];
  saveDevice: (
    device: PortalDevice,
    patch: Partial<PortalDeviceInput>,
  ) => Promise<void>;
  saveInterface: (
    iface: PortalInterface,
    patch: Partial<PortalInterfaceInput>,
  ) => Promise<void>;
  saveService: (
    service: PortalService,
    patch: Partial<PortalServiceInput>,
  ) => Promise<void>;
  saveNetwork: (
    network: PortalNetwork,
    patch: Partial<PortalNetworkInput>,
  ) => Promise<void>;
  saveRelation: (
    relation: PortalRelation,
    patch: Partial<PortalRelationInput>,
  ) => Promise<void>;
  saveRelationName: (
    relationName: PortalRelationName,
    patch: Partial<PortalRelationNameInput>,
  ) => Promise<void>;
}

type Row = PropertyRow;

function stringRow(
  key: string,
  label: string,
  category: string,
  description: string,
  value: string,
  commit: (value: string) => Promise<void>,
): Row {
  return { key, label, category, description, editor: "string", value, commit };
}

function multilineRow(
  key: string,
  label: string,
  category: string,
  description: string,
  value: string,
  commit: (value: string) => Promise<void>,
): Row {
  return { key, label, category, description, editor: "multiline", value, commit };
}

function number(
  key: string,
  label: string,
  category: string,
  description: string,
  value: number | null | undefined,
  commit: (value: number | null) => Promise<void>,
): Row {
  return {
    key,
    label,
    category,
    description,
    editor: "number",
    value: value == null ? "" : String(value),
    commit: (raw) => {
      const trimmed = raw.trim();
      if (!trimmed) return commit(null);
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed)) {
        return Promise.reject(new Error("数値で指定してください"));
      }
      return commit(parsed);
    },
  };
}

function booleanRow(
  key: string,
  label: string,
  category: string,
  description: string,
  value: boolean,
  commit: (value: boolean) => Promise<void>,
): Row {
  return {
    key,
    label,
    category,
    description,
    editor: "boolean",
    value: value ? "true" : "false",
    commit: (raw) => commit(raw === "true"),
  };
}

function selectRow(
  key: string,
  label: string,
  category: string,
  description: string,
  value: string,
  options: { value: string; label: string }[],
  commit: (value: string) => Promise<void>,
): Row {
  return {
    key,
    label,
    category,
    description,
    editor: "select",
    value,
    options,
    commit,
  };
}

function readonly(
  key: string,
  label: string,
  category: string,
  description: string,
  value: string,
): Row {
  return { key, label, category, description, editor: "readonly", value };
}

function memoRow(
  properties: PortalProperties | undefined,
  commit: (next: PortalProperties) => Promise<void>,
): Row {
  return {
    key: "properties",
    label: "メモ項目",
    category: "メモ",
    description:
      "ユーザーと AI エージェントのメモ（キーと値の組）。プラグインは読み書きしません。",
    editor: "map",
    value: JSON.stringify(properties ?? {}),
    commit: (raw) => commit(JSON.parse(raw) as PortalProperties),
  };
}

export function deviceRows(
  device: PortalDevice,
  ctx: Manage3Context,
): PropertyRow[] {
  const save = (patch: Partial<PortalDeviceInput>) =>
    ctx.saveDevice(device, patch);
  const instruction = device.instructionProperties ?? {};
  const setInstructionKey = (key: string, value: string) => {
    const next = { ...instruction };
    if (value) next[key] = value;
    else delete next[key];
    return save({ instructionProperties: next });
  };
  const ownInterfaces = ctx.data.interfaces.filter(
    (iface) => iface.deviceId === device.id,
  );
  const deviceName = (deviceId: string) =>
    ctx.data.devices.find((d) => d.id === deviceId)?.name ?? deviceId;
  const pluginRows = pluginPropertyRows(
    "devices",
    ctx.plugins,
    ctx.data,
    instruction,
    (next) => save({ instructionProperties: next }),
  );
  // Legacy hardcoded pochi rows stay until pochi declares the
  // schema itself; a declaration suppresses its hardcoded twin.
  const legacyPochiRows: PropertyRow[] = [
    ...(!pluginRows.declaredKeys.includes("pochi.log.files")
      ? [
          {
            key: "pochiLogFiles",
            label: "ログファイル指定",
            category: "pochi",
            description:
              "pochi がログとして宣言するファイル（末尾300行、テーリング表示）。指示キー pochi.log.files に対応します。",
            editor: "array" as const,
            value: instruction["pochi.log.files"] ?? "",
            commit: (value: string) =>
              setInstructionKey("pochi.log.files", value),
          },
        ]
      : []),
    ...(!pluginRows.declaredKeys.includes("pochi.file.files")
      ? [
          {
            key: "pochiFileFiles",
            label: "ファイル指定",
            category: "pochi",
            description:
              "pochi がファイルとして宣言するファイル（全文）。指示キー pochi.file.files に対応します。",
            editor: "array" as const,
            value: instruction["pochi.file.files"] ?? "",
            commit: (value: string) =>
              setInstructionKey("pochi.file.files", value),
          },
        ]
      : []),
  ];

  return [
    stringRow(
      "hostname",
      "ホスト名",
      "全般",
      "デバイスのホスト名。プロジェクト内で一意です。",
      device.name,
      (value) => save({ hostname: value }),
    ),
    stringRow(
      "petname",
      "表示名",
      "全般",
      "表示用の名前。空ならホスト名を表示します。",
      device.petname ?? "",
      (value) => save({ petname: value || null }),
    ),
    selectRow(
      "category",
      "種別",
      "全般",
      "デバイスの種別。ステータスビューのグループ分けに使います。",
      device.category,
      PORTAL_DEVICE_CATEGORIES.map((category) => ({
        value: category,
        label: DEVICE_CATEGORY_LABELS[category],
      })),
      (value) =>
        save({ category: value as PortalDevice["category"] }),
    ),
    stringRow(
      "description",
      "説明",
      "全般",
      "自由記述の説明。",
      device.description ?? "",
      (value) => save({ description: value || null }),
    ),
    multilineRow(
      "announcement",
      "アナウンス",
      "全般",
      "カードに吹き出しで出す一言。1行1件、最大5行、各100文字まで。空行は捨てられ、空で消去します。",
      device.announcement ?? "",
      (value) => save({ announcement: normalizeAnnouncement(value) }),
    ),
    {
      key: "iconKey",
      label: "アイコン",
      category: "全般",
      description: "デバイスのアイコン。空欄はデフォルト。",
      editor: "icon",
      value: device.iconKey ?? "",
      defaultDeviceCategory: device.category,
      commit: (value) =>
        save({
          iconKey: (value || null) as PortalDevice["iconKey"],
        }),
    },
    booleanRow(
      "monitorEnabled",
      "監視",
      "監視・管理",
      "監視の対象にするかどうか。オフだと到達確認もステータスも期待されません。",
      device.monitorEnabled ?? true,
      (value) => save({ monitorEnabled: value }),
    ),
    selectRow(
      "managementInterfaceId",
      "管理インターフェース",
      "監視・管理",
      "管理インターフェース。pochi の収集先 IP とステータス期待の判定に使います。",
      device.managementInterfaceId ?? "",
      [
        { value: "", label: "（なし）" },
        ...ownInterfaces.map((iface) => ({
          value: iface.id,
          label: iface.ip ? `${iface.name} (${iface.ip})` : iface.name,
        })),
      ],
      (value) =>
        save({
          managementInterfaceId: value ? Number(value) : null,
        }),
    ),
    selectRow(
      "jumpDeviceId",
      "踏み台デバイス",
      "監視・管理",
      "SSH 接続の踏み台にするデバイス。同じプロジェクトのデバイスだけ選べます。",
      device.jumpDeviceId != null ? String(device.jumpDeviceId) : "",
      [
        { value: "", label: "（なし）" },
        ...ctx.data.devices
          .filter((candidate) => candidate.id !== device.id)
          .map((candidate) => ({
            value: String(candidate.id),
            label: candidate.petname || candidate.name,
          })),
      ],
      (value) =>
        save({ jumpDeviceId: value ? Number(value) : null }),
    ),
    booleanRow(
      "sshEnabled",
      "SSH接続",
      "監視・管理",
      "保守メニューに SSH 接続を出すかどうか。",
      device.sshEnabled ?? true,
      (value) => save({ sshEnabled: value }),
    ),
    booleanRow(
      "sftpEnabled",
      "SFTP接続",
      "監視・管理",
      "保守メニューに SFTP を出すかどうか。",
      device.sftpEnabled ?? true,
      (value) => save({ sftpEnabled: value }),
    ),
    stringRow(
      "sshUser",
      "SSHユーザー名",
      "監視・管理",
      "保守用の SSH ユーザー（対話接続用）。",
      device.ssh?.user ?? "",
      (value) => save({ sshUser: value || null }),
    ),
    number(
      "sshPort",
      "SSHポート",
      "監視・管理",
      "SSH ポート。空なら 22 です。",
      device.sshPort !== undefined ? device.sshPort : device.ssh?.port,
      (value) => save({ sshPort: value }),
    ),
    booleanRow(
      "adminWebEnabled",
      "管理画面リンク",
      "監視・管理",
      "保守メニューに管理画面リンクを出すかどうか。",
      device.adminWebEnabled ?? false,
      (value) => save({ adminWebEnabled: value }),
    ),
    selectRow(
      "adminWebScheme",
      "管理画面スキーム",
      "監視・管理",
      "管理画面のスキーム。",
      device.adminWebScheme ?? "",
      [
        { value: "", label: "（自動）" },
        { value: "http", label: "http" },
        { value: "https", label: "https" },
      ],
      (value) =>
        save({
          adminWebScheme:
            value === "http" || value === "https" ? value : null,
        }),
    ),
    number(
      "adminWebPort",
      "管理画面ポート",
      "監視・管理",
      "管理画面のポート。空ならスキームの既定です。",
      device.adminWebPort,
      (value) => save({ adminWebPort: value }),
    ),
    selectRow(
      "adminForwardInterfaceId",
      "転送元インターフェース",
      "監視・管理",
      "管理画面の転送元インターフェース。管理画面URLはこのIPと転送元ポートで組み立てます。",
      device.adminForwardInterfaceId ?? "",
      [
        { value: "", label: "（なし）" },
        ...ctx.data.interfaces.map((iface) => ({
          value: iface.id,
          label: `${deviceName(iface.deviceId)} / ${iface.name}`,
        })),
      ],
      // The pair is saved together: choosing an interface
      // keeps the current forward port (or the admin web
      // port), clearing it clears both.
      (value) =>
        save(
          value
            ? {
                adminForwardInterfaceId: Number(value),
                adminForwardPort:
                  device.adminForwardPort ??
                  device.adminWebPort ??
                  (device.adminWebScheme === "https" ? 443 : 80),
              }
            : {
                adminForwardInterfaceId: null,
                adminForwardPort: null,
              },
        ),
    ),
    {
      ...number(
        "adminForwardPort",
        "転送元ポート",
        "監視・管理",
        "転送元インターフェース側のポート番号。",
        device.adminForwardPort ?? null,
        (value) =>
          save(
            value === null
              ? {
                  adminForwardInterfaceId: null,
                  adminForwardPort: null,
                }
              : {
                  adminForwardInterfaceId: device.adminForwardInterfaceId
                    ? Number(device.adminForwardInterfaceId)
                    : null,
                  adminForwardPort: value,
                },
          ),
      ),
      disabled: device.adminForwardInterfaceId == null,
    },
    ...legacyPochiRows,
    ...pluginRows.rows,
    memoRow(device.properties, (next) => save({ properties: next })),
  ];
}

export function interfaceRows(
  iface: PortalInterface,
  ctx: Manage3Context,
): PropertyRow[] {
  const save = (patch: Partial<PortalInterfaceInput>) =>
    ctx.saveInterface(iface, patch);
  const pluginRows = pluginPropertyRows(
    "interfaces",
    ctx.plugins,
    ctx.data,
    iface.instructionProperties ?? {},
    (next) => save({ instructionProperties: next }),
  );
  return [
    stringRow(
      "name",
      "名前",
      "全般",
      "インターフェース名（eth0 など）。",
      iface.name,
      (value) => save({ name: value }),
    ),
    selectRow(
      "kind",
      "種別",
      "全般",
      "インターフェースの種別。アイコンに反映されます。",
      iface.kind ?? "physical",
      PORTAL_INTERFACE_KINDS.map((kind) => ({
        value: kind,
        label: PORTAL_INTERFACE_KIND_LABELS[kind],
      })),
      (value) => save({ kind: value as PortalInterfaceKind }),
    ),
    stringRow(
      "ip",
      "IPアドレス",
      "全般",
      "IP アドレス。",
      iface.ip,
      (value) => save({ ip: value || null }),
    ),
    selectRow(
      "networkId",
      "ネットワーク",
      "全般",
      "所属ネットワーク。",
      iface.networkId ?? "",
      [
        { value: "", label: "（なし）" },
        ...ctx.data.networks.map((network) => ({
          value: network.id,
          label: network.cidr
            ? `${network.name} (${network.cidr})`
            : network.name,
        })),
      ],
      (value) => save({ networkId: value ? Number(value) : null }),
    ),
    stringRow(
      "mac",
      "MACアドレス",
      "全般",
      "MAC アドレス。",
      iface.mac ?? "",
      (value) => save({ mac: value || null }),
    ),
    ...pluginRows.rows,
    memoRow(iface.properties, (next) => save({ properties: next })),
  ];
}

export function serviceRows(
  service: PortalService,
  ctx: Manage3Context,
): PropertyRow[] {
  const save = (patch: Partial<PortalServiceInput>) =>
    ctx.saveService(service, patch);
  const deviceName = (deviceId: string) =>
    ctx.data.devices.find((d) => d.id === deviceId)?.name ?? deviceId;
  const pluginRows = pluginPropertyRows(
    "services",
    ctx.plugins,
    ctx.data,
    service.instructionProperties ?? {},
    (next) => save({ instructionProperties: next }),
  );
  return [
    stringRow(
      "petname",
      "名前",
      "全般",
      "サービスの表示名。",
      service.petname,
      (value) => save({ petname: value }),
    ),
    stringRow(
      "description",
      "説明",
      "全般",
      "サービスの説明。",
      service.description ?? "",
      (value) => save({ description: value || null }),
    ),
    multilineRow(
      "announcement",
      "アナウンス",
      "全般",
      "タイルに吹き出しで出す一言。1行1件、最大5行、各100文字まで。空行は捨てられ、空で消去します。",
      service.announcement ?? "",
      (value) => save({ announcement: normalizeAnnouncement(value) }),
    ),
    {
      key: "iconKey",
      label: "アイコン",
      category: "全般",
      description: "サービスのアイコン。空欄はデフォルト。",
      editor: "icon",
      value: service.iconKey ?? "",
      serviceUrl: service.url ?? undefined,
      commit: (value) =>
        save({
          iconKey: (value || null) as PortalService["iconKey"],
        }),
    },
    selectRow(
      "deviceId",
      "所属デバイス",
      "全般",
      "サービスが従属するデバイス。SaaSは疑似デバイス配下に置きます。",
      service.deviceId,
      [
        ...ctx.data.devices.map((device) => ({
          value: device.id,
          label: device.petname || device.name,
        })),
      ],
      // Moving to another device drops a restriction that
      // pointed at the old device's interface.
      (value) =>
        save({
          deviceId: Number(value),
          interfaceId:
            service.interfaceId &&
            ctx.data.interfaces.some(
              (iface) =>
                iface.id === service.interfaceId &&
                iface.deviceId === value,
            )
              ? Number(service.interfaceId)
              : null,
        }),
    ),
    selectRow(
      "interfaceId",
      "インターフェース",
      "全般",
      "特定インターフェースへの限定指定。なしは全インターフェースです。",
      service.interfaceId ?? "",
      [
        { value: "", label: "すべて" },
        ...ctx.data.interfaces
          .filter((iface) => iface.deviceId === service.deviceId)
          .map((iface) => ({
            value: iface.id,
            label: iface.ip
              ? `${iface.name} (${iface.ip})`
              : iface.name,
          })),
      ],
      (value) =>
        save({ interfaceId: value ? Number(value) : null }),
    ),
    selectRow(
      "scheme",
      "リンク種類",
      "全般",
      "リンクの種類（なし／Web／SSH／RDP）。",
      service.scheme,
      PORTAL_SERVICE_SCHEMES.map((scheme) => ({
        value: scheme,
        label: scheme,
      })),
      (value) =>
        save({ scheme: value as PortalService["scheme"] }),
    ),
    number(
      "port",
      "ポート",
      "全般",
      "ポート番号。",
      service.port,
      (value) => save({ port: value ?? 0 }),
    ),
    selectRow(
      "protocol",
      "プロトコル",
      "全般",
      "プロトコル。",
      service.protocol,
      [
        { value: "tcp", label: "tcp" },
        { value: "udp", label: "udp" },
      ],
      (value) =>
        save({ protocol: value as PortalService["protocol"] }),
    ),
    stringRow(
      "topPath",
      "トップパス",
      "全般",
      "トップページのパス。",
      service.topPath,
      (value) => save({ topPath: value || null }),
    ),
    {
      ...stringRow(
        "serviceUrl",
        "サービスURL",
        "全般",
        "サービスの URL（明示指定）。",
        service.serviceUrl ?? "",
        (value) => save({ serviceUrl: value || null }),
      ),
      // Explicit URL and forward source are mutually exclusive.
      disabled: service.forwardInterfaceId != null,
    },
    stringRow(
      "sshUsername",
      "SSHユーザー名",
      "全般",
      "SSH／SFTP接続用ユーザー名。",
      service.sshUsername ?? "",
      (value) => save({ sshUsername: value || null }),
    ),
    {
      ...selectRow(
        "forwardInterfaceId",
        "転送元インターフェース",
        "全般",
        "ポートフォワードの転送元インターフェース。URLはこのIPと転送元ポートで組み立てます。",
        service.forwardInterfaceId ?? "",
        [
          { value: "", label: "（なし）" },
          ...ctx.data.interfaces.map((iface) => ({
            value: iface.id,
            label: `${deviceName(iface.deviceId)} / ${iface.name}`,
          })),
        ],
        // The pair is saved together: choosing an interface
        // keeps the current forward port (or the service port),
        // clearing it clears both.
        (value) =>
          save(
            value
              ? {
                  forwardInterfaceId: Number(value),
                  forwardPort: service.forwardPort ?? service.port,
                }
              : { forwardInterfaceId: null, forwardPort: null },
          ),
      ),
      disabled: Boolean(service.serviceUrl),
    },
    {
      ...number(
        "forwardPort",
        "転送元ポート",
        "全般",
        "転送元インターフェース側のポート番号。",
        service.forwardPort ?? null,
        (value) =>
          save(
            value === null
              ? { forwardInterfaceId: null, forwardPort: null }
              : {
                  forwardInterfaceId: service.forwardInterfaceId
                    ? Number(service.forwardInterfaceId)
                    : null,
                  forwardPort: value,
                },
          ),
      ),
      disabled: service.forwardInterfaceId == null,
    },
    booleanRow(
      "monitorEnabled",
      "監視",
      "監視・管理",
      "サービスの死活監視を有効にするかどうか（既定オフ）。",
      service.monitorEnabled ?? false,
      (value) => save({ monitorEnabled: value }),
    ),
    stringRow(
      "monitorPath",
      "監視パス",
      "監視・管理",
      "監視用のパス。",
      service.monitorPath,
      (value) => save({ monitorPath: value || null }),
    ),
    ...pluginRows.rows,
    memoRow(service.properties, (next) => save({ properties: next })),
  ];
}

export function networkRows(
  network: PortalNetwork,
  ctx: Manage3Context,
): PropertyRow[] {
  const save = (patch: Partial<PortalNetworkInput>) =>
    ctx.saveNetwork(network, patch);
  const pluginRows = pluginPropertyRows(
    "networks",
    ctx.plugins,
    ctx.data,
    network.instructionProperties ?? {},
    (next) => save({ instructionProperties: next }),
  );
  return [
    stringRow(
      "name",
      "名前",
      "全般",
      "ネットワーク名。プロジェクト内で一意です。",
      network.name,
      (value) => save({ name: value }),
    ),
    {
      key: "iconKey",
      label: "アイコン",
      category: "全般",
      description: "ネットワークのアイコン。空欄はデフォルト。",
      editor: "icon",
      value: network.iconKey ?? "",
      defaultIconKey: `iconify:${DEFAULT_NETWORK_ICON}`,
      commit: (value) =>
        save({
          iconKey: (value || null) as PortalNetwork["iconKey"],
        }),
    },
    stringRow(
      "cidr",
      "CIDR",
      "全般",
      "ネットワークアドレス（192.168.0.0/24 など）。IP アドレス管理に使います。",
      network.cidr ?? "",
      (value) => save({ cidr: value || null }),
    ),
    {
      key: "accent",
      label: "アクセント色",
      category: "全般",
      description: "ネットワークの色。",
      editor: "color",
      value: network.accent,
      commit: (value) => save({ accent: value }),
    },
    stringRow(
      "description",
      "説明",
      "全般",
      "自由記述の説明。",
      network.description ?? "",
      (value) => save({ description: value || null }),
    ),
    {
      key: "dhcpRanges",
      label: "DHCP範囲",
      category: "DHCP",
      description: "DHCP の配布範囲。IP アドレス管理の表示に使います。",
      editor: "ranges",
      value: JSON.stringify(network.dhcpRanges ?? []),
      commit: (raw) =>
        save({
          dhcpRanges: JSON.parse(raw) as PortalNetwork["dhcpRanges"],
        }),
    },
    ...pluginRows.rows,
    memoRow(network.properties, (next) => save({ properties: next })),
  ];
}

export function relationRows(
  relation: PortalRelation,
  ctx: Manage3Context,
): PropertyRow[] {
  const save = (patch: Partial<PortalRelationInput>) =>
    ctx.saveRelation(relation, patch);
  const pluginRows = pluginPropertyRows(
    "relations",
    ctx.plugins,
    ctx.data,
    relation.instructionProperties ?? {},
    (next) => save({ instructionProperties: next }),
  );
  const endpointOptions = endpointList(ctx);
  const fromValue = relation.fromServiceId
    ? `service:${relation.fromServiceId}`
    : `interface:${relation.fromInterfaceId}`;
  const toValue = relation.toServiceId
    ? `service:${relation.toServiceId}`
    : `interface:${relation.toInterfaceId}`;
  const endpointPatch = (side: "from" | "to", value: string) => {
    const [kind, id] = value.split(":");
    const numeric = Number(id);
    return side === "from"
      ? {
          fromInterfaceId: kind === "interface" ? numeric : null,
          fromServiceId: kind === "service" ? numeric : null,
        }
      : {
          toInterfaceId: kind === "interface" ? numeric : null,
          toServiceId: kind === "service" ? numeric : null,
        };
  };
  return [
    selectRow(
      "relationName",
      "関係名",
      "全般",
      "関係の名前（色と線の形は名前側の設定）。",
      relation.relationName,
      ctx.data.relationNames.map((name) => ({
        value: name.name,
        label: name.name,
      })),
      (value) => save({ relationName: value }),
    ),
    selectRow(
      "from",
      "接続元",
      "全般",
      "関係の始点（インターフェースまたはサービス）。",
      fromValue,
      endpointOptions,
      (value) => save(endpointPatch("from", value)),
    ),
    selectRow(
      "to",
      "接続先",
      "全般",
      "関係の終点（インターフェースまたはサービス）。",
      toValue,
      endpointOptions,
      (value) => save(endpointPatch("to", value)),
    ),
    stringRow(
      "fromLabel",
      "接続元ラベル",
      "全般",
      "始点側のラベル。",
      relation.fromLabel,
      (value) => save({ fromLabel: value }),
    ),
    stringRow(
      "toLabel",
      "接続先ラベル",
      "全般",
      "終点側のラベル。",
      relation.toLabel,
      (value) => save({ toLabel: value }),
    ),
    ...pluginRows.rows,
    memoRow(relation.properties, (next) => save({ properties: next })),
  ];
}

const LINE_SHAPES: { value: string; label: string }[] = [
  { value: "none", label: "なし" },
  { value: "arrow", label: "矢印" },
  { value: "circle", label: "丸" },
  { value: "square", label: "四角" },
  { value: "diamond", label: "菱形" },
];

export function relationNameRows(
  relationName: PortalRelationName,
  ctx: Manage3Context,
): PropertyRow[] {
  const save = (patch: Partial<PortalRelationNameInput>) =>
    ctx.saveRelationName(relationName, patch);
  return [
    stringRow(
      "name",
      "名前",
      "全般",
      "関係名。プロジェクト内で一意です。",
      relationName.name,
      (value) => save({ name: value }),
    ),
    {
      key: "color",
      label: "色",
      category: "全般",
      description: "地図に引く線の色。",
      editor: "color",
      value: relationName.color,
      commit: (value) => save({ color: value }),
    },
    selectRow(
      "lineStart",
      "始点の形",
      "全般",
      "線の始点の形。",
      relationName.lineStart,
      LINE_SHAPES,
      (value) =>
        save({
          lineStart: value as PortalRelationName["lineStart"],
        }),
    ),
    selectRow(
      "lineEnd",
      "終点の形",
      "全般",
      "線の終点の形。",
      relationName.lineEnd,
      LINE_SHAPES,
      (value) =>
        save({ lineEnd: value as PortalRelationName["lineEnd"] }),
    ),
    readonly(
      "relationCount",
      "関係数",
      "全般",
      "この名前を使っている関係の数。",
      String(relationName.relationCount),
    ),
  ];
}

export function endpointList(
  ctx: Manage3Context,
): { value: string; label: string }[] {
  const deviceName = (deviceId: string) => {
    const device = ctx.data.devices.find((d) => d.id === deviceId);
    return device?.petname || device?.name || deviceId;
  };
  const interfaces = ctx.data.interfaces.map((iface) => ({
    value: `interface:${iface.id}`,
    label: `${deviceName(iface.deviceId)} / ${iface.name}${
      iface.ip ? ` (${iface.ip})` : ""
    }`,
  }));
  const services = ctx.data.services.map((service) => ({
    value: `service:${service.id}`,
    label: `${service.petname}（${deviceName(service.deviceId)}）`,
  }));
  return [...interfaces, ...services];
}


/** Common settings: project name, portal title and the
 * monitoring status timeout, formerly the settings and
 * monitoring tabs. */
export function settingsRows(
  projectName: string,
  saveProjectName: (name: string) => Promise<void>,
  title: string,
  statusTimeoutSeconds: number,
  saveTitle: (title: string) => Promise<void>,
  saveStatusTimeout: (seconds: number) => Promise<void>,
): PropertyRow[] {
  return [
    stringRow(
      "projectName",
      "プロジェクト名",
      "全般",
      "プロジェクトの名前。",
      projectName,
      (value) => saveProjectName(value.trim()),
    ),
    stringRow(
      "title",
      "タイトル",
      "全般",
      "ポータルのタイトル。",
      title,
      (value) => saveTitle(value.trim()),
    ),
    number(
      "statusTimeoutSeconds",
      "ステータスタイムアウト（秒）",
      "監視",
      "ステータス報告が途絶えてからタイムアウトとみなす秒数（1〜604800）。",
      statusTimeoutSeconds,
      async (value) => {
        if (value !== null) await saveStatusTimeout(value);
      },
    ),
  ];
}
