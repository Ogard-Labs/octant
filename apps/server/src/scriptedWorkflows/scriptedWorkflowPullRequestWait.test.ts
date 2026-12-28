import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeThreadId, decodeProjectId, decodeUtcTimestamp } from "@octant/contracts";
import type { PullRequestObservationDemand } from "../checkout/codeProjectPullRequestSwitchService";
import { PullRequestLinkService } from "../checkout/pullRequestLinkService";
import {
  createWorkflowPullRequestObservation,
  type ScriptedWorkflowPullRequestPort,
} from "../checkout/workflowPullRequestObservation";
import { scriptedWorkflowThreadLinkId } from "./scriptedWorkflowEventStore";
import { PROJECT_ID, ScriptedTestHarness } from "./scriptedTestScript.test-support";
import {
  MAX_SCRIPTED_WORKFLOW_EVENT_BYTES,
  decodeScriptedWorkflowPullRequestWaitEvidence,
} from "@octant/contracts/scripted-workflows";
import type {
  ForgePullRequestActivity,
  ForgePullRequestObservationEvidence,
  ForgePullRequestSwitchObservation,
} from "../checkout/forgePullRequestPorts";
import {
  evaluateScriptedWorkflowPullRequestObservation,
  settleScriptedWorkflowPullRequestWait,
  type ScriptedWorkflowPullRequestCondition,
  type ScriptedWorkflowPullRequestWaitEvidence,
} from "./scriptedWorkflowPullRequestWait";

const armedAt = "2026-12-17T09:00:00.000Z";
const observedAt = "2026-12-17T09:01:00.000Z";
const later = "2026-12-17T09:02:00.000Z";
const old = "2026-12-17T08:59:00Z";
const newReviewAt = "2026-12-17T09:00:30Z";

function observed(
  activity?: Partial<ForgePullRequestActivity>,
  observation: Partial<Extract<ForgePullRequestSwitchObservation, { status: "observed" }>> = {},
): ForgePullRequestSwitchObservation {
  return {
    status: "observed",
    state: "open",
    headSha: "a".repeat(40),
    headBranch: "work",
    baseBranch: "main",
    autoMergeEnabled: false,
    waitingOn: [],
    failures: [],
    ...(activity === undefined
      ? {}
      : {
          activity: {
            checks: "none",
            failedChecks: [],
            conflicting: false,
            reviews: [],
            comments: [],
            ...activity,
          },
        }),
    ...observation,
  };
}

function review(id: string, at: string) {
  return { id, at, author: "reviewer", state: "approved", body: "outside review text" };
}

function removal(id: string, at: string) {
  return { id, at, reason: "outside removal reason" };
}

function withEvidence(
  activity: Partial<ForgePullRequestActivity>,
  evidence: ForgePullRequestObservationEvidence,
  headSha = "a".repeat(40),
) {
  return observed(activity, { evidence, headSha });
}

function evaluate(
  until: ScriptedWorkflowPullRequestCondition,
  observation: ForgePullRequestSwitchObservation,
  at = observedAt,
  previous?: ScriptedWorkflowPullRequestWaitEvidence,
  deadline?: string,
) {
  return evaluateScriptedWorkflowPullRequestObservation({
    until,
    observation,
    observedAt: at,
    previous,
    deadline,
  });
}

function restarted(evidence: ScriptedWorkflowPullRequestWaitEvidence | undefined) {
  const decoded = decodeScriptedWorkflowPullRequestWaitEvidence(
    JSON.parse(JSON.stringify(evidence)),
  );
  expect(decoded).toEqual(evidence);
  return decoded;
}

describe("pull request wait conditions", () => {
  it("settles current state immediately and keeps the forge's transition time", () => {
    expect(evaluate("merged", observed(undefined, { state: "merged", stateAt: old }))).toEqual({
      kind: "matched",
      until: "merged",
      observedAt,
      at: "2026-12-17T08:59:00.000Z",
    });
    expect(evaluate("merged", observed(undefined, { state: "closed" }))).toBeUndefined();
    expect(evaluate("closed", observed(undefined, { state: "closed" }))).toMatchObject({
      at: observedAt,
    });
    expect(evaluate("behind", observed({ behind: true }))).toMatchObject({ at: observedAt });
    expect(evaluate("conflict", observed({ conflicting: true }))).toMatchObject({ at: observedAt });
  });

  it("waits for a nonempty settled check rollup on the current head", () => {
    for (const until of ["checks-passed", "checks-failed", "checks-settled"] as const) {
      expect(evaluate(until, observed())).toBeUndefined();
      expect(evaluate(until, observed({ checks: "none" }))).toBeUndefined();
      expect(
        evaluate(until, observed({ checks: "pending", failedChecks: ["lint"] })),
      ).toBeUndefined();
    }
    const newHead = { headSha: "b".repeat(40) };
    expect(evaluate("checks-passed", observed({ checks: "passed" }, newHead))).toMatchObject({
      until: "checks-passed",
    });
    expect(evaluate("checks-failed", observed({ checks: "passed" }, newHead))).toBeUndefined();
    expect(evaluate("checks-failed", observed({ checks: "failed" }, newHead))).toMatchObject({
      until: "checks-failed",
    });
    expect(evaluate("checks-settled", observed({ checks: "failed" }, newHead))).toMatchObject({
      until: "checks-settled",
    });
  });

  it("recovers a new submitted review from a shared history window after restart", () => {
    const baseline = withEvidence(
      { reviews: [review("old-review", old)] },
      {
        reviews: { ids: ["old-review", "draft-review"], totalCount: 52 },
      },
    );
    const cursor = restarted(evaluate("review", baseline, armedAt));
    expect(cursor?.kind).toBe("history");
    expect(
      evaluate("review", observed({ reviewDecision: "changes-requested" }), observedAt, cursor),
    ).toBeUndefined();
    const next = withEvidence(
      { reviews: [review("draft-review", newReviewAt)] },
      {
        reviews: { ids: ["draft-review", "another-draft"], totalCount: 53 },
      },
    );
    expect(evaluate("review", next, observedAt, cursor)).toEqual({
      kind: "matched",
      until: "review",
      observedAt,
      at: "2026-12-17T09:00:30.000Z",
    });
    expect(JSON.stringify(cursor)).not.toContain("outside review text");
  });

  it("keeps a full review window small and rejects damaged history on replay", () => {
    const reviews = Array.from({ length: 50 }, (_, index) => review(`review-${index}`, old));
    const observation = withEvidence(
      { reviews },
      {
        reviews: { ids: reviews.map(({ id }) => id), totalCount: 1_000 },
      },
    );
    const cursor = restarted(evaluate("review", observation, armedAt));
    if (cursor?.kind !== "history") throw new Error("Expected a review cursor");
    expect(evaluate("review", observation, observedAt, cursor)).toBeUndefined();
    expect(Buffer.byteLength(JSON.stringify(cursor), "utf8")).toBeLessThan(
      MAX_SCRIPTED_WORKFLOW_EVENT_BYTES,
    );
    expect(() => decodeScriptedWorkflowPullRequestWaitEvidence({ ...cursor, ids: [] })).toThrow();
    expect(() => decodeScriptedWorkflowPullRequestWaitEvidence({ ...cursor, reviews })).toThrow();
  });

  it("leaves an ambiguous filtered rollover pending and fails only when a later window proves loss", () => {
    const queue = (ids: ReadonlyArray<string>, totalCount: number) =>
      withEvidence({ queueRemovals: [] }, { queueRemovals: { ids, totalCount } });
    const armed = restarted(
      evaluate("merge-queue-removed", queue(["before-1", "before-2"], 20), armedAt),
    );
    expect(
      evaluate("merge-queue-removed", observed({ queueRemovals: [] }), observedAt, armed),
    ).toBeUndefined();
    const rollover = restarted(
      evaluate("merge-queue-removed", queue(["after-1", "after-2"], 22), observedAt, armed),
    );
    expect(rollover?.kind).toBe("history");
    const loss = restarted(
      evaluate("merge-queue-removed", queue(["latest-1", "latest-2"], 25), later, rollover),
    );
    expect(settleScriptedWorkflowPullRequestWait({ evidence: loss, now: later })).toEqual({
      outcome: "failed",
      reason: expect.stringMatching(/^observation-gap:/),
    });
  });

  it("distinguishes an unreadable queue from an empty one and recovers a later removal by identity", () => {
    expect(evaluate("merge-queue-removed", observed({}), armedAt)).toBeUndefined();
    const empty = withEvidence(
      { queueRemovals: [] },
      { queueRemovals: { ids: [], totalCount: 0 } },
    );
    const cursor = restarted(evaluate("merge-queue-removed", empty, armedAt));
    const next = withEvidence(
      { queueRemovals: [removal("queue-1", newReviewAt)] },
      {
        queueRemovals: { ids: ["own-removal", "queue-1"], totalCount: 2 },
      },
    );
    expect(evaluate("merge-queue-removed", next, observedAt, cursor)).toEqual({
      kind: "matched",
      until: "merge-queue-removed",
      observedAt,
      at: "2026-12-17T09:00:30.000Z",
    });
    expect(JSON.stringify(cursor)).not.toContain("outside removal reason");
  });

  it("keeps names private and recognises requests only against a complete baseline for the current head", () => {
    const approvals = (
      names: ReadonlyArray<string>,
      coverage: "complete" | "partial",
      head?: string,
    ) => withEvidence({ awaitingApproval: names }, { workflowApprovals: coverage }, head);
    const name = "Outside workflow name";
    expect(evaluate("workflow-approval", approvals([name], "partial"), armedAt)).toBeUndefined();
    const baseline = restarted(
      evaluate("workflow-approval", approvals([name], "complete"), armedAt),
    );
    expect(JSON.stringify(baseline)).not.toContain(name);
    expect(
      evaluate("workflow-approval", observed({ awaitingApproval: [] }), observedAt, baseline),
    ).toBeUndefined();
    expect(
      evaluate("workflow-approval", approvals([], "partial"), observedAt, baseline),
    ).toBeUndefined();
    expect(
      evaluate("workflow-approval", approvals([name], "complete"), observedAt, baseline),
    ).toBeUndefined();
    const newHead = "b".repeat(40);
    const next = restarted(
      evaluate("workflow-approval", approvals([name], "complete", newHead), observedAt, baseline),
    );
    expect(next?.kind).toBe("approvals");
    expect(
      evaluate(
        "workflow-approval",
        approvals([name, "New request"], "partial", newHead),
        later,
        next,
      ),
    ).toEqual({
      kind: "matched",
      until: "workflow-approval",
      observedAt: later,
      at: later,
    });
    const cleared = restarted(
      evaluate("workflow-approval", approvals([], "complete"), observedAt, baseline),
    );
    expect(
      evaluate("workflow-approval", approvals([name], "complete"), later, cleared),
    ).toMatchObject({ kind: "matched" });
  });

  it("uses durable observation time to decide the deadline, including after a restart", () => {
    const merged = observed(undefined, { state: "merged", stateAt: old });
    const onDeadline = restarted(evaluate("merged", merged, observedAt, undefined, observedAt));
    expect(
      settleScriptedWorkflowPullRequestWait({
        evidence: onDeadline,
        now: later,
        deadline: observedAt,
      }),
    ).toEqual({
      outcome: "done",
      value: { signal: "merged", at: "2026-12-17T08:59:00.000Z" },
    });
    expect(evaluate("merged", merged, later, undefined, observedAt)).toBeUndefined();
    const tooLate = restarted(evaluate("merged", merged, later));
    expect(
      settleScriptedWorkflowPullRequestWait({
        evidence: tooLate,
        now: later,
        deadline: observedAt,
      }),
    ).toEqual({ outcome: "timed-out" });
    expect(
      settleScriptedWorkflowPullRequestWait({ now: observedAt, deadline: observedAt }),
    ).toEqual({ outcome: "waiting" });
  });
});

describe("a workflow waiting on a pull request", () => {
  const pin = { host: "github.com", owner: "octant", name: "octant", number: 42 };
  const observationTarget = { ...pin, projectId: decodeProjectId(PROJECT_ID) };
  const harnesses: ScriptedTestHarness[] = [];
  afterEach(() => {
    for (const harness of harnesses.splice(0)) harness.close();
  });

  function host(port: Partial<ScriptedWorkflowPullRequestPort> = {}) {
    const demands = new Map<string, PullRequestObservationDemand>();
    const h = new ScriptedTestHarness({
      pullRequests: {
        threadInProject: () => true,
        pin: async () => ({ status: "pinned", pin }),
        authorize: async () => ({ status: "authorized" }),
        demand: (demand) => demands.set(demand.key, demand),
        release: (key) => demands.delete(key),
        ...port,
      },
    });
    harnesses.push(h);
    return {
      h,
      demands,
      observe: async (observation: ForgePullRequestSwitchObservation, at = h.clock.now()) => {
        for (const demand of Array.from(demands.values())) {
          if (await demand.authorize("deliver")) await demand.onObservation(observation, at);
        }
        await h.driver.idle();
      },
    };
  }

  it("continues after the first matching snapshot without a model turn", async () => {
    const { h, demands, observe } = host();
    const run = await h.start(h.enable("checks"), "checks");
    const options = { pullRequest: 42, until: "checks-settled" };
    expect(h.script(run).wait("checks", options)).toMatchObject({ type: "open" });
    await h.settle(run);
    expect([...demands.values()].map(({ target }) => target)).toEqual([observationTarget]);
    await observe(observed({ checks: "passed" }));
    expect(h.script(run).wait("checks", options)).toMatchObject({
      type: "recorded",
      result: { signal: "checks-settled", at: h.clock.now() },
    });
    expect(h.receiver.sends).toHaveLength(0);
    expect(demands.size).toBe(0);
  });

  it("rebuilds its pinned review cursor on restart and returns new history once", async () => {
    const { h, demands, observe } = host();
    const run = await h.start(h.enable("review"), "review");
    const options = { pullRequest: 42, until: "review" };
    h.script(run).wait("review", options, "try");
    await h.settle(run);
    const baseline = withEvidence(
      { reviews: [review("old-review", old)] },
      { reviews: { ids: ["old-review"], totalCount: 1 } },
    );
    await observe(baseline);
    expect(demands.size).toBe(1);
    h.restart();
    expect(demands.size).toBe(0);
    await h.driver.recoverAll();
    expect(demands.size).toBe(1);
    await observe(baseline);
    expect(demands.size).toBe(1);
    h.clock.advance(60_000);
    await observe(
      withEvidence(
        { reviews: [review("old-review", old), review("new-review", h.clock.now())] },
        { reviews: { ids: ["old-review", "new-review"], totalCount: 2 } },
      ),
    );
    expect(h.script(run).wait("review", options, "try")).toMatchObject({
      type: "recorded",
      result: { ok: true, value: { signal: "review", at: h.clock.now() } },
    });
    expect(demands.size).toBe(0);
  });
  it("allows an observation at the deadline and gives a late observation no second settlement", async () => {
    const { h, demands, observe } = host();
    for (const onTime of [true, false]) {
      const name = onTime ? "on-time" : "late";
      const run = await h.start(h.enable(name), name);
      const options = { pullRequest: 42, until: "merged", timeout: "1 minute" };
      h.script(run).wait("merge", options);
      await h.settle(run);
      h.clock.advance(onTime ? 60_000 : 60_001);
      await observe(observed(undefined, { state: "merged", stateAt: old }));
      h.clock.advance(1);
      await h.settle(run);
      expect(h.names(run).filter((event) => event === "step-settled")).toHaveLength(1);
      expect(h.script(run).wait("merge", options)).toMatchObject({
        type: "recorded",
        result: onTime ? { signal: "merged", at: "2026-12-17T08:59:00.000Z" } : null,
      });
      expect(demands.size).toBe(0);
    }
  });

  it("suspends and restores a pin, then releases it on disable, cancel and Project erasure", async () => {
    const { h, demands } = host();
    const definitionId = h.enable("pause-pr");
    const first = await h.start(definitionId, "pause-pr");
    const options = { pullRequest: 42, until: "merged" };
    h.script(first).wait("merge", options);
    await h.settle(first);
    expect(demands.size).toBe(1);
    h.policy.on = false;
    await h.driver.recoverAll();
    expect(demands.size).toBe(0);
    h.restart();
    await h.driver.recoverAll();
    expect(demands.size).toBe(0);
    h.policy.on = true;
    await h.driver.recoverAll();
    expect(demands.size).toBe(1);
    h.disable(definitionId);
    expect([...demands.values()][0]?.current?.()).toBe(false);
    await h.driver.recoverAll();
    expect(demands.size).toBe(0);

    for (const erasing of [false, true]) {
      const name = erasing ? "erase-pr" : "cancel-pr";
      const run = await h.start(h.enable(name), name);
      h.script(run).wait("merge", options);
      await h.settle(run);
      expect(demands.size).toBe(1);
      if (erasing) {
        const erasure = await h.driver.quiesce({ kind: "project", projectId: PROJECT_ID });
        erasure.end();
      } else {
        h.driver.command({
          kind: "cancel",
          runId: run,
          commandId: "cancel",
          principal: { kind: "local-user" },
        });
      }
      await h.settle(run);
      expect(demands.size).toBe(0);
      expect(h.run(run).ended?.payload.outcome).toBe("cancelled");
    }
  });

  it("releases observation and pauses when the run's authority changes", async () => {
    const { h, demands, observe } = host();
    const run = await h.start(h.enable("authority"), "authority");
    h.script(run).wait("merge", { pullRequest: 42, until: "merged" }, "try");
    await h.settle(run);
    h.policy.facts = "authority";
    await observe(observed(undefined, { state: "merged" }));
    expect(h.run(run).pause?.payload.reason).toBe("authority-changed");
    expect(demands.size).toBe(0);
    expect(h.names(run)).not.toContain("pull-request-wait-observed");
  });

  async function publishedStep(h: ScriptedTestHarness) {
    h.receiver.checkoutProjects.add(PROJECT_ID);
    const run = await h.start(h.enable("published"), "published");
    const agent = h.script(run);
    const brief = { brief: "Open a draft pull request." };
    h.receiver.plan({ endsWith: { kind: "completed" }, reply: "Opened." });
    agent.agent("publish", brief);
    await h.settle(run);
    const replay = h.script(run);
    const answer = replay.agent("publish", brief);
    if (
      answer.type !== "recorded" ||
      typeof answer.result !== "object" ||
      answer.result === null ||
      !("thread" in answer.result)
    )
      throw new Error("The Code step did not return a thread ref.");
    const options = { pullRequest: answer.result.thread, until: "merged" };
    return { run, brief, replay, options };
  }

  it.each(["call", "try"] as const)(
    "stops a %s wait when its Code link is erased before delivery",
    async (form) => {
      const { h, demands } = host();
      const { run, brief, replay, options } = await publishedStep(h);
      replay.wait("merge", options, form);
      await h.settle(run);
      const [demand] = demands.values();
      if (demand === undefined) throw new Error("The wait was not set up.");
      expect(await demand.authorize("deliver")).toBe(true);
      h.store.projection.forget({ linkIds: [scriptedWorkflowThreadLinkId(run, 1, 1)] });
      await demand.onObservation(observed(undefined, { state: "merged" }), h.clock.now());
      await h.driver.idle();
      expect(demands.size).toBe(0);
      expect(h.names(run)).not.toContain("pull-request-wait-observed");
      if (form === "try") {
        const completed = h.script(run);
        completed.agent("publish", brief);
        expect(completed.wait("merge", options, form)).toMatchObject({
          type: "recorded",
          result: { ok: false, outcome: "thread-purged" },
        });
      } else {
        const pause = h.run(run).pause;
        expect(pause?.payload.reason).toBe("step-failed");
        expect(
          h.driver.command({
            kind: "retry",
            runId: run,
            commandId: "retry-purged",
            principal: { kind: "local-user" },
            pausedAt: pause?.version ?? 0,
          }),
        ).toEqual({ status: "refused", reason: "not-admitted" });
      }
    },
  );

  it("offers Retry after a checkout thread is archived during a pull request read", async () => {
    let archived = false;
    const { h, demands, observe } = host({ threadInProject: () => !archived });
    const { run, replay, options } = await publishedStep(h);
    replay.wait("merge", options);
    await h.settle(run);
    expect(demands.size).toBe(1);
    archived = true;
    await observe(observed(undefined, { state: "merged" }));
    expect(demands.size).toBe(0);
    const pause = h.run(run).pause;
    expect(pause?.payload.reason).toBe("step-failed");
    expect(h.names(run)).not.toContain("pull-request-wait-observed");
    archived = false;
    expect(
      h.driver.command({
        kind: "retry",
        runId: run,
        commandId: "retry-restored",
        principal: { kind: "local-user" },
        pausedAt: pause?.version ?? 0,
      }),
    ).toMatchObject({ status: "done" });
    await h.settle(run);
    expect(demands.size).toBe(1);
  });

  it("does not arm a wait if the Code link disappears while the forge resolves it", async () => {
    const resolve = vi.fn<ScriptedWorkflowPullRequestPort["pin"]>();
    const { h, demands } = host({ pin: resolve });
    const { run, replay, options } = await publishedStep(h);
    resolve.mockImplementation(async () => {
      h.store.projection.forget({ linkIds: [scriptedWorkflowThreadLinkId(run, 1, 1)] });
      return { status: "pinned", pin };
    });
    replay.wait("merge", options);
    await h.settle(run);
    expect(h.names(run)).not.toContain("pull-request-wait-armed");
    expect(h.run(run).steps[1]?.attempts[0]?.settled?.payload.failure).toBe("thread-purged");
    expect(demands.size).toBe(0);
  });

  it("holds a Code step's original pin across relinking and rejects a reused forge identity", async () => {
    let linked = { ...pin, nodeId: "PR_original" };
    const resolve = vi.fn<ScriptedWorkflowPullRequestPort["pin"]>(async () => ({
      status: "pinned",
      pin: linked,
    }));
    const { h, demands, observe } = host({ pin: resolve });
    const { run, brief, replay, options } = await publishedStep(h);
    replay.wait("merge", options, "try");
    await h.settle(run);
    expect(resolve).toHaveBeenCalledOnce();
    expect([...demands.values()][0]?.target).toEqual(observationTarget);
    expect(h.run(run).steps[1]?.attempts[0]?.pullRequestPin).toEqual(linked);
    linked = { ...pin, number: 43, nodeId: "PR_new" };
    h.restart();
    await h.driver.recoverAll();
    expect(resolve).toHaveBeenCalledOnce();
    expect([...demands.values()][0]?.target).toEqual(observationTarget);
    expect(h.run(run).steps[1]?.attempts[0]?.pullRequestPin).toEqual({
      ...pin,
      nodeId: "PR_original",
    });
    await observe(observed(undefined, { state: "merged", pullRequestNodeId: "PR_reused" }));
    const completed = h.script(run);
    expect(completed.agent("publish", brief)).toMatchObject({ type: "recorded" });
    expect(completed.wait("merge", options, "try")).toMatchObject({
      type: "recorded",
      result: { ok: false, outcome: "failed", reason: expect.stringMatching(/^no-pull-request:/) },
    });
    expect(demands.size).toBe(0);
  });

  it("reports history loss through try after replay of the bounded review baseline", async () => {
    const { h, observe } = host();
    const run = await h.start(h.enable("lost-history"), "lost-history");
    const options = { pullRequest: 42, until: "review" };
    h.script(run).wait("reviews", options, "try");
    await h.settle(run);
    await observe(withEvidence({}, { reviews: { ids: ["old"], totalCount: 1 } }));
    h.restart();
    await h.driver.recoverAll();
    await observe(withEvidence({}, { reviews: { ids: ["new"], totalCount: 3 } }));
    expect(h.script(run).wait("reviews", options, "try")).toMatchObject({
      type: "recorded",
      result: { ok: false, outcome: "failed", reason: expect.stringMatching(/^observation-gap:/) },
    });
  });

  it("reports a missing pull request as a pause or as a try result", async () => {
    const { h, demands } = host({
      pin: async () => ({ status: "refused", reason: "no-pull-request: No link." }),
    });
    const options = { pullRequest: 42, until: "merged" };
    for (const form of ["call", "try"] as const) {
      const run = await h.start(h.enable(form), form);
      h.script(run).wait("merge", options, form);
      await h.settle(run);
      if (form === "call")
        expect(h.run(run).pause?.payload).toMatchObject({
          reason: "step-failed",
          message: "no-pull-request: No link.",
        });
      else
        expect(h.script(run).wait("merge", options, "try")).toMatchObject({
          type: "recorded",
          result: { ok: false, outcome: "failed", reason: "no-pull-request: No link." },
        });
      expect(demands.size).toBe(0);
    }
  });

  it("obtains the trigger target only from a host-approved start record", async () => {
    const url = "https://github.com/octant/octant/pull/42";
    const resolve = vi.fn<ScriptedWorkflowPullRequestPort["pin"]>(async () => ({
      status: "pinned",
      pin,
    }));
    const { h, demands } = host({ pin: resolve });
    const definition = h.enable("trigger-pr");
    const manual = await h.start(definition, "manual", { origin: { triggerPullRequest: url } });
    const options = { pullRequest: "trigger", until: "merged" };
    h.script(manual).wait("merge", options, "try");
    await h.settle(manual);
    expect(resolve).not.toHaveBeenCalled();
    expect(h.script(manual).wait("merge", options, "try")).toMatchObject({
      type: "recorded",
      result: { ok: false, outcome: "failed", reason: expect.stringMatching(/^no-pull-request:/) },
    });

    const { revisionId } = h.run(manual).started;
    h.script(manual).finish(null);
    await h.settle(manual);
    let runId: string | undefined;
    expect(
      h.driver.handoffTrigger({
        occurrenceId: randomUUID(),
        projectId: PROJECT_ID,
        definitionId: definition,
        revisionId,
        origin: {
          kind: "trigger",
          trigger: "integration-event",
          event: {
            id: "repo:42",
            label: "Opened pull request",
            data: "",
            url,
            occurredAt: decodeUtcTimestamp(armedAt),
            routineOutput: false,
          },
          omittedDataCharacters: 0,
        },
        triggerPullRequest: url,
        input: {},
        complete: (handoff) => {
          runId = handoff.workflowRunId;
        },
      }),
    ).toBe("started");
    if (runId === undefined) throw new Error("The trigger did not start a workflow.");
    await h.settle(runId);
    h.script(runId).wait("merge", options);
    await h.settle(runId);
    expect(resolve).toHaveBeenCalledExactlyOnceWith(decodeProjectId(PROJECT_ID), { url });
    expect(demands.size).toBe(1);
  });

  it("resolves closed or merged links and explicit Enterprise targets only within the live Project", async () => {
    const { h } = host();
    const projectId = decodeProjectId(PROJECT_ID);
    const otherProject = decodeProjectId(randomUUID());
    const thread = decodeThreadId(randomUUID());
    const repository = { host: "git.example.org", owner: "octant", name: "octant" };
    const links = new PullRequestLinkService({ journal: h.host.journal, uuid: randomUUID });
    let archived = false;
    let revoked = false;
    let cli = true;
    let canObserve = true;
    let binding: typeof repository | undefined = repository;
    const port = createWorkflowPullRequestObservation({
      repository: async (project) => (project === projectId ? binding : undefined),
      projectForge: async (project) => (project === otherProject ? "gitlab" : undefined),
      githubAvailable: () => cli,
      supportsPullRequestWait: async () => canObserve,
      connectionRevoked: (host, project) =>
        host !== repository.host || project !== projectId || revoked,
      readThread: (id) =>
        id === thread ? { projectId, lifecycle: archived ? "archived" : "active" } : undefined,
      links,
      poller: { demand: vi.fn(), release: vi.fn() },
    });
    const target = { ...repository, number: 42 };
    for (const explicit of [
      { number: 42 },
      { url: "https://git.example.org/octant/octant/pull/42/files" },
    ]) {
      expect(await port.pin(projectId, explicit)).toEqual({ status: "pinned", pin: target });
    }
    for (const url of [
      "https://github.com/octant/octant/pull/42",
      "https://git.example.org/other/octant/pull/42",
    ]) {
      expect(await port.pin(projectId, { url })).toMatchObject({
        status: "refused",
        reason: expect.stringMatching(/^pull-request-outside-project:/),
      });
    }
    expect(await port.pin(otherProject, { number: 42 })).toMatchObject({
      status: "refused",
      reason: expect.stringMatching(/^unsupported-forge:/),
    });
    expect(await port.pin(projectId, { threadId: thread })).toMatchObject({
      status: "refused",
      reason: expect.stringMatching(/^no-pull-request:/),
    });
    const link = (number: number) =>
      links.recordObservation({
        projectId,
        host: repository.host,
        repositoryOwner: repository.owner,
        repositoryName: repository.name,
        number,
        threadIds: [thread],
        pullRequestNodeId: `PR_${number}`,
      });
    await link(42);
    expect(await port.pin(projectId, { threadId: thread })).toEqual({
      status: "pinned",
      pin: { ...target, nodeId: "PR_42" },
    });
    const checking = port.authorize(projectId, target, thread);
    archived = true;
    expect(await checking).toMatchObject({ status: "refused" });
    expect(await port.pin(projectId, { threadId: thread })).toMatchObject({ status: "refused" });
    archived = false;
    await link(43);
    expect(await port.pin(projectId, { threadId: thread })).toMatchObject({
      status: "refused",
      reason: expect.stringMatching(/^ambiguous-pull-request:/),
    });
    expect(await port.authorize(projectId, target, thread)).toEqual({ status: "authorized" });
    revoked = true;
    expect(await port.authorize(projectId, target, thread)).toMatchObject({
      status: "refused",
      reason: expect.stringMatching(/^forge-unauthorized:/),
    });
    revoked = false;
    cli = false;
    expect(await port.authorize(projectId, target)).toMatchObject({
      status: "refused",
      reason: expect.stringMatching(/^forge-cli-unavailable:/),
    });
    cli = true;
    canObserve = false;
    expect(await port.authorize(projectId, target)).toMatchObject({
      status: "refused",
      reason: expect.stringMatching(/^unsupported-forge:/),
    });
    canObserve = true;
    binding = { ...repository, name: "changed" };
    expect(await port.authorize(projectId, target)).toMatchObject({
      status: "refused",
      reason: expect.stringMatching(/^pull-request-outside-project:/),
    });
  });
});
