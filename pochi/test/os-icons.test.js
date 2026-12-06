import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  DEFAULT_OS_ICONS,
  defaultOsIconsYaml,
  parseOsIconsYaml,
  ensureOsIconsFile,
  loadOsIcons,
  iconForOs,
} from "../src/os-icons.js";

test("parseOsIconsYaml: フラットマップとコメントを読む", () => {
  const table = parseOsIconsYaml(
    [
      "# コメント",
      "debian: iconify:simple-icons:debian",
      "",
      "opensuse-leap: iconify:simple-icons:opensuse # 行末コメント",
      "Ubuntu: iconify:simple-icons:ubuntu",
    ].join("\n"),
  );
  assert.deepEqual(table, {
    debian: "iconify:simple-icons:debian",
    "opensuse-leap": "iconify:simple-icons:opensuse",
    ubuntu: "iconify:simple-icons:ubuntu", // キーは小文字化される
  });
});

test("parseOsIconsYaml: 解釈できない行は例外にする", () => {
  assert.throws(() => parseOsIconsYaml("debian iconify:simple-icons:debian"), /解釈できません/);
  assert.throws(() => parseOsIconsYaml("debian:"), /解釈できません/);
});

test("defaultOsIconsYaml: 既定表を往復できる", () => {
  const yaml = defaultOsIconsYaml();
  assert.ok(yaml.startsWith("#"));
  assert.deepEqual(parseOsIconsYaml(yaml), DEFAULT_OS_ICONS);
  assert.equal(DEFAULT_OS_ICONS.debian, "iconify:simple-icons:debian");
  assert.equal(DEFAULT_OS_ICONS.raspios, "iconify:simple-icons:raspberrypi");
});

test("ensureOsIconsFile: 初回だけ生成し、既存ファイルは上書きしない", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "pochi-os-icons-"));
  const filePath = await ensureOsIconsFile(dir);
  const generated = await readFile(filePath, "utf8");
  assert.deepEqual(parseOsIconsYaml(generated), DEFAULT_OS_ICONS);
  await writeFile(filePath, "myos: iconify:simple-icons:linux\n", "utf8");
  await ensureOsIconsFile(dir);
  assert.equal(await readFile(filePath, "utf8"), "myos: iconify:simple-icons:linux\n");
});

test("loadOsIcons: ファイルがあればそれを使い、壊れていれば既定表＋error", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "pochi-os-icons-"));
  const filePath = await ensureOsIconsFile(dir);
  const fromFile = await loadOsIcons(dir);
  assert.equal(fromFile.source, "file");
  assert.equal(fromFile.error, null);
  assert.equal(fromFile.table.debian, "iconify:simple-icons:debian");

  await writeFile(filePath, "これはマップではない\n", "utf8");
  const broken = await loadOsIcons(dir);
  assert.equal(broken.source, "default");
  assert.ok(broken.error instanceof Error);
  assert.deepEqual(broken.table, DEFAULT_OS_ICONS);

  const missing = await loadOsIcons(path.join(dir, "no-such-dir"));
  assert.equal(missing.source, "default");
  assert.equal(missing.error, null);
  assert.deepEqual(missing.table, DEFAULT_OS_ICONS);
});

test("iconForOs: 大文字小文字を問わず完全一致で引く", () => {
  const table = { debian: "iconify:simple-icons:debian" };
  assert.equal(iconForOs(table, "Debian"), "iconify:simple-icons:debian");
  assert.equal(iconForOs(table, " debian "), "iconify:simple-icons:debian");
  assert.equal(iconForOs(table, "deb"), undefined);
  assert.equal(iconForOs(table, undefined), undefined);
  assert.equal(iconForOs(null, "debian"), undefined);
});
