import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMonitoringOffTip,
  buildSshKeyTip,
  TipsReporter,
} from "../src/tips.js";

test("buildSshKeyTip: 概要・公開鍵PRE・コマンドPRE、ボタンなし", () => {
  const tip = buildSshKeyTip({
    deviceId: 7,
    sshUser: "ouchi",
    publicKey: "ssh-ed25519 AAAA pochi",
  });
  assert.equal(tip.id, "ssh-key");
  assert.match(tip.summary, /SSH鍵を登録すると詳細情報/);
  assert.match(tip.detail[0].text, /```\nssh-ed25519 AAAA pochi\n```/);
  assert.match(tip.detail[1].text, /authorized_keys/);
  // 監視は有効なのでデバイス設定ジャンプは付けない。
  // 公開鍵は詳細のPREにあるので取得ボタンも付けない
  assert.equal(tip.actions, undefined);
});

test("TipsReporter: プロジェクト単位で全量置換、clearで空報告", async () => {
  const sent = [];
  const reporter = new TipsReporter({
    client: {
      pluginId: 2,
      reportTips: async (projectId, report) => {
        sent.push([projectId, report]);
        return { ok: true };
      },
    },
  });
  reporter.set(1, { deviceId: 7, summary: "x" });
  await reporter.flush();
  assert.equal(sent[0][1].tips.length, 1);
  reporter.clear(1, 7);
  await reporter.flush();
  assert.equal(sent[1][1].tips.length, 0);
});

test("buildMonitoringOffTip: 概要は台帳導出文面と同一、詳細に手順と公開鍵・コマンドPRE", () => {
  const tip = buildMonitoringOffTip({
    deviceId: 9,
    sshUser: "ouchi",
    publicKey: "ssh-ed25519 AAAA pochi",
  });
  assert.equal(tip.id, "monitoring-off");
  assert.equal(
    tip.summary,
    "ステータス監視を有効にすると詳細情報を取得できます。SSH鍵を登録すると、CPUやディスクなどの詳細が表示されます。",
  );
  // 手順1だけが最初のブロック（直下にジャンプボタンが出る）
  assert.match(tip.detail[0].text, /1\. ステータス監視を有効にする/);
  assert.doesNotMatch(tip.detail[0].text, /2\. SSH鍵/);
  assert.match(tip.detail[1].text, /2\. SSH鍵を登録する/);
  assert.match(tip.detail[2].text, /```\nssh-ed25519 AAAA pochi\n```/);
  assert.match(tip.detail[3].text, /authorized_keys/);
  // 公開鍵は詳細のPREにあるので取得ボタンは付けない
  assert.deepEqual(tip.actions, [
    { link: { kind: "device", deviceId: 9 }, label: "デバイス設定を開く" },
  ]);
});

test("TipsReporter.clearIfId: 指定idだけ消し、空でも全量置換を送る", async () => {
  const sent = [];
  const reporter = new TipsReporter({
    client: {
      pluginId: 2,
      reportTips: async (projectId, report) => {
        sent.push([projectId, report]);
        return { ok: true };
      },
    },
  });
  reporter.set(1, { deviceId: 7, id: "ssh-key", summary: "x" });
  reporter.clearIfId(1, 7, "monitoring-off");
  await reporter.flush();
  assert.equal(sent[0][1].tips.length, 1);
  reporter.clearIfId(1, 7, "ssh-key");
  await reporter.flush();
  assert.equal(sent[1][1].tips.length, 0);
  // 未知プロジェクトでもスロットができて空報告が送られる
  reporter.clearIfId(2, 8, "monitoring-off");
  await reporter.flush();
  assert.deepEqual(
    sent.slice(2).map(([projectId, report]) => [projectId, report.tips.length]),
    [
      [1, 0],
      [2, 0],
    ],
  );
});
