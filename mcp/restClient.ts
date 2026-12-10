import type {
  PortalApiData,
  PortalApiDevice,
  PortalApiInterface,
  PortalApiNetwork,
  PortalApiProject,
  PortalApiRelation,
  PortalApiService,
  PortalDeviceInput,
  PortalInterfaceInput,
  PortalNetworkInput,
  PortalProjectInput,
  PortalRelationInput,
  PortalRelationNameInput,
  PortalServiceInput,
  PortalSettings,
  PortalSettingsInput,
} from "../src/portal/types";

export type FetchImplementation = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export class RestApiError extends Error {
  readonly status: number;
  readonly body: unknown;
  readonly path: string;

  constructor(path: string, status: number, body: unknown) {
    super(`REST API ${status}: ${path}`);
    this.name = "RestApiError";
    this.path = path;
    this.status = status;
    this.body = body;
  }
}

async function responseBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text === "") {
    return null;
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (
    contentType.includes("application/json") ||
    contentType.includes("+json")
  ) {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  }
  return text;
}

function withoutTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

export class LedgerRestClient {
  readonly baseUrl: string;
  readonly fetchImpl: FetchImplementation;

  constructor(
    baseUrl: string,
    fetchImpl: FetchImplementation = globalThis.fetch,
  ) {
    this.baseUrl = withoutTrailingSlash(baseUrl);
    this.fetchImpl = fetchImpl;
  }

  private async request<T>(
    path: string,
    init?: RequestInit,
  ): Promise<T> {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        Accept: "application/json, application/yaml, text/yaml",
        ...init?.headers,
      },
    });
    const body = await responseBody(response);
    if (!response.ok) {
      throw new RestApiError(path, response.status, body);
    }
    return body as T;
  }

  private async write<T>(
    method: "POST" | "PUT",
    path: string,
    body: unknown,
  ): Promise<T> {
    return this.request<T>(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  getPortalData(): Promise<PortalApiData> {
    return this.request<PortalApiData>("/api/portal");
  }

  listProjects(): Promise<PortalApiProject[]> {
    return this.request<PortalApiProject[]>("/api/projects");
  }

  async getProject(id: number): Promise<PortalApiProject | undefined> {
    return (await this.listProjects()).find((project) => project.id === id);
  }

  createProject(input: PortalProjectInput): Promise<PortalApiProject> {
    return this.write("POST", "/api/projects", input);
  }

  updateProject(
    id: number,
    input: PortalProjectInput,
  ): Promise<PortalApiProject> {
    return this.write("PUT", `/api/projects/${id}`, input);
  }

  getSettings(): Promise<PortalSettings> {
    return this.request<PortalSettings>("/api/settings");
  }

  updateSettings(input: PortalSettingsInput): Promise<PortalSettings> {
    return this.write("PUT", "/api/settings", input);
  }

  reorderNetworks(ids: number[]): Promise<PortalApiNetwork[]> {
    return this.write("PUT", "/api/networks/order", { ids });
  }

  listNetworks(): Promise<PortalApiNetwork[]> {
    return this.request<PortalApiNetwork[]>("/api/networks");
  }

  async getNetwork(id: number): Promise<PortalApiNetwork | undefined> {
    return (await this.listNetworks()).find((network) => network.id === id);
  }

  createNetwork(input: PortalNetworkInput): Promise<PortalApiNetwork> {
    return this.write("POST", "/api/networks", input);
  }

  updateNetwork(
    id: number,
    input: PortalNetworkInput,
  ): Promise<PortalApiNetwork> {
    return this.write("PUT", `/api/networks/${id}`, input);
  }

  deleteNetwork(id: number): Promise<{ ok: true }> {
    return this.request(`/api/networks/${id}`, { method: "DELETE" });
  }

  listDevices(): Promise<PortalApiDevice[]> {
    return this.request<PortalApiDevice[]>("/api/devices");
  }

  async getDevice(id: number): Promise<PortalApiDevice | undefined> {
    return (await this.listDevices()).find((device) => device.id === id);
  }

  createDevice(input: PortalDeviceInput): Promise<PortalApiDevice> {
    return this.write("POST", "/api/devices", input);
  }

  updateDevice(
    id: number,
    input: PortalDeviceInput,
  ): Promise<PortalApiDevice> {
    return this.write("PUT", `/api/devices/${id}`, input);
  }

  deleteDevice(id: number): Promise<{ ok: true }> {
    return this.request(`/api/devices/${id}`, { method: "DELETE" });
  }

  listInterfaces(): Promise<PortalApiInterface[]> {
    return this.request<PortalApiInterface[]>("/api/interfaces");
  }

  async getInterface(
    id: number,
  ): Promise<PortalApiInterface | undefined> {
    return (await this.listInterfaces()).find(
      (iface) => iface.id === id,
    );
  }

  createInterface(
    input: PortalInterfaceInput,
  ): Promise<PortalApiInterface> {
    return this.write("POST", "/api/interfaces", input);
  }

  updateInterface(
    id: number,
    input: PortalInterfaceInput,
  ): Promise<PortalApiInterface> {
    return this.write("PUT", `/api/interfaces/${id}`, input);
  }

  deleteInterface(id: number): Promise<{ ok: true }> {
    return this.request(`/api/interfaces/${id}`, { method: "DELETE" });
  }

  listServices(): Promise<PortalApiService[]> {
    return this.request<PortalApiService[]>("/api/services");
  }

  async getService(id: number): Promise<PortalApiService | undefined> {
    return (await this.listServices()).find((service) => service.id === id);
  }

  createService(input: PortalServiceInput): Promise<PortalApiService> {
    return this.write("POST", "/api/services", input);
  }

  updateService(
    id: number,
    input: PortalServiceInput,
  ): Promise<PortalApiService> {
    return this.write("PUT", `/api/services/${id}`, input);
  }

  deleteService(id: number): Promise<{ ok: true }> {
    return this.request(`/api/services/${id}`, { method: "DELETE" });
  }

  listRelations(): Promise<PortalApiRelation[]> {
    return this.request<PortalApiRelation[]>("/api/relations");
  }

  async getRelation(id: number): Promise<PortalApiRelation | undefined> {
    return (await this.listRelations()).find(
      (relation) => relation.id === id,
    );
  }

  createRelation(input: PortalRelationInput): Promise<PortalApiRelation> {
    return this.write("POST", "/api/relations", input);
  }

  updateRelation(
    id: number,
    input: PortalRelationInput,
  ): Promise<PortalApiRelation> {
    return this.write("PUT", `/api/relations/${id}`, input);
  }

  deleteRelation(id: number): Promise<{ ok: true }> {
    return this.request(`/api/relations/${id}`, { method: "DELETE" });
  }

  listRelationNames(): Promise<PortalApiData["relationNames"]> {
    return this.request<PortalApiData["relationNames"]>(
      "/api/relation-names",
    );
  }

  async getRelationName(
    id: number,
  ): Promise<PortalApiData["relationNames"][number] | undefined> {
    return (await this.listRelationNames()).find(
      (relationName) => relationName.id === id,
    );
  }

  createRelationName(
    input: PortalRelationNameInput,
  ): Promise<PortalApiData["relationNames"][number]> {
    return this.write("POST", "/api/relation-names", input);
  }

  updateRelationName(
    id: number,
    input: PortalRelationNameInput,
  ): Promise<PortalApiData["relationNames"][number]> {
    return this.write("PUT", `/api/relation-names/${id}`, input);
  }

  deleteRelationName(id: number): Promise<{ ok: true }> {
    return this.request(`/api/relation-names/${id}`, { method: "DELETE" });
  }

  traverseDeviceRelations(
    id: number,
    depth: number,
  ): Promise<unknown> {
    return this.request(
      `/api/devices/${id}/relations?depth=${encodeURIComponent(depth)}`,
    );
  }

  exportYaml(projectId?: number): Promise<string> {
    return this.request<string>(
      projectId === undefined
        ? "/api/export"
        : `/api/export?project=${encodeURIComponent(projectId)}`,
    );
  }

  setPluginProperty(
    entityType: string,
    entityId: number,
    key: string,
    value: string,
  ): Promise<{
    entityType: string;
    id: number;
    key: string;
    value: string;
    properties: Record<string, string>;
    pluginProperties: Record<string, string>;
  }> {
    return this.write(
      "PUT",
      `/api/plugin-properties/${entityType}/${entityId}`,
      { key, value },
    );
  }

  deletePluginProperty(
    entityType: string,
    entityId: number,
    key: string,
  ): Promise<{ ok: true }> {
    return this.request(
      `/api/plugin-properties/${entityType}/${entityId}/${encodeURIComponent(key)}`,
      { method: "DELETE" },
    );
  }

  importYaml(yaml: string): Promise<{
    ok: true;
    imported: Record<string, number>;
  }> {
    return this.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: yaml,
    });
  }
}
