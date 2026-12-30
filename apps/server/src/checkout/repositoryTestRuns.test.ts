import {
  decodeCodeCheckoutId,
  decodeCodeRepositoryTestDefinition,
  decodeCodeRepositoryTestRun,
  decodeThreadId,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { RepositoryTestRuns } from "./repositoryTestRuns";

const input = {
  threadId: decodeThreadId("30000000-0000-4000-8000-000000000001"),
  checkoutId: decodeCodeCheckoutId("40000000-0000-4000-8000-000000000001"),
  runId: "50000000-0000-4000-8000-000000000001",
  executionPolicy: "full-access",
  checkoutRoot: "/repo",
  environment: {},
  definition: decodeCodeRepositoryTestDefinition({
    id: "60000000-0000-4000-8000-000000000001",
    name: "test",
    source: {
      kind: "package-script",
      packagePath: "package.json",
      packageManager: "bun",
      script: "test",
    },
    argv: ["bun", "run", "test"],
    cwd: ".",
    environmentRefs: [],
    timeoutMs: 60_000,
    artifactPaths: [],
  }),
} as const;
const revision = "a".repeat(40);
const passed = decodeCodeRepositoryTestRun({
  id: input.runId,
  threadId: input.threadId,
  checkoutId: input.checkoutId,
  definition: input.definition,
  checkoutRevision: revision,
  executionPolicy: input.executionPolicy,
  startedAt: "2026-08-15T08:00:00.000Z",
  completedAt: "2026-08-15T08:01:00.000Z",
  exitCode: 0,
  termination: "exited",
  stdout: { text: "ok", byteLength: 2, truncated: false },
  stderr: { text: "", byteLength: 0, truncated: false },
  artifacts: [],
  verdict: "passed",
  concerns: [],
});
const owner = { threadId: input.threadId, checkoutId: input.checkoutId, testRunId: input.runId };
const discover = async () => [input.definition];

describe("repository test lifetime", () => {
  it("keeps a server test cancellable during revision lookup and rejects duplicate starts", async () => {
    const runs = new RepositoryTestRuns();
    const head = Promise.withResolvers<string>();
    const tests = {
      head: vi.fn((signal?: AbortSignal) => {
        expect(signal).toBeDefined();
        return head.promise;
      }),
      discover: vi.fn(discover),
      run: vi.fn(),
    };
    const pending = runs.run({ kind: "server", tests }, input);
    expect(await runs.run({ kind: "host", tests, revision }, input)).toMatchObject({
      status: "refused",
    });
    expect(
      runs.cancel({
        ...owner,
        checkoutId: decodeCodeCheckoutId("40000000-0000-4000-8000-000000000002"),
      }),
    ).toBe(false);
    expect(
      runs.cancel({
        ...owner,
        threadId: decodeThreadId("30000000-0000-4000-8000-000000000002"),
      }),
    ).toBe(false);
    expect(tests.head.mock.calls[0]?.[0]?.aborted).toBe(false);
    expect(runs.cancel(owner)).toBe(true);
    expect(tests.head.mock.calls[0]?.[0]?.aborted).toBe(true);
    head.resolve(revision);
    expect(await pending).toEqual({ status: "interrupted" });
    expect(tests.discover).not.toHaveBeenCalled();
    expect(tests.run).not.toHaveBeenCalled();
    expect(runs.cancel(owner)).toBe(false);
  });

  it.each(["host", "server"] as const)(
    "drains an active %s process before closing and accepts no late starts",
    async (kind) => {
      const runs = new RepositoryTestRuns();
      const entered = Promise.withResolvers<AbortSignal>();
      const stopped = Promise.withResolvers<void>();
      const notify = vi.fn();
      runs.onPassed(notify);
      const tests = {
        head: async () => revision,
        discover,
        run: async ({ signal }: { readonly signal: AbortSignal }) => {
          entered.resolve(signal);
          await stopped.promise;
          return passed;
        },
      };
      const running = runs.run({ kind, tests, revision }, input);
      const signal = await entered.promise;
      let closed = false;
      const closing = runs.close().then(() => {
        closed = true;
      });
      expect(signal.aborted).toBe(true);
      expect(await runs.run({ kind, tests, revision }, input)).toEqual({ status: "interrupted" });
      expect(closed).toBe(false);
      stopped.resolve();
      await closing;
      expect(await running).toEqual({ status: "interrupted" });
      expect(notify).not.toHaveBeenCalled();
      expect(closed).toBe(true);
      expect(runs.cancel(owner)).toBe(false);
    },
  );

  it.each(["reject", "unavailable"] as const)(
    "records an accepted stop when a server lookup ends with %s",
    async (response) => {
      const runs = new RepositoryTestRuns();
      const ready = Promise.withResolvers<void>();
      const lookup = Promise.withResolvers<void>();
      const tests = {
        head: async () => revision,
        discover,
        run: async () => {
          ready.resolve();
          await lookup.promise;
          return decodeCodeRepositoryTestRun({
            ...passed,
            termination: "unavailable",
            exitCode: null,
            verdict: "unavailable",
          });
        },
      };
      const pending = runs.run({ kind: "server", tests }, input);
      await ready.promise;
      expect(runs.cancel(owner)).toBe(true);
      if (response === "reject") lookup.reject(new Error("aborted"));
      else lookup.resolve();
      expect(await pending).toEqual({ status: "interrupted" });
    },
  );

  it("only announces matching local passes and isolates failed observers", async () => {
    const runs = new RepositoryTestRuns();
    const notify = vi.fn();
    runs.onPassed(() => {
      throw new Error("observer closed");
    });
    runs.onPassed(async () => {
      throw new Error("storage unavailable");
    });
    const unsubscribe = runs.onPassed(notify);
    const tests = { head: async () => revision, discover, run: async () => passed };
    expect(await runs.run({ kind: "server", tests }, input)).toMatchObject({ status: "ran" });
    expect(await runs.run({ kind: "host", tests, revision: "b".repeat(40) }, input)).toMatchObject({
      status: "refused",
      category: "stale",
    });
    expect(notify).not.toHaveBeenCalled();
    expect(await runs.run({ kind: "host", tests, revision }, input)).toMatchObject({
      status: "ran",
      run: passed,
    });
    expect(notify).toHaveBeenCalledWith({
      threadId: input.threadId,
      checkoutRoot: input.checkoutRoot,
      revision,
      runId: input.runId,
    });
    unsubscribe();
    await runs.run({ kind: "host", tests, revision }, input);
    expect(notify).toHaveBeenCalledOnce();
  });

  it("releases the run id when discovery fails", async () => {
    const runs = new RepositoryTestRuns();
    const tests = {
      discover: vi.fn(discover).mockRejectedValueOnce(new Error("disconnected")),
      run: async () => passed,
    };
    await expect(runs.run({ kind: "host", tests, revision }, input)).rejects.toThrow(
      "disconnected",
    );
    expect(await runs.run({ kind: "host", tests, revision }, input)).toMatchObject({
      status: "ran",
    });
  });

  it("answers what a run waits for, and that a stopped one never started", async () => {
    const runs = new RepositoryTestRuns();
    const settled = Promise.withResolvers<typeof passed>();
    let wait: ((waitingFor: "paused" | undefined) => void) | undefined;
    const tests = {
      discover,
      run: vi.fn((run: { readonly onWaiting?: (waitingFor: "paused" | undefined) => void }) => {
        wait = run.onWaiting;
        return settled.promise;
      }),
    };
    const pending = runs.run({ kind: "host", tests, revision }, input);
    await vi.waitFor(() => expect(wait).toBeDefined());
    const standing = { testRunId: input.runId, definitionId: input.definition.id };
    expect(runs.active(owner)).toEqual(standing);
    wait?.("paused");
    expect(runs.active(owner)).toEqual({ ...standing, waitingFor: "paused" });
    expect(runs.cancel(owner)).toBe(true);
    settled.resolve(
      decodeCodeRepositoryTestRun({
        ...passed,
        termination: "cancelled",
        exitCode: null,
        verdict: "cancelled",
      }),
    );
    expect(await pending).toMatchObject({ status: "ran", neverStarted: "paused" });
    expect(runs.active(owner)).toBeUndefined();
  });
});
