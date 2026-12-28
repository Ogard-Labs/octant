import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  GlobalSequence,
  decodeSpendCeilingCommandResult,
  decodeSpendCeilingSnapshot,
  type SpendCeilingSnapshot,
} from "@octant/contracts";
import type { ScriptedWorkflowLevel } from "@octant/contracts/scripted-workflows";
import {
  permissionModeOf,
  permissionModeOfFolderThreadAccess,
  threadAccessOf,
  folderThreadAccessOfPermissionMode,
} from "@octant/domain/guardrail-policy";
import type { ScriptedWorkflowFoldedClaim } from "@octant/domain/scripted-workflow-policy";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  crashAfterLaunchRefused,
  recordCodeStartAnswers,
} from "./scriptedWorkflowCodeCriteria.test-support";
import {
  openCheckoutThreadInWindow,
  sendPersonTurn,
} from "./scriptedWorkflowCheckoutThreadRestart.test-support";
import { scriptedWorkflowThreadLinkId } from "./scriptedWorkflowEventStore";
import {
  heldReply,
  RealWorkflowHost,
  submitOutput,
  type FixtureReply,
} from "./scriptedWorkflowRealHost.test-support";

/*
 * An agent step on a checkout Project, through the real Code runtime and the
 * fixture provider: the thread it runs on, the level it runs at, when it
 * settles and what it returns, how it waits for a busy thread, and the spend
 * ceiling's refusal of its first, correction and continuation turns. Every claim is
 * read back from the workflow's journal, Code's own records and the
 * provider's log, which lives outside the host.
 */

const hosts: RealWorkflowHost[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const host of hosts.splice(0)) await host.close();
});

const PERSON = { kind: "local-user" } as const;
const WAIT = { timeout: 20_000, interval: 50 } as const;

const LABEL_SCHEMA = {
  type: "object",
  properties: { label: { type: "string" } },
  required: ["label"],
  additionalProperties: false,
};

async function codeHost(setUp?: (host: RealWorkflowHost) => void): Promise<RealWorkflowHost> {
  const host = await RealWorkflowHost.create();
  hosts.push(host);
  host.codeProject = true;
  setUp?.(host);
  await host.start();
  return host;
}

const text = (reply: string): FixtureReply => ({ kind: "text", text: reply });
const writeFile = (path: string): FixtureReply => ({
  kind: "tool",
  name: "write",
  arguments: { path, content: "written by the step" },
});

/**
 * The provider's replies, in order, for the requests whose conversation
 * carries `marker`; once every matching queue is spent it answers plainly.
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

/** Enables a workflow named `name` on the checkout Project at `level` and starts a run of it. */
async function startCodeRun(
  host: RealWorkflowHost,
  name: string,
  level: ScriptedWorkflowLevel,
  options: Readonly<Record<string, unknown>>,
): Promise<string> {
  const runId = await host.startRun(host.enable(name, level, PERSON, host.checkoutProjectId));
  host.script(runId).agent(name, { ...options });
  return runId;
}

async function settled(host: RealWorkflowHost, runId: string, seq = 1): Promise<void> {
  await vi.waitFor(() => expect(settledPayload(host, runId, seq)).toBeDefined(), WAIT);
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

function operationOf(claim: ScriptedWorkflowFoldedClaim | undefined): string {
  if (claim?.identity.mode !== "code") throw new Error("the claim has no Code turn");
  return claim.identity.operationId;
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

function eventsNamed(host: RealWorkflowHost, runId: string, name: string) {
  return host.engine.store.projection.runEvents(runId).filter((event) => event.name === name);
}

function record(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null
    ? Object.fromEntries(Object.entries(value))
    : {};
}

function code(host: RealWorkflowHost) {
  const receiver = host.engine.host.code;
  if (receiver === undefined) throw new Error("The host has no Code.");
  return receiver;
}

/** The approvals the harness left to the person, oldest first. */
function approvalsAsked(host: RealWorkflowHost): ReadonlyArray<string> {
  return host.engine.host.journal
    .replay({ afterSequence: Schema.decodeUnknownSync(GlobalSequence)(0), limit: 1_000 })
    .filter((event) => event.eventName === "native-harness-approval-asked@1")
    .map((event) => record(event.payload))
    .filter((approval) => approval["shield"] === undefined)
    .map((approval) => String(approval["id"]));
}

/** The person opens the step's thread in their window and approves the harness's ask there. */
async function approve(
  host: RealWorkflowHost,
  threadId: string,
  approvalId: string,
): Promise<void> {
  await openCheckoutThreadInWindow(host, threadId);
  const answered = record(
    await host.boot.json(`/api/native-harness/sessions/${threadId}/approvals`, "POST", {
      approvalId,
      decision: "approve",
    }),
  );
  expect(answered["kind"]).toBe("approval-decided");
}

/** Whether the person's window shows the thread anywhere in its workspace. */
async function windowShows(host: RealWorkflowHost, threadId: string): Promise<boolean> {
  return JSON.stringify(await host.boot.json("/api/shell/bootstrap", "POST")).includes(threadId);
}

/** The actors of every record of one aggregate, as the journal stored them. */
function actorsOf(host: RealWorkflowHost, aggregateType: string, aggregateId: string) {
  return host.engine.host.journal
    .replayAggregate({ aggregateType, aggregateId, afterVersion: 0, limit: 1_000 })
    .map((envelope) => envelope.actor.kind);
}

/** Whether any of the Code repository's worktrees holds `file`. */
async function writtenInAWorktree(host: RealWorkflowHost, file: string): Promise<boolean> {
  return (await host.codeWorktrees()).some((folder) => existsSync(join(folder, file)));
}

/** The end Code recorded last for an operation, as its own read reports it. */
function lastCodeEnd(host: RealWorkflowHost, operationId: string) {
  const read = code(host).observeOperation(operationId);
  if (read.status !== "read") throw new Error("The operation could not be read.");
  return [...read.records]
    .reverse()
    .find((entry) => entry.kind === "result" || entry.kind === "state");
}

// The spend ceiling is the person's, set on the checkout Project through the host's route as a window does.
async function spendReading(host: RealWorkflowHost): Promise<SpendCeilingSnapshot> {
  return decodeSpendCeilingSnapshot(
    await host.boot.json(`/api/spend-ceilings?projectId=${host.checkoutProjectId}`, "GET"),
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
      scope: { kind: "project", projectId: host.checkoutProjectId },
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
      scope: { kind: "project", projectId: host.checkoutProjectId },
      expectedVersion: current.version,
    }),
  );
  expect(result.kind).toBe("cleared");
}

async function reservedTokens(host: RealWorkflowHost): Promise<number> {
  return (await spendReading(host)).projectRemaining?.reservedTokens ?? 0;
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

/** A crash and the boot after it, once host start's workflow recovery has run. */
async function crash(host: RealWorkflowHost): Promise<void> {
  await host.restart();
  await host.boot.recovered;
  await host.engine.driver.idle();
}

describe("a Code agent step through the real Code runtime", () => {
  it("runs as an ordinary checkout thread in the host's own scope with no window open, at the run's level in the thread's stored policy and the turn's session configuration", async () => {
    const host = await codeHost();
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
      const runId = await startCodeRun(host, level, level, {
        brief: `[fx:${level}] Label and write the file.`,
        output: LABEL_SCHEMA,
      });
      const operationId = operationOf(
        await vi.waitFor(() => {
          const claim = claimsOf(host, runId)[0];
          expect(claim?.identity.mode).toBe("code");
          return claim;
        }, WAIT),
      );
      const threadId = await vi.waitFor(() => threadOf(host, runId), WAIT);
      if (level === "ask-first") {
        // The turn runs at the run's level: an edit waits for the person.
        await vi.waitFor(() => expect(approvalsAsked(host)).toHaveLength(asked + 1), WAIT);
        expect(await writtenInAWorktree(host, `${level}.txt`)).toBe(false);
        expect(await windowShows(host, threadId)).toBe(false);
        await approve(host, threadId, approvalsAsked(host).at(-1) ?? "");
      }
      await settled(host, runId);
      expect(settledPayload(host, runId), level).toMatchObject({
        outcome: "done",
        reply: `Wrote ${level}.`,
      });
      expect(await writtenInAWorktree(host, `${level}.txt`), level).toBe(true);
      // Auto and Full access leave the edit to no person.
      if (level !== "ask-first") {
        expect(approvalsAsked(host), level).toHaveLength(asked);
        expect(await windowShows(host, threadId), level).toBe(false);
      }

      // An ordinary checkout thread of the checkout Project, whose stored policy is the run's level.
      const thread = code(host).readThread(threadId);
      if (thread === undefined) throw new Error("the step's checkout thread is gone");
      const access = threadAccessOf(permissionModeOfFolderThreadAccess(level));
      expect(String(thread.projectId)).toBe(host.checkoutProjectId);
      expect(folderThreadAccessOfPermissionMode(permissionModeOf(thread)), level).toBe(level);
      expect(thread.executionPolicy, level).toBe(access.executionPolicy);
      expect(thread.autoApprove === true, level).toBe(access.autoApprove === true);
      // The turn's own start records the posture its provider session ran under.
      const started = host
        .codeOperationEvents(operationId)
        .find((event) => event["kind"] === "conversation-turn-started");
      expect(started?.["executionPolicy"], level).toBe(access.executionPolicy);
      expect(code(host).providerTurnsOnThread(threadId)).toEqual([operationId]);
      // The host made the thread and ran the turn as itself.
      expect(new Set(actorsOf(host, "thread.checkout", threadId)), level).toEqual(
        new Set(["system"]),
      );
      expect(new Set(actorsOf(host, "code-operation", operationId)), level).toEqual(
        new Set(["system"]),
      );
    }
    expect(host.provider.errors).toEqual([]);
  }, 120_000);

  it("settles only after its turn has ended, with the accepted value, the final reply and a thread ref, also when the turn waits for the person between its output and its reply", async () => {
    const host = await codeHost();
    reply(host, {
      "[fx:waits]": [submitOutput({ label: "bug" }), writeFile("notes.txt"), text("Noted it.")],
      "[fx:plain]": [text("The report is a duplicate.")],
    });
    const options = { brief: "[fx:waits] Label it, then write notes.", output: LABEL_SCHEMA };
    const runId = await startCodeRun(host, "waits", "ask-first", options);
    await vi.waitFor(() => expect(approvalsAsked(host)).toHaveLength(1), WAIT);
    await vi.waitFor(() => expect(host.names(runId)).toContain("output-accepted"), WAIT);
    const operationId = operationOf(claimsOf(host, runId)[0]);
    const threadId = threadOf(host, runId);

    // The output is in, but the turn is not over: the step stays open.
    await new Promise((resolve) => setTimeout(resolve, 500));
    await host.settle(runId);
    expect(lastCodeEnd(host, operationId)?.state).not.toBe("completed");
    expect(host.names(runId)).not.toContain("turn-ended");
    expect(host.names(runId)).not.toContain("step-settled");

    await approve(host, threadId, approvalsAsked(host)[0] ?? "");
    await settled(host, runId);
    const names = host.names(runId);
    expect(names.indexOf("turn-ended")).toBeLessThan(names.indexOf("step-settled"));
    expect(lastCodeEnd(host, operationId)?.state).toBe("completed");
    expect(settledPayload(host, runId)).toMatchObject({ outcome: "done", reply: "Noted it." });
    expect(claimsOf(host, runId).map((claim) => claim.output?.value)).toEqual([{ label: "bug" }]);
    // The script reads the accepted value, the final reply and a ref to the step's checkout thread.
    await host.settle(runId);
    expect(host.script(runId).agent("waits", options)).toMatchObject({
      type: "recorded",
      result: {
        value: { label: "bug" },
        reply: "Noted it.",
        thread: { octantWorkflowThread: `${runId}:1:1` },
      },
    });
    expect(String(code(host).readThread(threadId)?.projectId)).toBe(host.checkoutProjectId);

    // Without a schema, the step returns its reply as its value.
    const plainOptions = { brief: "[fx:plain] Say what the report is.", corrections: 3 };
    const plain = await startCodeRun(host, "plain", "auto", plainOptions);
    await settled(host, plain);
    await host.settle(plain);
    expect(host.script(plain).agent("plain", plainOptions)).toMatchObject({
      type: "recorded",
      result: {
        value: "The report is a duplicate.",
        reply: "The report is a duplicate.",
        thread: { octantWorkflowThread: `${plain}:1:1` },
      },
    });
    expect(claimsOf(host, plain)).toHaveLength(1);
    expect(host.provider.requestsMarked("[fx:plain]")[0]?.tools).not.toContain(
      "octant_submit_output",
    );
    expect(host.provider.errors).toEqual([]);
  }, 90_000);

  it("waits for a busy continued thread rather than interleaving with its turn", async () => {
    const host = await codeHost();
    const held = heldReply();
    reply(host, {
      "[fx:second]": [text("Second done.")],
      "[fx:person]": [held.reply],
      "[fx:first]": [text("First done.")],
    });
    const firstOptions = { brief: "[fx:first] Start the notes." };
    const runId = await startCodeRun(host, "first", "auto", firstOptions);
    await settled(host, runId);
    const threadId = threadOf(host, runId);
    const first = operationOf(claimsOf(host, runId)[0]);

    // The person is mid-turn on the thread when the next step continues it.
    const person = await sendPersonTurn(host, threadId, "[fx:person] Look at this.");
    await vi.waitFor(
      () => expect(host.provider.requestsMarked("[fx:person]")).toHaveLength(1),
      WAIT,
    );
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
    expect(host.provider.requestsMarked("[fx:second]")).toHaveLength(0);
    expect(settledPayload(host, runId, 2)).toBeUndefined();
    expect(code(host).providerTurnsOnThread(threadId)).toEqual([first, person]);

    held.release(text("Person done."));
    await vi.waitFor(() => expect(lastCodeEnd(host, person)?.state).toBe("completed"), WAIT);
    // The run's timer would call this again at the retry delay.
    await vi.waitFor(async () => {
      await host.settle(runId);
      expect(settledPayload(host, runId, 2)).toMatchObject({
        outcome: "done",
        reply: "Second done.",
      });
    }, WAIT);
    const second = operationOf(claimsOf(host, runId, 2).at(-1));
    expect(code(host).providerTurnsOnThread(threadId)).toEqual([first, person, second]);
    // The step's one request came after the person's turn had its answer.
    const [personRequest] = host.provider.requestsMarked("[fx:person]");
    const secondRequests = host.provider.requestsMarked("[fx:second]");
    expect(secondRequests).toHaveLength(1);
    expect(secondRequests[0]?.ordinal ?? 0).toBeGreaterThan(personRequest?.ordinal ?? Infinity);
    expect(host.provider.errors).toEqual([]);
  }, 90_000);
});

describe("the spend ceiling on a Code agent step's turns", () => {
  const levels = ["ask-first", "auto-accept-edits", "auto", "full-access"] as const;

  it.each(levels)(
    "refuses the first turn, the correction and the continuation at %s, journaled as spend-ceiling before Code answers, and still paused after a crash with the ceiling lifted, with zero provider requests and no reservation",
    async (level) => {
      let runId = "";
      let answers: ReturnType<typeof recordCodeStartAnswers> = [];
      const host = await codeHost((setUp) => {
        answers = recordCodeStartAnswers(setUp, () => runId);
      });
      const refusals = (id: string) =>
        eventsNamed(host, id, "launch-refused").map((event) => record(event.payload));
      /** What the run's journal held when Code answered the claim's start. */
      const atAnswer = async (operationId: string) =>
        await vi.waitFor(() => {
          const answer = answers.find((candidate) => candidate.operationId === operationId);
          expect(answer).toBeDefined();
          return answer?.runEvents ?? [];
        }, WAIT);

      // A first turn, past a ceiling no turn fits under.
      await setSpendCeiling(host, { tokenBudget: 1 });
      const firstMarker = `[fx:first-${level}]`;
      let died = crashAfterLaunchRefused();
      runId = await startCodeRun(host, `first-${level}`, level, {
        brief: `${firstMarker} Label the report.`,
      });
      await died;
      const first = runId;
      const firstOperation = operationOf(claimsOf(host, first)[0]);
      expect(refusals(first)).toEqual([
        expect.objectContaining({ cause: "spend-ceiling", slot: "first" }),
      ]);
      expect(await atAnswer(firstOperation)).toContain("launch-refused");
      expect(host.provider.requests).toHaveLength(0);
      expect(await reservedTokens(host)).toBe(0);

      // The person lifts the ceiling before the next boot; the journaled refusal still decides the claim.
      await clearSpendCeiling(host);
      await crash(host);
      await host.settle(first);
      await vi.waitFor(() => expect(paused(host, first)).toBe("spend-ceiling"), WAIT);
      expect(refusals(first)).toHaveLength(1);
      expect(claimsOf(host, first)).toHaveLength(1);
      expect(claimsOf(host, first)[0]?.unsent).toMatchObject({ reason: "spend-ceiling" });
      expect(eventsNamed(host, first, "launch-accepted")).toHaveLength(0);
      expect(host.codeOperationRecords(firstOperation)).not.toContain("operation-result");
      expect(host.provider.requestsMarked(firstMarker)).toHaveLength(0);
      expect(host.provider.requests).toHaveLength(0);
      expect(await reservedTokens(host)).toBe(0);

      // A correction, once the one turn the ceiling allows has been used.
      await setSpendCeiling(host, { turnBudget: 1 });
      const correctionMarker = `[fx:correction-${level}]`;
      reply(host, { [correctionMarker]: [submitOutput({ label: 5 }), text("Done.")] });
      died = crashAfterLaunchRefused();
      runId = await startCodeRun(host, `correction-${level}`, level, {
        brief: `${correctionMarker} Label the report.`,
        output: LABEL_SCHEMA,
        corrections: 1,
      });
      await died;
      const correction = runId;
      expect(claimsOf(host, correction).map((claim) => claim.slot)).toEqual([
        "first",
        "correction-1",
      ]);
      const correctionOperation = operationOf(claimsOf(host, correction)[1]);
      expect(refusals(correction)).toEqual([
        expect.objectContaining({ cause: "spend-ceiling", slot: "correction-1" }),
      ]);
      expect(await atAnswer(correctionOperation)).toContain("launch-refused");
      expect(host.provider.requestsMarked(correctionMarker)).toHaveLength(2);
      expect(host.provider.requests).toHaveLength(2);
      expect(await reservedTokens(host)).toBe(0);

      // The person lifts the ceiling before the next boot; the journaled refusal still decides the claim.
      await clearSpendCeiling(host);
      await crash(host);
      await host.settle(correction);
      await vi.waitFor(() => expect(paused(host, correction)).toBe("spend-ceiling"), WAIT);
      expect(refusals(correction)).toHaveLength(1);
      expect(claimsOf(host, correction)).toHaveLength(2);
      expect(claimsOf(host, correction)[1]?.unsent).toMatchObject({ reason: "spend-ceiling" });
      expect(host.codeOperationRecords(correctionOperation)).not.toContain("operation-result");
      expect(host.provider.requests).toHaveLength(2);
      expect(await reservedTokens(host)).toBe(0);

      // A continuation, after a restart cut the turn off and the ceiling was set again.
      const continuationMarker = `[fx:continuation-${level}]`;
      const open = heldReply();
      reply(host, { [continuationMarker]: [open.reply] });
      runId = await startCodeRun(host, `continuation-${level}`, level, {
        brief: `${continuationMarker} Label the report.`,
      });
      const continuation = runId;
      await vi.waitFor(() => expect(host.provider.requests).toHaveLength(3), WAIT);
      await crash(host);
      await vi.waitFor(() => expect(paused(host, continuation)).toBe("cut-off"), WAIT);
      await setSpendCeiling(host, { tokenBudget: 1 });
      died = crashAfterLaunchRefused();
      expect(continueRun(host, continuation, `continue-${level}`).status).toBe("done");
      void host.settle(continuation).catch(() => undefined);
      await died;
      const own = claimsOf(host, continuation).at(-1);
      expect(own?.slot).toBe("continuation-1");
      const continuationOperation = operationOf(own);
      expect(refusals(continuation)).toEqual([
        expect.objectContaining({ cause: "spend-ceiling", slot: "continuation-1" }),
      ]);
      expect(await atAnswer(continuationOperation)).toContain("launch-refused");
      expect(host.provider.requests).toHaveLength(3);
      expect(await reservedTokens(host)).toBe(0);

      await clearSpendCeiling(host);
      await crash(host);
      await host.settle(continuation);
      await vi.waitFor(() => expect(paused(host, continuation)).toBe("spend-ceiling"), WAIT);
      expect(refusals(continuation)).toHaveLength(1);
      expect(claimsOf(host, continuation).at(-1)?.unsent).toMatchObject({
        reason: "spend-ceiling",
      });
      expect(host.codeOperationRecords(continuationOperation)).not.toContain("operation-result");
      expect(host.provider.requestsMarked(continuationMarker)).toHaveLength(1);
      expect(host.provider.requests).toHaveLength(3);
      expect(await reservedTokens(host)).toBe(0);
      // The first turn's and the correction's runs stayed paused across every boot and sent nothing.
      expect(paused(host, first)).toBe("spend-ceiling");
      expect(paused(host, correction)).toBe("spend-ceiling");
      expect(host.provider.errors).toEqual([]);
    },
    180_000,
  );

  it("after the ceiling is lifted, Continue gives exactly one Code acceptance, one provider turn on the thread and one settlement", async () => {
    const host = await codeHost();
    await setSpendCeiling(host, { tokenBudget: 1 });
    reply(host, { "[fx:lifted]": [submitOutput({ label: "bug" }), text("Labelled it.")] });
    const runId = await startCodeRun(host, "lifted", "auto", {
      brief: "[fx:lifted] Label the report.",
      output: LABEL_SCHEMA,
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
    const accepted = claimsOf(host, runId).filter(
      (claim) => claim.identity.mode === "code" && claim.unsent === undefined,
    );
    expect(accepted).toHaveLength(1);
    expect(code(host).providerTurnsOnThread(threadOf(host, runId))).toEqual([
      operationOf(accepted[0]),
    ]);
    expect(host.provider.requestsMarked("[fx:lifted]")).toHaveLength(2);
    expect(host.provider.requests).toHaveLength(2);
    expect(settledPayload(host, runId)).toMatchObject({ outcome: "done", reply: "Labelled it." });
    expect(await reservedTokens(host)).toBe(0);
    expect(host.provider.errors).toEqual([]);
  }, 90_000);
});
