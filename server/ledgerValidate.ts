import { normalizeServiceIconReference } from "../src/portal/iconCatalog";
import { projectColorFromName } from "../src/portal/colorValue";
import { accentColorIssue } from "../src/portal/validationFormats";
import {
  isCidr,
  isIpWithinCidr,
  isLineEndpointShape,
  normalizeDhcpRanges,
  normalizeProperties,
  validateDevicePayload,
  validateInterfacePayload,
  validateNetworkPayload,
  validatePropertiesPayload,
  validateRelationNamePayload,
  validateRelationPayload,
  validateServicePayload,
  validateSettingsPayload,
} from "../src/portal/validation";
import { resolveDeviceMonitorSwitches } from "../src/portal/types";
import type {
  PortalDeviceInput,
  PortalInterfaceInput,
  PortalProperties,
  PortalRelationInput,
  PortalServiceInput,
  PortalServiceProtocol,
  ValidationIssue,
  PortalInterfaceKind,
} from "../src/portal/types";
import {
  DEFAULT_PROJECT_TITLE,
  LEDGER_FORMAT,
  LedgerValidationError,
} from "./ledgerTypes";
import type {
  LedgerDevice,
  LedgerDeviceKey,
  LedgerDocument,
  LedgerInterface,
  LedgerNetwork,
  LedgerRelation,
  LedgerRelationEndpoint,
  LedgerRelationName,
  LedgerService,
  LedgerSshKey,
  RecordValue,
} from "./ledgerTypes";
import {
  arrayValue,
  isRecord,
  nullablePetname,
  nullableText,
  textValue,
  uniqueMap,
  pluginPropertiesField,
  instructionPropertiesField,
} from "./ledgerValues";

/** A document id: a positive integer, or 0 when absent/invalid. */
function idValue(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : 0;
}

function validateSshKey(
  input: unknown,
  index: number,
): LedgerSshKey | undefined {
  const path = `sshKeys[${index}]`;
  if (!isRecord(input)) {
    throw new LedgerValidationError([
      { path, message: "SSH公開鍵の形式が不正です" },
    ]);
  }

  const issues: ValidationIssue[] = [];
  if (idValue(input.id) === 0) {
    issues.push({ path: `${path}.id`, message: "idは必須です" });
  }
  for (const field of ["owner", "purpose", "keyType", "publicKey"] as const) {
    if (!textValue(input[field])) {
      issues.push({ path: `${path}.${field}`, message: `${field}は必須です` });
    }
  }
  for (const field of ["fingerprint", "expiresAt", "note"] as const) {
    if (
      input[field] !== undefined &&
      input[field] !== null &&
      typeof input[field] !== "string"
    ) {
      issues.push({ path: `${path}.${field}`, message: `${field}が不正です` });
    }
  }
  if (typeof input.enabled !== "boolean") {
    issues.push({
      path: `${path}.enabled`,
      message: "enabledが不正です",
    });
  }
  if (issues.length > 0) {
    throw new LedgerValidationError(issues);
  }

  return {
    id: idValue(input.id),
    owner: textValue(input.owner),
    purpose: textValue(input.purpose),
    keyType: textValue(input.keyType),
    publicKey: textValue(input.publicKey),
    fingerprint: nullableText(input.fingerprint),
    expiresAt: nullableText(input.expiresAt),
    enabled: input.enabled as boolean,
    note: nullableText(input.note),
  };
}

export function validateDocument(root: RecordValue): LedgerDocument {
  const issues: ValidationIssue[] = [];
  if (root.format !== LEDGER_FORMAT) {
    issues.push({
      path: "format",
      message: `formatは「${LEDGER_FORMAT}」である必要があります`,
    });
  }
  if (
    typeof root.exportedAt !== "string" ||
    root.exportedAt.trim() === "" ||
    Number.isNaN(Date.parse(root.exportedAt))
  ) {
    issues.push({
      path: "exportedAt",
      message: "exportedAtはISO日時で指定してください",
    });
  }

  for (const field of [
    "networks",
    "devices",
    "relationNames",
    "relations",
    "services",
    "sshKeys",
    "deviceKeys",
  ] as const) {
    if (!Array.isArray(root[field])) {
      issues.push({
        path: field,
        message: `${field}は配列で指定してください`,
      });
    }
  }
  if (!isRecord(root.settings)) {
    issues.push({ path: "settings", message: "settingsは必須です" });
  } else if (!textValue(root.settings.domain)) {
    issues.push({
      path: "settings.domain",
      message: "domainは必須です",
    });
  } else if (
    (root.settings as RecordValue).title === undefined &&
    Object.hasOwn(root.settings, "properties")
  ) {
    // A document may omit the ouchi title (the default applies);
    // only the memo map needs validating then.
    issues.push(
      ...validatePropertiesPayload(
        (root.settings as RecordValue).properties,
      ).map((issue) => ({
        ...issue,
        path: `settings.${issue.path}`,
      })),
    );
  } else if ((root.settings as RecordValue).title !== undefined) {
    issues.push(
      ...validateSettingsPayload(root.settings).map((issue) => ({
        ...issue,
        path: `settings.${issue.path}`,
      })),
    );
  }

  // An empty color counts as absent: the document builder derives
  // it from the project name (the creation-time rule), so a ledger
  // exported before the seed carried a color still imports.
  if (
    isRecord(root.settings) &&
    root.settings.color !== undefined &&
    root.settings.color !== ""
  ) {
    const colorIssue = accentColorIssue(root.settings.color, "settings.color");
    if (colorIssue) {
      issues.push(colorIssue);
    }
  }

  // A /16 document is one project: the project name at the root and
  // the ouchi (title + global memo) inside its settings. Every entity
  // in the document belongs to that project.
  const projectName = textValue(root.project);
  if (!projectName) {
    issues.push({
      path: "project",
      message: "プロジェクト名は必須です",
    });
  }

  const networks: LedgerNetwork[] = [];
  arrayValue(root.networks).forEach((item, index) => {
    issues.push(...validateNetworkPayload(item).map((issue) => ({
      ...issue,
      path: `networks[${index}]${issue.path === "root" ? "" : `.${issue.path}`}`,
    })));
    if (!isRecord(item)) {
      return;
    }
    if (idValue(item.id) === 0) {
      issues.push({
        path: `networks[${index}].id`,
        message: "idは必須です",
      });
    }
    networks.push({
      id: idValue(item.id),
      name: textValue(item.name),
      ...(normalizeServiceIconReference(item.iconKey)
        ? { iconKey: normalizeServiceIconReference(item.iconKey)! }
        : {}),
      cidr: nullableText(item.cidr),
      accent: textValue(item.accent),
      description: nullableText(item.description ?? item.note),
      properties: normalizeProperties(item.properties),
      ...pluginPropertiesField(item.pluginProperties),
      ...instructionPropertiesField(item.instructionProperties),
      dhcpRanges: normalizeDhcpRanges(item.dhcpRanges),
    });
  });

  const devices: LedgerDevice[] = [];
  arrayValue(root.devices).forEach((item, index) => {
    if (!isRecord(item)) {
      issues.push({
        path: `devices[${index}]`,
        message: "デバイスの形式が不正です",
      });
      return;
    }
    issues.push(...validateDevicePayload(item).map((issue) => ({
      ...issue,
      path: `devices[${index}]${issue.path === "root" ? "" : `.${issue.path}`}`,
    })));
    if (idValue(item.id) === 0) {
      issues.push({
        path: `devices[${index}].id`,
        message: "idは必須です",
      });
    }
    if (!Array.isArray(item.interfaces)) {
      issues.push({
        path: `devices[${index}].interfaces`,
        message: "interfacesは配列で指定してください",
      });
    }
    const interfaces: LedgerInterface[] = [];
    arrayValue(item.interfaces).forEach((iface, interfaceIndex) => {
      const interfacePath =
        `devices[${index}].interfaces[${interfaceIndex}]`;
      if (!isRecord(iface)) {
        issues.push({
          path: interfacePath,
          message: "インターフェースの形式が不正です",
        });
        return;
      }
      if (idValue(iface.id) === 0) {
        issues.push({
          path: `${interfacePath}.id`,
          message: "idは必須です",
        });
      }
      if (
        iface.monitorEnabled !== undefined &&
        typeof iface.monitorEnabled !== "boolean"
      ) {
        issues.push({
          path: `${interfacePath}.monitorEnabled`,
          message: "monitorEnabledが不正です",
        });
      }
      if (
        iface.network !== null &&
        iface.network !== undefined &&
        idValue(iface.network) === 0
      ) {
        issues.push({
          path: `${interfacePath}.network`,
          message: "networkのIDが不正です",
        });
      }
      const synthetic: PortalInterfaceInput = {
        deviceId: index + 1,
        name: textValue(iface.name),
        ...(iface.kind !== undefined
          ? { kind: iface.kind as PortalInterfaceKind }
          : {}),
        networkId:
          typeof iface.network === "number" ? iface.network : null,
        ip: nullableText(iface.ip),
        mac: nullableText(iface.mac),
        monitorEnabled: iface.monitorEnabled === true,
        ...(iface.properties !== undefined
          ? { properties: iface.properties as PortalProperties }
          : {}),
      };
      issues.push(...validateInterfacePayload(synthetic).map((issue) => ({
        ...issue,
        path: `${interfacePath}.${issue.path}`,
      })));
      interfaces.push({
        id: idValue(iface.id),
        name: textValue(iface.name),
        ...(iface.kind !== undefined &&
        iface.kind !== "physical"
          ? { kind: iface.kind as PortalInterfaceKind }
          : {}),
        network: typeof iface.network === "number" ? iface.network : null,
        ip: nullableText(iface.ip),
        mac: nullableText(iface.mac),
        monitorEnabled: iface.monitorEnabled === true,
        properties: normalizeProperties(iface.properties),
        ...pluginPropertiesField(iface.pluginProperties),
        ...instructionPropertiesField(iface.instructionProperties),
      });
    });
    devices.push({
      id: idValue(item.id),
      hostname: textValue(item.hostname),
      petname: nullablePetname(item.petname),
      category: item.category as PortalDeviceInput["category"],
      sshUser: nullableText(item.sshUser),
      sshPort:
        typeof item.sshPort === "number" ? item.sshPort : null,
      // Connect-menu switches (ledger/19): absent keys sit at the
      // defaults, so pre-/19 documents parse unchanged in effect.
      sshEnabled: item.sshEnabled !== false,
      // Legacy sftpEnabled is accepted and ignored (2026-12-27).
      // Monitoring switches (ledger/28): a specified legacy
      // monitorEnabled sets both; absent keys default to on.
      // The parsed device carries only the two split switches
      // (never the legacy key, so no reader can mistake the
      // OR for an instruction to set both).
      ...resolveDeviceMonitorSwitches({
        monitorEnabled:
          typeof item.monitorEnabled === "boolean"
            ? item.monitorEnabled
            : undefined,
        activeEnabled:
          typeof item.activeEnabled === "boolean"
            ? item.activeEnabled
            : undefined,
        statusEnabled:
          typeof item.statusEnabled === "boolean"
            ? item.statusEnabled
            : undefined,
      }),
      adminWebEnabled: item.adminWebEnabled === true,
      adminWebScheme:
        item.adminWebScheme === "http" || item.adminWebScheme === "https"
          ? item.adminWebScheme
          : null,
      adminWebPort:
        typeof item.adminWebPort === "number" ? item.adminWebPort : null,
      meterEnabled: item.meterEnabled as boolean,
      description: nullableText(item.description ?? item.note),
      ...(nullableText(item.announcement)
        ? { announcement: nullableText(item.announcement)! }
        : {}),
      ...(normalizeServiceIconReference(item.iconKey)
        ? { iconKey: normalizeServiceIconReference(item.iconKey)! }
        : {}),
      properties: normalizeProperties(item.properties),
      ...pluginPropertiesField(item.pluginProperties),
      ...instructionPropertiesField(item.instructionProperties),
      // Information-retrieval interface: kept only when it points
      // at one of this device's own interfaces in the document.
      ...(typeof item.managementInterface === "number" &&
      interfaces.some((iface) => iface.id === item.managementInterface)
        ? { managementInterface: item.managementInterface }
        : {}),
      // Jump device (ledger/22): kept as written here; the
      // reference checks (existence, self, cycle) run after all
      // devices are parsed, below.
      ...(item.jumpDevice !== undefined
        ? { jumpDevice: item.jumpDevice as number }
        : {}),
      // Admin-web forward pair (ledger/25): kept as written
      // here; the pair and reference checks run after all
      // devices are parsed, below.
      ...(item.adminForwardInterface !== undefined
        ? { adminForwardInterface: item.adminForwardInterface as number }
        : {}),
      ...(item.adminForwardPort !== undefined
        ? { adminForwardPort: item.adminForwardPort as number }
        : {}),
      interfaces,
    });
  });

  // Jump-device references (ledger/22): the target must be a
  // device in this document, never the device itself, and the
  // chain must not cycle back. Import rejects the document
  // otherwise, like the write-time API checks.
  {
    const deviceIds = new Set(devices.map((device) => device.id));
    const jumpById = new Map<number, number>();
    devices.forEach((device, index) => {
      if (device.jumpDevice === undefined) return;
      const path = `devices[${index}].jumpDevice`;
      if (
        typeof device.jumpDevice !== "number" ||
        !Number.isInteger(device.jumpDevice) ||
        device.jumpDevice <= 0
      ) {
        issues.push({ path, message: "踏み台デバイスのIDが不正です" });
        return;
      }
      if (device.jumpDevice === device.id) {
        issues.push({
          path,
          message: "踏み台デバイスに自分自身は指定できません",
        });
        return;
      }
      if (!deviceIds.has(device.jumpDevice)) {
        issues.push({
          path,
          message: "踏み台デバイスが台帳内に存在しません",
        });
        return;
      }
      jumpById.set(device.id, device.jumpDevice);
    });
    devices.forEach((device, index) => {
      const seen = new Set<number>([device.id]);
      let current = jumpById.get(device.id);
      while (current !== undefined) {
        if (seen.has(current)) {
          issues.push({
            path: `devices[${index}].jumpDevice`,
            message: "踏み台デバイスが循環しています",
          });
          break;
        }
        seen.add(current);
        current = jumpById.get(current);
      }
    });
  }

  // Admin-web forward references (ledger/25): the pair is
  // both keys or neither, the port is a real port, and the
  // interface must exist in this document. Import rejects the
  // document otherwise, like the write-time API checks.
  {
    const interfaceIds = new Set(
      devices.flatMap((device) =>
        device.interfaces.map((iface) => iface.id),
      ),
    );
    devices.forEach((device, index) => {
      const hasInterface = device.adminForwardInterface !== undefined;
      const hasPort = device.adminForwardPort !== undefined;
      if (hasInterface !== hasPort) {
        issues.push({
          path: `devices[${index}].adminForwardPort`,
          message:
            "転送元インターフェースと転送元ポートは両方指定してください",
        });
        return;
      }
      if (!hasInterface) return;
      if (
        typeof device.adminForwardInterface !== "number" ||
        !Number.isInteger(device.adminForwardInterface) ||
        device.adminForwardInterface <= 0
      ) {
        issues.push({
          path: `devices[${index}].adminForwardInterface`,
          message: "転送元インターフェースのIDが不正です",
        });
      } else if (!interfaceIds.has(device.adminForwardInterface)) {
        issues.push({
          path: `devices[${index}].adminForwardInterface`,
          message: "転送元インターフェースが台帳内に存在しません",
        });
      }
      if (
        typeof device.adminForwardPort !== "number" ||
        !Number.isInteger(device.adminForwardPort) ||
        device.adminForwardPort < 1 ||
        device.adminForwardPort > 65_535
      ) {
        issues.push({
          path: `devices[${index}].adminForwardPort`,
          message: "転送元ポートは1〜65535で入力してください",
        });
      }
    });
  }

  const relationNames: LedgerRelationName[] = [];
  arrayValue(root.relationNames).forEach((item, index) => {
    if (!isRecord(item)) {
      issues.push({
        path: `relationNames[${index}]`,
        message: "関係名の形式が不正です",
      });
      return;
    }
    issues.push(
      ...validateRelationNamePayload(item).map((issue) => ({
        ...issue,
        path: `relationNames[${index}].${issue.path}`,
      })),
    );
    if (idValue(item.id) === 0) {
      issues.push({
        path: `relationNames[${index}].id`,
        message: "idは必須です",
      });
    }
    relationNames.push({
      id: idValue(item.id),
      name: textValue(item.name),
      color: textValue(item.color),
      lineStart: isLineEndpointShape(item.lineStart)
        ? item.lineStart
        : "circle",
      lineEnd: isLineEndpointShape(item.lineEnd) ? item.lineEnd : "circle",
    });
  });

  const relations: LedgerRelation[] = [];
  arrayValue(root.relations).forEach((item, index) => {
    if (!isRecord(item)) {
      issues.push({
        path: `relations[${index}]`,
        message: "関係の形式が不正です",
      });
      return;
    }
    const endpoint = (value: unknown): LedgerRelationEndpoint =>
      isRecord(value) && typeof value.service === "number"
        ? { service: value.service }
        : {
            device: isRecord(value) ? idValue(value.device) : 0,
            interface: isRecord(value) ? idValue(value.interface) : 0,
          };
    const from = endpoint(item.from);
    const to = endpoint(item.to);
    const synthetic: PortalRelationInput = {
      relationName: String(idValue(item.relationName)),
      fromInterfaceId: "service" in from ? null : index + 1,
      fromServiceId: "service" in from ? index + 1 : null,
      toInterfaceId: "service" in to ? null : index + 2,
      toServiceId: "service" in to ? index + 2 : null,
      fromLabel: textValue(item.fromLabel),
      toLabel: textValue(item.toLabel),
      properties: normalizeProperties(item.properties),
    };
    issues.push(...validateRelationPayload(synthetic).map((issue) => ({
      ...issue,
      path: `relations[${index}].${issue.path}`,
    })));
    for (const [field, value] of [
      ["from", from],
      ["to", to],
    ] as const) {
      if ("service" in value) {
        continue;
      }
      if (!value.device) {
        issues.push({
          path: `relations[${index}].${field}.device`,
          message: "deviceのIDは必須です",
        });
      }
      if (!value.interface) {
        issues.push({
          path: `relations[${index}].${field}.interface`,
          message: "interfaceのIDは必須です",
        });
      }
    }
    if (idValue(item.relationName) === 0) {
      issues.push({
        path: `relations[${index}].relationName`,
        message: "relationNameは必須です",
      });
    }
    relations.push({
      from,
      to,
      relationName: idValue(item.relationName),
      fromLabel: textValue(item.fromLabel),
      toLabel: textValue(item.toLabel),
      properties: normalizeProperties(item.properties),
      ...pluginPropertiesField(item.pluginProperties),
      ...instructionPropertiesField(item.instructionProperties),
    });
  });

  const services: LedgerService[] = [];
  arrayValue(root.services).forEach((item, index) => {
    if (!isRecord(item)) {
      issues.push({
        path: `services[${index}]`,
        message: "サービスの形式が不正です",
      });
      return;
    }
    const iconKey = normalizeServiceIconReference(
      item.iconKey,
      item.faviconUrl,
    );
    const synthetic: PortalServiceInput = {
      deviceId: index + 1,
      interfaceId: index + 1,
      petname: textValue(item.petname),
      description: nullableText(item.description),
      announcement: nullableText(item.announcement),
      port: item.port as number,
      protocol: item.protocol as PortalServiceInput["protocol"],
      scheme: item.scheme as PortalServiceInput["scheme"],
      topPath: nullableText(item.topPath),
      monitorPath: nullableText(item.monitorPath),
      serviceUrl: nullableText(item.serviceUrl),
      sshUsername: nullableText(item.sshUsername ?? item.username),
      // Forward pair (ledger/23): absent keys are null, so the
      // payload validator's pair and exclusion checks apply.
      forwardInterfaceId:
        item.forwardInterface === undefined
          ? null
          : (item.forwardInterface as number),
      forwardPort:
        item.forwardPort === undefined
          ? null
          : (item.forwardPort as number),
      monitorEnabled: item.monitorEnabled === true,
      iconKey,
      properties: normalizeProperties(item.properties),
    };
    issues.push(...validateServicePayload(synthetic).map((issue) => ({
      ...issue,
      path: `services[${index}].${issue.path}`,
    })));
    if (idValue(item.id) === 0) {
      issues.push({
        path: `services[${index}].id`,
        message: "idは必須です",
      });
    }
    // Device-subordinate services (ledger/27): the device
    // key is required (device alone is a plain subordinate
    // service, device + interface is restricted to that
    // interface); a missing device is a validation error,
    // never derived here. Pre-/27 documents reach here
    // through the upgrade step, which derives the device
    // from the required interface and stamps a missing
    // interface as 0 so it is rejected.
    const hasInterface =
      item.interface !== undefined && item.interface !== null;
    if (idValue(item.device) === 0) {
      issues.push({
        path: `services[${index}].device`,
        message: "deviceのIDは必須です",
      });
    }
    if (hasInterface && idValue(item.interface) === 0) {
      issues.push({
        path: `services[${index}].interface`,
        message: "interfaceのIDは必須です",
      });
    }
    if (
      item.announcement !== undefined &&
      item.announcement !== null &&
      typeof item.announcement !== "string"
    ) {
      issues.push({
        path: `services[${index}].announcement`,
        message: "アナウンスが不正です",
      });
    }
    if (
      item.monitorEnabled !== undefined &&
      typeof item.monitorEnabled !== "boolean"
    ) {
      issues.push({
        path: `services[${index}].monitorEnabled`,
        message: "monitorEnabledが不正です",
      });
    }
    if (
      item.faviconUrl !== undefined &&
      item.faviconUrl !== null &&
      typeof item.faviconUrl !== "string"
    ) {
      issues.push({
        path: `services[${index}].faviconUrl`,
        message: "faviconUrlが不正です",
      });
    }
    if (
      item.forwardInterface !== undefined &&
      !devices.some((device) =>
        device.interfaces.some(
          (iface) => iface.id === item.forwardInterface,
        ),
      )
    ) {
      issues.push({
        path: `services[${index}].forwardInterface`,
        message: "転送元インターフェースが台帳内に存在しません",
      });
    }
    services.push({
      id: idValue(item.id),
      device: idValue(item.device),
      ...(hasInterface ? { interface: idValue(item.interface) } : {}),
      petname: textValue(item.petname),
      description: nullableText(item.description),
      ...(nullableText(item.announcement)
        ? { announcement: nullableText(item.announcement)! }
        : {}),
      port: item.port as number,
      protocol: item.protocol as PortalServiceInput["protocol"],
      scheme: item.scheme as PortalServiceInput["scheme"],
      topPath: nullableText(item.topPath),
      monitorPath: nullableText(item.monitorPath),
      serviceUrl: nullableText(item.serviceUrl),
      sshUsername: nullableText(item.sshUsername ?? item.username),
      ...(item.forwardInterface !== undefined
        ? { forwardInterface: item.forwardInterface as number }
        : {}),
      ...(item.forwardPort !== undefined
        ? { forwardPort: item.forwardPort as number }
        : {}),
      iconKey,
      monitorEnabled: item.monitorEnabled === true,
      properties: normalizeProperties(item.properties),
      ...pluginPropertiesField(item.pluginProperties),
      ...instructionPropertiesField(item.instructionProperties),
    });
  });

  const sshKeys: LedgerSshKey[] = [];
  arrayValue(root.sshKeys).forEach((item, index) => {
    try {
      const key = validateSshKey(item, index);
      if (key) {
        sshKeys.push(key);
      }
    } catch (error) {
      if (error instanceof LedgerValidationError) {
        issues.push(...error.issues);
      } else {
        throw error;
      }
    }
  });

  const deviceKeys: LedgerDeviceKey[] = [];
  arrayValue(root.deviceKeys).forEach((item, index) => {
    const path = `deviceKeys[${index}]`;
    if (!isRecord(item)) {
      issues.push({ path, message: "デバイス鍵の形式が不正です" });
      return;
    }
    if (idValue(item.device) === 0) {
      issues.push({
        path: `${path}.device`,
        message: "deviceのIDは必須です",
      });
    }
    if (idValue(item.sshKey) === 0) {
      issues.push({
        path: `${path}.sshKey`,
        message: "sshKeyのIDは必須です",
      });
    }
    deviceKeys.push({
      device: idValue(item.device),
      sshKey: idValue(item.sshKey),
    });
  });

  if (issues.length > 0) {
    throw new LedgerValidationError(issues);
  }

  // Name uniqueness is project-scoped (migration 053): within
  // this document (one project) network names, hostnames and
  // relation names must not repeat, while the same names in
  // another project do not affect the import. Public keys stay
  // globally unique. Cross-references use ids.
  uniqueMap(
    networks,
    (network) => network.name,
    (network) => "networks",
    "ネットワーク名",
    issues,
  );
  uniqueMap(
    devices,
    (device) => device.hostname,
    (device) => "devices",
    "ホスト名",
    issues,
  );
  uniqueMap(
    sshKeys,
    (key) => key.publicKey,
    (key) => "sshKeys",
    "公開鍵",
    issues,
  );
  uniqueMap(
    relationNames,
    (relationName) => relationName.name,
    (relationName) =>
      `relationNames.${relationNames.indexOf(relationName)}`,
    "関係名",
    issues,
  );

  const indexById = <T extends { id: number }>(
    items: T[],
    collection: string,
  ): Map<number, T> => {
    const map = new Map<number, T>();
    items.forEach((item, index) => {
      if (item.id === 0) {
        return;
      }
      if (map.has(item.id)) {
        issues.push({
          path: `${collection}[${index}].id`,
          message: `ID ${item.id} が重複しています`,
        });
      }
      map.set(item.id, item);
    });
    return map;
  };
  const networkById = indexById(networks, "networks");
  const deviceById = indexById(devices, "devices");
  const relationNameById = indexById(relationNames, "relationNames");
  const serviceById = indexById(services, "services");
  const sshKeyById = indexById(sshKeys, "sshKeys");

  const cidrs = new Set<string>();
  networks.forEach((network, index) => {
    if (!network.cidr) {
      return;
    }
    if (!isCidr(network.cidr)) {
      issues.push({
        path: `networks[${index}].cidr`,
        message: "CIDRの形式が不正です",
      });
    } else if (cidrs.has(network.cidr)) {
      issues.push({
        path: `networks[${index}].cidr`,
        message: `CIDR ${network.cidr} が重複しています`,
      });
    }
    cidrs.add(network.cidr);
  });

  const interfaceById = new Map<
    number,
    { device: LedgerDevice; iface: LedgerInterface }
  >();
  const interfaceNameKeys = new Set<string>();
  const ipOwners = new Map<string, string>();
  devices.forEach((device, deviceIndex) => {
    device.interfaces.forEach((iface, interfaceIndex) => {
      const path =
        `devices[${deviceIndex}].interfaces[${interfaceIndex}]`;
      if (iface.id !== 0) {
        if (interfaceById.has(iface.id)) {
          issues.push({
            path: `${path}.id`,
            message: `ID ${iface.id} が重複しています`,
          });
        }
        interfaceById.set(iface.id, { device, iface });
      }
      if (iface.network !== null) {
        const network = networkById.get(iface.network);
        if (!network) {
          issues.push({
            path: `${path}.network`,
            message: `ネットワークID ${iface.network} が存在しません`,
          });
        } else if (
          iface.ip &&
          network.cidr &&
          !isIpWithinCidr(iface.ip, network.cidr)
        ) {
          issues.push({
            path: `${path}.ip`,
            message: `IP ${iface.ip} は ${network.cidr} の範囲外です`,
          });
        }
      }

      if (device.category === "service" && iface.ip) {
        issues.push({
          path: `${path}.ip`,
          message: "サービスカテゴリーのインターフェースIPはnullにしてください",
        });
      }

      const interfaceNameKey = `${device.id}\u0000${iface.name}`;
      if (interfaceNameKeys.has(interfaceNameKey)) {
        issues.push({
          path,
          message: `${device.hostname} のインターフェース ${iface.name} が重複しています`,
        });
      }
      interfaceNameKeys.add(interfaceNameKey);

      if (iface.ip) {
        const owner = ipOwners.get(iface.ip);
        if (owner) {
          issues.push({
            path: `${path}.ip`,
            message: `IP ${iface.ip} は ${owner} と重複しています`,
          });
        } else {
          ipOwners.set(iface.ip, device.hostname);
        }
      }
    });
  });

  const endpointDeviceId = (
    endpoint: LedgerRelationEndpoint,
  ): number | undefined => {
    if ("service" in endpoint) {
      const service = serviceById.get(endpoint.service);
      if (!service) {
        return undefined;
      }
      return service.device;
    }
    return endpoint.device;
  };
  const endpointKey = (endpoint: LedgerRelationEndpoint) =>
    "service" in endpoint
      ? `service:${endpoint.service}`
      : `interface:${endpoint.interface}`;
  const relationKeys = new Set<string>();
  relations.forEach((relation, index) => {
    if (!relationNameById.has(relation.relationName)) {
      issues.push({
        path: `relations[${index}].relationName`,
        message: `関係名ID ${relation.relationName} が存在しません`,
      });
    }
    for (const field of ["from", "to"] as const) {
      const endpoint = relation[field];
      if ("service" in endpoint) {
        if (!serviceById.has(endpoint.service)) {
          issues.push({
            path: `relations[${index}].${field}.service`,
            message: `サービスID ${endpoint.service} が存在しません`,
          });
        }
        continue;
      }
      const ifaceEntry = interfaceById.get(endpoint.interface);
      if (!deviceById.has(endpoint.device)) {
        issues.push({
          path: `relations[${index}].${field}.device`,
          message: `デバイスID ${endpoint.device} が存在しません`,
        });
      } else if (!ifaceEntry) {
        issues.push({
          path: `relations[${index}].${field}.interface`,
          message: `インターフェースID ${endpoint.interface} が存在しません`,
        });
      } else if (ifaceEntry.device.id !== endpoint.device) {
        issues.push({
          path: `relations[${index}].${field}.interface`,
          message: `インターフェースID ${endpoint.interface} はデバイスID ${endpoint.device} に属していません`,
        });
      }
    }
    if (
      !("service" in relation.from) &&
      !("service" in relation.to) &&
      relation.from.device !== 0 &&
      relation.from.device === relation.to.device
    ) {
      issues.push({
        path: `relations[${index}].to.device`,
        message: "同じデバイス自身へ関係は定義できません",
      });
    }
    if (
      endpointDeviceId(relation.from) !== undefined &&
      endpointDeviceId(relation.from) === endpointDeviceId(relation.to) &&
      "service" in relation.from &&
      "service" in relation.to &&
      relation.from.service === relation.to.service
    ) {
      issues.push({
        path: `relations[${index}].to.service`,
        message: "同じサービス自身へ関係は定義できません",
      });
    }
    const key = [
      relation.relationName,
      endpointKey(relation.from),
      endpointKey(relation.to),
      relation.fromLabel ?? "",
      relation.toLabel ?? "",
    ].join("\u0000");
    if (relationKeys.has(key)) {
      issues.push({
        path: `relations[${index}]`,
        message:
          "同じ関係名・始点・終点・ラベルの関係が重複しています",
      });
    } else {
      relationKeys.add(key);
    }
  });

  services.forEach((service, index) => {
    if (service.device !== 0 && !deviceById.has(service.device)) {
      issues.push({
        path: `services[${index}].device`,
        message: `デバイスID ${service.device} が存在しません`,
      });
    }
    if (service.interface === undefined) {
      return;
    }
    const ifaceEntry = interfaceById.get(service.interface);
    if (!ifaceEntry) {
      issues.push({
        path: `services[${index}].interface`,
        message: `インターフェースID ${service.interface} が存在しません`,
      });
      return;
    }
    if (ifaceEntry.device.id !== service.device) {
      issues.push({
        path: `services[${index}].interface`,
        message: `インターフェースID ${service.interface} はデバイスID ${service.device} に属していません`,
      });
    }
  });

  const deviceKeyPairs = new Set<string>();
  deviceKeys.forEach((deviceKey, index) => {
    if (!deviceById.has(deviceKey.device)) {
      issues.push({
        path: `deviceKeys[${index}].device`,
        message: `デバイスID ${deviceKey.device} が存在しません`,
      });
    }
    if (!sshKeyById.has(deviceKey.sshKey)) {
      issues.push({
        path: `deviceKeys[${index}].sshKey`,
        message: `SSH鍵ID ${deviceKey.sshKey} が存在しません`,
      });
    }
    const pair = `${deviceKey.device}\u0000${deviceKey.sshKey}`;
    if (deviceKeyPairs.has(pair)) {
      issues.push({
        path: `deviceKeys[${index}]`,
        message: "同じデバイスと公開鍵の紐付けが重複しています",
      });
    }
    deviceKeyPairs.add(pair);
  });

  // The user-memo map and the registry are independent namespaces:
  // the same key may appear in both, so import performs no
  // cross-map key check (the exclusivity rule was dropped when the
  // registry gained its user-written instruction layer).

  if (issues.length > 0) {
    throw new LedgerValidationError(issues);
  }

  return {
    format: LEDGER_FORMAT,
    exportedAt: root.exportedAt as string,
    project: projectName,
    settings: {
      domain: textValue((root.settings as RecordValue).domain),
      title:
        textValue((root.settings as RecordValue).title) ||
        DEFAULT_PROJECT_TITLE,
      color:
        textValue((root.settings as RecordValue).color) ||
        projectColorFromName(projectName),
      properties: normalizeProperties(
        (root.settings as RecordValue).properties,
      ),
      ...pluginPropertiesField(
        (root.settings as RecordValue).pluginProperties,
      ),
      ...instructionPropertiesField(
        (root.settings as RecordValue).instructionProperties,
      ),
    },
    networks,
    devices,
    relationNames,
    relations,
    services,
    sshKeys,
    deviceKeys,
  };
}
