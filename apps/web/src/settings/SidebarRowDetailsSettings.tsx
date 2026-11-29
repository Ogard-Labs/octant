import type { SidebarRowLayouts } from "@octant/contracts";
import type { SidebarRowLayoutView } from "@octant/domain";
import { useEffect, useRef, useState } from "react";
import { SlidersHorizontal } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { SidebarRowLayoutDialog, SidebarRowPreviewList } from "./SidebarRowLayoutDialog";
import "../styles/sidebar-row-layout.css";

const VIEW_CARDS: ReadonlyArray<{
  readonly view: SidebarRowLayoutView;
  readonly label: string;
  readonly settingId: string;
}> = [
  { view: "activity", label: "Activity & Status", settingId: "sidebar-activity-rows" },
  { view: "projects", label: "Projects", settingId: "sidebar-projects-rows" },
];

function heightSummary(mode: SidebarRowLayouts[SidebarRowLayoutView]["rowHeight"]): string {
  return mode === "uniform" ? "Same height" : "Fit each thread";
}

function targetViewForSetting(
  focusedSetting: string | undefined,
): SidebarRowLayoutView | undefined {
  if (focusedSetting === undefined) return undefined;
  if (
    focusedSetting === "sidebar-activity-rows" ||
    focusedSetting.startsWith("sidebar-activity-")
  ) {
    return "activity";
  }
  if (
    focusedSetting === "sidebar-projects-rows" ||
    focusedSetting.startsWith("sidebar-projects-")
  ) {
    return "projects";
  }
  return undefined;
}

/**
 * Settings › Sidebar › Thread rows: live preview cards for Activity & Status
 * and Projects, each opening the slot-based row layout customizer.
 */
export function SidebarRowDetailsSettings(props: {
  readonly value: SidebarRowLayouts;
  readonly onChange: (next: SidebarRowLayouts) => void;
  /** A search result or legacy deep link named one list: focus its Customize action. */
  readonly focusedSetting?: string | undefined;
}) {
  const [openView, setOpenView] = useState<SidebarRowLayoutView | undefined>();
  const activityButtonRef = useRef<HTMLButtonElement>(null);
  const projectsButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const target = targetViewForSetting(props.focusedSetting);
    if (target === undefined) return;
    const button = target === "activity" ? activityButtonRef.current : projectsButtonRef.current;
    if (button === null) return;
    button.focus();
    button.scrollIntoView?.({ block: "center" });
  }, [props.focusedSetting]);

  return (
    <div className="sidebar-row-settings-summary">
      <div className="sidebar-row-settings-summary__grid">
        {VIEW_CARDS.map(({ view, label, settingId }) => {
          const layout = props.value[view];
          const buttonRef = view === "activity" ? activityButtonRef : projectsButtonRef;
          return (
            <div className="sidebar-row-settings-summary__card" key={view}>
              <div className="sidebar-row-settings-summary__head">
                <div>
                  <div className="sidebar-row-settings-summary__name">{label}</div>
                  <div className="sidebar-row-settings-summary__meta">
                    {heightSummary(layout.rowHeight)}
                  </div>
                </div>
                <OctantButton
                  aria-label={`Customize ${label} rows`}
                  data-setting-id={settingId}
                  onClick={() => setOpenView(view)}
                  ref={buttonRef}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  <SlidersHorizontal aria-hidden="true" size={12} />
                  Customize…
                </OctantButton>
              </div>
              <div className="sidebar-row-settings-summary__preview">
                <SidebarRowPreviewList count={2} layout={layout} view={view} />
              </div>
            </div>
          );
        })}
      </div>
      <OctantDialogPresence>
        {openView === undefined ? null : (
          <SidebarRowLayoutDialog
            initialView={openView}
            layouts={props.value}
            onChange={props.onChange}
            onClose={() => setOpenView(undefined)}
            open
            restoreFocus={openView === "activity" ? activityButtonRef : projectsButtonRef}
          />
        )}
      </OctantDialogPresence>
    </div>
  );
}
