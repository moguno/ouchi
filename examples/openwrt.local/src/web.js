// 設定画面とメールスロットを兼ねる HTTP サーバ。
// デザインは pochi / hosts.local の案内ページと調和させている:
// 背景 #f4f4f8、白いシート（角丸24px・最大幅680px）、アクセント
// #6259d8、h2 は左帯+薄紫背景、本文 13px/1.7、等幅ボックスは
// #f6f6fa / #e3e3ec / 角丸8px、主ボタンは #6259d8 の塗り。
//
// - GET /            設定画面（状態・公開鍵・基本設定）。
//                    ネットワーク一覧は
//                    リクエストごとに ouchi から取得する
// - GET /openwrt.pub 公開鍵ダウンロード
// - POST /settings   設定保存（JSON）。保存後は観測を1回回す
// - POST /events     メールスロット（connect / tick）
import http from "node:http";

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatTime(ms) {
  if (!ms) return "―";
  return new Date(ms).toLocaleString("ja-JP");
}

/**
 * 設定画面の HTML を組み立てる。
 * state: { connected, pluginId, settings, networks, networksError,
 *          publicKey, fingerprint, observer }
 * networks は ouchi の GET /api/networks の戻り値（取得失敗時は
 * null で networksError に理由）。observer は LeaseObserver#state。
 */
export function buildPage(state) {
  const settings = state?.settings ?? { routerAddress: "", networkId: null };
  const observer = state?.observer ?? {};
  const connection = state?.connected
    ? `<span class="ok">接続中</span>（ouchi.local から tick を受信しています）`
    : "未接続（ouchi.local からの tick を待っています）";
  const lastReport = observer.lastReportAt
    ? `${escapeHtml(formatTime(observer.lastReportAt))} ・ ${observer.lastCount ?? 0}件`
    : "まだ報告していません";
  const lastError = observer.lastError
    ? `<tr><th>前回のエラー</th><td class="err">${escapeHtml(observer.lastError)}</td></tr>`
    : "";
  const key = state?.publicKey
    ? escapeHtml(state.publicKey)
    : "（公開鍵がまだ生成されていません）";
  const fingerprint = state?.fingerprint
    ? `<p class="note">フィンガープリント: ${escapeHtml(state.fingerprint)}</p>`
    : "";

  const networks = Array.isArray(state?.networks) ? state.networks : null;
  let networkOptions;
  if (networks === null) {
    networkOptions = `<option value="">（ouchi からネットワーク一覧を取得できませんでした）</option>`;
    if (settings.networkId) {
      networkOptions += `<option value="${settings.networkId}" selected>ネットワーク id: ${settings.networkId}（選択中）</option>`;
    }
  } else {
    networkOptions = `<option value=""${settings.networkId ? "" : " selected"}>（未選択）</option>`;
    for (const network of networks) {
      const id = Number(network.id);
      const label = network.cidr
        ? `${network.name}（${network.cidr}）`
        : String(network.name);
      networkOptions += `<option value="${id}"${id === settings.networkId ? " selected" : ""}>${escapeHtml(label)}</option>`;
    }
  }
  const networksNote = state?.networksError
    ? `<p class="note err">ネットワーク一覧の取得に失敗しました: ${escapeHtml(state.networksError)}</p>`
    : "";

  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>openwrt.local</title>
<style>
  body { font-family: sans-serif; background: #f4f4f8; color: #222; margin: 0; padding: 24px; }
  .sheet { background: #fff; border-radius: 24px; max-width: 680px; margin: 0 auto; padding: 24px 28px; }
  .brand { font-size: 24px; font-weight: 700; }
  .brand .dot { color: #6259d8; }
  h2 { font-size: 16px; margin: 26px 0 8px; padding: 4px 0 4px 10px; border-left: 5px solid #6259d8; background: #f2f1fc; border-radius: 0 8px 8px 0; }
  p { font-size: 13px; line-height: 1.7; }
  table.state { border-collapse: collapse; margin-top: 6px; }
  table.state th, table.state td { font-size: 13px; line-height: 1.7; text-align: left; padding: 2px 18px 2px 0; vertical-align: top; }
  table.state th { color: #3c379e; font-weight: 600; white-space: nowrap; }
  .ok { color: #2e7d32; font-weight: 600; }
  .err { color: #c62828; }
  .key { font-family: monospace; font-size: 11px; background: #f6f6fa; border: 1px solid #e3e3ec; border-radius: 8px; padding: 8px; word-break: break-all; }
  a.dl { display: inline-block; background: #6259d8; color: #fff; text-decoration: none; border-radius: 8px; padding: 7px 16px; font-size: 13px; margin-top: 10px; }
  .note { font-size: 11px; color: #777; margin-top: 8px; }
  .row { display: flex; align-items: center; gap: 10px; margin-top: 10px; }
  .row label { font-size: 13px; font-weight: 600; white-space: nowrap; width: 150px; }
  .row input[type="text"], .row select { font-family: inherit; font-size: 13px; padding: 6px 10px; border-radius: 6px; border: 1px solid #d8d8e4; background: #fff; color: #222; }
  .row input[type="text"] { width: 200px; }
  .actions { display: flex; gap: 8px; align-items: center; margin-top: 14px; }
  button.save { background: #6259d8; color: #fff; border: none; border-radius: 8px; padding: 7px 18px; font-size: 13px; font-family: inherit; cursor: pointer; }
  .smsg { font-size: 12px; color: #777; }
  .smsg.err { color: #c62828; }
</style>
</head>
<body>
<div class="sheet">
  <div class="brand">openwrt<span class="dot">.local</span></div>
  <p>OpenWrt ルーターの DHCP リース表（/tmp/dhcp.leases）を SSH で読み、<br>
  アクティブMACアドレスとして ouchi.local へ報告するプラグインです。</p>

  <h2>いまの状態</h2>
  <table class="state">
    <tr><th>接続状態</th><td>${connection}</td></tr>
    <tr><th>前回の報告</th><td>${escapeHtml(lastReport)}</td></tr>
    ${lastError}
  </table>

  <h2>基本設定</h2>
  <div class="row">
    <label for="router">OpenWrtのIPアドレス</label>
    <input type="text" id="router" value="${escapeHtml(settings.routerAddress)}" placeholder="192.168.0.1" autocomplete="off" spellcheck="false">
  </div>
  <div class="row">
    <label for="network">対象ネットワーク</label>
    <select id="network">${networkOptions}</select>
  </div>
  ${networksNote}
  <div class="actions">
    <button class="save" id="save">保存</button>
    <span class="smsg" id="smsg"></span>
  </div>
  <p class="note">対象ネットワークが未選択の間は報告しません。保存するとすぐに1回観測します。</p>

  <h2>ルーターへの鍵登録</h2>
  <p>下の公開鍵をルーターの <span class="key">/etc/dropbear/authorized_keys</span> へ追加してください。</p>
  <div class="key">${key}</div>
  <a class="dl" href="/openwrt.pub" download>公開鍵をダウンロード</a>
  ${fingerprint}
</div>
<script>
  document.getElementById('save').addEventListener('click', async function () {
    var msg = document.getElementById('smsg');
    var networkValue = document.getElementById('network').value;
    msg.className = 'smsg';
    msg.textContent = '保存しています…';
    try {
      var response = await fetch('/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          routerAddress: document.getElementById('router').value,
          networkId: networkValue === '' ? null : Number(networkValue),
        }),
      });
      var body = await response.json().catch(function () { return {}; });
      if (!response.ok) throw new Error(body.error || ('HTTP ' + response.status));
      msg.textContent = '保存しました';
    } catch (error) {
      msg.className = 'smsg err';
      msg.textContent = '保存に失敗しました: ' + error.message;
    }
  });
</script>
</body>
</html>
`;
}

const MAX_BODY_BYTES = 64 * 1024;

function readJsonBody(request) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    request.on("error", () => resolve(null));
    request.on("end", () => {
      if (tooLarge) {
        resolve(null);
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        resolve(null);
      }
    });
  });
}

function sendJson(response, status, body) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

/**
 * 設定画面とメールスロットを兼ねる HTTP サーバ。
 * deps: { slot, client, observer, keypair, getSettings, saveSettings }
 * saveSettings(input) は検証・保存して保存後の設定を返し、
 * 不正な入力では例外を投げる。保存成功後は観測を1回回す
 * （応答を待たせない）。
 */
export function createWebServer({
  slot,
  client,
  observer,
  keypair,
  getSettings,
  saveSettings,
  onCycleDue = () => {},
}) {
  return http.createServer((request, response) => {
    void (async () => {
      try {
        if (request.method === "POST" && request.url === "/events") {
          const body = await readJsonBody(request);
          if (body === null) {
            sendJson(response, 400, {});
            return;
          }
          let result = { response: {}, cycleDue: false };
          try {
            result = slot.handleEvent(body) ?? result;
          } catch {
            result = { response: {}, cycleDue: false };
          }
          sendJson(response, 200, result.response ?? {});
          if (result.cycleDue) onCycleDue();
          return;
        }
        if (request.method === "POST" && request.url === "/settings") {
          const body = await readJsonBody(request);
          if (body === null) {
            sendJson(response, 400, { error: "JSON で送ってください" });
            return;
          }
          try {
            const settings = await saveSettings(body);
            sendJson(response, 200, { ok: true, settings });
            onCycleDue();
          } catch (error) {
            sendJson(response, 400, {
              error: error instanceof Error ? error.message : String(error),
            });
          }
          return;
        }
        if (request.method === "GET" && request.url === "/openwrt.pub") {
          if (!keypair?.publicKey) {
            response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
            response.end("public key is not ready\n");
            return;
          }
          response.writeHead(200, {
            "content-type": "text/plain; charset=utf-8",
            "content-disposition": 'attachment; filename="openwrt.pub"',
          });
          response.end(`${keypair.publicKey}\n`);
          return;
        }
        if (
          request.method === "GET" &&
          (request.url === "/" || request.url === "/index.html")
        ) {
          let networks = null;
          let networksError = null;
          try {
            networks = await client.listNetworks();
          } catch (error) {
            networksError =
              error instanceof Error ? error.message : String(error);
          }
          response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          response.end(
            buildPage({
              ...slot.state(),
              settings: getSettings(),
              networks,
              networksError,
              publicKey: keypair?.publicKey ?? null,
              fingerprint: keypair?.fingerprint ?? "",
              observer: observer.state(),
            }),
          );
          return;
        }
        response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        response.end("not found\n");
      } catch {
        if (!response.headersSent) {
          response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
        }
        response.end("internal error\n");
      }
    })();
  });
}
