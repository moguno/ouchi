import { useRef, useState, type FormEvent } from "react";
import type {
  PortalDhcpRange,
  PortalNetwork,
  ValidationIssue,
} from "./types";
import { validateDhcpRangesPayload } from "./validation";
import { FormActions, FormNotice } from "./EntityFormParts";
import { ManageDialog } from "./ManageDialog";

interface NetworkDhcpDialogProps {
  network: PortalNetwork;
  onClose: () => void;
  onSave: (networkId: string, ranges: PortalDhcpRange[]) => void;
  saveDisabled?: boolean;
}

interface RangeDraft {
  start: string;
  end: string;
}

export function NetworkDhcpDialog({
  network,
  onClose,
  onSave,
  saveDisabled = false,
}: NetworkDhcpDialogProps) {
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const [drafts, setDrafts] = useState<RangeDraft[]>(() =>
    (network.dhcpRanges ?? []).map((range) => ({
      start: range.start,
      end: range.end,
    })),
  );
  const [formIssues, setFormIssues] = useState<ValidationIssue[]>([]);

  function updateDraft(index: number, patch: Partial<RangeDraft>) {
    setDrafts((current) =>
      current.map((draft, i) => (i === index ? { ...draft, ...patch } : draft)),
    );
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saveDisabled) {
      return;
    }
    const halfFilled = drafts.some(
      (draft) => (draft.start.trim() === "") !== (draft.end.trim() === ""),
    );
    const ranges: PortalDhcpRange[] = drafts
      .filter((draft) => draft.start.trim() !== "" && draft.end.trim() !== "")
      .map((draft) => ({ start: draft.start.trim(), end: draft.end.trim() }));
    const issues = validateDhcpRangesPayload(ranges, network.cidr);
    if (halfFilled) {
      issues.unshift({
        path: "dhcpRanges",
        message: "開始IPと終了IPの両方を入力してください",
      });
    }
    if (issues.length > 0) {
      setFormIssues(issues);
      return;
    }
    setFormIssues([]);
    onSave(network.id, ranges);
  }

  return (
    <ManageDialog
      initialFocusRef={firstFieldRef}
      onClose={onClose}
      title={`DHCP範囲（${network.name}）`}
    >
      <form className="ouchi-entity-form" onSubmit={handleSubmit}>
        <FormNotice issues={formIssues} />
        <div className="ouchi-dhcp-rows">
          {drafts.map((draft, index) => (
            <div className="ouchi-dhcp-row" key={index}>
              <input
                aria-label="開始IP"
                onChange={(event) =>
                  updateDraft(index, { start: event.target.value })
                }
                placeholder="開始IP"
                ref={index === 0 ? firstFieldRef : undefined}
                value={draft.start}
              />
              <span aria-hidden="true">–</span>
              <input
                aria-label="終了IP"
                onChange={(event) =>
                  updateDraft(index, { end: event.target.value })
                }
                placeholder="終了IP"
                value={draft.end}
              />
              <button
                aria-label={`${index + 1}番目のDHCP範囲を削除`}
                onClick={() =>
                  setDrafts((current) =>
                    current.filter((_, i) => i !== index),
                  )
                }
                type="button"
              >
                削除
              </button>
            </div>
          ))}
          <button
            className="ouchi-dhcp-add"
            onClick={() =>
              setDrafts((current) => [...current, { start: "", end: "" }])
            }
            type="button"
          >
            ＋ 範囲を追加
          </button>
          <p className="ouchi-dhcp-note">
            範囲は複数設定できます。設定した範囲は IPアドレス管理
            の空き計算から除外されます。
          </p>
        </div>
        <FormActions
          disabled={saveDisabled}
          disabledReason="デモモードでは保存されません。"
          onClose={onClose}
          submitLabel="保存"
        />
      </form>
    </ManageDialog>
  );
}
