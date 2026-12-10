import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FILE_MAX_BYTES,
  parseFilePaths,
  effectiveRegistryValue,
  filePathsFromRegistry,
  registryFilePaths,
  truncateUtf8,
  fileNameForPath,
  callbackPathFor,
  buildFileDeclarations,
  FileCallbackRegistry,
} from "../src/files.js";

test("parseFilePaths: コロン区切りを解釈し、空要素・空白・重複を整理する", () => {
  assert.deepEqual(parseFilePaths("/var/log/messages:/var/log/auth.log"), [
    "/var/log/messages",
    "/var/log/auth.log",
  ]);
  assert.deepEqual(parseFilePaths("  /a.log :: /b.log :/a.log:  :/c.log "), [
    "/a.log",
    "/b.log",
    "/c.log",
  ]);
  assert.deepEqual(parseFilePaths(""), []);
  assert.deepEqual(parseFilePaths(":::"), []);
  assert.deepEqual(parseFilePaths(undefined), []);
  assert.deepEqual(parseFilePaths(null), []);
  assert.deepEqual(parseFilePaths(42), []);
  assert.deepEqual(parseFilePaths(["/a.log"]), []);
});

test("effectiveRegistryValue: 指示層がプラグイン層に優先し、指示層の空値も有効", () => {
  const entity = {
    pluginProperties: { "pochi.file.files": "/plugin.log", "other.key": "x" },
    instructionProperties: { "pochi.file.files": "/user.log" },
  };
  assert.equal(effectiveRegistryValue(entity, "pochi.file.files"), "/user.log");
  assert.equal(effectiveRegistryValue(entity, "other.key"), "x");
  assert.equal(effectiveRegistryValue(entity, "missing.key"), undefined);
  // 指示層にキーがある時点で有効値は指示層（空なら指定なしになる）
  const overridden = {
    pluginProperties: { "pochi.file.files": "/plugin.log" },
    instructionProperties: { "pochi.file.files": "" },
  };
  assert.equal(effectiveRegistryValue(overridden, "pochi.file.files"), "");
  assert.deepEqual(filePathsFromRegistry(overridden), []);
  assert.deepEqual(filePathsFromRegistry(null), []);
  assert.deepEqual(filePathsFromRegistry({}), []);
});

test("registryFilePaths: file.files と log.files を共通の読み方で解決する", () => {
  const entity = {
    pluginProperties: {
      "pochi.file.files": "/plugin-file.log",
      "pochi.log.files": "/plugin-log.log",
    },
    instructionProperties: { "pochi.log.files": " /var/log/app.log : /var/log/app.log " },
  };
  assert.deepEqual(registryFilePaths(entity), {
    filePaths: ["/plugin-file.log"],
    logPaths: ["/var/log/app.log"],
  });
  assert.deepEqual(registryFilePaths({}), { filePaths: [], logPaths: [] });
});

test("fileNameForPath: パスから basename を取る", () => {
  assert.equal(fileNameForPath("/var/log/messages"), "messages");
  assert.equal(fileNameForPath("/var/log/app.log"), "app.log");
  assert.equal(fileNameForPath("relative.log"), "relative.log");
  assert.equal(fileNameForPath("/var/log/dir/"), "dir");
  assert.equal(fileNameForPath("/"), "");
});

test("truncateUtf8: 1MB を超える分は UTF-8 の途中で切らずに落とす", () => {
  // 「あ」は3バイト。1MB は3で割り切れないので、最後の文字は丸ごと落ちる
  const content = "あ".repeat(400_000);
  const truncated = truncateUtf8(content);
  assert.equal(Buffer.byteLength(truncated, "utf8"), FILE_MAX_BYTES - 1);
  assert.ok(!truncated.includes("�"));
  assert.equal(truncateUtf8("短い"), "短い");
  // バイト列入力（SSH の取得結果）も同じ
  const fromBuffer = truncateUtf8(Buffer.from(content, "utf8"));
  assert.equal(fromBuffer, truncated);
});

test("callbackPathFor: デバイスIDと元のパスからコールバックパスを作る", () => {
  assert.equal(callbackPathFor(2, "files", "/etc/hosts"), "/file/2/etc/hosts");
  assert.equal(callbackPathFor(2, "logs", "/var/log/messages"), "/log/2/var/log/messages");
});

test("buildFileDeclarations: content を載せず、コールバックパスの宣言だけを作る", () => {
  const { properties, entries } = buildFileDeclarations(
    { filePaths: ["/etc/hosts", "/var/log/auth.log"], logPaths: ["/var/log/messages"] },
    2,
  );
  assert.deepEqual(properties, {
    Files: {
      type: "array",
      value: [
        { type: "file", name: "hosts", path: "/file/2/etc/hosts" },
        { type: "file", name: "auth.log", path: "/file/2/var/log/auth.log" },
      ],
    },
    Logs: {
      type: "array",
      value: [{ type: "logfile", name: "messages", path: "/log/2/var/log/messages" }],
    },
  });
  // どのエントリにも content は無い
  for (const property of Object.values(properties)) {
    for (const entry of property.value) {
      assert.equal("content" in entry, false);
    }
  }
  assert.deepEqual(entries, [
    { callbackPath: "/file/2/etc/hosts", deviceId: 2, kind: "files", originalPath: "/etc/hosts" },
    { callbackPath: "/file/2/var/log/auth.log", deviceId: 2, kind: "files", originalPath: "/var/log/auth.log" },
    { callbackPath: "/log/2/var/log/messages", deviceId: 2, kind: "logs", originalPath: "/var/log/messages" },
  ]);
});

test("buildFileDeclarations: 指定が無ければ空の properties と空の申告になる", () => {
  assert.deepEqual(buildFileDeclarations({}, 1), { properties: {}, entries: [] });
  assert.deepEqual(buildFileDeclarations({ filePaths: [], logPaths: [] }, 1), {
    properties: {},
    entries: [],
  });
  // basename が取れないパスは宣言に含めない
  assert.deepEqual(buildFileDeclarations({ filePaths: ["/"] }, 1), {
    properties: {},
    entries: [],
  });
});

test("buildFileDeclarations: array は最大16件（Files / Logs それぞれ）", () => {
  const filePaths = Array.from({ length: 20 }, (_, i) => `/f${i}`);
  const logPaths = Array.from({ length: 20 }, (_, i) => `/var/log/app${i}.log`);
  const { properties, entries } = buildFileDeclarations({ filePaths, logPaths }, 3);
  assert.equal(properties.Files.value.length, 16);
  assert.equal(properties.Logs.value.length, 16);
  assert.equal(properties.Logs.value[0].name, "app0.log");
  assert.equal(entries.length, 32);
});

test("FileCallbackRegistry: 申告したパスだけが完全一致で引け、デバイス単位で入れ替わる", () => {
  const registry = new FileCallbackRegistry();
  registry.replaceForDevice(1, [
    { callbackPath: "/file/1/etc/hosts", deviceId: 1, kind: "files", originalPath: "/etc/hosts" },
  ]);
  registry.replaceForDevice(2, [
    { callbackPath: "/file/2/etc/hosts", deviceId: 2, kind: "files", originalPath: "/etc/hosts" },
  ]);
  assert.equal(registry.lookup("/file/1/etc/hosts")?.originalPath, "/etc/hosts");
  assert.equal(registry.lookup("/file/2/etc/hosts")?.deviceId, 2);
  // 申告外・部分一致・別デバイスのパスは引けない
  assert.equal(registry.lookup("/file/1/etc/passwd"), null);
  assert.equal(registry.lookup("/file/1/etc/hosts2"), null);
  assert.equal(registry.lookup("/file/3/etc/hosts"), null);
  assert.equal(registry.size, 2);
  // デバイス1の申告を空にすると、その分だけ外れる（デバイス2は残る）
  registry.replaceForDevice(1, []);
  assert.equal(registry.lookup("/file/1/etc/hosts"), null);
  assert.equal(registry.lookup("/file/2/etc/hosts")?.deviceId, 2);
  assert.equal(registry.size, 1);
});
