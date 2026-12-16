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
      .mockResolvedValue(page(first, "cursor-1"));
    const client = fakeClient({ runs });
    const { result } = renderHook(() => useWorkflowsController({ client, projectId: PROJECT }));
    await waitFor(() => expect(result.current.runs.status).toBe("ready"));
    act(() => result.current.loadMoreRuns());
    await waitFor(() => {
      const state = result.current.runs;
      expect(state.status === "ready" && state.value.items.length).toBe(3);
    });

    act(() => result.current.refresh());
    await waitFor(() => expect(runs).toHaveBeenCalledTimes(3));
    await act(async () => undefined);
    const state = result.current.runs;
    expect(state.status === "ready" && state.value.items.map((item) => item.runId)).toEqual([
      "run-0",
      "run-1",
      "run-later",
    ]);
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
