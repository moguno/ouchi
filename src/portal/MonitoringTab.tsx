import type { FormEvent } from "react";

interface MonitoringTabProps {
  onSaveStatusTimeout: (event: FormEvent<HTMLFormElement>) => void;
  onStatusTimeoutDraftChange: (value: string) => void;
  statusTimeoutDraft: string;
  statusTimeoutError?: string;
  statusTimeoutSaveDisabled: boolean;
  statusTimeoutSaving: boolean;
  saveDisabled?: boolean;
}

/** Monitoring settings (2026-12-05): the status timeout, gathered
 * from the common settings into their own tab. (The card display
 * profile that also lived here was abolished on 2026-12-10 —
 * which keys a card shows is declared by the reporter through
 * each property's `important` flag.) */
export function MonitoringTab({
  onSaveStatusTimeout,
  onStatusTimeoutDraftChange,
  statusTimeoutDraft,
  statusTimeoutError,
  statusTimeoutSaveDisabled,
  statusTimeoutSaving,
  saveDisabled = false,
}: MonitoringTabProps) {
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
    </div>
  );
}
