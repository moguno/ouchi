import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseLedgerYaml } from "../server/ledgerTransfer";

describe("Pages sample ledger", () => {
  it("is accepted by the same parser used by the API import endpoint", () => {
    const yaml = readFileSync(
      resolve(process.cwd(), "public/ouchi-ledger.sample.yaml"),
      "utf8",
    );
    const documents = parseLedgerYaml(yaml);
    expect(documents).toHaveLength(1);
    const ledger = documents[0];

    expect(ledger.format).toBe("ouchi-ledger/27");
    expect(ledger.settings.color).toBe("#c0a359");
    expect(ledger.project).toBe("デフォルト");
    expect(ledger.settings.title).toBe("あなたのおうち環境");
    expect(ledger.networks).toHaveLength(6);
    expect(ledger.networks.map((network) => network.name)).toEqual([
      "家族用LAN",
      "ホームラボ",
      "個人ネットワーク",
      "データ基盤",
      "アプリ基盤",
      "インターネット",
    ]);
    expect(ledger.networks.map((network) => network.cidr)).toEqual([
      "198.51.100.0/24",
      "203.0.113.0/24",
      "198.18.0.0/24",
      "198.18.1.0/24",
      "198.18.2.0/24",
      "192.0.2.0/24",
    ]);
    expect(ledger.settings.properties).toEqual({
      運用方針: "架空のサンプル台帳。実在の機器・アドレスは含まれない",
      バックアップ: "週1回、台帳YAMLをエクスポートして保管",
    });
    expect(
      ledger.networks.find((network) => network.name === "ホームラボ")
        ?.properties,
    ).toEqual({ 方針: "検証はステージングで先に試してから本番へ" });
    expect(
      ledger.devices.find((device) => device.hostname === "l3-switch")
        ?.interfaces[0]?.properties,
    ).toEqual({
      役割: "家族用LAN向けのゲートウェイ",
      速度: "1Gbps",
    });
    expect(ledger.devices).toHaveLength(25);
    expect(
      ledger.devices.flatMap((device) => device.interfaces),
    ).toHaveLength(29);
    expect(ledger.services).toHaveLength(23);
    expect(ledger.relations).toHaveLength(10);

    const networkNameById = new Map(
      ledger.networks.map((network) => [network.id, network.name]),
    );
    const networkIdByName = new Map(
      ledger.networks.map((network) => [network.name, network.id]),
    );
    const deviceById = new Map(
      ledger.devices.map((device) => [device.id, device]),
    );
    const relationNameNameById = new Map(
      ledger.relationNames.map((relationName) => [
        relationName.id,
        relationName.name,
      ]),
    );
    const serviceById = new Map(
      ledger.services.map((service) => [service.id, service]),
    );
    const interfaceById = new Map(
      ledger.devices.flatMap((device) =>
        device.interfaces.map(
          (iface) => [iface.id, { device, iface }] as const,
        ),
      ),
    );

    const postgres = ledger.services.find(
      (service) => service.petname === "玄武岩DB本体",
    );
    expect(postgres).toMatchObject({
      port: 5432,
      protocol: "tcp",
      scheme: "none",
    });
    const dbRelations = ledger.relations.filter(
      (relation) => relationNameNameById.get(relation.relationName) === "DB",
    );
    expect(dbRelations).toHaveLength(2);
    for (const relation of dbRelations) {
      expect(relation).not.toHaveProperty("port");
      expect(relation.toLabel ?? "").toBe("");
    }
    expect(ledger.relationNames).toEqual([
      expect.objectContaining({
        name: "VM",
        color: "#d48a2f",
      }),
      expect.objectContaining({
        name: "レプリケーション",
        color: "#c2185b",
        lineStart: "none",
        lineEnd: "arrow",
      }),
      expect.objectContaining({
        name: "DB",
        color: "#0277bd",
        lineStart: "none",
        lineEnd: "arrow",
      }),
      expect.objectContaining({
        name: "Webhook",
        color: "#f4511e",
        lineStart: "none",
        lineEnd: "arrow",
      }),
      expect.objectContaining({
        name: "NFS",
        color: "#558b2f",
        lineStart: "none",
        lineEnd: "arrow",
      }),
    ]);
    expect(ledger.relations[0]).toEqual(
      expect.objectContaining({ fromLabel: "親ホスト", toLabel: "VM" }),
    );
    const devicePetnames = ledger.devices.map((device) => device.petname);
    const servicePetnames = ledger.services.map((service) => service.petname);
    expect(devicePetnames.every((petname) => Boolean(petname))).toBe(true);
    expect(
      devicePetnames.every(
        (petname) => petname !== null && [...petname].length <= 20,
      ),
    ).toBe(true);
    expect(
      devicePetnames.filter(
        (petname) => petname !== null && servicePetnames.includes(petname),
      ),
    ).toEqual(["Google Drive", "GitHub"]);
    expect(
      ledger.devices.find((device) => device.hostname === "l3-switch")?.petname,
    ).toBe("L3 Switch");
    expect(
      ledger.devices.filter((device) => device.category === "service"),
    ).toHaveLength(2);
    expect(
      ledger.devices.flatMap((device) => device.interfaces).every(
        (iface) =>
          iface.ip === null ||
          /^(?:192\.0\.2|198\.51\.100|203\.0\.113|198\.18)\./.test(
            iface.ip,
          ),
      ),
    ).toBe(true);
    const assignedIps = ledger.devices
      .flatMap((device) => device.interfaces)
      .flatMap((iface) => (iface.ip ? [iface.ip] : []));
    expect(new Set(assignedIps).size).toBe(assignedIps.length);
    const networkIds = new Set(ledger.networks.map((network) => network.id));
    expect(
      ledger.devices
        .flatMap((device) => device.interfaces)
        .every(
          (iface) => iface.network === null || networkIds.has(iface.network),
        ),
    ).toBe(true);
    expect(
      ledger.services.every((service) => {
        const entry =
          service.interface === undefined
            ? undefined
            : interfaceById.get(service.interface);
        return entry !== undefined && entry.device.id === service.device;
      }),
    ).toBe(true);

    const expectedAdditions = [
      ["birch-print", "家族用LAN", "198.51.100.20"],
      ["maple-nas", "家族用LAN", "198.51.100.21"],
      ["willow-weather", "家族用LAN", "198.51.100.22"],
      ["clover-cam", "家族用LAN", "198.51.100.23"],
      ["granite-backup", "ホームラボ", "203.0.113.40"],
      ["slate-mail", "ホームラボ", "203.0.113.41"],
      ["juniper-dns", "ホームラボ", "203.0.113.42"],
      ["amber-vault", "ホームラボ", "203.0.113.43"],
    ] as const;
    for (const [hostname, network, ip] of expectedAdditions) {
      const device = ledger.devices.find(
        (candidate) => candidate.hostname === hostname,
      );
      expect(device).toEqual(
        expect.objectContaining({
          category: "physical",
          petname: expect.any(String),
          interfaces: [
            expect.objectContaining({
              network: networkIdByName.get(network),
              ip,
            }),
          ],
        }),
      );
      expect(
        ledger.services.some(
          (service) =>
            service.device !== undefined &&
            deviceById.get(service.device)?.hostname === hostname,
        ),
      ).toBe(true);
    }

    const physicalHostnames = new Set(
      ledger.devices
        .filter((device) => device.category === "physical")
        .map((device) => device.hostname),
    );
    expect(physicalHostnames.size).toBe(16);
    expect(
      ledger.devices
        .filter((device) =>
          device.interfaces.some(
            (iface) => networkNameById.get(iface.network ?? 0) === "家族用LAN",
          ),
        )
        .filter((device) => physicalHostnames.has(device.hostname)),
    ).toHaveLength(4);
    expect(
      ledger.devices
        .filter((device) =>
          device.interfaces.some(
            (iface) => networkNameById.get(iface.network ?? 0) === "ホームラボ",
          ),
        )
        .filter((device) => physicalHostnames.has(device.hostname)),
    ).toHaveLength(5);
    expect(
      [
        "インターネット",
        "家族用LAN",
        "ホームラボ",
        "個人ネットワーク",
        "データ基盤",
        "アプリ基盤",
      ].map(
        (network) =>
          ledger.devices.filter((device) =>
            device.interfaces.some(
              (iface) => networkNameById.get(iface.network ?? 0) === network,
            ),
          ).length,
      ),
    ).toEqual([2, 5, 9, 5, 4, 4]);

    const l3Switch = ledger.devices.find(
      (device) => device.hostname === "l3-switch",
    );
    expect(
      ledger.devices.find((device) => device.hostname === "aura-gw"),
    ).toBeUndefined();
    expect(
      l3Switch?.category,
    ).toBe("network");
    expect(
      l3Switch?.interfaces.map((iface) => ({
        network: networkNameById.get(iface.network ?? 0),
        ip: iface.ip,
      })),
    ).toEqual([
      { network: "家族用LAN", ip: "198.51.100.1" },
      { network: "ホームラボ", ip: "203.0.113.1" },
      { network: "個人ネットワーク", ip: "198.18.0.1" },
      { network: "データ基盤", ip: "198.18.1.1" },
      { network: "アプリ基盤", ip: "198.18.2.1" },
    ]);
    expect(
      l3Switch?.interfaces.some(
        (iface) => networkNameById.get(iface.network ?? 0) === "インターネット",
      ),
    ).toBe(false);

    const host = ledger.devices.find(
      (device) => device.hostname === "cedar-host",
    );
    expect(host?.category).toBe("physical");
    expect(host?.interfaces).toEqual([
      expect.objectContaining({
        network: networkIdByName.get("ホームラボ"),
        ip: "203.0.113.10",
        mac: null,
      }),
    ]);
    const vms = ledger.devices.filter(
      (device) => device.category === "vm",
    );
    expect(vms.map((device) => device.hostname)).toEqual([
      "harbor-core",
      "atlas-lab",
      "forge-ci",
      "acorn-notes",
      "fern-gallery",
    ]);
    expect(
      vms.slice(0, 3).every(
        (device) =>
          device.interfaces.length === 1 &&
          networkNameById.get(device.interfaces[0].network ?? 0) ===
            "ホームラボ",
      ),
    ).toBe(true);
    expect(
      vms.slice(3).every(
        (device) =>
          device.category === "vm" &&
          device.interfaces.length === 1 &&
          networkNameById.get(device.interfaces[0].network ?? 0) ===
            "個人ネットワーク",
      ),
    ).toBe(true);
    expect(
      ["l2-switch", "akari"].map((hostname) => {
        const device = ledger.devices.find(
          (candidate) => candidate.hostname === hostname,
        );
        return {
          hostname,
          category: device?.category,
          network: networkNameById.get(device?.interfaces[0]?.network ?? 0),
          ip: device?.interfaces[0]?.ip,
        };
      }),
    ).toEqual([
      {
        hostname: "l2-switch",
        category: "network",
        network: "個人ネットワーク",
        ip: "198.18.0.2",
      },
      {
        hostname: "akari",
        category: "physical",
        network: "個人ネットワーク",
        ip: "198.18.0.10",
      },
    ]);
    expect(
      ["acorn-notes", "fern-gallery"].map((hostname) => {
        const device = ledger.devices.find(
          (candidate) => candidate.hostname === hostname,
        );
        return {
          hostname,
          category: device?.category,
          network: networkNameById.get(device?.interfaces[0]?.network ?? 0),
          ip: device?.interfaces[0]?.ip,
        };
      }),
    ).toEqual([
      {
        hostname: "acorn-notes",
        category: "vm",
        network: "個人ネットワーク",
        ip: "198.18.0.31",
      },
      {
        hostname: "fern-gallery",
        category: "vm",
        network: "個人ネットワーク",
        ip: "198.18.0.32",
      },
    ]);
    const endpointLabel = (
      endpoint: { device: number } | { service: number },
    ) =>
      "service" in endpoint
        ? `service:${serviceById.get(endpoint.service)?.petname}`
        : deviceById.get(endpoint.device)?.hostname;
    expect(
      ledger.relations
        .filter(
          (relation) =>
            "device" in relation.to &&
            ["acorn-notes", "fern-gallery"].includes(
              deviceById.get(relation.to.device)?.hostname ?? "",
            ),
        )
        .map((relation) =>
          "device" in relation.from
            ? deviceById.get(relation.from.device)?.hostname
            : "",
        ),
    ).toEqual(["akari", "akari"]);
    expect(
      ledger.devices.find((device) => device.hostname === "spruce-host"),
    ).toBeUndefined();
    expect(
      ledger.relations.map((relation) => ({
        from: endpointLabel(relation.from),
        to: endpointLabel(relation.to),
        relationName: relationNameNameById.get(relation.relationName),
      })),
    ).toEqual([
      {
        from: "cedar-host",
        to: "harbor-core",
        relationName: "VM",
      },
      {
        from: "cedar-host",
        to: "atlas-lab",
        relationName: "VM",
      },
      {
        from: "cedar-host",
        to: "forge-ci",
        relationName: "VM",
      },
      {
        from: "akari",
        to: "acorn-notes",
        relationName: "VM",
      },
      {
        from: "akari",
        to: "fern-gallery",
        relationName: "VM",
      },
      {
        from: "basalt-db",
        to: "onyx-db",
        relationName: "レプリケーション",
      },
      {
        from: "service:アプリ1号機",
        to: "basalt-db",
        relationName: "DB",
      },
      {
        from: "service:アプリ2号機",
        to: "basalt-db",
        relationName: "DB",
      },
      {
        from: "service:アプリ1号機",
        to: "service:アプリ3号機",
        relationName: "Webhook",
      },
      {
        from: "quartz-nas",
        to: "app2",
        relationName: "NFS",
      },
    ]);

    const deviceByHostname = new Map(
      ledger.devices.map((device) => [device.hostname, device]),
    );
    const endpointHostname = (
      endpoint: { device: number } | { service: number },
    ) =>
      "service" in endpoint
        ? deviceById.get(serviceById.get(endpoint.service)?.device ?? 0)
            ?.hostname
        : deviceById.get(endpoint.device)?.hostname;
    const networksByHostname = new Map(
      ledger.devices.map((device) => [
        device.hostname,
        new Set(
          device.interfaces.map((iface) =>
            networkNameById.get(iface.network ?? 0),
          ),
        ),
      ]),
    );
    for (const relation of ledger.relations) {
      const relationName = relationNameNameById.get(relation.relationName);
      const fromHostname = endpointHostname(relation.from);
      const toHostname = endpointHostname(relation.to);
      const from = deviceByHostname.get(fromHostname!);
      const to = deviceByHostname.get(toHostname!);
      expect(from).toEqual(
        expect.objectContaining({
          category: "physical",
        }),
      );
      if (relationName === "VM") {
        expect(to).toEqual(
          expect.objectContaining({
            category: "vm",
          }),
        );
      }
      const sharedNetworks = [
        ...(networksByHostname.get(fromHostname!) ?? []),
      ].filter((network) =>
        networksByHostname.get(toHostname!)?.has(network),
      );
      if (relationName === "DB" || relationName === "NFS") {
        // Routed across the L3 switch: the two devices share no
        // network of their own.
        expect(sharedNetworks).toHaveLength(0);
        if (relationName === "DB") {
          expect(to?.hostname).toBe("basalt-db");
        }
      } else {
        expect(sharedNetworks).toHaveLength(1);
        expect(sharedNetworks[0]).toBe(
          networkNameById.get(to?.interfaces[0]?.network ?? 0),
        );
      }
    }
    const replication = ledger.relations.find(
      (relation) =>
        relationNameNameById.get(relation.relationName) === "レプリケーション",
    );
    expect(replication).toEqual(
      expect.objectContaining({
        fromLabel: "プライマリ",
        toLabel: "レプリカ",
      }),
    );
    expect(
      deviceByHostname.get(endpointHostname(replication!.to) ?? "")?.category,
    ).toBe("physical");
    expect(
      ledger.services.filter((service) =>
        service.device !== undefined &&
        ["basalt-db", "onyx-db"].includes(
          deviceById.get(service.device)?.hostname ?? "",
        ),
      ),
    ).toHaveLength(3);
    const webhook = ledger.relations.find(
      (relation) => relationNameNameById.get(relation.relationName) === "Webhook",
    );
    expect(webhook).toEqual(
      expect.objectContaining({
        fromLabel: "データ到着",
        toLabel: "/api/v1/hook",
      }),
    );
    const nfs = ledger.relations.find(
      (relation) => relationNameNameById.get(relation.relationName) === "NFS",
    );
    expect(nfs).toEqual(
      expect.objectContaining({
        fromLabel: "/var/exports/data",
        toLabel: "/mnt/data",
      }),
    );

    const ouchiPagesDevice = ledger.devices.find(
      (device) => device.hostname === "ouchi-pages",
    );
    expect(
      ledger.services.find((service) => service.petname === "GitHub"),
    ).toEqual(
      expect.objectContaining({
        device: ouchiPagesDevice?.id,
        interface: ouchiPagesDevice?.interfaces[0]?.id,
        petname: "GitHub",
        description: "GitHub Pages で公開するこのポータル自身",
        serviceUrl: "https://moguno.github.io/ouchi/",
        iconKey:
          "url:https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/github.svg",
      }),
    );
    const lumenDevice = ledger.devices.find(
      (device) => device.hostname === "lumen-notes",
    );
    expect(
      ledger.services.find((service) => service.petname === "Google Drive"),
    ).toEqual(
      expect.objectContaining({
        device: lumenDevice?.id,
        interface: lumenDevice?.interfaces[0]?.id,
        petname: "Google Drive",
        description: "Google のクラウドストレージサービス",
        serviceUrl: "https://drive.google.com/",
        iconKey:
          "url:https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/google-drive.svg",
      }),
    );
  });
});

describe("ouchi-ledger/17 compatibility", () => {
  it("upgrades a /17 document to id references and drops subdomain/enabled", async () => {
    const { stringify: stringifyYaml } = await import("yaml");
    const legacy = stringifyYaml({
      format: "ouchi-ledger/17",
      exportedAt: "2026-11-30T00:00:00.000Z",
      project: "デフォルト",
      settings: {
        domain: "ouchi.local",
        title: "タイトル",
        color: "#123456",
        properties: {},
      },
      networks: [
        {
          name: "LAN",
          cidr: "192.168.0.0/24",
          accent: "#111111",
          description: null,
          properties: {},
          dhcpRanges: [],
        },
      ],
      devices: [
        {
          hostname: "host1",
          petname: "ホスト1",
          category: "physical",
          sshUser: null,
          sshPort: null,
          meterEnabled: false,
          description: null,
          properties: {},
          interfaces: [
            {
              name: "eth0",
              network: "LAN",
              ip: "192.168.0.10",
              mac: null,
            },
          ],
        },
      ],
      relationNames: [{ name: "接続", color: "#222222" }],
      relations: [
        {
          from: { service: "web" },
          to: { device: "host1", interface: "eth0" },
          relationName: "接続",
          properties: {},
        },
      ],
      services: [
        {
          subdomain: "web",
          device: "host1",
          interface: "eth0",
          petname: null,
          description: null,
          port: 80,
          protocol: "tcp",
          scheme: "http",
          topPath: "/",
          monitorPath: "/",
          serviceUrl: null,
          sshUsername: null,
          iconKey: null,
          properties: {},
          enabled: false,
        },
      ],
      sshKeys: [],
      deviceKeys: [],
    });
    const documents = parseLedgerYaml(legacy);
    expect(documents).toHaveLength(1);
    const ledger = documents[0];
    expect(ledger.format).toBe("ouchi-ledger/27");
    expect(ledger.networks[0].id).toBe(1);
    expect(ledger.devices[0].id).toBe(1);
    expect(ledger.devices[0].interfaces[0].id).toBe(1);
    expect(ledger.devices[0].interfaces[0].network).toBe(1);
    expect(ledger.services[0]).toMatchObject({
      id: 1,
      device: 1,
      interface: 1,
      // The empty petname inherits the dropped subdomain as the name.
      petname: "web",
    });
    expect(ledger.services[0]).not.toHaveProperty("subdomain");
    expect(ledger.services[0]).not.toHaveProperty("enabled");
    expect(ledger.relations[0].from).toEqual({ service: 1 });
    expect(ledger.relations[0].to).toEqual({ device: 1, interface: 1 });
    expect(ledger.relations[0].relationName).toBe(1);
  });
});

describe("per-project YAML documents", () => {
  it("splits a /15 multi-project document into one document per project", async () => {
    const { stringify: stringifyYaml } = await import("yaml");
    const legacy = stringifyYaml({
      format: "ouchi-ledger/15",
      exportedAt: "2026-11-27T00:00:00.000Z",
      settings: {
        domain: "ouchi.local",
        title: "既定のタイトル",
        properties: { 既定メモ: "1" },
      },
      projects: [{ name: "デフォルト" }, { name: "実験" }],
      networks: [
        { name: "LAN-A", cidr: null, accent: "#111111", description: null },
        {
          name: "LAN-B",
          cidr: null,
          accent: "#222222",
          description: null,
          project: "実験",
        },
      ],
      devices: [],
      relationNames: [],
      relations: [],
      services: [],
      sshKeys: [],
      deviceKeys: [],
    });
    const documents = parseLedgerYaml(legacy);
    expect(documents).toHaveLength(2);
    expect(documents[0].project).toBe("デフォルト");
    expect(documents[0].settings.title).toBe("既定のタイトル");
    expect(documents[0].settings.properties).toEqual({ 既定メモ: "1" });
    expect(documents[0].networks.map((n) => n.name)).toEqual(["LAN-A"]);
    // The second project gets the default ouchi, not the first one's.
    expect(documents[1].project).toBe("実験");
    expect(documents[1].settings.title).toBe("うちのラボ");
    expect(documents[1].settings.properties).toEqual({});
    expect(documents[1].networks.map((n) => n.name)).toEqual(["LAN-B"]);
  });
});
