import { sortServicesForDisplay } from "./displayOrder";
import { ServiceIcon } from "./icons";
import { ManageTable, type ManageTableColumn } from "./ManageTable";
import type { PortalDataV2 } from "./types";

interface ServicesTabProps {
  data: PortalDataV2;
  onAdd: () => void;
  onDelete: (id: string) => void;
  onEdit: (id: string) => void;
  saveDisabled?: boolean;
}

const columns: ManageTableColumn[] = [
  { key: "sortOrder", label: "表示順", numeric: true },
  { key: "icon", label: "アイコン", center: true },
  { key: "name", label: "名前" },
  { key: "device", label: "デバイス" },
  { key: "interface", label: "インターフェース" },
  { key: "url", label: "URL" },
];

export function ServicesTab({
  data,
  onAdd,
  onDelete,
  onEdit,
  saveDisabled = false,
}: ServicesTabProps) {
  const addDisabled = data.interfaces.length === 0;
  const rows = sortServicesForDisplay(data.services).map((service) => {
    const iface = data.interfaces.find(
      (item) => item.id === service.interfaceId,
    );
    const device = data.devices.find(
      (item) => item.id === iface?.deviceId,
    );
    const name = service.petname.trim();
    return {
      id: service.id,
      cells: {
        sortOrder: service.sortOrder ?? "—",
        icon: (
          <ServiceIcon
            iconKey={service.iconKey}
            serviceUrl={service.url ?? ""}
            size={28}
          />
        ),
        name,
        device: device
          ? device.petname?.trim() || device.name
          : "配置先IPなし",
        interface: iface ? iface.name : "—",
        url: service.url ? <code>{service.url}</code> : "—",
      },
      editLabel: `${name}を編集`,
      deleteLabel: `${name}を削除`,
      onEdit: () => onEdit(service.id),
      onDelete: () => onDelete(service.id),
    };
  });

  return (
    <section aria-labelledby="ouchi-services-heading">
      <h2 id="ouchi-services-heading">サービス</h2>
      <div className="ouchi-manage-toolbar">
        <button
          className="primary"
          disabled={addDisabled}
          onClick={onAdd}
          type="button"
        >
          サービスを追加
        </button>
      </div>
      {addDisabled && (
        <p className="ouchi-manage-inline-hint">
          先にデバイスと所属IPを追加してください。
        </p>
      )}
      <ManageTable
        columns={columns}
        deleteDisabled={saveDisabled}
        deleteDisabledReason="デモモードでは保存されません。"
        emptyMessage="サービスはまだ登録されていません。"
        rows={rows}
      />
      <p className="ouchi-manage-note">
        アイコン、メモは編集ダイアログのタブで設定します。
      </p>
    </section>
  );
}
