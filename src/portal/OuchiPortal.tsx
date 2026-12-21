import "./styles/base.css";
import "./styles/portal-shell.css";
import "./styles/portal-board.css";
import "./styles/entity-dialog.css";
import "./styles/portal-motion.css";
import "./styles/portal.css";
import "./styles/portal-connectors.css";
import "./styles/portal-board-v2.css";
import "./styles/portal-responsive.css";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ConfirmDialog,
  EntityDialog,
  type DeviceMutation,
  type PortalEntity,
} from "./EntityDialog";
import { GridIcon, ListIcon } from "./icons";
import { DemoServiceLinkDialog } from "./DemoServiceLinkDialog";
import { IpamView } from "./IpamView";
import { LauncherView } from "./LauncherView";
import { ManageView } from "./ManageView";
import { ProjectSidebar, type PortalNavView } from "./ProjectSidebar";
import { WelcomeTutorial } from "./WelcomeTutorial";
import { ProjectDialog } from "./ProjectDialog";
import {
  clearActiveProjectId,
  loadActiveProjectId,
  saveActiveProjectId,
} from "./projectSelection";
import {
  PortalApiError,
  createDevice,
  createInterface,
  createProject,
  fetchPlugins,
  fetchActiveIps,
  fetchActiveMacs,
  fetchReports,
  fetchStatus,
  updateDevice,
  updateProject,
  updateService,
  type PluginViewData,
} from "./apiClient";
import { uniqueName } from "./manage3/Manage3Pane";
import type { IpamRegisterChoice } from "./IpamRegisterDialog";
import {
  NO_NETWORK_KEY,
  statusBubbleMaps,
  statusBubbleStructure,
  type StatusBubbleMaps,
  type StatusDisplayContext,
  type StatusResponseView,
} from "./statusPresentation";
import { MemoView, type MemoTargetKind } from "./MemoView";
import { StatusView } from "./StatusView";
import { ReportView } from "./ReportView";
import {
  PortalConnectorLayer,
  usePortalConnectors,
} from "./PortalConnectorLayer";
import { IconBoard, ListBoard, RelationFilterBar } from "./PortalBoard";
import {
  loadRelationDisplayModes,
  nextRelationDisplayMode,
  relationDisplayMode,
  saveRelationDisplayModes,
  type RelationDisplayModes,
} from "./relationDisplay";
import { RelationDialog } from "./RelationDialog";
import {
  JUMP_RELATION_MODE_KEY,
  hasJumpRelation,
} from "./systemRelations";
import {
  QuickRelationBuilder,
  type QuickRelationLoadRequest,
} from "./QuickRelationBuilder";
import { MapMenuButton } from "./SshConnectMenu";
import { AnnouncementDialog } from "./AnnouncementDialog";
import { toDeviceInput, toServiceInput } from "./portalInputs";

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
  "manage",
];

const MANAGE_TABS: readonly ManageTab[] = [
  "networks",
  "devices",
  "relations",
  "relationNames",
  "settings",
  "plugins",
  "utility",
];

function parseViewHash(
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
      // (services are subordinate to devices).
      const normalized =
        tabParam === "monitoring"
          ? "settings"
          : tabParam === "services"
            ? "devices"
            : tabParam;
      if ((MANAGE_TABS as readonly string[]).includes(normalized)) {
        tab = normalized as ManageTab;
      }
    }
  }
  return { view: name as PortalNavView, projectId, tab };
}

function buildViewHash(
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

function pushViewHash(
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
function replaceViewHash(
  view: PortalNavView,
  projectId?: string,
  tab?: ManageTab,
) {
  const target = buildViewHash(view, projectId, tab);
  if (window.location.hash !== target) {
    window.history.replaceState(null, "", target);
  }
}

function projectIdFromHash(): string | undefined {
  try {
    return parseViewHash(window.location.hash)?.projectId;
  } catch {
    return undefined;
  }
}
import type { EntityKind, ManageSelection, ManageTab } from "./managementTypes";
import {
  type OuchiPortalProps,
  type PortalDevice,
  type PortalDeviceInput,
  type PortalDataV2,
  type PortalNetwork,
  type PortalProject,
  type PortalProjectInput,
  type PortalProperties,
  type PortalRelation,
  type PortalRelationInput,
  type PortalRelationName,
  type PortalService,
  type PortalServiceInput,
} from "./types";
import { serviceName } from "./portalPresentation";
import { usePortalData } from "./usePortalData";
import { NoticeSnackbars, useNotices } from "./NoticeSnackbars";
import {
  PluginActionDialogHost,
  configurePluginActions,
} from "./PluginActionMenu";
import {
  deleteKindLabel,
  usePortalActions,
  type ConfirmState,
  type DialogState,
} from "./usePortalActions";
import {
  DEFAULT_PORTAL_TITLE,
  validatePortalData,
} from "./validation";
type ViewMode = "icons" | "list";
const EMPTY_DATA: PortalDataV2 = {
  version: 2,
  networks: [],
  devices: [],
  interfaces: [],
  relationNames: [],
  relations: [],
  services: [],
  settings: {
    domain: "ouchi.local",
    title: DEFAULT_PORTAL_TITLE,
  },
};
export function OuchiPortal({
  data,
  apiBaseUrl = "",
  yamlUrl,
  readOnly = false,
  showTitle = true,
  goHomeRef,
  initialSelectedDeviceId,
  onDataChange,
  className,
}: OuchiPortalProps) {
  const demoMode = Boolean(yamlUrl);
  const isReadOnly = readOnly || demoMode;
  const canOpenManage = demoMode || !isReadOnly;
  const seedResult = useMemo(
    () => (data ? validatePortalData(data) : undefined),
    [data],
  );
  const seed = seedResult?.value;
  const seedWarning =
    seedResult && seedResult.issues.length > 0
      ? "初期データの形式に問題があります。管理画面からデータを修正してください。"
      : undefined;
  const {
    data: loadedData,
    loading,
    error: apiError,
    reload,
  } = usePortalData({ seed, apiBaseUrl, yamlUrl, onDataChange });
  const portalData = loadedData ?? EMPTY_DATA;
  // Plugin notices (commit outcomes etc.) as snackbars, API mode
  // only; the hook lives in NoticeSnackbars.tsx.
  const { notices, dismiss: dismissNotice } = useNotices(!demoMode);
  // Volatile status bubbles: poll GET /api/status in API mode.
  // Failures keep the previous snapshot; statuses never block the
  // portal itself. The full response backs the status view; the
  // bubble maps are derived from it (and the ledger structure)
  // below, once the project-scoped data is known.
  const [statusResponse, setStatusResponse] =
    useState<StatusResponseView | null>(null);
  // Registered plugins, for display.* resolution (their names
  // and projects declarations); refreshed with the status poll.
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
  // The URL hash wins over the remembered project: a bookmarked
  // link names the project it was copied from.
  const [storedProjectId, setStoredProjectId] = useState<
    string | undefined
  >(() => projectIdFromHash() ?? loadActiveProjectId());
  const storedProjectIdRef = useRef(storedProjectId);
  storedProjectIdRef.current = storedProjectId;
  // The side menu always starts collapsed and its open state is
  // deliberately not remembered (user decision, 2026-11-28):
  // toggling lasts for this view only, a reload starts collapsed.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [projectDialog, setProjectDialog] = useState<{
    editing?: PortalProject;
  } | null>(null);
  const projects = portalData.projects ?? [];
  const activeProject =
    projects.find((project) => project.id === storedProjectId) ??
    projects[0];
  // Plugin action surfaces (device / interface / service menus)
  // share one store; keep it configured with the mode and the
  // active project as they change.
  useEffect(() => {
    configurePluginActions({
      enabled: !demoMode,
      projectId: activeProject ? Number(activeProject.id) : null,
    });
  }, [demoMode, activeProject]);
  // Unread report count for the sidebar badge; refreshed with
  // a slow poll and whenever a notice arrives (below).
  const activeProjectIdForReports = activeProject?.id;
  useEffect(() => {
    if (demoMode || !activeProjectIdForReports) {
      setReportUnreadCount(0);
      return;
    }
    let cancelled = false;
    const loadUnread = async () => {
      try {
        const data = await fetchReports(
          Number(activeProjectIdForReports),
          apiBaseUrl,
        );
        if (!cancelled) setReportUnreadCount(data.unreadCount);
      } catch {
        // Keep the previous count on transient failures.
      }
    };
    void loadUnread();
    const timer = setInterval(() => void loadUnread(), 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [apiBaseUrl, demoMode, activeProjectIdForReports, notices]);
  // A project is one whole ouchi and shares nothing with the
  // others: every view below works on the active project's slice.
  const scopedData: PortalDataV2 = useMemo(() => {
    if (!activeProject) {
      return portalData;
    }
    return {
      ...portalData,
      networks: portalData.networks.filter(
        (item) => item.projectId === activeProject.id,
      ),
      devices: portalData.devices.filter(
        (item) => item.projectId === activeProject.id,
      ),
      interfaces: portalData.interfaces.filter(
        (item) => item.projectId === activeProject.id,
      ),
      relationNames: portalData.relationNames.filter(
        (item) => item.projectId === activeProject.id,
      ),
      relations: portalData.relations.filter(
        (item) => item.projectId === activeProject.id,
      ),
      services: portalData.services.filter(
        (item) => item.projectId === activeProject.id,
      ),
      settings: {
        domain: portalData.settings?.domain ?? "ouchi.local",
        title: activeProject.title,
        properties: activeProject.properties ?? {},
        // Deployment-wide status settings are not project-scoped:
        // they ride along so the common settings tab and the status
        // view see the live values under any active project.
        statusTimeoutSeconds: portalData.settings?.statusTimeoutSeconds,
      },
      projects: [activeProject],
    };
  }, [portalData, activeProject]);
  // Bubble maps for the boards: the tiered per-card judgement
  // needs the ledger structure (interface → network, and each
  // device's management interface) alongside the
  // volatile status snapshot.
  // display.* values live in the active project's instruction
  // layer; the declarations ride the plugin list.
  const displayContext: StatusDisplayContext = useMemo(
    () => ({
      instructionProperties:
        activeProject?.instructionProperties ?? {},
      plugins,
    }),
    [activeProject, plugins],
  );
  const statusLevels: StatusBubbleMaps = useMemo(() => {
    if (!statusResponse) {
      return { byDeviceNetwork: new Map(), byService: new Map() };
    }
    return statusBubbleMaps(
      statusResponse,
      statusBubbleStructure({
        interfaces: scopedData.interfaces.map((iface) => ({
          id: Number(iface.id),
          deviceId: Number(iface.deviceId),
          networkKey: iface.networkId ?? NO_NETWORK_KEY,
        })),
      }),
    );
  }, [statusResponse, scopedData]);
  const portalTitle =
    scopedData.settings?.title.trim() || DEFAULT_PORTAL_TITLE;
  // Every project deleted: the main pane goes blank (mock20) — the
  // side menu's add button is the only way forward.
  const noProjects =
    portalData.projects !== undefined &&
    projects.length === 0 &&
    Boolean(loadedData);

  const [viewMode, setViewMode] = useState<ViewMode>("icons");
  const [manageOpen, setManageOpen] = useState(false);
  const [memoOpen, setMemoOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [ipamOpen, setIpamOpen] = useState(false);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [reportsOpen, setReportsOpen] = useState(false);
  const [reportUnreadCount, setReportUnreadCount] = useState(0);
  const [initialReportId, setInitialReportId] = useState<
    number | undefined
  >(undefined);
  // Back to the portal top: leave any sub-view and scroll to the top.
  // Registered into goHomeRef so the app shell's brand header (always
  // visible, even while a sub-view replaces the board) can call it.
  const goHome = () => {
    setManageOpen(false);
    setMemoOpen(false);
    setStatusOpen(false);
    setIpamOpen(false);
    setLauncherOpen(false);
    setReportsOpen(false);
    pushViewHash("board", activeProject?.id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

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
            : launcherOpen
              ? "launcher"
              : "board";

  // Sidebar navigation: exactly one view is open at a time.
  // applyView only moves the view state; navigate also records the
  // view in the URL hash. The hashchange listener below uses
  // applyView so back / forward buttons don't push new entries.
  function applyView(view: PortalNavView) {
    setManageOpen(view === "manage");
    setMemoOpen(view === "memo");
    setStatusOpen(view === "status");
    setIpamOpen(view === "ipam");
    setLauncherOpen(view === "launcher");
    setReportsOpen(view === "reports");
    if (view === "manage") {
      setManageTab("networks");
    }
    setMessage(undefined);
  }

  function navigate(view: PortalNavView) {
    applyView(view);
    pushViewHash(view, activeProject?.id);
  }

  // Open the view (and project) named by the URL hash on first
  // load, and follow later hash changes (back / forward, manual
  // edits, bookmarks). The project half is applied by the caller
  // below through applyProject, declared with selectProject.
  useEffect(() => {
    const applyHash = () => {
      const parsed = parseViewHash(window.location.hash);
      if (!parsed) {
        return;
      }
      applyView(parsed.view);
      if (parsed.view === "manage" && parsed.tab) {
        setManageTab(parsed.tab);
      }
      if (
        parsed.projectId &&
        parsed.projectId !== storedProjectIdRef.current
      ) {
        applyProject(parsed.projectId);
      }
    };
    applyHash();
    window.addEventListener("hashchange", applyHash);
    return () => window.removeEventListener("hashchange", applyHash);
    // Mount-only: applyView / applyProject read stable state
    // setters and the project ref only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (goHomeRef) {
      goHomeRef.current = goHome;
    }
  });
  const [manageTab, setManageTab] = useState<ManageTab>("networks");
  const [manageSelection, setManageSelection] = useState<ManageSelection>();
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [relationDialog, setRelationDialog] = useState<{
    editingId?: string;
  } | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [message, setMessage] = useState<string>();
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | undefined>(
    initialSelectedDeviceId,
  );
  // Selection is unique across the board: a device or a service,
  // never both. Selecting one clears the other.
  const [selectedServiceId, setSelectedServiceId] = useState<
    string | undefined
  >(undefined);
  const [relationModes, setRelationModes] = useState<RelationDisplayModes>(
    loadRelationDisplayModes,
  );
  const [relationBuildMode, setRelationBuildMode] = useState(false);
  const [quickRelationLoad, setQuickRelationLoad] =
    useState<QuickRelationLoadRequest | null>(null);
  const [quickRelationPreview, setQuickRelationPreview] =
    useState<PortalRelation | null>(null);
  // Build mode draws every relation so lines can be clicked to load.
  // The system relation 「踏み台」 is not editable, so build mode
  // keeps its stored display mode instead of forcing it always.
  const effectiveRelationModes: RelationDisplayModes | undefined = useMemo(
    () =>
      relationBuildMode
        ? {
            ...Object.fromEntries(
              scopedData.relationNames.map((relationName) => [
                relationName.name,
                "always" as const,
              ]),
            ),
            [JUMP_RELATION_MODE_KEY]: relationDisplayMode(
              relationModes,
              JUMP_RELATION_MODE_KEY,
            ),
          }
        : relationModes,
    [relationBuildMode, relationModes, scopedData.relationNames],
  );
  const cycleRelationMode = (relationName: string) => {
    setRelationModes((previous) => {
      const next = {
        ...previous,
        [relationName]: nextRelationDisplayMode(
          relationDisplayMode(previous, relationName),
        ),
      };
      saveRelationDisplayModes(next);
      return next;
    });
  };
  const portalRef = useRef<HTMLElement>(null);
  // The canvas element is kept in state (via a callback ref) so the
  // connector hook re-measures when the board is remounted after a
  // view switch; a plain ref would never retrigger its effect.
  const [canvasElement, setCanvasElement] =
    useState<HTMLDivElement | null>(null);
  const [demoServiceNoticeOpen, setDemoServiceNoticeOpen] = useState(false);
  const [announcementTarget, setAnnouncementTarget] = useState<{
    kind: "device" | "service";
    id: string;
  } | null>(null);
  const {
    connectorHandlers,
    connectorTooltip,
    relationConnectors,
  } = usePortalConnectors({
    canvas: canvasElement,
    data: scopedData,
    layoutMode: viewMode,
    previewRelation: relationBuildMode ? quickRelationPreview : null,
    relationModes: effectiveRelationModes,
    selectedDeviceId,
    selectedServiceId,
  });

  useEffect(() => {
    if (!message) {
      return;
    }
    const timer = window.setTimeout(() => setMessage(undefined), 4500);
    return () => window.clearTimeout(timer);
  }, [message]);

  useEffect(() => {
    if (
      (!selectedDeviceId && !selectedServiceId) ||
      manageOpen ||
      typeof document === "undefined"
    ) {
      return;
    }

    const handleOutsidePointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !portalRef.current?.contains(event.target)
      ) {
        setSelectedDeviceId(undefined);
        setSelectedServiceId(undefined);
      }
    };

    document.addEventListener("pointerdown", handleOutsidePointerDown);
    return () => {
      document.removeEventListener("pointerdown", handleOutsidePointerDown);
    };
  }, [manageOpen, selectedDeviceId, selectedServiceId]);



  function openManagement() {
    navigate("manage");
  }

  // IPAM hands over to the 3-pane management screen: devices tab,
  // the interface selected (its device expanded by the pane).
  // The device hamburger menu's デバイスを編集: management screen,
  // devices tab, the device selected.
  function openManageDevice(deviceId: string) {
    setManageSelection({ kind: "device", id: deviceId });
    applyView("manage");
    setManageTab("devices");
    pushViewHash("manage", activeProject?.id, "devices");
  }

  // The service hamburger menu's サービスを編集: management screen,
  // devices tab, the service selected in the service tier.
  function openManageService(serviceId: string) {
    setManageSelection({ kind: "service", id: serviceId });
    applyView("manage");
    setManageTab("devices");
    pushViewHash("manage", activeProject?.id, "devices");
  }

  // The network hamburger menu's ネットワークを編集: management
  // screen, networks tab, the network selected.
  function openManageNetwork(networkId: string) {
    setManageSelection({ kind: "network", id: networkId });
    applyView("manage");
    setManageTab("networks");
    pushViewHash("manage", activeProject?.id, "networks");
  }

  // The announcement editor (2026-12-20): opened from the
  // device/service hamburger menus, never in demo / read-only.
  async function handleSaveAnnouncement(value: string) {
    if (!announcementTarget || isReadOnly) {
      return;
    }
    const announcement = value.trim() || null;
    try {
      if (announcementTarget.kind === "device") {
        const device = scopedData.devices.find(
          (item) => item.id === announcementTarget.id,
        );
        if (!device) return;
        await updateDevice(apiBaseUrl, device.id, {
          ...toDeviceInput(device),
          announcement,
        });
      } else {
        const service = scopedData.services.find(
          (item) => item.id === announcementTarget.id,
        );
        if (!service) return;
        await updateService(apiBaseUrl, service.id, {
          ...toServiceInput(service),
          announcement,
        });
      }
      setAnnouncementTarget(null);
      await reload();
    } catch (cause) {
      setMessage(
        cause instanceof Error
          ? cause.message
          : "アナウンスの保存に失敗しました",
      );
    }
  }

  const announcementDialog = announcementTarget && (
    <AnnouncementDialog
      initialValue={
        (announcementTarget.kind === "device"
          ? scopedData.devices.find(
              (item) => item.id === announcementTarget.id,
            )?.announcement
          : scopedData.services.find(
              (item) => item.id === announcementTarget.id,
            )?.announcement) ?? ""
      }
      onClose={() => setAnnouncementTarget(null)}
      onSave={handleSaveAnnouncement}
    />
  );
  const onEditDeviceAnnouncement = isReadOnly
    ? undefined
    : (deviceId: string) =>
        setAnnouncementTarget({ kind: "device", id: deviceId });
  const onEditServiceAnnouncement = isReadOnly
    ? undefined
    : (serviceId: string) =>
        setAnnouncementTarget({ kind: "service", id: serviceId });

  function openManageInterface(interfaceId: string) {
    setManageSelection({ kind: "interface", id: interfaceId });
    applyView("manage");
    setManageTab("devices");
    pushViewHash("manage", activeProject?.id, "devices");
  }

  // Register a free IPAM address immediately (same defaults and
  // naming as the 3-pane add buttons), then open the created
  // interface in the management screen. Failures reject so the
  // IPAM view can stay and show the reason.
  async function handleIpamRegister(
    choice: IpamRegisterChoice,
    ipText: string,
    networkId: string,
  ): Promise<void> {
    if (demoMode) {
      return;
    }
    try {
      let deviceId: string;
      let ownNames: string[];
      let ownCount: number;
      if (choice.mode === "new") {
        const hostname = uniqueName(
          "新しいデバイス",
          scopedData.devices.map((device) => device.name),
        );
        const created = (await createDevice(apiBaseUrl, {
          projectId: activeProject ? Number(activeProject.id) : undefined,
          hostname,
          category: "physical",
          meterEnabled: false,
        })) as { id: number };
        deviceId = String(created.id);
        ownNames = [];
        ownCount = 0;
      } else {
        deviceId = choice.deviceId;
        const own = scopedData.interfaces.filter(
          (iface) => iface.deviceId === deviceId,
        );
        ownNames = own.map((iface) => iface.name);
        ownCount = own.length;
      }
      const createdInterface = (await createInterface(apiBaseUrl, {
        projectId: activeProject ? Number(activeProject.id) : undefined,
        deviceId: Number(deviceId),
        name: uniqueName(`eth${ownCount}`, ownNames, true),
        networkId: Number(networkId),
        ip: ipText,
      })) as { id: number };
      await reload();
      openManageInterface(String(createdInterface.id));
    } catch (cause) {
      if (cause instanceof PortalApiError && cause.issues.length > 0) {
        throw new Error(
          cause.issues.map((issue) => issue.message).join(" / "),
        );
      }
      throw cause instanceof Error
        ? cause
        : new Error("登録に失敗しました");
    }
  }

  // Switching projects switches the whole ouchi: the selection
  // and message reset. applyProject is the state-only half (used
  // by the hash listener); selectProject also records the project
  // in the URL.
  function applyProject(id: string) {
    setStoredProjectId(id);
    saveActiveProjectId(id);
    setSelectedDeviceId(undefined);
    setSelectedServiceId(undefined);
    setMessage(undefined);
  }

  function selectProject(id: string) {
    applyProject(id);
    pushViewHash(activeView, id);
  }

  function requestDeleteProject(project: PortalProject) {
    setMessage(undefined);
    setConfirm({ type: "delete", kind: "project", id: project.id });
  }

  function handleProjectDeleted(id: string) {
    if (id !== activeProject?.id) {
      return;
    }
    // The active ouchi is gone: fall back to the first remaining
    // project (or to the empty state when none are left).
    setStoredProjectId(undefined);
    clearActiveProjectId();
    replaceViewHash(activeView);
    setSelectedDeviceId(undefined);
    setSelectedServiceId(undefined);
  }

  function toggleSidebar() {
    setSidebarCollapsed((current) => !current);
  }

  async function handleSaveProject(
    input: PortalProjectInput,
  ): Promise<boolean> {
    if (demoMode) {
      return false;
    }
    try {
      if (projectDialog?.editing) {
        await updateProject(apiBaseUrl, projectDialog.editing.id, input);
        setMessage("プロジェクトを保存しました。");
      } else {
        const created = await createProject(apiBaseUrl, input);
        setStoredProjectId(String(created.id));
        saveActiveProjectId(String(created.id));
        replaceViewHash(activeView, String(created.id));
        setMessage("プロジェクトを追加しました。");
      }
      await reload();
      return true;
    } catch (cause) {
      if (cause instanceof PortalApiError && cause.issues.length > 0) {
        setMessage(cause.issues.map((issue) => issue.message).join(" / "));
      } else {
        setMessage(
          cause instanceof Error ? cause.message : "API操作に失敗しました",
        );
      }
      return false;
    }
  }






  function entityName(
    kind: EntityKind | "interface" | "relation" | "relationName" | "project",
    id: string,
  ) {
    if (kind === "project") {
      return projects.find((item) => item.id === id)?.name ?? "";
    }
    if (kind === "network") {
      return portalData.networks.find((item) => item.id === id)?.name ?? "";
    }
    if (kind === "device") {
      return portalData.devices.find((item) => item.id === id)?.name ?? "";
    }
    if (kind === "relation") {
      const relation = portalData.relations.find((item) => item.id === id);
      if (!relation) {
        return "";
      }
      const endpointName = (
        deviceId: string | null,
        serviceId: string | null,
      ) =>
        portalData.devices.find((device) => device.id === deviceId)
          ?.name ??
        portalData.services.find((service) => service.id === serviceId)
          ?.petname ??
        "";
      const from = endpointName(
        relation.fromDeviceId,
        relation.fromServiceId,
      );
      const to = endpointName(relation.toDeviceId, relation.toServiceId);
      return `${from} → ${to}（${relation.relationName}）`;
    }
    if (kind === "relationName") {
      return (
        portalData.relationNames.find((item) => item.id === id)?.name ?? ""
      );
    }
    const service = portalData.services.find((item) => item.id === id);
    return service ? serviceName(service) : "";
  }
  /** Dependents that block deletion; nothing cascades. */
  function deleteBlockers(
    kind: EntityKind | "interface" | "relation" | "relationName" | "project",
    id: string,
  ): string[] {
    const relationsTouching = (
      interfaceIds: Set<string>,
      serviceIds: Set<string>,
    ) =>
      portalData.relations.filter(
        (r) =>
          (r.fromInterfaceId && interfaceIds.has(r.fromInterfaceId)) ||
          (r.toInterfaceId && interfaceIds.has(r.toInterfaceId)) ||
          (r.fromServiceId && serviceIds.has(r.fromServiceId)) ||
          (r.toServiceId && serviceIds.has(r.toServiceId)),
      ).length;
    const parts: string[] = [];
    if (kind === "device") {
      const ifaces = portalData.interfaces.filter(
        (iface) => iface.deviceId === id,
      );
      const services = portalData.services.filter(
        (service) => service.deviceId === id,
      );
      const relations = relationsTouching(
        new Set(ifaces.map((iface) => iface.id)),
        new Set(services.map((service) => service.id)),
      );
      if (ifaces.length) parts.push(`I/F ${ifaces.length}`);
      if (services.length) parts.push(`サービス ${services.length}`);
      if (relations) parts.push(`関係 ${relations}`);
    } else if (kind === "service") {
      const relations = relationsTouching(new Set(), new Set([id]));
      if (relations) parts.push(`関係 ${relations}`);
    } else if (kind === "interface") {
      const services = portalData.services.filter(
        (service) => service.interfaceId === id,
      ).length;
      const relations = relationsTouching(new Set([id]), new Set());
      if (services) parts.push(`サービス ${services}`);
      if (relations) parts.push(`関係 ${relations}`);
    } else if (kind === "network") {
      const ifaces = portalData.interfaces.filter(
        (iface) => iface.networkId === id,
      ).length;
      if (ifaces) parts.push(`I/F ${ifaces}`);
    } else if (kind === "relationName") {
      const relations = portalData.relations.filter(
        (r) => r.relationNameId === id,
      ).length;
      if (relations) parts.push(`関係 ${relations}`);
    }
    return parts;
  }
  function deleteConfirmationDescription(
    kind: EntityKind | "interface" | "relation" | "relationName" | "project",
    id: string,
  ) {
    const target = `「${entityName(kind, id)}」を削除します。`;
    if (kind === "project") {
      return `${target}中のネットワーク・デバイス・サービス・関係もすべて削除されます。この操作は元に戻せません。`;
    }
    const blockers = deleteBlockers(kind, id);
    if (blockers.length > 0) {
      return `${blockers.join("・")} が紐づくため削除できません。先にそちらを削除してください。`;
    }
    return `${target}この操作は元に戻せません。`;
  }
  const {
    handleDelete,
    handleExportLedger,
    handleImportLedger,
    handleSavePortalTitle,
    handleSaveStatusTimeout,
    handleSave,
    handleSaveRelation,
    handleRenumberDisplayOrder,
    handleSaveMemoProperties,
    handleSaveRelationName,
  } = usePortalActions({
    apiBaseUrl,
    demoMode,
    yamlUrl,
    portalData,
    activeProject: activeProject
      ? { id: activeProject.id, name: activeProject.name }
      : undefined,
    onProjectDeleted: handleProjectDeleted,
    reload,
    confirm,
    selectedDeviceId,
    selectedServiceId,
    setMessage,
    setConfirm,
    setDialog,
    setRelationDialog,
    setSelectedDeviceId,
    setSelectedServiceId,
  });


  function toggleSelection(deviceId: string) {
    setSelectedDeviceId((current) =>
      current === deviceId ? undefined : deviceId,
    );
    setSelectedServiceId(undefined);
  }

  function selectService(serviceId: string) {
    setSelectedServiceId((current) =>
      current === serviceId ? undefined : serviceId,
    );
    setSelectedDeviceId(undefined);
  }


  const vmCount = scopedData.devices.filter(
    (device) => device.category === "vm",
  ).length;
  const screenReaderSummary = `${scopedData.networks.length}ネットワーク、${scopedData.devices.length}デバイス（VM ${vmCount}）、${scopedData.interfaces.length}インターフェース、${scopedData.relations.length}関係、${scopedData.services.length}サービス`;
  const dialogs = (
    <>
      <NoticeSnackbars
        notices={notices}
        onDismiss={dismissNotice}
        onOpenReport={(notice) => {
          if (
            notice.projectId !== undefined &&
            String(notice.projectId) !== activeProject?.id
          ) {
            applyProject(String(notice.projectId));
          }
          setInitialReportId(notice.reportId);
          applyView("reports");
          pushViewHash(
            "reports",
            notice.projectId !== undefined
              ? String(notice.projectId)
              : activeProject?.id,
          );
        }}
      />
      {canOpenManage && dialog && (
        <EntityDialog
          data={scopedData}
          editingId={dialog.editingId}
          kind={dialog.kind}
          onClose={() => setDialog(null)}
          onSave={handleSave}
          saveDisabled={demoMode}
        />
      )}

      {canOpenManage && relationDialog && (
        <RelationDialog
          data={scopedData}
          editing={
            relationDialog.editingId
              ? scopedData.relations.find(
                  (relation) => relation.id === relationDialog.editingId,
                )
              : undefined
          }
          onClose={() => setRelationDialog(null)}
          onSave={handleSaveRelation}
          saveDisabled={demoMode}
        />
      )}

      {canOpenManage && confirm?.type === "delete" && (
        <ConfirmDialog
          confirmDisabled={
            demoMode ||
            deleteBlockers(confirm.kind, confirm.id).length > 0
          }
          description={deleteConfirmationDescription(
            confirm.kind,
            confirm.id,
          )}
          onCancel={() => setConfirm(null)}
          onConfirm={handleDelete}
          title={`${deleteKindLabel(confirm.kind)}を削除しますか？`}
        />
      )}
    </>
  );

  // The sidebar (view navigation + project switching) stays visible
  // in every view, so it is built once and shared by all branches.
  // With an explicitly empty project list there is nothing to open
  // yet, so the nav offers only the board; data without a project
  // list at all keeps the full nav.
  const navEnabled =
    canOpenManage &&
    (portalData.projects === undefined || projects.length > 0);
  const sidebar = (
    <ProjectSidebar
      actionsDisabled={demoMode}
      activeProjectId={activeProject?.id}
      activeView={activeView}
      collapsed={sidebarCollapsed}
      navEnabled={navEnabled}
      onAdd={() => setProjectDialog({})}
      onDelete={requestDeleteProject}
      onEdit={(project) => setProjectDialog({ editing: project })}
      onNavigate={navigate}
      reportUnreadCount={reportUnreadCount}
      onSelect={selectProject}
      onToggleCollapsed={toggleSidebar}
      projects={projects}
    />
  );

  const projectOverlays = (
    <>
      <PluginActionDialogHost />
      {announcementDialog}
      {projectDialog && (
        <ProjectDialog
          editing={projectDialog.editing}
          onClose={() => setProjectDialog(null)}
          onSave={handleSaveProject}
          projects={projects}
          saveDisabled={demoMode}
        />
      )}
    </>
  );

  if (canOpenManage && memoOpen) {
    return (
      <>
        <section
          aria-label={`${portalTitle || "ouchi.local"} ポータル`}
          className={`ouchi-portal${className ? ` ${className}` : ""}`}
        >
        <div className="ouchi-portal-body">
          {sidebar}
          <MemoView
            data={scopedData}
            onSaveMemo={handleSaveMemoProperties}
            saveDisabled={demoMode}
          />
        </div>
        </section>
        {dialogs}
        {projectOverlays}
      </>
    );
  }

  if (canOpenManage && statusOpen) {
    return (
      <>
        <section
          aria-label={`${portalTitle || "ouchi.local"} ポータル`}
          className={`ouchi-portal${className ? ` ${className}` : ""}`}
        >
        <div className="ouchi-portal-body">
          {sidebar}
          <StatusView
            data={scopedData}
            display={displayContext}
            onEditDevice={openManageDevice}
            onEditDeviceAnnouncement={onEditDeviceAnnouncement}
            status={statusResponse}
          />
        </div>
        </section>
        {dialogs}
        {projectOverlays}
      </>
    );
  }

  if (canOpenManage && reportsOpen) {
    return (
      <>
        <section
          aria-label={`${portalTitle || "ouchi.local"} ポータル`}
          className={`ouchi-portal${className ? ` ${className}` : ""}`}
        >
        <div className="ouchi-portal-body">
          {sidebar}
          <ReportView
            apiBaseUrl={apiBaseUrl}
            disabled={demoMode}
            initialReportId={initialReportId}
            onUnreadCountChange={setReportUnreadCount}
            projectId={activeProject ? Number(activeProject.id) : null}
          />
        </div>
        </section>
        {dialogs}
        {projectOverlays}
      </>
    );
  }

  if (canOpenManage && ipamOpen) {
    return (
      <>
        <section
          aria-label={`${portalTitle || "ouchi.local"} ポータル`}
          className={`ouchi-portal${className ? ` ${className}` : ""}`}
        >
        <div className="ouchi-portal-body">
          {sidebar}
          <IpamView
            data={scopedData}
            onOpenInterface={(_deviceId, interfaceId) =>
              openManageInterface(interfaceId)
            }
            onRegisterIp={handleIpamRegister}
            saveDisabled={demoMode}
            fetchActiveIps={
              demoMode
                ? undefined
                : (networkId) =>
                    fetchActiveIps(apiBaseUrl, Number(networkId))
            }
            fetchActiveMacs={
              demoMode
                ? undefined
                : (networkId) =>
                    fetchActiveMacs(apiBaseUrl, Number(networkId))
            }
          />
        </div>
        </section>
        {dialogs}
        {projectOverlays}
      </>
    );
  }

  if (canOpenManage && launcherOpen) {
    return (
      <>
        <section
          aria-label={`${portalTitle || "ouchi.local"} ポータル`}
          className={`ouchi-portal${className ? ` ${className}` : ""}`}
        >
        <div className="ouchi-portal-body">
          {sidebar}
          <LauncherView
            allowRemoteIcons={!isReadOnly}
            data={scopedData}
            demoMode={isReadOnly}
            onDemoServiceClick={() => setDemoServiceNoticeOpen(true)}
            onEditService={canOpenManage ? openManageService : undefined}
            onEditServiceAnnouncement={onEditServiceAnnouncement}
          />
        </div>
        </section>
        {isReadOnly && demoServiceNoticeOpen && (
          <DemoServiceLinkDialog
            onClose={() => setDemoServiceNoticeOpen(false)}
          />
        )}
        {projectOverlays}
      </>
    );
  }

  if (canOpenManage && manageOpen) {
    return (
      <>
        <section
          aria-label={`${portalTitle || "ouchi.local"} ポータル`}
          className={`ouchi-portal${className ? ` ${className}` : ""}`}
        >
        <div className="ouchi-portal-body">
          {sidebar}
          <ManageView
          externalSelection={manageSelection}
          activeProjectId={activeProject ? Number(activeProject.id) : null}
          apiBaseUrl={apiBaseUrl}
          onReloadData={async () => {
            await reload();
          }}
          activeTab={manageTab}
          data={scopedData}
          message={message}
          onRenumberDisplayOrder={handleRenumberDisplayOrder}
          onExportLedger={handleExportLedger}
          onImportLedger={handleImportLedger}
          onSavePortalTitle={handleSavePortalTitle}
          onSaveStatusTimeout={handleSaveStatusTimeout}
          savingDisabled={demoMode}
          onTabChange={(tab) => {
            setManageTab(tab);
            setMessage(undefined);
            replaceViewHash("manage", activeProject?.id, tab);
          }}
          portalTitle={portalTitle}
          warning={seedWarning ?? apiError}
          />
        </div>
        </section>
        {dialogs}
        {projectOverlays}
      </>
    );
  }

  return (
    <section
      aria-label={`${portalTitle || "ouchi.local"} ポータル`}
      className={`ouchi-portal${className ? ` ${className}` : ""}`}
      onClick={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest(
            ".ouchi-node-card, .ouchi-list-node, .ouchi-project-sidebar",
          )
        ) {
          return;
        }
        setSelectedDeviceId(undefined);
        setSelectedServiceId(undefined);
      }}
      ref={portalRef}
    >
      <div className="ouchi-portal-body">
        {sidebar}
        <div className="ouchi-portal-main">
      {noProjects ? (
        <div className="ouchi-project-empty">
          プロジェクトを追加してください
        </div>
      ) : (
        <>
      <header
        className={`ouchi-portal-header${
          showTitle || portalTitle ? "" : " ouchi-portal-header--actions-only"
        }`}
      >
        {showTitle ? (
          <div className="ouchi-title-block">
            <button
              aria-label="トップへ戻る"
              className="ouchi-home-mark"
              onClick={goHome}
              type="button"
            >
              家
            </button>
            <div>
              <h2>
                <button
                  className="ouchi-brand-text"
                  onClick={goHome}
                  type="button"
                >
                  ouchi.local
                </button>
              </h2>
              <p className="ouchi-summary">
                ポータル — おうちのサービスは、ここから全部入る
              </p>
              <span className="ouchi-visually-hidden">
                {screenReaderSummary}
              </span>
            </div>
          </div>
        ) : portalTitle ? (
          <div className="ouchi-user-title">
            <span className="ouchi-visually-hidden">
              {screenReaderSummary}
            </span>
            <h2>{portalTitle}</h2>
          </div>
        ) : (
          <span className="ouchi-visually-hidden">
            {screenReaderSummary}
          </span>
        )}

        <div className="ouchi-header-actions">
          <div
            aria-label="表示形式"
            className="ouchi-segmented"
            role="group"
          >
            <button
              aria-pressed={viewMode === "icons"}
              className={viewMode === "icons" ? "is-active" : ""}
              onClick={() => setViewMode("icons")}
              type="button"
            >
              <GridIcon size={18} />
              アイコン表示
            </button>
            <button
              aria-pressed={viewMode === "list"}
              className={viewMode === "list" ? "is-active" : ""}
              onClick={() => setViewMode("list")}
              type="button"
            >
              <ListIcon size={18} />
              リスト表示
            </button>
          </div>
          {!isReadOnly && (
            <MapMenuButton
              onAddRelation={() => setRelationBuildMode(true)}
              relationBuildActive={relationBuildMode}
            />
          )}
          {isReadOnly && !demoMode && (
            <span className="ouchi-readonly-note">表示専用デモ</span>
          )}
        </div>
      </header>

      {!relationBuildMode && (
        <RelationFilterBar
          modes={relationModes}
          onCycle={cycleRelationMode}
          relationNames={scopedData.relationNames}
          showJumpRelation={hasJumpRelation(scopedData)}
        />
      )}
      {relationBuildMode && !isReadOnly && (
        <QuickRelationBuilder
          data={scopedData}
          disabled={demoMode}
          loadRequest={quickRelationLoad}
          onClose={() => setRelationBuildMode(false)}
          onDeleteRequest={(relationId) =>
            setConfirm({ type: "delete", kind: "relation", id: relationId })
          }
          onPreviewChange={setQuickRelationPreview}
          onSave={handleSaveRelation}
        />
      )}

      <div className="ouchi-canvas" ref={setCanvasElement}>
        <PortalConnectorLayer
          connectors={relationConnectors}
          handlers={{
            ...connectorHandlers,
            onClick: relationBuildMode
              ? (connector) => {
                  if (connector.relationId) {
                    setQuickRelationLoad({
                      relationId: connector.relationId,
                      nonce: Date.now(),
                    });
                  }
                }
              : undefined,
          }}
          tooltip={connectorTooltip}
        />
        {loading && !loadedData ? (
          <div className="ouchi-global-empty" role="status">
            <strong>台帳を読み込んでいます</strong>
            <p>
              {yamlUrl
                ? "同梱されたサンプルYAMLを読み込んでいます。"
                : "SQLite台帳へ API で接続しています。"}
            </p>
          </div>
        ) : apiError && !loadedData ? (
          <div className="ouchi-global-empty" role="alert">
            <strong>
              {yamlUrl ? "YAMLを読み込めません" : "APIへ接続できません"}
            </strong>
            <p>{apiError}</p>
            <button
              className="ouchi-primary-button"
              onClick={() => void reload()}
              type="button"
            >
              再読み込み
            </button>
          </div>
        ) : scopedData.networks.length === 0 ? (
          <WelcomeTutorial
            onAddNetwork={() => {
              setManageTab("networks");
              openManagement();
            }}
          />
        ) : viewMode === "icons" ? (
          <IconBoard
            data={scopedData}
            deviceStatusInfo={statusLevels.byDeviceNetwork}
            relationModes={effectiveRelationModes}
            demoMode={isReadOnly}
            allowRemoteIcons={!isReadOnly}
            iconBaseUrl={apiBaseUrl}
            onDemoServiceClick={() => setDemoServiceNoticeOpen(true)}
            onEditDevice={canOpenManage ? openManageDevice : undefined}
            onEditDeviceAnnouncement={onEditDeviceAnnouncement}
            onEditNetwork={!isReadOnly ? openManageNetwork : undefined}
            onEditService={canOpenManage ? openManageService : undefined}
            onEditServiceAnnouncement={onEditServiceAnnouncement}
            onSelect={toggleSelection}
            onSelectService={selectService}
            selectedDeviceId={selectedDeviceId}
            selectedServiceId={selectedServiceId}
            serviceStatusInfo={statusLevels.byService}
          />
        ) : (
          <ListBoard
            data={scopedData}
            deviceStatusInfo={statusLevels.byDeviceNetwork}
            relationModes={effectiveRelationModes}
            demoMode={isReadOnly}
            onDemoServiceClick={() => setDemoServiceNoticeOpen(true)}
            onEditNetwork={!isReadOnly ? openManageNetwork : undefined}
            onSelect={toggleSelection}
            onSelectService={selectService}
            selectedDeviceId={selectedDeviceId}
            selectedServiceId={selectedServiceId}
          />
        )}
      </div>
        </>
      )}
        </div>
      </div>

      {dialogs}

      {projectOverlays}

      {isReadOnly && demoServiceNoticeOpen && (
        <DemoServiceLinkDialog
          onClose={() => setDemoServiceNoticeOpen(false)}
        />
      )}

    </section>
  );
}
