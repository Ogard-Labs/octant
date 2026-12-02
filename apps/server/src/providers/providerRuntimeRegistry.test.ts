import { decodeProviderInstanceId, decodeProviderObservedState } from "@octant/contracts";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Effect, Exit, Scope } from "effect";
import { ProviderRuntimeRegistry } from "./providerRuntimeRegistry";

const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000001");
const otherId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000002");

const capabilities = {
  streaming: "supported",
  resume: "supported",
  interruption: "supported",
  approvals: "supported",
  userQuestions: "supported",
  reasoning: "supported",
  usage: "supported",
  toolActivity: "supported",
  fileChanges: "supported",
  diffs: "supported",
  taskProgress: "supported",
  nativeChildAgents: "supported",
  harnessAutoReview: "unsupported",
  nativeAttachments: "supported",
  nativeWebResearch: "supported",
  appManagedTools: "supported",
  citations: "supported",
} as const;

describe("ProviderRuntimeRegistry", () => {
  it("keeps leased runtimes apart, survives one lease's exit, and closes idle leases beyond three", async () => {
    vi.useFakeTimers();
    const registry = new ProviderRuntimeRegistry();
    const closed: string[] = [];
    const exits = new Map<string, () => void>();
    let invalidated = 0;
    registry.onRuntimeInvalidated(instanceId, () => {
      invalidated += 1;
    });
    const lease = (name: string) =>
      Effect.runPromise(
        Effect.scoped(
          registry.acquireRuntime(instanceId, {
            idleMs: 30_000,
            lease: name,
            start: async () => ({
              value: name,
              exited: new Promise<void>((resolve) => exits.set(name, resolve)),
              close: async () => void closed.push(name),
            }),
          }),
        ),
      );
    try {
      expect(await lease("a")).toBe("a");
      expect(await lease("b")).toBe("b");
      expect(registry.hasRuntime(instanceId)).toBe(true);

      // One thread's process ending is that thread's to observe.
      exits.get("a")?.();
      await vi.advanceTimersByTimeAsync(0);
      expect(invalidated).toBe(0);
      expect(closed).toEqual(["a"]);

      for (const name of ["c", "d", "e"]) {
        await lease(name);
        await vi.advanceTimersByTimeAsync(1);
      }
      // Four idle leases on the instance; the one idle longest is closed.
      expect(closed).toEqual(["a", "b"]);
      await registry.invalidateRuntime(instanceId);
      expect([...closed].sort()).toEqual(["a", "b", "c", "d", "e"]);
      expect(invalidated).toBe(1);
    } finally {
      await registry.closeAll();
      vi.useRealTimers();
    }
  });

  it("expires idle native sessions and retains only four most recently released runtimes", async () => {
    vi.useFakeTimers();
    const registry = new ProviderRuntimeRegistry();
    const closes: Array<ReturnType<typeof vi.fn>> = [];
    try {
      for (let index = 0; index < 5; index += 1) {
        const identity = `session-${index}`;
        const claim = registry.claimNativeSession(instanceId, identity);
        if (claim.status !== "claimed") throw new Error("Expected reservation");
        const close = vi.fn(async () => claim.release());
        closes.push(close);
        await registry.retainNativeSessionRuntime(instanceId, identity, {
          value: index,
          compatibility: "same",
          close,
        });
      }
      expect(closes[0]).toHaveBeenCalledTimes(1);
      expect(closes[1]).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(30_000);
      for (const close of closes) expect(close).toHaveBeenCalledTimes(1);
      registry.claimExecutableUpdate("pi", [instanceId]);
    } finally {
      await registry.closeAll();
      vi.useRealTimers();
    }
  });

  it("keeps ownership through incompatible runtime cleanup and refuses late shutdown admission", async () => {
    const registry = new ProviderRuntimeRegistry();
    const claim = registry.claimNativeSession(instanceId, "session");
    if (claim.status !== "claimed") throw new Error("Expected reservation");
    let finish = () => {};
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const close = vi.fn(async () => {
      await gate;
      claim.release();
    });
    await registry.retainNativeSessionRuntime(instanceId, "session", {
      value: 1,
      compatibility: "old",
      close,
    });
    const taking = registry.takeNativeSessionRuntime(instanceId, "session", "new");
    expect(registry.claimNativeSession(instanceId, "session").status).toBe("refused");
    finish();
    expect(await taking).toBeUndefined();
    const next = registry.claimNativeSession(instanceId, "session");
    if (next.status !== "claimed") throw new Error("Expected next reservation");
    await registry.closeAll();
    const lateClose = vi.fn(async () => next.release());
    await registry.retainNativeSessionRuntime(instanceId, "session", {
      value: 2,
      compatibility: "new",
      close: lateClose,
    });
    expect(lateClose).toHaveBeenCalledTimes(1);
    expect(registry.claimNativeSession(instanceId, "another").status).toBe("refused");
  });

  it("drains parked native runtimes before a CLI update", async () => {
    const registry = new ProviderRuntimeRegistry();
    const claim = registry.claimNativeSession(instanceId, "session");
    if (claim.status !== "claimed") throw new Error("Expected reservation");
    const close = vi.fn(async () => claim.release());
    await registry.retainNativeSessionRuntime(instanceId, "session", {
      value: 1,
      compatibility: "same",
      close,
    });
    registry.claimExecutableUpdate("pi", [instanceId]);
    expect(await registry.takeNativeSessionRuntime(instanceId, "session", "same")).toBeUndefined();
    await registry.invalidateRuntime(instanceId);
    expect(close).toHaveBeenCalledTimes(1);
    registry.releaseExecutableUpdate("pi");
    await registry.closeAll();
  });

  it("excludes updates during native session startup and ignores stale releases", async () => {
    const registry = new ProviderRuntimeRegistry();
    const first = registry.claimNativeSession(instanceId, "native-session");
    if (first.status !== "claimed") throw new Error("Expected reservation");
    expect(registry.claimNativeSession(instanceId, "native-session").status).toBe("refused");
    expect(() => registry.claimExecutableUpdate("pi", [instanceId])).toThrow(
      /Stop active sessions/,
    );
    await expect(registry.invalidateRuntime(instanceId)).rejects.toThrow(/Stop active sessions/);
    first.release();
    const next = registry.claimNativeSession(instanceId, "native-session");
    if (next.status !== "claimed") throw new Error("Expected next reservation");
    first.release();
    expect(registry.claimNativeSession(instanceId, "native-session").status).toBe("refused");
    next.release();
    registry.claimExecutableUpdate("pi", [instanceId]);
    expect(registry.claimNativeSession(instanceId, "native-session")).toMatchObject({
      status: "refused",
      failure: { category: "unavailable" },
    });
    registry.releaseExecutableUpdate("pi");
    await expect(registry.invalidateRuntime(instanceId)).resolves.toBeUndefined();
  });

  it("stores observed state independently from durable configuration", () => {
    const registry = new ProviderRuntimeRegistry();
    const observed = decodeProviderObservedState({
      instanceId,
      readiness: "ready",
      processState: "running",
      models: [],
      capabilities,
      observedAt: "2026-07-14T10:00:00.000Z",
    });
    registry.setObservedState(observed);
    expect(registry.observedStates()).toEqual([observed]);
    registry.clearObservedState(instanceId);
    expect(registry.observedStates()).toEqual([]);
  });

  it("stores runtime-only compatible protocol observations and clears them on invalidation", async () => {
    const registry = new ProviderRuntimeRegistry();
    registry.setCompatibleProtocol(instanceId, "chat-completions");
    expect(registry.compatibleProtocol(instanceId)).toBe("chat-completions");
    await registry.invalidateRuntime(instanceId);
    expect(registry.compatibleProtocol(instanceId)).toBeUndefined();
  });

  it("tracks active sessions per instance without allowing negative counts", () => {
    const registry = new ProviderRuntimeRegistry();
    registry.setActiveSessionCount(instanceId, 2);
    expect(registry.activeSessionCount(instanceId)).toBe(2);
    expect(registry.activeSessionCount(otherId)).toBe(0);
    expect(() => registry.setActiveSessionCount(instanceId, -1)).toThrow(/non-negative/i);
  });

  it("projects bounded aggregate activity and attention facts", () => {
    const registry = new ProviderRuntimeRegistry();
    const observed = decodeProviderObservedState({
      instanceId,
      readiness: "degraded",
      processState: "running",
      models: [],
      capabilities,
      observedAt: "2026-07-14T10:00:00.000Z",
    });
    registry.setObservedState(observed);
    registry.setActiveSessionCount(instanceId, 3);

    expect(registry.activeSessionTotal()).toBe(3);
    expect(registry.attentionRequired()).toBe(true);
  });

  it("reports a provider that needs sign-in as attention while counting no running work", () => {
    const registry = new ProviderRuntimeRegistry();
    registry.setObservedState(
      decodeProviderObservedState({
        instanceId,
        readiness: "unauthenticated",
        processState: "stopped",
        models: [],
        capabilities,
        observedAt: "2026-07-14T10:00:00.000Z",
      }),
    );

    expect(registry.attentionRequired()).toBe(true);
    expect(registry.attentionReason()).toBe("provider-not-ready");
    expect(registry.activeSessionTotal()).toBe(0);
  });

  it("does not ask for attention while a provider's check is still running", () => {
    const registry = new ProviderRuntimeRegistry();
    registry.setObservedState(
      decodeProviderObservedState({
        instanceId,
        readiness: "checking",
        processState: "stopped",
        models: [],
        capabilities,
        observedAt: "2026-07-14T10:00:00.000Z",
      }),
    );

    expect(registry.attentionRequired()).toBe(false);
    expect(registry.attentionReason()).toBeUndefined();
  });

  it("reports a provider process that stopped under live sessions, but not a running one", () => {
    const registry = new ProviderRuntimeRegistry();
    const observe = (processState: "running" | "stopped") =>
      registry.setObservedState(
        decodeProviderObservedState({
          instanceId,
          readiness: "ready",
          processState,
          models: [],
          capabilities,
          observedAt: "2026-07-14T10:00:00.000Z",
        }),
      );
    registry.setActiveSessionCount(instanceId, 1);

    observe("running");
    expect(registry.attentionRequired()).toBe(false);
    observe("stopped");
    expect(registry.attentionRequired()).toBe(true);
    expect(registry.attentionReason()).toBe("provider-stopped");
    expect(registry.activeSessionTotal()).toBe(1);
  });

  it("preserves a running process across routine probe refreshes during active sessions while still reporting an actual stop", () => {
    const registry = new ProviderRuntimeRegistry();
    const readyProbe = decodeProviderObservedState({
      instanceId,
      readiness: "ready",
      processState: "stopped",
      models: [],
      capabilities,
      observedAt: "2026-07-14T10:00:00.000Z",
    });
    registry.setObservedState(readyProbe);
    expect(registry.observedState(instanceId)?.processState).toBe("stopped");
    expect(registry.attentionReason()).toBeUndefined();

    registry.setActiveSessionCount(instanceId, 1);
    registry.setObservedProcessState(instanceId, "running");
    expect(registry.observedState(instanceId)?.processState).toBe("running");
    expect(registry.attentionReason()).toBeUndefined();

    // A routine probe refresh during an active session must not clobber running back to stopped.
    const refreshed = registry.setObservedState(readyProbe, { preserveRunningProcess: true });
    expect(refreshed.processState).toBe("running");
    expect(registry.observedState(instanceId)?.processState).toBe("running");
    expect(registry.attentionReason()).toBeUndefined();

    // An actual mid-session stop must still raise provider-stopped and not be erased by a later probe.
    registry.setObservedProcessState(instanceId, "stopped");
    expect(registry.observedState(instanceId)?.processState).toBe("stopped");
    expect(registry.attentionReason()).toBe("provider-stopped");

    const afterCrash = registry.setObservedState(readyProbe, { preserveRunningProcess: true });
    expect(afterCrash.processState).toBe("stopped");
    expect(registry.attentionReason()).toBe("provider-stopped");

    // A failed probe reporting unavailable during a live session must not stay running.
    registry.setObservedProcessState(instanceId, "running");
    const unavailable = registry.setObservedState(
      decodeProviderObservedState({
        instanceId,
        readiness: "unavailable",
        processState: "stopped",
        models: [],
        capabilities,
        observedAt: "2026-07-14T10:01:00.000Z",
      }),
      { preserveRunningProcess: true },
    );
    expect(unavailable.processState).toBe("stopped");
    expect(registry.attentionReason()).toBe("provider-stopped");
  });

  it("tracks unexpectedly stopped active sessions per instance, keeps provider-stopped until every crashed session ends, and restores running for healthy survivors", () => {
    const registry = new ProviderRuntimeRegistry();
    const readyProbe = decodeProviderObservedState({
      instanceId,
      readiness: "ready",
      processState: "stopped",
      models: [],
      capabilities,
      observedAt: "2026-07-14T10:00:00.000Z",
    });
    registry.setObservedState(readyProbe);

    const s1 = registry.beginActiveSession(instanceId);
    const s2 = registry.beginActiveSession(instanceId);
    expect(registry.activeSessionCount(instanceId)).toBe(2);
    expect(registry.observedState(instanceId)?.processState).toBe("running");
    expect(registry.attentionReason()).toBeUndefined();

    // Crash s1 (idempotent repeat call must not double-count).
    s1.markProcessStopped();
    s1.markProcessStopped();
    expect(registry.observedState(instanceId)?.processState).toBe("stopped");
    expect(registry.attentionReason()).toBe("provider-stopped");

    // Starting s3 while s1 is still crashed must not clear provider-stopped.
    const s3 = registry.beginActiveSession(instanceId);
    expect(registry.activeSessionCount(instanceId)).toBe(3);
    expect(registry.observedState(instanceId)?.processState).toBe("stopped");
    expect(registry.attentionReason()).toBe("provider-stopped");

    // Routine probes while s1 is crashed must not clear provider-stopped.
    const probeDuringCrash = registry.setObservedState(readyProbe, {
      preserveRunningProcess: true,
    });
    expect(probeDuringCrash.processState).toBe("stopped");
    expect(registry.attentionReason()).toBe("provider-stopped");

    // Ending s1 clears the last crash and restores running for healthy s2 and s3.
    s1.end();
    s1.end();
    expect(registry.activeSessionCount(instanceId)).toBe(2);
    expect(registry.observedState(instanceId)?.processState).toBe("running");
    expect(registry.attentionReason()).toBeUndefined();

    // Crash both s2 and s3; ending s2 alone must keep provider-stopped until s3 ends.
    s2.markProcessStopped();
    s3.markProcessStopped();
    expect(registry.observedState(instanceId)?.processState).toBe("stopped");
    expect(registry.attentionReason()).toBe("provider-stopped");

    s2.end();
    expect(registry.activeSessionCount(instanceId)).toBe(1);
    expect(registry.observedState(instanceId)?.processState).toBe("stopped");
    expect(registry.attentionReason()).toBe("provider-stopped");

    s3.end();
    expect(registry.activeSessionCount(instanceId)).toBe(0);
    expect(registry.observedState(instanceId)?.processState).toBe("stopped");
    expect(registry.attentionReason()).toBeUndefined();

    // A crash before any observation is not masked when the first routine probe arrives.
    registry.clearObservedState(instanceId);
    const s4 = registry.beginActiveSession(instanceId);
    const s5 = registry.beginActiveSession(instanceId);
    s4.markProcessStopped();
    const firstProbe = registry.setObservedState(readyProbe, { preserveRunningProcess: true });
    expect(firstProbe.processState).toBe("stopped");
    expect(registry.attentionReason()).toBe("provider-stopped");
    s4.end();
    expect(registry.observedState(instanceId)?.processState).toBe("running");
    expect(registry.attentionReason()).toBeUndefined();
    s5.end();
    expect(registry.observedState(instanceId)?.processState).toBe("stopped");

    // A failed readiness probe during a crash is not overwritten back to running when the crashed session ends.
    const s6 = registry.beginActiveSession(instanceId);
    const s7 = registry.beginActiveSession(instanceId);
    s6.markProcessStopped();
    registry.setObservedState(
      decodeProviderObservedState({
        instanceId,
        readiness: "unavailable",
        processState: "stopped",
        models: [],
        capabilities,
        observedAt: "2026-07-14T10:02:00.000Z",
      }),
      { preserveRunningProcess: true },
    );
    s6.end();
    expect(registry.activeSessionCount(instanceId)).toBe(1);
    expect(registry.observedState(instanceId)?.processState).toBe("stopped");
    expect(registry.attentionReason()).toBe("provider-stopped");
    s7.end();
  });

  it("shares an in-flight runtime for one instance and isolates different instances", async () => {
    const observedAcquireMs: number[] = [];
    const acquireKinds: string[] = [];
    const registry = new ProviderRuntimeRegistry({
      observeAcquireMs: (durationMs, kind) => {
        observedAcquireMs.push(durationMs);
        acquireKinds.push(kind);
      },
    });
    let starts = 0;
    const start = async () => ({
      value: { runtime: ++starts },
      close: async () => undefined,
    });
    const values = await Effect.runPromise(
      Effect.scoped(
        Effect.all([
          registry.acquireRuntime(instanceId, { start, idleMs: 30_000 }),
          registry.acquireRuntime(instanceId, { start, idleMs: 30_000 }),
          registry.acquireRuntime(otherId, { start, idleMs: 30_000 }),
        ]),
      ),
    );
    expect(values).toEqual([{ runtime: 1 }, { runtime: 1 }, { runtime: 2 }]);
    expect(starts).toBe(2);
    await Effect.runPromise(
      Effect.scoped(
        registry.acquireRuntime(instanceId, {
          start,
          idleMs: 30_000,
        }),
      ),
    );
    expect(observedAcquireMs).toHaveLength(4);
    expect(acquireKinds).toEqual(["started", "reused", "started", "reused"]);
    await registry.closeAll();
  });

  it("releases idle runtimes and atomically invalidates unexpected exits", async () => {
    const registry = new ProviderRuntimeRegistry();
    let closeCount = 0;
    let exit!: () => void;
    const exited = new Promise<void>((resolve) => {
      exit = resolve;
    });
    const observed = decodeProviderObservedState({
      instanceId,
      readiness: "ready",
      processState: "running",
      models: [],
      capabilities,
      observedAt: "2026-07-14T10:00:00.000Z",
    });
    registry.setObservedState(observed);
    let invalidations = 0;
    registry.onRuntimeInvalidated(instanceId, () => {
      invalidations += 1;
    });
    await Effect.runPromise(
      Effect.scoped(
        registry.acquireRuntime(instanceId, {
          idleMs: 5,
          start: async () => ({
            value: { runtime: 1 },
            exited,
            close: async () => {
              closeCount += 1;
            },
          }),
        }),
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(closeCount).toBe(1);

    await Effect.runPromise(
      Effect.scoped(
        registry
          .acquireRuntime(instanceId, {
            idleMs: 30_000,
            start: async () => ({ value: { runtime: 2 }, exited, close: async () => undefined }),
          })
          .pipe(
            Effect.tap(() =>
              Effect.promise(async () => {
                exit();
                await Promise.resolve();
              }),
            ),
          ),
      ),
    );
    await Promise.resolve();
    expect(registry.observedState(instanceId)).toBeUndefined();
    expect(invalidations).toBe(1);
    expect(registry.hasRuntime(instanceId)).toBe(false);
  });

  it("preserves typed startup failures while redacting unknown errors", async () => {
    const registry = new ProviderRuntimeRegistry();
    const typed = await Effect.runPromise(
      Effect.scoped(
        Effect.exit(
          registry.acquireRuntime(instanceId, {
            idleMs: 0,
            start: async () =>
              Promise.reject({
                category: "invalid-configuration",
                message: "OpenCode binary path is invalid.",
              }),
          }),
        ),
      ),
    );
    expect(String(typed)).toContain("invalid-configuration");
    const unknown = await Effect.runPromise(
      Effect.scoped(
        Effect.exit(
          registry.acquireRuntime(otherId, {
            idleMs: 0,
            start: async () => Promise.reject(new Error("private path")),
          }),
        ),
      ),
    );
    expect(String(unknown)).toContain("unavailable");
    expect(String(unknown)).not.toContain("private path");
  });

  it("invalidates an idle runtime before a configuration-dependent restart", async () => {
    const registry = new ProviderRuntimeRegistry();
    const close = vi.fn(async () => undefined);
    await Effect.runPromise(
      Effect.scoped(
        registry.acquireRuntime(instanceId, {
          idleMs: 30_000,
          start: async () => ({ value: "old-runtime", close }),
        }),
      ),
    );
    expect(registry.hasRuntime(instanceId)).toBe(true);
    await registry.invalidateRuntime(instanceId);
    expect(close).toHaveBeenCalledOnce();
    expect(registry.hasRuntime(instanceId)).toBe(false);
  });

  it("releases idle runtimes and parked sessions under memory pressure but never a leased runtime", async () => {
    const registry = new ProviderRuntimeRegistry();
    const idleClose = vi.fn(async () => undefined);
    const leasedClose = vi.fn(async () => undefined);
    await Effect.runPromise(
      Effect.scoped(
        registry.acquireRuntime(instanceId, {
          idleMs: 30_000,
          start: async () => ({ value: "idle", close: idleClose }),
        }),
      ),
    );
    const leaseScope = await Effect.runPromise(Scope.make());
    await Effect.runPromise(
      registry
        .acquireRuntime(otherId, {
          idleMs: 30_000,
          start: async () => ({ value: "leased", close: leasedClose }),
        })
        .pipe(Scope.provide(leaseScope)),
    );
    const claim = registry.claimNativeSession(instanceId, "parked");
    if (claim.status !== "claimed") throw new Error("Expected reservation");
    const parkedClose = vi.fn(async () => claim.release());
    await registry.retainNativeSessionRuntime(instanceId, "parked", {
      value: 1,
      compatibility: "same",
      close: parkedClose,
    });

    await expect(registry.releaseIdle()).resolves.toEqual({
      idleRuntimesStopped: 1,
      idleSessionsReleased: 1,
    });

    expect(idleClose).toHaveBeenCalledOnce();
    expect(parkedClose).toHaveBeenCalledOnce();
    expect(leasedClose).not.toHaveBeenCalled();
    expect(registry.hasRuntime(instanceId)).toBe(false);
    expect(registry.hasRuntime(otherId)).toBe(true);
    await expect(registry.releaseIdle()).resolves.toEqual({
      idleRuntimesStopped: 0,
      idleSessionsReleased: 0,
    });
    await Effect.runPromise(Scope.close(leaseScope, Exit.void));
    await registry.closeAll();
  });

  it("rejects explicit runtime invalidation while sessions are active", async () => {
    const registry = new ProviderRuntimeRegistry();
    registry.setActiveSessionCount(instanceId, 1);
    await expect(registry.invalidateRuntime(instanceId)).rejects.toMatchObject({
      message: "Stop active sessions before changing this provider runtime.",
    });
  });

  it("refuses a second updater and new sessions against the same executable until the first update releases", async () => {
    const registry = new ProviderRuntimeRegistry();
    registry.claimExecutableUpdate("/opt/homebrew/bin/kimi", [instanceId, otherId]);
    expect(() => registry.claimExecutableUpdate("/opt/homebrew/bin/kimi", [otherId])).toThrow(
      /already running/i,
    );
    expect(() => registry.setActiveSessionCount(otherId, 1)).toThrow(/CLI update/i);
    await expect(
      Effect.runPromise(
        Effect.scoped(
          registry.acquireRuntime(instanceId, {
            idleMs: 0,
            start: async () => ({ value: "should-not-start", close: async () => undefined }),
          }),
        ),
      ),
    ).rejects.toMatchObject({ message: /CLI update/i });
    registry.releaseExecutableUpdate("/opt/homebrew/bin/kimi");
    registry.setActiveSessionCount(otherId, 1);
    expect(registry.activeSessionCount(otherId)).toBe(1);
  });

  it("refuses an executable update while any alias instance still has an active session", () => {
    const registry = new ProviderRuntimeRegistry();
    registry.setActiveSessionCount(otherId, 1);
    expect(() =>
      registry.claimExecutableUpdate("/opt/homebrew/bin/kimi", [instanceId, otherId]),
    ).toThrow(/active sessions/i);
  });

  it("persists provider process ownership and removes it on close", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-provider-receipts-"));
    try {
      const registry = new ProviderRuntimeRegistry({
        receiptDirectory,
        processIdentity: async () => `sha256:${"a".repeat(64)}`,
      });
      await Effect.runPromise(
        Effect.scoped(
          registry.acquireRuntime(instanceId, {
            idleMs: 30_000,
            start: async () => ({
              value: { client: "consumer-value" },
              pid: 4321,
              close: async () => undefined,
            }),
          }),
        ),
      );
      expect(await readdir(receiptDirectory)).toHaveLength(1);
      await registry.closeAll();
      expect(await readdir(receiptDirectory)).toHaveLength(0);
    } finally {
      await rm(receiptDirectory, { recursive: true, force: true });
    }
  });

  it("persists provider ownership while runtime startup is still pending", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-provider-receipts-"));
    try {
      let releaseStartup!: () => void;
      const startupComplete = new Promise<void>((resolve) => {
        releaseStartup = resolve;
      });
      let resolveExit!: () => void;
      const exited = new Promise<void>((resolve) => {
        resolveExit = resolve;
      });
      const registry = new ProviderRuntimeRegistry({
        receiptDirectory,
        processIdentity: async () => `sha256:${"a".repeat(64)}`,
      });
      const acquired = Effect.runPromise(
        Effect.scoped(
          registry.acquireRuntime(instanceId, {
            idleMs: 30_000,
            start: async (onProcessStarted) => {
              const receipt = await onProcessStarted!({ pid: 4321, exited });
              await startupComplete;
              return {
                value: { client: "consumer-value" },
                pid: 4321,
                exited,
                receipt,
                close: async () => {
                  resolveExit();
                },
              };
            },
          }),
        ),
      );

      await vi.waitFor(async () => expect(await readdir(receiptDirectory)).toHaveLength(1));
      releaseStartup();
      await acquired;
      await registry.closeAll();
      await vi.waitFor(async () => expect(await readdir(receiptDirectory)).toHaveLength(0));
    } finally {
      await rm(receiptDirectory, { recursive: true, force: true });
    }
  });

  it("retains provider receipts when runtime cleanup fails", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-provider-receipts-"));
    try {
      const registry = new ProviderRuntimeRegistry({
        receiptDirectory,
        processIdentity: async () => `sha256:${"a".repeat(64)}`,
      });
      await Effect.runPromise(
        Effect.scoped(
          registry.acquireRuntime(instanceId, {
            idleMs: 30_000,
            start: async () => ({
              value: { client: "consumer-value" },
              pid: 4321,
              close: async () => {
                throw new Error("provider cleanup failed");
              },
            }),
          }),
        ),
      );

      await expect(registry.closeAll()).rejects.toThrow("provider cleanup failed");
      expect(await readdir(receiptDirectory)).toHaveLength(1);
    } finally {
      await rm(receiptDirectory, { recursive: true, force: true });
    }
  });

  it("observes recoverable idle cleanup failures instead of leaking a rejected promise", async () => {
    const registry = new ProviderRuntimeRegistry();
    const close = vi.fn(async () => {
      throw new Error("idle provider cleanup failed");
    });
    await Effect.runPromise(
      Effect.scoped(
        registry.acquireRuntime(instanceId, {
          idleMs: 1,
          start: async () => ({ value: "runtime", close }),
        }),
      ),
    );

    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(registry.hasRuntime(instanceId)).toBe(false);
    await expect(registry.closeAll()).resolves.toBeUndefined();
  });

  it("retains directly tracked receipts until the process group is gone", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-provider-receipts-"));
    try {
      let groupExists = true;
      let resolveExit!: () => void;
      const exited = new Promise<void>((resolve) => {
        resolveExit = resolve;
      });
      const registry = new ProviderRuntimeRegistry({
        receiptDirectory,
        processIdentity: async () => `sha256:${"a".repeat(64)}`,
        processGroupExists: () => groupExists,
        shutdownTimeoutMs: 20,
      });

      await registry.trackProcess(instanceId, { pid: 4321, exited });
      expect(await readdir(receiptDirectory)).toHaveLength(1);
      resolveExit();
      await Promise.resolve();
      expect(await readdir(receiptDirectory)).toHaveLength(1);

      groupExists = false;
      await vi.waitFor(async () => expect(await readdir(receiptDirectory)).toHaveLength(0));
    } finally {
      await rm(receiptDirectory, { recursive: true, force: true });
    }
  });

  it("revokes trusted observations and notifies listeners when runtime cleanup fails", async () => {
    const registry = new ProviderRuntimeRegistry();
    registry.setObservedState(
      decodeProviderObservedState({
        instanceId,
        readiness: "ready",
        processState: "running",
        models: [
          {
            id: "model-1",
            displayName: "Model One",
            source: "discovered",
            verification: "verified",
            reasoning: "supported",
            inputModalities: ["text"],
            options: [],
          },
        ],
        capabilities,
        observedAt: "2026-07-14T10:00:00.000Z",
      }),
    );
    const invalidated = vi.fn();
    registry.onRuntimeInvalidated(instanceId, invalidated);
    await Effect.runPromise(
      Effect.scoped(
        registry.acquireRuntime(instanceId, {
          idleMs: 30_000,
          start: async () => ({
            value: "uncertain-runtime",
            close: async () => {
              throw new Error("private cleanup detail");
            },
          }),
        }),
      ),
    );

    await expect(registry.invalidateRuntime(instanceId)).rejects.toThrow("private cleanup detail");
    expect(registry.observedState(instanceId)).toBeUndefined();
    expect(invalidated).toHaveBeenCalledOnce();
    expect(registry.hasRuntime(instanceId)).toBe(false);
  });
});
