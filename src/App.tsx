import { useRef } from "react";
import { OuchiPortal } from "./portal";

export default function App() {
  const yamlDemo = import.meta.env.VITE_PORTAL_DATA_SOURCE === "yaml";
  const yamlUrl =
    import.meta.env.VITE_SAMPLE_LEDGER_URL || "ouchi-ledger.sample.yaml";
  // The brand header stays visible above every portal sub-view, so it
  // is the way home: the portal registers its go-home handler here.
  const goHomeRef = useRef<(() => void) | null>(null);
  const goHome = () => {
    goHomeRef.current?.();
  };

  return (
    <main className="demo-page">
      <header className="demo-portal-title">
        <div className="ouchi-title-block">
          <button
            aria-label="トップへ戻る"
            className="ouchi-home-mark"
            onClick={goHome}
            type="button"
          >
            家
          </button>
          <div>
            <h1>
              <button
                className="ouchi-brand-text"
                onClick={goHome}
                type="button"
              >
                ouchi.local
              </button>
            </h1>
            <p className="ouchi-summary demo-portal-subtitle">
              AIと創る、おうちネットワーク
            </p>
            {yamlDemo && (
              <span className="demo-mode-badge">
                架空サンプルデータ / 保存無効
              </span>
            )}
          </div>
        </div>
      </header>
      <OuchiPortal
        goHomeRef={goHomeRef}
        showTitle={false}
        yamlUrl={yamlDemo ? yamlUrl : undefined}
      />
      <p className="demo-note">
        {yamlDemo
          ? "架空のサンプルデータを使用したGitHub Pages向けデモです。管理画面を試せますが、保存はできません。"
          : "Reactコンポーネント・デモ / SQLite台帳をHono API経由で表示します"}
      </p>
    </main>
  );
}
