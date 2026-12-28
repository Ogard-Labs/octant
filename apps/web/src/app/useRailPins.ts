import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import type { ShellSettings } from "@octant/contracts/shell";
import { enabledModes } from "@octant/domain/mode-policy";
import { useMemo } from "react";
import { isScratchProject } from "../projects/scratchProject";
import type { useProjectController } from "../projects/useProjectController";
import { resolveRailPins } from "../shell/SidebarRail";
import { useRailPinSetter } from "../shell/useRailPinSetter";
import { sidebarProjects } from "./sidebarThreads";

export interface RailPins {
  /** The pinned Projects the rail draws, in the order they were pinned. */
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly pinnedIds: ReadonlySet<string>;
  /** The Projects a pin draws a tile for: active ones, in a mode that is on. */
  readonly pinnableIds: ReadonlySet<string>;
  readonly onChange: (projectId: ProjectId, pinned: boolean) => void;
}

const NO_PINS: ReadonlyArray<ProjectId> = [];

/**
 * The Projects pinned to the icon rail, held once for the window: the sidebar's
 * Project menu, the rail's own tiles and the Projects page all pin through one
 * setter, so a pin made in one place never drops a save still in flight from
 * another.
 */
export function useRailPins(input: {
  readonly settings:
    | Pick<ShellSettings, "textThreadsEnabled" | "folderThreadsEnabled" | "sidebarPinnedProjects">
    | undefined;
  readonly allProjects: ReadonlyArray<ProjectSummary>;
  readonly projectStatus: ReturnType<typeof useProjectController>["status"];
  readonly save: (
    sidebarPinnedProjects: ReadonlyArray<ProjectId>,
  ) => Promise<boolean | void> | boolean | void;
}): RailPins {
  const { settings, allProjects, projectStatus } = input;
  const saved = settings?.sidebarPinnedProjects ?? NO_PINS;
  const textThreadsEnabled = settings?.textThreadsEnabled ?? true;
  const folderThreadsEnabled = settings?.folderThreadsEnabled ?? true;
  // Pins are saved by Project id and resolve against every active Project, in
  // any mode: opening one is the same action as clicking it in the Projects
  // page, and a pin must survive a visit to a mode that does not list it. A pin
  // for a Project that no longer exists draws nothing, and is dropped from the
  // next saved list.
  const active = useMemo(
    () =>
      sidebarProjects(allProjects, enabledModes({ textThreadsEnabled, folderThreadsEnabled }))
        .active,
    [allProjects, textThreadsEnabled, folderThreadsEnabled],
  );
  // The Project list starts empty and is replaced wholesale on each load, so
  // only a "ready" list may prune pins; otherwise a pin saved during a load
  // would drop every other one.
  const completeProjectIds = useMemo(
    () =>
      projectStatus === "ready"
        ? new Set<string>(
            allProjects
              .filter((project) => !isScratchProject(project))
              .map((project) => project.id),
          )
        : undefined,
    [projectStatus, allProjects],
  );
  const onChange = useRailPinSetter<ProjectId>(saved, completeProjectIds, input.save);
  return useMemo(() => {
    const projects = resolveRailPins(saved, active);
    return {
      projects,
      pinnedIds: new Set(projects.map((project) => String(project.id))),
      pinnableIds: new Set(active.map((project) => String(project.id))),
      onChange,
    };
  }, [active, onChange, saved]);
}
