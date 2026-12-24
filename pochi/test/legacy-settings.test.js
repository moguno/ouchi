import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  archiveLegacySettings,
  loadLegacySettings,
  parseLegacySettings,
} from "../src/legacy-settings.js";

// 旧 settings.yaml の一度だけの読み取り移行（2026-12-22）。
// 明示された値だけを拾い、未知・不正は捨てる。

test("parseLegacySettings: 明示値だけを拾う", () => {
  const legacy = parseLegacySettings(
    [
      "# pochi settings",
      "sshUser: monitor",
      "networkDiscovery: off",
      "CPU: on, 80, 90",
      "Memory: on",
      "Fans: off",
      "OS: off",
      "Temp: on, 70, 80",
    ].join("\n"),
  );
  assert.equal(legacy.sshUser, "monitor");
  assert.equal(legacy.networkDiscovery, false);
  assert.deepEqual(legacy.disabledItems, ["Fans", "OS"]);
  assert.deepEqual(legacy.thresholds, {
    CPU: { warn: 80, err: 90 },
    Temp: { warn: 70, err: 80 },
  });
});

test("parseLegacySettings: 旧形式のカテゴリー・important トークンを読み捨てる", () => {
  const legacy = parseLegacySettings(
    [
      "CPU: on, status, important, 80, 90",
      "OS: on, identity, normal",
      "Hostname: off, spec",
      "Fans: off, normal",
    ].join("\n"),
  );
  assert.deepEqual(legacy.disabledItems, ["Hostname", "Fans"]);
  assert.deepEqual(legacy.thresholds, { CPU: { warn: 80, err: 90 } });
});

test("parseLegacySettings: 未知の行・不正値は捨て、書かれていないものは空", () => {
  const legacy = parseLegacySettings(
    [
      "sshUser: Bad User!",
      "networkDiscovery: maybe",
      "NoSuchItem: off",
      "CPU: sometimes",
      "Memory: on, 95, 85",
      "garbage line",
      "",
    ].join("\n"),
  );
  assert.equal(legacy.sshUser, null);
  assert.equal(legacy.networkDiscovery, null);
  assert.deepEqual(legacy.disabledItems, []);
  assert.deepEqual(legacy.thresholds, {});
  assert.deepEqual(parseLegacySettings(""), {
    sshUser: null,
    networkDiscovery: null,
    disabledItems: [],
    thresholds: {},
  });
});

test("loadLegacySettings / archiveLegacySettings: 読んで退避する", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "pochi-legacy-"));
  // 無ければ null
  assert.equal(await loadLegacySettings(dir), null);
  await writeFile(path.join(dir, "settings.yaml"), "sshUser: monitor\n");
  const legacy = await loadLegacySettings(dir);
  assert.equal(legacy.sshUser, "monitor");
  const archived = await archiveLegacySettings(dir);
  assert.equal(archived, path.join(dir, "settings.yaml.migrated"));
  // 中身は残り、元の場所からは消える
  assert.equal(await readFile(archived, "utf8"), "sshUser: monitor\n");
  assert.equal(await loadLegacySettings(dir), null);
});
