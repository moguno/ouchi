import "./styles/plugins.css";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  connectPlugin,
  fetchPlugins,
  firePluginAction,
  registerPlugin,
  unregisterPlugin,
  type PluginActionView,
  type PluginViewData,
} from "./apiClient";
import { ActionDialog } from "./ActionDialog";
import { ConfirmDialog } from "./ConfirmDialog";
import { burstNoticePolling } from "./NoticeSnackbars";

// Plugins tab (2026-12-08 design): the user registers a plugin by
// the host port it publishes — that registration is the whole
// ceremony. ouchi delivers events (connect / tick / ...) to the
// slot at that port; the plugin's
// own information (name, description, settings-screen port/path)
// arrives via its join event and fills the card. The settings button
// composes its URL from the current host name and the announced
// port/path, because a plugin container cannot know the host's
// address.

/** Fallback label for a plugin that has not joined yet. */
function pluginLabel(plugin: PluginViewData): string {
  if (plugin.socket !== null) return plugin.socket;
  return plugin.port !== null ? `ポート ${plugin.port}` : "（無効）";
}

function relativeTime(epochMs: number | null): string {
  if (epochMs === null) {
    return "まだありません";
  }
  const seconds = Math.max(0, Math.floor((Date.now() - epochMs) / 1000));
  if (seconds < 5) return "たった今";
  if (seconds < 60) return `${seconds}秒前`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}分前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}時間前`;
  return `${Math.floor(hours / 24)}日前`;
}

function liveness(plugin: PluginViewData): {
  label: string;
  className: string;
} {
  if (plugin.lastOkAt !== null && Date.now() - plugin.lastOkAt < 15_000) {
    return { label: "接続中", className: "is-ok" };
  }
  if (plugin.lastAttemptAt !== null) {
    return { label: "応答なし", className: "is-stale" };
  }
  return { label: "情報待ち", className: "is-waiting" };
}

export function PluginsTab({
  activeProjectId = null,
  saveDisabled = false,
}: {
  activeProjectId?: number | null;
  saveDisabled?: boolean;
}) {
  const [plugins, setPlugins] = useState<PluginViewData[] | null>(null);
  const [openMenuId, setOpenMenuId] = useState<number | null>(null);
  const [pendingAction, setPendingAction] = useState<{
    plugin: PluginViewData;
    action: PluginActionView;
  } | null>(null);
  const [loadError, setLoadError] = useState("");
  const [port, setPort] = useState("");
  const [formError, setFormError] = useState("");
  const [registering, setRegistering] = useState(false);
  const [pendingRemoval, setPendingRemoval] =
    useState<PluginViewData | null>(null);

  const refresh = useCallback(async () => {
    if (saveDisabled) {
      // Demo mode has no API behind it; do not fetch or poll.
      setPlugins([]);
      return;
    }
    try {
      setPlugins(await fetchPlugins());
      setLoadError("");
    } catch {
      setLoadError("プラグインの一覧を取得できませんでした");
    }
  }, [saveDisabled]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  const onRegister = async (event: FormEvent) => {
    event.preventDefault();
    setFormError("");
    setRegistering(true);
    try {
      await registerPlugin(Number(port));
      setPort("");
      await refresh();
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : "登録に失敗しました",
      );
    } finally {
      setRegistering(false);
    }
  };

  // Fire a declared action: with parameters it goes through the
  // form dialog, without it fires immediately. The active project
  // rides along as context; outcomes return as notices.
  const fireAction = async (
    plugin: PluginViewData,
    action: PluginActionView,
    params: Record<string, unknown>,
  ) => {
    await firePluginAction(plugin.id, action.id, {
      projectId: activeProjectId,
      params,
    });
    burstNoticePolling();
  };

  const onActionPressed = (
    plugin: PluginViewData,
    action: PluginActionView,
  ) => {
    setOpenMenuId(null);
    if (action.params && action.params.length > 0) {
      setPendingAction({ plugin, action });
      return;
    }
    void fireAction(plugin, action, {}).catch(() => {
      // A failed invocation shows nothing; the declaration may
      // have changed under us and the next poll reflects reality.
    });
  };

  const onConnect = async (plugin: PluginViewData) => {
    try {
      await connectPlugin(plugin.id);
      await refresh();
    } catch {
      // The next poll shows the outcome.
    }
  };

  const onRemove = async () => {
    if (!pendingRemoval) return;
    try {
      await unregisterPlugin(pendingRemoval.id);
    } catch {
      // The next poll shows the outcome.
    }
    setPendingRemoval(null);
    await refresh();
  };

  // 設定画面ボタンは、join で settings.path まで発表した
  // プラグインにだけ出す。ポートだけの発表はファイル／ログ
  // コールバック先の名乗りで、設定画面は無い（2026-12-22）。
  const settingsUrl = (plugin: PluginViewData): string | null => {
    if (plugin.settingsPort === null || plugin.settingsPath === null) {
      return null;
    }
    return `${window.location.protocol}//${window.location.hostname}:${plugin.settingsPort}${plugin.settingsPath}`;
  };

  return (
    <div className="ouchi-plugins">
      <p className="ouchi-plugins-lead">
        プラグインは ouchi と同じホストで動くプログラムです。プラグインが
        公開しているポート番号を登録すると、ouchi はそのプラグインへ
        イベント（接続・tick など）を届けられるようになります。
        プラグインの情報は、参入イベントで本人から届いたものだけを表示します。
      </p>

      <h3>プラグインの登録</h3>
      <form className="ouchi-plugins-form" onSubmit={onRegister}>
        <label>
          プラグインのポート番号
          <input
            disabled={saveDisabled}
            max={65535}
            min={1}
            onChange={(event) => setPort(event.target.value)}
            placeholder="8091"
            type="number"
            value={port}
          />
        </label>
        <button disabled={saveDisabled || registering || port.trim() === ""} type="submit">
          登録する
        </button>
        {formError ? (
          <p className="ouchi-plugins-error">{formError}</p>
        ) : null}
      </form>

      <h3>登録済みプラグイン</h3>
      {loadError ? <p className="ouchi-plugins-error">{loadError}</p> : null}
      {plugins === null && !loadError ? <p>読み込み中…</p> : null}
      {plugins !== null && plugins.length === 0 ? (
        <p className="ouchi-plugins-empty">
          登録されているプラグインはありません。
        </p>
      ) : null}
      {plugins?.map((plugin) => {
        const live = liveness(plugin);
        const url = settingsUrl(plugin);
        return (
          <article className="ouchi-plugin-card" key={plugin.id}>
            <div className="ouchi-plugin-card-head">
              <strong>{plugin.name ?? "（情報待ち）"}</strong>
              <span className={`ouchi-plugin-chip ${live.className}`}>
                {live.label}
              </span>
            </div>
            {plugin.description ? <p>{plugin.description}</p> : null}
            <dl className="ouchi-plugin-meta">
              <dt>ポート</dt>
              <dd>{plugin.port !== null ? plugin.port : "（無効）"}</dd>
              {plugin.socket !== null ? (
                <>
                  <dt>ソケット</dt>
                  <dd>{plugin.socket}</dd>
                </>
              ) : null}
              <dt>最終応答</dt>
              <dd>{relativeTime(plugin.lastOkAt)}</dd>
            </dl>
            <div className="ouchi-plugin-actions">
              {plugin.actions
                .filter((action) => action.presentation === "button")
                .map((action) => (
                  <button
                    className="ouchi-plugin-button is-primary"
                    key={action.id}
                    onClick={() => onActionPressed(plugin, action)}
                    type="button"
                  >
                    {action.label}
                  </button>
                ))}
              {plugin.actions.some(
                (action) => action.presentation === "menu",
              ) ? (
                <span className="ouchi-plugin-menu-wrap">
                  <button
                    aria-expanded={openMenuId === plugin.id}
                    onClick={() =>
                      setOpenMenuId(
                        openMenuId === plugin.id ? null : plugin.id,
                      )
                    }
                    type="button"
                  >
                    その他のアクション
                  </button>
                  {openMenuId === plugin.id ? (
                    <span className="ouchi-plugin-menu">
                      {plugin.actions
                        .filter((action) => action.presentation === "menu")
                        .map((action) => (
                          <button
                            key={action.id}
                            onClick={() => onActionPressed(plugin, action)}
                            type="button"
                          >
                            {action.label}
                          </button>
                        ))}
                    </span>
                  ) : null}
                </span>
              ) : null}
              {url ? (
                <a
                  className="ouchi-plugin-button is-primary"
                  href={url}
                  rel="noreferrer"
                  target="_blank"
                >
                  設定画面を開く
                </a>
              ) : null}
              <button onClick={() => void onConnect(plugin)} type="button">
                接続イベントを送る
              </button>
              <button
                className="ouchi-plugin-danger"
                onClick={() => setPendingRemoval(plugin)}
                type="button"
              >
                登録を解除
              </button>
            </div>
          </article>
        );
      })}

      {pendingAction ? (
        <ActionDialog
          action={pendingAction.action}
          onClose={() => setPendingAction(null)}
          onFire={async (params) => {
            await fireAction(
              pendingAction.plugin,
              pendingAction.action,
              params,
            );
          }}
        />
      ) : null}

      {pendingRemoval ? (
        <ConfirmDialog
          description={`「${pendingRemoval.name ?? pluginLabel(pendingRemoval)}」の登録を解除します。ouchi からこのプラグインへイベントは届かなくなります。`}
          onCancel={() => setPendingRemoval(null)}
          onConfirm={() => void onRemove()}
          title="プラグインの登録を解除しますか"
        />
      ) : null}
    </div>
  );
}
