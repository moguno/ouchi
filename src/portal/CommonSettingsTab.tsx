import type { FormEvent } from "react";
import type { PortalDataV2 } from "./types";
import { MAX_PORTAL_TITLE_LENGTH } from "./validation";

interface CommonSettingsTabProps {
  data: PortalDataV2;
  onSavePortalTitle: (event: FormEvent<HTMLFormElement>) => void;
  onTitleDraftChange: (value: string) => void;
  titleDraft: string;
  titleError?: string;
  titleSaveDisabled: boolean;
  titleSaving: boolean;
  saveDisabled?: boolean;
}

export function CommonSettingsTab({
  data,
  onSavePortalTitle,
  onTitleDraftChange,
  titleDraft,
  titleError,
  titleSaveDisabled,
  titleSaving,
  saveDisabled = false,
}: CommonSettingsTabProps) {
  return (
    <div className="ouchi-settings-grid">
      <section aria-labelledby="ouchi-portal-title-settings">
        <h2 id="ouchi-portal-title-settings">ポータルのタイトル</h2>
        <form onSubmit={onSavePortalTitle}>
          <div className="ouchi-setting-fields">
            <label>
              <span>ポータルタイトル</span>
              <input
                aria-label="ポータルタイトル"
                maxLength={MAX_PORTAL_TITLE_LENGTH}
                onChange={(event) =>
                  onTitleDraftChange(event.target.value)
                }
                value={titleDraft}
              />
            </label>
          </div>
          <button
            className="primary"
            disabled={titleSaveDisabled}
            title={
              saveDisabled
                ? "デモモードでは保存されません。"
                : undefined
            }
            type="submit"
          >
            {titleSaving ? "保存中" : "タイトルを保存"}
          </button>
        </form>
        {titleError && <p role="alert">{titleError}</p>}
      </section>
    </div>
  );
}
