import { useEffect, useState } from "react";
import {
  fetchDiscovery,
  fetchPlugins,
  fetchReports,
  fetchStatus,
  fetchTips,
  type DiscoveryView,
  type PluginViewData,
  type TipsView,
} from "./apiClient";
import type { StatusResponseView } from "./statusPresentation";

// Volatile (non-ledger) data polling for the portal shell:
// status bubbles, plugin declarations, the report unread count,
// discovery fragments and Tips. Failures keep the previous
// snapshot; none of this ever blocks the portal itself.

/**
 * Status snapshot plus the registered plugin list (for display.*
 * resolution), refreshed together on a 30s poll in API mode.
 */
export function useStatusPolling(apiBaseUrl: string, demoMode: boolean) {
  const [statusResponse, setStatusResponse] =
    useState<StatusResponseView | null>(null);
  const [plugins, setPlugins] = useState<PluginViewData[]>([]);
  useEffect(() => {
    if (demoMode) {
      return;
    }
    let cancelled = false;
    const loadStatus = async () => {
      try {
        const response = await fetchStatus(apiBaseUrl);
        if (!cancelled) {
          setStatusResponse(response);
        }
      } catch {
        // Keep the previous levels on transient failures.
      }
      try {
        const list = await fetchPlugins(apiBaseUrl);
        if (!cancelled) {
          setPlugins(list);
        }
      } catch {
        // Display resolution falls back to the important flag.
      }
    };
    void loadStatus();
    const timer = setInterval(() => void loadStatus(), 30000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [apiBaseUrl, demoMode]);
  return { statusResponse, plugins };
}

/**
 * One project-scoped volatile value on a 15s poll. In demo mode
 * or without an active project the value resets to `initial`.
 * `refreshKey` re-runs the poll when it changes (the report
 * count refreshes whenever a notice arrives).
 */
function useProjectPoll<T>({
  apiBaseUrl,
  demoMode,
  initial,
  load,
  projectId,
  refreshKey,
}: {
  apiBaseUrl: string;
  demoMode: boolean;
  initial: T;
  load: (projectId: number, apiBaseUrl: string) => Promise<T>;
  projectId: string | undefined;
  refreshKey?: unknown;
}) {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    if (demoMode || !projectId) {
      setValue(initial);
      return;
    }
    let cancelled = false;
    const loadValue = async () => {
      try {
        const next = await load(Number(projectId), apiBaseUrl);
        if (!cancelled) setValue(next);
      } catch {
        // Keep the previous snapshot on transient failures.
      }
    };
    void loadValue();
    const timer = setInterval(() => void loadValue(), 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
    // `initial` / `load` are stable module-level values at every
    // call site; the poll restarts on project / mode / refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiBaseUrl, demoMode, projectId, refreshKey]);
  return [value, setValue] as const;
}

const loadReportUnreadCount = async (
  projectId: number,
  apiBaseUrl: string,
) => (await fetchReports(projectId, apiBaseUrl)).unreadCount;

const loadDiscovery = (projectId: number, apiBaseUrl: string) =>
  fetchDiscovery(apiBaseUrl, projectId);

const loadTips = (projectId: number, apiBaseUrl: string) =>
  fetchTips(apiBaseUrl, projectId);

/** Unread report count for the sidebar badge. */
export function useReportUnreadCount({
  apiBaseUrl,
  demoMode,
  notices,
  projectId,
}: {
  apiBaseUrl: string;
  demoMode: boolean;
  notices: unknown;
  projectId: string | undefined;
}) {
  const [reportUnreadCount, setReportUnreadCount] = useProjectPoll({
    apiBaseUrl,
    demoMode,
    initial: 0,
    load: loadReportUnreadCount,
    projectId,
    refreshKey: notices,
  });
  return { reportUnreadCount, setReportUnreadCount };
}

/** Discovery fragments for the 探索 view and its nav badge. */
export function useDiscoveryPolling({
  apiBaseUrl,
  demoMode,
  projectId,
}: {
  apiBaseUrl: string;
  demoMode: boolean;
  projectId: string | undefined;
}) {
  const [discovery, setDiscovery] = useProjectPoll<DiscoveryView | null>({
    apiBaseUrl,
    demoMode,
    initial: null,
    load: loadDiscovery,
    projectId,
  });
  return { discovery, setDiscovery };
}

/** Volatile Tips for the selected device. */
export function useTipsPolling({
  apiBaseUrl,
  demoMode,
  projectId,
}: {
  apiBaseUrl: string;
  demoMode: boolean;
  projectId: string | undefined;
}) {
  const [tips] = useProjectPoll<TipsView | null>({
    apiBaseUrl,
    demoMode,
    initial: null,
    load: loadTips,
    projectId,
  });
  return tips;
}
