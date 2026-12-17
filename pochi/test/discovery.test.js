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
} from "../src/discovery.js";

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
  reportResults = [],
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
    async reportActiveIps(networkId, addresses, ttlSeconds) {
      reports.push({ networkId, addresses, ttlSeconds });
      const result = reportResults.shift();
      if (result instanceof Error) throw result;
      return result ?? { ok: true, status: 200 };
    },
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

test("runDiscovery: 有効化され CIDR のあるネットワークだけ巡回して書き込む", async () => {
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
  const result = await runDiscovery({ client, ping, ...silent });
  assert.deepEqual(result, { networks: 1, skipped: 1 });
  assert.deepEqual(client.reports, [
    {
      networkId: 1,
      addresses: [{ ip: "192.168.0.1" }],
      ttlSeconds: DISCOVERY_TTL_SECONDS,
    },
  ]);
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
  const result = await runDiscovery({ client, ping, ...silent });
  assert.deepEqual(result, { networks: 1, skipped: 0 });
  assert.equal(pingCount, 2046);
  assert.deepEqual(client.reports[0].addresses, [{ ip: "172.16.0.1" }]);
});

test("runDiscovery: 応答が無ければ空リストを書き込む（未報告と区別する）", async () => {
  const client = fakeDiscoveryClient({
    networks: [enabledNetwork({ id: 1, name: "LAN", cidr: "192.168.0.0/30" })],
  });
  const ping = async () => ({ kind: "result", lossPercent: 100 });
  await runDiscovery({ client, ping, ...silent });
  assert.deepEqual(client.reports[0].addresses, []);
});

test("runDiscovery: ping が実行できない場合は書き込まない（前回の結果を消さない）", async () => {
  const client = fakeDiscoveryClient({
    networks: [enabledNetwork({ id: 1, name: "LAN", cidr: "192.168.0.0/30" })],
  });
  const ping = async () => ({ kind: "unavailable", reason: "権限がありません" });
  const result = await runDiscovery({ client, ping, ...silent });
  assert.deepEqual(result, { networks: 0, skipped: 1 });
  assert.equal(client.reports.length, 0);
});

test("runDiscovery: 一覧取得の失敗・PUT 失敗でも例外を出さず、次へ進む", async () => {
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
      enabledNetwork({ id: 3, name: "C", cidr: "192.168.2.0/30" }),
    ],
    reportResults: [{ ok: false, status: 500 }, new Error("切断"), { ok: true, status: 200 }],
  });
  const result = await runDiscovery({ client, ping, ...silent });
  assert.deepEqual(result, { networks: 1, skipped: 2 });
  assert.equal(client.reports.length, 3);
});
