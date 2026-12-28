import { createHash } from "node:crypto";
import {
  decodeCodeEvidenceReference,
  decodeCheckoutThreadFailure,
  decodeCodeOperationResult,
  decodeThreadWithCheckout,
  type CodeEvidenceReference,
  type CodeOperationResult,
  type ThreadWithCheckout,
} from "@octant/contracts";
import type { ScriptedWorkflowFoldedRun } from "@octant/domain/scripted-workflow-policy";
import { afterEach, describe, expect, it } from "vitest";
import type {
  CodeCutOffOperationSettlement,
  CodeOperationObservation,
  CodeOperationObservedRecord,
} from "../checkout/codeOperationObservation";
import type { CodeOperationExecuteOptions } from "../checkout/codeOperationService";
import { CheckoutThreadServiceError } from "../checkout/checkoutThreadService";
import { StructuredOutputStore } from "../structuredOutput/structuredOutputService";
import {
  PROJECT_ID,
  ScriptedTestHarness,
  type FakeTurnEnd,
} from "./scriptedTestScript.test-support";
import {
  createScriptedWorkflowCodeLaunchPort,
  scriptedWorkflowCodePredecessorHolds,
} from "./scriptedWorkflowCodeLaunchPort";
import type { ScriptedWorkflowIngestionRecord } from "./scriptedWorkflowOutsideContent";
import type {
  ScriptedWorkflowCodeReceiver,
  ScriptedWorkflowCheckoutThreadCreation,
} from "./scriptedWorkflowHost";
import { scriptedWorkflowThreadLinkId } from "./scriptedWorkflowEventStore";
import type { ScriptedWorkflowFenceAnswer } from "./scriptedWorkflowOwnership";
import type { ScriptedWorkflowLaunchClaim } from "./scriptedWorkflowRunDriver";

const harnesses: ScriptedTestHarness[] = [];
afterEach(() => {
  for (const h of harnesses.splice(0)) h.close();
});

const PERSON = { kind: "local-user" } as const;
const AT = "2026-12-14T10:00:00.000Z";
const PROVIDER = "60000000-0000-4000-8000-000000000001";
const CURRENT: ScriptedWorkflowFenceAnswer = { status: "current" };
const REVOKED: ScriptedWorkflowFenceAnswer = { status: "refused", cause: "revoked" };

function sha256(text: string): string {
  return createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
}

function checkoutThread(id: string): ThreadWithCheckout {
  return decodeThreadWithCheckout({
    id,
    projectId: PROJECT_ID,
    bindingRevisionId: "70000000-0000-4000-8000-000000000001",
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId: "30000000-0000-4000-8000-000000000001",
    title: "triage",
    lifecycle: "active",
    providerInstanceId: PROVIDER,
    modelId: "model-test",
    executionPolicy: "approval-gated",
    autoApprove: true,
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/triage",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "main",
      outcomeKind: "local-implementation",
      confirmedAt: AT,
    },
    version: 1,
    createdAt: AT,
    updatedAt: AT,
  });
}

/**
 * A stand-in for Code as the host calls it: threads, observed operations by
 * id and the calls the adapter made, in order. Each test sets what Code
 * answers; nothing here is evidence about the real Code runtime.
 */
class StubCode implements ScriptedWorkflowCodeReceiver {
  readonly threads = new Map<string, ThreadWithCheckout>();
  readonly records = new Map<string, CodeOperationObservedRecord[]>();
  readonly asks = new Map<string, Array<{ ask: "question" | "approval"; requestId: string }>>();
  readonly live = new Set<string>();
  readonly busy = new Set<string>();
  readonly calls: string[] = [];
  readonly starts: Array<{
    readonly command: Readonly<Record<string, unknown>>;
    readonly options: CodeOperationExecuteOptions;
  }> = [];
  readonly staged: string[] = [];
  turns: string[] = [];
  hold: ReturnType<ScriptedWorkflowCodeReceiver["restartHold"]> = undefined;
  create: (
    creation: ScriptedWorkflowCheckoutThreadCreation,
    options: { readonly signal: AbortSignal; readonly onCreationBoundary: () => void },
  ) => Promise<void> = async (creation, options) => {
    options.onCreationBoundary();
    this.calls.push(`worktree:${creation.threadId}`);
    this.threads.set(creation.threadId, checkoutThread(creation.threadId));
  };
  start: (command: Readonly<Record<string, unknown>>) => CodeOperationResult = (command) =>
    decodeCodeOperationResult({
      kind: "provider-turn-state",
      operationId: command.operationId,
      state: "running",
    });
  settle: (threadId: string, operationId: string) => CodeCutOffOperationSettlement = () => ({
    status: "ended",
  });

  readonly readThread = (threadId: string) => this.threads.get(threadId);
  readonly threadOnRecord = (threadId: string) => this.threads.has(threadId);
  readonly threadPurged = () => false;
  readonly providerTurnsOnThread = () => this.turns;
  readonly threadBusy = (threadId: string) => this.busy.has(threadId);
  readonly createThread: ScriptedWorkflowCodeReceiver["createThread"] = (creation, options) =>
    this.create(creation, options);
  readonly recoverUnboundCreation = async () => ({ status: "clear" as const });
  readonly stageEvidence = async (_threadId: string, prompt: string) => {
    this.staged.push(prompt);
    return decodeCodeEvidenceReference({
      contentId: "80000000-0000-4000-8000-000000000001",
      digest: sha256(prompt),
      byteLength: Buffer.byteLength(prompt),
    }) satisfies CodeEvidenceReference;
  };
  readonly startTurn = async (
    command: Readonly<Record<string, unknown>>,
    options: CodeOperationExecuteOptions,
  ) => {
    this.calls.push(`start:${String(command.operationId)}`);
    this.starts.push({ command, options });
    return this.start(command);
  };
  readonly observeOperation = (operationId: string): CodeOperationObservation => {
    this.calls.push(`observe:${operationId}`);
    return {
      status: "read",
      records: this.records.get(operationId) ?? [],
      openAsks: this.asks.get(operationId) ?? [],
    };
  };
  readonly interruptOperation = async (input: {
    readonly threadId: string;
    readonly operationId: string;
  }) => {
    this.calls.push(`interrupt:${input.operationId}`);
    return "interrupted" as const;
  };
  readonly settleCutOffOperation = async (threadId: string, operationId: string) => {
    this.calls.push(`settle:${operationId}`);
    return this.settle(threadId, operationId);
  };
  readonly operationLive = (operationId: string) => this.live.has(operationId);
  readonly restartHold = () => this.hold;
  readonly prepareContinuation = async (threadId: string) => {
    this.calls.push(`prepare:${threadId}`);
    return { status: "ready" as const };
  };
  readonly liftRestartRecovery = async (threadId: string, operationId: string) => {
    this.calls.push(`lift:${threadId}:${operationId}`);
  };
  readonly releaseRestartQueue = async (threadId: string) => {
    this.calls.push(`release-queue:${threadId}`);
  };
  readonly resetValid = () => true;
  readonly stoppedPrompt = () => undefined;
  readonly replyOf = () => "Done.";
}

interface Setup {
  readonly h: ScriptedTestHarness;
  readonly code: StubCode;
  readonly runId: string;
  readonly port: ReturnType<typeof createScriptedWorkflowCodeLaunchPort>;
  readonly refusals: string[];
}

function setup(
  h: ScriptedTestHarness,
  runId: string,
  recordIngestion?: () => ScriptedWorkflowIngestionRecord,
): Setup {
  const code = new StubCode();
  const refusals: string[] = [];
  const port = createScriptedWorkflowCodeLaunchPort({
    store: h.store,
    ownership: {
      recordRefusal: (_claim, cause) => {
        refusals.push(cause);
        return { status: "refused", cause };
      },
    },
    outputs: new StructuredOutputStore(),
    code,
    admitOutput: () => "not-recorded",
    ...(recordIngestion === undefined ? {} : { recordIngestion }),
    clock: () => AT,
  });
  return { h, code, runId, port, refusals };
}

/** A checkout Project's run whose first agent step the test receiver ran and ended as `end`. */
async function codeRun(end: FakeTurnEnd = { kind: "completed" }): Promise<{
  readonly h: ScriptedTestHarness;
  readonly runId: string;
}> {
  const h = new ScriptedTestHarness();
  harnesses.push(h);
  h.receiver.checkoutProjects.add(PROJECT_ID);
  const runId = await h.start(h.enable());
  h.receiver.plan({ endsWith: end });
  h.script(runId).agent("triage", { brief: "Triage it." });
  await h.settle(runId);
  return { h, runId };
}

/** The step's claim at `index` of its latest attempt, as the driver hands it to the port. */
function claimOf(h: ScriptedTestHarness, runId: string, index = 0): ScriptedWorkflowLaunchClaim {
  const attempt = h.run(runId).steps[0]?.attempts.at(-1);
  const claim = attempt?.claims[index];
  if (attempt === undefined || claim === undefined) throw new Error("no such claim");
  return {
    runId,
    seq: 1,
    attempt: attempt.attempt,
    slot: claim.slot,
    claim: claim.claim,
    identity: claim.identity,
  };
}

function operationOf(claim: ScriptedWorkflowLaunchClaim): string {
  if (claim.identity.mode !== "code") throw new Error("not a Code claim");
  return claim.identity.operationId;
}

function linkedThreadOf(h: ScriptedTestHarness, runId: string): string {
  const link = h.store.projection.link(scriptedWorkflowThreadLinkId(runId, 1, 1));
  if (link === undefined) throw new Error("no thread");
  return link.workflowLinkedThreadId;
}

/** The step's request as the driver hands it to the port. */
const REQUEST = { brief: "Triage it.", corrections: 0, timeoutMs: 600_000 } as const;

function prepareInput(
  s: Setup,
  fences: ScriptedWorkflowFenceAnswer[],
  run?: ScriptedWorkflowFoldedRun,
) {
  const claim = claimOf(s.h, s.runId);
  return {
    claim,
    threadId: "50000000-0000-4000-8000-000000000001",
    continued: false,
    projectId: PROJECT_ID,
    request: REQUEST,
    run: run ?? s.h.run(s.runId),
    fence: () => fences.shift() ?? CURRENT,
    signal: new AbortController().signal,
  };
}

const started = (
  threadId: string,
  prompt = "Triage it.",
): Extract<CodeOperationObservedRecord, { readonly kind: "started" }> => ({
  kind: "started",
  at: AT,
  threadId,
  sessionId: "90000000-0000-4000-8000-000000000001",
  promptDigest: sha256(prompt),
});
const restart = decodeCheckoutThreadFailure({
  category: "interrupted",
  message: "Octant restarted.",
  cause: "restart",
});

describe("the Code launch port's thread creation", () => {
  it("a refusal at the creation boundary makes no worktree and no thread", async () => {
    const { h, runId } = await codeRun();
    const s = setup(h, runId);
    const answer = await s.port.prepareThread(prepareInput(s, [CURRENT, REVOKED]));
    expect(answer).toEqual({ status: "fenced", recorded: true });
    expect(s.code.calls.filter((call) => call.startsWith("worktree:"))).toEqual([]);
    expect(s.code.threads.size).toBe(0);
  });

  it("Code's own creation failure is not mistaken for a fence refusal", async () => {
    const { h, runId } = await codeRun();
    const s = setup(h, runId);
    s.code.create = async (_creation, options) => {
      options.onCreationBoundary();
      throw new CheckoutThreadServiceError(
        decodeCheckoutThreadFailure({
          category: "failed",
          message: "The worktree could not be made.",
        }),
      );
    };
    const answer = await s.port.prepareThread(prepareInput(s, []));
    expect(answer).toEqual({
      status: "refused",
      answer: "other-refusal",
      message: "The worktree could not be made.",
    });
  });

  it("an ignored outside-content record does not let the send go on", async () => {
    const { h, runId } = await codeRun();
    const s = setup(h, runId, () => "ignored");
    const marked = { ...h.run(runId), outsideContent: true };
    const answer = await s.port.prepareThread(prepareInput(s, [], marked));
    expect(answer).toMatchObject({ status: "refused", answer: "ingestion-unrecorded" });
    expect(s.code.starts).toEqual([]);
  });
});

describe("the Code launch port's send of a marked run", () => {
  it("records the run's ingestion on an existing thread after the busy check and again before each send, and refuses the send when it is not recorded", async () => {
    const { h, runId } = await codeRun();
    const answers: ScriptedWorkflowIngestionRecord[] = ["recorded", "already-recorded", "refused"];
    const asked: string[] = [];
    const s = setup(h, runId, () => {
      asked.push("record");
      return answers.shift() ?? "refused";
    });
    const claim = claimOf(h, runId);
    const thread = linkedThreadOf(h, runId);
    s.code.threads.set(thread, checkoutThread(thread));
    const marked = { ...h.run(runId), outsideContent: true };
    const send = () =>
      s.port.send({ claim, threadId: thread, request: REQUEST, run: marked, fence: () => CURRENT });

    expect(await send()).toMatchObject({ status: "accepted" });
    expect(asked).toEqual(["record", "record"]);
    expect(s.code.starts).toHaveLength(1);
    // The person cleared the mark and the record is refused: nothing starts.
    expect(await send()).toMatchObject({ status: "refused", answer: "ingestion-unrecorded" });
    expect(asked).toEqual(["record", "record", "record"]);
    expect(s.code.starts).toHaveLength(1);
  });
});

describe("the Code launch port's lookup", () => {
  it("a start-only record proves the launch unsent", async () => {
    const { h, runId } = await codeRun();
    const s = setup(h, runId);
    const claim = claimOf(h, runId);
    const thread = linkedThreadOf(h, runId);
    for (const records of [
      [started(thread)],
      [
        started(thread),
        { kind: "result", at: AT, threadId: thread, state: "failed", failure: restart } as const,
      ],
    ]) {
      s.code.records.set(operationOf(claim), records);
      expect(await s.port.lookup(claim)).toEqual({
        status: "absent",
        refusal: { answer: "nothing-journaled" },
      });
    }
  });

  it("a start no process runs any more is settled before the lookup reads it unsent, so the thread takes the next claim's turn", async () => {
    const { h, runId } = await codeRun();
    const s = setup(h, runId);
    const claim = claimOf(h, runId);
    const operationId = operationOf(claim);
    const thread = linkedThreadOf(h, runId);
    s.code.records.set(operationId, [started(thread)]);
    s.code.settle = () => {
      s.code.records.set(operationId, [
        started(thread),
        { kind: "result", at: AT, threadId: thread, state: "failed", failure: restart },
      ]);
      return { status: "unlaunched" };
    };
    expect(await s.port.lookup(claim)).toEqual({
      status: "absent",
      refusal: { answer: "nothing-journaled" },
    });
    expect(s.code.calls.filter((call) => call.startsWith("settle:"))).toEqual([
      `settle:${operationId}`,
    ]);

    // A settlement that cannot be recorded leaves the claim unread, never unsent.
    s.code.records.set(operationId, [started(thread)]);
    s.code.settle = () => ({ status: "append-failed" });
    expect(await s.port.lookup(claim)).toEqual({ status: "read-failed" });

    // A start this process still prepares is not settled under it.
    s.code.live.add(operationId);
    await s.port.lookup(claim);
    expect(s.code.calls.filter((call) => call.startsWith("settle:"))).toHaveLength(2);
  });

  it("a Stop before running reads stopped from each of its records", async () => {
    const { h, runId } = await codeRun();
    const s = setup(h, runId);
    const claim = claimOf(h, runId);
    const thread = linkedThreadOf(h, runId);
    const marker = { kind: "stop-requested", at: AT } as const;
    const interrupted = { kind: "result", at: AT, threadId: thread, state: "interrupted" } as const;
    for (const records of [[marker, interrupted], [interrupted], [marker]]) {
      s.code.records.set(operationOf(claim), records);
      expect(await s.port.lookup(claim)).toEqual({
        status: "absent",
        refusal: { answer: "stopped" },
      });
    }
  });

  it("a cut-off turn not run by this process is settled by its operation id during lookup", async () => {
    const { h, runId } = await codeRun();
    const s = setup(h, runId);
    const claim = claimOf(h, runId);
    const operationId = operationOf(claim);
    const thread = linkedThreadOf(h, runId);
    const running = { kind: "result", at: AT, threadId: thread, state: "running" } as const;
    s.code.records.set(operationId, [started(thread), running]);

    s.code.settle = () => ({ status: "unlaunched" });
    expect(await s.port.lookup(claim)).toEqual({
      status: "absent",
      refusal: { answer: "nothing-journaled" },
    });
    expect(s.code.calls.filter((call) => call.startsWith("settle:"))).toEqual([
      `settle:${operationId}`,
    ]);

    s.code.settle = () => {
      s.code.records.set(operationId, [
        started(thread),
        running,
        { kind: "state", at: AT, threadId: thread, state: "interrupted", failure: restart },
      ]);
      return { status: "settled" };
    };
    expect(await s.port.lookup(claim)).toMatchObject({
      status: "found",
      end: { kind: "restart-interrupted" },
    });
    expect(s.code.calls.filter((call) => call.startsWith("settle:"))).toHaveLength(2);
  });

  it("an owned turn that ended asking the person reads as completed, never running", async () => {
    const { h, runId } = await codeRun();
    const s = setup(h, runId);
    const claim = claimOf(h, runId);
    const operationId = operationOf(claim);
    const thread = linkedThreadOf(h, runId);
    s.code.records.set(operationId, [
      started(thread),
      { kind: "result", at: AT, threadId: thread, state: "running" },
      { kind: "state", at: AT, threadId: thread, state: "waiting" },
    ]);
    s.code.asks.set(operationId, [{ ask: "question", requestId: "question-1" }]);
    expect(await s.port.lookup(claim)).toMatchObject({
      status: "found",
      end: { kind: "completed" },
    });
    expect(s.code.calls.filter((call) => call.startsWith("settle:"))).toEqual([]);
  });

  it("the lookup never replays the operation", async () => {
    const { h, runId } = await codeRun();
    const s = setup(h, runId);
    const claim = claimOf(h, runId);
    const thread = linkedThreadOf(h, runId);
    s.code.threads.set(thread, checkoutThread(thread));
    await s.port.lookup(claim);
    s.code.records.set(operationOf(claim), [
      started(thread),
      { kind: "result", at: AT, threadId: thread, state: "running" },
    ]);
    s.code.live.add(operationOf(claim));
    await s.port.lookup(claim);
    expect(s.code.calls.filter((call) => call.startsWith("observe:"))).not.toEqual([]);
    expect(s.code.starts).toEqual([]);
  });
});

describe("the Code launch port's send", () => {
  it("a resumed existing session is never recorded as the selected session", async () => {
    const { h, runId } = await codeRun();
    const claim = claimOf(h, runId);
    if (claim.identity.mode !== "code") throw new Error("not a Code claim");
    // The driver's receipt holds the claim's requested session and operation.
    expect(h.run(runId).steps[0]?.attempts[0]?.claims[0]?.accepted?.receipt).toEqual({
      mode: "code",
      operationId: claim.identity.operationId,
      requestedSessionId: claim.identity.sessionId,
    });

    const s = setup(h, runId);
    const thread = linkedThreadOf(h, runId);
    s.code.threads.set(thread, checkoutThread(thread));
    const answer = await s.port.send({
      claim,
      threadId: thread,
      request: REQUEST,
      run: h.run(runId),
      fence: () => CURRENT,
    });
    expect(answer).toMatchObject({ status: "accepted" });
    expect(s.code.starts[0]?.command).toMatchObject({
      operationId: claim.identity.operationId,
      sessionId: claim.identity.sessionId,
    });
    // The turn is the workflow's, by the name its run started with.
    expect(s.code.starts[0]?.options.sender).toEqual({
      kind: "automation",
      name: h.run(runId).started.workflow,
    });

    // Code took up an existing session: its start names another one, and the turn is still the claim's.
    s.code.records.set(claim.identity.operationId, [
      { ...started(thread, s.code.staged[0]), sessionId: "90000000-0000-4000-8000-0000000000ff" },
      { kind: "result", at: AT, threadId: thread, state: "running" },
    ]);
    s.code.live.add(claim.identity.operationId);
    expect(await s.port.lookup(claim)).toEqual({ status: "found", acceptedAt: AT });
  });

  it("the workflow's interrupt never writes a person's stop", async () => {
    const { h, runId } = await codeRun();
    const s = setup(h, runId);
    const claim = claimOf(h, runId);
    await s.port.interrupt(claim);
    expect(s.code.calls).toContain(`interrupt:${operationOf(claim)}`);
    expect(s.code.starts).toEqual([]);
  });
});

describe("a Code continuation", () => {
  /** A run whose first turn a restart cut off, continued by the person, with the continuation claimed. */
  async function continued(): Promise<{
    readonly h: ScriptedTestHarness;
    readonly runId: string;
    readonly stopped: ScriptedWorkflowLaunchClaim;
    readonly continuation: ScriptedWorkflowLaunchClaim;
  }> {
    const { h, runId } = await codeRun({ kind: "restart-interrupted" });
    expect(h.run(runId).pause?.payload.reason).toBe("cut-off");
    h.receiver.plan({ endsWith: { kind: "completed" } });
    const pause = h.run(runId).pause;
    if (pause === undefined) throw new Error("not paused");
    const outcome = h.driver.command({
      kind: "continue",
      runId,
      commandId: "continue-1",
      principal: PERSON,
      pausedAt: pause.version,
    });
    if (outcome.status !== "done") throw new Error("continue refused");
    await h.settle(runId);
    return { h, runId, stopped: claimOf(h, runId, 0), continuation: claimOf(h, runId, 1) };
  }

  it("a continuation is held while Code's restart hold applies and releases the queue once accepted", async () => {
    const { h, runId, stopped, continuation } = await continued();
    expect(continuation.slot).toBe("continuation-1");
    const s = setup(h, runId);
    const thread = linkedThreadOf(h, runId);
    s.code.threads.set(thread, checkoutThread(thread));
    const send = () =>
      s.port.send({
        claim: continuation,
        threadId: thread,
        request: REQUEST,
        run: h.run(runId),
        fence: () => CURRENT,
      });

    s.code.hold = { reason: "uncertain-tool-call", detail: "A shell command may have run." };
    expect(await send()).toEqual({
      status: "refused",
      answer: "cannot-resume",
      message: "A shell command may have run.",
    });
    expect(s.code.starts).toEqual([]);

    s.code.hold = undefined;
    expect(await send()).toMatchObject({ status: "accepted" });
    expect(s.code.calls).toContain(`release-queue:${thread}`);
    expect(s.code.calls).toContain(`lift:${thread}:${operationOf(stopped)}`);
  });

  it("the continuation's own accepted checkout turn passes the predecessor rule", async () => {
    const { h, runId, stopped, continuation } = await continued();
    const code = new StubCode();
    const thread = linkedThreadOf(h, runId);
    code.threads.set(thread, checkoutThread(thread));
    code.records.set(operationOf(stopped), [started(thread)]);
    const holds = scriptedWorkflowCodePredecessorHolds(code, () => ({
      providerInstanceId: PROVIDER,
      model: "model-test",
    }));
    const run = h.run(runId);
    const other = "a0000000-0000-4000-8000-000000000001";

    code.turns = [operationOf(stopped), operationOf(continuation)];
    expect(holds(run, continuation, "after-acceptance")).toBe(true);
    code.turns = [operationOf(stopped), operationOf(continuation), other];
    expect(holds(run, continuation, "after-acceptance")).toBe(false);
    code.turns = [operationOf(stopped), other];
    expect(holds(run, continuation, "after-acceptance")).toBe(false);
  });

  it("before acceptance, only the continuation's own checkout turn may already follow the stopped one", async () => {
    const { h, runId, stopped, continuation } = await continued();
    const code = new StubCode();
    const thread = linkedThreadOf(h, runId);
    code.threads.set(thread, checkoutThread(thread));
    code.records.set(operationOf(stopped), [started(thread)]);
    const holds = scriptedWorkflowCodePredecessorHolds(code, () => ({
      providerInstanceId: PROVIDER,
      model: "model-test",
    }));
    const run = h.run(runId);
    const other = "a0000000-0000-4000-8000-000000000001";

    code.turns = [operationOf(stopped)];
    expect(holds(run, continuation, "before-acceptance")).toBe(true);
    // Code opens the continuation's turn before its final acceptance check.
    code.turns = [operationOf(stopped), operationOf(continuation)];
    expect(holds(run, continuation, "before-acceptance")).toBe(true);
    code.turns = [operationOf(stopped), other];
    expect(holds(run, continuation, "before-acceptance")).toBe(false);
    code.turns = [operationOf(stopped), operationOf(continuation), other];
    expect(holds(run, continuation, "before-acceptance")).toBe(false);
  });
});
