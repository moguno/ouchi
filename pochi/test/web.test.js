import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPage, createWebServer, formatRelativeTime } from "../src/web.js";
import { SETTING_ITEMS, defaultSettings } from "../src/settings.js";

test("buildPage は公開鍵とフィンガープリントを含む", () => {
  const html = buildPage({ publicKey: "ssh-ed25519 AAAA test", fingerprint: "SHA256:xyz" });
  assert.match(html, /ssh-ed25519 AAAA test/);
  assert.match(html, /SHA256:xyz/);
  assert.match(html, /href="\/pochi\.pub"/);
  assert.match(html, /デバイスの初期設定/);
});

test("静的サーバは / と /pochi.pub を返し、それ以外は 404", async () => {
  const server = createWebServer({ publicKey: "ssh-ed25519 AAAA test", fingerprint: "SHA256:xyz" });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /pochi/);
    const pub = await fetch(`${base}/pochi.pub`);
    assert.equal(pub.status, 200);
    assert.equal((await pub.text()).trim(), "ssh-ed25519 AAAA test");
    assert.match(pub.headers.get("content-disposition") ?? "", /pochi\.pub/);
    const missing = await fetch(`${base}/nope`);
    assert.equal(missing.status, 404);
  } finally {
    server.close();
  }
});

test("buildPage は3タブと「いまの状態」と設定タブの初期値を含む", () => {
  const html = buildPage({ publicKey: "ssh-ed25519 AAAA test", fingerprint: "SHA256:xyz" });
  assert.match(html, /data-tab="overview"/);
  assert.match(html, /data-tab="setup"/);
  assert.match(html, /data-tab="settings"/);
  assert.match(html, /いまの状態/);
  assert.match(html, /id="pochi-settings-data"/);
  // 設定タブの先頭には「SSH の設定」（ユーザー名のテキスト欄）がある
  assert.match(html, /SSH の設定/);
  assert.match(html, /id="sshuser"/);
  // ネットワーク巡回のオン/オフ（チェックボックス）がある
  assert.match(html, /ネットワーク巡回/);
  assert.match(html, /id="netdiscovery"/);
  // 設定タブの項目はステータス / スペックの2表で、列は項目／送る
  // のみ（表示としきい値は ouchi 側へ移行済み。両表とも項目列は
  // 150px 固定で「送る」列の位置を揃える）
  assert.match(html, /id="stable-status"/);
  assert.match(html, /id="stable-spec"/);
  assert.equal((html.match(/<th>項目<\/th><th>送る<\/th>/g) ?? []).length, 2);
  assert.doesNotMatch(html, /<th>重要<\/th>|<th>警告<\/th>|<th>異常<\/th>/);
  assert.equal((html.match(/width:150px/g) ?? []).length, 2);
  // 設定タブの初期値には全項目と既定のしきい値が入る
  const json = /id="pochi-settings-data">([^<]+)</.exec(html)[1];
  const data = JSON.parse(json);
  assert.equal(data.items.length, 23);
  assert.deepEqual(data.current.thresholds.CPU, { warn: 85, err: 95 });
  // 項目定義はグループを持ち、Hostname はスペック（旧 identity）
  const byName = new Map(data.items.map((item) => [item.name, item]));
  assert.equal(byName.get("CPU").group, "status");
  assert.equal(byName.get("NIC").group, "status");
  assert.equal(byName.get("TCP ports").group, "status");
  assert.equal(byName.get("UDP ports").group, "status");
  assert.equal(byName.get("Hostname").group, "spec");
  assert.equal(byName.get("Machine").group, "spec");
  // 項目は送るかどうかだけを持つ
  assert.deepEqual(data.current.items.CPU, { enabled: true });
  assert.deepEqual(data.current.items.Fans, { enabled: true });
  assert.equal(data.current.sshUser, "ouchi");
  assert.equal(data.defaults.sshUser, "ouchi");
});

test("buildPage のタブは URL アンカーと連動する", () => {
  const html = buildPage({ publicKey: "ssh-ed25519 AAAA test", fingerprint: "SHA256:xyz" });
  // アンカー名はタブ名そのまま（#overview / #setup / #settings）
  assert.match(html, /var TABS = \['overview', 'setup', 'settings'\]/);
  // 初期表示はアンカーからタブを決め、表示中のアンカー変更にも追随する
  assert.match(html, /window\.addEventListener\('hashchange', selectTabFromHash\)/);
  assert.match(html, /selectTabFromHash\(\);/);
  // タブ切り替えでアンカーも書き換える
  assert.match(html, /window\.location\.hash = btn\.dataset\.tab/);
  // 未知のアンカーは概要タブに倒す
  assert.match(html, /if \(TABS\.indexOf\(name\) < 0\) name = 'overview'/);
});

test("buildPage は設定の SSH ユーザー名を初期値と初期設定タブの案内に反映する", () => {
  const current = defaultSettings();
  current.sshUser = "monitor";
  const html = buildPage({
    publicKey: "ssh-ed25519 AAAA test",
    fingerprint: "SHA256:xyz",
    settingsData: { items: SETTING_ITEMS, current, defaults: defaultSettings() },
  });
  const json = /id="pochi-settings-data">([^<]+)</.exec(html)[1];
  const data = JSON.parse(json);
  assert.equal(data.current.sshUser, "monitor");
  assert.equal(data.defaults.sshUser, "ouchi");
  // 初期設定タブの案内も設定のユーザー名に追随する
  assert.match(html, /monitor ユーザーを作成し/);
});

test("buildPage は state の実データを「いまの状態」に差し込む", () => {
  const now = Date.now();
  const html = buildPage({
    publicKey: "ssh-ed25519 AAAA test",
    fingerprint: "SHA256:xyz",
    state: {
      tickReceivedAt: now - 3000,
      intervalSeconds: 60,
      ticksPerCycle: 12,
      targetCount: 4,
      lastCycleAt: now - 3000,
      now,
    },
  });
  assert.match(html, /接続中/);
  assert.match(html, /60秒（12 tick）/);
  assert.match(html, /4件/);
  assert.match(html, /たった今/);
});

test("buildPage は tick が古いと接続中と言わない", () => {
  const now = Date.now();
  const html = buildPage({
    publicKey: "ssh-ed25519 AAAA test",
    fingerprint: "SHA256:xyz",
    state: {
      tickReceivedAt: now - 10 * 60 * 1000,
      intervalSeconds: 60,
      ticksPerCycle: 12,
      targetCount: null,
      lastCycleAt: null,
      now,
    },
  });
  assert.doesNotMatch(html, /<span class="ok">接続中<\/span>/);
  assert.match(html, /tick が届いていません/);
  assert.match(html, /まだ収集していません/);
});

test("formatRelativeTime は経過を日本語の相対表記にする", () => {
  const now = 1_700_000_000_000;
  assert.equal(formatRelativeTime(now - 5_000, now), "たった今");
  assert.equal(formatRelativeTime(now - 30_000, now), "30秒前");
  assert.equal(formatRelativeTime(now - 5 * 60_000, now), "5分前");
  assert.equal(formatRelativeTime(now - 2 * 3600_000, now), "2時間前");
  assert.equal(formatRelativeTime(now - 3 * 24 * 3600_000, now), "3日前");
  assert.equal(formatRelativeTime(null, now), null);
  assert.equal(formatRelativeTime(now, Number.NaN), null);
});

test("POST /settings は保存ハンドラへ渡し、検証エラーは 400 で理由を返す", async () => {
  const saved = [];
  const server = createWebServer({
    publicKey: "ssh-ed25519 AAAA test",
    fingerprint: "SHA256:xyz",
    saveSettingsHandler: async (body) => {
      if (body.bad) throw new Error("CPU のしきい値は warning < err にしてください");
      saved.push(body);
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const ok = await fetch(`${base}/settings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: { CPU: { enabled: false, important: true } } }),
    });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ok: true });
    assert.equal(saved.length, 1);
    assert.equal(saved[0].items.CPU.enabled, false);

    const bad = await fetch(`${base}/settings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ bad: true }),
    });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /warning < err/);

    const notJson = await fetch(`${base}/settings`, { method: "POST", body: "nope" });
    assert.equal(notJson.status, 400);
  } finally {
    server.close();
  }
});

test("GET /file/... と /log/... はコールバックハンドラの結果を text/plain で返す", async () => {
  const seen = [];
  const server = createWebServer({
    publicKey: "ssh-ed25519 AAAA test",
    fingerprint: "SHA256:xyz",
    fileCallbackHandler: async (requestPath) => {
      seen.push(requestPath);
      if (requestPath === "/file/1/etc/hosts") return { status: 200, content: "127.0.0.1 localhost\n" };
      if (requestPath === "/log/1/var/log/messages") return { status: 502 };
      return { status: 404 };
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const file = await fetch(`${base}/file/1/etc/hosts`);
    assert.equal(file.status, 200);
    assert.match(file.headers.get("content-type") ?? "", /text\/plain/);
    // ポータル（別オリジン）から読めるよう CORS ヘッダが付く
    assert.equal(file.headers.get("access-control-allow-origin"), "*");
    assert.equal(await file.text(), "127.0.0.1 localhost\n");
    // ハンドラのステータス（404 / 502）はそのまま返る
    const missing = await fetch(`${base}/file/1/etc/passwd`);
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get("access-control-allow-origin"), "*");
    const down = await fetch(`${base}/log/1/var/log/messages`);
    assert.equal(down.status, 502);
    assert.deepEqual(seen, [
      "/file/1/etc/hosts",
      "/file/1/etc/passwd",
      "/log/1/var/log/messages",
    ]);
  } finally {
    server.close();
  }
});

test("コールバックハンドラが無ければ /file/... は 404", async () => {
  const server = createWebServer({ publicKey: "ssh-ed25519 AAAA test", fingerprint: "SHA256:xyz" });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await fetch(`${base}/file/1/etc/hosts`);
    assert.equal(response.status, 404);
  } finally {
    server.close();
  }
});

test("POST /settings は保存ハンドラが無ければ 404", async () => {
  const server = createWebServer({ publicKey: "ssh-ed25519 AAAA test", fingerprint: "SHA256:xyz" });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await fetch(`${base}/settings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: {} }),
    });
    assert.equal(response.status, 404);
  } finally {
    server.close();
  }
});
