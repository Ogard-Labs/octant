import {
  NATIVE_HARNESS_SESSION_AGGREGATE_TYPE,
  ReplayCursor,
  SPEND_TURN_AGGREGATE_TYPE,
  type EventEnvelope,
} from "@octant/contracts";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RESTART_CONTINUATION_PROMPT, restartContinuationId } from "../harness/restartContinuation";
import { Journal } from "../persistence/journal";
import { FolderTurnService } from "../folder/folderTurnService";
import {
  ScriptedWorkflowEventStore,
  scriptedWorkflowThreadLinkId,
} from "./scriptedWorkflowEventStore";
import {
  harnessSession,
  refuseCodeOperationWrites,
  resumeHarnessFromWindow,
  sendPersonTurn,
  stopFromWindow,
  watchCodeOperationWrites,
} from "./scriptedWorkflowCheckoutThreadRestart.test-support";
import {
  heldReply,
  RealWorkflowHost,
  submitOutput,
  type FixtureRequest,
} from "./scriptedWorkflowRealHost.test-support";

/*
 * Criterion 1 on the real Work runtime: one agent step's life is cut at every
 * committed transaction of the receiver, the workflow and recovery, and the
 * host boots again on the same store. The provider's own log, kept outside
 * the host, says whether anything was sent twice.
 */

const decodeCursor = Schema.decodeUnknownSync(ReplayCursor);
const PERSON = { kind: "local-user" } as const;
const MARKER = "[fx:restart]";
const BRIEF = `${MARKER} Label the report.`;
const LABEL_SCHEMA = {
  type: "object",
  properties: { label: { type: "string" } },
  required: ["label"],
  additionalProperties: false,
};
const SPEND_CEILING_AGGREGATE = "spend-ceiling";
const ACCEPTED = "thread.folder.turn-accepted@1";
const TURN_UPDATED = "thread.folder.turn-updated@1";
const CLAIMED = "scripted-workflow-run-launch-claimed@1";
const LINKED = "scripted-workflow-thread-link-recorded@1";
const LAUNCH_ACCEPTED = "scripted-workflow-run-launch-accepted@1";
const LAUNCH_REFUSED = "scripted-workflow-run-launch-refused@1";
const OUTPUT_ACCEPTED = "scripted-workflow-run-output-accepted@1";
const TURN_ENDED = "scripted-workflow-run-turn-ended@1";
const STEP_SETTLED = "scripted-workflow-run-step-settled@1";
const THREAD_CREATED = "thread.created@1";
const TOOL_ANSWERED = "tool-effect-settled@1";

const hosts: RealWorkflowHost[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const host of hosts.splice(0)) await host.close();
});

async function realHost(): Promise<RealWorkflowHost> {
  const host = await RealWorkflowHost.create();
  hosts.push(host);
  await host.start();
  return host;
}

/** The step's one turn: submit on the first request, reply once the tool answered. */
function submitThenReply(value: unknown) {
  return (request: FixtureRequest) =>
    request.toolResults.length > 0 ? ({ kind: "text", text: "ok" } as const) : submitOutput(value);
}

// ---------------------------------------------------------------------------
// The crash

interface JournalCut {
  readonly when: "before" | "after";
  readonly event: string;
  /** Narrows the cut to an event whose payload holds this text. */
  readonly payloadHas?: string;
}

interface AppendedEvent {
  readonly eventName: string;
  readonly payload: unknown;
}

function appendedEvents(input: unknown): ReadonlyArray<AppendedEvent> {
  if (typeof input !== "object" || input === null || !("events" in input)) return [];
  if (!Array.isArray(input.events)) return [];
  return input.events.flatMap((event: unknown) =>
    typeof event === "object" &&
    event !== null &&
    "eventName" in event &&
    typeof event.eventName === "string"
      ? [{ eventName: event.eventName, payload: "payload" in event ? event.payload : undefined }]
      : [],
  );
}

function aggregateTypeOf(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null || !("aggregate" in input)) return undefined;
  const aggregate = input.aggregate;
  return typeof aggregate === "object" &&
    aggregate !== null &&
    "aggregateType" in aggregate &&
    typeof aggregate.aggregateType === "string"
    ? aggregate.aggregateType
    : undefined;
}

interface HostCrash {
  /** Resolves once the next journal to commit the cut has died. */
  readonly arm: (cut: JournalCut) => Promise<void>;
}

/**
 * A host that dies at an exact journal commit. A journal that died refuses
 * every later write, as a dead process writes nothing, so what the host does
 * after the cut (the provider request, Work's next record) never lands. A cut
 * "after" inside a transaction waits for the outermost commit, so it never
 * takes back what it follows. Writes to the spend ceiling stay open: they are
 * the person's, made between two boots.
 */
function installHostCrash(open: ReadonlyArray<string> = []): HostCrash {
  const stayOpen = new Set([SPEND_CEILING_AGGREGATE, ...open]);
  const dead = new WeakSet<Journal>();
  const depth = new WeakMap<Journal, number>();
  const pending = new WeakMap<Journal, () => void>();
  let armed: { readonly cut: JournalCut; readonly died: () => void } | undefined;
  const append = Journal.prototype.append;
  const transaction = Journal.prototype.transaction;
  vi.spyOn(Journal.prototype, "transaction").mockImplementation(function (this: Journal, body) {
    depth.set(this, (depth.get(this) ?? 0) + 1);
    try {
      return transaction.call(this, body);
    } finally {
      const remaining = (depth.get(this) ?? 1) - 1;
      depth.set(this, remaining);
      const died = remaining === 0 ? pending.get(this) : undefined;
      if (died !== undefined) {
        pending.delete(this);
        dead.add(this);
        died();
      }
    }
  });
  vi.spyOn(Journal.prototype, "append").mockImplementation(function (
    this: Journal,
    input,
    options,
  ) {
    const aggregateType = aggregateTypeOf(input);
    if (dead.has(this) && (aggregateType === undefined || !stayOpen.has(aggregateType))) {
      throw new Error("The host crashed.");
    }
    const current = armed;
    const hit =
      current !== undefined &&
      appendedEvents(input).some(
        (event) =>
          event.eventName === current.cut.event &&
          (current.cut.payloadHas === undefined ||
            JSON.stringify(event.payload).includes(current.cut.payloadHas)),
      );
    if (hit && current.cut.when === "before") {
      armed = undefined;
      dead.add(this);
      current.died();
      throw new Error("The host crashed.");
    }
    const committed = append.call(this, input, options);
    if (hit) {
      armed = undefined;
      if ((depth.get(this) ?? 0) > 0) {
        pending.set(this, current.died);
      } else {
        dead.add(this);
        current.died();
      }
    }
    return committed;
  });
  return {
    arm: (cut) =>
      new Promise((resolve) => {
        armed = { cut, died: resolve };
      }),
  };
}

// ---------------------------------------------------------------------------
// Reads

function journal(host: RealWorkflowHost): ReadonlyArray<EventEnvelope> {
  return host.boot.persistence.journal.replay(decodeCursor({ afterSequence: 0, limit: 1_000 }));
}

function acceptedTurns(host: RealWorkflowHost): ReadonlyArray<string> {
  return journal(host)
    .filter((event) => event.eventName === ACCEPTED)
    .map((event) => String(event.aggregateId));
}

function firstAttempt(host: RealWorkflowHost, runId: string) {
  return host.engine.store.readRun(runId)?.steps[0]?.attempts[0];
}

function claimsOf(host: RealWorkflowHost, runId: string) {
  return firstAttempt(host, runId)?.claims ?? [];
}

function requestIdOf(host: RealWorkflowHost, runId: string, claimNumber = 0): string {
  const identity = claimsOf(host, runId)[claimNumber]?.identity;
  if (identity?.mode !== "work") throw new Error("the step has no Work claim");
  return identity.requestId;
}

/** Turn updates Work journaled for one turn, with their text. */
function turnUpdates(host: RealWorkflowHost, requestId: string): ReadonlyArray<string> {
  return journal(host)
    .filter((event) => event.eventName === TURN_UPDATED && String(event.aggregateId) === requestId)
    .map((event) => JSON.stringify(event.payload));
}

/** Waits until the step settled or the run paused: the run waits for a person or ends the step. */
async function untilStepLands(host: RealWorkflowHost, runId: string): Promise<void> {
  await vi.waitFor(
    () => {
      const run = host.engine.store.readRun(runId);
      expect(run?.steps[0]?.attempts[0]?.settled !== undefined || run?.pause !== undefined).toBe(
        true,
      );
    },
    { timeout: 20_000, interval: 50 },
  );
}

async function untilRequests(host: RealWorkflowHost, count: number): Promise<void> {
  await vi.waitFor(() => expect(host.provider.requestsMarked(MARKER)).toHaveLength(count), {
    timeout: 20_000,
    interval: 50,
  });
}

function threadOf(host: RealWorkflowHost, runId: string): string {
  const link = host.engine.store.projection.link(scriptedWorkflowThreadLinkId(runId, 1, 1));
  if (link === undefined) throw new Error("the step's thread was never linked");
  return link.workflowLinkedThreadId;
}

function workflowEventsAfter(host: RealWorkflowHost, runId: string, count: number): string[] {
  return host.names(runId).slice(count);
}

// ---------------------------------------------------------------------------
// The matrix: a cut before and after each committed transaction of one step's life

interface CutRow {
  readonly title: string;
  readonly cut: JournalCut;
  /** The workflow's next durable event after the cut, once the host boots again. */
  readonly next: string | undefined;
  /** The provider's request count when the host died. */
  readonly requestsAtCut: number;
  /** How the step reads after the restart. */
  readonly reads: "done" | "cut-off";
  /** The provider's request count once the run has settled or paused. */
  readonly requests: number;
  /** Claims the step ends with; a claim cut before Work accepted it is proven unsent and claimed again. */
  readonly claims: number;
  /**
   * The stopped host may still have put its accepted turn to the provider
   * after the cut, so the count is `requests` or one more; the booted host
   * sends nothing either way.
   */
  readonly stoppedHostMayDispatch?: true;
}

const CUT_MATRIX: ReadonlyArray<CutRow> = [
  {
    title: "a restart just after the claim is journaled reads it unsent and claims again",
    cut: { when: "after", event: CLAIMED },
    next: "launch-unsent",
    requestsAtCut: 0,
    reads: "done",
    requests: 2,
    claims: 2,
  },
  {
    title: "a restart just before Work creates the thread reads the claim unsent and claims again",
    cut: { when: "before", event: THREAD_CREATED },
    next: "launch-unsent",
    requestsAtCut: 0,
    reads: "done",
    requests: 2,
    claims: 2,
  },
  {
    title: "a restart just after Work created the thread claims again and adopts it",
    cut: { when: "after", event: THREAD_CREATED },
    next: "launch-unsent",
    requestsAtCut: 0,
    reads: "done",
    requests: 2,
    claims: 2,
  },
  {
    title: "a restart just before the thread link is journaled claims again",
    cut: { when: "before", event: LINKED },
    next: "launch-unsent",
    requestsAtCut: 0,
    reads: "done",
    requests: 2,
    claims: 2,
  },
  {
    title: "a restart just after the thread link is journaled claims again",
    cut: { when: "after", event: LINKED },
    next: "launch-unsent",
    requestsAtCut: 0,
    reads: "done",
    requests: 2,
    claims: 2,
  },
  {
    title: "a restart just before Work accepts the turn reads the claim unsent and claims again",
    cut: { when: "before", event: ACCEPTED },
    next: "launch-unsent",
    requestsAtCut: 0,
    reads: "done",
    requests: 2,
    claims: 2,
  },
  {
    title:
      "a restart just after Work accepted the turn reads it accepted and cut off, with no provider request",
    cut: { when: "after", event: ACCEPTED },
    next: "launch-accepted",
    requestsAtCut: 0,
    reads: "cut-off",
    requests: 0,
    claims: 1,
  },
  {
    title:
      "a restart just before launch-accepted is journaled reads the turn accepted and cut off, with no provider request",
    cut: { when: "before", event: LAUNCH_ACCEPTED },
    next: "launch-accepted",
    requestsAtCut: 0,
    reads: "cut-off",
    requests: 0,
    claims: 1,
  },
  {
    title: "a restart just after launch-accepted is journaled reads the turn cut off",
    cut: { when: "after", event: LAUNCH_ACCEPTED },
    next: "turn-ended",
    requestsAtCut: 0,
    reads: "cut-off",
    requests: 0,
    claims: 1,
  },
  {
    title:
      "a restart just before the output is accepted reads the turn cut off and keeps the one provider request",
    cut: { when: "before", event: OUTPUT_ACCEPTED },
    next: "turn-ended",
    requestsAtCut: 1,
    reads: "cut-off",
    requests: 1,
    claims: 1,
  },
  {
    title: "a restart just after the output is accepted settles the step with that output",
    cut: { when: "after", event: OUTPUT_ACCEPTED },
    next: "turn-ended",
    requestsAtCut: 1,
    reads: "done",
    requests: 1,
    claims: 1,
  },
  {
    title: "a restart just after the tool answered settles the step with the accepted output",
    cut: { when: "after", event: TOOL_ANSWERED },
    next: "turn-ended",
    requestsAtCut: 1,
    reads: "done",
    requests: 1,
    claims: 1,
  },
  {
    title:
      "a restart just before Work records the turn completed settles the step with the accepted output",
    cut: { when: "before", event: TURN_UPDATED, payloadHas: "completed" },
    next: "turn-ended",
    requestsAtCut: 2,
    reads: "done",
    requests: 2,
    claims: 1,
  },
  {
    title: "a restart just after Work recorded the turn completed records its end once",
    cut: { when: "after", event: TURN_UPDATED, payloadHas: "completed" },
    next: "turn-ended",
    requestsAtCut: 2,
    reads: "done",
    requests: 2,
    claims: 1,
  },
  {
    title: "a restart just before the turn's end is journaled records it once",
    cut: { when: "before", event: TURN_ENDED },
    next: "turn-ended",
    requestsAtCut: 2,
    reads: "done",
    requests: 2,
    claims: 1,
  },
  {
    title: "a restart just after the turn's end is journaled settles the step",
    cut: { when: "after", event: TURN_ENDED },
    next: "step-settled",
    requestsAtCut: 2,
    reads: "done",
    requests: 2,
    claims: 1,
  },
  {
    title: "a restart just before the step settles settles it from the journaled end",
    cut: { when: "before", event: STEP_SETTLED },
    next: "step-settled",
    requestsAtCut: 2,
    reads: "done",
    requests: 2,
    claims: 1,
  },
  {
    title: "a restart just after the step settled changes nothing",
    cut: { when: "after", event: STEP_SETTLED },
    next: undefined,
    requestsAtCut: 2,
    reads: "done",
    requests: 2,
    claims: 1,
  },
];

describe("a workflow agent step restarted at every commit of its life", () => {
  it.each(CUT_MATRIX)(
    "$title",
    async (row) => {
      const host = await realHost();
      const crash = installHostCrash();
      host.provider.respond = submitThenReply({ label: "bug" });
      const runId = await host.startRun(host.enable());
      const died = crash.arm(row.cut);
      host.script(runId).agent("triage", { brief: BRIEF, output: LABEL_SCHEMA });
      await died;
      const eventsAtCut = host.names(runId).length;
      expect(host.provider.requests).toHaveLength(row.requestsAtCut);

      await host.restart();
      await host.boot.recovered;
      await untilStepLands(host, runId);

      expect(workflowEventsAfter(host, runId, eventsAtCut)[0]).toBe(row.next);
      const attempt = firstAttempt(host, runId);
      const run = host.engine.store.readRun(runId);
      if (row.reads === "done") {
        expect(attempt?.settled?.payload).toMatchObject({ outcome: "done" });
        expect(attempt?.claims.at(-1)?.output?.value).toEqual({ label: "bug" });
        expect(run?.pause).toBeUndefined();
      } else {
        expect(attempt?.settled).toBeUndefined();
        expect(run?.pause?.payload.reason).toBe("cut-off");
        expect(attempt?.claims.at(-1)?.ended?.payload.outcome).toBe("cut-off");
      }
      expect(attempt?.claims).toHaveLength(row.claims);
      // Nothing was sent twice: each request in the log is distinct, and one turn was ever accepted.
      expect(host.provider.requests).toHaveLength(row.requests);
      const answered = host.provider.requests.map((request) => request.toolResults.length);
      expect(new Set(answered).size).toBe(answered.length);
      expect(acceptedTurns(host)).toHaveLength(1);
      // The hold goes with the turn's recorded end, so no other writer is shut out afterwards.
      expect(attempt?.claims.at(-1)?.ended).toBeDefined();
      expect(host.engine.host.structuredOutputs.isHeld(threadOf(host, runId))).toBe(false);
    },
    60_000,
  );
});

// ---------------------------------------------------------------------------
// Named cases

const TOKEN_CEILING = 1;
const LIFTED_TOKEN_CEILING = 100_000_000;

/** A spend ceiling too small for any turn, set the way a person sets it. */
async function setSpendCeiling(host: RealWorkflowHost): Promise<number> {
  const result = await host.boot.json("/api/spend-ceilings/commands", "POST", {
    kind: "set-spend-ceiling",
    scope: { kind: "project", projectId: host.projectId },
    expectedVersion: 0,
    policy: { tokenBudget: TOKEN_CEILING },
    window: { kind: "calendar", period: "day", timeZone: "UTC" },
  });
  return ceilingVersion(result);
}

async function liftSpendCeiling(host: RealWorkflowHost, version: number): Promise<void> {
  await host.boot.json("/api/spend-ceilings/commands", "POST", {
    kind: "raise-spend-ceiling",
    scope: { kind: "project", projectId: host.projectId },
    expectedVersion: version,
    tokenBudget: LIFTED_TOKEN_CEILING,
  });
}

function ceilingVersion(result: unknown): number {
  if (
    typeof result === "object" &&
    result !== null &&
    "ceiling" in result &&
    typeof result.ceiling === "object" &&
    result.ceiling !== null &&
    "version" in result.ceiling &&
    typeof result.ceiling.version === "number"
  ) {
    return result.ceiling.version;
  }
  throw new Error("The spend ceiling command did not answer a ceiling.");
}

/** Tokens the host holds back for turns it admitted and has not settled. */
async function reservedTokens(host: RealWorkflowHost): Promise<number | undefined> {
  const snapshot = await host.boot.json(
    `/api/spend-ceilings?projectId=${encodeURIComponent(host.projectId)}`,
    "GET",
  );
  if (typeof snapshot !== "object" || snapshot === null || !("projectRemaining" in snapshot)) {
    return undefined;
  }
  const remaining = snapshot.projectRemaining;
  return typeof remaining === "object" &&
    remaining !== null &&
    "reservedTokens" in remaining &&
    typeof remaining.reservedTokens === "number"
    ? remaining.reservedTokens
    : 0;
}

describe("named restart cases through the real Work runtime", () => {
  it("a second boot after Work recorded its restart cut-off and before the workflow recorded the turn's end still reads cut-off", async () => {
    const host = await realHost();
    const held = heldReply();
    host.provider.respond = () => held.reply;
    const runId = await host.startRun(host.enable());
    host.script(runId).agent("triage", { brief: BRIEF });
    await untilRequests(host, 1);
    const requestId = requestIdOf(host, runId);

    // The first restart: Work journals the cut-off in its own restart settlement. The
    // workflow cannot read Work's records on this boot, so it records nothing of the turn's end.
    const unreadable = vi
      .spyOn(FolderTurnService.prototype, "observeTurn")
      .mockReturnValue({ status: "read-failed" });
    await host.restart();
    await host.boot.recovered;
    const updatesAtSecondBoot = turnUpdates(host, requestId);
    expect(
      updatesAtSecondBoot.filter((update) => update.includes('"cause":"restart"')),
    ).toHaveLength(1);
    expect(host.names(runId)).not.toContain("turn-ended");
    unreadable.mockRestore();

    await host.restart();
    await host.boot.recovered;
    await untilStepLands(host, runId);

    const claim = claimsOf(host, runId)[0];
    expect(claim?.ended?.payload.outcome).toBe("cut-off");
    expect(host.engine.store.readRun(runId)?.pause?.payload.reason).toBe("cut-off");
    // The third boot read the cause Work recorded; it recorded nothing of its own about the turn.
    expect(turnUpdates(host, requestId)).toEqual(updatesAtSecondBoot);
    expect(host.turn(requestId)).toMatchObject({ status: "failed", failure: { cause: "restart" } });
    expect(host.provider.requestsMarked(MARKER)).toHaveLength(1);
    expect(acceptedTurns(host)).toEqual([requestId]);
  }, 90_000);

  it("a crash between output accepted and the tool's answer keeps the output", async () => {
    const host = await realHost();
    const crash = installHostCrash();
    host.provider.respond = submitThenReply({ label: "bug" });
    const runId = await host.startRun(host.enable());
    const died = crash.arm({ when: "after", event: OUTPUT_ACCEPTED });
    host.script(runId).agent("triage", { brief: BRIEF, output: LABEL_SCHEMA });
    await died;
    // The agent asked to submit and was never told the answer.
    expect(host.provider.requestsMarked(MARKER)).toHaveLength(1);
    expect(journal(host).some((event) => event.eventName === TOOL_ANSWERED)).toBe(false);
    const outputsAtCut = claimsOf(host, runId)[0]?.output;
    expect(outputsAtCut?.value).toEqual({ label: "bug" });

    await host.restart();
    await host.boot.recovered;
    await untilStepLands(host, runId);

    const attempt = firstAttempt(host, runId);
    expect(attempt?.settled?.payload).toMatchObject({ outcome: "done" });
    expect(attempt?.claims).toHaveLength(1);
    expect(attempt?.claims[0]?.output?.value).toEqual({ label: "bug" });
    expect(host.names(runId).filter((name) => name === "output-accepted")).toHaveLength(1);
    expect(host.engine.store.readRun(runId)?.pause).toBeUndefined();
    // No continuation turn and no second request: the accepted output was the answer.
    expect(host.provider.requestsMarked(MARKER)).toHaveLength(1);
    expect(acceptedTurns(host)).toHaveLength(1);
    expect(host.engine.host.structuredOutputs.isHeld(threadOf(host, runId))).toBe(false);
  }, 60_000);

  it("a crash just after a journaled spend refusal, with the ceiling lifted before the next boot, still pauses with zero requests and zero reservations", async () => {
    const host = await realHost();
    const crash = installHostCrash();
    const ceilingVersionAtSet = await setSpendCeiling(host);
    const runId = await host.startRun(host.enable());
    const died = crash.arm({ when: "after", event: LAUNCH_REFUSED });
    host.script(runId).agent("triage", { brief: BRIEF });
    await died;
    const claim = claimsOf(host, runId)[0];
    expect(claim?.refused).toMatchObject({ cause: "spend-ceiling", phase: "admission" });
    expect(claim?.unsent).toBeUndefined();
    expect(await reservedTokens(host)).toBe(0);
    await liftSpendCeiling(host, ceilingVersionAtSet);
    const eventsAtCut = host.names(runId).length;

    await host.restart();
    await host.boot.recovered;
    await untilStepLands(host, runId);

    // The journaled refusal decides the claim: it is not sent again though nothing stops it now.
    expect(workflowEventsAfter(host, runId, eventsAtCut)).toEqual(["launch-unsent", "paused"]);
    const attempt = firstAttempt(host, runId);
    expect(attempt?.claims).toHaveLength(1);
    expect(attempt?.claims[0]?.unsent).toMatchObject({ reason: "spend-ceiling" });
    expect(host.engine.store.readRun(runId)?.pause?.payload.reason).toBe("spend-ceiling");
    expect(attempt?.settled).toBeUndefined();
    expect(host.provider.requests).toHaveLength(0);
    expect(acceptedTurns(host)).toHaveLength(0);
    expect(await reservedTokens(host)).toBe(0);
  }, 60_000);

  it("a crash before the refusal was journaled decides the claim again", async () => {
    const host = await realHost();
    const crash = installHostCrash();
    host.provider.respond = () => ({ kind: "text", text: "Labelled." });
    const ceilingVersionAtSet = await setSpendCeiling(host);
    const runId = await host.startRun(host.enable());
    const died = crash.arm({ when: "before", event: LAUNCH_REFUSED });
    host.script(runId).agent("triage", { brief: BRIEF });
    await died;
    // Work refused the turn, but the refusal never reached the journal: nothing says it was refused.
    expect(claimsOf(host, runId)[0]?.refused).toBeUndefined();
    expect(host.provider.requests).toHaveLength(0);
    await liftSpendCeiling(host, ceilingVersionAtSet);
    const eventsAtCut = host.names(runId).length;

    await host.restart();
    await host.boot.recovered;
    await untilStepLands(host, runId);

    // With nothing journaled the claim is unsent for no recorded reason, and the next claim is decided afresh.
    expect(workflowEventsAfter(host, runId, eventsAtCut).slice(0, 2)).toEqual([
      "launch-unsent",
      "launch-claimed",
    ]);
    const attempt = firstAttempt(host, runId);
    expect(attempt?.claims).toHaveLength(2);
    expect(attempt?.claims[0]?.unsent).toMatchObject({ reason: "unknown" });
    expect(attempt?.claims[0]?.refused).toBeUndefined();
    expect(attempt?.settled?.payload).toMatchObject({ outcome: "done", reply: "Labelled." });
    expect(host.provider.requestsMarked(MARKER)).toHaveLength(1);
    expect(acceptedTurns(host)).toHaveLength(1);
    expect(await reservedTokens(host)).toBe(0);
  }, 60_000);

  it("a worker that dies with an agent turn open, after the provider logged that turn's one request, dispatches nothing again, and the next activation gets the turn's result", async () => {
    const host = await realHost();
    const held = heldReply();
    host.provider.respond = () => held.reply;
    const runId = await host.startRun(host.enable());
    const script = host.script(runId);
    script.agent("triage", { brief: BRIEF });
    await untilRequests(host, 1);
    const requestId = requestIdOf(host, runId);

    host.engine.driver.workerFailed(runId, script.activationId, "The worker died.");
    await host.engine.driver.idle();
    // An open host-driven step goes on without a worker: no pause, and no activation until it settles.
    expect(host.engine.store.readRun(runId)?.pause).toBeUndefined();
    expect(host.engine.activations.current(runId)).toBeUndefined();
    await host.settle(runId);
    expect(host.provider.requestsMarked(MARKER)).toHaveLength(1);
    expect(claimsOf(host, runId)).toHaveLength(1);

    held.release({ kind: "text", text: "Labelled it." });
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), {
      timeout: 20_000,
      interval: 50,
    });
    await vi.waitFor(() => expect(host.engine.activations.current(runId)).toBeDefined(), {
      timeout: 20_000,
      interval: 50,
    });
    const answer = host.script(runId).agent("triage", { brief: BRIEF });
    expect(answer).toMatchObject({ type: "recorded", seq: 1 });
    expect(JSON.stringify(answer)).toContain("Labelled it.");
    expect(host.engine.store.readRun(runId)?.pause).toBeUndefined();
    expect(host.provider.requestsMarked(MARKER)).toHaveLength(1);
    expect(claimsOf(host, runId)).toHaveLength(1);
    expect(acceptedTurns(host)).toEqual([requestId]);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// The same life on the real Code runtime

const CODE_OPERATION_EVENT = "thread.checkout.operation-event-recorded@1";
const CODE_CHECKOUT_OBSERVED = "checkout.observed@1";
const CHECKOUT_THREAD_CREATED = "thread.created@1";
const codeEvent = (kind: string) => `"event":{"kind":"${kind}"`;
const CODE_STARTED = codeEvent("conversation-turn-started");
const CODE_RESULT = codeEvent("operation-result");

async function codeHost(): Promise<RealWorkflowHost> {
  const host = await RealWorkflowHost.create();
  hosts.push(host);
  host.codeProject = true;
  await host.start();
  return host;
}

/** Every Code operation the workflow's claims named that Code ever put on its way. */
function launchedCodeOperations(host: RealWorkflowHost, runId: string): ReadonlyArray<string> {
  return claimsOf(host, runId).flatMap((claim) => {
    if (claim.identity.mode !== "code") return [];
    const observed = host.engine.host.code?.observeOperation(claim.identity.operationId);
    const launched =
      observed?.status === "read" &&
      observed.records.some(
        (record) =>
          record.kind === "result" &&
          (record.state === "running" ||
            record.state === "waiting" ||
            record.state === "completed"),
      );
    return launched ? [claim.identity.operationId] : [];
  });
}

/** Each claim's Code records, by operation id, as the journal holds them. */
function codeRecordsByClaim(host: RealWorkflowHost, runId: string) {
  return claimsOf(host, runId).map((claim) =>
    claim.identity.mode === "code" ? host.codeOperationRecords(claim.identity.operationId) : [],
  );
}

const CODE_CUT_MATRIX: ReadonlyArray<CutRow> = [
  {
    title: "a restart just after the Code claim is journaled reads it unsent and claims again",
    cut: { when: "after", event: CLAIMED },
    next: "launch-unsent",
    requestsAtCut: 0,
    reads: "done",
    requests: 2,
    claims: 2,
  },
  {
    title:
      "a crash after the checkout mutation and before the thread exists is recovered before the next creation",
    cut: { when: "before", event: CODE_CHECKOUT_OBSERVED },
    next: "launch-unsent",
    requestsAtCut: 0,
    reads: "done",
    requests: 2,
    claims: 2,
  },
  {
    title:
      "a crash after the checkout was journaled and before the thread exists is recovered before the next creation",
    cut: { when: "before", event: CHECKOUT_THREAD_CREATED },
    next: "launch-unsent",
    requestsAtCut: 0,
    reads: "done",
    requests: 2,
    claims: 2,
  },
  {
    title: "a restart just after Code created the thread claims again and adopts it",
    cut: { when: "after", event: CHECKOUT_THREAD_CREATED },
    next: "launch-unsent",
    requestsAtCut: 0,
    reads: "done",
    requests: 2,
    claims: 2,
  },
  {
    title: "a restart just after the Code thread link is journaled claims again",
    cut: { when: "after", event: LINKED },
    next: "launch-unsent",
    requestsAtCut: 0,
    reads: "done",
    requests: 2,
    claims: 2,
  },
  {
    title: "a restart before the start record proves the launch unsent on two boots",
    cut: { when: "before", event: CODE_OPERATION_EVENT, payloadHas: CODE_STARTED },
    next: "launch-unsent",
    requestsAtCut: 0,
    reads: "done",
    requests: 2,
    claims: 2,
  },
  {
    title: "a restart after the start record with no result proves the launch unsent on two boots",
    cut: { when: "after", event: CODE_OPERATION_EVENT, payloadHas: CODE_STARTED },
    next: "launch-unsent",
    requestsAtCut: 0,
    reads: "done",
    requests: 2,
    claims: 2,
  },
  {
    title:
      "a crash after the controller took the turn and before its result reads unsent on two boots",
    cut: { when: "before", event: CODE_OPERATION_EVENT, payloadHas: CODE_RESULT },
    next: "launch-unsent",
    requestsAtCut: 0,
    reads: "done",
    requests: 2,
    claims: 2,
  },
  {
    title: "a crash between running and dispatch reads as accepted and cut off",
    cut: { when: "after", event: CODE_OPERATION_EVENT, payloadHas: CODE_RESULT },
    next: "launch-accepted",
    requestsAtCut: 0,
    reads: "cut-off",
    requests: 0,
    claims: 1,
    stoppedHostMayDispatch: true,
  },
  {
    title: "a restart just after launch-accepted reads the Code turn cut off",
    cut: { when: "after", event: LAUNCH_ACCEPTED },
    next: "turn-ended",
    requestsAtCut: 0,
    reads: "cut-off",
    requests: 0,
    claims: 1,
    stoppedHostMayDispatch: true,
  },
  {
    title:
      "a restart after dispatch and before the output is accepted reads the Code turn accepted and cut off",
    cut: { when: "before", event: OUTPUT_ACCEPTED },
    next: "turn-ended",
    requestsAtCut: 1,
    reads: "cut-off",
    requests: 1,
    claims: 1,
  },
  {
    title: "a restart just after the Code output is accepted settles the step with that output",
    cut: { when: "after", event: OUTPUT_ACCEPTED },
    next: "turn-ended",
    requestsAtCut: 1,
    reads: "done",
    requests: 1,
    claims: 1,
  },
  {
    title: "a restart just before the Code turn's end is journaled records it once",
    cut: { when: "before", event: TURN_ENDED },
    next: "turn-ended",
    requestsAtCut: 2,
    reads: "done",
    requests: 2,
    claims: 1,
  },
  {
    title: "a restart just after the Code step settled changes nothing",
    cut: { when: "after", event: STEP_SETTLED },
    next: undefined,
    requestsAtCut: 2,
    reads: "done",
    requests: 2,
    claims: 1,
  },
];

describe("a workflow Code step restarted at every commit of its life, and booted twice", () => {
  for (const row of CODE_CUT_MATRIX) {
    it(
      row.title,
      async () => {
        const host = await codeHost();
        // The stopping host's own bookkeeping as it closes its cut-off turns (a
        // spend settlement, the harness session's turn end) still lands, as the
        // spend ceiling's writes do. Neither is a record the next boot reads to
        // decide the turn, and refusing them fails the stop, not the turn.
        const crash = installHostCrash([
          SPEND_TURN_AGGREGATE_TYPE,
          NATIVE_HARNESS_SESSION_AGGREGATE_TYPE,
        ]);
        host.provider.respond = submitThenReply({ label: "bug" });
        const runId = await host.startRun(
          host.enable("code", "auto", PERSON, host.checkoutProjectId),
        );
        const died = crash.arm(row.cut);
        host.script(runId).agent("code", { brief: BRIEF, output: LABEL_SCHEMA });
        await died;
        const eventsAtCut = host.names(runId).length;
        expect(host.provider.requests).toHaveLength(row.requestsAtCut);

        await host.restart();
        await host.boot.recovered;
        await untilStepLands(host, runId);

        expect(workflowEventsAfter(host, runId, eventsAtCut)[0]).toBe(row.next);
        const attempt = firstAttempt(host, runId);
        const run = host.engine.store.readRun(runId);
        if (row.reads === "done") {
          expect(attempt?.settled?.payload).toMatchObject({ outcome: "done" });
          expect(attempt?.claims.at(-1)?.output?.value).toEqual({ label: "bug" });
          expect(run?.pause).toBeUndefined();
        } else {
          expect(attempt?.settled).toBeUndefined();
          expect(run?.pause?.payload.reason).toBe("cut-off");
          expect(attempt?.claims.at(-1)?.ended?.payload.outcome).toBe("cut-off");
        }
        expect(attempt?.claims).toHaveLength(row.claims);
        const requests = host.provider.requests.length;
        if (row.stoppedHostMayDispatch === true) {
          expect([row.requests, row.requests + 1]).toContain(requests);
        } else {
          expect(requests).toBe(row.requests);
        }
        // Exactly one of the step's Code operations was ever put on its way.
        expect(launchedCodeOperations(host, runId)).toHaveLength(1);
        // One step thread, with one worktree: a creation the crash left half made was recovered first.
        expect(await host.codeWorktrees()).toHaveLength(1);
        expect(host.engine.host.structuredOutputs.isHeld(threadOf(host, runId))).toBe(false);

        // The second boot reads the same and appends nothing, to the run or to any of its operations.
        const names = host.names(runId);
        const records = codeRecordsByClaim(host, runId);
        await host.restart();
        await host.boot.recovered;
        await host.settle(runId);
        expect(host.names(runId)).toEqual(names);
        expect(codeRecordsByClaim(host, runId)).toEqual(records);
        expect(host.provider.requests).toHaveLength(requests);
        expect(await host.codeWorktrees()).toHaveLength(1);
      },
      90_000,
    );
  }
});

describe("named restart cases through the real Code runtime", () => {
  /** The step's one checkout turn, held open at the provider. */
  async function heldCodeStep(host: RealWorkflowHost) {
    const held = heldReply();
    host.provider.respond = (request) =>
      request.userMessages.some((message) => message.includes(MARKER))
        ? held.reply
        : { kind: "text", text: "Done." };
    const runId = await host.startRun(host.enable("code", "auto", PERSON, host.checkoutProjectId));
    host.script(runId).agent("code", { brief: BRIEF });
    await untilRequests(host, 1);
    return { runId, held, ...host.codeClaim(runId) };
  }

  /** The end Code recorded for an operation, as its observation reads it. */
  function codeEnd(host: RealWorkflowHost, operationId: string) {
    const observed = host.engine.host.code?.observeOperation(operationId);
    if (observed?.status !== "read") return undefined;
    return [...observed.records]
      .reverse()
      .find((record) => record.kind === "result" || record.kind === "state");
  }

  it("a second boot after Code recorded its restart cut-off and before the workflow recorded the turn's end still reads cut-off", async () => {
    const host = await codeHost();
    const step = await heldCodeStep(host);

    // The first boot settles the cut-off turn in Code, but the workflow's record of its end fails.
    const original = ScriptedWorkflowEventStore.prototype.appendRun;
    const blocked = vi
      .spyOn(ScriptedWorkflowEventStore.prototype, "appendRun")
      .mockImplementation(function (this: ScriptedWorkflowEventStore, run, drafts, actor) {
        if (drafts.some((draft) => draft.name === "turn-ended")) {
          throw new Error("The journal refused the append.");
        }
        return original.call(this, run, drafts, actor);
      });
    await host.restart();
    // The refused append stops this boot's recovery of the run.
    await host.boot.recovered.catch(() => undefined);
    await vi.waitFor(
      () => expect(codeEnd(host, step.operationId)?.failure?.cause).toBe("restart"),
      { timeout: 20_000, interval: 50 },
    );
    expect(host.names(step.runId)).not.toContain("turn-ended");
    blocked.mockRestore();
    const records = host.codeOperationRecords(step.operationId);

    await host.restart();
    await host.boot.recovered;
    await untilStepLands(host, step.runId);
    step.held.release({ kind: "text", text: "Too late." });

    expect(claimsOf(host, step.runId)[0]?.ended?.payload.outcome).toBe("cut-off");
    expect(host.engine.store.readRun(step.runId)?.pause?.payload.reason).toBe("cut-off");
    // The second boot read the end Code recorded and appended nothing to the operation.
    expect(host.codeOperationRecords(step.operationId)).toEqual(records);
    expect(host.provider.requestsMarked(MARKER)).toHaveLength(1);
    expect(claimsOf(host, step.runId)).toHaveLength(1);
  }, 120_000);

  it("the person's Continue after a restart cut-off sends the continuation, and Code accepts and runs it", async () => {
    const host = await codeHost();
    const step = await heldCodeStep(host);
    await host.restart();
    await host.boot.recovered;
    await untilStepLands(host, step.runId);
    step.held.release({ kind: "text", text: "Too late." });
    const pause = host.engine.store.readRun(step.runId)?.pause;
    expect(pause?.payload.reason).toBe("cut-off");
    if (pause === undefined) throw new Error("not paused");

    host.provider.respond = () => ({ kind: "text", text: "Done." });
    const outcome = host.engine.driver.command({
      kind: "continue",
      runId: step.runId,
      commandId: "continue-1",
      principal: PERSON,
      pausedAt: pause.version,
    });
    expect(outcome.status).toBe("done");
    await vi.waitFor(
      () =>
        expect(firstAttempt(host, step.runId)?.settled?.payload).toMatchObject({
          outcome: "done",
        }),
      { timeout: 20_000, interval: 50 },
    );

    const claims = claimsOf(host, step.runId);
    expect(claims).toHaveLength(2);
    expect(claims[1]?.slot).toBe("continuation-1");
    expect(claims[1]?.refused).toBeUndefined();
    expect(claims[1]?.accepted).toBeDefined();
    expect(claims[1]?.ended?.payload.outcome).toBe("completed");
    expect(host.engine.store.readRun(step.runId)?.pause).toBeUndefined();
  }, 120_000);

  it("a cut-off step that settles on its accepted output lets go of the messages the restart held on its thread", async () => {
    const host = await codeHost();
    const released: string[] = [];
    host.wrapCode = (code) => ({
      ...code,
      releaseRestartQueue: async (threadId) => {
        released.push(threadId);
        await code.releaseRestartQueue(threadId);
      },
    });
    // The output is submitted, then the turn's next request is held until the restart cuts it off.
    const held = heldReply();
    host.provider.respond = (request) =>
      request.toolResults.length > 0 ? held.reply : submitOutput({ label: "bug" });
    await host.restart();
    const runId = await host.startRun(host.enable("code", "auto", PERSON, host.checkoutProjectId));
    host.script(runId).agent("code", { brief: BRIEF, output: LABEL_SCHEMA });
    await vi.waitFor(() => expect(host.names(runId)).toContain("output-accepted"), {
      timeout: 20_000,
      interval: 50,
    });
    await untilRequests(host, 2);

    await host.restart();
    await host.boot.recovered;
    await untilStepLands(host, runId);
    held.release({ kind: "text", text: "Too late." });

    const attempt = firstAttempt(host, runId);
    expect(attempt?.claims[0]?.ended?.payload.outcome).toBe("cut-off");
    expect(attempt?.settled?.payload).toMatchObject({ outcome: "done" });
    await vi.waitFor(() => expect(released).toContain(threadOf(host, runId)), {
      timeout: 20_000,
      interval: 50,
    });
  }, 120_000);

  it("on a second boot the workflow's restart settlement appends nothing, and appends to no other operation on either boot", async () => {
    const host = await codeHost();
    // An earlier, finished step on the same thread is another operation the restart must leave alone.
    host.provider.respond = () => ({ kind: "text", text: "First done." });
    const runId = await host.startRun(host.enable("code", "auto", PERSON, host.checkoutProjectId));
    host.script(runId).agent("code", { brief: "[fx:first] Start." });
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), {
      timeout: 20_000,
      interval: 50,
    });
    const first = host.codeClaim(runId);
    const firstRecords = host.codeOperationRecords(first.operationId);
    const held = heldReply();
    host.provider.respond = () => held.reply;
    await host.settle(runId);
    const script = host.script(runId);
    script.agent("code", { brief: "[fx:first] Start." });
    script.agent("second", { brief: BRIEF, thread: { octantWorkflowThread: `${runId}:1:1` } });
    await untilRequests(host, 1);
    const secondClaim = host.engine.store.readRun(runId)?.steps[1]?.attempts[0]?.claims[0];
    if (secondClaim?.identity.mode !== "code") throw new Error("the second step has no Code claim");
    const second = secondClaim.identity.operationId;

    await host.restart();
    await host.boot.recovered;
    await vi.waitFor(() => expect(host.engine.store.readRun(runId)?.pause).toBeDefined(), {
      timeout: 20_000,
      interval: 50,
    });
    const settledRecords = host.codeOperationRecords(second);
    expect(codeEnd(host, second)?.failure?.cause).toBe("restart");
    expect(host.codeOperationRecords(first.operationId)).toEqual(firstRecords);

    await host.restart();
    await host.boot.recovered;
    await host.settle(runId);
    held.release({ kind: "text", text: "Too late." });
    expect(host.codeOperationRecords(second)).toEqual(settledRecords);
    expect(host.codeOperationRecords(first.operationId)).toEqual(firstRecords);
    expect(host.engine.store.readRun(runId)?.pause?.payload.reason).toBe("cut-off");
    expect(host.provider.requestsMarked(MARKER)).toHaveLength(1);
  }, 120_000);
});

// ---------------------------------------------------------------------------
// Code's own restart paths around a workflow's turn, and the person's

describe("restarts around a workflow's checkout turn, restart continuation and the person's Resume", () => {
  const WAIT = { timeout: 20_000, interval: 50 } as const;
  const PERSON_MARKER = "[fx:person]";

  /** Each end Code recorded for an operation: its terminal and interrupting states. */
  function codeEnds(host: RealWorkflowHost, operationId: string) {
    return host.codeOperationEvents(operationId).flatMap((event) => {
      const recorded =
        event["kind"] === "operation-state"
          ? event
          : event["kind"] === "operation-result"
            ? event["result"]
            : undefined;
      if (typeof recorded !== "object" || recorded === null) return [];
      const state = Reflect.get(recorded, "state");
      const failure: unknown = Reflect.get(recorded, "failure");
      const cause =
        typeof failure === "object" && failure !== null ? Reflect.get(failure, "cause") : undefined;
      return state === "running" || state === "waiting" || typeof state !== "string"
        ? []
        : [{ state, cause: typeof cause === "string" ? cause : undefined }];
    });
  }

  /** The crash-loop guard's row for a thread: the continuation restart continuation last started. */
  function continuationAttempt(host: RealWorkflowHost, threadId: string): unknown {
    return host.boot.persistence.connection
      .prepare(
        "SELECT operation_id, attempts FROM checkout_restart_continuation_store WHERE thread_id = ?",
      )
      .get(threadId);
  }

  function continuationRequests(host: RealWorkflowHost) {
    return host.provider.requests.filter((request) =>
      request.userMessages.some((message) => message.includes(RESTART_CONTINUATION_PROMPT)),
    );
  }

  /** Stops the host, lets `between` act on the stopped store, and boots it again. */
  async function restartWith(host: RealWorkflowHost, between: () => void): Promise<void> {
    host.provider.abandonOpen();
    await host.boot.stop();
    between();
    await host.start();
  }

  /** A run whose one Code step is held open at the provider; answers its thread and operation. */
  async function heldOwnedStep(host: RealWorkflowHost, name = "code") {
    const sent = host.provider.requestsMarked(MARKER).length;
    const runId = await host.startRun(host.enable(name, "auto", PERSON, host.checkoutProjectId));
    host.script(runId).agent(name, { brief: BRIEF });
    await untilRequests(host, sent + 1);
    return {
      runId,
      operationId: host.codeClaim(runId).operationId,
      threadId: threadOf(host, runId),
    };
  }

  /** A first step that finished on its new thread, as the thread later turns follow. */
  async function finishedFirstStep(host: RealWorkflowHost) {
    host.provider.respond = () => ({ kind: "text", text: "First done." });
    const runId = await host.startRun(host.enable("code", "auto", PERSON, host.checkoutProjectId));
    host.script(runId).agent("code", { brief: "[fx:first] Start." });
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);
    return { runId, threadId: threadOf(host, runId), first: host.codeClaim(runId).operationId };
  }

  async function untilEnded(host: RealWorkflowHost, operationId: string) {
    await vi.waitFor(() => expect(codeEnds(host, operationId)).not.toEqual([]), WAIT);
  }

  it("a restart after a Stop during Code preparation still reads stopped and gives the turn back once", async () => {
    const host = await RealWorkflowHost.create();
    hosts.push(host);
    host.codeProject = true;
    // The person presses Stop while Code prepares the step's turn, before it
    // ever records running: the preparation waits on it, as a slow one would.
    let stopped = false;
    host.wrapCode = (code) => ({
      ...code,
      startTurn: (command, options) => {
        if (stopped || command["kind"] !== "start-provider-turn") {
          return code.startTurn(command, options);
        }
        stopped = true;
        const threadId = String(command["threadId"]);
        const operationId = String(command["operationId"]);
        const prepare = options.prepareTurnInput;
        return code.startTurn(command, {
          ...options,
          prepareTurnInput: async (input) => {
            await stopFromWindow(host, threadId, operationId);
            return prepare === undefined ? () => true : prepare(input);
          },
        });
      },
    });
    await host.start();
    host.provider.respond = () => ({ kind: "text", text: "This turn never runs." });
    // The workflow's own record of the unsent claim never lands before the restart.
    const original = ScriptedWorkflowEventStore.prototype.appendRun;
    const blocked = vi
      .spyOn(ScriptedWorkflowEventStore.prototype, "appendRun")
      .mockImplementation(function (this: ScriptedWorkflowEventStore, run, drafts, actor) {
        if (drafts.some((draft) => draft.name === "launch-unsent")) {
          throw new Error("The journal refused the append.");
        }
        return original.call(this, run, drafts, actor);
      });
    const runId = await host.startRun(host.enable("code", "auto", PERSON, host.checkoutProjectId));
    host.script(runId).agent("code", { brief: BRIEF });
    await vi.waitFor(() => expect(stopped).toBe(true), WAIT);
    const { operationId } = host.codeClaim(runId);
    await vi.waitFor(() => expect(codeEnds(host, operationId)).not.toEqual([]), WAIT);
    expect(host.codeOperationRecords(operationId)).toContain("conversation-turn-stop-requested");
    expect(host.names(runId)).not.toContain("launch-unsent");
    blocked.mockRestore();

    await host.restart();
    await host.boot.recovered;
    await untilStepLands(host, runId);

    const run = host.engine.store.readRun(runId);
    expect(firstAttempt(host, runId)?.settled?.payload).toMatchObject({
      outcome: "failed",
      failure: "stopped",
    });
    expect(claimsOf(host, runId)).toHaveLength(1);
    expect(claimsOf(host, runId)[0]?.unsent?.reason).toBe("stopped");
    expect(host.names(runId).filter((name) => name === "launch-unsent")).toHaveLength(1);
    expect(run?.agentTurnsReserved).toBe(0);
    expect(host.provider.requests).toHaveLength(0);

    // A second boot reads the same and gives nothing back again.
    const names = host.names(runId);
    const records = host.codeOperationRecords(operationId);
    await host.restart();
    await host.boot.recovered;
    await host.settle(runId);
    expect(host.names(runId)).toEqual(names);
    expect(host.codeOperationRecords(operationId)).toEqual(records);
    expect(host.engine.store.readRun(runId)?.agentTurnsReserved).toBe(0);
    expect(host.provider.requests).toHaveLength(0);
  }, 120_000);

  it("Code's restart continuation records only a workflow turn's cut-off and leaves the thread's other turns alone", async () => {
    const host = await codeHost();
    const { runId, threadId, first } = await finishedFirstStep(host);
    // The person's own turn on the step's thread, finished before the next step.
    host.provider.respond = () => ({ kind: "text", text: "Read it." });
    const person = await sendPersonTurn(host, threadId, `${PERSON_MARKER} Read the README.`);
    await untilEnded(host, person);
    const held = heldReply();
    host.provider.respond = (request) =>
      request.userMessages.some((message) => message.includes(MARKER))
        ? held.reply
        : { kind: "text", text: "Done." };
    await host.settle(runId);
    const script = host.script(runId);
    script.agent("code", { brief: "[fx:first] Start." });
    script.agent("second", { brief: BRIEF, thread: { octantWorkflowThread: `${runId}:1:1` } });
    await untilRequests(host, 1);
    const owned = host.codeClaim(runId, 0, 2).operationId;
    const others = {
      first: host.codeOperationRecords(first),
      person: host.codeOperationRecords(person),
    };
    const requests = host.provider.requests.length;

    await host.restart();
    await host.boot.recovered;
    await vi.waitFor(() => expect(host.engine.store.readRun(runId)?.pause).toBeDefined(), WAIT);
    held.release({ kind: "text", text: "Too late." });

    // The owned turn's cut-off is recorded, once, with the restart as its cause.
    expect(codeEnds(host, owned)).toEqual([{ state: "interrupted", cause: "restart" }]);
    // No continuation attempt is counted and no continuation is dispatched for it.
    expect(continuationAttempt(host, threadId)).toBeUndefined();
    expect(host.codeOperationRecords(restartContinuationId(owned))).toEqual([]);
    expect(continuationRequests(host)).toEqual([]);
    expect(host.provider.requests).toHaveLength(requests);
    // The thread's other turns, the person's and the run's finished one, are unchanged.
    expect(host.codeOperationRecords(first)).toEqual(others.first);
    expect(host.codeOperationRecords(person)).toEqual(others.person);
    expect(host.engine.store.readRun(runId)?.pause?.payload.reason).toBe("cut-off");
  }, 120_000);

  it("an unowned cut-off turn on an owned thread is settled at startup", async () => {
    const host = await codeHost();
    const { runId, threadId, first } = await finishedFirstStep(host);
    const firstRecords = host.codeOperationRecords(first);
    const held = heldReply();
    host.provider.respond = (request) =>
      request.userMessages.some((message) => message.includes(PERSON_MARKER))
        ? held.reply
        : { kind: "text", text: "Continued." };
    const person = await sendPersonTurn(host, threadId, `${PERSON_MARKER} Tidy the README.`);
    await vi.waitFor(
      () => expect(host.provider.requestsMarked(PERSON_MARKER)).toHaveLength(1),
      WAIT,
    );
    const names = host.names(runId);

    await host.restart();
    await host.boot.recovered;
    held.release({ kind: "text", text: "Too late." });

    await vi.waitFor(
      () => expect(codeEnds(host, person)).toEqual([{ state: "interrupted", cause: "restart" }]),
      WAIT,
    );
    // The run's own finished turn and the run itself are untouched.
    expect(host.codeOperationRecords(first)).toEqual(firstRecords);
    expect(host.names(runId)).toEqual(names);
    expect(host.engine.store.readRun(runId)?.pause).toBeUndefined();

    // A second boot appends nothing more to the person's turn.
    const records = host.codeOperationRecords(person);
    await host.restart();
    await host.boot.recovered;
    expect(host.codeOperationRecords(person)).toEqual(records);
  }, 120_000);

  it("the person's harness Resume never sweeps an operation a workflow owns, on that run or another", async () => {
    const host = await codeHost();
    const held = heldReply();
    host.provider.respond = (request) =>
      request.userMessages.some((message) => message.includes(MARKER))
        ? held.reply
        : { kind: "text", text: "Done." };
    const a = await heldOwnedStep(host, "code");
    const b = await heldOwnedStep(host, "other");
    // Code cannot write either owned turn's settlement on the next boot, so
    // both still read cut off and unsettled when the person resumes.
    let refused: ReturnType<typeof refuseCodeOperationWrites> | undefined;
    await restartWith(host, () => {
      refused = refuseCodeOperationWrites([a.operationId, b.operationId]);
    });
    if (refused === undefined) throw new Error("the writes were never refused");
    const writes = refused;
    held.release({ kind: "text", text: "Too late." });
    await host.boot.recovered;
    expect(codeEnds(host, a.operationId)).toEqual([]);
    expect(codeEnds(host, b.operationId)).toEqual([]);
    const before = {
      a: host.codeOperationRecords(a.operationId),
      b: host.codeOperationRecords(b.operationId),
    };
    expect((await harnessSession(host, a.threadId))?.status).toBe("recovery-required");

    writes.phase = "resume";
    await resumeHarnessFromWindow(host, a.threadId);
    await resumeHarnessFromWindow(host, b.threadId);
    writes.phase = "after";

    // Neither Resume tried to write to either owned operation, and their records are unchanged.
    expect(writes.attempts.filter((attempt) => attempt.phase === "resume")).toEqual([]);
    expect(host.codeOperationRecords(a.operationId)).toEqual(before.a);
    expect(host.codeOperationRecords(b.operationId)).toEqual(before.b);
    writes.restore();

    // Each run settles its own turn on the next boot, once, as cut off.
    await host.restart();
    await host.boot.recovered;
    for (const step of [a, b]) {
      await untilStepLands(host, step.runId);
      expect(codeEnds(host, step.operationId)).toEqual([
        { state: "interrupted", cause: "restart" },
      ]);
      expect(host.engine.store.readRun(step.runId)?.pause?.payload.reason).toBe("cut-off");
    }
  }, 180_000);

  it("a workflow's cut-off checkout turn settles alone after ordinary restart continuation continued another turn on the thread first", async () => {
    const host = await codeHost();
    const held = heldReply();
    host.provider.respond = (request) =>
      request.userMessages.some(
        (message) => message.includes(MARKER) || message.includes(PERSON_MARKER),
      )
        ? held.reply
        : { kind: "text", text: "Continued." };
    const step = await heldOwnedStep(host);
    // The owned turn stays cut off and unsettled through the next boot.
    let refused: ReturnType<typeof refuseCodeOperationWrites> | undefined;
    await restartWith(host, () => {
      refused = refuseCodeOperationWrites([step.operationId]);
    });
    if (refused === undefined) throw new Error("the writes were never refused");
    const writes = refused;
    await host.boot.recovered;
    expect(codeEnds(host, step.operationId)).toEqual([]);
    // The stop left the step's harness turn open, so the window offers Resume.
    expect((await harnessSession(host, step.threadId))?.status).toBe("recovery-required");
    // The person resumes the thread and sends a turn of their own, which the next restart cuts off.
    await resumeHarnessFromWindow(host, step.threadId);
    const person = await sendPersonTurn(host, step.threadId, `${PERSON_MARKER} Carry on.`);
    await vi.waitFor(
      () => expect(host.provider.requestsMarked(PERSON_MARKER)).toHaveLength(1),
      WAIT,
    );

    // On the next boot, who writes the step's settlement: Code's startup before
    // the workflow's recovery runs, or the run itself.
    let watch: ReturnType<typeof watchCodeOperationWrites> | undefined;
    const recoveries = host.startupLog.filter((entry) => entry === "workflow-recovery").length;
    await restartWith(host, () => {
      writes.restore();
      watch = watchCodeOperationWrites([step.operationId], () =>
        host.startupLog.filter((entry) => entry === "workflow-recovery").length > recoveries
          ? "workflow"
          : "startup",
      );
    });
    await host.boot.recovered;
    held.release({ kind: "text", text: "Too late." });

    // Restart continuation continued the person's turn: it was settled, and its continuation ran.
    await vi.waitFor(() => expect(continuationRequests(host)).toHaveLength(1), WAIT);
    const continuation = restartContinuationId(person);
    expect(codeEnds(host, person)).toEqual([{ state: "interrupted", cause: "restart" }]);
    expect(continuationAttempt(host, step.threadId)).toMatchObject({
      operation_id: continuation,
    });
    expect(host.codeOperationRecords(continuation)).toContain("operation-result");
    // The run's own turn was settled alone, once, and the run reads it cut off.
    await untilStepLands(host, step.runId);
    expect(codeEnds(host, step.operationId)).toEqual([{ state: "interrupted", cause: "restart" }]);
    expect(watch?.writes.map((write) => write.phase)).toEqual(["workflow"]);
    watch?.restore();
    expect(claimsOf(host, step.runId)[0]?.ended?.payload.outcome).toBe("cut-off");
    expect(host.engine.store.readRun(step.runId)?.pause?.payload.reason).toBe("cut-off");
    expect(claimsOf(host, step.runId)).toHaveLength(1);
    // The provider saw the step's turn, the person's and its continuation: nothing continued the step's.
    expect(host.provider.requests).toHaveLength(3);
    expect(host.codeOperationRecords(restartContinuationId(step.operationId))).toEqual([]);
  }, 180_000);
});
