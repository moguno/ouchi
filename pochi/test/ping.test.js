import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePingLoss, levelForPingLoss, runPing } from "../src/ping.js";

test("parsePingLoss: iputils 形式からロス率を取る", () => {
  assert.equal(
    parsePingLoss("3 packets transmitted, 3 received, 0% packet loss, time 2003ms"),
    0,
  );
  assert.equal(
    parsePingLoss("3 packets transmitted, 0 received, +3 errors, 100% packet loss, time 2000ms"),
    100,
  );
  assert.equal(parsePingLoss("関係ない出力"), null);
});

test("levelForPingLoss: 全損 err、一部 warning、無損 healthy", () => {
  assert.equal(levelForPingLoss(0), "healthy");
  assert.equal(levelForPingLoss(33.3), "warning");
  assert.equal(levelForPingLoss(100), "err");
});

test("runPing: 権限エラーは unavailable（対象のせいにしない）", async () => {
  const fakeExec = (cmd, args, opts, callback) => {
    callback(new Error("exit 126"), "", "ping: socket: Operation not permitted");
  };
  const result = await runPing("192.0.2.1", { exec: fakeExec });
  assert.equal(result.kind, "unavailable");
});

test("runPing: 正常出力は result", async () => {
  const fakeExec = (cmd, args, opts, callback) => {
    callback(null, "3 packets transmitted, 2 received, 33.3333% packet loss, time 2002ms", "");
  };
  const result = await runPing("192.0.2.1", { exec: fakeExec });
  assert.deepEqual(result, { kind: "result", lossPercent: 33.3333 });
});
