import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseCidr,
  expandCidr,
  cidrAddresses,
  sweepNetwork,
  runDiscovery,
  isDiscoveryEnabled,
  DISCOVERY_TTL_SECONDS,
  DiscoveryFragmentReporter,
  parseArpTable,
  probeTcpPort,
  probeUnregisteredPorts,
  FRAGMENT_TTL_SECONDS,
} from "../src/discovery.js";
import { createServer } from "node:net";

/** 巡回が有効化されたネットワークのフィクスチャ。 */
function enabledNetwork(fields) {
  return { instructionProperties: { "pochi.discovery": "1" }, ...fields };
}

test("parseCidr: CIDR を解釈し、ホスト部はネットワークアドレスへ丸める", () => {
  assert.deepEqual(parseCidr("192.168.0.0/24"), {
    network: 192 * 2 ** 24 + 168 * 2 ** 16,
    prefix: 24,
  });
  assert.equal(parseCidr("192.168.0.55/24").network, parseCidr("192.168.0.0/24").network);
  assert.equal(parseCidr("192.168.0.0"), null);
  assert.equal(parseCidr("192.168.0.0/33"), null);
  assert.equal(parseCidr("999.168.0.0/24"), null);
  assert.equal(parseCidr("2001:db8::/32"), null);
  assert.equal(parseCidr(null), null);
  assert.equal(parseCidr(""), null);
});

test("expandCidr: ネットワーク／ブロードキャストを除き、/31・/32 はそのまま", () => {
  const slash30 = expandCidr("192.168.0.0/30");
  assert.deepEqual(slash30, ["192.168.0.1", "192.168.0.2"]);
  assert.deepEqual(expandCidr("192.168.0.0/31"), ["192.168.0.0", "192.168.0.1"]);
  assert.deepEqual(expandCidr("192.168.0.7/32"), ["192.168.0.7"]);
  const slash24 = expandCidr("10.0.0.0/24");
  assert.equal(slash24.length, 254);
  assert.equal(slash24[0], "10.0.0.1");
  assert.equal(slash24.at(-1), "10.0.0.254");
});

test("expandCidr: CIDR サイズによる制限はなく、解釈できないものだけ null", () => {
  assert.equal(expandCidr("172.16.0.0/22").length, 1022);
  assert.equal(expandCidr("172.16.0.0/21").length, 2046);
  assert.equal(expandCidr("bogus"), null);
  // 大きな範囲は生成器で流す（全件を配列に載せない）
  const addresses = cidrAddresses("10.0.0.0/8");
  assert.equal(addresses.next().value, "10.0.0.1");
  assert.equal(addresses.next().value, "10.0.0.2");
  assert.equal(cidrAddresses("bogus"), null);
});

test("isDiscoveryEnabled: 指示層優先、未設定・オフ・不正値はオフ", () => {
  assert.equal(
    isDiscoveryEnabled({ instructionProperties: { "pochi.discovery": "1" } }),
    true,
  );
  assert.equal(
    isDiscoveryEnabled({ instructionProperties: { "pochi.discovery": "true" } }),
    true,
  );
  assert.equal(isDiscoveryEnabled({ pluginProperties: { "pochi.discovery": "1" } }), true);
  // 指示層のオフがプラグイン層のオンに優先する
  assert.equal(
    isDiscoveryEnabled({
      instructionProperties: { "pochi.discovery": "0" },
      pluginProperties: { "pochi.discovery": "1" },
    }),
    false,
  );
  assert.equal(isDiscoveryEnabled({}), false);
  assert.equal(isDiscoveryEnabled({ instructionProperties: {} }), false);
  assert.equal(
    isDiscoveryEnabled({ instructionProperties: { "pochi.discovery": "yes" } }),
    false,
  );
  assert.equal(isDiscoveryEnabled(null), false);
});

test("sweepNetwork: 応答のあったアドレスを順に返し、ping は1回・1秒待ち", async () => {
  const calls = [];
  const ping = async (ip, options) => {
    calls.push({ ip, options });
    return { kind: "result", lossPercent: ip.endsWith(".2") ? 0 : 100 };
  };
  const result = await sweepNetwork(["192.168.0.1", "192.168.0.2", "192.168.0.3"], ping);
  assert.deepEqual(result, { addresses: ["192.168.0.2"] });
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0].options, { count: 1, timeoutSeconds: 1 });
});

test("sweepNetwork: ping が実行できない場合は unavailable を返す", async () => {
  const ping = async () => ({ kind: "unavailable", reason: "権限がありません" });
  const result = await sweepNetwork(["192.168.0.1"], ping);
  assert.deepEqual(result, { unavailable: "権限がありません" });
});

function fakeDiscoveryClient({
  networks = [],
  networksError = null,
  pluginId = 2,
} = {}) {
  const reports = [];
  return {
    reports,
    pluginId,
    async fetchNetworks() {
      if (networksError) throw networksError;
      return networks;
    },
    // 廃止済み active-ips への送信が復活していないことの見張り。
    async reportActiveIps(networkId, addresses, ttlSeconds) {
      reports.push({ networkId, addresses, ttlSeconds });
      return { ok: false, status: 404 };
    },
  };
}

function fakeFragments() {
  const updates = [];
  return {
    updates,
    updateOwnNetworks() {},
    retainInterfaceNetworks() {},
    updateInterfaces(network, addresses) {
      updates.push({ networkId: network.id, addresses });
    },
    async flush() {},
  };
}

const silent = { log: () => {}, logError: () => {} };

test("runDiscovery: pluginId 未判明の間は巡回をスキップしてログに残す", async () => {
  const client = fakeDiscoveryClient({
    networks: [enabledNetwork({ id: 1, name: "LAN", cidr: "192.168.0.0/30" })],
    pluginId: null,
  });
  let fetchCount = 0;
  const originalFetchNetworks = client.fetchNetworks;
  client.fetchNetworks = async () => {
    fetchCount += 1;
    return originalFetchNetworks();
  };
  const logs = [];
  const ping = async () => ({ kind: "result", lossPercent: 0 });
  const result = await runDiscovery({
    client,
    ping,
    log: (message) => logs.push(message),
    logError: () => {},
  });
  assert.deepEqual(result, { networks: 0, skipped: 1 });
  assert.equal(client.reports.length, 0);
  assert.equal(fetchCount, 0);
  assert.match(logs.join("\n"), /pluginId が未判明のためスキップ/);
});

test("runDiscovery: 有効化され CIDR のあるネットワークだけ巡回してかけらに保持する", async () => {
  const client = fakeDiscoveryClient({
    networks: [
      enabledNetwork({ id: 1, name: "おうちLAN", cidr: "192.168.0.0/30" }),
      enabledNetwork({ id: 2, name: "CIDRなし", cidr: null }),
      enabledNetwork({ id: 3, name: "解釈できない", cidr: "bogus" }),
      // 未設定（既定オフ）と明示オフは巡回しない
      { id: 4, name: "未設定", cidr: "192.168.1.0/30" },
      {
        id: 5,
        name: "オフ",
        cidr: "192.168.2.0/30",
        instructionProperties: { "pochi.discovery": "0" },
      },
    ],
  });
  const ping = async (ip) => ({
    kind: "result",
    lossPercent: ip === "192.168.0.1" ? 0 : 100,
  });
  const fragments = fakeFragments();
  const result = await runDiscovery({ client, ping, fragments, ...silent });
  assert.deepEqual(result, { networks: 1, skipped: 1 });
  assert.deepEqual(fragments.updates, [
    { networkId: 1, addresses: ["192.168.0.1"] },
  ]);
  // active-ips へは送らない（廃止済み）。
  assert.equal(client.reports.length, 0);
});

test("runDiscovery: 大きな CIDR でも有効化されていれば巡回する", async () => {
  const client = fakeDiscoveryClient({
    networks: [enabledNetwork({ id: 1, name: "広い", cidr: "172.16.0.0/21" })],
  });
  let pingCount = 0;
  const ping = async (ip) => {
    pingCount += 1;
    return { kind: "result", lossPercent: ip === "172.16.0.1" ? 0 : 100 };
  };
  const fragments = fakeFragments();
  const result = await runDiscovery({ client, ping, fragments, ...silent });
  assert.deepEqual(result, { networks: 1, skipped: 0 });
  assert.equal(pingCount, 2046);
  assert.deepEqual(fragments.updates[0].addresses, ["172.16.0.1"]);
});

test("runDiscovery: 応答が無ければ空で保持する（前回の観測を消す）", async () => {
  const client = fakeDiscoveryClient({
    networks: [enabledNetwork({ id: 1, name: "LAN", cidr: "192.168.0.0/30" })],
  });
  const ping = async () => ({ kind: "result", lossPercent: 100 });
  const fragments = fakeFragments();
  await runDiscovery({ client, ping, fragments, ...silent });
  assert.deepEqual(fragments.updates[0].addresses, []);
});

test("runDiscovery: ping が実行できない場合は保持を更新しない（前回の結果を消さない）", async () => {
  const client = fakeDiscoveryClient({
    networks: [enabledNetwork({ id: 1, name: "LAN", cidr: "192.168.0.0/30" })],
  });
  const ping = async () => ({ kind: "unavailable", reason: "権限がありません" });
  const fragments = fakeFragments();
  const result = await runDiscovery({ client, ping, fragments, ...silent });
  assert.deepEqual(result, { networks: 0, skipped: 1 });
  assert.equal(fragments.updates.length, 0);
});

test("runDiscovery: 一覧取得の失敗でも例外を出さず、次へ進む", async () => {
  const down = fakeDiscoveryClient({ networksError: new Error("接続できません") });
  const ping = async () => ({ kind: "result", lossPercent: 0 });
  assert.deepEqual(await runDiscovery({ client: down, ping, ...silent }), {
    networks: 0,
    skipped: 0,
  });

  const client = fakeDiscoveryClient({
    networks: [
      enabledNetwork({ id: 1, name: "A", cidr: "192.168.0.0/30" }),
      enabledNetwork({ id: 2, name: "B", cidr: "192.168.1.0/30" }),
      enabledNetwork({ id: 3, name: "C", cidr: "bogus" }),
    ],
  });
  const fragments = fakeFragments();
  const result = await runDiscovery({ client, ping, fragments, ...silent });
  assert.deepEqual(result, { networks: 2, skipped: 1 });
  assert.equal(fragments.updates.length, 2);
  assert.equal(client.reports.length, 0);
});

function ledgerDevice(id, projectId, ip) {
  return {
    id,
    projectId,
    managementInterfaceId: id * 100,
    interfaces: ip ? [{ id: id * 100, ip }] : [],
  };
}

const LEDGER_DEVICES = [
  ledgerDevice(2, 10, "192.168.0.11"),
  ledgerDevice(3, 20, "192.168.0.12"),
  ledgerDevice(5, 10, "10.0.0.5"),
];

function fakeFragmentClient({
  pluginId = 2,
  devices = LEDGER_DEVICES,
  devicesError = null,
} = {}) {
  const reports = [];
  return {
    reports,
    pluginId,
    async fetchDevices() {
      if (devicesError) throw devicesError;
      return devices;
    },
    async reportDiscovery(projectId, report) {
      reports.push({ projectId, report });
      return { ok: true, status: 200 };
    },
  };
}

const OWN = [{ name: "eth0", address: "192.168.0.32", cidr: "192.168.0.0/24" }];

function fragmentReporter(client, extra = {}) {
  return new DiscoveryFragmentReporter({
    client,
    ...silent,
    ownInterfacesFn: () => OWN,
    ...extra,
  });
}

test("かけら報告: インターフェースとサービスをプロジェクトごとに合わせて全量置換する", async () => {
  const client = fakeFragmentClient();
  const fragments = fragmentReporter(client);
  fragments.updateInterfaces(
    { id: 1, projectId: 10 },
    ["192.168.0.11", "192.168.0.1", "192.168.0.11"],
  );
  fragments.updateServices({
    deviceId: 2,
    projectId: 10,
    ip: "192.168.0.11",
    ports: [443, 22, 443],
    jumpRoute: null,
  });
  fragments.updateServices({
    deviceId: 3,
    projectId: 20,
    ip: "192.168.0.12",
    ports: [80],
    jumpRoute: null,
  });
  await fragments.flush();
  assert.deepEqual(client.reports, [
    {
      projectId: 10,
      report: {
        ttlSeconds: FRAGMENT_TTL_SECONDS,
        networks: [],
        // pochi 自身に一致する台帳デバイスが無いので直接観測は
        // IDなし（空の経路）
        interfaces: [
          { ip: "192.168.0.1", route: [] },
          { ip: "192.168.0.11", route: [] },
        ],
        // scheme はポート番号だけでは特定できないので付けない。
        // 経路は対象デバイスID。
        services: [
          { ip: "192.168.0.11", port: 22, protocol: "tcp", route: [2] },
          { ip: "192.168.0.11", port: 443, protocol: "tcp", route: [2] },
        ],
      },
    },
    {
      projectId: 20,
      report: {
        ttlSeconds: FRAGMENT_TTL_SECONDS,
        networks: [],
        interfaces: [],
        services: [
          { ip: "192.168.0.12", port: 80, protocol: "tcp", route: [3] },
        ],
      },
    },
  ]);
  // サービスだけ更新してもインターフェースは消えない（直近を保持）
  fragments.updateServices({
    deviceId: 2,
    projectId: 10,
    ip: "192.168.0.11",
    ports: [22],
    jumpRoute: null,
  });
  await fragments.flush();
  const last = client.reports.filter((r) => r.projectId === 10).at(-1);
  assert.equal(last.report.interfaces.length, 2);
  assert.deepEqual(last.report.services.map((s) => s.port), [22]);
});

test("かけら報告: 踏み台経由のサービスは経路にホップのデバイスIDを並べる", async () => {
  const client = fakeFragmentClient({
    devices: [ledgerDevice(3, 10, "192.168.0.12"), ledgerDevice(5, 10, "10.0.0.5")],
  });
  const fragments = fragmentReporter(client);
  fragments.updateServices({
    deviceId: 5,
    projectId: 10,
    ip: "10.0.0.5",
    ports: [22],
    jumpRoute: [{ deviceId: 3, deviceName: "jump", ip: "192.168.0.12" }],
  });
  await fragments.flush();
  assert.deepEqual(client.reports[0].report.services, [
    {
      ip: "10.0.0.5",
      port: 22,
      protocol: "tcp",
      route: [3, 5],
    },
  ]);
});

test("かけら報告: 空になったプロジェクトへは空の報告を1回送って消す", async () => {
  const client = fakeFragmentClient();
  const fragments = fragmentReporter(client);
  fragments.updateServices({
    deviceId: 2,
    projectId: 10,
    ip: "192.168.0.11",
    ports: [22],
    jumpRoute: null,
  });
  await fragments.flush();
  // 項目 hidden（ports: null）でそのデバイス分を消す
  fragments.updateServices({
    deviceId: 2,
    projectId: 10,
    ip: "192.168.0.11",
    ports: null,
    jumpRoute: null,
  });
  await fragments.flush();
  assert.deepEqual(client.reports.at(-1), {
    projectId: 10,
    report: {
      ttlSeconds: FRAGMENT_TTL_SECONDS,
      networks: [],
      interfaces: [],
      services: [],
    },
  });
  const count = client.reports.length;
  await fragments.flush();
  assert.equal(client.reports.length, count);
});

test("かけら報告: 保持期限を過ぎた観測は落とす", async () => {
  const client = fakeFragmentClient();
  let nowMs = 1_000_000;
  const fragments = fragmentReporter(client, { now: () => nowMs });
  fragments.updateInterfaces({ id: 1, projectId: 10 }, ["192.168.0.11"]);
  fragments.updateServices({
    deviceId: 2,
    projectId: 10,
    ip: "192.168.0.11",
    ports: [22],
    jumpRoute: null,
  });
  // サービスの期限（180秒）だけ過ぎる
  nowMs += 181 * 1000;
  await fragments.flush();
  assert.equal(client.reports.at(-1).report.interfaces.length, 1);
  assert.equal(client.reports.at(-1).report.services.length, 0);
  // インターフェースの期限（600秒）も過ぎる
  nowMs += 600 * 1000;
  await fragments.flush();
  assert.deepEqual(client.reports.at(-1).report, {
    ttlSeconds: FRAGMENT_TTL_SECONDS,
    networks: [],
    interfaces: [],
    services: [],
  });
});

test("かけら報告: pluginId 未判明の間は送らない", async () => {
  const client = fakeFragmentClient({ pluginId: null });
  const fragments = fragmentReporter(client);
  fragments.updateInterfaces({ id: 1, projectId: 10 }, ["192.168.0.11"]);
  await fragments.flush();
  assert.equal(client.reports.length, 0);
});

test("runDiscovery: スイープ結果をインターフェースかけらとして報告する", async () => {
  const client = fakeDiscoveryClient({
    networks: [
      enabledNetwork({ id: 1, projectId: 10, name: "おうちLAN", cidr: "192.168.0.0/30" }),
    ],
  });
  const fragmentReports = [];
  client.fetchProjects = async () => [{ id: 10 }, { id: 20 }];
  client.fetchDevices = async () => LEDGER_DEVICES;
  client.reportDiscovery = async (projectId, report) => {
    fragmentReports.push({ projectId, report });
    return { ok: true, status: 200 };
  };
  const fragments = fragmentReporter(client);
  const ping = async (ip) => ({
    kind: "result",
    lossPercent: ip === "192.168.0.1" ? 0 : 100,
  });
  const result = await runDiscovery({ client, ping, ...silent, fragments });
  assert.deepEqual(result, { networks: 1, skipped: 0 });
  assert.equal(client.reports.length, 0);
  // 自分の実NICのネットワークは全プロジェクトへ、スイープ結果は
  // 所属プロジェクトへ、合わせて1回で報告する
  assert.deepEqual(fragmentReports, [
    {
      projectId: 10,
      report: {
        ttlSeconds: FRAGMENT_TTL_SECONDS,
        networks: [{ cidr: "192.168.0.0/24", route: [] }],
        interfaces: [{ ip: "192.168.0.1", route: [] }],
        services: [],
      },
    },
    {
      projectId: 20,
      report: {
        ttlSeconds: FRAGMENT_TTL_SECONDS,
        networks: [{ cidr: "192.168.0.0/24", route: [] }],
        interfaces: [],
        services: [],
      },
    },
  ]);
});

test("かけら報告: 自分の管理IPに一致するデバイスがあれば観測デバイスとして同定する", async () => {
  const client = fakeFragmentClient({
    devices: [...LEDGER_DEVICES, ledgerDevice(9, 10, "192.168.0.32")],
  });
  const fragments = fragmentReporter(client);
  fragments.updateOwnNetworks([10, 20]);
  fragments.updateInterfaces({ id: 1, projectId: 10 }, ["192.168.0.11"]);
  await fragments.flush();
  const project10 = client.reports.find((r) => r.projectId === 10).report;
  assert.deepEqual(project10.networks, [
    { cidr: "192.168.0.0/24", route: [9] },
  ]);
  assert.deepEqual(project10.interfaces, [
    { ip: "192.168.0.11", route: [9] },
  ]);
  // 一致するデバイスの無いプロジェクトではIDなしのまま
  const project20 = client.reports.find((r) => r.projectId === 20).report;
  assert.deepEqual(project20.networks, [
    { cidr: "192.168.0.0/24", route: [] },
  ]);
});

test("かけら報告: 管理IPの無いデバイス・IDの無いホップのサービスは落とす", async () => {
  const client = fakeFragmentClient({
    devices: [
      ledgerDevice(2, 10, null),
      ledgerDevice(5, 10, "10.0.0.5"),
      ledgerDevice(6, 10, "10.0.0.6"),
    ],
  });
  const fragments = fragmentReporter(client);
  // 対象デバイスに管理IPが無い
  fragments.updateServices({
    deviceId: 2,
    projectId: 10,
    ip: "192.168.0.11",
    ports: [22],
    jumpRoute: null,
  });
  // ホップのデバイスIDが取れない
  fragments.updateServices({
    deviceId: 5,
    projectId: 10,
    ip: "10.0.0.5",
    ports: [22],
    jumpRoute: [{ deviceName: "jump", ip: "192.168.0.12" }],
  });
  // 正常なものだけ残る
  fragments.updateServices({
    deviceId: 6,
    projectId: 10,
    ip: "10.0.0.6",
    ports: [80],
    jumpRoute: null,
  });
  await fragments.flush();
  assert.deepEqual(client.reports[0].report.services, [
    { ip: "10.0.0.6", port: 80, protocol: "tcp", route: [6] },
  ]);
});

test("かけら報告: デバイス一覧が取れない周期は送らない", async () => {
  const client = fakeFragmentClient({
    devicesError: new Error("接続できません"),
  });
  const fragments = fragmentReporter(client);
  fragments.updateInterfaces({ id: 1, projectId: 10 }, ["192.168.0.11"]);
  await fragments.flush();
  assert.equal(client.reports.length, 0);
});

test("parseArpTable: 完全エントリだけを IP -> MAC にする", () => {
  const arp = parseArpTable(
    [
      "IP address       HW type     Flags       HW address            Mask     Device",
      "192.168.0.1      0x1         0x2         B8:27:EB:12:34:56     *        eth0",
      "192.168.0.2      0x1         0x0         00:00:00:00:00:00     *        eth0",
      "192.168.0.3      0x1         0x2         not-a-mac             *        eth0",
      "bogus            0x1         0x2         aa:bb:cc:dd:ee:ff     *        eth0",
    ].join("\n"),
  );
  assert.deepEqual([...arp.entries()], [["192.168.0.1", "b8:27:eb:12:34:56"]]);
  assert.equal(parseArpTable("").size, 0);
  assert.equal(parseArpTable(null).size, 0);
});

test("runDiscovery: ARP で引けた MAC をインターフェースかけらに付ける", async () => {
  const client = fakeDiscoveryClient({
    networks: [
      enabledNetwork({ id: 1, projectId: 10, name: "おうちLAN", cidr: "192.168.0.0/30" }),
    ],
  });
  const fragmentReports = [];
  client.fetchProjects = async () => [{ id: 10 }];
  client.fetchDevices = async () => LEDGER_DEVICES;
  client.reportDiscovery = async (projectId, report) => {
    fragmentReports.push({ projectId, report });
    return { ok: true, status: 200 };
  };
  const fragments = fragmentReporter(client);
  const ping = async (ip) => ({
    kind: "result",
    lossPercent: ip === "192.168.0.1" || ip === "192.168.0.2" ? 0 : 100,
  });
  const arpTableFn = () =>
    new Map([["192.168.0.1", "b8:27:eb:12:34:56"]]);
  await runDiscovery({
    client,
    ping,
    ...silent,
    fragments,
    arpTableFn,
    probe: async () => false,
  });
  assert.deepEqual(fragmentReports[0].report.interfaces, [
    { ip: "192.168.0.1", mac: "b8:27:eb:12:34:56", route: [] },
    { ip: "192.168.0.2", route: [] },
  ]);
});

test("probeTcpPort: 22 は SSH バナー、他ポートは接続可否で判定する", async () => {
  const sshServer = createServer((socket) => {
    socket.on("error", () => {});
    socket.write("SSH-2.0-test\r\n");
  });
  const plainServer = createServer((socket) => {
    socket.on("error", () => {});
    socket.write("hello\r\n");
  });
  await Promise.all([
    new Promise((resolve) => sshServer.listen(0, "127.0.0.1", resolve)),
    new Promise((resolve) => plainServer.listen(0, "127.0.0.1", resolve)),
  ]);
  try {
    // SSH バナー判定（実ポート22は使えないので明示指定）。
    assert.equal(
      await probeTcpPort("127.0.0.1", sshServer.address().port, {
        expectSshBanner: true,
      }),
      true,
    );
    assert.equal(
      await probeTcpPort("127.0.0.1", plainServer.address().port, {
        expectSshBanner: true,
      }),
      false,
    );
    // バナー不要のポートは接続可否だけ。
    assert.equal(
      await probeTcpPort("127.0.0.1", plainServer.address().port),
      true,
    );
  } finally {
    sshServer.close();
    plainServer.close();
  }
  // 閉じているポートは false。
  const closed = createServer();
  await new Promise((resolve) => closed.listen(0, "127.0.0.1", resolve));
  const closedPort = closed.address().port;
  await new Promise((resolve) => closed.close(resolve));
  assert.equal(await probeTcpPort("127.0.0.1", closedPort), false);
});

test("probeUnregisteredPorts: 登録済みIPを除き 22/80/443 だけ確認する", async () => {
  const probed = [];
  const open = await probeUnregisteredPorts(
    ["192.168.0.11", "192.168.0.87"],
    new Set(["192.168.0.11"]),
    async (ip, port) => {
      probed.push(`${ip}:${port}`);
      return port !== 443;
    },
  );
  assert.deepEqual(probed.sort(), [
    "192.168.0.87:22",
    "192.168.0.87:443",
    "192.168.0.87:80",
  ]);
  assert.deepEqual(open, [
    { ip: "192.168.0.87", port: 22 },
    { ip: "192.168.0.87", port: 80 },
  ]);
});

test("runDiscovery: 未登録IPの開いているポートをサービスかけらで報告する", async () => {
  const client = fakeDiscoveryClient({
    networks: [
      enabledNetwork({
        id: 1,
        projectId: 10,
        name: "おうちLAN",
        cidr: "192.168.0.0/29",
      }),
    ],
  });
  const fragmentReports = [];
  client.fetchProjects = async () => [{ id: 10 }];
  // 192.168.0.1 は台帳登録済み（プロジェクト10）。
  client.fetchDevices = async () => [ledgerDevice(2, 10, "192.168.0.1")];
  client.reportDiscovery = async (projectId, report) => {
    fragmentReports.push({ projectId, report });
    return { ok: true, status: 200 };
  };
  const fragments = fragmentReporter(client);
  const ping = async (ip) => ({
    kind: "result",
    lossPercent: ip === "192.168.0.1" || ip === "192.168.0.2" ? 0 : 100,
  });
  const probed = [];
  const probe = async (ip, port) => {
    probed.push(`${ip}:${port}`);
    return port === 22 || port === 443;
  };
  await runDiscovery({ client, ping, ...silent, fragments, probe });
  // 登録済みの .1 へは接続確認しない。
  assert.deepEqual(probed.sort(), [
    "192.168.0.2:22",
    "192.168.0.2:443",
    "192.168.0.2:80",
  ]);
  // scheme なし・直接観測（route 空）のサービスかけら。
  assert.deepEqual(fragmentReports[0].report.services, [
    { ip: "192.168.0.2", port: 22, protocol: "tcp", route: [] },
    { ip: "192.168.0.2", port: 443, protocol: "tcp", route: [] },
  ]);
});
