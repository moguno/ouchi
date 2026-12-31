// VB6/Delphi-style property grid for the 3-pane management
// screen (2026-12-11): name/value rows grouped into
// collapsible categories, one editor per value type, and a
// description pane for the selected property at the bottom.
// Rows commit immediately; a rejected commit reverts the
// editor and the caller surfaces the reason.

import { useEffect, useRef, useState } from "react";
import { IconifyPicker } from "../IconifyPicker";
import { iconifyIconUrl } from "../iconCatalog";
import { ServiceIcon } from "../icons";
import { DeviceIcon } from "../DeviceCard";
import type {
  PortalDeviceCategory,
  PortalIconReference,
} from "../types";

/** Editor kinds. The first eight match the plugin property
 * schema types one to one; ranges and readonly are main-only. */
export type PropertyEditorKind =
  | "string"
  | "multiline"
  | "number"
  | "boolean"
  | "select"
  | "color"
  | "icon"
  | "array"
  | "map"
  | "ranges"
  | "readonly";

export type PropertyItemKind =
  | "string"
  | "number"
  | "boolean"
  | "select"
  | "color";


/** Hex form for the native color input, which only accepts
 * #rrggbb. Named colors (blue, ...) and other CSS colors are
 * normalized through a canvas context; the stored value itself
 * is never rewritten. Unparseable values fall back to gray. */
function swatchHex(value: string): string {
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value;
  if (typeof document !== "undefined") {
    const context = document.createElement("canvas").getContext("2d");
    if (context) {
      context.fillStyle = "#888888";
      context.fillStyle = value;
      if (/^#[0-9a-fA-F]{6}$/.test(context.fillStyle)) {
        return context.fillStyle;
      }
    }
  }
  return "#888888";
}

export interface PropertyRow {
  key: string;
  label: string;
  /** Accessible name when the visible label repeats across
   * categories (e.g. 有効 in SSH接続 and 管理画面). */
  ariaLabel?: string;
  category: string;
  /** The category starts collapsed (until the user opens it).
   * Any row in the category may carry the flag. */
  categoryInitiallyCollapsed?: boolean;
  description: string;
  editor: PropertyEditorKind;
  /** Current value in string form (boolean: "true"/"false",
   * "" when the declared default applies). */
  value: string;
  options?: { value: string; label: string; icon?: string }[];
  /** Element/value editor for array and map rows. */
  itemType?: PropertyItemKind;
  placeholder?: string;
  /** boolean/select rows offer a （既定） choice (value ""). */
  allowDefault?: boolean;
  /** Registry key shown in the description pane (plugin rows). */
  keyLabel?: string;
  /** For the icon editor: preview fallback URL. */
  serviceUrl?: string;
  /** For the icon editor: icon shown when the value is unset. */
  defaultIconKey?: PortalIconReference;
  /** For the icon editor: device category whose default mark
   * shows when the value is unset. */
  defaultDeviceCategory?: PortalDeviceCategory;
  /** Row-level disable (e.g. mutually exclusive fields). */
  disabled?: boolean;
  /** Undefined means read-only. Rejection reverts the editor. */
  commit?: (value: string) => Promise<void>;
}

interface PropertyGridProps {
  title: string;
  rows: PropertyRow[];
  /** Focus this row's editor (after creating an entity). */
  focusKey?: string;
  focusNonce?: number;
  disabled?: boolean;
}

export function PropertyGrid({
  title,
  rows,
  focusKey,
  focusNonce,
  disabled = false,
}: PropertyGridProps) {
  const [selectedKey, setSelectedKey] = useState<string>();
  // Only the user's own toggles are stored; a category the
  // user has not touched follows its rows'
  // categoryInitiallyCollapsed flag, so categories that
  // appear later (plugin rows arriving async) still start
  // in their initial state. The caller remounts the grid
  // (key) when the selection changes, clearing the toggles.
  const [collapsedOverrides, setCollapsedOverrides] = useState<
    Record<string, boolean>
  >({});
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!focusKey) return;
    const input = rootRef.current?.querySelector<HTMLInputElement>(
      `[data-property-key="${focusKey}"] input`,
    );
    if (input) {
      input.focus();
      input.select();
      setSelectedKey(focusKey);
    }
  }, [focusKey, focusNonce]);

  const categories: { name: string; rows: PropertyRow[] }[] = [];
  for (const row of rows) {
    const group = categories.find((c) => c.name === row.category);
    if (group) group.rows.push(row);
    else categories.push({ name: row.category, rows: [row] });
  }
  const selected = rows.find((row) => row.key === selectedKey);

  return (
    <div className="ouchi-m3-grid" ref={rootRef}>
      <div className="ouchi-m3-grid-title">{title}</div>
      <div className="ouchi-m3-grid-body">
        {categories.map((group) => {
          const collapsed =
            collapsedOverrides[group.name] ??
            group.rows.some((row) => row.categoryInitiallyCollapsed);
          return (
          <div className="ouchi-m3-category" key={group.name}>
            <button
              aria-expanded={!collapsed}
              className="ouchi-m3-category-head"
              onClick={() =>
                setCollapsedOverrides((prev) => ({
                  ...prev,
                  [group.name]: !collapsed,
                }))
              }
              type="button"
            >
              <span aria-hidden="true">
                {collapsed ? "▶" : "▼"}
              </span>
              {group.name}
            </button>
            {!collapsed &&
              group.rows.map((row) => (
                <div
                  className={`ouchi-m3-row${
                    selectedKey === row.key ? " is-selected" : ""
                  }`}
                  data-property-key={row.key}
                  key={row.key}
                  onFocus={() => setSelectedKey(row.key)}
                  onClick={() => setSelectedKey(row.key)}
                >
                  <span className="ouchi-m3-row-name">{row.label}</span>
                  <span className="ouchi-m3-row-value">
                    <RowEditor
                      disabled={disabled || row.disabled === true}
                      row={row}
                    />
                  </span>
                </div>
              ))}
          </div>
          );
        })}
        {rows.length === 0 && (
          <p className="ouchi-m3-grid-empty">項目を選択してください</p>
        )}
      </div>
      <div className="ouchi-m3-description">
        {selected ? (
          <>
            <strong>{selected.label}</strong>
            {selected.keyLabel && (
              <span className="ouchi-m3-description-key">
                {selected.keyLabel}
              </span>
            )}
            <p>{selected.description}</p>
          </>
        ) : (
          <p>プロパティを選ぶと説明が表示されます</p>
        )}
      </div>
    </div>
  );
}

function RowEditor({
  row,
  disabled,
}: {
  row: PropertyRow;
  disabled: boolean;
}) {
  const readOnly = disabled || !row.commit;
  switch (row.editor) {
    case "boolean":
      return (
        <select
          aria-label={row.ariaLabel ?? row.label}
          disabled={readOnly}
          onChange={(event) => void row.commit?.(event.target.value)}
          value={row.value}
        >
          {row.allowDefault && <option value="">（既定）</option>}
          <option value="true">はい</option>
          <option value="false">いいえ</option>
        </select>
      );
    case "select": {
      const selectedIcon = (row.options ?? []).find(
        (option) => option.value === row.value,
      )?.icon;
      const iconSrc = selectedIcon ? iconifyIconUrl(selectedIcon) : null;
      return (
        <span className="ouchi-m3-select-with-icon">
          {iconSrc && (
            <img alt="" aria-hidden="true" height={20} src={iconSrc} width={20} />
          )}
          <select
            aria-label={row.ariaLabel ?? row.label}
            disabled={readOnly}
            onChange={(event) => void row.commit?.(event.target.value)}
            value={row.value}
          >
            {row.allowDefault && <option value="">（既定）</option>}
            {(row.options ?? []).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </span>
      );
    }
    case "color":
      return <ColorEditor disabled={readOnly} row={row} />;
    case "array":
      return <ArrayEditor disabled={readOnly} row={row} />;
    case "map":
      return <MapEditor disabled={readOnly} row={row} />;
    case "ranges":
      return <RangesEditor disabled={readOnly} row={row} />;
    case "icon":
      return <IconEditor disabled={readOnly} row={row} />;
    case "multiline":
      return <MultilineEditor disabled={readOnly} row={row} />;
    case "readonly":
      return <span className="ouchi-m3-readonly">{row.value}</span>;
    default:
      return (
        <TextEditor
          disabled={readOnly}
          numeric={row.editor === "number"}
          row={row}
        />
      );
  }
}

function TextEditor({
  row,
  disabled,
  numeric,
}: {
  row: PropertyRow;
  disabled: boolean;
  numeric: boolean;
}) {
  const [draft, setDraft] = useState(row.value);
  useEffect(() => setDraft(row.value), [row.value]);

  async function commit() {
    if (draft === row.value) return;
    try {
      await row.commit?.(draft);
    } catch {
      setDraft(row.value);
    }
  }

  return (
    <input
      aria-label={row.ariaLabel ?? row.label}
      disabled={disabled}
      inputMode={numeric ? "numeric" : undefined}
      onBlur={() => void commit()}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") setDraft(row.value);
      }}
      placeholder={row.placeholder}
      type="text"
      value={draft}
    />
  );
}

/** Multi-line text (announcements): Enter adds a line, the
 * commit happens on blur like the single-line editor. The
 * box is one line tall when empty and grows with the input
 * up to five lines. */
function MultilineEditor({
  row,
  disabled,
}: {
  row: PropertyRow;
  disabled: boolean;
}) {
  const [draft, setDraft] = useState(row.value);
  useEffect(() => setDraft(row.value), [row.value]);

  async function commit() {
    if (draft === row.value) return;
    try {
      await row.commit?.(draft);
    } catch {
      setDraft(row.value);
    }
  }

  return (
    <textarea
      aria-label={row.ariaLabel ?? row.label}
      disabled={disabled}
      onBlur={() => void commit()}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Escape") setDraft(row.value);
      }}
      placeholder={row.placeholder}
      rows={Math.min(5, Math.max(1, draft.split("\n").length))}
      value={draft}
    />
  );
}

function ColorEditor({
  row,
  disabled,
}: {
  row: PropertyRow;
  disabled: boolean;
}) {
  const [draft, setDraft] = useState(row.value);
  useEffect(() => setDraft(row.value), [row.value]);
  const swatch = swatchHex(draft);

  async function commit(value: string) {
    if (value === row.value) return;
    try {
      await row.commit?.(value);
    } catch {
      setDraft(row.value);
    }
  }

  return (
    <span className="ouchi-m3-color">
      <input
        aria-label={`${row.ariaLabel ?? row.label}（色）`}
        disabled={disabled}
        onChange={(event) => {
          setDraft(event.target.value);
          void commit(event.target.value);
        }}
        type="color"
        value={swatch}
      />
      <input
        aria-label={row.ariaLabel ?? row.label}
        disabled={disabled}
        onBlur={() => void commit(draft)}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        type="text"
        value={draft}
      />
    </span>
  );
}

/** One scalar element/value editor inside array and map rows.
 * Values travel in string form (boolean: "true"/"false"). */
function ItemEditor({
  row,
  label,
  value,
  disabled,
  onChange,
  onBlur,
}: {
  row: PropertyRow;
  label: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  onBlur: () => void;
}) {
  const itemType = row.itemType ?? "string";
  if (itemType === "boolean") {
    return (
      <select
        aria-label={label}
        disabled={disabled}
        onBlur={onBlur}
        onChange={(event) => onChange(event.target.value)}
        value={value === "true" ? "true" : "false"}
      >
        <option value="true">はい</option>
        <option value="false">いいえ</option>
      </select>
    );
  }
  if (itemType === "select") {
    return (
      <select
        aria-label={label}
        disabled={disabled}
        onBlur={onBlur}
        onChange={(event) => onChange(event.target.value)}
        value={value}
      >
        {(row.options ?? []).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  }
  if (itemType === "color") {
    const swatch = swatchHex(value);
    return (
      <span className="ouchi-m3-color">
        <input
          aria-label={`${label}（色）`}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          type="color"
          value={swatch}
        />
        <input
          aria-label={label}
          disabled={disabled}
          onBlur={onBlur}
          onChange={(event) => onChange(event.target.value)}
          type="text"
          value={value}
        />
      </span>
    );
  }
  return (
    <input
      aria-label={label}
      disabled={disabled}
      inputMode={itemType === "number" ? "numeric" : undefined}
      onBlur={onBlur}
      onChange={(event) => onChange(event.target.value)}
      placeholder={row.placeholder}
      type="text"
      value={value}
    />
  );
}

/** Collection editor for colon-separated lists (array rows,
 * e.g. pochi.log.files): expandable rows, one element editor
 * per entry. */
function ArrayEditor({
  row,
  disabled,
}: {
  row: PropertyRow;
  disabled: boolean;
}) {
  const items = row.value
    ? row.value.split(":").map((p) => p.trim()).filter(Boolean)
    : [];
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<string[]>(items);
  useEffect(() => setDrafts(items), [row.value]); // eslint-disable-line react-hooks/exhaustive-deps

  async function commit(next: string[]) {
    const cleaned = next.map((p) => p.trim()).filter(Boolean);
    try {
      await row.commit?.(cleaned.join(":"));
    } catch {
      setDrafts(items);
    }
  }

  return (
    <span className="ouchi-m3-collection">
      <button
        aria-expanded={open}
        className="ouchi-m3-collection-head"
        onClick={() => setOpen(!open)}
        type="button"
      >
        <span aria-hidden="true">{open ? "▼" : "▶"}</span>
        {items.length > 0 ? `${items.length} 件` : "（なし）"}
      </button>
      {open && (
        <span className="ouchi-m3-collection-rows">
          {drafts.map((item, index) => (
            <span className="ouchi-m3-collection-row" key={index}>
              <ItemEditor
                disabled={disabled}
                label={`${row.label} ${index + 1}`}
                onBlur={() => void commit(drafts)}
                onChange={(value) =>
                  setDrafts(
                    drafts.map((p, i) => (i === index ? value : p)),
                  )
                }
                row={row}
                value={item}
              />
              <button
                aria-label="削除"
                className="ouchi-m3-mini"
                disabled={disabled}
                onClick={() => {
                  const next = drafts.filter((_, i) => i !== index);
                  setDrafts(next);
                  void commit(next);
                }}
                type="button"
              >
                ✖
              </button>
            </span>
          ))}
          <button
            className="ouchi-m3-add"
            disabled={disabled}
            onClick={() =>
              setDrafts([
                ...drafts,
                row.itemType === "boolean"
                  ? "false"
                  : row.itemType === "select"
                    ? (row.options?.[0]?.value ?? "")
                    : row.itemType === "color"
                      ? "#888888"
                      : "",
              ])
            }
            type="button"
          >
            ＋ 項目を追加
          </button>
        </span>
      )}
    </span>
  );
}

/** Key/value map editor (memo properties, registry keys, map
 * rows). The row value is the JSON encoding of the record;
 * values travel in string form and the caller converts. */
function MapEditor({
  row,
  disabled,
}: {
  row: PropertyRow;
  disabled: boolean;
}) {
  const record = parseRecord(row.value);
  const entries = Object.entries(record);
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<[string, string][]>(entries);
  useEffect(() => setDrafts(Object.entries(parseRecord(row.value))), [row.value]);

  async function commit(next: [string, string][]) {
    const cleaned: Record<string, string> = {};
    for (const [key, value] of next) {
      if (key.trim()) cleaned[key.trim()] = value;
    }
    try {
      await row.commit?.(JSON.stringify(cleaned));
    } catch {
      setDrafts(entries);
    }
  }

  return (
    <span className="ouchi-m3-collection">
      <button
        aria-expanded={open}
        className="ouchi-m3-collection-head"
        onClick={() => setOpen(!open)}
        type="button"
      >
        <span aria-hidden="true">{open ? "▼" : "▶"}</span>
        {entries.length > 0 ? `${entries.length} 件` : "（なし）"}
      </button>
      {open && (
        <span className="ouchi-m3-collection-rows">
          {drafts.map(([key, value], index) => (
            <span className="ouchi-m3-collection-row" key={index}>
              <input
                aria-label="キー"
                disabled={disabled}
                onBlur={() => void commit(drafts)}
                onChange={(event) =>
                  setDrafts(
                    drafts.map((pair, i) =>
                      i === index ? [event.target.value, pair[1]] : pair,
                    ),
                  )
                }
                placeholder="キー"
                type="text"
                value={key}
              />
              <ItemEditor
                disabled={disabled}
                label="値"
                onBlur={() => void commit(drafts)}
                onChange={(next) =>
                  setDrafts(
                    drafts.map((pair, i) =>
                      i === index ? [pair[0], next] : pair,
                    ),
                  )
                }
                row={row}
                value={value}
              />
              <button
                aria-label="削除"
                className="ouchi-m3-mini"
                disabled={disabled}
                onClick={() => {
                  const next = drafts.filter((_, i) => i !== index);
                  setDrafts(next);
                  void commit(next);
                }}
                type="button"
              >
                ✖
              </button>
            </span>
          ))}
          <button
            className="ouchi-m3-add"
            disabled={disabled}
            onClick={() =>
              setDrafts([
                ...drafts,
                [
                  "",
                  row.itemType === "boolean"
                    ? "false"
                    : row.itemType === "select"
                      ? (row.options?.[0]?.value ?? "")
                      : row.itemType === "color"
                        ? "#888888"
                        : "",
                ],
              ])
            }
            type="button"
          >
            ＋ 項目を追加
          </button>
        </span>
      )}
    </span>
  );
}

/** DHCP range collection: rows of start/end addresses.
 * The row value is the JSON encoding of [{start, end}]. */
function RangesEditor({
  row,
  disabled,
}: {
  row: PropertyRow;
  disabled: boolean;
}) {
  const ranges = parseRanges(row.value);
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState(ranges);
  useEffect(() => setDrafts(parseRanges(row.value)), [row.value]);

  async function commit(next: { start: string; end: string }[]) {
    const cleaned = next.filter((r) => r.start.trim() || r.end.trim());
    try {
      await row.commit?.(JSON.stringify(cleaned));
    } catch {
      setDrafts(ranges);
    }
  }

  return (
    <span className="ouchi-m3-collection">
      <button
        aria-expanded={open}
        className="ouchi-m3-collection-head"
        onClick={() => setOpen(!open)}
        type="button"
      >
        <span aria-hidden="true">{open ? "▼" : "▶"}</span>
        {ranges.length > 0 ? `${ranges.length} 件` : "（なし）"}
      </button>
      {open && (
        <span className="ouchi-m3-collection-rows">
          {drafts.map((range, index) => (
            <span className="ouchi-m3-collection-row" key={index}>
              <input
                aria-label="開始アドレス"
                disabled={disabled}
                onBlur={() => void commit(drafts)}
                onChange={(event) =>
                  setDrafts(
                    drafts.map((r, i) =>
                      i === index ? { ...r, start: event.target.value } : r,
                    ),
                  )
                }
                placeholder="192.168.0.100"
                type="text"
                value={range.start}
              />
              <span aria-hidden="true">〜</span>
              <input
                aria-label="終了アドレス"
                disabled={disabled}
                onBlur={() => void commit(drafts)}
                onChange={(event) =>
                  setDrafts(
                    drafts.map((r, i) =>
                      i === index ? { ...r, end: event.target.value } : r,
                    ),
                  )
                }
                placeholder="192.168.0.200"
                type="text"
                value={range.end}
              />
              <button
                aria-label="削除"
                className="ouchi-m3-mini"
                disabled={disabled}
                onClick={() => {
                  const next = drafts.filter((_, i) => i !== index);
                  setDrafts(next);
                  void commit(next);
                }}
                type="button"
              >
                ✖
              </button>
            </span>
          ))}
          <button
            className="ouchi-m3-add"
            disabled={disabled}
            onClick={() => setDrafts([...drafts, { start: "", end: "" }])}
            type="button"
          >
            ＋ 範囲を追加
          </button>
        </span>
      )}
    </span>
  );
}

function parseRecord(value: string): Record<string, string> {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const record: Record<string, string> = {};
      for (const [key, entry] of Object.entries(
        parsed as Record<string, unknown>,
      )) {
        record[key] =
          typeof entry === "boolean"
            ? entry
              ? "true"
              : "false"
            : String(entry ?? "");
      }
      return record;
    }
  } catch {
    // fall through
  }
  return {};
}

function parseRanges(value: string): { start: string; end: string }[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (Array.isArray(parsed)) {
      return parsed as { start: string; end: string }[];
    }
  } catch {
    // fall through
  }
  return [];
}


/** Service icon: a button showing the current icon; clicking
 * opens the icon picker dialog (keyword search, symbol name,
 * URL, or empty for the default). The value is the icon
 * reference string ("" = default); 決定 commits immediately. */
function IconEditor({
  row,
  disabled,
}: {
  row: PropertyRow;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const value = (row.value || null) as PortalIconReference | null;
  const label = value
    ? value.replace(/^(url|iconify):/, "")
    : "デフォルト";
  return (
    <span className="ouchi-m3-icon-editor">
      <button
        aria-label="Icon"
        className="ouchi-m3-icon-button"
        disabled={disabled}
        onClick={() => setOpen(true)}
        type="button"
      >
        {value || !row.defaultDeviceCategory ? (
          <ServiceIcon iconKey={value ?? row.defaultIconKey ?? null} serviceUrl={row.serviceUrl} size={26} />
        ) : (
          <DeviceIcon category={row.defaultDeviceCategory} size={26} />
        )}
        <span>{label}</span>
      </button>
      {open && (
        <IconifyPicker
          onClose={() => setOpen(false)}
          onConfirm={(text) => {
            setOpen(false);
            const reference = !text
              ? ""
              : /^https?:\/\//.test(text)
                ? `url:${text}`
                : `iconify:${text}`;
            if (reference !== row.value) {
              void row.commit?.(reference);
            }
          }}
          value={value ? label : ""}
        />
      )}
    </span>
  );
}
