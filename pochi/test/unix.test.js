import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWebServer } from "../src/web.js";
import { createUnixFetch, prepareSocketPath } from "../src/unix.js";
import { OuchiClient } from "../src/ouchi.js";
import { buildJoinEvent } from "../src/slot.js";

// Unix ソケット化（2026-12-22）: 受け口はソケットで待ち受け、
// ouchi への API 呼び出しはソケット優先・TCP フォールバック。

async function withSocketServer(options, run) {
  const directory = mkdtempSync(join(tmpdir(), "pochi-unix-test-"));
  const socketPath = join(directory, "pochi.sock");
  prepareSocketPath(socketPath);
  const server = createWebServer(options);
  await new Promise((resolve) => server.listen(socketPath, resolve));
  try {
    await run(socketPath, directory);
  } finally {
    server.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

test("受け口は Unix ソケットで /events とコールバックに応える", async () => {
  await withSocketServer(
    {
      slotHandler: (body) => ({ response: { echo: body.type }, cycleDue: false }),
      fileCallbackHandler: async (path) => ({ status: 200, content: `cb:${path}` }),
    },
    async (socketPath) => {
      const fetchImpl = createUnixFetch(socketPath);
      const events = await fetchImpl("http://pochi/events", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "tick" }),
      });
      assert.equal(events.status, 200);
      assert.deepEqual(await events.json(), { echo: "tick" });
      const file = await fetchImpl("http://pochi/file/2/etc/hosts");
      assert.equal(await file.text(), "cb:/file/2/etc/hosts");
    },
  );
});

test("OuchiClient はソケットがあれば使い、無ければ TCP へ倒れる", async () => {
  const directory = mkdtempSync(join(tmpdir(), "pochi-unix-test-"));
  const socketPath = join(directory, "ouchi.sock");
  const tcpCalls = [];
  const client = new OuchiClient("http://ouchi-portal:3000", {
    socketPath,
    fetchImpl: async (url) => {
      tcpCalls.push(url);
      return new Response(JSON.stringify({ reachability: [], info: [] }), {
        headers: { "content-type": "application/json" },
      });
    },
  });
  try {
    // ソケットファイルが無い間は TCP フォールバック。
    await client.fetchTargets();
    assert.equal(tcpCalls.length, 1);

    const server = createWebServer({
      slotHandler: () => ({ response: {}, cycleDue: false }),
    });
    // targets 取得だけに応える最小サーバーに差し替える代わりに、
    // web.js の 404 でもソケット経由であることは分かる。
    prepareSocketPath(socketPath);
    await new Promise((resolve) => server.listen(socketPath, resolve));
    try {
      await assert.rejects(() => client.fetchTargets(), /HTTP 404/);
      assert.equal(tcpCalls.length, 1);
    } finally {
      server.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("prepareSocketPath は古いソケットを掃除し、通常ファイルは消さない", async () => {
  const directory = mkdtempSync(join(tmpdir(), "pochi-unix-test-"));
  const socketPath = join(directory, "x.sock");
  try {
    const server = createWebServer({});
    prepareSocketPath(socketPath);
    await new Promise((resolve) => server.listen(socketPath, resolve));
    server.close();
    // 残ったソケットファイルは掃除できる。
    prepareSocketPath(socketPath);
    writeFileSync(socketPath, "not a socket");
    assert.throws(() => prepareSocketPath(socketPath));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("ソケットのみ構成の join は settings を名乗らない", () => {
  assert.equal(buildJoinEvent(null).settings, undefined);
  assert.deepEqual(buildJoinEvent(8091).settings, { port: 8091 });
});
