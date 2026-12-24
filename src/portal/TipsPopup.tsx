import "./styles/tips.css";
import { Fragment, useEffect, useState } from "react";
import {
  firePluginAction,
  type PluginViewData,
  type ReportBlock,
  type TipViewData,
} from "./apiClient";
import { ReportBlockView } from "./ReportView";
import { LightbulbIcon } from "./icons";

// Tips popup (2026-12-24, confirmed mock): modeless, bottom
// right, a few lines of summary plus a 詳細 button; expanding
// shows the detail blocks (PRE with copy) in place. Shown for
// the selected device only. Several tips (across plugins)
// cycle every three seconds in summary form with a position
// badge, like the announcement bubble; expanding the detail
// pins that tip until it is folded again. ✕ closes only the
// tip on show and moves to the next; once all are closed the
// popup returns on the next selection. Buttons fire declared
// plugin actions, or jump inside ouchi (link: the management
// screen's devices tab with that device selected, the same
// landing as the discovery name links) — never an arbitrary
// URL. Jump (link) buttons sit inside the expanded detail,
// right after its first block — the explanation they belong
// to (2026-12-24 user correction: not in the summary row).
// Detail blocks are split so the first block is that
// explanation. A tip without detail keeps its jump button in
// the summary row, the only place it can be reached. Declared
// action buttons stay in the summary row.
//
// Button areas (2026-12-25 user correction): system
// operations and plugin operations live in separate areas,
// never mixed in one row. The system area is the popup's
// own chrome — ✕ in the header and the 詳細/たたむ button
// in a hairline-separated footer at the end of the content
// it opens and closes. The plugin area holds only the
// operations the plugin asked for (declared actions under
// the summary, ouchi-internal links inside the detail
// explanation). Both areas use the same filled purple
// button; the separation is by area, not by making the
// system button look lesser. Plugin buttons keep their
// place whether the detail is open or not.

export type LocalTipAction =
  | {
      pluginId: number;
      actionId: string;
      label?: string;
    }
  | {
      link: { kind: "device"; deviceId: number };
      label?: string;
    };

export interface LocalTip {
  summary: string;
  detail?: ReportBlock[];
  actions?: LocalTipAction[];
}

interface TipItem {
  key: string;
  summary: string;
  detail?: ReportBlock[];
  actions: LocalTipAction[];
}

export function TipsPopup({
  deviceId,
  deviceName,
  tips,
  localTip,
  plugins,
  projectId,
  apiBaseUrl = "",
  onOpenDevice,
}: {
  deviceId: number;
  deviceName: string;
  tips: TipViewData[];
  /** Ledger-derived tip (e.g. monitoring off), kept separate
   * from volatile plugin tips. */
  localTip?: LocalTip | null;
  plugins: PluginViewData[];
  projectId: number | null;
  apiBaseUrl?: string;
  /** Jump to the management screen's devices tab with the
   * given device selected (link buttons). Absent hides them. */
  onOpenDevice?: (deviceId: number) => void;
}) {
  const [dismissedKeys, setDismissedKeys] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);

  // A new selection re-arms the popup and collapses detail.
  useEffect(() => {
    setDismissedKeys(new Set());
    setExpandedKey(null);
    setActionError(null);
    setIndex(0);
  }, [deviceId]);

  const deviceTips = tips.filter((tip) => tip.deviceId === deviceId);
  // pochi reports the monitoring-off tip with the public key PRE
  // embedded; the ledger-derived local tip is the fallback until
  // that report arrives, so suppress it when the report is here
  // to avoid cycling two identical summaries.
  const hasMonitoringOffTip = deviceTips.some(
    (tip) => tip.id === "monitoring-off",
  );
  const items: TipItem[] = [
    ...(localTip && !hasMonitoringOffTip
      ? [
          {
            key: "local",
            summary: localTip.summary,
            detail: localTip.detail,
            actions: localTip.actions ?? [],
          } as TipItem,
        ]
      : []),
    ...deviceTips.map(
      (tip): TipItem => ({
        key: `${tip.pluginId}|${tip.id ?? ""}`,
        summary: tip.summary,
        detail: tip.detail,
        actions: (tip.actions ?? []).map((ref): LocalTipAction =>
          "link" in ref
            ? { link: ref.link, label: ref.label }
            : {
                pluginId: tip.pluginId,
                actionId: ref.actionId,
                label: ref.label,
              },
        ),
      }),
    ),
  ];
  const visible = items.filter((item) => !dismissedKeys.has(item.key));
  const slotCount = visible.length;
  const expanded =
    expandedKey !== null && visible.some((item) => item.key === expandedKey);

  // Cycle summaries every three seconds; detail pins the tip.
  useEffect(() => {
    if (slotCount < 2 || expanded) return;
    const timer = setInterval(
      () => setIndex((current) => current + 1),
      3000,
    );
    return () => clearInterval(timer);
  }, [slotCount, expanded, deviceId]);

  if (slotCount === 0) return null;

  const slot = expanded
    ? Math.max(
        0,
        visible.findIndex((item) => item.key === expandedKey),
      )
    : index % slotCount;
  const current = visible[slot];
  const hasDetail = (current.detail?.length ?? 0) > 0;

  const actionLabel = (action: LocalTipAction) => {
    if (action.label) return action.label;
    if ("link" in action) return "デバイス設定を開く";
    return (
      plugins
        .find((plugin) => plugin.id === action.pluginId)
        ?.actions.find((declared) => declared.id === action.actionId)
        ?.label ?? action.actionId
    );
  };

  const renderAction = (action: LocalTipAction) =>
    "link" in action ? (
      onOpenDevice ? (
        <button
          className="ouchi-tips-button"
          key={`link|${action.link.kind}|${action.link.deviceId}`}
          onClick={() => onOpenDevice(action.link.deviceId)}
          type="button"
        >
          {actionLabel(action)}
        </button>
      ) : null
    ) : (
      <button
        className="ouchi-tips-button"
        key={`${action.pluginId}|${action.actionId}`}
        onClick={() => {
          setActionError(null);
          void firePluginAction(
            action.pluginId,
            action.actionId,
            {
              projectId,
              params: {},
              target: { type: "device", deviceId },
            },
            apiBaseUrl,
          ).catch(() =>
            setActionError("アクションを実行できませんでした"),
          );
        }}
        type="button"
      >
        {actionLabel(action)}
      </button>
    );

  // Jump buttons belong to the detail explanation; action
  // buttons stay in the summary row.
  const detailActions = hasDetail
    ? current.actions.filter((action) => "link" in action)
    : [];
  const summaryActions = current.actions.filter(
    (action) => !(hasDetail && "link" in action),
  );

  return (
    <aside aria-label={`${deviceName} のヒント`} className="ouchi-tips-popup">
      <div className="ouchi-tips-head">
        <span aria-hidden="true" className="ouchi-tips-icon">
          <LightbulbIcon size={26} />
        </span>
        <span className="ouchi-tips-title">ヒント</span>
        <span className="ouchi-tips-device">{deviceName}</span>
        {slotCount >= 2 && (
          <span aria-hidden="true" className="ouchi-tips-index">
            {slot + 1}/{slotCount}
          </span>
        )}
        <button
          aria-label="ヒントを閉じる"
          className="ouchi-tips-close"
          onClick={() => {
            setDismissedKeys((keys) => new Set(keys).add(current.key));
            setExpandedKey(null);
            setActionError(null);
          }}
          type="button"
        >
          ✕
        </button>
      </div>
      <div className="ouchi-tips-item" key={current.key}>
        <p className="ouchi-tips-summary">{current.summary}</p>
        {summaryActions.length > 0 && (
          <div className="ouchi-tips-actions ouchi-tips-plugin-area">
            {summaryActions.map(renderAction)}
          </div>
        )}
        {expanded && hasDetail && (
          <div className="ouchi-tips-detail">
            {current.detail!.map((block, index) => (
              <Fragment key={index}>
                <ReportBlockView block={block} />
                {index === 0 && detailActions.length > 0 && (
                  <div
                    className="ouchi-tips-actions ouchi-tips-plugin-area ouchi-tips-detail-actions"
                  >
                    {detailActions.map(renderAction)}
                  </div>
                )}
              </Fragment>
            ))}
          </div>
        )}
        {hasDetail && (
          <div className="ouchi-tips-disclosure ouchi-tips-system-area">
            <button
              aria-expanded={expanded}
              className="ouchi-tips-button ouchi-tips-disclosure-button"
              onClick={() => setExpandedKey(expanded ? null : current.key)}
              type="button"
            >
              {expanded ? "たたむ" : "詳細"}
            </button>
          </div>
        )}
      </div>
      {actionError && <p className="ouchi-tips-error">{actionError}</p>}
    </aside>
  );
}
