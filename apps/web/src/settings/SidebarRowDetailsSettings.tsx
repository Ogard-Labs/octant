import type { SidebarRowLayouts } from "@octant/contracts";
import type { SidebarRowLayoutView } from "@octant/domain";
import { useEffect, useRef } from "react";
import { SidebarRowLayoutEditor, type SidebarRowPreviewThread } from "./SidebarRowLayoutDialog";
import "../styles/sidebar-row-layout.css";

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
 * Settings › Sidebar › Thread rows: the row layout editor on the page itself,
 * for Activity & Status and for Projects, with its preview beside it. Two
 * preview cards each opened the editor as a dialog over the Settings sheet
 * before, a second panel in front of the one being edited.
 */
export function SidebarRowDetailsSettings(props: {
  readonly value: SidebarRowLayouts;
  readonly onChange: (next: SidebarRowLayouts) => void;
  /** A search result or legacy deep link named one list: show it and focus its button. */
  readonly focusedSetting?: string | undefined;
  readonly previewThreads?: ReadonlyArray<SidebarRowPreviewThread> | undefined;
}) {
  const root = useRef<HTMLDivElement>(null);
  const target = targetViewForSetting(props.focusedSetting);

  useEffect(() => {
    if (target === undefined) return;
    const button = root.current?.querySelector<HTMLElement>(
      `[data-setting-id="sidebar-${target}-rows"]`,
    );
    if (button === null || button === undefined) return;
    button.focus();
    button.scrollIntoView?.({ block: "center" });
  }, [target]);

  return (
    <div ref={root}>
      <SidebarRowLayoutEditor
        {...(target === undefined ? {} : { initialView: target })}
        {...(props.previewThreads === undefined ? {} : { previewThreads: props.previewThreads })}
        layouts={props.value}
        onChange={props.onChange}
        placement="page"
      />
    </div>
  );
}
