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
}

afterEach(() => {
  vi.useRealTimers();
  setVisibility("visible");
});

describe("useWorkflowsController", () => {
  it("lists the chosen Project's runs and pages by 50", async () => {
    const first = workflowRunSummaryFixture({ runId: "run-a" });
    const second = workflowRunSummaryFixture({ runId: "run-b", status: "ended" });
    const runs = vi
      .fn()
      .mockResolvedValueOnce(page([first], "cursor-1"))
      .mockResolvedValue(page([second]));
    const client = fakeClient({ runs });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));

    await waitFor(() => expect(result.current.runs.status).toBe("ready"));
    expect(runs).toHaveBeenCalledWith({ projectId: PROJECT, limit: 50 }, expect.anything());

    act(() => result.current.loadMoreRuns());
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
    const runs = vi
      .fn()
      .mockResolvedValueOnce(page(first, "cursor-1"))
      .mockResolvedValueOnce(page([later]))
      .mockImplementation(async (input: { cursor?: string }) =>
        input.cursor === undefined ? page(first, "cursor-1") : page([later]),
      );
    const client = fakeClient({ runs });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await waitFor(() => expect(result.current.runs.status).toBe("ready"));
    act(() => result.current.loadMoreRuns());
    await waitFor(() => {
      const state = result.current.runs;
      expect(state.status === "ready" && state.value.items.length).toBe(3);
    });

    act(() => result.current.refresh());
    await waitFor(() => expect(runs).toHaveBeenCalledTimes(4));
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

    setVisibility("hidden");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(runs).toHaveBeenCalledTimes(1);

    setVisibility("visible");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(runs).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(runs).toHaveBeenCalledTimes(2);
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
