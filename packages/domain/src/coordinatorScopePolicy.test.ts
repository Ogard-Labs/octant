import { describe, expect, it } from "vitest";
import { MAX_COORDINATOR_SCOPE_REMOVED } from "@octant/contracts";
import {
  coordinatorPlaces,
  coordinatorRuleProjects,
  coordinatorScopeProjects,
  coordinatorSpansProjects,
  decideCoordinatorDestination,
  nextCoordinatorScope,
  placesHold,
  workerBelongsToCoordinator,
  type CoordinatorPlace,
  type CoordinatorScopeProjectFacts,
} from "./coordinatorScopePolicy";

const HOME = "10000000-0000-4000-8000-000000000001";
const AWAY = "10000000-0000-4000-8000-000000000002";
const THIRD = "10000000-0000-4000-8000-000000000003";
const ENTRY = "20000000-0000-4000-8000-000000000002";
const FOLDER = `folder_${"a".repeat(64)}`;
const at = "2026-12-30T10:00:00.000Z";
const model = { providerInstanceId: "p1", modelId: "m1" };

const place = (scope?: unknown): CoordinatorPlace => ({
  id: "coordinator",
  projectId: HOME,
  ...(scope === undefined
    ? {}
    : { coordinatorScope: scope as CoordinatorPlace["coordinatorScope"] }),
});
const spanning = place({ projects: [{ projectId: AWAY, entryId: ENTRY, addedAt: at }] });
const open = (
  projectId: string,
  over: Partial<CoordinatorScopeProjectFacts> = {},
): CoordinatorScopeProjectFacts => ({
  projectId,
  available: true,
  openToOtherProjects: true,
  approvedFolderIds: [],
  ...over,
});
const decide = (over: Partial<Parameters<typeof decideCoordinatorDestination>[0]> = {}) =>
  decideCoordinatorDestination({
    place: spanning,
    projectId: AWAY,
    destination: open(AWAY),
    ruleProjectIds: [HOME, AWAY],
    models: [model],
    admits: () => true,
    ...over,
  });

describe("coordinator destinations", () => {
  it("sends work to a Project in scope under its current entry", () => {
    expect(decide()).toEqual({ status: "ok", entryId: ENTRY });
  });

  it("keeps a coordinator without a scope in its home Project", () => {
    expect(decide({ place: place() })).toEqual({ status: "out-of-scope" });
    expect(
      decide({ place: place(), projectId: HOME, destination: undefined, ruleProjectIds: [] }),
    ).toEqual({ status: "ok" });
    expect(coordinatorSpansProjects(place())).toBe(false);
    expect(coordinatorRuleProjects(place(), [HOME])).toEqual([]);
  });

  it("refuses a Project a person removed", () => {
    const removed = place({
      projects: [],
      removed: [{ projectId: AWAY, entryId: ENTRY, removedAt: at }],
    });
    expect(decide({ place: removed })).toEqual({ status: "out-of-scope" });
    expect(coordinatorSpansProjects(removed)).toBe(false);
  });

  it.each([
    ["a missing Project", undefined, "project-unavailable"],
    ["an archived or scratch Project", open(AWAY, { available: false }), "project-unavailable"],
    [
      "a Project closed to agents elsewhere",
      open(AWAY, { openToOtherProjects: false }),
      "agents-off",
    ],
  ] as const)("is closed for %s", (_name, destination, reason) => {
    expect(decide({ destination })).toEqual({ status: "closed", reason, projectId: AWAY });
  });

  it("holds every model to the provider rule of every Project in scope, at home too", () => {
    const admits = (projectId: string) => projectId !== AWAY;
    expect(decide({ projectId: HOME, destination: open(HOME), admits })).toEqual({
      status: "closed",
      reason: "provider-rule",
      projectId: AWAY,
    });
    expect(decide({ admits: (projectId) => projectId !== HOME })).toEqual({
      status: "closed",
      reason: "provider-rule",
      projectId: HOME,
    });
  });

  it("begins in a chosen folder only while it is chosen and approved", () => {
    const withFolder = place({
      projects: [],
      folders: [{ projectId: HOME, folderId: FOLDER }],
    });
    const at = { place: withFolder, projectId: HOME, folderId: FOLDER, ruleProjectIds: [] };
    expect(decide({ ...at, destination: open(HOME, { approvedFolderIds: [FOLDER] }) })).toEqual({
      status: "ok",
    });
    expect(decide({ ...at, destination: open(HOME) })).toEqual({ status: "folder-gone" });
    expect(decide({ ...at, place: place(), destination: open(HOME) })).toEqual({
      status: "out-of-scope",
    });
    expect(coordinatorSpansProjects(withFolder)).toBe(false);
  });
});

describe("the record after a person saves their places", () => {
  const id = (group: string, n: number) =>
    `${group}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const next = (current: unknown, projectIds: string[], open: string[] = []) => {
    let entries = 0;
    return nextCoordinatorScope({
      current: current as never,
      places: { projectIds, folders: [] } as never,
      newEntryId: () => id("9", (entries += 1)) as never,
      now: at as never,
      openWorkerProjectIds: open,
    });
  };

  it("keeps an entry that stays, and gives one that comes back a new one", () => {
    const first = next(undefined, [AWAY]);
    expect(next(first, [AWAY, THIRD])?.projects[0]).toEqual(first?.projects[0]);
    const removed = { projects: [], removed: [{ projectId: AWAY, entryId: ENTRY, removedAt: at }] };
    expect(next(removed, [AWAY])).toEqual({
      projects: [{ projectId: AWAY, entryId: id("9", 1), addedAt: at }],
    });
  });

  it("is left out with nothing in it, and names no Project at once in scope and removed", () => {
    expect(next(undefined, [])).toBeUndefined();
    expect(next(next(undefined, [AWAY]), [])).toMatchObject({
      projects: [],
      removed: [{ projectId: AWAY }],
    });
  });

  it("forgets the oldest removed Project first, but not one with an open worker", () => {
    const removed = Array.from({ length: MAX_COORDINATOR_SCOPE_REMOVED }, (_, n) => ({
      projectId: id("4", n),
      entryId: id("5", n),
      removedAt: at,
    }));
    const current = { ...next(undefined, [AWAY]), removed };
    const after = next(current, [], [id("4", 0)])?.removed?.map((entry) => String(entry.projectId));
    expect(after).toHaveLength(MAX_COORDINATOR_SCOPE_REMOVED);
    expect(after).toContain(id("4", 0));
    expect(after).not.toContain(id("4", 1));
    expect(after?.at(-1)).toBe(AWAY);
  });

  it("holds a folder only beside its own Project", () => {
    const places = {
      projectIds: [AWAY],
      folders: [{ projectId: AWAY, folderId: FOLDER }],
    } as never;
    expect(placesHold(HOME, places, { projectId: HOME })).toBe(true);
    expect(placesHold(HOME, places, { projectId: AWAY, folderId: FOLDER })).toBe(true);
    expect(placesHold(HOME, places, { projectId: HOME, folderId: FOLDER })).toBe(false);
    expect(placesHold(HOME, places, { projectId: THIRD })).toBe(false);
    expect(coordinatorPlaces(undefined)).toEqual({ projectIds: [], folders: [] });
  });
});

describe("which workers belong to a coordinator", () => {
  const worker = (projectId: string, coordinatorThreadId = "coordinator") => ({
    projectId,
    coordinatorThreadId,
  });

  it("keeps workers at home, in scope and in a removed Project", () => {
    const removed = place({
      projects: [],
      removed: [{ projectId: AWAY, entryId: ENTRY, removedAt: at }],
    });
    expect(workerBelongsToCoordinator(worker(HOME), place())).toBe(true);
    expect(workerBelongsToCoordinator(worker(AWAY), spanning)).toBe(true);
    expect(workerBelongsToCoordinator(worker(AWAY), removed)).toBe(true);
  });

  it("leaves out another coordinator's worker, one moved elsewhere, and all others once the scope is gone", () => {
    expect(workerBelongsToCoordinator(worker(HOME, "other"), spanning)).toBe(false);
    expect(workerBelongsToCoordinator({ projectId: HOME }, spanning)).toBe(false);
    expect(workerBelongsToCoordinator(worker(THIRD), spanning)).toBe(false);
    expect(workerBelongsToCoordinator(worker(AWAY), place())).toBe(false);
  });

  it("counts a removed Project's provider rule while a worker is open there", () => {
    const removed = place({
      projects: [],
      removed: [{ projectId: AWAY, entryId: ENTRY, removedAt: at }],
    });
    expect(coordinatorRuleProjects(removed, [AWAY])).toEqual([HOME, AWAY]);
    expect(coordinatorRuleProjects(removed, [])).toEqual([]);
    expect(coordinatorScopeProjects(removed)).toEqual([HOME]);
  });
});
