import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  PluginActionMenuItems,
  useHasPluginActions,
} from "./PluginActionMenu";
import type { PluginActionTargetInput } from "./apiClient";
import { OpenInNewIcon } from "./icons";
import "./styles/connect-menu.css";
import {
  lastTerminalUsername,
  terminalTargetFrom,
} from "./terminal/TerminalScreen";
import { openTerminalWindow } from "./terminal/TerminalWindow";

interface SshConnectMenuButtonProps {
  sshUrl?: string | null;
  /** Copyable OpenSSH commands for a device behind jump
   * devices, offered instead of the URLs. */
  sshCommand?: string | null;
  /** Destination line for the built-in terminal (device name,
   * or the jump route). Absent: the terminal shows the host. */
  destinationLabel?: string | null;
  /** The device's admin web UI, offered under SSH when the
   * device registers one (device connect button only; service
   * tiles never pass it). */
  webUrl?: string | null;
  /** The menu's top plain item: opens the management screen
   * with this device/network selected, or (map header menu)
   * the quick relation builder. Picking it closes the menu. */
  onEdit?: () => void;
  /** アナウンスを設定 item, right under the edit item
   * (2026-12-20). Absent in demo / read-only mode. */
  onEditAnnouncement?: () => void;
  /** ステータスを見る item, under the edit item (map device
   * menu only, 2026-12-27): jumps to the device's card in
   * the status view, marked with the jump icon at its right
   * end. */
  onViewStatus?: () => void;
  /** Plugin actions for this target, under a プラグイン heading
   * at the menu's foot (device menu, 2026-12-23). */
  pluginTarget?: PluginActionTargetInput;
  /** Label of the edit item (device menu by default; the
   * network menu passes ネットワークを編集, the map header
   * menu 関係を追加). */
  editLabel?: string;
  /** Whether the edit item jumps to another screen (device /
   * network edit -> management screen, 2026-12-27): marked
   * with the jump icon. The map header's 関係を追加 opens a
   * window on the same screen, so it passes false. */
  editJump?: boolean;
  /** Class for the trigger button (the host's tile/icon styling). */
  triggerClassName: string;
  /** Accessible name for the trigger; omit when the content names it. */
  triggerLabel?: string;
  /** Where the menu anchors: the trigger's center, left, or right edge. */
  menuAlign?: "center" | "left" | "right";
  children: ReactNode;
}

/**
 * The SSH connect menu for SSH services and devices. The menu is
 * portaled to the body with fixed positioning because device cards
 * clip overflow, and it closes on an outside pointer-down, Escape,
 * resize, or after a pick. (Not on scroll: clicking a partially
 * visible tile can make the browser scroll it into view on focus,
 * and that scroll event would race the opening and close the menu
 * instantly.)
 */
export function SshConnectMenuButton({
  sshUrl,
  sshCommand,
  destinationLabel,
  webUrl,
  onEdit,
  onEditAnnouncement,
  onViewStatus,
  pluginTarget,
  editLabel = "デバイスを編集",
  editJump = true,
  triggerClassName,
  triggerLabel,
  menuAlign = "center",
  children,
}: SshConnectMenuButtonProps) {
  const [open, setOpen] = useState(false);
  // SSH lives in the built-in terminal (2026-12-26): the
  // target — jump chain included — is parsed from the ssh://
  // URL / copyable ssh -J command the ledger built, so hops
  // and the destination carry their ledger usernames. When
  // the destination has none, the terminal shell asks on the
  // keyboard, with the last remembered username as default.
  const parsedTarget = terminalTargetFrom(sshUrl, sshCommand);
  const terminalTarget = parsedTarget
    ? {
        ...parsedTarget,
        defaultUsername: parsedTarget.username
          ? undefined
          : lastTerminalUsername(),
      }
    : null;
  const [position, setPosition] = useState<{ top: number; left: number }>(
    { top: 0, left: 0 },
  );
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const close = () => setOpen(false);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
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

  return (
    <>
      <button
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={triggerLabel}
        className={triggerClassName}
        onClick={(event) => {
          event.stopPropagation();
          if (!open && triggerRef.current) {
            const rect = triggerRef.current.getBoundingClientRect();
            setPosition({
              top: rect.bottom + 4,
              left:
                menuAlign === "left"
                  ? rect.left
                  : menuAlign === "right"
                    ? rect.right
                    : rect.left + rect.width / 2,
            });
          }
          setOpen((value) => !value);
        }}
        ref={triggerRef}
        type="button"
      >
        {children}
      </button>
      {open &&
        createPortal(
          <div
            className="ouchi-connect-menu"
            // The menu is portaled out of the card DOM, but React
            // events still bubble through the React tree — without
            // this, picking SSH inside a status card also fires
            // the card's own click and opens the detail popup
            // behind the SSH client (2026-12-09 bug report).
            onClick={(event) => event.stopPropagation()}
            ref={menuRef}
            role="menu"
            style={{
              top: position.top,
              left: position.left,
              transform:
                menuAlign === "center"
                  ? "translateX(-50%)"
                  : menuAlign === "right"
                    ? "translateX(-100%)"
                    : undefined,
            }}
          >
            {onEdit && (
              <button
                className={editJump ? "ouchi-connect-menu-jump" : undefined}
                onClick={() => {
                  setOpen(false);
                  onEdit();
                }}
                role="menuitem"
                type="button"
              >
                <span>{editLabel}</span>
                {editJump && <OpenInNewIcon size={18} />}
              </button>
            )}
            {onViewStatus && (
              <button
                className="ouchi-connect-menu-jump"
                onClick={() => {
                  setOpen(false);
                  onViewStatus();
                }}
                role="menuitem"
                type="button"
              >
                <span>ステータスを見る</span>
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
            {(onEdit || onViewStatus || onEditAnnouncement) &&
              (sshUrl || sshCommand || webUrl) && (
                <div className="ouchi-connect-menu-heading">保守</div>
              )}
            {terminalTarget ? (
              <button
                onClick={() => {
                  setOpen(false);
                  openTerminalWindow(terminalTarget, destinationLabel);
                }}
                role="menuitem"
                type="button"
              >
                SSHで接続
              </button>
            ) : sshUrl ? (
              // Fallback only when the URL cannot be parsed into
              // a terminal target (exotic explicit serviceUrl).
              <a
                href={sshUrl}
                onClick={() => setOpen(false)}
                rel="noreferrer"
                role="menuitem"
                target="_blank"
              >
                SSHで接続
              </a>
            ) : sshCommand ? (
              <button
                onClick={() => {
                  void navigator.clipboard
                    .writeText(sshCommand)
                    .catch(() => undefined);
                  setOpen(false);
                }}
                role="menuitem"
                title={sshCommand}
                type="button"
              >
                SSHコマンドをコピー
              </button>
            ) : null}
            {webUrl && (
              <a
                className="ouchi-connect-menu-jump"
                href={webUrl}
                onClick={() => setOpen(false)}
                rel="noreferrer"
                role="menuitem"
                target="_blank"
              >
                <span>管理画面を開く</span>
                <OpenInNewIcon size={18} />
              </a>
            )}
            {pluginTarget && (
              <PluginActionMenuItems
                onPick={() => setOpen(false)}
                target={pluginTarget}
              />
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

/**
 * The small menu button beside a device title (status cards,
 * the status detail popup, map cards, 2026-12-09): the
 * SSH connect menu above with a compact trigger. Hosts that
 * place it at a card's top-right (map and status cards,
 * 2026-12-19) pass menuAlign="right" so the menu opens
 * leftwards from the trigger's right edge instead of running
 * off the card. The trigger carries a hamburger icon, not a
 * terminal glyph: the menu it opens is a general one
 * (SSH/admin UI, and plugin actions where a host merges
 * them in), not an SSH-only affordance (2026-12-10).
 *
 * The button shows whenever the menu would have any item:
 * maintenance targets, or the edit / announcement items
 * alone when no maintenance target can be built (no IP,
 * SSH off, broken jump route — 2026-12-22, mirroring
 * the service tile's PluginActionMenuButton). Only when
 * everything is absent (read-only) is there no button.
 */
export function DeviceConnectButton({
  targets,
  deviceName,
  deviceId,
  onEdit,
  onEditAnnouncement,
  onViewStatus,
  menuAlign = "left",
}: {
  onEdit?: () => void;
  onEditAnnouncement?: () => void;
  onViewStatus?: () => void;
  menuAlign?: "left" | "right";
  /** Device id for plugin actions in the menu (2026-12-23). */
  deviceId?: number;
  /** Maintenance targets, or null when none can be built. */
  targets: {
    sshUrl: string | null;
    webUrl: string | null;
    sshCommand?: string | null;
    sshDestinationLabel?: string | null;
  } | null;
  deviceName: string;
}) {
  const hasPluginActions = useHasPluginActions("device");
  if (
    !targets &&
    !onEdit &&
    !onViewStatus &&
    !onEditAnnouncement &&
    !(deviceId !== undefined && hasPluginActions)
  ) {
    return null;
  }
  return (
    <SshConnectMenuButton
      destinationLabel={targets?.sshDestinationLabel}
      menuAlign={menuAlign}
      sshCommand={targets?.sshCommand}
      sshUrl={targets?.sshUrl}
      triggerClassName="ouchi-connect-trigger"
      triggerLabel={`${deviceName}のメニュー`}
      pluginTarget={
        deviceId !== undefined
          ? { type: "device", deviceId }
          : undefined
      }
      onEdit={onEdit}
      onEditAnnouncement={onEditAnnouncement}
      onViewStatus={onViewStatus}
      webUrl={targets?.webUrl}
    >
      <HamburgerIcon />
    </SshConnectMenuButton>
  );
}

function HamburgerIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height={size}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2.2"
      viewBox="0 0 24 24"
      width={size}
    >
      <path d="M4 7h16" />
      <path d="M4 12h16" />
      <path d="M4 17h16" />
    </svg>
  );
}

/**
 * The hamburger menu on a map network frame (2026-12-19):
 * ネットワークを編集 only, mirroring the device/service menus.
 * It sits at the frame header's right end, so its menu opens
 * leftwards from the trigger's right edge. Rendered only when
 * the caller passes onEdit (not in demo / read-only mode).
 */
export function NetworkMenuButton({
  networkName,
  onEdit,
}: {
  networkName: string;
  onEdit: () => void;
}) {
  return (
    <SshConnectMenuButton
      editLabel="ネットワークを編集"
      menuAlign="right"
      onEdit={onEdit}
      triggerClassName="ouchi-connect-trigger"
      triggerLabel={`${networkName}のメニュー`}
    >
      <HamburgerIcon />
    </SshConnectMenuButton>
  );
}

/**
 * The hamburger menu at the map header's right end (2026-12-19):
 * 関係を追加 is a plain menu item that opens the quick relation
 * builder (build mode on; the window's ✕ returns to viewing).
 * The trigger itself turns purple while build mode is on,
 * keeping the mode visible with the menu closed.
 */
export function MapMenuButton({
  relationBuildActive,
  onAddRelation,
}: {
  relationBuildActive: boolean;
  onAddRelation: () => void;
}) {
  return (
    <SshConnectMenuButton
      editJump={false}
      editLabel="関係を追加"
      menuAlign="right"
      onEdit={onAddRelation}
      triggerClassName={`ouchi-map-menu-trigger${relationBuildActive ? " is-active" : ""}`}
      triggerLabel="地図のメニュー"
    >
      <HamburgerIcon size={20} />
    </SshConnectMenuButton>
  );
}
