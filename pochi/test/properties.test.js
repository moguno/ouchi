import { test } from "node:test";
import assert from "node:assert/strict";
import {
  itemSlug,
  buildPropertySchema,
  hiddenItemNames,
  resolveSshUser,
  resolveDeviceSshUser,
  resolveThresholds,
  resolveSshTimeoutMs,
  thresholdSeedEntries,
  thresholdSeedDiff,
} from "../src/properties.js";

const SEED = {
  CPU: { warn: 80, err: 90 },
  Memory: { warn: 80, err: 90 },
  Swap: { warn: 80, err: 90 },
  Disks: { warn: 80, err: 90 },
  Temp: { warn: 70, err: 80 },
};

test("itemSlug: ouchi 側の正規化規則（小文字化、英数字以外→-、連続圧縮、前後除去）", () => {
  assert.equal(itemSlug("CPU"), "cpu");
  assert.equal(itemSlug("Top CPU"), "top-cpu");
  assert.equal(itemSlug("Top Memory"), "top-memory");
  assert.equal(itemSlug("Package id 0"), "package-id-0");
  assert.equal(itemSlug("  --A__B--  "), "a-b");
});

test("buildPropertySchema: projects はSSHユーザー名と表示3値、devices はファイル指定としきい値、networks は巡回有効化", () => {
  const schema = buildPropertySchema();
  // 先頭は SSH ユーザー名（string、既定 ouchi）
  assert.deepEqual(schema.projects[0], {
    name: "ssh.user",
    displayName: "SSHユーザー名",
    type: "string",
    default: "ouchi",
    placeholder: "ouchi",
  });
  // 環境変数 POCHI_SSH_USER 由来の初期値が既定・placeholder に入る
  const custom = buildPropertySchema({ sshUserDefault: "monitor" });
  assert.equal(custom.projects[0].default, "monitor");
  assert.equal(custom.projects[0].placeholder, "monitor");
  // ステータス13項目＋スペック10項目ぶんの display.*
  // （map / array 項目も全体で1つ）
  assert.deepEqual(
    schema.projects.slice(1).map((d) => d.name),
    [
      "display.cpu",
      "display.memory",
      "display.swap",
      "display.disks",
      "display.temp",
      "display.fans",
      "display.nic",
      "display.iowait",
      "display.top-cpu",
      "display.top-memory",
      "display.tcp-ports",
      "display.udp-ports",
      "display.package-updates",
      "display.os",
      "display.kernel",
      "display.cpu-model",
      "display.cores",
      "display.threads",
      "display.board",
      "display.usb",
      "display.storage",
      "display.machine",
      "display.hostname",
    ],
  );
  // networks は巡回の有効化1件（boolean、既定オフ）
  assert.deepEqual(schema.networks, [
    {
      name: "discovery",
      displayName: "ネットワーク巡回",
      type: "boolean",
      default: false,
    },
  ]);
  // 宣言件数の上限（対象ごと32・全体64）に収まる
  assert.ok(schema.projects.length <= 32);
  assert.ok(schema.devices.length <= 32);
  assert.ok(schema.networks.length <= 32);
  assert.ok(
    schema.projects.length + schema.devices.length + schema.networks.length <= 64,
  );
  for (const declaration of schema.projects.slice(1)) {
    assert.equal(declaration.type, "select");
    assert.deepEqual(declaration.options, [
      { value: "important", displayName: "重要" },
      { value: "normal", displayName: "通常" },
      { value: "hidden", displayName: "なし" },
    ]);
  }
  // default はステータス項目の重要既定を写し、スペック項目は
  // 全て normal（宣言だけで現行表示が変わらない）
  const defaults = Object.fromEntries(
    schema.projects.slice(1).map((d) => [d.name, d.default]),
  );
  assert.deepEqual(defaults, {
    "display.cpu": "important",
    "display.memory": "important",
    "display.swap": "normal",
    "display.disks": "important",
    "display.temp": "important",
    "display.fans": "normal",
    "display.nic": "normal",
    "display.iowait": "normal",
    "display.top-cpu": "normal",
    "display.top-memory": "normal",
    "display.tcp-ports": "normal",
    "display.udp-ports": "normal",
    "display.package-updates": "normal",
    "display.os": "normal",
    "display.kernel": "normal",
    "display.cpu-model": "normal",
    "display.cores": "normal",
    "display.threads": "normal",
    "display.board": "normal",
    "display.usb": "normal",
    "display.storage": "normal",
    "display.machine": "normal",
    "display.hostname": "normal",
  });
  // devices は既存の log.files / file.files を維持し、警報5項目の
  // threshold.*.warning / .err が続く
  assert.deepEqual(
    schema.devices.map((d) => d.name),
    [
      "log.files",
      "file.files",
      "threshold.cpu.warning",
      "threshold.cpu.err",
      "threshold.memory.warning",
      "threshold.memory.err",
      "threshold.swap.warning",
      "threshold.swap.err",
      "threshold.disks.warning",
      "threshold.disks.err",
      "threshold.temp.warning",
      "threshold.temp.err",
      "ssh.user",
      "ssh.timeout",
    ],
  );
  // SSH ユーザー名のデバイス上書きは string、既定なし
  // （未設定時はプロジェクト設定へフォールバック）
  const deviceSshUser = schema.devices.at(-2);
  assert.equal(deviceSshUser.name, "ssh.user");
  assert.equal(deviceSshUser.type, "string");
  assert.equal(deviceSshUser.displayName, "SSHユーザー名");
  assert.equal(deviceSshUser.default, undefined);
  // SSH タイムアウトはデバイス単位の number、既定20秒
  const sshTimeout = schema.devices.at(-1);
  assert.equal(sshTimeout.type, "number");
  assert.equal(sshTimeout.default, 20);
  assert.equal(sshTimeout.displayName, "SSHタイムアウト（秒）");
  for (const declaration of schema.devices.slice(2, -2)) {
    assert.equal(declaration.type, "number");
    assert.equal(declaration.default, declaration.name.endsWith(".warning") ? 85 : 95);
  }
});

test("resolveThresholds: 指示層がプラグイン層（種）に優先する", () => {
  const entity = {
    pluginProperties: {
      "pochi.threshold.cpu.warning": "80",
      "pochi.threshold.cpu.err": "90",
    },
    instructionProperties: {
      "pochi.threshold.cpu.warning": "60",
      "pochi.threshold.temp.warning": "75",
      "pochi.threshold.temp.err": "85",
    },
  };
  const resolved = resolveThresholds(entity, SEED);
  // warning は指示層、err はプラグイン層の種
  assert.deepEqual(resolved.CPU, { warn: 60, err: 90 });
  assert.deepEqual(resolved.Temp, { warn: 75, err: 85 });
  // 書かれていない項目は種の値
  assert.deepEqual(resolved.Memory, { warn: 80, err: 90 });
});

test("resolveThresholds: レジストリに無ければ種、それも無ければスキーマ default", () => {
  assert.deepEqual(resolveThresholds({}, SEED).CPU, { warn: 80, err: 90 });
  assert.deepEqual(resolveThresholds(null, SEED).Temp, { warn: 70, err: 80 });
  assert.deepEqual(resolveThresholds({}, {}).CPU, { warn: 85, err: 95 });
  assert.deepEqual(resolveThresholds(undefined, undefined).Temp, {
    warn: 85,
    err: 95,
  });
});

test("resolveThresholds: 不正値は項目全体を種に倒す（報告は落とさない）", () => {
  const entity = {
    instructionProperties: {
      "pochi.threshold.cpu.warning": "abc", // 数値でない
      "pochi.threshold.memory.warning": "95", // err（種90）と逆転
      "pochi.threshold.disks.err": "101", // % の範囲外
      "pochi.threshold.temp.warning": "", // 空
    },
    pluginProperties: {},
  };
  const resolved = resolveThresholds(entity, SEED);
  assert.deepEqual(resolved.CPU, { warn: 80, err: 90 });
  assert.deepEqual(resolved.Memory, { warn: 80, err: 90 });
  assert.deepEqual(resolved.Disks, { warn: 80, err: 90 });
  assert.deepEqual(resolved.Temp, { warn: 70, err: 80 });
});

test("resolveThresholds: 片側だけの指示はもう片側を種で補う", () => {
  const entity = {
    instructionProperties: { "pochi.threshold.cpu.err": "99" },
    pluginProperties: {},
  };
  assert.deepEqual(resolveThresholds(entity, SEED).CPU, { warn: 80, err: 99 });
});

test("thresholdSeedEntries / thresholdSeedDiff: キーが無い場合だけ書く", () => {
  const entries = thresholdSeedEntries(SEED);
  assert.equal(entries.length, 10);
  assert.deepEqual(entries[0], {
    key: "pochi.threshold.cpu.warning",
    value: "80",
  });
  // プラグイン層が空なら全部書く
  assert.equal(thresholdSeedDiff({}, SEED).length, 10);
  assert.equal(thresholdSeedDiff(null, SEED).length, 10);
  // 既にあるキーは値が違っても書かない（種の元が変わっても
  // 既存値を巻き戻さない）。指示層の値は見ない
  const entity = {
    pluginProperties: {
      "pochi.threshold.cpu.warning": "80",
      "pochi.threshold.cpu.err": "91",
    },
    instructionProperties: { "pochi.threshold.cpu.warning": "60" },
  };
  const diff = thresholdSeedDiff(entity, SEED);
  assert.equal(diff.length, 8);
  assert.equal(
    diff.some((entry) => entry.key.startsWith("pochi.threshold.cpu.")),
    false,
  );
  // 全部あれば書かない
  const full = {
    pluginProperties: Object.fromEntries(
      entries.map((entry) => [entry.key, entry.value]),
    ),
  };
  assert.deepEqual(thresholdSeedDiff(full, SEED), []);
});

test("hiddenItemNames: hidden の項目はステータス／スペック問わず抑制対象", () => {
  const project = {
    instructionProperties: {
      "pochi.display.os": "hidden",
      "pochi.display.cpu-model": "hidden",
      "pochi.display.kernel": "important",
      "pochi.display.hostname": "normal",
      // ステータス項目も hidden なら収集自体を省く（2026-12-22 一本化）
      "pochi.display.cpu": "hidden",
      "pochi.display.top-cpu": "hidden",
      // 不正値は送る側に倒す
      "pochi.display.board": "sometimes",
      "pochi.display.usb": "",
    },
  };
  assert.deepEqual(
    [...hiddenItemNames(project)].sort(),
    ["CPU", "CPU model", "OS", "Top CPU"],
  );
  // プラグイン層（旧 settings.yaml の移行値）も効く。指示層が優先
  const migrated = {
    pluginProperties: { "pochi.display.fans": "hidden" },
    instructionProperties: { "pochi.display.fans": "normal" },
  };
  assert.deepEqual([...hiddenItemNames(migrated)], []);
  const migratedOnly = {
    pluginProperties: { "pochi.display.fans": "hidden" },
  };
  assert.deepEqual([...hiddenItemNames(migratedOnly)], ["Fans"]);
  // 未設定・空・エンティティ無しは全て送る
  assert.deepEqual([...hiddenItemNames({})], []);
  assert.deepEqual([...hiddenItemNames(null)], []);
  assert.deepEqual([...hiddenItemNames(undefined)], []);
});

test("resolveSshUser: 指示層＞プラグイン層＞フォールバック＞ouchi、不正値は倒す", () => {
  assert.equal(
    resolveSshUser(
      {
        instructionProperties: { "pochi.ssh.user": "alice" },
        pluginProperties: { "pochi.ssh.user": "bob" },
      },
      "carol",
    ),
    "alice",
  );
  assert.equal(
    resolveSshUser({ pluginProperties: { "pochi.ssh.user": "bob" } }, "carol"),
    "bob",
  );
  assert.equal(resolveSshUser({}, "carol"), "carol");
  assert.equal(resolveSshUser(null, undefined), "ouchi");
  assert.equal(resolveSshUser({}, "Bad User!"), "ouchi");
  // 不正な有効値（指示層が勝つ）はフォールバックへ倒す
  // （収集は止めない。プラグイン層の移行値には戻らない）
  assert.equal(
    resolveSshUser(
      {
        instructionProperties: { "pochi.ssh.user": "Bad User!" },
        pluginProperties: { "pochi.ssh.user": "bob" },
      },
      "carol",
    ),
    "carol",
  );
  // 前後の空白は取り除く
  assert.equal(
    resolveSshUser(
      { instructionProperties: { "pochi.ssh.user": " alice " } },
      "carol",
    ),
    "alice",
  );
});

test("resolveDeviceSshUser: デバイス上書き＞プロジェクト設定、未設定・空・不正はプロジェクトへ倒す", () => {
  assert.equal(
    resolveDeviceSshUser(
      { instructionProperties: { "pochi.ssh.user": "pi" } },
      "monitor",
    ),
    "pi",
  );
  assert.equal(resolveDeviceSshUser({}, "monitor"), "monitor");
  assert.equal(resolveDeviceSshUser(null, "monitor"), "monitor");
  assert.equal(
    resolveDeviceSshUser(
      { instructionProperties: { "pochi.ssh.user": "  " } },
      "monitor",
    ),
    "monitor",
  );
  assert.equal(
    resolveDeviceSshUser(
      { instructionProperties: { "pochi.ssh.user": "Bad User!" } },
      "monitor",
    ),
    "monitor",
  );
});

test("hiddenItemNames: 指示層がプラグイン層に優先する", () => {
  const project = {
    pluginProperties: { "pochi.display.os": "hidden" },
    instructionProperties: { "pochi.display.os": "normal" },
  };
  assert.deepEqual([...hiddenItemNames(project)], []);
});

test("resolveSshTimeoutMs: 指示層の値を使い、指示層がプラグイン層に優先する", () => {
  assert.equal(
    resolveSshTimeoutMs({
      instructionProperties: { "pochi.ssh.timeout": "45" },
      pluginProperties: { "pochi.ssh.timeout": "30" },
    }),
    45000,
  );
  // プラグイン層だけでも読める
  assert.equal(
    resolveSshTimeoutMs({ pluginProperties: { "pochi.ssh.timeout": "5" } }),
    5000,
  );
  // 小数もミリ秒へ換算する
  assert.equal(
    resolveSshTimeoutMs({ instructionProperties: { "pochi.ssh.timeout": "2.5" } }),
    2500,
  );
  // 範囲の端は有効
  assert.equal(
    resolveSshTimeoutMs({ instructionProperties: { "pochi.ssh.timeout": "1" } }),
    1000,
  );
  assert.equal(
    resolveSshTimeoutMs({ instructionProperties: { "pochi.ssh.timeout": "300" } }),
    300000,
  );
});

test("resolveSshTimeoutMs: 未設定・不正値・範囲外は既定20秒に倒す", () => {
  assert.equal(resolveSshTimeoutMs({}), 20000);
  assert.equal(resolveSshTimeoutMs(null), 20000);
  assert.equal(resolveSshTimeoutMs(undefined), 20000);
  for (const value of ["abc", "", "0", "-5", "301", "10000"]) {
    assert.equal(
      resolveSshTimeoutMs({ instructionProperties: { "pochi.ssh.timeout": value } }),
      20000,
      `value=${value}`,
    );
  }
});
