import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AutomationBindingReceipt,
  decodeThreadId,
  decodeEventActor,
  decodeProjectId,
  decodeUtcTimestamp,
  LOCAL_HOST_ID,
} from "@octant/contracts";
import {
  decodeScriptedWorkflowProposedSchedules,
  decodeScriptedWorkflowTriggerChoices,
} from "@octant/contracts/scripted-workflow-triggers";
import { resolveAutomationLocalMinute } from "@octant/domain";
import { writingWorkflowsSkillContent } from "@octant/plugin-host/bundled-skills";
import { Schema } from "effect";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AutomationCommandService } from "../automation/automationCommandService";
import { AutomationDispatchService } from "../automation/automationDispatchService";
import { AutomationEventStore } from "../automation/automationEventStore";
import { AutomationSchedulerService } from "../automation/automationSchedulerService";
import { unavailableAutomationFolderDispatchPort } from "../automation/automationTestFixtures";
import { codeWorktreeReceiptId } from "../automation/threadRoutineDraft";
import {
  CodeProjectPullRequestSwitchService,
  type PullRequestObservationDemand,
} from "../checkout/codeProjectPullRequestSwitchService";
import type { ForgePullRequestSwitchObservation } from "../checkout/forgePullRequestPorts";
import { createManagedWorktreeNodePorts } from "../checkout/managedWorktreeNodePorts";
import { PullRequestLinkService } from "../checkout/pullRequestLinkService";
import { RepositoryTestProcessPort } from "../checkout/repositoryTestProcessPort";
import { deriveExistingWorktreeCheckoutId } from "../checkout/repositoryIdentity";
import {
  createWorkflowPullRequestObservation,
  type ScriptedWorkflowPullRequestPort,
} from "../checkout/workflowPullRequestObservation";
import { ScriptedWorkflowBindings } from "./scriptedWorkflowBindings";
import { createScriptedWorkflowCommandPort } from "./scriptedWorkflowCommandPort";
import {
  scriptedWorkflowNewThreadId,
  scriptedWorkflowThreadLinkId,
} from "./scriptedWorkflowEventStore";
import { RealWorkflowHost, submitOutput } from "./scriptedWorkflowRealHost.test-support";
import {
  checkWorkflowTriggerInput,
  workflowRunTriggerLabel,
  workflowTriggerOrigin,
} from "./scriptedWorkflowTriggerStart";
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
const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const TEST_OUTPUT = "weekday fixture executed";
const timestampAfter = (at: string, milliseconds: number) =>
  decodeUtcTimestamp(new Date(Date.parse(at) + milliseconds).toISOString());
const SIGNAL = new AbortController().signal;
const WAIT = { timeout: 25_000, interval: 25 } as const;
const SOURCE = recipesOf(writingWorkflowsSkillContent()).find(({ name }) => name === NAME)?.source;
if (SOURCE === undefined) throw new Error("The skill has no weekday test recipe.");

function commandPort(host: RealWorkflowHost) {
  const directory = (name: string) => {
    const path = join(host.directory, name);
    mkdirSync(path);
    return realpathSync(path);
  };
  const scriptDirectory = directory("workflow-shell-scripts");
  const commandProcess = new RepositoryTestProcessPort({
    temporaryDirectory: directory("workflow-shell-work"),
    receiptDirectory: directory("workflow-shell-receipts"),
    harnessShellScriptDirectory: scriptDirectory,
    confinement: { prepare: ({ executable, args }) => ({ command: executable, args }) },
  });
  return createScriptedWorkflowCommandPort({
    location: ({ projectId, threadId }) => {
      if (projectId !== host.checkoutProjectId || threadId !== undefined) return;
      const project = host.boot.persistence.readProject(decodeProjectId(projectId));
      if (project?.type !== "code" || project.lifecycle !== "active") return;
      return {
        mode: "code",
        root: project.binding.canonicalRoot,
        extraRoots: [],
        strict: false,
        keepSandbox: false,
        servers: [],
      };
    },
    egress: undefined,
    shell: () => ({
      scriptDirectory,
      process: commandProcess,
      cloudCliEnvironment: async () => ({}),
    }),
  });
}

function bindScheduler(host: RealWorkflowHost, now: () => ReturnType<typeof decodeUtcTimestamp>) {
  const { persistence, engine } = host.boot;
  const workflows = host.toolService;
  const projection = persistence.automationProjection;
  const store = new AutomationEventStore({
    journal: engine.host.journal,
    uuid: randomUUID,
    actor: decodeEventActor({ kind: "local-user", actorId: host.windowId }),
  });
  const commands = new AutomationCommandService({
    store,
    projection,
    hostId: LOCAL_HOST_ID,
    clock: now,
  });
  const { repository } = createManagedWorktreeNodePorts();
  const unexpectedThreadDispatch = () => {
    throw new Error("A workflow occurrence must use the workflow handoff.");
  };
  const dispatches: Promise<void>[] = [];
  const dispatch = new AutomationDispatchService({
    store,
    projection,
    now,
    code: {
      createApprovalGatedThread: async () => unexpectedThreadDispatch(),
      startOrRecoverFirstTurn: async () => unexpectedThreadDispatch(),
    },
    work: unavailableAutomationFolderDispatchPort(),
    capacity: { admit: unexpectedThreadDispatch },
    resolveFacts: unexpectedThreadDispatch,
    schedule: (work) => {
      dispatches.push(work());
    },
    prepareWorkflow: async (definition, occurrence) => {
      const { definitionId, revisionId, name, generation } = definition.workflow;
      const projectId = String(definition.projectId);
      const current = () => {
        const workflow = engine.store.projection.definition(String(definitionId));
        return (
          workflow?.active === true &&
          workflow.enabled?.projectId === definition.projectId &&
          workflow.enabled.revisionId === revisionId &&
          workflow.triggerPlan?.generation === generation &&
          projection.getRun(occurrence.id)?.version === occurrence.version
        );
      };
      const approved = engine.store.projection.definition(String(definitionId))?.enabled;
      if (
        approved === undefined ||
        !current() ||
        (await workflows.definitions.readTriggerSource(projectId, name, approved.sourceDigest)) !==
          "readable"
      ) {
        return {
          kind: "refused",
          reason: "workflow-not-enabled",
          message: "The reviewed workflow is unavailable.",
        };
      }
      const origin = workflowTriggerOrigin(occurrence);
      const input = checkWorkflowTriggerInput(
        approved.declaration,
        occurrence.definitionSnapshot.workflow?.input ?? {},
      );
      if (origin === undefined || input.status !== "valid") {
        return {
          kind: "refused",
          reason: "dispatch-failed",
          message: "The occurrence has no valid workflow input.",
        };
      }
      return {
        kind: "ready",
        commit: (complete) =>
          current()
            ? engine.driver.handoffTrigger({
                occurrenceId: String(occurrence.id),
                projectId,
                definitionId: String(definitionId),
                revisionId: String(revisionId),
                input: input.input,
                origin,
                triggerLabel: workflowRunTriggerLabel(occurrence.definitionSnapshot.trigger),
                complete,
              })
            : "authority-mismatch",
      };
    },
  });
  const scheduler = new AutomationSchedulerService({ store, projection, now, dispatch });
  workflows.service.bindRoutineTriggers(
    new ScriptedWorkflowBindings({
      workflows: engine.store.projection,
      routines: projection,
      store,
      now,
      wake: () => undefined,
      execute: (...args) => commands.executeWorkflowBinding(...args),
      prepareFile: async () => undefined,
      prepareEvent: async () => undefined,
      prepareFinish: async () => undefined,
      prepareRearm: async () => {
        throw new Error("The weekday workflow has no file binding.");
      },
      projectBinding: async (id) => {
        const projectId = decodeProjectId(id);
        const project = persistence.readProject(projectId);
        if (project?.type !== "code" || project.lifecycle !== "active") return;
        const bindingRevisionId = project.bindingHistory.at(-1)?.revisionId;
        if (bindingRevisionId === undefined) return;
        const canonicalRoot = project.binding.canonicalRoot;
        const facts = await repository.observe(canonicalRoot, SIGNAL);
        if (facts.status !== "available" || facts.repositoryRoot !== canonicalRoot) return;
        const identity = {
          projectId: id,
          bindingRevisionId,
          canonicalRoot,
          repositoryId: facts.repositoryId,
        };
        const checkoutId = deriveExistingWorktreeCheckoutId(identity);
        const base = { hostId: LOCAL_HOST_ID, projectId, projectVersion: project.version };
        return {
          ...base,
          mode: "code",
          binding: Schema.decodeUnknownSync(AutomationBindingReceipt)({
            ...base,
            kind: "code",
            bindingRevisionId,
            repositoryId: facts.repositoryId,
            checkoutId,
            worktreeReceiptId: codeWorktreeReceiptId({ ...identity, checkoutId }),
          }),
        };
      },
    }),
  );
  return { projection, scheduler, dispatches };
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
      const dueAt = resolveAutomationLocalMinute("2026-12-14T07:00", TIME_ZONE);
      if (dueAt === undefined) throw new Error("Expected Monday 07:00 in the host time zone.");
      let time = timestampAfter(dueAt, -1000);
      const now = () => time;
      host.clock = now;
      host.commands = commandPort(host);
      let port: ReturnType<typeof createWorkflowPullRequestObservation> | undefined;
      function pullRequests() {
        if (port === undefined) throw new Error("The fixture's forge is not ready.");
        return port;
      }
      const pin = vi.fn<ScriptedWorkflowPullRequestPort["pin"]>((...args) =>
        pullRequests().pin(...args),
      );
      host.pullRequests = {
        threadInProject: (...args) => pullRequests().threadInProject(...args),
        pin,
        authorize: (...args) => pullRequests().authorize(...args),
        demand: (demand: PullRequestObservationDemand) => pullRequests().demand(demand),
        release: (key) => port?.release(key),
      };
      await host.start();
      const projectId = decodeProjectId(host.checkoutProjectId);
      host.otherProjectRoots.set(host.checkoutProjectId, host.codeRoot);
      const workflows = host.toolService;
      workflows.held.add(host.checkoutProjectId);
      const { projection, scheduler, dispatches } = bindScheduler(host, now);
      const runsFile = join(host.codeRoot, "weekday-runs.log");
      writeFileSync(
        join(host.codeRoot, "package.json"),
        JSON.stringify({
          scripts: {
            test: `printf 'ran\n' >> weekday-runs.log; printf '%s\n' '${TEST_OUTPUT}'; exit ${exitCode}`,
          },
        }),
      );

      const links = new PullRequestLinkService({
        journal: host.engine.host.journal,
        uuid: randomUUID,
      });
      let snapshot = observed("pending");
      const observe = vi.fn(async () => snapshot);
      const switches = new CodeProjectPullRequestSwitchService({
        journal: host.engine.host.journal,
        clock: now,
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
        readThread: host.boot.persistence.readThreadWithCheckout,
        links,
        poller: switches,
      });
      let runId: string;
      let publishSeen = false;
      host.provider.respond = async (request) => {
        if (request.userMessages.some((text) => text.includes(PUBLISH_BRIEF))) {
          // The scripted provider's publish turn makes the fake forge's PR
          // visible through the same durable link registry the workflow reads.
          publishSeen = true;
          const thread = scriptedWorkflowNewThreadId(runId, 2, 1);
          expect(
            host.engine.store.projection.link(scriptedWorkflowThreadLinkId(runId, 2, 1)),
          ).toMatchObject({ workflowLinkedThreadId: thread });
          await links.recordObservation({
            projectId,
            host: REPOSITORY.host,
            repositoryOwner: REPOSITORY.owner,
            repositoryName: REPOSITORY.name,
            number: PIN.number,
            url: URL,
            pullRequestNodeId: "PR_7",
            threadIds: [decodeThreadId(thread)],
          });
          return { kind: "text", text: URL };
        }
        return request.toolResults.length > 0
          ? { kind: "text", text: "Fixed it." }
          : submitOutput({ summary: SUMMARY });
      };

      await workflows.write(NAME, SOURCE, host.checkoutProjectId);
      // The credential-free shell fixture runs at Full access without an egress proxy.
      const choices = { ...workflows.choices, level: "full-access" as const };
      const principal = { kind: "local-user" } as const;
      expect(
        await workflows.definitions.validate({
          projectId: host.checkoutProjectId,
          name: NAME,
          principal,
          choices,
        }),
      ).toMatchObject({ status: "valid" });
      const review = await workflows.definitions.review(host.checkoutProjectId, NAME, {
        principal,
        choices,
      });
      if (
        review.status !== "reviewed" ||
        review.declaration.status !== "described" ||
        review.facts.status !== "read"
      ) {
        throw new Error(`The weekday recipe could not be reviewed: ${JSON.stringify(review)}`);
      }
      expect(review.source).toBe(SOURCE);
      expect(review.declaration.declaration).toMatchObject({
        commands: { tests: { run: "bun run test", timeout: "20 minutes" } },
      });
      const { triggers } = Schema.decodeUnknownSync(Schema.Struct({ triggers: Schema.Unknown }))(
        review.declaration.declaration,
      );
      const proposed = decodeScriptedWorkflowProposedSchedules(triggers);
      expect(proposed).toEqual([
        { kind: "weekly-local", weekdays: [1, 2, 3, 4, 5], localTime: "07:00" },
      ]);
      const enabled = await workflows.service.enable(workflows.window, {
        projectId: host.checkoutProjectId,
        name: NAME,
        sourceDigest: review.file.digest,
        declarationDigest: review.declaration.digest,
        factsDigest: review.facts.factsDigest,
        choices,
        commandsReviewed: true,
        triggers: decodeScriptedWorkflowTriggerChoices(proposed.map((trigger) => ({ trigger }))),
        commandId: randomUUID(),
      });
      if (enabled.status !== "enabled")
        throw new Error(`Enable refused: ${JSON.stringify(enabled)}`);
      const [routine] = projection.listDefinitions();
      expect(routine).toMatchObject({
        targetPolicy: "workflow-run",
        workflow: {
          definitionId: enabled.definitionId,
          revisionId: enabled.revisionId,
          name: NAME,
        },
        trigger: {
          kind: "weekly-local",
          weekdays: [1, 2, 3, 4, 5],
          localTime: "07:00",
          timeZone: TIME_ZONE,
        },
        nextDueAt: dueAt,
      });
      if (routine === undefined) throw new Error("Enable did not bind the weekday schedule.");
      expect(scheduler.runPass()).toMatchObject({
        errors: [],
        claimedRunIds: [],
        nextWakeAt: dueAt,
      });
      time = dueAt;
      const pass = scheduler.runPass();
      expect(pass.errors).toEqual([]);
      expect(pass.claimedRunIds).toHaveLength(1);
      const [occurrenceId] = pass.claimedRunIds;
      if (occurrenceId === undefined)
        throw new Error("The due schedule did not claim an occurrence.");
      await Promise.all(dispatches);
      const occurrence = projection.getRun(occurrenceId);
      expect(occurrence).toMatchObject({
        lifecycle: "completed",
        occurrence: { kind: "scheduled", triggerKind: "weekly-local", scheduledAt: dueAt },
      });
      expect(occurrence?.threadId).toBeUndefined();
      if (occurrence?.workflowHandoff === undefined) {
        throw new Error(
          `The scheduler occurrence did not start a workflow: ${JSON.stringify(occurrence)}`,
        );
      }
      runId = String(occurrence.workflowHandoff.workflowRunId);
      expect(scheduler.runPass().claimedRunIds).toEqual([]);
      expect(host.engine.store.projection.runIds()).toEqual([runId]);
      const run = () => host.engine.store.readRun(runId);
      expect(run()?.started).toMatchObject({
        revisionId: enabled.revisionId,
        origin: "trigger",
        triggerOrigin: { kind: "trigger", trigger: "weekly-local", scheduledAt: dueAt },
      });
      expect(run()?.outsideContent).toBe(false);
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
      const observedAt = timestampAfter(dueAt, 120_000);
      if (choice === "Open") {
        await vi.waitFor(() => expect(switches.watching).toBe(true), WAIT);
        expect(
          workflows.service.run({ kind: "person", principal: workflows.window }, runId),
        ).toMatchObject({
          status: "found",
          run: { waiting: { on: "pull-request" } },
          waits: [{ kind: "pull-request", until: "checks-settled", pullRequest: PIN }],
        });
        time = timestampAfter(dueAt, 60_000);
        await switches.tick(SIGNAL);
        expect(observe).toHaveBeenCalledExactlyOnceWith(
          { ...PIN, projectId },
          expect.any(AbortSignal),
          {
            failures: false,
            activity: true,
            waitEvidence: true,
          },
        );
        expect(run()?.ended).toBeUndefined();
        expect(host.provider.requests).toHaveLength(3);
        const markBeforeSettlement = run()?.outsideContentVersion;
        time = observedAt;
        snapshot = observed("passed");
        await switches.tick(SIGNAL);
        expect(run()?.outsideContentVersion).toBe(markBeforeSettlement);
        expect(
          run()?.steps.find(({ name }) => name === "wait-for-checks")?.attempts[0],
        ).toMatchObject({
          pullRequestPin: { ...PIN, nodeId: "PR_7" },
          pullRequestEvidence: {
            kind: "matched",
            until: "checks-settled",
            observedAt,
            at: observedAt,
          },
        });
        expect(switches.watching).toBe(false);
        const fix = host.engine.store.projection.link(scriptedWorkflowThreadLinkId(runId, 2, 1));
        const publish = host.engine.store.projection.link(
          scriptedWorkflowThreadLinkId(runId, 4, 1),
        );
        const expectedThread = scriptedWorkflowNewThreadId(runId, 2, 1);
        expect(fix?.workflowLinkedThreadId).toBe(expectedThread);
        expect(publish?.workflowLinkedThreadId).toBe(expectedThread);
        expect(pin).toHaveBeenCalledExactlyOnceWith(projectId, {
          threadId: decodeThreadId(expectedThread),
        });
        expect(links.listForThread(decodeThreadId(expectedThread))).toMatchObject([
          { number: PIN.number, url: URL },
        ]);
      }
      await vi.waitFor(() => expect(run()?.ended).toBeDefined(), WAIT);

      expect(run()?.steps[0]).toMatchObject({
        kind: "command",
        name: "run-tests",
        attempts: [
          {
            command: {
              progress: {
                stage: "ended",
                outsideContent: false,
                result: {
                  termination: "exited",
                  exitCode,
                  output: expect.stringContaining(TEST_OUTPUT),
                  cleanupUncertain: false,
                },
              },
            },
          },
        ],
      });
      expect(readFileSync(runsFile, "utf8")).toBe("ran\n");
      expect(run()?.outsideContentVersion).toBeUndefined();
      expect(run()?.agentTurnsReserved).toBe(turns);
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
            checks: { signal: "checks-settled", at: observedAt },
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
      if (choice !== "Open") {
        expect(pin).not.toHaveBeenCalled();
        expect(observe).not.toHaveBeenCalled();
      }
    },
    90_000,
  );
});
