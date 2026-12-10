import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import {
  YAMLDataSourceError,
  ledgerYamlToPortalData,
} from "../src/portal/yamlDataSource";

const sampleYaml = readFileSync(
  resolve(process.cwd(), "public/ouchi-ledger.sample.yaml"),
  "utf8",
);

// The /4 sample converted back to the /3 shape (memberships, string
// relation endpoints, service network names) for legacy-format tests.
function downgradeToV3(doc: Record<string, any>): Record<string, any> {
  const networkNameById = new Map<number, string>(
    (doc.networks ?? []).map((network: Record<string, any>) => [
      network.id,
      network.name,
    ]),
  );
  const deviceHostnameById = new Map<number, string>(
    (doc.devices ?? []).map((device: Record<string, any>) => [
      device.id,
      device.hostname,
    ]),
  );
  const networkByInterface = new Map<number, string>();
  for (const device of doc.devices ?? []) {
    for (const iface of device.interfaces ?? []) {
      networkByInterface.set(
        iface.id,
        networkNameById.get(iface.network) as string,
      );
    }
  }
  const relationNameById = new Map<number, string>(
    (doc.relationNames ?? []).map((item: Record<string, any>) => [
      item.id,
      item.name,
    ]),
  );
  const serviceDevice = new Map<number, string>(
    (doc.services ?? []).map((service: Record<string, any>) => [
      service.id,
      deviceHostnameById.get(service.device),
    ]),
  );
  for (const network of doc.networks ?? []) delete network.id;
  for (const item of doc.relationNames ?? []) delete item.id;
  for (const service of doc.services ?? []) delete service.id;
  for (const device of doc.devices ?? []) {
    delete device.id;
    device.memberships = (device.interfaces ?? []).map(
      (iface: Record<string, any>) => {
        const { name, id, ...rest } = iface;
        return {
          ...rest,
          network:
            iface.network === null || iface.network === undefined
              ? null
              : networkNameById.get(iface.network),
        };
      },
    );
    delete device.interfaces;
  }
  for (const relation of doc.relations ?? []) {
    relation.relationName = relationNameById.get(relation.relationName);
  }
  for (const relation of doc.relations ?? []) {
    const downgradeEndpoint = (endpoint: unknown) =>
      typeof endpoint === "object" && endpoint !== null
        ? (deviceHostnameById.get(
            (endpoint as Record<string, any>).device as number,
          ) ??
          serviceDevice.get(
            (endpoint as Record<string, any>).service as number,
          ))
        : endpoint;
    relation.from = downgradeEndpoint(relation.from);
    relation.to = downgradeEndpoint(relation.to);
  }
  for (const service of doc.services ?? []) {
    service.network = networkByInterface.get(service.interface);
    service.device = deviceHostnameById.get(service.device);
    delete service.interface;
  }
  return doc;
}

// The /18 sample converted back to the name-keyed /17 shape (the
// shape every format from /4 to /17 shared) for legacy-format tests.
// Service endpoints were keyed by subdomain, so each service carries
// its petname as its subdomain as well.
function downgradeToV17(
  doc: Record<string, any>,
  format: string,
): Record<string, any> {
  const networkNameById = new Map<number, string>(
    (doc.networks ?? []).map((network: Record<string, any>) => [
      network.id,
      network.name,
    ]),
  );
  const hostnameById = new Map<number, string>(
    (doc.devices ?? []).map((device: Record<string, any>) => [
      device.id,
      device.hostname,
    ]),
  );
  const interfaceById = new Map<number, { deviceId: number; name: string }>();
  for (const device of doc.devices ?? []) {
    for (const iface of device.interfaces ?? []) {
      interfaceById.set(iface.id, { deviceId: device.id, name: iface.name });
    }
  }
  const relationNameById = new Map<number, string>(
    (doc.relationNames ?? []).map((item: Record<string, any>) => [
      item.id,
      item.name,
    ]),
  );
  const serviceById = new Map<number, Record<string, any>>(
    (doc.services ?? []).map((service: Record<string, any>) => [
      service.id,
      service,
    ]),
  );
  for (const network of doc.networks ?? []) delete network.id;
  for (const item of doc.relationNames ?? []) delete item.id;
  for (const device of doc.devices ?? []) {
    delete device.id;
    for (const iface of device.interfaces ?? []) {
      delete iface.id;
      iface.network =
        iface.network === null || iface.network === undefined
          ? null
          : networkNameById.get(iface.network);
    }
  }
  for (const service of doc.services ?? []) {
    delete service.id;
    service.subdomain = service.petname;
    service.device = hostnameById.get(service.device);
    service.interface = interfaceById.get(service.interface)?.name;
    service.enabled = true;
  }
  const downgradeEndpoint = (endpoint: unknown) => {
    if (typeof endpoint !== "object" || endpoint === null) {
      return endpoint;
    }
    const value = endpoint as Record<string, any>;
    if ("service" in value) {
      return { service: serviceById.get(value.service)?.petname };
    }
    return {
      device: hostnameById.get(value.device),
      interface: interfaceById.get(value.interface)?.name,
    };
  };
  for (const relation of doc.relations ?? []) {
    relation.relationName = relationNameById.get(relation.relationName);
    relation.from = downgradeEndpoint(relation.from);
    relation.to = downgradeEndpoint(relation.to);
  }
  doc.format = format;
  return doc;
}

describe("YAML data source", () => {
  it("converts the ouchi-ledger/4 natural-key export to portal data", () => {
    const data = ledgerYamlToPortalData(sampleYaml);

    expect(data.version).toBe(2);
    expect(data.settings).toEqual({
      domain: "ouchi.example",
      title: "あなたのおうち環境",
      properties: {
        運用方針: "架空のサンプル台帳。実在の機器・アドレスは含まれない",
        バックアップ: "週1回、台帳YAMLをエクスポートして保管",
      },
      pluginProperties: {}, instructionProperties: {},
    });
    expect(data.networks).toHaveLength(6);
    expect(data.devices).toHaveLength(25);
    expect(data.interfaces).toHaveLength(29);
    expect(data.relations).toHaveLength(10);
    expect(data.services).toHaveLength(23);
    expect(data.devices.every((device) => Boolean(device.petname))).toBe(true);
    expect(
      data.devices.find((device) => device.name === "cedar-host")?.petname,
    ).toBe("Alicia");
    expect(
      data.services.every(
        (service) =>
          service.iconKey === null || /^url:/.test(service.iconKey),
      ),
    ).toBe(true);
    expect(data.networks.map((network) => network.id)).toEqual([
      "network-1",
      "network-2",
      "network-3",
      "network-4",
      "network-5",
      "network-6",
    ]);
    expect(data.networks.map((network) => network.name)).toEqual([
      "家族用LAN",
      "ホームラボ",
      "個人ネットワーク",
      "データ基盤",
      "アプリ基盤",
      "インターネット",
    ]);
    expect(data.devices.find((device) => device.name === "l3-switch")).toEqual(
      expect.objectContaining({
        category: "network",
        meterEnabled: false,
      }),
    );
    expect(
      data.devices
        .filter((device) => device.category === "service")
        .map((device) => device.name),
    ).toEqual(["lumen-notes", "ouchi-pages"]);
  });

  it("resolves services and relations through device and network names", () => {
    const data = ledgerYamlToPortalData(sampleYaml);
    const home = data.services.find(
      (service) => service.petname === "ホームダッシュボード",
    );
    const l3Switch = data.devices.find(
      (device) => device.name === "l3-switch",
    );
    const homeLanInterface = data.interfaces.find(
      (iface) =>
        iface.deviceId === l3Switch?.id && iface.networkId === "network-1",
    );
    const atlasLab = data.devices.find(
      (device) => device.name === "atlas-lab",
    );
    const atlasRelation = data.relations.find(
      (relation) => relation.toDeviceId === atlasLab?.id,
    );

    expect(home?.interfaceId).toBe(homeLanInterface?.id);
    expect(home?.url).toBe("http://198.51.100.1:80/");
    expect(homeLanInterface?.ip).toBe("198.51.100.1");
    expect(atlasRelation).toEqual(
      expect.objectContaining({
        relationName: "VM",
        fromLabel: "親ホスト",
        toLabel: "VM",
      }),
    );
    expect(
      data.relationNames.map((relationName) => relationName.color),
    ).toEqual(["#d48a2f", "#c2185b", "#0277bd", "#f4511e", "#558b2f"]);
  });

  it("resolves service endpoints in the sample ledger", () => {
    const data = ledgerYamlToPortalData(sampleYaml);
    const serviceById = new Map(
      data.services.map((service) => [service.id, service]),
    );
    const dbRelations = data.relations.filter(
      (relation) => relation.relationName === "DB",
    );
    expect(dbRelations).toHaveLength(2);
    for (const relation of dbRelations) {
      expect(relation.fromInterfaceId).toBeNull();
      expect(
        serviceById.get(relation.fromServiceId ?? "")?.petname,
      ).toMatch(/^アプリ[12]号機$/);
      expect(relation.toLabel).toBe("");
      expect(relation.port).toBe(5432);
      expect(relation.protocol).toBe("tcp");
      expect(
        data.devices.find((device) => device.id === relation.toDeviceId)
          ?.name,
      ).toBe("basalt-db");
    }
    const webhook = data.relations.find(
      (relation) => relation.relationName === "Webhook",
    );
    expect(
      serviceById.get(webhook?.fromServiceId ?? "")?.petname,
    ).toBe("アプリ1号機");
    expect(serviceById.get(webhook?.toServiceId ?? "")?.petname).toBe(
      "アプリ3号機",
    );
  });

  it("upgrades ouchi-ledger/2 documents by expanding label templates", () => {
    const document = downgradeToV3(parse(sampleYaml)) as {
      format: string;
      relationNames: Array<Record<string, unknown>>;
      relations: Array<Record<string, unknown>>;
    };
    document.format = "ouchi-ledger/2";
    document.relationNames[0].fromLabel = "ホスト{}";
    document.relationNames[0].toLabel = "VM{}";
    for (const relation of document.relations) {
      delete relation.fromLabel;
      delete relation.toLabel;
    }
    document.relations[0].fromPlaceholder = "cedar";
    document.relations[0].toPlaceholder = "01";
    document.relations[1].fromPlaceholder = "cedar";
    document.relations[1].toPlaceholder = "02";

    const data = ledgerYamlToPortalData(stringify(document));
    expect(data.relationNames[0]).toEqual(
      expect.objectContaining({ name: "VM", color: "#d48a2f" }),
    );
    expect(data.relations[0]).toEqual(
      expect.objectContaining({
        fromLabel: "ホストcedar",
        toLabel: "VM01",
      }),
    );
    expect(data.relations[1]).toEqual(
      expect.objectContaining({
        toLabel: "VM02",
      }),
    );
    expect(data.relations[2]).toEqual(
      expect.objectContaining({
        fromLabel: "ホスト-",
        toLabel: "VM-",
      }),
    );
  });

  it("loads properties and treats missing properties as an empty map", () => {
    const document = parse(sampleYaml) as {
      devices: Array<Record<string, unknown>>;
      services: Array<Record<string, unknown>>;
    };
    const device = document.devices.find(
      (item) => item.hostname === "l3-switch",
    )!;
    const service = document.services.find(
      (item) => item.petname === "ホームダッシュボード",
    )!;
    device.properties = {
      vault_path: "sops/devices/l3-switch",
      note: "設定メモ",
    };
    service.properties = {
      ciphertext: "ENC[AES256_GCM,data:home]",
    };

    const data = ledgerYamlToPortalData(stringify(document));
    expect(
      data.devices.find((item) => item.name === "l3-switch")?.properties,
    ).toEqual({
      vault_path: "sops/devices/l3-switch",
      note: "設定メモ",
    });
    expect(
      data.services.find((item) => item.petname === "ホームダッシュボード")?.properties,
    ).toEqual({
      ciphertext: "ENC[AES256_GCM,data:home]",
    });
    expect(
      data.devices
        .filter((item) => item.name !== "l3-switch")
        .every((item) => Object.keys(item.properties ?? {}).length === 0),
    ).toBe(true);
  });

  it("loads relation properties and treats missing ones as an empty map", () => {
    const document = parse(sampleYaml) as {
      relations: Array<Record<string, unknown>>;
    };
    document.relations[0].properties = {
      note: "結線メモ",
      vault_path: "sops/relations/vm-link",
    };

    const data = ledgerYamlToPortalData(stringify(document));
    expect(data.relations[0].properties).toEqual({
      note: "結線メモ",
      vault_path: "sops/relations/vm-link",
    });
    expect(
      data.relations
        .slice(1)
        .every((item) => Object.keys(item.properties ?? {}).length === 0),
    ).toBe(true);
  });

  it("rejects invalid properties in the static YAML data source", () => {
    const document = parse(sampleYaml) as {
      devices: Array<Record<string, unknown>>;
    };
    document.devices[0].properties = {
      numeric_value: 42,
    };

    expect(() => ledgerYamlToPortalData(stringify(document))).toThrow(
      YAMLDataSourceError,
    );
    try {
      ledgerYamlToPortalData(stringify(document));
    } catch (error) {
      expect((error as YAMLDataSourceError).issues).toContainEqual(
        expect.objectContaining({
          path: "devices[0].properties.numeric_value",
          message: "プロパティ値は文字列で入力してください",
        }),
      );
    }
  });

  it("rejects duplicate relation triples and unknown relation names in YAML", () => {
    const parsed = parse(sampleYaml) as {
      relations: Array<Record<string, unknown>>;
    };
    parsed.relations.push({
      ...parsed.relations[0],
    });

    expect(() => ledgerYamlToPortalData(stringify(parsed))).toThrowError(
      YAMLDataSourceError,
    );
    try {
      ledgerYamlToPortalData(stringify(parsed));
    } catch (error) {
      expect(error).toBeInstanceOf(YAMLDataSourceError);
      expect((error as YAMLDataSourceError).issues).toContainEqual(
        expect.objectContaining({
          message: expect.stringContaining("重複"),
        }),
      );
    }
  });

  it("allows distinct label pairs and rejects an exact duplicate", () => {
    const document = parse(sampleYaml) as {
      relations: Array<Record<string, unknown>>;
    };
    const base = {
      from: document.relations[0].from,
      to: document.relations[0].to,
      relationName: document.relations[0].relationName,
      fromLabel: "別ホスト",
      toLabel: "8",
    };
    document.relations.push(base);
    expect(() =>
      ledgerYamlToPortalData(stringify(document)),
    ).not.toThrow();

    document.relations.push({ ...base });
    expect(() =>
      ledgerYamlToPortalData(stringify(document)),
    ).toThrow(YAMLDataSourceError);
  });

  it("converts legacy tagged relations in one YAML migration step", () => {
    const parsed = downgradeToV3(parse(sampleYaml)) as Record<
      string,
      unknown
    > & {
      relationNames?: unknown;
      relations: Array<Record<string, unknown>>;
    };
    delete parsed.relationNames;
    parsed.format = "ouchi-ledger/1";
    parsed.relations = [
      {
        from: "cedar-host",
        to: "harbor-core",
        tag: "旧VM",
        fromLabel: "旧ホスト",
        toLabel: "旧VM",
        color: "#112233",
      },
      {
        from: "cedar-host",
        to: "atlas-lab",
        tag: "旧VM",
        fromLabel: "無視されるラベル",
        toLabel: "無視されるVM",
        color: "#445566",
      },
    ];

    const data = ledgerYamlToPortalData(stringify(parsed));
    expect(data.relationNames).toEqual([
      expect.objectContaining({
        name: "旧VM",
        color: "#112233",
        relationCount: 2,
      }),
    ]);
    expect(data.relations[0]).toEqual(
      expect.objectContaining({ fromLabel: "旧ホスト", toLabel: "旧VM" }),
    );
    expect(data.relations[1]).toEqual(
      expect.objectContaining({
        fromLabel: "無視されるラベル",
        toLabel: "無視されるVM",
      }),
    );
    expect(data.relations.every((relation) => relation.relationName === "旧VM"))
      .toBe(true);
  });

  it("resolves the personal network and its host-to-VM relations", () => {
    const data = ledgerYamlToPortalData(sampleYaml);
    const personalNetwork = data.networks.find(
      (network) => network.name === "個人ネットワーク",
    );
    const expectedIps = new Map([
      ["l3-switch", "198.18.0.1"],
      ["l2-switch", "198.18.0.2"],
      ["akari", "198.18.0.10"],
      ["acorn-notes", "198.18.0.31"],
      ["fern-gallery", "198.18.0.32"],
    ]);

    expect(personalNetwork).toEqual(
      expect.objectContaining({
        id: "network-3",
        cidr: "198.18.0.0/24",
      }),
    );
    for (const [deviceName, ip] of expectedIps) {
      const device = data.devices.find(
        (candidate) => candidate.name === deviceName,
      );
      const iface = data.interfaces.find(
        (candidate) =>
          candidate.deviceId === device?.id &&
          candidate.networkId === personalNetwork?.id,
      );
      expect(iface?.ip).toBe(ip);
    }

    const host = data.devices.find(
      (device) => device.name === "akari",
    );
    const newVmIds = ["acorn-notes", "fern-gallery"].map(
      (name) => data.devices.find((device) => device.name === name)?.id,
    );
    expect(
      data.relations
        .filter(
          (relation) =>
            relation.fromDeviceId === host?.id &&
            newVmIds.includes(relation.toDeviceId),
        )
        .map((relation) => relation.toDeviceId),
    ).toEqual(newVmIds);
  });

  it("uses the Google Drive name, URL, and icon for the cloud storage sample", () => {
    const data = ledgerYamlToPortalData(sampleYaml);
    const external = data.services.find(
      (service) => service.petname === "Google Drive",
    );

    expect(external).toEqual(
      expect.objectContaining({
        interfaceId: expect.any(String),
        petname: "Google Drive",
        description: "Google のクラウドストレージサービス",
        serviceUrl: "https://drive.google.com/",
        iconKey:
          "url:https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/google-drive.svg",
        url: "https://drive.google.com/",
        monitorUrl: "https://drive.google.com/",
      }),
    );
    expect(
      data.interfaces.find((iface) => iface.id === external?.interfaceId)?.ip,
    ).toBe("");
  });

  it("links the Pages demo service to its own public URL", () => {
    const data = ledgerYamlToPortalData(sampleYaml);
    const pagesService = data.services.find(
      (service) => service.petname === "GitHub",
    );
    const pagesDevice = data.devices.find(
      (device) => device.name === "ouchi-pages",
    );
    const pagesInterface = data.interfaces.find(
      (iface) => iface.deviceId === pagesDevice?.id,
    );

    expect(pagesService).toEqual(
      expect.objectContaining({
        interfaceId: pagesInterface?.id,
        petname: "GitHub",
        description: "GitHub Pages で公開するこのポータル自身",
        serviceUrl: "https://moguno.github.io/ouchi/",
        iconKey:
          "url:https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/github.svg",
        url: "https://moguno.github.io/ouchi/",
        monitorUrl: "https://moguno.github.io/ouchi/",
      }),
    );
    expect(pagesInterface).toEqual(
      expect.objectContaining({
        networkId: "network-6",
        ip: "",
      }),
    );
  });

  it("treats a blank device petname as unset", () => {
    const data = ledgerYamlToPortalData(
      sampleYaml.replace("    petname: L3 Switch", "    petname: '   '"),
    );

    expect(
      data.devices.find((device) => device.name === "l3-switch")?.petname,
    ).toBeUndefined();
  });

  it("normalizes generic, URL, and legacy dashboard references (favicon retires to unset)", () => {
    const yaml = sampleYaml
      .replace("    iconKey: favicon", "    iconKey: generic:mail")
      .replace(
        "    iconKey: url:https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/google-drive.svg",
        "    iconKey: dashboard:gitea",
      )
      .replace(
        "    iconKey: favicon",
        "    iconKey: url:https://icons.example/proxmox.svg",
      );
    const data = ledgerYamlToPortalData(yaml);
    const byPetname = new Map(
      data.services.map((service) => [service.petname, service.iconKey]),
    );

    // Retired generic references become unset.
    expect(byPetname.get("ホームダッシュボード")).toBeNull();
    // Legacy dashboard references become their CDN image URL.
    expect(byPetname.get("Google Drive")).toBe(
      "url:https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/gitea.svg",
    );
    // Explicit URL references pass through unchanged.
    expect(byPetname.get("工房Git")).toBe(
      "url:https://icons.example/proxmox.svg",
    );
    // Retired favicon references become unset.
    expect(byPetname.get("実験卓")).toBeNull();
    expect(
      data.services.every(
        (service) =>
          service.iconKey === null ||
          /^(?:url:|favicon$)/.test(service.iconKey),
      ),
    ).toBe(true);
  });

  it("reports invalid id references", () => {
    const invalid = sampleYaml.replace(
      "    device: 11\n    interface: 15\n    petname: 工房Git",
      "    device: 11\n    interface: 9999\n    petname: 工房Git",
    );

    expect(() => ledgerYamlToPortalData(invalid)).toThrow(
      YAMLDataSourceError,
    );
    try {
      ledgerYamlToPortalData(invalid);
    } catch (error) {
      const failure = error as YAMLDataSourceError;
      expect(failure.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: "services[1].interface",
            message: "インターフェースID 9999 が存在しません",
          }),
        ]),
      );
    }
  });

  it("converts legacy accent tone names when upgrading from /6", () => {
    const document = downgradeToV17(parse(sampleYaml), "ouchi-ledger/6");
    document.networks.find(
      (network: Record<string, any>) => network.name === "家族用LAN",
    ).accent = "blue";
    const data = ledgerYamlToPortalData(stringify(document));
    expect(
      data.networks.find((network) => network.name === "家族用LAN")?.accent,
    ).toBe("#5b9bd6");
  });

  it("upgrades /8 documents and keeps relation-name endpoint shapes", () => {
    const document = downgradeToV17(parse(sampleYaml), "ouchi-ledger/8");
    const vmName = document.relationNames.find(
      (item: Record<string, any>) => item.name === "VM",
    );
    delete vmName.lineStart;
    vmName.lineEnd = "arrow";
    const data = ledgerYamlToPortalData(stringify(document));
    const vm = data.relationNames.find((item) => item.name === "VM");
    expect(vm?.lineStart).toBe("circle");
    expect(vm?.lineEnd).toBe("arrow");
    const relation = data.relations.find(
      (item) => item.relationName === "VM",
    );
    expect(relation?.lineEnd).toBe("arrow");
  });

  it("upgrades /10 documents and defaults relation properties to empty", () => {
    const data = ledgerYamlToPortalData(
      stringify(downgradeToV17(parse(sampleYaml), "ouchi-ledger/10")),
    );
    expect(data.relations.length).toBeGreaterThan(0);
    for (const relation of data.relations) {
      expect(relation.properties).toEqual({});
    }
  });

  it("upgrades /12 documents and keeps structured relation ports", () => {
    const data = ledgerYamlToPortalData(
      stringify(downgradeToV17(parse(sampleYaml), "ouchi-ledger/12")),
    );
    const db = data.relations.find((item) => item.relationName === "DB");
    expect(db?.port).toBe(5432);
    expect(db?.protocol).toBe("tcp");
    expect(db?.toLabel).toBe("");
    const postgres = data.services.find(
      (item) => item.petname === "玄武岩DB本体",
    );
    expect(postgres?.scheme).toBe("none");
    expect(postgres?.url).toBeNull();
  });

  it("upgrades /13 documents (projects are accepted and ignored)", () => {
    const data = ledgerYamlToPortalData(
      stringify(downgradeToV17(parse(sampleYaml), "ouchi-ledger/13")),
    );
    expect(data.networks.length).toBeGreaterThan(0);
    expect(data.devices.length).toBeGreaterThan(0);
  });

  it("upgrades /14 documents and reads interface properties", () => {
    const upgraded = ledgerYamlToPortalData(
      stringify(downgradeToV17(parse(sampleYaml), "ouchi-ledger/14")),
    );
    expect(upgraded.devices.length).toBeGreaterThan(0);
    const current = ledgerYamlToPortalData(sampleYaml);
    const gateway = current.interfaces.find(
      (iface) => iface.ip === "198.51.100.1",
    );
    expect(gateway?.properties).toEqual({
      役割: "家族用LAN向けのゲートウェイ",
      速度: "1Gbps",
    });
    const plain = current.interfaces.find(
      (iface) => iface.ip === "203.0.113.1",
    );
    expect(plain?.properties).toEqual({});
  });

  it("upgrades /16 documents and derives the project color from its name", () => {
    const document = downgradeToV17(parse(sampleYaml), "ouchi-ledger/16");
    delete document.settings.color;
    const data = ledgerYamlToPortalData(stringify(document));
    expect(data.projects?.[0]?.name).toBe("デフォルト");
    expect(data.projects?.[0]?.color).toBe("#c0a359");
  });

  it("rejects unknown ledger format versions", () => {
    expect(() =>
      ledgerYamlToPortalData(
        sampleYaml.replace(
          "format: ouchi-ledger/21",
          "format: ouchi-ledger/99",
        ),
      ),
    ).toThrow(/formatは「ouchi-ledger\/21」/);
  });
});
