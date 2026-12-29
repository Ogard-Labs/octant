import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ProjectSummary } from "@octant/contracts/projects";
import { filterSidebarCoordinatorThreads } from "../checkout/coordinatorWorkerListing";
import {
  DEFAULT_SIDEBAR_COORDINATOR_VISIBILITY,
  type SidebarCoordinatorVisibility,
} from "../shell/coordinatorFilter";
import { isScratchProject } from "../projects/scratchProject";
import type { ServerCheckoutProjects } from "../projects/serverProjectEntries";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import type { ThreadSearchThread } from "../shell/threadSearchViewModel";
import type { ShellNavigationModel } from "./shellNavigationModel";

type SidebarThread = ThreadNavigationItem & { readonly mode: ThreadRoute };

/** Keep the host binding of scratch threads, but never offer their folders as Projects. */
export function sidebarProjects(
  all: ReadonlyArray<ProjectSummary>,
  modes: ReadonlyArray<ThreadRoute>,
) {
  const inModes = all.filter((project) => modes.includes(project.type));
  const listed = inModes.filter((project) => !isScratchProject(project));
  const authorizedScratchProjectIds = new Set(
    inModes
      .filter(
        (project) =>
          isScratchProject(project) &&
          (project.lifecycle === "active" || project.lifecycle === "archived"),
      )
      .map((project) => String(project.id)),
  );
  return {
    active: listed.filter((project) => project.lifecycle === "active"),
    archived: listed.filter((project) => project.lifecycle === "archived"),
    authorizedScratchProjectIds,
  };
}

/**
 * Only ordinary navigation rows enter the list. Paired computers have a
 * separate reader and opener. A server Project's rows belong under that
 * server even when the focused pane belongs to another kind.
 */
export function sidebarThreads(input: {
  readonly readyModes: ReadonlyArray<ThreadRoute>;
  readonly navigation: Pick<
    ShellNavigationModel,
    | "markedFolderlessThreadNavigation"
    | "folderProjectThreads"
    | "folderSidebarThreads"
    | "checkoutSidebarThreads"
    | "hiddenAttentionWorkers"
    | "withProviderMark"
  >;
  readonly server: Pick<
    ServerCheckoutProjects,
    "projects" | "folderProjects" | "allProjects" | "catalog"
  >;
  readonly allProjects: ReadonlyArray<ProjectSummary>;
  readonly coordinators: boolean;
  readonly coordinatorVisibility?: SidebarCoordinatorVisibility | undefined;
}) {
  const { navigation, server, readyModes } = input;
  const visibility = input.coordinatorVisibility ?? DEFAULT_SIDEBAR_COORDINATOR_VISIBILITY;
  const serverProjects = [
    ...(readyModes.includes(THREAD_ROUTE.checkout) ? server.projects : []),
    ...(readyModes.includes(THREAD_ROUTE.folder) ? server.folderProjects : []),
  ];
  const serverIds = new Set(
    [...server.projects, ...server.folderProjects, ...(server.allProjects ?? [])].map((project) =>
      String(project.projectId),
    ),
  );
  const localIds = new Set<string>(input.allProjects.map((project) => project.id));
  const sources = {
    [THREAD_ROUTE.text]: navigation.markedFolderlessThreadNavigation,
    [THREAD_ROUTE.folder]: navigation.folderSidebarThreads ?? navigation.folderProjectThreads,
    [THREAD_ROUTE.checkout]: navigation.checkoutSidebarThreads,
  };
  const local: SidebarThread[] = [];
  const remote: SidebarThread[] = [];
  for (const mode of readyModes) {
    const rows = filterSidebarCoordinatorThreads(sources[mode], {
      onlyCoordinators: input.coordinators,
      showProjectConversations: visibility.projectConversations,
      showNamedCoordinators: visibility.namedCoordinators,
    });
    for (const row of rows) {
      const thread = {
        ...(mode === THREAD_ROUTE.text ? row : navigation.withProviderMark(row)),
        mode,
      };
      if (row.projectId !== undefined && serverIds.has(row.projectId)) {
        remote.push(thread);
      } else if (
        row.projectId === undefined ||
        localIds.has(row.projectId) ||
        (server.catalog !== "loading" && server.catalog !== "failed")
      ) {
        // Until the catalog answers, an unknown Project could be on a server.
        local.push(thread);
      }
    }
  }
  const hiddenAttentionWorkers: SidebarThread[] = [];
  for (const row of navigation.hiddenAttentionWorkers ?? []) {
    if (row.mode === undefined || !readyModes.includes(row.mode)) continue;
    const thread: SidebarThread = {
      ...(row.mode === THREAD_ROUTE.text ? row : navigation.withProviderMark(row)),
      mode: row.mode,
    };
    if (row.projectId !== undefined && serverIds.has(row.projectId)) continue;
    if (
      row.projectId === undefined ||
      localIds.has(row.projectId) ||
      (server.catalog !== "loading" && server.catalog !== "failed")
    ) {
      hiddenAttentionWorkers.push(thread);
    }
  }
  return { local, remote, serverProjects, hiddenAttentionWorkers };
}

export function sidebarSearchRows(
  threads: ReadonlyArray<SidebarThread>,
  projectIds: ReadonlyArray<string> | undefined,
) {
  const scope = projectIds === undefined ? undefined : new Set(projectIds);
  const titles: ThreadSearchThread[] = [];
  const states = new Map<string, SidebarThread>();
  for (const thread of threads) {
    if (thread.projectConversation === true) continue;
    if (scope !== undefined && (thread.projectId === undefined || !scope.has(thread.projectId))) {
      continue;
    }
    titles.push({
      mode: thread.mode,
      threadId: thread.threadId,
      title: thread.title,
      ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
      lifecycle: "active",
      ...(thread.updatedAt === undefined ? {} : { updatedAt: thread.updatedAt }),
    });
    states.set(`${thread.mode}:${thread.threadId}`, thread);
  }
  return { titles, states };
}
