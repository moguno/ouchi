import { resetPluginProperties } from "./apiClient";

// Registry reset wiring (2026-12-09): the per-plugin reset on the
// registry tab is an API-mode-only operation (it deletes stored
// keys immediately and notifies the plugin), while the entity
// dialogs are shared with the YAML/demo data sources. Like the
// plugin-action store, the capability is configured once by
// OuchiPortal; dialogs simply ask whether a handler exists.

export type RegistryResetHandler = (
  entityType: string,
  entityId: number,
  plugin: string,
) => Promise<number>;

let handler: RegistryResetHandler | null = null;

export function configureRegistryReset(enabled: boolean): void {
  handler = enabled
    ? async (entityType, entityId, plugin) =>
        (await resetPluginProperties(entityType, entityId, plugin)).deleted
    : null;
}

export function registryResetHandler(): RegistryResetHandler | null {
  return handler;
}

/** The plugin name a registry key belongs to: its first
 * dot-separated segment (the whole key when it has no dot). */
export function registryKeyPlugin(key: string): string {
  const dot = key.indexOf(".");
  return dot === -1 ? key : key.slice(0, dot);
}
