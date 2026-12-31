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
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { DemoServiceLinkDialog } from "./DemoServiceLinkDialog";
import { ExploreView } from "./ExploreView";
import { IpamView } from "./IpamView";
import { LauncherView } from "./LauncherView";
import { ManageView } from "./ManageView";
import { ProjectSidebar } from "./ProjectSidebar";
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
  fetchDiscovery,
  requestInitialSetup,
  updateProject,
} from "./apiClient";
import { uniqueName } from "./manage3/manageSelection";
import type { IpamRegisterChoice } from "./IpamRegisterDialog";
import { MemoView } from "./MemoView";
import { StatusView } from "./StatusView";
import { ReportView } from "./ReportView";
import { usePortalConnectors } from "./PortalConnectorLayer";
import {
  loadRelationDisplayModes,
  nextRelationDisplayMode,
  relationDisplayMode,
  saveRelationDisplayModes,
  type RelationDisplayModes,
} from "./relationDisplay";
import { JUMP_RELATION_MODE_KEY } from "./systemRelations";
import type { QuickRelationLoadRequest } from "./QuickRelationBuilder";
import { pushViewHash, replaceViewHash, projectIdFromHash } from "./portalHash";
import {
  type OuchiPortalProps,
  type PortalProject,
  type PortalProjectInput,
  type PortalRelation,
} from "./types";
import { usePortalData } from "./usePortalData";
import { useNotices } from "./NoticeSnackbars";
import { useLocalSnackbars } from "./Snackbars";
import { configurePluginActions } from "./PluginActionMenu";
import {
  usePortalActions,
  type ConfirmState,
  type DialogState,
} from "./usePortalActions";
import {
  DEFAULT_PORTAL_TITLE,
  validatePortalData,
} from "./validation";
import {
  EMPTY_DATA,
  scopePortalData,
  statusDisplayContext,
  statusLevelsFor,
} from "./portalScope";
import {
  useDiscoveryPolling,
  useReportUnreadCount,
  useStatusPolling,
  useTipsPolling,
} from "./useVolatilePolling";
import { PortalDialogs, PortalOverlays } from "./PortalDialogs";
import { openTerminalWindow } from "./terminal/TerminalWindow";
import { PortalSubviewShell } from "./PortalShell";
import { PortalTips } from "./PortalTips";
import { PortalBoardMain, type BoardViewMode } from "./PortalBoardMain";
import { usePortalNavigation } from "./usePortalNavigation";
import { useAnnouncement } from "./useAnnouncement";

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
  // Volatile status bubbles and the plugin list (polling lives
  // in useVolatilePolling).
  const { statusResponse, plugins } = useStatusPolling(
    apiBaseUrl,
    demoMode,
  );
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
  const activeProjectId = activeProject?.id;
  // Unread report count for the sidebar badge; refreshed with
  // a slow poll and whenever a notice arrives.
  const { reportUnreadCount, setReportUnreadCount } =
    useReportUnreadCount({
      apiBaseUrl,
      demoMode,
      notices,
      projectId: activeProjectId,
    });
  // Volatile discovery fragments for the 探索 view; same slow
  // poll shape as the report count.
  const { discovery, setDiscovery } = useDiscoveryPolling({
    apiBaseUrl,
    demoMode,
    projectId: activeProjectId,
  });
  // Volatile Tips for the selected device; same poll shape.
  const tips = useTipsPolling({
    apiBaseUrl,
    demoMode,
    projectId: activeProjectId,
  });
  const [statusSelectedDeviceId, setStatusSelectedDeviceId] = useState<
    string | null
  >(null);
  // Device card to focus when the status view opens from the
  // map menu's ステータスを見る (2026-12-27).
  const [statusFocusDeviceId, setStatusFocusDeviceId] = useState<
    string | null
  >(null);
  // Interface address to focus when the explore view opens
  // from IPAM's 台帳に登録 jump.
  const [exploreFocusIp, setExploreFocusIp] = useState<string | null>(
    null,
  );
  // A project is one whole ouchi and shares nothing with the
  // others: every view below works on the active project's
  // slice (derivation lives in portalScope).
  const scopedData = useMemo(
    () => scopePortalData(portalData, activeProject),
    [portalData, activeProject],
  );
  const displayContext = useMemo(
    () => statusDisplayContext(activeProject, plugins),
    [activeProject, plugins],
  );
  const statusLevels = useMemo(
    () => statusLevelsFor(statusResponse, scopedData),
    [statusResponse, scopedData],
  );
  const portalTitle =
    scopedData.settings?.title.trim() || DEFAULT_PORTAL_TITLE;
  // Every project deleted: the main pane goes blank (mock20) — the
  // side menu's add button is the only way forward.
  const noProjects =
    portalData.projects !== undefined &&
    projects.length === 0 &&
    Boolean(loadedData);

  const [viewMode, setViewMode] = useState<BoardViewMode>("icons");
  // Local notices (save outcomes, errors with a jump button)
  // share the snackbar construction with plugin notices.
  const {
    items: localNotices,
    notify,
    dismiss: dismissLocalNotice,
    clear: clearLocalNotices,
  } = useLocalSnackbars();
  const [initialReportId, setInitialReportId] = useState<
    number | undefined
  >(undefined);
  // View navigation (one view at a time, hash sync, cross-view
  // jumps) lives in usePortalNavigation.
  const {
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
  } = usePortalNavigation({
    activeProjectId,
    goHomeRef,
    onHashProject: (projectId) => {
      if (projectId !== storedProjectIdRef.current) {
        applyProject(projectId);
      }
    },
    clearLocalNotices,
    setExploreFocusIp,
    setStatusFocusDeviceId,
  });

  // Initial setup generates the ledger entries asynchronously in
  // pochi, so after starting it the board polls the ledger until
  // a network appears in that project (then the tutorial gives
  // way to the map). The poll stops on success, after a minute,
  // and whenever the user leaves the board or switches project;
  // the outcome itself is reported to the report inbox either way.
  const [initialSetupPollProjectId, setInitialSetupPollProjectId] =
    useState<string | null>(null);
  useEffect(() => {
    if (!initialSetupPollProjectId) {
      return;
    }
    if (
      activeView !== "board" ||
      activeProject?.id !== initialSetupPollProjectId
    ) {
      setInitialSetupPollProjectId(null);
      return;
    }
    let cancelled = false;
    let attempts = 0;
    let inFlight = false;
    const timer = setInterval(() => {
      if (inFlight) {
        return;
      }
      attempts += 1;
      if (attempts > 60) {
        clearInterval(timer);
        setInitialSetupPollProjectId(null);
        return;
      }
      inFlight = true;
      void reload()
        .then((next) => {
          if (
            !cancelled &&
            next?.networks.some(
              (network) =>
                network.projectId === initialSetupPollProjectId,
            )
          ) {
            clearInterval(timer);
            setInitialSetupPollProjectId(null);
          }
        })
        .finally(() => {
          inFlight = false;
        });
    }, 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    initialSetupPollProjectId,
    activeView,
    activeProject?.id,
    reload,
  ]);

  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [relationDialog, setRelationDialog] = useState<{
    editingId?: string;
  } | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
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
  const {
    announcementDialog,
    onEditDeviceAnnouncement,
    onEditServiceAnnouncement,
  } = useAnnouncement({
    apiBaseUrl,
    isReadOnly,
    reload,
    scopedData,
    notify,
  });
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

  // Initial setup (2026-12-23): the tutorial button sends the
  // outward hostname/port this browser opened the portal on;
  // pochi draws the host ouchi runs on into the active project
  // and reports the outcome to the report inbox.
  async function handleInitialSetup() {
    if (!activeProject || isReadOnly) {
      return;
    }
    const hostname = window.location.hostname;
    const port =
      window.location.port !== ""
        ? Number(window.location.port)
        : window.location.protocol === "https:"
          ? 443
          : 80;
    try {
      await requestInitialSetup(
        Number(activeProject.id),
        hostname,
        port,
        apiBaseUrl,
      );
      setInitialSetupPollProjectId(activeProject.id);
      notify({
        message:
          "初期セットアップを開始しました。結果はレポートでお知らせします。",
      });
    } catch (cause) {
      notify({
        level: "error",
        message:
          cause instanceof Error
            ? cause.message
            : "初期セットアップを開始できませんでした",
      });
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
    clearLocalNotices();
  }

  function selectProject(id: string) {
    applyProject(id);
    pushViewHash(activeView, id);
  }

  function requestDeleteProject(project: PortalProject) {
    clearLocalNotices();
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
        notify({ message: "プロジェクトを保存しました。" });
      } else {
        const created = await createProject(apiBaseUrl, input);
        setStoredProjectId(String(created.id));
        saveActiveProjectId(String(created.id));
        replaceViewHash(activeView, String(created.id));
        notify({ message: "プロジェクトを追加しました。" });
      }
      await reload();
      return true;
    } catch (cause) {
      if (cause instanceof PortalApiError && cause.issues.length > 0) {
        notify({
          level: "error",
          message: cause.issues.map((issue) => issue.message).join(" / "),
        });
      } else {
        notify({
          level: "error",
          message:
            cause instanceof Error ? cause.message : "API操作に失敗しました",
        });
      }
      return false;
    }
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
    notify,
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
  const tipsPopupFor = (deviceId: string | null | undefined) => (
    <PortalTips
      apiBaseUrl={apiBaseUrl}
      canOpenManage={canOpenManage}
      demoMode={demoMode}
      deviceId={deviceId}
      onOpenDevice={openManageDevice}
      plugins={plugins}
      projectId={activeProject ? Number(activeProject.id) : null}
      scopedData={scopedData}
      tips={tips}
    />
  );

  const dialogs = (
    <PortalDialogs
      canOpenManage={canOpenManage}
      confirm={confirm}
      demoMode={demoMode}
      dialog={dialog}
      localNotices={localNotices}
      notices={notices}
      onCloseConfirm={() => setConfirm(null)}
      onCloseDialog={() => setDialog(null)}
      onCloseRelationDialog={() => setRelationDialog(null)}
      onConfirmDelete={handleDelete}
      onDismissLocalNotice={dismissLocalNotice}
      onDismissNotice={dismissNotice}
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
      onSaveEntity={handleSave}
      onSaveRelation={handleSaveRelation}
      portalData={portalData}
      projects={projects}
      relationDialog={relationDialog}
      scopedData={scopedData}
    />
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
      onOpenTerminal={
        demoMode ? undefined : () => openTerminalWindow({ global: true })
      }
      reportUnreadCount={reportUnreadCount}
      onSelect={selectProject}
      onToggleCollapsed={toggleSidebar}
      projects={projects}
    />
  );

  const projectOverlays = (
    <PortalOverlays
      announcementDialog={announcementDialog}
      demoMode={demoMode}
      onCloseProjectDialog={() => setProjectDialog(null)}
      onSaveProject={handleSaveProject}
      projectDialog={projectDialog}
      projects={projects}
    />
  );

  // Every sub-view shares the same frame (sidebar + view +
  // dialog layers); PortalSubviewShell owns that shape.
  const subview = (
    view: ReactNode,
    options?: { after?: ReactNode; withDialogs?: boolean },
  ) => (
    <PortalSubviewShell
      after={options?.after}
      className={className}
      dialogs={options?.withDialogs === false ? undefined : dialogs}
      overlays={projectOverlays}
      portalTitle={portalTitle}
      sidebar={sidebar}
    >
      {view}
    </PortalSubviewShell>
  );

  if (canOpenManage && memoOpen) {
    return subview(
      <MemoView
        data={scopedData}
        onSaveMemo={handleSaveMemoProperties}
        saveDisabled={demoMode}
      />,
    );
  }

  if (canOpenManage && statusOpen) {
    return subview(
      <StatusView
        data={scopedData}
        display={displayContext}
        focusDeviceId={statusFocusDeviceId}
        onDetailDeviceChange={setStatusSelectedDeviceId}
        onEditDevice={openManageDevice}
        onEditDeviceAnnouncement={onEditDeviceAnnouncement}
        status={statusResponse}
      />,
      { after: tipsPopupFor(statusSelectedDeviceId) },
    );
  }

  if (canOpenManage && reportsOpen) {
    return subview(
      <ReportView
        apiBaseUrl={apiBaseUrl}
        disabled={demoMode}
        initialReportId={initialReportId}
        onUnreadCountChange={setReportUnreadCount}
        projectId={activeProject ? Number(activeProject.id) : null}
      />,
    );
  }

  if (canOpenManage && exploreOpen) {
    return subview(
      <ExploreView
        apiBaseUrl={apiBaseUrl}
        data={scopedData}
        disabled={demoMode}
        discovery={discovery}
        focusIp={exploreFocusIp}
        onRegistered={async () => {
          await reload();
          if (activeProject) {
            try {
              setDiscovery(
                await fetchDiscovery(
                  apiBaseUrl,
                  Number(activeProject.id),
                ),
              );
            } catch {
              // The poll refreshes it shortly anyway.
            }
          }
        }}
        onOpenInterface={demoMode ? undefined : openManageInterface}
        onOpenNetwork={demoMode ? undefined : openManageNetwork}
        onOpenService={demoMode ? undefined : openManageService}
        projectId={activeProject ? Number(activeProject.id) : null}
      />,
    );
  }

  if (canOpenManage && ipamOpen) {
    return subview(
      <IpamView
        data={scopedData}
        onOpenInterface={(_deviceId, interfaceId) =>
          openManageInterface(interfaceId)
        }
        onRegisterIp={handleIpamRegister}
        saveDisabled={demoMode}
        discovery={demoMode ? null : discovery}
        onOpenExplore={demoMode ? undefined : openExplore}
      />,
    );
  }

  if (canOpenManage && launcherOpen) {
    return subview(
      <LauncherView
        allowRemoteIcons={!isReadOnly}
        data={scopedData}
        demoMode={isReadOnly}
        onDemoServiceClick={() => setDemoServiceNoticeOpen(true)}
        onEditService={canOpenManage ? openManageService : undefined}
        onEditServiceAnnouncement={onEditServiceAnnouncement}
      />,
      {
        after: isReadOnly && demoServiceNoticeOpen && (
          <DemoServiceLinkDialog
            onClose={() => setDemoServiceNoticeOpen(false)}
          />
        ),
        withDialogs: false,
      },
    );
  }

  if (canOpenManage && manageOpen) {
    return subview(
      <ManageView
        externalSelection={manageSelection}
        activeProjectId={activeProject ? Number(activeProject.id) : null}
        apiBaseUrl={apiBaseUrl}
        onReloadData={async () => {
          await reload();
        }}
        activeTab={manageTab}
        data={scopedData}
        onRenumberDisplayOrder={handleRenumberDisplayOrder}
        onExportLedger={handleExportLedger}
        onImportLedger={handleImportLedger}
        onSavePortalTitle={handleSavePortalTitle}
        onSaveStatusTimeout={handleSaveStatusTimeout}
        savingDisabled={demoMode}
        onTabChange={(tab) => {
          setManageTab(tab);
          clearLocalNotices();
          replaceViewHash("manage", activeProject?.id, tab);
        }}
        portalTitle={portalTitle}
        warning={seedWarning ?? apiError}
      />,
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
            ".ouchi-node-card, .ouchi-list-node, .ouchi-project-sidebar, .ouchi-tips-popup",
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
        <PortalBoardMain
          apiBase={apiBaseUrl}
          apiError={apiError}
          canOpenManage={canOpenManage}
          connectorHandlers={connectorHandlers}
          connectorTooltip={connectorTooltip}
          demoMode={demoMode}
          effectiveRelationModes={effectiveRelationModes}
          goHome={goHome}
          isReadOnly={isReadOnly}
          loadedData={loadedData}
          loading={loading}
          onAddNetwork={() => {
            setManageTab("networks");
            openManagement();
          }}
          onAddRelation={() => {
            // No relation name registered: the builder window
            // cannot save anything, so say so instead of
            // opening it, with a jump to register one (mock B).
            if (scopedData.relationNames.length === 0) {
              notify({
                level: "error",
                message:
                  "関係名が登録されていません。先に関係名を登録してください。",
                action: {
                  label: "関係名を登録",
                  onClick: openManageRelationNames,
                },
                dismissible: false,
              });
              return;
            }
            setRelationBuildMode(true);
          }}
          onCloseRelationBuilder={() => setRelationBuildMode(false)}
          onCycleRelationMode={cycleRelationMode}
          onDeleteRelationRequest={(relationId) =>
            setConfirm({ type: "delete", kind: "relation", id: relationId })
          }
          onDemoServiceClick={() => setDemoServiceNoticeOpen(true)}
          onEditDevice={openManageDevice}
          onEditDeviceAnnouncement={onEditDeviceAnnouncement}
          onEditNetwork={!isReadOnly ? openManageNetwork : undefined}
          onEditService={openManageService}
          onEditServiceAnnouncement={onEditServiceAnnouncement}
          onInitialSetup={
            isReadOnly ? undefined : () => void handleInitialSetup()
          }
          onPreviewRelationChange={setQuickRelationPreview}
          onRelationConnectorClick={
            relationBuildMode
              ? (connector) => {
                  if (connector.relationId) {
                    setQuickRelationLoad({
                      relationId: connector.relationId,
                      nonce: Date.now(),
                    });
                  }
                }
              : undefined
          }
          onReload={() => void reload()}
          onSaveRelation={handleSaveRelation}
          onSelectDevice={toggleSelection}
          onSelectService={selectService}
          onViewDeviceStatus={openDeviceStatus}
          onViewModeChange={setViewMode}
          portalTitle={portalTitle}
          quickRelationLoad={quickRelationLoad}
          relationBuildMode={relationBuildMode}
          relationConnectors={relationConnectors}
          relationModes={relationModes}
          scopedData={scopedData}
          screenReaderSummary={screenReaderSummary}
          selectedDeviceId={selectedDeviceId}
          selectedServiceId={selectedServiceId}
          setCanvasElement={setCanvasElement}
          showTitle={showTitle}
          statusLevels={statusLevels}
          viewMode={viewMode}
          yamlUrl={yamlUrl}
        />
      )}
        </div>
      </div>

      {tipsPopupFor(selectedDeviceId)}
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
