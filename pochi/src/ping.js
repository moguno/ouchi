// 到達性チェック。方法（ping）の選択も重大度の判断も pochi の責任で、
// ouchi は関与しない（2026-12-05 確定設計）。
import { execFile } from "node:child_process";

/** ping の出力からパケットロス率（%）を取り出す。取れなければ null。 */
export function parsePingLoss(stdout) {
  const match = /([0-9]+(?:\.[0-9]+)?)%\s*packet loss/.exec(stdout ?? "");
  return match ? Number(match[1]) : null;
}

/**
 * ping を実行する。戻り値は以下のいずれか:
 * - {kind: "result", lossPercent} 実行できて結果が取れた
 * - {kind: "unavailable", reason} ping 自体が実行できない（権限・未導入）。
 *   この場合は対象のせいではないので、監視報告は送らない。
 */
export function runPing(ip, { count = 3, timeoutSeconds = 2, exec = execFile } = {}) {
  return new Promise((resolve) => {
    exec(
      "ping",
      ["-c", String(count), "-W", String(timeoutSeconds), "-q", ip],
      { timeout: (count * timeoutSeconds + 5) * 1000 },
      (error, stdout, stderr) => {
        const text = `${stdout ?? ""}\n${stderr ?? ""}`;
        if (/Operation not permitted|operation not permitted|Permission denied/.test(text)) {
          resolve({ kind: "unavailable", reason: "ping の実行権限がありません (CAP_NET_RAW が必要)" });
          return;
        }
        if (error && error.code === "ENOENT") {
          resolve({ kind: "unavailable", reason: "ping コマンドが見つかりません" });
          return;
        }
        const loss = parsePingLoss(text);
        if (loss === null) {
          resolve({
            kind: "unavailable",
            reason: `ping の出力を解釈できませんでした: ${text.trim().slice(0, 120)}`,
          });
          return;
        }
        resolve({ kind: "result", lossPercent: loss });
      },
    );
  });
}

/** ロス率から監視レベルを決める。全損=err、一部ロス=warning、無損=healthy。 */
export function levelForPingLoss(lossPercent) {
  if (lossPercent >= 100) return "err";
  if (lossPercent > 0) return "warning";
  return "healthy";
}
