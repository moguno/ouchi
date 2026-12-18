import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  defaultSettings,
  loadSettings,
  saveSettings,
  validateNetworkId,
  validateRouterAddress,
} from "../src/settings.js";

test("既定値はルーター 192.168.0.1・ネットワーク未選択", () => {
  assert.deepEqual(defaultSettings(), {
    routerAddress: "192.168.0.1",
    networkId: null,
  });
  assert.deepEqual(
    defaultSettings({ routerAddress: "192.168.1.1", networkId: 3 }),
    { routerAddress: "192.168.1.1", networkId: 3 },
  );
  // 不正な環境変数由来の値は既定に倒す。
  assert.deepEqual(defaultSettings({ routerAddress: "-oProxyCommand=x" }), {
    routerAddress: "192.168.0.1",
    networkId: null,
  });
});

test("ルーターアドレスの検証（オプション化・空白・記号を弾く）", () => {
  assert.equal(validateRouterAddress("192.168.0.1"), "192.168.0.1");
  assert.equal(validateRouterAddress(" router.lan "), "router.lan");
  assert.equal(validateRouterAddress("fe80::1"), "fe80::1");
  assert.throws(() => validateRouterAddress(""));
  assert.throws(() => validateRouterAddress("-oProxyCommand=id"));
  assert.throws(() => validateRouterAddress("192.168.0.1; reboot"));
  assert.throws(() => validateRouterAddress("a b"));
  // IP らしく見える不正値・壊れたホスト名は保存しない。
  assert.throws(() => validateRouterAddress("999.168.0.1"));
  assert.throws(() => validateRouterAddress("192.168.0"));
  assert.throws(() => validateRouterAddress("192.168.0.1.5"));
  assert.throws(() => validateRouterAddress("router..lan"));
  assert.throws(() => validateRouterAddress("-router.lan"));
  assert.throws(() => validateRouterAddress("router-.lan"));
  assert.throws(() => validateRouterAddress("router:22"));
});

test("ネットワーク ID の検証（null は未選択として許す）", () => {
  assert.equal(validateNetworkId(null), null);
  assert.equal(validateNetworkId(""), null);
  assert.equal(validateNetworkId(4), 4);
  assert.equal(validateNetworkId("4"), 4);
  assert.throws(() => validateNetworkId(0));
  assert.throws(() => validateNetworkId(1.5));
  assert.throws(() => validateNetworkId("x"));
});

test("保存と読み込みの往復。壊れたファイルは既定値", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "openwrt-settings-"));
  try {
    assert.deepEqual(await loadSettings(dir), defaultSettings());
    const saved = await saveSettings(dir, {
      routerAddress: "192.168.0.1",
      networkId: 2,
    });
    assert.deepEqual(saved, { routerAddress: "192.168.0.1", networkId: 2 });
    assert.deepEqual(await loadSettings(dir), saved);
    await assert.rejects(
      saveSettings(dir, { routerAddress: "-bad", networkId: 2 }),
    );
    await assert.rejects(
      saveSettings(dir, { routerAddress: "999.168.0.1", networkId: 2 }),
    );
    // 不正値は保存されず、既存設定が残る。
    assert.deepEqual(await loadSettings(dir), saved);
    await writeFile(path.join(dir, "settings.json"), "not json");
    assert.deepEqual(await loadSettings(dir), defaultSettings());
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
