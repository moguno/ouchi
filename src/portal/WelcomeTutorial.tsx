import "./styles/welcome-tutorial.css";

/**
 * The getting-started panel shown while the active project has no
 * networks yet (mock29, user-approved 2026-11-28). Like GitLab's /
 * GitHub's empty-project pages it offers ways in: let pochi draw
 * the host ouchi runs on (initial setup, 2026-12-23; mock
 * approved the same day), draw it yourself starting from a
 * network, or connect an AI agent over MCP and let it draw. The
 * MCP settings are always visible — no toggle — and the URL is
 * built from the host the portal itself was opened on, since the
 * MCP server lives on the same machine. The initial-setup card
 * is absent without a handler (demo / read-only).
 */
export function WelcomeTutorial({
  onAddNetwork,
  onInitialSetup,
}: {
  onAddNetwork: () => void;
  onInitialSetup?: () => void;
}) {
  const mcpUrl =
    typeof window !== "undefined"
      ? `http://${window.location.hostname}:3333/mcp`
      : "http://localhost:3333/mcp";
  const mcpConfig = JSON.stringify(
    { mcpServers: { ouchi: { url: mcpUrl } } },
    null,
    2,
  );

  return (
    <div className="ouchi-welcome">
      <h2 className="ouchi-welcome-heading">さぁ、はじめよう！</h2>
      <p className="ouchi-welcome-sub">
        ここにあなたのホームラボを描いていきましょう。
      </p>
      <div className="ouchi-welcome-stack">
        {onInitialSetup ? (
          <section className="ouchi-welcome-card">
            <h3>自動で描く</h3>
            <p>
              ouchi.localが動いているサーバーのネットワーク・デバイス・サービスを自動で登録します。
            </p>
            <button
              className="ouchi-welcome-add"
              onClick={onInitialSetup}
              type="button"
            >
              初期セットアップ
            </button>
          </section>
        ) : null}
        <section className="ouchi-welcome-card">
          <h3>自分で描く</h3>
          <ol className="ouchi-welcome-steps">
            <li>ネットワークを作る</li>
            <li>デバイス（物理マシン、VM、ネットワーク機器）を作る</li>
            <li>デバイスのインターフェースを作り、ネットワークと関連付ける</li>
            <li>デバイスに管理インターフェースを設定する</li>
            <li>デバイス上で動いているサービスを登録する</li>
          </ol>
          <button
            className="ouchi-welcome-add"
            onClick={onAddNetwork}
            type="button"
          >
            ネットワークを追加
          </button>
        </section>
        <section className="ouchi-welcome-card">
          <h3>AIに描いてもらう</h3>
          <p>
            AIエージェントを MCP
            で接続すると、会話するだけでネットワークやデバイスを台帳に描いてくれます。下の設定をお使いの
            AI エージェントに貼り付けてください。
          </p>
          <div className="ouchi-welcome-mcp">
            <p className="ouchi-welcome-mcp-label">MCP サーバー URL</p>
            <div className="ouchi-welcome-url">
              <span>{mcpUrl}</span>
            </div>
            <pre className="ouchi-welcome-config">{mcpConfig}</pre>
            <p className="ouchi-welcome-hint">
              接続できたら「この家のネットワークを描いて」と頼むだけです。
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
