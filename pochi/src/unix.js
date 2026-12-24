// Unix ドメインソケット越しの HTTP（2026-12-22）。ouchi 本体と
// 共有ボリューム上のソケットで話すための最小実装で、依存は
// node:http / node:fs だけ。pochi から ouchi への API 呼び出し
// （src/ouchi.js）が使う。受け口側（/events とファイル
// コールバック）は web.js の HTTP サーバーをそのままソケットで
// 待ち受ける（src/main.js）。
import { chmodSync, existsSync, mkdirSync, statSync, unlinkSync } from "node:fs";
import http from "node:http";
import { dirname } from "node:path";

/**
 * ソケットパスを待ち受け可能にする: 親ディレクトリを作り、
 * 前回プロセスの残した古いソケットファイルを掃除する。
 * 通常ファイルが居座っていたら黙って消さずに例外にする。
 */
export function prepareSocketPath(socketPath) {
  mkdirSync(dirname(socketPath), { recursive: true });
  if (existsSync(socketPath)) {
    if (!statSync(socketPath).isSocket()) {
      throw new Error(`ソケットパスに通常ファイルがあります: ${socketPath}`);
    }
    unlinkSync(socketPath);
  }
}

/** 作成直後のソケットを所有者＋グループだけに絞る（同梱
 * コンテナは全て同じ uid = node）。失敗しても致命ではない。 */
export function restrictSocketPermissions(socketPath) {
  try {
    chmodSync(socketPath, 0o660);
  } catch {
    // chmod できないファイルシステムでは共有ボリュームの
    // 境界そのものが防御になる。
  }
}

/**
 * fetch 互換の関数を返す。URL のホスト部は無視し（呼び出し側は
 * プレースホルダのベース URL のまま）、パスとクエリだけを
 * ソケット越しに送る。使うのは文字列 URL + init の形だけ。
 * AbortSignal（AbortSignal.timeout）に対応する。
 */
export function createUnixFetch(socketPath) {
  return (input, init = {}) =>
    new Promise((resolve, reject) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      const headers = {};
      if (init.headers) {
        new Headers(init.headers).forEach((value, name) => {
          headers[name] = value;
        });
      }
      const body = typeof init.body === "string" ? init.body : undefined;
      if (body !== undefined && headers["content-length"] === undefined) {
        headers["content-length"] = String(Buffer.byteLength(body));
      }
      const request = http.request(
        {
          socketPath,
          path: `${url.pathname}${url.search}`,
          method: init.method ?? "GET",
          headers,
        },
        (response) => {
          const chunks = [];
          response.on("data", (chunk) => chunks.push(chunk));
          response.on("end", () => {
            const responseHeaders = {};
            for (const [name, value] of Object.entries(response.headers)) {
              if (typeof value === "string") responseHeaders[name] = value;
              else if (Array.isArray(value)) {
                responseHeaders[name] = value.join(", ");
              }
            }
            const buffer = Buffer.concat(chunks);
            resolve(
              new Response(buffer.length > 0 ? new Uint8Array(buffer) : null, {
                status: response.statusCode ?? 502,
                headers: responseHeaders,
              }),
            );
          });
        },
      );
      const signal = init.signal;
      if (signal) {
        if (signal.aborted) {
          request.destroy();
          reject(signal.reason ?? new Error("aborted"));
          return;
        }
        signal.addEventListener(
          "abort",
          () => request.destroy(signal.reason ?? new Error("aborted")),
          { once: true },
        );
      }
      request.on("error", reject);
      if (body !== undefined) request.write(body);
      request.end();
    });
}
