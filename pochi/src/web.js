// pochi の案内ページ。3タブ構成（概要 / 初期設定 / 設定）:
// - 概要: 監視の方法の説明と「いまの状態」（接続状態・収集周期・
//   対象件数・前回の収集。pochi 本体の状態をリクエストごとに差し込む）
// - 初期設定: SSH 公開鍵の表示とダウンロード（従来の内容を移設）
// - 設定: SSH ユーザー名と送信項目の設定 GUI（src/settings.js の
//   設定を編集し、POST /settings で保存する）
// ページ本文の文言は固定で、公開鍵・フィンガープリント・状態・
// 設定の現在値だけが差し替わる。
import http from "node:http";
import {
  SETTING_ITEMS,
  DEFAULT_SSH_USER,
  defaultSettings,
} from "./settings.js";

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** 時刻（ms）を「たった今 / N秒前 / N分前 / N時間前 / N日前」にする。 */
export function formatRelativeTime(thenMs, nowMs) {
  if (!Number.isFinite(thenMs) || !Number.isFinite(nowMs)) return null;
  const seconds = Math.max(0, Math.floor((nowMs - thenMs) / 1000));
  if (seconds < 10) return "たった今";
  if (seconds < 60) return `${seconds}秒前`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}分前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}時間前`;
  return `${Math.floor(hours / 24)}日前`;
}

// tick は5秒間隔。3回分届いていなければ「接続中」とは言わない。
const TICK_ALIVE_MS = 15 * 1000;

/** 「いまの状態」の行（HTML）を組み立てる。state が無ければ ― で埋める。 */
function buildStateRows(state) {
  const now = state?.now ?? Date.now();
  const tickAt = state?.tickReceivedAt ?? null;
  let connection;
  if (tickAt && now - tickAt <= TICK_ALIVE_MS) {
    connection = `<span class="ok">接続中</span>（ouchi.local から tick を受信しています）`;
  } else if (tickAt) {
    connection = `tick が届いていません（最終の受信は ${escapeHtml(formatRelativeTime(tickAt, now) ?? "―")}）`;
  } else if (state) {
    connection = "未接続（ouchi.local からの tick を待っています）";
  } else {
    connection = "―";
  }
  const cycle = state
    ? `${state.intervalSeconds}秒（${state.ticksPerCycle} tick）`
    : "―";
  const targets =
    state && Number.isInteger(state.targetCount) ? `${state.targetCount}件` : "―";
  const lastCycle = state?.lastCycleAt
    ? (formatRelativeTime(state.lastCycleAt, now) ?? "―")
    : state
      ? "まだ収集していません"
      : "―";
  return [
    ["接続状態", connection],
    ["収集周期", escapeHtml(cycle)],
    ["対象デバイス", escapeHtml(targets)],
    ["前回の収集", escapeHtml(lastCycle)],
  ]
    .map(([label, value]) => `      <tr><th>${label}</th><td>${value}</td></tr>`)
    .join("\n");
}

/**
 * 案内ページの HTML を組み立てる。
 * state: {tickReceivedAt, intervalSeconds, ticksPerCycle, targetCount,
 *         lastCycleAt, now?}（「いまの状態」用、省略可）
 * settingsData: {items, current, defaults}（設定タブの初期値。
 *         items は SETTING_ITEMS 形式の定義、current / defaults は
 *         settings オブジェクト。省略時は既定値で組み立てる）
 */
export function buildPage({ publicKey, fingerprint, state = null, settingsData = null }) {
  const key = publicKey ? escapeHtml(publicKey) : "（公開鍵がまだ生成されていません）";
  const fp = fingerprint ? escapeHtml(fingerprint) : "";
  const data = settingsData ?? {
    items: SETTING_ITEMS,
    current: defaultSettings(),
    defaults: defaultSettings(),
  };
  // 初期設定タブの案内に出す SSH ユーザー名は、設定の現在値に合わせる。
  const setupUser = escapeHtml(data.current?.sshUser ?? DEFAULT_SSH_USER);
  // 設定タブの JS が読む初期値。項目名など自前の値しか含まないが、
  // script タグを閉じられないよう "<" をエスケープしておく。
  const settingsJson = JSON.stringify(data).replace(/</g, "\\u003c");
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

  /* タブ */
  .tabbar { display: flex; gap: 2px; margin: 18px 0 4px; border-bottom: 1px solid #e3e3ec; }
  .tabbar button { border: none; background: none; font-family: inherit; font-size: 13.5px; padding: 8px 16px; cursor: pointer; color: #777; border-bottom: 3px solid transparent; margin-bottom: -1px; }
  .tabbar button.active { color: #3c379e; font-weight: 700; border-bottom-color: #6259d8; }
  .panel { display: none; }
  .panel.active { display: block; }

  /* いまの状態 */
  table.state { border-collapse: collapse; margin-top: 6px; }
  table.state th, table.state td { font-size: 13px; line-height: 1.7; text-align: left; padding: 2px 18px 2px 0; vertical-align: top; }
  table.state th { color: #3c379e; font-weight: 600; white-space: nowrap; }
  .ok { color: #2e7d32; font-weight: 600; }

  /* 設定タブ */
  .sshrow { display: flex; align-items: center; gap: 10px; margin-top: 6px; }
  .sshrow label { font-size: 13px; font-weight: 600; white-space: nowrap; }
  .sshrow input[type="text"] { font-family: inherit; font-size: 13px; padding: 6px 10px; border-radius: 6px; border: 1px solid #d8d8e4; background: #fff; color: #222; width: 200px; }
  /* 項目の表はステータス / スペックの2表とも項目列 150px 固定で、
     「送る」列の x 位置を揃える（承認済みモックどおり）。 */
  table.stable { border-collapse: collapse; table-layout: fixed; width: 100%; font-size: 13px; }
  table.stable th, table.stable td { padding: 5px 6px; text-align: left; vertical-align: middle; border-top: 1px solid #eeeef4; }
  table.stable thead th { border-top: none; color: #777; font-size: 11.5px; font-weight: 600; }
  table.stable td.nm { font-weight: 600; }
  table.stable tbody tr.off td { opacity: 0.45; }
  table.stable input[type="checkbox"] { width: 16px; height: 16px; accent-color: #6259d8; }
  /* しきい値の入力欄と単位は1行に収める（折り返すと行高が崩れる）。
     入力欄は border-box で幅を確定させ、列幅（82px - 左右 padding
     12px = 70px）の中に 52px + 単位が入る寸法にしてある。 */
  table.stable td.th { white-space: nowrap; }
  table.stable input[type="number"] { box-sizing: border-box; width: 52px; font-family: inherit; font-size: 12.5px; padding: 4px 6px; border-radius: 6px; border: 1px solid #d8d8e4; color: #222; vertical-align: middle; }
  table.stable .unit { font-size: 12px; color: #777; margin-left: 3px; vertical-align: middle; }
  .sactions { display: flex; gap: 8px; align-items: center; margin-top: 14px; }
  button.save { background: #6259d8; color: #fff; border: none; border-radius: 8px; padding: 7px 18px; font-size: 13px; font-family: inherit; cursor: pointer; }
  button.reset { background: #f6f6fa; color: #222; border: 1px solid #d8d8e4; border-radius: 8px; padding: 7px 14px; font-size: 13px; font-family: inherit; cursor: pointer; }
  .smsg { font-size: 12px; color: #777; }
  .smsg.err { color: #c62828; }
</style>
</head>
<body>
<div class="sheet">
  <div class="brand">pochi<span class="dot">.local</span></div>

  <div class="tabbar" id="tabbar">
    <button data-tab="overview" class="active">概要</button>
    <button data-tab="setup">初期設定</button>
    <button data-tab="settings">設定</button>
  </div>

  <!-- 概要 -->
  <div class="panel active" id="panel-overview">
    <p>pochi.local はデバイスの死活監視と情報収集を行うプログラムです。<br>
    監視対象のデバイスの情報は ouchi.local から取得します。</p>

    <h2>監視の方法</h2>
    <p>pochi は以下の監視方法を、上から順番に実施します。<br>
    正常に情報が入手できた時点で、以降の監視方法は実施しません。</p>
    <h3>1. SSH</h3>
    <p>SSH で接続して CPU・メモリ・ディスクを読み取ります。</p>
    <h3>2. ping</h3>
    <p>上記の方法で情報が入手できない場合に限り、ping で死活だけを確認します。ping にも応答がない場合は、到達できないものとして ouchi へ報告します。</p>

    <h2>いまの状態</h2>
    <table class="state">
${buildStateRows(state)}
    </table>
  </div>

  <!-- 初期設定 -->
  <div class="panel" id="panel-setup">
    <h2>デバイスの初期設定</h2>
    <p>以下のいずれか1つを行ってください。</p>
    <h3>SSH</h3>
    <p>${setupUser} ユーザーを作成し、下の公開鍵を登録してください。</p>
    <div class="key">${key}</div>
    <a class="dl" href="/pochi.pub" download>公開鍵をダウンロード</a>
    <p class="note">フィンガープリント: ${fp}</p>
    <h3>ping</h3>
    <p>ping を受け入れるようにファイアウォールを調整してください。</p>
  </div>

  <!-- 設定 -->
  <div class="panel" id="panel-settings">
    <h2>SSH の設定</h2>
    <div class="sshrow">
      <label for="sshuser">ユーザー名</label>
      <input type="text" id="sshuser" autocomplete="off" spellcheck="false">
    </div>

    <h2>ステータス</h2>
    <table class="stable" id="stable-status">
      <colgroup><col style="width:150px"><col style="width:52px"><col style="width:52px"><col style="width:82px"><col style="width:82px"><col></colgroup>
      <thead><tr><th>項目</th><th>送る</th><th>重要</th><th>警告</th><th>異常</th><th></th></tr></thead>
      <tbody id="srows-status"></tbody>
    </table>

    <h2>スペック</h2>
    <table class="stable" id="stable-spec">
      <colgroup><col style="width:150px"><col style="width:52px"><col></colgroup>
      <thead><tr><th>項目</th><th>送る</th><th></th></tr></thead>
      <tbody id="srows-spec"></tbody>
    </table>

    <div class="sactions">
      <button class="save" id="ssave">保存</button>
      <button class="reset" id="sreset">デフォルトに戻す</button>
      <span class="smsg" id="smsg"></span>
    </div>
  </div>
</div>

<script type="application/json" id="pochi-settings-data">${settingsJson}</script>
<script>
  // タブ切り替え。URL アンカー（#overview / #setup / #settings）で
  // 開くタブを指定でき、タブを切り替えるとアンカーも追随する。
  // アンカーが無い・未知の場合は概要タブ。
  var TABS = ['overview', 'setup', 'settings'];
  var tabbar = document.getElementById('tabbar');
  function selectTab(name) {
    if (TABS.indexOf(name) < 0) name = 'overview';
    tabbar.querySelectorAll('button').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === name); });
    document.querySelectorAll('.panel').forEach(function (p) { p.classList.toggle('active', p.id === 'panel-' + name); });
  }
  function selectTabFromHash() {
    selectTab(window.location.hash.replace(/^#/, ''));
  }
  tabbar.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-tab]');
    if (!btn) return;
    selectTab(btn.dataset.tab);
    if (window.location.hash !== '#' + btn.dataset.tab) {
      window.location.hash = btn.dataset.tab;
    }
  });
  window.addEventListener('hashchange', selectTabFromHash);
  selectTabFromHash();

  // 設定タブ
  var DATA = JSON.parse(document.getElementById('pochi-settings-data').textContent);
  var UNITS = { percent: '%', temp: '℃' };
  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  var state = clone(DATA.current);
  var statusRowsEl = document.getElementById('srows-status');
  var specRowsEl = document.getElementById('srows-spec');
  var msgEl = document.getElementById('smsg');

  // SSH の設定（ユーザー名）。項目の表とは別枠で、state の sshUser に持つ。
  var sshUserEl = document.getElementById('sshuser');
  sshUserEl.value = state.sshUser || '';
  sshUserEl.addEventListener('input', function () { state.sshUser = sshUserEl.value; });

  function numInput(val, disabled, onchange) {
    var inp = document.createElement('input');
    inp.type = 'number'; inp.value = val; inp.disabled = disabled;
    inp.addEventListener('change', function () { onchange(Number(inp.value)); });
    return inp;
  }
  function checkbox(checked, disabled, onchange) {
    var cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = checked; cb.disabled = disabled;
    cb.addEventListener('change', function () { onchange(cb.checked); });
    return cb;
  }
  function cell(text) {
    var td = document.createElement('td');
    if (text !== undefined) td.textContent = text;
    return td;
  }
  function renderSettings() {
    statusRowsEl.innerHTML = '';
    specRowsEl.innerHTML = '';
    DATA.items.forEach(function (def) {
      var name = def.name;
      var item = state.items[name];
      var row = document.createElement('tr');
      if (!item.enabled) row.className = 'off';
      var nm = cell(name); nm.className = 'nm';
      row.appendChild(nm);
      var sendCell = cell();
      sendCell.appendChild(checkbox(item.enabled, false, function (v) {
        item.enabled = v; renderSettings();
      }));
      row.appendChild(sendCell);
      if (def.group === 'status') {
        var impCell = cell();
        impCell.appendChild(checkbox(!!item.important, !item.enabled, function (v) {
          item.important = v;
        }));
        row.appendChild(impCell);
        if (def.threshold) {
          var th = state.thresholds[name];
          var unitText = UNITS[def.threshold] || '';
          var thresholdCell = function (value, onchange) {
            var td = cell();
            td.className = 'th';
            td.appendChild(numInput(value, !item.enabled, onchange));
            var unit = document.createElement('span');
            unit.className = 'unit'; unit.textContent = unitText;
            td.appendChild(unit);
            return td;
          };
          row.appendChild(thresholdCell(th.warn, function (v) { th.warn = v; }));
          row.appendChild(thresholdCell(th.err, function (v) { th.err = v; }));
        } else {
          row.appendChild(cell(''));
          row.appendChild(cell(''));
        }
        row.appendChild(cell(''));
        statusRowsEl.appendChild(row);
      } else {
        row.appendChild(cell(''));
        specRowsEl.appendChild(row);
      }
    });
  }
  renderSettings();

  function showMessage(text, isError) {
    msgEl.textContent = text;
    msgEl.className = 'smsg' + (isError ? ' err' : '');
  }
  document.getElementById('ssave').addEventListener('click', function () {
    if (!/^[a-z][a-z0-9_-]{0,31}$/.test(state.sshUser || '')) {
      showMessage('SSH ユーザー名は英小文字で始まる英数字・_・-（32文字まで）で指定してください', true);
      return;
    }
    var bad = null;
    DATA.items.forEach(function (def) {
      if (!def.threshold) return;
      var th = state.thresholds[def.name];
      if (state.items[def.name].enabled && !(th.warn < th.err)) bad = def.name;
    });
    if (bad) {
      showMessage(bad + ' のしきい値は warning < err にしてください', true);
      return;
    }
    fetch('/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(state),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (!res.ok) throw new Error(body.error || ('保存に失敗しました（HTTP ' + res.status + '）'));
        showMessage('保存しました。次の見回りから反映されます', false);
      });
    }).catch(function (error) {
      showMessage(error.message || '保存に失敗しました', true);
    });
  });
  document.getElementById('sreset').addEventListener('click', function () {
    state = clone(DATA.defaults);
    sshUserEl.value = state.sshUser || '';
    showMessage('', false);
    renderSettings();
  });
</script>
</body>
</html>
`;
}

const MAX_EVENT_BODY_BYTES = 64 * 1024;

/** リクエストボディを JSON として読む。大きすぎる・解釈できない場合は null。 */
function readJsonBody(request) {
  return new Promise((resolve) => {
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

/**
 * 案内ページと公開鍵ファイルを配る HTTP サーバ。プラグイン基盤の
 * メールスロットとして POST /events も受け付ける（slotHandler が
 * 与えられた場合のみ）。slotHandler(body) は { response, cycleDue }
 * を返し、応答を返し終えてから onCycleDue を呼ぶ（重い処理は
 * 応答の後ろで、という tick 応答の契約のため）。
 * stateProvider / settingsProvider が与えられた場合は、ページを
 * リクエストごとに現在値で組み立てる。saveSettingsHandler が
 * 与えられた場合は POST /settings で設定保存を受け付け、
 * ハンドラが例外にしたら 400 で理由を返す。
 * fileCallbackHandler が与えられた場合は、レジストリ指定ファイル
 * のコールバック（GET /file/... ・ /log/...）も受け付ける。
 * ハンドラはリクエストパスを受け取り {status, content?} を返す
 * （許可リストの照合と SSH 取得はハンドラ側＝本体の責務で、
 * ここは HTTP への写像だけを行う）。
 */
export function createWebServer({
  publicKey,
  fingerprint,
  slotHandler = null,
  onCycleDue = null,
  stateProvider = null,
  settingsProvider = null,
  saveSettingsHandler = null,
  fileCallbackHandler = null,
}) {
  const renderPage = () => {
    let state = null;
    let settingsData = null;
    try {
      state = stateProvider?.() ?? null;
    } catch {
      state = null;
    }
    try {
      settingsData = settingsProvider?.() ?? null;
    } catch {
      settingsData = null;
    }
    return buildPage({ publicKey, fingerprint, state, settingsData });
  };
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
    if (request.method === "POST" && request.url === "/settings" && saveSettingsHandler) {
      void (async () => {
        const body = await readJsonBody(request);
        if (body === null) {
          response.writeHead(400, { "content-type": "application/json" });
          response.end(JSON.stringify({ error: "リクエストボディが JSON ではありません" }));
          return;
        }
        try {
          await saveSettingsHandler(body);
          response.writeHead(200, { "content-type": "application/json" });
          response.end(JSON.stringify({ ok: true }));
        } catch (error) {
          response.writeHead(400, { "content-type": "application/json" });
          response.end(
            JSON.stringify({
              error: error instanceof Error ? error.message : "設定を保存できませんでした",
            }),
          );
        }
      })();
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
    if (request.url === "/" || request.url === "/index.html") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(renderPage());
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
