import type {
  PortalApiData,
  PortalApiDevice,
  PortalApiService,
  PortalDeviceInput,
  PortalInterfaceInput,
  PortalNetworkInput,
  PortalProjectInput,
  PortalRelationInput,
  PortalRelationNameInput,
  PortalServiceInput,
  PortalSettingsInput,
} from "../src/portal/types";
import {
  deviceRelationTags,
  generateDeviceNeighborhoodText,
  generateNetworkMapText,
} from "./mapText";
import { LedgerRestClient, RestApiError } from "./restClient";

export interface McpToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    title: string;
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
}

export interface McpToolResult {
  text: string;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

type ToolArguments = Record<string, unknown>;

const readAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const createAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

const updateAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const deleteAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
};

function withAnnotations(
  title: string,
  annotations: Omit<McpToolDefinition["annotations"], "title">,
): McpToolDefinition["annotations"] {
  return { title, ...annotations };
}

function objectSchema(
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

const idSchema = {
  type: "integer",
  description: "REST API の正の整数ID",
};

const propertiesSchema = {
  type: "object",
  additionalProperties: { type: "string" },
  description:
    "任意の文字列プロパティ。更新時に指定すると全量置換し、省略すると既存値を保持します。",
};

const projectIdProperty = {
  type: "integer",
  description:
    "所属プロジェクトのID（省略時はデフォルトプロジェクト。インターフェースは省略時に所属デバイスのプロジェクト）",
};

const projectInputProperties = {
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

const sortOrderProperty = {
  type: ["integer", "null"],
  description:
    "表示順（0以上の整数、小さいほど上位。同値のときは名前順）。作成時に省略すると末尾（最大値+10）、更新時に省略すると既存値を保持します。",
};

const networkInputProperties = {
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

const deviceInputProperties = {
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
  meterEnabled: { type: "boolean" },
  description: { type: ["string", "null"] },
  announcement: {
    type: ["string", "null"],
    description:
      "アナウンス（人間が書く一言、100文字まで。カードに吹き出しで表示）。更新時に省略すると既存値を保持し、null または空文字で消去します。",
  },
  iconKey: {
    type: ["string", "null"],
    description:
      "デバイスのアイコン参照 url:<URL> または iconify:<prefix>:<name>（作成時省略は未設定でカテゴリ既定アイコン、更新時省略は保持、null または空文字で消去）",
  },
  properties: propertiesSchema,
  sortOrder: sortOrderProperty,
};

const interfaceInputProperties = {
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

const serviceInputProperties = {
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
      "アナウンス（人間が書く一言、100文字まで。タイルに吹き出しで表示）。更新時に省略すると既存値を保持し、null または空文字で消去します。",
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

const relationInputProperties = {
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

const relationNameInputProperties = {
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

const projectIdFilterProperty = {
  type: "integer",
  description:
    "指定すると、そのプロジェクトに所属するものだけを返します。省略時は全プロジェクト分を返します。",
};

function projectIdArgument(args: ToolArguments): number | undefined {
  return typeof args.projectId === "number" ? args.projectId : undefined;
}

function scopePortalDataToProject(
  data: PortalApiData,
  projectId: number | undefined,
): PortalApiData {
  if (projectId === undefined) {
    return data;
  }
  return {
    ...data,
    projects: data.projects.filter((project) => project.id === projectId),
    networks: data.networks.filter(
      (network) => network.projectId === projectId,
    ),
    devices: data.devices.filter(
      (device) => device.projectId === projectId,
    ),
    services: data.services.filter(
      (service) => service.projectId === projectId,
    ),
    relationNames: data.relationNames.filter(
      (relationName) => relationName.projectId === projectId,
    ),
    relations: data.relations.filter(
      (relation) => relation.projectId === projectId,
    ),
  };
}

function collectionTool(
  resource:
    | "networks"
    | "devices"
    | "interfaces"
    | "services"
    | "relation_names"
    | "relations",
  singular: string,
): McpToolDefinition {
  return {
    name: `list_${resource}`,
    title: `${singular}一覧`,
    description:
      `REST API から${singular}の一覧を取得します。` +
      "projectId を指定すると、そのプロジェクト分だけに絞ります。",
    inputSchema: objectSchema({ projectId: projectIdFilterProperty }),
    annotations: withAnnotations(`${singular}一覧`, readAnnotations),
  };
}

function getTool(
  resource: string,
  singular: string,
): McpToolDefinition {
  return {
    name: `get_${resource}`,
    title: `${singular}取得`,
    description:
      `REST API の一覧から ID で${singular}を取得します。` +
      "存在しない場合は REST の 404 相当エラーを返します。",
    inputSchema: objectSchema({ id: idSchema }, ["id"]),
    annotations: withAnnotations(`${singular}取得`, readAnnotations),
  };
}

function createTool(
  resource: string,
  singular: string,
  properties: Record<string, unknown>,
  required: string[],
): McpToolDefinition {
  return {
    name: `create_${resource}`,
    title: `${singular}作成`,
    description: `REST API へ${singular}を作成します。検証は REST と共有です。`,
    inputSchema: objectSchema(properties, required),
    annotations: withAnnotations(`${singular}作成`, createAnnotations),
  };
}

function updateTool(
  resource: string,
  singular: string,
  properties: Record<string, unknown>,
  required: string[],
): McpToolDefinition {
  return {
    name: `update_${resource}`,
    title: `${singular}更新`,
    description:
      `REST API の PUT で${singular}を更新します。` +
      "通常項目は完全置換ですが、properties は省略すると既存値を保持します。",
    inputSchema: objectSchema({ id: idSchema, ...properties }, [
      "id",
      ...required,
    ]),
    annotations: withAnnotations(`${singular}更新`, updateAnnotations),
  };
}

function deleteTool(
  resource: string,
  singular: string,
  description?: string,
): McpToolDefinition {
  return {
    name: `delete_${resource}`,
    title: `${singular}削除`,
    description:
      description ??
      (`REST API から${singular}を削除します。` +
        "参照中データがある場合の 409 も REST の結果をそのまま返します。"),
    inputSchema: objectSchema({ id: idSchema }, ["id"]),
    annotations: withAnnotations(`${singular}削除`, deleteAnnotations),
  };
}

type ToolHandler = (
  args: ToolArguments,
  client: LedgerRestClient,
) => Promise<McpToolResult>;

interface McpTool {
  definition: McpToolDefinition;
  handler: ToolHandler;
}

function tool(
  definition: McpToolDefinition,
  handler: ToolHandler,
): McpTool {
  return { definition, handler };
}

function listHandler(
  fetch: (client: LedgerRestClient) => Promise<unknown>,
): ToolHandler {
  return async (_args, client) => jsonResult(await fetch(client));
}

function collectionHandler(
  fetch: (client: LedgerRestClient) => Promise<unknown[]>,
): ToolHandler {
  return async (args, client) => {
    const items = await fetch(client);
    const projectId = projectIdArgument(args);
    if (projectId === undefined) {
      return jsonResult(items);
    }
    return jsonResult(
      items.filter(
        (item) =>
          (item as { projectId?: number }).projectId === projectId,
      ),
    );
  };
}

function getHandler(
  fetch: (
    client: LedgerRestClient,
    id: number,
  ) => Promise<unknown>,
  kind: string,
): ToolHandler {
  return async (args, client) => {
    const id = numberArgument(args, "id");
    const value = await fetch(client, id);
    if (!value) {
      throw missingEntity(kind, id);
    }
    return jsonResult(value);
  };
}

function createHandler<T>(
  create: (
    client: LedgerRestClient,
    body: T,
  ) => Promise<unknown>,
  body: (args: ToolArguments) => T,
): ToolHandler {
  return async (args, client) =>
    jsonResult(await create(client, body(args)));
}

function updateHandler<T>(
  update: (
    client: LedgerRestClient,
    id: number,
    body: T,
  ) => Promise<unknown>,
  body: (args: ToolArguments) => T,
): ToolHandler {
  return async (args, client) => {
    const id = numberArgument(args, "id");
    return jsonResult(await update(client, id, body(args)));
  };
}

function deleteHandler(
  remove: (
    client: LedgerRestClient,
    id: number,
  ) => Promise<unknown>,
): ToolHandler {
  return async (args, client) =>
    jsonResult(await remove(client, numberArgument(args, "id")));
}

const TOOLS: McpTool[] = [
  tool(
    {
      name: "get_network_map",
      title: "ネットワーク地図",
      description:
        "ネットワーク→デバイス→サービスの階層、置換済み方向ラベル・" +
        "関係名・色を含む" +
        "関係一覧を構造化テキストで返します。deviceId を指定すると、その" +
        "デバイスから depth 段の関係トラバースと近傍ビューも含めます。" +
        "projectId を指定すると、そのプロジェクトの地図だけを返します。",
      inputSchema: objectSchema({
        deviceId: idSchema,
        depth: {
          type: "integer",
          minimum: 0,
          default: 1,
          description: "近傍トラバースの深さ。0 は起点のみ。",
        },
        projectId: projectIdFilterProperty,
      }),
      annotations: withAnnotations("ネットワーク地図", readAnnotations),
    },
    async (args, client) => {
      const data = scopePortalDataToProject(
        await client.getPortalData(),
        projectIdArgument(args),
      );
      const focus =
        typeof args.deviceId === "number"
          ? {
              deviceId: args.deviceId,
              depth: normalizedDepth(args, 0, 1),
            }
          : undefined;
      return {
        text: generateNetworkMapText(data, focus),
        structuredContent: {
          focusDeviceId: focus?.deviceId ?? null,
          depth: focus?.depth ?? null,
          networks: data.networks.length,
          devices: data.devices.length,
          services: data.services.length,
          relationNames: data.relationNames.length,
          relations: data.relations.length,
        },
      };
    },
  ),
  tool(
    {
      name: "get_device_neighborhood",
      title: "デバイス近傍",
      description:
        "指定デバイスを起点に、関係を双方向へ depth 段たどり、" +
        "関連デバイス・サービス・置換済み関係ラベル・関係名・色を返します。",
      inputSchema: objectSchema(
        {
          deviceId: idSchema,
          depth: { type: "integer", minimum: 0, default: 1 },
        },
        ["deviceId"],
      ),
      annotations: withAnnotations("デバイス近傍", readAnnotations),
    },
    async (args, client) => {
      const data = await client.getPortalData();
      const deviceId = numberArgument(args, "deviceId");
      if (!data.devices.some((device) => device.id === deviceId)) {
        throw missingEntity("devices", deviceId);
      }
      const depth = normalizedDepth(args, 0, 1);
      return {
        text: generateDeviceNeighborhoodText(data, deviceId, depth),
        structuredContent: { deviceId, depth },
      };
    },
  ),
  tool(
    {
      name: "search_devices",
      title: "デバイス検索",
      description:
        "ホスト名・ペットネーム・カテゴリ・メモ・IP・所属ラベル・" +
        "ネットワーク名・関係タグ・プロパティのキーと値を対象に" +
        "デバイスを検索します。",
      inputSchema: objectSchema(
        {
          query: { type: "string" },
          limit: { type: "integer", minimum: 1, default: 50 },
          projectId: projectIdFilterProperty,
        },
        ["query"],
      ),
      annotations: withAnnotations("デバイス検索", readAnnotations),
    },
    async (args, client) => {
      const data = scopePortalDataToProject(
        await client.getPortalData(),
        projectIdArgument(args),
      );
      const results = searchDeviceResults(
        data,
        queryText(args),
        normalizedLimit(args),
      );
      return jsonResult(
        { count: results.length, devices: results },
        { count: results.length, devices: results },
      );
    },
  ),
  tool(
    {
      name: "search_services",
      title: "サービス検索",
      description:
        "サブドメイン・ペットネーム・説明・URL・アイコン・所有デバイス・" +
        "ネットワーク・関係タグ・プロパティのキーと値を対象に" +
        "サービスを検索します。",
      inputSchema: objectSchema(
        {
          query: { type: "string" },
          limit: { type: "integer", minimum: 1, default: 50 },
          projectId: projectIdFilterProperty,
        },
        ["query"],
      ),
      annotations: withAnnotations("サービス検索", readAnnotations),
    },
    async (args, client) => {
      const data = scopePortalDataToProject(
        await client.getPortalData(),
        projectIdArgument(args),
      );
      const results = searchServiceResults(
        data,
        queryText(args),
        normalizedLimit(args),
      );
      return jsonResult(
        { count: results.length, services: results },
        { count: results.length, services: results },
      );
    },
  ),
  tool(
    {
      name: "resolve_service_url",
      title: "サービスURL解決",
      description:
        "REST API が台帳規則で組み立てた完全なサービスURLを返します。" +
        "monitor=true の場合は監視URLを返します。",
      inputSchema: objectSchema(
        {
          serviceId: idSchema,
          monitor: { type: "boolean", default: false },
        },
        ["serviceId"],
      ),
      annotations: withAnnotations("サービスURL解決", readAnnotations),
    },
    async (args, client) => {
      const serviceId = numberArgument(args, "serviceId");
      const service = await client.getService(serviceId);
      if (!service) {
        throw missingEntity("services", serviceId);
      }
      const monitor = booleanArgument(args, "monitor", false);
      const url = monitor ? service.monitorUrl : service.url;
      const result = {
        serviceId,
        petname: service.petname,
        kind: monitor ? "monitor" : "service",
        url,
      };
      return jsonResult(result, result);
    },
  ),
  tool(
    {
      name: "update_settings",
      title: "ouchi設定更新",
      description:
        "ouchi（この台帳インスタンス）自体の設定を更新します。" +
        "title は省略すると現在の値を保持し、properties（ouchiのメモ）は" +
        "指定すると全量置換、省略すると既存値を保持します。",
      inputSchema: objectSchema({
        title: { type: "string" },
        properties: propertiesSchema,
      }),
      annotations: withAnnotations("ouchi設定更新", updateAnnotations),
    },
    async (args, client) => {
      const current = await client.getSettings();
      const title =
        typeof args.title === "string" ? args.title : current.title;
      return jsonResult(
        await client.updateSettings({
          title,
          ...(Object.hasOwn(args, "properties")
            ? {
                properties:
                  args.properties as PortalSettingsInput["properties"],
              }
            : {}),
        }),
      );
    },
  ),
  tool(
    {
      name: "reorder_networks",
      title: "ネットワーク並び替え",
      description:
        "ネットワークの表示順を、ID の配列で指定した順に並び替えます。" +
        "全ネットワークの ID をちょうど一度ずつ含めてください。",
      inputSchema: objectSchema(
        {
          ids: {
            type: "array",
            items: { type: "integer" },
            description: "表示順に並べたネットワークIDの配列。",
          },
        },
        ["ids"],
      ),
      annotations: withAnnotations("ネットワーク並び替え", updateAnnotations),
    },
    async (args, client) => {
      const ids = args.ids;
      if (
        !Array.isArray(ids) ||
        !ids.every((id) => typeof id === "number" && Number.isInteger(id))
      ) {
        throw new Error("idsにはネットワークIDの配列を指定してください");
      }
      return jsonResult(await client.reorderNetworks(ids as number[]));
    },
  ),
  tool(
    {
      name: "list_projects",
      title: "プロジェクト一覧",
      description:
        "REST API からプロジェクトの一覧を取得します。" +
        "各台帳エンティティは projectId でいずれかのプロジェクトに所属します。",
      inputSchema: objectSchema({}),
      annotations: withAnnotations("プロジェクト一覧", readAnnotations),
    },
    listHandler((client) => client.listProjects()),
  ),
  tool(
    getTool("project", "プロジェクト"),
    getHandler((client, id) => client.getProject(id), "projects"),
  ),
  tool(
    createTool("project", "プロジェクト", projectInputProperties, ["name"]),
    createHandler((client, body) => client.createProject(body), projectBody),
  ),
  tool(
    updateTool("project", "プロジェクト", projectInputProperties, ["name"]),
    updateHandler(
      (client, id, body) => client.updateProject(id, body),
      projectBody,
    ),
  ),
  tool(
    collectionTool("networks", "ネットワーク"),
    collectionHandler((client) => client.listNetworks()),
  ),
  tool(
    getTool("network", "ネットワーク"),
    getHandler((client, id) => client.getNetwork(id), "networks"),
  ),
  tool(
    createTool(
      "network",
      "ネットワーク",
      networkInputProperties,
      ["name", "accent"],
    ),
    createHandler((client, body) => client.createNetwork(body), networkBody),
  ),
  tool(
    updateTool(
      "network",
      "ネットワーク",
      networkInputProperties,
      ["name", "cidr", "accent", "description", "sortOrder"],
    ),
    updateHandler((client, id, body) => client.updateNetwork(id, body), networkBody),
  ),
  tool(
    deleteTool("network", "ネットワーク"),
    deleteHandler((client, id) => client.deleteNetwork(id)),
  ),
  tool(
    collectionTool("devices", "デバイス"),
    collectionHandler((client) => client.listDevices()),
  ),
  tool(
    getTool("device", "デバイス"),
    getHandler((client, id) => client.getDevice(id), "devices"),
  ),
  tool(
    createTool(
      "device",
      "デバイス",
      deviceInputProperties,
      ["hostname", "category", "meterEnabled"],
    ),
    createHandler((client, body) => client.createDevice(body), deviceBody),
  ),
  tool(
    updateTool(
      "device",
      "デバイス",
      deviceInputProperties,
      [
        "hostname",
        "petname",
        "category",
        "sshUser",
        "sshPort",
        "jumpDeviceId",
        "adminForwardInterfaceId",
        "adminForwardPort",
        "meterEnabled",
        "description",
        "sortOrder",
      ],
    ),
    updateHandler((client, id, body) => client.updateDevice(id, body), deviceBody),
  ),
  tool(
    deleteTool(
      "device",
      "デバイス",
      "REST API からデバイスを削除します。インターフェースやサービス、" +
        "関係が紐づいている場合は削除できません（409）。先にそちらを" +
        "削除してください。",
    ),
    deleteHandler((client, id) => client.deleteDevice(id)),
  ),
  tool(
    collectionTool("interfaces", "インターフェース"),
    collectionHandler((client) => client.listInterfaces()),
  ),
  tool(
    getTool("interface", "インターフェース"),
    getHandler((client, id) => client.getInterface(id), "interfaces"),
  ),
  tool(
    createTool(
      "interface",
      "インターフェース",
      interfaceInputProperties,
      ["deviceId", "name"],
    ),
    createHandler((client, body) => client.createInterface(body), interfaceBody),
  ),
  tool(
    updateTool(
      "interface",
      "インターフェース",
      interfaceInputProperties,
      ["deviceId", "name"],
    ),
    updateHandler((client, id, body) => client.updateInterface(id, body), interfaceBody),
  ),
  tool(
    deleteTool("interface", "インターフェース"),
    deleteHandler((client, id) => client.deleteInterface(id)),
  ),
  tool(
    collectionTool("services", "サービス"),
    collectionHandler((client) => client.listServices()),
  ),
  tool(
    getTool("service", "サービス"),
    getHandler((client, id) => client.getService(id), "services"),
  ),
  tool(
    createTool(
      "service",
      "サービス",
      serviceInputProperties,
      ["deviceId", "petname", "port", "protocol", "scheme"],
    ),
    createHandler((client, body) => client.createService(body), serviceBody),
  ),
  tool(
    updateTool(
      "service",
      "サービス",
      serviceInputProperties,
      [
        "petname",
        "description",
        "port",
        "protocol",
        "scheme",
        "topPath",
        "monitorPath",
        "serviceUrl",
        "sshUsername",
        "forwardInterfaceId",
        "forwardPort",
        "iconKey",
        "sortOrder",
      ],
    ),
    updateHandler((client, id, body) => client.updateService(id, body), serviceBody),
  ),
  tool(
    deleteTool("service", "サービス"),
    deleteHandler((client, id) => client.deleteService(id)),
  ),
  tool(
    collectionTool("relation_names", "関係名"),
    collectionHandler((client) => client.listRelationNames()),
  ),
  tool(
    getTool("relation_name", "関係名"),
    getHandler((client, id) => client.getRelationName(id), "relation-names"),
  ),
  tool(
    createTool(
      "relation_name",
      "関係名",
      relationNameInputProperties,
      ["name", "color"],
    ),
    createHandler((client, body) => client.createRelationName(body), relationNameBody),
  ),
  tool(
    updateTool(
      "relation_name",
      "関係名",
      relationNameInputProperties,
      ["name", "color", "sortOrder"],
    ),
    updateHandler((client, id, body) => client.updateRelationName(id, body), relationNameBody),
  ),
  tool(
    deleteTool("relation_name", "関係名"),
    deleteHandler((client, id) => client.deleteRelationName(id)),
  ),
  tool(
    collectionTool("relations", "関係"),
    collectionHandler((client) => client.listRelations()),
  ),
  tool(
    getTool("relation", "関係"),
    getHandler((client, id) => client.getRelation(id), "relations"),
  ),
  tool(
    {
      name: "get_device_relations",
      title: "デバイス関係トラバース",
      description:
        "REST API の関係トラバースを使い、指定デバイスに直接つながる" +
        "関係名・方向ラベル・色・関連デバイスを返します。",
      inputSchema: objectSchema(
        {
          deviceId: idSchema,
          depth: { type: "integer", minimum: 1, default: 1 },
        },
        ["deviceId"],
      ),
      annotations: withAnnotations(
        "デバイス関係トラバース",
        readAnnotations,
      ),
    },
    async (args, client) => {
      const deviceId = numberArgument(args, "deviceId");
      const depth = normalizedDepth(args, 1, 1);
      return jsonResult(
        await client.traverseDeviceRelations(deviceId, depth),
      );
    },
  ),
  tool(
    createTool(
      "relation",
      "関係",
      relationInputProperties,
      ["relationName"],
    ),
    createHandler((client, body) => client.createRelation(body), relationBody),
  ),
  tool(
    updateTool(
      "relation",
      "関係",
      relationInputProperties,
      ["relationName"],
    ),
    updateHandler((client, id, body) => client.updateRelation(id, body), relationBody),
  ),
  tool(
    deleteTool("relation", "関係"),
    deleteHandler((client, id) => client.deleteRelation(id)),
  ),
  tool(
    {
      name: "export_ledger_yaml",
      title: "YAMLエクスポート",
      description:
        "REST API から1プロジェクト分の台帳 YAML（ouchi-ledger/21）を取得します。" +
        "YAML はプロジェクト単位で独立しており、project_id の指定が必須です（2026-12-08 API是正: 省略時の暗黙デフォルトを廃止）。",
      inputSchema: objectSchema(
        {
          project_id: {
            type: "integer",
            description: "エクスポートするプロジェクトのID（必須）",
          },
        },
        ["project_id"],
      ),
      annotations: withAnnotations("YAMLエクスポート", readAnnotations),
    },
    async (args, client) => {
      if (typeof args.project_id !== "number") {
        throw new Error("project_id は必須です");
      }
      const yaml = await client.exportYaml(args.project_id);
      return { text: yaml };
    },
  ),
  tool(
    {
      name: "import_ledger_yaml",
      title: "YAMLインポート",
      description:
        "REST API のプロジェクト単位インポートへ YAML を送ります。" +
        "ドキュメントが指すプロジェクトだけを置き換え、他のプロジェクトには触りません。" +
        "旧形式（ouchi-ledger/15 以前）はプロジェクトごとに分割して取り込みます。" +
        "全件の形式・参照・自然キー・関係名を REST 側で検証します。",
      inputSchema: objectSchema({ yaml: { type: "string" } }, ["yaml"]),
      annotations: withAnnotations("YAMLインポート", {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      }),
    },
    async (args, client) => {
      const result = await client.importYaml(stringArgument(args, "yaml"));
      return jsonResult(result, result);
    },
  ),
  tool(
    {
      name: "set_plugin_property",
      title: "レジストリ設定",
      description:
        "台帳エンティティにレジストリを書きます。レジストリは通常の作成・更新では変更できず、" +
        "ポータルでは表示のみのメモで、プラグインが「自分のもの」という印に使います。" +
        "同名のユーザーメモがある場合はレジストリへ昇格します。" +
        "entity_type は projects / networks / devices / interfaces / services / relations のいずれかです。",
      inputSchema: objectSchema(
        {
          entity_type: {
            type: "string",
            enum: [
              "projects",
              "networks",
              "devices",
              "interfaces",
              "services",
              "relations",
            ],
            description: "対象エンティティの種別",
          },
          entity_id: { type: "integer", description: "対象エンティティのID" },
          key: { type: "string", description: "メモのキー" },
          value: { type: "string", description: "メモの値（文字列、複数行可）" },
        },
        ["entity_type", "entity_id", "key", "value"],
      ),
      annotations: withAnnotations("レジストリ設定", updateAnnotations),
    },
    async (args, client) => {
      const result = await client.setPluginProperty(
        stringArgument(args, "entity_type"),
        numberArgument(args, "entity_id"),
        stringArgument(args, "key"),
        stringArgument(args, "value"),
      );
      return jsonResult(result, result);
    },
  ),
  tool(
    {
      name: "delete_plugin_property",
      title: "レジストリ削除",
      description:
        "台帳エンティティのレジストリを消します。印が消えたエンティティは、" +
        "付けたプラグインから見て「自分のもの」ではなくなります。" +
        "レジストリでないキーを指定するとエラーになります。",
      inputSchema: objectSchema(
        {
          entity_type: {
            type: "string",
            enum: [
              "projects",
              "networks",
              "devices",
              "interfaces",
              "services",
              "relations",
            ],
            description: "対象エンティティの種別",
          },
          entity_id: { type: "integer", description: "対象エンティティのID" },
          key: { type: "string", description: "メモのキー" },
        },
        ["entity_type", "entity_id", "key"],
      ),
      annotations: withAnnotations("レジストリ削除", deleteAnnotations),
    },
    async (args, client) => {
      const result = await client.deletePluginProperty(
        stringArgument(args, "entity_type"),
        numberArgument(args, "entity_id"),
        stringArgument(args, "key"),
      );
      return jsonResult(result, result);
    },
  )
];

export const TOOL_DEFINITIONS: McpToolDefinition[] = TOOLS.map(
  (entry) => entry.definition,
);


// データ本体は structuredContent だけで返し、text は要約のみにする。
// 両方へ同じ JSON を載せると、AI が同じ内容を二重に読むため。
function summarizeResult(value: unknown): string {
  if (Array.isArray(value)) {
    return `結果: ${value.length}件`;
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.count === "number") {
      return `結果: ${record.count}件`;
    }
    const label = [
      record.hostname,
      record.name,
      record.petname,
      record.title,
    ].find((candidate) => typeof candidate === "string");
    const id =
      typeof record.id === "number" ? ` (id: ${record.id})` : "";
    return label ? `結果: ${label}${id}` : "結果: 完了";
  }
  return `結果: ${String(value)}`;
}

function jsonResult(
  value: unknown,
  structuredContent?: Record<string, unknown>,
): McpToolResult {
  return {
    text: summarizeResult(value),
    structuredContent: structuredContent ?? { result: value },
  };
}

function numberArgument(args: ToolArguments, key: string): number {
  return args[key] as number;
}

function stringArgument(args: ToolArguments, key: string): string {
  return args[key] as string;
}

function booleanArgument(
  args: ToolArguments,
  key: string,
  fallback: boolean,
): boolean {
  return typeof args[key] === "boolean" ? args[key] : fallback;
}

function normalizedLimit(args: ToolArguments): number {
  const value = args.limit;
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(Math.max(Math.floor(value), 1), 500)
    : 50;
}

function normalizedDepth(
  args: ToolArguments,
  minimum: 0 | 1,
  fallback: number,
): number {
  const value = args.depth;
  return typeof value === "number" && Number.isInteger(value) && value >= minimum
    ? value
    : fallback;
}

function queryText(args: ToolArguments): string {
  const query = args.query;
  return typeof query === "string" ? query.trim().toLowerCase() : "";
}

function missingEntity(
  kind: string,
  id: number,
): RestApiError {
  return new RestApiError(
    `/api/${kind}/${id}`,
    404,
    { error: `${kind} ID ${id} が見つかりません` },
  );
}

function interfaceContext(data: PortalApiData): {
  interfaceById: Map<
    number,
    PortalApiData["devices"][number]["interfaces"][number]
  >;
  deviceById: Map<number, PortalApiDevice>;
  networkNameById: Map<number, string>;
} {
  return {
    interfaceById: new Map(
      data.devices.flatMap((device) =>
        device.interfaces.map((iface) => [iface.id, iface]),
      ),
    ),
    deviceById: new Map(data.devices.map((device) => [device.id, device])),
    networkNameById: new Map(
      data.networks.map((network) => [network.id, network.name]),
    ),
  };
}

function searchDeviceResults(
  data: PortalApiData,
  query: string,
  limit: number,
): Array<Record<string, unknown>> {
  const { networkNameById } = interfaceContext(data);
  return data.devices
    .map((device) => {
      const tags = deviceRelationTags(data.relations, device.id);
      const searchable = [
        device.hostname,
        device.petname ?? "",
        device.category,
        device.description ?? "",
        ...device.interfaces.flatMap((iface) => [
          iface.name,
          iface.ip ?? "",
          iface.mac ?? "",
          (iface.networkId !== null
            ? networkNameById.get(iface.networkId)
            : undefined) ?? "",
        ]),
        ...Object.entries(device.properties ?? {}).flat(),
        ...tags,
      ]
        .join("\n")
        .toLowerCase();
      return {
        device,
        tags,
        matches: query === "" || searchable.includes(query),
      };
    })
    .filter((item) => item.matches)
    .slice(0, limit)
    .map(({ device, tags }) => ({
      ...device,
      networkInterfaces: device.interfaces.map((iface) => ({
        ...iface,
        networkName:
          iface.networkId !== null
            ? (networkNameById.get(iface.networkId) ??
              String(iface.networkId))
            : null,
      })),
      relationTags: tags,
    }));
}

function serviceOwner(
  service: PortalApiService,
  data: PortalApiData,
): {
  interface?: PortalApiData["devices"][number]["interfaces"][number];
  device?: PortalApiDevice;
  networkName?: string;
} {
  const context = interfaceContext(data);
  const iface =
    service.interfaceId === null
      ? undefined
      : context.interfaceById.get(service.interfaceId);
  const device = context.deviceById.get(service.deviceId);
  const networkIface =
    iface ??
    (device?.managementInterfaceId != null
      ? context.interfaceById.get(device.managementInterfaceId)
      : undefined);
  return {
    interface: iface,
    device,
    networkName:
      networkIface && networkIface.networkId !== null
        ? context.networkNameById.get(networkIface.networkId)
        : undefined,
  };
}

function searchServiceResults(
  data: PortalApiData,
  query: string,
  limit: number,
): Array<Record<string, unknown>> {
  return data.services
    .map((service) => {
      const owner = serviceOwner(service, data);
      const tags = owner.device
        ? deviceRelationTags(data.relations, owner.device.id)
        : [];
      const searchable = [
        service.petname,
        service.description ?? "",
        service.url ?? "",
        service.monitorUrl ?? "",
        service.iconKey ?? "",
        owner.device?.hostname ?? "",
        owner.device?.petname ?? "",
        owner.networkName ?? "",
        ...Object.entries(service.properties ?? {}).flat(),
        ...tags,
      ]
        .join("\n")
        .toLowerCase();
      return {
        service,
        owner,
        tags,
        matches: query === "" || searchable.includes(query),
      };
    })
    .filter((item) => item.matches)
    .slice(0, limit)
    .map(({ service, owner, tags }) => ({
      ...service,
      device: owner.device
        ? {
            id: owner.device.id,
            hostname: owner.device.hostname,
            petname: owner.device.petname,
            category: owner.device.category,
          }
        : null,
      interface: owner.interface ?? null,
      networkName: owner.networkName ?? null,
      relationTags: tags,
    }));
}

function projectIdField(args: ToolArguments): { projectId?: number } {
  return Object.hasOwn(args, "projectId")
    ? { projectId: args.projectId as number }
    : {};
}

function projectBody(args: ToolArguments): PortalProjectInput {
  return {
    name: stringArgument(args, "name"),
    ...(Object.hasOwn(args, "title")
      ? { title: args.title as string }
      : {}),
    ...(Object.hasOwn(args, "properties")
      ? {
          properties: args.properties as PortalProjectInput["properties"],
        }
      : {}),
  };
}

function networkBody(args: ToolArguments): PortalNetworkInput {
  return {
    ...projectIdField(args),
    name: stringArgument(args, "name"),
    ...(Object.hasOwn(args, "iconKey")
      ? { iconKey: args.iconKey as PortalNetworkInput["iconKey"] }
      : {}),
    cidr: args.cidr as string | null | undefined,
    accent: stringArgument(args, "accent"),
    description: args.description as string | null | undefined,
    sortOrder: args.sortOrder as number | undefined,
    ...(Object.hasOwn(args, "properties")
      ? {
          properties:
            args.properties as PortalNetworkInput["properties"],
        }
      : {}),
  };
}

function deviceBody(args: ToolArguments): PortalDeviceInput {
  return {
    ...projectIdField(args),
    hostname: stringArgument(args, "hostname"),
    petname: args.petname as string | null | undefined,
    category:
      args.category as PortalDeviceInput["category"],
    sshUser: args.sshUser as string | null | undefined,
    sshPort: args.sshPort as number | null | undefined,
    ...(Object.hasOwn(args, "jumpDeviceId")
      ? { jumpDeviceId: args.jumpDeviceId as number | null }
      : {}),
    ...(Object.hasOwn(args, "adminForwardInterfaceId")
      ? {
          adminForwardInterfaceId: args.adminForwardInterfaceId as
            | number
            | null,
        }
      : {}),
    ...(Object.hasOwn(args, "adminForwardPort")
      ? { adminForwardPort: args.adminForwardPort as number | null }
      : {}),
    meterEnabled: args.meterEnabled as boolean,
    description: args.description as string | null | undefined,
    ...(Object.hasOwn(args, "announcement")
      ? { announcement: args.announcement as string | null }
      : {}),
    ...(Object.hasOwn(args, "iconKey")
      ? { iconKey: args.iconKey as PortalDeviceInput["iconKey"] }
      : {}),
    sortOrder: args.sortOrder as number | undefined,
    ...(Object.hasOwn(args, "properties")
      ? {
          properties:
            args.properties as PortalDeviceInput["properties"],
        }
      : {}),
  };
}

function interfaceBody(args: ToolArguments): PortalInterfaceInput {
  return {
    ...projectIdField(args),
    deviceId: numberArgument(args, "deviceId"),
    name: stringArgument(args, "name"),
    ...(Object.hasOwn(args, "kind")
      ? { kind: args.kind as PortalInterfaceInput["kind"] }
      : {}),
    networkId:
      typeof args.networkId === "number" ? args.networkId : null,
    ip: args.ip as string | null | undefined,
    mac: args.mac as string | null | undefined,
    ...(Object.hasOwn(args, "properties")
      ? {
          properties:
            args.properties as PortalInterfaceInput["properties"],
        }
      : {}),
  };
}

function serviceBody(args: ToolArguments): PortalServiceInput {
  return {
    ...projectIdField(args),
    ...(Object.hasOwn(args, "deviceId")
      ? { deviceId: args.deviceId as number }
      : {}),
    ...(Object.hasOwn(args, "interfaceId")
      ? { interfaceId: args.interfaceId as number | null }
      : {}),
    petname: stringArgument(args, "petname"),
    description: args.description as string | null | undefined,
    ...(Object.hasOwn(args, "announcement")
      ? { announcement: args.announcement as string | null }
      : {}),
    port: numberArgument(args, "port"),
    protocol: args.protocol as PortalServiceInput["protocol"],
    scheme: args.scheme as PortalServiceInput["scheme"],
    topPath: args.topPath as string | null | undefined,
    monitorPath: args.monitorPath as string | null | undefined,
    serviceUrl: args.serviceUrl as string | null | undefined,
    sshUsername: args.sshUsername as string | null | undefined,
    ...(Object.hasOwn(args, "forwardInterfaceId")
      ? {
          forwardInterfaceId: args.forwardInterfaceId as
            | number
            | null,
        }
      : {}),
    ...(Object.hasOwn(args, "forwardPort")
      ? { forwardPort: args.forwardPort as number | null }
      : {}),
    iconKey:
      args.iconKey as PortalServiceInput["iconKey"],
    ...(Object.hasOwn(args, "properties")
      ? {
          properties:
            args.properties as PortalServiceInput["properties"],
        }
      : {}),
    sortOrder: args.sortOrder as number | undefined,
  };
}

function relationBody(args: ToolArguments): PortalRelationInput {
  const endpoint = (
    interfaceKey: string,
    serviceKey: string,
  ): Record<string, number | null> => {
    const interfaceId = args[interfaceKey];
    const serviceId = args[serviceKey];
    return {
      [interfaceKey]:
        typeof interfaceId === "number" ? interfaceId : null,
      [serviceKey]: typeof serviceId === "number" ? serviceId : null,
    };
  };
  return {
    ...projectIdField(args),
    ...endpoint("fromInterfaceId", "fromServiceId"),
    ...endpoint("toInterfaceId", "toServiceId"),
    relationName: stringArgument(args, "relationName"),
    fromLabel:
      args.fromLabel as string | undefined,
    toLabel:
      args.toLabel as string | undefined,
    ...(Object.hasOwn(args, "properties")
      ? {
          properties:
            args.properties as PortalRelationInput["properties"],
        }
      : {}),
  };
}

function relationNameBody(args: ToolArguments): PortalRelationNameInput {
  return {
    ...projectIdField(args),
    name: stringArgument(args, "name"),
    color: stringArgument(args, "color"),
    lineStart: args.lineStart as PortalRelationNameInput["lineStart"],
    lineEnd: args.lineEnd as PortalRelationNameInput["lineEnd"],
    sortOrder: args.sortOrder as number | undefined,
  };
}

const TOOL_HANDLERS = new Map(
  TOOLS.map((entry) => [entry.definition.name, entry.handler]),
);

export async function callTool(
  name: string,
  args: ToolArguments,
  client: LedgerRestClient,
): Promise<McpToolResult> {
  const handler = TOOL_HANDLERS.get(name);
  if (!handler) {
    throw new Error(`未知のMCPツールです: ${name}`);
  }
  return handler(args, client);
}
