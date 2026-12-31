// SSH 方式の情報取得。接続ユーザーは pochi 全体の設定で決まる
// （既定 ouchi、設定タブで変更可。デバイスごとの設定は持たない）。
// システムの ssh クライアントを子プロセスで使うことで
// npm 依存ゼロを保つ。
import { execFile } from "node:child_process";
import { cpuUsagePercent, cpuIowaitPercent, buildReportFromValues } from "./metrics.js";
import { iconForOs } from "./os-icons.js";
import { parseSshPort, parseJumpRoute } from "./ouchi.js";
import { FILE_MAX_BYTES, LOG_TAIL_LINES } from "./files.js";
import { parseUpdatesSection } from "./updates.js";

// 1回の SSH セッションで CPU を2回読む（差分で使用率を出す）。
// IOWait（iowait 率）もこの全体行の内訳から同じ差分で出す。
// df は -T（fstype 付き）-P（POSIX形式）-B1（バイト単位）。
// BusyBox df（OpenWrt 等）は -B1 を受け付けないので、失敗したら
// -k（KiB 単位）へ倒す。単位はヘッダ行で判別する（parseDf）。
// 静的情報として /etc/os-release、uname -r、/proc/cpuinfo、nproc も読む。
// ホスト名は hostname -f の FQDN をそのまま使い、取れなければ
// /proc/sys/kernel/hostname の短い名前に倒す。
// /proc/device-tree/model（ボード名）も読むが、CPU model とは別キー
// （Board）として報告する。SSH 経路は x86 でも使う汎用経路なので、
// ボード名を CPU model と読み替えるような解釈は混ぜない。末尾の NUL を
// 除き、次のマーカーと行が繋がらないよう echo で改行を足す。
// USB は /sys/bus/usb/devices/ の sysfs を直接読む（lsusb は usbutils
// 依存なので使わない）。デバイスは1デバイス1行で
// product|manufacturer|idVendor|デバイス名|speed。speed（交渉済みの
// 実速度 Mbps）を USB バージョンに読み替えて角括弧で名前の前に
// 付ける。クラスはデバイス全体の bDeviceClass ではなく、各
// インターフェースの bInterfaceClass を別セクションで読み
// （1インターフェース1行で デバイス名|bInterfaceClass|
// bInterfaceProtocol）、文字列ではなくアイコンで表す。複合デバイスは
// クラスごとに項目を分ける（値の文字列は同じで、アイコンだけが違う
// 項目が並ぶ）。
// ストレージの型番は /sys/block/<dev>/device/model（SATA・NVMe 共通）
// を読み、無い場合（MMC/SD）は device/name に倒す。容量は
// /sys/block/<dev>/size（512バイトセクタ数）から換算して型番の後ろに
// 併記する。種類アイコンを決めるため device/type（SCSI デバイス種別）と
// queue/rotational（回転体かどうか）も読む。loop・ram は対象外。
// 1デバイス1行で デバイス名|型番|セクタ数|デバイス種別|rotational。
// 機種名は DMI の /sys/class/dmi/id/product_name をそのまま読む
// （メーカー名の前置などの整形はしない）。
// 温度とファンは /sys/class/hwmon/hwmon*/ の temp*_input（ミリ℃）と
// fan*_input（RPM）を読む。1センサー1行で
// 種別|チップ名|番号|ラベル|値。hwmon が無い・読めない環境では
// 行が出ないだけで、センサーなしとして扱う。
// 物理 NIC は /sys/class/net/<iface>/ の operstate・speed（Mbps）・
// duplex を読む（ethtool は使わない）。対象は device リンクのある
// インターフェースだけ（bridge・veth 等の仮想は除外。virtio 等の
// 仮想マシン用 NIC は device を持つので対象になる）。1インターフェース
// 1行で 名前|operstate|speed|duplex。speed / duplex は down 時や
// Wi-Fi 等で読めない・存在しないことがあるので、読めなければ空欄に
// して行自体は出す（部分取得）。
// 開いているポートは /proc/net/tcp・tcp6・udp・udp6 をそのまま読む
// （ss / netstat は使わない）。TCP は LISTEN 状態（st=0A）のみ、UDP は
// 接続先が未指定のバインド済みソケットのみを対象にし、lo 向け
// バインド（127.0.0.0/8、::1）は Node 側で除外する。プロセス名は
// 他ユーザーのプロセスが見えないため付けない。
// プロセス Top3 は /proc/<pid>/stat を1秒空けて2回読み、jiffies の
// 差分で CPU を、2回目の読み取り時点の /proc/<pid>/status の VmRSS
// でメモリを出す。stat は1プロセス1行でそのまま運び、
// comm の切り出しや名前での合算は Node 側で行う。RSS は
// 1プロセス1行で pid|kB。カーネルスレッド（cmdline が空 = stat の
// flags に PF_KTHREAD が立つもの）は Node 側で除外する。
// リモートコマンドはセクション（マーカー単位）の部品で持ち、
// 設定で有効な項目に対応する部品だけを組み立てる（無効な項目は
// 取得自体を省く）。全項目有効なら従来どおりの全面コマンドになる。
// /proc/stat の全体行は CPU 本体だけでなく Top CPU の正規化
// （全体 jiffies 差分）と IOWait の内訳（iowait フィールド）にも
// 要るので、3項目を担当にする。IOWait は全体行の内訳利用だけ
// なので、専用の読み取りは増やさない。
const PROCESS_STAT_LOOP =
  "for d in /proc/[0-9]*; do s=$(cat \"$d/stat\" 2>/dev/null); [ -n \"$s\" ] && printf 'S|%s\\n' \"$s\"; done";
// パッケージアップデートチェック（src/updates.js）。対象は
// Debian 系・RHEL 系・Arch 系・OpenWrt のみで、/etc/os-release の
// ID / ID_LIKE で振り分ける。更新系コマンド（apt update 等）は
// 走らせずキャッシュだけを見る。コマンドの生出力と終了コード、
// 再起動要否の材料、キャッシュ更新日時を運び、解釈は Node 側。
// 失敗しても全体の終了コードを汚さないよう末尾は true で締める。
const UPDATES_COMMAND = [
  "echo __UPDATES__",
  ". /etc/os-release 2>/dev/null",
  "case \" ${ID:-} ${ID_LIKE:-} \" in *\" debian \"*|*\" ubuntu \"*) fam=debian;; *\" rhel \"*|*\" fedora \"*|*\" centos \"*) fam=rhel;; *\" arch \"*) fam=arch;; *\" openwrt \"*) fam=openwrt;; *) fam=other;; esac",
  "echo \"family=$fam\"",
  "if [ \"$fam\" = debian ]; then echo __UPD_LIST__; apt list --upgradable 2>/dev/null; echo \"list-exit=$?\"; echo __UPD_META__; if [ -e /var/run/reboot-required ]; then echo reboot-file=yes; else echo reboot-file=no; fi; echo \"cache=$(stat -c %Y /var/lib/apt/lists 2>/dev/null)\"",
  "elif [ \"$fam\" = rhel ]; then echo __UPD_LIST__; dnf check-update --cacheonly -q 2>/dev/null; echo \"list-exit=$?\"; echo __UPD_SECURITY__; dnf check-update --cacheonly --security -q 2>/dev/null; echo \"security-exit=$?\"; echo __UPD_META__; if command -v needs-restarting >/dev/null 2>&1; then needs-restarting -r >/dev/null 2>&1; echo \"needs-restarting-exit=$?\"; fi; echo \"running-kernel=$(uname -r)\"; echo \"installed-kernels=$(rpm -q kernel --qf '%{VERSION}-%{RELEASE}.%{ARCH} ' 2>/dev/null)\"; echo \"cache=$(stat -c %Y /var/cache/dnf 2>/dev/null)\"",
  "elif [ \"$fam\" = arch ]; then echo __UPD_LIST__; if command -v checkupdates >/dev/null 2>&1; then checkupdates 2>/dev/null; e=$?; [ \"$e\" = 2 ] && e=0; echo \"list-exit=$e\"; else pacman -Qu 2>/dev/null; echo \"list-exit=$?\"; fi; echo __UPD_META__; echo \"running-kernel=$(uname -r)\"; echo \"installed-kernels=$(ls /usr/lib/modules 2>/dev/null | tr '\\n' ' ')\"; echo \"cache=$(stat -c %Y /var/lib/pacman/sync 2>/dev/null)\"",
  // OpenWrt は版により apk（新）/ opkg（旧）。stat が無い環境
  // なのでキャッシュ日時は date -r で取り、索引ファイルの
  // 最新のものを運ぶ（キャッシュが無ければ空で、Node 側が
  // 項目ごと省略する）。
  "elif [ \"$fam\" = openwrt ]; then echo __UPD_LIST__; if command -v apk >/dev/null 2>&1; then apk list --upgradable 2>/dev/null; echo \"list-exit=$?\"; echo __UPD_META__; echo \"cache=$(for f in /var/cache/apk/APKINDEX.*.tar.gz; do [ -e \"$f\" ] && date -r \"$f\" +%s; done | sort -n | tail -1)\"; elif command -v opkg >/dev/null 2>&1; then opkg list-upgradable 2>/dev/null; echo \"list-exit=$?\"; echo __UPD_META__; echo \"cache=$(for f in /var/opkg-lists/*; do [ -e \"$f\" ] && date -r \"$f\" +%s; done | sort -n | tail -1)\"; else echo list-exit=127; echo __UPD_META__; fi; fi",
  "true",
].join("; ");
const REMOTE_SEGMENTS = [
  { items: ["CPU", "Top CPU", "IOWait"], command: "echo __STAT1__; grep '^cpu ' /proc/stat; sleep 1" },
  { items: ["CPU", "Top CPU", "IOWait"], command: "echo __STAT2__; grep '^cpu ' /proc/stat" },
  { items: ["Top CPU"], command: `echo __PROC1__; ${PROCESS_STAT_LOOP}; sleep 1` },
  { items: ["Top CPU", "Top Memory"], command: `echo __PROC2__; ${PROCESS_STAT_LOOP}` },
  { items: ["Top Memory"], command: "for d in /proc/[0-9]*; do pid=${d#/proc/}; r=$(awk '/^VmRSS:/{print $2}' \"$d/status\" 2>/dev/null); [ -n \"$r\" ] && printf 'R|%s|%s\\n' \"$pid\" \"$r\"; done" },
  { items: ["Memory", "Swap"], command: "echo __MEM__; cat /proc/meminfo" },
  { items: ["OS"], command: "echo __OS__; cat /etc/os-release 2>/dev/null" },
  { items: ["Kernel"], command: "echo __UNAME__; uname -r" },
  { items: ["Machine"], command: "echo __MACHINE__; cat /sys/class/dmi/id/product_name 2>/dev/null" },
  { items: ["Hostname"], command: "echo __HOSTNAME__; cat /proc/sys/kernel/hostname 2>/dev/null; echo __FQDN__; hostname -f 2>/dev/null" },
  { items: ["CPU model", "Cores"], command: "echo __CPUINFO__; cat /proc/cpuinfo" },
  { items: ["Threads"], command: "echo __NPROC__; nproc" },
  { items: ["Board"], command: "echo __DTMODEL__; cat /proc/device-tree/model 2>/dev/null | tr -d '\\000'; echo" },
  { items: ["USB"], command: "echo __USB__; for d in /sys/bus/usb/devices/*/; do dev=${d%/}; dev=${dev##*/}; printf '%s|%s|%s|%s|%s\\n' \"$(cat \"$d/product\" 2>/dev/null)\" \"$(cat \"$d/manufacturer\" 2>/dev/null)\" \"$(cat \"$d/idVendor\" 2>/dev/null)\" \"$dev\" \"$(cat \"$d/speed\" 2>/dev/null)\"; done" },
  { items: ["USB"], command: "echo __USBIF__; for i in /sys/bus/usb/devices/*:*/; do dev=${i%/}; dev=${dev##*/}; dev=${dev%%:*}; printf '%s|%s|%s\\n' \"$dev\" \"$(cat \"$i/bInterfaceClass\" 2>/dev/null)\" \"$(cat \"$i/bInterfaceProtocol\" 2>/dev/null)\"; done" },
  { items: ["Storage"], command: "echo __STORAGE__; for d in /sys/block/*/; do dev=${d%/}; dev=${dev##*/}; case \"$dev\" in loop*|ram*) continue;; esac; m=$(cat \"$d/device/model\" 2>/dev/null); [ -z \"$m\" ] && m=$(cat \"$d/device/name\" 2>/dev/null); s=$(cat \"$d/size\" 2>/dev/null); t=$(cat \"$d/device/type\" 2>/dev/null); r=$(cat \"$d/queue/rotational\" 2>/dev/null); printf '%s|%s|%s|%s|%s\\n' \"$dev\" \"$m\" \"$s\" \"$t\" \"$r\"; done" },
  { items: ["Temp", "Fans"], command: "echo __HWMON__; for h in /sys/class/hwmon/hwmon*/; do name=$(cat \"$h/name\" 2>/dev/null); for f in \"$h\"temp*_input; do [ -e \"$f\" ] || continue; b=${f%_input}; printf 'temp|%s|%s|%s|%s\\n' \"$name\" \"${b##*temp}\" \"$(cat \"${b}_label\" 2>/dev/null)\" \"$(cat \"$f\" 2>/dev/null)\"; done; for f in \"$h\"fan*_input; do [ -e \"$f\" ] || continue; b=${f%_input}; printf 'fan|%s|%s|%s|%s\\n' \"$name\" \"${b##*fan}\" \"$(cat \"${b}_label\" 2>/dev/null)\" \"$(cat \"$f\" 2>/dev/null)\"; done; done" },
  { items: ["NIC"], command: "echo __NIC__; for d in /sys/class/net/*/; do [ -e \"$d/device\" ] || continue; n=${d%/}; n=${n##*/}; printf '%s|%s|%s|%s\\n' \"$n\" \"$(cat \"$d/operstate\" 2>/dev/null)\" \"$(cat \"$d/speed\" 2>/dev/null)\" \"$(cat \"$d/duplex\" 2>/dev/null)\"; done" },
  // tcp6 / udp6 は IPv6 無効環境に無いことがある。cat の失敗で
  // コマンド全体の終了コードが非0になると収集失敗扱いになるので、
  // || true で握る（読めた分だけがセクションに入る）。
  { items: ["TCP ports"], command: "echo __TCPPORTS__; cat /proc/net/tcp /proc/net/tcp6 2>/dev/null || true" },
  { items: ["UDP ports"], command: "echo __UDPPORTS__; cat /proc/net/udp /proc/net/udp6 2>/dev/null || true" },
  // Package updates（件数・セキュリティ件数・再起動要否・
  // キャッシュ鮮度）は1セクションで材料を取る。
  { items: ["Package updates"], command: UPDATES_COMMAND },
  {
    items: ["Disks"],
    command:
      "echo __DF__; df -PT -B1 2>/dev/null || df -PT -k 2>/dev/null || true",
  },
];

/**
 * セクションをサブシェルで包み、失敗しても全体の終了コードを
 * 汚さない形にする。1項目のコマンドが無い・オプション非対応・
 * 読めない等で失敗しても、その項目のセクションが空になるだけで
 * 他項目の収集は続く（項目単位のスキップ）。接続・認証の失敗は
 * ssh 自体が 255 で終わるので、ここでは握らない。
 */
function segmentCommand(segment) {
  return `( ${segment.command} ) || true`;
}

/** 全項目有効な場合のリモートコマンド（従来の全面取得）。 */
export const REMOTE_COMMAND = REMOTE_SEGMENTS.map(segmentCommand).join("; ");

/**
 * 有効な項目（項目名の Set）に対応するセクションだけを組み立てた
 * リモートコマンドを返す。enabled 省略時は全面コマンド。
 */
export function buildRemoteCommand(enabled = null) {
  if (!enabled) return REMOTE_COMMAND;
  return REMOTE_SEGMENTS.filter((segment) =>
    segment.items.some((name) => enabled.has(name)),
  )
    .map(segmentCommand)
    .join("; ");
}

// ディスクとして扱わない疑似ファイルシステム。overlay は
// コンテナの書き込みレイヤーで、実ディスクと二重に数えない。
const EXCLUDED_FSTYPES = new Set([
  "tmpfs",
  "devtmpfs",
  "ramfs",
  "squashfs",
  "autofs",
  "fuse.gvfsd-fuse",
  "overlay",
  "overlayfs",
]);

/**
 * /proc/stat の "cpu" 行から {total, idle, iowait} スナップショットを
 * 作る。値の並びは user, nice, system, idle, iowait, irq, softirq,
 * steal, ... で、iowait は5番目（values[4]）。この形が metrics.js
 * の差分計算（cpuUsagePercent / cpuIowaitPercent）の入力になる。
 */
export function parseCpuLine(line) {
  const parts = (line ?? "").trim().split(/\s+/);
  if (parts[0] !== "cpu") return null;
  const values = parts.slice(1).map(Number);
  if (values.length < 5 || values.some((v) => !Number.isFinite(v))) return null;
  return { total: values.reduce((a, b) => a + b, 0), idle: values[3], iowait: values[4] };
}

/** /proc/meminfo から MemTotal / MemAvailable / SwapTotal / SwapFree（バイト）を取る。 */
export function parseMeminfo(text) {
  const read = (name) => {
    const match = new RegExp(`^${name}:\\s+(\\d+)\\s*kB`, "m").exec(text ?? "");
    return match ? Number(match[1]) * 1024 : undefined;
  };
  return {
    memTotalBytes: read("MemTotal"),
    memAvailableBytes: read("MemAvailable"),
    swapTotalBytes: read("SwapTotal"),
    swapFreeBytes: read("SwapFree"),
  };
}

// カーネルスレッドを示す stat の flags ビット（PF_KTHREAD）。
// カーネルスレッドは cmdline が空で、ユーザープロセスとは別物なので
// Top3 から除外する。/proc/<pid>/cmdline は proc ファイルの性質上
// サイズが常に 0 と報告されるため、空かどうかはフラグで判定する
// （空になるのはこのフラグを持つスレッドだけなので対象は一致する）。
const PF_KTHREAD = 0x200000;

/**
 * /proc/<pid>/stat の1行を {pid, comm, ticks, kernel} に分解する。
 * comm は括弧内に空白や ")" を含みうるので、最初の "(" と最後の
 * ")" で切り出す。ticks は utime（14番）＋ stime（15番）。
 * 解釈できない行は null。
 */
export function parseProcessStatLine(line) {
  const text = (line ?? "").trim();
  const open = text.indexOf("(");
  const close = text.lastIndexOf(")");
  if (open < 0 || close <= open) return null;
  const pid = Number(text.slice(0, open).trim());
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const comm = text.slice(open + 1, close);
  if (!comm) return null;
  const rest = text.slice(close + 1).trim().split(/\s+/);
  // rest はフィールド3（state）始まり: [6] = flags（9番）、
  // [11] = utime（14番）、[12] = stime（15番）。
  if (rest.length < 13) return null;
  const flags = Number(rest[6]);
  const utime = Number(rest[11]);
  const stime = Number(rest[12]);
  if (!Number.isFinite(flags) || !Number.isFinite(utime) || !Number.isFinite(stime)) {
    return null;
  }
  return { pid, comm, ticks: utime + stime, kernel: (flags & PF_KTHREAD) !== 0 };
}

/**
 * プロセスセクション（__PROC1__ / __PROC2__）のテキストを
 * pid → {comm, ticks, kernel, rssBytes?} の Map にする。
 * 行の形式は "S|<stat の行そのまま>" と "R|<pid>|<VmRSS kB>"。
 * stat の行は comm に "|" を含みうるので、区切りは先頭の "S|" だけ
 * を見て残りを丸ごと stat として解釈する。解釈できない行と、
 * 読めなかったプロセス（行自体が無い）は黙って対象外にする。
 */
export function parseProcessSection(text) {
  const byPid = new Map();
  for (const line of (text ?? "").split("\n")) {
    if (line.startsWith("S|")) {
      const parsed = parseProcessStatLine(line.slice(2));
      if (parsed) byPid.set(parsed.pid, { ...parsed });
    } else if (line.startsWith("R|")) {
      const [, pidText, kbText] = line.split("|");
      const pid = Number(pidText);
      const kb = Number(kbText);
      const entry = Number.isInteger(pid) ? byPid.get(pid) : undefined;
      if (entry && Number.isFinite(kb) && kb >= 0) entry.rssBytes = kb * 1024;
    }
  }
  return byPid;
}

/**
 * 2回のプロセス読み取りから Top CPU / Top Memory を作る。
 * どちらも名前（comm）で合算し、値の降順に最大3件を
 * [{name, percent}] で返す（同値なら名前順で安定させる）。
 * - Top CPU: プロセスの jiffies 差分 ÷ 全体 jiffies 差分 × 100
 *   （CPU プロパティと同じ正規化）。1回目に居ないプロセスは
 *   基準が無いので対象外、消えたプロセスも対象外。差分が
 *   0 以下のプロセスは載せない。
 * - Top Memory: 2回目時点の RSS 合計 ÷ MemTotal × 100。
 *   RSS が無い・0 のプロセスは載せない。
 * カーネルスレッドは両方から除外する。材料が欠けている場合
 * （全体差分が取れない等）はその側を空配列にする。
 */
export function topProcesses(first, second, { totalDelta, memTotalBytes } = {}) {
  const rank = (totals) =>
    [...totals.entries()]
      .map(([name, percent]) => ({ name, percent }))
      .filter((entry) => entry.percent > 0)
      .sort((a, b) => b.percent - a.percent || (a.name < b.name ? -1 : 1))
      .slice(0, 3);

  let topCpu = [];
  if (first && second && Number.isFinite(totalDelta) && totalDelta > 0) {
    const totals = new Map();
    for (const [pid, current] of second) {
      if (current.kernel) continue;
      const previous = first.get(pid);
      if (!previous) continue;
      const delta = current.ticks - previous.ticks;
      if (delta <= 0) continue;
      totals.set(current.comm, (totals.get(current.comm) ?? 0) + (delta / totalDelta) * 100);
    }
    topCpu = rank(totals);
  }

  let topMemory = [];
  if (second && Number.isFinite(memTotalBytes) && memTotalBytes > 0) {
    const totals = new Map();
    for (const current of second.values()) {
      if (current.kernel) continue;
      if (!Number.isFinite(current.rssBytes) || current.rssBytes <= 0) continue;
      totals.set(
        current.comm,
        (totals.get(current.comm) ?? 0) + (current.rssBytes / memTotalBytes) * 100,
      );
    }
    topMemory = rank(totals);
  }

  return { topCpu, topMemory };
}

/**
 * df -PT の出力からディスク配列を作る。単位はヘッダ行で判別する:
 * -B1 は "1B-blocks"（バイト）、BusyBox 向けフォールバックの -k は
 * "1024-blocks" / "1K-blocks"（KiB）。ヘッダが無い出力は従来どおり
 * バイトとして扱う。
 */
export function parseDf(text) {
  const disks = [];
  let unitBytes = 1;
  for (const line of (text ?? "").split("\n")) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 7) continue;
    const [, fstype, sizeRaw, usedRaw, , , mountpoint] = parts;
    if (mountpoint === "Mounted" || fstype === "Type") {
      // ヘッダ行。3列目が単位（1B-blocks / 1024-blocks / 1K-blocks）。
      if (/^(1024|1K)-blocks$/i.test(sizeRaw)) unitBytes = 1024;
      continue;
    }
    if (EXCLUDED_FSTYPES.has(fstype)) continue;
    const sizeBytes = Number(sizeRaw) * unitBytes;
    const usedBytes = Number(usedRaw) * unitBytes;
    if (!Number.isFinite(sizeBytes) || !Number.isFinite(usedBytes) || sizeBytes <= 0) continue;
    disks.push({
      mountpoint,
      usedBytes: Math.max(0, usedBytes),
      sizeBytes,
      percent: (Math.max(0, usedBytes) / sizeBytes) * 100,
    });
  }
  return disks;
}

/** /etc/os-release から PRETTY_NAME と ID を取る。 */
export function parseOsRelease(text) {
  const fields = {};
  for (const line of (text ?? "").split("\n")) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (!match) continue;
    let value = match[2].trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1).replace(/\\(.)/g, "$1");
    }
    fields[match[1]] = value;
  }
  return {
    prettyName: fields.PRETTY_NAME || undefined,
    id: fields.ID || undefined,
  };
}

/**
 * /proc/device-tree/model（ボード名）を読む。末尾 NUL が残っていても
 * 除去し、最初の非空行を返す。ファイルが無い環境では undefined。
 * NanoPi R2S の実測では "FriendlyElec NanoPi R2S" が返る。
 */
export function parseDeviceTreeModel(text) {
  const cleaned = (text ?? "").replace(/\0/g, "");
  for (const line of cleaned.split("\n")) {
    const value = line.trim();
    if (value) return value;
  }
  return undefined;
}

/**
 * /proc/cpuinfo から CPU 型番と物理コア数を取る。
 * 型番は x86 の "model name" を優先し、ARM の "Model" / "Hardware" に倒す。
 * 物理コア数は (physical id, core id) の相異なる組の数。core id が無い
 * 環境では数えない（cores は undefined）。
 */
export function parseCpuinfo(text) {
  let modelName;
  let modelFallback;
  let physicalId = "";
  const corePairs = new Set();
  for (const line of (text ?? "").split("\n")) {
    const match = /^([^:]+):\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1].trim().toLowerCase();
    const value = match[2].trim();
    if (!value) continue;
    if (key === "model name" && !modelName) modelName = value;
    else if ((key === "model" || key === "hardware") && !modelFallback) modelFallback = value;
    else if (key === "physical id") physicalId = value;
    else if (key === "core id") corePairs.add(`${physicalId}|${value}`);
  }
  return {
    cpuModel: modelName || modelFallback || undefined,
    cores: corePairs.size > 0 ? corePairs.size : undefined,
  };
}

// USB インターフェースクラス（bInterfaceClass、16進2桁）の表示名。
// 対応表に無いコードは表示しない（名前のみになる）。デバイス全体の
// bDeviceClass は複合デバイスで 00（インターフェース定義）になる
// ことが多いため使わず、インターフェース側のクラスだけを見る。
const USB_INTERFACE_CLASS_NAMES = {
  "01": "Audio",
  "02": "CDC Control",
  "03": "HID",
  "05": "Physical",
  "06": "Image",
  "07": "Printer",
  "08": "Mass Storage",
  "09": "Hub",
  "0a": "CDC Data",
  "0b": "Smart Card",
  "0d": "Content Security",
  "0e": "Video",
  "0f": "Personal Healthcare",
  "10": "Audio/Video",
  "dc": "Diagnostic",
  "e0": "Wireless",
  "ef": "Miscellaneous",
  "fe": "Application Specific",
  "ff": "Vendor Specific",
};

// HID（03）は bInterfaceProtocol で細分する（01 = キーボード、
// 02 = マウス）。それ以外のプロトコルは HID のみの表示にする。
const USB_HID_PROTOCOL_NAMES = { "01": "Keyboard", "02": "Mouse" };

/** クラスコードとプロトコル（どちらも16進文字列）から表示ラベルを作る。対応表に無いクラスでは undefined。 */
function usbInterfaceLabel(classHex, protocolHex) {
  const name = USB_INTERFACE_CLASS_NAMES[classHex];
  if (!name) return undefined;
  if (classHex === "03") {
    const sub = USB_HID_PROTOCOL_NAMES[protocolHex];
    if (sub) return `HID / ${sub}`;
  }
  return name;
}

/**
 * __USBIF__ セクション（1行 = デバイス名|bInterfaceClass|
 * bInterfaceProtocol）から、デバイス名 → クラスラベルの配列の
 * Map を作る。ラベルは重複を除き、出現順を保つ。対応表に無い
 * クラスコードの行は読み捨てる。
 */
export function parseUsbInterfaces(text) {
  const byDevice = new Map();
  for (const line of (text ?? "").split("\n")) {
    const [device, classHex, protocolHex] = line
      .split("|")
      .map((part) => (part ?? "").trim().toLowerCase());
    if (!device) continue;
    const label = usbInterfaceLabel(classHex, protocolHex);
    if (!label) continue;
    const labels = byDevice.get(device) ?? [];
    if (!labels.includes(label)) labels.push(label);
    byDevice.set(device, labels);
  }
  return byDevice;
}

// USB の接続速度（sysfs の speed、Mbps の数値文字列）から表示用の
// バージョン文字列への対応。speed は交渉済みの実速度なので、
// デバイスの対応上限ではなく実際のリンクの世代を表す。対応表に
// 無い値・数値でない値では undefined（併記しない）。
const USB_SPEED_VERSIONS = {
  "1.5": "1.0",
  "12": "1.1",
  "480": "2.0",
  "5000": "3.0",
  "10000": "3.1",
  "20000": "3.2",
  "40000": "4.0",
};

/** speed の値（Mbps）から表示用バージョンを返す。対応表に無ければ undefined。 */
export function usbVersionForSpeed(speedText) {
  const speed = Number((speedText ?? "").trim());
  if (!Number.isFinite(speed)) return undefined;
  return USB_SPEED_VERSIONS[String(speed)];
}

// USB クラスラベル → アイコン（ouchi の契約に合わせた完全形
// "iconify:<prefix>:<name>" で持つ。素の "mdi:..." は検証で 400 に
// なる）。クラスは文字列ではなくこのアイコンで表す。HID は
// プロトコル細分（Keyboard / Mouse）ごとに分け、細分なしの HID は
// ゲームパッドに倒す。CDC は Control / Data ともシリアルポート。
// 専用アイコンの無いクラス（Physical / Miscellaneous /
// Application Specific / Vendor Specific）は汎用に倒す。
const USB_CLASS_ICONS = {
  "Mass Storage": "iconify:mdi:harddisk",
  "HID / Keyboard": "iconify:mdi:keyboard",
  "HID / Mouse": "iconify:mdi:mouse",
  HID: "iconify:mdi:gamepad",
  Audio: "iconify:mdi:headphones",
  Video: "iconify:mdi:webcam",
  Hub: "iconify:mdi:hub",
  "CDC Control": "iconify:mdi:serial-port",
  "CDC Data": "iconify:mdi:serial-port",
  Printer: "iconify:mdi:printer",
  Image: "iconify:mdi:scanner",
  "Smart Card": "iconify:mdi:smart-card",
  Wireless: "iconify:mdi:bluetooth",
  "Content Security": "iconify:mdi:shield",
  "Personal Healthcare": "iconify:mdi:stethoscope",
  "Audio/Video": "iconify:mdi:monitor",
  Diagnostic: "iconify:mdi:wrench",
  Physical: "iconify:mdi:vibrate",
  Miscellaneous: "iconify:mdi:chip",
  "Application Specific": "iconify:mdi:chip",
  "Vendor Specific": "iconify:mdi:chip",
};

/**
 * __USB__ セクション（1行 = product|manufacturer|idVendor|デバイス名|
 * speed）から USB の項目配列 [{value, icon?}] を作る。value は
 * 「メーカー名 製品名」の連結（メーカー名が取れなければ製品名のみ）
 * で、接続バージョンが読めたデバイスは名前の前に角括弧で付ける
 * （バージョン括弧と名前の間はスペース1つ。例: "[3.0] RTL9210
 * NVME"）。product が空のものと、ルートハブ（idVendor 1d6b =
 * Linux Foundation）は除く。同じ製品が複数あればそのまま複数回
 * 並べる（array は重複可の列挙）。
 * クラスは文字列に混ぜず、interfaces（parseUsbInterfaces の結果）の
 * ラベルごとに項目を分け、各項目の icon にそのクラスのアイコンを
 * 入れる（複合デバイスは値が同じでアイコンだけ違う項目が並ぶ）。
 * 行の順序はラベルの出現順を保つ。クラスが無いデバイスは
 * icon なしの1項目だけになる。speed フィールドの無い旧形式
 * （4フィールドまで）の行も従来どおり処理する。
 */
export function parseUsbDevices(text, interfaces = new Map()) {
  const items = [];
  for (const line of (text ?? "").split("\n")) {
    const [product, manufacturer, idVendor, device, speed] = line
      .split("|")
      .map((part) => (part ?? "").trim());
    if (!product) continue;
    if (idVendor.toLowerCase() === "1d6b") continue;
    const version = usbVersionForSpeed(speed);
    let value = version ? `[${version}] ` : "";
    value += manufacturer ? `${manufacturer} ${product}` : product;
    const labels = device ? interfaces.get(device) : undefined;
    if (labels?.length) {
      for (const label of labels) {
        const item = { value };
        const icon = USB_CLASS_ICONS[label];
        if (icon) item.icon = icon;
        items.push(item);
      }
    } else {
      items.push({ value });
    }
  }
  return items;
}

/**
 * 容量（バイト）を併記用の文字列にする。1000 GB 未満は GB（10^9 換算、
 * 整数に丸める）、1000 GB 以上は TB（10^12 換算、小数第2位までで
 * 末尾のゼロは落とす）。容量として意味を持たない値（0以下・非数・
 * GB に丸めて 0 になる極小サイズ）では undefined を返し、併記しない。
 */
export function formatStorageCapacity(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return undefined;
  const gb = Math.round(bytes / 1e9);
  if (gb < 1) return undefined;
  if (gb < 1000) return `${gb}GB`;
  const tb = Math.round((bytes / 1e12) * 100) / 100;
  return `${tb}TB`;
}

/**
 * ストレージの種類アイコンを決める（ouchi の契約に合わせた完全形
 * "iconify:<prefix>:<name>"）。判定の優先順は:
 * 1. 光学ドライブ（デバイス名が sr*、または device/type が 5 =
 *    SCSI の CD/DVD）→ mdi:disc
 * 2. MTD / UBI のフラッシュ（mtdblock*、ubiblock*）→ mdi:chip
 * 3. NVMe（デバイス名が nvme*）→ bi:nvme-fill
 * 4. SD / MMC（デバイス名が mmcblk*）→ mdi:sd-card
 * 5. HDD（queue/rotational が 1 = 回転体）→ mdi:harddisk
 * 6. SSD（sd* で rotational が 0）→ clarity:ssd-solid
 * 7. どれでもなければ汎用 → mdi:database
 * 名前ベースの判定を rotational より先に置くのは、SD カードや
 * MTD フラッシュ等が rotational = 0 を返しても SSD と誤判定
 * しないため。rotational = 0 だけでは SSD とは限らない
 * （virtio 等）ので、SSD 判定は sd* に限る。光学は
 * rotational の値にかかわらず最優先。
 */
export function storageIconFor(device, deviceType, rotational) {
  if (device.startsWith("sr") || (deviceType ?? "").trim() === "5") {
    return "iconify:mdi:disc";
  }
  if (device.startsWith("mtdblock") || device.startsWith("ubiblock")) {
    return "iconify:mdi:chip";
  }
  if (device.startsWith("nvme")) return "iconify:bi:nvme-fill";
  if (device.startsWith("mmcblk")) return "iconify:mdi:sd-card";
  const rot = (rotational ?? "").trim();
  if (rot === "1") return "iconify:mdi:harddisk";
  if (rot === "0" && /^sd[a-z]+$/.test(device)) {
    return "iconify:clarity:ssd-solid";
  }
  return "iconify:mdi:database";
}

/**
 * 同じ種類のデバイス同士を数値順に並べるための比較。/sys/block の
 * glob 順は文字列順なので、mtdblock1 の次に mtdblock10 が来て
 * しまう。先頭の英字部分が同じもの同士だけ、数字部分を数値として
 * 比べる（mtdblock2 < mtdblock10、nvme0n2 < nvme0n10）。種類が
 * 違うもの同士は元の順序（安定ソート）を保つ。
 */
function compareStorageDevices(left, right) {
  const family = (name) => /^[a-z]+/.exec(name)?.[0] ?? name;
  if (family(left.device) !== family(right.device)) return 0;
  const chunks = (name) => name.match(/\d+|\D+/g) ?? [];
  const a = chunks(left.device);
  const b = chunks(right.device);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if (a[i] === undefined) return -1;
    if (b[i] === undefined) return 1;
    if (a[i] === b[i]) continue;
    if (/^\d+$/.test(a[i]) && /^\d+$/.test(b[i])) {
      return Number(a[i]) - Number(b[i]);
    }
    return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

/**
 * __STORAGE__ セクション（1行 = デバイス名|型番|セクタ数|
 * デバイス種別|rotational）からストレージのリスト
 * [{device, model, icon}] を作る。型番は空白を丸めて正規化し、
 * セクタ数が読めたデバイスは型番の後ろに容量（セクタ数 × 512
 * バイトを換算）をスペース区切りで併記する。icon は種類アイコン
 * （storageIconFor）。型番が空のもの、16進IDや数値だけの
 * 「名前でない」値（virtio の vendor 数値など）、loop・ram の
 * ような疑似デバイスは除く。（device/name へのフォールバックは
 * リモート側で済ませてある。セクタ数が無い・数値でない行は
 * 容量なしとして型番のみにする。デバイス種別・rotational の
 * フィールドが無い旧形式の行も、名前で判定できる範囲で処理する。）
 */
export function parseStorageDevices(text) {
  const devices = [];
  for (const line of (text ?? "").split("\n")) {
    const parts = line.split("|");
    const name = (parts[0] ?? "").trim();
    if (!name || name.startsWith("loop") || name.startsWith("ram")) continue;
    // 新形式は末尾3つが セクタ数|デバイス種別|rotational。型番に
    // "|" を含む行でも末尾から取ることで崩れないようにする。
    const extended = parts.length >= 5;
    const modelParts = extended
      ? parts.slice(1, -3)
      : parts.length >= 3
        ? parts.slice(1, -1)
        : parts.slice(1);
    const model = modelParts.join("|").replace(/\s+/g, " ").trim();
    if (!model) continue;
    if (/^0x[0-9a-f]+$/i.test(model) || /^\d+$/.test(model)) continue;
    const sectorsText = extended
      ? parts[parts.length - 3]
      : parts.length >= 3
        ? parts[parts.length - 1]
        : undefined;
    const sectors = sectorsText !== undefined ? Number(sectorsText.trim()) : NaN;
    const capacity = Number.isInteger(sectors) && sectors > 0
      ? formatStorageCapacity(sectors * 512)
      : undefined;
    const icon = storageIconFor(
      name,
      extended ? parts[parts.length - 2] : undefined,
      extended ? parts[parts.length - 1] : undefined,
    );
    devices.push({ device: name, model: capacity ? `${model} ${capacity}` : model, icon });
  }
  devices.sort(compareStorageDevices);
  return devices;
}

/**
 * hwmon のセンサーラベルを決める。ラベル（temp*_label / fan*_label）
 * がある場合はそのまま使う。空ならチップ名と種別・番号から作る
 * （例: "k10temp temp1"、"nct6775 fan1"）。同一ラベルが重なったら
 * チップ名を前置して区別し（例: "coretemp Core 0"）、それでも重なる
 * 場合は番号や連番を付ける。used は種別ごとの Set で、決めたラベルを
 * 登録しながら使う。
 */
function hwmonSensorLabel(kind, chip, index, label, used) {
  const base = label || (chip ? `${chip} ${kind}${index}` : `${kind}${index}`);
  let candidate = base;
  if (used.has(candidate)) {
    candidate =
      chip && !base.startsWith(`${chip} `) ? `${chip} ${base}` : `${base} ${index}`;
  }
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `${base} (${suffix})`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

/**
 * __HWMON__ セクション（1行 = 種別|チップ名|番号|ラベル|値）から
 * 温度 [{label, celsius}] とファン [{label, rpm}] を作る。温度の値は
 * ミリ℃なので℃へ換算して整数に丸める。ファンは RPM そのまま
 * （0 = 停止中も有効な値として含める）。数値として読めない行は
 * 読み捨てる。map の上限に合わせて種別ごとに先着16件まで。
 */
export function parseHwmon(text) {
  const temps = [];
  const fans = [];
  const usedTempLabels = new Set();
  const usedFanLabels = new Set();
  for (const line of (text ?? "").split("\n")) {
    const parts = line.split("|").map((part) => (part ?? "").trim());
    if (parts.length < 5) continue;
    const kind = parts[0];
    if (kind !== "temp" && kind !== "fan") continue;
    const chip = parts[1];
    const index = parts[2];
    // ラベルに "|" を含む行でも崩れないよう、値は末尾から取る。
    // 空文字列は Number("") が 0 になってしまうので、先に弾く。
    const valueText = parts[parts.length - 1];
    if (valueText === "") continue;
    const value = Number(valueText);
    if (!Number.isFinite(value)) continue;
    const label = parts.slice(3, -1).join("|").trim();
    if (kind === "temp") {
      if (temps.length >= 16) continue;
      temps.push({
        label: hwmonSensorLabel(kind, chip, index, label, usedTempLabels),
        celsius: Math.round(value / 1000),
      });
    } else {
      if (fans.length >= 16) continue;
      fans.push({
        label: hwmonSensorLabel(kind, chip, index, label, usedFanLabels),
        rpm: value,
      });
    }
  }
  return { temps, fans };
}

/**
 * __NIC__ セクション（1行 = 名前|operstate|speed|duplex）から
 * 物理 NIC のリスト [{name, operstate, speedMbps?, duplex?}] を作る。
 * 物理かどうかの判定（device リンクの有無）はリモート側で済ませて
 * ある。speed は正の整数（Mbps）のときだけ speedMbps に入れ、
 * -1（不明）・0・空欄・数値でない値は「不明」として省く。duplex は
 * full / half のときだけ入れ、unknown 等は省く。operstate が空欄
 * （読めなかった）の行は unknown として残す。名前の無い行と同名の
 * 重複行は読み捨てる（先着を残す）。
 */
export function parseNetworkInterfaces(text) {
  const nics = [];
  const seen = new Set();
  for (const line of (text ?? "").split("\n")) {
    const [name, operstate, speedText, duplex] = line
      .split("|")
      .map((part) => (part ?? "").trim());
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const entry = { name, operstate: operstate.toLowerCase() || "unknown" };
    const speed = Number(speedText);
    if (speedText !== "" && Number.isInteger(speed) && speed > 0) {
      entry.speedMbps = speed;
    }
    const duplexValue = (duplex ?? "").toLowerCase();
    if (duplexValue === "full" || duplexValue === "half") {
      entry.duplex = duplexValue;
    }
    nics.push(entry);
  }
  return nics;
}

/**
 * /proc/net/{tcp,tcp6,udp,udp6} のローカルアドレス（16進）が
 * lo 向けバインドかどうか。IPv4（8桁）はリトルエンディアン表記
 * なので、末尾2桁が第1オクテットで、127.0.0.0/8 は "7F"。
 * IPv6（32桁）は ::1 と、IPv4 写像の 127.0.0.0/8
 * （::ffff:127.x.x.x）を見る。0.0.0.0 / ::（全アドレス）は
 * lo 向けではないので対象に残す。
 */
function isLoopbackAddress(addressHex) {
  const address = (addressHex ?? "").toUpperCase();
  if (address.length === 8) return address.endsWith("7F");
  if (address.length === 32) {
    if (address === "00000000000000000000000001000000") return true;
    return (
      address.startsWith("0000000000000000FFFF0000") && address.endsWith("7F")
    );
  }
  return false;
}

/**
 * __TCPPORTS__ / __UDPPORTS__ セクション（/proc/net/tcp と tcp6、
 * または udp と udp6 を連結したテキスト）から、開いているポート
 * 番号の昇順配列を作る。protocol は "tcp" か "udp"。
 * 行の形式は「sl local_address rem_address st ...」で、アドレスは
 * 「16進アドレス:16進ポート」。ヘッダ行と解釈できない行は読み捨てる。
 * - TCP: LISTEN 状態（st=0A）のみ
 * - UDP: 接続先ポートが未指定（0000）のバインド済みソケットのみ
 *   （connect 済みのクライアントソケットは接続先が入るので外れる）
 * lo 向けバインドは除外し、IPv4/IPv6 や複数アドレスで同じポートが
 * 重なっても1つにまとめる。ポート0は対象外。
 */
export function parseListeningPorts(text, protocol) {
  const ports = new Set();
  for (const line of (text ?? "").split("\n")) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 4) continue;
    const local = /^([0-9A-Fa-f]+):([0-9A-Fa-f]{4})$/.exec(parts[1] ?? "");
    const remote = /^[0-9A-Fa-f]+:([0-9A-Fa-f]{4})$/.exec(parts[2] ?? "");
    if (!local || !remote) continue;
    const state = (parts[3] ?? "").toUpperCase();
    if (protocol === "tcp" && state !== "0A") continue;
    if (protocol === "udp" && parseInt(remote[1], 16) !== 0) continue;
    const port = parseInt(local[2], 16);
    if (port <= 0 || port > 65535) continue;
    if (isLoopbackAddress(local[1])) continue;
    ports.add(port);
  }
  return [...ports].sort((a, b) => a - b);
}

// DMI の product_name にベンダが残すプレースホルダ定型値。これらは
// 機種名ではないので報告しない。判定は値全体との完全一致（大小文字は
// 不問）のみで、部分一致で実名を落とすことはしない。
const DMI_PRODUCT_PLACEHOLDERS = new Set([
  "to be filled by o.e.m.",
  "to be determined by o.e.m.",
  "none",
  "not specified",
  "not applicable",
  "n/a",
  "default string",
  "system product name",
  "o.e.m.",
  "oem",
  "unknown",
]);

/**
 * DMI の product_name（機種名）を読む。前後の空白を除いた最初の
 * 非空行を返し、プレースホルダ定型値なら名前でないものとして
 * undefined を返す。ファイルが無い環境（ARM 等）では undefined。
 */
export function parseDmiProductName(text) {
  for (const line of (text ?? "").split("\n")) {
    const value = line.trim();
    if (!value) continue;
    if (DMI_PRODUCT_PLACEHOLDERS.has(value.toLowerCase())) return undefined;
    return value;
  }
  return undefined;
}

/**
 * 報告する Hostname を決める。値は接続した1つの名前で、分離はしない。
 * FQDN（hostname -f の結果）が取れればそれをそのまま使い、取れなければ
 * 短いホスト名（/proc/sys/kernel/hostname）に倒す。どちらも無ければ
 * undefined。
 */
export function parseHostname(fqdnText, hostnameText) {
  const firstLine = (text) => (text ?? "").split("\n")[0]?.trim() || undefined;
  return firstLine(fqdnText) ?? firstLine(hostnameText);
}

/** nproc の出力からスレッド数を取る。 */
export function parseNproc(text) {
  const match = /(\d+)/.exec(text ?? "");
  const value = match ? Number(match[1]) : NaN;
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

const SECTION_MARKERS = {
  __STAT1__: "stat1",
  __STAT2__: "stat2",
  __PROC1__: "proc1",
  __PROC2__: "proc2",
  __MEM__: "mem",
  __OS__: "os",
  __UNAME__: "uname",
  __MACHINE__: "machine",
  __HOSTNAME__: "hostname",
  __FQDN__: "fqdn",
  __CPUINFO__: "cpuinfo",
  __NPROC__: "nproc",
  __DTMODEL__: "dtmodel",
  __USB__: "usb",
  __USBIF__: "usbif",
  __STORAGE__: "storage",
  __HWMON__: "hwmon",
  __NIC__: "nic",
  __TCPPORTS__: "tcpports",
  __UDPPORTS__: "udpports",
  __UPDATES__: "updates",
  __DF__: "df",
};

/**
 * SSH 実行結果のテキスト全体を {properties, percents} へ変換する。
 * osIcons は OS の ID → アイコン識別子の対応表（無くても動く）。
 * enabled（項目名の Set）が与えられた場合、無効な項目は結果に
 * 含めない。解釈不能の判定は「どのセクションにも
 * 中身が無い」こととする（項目を無効化するとセクション自体を
 * 要求しないため、個別の指標の有無では判定できない）。
 */
export function buildSshReport(text, osIcons, enabled = null) {
  const sections = { stat1: "", stat2: "", proc1: "", proc2: "", mem: "", os: "", uname: "", machine: "", hostname: "", fqdn: "", cpuinfo: "", nproc: "", dtmodel: "", usb: "", usbif: "", storage: "", hwmon: "", nic: "", tcpports: "", udpports: "", updates: "", df: "" };
  let current = null;
  for (const line of (text ?? "").split("\n")) {
    if (Object.hasOwn(SECTION_MARKERS, line)) current = SECTION_MARKERS[line];
    else if (current) sections[current] += `${line}\n`;
  }
  const snap1 = parseCpuLine(sections.stat1.split("\n")[0]);
  const snap2 = parseCpuLine(sections.stat2.split("\n")[0]);
  const cpuUsage = cpuUsagePercent(snap1, snap2);
  // IOWait は CPU と同じ2回読みの差分・同じ区間から出す。
  const iowait = cpuIowaitPercent(snap1, snap2);
  const { memTotalBytes, memAvailableBytes, swapTotalBytes, swapFreeBytes } =
    parseMeminfo(sections.mem);
  const disks = parseDf(sections.df);
  if (!Object.values(sections).some((section) => section.trim())) {
    throw new Error("SSH の出力を解釈できませんでした");
  }
  const { prettyName, id } = parseOsRelease(sections.os);
  const kernel = sections.uname.trim().split("\n")[0]?.trim() || undefined;
  const machine = parseDmiProductName(sections.machine);
  const hostname = parseHostname(sections.fqdn, sections.hostname);
  const { cpuModel, cores } = parseCpuinfo(sections.cpuinfo);
  // CPU 名は cpuinfo の model name → Model → Hardware（parseCpuinfo 内）
  // のみ。device-tree のボード名は CPU model へ読み替えず、別キー
  // Board としてそのまま渡す（device-tree が無い環境では省かれる）。
  const board = parseDeviceTreeModel(sections.dtmodel);
  const threads = parseNproc(sections.nproc);
  const usb = parseUsbDevices(sections.usb, parseUsbInterfaces(sections.usbif));
  const storage = parseStorageDevices(sections.storage);
  const { temps, fans } = parseHwmon(sections.hwmon);
  const nics = parseNetworkInterfaces(sections.nic);
  const tcpPorts = parseListeningPorts(sections.tcpports, "tcp");
  const udpPorts = parseListeningPorts(sections.udpports, "udp");
  // パッケージ更新は対象ディストリ（Debian 系・RHEL 系・Arch 系・OpenWrt）
  // だけ。非対応・取得失敗は null で項目ごと省かれる。
  const updates = parseUpdatesSection(sections.updates);
  // プロセス Top3 は SSH 経路のみ。全体 jiffies の差分は /proc/stat
  // の2回読み（CPU 本体と共用）から取る。
  const totalDelta = snap1 && snap2 ? snap2.total - snap1.total : null;
  const { topCpu, topMemory } = topProcesses(
    parseProcessSection(sections.proc1),
    parseProcessSection(sections.proc2),
    { totalDelta, memTotalBytes },
  );
  return buildReportFromValues(
    {
      cpuUsage,
      iowait,
      memTotalBytes,
      memAvailableBytes,
      swapTotalBytes,
      swapFreeBytes,
      disks,
      temps,
      fans,
      nics,
      tcpPorts,
      udpPorts,
      updates,
      topCpu,
      topMemory,
      os: prettyName ? { name: prettyName, icon: iconForOs(osIcons, id) } : undefined,
      kernel,
      machine,
      hostname,
      cpuModel,
      cores,
      threads,
      board,
      usb,
      storage,
    },
    enabled,
  );
}

/**
 * ssh の共通引数（鍵・BatchMode・ホスト鍵・タイムアウト）。
 * 対象への接続と踏み台への接続で共有する。
 *
 * ホスト鍵は検証しない（StrictHostKeyChecking=no、known_hosts は
 * /dev/null）。機器の再インストールや IP の付け替えで鍵が変わる
 * たびに収集が止まって復帰できなくなるためで、LAN 内前提の
 * 割り切り。LogLevel=ERROR は「Permanently added ...」警告で
 * stderr（失敗ログの要旨）を汚さないためで、接続・認証の
 * エラー自体は残る。
 */
function commonSshArgs({ keyPath, timeoutMs = 20000 }) {
  const args = [
    // No keyPath: the ouchi ssh-agent (SSH_AUTH_SOCK) signs.
    ...(keyPath ? ["-i", keyPath] : []),
    "-o", "BatchMode=yes",
    "-o", "StrictHostKeyChecking=no",
    "-o", "UserKnownHostsFile=/dev/null",
    "-o", "LogLevel=ERROR",
    "-o", `ConnectTimeout=${Math.max(1, Math.ceil(timeoutMs / 1000))}`,
  ];
  return args;
}

/**
 * 踏み台経路（jumpRoute、接続順の配列）を通って destIp:destPort へ
 * 届く ProxyCommand 文字列を組み立てる。経路が無い・不正
 * （parseJumpRoute が null）なら null を返し、直接接続に倒す。
 *
 * -J（ProxyJump）は使わない。-J が生成する踏み台用サブプロセスには
 * -i（鍵）・BatchMode・StrictHostKeyChecking・UserKnownHostsFile が
 * 伝播せず、踏み台のホスト鍵確認で落ちるため（実機で確認済み）。
 * 代わりに、踏み台ごとに共通オプションを明示した ssh -W を
 * ProxyCommand として入れ子にする。鍵は経路全体で共通。踏み台側のユーザーは
 * プロジェクト設定（jumpUser）で、接続先のデバイス上書きは効かない。ポート未指定のホップは既定の22を明示する。
 *
 * ProxyCommand はシェル経由で実行されるので、埋め込む値はすべて
 * shellQuote で単一引用符クォートする（入れ子の ProxyCommand 値も
 * まるごとクォートされ、段ごとに1回ずつ剥がれる）。
 */
export function buildProxyCommand(
  jumpRoute,
  destIp,
  destPort,
  { keyPath, user = "ouchi", timeoutMs = 20000 } = {},
) {
  const hops = parseJumpRoute(jumpRoute);
  if (!hops) return null;
  return proxyCommandForHops(hops, destIp, parseSshPort(destPort) ?? 22, {
    keyPath,
    user,
    timeoutMs,
  });
}

function proxyCommandForHops(hops, destIp, destPort, options) {
  const hop = hops[hops.length - 1];
  const args = ["ssh", ...commonSshArgs(options)];
  if (hops.length > 1) {
    // 最後のホップへは、それより手前のホップ列を経由して届く。
    args.push(
      "-o",
      `ProxyCommand=${proxyCommandForHops(hops.slice(0, -1), hop.ip, hop.sshPort ?? 22, options)}`,
    );
  }
  // -W の宛先は角括弧で囲む（IPv6 の区切りを曖昧にしない。
  // OpenSSH 自身が -J で生成する形でもある）。
  const destHost = String(destIp).replace(/^\[(.*)\]$/, "$1");
  args.push(
    "-W", `[${destHost}]:${destPort}`,
    "-p", String(hop.sshPort ?? 22),
    `${options.user}@${hop.ip}`,
  );
  return args.map(shellQuote).join(" ");
}

/** ssh の共通引数（鍵・接続先・ポート・踏み台経路）を組み立てる。command は呼び出し側が末尾へ足す。 */
function buildSshArgs(ip, { keyPath, user = "ouchi", jumpUser = null, port = null, jumpRoute = null, timeoutMs = 20000 }) {
  const args = commonSshArgs({ keyPath, timeoutMs });
  const sshPort = parseSshPort(port);
  const proxyCommand = buildProxyCommand(jumpRoute, ip, sshPort ?? 22, {
    keyPath,
    // 踏み台側はプロジェクト設定。未指定なら従来どおり接続先と同じ。
    user: jumpUser ?? user,
    timeoutMs,
  });
  if (proxyCommand) args.push("-o", `ProxyCommand=${proxyCommand}`);
  if (sshPort !== null) args.push("-p", String(sshPort));
  args.push(`${user}@${ip}`);
  return args;
}

/**
 * ssh の失敗を段階（接続・認証・タイムアウト等）と詳細
 * （stderr の要旨1行）に分ける。docker log で原因を追えるよう、
 * 詳細は改行を潰して長さも制限する。鍵の中身等の秘密情報は
 * stderr には出ない前提で、ここでも追加しない。
 */
export function classifySshFailure(error, stderr, { jumpRoute = null } = {}) {
  const lines = String(stderr ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const detail = (lines.at(-1) || error?.message || "不明なエラー")
    .replace(/\s+/g, " ")
    .slice(0, 200);
  // 分類は stderr だけを見る。execFile の error.message には
  // 実行コマンド全体（-o ConnectTimeout=20 等）が含まれるため、
  // 混ぜると認証失敗までタイムアウトに誤分類する。
  const text = lines.join("\n");
  let stage;
  if (error?.killed || error?.signal || /timed out|timeout/i.test(text)) {
    stage = "タイムアウト";
  } else if (/permission denied|authentication failed|too many authentication failures/i.test(text)) {
    stage = "認証";
  } else if (/host key verification failed|remote host identification has changed/i.test(text)) {
    stage = "ホスト鍵確認";
  } else if (/could not resolve hostname|name or service not known|temporary failure in name resolution/i.test(text)) {
    stage = "名前解決";
  } else if (/channel .* open failed|stdio forwarding failed|proxycommand/i.test(text)) {
    stage = "踏み台経由";
  } else if (
    /connection refused|no route to host|network is unreachable|connection reset|connection closed|kex_exchange_identification|banner exchange/i.test(text)
  ) {
    stage = "接続";
  } else if (typeof error?.code === "number" && error.code !== 255) {
    // ssh 自体の失敗は終了コード255。接続できてリモートコマンドが
    // 失敗した場合はそのコマンドの終了コードが返る。
    stage = "コマンド実行";
  } else {
    stage = "接続";
  }
  if (parseJumpRoute(jumpRoute) && stage !== "踏み台経由") {
    stage = `踏み台経由・${stage}`;
  }
  return { stage, detail };
}

/** 段階と詳細を付けた SSH 失敗の例外を作る。 */
function sshFailureError(error, stderr, jumpRoute) {
  const { stage, detail } = classifySshFailure(error, stderr, { jumpRoute });
  const failure = new Error(`SSH収集に失敗しました（段階: ${stage}）: ${detail}`);
  failure.stage = stage;
  failure.detail = detail;
  return failure;
}

/**
 * ssh で対象に接続して情報を取る。失敗時は例外。
 * 戻り値は buildSshReport と同じ {properties, percents}。
 * enabled（項目名の Set）を与えると、対応するセクションだけを
 * 要求する（無効な項目は取得自体を省く）。
 * port（targets の info.sshPort 由来）を与えると -p で接続する。
 * 未指定・不正値なら -p を付けず、ssh の既定（22）に任せる。
 * jumpRoute（targets の info.jumpRoute 由来、接続順の配列）が
 * あれば明示 ProxyCommand で多段接続する。不正な形は無視して
 * 直接接続に倒す。
 */
export function collectViaSsh(ip, { keyPath, agentSocket = null, user = "ouchi", jumpUser = null, port = null, jumpRoute = null, timeoutMs = 20000, exec = execFile, osIcons, enabled = null } = {}) {
  const args = buildSshArgs(ip, { keyPath, user, jumpUser, port, jumpRoute, timeoutMs });
  args.push(buildRemoteCommand(enabled));
  return new Promise((resolve, reject) => {
    exec("ssh", args, { timeout: timeoutMs + 5000, env: agentSocket ? { ...process.env, SSH_AUTH_SOCK: agentSocket } : process.env }, (error, stdout, stderr) => {
      if (error) {
        // リモートコマンド側の失敗（終了コードが ssh 自体の 255 で
        // ない）で、既に取れたセクションがある場合は、その項目だけ
        // 落として部分報告にする。各セクションは || true で包んで
        // あるので通常はここへ来ないが、シェル自体の都合等で
        // 全体の終了コードが非0になっても、取れた分は捨てない。
        // 接続・認証（255）とタイムアウト（killed / signal）は
        // 従来どおり失敗として扱う。
        const partial =
          !error.killed && !error.signal && error.code !== 255 && stdout
            ? (() => {
                try {
                  return buildSshReport(stdout, osIcons, enabled);
                } catch {
                  return null;
                }
              })()
            : null;
        if (partial && Object.keys(partial.properties).length > 0) {
          resolve(partial);
          return;
        }
        reject(sshFailureError(error, stderr, jumpRoute));
        return;
      }
      try {
        resolve(buildSshReport(stdout ?? "", osIcons, enabled));
      } catch (parseError) {
        parseError.stage = "出力解釈";
        parseError.detail = parseError.message;
        reject(parseError);
      }
    });
  });
}

// ---- レジストリ指定ファイルの取得（pochi.file.files / pochi.log.files） ----
//
// コールバック（GET /file/... ・ /log/...）が来た時点で使う取得。
// ファイルの中身は任意のテキスト（改行・マーカー似の行を含みうる）
// なので、生のままでは区切れない。リモートで base64 化し、通し番号の
// マーカー行で挟んで運ぶ。読めないファイル（存在しない・通常ファイル
// でない・読み取り権限なし・base64 が無い）には OK マーカーを出さず、
// そのファイルだけを飛ばす。パスはレジストリ由来の文字列なので、
// リモートコマンドへ埋め込むときは必ずシェルの単一引用符で安全に
// クォートし、読み取りはリダイレクト（< "$p"）で行ってパスが
// オプションとして解釈される余地も消す。
// - mode "full": 先頭から最大 1MB（head -c）
// - mode "tail": 末尾300行（tail -n 300）を最大 1MB
// 内容の切り詰め（UTF-8 境界）と合計上限は Node 側（files.js）でも
// 改めて適用する。

/** シェルの単一引用符で値を安全にクォートする。 */
export function shellQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

/** ファイル取得リクエスト [{path, mode}] を正規化する（文字列は全文取得として扱う）。 */
function normalizeFileRequests(requests) {
  return (requests ?? [])
    .map((request) =>
      typeof request === "string"
        ? { path: request, mode: "full" }
        : {
            path: request?.path,
            mode: request?.mode === "tail" ? "tail" : "full",
          },
    )
    .filter((request) => typeof request.path === "string" && request.path);
}

/** ファイル取得用のリモートコマンドを組み立てる。 */
export function buildFileCommand(requests) {
  const normalized = normalizeFileRequests(requests);
  const parts = [];
  normalized.forEach((request, index) => {
    const read =
      request.mode === "tail"
        ? `tail -n ${LOG_TAIL_LINES} < "$p" | head -c ${FILE_MAX_BYTES} | base64`
        : `head -c ${FILE_MAX_BYTES} < "$p" | base64`;
    parts.push(
      `p=${shellQuote(request.path)}`,
      `printf '%s\\n' '__POCHI_FILE_BEGIN_${index}__'`,
      `if [ -f "$p" ] && [ -r "$p" ] && command -v base64 >/dev/null 2>&1; then printf '%s\\n' '__POCHI_FILE_OK_${index}__'; ${read}; printf '\\n'; fi`,
      `printf '%s\\n' '__POCHI_FILE_END_${index}__'`,
    );
  });
  return parts.join("; ");
}

/**
 * ファイル取得の出力を [{path, mode, content(Buffer)}] に分解する。
 * OK マーカーの無いファイル（読めなかったもの）は含めない。
 */
export function parseFileOutput(text, requests) {
  const normalized = normalizeFileRequests(requests);
  const entries = [];
  let current = -1;
  let accepted = false;
  let encoded = "";
  const flush = () => {
    if (current >= 0 && accepted && normalized[current]) {
      entries.push({
        path: normalized[current].path,
        mode: normalized[current].mode,
        content: Buffer.from(encoded.replace(/\s+/g, ""), "base64"),
      });
    }
  };
  for (const line of (text ?? "").split("\n")) {
    const begin = /^__POCHI_FILE_BEGIN_(\d+)__$/.exec(line);
    const ok = /^__POCHI_FILE_OK_(\d+)__$/.exec(line);
    const end = /^__POCHI_FILE_END_(\d+)__$/.exec(line);
    if (begin) {
      current = Number(begin[1]);
      accepted = false;
      encoded = "";
    } else if (ok && Number(ok[1]) === current) {
      accepted = true;
    } else if (end && Number(end[1]) === current) {
      flush();
      current = -1;
      accepted = false;
      encoded = "";
    } else if (current >= 0 && accepted) {
      encoded += line.trim();
    }
  }
  return entries;
}

/**
 * ssh で対象に接続し、指定ファイルを取得する。戻り値は
 * parseFileOutput と同じ [{path, mode, content(Buffer)}]（取得順）。
 * 接続自体の失敗は例外。個別のファイルが読めないことは例外にせず、
 * そのファイルが結果から落ちるだけにする。jumpRoute があれば
 * 情報収集と同じく明示 ProxyCommand で多段接続する。
 */
export function collectFilesViaSsh(ip, requests, { keyPath, agentSocket = null, user = "ouchi", port = null, jumpRoute = null, timeoutMs = 20000, exec = execFile } = {}) {
  const normalized = normalizeFileRequests(requests);
  if (normalized.length === 0) return Promise.resolve([]);
  const args = buildSshArgs(ip, { keyPath, user, port, jumpRoute, timeoutMs });
  args.push(buildFileCommand(normalized));
  // base64 は元の約1.4倍。1リクエスト 2MB 分の受け皿を用意する。
  const maxBuffer = Math.max(2 * 1024 * 1024, normalized.length * 2 * 1024 * 1024);
  return new Promise((resolve, reject) => {
    exec("ssh", args, { timeout: timeoutMs + 5000, maxBuffer, env: agentSocket ? { ...process.env, SSH_AUTH_SOCK: agentSocket } : process.env }, (error, stdout, stderr) => {
      if (error) {
        reject(sshFailureError(error, stderr, jumpRoute));
        return;
      }
      resolve(parseFileOutput(stdout ?? "", normalized));
    });
  });
}

