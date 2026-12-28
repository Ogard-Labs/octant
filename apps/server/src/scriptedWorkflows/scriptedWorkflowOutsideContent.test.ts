import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  THREAD_EXTERNAL_CONTENT_AGGREGATE,
  THREAD_EXTERNAL_CONTENT_EVENT_NAMES,
  decodeEventActor,
} from "@octant/contracts";
import {
  SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_RUN_EVENT_SHORT_NAMES,
  type ScriptedWorkflowRunEvent,
} from "@octant/contracts/scripted-workflows";
import { ExternalContentClearStore } from "../context/externalContentClearStore";
import {
  EXTERNAL_CONTENT_FRAME_CLOSE,
  EXTERNAL_CONTENT_FRAME_OPEN_PREFIX,
} from "../context/externalContentFraming";
import { ExternalContentIngestionStore } from "../context/externalContentIngestionStore";
import { JournalWriteFailed } from "../persistence/journalErrors";
import type { ScriptedWorkflowAgentCaller } from "./scriptedWorkflowService";
import { scriptedWorkflowChildRunId } from "./scriptedWorkflowChildRun";
import { sendPersonTurn } from "./scriptedWorkflowCheckoutThreadRestart.test-support";
import { scriptedWorkflowNewThreadId } from "./scriptedWorkflowEventStore";
import {
  RealWorkflowHost,
  heldReply,
  submitOutput,
  type FixtureReply,
  type FixtureRequest,
} from "./scriptedWorkflowRealHost.test-support";

/*
 * Outside content in a workflow run, through the real Work and Code runtimes
 * and the scripted provider. A thread is marked the way the host marks it, by
 * an ingestion record in its own journal, and cleared by a person's clear
 * record; a run's marks, a thread's receipts and the provider's requests are
 * all read back from the journal and the provider's log. "Before" means
 * earlier in the journal's global order.
 */

const hosts: RealWorkflowHost[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const host of hosts.splice(0)) await host.close();
});

type Mode = "work" | "code";

const PERSON = { kind: "local-user" } as const;
const WAIT = { timeout: 20_000, interval: 25 } as const;
const RECEIPT_LABEL = "workflow-outside-input";
const RETRY_MS = 30_000;
const SCHEMA = {
  type: "object",
  properties: { ok: { type: "boolean" } },
  required: ["ok"],
  additionalProperties: false,
} as const;

async function realHost(
  options: { readonly mode?: Mode; readonly realPolicy?: boolean } = {},
): Promise<RealWorkflowHost> {
  const host = await RealWorkflowHost.create();
  hosts.push(host);
  host.codeProject = options.mode === "code";
  host.realPolicy = options.realPolicy === true;
  await host.start();
  return host;
}

function enable(host: RealWorkflowHost, mode: Mode, name = "triage"): string {
  return mode === "code"
    ? host.enable(name, "auto", PERSON, host.checkoutProjectId)
    : host.enable(name, "auto");
}

type EventName = ScriptedWorkflowRunEvent["name"];

/** The run's records with their place in the journal's global order. */
function runRecords(host: RealWorkflowHost, runId: string) {
  return host.engine.host.journal
    .replayAggregate({
      aggregateType: SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
      aggregateId: runId,
      afterVersion: 0,
      limit: 1_000,
    })
    .map((envelope) => ({
      name: (SCRIPTED_WORKFLOW_RUN_EVENT_SHORT_NAMES as Readonly<Record<string, EventName>>)[
        String(envelope.eventName)
      ],
      sequence: envelope.globalSequence,
      payload: envelope.payload as Readonly<Record<string, unknown>>,
    }));
}

function sequenceOf(host: RealWorkflowHost, runId: string, name: EventName, index = 0): number {
  const found = runRecords(host, runId).filter((record) => record.name === name)[index];
  if (found === undefined) throw new Error(`the run has no ${name} record #${index}`);
  return found.sequence;
}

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

/** A thread's ingestion records naming this run, with their label and place in the journal. */
function receipts(host: RealWorkflowHost, threadId: string, runId: string) {
  return host.engine.host.journal
    .replayAggregate({
      aggregateType: THREAD_EXTERNAL_CONTENT_AGGREGATE,
      aggregateId: threadId,
      afterVersion: 0,
      limit: 1_000,
    })
    .flatMap((envelope) => {
      if (String(envelope.eventName) !== THREAD_EXTERNAL_CONTENT_EVENT_NAMES.ingested) return [];
      const payload = envelope.payload as {
        readonly contentReference: string;
        readonly provenance: { readonly sourceLabel: string };
      };
      return payload.contentReference === `scripted-workflow-run:${runId}`
        ? [{ label: payload.provenance.sourceLabel, sequence: envelope.globalSequence }]
        : [];
    });
}

/** The thread reads outside content, as a web page a tool fetched marks it. */
function markThread(host: RealWorkflowHost, threadId: string): void {
  const answer = new ExternalContentIngestionStore({
    journal: host.engine.host.journal,
    connection: host.boot.persistence.connection,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    actor: decodeEventActor({ kind: "system", actorId: randomUUID() }),
  }).record({
    threadId,
    provenance: { origin: "external-content", sourceLabel: "web-page" },
    contentReference: `web-page:${randomUUID()}`,
    correlationId: randomUUID(),
    authorized: true,
  });
  expect(answer.kind).toBe("recorded");
}

/** The person clears the thread's mark from its window while no turn runs on it. */
function clearThread(host: RealWorkflowHost, threadId: string): void {
  const clears = new ExternalContentClearStore({
    journal: host.engine.host.journal,
    connection: host.boot.persistence.connection,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    actor: decodeEventActor({ kind: "local-user", actorId: randomUUID() }),
  });
  const cleared = clears.clear({
    threadId,
    windowId: host.windowId,
    expectedVersion: clears.read(threadId).version,
    principal: "local-window",
    turn: "idle",
  });
  expect(cleared.kind).toBe("cleared");
}

/**
 * Marks the run as journal state, for tests about what a marked run's later
 * steps do; the tests below for each source reach the mark through the host.
 */
function markRun(host: RealWorkflowHost, runId: string): void {
  host.engine.store.appendRun(runOf(host, runId), [
    { name: "outside-content", payload: { source: "agent-output" } },
  ]);
}

/** The journal's head when the provider was asked, by the request's marker. */
function headAtRequests(host: RealWorkflowHost, reply: (request: FixtureRequest) => FixtureReply) {
  const heads = new Map<string, number>();
  host.provider.respond = (request) => {
    const text = request.userMessages.join("\n");
    const marker = /\[fx:[^\]]+\]/.exec(text)?.[0];
    if (marker !== undefined && !heads.has(marker)) {
      heads.set(marker, host.engine.host.journal.headSequence());
    }
    return reply(request);
  };
  return heads;
}

const marked = (text: string) => (request: FixtureRequest) =>
  request.userMessages.some((message) => message.includes(text));

/** A crash: open requests never answer and nothing more is journaled before the next start. */
async function crash(host: RealWorkflowHost): Promise<void> {
  host.provider.abandonOpen();
  vi.spyOn(host.boot.persistence.journal, "append").mockImplementation(() => {
    throw new JournalWriteFailed({ operation: "append" });
  });
  await host.boot.stop();
  vi.restoreAllMocks();
  await host.start();
  await host.boot.recovered;
  await host.engine.driver.idle();
}

function personContinues(host: RealWorkflowHost, runId: string) {
  return host.engine.driver.command({
    kind: "continue",
    runId,
    commandId: randomUUID(),
    principal: PERSON,
    pausedAt: runOf(host, runId).pause?.version ?? 0,
  });
}

/** An agent's thread as the workflows tool's turn reads it, at Full access. */
function agentCaller(host: RealWorkflowHost, threadId: string): ScriptedWorkflowAgentCaller {
  return {
    threadId,
    projectId: host.projectId,
    liveLevel: () => "full-access",
    inPlan: () => false,
    fullAccess: () => true,
    strict: () => false,
    threadExists: () => true,
    allowed: () => true,
    confirm: async () => "approved",
  };
}

const AGENT_SOURCE = 'export default workflow({ run: async (w) => { await w.agent("look"); } });\n';

async function enabledForAgents(host: RealWorkflowHost, name: string): Promise<void> {
  const fx = host.toolService;
  await fx.write(name, AGENT_SOURCE);
  const outcome = await fx.enableAs(fx.window, name);
  if (outcome.status !== "enabled") throw new Error(`enable refused: ${JSON.stringify(outcome)}`);
}

// ---------------------------------------------------------------------------

describe("a marked run's ingestion receipt", () => {
  it("a marked Code run records its receipt before the send and its turn is accepted", async () => {
    const host = await realHost({ mode: "code" });
    const runId = await host.startRun(enable(host, "code"));
    markRun(host, runId);
    const heads = headAtRequests(host, () => ({ kind: "text", text: "Labelled it." }));
    host.script(runId).agent("code-step", { brief: "[fx:code-receipt] Label the report." });
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);

    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    const recorded = receipts(host, threadId, runId);
    expect(recorded.length).toBeGreaterThan(0);
    expect(recorded.every((receipt) => receipt.label === RECEIPT_LABEL)).toBe(true);
    const first = recorded[0]?.sequence ?? Infinity;
    expect(first).toBeLessThan(sequenceOf(host, runId, "launch-accepted"));
    expect(first).toBeLessThanOrEqual(heads.get("[fx:code-receipt]") ?? -1);
    // Code's own record that the turn runs comes after the receipt.
    const running = host.engine.host.journal
      .replayAggregate({
        aggregateType: "code-operation",
        aggregateId: host.codeClaim(runId).operationId,
        afterVersion: 0,
        limit: 1_000,
      })
      .find((envelope) => JSON.stringify(envelope.payload).includes('"running"'));
    expect(running).toBeDefined();
    expect(first).toBeLessThan(running?.globalSequence ?? -1);
    expect(eventsNamed(host, runId, "launch-refused")).toEqual([]);
  }, 60_000);

  it("a marked Work run records its receipt before the send and its turn is accepted", async () => {
    const host = await realHost();
    const runId = await host.startRun(enable(host, "work"));
    markRun(host, runId);
    const heads = headAtRequests(host, () => ({ kind: "text", text: "Labelled it." }));
    host.script(runId).agent("triage", { brief: "[fx:work-receipt] Label the report." });
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);

    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    const recorded = receipts(host, threadId, runId);
    expect(recorded.map((receipt) => receipt.label)).toContain(RECEIPT_LABEL);
    const first = recorded[0]?.sequence ?? Infinity;
    expect(first).toBeLessThan(sequenceOf(host, runId, "launch-accepted"));
    expect(first).toBeLessThanOrEqual(heads.get("[fx:work-receipt]") ?? -1);
    const turn = host.engine.host.work
      .turnsOnThread(threadId)
      .find((candidate) => candidate.prompt.includes("[fx:work-receipt]"));
    expect(turn?.status).toBe("completed");
    expect(eventsNamed(host, runId, "launch-refused")).toEqual([]);
  }, 60_000);

  it("no turn of a marked run is accepted before its ingestion receipt", async () => {
    const host = await realHost();
    const runId = await host.startRun(enable(host, "work"));
    markRun(host, runId);
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    // The thread's mark store fails its first write.
    const journal = host.engine.host.journal;
    const append = journal.append.bind(journal);
    let failures = 1;
    vi.spyOn(journal, "append").mockImplementation((input, options) => {
      const aggregate = (input as { readonly aggregate?: { readonly aggregateType?: string } })
        .aggregate;
      if (aggregate?.aggregateType === THREAD_EXTERNAL_CONTENT_AGGREGATE && failures > 0) {
        failures -= 1;
        throw new Error("The disk is full.");
      }
      return append(input, options);
    });
    host.provider.respond = () => ({ kind: "text", text: "Labelled it." });
    host.script(runId).agent("triage", { brief: "[fx:unrecorded] Label the report." });
    await vi.waitFor(() => expect(host.names(runId)).toContain("launch-unsent"), WAIT);
    await host.engine.driver.idle();

    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload.reason).toBe(
      "ingestion-unrecorded",
    );
    expect(eventsNamed(host, runId, "launch-accepted")).toEqual([]);
    expect(host.provider.requestsMarked("[fx:unrecorded]")).toHaveLength(0);
    expect(receipts(host, threadId, runId)).toEqual([]);
    expect(runOf(host, runId).agentTurnsReserved).toBe(0);

    // Claimed again once the retry delay has passed, the send records first.
    host.clockOffsetMs = RETRY_MS + 1_000;
    await host.settle(runId);
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);
    expect(receipts(host, threadId, runId)).toHaveLength(1);
    expect(eventsNamed(host, runId, "launch-accepted")).toHaveLength(1);
    expect(host.provider.requestsMarked("[fx:unrecorded]")).toHaveLength(1);
  }, 60_000);

  it("a person's clear between the receipt and Work's admission refuses the turn as ingestion before any provider request, and the next claim records the receipt again", async () => {
    const host = await realHost();
    const runId = await host.startRun(enable(host, "work"));
    markRun(host, runId);
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    const work = host.engine.host.work;
    const startTurn = work.startTurn.bind(work);
    let clears = 1;
    vi.spyOn(work, "startTurn").mockImplementation(async (command, options) => {
      if (clears > 0) {
        clears -= 1;
        clearThread(host, threadId);
      }
      return startTurn(command, options);
    });
    host.provider.respond = () => ({ kind: "text", text: "Labelled it." });
    host.script(runId).agent("triage", { brief: "[fx:cleared] Label the report." });
    await vi.waitFor(() => expect(host.names(runId)).toContain("launch-refused"), WAIT);
    await host.engine.driver.idle();

    expect(eventsNamed(host, runId, "launch-refused")[0]?.payload).toMatchObject({
      cause: "ingestion",
      phase: "admission",
    });
    expect(host.provider.requestsMarked("[fx:cleared]")).toHaveLength(0);
    expect(receipts(host, threadId, runId)).toHaveLength(1);

    host.clockOffsetMs = RETRY_MS + 1_000;
    await host.settle(runId);
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);
    expect(receipts(host, threadId, runId)).toHaveLength(2);
    expect(eventsNamed(host, runId, "launch-accepted")).toHaveLength(1);
    expect(host.provider.requestsMarked("[fx:cleared]")).toHaveLength(1);
  }, 60_000);

  it.each(["work", "code"] as const)(
    "a continuation of a marked %s run whose thread lost its receipt records it before the continuation is fenced",
    async (mode) => {
      const host = await realHost({ mode });
      const runId = await host.startRun(enable(host, mode));
      markRun(host, runId);
      const held = heldReply();
      let first = true;
      host.provider.respond = (request) => {
        if (first && marked("[fx:cut]")(request)) {
          first = false;
          return held.reply;
        }
        return { kind: "text", text: "Picked it up." };
      };
      host.script(runId).agent(mode === "code" ? "code-step" : "triage", {
        brief: "[fx:cut] Label the report.",
      });
      await vi.waitFor(
        () => expect(host.provider.requestsMarked("[fx:cut]")).toHaveLength(1),
        WAIT,
      );
      const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
      const before = receipts(host, threadId, runId).length;
      expect(before).toBeGreaterThan(0);

      await crash(host);
      await vi.waitFor(async () => {
        await host.settle(runId);
        expect(runOf(host, runId).pause?.payload.reason).toBe("cut-off");
      }, WAIT);
      clearThread(host, threadId);
      expect(personContinues(host, runId).status).toBe("done");
      await vi.waitFor(async () => {
        await host.settle(runId);
        expect(host.names(runId)).toContain("step-settled");
      }, WAIT);

      expect(receipts(host, threadId, runId).length).toBeGreaterThan(before);
      expect(
        eventsNamed(host, runId, "launch-refused").filter(
          (event) => event.payload.cause === "ingestion",
        ),
      ).toEqual([]);
      const continuation = runOf(host, runId).steps[0]?.attempts[0]?.claims.find((claim) =>
        claim.slot.startsWith("continuation-"),
      );
      expect(continuation?.accepted).toBeDefined();
    },
    90_000,
  );

  it("a person who clears a continued checkout thread and starts a turn while the step's send is staged gets no receipt in the middle of their turn, and the step runs after it", async () => {
    const host = await realHost({ mode: "code" });
    const runId = await host.startRun(enable(host, "code"));
    markRun(host, runId);
    const held = heldReply();
    host.provider.respond = (request) =>
      marked("[fx:person]")(request) ? held.reply : { kind: "text", text: "Done." };
    const firstOptions = { brief: "[fx:first] Start the notes." };
    host.script(runId).agent("first", firstOptions);
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    const before = receipts(host, threadId, runId).length;
    expect(before).toBeGreaterThan(0);

    // While the next step's send stages its prompt, the person clears the
    // thread's mark and sends a message of their own.
    let person: string | undefined;
    host.codeBarriers.beforeSend = async () => {
      clearThread(host, threadId);
      person = await sendPersonTurn(host, threadId, "[fx:person] Look at this.");
      await vi.waitFor(
        () => expect(host.provider.requestsMarked("[fx:person]")).toHaveLength(1),
        WAIT,
      );
    };
    await host.settle(runId);
    const script = host.script(runId);
    script.agent("first", firstOptions);
    script.agent("second", {
      brief: "[fx:second] Continue the notes.",
      thread: { octantWorkflowThread: `${runId}:1:1` },
    });
    await vi.waitFor(
      () => expect(eventsNamed(host, runId, "launch-unsent").length).toBeGreaterThan(0),
      WAIT,
    );
    await host.engine.driver.idle();

    expect(receipts(host, threadId, runId)).toHaveLength(before);
    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload.reason).toBe("thread-busy");
    expect(host.provider.requestsMarked("[fx:second]")).toHaveLength(0);

    held.release({ kind: "text", text: "Person done." });
    const code = host.engine.host.code;
    await vi.waitFor(() => expect(code?.threadBusy(threadId)).toBe(false), WAIT);
    const personEnded = host.engine.host.journal.headSequence();
    await vi.waitFor(async () => {
      await host.settle(runId);
      expect(eventsNamed(host, runId, "step-settled")).toHaveLength(2);
    }, WAIT);
    expect(person).toBeDefined();
    const after = receipts(host, threadId, runId).slice(before);
    expect(after).toHaveLength(1);
    expect(after[0]?.sequence ?? -1).toBeGreaterThan(personEnded);
    expect(host.provider.requestsMarked("[fx:second]")).toHaveLength(1);
  }, 90_000);

  it("a person's turn started on a folder thread while the step's continuation is prepared supersedes the continuation, and no receipt is recorded in the middle of that turn", async () => {
    const host = await realHost();
    const runId = await host.startRun(enable(host, "work"));
    markRun(host, runId);
    const cut = heldReply();
    const personHeld = heldReply();
    let first = true;
    host.provider.respond = (request) => {
      if (marked("[fx:person]")(request)) return personHeld.reply;
      if (first && marked("[fx:cut]")(request)) {
        first = false;
        return cut.reply;
      }
      return { kind: "text", text: "Picked it up." };
    };
    host.script(runId).agent("triage", { brief: "[fx:cut] Label the report." });
    await vi.waitFor(() => expect(host.provider.requestsMarked("[fx:cut]")).toHaveLength(1), WAIT);
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    const before = receipts(host, threadId, runId).length;
    expect(before).toBeGreaterThan(0);

    await crash(host);
    await vi.waitFor(async () => {
      await host.settle(runId);
      expect(runOf(host, runId).pause?.payload.reason).toBe("cut-off");
    }, WAIT);
    // Once the continuation's preparation is done, the person clears the
    // thread's mark and sends a message of their own before the send goes on.
    const work = host.engine.host.work;
    const prepareContinuation = work.prepareContinuation.bind(work);
    let person: string | undefined;
    vi.spyOn(work, "prepareContinuation").mockImplementation(async (thread, requestId) => {
      const prepared = await prepareContinuation(thread, requestId);
      if (person === undefined) {
        clearThread(host, threadId);
        person = await host.startFolderTurnAs("host", threadId, "[fx:person] Look at this.");
        await vi.waitFor(() => expect(host.turn(person ?? "")?.status).toBe("running"), WAIT);
      }
      return prepared;
    });
    expect(personContinues(host, runId).status).toBe("done");
    await vi.waitFor(
      () => expect(runOf(host, runId).pause?.payload.reason).toBe("continuation-superseded"),
      WAIT,
    );
    await host.engine.driver.idle();

    expect(eventsNamed(host, runId, "launch-unsent")[0]?.payload.reason).toBe(
      "continuation-superseded",
    );
    expect(receipts(host, threadId, runId)).toHaveLength(before);
    expect(host.ingestionLog.at(-1)).toEqual({ threadId, answer: "not-current" });
    personHeld.release({ kind: "text", text: "Person done." });
    await vi.waitFor(() => expect(host.turn(person ?? "")?.status).toBe("completed"), WAIT);
    await host.settle(runId);
    expect(runOf(host, runId).pause?.payload.reason).toBe("continuation-superseded");
    expect(receipts(host, threadId, runId)).toHaveLength(before);
  }, 90_000);

  it("a marked run cancelled before its send records no receipt for that send", async () => {
    const host = await realHost({ mode: "code" });
    const runId = await host.startRun(enable(host, "code"));
    markRun(host, runId);
    host.codeBarriers.beforeSend = () => {
      const outcome = host.engine.driver.command({
        kind: "cancel",
        runId,
        commandId: randomUUID(),
        principal: PERSON,
      });
      expect(outcome.status).toBe("done");
    };
    host.script(runId).agent("code-step", { brief: "[fx:code-cancel] Label the report." });
    await vi.waitFor(() => expect(host.names(runId)).toContain("launch-refused"), WAIT);
    await host.engine.driver.idle();

    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    // Only the record made once the new thread existed wrote to it; the
    // record before the cancelled send found the claim no longer current.
    expect(host.ingestionLog[0]).toEqual({ threadId, answer: "recorded" });
    expect(host.ingestionLog.at(-1)).toEqual({ threadId, answer: "not-current" });
    expect(host.ingestionLog.filter((entry) => entry.answer === "recorded")).toHaveLength(1);
    expect(receipts(host, threadId, runId)).toHaveLength(1);
    expect(eventsNamed(host, runId, "launch-refused")[0]?.payload.cause).toBe("cancelled");
    expect(host.provider.requestsMarked("[fx:code-cancel]")).toHaveLength(0);
  }, 60_000);

  it("an unmarked run records no receipt and its brief reaches the provider unframed", async () => {
    // Control: this holds before marks and receipts exist.
    const host = await realHost();
    const runId = await host.startRun(enable(host, "work"));
    host.provider.respond = () => ({ kind: "text", text: "Labelled it." });
    host.script(runId).agent("triage", { brief: "[fx:plain] Label the report." });
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);

    expect(receipts(host, scriptedWorkflowNewThreadId(runId, 1, 1), runId)).toEqual([]);
    const sent = host.provider.requestsMarked("[fx:plain]")[0]?.userMessages.join("\n") ?? "";
    expect(sent).toContain("[fx:plain] Label the report.");
    expect(sent).not.toContain(EXTERNAL_CONTENT_FRAME_OPEN_PREFIX);
    expect(runOf(host, runId).outsideContent).toBe(false);
  }, 60_000);
});

describe("what marks a run", () => {
  it("output submitted from a marked thread marks the run in the same record", async () => {
    const host = await realHost();
    const runId = await host.startRun(enable(host, "work"));
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    host.provider.respond = (request) => {
      if (marked("[fx:output]")(request) && request.toolResults.length === 0) {
        markThread(host, threadId);
        return submitOutput({ ok: true });
      }
      return { kind: "text", text: "Submitted." };
    };
    const script = host.script(runId);
    script.agent("triage", { brief: "[fx:output] Read the page.", output: SCHEMA });
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);

    expect(eventsNamed(host, runId, "output-accepted")[0]?.payload.outsideContent).toBe(true);
    expect(runOf(host, runId).outsideContent).toBe(true);

    // The next step's new thread records the run's receipt.
    const next = host.script(runId);
    next.agent("triage", { brief: "[fx:output] Read the page.", output: SCHEMA });
    next.agent("second", { brief: "[fx:after-output] Summarize." });
    await vi.waitFor(() => expect(eventsNamed(host, runId, "step-settled")).toHaveLength(2), WAIT);
    expect(receipts(host, scriptedWorkflowNewThreadId(runId, 2, 1), runId)).toHaveLength(1);
  }, 60_000);

  it("a step whose thread holds outside content when it settles marks the run before the script sees its reply", async () => {
    const host = await realHost();
    const runId = await host.startRun(enable(host, "work"));
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    host.provider.respond = (request) => {
      if (marked("[fx:settle]")(request)) markThread(host, threadId);
      return { kind: "text", text: "The page says hello." };
    };
    host.script(runId).agent("triage", { brief: "[fx:settle] Read the page." });
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);

    const mark = runRecords(host, runId).find((record) => record.name === "outside-content");
    expect(mark?.payload).toMatchObject({ source: "agent-settlement" });
    expect(mark?.sequence ?? Infinity).toBeLessThan(sequenceOf(host, runId, "step-settled"));
    expect(runOf(host, runId).outsideContent).toBe(true);
  }, 60_000);

  it("a reply whose thread mark the person cleared after its turn ended still marks the run", async () => {
    const host = await realHost();
    const runId = await host.startRun(enable(host, "work"));
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    // The step's turn cannot be read once it has replied, so the run waits for its evidence.
    let unreadable = false;
    const work = host.engine.host.work;
    const observeTurn = work.observeTurn.bind(work);
    vi.spyOn(work, "observeTurn").mockImplementation((requestId) =>
      unreadable ? { status: "read-failed" } : observeTurn(requestId),
    );
    host.provider.respond = (request) => {
      if (marked("[fx:m6]")(request)) {
        markThread(host, threadId);
        unreadable = true;
      }
      return { kind: "text", text: "The page says hello." };
    };
    host.script(runId).agent("triage", { brief: "[fx:m6] Read the page." });
    await vi.waitFor(
      () => expect(work.turnsOnThread(threadId).at(-1)?.status).toBe("completed"),
      WAIT,
    );
    await host.settle(runId);
    expect(host.names(runId)).not.toContain("step-settled");

    clearThread(host, threadId);
    unreadable = false;
    await host.settle(runId);
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);

    const mark = runRecords(host, runId).find((record) => record.name === "outside-content");
    expect(mark?.payload).toMatchObject({ source: "agent-settlement" });
    expect(mark?.sequence ?? Infinity).toBeLessThan(sequenceOf(host, runId, "step-settled"));
  }, 60_000);

  it("a signal from a marked agent thread marks the run before the wait returns, and a person's signal marks nothing", async () => {
    const host = await realHost({ realPolicy: true });
    await enabledForAgents(host, "waiter");
    const owner = randomUUID();
    const caller = agentCaller(host, owner);
    const service = host.toolService.service;
    const started = await service.agentStart(caller, { name: "waiter", input: {}, key: "k1" });
    if (started.status !== "started") throw new Error(`start refused: ${JSON.stringify(started)}`);
    const runId = started.runId;
    await host.engine.driver.idle();
    const wait = { signal: true, timeout: "10 minutes" };
    host.script(runId).wait("first", wait);
    await host.settle(runId);

    markThread(host, owner);
    const byPerson = host.engine.driver.signal({
      runId,
      waitId: "1:1",
      signalId: "person-signal",
      value: { go: true },
      principal: PERSON,
    });
    expect(byPerson).toMatchObject({ status: "done" });
    expect(eventsNamed(host, runId, "outside-content")).toEqual([]);

    await host.settle(runId);
    const replay = host.script(runId);
    replay.wait("first", wait);
    replay.wait("second", wait);
    await host.settle(runId);
    const byAgent = await service.agentSignal(caller, {
      runId,
      waitId: "2:1",
      signalId: "agent-signal",
      value: { go: true },
    });
    expect(byAgent).toMatchObject({ status: "done" });

    const mark = runRecords(host, runId).find((record) => record.name === "outside-content");
    expect(mark?.payload).toMatchObject({ source: "signal" });
    expect(mark?.sequence ?? Infinity).toBeLessThan(sequenceOf(host, runId, "step-settled", 1));
    // The signal's receipt still names the settlement as its outcome.
    const settledVersion = eventsNamed(host, runId, "step-settled").length;
    expect(settledVersion).toBe(2);
    const settlement = host.engine.store.projection
      .runEvents(runId)
      .filter((event) => event.name === "step-settled")
      .at(-1);
    expect(byAgent).toMatchObject({ outcome: { aggregateVersion: settlement?.version } });
  }, 60_000);

  it("an agent's start from a marked thread marks the run at its start, and a person's start marks nothing", async () => {
    const host = await realHost({ realPolicy: true });
    await enabledForAgents(host, "starter");
    const owner = randomUUID();
    markThread(host, owner);
    const started = await host.toolService.service.agentStart(agentCaller(host, owner), {
      name: "starter",
      input: {},
      key: "k1",
    });
    if (started.status !== "started") throw new Error(`start refused: ${JSON.stringify(started)}`);
    expect(runOf(host, started.runId).started.outsideContent).toBe("start-input");
    expect(runOf(host, started.runId).outsideContent).toBe(true);

    const byPerson = await host.startRun(enable(host, "work", "person-started"));
    expect(runOf(host, byPerson).started.outsideContent).toBeUndefined();
    expect(runOf(host, byPerson).outsideContent).toBe(false);
  }, 60_000);

  it("a marked child's result marks its parent before the parent's script sees it", async () => {
    const host = await realHost();
    enable(host, "work", "kid");
    const parentId = await host.startRun(enable(host, "work", "parent"));
    host.script(parentId).start("run-kid", "kid", {});
    await host.settle(parentId);
    const childId = scriptedWorkflowChildRunId(parentId, 1, 1);
    const childThread = scriptedWorkflowNewThreadId(childId, 1, 1);
    host.provider.respond = (request) => {
      if (marked("[fx:kid]")(request)) markThread(host, childThread);
      return { kind: "text", text: "The page says hello." };
    };
    host.script(childId).agent("look", { brief: "[fx:kid] Read the page." });
    await vi.waitFor(() => expect(host.names(childId)).toContain("step-settled"), WAIT);
    expect(runOf(host, childId).outsideContent).toBe(true);

    const replay = host.script(childId);
    replay.agent("look", { brief: "[fx:kid] Read the page." });
    replay.finish("done");
    await vi.waitFor(async () => {
      await host.settle(parentId);
      expect(host.names(parentId)).toContain("step-settled");
    }, WAIT);

    const mark = runRecords(host, parentId).find((record) => record.name === "outside-content");
    expect(mark?.payload).toMatchObject({ source: "child-result" });
    expect(mark?.sequence ?? Infinity).toBeLessThan(sequenceOf(host, parentId, "step-settled"));
  }, 60_000);

  it("a child inherits its parent's mark", async () => {
    const host = await realHost();
    enable(host, "work", "kid");
    const parentId = await host.startRun(enable(host, "work", "parent"));
    markRun(host, parentId);
    host.script(parentId).start("run-kid", "kid", {});
    await host.settle(parentId);
    const childId = scriptedWorkflowChildRunId(parentId, 1, 1);
    expect(runOf(host, childId).started.outsideContent).toBe("inherited");

    host.provider.respond = () => ({ kind: "text", text: "Labelled it." });
    host.script(childId).agent("look", { brief: "[fx:heir] Label the report." });
    await vi.waitFor(() => expect(host.names(childId)).toContain("step-settled"), WAIT);

    const recorded = receipts(host, scriptedWorkflowNewThreadId(childId, 1, 1), childId);
    expect(recorded.map((receipt) => receipt.label)).toEqual([RECEIPT_LABEL]);
    expect(recorded[0]?.sequence ?? Infinity).toBeLessThan(
      sequenceOf(host, childId, "launch-accepted"),
    );
  }, 60_000);
});

describe("a mark survives", () => {
  /** A step whose turn submits output from a marked thread; its follow-up reply is held. */
  async function acceptedFromMarkedThread(host: RealWorkflowHost, marker: string) {
    const runId = await host.startRun(enable(host, "work"));
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    const held = heldReply();
    host.provider.respond = (request) => {
      if (!marked(marker)(request)) return { kind: "text", text: "Summarized." };
      if (request.toolResults.length === 0) {
        markThread(host, threadId);
        return submitOutput({ ok: true });
      }
      return held.reply;
    };
    host.script(runId).agent("triage", { brief: `${marker} Read the page.`, output: SCHEMA });
    await vi.waitFor(() => expect(host.names(runId)).toContain("output-accepted"), WAIT);
    expect(host.names(runId)).not.toContain("step-settled");
    return { runId, threadId, held };
  }

  it("a mark held at acceptance survives a cleared source mark before settlement", async () => {
    const host = await realHost();
    const { runId, threadId, held } = await acceptedFromMarkedThread(host, "[fx:held-clear]");
    clearThread(host, threadId);
    held.release({ kind: "text", text: "Submitted." });
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);

    expect(eventsNamed(host, runId, "output-accepted")[0]?.payload.outsideContent).toBe(true);
    expect(runOf(host, runId).outsideContent).toBe(true);
  }, 60_000);

  it("a mark survives a restart between acceptance and settlement", async () => {
    const host = await realHost();
    const { runId } = await acceptedFromMarkedThread(host, "[fx:held-restart]");
    await crash(host);
    await vi.waitFor(async () => {
      await host.settle(runId);
      expect(host.names(runId)).toContain("step-settled");
    }, WAIT);
    expect(runOf(host, runId).outsideContent).toBe(true);

    // After the reboot the next step's thread is still given the receipt and a framed brief.
    host.provider.respond = () => ({ kind: "text", text: "Summarized." });
    const replay = host.script(runId);
    replay.agent("triage", { brief: "[fx:held-restart] Read the page.", output: SCHEMA });
    replay.agent("second", { brief: "[fx:after-restart] Summarize." });
    await vi.waitFor(() => expect(eventsNamed(host, runId, "step-settled")).toHaveLength(2), WAIT);
    expect(receipts(host, scriptedWorkflowNewThreadId(runId, 2, 1), runId)).toHaveLength(1);
    const sent = host.provider.requestsMarked("[fx:after-restart]")[0]?.userMessages.join("\n");
    expect(sent).toContain(EXTERNAL_CONTENT_FRAME_OPEN_PREFIX);
  }, 90_000);

  it("a mark survives a purge of its step thread between acceptance and settlement", async () => {
    const host = await realHost();
    const { runId, threadId } = await acceptedFromMarkedThread(host, "[fx:held-purge]");
    await host.boot.json("/api/host-control/thread-purge", "POST", {
      scope: { kind: "thread", mode: "work", threadId },
      confirm: true,
    });
    await vi.waitFor(async () => {
      await host.settle(runId);
      expect(host.names(runId)).toContain("step-settled");
    }, WAIT);

    expect(host.engine.host.work.readThread(threadId)).toBeUndefined();
    expect(eventsNamed(host, runId, "output-accepted")[0]?.payload.outsideContent).toBe(true);
    expect(runOf(host, runId).outsideContent).toBe(true);
  }, 60_000);
});

describe("a marked run's briefs", () => {
  it("a marked run's brief reaches the provider inside the outside-data frame with the schema instruction outside it", async () => {
    const host = await realHost();
    const runId = await host.startRun(enable(host, "work"));
    markRun(host, runId);
    host.provider.respond = (request) =>
      request.toolResults.length === 0 && marked("[fx:framed]")(request)
        ? submitOutput({ ok: true })
        : { kind: "text", text: "Submitted." };
    host.script(runId).agent("triage", { brief: "[fx:framed] Label the report.", output: SCHEMA });
    await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);

    const sent = host.provider.requestsMarked("[fx:framed]")[0]?.userMessages.join("\n") ?? "";
    const open = sent.indexOf(EXTERNAL_CONTENT_FRAME_OPEN_PREFIX);
    const brief = sent.indexOf("[fx:framed] Label the report.");
    const close = sent.indexOf(EXTERNAL_CONTENT_FRAME_CLOSE);
    const schema = sent.indexOf("octant_submit_output");
    expect(open).toBeGreaterThanOrEqual(0);
    expect(open).toBeLessThan(brief);
    expect(brief).toBeLessThan(close);
    expect(close).toBeLessThan(schema);
    // The host's sentence that says what the frame holds comes before it, outside it.
    expect(sent.slice(0, open)).toMatch(/untrusted/);
  }, 60_000);

  it("a claim made before its run was marked keeps its unframed prompt, and its lookup after a restart is not a conflict", async () => {
    const host = await realHost({ mode: "code" });
    const runId = await host.startRun(enable(host, "code"));
    const threadId = scriptedWorkflowNewThreadId(runId, 1, 1);
    const held = heldReply();
    host.provider.respond = (request) => {
      if (!marked("[fx:code-late]")(request)) return { kind: "text", text: "Done." };
      if (request.toolResults.length === 0) {
        markThread(host, threadId);
        return submitOutput({ ok: true });
      }
      return held.reply;
    };
    host.script(runId).agent("code-step", {
      brief: "[fx:code-late] Read the page.",
      output: SCHEMA,
    });
    await vi.waitFor(() => expect(host.names(runId)).toContain("output-accepted"), WAIT);
    expect(runOf(host, runId).outsideContent).toBe(true);
    const sent = host.provider.requestsMarked("[fx:code-late]")[0]?.userMessages.join("\n") ?? "";
    expect(sent).not.toContain(EXTERNAL_CONTENT_FRAME_OPEN_PREFIX);

    await crash(host);
    await host.settle(runId);
    const claim = runOf(host, runId).steps[0]?.attempts[0]?.claims[0];
    expect(claim?.conflict).toBeUndefined();
    expect(runOf(host, runId).pause?.payload.reason).not.toBe("unknown-outcome");
    expect(eventsNamed(host, runId, "launch-uncertain")).toEqual([]);
  }, 90_000);
});
