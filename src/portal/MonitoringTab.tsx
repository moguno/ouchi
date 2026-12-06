import { useState, type FormEvent } from "react";
import type { StatusCardKey } from "./types";

interface MonitoringTabProps {
  onSaveStatusTimeout: (event: FormEvent<HTMLFormElement>) => void;
  onStatusTimeoutDraftChange: (value: string) => void;
  statusTimeoutDraft: string;
  statusTimeoutError?: string;
  statusTimeoutSaveDisabled: boolean;
  statusTimeoutSaving: boolean;
  onSaveStatusCardKeys: (event: FormEvent<HTMLFormElement>) => void;
  onStatusCardKeysDraftChange: (entries: StatusCardKey[]) => void;
  statusCardKeysDraft: StatusCardKey[];
  statusCardKeysError?: string;
  statusCardKeysSaveDisabled: boolean;
  statusCardKeysSaving: boolean;
  saveDisabled?: boolean;
}

/** Monitoring settings (2026-12-05): the status timeout and the
 * status view's card display profile, gathered from the common
 * settings into their own tab. The display profile is edited as a
 * list of key rows with an optional label per key. */
export function MonitoringTab({
  onSaveStatusTimeout,
  onStatusTimeoutDraftChange,
  statusTimeoutDraft,
  statusTimeoutError,
  statusTimeoutSaveDisabled,
  statusTimeoutSaving,
  onSaveStatusCardKeys,
  onStatusCardKeysDraftChange,
  statusCardKeysDraft,
  statusCardKeysError,
  statusCardKeysSaveDisabled,
  statusCardKeysSaving,
  saveDisabled = false,
}: MonitoringTabProps) {
  const [newKey, setNewKey] = useState("");
  const [newLabel, setNewLabel] = useState("");
  // The display profile is a two-way choice in the UI (2026-12-06):
  // "show everything" is stored as a single "*" entry, "only the
  // listed keys" as the plain list. Named entries are stashed while
  // "everything" is selected so switching back restores them.
  const namedEntries = statusCardKeysDraft.filter(
    (entry) => entry.key !== "*",
  );
  const mode = statusCardKeysDraft.some((entry) => entry.key === "*")
    ? "all"
    : "specified";
  const [stashedNamed, setStashedNamed] = useState<StatusCardKey[] | null>(
    null,
  );

  function selectAll() {
    setStashedNamed(namedEntries);
    onStatusCardKeysDraftChange([{ key: "*" }]);
  }

  function selectSpecified() {
    onStatusCardKeysDraftChange(stashedNamed ?? namedEntries);
    setStashedNamed(null);
  }

  function updateEntry(index: number, patch: Partial<StatusCardKey>) {
    if (patch.key !== undefined && patch.key.trim() === "*") {
      selectAll();
      return;
    }
    onStatusCardKeysDraftChange(
      namedEntries.map((entry, i) =>
        i === index ? { ...entry, ...patch } : entry,
      ),
    );
  }

  function removeEntry(index: number) {
    onStatusCardKeysDraftChange(
      namedEntries.filter((_, i) => i !== index),
    );
  }

  function addEntry() {
    const key = newKey.trim();
    if (key === "") {
      return;
    }
    if (key === "*") {
      selectAll();
      setNewKey("");
      setNewLabel("");
      return;
    }
    const label = newLabel.trim();
    onStatusCardKeysDraftChange([
      ...namedEntries,
      label ? { key, label } : { key },
    ]);
    setNewKey("");
    setNewLabel("");
  }

  return (
    <div className="ouchi-settings-grid">
      <section aria-labelledby="ouchi-status-timeout-settings">
        <h2 id="ouchi-status-timeout-settings">ステータスのタイムアウト</h2>
        <p>
          外部からのステータス更新がこの時間途絶えたら、そのデバイス／サービスを異常（err）と判定します。
        </p>
        <form onSubmit={onSaveStatusTimeout}>
          <div className="ouchi-setting-fields">
            <label>
              <span>タイムアウト（秒）</span>
              <input
                aria-label="ステータスのタイムアウト（秒）"
                inputMode="numeric"
                max={604800}
                min={1}
                onChange={(event) =>
                  onStatusTimeoutDraftChange(event.target.value)
                }
                type="number"
                value={statusTimeoutDraft}
              />
            </label>
          </div>
          <button
            className="primary"
            disabled={statusTimeoutSaveDisabled}
            title={
              saveDisabled
                ? "デモモードでは保存されません。"
                : undefined
            }
            type="submit"
          >
            {statusTimeoutSaving ? "保存中" : "タイムアウトを保存"}
          </button>
        </form>
        {statusTimeoutError && <p role="alert">{statusTimeoutError}</p>}
      </section>

      <section aria-labelledby="ouchi-status-card-keys-settings">
        <h2 id="ouchi-status-card-keys-settings">
          ステータスカードの表示キー
        </h2>
        <p>
          ステータスビューのデバイスカードに出すプロパティの選び方です。
        </p>
        <form onSubmit={onSaveStatusCardKeys}>
          <div
            aria-label="表示キーの選び方"
            className="ouchi-status-key-modes"
            role="radiogroup"
          >
            <label className="ouchi-status-key-mode">
              <input
                checked={mode === "all"}
                name="status-card-key-mode"
                onChange={selectAll}
                type="radio"
              />
              <span>すべての項目を表示</span>
            </label>
            <label className="ouchi-status-key-mode">
              <input
                checked={mode === "specified"}
                name="status-card-key-mode"
                onChange={selectSpecified}
                type="radio"
              />
              <span>指定した項目のみを表示</span>
            </label>
          </div>
          {mode === "all" ? (
            <p>報告されたプロパティをすべて、報告順に出します。</p>
          ) : (
            <>
              <p>
                下のリストにあるキーだけを、上の行から順に出します。ラベルを付けるとカードではラベルで表示します（空ならキー名）。リストを空にすると何も出しません。
              </p>
              <div className="ouchi-status-key-rows">
                {namedEntries.map((entry, index) => (
              <div className="ouchi-status-key-row" key={index}>
                <span className="ouchi-status-key-order">{index + 1}</span>
                <input
                  aria-label={`表示キー ${index + 1} のキー`}
                  onChange={(event) =>
                    updateEntry(index, { key: event.target.value })
                  }
                  placeholder="キー（例: CPU）"
                  value={entry.key}
                />
                <input
                  aria-label={`表示キー ${index + 1} のラベル`}
                  onChange={(event) =>
                    updateEntry(index, { label: event.target.value })
                  }
                  placeholder="ラベル（任意）"
                  value={entry.label ?? ""}
                />
                <button
                  onClick={() => removeEntry(index)}
                  type="button"
                >
                  削除
                </button>
              </div>
            ))}
            <div className="ouchi-status-key-row">
              <span className="ouchi-status-key-order" />
              <input
                aria-label="追加する表示キー"
                onChange={(event) => setNewKey(event.target.value)}
                placeholder="追加するキー（例: Uptime）"
                value={newKey}
              />
              <input
                aria-label="追加する表示キーのラベル"
                onChange={(event) => setNewLabel(event.target.value)}
                placeholder="ラベル（任意）"
                value={newLabel}
              />
                  <button
                    disabled={newKey.trim() === ""}
                    onClick={addEntry}
                    type="button"
                  >
                    追加
                  </button>
                </div>
              </div>
            </>
          )}
          <button
            className="primary"
            disabled={statusCardKeysSaveDisabled}
            title={
              saveDisabled
                ? "デモモードでは保存されません。"
                : undefined
            }
            type="submit"
          >
            {statusCardKeysSaving ? "保存中" : "表示キーを保存"}
          </button>
        </form>
        {statusCardKeysError && <p role="alert">{statusCardKeysError}</p>}
      </section>
    </div>
  );
}
