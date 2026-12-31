// One selectable row in a management list, with drag &
// drop reordering and a delete button; plus the pane
// header with its add button.

import type { Dispatch, ReactNode, SetStateAction } from "react";
import type { SelectionKind } from "./manageSelection";

export interface DragState { group: string; id: string; }
export interface DropState { group: string; id: string; before: boolean; }

interface ManageListRowProps {
  kind: SelectionKind; id: string; label: string; sublabel?: string;
  dragGroup?: string; icon?: ReactNode; isContext?: boolean;
  selected: boolean; dragging?: DragState; dropTarget?: DropState;
  savingDisabled: boolean;
  onSelect: (kind: SelectionKind, id: string) => void;
  onDelete: (kind: SelectionKind, id: string, label: string) => void;
  setDragging: Dispatch<SetStateAction<DragState | undefined>>;
  setDropTarget: Dispatch<SetStateAction<DropState | undefined>>;
  onDropInGroup: (group: string, targetId: string, before: boolean) => void;
}

export function ManageListRow({
  kind, id, label, sublabel, dragGroup, icon, isContext = false,
  selected, dragging, dropTarget, savingDisabled,
  onSelect, onDelete, setDragging, setDropTarget, onDropInGroup,
}: ManageListRowProps) {
  const key = `${kind}:${id}`;
  const isSelected = selected;
  const isDragging =
    dragging?.group === dragGroup && dragging?.id === id;
  const dropClass =
    dropTarget?.group === dragGroup && dropTarget?.id === id
      ? dropTarget.before
        ? " drop-before"
        : " drop-after"
      : "";
  return (
    <div
      className={`ouchi-m3-item${
        isSelected ? " is-selected" : ""
      }${isContext && !isSelected ? " is-context" : ""}${
        isDragging ? " is-dragging" : ""
      }${dropClass}`}
      draggable={!!dragGroup && !savingDisabled}
      key={key}
      onDragEnd={() => {
        setDragging(undefined);
        setDropTarget(undefined);
      }}
      onDragOver={
        dragGroup
          ? (event) => {
              if (dragging?.group !== dragGroup) return;
              event.preventDefault();
              const rect =
                event.currentTarget.getBoundingClientRect();
              setDropTarget({
                group: dragGroup,
                id,
                before:
                  event.clientY < rect.top + rect.height / 2,
              });
            }
          : undefined
      }
      onDragStart={
        dragGroup
          ? (event) => {
              setDragging({ group: dragGroup, id });
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", key);
            }
          : undefined
      }
      onDrop={
        dragGroup
          ? (event) => {
              event.preventDefault();
              const rect =
                event.currentTarget.getBoundingClientRect();
              onDropInGroup(
                dragGroup,
                id,
                event.clientY < rect.top + rect.height / 2,
              );
            }
          : undefined
      }
    >
      <button
        className="ouchi-m3-item-label"
        onClick={() => onSelect(kind, id)}
        title={sublabel ? `${label} ${sublabel}` : label}
        type="button"
      >
        {icon}
        <span className="ouchi-m3-item-name">{label}</span>
        {sublabel && <small>{sublabel}</small>}
      </button>
      <button
        aria-label={`${label}を削除`}
        className="ouchi-m3-delete"
        disabled={savingDisabled}
        onClick={() => onDelete(kind, id, label)}
        type="button"
      >
        ✖
      </button>
    </div>
  );
}


interface PaneHeaderProps {
  title: string; savingDisabled: boolean;
  add?: { label: string; ariaLabel: string; onAdd: () => void; disabled?: boolean };
}

export function PaneHeader({ title, savingDisabled, add }: PaneHeaderProps) {
  return (
    <div className="ouchi-m3-pane-header">
      <span>{title}</span>
      {add && (
        <button
          aria-label={add.ariaLabel}
          className="ouchi-m3-add"
          disabled={savingDisabled || add.disabled}
          onClick={add.onAdd}
          type="button"
        >
          {add.label}
        </button>
      )}
    </div>
  );
}