import type {
  PortalLineEndpointShape,
  ValidationIssue,
} from "./types";
import {
  LEGACY_ACCENT_COLORS,
  normalizeNetworkAccent,
} from "./colorValue";
import { isLineEndpointShape } from "./validation";

export const LEDGER_FORMAT = "ouchi-ledger/28";
export const V28_LEDGER_FORMAT = "ouchi-ledger/28";
export const V27_LEDGER_FORMAT = "ouchi-ledger/27";
export const V26_LEDGER_FORMAT = "ouchi-ledger/26";
export const V25_LEDGER_FORMAT = "ouchi-ledger/25";
export const V24_LEDGER_FORMAT = "ouchi-ledger/24";
export const V23_LEDGER_FORMAT = "ouchi-ledger/23";
export const V22_LEDGER_FORMAT = "ouchi-ledger/22";
export const V21_LEDGER_FORMAT = "ouchi-ledger/21";
export const V20_LEDGER_FORMAT = "ouchi-ledger/20";
export const V19_LEDGER_FORMAT = "ouchi-ledger/19";
export const V18_LEDGER_FORMAT = "ouchi-ledger/18";
export const V17_LEDGER_FORMAT = "ouchi-ledger/17";
export const V16_LEDGER_FORMAT = "ouchi-ledger/16";
export const V15_LEDGER_FORMAT = "ouchi-ledger/15";
export const V14_LEDGER_FORMAT = "ouchi-ledger/14";
export const V13_LEDGER_FORMAT = "ouchi-ledger/13";
export const V12_LEDGER_FORMAT = "ouchi-ledger/12";
export const V11_LEDGER_FORMAT = "ouchi-ledger/11";
export const V10_LEDGER_FORMAT = "ouchi-ledger/10";
export const V9_LEDGER_FORMAT = "ouchi-ledger/9";
export const V8_LEDGER_FORMAT = "ouchi-ledger/8";
export const V7_LEDGER_FORMAT = "ouchi-ledger/7";
export const V6_LEDGER_FORMAT = "ouchi-ledger/6";
export const V5_LEDGER_FORMAT = "ouchi-ledger/5";
export const V4_LEDGER_FORMAT = "ouchi-ledger/4";
export const PREVIOUS_LEDGER_FORMAT = "ouchi-ledger/3";
export const V2_LEDGER_FORMAT = "ouchi-ledger/2";
export const LEGACY_LEDGER_FORMAT = "ouchi-ledger/1";

export type RecordValue = Record<string, unknown>;

export class YAMLDataSourceError extends Error {
  readonly issues: ValidationIssue[];

  constructor(message: string, issues: ValidationIssue[] = []) {
    super(message);
    this.name = "YAMLDataSourceError";
    this.issues = issues;
  }
}

export function isRecord(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function requiredArray(
  root: RecordValue,
  key: string,
  issues: ValidationIssue[],
): unknown[] {
  const value = root[key];
  if (Array.isArray(value)) {
    return value;
  }
  issues.push({ path: key, message: `${key}は配列で指定してください` });
  return [];
}

export function requiredRecord(
  value: unknown,
  path: string,
  issues: ValidationIssue[],
): RecordValue {
  if (isRecord(value)) {
    return value;
  }
  issues.push({ path, message: `${path}はオブジェクトで指定してください` });
  return {};
}

export function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function nullableText(value: unknown): string | undefined {
  const normalized = text(value);
  return normalized || undefined;
}

export function normalizeAccent(value: unknown): string {
  return normalizeNetworkAccent(text(value));
}

export function nullableNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

export function interfaceKey(device: string, name: string): string {
  return `${device}\u0000${name}`;
}

export function formatIssues(issues: ValidationIssue[]): string {
  return issues
    .slice(0, 3)
    .map((issue) => `${issue.path}: ${issue.message}`)
    .join(" / ");
}

export function upgradeLegacyDocument(
  root: RecordValue,
): RecordValue {
  if (root.format !== LEGACY_LEDGER_FORMAT) {
    return root;
  }
  const relationNames: RecordValue[] = [];
  const byName = new Map<string, RecordValue>();
  const relations = (Array.isArray(root.relations) ? root.relations : []).map(
    (item) => {
      if (!isRecord(item)) {
        return item;
      }
      const relationName = text(item.tag) || "未分類";
      if (!byName.has(relationName)) {
        const definition: RecordValue = {
          name: relationName,
          color: text(item.color),
        };
        byName.set(relationName, definition);
        relationNames.push(definition);
      }
      return {
        from: item.from,
        to: item.to,
        relationName,
        fromLabel: text(item.fromLabel),
        toLabel: text(item.toLabel),
      };
    },
  );
  return {
    ...root,
    format: PREVIOUS_LEDGER_FORMAT,
    relationNames,
    relations,
  };
}

function expandLegacyLabel(
  template: string | null | undefined,
  placeholder: unknown,
): string {
  const normalizedTemplate = template?.trim() ?? "";
  if (!normalizedTemplate) {
    return "";
  }
  const value = text(placeholder) || "-";
  return normalizedTemplate.split("{}").join(value);
}

/**
 * One-step upgrade from ouchi-ledger/2: relation-name label templates are
 * expanded into free-text labels on each relation.
 */
export function upgradeV2Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V2_LEDGER_FORMAT) {
    return root;
  }
  const definitions = new Map<string, RecordValue>();
  const relationNames = (
    Array.isArray(root.relationNames) ? root.relationNames : []
  ).map((item) => {
    if (!isRecord(item)) {
      return item;
    }
    const name = text(item.name);
    if (name && !definitions.has(name)) {
      definitions.set(name, item);
    }
    return {
      name: item.name,
      color: item.color,
    };
  });
  const relations = (Array.isArray(root.relations) ? root.relations : []).map(
    (item) => {
      if (!isRecord(item)) {
        return item;
      }
      const definition = definitions.get(text(item.relationName));
      return {
        from: item.from,
        to: item.to,
        relationName: item.relationName,
        fromLabel: expandLegacyLabel(
          definition ? nullableText(definition.fromLabel) : null,
          item.fromPlaceholder,
        ),
        toLabel: expandLegacyLabel(
          definition ? nullableText(definition.toLabel) : null,
          item.toPlaceholder,
        ),
      };
    },
  );
  return {
    ...root,
    format: PREVIOUS_LEDGER_FORMAT,
    relationNames,
    relations,
  };
}

/**
 * One-step upgrade from ouchi-ledger/3: memberships become named
 * interfaces (eth0, eth1, ... per device), relation endpoints resolve
 * to interfaces (shared-network heuristic, mirroring the server), and
 * services point at the interface on their network.
 */
export function upgradeV3Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== PREVIOUS_LEDGER_FORMAT) {
    return root;
  }
  const interfacesByDevice = new Map<
    string,
    Array<{ name: string; network: string | null }>
  >();
  const devices = (Array.isArray(root.devices) ? root.devices : []).map(
    (item) => {
      if (!isRecord(item)) {
        return item;
      }
      const hostname = text(item.hostname);
      const memberships = Array.isArray(item.memberships)
        ? item.memberships
        : [];
      const interfaces = memberships.map((membership, index) => {
        if (!isRecord(membership)) {
          return membership;
        }
        return {
          name: `eth${index}`,
          network: nullableText(membership.network) ?? null,
          ip: membership.ip ?? null,
        };
      });
      interfacesByDevice.set(
        hostname,
        interfaces.map((iface) => ({
          name: text((iface as RecordValue).name),
          network:
            typeof (iface as RecordValue).network === "string"
              ? ((iface as RecordValue).network as string)
              : null,
        })),
      );
      const { memberships: _memberships, ...rest } = item;
      return { ...rest, interfaces };
    },
  );
  const resolveEndpoint = (
    hostname: string,
    otherHostname: string,
  ): string => {
    const own = interfacesByDevice.get(hostname) ?? [];
    if (own.length <= 1) {
      return own[0]?.name ?? "eth0";
    }
    const otherNetworks = new Set(
      (interfacesByDevice.get(otherHostname) ?? [])
        .map((iface) => iface.network)
        .filter((network) => network !== null),
    );
    const shared = own.find(
      (iface) => iface.network !== null && otherNetworks.has(iface.network),
    );
    return (shared ?? own[0]).name;
  };
  const relations = (Array.isArray(root.relations) ? root.relations : []).map(
    (item) => {
      if (!isRecord(item)) {
        return item;
      }
      const from = text(item.from);
      const to = text(item.to);
      return {
        from: { device: from, interface: resolveEndpoint(from, to) },
        to: { device: to, interface: resolveEndpoint(to, from) },
        relationName: item.relationName,
        ...(item.fromLabel ? { fromLabel: item.fromLabel } : {}),
        ...(item.toLabel ? { toLabel: item.toLabel } : {}),
      };
    },
  );
  const services = (Array.isArray(root.services) ? root.services : []).map(
    (item) => {
      if (!isRecord(item)) {
        return item;
      }
      const device = text(item.device);
      const network = text(item.network);
      const match = (interfacesByDevice.get(device) ?? []).find(
        (iface) => iface.network === network,
      );
      const { network: _network, ...rest } = item;
      return { ...rest, interface: match?.name ?? "" };
    },
  );
  return {
    ...root,
    format: V4_LEDGER_FORMAT,
    devices,
    relations,
    services,
  };
}

/**
 * One-step upgrade from ouchi-ledger/4: interfaces gain an optional
 * MAC address. /4 documents carry no MAC values, so the step only
 * advances the format marker.
 */
export function upgradeV4Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V4_LEDGER_FORMAT) {
    return root;
  }
  return {
    ...root,
    format: V5_LEDGER_FORMAT,
  };
}

/**
 * One-step upgrade from ouchi-ledger/5: the interface label is
 * dropped (displayed nowhere; endpoint notes live on relations).
 * The step strips the field from every device's interfaces.
 */
export function upgradeV5Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V5_LEDGER_FORMAT) {
    return root;
  }
  const devices = (Array.isArray(root.devices) ? root.devices : []).map(
    (item) => {
      if (!isRecord(item)) {
        return item;
      }
      const interfaces = (
        Array.isArray(item.interfaces) ? item.interfaces : []
      ).map((iface) => {
        if (!isRecord(iface)) {
          return iface;
        }
        const { label: _label, ...rest } = iface;
        return rest;
      });
      return { ...item, interfaces };
    },
  );
  return {
    ...root,
    format: V6_LEDGER_FORMAT,
    devices,
  };
}

/**
 * One-step upgrade from ouchi-ledger/6: the network accent becomes a
 * free CSS color, so the five legacy tone names convert to the palette
 * hex values they used to name. Other values pass through unchanged.
 */
export function upgradeV6Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V6_LEDGER_FORMAT) {
    return root;
  }
  const networks = (Array.isArray(root.networks) ? root.networks : []).map(
    (item) => {
      if (!isRecord(item) || typeof item.accent !== "string") {
        return item;
      }
      const converted =
        LEGACY_ACCENT_COLORS[item.accent.trim().toLowerCase()];
      return converted ? { ...item, accent: converted } : item;
    },
  );
  return {
    ...root,
    format: V7_LEDGER_FORMAT,
    networks,
  };
}

/**
 * One-step upgrade from ouchi-ledger/7: devices drop the derived isVm
 * flag (the category alone says whether a device is a VM), so the key
 * is stripped from every device.
 */
/**
 * One-step upgrade from ouchi-ledger/8: relation names gain endpoint
 * shapes. Documents without them validate against the defaults, so
 * this step only advances the format.
 */
export function upgradeV8Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V8_LEDGER_FORMAT) {
    return root;
  }
  return {
    ...root,
    format: V9_LEDGER_FORMAT,
  };
}

/**
 * One-step upgrade from ouchi-ledger/9: relations gain an optional
 * properties map (the device/service memo). Documents without it
 * validate against the empty default, so this step only advances
 * the format.
 */
export function upgradeV9Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V9_LEDGER_FORMAT) {
    return root;
  }
  return {
    ...root,
    format: V10_LEDGER_FORMAT,
  };
}

/**
 * One-step upgrade from ouchi-ledger/10: networks and settings gain an
 * optional properties map (the network memo and the ouchi memo), and
 * the network array order becomes the display order. Documents
 * without the new keys validate against the empty defaults, so this
 * step only advances the format.
 */
export function upgradeV10Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V10_LEDGER_FORMAT) {
    return root;
  }
  return {
    ...root,
    format: V11_LEDGER_FORMAT,
  };
}

export function upgradeV11Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V11_LEDGER_FORMAT) {
    return root;
  }
  return {
    ...root,
    format: V12_LEDGER_FORMAT,
  };
}

/**
 * One-step upgrade from ouchi-ledger/12: relations gain an optional
 * structured destination port and protocol (a pair; both absent means
 * unspecified). Existing documents carry neither key, which /13 reads
 * unchanged, so this step only advances the format.
 */
export function upgradeV12Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V12_LEDGER_FORMAT) {
    return root;
  }
  return {
    ...root,
    format: V13_LEDGER_FORMAT,
  };
}

/**
 * One-step upgrade from ouchi-ledger/13: the ledger gains projects.
 * A projects list appears holding the single default project, and
 * every entity implicitly belongs to it (an entity names its project
 * with an optional project key only when it is not the first project
 * in the list), so this step only adds the list and advances the
 * format. The demo data source ignores project assignments; they
 * matter to the server import.
 */
export function upgradeV13Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V13_LEDGER_FORMAT) {
    return root;
  }
  return {
    ...root,
    format: V14_LEDGER_FORMAT,
    projects: [{ name: "デフォルト" }],
  };
}

/**
 * One-step upgrade from ouchi-ledger/14: interfaces gain an optional
 * properties memo map. Existing documents carry no such key, which
 * /15 reads as an empty map, so this step only advances the format.
 */
export function upgradeV14Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V14_LEDGER_FORMAT) {
    return root;
  }
  return {
    ...root,
    format: V15_LEDGER_FORMAT,
  };
}

export function upgradeV15Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V15_LEDGER_FORMAT) {
    return root;
  }
  // /16 is one document per project. The demo renders a single
  // board, so the first project becomes the document's project and
  // everything else carries over (per-entity project keys, when
  // present, are ignored by the demo parser).
  const projects = Array.isArray(root.projects) ? root.projects : [];
  const first = isRecord(projects[0]) ? projects[0] : {};
  const { projects: _projects, ...rest } = root;
  return {
    ...rest,
    format: V16_LEDGER_FORMAT,
    project: text(first.name) || "デフォルト",
  };
}

/**
 * /17 adds the project color (settings.color). /16 documents carry
 * none; the parser derives it from the project name, so this step
 * only advances the format.
 */
export function upgradeV16Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V16_LEDGER_FORMAT) {
    return root;
  }
  return {
    ...root,
    format: V17_LEDGER_FORMAT,
  };
}

/**
 * /18 keys every cross-reference by the row's primary-key id instead
 * of by name, and drops the service subdomain and enabled flag. A
 * /17 document carries no ids, so sequential document-local ids are
 * assigned in array order and every name reference is rewritten
 * through them. A service whose petname is empty inherits its
 * subdomain as its name. Unresolvable references become 0.
 */
export function upgradeV17Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V17_LEDGER_FORMAT) {
    return root;
  }
  const list = (value: unknown): unknown[] =>
    Array.isArray(value) ? value : [];
  const networkIdByName = new Map<string, number>();
  const networks = list(root.networks).map((item, index) => {
    if (!isRecord(item)) {
      return item;
    }
    const id = index + 1;
    if (text(item.name)) {
      networkIdByName.set(text(item.name), id);
    }
    return { ...item, id };
  });
  const deviceIdByHostname = new Map<string, number>();
  const interfaceIdByKey = new Map<string, number>();
  let interfaceSeq = 0;
  const devices = list(root.devices).map((item, index) => {
    if (!isRecord(item)) {
      return item;
    }
    const id = index + 1;
    const hostname = text(item.hostname);
    if (hostname) {
      deviceIdByHostname.set(hostname, id);
    }
    const interfaces = list(item.interfaces).map((iface) => {
      if (!isRecord(iface)) {
        return iface;
      }
      interfaceSeq += 1;
      if (hostname && text(iface.name)) {
        interfaceIdByKey.set(
          interfaceKey(hostname, text(iface.name)),
          interfaceSeq,
        );
      }
      const networkName = nullableText(iface.network);
      return {
        ...iface,
        id: interfaceSeq,
        network:
          networkName === undefined
            ? null
            : networkIdByName.get(networkName) ?? null,
      };
    });
    return { ...item, id, interfaces };
  });
  const relationNameIdByName = new Map<string, number>();
  const relationNames = list(root.relationNames).map((item, index) => {
    if (!isRecord(item)) {
      return item;
    }
    const id = index + 1;
    if (text(item.name)) {
      relationNameIdByName.set(text(item.name), id);
    }
    return { ...item, id };
  });
  const serviceIdBySubdomain = new Map<string, number>();
  const services = list(root.services).map((item, index) => {
    if (!isRecord(item)) {
      return item;
    }
    const id = index + 1;
    const subdomain = text(item.subdomain);
    if (subdomain) {
      serviceIdBySubdomain.set(subdomain, id);
      serviceIdBySubdomain.set(subdomain.toLowerCase(), id);
    }
    const deviceName = text(item.device);
    const upgraded: RecordValue = {
      ...item,
      id,
      device: deviceIdByHostname.get(deviceName) ?? 0,
      interface:
        interfaceIdByKey.get(
          interfaceKey(deviceName, text(item.interface)),
        ) ?? 0,
      petname:
        typeof item.petname === "string" && item.petname.trim()
          ? item.petname
          : subdomain,
    };
    delete upgraded.subdomain;
    delete upgraded.enabled;
    return upgraded;
  });
  const endpoint = (value: unknown): unknown => {
    if (!isRecord(value)) {
      return value;
    }
    if (text(value.service)) {
      return {
        service: serviceIdBySubdomain.get(text(value.service)) ?? 0,
      };
    }
    const deviceName = text(value.device);
    return {
      device: deviceIdByHostname.get(deviceName) ?? 0,
      interface:
        interfaceIdByKey.get(
          interfaceKey(deviceName, text(value.interface)),
        ) ?? 0,
    };
  };
  const relations = list(root.relations).map((item) => {
    if (!isRecord(item)) {
      return item;
    }
    return {
      ...item,
      from: endpoint(item.from),
      to: endpoint(item.to),
      relationName:
        relationNameIdByName.get(text(item.relationName)) ?? 0,
    };
  });
  const sshKeyIdByPublicKey = new Map<string, number>();
  const sshKeys = list(root.sshKeys).map((item, index) => {
    if (!isRecord(item)) {
      return item;
    }
    const id = index + 1;
    if (text(item.publicKey)) {
      sshKeyIdByPublicKey.set(text(item.publicKey), id);
    }
    return { ...item, id };
  });
  const deviceKeys = list(root.deviceKeys).map((item) => {
    if (!isRecord(item)) {
      return item;
    }
    return {
      device: deviceIdByHostname.get(text(item.device)) ?? 0,
      sshKey: sshKeyIdByPublicKey.get(text(item.publicKey)) ?? 0,
    };
  });
  return {
    ...root,
    format: LEDGER_FORMAT,
    networks,
    devices,
    relationNames,
    relations,
    services,
    sshKeys,
    deviceKeys,
  };
}

export function lineEndpointShape(value: unknown): PortalLineEndpointShape {
  return isLineEndpointShape(value) ? value : "circle";
}

export function upgradeV7Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V7_LEDGER_FORMAT) {
    return root;
  }
  const devices = (Array.isArray(root.devices) ? root.devices : []).map(
    (item) => {
      if (!isRecord(item)) {
        return item;
      }
      const { isVm: _isVm, ...rest } = item;
      return rest;
    },
  );
  return {
    ...root,
    format: V8_LEDGER_FORMAT,
    devices,
  };
}

/**
 * One-step upgrade from ouchi-ledger/18: devices gain the
 * connect-menu switches (sshEnabled, adminWeb*) as optional
 * keys; nothing structural changes, so this only re-stamps.
 * The format still advances so a pre-/19 reader cannot
 * silently drop the new keys on a round trip (API governance
 * review, 2026-12-09).
 */
export function upgradeV18Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V18_LEDGER_FORMAT) {
    return root;
  }
  return { ...root, format: V19_LEDGER_FORMAT };
}

/**
 * One-step upgrade from ouchi-ledger/19: entities gain the
 * registry maps (pluginProperties and instructionProperties),
 * and the device key infoInterface is renamed to
 * managementInterface in the same step. The format still
 * advances so a pre-/20 reader cannot silently drop
 * pluginProperties on a round trip and lose the registry
 * (API governance review, 2026-12-09).
 */
/**
 * Renames the device key for the designated management interface —
 * infoInterface becomes managementInterface — as the concept itself
 * is renamed from 情報取得I/F to 管理I/F. Devices without the old
 * key pass through untouched.
 */
function renameInfoInterfaceKey(root: RecordValue): RecordValue {
  if (!Array.isArray(root.devices)) {
    return root;
  }
  const devices = root.devices.map((device) => {
    if (
      typeof device !== "object" ||
      device === null ||
      Array.isArray(device)
    ) {
      return device;
    }
    const record = device as RecordValue;
    if (!Object.hasOwn(record, "infoInterface")) {
      return device;
    }
    const next: RecordValue = {
      ...record,
      managementInterface: record.infoInterface,
    };
    delete next.infoInterface;
    return next;
  });
  return { ...root, devices };
}

export function upgradeV19Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V19_LEDGER_FORMAT) {
    return root;
  }
  // The /20 step carries both changes of this cycle in one step:
  // entities gain the registry maps (pluginProperties /
  // instructionProperties; nothing to rewrite for them), and the
  // device key infoInterface is renamed to managementInterface in
  // the same step. The next step then finalizes the cycle as
  // /21, the released marker (user decision, 2026-12-10).
  return {
    ...renameInfoInterfaceKey(root),
    format: V20_LEDGER_FORMAT,
  };
}

/**
 * One-step upgrade from ouchi-ledger/20: the format is
 * finalized as /21 with the content the /20 cycle settled (the
 * registry maps and the managementInterface rename). Interim
 * /20 documents written before the rename was folded in may
 * still carry the old infoInterface device key; rename it on
 * the way through. /20 was never a released format, but its
 * documents stay importable (user decision, 2026-12-10).
 */
export function upgradeV20Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V20_LEDGER_FORMAT) {
    return root;
  }
  return {
    ...renameInfoInterfaceKey(root),
    format: V21_LEDGER_FORMAT,
  };
}

/**
 * One-step upgrade from ouchi-ledger/21: devices gain the
 * optional jumpDevice key (the ledger id of a jump/bastion
 * device in the same project; absent = direct connection).
 * Nothing to rewrite — pre-/22 documents simply have no jump
 * device — but the format advances so a pre-/22 reader does
 * not silently drop jumpDevice on a round trip.
 */
export function upgradeV21Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V21_LEDGER_FORMAT) {
    return root;
  }
  return { ...root, format: V22_LEDGER_FORMAT };
}

/**
 * One-step upgrade from ouchi-ledger/22: services gain the
 * optional forwardInterface / forwardPort pair (the ledger id
 * of a forward-source interface in the same project and the
 * forwarded port; absent = no forward). Nothing to rewrite —
 * pre-/23 documents simply have no forward source — but the
 * format advances so a pre-/23 reader does not silently drop
 * the pair on a round trip.
 */
export function upgradeV22Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V22_LEDGER_FORMAT) {
    return root;
  }
  return { ...root, format: V23_LEDGER_FORMAT };
}

/**
 * One-step upgrade from ouchi-ledger/23: networks gain the
 * optional kind key (local / trunk / internet / vpn; absent =
 * local). Nothing to rewrite — pre-/24 documents simply have
 * no kind — but the format advances so a pre-/24 reader does
 * not silently drop a non-local kind on a round trip.
 */
export function upgradeV23Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V23_LEDGER_FORMAT) {
    return root;
  }
  return { ...root, format: V24_LEDGER_FORMAT };
}

/**
 * One-step upgrade from ouchi-ledger/24: devices gain the
 * optional adminForwardInterface / adminForwardPort pair (the
 * ledger id of an admin-web forward-source interface in the
 * same project and the forwarded port; absent = direct).
 * Nothing to rewrite — pre-/25 documents simply have no admin
 * forward source — but the format advances so a pre-/25 reader
 * does not silently drop the pair on a round trip.
 */
export function upgradeV24Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V24_LEDGER_FORMAT) {
    return root;
  }
  return { ...root, format: V25_LEDGER_FORMAT };
}

/**
 * One-step upgrade from ouchi-ledger/25: devices and services
 * gain the optional announcement key (absent = none). Nothing
 * to rewrite, but the format advances so a pre-/26 reader does
 * not silently drop it on a round trip.
 */
export function upgradeV25Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V25_LEDGER_FORMAT) {
    return root;
  }
  return { ...root, format: V26_LEDGER_FORMAT };
}

/**
 * One-step upgrade from ouchi-ledger/26: the network kind key
 * (local / trunk / internet / vpn) is retired in favour of an
 * optional iconKey (a PortalIconReference; absent = default
 * icon). Non-local kinds convert to the icon they used to
 * derive; local (or absent) becomes no iconKey. An unknown
 * kind, or a kind beside an iconKey, is left in place so
 * validation rejects it instead of silently dropping it.
 * /27 also makes services device-subordinate with a
 * required device key (interface alone is not a /27 shape).
 * A pre-/27 service must name its interface: the device is
 * derived from that interface's owner below, and a missing
 * interface is stamped 0 so validation rejects it.
 */
export function upgradeV26Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V26_LEDGER_FORMAT) {
    return root;
  }
  const iconByKind: Record<string, string> = {
    trunk: "iconify:mdi:transit-connection-variant",
    internet: "iconify:mdi:web",
    vpn: "iconify:mdi:shield-lock-outline",
  };
  const networks = (Array.isArray(root.networks) ? root.networks : []).map((item) => {
    if (!isRecord(item) || !Object.hasOwn(item, "kind")) {
      return item;
    }
    if (item.kind === "local" && item.iconKey === undefined) {
      const { kind: _kind, ...rest } = item;
      return rest;
    }
    const iconKey =
      typeof item.kind === "string" ? iconByKind[item.kind] : undefined;
    if (iconKey && item.iconKey === undefined) {
      const { kind: _kind, ...rest } = item;
      return { ...rest, iconKey };
    }
    return item;
  });
  // Pre-/27 services name their interface and the device
  // is derived from its owner; a missing interface is
  // stamped 0 so validation rejects it instead of reading
  // the service as a device-only /27 shape.
  const deviceByInterface = new Map<unknown, unknown>();
  for (const device of (Array.isArray(root.devices) ? root.devices : [])) {
    if (!isRecord(device)) {
      continue;
    }
    for (const iface of (Array.isArray(device.interfaces) ? device.interfaces : [])) {
      if (isRecord(iface)) {
        deviceByInterface.set(iface.id, device.id);
      }
    }
  }
  const services = (Array.isArray(root.services) ? root.services : []).map((item) => {
    if (!isRecord(item)) {
      return item;
    }
    const missing = (value: unknown) =>
      value === undefined || value === null;
    if (missing(item.interface)) {
      return { ...item, interface: 0 };
    }
    if (missing(item.device)) {
      return {
        ...item,
        device: deviceByInterface.get(item.interface) ?? 0,
      };
    }
    return item;
  });
  return { ...root, networks, services, format: V27_LEDGER_FORMAT };
}

/**
 * One-step upgrade from ouchi-ledger/27: the device
 * monitoring switch splits into activeEnabled (reachability)
 * and statusEnabled (status / info). A pre-/28 monitorEnabled
 * sets both: false becomes the pair of false keys, true is
 * dropped as the default. A device already carrying either
 * new key is left as written; the data source resolves the
 * combination (a specified monitorEnabled sets both there).
 */
export function upgradeV27Document(
  root: RecordValue,
): RecordValue {
  if (root.format !== V27_LEDGER_FORMAT) {
    return root;
  }
  const devices = (Array.isArray(root.devices) ? root.devices : []).map(
    (item) => {
      if (
        !isRecord(item) ||
        !Object.hasOwn(item, "monitorEnabled") ||
        Object.hasOwn(item, "activeEnabled") ||
        Object.hasOwn(item, "statusEnabled")
      ) {
        return item;
      }
      const { monitorEnabled, ...rest } = item;
      return monitorEnabled === false
        ? { ...rest, activeEnabled: false, statusEnabled: false }
        : rest;
    },
  );
  return { ...root, devices, format: V28_LEDGER_FORMAT };
}
