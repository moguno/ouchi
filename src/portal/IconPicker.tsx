import { useEffect, useId, useRef, useState } from "react";
import {
  iconifyIconReference,
  iconReferenceId,
  parseIconifyId,
  urlIconReference,
} from "./iconCatalog";
import { IconifyPicker } from "./IconifyPicker";
import { ServiceIcon } from "./icons";
import { isHttpUrl } from "./validation";
import type { PortalIconReference } from "./types";

/** The editable text form of a reference: "" / the URL / "prefix:name". */
function textFromReference(value: PortalIconReference | null): string {
  if (value === null) {
    return "";
  }
  return iconReferenceId(value);
}

/** Interprets the field text: empty = unset, http(s) = URL, else symbol. */
function referenceFromText(text: string): PortalIconReference | null {
  const trimmed = text.trim();
  if (!trimmed) {
    return null;
  }
  if (isHttpUrl(trimmed)) {
    return urlIconReference(trimmed);
  }
  const parsed = parseIconifyId(trimmed.toLowerCase());
  if (parsed) {
    return iconifyIconReference(parsed.prefix, parsed.name);
  }
  return null;
}

function isInvalidText(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed !== "" &&
    !isHttpUrl(trimmed) &&
    parseIconifyId(trimmed.toLowerCase()) === null
  );
}

export function IconPicker({
  value,
  onChange,
  serviceUrl,
}: {
  value: PortalIconReference | null;
  onChange: (value: PortalIconReference | null) => void;
  serviceUrl?: string;
}) {
  const groupId = useId();
  const [text, setText] = useState(() => textFromReference(value));
  const [pickerOpen, setPickerOpen] = useState(false);
  // The value this picker emitted most recently. An invalid draft
  // emits null (unset) while the text stays in the field, so the sync
  // below must not treat that null as an external change.
  const emittedRef = useRef<PortalIconReference | null>(value);

  useEffect(() => {
    if (value === emittedRef.current) {
      return;
    }
    setText(textFromReference(value));
  }, [value]);

  function emit(nextText: string) {
    setText(nextText);
    const next = referenceFromText(nextText);
    emittedRef.current = next;
    onChange(next);
  }

  const invalid = isInvalidText(text);

  return (
    <div
      aria-labelledby={`${groupId}-label`}
      className="ouchi-icon-picker"
      role="group"
    >
      <div className="ouchi-icon-picker-heading">
        <div>
          <span id={`${groupId}-label`}>アイコン</span>
        </div>
      </div>

      <div className="ouchi-icon-field-row">
        <span className="ouchi-icon-field-preview">
          <ServiceIcon iconKey={value} serviceUrl={serviceUrl} size={32} />
        </span>
        <input
          aria-label="アイコン"
          className="ouchi-icon-field-input"
          onChange={(event) => emit(event.target.value)}
          placeholder="mdi:server、https://example.com/icon.svg"
          type="text"
          value={text}
        />
        <button
          aria-label="検索"
          className="ouchi-iconify-search-button ouchi-icon-field-search"
          onClick={() => setPickerOpen(true)}
          type="button"
        >
          <svg
            aria-hidden="true"
            fill="none"
            height="18"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="2.2"
            viewBox="0 0 24 24"
            width="18"
          >
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d="M15.5 15.5 L21 21" />
          </svg>
        </button>
      </div>
      <small className="ouchi-iconify-hint">
        空欄 = デフォルトアイコン／ http(s):// から始まると URL アイコン ／
        それ以外は Iconify のシンボル名。
      </small>
      {invalid && (
        <p className="ouchi-iconify-note">
          URL か シンボル名（例: mdi:server）として解釈できません。
        </p>
      )}

      {pickerOpen && (
        <IconifyPicker
          onClose={() => setPickerOpen(false)}
          onConfirm={(id) => {
            emit(id);
            setPickerOpen(false);
          }}
          value={text}
        />
      )}
    </div>
  );
}
