import type { ReactNode } from "react";
import type { NoticeViewData } from "./apiClient";
import {
  deleteBlockersFor,
  deleteConfirmationDescriptionFor,
} from "./deleteConfirmation";
import { ConfirmDialog, EntityDialog } from "./EntityDialog";
import type { EntitySaveHandler } from "./entityDialogTypes";
import { pluginSnackbarItems } from "./NoticeSnackbars";
import { SnackbarStack, type SnackbarItem } from "./Snackbars";
import { PluginActionDialogHost } from "./PluginActionMenu";
import { ProjectDialog } from "./ProjectDialog";
import { RelationDialog } from "./RelationDialog";
import type {
  PortalDataV2,
  PortalProject,
  PortalProjectInput,
  PortalRelation,
} from "./types";
import {
  deleteKindLabel,
  type ConfirmState,
  type DialogState,
} from "./usePortalActions";

// The portal-wide dialog layer: the common snackbar stack
// (plugin notices and local notices together), the
// entity / relation editors and the delete confirmation. Every
// view mounts the same layer, so it is built once here.
export function PortalDialogs({
  canOpenManage,
  confirm,
  demoMode,
  dialog,
  localNotices,
  notices,
  onCloseConfirm,
  onCloseDialog,
  onCloseRelationDialog,
  onConfirmDelete,
  onDismissLocalNotice,
  onDismissNotice,
  onOpenReport,
  onSaveEntity,
  onSaveRelation,
  portalData,
  projects,
  relationDialog,
  scopedData,
}: {
  canOpenManage: boolean;
  confirm: ConfirmState | null;
  demoMode: boolean;
  dialog: DialogState | null;
  localNotices: SnackbarItem[];
  notices: NoticeViewData[];
  onCloseConfirm: () => void;
  onCloseDialog: () => void;
  onCloseRelationDialog: () => void;
  onConfirmDelete: () => void;
  onDismissLocalNotice: (id: string) => void;
  onDismissNotice: (id: number) => void;
  onOpenReport: (notice: NoticeViewData) => void;
  onSaveEntity: EntitySaveHandler;
  onSaveRelation: (relation: PortalRelation) => Promise<void>;
  portalData: PortalDataV2;
  projects: PortalProject[];
  relationDialog: { editingId?: string } | null;
  scopedData: PortalDataV2;
}) {
  return (
    <>
      <SnackbarStack
        items={[
          ...pluginSnackbarItems(notices, onOpenReport),
          ...localNotices,
        ]}
        onDismiss={(id) =>
          id.startsWith("plugin-")
            ? onDismissNotice(Number(id.replace("plugin-", "")))
            : onDismissLocalNotice(id)
        }
      />
      {canOpenManage && dialog && (
        <EntityDialog
          data={scopedData}
          editingId={dialog.editingId}
          kind={dialog.kind}
          onClose={onCloseDialog}
          onSave={onSaveEntity}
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
          onClose={onCloseRelationDialog}
          onSave={onSaveRelation}
          saveDisabled={demoMode}
        />
      )}

      {canOpenManage && confirm?.type === "delete" && (
        <ConfirmDialog
          confirmDisabled={
            demoMode ||
            deleteBlockersFor(portalData, confirm.kind, confirm.id).length > 0
          }
          description={deleteConfirmationDescriptionFor(
            portalData,
            projects,
            confirm.kind,
            confirm.id,
          )}
          onCancel={onCloseConfirm}
          onConfirm={onConfirmDelete}
          title={`${deleteKindLabel(confirm.kind)}を削除しますか？`}
        />
      )}
    </>
  );
}

// Overlays that belong to the project shell rather than any one
// view: plugin action dialogs, the announcement editor (built
// by the caller) and the project editor. (The global terminal
// opens in its own window since 2026-12-29.)
export function PortalOverlays({
  announcementDialog,
  demoMode,
  onCloseProjectDialog,
  onSaveProject,
  projectDialog,
  projects,
}: {
  announcementDialog: ReactNode;
  demoMode: boolean;
  onCloseProjectDialog: () => void;
  onSaveProject: (input: PortalProjectInput) => Promise<boolean>;
  projectDialog: { editing?: PortalProject } | null;
  projects: PortalProject[];
}) {
  return (
    <>
      <PluginActionDialogHost />
      {announcementDialog}
      {projectDialog && (
        <ProjectDialog
          editing={projectDialog.editing}
          onClose={onCloseProjectDialog}
          onSave={onSaveProject}
          projects={projects}
          saveDisabled={demoMode}
        />
      )}
    </>
  );
}
