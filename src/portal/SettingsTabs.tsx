import type { ReactNode } from "react";

export interface SettingsTabDef {
  id: string;
  label: string;
}

interface SettingsTabsProps {
  tabs: SettingsTabDef[];
  activeTab: string;
  onChange: (tabId: string) => void;
}

/**
 * Tab strip inside an entity settings dialog. The first tab is
 * always the required basic form; the remaining tabs carry the
 * settings that used to live in their own dialogs, named after the
 * buttons that opened them.
 */
interface SettingsPaneProps {
  active: boolean;
  children: ReactNode;
}

/**
 * One tab's content inside a settings dialog. All panes stay mounted
 * and are stacked on top of each other (see .ouchi-settings-panes in
 * the stylesheet), so the dialog's height is always the tallest
 * pane's height and does not jump when the tab changes. Inactive
 * panes are hidden and inert: not visible, not focusable, and barred
 * from form validation, exactly as if they were unmounted.
 */
export function SettingsPane({ active, children }: SettingsPaneProps) {
  return (
    <div
      aria-hidden={!active}
      className={`ouchi-settings-pane${active ? " is-active" : ""}`}
      inert={!active}
    >
      {children}
    </div>
  );
}

export function SettingsTabs({
  tabs,
  activeTab,
  onChange,
}: SettingsTabsProps) {
  return (
    <div aria-label="設定の種類" className="ouchi-settings-tabs" role="tablist">
      {tabs.map((tab) => (
        <button
          aria-selected={tab.id === activeTab}
          className="ouchi-settings-tab"
          key={tab.id}
          onClick={() => onChange(tab.id)}
          role="tab"
          type="button"
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}
