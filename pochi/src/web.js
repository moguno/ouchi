// pochi の静的ページ。稼働中表示のような動的要素は置かず、
// 監視の方法の提示と SSH 公開鍵のダウンロードだけを行う
// （2026-12-06 決定）。ページ本文はビルド時点で固定で、
// 公開鍵とフィンガープリントだけ起動時に差し込む。
import http from "node:http";

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** 静的ページの HTML を組み立てる。 */
export function buildPage({ publicKey, fingerprint }) {
  const key = publicKey ? escapeHtml(publicKey) : "（公開鍵がまだ生成されていません）";
  const fp = fingerprint ? escapeHtml(fingerprint) : "";
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>pochi.local</title>
<style>
  body { font-family: sans-serif; background: #f4f4f8; color: #222; margin: 0; padding: 24px; }
  .sheet { background: #fff; border-radius: 24px; max-width: 680px; margin: 0 auto; padding: 24px 28px; }
  .brand { font-size: 24px; font-weight: 700; }
  .brand .dot { color: #6259d8; }
  h2 { font-size: 16px; margin: 26px 0 8px; padding: 4px 0 4px 10px; border-left: 5px solid #6259d8; background: #f2f1fc; border-radius: 0 8px 8px 0; }
  h3 { font-size: 13.5px; margin: 14px 0 2px; color: #3c379e; }
  h3 + p { margin: 2px 0 0; }
  p, li { font-size: 13px; line-height: 1.7; }
  .key { font-family: monospace; font-size: 11px; background: #f6f6fa; border: 1px solid #e3e3ec; border-radius: 8px; padding: 8px; word-break: break-all; }
  a.dl { display: inline-block; background: #6259d8; color: #fff; text-decoration: none; border-radius: 8px; padding: 7px 16px; font-size: 13px; margin-top: 10px; }
  .note { font-size: 11px; color: #777; margin-top: 8px; }
</style>
</head>
<body>
<div class="sheet">
  <div class="brand">pochi<span class="dot">.local</span></div>
  <p>pochi.local はデバイスの死活監視と情報収集を行うプログラムです。<br>
  監視対象のデバイスの情報は ouchi.local から取得します。</p>

  <h2>監視の方法</h2>
  <p>pochi は以下の監視方法を、上から順番に実施します。<br>
  正常に情報が入手できた時点で、以降の監視方法は実施しません。</p>
  <h3>1. Prometheus Node Exporter</h3>
  <p>対象デバイスに Prometheus Node Exporter が入っていれば、その指標（:9100/metrics）から CPU・メモリ・ディスクを取得します。</p>
  <h3>2. SSH</h3>
  <p>SSH で接続して CPU・メモリ・ディスクを読み取ります。</p>
  <h3>3. ping</h3>
  <p>上記の方法で情報が入手できない場合に限り、ping で死活だけを確認します。ping にも応答がない場合は、到達できないものとして ouchi へ報告します。</p>

  <h2>デバイスの初期設定</h2>
  <p>以下のいずれか1つを行ってください。</p>
  <h3>Node Exporter</h3>
  <p>Prometheus Node Exporter をインストールしてください。</p>
  <h3>SSH</h3>
  <p>ouchi ユーザーを作成し、下の公開鍵を登録してください。</p>
  <div class="key">${key}</div>
  <a class="dl" href="/pochi.pub" download>公開鍵をダウンロード</a>
  <p class="note">フィンガープリント: ${fp}</p>
  <h3>ping</h3>
  <p>ping を受け入れるようにファイアウォールを調整してください。</p>
</div>
</body>
</html>
`;
}

/** 静的ページと公開鍵ファイルを配るだけの HTTP サーバ。 */
export function createWebServer({ publicKey, fingerprint }) {
  const page = buildPage({ publicKey, fingerprint });
  return http.createServer((request, response) => {
    if (request.url === "/" || request.url === "/index.html") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(page);
    } else if (request.url === "/pochi.pub") {
      response.writeHead(200, {
        "content-type": "text/plain; charset=utf-8",
        "content-disposition": 'attachment; filename="pochi.pub"',
      });
      response.end(publicKey ? `${publicKey}\n` : "");
    } else {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("not found\n");
    }
  });
}
