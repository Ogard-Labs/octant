import { describe, expect, it } from "vitest";
import type { CodeThreadId, ProjectId, UtcTimestamp } from "@octant/contracts";
import {
  decodePlaybookStep,
  type Playbook,
  type PlaybookId,
  type PlaybookRevisionId,
  type PlaybookRun,
  type PlaybookRunId,
  type PlaybookStep,
  DEFAULT_PLAYBOOK_LIMITS,
} from "@octant/contracts/playbook";
import {
  applyPlaybookCommand,
  applyPlaybookRunCommand,
  reducePlaybookRun,
  type PlaybookRunCommand,
} from "./playbookPolicy";

const at = (minute: number) =>
  `2026-12-09T10:${String(minute).padStart(2, "0")}:00.000Z` as UtcTimestamp;
const projectId = "7b000000-0000-4000-8000-000000000001" as ProjectId;
const threadId = "7b000000-0000-4000-8000-000000000002" as CodeThreadId;
const playbookId = "7b000000-0000-4000-8000-000000000003" as PlaybookId;
const revisionId = "7b000000-0000-4000-8000-000000000004" as PlaybookRevisionId;
const runOne = "7b000000-0000-4000-8000-000000000005" as PlaybookRunId;
const runTwo = "7b000000-0000-4000-8000-000000000006" as PlaybookRunId;

const work = (title: string, extra: Partial<PlaybookStep> = {}): PlaybookStep => ({
  title,
  instructions: `Do ${title}.`,
  kind: "work",
  ...extra,
});

const steps: ReadonlyArray<PlaybookStep> = [
  work("Survey", {
    resultSchema: {
      type: "object",
      required: ["files", "risk"],
      properties: {
        files: { type: "array", items: { type: "string" } },
        risk: { enum: ["low", "high"] },
      },
      additionalProperties: false,
    },
  }),
  {
    title: "Go ahead?",
    instructions: "Ask whether to change the files the survey found.",
    kind: "ask",
    question: { choices: ["Yes", "No"], timeoutSeconds: 600 },
    after: [1],
  },
  work("Change", { after: [2] }),
];

function save(
  existing: ReadonlyArray<Playbook>,
  stepList: ReadonlyArray<PlaybookStep>,
  limits = DEFAULT_PLAYBOOK_LIMITS,
  name = "Survey and change",
) {
  return applyPlaybookCommand(
    existing,
    {
      kind: "save",
      projectId,
      newPlaybookId: playbookId,
      revisionId,
      name,
      steps: stepList,
      savedBy: "agent",
      replace: false,
      at: at(0),
    },
    limits,
  );
}

function savedPlaybook(): Playbook {
  const outcome = save([], steps);
  if (outcome.status !== "saved") throw new Error(`save refused: ${JSON.stringify(outcome)}`);
  return outcome.playbook;
}

function apply(run: PlaybookRun | undefined, command: PlaybookRunCommand) {
  const outcome = applyPlaybookRunCommand(run, command, DEFAULT_PLAYBOOK_LIMITS);
  if (outcome.status !== "accepted") return { run, outcome };
  let next = run;
  for (const event of outcome.events) next = reducePlaybookRun(next, event);
  return { run: next, outcome };
}

function startedRun(id: PlaybookRunId = runOne): PlaybookRun {
  const { run } = apply(undefined, {
    kind: "start",
    playbookRunId: id,
    threadId,
    playbook: savedPlaybook(),
    at: at(1),
  });
  if (run === undefined) throw new Error("run did not start");
  return run;
}

describe("playbooks", () => {
  it("refuses a playbook with more steps than the person's setting allows, and accepts it once the setting is raised", () => {
    const limits = { ...DEFAULT_PLAYBOOK_LIMITS, stepsPerPlaybook: 2 };
    const refused = save([], steps, limits);
    expect(refused).toMatchObject({ status: "refused", reason: "too-many-steps" });

    const raised = save([], steps, { ...limits, stepsPerPlaybook: 3 });
    expect(raised.status).toBe("saved");
  });

  it("refuses a playbook over the person's per-Project limit, and a name already taken unless it replaces it", () => {
    const first = savedPlaybook();
    const other = save(
      [first],
      steps,
      { ...DEFAULT_PLAYBOOK_LIMITS, playbooksPerProject: 1 },
      "Other",
    );
    expect(other).toMatchObject({ status: "refused", reason: "too-many-playbooks" });
    expect(save([first], steps)).toMatchObject({ status: "refused", reason: "name-taken" });

    const replaced = applyPlaybookCommand(
      [first],
      {
        kind: "save",
        projectId,
        newPlaybookId: "7b000000-0000-4000-8000-0000000000ff" as PlaybookId,
        revisionId: "7b000000-0000-4000-8000-0000000000fe" as PlaybookRevisionId,
        name: first.name,
        steps: steps.slice(0, 1),
        savedBy: "agent",
        replace: true,
        at: at(2),
      },
      { ...DEFAULT_PLAYBOOK_LIMITS, playbooksPerProject: 1 },
    );
    expect(replaced).toMatchObject({ status: "saved", replaced: true, playbook: { id: first.id } });
  });

  it("refuses a step schema keyword the host cannot check, by name", () => {
    const outcome = save([], [work("Typed", { resultSchema: { type: "string", pattern: "^a" } })]);
    expect(outcome).toMatchObject({
      status: "refused",
      reason: "unsupported-schema-keywords",
      keywords: ["pattern"],
    });
  });

  it("refuses an ask timeout past a hundred years, whose deadline the journal could not hold", () => {
    expect(() =>
      decodePlaybookStep({
        title: "Ask",
        instructions: "Ask it.",
        kind: "ask",
        question: { choices: ["Yes"], timeoutSeconds: 1e13 },
      }),
    ).toThrow();
  });

  it("refuses a step that waits for itself or a later step, and an ask step with no question", () => {
    expect(save([], [work("Loop", { after: [1] })])).toMatchObject({ reason: "invalid-step" });
    expect(save([], [{ title: "Ask", instructions: "Ask it.", kind: "ask" }])).toMatchObject({
      reason: "invalid-step",
    });
  });
});

describe("playbook runs", () => {
  it("refuses a step result that does not match its schema and names the fields", () => {
    const run = startedRun();
    const outcome = applyPlaybookRunCommand(
      run,
      {
        kind: "complete",
        step: 1,
        result: { files: [3], risk: "medium" },
        source: "coordinator",
        at: at(2),
      },
      DEFAULT_PLAYBOOK_LIMITS,
    );
    expect(outcome).toMatchObject({ status: "refused", reason: "result-mismatch" });
    const errors = outcome.status === "refused" ? (outcome.errors ?? []) : [];
    expect(errors.some((error) => error.includes("$.files[0]"))).toBe(true);
    expect(errors.some((error) => error.includes("$.risk"))).toBe(true);
  });

  it("lets a failed step with no retries left be completed or failed anew, so its run can still finish", () => {
    let run = startedRun();
    run = apply(run, { kind: "begin", step: 1, at: at(2) }).run ?? run;
    const failed = { reason: "reported" as const, detail: "The survey crashed." };
    run = apply(run, { kind: "fail", step: 1, failure: failed, at: at(3) }).run ?? run;
    expect(run.stepStates[0]?.status).toBe("failed");
    // Failing it again replaces the failure rather than keeping a stale one.
    const refailed = apply(run, {
      kind: "fail",
      step: 1,
      failure: { reason: "reported", detail: "The survey crashed twice." },
      at: at(3),
    });
    expect(refailed.run?.stepStates[0]?.failure?.detail).toBe("The survey crashed twice.");

    // Beginning it again spends a retry; with none left it can still be completed.
    expect(apply(run, { kind: "begin", step: 1, at: at(4) }).outcome).toMatchObject({
      status: "refused",
      reason: "retries-used",
    });

    const completed = apply(run, {
      kind: "complete",
      step: 1,
      result: { files: ["a.ts"], risk: "low" },
      source: "coordinator",
      at: at(4),
    });
    expect(completed.run?.stepStates[0]).toMatchObject({
      status: "done",
      resultSource: "coordinator",
    });
    // The ask step that waits on it can now start.
    expect(
      applyPlaybookRunCommand(
        completed.run,
        { kind: "ask", step: 2, at: at(5) },
        DEFAULT_PLAYBOOK_LIMITS,
      ),
    ).toMatchObject({ status: "accepted" });
  });

  it("records a result only once the steps it waits for are settled", () => {
    const run = startedRun();
    expect(
      applyPlaybookRunCommand(
        run,
        { kind: "complete", step: 3, result: {}, source: "coordinator", at: at(2) },
        DEFAULT_PLAYBOOK_LIMITS,
      ),
    ).toMatchObject({ status: "refused", reason: "after-not-done" });
    expect(
      applyPlaybookRunCommand(run, { kind: "ask", step: 2, at: at(2) }, DEFAULT_PLAYBOOK_LIMITS),
    ).toMatchObject({ status: "refused", reason: "after-not-done" });
  });

  it("refuses a result over the person's byte limit", () => {
    const run = startedRun();
    const outcome = applyPlaybookRunCommand(
      run,
      {
        kind: "complete",
        step: 1,
        result: { files: ["a".repeat(100)], risk: "low" },
        source: "coordinator",
        at: at(2),
      },
      { ...DEFAULT_PLAYBOOK_LIMITS, resultBytes: 50 },
    );
    expect(outcome).toMatchObject({ status: "refused", reason: "result-too-large" });
  });

  it("keeps two runs of one coordinator live at once", () => {
    let first = startedRun(runOne);
    const second = startedRun(runTwo);
    first = apply(first, { kind: "begin", step: 1, at: at(2) }).run ?? first;
    expect(first.stepStates[0]?.status).toBe("running");
    expect(second.stepStates[0]?.status).toBe("pending");

    const stopped = apply(second, { kind: "stop", by: "agent", at: at(3) }).run;
    expect(stopped?.settled).toEqual({ status: "stopped", reason: "stopped-by-agent", at: at(3) });
    expect(first.settled).toBeUndefined();
    expect(
      applyPlaybookRunCommand(
        stopped,
        { kind: "begin", step: 1, at: at(4) },
        DEFAULT_PLAYBOOK_LIMITS,
      ),
    ).toMatchObject({ status: "refused", reason: "run-not-live" });
  });

  it("records an ask step's choice and reason as its result, and records it unanswered when withdrawn or past its deadline", () => {
    let run = startedRun();
    run = apply(run, { kind: "begin", step: 1, at: at(2) }).run ?? run;
    run =
      apply(run, {
        kind: "complete",
        step: 1,
        result: { files: ["a.ts"], risk: "low" },
        source: "helper",
        at: at(3),
      }).run ?? run;
    const asked = apply(run, { kind: "ask", step: 2, at: at(4) }).run ?? run;
    expect(asked.stepStates[1]).toMatchObject({
      status: "waiting-for-person",
      deadline: "2026-12-09T10:14:00.000Z",
    });
    expect(
      applyPlaybookRunCommand(
        asked,
        { kind: "begin", step: 3, at: at(5) },
        DEFAULT_PLAYBOOK_LIMITS,
      ),
    ).toMatchObject({ status: "refused", reason: "after-not-done" });

    // An agent may not answer a step whose author did not allow agents.
    expect(
      applyPlaybookRunCommand(
        asked,
        { kind: "answer", step: 2, choice: "Yes", source: "agent", at: at(5) },
        DEFAULT_PLAYBOOK_LIMITS,
      ),
    ).toMatchObject({ status: "refused", reason: "person-only-step" });

    const answered = apply(asked, {
      kind: "answer",
      step: 2,
      choice: "Yes",
      reason: "The risk is low.",
      source: "person",
      at: at(5),
    }).run;
    expect(answered?.stepStates[1]).toMatchObject({
      status: "done",
      result: { choice: "Yes", reason: "The risk is low." },
      resultSource: "person",
    });

    const withdrawn = apply(asked, { kind: "withdraw", step: 2, source: "person", at: at(5) }).run;
    expect(withdrawn?.stepStates[1]).toMatchObject({
      status: "unanswered",
      unanswered: "withdrawn",
    });

    expect(
      applyPlaybookRunCommand(
        asked,
        { kind: "time-out", step: 2, at: at(13) },
        DEFAULT_PLAYBOOK_LIMITS,
      ),
    ).toMatchObject({ status: "refused", reason: "deadline-not-passed" });
    const timedOut = apply(asked, { kind: "time-out", step: 2, at: at(14) }).run;
    expect(timedOut?.stepStates[1]).toMatchObject({
      status: "unanswered",
      unanswered: "timed-out",
    });
    // An unanswered question settles the step, so the coordinator decides what follows.
    expect(
      applyPlaybookRunCommand(
        timedOut,
        { kind: "begin", step: 3, at: at(15) },
        DEFAULT_PLAYBOOK_LIMITS,
      ).status,
    ).toBe("accepted");
  });

  it("refuses a fourth attempt at a step that allows two retries, until the person grants one more", () => {
    const outcome = save([], [work("Build", { retries: 2, timeoutSeconds: 60 })]);
    if (outcome.status !== "saved") throw new Error("save refused");
    let run = apply(undefined, {
      kind: "start",
      playbookRunId: runOne,
      threadId,
      playbook: outcome.playbook,
      at: at(1),
    }).run;
    if (run === undefined) throw new Error("run did not start");
    for (const minute of [2, 4, 6]) {
      run = apply(run, { kind: "begin", step: 1, at: at(minute) }).run ?? run;
      expect(run.stepStates[0]).toMatchObject({
        status: "running",
        deadline: at(minute + 1),
      });
      const timedOut = apply(run, { kind: "time-out", step: 1, at: at(minute + 1) });
      expect(timedOut.outcome.status).toBe("accepted");
      run = timedOut.run ?? run;
      expect(run.stepStates[0]).toMatchObject({
        status: "failed",
        failure: { reason: "timed-out" },
      });
    }
    expect(run.stepStates[0]?.attempt).toBe(3);
    expect(
      applyPlaybookRunCommand(run, { kind: "begin", step: 1, at: at(8) }, DEFAULT_PLAYBOOK_LIMITS),
    ).toMatchObject({ status: "refused", reason: "retries-used" });

    run = apply(run, { kind: "retry", step: 1, at: at(9) }).run ?? run;
    run = apply(run, { kind: "begin", step: 1, at: at(10) }).run ?? run;
    expect(run.stepStates[0]).toMatchObject({ status: "running", attempt: 4, extraAttempts: 1 });
  });

  it("does not time out a running step before its deadline, or a step with no timeout", () => {
    let run = startedRun();
    run = apply(run, { kind: "begin", step: 1, at: at(2) }).run ?? run;
    expect(
      applyPlaybookRunCommand(
        run,
        { kind: "time-out", step: 1, at: at(59) },
        DEFAULT_PLAYBOOK_LIMITS,
      ),
    ).toMatchObject({ status: "refused", reason: "deadline-not-passed" });
  });

  it("settles a run as completed once every step is settled", () => {
    const single = applyPlaybookCommand(
      [],
      {
        kind: "save",
        projectId,
        newPlaybookId: playbookId,
        revisionId,
        name: "One",
        steps: [work("Only")],
        savedBy: "person",
        replace: false,
        at: at(0),
      },
      DEFAULT_PLAYBOOK_LIMITS,
    );
    if (single.status !== "saved") throw new Error("save refused");
    let run = apply(undefined, {
      kind: "start",
      playbookRunId: runOne,
      threadId,
      playbook: single.playbook,
      at: at(1),
    }).run;
    run = apply(run, {
      kind: "complete",
      step: 1,
      result: "ok",
      source: "coordinator",
      at: at(2),
    }).run;
    expect(run?.settled).toEqual({ status: "completed", reason: "all-steps-done", at: at(2) });
  });
});
