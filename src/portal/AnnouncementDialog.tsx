import { useRef, useState } from "react";
import { ManageDialog } from "./ManageDialog";
import {
  ANNOUNCEMENT_MAX_LINES,
  ANNOUNCEMENT_MAX_LINE_LENGTH,
  announcementLines,
} from "./announcement";

/**
 * The announcement editor (2026-12-20, multi-line
 * 2026-12-22), opened from a device card's / service tile's
 * hamburger menu: one announcement per line, at most five
 * lines of at most 100 characters each. Empty lines are
 * discarded on save; saving nothing clears the announcement.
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
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lines = announcementLines(value);
  const invalid =
    lines.length > ANNOUNCEMENT_MAX_LINES ||
    lines.some((line) => line.length > ANNOUNCEMENT_MAX_LINE_LENGTH);

  function save(next: string) {
    setSaving(true);
    void onSave(next).finally(() => setSaving(false));
  }

  return (
    <ManageDialog
      initialFocusRef={inputRef}
      onClose={onClose}
      title="アナウンス"
    >
      <div className="ouchi-manage-form">
        <textarea
          aria-label="アナウンス"
          className="ouchi-announcement-input"
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              (event.ctrlKey || event.metaKey) &&
              !invalid &&
              !saving
            ) {
              event.preventDefault();
              save(value);
            }
          }}
          ref={inputRef}
          rows={ANNOUNCEMENT_MAX_LINES}
          value={value}
        />
        <div className="ouchi-announcement-count">
          {lines.length} / {ANNOUNCEMENT_MAX_LINES}行
        </div>
        <div className="ouchi-manage-form-actions">
          <button
            className="ouchi-manage-danger"
            disabled={!initialValue || saving}
            onClick={() => save("")}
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
            disabled={invalid || saving}
            onClick={() => save(value)}
            type="button"
          >
            保存
          </button>
        </div>
      </div>
    </ManageDialog>
  );
}
