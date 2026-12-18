import { test } from "node:test";
import assert from "node:assert/strict";
import { LeaseObserver, buildSshArgs } from "../src/observer.js";

const NOW_MS = 1_800_000_000_000;
const NOW_S = Math.floor(NOW_MS / 1000);

function fakeClient({ pluginId = 5, networks = [] } = {}) {
  const reports = [];
  return {
    pluginId,
    reports,
    async listNetworks() {
      return networks;
    },
    async reportActiveMacs(networkId, entries) {
      reports.push({ networkId, entries });
      return { networkId, pluginId, count: entries.length };
    },
  };
}

function fakeExec({ stdout = "", error = null } = {}) {
  const calls = [];
  const exec = (file, args, options, callback) => {
    calls.push({ file, args });
    callback(error, stdout, error ? "Permission denied" : "");
  };
  exec.calls = calls;
  return exec;
}

function makeObserver(overrides = {}) {
  return new LeaseObserver({
    client: fakeClient({
      networks: [{ id: 2, name: "おうちLAN", cidr: "192.168.0.0/24" }],
    }),
    getSettings: () => ({ routerAddress: "192.168.0.1", networkId: 2 }),
    keypair: { keyPath: "/data/id_ed25519", publicKey: "ssh-ed25519 AAAA" },
    dataDir: "/data",
    exec: fakeExec({
      stdout: `${NOW_S + 3600} aa:bb:cc:dd:ee:01 192.168.0.101 laptop *\n`,
    }),
    now: () => NOW_MS,
    ...overrides,
  });
}

test("ssh 引数は鍵認証のみ・TOFU・root 接続・リース表を読む", () => {
  const args = buildSshArgs("192.168.0.1", {
    keyPath: "/data/id_ed25519",
    knownHostsPath: "/data/known_hosts",
  });
  assert.deepEqual(args, [
    "-i", "/data/id_ed25519",
    "-o", "BatchMode=yes",
    "-o", "IdentitiesOnly=yes",
    "-o", "PreferredAuthentications=publickey",
    "-o", "PasswordAuthentication=no",
    "-o", "StrictHostKeyChecking=accept-new",
    "-o", "UserKnownHostsFile=/data/known_hosts",
    "-o", "ConnectTimeout=10",
    "root@192.168.0.1",
    "cat /tmp/dhcp.leases",
  ]);
});

test("観測して報告し、状態に時刻と件数を残す", async () => {
  const observer = makeObserver();
  const result = await observer.runOnce();
  assert.deepEqual(result, { reported: 1 });
  assert.deepEqual(observer.client.reports, [
    {
      networkId: 2,
      entries: [
        { mac: "aa:bb:cc:dd:ee:01", ip: "192.168.0.101", hostname: "laptop" },
      ],
    },
  ]);
  assert.equal(observer.state().lastReportAt, NOW_MS);
  assert.equal(observer.state().lastCount, 1);
  assert.equal(observer.state().lastError, null);
});

test("基本設定で変えた OpenWrt の IP が次の観測の接続先になる", async () => {
  let settings = { routerAddress: "192.168.0.1", networkId: 2 };
  const exec = fakeExec({
    stdout: `${NOW_S + 3600} aa:bb:cc:dd:ee:01 192.168.0.101 laptop *\n`,
  });
  const observer = makeObserver({ getSettings: () => settings, exec });
  await observer.runOnce();
  settings = { routerAddress: "192.168.0.254", networkId: 2 };
  await observer.runOnce();
  assert.ok(exec.calls[0].args.includes("root@192.168.0.1"));
  assert.ok(exec.calls[1].args.includes("root@192.168.0.254"));
});

test("ネットワーク未選択・pluginId 未判明の間は報告しない", async () => {
  const noNetwork = makeObserver({
    getSettings: () => ({ routerAddress: "192.168.0.1", networkId: null }),
  });
  assert.deepEqual(await noNetwork.runOnce(), { skipped: "no-network" });
  assert.equal(noNetwork.client.reports.length, 0);

  const noPlugin = makeObserver();
  noPlugin.client.pluginId = null;
  assert.deepEqual(await noPlugin.runOnce(), { skipped: "no-plugin-id" });
  assert.equal(noPlugin.client.reports.length, 0);
});

test("SSH 失敗でも例外を投げず、エラーを状態に残す", async () => {
  const observer = makeObserver({
    exec: fakeExec({ error: new Error("exit 255") }),
  });
  const result = await observer.runOnce();
  assert.match(result.error, /SSH に失敗しました: Permission denied/);
  assert.match(observer.state().lastError, /Permission denied/);
  assert.equal(observer.state().lastReportAt, null);
  assert.equal(observer.client.reports.length, 0);
});

test("対象ネットワークが ouchi に無ければ報告しない", async () => {
  const observer = makeObserver();
  observer.client = fakeClient({ networks: [] });
  const result = await observer.runOnce();
  assert.match(result.error, /見つかりません/);
  assert.equal(observer.client.reports.length, 0);
});
