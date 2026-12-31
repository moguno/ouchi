// Tips（揮発エンティティ）報告: SSH 認証に失敗したデバイスと
// 監視OFFのデバイスへ、SSH鍵登録のヒントを出す。到達不可・
// タイムアウトでは出さない（段階=認証のときだけ呼び出し側が
// set する）。成功・その他の失敗で消え、周期ごとにプロジェクト
// 単位で全量置換報告するので、鍵が入れば自動で消える。
// 監視OFFは台帳のデバイス一覧から呼び出し側が毎周期照合する
// （ポータルの台帳導出文面は、pochi の報告が届くまでの受け皿）。
// 詳細はレポートのブロック形式で、公開鍵と実行コマンドを
// コードフェンス（PRE）で埋める。パスワードは預からない。

export const TIPS_TTL_SECONDS = 180;

function sshKeyDetail({ sshUser, publicKey }) {
  const command = [
    `sudo useradd -m -s /bin/sh ${sshUser} 2>/dev/null || true`,
    `sudo install -d -m 700 -o ${sshUser} -g ${sshUser} /home/${sshUser}/.ssh`,
    `echo '${publicKey}' | sudo tee -a /home/${sshUser}/.ssh/authorized_keys >/dev/null`,
    `sudo chown ${sshUser}:${sshUser} /home/${sshUser}/.ssh/authorized_keys`,
    `sudo chmod 600 /home/${sshUser}/.ssh/authorized_keys`,
  ].join("\n");
  return [
    { type: "text", text: `公開鍵:\n\n\`\`\`\n${publicKey}\n\`\`\`` },
    {
      type: "text",
      text: `対象デバイスで実行するコマンド:\n\n\`\`\`sh\n${command}\n\`\`\``,
    },
  ];
}

/** ボタン: デバイス設定へのouchi内ジャンプ（link、対象参照のみで
 * URLは含められない）は詳細の説明文の中（最初のブロックの直下）に
 * 出る。公開鍵は詳細のPREに埋まっているので、取得アクションの
 * ボタンは付けない（アクション自体はプロジェクトメニューに残る）。 */
function tipActions(deviceId) {
  return [
    {
      link: { kind: "device", deviceId },
      label: "デバイス設定を開く",
    },
  ];
}

export function buildSshKeyTip({ deviceId, sshUser, publicKey }) {
  return {
    deviceId,
    id: "ssh-key",
    summary:
      "SSH鍵を登録すると詳細情報を取得できます。対象デバイスで下の手順を実行してください。",
    detail: sshKeyDetail({ sshUser, publicKey }),
    // 監視は有効で、やることは対象デバイス側の鍵登録だけ。
    // デバイス設定へのジャンプは付けない（監視OFFの手順1用）。
    // 公開鍵は詳細のPREにあるので取得ボタンも付けない。
  };
}

/** ステータス監視OFFデバイス向け。概要はポータルの台帳導出文面と同一で、
 * 詳細に有効化手順と公開鍵・実行コマンドのPREを埋める。 */
export function buildMonitoringOffTip({ deviceId, sshUser, publicKey }) {
  return {
    deviceId,
    id: "monitoring-off",
    summary:
      "ステータス監視を有効にすると詳細情報を取得できます。SSH鍵を登録すると、CPUやディスクなどの詳細が表示されます。",
    detail: [
      // 最初のブロックの直下に「デバイス設定を開く」が出るので、
      // 手順1だけを独立ブロックにする。
      {
        type: "text",
        text: [
          "1. ステータス監視を有効にする",
          "",
          "管理画面のデバイスタブでこのデバイスを開き、「ステータス監視」をオンにしてください。",
        ].join("\n"),
      },
      {
        type: "text",
        text: [
          "2. SSH鍵を登録する",
          "",
          "対象デバイスで下の手順を実行してください。",
        ].join("\n"),
      },
      ...sshKeyDetail({ sshUser, publicKey }),
    ],
    actions: tipActions(deviceId),
  };
}

export class TipsReporter {
  constructor({ client, logError = () => {} }) {
    this.client = client;
    this.logError = logError;
    // projectId -> Map(deviceId -> tip)
    this.byProject = new Map();
  }

  set(projectId, tip) {
    if (!Number.isInteger(projectId) || projectId <= 0) return;
    let tips = this.byProject.get(projectId);
    if (!tips) {
      tips = new Map();
      this.byProject.set(projectId, tips);
    }
    tips.set(tip.deviceId, tip);
  }

  clear(projectId, deviceId) {
    if (!Number.isInteger(projectId) || projectId <= 0) return;
    if (!this.byProject.has(projectId)) {
      this.byProject.set(projectId, new Map());
    }
    this.byProject.get(projectId).delete(deviceId);
  }

  /** 指定 id の Tip だけ消す（監視ONへ戻ったデバイスの
   * monitoring-off を消し、同周期の ssh-key は残すため）。
   * スロット自体は作るので、空でも全量置換が送られて消える。 */
  clearIfId(projectId, deviceId, id) {
    if (!Number.isInteger(projectId) || projectId <= 0) return;
    if (!this.byProject.has(projectId)) {
      this.byProject.set(projectId, new Map());
    }
    const tips = this.byProject.get(projectId);
    if (tips.get(deviceId)?.id === id) tips.delete(deviceId);
  }

  async flush() {
    if (
      !this.client?.pluginId ||
      typeof this.client.reportTips !== "function"
    ) {
      return;
    }
    for (const [projectId, tips] of this.byProject) {
      try {
        const response = await this.client.reportTips(projectId, {
          ttlSeconds: TIPS_TTL_SECONDS,
          tips: [...tips.values()],
        });
        if (response && !response.ok) {
          this.logError(
            `Tips報告に失敗しました (project ${projectId}): HTTP ${response.status}`,
          );
        }
      } catch (error) {
        this.logError(
          `Tips報告に失敗しました (project ${projectId}): ${error instanceof Error ? error.message : error}`,
        );
      }
    }
  }
}
