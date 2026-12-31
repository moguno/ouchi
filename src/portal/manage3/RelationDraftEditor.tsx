// Draft editor for a new relation in the management
// screen. Nothing is registered until both endpoints are
// picked; the moment they are, the relation is created
// automatically (no register or cancel button). Leaving
// the draft before that leaves no trace.

import { useRef, useState } from "react";
import type { PortalDataV2 } from "../types";
import { endpointList, type Manage3Context } from "./definitions";

interface RelationDraftEditorProps {
  data: PortalDataV2;
  ctx: Manage3Context;
  initialRelationName: string;
  disabled?: boolean;
  onCreate: (
    relationName: string,
    from: string,
    to: string,
  ) => Promise<boolean>;
}

export function RelationDraftEditor({
  data,
  ctx,
  initialRelationName,
  disabled = false,
  onCreate,
}: RelationDraftEditorProps) {
  const [relationName, setRelationName] = useState(initialRelationName);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [saving, setSaving] = useState(false);
  // Guards against registering the same completed pair twice
  // (e.g. relation-name change racing the endpoint change).
  // Cleared on failure so picking an endpoint again retries.
  const attemptedRef = useRef<string | undefined>(undefined);
  const endpoints = endpointList(ctx);

  function maybeCreate(name: string, nextFrom: string, nextTo: string) {
    if (disabled || saving) return;
    if (name === "" || nextFrom === "" || nextTo === "") return;
    if (nextFrom === nextTo) return;
    const key = `${name}\n${nextFrom}\n${nextTo}`;
    if (attemptedRef.current === key) return;
    attemptedRef.current = key;
    setSaving(true);
    void (async () => {
      try {
        const created = await onCreate(name, nextFrom, nextTo);
        if (!created) attemptedRef.current = undefined;
      } finally {
        setSaving(false);
      }
    })();
  }

  function endpointRow(
    label: string,
    value: string,
    onChange: (value: string) => void,
  ) {
    return (
      <div className="ouchi-m3-row">
        <span className="ouchi-m3-row-name">{label}</span>
        <span className="ouchi-m3-row-value">
          <select
            aria-label={label}
            disabled={disabled || saving}
            onChange={(event) => onChange(event.target.value)}
            value={value}
          >
            <option value="">未選択</option>
            {endpoints.map((endpoint) => (
              <option key={endpoint.value} value={endpoint.value}>
                {endpoint.label}
              </option>
            ))}
          </select>
        </span>
      </div>
    );
  }

  return (
    <div className="ouchi-m3-grid">
      <div className="ouchi-m3-grid-title">新しい関係（未登録）</div>
      <div className="ouchi-m3-grid-body">
        <div className="ouchi-m3-category">
          <div className="ouchi-m3-category-head">基本</div>
          <div className="ouchi-m3-row">
            <span className="ouchi-m3-row-name">関係名</span>
            <span className="ouchi-m3-row-value">
              <select
                aria-label="関係名"
                disabled={disabled || saving}
                onChange={(event) => {
                  setRelationName(event.target.value);
                  maybeCreate(event.target.value, from, to);
                }}
                value={relationName}
              >
                {data.relationNames.map((name) => (
                  <option key={name.id} value={name.name}>
                    {name.name}
                  </option>
                ))}
              </select>
            </span>
          </div>
          {endpointRow("接続元", from, (value) => {
            setFrom(value);
            maybeCreate(relationName, value, to);
          })}
          {endpointRow("接続先", to, (value) => {
            setTo(value);
            maybeCreate(relationName, from, value);
          })}
        </div>
      </div>
    </div>
  );
}
