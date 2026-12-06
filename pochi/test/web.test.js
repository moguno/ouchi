import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPage, createWebServer } from "../src/web.js";

test("buildPage は公開鍵とフィンガープリントを含む", () => {
  const html = buildPage({ publicKey: "ssh-ed25519 AAAA test", fingerprint: "SHA256:xyz" });
  assert.match(html, /ssh-ed25519 AAAA test/);
  assert.match(html, /SHA256:xyz/);
  assert.match(html, /href="\/pochi\.pub"/);
  assert.match(html, /デバイスの初期設定/);
});

test("静的サーバは / と /pochi.pub を返し、それ以外は 404", async () => {
  const server = createWebServer({ publicKey: "ssh-ed25519 AAAA test", fingerprint: "SHA256:xyz" });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /pochi/);
    const pub = await fetch(`${base}/pochi.pub`);
    assert.equal(pub.status, 200);
    assert.equal((await pub.text()).trim(), "ssh-ed25519 AAAA test");
    assert.match(pub.headers.get("content-disposition") ?? "", /pochi\.pub/);
    const missing = await fetch(`${base}/nope`);
    assert.equal(missing.status, 404);
  } finally {
    server.close();
  }
});
