import {
  type RefObject,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { ActionDialog } from "./ActionDialog";
import { burstNoticePolling } from "./NoticeSnackbars";
import {
  fetchPlugins,
  firePluginAction,
  type PluginActionTargetInput,
  type PluginActionView,
  type PluginViewData,
} from "./apiClient";
import { OpenInNewIcon } from "./icons";
import "./styles/plugin-actions.css";

/** Fallback label for a plugin that has not joined yet. */
function pluginLabel(plugin: PluginViewData): string {
  return plugin.port !== null ? `ポート ${plugin.port}` : "（無効）";
}


// Plugin actions on ledger surfaces (2026-12-09): a plugin may
// declare target kinds for its actions (device, its management
// interface, an interface, a service), and the portal offers
// those actions on the matching surfaces through the menu button
// below — the v2 grouped form, the plugin's name as a
// non-clickable heading with its actions underneath. Actions
// without declared targets stay on the project surface (the
// plugins tab), as before.
//
// On the map's service tiles the same button takes a small
// hamburger form at the tile's top-right (2026-12-19; the
// launcher's tiles keep it top-left). Opening
// the service itself stays on the tile's icon click, so the
// menu carries actions only.
//
// The plugin list and the parameter dialog are shared by every
// surface, so they live in this module's small store rather than
// in each view; OuchiPortal configures the store (API mode, the
// active project) and mounts the dialog host once.

interface PluginActionStore {
  enabled: boolean;
  projectId: number | null;
  plugins: PluginViewData[] | null;
  loading: boolean;
  pending: {
    plugin: PluginViewData;
    action: PluginActionView;
    target: PluginActionTargetInput;
  } | null;
}

let store: PluginActionStore = {
  enabled: false,
  projectId: null,
  plugins: null,
  loading: false,
  pending: null,
};
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function setStore(patch: Partial<PluginActionStore>) {
  store = { ...store, ...patch };
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getStore(): PluginActionStore {
  return store;
}

/** Called by OuchiPortal whenever the mode or project changes. */
export function configurePluginActions(input: {
  enabled: boolean;
  projectId: number | null;
}) {
  const needsLoad =
    input.enabled && store.plugins === null && !store.loading;
  setStore({
    enabled: input.enabled,
    projectId: input.projectId,
  });
  if (needsLoad) {
    setStore({ loading: true });
    fetchPlugins()
      .then((plugins) => setStore({ plugins, loading: false }))
      .catch(() => setStore({ plugins: [], loading: false }));
  }
}

async function fire(
  plugin: PluginViewData,
  action: PluginActionView,
  params: Record<string, unknown>,
  target: PluginActionTargetInput,
) {
  await firePluginAction(plugin.id, action.id, {
    projectId: store.projectId,
    params,
    target,
  });
  burstNoticePolling();
}

function press(
  plugin: PluginViewData,
  action: PluginActionView,
  target: PluginActionTargetInput,
) {
  if (action.params && action.params.length > 0) {
    setStore({ pending: { plugin, action, target } });
    return;
  }
  void fire(plugin, action, {}, target).catch(() => {
    // A failed invocation shows nothing; the declaration may
    // have changed under us and the next load reflects it.
  });
}

/** The one parameter-dialog host; OuchiPortal mounts it once. */
export function PluginActionDialogHost() {
  const pending = useSyncExternalStore(
    subscribe,
    () => getStore().pending,
  );
  if (!pending) {
    return null;
  }
  return (
    <ActionDialog
      action={pending.action}
      onClose={() => setStore({ pending: null })}
      onFire={async (params) => {
        await fire(pending.plugin, pending.action, params, pending.target);
      }}
    />
  );
}

/** The actions of one target kind, grouped by plugin. */
function groupsFor(
  plugins: PluginViewData[],
  targetType: PluginActionTargetInput["type"],
): { plugin: PluginViewData; actions: PluginActionView[] }[] {
  const groups: { plugin: PluginViewData; actions: PluginActionView[] }[] =
    [];
  for (const plugin of plugins) {
    const actions = plugin.actions.filter((action) => {
      const declared =
        action.targets && action.targets.length > 0
          ? action.targets
          : ["project"];
      return declared.includes(targetType);
    });
    if (actions.length > 0) {
      groups.push({ plugin, actions });
    }
  }
  return groups;
}

function ActionGroups({
  groups,
  target,
  onPick,
}: {
  groups: { plugin: PluginViewData; actions: PluginActionView[] }[];
  target: PluginActionTargetInput;
  onPick: () => void;
}) {
  return (
    <>
      {groups.map(({ plugin, actions }) => (
        <div className="ouchi-plugin-action-group" key={plugin.id}>
          <div className="ouchi-plugin-action-heading">
            {plugin.displayName ?? plugin.name ?? pluginLabel(plugin)}
          </div>
          {actions.map((action) => (
            <button
              key={action.id}
              onClick={() => {
                onPick();
                press(plugin, action, target);
              }}
              role="menuitem"
              type="button"
            >
              {action.label}
            </button>
          ))}
        </div>
      ))}
    </>
  );
}

/**
 * Plugin action items for a host menu that already exists (the
 * device hamburger menu, 2026-12-23): a プラグイン heading, then
 * each plugin's name and its actions for the target kind.
 * Renders nothing when no plugin declares such an action.
 */
export function PluginActionMenuItems({
  target,
  onPick,
}: {
  target: PluginActionTargetInput;
  onPick: () => void;
}) {
  const plugins = useSyncExternalStore(
    subscribe,
    () => getStore().plugins,
  );
  const groups = groupsFor(plugins ?? [], target.type);
  if (groups.length === 0) {
    return null;
  }
  return (
    <>
      <div className="ouchi-plugin-action-section-heading">プラグイン</div>
      <ActionGroups groups={groups} onPick={onPick} target={target} />
    </>
  );
}

/** Whether any plugin declares actions for the target kind. */
export function useHasPluginActions(
  targetType: PluginActionTargetInput["type"],
): boolean {
  const plugins = useSyncExternalStore(
    subscribe,
    () => getStore().plugins,
  );
  return groupsFor(plugins ?? [], targetType).length > 0;
}

/**
 * The project action menu (2026-12-13): opened by pressing the
 * already-selected project's rail icon again. Anchored to the
 * right of that icon; closes on outside pointer-down, Escape,
 * resize, and after an item is picked.
 */
export function ProjectActionMenu({
  anchorRef,
  onClose,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const plugins = useSyncExternalStore(
    subscribe,
    () => getStore().plugins,
  );
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [position] = useState(() => {
    const rect = anchorRef.current?.getBoundingClientRect();
    return rect
      ? { top: rect.top, left: rect.right + 8 }
      : { top: 0, left: 0 };
  });

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const node = event.target as Node | null;
      if (
        node &&
        !anchorRef.current?.contains(node) &&
        !menuRef.current?.contains(node)
      ) {
        onClose();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onClose);
    };
  }, [anchorRef, onClose]);

  const groups = groupsFor(plugins ?? [], "project");
  if (groups.length === 0) {
    return null;
  }
  return createPortal(
    <div
      className="ouchi-plugin-action-menu"
      onClick={(event) => event.stopPropagation()}
      ref={menuRef}
      role="menu"
      style={{ top: position.top, left: position.left }}
    >
      <ActionGroups
        groups={groups}
        onPick={onClose}
        target={{ type: "project" }}
      />
    </div>,
    document.body,
  );
}

export function PluginActionMenuButton({
  target,
  label,
  triggerVariant = "bolt",
  onEdit,
  onEditAnnouncement,
  menuAlign = "left",
}: {
  target: PluginActionTargetInput;
  label: string;
  /** "bolt" (default) or the service tile's small hamburger. */
  triggerVariant?: "bolt" | "hamburger";
  /** Hosts that place the trigger at a card's top-right pass
   * "right" so the menu opens leftwards from the trigger's
   * right edge instead of running off the card (2026-12-19). */
  menuAlign?: "left" | "right";
  /** When set, the menu always shows (even with no plugin
   * actions) and carries a サービスを編集 item that opens the target
   * in the management screen, mirroring the device menu. */
  onEdit?: () => void;
  /** アナウンスを設定 item under サービスを編集 (2026-12-20). */
  onEditAnnouncement?: () => void;
}) {
  const plugins = useSyncExternalStore(
    subscribe,
    () => getStore().plugins,
  );
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const close = () => setOpen(false);
    const onPointerDown = (event: PointerEvent) => {
      const node = event.target as Node | null;
      if (
        node &&
        !triggerRef.current?.contains(node) &&
        !menuRef.current?.contains(node)
      ) {
        close();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", close);
    };
  }, [open ]);

  const groups = groupsFor(plugins ?? [], target.type);
  if (groups.length === 0 && !onEdit && !onEditAnnouncement) {
    return null;
  }

  return (
    <>
      <button
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={label}
        className={
          target.type === "device-management-interface"
            ? "ouchi-plugin-action-trigger ouchi-plugin-action-trigger--text"
            : triggerVariant === "hamburger"
              ? "ouchi-plugin-action-trigger ouchi-plugin-action-trigger--hamburger"
              : "ouchi-plugin-action-trigger"
        }
        onClick={(event) => {
          event.stopPropagation();
          if (!open && triggerRef.current) {
            const rect = triggerRef.current.getBoundingClientRect();
            setPosition({
              top: rect.bottom + 4,
              left: menuAlign === "right" ? rect.right : rect.left,
            });
          }
          setOpen((value) => !value);
        }}
        ref={triggerRef}
        type="button"
      >
        {target.type === "device-management-interface" ? (
          "管理I/F"
        ) : triggerVariant === "hamburger" ? (
          <svg
            aria-hidden="true"
            fill="none"
            height="11"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2.4"
            viewBox="0 0 24 24"
            width="11"
          >
            <path d="M4 7h16" />
            <path d="M4 12h16" />
            <path d="M4 17h16" />
          </svg>
        ) : (
          <svg
            aria-hidden="true"
            fill="currentColor"
            height="13"
            viewBox="0 0 24 24"
            width="13"
          >
            <path d="M13 2 4.5 13.5H11L9.8 22l8.7-11.5H12L13 2z" />
          </svg>
        )}
      </button>
      {open &&
        createPortal(
          <div
            className="ouchi-plugin-action-menu"
            onClick={(event) => event.stopPropagation()}
            ref={menuRef}
            role="menu"
            style={{
              top: position.top,
              left: position.left,
              transform:
                menuAlign === "right" ? "translateX(-100%)" : undefined,
            }}
          >
            {onEdit && (
              <button
                className="ouchi-plugin-action-menu-jump"
                onClick={() => {
                  setOpen(false);
                  onEdit();
                }}
                role="menuitem"
                type="button"
              >
                <span>サービスを編集</span>
                <OpenInNewIcon size={18} />
              </button>
            )}
            {onEditAnnouncement && (
              <button
                onClick={() => {
                  setOpen(false);
                  onEditAnnouncement();
                }}
                role="menuitem"
                type="button"
              >
                アナウンスを設定
              </button>
            )}
            {(onEdit || onEditAnnouncement) && groups.length > 0 && (
              <div className="ouchi-plugin-action-section-heading">
                プラグイン
              </div>
            )}
            <ActionGroups
              groups={groups}
              onPick={() => setOpen(false)}
              target={target}
            />
          </div>,
          document.body,
        )}
    </>
  );
}
