// SSH 用の鍵ペア管理。pochi（pochi/src/keys.js）と同じ作法:
// プラグインのデータ領域（ボリューム）に鍵を保持し、初回起動時に
// ed25519 鍵ペアを生成して以降はそれを使い続ける。公開鍵は
// 設定画面で表示・ダウンロードできる（ルーターの
// /etc/dropbear/authorized_keys へ追加する作業は各自で行う）。
// 資格情報はこの専用鍵のみで、パスワード認証へは落ちない。
import { execFile } from "node:child_process";
import { mkdir, readFile, access } from "node:fs/promises";
import path from "node:path";

function run(exec, file, args) {
  return new Promise((resolve, reject) => {
    exec(file, args, (error, stdout, stderr) => {
      if (error) reject(new Error(`${file} の実行に失敗しました: ${stderr || error.message}`));
      else resolve(stdout ?? "");
    });
  });
}

async function exists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * 鍵ペアを用意する。戻り値 {keyPath, publicKey, fingerprint}。
 * 生成・読み取りに失敗した場合は null（呼び出し側は観測を止め、
 * 設定画面にその旨を出す）。
 */
export async function ensureKeypair(dataDir, { exec = execFile } = {}) {
  const keyPath = path.join(dataDir, "id_ed25519");
  const pubPath = `${keyPath}.pub`;
  try {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    if (!(await exists(keyPath))) {
      await run(exec, "ssh-keygen", ["-t", "ed25519", "-f", keyPath, "-N", "", "-C", "openwrt@ouchi-openwrt"]);
    }
    const publicKey = (await readFile(pubPath, "utf8")).trim();
    let fingerprint = "";
    try {
      const out = await run(exec, "ssh-keygen", ["-lf", pubPath]);
      fingerprint = out.trim().split(/\s+/)[1] ?? "";
    } catch {
      fingerprint = "";
    }
    return { keyPath, publicKey, fingerprint };
  } catch {
    return null;
  }
}
