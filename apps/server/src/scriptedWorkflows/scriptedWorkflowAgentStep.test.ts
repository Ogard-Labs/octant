import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  GlobalSequence,
  decodeSpendCeilingCommandResult,
  decodeShellBootstrap,
  decodeSpendCeilingSnapshot,
  type SpendCeilingSnapshot,
} from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { ScriptedWorkflowFoldedClaim } from "@octant/domain/scripted-workflow-policy";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scriptedWorkflowThreadLinkId } from "./scriptedWorkflowEventStore";
import type { ScriptedTestScript } from "./scriptedTestScript.test-support";
import {
  heldReply,
  RealWorkflowHost,
  submitOutput,
  type FixtureReply,
  type FixtureRequest,
} from "./scriptedWorkflowRealHost.test-support";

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

const PERSON = { kind: "local-user" } as const;
const WAIT = { timeout: 20_000, interval: 50 } as const;

const LABEL_SCHEMA = {
  type: "object",
  properties: { label: { type: "string" } },
  required: ["label"],
  additionalProperties: false,
};

/** The step's one turn: submit on the first request, reply once the tool answered. */
function submitThenReply(value: unknown, reply: string) {
  return (request: FixtureRequest) =>
    request.toolResults.length > 0 ? ({ kind: "text", text: reply } as const) : submitOutput(value);
}

const text = (reply: string): FixtureReply => ({ kind: "text", text: reply });
const writeFile = (path: string): FixtureReply => ({
  kind: "tool",
  name: "write",
  arguments: { path, content: "written by the step" },
});

/**
 * The provider's replies, in order, for the requests whose conversation
 * carries `marker`. A correction turn continues its step's conversation, so the
 * marker is on every request of the thread; each marker's queue is consumed
 * one request at a time, in the order the markers are listed; once every
 * matching queue is spent the provider answers plainly.
 */
function reply(
  host: RealWorkflowHost,
  queues: Readonly<Record<string, ReadonlyArray<FixtureReply>>>,
) {
  const pending = new Map(
    Object.entries(queues).map(([marker, replies]) => [marker, [...replies]]),
  );
  host.provider.respond = (request) => {
    for (const [marker, queue] of pending) {
      const next = request.userMessages.some((message) => message.includes(marker))
        ? queue.shift()
        : undefined;
      if (next !== undefined) return next;
    }
    return text("Done.");
  };
}

function record(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null
    ? Object.fromEntries(Object.entries(value))
    : {};
}

async function settled(host: RealWorkflowHost, runId: string): Promise<void> {
  await vi.waitFor(() => expect(host.names(runId)).toContain("step-settled"), WAIT);
}

function paused(host: RealWorkflowHost, runId: string): string | undefined {
  return host.engine.store.readRun(runId)?.pause?.payload.reason;
}

function claimsOf(
  host: RealWorkflowHost,
  runId: string,
  seq = 1,
): ReadonlyArray<ScriptedWorkflowFoldedClaim> {
  return host.engine.store.readRun(runId)?.steps[seq - 1]?.attempts.at(-1)?.claims ?? [];
}

function requestIdOf(claim: ScriptedWorkflowFoldedClaim | undefined): string {
  if (claim?.identity.mode !== "work") throw new Error("the claim has no Work turn");
  return claim.identity.requestId;
}

function settledPayload(host: RealWorkflowHost, runId: string, seq = 1) {
  return host.engine.store.readRun(runId)?.steps[seq - 1]?.attempts.at(-1)?.settled?.payload;
}

/** The thread the step's attempt ran on, as the workflow linked it. */
function threadOf(host: RealWorkflowHost, runId: string, seq = 1): string {
  const linked = host.engine.store.projection.link(scriptedWorkflowThreadLinkId(runId, seq, 1));
  if (linked?.workflowLinkedThreadId === undefined) throw new Error("the step has no thread");
  return linked.workflowLinkedThreadId;
}

function journalOfTurn(host: RealWorkflowHost, requestId: string) {
  return host.engine.host.journal.replayAggregate({
    aggregateType: "work-turn",
    aggregateId: requestId,
    afterVersion: 0,
    limit: 100,
  });
}

function eventsNamed(host: RealWorkflowHost, runId: string, name: string) {
  return host.engine.store.projection.runEvents(runId).filter((event) => event.name === name);
}

function approvalEvents(host: RealWorkflowHost) {
  return host.engine.host.journal
    .replay({ afterSequence: Schema.decodeUnknownSync(GlobalSequence)(0), limit: 1_000 })
    .filter((event) => event.eventName === "native-harness-approval-asked@1")
    .map((event) => record(event.payload));
}

/** The approvals the harness left to the person, oldest first. */
function approvalsAsked(host: RealWorkflowHost): ReadonlyArray<string> {
  return approvalEvents(host)
    .filter((approval) => approval["shield"] === undefined)
    .map((approval) => String(approval["id"]));
}

/** The approvals Octant's Shield answered itself, which never reach the person. */
function approvalsShielded(host: RealWorkflowHost): number {
  return approvalEvents(host).filter((approval) => approval["shield"] !== undefined).length;
}

/**
 * The person opens the thread in their window to answer: a turn the host ran
 * as itself needed no window, but an approval is answered from one.
 */
async function openThreadInWindow(host: RealWorkflowHost, threadId: string): Promise<void> {
  const bootstrap = decodeShellBootstrap(await host.boot.json("/api/shell/bootstrap", "POST"));
  const layout = bootstrap.workspace.layouts.work;
  if (layout.kind !== "pane") throw new Error("the window's Work layout is split");
  const result = record(
    await host.boot.json("/api/shell/commands", "POST", {
      kind: "apply-workspace-operation",
      windowId: host.windowId,
      expectedVersion: bootstrap.workspaceVersion,
      operation: {
        kind: "open-surface",
        mode: "work",
        paneId: layout.paneId,
        surface: {
          kind: "thread",
          id: randomUUID(),
          threadId,
          mode: "work",
          title: "Workflow step",
        },
      },
    }),
  );
  expect(result["kind"]).toBe("workspace-replaced");
}

async function approve(
  host: RealWorkflowHost,
  threadId: string,
  approvalId: string,
): Promise<void> {
  await openThreadInWindow(host, threadId);
  const answered = record(
    await host.boot.json(`/api/native-harness/sessions/${threadId}/approvals`, "POST", {
      approvalId,
      decision: "approve",
    }),
  );
  expect(answered["kind"]).toBe("approval-decided");
}

async function startAgent(
  host: RealWorkflowHost,
  input: {
    readonly name: string;
    readonly options: Record<string, unknown>;
    readonly level?: "ask-first" | "auto-accept-edits" | "auto" | "full-access";
  },
): Promise<{ readonly runId: string; readonly script: ScriptedTestScript }> {
  const runId = await host.startRun(host.enable(input.name, input.level));
  const script = host.script(runId);
  script.agent(input.name, input.options);
  return { runId, script };
}

// The spend ceiling is the person's, set through the host's route as a window does.
async function spendReading(host: RealWorkflowHost): Promise<SpendCeilingSnapshot> {
  return decodeSpendCeilingSnapshot(
    await host.boot.json(`/api/spend-ceilings?projectId=${host.projectId}`, "GET"),
  );
}

async function setSpendCeiling(
  host: RealWorkflowHost,
  policy: { readonly tokenBudget?: number; readonly turnBudget?: number },
): Promise<void> {
  const current = (await spendReading(host)).project;
  const result = decodeSpendCeilingCommandResult(
    await host.boot.json("/api/spend-ceilings/commands", "POST", {
      kind: "set-spend-ceiling",
      scope: { kind: "project", projectId: host.projectId },
      expectedVersion: current?.version ?? 0,
      policy,
      window: { kind: "calendar", period: "month", timeZone: "UTC" },
    }),
  );
  expect(result.kind).toBe("set");
}

async function clearSpendCeiling(host: RealWorkflowHost): Promise<void> {
  const current = (await spendReading(host)).project;
  if (current === undefined) return;
  const result = decodeSpendCeilingCommandResult(
    await host.boot.json("/api/spend-ceilings/commands", "POST", {
      kind: "clear-spend-ceiling",
      scope: { kind: "project", projectId: host.projectId },
      expectedVersion: current.version,
    }),
  );
  expect(result.kind).toBe("cleared");
}

/** A turn the person starts on the step's thread: ordinary Work, owned by no run. */
async function startPersonTurn(
  host: RealWorkflowHost,
  threadId: string,
  prompt: string,
): Promise<string> {
  const work = host.engine.host.work;
  const thread = work.readThread(threadId);
  const bindingRevisionId = work.bindingRevisionOf(host.projectId);
  if (thread === undefined || bindingRevisionId === undefined)
    throw new Error("the thread is gone");
  const requestId = randomUUID();
  const admission = await work.startTurn(
    {
      kind: THREAD_COMMAND.folder.startTurn,
      requestId,
      threadId,
      turnId: randomUUID(),
      prompt,
      authority: {
        hostId: LOCAL_HOST_ID,
        projectId: host.projectId,
        bindingRevisionId,
        workingDirectory: ".",
        confinementPosture: "project-root-confined",
        providerInstanceId: String(thread.providerInstanceId),
        modelId: String(thread.modelId),
      },
    },
    {},
  );
  expect(admission.kind).toBe("accepted");
  return requestId;
}

function continueRun(host: RealWorkflowHost, runId: string, commandId: string) {
  const pause = host.engine.store.readRun(runId)?.pause;
  if (pause === undefined) throw new Error("the run is not paused");
  return host.engine.driver.command({
    kind: "continue",
    runId,
    commandId,
    principal: PERSON,
    pausedAt: pause.version,
  });
}

describe("workflow agent steps through the real Work runtime", () => {
  it("returns the accepted value and the final reply after the turn ends", async () => {
    const host = await realHost();
    host.provider.respond = submitThenReply({ label: "bug" }, "Labelled it a bug.");
    const definitionId = host.enable();
    const runId = await host.startRun(definitionId);
    const script = host.script(runId);
    script.agent("triage", { brief: "[fx:triage] Label the report.", output: LABEL_SCHEMA });

    await vi.waitFor(
      () => {
        expect(host.names(runId)).toContain("step-settled");
      },
      { timeout: 15_000, interval: 50 },
    );
    expect(host.provider.errors).toEqual([]);
    const attempt = host.engine.store.readRun(runId)?.steps[0]?.attempts[0];
    expect(attempt?.settled?.payload).toMatchObject({
      outcome: "done",
      reply: "Labelled it a bug.",
    });
    expect(attempt?.settled?.payload.truncated).not.toBe(true);
    expect(attempt?.claims.map((claim) => claim.output?.value)).toEqual([{ label: "bug" }]);
    const marked = host.provider.requestsMarked("[fx:triage]");
    expect(marked.map((request) => request.toolResults.length)).toEqual([0, 1]);
    expect(JSON.parse(marked[1]?.toolResults[0] ?? "null")).toMatchObject({ status: "accepted" });
    expect(marked[0]?.tools).toContain("octant_submit_output");
  }, 30_000);

  it("runs in the host's own scope with no window open, at the run's level in the stored policy and the provider session's configuration", async () => {
    const host = await realHost();
    const levels = ["ask-first", "auto", "full-access"] as const;
    reply(
      host,
      Object.fromEntries(
        levels.map((level) => [
          `[fx:${level}]`,
          [submitOutput({ label: level }), writeFile(`${level}.txt`), text(`Wrote ${level}.`)],
        ]),
      ),
    );
    for (const level of levels) {
      const asked = approvalsAsked(host).length;
      const shielded = approvalsShielded(host);
      const { runId } = await startAgent(host, {
        name: level,
        level,
        options: { brief: `[fx:${level}] Label and write the file.`, output: LABEL_SCHEMA },
      });
      const requestId = requestIdOf(
        await vi.waitFor(() => {
          const claim = claimsOf(host, runId)[0];
          expect(claim).toBeDefined();
          return claim;
        }, WAIT),
      );
      const threadId = await vi.waitFor(() => threadOf(host, runId), WAIT);
      const file = join(host.directory, "project", `${level}.txt`);
      if (level === "ask-first") {
        // The session was started at the run's level: an edit waits for the person.
        await vi.waitFor(() => expect(approvalsAsked(host)).toHaveLength(asked + 1), WAIT);
        expect(existsSync(file)).toBe(false);
        await approve(host, threadId, approvalsAsked(host).at(-1) ?? "");
      }
      await settled(host, runId);
      expect(settledPayload(host, runId)).toMatchObject({ outcome: "done" });
      expect(existsSync(file)).toBe(true);
      // Auto leaves the edit to Octant's own review; Full access asks nothing.
      if (level !== "ask-first") expect(approvalsAsked(host)).toHaveLength(asked);
      expect(approvalsShielded(host)).toBe(shielded + (level === "auto" ? 1 : 0));

      expect(host.engine.host.work.readThread(threadId)?.access).toBe(level);
      const accepted = journalOfTurn(host, requestId)[0];
      expect(accepted?.eventName).toBe("thread.folder.turn-accepted@1");
      expect(accepted?.actor.kind).toBe("system");
    }
    expect(host.provider.errors).toEqual([]);
  }, 60_000);

  it("returns the accepted value and the final reply after the turn ends, also when the turn waits for the person after its output", async () => {
    const host = await realHost();
    reply(host, {
      "[fx:waits]": [submitOutput({ label: "bug" }), writeFile("notes.txt"), text("Noted it.")],
    });
    const { runId } = await startAgent(host, {
      name: "waits",
      level: "ask-first",
      options: { brief: "[fx:waits] Label it, then write notes.", output: LABEL_SCHEMA },
    });
    await vi.waitFor(() => expect(approvalsAsked(host)).toHaveLength(1), WAIT);
    await vi.waitFor(() => expect(host.names(runId)).toContain("output-accepted"), WAIT);
    const requestId = requestIdOf(claimsOf(host, runId)[0]);
    const threadId = threadOf(host, runId);

    // The output is in, but the turn is not over: the step stays open.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(host.turn(requestId)?.status).not.toBe("completed");
    expect(host.names(runId)).not.toContain("turn-ended");
    expect(host.names(runId)).not.toContain("step-settled");

    await approve(host, threadId, approvalsAsked(host)[0] ?? "");
    await settled(host, runId);
    expect(settledPayload(host, runId)).toMatchObject({ outcome: "done", reply: "Noted it." });
    // The turn is the workflow's, by the name its run started with.
    expect(host.turn(requestId)?.sender).toMatchObject({ kind: "automation", name: "waits" });
    expect(claimsOf(host, runId).map((claim) => claim.output?.value)).toEqual([{ label: "bug" }]);
    expect(
      host.engine.store.projection.link(scriptedWorkflowThreadLinkId(runId, 1, 1)),
    ).toMatchObject({
      workflowLinkedThreadId: threadId,
    });
    expect(host.turn(requestId)?.status).toBe("completed");
  }, 60_000);

  it("returns the reply when no schema is given", async () => {
    const host = await realHost();
    reply(host, { "[fx:plain]": [text("The report is a duplicate.")] });
    const { runId } = await startAgent(host, {
      name: "plain",
      // A correction count is meaningless without a schema, and is ignored.
      options: { brief: "[fx:plain] Say what the report is.", corrections: 3 },
    });
    await settled(host, runId);
    expect(settledPayload(host, runId)).toMatchObject({
      outcome: "done",
      reply: "The report is a duplicate.",
    });
    expect(claimsOf(host, runId)).toHaveLength(1);
    expect(claimsOf(host, runId)[0]?.output).toBeUndefined();
    expect(host.provider.requests).toHaveLength(1);
  }, 30_000);

  it("accepted output survives a restart without another turn", async () => {
    const host = await realHost();
    const held = heldReply();
    reply(host, { "[fx:survive]": [submitOutput({ label: "bug" }), held.reply] });
    const { runId } = await startAgent(host, {
      name: "survive",
      options: { brief: "[fx:survive] Label the report.", output: LABEL_SCHEMA },
    });
    await vi.waitFor(() => expect(host.names(runId)).toContain("output-accepted"), WAIT);
    await vi.waitFor(() => expect(host.provider.requests).toHaveLength(2), WAIT);
    const requestId = requestIdOf(claimsOf(host, runId)[0]);

    await host.restart();
    await host.boot.recovered;
    await settled(host, runId);

    expect(settledPayload(host, runId)).toMatchObject({ outcome: "done" });
    expect(claimsOf(host, runId).map((claim) => claim.output?.value)).toEqual([{ label: "bug" }]);
    expect(host.names(runId)).not.toContain("paused");
    // The turn was cut off by the restart; nothing ran it again.
    expect(host.turn(requestId)).toMatchObject({ status: "failed", failure: { cause: "restart" } });
    expect(host.engine.host.work.turnsOnThread(threadOf(host, runId))).toHaveLength(1);
    expect(claimsOf(host, runId)).toHaveLength(1);
    expect(host.provider.requests).toHaveLength(2);
    held.release(text("Too late."));
  }, 60_000);

  it("corrects only with a schema, from the journaled errors, at most the allowed number of times", async () => {
    const host = await realHost();
    const wrong = submitOutput({ label: 5 });
    const right = submitOutput({ label: "bug" });
    reply(host, {
      "[fx:none]": [wrong, text("Done.")],
      "[fx:one]": [wrong, text("Done."), right, text("Fixed.")],
      "[fx:last]": [wrong, text("Done."), wrong, text("Done."), right, text("Fixed.")],
      "[fx:spent]": [wrong, text("Done."), wrong, text("Done."), wrong, text("Done.")],
    });
    const run = async (name: string, corrections: number) => {
      const before = host.provider.requests.length;
      const { runId } = await startAgent(host, {
        name,
        options: { brief: `[fx:${name}] Label the report.`, output: LABEL_SCHEMA, corrections },
      });
      await settled(host, runId);
      return {
        runId,
        claims: claimsOf(host, runId),
        requests: host.provider.requests.slice(before),
        settled: settledPayload(host, runId),
      };
    };
    const isCorrection = (request: FixtureRequest) =>
      request.userMessages.some((message) =>
        message.includes("did not match the requested schema"),
      );

    // No correction allowed: the step ends without output after its one turn.
    const none = await run("none", 0);
    expect(none.settled).toMatchObject({ outcome: "failed", failure: "no-output" });
    expect(none.claims).toHaveLength(1);
    expect(none.requests).toHaveLength(2);

    // One allowed, and the correction names what the journal recorded for the turn.
    const one = await run("one", 1);
    expect(one.settled).toMatchObject({ outcome: "done" });
    expect(one.claims.map((claim) => claim.slot)).toEqual(["first", "correction-1"]);
    const journaledErrors = one.claims[0]?.ended?.payload.outputErrors;
    expect(journaledErrors).toBeTruthy();
    const correctionPrompt = one.requests.find(isCorrection)?.userMessages.join("\n");
    expect.soft(correctionPrompt).toContain(journaledErrors);
    expect(one.requests).toHaveLength(4);

    // The last allowed correction is the one that gets the output.
    const last = await run("last", 2);
    expect(last.settled).toMatchObject({ outcome: "done" });
    expect(last.claims.map((claim) => claim.slot)).toEqual([
      "first",
      "correction-1",
      "correction-2",
    ]);
    expect(last.requests).toHaveLength(6);

    // A schema that is never satisfied stops after the allowed corrections, not one more.
    const spent = await run("spent", 1);
    expect(spent.settled).toMatchObject({ outcome: "failed", failure: "no-output" });
    expect(spent.claims).toHaveLength(2);
    expect(spent.requests).toHaveLength(4);
    expect(host.provider.errors).toEqual([]);
  }, 60_000);

  it("falls back to a generic correction after a crash", async () => {
    const host = await realHost();
    reply(host, {
      "[fx:crash]": [
        submitOutput({ label: 5 }),
        text("Done."),
        submitOutput({ label: "bug" }),
        text("Fixed."),
      ],
    });
    // The host stops after Work ended the turn and before the workflow recorded it,
    // which is the one gap in which the errors the output store held are lost.
    const appendRun = host.engine.store.appendRun.bind(host.engine.store);
    vi.spyOn(host.engine.store, "appendRun").mockImplementation((run, drafts, actor) => {
      if (drafts.some((draft) => draft.name === "turn-ended")) {
        throw new Error("The host stopped before the turn's end was recorded.");
      }
      return appendRun(run, drafts, actor);
    });
    const { runId } = await startAgent(host, {
      name: "crash",
      options: { brief: "[fx:crash] Label the report.", output: LABEL_SCHEMA, corrections: 1 },
    });
    const requestId = await vi.waitFor(() => requestIdOf(claimsOf(host, runId)[0]), WAIT);
    await vi.waitFor(() => expect(host.turn(requestId)?.status).toBe("completed"), WAIT);
    expect(host.names(runId)).not.toContain("turn-ended");

    await host.restart();
    await host.boot.recovered;
    await settled(host, runId);

    const claims = claimsOf(host, runId);
    expect(claims.map((claim) => claim.slot)).toEqual(["first", "correction-1"]);
    expect(claims[0]?.ended?.payload.outputErrors).toBeUndefined();
    const prompt = host.provider.requests
      .find((request) =>
        request.userMessages.some((message) =>
          message.includes("did not match the requested schema"),
        ),
      )
      ?.userMessages.join("\n");
    expect(prompt).toContain("Your output did not match the requested schema. Submit it again.");
    expect(prompt).not.toContain("Correct it and submit again.");
    expect(settledPayload(host, runId)).toMatchObject({ outcome: "done" });
  }, 60_000);

  it("a refused correction gives its turn back", async () => {
    const host = await realHost();
    // Room for the first turn and one correction, so a refusal that kept its turn would hit the limit.
    host.policy.agentTurnsPerRun = 2;
    await setSpendCeiling(host, { turnBudget: 1 });
    reply(host, {
      "[fx:refused]": [
        submitOutput({ label: 5 }),
        text("Done."),
        submitOutput({ label: "bug" }),
        text("Fixed."),
      ],
    });
    const { runId } = await startAgent(host, {
      name: "refused",
      options: { brief: "[fx:refused] Label the report.", output: LABEL_SCHEMA, corrections: 1 },
    });
    await vi.waitFor(() => expect(paused(host, runId)).toBe("spend-ceiling"), WAIT);

    expect(claimsOf(host, runId).map((claim) => claim.slot)).toEqual(["first", "correction-1"]);
    expect(eventsNamed(host, runId, "launch-refused")).toHaveLength(1);
    expect(host.engine.store.readRun(runId)?.agentTurnsReserved).toBe(1);
    expect(host.provider.requests).toHaveLength(2);

    await setSpendCeiling(host, { turnBudget: 5 });
    expect(continueRun(host, runId, "continue-refused").status).toBe("done");
    await host.settle(runId);
    await settled(host, runId);
    expect(settledPayload(host, runId)).toMatchObject({ outcome: "done" });
    expect(host.engine.store.readRun(runId)?.agentTurnsReserved).toBe(2);
    expect(paused(host, runId)).toBeUndefined();
  }, 60_000);

  it("counts each correction in Work's journal, at the spend ceiling and in the provider's log, independently", async () => {
    const host = await realHost();
    await setSpendCeiling(host, { turnBudget: 10 });
    reply(host, {
      "[fx:counted]": [
        submitOutput({ label: 5 }),
        text("Done."),
        submitOutput({ label: "bug" }),
        text("Fixed."),
      ],
    });
    const { runId } = await startAgent(host, {
      name: "counted",
      options: { brief: "[fx:counted] Label the report.", output: LABEL_SCHEMA, corrections: 1 },
    });
    await settled(host, runId);
    const claims = claimsOf(host, runId);
    expect(claims).toHaveLength(2);

    // Work's journal: one accepted turn for the first claim and one for its correction.
    const accepted = claims.map(
      (claim) =>
        journalOfTurn(host, requestIdOf(claim)).filter(
          (event) => event.eventName === "thread.folder.turn-accepted@1",
        ).length,
    );
    expect(accepted).toEqual([1, 1]);
    expect(host.engine.host.work.turnsOnThread(threadOf(host, runId))).toHaveLength(2);
    // The spend ceiling: two turns admitted and settled, nothing left reserved.
    const used = (await spendReading(host)).projectRemaining;
    expect(used?.usedTurns).toBe(2);
    expect(used?.remainingTurns).toBe(8);
    // The provider's log: each turn sent its own request pair.
    expect(host.provider.requests).toHaveLength(4);
    expect(
      host.provider.requests.filter((request) =>
        request.userMessages.some((message) =>
          message.includes("did not match the requested schema"),
        ),
      ),
    ).toHaveLength(2);
  }, 60_000);

  it("rejects a competing turn without interrupting the step's running turn", async () => {
    const active = await realHost();
    const own = heldReply();
    reply(active, {
      "[fx:active]": [own.reply, text("Labelled.")],
    });
    const activeRun = await startAgent(active, {
      name: "active",
      options: { brief: "[fx:active] Label the report.", output: LABEL_SCHEMA },
    });
    await vi.waitFor(
      () => expect(active.provider.requestsMarked("[fx:active]")).toHaveLength(1),
      WAIT,
    );
    const threadId = threadOf(active, activeRun.runId);
    await expect(
      startPersonTurn(active, threadId, "[fx:person] Anything else?"),
    ).rejects.toMatchObject({
      failure: { category: "stale" },
    });
    expect(active.engine.host.work.turnsOnThread(threadId)).toMatchObject([
      { requestId: requestIdOf(claimsOf(active, activeRun.runId)[0]), status: "running" },
    ]);
    await active.settle(activeRun.runId);
    expect(active.names(activeRun.runId)).not.toContain("turn-ended");
    expect(settledPayload(active, activeRun.runId)).toBeUndefined();
    expect(paused(active, activeRun.runId)).toBeUndefined();

    own.release(submitOutput({ label: "bug" }));
    await settled(active, activeRun.runId);
    expect(settledPayload(active, activeRun.runId)).toMatchObject({
      outcome: "done",
      reply: "Labelled.",
    });
    expect(claimsOf(active, activeRun.runId).map((claim) => claim.output?.value)).toEqual([
      { label: "bug" },
    ]);
  }, 60_000);

  it("a later turn on the same thread does not settle the step", async () => {
    const host = await realHost();
    await setSpendCeiling(host, { turnBudget: 1 });
    reply(host, {
      "[fx:person]": [text("Side reply.")],
      "[fx:later]": [
        submitOutput({ label: 5 }),
        text("Done."),
        submitOutput({ label: "bug" }),
        text("Fixed."),
      ],
    });
    const { runId } = await startAgent(host, {
      name: "later",
      options: { brief: "[fx:later] Label the report.", output: LABEL_SCHEMA, corrections: 1 },
    });
    // The step's correction is refused, which leaves it open on an idle thread.
    await vi.waitFor(() => expect(paused(host, runId)).toBe("spend-ceiling"), WAIT);
    const threadId = threadOf(host, runId);
    const before = host.names(runId);
    await setSpendCeiling(host, { turnBudget: 5 });

    const requestId = await startPersonTurn(host, threadId, "[fx:person] Anything else?");
    await vi.waitFor(() => expect(host.turn(requestId)?.status).toBe("completed"), WAIT);
    await host.settle(runId);

    expect(host.names(runId)).toEqual(before);
    expect(paused(host, runId)).toBe("spend-ceiling");
    expect(claimsOf(host, runId)).toHaveLength(2);

    // The step's own correction still runs after it, on the same thread.
    expect(continueRun(host, runId, "continue-later").status).toBe("done");
    await host.settle(runId);
    await settled(host, runId);
    expect(settledPayload(host, runId)).toMatchObject({ outcome: "done" });
    expect(claimsOf(host, runId).map((claim) => claim.output?.value)).toContainEqual({
      label: "bug",
    });
    expect(host.engine.host.work.turnsOnThread(threadId)).toHaveLength(3);
  }, 60_000);

  it("waits for a busy continued thread", async () => {
    const host = await realHost();
    const held = heldReply();
    reply(host, {
      "[fx:second]": [text("Second done.")],
      "[fx:person]": [held.reply],
      "[fx:first]": [text("First done.")],
    });
    const firstOptions = { brief: "[fx:first] Start the notes." };
    const { runId } = await startAgent(host, { name: "first", options: firstOptions });
    await settled(host, runId);
    const threadId = threadOf(host, runId);

    // Someone else is mid-turn on the thread when the next step continues it.
    const personRequestId = await startPersonTurn(host, threadId, "[fx:person] Look at this.");
    await vi.waitFor(() => expect(host.turn(personRequestId)?.status).toBe("running"), WAIT);
    // The settled step ends the worker's activation; its replacement replays the step, then calls the next.
    await host.settle(runId);
    const script = host.script(runId);
    script.agent("first", firstOptions);
    script.agent("second", {
      brief: "[fx:second] Continue the notes.",
      thread: { octantWorkflowThread: `${runId}:1:1` },
    });
    await vi.waitFor(() => expect(eventsNamed(host, runId, "launch-unsent")).toHaveLength(1), WAIT);
    expect(record(eventsNamed(host, runId, "launch-unsent")[0]?.payload)["reason"]).toBe(
      "thread-busy",
    );
    await host.settle(runId);
    const sentWhileBusy = host.provider.requests.filter((request) =>
      request.userMessages.some((message) => message.includes("[fx:second]")),
    );
    expect(sentWhileBusy).toHaveLength(0);
    expect(settledPayload(host, runId, 2)).toBeUndefined();

    held.release(text("Person done."));
    await vi.waitFor(() => expect(host.turn(personRequestId)?.status).toBe("completed"), WAIT);
    // The run's timer would call this again at the retry delay.
    await vi.waitFor(async () => {
      await host.settle(runId);
      expect(settledPayload(host, runId, 2)).toMatchObject({
        outcome: "done",
        reply: "Second done.",
      });
    }, WAIT);
    expect(host.engine.host.work.turnsOnThread(threadId)).toHaveLength(3);
  }, 60_000);

  it("the spend ceiling refuses first, correction and continuation turns at every level, Full access included, with no extra provider request and no reservation left", async () => {
    const levels = ["ask-first", "auto-accept-edits", "auto", "full-access"] as const;
    for (const level of levels) {
      const host = await realHost();
      const reserved = async () => (await spendReading(host)).projectRemaining?.reservedTokens ?? 0;
      const refusedAsSpend = (runId: string) =>
        eventsNamed(host, runId, "launch-refused").map((event) => record(event.payload)["cause"]);

      // A first turn, past a ceiling no turn fits under.
      await setSpendCeiling(host, { tokenBudget: 1 });
      const first = await startAgent(host, {
        name: `first-${level}`,
        level,
        options: { brief: `[fx:first-${level}] Label the report.` },
      });
      await vi.waitFor(() => expect(paused(host, first.runId)).toBe("spend-ceiling"), WAIT);
      expect(refusedAsSpend(first.runId)).toEqual(["spend-ceiling"]);
      expect(host.provider.requests).toHaveLength(0);
      expect(await reserved()).toBe(0);

      // A correction, once the one turn the ceiling allows has been used.
      await setSpendCeiling(host, { turnBudget: 1 });
      reply(host, {
        [`[fx:correction-${level}]`]: [submitOutput({ label: 5 }), text("Done.")],
      });
      const correction = await startAgent(host, {
        name: `correction-${level}`,
        level,
        options: {
          brief: `[fx:correction-${level}] Label the report.`,
          output: LABEL_SCHEMA,
          corrections: 1,
        },
      });
      await vi.waitFor(() => expect(paused(host, correction.runId)).toBe("spend-ceiling"), WAIT);
      expect(refusedAsSpend(correction.runId)).toEqual(["spend-ceiling"]);
      expect(host.provider.requests).toHaveLength(2);
      expect(claimsOf(host, correction.runId).map((claim) => claim.slot)).toEqual([
        "first",
        "correction-1",
      ]);
      expect(await reserved()).toBe(0);
      expect((await spendReading(host)).projectRemaining?.usedTurns).toBe(1);

      // A continuation, after a restart cut the turn off and the ceiling was set again.
      await clearSpendCeiling(host);
      const held = heldReply();
      reply(host, { [`[fx:continuation-${level}]`]: [held.reply] });
      const continuation = await startAgent(host, {
        name: `continuation-${level}`,
        level,
        options: { brief: `[fx:continuation-${level}] Label the report.` },
      });
      await vi.waitFor(() => expect(host.provider.requests).toHaveLength(3), WAIT);
      await host.restart();
      await host.boot.recovered;
      await vi.waitFor(() => expect(paused(host, continuation.runId)).toBe("cut-off"), WAIT);
      await setSpendCeiling(host, { tokenBudget: 1 });
      expect(continueRun(host, continuation.runId, `continue-${level}`).status).toBe("done");
      await host.settle(continuation.runId);
      expect.soft(refusedAsSpend(continuation.runId)).toEqual(["spend-ceiling"]);
      expect.soft(paused(host, continuation.runId)).toBe("spend-ceiling");
      expect(host.provider.requests).toHaveLength(3);
      expect(await reserved()).toBe(0);
    }
  }, 120_000);

  it("after the ceiling is lifted, Continue gives exactly one acceptance", async () => {
    const host = await realHost();
    await setSpendCeiling(host, { tokenBudget: 1 });
    reply(host, { "[fx:lifted]": [submitOutput({ label: "bug" }), text("Labelled it.")] });
    const { runId } = await startAgent(host, {
      name: "lifted",
      options: { brief: "[fx:lifted] Label the report.", output: LABEL_SCHEMA },
    });
    await vi.waitFor(() => expect(paused(host, runId)).toBe("spend-ceiling"), WAIT);
    expect(eventsNamed(host, runId, "launch-accepted")).toHaveLength(0);
    expect(host.provider.requests).toHaveLength(0);

    await clearSpendCeiling(host);
    const pausedAt = host.engine.store.readRun(runId)?.pause?.version ?? 0;
    const sendContinue = (commandId: string) =>
      host.engine.driver.command({
        kind: "continue",
        runId,
        commandId,
        principal: PERSON,
        pausedAt,
      });
    expect(sendContinue("continue-lifted").status).toBe("done");
    // The same command repeated, and another one against a pause that is gone, add nothing.
    expect(sendContinue("continue-lifted")).toMatchObject({ status: "done", repeated: true });
    expect(sendContinue("continue-lifted-again")).toMatchObject({ status: "refused" });
    await host.settle(runId);
    await settled(host, runId);

    expect(eventsNamed(host, runId, "launch-accepted")).toHaveLength(1);
    expect(host.engine.host.work.turnsOnThread(threadOf(host, runId))).toHaveLength(1);
    expect(host.provider.requests).toHaveLength(2);
    expect(settledPayload(host, runId)).toMatchObject({ outcome: "done", reply: "Labelled it." });
    expect((await spendReading(host)).projectRemaining).toBeUndefined();
  }, 60_000);

  it("a real folder turn the host runs as itself calls octant_submit_output and gets its answer while a claim holds its expectation, and does not list it otherwise", async () => {
    const host = await realHost();
    reply(host, {
      "[fx:person]": [text("Side reply.")],
      "[fx:schema]": [submitOutput({ label: "bug" }), text("Labelled it.")],
      "[fx:plain]": [text("Plain reply.")],
    });
    const withSchema = await startAgent(host, {
      name: "schema",
      options: { brief: "[fx:schema] Label the report.", output: LABEL_SCHEMA },
    });
    await settled(host, withSchema.runId);
    const [offered] = host.provider.requests;
    expect(offered?.tools).toContain("octant_submit_output");
    expect(
      JSON.parse(
        offered === undefined ? "null" : (host.provider.requests[1]?.toolResults[0] ?? "null"),
      ),
    ).toMatchObject({
      status: "accepted",
      output: { label: "bug" },
    });

    // A step with no schema holds no expectation: the turn is not offered the tool.
    const before = host.provider.requests.length;
    const plain = await startAgent(host, {
      name: "plain",
      options: { brief: "[fx:plain] Say hello." },
    });
    await settled(host, plain.runId);
    const plainRequests = host.provider.requests.slice(before);
    expect(plainRequests).toHaveLength(1);
    expect(plainRequests[0]?.tools).not.toContain("octant_submit_output");

    // Once the claim is released, a turn on the schema step's thread is no longer offered it.
    const later = host.provider.requests.length;
    const personTurn = await startPersonTurn(
      host,
      threadOf(host, withSchema.runId),
      "[fx:person] Hello again.",
    );
    await vi.waitFor(() => expect(host.turn(personTurn)?.status).toBe("completed"), WAIT);
    const afterRelease = host.provider.requests.slice(later);
    expect(afterRelease).toHaveLength(1);
    expect(afterRelease[0]?.tools).not.toContain("octant_submit_output");
    expect(host.provider.errors).toEqual([]);
  }, 60_000);
});

describe("workflow agent steps through the real Code runtime", () => {
  it("a real checkout turn the host runs as itself submits output with no window open", async () => {
    const host = await RealWorkflowHost.create();
    hosts.push(host);
    host.codeProject = true;
    await host.start();
    host.provider.respond = submitThenReply({ label: "bug" }, "Labelled it a bug.");
    const runId = await host.startRun(host.enable("code", "auto", PERSON, host.checkoutProjectId));
    host
      .script(runId)
      .agent("code", { brief: "[fx:code] Label the report.", output: LABEL_SCHEMA });
    await settled(host, runId);

    expect(host.provider.errors).toEqual([]);
    const [claim] = claimsOf(host, runId);
    expect(claim?.identity.mode).toBe("code");
    expect(claim?.output?.value).toEqual({ label: "bug" });
    expect(settledPayload(host, runId)).toMatchObject({
      outcome: "done",
      reply: "Labelled it a bug.",
    });
    // The output port was bound to the claim's own operation: the tool was offered and answered.
    const marked = host.provider.requestsMarked("[fx:code]");
    expect(marked.map((request) => request.toolResults.length)).toEqual([0, 1]);
    expect(marked[0]?.tools).toContain("octant_submit_output");
    expect(JSON.parse(marked[1]?.toolResults[0] ?? "null")).toMatchObject({ status: "accepted" });
    // The thread is a checkout thread of the checkout Project, and the turn ran on it.
    const threadId = threadOf(host, runId);
    expect(String(host.engine.host.code?.readThread(threadId)?.projectId)).toBe(
      host.checkoutProjectId,
    );
    const operationId = claim?.identity.mode === "code" ? claim.identity.operationId : "";
    expect(host.engine.host.code?.providerTurnsOnThread(threadId)).toEqual([operationId]);
  }, 60_000);
});
