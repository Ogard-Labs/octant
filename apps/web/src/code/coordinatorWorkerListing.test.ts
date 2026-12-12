import { describe, expect, it } from "vitest";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";
import {
  coordinatorThreads,
  sidebarThreadsWithWorkers,
  workerListingFor,
} from "./coordinatorWorkerListing";

const PROJECT = "10000000-0000-4000-8000-000000000001";
const OTHER = "10000000-0000-4000-8000-000000000002";

const coordinator: ChatThreadNavigationItem = {
  threadId: "coordinator",
  title: "Backlog",
  projectId: PROJECT,
  coordinator: true,
};
const working: ChatThreadNavigationItem = {
  threadId: "w1",
  title: "Fix the flaky test",
  projectId: PROJECT,
  coordinatorThreadId: "coordinator",
  activity: "working",
};
const asking: ChatThreadNavigationItem = {
  threadId: "w2",
  title: "Bump the parser",
  projectId: PROJECT,
  coordinatorThreadId: "coordinator",
  activity: "attention",
};
const orphan: ChatThreadNavigationItem = {
  threadId: "w3",
  title: "Old worker",
  projectId: PROJECT,
  coordinatorThreadId: "gone",
};
const ordinary: ChatThreadNavigationItem = { threadId: "t", title: "Docs", projectId: PROJECT };
const threads = [ordinary, coordinator, working, asking, orphan];
const ids = (rows: ReadonlyArray<ChatThreadNavigationItem>) => rows.map((row) => row.threadId);

describe("where a coordinator's workers are listed", () => {
  it("lists no worker in the sidebar by default, and the coordinator row still counts every request", () => {
    const { threads: listed } = sidebarThreadsWithWorkers(threads, undefined);
    expect(ids(listed)).toEqual(["t", "coordinator", "w3"]);
    expect(listed.find((row) => row.threadId === "coordinator")?.hiddenWorkers).toEqual({
      working: 1,
      attention: 1,
    });
  });

  it("uses Show workers for a Project conversation while leaving a former coordinator’s workers visible", () => {
    const rows = [ordinary, working, orphan];
    const hidden = sidebarThreadsWithWorkers(rows, undefined, [coordinator.threadId]);
    expect(ids(hidden.threads)).toEqual(["t", "w3"]);
    expect(hidden.hiddenProjectWorkers.get(PROJECT)).toEqual({ working: 1, attention: 0 });
    const shown = sidebarThreadsWithWorkers(
      rows,
      { coordinatorWorkerListing: { sidebar: true, board: false } },
      [coordinator.threadId],
    );
    expect(ids(shown.threads)).toEqual(ids(rows));
    expect(shown.hiddenProjectWorkers.size).toBe(0);
  });

  it("keeps a put-away coordinator's workers as ordinary Project rows", () => {
    const putAway: ChatThreadNavigationItem = { ...coordinator, shelf: "completed" };
    const { threads: rows } = sidebarThreadsWithWorkers(
      [ordinary, putAway, working, asking],
      undefined,
    );
    expect(ids(rows)).toEqual(["t", coordinator.threadId, working.threadId, asking.threadId]);
  });

  it("lists workers, with no hidden counts, when Settings shows them in the sidebar", () => {
    const { threads: listed } = sidebarThreadsWithWorkers(threads, {
      coordinatorWorkerListing: { sidebar: true, board: false },
    });
    expect(ids(listed)).toEqual(ids(threads));
    expect(listed.some((row) => row.hiddenWorkers !== undefined)).toBe(false);
  });

  it("lets a Project's own choice win over Settings, in either direction", () => {
    const { threads: hiddenHere } = sidebarThreadsWithWorkers(threads, {
      coordinatorWorkerListing: { sidebar: true, board: true },
      coordinatorWorkerListingByProject: { [PROJECT]: { sidebar: false, board: true } } as never,
    });
    expect(ids(hiddenHere)).toEqual(["t", "coordinator", "w3"]);

    const { threads: shownHere } = sidebarThreadsWithWorkers(threads, {
      coordinatorWorkerListingByProject: { [PROJECT]: { sidebar: true, board: false } } as never,
    });
    expect(ids(shownHere)).toEqual(ids(threads));

    expect(
      workerListingFor(
        {
          coordinatorWorkerListing: { sidebar: true, board: true },
          coordinatorWorkerListingByProject: { [OTHER]: { sidebar: false, board: false } } as never,
        },
        PROJECT,
      ),
    ).toEqual({ sidebar: true, board: true });
  });
});

describe("what the coordinator filter lists", () => {
  it("keeps each coordinator and each worker a coordinator started, and no ordinary thread", () => {
    expect(ids(coordinatorThreads(threads))).toEqual(["coordinator", "w1", "w2", "w3"]);
  });

  it("lists a coordinator alone when Show workers keeps its workers out of the sidebar", () => {
    const listed = sidebarThreadsWithWorkers(threads, undefined).threads;
    // The orphan's coordinator is gone, so the sidebar keeps it as a row.
    expect(ids(coordinatorThreads(listed))).toEqual(["coordinator", "w3"]);
    expect(coordinatorThreads(listed)[0]?.hiddenWorkers).toEqual({ working: 1, attention: 1 });
  });
});
