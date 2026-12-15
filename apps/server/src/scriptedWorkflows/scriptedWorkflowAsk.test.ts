import { afterEach, describe, expect, it } from "vitest";
import type { ScriptedWorkflowRunEvent } from "@octant/contracts/scripted-workflows";
import { ScriptedTestHarness } from "./scriptedTestScript.test-support";
import { scriptedWorkflowReceiptId } from "./scriptedWorkflowEventStore";
import { scriptedWorkflowQuestionRequestId } from "./scriptedWorkflowWait";

/*
 * Questions: a step that waits on the person's choice. The fakes prove the
 * state machine (the deadline rule, the receipts, the switch); the real host's
 * authority rows live in the authority and routes tests.
 */

const MINUTE = 60_000;
const PERSON = { kind: "local-user" } as const;
const QUESTION = {
  title: "Open a pull request?",
  choices: ["Open", { value: "Hold", requireReason: true }],
  timeout: "10 minutes",
};

const harnesses: ScriptedTestHarness[] = [];
afterEach(() => {
  for (const h of harnesses.splice(0)) h.close();
});

function harness(): ScriptedTestHarness {
  const h = new ScriptedTestHarness();
  harnesses.push(h);
  return h;
}

function settledOf(h: ScriptedTestHarness, runId: string) {
  return h.store.projection
    .runEvents(runId)
    .filter(
      (event): event is Extract<ScriptedWorkflowRunEvent, { readonly name: "step-settled" }> =>
        event.name === "step-settled",
    );
}

/** A run with one question open; `name` keeps each run on its own workflow. */
async function askingRun(h: ScriptedTestHarness, name: string, question = QUESTION) {
  const runId = await h.start(h.enable(name), `start-${name}`);
  const script = h.script(runId);
  expect(script.ask("ship", question)).toMatchObject({ type: "open", seq: 1 });
  await h.settle(runId);
  return { runId, script, requestId: scriptedWorkflowQuestionRequestId(runId, 1, 1) };
}

function answer(
  h: ScriptedTestHarness,
  asked: { readonly runId: string; readonly requestId: string },
  commandId: string,
  choice = "Open",
  reason?: string,
) {
  return h.driver.command({
    kind: "answer",
    runId: asked.runId,
    requestId: asked.requestId,
    attempt: 1,
    choice,
    ...(reason === undefined ? {} : { reason }),
    commandId,
    principal: PERSON,
  });
}

function withdraw(
  h: ScriptedTestHarness,
  asked: { readonly runId: string; readonly requestId: string },
  commandId: string,
) {
  return h.driver.command({
    kind: "withdraw",
    runId: asked.runId,
    requestId: asked.requestId,
    attempt: 1,
    commandId,
    principal: PERSON,
  });
}

const receiptOf = (h: ScriptedTestHarness, commandId: string) =>
  h.store.projection.receipt(scriptedWorkflowReceiptId("command", commandId));

describe("a question", () => {
  it("an answer at the deadline is accepted and one after it is refused, also while the run is Suspended, with no receipt", async () => {
    const h = harness();
    const onTime = await askingRun(h, "on-time");
    const late = await askingRun(h, "late");
    h.policy.on = false;

    h.clock.advance(10 * MINUTE);
    expect(answer(h, onTime, "answer-on-time")).toMatchObject({ status: "done", repeated: false });
    h.clock.advance(1);
    expect(answer(h, late, "answer-late")).toEqual({ status: "refused", reason: "not-open" });

    expect(settledOf(h, onTime.runId)[0]?.payload).toMatchObject({
      outcome: "done",
      closedBy: "answer",
      answer: { requestId: onTime.requestId, choice: "Open", by: PERSON },
    });
    expect(receiptOf(h, "answer-on-time")).toBeDefined();
    expect(settledOf(h, late.runId)).toEqual([]);
    expect(receiptOf(h, "answer-late")).toBeUndefined();
  });

  it("a withdrawal retried after a lost answer returns its first outcome, not not-open", async () => {
    const h = harness();
    const asked = await askingRun(h, "withdrawn");

    const first = withdraw(h, asked, "withdraw-1");
    expect(first).toMatchObject({ status: "done", repeated: false });
    expect(withdraw(h, asked, "withdraw-1")).toEqual({ ...first, repeated: true });
    h.restart();
    await h.driver.recoverAll();
    expect(withdraw(h, asked, "withdraw-1")).toEqual({ ...first, repeated: true });
    // Another command id meets a question that is no longer open.
    expect(withdraw(h, asked, "withdraw-2")).toEqual({ status: "refused", reason: "not-open" });
    expect(settledOf(h, asked.runId)).toHaveLength(1);
  });

  it("a withdrawal and a timeout are told apart", async () => {
    const h = harness();
    const withdrawn = await askingRun(h, "withdrawn");
    const expired = await askingRun(h, "expired");

    withdraw(h, withdrawn, "withdraw-1");
    h.clock.advance(10 * MINUTE + 1);
    await h.driver.recover(expired.runId);
    await h.driver.idle();

    const closed = settledOf(h, withdrawn.runId)[0]?.payload;
    expect(closed).toMatchObject({ outcome: "done", closedBy: "withdraw" });
    expect(closed?.answer).toBeUndefined();
    expect(settledOf(h, expired.runId)[0]?.payload).toMatchObject({
      outcome: "timed-out",
      closedBy: "deadline",
    });
    // Neither is a failure: the script reads null, and the run is not paused.
    expect(h.run(expired.runId).pause).toBeUndefined();
    expect(h.script(expired.runId).ask("ship", QUESTION)).toMatchObject({
      type: "recorded",
      result: null,
    });
    expect(h.script(withdrawn.runId).ask("ship", QUESTION)).toMatchObject({
      type: "recorded",
      result: null,
    });
  });

  it("answers journal while Workflows is off", async () => {
    const h = harness();
    const asked = await askingRun(h, "while-off");
    h.policy.on = false;

    expect(answer(h, asked, "answer-1", "Open")).toMatchObject({ status: "done" });
    await h.settle(asked.runId);
    expect(settledOf(h, asked.runId)).toHaveLength(1);
    // Nothing runs until the switch is on again, and then the script reads the answer.
    expect(h.host.activations.current(asked.runId)).toBeUndefined();
    h.policy.on = true;
    await h.settle(asked.runId);
    expect(h.script(asked.runId).ask("ship", QUESTION)).toMatchObject({
      type: "recorded",
      result: { choice: "Open" },
    });
  });

  it("a question deadline that passed while off settles at switch-on before a later answer", async () => {
    const h = harness();
    const asked = await askingRun(h, "passed-while-off");
    h.policy.on = false;
    h.clock.advance(10 * MINUTE + 1);
    await h.driver.recover(asked.runId);
    expect(settledOf(h, asked.runId)).toEqual([]);

    h.policy.on = true;
    h.restart();
    await h.driver.recoverAll();
    await h.driver.idle();
    expect(h.names(asked.runId).at(-1)).toBe("step-settled");
    expect(answer(h, asked, "answer-late")).toEqual({ status: "refused", reason: "not-open" });
    expect(settledOf(h, asked.runId)).toHaveLength(1);
    expect(settledOf(h, asked.runId)[0]?.payload).toMatchObject({ closedBy: "deadline" });
  });

  it("lists an open question again before its deadline after a restart", async () => {
    const h = harness();
    const asked = await askingRun(h, "restarted");
    const before = h.names(asked.runId);

    h.restart();
    await h.driver.recoverAll();
    await h.driver.idle();

    expect(h.names(asked.runId)).toEqual(before);
    expect(await h.driver.recover(asked.runId)).toMatchObject({
      waiting: ["timer"],
      wakeAt: new Date(Date.parse(h.clock.in(10 * MINUTE)) + 1).toISOString(),
    });
    expect(answer(h, asked, "answer-1")).toMatchObject({ status: "done" });
  });

  it("refuses an unknown choice and a missing required reason, and leaves no receipt", async () => {
    const h = harness();
    const asked = await askingRun(h, "invalid");

    expect(answer(h, asked, "bad-choice", "Maybe")).toEqual({
      status: "refused",
      reason: "invalid-answer",
    });
    expect(answer(h, asked, "no-reason", "Hold")).toEqual({
      status: "refused",
      reason: "invalid-answer",
    });
    expect(receiptOf(h, "bad-choice")).toBeUndefined();
    expect(receiptOf(h, "no-reason")).toBeUndefined();
    expect(answer(h, asked, "with-reason", "Hold", "Not today.")).toMatchObject({
      status: "done",
    });
    expect(settledOf(h, asked.runId)[0]?.payload.answer).toMatchObject({
      choice: "Hold",
      reason: "Not today.",
    });
  });

  it("refuses an answer to another question or attempt, and the same id for another choice", async () => {
    const h = harness();
    const asked = await askingRun(h, "bound");

    expect(
      h.driver.command({
        kind: "answer",
        runId: asked.runId,
        requestId: scriptedWorkflowQuestionRequestId(asked.runId, 2, 1),
        attempt: 1,
        choice: "Open",
        commandId: "other-question",
        principal: PERSON,
      }),
    ).toEqual({ status: "refused", reason: "not-open" });
    expect(
      h.driver.command({
        kind: "answer",
        runId: asked.runId,
        requestId: asked.requestId,
        attempt: 2,
        choice: "Open",
        commandId: "other-attempt",
        principal: PERSON,
      }),
    ).toEqual({ status: "refused", reason: "not-open" });
    expect(answer(h, asked, "one-id", "Open")).toMatchObject({ status: "done" });
    expect(answer(h, asked, "one-id", "Hold", "x")).toEqual({
      status: "refused",
      reason: "command-id-reused",
    });
  });

  it("is closed as cancelled by a Cancel", async () => {
    const h = harness();
    const asked = await askingRun(h, "cancelled");

    h.driver.command({
      kind: "cancel",
      runId: asked.runId,
      commandId: "cancel-1",
      principal: PERSON,
    });
    await h.settle(asked.runId);

    expect(settledOf(h, asked.runId)[0]?.payload).toMatchObject({ outcome: "cancelled" });
    expect(h.run(asked.runId).ended?.payload.outcome).toBe("cancelled");
    expect(answer(h, asked, "after-cancel")).toEqual({ status: "refused", reason: "not-open" });
  });

  it("fails the run when a script asks with the try form or an invalid question", async () => {
    const h = harness();
    const tried = await h.start(h.enable("tried"), "start-tried");
    h.script(tried).ask("ship", QUESTION, "try");
    const invalid = await h.start(h.enable("invalid-question"), "start-invalid");
    h.script(invalid).ask("ship", { title: "Pick", choices: ["A", "A"] });
    await h.settle(tried);
    await h.settle(invalid);

    for (const runId of [tried, invalid]) {
      expect(h.run(runId).cancel?.payload).toMatchObject({
        cause: "run-failed",
        failure: { kind: "invalid-arguments" },
      });
      expect(h.run(runId).steps).toEqual([]);
    }
  });
});
