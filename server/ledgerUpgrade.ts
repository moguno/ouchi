import { LEGACY_ACCENT_COLORS } from "../src/portal/colorValue";
import {
  DEFAULT_PROJECT_NAME,
  LEDGER_FORMAT,
  LEGACY_LEDGER_FORMAT,
  PREVIOUS_LEDGER_FORMAT,
  V10_LEDGER_FORMAT,
  V11_LEDGER_FORMAT,
  V12_LEDGER_FORMAT,
  V13_LEDGER_FORMAT,
  V14_LEDGER_FORMAT,
  V16_LEDGER_FORMAT,
  V17_LEDGER_FORMAT,
  V18_LEDGER_FORMAT,
  V19_LEDGER_FORMAT,
  V20_LEDGER_FORMAT,
  V21_LEDGER_FORMAT,
  V22_LEDGER_FORMAT,
  V23_LEDGER_FORMAT,
  V24_LEDGER_FORMAT,
  V25_LEDGER_FORMAT,
  V26_LEDGER_FORMAT,
  V27_LEDGER_FORMAT,
  V28_LEDGER_FORMAT,
  V15_LEDGER_FORMAT,
  V2_LEDGER_FORMAT,
  V4_LEDGER_FORMAT,
  V5_LEDGER_FORMAT,
  V6_LEDGER_FORMAT,
  V7_LEDGER_FORMAT,
  V8_LEDGER_FORMAT,
  V9_LEDGER_FORMAT,
} from "./ledgerTypes";
import type {
  LedgerDevice,
  LedgerDocument,
  LedgerInterface,
  LedgerNetwork,
  LedgerRelation,
  LedgerRelationName,
  LedgerService,
  RecordValue,
} from "./ledgerTypes";
import {
  arrayValue,
  isRecord,
  nullablePetname,
  nullableText,
  textValue,
} from "./ledgerValues";

/**
 * One-step YAML migration from ouchi-ledger/1 to ouchi-ledger/2.
 *
 * Legacy rows own their tag/colour/labels. Grouping them by tag yields the
 * same definitions as DB migration 004, including first-row-wins metadata.
 */
export function upgradeLegacyLedgerDocument(
  root: RecordValue,
): RecordValue {
  if (root.format !== LEGACY_LEDGER_FORMAT) {
    return root;
  }
  const relationNames: Array<RecordValue> = [];
  const byName = new Map<string, RecordValue>();
  const relations = arrayValue(root.relations).map((item) => {
    if (!isRecord(item)) {
      return item;
    }
    const name =
      textValue(item.tag) || "未分類";
    if (!byName.has(name)) {
      const relationName: RecordValue = {
        name,
        color: textValue(item.color),
        fromLabel: nullableText(item.fromLabel),
        toLabel: nullableText(item.toLabel),
      };
      byName.set(name, relationName);
      relationNames.push(relationName);
    }
    return {
      from: item.from,
      to: item.to,
      relationName: name,
      fromPlaceholder: nullableText(item.fromPlaceholder),
      toPlaceholder: nullableText(item.toPlaceholder),
    };
  });
  return {
    ...root,
    format: V2_LEDGER_FORMAT,
    relationNames,
    relations,
  };
}

/**
 * Expand a /2 relation-name label template into a per-relation label,
 * mirroring the API's resolution rule: every {} receives the trimmed
 * placeholder value, an empty value becomes "-", and an empty template
 * yields an empty label (the display falls back to the relation name).
 */
function expandLegacyLabel(
  template: string | null,
  placeholder: unknown,
): string {
  const normalizedTemplate = template?.trim() ?? "";
  if (!normalizedTemplate) {
    return "";
  }
  const value = textValue(placeholder) || "-";
  return normalizedTemplate.split("{}").join(value);
}

/**
 * One-step YAML migration from ouchi-ledger/2 to ouchi-ledger/3.
 *
 * Relation names become pure categories (name + colour); their label
 * templates are expanded into free-text labels on each relation, and the
 * placeholder values are dropped.
 */
export function upgradeV2LedgerDocument(
  root: RecordValue,
): RecordValue {
  if (root.format !== V2_LEDGER_FORMAT) {
    return root;
  }
  const definitions = new Map<string, RecordValue>();
  const relationNames = arrayValue(root.relationNames).map((item) => {
    if (!isRecord(item)) {
      return item;
    }
    const name = textValue(item.name);
    if (name && !definitions.has(name)) {
      definitions.set(name, item);
    }
    return {
      name: item.name,
      color: item.color,
    };
  });
  const relations = arrayValue(root.relations).map((item) => {
    if (!isRecord(item)) {
      return item;
    }
    const definition = definitions.get(textValue(item.relationName));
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
  });
  return {
    ...root,
    format: PREVIOUS_LEDGER_FORMAT,
    relationNames,
    relations,
  };
}

/**
 * One-step YAML migration from ouchi-ledger/3 to ouchi-ledger/4.
 *
 * Memberships become interfaces: each device's memberships are named
 * eth0, eth1, ... in order, keeping network, IP and label. Relation
 * endpoints (device hostnames in /3) are resolved to interfaces: a
 * device with a single interface uses it; otherwise the pair sharing a
 * network wins (the shared-segment heuristic, mirroring DB migration
 * 007); otherwise the first interface. Services referenced their
 * membership by (device, network) and now reference the interface that
 * sits on that network.
 */
export function upgradeV3LedgerDocument(
  root: RecordValue,
): RecordValue {
  if (root.format !== PREVIOUS_LEDGER_FORMAT) {
    return root;
  }
  const interfacesByDevice = new Map<
    string,
    Array<{ name: string; network: string | null }>
  >();
  const devices = arrayValue(root.devices).map((item) => {
    if (!isRecord(item)) {
      return item;
    }
    const hostname = textValue(item.hostname);
    const interfaces = arrayValue(item.memberships).map(
      (membership, index) => {
        if (!isRecord(membership)) {
          return membership;
        }
        return {
          name: `eth${index}`,
          network: nullableText(membership.network),
          ip: membership.ip ?? null,
        };
      },
    );
    interfacesByDevice.set(
      hostname,
      interfaces.map((iface) => ({
        name: textValue((iface as RecordValue).name),
        network: nullableText((iface as RecordValue).network),
      })),
    );
    const { memberships: _memberships, ...rest } = item;
    return { ...rest, interfaces };
  });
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
  const relations = arrayValue(root.relations).map((item) => {
    if (!isRecord(item)) {
      return item;
    }
    const from = textValue(item.from);
    const to = textValue(item.to);
    return {
      from: { device: from, interface: resolveEndpoint(from, to) },
      to: { device: to, interface: resolveEndpoint(to, from) },
      relationName: item.relationName,
      ...(item.fromLabel ? { fromLabel: item.fromLabel } : {}),
      ...(item.toLabel ? { toLabel: item.toLabel } : {}),
    };
  });
  const services = arrayValue(root.services).map((item) => {
    if (!isRecord(item)) {
      return item;
    }
    const device = textValue(item.device);
    const network = textValue(item.network);
    const match = (interfacesByDevice.get(device) ?? []).find(
      (iface) => iface.network === network,
    );
    const { network: _network, ...rest } = item;
    return {
      ...rest,
      interface: match?.name ?? "",
    };
  });
  return {
    ...root,
    format: V4_LEDGER_FORMAT,
    devices,
    relations,
    services,
  };
}

/**
 * One-step YAML migration from ouchi-ledger/4 to ouchi-ledger/5.
 *
 * Interfaces gain an optional MAC address. /4 documents carry no MAC
 * values, so the step only advances the format marker; parsing fills
 * the missing field with null.
 */
export function upgradeV4LedgerDocument(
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
 * One-step YAML migration from ouchi-ledger/5 to ouchi-ledger/6.
 *
 * The interface label is dropped: it was displayed nowhere, and
 * endpoint notes belong to relation labels. The step strips the
 * field from every device's interfaces.
 */
export function upgradeV5LedgerDocument(
  root: RecordValue,
): RecordValue {
  if (root.format !== V5_LEDGER_FORMAT) {
    return root;
  }
  const devices = arrayValue(root.devices).map((item) => {
    if (!isRecord(item)) {
      return item;
    }
    const interfaces = arrayValue(item.interfaces).map((iface) => {
      if (!isRecord(iface)) {
        return iface;
      }
      const { label: _label, ...rest } = iface;
      return rest;
    });
    return { ...item, interfaces };
  });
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
export function upgradeV6LedgerDocument(
  root: RecordValue,
): RecordValue {
  if (root.format !== V6_LEDGER_FORMAT) {
    return root;
  }
  const networks = arrayValue(root.networks).map((item) => {
    if (!isRecord(item) || typeof item.accent !== "string") {
      return item;
    }
    const converted =
      LEGACY_ACCENT_COLORS[item.accent.trim().toLowerCase()];
    return converted ? { ...item, accent: converted } : item;
  });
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
export function upgradeV7LedgerDocument(
  root: RecordValue,
): RecordValue {
  if (root.format !== V7_LEDGER_FORMAT) {
    return root;
  }
  const devices = arrayValue(root.devices).map((item) => {
    if (!isRecord(item)) {
      return item;
    }
    const { isVm: _isVm, ...rest } = item;
    return rest;
  });
  return {
    ...root,
    format: V8_LEDGER_FORMAT,
    devices,
  };
}

/**
 * One-step upgrade from ouchi-ledger/8: relation names gain endpoint
 * shapes. Documents without them validate against the defaults, so
 * this step only advances the format.
 */
export function upgradeV8LedgerDocument(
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
export function upgradeV9LedgerDocument(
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
export function upgradeV10LedgerDocument(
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

/**
 * One-step upgrade from ouchi-ledger/11: relation endpoints may be
 * services ({ service: subdomain }) as well as interfaces
 * ({ device, interface }). Existing documents name only interfaces,
 * which /12 reads unchanged, so this step only advances the format.
 */
export function upgradeV11LedgerDocument(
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
 * One-step upgrade from ouchi-ledger/12: /13 added an optional
 * structured destination port and protocol to relations (abolished
 * again in 2026-12; the importer now ignores those keys). Existing
 * documents carry neither key, so this step only advances the format.
 */
export function upgradeV12LedgerDocument(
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
 * format.
 */
export function upgradeV13LedgerDocument(
  root: RecordValue,
): RecordValue {
  if (root.format !== V13_LEDGER_FORMAT) {
    return root;
  }
  return {
    ...root,
    format: V14_LEDGER_FORMAT,
    projects: [{ name: DEFAULT_PROJECT_NAME }],
  };
}

export function upgradeV14LedgerDocument(
  root: RecordValue,
): RecordValue {
  if (root.format !== V14_LEDGER_FORMAT) {
    return root;
  }
  // /15 only adds the optional interface properties key; documents
  // without it parse with empty properties, so nothing to rewrite.
  return {
    ...root,
    format: V15_LEDGER_FORMAT,
  };
}

const PROJECT_COLLECTIONS = [
  "networks",
  "devices",
  "relationNames",
  "relations",
  "services",
] as const;

/**
 * Splits a flat /15 document into one /16 document per project.
 * /15 keeps every project in a single document; /16 gives each
 * project its own document so projects stay maximally independent.
 * The settings ouchi (title + global memo) belongs to the first
 * project, the domain is shared, and entities name their project
 * with the project key (absent = the first project). Documents of
 * any other format pass through as a single-element list.
 */
/**
 * /17 gives each project's document its color (settings.color,
 * decided at the project's creation from its name). /16 documents
 * carry no color; the value is derived from the project name when
 * the document is validated, so nothing needs rewriting here.
 */
export function upgradeV16LedgerDocument(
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
 * of by name, and drops the service subdomain and enabled flag (the
 * subdomain redirector they existed for was abandoned). A /17
 * document carries no ids, so sequential document-local ids are
 * assigned in array order and every name reference is rewritten
 * through them; the importer remaps them onto real row ids. A
 * service whose petname is empty inherits its subdomain as its name
 * so no service becomes nameless. Unresolvable references become 0,
 * which validation reports as missing.
 */
export function upgradeV17LedgerDocument(
  root: RecordValue,
): RecordValue {
  if (root.format !== V17_LEDGER_FORMAT) {
    return root;
  }
  const networkIdByName = new Map<string, number>();
  const networks = arrayValue(root.networks).map((item, index) => {
    if (!isRecord(item)) {
      return item;
    }
    const id = index + 1;
    if (textValue(item.name)) {
      networkIdByName.set(textValue(item.name), id);
    }
    return { ...item, id };
  });
  const deviceIdByHostname = new Map<string, number>();
  const interfaceIdByKey = new Map<string, number>();
  let interfaceSeq = 0;
  const devices = arrayValue(root.devices).map((item, index) => {
    if (!isRecord(item)) {
      return item;
    }
    const id = index + 1;
    const hostname = textValue(item.hostname);
    if (hostname) {
      deviceIdByHostname.set(hostname, id);
    }
    const interfaces = arrayValue(item.interfaces).map((iface) => {
      if (!isRecord(iface)) {
        return iface;
      }
      interfaceSeq += 1;
      if (hostname && textValue(iface.name)) {
        interfaceIdByKey.set(
          `${hostname}\u0000${textValue(iface.name)}`,
          interfaceSeq,
        );
      }
      const networkName = nullableText(iface.network);
      return {
        ...iface,
        id: interfaceSeq,
        network:
          networkName === null
            ? null
            : networkIdByName.get(networkName) ?? null,
      };
    });
    return { ...item, id, interfaces };
  });
  const relationNameIdByName = new Map<string, number>();
  const relationNames = arrayValue(root.relationNames).map((item, index) => {
    if (!isRecord(item)) {
      return item;
    }
    const id = index + 1;
    if (textValue(item.name)) {
      relationNameIdByName.set(textValue(item.name), id);
    }
    return { ...item, id };
  });
  const serviceIdBySubdomain = new Map<string, number>();
  const services = arrayValue(root.services).map((item, index) => {
    if (!isRecord(item)) {
      return item;
    }
    const id = index + 1;
    const subdomain = textValue(item.subdomain);
    if (subdomain) {
      serviceIdBySubdomain.set(subdomain, id);
      serviceIdBySubdomain.set(subdomain.toLowerCase(), id);
    }
    const deviceName = textValue(item.device);
    const upgraded: RecordValue = {
      ...item,
      id,
      device: deviceIdByHostname.get(deviceName) ?? 0,
      interface:
        interfaceIdByKey.get(
          `${deviceName}\u0000${textValue(item.interface)}`,
        ) ?? 0,
      petname: nullablePetname(item.petname) ?? subdomain,
    };
    delete upgraded.subdomain;
    delete upgraded.enabled;
    return upgraded;
  });
  const endpoint = (value: unknown): unknown => {
    if (!isRecord(value)) {
      return value;
    }
    if (textValue(value.service)) {
      return {
        service: serviceIdBySubdomain.get(textValue(value.service)) ?? 0,
      };
    }
    const deviceName = textValue(value.device);
    return {
      device: deviceIdByHostname.get(deviceName) ?? 0,
      interface:
        interfaceIdByKey.get(
          `${deviceName}\u0000${textValue(value.interface)}`,
        ) ?? 0,
    };
  };
  const relations = arrayValue(root.relations).map((item) => {
    if (!isRecord(item)) {
      return item;
    }
    return {
      ...item,
      from: endpoint(item.from),
      to: endpoint(item.to),
      relationName:
        relationNameIdByName.get(textValue(item.relationName)) ?? 0,
    };
  });
  const sshKeyIdByPublicKey = new Map<string, number>();
  const sshKeys = arrayValue(root.sshKeys).map((item, index) => {
    if (!isRecord(item)) {
      return item;
    }
    const id = index + 1;
    if (textValue(item.publicKey)) {
      sshKeyIdByPublicKey.set(textValue(item.publicKey), id);
    }
    return { ...item, id };
  });
  const deviceKeys = arrayValue(root.deviceKeys).map((item) => {
    if (!isRecord(item)) {
      return item;
    }
    return {
      device: deviceIdByHostname.get(textValue(item.device)) ?? 0,
      sshKey: sshKeyIdByPublicKey.get(textValue(item.publicKey)) ?? 0,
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

export function splitV15LedgerDocuments(
  root: RecordValue,
): RecordValue[] {
  if (root.format !== V15_LEDGER_FORMAT) {
    return [root];
  }
  const settings = isRecord(root.settings) ? root.settings : {};
  const projectList =
    Array.isArray(root.projects) && root.projects.length > 0
      ? root.projects
      : [{ name: DEFAULT_PROJECT_NAME }];
  const names = projectList.map((item) =>
    isRecord(item)
      ? textValue(item.name) || DEFAULT_PROJECT_NAME
      : DEFAULT_PROJECT_NAME,
  );
  const firstName = names[0];
  const projectOf = (entity: unknown): string => {
    if (!isRecord(entity)) {
      return firstName;
    }
    const name = textValue(entity.project);
    return name && names.includes(name) ? name : firstName;
  };
  const strip = (entity: unknown): unknown => {
    if (!isRecord(entity)) {
      return entity;
    }
    const { project, ...rest } = entity;
    return rest;
  };
  const deviceProject = new Map<string, string>();
  for (const device of arrayValue(root.devices)) {
    if (isRecord(device)) {
      deviceProject.set(textValue(device.hostname), projectOf(device));
    }
  }
  return projectList.map((item, index) => {
    const name = names[index];
    const record = isRecord(item) ? item : {};
    const title = record.title ?? (index === 0 ? settings.title : undefined);
    const properties =
      record.properties ?? (index === 0 ? settings.properties : undefined);
    const doc: RecordValue = {
      format: V16_LEDGER_FORMAT,
      exportedAt: root.exportedAt,
      project: name,
      settings: {
        domain: settings.domain,
        ...(title !== undefined ? { title } : {}),
        ...(properties !== undefined ? { properties } : {}),
      },
      sshKeys: [],
      deviceKeys: [],
    };
    for (const field of PROJECT_COLLECTIONS) {
      doc[field] = arrayValue(root[field])
        .filter((entity) => projectOf(entity) === name)
        .map(strip);
    }
    const deviceKeys = arrayValue(root.deviceKeys).filter(
      (deviceKey) =>
        isRecord(deviceKey) &&
        deviceProject.get(textValue(deviceKey.device)) === name,
    );
    doc.deviceKeys = deviceKeys;
    const usedKeys = new Set(
      deviceKeys.map((deviceKey) =>
        isRecord(deviceKey) ? textValue(deviceKey.publicKey) : "",
      ),
    );
    doc.sshKeys = arrayValue(root.sshKeys).filter(
      (key) => isRecord(key) && usedKeys.has(textValue(key.publicKey)),
    );
    return doc;
  });
}

/**
 * One-step upgrade from ouchi-ledger/18: devices gain the
 * connect-menu switches (sshEnabled, adminWeb*) as optional keys.
 * Nothing structural changes — a /18 document is a valid /19
 * document whose devices all sit at the defaults (SSH offered,
 * no admin web UI) — so this only re-stamps the format.
 *
 * The format still advances: if /19 documents kept the /18
 * marker, a pre-/19 reader would silently drop the new keys
 * and a round trip through it would lose them (API governance
 * review, 2026-12-09).
 */
export function upgradeV18LedgerDocument(
  root: RecordValue,
): RecordValue {
  if (root.format !== V18_LEDGER_FORMAT) {
    return root;
  }
  return { ...root, format: V19_LEDGER_FORMAT };
}

/**
 * One-step upgrade from ouchi-ledger/19: each entity gains the
 * registry maps (pluginProperties and its user-written layer
 * instructionProperties) beside the user-memo map (settings
 * included), and the device key infoInterface is renamed to
 * managementInterface in the same step (see upgradeV19LedgerDocument).
 *
 * The format still advances, for the same reason as /19: if /20
 * documents kept the /19 marker, a pre-/20 reader would silently
 * drop pluginProperties on a round trip and lose the registry —
 * the mark that says a plugin owns them (API governance review,
 * 2026-12-09).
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

export function upgradeV19LedgerDocument(
  root: RecordValue,
): RecordValue {
  if (root.format !== V19_LEDGER_FORMAT) {
    return root;
  }
  // The /20 step carries both changes of this cycle in one step:
  // entities gain the optional pluginProperties /
  // instructionProperties maps (no structural change, so nothing
  // to rewrite for them), and the device key infoInterface is
  // renamed to managementInterface in the same step. The next
  // step then finalizes the cycle as /21, the released marker
  // (user decision, 2026-12-10).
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
 * the way through. /20 was never a released format — it only
 * ever existed on the sandbox deployment — but its documents
 * stay importable (user decision, 2026-12-10).
 */
export function upgradeV20LedgerDocument(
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
export function upgradeV21LedgerDocument(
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
export function upgradeV22LedgerDocument(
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
export function upgradeV23LedgerDocument(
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
export function upgradeV24LedgerDocument(
  root: RecordValue,
): RecordValue {
  if (root.format !== V24_LEDGER_FORMAT) {
    return root;
  }
  return { ...root, format: V25_LEDGER_FORMAT };
}

/**
 * One-step upgrade from ouchi-ledger/25: devices and services
 * gain the optional announcement key (one human-written line;
 * absent = no announcement). Nothing to rewrite — pre-/26
 * documents simply have no announcement — but the format
 * advances so a pre-/26 reader does not silently drop it on a
 * round trip.
 */
export function upgradeV25LedgerDocument(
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
export function upgradeV26LedgerDocument(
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
  const networks = arrayValue(root.networks).map((item) => {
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
  for (const device of arrayValue(root.devices)) {
    if (!isRecord(device)) {
      continue;
    }
    for (const iface of arrayValue(device.interfaces)) {
      if (isRecord(iface)) {
        deviceByInterface.set(iface.id, device.id);
      }
    }
  }
  const services = arrayValue(root.services).map((item) => {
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
 * sets both: false becomes the pair of false keys (the only
 * emitted form), true is dropped as the default. A device
 * already carrying either new key is left as written —
 * validation resolves the combination (a specified
 * monitorEnabled still sets both there).
 */
export function upgradeV27LedgerDocument(
  root: RecordValue,
): RecordValue {
  if (root.format !== V27_LEDGER_FORMAT) {
    return root;
  }
  const devices = arrayValue(root.devices).map((item) => {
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
  });
  return { ...root, devices, format: V28_LEDGER_FORMAT };
}
