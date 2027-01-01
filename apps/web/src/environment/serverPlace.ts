import type { CodeCheckoutId } from "@octant/contracts";
import type { ProjectId } from "@octant/contracts/projects";
import {
  serverCodeProjectFor,
  useServerCodeProjects,
  type ServerCheckoutProject,
} from "../projects/serverProjectEntries";
import type { ThreadEnvironmentSummaryFacts } from "./ThreadEnvironmentPanel";

/**
 * Where a server Project's thread stands. This computer runs its turns and
 * reads nothing of its folder, so this is what the catalog of server Projects
 * says of it.
 */
export interface ServerPlace {
  readonly server: string;
  /** Unknown until the catalog has been read, and where its Project left it. */
  readonly project?: string;
  /** The folder on the server; unknown for a worktree the thread made of its own. */
  readonly folder?: string;
  readonly ownWorktree?: true;
}

const placeOf = (project: ServerCheckoutProject | undefined): ServerPlace => ({
  server: project?.serverName ?? "Server",
  ...(project === undefined
    ? {}
    : { project: project.name, folder: project.folder ?? project.location }),
});

/** A checkout on a server; a thread's own worktree is a checkout beside the Project's. */
export function useServerCheckoutPlace(
  thread: { readonly projectId: ProjectId; readonly checkoutId: CodeCheckoutId } | undefined,
): ServerPlace | undefined {
  const { projects } = useServerCodeProjects();
  if (thread === undefined) return undefined;
  const project = serverCodeProjectFor(projects, thread.projectId);
  const { folder, ...place } = placeOf(project);
  const projectCheckout = project?.codeBinding?.checkoutId;
  if (projectCheckout !== undefined && String(projectCheckout) !== String(thread.checkoutId)) {
    return { ...place, ownWorktree: true };
  }
  return folder === undefined ? place : { ...place, folder };
}

/** A folder thread's place, where its Project is on a server. */
export function useServerFolderPlace(
  thread:
    | { readonly projectId: ProjectId; readonly workingDirectory?: string | undefined }
    | undefined,
): ServerPlace | undefined {
  const { folderProjects } = useServerCodeProjects();
  const project = serverCodeProjectFor(folderProjects, thread?.projectId);
  if (project === undefined) return undefined;
  const { folder = "", ...place } = placeOf(project);
  const directory = thread?.workingDirectory ?? ".";
  return {
    ...place,
    folder: directory === "." ? folder : `${folder.replace(/[/\\]+$/, "")}/${directory}`,
  };
}

/** The panel's facts with the server's own in the places of this computer's. */
export function onServer(
  place: ServerPlace,
  facts: ThreadEnvironmentSummaryFacts,
): ThreadEnvironmentSummaryFacts {
  const label = place.project ?? facts.identity.label;
  const checkout = place.ownWorktree === true ? "Worktree" : undefined;
  return {
    identity: { ...facts.identity, label, detail: checkout ?? label, status: "available" },
    server: place.server,
    ...(checkout === undefined ? {} : { checkout }),
    ...(place.folder === undefined ? {} : { path: place.folder, workingLocation: place.folder }),
  };
}
