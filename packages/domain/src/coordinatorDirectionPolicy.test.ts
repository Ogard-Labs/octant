import type { CoordinatorDirection } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  coordinatorDirectionRefusal,
  directionBetween,
  directedByCoordinator,
  directorOf,
  endsDirection,
  putUnderCoordinator,
  standingDirector,
} from "./coordinatorDirectionPolicy";

const HOME = "10000000-0000-4000-8000-000000000001";
const AWAY = "10000000-0000-4000-8000-000000000002";
const at = "2026-12-30T10:00:00.000Z";
const direction = {
  directionId: "20000000-0000-4000-8000-000000000001",
  coordinatorThreadId: "coordinator",
  since: at,
} as unknown as CoordinatorDirection;
const coordinator = {
  id: "coordinator",
  projectId: HOME,
  lifecycle: "active",
  coordinator: true,
} as const;
const thread = { id: "thread", projectId: HOME, lifecycle: "active" };
const directed = { ...thread, coordinatorDirection: direction };
const worker = { ...thread, coordinatorThreadId: "coordinator" };

describe("who directs a thread", () => {
  it("names the starter or the coordinator a person chose", () => {
    expect([
      directorOf({ ...thread, coordinatorThreadId: undefined }),
      directorOf(directed),
      directorOf(worker),
    ]).toEqual([undefined, "coordinator", "coordinator"]);
    expect(directedByCoordinator(worker, coordinator)).toBe(true);
    expect(directedByCoordinator(directed, coordinator)).toBe(true);
    expect(directedByCoordinator(thread, coordinator)).toBe(false);
    expect(putUnderCoordinator(worker, coordinator)).toBe(false);
    expect(putUnderCoordinator({ ...directed, projectId: AWAY }, coordinator)).toBe(false);
  });

  it("names the direction that joins two threads, whichever is asked first", () => {
    const { directionId } = direction;
    expect(directionBetween(coordinator, directed)).toBe(directionId);
    expect(directionBetween(directed, coordinator)).toBe(directionId);
    expect(
      directionBetween({ id: "other", coordinatorDirection: undefined }, directed),
    ).toBeUndefined();
    expect(
      directionBetween(coordinator, { id: "worker", coordinatorDirection: undefined }),
    ).toBeUndefined();
  });

  it("reads nothing from a coordinator that ended", () => {
    const standing = (fields: object) =>
      standingDirector(directed, () => ({ ...coordinator, ...fields }));
    expect(standing({})).toMatchObject({ id: "coordinator" });
    for (const ended of [
      { coordinator: undefined },
      { lifecycle: "archived" },
      { markedDoneAt: at },
      { projectId: AWAY },
    ]) {
      expect(standing(ended)).toBeUndefined();
    }
    expect(standingDirector(directed, () => undefined)).toBeUndefined();
  });

  it("ends as the coordinator stops, is archived, is Done or leaves the Project", () => {
    expect(endsDirection(coordinator, { ...coordinator })).toBe(false);
    for (const after of [
      { coordinator: undefined },
      { lifecycle: "archived" },
      { markedDoneAt: at },
      { projectId: AWAY },
    ]) {
      expect(endsDirection(coordinator, { ...coordinator, ...after })).toBe(true);
    }
    expect(endsDirection(thread, { ...thread, lifecycle: "archived" })).toBe(false);
  });
});

it("says why a thread cannot be put under a coordinator", () => {
  const refusal = (fields: object = {}, facts: object = {}) =>
    coordinatorDirectionRefusal({
      coordinator,
      thread: { ...thread, ...fields },
      projectConversation: false,
      planner: false,
      directed: false,
      modelsShared: true,
      ...facts,
    });
  expect(refusal()).toBeUndefined();
  expect(refusal({}, { thread: undefined })).toBe("unavailable");
  expect(refusal({ projectId: AWAY })).toBe("other-project");
  expect(refusal({}, { projectConversation: true })).toBe("project-conversation");
  expect(refusal({ coordinator: true })).toBe("coordinator");
  expect(refusal({}, { planner: true })).toBe("planner");
  expect(refusal({ coordinatorThreadId: "someone who stopped" })).toBe("worker");
  expect(refusal({ lifecycle: "archived" })).toBe("archived");
  expect(refusal({ markedDoneAt: at })).toBe("done");
  expect(refusal({}, { directed: true })).toBe("directed");
  expect(refusal({}, { modelsShared: false })).toBe("provider-rule");
});
