// pochi の HTTP サーバー。案内ページ（概要／初期設定／設定の
// 3タブ）は 2026-12-22 に廃止し、設定はすべて ouchi 側の
// プラグインプロパティへ移した。ここに残るのは機械向けの
// 受け口だけ:
// - POST /events: プラグイン基盤のメールスロット（connect /
//   tick / action。src/slot.js が処理する）
// - GET /file/... ・ /log/...: レジストリ指定ファイルの
//   コールバック（ポータルが発表ポートへ直接取りに来る）
// それ以外（GET / や /pochi.pub を含む）は 404。
import http from "node:http";

const MAX_EVENT_BODY_BYTES = 64 * 1024;

/**
 * メールスロットとファイルコールバックを受ける HTTP サーバー。
 * slotHandler(body) は { response, cycleDue } を返し、応答を
 * 返し終えてから onCycleDue を呼ぶ（重い処理は応答の後ろで、
 * という tick 応答の契約のため）。
 * fileCallbackHandler はリクエストパスを受け取り
 * {status, content?} を返す（許可リストの照合と SSH 取得は
 * ハンドラ側＝本体の責務で、ここは HTTP への写像だけを行う）。
 */
export function createWebServer({
  slotHandler = null,
  onCycleDue = null,
  fileCallbackHandler = null,
} = {}) {
  return http.createServer((request, response) => {
    if (request.method === "POST" && request.url === "/events" && slotHandler) {
      const chunks = [];
      let size = 0;
      let tooLarge = false;
      request.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_EVENT_BODY_BYTES) {
          tooLarge = true;
          return;
        }
        chunks.push(chunk);
      });
      request.on("error", () => {
        if (!response.headersSent) response.writeHead(400, { "content-type": "application/json" });
        response.end("{}");
      });
      request.on("end", () => {
        let body = null;
        if (!tooLarge) {
          try {
            body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            body = null;
          }
        }
        if (body === null) {
          response.writeHead(400, { "content-type": "application/json" });
          response.end("{}");
          return;
        }
        let result;
        try {
          result = slotHandler(body) ?? { response: {}, cycleDue: false };
        } catch {
          result = { response: {}, cycleDue: false };
        }
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(result.response ?? {}));
        if (result.cycleDue) onCycleDue?.();
      });
      return;
    }
    if (
      request.method === "GET" &&
      fileCallbackHandler &&
      (request.url.startsWith("/file/") || request.url.startsWith("/log/"))
    ) {
      void (async () => {
        let result = null;
        try {
          result = await fileCallbackHandler(request.url);
        } catch {
          result = null;
        }
        // ポータルとは別オリジン（発表ポートへの直接 fetch）なの
        // で、CORS ヘッダが無いとブラウザが応答を弾く。
        const headers = {
          "content-type": "text/plain; charset=utf-8",
          "access-control-allow-origin": "*",
        };
        if (result && result.status === 200) {
          response.writeHead(200, headers);
          response.end(result.content ?? "");
        } else {
          const status =
            result && Number.isInteger(result.status) ? result.status : 404;
          response.writeHead(status, headers);
          response.end(status === 404 ? "not found\n" : "unavailable\n");
        }
      })();
      return;
    }
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("not found\n");
  });
}
