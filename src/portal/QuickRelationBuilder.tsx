import "./styles/quick-relation.css";
import { useEffect, useRef, useState } from "react";
import type {
  PortalDataV2,
  PortalRelation,
} from "./types";
import { generateId, validateRelationInput } from "./validation";

type Side = "from" | "to";
type Endpoint = { kind: "interface" | "service"; id: string } | null;

export interface QuickRelationLoadRequest {
  relationId: string;
  nonce: number;
}

interface QuickRelationBuilderProps {
  data: PortalDataV2;
  disabled?: boolean;
  loadRequest?: QuickRelationLoadRequest | null;
  onClose: () => void;
  onDeleteRequest: (relationId: string) => void;
  /** The unsaved draft once both endpoints are decided, for the
   * blinking preview line on the map; null when there is nothing
   * to preview. */
  onPreviewChange?: (relation: PortalRelation | null) => void;
  onSave: (relation: PortalRelation) => Promise<void>;
}

function endpointOf(relation: PortalRelation, side: Side): Endpoint {
  const serviceId = relation[`${side}ServiceId`];
  if (serviceId) {
    return { kind: "service", id: serviceId };
  }
  const interfaceId = relation[`${side}InterfaceId`];
  return interfaceId ? { kind: "interface", id: interfaceId } : null;
}

function sameEndpoint(a: Endpoint, b: Endpoint): boolean {
  return Boolean(a && b && a.kind === b.kind && a.id === b.id);
}

function encodeEndpoint(endpoint: Endpoint): string {
  return endpoint ? `${endpoint.kind === "service" ? "s" : "i"}:${endpoint.id}` : "";
}

function decodeEndpoint(value: string): Endpoint {
  if (!value) {
    return null;
  }
  const [kind, ...rest] = value.split(":");
  return { kind: kind === "s" ? "service" : "interface", id: rest.join(":") };
}

export function QuickRelationBuilder({
  data,
  disabled = false,
  loadRequest,
  onClose,
  onDeleteRequest,
  onPreviewChange,
  onSave,
}: QuickRelationBuilderProps) {
  const [from, setFrom] = useState<Endpoint>(null);
  const [to, setTo] = useState<Endpoint>(null);
  const [relationName, setRelationName] = useState(
    data.relationNames[0]?.name ?? "",
  );
  const [fromLabel, setFromLabel] = useState("");
  const [toLabel, setToLabel] = useState("");
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [pickSide, setPickSide] = useState<Side | null>(null);
  const [ifacePopup, setIfacePopup] = useState<{
    side: Side;
    deviceId: string;
    interfaceIds: string[];
    x: number;
    y: number;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  // Viewport coordinates once dragged; null keeps the default
  // fixed spot. Fixed positioning makes it follow scrolling.
  const [position, setPosition] = useState<{ x: number; y: number } | null>(
    null,
  );
  const windowRef = useRef<HTMLDivElement>(null);

  function startDrag(event: React.PointerEvent) {
    if (
      event.button !== 0 ||
      (event.target instanceof Element && event.target.closest("button"))
    ) {
      return;
    }
    const rect = windowRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }
    const offsetX = event.clientX - rect.left;
    const offsetY = event.clientY - rect.top;
    const move = (moveEvent: PointerEvent) => {
      setPosition({
        x: Math.min(
          Math.max(0, moveEvent.clientX - offsetX),
          Math.max(0, window.innerWidth - 80),
        ),
        y: Math.min(
          Math.max(0, moveEvent.clientY - offsetY),
          Math.max(0, window.innerHeight - 40),
        ),
      });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  function loadRelation(relation: PortalRelation) {
    setFrom(endpointOf(relation, "from"));
    setTo(endpointOf(relation, "to"));
    setRelationName(relation.relationName);
    setFromLabel(relation.fromLabel ?? "");
    setToLabel(relation.toLabel ?? "");
    setLoadedId(relation.id);
    setPickSide(null);
    setIfacePopup(null);
  }

  // A relation line clicked on the map loads into the window.
  useEffect(() => {
    if (!loadRequest) {
      return;
    }
    const relation = data.relations.find(
      (candidate) => candidate.id === loadRequest.relationId,
    );
    if (relation) {
      loadRelation(relation);
    }
    // Only the request itself triggers a load; data is read as-is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadRequest]);

  // After registering a new relation the reload brings it back with
  // a real id; adopt it so 削除 and re-登録 act on the saved row.
  useEffect(() => {
    if (loadedId || !from || !to) {
      return;
    }
    const existing = findPair(from, to);
    if (existing) {
      setLoadedId(existing.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.relations]);

  function findPair(a: Endpoint, b: Endpoint): PortalRelation | undefined {
    return data.relations.find(
      (relation) =>
        (sameEndpoint(endpointOf(relation, "from"), a) &&
          sameEndpoint(endpointOf(relation, "to"), b)) ||
        (sameEndpoint(endpointOf(relation, "from"), b) &&
          sameEndpoint(endpointOf(relation, "to"), a)),
    );
  }

  function setEndpoint(side: Side, endpoint: Endpoint) {
    const nextFrom = side === "from" ? endpoint : from;
    const nextTo = side === "to" ? endpoint : to;
    if (nextFrom && nextTo) {
      const existing = findPair(nextFrom, nextTo);
      if (existing) {
        loadRelation(existing);
        return;
      }
    }
    if (side === "from") {
      setFrom(endpoint);
    } else {
      setTo(endpoint);
    }
    setLoadedId(null);
    setPickSide(null);
    setIfacePopup(null);
  }

  // Pick mode: the next map click reads the endpoint. A service
  // tile is the endpoint itself. A device card is read in the
  // network context of the clicked card: only when the device has
  // two or more interfaces in that same network is the choice
  // ambiguous and the interface list opens; otherwise the single
  // candidate is the endpoint as-is. Without a network context
  // (no clicked interface, or it has no network) all of the
  // device's interfaces are the candidates. Capture phase so card
  // selection and links stay quiet.
  useEffect(() => {
    if (!pickSide) {
      return;
    }
    const side = pickSide;
    const handler = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) {
        return;
      }
      if (
        event.target.closest(
          ".ouchi-quick-relation, .ouchi-quick-relation-ifaces",
        )
      ) {
        return;
      }
      const serviceTile = event.target.closest<HTMLElement>(
        "[data-service-id]",
      );
      const deviceCard = event.target.closest<HTMLElement>(
        "[data-device-id]",
      );
      if (!serviceTile && !deviceCard) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (serviceTile?.dataset.serviceId) {
        setEndpoint(side, {
          kind: "service",
          id: serviceTile.dataset.serviceId,
        });
        return;
      }
      if (deviceCard?.dataset.deviceId) {
        const deviceId = deviceCard.dataset.deviceId;
        const deviceInterfaces = data.interfaces.filter(
          (iface) => iface.deviceId === deviceId,
        );
        const clicked = deviceInterfaces.find(
          (iface) => iface.id === deviceCard.dataset.interfaceId,
        );
        const candidates = clicked?.networkId
          ? deviceInterfaces.filter(
              (iface) => iface.networkId === clicked.networkId,
            )
          : deviceInterfaces;
        if (candidates.length === 1) {
          setEndpoint(side, {
            kind: "interface",
            id: candidates[0]!.id,
          });
          return;
        }
        setIfacePopup({
          side,
          deviceId,
          interfaceIds: candidates.map((iface) => iface.id),
          x: event.clientX,
          y: event.clientY,
        });
      }
    };
    document.addEventListener("click", handler, true);
    return () => document.removeEventListener("click", handler, true);
    // setEndpoint reads the current endpoints; rebind per pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickSide, from, to, data]);

  function reset() {
    setFrom(null);
    setTo(null);
    setRelationName(data.relationNames[0]?.name ?? "");
    setFromLabel("");
    setToLabel("");
    setLoadedId(null);
    setPickSide(null);
    setIfacePopup(null);
  }

  const draft: PortalRelation = {
    ...(loadedId
      ? data.relations.find((relation) => relation.id === loadedId)
      : undefined),
    id: loadedId ?? generateId("relation"),
    relationNameId:
      data.relationNames.find((candidate) => candidate.name === relationName)
        ?.id ?? "",
    relationName,
    fromDeviceId: deviceIdOf(from),
    toDeviceId: deviceIdOf(to),
    fromInterfaceId: from?.kind === "interface" ? from.id : null,
    toInterfaceId: to?.kind === "interface" ? to.id : null,
    fromServiceId: from?.kind === "service" ? from.id : null,
    toServiceId: to?.kind === "service" ? to.id : null,
    fromLabel,
    toLabel,
    color:
      data.relationNames.find((candidate) => candidate.name === relationName)
        ?.color ?? "#6259d8",
    lineStart:
      data.relationNames.find((candidate) => candidate.name === relationName)
        ?.lineStart ?? "circle",
    lineEnd:
      data.relationNames.find((candidate) => candidate.name === relationName)
        ?.lineEnd ?? "circle",
  };
  const issues = validateRelationInput(draft, data, loadedId ?? undefined);
  const canSave = !disabled && !saving && issues.length === 0;

  // Preview line: once both endpoints are decided the map draws the
  // draft blinking in the relation's color. A loaded relation that
  // the draft still matches exactly already has its real line, so
  // no preview is sent until something actually changes.
  const loadedRelation = loadedId
    ? data.relations.find((relation) => relation.id === loadedId)
    : undefined;
  const preview =
    from &&
    to &&
    !sameEndpoint(from, to) &&
    !(
      loadedRelation &&
      loadedRelation.relationName === relationName &&
      (loadedRelation.fromLabel ?? "") === fromLabel &&
      (loadedRelation.toLabel ?? "") === toLabel &&
      sameEndpoint(endpointOf(loadedRelation, "from"), from) &&
      sameEndpoint(endpointOf(loadedRelation, "to"), to)
    )
      ? draft
      : null;
  const previewKey = preview
    ? [
        preview.fromInterfaceId,
        preview.fromServiceId,
        preview.toInterfaceId,
        preview.toServiceId,
        preview.relationName,
        preview.color,
        preview.fromLabel,
        preview.toLabel,
      ].join("|")
    : "";
  useEffect(() => {
    onPreviewChange?.(preview);
    // The draft object is rebuilt every render; the key is what
    // actually changes the preview.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);
  useEffect(
    () => () => {
      onPreviewChange?.(null);
    },
    // Clear the preview when the window closes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  function deviceIdOf(endpoint: Endpoint): string {
    if (!endpoint) {
      return "";
    }
    if (endpoint.kind === "service") {
      const service = data.services.find(
        (candidate) => candidate.id === endpoint.id,
      );
      return (
        data.interfaces.find((iface) => iface.id === service?.interfaceId)
          ?.deviceId ?? ""
      );
    }
    return (
      data.interfaces.find((iface) => iface.id === endpoint.id)?.deviceId ??
      ""
    );
  }

  async function handleSave() {
    if (!canSave) {
      return;
    }
    setSaving(true);
    try {
      await onSave(draft);
    } finally {
      setSaving(false);
    }
  }

  function endpointOptions() {
    return (
      <>
        <option value="">未選択</option>
        {data.devices.map((device) => {
          const interfaces = data.interfaces.filter(
            (iface) => iface.deviceId === device.id,
          );
          const services = data.services.filter((service) =>
            interfaces.some((iface) => iface.id === service.interfaceId),
          );
          if (interfaces.length === 0 && services.length === 0) {
            return null;
          }
          const label = device.petname?.trim() || device.name;
          return (
            <optgroup key={device.id} label={label}>
              {interfaces.map((iface) => (
                <option key={`i-${iface.id}`} value={`i:${iface.id}`}>
                  {label} / {iface.name}
                </option>
              ))}
              {services.map((service) => (
                <option key={`s-${service.id}`} value={`s:${service.id}`}>
                  {label} / {service.petname.trim()}
                </option>
              ))}
            </optgroup>
          );
        })}
      </>
    );
  }

  function endpointRow(side: Side, sideLabel: string, endpoint: Endpoint) {
    return (
      <div className="ouchi-quick-relation-row">
        <span className="ouchi-quick-relation-label">{sideLabel}</span>
        <button
          aria-label={`${sideLabel}を地図で指定`}
          aria-pressed={pickSide === side}
          className={`ouchi-quick-relation-pick${pickSide === side ? " is-active" : ""}`}
          disabled={disabled}
          onClick={() =>
            setPickSide((current) => (current === side ? null : side))
          }
          type="button"
        >
          ◎
        </button>
        <select
          aria-label={sideLabel}
          disabled={disabled}
          onChange={(event) =>
            setEndpoint(side, decodeEndpoint(event.target.value))
          }
          value={encodeEndpoint(endpoint)}
        >
          {endpointOptions()}
        </select>
      </div>
    );
  }

  const popupDevice = ifacePopup
    ? data.devices.find((device) => device.id === ifacePopup.deviceId)
    : undefined;
  const popupInterfaces = ifacePopup
    ? data.interfaces.filter((iface) =>
        ifacePopup.interfaceIds.includes(iface.id),
      )
    : [];

  return (
    <>
      <div
        aria-label="クイック関係構築"
        className="ouchi-quick-relation"
        ref={windowRef}
        role="group"
        style={
          position
            ? { left: position.x, right: "auto", top: position.y }
            : undefined
        }
      >
        <div
          className="ouchi-quick-relation-head"
          onPointerDown={startDrag}
        >
          <span aria-hidden="true" className="ouchi-quick-relation-grip">
            ⠿
          </span>
          <strong>クイック関係構築</strong>
          <button
            aria-label="クイック関係構築を閉じる"
            className="ouchi-quick-relation-close"
            onClick={onClose}
            type="button"
          >
            ×
          </button>
        </div>
        {endpointRow("from", "始点", from)}
        {endpointRow("to", "終点", to)}
        <div className="ouchi-quick-relation-row">
          <label
            className="ouchi-quick-relation-label"
            htmlFor="ouchi-quick-relation-name"
          >
            関係
          </label>
          <span />
          <select
            disabled={disabled}
            id="ouchi-quick-relation-name"
            onChange={(event) => setRelationName(event.target.value)}
            value={relationName}
          >
            {data.relationNames.length === 0 && (
              <option value="">関係名を先に登録してください</option>
            )}
            {data.relationNames.map((candidate) => (
              <option key={candidate.id} value={candidate.name}>
                {candidate.name}
              </option>
            ))}
          </select>
        </div>
        <div className="ouchi-quick-relation-row">
          <label
            className="ouchi-quick-relation-label"
            htmlFor="ouchi-quick-relation-from-label"
          >
            始点ラベル
          </label>
          <span />
          <input
            disabled={disabled}
            id="ouchi-quick-relation-from-label"
            onChange={(event) => setFromLabel(event.target.value)}
            value={fromLabel}
          />
        </div>
        <div className="ouchi-quick-relation-row">
          <label
            className="ouchi-quick-relation-label"
            htmlFor="ouchi-quick-relation-to-label"
          >
            終点ラベル
          </label>
          <span />
          <input
            disabled={disabled}
            id="ouchi-quick-relation-to-label"
            onChange={(event) => setToLabel(event.target.value)}
            value={toLabel}
          />
        </div>
        <div className="ouchi-quick-relation-actions">
          <button
            className="ouchi-danger-button"
            disabled={disabled || !loadedId}
            onClick={() => {
              if (loadedId) {
                onDeleteRequest(loadedId);
                reset();
              }
            }}
            type="button"
          >
            削除
          </button>
          <button
            className="ouchi-secondary-button ouchi-quick-relation-reset"
            disabled={disabled}
            onClick={reset}
            type="button"
          >
            リセット
          </button>
          <button
            className="ouchi-primary-button"
            disabled={!canSave}
            onClick={() => void handleSave()}
            type="button"
          >
            登録
          </button>
        </div>
      </div>
      {ifacePopup && popupDevice && (
        <div
          aria-label={`${popupDevice.petname?.trim() || popupDevice.name}のインターフェース`}
          className="ouchi-quick-relation-ifaces"
          role="group"
          style={{ left: ifacePopup.x, top: ifacePopup.y }}
        >
          <strong>{popupDevice.petname?.trim() || popupDevice.name}</strong>
          {popupInterfaces.length === 0 ? (
            <span>インターフェースがありません</span>
          ) : (
            popupInterfaces.map((iface) => (
              <button
                key={iface.id}
                onClick={() =>
                  setEndpoint(ifacePopup.side, {
                    kind: "interface",
                    id: iface.id,
                  })
                }
                type="button"
              >
                {iface.name}
                {iface.ip ? ` / ${iface.ip}` : ""}
              </button>
            ))
          )}
        </div>
      )}
    </>
  );
}
