import type { ValidationIssue } from "../src/portal/types";
import { reportBlockIssues, type ReportBlock } from "./reports";

// Volatile Tips (2026-12-24): a plugin reports, per device, a
// short hint that helps the user unlock more (pochi: SSH key
// not registered, so detailed monitoring is unavailable).
// Same volatile posture as discovery / active-ips: slots keyed
// by project + reporting plugin, whole-set replacement,
// freshness per reporter, stale = absent, memory only (never
// the ledger DB or YAML, no ledger event, no notice).
//
// A tip is a summary (a few lines, shown in the modeless
// corner popup when the device is selected) plus an optional
// detail in the report block language (text / key-value /
// table; Markdown code fences render as PRE with copy).
// Buttons may only reference the reporting plugin's declared
// actions, or an in-ouchi jump target (link) — never an
// arbitrary URL or command — so a plugin cannot put arbitrary
// affordance on the screen. A link names its target by kind +
// id (currently only a device in the same project, opened in
// the management screen's devices tab, the same landing as the
// discovery name links); the portal builds the destination.
// Copying text from the detail is a browser-side concern and
// needs no action.

export const TIPS_DEFAULT_TTL_SECONDS = 300;
export const TIPS_MAX_PER_REPORT = 1024;
export const TIP_SUMMARY_MAX_LENGTH = 500;
export const TIP_DETAIL_MAX_BLOCKS = 20;
export const TIP_MAX_ACTIONS = 4;

export interface TipLinkRef {
  /** In-ouchi jump target kind. Only "device" for now (the
   * management screen's devices tab, that device selected);
   * further kinds are additive. */
  kind: "device";
  /** Target device id, in the same project as the tip. */
  deviceId: number;
}

/** One tip button: either a declared plugin action reference
 * or an in-ouchi link reference, never both. */
export type TipActionRef =
  | {
      /** Id of one of the reporting plugin's declared actions. */
      actionId: string;
      /** Optional button label override; defaults to the declared
       * action label at display time. */
      label?: string;
    }
  | {
      /** In-ouchi jump target. */
      link: TipLinkRef;
      /** Optional button label override; defaults to a label
       * derived from the target kind at display time. */
      label?: string;
    };

export interface Tip {
  deviceId: number;
  /** Reporter-scoped identity within the device (e.g.
   * "ssh-key"); absent means the reporter's only tip for the
   * device. Identity is reporter + device + id. */
  id?: string;
  summary: string;
  detail?: ReportBlock[];
  actions?: TipActionRef[];
}

export interface TipsReport {
  pluginId: number;
  ttlSeconds?: number;
  tips: Tip[];
}

export interface TipsSourceView {
  pluginId: number;
  pluginName: string | null;
  updatedAt: string;
  ttlSeconds: number;
  stale: boolean;
  count: number;
}

export interface TipView extends Tip {
  pluginId: number;
  pluginName: string | null;
}

export interface TipsView {
  projectId: number;
  updatedAt: string | null;
  stale: boolean;
  sources: TipsSourceView[];
  tips: TipView[];
}

export interface TipsReceipt {
  projectId: number;
  pluginId: number;
  updatedAt: string;
  ttlSeconds: number;
  count: number;
}

interface StoredTips {
  ttlSeconds: number;
  updatedAtMs: number;
  tips: Tip[];
}

const TIP_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export interface TipsReportValidation {
  pluginExists: (pluginId: number) => boolean;
  deviceInProject: (deviceId: number) => boolean;
  /** Declared action ids of the reporting plugin. */
  declaredActionIds: (pluginId: number) => string[];
}

export function tipsReportIssues(
  input: unknown,
  validation: TipsReportValidation,
): ValidationIssue[] {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return [{ path: "tips", message: "Tipsを指定してください" }];
  }
  const value = input as Record<string, unknown>;
  const issues: ValidationIssue[] = [];
  for (const key of Object.keys(value)) {
    if (!["pluginId", "ttlSeconds", "tips"].includes(key)) {
      issues.push({ path: key, message: `Tips報告に ${key} は含められません` });
    }
  }
  const pluginOk =
    typeof value.pluginId === "number" &&
    Number.isInteger(value.pluginId) &&
    value.pluginId >= 1 &&
    validation.pluginExists(value.pluginId);
  if (!pluginOk) {
    issues.push({
      path: "pluginId",
      message: "pluginId は登録済みプラグインのIDで指定してください",
    });
  }
  if (value.ttlSeconds !== undefined) {
    if (
      typeof value.ttlSeconds !== "number" ||
      !Number.isInteger(value.ttlSeconds) ||
      value.ttlSeconds < 1 ||
      value.ttlSeconds > 86400
    ) {
      issues.push({
        path: "ttlSeconds",
        message: "ttlSeconds は1〜86400の整数で指定してください",
      });
    }
  }
  if (!Array.isArray(value.tips)) {
    issues.push({ path: "tips", message: "tips は配列で指定してください" });
    return issues;
  }
  if (value.tips.length > TIPS_MAX_PER_REPORT) {
    issues.push({
      path: "tips",
      message: `tips は${TIPS_MAX_PER_REPORT}件以内で指定してください`,
    });
  }
  const declared = pluginOk
    ? validation.declaredActionIds(value.pluginId as number)
    : [];
  value.tips.forEach((entry, index) => {
    const path = `tips[${index}]`;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      issues.push({ path, message: "Tipはオブジェクトで指定してください" });
      return;
    }
    const tip = entry as Record<string, unknown>;
    for (const key of Object.keys(tip)) {
      if (!["deviceId", "id", "summary", "detail", "actions"].includes(key)) {
        issues.push({ path: `${path}.${key}`, message: `Tipに ${key} は含められません` });
      }
    }
    if (
      typeof tip.deviceId !== "number" ||
      !Number.isInteger(tip.deviceId) ||
      !validation.deviceInProject(tip.deviceId)
    ) {
      issues.push({
        path: `${path}.deviceId`,
        message: "deviceId は同一プロジェクトのデバイスで指定してください",
      });
    }
    if (
      tip.id !== undefined &&
      (typeof tip.id !== "string" || !TIP_ID_PATTERN.test(tip.id))
    ) {
      issues.push({ path: `${path}.id`, message: "id はスラッグで指定してください" });
    }
    if (
      typeof tip.summary !== "string" ||
      tip.summary.trim() === "" ||
      tip.summary.length > TIP_SUMMARY_MAX_LENGTH
    ) {
      issues.push({
        path: `${path}.summary`,
        message: `summary は${TIP_SUMMARY_MAX_LENGTH}文字以内の文字列で指定してください`,
      });
    }
    if (tip.detail !== undefined) {
      if (!Array.isArray(tip.detail) || tip.detail.length > TIP_DETAIL_MAX_BLOCKS) {
        issues.push({
          path: `${path}.detail`,
          message: `detail は${TIP_DETAIL_MAX_BLOCKS}件以内のブロック配列で指定してください`,
        });
      } else {
        tip.detail.forEach((block, blockIndex) => {
          issues.push(
            ...reportBlockIssues(block, blockIndex, `${path}.detail`),
          );
        });
      }
    }
    if (tip.actions !== undefined) {
      if (!Array.isArray(tip.actions) || tip.actions.length > TIP_MAX_ACTIONS) {
        issues.push({
          path: `${path}.actions`,
          message: `actions は${TIP_MAX_ACTIONS}件以内の配列で指定してください`,
        });
      } else {
        tip.actions.forEach((action, actionIndex) => {
          const actionPath = `${path}.actions[${actionIndex}]`;
          if (
            typeof action !== "object" ||
            action === null ||
            Array.isArray(action)
          ) {
            issues.push({ path: actionPath, message: "アクション参照はオブジェクトで指定してください" });
            return;
          }
          const ref = action as Record<string, unknown>;
          for (const key of Object.keys(ref)) {
            if (!["actionId", "link", "label"].includes(key)) {
              issues.push({
                path: `${actionPath}.${key}`,
                message: `アクション参照に ${key} は含められません`,
              });
            }
          }
          const hasAction = ref.actionId !== undefined;
          const hasLink = ref.link !== undefined;
          if (hasAction === hasLink) {
            issues.push({
              path: actionPath,
              message: "ボタンは actionId か link のどちらか一方で指定してください",
            });
          }
          if (
            hasAction &&
            (typeof ref.actionId !== "string" ||
              !declared.includes(ref.actionId))
          ) {
            issues.push({
              path: `${actionPath}.actionId`,
              message: "actionId は報告プラグインの宣言済みアクションで指定してください",
            });
          }
          if (hasLink) {
            const link = ref.link;
            if (
              typeof link !== "object" ||
              link === null ||
              Array.isArray(link)
            ) {
              issues.push({
                path: `${actionPath}.link`,
                message: "link はオブジェクトで指定してください",
              });
            } else {
              const target = link as Record<string, unknown>;
              for (const key of Object.keys(target)) {
                if (!["kind", "deviceId"].includes(key)) {
                  issues.push({
                    path: `${actionPath}.link.${key}`,
                    message: `link に ${key} は含められません`,
                  });
                }
              }
              if (target.kind !== "device") {
                issues.push({
                  path: `${actionPath}.link.kind`,
                  message: 'link.kind は "device" で指定してください',
                });
              }
              if (
                typeof target.deviceId !== "number" ||
                !Number.isInteger(target.deviceId) ||
                !validation.deviceInProject(target.deviceId)
              ) {
                issues.push({
                  path: `${actionPath}.link.deviceId`,
                  message:
                    "link.deviceId は同一プロジェクトのデバイスで指定してください",
                });
              }
            }
          }
          if (
            ref.label !== undefined &&
            (typeof ref.label !== "string" ||
              ref.label.trim() === "" ||
              ref.label.length > 30)
          ) {
            issues.push({
              path: `${actionPath}.label`,
              message: "label は30文字以内の文字列で指定してください",
            });
          }
        });
      }
    }
  });
  return issues;
}

export class TipsStore {
  private readonly byProject = new Map<number, Map<number, StoredTips>>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  report(projectId: number, report: TipsReport): TipsReceipt {
    const seen = new Set<string>();
    const tips: Tip[] = [];
    for (const tip of report.tips) {
      const key = `${tip.deviceId}|${tip.id ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      tips.push(structuredClone(tip));
    }
    let slots = this.byProject.get(projectId);
    if (!slots) {
      slots = new Map();
      this.byProject.set(projectId, slots);
    }
    const stored: StoredTips = {
      ttlSeconds: report.ttlSeconds ?? TIPS_DEFAULT_TTL_SECONDS,
      updatedAtMs: this.now(),
      tips,
    };
    slots.set(report.pluginId, stored);
    return {
      projectId,
      pluginId: report.pluginId,
      updatedAt: new Date(stored.updatedAtMs).toISOString(),
      ttlSeconds: stored.ttlSeconds,
      count: tips.length,
    };
  }

  view(
    projectId: number,
    pluginName: (pluginId: number) => string | null,
  ): TipsView {
    const slots = this.byProject.get(projectId);
    if (!slots || slots.size === 0) {
      return {
        projectId,
        updatedAt: null,
        stale: true,
        sources: [],
        tips: [],
      };
    }
    const nowMs = this.now();
    const entries = [...slots.entries()].sort((a, b) => a[0] - b[0]);
    const sources: TipsSourceView[] = entries.map(([pluginId, stored]) => ({
      pluginId,
      pluginName: pluginName(pluginId),
      updatedAt: new Date(stored.updatedAtMs).toISOString(),
      ttlSeconds: stored.ttlSeconds,
      stale: nowMs - stored.updatedAtMs > stored.ttlSeconds * 1000,
      count: stored.tips.length,
    }));
    const tips: TipView[] = [];
    entries.forEach(([pluginId, stored], index) => {
      if (sources[index].stale) return;
      for (const tip of stored.tips) {
        tips.push({
          ...structuredClone(tip),
          pluginId,
          pluginName: sources[index].pluginName,
        });
      }
    });
    return {
      projectId,
      updatedAt: new Date(
        Math.max(...entries.map(([, stored]) => stored.updatedAtMs)),
      ).toISOString(),
      stale: sources.every((source) => source.stale),
      sources,
      tips,
    };
  }
}
