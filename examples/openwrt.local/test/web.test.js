import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPage, createWebServer } from "../src/web.js";
import { MailSlot } from "../src/slot.js";

const baseState = {
  connected: true,
  pluginId: 5,
  settings: { routerAddress: "192.168.0.1", networkId: 2 },
  networks: [
    { id: 2, name: "おうちLAN", cidr: "192.168.0.0/24" },
    { id: 3, name: "OCIネットワーク", cidr: "192.168.253.0/24" },
  ],
  networksError: null,
  publicKey: "ssh-ed25519 AAAAC3NzaC openwrt@ouchi-openwrt",
  fingerprint: "SHA256:abc",
  observer: {
    lastAttemptAt: null,
    lastReportAt: Date.parse("2026-12-17T01:00:00+09:00"),
    lastCount: 9,
    lastError: null,
  },
};

test("設定画面の基本設定に状態・公開鍵・ネットワーク選択・OpenWrtのIPアドレスが出る", () => {
  const page = buildPage(baseState);
  assert.match(page, /openwrt<span class="dot">\.local<\/span>/);
  assert.match(page, /#6259d8/);
  assert.match(page, /border-radius: 24px/);
  assert.match(page, /接続中/);
  assert.match(page, /9件/);
  assert.match(page, /ssh-ed25519 AAAAC3NzaC/);
  assert.match(page, /href="\/openwrt\.pub" download/);
  assert.match(page, /\/etc\/dropbear\/authorized_keys/);
  assert.match(page, /<h2>基本設定<\/h2>/);
  assert.match(page, /<label for="router">OpenWrtのIPアドレス<\/label>/);
  assert.match(page, /value="192\.168\.0\.1"/);
  assert.match(page, /<option value="2" selected>おうちLAN（192\.168\.0\.0\/24）<\/option>/);
  assert.match(page, /<option value="3">OCIネットワーク/);
});

test("ネットワーク一覧が取れなくても画面は出て、選択中 ID は保持される", () => {
  const page = buildPage({
    ...baseState,
    connected: false,
    networks: null,
    networksError: "ouchi API /api/networks が HTTP 500 を返しました",
    observer: { lastReportAt: null, lastCount: null, lastError: "SSH 失敗" },
  });
  assert.match(page, /未接続/);
  assert.match(page, /まだ報告していません/);
  assert.match(page, /SSH 失敗/);
  assert.match(page, /ネットワーク id: 2（選択中）/);
  assert.match(page, /取得に失敗しました/);
});

test("HTTP サーバ: /events の join、/settings 保存、公開鍵ダウンロード", async () => {
  let settings = { routerAddress: "192.168.0.1", networkId: null };
  let cycles = 0;
  const slot = new MailSlot({ settingsPort: 8093 });
  const server = createWebServer({
    slot,
    client: {
      pluginId: null,
      async listNetworks() {
        return baseState.networks;
      },
    },
    observer: { state: () => baseState.observer },
    keypair: { publicKey: baseState.publicKey, fingerprint: "SHA256:abc" },
    getSettings: () => settings,
    saveSettings: async (input) => {
      if (!input.routerAddress) throw new Error("ルーターアドレスを入力してください");
      settings = input;
      return settings;
    },
    onCycleDue: () => {
      cycles += 1;
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const connect = await fetch(`${base}/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "connect",
        pluginId: 5,
        apiBaseUrl: "http://localhost:3000",
        bootId: "b1",
      }),
    });
    assert.equal(connect.status, 200);
    const tick = await fetch(`${base}/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "tick", pluginId: 5, bootId: "b1" }),
    });
    const tickBody = await tick.json();
    assert.equal(tickBody.events[0].type, "join");
    assert.equal(tickBody.events[0].displayName, "openwrt.local");
    assert.equal(cycles, 1);

    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /おうちLAN/);

    const pub = await fetch(`${base}/openwrt.pub`);
    assert.equal(pub.status, 200);
    assert.match(await pub.text(), /ssh-ed25519 AAAAC3NzaC/);

    const save = await fetch(`${base}/settings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ routerAddress: "192.168.0.1", networkId: 2 }),
    });
    assert.equal(save.status, 200);
    assert.deepEqual(settings, { routerAddress: "192.168.0.1", networkId: 2 });
    assert.equal(cycles, 2);

    const bad = await fetch(`${base}/settings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ routerAddress: "", networkId: null }),
    });
    assert.equal(bad.status, 400);
  } finally {
    server.close();
  }
});
