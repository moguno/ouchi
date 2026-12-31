import { useCallback, useEffect, useState } from "react";
import "./terminal.css";
import { clearBrowserKeys, loadKeys } from "./keyVault";

type KeyPurpose = "monitor" | "terminal" | "plugin";
const PURPOSE_LABELS: Record<KeyPurpose, string> = {
  monitor: "監視用",
  terminal: "対話用",
  plugin: "プラグイン用",
};

interface ServerKey {
  id: string;
  name: string;
  purpose: KeyPurpose;
  publicKey: string;
  fingerprint: string;
  isDefault: boolean;
}

/** Management-screen 鍵 tab: ouchi-held keys (2026-12-28).
 * Private keys live on the server and are never returned;
 * this tab shows metadata + public keys. Browser-held keys
 * from before the move can be imported once, then cleared. */
export function KeysTab() {
  const [keys, setKeys] = useState<ServerKey[]>();
  const [browserCount, setBrowserCount] = useState(0);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPurpose, setNewPurpose] = useState<KeyPurpose>("terminal");
  const [pastePrivate, setPastePrivate] = useState("");

  const reload = useCallback(async () => {
    const response = await fetch("/api/keys");
    if (!response.ok) throw new Error("鍵を取得できませんでした");
    const body = (await response.json()) as { keys: ServerKey[] };
    setKeys(body.keys);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void reload().catch(() => {
      if (!cancelled) setKeys([]);
    });
    void loadKeys()
      .then((loaded) => {
        if (!cancelled) setBrowserCount(loaded.length);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [reload]);

  async function run(action: () => Promise<void>) {
    setError(undefined);
    setNotice(undefined);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "失敗しました");
    }
  }

  async function api(path: string, init?: RequestInit) {
    const response = await fetch(path, {
      ...init,
      headers: { "content-type": "application/json" },
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        issues?: Array<{ message: string }>;
      };
      throw new Error(
        body.issues?.[0]?.message ?? body.error ?? "失敗しました",
      );
    }
    return response;
  }

  function copy(text: string, message: string) {
    void navigator.clipboard
      .writeText(text)
      .then(() => setNotice(message))
      .catch(() => setError("コピーできませんでした"));
  }

  return (
    <div className="ouchi-keys">
      <div className="ouchi-keys-heading">
        <h3>秘密鍵</h3>
        <button
          className="ouchi-keys-add"
          disabled={!keys}
          onClick={() => setAdding((value) => !value)}
          type="button"
        >
          ＋ 鍵を追加
        </button>
      </div>
      <p className="ouchi-keys-note">鍵はouchiに保存します。</p>

      {error && (
        <p className="ouchi-keys-error" role="alert">
          {error}
        </p>
      )}
      {notice && <p className="ouchi-keys-notice">{notice}</p>}

      {browserCount > 0 && (
        <div className="ouchi-keys-legacy">
          <span>ブラウザに鍵が{browserCount}件あります</span>
          <button
            className="ouchi-keys-button"
            onClick={() =>
              void run(async () => {
                const browserKeys = await loadKeys();
                for (const key of browserKeys) {
                  await api("/api/keys", {
                    method: "POST",
                    body: JSON.stringify({
                      name: key.name,
                      purpose: "terminal",
                      privateKey: key.privateKey,
                    }),
                  });
                }
                await clearBrowserKeys();
                setBrowserCount(0);
                await reload();
                setNotice("ブラウザの鍵をouchiへ移しました");
              })
            }
            type="button"
          >
            ouchiへ移す
          </button>
        </div>
      )}

      {adding && keys && (
        <div className="ouchi-keys-add-form">
          <label>
            名前
            <input
              aria-label="鍵の名前"
              onChange={(event) => setNewName(event.target.value)}
              value={newName}
            />
          </label>
          <label>
            用途
            <select
              aria-label="鍵の用途"
              onChange={(event) =>
                setNewPurpose(event.target.value as KeyPurpose)
              }
              value={newPurpose}
            >
              {(Object.keys(PURPOSE_LABELS) as KeyPurpose[]).map(
                (purpose) => (
                  <option key={purpose} value={purpose}>
                    {PURPOSE_LABELS[purpose]}
                  </option>
                ),
              )}
            </select>
          </label>
          <div className="ouchi-keys-add-actions">
            <button
              className="ouchi-keys-button"
              disabled={!newName.trim()}
              onClick={() =>
                void run(async () => {
                  await api("/api/keys", {
                    method: "POST",
                    body: JSON.stringify({
                      name: newName.trim(),
                      purpose: newPurpose,
                    }),
                  });
                  setNewName("");
                  setAdding(false);
                  await reload();
                })
              }
              type="button"
            >
              新規生成して追加
            </button>
          </div>
          <label>
            秘密鍵を貼り付け
            <textarea
              aria-label="秘密鍵"
              onChange={(event) => setPastePrivate(event.target.value)}
              rows={4}
              value={pastePrivate}
            />
          </label>
          <div className="ouchi-keys-add-actions">
            <button
              className="ouchi-keys-button"
              disabled={
                !newName.trim() ||
                !pastePrivate.includes("PRIVATE KEY-----")
              }
              onClick={() =>
                void run(async () => {
                  await api("/api/keys", {
                    method: "POST",
                    body: JSON.stringify({
                      name: newName.trim(),
                      purpose: newPurpose,
                      privateKey: pastePrivate,
                    }),
                  });
                  setNewName("");
                  setPastePrivate("");
                  setAdding(false);
                  await reload();
                })
              }
              type="button"
            >
              貼り付けた鍵を追加
            </button>
          </div>
        </div>
      )}

      {keys && keys.length === 0 ? (
        <p className="ouchi-keys-empty">鍵はまだありません。</p>
      ) : keys ? (
        <table className="ouchi-keys-table">
          <thead>
            <tr>
              <th>名前</th>
              <th>用途</th>
              <th>公開鍵</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {keys.map((key) => (
              <tr key={key.id}>
                <td>
                  <strong>{key.name}</strong>
                  {key.isDefault && (
                    <span className="ouchi-keys-default">既定</span>
                  )}
                </td>
                <td>{PURPOSE_LABELS[key.purpose]}</td>
                <td className="ouchi-keys-public">
                  <code>{publicKeySummary(key.publicKey)}</code>
                  {key.fingerprint && (
                    <small>{fingerprintSummary(key.fingerprint)}</small>
                  )}
                </td>
                <td className="ouchi-keys-row-actions">
                  <button
                    className="ouchi-keys-button"
                    onClick={() =>
                      copy(key.publicKey, "公開鍵をコピーしました")
                    }
                    type="button"
                  >
                    公開鍵をコピー
                  </button>
                  {!key.isDefault && (
                    <button
                      className="ouchi-keys-button"
                      onClick={() =>
                        void run(async () => {
                          await api(`/api/keys/${key.id}`, {
                            method: "PATCH",
                            body: JSON.stringify({ isDefault: true }),
                          });
                          await reload();
                        })
                      }
                      type="button"
                    >
                      既定にする
                    </button>
                  )}
                  <button
                    className="ouchi-keys-delete"
                    onClick={() =>
                      void run(async () => {
                        await api(`/api/keys/${key.id}`, {
                          method: "DELETE",
                        });
                        await reload();
                      })
                    }
                    type="button"
                  >
                    削除
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}

function publicKeySummary(publicKey: string): string {
  const [algorithm, blob] = publicKey.trim().split(/\s+/);
  if (!algorithm || !blob) return "—";
  return `${algorithm} ${blob.slice(0, 6)}…`;
}

function fingerprintSummary(fingerprint: string): string {
  if (fingerprint.length <= 18) return fingerprint;
  return `${fingerprint.slice(0, 11)}…${fingerprint.slice(-4)}`;
}
