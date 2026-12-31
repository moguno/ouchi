import { useEffect, useState, type MutableRefObject } from "react";
import type { ManageSelection, ManageTab } from "./managementTypes";
import { parseViewHash, pushViewHash } from "./portalHash";
import type { PortalNavView } from "./ProjectSidebar";

// View navigation for the portal shell: exactly one view is
// open at a time, the URL hash names the view (and project),
// and the cross-view jumps (管理画面で編集 / ステータスを見る /
// 探索で登録) land here. Selection and message state stay in
// OuchiPortal; this hook only moves views.

export function usePortalNavigation({
  activeProjectId,
  goHomeRef,
  onHashProject,
  clearLocalNotices,
  setExploreFocusIp,
  setStatusFocusDeviceId,
}: {
  activeProjectId: string | undefined;
  goHomeRef?: MutableRefObject<(() => void) | null>;
  onHashProject: (projectId: string) => void;
  clearLocalNotices: () => void;
  setExploreFocusIp: (ip: string | null) => void;
  setStatusFocusDeviceId: (deviceId: string | null) => void;
}) {
  const [manageOpen, setManageOpen] = useState(false);
  const [memoOpen, setMemoOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [ipamOpen, setIpamOpen] = useState(false);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [reportsOpen, setReportsOpen] = useState(false);
  const [exploreOpen, setExploreOpen] = useState(false);
  const [manageTab, setManageTab] = useState<ManageTab>("networks");
  const [manageSelection, setManageSelection] =
    useState<ManageSelection>();

  const activeView: PortalNavView = manageOpen
    ? "manage"
    : memoOpen
      ? "memo"
      : statusOpen
        ? "status"
        : reportsOpen
          ? "reports"
          : ipamOpen
            ? "ipam"
            : exploreOpen
              ? "explore"
              : launcherOpen
                ? "launcher"
                : "board";

  // Back to the portal top: leave any sub-view and scroll to
  // the top. Registered into goHomeRef so the app shell's brand
  // header (always visible, even while a sub-view replaces the
  // board) can call it.
  const goHome = () => {
    setManageOpen(false);
    setMemoOpen(false);
    setStatusOpen(false);
    setIpamOpen(false);
    setLauncherOpen(false);
    setReportsOpen(false);
    setExploreOpen(false);
    pushViewHash("board", activeProjectId);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  useEffect(() => {
    if (goHomeRef) {
      goHomeRef.current = goHome;
    }
  });

  // Sidebar navigation: exactly one view is open at a time.
  // applyView only moves the view state; navigate also records
  // the view in the URL hash. The hashchange listener below
  // uses applyView so back / forward buttons don't push new
  // entries.
  function applyView(view: PortalNavView) {
    setManageOpen(view === "manage");
    setMemoOpen(view === "memo");
    setStatusOpen(view === "status");
    setIpamOpen(view === "ipam");
    setLauncherOpen(view === "launcher");
    setReportsOpen(view === "reports");
    setExploreOpen(view === "explore");
    if (view === "manage") {
      setManageTab("networks");
    }
    clearLocalNotices();
  }

  function navigate(view: PortalNavView) {
    // A plain navigation lands on the status view unfocused;
    // only the map menu's ステータスを見る sets the focus.
    // Likewise a plain entry into management selects the top
    // row; only the edit-menu jumps name a selection.
    setStatusFocusDeviceId(null);
    setExploreFocusIp(null);
    if (view === "manage") setManageSelection(undefined);
    applyView(view);
    pushViewHash(view, activeProjectId);
  }

  // Open the view (and project) named by the URL hash on first
  // load, and follow later hash changes (back / forward, manual
  // edits, bookmarks). The project half is applied by the
  // caller through onHashProject.
  useEffect(() => {
    const applyHash = () => {
      const parsed = parseViewHash(window.location.hash);
      if (!parsed) {
        return;
      }
      if (parsed.view === "manage") setManageSelection(undefined);
      applyView(parsed.view);
      if (parsed.view === "manage" && parsed.tab) {
        setManageTab(parsed.tab);
      }
      if (parsed.projectId) {
        onHashProject(parsed.projectId);
      }
    };
    applyHash();
    window.addEventListener("hashchange", applyHash);
    return () => window.removeEventListener("hashchange", applyHash);
    // Mount-only: applyView / onHashProject read stable state
    // setters and refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openManagement() {
    navigate("manage");
  }

  // The device hamburger menu's デバイスを編集: management
  // screen, devices tab, the device selected.
  function openManageDevice(deviceId: string) {
    setManageSelection({ kind: "device", id: deviceId });
    applyView("manage");
    setManageTab("devices");
    pushViewHash("manage", activeProjectId, "devices");
  }

  // The map device menu's ステータスを見る (2026-12-27):
  // status view with that device's card selected and scrolled
  // into view.
  function openDeviceStatus(deviceId: string) {
    setStatusFocusDeviceId(deviceId);
    applyView("status");
    pushViewHash("status", activeProjectId);
  }

  // IPAM's 台帳に登録: explore view with that address's
  // interface card selected and scrolled into view.
  function openExplore(ip: string) {
    setExploreFocusIp(ip);
    applyView("explore");
    pushViewHash("explore", activeProjectId);
  }

  // The service hamburger menu's サービスを編集: management
  // screen, devices tab, the service selected in the service
  // tier.
  function openManageService(serviceId: string) {
    setManageSelection({ kind: "service", id: serviceId });
    applyView("manage");
    setManageTab("devices");
    pushViewHash("manage", activeProjectId, "devices");
  }

  // The network hamburger menu's ネットワークを編集: management
  // screen, networks tab, the network selected.
  function openManageNetwork(networkId: string) {
    setManageSelection({ kind: "network", id: networkId });
    applyView("manage");
    setManageTab("networks");
    pushViewHash("manage", activeProjectId, "networks");
  }

  // The relation-name error's 関係名を登録 jump: management
  // screen, relations tab (relation names are its upper
  // tier).
  function openManageRelationNames() {
    setManageSelection(undefined);
    applyView("manage");
    setManageTab("relations");
    pushViewHash("manage", activeProjectId, "relations");
  }

  // IPAM hands over to the 3-pane management screen: devices
  // tab, the interface selected (its device expanded by the
  // pane).
  function openManageInterface(interfaceId: string) {
    setManageSelection({ kind: "interface", id: interfaceId });
    applyView("manage");
    setManageTab("devices");
    pushViewHash("manage", activeProjectId, "devices");
  }

  return {
    activeView,
    applyView,
    exploreOpen,
    goHome,
    ipamOpen,
    launcherOpen,
    manageOpen,
    manageSelection,
    manageTab,
    memoOpen,
    navigate,
    openDeviceStatus,
    openExplore,
    openManageDevice,
    openManageInterface,
    openManageNetwork,
    openManageRelationNames,
    openManageService,
    openManagement,
    reportsOpen,
    setManageTab,
    statusOpen,
  };
}
