import type { ReactNode } from "react";

// The shared frame of every sub-view (memo / status / reports /
// explore / IPAM / launcher / manage): the portal section with
// the sidebar beside the view, then the dialog layers outside
// the section. `after` carries view-specific extras that sit
// between the section and the dialogs (Tips, the demo notice).
export function PortalSubviewShell({
  after,
  children,
  className,
  dialogs,
  overlays,
  portalTitle,
  sidebar,
}: {
  after?: ReactNode;
  children: ReactNode;
  className?: string;
  dialogs?: ReactNode;
  overlays: ReactNode;
  portalTitle: string;
  sidebar: ReactNode;
}) {
  return (
    <>
      <section
        aria-label={`${portalTitle || "ouchi.local"} ポータル`}
        className={`ouchi-portal${className ? ` ${className}` : ""}`}
      >
        <div className="ouchi-portal-body">
          {sidebar}
          {children}
        </div>
      </section>
      {after}
      {dialogs}
      {overlays}
    </>
  );
}
