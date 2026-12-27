import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildReportBody,
  isIpWithinCidr,
  parseLeases,
} from "../src/leases.js";

const NOW = 1_800_000_000;

test("リース表を entries にする（MAC は小文字化、ホスト名は載せない）", () => {
  const text = [
    `${NOW + 3600} AA:BB:CC:DD:EE:01 192.168.0.101 laptop 01:aa:bb`,
    `${NOW + 3600} aa:bb:cc:dd:ee:02 192.168.0.102 * *`,
    "",
  ].join("\n");
  assert.deepEqual(parseLeases(text, { nowSeconds: NOW }), [
    { mac: "aa:bb:cc:dd:ee:01", ip: "192.168.0.101" },
    { mac: "aa:bb:cc:dd:ee:02", ip: "192.168.0.102" },
  ]);
});

test("期限切れ・フィールド数違い・壊れた行は読み飛ばす", () => {
  const text = [
    `${NOW - 1} aa:bb:cc:dd:ee:01 192.168.0.101 expired *`,
    `${NOW} aa:bb:cc:dd:ee:02 192.168.0.102 boundary *`,
    `${NOW + 60} aa:bb:cc:dd:ee:03 192.168.0.103 short`,
    `${NOW + 60} aa:bb:cc:dd:ee:04 192.168.0.104 extra field here`,
    `notanumber aa:bb:cc:dd:ee:05 192.168.0.105 badexpiry *`,
    `${NOW + 60} not-a-mac 192.168.0.106 badmac *`,
    `${NOW + 60} aa:bb:cc:dd:ee:07 999.168.0.107 badip *`,
    `${NOW + 60} aa:bb:cc:dd:ee:08 192.168.0.108 alive *`,
  ].join("\n");
  assert.deepEqual(parseLeases(text, { nowSeconds: NOW }), [
    { mac: "aa:bb:cc:dd:ee:08", ip: "192.168.0.108" },
  ]);
});

test("CIDR 外のリースは除外し、同じ (mac, ip) は先勝ちで1件", () => {
  const text = [
    `${NOW + 60} aa:bb:cc:dd:ee:01 192.168.0.101 first *`,
    `${NOW + 60} aa:bb:cc:dd:ee:01 192.168.0.101 second *`,
    `${NOW + 60} aa:bb:cc:dd:ee:01 192.168.0.102 same-mac-other-ip *`,
    `${NOW + 60} aa:bb:cc:dd:ee:09 192.168.10.50 other-subnet *`,
  ].join("\n");
  assert.deepEqual(
    parseLeases(text, { nowSeconds: NOW, cidr: "192.168.0.0/24" }),
    [
      { mac: "aa:bb:cc:dd:ee:01", ip: "192.168.0.101" },
      {
        mac: "aa:bb:cc:dd:ee:01",
        ip: "192.168.0.102",
      },
    ],
  );
});

test("空のリース表は空リスト", () => {
  assert.deepEqual(parseLeases("", { nowSeconds: NOW }), []);
  assert.deepEqual(parseLeases(null, { nowSeconds: NOW }), []);
});

test("isIpWithinCidr の境界", () => {
  assert.equal(isIpWithinCidr("192.168.0.0", "192.168.0.0/24"), true);
  assert.equal(isIpWithinCidr("192.168.0.255", "192.168.0.0/24"), true);
  assert.equal(isIpWithinCidr("192.168.1.1", "192.168.0.0/24"), false);
  assert.equal(isIpWithinCidr("10.0.0.1", "0.0.0.0/0"), true);
  assert.equal(isIpWithinCidr("192.168.0.1", "192.168.0.1/32"), true);
  assert.equal(isIpWithinCidr("192.168.0.2", "192.168.0.1/32"), false);
  assert.equal(isIpWithinCidr("192.168.0.1", "壊れたCIDR"), false);
});

test("報告本体は探索かけら（pluginId・ttlSeconds 300・interfaces）", () => {
  assert.deepEqual(
    buildReportBody(7, [
      { mac: "aa:bb:cc:dd:ee:01", ip: "192.168.0.101" },
      { mac: "aa:bb:cc:dd:ee:02", ip: "192.168.0.101" },
    ]),
    {
      pluginId: 7,
      ttlSeconds: 300,
      networks: [],
      interfaces: [
        { ip: "192.168.0.101", mac: "aa:bb:cc:dd:ee:01", route: [] },
      ],
      services: [],
    },
  );
});
