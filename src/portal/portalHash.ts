import type { PortalNavView } from "./ProjectSidebar";
import type { ManageTab } from "./managementTypes";

// Each view has its own hash URL ("#/status", "#/board", …) so a
// view can be bookmarked or linked; the active project rides along
// as "?project=<id>" so a bookmark restores both, and the manage
// view's tab can ride along as "&tab=<tab>". The hash never
// reaches the server, so no server-side routing is involved.
const NAV_VIEWS: readonly PortalNavView[] = [
  "board",
  "launcher",
  "memo",
  "status",
  "reports",
  "ipam",
  "explore",
  "memo",
  "manage",
];

const MANAGE_TABS: readonly ManageTab[] = [
  "networks",
  "devices",
  "relations",
  "settings",
  "plugins",
  "keys",
  "utility",
];

export function parseViewHash(
  hash: string,
): { view: PortalNavView; projectId?: string; tab?: ManageTab } | null {
  if (!hash.startsWith("#/")) {
    return null;
  }
  const rest = hash.slice(2);
  const queryAt = rest.indexOf("?");
  const name = queryAt >= 0 ? rest.slice(0, queryAt) : rest;
  if (!(NAV_VIEWS as readonly string[]).includes(name)) {
    return null;
  }
  let projectId: string | undefined;
  let tab: ManageTab | undefined;
  if (queryAt >= 0) {
    const params = new URLSearchParams(rest.slice(queryAt + 1));
    projectId = params.get("project") ?? undefined;
    // The management tab rides along for the manage view only, so
    // the status view's warning can deep-link to the monitoring
    // tab: "#/manage?project=2&tab=monitoring" (2026-12-06).
    const tabParam = params.get("tab");
    if (name === "manage" && tabParam) {
      // The old monitoring tab merged into common settings;
      // the old services tab merged into the devices tab
      // (services are subordinate to devices), and the old
      // relation-names tab merged into the relations tab.
      const normalized =
        tabParam === "monitoring"
          ? "settings"
          : tabParam === "services"
            ? "devices"
            : tabParam === "relationNames"
              ? "relations"
              : tabParam;
      if ((MANAGE_TABS as readonly string[]).includes(normalized)) {
        tab = normalized as ManageTab;
      }
    }
  }
  return { view: name as PortalNavView, projectId, tab };
}

export function buildViewHash(
  view: PortalNavView,
  projectId?: string,
  tab?: ManageTab,
): string {
  const params = new URLSearchParams();
  if (projectId) {
    params.set("project", projectId);
  }
  if (view === "manage" && tab && tab !== "networks") {
    params.set("tab", tab);
  }
  const query = params.toString();
  return `#/${view}` + (query ? `?${query}` : "");
}

export function pushViewHash(
  view: PortalNavView,
  projectId?: string,
  tab?: ManageTab,
) {
  const target = buildViewHash(view, projectId, tab);
  if (window.location.hash !== target) {
    window.history.pushState(null, "", target);
  }
}

// Same sync without a history entry: for project changes that are
// not navigations (creation, deletion of the active project).
export function replaceViewHash(
  view: PortalNavView,
  projectId?: string,
  tab?: ManageTab,
) {
  const target = buildViewHash(view, projectId, tab);
  if (window.location.hash !== target) {
    window.history.replaceState(null, "", target);
  }
}

export function projectIdFromHash(): string | undefined {
  try {
    return parseViewHash(window.location.hash)?.projectId;
  } catch {
    return undefined;
  }
}
