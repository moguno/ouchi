import { useEffect, useRef, useState } from "react";
import {
  ICONIFY_API_BASE,
  iconifyIconUrl,
  parseIconifyId,
} from "./iconCatalog";
import { ManageDialog } from "./ManageDialog";
import { isHttpUrl } from "./validation";

type SearchState = "idle" | "loading" | "done" | "error";

/**
 * Standalone icon picker dialog. Holds a draft selection and
 * applies it only on 決定; キャンセル discards it. One text field
 * takes everything: a keyword drives an incremental Iconify search
 * whose results line up as an image-only grid (emoji-picker
 * style), a full "prefix:name" is taken as the symbol itself, an
 * http(s) URL is taken as a URL icon, and empty means the
 * default icon.
 */
export function IconifyPicker({
  value,
  onClose,
  onConfirm,
}: {
  value: string;
  onClose: () => void;
  onConfirm: (id: string) => void;
}) {
  const initial = parseIconifyId(value.trim().toLowerCase());
  const [text, setText] = useState(value);
  const [draftId, setDraftId] = useState(
    initial
      ? value.trim().toLowerCase()
      : isHttpUrl(value.trim())
        ? value.trim()
        : "",
  );
  const [results, setResults] = useState<string[]>(
    initial ? [value.trim().toLowerCase()] : [],
  );
  const [searchState, setSearchState] = useState<SearchState>("idle");
  const [searchNonce, setSearchNonce] = useState(0);
  const lastNonceRef = useRef(0);

  useEffect(() => {
    const query = text.trim();
    const exact = parseIconifyId(query.toLowerCase());
    if (isHttpUrl(query) || (query.length < 2 && !exact)) {
      setSearchState("idle");
      return;
    }
    const immediate = searchNonce !== lastNonceRef.current;
    lastNonceRef.current = searchNonce;
    setSearchState("loading");
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        try {
          const response = await fetch(
            `${ICONIFY_API_BASE}/search?query=${encodeURIComponent(query)}&limit=48`,
            { signal: controller.signal },
          );
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }
          const body = (await response.json()) as { icons?: unknown };
          const icons = Array.isArray(body.icons)
            ? body.icons.filter(
                (item): item is string =>
                  typeof item === "string" && parseIconifyId(item) !== null,
              )
            : [];
          const exactId = exact
            ? `${exact.prefix}:${exact.name}`
            : null;
          setResults(
            exactId && !icons.includes(exactId) ? [exactId, ...icons] : icons,
          );
          setSearchState("done");
        } catch {
          if (!controller.signal.aborted) {
            setSearchState("error");
          }
        }
      },
      immediate ? 0 : 300,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, searchNonce]);

  function handleTextChange(next: string) {
    setText(next);
    const trimmed = next.trim();
    const parsed = parseIconifyId(trimmed.toLowerCase());
    if (parsed) {
      setDraftId(`${parsed.prefix}:${parsed.name}`);
    } else if (isHttpUrl(trimmed) || trimmed === "") {
      setDraftId(trimmed);
    }
  }

  function handlePick(id: string) {
    setDraftId(id);
    setText(id);
  }

  return (
    <ManageDialog onClose={onClose} title="アイコンを選ぶ">
      <div className="ouchi-entity-form">
        <div className="ouchi-iconify-search-row">
          <label className="ouchi-field">
            <span>シンボル名</span>
            <input
              aria-label="シンボル名"
              onChange={(event) => handleTextChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  setSearchNonce((nonce) => nonce + 1);
                }
              }}
              placeholder="github、mdi:server、https://… など"
              type="text"
              value={text}
            />
          </label>
          <button
            aria-label="検索"
            className="ouchi-iconify-search-button"
            onClick={() => setSearchNonce((nonce) => nonce + 1)}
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
          キーワードで候補が並びます。mdi:server
          のようなシンボル名やURLも直接入力できます。空欄はデフォルトアイコンです。
        </small>
        {searchState === "loading" && (
          <p className="ouchi-iconify-note">検索中…</p>
        )}
        {searchState === "error" && (
          <p className="ouchi-iconify-note">
            検索できませんでした。ネットワークを確認してください。
          </p>
        )}
        {searchState === "done" && results.length === 0 && (
          <p className="ouchi-iconify-note">見つかりませんでした。</p>
        )}
        {results.length > 0 && (
          <div className="ouchi-iconify-results">
            {results.map((id) => {
              const url = iconifyIconUrl(id);
              const selected = draftId === id;
              return (
                <button
                  aria-pressed={selected}
                  className={`ouchi-iconify-result${selected ? " is-selected" : ""}`}
                  key={id}
                  onClick={() => handlePick(id)}
                  title={id}
                  type="button"
                >
                  {url && <img alt="" aria-hidden="true" src={url} />}
                </button>
              );
            })}
          </div>
        )}
        <p className="ouchi-iconify-draft">{draftId || "デフォルト"}</p>
        <div className="ouchi-manage-form-actions">
          <button onClick={onClose} type="button">
            キャンセル
          </button>
          <button
            className="primary"
            onClick={() => onConfirm(draftId)}
            type="button"
          >
            決定
          </button>
        </div>
      </div>
    </ManageDialog>
  );
}
