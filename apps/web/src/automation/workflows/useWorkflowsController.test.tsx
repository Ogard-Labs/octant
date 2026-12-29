import {
  ScriptedWorkflowClientFailure,
  type ScriptedWorkflowClient,
} from "@octant/client-runtime/scripted-workflow-client";
import type {
  ScriptedWorkflowRouteCommand,
  ScriptedWorkflowRouteRunSummary,
} from "@octant/contracts/scripted-workflow-routes";
import { decodeScriptedWorkflowRouteCommand } from "@octant/contracts/scripted-workflow-routes";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useWorkflowsController, type WorkflowsCommandDraft } from "./useWorkflowsController";
import {
  workflowPausedRunFixture,
  workflowRunFixture,
  workflowRunSummaryFixture,
} from "./workflowTestFixtures";

const PROJECT = "1c7a4b63-6e1f-4d9f-8e6f-2a3b4c5d6e7f";

function page(items: ReadonlyArray<ScriptedWorkflowRouteRunSummary>, next?: string) {
  return { status: "page" as const, items, ...(next === undefined ? {} : { next }) };
}

function fakeClient(overrides: Partial<ScriptedWorkflowClient> = {}): ScriptedWorkflowClient {
  return {
    definitions: vi.fn(async () => ({ status: "page" as const, items: [] })),
    definition: vi.fn(),
    runs: vi.fn(async () => page([workflowRunSummaryFixture()])),
    run: vi.fn(async () => workflowRunFixture("running")),
    step: vi.fn(),
    revision: vi.fn(),
    turnOwner: vi.fn(),
    command: vi.fn(async () => ({
      status: "done" as const,
      repeated: false,
      outcome: { aggregateType: "run", aggregateId: "a", aggregateVersion: 1 },
    })),
    ...overrides,
  } as ScriptedWorkflowClient;
}

/** A draft the way the page builds one: the command with its branded ids, before it has a command id. */
function draftOf(input: Record<string, unknown>): WorkflowsCommandDraft {
  const decoded = decodeScriptedWorkflowRouteCommand({ ...input, commandId: "draft" });
  const { commandId: _commandId, ...draft } = decoded as Extract<
    ScriptedWorkflowRouteCommand,
    { commandId: string }
  >;
  return draft;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

afterEach(() => {
  vi.useRealTimers();
  setVisibility("visible");
});

describe("useWorkflowsController", () => {
  it("lists the chosen Project's runs and pages by 50", async () => {
    const first = workflowRunSummaryFixture({ runId: "run-a" });
    const second = workflowRunSummaryFixture({ runId: "run-b", status: "ended" });
    const runs = vi.fn(async (input: { cursor?: string }) =>
      input.cursor === undefined ? page([first], "cursor-1") : page([second]),
    );
    const client = fakeClient({ runs: runs as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));

    await waitFor(() => expect(result.current.runs.status).toBe("ready"));
    expect(runs).toHaveBeenCalledWith({ projectId: PROJECT, limit: 50 }, expect.anything());

    act(() => result.current.loadMoreRuns());
    expect(result.current.loadingMoreRuns).toBe(true);
    await waitFor(() =>
      expect(runs).toHaveBeenLastCalledWith(
        { projectId: PROJECT, limit: 50, cursor: "cursor-1" },
        expect.anything(),
      ),
    );
    await waitFor(() => {
      const state = result.current.runs;
      expect(state.status === "ready" && state.value.items.map((item) => item.runId)).toEqual([
        "run-a",
        "run-b",
      ]);
    });
    expect(result.current.loadingMoreRuns).toBe(false);
  });

  it("drops a run that left the filter when the list refreshes", async () => {
    const moved = workflowRunSummaryFixture({ runId: "run-a", status: "paused" });
    const stays = workflowRunSummaryFixture({ runId: "run-b", status: "paused" });
    const runs = vi
      .fn()
      .mockResolvedValueOnce(page([moved, stays]))
      .mockResolvedValue(page([stays]));
    const client = fakeClient({ runs });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await waitFor(() => expect(result.current.runs.status).toBe("ready"));

    act(() => result.current.refresh());
    await waitFor(() => {
      const state = result.current.runs;
      expect(state.status === "ready" && state.value.items.map((item) => item.runId)).toEqual([
        "run-b",
      ]);
    });
  });

  it("keeps the later pages the person loaded when the first page is read again", async () => {
    const ids = Array.from({ length: 2 }, (_, index) => `run-${index}`);
    const first = ids.map((runId) => workflowRunSummaryFixture({ runId }));
    const later = workflowRunSummaryFixture({ runId: "run-later" });
    const runs = vi.fn(async (input: { cursor?: string }) =>
      input.cursor === undefined ? page(first, "cursor-1") : page([later]),
    );
    const client = fakeClient({ runs: runs as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await waitFor(() => expect(result.current.runs.status).toBe("ready"));
    act(() => result.current.loadMoreRuns());
    await waitFor(() => {
      const state = result.current.runs;
      expect(state.status === "ready" && state.value.items.length).toBe(3);
    });

    const before = runs.mock.calls.length;
    act(() => result.current.refresh());
    await waitFor(() => expect(runs.mock.calls.length).toBeGreaterThanOrEqual(before + 2));
    await act(async () => undefined);
    const state = result.current.runs;
    expect(state.status === "ready" && state.value.items.map((item) => item.runId)).toEqual([
      "run-0",
      "run-1",
      "run-later",
    ]);
  });

  /** A runs read that cuts the newest-first list into pages of two, with position cursors like the host's. */
  function pagedRuns(list: { ids: string[] }) {
    return vi.fn(async (input: { cursor?: string }) => {
      const from = input.cursor === undefined ? 0 : Number(input.cursor);
      const items = list.ids
        .slice(from, from + 2)
        .map((runId) => workflowRunSummaryFixture({ runId }));
      return page(items, from + 2 < list.ids.length ? String(from + 2) : undefined);
    });
  }

  function runIds(state: ReturnType<typeof useWorkflowsController>["runs"]) {
    return state.status === "ready" ? state.value.items.map((item) => item.runId) : state.status;
  }

  async function loadFirstAndMore(
    result: { current: ReturnType<typeof useWorkflowsController> },
    count: number,
  ) {
    await waitFor(() => expect(result.current.runs.status).toBe("ready"));
    act(() => result.current.loadMoreRuns());
    await waitFor(() => expect(runIds(result.current.runs)).toHaveLength(count));
  }

  it("hides no run the person had loaded when a new run arrives at the top", async () => {
    const list = { ids: ["run-1", "run-2", "run-3"] };
    const client = fakeClient({ runs: pagedRuns(list) as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await loadFirstAndMore(result, 3);

    list.ids = ["run-0", "run-1", "run-2", "run-3"];
    act(() => result.current.refresh());
    await waitFor(() => expect(runIds(result.current.runs)).toHaveLength(4));
    expect(runIds(result.current.runs)).toEqual(["run-0", "run-1", "run-2", "run-3"]);
  });

  it("drops a run on a later page that left the filter on the next refresh", async () => {
    const list = { ids: ["run-1", "run-2", "run-3", "run-4"] };
    const client = fakeClient({ runs: pagedRuns(list) as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await loadFirstAndMore(result, 4);

    list.ids = ["run-1", "run-2", "run-4"];
    act(() => result.current.refresh());
    await waitFor(() => expect(runIds(result.current.runs)).toHaveLength(3));
    expect(runIds(result.current.runs)).toEqual(["run-1", "run-2", "run-4"]);
  });

  it("still shows a changed first page after a Show more met a page the host refused", async () => {
    const list = { ids: ["run-1", "run-2"] };
    const runs = vi.fn(async (input: { cursor?: string }) =>
      input.cursor === undefined
        ? page(
            list.ids.map((runId) => workflowRunSummaryFixture({ runId })),
            "cursor-1",
          )
        : { status: "refused" as const, reason: "workflows-unavailable" },
    );
    const client = fakeClient({ runs: runs as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await waitFor(() => expect(runIds(result.current.runs)).toEqual(["run-1", "run-2"]));
    act(() => result.current.loadMoreRuns());
    await waitFor(() => expect(result.current.loadingMoreRuns).toBe(false));
    expect(result.current.loadMoreRunsFailure).toBeDefined();

    list.ids = ["run-0", "run-1"];
    act(() => result.current.refresh());
    await waitFor(() => expect(runIds(result.current.runs)).toEqual(["run-0", "run-1"]));
    const state = result.current.runs;
    expect(state.status === "ready" && state.value.next).toBe("cursor-1");
  });

  it("reads past a run too large to show and notes it under the list, not as a Show more failure", async () => {
    const runs = vi.fn(async (input: { cursor?: string }) => {
      if (input.cursor === undefined) {
        return page(
          ["run-1", "run-2"].map((runId) => workflowRunSummaryFixture({ runId })),
          "cursor-1",
        );
      }
      if (input.cursor === "cursor-1") {
        return {
          status: "item-too-large" as const,
          item: "run-3",
          bytes: 9_000_000,
          skip: "cursor-2",
        };
      }
      return page([workflowRunSummaryFixture({ runId: "run-4" })]);
    });
    const client = fakeClient({ runs: runs as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await waitFor(() => expect(runIds(result.current.runs)).toEqual(["run-1", "run-2"]));
    expect(result.current.runsLeftOut).toBeUndefined();
    act(() => result.current.loadMoreRuns());
    await waitFor(() => expect(result.current.loadingMoreRuns).toBe(false));

    expect(runIds(result.current.runs)).toEqual(["run-1", "run-2", "run-4"]);
    const state = result.current.runs;
    expect(state.status === "ready" && state.value.next).toBeUndefined();
    expect(result.current.runsLeftOut).toBe("1 run is too large to show here and is left out.");
    expect(result.current.loadMoreRunsFailure).toBeUndefined();
  });

  it("shows page one's new runs and no next page when the last run is too large to show", async () => {
    const list = { ids: ["run-1", "run-2"] };
    const runs = vi.fn(async (input: { cursor?: string }) =>
      input.cursor === undefined
        ? page(
            list.ids.map((runId) => workflowRunSummaryFixture({ runId })),
            "cursor-1",
          )
        : { status: "item-too-large" as const, item: "run-3", bytes: 9_000_000 },
    );
    const client = fakeClient({ runs: runs as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await waitFor(() => expect(runIds(result.current.runs)).toEqual(["run-1", "run-2"]));
    act(() => result.current.loadMoreRuns());
    await waitFor(() => expect(result.current.loadingMoreRuns).toBe(false));

    list.ids = ["run-0", "run-1"];
    act(() => result.current.refresh());
    await waitFor(() => expect(runIds(result.current.runs)).toEqual(["run-0", "run-1"]));
    await act(async () => undefined);
    const state = result.current.runs;
    expect(state.status === "ready" && state.value.next).toBeUndefined();
  });

  it("lists the runs after a first run too large to show and notes the one left out", async () => {
    const runs = vi.fn(async (input: { cursor?: string }) =>
      input.cursor === undefined
        ? { status: "item-too-large" as const, item: "run-1", bytes: 9_000_000, skip: "cursor-1" }
        : page(["run-2", "run-3"].map((runId) => workflowRunSummaryFixture({ runId }))),
    );
    const client = fakeClient({ runs: runs as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await waitFor(() => expect(runIds(result.current.runs)).toEqual(["run-2", "run-3"]));
    expect(result.current.runsLeftOut).toBe("1 run is too large to show here and is left out.");
  });

  it("shows a run whose first step is too large to show, from the steps after it", async () => {
    const base = workflowRunFixture("running");
    const run = vi.fn(async (input: { cursor?: string }) =>
      input.cursor === undefined
        ? { status: "item-too-large" as const, item: "1", bytes: 9_000_000, skip: "s1" }
        : base,
    );
    const client = fakeClient({ run: run as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    act(() => result.current.selectRun(base.run.runId));
    await waitFor(() => expect(result.current.run?.status).toBe("ready"));
    expect(result.current.stepsLeftOut).toBe("1 step is too large to show here and is left out.");
  });

  it("shows a run whose own record is too large in one request, and a poll asks once more", async () => {
    const base = workflowRunFixture("running");
    const runId = base.run.runId;
    const run = vi.fn(async () => ({
      status: "item-too-large" as const,
      item: String(runId),
      bytes: 9_000_000,
    }));
    const client = fakeClient({ run: run as never });
    setVisibility("visible");
    const { result } = renderHook(() =>
      useWorkflowsController({ client, projectId: PROJECT, pollMs: 300 }),
    );
    act(() => result.current.selectRun(runId));
    await waitFor(() =>
      expect(result.current.run).toEqual({
        status: "failed",
        message: "This run is too large to show here.",
      }),
    );
    expect(run).toHaveBeenCalledTimes(1);
    // The run itself is too large; no step was left out.
    expect(result.current.stepsLeftOut).toBeUndefined();

    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(result.current.run?.status).toBe("failed");
    expect(result.current.stepsLeftOut).toBeUndefined();
  });

  it("keeps every loaded run when a refresh's or poll's later page is refused once and answered on the retry", async () => {
    // A poll and a refresh start the same read of the list at the width
    // already loaded, so a refresh stands for the poll here.
    const list = { ids: ["run-1", "run-2", "run-3", "run-4"] };
    const paged = pagedRuns(list);
    let refusals = 0;
    const runs = vi.fn(async (input: { cursor?: string }) => {
      if (input.cursor !== undefined && refusals > 0) {
        refusals -= 1;
        return { status: "refused" as const, reason: "bad-cursor" };
      }
      return paged(input);
    });
    const client = fakeClient({ runs: runs as never });
    const shown: Array<ReturnType<typeof runIds>> = [];
    const { result } = renderHook(() => {
      const controller = useWorkflowsController({ client, projectId: PROJECT });
      shown.push(runIds(controller.runs));
      return controller;
    });
    await loadFirstAndMore(result, 4);

    shown.length = 0;
    refusals = 1;
    const before = runs.mock.calls.length;
    act(() => result.current.refresh());
    await waitFor(() => expect(runs.mock.calls.length).toBeGreaterThanOrEqual(before + 2));
    await act(async () => {
      await new Promise((done) => setTimeout(done, 20));
    });
    expect(shown.every((ids) => ids.length === 4)).toBe(true);
    expect(runIds(result.current.runs)).toEqual(["run-1", "run-2", "run-3", "run-4"]);
    expect(result.current.loadMoreRunsFailure).toBeUndefined();
  });

  it("keeps the width a person loaded when they press Show more after a refresh stopped short", async () => {
    const list = { ids: ["run-1", "run-2", "run-3", "run-4", "run-5", "run-6"] };
    const paged = pagedRuns(list);
    let refusing = false;
    const runs = vi.fn(async (input: { cursor?: string }) =>
      input.cursor !== undefined && refusing
        ? { status: "refused" as const, reason: "bad-cursor" }
        : paged(input),
    );
    const client = fakeClient({ runs: runs as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await loadFirstAndMore(result, 4);
    act(() => result.current.loadMoreRuns());
    await waitFor(() => expect(runIds(result.current.runs)).toHaveLength(6));

    refusing = true;
    act(() => result.current.refresh());
    await waitFor(() => expect(runIds(result.current.runs)).toEqual(["run-1", "run-2"]));

    refusing = false;
    act(() => result.current.loadMoreRuns());
    await waitFor(() => expect(result.current.loadingMoreRuns).toBe(false));
    expect(runIds(result.current.runs)).toHaveLength(6);
    const before = runs.mock.calls.length;
    act(() => result.current.refresh());
    await waitFor(() => expect(runs.mock.calls.length).toBeGreaterThanOrEqual(before + 3));
    await act(async () => undefined);
    expect(runIds(result.current.runs)).toHaveLength(6);
  });

  it("lists the runs after a first run too large to show when that run leaves the list before its skip page is read", async () => {
    let gone = false;
    const rest = ["run-2", "run-3"].map((runId) => workflowRunSummaryFixture({ runId }));
    const runs = vi.fn(async (input: { cursor?: string }) => {
      if (input.cursor === undefined) {
        return gone
          ? page(rest)
          : {
              status: "item-too-large" as const,
              item: "run-1",
              bytes: 9_000_000,
              skip: "cursor-1",
            };
      }
      gone = true;
      return { status: "refused" as const, reason: "bad-cursor" };
    });
    const client = fakeClient({ runs: runs as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await waitFor(() => expect(result.current.runs.status).not.toBe("loading"));
    await waitFor(() => expect(runIds(result.current.runs)).toEqual(["run-2", "run-3"]));
    expect(result.current.runsLeftOut).toBeUndefined();
  });

  it("shows a poll's fresh first page when its later page is refused twice, and the loaded runs come back on the next answered poll", async () => {
    const list = { ids: ["run-1", "run-2", "run-3", "run-4"] };
    const paged = pagedRuns(list);
    let refusing = false;
    const runs = vi.fn(async (input: { cursor?: string }) =>
      input.cursor !== undefined && refusing
        ? { status: "refused" as const, reason: "bad-cursor" }
        : paged(input),
    );
    const client = fakeClient({ runs: runs as never });
    setVisibility("visible");
    const { result } = renderHook(() =>
      useWorkflowsController({ client, projectId: PROJECT, pollMs: 20 }),
    );
    await loadFirstAndMore(result, 4);

    list.ids = ["run-0", "run-1", "run-2", "run-3", "run-4"];
    refusing = true;
    await waitFor(() => expect(runIds(result.current.runs)).toEqual(["run-0", "run-1"]));
    const state = result.current.runs;
    expect(state.status === "ready" && state.value.next).toBe("2");
    expect(result.current.loadMoreRunsFailure).toBeUndefined();

    refusing = false;
    await waitFor(() =>
      expect(runIds(result.current.runs)).toEqual(["run-0", "run-1", "run-2", "run-3"]),
    );
  });

  it("notes a run too large to show when a poll meets it, and drops the note once none is left out", async () => {
    const state = { tooLarge: false };
    const runs = vi.fn(async (input: { cursor?: string }) => {
      if (input.cursor === undefined) {
        return page(
          ["run-1", "run-2"].map((runId) => workflowRunSummaryFixture({ runId })),
          "cursor-1",
        );
      }
      if (input.cursor === "cursor-1") {
        return state.tooLarge
          ? { status: "item-too-large" as const, item: "run-3", bytes: 9_000_000, skip: "cursor-2" }
          : page([workflowRunSummaryFixture({ runId: "run-3" })], "cursor-2");
      }
      return page([workflowRunSummaryFixture({ runId: "run-4" })]);
    });
    const client = fakeClient({ runs: runs as never });
    setVisibility("visible");
    const { result } = renderHook(() =>
      useWorkflowsController({ client, projectId: PROJECT, pollMs: 20 }),
    );
    await loadFirstAndMore(result, 3);
    expect(result.current.runsLeftOut).toBeUndefined();

    state.tooLarge = true;
    await waitFor(() =>
      expect(result.current.runsLeftOut).toBe("1 run is too large to show here and is left out."),
    );
    expect(runIds(result.current.runs)).toEqual(["run-1", "run-2", "run-4"]);
    expect(result.current.loadMoreRunsFailure).toBeUndefined();

    state.tooLarge = false;
    await waitFor(() => expect(result.current.runsLeftOut).toBeUndefined());
  });

  it("clears a Show more failure once a later read reaches the runs it missed", async () => {
    const list = { ids: ["run-1", "run-2", "run-3", "run-4"], size: 2 };
    const runs = vi.fn(async (input: { cursor?: string }) => {
      const from = input.cursor === undefined ? 0 : Number(input.cursor);
      const items = list.ids
        .slice(from, from + list.size)
        .map((runId) => workflowRunSummaryFixture({ runId }));
      return page(items, from + list.size < list.ids.length ? String(from + list.size) : undefined);
    });
    const sized = runs.getMockImplementation();
    if (sized === undefined) throw new Error("the runs read has no implementation");
    runs
      .mockImplementationOnce(sized)
      .mockRejectedValueOnce(new ScriptedWorkflowClientFailure("network", "lost"));
    const client = fakeClient({ runs: runs as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await waitFor(() => expect(runIds(result.current.runs)).toEqual(["run-1", "run-2"]));
    act(() => result.current.loadMoreRuns());
    await waitFor(() => expect(result.current.loadMoreRunsFailure).toBeDefined());

    act(() => result.current.refresh());
    await waitFor(() => expect(runIds(result.current.runs)).toHaveLength(4));
    await act(async () => undefined);
    expect(result.current.loadMoreRunsFailure).toBeUndefined();

    // The read that reached them answers the Show more, so its runs stay
    // when the host cuts its pages at new places.
    list.size = 3;
    const before = runs.mock.calls.length;
    act(() => result.current.refresh());
    await waitFor(() => expect(runs.mock.calls.length).toBeGreaterThan(before));
    await act(async () => undefined);
    expect(runIds(result.current.runs)).toEqual(["run-1", "run-2", "run-3", "run-4"]);
  });

  it("clears a Show more failure once the list has no next page", async () => {
    const list = { ids: ["run-1", "run-2", "run-3"] };
    const paged = pagedRuns(list);
    const runs = vi.fn(async (input: { cursor?: string }) =>
      input.cursor !== undefined && list.ids.length > 2
        ? { status: "refused" as const, reason: "workflows-unavailable" }
        : paged(input),
    );
    const client = fakeClient({ runs: runs as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await waitFor(() => expect(runIds(result.current.runs)).toEqual(["run-1", "run-2"]));
    act(() => result.current.loadMoreRuns());
    await waitFor(() => expect(result.current.loadMoreRunsFailure).toBeDefined());

    list.ids = ["run-1", "run-2"];
    act(() => result.current.refresh());
    await waitFor(() => {
      const state = result.current.runs;
      expect(state.status === "ready" && state.value.next).toBeUndefined();
    });
    expect(result.current.loadMoreRunsFailure).toBeUndefined();
  });

  it("keeps every run a Show more loaded when the host cuts its pages at new places", async () => {
    const list = { ids: ["run-1", "run-2", "run-3", "run-4"], size: 2 };
    const runs = vi.fn(async (input: { cursor?: string }) => {
      const from = input.cursor === undefined ? 0 : Number(input.cursor);
      const items = list.ids
        .slice(from, from + list.size)
        .map((runId) => workflowRunSummaryFixture({ runId }));
      return page(items, from + list.size < list.ids.length ? String(from + list.size) : undefined);
    });
    const client = fakeClient({ runs: runs as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await loadFirstAndMore(result, 4);

    list.size = 3;
    const before = runs.mock.calls.length;
    act(() => result.current.refresh());
    await waitFor(() => expect(runs.mock.calls.length).toBeGreaterThan(before));
    await act(async () => undefined);
    expect(runIds(result.current.runs)).toEqual(["run-1", "run-2", "run-3", "run-4"]);
  });

  it("starts over at the first page when the person goes back to a filter they had paged", async () => {
    const list = { ids: ["run-1", "run-2", "run-3", "run-4"] };
    const any = pagedRuns(list);
    const runs = vi.fn(async (input: { status?: string; cursor?: string }) =>
      input.status === "paused"
        ? page([workflowRunSummaryFixture({ runId: "paused-1", status: "paused" })])
        : any(input),
    );
    const client = fakeClient({ runs: runs as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await loadFirstAndMore(result, 4);

    act(() => result.current.setRunFilter({ status: "paused" }));
    await waitFor(() => expect(runIds(result.current.runs)).toEqual(["paused-1"]));
    act(() => result.current.setRunFilter({}));
    await waitFor(() => expect(runIds(result.current.runs)).toEqual(["run-1", "run-2"]));
    await act(async () => undefined);
    expect(runIds(result.current.runs)).toEqual(["run-1", "run-2"]);
  });

  it("never appends the old filter's runs when the filter changes while Load more is in flight", async () => {
    const late = deferred<ReturnType<typeof page>>();
    const runs = vi.fn(async (input: { status?: string; cursor?: string }) => {
      if (input.status === "paused") {
        return page([workflowRunSummaryFixture({ runId: "paused-1", status: "paused" })]);
      }
      if (input.cursor !== undefined) return late.promise;
      return page([workflowRunSummaryFixture({ runId: "any-1" })], "c1");
    });
    const client = fakeClient({ runs: runs as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await waitFor(() => expect(result.current.runs.status).toBe("ready"));
    act(() => result.current.loadMoreRuns());
    await waitFor(() => expect(runs).toHaveBeenCalledTimes(2));

    act(() => result.current.setRunFilter({ status: "paused" }));
    await waitFor(() => expect(runIds(result.current.runs)).toEqual(["paused-1"]));
    await act(async () => {
      late.resolve(page([workflowRunSummaryFixture({ runId: "any-2" })]));
      await Promise.resolve();
    });
    expect(runIds(result.current.runs)).toEqual(["paused-1"]);
  });

  it("keeps a runs Load more going when more steps are loaded", async () => {
    const lateRuns = deferred<ReturnType<typeof page>>();
    const runs = vi.fn(async (input: { cursor?: string }) =>
      input.cursor === undefined
        ? page([workflowRunSummaryFixture({ runId: "run-1" })], "c1")
        : lateRuns.promise,
    );
    const base = workflowRunFixture("running");
    const firstStep = base.steps.items[0];
    const run = vi.fn(async (input: { cursor?: string }) => ({
      ...base,
      steps:
        input.cursor === undefined
          ? { items: base.steps.items, next: "s1" }
          : { items: firstStep === undefined ? [] : [{ ...firstStep, seq: 99 }] },
    }));
    const client = fakeClient({ runs: runs as never, run: run as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await waitFor(() => expect(result.current.runs.status).toBe("ready"));
    act(() => result.current.selectRun(base.run.runId));
    await waitFor(() => expect(result.current.run?.status).toBe("ready"));

    act(() => result.current.loadMoreRuns());
    await waitFor(() => expect(runs).toHaveBeenCalledTimes(2));
    act(() => result.current.loadMoreSteps());
    await waitFor(() =>
      expect(
        result.current.run?.status === "ready" && result.current.run.value.steps.next,
      ).toBeUndefined(),
    );
    await act(async () => {
      lateRuns.resolve(page([workflowRunSummaryFixture({ runId: "run-2" })]));
      await Promise.resolve();
    });
    expect(runIds(result.current.runs)).toEqual(["run-1", "run-2"]);
  });

  /** Definition names as the page shows them, or the load's status while there are none. */
  function definitionNames(state: ReturnType<typeof useWorkflowsController>["definitions"]) {
    return state.status === "ready" && state.value.status === "page"
      ? state.value.items.map((item) => item.name)
      : state.status;
  }

  /** A definitions read that cuts a Project's sorted files into pages of one, with position cursors. */
  function pagedDefinitions(files: Record<string, string[]>) {
    return (input: { projectId: string; cursor?: string }) => {
      const names = files[input.projectId] ?? [];
      const from = input.cursor === undefined ? 0 : Number(input.cursor);
      return {
        status: "page" as const,
        items: names.slice(from, from + 1).map((name) => ({ name })),
        ...(from + 1 < names.length ? { next: String(from + 1) } : {}),
      } as never;
    };
  }

  it("shows the new Project's definitions, never the old one's, when the Project changes while Load more is in flight", async () => {
    const OTHER = "2d8b5c74-7f2a-4e0a-9f7a-3b4c5d6e7f80";
    const answer = pagedDefinitions({ [PROJECT]: ["alpha", "beta"], [OTHER]: ["other"] });
    const held: Array<() => void> = [];
    let holding = false;
    const definitions = vi.fn((input: { projectId: string; cursor?: string }) => {
      if (!holding) return Promise.resolve(answer(input));
      return new Promise((resolve) => held.push(() => resolve(answer(input))));
    });
    const client = fakeClient({ definitions: definitions as never });
    const { result, rerender } = renderHook(
      ({ projectId }) => useWorkflowsController({ client, projectId }),
      { initialProps: { projectId: PROJECT } },
    );
    await waitFor(() => expect(definitionNames(result.current.definitions)).toEqual(["alpha"]));

    holding = true;
    act(() => result.current.loadMoreDefinitions());
    await waitFor(() => expect(held).toHaveLength(1));
    rerender({ projectId: OTHER });
    await waitFor(() => expect(held).toHaveLength(2));
    holding = false;
    await act(async () => {
      held[0]?.();
      await Promise.resolve();
    });
    await act(async () => {
      held[1]?.();
      await Promise.resolve();
    });
    await waitFor(() => expect(definitionNames(result.current.definitions)).toEqual(["other"]));
    await act(async () => undefined);
    expect(definitionNames(result.current.definitions)).toEqual(["other"]);
  });

  it("shows a command's result when the command lands while a definitions Load more is in flight", async () => {
    const files: Record<string, string[]> = { [PROJECT]: ["alpha", "beta"] };
    const answer = pagedDefinitions(files);
    const held: Array<() => void> = [];
    let holding = false;
    const definitions = vi.fn((input: { projectId: string; cursor?: string }) => {
      if (!holding) return Promise.resolve(answer(input));
      return new Promise((resolve) => held.push(() => resolve(answer(input))));
    });
    const client = fakeClient({ definitions: definitions as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await waitFor(() => expect(definitionNames(result.current.definitions)).toEqual(["alpha"]));

    holding = true;
    act(() => result.current.loadMoreDefinitions());
    await waitFor(() => expect(held).toHaveLength(1));
    files[PROJECT] = ["added", "alpha", "beta"];
    await act(async () => {
      await result.current.command(draftOf({ kind: "disable", projectId: PROJECT, name: "alpha" }));
    });
    await waitFor(() => expect(held).toHaveLength(2));
    holding = false;
    await act(async () => {
      held[0]?.();
      await Promise.resolve();
    });
    await act(async () => {
      held[1]?.();
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(definitionNames(result.current.definitions)).toEqual(["added", "alpha"]),
    );
  });

  it("refreshes a list of several loaded pages even when reading it takes longer than the poll interval", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const list = { ids: ["run-1", "run-2", "run-3", "run-4", "run-5", "run-6"] };
    const instant = pagedRuns(list);
    let delayMs = 0;
    const runs = vi.fn((input: { cursor?: string }, signal?: AbortSignal) =>
      delayMs === 0
        ? instant(input)
        : new Promise((resolve, reject) => {
            const id = setTimeout(() => resolve(instant(input)), delayMs);
            signal?.addEventListener("abort", () => {
              clearTimeout(id);
              reject(new ScriptedWorkflowClientFailure("aborted", "aborted"));
            });
          }),
    );
    const client = fakeClient({ runs: runs as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    const settle = async () => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
    };
    await settle();
    expect(runIds(result.current.runs)).toHaveLength(2);
    act(() => result.current.loadMoreRuns());
    await settle();
    expect(runIds(result.current.runs)).toHaveLength(4);
    act(() => result.current.loadMoreRuns());
    await settle();
    expect(runIds(result.current.runs)).toHaveLength(6);

    delayMs = 3_000;
    list.ids = ["run-0", ...list.ids];
    for (let second = 0; second < 60; second += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
    }
    expect(runIds(result.current.runs)?.[0]).toBe("run-0");
  });

  // A guard, not a reproduction: the reader before the single-reader change kept
  // Load more to the filter on screen too. It holds that a Load more right after a
  // filter change never follows the cursor the old filter's list carried.
  it("follows only the new filter's cursor when Show more comes right after a filter change", async () => {
    const runs = vi.fn(async (input: { status?: string; cursor?: string }) => {
      if (input.status !== "paused") {
        return page([workflowRunSummaryFixture({ runId: "any-1" })], "any-cursor");
      }
      return input.cursor === undefined
        ? page(
            [workflowRunSummaryFixture({ runId: "paused-1", status: "paused" })],
            "paused-cursor",
          )
        : page([workflowRunSummaryFixture({ runId: "paused-2", status: "paused" })]);
    });
    const client = fakeClient({ runs: runs as never });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await waitFor(() => expect(runIds(result.current.runs)).toEqual(["any-1"]));

    act(() => result.current.setRunFilter({ status: "paused" }));
    await waitFor(() => expect(runIds(result.current.runs)).toEqual(["paused-1"]));
    const before = runs.mock.calls.length;
    act(() => result.current.loadMoreRuns());
    await waitFor(() => expect(runIds(result.current.runs)).toEqual(["paused-1", "paused-2"]));
    const after = runs.mock.calls.slice(before).map(([input]) => input);
    expect(after.length).toBeGreaterThan(0);
    for (const input of after) expect(input.status).toBe("paused");
    expect(after.some((input) => input.cursor === "any-cursor")).toBe(false);
  });

  it("a late read of a running command cannot replace its final result", async () => {
    const earlier = deferred<{ status: "found"; step: object }>();
    const step = vi
      .fn<ScriptedWorkflowClient["step"]>()
      .mockReturnValueOnce(earlier.promise)
      .mockResolvedValueOnce({ status: "found", step: { outcome: "done" } });
    const client = fakeClient({ step });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    act(() => result.current.selectRun(workflowRunFixture("running").run.runId));
    await waitFor(() => expect(result.current.run?.status).toBe("ready"));
    act(() => result.current.expandStep(1));
    act(() => result.current.expandStep(1));
    await waitFor(() => expect(result.current.steps.get(1)?.status).toBe("found"));
    await act(async () => earlier.resolve({ status: "found", step: {} }));
    expect(result.current.steps.get(1)).toEqual({ status: "found", step: { outcome: "done" } });
  });

  it("never shows one run's step details under another run", async () => {
    const stepA = deferred<unknown>();
    const step = vi.fn((input: { runId: string; seq: number }) =>
      input.runId === "run-a"
        ? stepA.promise
        : Promise.resolve({ status: "found", step: { runId: input.runId, seq: input.seq } }),
    );
    const base = workflowRunFixture("running");
    const run = vi.fn(async (input: { runId: string }) => ({
      ...base,
      run: { ...base.run, runId: input.runId },
    }));
    const client = fakeClient({ step, run } as never);
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    act(() => result.current.selectRun("run-a"));
    await waitFor(() => expect(result.current.run?.status).toBe("ready"));
    act(() => result.current.expandStep(1));
    act(() => result.current.selectRun("run-b"));
    await waitFor(() =>
      expect(result.current.run?.status === "ready" && result.current.run.value.run.runId).toBe(
        "run-b",
      ),
    );
    act(() => result.current.expandStep(1));
    await waitFor(() => expect(result.current.steps.get(1)?.status).toBe("found"));

    await act(async () => {
      stepA.resolve({ status: "found", step: { runId: "run-a", seq: 1 } });
      await Promise.resolve();
    });
    const shown = result.current.steps.get(1);
    expect(shown?.status === "found" && JSON.stringify(shown.step)).toContain("run-b");
  });

  it("keeps the runs on screen when a later read is refused", async () => {
    const runs = vi
      .fn()
      .mockResolvedValueOnce(page([workflowRunSummaryFixture()]))
      .mockResolvedValue({ status: "refused", reason: "workflows-off" });
    const client = fakeClient({ runs });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await waitFor(() => expect(result.current.runs.status).toBe("ready"));
    act(() => result.current.refresh());
    await waitFor(() => expect(runs).toHaveBeenCalledTimes(2));
    expect(result.current.runs.status).toBe("ready");
  });

  it("polls every five seconds while visible and a run is active, and stops when none is", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const active = page([workflowRunSummaryFixture({ status: "running" })]);
    const done = page([workflowRunSummaryFixture({ status: "ended", admits: [] })]);
    const runs = vi.fn().mockResolvedValueOnce(active).mockResolvedValue(done);
    const client = fakeClient({ runs });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.runs.status).toBe("ready");
    expect(runs).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    act(() => setVisibility("hidden"));
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(runs).toHaveBeenCalledTimes(1);
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    setTimeoutSpy.mockRestore();

    await act(async () => {
      setVisibility("visible");
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(runs).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(runs).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("suspends both list and detail poll timers while hidden, recovers mid-read without overlap, and cleans up on Project switch and unmount", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const OTHER = "2d8b5c74-7f2a-4e0a-9f7a-3b4c5d6e7f80";
    const first = workflowRunSummaryFixture({ runId: "run-1", status: "running" });
    const second = workflowRunSummaryFixture({ runId: "run-2", status: "running" });
    const heldRuns = deferred<ReturnType<typeof page>>();
    let holdNextRuns = false;
    const runs = vi.fn((input: { projectId: string; cursor?: string }) => {
      if (input.projectId === OTHER) {
        return Promise.resolve(
          page([workflowRunSummaryFixture({ runId: "other-1", status: "ended" })]),
        );
      }
      if (holdNextRuns && input.cursor === undefined) {
        holdNextRuns = false;
        return heldRuns.promise;
      }
      return Promise.resolve(
        input.cursor === undefined ? page([first], "cursor-1") : page([second]),
      );
    });
    const run = vi.fn(async () => workflowRunFixture("running"));
    const client = fakeClient({ runs: runs as never, run: run as never });

    const { result, rerender, unmount } = renderHook(
      ({ projectId }) => useWorkflowsController({ client, projectId }),
      { initialProps: { projectId: PROJECT } },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    act(() => {
      result.current.loadMoreRuns();
      result.current.selectRun(first.runId);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(runIds(result.current.runs)).toEqual(["run-1", "run-2"]);
    expect(result.current.run?.status).toBe("ready");
    // One timer for active runs list and one for active selected run detail.
    expect(vi.getTimerCount()).toBe(2);

    const callsBeforeHide = { runs: runs.mock.calls.length, run: run.mock.calls.length };
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    act(() => setVisibility("hidden"));
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(runs.mock.calls.length).toBe(callsBeforeHide.runs);
    expect(run.mock.calls.length).toBe(callsBeforeHide.run);
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    setTimeoutSpy.mockRestore();

    // Start an explicit read while hidden, then restore mid-read: no duplicate request fires.
    holdNextRuns = true;
    act(() => result.current.refresh());
    const callsMidRead = runs.mock.calls.length;
    act(() => setVisibility("visible"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(runs.mock.calls.length).toBe(callsMidRead);

    // Finish the in-flight read: loaded pages remain and after-settlement polling resumes.
    await act(async () => {
      heldRuns.resolve(page([first], "cursor-1"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(runIds(result.current.runs)).toEqual(["run-1", "run-2"]);
    expect(vi.getTimerCount()).toBe(2);

    // Switching to a Project with only ended runs clears the list timer; unmounting clears all timers.
    rerender({ projectId: OTHER });
    act(() => result.current.selectRun(undefined));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(vi.getTimerCount()).toBe(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a command carries a fresh command id and the pause it answers, and a lost answer is retried with the same id", async () => {
    const paused = workflowPausedRunFixture("step-failed");
    const run = vi.fn(async () => paused);
    const command = vi
      .fn()
      .mockRejectedValueOnce(new ScriptedWorkflowClientFailure("network", "lost"))
      .mockResolvedValue({
        status: "done",
        repeated: true,
        outcome: { aggregateType: "run", aggregateId: "a", aggregateVersion: 2 },
      });
    const ids = ["id-1", "id-2", "id-3"];
    const client = fakeClient({
      runs: vi.fn(async () => page([paused.run])),
      run,
      command,
    });
    const { result } = renderHook(() =>
      useWorkflowsController({ client, projectId: PROJECT, generateId: () => ids.shift() ?? "x" }),
    );
    await waitFor(() => expect(result.current.runs.status).toBe("ready"));
    act(() => result.current.selectRun(paused.run.runId));
    await waitFor(() => expect(result.current.run?.status).toBe("ready"));

    const draft = draftOf({ kind: "retry", runId: paused.run.runId, pausedAt: 4 });
    let first: unknown;
    await act(async () => {
      first = await result.current.command(draft);
    });
    expect(first).toEqual({ status: "lost" });
    let second: unknown;
    await act(async () => {
      second = await result.current.command({ ...draft });
    });
    expect(second).toMatchObject({ status: "done" });
    const sent = command.mock.calls.map((call) => call[0] as ScriptedWorkflowRouteCommand);
    expect(sent[0]).toMatchObject({ kind: "retry", commandId: "id-1", pausedAt: 4 });
    expect(sent[1]).toMatchObject({ kind: "retry", commandId: "id-1", pausedAt: 4 });

    await act(async () => {
      await result.current.command({ ...draft });
    });
    const third = command.mock.calls[2]?.[0] as ScriptedWorkflowRouteCommand | undefined;
    expect(third).toMatchObject({ commandId: "id-2" });
  });

  it("maps a refused command to a refusal the sheet can show", async () => {
    const command = vi.fn(async () => ({
      status: "refused" as const,
      reason: "facts-changed",
      message: "The facts changed.",
      factsDigest: `sha256:${"e".repeat(64)}` as const,
    }));
    const client = fakeClient({ command });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await waitFor(() => expect(result.current.runs.status).toBe("ready"));
    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.command(
        draftOf({ kind: "disable", projectId: PROJECT, name: "triage" }),
      );
    });
    expect(outcome).toMatchObject({
      status: "refused",
      reason: "facts-changed",
      refusal: { factsDigest: `sha256:${"e".repeat(64)}` },
    });
  });

  it("a start whose answer was lost keeps its command id when the open run changes", async () => {
    const paused = workflowPausedRunFixture("step-failed");
    const command = vi
      .fn()
      .mockRejectedValueOnce(new ScriptedWorkflowClientFailure("network", "lost"))
      .mockResolvedValue({
        status: "done",
        repeated: true,
        outcome: { aggregateType: "run", aggregateId: "a", aggregateVersion: 2 },
      });
    const ids = ["id-1", "id-2"];
    const client = fakeClient({
      runs: vi.fn(async () => page([paused.run])),
      run: vi.fn(async () => paused),
      command,
    });
    const { result } = renderHook(() =>
      useWorkflowsController({ client, projectId: PROJECT, generateId: () => ids.shift() ?? "x" }),
    );
    await waitFor(() => expect(result.current.runs.status).toBe("ready"));
    act(() => result.current.selectRun(paused.run.runId));
    await waitFor(() => expect(result.current.run?.status).toBe("ready"));

    const draft = draftOf({ kind: "start", projectId: PROJECT, name: "triage", input: {} });
    await act(async () => {
      await result.current.command(draft);
    });
    act(() => result.current.selectRun(undefined));
    await act(async () => {
      await result.current.command({ ...draft });
    });
    const sent = command.mock.calls.map((call) => call[0] as ScriptedWorkflowRouteCommand);
    expect(sent[0]).toMatchObject({ commandId: "id-1" });
    expect(sent[1]).toMatchObject({ commandId: "id-1" });
  });

  it("a signal whose answer was lost reloads the run and keeps its signal id for the resend", async () => {
    const open = workflowRunFixture("signal-open");
    const run = vi.fn(async () => open);
    const command = vi
      .fn()
      .mockRejectedValueOnce(new ScriptedWorkflowClientFailure("network", "lost"))
      .mockResolvedValue({
        status: "done",
        repeated: false,
        outcome: { aggregateType: "run", aggregateId: "a", aggregateVersion: 2 },
      });
    const client = fakeClient({ runs: vi.fn(async () => page([open.run])), run, command });
    const { result } = renderHook(() =>
      useWorkflowsController({ client, projectId: PROJECT, generateId: () => "ignored" }),
    );
    await waitFor(() => expect(result.current.runs.status).toBe("ready"));
    act(() => result.current.selectRun(open.run.runId));
    await waitFor(() => expect(result.current.run?.status).toBe("ready"));
    const reads = run.mock.calls.length;

    const input = { runId: open.run.runId, waitId: "4:1", value: { ok: true } };
    let first: unknown;
    await act(async () => {
      first = await result.current.signal(input);
    });
    expect(first).toEqual({ status: "lost" });
    expect(run.mock.calls.length).toBeGreaterThan(reads);
    await act(async () => {
      await result.current.signal(input);
    });
    const [a, b] = command.mock.calls.map((call) => call[0] as { signalId: string });
    expect(a?.signalId).toBeTruthy();
    expect(b?.signalId).toBe(a?.signalId);
  });
});
