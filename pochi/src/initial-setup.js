// 初期セットアップ（2026-12-23）: 空プロジェクトのチュートリアルで
// 「初期セットアップ」が押されると、ouchi から initial-setup
// イベント（外向きホスト名・ポート・プロジェクトID）が届く。
// pochi は host ネットワークで ouchi と同居しているので、自分の
// 実NICから ouchi が動いているサーバーのネットワーク・デバイス・
// サービスを台帳に生成する。
//
// - パラメータのホスト名が名前なら名前解決し、自分のNICの
//   アドレスと突き合わせる。一致しなければ生成せず失敗とする
//   （外部DNSで別アドレスに解決される場合があるため）。
// - Docker bridge（docker0 / br-<16進>、下位に物理NICを含まない
//   bridge）と veth は自分のNIC候補から除外する。物理NICを下位に
//   持つ bridge（libvirt の br0 等）と wg0 のようなVPN
//   インターフェースは実ネットワークとして扱う。
// - 冪等: 同じCIDRのネットワーク、このIPを持つデバイス、
//   そのデバイスの同じポートのサービスが既にあれば再利用する。
// - 成功・失敗ともレポートでユーザーに通知する。

import { existsSync, readdirSync } from "node:fs";
import { lookup as dnsLookup } from "node:dns/promises";
import { hostname as osHostname, networkInterfaces } from "node:os";
import { randomUUID } from "node:crypto";

const SYSFS_NET = "/sys/class/net";

function ipv4ToInt(ip) {
  const parts = String(ip).split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

function intToIpv4(value) {
  return [24, 16, 8, 0]
    .map((shift) => Math.floor(value / 2 ** shift) % 256)
    .join(".");
}

export function isIpv4(value) {
  return typeof value === "string" && ipv4ToInt(value) !== null;
}

/** アドレス＋ネットマスクから CIDR 文字列を導く。不正なら null。 */
export function cidrFromAddress(address, netmask) {
  const ip = ipv4ToInt(address);
  const mask = ipv4ToInt(netmask);
  if (ip === null || mask === null) return null;
  // マスクは連続した1でなければならない。
  let prefix = 0;
  let seenZero = false;
  for (let bit = 31; bit >= 0; bit -= 1) {
    if ((mask >>> bit) & 1) {
      if (seenZero) return null;
      prefix += 1;
    } else {
      seenZero = true;
    }
  }
  const network = prefix === 0 ? 0 : Math.floor(ip / 2 ** (32 - prefix)) * 2 ** (32 - prefix);
  return `${intToIpv4(network)}/${prefix}`;
}

const DOCKER_BRIDGE_NAME = /^br-[0-9a-f]{12}$/;
const VETH_NAME = /^veth[0-9a-f]+$/;

/**
 * インターフェースが Docker bridge / veth か。名前で切れるものは
 * 名前で、それ以外は sysfs で判定する: bridge で下位（brif）に
 * 物理NIC（device リンクを持つもの）を含まなければ除外対象。
 * sysfs が読めない環境では名前判定だけに倒す。
 */
export function isExcludedInterface(name, sysfsNet = SYSFS_NET) {
  if (name === "docker0" || DOCKER_BRIDGE_NAME.test(name)) return true;
  if (VETH_NAME.test(name)) return true;
  try {
    if (!existsSync(`${sysfsNet}/${name}/bridge`)) return false;
    const lowers = readdirSync(`${sysfsNet}/${name}/brif`);
    return !lowers.some((lower) =>
      existsSync(`${sysfsNet}/${lower}/device`),
    );
  } catch {
    return false;
  }
}

/**
 * 自分の実NICの IPv4 アドレス一覧 [{name, address, cidr}]。
 * ループバックと Docker bridge / veth を除く。
 */
export function ownInterfaces(
  interfaces = networkInterfaces(),
  sysfsNet = SYSFS_NET,
) {
  const result = [];
  for (const [name, entries] of Object.entries(interfaces ?? {})) {
    if (isExcludedInterface(name, sysfsNet)) continue;
    for (const entry of entries ?? []) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      const cidr = cidrFromAddress(entry.address, entry.netmask);
      if (!cidr) continue;
      result.push({ name, address: entry.address, cidr });
    }
  }
  return result;
}

function uniqueName(base, taken) {
  if (!taken.includes(base)) return base;
  for (let index = 2; ; index += 1) {
    const candidate = `${base}-${index}`;
    if (!taken.includes(candidate)) return candidate;
  }
}

/**
 * イベントのホスト名を自分のNICへ対応付ける。名前なら名前解決
 * （gethostbyname 相当）し、解決結果のどれかが自分のNICの
 * アドレスと一致したNICを返す。一致しなければ例外。
 */
export async function matchOwnInterface(hostname, own, lookup) {
  let addresses;
  if (isIpv4(hostname)) {
    addresses = [hostname];
  } else {
    let resolved;
    try {
      resolved = await lookup(hostname, { family: 4, all: true });
    } catch (error) {
      throw new Error(
        `ホスト名 ${hostname} を名前解決できませんでした: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    addresses = (Array.isArray(resolved) ? resolved : [resolved])
      .map((entry) =>
        typeof entry === "string" ? entry : entry?.address,
      )
      .filter((address) => isIpv4(address));
    if (addresses.length === 0) {
      throw new Error(
        `ホスト名 ${hostname} からIPv4アドレスが得られませんでした`,
      );
    }
  }
  const matched = own.find((iface) => addresses.includes(iface.address));
  if (!matched) {
    throw new Error(
      `${hostname}（${addresses.join(", ")}）はこのサーバーのネットワークインターフェースのアドレスと一致しません`,
    );
  }
  return matched;
}

/**
 * ネットワーク・デバイス・サービスを生成する（冪等）。
 * 戻り値は生成／再利用の内訳。失敗は例外。
 */
export async function runInitialSetup(event, deps = {}) {
  const client = deps.client;
  const projectId = event.projectId;
  const port = event.port;
  if (!Number.isInteger(projectId) || projectId <= 0) {
    throw new Error("プロジェクトが特定できません");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("ポートが不正です");
  }
  const hostname = typeof event.hostname === "string" ? event.hostname : "";
  if (!hostname) {
    throw new Error("ホスト名が指定されていません");
  }
  const own = deps.ownInterfaces ?? ownInterfaces();
  if (own.length === 0) {
    throw new Error(
      "このサーバーのネットワークインターフェースが見つかりませんでした",
    );
  }
  const lookup = deps.lookup ?? dnsLookup;
  const iface = await matchOwnInterface(hostname, own, lookup);

  const [networks, devices, services] = await Promise.all([
    client.fetchNetworks(),
    client.fetchDevices(),
    client.fetchServices(),
  ]);
  const inProject = (list) =>
    (Array.isArray(list) ? list : []).filter(
      (entry) => entry.projectId === projectId,
    );
  const projectNetworks = inProject(networks);
  const projectDevices = inProject(devices);
  const projectServices = inProject(services);
  const created = [];
  const reused = [];

  // ネットワーク: 同じCIDRがあれば再利用。
  let network = projectNetworks.find((entry) => entry.cidr === iface.cidr);
  if (network) {
    reused.push(`ネットワーク「${network.name}」（${iface.cidr}）`);
  } else {
    network = await client.createEntity("/api/networks", {
      projectId,
      name: uniqueName(
        "おうちLAN",
        projectNetworks.map((entry) => entry.name),
      ),
      cidr: iface.cidr,
      accent: "#6259d8",
    });
    created.push(`ネットワーク「${network.name}」（${iface.cidr}）`);
  }

  // デバイス: このIPのインターフェースを持つものがあれば再利用。
  let device = projectDevices.find((entry) =>
    (entry.interfaces ?? []).some((item) => item.ip === iface.address),
  );
  if (device) {
    reused.push(`デバイス「${device.hostname}」`);
  } else {
    const candidate = isIpv4(hostname)
      ? (deps.osHostname ?? osHostname)()
      : hostname.replace(/\.$/, "");
    device = await client.createEntity("/api/devices", {
      projectId,
      hostname: uniqueName(
        candidate || "ouchi-server",
        projectDevices.map((entry) => entry.hostname),
      ),
      category: "physical",
      meterEnabled: false,
    });
    device = { ...device, interfaces: device.interfaces ?? [] };
    created.push(`デバイス「${device.hostname}」`);
  }

  // インターフェース: デバイス上のこのIPのものがあれば再利用。
  let deviceInterface = (device.interfaces ?? []).find(
    (item) => item.ip === iface.address,
  );
  if (deviceInterface) {
    reused.push(
      `インターフェース「${deviceInterface.name}」（${iface.address}）`,
    );
    if (deviceInterface.networkId == null) {
      deviceInterface = await client.updateEntity(
        `/api/interfaces/${deviceInterface.id}`,
        {
          projectId,
          deviceId: device.id,
          name: deviceInterface.name,
          kind: deviceInterface.kind ?? "physical",
          networkId: network.id,
          ip: iface.address,
        },
      );
    }
  } else {
    deviceInterface = await client.createEntity("/api/interfaces", {
      projectId,
      deviceId: device.id,
      name: uniqueName(
        iface.name,
        (device.interfaces ?? []).map((item) => item.name),
      ),
      kind: "physical",
      networkId: network.id,
      ip: iface.address,
    });
    created.push(
      `インターフェース「${deviceInterface.name}」（${iface.address}）`,
    );
  }

  // 管理インターフェースに設定する（既存デバイスは現在値を保って更新）。
  if (device.managementInterfaceId !== deviceInterface.id) {
    device = await client.updateEntity(`/api/devices/${device.id}`, {
      projectId,
      hostname: device.hostname,
      petname: device.petname ?? null,
      category: device.category ?? "physical",
      sshUser: device.sshUser ?? null,
      sshPort: device.sshPort ?? null,
      sshEnabled: device.sshEnabled !== false,
      // 監視スイッチは現在値を保つ（旧 monitorEnabled を送ると
      // 両方へ反映されて片側だけの設定が潰れる）。
      activeEnabled:
        (device.activeEnabled ?? device.monitorEnabled) !== false,
      statusEnabled:
        (device.statusEnabled ?? device.monitorEnabled) !== false,
      adminWebEnabled: device.adminWebEnabled === true,
      adminWebScheme: device.adminWebScheme ?? null,
      adminWebPort: device.adminWebPort ?? null,
      adminForwardInterfaceId: device.adminForwardInterfaceId ?? null,
      adminForwardPort: device.adminForwardPort ?? null,
      meterEnabled: device.meterEnabled === true,
      description: device.description ?? null,
      announcement: device.announcement ?? null,
      iconKey: device.iconKey ?? null,
      properties: device.properties ?? {},
      instructionProperties: device.instructionProperties ?? {},
      jumpDeviceId: device.jumpDeviceId ?? null,
      managementInterfaceId: deviceInterface.id,
    });
  }

  // サービス: ouchi.local 本体。同じデバイス・同じポートがあれば再利用。
  let service = projectServices.find(
    (entry) =>
      entry.deviceId === device.id &&
      entry.port === port &&
      entry.protocol === "tcp",
  );
  if (service) {
    reused.push(`サービス「${service.petname}」（${port}/tcp）`);
  } else {
    service = await client.createEntity("/api/services", {
      projectId,
      deviceId: device.id,
      interfaceId: null,
      petname: "ouchi.local",
      port,
      protocol: "tcp",
      scheme: "http",
    });
    created.push(`サービス「${service.petname}」（${port}/tcp）`);
  }

  return { created, reused, network, device, deviceInterface, service };
}

/**
 * イベント処理の入口。成功・失敗ともレポートで通知する。
 * レポート自体の投函失敗は例外として slot へ伝え、notify に
 * してもらう。
 */
export async function handleInitialSetup(event, deps = {}) {
  const client = deps.client;
  const requestId =
    typeof event.requestId === "string" && event.requestId
      ? event.requestId
      : randomUUID();
  try {
    const result = await runInitialSetup(event, deps);
    const lines = [
      ...result.created.map((item) => `作成: ${item}`),
      ...result.reused.map((item) => `既存を利用: ${item}`),
    ];
    await client.postReport({
      id: `initial-setup-${requestId}`,
      projectId: event.projectId,
      title: "初期セットアップが完了しました",
      level: "info",
      blocks: [{ type: "text", text: lines.join("\n") }],
    });
    return result;
  } catch (error) {
    const detail =
      error instanceof Error ? error.message : String(error);
    if (Number.isInteger(event.projectId) && event.projectId > 0) {
      await client.postReport({
        id: `initial-setup-${requestId}`,
        projectId: event.projectId,
        title: "初期セットアップに失敗しました",
        level: "error",
        blocks: [{ type: "text", text: detail }],
      });
    } else {
      throw error;
    }
    return null;
  }
}
