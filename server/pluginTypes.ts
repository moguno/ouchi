/** One parameter of a plugin action (migration 034): the portal
 * renders a small form from these declarations and sends the
 * values back with the action event. */
export interface PluginActionParam {
  name: string;
  label: string;
  type: "string" | "number" | "boolean" | "select" | "password";
  default?: string | number | boolean;
  options?: string[];
}

/** What a plugin action applies to. An action may declare
 * several kinds; the portal offers it on each matching surface
 * and the invocation carries the picked target as context. An
 * action without targets applies to the project as a whole. */
export type PluginActionTarget =
  | "project"
  | "device"
  | "device-management-interface"
  | "interface"
  | "service";

/** One action a plugin offers (migration 034), declared in its
 * join event and rendered by the portal as a button or a menu
 * entry. ouchi carries invocations without interpreting them. */
export interface PluginAction {
  id: string;
  label: string;
  icon?: string;
  presentation: "button" | "menu";
  params?: PluginActionParam[];
  targets?: PluginActionTarget[];
}

/** Property types a plugin may declare (2026-12-11). Values
 * live in the registry instruction layer as strings; the type
 * only drives the portal editor and its encoding. */
export type PluginPropertyType =
  | "string"
  | "number"
  | "boolean"
  | "select"
  | "color"
  | "icon"
  | "array"
  | "map";

/** Element/value types for array and map declarations. */
export type PluginPropertyItemType =
  | "string"
  | "number"
  | "boolean"
  | "select"
  | "color";

/** Entity kinds a property schema may target (entityType
 * vocabulary, plural). */
export type PluginPropertyTarget =
  | "projects"
  | "networks"
  | "devices"
  | "interfaces"
  | "services"
  | "relations";

/** One typed property a plugin declares for a target kind.
 * The registry key is the plugin name + "." + name. */
export interface PluginPropertyDeclaration {
  name: string;
  displayName: string;
  type: PluginPropertyType;
  description?: string;
  placeholder?: string;
  items?: PluginPropertyItemType;
  options?: { value: string; displayName: string }[];
  source?: PluginPropertyTarget;
  default?: unknown;
}

export type PluginPropertySchema = Partial<
  Record<PluginPropertyTarget, PluginPropertyDeclaration[]>
>;

export interface PluginRecord {
  id: number;
  /** Host port the plugin publishes; null for legacy rows whose
   * port could not be read across (migration 044) — registered
   * but undeliverable. */
  port: number | null;
  /** Unix socket file name inside the shared socket directory
   * (migration 060); delivery prefers it over the port when
   * the socket file exists. Null for port-only plugins. */
  socket: string | null;
  name: string | null;
  displayName: string | null;
  description: string | null;
  icon: string | null;
  settingsPort: number | null;
  settingsPath: string | null;
  actions: PluginAction[];
  propertySchema: PluginPropertySchema;
  createdAt: number;
}

export interface PluginInfoInput {
  name?: string;
  displayName?: string;
  description?: string;
  icon?: string;
  settingsPort?: number;
  settingsPath?: string;
  actions?: PluginAction[];
  propertySchema?: PluginPropertySchema;
}

/** The stored actions JSON is written by updatePluginInfo from
 * already-sanitized declarations; parsing stays defensive so a
 * hand-edited database cannot break the registry read. */
export function parsePluginActions(raw: string): PluginAction[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PluginAction[]) : [];
  } catch {
    return [];
  }
}

export function parsePluginPropertySchema(raw: string): PluginPropertySchema {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as PluginPropertySchema)
      : {};
  } catch {
    return {};
  }
}

