import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  SETTING_ITEMS,
  defaultSettings,
  enabledItemNames,
  serializeSettings,
  parseSettingsYaml,
  validateSettingsInput,
  validateThreshold,
  validateSshUser,
  loadSettings,
  saveSettings,
} from "../src/settings.js";

test("defaultSettings: 全項目オン、グループは固定、項目は送るかどうかだけを持つ", () => {
  const settings = defaultSettings({
    percent: { warn: 80, err: 90 },
    temp: { warn: 70, err: 80 },
  });
  assert.equal(Object.keys(settings.items).length, SETTING_ITEMS.length);
  for (const item of Object.values(settings.items)) {
    assert.equal(item.enabled, true);
  }
  // 項目は送るかどうかだけ（表示としきい値は ouchi 側へ移行済み）
  assert.deepEqual(settings.items.CPU, { enabled: true });
  assert.deepEqual(settings.items.Fans, { enabled: true });
  assert.deepEqual(settings.items.NIC, { enabled: true });
  assert.equal(settings.thresholds.NIC, undefined);
  assert.equal(settings.thresholds.IOWait, undefined);
  assert.equal(settings.thresholds["Top CPU"], undefined);
  assert.equal(settings.thresholds["Top Memory"], undefined);
  assert.deepEqual(settings.items["TCP ports"], { enabled: true });
  assert.deepEqual(settings.items["UDP ports"], { enabled: true });
  assert.equal(settings.thresholds["TCP ports"], undefined);
  assert.equal(settings.thresholds["UDP ports"], undefined);
  // スペック項目も同じ形（Machine / Hostname もスペック）
  assert.deepEqual(settings.items.OS, { enabled: true });
  assert.deepEqual(settings.items.Storage, { enabled: true });
  assert.deepEqual(settings.items.Machine, { enabled: true });
  assert.deepEqual(settings.items.Hostname, { enabled: true });
  assert.deepEqual(settings.thresholds.CPU, { warn: 80, err: 90 });
  assert.deepEqual(settings.thresholds.Memory, { warn: 80, err: 90 });
  assert.deepEqual(settings.thresholds.Swap, { warn: 80, err: 90 });
  assert.deepEqual(settings.thresholds.Disks, { warn: 80, err: 90 });
  assert.deepEqual(settings.thresholds.Temp, { warn: 70, err: 80 });
  assert.equal(settings.thresholds.Fans, undefined);
});

test("SETTING_ITEMS: グループはステータス13項目・スペック10項目で、Machine / Hostname はスペック", () => {
  const byGroup = (group) => SETTING_ITEMS.filter((item) => item.group === group).map((i) => i.name);
  assert.deepEqual(byGroup("status"), [
    "CPU",
    "Memory",
    "Swap",
    "Disks",
    "Temp",
    "Fans",
    "NIC",
    "IOWait",
    "Top CPU",
    "Top Memory",
    "TCP ports",
    "UDP ports",
    "Package updates",
  ]);
  assert.deepEqual(byGroup("spec"), [
    "OS",
    "Kernel",
    "CPU model",
    "Cores",
    "Threads",
    "Board",
    "USB",
    "Storage",
    "Machine",
    "Hostname",
  ]);
});

test("defaultSettings: 不正な環境変数由来の値は 85 / 95 に倒す", () => {
  const settings = defaultSettings({
    percent: { warn: 95, err: 85 },
    temp: { warn: "x", err: null },
  });
  assert.deepEqual(settings.thresholds.CPU, { warn: 85, err: 95 });
  assert.deepEqual(settings.thresholds.Temp, { warn: 85, err: 95 });
  assert.deepEqual(defaultSettings().thresholds.CPU, { warn: 85, err: 95 });
});

test("defaultSettings: sshUser は環境変数由来の値を初期値にし、不正なら ouchi に倒す", () => {
  assert.equal(defaultSettings().sshUser, "ouchi");
  assert.equal(defaultSettings({ sshUser: "monitor" }).sshUser, "monitor");
  assert.equal(defaultSettings({ sshUser: "Bad Name" }).sshUser, "ouchi");
  assert.equal(defaultSettings({ sshUser: "" }).sshUser, "ouchi");
  assert.equal(defaultSettings({ sshUser: 42 }).sshUser, "ouchi");
});

test("validateSshUser: 妥当な形式だけを通す", () => {
  assert.equal(validateSshUser("ouchi"), "ouchi");
  assert.equal(validateSshUser("a"), "a");
  assert.equal(validateSshUser("user-name_2"), "user-name_2");
  assert.equal(validateSshUser("a".repeat(32)), "a".repeat(32));
  assert.throws(() => validateSshUser(""), /入力してください/);
  assert.throws(() => validateSshUser(null), /入力してください/);
  assert.throws(() => validateSshUser(42), /入力してください/);
  assert.throws(() => validateSshUser("1user"), /SSH ユーザー名/);
  assert.throws(() => validateSshUser("User"), /SSH ユーザー名/);
  assert.throws(() => validateSshUser("user name"), /SSH ユーザー名/);
  assert.throws(() => validateSshUser("user.name"), /SSH ユーザー名/);
  assert.throws(() => validateSshUser("a".repeat(33)), /SSH ユーザー名/);
});

test("serializeSettings → parseSettingsYaml で往復する", () => {
  const defaults = defaultSettings();
  const settings = defaultSettings();
  settings.sshUser = "monitor";
  settings.items.CPU.enabled = false;
  settings.items.Hostname.enabled = false;
  settings.thresholds.Temp = { warn: 80, err: 90 };
  const parsed = parseSettingsYaml(serializeSettings(settings), defaults);
  assert.deepEqual(parsed, settings);
});

test("serializeSettings: 項目は on/off、警報項目だけしきい値を併記する", () => {
  const text = serializeSettings(defaultSettings());
  assert.match(text, /^CPU: on, 85, 95$/m);
  assert.match(text, /^Temp: on, 85, 95$/m);
  assert.match(text, /^Fans: on$/m);
  assert.match(text, /^NIC: on$/m);
  assert.match(text, /^IOWait: on$/m);
  assert.match(text, /^TCP ports: on$/m);
  assert.match(text, /^UDP ports: on$/m);
  assert.match(text, /^OS: on$/m);
  assert.match(text, /^Machine: on$/m);
  assert.match(text, /^Hostname: on$/m);
});

test("parseSettingsYaml: 旧形式（カテゴリー付き）を吸収する。カテゴリーは捨て、しきい値と SSH ユーザー名は引き継ぐ", () => {
  const defaults = defaultSettings();
  const legacy = [
    "sshUser: monitor",
    "CPU: off, spec, 80, 90",
    "Temp: on, identity, 70, 80",
    "Fans: off, status",
    "Hostname: off, status",
    "Machine: on, identity",
  ].join("\n");
  const parsed = parseSettingsYaml(legacy, defaults);
  // sshUser と有効/無効、しきい値は引き継がれる
  assert.equal(parsed.sshUser, "monitor");
  assert.equal(parsed.items.CPU.enabled, false);
  assert.deepEqual(parsed.thresholds.CPU, { warn: 80, err: 90 });
  assert.deepEqual(parsed.thresholds.Temp, { warn: 70, err: 80 });
  assert.equal(parsed.items.Fans.enabled, false);
  // カテゴリーは捨てられる
  assert.deepEqual(parsed.items.Hostname, { enabled: false });
  assert.deepEqual(parsed.items.Machine, { enabled: true });
  // NIC 行の無い旧ファイルでも、NIC は既定（送る）で補われる
  assert.deepEqual(parsed.items.NIC, { enabled: true });
  // ポート行の無い旧ファイルでも、既定（送る）で補われる
  assert.deepEqual(parsed.items["TCP ports"], { enabled: true });
  assert.deepEqual(parsed.items["UDP ports"], { enabled: true });
});

test("parseSettingsYaml: sshUser 行が無ければ既定の sshUser を保ち、不正な行は例外にする", () => {
  const defaults = defaultSettings({ sshUser: "monitor" });
  // 旧形式（sshUser 行なし）でも既定のユーザー名が保たれる
  const parsed = parseSettingsYaml("CPU: off\n", defaults);
  assert.equal(parsed.sshUser, "monitor");
  assert.equal(parseSettingsYaml("sshUser: admin\n", defaults).sshUser, "admin");
  assert.throws(() => parseSettingsYaml("sshUser: 1bad\n", defaults), /SSH ユーザー名/);
  assert.throws(() => parseSettingsYaml("sshUser: \n", defaults), /入力してください/);
  assert.throws(() => parseSettingsYaml("sshUser: a\nsshUser: b\n", defaults), /重複/);
});

test("parseSettingsYaml: 書かれていない項目は既定値で補い、旧 important トークンは読み捨てる", () => {
  const defaults = defaultSettings();
  const parsed = parseSettingsYaml("CPU: off, normal, 80, 90\nFans: on, important\n", defaults);
  assert.deepEqual(parsed.items.CPU, { enabled: false });
  assert.deepEqual(parsed.items.Fans, { enabled: true });
  assert.equal(parsed.items.Memory.enabled, true);
  // しきい値は種として読み取られる
  assert.deepEqual(parsed.thresholds.CPU, { warn: 80, err: 90 });
});

test("parseSettingsYaml: 廃止した Updates / Reboot / Package cache は読み捨てる", () => {
  const defaults = defaultSettings();
  const parsed = parseSettingsYaml(
    "Updates: off\nReboot: off\nPackage cache: off\nCPU: off\n",
    defaults,
  );
  // 統合先の Package updates は既定（オン）のまま
  assert.deepEqual(parsed.items["Package updates"], { enabled: true });
  assert.equal(parsed.items.Updates, undefined);
  assert.equal(parsed.items.Reboot, undefined);
  assert.equal(parsed.items["Package cache"], undefined);
  assert.deepEqual(parsed.items.CPU, { enabled: false });
});

test("parseSettingsYaml: しきい値の無い行は既定のしきい値を保つ", () => {
  const defaults = defaultSettings({ percent: { warn: 80, err: 90 } });
  const parsed = parseSettingsYaml("CPU: on, important\n", defaults);
  assert.deepEqual(parsed.items.CPU, { enabled: true });
  assert.deepEqual(parsed.thresholds.CPU, { warn: 80, err: 90 });
});

test("parseSettingsYaml: 解釈できない内容は例外にする", () => {
  const defaults = defaultSettings();
  assert.throws(() => parseSettingsYaml("Unknown: on, status\n", defaults), /解釈できません/);
  assert.throws(() => parseSettingsYaml("CPU: on, bogus\n", defaults), /書式/);
  assert.throws(() => parseSettingsYaml("CPU: on, important, 95, 85\n", defaults), /warning < err/);
  assert.throws(() => parseSettingsYaml("CPU: on\nCPU: off\n", defaults), /重複/);
  assert.throws(() => parseSettingsYaml("Fans: on, normal, 1, 2\n", defaults), /書式/);
  assert.throws(() => parseSettingsYaml("CPU: maybe, important\n", defaults), /有効\/無効/);
});

test("validateThreshold: 範囲と大小関係を見る", () => {
  assert.deepEqual(validateThreshold("percent", 80, 90), { warn: 80, err: 90 });
  assert.throws(() => validateThreshold("percent", 0, 101), /範囲/);
  assert.throws(() => validateThreshold("percent", 90, 90), /warning < err/);
  assert.throws(() => validateThreshold("temp", Number.NaN, 90), /数値/);
  assert.deepEqual(validateThreshold("temp", -10, 100), { warn: -10, err: 100 });
});

test("validateSettingsInput: 正しい入力を正規化し、欠けた項目は既定値で補う。important / thresholds は読み捨てる", () => {
  const defaults = defaultSettings();
  const settings = validateSettingsInput(
    {
      items: { CPU: { enabled: false, important: false }, Fans: { important: true } },
      thresholds: { Temp: { warn: 80, err: 90 } },
    },
    defaults,
  );
  assert.deepEqual(settings.items.CPU, { enabled: false });
  assert.deepEqual(settings.items.Fans, { enabled: true });
  assert.deepEqual(settings.items.Memory, { enabled: true });
  assert.deepEqual(settings.items.Hostname, { enabled: true });
  // しきい値は入力では変わらない（現在値の保持は呼び出し側）
  assert.deepEqual(settings.thresholds.Temp, { warn: 85, err: 95 });
  assert.deepEqual(settings.thresholds.CPU, { warn: 85, err: 95 });
});

test("validateSettingsInput: 不正な入力は例外にする", () => {
  const defaults = defaultSettings();
  assert.throws(() => validateSettingsInput(null, defaults), /形式/);
  assert.throws(() => validateSettingsInput({ items: { Nope: { enabled: true } } }, defaults), /未知の項目/);
  assert.throws(
    () => validateSettingsInput({ items: { CPU: { enabled: "yes" } } }, defaults),
    /真偽値/,
  );
});

test("validateSettingsInput: sshUser を検証して取り込む", () => {
  const defaults = defaultSettings();
  assert.equal(validateSettingsInput({ sshUser: "monitor" }, defaults).sshUser, "monitor");
  // 欠けていれば既定値のまま
  assert.equal(validateSettingsInput({}, defaults).sshUser, "ouchi");
  assert.equal(
    validateSettingsInput({}, defaultSettings({ sshUser: "envuser" })).sshUser,
    "envuser",
  );
  // 空欄は「既定に戻す」ではなく不正として弾く
  assert.throws(() => validateSettingsInput({ sshUser: "" }, defaults), /入力してください/);
  assert.throws(() => validateSettingsInput({ sshUser: "Bad Name" }, defaults), /SSH ユーザー名/);
  assert.throws(() => validateSettingsInput({ sshUser: 42 }, defaults), /入力してください/);
});

test("enabledItemNames: 有効な項目だけを返す", () => {
  const settings = defaultSettings();
  settings.items.USB.enabled = false;
  const names = enabledItemNames(settings);
  assert.equal(names.has("USB"), false);
  assert.equal(names.has("CPU"), true);
  assert.equal(names.size, SETTING_ITEMS.length - 1);
});

test("loadSettings: ファイルが無ければ既定値（エラーなし）", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "pochi-settings-"));
  const defaults = defaultSettings();
  const { settings, source, error } = await loadSettings(dir, defaults);
  assert.equal(source, "default");
  assert.equal(error, null);
  assert.deepEqual(settings, defaults);
});

test("saveSettings → loadSettings で往復する", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "pochi-settings-"));
  const defaults = defaultSettings();
  const settings = defaultSettings();
  settings.sshUser = "monitor";
  settings.items.Disks.enabled = false;
  settings.thresholds.Disks = { warn: 70, err: 80 };
  await saveSettings(dir, settings);
  const loaded = await loadSettings(dir, defaults);
  assert.equal(loaded.source, "file");
  assert.equal(loaded.error, null);
  assert.deepEqual(loaded.settings, settings);
});

test("loadSettings: 旧形式のファイルも新形式へ吸収して読める", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "pochi-settings-"));
  await writeFile(
    path.join(dir, "settings.yaml"),
    [
      "sshUser: monitor",
      "CPU: off, status, 80, 90",
      "Machine: off, identity",
      "Hostname: on, identity",
      "",
    ].join("\n"),
    "utf8",
  );
  const defaults = defaultSettings();
  const { settings, source, error } = await loadSettings(dir, defaults);
  assert.equal(source, "file");
  assert.equal(error, null);
  assert.equal(settings.sshUser, "monitor");
  assert.deepEqual(settings.items.CPU, { enabled: false });
  assert.deepEqual(settings.thresholds.CPU, { warn: 80, err: 90 });
  assert.deepEqual(settings.items.Machine, { enabled: false });
  assert.deepEqual(settings.items.Hostname, { enabled: true });
});

test("loadSettings: 壊れたファイルは既定値＋エラーに倒す", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "pochi-settings-"));
  await writeFile(path.join(dir, "settings.yaml"), "CPU: on, bogus\n", "utf8");
  const defaults = defaultSettings();
  const { settings, source, error } = await loadSettings(dir, defaults);
  assert.equal(source, "default");
  assert.ok(error instanceof Error);
  assert.deepEqual(settings, defaults);
});

test("networkDiscovery: 既定オン、環境変数由来の初期値、yaml 往復、入力検証", () => {
  assert.equal(defaultSettings().networkDiscovery, true);
  assert.equal(defaultSettings({ networkDiscovery: false }).networkDiscovery, false);
  assert.equal(defaultSettings({ networkDiscovery: "off" }).networkDiscovery, true);

  const settings = defaultSettings();
  settings.networkDiscovery = false;
  const text = serializeSettings(settings);
  assert.match(text, /^networkDiscovery: off$/m);
  assert.equal(parseSettingsYaml(text, defaultSettings()).networkDiscovery, false);
  // 行の無い旧ファイルでは既定（オン）のまま
  assert.equal(parseSettingsYaml("CPU: off\n", defaultSettings()).networkDiscovery, true);
  assert.throws(
    () => parseSettingsYaml("networkDiscovery: maybe\n", defaultSettings()),
    /有効\/無効/,
  );
  assert.throws(
    () => parseSettingsYaml("networkDiscovery: on\nnetworkDiscovery: off\n", defaultSettings()),
    /重複/,
  );

  assert.equal(
    validateSettingsInput({ networkDiscovery: false }, defaultSettings()).networkDiscovery,
    false,
  );
  assert.throws(
    () => validateSettingsInput({ networkDiscovery: "off" }, defaultSettings()),
    /真偽値/,
  );
});
