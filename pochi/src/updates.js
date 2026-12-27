// パッケージアップデートチェック（2026-12-14 ユーザー決定）。
// 対象は Debian 系・RHEL 系（Fedora 含む）・Arch 系・OpenWrt のみで、
// 判定は対象ホストの /etc/os-release の ID / ID_LIKE（リモート
// コマンド側、src/ssh.js）。他ディストリでは項目自体を出さない。
// pochi から apt update / dnf makecache 等の更新系コマンドは
// 走らせず、各パッケージマネージャのキャッシュだけを見る。
// root 不要。
// 表示は「Package updates」map 1項目にまとめ、件数・再起動
// 要否・キャッシュ鮮度をラベル付きの行として並べる
// （2026-12-14 ユーザー決定。当初は Updates / Reboot /
// Package cache の独立項目で、一度 array 化した後に map へ
// 寄せた）。件数はラベルが単位を兼ねるので unit を付けず、
// キャッシュ鮮度は int + unit "days"、セキュリティ件数は
// 行を分けず件数行の警告メッセージに含める。
// 警告（alarm warning）は要素警報として、セキュリティ更新
// あり・再起動要・キャッシュ1週間以上未更新の行にだけ付ける。
// 通常アップデートのみでは警告しない（Arch はセキュリティ
// 区別が無いので件数行に警告を付けない）。古いキャッシュでは
// 件数自体が古い情報になるため鮮度も同じ項目で見せる。
//
// リモート出力（__UPDATES__ セクション）の形式:
//   family=debian|rhel|arch|openwrt|other
//   __UPD_LIST__
//   <各コマンドの生出力>
//   list-exit=<終了コード>（Arch は checkupdates の 2=更新なしを
//     0 に正規化済み）
//   __UPD_SECURITY__（RHEL のみ）
//   <dnf check-update --security の生出力>
//   security-exit=<終了コード>
//   __UPD_META__
//   reboot-file=yes|no（Debian）
//   needs-restarting-exit=<終了コード>（RHEL、ある場合のみ）
//   running-kernel=<uname -r>（RHEL / Arch）
//   installed-kernels=<空白区切りの版数列>（RHEL / Arch）
//   cache=<キャッシュの更新日時 epoch 秒>

const FAMILIES = new Set(["debian", "rhel", "arch", "openwrt"]);

/**
 * apt list --upgradable の出力から件数とセキュリティ件数を数える。
 * 行の形式は「パッケージ/スイート 版数 アーキテクチャ
 * [upgradable from: 旧版数]」。ヘッダ（Listing...）等は形式に
 * 合わないので自然に外れる。セキュリティはスイート名に
 * "security" を含む行（bookworm-security / jammy-security 等）。
 */
export function parseAptUpgradable(text) {
  let count = 0;
  let security = 0;
  for (const line of (text ?? "").split("\n")) {
    const match = /^\S+\/(\S+)\s+\S+\s+\S+\s+\[upgradable/.exec(line.trim());
    if (!match) continue;
    count += 1;
    if (match[1].includes("security")) security += 1;
  }
  return { count, security };
}

/**
 * dnf check-update の出力から件数を数える。行の形式は
 * 「パッケージ.アーキテクチャ 版数 リポジトリ」の3列。
 * "Obsoleting Packages" 以降（置き換え対象の列挙）は数えない。
 * 同じパッケージが複数版で並ぶことがあるので名前で重複を除く。
 * メタデータ鮮度の行など3列でない行は自然に外れる。
 */
export function parseDnfCheckUpdate(text) {
  const names = new Set();
  for (const line of (text ?? "").split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "Obsoleting Packages") break;
    const match = /^(\S+\.\S+)\s+\S+\s+\S+$/.exec(trimmed);
    if (match) names.add(match[1]);
  }
  return names.size;
}

/**
 * checkupdates / pacman -Qu の出力から件数を数える。行の形式は
 * 「パッケージ 旧版数 -> 新版数」（checkupdates）または
 * パッケージ名のみ（pacman -Qu）。Arch にセキュリティ区別は無い。
 */
export function parsePacmanUpdates(text) {
  let count = 0;
  for (const line of (text ?? "").split("\n")) {
    if (/^[A-Za-z0-9@._+-]+(\s+\S+\s+->\s+\S+)?$/.test(line.trim())) {
      count += 1;
    }
  }
  return count;
}

/**
 * OpenWrt の更新一覧から件数を数える。新しめの版（apk）は
 * 「パッケージ-版数 アーキテクチャ {由来} (ライセンス)
 * [upgradable from: 旧パッケージ-版数]」、旧来の版（opkg）は
 * 「パッケージ - 旧版数 - 新版数」の形式で、どちらの行も数える
 * （両形式に同時に合う行は無い）。セキュリティ区別は無い。
 */
export function parseOpenWrtUpgradable(text) {
  let count = 0;
  for (const line of (text ?? "").split("\n")) {
    const trimmed = line.trim();
    if (
      /^\S+\s+\S+\s+.*\[upgradable from: \S+\]$/.test(trimmed) ||
      /^\S+ - \S+ - \S+$/.test(trimmed)
    ) {
      count += 1;
    }
  }
  return count;
}

/**
 * カーネル版数などの比較。区切り（. - _ 等）で割って要素ごとに
 * 数値比較（両方数値のとき）または文字列比較する。rpmvercmp の
 * 完全再現ではなく、稼働カーネルとインストール済み最新版の
 * 新旧判定に足りる範囲の簡易比較。a > b なら正、a < b なら負。
 */
export function compareVersions(a, b) {
  const partsA = String(a).split(/[^0-9A-Za-z]+/).filter(Boolean);
  const partsB = String(b).split(/[^0-9A-Za-z]+/).filter(Boolean);
  const length = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < length; i += 1) {
    const partA = partsA[i];
    const partB = partsB[i];
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;
    if (/^\d+$/.test(partA) && /^\d+$/.test(partB)) {
      const diff = Number(partA) - Number(partB);
      if (diff !== 0) return diff;
    } else if (partA !== partB) {
      return partA < partB ? -1 : 1;
    }
  }
  return 0;
}

/**
 * 稼働カーネルとインストール済み版数列から再起動要否を決める。
 * インストール済みの最新版が稼働中より新しければ要再起動。
 * 材料が欠けていれば null（不明）。
 */
function rebootFromKernels(running, installed) {
  if (!running || !installed?.length) return null;
  const latest = [...installed].sort(compareVersions).at(-1);
  return compareVersions(latest, running) > 0;
}

/**
 * __UPDATES__ セクションを解釈して
 * {family, count, security, rebootRequired, cacheEpoch} を返す。
 * security は Arch では null（区別なし）、RHEL でセキュリティ
 * 取得に失敗したときも null（不明として警告材料にしない）。
 * rebootRequired は不明なら null。cacheEpoch は不明なら null。
 * 非対応ディストリ、コマンドが無い・失敗した（終了コード異常）
 * 場合は null（項目ごと省略。報告全体は失敗させない）。
 * 0件でも null にはしない（対応ディストリであることを
 * 見せるため）。
 */
export function parseUpdatesSection(text) {
  const subsections = { list: "", security: "", meta: "" };
  let family = null;
  let current = null;
  const exits = {};
  const meta = {};
  for (const line of (text ?? "").split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "__UPD_LIST__") current = "list";
    else if (trimmed === "__UPD_SECURITY__") current = "security";
    else if (trimmed === "__UPD_META__") current = "meta";
    else if (trimmed.startsWith("family=")) family = trimmed.slice(7);
    else if (/^(list-exit|security-exit)=\d+$/.test(trimmed)) {
      const [key, value] = trimmed.split("=");
      exits[key] = Number(value);
    } else if (current === "meta") {
      const eq = trimmed.indexOf("=");
      if (eq > 0) meta[trimmed.slice(0, eq)] = trimmed.slice(eq + 1).trim();
    } else if (current) {
      subsections[current] += `${line}\n`;
    }
  }
  if (!FAMILIES.has(family)) return null;

  let count;
  let security = null;
  if (family === "debian") {
    if (exits["list-exit"] !== 0) return null;
    ({ count, security } = parseAptUpgradable(subsections.list));
  } else if (family === "rhel") {
    // dnf check-update は更新ありで 100、なしで 0、それ以外は失敗。
    if (exits["list-exit"] !== 0 && exits["list-exit"] !== 100) return null;
    count = parseDnfCheckUpdate(subsections.list);
    if (exits["list-exit"] === 100 && count === 0) return null;
    if (exits["security-exit"] === 0 || exits["security-exit"] === 100) {
      security = parseDnfCheckUpdate(subsections.security);
    }
  } else if (family === "openwrt") {
    if (exits["list-exit"] !== 0) return null;
    count = parseOpenWrtUpgradable(subsections.list);
  } else {
    if (exits["list-exit"] !== 0) return null;
    count = parsePacmanUpdates(subsections.list);
  }

  let rebootRequired = null;
  if (family === "openwrt") {
    // 再起動要否の材料は無い（判定不能として行を出さない）。
  } else if (family === "debian") {
    if (meta["reboot-file"] === "yes") rebootRequired = true;
    else if (meta["reboot-file"] === "no") rebootRequired = false;
  } else {
    // needs-restarting -r は要再起動で 1、不要で 0。
    const needsRestarting = meta["needs-restarting-exit"];
    if (needsRestarting === "1") rebootRequired = true;
    else if (needsRestarting === "0") rebootRequired = false;
    else {
      const installed = (meta["installed-kernels"] ?? "")
        .split(/\s+/)
        .filter((token) => /\d/.test(token) && token.includes("."));
      rebootRequired = rebootFromKernels(meta["running-kernel"], installed);
    }
  }

  const cacheValue = /^\d+$/.test(meta.cache ?? "") ? Number(meta.cache) : null;
  const cacheEpoch = cacheValue > 0 ? cacheValue : null;
  // OpenWrt のキャッシュ（apk の APKINDEX / opkg のリスト）は
  // tmpfs 上で再起動で消える。キャッシュが無い状態の「0件」は
  // 更新なしと偽るので、項目ごと省略する。
  if (family === "openwrt" && cacheEpoch === null) return null;
  return { family, count, security, rebootRequired, cacheEpoch };
}

/** キャッシュ未更新の警告しきい値（1週間）。 */
export const PACKAGE_CACHE_STALE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * 「Package updates」map の items（ラベル→型付きスカラー）を作る。
 * 警告は要素警報として該当行にだけ付ける（トップレベル alarm
 * は付けない。集約は ouchi 側が最悪要素を代表にする）。
 * 行の順序は Updates → Reboot → Cache age（map の挿入順）。
 * - Updates: 数値型 {type:"int", value:150}。ラベルが単位を
 *   兼ねるので unit は付けない。0件でも行は出す（対応
 *   ディストリであることを見せるため）。セキュリティ件数は
 *   行を分けず、1件以上あれば件数行に警告を付け、メッセージに
 *   セキュリティ件数を含める。セキュリティ不明（Arch・取得
 *   失敗）では警告を付けない。
 * - Reboot: 要のときだけ {type:"short-string", value:"required"}
 *   を要素警報付きで出す。不要・判定不能では行自体を出さない。
 * - Cache age: 数値型 {type:"int", value:81, unit:"days"}。
 *   何日前だけを出し、日付は出さない。経過は暦日の差で、
 *   同日・未来日時は 0。日時不明なら行を出さない。7日以上
 *   未更新で警告（判定は pochi 側の現在時刻との差。対象
 *   ホストとの時計ずれは許容し、未来日時では警告しない）。
 * info が null（非対応ディストリ・取得失敗）なら null。
 */
export function packageUpdatesItems(info, nowMs = Date.now()) {
  if (!info) return null;
  const items = {};
  const updates = { type: "int", value: info.count };
  if (info.security > 0) {
    updates.alarm = {
      level: "warning",
      message: `セキュリティ更新 ${info.security}件`,
    };
  }
  items.Updates = updates;
  if (info.rebootRequired === true) {
    items.Reboot = {
      type: "short-string",
      value: "required",
      alarm: { level: "warning", message: "Reboot required" },
    };
  }
  if (info.cacheEpoch) {
    const date = new Date(info.cacheEpoch * 1000);
    const now = new Date(nowMs);
    const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const days = Math.max(
      0,
      Math.round((dayStart(now) - dayStart(date)) / 86400000),
    );
    const cacheAge = { type: "int", value: days, unit: "days" };
    if (nowMs - info.cacheEpoch * 1000 >= PACKAGE_CACHE_STALE_MS) {
      cacheAge.alarm = {
        level: "warning",
        message: "Package cache not updated for 7+ days",
      };
    }
    items["Cache age"] = cacheAge;
  }
  return items;
}
