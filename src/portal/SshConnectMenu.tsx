import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "./styles/connect-menu.css";

interface SshConnectMenuButtonProps {
  sshUrl: string;
  sftpUrl: string;
  /** Class for the trigger button (the host's tile/icon styling). */
  triggerClassName: string;
  /** Accessible name for the trigger; omit when the content names it. */
  triggerLabel?: string;
  /** Where the menu's left edge anchors: the trigger's center or left. */
  menuAlign?: "center" | "left";
  children: ReactNode;
}

/**
 * The SSH/SFTP chooser for SSH services. SFTP shares the SSH
 * connection (same host, port and username), so an SSH tile does not
 * navigate directly: it opens a small menu with one item per line —
 * SSH and SFTP — and the picked item opens its URL. The menu is
 * portaled to the body with fixed positioning because device cards
 * clip overflow, and it closes on an outside pointer-down, Escape,
 * resize, or after a pick. (Not on scroll: clicking a partially
 * visible tile can make the browser scroll it into view on focus,
 * and that scroll event would race the opening and close the menu
 * instantly.)
 */
export function SshConnectMenuButton({
  sshUrl,
  sftpUrl,
  triggerClassName,
  triggerLabel,
  menuAlign = "center",
  children,
}: SshConnectMenuButtonProps) {
  const [open, setOpen] = useState(false);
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
            ref={menuRef}
            role="menu"
            style={{
              top: position.top,
              left: position.left,
              transform:
                menuAlign === "center" ? "translateX(-50%)" : undefined,
            }}
          >
            <a
              href={sshUrl}
              onClick={() => setOpen(false)}
              rel="noreferrer"
              role="menuitem"
              target="_blank"
            >
              SSH
            </a>
            <a
              href={sftpUrl}
              onClick={() => setOpen(false)}
              rel="noreferrer"
              role="menuitem"
              target="_blank"
            >
              SFTP
            </a>
          </div>,
          document.body,
        )}
    </>
  );
}
