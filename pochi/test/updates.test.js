import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseAptUpgradable,
  parseDnfCheckUpdate,
  parsePacmanUpdates,
  parseOpenWrtUpgradable,
  compareVersions,
  parseUpdatesSection,
  packageUpdatesItems,
} from "../src/updates.js";
import { buildReportFromValues, alarmsForItems } from "../src/metrics.js";
import { buildRemoteCommand } from "../src/ssh.js";

test("parseAptUpgradable: 件数とセキュリティ件数（スイート名で判定）", () => {
  const text = [
    "Listing... Done",
    "openssl/bookworm-security 3.0.14-1~deb12u2 amd64 [upgradable from: 3.0.14-1~deb12u1]",
    "curl/bookworm 7.88.1-10+deb12u7 amd64 [upgradable from: 7.88.1-10+deb12u6]",
    "linux-image-amd64/bookworm-security 6.1.112-1 amd64 [upgradable from: 6.1.111-1]",
    "",
  ].join("\n");
  assert.deepEqual(parseAptUpgradable(text), { count: 3, security: 2 });
  assert.deepEqual(parseAptUpgradable("Listing... Done\n"), {
    count: 0,
    security: 0,
  });
});

test("parseDnfCheckUpdate: 3列の行だけ数え、Obsoleting 以降は数えない", () => {
  const text = [
    "Last metadata expiration check: 0:12:34 ago on Sun Dec 14 00:00:00 2025.",
    "",
    "kernel.x86_64          6.11.4-301.fc41        updates",
    "openssl.x86_64         1:3.2.2-6.fc41         updates",
    "openssl.x86_64         1:3.2.2-7.fc41         updates-testing",
    "",
    "Obsoleting Packages",
    "oldpkg.x86_64          1.0-1.fc41             updates",
  ].join("\n");
  assert.equal(parseDnfCheckUpdate(text), 2);
  assert.equal(parseDnfCheckUpdate(""), 0);
});

test("parsePacmanUpdates: checkupdates 形式と名前のみ形式", () => {
  assert.equal(
    parsePacmanUpdates("linux 6.12.3.arch1-1 -> 6.12.4.arch1-1\npacman 7.0.0-1 -> 7.0.0-2\n"),
    2,
  );
  assert.equal(parsePacmanUpdates("linux\npacman\n"), 2);
  assert.equal(parsePacmanUpdates(""), 0);
});


test("parseOpenWrtUpgradable: apk 形式と opkg 形式", () => {
  // apk（OpenWrt 25.12 実機の形式）
  assert.equal(
    parseOpenWrtUpgradable(
      [
        "ca-bundle-20260816-r2 noarch {feeds/base/system/ca-certificates} (GPL-2.0-or-later MPL-2.0) [upgradable from: ca-bundle-20260223-r1]",
        "dnsmasq-2.93-r2 arm_cortex-a9_vfpv3-d16 {feeds/base/network/services/dnsmasq} (GPL-2.0) [upgradable from: dnsmasq-2.91-r3]",
        "",
      ].join("\n"),
    ),
    2,
  );
  // opkg（旧来の形式）
  assert.equal(
    parseOpenWrtUpgradable("busybox - 1.36.1-r1 - 1.36.1-r2\ndnsmasq - 2.90-r3 - 2.90-r4\n"),
    2,
  );
  assert.equal(parseOpenWrtUpgradable(""), 0);
});

test("parseUpdatesSection: OpenWrt（セキュリティ・再起動行なし、キャッシュ必須）", () => {
  const section = [
    "family=openwrt",
    "__UPD_LIST__",
    "dnsmasq-2.93-r2 arm_cortex-a9_vfpv3-d16 {feeds/base/network/services/dnsmasq} (GPL-2.0) [upgradable from: dnsmasq-2.91-r3]",
    "list-exit=0",
    "__UPD_META__",
    "cache=1765584000",
  ].join("\n");
  assert.deepEqual(parseUpdatesSection(section), {
    family: "openwrt",
    count: 1,
    security: null,
    rebootRequired: null,
    cacheEpoch: 1765584000,
  });
  // キャッシュが無い（再起動直後等）場合は0件と偽らず省略
  assert.equal(
    parseUpdatesSection(section.replace("cache=1765584000", "cache=")),
    null,
  );
  // apk / opkg どちらも無い・コマンド失敗でも省略
  assert.equal(
    parseUpdatesSection(section.replace("list-exit=0", "list-exit=127")),
    null,
  );
  // 0件でもキャッシュがあれば出す
  const zero = parseUpdatesSection(
    "family=openwrt\n__UPD_LIST__\nlist-exit=0\n__UPD_META__\ncache=1765584000\n",
  );
  assert.equal(zero.count, 0);
});

test("compareVersions: カーネル版数の新旧", () => {
  assert.ok(compareVersions("6.11.4-301.fc41.x86_64", "6.11.3-300.fc41.x86_64") > 0);
  assert.ok(compareVersions("6.12.4-arch1-1", "6.12.3-arch1-1") > 0);
  assert.equal(compareVersions("6.1.0-21-amd64", "6.1.0-21-amd64"), 0);
  assert.ok(compareVersions("6.9.1", "6.10.0") < 0);
});

const DEBIAN_SECTION = [
  "family=debian",
  "__UPD_LIST__",
  "openssl/bookworm-security 3.0.14-1 amd64 [upgradable from: 3.0.13-1]",
  "curl/bookworm 7.88.1-10 amd64 [upgradable from: 7.88.1-9]",
  "list-exit=0",
  "__UPD_META__",
  "reboot-file=yes",
  "cache=1765584000",
].join("\n");

test("parseUpdatesSection: Debian（セキュリティ・再起動要・キャッシュ）", () => {
  const info = parseUpdatesSection(DEBIAN_SECTION);
  assert.deepEqual(info, {
    family: "debian",
    count: 2,
    security: 1,
    rebootRequired: true,
    cacheEpoch: 1765584000,
  });
});

test("parseUpdatesSection: Debian 0件でも出し、コマンド失敗では省略", () => {
  const zero = parseUpdatesSection(
    "family=debian\n__UPD_LIST__\nListing... Done\nlist-exit=0\n__UPD_META__\nreboot-file=no\ncache=\n",
  );
  assert.deepEqual(zero, {
    family: "debian",
    count: 0,
    security: 0,
    rebootRequired: false,
    cacheEpoch: null,
  });
  assert.equal(
    parseUpdatesSection("family=debian\n__UPD_LIST__\nlist-exit=127\n__UPD_META__\n"),
    null,
  );
});

const RHEL_SECTION = [
  "family=rhel",
  "__UPD_LIST__",
  "kernel.x86_64 6.11.4-301.fc41 updates",
  "vim-enhanced.x86_64 2:9.1.0-1.fc41 updates",
  "list-exit=100",
  "__UPD_SECURITY__",
  "kernel.x86_64 6.11.4-301.fc41 updates",
  "security-exit=100",
  "__UPD_META__",
  "running-kernel=6.11.3-300.fc41.x86_64",
  "installed-kernels=6.11.3-300.fc41.x86_64 6.11.4-301.fc41.x86_64 ",
  "cache=1765584000",
].join("\n");

test("parseUpdatesSection: RHEL（dnf 終了コード100・カーネル版比べで再起動要）", () => {
  const info = parseUpdatesSection(RHEL_SECTION);
  assert.equal(info.count, 2);
  assert.equal(info.security, 1);
  assert.equal(info.rebootRequired, true);
});

test("parseUpdatesSection: RHEL needs-restarting があれば優先、失敗は省略", () => {
  const withNeeds = RHEL_SECTION.replace(
    "running-kernel=",
    "needs-restarting-exit=0\nrunning-kernel=",
  );
  assert.equal(parseUpdatesSection(withNeeds).rebootRequired, false);
  // dnf 自体の失敗（終了コード1）は項目ごと省略
  assert.equal(
    parseUpdatesSection(RHEL_SECTION.replace("list-exit=100", "list-exit=1")),
    null,
  );
  // 更新あり（100）なのに1件も読めない形式崩れも省略（0件と偽らない）
  assert.equal(
    parseUpdatesSection(
      "family=rhel\n__UPD_LIST__\n???\nlist-exit=100\n__UPD_META__\n",
    ),
    null,
  );
  // セキュリティ取得だけ失敗したら security は不明（null）で項目は出す
  const securityFailed = parseUpdatesSection(
    RHEL_SECTION.replace("security-exit=100", "security-exit=1"),
  );
  assert.equal(securityFailed.count, 2);
  assert.equal(securityFailed.security, null);
});

test("parseUpdatesSection: Arch（セキュリティ区別なし・modules 比較）", () => {
  const info = parseUpdatesSection(
    [
      "family=arch",
      "__UPD_LIST__",
      "linux 6.12.3.arch1-1 -> 6.12.4.arch1-1",
      "list-exit=0",
      "__UPD_META__",
      "running-kernel=6.12.3-arch1-1",
      "installed-kernels=6.12.4-arch1-1 ",
      "cache=1765584000",
    ].join("\n"),
  );
  assert.equal(info.count, 1);
  assert.equal(info.security, null);
  assert.equal(info.rebootRequired, true);
});

test("parseUpdatesSection: 非対応ディストリ・空セクションは省略", () => {
  assert.equal(parseUpdatesSection("family=other\n"), null);
  assert.equal(parseUpdatesSection(""), null);
  assert.equal(parseUpdatesSection(undefined), null);
});

test("packageUpdatesItems: map の組み立てと要素警報", () => {
  const nowMs = new Date(2025, 11, 14, 12).getTime();
  const epoch = (y, m, d, h = 12) =>
    Math.floor(new Date(y, m, d, h).getTime() / 1000);
  // セキュリティあり・再起動要・キャッシュ1日前。行順序は
  // Updates → Reboot → Cache age（map の挿入順）
  const items = packageUpdatesItems(
    {
      family: "debian",
      count: 150,
      security: 59,
      rebootRequired: true,
      cacheEpoch: epoch(2025, 11, 13),
    },
    nowMs,
  );
  assert.deepEqual(Object.keys(items), ["Updates", "Reboot", "Cache age"]);
  assert.deepEqual(items, {
    Updates: {
      type: "int",
      value: 150,
      alarm: { level: "warning", message: "セキュリティ更新 59件" },
    },
    Reboot: {
      type: "short-string",
      value: "required",
      alarm: { level: "warning", message: "Reboot required" },
    },
    "Cache age": { type: "int", value: 1, unit: "days" },
  });
  // 0件・セキュリティ0件・再起動不要（行自体なし）・同日キャッシュは警告なし。
  // 件数行は0でも出し、キャッシュは同日なら0
  assert.deepEqual(
    packageUpdatesItems(
      {
        family: "debian",
        count: 0,
        security: 0,
        rebootRequired: false,
        cacheEpoch: epoch(2025, 11, 14, 1),
      },
      nowMs,
    ),
    {
      Updates: { type: "int", value: 0 },
      "Cache age": { type: "int", value: 0, unit: "days" },
    },
  );
  // セキュリティ1件も同じ表記。未来日時の
  // キャッシュは0に倒し警告しない
  assert.deepEqual(
    packageUpdatesItems(
      {
        family: "rhel",
        count: 1,
        security: 1,
        rebootRequired: false,
        cacheEpoch: epoch(2025, 11, 20),
      },
      nowMs,
    ),
    {
      Updates: {
        type: "int",
        value: 1,
        alarm: { level: "warning", message: "セキュリティ更新 1件" },
      },
      "Cache age": { type: "int", value: 0, unit: "days" },
    },
  );
  // Arch（security 区別なし）は件数行に警告を付けない。
  // 再起動判定不能・キャッシュ不明の行も出さない
  assert.deepEqual(
    packageUpdatesItems(
      {
        family: "arch",
        count: 5,
        security: null,
        rebootRequired: null,
        cacheEpoch: null,
      },
      nowMs,
    ),
    { Updates: { type: "int", value: 5 } },
  );
  assert.equal(packageUpdatesItems(null, nowMs), null);
});

test("packageUpdatesItems: キャッシュ7日境界（6日は警告なし／7日で警告）", () => {
  const nowMs = new Date(2025, 11, 14, 12).getTime();
  const daysAgo = (days) => Math.floor((nowMs - days * 86400000) / 1000);
  const info = (cacheEpoch) => ({
    family: "debian",
    count: 0,
    security: 0,
    rebootRequired: false,
    cacheEpoch,
  });
  const cacheAge = (items) => items["Cache age"];
  assert.deepEqual(cacheAge(packageUpdatesItems(info(daysAgo(6)), nowMs)), {
    type: "int",
    value: 6,
    unit: "days",
  });
  assert.equal(
    cacheAge(packageUpdatesItems(info(daysAgo(6.99)), nowMs)).alarm,
    undefined,
  );
  assert.deepEqual(cacheAge(packageUpdatesItems(info(daysAgo(7)), nowMs)), {
    type: "int",
    value: 7,
    unit: "days",
    alarm: {
      level: "warning",
      message: "Package cache not updated for 7+ days",
    },
  });
  assert.ok(cacheAge(packageUpdatesItems(info(daysAgo(30)), nowMs)).alarm);
});

test("buildReportFromValues: Package updates は map 1項目で要素警報付き", () => {
  const nowMs = new Date(2025, 11, 14, 12).getTime();
  const updates = {
    family: "debian",
    count: 2,
    security: 1,
    rebootRequired: true,
    // 10日前のキャッシュ（7日以上未更新で警告）
    cacheEpoch: Math.floor((nowMs - 10 * 86400000) / 1000),
  };
  const { properties, percents } = buildReportFromValues({ updates, nowMs });
  assert.deepEqual(properties["Package updates"], {
    type: "map",
    items: {
      Updates: {
        type: "int",
        value: 2,
        alarm: { level: "warning", message: "セキュリティ更新 1件" },
      },
      Reboot: {
        type: "short-string",
        value: "required",
        alarm: { level: "warning", message: "Reboot required" },
      },
      "Cache age": {
        type: "int",
        value: 10,
        unit: "days",
        alarm: {
          level: "warning",
          message: "Package cache not updated for 7+ days",
        },
      },
    },
  });
  // トップレベル alarm は付けず、旧3項目のキーは出ない
  assert.equal(properties["Package updates"].alarm, undefined);
  assert.equal(properties.Updates, undefined);
  assert.equal(properties.Reboot, undefined);
  assert.equal(properties["Package cache"], undefined);
  assert.deepEqual(alarmsForItems(percents, {}), {});
  // 項目オフでは収集結果があっても出さない
  const off = buildReportFromValues({ updates, nowMs }, new Set(["CPU"]));
  assert.equal(off.properties["Package updates"], undefined);
  // 非対応ディストリ・取得失敗（updates が null）では出ない
  const none = buildReportFromValues({ updates: null, nowMs });
  assert.equal(none.properties["Package updates"], undefined);
});

test("buildRemoteCommand: Package updates の収集セクション", () => {
  const on = buildRemoteCommand(new Set(["Package updates"]));
  assert.match(on, /__UPDATES__/);
  assert.match(on, /apt list --upgradable/);
  assert.match(on, /dnf check-update --cacheonly/);
  assert.match(on, /checkupdates/);
  assert.match(on, /apk list --upgradable/);
  assert.match(on, /opkg list-upgradable/);
  const off = buildRemoteCommand(new Set(["CPU"]));
  assert.doesNotMatch(off, /__UPDATES__/);
});
