import { test } from "node:test";
import assert from "node:assert/strict";
import { createWebServer } from "../src/web.js";

// 設定画面3タブは 2026-12-22 に廃止した（設定は ouchi 側の
// プラグインプロパティ）。受け口に残るのは POST /events と
// ファイル／ログのコールバックだけ。

async function withServer(options, run) {
  const server = createWebServer(options);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run(base);
  } finally {
    server.close();
  }
}

test("案内ページ・公開鍵ダウンロード・設定保存は廃止済みで 404", async () => {
  await withServer({}, async (base) => {
    assert.equal((await fetch(`${base}/`)).status, 404);
    assert.equal((await fetch(`${base}/pochi.pub`)).status, 404);
    const save = await fetch(`${base}/settings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: {} }),
    });
    assert.equal(save.status, 404);
    assert.equal((await fetch(`${base}/nope`)).status, 404);
  });
});

test("POST /events はスロットハンドラの応答を返し、cycleDue を応答後に通知する", async () => {
  const seen = [];
  let cycleDueCount = 0;
  await withServer(
    {
      slotHandler: (body) => {
        seen.push(body);
        return { response: { events: [] }, cycleDue: true };
      },
      onCycleDue: () => {
        cycleDueCount += 1;
      },
    },
    async (base) => {
      const response = await fetch(`${base}/events`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "tick", tick: 1 }),
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { events: [] });
      assert.deepEqual(seen, [{ type: "tick", tick: 1 }]);
      assert.equal(cycleDueCount, 1);
      // 不正な JSON は 400
      const bad = await fetch(`${base}/events`, {
        method: "POST",
        body: "not-json",
      });
      assert.equal(bad.status, 400);
    },
  );
});

test("GET /file/... と /log/... はコールバックハンドラの結果を text/plain で返す", async () => {
  const seen = [];
  await withServer(
    {
      fileCallbackHandler: async (requestPath) => {
        seen.push(requestPath);
        if (requestPath === "/file/1/etc/hosts") return { status: 200, content: "127.0.0.1 localhost\n" };
        if (requestPath === "/log/1/var/log/messages") return { status: 502 };
        return { status: 404 };
      },
    },
    async (base) => {
      const file = await fetch(`${base}/file/1/etc/hosts`);
      assert.equal(file.status, 200);
      assert.match(file.headers.get("content-type") ?? "", /text\/plain/);
      // ポータル（別オリジン）から読めるよう CORS ヘッダが付く
      assert.equal(file.headers.get("access-control-allow-origin"), "*");
      assert.equal(await file.text(), "127.0.0.1 localhost\n");
      // ハンドラのステータス（404 / 502）はそのまま返る
      const missing = await fetch(`${base}/file/1/etc/passwd`);
      assert.equal(missing.status, 404);
      assert.equal(missing.headers.get("access-control-allow-origin"), "*");
      const down = await fetch(`${base}/log/1/var/log/messages`);
      assert.equal(down.status, 502);
      assert.deepEqual(seen, [
        "/file/1/etc/hosts",
        "/file/1/etc/passwd",
        "/log/1/var/log/messages",
      ]);
    },
  );
});

test("コールバックハンドラが無ければ /file/... は 404", async () => {
  await withServer({}, async (base) => {
    const response = await fetch(`${base}/file/1/etc/hosts`);
    assert.equal(response.status, 404);
  });
});
