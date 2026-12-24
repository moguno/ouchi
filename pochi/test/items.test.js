import { test } from "node:test";
import assert from "node:assert/strict";
import {
  COLLECTION_ITEMS,
  DEFAULT_SSH_USER,
  sanitizeSshUser,
  validateSshUser,
  validateThreshold,
} from "../src/items.js";

test("COLLECTION_ITEMS: ステータス13項目＋スペック10項目、名前は一意", () => {
  assert.equal(COLLECTION_ITEMS.length, 23);
  assert.equal(
    COLLECTION_ITEMS.filter((item) => item.group === "status").length,
    13,
  );
  assert.equal(
    COLLECTION_ITEMS.filter((item) => item.group === "spec").length,
    10,
  );
  const names = COLLECTION_ITEMS.map((item) => item.name);
  assert.equal(new Set(names).size, names.length);
  // 警報しきい値を持つのは5項目
  assert.deepEqual(
    COLLECTION_ITEMS.filter((item) => item.threshold).map((item) => item.name),
    ["CPU", "Memory", "Swap", "Disks", "Temp"],
  );
});

test("validateSshUser / sanitizeSshUser: 英小文字始まりの32文字まで", () => {
  assert.equal(DEFAULT_SSH_USER, "ouchi");
  assert.equal(validateSshUser("ouchi"), "ouchi");
  assert.equal(validateSshUser("monitor-1_x"), "monitor-1_x");
  assert.equal(sanitizeSshUser("a".repeat(32)), "a".repeat(32));
  for (const bad of ["", "Ouchi", "1user", "user name", "user@host", "a".repeat(33), null, 42]) {
    assert.throws(() => validateSshUser(bad));
    assert.equal(sanitizeSshUser(bad), null);
  }
});

test("validateThreshold: 範囲と warning < err を検証する", () => {
  assert.deepEqual(validateThreshold("percent", 85, 95), { warn: 85, err: 95 });
  assert.deepEqual(validateThreshold("temp", 70, 80), { warn: 70, err: 80 });
  assert.throws(() => validateThreshold("percent", 95, 85));
  assert.throws(() => validateThreshold("percent", 85, 85));
  assert.throws(() => validateThreshold("percent", -1, 50));
  assert.throws(() => validateThreshold("percent", 50, 101));
  assert.throws(() => validateThreshold("temp", 50, 201));
  assert.throws(() => validateThreshold("percent", "85", 95));
  assert.throws(() => validateThreshold("percent", Number.NaN, 95));
});
