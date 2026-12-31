import type { McpToolDefinition } from "./tools";

export const readAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export const createAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

export const updateAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export const deleteAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
};

export function withAnnotations(
  title: string,
  annotations: Omit<McpToolDefinition["annotations"], "title">,
): McpToolDefinition["annotations"] {
  return { title, ...annotations };
}

export function objectSchema(
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> {
  return {
    type: "object",
    properties,
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false,
  };
}

export const idSchema = {
  type: "integer",
  description: "REST API の正の整数ID",
};

export const propertiesSchema = {
  type: "object",
  additionalProperties: { type: "string" },
  description:
    "任意の文字列プロパティ。更新時に指定すると全量置換し、省略すると既存値を保持します。",
};

export const projectIdProperty = {
  type: "integer",
  description:
    "所属プロジェクトのID（省略時はデフォルトプロジェクト。インターフェースは省略時に所属デバイスのプロジェクト）",
};

export const projectInputProperties = {
  name: { type: "string" },
  title: {
    type: "string",
    description:
      "このプロジェクトのouchi（ポータル）のタイトル。省略時は「うちのラボ」。",
  },
  properties: {
    ...propertiesSchema,
    description:
      "このプロジェクトのouchiのメモ（全体メモ）。任意の文字列プロパティ。更新時に指定すると全量置換し、省略すると既存値を保持します。",
  },
};

export const sortOrderProperty = {
  type: ["integer", "null"],
  description:
    "表示順（0以上の整数、小さいほど上位。同値のときは名前順）。作成時に省略すると末尾（最大値+10）、更新時に省略すると既存値を保持します。",
};

export const networkInputProperties = {
  projectId: projectIdProperty,
  name: { type: "string" },
  iconKey: {
    type: ["string", "null"],
    description:
      "ネットワークのアイコン参照 url:<URL> または iconify:<prefix>:<name>（作成時省略は未設定、更新時省略は保持、null または空文字で消去）",
  },
  cidr: { type: ["string", "null"] },
  accent: { type: "string" },
  description: { type: ["string", "null"] },
  properties: propertiesSchema,
  sortOrder: sortOrderProperty,
};

export const deviceInputProperties = {
  projectId: projectIdProperty,
  hostname: { type: "string" },
  petname: { type: ["string", "null"] },
  category: {
    type: "string",
    description: "network / physical / vm / service",
  },
  sshUser: { type: ["string", "null"] },
  sshPort: { type: ["integer", "null"] },
  jumpDeviceId: {
    type: ["integer", "null"],
    description:
      "踏み台デバイスのID（同じプロジェクトのデバイス。null = 直接接続）。" +
      "自分自身・別プロジェクト・循環は400。更新時に省略すると既存値を保持します。",
  },
  adminForwardInterfaceId: {
    type: ["integer", "null"],
    description:
      "管理画面の転送元インターフェースID（任意）。adminForwardPort とペアで指定します（両方設定か両方 null）。" +
      "設定すると管理画面URLは転送元インターフェースの IP と adminForwardPort で組み立てられます（SSHには使いません）。同一プロジェクトのインターフェースのみ。更新時に省略すると既存値を保持します。",
  },
  adminForwardPort: {
    type: ["integer", "null"],
    description:
      "転送元インターフェース側のポート番号（1〜65535、任意）。adminForwardInterfaceId とペアで指定します。",
  },
  activeEnabled: {
    type: "boolean",
    description:
      "死活監視（到達確認）の対象にするか（既定 true、更新時省略は保持）。ステータス監視とは独立です。",
  },
  statusEnabled: {
    type: "boolean",
    description:
      "ステータス監視（情報取得と配下サービスの監視）の対象にするか（既定 true、更新時省略は保持）。死活監視とは独立です。",
  },
  monitorEnabled: {
    type: "boolean",
    description:
      "旧・一括監視スイッチ（互換用）。指定すると activeEnabled と statusEnabled の両方へ反映されます。通常は個別の2つを使ってください。",
  },
  meterEnabled: { type: "boolean" },
  description: { type: ["string", "null"] },
  announcement: {
    type: ["string", "null"],
    description:
      "アナウンス（人間が書く一言。改行で複数件、1行1件・最大5行・各100文字まで。カードに吹き出しで表示）。空行は捨てられます。更新時に省略すると既存値を保持し、null または空文字で消去します。",
  },
  iconKey: {
    type: ["string", "null"],
    description:
      "デバイスのアイコン参照 url:<URL> または iconify:<prefix>:<name>（作成時省略は未設定でカテゴリ既定アイコン、更新時省略は保持、null または空文字で消去）",
  },
  properties: propertiesSchema,
  sortOrder: sortOrderProperty,
};

export const interfaceInputProperties = {
  projectId: projectIdProperty,
  deviceId: idSchema,
  name: { type: "string" },
  kind: {
    type: "string",
    enum: [
      "physical",
      "logical",
      "bridge",
      "lag",
      "wireguard",
      "vlan",
      "tailscale",
      "vpn",
      "internet",
    ],
    description: "インターフェースの種別（既定 physical）",
  },
  networkId: { type: ["integer", "null"] },
  ip: { type: ["string", "null"] },
  mac: { type: ["string", "null"] },
  properties: propertiesSchema,
};

export const serviceInputProperties = {
  projectId: projectIdProperty,
  deviceId: {
    type: "integer",
    description:
      "所属デバイスのID（必須。サービスはデバイスに従属し、SaaSは疑似デバイス配下に置きます）。作成時に省略・null は400（interfaceId のみ指定した場合は所属デバイスをそのインターフェースから導出します）。更新時に省略すると既存の所属を保持し、null は400です。",
  },
  interfaceId: {
    type: ["integer", "null"],
    description:
      "特定インターフェースへの限定指定（任意）。指定する場合はそのインターフェースが所属デバイスのものでなければ400。更新時に省略すると既存の限定を保持し、null で限定だけを解除してデバイス従属は維持します。限定時はそのインターフェースのIPで、限定なしではデバイスの管理インターフェースのIPでURLを組み立てます。",
  },
  petname: {
    type: "string",
    description: "サービスの表示名です。必須です。",
  },
  description: { type: ["string", "null"] },
  announcement: {
    type: ["string", "null"],
    description:
      "アナウンス（人間が書く一言。改行で複数件、1行1件・最大5行・各100文字まで。タイルに吹き出しで表示）。空行は捨てられます。更新時に省略すると既存値を保持し、null または空文字で消去します。",
  },
  port: {
    type: "integer",
    description:
      "必須。scheme が none の場合も、タイルに「5432/tcp」のように表示するため指定してください。",
  },
  protocol: {
    type: "string",
    description: "tcp / udp。port とセットで必須です。",
  },
  scheme: {
    type: "string",
    description:
      "http / https / none / ssh / rdp のいずれかを文字列で指定します（null は不可）。" +
      "none は「リンクなし」で、URL を生成しない表示専用のタイルになります。" +
      "DB など接続リンクが要らないサービスには none を使ってください。" +
      "ssh は ssh://ユーザー名@IP:ポート の接続リンクを生成します（sshUsername を使います）。" +
      "rdp はタイルのクリックで .rdp ファイルをダウンロードするリモートデスクトップ接続です（sshUsername を使います）。" +
      "none の場合、serviceUrl / topPath / monitorPath は無効になるので null にしてください。" +
      "ssh / rdp の場合、topPath / monitorPath / serviceUrl は無効です。監視 URL は http / https のときだけ生成されます。",
  },
  sshUsername: {
    type: ["string", "null"],
    description:
      "scheme が ssh / rdp のときの接続ユーザー名（任意）。ssh では URL に、rdp では .rdp ファイルに入ります。空欄（null）ならクライアント側の既定ユーザーで接続します。他の scheme では無効です。",
  },
  topPath: {
    type: ["string", "null"],
    description:
      "http / https のとき、生成する URL のパス（例: /admin）。scheme が none のときは無効です。",
  },
  monitorPath: {
    type: ["string", "null"],
    description:
      "監視用 URL のパス。scheme が none のときは無効です。",
  },
  serviceUrl: {
    type: ["string", "null"],
    description:
      "http / https のときだけ有効です。指定すると、インターフェースの IP と port から生成する URL よりこちらを優先します。scheme が none のときは無効なので null にしてください。",
  },
  forwardInterfaceId: {
    type: ["integer", "null"],
    description:
      "ポートフォワードの転送元インターフェースID（任意）。forwardPort とペアで指定します（両方設定か両方 null）。設定すると URL は転送元インターフェースの IP と forwardPort で組み立てられます。serviceUrl とは同時に指定できません。同一プロジェクトのインターフェースのみ。",
  },
  forwardPort: {
    type: ["integer", "null"],
    description:
      "転送元インターフェース側のポート番号（1〜65535、任意）。forwardInterfaceId とペアで指定します。",
  },
  iconKey: { type: ["string", "null"] },
  properties: propertiesSchema,
  sortOrder: sortOrderProperty,
};

export const relationInputProperties = {
  projectId: projectIdProperty,
  fromInterfaceId: { type: ["integer", "null"] },
  toInterfaceId: { type: ["integer", "null"] },
  fromServiceId: { type: ["integer", "null"] },
  toServiceId: { type: ["integer", "null"] },
  relationName: { type: "string" },
  fromLabel: { type: "string" },
  toLabel: { type: "string" },
  properties: propertiesSchema,
};

export const relationNameInputProperties = {
  projectId: projectIdProperty,
  name: { type: "string" },
  color: { type: "string" },
  sortOrder: sortOrderProperty,
  lineStart: {
    type: "string",
    description: "始点の形: none / arrow / circle / square / diamond",
  },
  lineEnd: {
    type: "string",
    description: "終点の形: none / arrow / circle / square / diamond",
  },
};

export const projectIdFilterProperty = {
  type: "integer",
  description:
    "指定すると、そのプロジェクトに所属するものだけを返します。省略時は全プロジェクト分を返します。",
};

