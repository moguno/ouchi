import "./styles/reports.css";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  deleteReport,
  fetchReport,
  fetchReports,
  setReportRead,
  type NoticeLevel,
  type ReportBlock,
  type ReportDetailViewData,
  type ReportMetaViewData,
} from "./apiClient";
import { ReportIcon } from "./icons";

// Report inbox (2026-12-17): a flat mailbox per project, as in
// the confirmed mock — list on the left (level icon, title,
// sender, time; unread filled + bold, read outline only), body
// on the right with copy / delete. Opening a report marks it
// read. No search box in v1 (the mock has none).

export function LevelIcon({
  level,
  unread,
}: {
  level: NoticeLevel;
  unread: boolean;
}) {
  return (
    <span
      aria-label={
        level === "warning" ? "警告" : level === "error" ? "異常" : "情報"
      }
      className={`ouchi-report-level is-${level}${unread ? " is-unread" : ""}`}
      role="img"
    >
      {level === "info" ? "✓" : "!"}
    </span>
  );
}

export function reportTimeLabel(receivedAt: string, now = new Date()): string {
  const date = new Date(receivedAt);
  if (Number.isNaN(date.getTime())) return "";
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return `${String(date.getHours()).padStart(2, "0")}:${String(
      date.getMinutes(),
    ).padStart(2, "0")}`;
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  ) {
    return "昨日";
  }
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

/** Plain-text form of a report body, for the copy button. */
export function reportBodyText(report: ReportDetailViewData): string {
  const parts: string[] = [];
  for (const block of report.blocks) {
    if (block.type === "text") {
      parts.push((block as { text: string }).text);
    } else if (block.type === "key-value") {
      parts.push(
        (block as { items: { key: string; value: string | number }[] }).items
          .map((item) => `${item.key}: ${item.value}`)
          .join("\n"),
      );
    } else if (block.type === "table") {
      const table = block as {
        columns: string[];
        rows: (string | number | null)[][];
      };
      parts.push(
        [
          table.columns.join("\t"),
          ...table.rows.map((row) =>
            row.map((cell) => (cell === null ? "" : String(cell))).join("\t"),
          ),
        ].join("\n"),
      );
    }
  }
  return parts.join("\n\n");
}

// Copy button with transient feedback: the label itself becomes
// 「コピーしました」 for a moment, so no extra notice area is
// needed (Tips detail relies on this button for the public key).
function PreCopyButton({ text }: { text: string }) {
  const [label, setLabel] = useState("コピー");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      aria-label="このコードをコピー"
      aria-live="polite"
      className="ouchi-report-pre-copy"
      onClick={() => {
        void navigator.clipboard
          .writeText(text)
          .then(() => setLabel("コピーしました"))
          .catch(() => setLabel("コピーできませんでした"))
          .finally(() => {
            clearTimeout(timer.current);
            timer.current = setTimeout(() => setLabel("コピー"), 2000);
          });
      }}
      type="button"
    >
      {label}
    </button>
  );
}

// Minimal Markdown for text blocks, rendered as React elements
// only — raw HTML in the source is shown as text, never
// interpreted, which is the sanitization the contract requires.
// Covers headings, lists, code fences, inline code, bold and
// http(s) links; anything else stays literal.
function inlineMarkdown(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern =
    /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g;
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(pattern)) {
    const at = match.index ?? 0;
    if (at > last) nodes.push(text.slice(last, at));
    const token = match[0];
    const key = `${keyPrefix}-${index}`;
    index += 1;
    if (token.startsWith("`")) {
      nodes.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith("**")) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else {
      const link = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (link) {
        nodes.push(
          <a href={link[2]} key={key} rel="noreferrer" target="_blank">
            {link[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    }
    last = at + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

export function MarkdownText({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  let paragraph: string[] = [];
  let list: string[] = [];
  let code: string[] | null = null;
  const flushParagraph = () => {
    if (paragraph.length > 0) {
      const joined = paragraph.join("\n");
      blocks.push(
        <p key={`p-${blocks.length}`}>
          {inlineMarkdown(joined, `p-${blocks.length}`)}
        </p>,
      );
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list.length > 0) {
      const items = list;
      blocks.push(
        <ul key={`ul-${blocks.length}`}>
          {items.map((item, index) => (
            <li key={index}>{inlineMarkdown(item, `li-${index}`)}</li>
          ))}
        </ul>,
      );
      list = [];
    }
  };
  for (const line of lines) {
    if (code !== null) {
      if (line.startsWith("```")) {
        const preText = code.join("\n");
        blocks.push(
          <div className="ouchi-report-pre-wrap" key={`pre-${blocks.length}`}>
            <pre>
              <code>{preText}</code>
            </pre>
            <PreCopyButton text={preText} />
          </div>,
        );
        code = null;
      } else {
        code.push(line);
      }
      continue;
    }
    if (line.startsWith("```")) {
      flushParagraph();
      flushList();
      code = [];
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      flushParagraph();
      flushList();
      const level = heading[1].length;
      const content = inlineMarkdown(heading[2], `h-${blocks.length}`);
      blocks.push(
        level === 1 ? (
          <h3 key={`h-${blocks.length}`}>{content}</h3>
        ) : level === 2 ? (
          <h4 key={`h-${blocks.length}`}>{content}</h4>
        ) : (
          <h5 key={`h-${blocks.length}`}>{content}</h5>
        ),
      );
      continue;
    }
    const item = line.match(/^\s*[-*]\s+(.*)$/);
    if (item) {
      flushParagraph();
      list.push(item[1]);
      continue;
    }
    flushList();
    if (line.trim() === "") {
      flushParagraph();
    } else {
      paragraph.push(line);
    }
  }
  if (code !== null) {
    const preText = code.join("\n");
    blocks.push(
      <div className="ouchi-report-pre-wrap" key={`pre-${blocks.length}`}>
        <pre>
          <code>{preText}</code>
        </pre>
        <PreCopyButton text={preText} />
      </div>,
    );
  }
  flushParagraph();
  flushList();
  return <div className="ouchi-report-markdown">{blocks}</div>;
}

export function ReportBlockView({
  block,
  onCopyError,
}: {
  block: ReportBlock;
  onCopyError?: () => void;
}) {
  if (block.type === "text") {
    const text = (block as { text: string }).text;
    return (
      <div className="ouchi-report-text-block">
        <MarkdownText text={text} />
        <button
          aria-label="このブロックをコピー"
          className="ouchi-report-block-copy"
          onClick={() => {
            void navigator.clipboard.writeText(text).catch(() => {
              onCopyError?.();
            });
          }}
          type="button"
        >
          ブロックをコピー
        </button>
      </div>
    );
  }
  if (block.type === "key-value") {
    const items = (
      block as { items: { key: string; value: string | number }[] }
    ).items;
    return (
      <dl className="ouchi-report-kv">
        {items.map((item, index) => (
          <div key={index}>
            <dt>{item.key}</dt>
            <dd>{item.value}</dd>
          </div>
        ))}
      </dl>
    );
  }
  if (block.type === "table") {
    const table = block as {
      columns: string[];
      rows: (string | number | null)[][];
    };
    return (
      <div className="ouchi-report-table-wrap">
        <table className="ouchi-report-table">
          <thead>
            <tr>
              {table.columns.map((column, index) => (
                <th key={index}>{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, cellIndex) => (
                  <td key={cellIndex}>{cell === null ? "" : cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <p className="ouchi-report-unknown">
      表示できないブロック（{block.type}）
    </p>
  );
}

export function ReportView({
  projectId,
  apiBaseUrl = "",
  disabled = false,
  initialReportId,
  onUnreadCountChange,
}: {
  projectId: number | null;
  apiBaseUrl?: string;
  disabled?: boolean;
  initialReportId?: number;
  onUnreadCountChange?: (count: number) => void;
}) {
  const [reports, setReports] = useState<ReportMetaViewData[]>([]);
  const [selectedId, setSelectedId] = useState<number | undefined>(
    initialReportId,
  );
  const [detail, setDetail] = useState<ReportDetailViewData | null>(null);
  const [error, setError] = useState<string | undefined>();
  const openedInitial = useRef(false);

  const loadList = useCallback(async () => {
    if (disabled || projectId === null) {
      setReports([]);
      onUnreadCountChange?.(0);
      return;
    }
    try {
      const data = await fetchReports(projectId, apiBaseUrl);
      setReports(data.reports);
      onUnreadCountChange?.(data.unreadCount);
      setError(undefined);
    } catch {
      setError("レポートを取得できませんでした");
    }
  }, [apiBaseUrl, disabled, onUnreadCountChange, projectId]);

  useEffect(() => {
    openedInitial.current = false;
    setSelectedId(initialReportId);
    setDetail(null);
    void loadList();
    const timer = setInterval(() => void loadList(), 15000);
    return () => clearInterval(timer);
  }, [loadList, initialReportId]);

  const openReport = useCallback(
    async (id: number) => {
      setSelectedId(id);
      try {
        const loaded = await fetchReport(id, apiBaseUrl);
        setDetail(loaded);
        if (!loaded.read) {
          await setReportRead(id, true, apiBaseUrl);
          setReports((current) =>
            current.map((report) =>
              report.id === id ? { ...report, read: true } : report,
            ),
          );
          setDetail({ ...loaded, read: true });
          void loadList();
        }
      } catch {
        setError("レポートを取得できませんでした");
      }
    },
    [apiBaseUrl, loadList],
  );

  useEffect(() => {
    if (
      initialReportId !== undefined &&
      !openedInitial.current &&
      reports.some((report) => report.id === initialReportId)
    ) {
      openedInitial.current = true;
      void openReport(initialReportId);
    }
  }, [initialReportId, openReport, reports]);

  const handleDelete = async () => {
    if (!detail) return;
    try {
      await deleteReport(detail.id, apiBaseUrl);
      setDetail(null);
      setSelectedId(undefined);
      await loadList();
    } catch {
      setError("削除できませんでした");
    }
  };

  const handleCopy = async () => {
    if (!detail) return;
    try {
      await navigator.clipboard.writeText(reportBodyText(detail));
    } catch {
      setError("コピーできませんでした");
    }
  };

  return (
    <main className="ouchi-report-view">
      <header className="ouchi-report-view-head">
        <ReportIcon className="ouchi-view-header-icon" size={24} />
        <h1>レポート</h1>
      </header>
      <div className="ouchi-report-view-body">
      {error && <p className="ouchi-report-error">{error}</p>}
      <div className="ouchi-report-panes">
        <ul className="ouchi-report-list">
          {reports.map((report) => (
            <li key={report.id}>
              <button
                aria-current={report.id === selectedId ? "true" : undefined}
                className={`ouchi-report-row${report.read ? "" : " is-unread"}${
                  report.id === selectedId ? " is-selected" : ""
                }`}
                onClick={() => void openReport(report.id)}
                type="button"
              >
                <LevelIcon level={report.level} unread={!report.read} />
                <span className="ouchi-report-row-main">
                  <span className="ouchi-report-row-title">
                    {report.title}
                  </span>
                  <span className="ouchi-report-row-sender">
                    {report.senderName ?? "プラグイン"}
                  </span>
                </span>
                <span className="ouchi-report-row-time">
                  {reportTimeLabel(report.receivedAt)}
                </span>
              </button>
            </li>
          ))}
          {reports.length === 0 && (
            <li className="ouchi-report-empty">レポートはありません</li>
          )}
        </ul>
        {detail ? (
          <div className="ouchi-report-detail">
              <h3>{detail.title}</h3>
              <p className="ouchi-report-detail-meta">
                {detail.senderName ?? "プラグイン"} ・{" "}
                {reportTimeLabel(detail.receivedAt)}
                {detail.subject ? ` ・ ${detail.subject}` : ""}
              </p>
              <div className="ouchi-report-body">
                {detail.blocks.map((block, index) => (
                  <ReportBlockView
                    block={block}
                    key={index}
                    onCopyError={() => setError("コピーできませんでした")}
                  />
                ))}
              </div>
              <div className="ouchi-report-actions">
                <button
                  className="ouchi-report-copy"
                  onClick={() => void handleCopy()}
                  type="button"
                >
                  コピー
                </button>
                <button
                  className="ouchi-report-delete"
                  onClick={() => void handleDelete()}
                  type="button"
                >
                  削除
                </button>
              </div>
          </div>
        ) : null}
      </div>
      </div>
    </main>
  );
}
