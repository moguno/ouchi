import { useCallback, useEffect, useRef, useState } from "react";
import "./styles/project-sidebar.css";
import { ExploreIcon, GridIcon, IpamIcon, LauncherIcon, MapIcon, MemoIcon, ReportIcon, SettingsIcon, StatusIcon } from "./icons";
import {
  ProjectActionMenu,
  useHasPluginActions,
} from "./PluginActionMenu";
import type { PortalProject } from "./types";

export type PortalNavView = "board" | "launcher" | "status" | "reports" | "ipam" | "explore" | "memo" | "manage";

const NAV_ITEMS: Array<{
  view: PortalNavView;
  label: string;
  Icon: typeof GridIcon;
}> = [
  { view: "board", label: "地図", Icon: MapIcon },
  { view: "launcher", label: "ランチャー", Icon: LauncherIcon },
  { view: "status", label: "ステータス", Icon: StatusIcon },
  { view: "reports", label: "レポート", Icon: ReportIcon },
  { view: "ipam", label: "IPアドレス管理", Icon: IpamIcon },
  { view: "explore", label: "探索", Icon: ExploreIcon },
  { view: "memo", label: "メモ", Icon: MemoIcon },
  { view: "manage", label: "管理", Icon: SettingsIcon },
];

interface ProjectSidebarProps {
  projects: PortalProject[];
  activeProjectId?: string;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onEdit: (project: PortalProject) => void;
  onDelete: (project: PortalProject) => void;
  /** Demo mode: projects can be browsed, but not created or edited. */
  actionsDisabled?: boolean;
  /** Which portal view is showing; highlighted in the nav. */
  activeView: PortalNavView;
  onNavigate: (view: PortalNavView) => void;
  /** When false, the nav offers only the board (read-only mode). */
  navEnabled: boolean;
  /** Unread report count for the active project (badge). */
  reportUnreadCount?: number;
  /** Unregistered discovery fragment count (badge). */
  exploreUnregisteredCount?: number;
}

export function projectInitial(name: string): string {
  return [...name.trim()][0] ?? "?";
}

/**
 * The project side menu. A project holds one whole ouchi and shares
 * nothing with other projects, so selecting one here switches the
 * entire portal — board, management and memo views alike.
 */
export function ProjectSidebar({
  projects,
  activeProjectId,
  collapsed,
  onToggleCollapsed,
  onSelect,
  onAdd,
  onEdit,
  onDelete,
  actionsDisabled = false,
  activeView,
  onNavigate,
  navEnabled,
  reportUnreadCount = 0,
  exploreUnregisteredCount = 0,
}: ProjectSidebarProps) {
  const navItems = navEnabled
    ? NAV_ITEMS
    : NAV_ITEMS.filter((item) => item.view === "board");
  // Which row's ⋯ menu is open, if any. One menu at a time; it
  // closes on an outside pointer-down, on Escape, and after an
  // item is picked.
  const [menuProjectId, setMenuProjectId] = useState<string | undefined>(
    undefined,
  );
  // Project plugin actions (2026-12-13): only the selected
  // project's rail icon carries a … badge, and pressing it again
  // opens the action menu instead of re-selecting. With no
  // project actions declared there is no badge and no menu.
  const hasProjectActions = useHasPluginActions("project");
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const activeRailRef = useRef<HTMLButtonElement | null>(null);
  const closeProjectMenu = useCallback(
    () => setProjectMenuOpen(false),
    [],
  );
  useEffect(() => {
    setProjectMenuOpen(false);
  }, [activeProjectId, collapsed]);
  useEffect(() => {
    if (menuProjectId === undefined) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (
        !target?.closest(".ouchi-project-menu, .ouchi-project-menubtn")
      ) {
        setMenuProjectId(undefined);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuProjectId(undefined);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuProjectId]);

  return (
    <aside
      aria-label="プロジェクト"
      className={`ouchi-project-sidebar${collapsed ? " is-collapsed" : ""}`}
    >
      <div className="ouchi-project-sidebar-head">
        <button
          aria-label={collapsed ? "サイドメニューを開く" : "サイドメニューを畳む"}
          className="ouchi-project-handle"
          onClick={onToggleCollapsed}
          type="button"
        >
          {collapsed ? ">|" : "|<"}
        </button>
      </div>

      {collapsed ? (
        <nav aria-label="ビュー切替" className="ouchi-side-nav-rail">
          {navItems.map(({ view, label, Icon }) => (
            <button
              aria-label={label}
              aria-pressed={view === activeView}
              className={view === activeView ? "is-active" : ""}
              key={view}
              onClick={() => onNavigate(view)}
              title={label}
              type="button"
            >
              <Icon size={18} />
              {view === "reports" && reportUnreadCount > 0 && (
                <span className="ouchi-nav-badge" aria-hidden="true">
                  {reportUnreadCount}
                </span>
              )}
              {view === "explore" && exploreUnregisteredCount > 0 && (
                <span className="ouchi-nav-badge" aria-hidden="true">
                  {exploreUnregisteredCount}
                </span>
              )}
            </button>
          ))}
        </nav>
      ) : (
        <nav aria-label="ビュー切替" className="ouchi-side-nav">
          {navItems.map(({ view, label, Icon }) => (
            <button
              aria-current={view === activeView ? "page" : undefined}
              className={view === activeView ? "is-active" : ""}
              key={view}
              onClick={() => onNavigate(view)}
              type="button"
            >
              <Icon size={18} />
              <span>{label}</span>
              {view === "reports" && reportUnreadCount > 0 && (
                <span className="ouchi-nav-badge">
                  {reportUnreadCount}
                </span>
              )}
              {view === "explore" && exploreUnregisteredCount > 0 && (
                <span className="ouchi-nav-badge">
                  {exploreUnregisteredCount}
                </span>
              )}
            </button>
          ))}
        </nav>
      )}

      {!collapsed && (
        <div className="ouchi-project-section-label">プロジェクト</div>
      )}

      {collapsed ? (
        <div className="ouchi-project-rail">
          {projects.map((project) => {
            const active = project.id === activeProjectId;
            const showBadge = active && hasProjectActions;
            return (
              <button
                aria-expanded={showBadge ? projectMenuOpen : undefined}
                aria-haspopup={showBadge ? "menu" : undefined}
                aria-label={project.name}
                aria-pressed={active}
                className={`ouchi-project-rail-icon${
                  active ? " is-active" : ""
                }`}
                key={project.id}
                onClick={() => {
                  if (showBadge) {
                    setProjectMenuOpen((value) => !value);
                  } else {
                    onSelect(project.id);
                  }
                }}
                ref={active ? activeRailRef : undefined}
                style={{ background: project.color }}
                title={project.name}
                type="button"
              >
                {projectInitial(project.name)}
                {showBadge && (
                  <span
                    aria-hidden="true"
                    className="ouchi-project-rail-badge"
                  >
                    <svg
                      fill="none"
                      height="9"
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="2.4"
                      viewBox="0 0 24 24"
                      width="9"
                    >
                      <path d="M4 7h16" />
                      <path d="M4 12h16" />
                      <path d="M4 17h16" />
                    </svg>
                  </span>
                )}
              </button>
            );
          })}
          {projectMenuOpen && hasProjectActions && (
            <ProjectActionMenu
              anchorRef={activeRailRef}
              onClose={closeProjectMenu}
            />
          )}
          <button
            aria-label="プロジェクトを追加"
            className="ouchi-project-rail-add"
            disabled={actionsDisabled}
            onClick={onAdd}
            type="button"
          >
            ＋
          </button>
        </div>
      ) : (
        <div className="ouchi-project-list">
          {projects.map((project) => {
            const active = project.id === activeProjectId;
            return (
              <div
                className={`ouchi-project-row${active ? " is-active" : ""}`}
                key={project.id}
                onClick={() => onSelect(project.id)}
              >
                <span
                  aria-hidden="true"
                  className="ouchi-project-disc"
                  style={{ background: project.color }}
                >
                  {projectInitial(project.name)}
                </span>
                <span className="ouchi-project-names">
                  <span className="ouchi-project-name">{project.name}</span>
                  <span className="ouchi-project-ptitle">{project.title}</span>
                </span>
                <button
                  aria-expanded={menuProjectId === project.id}
                  aria-haspopup="menu"
                  aria-label={`${project.name}のメニュー`}
                  className="ouchi-project-menubtn"
                  disabled={actionsDisabled}
                  onClick={(event) => {
                    event.stopPropagation();
                    setMenuProjectId((current) =>
                      current === project.id ? undefined : project.id,
                    );
                  }}
                  type="button"
                >
                  ⋯
                </button>
                {menuProjectId === project.id && (
                  <div className="ouchi-project-menu" role="menu">
                    <button
                      onClick={(event) => {
                        event.stopPropagation();
                        setMenuProjectId(undefined);
                        onEdit(project);
                      }}
                      role="menuitem"
                      type="button"
                    >
                      <span aria-hidden="true">✎</span>編集
                    </button>
                    <button
                      className="is-delete"
                      onClick={(event) => {
                        event.stopPropagation();
                        setMenuProjectId(undefined);
                        onDelete(project);
                      }}
                      role="menuitem"
                      type="button"
                    >
                      <span aria-hidden="true">🗑</span>削除
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          <button
            className="ouchi-project-add"
            disabled={actionsDisabled}
            onClick={onAdd}
            type="button"
          >
            ＋ プロジェクトを追加
          </button>
        </div>
      )}
    </aside>
  );
}
