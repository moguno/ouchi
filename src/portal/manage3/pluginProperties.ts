// Plugin-declared property rows for the 3-pane grid
// (2026-12-11): each registered plugin's propertySchema for
// the selected entity kind becomes a category named after the
// plugin, edited with the same editors as the main rows.
// pochi-family plugins share the single "pochi" category
// (with the legacy hardcoded rows) and start collapsed;
// other plugin categories start open.
// Values live in the registry instruction layer under
// "<plugin>.<name>"; clearing a value deletes the key so the
// plugin-layer value or the declared default applies again.

import type {
  PluginPropertyDeclarationView,
  PluginPropertyItemTypeView,
  PluginPropertyTargetView,
  PluginViewData,
} from "../apiClient";
import type { PortalDataV2, PortalProperties } from "../types";
import type { PropertyRow } from "./PropertyGrid";

/** Encode one typed scalar into its registry string form. */
function encodeScalar(
  type: PluginPropertyItemTypeView | "icon",
  value: unknown,
): string {
  if (type === "boolean") return value ? "1" : "0";
  return String(value ?? "");
}

/** Encode a declared default into the row's string form. */
function encodeDefault(
  declaration: PluginPropertyDeclarationView,
): string {
  const fallback = declaration.default;
  if (fallback === undefined) return "";
  if (declaration.type === "array" && Array.isArray(fallback)) {
    return fallback
      .map((element) =>
        encodeScalar(declaration.items ?? "string", element),
      )
      .join(":");
  }
  if (declaration.type === "map") {
    return JSON.stringify(fallback ?? {});
  }
  if (declaration.type === "boolean") {
    return fallback ? "true" : "false";
  }
  return encodeScalar(
    declaration.type as PluginPropertyItemTypeView | "icon",
    fallback,
  );
}

/** Row value for a stored registry string: boolean rows speak
 * "true"/"false", array elements likewise, the rest is raw. */
function rowValue(
  declaration: PluginPropertyDeclarationView,
  stored: string | undefined,
): string {
  if (stored === undefined) {
    // boolean/select show the （既定） choice instead of the
    // default value itself.
    if (
      declaration.type === "boolean" ||
      declaration.type === "select"
    ) {
      return "";
    }
    return encodeDefault(declaration);
  }
  if (declaration.type === "boolean") {
    return stored === "1" || stored === "true" ? "true" : "false";
  }
  if (declaration.type === "array" && declaration.items === "boolean") {
    return stored
      .split(":")
      .map((element) =>
        element.trim() === "1" || element.trim() === "true"
          ? "true"
          : "false",
      )
      .join(":");
  }
  return stored;
}

/** Validate and encode an edited row value back to the
 * registry string. Empty means delete the key. Throws with a
 * user-facing reason on invalid input. */
function encodeEdited(
  declaration: PluginPropertyDeclarationView,
  raw: string,
): string {
  const { type, items } = declaration;
  if (raw === "") return "";
  if (type === "boolean") return raw === "true" ? "1" : "0";
  if (type === "number") {
    const parsed = Number(raw.trim());
    if (!Number.isFinite(parsed)) {
      throw new Error("数値で指定してください");
    }
    return String(parsed);
  }
  if (type === "color") {
    if (!/^#[0-9a-fA-F]{6}$/.test(raw.trim())) {
      throw new Error("色は #rrggbb で指定してください");
    }
    return raw.trim().toLowerCase();
  }
  if (type === "array") {
    const elements = raw
      .split(":")
      .map((element) => element.trim())
      .filter(Boolean);
    return elements
      .map((element) =>
        encodeEditedScalar(items ?? "string", element, declaration),
      )
      .join(":");
  }
  if (type === "map") {
    const record = JSON.parse(raw) as Record<string, string>;
    const cleaned: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record)) {
      cleaned[key] = decodeEditedScalar(
        items ?? "string",
        value,
        declaration,
      );
    }
    return Object.keys(cleaned).length > 0
      ? JSON.stringify(cleaned)
      : "";
  }
  return raw;
}

function encodeEditedScalar(
  type: PluginPropertyItemTypeView,
  raw: string,
  declaration: PluginPropertyDeclarationView,
): string {
  if (raw.includes(":")) {
    throw new Error("要素にコロンは使えません");
  }
  if (type === "boolean") return raw === "true" ? "1" : "0";
  if (type === "number") {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      throw new Error("数値で指定してください");
    }
    return String(parsed);
  }
  if (type === "color") {
    if (!/^#[0-9a-fA-F]{6}$/.test(raw)) {
      throw new Error("色は #rrggbb で指定してください");
    }
    return raw.toLowerCase();
  }
  void declaration;
  return raw;
}

/** Map values keep their declared type inside the JSON. */
function decodeEditedScalar(
  type: PluginPropertyItemTypeView,
  raw: string,
  declaration: PluginPropertyDeclarationView,
): unknown {
  if (type === "boolean") return raw === "true";
  if (type === "number") {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      throw new Error("数値で指定してください");
    }
    return parsed;
  }
  if (type === "color") {
    if (!/^#[0-9a-fA-F]{6}$/.test(raw)) {
      throw new Error("色は #rrggbb で指定してください");
    }
    return raw.toLowerCase();
  }
  void declaration;
  return raw;
}

/** Built-in select choices from the current project data. */
function sourceOptions(
  source: PluginPropertyTargetView,
  data: PortalDataV2,
): { value: string; label: string }[] {
  const deviceName = (deviceId: string) => {
    const device = data.devices.find((d) => d.id === deviceId);
    return device?.petname || device?.name || deviceId;
  };
  switch (source) {
    case "projects":
      return (data.projects ?? []).map((project) => ({
        value: String(project.id),
        label: project.title || project.name,
      }));
    case "networks":
      return data.networks.map((network) => ({
        value: network.id,
        label: network.cidr
          ? `${network.name} (${network.cidr})`
          : network.name,
      }));
    case "devices":
      return data.devices.map((device) => ({
        value: device.id,
        label: device.petname || device.name,
      }));
    case "interfaces":
      return data.interfaces.map((iface) => ({
        value: iface.id,
        label: `${deviceName(iface.deviceId)} / ${iface.name}${
          iface.ip ? ` (${iface.ip})` : ""
        }`,
      }));
    case "services":
      return data.services.map((service) => ({
        value: service.id,
        label: service.petname,
      }));
    case "relations":
      return data.relations.map((relation) => ({
        value: relation.id,
        label: `${relation.fromLabel} → ${relation.toLabel}（${relation.relationName}）`,
      }));
  }
}

export interface PluginRowsResult {
  rows: PropertyRow[];
  /** Registry keys covered by declarations (used to suppress
   * legacy hardcoded rows for the same keys). */
  declaredKeys: string[];
}

/** Rows for every plugin declaring properties on this target. */
export function pluginPropertyRows(
  target: PluginPropertyTargetView,
  plugins: PluginViewData[],
  data: PortalDataV2,
  instruction: PortalProperties,
  saveInstruction: (next: PortalProperties) => Promise<void>,
): PluginRowsResult {
  const rows: PropertyRow[] = [];
  const declaredKeys: string[] = [];
  for (const plugin of plugins) {
    const declarations = plugin.propertySchema?.[target] ?? [];
    if (!plugin.name || declarations.length === 0) continue;
    const isPochi =
      /^pochi($|[.-])/.test(plugin.name) ||
      /^pochi($|[.-])/.test(plugin.displayName ?? "");
    const category = isPochi
      ? "pochi"
      : plugin.displayName || plugin.name;
    for (const declaration of declarations) {
      const key = `${plugin.name}.${declaration.name}`;
      declaredKeys.push(key);
      const stored = instruction[key];
      let options: { value: string; label: string }[] | undefined;
      if (declaration.options) {
        options = declaration.options.map((option) => ({
          value: option.value,
          label: option.displayName,
        }));
      } else if (declaration.source) {
        options = sourceOptions(declaration.source, data);
        // A dangling id stays visible instead of being
        // silently rewritten.
        if (
          stored !== undefined &&
          stored !== "" &&
          !options.some((option) => option.value === stored)
        ) {
          options = [
            { value: stored, label: `（不明: ID ${stored}）` },
            ...options,
          ];
        }
      }
      rows.push({
        key: `plugin:${plugin.id}:${declaration.name}`,
        label: declaration.displayName,
        category,
        categoryInitiallyCollapsed: isPochi || undefined,
        keyLabel: key,
        description: declaration.description ?? "",
        editor: declaration.type,
        value: rowValue(declaration, stored),
        options,
        itemType: declaration.items,
        placeholder: declaration.placeholder,
        allowDefault:
          declaration.type === "boolean" ||
          declaration.type === "select",
        commit: (raw) => {
          const encoded = encodeEdited(declaration, raw);
          const next = { ...instruction };
          if (encoded === "") delete next[key];
          else next[key] = encoded;
          return saveInstruction(next);
        },
      });
    }
  }
  // The pochi category sits right after the main categories,
  // ahead of other plugin categories (the caller appends the
  // memo category last).
  const pochiRows = rows.filter((row) => row.category === "pochi");
  const otherRows = rows.filter((row) => row.category !== "pochi");
  return { rows: [...pochiRows, ...otherRows], declaredKeys };
}
