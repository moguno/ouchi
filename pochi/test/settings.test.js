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

test("defaultSettings: 全項目オン、グループは固定、重要フラグは CPU / Memory / Disks / Temp がオン", () => {
  const settings = defaultSettings({
    percent: { warn: 80, err: 90 },
    temp: { warn: 70, err: 80 },
  });
  assert.equal(Object.keys(settings.items).length, SETTING_ITEMS.length);
  for (const item of Object.values(settings.items)) {
    assert.equal(item.enabled, true);
  }
  // ステータス項目は重要フラグを持つ（既定は主要4項目だけオン）
  assert.deepEqual(settings.items.CPU, { enabled: true, important: true });
  assert.deepEqual(settings.items.Memory, { enabled: true, important: true });
  assert.deepEqual(settings.items.Disks, { enabled: true, important: true });
  assert.deepEqual(settings.items.Temp, { enabled: true, important: true });
  assert.deepEqual(settings.items.Fans, { enabled: true, important: false });
  assert.deepEqual(settings.items.IOWait, { enabled: true, important: false });
  assert.deepEqual(settings.items["Top CPU"], { enabled: true, important: false });
  assert.deepEqual(settings.items["Top Memory"], { enabled: true, important: false });
  assert.equal(settings.thresholds.IOWait, undefined);
  assert.equal(settings.thresholds["Top CPU"], undefined);
  assert.equal(settings.thresholds["Top Memory"], undefined);
  // スペック項目は重要フラグを持たない（Machine / Hostname もスペック）
  assert.deepEqual(settings.items.OS, { enabled: true });
  assert.deepEqual(settings.items.Storage, { enabled: true });
  assert.deepEqual(settings.items.Machine, { enabled: true });
  assert.deepEqual(settings.items.Hostname, { enabled: true });
  assert.deepEqual(settings.thresholds.CPU, { warn: 80, err: 90 });
  assert.deepEqual(settings.thresholds.Memory, { warn: 80, err: 90 });
  assert.deepEqual(settings.thresholds.Disks, { warn: 80, err: 90 });
  assert.deepEqual(settings.thresholds.Temp, { warn: 70, err: 80 });
  assert.equal(settings.thresholds.Fans, undefined);
});

test("SETTING_ITEMS: グループはステータス8項目・スペック10項目で、Machine / Hostname はスペック", () => {
  const byGroup = (group) => SETTING_ITEMS.filter((item) => item.group === group).map((i) => i.name);
  assert.deepEqual(byGroup("status"), [
    "CPU",
    "Memory",
    "Disks",
    "Temp",
    "Fans",
    "IOWait",
    "Top CPU",
    "Top Memory",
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
  settings.items.CPU.important = false;
  settings.items.Fans.important = true;
  settings.items.Hostname.enabled = false;
  settings.thresholds.Temp = { warn: 80, err: 90 };
  const parsed = parseSettingsYaml(serializeSettings(settings), defaults);
  assert.deepEqual(parsed, settings);
});

test("serializeSettings: 新形式の行で書く（ステータスは important|normal、スペックは on/off のみ）", () => {
  const text = serializeSettings(defaultSettings());
  assert.match(text, /^CPU: on, important, 85, 95$/m);
  assert.match(text, /^Temp: on, important, 85, 95$/m);
  assert.match(text, /^Fans: on, normal$/m);
  assert.match(text, /^IOWait: on, normal$/m);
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
  // カテゴリーは捨てられる: Hostname は status と書かれていても
  // スペック項目の形（重要フラグなし）になり、Machine も同様
  assert.deepEqual(parsed.items.Hostname, { enabled: false });
  assert.deepEqual(parsed.items.Machine, { enabled: true });
  // 重要フラグは書かれていないので項目の既定値で補われる
  assert.equal(parsed.items.CPU.important, true);
  assert.equal(parsed.items.Temp.important, true);
  assert.equal(parsed.items.Fans.important, false);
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

test("parseSettingsYaml: 書かれていない項目は既定値で補う", () => {
  const defaults = defaultSettings();
  const parsed = parseSettingsYaml("CPU: off, normal\n", defaults);
  assert.deepEqual(parsed.items.CPU, { enabled: false, important: false });
  assert.equal(parsed.items.Memory.enabled, true);
  assert.deepEqual(parsed.thresholds.CPU, { warn: 85, err: 95 });
});

test("parseSettingsYaml: しきい値の無い行は既定のしきい値を保つ", () => {
  const defaults = defaultSettings({ percent: { warn: 80, err: 90 } });
  const parsed = parseSettingsYaml("CPU: on, important\n", defaults);
  assert.equal(parsed.items.CPU.important, true);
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
  // スペック項目に重要フラグは書けない
  assert.throws(() => parseSettingsYaml("OS: on, important\n", defaults), /書式/);
});

test("validateThreshold: 範囲と大小関係を見る", () => {
  assert.deepEqual(validateThreshold("percent", 80, 90), { warn: 80, err: 90 });
  assert.throws(() => validateThreshold("percent", 0, 101), /範囲/);
  assert.throws(() => validateThreshold("percent", 90, 90), /warning < err/);
  assert.throws(() => validateThreshold("temp", Number.NaN, 90), /数値/);
  assert.deepEqual(validateThreshold("temp", -10, 100), { warn: -10, err: 100 });
});

test("validateSettingsInput: 正しい入力を正規化し、欠けた項目は既定値で補う", () => {
  const defaults = defaultSettings();
  const settings = validateSettingsInput(
    {
      items: { CPU: { enabled: false, important: false }, Fans: { important: true } },
      thresholds: { Temp: { warn: 80, err: 90 } },
    },
    defaults,
  );
  assert.deepEqual(settings.items.CPU, { enabled: false, important: false });
  assert.deepEqual(settings.items.Fans, { enabled: true, important: true });
  assert.deepEqual(settings.items.Memory, { enabled: true, important: true });
  assert.deepEqual(settings.items.Hostname, { enabled: true });
  assert.deepEqual(settings.thresholds.Temp, { warn: 80, err: 90 });
  assert.deepEqual(settings.thresholds.CPU, { warn: 85, err: 95 });
});

test("validateSettingsInput: 不正な入力は例外にする", () => {
  const defaults = defaultSettings();
  assert.throws(() => validateSettingsInput(null, defaults), /形式/);
  assert.throws(() => validateSettingsInput({ items: { Nope: { enabled: true } } }, defaults), /未知の項目/);
  // スペック項目への重要フラグは弾く
  assert.throws(
    () => validateSettingsInput({ items: { OS: { important: true } } }, defaults),
    /重要フラグはありません/,
  );
  assert.throws(
    () => validateSettingsInput({ items: { CPU: { important: "yes" } } }, defaults),
    /真偽値/,
  );
  assert.throws(
    () => validateSettingsInput({ items: { CPU: { enabled: "yes" } } }, defaults),
    /真偽値/,
  );
  assert.throws(
    () => validateSettingsInput({ thresholds: { CPU: { warn: 95, err: 85 } } }, defaults),
    /warning < err/,
  );
  assert.throws(
    () => validateSettingsInput({ thresholds: { CPU: { warn: 0, err: 101 } } }, defaults),
    /範囲/,
  );
  assert.throws(
    () => validateSettingsInput({ thresholds: { Fans: { warn: 1, err: 2 } } }, defaults),
    /しきい値はありません/,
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
  settings.items.Disks.important = false;
  settings.items.Fans.important = true;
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
  assert.deepEqual(settings.items.CPU, { enabled: false, important: true });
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
