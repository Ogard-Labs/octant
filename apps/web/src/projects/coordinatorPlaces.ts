import {
  MAX_COORDINATOR_SCOPE_FOLDERS,
  MAX_COORDINATOR_SCOPE_PROJECTS,
  type CoordinatorChangeEffect,
  type CoordinatorPlaces,
} from "@octant/contracts";
import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { isScratchProject } from "./scratchProject";

type PlaceFolder = CoordinatorPlaces["folders"][number];

/** A Project a coordinator may be given, or one it was given that has closed since. */
export interface CoordinatorPlaceRow {
  readonly projectId: ProjectId;
  readonly name: string;
  readonly home: boolean;
  /** Why it cannot be chosen now. One already chosen can still be taken out. */
  readonly closed?: string;
  /** The folders a person approved in it beside its main one. */
  readonly folders: ReadonlyArray<{
    readonly folderId: PlaceFolder["folderId"];
    readonly label: string;
  }>;
}

export const NO_PLACES: CoordinatorPlaces = { projectIds: [], folders: [] };

const same = (left: string, right: string) => String(left) === String(right);

/**
 * The places as they hold for this home Project: the home is never listed, and
 * a folder stands only with its Project. A draft that moves to another Project
 * keeps what still fits.
 */
export function placesFrom(home: ProjectId, places: CoordinatorPlaces): CoordinatorPlaces {
  const projectIds = places.projectIds.filter((id) => !same(id, home));
  return {
    projectIds,
    folders: places.folders.filter((folder) =>
      [home, ...projectIds].some((id) => same(id, folder.projectId)),
    ),
  };
}

export function samePlaces(left: CoordinatorPlaces, right: CoordinatorPlaces): boolean {
  const key = (places: CoordinatorPlaces) =>
    JSON.stringify([
      places.projectIds.map(String).sort(),
      places.folders.map((folder) => String(folder.folderId)).sort(),
    ]);
  return key(left) === key(right);
}

/**
 * The home Project first, then every Code Project of this computer by name. The
 * host checks each one again as the places are saved.
 */
export function coordinatorPlaceRows(input: {
  readonly home: ProjectId;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly places: CoordinatorPlaces;
}): ReadonlyArray<CoordinatorPlaceRow> {
  const { home, places } = input;
  const rows = input.projects.flatMap((project): CoordinatorPlaceRow[] => {
    if (project.type !== THREAD_ROUTE.checkout) return [];
    const isHome = same(project.id, home);
    const chosen = places.projectIds.some((id) => same(id, project.id));
    const archived = project.lifecycle !== "active";
    if (!isHome && !chosen && (archived || isScratchProject(project))) return [];
    const closed = isHome
      ? undefined
      : archived
        ? "Archived. No work starts here."
        : project.crossProjectThreadReads === "disabled"
          ? "Keeps agents in other Projects out."
          : undefined;
    return [
      {
        projectId: project.id,
        name: project.name,
        home: isHome,
        ...(closed === undefined ? {} : { closed }),
        folders: folderRows(project.id, project.workingFolders ?? [], places),
      },
    ];
  });
  const missing = places.projectIds
    .filter((id) => !rows.some((row) => same(row.projectId, id)))
    .map((projectId) => ({
      projectId,
      name: "A Project this window does not show",
      home: false,
      closed: "No work starts here while it is closed.",
      folders: folderRows(projectId, [], places),
    }));
  const named = rows.sort(
    (left, right) => Number(right.home) - Number(left.home) || left.name.localeCompare(right.name),
  );
  return [...named, ...missing];
}

function folderRows(
  projectId: ProjectId,
  approved: ReadonlyArray<{
    readonly id: PlaceFolder["folderId"];
    readonly label: string;
    readonly kind: "main" | "extra";
  }>,
  places: CoordinatorPlaces,
): CoordinatorPlaceRow["folders"] {
  const extra = approved
    .filter((folder) => folder.kind === "extra")
    .map((folder) => ({ folderId: folder.id, label: folder.label }));
  // One chosen earlier and no longer approved stays listed, so it can be taken out.
  const gone = places.folders
    .filter(
      (folder) =>
        same(folder.projectId, projectId) &&
        !extra.some((entry) => same(entry.folderId, folder.folderId)),
    )
    .map((folder) => ({ folderId: folder.folderId, label: "Folder no longer approved" }));
  return [...extra, ...gone];
}

/** Ticks or unticks a Project. Its folders go with it. */
export function toggleProject(places: CoordinatorPlaces, projectId: ProjectId): CoordinatorPlaces {
  return places.projectIds.some((id) => same(id, projectId))
    ? {
        projectIds: places.projectIds.filter((id) => !same(id, projectId)),
        folders: places.folders.filter((folder) => !same(folder.projectId, projectId)),
      }
    : { ...places, projectIds: [...places.projectIds, projectId] };
}

export function toggleFolder(places: CoordinatorPlaces, folder: PlaceFolder): CoordinatorPlaces {
  const others = places.folders.filter((entry) => !same(entry.folderId, folder.folderId));
  return {
    ...places,
    folders: others.length < places.folders.length ? others : [...others, folder],
  };
}

export const projectsFull = (places: CoordinatorPlaces) =>
  places.projectIds.length >= MAX_COORDINATOR_SCOPE_PROJECTS;
export const foldersFull = (places: CoordinatorPlaces) =>
  places.folders.length >= MAX_COORDINATOR_SCOPE_FOLDERS;

/** Where the workers may start, in one sentence: at most three Projects by name, then counts. */
export function placesSentence(
  rows: ReadonlyArray<CoordinatorPlaceRow>,
  places: CoordinatorPlaces,
): string {
  const names = rows
    .filter((row) => row.home || places.projectIds.some((id) => same(id, row.projectId)))
    .map((row) => row.name);
  const named = names.length > 3 ? names.slice(0, 2) : names;
  const parts = [
    ...named,
    ...(names.length > named.length
      ? [`${String(names.length - named.length)} more Projects`]
      : []),
    ...(places.folders.length === 0
      ? []
      : [`${String(places.folders.length)} ${places.folders.length === 1 ? "folder" : "folders"}`]),
  ];
  const last = parts.at(-1) ?? "";
  return `Workers may start in ${
    parts.length < 2 ? last : `${parts.slice(0, -1).join(", ")} and ${last}`
  }.`;
}

/** What a change does to work already given out, one heading for each kind. */
export const EFFECT_HEADINGS: ReadonlyArray<{
  readonly kind: CoordinatorChangeEffect["kind"];
  readonly heading: string;
}> = [
  { kind: "worker-goes-on", heading: "Keep working until they finish" },
  {
    kind: "approval-held",
    heading: "Go on hold. You approved these, and they need a new approval",
  },
  { kind: "proposal-held", heading: "Go on hold until you resume them" },
  { kind: "start-cancelled", heading: "Cancelled before they started" },
  { kind: "done-when-unmet", heading: "No longer count toward Done when" },
  { kind: "done-when-cleared", heading: "Done when is cleared" },
  { kind: "thread-released", heading: "Handed back to you" },
];
