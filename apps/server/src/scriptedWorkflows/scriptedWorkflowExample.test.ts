import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ScriptedWorkflowFoldedClaim } from "@octant/domain/scripted-workflow-policy";
import { writingWorkflowsSkillContent } from "@octant/plugin-host/bundled-skills";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { scriptedWorkflowThreadLinkId } from "./scriptedWorkflowEventStore";
import {
  RealWorkflowHost,
  submitOutput,
  type FixtureReply,
  type FixtureRequest,
} from "./scriptedWorkflowRealHost.test-support";
import {
  WORKER_PLATFORM,
  buildTestWorker,
  makeTestWorkers,
  resolveTestElectron,
} from "./scriptedWorkflowWorker.test-support";
import { recipesOf } from "./writingWorkflowsSkill.test-support";

/*
 * The example a person reads in the workflow guide, end to end: the skill's
 * reviewed-fix recipe saved as a Project's file, described and run by the real
 * worker, its agent steps sent as real checkout turns to the scripted provider,
 * and its question answered as the person's window answers it. CI sets
 * `OCTANT_REQUIRE_WORKFLOW_WORKER=1`, so a missing Electron fails there.
 */

const electron = WORKER_PLATFORM ? resolveTestElectron() : undefined;
const withWorker = electron === undefined ? describe.skip : describe;

const NAME = "fix-bug";
const WAIT = { timeout: 30_000, interval: 25 } as const;
const REPORT = "[fx:example] Saving a draft twice drops the second title.";
const SUMMARY = "Saved drafts now keep every title.";
const PR_BRIEF = "Push the branch and open a draft pull request.";
const PR_REPLY = "Opened draft pull request 7.";

function exampleSource(name = "reviewed-fix"): string {
  const recipe = recipesOf(writingWorkflowsSkillContent()).find(
    (candidate) => candidate.name === name,
  );
  if (recipe === undefined) throw new Error(`the skill ships no ${name} recipe`);
  return recipe.source;
}

/** The fix turn submits its summary, then replies; the pull-request turn replies with its link. */
function provider(request: FixtureRequest): FixtureReply {
  if (request.userMessages.some((text) => text.includes(PR_BRIEF))) {
    return { kind: "text", text: PR_REPLY };
  }
  return request.toolResults.length > 0
    ? { kind: "text", text: "Fixed it." }
    : submitOutput({ summary: SUMMARY });
}

function claimsOf(
  host: RealWorkflowHost,
  runId: string,
  seq: number,
): ReadonlyArray<ScriptedWorkflowFoldedClaim> {
  return host.engine.store.readRun(runId)?.steps[seq - 1]?.attempts.at(-1)?.claims ?? [];
}

function operationOf(claim: ScriptedWorkflowFoldedClaim | undefined): string {
  if (claim?.identity.mode !== "code") throw new Error("the claim has no Code operation");
  return claim.identity.operationId;
}

function ended(host: RealWorkflowHost, runId: string) {
  return host.engine.store.projection.runEvents(runId).find((event) => event.name === "run-ended")
    ?.payload;
}

withWorker("the workflow skill's examples", () => {
  let directory = "";
  let workerEntryPoint = "";
  const hosts: RealWorkflowHost[] = [];

  beforeAll(() => {
    directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-workflow-example-")));
    workerEntryPoint = buildTestWorker(directory);
  });

  afterEach(async () => {
    for (const host of hosts.splice(0)) await host.close();
  });

  afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  /** A checkout Project holding the example as its file, enabled by the person's window. */
  async function exampleHost() {
    if (electron === undefined) throw new Error("expected the Electron binary");
    const host = await RealWorkflowHost.create();
    hosts.push(host);
    host.codeProject = true;
    host.realPolicy = true;
    host.workers = makeTestWorkers({ electron, workerEntryPoint });
    await host.start();
    host.otherProjectRoots.set(host.checkoutProjectId, host.codeRoot);
    const workflows = host.toolService;
    workflows.held.add(host.checkoutProjectId);
    await workflows.write(NAME, exampleSource(), host.checkoutProjectId);
    host.provider.respond = provider;
    return { host, workflows };
  }

  /** Enables the file, starts it with the report and waits for its question. */
  async function startedAtQuestion() {
    const { host, workflows } = await exampleHost();
    const enabled = await workflows.enableAs(
      workflows.window,
      NAME,
      undefined,
      host.checkoutProjectId,
    );
    expect(enabled).toMatchObject({ status: "enabled" });
    const started = await workflows.service.start(workflows.window, {
      projectId: host.checkoutProjectId,
      name: NAME,
      input: { report: REPORT },
      commandId: randomUUID(),
    });
    if (started.status !== "started") throw new Error(`start refused: ${started.reason}`);
    const question = await vi.waitFor(() => {
      const [open] = workflows.service.questions({ scopeId: host.windowId });
      if (open === undefined) throw new Error("no question yet");
      return open;
    }, WAIT);
    return { host, workflows, runId: started.runId, question };
  }

  it("the example validates through the real worker with two agent steps and one question", async () => {
    const { host, workflows } = await exampleHost();

    const checked = await workflows.definitions.check(host.checkoutProjectId, NAME);

    expect(checked).toMatchObject({
      status: "valid",
      callSites: { agent: 2, command: 0, ask: 1, wait: 0, start: 0 },
      input: true,
    });
    expect(workflows.describeCalls).toEqual([exampleSource()]);
  }, 60_000);

  it("an agent can validate the command recipe without starting a run", async () => {
    const { host, workflows } = await exampleHost();
    const name = "check-tests";
    await workflows.write(name, exampleSource(name));
    host.provider.respond = (request) =>
      request.toolResults.length === 0
        ? {
            kind: "tool",
            name: "octant_workflows",
            arguments: { operation: "validate", file: name },
          }
        : { kind: "text", text: "Checked." };
    const thread = await host.createFolderThread();
    const turn = await host.startFolderTurnAs(
      "window",
      thread,
      "[fx:check-tests] Check the workflow.",
    );
    await expect.poll(() => host.turn(turn)?.status, WAIT).toBe("completed");
    const answer = host.provider.requestsMarked(name).at(-1)?.toolResults[0];
    expect(JSON.parse(answer ?? "{}")).toMatchObject({
      valid: true,
      workflow: name,
      callSites: { agent: 0, command: 1 },
    });
    expect(workflows.describeCalls).toEqual([exampleSource(name)]);
    expect(host.engine.store.projection.runIds()).toEqual([]);
  }, 60_000);

  it("the example runs end to end: the fix turn submits its summary, the person answers Open, the pull-request turn runs on the same thread, and the run completes with the summary and the reply", async () => {
    const { host, workflows, runId, question } = await startedAtQuestion();

    expect(question).toMatchObject({
      step: "ship",
      title: "Open a pull request for this fix?",
      detail: SUMMARY,
      choices: [{ value: "Open" }, { value: "Hold" }],
    });
    const brief = host.provider.requests[0]?.userMessages.find((text) => text.includes(REPORT));
    expect(brief).toContain("octant_submit_output");

    const answered = workflows.service.command(workflows.window, {
      kind: "answer",
      runId,
      commandId: randomUUID(),
      requestId: question.requestId,
      attempt: question.attempt,
      choice: "Open",
    });
    expect(answered).toMatchObject({ status: "done" });
    await vi.waitFor(() => expect(ended(host, runId)).toBeDefined(), WAIT);

    expect(ended(host, runId)).toEqual({
      runId,
      outcome: "completed",
      value: { summary: SUMMARY, pullRequest: PR_REPLY },
    });
    const threadId = host.engine.store.projection.link(
      scriptedWorkflowThreadLinkId(runId, 1, 1),
    )?.workflowLinkedThreadId;
    if (threadId === undefined) throw new Error("the fix step has no thread");
    expect(host.engine.host.code?.providerTurnsOnThread(threadId)).toEqual([
      operationOf(claimsOf(host, runId, 1)[0]),
      operationOf(claimsOf(host, runId, 3)[0]),
    ]);
    // The fix turn's submit and its reply, then the pull-request turn's one reply.
    expect(host.provider.requests).toHaveLength(3);
    expect(host.provider.requestsMarked(PR_BRIEF).map((request) => request.ordinal)).toEqual([3]);
    expect(host.provider.errors).toEqual([]);
  }, 90_000);

  it("answering Hold stops the run as held and sends no second turn", async () => {
    const { host, workflows, runId, question } = await startedAtQuestion();
    const sent = host.provider.requests.length;

    const answered = workflows.service.command(workflows.window, {
      kind: "answer",
      runId,
      commandId: randomUUID(),
      requestId: question.requestId,
      attempt: question.attempt,
      choice: "Hold",
    });
    expect(answered).toMatchObject({ status: "done" });
    await vi.waitFor(() => expect(ended(host, runId)).toBeDefined(), WAIT);

    expect(ended(host, runId)).toMatchObject({ outcome: "stopped", reason: "held" });
    expect(host.provider.requests).toHaveLength(sent);
    expect(host.provider.requestsMarked(PR_BRIEF)).toEqual([]);
    expect(host.provider.errors).toEqual([]);
  }, 90_000);
});
