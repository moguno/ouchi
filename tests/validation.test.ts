import { describe, expect, it } from "vitest";
import type { PortalDataV2 } from "../src/portal/types";
import {
  PORTAL_INTERFACE_KIND_LABELS,
  PORTAL_NETWORK_KIND_ICONS,
  PORTAL_NETWORK_KIND_LABELS,
} from "../src/portal/types";
import {
  buildDeviceConnectUrls,
  buildMonitorUrl,
  buildRdpFile,
  buildServiceUrl,
  buildSftpUrl,
  buildSshJumpCommand,
} from "../src/portal/urls";
import type {
  PortalDevice,
  PortalInterface,
} from "../src/portal/types";
import {
  isCidr,
  isHttpUrl,
  isIpv4,
  isIpWithinCidr,
  normalizeProperties,
  validatePropertiesPayload,
  validateDeviceInput,
  validateDevicePayload,
  validateInterfaceInput,
  validateInterfacePayload,
  validateNetworkInput,
  validatePortalData,
  validateRelationInput,
  validateRelationNameInput,
  validateRelationNamePayload,
  validateRelationPayload,
  validateServiceInput,
  validateServicePayload,
  validateSettingsPayload,
  validateSettingsTitle,
} from "../src/portal/validation";

const data: PortalDataV2 = {
  version: 2,
  networks: [
    {
      id: "1",
      name: "インターネット",
      accent: "violet",
    },
    {
      id: "2",
      name: "おうちLAN",
      cidr: "192.168.0.0/24",
      accent: "blue",
    },
    {
      id: "3",
      name: "OCI",
      cidr: "192.168.253.0/24",
      accent: "orange",
    },
  ],
  devices: [
    {
      id: "1",
      name: "fortigate",
      category: "network",
      meterEnabled: false,
    },
    {
      id: "2",
      name: "nanopi-r2s",
      category: "physical",
      meterEnabled: true,
      ssh: { user: "monitor", port: 22 },
    },
    {
      id: "3",
      name: "omv",
      category: "vm",
      meterEnabled: true,
    },
    {
      id: "4",
      name: "notion",
      category: "service",
      meterEnabled: false,
    },
  ],
  interfaces: [
    {
      id: "10",
      deviceId: "1",
      name: "wan1",
      networkId: "1",
      ip: "",
    },
    {
      id: "11",
      deviceId: "1",
      name: "lan",
      networkId: "2",
      ip: "192.168.0.1",
    },
    {
      id: "12",
      deviceId: "2",
      name: "eth0",
      networkId: "2",
      ip: "192.168.0.19",
    },
    {
      id: "13",
      deviceId: "3",
      name: "eth0",
      networkId: "2",
      ip: "192.168.0.21",
    },
    {
      id: "14",
      deviceId: "4",
      name: "eth0",
      networkId: "1",
      ip: "",
    },
  ],
  relationNames: [
    {
      id: "relation-name-1",
      name: "バックアップ先",
      color: "#3b82f6",
      lineStart: "circle",
      lineEnd: "circle",
      relationCount: 1,
    },
  ],
  relations: [
    {
      id: "20",
      relationNameId: "relation-name-1",
      relationName: "バックアップ先",
      fromDeviceId: "3",
      toDeviceId: "2",
      fromInterfaceId: "13",
      toInterfaceId: "12",
      fromServiceId: null,
      toServiceId: null,
      fromLabel: "バックアップ先",
      toLabel: "バックアップ先",
      color: "#3b82f6",
      lineStart: "circle",
      lineEnd: "circle",
    },
  ],
  services: [
    {
      id: "30",
      interfaceId: "12",
      petname: "おうちGit",
      description: "Gitサーバ",
      scheme: "http",
      port: 3000,
      protocol: "tcp",
      topPath: "",
      monitorPath: "/api/v1/version",
      iconKey: null,
    },
    {
      id: "31",
      interfaceId: "14",
      petname: "Notion",
      scheme: "https",
      port: 443,
      protocol: "tcp",
      topPath: "",
      monitorPath: "/",
      serviceUrl: "https://www.notion.so/",
      iconKey: null,
    },
  ],
};

describe("v0.4 data and address validation", () => {
  it("accepts nullable interface IPs, free tags, and category service", () => {
    expect(validatePortalData(data)).toEqual({ value: data, issues: [] });
  });

  it("validates IPv4 and CIDR values per interface", () => {
    expect(isIpv4("192.168.0.19")).toBe(true);
    expect(isIpv4("192.168.0.999")).toBe(false);
    expect(isCidr("192.168.0.0/24")).toBe(true);
    expect(isCidr("192.168.0.0/33")).toBe(false);
    expect(isIpWithinCidr("192.168.0.19", "192.168.0.0/24")).toBe(true);
    expect(isIpWithinCidr("192.168.1.19", "192.168.0.0/24")).toBe(false);
  });

  it("allows an empty IP but rejects one outside the network CIDR", () => {
    expect(
      validateInterfaceInput({ name: "eth0", networkId: "1", ip: "" }, data),
    ).toEqual([]);
    expect(
      validateInterfaceInput(
        { name: "eth0", networkId: "2", ip: "192.168.1.20" },
        data,
      ),
    ).toContainEqual({
      path: "ip",
      message: "IPは 192.168.0.0/24 の範囲内で入力してください",
    });
  });

  it("rejects duplicate non-null IP addresses", () => {
    const invalid = structuredClone(data);
    invalid.interfaces[2].ip = "192.168.0.21";
    const result = validatePortalData(invalid);
    expect(
      result.issues.some((issue) => issue.message.includes("重複")),
    ).toBe(true);
  });
});

describe("shared REST validation", () => {
  it("validates portal titles as non-empty single-line text up to 100 characters", () => {
    expect(validateSettingsTitle("我が家のポータル")).toEqual([]);
    expect(validateSettingsTitle("a".repeat(100))).toEqual([]);
    expect(validateSettingsTitle("   ")).toContainEqual({
      path: "title",
      message: "ポータルタイトルを入力してください",
    });
    expect(validateSettingsTitle("1行目\n2行目")).toContainEqual({
      path: "title",
      message: "ポータルタイトルに改行は使用できません",
    });
    expect(validateSettingsPayload({ title: "a".repeat(101) })).toContainEqual({
      path: "title",
      message: "ポータルタイトルは100文字以内で入力してください",
    });
  });

  it("accepts nullable API interface IPs", () => {
    expect(
      validateInterfacePayload({
        deviceId: 4,
        name: "eth0",
        networkId: 1,
        ip: null,
      }),
    ).toEqual([]);
  });

  it("validates relation edges and relation-name definitions separately", () => {
    expect(
      validateRelationPayload({
        relationName: "夜間バックアップ",
        fromInterfaceId: 13,
        toInterfaceId: 12,
      }),
    ).toEqual([]);
    expect(
      validateRelationPayload({
        relationName: "",
        fromInterfaceId: 13,
        toInterfaceId: 12,
      }),
    ).toContainEqual({ path: "relationName", message: "関係名は必須です" });
    expect(
      validateRelationNamePayload({
        name: "ホストOS",
        color: "#d5a22b",
      }),
    ).toEqual([]);
    expect(
      validateRelationNamePayload({
        name: "ホストOS",
        color: "",
      }),
    ).toContainEqual({
      path: "color",
      message: "関係色は必須です",
    });
  });

  it("ignores the abolished relation port and protocol", () => {
    const base = {
      relationName: "DB",
      fromInterfaceId: 13,
      toInterfaceId: 12,
    };
    // Older clients may still send them; they are not an error.
    expect(
      validateRelationPayload({ ...base, port: 5432, protocol: "tcp" }),
    ).toEqual([]);
    expect(validateRelationPayload({ ...base, port: 5432 })).toEqual([]);
    expect(validateRelationPayload({ ...base, protocol: "icmp" })).toEqual(
      [],
    );
  });

  it("does not accept service status as an input field", () => {
    const serviceInput = {
      interfaceId: 12,
      petname: "health",
      port: 8080,
      protocol: "tcp",
      scheme: "http",
      topPath: "",
      monitorPath: "/health",
    };
    expect(validateServicePayload(serviceInput)).toEqual([]);
    expect(
      validateServicePayload({ ...serviceInput, serviceUrl: "ftp://bad" }),
    ).toContainEqual({
      path: "serviceUrl",
      message: "サービスURLはHTTPまたはHTTPSで入力してください",
    });
  });

  it("rejects meterEnabled for service category devices", () => {
    expect(
      validateDeviceInput(
        {
          name: "bad",
          category: "service",
          meterEnabled: true,
        },
        undefined,
        data,
      ),
    ).toContainEqual({
      path: "meterEnabled",
      message: "サービスカテゴリーではSSHメーターを有効にできません",
    });
  });

  it("accepts optional device petnames and rejects non-string values", () => {
    const device = {
      hostname: "petname-test",
      category: "physical",
      meterEnabled: false,
    };
    expect(
      validateDevicePayload({ ...device, petname: "  門番  " }),
    ).toEqual([]);
    expect(validateDevicePayload({ ...device, petname: null })).toEqual([]);
    expect(
      validateDevicePayload({ ...device, petname: 18 }),
    ).toContainEqual({
      path: "petname",
      message: "名前が不正です",
    });
  });

  it("validates and normalizes shared entity properties", () => {
    expect(
      validatePropertiesPayload({
        " vault_path ": "sops/devices/omv",
        note: "HDD SMART怪しい",
      }),
    ).toEqual([]);
    expect(
      normalizeProperties({
        " vault_path ": "sops/devices/omv",
        note: "HDD SMART怪しい",
      }),
    ).toEqual({
      vault_path: "sops/devices/omv",
      note: "HDD SMART怪しい",
    });

    expect(validatePropertiesPayload({ "   ": "value" })).toContainEqual(
      expect.objectContaining({
        message: expect.stringContaining("空白除去後に必須"),
      }),
    );
    expect(
      validatePropertiesPayload({ ["k".repeat(129)]: "value" }),
    ).toContainEqual(
      expect.objectContaining({
        message: expect.stringContaining("128文字以内"),
      }),
    );
    expect(
      validatePropertiesPayload({ value: "x".repeat(64 * 1024 + 1) }),
    ).toContainEqual(
      expect.objectContaining({
        message: expect.stringContaining("64KiB以内"),
      }),
    );
    expect(
      validatePropertiesPayload({ value: "x".repeat(64 * 1024) }),
    ).toEqual([]);
    expect(
      validatePropertiesPayload({ value: "あ".repeat(21_846) }),
    ).toContainEqual(
      expect.objectContaining({
        message: expect.stringContaining("64KiB以内"),
      }),
    );
    expect(validatePropertiesPayload({ value: 42 })).toContainEqual(
      expect.objectContaining({
        message: "プロパティ値は文字列で入力してください",
      }),
    );
    expect(
      validatePropertiesPayload({ " same ": "one", same: "two" }),
    ).toContainEqual(
      expect.objectContaining({
        message: expect.stringContaining("が重複しています"),
      }),
    );
  });

  it("validates relation-name selection and duplicate triples", () => {
    expect(
      validateRelationInput(
        {
          relationName: "バックアップ先",
          fromInterfaceId: "13",
          toInterfaceId: "12",
      fromServiceId: null,
      toServiceId: null,
          fromLabel: "バックアップ先",
          toLabel: "バックアップ先",
        },
        data,
        "20",
      ),
    ).toEqual([]);
    expect(
      validateRelationInput(
        {
          relationName: "バックアップ先",
          fromInterfaceId: "13",
          toInterfaceId: "12",
      fromServiceId: null,
      toServiceId: null,
          fromLabel: "host",
          toLabel: "8",
        },
        data,
        "99",
      ),
    ).toEqual([]);
    expect(
      validateRelationInput(
        {
          relationName: "バックアップ先",
          fromInterfaceId: "13",
          toInterfaceId: "12",
      fromServiceId: null,
      toServiceId: null,
          fromLabel: "バックアップ先",
          toLabel: "バックアップ先",
        },
        data,
        "99",
      ),
    ).toContainEqual({
      path: "relationName",
      message:
        "同じ関係名・始点・終点・ラベルの関係はすでに登録されています",
    });
  });

  it("allows multiple relation names for one pair but rejects duplicate triples", () => {
    const invalid = structuredClone(data);
    invalid.relationNames.push({
      id: "relation-name-2",
      name: "監視",
      color: "#22c55e",
      lineStart: "circle",
      lineEnd: "circle",
      relationCount: 1,
    });
    invalid.relations.push({
      id: "21",
      relationNameId: "relation-name-2",
      relationName: "監視",
      fromDeviceId: "4",
      toDeviceId: "2",
      fromInterfaceId: "14",
      toInterfaceId: "12",
      fromServiceId: null,
      toServiceId: null,
      fromLabel: "監視元",
      toLabel: "監視先",
      color: "#22c55e",
      lineStart: "circle",
      lineEnd: "circle",
    });
    expect(validatePortalData(invalid).issues).toEqual([]);

    invalid.relations.push({
      id: "22",
      relationNameId: "relation-name-1",
      relationName: "バックアップ先",
      fromDeviceId: "3",
      toDeviceId: "2",
      fromInterfaceId: "13",
      toInterfaceId: "12",
      fromServiceId: null,
      toServiceId: null,
      fromLabel: "バックアップ先",
      toLabel: "バックアップ先",
      color: "#3b82f6",
      lineStart: "circle",
      lineEnd: "circle",
    });
    expect(validatePortalData(invalid).issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "relations.22",
          message: expect.stringContaining("重複"),
        }),
      ]),
    );
    expect(
      validateRelationNameInput(
        {
          name: "バックアップ先",
          color: "#3b82f6",
        },
        data,
      ),
    ).toContainEqual({
      path: "name",
      message: "同じ関係名が登録されています",
    });
  });

  it("allows label variants and rejects only an exact five-part duplicate", () => {
    const templated = structuredClone(data);
    templated.relations[0].fromLabel = "8";
    templated.relations[0].toLabel = "443";
    templated.relations.push({
      ...structuredClone(templated.relations[0]),
      id: "21",
      fromLabel: "9",
      toLabel: "443",
    });
    expect(validatePortalData(templated).issues).toEqual([]);

    templated.relations.push({
      ...structuredClone(templated.relations[1]),
      id: "22",
    });
    expect(validatePortalData(templated).issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "relations.22",
          message: expect.stringContaining("ラベル"),
        }),
      ]),
    );
  });

  it("validates the v0.4 service form", () => {
    for (const iconKey of [
      null,
      "url:https://icons.example/service.svg",
    ] as const) {
      expect(
        validateServiceInput(
          {
          petname: "health",
          interfaceId: "12",
          scheme: "http",
          port: 8080,
          protocol: "tcp",
          topPath: "/",
          monitorPath: "/health",
          iconKey,
              },
          data,
        ),
      ).toEqual([]);
    }
    expect(
      validateServiceInput(
        {
          petname: "health",
          interfaceId: "12",
          scheme: "http",
          port: 8080,
          protocol: "tcp",
          topPath: "/",
          monitorPath: "/health",
          iconKey: "url:not-a-url" as never,
            },
        data,
      ),
    ).toContainEqual({ path: "iconKey", message: "アイコンを選択してください" });
    // 廃止した汎用アイコン参照はフォームでも受け付けない
    expect(
      validateServiceInput(
        {
          petname: "health",
          interfaceId: "12",
          scheme: "http",
          port: 8080,
          protocol: "tcp",
          topPath: "/",
          monitorPath: "/health",
          iconKey: "generic:monitor" as never,
            },
        data,
      ),
    ).toContainEqual({ path: "iconKey", message: "アイコンを選択してください" });
    // 空のトップパス／監視パスは「/」扱いで有効（既存データの大半が空文字）
    expect(
      validateServiceInput(
        {
          petname: "health",
          interfaceId: "12",
          scheme: "http",
          port: 8080,
          protocol: "tcp",
          topPath: "",
          monitorPath: "",
          iconKey: null,
            },
        data,
      ),
    ).toEqual([]);
    // 「/」で始まらないパスは引き続きエラー
    expect(
      validateServiceInput(
        {
          petname: "health",
          interfaceId: "12",
          scheme: "http",
          port: 8080,
          protocol: "tcp",
          topPath: "health",
          monitorPath: "/health",
          iconKey: null,
            },
        data,
      ),
    ).toContainEqual({
      path: "topPath",
      message: "トップパスは / から入力してください",
    });
  });

  it("accepts CIDR-less networks", () => {
    expect(
      validateNetworkInput(
        { name: "ゲスト", accent: "green" },
        data,
      ),
    ).toEqual([]);
  });
});

describe("URL assembly", () => {
  it("always includes the port and uses monitor_path fallback", () => {
    const service = data.services[0];
    const iface = data.interfaces[2];
    expect(buildServiceUrl(service, iface)).toBe(
      "http://192.168.0.19:3000/",
    );
    expect(buildMonitorUrl(service, iface)).toBe(
      "http://192.168.0.19:3000/api/v1/version",
    );
  });

  it("builds service and monitor URLs from the forward source", () => {
    const service = {
      scheme: "http" as const,
      port: 8080,
      topPath: "/app",
      monitorPath: "/health",
      forwardPort: 18080,
      forwardIp: "192.168.0.50",
    };
    expect(buildServiceUrl(service, { ip: "10.0.0.5" })).toBe(
      "http://192.168.0.50:18080/app",
    );
    expect(buildMonitorUrl(service, { ip: "10.0.0.5" })).toBe(
      "http://192.168.0.50:18080/health",
    );
    // A forward interface without an IP yields no URL and no
    // fallback to the direct address.
    const noIp = { ...service, forwardIp: null };
    expect(buildServiceUrl(noIp, { ip: "10.0.0.5" })).toBeNull();
    expect(buildMonitorUrl(noIp, { ip: "10.0.0.5" })).toBeNull();
    // SSH keeps the username against the forward authority.
    const ssh = {
      scheme: "ssh" as const,
      port: 22,
      topPath: "/",
      monitorPath: "/",
      sshUsername: "root",
      forwardPort: 10022,
      forwardIp: "192.168.0.50",
    };
    expect(buildServiceUrl(ssh, { ip: "10.0.0.5" })).toBe(
      "ssh://root@192.168.0.50:10022",
    );
  });

  it("builds ssh URLs with and without a sshUsername, and no monitor URL", () => {
    const ssh = {
      scheme: "ssh" as const,
      port: 22,
      topPath: "/",
      monitorPath: "/",
      sshUsername: "root",
    };
    expect(buildServiceUrl(ssh, { ip: "192.168.0.19" })).toBe(
      "ssh://root@192.168.0.19:22",
    );
    expect(
      buildServiceUrl({ ...ssh, sshUsername: undefined }, { ip: "192.168.0.19" }),
    ).toBe("ssh://192.168.0.19:22");
    expect(buildMonitorUrl(ssh, { ip: "192.168.0.19" })).toBeNull();
  });

  it("builds sftp URLs on the same connection as ssh", () => {
    const ssh = {
      scheme: "ssh" as const,
      port: 22,
      topPath: "/",
      monitorPath: "/",
      sshUsername: "root",
    };
    expect(buildSftpUrl(ssh, { ip: "192.168.0.19" })).toBe(
      "sftp://root@192.168.0.19:22",
    );
    expect(
      buildSftpUrl({ ...ssh, sshUsername: undefined }, { ip: "192.168.0.19" }),
    ).toBe("sftp://192.168.0.19:22");
    // An explicit ssh:// URL keeps its authority with the scheme swapped.
    expect(
      buildSftpUrl(
        { ...ssh, serviceUrl: "ssh://admin@example.net:2222" },
        { ip: "" },
      ),
    ).toBe("sftp://admin@example.net:2222");
    // Other schemes and non-ssh explicit URLs have no SFTP form.
    expect(
      buildSftpUrl(
        { ...ssh, scheme: "https" as const },
        { ip: "192.168.0.19" },
      ),
    ).toBeNull();
    expect(
      buildSftpUrl(
        { ...ssh, serviceUrl: "https://example.net/" },
        { ip: "192.168.0.19" },
      ),
    ).toBeNull();
    expect(buildSftpUrl(ssh, { ip: "" })).toBeNull();
  });


  it("builds ssh -J commands through the jump chain", () => {
    const device = (
      partial: Partial<PortalDevice> & { id: string },
    ): PortalDevice => ({
      name: partial.id,
      category: "physical",
      ...partial,
    });
    const iface = (
      id: string,
      deviceId: string,
      ip: string,
    ): PortalInterface => ({
      id,
      deviceId,
      name: "eth0",
      networkId: null,
      ip,
      properties: {},
      pluginProperties: {},
      instructionProperties: {},
    });
    // inner -> bastion (user + configured port) -> outer (no
    // user, no configured port: ssh.port defaults to 22 but
    // sshPort null keeps it out of the command).
    const outer = device({
      id: "1",
      ssh: { user: "", port: 22 },
      sshPort: null,
      jumpDeviceId: null,
    });
    const bastion = device({
      id: "2",
      ssh: { user: "admin", port: 2222 },
      sshPort: 2222,
      jumpDeviceId: 1,
      managementInterfaceId: "22",
    });
    const inner = device({
      id: "3",
      ssh: { user: "moguno", port: 22 },
      sshPort: null,
      jumpDeviceId: 2,
    });
    const devices = [outer, bastion, inner];
    const interfaces = [
      iface("11", "1", "192.168.0.1"),
      iface("21", "2", "192.168.0.2"),
      // The management interface wins for the hop address.
      iface("22", "2", "10.0.0.2"),
      iface("31", "3", "10.0.0.3"),
    ];
    const context = { devices, interfaces };
    expect(
      buildSshJumpCommand(inner, { ip: "10.0.0.3" }, context, "ssh"),
    ).toBe("ssh -J 192.168.0.1,admin@10.0.0.2:2222 moguno@10.0.0.3");
    expect(
      buildSshJumpCommand(inner, { ip: "10.0.0.3" }, context, "sftp"),
    ).toBe("sftp -J 192.168.0.1,admin@10.0.0.2:2222 moguno@10.0.0.3");

    // A configured destination port prints with -p / -P.
    const innerPort = { ...inner, sshPort: 2200 };
    expect(
      buildSshJumpCommand(innerPort, { ip: "10.0.0.3" }, context, "ssh"),
    ).toBe(
      "ssh -J 192.168.0.1,admin@10.0.0.2:2222 -p 2200 moguno@10.0.0.3",
    );
    expect(
      buildSshJumpCommand(innerPort, { ip: "10.0.0.3" }, context, "sftp"),
    ).toBe(
      "sftp -J 192.168.0.1,admin@10.0.0.2:2222 -P 2200 moguno@10.0.0.3",
    );

    // No jump device, no command.
    expect(
      buildSshJumpCommand(outer, { ip: "192.168.0.1" }, context, "ssh"),
    ).toBeNull();

    // A backslash username (DOMAIN\user) is single-quoted.
    const domainBastion = {
      ...bastion,
      ssh: { user: "DOMAIN\\admin", port: 22 },
      sshPort: null,
      jumpDeviceId: null,
    };
    expect(
      buildSshJumpCommand(
        inner,
        { ip: "10.0.0.3" },
        { devices: [domainBastion, inner], interfaces },
        "ssh",
      ),
    ).toBe("ssh -J 'DOMAIN\\admin@10.0.0.2' moguno@10.0.0.3");

    // Unsafe ledger values suppress the command entirely:
    // shell metacharacters in a username, a leading "-" (ssh
    // would read it as an option), a non-IPv4 hop address, a
    // broken chain, and a cycle.
    for (const bad of [
      { ...bastion, ssh: { user: "a;rm -rf /", port: 22 } },
      { ...bastion, ssh: { user: "-oProxyCommand=x", port: 22 } },
      { ...bastion, ssh: { user: "$(id)", port: 22 } },
    ]) {
      expect(
        buildSshJumpCommand(
          inner,
          { ip: "10.0.0.3" },
          { devices: [outer, bad, inner], interfaces },
          "ssh",
        ),
      ).toBeNull();
    }
    expect(
      buildSshJumpCommand(
        inner,
        { ip: "10.0.0.3" },
        {
          devices,
          interfaces: interfaces.map((item) =>
            item.id === "22" ? { ...item, ip: "host;id" } : item,
          ),
        },
        "ssh",
      ),
    ).toBeNull();
    expect(
      buildSshJumpCommand(
        { ...inner, jumpDeviceId: 999 },
        { ip: "10.0.0.3" },
        context,
        "ssh",
      ),
    ).toBeNull();
    expect(
      buildSshJumpCommand(
        inner,
        { ip: "10.0.0.3" },
        {
          devices: [
            { ...outer, jumpDeviceId: 2 },
            bastion,
            inner,
          ],
          interfaces,
        },
        "ssh",
      ),
    ).toBeNull();
    // A hop with no addressed interface breaks the route.
    expect(
      buildSshJumpCommand(
        inner,
        { ip: "10.0.0.3" },
        {
          devices,
          interfaces: interfaces.filter((item) => item.deviceId !== "1"),
        },
        "ssh",
      ),
    ).toBeNull();
  });

  it("offers commands instead of URLs behind a jump device, and builds the admin URL from the forward source", () => {
    const bastion: PortalDevice = {
      id: "2",
      name: "bastion",
      category: "physical",
      ssh: { user: "admin", port: 22 },
      sshPort: null,
      jumpDeviceId: null,
    };
    const inner: PortalDevice = {
      id: "3",
      name: "inner",
      category: "vm",
      ssh: { user: "moguno", port: 22 },
      sshPort: null,
      jumpDeviceId: 2,
      adminWebEnabled: true,
      adminWebScheme: "https",
      adminWebPort: 8443,
      adminForwardInterfaceId: "21",
      adminForwardPort: 18443,
    };
    const interfaces: PortalInterface[] = [
      {
        id: "21",
        deviceId: "2",
        name: "eth0",
        networkId: null,
        ip: "192.168.0.2",
        properties: {},
        pluginProperties: {},
        instructionProperties: {},
      },
    ];
    const targets = buildDeviceConnectUrls(inner, [], { ip: "10.0.0.3" }, {
      devices: [bastion, inner],
      interfaces,
    });
    expect(targets?.sshUrl).toBeNull();
    expect(targets?.sftpUrl).toBeNull();
    expect(targets?.sshCommand).toBe(
      "ssh -J admin@192.168.0.2 moguno@10.0.0.3",
    );
    expect(targets?.sftpCommand).toBe(
      "sftp -J admin@192.168.0.2 moguno@10.0.0.3",
    );
    // The forward IP + forward port win over the device-side
    // adminWebPort.
    expect(targets?.webUrl).toBe("https://192.168.0.2:18443/");

    // A forward interface without an IP yields no admin URL
    // and no fallback to the direct address.
    const noIp = buildDeviceConnectUrls(inner, [], { ip: "10.0.0.3" }, {
      devices: [bastion, inner],
      interfaces: [
        { ...interfaces[0], ip: "" },
        { ...interfaces[0], id: "22" },
      ],
    });
    expect(noIp?.webUrl).toBeNull();
    expect(noIp?.sshCommand).toBe(
      "ssh -J admin@192.168.0.2 moguno@10.0.0.3",
    );

    // Without a jump device the direct URLs stay, and without
    // a forward source the admin URL is the direct one.
    const direct = buildDeviceConnectUrls(
      { ...inner, jumpDeviceId: null, adminForwardInterfaceId: null, adminForwardPort: null },
      [],
      { ip: "10.0.0.3" },
      { devices: [bastion, inner], interfaces },
    );
    expect(direct?.sshUrl).toBe("ssh://moguno@10.0.0.3:22");
    expect(direct?.sshCommand).toBeNull();
    expect(direct?.webUrl).toBe("https://10.0.0.3:8443/");
  });

  it("targets the management IP for SSH/SFTP and the admin web UI, not the card interface", () => {
    const device: PortalDevice = {
      id: "3",
      name: "inner",
      category: "vm",
      ssh: { user: "moguno", port: 22 },
      sshPort: null,
      managementInterfaceId: "31",
      jumpDeviceId: 2,
      adminWebEnabled: true,
      adminWebScheme: "https",
      adminWebPort: 8443,
    };
    const bastion: PortalDevice = {
      id: "2",
      name: "bastion",
      category: "vm",
      ssh: { user: "admin", port: 22 },
      sshPort: null,
      managementInterfaceId: "21",
    };
    const iface = (id: string, deviceId: string, ip: string): PortalInterface => ({
      id,
      deviceId,
      name: "eth0",
      networkId: null,
      ip,
      properties: {},
      pluginProperties: {},
      instructionProperties: {},
    });
    const interfaces = [
      iface("30", "3", "10.0.0.3"),
      iface("31", "3", "10.9.0.3"),
      iface("20", "2", "192.168.0.99"),
      iface("21", "2", "192.168.0.2"),
    ];
    // Jump command: hop and destination both use management IPs
    // even though the card interface is 10.0.0.3.
    const jumped = buildDeviceConnectUrls(device, [], { ip: "10.0.0.3" }, {
      devices: [bastion, device],
      interfaces,
    });
    expect(jumped?.sshCommand).toBe(
      "ssh -J admin@192.168.0.2 moguno@10.9.0.3",
    );
    expect(jumped?.sftpCommand).toBe(
      "sftp -J admin@192.168.0.2 moguno@10.9.0.3",
    );
    // Direct URLs likewise.
    const direct = buildDeviceConnectUrls(
      { ...device, jumpDeviceId: null },
      [],
      { ip: "10.0.0.3" },
      { devices: [bastion, device], interfaces },
    );
    expect(direct?.sshUrl).toBe("ssh://moguno@10.9.0.3:22");
    expect(direct?.sftpUrl).toBe("sftp://moguno@10.9.0.3:22");
    // The admin web URL likewise targets the management IP.
    expect(direct?.webUrl).toBe("https://10.9.0.3:8443/");
    // A configured admin forward source still wins over the
    // management IP.
    const forwarded = buildDeviceConnectUrls(
      {
        ...device,
        jumpDeviceId: null,
        adminForwardInterfaceId: "21",
        adminForwardPort: 18443,
      },
      [],
      { ip: "10.0.0.3" },
      { devices: [bastion, device], interfaces },
    );
    expect(forwarded?.webUrl).toBe("https://192.168.0.2:18443/");
    // Without a management interface the card interface stays
    // the fallback, as with SSH.
    const fallback = buildDeviceConnectUrls(
      { ...device, jumpDeviceId: null, managementInterfaceId: null },
      [],
      { ip: "10.0.0.3" },
      { devices: [bastion, device], interfaces },
    );
    expect(fallback?.webUrl).toBe("https://10.0.0.3:8443/");
  });

  it("builds .rdp file contents for scheme rdp and no URL", () => {
    const rdp = {
      scheme: "rdp" as const,
      port: 3389,
      topPath: "/",
      monitorPath: "/",
      sshUsername: "moguno",
      petname: "Windows機",
    };
    expect(buildServiceUrl(rdp, { ip: "192.168.0.12" })).toBeNull();
    expect(buildMonitorUrl(rdp, { ip: "192.168.0.12" })).toBeNull();
    expect(buildRdpFile(rdp, { ip: "192.168.0.12" })).toEqual({
      filename: "Windows機.rdp",
      content: "full address:s:192.168.0.12:3389\r\nusername:s:moguno\r\n",
    });
    expect(
      buildRdpFile({ ...rdp, sshUsername: undefined }, { ip: "192.168.0.12" }),
    ).toEqual({
      filename: "Windows機.rdp",
      content: "full address:s:192.168.0.12:3389\r\n",
    });
    expect(buildRdpFile(rdp, { ip: "" })).toBeNull();
  });

  it("returns null for scheme none, even with an IP and explicit URL", () => {
    const none = {
      scheme: "none" as const,
      port: 5432,
      topPath: "/",
      monitorPath: "/",
      serviceUrl: "https://example.com/",
    };
    expect(buildServiceUrl(none, { ip: "192.168.0.20" })).toBeNull();
    expect(buildMonitorUrl(none, { ip: "192.168.0.20" })).toBeNull();
  });

  it("returns null when an IP and explicit URL are both absent", () => {
    expect(
      buildServiceUrl(
        {
          scheme: "http",
          port: 80,
          topPath: "/",
        },
        { ip: "" },
      ),
    ).toBeNull();
  });

  it("uses an explicit URL for redirect and monitor URLs", () => {
    const service = data.services[1];
    expect(
      buildServiceUrl(service, data.interfaces[4]),
    ).toBe("https://www.notion.so/");
    expect(
      buildMonitorUrl(service, data.interfaces[4]),
    ).toBe("https://www.notion.so/");
    expect(isHttpUrl("https://example.com")).toBe(true);
    expect(isHttpUrl("javascript:alert(1)")).toBe(false);
  });

  it("labels interface and network kinds in Japanese", () => {
    expect(PORTAL_INTERFACE_KIND_LABELS).toEqual({
      physical: "物理",
      logical: "論理",
      bridge: "ブリッジ",
      lag: "LAG",
      wireguard: "WireGuard",
      vlan: "VLAN",
      tailscale: "Tailscale",
      vpn: "VPN",
      internet: "インターネット",
    });
    expect(PORTAL_NETWORK_KIND_LABELS).toEqual({
      local: "ローカル",
      trunk: "幹線",
      internet: "インターネット",
      vpn: "VPN",
    });
    expect(PORTAL_NETWORK_KIND_ICONS).toEqual({
      local: "mdi:lan-connect",
      trunk: "mdi:transit-connection-variant",
      internet: "mdi:web",
      vpn: "mdi:shield-lock-outline",
    });
  });
});
