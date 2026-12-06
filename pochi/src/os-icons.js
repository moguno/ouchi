// OS → アイコン対応表。データ領域の os-icons.yaml に外出しし、
// ユーザーが編集できるようにする（2026-12-06 ユーザー指示）。
// 形式は単純なフラットマップ（1行1対応、`ID: アイコン`、# コメント可）に
// 限定し、npm 依存ゼロの範囲で自前パースする。
// - 初回起動時にファイルがなければ既定表を書き出す。以降は既存ファイルを
//   尊重し、上書きしない。
// - 読み込みは毎周期行うので、編集は再起動なしで反映される。
// - パース失敗時は既定表に倒す（呼び出し側がログに警告を出す）。
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import path from "node:path";

export const OS_ICONS_FILENAME = "os-icons.yaml";

/** 既定の対応表。キーは os-release の ID（小文字）。 */
export const DEFAULT_OS_ICONS = {
  debian: "iconify:simple-icons:debian",
  ubuntu: "iconify:simple-icons:ubuntu",
  raspios: "iconify:simple-icons:raspberrypi",
  raspberrypi: "iconify:simple-icons:raspberrypi",
  arch: "iconify:simple-icons:archlinux",
  archlinux: "iconify:simple-icons:archlinux",
  fedora: "iconify:simple-icons:fedora",
  centos: "iconify:simple-icons:centos",
  rhel: "iconify:simple-icons:redhat",
  redhat: "iconify:simple-icons:redhat",
  almalinux: "iconify:simple-icons:almalinux",
  rocky: "iconify:simple-icons:rockylinux",
  rockylinux: "iconify:simple-icons:rockylinux",
  alpine: "iconify:simple-icons:alpinelinux",
  opensuse: "iconify:simple-icons:opensuse",
  "opensuse-leap": "iconify:simple-icons:opensuse",
  "opensuse-tumbleweed": "iconify:simple-icons:opensuse",
  sles: "iconify:simple-icons:suse",
  nixos: "iconify:simple-icons:nixos",
  linuxmint: "iconify:simple-icons:linuxmint",
  manjaro: "iconify:simple-icons:manjaro",
  gentoo: "iconify:simple-icons:gentoo",
  slackware: "iconify:simple-icons:slackware",
  void: "iconify:simple-icons:voidlinux",
  freebsd: "iconify:simple-icons:freebsd",
};

/** 既定表を書き出すときのファイル内容（コメントヘッダ付き）。 */
export function defaultOsIconsYaml() {
  const lines = [
    "# pochi の OS → アイコン対応表",
    "# キーは os-release の ID（小文字）、値は ouchi のアイコン識別子",
    "# （iconify:<prefix>:<name> 形式）です。",
    "# このファイルは毎周期読み直されるので、編集は pochi を再起動",
    "# しなくても反映されます。形式は1行に「ID: アイコン」を1つだけ。",
    "# 空行と # から始まる行は無視されます。",
    "",
  ];
  for (const [id, icon] of Object.entries(DEFAULT_OS_ICONS)) {
    lines.push(`${id}: ${icon}`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * フラットマップ形式の YAML をパースする。解釈できない行があれば例外。
 * アイコン識別子に # は含まれない前提で、# 以降はコメントとして落とす。
 */
export function parseOsIconsYaml(text) {
  const table = {};
  for (const rawLine of String(text ?? "").split("\n")) {
    const line = rawLine.split("#")[0].trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    const key = colon > 0 ? line.slice(0, colon).trim().toLowerCase() : "";
    const value = colon > 0 ? line.slice(colon + 1).trim() : "";
    // ID とアイコン識別子に空白は含まれない。空白入りの行は書式違いとして弾く。
    if (!/^[a-z0-9._-]+$/.test(key) || !value || /\s/.test(value)) {
      throw new Error(`os-icons.yaml の行を解釈できません: ${rawLine.trim()}`);
    }
    table[key] = value;
  }
  return table;
}

async function exists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * 対応表ファイルを用意する。無ければ既定表で作り、あれば何もしない。
 * 戻り値はファイルパス。生成に失敗しても例外にしない（読み込み側が
 * 既定表で動作する）。
 */
export async function ensureOsIconsFile(dataDir) {
  const filePath = path.join(dataDir, OS_ICONS_FILENAME);
  if (await exists(filePath)) return filePath;
  try {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    await writeFile(filePath, defaultOsIconsYaml(), "utf8");
  } catch {
    // 書き出せなくても監視は続ける。
  }
  return filePath;
}

/**
 * 対応表を読み直す。戻り値 {table, source, error}:
 * ファイルが読めない場合は既定表（source: "default", error: null）、
 * パース失敗時は既定表＋ error（source: "default"）。
 */
export async function loadOsIcons(dataDir) {
  const filePath = path.join(dataDir, OS_ICONS_FILENAME);
  let text;
  try {
    text = await readFile(filePath, "utf8");
  } catch {
    return { table: { ...DEFAULT_OS_ICONS }, source: "default", error: null };
  }
  try {
    return { table: parseOsIconsYaml(text), source: "file", error: null };
  } catch (error) {
    return { table: { ...DEFAULT_OS_ICONS }, source: "default", error };
  }
}

/** OS の ID（大文字小文字は不問）で対応表を引く。無ければ undefined。 */
export function iconForOs(table, osId) {
  if (!table || typeof osId !== "string") return undefined;
  const key = osId.trim().toLowerCase();
  return key ? table[key] : undefined;
}
