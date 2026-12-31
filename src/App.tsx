import { useEffect, useRef, useState } from "react";
import { OuchiPortal } from "./portal";
import {
  parseTerminalHash,
  TerminalWindowPage,
} from "./portal/terminal/TerminalWindow";

const TAGLINES = [
  "AIと創る、おうちネットワーク",
  "あなたのラボを、AIと創る",
  "ホームラボも、チームのラボも",
  "ラボの台帳を、AIと一緒に",
  "ネットワークの真実を、ひとつの台帳に",
];

export default function App() {
  // The terminal's own window loads `#/terminal?…`: render the
  // terminal alone, without the portal around it (2026-12-29).
  const [terminalWindow, setTerminalWindow] = useState(
    () => parseTerminalHash(window.location.hash) !== null,
  );
  useEffect(() => {
    const onHashChange = () =>
      setTerminalWindow(parseTerminalHash(window.location.hash) !== null);
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  const yamlDemo = import.meta.env.VITE_PORTAL_DATA_SOURCE === "yaml";
  const yamlUrl =
    import.meta.env.VITE_SAMPLE_LEDGER_URL || "ouchi-ledger.sample.yaml";
  // The brand header stays visible above every portal sub-view, so it
  // is the way home: the portal registers its go-home handler here.
  const goHomeRef = useRef<(() => void) | null>(null);
  const goHome = () => {
    goHomeRef.current?.();
  };
  // Picked once per page load; re-renders keep the same tagline.
  const [tagline] = useState(
    () => TAGLINES[Math.floor(Math.random() * TAGLINES.length)],
  );

  if (terminalWindow) {
    return <TerminalWindowPage />;
  }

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
              {tagline}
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
      {yamlDemo && (
        <p className="demo-note">
          架空のサンプルデータを使用したGitHub Pages向けデモです。管理画面を試せますが、保存はできません。
        </p>
      )}
    </main>
  );
}
