import type { SidebarRowLayouts } from "@octant/contracts";
import type { SidebarRowLayoutView } from "@octant/domain";
import { useContext, useEffect, useRef } from "react";
import { useSidebarRowPreviewThreads } from "../projects/SidebarRowCustomizer";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";
import { SidebarRowLayoutEditor, type SidebarRowPreviewThread } from "./SidebarRowLayoutDialog";
import { SidebarRowPreviewSourceContext } from "./sidebarRowPreviewSource";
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

const NO_THREADS: ReadonlyArray<ChatThreadNavigationItem> = [];

/**
 * Settings › Sidebar › Thread rows: the row layout editor on the page itself,
 * for Activity & Status and for Projects, drawn as the sidebar's dialog draws
 * it. Two preview cards each opened the editor as a dialog over the Settings
 * sheet before, a second panel in front of the one being edited.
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
  const source = useContext(SidebarRowPreviewSourceContext);
  const sidebarThreads = useSidebarRowPreviewThreads(
    source?.threads ?? NO_THREADS,
    Date.now(),
    undefined,
    (thread) =>
      (thread.projectId === undefined
        ? undefined
        : source?.projectNames.get(String(thread.projectId))) ?? "No Project",
  );
  const previewThreads = props.previewThreads ?? sidebarThreads;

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
        previewThreads={previewThreads}
        layouts={props.value}
        onChange={props.onChange}
        placement="page"
      />
    </div>
  );
}
