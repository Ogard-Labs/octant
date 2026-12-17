import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AutomationWeeklyLocalTrigger,
  decodeCodeThreadId,
  decodeProjectId,
  decodeUtcTimestamp,
} from "@octant/contracts";
import { resolveWeeklyLocalOccurrence } from "@octant/domain/automation-policy";
import { writingWorkflowsSkillContent } from "@octant/plugin-host/bundled-skills";
import { Schema } from "effect";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CodeProjectPullRequestSwitchService,
  type PullRequestObservationDemand,
} from "../code/codeProjectPullRequestSwitchService";
import type { ForgePullRequestSwitchObservation } from "../code/forgePullRequestPorts";
import { PullRequestLinkService } from "../code/pullRequestLinkService";
import { createWorkflowPullRequestObservation } from "../code/workflowPullRequestObservation";
import { describeScriptedWorkflow } from "./scriptedWorkflowActivations";
import { scriptedWorkflowThreadLinkId } from "./scriptedWorkflowEventStore";
import { RealWorkflowHost, submitOutput } from "./scriptedWorkflowRealHost.test-support";
import {
  WORKER_PLATFORM,
  buildTestWorker,
  makeTestWorkers,
  resolveTestElectron,
} from "./scriptedWorkflowWorker.test-support";
import { recipesOf } from "./writingWorkflowsSkill.test-support";

const electron = WORKER_PLATFORM ? resolveTestElectron() : undefined;
const withWorker = electron === undefined ? describe.skip : describe;
const NAME = "weekday-check";
const SUMMARY = "The test now waits for the second save.";
const PUBLISH_BRIEF = "Push the fix and open a draft pull request.";
const REPOSITORY = { host: "github.com", owner: "example", name: "project" };
const PIN = { ...REPOSITORY, number: 7 };
const URL = "https://github.com/example/project/pull/7";
const CLOCK = "2026-12-14T06:59:59.000Z";
const DUE_AT = "2026-12-14T07:00:00.000Z";
const OBSERVED_AT = "2026-12-14T07:02:00.000Z";
const SIGNAL = new AbortController().signal;
const WAIT = { timeout: 25_000, interval: 25 } as const;
const SOURCE = recipesOf(writingWorkflowsSkillContent()).find(({ name }) => name === NAME)?.source;
if (SOURCE === undefined) throw new Error("The skill has no weekday test recipe.");

/**
 * The command and bound routine run on separate branches. Substitute their
 * boundary inputs here and execute the authored run body in the real worker.
 * The full declaration is separately described with its schedule and command.
 */
function withCommandResult(source: string, exitCode: number): string {
  const result = {
    termination: "exited",
    exitCode,
    output: exitCode === 0 ? "passed" : "failed",
    truncated: false,
    durationMs: 400,
    cleanupUncertain: false,
  };
  return source.replace(
    "workflow({",
    `
    function weekdayFixture({ run, triggers, commands, ...declaration }) {
      workflow({
        ...declaration,
        run(input, w) {
          return run(input, {
            ...w,
            command(name, key) {
              if (key !== "tests") throw Error("Unexpected command key");
              return w.step(name, () => (${JSON.stringify(result)}));
            },
          });
        },
      });
    }
    weekdayFixture({
  `,
  );
}

function observed(checks: "pending" | "passed"): ForgePullRequestSwitchObservation {
  return {
    status: "observed",
    state: "open",
    headSha: "abc",
    headBranch: "fix-tests",
    baseBranch: "main",
    autoMergeEnabled: false,
    waitingOn: [],
    failures: [],
    pullRequestNodeId: "PR_7",
    baseRepository: "example/project",
    activity: { checks, conflicting: false, failedChecks: [], reviews: [], comments: [] },
  };
}

withWorker("the weekday workflow recipe", () => {
  let directory = "";
  let workerEntryPoint = "";
  const hosts: RealWorkflowHost[] = [];

  beforeAll(() => {
    directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-workflow-weekday-")));
    workerEntryPoint = buildTestWorker(directory);
  });
  afterEach(async () => {
    for (const host of hosts.splice(0)) await host.close();
  });
  afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("describes the authored schedule and command and resolves Monday at 07:00", async () => {
    if (electron === undefined) throw new Error("Expected the Electron binary.");
    const { launcher } = makeTestWorkers({ electron, workerEntryPoint });
    const described = await describeScriptedWorkflow(
      { launcher, scriptSeconds: () => 30 },
      SOURCE,
      NAME,
    );
    expect(described).toMatchObject({
      status: "described",
      declaration: { commands: { tests: { run: "bun run test", timeout: "20 minutes" } } },
    });
    if (described.status !== "described") throw new Error("Expected a weekday declaration.");
    const declaration = Schema.decodeUnknownSync(
      Schema.Struct({
        triggers: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
      }),
    )(described.declaration);
    const weekly = Schema.decodeUnknownSync(AutomationWeeklyLocalTrigger)({
      ...declaration.triggers[0],
      timeZone: "UTC",
    });
    expect(weekly.weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(resolveWeeklyLocalOccurrence(weekly, decodeUtcTimestamp(CLOCK))).toBe(DUE_AT);
  }, 45_000);

  it.each([
    { exitCode: 0, choice: null, turns: 0 },
    { exitCode: 1, choice: "Hold", turns: 1 },
    { exitCode: 1, choice: "Open", turns: 2 },
  ])(
    "runs the weekday recipe with exit $exitCode and answer $choice",
    async ({ exitCode, choice, turns }) => {
      if (electron === undefined) throw new Error("Expected the Electron binary.");
      const host = await RealWorkflowHost.create();
      hosts.push(host);
      host.codeProject = true;
      host.realPolicy = true;
      host.workers = makeTestWorkers({ electron, workerEntryPoint });
      host.clockOffsetMs = Date.parse(DUE_AT) - Date.now();
      let port: ReturnType<typeof createWorkflowPullRequestObservation> | undefined;
      function pullRequests() {
        if (port === undefined) throw new Error("The fixture's forge is not ready.");
        return port;
      }
      host.pullRequests = {
        pin: (...args) => pullRequests().pin(...args),
        authorize: (...args) => pullRequests().authorize(...args),
        demand: (demand: PullRequestObservationDemand) => pullRequests().demand(demand),
        release: (key) => port?.release(key),
      };
      await host.start();
      const projectId = decodeProjectId(host.codeProjectId);
      host.otherProjectRoots.set(host.codeProjectId, host.codeRoot);
      const workflows = host.toolService;
      workflows.held.add(host.codeProjectId);

      const links = new PullRequestLinkService({
        journal: host.engine.host.journal,
        uuid: randomUUID,
      });
      let snapshot = observed("pending");
      const observe = vi.fn(async () => snapshot);
      const switches = new CodeProjectPullRequestSwitchService({
        journal: host.engine.host.journal,
        clock: () => OBSERVED_AT,
        uuid: randomUUID,
        authority: {
          connectionRevoked: () => false,
          authorizePullRequest: async () => ({ status: "not-authorized" }),
          linkedPullRequests: async () => [],
        },
        threads: {
          inspect: () => ({ status: "gone" }),
          markOutsideContent: () => false,
          startTurn: async () => false,
          notifyPerson: async () => undefined,
        },
        forge: {
          observe,
          readAutoMergeSettings: async () => ({ status: "unavailable", reason: "unavailable" }),
          enableAutoMerge: async () => ({ status: "unavailable", reason: "unavailable" }),
          disableAutoMerge: async () => ({ status: "unavailable", reason: "unavailable" }),
          readCiLogs: async () => ({ status: "unavailable" }),
          planCiRerun: async () => ({ status: "unavailable" }),
          rerunCi: async () => ({ status: "unavailable" }),
        },
      });
      port = createWorkflowPullRequestObservation({
        repository: async (id) => (id === projectId ? REPOSITORY : undefined),
        projectForge: async () => undefined,
        githubAvailable: () => true,
        supportsPullRequestWait: async () => true,
        connectionRevoked: () => false,
        threadInProject: (id, project) =>
          String(host.boot.persistence.readCodeThread(id)?.projectId) === String(project),
        links,
        poller: switches,
      });
      let publishSeen = false;
      host.provider.respond = async (request) => {
        if (request.userMessages.some((text) => text.includes(PUBLISH_BRIEF))) {
          // The scripted provider's publish turn makes the fake forge's PR
          // visible through the same durable link registry the workflow reads.
          publishSeen = true;
          const [runId] = host.engine.store.projection.runIds();
          const thread =
            runId === undefined
              ? undefined
              : host.engine.store.projection.link(scriptedWorkflowThreadLinkId(runId, 2, 1))
                  ?.workflowLinkedThreadId;
          if (thread === undefined) throw new Error("Expected the fix's Code thread.");
          await links.recordObservation({
            projectId,
            host: REPOSITORY.host,
            repositoryOwner: REPOSITORY.owner,
            repositoryName: REPOSITORY.name,
            number: PIN.number,
            url: URL,
            pullRequestNodeId: "PR_7",
            threadIds: [decodeCodeThreadId(thread)],
          });
          return { kind: "text", text: URL };
        }
        return request.toolResults.length > 0
          ? { kind: "text", text: "Fixed it." }
          : submitOutput({ summary: SUMMARY });
      };

      await workflows.write(NAME, withCommandResult(SOURCE, exitCode), host.codeProjectId);
      expect(
        await workflows.enableAs(workflows.window, NAME, undefined, host.codeProjectId),
      ).toMatchObject({ status: "enabled" });
      const started = await workflows.service.start(workflows.window, {
        projectId: host.codeProjectId,
        name: NAME,
        input: {},
        commandId: randomUUID(),
      });
      if (started.status !== "started") throw new Error(`Start refused: ${started.reason}`);
      const { runId } = started;
      const run = () => host.engine.store.readRun(runId);
      if (choice !== null) {
        const question = await vi.waitFor(() => {
          const [open] = workflows.service.questions({ scopeId: host.windowId });
          if (open === undefined) throw new Error("The run has no question yet.");
          return open;
        }, WAIT);
        expect(question).toMatchObject({ title: "Open a pull request?", detail: SUMMARY });
        expect(
          workflows.service.command(workflows.window, {
            kind: "answer",
            runId,
            commandId: randomUUID(),
            requestId: question.requestId,
            attempt: question.attempt,
            choice,
          }),
        ).toMatchObject({ status: "done" });
      }
      if (choice === "Open") {
        await vi.waitFor(() => expect(switches.watching).toBe(true), WAIT);
        expect(
          workflows.service.run({ kind: "person", principal: workflows.window }, runId),
        ).toMatchObject({
          status: "found",
          run: { waiting: { on: "pull-request" } },
          waits: [{ kind: "pull-request", until: "checks-settled", pullRequest: PIN }],
        });
        await switches.tick(SIGNAL);
        expect(observe).toHaveBeenCalledExactlyOnceWith(PIN, expect.any(AbortSignal), {
          failures: false,
          activity: true,
          waitEvidence: true,
        });
        expect(run()?.ended).toBeUndefined();
        snapshot = observed("passed");
        await switches.tick(SIGNAL);
        expect(switches.watching).toBe(false);
        const fix = host.engine.store.projection.link(scriptedWorkflowThreadLinkId(runId, 2, 1));
        const publish = host.engine.store.projection.link(
          scriptedWorkflowThreadLinkId(runId, 4, 1),
        );
        expect(fix?.workflowLinkedThreadId).toBeDefined();
        expect(publish?.workflowLinkedThreadId).toBe(fix?.workflowLinkedThreadId);
      }
      await vi.waitFor(() => expect(run()?.ended).toBeDefined(), WAIT);

      expect(publishSeen).toBe(choice === "Open");
      expect(run()?.steps.filter(({ kind }) => kind === "agent")).toHaveLength(turns);
      expect(host.provider.errors).toEqual([]);
      if (choice === "Hold") {
        expect(run()?.ended?.payload).toMatchObject({
          outcome: "stopped",
          reason: "The fix stays local.",
        });
        expect(host.provider.requests).toHaveLength(2);
      } else if (choice === "Open") {
        expect(run()?.ended?.payload).toMatchObject({
          outcome: "completed",
          value: {
            summary: SUMMARY,
            pullRequest: URL,
            checks: { signal: "checks-settled", at: OBSERVED_AT },
          },
        });
        expect(host.provider.requests).toHaveLength(3);
      } else {
        expect(run()?.ended?.payload).toMatchObject({
          outcome: "completed",
          value: { status: "passed" },
        });
        expect(host.provider.requests).toHaveLength(0);
      }
      expect(links.listForProject(projectId)).toHaveLength(choice === "Open" ? 1 : 0);
    },
    90_000,
  );
});
