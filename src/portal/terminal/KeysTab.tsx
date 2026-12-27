import { useEffect, useState } from "react";
import "./terminal.css";
import {
  addKey,
  generateKeyPair,
  legacyKeyCount,
  loadKeys,
  migrateLegacyKeys,
  removeKey,
  saveKeys,
  setDefaultKey,
  type StoredKey,
} from "./keyVault";

/** Management-screen 鍵 tab: the browser-side key list. Keys
 * live in OPFS under the portal origin (localStorage on
 * plain-HTTP origins where OPFS is unavailable); there is no
 * passphrase unlock. */
export function KeysTab() {
  const [keys, setKeys] = useState<StoredKey[]>();
  const [legacyCount, setLegacyCount] = useState(0);
  const [legacyPassphrase, setLegacyPassphrase] = useState("");
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [pastePrivate, setPastePrivate] = useState("");

  useEffect(() => {
    let cancelled = false;
    void loadKeys()
      .then((loaded) => {
        if (cancelled) return;
        setKeys(loaded);
        setLegacyCount(legacyKeyCount());
      })
      .catch(() => {
        if (!cancelled) setKeys([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function run(action: () => Promise<void>) {
    setError(undefined);
    setNotice(undefined);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "失敗しました");
    }
  }

  async function adopt(next: StoredKey[]) {
    await saveKeys(next);
    setKeys(next);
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
      <p className="ouchi-keys-note">鍵はサーバーに保存しません。</p>

      {error && (
        <p className="ouchi-keys-error" role="alert">
          {error}
        </p>
      )}
      {notice && <p className="ouchi-keys-notice">{notice}</p>}

      {legacyCount > 0 && keys && (
        <form
          className="ouchi-keys-legacy"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              setKeys(await migrateLegacyKeys(keys, legacyPassphrase));
              setLegacyPassphrase("");
              setLegacyCount(0);
              setNotice("旧形式の鍵を移行しました");
            });
          }}
        >
          <span>旧形式の鍵が{legacyCount}件あります</span>
          <input
            aria-label="旧パスフレーズ"
            autoComplete="current-password"
            onChange={(event) => setLegacyPassphrase(event.target.value)}
            placeholder="旧パスフレーズ"
            type="password"
            value={legacyPassphrase}
          />
          <button className="ouchi-keys-button" type="submit">
            移行する
          </button>
        </form>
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
          <div className="ouchi-keys-add-actions">
            <button
              className="ouchi-keys-button"
              disabled={!newName.trim()}
              onClick={() =>
                void run(async () => {
                  const pair = await generateKeyPair(newName.trim());
                  await adopt(
                    await addKey(keys, newName.trim(), pair.privateKey),
                  );
                  setNewName("");
                  setAdding(false);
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
                  await adopt(
                    await addKey(keys, newName.trim(), pastePrivate),
                  );
                  setNewName("");
                  setPastePrivate("");
                  setAdding(false);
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
                      copy(key.privateKey, "秘密鍵をコピーしました")
                    }
                    type="button"
                  >
                    秘密鍵をコピー
                  </button>
                  <button
                    className="ouchi-keys-button"
                    disabled={!key.publicKey}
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
                        void run(async () =>
                          adopt(setDefaultKey(keys, key.id)),
                        )
                      }
                      type="button"
                    >
                      既定にする
                    </button>
                  )}
                  <button
                    className="ouchi-keys-delete"
                    onClick={() =>
                      void run(async () => adopt(removeKey(keys, key.id)))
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
  // SHA256:xxxx…yyyy, as in the mock.
  if (fingerprint.length <= 18) return fingerprint;
  return `${fingerprint.slice(0, 11)}…${fingerprint.slice(-4)}`;
}
