import { parse } from "yaml";
import {
  type PortalDataV2,
  type PortalDevice,
  type PortalDeviceCategory,
  type PortalInterface,
  type PortalLineEndpointShape,
  type PortalNetwork,
  type PortalProperties,
  type PortalRelation,
  type PortalRelationName,
  type PortalService,
  type PortalServiceProtocol,
  type PortalServiceScheme,
  type ValidationIssue,
  resolveDeviceMonitorSwitches,
} from "./types";
import {
  normalizeServiceIconReference,
  tryNormalizeIconReference,
} from "./iconCatalog";
import { projectColorFromName } from "./colorValue";
import { buildMonitorUrl, buildServiceUrl } from "./urls";
import {
  normalizeDhcpRanges,
  normalizeProperties,
  validatePortalData,
  validatePropertiesPayload,
} from "./validation";
import {
  formatIssues,
  interfaceKey,
  isRecord,
  LEDGER_FORMAT,
  lineEndpointShape,
  normalizeAccent,
  nullableNumber,
  nullableText,
  requiredArray,
  requiredRecord,
  text,
  upgradeLegacyDocument,
  upgradeV10Document,
  upgradeV11Document,
  upgradeV12Document,
  upgradeV13Document,
  upgradeV14Document,
  upgradeV15Document,
  upgradeV16Document,
  upgradeV17Document,
  upgradeV18Document,
  upgradeV19Document,
  upgradeV20Document,
  upgradeV21Document,
  upgradeV22Document,
  upgradeV23Document,
  upgradeV24Document,
  upgradeV25Document,
  upgradeV26Document,
  upgradeV27Document,
  upgradeV2Document,
  upgradeV3Document,
  upgradeV4Document,
  upgradeV5Document,
  upgradeV6Document,
  upgradeV7Document,
  upgradeV8Document,
  upgradeV9Document,
  YAMLDataSourceError,
} from "./yamlUpgrade";

export { YAMLDataSourceError } from "./yamlUpgrade";

/** The pluginProperties of one YAML entity (ledger/20): its
 * plugin-property map, normalized like any memo map. */
function pluginPropertiesOf(value: unknown): PortalProperties {
  return normalizeProperties(value);
}

export function ledgerYamlToPortalData(input: string): PortalDataV2 {
  if (!input.trim()) {
    throw new YAMLDataSourceError("YAMLが空です");
  }

  let parsed: unknown;
  try {
    parsed = parse(input, {
      maxAliasCount: 100,
      uniqueKeys: true,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new YAMLDataSourceError(`YAMLを解析できません: ${message}`);
  }

  const issues: ValidationIssue[] = [];
  if (!isRecord(parsed)) {
    throw new YAMLDataSourceError(
      "YAMLのルートはオブジェクトである必要があります",
    );
  }

  const root = upgradeV27Document(
    upgradeV26Document(
    upgradeV25Document(
    upgradeV24Document(
    upgradeV23Document(
    upgradeV22Document(
    upgradeV21Document(
    upgradeV20Document(
    upgradeV19Document(
    upgradeV18Document(
    upgradeV17Document(
    upgradeV16Document(
    upgradeV15Document(
    upgradeV14Document(
    upgradeV13Document(
    upgradeV12Document(
    upgradeV11Document(
    upgradeV10Document(
    upgradeV9Document(
      upgradeV8Document(
        upgradeV7Document(
          upgradeV6Document(
            upgradeV5Document(
              upgradeV4Document(
                upgradeV3Document(
                  upgradeV2Document(upgradeLegacyDocument(parsed)),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
    ),
    ),
    ),
    ),
    ),
    ),
    ),
    ),
    ),
    ),
    ),
    ),
    ),
    ),
    ),
    ),
    ),
  );

  if (root.format !== LEDGER_FORMAT) {
    issues.push({
      path: "format",
      message: `formatは「${LEDGER_FORMAT}」である必要があります`,
    });
  }

  const settings = requiredRecord(root.settings, "settings", issues);
  const networksRaw = requiredArray(root, "networks", issues);
  const devicesRaw = requiredArray(root, "devices", issues);
  const relationNamesRaw = requiredArray(root, "relationNames", issues);
  const relationsRaw = requiredArray(root, "relations", issues);
  const servicesRaw = requiredArray(root, "services", issues);
  requiredArray(root, "sshKeys", issues);
  requiredArray(root, "deviceKeys", issues);

  const networks: PortalNetwork[] = networksRaw.map((item, index) => {
    const network = requiredRecord(item, `networks[${index}]`, issues);
    const name = text(network.name);
    if (!name) {
      issues.push({
        path: `networks[${index}].name`,
        message: "ネットワーク名は必須です",
      });
    }
    return {
      id: `network-${index + 1}`,
      projectId: "project-1",
      name,
      iconKey: (() => {
        if (Object.hasOwn(network, "kind")) {
          issues.push({
            path: `networks[${index}].kind`,
            message: "ネットワーク種別は廃止されました",
          });
        }
        if (
          network.iconKey !== undefined &&
          network.iconKey !== null &&
          !(typeof network.iconKey === "string" && network.iconKey.trim() === "") &&
          !tryNormalizeIconReference(network.iconKey)
        ) {
          issues.push({
            path: `networks[${index}].iconKey`,
            message: "アイコンが不正です",
          });
        }
        return normalizeServiceIconReference(network.iconKey);
      })(),
      cidr: nullableText(network.cidr),
      accent: normalizeAccent(network.accent),
      description: nullableText(network.description ?? network.note),
      properties: normalizeProperties(network.properties),
      pluginProperties: pluginPropertiesOf(network.pluginProperties),
      instructionProperties: pluginPropertiesOf(network.instructionProperties),
      dhcpRanges: normalizeDhcpRanges(network.dhcpRanges),
      sortOrder: (index + 1) * 10,
    };
  });

  const networkByName = new Map<string, PortalNetwork>();
  const networkByDocId = new Map<number, PortalNetwork>();
  for (const [index, network] of networks.entries()) {
    const docId = nullableNumber(
      (networksRaw[index] as Record<string, unknown> | undefined)?.id,
    );
    if (docId !== undefined && !networkByDocId.has(docId)) {
      networkByDocId.set(docId, network);
    }
    if (!network.name) {
      continue;
    }
    if (networkByName.has(network.name)) {
      issues.push({
        path: `networks[${index}].name`,
        message: `ネットワーク名「${network.name}」が重複しています`,
      });
      continue;
    }
    networkByName.set(network.name, network);
  }

  const devices: PortalDevice[] = [];
  const interfaces: PortalInterface[] = [];
  const deviceByName = new Map<string, PortalDevice>();
  const interfaceByDocId = new Map<number, PortalInterface>();
  const interfaceNameKeys = new Set<string>();

  devicesRaw.forEach((item, index) => {
    const path = `devices[${index}]`;
    const device = requiredRecord(item, path, issues);
    const hostname = text(device.hostname);
    if (!hostname) {
      issues.push({
        path: `${path}.hostname`,
        message: "ホスト名は必須です",
      });
    }
    if (device.properties !== undefined) {
      issues.push(
        ...validatePropertiesPayload(
          device.properties,
          `${path}.properties`,
        ),
      );
    }

    const portalDevice: PortalDevice = {
      id: `device-${index + 1}`,
      projectId: "project-1",
      name: hostname,
      petname: nullableText(device.petname),
      properties: normalizeProperties(device.properties),
      pluginProperties: pluginPropertiesOf(device.pluginProperties),
      instructionProperties: pluginPropertiesOf(device.instructionProperties),
      category: text(device.category) as PortalDeviceCategory,
      meterEnabled: device.meterEnabled === true,
      description: nullableText(device.description ?? device.note),
      announcement: nullableText(device.announcement) ?? null,
      iconKey: (() => {
        if (
          device.iconKey !== undefined &&
          device.iconKey !== null &&
          !(typeof device.iconKey === "string" && device.iconKey.trim() === "") &&
          !tryNormalizeIconReference(device.iconKey)
        ) {
          issues.push({
            path: `${path}.iconKey`,
            message: "アイコンが不正です",
          });
        }
        return normalizeServiceIconReference(device.iconKey);
      })(),
    };
    const sshUser = nullableText(device.sshUser);
    const sshPort = nullableNumber(device.sshPort);
    if (sshUser || sshPort) {
      portalDevice.ssh = {
        user: sshUser ?? "",
        port: sshPort ?? 22,
      };
    }
    portalDevice.sshEnabled = device.sshEnabled !== false;
    // Monitoring switches (ledger/28): a specified legacy
    // monitorEnabled sets both; absent keys default to on.
    // monitorEnabled is carried as the OR for display code
    // that only cares whether anything is monitored.
    const monitor = resolveDeviceMonitorSwitches({
      monitorEnabled:
        typeof device.monitorEnabled === "boolean"
          ? device.monitorEnabled
          : undefined,
      activeEnabled:
        typeof device.activeEnabled === "boolean"
          ? device.activeEnabled
          : undefined,
      statusEnabled:
        typeof device.statusEnabled === "boolean"
          ? device.statusEnabled
          : undefined,
    });
    portalDevice.activeEnabled = monitor.activeEnabled;
    portalDevice.statusEnabled = monitor.statusEnabled;
    portalDevice.monitorEnabled =
      monitor.activeEnabled || monitor.statusEnabled;
    portalDevice.adminWebEnabled = device.adminWebEnabled === true;
    portalDevice.adminWebScheme =
      device.adminWebScheme === "http" || device.adminWebScheme === "https"
        ? device.adminWebScheme
        : null;
    portalDevice.adminWebPort = nullableNumber(device.adminWebPort);
    portalDevice.sshPort = sshPort ?? null;
    // Admin-web forward pair (ledger/25): resolved after all
    // interfaces exist, below.
    portalDevice.adminForwardPort =
      nullableNumber(device.adminForwardPort) ?? null;
    // Jump device (ledger/22): the document id remaps to the
    // portal device id of the same position.
    const jumpDocId = nullableNumber(device.jumpDevice);
    const jumpIndex =
      jumpDocId === undefined || jumpDocId === null
        ? -1
        : devicesRaw.findIndex(
            (candidate) =>
              isRecord(candidate) && candidate.id === jumpDocId,
          );
    portalDevice.jumpDeviceId = jumpIndex >= 0 ? jumpIndex + 1 : null;
    devices.push(portalDevice);

    if (hostname) {
      if (deviceByName.has(hostname)) {
        issues.push({
          path: `${path}.hostname`,
          message: `ホスト名「${hostname}」が重複しています`,
        });
      } else {
        deviceByName.set(hostname, portalDevice);
      }
    }

    const rawInterfaces = Array.isArray(device.interfaces)
      ? device.interfaces
      : [];
    if (!Array.isArray(device.interfaces)) {
      issues.push({
        path: `${path}.interfaces`,
        message: "interfacesは配列で指定してください",
      });
    }
    for (const [interfaceIndex, interfaceItem] of rawInterfaces.entries()) {
      const interfacePath = `${path}.interfaces[${interfaceIndex}]`;
      const iface = requiredRecord(interfaceItem, interfacePath, issues);
      const interfaceName = text(iface.name);
      if (!interfaceName) {
        issues.push({
          path: `${interfacePath}.name`,
          message: "インターフェース名は必須です",
        });
      }
      const networkDocId = nullableNumber(iface.network);
      const network =
        networkDocId !== undefined
          ? networkByDocId.get(networkDocId)
          : undefined;
      if (networkDocId !== undefined && !network) {
        issues.push({
          path: `${interfacePath}.network`,
          message: `ネットワークID ${networkDocId} が存在しません`,
        });
      }
      if (iface.properties !== undefined) {
        issues.push(
          ...validatePropertiesPayload(
            iface.properties,
            `${interfacePath}.properties`,
          ),
        );
      }

      const portalInterface: PortalInterface = {
        id: `interface-${interfaces.length + 1}`,
        projectId: "project-1",
        deviceId: portalDevice.id,
        name: interfaceName,
        networkId: network?.id ?? null,
        ip: text(iface.ip),
        mac: nullableText(iface.mac),
        monitorEnabled: iface.monitorEnabled === true,
        properties: normalizeProperties(iface.properties),
        pluginProperties: pluginPropertiesOf(iface.pluginProperties),
      instructionProperties: pluginPropertiesOf(iface.instructionProperties),
      };
      interfaces.push(portalInterface);
      const interfaceDocId = nullableNumber(iface.id);
      if (interfaceDocId !== undefined && !interfaceByDocId.has(interfaceDocId)) {
        interfaceByDocId.set(interfaceDocId, portalInterface);
      }
      if (hostname && interfaceName) {
        const key = interfaceKey(hostname, interfaceName);
        if (interfaceNameKeys.has(key)) {
          issues.push({
            path: interfacePath,
            message: `${hostname} のインターフェース ${interfaceName} が重複しています`,
          });
        } else {
          interfaceNameKeys.add(key);
        }
      }
    }
  });

  const deviceByDocId = new Map<number, PortalDevice>();
  devices.forEach((device, index) => {
    const docId = nullableNumber(
      (devicesRaw[index] as Record<string, unknown> | undefined)?.id,
    );
    if (docId !== undefined && !deviceByDocId.has(docId)) {
      deviceByDocId.set(docId, device);
    }
  });

  // Admin-web forward source (ledger/25) and the management
  // interface reference interfaces by document id; resolve
  // them now that every interface exists.
  devicesRaw.forEach((item, index) => {
    if (!isRecord(item)) return;
    const portalDevice = devices[index];
    if (!portalDevice) return;
    const forwardDocId = nullableNumber(item.adminForwardInterface);
    portalDevice.adminForwardInterfaceId =
      forwardDocId !== undefined && forwardDocId !== null
        ? (interfaceByDocId.get(forwardDocId)?.id ?? null)
        : null;
    const managementDocId = nullableNumber(item.managementInterface);
    portalDevice.managementInterfaceId =
      managementDocId !== undefined && managementDocId !== null
        ? (interfaceByDocId.get(managementDocId)?.id ?? null)
        : null;
  });

  const relationNameByName = new Map<string, PortalRelationName>();
  const relationNameCounts = new Map<string, number>();
  const relationNames: PortalRelationName[] = relationNamesRaw.map(
    (item, index) => {
      const path = `relationNames[${index}]`;
      const relationName = requiredRecord(item, path, issues);
      const name = text(relationName.name);
      if (!name) {
        issues.push({
          path: `${path}.name`,
          message: "関係名は必須です",
        });
      } else if (relationNameByName.has(name)) {
        issues.push({
          path: `${path}.name`,
          message: `関係名「${name}」が重複しています`,
        });
      }
      const portalRelationName: PortalRelationName = {
        id: `relation-name-${index + 1}`,
        projectId: "project-1",
        name,
        color: text(relationName.color),
        lineStart: lineEndpointShape(relationName.lineStart),
        lineEnd: lineEndpointShape(relationName.lineEnd),
        relationCount: 0,
      };
      if (name && !relationNameByName.has(name)) {
        relationNameByName.set(name, portalRelationName);
      }
      relationNameCounts.set(name, 0);
      return portalRelationName;
    },
  );

  const relationNameByDocId = new Map<number, PortalRelationName>();
  relationNames.forEach((portalRelationName, index) => {
    const docId = nullableNumber(
      (relationNamesRaw[index] as Record<string, unknown> | undefined)?.id,
    );
    if (docId !== undefined && !relationNameByDocId.has(docId)) {
      relationNameByDocId.set(docId, portalRelationName);
    }
  });

  const serviceByDocId = new Map<
    number,
    { id: string; deviceId: string | null }
  >();
  servicesRaw.forEach((item, index) => {
    if (!isRecord(item)) {
      return;
    }
    const docId = nullableNumber(item.id);
    const ownerDevice =
      typeof item.device === "number"
        ? deviceByDocId.get(item.device)
        : undefined;
    if (docId !== undefined && !serviceByDocId.has(docId)) {
      serviceByDocId.set(docId, {
        id: `service-${index + 1}`,
        deviceId: ownerDevice?.id ?? null,
      });
    }
  });

  const relations: PortalRelation[] = relationsRaw.map((item, index) => {
    const path = `relations[${index}]`;
    const relation = requiredRecord(item, path, issues);
    type YamlRelationEndpoint =
      | { service: number }
      | { device: number; interface: number };
    const endpoint = (value: unknown): YamlRelationEndpoint =>
      isRecord(value) && typeof value.service === "number"
        ? { service: value.service }
        : {
            device:
              isRecord(value) && typeof value.device === "number"
                ? value.device
                : 0,
            interface:
              isRecord(value) && typeof value.interface === "number"
                ? value.interface
                : 0,
          };
    const from = endpoint(relation.from);
    const to = endpoint(relation.to);
    const relationNameDocId = nullableNumber(relation.relationName);
    const relationName =
      relationNameDocId !== undefined
        ? relationNameByDocId.get(relationNameDocId)
        : undefined;
    const relationNameText = relationName?.name ?? "";
    const fromLabel = text(relation.fromLabel);
    const toLabel = text(relation.toLabel);
    const resolveEndpoint = (
      value: typeof from,
      side: "from" | "to",
    ): { deviceId: string | null; interfaceId: string | null; serviceId: string | null } => {
      if ("service" in value) {
        const service = serviceByDocId.get(value.service);
        if (!service) {
          issues.push({
            path: `${path}.${side}.service`,
            message: `サービスID ${value.service} が存在しません`,
          });
          return { deviceId: null, interfaceId: null, serviceId: null };
        }
        return {
          deviceId: service.deviceId,
          interfaceId: null,
          serviceId: service.id,
        };
      }
      const iface = interfaceByDocId.get(value.interface);
      if (!iface) {
        issues.push({
          path: `${path}.${side}.interface`,
          message: `インターフェースID ${value.interface} が存在しません`,
        });
      }
      return {
        deviceId: iface?.deviceId ?? null,
        interfaceId: iface?.id ?? null,
        serviceId: null,
      };
    };
    const fromResolved = resolveEndpoint(from, "from");
    const toResolved = resolveEndpoint(to, "to");
    if (relationNameDocId === undefined) {
      issues.push({
        path: `${path}.relationName`,
        message: "関係名は必須です",
      });
    } else if (!relationName) {
      issues.push({
        path: `${path}.relationName`,
        message: `関係名ID ${relationNameDocId} が存在しません`,
      });
    }
    if (relationNameText) {
      relationNameCounts.set(
        relationNameText,
        (relationNameCounts.get(relationNameText) ?? 0) + 1,
      );
    }
    if (relation.properties !== undefined) {
      issues.push(
        ...validatePropertiesPayload(
          relation.properties,
          `${path}.properties`,
        ),
      );
    }
    return {
      id: `relation-${index + 1}`,
      projectId: "project-1",
      relationNameId: relationName?.id ?? "",
      relationName: relationNameText,
      fromDeviceId: fromResolved.deviceId,
      toDeviceId: toResolved.deviceId,
      fromInterfaceId: fromResolved.interfaceId,
      toInterfaceId: toResolved.interfaceId,
      fromServiceId: fromResolved.serviceId,
      toServiceId: toResolved.serviceId,
      fromLabel,
      toLabel,
      sortOrder: (index + 1) * 10,
      properties: normalizeProperties(relation.properties),
      pluginProperties: pluginPropertiesOf(relation.pluginProperties),
      instructionProperties: pluginPropertiesOf(relation.instructionProperties),
      color: relationName?.color ?? "",
      lineStart: relationName?.lineStart ?? "circle",
      lineEnd: relationName?.lineEnd ?? "circle",
    };
  });
  for (const relationName of relationNames) {
    relationName.relationCount =
      relationNameCounts.get(relationName.name) ?? 0;
  }

  const services: PortalService[] = servicesRaw.map((item, index) => {
    const path = `services[${index}]`;
    const service = requiredRecord(item, path, issues);
    const interfaceDocId = nullableNumber(service.interface);
    const iface =
      interfaceDocId !== undefined
        ? interfaceByDocId.get(interfaceDocId)
        : undefined;
    // Device-subordinate service (ledger/27): the device
    // key is required; a missing device is an error, never
    // derived here. Pre-/27 documents reach here through
    // the upgrade step, which derives the device from the
    // required interface.
    const deviceDocId = nullableNumber(service.device);
    const ownerDevice =
      deviceDocId !== undefined
        ? deviceByDocId.get(deviceDocId)
        : undefined;
    if (deviceDocId === undefined) {
      issues.push({
        path: `${path}.device`,
        message: "deviceのIDは必須です",
      });
    } else if (!ownerDevice) {
      issues.push({
        path: `${path}.device`,
        message: `デバイスID ${deviceDocId} が存在しません`,
      });
    }
    if (interfaceDocId !== undefined && !iface) {
      issues.push({
        path: `${path}.interface`,
        message: `インターフェースID ${interfaceDocId} が存在しません`,
      });
    } else if (
      iface &&
      ownerDevice &&
      iface.deviceId !== ownerDevice.id
    ) {
      issues.push({
        path: `${path}.interface`,
        message: `インターフェースID ${interfaceDocId} はデバイスID ${deviceDocId} に属していません`,
      });
    }
    const resolvedDeviceId = ownerDevice?.id ?? "";
    const managementIface = resolvedDeviceId
      ? interfaces.find(
          (candidate) =>
            candidate.id ===
            devices.find((device) => device.id === resolvedDeviceId)
              ?.managementInterfaceId,
        )
      : undefined;
    if (service.properties !== undefined) {
      issues.push(
        ...validatePropertiesPayload(
          service.properties,
          `${path}.properties`,
        ),
      );
    }

    const portalService: PortalService = {
      id: `service-${index + 1}`,
      projectId: "project-1",
      deviceId: resolvedDeviceId,
      interfaceId: iface?.id ?? null,
      petname: text(service.petname),
      description: nullableText(service.description),
      announcement: nullableText(service.announcement) ?? null,
      properties: normalizeProperties(service.properties),
      pluginProperties: pluginPropertiesOf(service.pluginProperties),
      instructionProperties: pluginPropertiesOf(service.instructionProperties),
      scheme: text(service.scheme) as PortalServiceScheme,
      port: nullableNumber(service.port) ?? 0,
      protocol: text(service.protocol) as PortalServiceProtocol,
      topPath: text(service.topPath) || "/",
      monitorPath: text(service.monitorPath) || "/",
      serviceUrl: nullableText(service.serviceUrl),
      sshUsername: nullableText(service.sshUsername),
      // Forward pair (ledger/23): resolve the document id to
      // the portal interface and carry its IP for URL building.
      forwardInterfaceId:
        nullableNumber(service.forwardInterface) !== undefined
          ? (interfaceByDocId.get(
              nullableNumber(service.forwardInterface)!,
            )?.id ?? null)
          : null,
      forwardPort: nullableNumber(service.forwardPort) ?? null,
      forwardIp:
        nullableNumber(service.forwardInterface) !== undefined
          ? (interfaceByDocId.get(
              nullableNumber(service.forwardInterface)!,
            )?.ip || null)
          : null,
      monitorEnabled: service.monitorEnabled === true,
      iconKey: normalizeServiceIconReference(
        service.iconKey,
        service.faviconUrl,
      ),
      url: null,
      monitorUrl: null,
    };
    const hostAddress = {
      ip: iface?.ip ?? "",
      managementIp: managementIface?.ip || null,
    };
    portalService.url = buildServiceUrl(portalService, hostAddress);
    portalService.monitorUrl = buildMonitorUrl(
      portalService,
      hostAddress,
    );
    return portalService;
  });

  // A /16 document describes exactly one project; its settings
  // carry that project's ouchi (title + global memo).
  const projectName = text(root.project) || "デフォルト";
  const data: PortalDataV2 = {
    version: 2,
    networks,
    devices,
    interfaces,
    relationNames,
    relations,
    services,
    settings: {
      domain: text(settings.domain),
      title: text(settings.title) || "うちのラボ",
      properties: normalizeProperties(settings.properties),
      pluginProperties: pluginPropertiesOf(settings.pluginProperties),
      instructionProperties: pluginPropertiesOf(settings.instructionProperties),
    },
    projects: [
      {
        id: "project-1",
        name: projectName,
        title: text(settings.title) || "うちのラボ",
        color: text(settings.color) || projectColorFromName(projectName),
        properties: normalizeProperties(settings.properties),
        pluginProperties: pluginPropertiesOf(settings.pluginProperties),
      instructionProperties: pluginPropertiesOf(settings.instructionProperties),
      },
    ],
  };

  if (issues.length === 0) {
    const validation = validatePortalData(data);
    issues.push(...validation.issues);
  }
  if (issues.length > 0) {
    throw new YAMLDataSourceError(
      `YAMLデータを検証できません。${formatIssues(issues)}`,
      issues,
    );
  }
  return data;
}

export async function fetchPortalFromYaml(
  yamlUrl: string,
): Promise<PortalDataV2> {
  return ledgerYamlToPortalData(await fetchDemoLedgerYaml(yamlUrl));
}

export async function fetchDemoLedgerYaml(yamlUrl: string): Promise<string> {
  const response = await fetch(yamlUrl, {
    headers: { Accept: "application/yaml" },
  });
  if (!response.ok) {
    throw new YAMLDataSourceError(
      `YAMLを取得できませんでした（HTTP ${response.status}）`,
    );
  }
  return response.text();
}
