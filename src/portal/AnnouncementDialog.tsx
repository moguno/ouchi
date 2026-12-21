import { useRef, useState } from "react";
import { ManageDialog } from "./ManageDialog";

/**
 * The announcement editor (2026-12-20), opened from a device
 * card's / service tile's hamburger menu: one line, at most 100
 * characters. Saving an empty line clears the announcement.
 */
export function AnnouncementDialog({
  initialValue,
  onClose,
  onSave,
}: {
  initialValue: string;
  onClose: () => void;
  onSave: (value: string) => Promise<void>;
}) {
  const [value, setValue] = useState(initialValue);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const tooLong = value.length > 100;

  return (
    <ManageDialog
      initialFocusRef={inputRef}
      onClose={onClose}
      title="アナウンス"
    >
      <div className="ouchi-manage-form">
        <input
          aria-label="アナウンス"
          className="ouchi-announcement-input"
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !tooLong && !saving) {
              event.preventDefault();
              setSaving(true);
              void onSave(value).finally(() => setSaving(false));
            }
          }}
          ref={inputRef}
          type="text"
          value={value}
        />
        <div className="ouchi-announcement-count">
          {value.length} / 100
        </div>
        <div className="ouchi-manage-form-actions">
          <button
            className="ouchi-manage-danger"
            disabled={!initialValue || saving}
            onClick={() => {
              setSaving(true);
              void onSave("").finally(() => setSaving(false));
            }}
            style={{ marginRight: "auto" }}
            type="button"
          >
            消す
          </button>
          <button onClick={onClose} type="button">
            キャンセル
          </button>
          <button
            className="primary"
            disabled={tooLong || saving}
            onClick={() => {
              setSaving(true);
              void onSave(value).finally(() => setSaving(false));
            }}
            type="button"
          >
            保存
          </button>
        </div>
      </div>
    </ManageDialog>
  );
}
