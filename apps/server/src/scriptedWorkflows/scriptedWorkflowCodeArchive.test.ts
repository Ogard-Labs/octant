import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeProjectId, type UtcTimestamp } from "@octant/contracts";
import type { ScriptedWorkflowRunEvent } from "@octant/contracts/scripted-workflows";
import { changeProjectLifecycle } from "@octant/domain/project-policy";
import { scriptedWorkflowNewThreadId } from "./scriptedWorkflowEventStore";
import { heldReply, RealWorkflowHost } from "./scriptedWorkflowRealHost.test-support";

/*
 * A checkout Project archived or erased on each side of each of Code's barriers,
 * on the real host: Code's own creation, its controller and its result append
 * are real, and the real live-fact reader reads the Project's own record. The
 * change lands inside the call Code makes at the barrier, so it commits
 * exactly on that side of it.
 */

const hosts: RealWorkflowHost[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const host of hosts.splice(0)) await host.close();
});

const WAIT = { timeout: 30_000, interval: 25 } as const;
const MARKER = "[fx:code-archive]";

type EventName = ScriptedWorkflowRunEvent["name"];

function eventsNamed<N extends EventName>(
  host: RealWorkflowHost,
  runId: string,
  name: N,
): Array<Extract<ScriptedWorkflowRunEvent, { name: N }>> {
  return host.engine.store.projection
    .runEvents(runId)
    .filter(
      (event): event is Extract<ScriptedWorkflowRunEvent, { name: N }> => event.name === name,
    );
}

function runOf(host: RealWorkflowHost, runId: string) {
  const run = host.engine.store.readRun(runId);
  if (run === undefined) throw new Error(`no run ${runId}`);
  return run;
}

async function codeHost(): Promise<RealWorkflowHost> {
  const host = await RealWorkflowHost.create();
  hosts.push(host);
  host.codeProject = true;
  // An archive is a change of the live facts, read from the Project's own record.
  host.realPolicy = true;
  await host.start();
  return host;
}

/**
 * Archives or unarchives the checkout Project in the journal, in the same
 * synchronous step the Project service commits it with, so the change can
 * land inside one of Code's synchronous barrier calls.
 */
function setProjectLifecycle(host: RealWorkflowHost, lifecycle: "active" | "archived"): void {
  const persistence = host.boot.persistence;
  const project = persistence.readProject(decodeProjectId(host.checkoutProjectId));
  if (project === undefined) throw new Error("the Project is missing");
  const next = changeProjectLifecycle(project, lifecycle, new Date().toISOString() as UtcTimestamp);
  persistence.journal.append({
    aggregate: { aggregateType: "project", aggregateId: project.id },
    expectedVersion: project.version,
    events: [
      {
        eventId: randomUUID(),
        eventName: "project.lifecycle-changed@1",
        eventVersion: 1,
        correlationId: randomUUID(),
        actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000001" },
        occurredAt: new Date().toISOString(),
        payload: { project: next },
      },
    ],
  });
}

function eraseProject(host: RealWorkflowHost) {
  return host.boot.json("/api/host-control/thread-purge", "POST", {
    scope: { kind: "project", projectId: host.checkoutProjectId },
    confirm: true,
  });
}

/**
 * Code's barriers, in the order a new-thread step meets them:
 * - `before-creation`: just before Code asks the creation fence at its boundary;
 * - `after-creation`: the fence answered current, the worktree is not made yet;
 * - `before-send`: the thread is made and linked, the start not handed to Code;
 * - `acceptance`: Code's controller took the turn, before its final check;
 * - `running`: Code recorded `running` and the provider has the request.
 */
type Row = "before-creation" | "after-creation" | "before-send" | "acceptance" | "running";
type Column = "archive" | "erasure";

const ROWS: ReadonlyArray<Row> = [
  "before-creation",
  "after-creation",
  "before-send",
  "acceptance",
  "running",
];

interface Cell {
  readonly runId: string;
  readonly definitionId: string;
  readonly held: ReturnType<typeof heldReply>;
  /** The purge the erasure column started, once it answers. */
  readonly erased: () => Promise<unknown>;
}

/**
 * Starts a Code step and commits the column's change at the row's barrier.
 * An erasure inside one of Code's synchronous calls can only raise the barrier
 * the purge raises first; the purge itself is started there and runs on.
 */
async function arrive(host: RealWorkflowHost, row: Row, column: Column): Promise<Cell> {
  const held = heldReply();
  host.provider.respond = () => held.reply;
  let erasing: Promise<unknown> | undefined;
  let releaseBarrier: (() => void) | undefined;
  const now = () => {
    if (column === "archive") {
      setProjectLifecycle(host, "archived");
      return;
    }
    releaseBarrier = host.engine.ownership.raiseBarrier({
      kind: "project",
      projectId: host.checkoutProjectId,
    });
    // The route's purge raises its own barrier; ours stands until it answers.
    erasing = eraseProject(host).finally(() => releaseBarrier?.());
  };
  switch (row) {
    case "before-creation":
      host.codeBarriers.beforeCreationBoundary = now;
      break;
    case "after-creation":
      host.codeBarriers.afterCreationBoundary = now;
      break;
    case "before-send":
      host.codeBarriers.beforeSend = now;
      break;
    case "acceptance":
      host.codeBarriers.beforeAcceptance = now;
      break;
    case "running":
      break;
  }
  const { definitionId, runId } = await host.startCodeStep(MARKER);
  if (row === "running") {
    await vi.waitFor(() => expect(host.provider.requestsMarked(MARKER)).toHaveLength(1), WAIT);
    now();
  }
  return {
    runId,
    definitionId,
    held,
    erased: async () => {
      await vi.waitFor(() => expect(erasing).toBeDefined(), WAIT);
      return erasing;
    },
  };
}

/** No turn of the claim's operation ever recorded `running`. */
function neverRunning(host: RealWorkflowHost, operationId: string): void {
  const observed = host.engine.host.code?.observeOperation(operationId);
  expect(observed?.status).toBe("read");
  const records = observed?.status === "read" ? observed.records : [];
  expect(records.some((record) => record.kind === "result" && record.state === "running")).toBe(
    false,
  );
}

describe("a checkout Project archived on either side of each Code barrier", () => {
  it.each(ROWS.map((row) => ({ row })))(
    "archive at $row",
    async ({ row }) => {
      const host = await codeHost();
      const cell = await arrive(host, row, "archive");
      const { runId } = cell;
      const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);

      if (row === "running") {
        // An accepted checkout turn runs to its end, which is recorded.
        await host.settle(runId);
        expect(host.names(runId)).not.toContain("turn-ended");
        cell.held.release({ kind: "text", text: "Labelled it." });
        await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);
        expect(eventsNamed(host, runId, "launch-refused")).toHaveLength(0);
        expect(eventsNamed(host, runId, "turn-ended")[0]?.payload.outcome).toBe("completed");
        expect(eventsNamed(host, runId, "step-settled")[0]?.payload.outcome).toBe("done");

        // The next claim is the first to meet the archived Project.
        await host.settle(runId);
        const next = host.script(runId);
        next.agent("code-step", { brief: `${MARKER} Label the report.` });
        next.agent("second", { brief: "[fx:code-second] Label it again." });
        await vi.waitFor(
          () => expect(runOf(host, runId).pause?.payload.reason).toBe("authority-changed"),
          WAIT,
        );
        expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
        expect(host.provider.requests).toHaveLength(1);
        return;
      }

      await vi.waitFor(
        () => expect(runOf(host, runId).pause?.payload.reason).toBe("authority-changed"),
        WAIT,
      );
      await host.settle(runId);
      const { operationId } = host.codeClaim(runId);
      expect(eventsNamed(host, runId, "launch-refused")[0]?.payload).toMatchObject({
        cause: "authority",
        phase: row === "before-creation" ? "creation" : "admission",
        by: "fence",
      });
      expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload).toMatchObject({
        proof: "answer",
        reason: "authority",
      });
      expect(eventsNamed(host, runId, "launch-accepted")).toHaveLength(0);
      expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
      expect(runOf(host, runId).agentTurnsReserved).toBe(0);
      neverRunning(host, operationId);
      expect(host.provider.requests).toHaveLength(0);
      if (row === "before-creation") {
        // Refused at the boundary: Code made nothing.
        expect(host.engine.host.code?.readThread(threadId)).toBeUndefined();
        expect(host.engine.host.code?.threadOnRecord(threadId)).toBe(false);
        expect(await host.codeWorktrees()).toEqual([]);
      } else {
        // Past the boundary the creation finishes; the send is what is refused.
        expect(host.engine.host.code?.readThread(threadId)).toBeDefined();
        expect(await host.codeWorktrees()).toHaveLength(1);
        expect(host.engine.host.code?.providerTurnsOnThread(threadId)).toEqual(
          row === "acceptance" ? [operationId] : [],
        );
      }
    },
    90_000,
  );
});

describe("a checkout Project erased on either side of each Code barrier", () => {
  /**
   * What the run, Code and the provider held when the purge found the Project
   * quiet, before it erased the Project's threads and worktrees.
   */
  async function quietState(host: RealWorkflowHost) {
    const runId = host.engine.store.projection.runIds()[0];
    const run = runId === undefined ? undefined : host.engine.store.readRun(runId);
    const claim = run?.steps[0]?.attempts[0]?.claims[0];
    const threadId = runId === undefined ? undefined : scriptedWorkflowNewThreadId(runId, 1, 1);
    const code = host.engine.host.code;
    return {
      cause: run?.cancel?.payload.cause,
      outcome: run?.ended?.payload.outcome,
      operationId: claim?.identity.mode === "code" ? claim.identity.operationId : undefined,
      refused: runId === undefined ? [] : eventsNamed(host, runId, "launch-refused"),
      unsent: runId === undefined ? [] : eventsNamed(host, runId, "launch-unsent"),
      turnEnds: runId === undefined ? [] : eventsNamed(host, runId, "turn-ended"),
      requests: host.provider.requestsMarked(MARKER).length,
      threadMade: threadId !== undefined && code?.readThread(threadId) !== undefined,
      threadTurns: threadId === undefined ? [] : (code?.providerTurnsOnThread(threadId) ?? []),
      worktrees: await host.codeWorktrees(),
    };
  }

  it.each(ROWS.map((row) => ({ row })))(
    "erasure at $row",
    async ({ row }) => {
      const host = await codeHost();
      const quiet: Array<Awaited<ReturnType<typeof quietState>>> = [];
      const driver = host.engine.driver;
      const quiesce = driver.quiesce.bind(driver);
      vi.spyOn(driver, "quiesce").mockImplementation(async (scope) => {
        const erasure = await quiesce(scope);
        quiet.push(await quietState(host));
        return erasure;
      });
      const cell = await arrive(host, row, "erasure");
      const threadId = scriptedWorkflowNewThreadId(cell.runId, 1, 1);
      await cell.erased();

      // The purge's cancel ended the run, and only then were its records erased.
      expect(quiet).toHaveLength(1);
      const seen = quiet[0];
      expect(seen).toMatchObject({ cause: "erasure", outcome: "cancelled" });
      const operationId = seen?.operationId;
      if (operationId === undefined) throw new Error("the step was never claimed");
      expect(host.engine.store.projection.runIds()).toEqual([]);
      expect(host.engine.store.projection.definition(cell.definitionId)).toBeUndefined();

      if (row === "running") {
        // An accepted checkout turn is interrupted by identity before the erasure.
        expect(seen?.requests).toBe(1);
        expect(seen?.turnEnds[0]?.payload.outcome).toBe("stopped");
        expect(host.provider.requestsMarked(MARKER)).toHaveLength(1);
        return;
      }
      // Before Code's running record the barrier refuses: nothing reaches the provider.
      expect(seen?.requests).toBe(0);
      expect(host.provider.requests).toHaveLength(0);
      neverRunning(host, operationId);
      if (row === "before-creation") {
        expect(seen?.refused[0]?.payload).toMatchObject({ cause: "erasing", phase: "creation" });
        expect(host.engine.host.code?.readThread(threadId)).toBeUndefined();
        expect(host.engine.host.code?.threadOnRecord(threadId)).toBe(false);
        expect(await host.codeWorktrees()).toEqual([]);
      } else if (row === "after-creation") {
        // Read before the purge erased anything: the erasure stopped the
        // creation, and the claim reads as cancelled. Code rolled the creation
        // back, or a thread already bound stays empty.
        expect(seen?.refused[0]?.payload.phase).toBe("creation");
        expect(["erasing", "cancelled"]).toContain(seen?.refused[0]?.payload.cause);
        expect(seen?.unsent[0]?.payload.reason).toBe("cancelled");
        if (seen?.threadMade === true) expect(seen.threadTurns).toEqual([]);
        else expect(seen?.worktrees).toEqual([]);
      } else {
        expect(seen?.refused[0]?.payload.phase).toBe("admission");
        expect(["erasing", "cancelled"]).toContain(seen?.refused[0]?.payload.cause);
      }
    },
    90_000,
  );
});

describe("the first new Code claim after its Project is unarchived", () => {
  it("is refused while archived, pauses again on a Continue after unarchiving, and creates and sends once a Reauthorize approves the Project's new version", async () => {
    const host = await codeHost();
    host.codeBarriers.beforeCreationBoundary = () => setProjectLifecycle(host, "archived");
    const { runId } = await host.startCodeStep(MARKER);
    await vi.waitFor(
      () => expect(runOf(host, runId).pause?.payload.reason).toBe("authority-changed"),
      WAIT,
    );
    const fx = host.workflowService();
    fx.held.add(host.checkoutProjectId);

    // An archived Project is a fact no approval can hold.
    const archivedSheet = fx.service.revision(fx.window, runId);
    if (archivedSheet.status !== "found") throw new Error("the run has no revision to show");
    expect(
      fx.service.command(fx.window, {
        kind: "reauthorize",
        runId,
        commandId: "reauthorize-archived",
        pausedAt: runOf(host, runId).pause?.version ?? 0,
        revisionId: archivedSheet.revisionId,
        factsDigest:
          archivedSheet.current.status === "read" ? archivedSheet.current.factsDigest : "",
      }),
    ).toMatchObject({ status: "refused", reason: "project-inactive" });
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);

    setProjectLifecycle(host, "active");
    // Unarchiving gives the Project a new version, which the run's approval does not hold.
    const firstPause = runOf(host, runId).pause?.version ?? 0;
    const continued = host.engine.driver.command({
      kind: "continue",
      runId,
      commandId: "continue-active",
      principal: { kind: "local-user" },
      pausedAt: firstPause,
    });
    expect(continued.status).toBe("done");
    await host.settle(runId);
    await vi.waitFor(() => {
      // A new pause, not the one the Continue answered.
      expect(runOf(host, runId).pause?.version ?? 0).toBeGreaterThan(firstPause);
      expect(runOf(host, runId).pause?.payload.reason).toBe("authority-changed");
    }, WAIT);
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(1);
    expect(host.provider.requests).toHaveLength(0);

    const sheet = fx.service.revision(fx.window, runId);
    if (sheet.status !== "found" || sheet.current.status !== "read") {
      throw new Error("the sheet has no facts to approve");
    }
    const outcome = fx.service.command(fx.window, {
      kind: "reauthorize",
      runId,
      commandId: "reauthorize-active",
      pausedAt: runOf(host, runId).pause?.version ?? 0,
      revisionId: sheet.revisionId,
      factsDigest: sheet.current.factsDigest,
    });
    expect(outcome.status).toBe("done");

    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);
    // The first claim made nothing; the second creates the thread and its turn runs once.
    expect(eventsNamed(host, runId, "launch-claimed")).toHaveLength(2);
    expect(eventsNamed(host, runId, "launch-accepted")).toHaveLength(1);
    expect(eventsNamed(host, runId, "step-settled")[0]?.payload.outcome).toBe("done");
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    expect(host.engine.host.code?.readThread(threadId)).toBeDefined();
    expect(host.provider.requestsMarked(MARKER)).toHaveLength(1);
  }, 90_000);
});
