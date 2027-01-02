import {
  MAX_COORDINATOR_SCOPE_REMOVED,
  type CoordinatorPlaces,
  type CoordinatorScope,
  type CoordinatorScopeProject,
} from "@octant/contracts";

/**
 * Where a coordinator may send work (docs/design/coordinator-threads.md,
 * Projects and folders). The scope a person recorded names the destinations.
 * It grants no access, so the host asks here again each time one is used. The
 * server gathers the facts and acts on the decision.
 */

/** The parts of a coordinator's record that say where it works. */
export interface CoordinatorPlace {
  readonly id: string;
  readonly projectId: string;
  readonly coordinatorScope?: CoordinatorScope | undefined;
}

/** What the host reads now of a Project a coordinator works in. */
export interface CoordinatorScopeProjectFacts {
  readonly projectId: string;
  /** An active Code Project on this computer that is not a scratch Project. */
  readonly available: boolean;
  /** Its person lets agents in other Projects work with threads there. */
  readonly openToOtherProjects: boolean;
  /** The ids of the extra folders approved there now. */
  readonly approvedFolderIds: ReadonlyArray<string>;
}

export interface CoordinatorScopeModel {
  readonly providerInstanceId: string;
  readonly modelId: string;
}

export type CoordinatorDestinationClosedReason =
  | "project-unavailable"
  | "agents-off"
  | "provider-rule";

export type CoordinatorDestinationDecision =
  | {
      readonly status: "ok";
      /** The entry the work goes under: the folder's, else the Project's. Home has none. */
      readonly entryId?: string;
    }
  | { readonly status: "out-of-scope" }
  | {
      readonly status: "closed";
      readonly reason: CoordinatorDestinationClosedReason;
      /** The Project that closes it: the destination, or the one whose provider rule refuses. */
      readonly projectId: string;
    }
  | { readonly status: "folder-gone" };

/** Whether a set of places holds a destination. The home Project itself always does. */
export function placesHold(
  homeProjectId: string,
  places: CoordinatorPlaces,
  destination: { readonly projectId: string; readonly folderId?: string | undefined },
): boolean {
  const projectId = String(destination.projectId);
  return (
    (projectId === String(homeProjectId) || places.projectIds.some((id) => id === projectId)) &&
    (destination.folderId === undefined ||
      places.folders.some(
        (folder) =>
          String(folder.projectId) === projectId &&
          String(folder.folderId) === destination.folderId,
      ))
  );
}

/** The places a coordinator's record holds now, the way a person names them. */
export function coordinatorPlaces(scope: CoordinatorScope | undefined): CoordinatorPlaces {
  return {
    projectIds: (scope?.projects ?? []).map((entry) => entry.projectId),
    folders: (scope?.folders ?? []).map(({ projectId, folderId }) => ({ projectId, folderId })),
  };
}

/**
 * The record after a person saves their places. A Project or folder that stays
 * keeps its entry. One that is added gets a new entry, also when it was removed before,
 * so nothing queued under the old one counts as approved. A removed Project
 * stays on record while there is room: one with an open worker is kept before
 * one without, and then the newest.
 */
export function nextCoordinatorScope(input: {
  readonly current: CoordinatorScope | undefined;
  readonly places: CoordinatorPlaces;
  readonly newEntryId: () => CoordinatorScopeProject["entryId"];
  readonly now: CoordinatorScopeProject["addedAt"];
  readonly openWorkerProjectIds: ReadonlyArray<string>;
}): CoordinatorScope | undefined {
  const { current, places } = input;
  const before = current?.projects ?? [];
  const wanted = new Set(places.projectIds.map(String));
  const projects = places.projectIds.map(
    (projectId) =>
      before.find((entry) => entry.projectId === projectId) ?? {
        projectId,
        entryId: input.newEntryId(),
        addedAt: input.now,
      },
  );
  const folders = places.folders.map(
    (folder) =>
      (current?.folders ?? []).find((entry) => entry.folderId === folder.folderId) ?? {
        ...folder,
        entryId: input.newEntryId(),
        addedAt: input.now,
      },
  );
  const removed = [
    ...(current?.removed ?? []).filter((entry) => !wanted.has(String(entry.projectId))),
    ...before
      .filter((entry) => !wanted.has(String(entry.projectId)))
      .map(({ projectId, entryId }) => ({ projectId, entryId, removedAt: input.now })),
  ];
  const busy = new Set(input.openWorkerProjectIds.map(String));
  while (removed.length > MAX_COORDINATOR_SCOPE_REMOVED) {
    const idle = removed.findIndex((entry) => !busy.has(String(entry.projectId)));
    removed.splice(Math.max(idle, 0), 1);
  }
  if (projects.length === 0 && folders.length === 0 && removed.length === 0) {
    return undefined;
  }
  return {
    projects,
    ...(folders.length === 0 ? {} : { folders }),
    ...(removed.length === 0 ? {} : { removed }),
  };
}

/** Whether a person lets this coordinator work outside its home Project now. */
export function coordinatorSpansProjects(place: CoordinatorPlace): boolean {
  return (place.coordinatorScope?.projects ?? []).some(
    (entry) => String(entry.projectId) !== String(place.projectId),
  );
}

/** The home Project first, then every other Project in the scope, each once. */
export function coordinatorScopeProjects(place: CoordinatorPlace): ReadonlyArray<string> {
  return [
    ...new Set([
      String(place.projectId),
      ...(place.coordinatorScope?.projects ?? []).map((entry) => String(entry.projectId)),
    ]),
  ];
}

/**
 * Whether a thread the coordinator started still belongs to it: in the home
 * Project, in one in scope, or in one a person removed while the worker was
 * there. A worker moved anywhere else, and every worker outside the home
 * Project after Stop coordinating dropped the scope, does not.
 */
export function workerBelongsToCoordinator(
  worker: { readonly projectId: string; readonly coordinatorThreadId?: string | undefined },
  place: CoordinatorPlace,
): boolean {
  if (
    worker.coordinatorThreadId === undefined ||
    String(worker.coordinatorThreadId) !== String(place.id)
  ) {
    return false;
  }
  const projectId = String(worker.projectId);
  return (
    projectId === String(place.projectId) ||
    [...(place.coordinatorScope?.projects ?? []), ...(place.coordinatorScope?.removed ?? [])].some(
      (entry) => String(entry.projectId) === projectId,
    )
  );
}

/**
 * The Projects whose provider rule every model in the assignment must pass.
 * One Project alone keeps its own rule, checked where it always was, so this
 * is empty for it. A removed Project counts while a worker is still open
 * there, since what it learns still reaches the coordinator.
 */
export function coordinatorRuleProjects(
  place: CoordinatorPlace,
  openWorkerProjectIds: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const removed = new Set(
    (place.coordinatorScope?.removed ?? []).map((entry) => String(entry.projectId)),
  );
  const lingering = openWorkerProjectIds.map(String).filter((id) => removed.has(id));
  const projects = new Set([...coordinatorScopeProjects(place), ...lingering]);
  return projects.size === 1 ? [] : [...projects];
}

/** The first Project in the assignment whose provider rule refuses one of the models. */
export function coordinatorModelRefusal(input: {
  readonly projectIds: ReadonlyArray<string>;
  readonly models: ReadonlyArray<CoordinatorScopeModel>;
  readonly admits: (projectId: string, model: CoordinatorScopeModel) => boolean;
}): { readonly projectId: string; readonly model: CoordinatorScopeModel } | undefined {
  for (const projectId of input.projectIds) {
    for (const model of input.models) {
      if (!input.admits(projectId, model)) return { projectId, model };
    }
  }
  return undefined;
}

/** Why another Project is shut to a coordinator now, whatever its scope says. */
export function coordinatorProjectClosed(
  facts: CoordinatorScopeProjectFacts | undefined,
): Exclude<CoordinatorDestinationClosedReason, "provider-rule"> | undefined {
  if (facts === undefined || !facts.available) return "project-unavailable";
  return facts.openToOtherProjects ? undefined : "agents-off";
}

/**
 * Whether new work may go to a Project and folder now. The home Project keeps
 * its own checks, which the caller already runs. Another Project must stand in
 * the scope, be open, and share its assignment's models with every Project in
 * it.
 */
export function decideCoordinatorDestination(input: {
  readonly place: CoordinatorPlace;
  readonly projectId: string;
  readonly folderId?: string | undefined;
  /** What the host reads of the destination now; absent when it has no such Project. */
  readonly destination: CoordinatorScopeProjectFacts | undefined;
  /** From {@link coordinatorRuleProjects}. */
  readonly ruleProjectIds: ReadonlyArray<string>;
  readonly models: ReadonlyArray<CoordinatorScopeModel>;
  readonly admits: (projectId: string, model: CoordinatorScopeModel) => boolean;
}): CoordinatorDestinationDecision {
  const projectId = String(input.projectId);
  const away = projectId !== String(input.place.projectId);
  const entry = (input.place.coordinatorScope?.projects ?? []).find(
    (candidate) => String(candidate.projectId) === projectId,
  );
  if (away) {
    if (entry === undefined) return { status: "out-of-scope" };
    const reason = coordinatorProjectClosed(input.destination);
    if (reason !== undefined) return { status: "closed", reason, projectId };
  }
  const refusal = coordinatorModelRefusal({
    projectIds: input.ruleProjectIds,
    models: input.models,
    admits: input.admits,
  });
  if (refusal !== undefined) {
    return { status: "closed", reason: "provider-rule", projectId: refusal.projectId };
  }
  const chosen =
    input.folderId === undefined
      ? undefined
      : (input.place.coordinatorScope?.folders ?? []).find(
          (folder) =>
            String(folder.projectId) === projectId && String(folder.folderId) === input.folderId,
        );
  if (input.folderId !== undefined) {
    if (chosen === undefined) return { status: "out-of-scope" };
    if (!(input.destination?.approvedFolderIds ?? []).includes(input.folderId)) {
      return { status: "folder-gone" };
    }
  }
  const entryId = chosen?.entryId ?? (away ? entry?.entryId : undefined);
  return { status: "ok", ...(entryId === undefined ? {} : { entryId: String(entryId) }) };
}
