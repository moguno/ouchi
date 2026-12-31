import { test } from "node:test";
import assert from "node:assert/strict";
import { MailSlot, buildJoinEvent } from "../src/slot.js";
import { createPochi } from "../src/main.js";
import { createWebServer } from "../src/web.js";

const DISPLAY_OPTIONS = [
  { value: "important", displayName: "重要" },
  { value: "normal", displayName: "通常" },
  { value: "hidden", displayName: "なし" },
];

function displayDeclaration(name, slug, fallback) {
  return {
    name: `display.${slug}`,
    displayName: name,
    type: "select",
    options: DISPLAY_OPTIONS,
    default: fallback,
  };
}

function thresholdDeclarations(name, slug, unit) {
  return [
    {
      name: `threshold.${slug}.warning`,
      displayName: `${name} 警告しきい値（${unit}）`,
      type: "number",
      default: 85,
    },
    {
      name: `threshold.${slug}.err`,
      displayName: `${name} 異常しきい値（${unit}）`,
      type: "number",
      default: 95,
    },
  ];
}

const JOIN = {
  type: "join",
  name: "pochi",
  displayName: "pochi.local",
  description: "デバイスの死活監視と情報収集を行うプラグイン",
  // 設定画面は無い。ポートだけの発表はファイル／ログ
  // コールバック先の名乗り（path を送らない）
  settings: { port: 8091 },
  actions: [
    { id: "send-public-key", label: "デバイス監視用のSSH公開鍵を入手", presentation: "button" }
  ],
  propertySchema: {
    // 表示3値はプロジェクト単位。ステータス項目の default は重要
    // 既定を写し、スペック項目は全て normal
    projects: [
      // SSH ユーザー名はプロジェクト単位（既定 ouchi）
      {
        name: "ssh.user",
        displayName: "SSHユーザー名",
        type: "string",
        default: "ouchi",
        placeholder: "ouchi",
      },
      displayDeclaration("CPU", "cpu", "important"),
      displayDeclaration("Memory", "memory", "important"),
      displayDeclaration("Swap", "swap", "normal"),
      displayDeclaration("Disks", "disks", "important"),
      displayDeclaration("Temp", "temp", "important"),
      displayDeclaration("Fans", "fans", "normal"),
      displayDeclaration("NIC", "nic", "normal"),
      displayDeclaration("IOWait", "iowait", "normal"),
      displayDeclaration("Top CPU", "top-cpu", "normal"),
      displayDeclaration("Top Memory", "top-memory", "normal"),
      displayDeclaration("TCP ports", "tcp-ports", "normal"),
      displayDeclaration("UDP ports", "udp-ports", "normal"),
      displayDeclaration("Package updates", "package-updates", "normal"),
      displayDeclaration("OS", "os", "normal"),
      displayDeclaration("Kernel", "kernel", "normal"),
      displayDeclaration("CPU model", "cpu-model", "normal"),
      displayDeclaration("Cores", "cores", "normal"),
      displayDeclaration("Threads", "threads", "normal"),
      displayDeclaration("Board", "board", "normal"),
      displayDeclaration("USB", "usb", "normal"),
      displayDeclaration("Storage", "storage", "normal"),
      displayDeclaration("Machine", "machine", "normal"),
      displayDeclaration("Hostname", "hostname", "normal"),
    ],
    // 巡回の有効化はネットワーク単位、既定オフ
    networks: [
      {
        name: "discovery",
        displayName: "ネットワーク巡回",
        type: "boolean",
        default: false,
      },
    ],
    devices: [
      {
        name: "log.files",
        displayName: "ログファイル",
        type: "array",
        placeholder: "/var/log/...",
        description:
          "ログとして宣言するファイル（末尾300行、テーリング表示）",
      },
      {
        name: "file.files",
        displayName: "ファイル",
        type: "array",
        placeholder: "/etc/...",
        description: "ファイルとして宣言するファイル（全文）",
      },
      // 警報しきい値はデバイス単位
      ...thresholdDeclarations("CPU", "cpu", "%"),
      ...thresholdDeclarations("Memory", "memory", "%"),
      ...thresholdDeclarations("Swap", "swap", "%"),
      ...thresholdDeclarations("Disks", "disks", "%"),
      ...thresholdDeclarations("Temp", "temp", "℃"),
      // SSH ユーザー名のデバイス上書き（未設定時はプロジェクト設定）
      {
        name: "ssh.user",
        displayName: "SSHユーザー名",
        type: "string",
        placeholder: "プロジェクト設定",
        description:
          "このデバイスだけの SSH 接続ユーザー名。未設定・空・形式不正のときはプロジェクト設定を使う。踏み台経由の踏み台側はプロジェクト設定のまま",
      },
      // SSH タイムアウトもデバイス単位（既定20秒）
      {
        name: "ssh.timeout",
        displayName: "SSHタイムアウト（秒）",
        type: "number",
        default: 20,
        description:
          "SSH 接続と収集のタイムアウト。踏み台経由も同じ値を使う。未設定・不正値・1〜300秒の範囲外は20秒",
      },
    ],
  },
};

test("buildJoinEvent は完全な参入情報を返す", () => {
  assert.deepEqual(buildJoinEvent(8091), JOIN);
});

test("connect でベース URL が切り替わる（onConnect が apiBaseUrl で呼ばれる）", () => {
  const seen = [];
  const slot = new MailSlot({ onConnect: (url) => seen.push(url) });
  const result = slot.handleEvent({
    type: "connect",
    apiBaseUrl: "http://ouchi-portal:3000",
    bootId: "boot-1",
  });
  assert.deepEqual(seen, ["http://ouchi-portal:3000"]);
  // connect への応答ボディは読まれないので空でよい
  assert.deepEqual(result, { response: {}, cycleDue: false });
});

test("connect の pluginId を保持し onPluginId で伝える", () => {
  const seen = [];
  const slot = new MailSlot({ onPluginId: (id) => seen.push(id) });
  slot.handleEvent({
    type: "connect",
    apiBaseUrl: "http://ouchi-portal:3000",
    bootId: "boot-1",
    pluginId: 2,
  });
  assert.equal(slot.pluginId, 2);
  assert.deepEqual(seen, [2]);
  // 不正な pluginId は無視する
  const slot2 = new MailSlot({});
  slot2.handleEvent({ type: "connect", apiBaseUrl: "http://x", bootId: "b", pluginId: "2" });
  assert.equal(slot2.pluginId, null);
});

test("tick の pluginId でも自分の ID を知り直せる", () => {
  const seen = [];
  const slot = new MailSlot({ onPluginId: (id) => seen.push(id) });
  slot.handleEvent({
    type: "tick",
    tick: 1,
    bootId: "boot-1",
    at: "2026-12-10T00:00:00.000Z",
    pluginId: 3,
  });
  assert.equal(slot.pluginId, 3);
  assert.deepEqual(seen, [3]);
  // 同じ ID の再送ではコールバックを繰り返さない
  slot.handleEvent({
    type: "tick",
    tick: 2,
    bootId: "boot-1",
    at: "2026-12-10T00:00:05.000Z",
    pluginId: 3,
  });
  assert.deepEqual(seen, [3]);
});

test("connect の直後の tick で join が返り、サイクルが回る", () => {
  const slot = new MailSlot({});
  slot.handleEvent({ type: "connect", apiBaseUrl: "http://ouchi:3000", bootId: "boot-1" });
  const result = slot.handleEvent({ type: "tick", tick: 1, bootId: "boot-1", at: "2026-12-08T00:00:00.000Z" });
  assert.deepEqual(result.response, { events: [JOIN] });
  assert.equal(result.cycleDue, true);
  // join は出し直し指定がない限り1回だけ
  const next = slot.handleEvent({ type: "tick", tick: 2, bootId: "boot-1", at: "2026-12-08T00:00:05.000Z" });
  assert.deepEqual(next.response, {});
});

test("tick 12回でサイクルが回る（60秒周期 = 12 tick）", () => {
  const slot = new MailSlot({ ticksPerCycle: 12 });
  let cycles = 0;
  for (let tick = 1; tick <= 25; tick += 1) {
    const result = slot.handleEvent({ type: "tick", tick, bootId: "boot-1", at: "2026-12-08T00:00:00.000Z" });
    if (result.cycleDue) cycles += 1;
  }
  // 1回目（初回 bootId で即サイクル）+ 12回目 + 24回目
  assert.equal(cycles, 3);
});

test("bootId 変化で join が返りサイクルが回る", () => {
  const slot = new MailSlot({ ticksPerCycle: 12 });
  slot.handleEvent({ type: "tick", tick: 1, bootId: "boot-1", at: "2026-12-08T00:00:00.000Z" });
  const steady = slot.handleEvent({ type: "tick", tick: 2, bootId: "boot-1", at: "2026-12-08T00:00:05.000Z" });
  assert.deepEqual(steady.response, {});
  assert.equal(steady.cycleDue, false);
  const changed = slot.handleEvent({ type: "tick", tick: 3, bootId: "boot-2", at: "2026-12-08T00:00:10.000Z" });
  assert.deepEqual(changed.response, { events: [JOIN] });
  assert.equal(changed.cycleDue, true);
});

test("tick の連番が飛んだらサイクルを回して自己回復する", () => {
  const slot = new MailSlot({ ticksPerCycle: 12 });
  slot.handleEvent({ type: "tick", tick: 1, bootId: "boot-1", at: "2026-12-08T00:00:00.000Z" });
  const gap = slot.handleEvent({ type: "tick", tick: 5, bootId: "boot-1", at: "2026-12-08T00:00:20.000Z" });
  assert.equal(gap.cycleDue, true);
  // join は出さない（bootId は変わっていない）
  assert.deepEqual(gap.response, {});
});

test("targets-changed は次の tick で収集を早める", () => {
  const slot = new MailSlot({ ticksPerCycle: 12 });
  slot.handleEvent({ type: "tick", tick: 1, bootId: "boot-1", at: "2026-12-08T00:00:00.000Z" });
  const ack = slot.handleEvent({ type: "targets-changed" });
  assert.deepEqual(ack, { response: {}, cycleDue: false });
  const next = slot.handleEvent({ type: "tick", tick: 2, bootId: "boot-1", at: "2026-12-08T00:00:05.000Z" });
  assert.equal(next.cycleDue, true);
});

test("commit-request と未知の type は無視する", () => {
  const slot = new MailSlot({});
  assert.deepEqual(slot.handleEvent({ type: "commit-request", requestId: "r1" }), {
    response: {},
    cycleDue: false,
  });
  assert.deepEqual(slot.handleEvent({ type: "something-new" }), { response: {}, cycleDue: false });
  assert.deepEqual(slot.handleEvent({}), { response: {}, cycleDue: false });
  assert.deepEqual(slot.handleEvent(null), { response: {}, cycleDue: false });
});

test("tick 応答の形式: イベントが無ければ {}、あれば {events:[...]}", () => {
  const slot = new MailSlot({ ticksPerCycle: 100 });
  const first = slot.handleEvent({ type: "tick", tick: 1, bootId: "b", at: "2026-12-08T00:00:00.000Z" });
  assert.deepEqual(Object.keys(first.response), ["events"]);
  assert.equal(first.response.events[0].type, "join");
  const second = slot.handleEvent({ type: "tick", tick: 2, bootId: "b", at: "2026-12-08T00:00:05.000Z" });
  assert.deepEqual(second.response, {});
});

test("createPochi: connect を受けるとクライアントのベース URL が切り替わる", async () => {
  const baseUrls = [];
  let fetchTargetsCalls = 0;
  const client = {
    baseUrl: "http://ouchi:3000",
    setBaseUrl(url) {
      baseUrls.push(url);
      this.baseUrl = url;
    },
    async fetchTargets() {
      fetchTargetsCalls += 1;
      return { reachability: [], info: [], timeoutSeconds: 300, reportTemplates: {} };
    },
    async reportDeviceStatus() {
      return { ok: true, status: 200 };
    },
    async reportDeviceReport() {
      return { ok: true, status: 200 };
    },
    async reportInterfaceMonitoring() {
      return { ok: true, status: 200 };
    },
  };
  const pochi = createPochi(
    {
      ouchiUrl: "http://ouchi:3000",
      intervalSeconds: 60,
      pingCount: 3,
      thresholds: { warn: 85, err: 95 },
      concurrency: 5,
      dataDir: "data",
      sshUser: "ouchi",
      webPort: 0,
      callbackPort: 8091,
    },
    {
      client,
      ping: async () => ({ kind: "result", lossPercent: 0 }),
      keypair: null,
      loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
    },
  );
  // 純粋な tick 駆動: tick が来るまでは、connect や targets-changed を
  // 受けてもサイクルは回らない（cycleDue は立たず、targets も取りに
  // 行かない）。サイクルの実行は cycleDue を受けた呼び出し側の仕事。
  const connectResult = pochi.handleSlotEvent({ type: "connect", apiBaseUrl: "http://other:3000/", bootId: "b1" });
  assert.deepEqual(baseUrls, ["http://other:3000/"]);
  assert.equal(connectResult.cycleDue, false);
  assert.deepEqual(pochi.handleSlotEvent({ type: "targets-changed" }), {
    response: {},
    cycleDue: false,
  });
  assert.equal(fetchTargetsCalls, 0);
  // 初回 tick（bootId の記録なし→変化扱い）で初めてサイクルが起点になる
  const tickResult = pochi.handleSlotEvent({ type: "tick", tick: 1, bootId: "b1", at: "2026-12-08T00:00:00.000Z" });
  assert.equal(tickResult.cycleDue, true);
  assert.deepEqual(tickResult.response, { events: [JOIN] });
});

test("POST /events は tick 応答 JSON を返し、cycleDue を応答後に通知する", async () => {
  const slot = new MailSlot({ ticksPerCycle: 12 });
  let cycleDueCount = 0;
  const server = createWebServer({
    slotHandler: (body) => slot.handleEvent(body),
    onCycleDue: () => {
      cycleDueCount += 1;
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await fetch(`${base}/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "tick", tick: 1, bootId: "b1", at: "2026-12-08T00:00:00.000Z" }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { events: [JOIN] });
    assert.equal(cycleDueCount, 1);
    // 不正な JSON は 400
    const bad = await fetch(`${base}/events`, { method: "POST", body: "not-json" });
    assert.equal(bad.status, 400);
    // 設定画面は廃止済み（案内ページは 404）
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 404);
  } finally {
    server.close();
  }
});

test("action: 公開鍵送信アクションで onAction が呼ばれ、失敗は次の tick で notify になる", async () => {
  const seen = [];
  const slot = new MailSlot({
    onAction: async (event) => {
      seen.push(event);
      throw new Error("投函できません");
    },
  });
  const result = slot.handleEvent({
    type: "action",
    actionId: "send-public-key",
    requestId: "req-1",
    projectId: 1,
    params: {},
    target: { type: "project", deviceId: null, interfaceId: null, serviceId: null },
  });
  assert.deepEqual(result, { response: {}, cycleDue: false });
  // 未知のアクションは無視する
  slot.handleEvent({ type: "action", actionId: "something-else", requestId: "req-2" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(seen.length, 1);
  const tick = slot.handleEvent({ type: "tick", tick: 1, bootId: "b1", at: "2026-12-17T00:00:00.000Z" });
  const notify = tick.response.events.find((event) => event.type === "notify");
  assert.equal(notify.kind, "send-public-key-failed");
  assert.equal(notify.requestId, "req-1");
  assert.match(notify.message, /SSH公開鍵の送信に失敗しました/);
});

test("createPochi: アクション実行でSSHユーザー名と公開鍵と監視開始手順をレポート投函する", async () => {
  const reports = [];
  const client = {
    pluginId: 2,
    setBaseUrl() {},
    setPluginId(id) {
      this.pluginId = id;
    },
    async postReport(report) {
      reports.push(report);
      return { ok: true, status: 201 };
    },
    async fetchTargets() {
      return { reachability: [], info: [], timeoutSeconds: 300, reportTemplates: {} };
    },
    // SSH ユーザー名はプロジェクトの指示層 pochi.ssh.user
    async fetchProject(projectId) {
      assert.equal(projectId, 3);
      return { id: 3, instructionProperties: { "pochi.ssh.user": "monitor" } };
    },
  };
  const pochi = createPochi(
    {
      ouchiUrl: "http://ouchi:3000",
      intervalSeconds: 60,
      pingCount: 3,
      thresholds: { warn: 85, err: 95 },
      concurrency: 5,
      dataDir: "data",
      sshUser: "ouchi",
      webPort: 0,
      callbackPort: 8091,
    },
    {
      client,
      ping: async () => ({ kind: "result", lossPercent: 0 }),
      keypair: {
        keyPath: "data/id_ed25519",
        publicKey: "ssh-ed25519 AAAAPUBLIC pochi@ouchi-pochi",
        fingerprint: "SHA256:xyz",
      },
      loadOsIcons: async () => ({ table: {}, source: "default", error: null }),
    },
  );
  pochi.handleSlotEvent({
    type: "action",
    actionId: "send-public-key",
    requestId: "req-9",
    projectId: 3,
    params: {},
    target: { type: "project", deviceId: null, interfaceId: null, serviceId: null },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reports.length, 1);
  assert.equal(reports[0].id, "send-public-key-req-9");
  assert.equal(reports[0].projectId, 3);
  assert.equal(reports[0].level, "info");
  // SSHユーザー名はプロジェクトの pochi.ssh.user、公開鍵は単体の text ブロック（鍵だけコピー用）
  assert.equal(reports[0].blocks.length, 3);
  assert.deepEqual(reports[0].blocks[0], {
    type: "key-value",
    items: [{ key: "SSHユーザー名", value: "monitor" }],
  });
  assert.deepEqual(reports[0].blocks[1], {
    type: "text",
    text: "ssh-ed25519 AAAAPUBLIC pochi@ouchi-pochi",
  });
  // 監視開始手順は別ブロックで、解決したユーザー名が反映される
  const guide = reports[0].blocks[2];
  assert.equal(guide.type, "text");
  assert.match(guide.text, /sudo useradd -m -s \/bin\/sh monitor/);
  assert.match(guide.text, /\/home\/monitor\/\.ssh\/authorized_keys/);
  assert.match(guide.text, /chmod 700 \/home\/monitor\/\.ssh/);
  assert.match(guide.text, /chmod 600 \/home\/monitor\/\.ssh\/authorized_keys/);
  assert.match(guide.text, /管理インターフェース/);
  assert.match(guide.text, /ステータス監視/);
  // 手順ブロックに公開鍵そのものは混ぜない（鍵は単体ブロックでコピー）
  assert.doesNotMatch(guide.text, /AAAAPUBLIC/);
  // 秘密鍵らしきものはどこにも入らない
  assert.doesNotMatch(JSON.stringify(reports[0]), /PRIVATE|id_ed25519(?!-)/);
});

