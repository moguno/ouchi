import { GridIcon, ListIcon, MapIcon } from "./icons";
import {
  PortalConnectorLayer,
  type usePortalConnectors,
} from "./PortalConnectorLayer";
import { IconBoard, ListBoard, RelationFilterBar } from "./PortalBoard";
import {
  QuickRelationBuilder,
  type QuickRelationLoadRequest,
} from "./QuickRelationBuilder";
import type { RelationDisplayModes } from "./relationDisplay";
import { MapMenuButton } from "./SshConnectMenu";
import type { StatusBubbleMaps } from "./statusPresentation";
import { hasJumpRelation } from "./systemRelations";
import type { PortalDataV2, PortalRelation } from "./types";
import { WelcomeTutorial } from "./WelcomeTutorial";

export type BoardViewMode = "icons" | "list";

type Connectors = ReturnType<typeof usePortalConnectors>;

// The map (board) main pane: title header with the view-mode
// switch, the relation filter / quick-relation builder, and the
// canvas with its connector layer and icon / list boards. All
// state lives in OuchiPortal; this is presentation only.
export function PortalBoardMain({
  apiBase,
  apiError,
  canOpenManage,
  connectorHandlers,
  connectorTooltip,
  demoMode,
  effectiveRelationModes,
  goHome,
  isReadOnly,
  loadedData,
  loading,
  onAddNetwork,
  onAddRelation,
  onCloseRelationBuilder,
  onCycleRelationMode,
  onDeleteRelationRequest,
  onDemoServiceClick,
  onEditDevice,
  onEditDeviceAnnouncement,
  onEditNetwork,
  onEditService,
  onEditServiceAnnouncement,
  onInitialSetup,
  onPreviewRelationChange,
  onRelationConnectorClick,
  onReload,
  onSaveRelation,
  onSelectDevice,
  onSelectService,
  onViewDeviceStatus,
  onViewModeChange,
  portalTitle,
  quickRelationLoad,
  relationBuildMode,
  relationConnectors,
  relationModes,
  scopedData,
  screenReaderSummary,
  selectedDeviceId,
  selectedServiceId,
  setCanvasElement,
  showTitle,
  statusLevels,
  viewMode,
  yamlUrl,
}: {
  apiBase: string;
  apiError: string | undefined;
  canOpenManage: boolean;
  connectorHandlers: Connectors["connectorHandlers"];
  connectorTooltip: Connectors["connectorTooltip"];
  demoMode: boolean;
  effectiveRelationModes: RelationDisplayModes | undefined;
  goHome: () => void;
  isReadOnly: boolean;
  loadedData: PortalDataV2 | undefined;
  loading: boolean;
  onAddNetwork: () => void;
  onAddRelation: () => void;
  onCloseRelationBuilder: () => void;
  onCycleRelationMode: (relationName: string) => void;
  onDeleteRelationRequest: (relationId: string) => void;
  onDemoServiceClick: () => void;
  onEditDevice: ((deviceId: string) => void) | undefined;
  onEditDeviceAnnouncement: ((deviceId: string) => void) | undefined;
  onEditNetwork: ((networkId: string) => void) | undefined;
  onEditService: ((serviceId: string) => void) | undefined;
  onEditServiceAnnouncement: ((serviceId: string) => void) | undefined;
  onInitialSetup: (() => void) | undefined;
  onPreviewRelationChange: (relation: PortalRelation | null) => void;
  onRelationConnectorClick:
    | ((connector: { relationId?: string }) => void)
    | undefined;
  onReload: () => void;
  onSaveRelation: (relation: PortalRelation) => Promise<void>;
  onSelectDevice: (deviceId: string) => void;
  onSelectService: (serviceId: string) => void;
  onViewDeviceStatus: ((deviceId: string) => void) | undefined;
  onViewModeChange: (mode: BoardViewMode) => void;
  portalTitle: string;
  quickRelationLoad: QuickRelationLoadRequest | null;
  relationBuildMode: boolean;
  relationConnectors: Connectors["relationConnectors"];
  relationModes: RelationDisplayModes;
  scopedData: PortalDataV2;
  screenReaderSummary: string;
  selectedDeviceId: string | undefined;
  selectedServiceId: string | undefined;
  setCanvasElement: (element: HTMLDivElement | null) => void;
  showTitle: boolean;
  statusLevels: StatusBubbleMaps;
  viewMode: BoardViewMode;
  yamlUrl: string | undefined;
}) {
  return (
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
            <MapIcon className="ouchi-view-header-icon" size={24} />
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
              onClick={() => onViewModeChange("icons")}
              type="button"
            >
              <GridIcon size={18} />
              アイコン表示
            </button>
            <button
              aria-pressed={viewMode === "list"}
              className={viewMode === "list" ? "is-active" : ""}
              onClick={() => onViewModeChange("list")}
              type="button"
            >
              <ListIcon size={18} />
              リスト表示
            </button>
          </div>
          {!isReadOnly && (
            <MapMenuButton
              onAddRelation={onAddRelation}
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
          onCycle={onCycleRelationMode}
          relationNames={scopedData.relationNames}
          showJumpRelation={hasJumpRelation(scopedData)}
        />
      )}
      {relationBuildMode && !isReadOnly && (
        <QuickRelationBuilder
          data={scopedData}
          disabled={demoMode}
          loadRequest={quickRelationLoad}
          onClose={onCloseRelationBuilder}
          onDeleteRequest={onDeleteRelationRequest}
          onPreviewChange={onPreviewRelationChange}
          onSave={onSaveRelation}
        />
      )}

      <div className="ouchi-canvas" ref={setCanvasElement}>
        <PortalConnectorLayer
          connectors={relationConnectors}
          handlers={{
            ...connectorHandlers,
            onClick: onRelationConnectorClick,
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
              onClick={onReload}
              type="button"
            >
              再読み込み
            </button>
          </div>
        ) : scopedData.networks.length === 0 ? (
          <WelcomeTutorial
            onAddNetwork={onAddNetwork}
            onInitialSetup={onInitialSetup}
          />
        ) : viewMode === "icons" ? (
          <IconBoard
            data={scopedData}
            deviceStatusInfo={statusLevels.byDeviceNetwork}
            relationModes={effectiveRelationModes}
            demoMode={isReadOnly}
            allowRemoteIcons={!isReadOnly}
            iconBaseUrl={apiBase}
            onDemoServiceClick={onDemoServiceClick}
            onEditDevice={canOpenManage ? onEditDevice : undefined}
            onEditDeviceAnnouncement={onEditDeviceAnnouncement}
            onEditNetwork={onEditNetwork}
            onEditService={canOpenManage ? onEditService : undefined}
            onEditServiceAnnouncement={onEditServiceAnnouncement}
            onViewDeviceStatus={
              canOpenManage ? onViewDeviceStatus : undefined
            }
            onSelect={onSelectDevice}
            onSelectService={onSelectService}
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
            onDemoServiceClick={onDemoServiceClick}
            onEditNetwork={onEditNetwork}
            onSelect={onSelectDevice}
            onSelectService={onSelectService}
            selectedDeviceId={selectedDeviceId}
            selectedServiceId={selectedServiceId}
          />
        )}
      </div>
    </>
  );
}
