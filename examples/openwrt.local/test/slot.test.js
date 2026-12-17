import { test } from "node:test";
import assert from "node:assert/strict";
import { MailSlot, buildJoinEvent } from "../src/slot.js";

test("join 宣言は名前・表示名・説明・設定画面ポート", () => {
  assert.deepEqual(buildJoinEvent(8093), {
    type: "join",
    name: "openwrt",
    displayName: "openwrt.local",
    description:
      "OpenWrt ルーターの DHCP リース表を SSH で読み、アクティブMACアドレスとして報告するプラグイン",
    settings: { port: 8093, path: "/" },
  });
});

test("connect で pluginId と apiBaseUrl を採用し、次の tick で join と周期", () => {
  const connected = [];
  const pluginIds = [];
  const slot = new MailSlot({
    ticksPerCycle: 12,
    settingsPort: 8093,
    onConnect: (url) => connected.push(url),
    onPluginId: (id) => pluginIds.push(id),
  });
  slot.handleEvent({
    type: "connect",
    pluginId: 5,
    apiBaseUrl: "http://ouchi-portal:3000",
    bootId: "boot-1",
  });
  assert.deepEqual(connected, ["http://ouchi-portal:3000"]);
  assert.deepEqual(pluginIds, [5]);
  const { response, cycleDue } = slot.handleEvent({
    type: "tick",
    pluginId: 5,
    bootId: "boot-1",
    tick: 1,
  });
  assert.equal(cycleDue, true);
  assert.equal(response.events.length, 1);
  assert.equal(response.events[0].type, "join");
  assert.equal(response.events[0].settings.port, 8093);
});

test("tick だけでも pluginId を知り、12 tick で周期が回る", () => {
  const pluginIds = [];
  const slot = new MailSlot({
    ticksPerCycle: 12,
    onPluginId: (id) => pluginIds.push(id),
  });
  // 初回 tick は bootId 変化として join + 周期。
  let result = slot.handleEvent({ type: "tick", pluginId: 9, bootId: "b1" });
  assert.equal(result.cycleDue, true);
  assert.deepEqual(pluginIds, [9]);
  for (let i = 0; i < 11; i += 1) {
    result = slot.handleEvent({ type: "tick", pluginId: 9, bootId: "b1" });
    assert.equal(result.cycleDue, false);
    assert.deepEqual(result.response, {});
  }
  result = slot.handleEvent({ type: "tick", pluginId: 9, bootId: "b1" });
  assert.equal(result.cycleDue, true);
});

test("bootId が変わると join を出し直す。未知の type は無視", () => {
  const slot = new MailSlot({ ticksPerCycle: 12 });
  slot.handleEvent({ type: "tick", pluginId: 1, bootId: "b1" });
  const { response, cycleDue } = slot.handleEvent({
    type: "tick",
    pluginId: 1,
    bootId: "b2",
  });
  assert.equal(cycleDue, true);
  assert.equal(response.events[0].type, "join");
  assert.deepEqual(slot.handleEvent({ type: "something-new" }), {
    response: {},
    cycleDue: false,
  });
  assert.deepEqual(slot.handleEvent(null), { response: {}, cycleDue: false });
});
