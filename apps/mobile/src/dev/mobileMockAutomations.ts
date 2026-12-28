import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  LOCAL_HOST_ID,
  decodeAutomationThreadDefinition,
  decodeAutomationRun,
  deriveAutomationOccurrenceKey,
  type AutomationRun,
  type AutomationSummary,
  type AutomationThreadDefinition,
  type AutomationTrigger,
  type ProjectSummary,
  type UtcTimestamp,
} from "@octant/contracts";
import { decodeAgentProfile } from "@octant/contracts/agent-profile";
import {
  buildAutomationDraft,
  type AutomationTriggerFormValue,
} from "@octant/domain/automation-center-model";
import {
  buildAutomationEditorCatalog,
  type PreparedCodeCheckoutFact,
} from "@octant/domain/automation-editor-catalog";
import {
  buildAutomationWeeklyResolution,
  resolveNextAutomationOccurrence,
} from "@octant/domain/automation-policy";
import type { SampleClock } from "./sampleClock";

const ACTOR_ID = "92000000-0000-4000-8000-000000000001";
const WINDOW = {
  kind: "local-window",
  windowId: "sample-window",
  capabilityGeneration: 0,
} as const;
/** A run the person starts in the sample is done after this long, as a short task would be. */
const SAMPLE_RUN_MS = 20_000;
const ACTIVE: ReadonlySet<AutomationRun["lifecycle"]> = new Set([
  "queued",
  "awaiting-confirmation",
  "dispatching",
  "running",
  "waiting",
]);

interface MockAutomationIds {
  readonly studioHostId: string;
  readonly travelHostId: string;
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly codeCheckout: PreparedCodeCheckoutFact["checkout"];
  /** Threads the sample computers hold, so opening a run opens one. */
  readonly folderThreadId: string;
  readonly checkoutThreadId: string;
}

interface SeededRun {
  readonly lifecycle: AutomationRun["lifecycle"];
  readonly failure?: string;
  readonly reported?: { readonly outcome: string; readonly summary: string };
}

interface Seed {
  readonly name: string;
  readonly task: string;
  readonly mode: typeof THREAD_ROUTE.folder | typeof THREAD_ROUTE.checkout;
  readonly trigger: AutomationTriggerFormValue;
  readonly lifecycle?: "paused" | "archived";
  readonly blockedReason?: "provider-capability-mismatch";
  /** Oldest first; each stands on one of the schedule's own past times. */
  readonly runs?: ReadonlyArray<SeededRun>;
}

interface Held {
  automation: AutomationThreadDefinition;
  /** Newest first. */
  runs: AutomationRun[];
}

const DONE = { lifecycle: "completed" } as const;

function seedsFor(hostId: string, ids: MockAutomationIds, clock: SampleClock, timeZone: string) {
  const weekly = (weekdays: ReadonlyArray<number>, localTime: string) =>
    ({ kind: "weekly-local", weekdays, localTime, timeZone }) as AutomationTriggerFormValue;
  const once = (minutesAgo: number): AutomationTriggerFormValue => ({
    kind: "once",
    scheduledAt: clock.ago(minutesAgo),
  });
  const studio: ReadonlyArray<Seed> = [
    {
      name: "Morning summary",
      task: "Read what changed since yesterday and write a five-line summary in notes/today.md.",
      mode: THREAD_ROUTE.folder,
      trigger: weekly([1, 2, 3, 4, 5], "08:00"),
      runs: [
        DONE,
        DONE,
        {
          lifecycle: "completed",
          reported: { outcome: "succeeded", summary: "Wrote notes/today.md with five lines." },
        },
      ],
    },
    {
      name: "Nightly dependency check",
      task: "Check for dependency updates, run the tests and open a pull request if they pass.",
      mode: THREAD_ROUTE.checkout,
      trigger: weekly([1, 2, 3, 4, 5, 6, 7], "02:00"),
      runs: [
        DONE,
        DONE,
        { lifecycle: "failed", failure: "The repository could not be reached, so nothing ran." },
      ],
    },
    {
      name: "Send the launch update",
      task: "Post the launch status to the team page.",
      mode: THREAD_ROUTE.folder,
      trigger: once(90),
      runs: [{ lifecycle: "awaiting-confirmation" }],
    },
    {
      name: "Watch the export job",
      task: "Look at the newest export log and say whether it finished.",
      mode: THREAD_ROUTE.folder,
      trigger: {
        kind: "interval",
        intervalMinutes: 60,
        anchorAt: clock.ago(60 * 24 * 4 + 4),
      } as AutomationTriggerFormValue,
      runs: [DONE, DONE, DONE, { lifecycle: "running" }],
    },
    {
      name: "Release notes draft",
      task: "Draft release notes from the week's merged pull requests.",
      mode: THREAD_ROUTE.checkout,
      trigger: weekly([5], "15:00"),
      lifecycle: "paused",
      runs: [DONE],
    },
    {
      name: "Chase the venue deposit",
      task: "Check whether the venue deposit was approved.",
      mode: THREAD_ROUTE.folder,
      trigger: once(60 * 26),
      runs: [DONE],
    },
    {
      name: "Old stand-up notes",
      task: "Collect the stand-up notes.",
      mode: THREAD_ROUTE.folder,
      trigger: weekly([1], "10:00"),
      lifecycle: "archived",
    },
  ];
  const travel: ReadonlyArray<Seed> = [
    {
      name: "Monday cost report",
      task: "Summarise last week's costs in reports/costs.md.",
      mode: THREAD_ROUTE.folder,
      trigger: weekly([1], "09:00"),
    },
    {
      name: "Tidy old branches",
      task: "List branches merged more than a month ago.",
      mode: THREAD_ROUTE.checkout,
      trigger: weekly([7], "18:00"),
      lifecycle: "paused",
      blockedReason: "provider-capability-mismatch",
      runs: [DONE],
    },
  ];
  return hostId === ids.studioHostId ? studio : hostId === ids.travelHostId ? travel : [];
}

/** The sample computers' automations: listed, opened, made, changed and run without a computer. */
export function createMockAutomations(hostId: string, ids: MockAutomationIds, clock: SampleClock) {
  const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
  const hostNumber = hostId === ids.studioHostId ? 1 : 2;
  let made = 0;
  const id = (kind: number) =>
    `9${kind}000000-0000-4000-800${hostNumber}-${String((made += 1)).padStart(12, "0")}`;
  const json = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), {
      status,
      headers: { "content-type": "application/json" },
    });

  const profile = decodeAgentProfile({
    id: "91000000-0000-4000-8000-000000000001",
    displayName: "Standard",
    approvedSkillIds: [],
    toolConstraints: [],
    modelConstraints: [],
    defaultExecutionPolicy: "approval-gated",
    defaultPermissionPersistence: "current-session",
    compatibleModes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    version: 1,
    createdAt: clock.earlier,
    updatedAt: clock.earlier,
  });
  const choices = [{ providerInstanceId: ids.providerInstanceId, modelId: ids.modelId }];
  const catalog = buildAutomationEditorCatalog({
    hostId: String(LOCAL_HOST_ID),
    hostLabel: "Sample",
    actorId: ACTOR_ID,
    projects: ids.projects,
    profiles: [profile],
    providerChoicesByMode: {
      [THREAD_ROUTE.text]: choices,
      [THREAD_ROUTE.folder]: choices,
      [THREAD_ROUTE.checkout]: choices,
    },
    preparedCodeCheckouts: ids.projects.flatMap((project) =>
      project.type === THREAD_ROUTE.checkout
        ? [
            {
              projectId: project.id,
              bindingRevisionId: project.bindingRevisionId,
              checkout: ids.codeCheckout,
            },
          ]
        : [],
    ),
  });

  /** When an automation runs next, as a computer reckons it. */
  const due = (trigger: AutomationTrigger, after: string) => {
    if (trigger.kind === "once") {
      return trigger.scheduledAt > after ? { nextDueAt: trigger.scheduledAt } : { nextDueAt: null };
    }
    const nextDueAt = resolveNextAutomationOccurrence({ trigger, after: after as UtcTimestamp });
    if (nextDueAt === undefined) return { nextDueAt: null };
    return trigger.kind === "weekly-local"
      ? {
          nextDueAt,
          nextDueResolution: buildAutomationWeeklyResolution({ trigger, scheduledAt: nextDueAt }),
        }
      : { nextDueAt };
  };

  /** The schedule's own last `count` times before the sample was made, oldest first. */
  const pastTimes = (trigger: AutomationTrigger, count: number): ReadonlyArray<string> => {
    if (trigger.kind === "once") return [trigger.scheduledAt];
    const days = trigger.kind === "interval" ? 1 : 7 * (count + 1);
    const times: string[] = [];
    let after = clock.ago(days * 24 * 60);
    for (;;) {
      const next = resolveNextAutomationOccurrence({ trigger, after: after as UtcTimestamp });
      if (next === undefined || next > clock.now) break;
      times.push(next);
      after = next;
    }
    return times.slice(-count);
  };

  /** What a run holds once its thread took the task. */
  const launch = (
    mode: string,
    firstTurnRequestId: string,
    authoritySnapshot: object,
    at: string,
  ) => {
    const threadId = mode === THREAD_ROUTE.checkout ? ids.checkoutThreadId : ids.folderThreadId;
    return {
      threadId,
      dispatchIntent: {
        firstTurnRequestId,
        threadId,
        authoritySnapshot,
        promptDigest: "sample-prompt",
        recordedAt: at,
      },
      firstTurnAcceptance: { firstTurnRequestId, runtimeReceipt: "sample-receipt", acceptedAt: at },
    };
  };

  const buildRun = (
    automation: AutomationThreadDefinition,
    run: SeededRun & { readonly retryOf?: string },
    at: string,
    scheduled: boolean,
  ): AutomationRun => {
    const { trigger } = automation;
    const occurrence = scheduled
      ? {
          kind: "scheduled",
          automationId: automation.id,
          definitionRevision: automation.definitionRevision,
          triggerKind: trigger.kind,
          scheduledAt: at,
          ...(trigger.kind === "weekly-local"
            ? {
                resolutionEvidence: buildAutomationWeeklyResolution({
                  trigger,
                  scheduledAt: at as UtcTimestamp,
                }),
              }
            : {}),
        }
      : {
          kind: "manual",
          automationId: automation.id,
          definitionRevision: automation.definitionRevision,
          runNowRequestId: id(5),
          ...(run.retryOf === undefined ? {} : { retryOfRunId: run.retryOf }),
        };
    const { authorityProfile } = automation;
    const authoritySnapshot = {
      profileId: authorityProfile.profileId,
      profileVersion: authorityProfile.profileVersion,
      requested: authorityProfile.requested,
      effective: authorityProfile.effective,
      effectiveAuthorityDigest: authorityProfile.effectiveAuthorityDigest,
      capturedAt: at,
    };
    const firstTurnRequestId = id(6);
    const launched = run.lifecycle === "running" || run.lifecycle === "completed";
    const ended = ["completed", "failed", "cancelled"].includes(run.lifecycle);
    return decodeAutomationRun({
      id: id(4),
      automationId: automation.id,
      occurrence,
      occurrenceKey: deriveAutomationOccurrenceKey(occurrence as never),
      scheduledAt: scheduled ? at : null,
      claimedAt: at,
      definitionSnapshot: {
        automationId: automation.id,
        definitionRevision: automation.definitionRevision,
        displayName: automation.displayName,
        taskPrompt: automation.taskPrompt,
        hostId: automation.hostId,
        mode: automation.mode,
        projectId: automation.projectId,
        projectVersion: automation.projectVersion,
        binding: automation.binding,
        executionProfile: automation.executionProfile,
        authorityProfile,
        deliveryTarget: automation.deliveryTarget,
        trigger,
        missedRunPolicy: automation.missedRunPolicy,
        targetPolicy: automation.targetPolicy,
      },
      authoritySnapshot,
      ...(launched ? launch(automation.mode, firstTurnRequestId, authoritySnapshot, at) : {}),
      firstTurnRequestId,
      lifecycle: run.lifecycle,
      ...(run.failure === undefined
        ? {}
        : { failure: { reason: "runtime-failed", message: run.failure } }),
      ...(run.reported === undefined
        ? {}
        : { reportedResult: { ...run.reported, reportedAt: at } }),
      notificationRefs: [],
      ...(ended ? { completedAt: at } : {}),
      version: 1,
      createdAt: at,
      updatedAt: at,
    });
  };

  const seeded = (seed: Seed): Held => {
    const project = catalog.projects.find((option) => option.mode === seed.mode);
    const made = buildAutomationDraft({
      displayName: seed.name,
      taskPrompt: seed.task,
      hostId: String(LOCAL_HOST_ID),
      mode: seed.mode,
      project,
      executionProfile: catalog.executionProfiles.find(
        (option) => option.receipt.projectId === project?.projectId,
      )?.receipt,
      authorityProfile: catalog.authorityProfiles[0]?.receipt,
      trigger: seed.trigger,
      missedRunPolicy: "skip",
      runConfirmed: true,
      actorId: ACTOR_ID,
      now: clock.earlier,
      generateId: () => id(3),
    });
    if (made.kind === "invalid") {
      throw new Error(`Sample automation ${seed.name}: ${made.issues.join(" ")}`);
    }
    const lifecycle = seed.lifecycle ?? "enabled";
    const automation = decodeAutomationThreadDefinition({
      ...made.draft,
      id: id(0),
      lifecycle,
      ...(seed.blockedReason === undefined ? {} : { blockedReason: seed.blockedReason }),
      definitionRevision: 1,
      ...(lifecycle === "enabled" ? due(made.draft.trigger, clock.now) : { nextDueAt: null }),
      createdBy: WINDOW,
      updatedBy: WINDOW,
      version: 1,
      createdAt: clock.earlier,
      updatedAt: clock.earlier,
    });
    const runs = seed.runs ?? [];
    const times = pastTimes(automation.trigger, runs.length);
    return {
      automation,
      runs: runs
        .flatMap((run, index) => {
          const at = times[times.length - runs.length + index];
          return at === undefined ? [] : [buildRun(automation, run, at, true)];
        })
        .reverse(),
    };
  };

  const held = new Map<string, Held>();
  for (const seed of seedsFor(hostId, ids, clock, timeZone)) {
    const entry = seeded(seed);
    held.set(String(entry.automation.id), entry);
  }
  const startedHere = new Set<string>();
  const change = (entry: Held, fields: object, at: string) => {
    entry.automation = decodeAutomationThreadDefinition({
      ...entry.automation,
      ...fields,
      version: entry.automation.version + 1,
      updatedAt: at,
    });
    return entry.automation;
  };
  const replaceRun = (entry: Held, runId: string, lifecycle: AutomationRun["lifecycle"]) => {
    const previous = entry.runs.find((run) => String(run.id) === runId);
    if (previous === undefined) return undefined;
    const at = clock.stamp();
    const started =
      lifecycle === "running" && previous.authoritySnapshot !== undefined
        ? launch(
            entry.automation.mode,
            String(previous.firstTurnRequestId),
            previous.authoritySnapshot,
            at,
          )
        : {};
    const next = decodeAutomationRun({
      ...previous,
      ...started,
      lifecycle,
      ...(lifecycle === "running" ? {} : { completedAt: at }),
      version: previous.version + 1,
      updatedAt: at,
    });
    entry.runs = entry.runs.map((run) => (run === previous ? next : run));
    return next;
  };
  const settleRuns = () => {
    for (const entry of held.values()) {
      for (const run of entry.runs) {
        const started = startedHere.has(String(run.id));
        const age = Date.parse(clock.stamp()) - Date.parse(run.updatedAt);
        if (started && run.lifecycle === "running" && age >= SAMPLE_RUN_MS) {
          replaceRun(entry, String(run.id), "completed");
        }
      }
    }
  };

  const summary = ({ automation, runs }: Held): AutomationSummary => ({
    id: automation.id,
    displayName: automation.displayName,
    hostId: automation.hostId,
    mode: automation.mode,
    projectId: automation.projectId,
    lifecycle: automation.lifecycle,
    ...(automation.blockedReason === undefined ? {} : { blockedReason: automation.blockedReason }),
    definitionRevision: automation.definitionRevision,
    trigger: automation.trigger,
    nextDueAt: automation.nextDueAt,
    ...(runs[0] === undefined ? {} : { latestRunLifecycle: runs[0].lifecycle }),
    recentRuns: runs
      .slice(0, 7)
      .map((run) => ({ lifecycle: run.lifecycle, at: run.claimedAt }))
      .reverse(),
    targetPolicy: automation.targetPolicy,
    version: automation.version,
    updatedAt: automation.updatedAt,
  });

  const refused = (reason: string, message: string) =>
    json({ kind: "automation-command-failed", reason, message });

  const execute = (command: Record<string, unknown>): Response => {
    const at = clock.stamp();
    const automationId = String(command.automationId);
    if (command.kind === "create-automation") {
      const definition = command.definition as Pick<AutomationThreadDefinition, "trigger">;
      const paused = command.initialLifecycle === "paused";
      const automation = decodeAutomationThreadDefinition({
        ...definition,
        id: automationId,
        lifecycle: paused ? "paused" : "enabled",
        definitionRevision: 1,
        ...(paused ? { nextDueAt: null } : due(definition.trigger, at)),
        ...(command.targetThreadId === undefined ? {} : { originThreadId: command.targetThreadId }),
        createdBy: WINDOW,
        updatedBy: WINDOW,
        version: 1,
        createdAt: at,
        updatedAt: at,
      });
      held.set(automationId, { automation, runs: [] });
      return json({ kind: "automation-created", automation });
    }
    const entry = held.get(automationId);
    if (entry === undefined) return refused("not-found", "That automation is no longer here.");
    const { automation } = entry;
    if (command.expectedVersion !== automation.version) {
      return refused("stale-version", "The automation changed since it was read.");
    }
    // A schedule's evidence belongs to the time it was reckoned for.
    const { nextDueResolution: _resolution, blockedReason: _blocked, ...base } = automation;
    const runId = String(command.runId);
    switch (command.kind) {
      case "update-automation": {
        const definition = command.definition as Pick<AutomationThreadDefinition, "trigger">;
        const { id: automationKept, lifecycle, createdBy, createdAt, version } = automation;
        entry.automation = decodeAutomationThreadDefinition({
          ...definition,
          id: automationKept,
          lifecycle,
          definitionRevision: automation.definitionRevision + 1,
          ...(lifecycle === "enabled" ? due(definition.trigger, at) : { nextDueAt: null }),
          ...(command.targetThreadId === undefined
            ? automation.originThreadId === undefined
              ? {}
              : { originThreadId: automation.originThreadId }
            : { originThreadId: command.targetThreadId }),
          createdBy,
          createdAt,
          updatedBy: WINDOW,
          version: version + 1,
          updatedAt: at,
        });
        return json({ kind: "automation-updated", automation: entry.automation });
      }
      case "pause-automation":
      case "archive-automation":
        entry.automation = base as AutomationThreadDefinition;
        return json({
          kind: command.kind === "pause-automation" ? "automation-paused" : "automation-archived",
          automation: change(
            entry,
            {
              lifecycle: command.kind === "pause-automation" ? "paused" : "archived",
              nextDueAt: null,
            },
            at,
          ),
        });
      case "resume-automation":
        entry.automation = base as AutomationThreadDefinition;
        return json({
          kind: "automation-resumed",
          automation: change(entry, { lifecycle: "enabled", ...due(automation.trigger, at) }, at),
        });
      case "run-now-automation": {
        const active = entry.runs.find((run) => ACTIVE.has(run.lifecycle));
        if (active !== undefined) {
          return json({
            kind: "automation-run-active-conflict",
            automationId,
            runId: active.id,
            lifecycle: active.lifecycle,
          });
        }
        const run = buildRun(
          automation,
          {
            lifecycle: "running",
            ...(command.retryRunId === undefined ? {} : { retryOf: String(command.retryRunId) }),
          },
          at,
          false,
        );
        startedHere.add(String(run.id));
        entry.runs = [run, ...entry.runs];
        return json({ kind: "automation-run-accepted", run });
      }
      case "confirm-automation-run": {
        const run = replaceRun(entry, runId, "running");
        if (run === undefined) return refused("not-found", "That run is no longer here.");
        startedHere.add(runId);
        return json({ kind: "automation-run-confirmed", run });
      }
      case "cancel-current-automation-run": {
        const run = replaceRun(entry, runId, "cancelled");
        if (run === undefined) return refused("not-found", "That run is no longer here.");
        return json({ kind: "automation-run-cancelled", run });
      }
      default:
        return refused("unsupported", "The offline demo cannot do that.");
    }
  };

  return (request: {
    readonly method: string;
    readonly path: string;
    readonly query?: string;
    readonly body?: string | Uint8Array;
  }): Response | undefined => {
    if (request.method === "GET" && request.path === "/api/agent-profiles") return json([profile]);
    if (!request.path.startsWith("/api/automations/")) return undefined;
    if (request.method === "POST" && request.path === "/api/automations/commands") {
      return execute(JSON.parse(String(request.body ?? "{}")) as Record<string, unknown>);
    }
    if (request.method !== "GET") return undefined;
    settleRuns();
    const query = new URLSearchParams(request.query);
    const entry = held.get(query.get("automationId") ?? "");
    switch (request.path) {
      case "/api/automations/list":
        return json({ kind: "automation-list", items: [...held.values()].map(summary) });
      case "/api/automations/event-sources":
        return json([]);
      case "/api/automations/get":
        return entry === undefined
          ? json({}, 404)
          : json({
              kind: "automation-detail",
              automation: entry.automation,
              runs: entry.runs.slice(0, 10),
            });
      case "/api/automations/history":
        return entry === undefined
          ? json({}, 404)
          : json({
              kind: "automation-history",
              automationId: entry.automation.id,
              runs: entry.runs,
            });
      default:
        return undefined;
    }
  };
}
