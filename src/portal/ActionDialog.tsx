import { useState, type FormEvent } from "react";
import {
  PortalApiError,
  type PluginActionParamView,
  type PluginActionView,
} from "./apiClient";
import { ManageDialog } from "./ManageDialog";

// Parameter form for a plugin action (2026-12-08): when a plugin
// declares parameters for an action, the portal collects the
// values here before firing. Fields come entirely from the
// plugin's declaration; ouchi renders them without knowing what
// the action does.

type FieldValue = string | boolean;

function initialValues(
  action: PluginActionView,
): Record<string, FieldValue> {
  const values: Record<string, FieldValue> = {};
  for (const param of action.params ?? []) {
    if (param.type === "password") {
      // Passwords are never prefilled: a declared default is
      // dropped by the server.
      values[param.name] = "";
    } else if (param.type === "boolean") {
      values[param.name] = param.default === true;
    } else if (param.default !== undefined) {
      values[param.name] = String(param.default);
    } else if (param.type === "select") {
      values[param.name] = param.options?.[0] ?? "";
    } else {
      values[param.name] = "";
    }
  }
  return values;
}

function buildParams(
  action: PluginActionView,
  values: Record<string, FieldValue>,
): { params: Record<string, unknown>; error: string | null } {
  const params: Record<string, unknown> = {};
  for (const param of action.params ?? []) {
    const value = values[param.name];
    if (param.type === "boolean") {
      params[param.name] = value === true;
      continue;
    }
    const text = typeof value === "string" ? value : "";
    if (param.type === "password") {
      if (text === "") {
        return {
          params,
          error: `「${param.label}」を入力してください`,
        };
      }
      params[param.name] = text;
      continue;
    }
    if (param.type === "number") {
      if (text.trim() === "") continue;
      const parsed = Number(text);
      if (!Number.isFinite(parsed)) {
        return {
          params,
          error: `「${param.label}」は数値で入力してください`,
        };
      }
      params[param.name] = parsed;
      continue;
    }
    if (text !== "") {
      params[param.name] = text;
    }
  }
  return { params, error: null };
}

export function ActionDialog({
  action,
  onClose,
  onFire,
}: {
  action: PluginActionView;
  onClose: () => void;
  onFire: (params: Record<string, unknown>) => Promise<void>;
}) {
  const [values, setValues] = useState(() => initialValues(action));
  const [error, setError] = useState("");
  const [firing, setFiring] = useState(false);

  const setValue = (param: PluginActionParamView, value: FieldValue) => {
    setValues((current) => ({ ...current, [param.name]: value }));
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const { params, error: buildError } = buildParams(action, values);
    if (buildError !== null) {
      setError(buildError);
      return;
    }
    setError("");
    setFiring(true);
    try {
      await onFire(params);
      onClose();
    } catch (fireError) {
      setError(
        fireError instanceof PortalApiError && fireError.issues.length > 0
          ? fireError.issues.map((issue) => issue.message).join(" / ")
          : fireError instanceof Error
            ? fireError.message
            : "アクションを送れませんでした",
      );
      setFiring(false);
    }
  };

  return (
    <ManageDialog onClose={onClose} title={action.label}>
      <form className="ouchi-manage-form" onSubmit={onSubmit}>
        {(action.params ?? []).map((param) => (
          <label key={param.name}>
            {param.label}
            {param.type === "boolean" ? (
              <input
                checked={values[param.name] === true}
                onChange={(event) => setValue(param, event.target.checked)}
                type="checkbox"
              />
            ) : param.type === "select" ? (
              <select
                onChange={(event) => setValue(param, event.target.value)}
                value={String(values[param.name] ?? "")}
              >
                {(param.options ?? []).map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            ) : (
              <input
                autoCapitalize={
                  param.type === "password" ? "off" : undefined
                }
                autoComplete={param.type === "password" ? "off" : undefined}
                inputMode={param.type === "number" ? "decimal" : undefined}
                onChange={(event) => setValue(param, event.target.value)}
                spellCheck={param.type === "password" ? false : undefined}
                type={param.type === "password" ? "password" : "text"}
                value={String(values[param.name] ?? "")}
              />
            )}
          </label>
        ))}
        {error ? <p className="ouchi-plugins-error">{error}</p> : null}
        <div className="ouchi-manage-form-actions">
          <button onClick={onClose} type="button">
            キャンセル
          </button>
          <button disabled={firing} type="submit">
            実行する
          </button>
        </div>
      </form>
    </ManageDialog>
  );
}
