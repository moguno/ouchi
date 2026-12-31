// @vitest-environment node

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";
import type {
  PortalApiData,
  PortalApiDevice,
  PortalApiProject,
  PortalApiInterface,
  PortalApiNetwork,
  PortalApiRelation,
  PortalApiRelationName,
  PortalApiService,
  PortalSettings,
} from "../src/portal/types";

const fixtureSeedPath = fileURLToPath(
  new URL("./fixtures/home-lab-seed.sql", import.meta.url),
);


// Replaces every entity id in a parsed ledger document with its rank
// (1-based, ascending) and rewrites all id references through the same
// maps, so documents that differ only by remapped ids compare equal.
function normalizeLedgerIds(doc: Record<string, any>): unknown {
  const clone = JSON.parse(JSON.stringify(doc)) as Record<string, any>;
  const rankMap = (ids: number[]) => {
    const map = new Map<number, number>();
    [...new Set(ids)]
      .sort((a, b) => a - b)
      .forEach((id, index) => map.set(id, index + 1));
    return map;
  };
  const networks = rankMap(
    (clone.networks ?? []).map((item: any) => item.id),
  );
  const devices = rankMap((clone.devices ?? []).map((item: any) => item.id));
  const interfaces = rankMap(
    (clone.devices ?? []).flatMap((device: any) =>
      (device.interfaces ?? []).map((iface: any) => iface.id),
    ),
  );
  const relationNames = rankMap(
    (clone.relationNames ?? []).map((item: any) => item.id),
  );
  const services = rankMap(
    (clone.services ?? []).map((item: any) => item.id),
  );
  const sshKeys = rankMap((clone.sshKeys ?? []).map((item: any) => item.id));
  for (const network of clone.networks ?? []) network.id = networks.get(network.id);
  for (const device of clone.devices ?? []) {
    if (device.jumpDevice !== undefined) {
      device.jumpDevice = devices.get(device.jumpDevice);
    }
    device.id = devices.get(device.id);
    for (const iface of device.interfaces ?? []) {
      iface.id = interfaces.get(iface.id);
      if (iface.network !== null && iface.network !== undefined) {
        iface.network = networks.get(iface.network);
      }
    }
  }
  for (const name of clone.relationNames ?? []) name.id = relationNames.get(name.id);
  for (const service of clone.services ?? []) {
    service.id = services.get(service.id);
    service.device = devices.get(service.device);
    service.interface = interfaces.get(service.interface);
  }
  const endpoint = (value: any) => {
    if (value && typeof value === "object") {
      if ("service" in value) value.service = services.get(value.service);
      if ("device" in value) value.device = devices.get(value.device);
      if ("interface" in value) value.interface = interfaces.get(value.interface);
    }
  };
  for (const relation of clone.relations ?? []) {
    relation.relationName = relationNames.get(relation.relationName);
    endpoint(relation.from);
    endpoint(relation.to);
  }
  for (const key of clone.sshKeys ?? []) key.id = sshKeys.get(key.id);
  for (const link of clone.deviceKeys ?? []) {
    link.device = devices.get(link.device);
    link.sshKey = sshKeys.get(link.sshKey);
  }
  return clone;
}


// Converts a parsed /18 export back to the name-keyed shape shared
// by formats /4 through /17, for legacy-format import tests. Service
// endpoints were keyed by subdomain, so each service also carries
// its petname as its subdomain.
function downgradeToNameKeys(doc: Record<string, any>): Record<string, any> {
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
  return doc;
}

describe("REST API v1", () => {
  let directory: string;
  let database: PortalDatabase;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-api-test-"));
    database = new PortalDatabase({ seedPath: fixtureSeedPath,
      filename: join(directory, "ledger.sqlite"),
    });
    app = createApp(database);
  });

  afterEach(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  async function json<T>(response: Response): Promise<T> {
    return (await response.json()) as T;
  }

  it("returns the sample seed as a PortalDataV2-shaped snapshot", async () => {
    // This test intentionally uses the production seed (no fixture):
    // a fresh install starts with an EMPTY default project (so the
    // getting-started tutorial shows) and the minimal sample ledger
    // in its own project.
    const seedDatabase = new PortalDatabase({
      filename: join(directory, "seed-check.sqlite"),
    });
    const seedApp = createApp(seedDatabase);
    try {
      const response = await seedApp.request("/api/portal");
      expect(response.status).toBe(200);
      const data = await json<PortalApiData>(response);

      expect(data.version).toBe(2);
      expect(data.settings.domain).toBe("ouchi.local");
      expect(data.settings.title).toBe("うちのラボ");
      expect(data.projects?.map((project) => project.name)).toEqual([
        "デフォルト",
        "サンプル",
      ]);
      const sampleProjectId = data.projects?.[1]?.id;
      expect(
        data.networks.filter(
          (network) => network.projectId !== sampleProjectId,
        ),
      ).toHaveLength(0);
      expect(data.networks.map((network) => network.name)).toEqual([
        "サンプルネットワーク",
      ]);
      expect(
        data.networks.every(
          (network) => network.projectId === sampleProjectId,
        ),
      ).toBe(true);
      expect(
        data.devices.every(
          (device) => device.projectId === sampleProjectId,
        ),
      ).toBe(true);
      expect(
        data.services.every(
          (service) => service.projectId === sampleProjectId,
        ),
      ).toBe(true);
      expect(
        data.devices.map((device) => ({
          hostname: device.hostname,
          petname: device.petname,
        })),
      ).toEqual([
        { hostname: "sample-device-1", petname: "サンプルデバイス1" },
        { hostname: "sample-device-2", petname: "サンプルデバイス2" },
      ]);
      expect(
        data.devices.flatMap((device) => device.interfaces),
      ).toHaveLength(2);
      expect(data.relationNames).toHaveLength(1);
      expect(data.relationNames[0]?.name).toBe("サンプル");
      expect(data.relationNames[0]?.relationCount).toBe(1);
      expect(data.relations).toHaveLength(1);
      expect(data.relations[0]?.fromLabel).toBe("始点");
      expect(data.relations[0]?.toLabel).toBe("終点");
      expect(data.services.map((service) => service.petname)).toEqual([
        "サンプルサービス1",
        "サンプルサービス2",
      ]);
      expect(
        Object.hasOwn(data.services[0] as object, "status"),
      ).toBe(false);
    } finally {
      seedDatabase.close();
    }
  });

  it("round-trips the seeded sample and default projects through export/import", async () => {
    const seedDatabase = new PortalDatabase({
      filename: join(directory, "seed-roundtrip.sqlite"),
    });
    const seedApp = createApp(seedDatabase);
    try {
      for (const projectId of [2, 1]) {
        const exported = await seedApp.request(
          `/api/export?project=${projectId}`,
        );
        expect(exported.status).toBe(200);
        const yaml = await exported.text();
        expect(yaml).not.toContain('color: ""');
        const imported = await seedApp.request("/api/import", {
          method: "POST",
          headers: { "content-type": "text/yaml" },
          body: yaml,
        });
        expect(imported.status).toBe(200);
      }
      // A ledger exported before the seed carried a color has an
      // empty settings.color; importing it derives the color from
      // the project name instead of failing as required.
      const exported = await (
        await seedApp.request("/api/export?project=2")
      ).text();
      const colorless = exported.replace(/color: "#[0-9a-f]+"/, 'color: ""');
      expect(colorless).toContain('color: ""');
      const imported = await seedApp.request("/api/import", {
        method: "POST",
        headers: { "content-type": "text/yaml" },
        body: colorless,
      });
      expect(imported.status).toBe(200);
      const reexported = await (
        await seedApp.request("/api/export?project=2")
      ).text();
      expect(reexported).not.toContain('color: ""');
    } finally {
      seedDatabase.close();
    }
  });

  it("migrates pre-properties databases without changing existing rows", async () => {
    database.close();
    const legacyFilename = join(directory, "legacy-ledger.sqlite");
    const legacyDatabase = new DatabaseSync(legacyFilename);
    const legacySchema = readFileSync(
      resolve(process.cwd(), "contract-v1/schema.sql"),
      "utf8",
    )
      .replace(/,\n  properties TEXT NOT NULL DEFAULT '\{\}'\n/g, "\n")
      .replace(/  properties TEXT NOT NULL DEFAULT '\{\}',\n/g, "");
    expect(legacySchema).not.toContain("properties TEXT");
    legacyDatabase.exec(legacySchema);
    legacyDatabase.exec(
      "ALTER TABLE devices ADD COLUMN is_vm INTEGER NOT NULL DEFAULT 0",
    );
    legacyDatabase.exec(`
      INSERT INTO networks (id, name, cidr, accent, note)
      VALUES (1, '既存LAN', '192.168.77.0/24', 'blue', 'legacy');
      INSERT INTO devices
        (id, hostname, petname, category, is_vm, meter_enabled, note)
      VALUES (1, 'legacy-host', '旧ホスト', 'physical', 0, 0, 'preserve me');
      INSERT INTO interfaces
        (id, device_id, name, network_id, ip, mac)
      VALUES (1, 1, 'eth0', 1, '192.168.77.10', NULL);
      INSERT INTO services
        (id, interface_id, subdomain, port, protocol, scheme, enabled)
      VALUES (1, 1, 'legacy-service', 8080, 'tcp', 'http', 1);
    `);
    legacyDatabase.close();

    database = new PortalDatabase({ seedPath: fixtureSeedPath, filename: legacyFilename });
    app = createApp(database);
    const migrated = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    expect(migrated.networks).toEqual([
      expect.objectContaining({ name: "既存LAN", description: "legacy" }),
    ]);
    expect(migrated.devices).toEqual([
      expect.objectContaining({
        hostname: "legacy-host",
        petname: "旧ホスト",
        description: "preserve me",
        properties: {},
      }),
    ]);
    expect(migrated.services).toEqual([
      expect.objectContaining({
        petname: "legacy-service",
        properties: {},
      }),
    ]);

    const deviceColumns = database.database
      .prepare("PRAGMA table_info(devices)")
      .all() as Array<{ name: string }>;
    const serviceColumns = database.database
      .prepare("PRAGMA table_info(services)")
      .all() as Array<{ name: string }>;
    expect(deviceColumns.map((column) => column.name)).toContain("properties");
    expect(serviceColumns.map((column) => column.name)).toContain("properties");

    const update = await app.request("/api/devices/1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hostname: "legacy-host",
        petname: "旧ホスト",
        category: "physical",
        sshUser: null,
        sshPort: null,
        meterEnabled: false,
        description: "preserve me",
        properties: { migrated: "yes" },
      }),
    });
    expect(update.status).toBe(200);
    expect(
      (await json<PortalApiDevice>(update)).properties,
    ).toEqual({ migrated: "yes" });

    // Migration compatibility (046): the old field name note is
    // still accepted on input and read across to description,
    // for both devices and networks.
    const legacyNoteUpdate = await app.request("/api/devices/1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hostname: "legacy-host",
        petname: "旧ホスト",
        category: "physical",
        sshUser: null,
        sshPort: null,
        meterEnabled: false,
        note: "旧名で更新",
        properties: { migrated: "yes" },
      }),
    });
    expect(legacyNoteUpdate.status).toBe(200);
    const legacyNoteDevice = await json<PortalApiDevice>(legacyNoteUpdate);
    expect(legacyNoteDevice.description).toBe("旧名で更新");
    expect(legacyNoteDevice).not.toHaveProperty("note");

    const legacyNoteNetwork = await app.request("/api/networks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "旧名LAN",
        cidr: "192.168.78.0/24",
        accent: "blue",
        note: "旧名で作成",
      }),
    });
    expect(legacyNoteNetwork.status).toBe(201);
    const createdNetwork = await json<PortalApiNetwork>(legacyNoteNetwork);
    expect(createdNetwork.description).toBe("旧名で作成");
    expect(createdNetwork).not.toHaveProperty("note");
  });

  it("migrates five tagged relations from the legacy schema into two relation names", async () => {
    database.close();
    const legacyFilename = join(directory, "legacy-relations.sqlite");
    const legacyDatabase = new DatabaseSync(legacyFilename);
    const currentSchema = readFileSync(
      resolve(process.cwd(), "contract-v1/schema.sql"),
      "utf8",
    );
    const legacySchema = currentSchema
      .replace(
        /CREATE TABLE IF NOT EXISTS interfaces \([\s\S]*?\n\);\n/,
        "CREATE TABLE IF NOT EXISTS device_networks (\n  id INTEGER PRIMARY KEY,\n  device_id INTEGER NOT NULL REFERENCES devices(id),\n  network_id INTEGER NOT NULL REFERENCES networks(id),\n  ip TEXT,\n  label TEXT,\n  UNIQUE (device_id, network_id)\n);\n",
      )
      .replace(
        "  interface_id INTEGER REFERENCES interfaces(id),\n",
        "  device_network_id INTEGER NOT NULL REFERENCES device_networks(id),\n",
      )
      .replace(
        /CREATE TABLE IF NOT EXISTS relation_names \([\s\S]*?\n\);\n/,
        "",
      )
      .replace(
        /CREATE TABLE IF NOT EXISTS relations \([\s\S]*?\n\);\n/,
        `CREATE TABLE IF NOT EXISTS relations (
          id INTEGER PRIMARY KEY,
          from_device_id INTEGER NOT NULL REFERENCES devices(id),
          to_device_id INTEGER NOT NULL REFERENCES devices(id),
          tag TEXT,
          from_label TEXT,
          to_label TEXT,
          color TEXT NOT NULL,
          CHECK (from_device_id <> to_device_id)
        );\n`,
      );
    legacyDatabase.exec(legacySchema);
    legacyDatabase.exec(
      "ALTER TABLE devices ADD COLUMN is_vm INTEGER NOT NULL DEFAULT 0",
    );
    legacyDatabase.exec(`
      INSERT INTO networks (id, name, accent)
      VALUES (1, '旧LAN', 'blue');
      INSERT INTO devices (id, hostname, category, is_vm)
      VALUES
        (1, 'legacy-host-a', 'physical', 0),
        (2, 'legacy-host-b', 'physical', 0),
        (3, 'legacy-host-c', 'physical', 0),
        (4, 'legacy-vm-a', 'vm', 1),
        (5, 'legacy-vm-b', 'vm', 1),
        (6, 'legacy-vm-c', 'vm', 1);
      INSERT INTO relations
        (from_device_id, to_device_id, tag, from_label, to_label, color)
      VALUES
        (4, 1, 'ホストOS', '親ホスト', 'VM', 'yellow'),
        (4, 2, 'ホストOS', '別ラベル', '別VM', 'green'),
        (5, 2, 'ホストOS', NULL, NULL, 'yellow'),
        (6, 3, 'ホストOS', NULL, NULL, 'yellow'),
        (1, 2, 'バックアップ先', 'バックアップ元', '保存先', 'blue');
    `);
    legacyDatabase.close();

    database = new PortalDatabase({ seedPath: fixtureSeedPath, filename: legacyFilename });
    app = createApp(database);
    const migrated = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    expect(migrated.devices).toHaveLength(6);
    expect(migrated.relationNames).toEqual([
      expect.objectContaining({
        name: "ホストOS",
        color: "yellow",
        relationCount: 4,
      }),
      expect.objectContaining({
        name: "バックアップ先",
        color: "blue",
        relationCount: 1,
      }),
    ]);
    expect(migrated.relations).toHaveLength(5);
    expect(migrated.relations[0]).toEqual(
      expect.objectContaining({ fromLabel: "親ホスト", toLabel: "VM" }),
    );
    const relationColumns = database.database
      .prepare("PRAGMA table_info(relations)")
      .all() as Array<{ name: string }>;
    expect(relationColumns.map((column) => column.name)).toEqual([
      "id",
      "relation_name_id",
      "from_interface_id",
      "from_service_id",
      "to_interface_id",
      "to_service_id",
      "from_label",
      "to_label",
      "properties",
      "project_id",
      "plugin_properties",
      "instruction_properties",
      "sort_order",
    ]);
  });

  it("migrates a v0.5 relation table by expanding label templates", async () => {
    database.close();
    const legacyFilename = join(directory, "legacy-placeholders.sqlite");
    const legacyDatabase = new DatabaseSync(legacyFilename);
    const currentSchema = readFileSync(
      resolve(process.cwd(), "contract-v1/schema.sql"),
      "utf8",
    );
    const prePlaceholderSchema = currentSchema
      .replace(
        /CREATE TABLE IF NOT EXISTS interfaces \([\s\S]*?\n\);\n/,
        "CREATE TABLE IF NOT EXISTS device_networks (\n  id INTEGER PRIMARY KEY,\n  device_id INTEGER NOT NULL REFERENCES devices(id),\n  network_id INTEGER NOT NULL REFERENCES networks(id),\n  ip TEXT,\n  label TEXT,\n  UNIQUE (device_id, network_id)\n);\n",
      )
      .replace(
        "  interface_id INTEGER REFERENCES interfaces(id),\n",
        "  device_network_id INTEGER NOT NULL REFERENCES device_networks(id),\n",
      )
      .replace(
        /CREATE TABLE IF NOT EXISTS relation_names \([\s\S]*?\n\);\n/,
        `CREATE TABLE IF NOT EXISTS relation_names (
        id INTEGER PRIMARY KEY,
        name TEXT UNIQUE NOT NULL,
        color TEXT NOT NULL,
        from_label TEXT,
        to_label TEXT
      );\n`,
      )
      .replace(
        /CREATE TABLE IF NOT EXISTS relations \([\s\S]*?\n\);\n/,
        `CREATE TABLE IF NOT EXISTS relations (
        id INTEGER PRIMARY KEY,
        relation_name_id INTEGER NOT NULL REFERENCES relation_names(id),
        from_device_id INTEGER NOT NULL REFERENCES devices(id),
        to_device_id INTEGER NOT NULL REFERENCES devices(id),
        CHECK (from_device_id <> to_device_id),
        UNIQUE (relation_name_id, from_device_id, to_device_id)
      );\n`,
      );
    legacyDatabase.exec(prePlaceholderSchema);
    legacyDatabase.exec(
      "ALTER TABLE devices ADD COLUMN is_vm INTEGER NOT NULL DEFAULT 0",
    );
    legacyDatabase.exec(`
      INSERT INTO networks (id, name, accent)
      VALUES (1, '既存LAN', 'blue');
      INSERT INTO devices (id, hostname, category, is_vm)
      VALUES
        (1, 'legacy-a', 'physical', 0),
        (2, 'legacy-b', 'physical', 0);
      INSERT INTO relation_names (id, name, color, from_label, to_label)
      VALUES (1, '既存関係', '#123456', '始点{}', '終点{}');
      INSERT INTO relations
        (id, relation_name_id, from_device_id, to_device_id)
      VALUES (7, 1, 1, 2);
    `);
    legacyDatabase.close();

    database = new PortalDatabase({ seedPath: fixtureSeedPath, filename: legacyFilename });
    app = createApp(database);
    const migrated = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    const columns = database.database
      .prepare("PRAGMA table_info(relations)")
      .all() as Array<{ name: string }>;
    expect(columns.map((column) => column.name)).toEqual(
      expect.arrayContaining(["from_label", "to_label"]),
    );
    expect(
      columns.map((column) => column.name),
    ).not.toContain("from_placeholder");
    const relationNameColumns = database.database
      .prepare("PRAGMA table_info(relation_names)")
      .all() as Array<{ name: string }>;
    expect(
      relationNameColumns.map((column) => column.name),
    ).toEqual(["id", "name", "color", "line_start", "line_end", "project_id", "sort_order"]);
    expect(migrated.relations).toEqual([
      expect.objectContaining({
        id: 7,
        fromLabel: "始点-",
        toLabel: "終点-",
      }),
    ]);
    // The rebuilt UNIQUE spans the nullable service columns, and
    // SQLite treats NULLs as distinct there, so duplicate detection
    // for relations is enforced by the API validation instead.
    const duplicateResponse = await app.request("/api/relations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        relationName: "既存関係",
        fromInterfaceId: migrated.relations[0].fromInterfaceId,
        toInterfaceId: migrated.relations[0].toInterfaceId,
        fromLabel: "始点-",
        toLabel: "終点-",
      }),
    });
    expect(duplicateResponse.status).toBe(400);
  });

  it("assembles all redirect and monitor URLs like verify.py", async () => {
    const data = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    const byPetname = Object.fromEntries(
      data.services.map((service) => [service.petname, service]),
    ) as Record<string, PortalApiService>;

    expect(
      Object.fromEntries(
        data.services.map((service) => [
          service.petname,
          [service.url, service.monitorUrl],
        ]),
      ),
    ).toEqual({
      おうちGit: [
        "http://192.168.0.19:3000/",
        "http://192.168.0.19:3000/api/v1/version",
      ],
      見守り番: [
        "http://192.168.0.19:8080/",
        "http://192.168.0.19:8080/",
      ],
      ホームページ: [
        "http://192.168.0.19:80/",
        "http://192.168.0.19:80/",
      ],
      土台: [
        "https://192.168.0.11:8006/",
        "https://192.168.0.11:8006/",
      ],
      データ倉庫: [
        "http://192.168.0.21:80/",
        "http://192.168.0.21:80/",
      ],
      境界ルーター: [
        "https://192.168.0.1:443/",
        "https://192.168.0.1:443/",
      ],
      OCI監視: [
        "http://192.168.253.1:8080/",
        "http://192.168.253.1:8080/",
      ],
      Notion: ["https://www.notion.so/", "https://www.notion.so/"],
      pCloud: ["https://my.pcloud.com/", "https://my.pcloud.com/"],
    });
  });

  it("traverses omv relations in both directions with fallback labels", async () => {
    const outbound = await json<{
      relations: Array<{
        direction: string;
        label: string;
        relatedDevice: { hostname: string };
      }>;
    }>(await app.request("/api/devices/4/relations?depth=1"));
    expect(outbound.relations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          direction: "outgoing",
          label: "ホストOS",
          relatedDevice: expect.objectContaining({ hostname: "acemagic" }),
        }),
        expect.objectContaining({
          direction: "outgoing",
          label: "バックアップ先",
          relatedDevice: expect.objectContaining({
            hostname: "nanopi-r2s",
          }),
        }),
      ]),
    );

    const inbound = await json<{
      relations: Array<{
        direction: string;
        relatedDevice: { hostname: string };
      }>;
    }>(await app.request("/api/devices/2/relations?depth=1"));
    expect(inbound.relations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          direction: "incoming",
          relatedDevice: expect.objectContaining({ hostname: "omv" }),
        }),
      ]),
    );
  });

  it("stores relation-name endpoint shapes and exports them to YAML", async () => {
    const created = await app.request("/api/relation-names", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "マウント",
        color: "#0ea5e9",
        lineStart: "square",
        lineEnd: "arrow",
      }),
    });
    expect(created.status).toBe(201);
    const portal = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    expect(
      portal.relationNames.find((item) => item.name === "マウント"),
    ).toEqual(
      expect.objectContaining({ lineStart: "square", lineEnd: "arrow" }),
    );

    const exported = await app.request("/api/export?project=1");
    const document = parseYaml(await exported.text()) as {
      relationNames: Array<Record<string, unknown>>;
    };
    expect(
      document.relationNames.find((item) => item.name === "マウント"),
    ).toEqual({
      id: expect.any(Number),
      name: "マウント",
      color: "#0ea5e9",
      lineStart: "square",
      lineEnd: "arrow",
    });
    // Default-shaped names stay out of the YAML, as before.
    expect(
      document.relationNames.find((item) => item.name === "ホストOS"),
    ).toEqual({
      id: expect.any(Number),
      name: "ホストOS",
      color: expect.any(String),
    });

    const invalid = await app.request("/api/relation-names", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "不正な形",
        color: "#0ea5e9",
        lineEnd: "star",
      }),
    });
    expect(invalid.status).toBe(400);
  });

  it("supports relation-name CRUD and relation edges with their own labels", async () => {
    const duplicateName = await app.request("/api/relation-names", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "ホストOS",
        color: "#123456",
      }),
    });
    expect(duplicateName.status).toBe(400);

    const createName = await app.request("/api/relation-names", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "監視",
        color: "#22c55e",
      }),
    });
    expect(createName.status).toBe(201);
    const relationName = await json<{
      id: number;
      relationCount: number;
    }>(createName);
    expect(relationName.relationCount).toBe(0);

    const first = await app.request("/api/relations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        relationName: "監視",
        fromInterfaceId: 3,
        toInterfaceId: 1,
        fromLabel: "監視元",
        toLabel: "監視先",
      }),
    });
    expect(first.status).toBe(201);
    const createdRelation = await json<{ id: number }>(first);
    expect(createdRelation).toEqual(
      expect.objectContaining({
        relationNameId: relationName.id,
        relationName: "監視",
        fromLabel: "監視元",
        toLabel: "監視先",
        color: "#22c55e",
      }),
    );

    const second = await app.request("/api/relations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        relationName: "ホストOS",
        fromInterfaceId: 3,
        toInterfaceId: 1,
      }),
    });
    expect(second.status).toBe(201);
    expect((await json<{ relationName: string }>(second)).relationName).toBe(
      "ホストOS",
    );

    const duplicate = await app.request("/api/relations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        relationName: "監視",
        fromInterfaceId: 3,
        toInterfaceId: 1,
        fromLabel: "監視元",
        toLabel: "監視先",
      }),
    });
    expect(duplicate.status).toBe(400);
    expect(
      (await json<{ issues: Array<{ path: string }> }>(duplicate)).issues,
    ).toContainEqual(
      expect.objectContaining({ path: "relationName" }),
    );

    const updateName = await app.request(
      `/api/relation-names/${relationName.id}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "監視",
          color: "#ef4444",
        }),
      },
    );
    expect(updateName.status).toBe(200);
    const portal = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    expect(
      portal.relationNames.find((item) => item.id === relationName.id),
    ).toEqual(
      expect.objectContaining({
        relationCount: 1,
        color: "#ef4444",
      }),
    );
    expect(
      portal.relations.find(
        (relation) => relation.relationName === "監視",
      ),
    ).toEqual(
      expect.objectContaining({
        color: "#ef4444",
        fromLabel: "監視元",
        toLabel: "監視先",
      }),
    );

    const blockedDelete = await app.request(
      `/api/relation-names/${relationName.id}`,
      { method: "DELETE" },
    );
    expect(blockedDelete.status).toBe(409);

    expect(
      (
        await app.request(
          `/api/relations/${createdRelation.id}`,
          { method: "DELETE" },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request(
          `/api/relation-names/${relationName.id}`,
          { method: "DELETE" },
        )
      ).status,
    ).toBe(200);

    const retiredEndpoint = await app.request(
      `/api/relations/tags/${encodeURIComponent("ホストOS")}/color`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ color: "#ffffff" }),
      },
    );
    expect(retiredEndpoint.status).toBe(404);
  });

  it("stores free-text labels on relations and allows labels in the unique key", async () => {
    const createName = await app.request("/api/relation-names", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "ポート接続",
        color: "#0ea5e9",
      }),
    });
    expect(createName.status).toBe(201);

    const first = await app.request("/api/relations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        relationName: "ポート接続",
        fromInterfaceId: 3,
        toInterfaceId: 1,
        fromLabel: "始点LAN",
        toLabel: "ポート8",
      }),
    });
    expect(first.status).toBe(201);

    const second = await app.request("/api/relations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        relationName: "ポート接続",
        fromInterfaceId: 3,
        toInterfaceId: 1,
        fromLabel: "始点LAN",
        toLabel: "ポート9",
      }),
    });
    expect(second.status).toBe(201);

    const duplicate = await app.request("/api/relations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        relationName: "ポート接続",
        fromInterfaceId: 3,
        toInterfaceId: 1,
        fromLabel: "始点LAN",
        toLabel: "ポート8",
      }),
    });
    expect(duplicate.status).toBe(400);

    const emptyLabel = await app.request("/api/relations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        relationName: "ポート接続",
        fromInterfaceId: 3,
        toInterfaceId: 1,
      }),
    });
    expect(emptyLabel.status).toBe(201);

    const portal = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    const labels = portal.relations
      .filter((relation) => relation.relationName === "ポート接続")
      .map((relation) => ({
        fromLabel: relation.fromLabel,
        toLabel: relation.toLabel,
      }));
    expect(labels).toEqual([
      { fromLabel: "始点LAN", toLabel: "ポート8" },
      { fromLabel: "始点LAN", toLabel: "ポート9" },
      { fromLabel: "", toLabel: "" },
    ]);

    const indexes = database.database
      .prepare("PRAGMA index_list(relations)")
      .all() as Array<{ name: string; unique: number }>;
    const uniqueIndex = indexes.find((index) => index.unique === 1);
    expect(uniqueIndex).toBeDefined();
    const indexColumns = database.database
      .prepare(`PRAGMA index_info("${uniqueIndex!.name}")`)
      .all() as Array<{ name: string }>;
    expect(indexColumns.map((column) => column.name)).toEqual([
      "relation_name_id",
      "from_interface_id",
      "from_service_id",
      "to_interface_id",
      "to_service_id",
      "from_label",
      "to_label",
    ]);
  });

  it("round-trips relation labels through YAML", async () => {
    await app.request("/api/relation-names", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "ポート接続",
        color: "#0ea5e9",
      }),
    });
    await app.request("/api/relations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        relationName: "ポート接続",
        fromInterfaceId: 3,
        toInterfaceId: 1,
        fromLabel: "始点lan",
        toLabel: "ポート8",
      }),
    });

    const exported = await app.request("/api/export?project=1");
    expect(exported.status).toBe(200);
    const yaml = await exported.text();
    const document = parseYaml(yaml) as {
      format: string;
      relations: Array<Record<string, unknown>>;
    };
    expect(document.format).toBe("ouchi-ledger/28");
    expect(document.relations).toContainEqual(
      expect.objectContaining({
        relationName: expect.any(Number),
        fromLabel: "始点lan",
        toLabel: "ポート8",
      }),
    );

    const importedFilename = join(directory, "label-import.sqlite");
    const importedDatabase = new PortalDatabase({ seedPath: fixtureSeedPath,
      filename: importedFilename,
    });
    try {
      importedDatabase.database.exec(`
        DELETE FROM device_keys;
        DELETE FROM ssh_keys;
        DELETE FROM services;
        DELETE FROM relations;
        DELETE FROM relation_names;
        DELETE FROM interfaces;
        DELETE FROM devices;
        DELETE FROM networks;
        DELETE FROM settings;
      `);
      const importedApp = createApp(importedDatabase);
      const response = await importedApp.request("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/yaml" },
        body: yaml,
      });
      expect(response.status).toBe(200);
      const portal = await json<PortalApiData>(
        await importedApp.request("/api/portal"),
      );
      expect(
        portal.relations.find(
          (relation) => relation.relationName === "ポート接続",
        ),
      ).toEqual(
        expect.objectContaining({
          fromLabel: "始点lan",
          toLabel: "ポート8",
        }),
      );
    } finally {
      importedDatabase.close();
    }
  });

  it("ignores the abolished relation port/protocol and exports neither", async () => {
    await app.request("/api/relation-names", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "ポート確認",
        color: "#0277bd",
      }),
    });
    const create = (body: Record<string, unknown>) =>
      app.request("/api/relations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          relationName: "ポート確認",
          fromInterfaceId: 3,
          toInterfaceId: 1,
          ...body,
        }),
      });
    // Older clients may still send port/protocol; they are ignored,
    // not an error, and never come back in the response.
    const created = await create({ port: 5432, protocol: "tcp" });
    expect(created.status).toBe(201);
    const createdBody = await created.json();
    expect(createdBody).not.toHaveProperty("port");
    expect(createdBody).not.toHaveProperty("protocol");
    // The same endpoints are a duplicate regardless of any port.
    expect((await create({ port: 6379, protocol: "tcp" })).status).toBe(400);
    expect((await create({})).status).toBe(400);

    const exported = await app.request("/api/export?project=1");
    const document = parseYaml(await exported.text()) as {
      format: string;
      relations: Array<Record<string, unknown>>;
    };
    expect(document.format).toBe("ouchi-ledger/28");
    for (const relation of document.relations) {
      expect(relation).not.toHaveProperty("port");
      expect(relation).not.toHaveProperty("protocol");
    }
  });

  it("stores relation properties, preserves them on partial updates, and round-trips them through YAML", async () => {
    await app.request("/api/relation-names", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "メモ確認",
        color: "#558b2f",
      }),
    });
    const created = await app.request("/api/relations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        relationName: "メモ確認",
        fromInterfaceId: 4,
        toInterfaceId: 2,
        fromLabel: "",
        toLabel: "",
        properties: { note: "結線メモ", cable: "cat6a" },
      }),
    });
    expect(created.status).toBe(201);
    const createdRelation = await json<PortalApiRelation>(created);
    expect(createdRelation.properties).toEqual({
      note: "結線メモ",
      cable: "cat6a",
    });

    const preserved = await app.request(
      `/api/relations/${createdRelation.id}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          relationName: "メモ確認",
          fromInterfaceId: 4,
          toInterfaceId: 2,
          fromLabel: "左",
          toLabel: "",
        }),
      },
    );
    expect(preserved.status).toBe(200);
    expect((await json<PortalApiRelation>(preserved)).properties).toEqual({
      note: "結線メモ",
      cable: "cat6a",
    });

    const replaced = await app.request(
      `/api/relations/${createdRelation.id}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          relationName: "メモ確認",
          fromInterfaceId: 4,
          toInterfaceId: 2,
          fromLabel: "左",
          toLabel: "",
          properties: { note: "差し替え" },
        }),
      },
    );
    expect(replaced.status).toBe(200);
    expect((await json<PortalApiRelation>(replaced)).properties).toEqual({
      note: "差し替え",
    });

    const exported = await app.request("/api/export?project=1");
    const yaml = await exported.text();
    const document = parseYaml(yaml) as {
      relations: Array<Record<string, unknown>>;
    };
    expect(document.relations).toContainEqual(
      expect.objectContaining({
        relationName: expect.any(Number),
        properties: { note: "差し替え" },
      }),
    );

    const importedFilename = join(directory, "relation-memo-import.sqlite");
    const importedDatabase = new PortalDatabase({ seedPath: fixtureSeedPath,
      filename: importedFilename,
    });
    try {
      const importedApp = createApp(importedDatabase);
      const response = await importedApp.request("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/yaml" },
        body: yaml,
      });
      expect(response.status).toBe(200);
      const portal = await json<PortalApiData>(
        await importedApp.request("/api/portal"),
      );
      expect(
        portal.relations.find(
          (relation) => relation.relationName === "メモ確認",
        )?.properties,
      ).toEqual({ note: "差し替え" });
    } finally {
      importedDatabase.close();
    }
  });

  it("stores network and ouchi properties, reorders networks, and round-trips them through YAML", async () => {
    const created = await app.request("/api/networks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "メモ確認LAN",
        cidr: "192.168.99.0/24",
        accent: "#4ba755",
        description: null,
        properties: { 方針: "検証用", 担当: "自分" },
      }),
    });
    expect(created.status).toBe(201);
    const createdNetwork = await json<PortalApiNetwork>(created);
    expect(createdNetwork.properties).toEqual({
      方針: "検証用",
      担当: "自分",
    });

    const preserved = await app.request(
      `/api/networks/${createdNetwork.id}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "メモ確認LAN",
          cidr: "192.168.99.0/24",
          accent: "#4ba755",
          description: "補足",
        }),
      },
    );
    expect(preserved.status).toBe(200);
    expect((await json<PortalApiNetwork>(preserved)).properties).toEqual({
      方針: "検証用",
      担当: "自分",
    });

    const replaced = await app.request(
      `/api/networks/${createdNetwork.id}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "メモ確認LAN",
          cidr: "192.168.99.0/24",
          accent: "#4ba755",
          description: "補足",
          properties: { 方針: "差し替え" },
        }),
      },
    );
    expect(replaced.status).toBe(200);
    expect((await json<PortalApiNetwork>(replaced)).properties).toEqual({
      方針: "差し替え",
    });

    const settingsUpdate = await app.request("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "うちのラボ",
        properties: { 運用: "メモ" },
      }),
    });
    expect(settingsUpdate.status).toBe(200);
    expect((await json<PortalSettings>(settingsUpdate)).properties).toEqual({
      運用: "メモ",
    });
    const titleOnly = await app.request("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "うちのラボ" }),
    });
    expect((await json<PortalSettings>(titleOnly)).properties).toEqual({
      運用: "メモ",
    });

    const before = await json<PortalApiNetwork[]>(
      await app.request("/api/networks"),
    );
    expect(before[before.length - 1].id).toBe(createdNetwork.id);
    const reversedIds = before.map((network) => network.id).reverse();
    const reordered = await app.request("/api/networks/order", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: reversedIds }),
    });
    expect(reordered.status).toBe(200);
    const after = await json<PortalApiNetwork[]>(
      await app.request("/api/networks"),
    );
    expect(after.map((network) => network.id)).toEqual(reversedIds);
    const incomplete = await app.request("/api/networks/order", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: reversedIds.slice(1) }),
    });
    expect(incomplete.status).toBe(400);

    const exported = await app.request("/api/export?project=1");
    const yaml = await exported.text();
    const document = parseYaml(yaml) as {
      format: string;
      settings: { properties: Record<string, string> };
      networks: Array<Record<string, unknown>>;
    };
    expect(document.format).toBe("ouchi-ledger/28");
    expect(document.settings.properties).toEqual({ 運用: "メモ" });
    expect(document.networks[0]).toEqual(
      expect.objectContaining({
        name: "メモ確認LAN",
        properties: { 方針: "差し替え" },
      }),
    );

    const importedFilename = join(directory, "network-memo-import.sqlite");
    const importedDatabase = new PortalDatabase({ seedPath: fixtureSeedPath,
      filename: importedFilename,
    });
    try {
      const importedApp = createApp(importedDatabase);
      const response = await importedApp.request("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/yaml" },
        body: yaml,
      });
      expect(response.status).toBe(200);
      const portal = await json<PortalApiData>(
        await importedApp.request("/api/portal"),
      );
      expect(portal.settings.properties).toEqual({ 運用: "メモ" });
      expect(portal.networks[0].name).toBe("メモ確認LAN");
      expect(portal.networks[0].properties).toEqual({ 方針: "差し替え" });

      const legacyDocument = downgradeToNameKeys(parseYaml(yaml)) as {
        format: string;
        settings: Record<string, unknown>;
        networks: Array<Record<string, unknown>>;
      };
      legacyDocument.format = "ouchi-ledger/10";
      delete legacyDocument.settings.properties;
      for (const network of legacyDocument.networks) {
        delete network.properties;
      }
      const legacyResponse = await importedApp.request("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/yaml" },
        body: stringifyYaml(legacyDocument),
      });
      expect(legacyResponse.status).toBe(200);
      const legacyPortal = await json<PortalApiData>(
        await importedApp.request("/api/portal"),
      );
      expect(legacyPortal.settings.properties).toEqual({});
      expect(
        legacyPortal.networks.find(
          (network) => network.name === "メモ確認LAN",
        )?.properties,
      ).toEqual({});
      expect(legacyPortal.networks[0].name).toBe("メモ確認LAN");
    } finally {
      importedDatabase.close();
    }
  });

  it("stores network iconKey, defaults to null, and round-trips it through ledger/28", async () => {
    const post = (body: unknown) =>
      app.request("/api/networks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const trunk = await json<PortalApiNetwork>(
      await post({
        name: "幹線LAN",
        iconKey: "iconify:mdi:transit-connection-variant",
        cidr: "192.168.98.0/24",
        accent: "#4ba755",
        description: null,
      }),
    );
    expect(trunk.iconKey).toBe("iconify:mdi:transit-connection-variant");

    const plain = await json<PortalApiNetwork>(
      await post({
        name: "既定LAN",
        cidr: "192.168.97.0/24",
        accent: "#4ba755",
        description: null,
      }),
    );
    expect(plain.iconKey).toBeNull();

    // Invalid iconKey and the retired kind are 400.
    expect(
      (await post({ name: "不正LAN", iconKey: "wan", accent: "#4ba755" }))
        .status,
    ).toBe(400);
    expect(
      (await post({ name: "不正LAN", kind: "trunk", accent: "#4ba755" }))
        .status,
    ).toBe(400);

    // Update omitting iconKey keeps it; null and empty clear it.
    const kept = await app.request(`/api/networks/${trunk.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "幹線LAN",
        cidr: "192.168.98.0/24",
        accent: "#4ba755",
        description: "補足",
      }),
    });
    expect(kept.status).toBe(200);
    expect((await json<PortalApiNetwork>(kept)).iconKey).toBe(
      "iconify:mdi:transit-connection-variant",
    );

    // Export: /27, iconKey only when set, no kind key.
    const exported = await (
      await app.request("/api/export?project=1")
    ).text();
    const document = parseYaml(exported) as any;
    expect(document.format).toBe("ouchi-ledger/28");
    expect(
      document.networks.find((n: any) => n.name === "幹線LAN").iconKey,
    ).toBe("iconify:mdi:transit-connection-variant");
    expect(
      document.networks.find((n: any) => n.name === "既定LAN").iconKey,
    ).toBeUndefined();
    expect(
      document.networks.every((n: any) => !("kind" in n)),
    ).toBe(true);

    // Re-import keeps the iconKey.
    const imported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: exported,
    });
    expect(imported.status).toBe(200);
    expect(
      database.listNetworks().find((n) => n.name === "幹線LAN")?.iconKey,
    ).toBe("iconify:mdi:transit-connection-variant");

    // A /26 document converts kind to iconKey (local/absent = unset).
    const legacyDoc = parseYaml(exported) as any;
    legacyDoc.format = "ouchi-ledger/26";
    for (const network of legacyDoc.networks) {
      delete network.iconKey;
    }
    legacyDoc.networks.find((n: any) => n.name === "幹線LAN").kind = "vpn";
    legacyDoc.networks.find((n: any) => n.name === "既定LAN").kind = "local";
    const legacyImported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(legacyDoc),
    });
    expect(legacyImported.status).toBe(200);
    expect(
      database.listNetworks().find((n) => n.name === "幹線LAN")?.iconKey,
    ).toBe("iconify:mdi:shield-lock-outline");
    expect(
      database.listNetworks().find((n) => n.name === "既定LAN")?.iconKey,
    ).toBeNull();

    // Import rejects an unknown kind in a /26 document and a
    // kind key in a /27 document.
    const bad = parseYaml(exported) as any;
    bad.format = "ouchi-ledger/26";
    bad.networks[0].kind = "wan";
    const badImported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(bad),
    });
    expect(badImported.status).toBe(400);
    const bad27 = parseYaml(exported) as any;
    bad27.networks[0].kind = "trunk";
    const bad27Imported = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(bad27),
    });
    expect(bad27Imported.status).toBe(400);

    // Null clears, empty clears after setting again.
    const trunkNow = database
      .listNetworks()
      .find((n) => n.name === "幹線LAN")!;
    const cleared = await app.request(`/api/networks/${trunkNow.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "幹線LAN",
        iconKey: null,
        cidr: "192.168.98.0/24",
        accent: "#4ba755",
        description: null,
      }),
    });
    expect((await json<PortalApiNetwork>(cleared)).iconKey).toBeNull();
  });

  it("stores network DHCP ranges, preserves them on partial updates, and round-trips them through YAML", async () => {
    const created = await app.request("/api/networks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "DHCP確認LAN",
        cidr: "192.168.77.0/24",
        accent: "#4ba755",
        description: null,
        dhcpRanges: [{ start: "192.168.77.201", end: "192.168.77.254" }],
      }),
    });
    expect(created.status).toBe(201);
    const createdNetwork = await json<PortalApiNetwork>(created);
    expect(createdNetwork.dhcpRanges).toEqual([
      { start: "192.168.77.201", end: "192.168.77.254" },
    ]);

    const invalid = await app.request("/api/networks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "DHCP不正LAN",
        cidr: "192.168.78.0/24",
        accent: "#4ba755",
        description: null,
        dhcpRanges: [{ start: "192.168.79.10", end: "192.168.79.20" }],
      }),
    });
    expect(invalid.status).toBe(400);

    const preserved = await app.request(
      `/api/networks/${createdNetwork.id}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "DHCP確認LAN",
          cidr: "192.168.77.0/24",
          accent: "#4ba755",
          description: "補足",
        }),
      },
    );
    expect(preserved.status).toBe(200);
    expect((await json<PortalApiNetwork>(preserved)).dhcpRanges).toEqual([
      { start: "192.168.77.201", end: "192.168.77.254" },
    ]);

    const replaced = await app.request(
      `/api/networks/${createdNetwork.id}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "DHCP確認LAN",
          cidr: "192.168.77.0/24",
          accent: "#4ba755",
          description: "補足",
          dhcpRanges: [
            { start: "192.168.77.100", end: "192.168.77.110" },
            { start: "192.168.77.201", end: "192.168.77.254" },
          ],
        }),
      },
    );
    expect(replaced.status).toBe(200);
    expect((await json<PortalApiNetwork>(replaced)).dhcpRanges).toEqual([
      { start: "192.168.77.100", end: "192.168.77.110" },
      { start: "192.168.77.201", end: "192.168.77.254" },
    ]);

    const exported = await app.request(
      `/api/export?project=${createdNetwork.projectId}`,
    );
    const yaml = await exported.text();
    const document = parseYaml(yaml) as {
      networks: Array<Record<string, unknown>>;
    };
    expect(
      document.networks.find((network) => network.name === "DHCP確認LAN"),
    ).toEqual(
      expect.objectContaining({
        dhcpRanges: [
          { start: "192.168.77.100", end: "192.168.77.110" },
          { start: "192.168.77.201", end: "192.168.77.254" },
        ],
      }),
    );
  });

  it("reads and persists settings.title through the API", async () => {
    expect(await json(await app.request("/api/settings"))).toEqual({
      domain: "ouchi.local",
      title: "うちのラボ",
      properties: {},
      pluginProperties: {}, instructionProperties: {},
      statusTimeoutSeconds: 300,
    });

    const update = await app.request("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "  我が家のポータル  " }),
    });
    expect(update.status).toBe(200);
    expect(await json(update)).toEqual({
      domain: "ouchi.local",
      title: "我が家のポータル",
      properties: {},
      pluginProperties: {}, instructionProperties: {},
      statusTimeoutSeconds: 300,
    });

    const portal = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    expect(portal.settings.title).toBe("我が家のポータル");

    database.close();
    database = new PortalDatabase({ seedPath: fixtureSeedPath,
      filename: join(directory, "ledger.sqlite"),
    });
    app = createApp(database);
    expect(await json(await app.request("/api/settings"))).toEqual({
      domain: "ouchi.local",
      title: "我が家のポータル",
      properties: {},
      pluginProperties: {}, instructionProperties: {},
      statusTimeoutSeconds: 300,
    });
  });

  it("rejects invalid settings.title without changing the database", async () => {
    const before = await json(await app.request("/api/settings"));
    for (const title of ["   ", "a".repeat(101), "1行目\n2行目"]) {
      const response = await app.request("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      expect(response.status).toBe(400);
      expect(
        await json<{ issues: Array<{ path: string }> }>(response),
      ).toEqual(
        expect.objectContaining({
          issues: expect.arrayContaining([
            expect.objectContaining({ path: "title" }),
          ]),
        }),
      );
    }
    expect(await json(await app.request("/api/settings"))).toEqual(before);
  });

  it("seeds the default project and defaults every entity to it", async () => {
    const projects = await json<Array<{ id: number; name: string }>>(
      await app.request("/api/projects"),
    );
    expect(projects).toEqual([
      { id: 1, name: "デフォルト", title: "うちのラボ", color: "#c0a359", properties: {}, pluginProperties: {}, instructionProperties: {} },
    ]);

    const data = await json<PortalApiData>(await app.request("/api/portal"));
    expect(data.projects).toEqual([
      { id: 1, name: "デフォルト", title: "うちのラボ", color: "#c0a359", properties: {}, pluginProperties: {}, instructionProperties: {} },
    ]);
    for (const entity of [
      ...data.networks,
      ...data.devices,
      ...data.services,
      ...data.relationNames,
      ...data.relations,
    ]) {
      expect(entity.projectId).toBe(1);
    }
    for (const device of data.devices) {
      for (const iface of device.interfaces) {
        expect(iface.projectId).toBe(1);
      }
    }
  });

  it("creates projects and stores entities under them", async () => {
    const projectResponse = await app.request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "L2実験" }),
    });
    expect(projectResponse.status).toBe(201);
    const project = await json<{ id: number; name: string }>(projectResponse);
    expect(project).toEqual({
      id: 2,
      name: "L2実験",
      title: "うちのラボ",
      color: "#59c0b4",
      properties: {},
      pluginProperties: {}, instructionProperties: {},
    });

    const duplicate = await app.request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "L2実験" }),
    });
    expect(duplicate.status).toBe(400);

    const deviceResponse = await app.request("/api/devices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        hostname: "exp-switch",
        category: "network",
        meterEnabled: false,
      }),
    });
    expect(deviceResponse.status).toBe(201);
    const device = await json<PortalApiDevice>(deviceResponse);
    expect(device.projectId).toBe(2);

    // Interfaces inherit their device's project when projectId is omitted.
    const interfaceResponse = await app.request("/api/interfaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: device.id,
        name: "ポート1",
        networkId: null,
      }),
    });
    expect(interfaceResponse.status).toBe(201);
    const iface = await json<{ projectId: number }>(interfaceResponse);
    expect(iface.projectId).toBe(2);

    // An unknown projectId is a validation failure, not a silent default.
    const rejected = await app.request("/api/devices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: 999,
        hostname: "ghost",
        category: "vm",
        meterEnabled: false,
      }),
    });
    expect(rejected.status).toBe(400);
    expect(
      await json<{ issues: Array<{ path: string }> }>(rejected),
    ).toEqual(
      expect.objectContaining({
        issues: expect.arrayContaining([
          expect.objectContaining({ path: "projectId" }),
        ]),
      }),
    );

    // Renaming a project keeps entity assignments (they key on the ID).
    const rename = await app.request(`/api/projects/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "L2検証" }),
    });
    expect(rename.status).toBe(200);
    const after = await json<PortalApiDevice>(
      await app.request(`/api/devices/${device.id}`),
    );
    expect(after.projectId).toBe(2);
  });

  it("deletes a project with all of its contents and leaves other projects untouched", async () => {
    const project = await json<PortalApiProject>(
      await app.request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "削除テスト" }),
      }),
    );
    const network = await json<PortalApiNetwork>(
      await app.request("/api/networks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          name: "削除テストLAN",
          cidr: "10.0.0.0/24",
          accent: "#5b9bd6",
        }),
      }),
    );
    const device = await json<PortalApiDevice>(
      await app.request("/api/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          hostname: "doomed-box",
          category: "physical",
          meterEnabled: false,
        }),
      }),
    );
    const iface = await json<PortalApiInterface>(
      await app.request("/api/interfaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: device.id,
          name: "eth0",
          networkId: network.id,
          ip: "10.0.0.2",
        }),
      }),
    );
    expect(iface.projectId).toBe(project.id);
    const serviceResponse = await app.request("/api/services", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        interfaceId: iface.id,
        petname: "削除予定サービス",
        description: null,
        port: 8080,
        protocol: "tcp",
        scheme: "http",
        topPath: "/",
        monitorPath: "/",
        serviceUrl: null,
        iconKey: "generic:monitor",
      }),
    });
    expect(serviceResponse.status).toBe(201);
    const service = await json<PortalApiService>(serviceResponse);
    expect(service.projectId).toBe(project.id);

    const before = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    const projectOneNetworks = before.networks.filter(
      (item) => item.projectId === 1,
    );
    expect(projectOneNetworks.length).toBeGreaterThan(0);

    const deleted = await app.request(`/api/projects/${project.id}`, {
      method: "DELETE",
    });
    expect(deleted.status).toBe(200);
    expect(
      (await app.request(`/api/projects/${project.id}`)).status,
    ).toBe(404);
    expect(
      (await app.request(`/api/devices/${device.id}`)).status,
    ).toBe(404);
    expect(
      (await app.request(`/api/services/${service.id}`)).status,
    ).toBe(404);

    const after = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    expect(after.projects.map((item) => item.id)).toEqual([1]);
    expect(
      after.networks.filter((item) => item.projectId === project.id),
    ).toEqual([]);
    expect(after.networks).toEqual(projectOneNetworks);
    expect(
      after.devices.some((item) => item.hostname === "doomed-box"),
    ).toBe(false);

    // Deleting an unknown (or already deleted) project is a 404.
    const missing = await app.request(`/api/projects/${project.id}`, {
      method: "DELETE",
    });
    expect(missing.status).toBe(404);
  });

  it("deletes the last project and does not resurrect the seed on reopen", async () => {
    const filename = join(directory, "delete-all.sqlite");
    const first = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename,
    });
    const firstApp = createApp(first);
    const projects = await json<PortalApiProject[]>(
      await firstApp.request("/api/projects"),
    );
    expect(projects).toHaveLength(1);
    const deleted = await firstApp.request(
      `/api/projects/${projects[0]!.id}`,
      { method: "DELETE" },
    );
    expect(deleted.status).toBe(200);
    const empty = await json<PortalApiData>(
      await firstApp.request("/api/portal"),
    );
    expect(empty.projects).toEqual([]);
    expect(empty.networks).toEqual([]);
    first.close();

    // A restart must not bring the seed back: deleting everything
    // was a deliberate act, not a fresh install.
    const second = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename,
    });
    try {
      const reopened = await json<PortalApiData>(
        await createApp(second).request("/api/portal"),
      );
      expect(reopened.projects).toEqual([]);
      expect(reopened.networks).toEqual([]);
      expect(reopened.devices).toEqual([]);
    } finally {
      second.close();
    }
  });

  it("stores an explicit project color, keeps it across renames, and updates it on demand", async () => {
    const createdResponse = await app.request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "色テスト", color: "#123456" }),
    });
    expect(createdResponse.status).toBe(201);
    const created = await json<PortalApiProject>(createdResponse);
    expect(created.color).toBe("#123456");

    // Renaming never recolors: the color is a stored value, decided
    // at creation (here: given explicitly) and changed only directly.
    const renamed = await json<PortalApiProject>(
      await app.request(`/api/projects/${created.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "色テスト改" }),
      }),
    );
    expect(renamed.name).toBe("色テスト改");
    expect(renamed.color).toBe("#123456");

    const recolored = await json<PortalApiProject>(
      await app.request(`/api/projects/${created.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "色テスト改", color: "#abcdef" }),
      }),
    );
    expect(recolored.color).toBe("#abcdef");
  });

  it("imports a project document without touching other projects", async () => {
    const projectB = await json<{ id: number }>(
      await app.request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "独立B",
          title: "Bのおうち",
          properties: { 方針: "B" },
        }),
      }),
    );
    await app.request("/api/devices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: projectB.id,
        hostname: "keep-me",
        category: "vm",
        meterEnabled: false,
      }),
    });

    // A title-only project update preserves the memo map.
    const retitled = await json<PortalApiProject>(
      await app.request(`/api/projects/${projectB.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "独立B", title: "Bのおうち改" }),
      }),
    );
    expect(retitled.title).toBe("Bのおうち改");
    expect(retitled.properties).toEqual({ 方針: "B" });

    const documentYaml = stringifyYaml({
      format: "ouchi-ledger/16",
      exportedAt: "2026-11-27T00:00:00.000Z",
      project: "独立C",
      settings: {
        domain: "ouchi.local",
        title: "Cのおうち",
        properties: {},
      },
      networks: [
        {
          name: "C-LAN",
          cidr: null,
          accent: "#123456",
          description: null,
          properties: {},
        },
      ],
      devices: [],
      relationNames: [],
      relations: [],
      services: [],
      sshKeys: [],
      deviceKeys: [],
    });
    const imported = await json<{ imported: { projects: number } }>(
      await app.request("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/yaml" },
        body: documentYaml,
      }),
    );
    expect(imported.imported.projects).toBe(1);

    const data = await json<PortalApiData>(await app.request("/api/portal"));
    expect(data.projects.map((project) => project.name)).toEqual([
      "デフォルト",
      "独立B",
      "独立C",
    ]);
    expect(
      data.projects.find((project) => project.name === "独立C")?.title,
    ).toBe("Cのおうち");
    // Project B and its device survived the import of project C.
    expect(
      data.devices.find((device) => device.hostname === "keep-me")
        ?.projectId,
    ).toBe(projectB.id);
    expect(
      data.networks.some((network) => network.name === "C-LAN"),
    ).toBe(true);

    const missing = await app.request("/api/export?project=9999");
    expect(missing.status).toBe(404);
  });

  it("round-trips project assignments through YAML and upgrades /13", async () => {
    const project = await json<{ id: number }>(
      await app.request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "電源系統" }),
      }),
    );
    const device = await json<PortalApiDevice>(
      await app.request("/api/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          hostname: "ups-1",
          category: "physical",
          meterEnabled: false,
        }),
      }),
    );
    await app.request("/api/interfaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: device.id,
        name: "eth0",
        networkId: null,
      }),
    });

    // Exports are per project and the project is required
    // (2026-12-08: no silent default project).
    expect((await app.request("/api/export")).status).toBe(400);
    const projects = await json<Array<{ id: number; name: string }>>(
      await app.request("/api/projects"),
    );
    const defaultProjectId = projects.find(
      (item) => item.name === "デフォルト",
    )!.id;
    const exportedDefault = await (
      await app.request(`/api/export?project=${defaultProjectId}`)
    ).text();
    const defaultDocument = parseYaml(exportedDefault) as {
      format: string;
      project: string;
      devices: Array<{ hostname: string; project?: string }>;
    };
    expect(defaultDocument.format).toBe("ouchi-ledger/28");
    expect(defaultDocument.project).toBe("デフォルト");
    expect(
      defaultDocument.devices.some((item) => item.hostname === "ups-1"),
    ).toBe(false);

    const exportedProject = await (
      await app.request(`/api/export?project=${project.id}`)
    ).text();
    const projectDocument = parseYaml(exportedProject) as {
      format: string;
      project: string;
      devices: Array<{ hostname: string; project?: string }>;
    };
    expect(projectDocument.project).toBe("電源系統");
    const upsEntry = projectDocument.devices.find(
      (item) => item.hostname === "ups-1",
    );
    expect(upsEntry).toBeDefined();
    // Inside its own document the entity carries no project key.
    expect(upsEntry?.project).toBeUndefined();

    const imported = await json<{ imported: { projects: number } }>(
      await app.request("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/yaml" },
        body: exportedProject,
      }),
    );
    expect(imported.imported.projects).toBe(1);
    const data = await json<PortalApiData>(await app.request("/api/portal"));
    const ups = data.devices.find((item) => item.hostname === "ups-1");
    expect(ups?.projectId).toBe(project.id);
    expect(ups?.interfaces).toHaveLength(1);
    expect(ups?.interfaces[0].projectId).toBe(ups?.projectId);

    // A /13 document upgrades: everything lands in the default
    // project, and the other project is left untouched.
    const legacyDocument = downgradeToNameKeys(
      parseYaml(exportedDefault) as Record<string, any>,
    ) as Record<string, unknown>;
    legacyDocument.format = "ouchi-ledger/13";
    delete legacyDocument.project;
    const legacyImport = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(legacyDocument),
    });
    expect(legacyImport.status).toBe(200);
    const legacyData = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    expect(legacyData.projects).toEqual([
      { id: 1, name: "デフォルト", title: "うちのラボ", color: "#c0a359", properties: {}, pluginProperties: {}, instructionProperties: {} },
      expect.objectContaining({ name: "電源系統" }),
    ]);
    expect(
      legacyData.devices
        .filter((item) => item.hostname !== "ups-1")
        .every((item) => item.projectId === 1),
    ).toBe(true);
    expect(
      legacyData.devices.find((item) => item.hostname === "ups-1")
        ?.projectId,
    ).toBe(project.id);
  });

  it("round-trips interface properties through the API and YAML", async () => {
    const device = await json<PortalApiDevice>(
      await app.request("/api/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostname: "iface-memo-host",
          petname: null,
          category: "physical",
          sshUser: null,
          sshPort: null,
          meterEnabled: false,
          description: null,
        }),
      }),
    );
    const created = await app.request("/api/interfaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: device.id,
        name: "eth0",
        networkId: 1,
        ip: "192.168.0.77",
        mac: null,
        properties: { 役割: "管理用", 速度: "1Gbps" },
      }),
    });
    expect(created.status).toBe(201);
    const iface = await json<PortalApiInterface>(created);
    expect(iface.properties).toEqual({ 役割: "管理用", 速度: "1Gbps" });

    // A full interface update without properties keeps the memo.
    const keptResponse = await app.request(`/api/interfaces/${iface.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: device.id,
        name: "eth0",
        networkId: 1,
        ip: "192.168.0.78",
        mac: null,
      }),
    });
    expect(keptResponse.status).toBe(200);
    expect((await json<PortalApiInterface>(keptResponse)).properties).toEqual(
      { 役割: "管理用", 速度: "1Gbps" },
    );

    // An update carrying properties replaces the whole map.
    const replacedResponse = await app.request(
      `/api/interfaces/${iface.id}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: device.id,
          name: "eth0",
          networkId: 1,
          ip: "192.168.0.78",
          mac: null,
          properties: { 備考: "差し替え" },
        }),
      },
    );
    expect(replacedResponse.status).toBe(200);
    expect(
      (await json<PortalApiInterface>(replacedResponse)).properties,
    ).toEqual({ 備考: "差し替え" });

    // Invalid property values are rejected.
    const invalid = await app.request("/api/interfaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: device.id,
        name: "eth1",
        networkId: 1,
        ip: null,
        mac: null,
        properties: { 数値: 42 },
      }),
    });
    expect(invalid.status).toBe(400);

    // The YAML export carries the memo on the interface entry, and an
    // import restores it.
    const exported = await (await app.request("/api/export?project=1")).text();
    expect(exported).toContain("差し替え");
    const fresh = createApp(
      new PortalDatabase({ seedPath: fixtureSeedPath, filename: ":memory:" }),
    );
    const imported = await fresh.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: exported,
    });
    expect(imported.status).toBe(200);
    const freshData = await json<PortalApiData>(
      await fresh.request("/api/portal"),
    );
    const freshDevice = freshData.devices.find(
      (item) => item.hostname === "iface-memo-host",
    );
    expect(freshDevice?.interfaces[0]?.properties).toEqual({
      備考: "差し替え",
    });

    // A /14 document (no interface properties anywhere) imports with
    // empty interface memos.
    const legacyDocument = downgradeToNameKeys(
      parseYaml(exported) as Record<string, any>,
    ) as {
      format: string;
      devices: Array<{ interfaces: Array<Record<string, unknown>> }>;
    };
    legacyDocument.format = "ouchi-ledger/14";
    for (const device of legacyDocument.devices) {
      for (const iface of device.interfaces) {
        delete iface.properties;
      }
    }
    const legacyApp = createApp(
      new PortalDatabase({ seedPath: fixtureSeedPath, filename: ":memory:" }),
    );
    const legacyImport = await legacyApp.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(legacyDocument),
    });
    expect(legacyImport.status).toBe(200);
    const legacyData = await json<PortalApiData>(
      await legacyApp.request("/api/portal"),
    );
    expect(
      legacyData.devices.every((item) =>
        item.interfaces.every(
          (entry) => Object.keys(entry.properties).length === 0,
        ),
      ),
    ).toBe(true);
  });

  it("round-trips interface kind through the API and YAML", async () => {
    const device = await json<PortalApiDevice>(
      await app.request("/api/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostname: "iface-kind-host",
          petname: null,
          category: "physical",
          sshUser: null,
          sshPort: null,
          meterEnabled: false,
          description: null,
        }),
      }),
    );
    const post = (body: Record<string, unknown>) =>
      app.request("/api/interfaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId: device.id, networkId: null, ip: null, mac: null, ...body }),
      });

    // Default is physical; an explicit kind sticks.
    const plain = await json<PortalApiInterface>(
      await post({ name: "eth0" }),
    );
    expect(plain.kind).toBe("physical");
    const wg = await json<PortalApiInterface>(
      await post({ name: "wg0", kind: "wireguard" }),
    );
    expect(wg.kind).toBe("wireguard");

    // An unknown kind is rejected.
    expect((await post({ name: "bad0", kind: "ethernet" })).status).toBe(400);

    // An update without kind keeps it; with kind replaces it.
    const put = (body: Record<string, unknown>) =>
      app.request(`/api/interfaces/${wg.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: device.id,
          name: "wg0",
          networkId: null,
          ip: null,
          mac: null,
          ...body,
        }),
      });
    expect((await json<PortalApiInterface>(await put({}))).kind).toBe(
      "wireguard",
    );
    expect(
      (await json<PortalApiInterface>(await put({ kind: "vpn" }))).kind,
    ).toBe("vpn");

    // YAML emits kind only when non-physical, and import restores it.
    const exported = await (await app.request("/api/export?project=1")).text();
    expect(exported).toMatch(/kind: "?vpn"?/);
    expect(exported).not.toMatch(/kind: "?physical"?/);
    const fresh = createApp(
      new PortalDatabase({ seedPath: fixtureSeedPath, filename: ":memory:" }),
    );
    const imported = await fresh.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: exported,
    });
    expect(imported.status).toBe(200);
    const freshData = await json<PortalApiData>(
      await fresh.request("/api/portal"),
    );
    const freshDevice = freshData.devices.find(
      (item) => item.hostname === "iface-kind-host",
    );
    expect(
      freshDevice?.interfaces.map((iface) => [iface.name, iface.kind]),
    ).toEqual([
      ["eth0", "physical"],
      ["wg0", "vpn"],
    ]);
  });

  it("blocks device deletion while dependents remain", async () => {
    const deviceResponse = await app.request("/api/devices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hostname: "delete-cascade-device",
        petname: "削除回帰機",
        category: "physical",
        sshUser: null,
        sshPort: null,
        meterEnabled: false,
        description: null,
      }),
    });
    expect(deviceResponse.status).toBe(201);
    const device = await json<PortalApiDevice>(deviceResponse);

    const interfaceResponse = await app.request("/api/interfaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: device.id,
        name: "eth0",
        networkId: 1,
        ip: "192.168.0.250",
        mac: "02:00:00:00:00:01",
      }),
    });
    expect(interfaceResponse.status).toBe(201);
    const iface = await json<{ id: number }>(interfaceResponse);
    const interfaceList = await json<
      Array<{ id: number; mac: string | null }>
    >(await app.request("/api/interfaces"));
    expect(interfaceList.find((item) => item.id === iface.id)?.mac).toBe(
      "02:00:00:00:00:01",
    );

    const relationResponse = await app.request("/api/relations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        relationName: "ホストOS",
        fromInterfaceId: iface.id,
        toInterfaceId: 1,
      }),
    });
    expect(relationResponse.status).toBe(201);
    const relation = await json<{ id: number }>(relationResponse);
    const inboundRelationResponse = await app.request("/api/relations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        relationName: "バックアップ先",
        fromInterfaceId: 1,
        toInterfaceId: iface.id,
      }),
    });
    expect(inboundRelationResponse.status).toBe(201);
    const inboundRelation = await json<{ id: number }>(
      inboundRelationResponse,
    );

    const serviceResponse = await app.request("/api/services", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        interfaceId: iface.id,
        petname: "削除回帰サービス",
        description: null,
        port: 8080,
        protocol: "tcp",
        scheme: "http",
        topPath: "/",
        monitorPath: "/",
        serviceUrl: null,
        iconKey: "generic:monitor",
      }),
    });
    expect(serviceResponse.status).toBe(201);
    const service = await json<PortalApiService>(serviceResponse);
    database.database.exec(`
      INSERT INTO ssh_keys
        (owner, purpose, key_type, public_key)
      VALUES
        ('delete-cascade-device', 'test', 'ed25519', 'ssh-ed25519 test');
      INSERT INTO device_keys (device_id, key_id)
      VALUES (${device.id}, last_insert_rowid());
    `);

    expect(database.deviceDeletionBlockers(device.id)).toEqual({
      interfaces: 1,
      services: 1,
      relations: 2,
      jumpDevices: 0,
    });

    const blocked = await app.request(`/api/devices/${device.id}`, {
      method: "DELETE",
    });
    expect(blocked.status).toBe(409);
    expect(database.getDevice(device.id)).toBeDefined();
    expect(database.getRelation(relation.id)).toBeDefined();
    expect(database.getService(service.id)).toBeDefined();
    expect(database.getInterface(iface.id)).toBeDefined();

    // Dependents go first: relations, service, interface.
    for (const path of [
      `/api/relations/${relation.id}`,
      `/api/relations/${inboundRelation.id}`,
      `/api/services/${service.id}`,
      `/api/interfaces/${iface.id}`,
    ]) {
      expect(
        (await app.request(path, { method: "DELETE" })).status,
      ).toBe(200);
    }

    const deleted = await app.request(`/api/devices/${device.id}`, {
      method: "DELETE",
    });
    expect(deleted.status).toBe(200);
    expect(await json(deleted)).toEqual({ ok: true });
    expect(
      (await app.request(`/api/devices/${device.id}`)).status,
    ).toBe(404);
    expect(
      database.database
        .prepare("SELECT COUNT(*) AS count FROM device_keys WHERE device_id = ?")
        .get(device.id),
    ).toEqual({ count: 0 });
    const relationNames = await json<
      Array<{ name: string; relationCount: number }>
    >(await app.request("/api/relation-names"));
    expect(
      relationNames.find((relationName) => relationName.name === "ホストOS"),
    ).toMatchObject({ relationCount: 4 });
    expect(
      relationNames.find(
        (relationName) => relationName.name === "バックアップ先",
      ),
    ).toMatchObject({ relationCount: 1 });

    const childlessResponse = await app.request("/api/devices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hostname: "delete-childless-device",
        petname: "子要素なし",
        category: "physical",
        sshUser: null,
        sshPort: null,
        meterEnabled: false,
        description: null,
      }),
    });
    expect(childlessResponse.status).toBe(201);
    const childlessDevice = await json<PortalApiDevice>(childlessResponse);
    expect(
      (
        await app.request(`/api/devices/${childlessDevice.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(200);
  });

  it("supports create, read, update, and guarded deletes", async () => {
    const networkResponse = await app.request("/api/networks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "検証ネットワーク",
        cidr: "10.44.0.0/24",
        accent: "green",
        description: "CRUD",
      }),
    });
    expect(networkResponse.status).toBe(201);
    const network = await json<{ id: number }>(networkResponse);

    const deviceResponse = await app.request("/api/devices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hostname: "api-test",
        petname: "  API 検証機  ",
        category: "vm",
        sshUser: "monitor",
        sshPort: 22,
        meterEnabled: true,
        description: null,
      }),
    });
    expect(deviceResponse.status).toBe(201);
    const device = await json<PortalApiDevice>(deviceResponse);
    expect(device.petname).toBe("API 検証機");

    const deviceUpdate = await app.request(`/api/devices/${device.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hostname: "api-test",
        petname: "  更新後  ",
        category: "vm",
        sshUser: "monitor",
        sshPort: 22,
        meterEnabled: true,
        description: null,
      }),
    });
    expect(deviceUpdate.status).toBe(200);
    expect((await json<PortalApiDevice>(deviceUpdate)).petname).toBe(
      "更新後",
    );

    const clearPetname = await app.request(`/api/devices/${device.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hostname: "api-test",
        petname: "   ",
        category: "vm",
        sshUser: "monitor",
        sshPort: 22,
        meterEnabled: true,
        description: null,
      }),
    });
    expect(clearPetname.status).toBe(200);
    expect((await json<PortalApiDevice>(clearPetname)).petname).toBeNull();

    const interfaceResponse = await app.request("/api/interfaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: device.id,
        name: "eth0",
        networkId: network.id,
        ip: "10.44.0.20",
        label: "test",
      }),
    });
    expect(interfaceResponse.status).toBe(201);
    const iface = await json<{ id: number }>(interfaceResponse);

    const serviceResponse = await app.request("/api/services", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        interfaceId: iface.id,
        petname: "API Test",
        description: "CRUD test",
        port: 8080,
        protocol: "tcp",
        scheme: "http",
        topPath: "/",
        monitorPath: "/health",
        serviceUrl: null,
        iconKey: "generic:monitor",
      }),
    });
    expect(serviceResponse.status).toBe(201);
    const createdService = await json<PortalApiService>(serviceResponse);
    expect(createdService.url).toBe("http://10.44.0.20:8080/");
    expect(createdService.monitorUrl).toBe(
      "http://10.44.0.20:8080/health",
    );

    const serviceUpdate = await app.request(
      `/api/services/${createdService.id}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          interfaceId: iface.id,
          petname: "API Test Updated",
          description: "updated",
          port: 9090,
          protocol: "tcp",
          scheme: "http",
          topPath: "/",
          monitorPath: "/",
          serviceUrl: null,
          iconKey: "generic:monitor",
          }),
      },
    );
    expect(serviceUpdate.status).toBe(200);
    expect(
      (await json<PortalApiService>(serviceUpdate)).url,
    ).toBe("http://10.44.0.20:9090/");

    expect(
      (
        await app.request(`/api/networks/${network.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await app.request(`/api/devices/${device.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await app.request(`/api/services/${createdService.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request(`/api/interfaces/${iface.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request(`/api/devices/${device.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request(`/api/networks/${network.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(200);
  });

  it("reads and writes property maps while preserving omitted updates", async () => {
    const deviceInput = {
      hostname: "properties-device",
      petname: "プロパティ検証機",
      category: "physical",
      sshUser: null,
      sshPort: null,
      meterEnabled: false,
      description: null,
    };
    const createDeviceResponse = await app.request("/api/devices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...deviceInput,
        properties: {
          " vault_path ": " sops/devices/properties-device ",
          "hdd_note": "SMARTを確認中",
        },
      }),
    });
    expect(createDeviceResponse.status).toBe(201);
    const createdDevice = await json<PortalApiDevice>(createDeviceResponse);
    expect(createdDevice.properties).toEqual({
      vault_path: " sops/devices/properties-device ",
      hdd_note: "SMARTを確認中",
    });

    expect(
      await json<PortalApiDevice>(
        await app.request(`/api/devices/${createdDevice.id}`),
      ),
    ).toMatchObject({
      id: createdDevice.id,
      properties: createdDevice.properties,
    });
    expect(
      (await json<PortalApiDevice[]>(await app.request("/api/devices")))
        .find((device) => device.id === createdDevice.id)?.properties,
    ).toEqual(createdDevice.properties);
    expect(
      (await json<PortalApiData>(await app.request("/api/portal")))
        .devices.find((device) => device.id === createdDevice.id)?.properties,
    ).toEqual(createdDevice.properties);

    const replaceDeviceResponse = await app.request(
      `/api/devices/${createdDevice.id}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...deviceInput,
          properties: { replacement: "only" },
        }),
      },
    );
    expect(replaceDeviceResponse.status).toBe(200);
    expect(
      (await json<PortalApiDevice>(replaceDeviceResponse)).properties,
    ).toEqual({ replacement: "only" });

    const omittedDeviceResponse = await app.request(
      `/api/devices/${createdDevice.id}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...deviceInput,
          petname: "プロパティ保持確認",
        }),
      },
    );
    expect(omittedDeviceResponse.status).toBe(200);
    expect(
      (await json<PortalApiDevice>(omittedDeviceResponse)).properties,
    ).toEqual({ replacement: "only" });

    const serviceInput = {
      interfaceId: 1,
      petname: "Properties Service",
      description: null,
      port: 8080,
      protocol: "tcp",
      scheme: "http",
      topPath: "/",
      monitorPath: "/",
      serviceUrl: null,
      iconKey: "generic:monitor",
    };
    const createServiceResponse = await app.request("/api/services", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...serviceInput,
        properties: {
          " sops_key ": "service/ciphertext",
          owner_note: "AI向け注釈",
        },
      }),
    });
    expect(createServiceResponse.status).toBe(201);
    const createdService = await json<PortalApiService>(
      createServiceResponse,
    );
    expect(createdService.properties).toEqual({
      sops_key: "service/ciphertext",
      owner_note: "AI向け注釈",
    });
    expect(
      await json<PortalApiService>(
        await app.request(`/api/services/${createdService.id}`),
      ),
    ).toMatchObject({
      id: createdService.id,
      properties: createdService.properties,
    });
    expect(
      (await json<PortalApiService[]>(await app.request("/api/services")))
        .find((service) => service.id === createdService.id)?.properties,
    ).toEqual(createdService.properties);

    const replaceServiceResponse = await app.request(
      `/api/services/${createdService.id}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...serviceInput,
          properties: { retained: "yes" },
        }),
      },
    );
    expect(replaceServiceResponse.status).toBe(200);
    expect(
      (await json<PortalApiService>(replaceServiceResponse)).properties,
    ).toEqual({ retained: "yes" });

    const omittedServiceResponse = await app.request(
      `/api/services/${createdService.id}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...serviceInput,
          petname: "Properties Service Updated",
        }),
      },
    );
    expect(omittedServiceResponse.status).toBe(200);
    expect(
      (await json<PortalApiService>(omittedServiceResponse)).properties,
    ).toEqual({ retained: "yes" });
    expect(
      await json<PortalApiService>(
        await app.request(`/api/services/${createdService.id}`),
      ),
    ).toMatchObject({
      properties: { retained: "yes" },
    });
  });

  it("rejects invalid property maps and removes them with their entity", async () => {
    const validDevice = {
      hostname: "invalid-properties-device",
      petname: null,
      category: "physical",
      sshUser: null,
      sshPort: null,
      meterEnabled: false,
      description: null,
    };
    const invalidPropertyCases = [
      { "   ": "value" },
      { ["k".repeat(129)]: "value" },
      { oversized: "x".repeat(64 * 1024 + 1) },
      { non_string: 42 },
    ];
    for (const properties of invalidPropertyCases) {
      const response = await app.request("/api/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...validDevice, properties }),
      });
      expect(response.status).toBe(400);
      expect(
        (await json<{ issues: Array<{ path: string }> }>(response)).issues,
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: expect.stringContaining("properties"),
          }),
        ]),
      );
    }

    const createResponse = await app.request("/api/devices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...validDevice,
        hostname: "delete-properties-device",
        properties: { delete_me: "value" },
      }),
    });
    const device = await json<PortalApiDevice>(createResponse);
    expect(
      database.database
        .prepare("SELECT properties FROM devices WHERE id = ?")
        .get(device.id),
    ).toEqual({ properties: JSON.stringify({ delete_me: "value" }) });
    expect(
      (
        await app.request(`/api/devices/${device.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(200);
    expect(
      database.database
        .prepare("SELECT properties FROM devices WHERE id = ?")
        .get(device.id),
    ).toBeUndefined();

    const service = database.listServices()[0];
    expect(
      (
        await app.request(`/api/services/${service.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            interfaceId: service.interfaceId,
            petname: service.petname,
            description: service.description,
            port: service.port,
            protocol: service.protocol,
            scheme: service.scheme,
            topPath: service.topPath,
            monitorPath: service.monitorPath,
            serviceUrl: service.serviceUrl,
            iconKey: service.iconKey,
            properties: { delete_me: "service" },
          }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request(`/api/services/${service.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(200);
    expect(
      database.database
        .prepare("SELECT properties FROM services WHERE id = ?")
        .get(service.id),
    ).toBeUndefined();
  });

  it("returns ValidationIssue arrays for API input failures", async () => {
    const response = await app.request("/api/services", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        interfaceId: 1,
        petname: "",
        port: 70_000,
        protocol: "smtp",
        scheme: "ftp",
      }),
    });
    expect(response.status).toBe(400);
    const body = await json<{
      issues: Array<{ path: string; message: string }>;
    }>(response);
    expect(body.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "petname" }),
        expect.objectContaining({ path: "port" }),
        expect.objectContaining({ path: "protocol" }),
        expect.objectContaining({ path: "scheme" }),
      ]),
    );
  });

  it("exports the complete ledger as YAML with id references", async () => {
    const response = await app.request("/api/export?project=1");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain(
      "application/yaml",
    );
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; filename="ouchi-ledger-.*\.yaml"$/,
    );

    const yaml = await response.text();
    const document = parseYaml(yaml) as {
      format: string;
      exportedAt: string;
      settings: { domain: string; title: string };
      networks: Array<Record<string, unknown>>;
      devices: Array<{
        hostname: string;
        petname: string | null;
        interfaces: Array<Record<string, unknown>>;
      }>;
      relationNames: Array<Record<string, unknown>>;
      relations: Array<Record<string, unknown>>;
      services: Array<Record<string, unknown>>;
      sshKeys: unknown[];
      deviceKeys: unknown[];
    };

    expect(document.format).toBe("ouchi-ledger/28");
    expect(document.relationNames).toHaveLength(2);
    expect(document.relationNames[0]).toEqual(
      expect.objectContaining({
        name: "ホストOS",
        color: "#d5a22b",
      }),
    );
    expect(Number.isNaN(Date.parse(document.exportedAt))).toBe(false);
    expect(document.settings).toEqual({
      domain: "ouchi.local",
      title: "うちのラボ",
      color: "#c0a359",
      properties: {},
    });
    expect(document.networks[0]).toHaveProperty("id");
    expect(document.devices[0]).toHaveProperty("id");
    expect(
      document.devices.find((device) => device.hostname === "nanopi-r2s")
        ?.petname,
    ).toBe("門番");
    expect(document.devices[0].interfaces[0]).not.toHaveProperty(
      "networkId",
    );
    expect(document.devices[0].interfaces[0]).toHaveProperty("name");
    expect(document.services[0]).toHaveProperty("device");
    expect(document.services[0]).toHaveProperty("interface");
    expect(document.services[0]).not.toHaveProperty("network");
    expect(document.services[0]).not.toHaveProperty("deviceNetworkId");
    expect(document.services[0]).not.toHaveProperty("url");
    expect(document.relations[0]).toHaveProperty("from");
    expect(document.relations[0]).toHaveProperty("to");
    expect(document.relations[0]).toHaveProperty("relationName");
    expect(document.relations[0]).not.toHaveProperty("tag");
    expect(document.relations[0]).not.toHaveProperty("color");
    expect(document.sshKeys).toEqual([]);
    expect(document.deviceKeys).toEqual([]);
  });

  it("round-trips all ledger data, including public-key links, remapping document ids", async () => {
    database.database.exec(`
      PRAGMA foreign_keys = OFF;
      BEGIN IMMEDIATE;
      UPDATE networks SET id = id + 100;
      UPDATE devices SET id = id + 100;
      UPDATE interfaces
      SET id = id + 100, device_id = device_id + 100,
          network_id = network_id + 100;
      UPDATE relations
      SET id = id + 100, from_interface_id = from_interface_id + 100,
          to_interface_id = to_interface_id + 100;
      UPDATE services
      SET id = id + 100, device_id = device_id + 100,
          interface_id = interface_id + 100;
      COMMIT;
      PRAGMA foreign_keys = ON;
    `);
    const device = database
      .database.prepare("SELECT id FROM devices WHERE hostname = ?")
      .get("acemagic") as { id: number };
    const sourceOmv = database.database
      .prepare("SELECT id FROM devices WHERE hostname = ?")
      .get("omv") as { id: number };
    const keyResult = database.database
      .prepare(
        `INSERT INTO ssh_keys
          (owner, purpose, key_type, public_key, fingerprint, expires_at,
           enabled, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "kyle",
        "meter",
        "ssh-ed25519",
        "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestRoundTripKey",
        "SHA256:roundtrip",
        null,
        1,
        "export test",
      );
    database.database
      .prepare("INSERT INTO device_keys (device_id, key_id) VALUES (?, ?)")
      .run(device.id, Number(keyResult.lastInsertRowid));
    database.database
      .prepare(
        "UPDATE projects SET title = ? WHERE id = (SELECT MIN(id) FROM projects)",
      )
      .run("移行先ポータル");
    database.database
      .prepare("UPDATE devices SET properties = ? WHERE hostname = ?")
      .run(
        JSON.stringify({
          vault_path: "sops/devices/nanopi/monitor",
          maintenance_note: "HDD SMART怪しい",
        }),
        "nanopi-r2s",
      );
    database.database
      .prepare("UPDATE services SET properties = ? WHERE petname = ?")
      .run(
        JSON.stringify({
          sops_ciphertext: "ENC[AES256_GCM,data:round-trip]",
          ai_note: "Gitサーバ",
        }),
        "おうちGit",
      );

    const firstExport = await app.request("/api/export?project=1");
    const firstYaml = await firstExport.text();

    const roundTripDatabase = new PortalDatabase({ seedPath: fixtureSeedPath,
      filename: join(directory, "round-trip.sqlite"),
    });
    const roundTripApp = createApp(roundTripDatabase);
    try {
      const importResponse = await roundTripApp.request("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/yaml" },
        body: firstYaml,
      });
      expect(importResponse.status).toBe(200);
      expect(await json(importResponse)).toMatchObject({
        ok: true,
        imported: {
          networks: 3,
          devices: 16,
          interfaces: 17,
          relationNames: 2,
          relations: 5,
          services: 9,
          sshKeys: 1,
          deviceKeys: 1,
        },
      });

      const secondYaml = await (
        await roundTripApp.request("/api/export?project=1")
      ).text();
      const first = parseYaml(firstYaml) as Record<string, unknown>;
      const second = parseYaml(secondYaml) as Record<string, unknown>;
      expect(first).not.toHaveProperty("tags");
      expect(second).not.toHaveProperty("tags");
      expect(first).toHaveProperty("relationNames");
      expect(second).toHaveProperty("relationNames");
      delete first.exportedAt;
      delete second.exportedAt;
      expect(normalizeLedgerIds(second)).toEqual(normalizeLedgerIds(first));

      const importedPortal = await json<PortalApiData>(
        await roundTripApp.request("/api/portal"),
      );
      expect(importedPortal.settings.title).toBe("移行先ポータル");
      expect(
        importedPortal.devices.find((item) => item.hostname === "nanopi-r2s")
          ?.petname,
      ).toBe("門番");
      expect(
        importedPortal.devices.find((item) => item.hostname === "nanopi-r2s")
          ?.properties,
      ).toEqual({
        vault_path: "sops/devices/nanopi/monitor",
        maintenance_note: "HDD SMART怪しい",
      });
      expect(
        importedPortal.services.find((item) => item.petname === "おうちGit")
          ?.properties,
      ).toEqual({
        sops_ciphertext: "ENC[AES256_GCM,data:round-trip]",
        ai_note: "Gitサーバ",
      });
      const omv = importedPortal.devices.find(
        (item) => item.hostname === "omv",
      );
      const acmagic = importedPortal.devices.find(
        (item) => item.hostname === "acemagic",
      );
      expect(omv?.id).not.toBe(sourceOmv.id);
      expect(
        importedPortal.relations.some(
          (relation) =>
            relation.fromDeviceId === omv?.id &&
            relation.toDeviceId === acmagic?.id,
        ),
      ).toBe(true);
    } finally {
      roundTripDatabase.close();
    }
  });

  it("rejects duplicate relation triples and missing relation names in YAML", async () => {
    const before = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    const exported = parseYaml(
      await (await app.request("/api/export?project=1")).text(),
    ) as {
      relationNames: Array<Record<string, unknown>>;
      relations: Array<{
        from: { device: number; interface: number };
        to: { device: number; interface: number };
        relationName: number;
      }>;
    };
    exported.relations.push({ ...exported.relations[0] });

    const response = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(exported),
    });
    expect(response.status).toBe(400);
    expect(
      (await json<{ issues: Array<{ path: string; message: string }> }>(
        response,
      )).issues,
    ).toContainEqual(
      expect.objectContaining({
        path: expect.stringContaining("relations[5]"),
        message: expect.stringContaining("重複"),
      }),
    );
    expect(
      await json<PortalApiData>(await app.request("/api/portal")),
    ).toEqual(before);
  });

  it("upgrades legacy relation YAML before import", async () => {
    const exported = parseYaml(
      await (await app.request("/api/export?project=1")).text(),
    ) as {
      format: string;
      relationNames?: unknown;
      relations: Array<Record<string, unknown>>;
    };
    delete exported.relationNames;
    exported.format = "ouchi-ledger/1";
    // Bring the /4 export back to the /1-era shape: memberships on
    // devices, network names on services, device names on relations.
    const legacyDoc = exported as unknown as {
      networks: Array<Record<string, any>>;
      devices: Array<Record<string, any>>;
      services: Array<Record<string, any>>;
    };
    const networkNameById = new Map(
      legacyDoc.networks.map((network) => [network.id, network.name]),
    );
    const hostnameById = new Map(
      legacyDoc.devices.map((device) => [device.id, device.hostname]),
    );
    const networkByInterface = new Map<string, string>();
    for (const device of legacyDoc.devices) {
      for (const iface of device.interfaces ?? []) {
        networkByInterface.set(
          `${device.id} ${iface.id}`,
          networkNameById.get(iface.network) as string,
        );
        // Memberships (the /1 shape) name their network.
        iface.network = networkNameById.get(iface.network) ?? null;
        delete iface.id;
      }
      delete device.id;
    }
    for (const network of legacyDoc.networks) delete network.id;
    for (const device of legacyDoc.devices) {
      device.memberships = (device.interfaces ?? []).map(
        (iface: Record<string, unknown>) => {
          const { name, ...rest } = iface;
          return rest;
        },
      );
      delete device.interfaces;
    }
    for (const service of legacyDoc.services) {
      service.network = networkByInterface.get(
        `${service.device} ${service.interface}`,
      );
      service.device = hostnameById.get(service.device);
      delete service.interface;
      delete service.id;
    }
    exported.relations = exported.relations.map((relation, index) => ({
      from: hostnameById.get(
        (relation.from as unknown as { device: number }).device,
      ),
      to: hostnameById.get(
        (relation.to as unknown as { device: number }).device,
      ),
      tag: index === 0 ? "旧タグA" : "旧タグB",
      fromLabel: index === 0 ? "旧始点" : null,
      toLabel: index === 0 ? "旧終点" : null,
      color: index === 0 ? "#112233" : "#445566",
    }));

    const response = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(exported),
    });
    expect(response.status).toBe(200);
    const portal = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    expect(portal.relationNames).toHaveLength(2);
    expect(
      portal.relationNames.find((relationName) => relationName.name === "旧タグA"),
    ).toEqual(
      expect.objectContaining({
        color: "#112233",
        relationCount: 1,
      }),
    );
    expect(
      portal.relations.find(
        (relation) => relation.relationName === "旧タグA",
      ),
    ).toEqual(
      expect.objectContaining({
        fromLabel: "旧始点",
        toLabel: "旧終点",
      }),
    );
  });

  it("supports service relation endpoints, follows services on re-home, and blocks service delete with relations", async () => {
    const postJson = (path: string, body: unknown) =>
      app.request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    await postJson("/api/relation-names", {
      name: "連携",
      color: "#7c3aed",
    });

    // Service (gitea, id 1 on device 1) -> interface 2 (device 2).
    const mixedResponse = await postJson("/api/relations", {
      relationName: "連携",
      fromServiceId: 1,
      toInterfaceId: 2,
      fromLabel: "Webhook",
      toLabel: "",
    });
    expect(mixedResponse.status).toBe(201);
    const mixed = await json<PortalApiData["relations"][number]>(
      mixedResponse,
    );
    expect(mixed).toEqual(
      expect.objectContaining({
        fromServiceId: 1,
        fromInterfaceId: null,
        fromServiceName: "おうちGit",
        fromDeviceId: 1,
        toDeviceId: 2,
      }),
    );

    // Service -> service on another device.
    const servicePairResponse = await postJson("/api/relations", {
      relationName: "連携",
      fromServiceId: 1,
      toServiceId: 4,
      fromLabel: "",
      toLabel: "",
    });
    expect(servicePairResponse.status).toBe(201);

    // An interface relation pinned to gitea's current interface.
    const pinnedResponse = await postJson("/api/relations", {
      relationName: "連携",
      fromInterfaceId: 1,
      toInterfaceId: 2,
      fromLabel: "DB接続",
      toLabel: "5432/tcp",
    });
    expect(pinnedResponse.status).toBe(201);

    // Duplicate (same name, endpoints, labels) is rejected.
    expect(
      (
        await postJson("/api/relations", {
          relationName: "連携",
          fromServiceId: 1,
          toInterfaceId: 2,
          fromLabel: "Webhook",
          toLabel: "",
        })
      ).status,
    ).toBe(400);
    // Both endpoint kinds on one side.
    expect(
      (
        await postJson("/api/relations", {
          relationName: "連携",
          fromServiceId: 1,
          fromInterfaceId: 1,
          toInterfaceId: 2,
        })
      ).status,
    ).toBe(400);
    // No endpoint on one side.
    expect(
      (
        await postJson("/api/relations", {
          relationName: "連携",
          toInterfaceId: 2,
        })
      ).status,
    ).toBe(400);
    // The same service on both sides.
    expect(
      (
        await postJson("/api/relations", {
          relationName: "連携",
          fromServiceId: 1,
          toServiceId: 1,
        })
      ).status,
    ).toBe(400);

    // YAML export writes service endpoints by service id.
    const exported = await app.request("/api/export?project=1");
    const document = parseYaml(await exported.text()) as {
      relations: Array<Record<string, unknown>>;
    };
    expect(document.relations).toContainEqual(
      expect.objectContaining({
        relationName: expect.any(Number),
        from: { service: 1 },
        fromLabel: "Webhook",
      }),
    );
    expect(document.relations).toContainEqual(
      expect.objectContaining({
        relationName: expect.any(Number),
        from: { service: 1 },
        to: { service: 4 },
      }),
    );

    // Re-home gitea to interface 3 (device 3): service endpoints
    // follow the service, the interface endpoint stays pinned.
    const beforeMove = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    const gitea = beforeMove.services.find((service) => service.id === 1)!;
    const rehome = await app.request("/api/services/1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        interfaceId: 3,
        petname: gitea.petname,
        description: gitea.description,
        port: gitea.port,
        protocol: gitea.protocol,
        scheme: gitea.scheme,
        topPath: gitea.topPath,
        monitorPath: gitea.monitorPath,
        serviceUrl: gitea.serviceUrl,
        iconKey: gitea.iconKey,
      }),
    });
    expect(rehome.status).toBe(200);
    const afterMove = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    const movedMixed = afterMove.relations.find(
      (relation) => relation.id === mixed.id,
    );
    expect(movedMixed?.fromDeviceId).toBe(3);
    const pinned = afterMove.relations.find(
      (relation) => relation.fromLabel === "DB接続",
    );
    expect(pinned?.fromDeviceId).toBe(1);

    // A service with endpoint relations cannot be deleted.
    const blocked = await app.request("/api/services/1", {
      method: "DELETE",
    });
    expect(blocked.status).toBe(409);
    const afterBlocked = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    expect(
      afterBlocked.relations.some(
        (relation) =>
          relation.fromServiceId === 1 || relation.toServiceId === 1,
      ),
    ).toBe(true);
    for (const relation of afterBlocked.relations.filter(
      (relation) =>
        relation.fromServiceId === 1 || relation.toServiceId === 1,
    )) {
      expect(
        (
          await app.request(`/api/relations/${relation.id}`, {
            method: "DELETE",
          })
        ).status,
      ).toBe(200);
    }
    const deleted = await app.request("/api/services/1", {
      method: "DELETE",
    });
    expect(deleted.status).toBe(200);
    const afterDelete = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    expect(
      afterDelete.relations.some(
        (relation) => relation.fromLabel === "DB接続",
      ),
    ).toBe(true);
  });

  it("accepts legacy YAML without properties and rejects duplicate property keys", async () => {
    const exportedYaml = await (await app.request("/api/export?project=1")).text();
    const legacyDocument = parseYaml(exportedYaml) as {
      devices: Array<Record<string, unknown>>;
      services: Array<Record<string, unknown>>;
    };
    for (const item of [
      ...legacyDocument.devices,
      ...legacyDocument.services,
    ]) {
      delete item.properties;
    }

    const legacyImport = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(legacyDocument),
    });
    expect(legacyImport.status).toBe(200);
    const legacyPortal = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    expect(
      legacyPortal.devices.every(
        (device) => Object.keys(device.properties).length === 0,
      ),
    ).toBe(true);
    expect(
      legacyPortal.services.every(
        (service) => Object.keys(service.properties).length === 0,
      ),
    ).toBe(true);

    const duplicateYaml = exportedYaml.replace(
      "    properties: {}\n",
      "    properties:\n      duplicate_key: one\n      duplicate_key: two\n",
    );
    expect(duplicateYaml).not.toBe(exportedYaml);
    const before = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    const duplicateImport = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: duplicateYaml,
    });
    expect(duplicateImport.status).toBe(400);
    expect(
      (await json<{ issues: Array<{ message: string }> }>(duplicateImport))
        .issues,
    ).toContainEqual(
      expect.objectContaining({
        message: expect.stringContaining("Map keys must be unique"),
      }),
    );
    expect(
      await json<PortalApiData>(await app.request("/api/portal")),
    ).toEqual(before);
  });

  it("leaves the database unchanged for malformed YAML and invalid references", async () => {
    const before = await json<PortalApiData>(
      await app.request("/api/portal"),
    );

    const malformed = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: "format: [broken",
    });
    expect(malformed.status).toBe(400);
    expect(
      (await json<{ issues: unknown[] }>(malformed)).issues.length,
    ).toBeGreaterThan(0);
    expect(
      await json<PortalApiData>(await app.request("/api/portal")),
    ).toEqual(before);

    const exported = parseYaml(
      await (await app.request("/api/export?project=1")).text(),
    ) as {
      services: Array<{ device: string }>;
    };
    exported.services[0].device = "missing-device";
    const invalid = await app.request("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/yaml" },
      body: stringifyYaml(exported),
    });
    expect(invalid.status).toBe(400);
    const invalidBody = await json<{
      issues: Array<{ path: string; message: string }>;
    }>(invalid);
    expect(invalidBody.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: expect.stringContaining("services[0].device"),
        }),
      ]),
    );
    expect(
      await json<PortalApiData>(await app.request("/api/portal")),
    ).toEqual(before);
  });

  it("migrates an existing pre-petname database with ALTER TABLE", () => {
    const legacyPath = join(directory, "legacy.sqlite");
    const legacySchema = readFileSync(
      resolve(process.cwd(), "contract-v1/schema.sql"),
      "utf8",
    ).replace("  petname TEXT,\n", "");
    const legacyDatabase = new DatabaseSync(legacyPath);
    legacyDatabase.exec(legacySchema);
    legacyDatabase.close();

    database.close();
    database = new PortalDatabase({ seedPath: fixtureSeedPath, filename: legacyPath });
    app = createApp(database);

    const columns = database.database
      .prepare("PRAGMA table_info(devices)")
      .all() as Array<{ name: string }>;
    expect(columns.map((column) => column.name)).toContain("petname");
    expect(
      database
        .listDevices()
        .find((device) => device.hostname === "nanopi-r2s")?.petname,
    ).toBe("門番");
  });

  it("stores dashboard and legacy icon references as canonical references", async () => {
    const iface = database.listInterfaces()[0];
    for (const [name, iconKey, expected] of [
      [
        "dashboard-icon",
        "dashboard:plex",
        "url:https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/plex.svg",
      ],
      ["favicon-icon", "favicon", null],
      ["unset-icon", null, null],
      [
        "url-icon",
        "url:https://icons.example/custom.svg",
        "url:https://icons.example/custom.svg",
      ],
    ] as const) {
      const response = await app.request("/api/services", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          interfaceId: iface.id,
          petname: name,
          description: null,
          port: 8080,
          protocol: "tcp",
          scheme: "http",
          topPath: "/",
          monitorPath: "/",
          serviceUrl: null,
          iconKey,
          }),
      });
      expect(response.status).toBe(201);
      expect(await json<PortalApiService>(response)).toEqual(
        expect.objectContaining({ iconKey: expected }),
      );
    }
    // Retired generic / preset references canonicalize to unset on write.
    const legacy = await app.request("/api/services", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        interfaceId: iface.id,
        petname: "legacy-preset",
        description: null,
        port: 8080,
        protocol: "tcp",
        scheme: "http",
        topPath: "/",
        monitorPath: "/",
        serviceUrl: null,
        iconKey: "preset:gitea",
      }),
    });
    expect(legacy.status).toBe(201);
    expect(await json<PortalApiService>(legacy)).toEqual(
      expect.objectContaining({ iconKey: null }),
    );
    expect(
      (await app.request("/api/icons/dashboard/plex")).status,
    ).toBe(404);
  });

  it("round-trips unset and URL references through YAML (favicon retires to unset)", async () => {
    const services = database.listServices();
    database.database
      .prepare("UPDATE services SET icon_key = ? WHERE id = ?")
      .run("dashboard:plex", services[0].id);
    database.database
      .prepare("UPDATE services SET icon_key = ? WHERE id = ?")
      .run("generic:mail", services[1].id);
    database.database
      .prepare("UPDATE services SET icon_key = ? WHERE id = ?")
      .run("preset:gitea", services[2].id);
    database.database
      .prepare("UPDATE services SET icon_key = ? WHERE id = ?")
      .run("favicon", services[3].id);
    database.database
      .prepare(
        "UPDATE services SET icon_key = ?, favicon_url = NULL WHERE id = ?",
      )
      .run("url:https://icons.example/custom.svg", services[4].id);

    const exported = parseYaml(
      await (await app.request("/api/export?project=1")).text(),
    ) as {
      services: Array<{ iconKey: string | null }>;
    };
    expect(exported.services.map((service) => service.iconKey)).toEqual(
      expect.arrayContaining([
        "url:https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/plex.svg",
        null,
        null,
        null,
        "url:https://icons.example/custom.svg",
      ]),
    );
    expect(
      exported.services.every(
        (service) =>
          service.iconKey === null || /^url:/.test(service.iconKey),
      ),
    ).toBe(true);

    const targetDatabase = new PortalDatabase({ seedPath: fixtureSeedPath,
      filename: join(directory, "icon-round-trip.sqlite"),
    });
    const targetApp = createApp(targetDatabase);
    const legacyImport = structuredClone(exported) as {
      services: Array<{
        iconKey: string | null;
        faviconUrl?: string | null;
      }>;
    };
    legacyImport.services[0].iconKey = "dashboard:plex";
    legacyImport.services[1].iconKey = "preset:gitea";
    legacyImport.services[2].iconKey = "generic:mail";
    legacyImport.services[3].iconKey = "favicon";
    // A legacy file carries only faviconUrl, with no iconKey field at all.
    delete (legacyImport.services[4] as { iconKey?: string | null }).iconKey;
    legacyImport.services[4].faviconUrl =
      "https://icons.example/legacy-favicon.png";
    try {
      const imported = await targetApp.request("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/yaml" },
        body: stringifyYaml(legacyImport),
      });
      expect(imported.status).toBe(200);

      const reExported = parseYaml(
        await (await targetApp.request("/api/export?project=1")).text(),
      ) as {
        exportedAt?: string;
        services: Array<{ iconKey: string | null }>;
      };
      expect(reExported.services.map((service) => service.iconKey)).toEqual(
        expect.arrayContaining([
          "url:https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/plex.svg",
          null,
          null,
          null,
          "url:https://icons.example/legacy-favicon.png",
        ]),
      );
      expect(
        reExported.services.every(
          (service) =>
            service.iconKey === null || /^url:/.test(service.iconKey),
        ),
      ).toBe(true);
      expect(
        targetDatabase
          .listServices()
          .find((service) => service.petname === services[0].petname)
          ?.iconKey,
      ).toBe(
        "url:https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/plex.svg",
      );
    } finally {
      targetDatabase.close();
    }
  });

  it("supports ssh / rdp / none services with a sshUsername (migration 025)", async () => {
    const device = await json<PortalApiDevice>(
      await app.request("/api/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostname: "link-kind-box",
          category: "physical",
          meterEnabled: false,
        }),
      }),
    );
    const iface = await json<PortalApiInterface>(
      await app.request("/api/interfaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: device.id,
          name: "eth0",
          networkId: null,
          ip: "10.9.0.2",
        }),
      }),
    );
    const base = {
      interfaceId: iface.id,
      description: null,
      protocol: "tcp",
      topPath: "/",
      monitorPath: "/",
      serviceUrl: null,
      iconKey: null,
    };
    const post = (body: Record<string, unknown>) =>
      app.request("/api/services", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

    const sshResponse = await post({
      ...base,
      petname: "box-ssh",
      port: 22,
      scheme: "ssh",
      sshUsername: "root",
    });
    expect(sshResponse.status).toBe(201);
    const ssh = await json<PortalApiService>(sshResponse);
    expect(ssh.url).toBe("ssh://root@10.9.0.2:22");
    expect(ssh.monitorUrl).toBeNull();
    expect(ssh.sshUsername).toBe("root");

    const rdpResponse = await post({
      ...base,
      petname: "box-rdp",
      port: 3389,
      scheme: "rdp",
      sshUsername: "moguno",
    });
    expect(rdpResponse.status).toBe(201);
    const rdp = await json<PortalApiService>(rdpResponse);
    expect(rdp.url).toBeNull();
    expect(rdp.monitorUrl).toBeNull();
    expect(rdp.sshUsername).toBe("moguno");

    // scheme none could not be persisted before migration 025
    // (the base schema CHECK only allowed http/https).
    const noneResponse = await post({
      ...base,
      petname: "box-none",
      port: 5432,
      scheme: "none",
      sshUsername: null,
    });
    expect(noneResponse.status).toBe(201);

    const badUsername = await post({
      ...base,
      petname: "box-bad",
      port: 22,
      scheme: "ssh",
      sshUsername: "bad user",
    });
    expect(badUsername.status).toBe(400);

    // Migration compatibility (045): the old field name is still
    // accepted on input and read across to sshUsername.
    const legacyResponse = await post({
      ...base,
      petname: "box-legacy",
      port: 22,
      scheme: "ssh",
      username: "legacy",
    });
    expect(legacyResponse.status).toBe(201);
    const legacy = await json<PortalApiService>(legacyResponse);
    expect(legacy.sshUsername).toBe("legacy");
    expect(legacy).not.toHaveProperty("username");

    const exported = await (await app.request("/api/export?project=1")).text();
    expect(exported).toContain('sshUsername: "root"');
    expect(exported).toContain('sshUsername: "moguno"');
    expect(exported).not.toContain('username: "');
  });

  it("orders devices, services, networks and relation names by display order and renumbers them (migration 026)", async () => {
    const postDevice = (body: Record<string, unknown>) =>
      app.request("/api/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const createOrdered = async (
      hostname: string,
      sortOrder?: number,
    ) => {
      const response = await postDevice({
        hostname,
        category: "physical",
        meterEnabled: false,
        ...(sortOrder !== undefined ? { sortOrder } : {}),
      });
      expect(response.status).toBe(201);
      return json<PortalApiDevice>(response);
    };

    const third = await createOrdered("order-third", 30);
    const first = await createOrdered("order-first", 10);
    const second = await createOrdered("order-second", 20);
    const appended = await createOrdered("order-appended");
    // No sortOrder on create appends after the project's current max.
    expect(appended.sortOrder).toBeGreaterThan(third.sortOrder);

    const portal = await json<PortalApiData>(await app.request("/api/portal"));
    const orderedIds = portal.devices
      .filter((device) =>
        ["order-first", "order-second", "order-third"].includes(
          device.hostname,
        ),
      )
      .map((device) => device.hostname);
    expect(orderedIds).toEqual([
      "order-first",
      "order-second",
      "order-third",
    ]);

    // Updating sortOrder moves the device; omitting it preserves it.
    const moveResponse = await app.request(`/api/devices/${third.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hostname: third.hostname,
        petname: third.petname,
        category: third.category,
        sshUser: third.sshUser,
        sshPort: third.sshPort,
        meterEnabled: third.meterEnabled,
        description: third.description,
        properties: third.properties,
        sortOrder: 5,
      }),
    });
    expect(moveResponse.status).toBe(200);
    expect((await json<PortalApiDevice>(moveResponse)).sortOrder).toBe(5);

    for (const bad of [-1, 1.5, 2_147_483_648]) {
      const response = await postDevice({
        hostname: `order-bad-${bad}`,
        category: "physical",
        meterEnabled: false,
        sortOrder: bad,
      });
      expect(response.status).toBe(400);
    }

    // Relation names follow the same rule.
    const postRelationName = (body: Record<string, unknown>) =>
      app.request("/api/relation-names", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    await postRelationName({
      name: "順序テストB",
      color: "#111111",
      sortOrder: 20,
    });
    await postRelationName({
      name: "順序テストA",
      color: "#222222",
      sortOrder: 10,
    });
    const names = await json<PortalApiRelationName[]>(
      await app.request("/api/relation-names"),
    );
    const testNames = names
      .filter((item) => item.name.startsWith("順序テスト"))
      .map((item) => item.name);
    expect(testNames).toEqual(["順序テストA", "順序テストB"]);

    // Renumbering keeps the visible order and spaces the values evenly.
    const before = await json<PortalApiData>(
      await app.request("/api/portal"),
    );
    const beforeOrder = before.devices.map((device) => device.id);
    const renumberResponse = await app.request(
      "/api/projects/1/renumber-display-order",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step: 5 }),
      },
    );
    expect(renumberResponse.status).toBe(200);
    const renumbered = await json<{
      step: number;
      counts: { devices: number };
    }>(renumberResponse);
    expect(renumbered.counts.devices).toBe(before.devices.length);

    const after = await json<PortalApiData>(await app.request("/api/portal"));
    expect(after.devices.map((device) => device.id)).toEqual(beforeOrder);
    expect(after.devices.map((device) => device.sortOrder)).toEqual(
      after.devices.map((_, index) => (index + 1) * 5),
    );

    for (const badStep of [0, 1001, 2.5]) {
      const response = await app.request(
        "/api/projects/1/renumber-display-order",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ step: badStep }),
        },
      );
      expect(response.status).toBe(400);
    }
    const missingProject = await app.request(
      "/api/projects/9999/renumber-display-order",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step: 10 }),
      },
    );
    expect(missingProject.status).toBe(404);

    // The display order survives a YAML round trip (the document
    // sequence carries it; import reassigns 10, 20, 30, ...).
    const exported = await (await app.request("/api/export?project=1")).text();
    const importedDatabase = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: ":memory:",
    });
    try {
      const importedApp = createApp(importedDatabase);
      const importResponse = await importedApp.request("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/yaml" },
        body: exported,
      });
      expect(importResponse.status).toBe(200);
      const importedPortal = await json<PortalApiData>(
        await importedApp.request("/api/portal"),
      );
      const projectOneDevices = importedPortal.devices.filter(
        (device) => device.projectId === 1,
      );
      expect(projectOneDevices.map((device) => device.hostname)).toEqual(
        after.devices.map((device) => device.hostname),
      );
      expect(projectOneDevices.map((device) => device.sortOrder)).toEqual(
        projectOneDevices.map((_, index) => (index + 1) * 10),
      );
    } finally {
      importedDatabase.close();
    }
  });
  it("orders relations by sortOrder (migration 047) and carries the order through YAML by position only", async () => {
    const post = (path: string, body: Record<string, unknown>) =>
      app.request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    await post("/api/relation-names", { name: "順序関係", color: "#123456" });
    const create = async (label: string, sortOrder?: number) => {
      const response = await post("/api/relations", {
        relationName: "順序関係",
        fromInterfaceId: 4,
        toInterfaceId: 2,
        fromLabel: label,
        toLabel: "",
        ...(sortOrder !== undefined ? { sortOrder } : {}),
      });
      expect(response.status).toBe(201);
      return json<PortalApiRelation>(response);
    };
    const third = await create("順序C", 30);
    const first = await create("順序A", 10);
    const tied = await create("順序A2", 10);
    const appended = await create("順序D");
    // No sortOrder on create appends after the project's max.
    expect(appended.sortOrder).toBeGreaterThan(third.sortOrder);

    const labels = async () =>
      (await json<PortalApiRelation[]>(await app.request("/api/relations")))
        .filter((relation) => relation.relationName === "順序関係")
        .map((relation) => relation.fromLabel);
    // Duplicates are allowed; ties fall back to id.
    expect(await labels()).toEqual(["順序A", "順序A2", "順序C", "順序D"]);
    expect(first.id).toBeLessThan(tied.id);

    const put = (id: number, body: Record<string, unknown>) =>
      app.request(`/api/relations/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          relationName: "順序関係",
          fromInterfaceId: 4,
          toInterfaceId: 2,
          fromLabel: "順序C",
          toLabel: "",
          ...body,
        }),
      });
    // Omitting sortOrder on update preserves it; giving one moves it.
    expect((await json<PortalApiRelation>(await put(third.id, {}))).sortOrder).toBe(30);
    expect(
      (await json<PortalApiRelation>(await put(third.id, { sortOrder: 5 })))
        .sortOrder,
    ).toBe(5);
    expect(await labels()).toEqual(["順序C", "順序A", "順序A2", "順序D"]);

    for (const bad of [-1, 1.5, 2_147_483_648]) {
      const response = await post("/api/relations", {
        relationName: "順序関係",
        fromInterfaceId: 4,
        toInterfaceId: 2,
        fromLabel: `順序bad${bad}`,
        sortOrder: bad,
      });
      expect(response.status).toBe(400);
    }

    // Export: ouchi-ledger/28, no sortOrder key, array order is
    // the display order.
    const exported = await (await app.request("/api/export?project=1")).text();
    const document = parseYaml(exported) as {
      format: string;
      relations: Array<Record<string, unknown>>;
    };
    expect(document.format).toBe("ouchi-ledger/28");
    for (const relation of document.relations) {
      expect(relation).not.toHaveProperty("sortOrder");
    }
    const exportedLabels = document.relations
      .map((relation) => relation.fromLabel)
      .filter((label) => typeof label === "string" && label.startsWith("順序"));
    expect(exportedLabels).toEqual(["順序C", "順序A", "順序A2", "順序D"]);

    // Import (the old /21 shape, no sortOrder key) reassigns
    // 10, 20, 30, ... by appearance, so the order survives.
    const importedDatabase = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: ":memory:",
    });
    try {
      const importedApp = createApp(importedDatabase);
      const importResponse = await importedApp.request("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/yaml" },
        body: exported,
      });
      expect(importResponse.status).toBe(200);
      const imported = (
        await json<PortalApiRelation[]>(
          await importedApp.request("/api/relations"),
        )
      ).filter((relation) => relation.projectId === 1);
      expect(
        imported
          .filter((relation) => relation.relationName === "順序関係")
          .map((relation) => relation.fromLabel),
      ).toEqual(["順序C", "順序A", "順序A2", "順序D"]);
      expect(imported.map((relation) => relation.sortOrder)).toEqual(
        imported.map((_, index) => (index + 1) * 10),
      );
    } finally {
      importedDatabase.close();
    }
  });

  it("migration 047 adds relations.sort_order spaced by id within each project", async () => {
    // Simulate a pre-047 database by dropping the column, then
    // reopening so the migration runs.
    database.database.exec("ALTER TABLE relations DROP COLUMN sort_order");
    database.close();
    database = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: join(directory, "ledger.sqlite"),
    });
    app = createApp(database);
    const rows = database.database
      .prepare(
        "SELECT project_id, sort_order FROM relations ORDER BY project_id, id",
      )
      .all() as Array<{ project_id: number; sort_order: number }>;
    expect(rows.length).toBeGreaterThan(0);
    const byProject = new Map<number, number[]>();
    for (const row of rows) {
      byProject.set(row.project_id, [
        ...(byProject.get(row.project_id) ?? []),
        row.sort_order,
      ]);
    }
    for (const orders of byProject.values()) {
      expect(orders).toEqual(orders.map((_, index) => (index + 1) * 10));
    }
  });


  describe("jump device （踏み台デバイス）", () => {
    async function createDevice(
      hostname: string,
      extra: Record<string, unknown> = {},
    ) {
      const response = await app.request("/api/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostname,
          category: "physical",
          meterEnabled: false,
          ...extra,
        }),
      });
      return response;
    }
    async function addInterface(
      deviceId: number,
      ip: string | null,
      name = "eth0",
    ) {
      const response = await app.request("/api/interfaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId, name, networkId: 1, ip }),
      });
      expect(response.status).toBe(201);
      return json<{ id: number }>(response);
    }
    async function putDevice(
      device: PortalApiDevice,
      extra: Record<string, unknown>,
    ) {
      const { id, interfaces, ...rest } = device;
      return app.request(`/api/devices/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...rest, sshUser: rest.sshUser ?? "pi", ...extra }),
      });
    }

    it("validates jump references and resolves jumpRoute in targets", async () => {
      const c = await json<PortalApiDevice>(
        await createDevice("jump-c", { sshPort: 2202 }),
      );
      const cIface = await addInterface(c.id, "192.168.0.203");
      const b = await json<PortalApiDevice>(
        await createDevice("jump-b", { jumpDeviceId: c.id }),
      );
      const bIface = await addInterface(b.id, "192.168.0.202");
      const a = await json<PortalApiDevice>(
        await createDevice("jump-a", { jumpDeviceId: b.id }),
      );
      const aIface = await addInterface(a.id, "192.168.0.201");
      expect(a.jumpDeviceId).toBe(b.id);
      // Management I/Fs make a/b/c info targets; c also proves a
      // hop resolves even without monitorEnabled.
      for (const [device, iface] of [
        [a, aIface],
        [b, bIface],
        [c, cIface],
      ] as const) {
        const current = database.getDevice(device.id)!;
        const response = await putDevice(current, {
          managementInterfaceId: iface.id,
          ...(device.id === c.id ? { monitorEnabled: false } : {}),
        });
        expect(response.status).toBe(200);
      }

      const targets = await json<any>(
        await app.request("/api/monitoring/targets"),
      );
      expect(targets.version).toBe(4);
      const infoA = targets.info.find(
        (entry: any) => entry.deviceId === a.id,
      );
      // Connection order: first hop (c) first.
      expect(infoA.jumpRoute).toEqual([
        {
          deviceId: c.id,
          deviceName: "jump-c",
          ip: "192.168.0.203",
          sshPort: 2202,
        },
        { deviceId: b.id, deviceName: "jump-b", ip: "192.168.0.202" },
      ]);
      const infoB = targets.info.find(
        (entry: any) => entry.deviceId === b.id,
      );
      expect(infoB.jumpRoute).toHaveLength(1);
      // c is monitor-off: not an info entry itself.
      expect(
        targets.info.some((entry: any) => entry.deviceId === c.id),
      ).toBe(false);

      // Self reference, unknown id, cycle: all 400.
      const currentA = database.getDevice(a.id)!;
      expect(
        (await putDevice(currentA, { jumpDeviceId: a.id })).status,
      ).toBe(400);
      expect(
        (await putDevice(currentA, { jumpDeviceId: 999999 })).status,
      ).toBe(400);
      const currentC = database.getDevice(c.id)!;
      expect(
        (await putDevice(currentC, { jumpDeviceId: a.id })).status,
      ).toBe(400);
      // Cross-project reference: 400.
      const project = await json<PortalApiProject>(
        await app.request("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "jump-other" }),
        }),
      );
      const other = await json<PortalApiDevice>(
        await createDevice("jump-other-device", {
          projectId: project.id,
        }),
      );
      expect(
        (await putDevice(currentA, { jumpDeviceId: other.id })).status,
      ).toBe(400);
      // Create with an unknown jump device: 400.
      expect(
        (await createDevice("jump-bad", { jumpDeviceId: 999999 }))
          .status,
      ).toBe(400);

      // Deleting a referenced jump device: 409 with blockers.
      const blocked = await app.request(`/api/devices/${b.id}`, {
        method: "DELETE",
      });
      expect(blocked.status).toBe(409);
      const blockedBody = await json<any>(blocked);
      expect(blockedBody.blockers.jumpDevices).toBe(1);

      // A hop without an address omits the whole route.
      const noAddr = await json<PortalApiDevice>(
        await createDevice("jump-noaddr"),
      );
      const d = await json<PortalApiDevice>(
        await createDevice("jump-d", { jumpDeviceId: noAddr.id }),
      );
      const dIface = await addInterface(d.id, "192.168.0.204");
      const currentD = database.getDevice(d.id)!;
      await putDevice(currentD, { managementInterfaceId: dIface.id });
      const targets2 = await json<any>(
        await app.request("/api/monitoring/targets"),
      );
      const infoD = targets2.info.find(
        (entry: any) => entry.deviceId === d.id,
      );
      expect(infoD).toBeDefined();
      expect(infoD.jumpRoute).toBeUndefined();
    });

    it("round-trips jumpDevice through ledger/22 and imports /21", async () => {
      const bastion = await json<PortalApiDevice>(
        await createDevice("ledger-bastion"),
      );
      const inner = await json<PortalApiDevice>(
        await createDevice("ledger-inner", { jumpDeviceId: bastion.id }),
      );
      const exported = await (
        await app.request("/api/export?project=1")
      ).text();
      const document = parseYaml(exported) as any;
      expect(document.format).toBe("ouchi-ledger/28");
      const exportedInner = document.devices.find(
        (device: any) => device.hostname === "ledger-inner",
      );
      expect(exportedInner.jumpDevice).toBe(bastion.id);
      const exportedBastion = document.devices.find(
        (device: any) => device.hostname === "ledger-bastion",
      );
      expect(exportedBastion.jumpDevice).toBeUndefined();

      // Re-import remaps the reference to the new ids.
      const imported = await app.request("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/yaml" },
        body: exported,
      });
      expect(imported.status).toBe(200);
      const devices = database.listDevices();
      const newInner = devices.find(
        (device) => device.hostname === "ledger-inner",
      )!;
      const newBastion = devices.find(
        (device) => device.hostname === "ledger-bastion",
      )!;
      expect(newInner.jumpDeviceId).toBe(newBastion.id);
      expect(newBastion.jumpDeviceId).toBeNull();

      // A /21 document (no jumpDevice keys) imports with null.
      const legacy = exported
        .replace("ouchi-ledger/28", "ouchi-ledger/21")
        .replace(/^\s*jumpDevice:.*\n/gm, "");
      const legacyImported = await app.request("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/yaml" },
        body: legacy,
      });
      expect(legacyImported.status).toBe(200);
      expect(
        database
          .listDevices()
          .find((device) => device.hostname === "ledger-inner")
          ?.jumpDeviceId,
      ).toBeNull();

      // Import rejects cycles, self references and unknown ids.
      const cyclic = parseYaml(exported) as any;
      const cyclicBastion = cyclic.devices.find(
        (device: any) => device.hostname === "ledger-bastion",
      );
      const cyclicInner = cyclic.devices.find(
        (device: any) => device.hostname === "ledger-inner",
      );
      cyclicBastion.jumpDevice = cyclicInner.id;
      const cyclicResponse = await app.request("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/yaml" },
        body: stringifyYaml(cyclic),
      });
      expect(cyclicResponse.status).toBe(400);

      const selfRef = parseYaml(exported) as any;
      const selfInner = selfRef.devices.find(
        (device: any) => device.hostname === "ledger-inner",
      );
      selfInner.jumpDevice = selfInner.id;
      expect(
        (
          await app.request("/api/import", {
            method: "POST",
            headers: { "Content-Type": "application/yaml" },
            body: stringifyYaml(selfRef),
          })
        ).status,
      ).toBe(400);

      const unknown = parseYaml(exported) as any;
      unknown.devices.find(
        (device: any) => device.hostname === "ledger-inner",
      ).jumpDevice = 999999;
      expect(
        (
          await app.request("/api/import", {
            method: "POST",
            headers: { "Content-Type": "application/yaml" },
            body: stringifyYaml(unknown),
          })
        ).status,
      ).toBe(400);
      expect(inner.jumpDeviceId).toBe(bastion.id);
    });
  });

  describe("service forward source （転送元）", () => {
    async function createDevice(hostname: string) {
      const response = await app.request("/api/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostname,
          category: "physical",
          meterEnabled: false,
        }),
      });
      expect(response.status).toBe(201);
      return json<{ id: number }>(response);
    }
    async function addInterface(
      deviceId: number,
      ip: string | null,
      name = "eth0",
    ) {
      const response = await app.request("/api/interfaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId, name, networkId: 1, ip }),
      });
      expect(response.status).toBe(201);
      return json<{ id: number }>(response);
    }
    async function createService(extra: Record<string, unknown>) {
      return app.request("/api/services", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          petname: "vm-web",
          port: 8080,
          protocol: "tcp",
          scheme: "http",
          topPath: "/app",
          monitorPath: "/health",
          monitorEnabled: true,
          ...extra,
        }),
      });
    }

    it("builds service and monitor URLs from the forward source", async () => {
      const host = await createDevice("forward-host");
      const hostIface = await addInterface(host.id, "192.168.0.50");
      const vm = await createDevice("forward-vm");
      const vmIface = await addInterface(vm.id, "10.0.0.5");

      const created = await json<any>(
        await createService({
          interfaceId: vmIface.id,
          forwardInterfaceId: hostIface.id,
          forwardPort: 18080,
        }),
      );
      expect(created.forwardInterfaceId).toBe(hostIface.id);
      expect(created.forwardPort).toBe(18080);
      expect(created.forwardIp).toBe("192.168.0.50");
      expect(created.url).toBe("http://192.168.0.50:18080/app");
      expect(created.monitorUrl).toBe(
        "http://192.168.0.50:18080/health",
      );

      // targets carries the same forwarded monitor URL.
      const targets = await json<any>(
        await app.request("/api/monitoring/targets"),
      );
      const entry = targets.services.find(
        (service: any) => service.id === created.id,
      );
      expect(entry.url).toBe("http://192.168.0.50:18080/health");

      // Omitting the pair on update keeps it; explicit nulls clear.
      const { id, url, monitorUrl, forwardIp, ...rest } = created;
      const { forwardInterfaceId, forwardPort, ...withoutForward } = rest;
      const kept = await json<any>(
        await app.request(`/api/services/${id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(withoutForward),
        }),
      );
      expect(kept.forwardInterfaceId).toBe(hostIface.id);
      const cleared = await json<any>(
        await app.request(`/api/services/${id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...rest,
            forwardInterfaceId: null,
            forwardPort: null,
          }),
        }),
      );
      expect(cleared.forwardInterfaceId).toBeNull();
      expect(cleared.url).toBe("http://10.0.0.5:8080/app");
    });

    it("rejects half pairs, serviceUrl exclusion, and bad references", async () => {
      const host = await createDevice("forward-host2");
      const hostIface = await addInterface(host.id, "192.168.0.51");
      const vm = await createDevice("forward-vm2");
      const vmIface = await addInterface(vm.id, "10.0.0.6");

      for (const extra of [
        { forwardInterfaceId: hostIface.id },
        { forwardPort: 18081 },
        { forwardInterfaceId: hostIface.id, forwardPort: 0 },
        { forwardInterfaceId: hostIface.id, forwardPort: 70000 },
        { forwardInterfaceId: 999999, forwardPort: 18081 },
        {
          forwardInterfaceId: hostIface.id,
          forwardPort: 18081,
          serviceUrl: "http://example.com/",
        },
      ]) {
        const response = await createService({
          interfaceId: vmIface.id,
          ...extra,
        });
        expect(response.status).toBe(400);
      }

      // Another project's interface is not a valid forward source.
      const project = await json<any>(
        await app.request("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "forward-other" }),
        }),
      );
      const otherDevice = await json<any>(
        await app.request("/api/devices", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: project.id,
            hostname: "forward-other-host",
            category: "physical",
            meterEnabled: false,
          }),
        }),
      );
      const otherIface = await json<any>(
        await app.request("/api/interfaces", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: project.id,
            deviceId: otherDevice.id,
            name: "eth0",
            networkId: null,
            ip: "192.168.9.9",
          }),
        }),
      );
      expect(
        (
          await createService({
            interfaceId: vmIface.id,
            forwardInterfaceId: otherIface.id,
            forwardPort: 18081,
          })
        ).status,
      ).toBe(400);
    });

    it("accepts an IP-less forward interface and blocks its deletion", async () => {
      const host = await createDevice("forward-host3");
      const hostIface = await addInterface(host.id, null);
      const vm = await createDevice("forward-vm3");
      const vmIface = await addInterface(vm.id, "10.0.0.7");
      const created = await json<any>(
        await createService({
          interfaceId: vmIface.id,
          forwardInterfaceId: hostIface.id,
          forwardPort: 18082,
        }),
      );
      expect(created.forwardIp).toBeNull();
      // No fallback to the direct address.
      expect(created.url).toBeNull();
      expect(created.monitorUrl).toBeNull();

      const deletion = await app.request(
        `/api/interfaces/${hostIface.id}`,
        { method: "DELETE" },
      );
      expect(deletion.status).toBe(409);
      const body = await json<any>(deletion);
      expect(body.blockers.forwardServices).toBe(1);
    });

    it("round-trips the forward pair through ledger/23 and imports /22", async () => {
      const host = await createDevice("forward-ledger-host");
      const hostIface = await addInterface(host.id, "192.168.0.52");
      const vm = await createDevice("forward-ledger-vm");
      const vmIface = await addInterface(vm.id, "10.0.0.8");
      await createService({
        interfaceId: vmIface.id,
        forwardInterfaceId: hostIface.id,
        forwardPort: 18083,
      });

      const exported = await (
        await app.request("/api/export?project=1")
      ).text();
      const document = parseYaml(exported) as any;
      expect(document.format).toBe("ouchi-ledger/28");
      const exportedService = document.services.find(
        (service: any) => service.petname === "vm-web",
      );
      expect(exportedService.forwardInterface).toBe(hostIface.id);
      expect(exportedService.forwardPort).toBe(18083);

      // Import into a fresh database: ids remap, pair survives.
      const importedDatabase = new PortalDatabase({
        seedPath: fixtureSeedPath,
        filename: join(directory, "forward-import.sqlite"),
      });
      try {
        const importedApp = createApp(importedDatabase);
        const response = await importedApp.request("/api/import", {
          method: "POST",
          headers: { "Content-Type": "application/yaml" },
          body: exported,
        });
        expect(response.status).toBe(200);
        const services = importedDatabase.listServices();
        const imported = services.find(
          (service) => service.petname === "vm-web",
        )!;
        expect(imported.forwardPort).toBe(18083);
        expect(imported.forwardIp).toBe("192.168.0.52");
        expect(imported.url).toBe("http://192.168.0.52:18083/app");
      } finally {
        importedDatabase.close();
      }

      // A /22 document (no forward keys) still imports.
      const legacy = parseYaml(exported) as any;
      legacy.format = "ouchi-ledger/22";
      for (const service of legacy.services) {
        delete service.forwardInterface;
        delete service.forwardPort;
      }
      expect(
        (
          await app.request("/api/import", {
            method: "POST",
            headers: { "Content-Type": "application/yaml" },
            body: stringifyYaml(legacy),
          })
        ).status,
      ).toBe(200);

      // Broken pairs and unknown references are rejected.
      for (const mutate of [
        (doc: any) => {
          delete doc.services.find(
            (service: any) => service.petname === "vm-web",
          ).forwardPort;
        },
        (doc: any) => {
          doc.services.find(
            (service: any) => service.petname === "vm-web",
          ).forwardInterface = 999999;
        },
        (doc: any) => {
          doc.services.find(
            (service: any) => service.petname === "vm-web",
          ).serviceUrl = "http://example.com/";
        },
      ]) {
        const broken = parseYaml(exported) as any;
        // The /22 import above cleared the pair; restore it first.
        const target = broken.services.find(
          (service: any) => service.petname === "vm-web",
        );
        target.forwardInterface = hostIface.id;
        target.forwardPort = 18083;
        mutate(broken);
        expect(
          (
            await app.request("/api/import", {
              method: "POST",
              headers: { "Content-Type": "application/yaml" },
              body: stringifyYaml(broken),
            })
          ).status,
        ).toBe(400);
      }
    });
  });


  describe("device admin forward source （管理画面の転送元）", () => {
    async function createDevice(
      hostname: string,
      extra: Record<string, unknown> = {},
    ) {
      return app.request("/api/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostname,
          category: "physical",
          meterEnabled: false,
          ...extra,
        }),
      });
    }
    async function addInterface(
      deviceId: number,
      ip: string | null,
      extra: Record<string, unknown> = {},
    ) {
      const response = await app.request("/api/interfaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId,
          name: "eth0",
          networkId: 1,
          ip,
          ...extra,
        }),
      });
      expect(response.status).toBe(201);
      return json<{ id: number }>(response);
    }

    it("stores the pair, keeps it on omission, clears on nulls", async () => {
      const host = await json<any>(await createDevice("admin-fwd-host"));
      const hostIface = await addInterface(host.id, "192.168.0.60");

      // adminWebEnabled off still accepts the pair (inert), and
      // adminWebPort coexists (the forward port wins in the URL).
      const created = await json<any>(
        await createDevice("admin-fwd-inner", {
          adminWebEnabled: false,
          adminWebScheme: "https",
          adminWebPort: 8443,
          adminForwardInterfaceId: hostIface.id,
          adminForwardPort: 18443,
        }),
      );
      expect(created.adminForwardInterfaceId).toBe(hostIface.id);
      expect(created.adminForwardPort).toBe(18443);
      expect(created.adminWebPort).toBe(8443);

      const { id, interfaces, ...rest } = created;
      rest.sshUser = "pi";
      const {
        adminForwardInterfaceId,
        adminForwardPort,
        ...withoutForward
      } = rest;
      const kept = await json<any>(
        await app.request(`/api/devices/${id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(withoutForward),
        }),
      );
      expect(kept.adminForwardInterfaceId).toBe(hostIface.id);
      expect(kept.adminForwardPort).toBe(18443);

      // Half of the pair on update is judged on the merged
      // state: clearing only the port is a 400.
      expect(
        (
          await app.request(`/api/devices/${id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...rest, adminForwardPort: null }),
          })
        ).status,
      ).toBe(400);

      const cleared = await json<any>(
        await app.request(`/api/devices/${id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...rest,
            adminForwardInterfaceId: null,
            adminForwardPort: null,
          }),
        }),
      );
      expect(cleared.adminForwardInterfaceId).toBeNull();
      expect(cleared.adminForwardPort).toBeNull();
    });

    it("rejects half pairs, bad ports, and bad references", async () => {
      const host = await json<any>(await createDevice("admin-fwd-host2"));
      const hostIface = await addInterface(host.id, "192.168.0.61");

      for (const [index, extra] of [
        { adminForwardInterfaceId: hostIface.id },
        { adminForwardPort: 18444 },
        { adminForwardInterfaceId: hostIface.id, adminForwardPort: 0 },
        {
          adminForwardInterfaceId: hostIface.id,
          adminForwardPort: 70000,
        },
        { adminForwardInterfaceId: 999999, adminForwardPort: 18444 },
        { adminForwardInterfaceId: "x", adminForwardPort: 18444 },
      ].entries()) {
        const response = await createDevice(
          `admin-fwd-bad-${index}`,
          extra,
        );
        expect(response.status).toBe(400);
      }

      // Another project's interface is not a valid source.
      const project = await json<any>(
        await app.request("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "admin-fwd-other" }),
        }),
      );
      const otherDevice = await json<any>(
        await createDevice("admin-fwd-other-host", {
          projectId: project.id,
        }),
      );
      const otherIface = await addInterface(otherDevice.id, "192.168.9.10", {
        projectId: project.id,
        networkId: null,
      });
      expect(
        (
          await createDevice("admin-fwd-cross", {
            adminForwardInterfaceId: otherIface.id,
            adminForwardPort: 18444,
          })
        ).status,
      ).toBe(400);
    });

    it("accepts an IP-less forward interface and blocks its deletion", async () => {
      const host = await json<any>(await createDevice("admin-fwd-host3"));
      const hostIface = await addInterface(host.id, null);
      const created = await json<any>(
        await createDevice("admin-fwd-inner3", {
          adminWebEnabled: true,
          adminWebScheme: "http",
          adminForwardInterfaceId: hostIface.id,
          adminForwardPort: 18090,
        }),
      );
      expect(created.adminForwardInterfaceId).toBe(hostIface.id);

      const deletion = await app.request(
        `/api/interfaces/${hostIface.id}`,
        { method: "DELETE" },
      );
      expect(deletion.status).toBe(409);
      const body = await json<any>(deletion);
      expect(body.blockers.adminForwardDevices).toBe(1);
    });

    it("round-trips the pair through ledger/25 and imports /24", async () => {
      const host = await json<any>(
        await createDevice("admin-fwd-ledger-host"),
      );
      const hostIface = await addInterface(host.id, "192.168.0.62");
      await createDevice("admin-fwd-ledger-inner", {
        adminWebEnabled: true,
        adminWebScheme: "https",
        adminWebPort: 8443,
        adminForwardInterfaceId: hostIface.id,
        adminForwardPort: 18445,
      });

      const exported = await (
        await app.request("/api/export?project=1")
      ).text();
      const document = parseYaml(exported) as any;
      expect(document.format).toBe("ouchi-ledger/28");
      const exportedDevice = document.devices.find(
        (device: any) => device.hostname === "admin-fwd-ledger-inner",
      );
      expect(exportedDevice.adminForwardInterface).toBe(hostIface.id);
      expect(exportedDevice.adminForwardPort).toBe(18445);
      const plainDevice = document.devices.find(
        (device: any) => device.hostname === "admin-fwd-ledger-host",
      );
      expect(plainDevice.adminForwardInterface).toBeUndefined();
      expect(plainDevice.adminForwardPort).toBeUndefined();

      // Import into a fresh database: ids remap, pair survives.
      const importedDatabase = new PortalDatabase({
        seedPath: fixtureSeedPath,
        filename: join(directory, "admin-forward-import.sqlite"),
      });
      try {
        const importedApp = createApp(importedDatabase);
        const response = await importedApp.request("/api/import", {
          method: "POST",
          headers: { "Content-Type": "application/yaml" },
          body: exported,
        });
        expect(response.status).toBe(200);
        const imported = importedDatabase
          .listDevices()
          .find((device) => device.hostname === "admin-fwd-ledger-inner")!;
        expect(imported.adminForwardPort).toBe(18445);
        const importedHost = importedDatabase
          .listDevices()
          .find((device) => device.hostname === "admin-fwd-ledger-host")!;
        expect(imported.adminForwardInterfaceId).toBe(
          importedHost.interfaces[0].id,
        );
      } finally {
        importedDatabase.close();
      }

      // A /24 document (no admin forward keys) still imports,
      // as no forward source.
      const legacy = parseYaml(exported) as any;
      legacy.format = "ouchi-ledger/24";
      for (const device of legacy.devices) {
        delete device.adminForwardInterface;
        delete device.adminForwardPort;
      }
      expect(
        (
          await app.request("/api/import", {
            method: "POST",
            headers: { "Content-Type": "application/yaml" },
            body: stringifyYaml(legacy),
          })
        ).status,
      ).toBe(200);
      expect(
        database
          .listDevices()
          .find((device) => device.hostname === "admin-fwd-ledger-inner")
          ?.adminForwardInterfaceId,
      ).toBeNull();

      // Broken pairs and unknown references are rejected.
      for (const mutate of [
        (doc: any) => {
          delete doc.devices.find(
            (device: any) =>
              device.hostname === "admin-fwd-ledger-inner",
          ).adminForwardPort;
        },
        (doc: any) => {
          doc.devices.find(
            (device: any) =>
              device.hostname === "admin-fwd-ledger-inner",
          ).adminForwardInterface = 999999;
        },
        (doc: any) => {
          doc.devices.find(
            (device: any) =>
              device.hostname === "admin-fwd-ledger-inner",
          ).adminForwardPort = 70000;
        },
      ]) {
        const broken = parseYaml(exported) as any;
        mutate(broken);
        expect(
          (
            await app.request("/api/import", {
              method: "POST",
              headers: { "Content-Type": "application/yaml" },
              body: stringifyYaml(broken),
            })
          ).status,
        ).toBe(400);
      }
    });
  });

});
