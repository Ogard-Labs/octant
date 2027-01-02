import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ReplayCursor,
  decodeAggregateVersion,
  decodeBindingRevisionId,
  decodeHostId,
  decodeProject,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeThreadWorkingDirectory,
  decodeUtcTimestamp,
  decodeWindowId,
  decodeWorkCoordinatorProposalId,
  decodeThreadWithFolderGrant,
  decodeThreadId,
  type ThreadId,
  type CreateFolderThreadCommand,
  type MessageSender,
  type Project,
  type ProjectId,
  type WindowId,
  type FolderThreadAccess,
  type FolderSettings,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LinkedWorkerChange } from "../coordinator/linkedWorkers";
import { fakeLinkedWorkers } from "../coordinator/linkedWorkers.test-support";
import type { CoordinatorTurn } from "../coordinator/workerOutcome";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { createThreadsTools } from "../siblingThreads/siblingThreadTools";
import {
  hydrateWorkCoordinatorProjectionFromJournal,
  WorkCoordinatorProjection,
} from "./workCoordinatorProjection";
import {
  WorkCoordinatorService,
  type WorkCoordinatorServiceOptions,
} from "./workCoordinatorService";
import type { FolderThreadExecutionContext } from "./folderThreadService";

const directories: Array<string> = [];
const baseNow = "2026-12-11T12:00:00.000Z";
const ids = {
  project: decodeProjectId("10000000-0000-4000-8000-000000000001"),
  otherProject: decodeProjectId("10000000-0000-4000-8000-000000000002"),
  codeProject: decodeProjectId("10000000-0000-4000-8000-000000000003"),
  coordinator: decodeThreadId("20000000-0000-4000-8000-000000000001"),
  sibling: decodeThreadId("20000000-0000-4000-8000-000000000002"),
  otherProjectThread: decodeThreadId("20000000-0000-4000-8000-000000000003"),
  workerSubmitted: decodeThreadId("20000000-0000-4000-8000-000000000010"),
  provider: decodeProviderInstanceId("50000000-0000-4000-8000-000000000001"),
  model: decodeProviderModelId("model-a"),
  window: decodeWindowId("60000000-0000-4000-8000-000000000001"),
  binding: decodeBindingRevisionId("70000000-0000-4000-8000-000000000001"),
  host: decodeHostId("local"),
} as const;

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-work-coordinator-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => baseNow);
  return connection;
}

function makeProject(
  id: ProjectId,
  type: "work" | "code" = "work",
  lifecycle: "active" | "archived" = "active",
): Project {
  const binding = { canonicalRoot: "/tmp/project" };
  return decodeProject({
    id,
    name: type === "work" ? "Launch Notes" : "Code Repo",
    type,
    lifecycle,
    pinned: false,
    rank: "1/1",
    binding,
    bindingHistory: [
      {
        revisionId: ids.binding,
        revision: 1,
        currentBinding: binding,
        actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
        changedAt: baseNow,
      },
    ],
    ...(type === "code" ? { codeAccessPersistence: "current-session" } : {}),
    version: 1,
    createdAt: baseNow,
    updatedAt: baseNow,
  });
}

function makeThread(
  id: ThreadId,
  overrides: Partial<{
    readonly projectId: ProjectId;
    readonly title: string;
    readonly lifecycle: ThreadWithFolderGrant["lifecycle"];
    readonly access: FolderThreadAccess;
    readonly coordinatorThreadId: ThreadId;
    readonly completedAt: string;
    readonly strict: boolean;
    readonly messageWake: true;
  }> = {},
): ThreadWithFolderGrant {
  return decodeThreadWithFolderGrant({
    id,
    projectId: overrides.projectId ?? ids.project,
    title: overrides.title ?? "Work thread",
    lifecycle: overrides.lifecycle ?? "active",
    providerInstanceId: ids.provider,
    modelId: ids.model,
    bindingRevisionId: ids.binding,
    workingDirectory: ".",
    access: overrides.access ?? "ask-first",
    ...(overrides.coordinatorThreadId === undefined
      ? {}
      : { coordinatorThreadId: overrides.coordinatorThreadId }),
    ...(overrides.completedAt === undefined ? {} : { completedAt: overrides.completedAt }),
    ...(overrides.strict === undefined ? {} : { strict: overrides.strict }),
    ...(overrides.messageWake === undefined ? {} : { messageWake: overrides.messageWake }),
    version: 1,
    createdAt: baseNow,
    updatedAt: baseNow,
  });
}

function harness(
  overrides: {
    readonly coordinatorAccess?: FolderThreadAccess;
    readonly linkedWorkers?: WorkCoordinatorServiceOptions["linkedWorkers"];
    readonly settings?: Partial<FolderSettings>;
    readonly strict?: boolean;
    readonly markedThreadIds?: ReadonlySet<string>;
    readonly failNextCreate?: boolean;
    readonly canAccessProject?: (windowId: WindowId, projectId: ProjectId) => boolean;
    readonly readModelOptions?: WorkCoordinatorServiceOptions["readModelOptions"];
    readonly latestTurn?: WorkCoordinatorServiceOptions["latestTurn"];
    readonly usageLimitCleared?: WorkCoordinatorServiceOptions["usageLimitCleared"];
    readonly onWorkerNotice?: WorkCoordinatorServiceOptions["onWorkerNotice"];
    readonly onWorkerStarted?: WorkCoordinatorServiceOptions["onWorkerStarted"];
    readonly workerChangeWouldWake?: WorkCoordinatorServiceOptions["workerChangeWouldWake"];
  } = {},
) {
  const connection = openConnection();
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => baseNow,
  });
  const projection = new WorkCoordinatorProjection();

  const projects = new Map<string, Project>([
    [String(ids.project), makeProject(ids.project, "work")],
    [String(ids.otherProject), makeProject(ids.otherProject, "work")],
    [String(ids.codeProject), makeProject(ids.codeProject, "code")],
  ]);
  const threads = new Map<string, ThreadWithFolderGrant>([
    [
      String(ids.coordinator),
      makeThread(ids.coordinator, {
        title: "Launch Coordinator",
        access: overrides.coordinatorAccess ?? "ask-first",
        ...(overrides.strict === undefined ? {} : { strict: overrides.strict }),
      }),
    ],
    [String(ids.sibling), makeThread(ids.sibling, { title: "Existing Sibling" })],
    [
      String(ids.otherProjectThread),
      makeThread(ids.otherProjectThread, {
        projectId: ids.otherProject,
        title: "Other Project Thread",
      }),
    ],
  ]);

  let currentTimeMs = Date.parse(baseNow);
  let uuidCounter = 0;
  let failCreate = overrides.failNextCreate ?? false;
  const starts: Array<{ readonly threadId: string; readonly at: number }> = [];
  const createdCommands: Array<{
    readonly command: CreateFolderThreadCommand;
    readonly context: FolderThreadExecutionContext;
  }> = [];
  const startedTurns: Array<{
    readonly threadId: ThreadId;
    readonly prompt: string;
    readonly sender: MessageSender;
  }> = [];
  const latestTurns = new Map<string, string>();
  const wakeEnabledFor: Array<ThreadId> = [];
  const threadStates = new Map<string, "working" | "waiting-for-person" | "idle">();

  const settings: FolderSettings = {
    defaultAccess: "ask-first",
    version: decodeAggregateVersion(1),
    updatedAt: decodeUtcTimestamp(baseNow),
    ...overrides.settings,
  };

  const options: WorkCoordinatorServiceOptions = {
    ...(overrides.linkedWorkers === undefined ? {} : { linkedWorkers: overrides.linkedWorkers }),
    ...(overrides.readModelOptions === undefined
      ? {}
      : { readModelOptions: overrides.readModelOptions }),
    journal,
    projection,
    canAccessProject:
      overrides.canAccessProject ??
      ((windowId, projectId) =>
        String(windowId) === String(ids.window) && projects.has(String(projectId))),
    readProject: (projectId) => projects.get(String(projectId)),
    readThread: (threadId) => threads.get(String(threadId)),
    readThreads: vi.fn(() => [...threads.values()]),
    readSettings: () => settings,
    providerKnown: () => true,
    createThread: async (_windowId, command, context) => {
      createdCommands.push({ command, context });
      if (failCreate) {
        failCreate = false;
        return {
          kind: "creation-not-started" as const,
          failure: { category: "unavailable", message: "Folder is unavailable." },
        };
      }
      const created = makeThread(command.threadId, {
        projectId: command.projectId,
        title: command.title,
        access: command.access ?? "ask-first",
        ...(context.coordinatorThreadId === undefined
          ? {}
          : { coordinatorThreadId: context.coordinatorThreadId }),
      });
      threads.set(String(created.id), created);
      return { kind: "thread-created", thread: created };
    },
    startHostTurn: async (threadId, prompt, sender) => {
      startedTurns.push({ threadId, prompt, sender });
      latestTurns.set(String(threadId), `turn-${startedTurns.length}`);
      return { status: "started", turnId: `turn-${startedTurns.length}` };
    },
    latestTurn:
      overrides.latestTurn ??
      ((threadId) => {
        const id = latestTurns.get(threadId);
        return id === undefined ? undefined : { id, failed: false };
      }),
    ...(overrides.usageLimitCleared === undefined
      ? {}
      : { usageLimitCleared: overrides.usageLimitCleared }),
    ...(overrides.onWorkerNotice === undefined ? {} : { onWorkerNotice: overrides.onWorkerNotice }),
    ...(overrides.onWorkerStarted === undefined
      ? {}
      : { onWorkerStarted: overrides.onWorkerStarted }),
    ...(overrides.workerChangeWouldWake === undefined
      ? {}
      : { workerChangeWouldWake: overrides.workerChangeWouldWake }),
    threadState: (threadId) => threadStates.get(String(threadId)) ?? "idle",
    enableMessageWake: (threadId) => {
      wakeEnabledFor.push(threadId);
    },
    resolveWorkingDirectory: async (_authoritativeRoot, dir) => {
      if (String(dir).includes("..")) {
        throw new Error("Working directory escapes the Project folder.");
      }
      return `/tmp/project/${String(dir)}`;
    },
    isMarked: (threadId) => overrides.markedThreadIds?.has(threadId) ?? false,
    isStrict: (threadId) => threads.get(threadId)?.strict === true,
    counts: {
      recordStart: (threadId, at) => starts.push({ threadId, at }),
      startsSince: (threadId, since) =>
        starts.filter((entry) => entry.threadId === threadId && entry.at >= since).length,
    },
    clock: () => new Date(currentTimeMs).toISOString(),
    now: () => currentTimeMs,
    uuid: () => {
      uuidCounter += 1;
      return `90000000-0000-4000-8000-${String(uuidCounter).padStart(12, "0")}`;
    },
  };

  const service = new WorkCoordinatorService(options);

  return {
    service,
    options,
    readThreads: options.readThreads,
    journal,
    projection,
    threads,
    projects,
    createdCommands,
    startedTurns,
    wakeEnabledFor,
    threadStates,
    advanceMs: (ms: number) => {
      currentTimeMs += ms;
    },
    designateCoordinator: () =>
      service.execute(ids.window, {
        kind: "designate-work-coordinator-thread",
        projectId: ids.project,
        threadId: ids.coordinator,
        expectedVersion: decodeAggregateVersion(0),
      }),
  };
}

/** What the threads tool calls a worker on this computer. */
const referenceTo = (threadId: ThreadId) => `${threadId}@${ids.project}`;

describe("WorkCoordinatorService", () => {
  it("skips the thread list until a coordinator is designated and stops after removal", async () => {
    const h = harness();
    await h.service.sweep();
    expect(h.readThreads).not.toHaveBeenCalled();
    await h.designateCoordinator();
    await h.service.sweep();
    expect(h.readThreads).toHaveBeenCalledOnce();
    await h.service.execute(ids.window, {
      kind: "undesignate-work-coordinator-thread",
      projectId: ids.project,
      expectedVersion: decodeAggregateVersion(1),
    });
    await h.service.sweep();
    expect(h.readThreads).toHaveBeenCalledOnce();
  });

  it("designates a Work coordinator, prevents Code/cross-Project/worker designation, and rebuilds cleanly from the journal", async () => {
    const h = harness();

    expect(
      await h.service.execute(ids.window, {
        kind: "designate-work-coordinator-thread",
        projectId: ids.codeProject,
        threadId: ids.coordinator,
        expectedVersion: decodeAggregateVersion(0),
      }),
    ).toMatchObject({ status: "refused", reason: "project-unavailable" });

    expect(
      await h.service.execute(ids.window, {
        kind: "designate-work-coordinator-thread",
        projectId: ids.project,
        threadId: ids.otherProjectThread,
        expectedVersion: decodeAggregateVersion(0),
      }),
    ).toMatchObject({ status: "refused", reason: "thread-in-another-project" });

    const designated = await h.designateCoordinator();
    expect(designated).toMatchObject({
      status: "designated",
      designationVersion: 1,
      designation: { kind: "designated", coordinatorThreadId: ids.coordinator },
    });
    expect(h.service.isCoordinator(String(ids.coordinator))).toBe(true);
    expect(h.service.isCoordinator(String(ids.sibling))).toBe(false);

    // A window that read an older version is told so, and changes nothing.
    expect(
      await h.service.execute(ids.window, {
        kind: "undesignate-work-coordinator-thread",
        projectId: ids.project,
        expectedVersion: decodeAggregateVersion(0),
      }),
    ).toEqual({
      status: "refused",
      reason: "designation-changed",
      message: "The Project’s coordinator changed. Reload and try again.",
    });

    // Second active thread cannot take over while one is designated.
    expect(
      await h.service.execute(ids.window, {
        kind: "designate-work-coordinator-thread",
        projectId: ids.project,
        threadId: ids.sibling,
        expectedVersion: decodeAggregateVersion(1),
      }),
    ).toMatchObject({ status: "refused", reason: "coordinator-already-designated" });

    // Rebuild a fresh projection from the authoritative journal.
    const rebuilt = new WorkCoordinatorProjection();
    const status = hydrateWorkCoordinatorProjectionFromJournal({
      replay: (cursor) =>
        h.journal.replayAggregateType({
          ...Schema.decodeUnknownSync(ReplayCursor)({
            afterSequence: cursor.afterSequence,
            limit: cursor.limit,
          }),
          aggregateType: cursor.aggregateType ?? "",
        }),
      projection: rebuilt,
    });
    expect(status).toBe("ok");
    expect(rebuilt.readDesignation(ids.project)).toMatchObject({
      kind: "designated",
      coordinatorThreadId: ids.coordinator,
    });
    expect(rebuilt.readDesignationVersion(ids.project)).toBe(1);

    // Clearing designation removes coordinator authority.
    expect(
      await h.service.execute(ids.window, {
        kind: "undesignate-work-coordinator-thread",
        projectId: ids.project,
        expectedVersion: decodeAggregateVersion(1),
      }),
    ).toMatchObject({ status: "undesignated", designationVersion: 2 });
    expect(h.service.isCoordinator(String(ids.coordinator))).toBe(false);
  });

  it("requires approval for a linked Work worker below Full access and never opens a local folder for it", async () => {
    const starts: boolean[] = [];
    const h = harness({
      linkedWorkers: () =>
        fakeLinkedWorkers({
          start: async (input) => {
            starts.push(input.ask);
            return { isError: true, result: { status: "refused" } };
          },
        }),
    });
    await h.designateCoordinator();
    const call = {
      callerThreadId: String(ids.coordinator),
      windowId: ids.window,
      profileAllowsStart: true,
      fields: { operation: "start", title: "Interview summaries", prompt: "Summarize them." },
      linked: { targets: [], current: () => true },
    };
    await h.service.start(call);
    expect(starts).toEqual([true]);
    expect(
      await h.service.start({
        ...call,
        fields: { ...call.fields, workingDirectory: "interviews" },
      }),
    ).toMatchObject({ isError: true });
    expect(starts).toEqual([true]);
    expect(h.createdCommands).toHaveLength(0);
  });

  it("proposes workers below Full access with no side effects, and creates a worker only when a person confirms with idempotent identity", async () => {
    const h = harness({
      coordinatorAccess: "ask-first",
      markedThreadIds: new Set([String(ids.coordinator)]),
    });
    await h.designateCoordinator();

    const answer = await h.service.start({
      callerThreadId: String(ids.coordinator),
      windowId: ids.window,
      profileAllowsStart: true,
      fields: {
        operation: "start",
        title: "Summarize interviews",
        prompt: "Read interviews/ and draft a summary.",
        workingDirectory: "interviews",
      },
    });

    expect(answer.isError).toBe(false);
    expect(answer.result).toMatchObject({ status: "proposed" });
    expect(h.createdCommands).toHaveLength(0);
    expect(h.startedTurns).toHaveLength(0);

    const view = h.service.readView(ids.window, ids.project);
    expect(view.proposals).toHaveLength(1);
    const entry = view.proposals[0];
    if (entry === undefined) throw new Error("expected proposal");
    expect(entry.proposal.title).toBe("Summarize interviews");

    // Refuses confirming above the proposed level.
    const escalated = await h.service.resolveProposal(ids.window, {
      kind: "confirm-work-coordinator-proposal",
      proposalId: entry.proposal.id,
      expectedVersion: entry.proposalVersion,
      creation: {
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.workerSubmitted,
        hostId: ids.host,
        projectId: ids.project,
        title: "Summarize interviews",
        providerInstanceId: ids.provider,
        modelId: ids.model,
        bindingRevisionId: ids.binding,
        workingDirectory: decodeThreadWorkingDirectory("interviews"),
        access: "full-access",
      },
    });
    expect(escalated).toMatchObject({
      status: "refused",
      reason: "creation-above-proposed-level",
    });
    expect(h.createdCommands).toHaveLength(0);

    // Refuses cross-Project confirmation.
    const crossProject = await h.service.resolveProposal(ids.window, {
      kind: "confirm-work-coordinator-proposal",
      proposalId: entry.proposal.id,
      expectedVersion: entry.proposalVersion,
      creation: {
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.workerSubmitted,
        hostId: ids.host,
        projectId: ids.otherProject,
        title: "Summarize interviews",
        providerInstanceId: ids.provider,
        modelId: ids.model,
        bindingRevisionId: ids.binding,
        access: "ask-first",
      },
    });
    expect(crossProject).toMatchObject({
      status: "refused",
      reason: "creation-project-mismatch",
    });

    // Confirming with creation.access omitted still clamps creation to the proposed level.
    const confirmed = await h.service.resolveProposal(ids.window, {
      kind: "confirm-work-coordinator-proposal",
      proposalId: entry.proposal.id,
      expectedVersion: entry.proposalVersion,
      creation: {
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.workerSubmitted,
        hostId: ids.host,
        projectId: ids.project,
        title: "Summarize interviews",
        providerInstanceId: ids.provider,
        modelId: ids.model,
        bindingRevisionId: ids.binding,
        workingDirectory: decodeThreadWorkingDirectory("interviews"),
      },
    });
    expect(confirmed).toMatchObject({
      status: "confirmed",
      proposal: { status: "confirmed", createdThreadId: ids.workerSubmitted },
    });
    expect(h.createdCommands).toHaveLength(1);
    expect(h.createdCommands[0]?.command.access).toBe("ask-first");
    expect(h.createdCommands[0]?.context.coordinatorThreadId).toBe(ids.coordinator);
    expect(h.createdCommands[0]?.context.inheritedMark).toMatchObject({
      sourceLabel: "coordinator-start",
    });

    // Re-confirming the settled proposal is refused so nothing is created twice.
    const duplicate = await h.service.resolveProposal(ids.window, {
      kind: "confirm-work-coordinator-proposal",
      proposalId: entry.proposal.id,
      expectedVersion: decodeAggregateVersion(Number(entry.proposalVersion) + 2),
      creation: {
        kind: THREAD_COMMAND.folder.create,
        threadId: decodeThreadId("20000000-0000-4000-8000-000000000011"),
        hostId: ids.host,
        projectId: ids.project,
        title: "Summarize interviews",
        providerInstanceId: ids.provider,
        modelId: ids.model,
        bindingRevisionId: ids.binding,
        access: "ask-first",
      },
    });
    expect(duplicate).toMatchObject({ status: "refused", reason: "proposal-not-pending" });
    expect(h.createdCommands).toHaveLength(1);
  });

  it("declines a pending proposal cleanly without creating any thread, and records failed creation attempts", async () => {
    const h = harness({ coordinatorAccess: "ask-first", failNextCreate: true });
    await h.designateCoordinator();

    await h.service.start({
      callerThreadId: String(ids.coordinator),
      windowId: ids.window,
      profileAllowsStart: true,
      fields: { operation: "start", title: "Audit budget", prompt: "Audit the budget sheet." },
    });

    const view1 = h.service.readView(ids.window, ids.project);
    const proposal = view1.proposals[0];
    if (proposal === undefined) throw new Error("expected proposal");

    const failed = await h.service.resolveProposal(ids.window, {
      kind: "confirm-work-coordinator-proposal",
      proposalId: proposal.proposal.id,
      expectedVersion: proposal.proposalVersion,
      creation: {
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.workerSubmitted,
        hostId: ids.host,
        projectId: ids.project,
        title: "Audit budget",
        providerInstanceId: ids.provider,
        modelId: ids.model,
        bindingRevisionId: ids.binding,
        access: "ask-first",
      },
    });
    expect(failed).toMatchObject({ status: "refused", reason: "creation-not-started" });

    // Refresh shows failed creationAttempt; person can now decline.
    const view2 = h.service.readView(ids.window, ids.project);
    const updated = view2.proposals[0];
    expect(updated?.proposal.creationAttempt?.status).toBe("failed");

    const declined = await h.service.resolveProposal(ids.window, {
      kind: "decline-work-coordinator-proposal",
      proposalId: decodeWorkCoordinatorProposalId(String(proposal.proposal.id)),
      expectedVersion: updated?.proposalVersion ?? decodeAggregateVersion(3),
    });
    expect(declined).toMatchObject({ status: "declined" });
    expect(h.threads.has(String(ids.workerSubmitted))).toBe(false);
  });

  it("auto-starts sibling Work workers at Full access, replays assignmentId idempotently, and respects propose-for-approval override", async () => {
    const h = harness({
      coordinatorAccess: "full-access",
      settings: { coordinatorStarting: "start-without-asking" },
    });
    await h.designateCoordinator();

    const assignmentId = "30000000-0000-4000-8000-000000000042";
    const first = await h.service.start({
      assignmentId,
      callerThreadId: String(ids.coordinator),
      windowId: ids.window,
      profileAllowsStart: true,
      fields: {
        operation: "start",
        title: "Write FAQ",
        prompt: "Write the launch FAQ from docs/notes.md.",
      },
    });
    expect(first.isError).toBe(false);
    expect(first.result).toMatchObject({
      status: "started",
      title: "Write FAQ",
      firstTurn: "started",
    });
    expect(h.createdCommands).toHaveLength(1);
    expect(h.startedTurns).toHaveLength(1);
    expect(h.startedTurns[0]?.sender).toMatchObject({
      kind: "coordinator",
      threadId: String(ids.coordinator),
    });
    expect(h.wakeEnabledFor).toContain(ids.coordinator);

    // Repeating the same assignmentId replays the existing worker without creating a duplicate.
    const replay = await h.service.start({
      assignmentId,
      callerThreadId: String(ids.coordinator),
      windowId: ids.window,
      profileAllowsStart: true,
      fields: {
        operation: "start",
        title: "Write FAQ",
        prompt: "Write the launch FAQ from docs/notes.md.",
      },
    });
    expect(replay.isError).toBe(false);
    expect(replay.result).toMatchObject({ status: "started", title: "Write FAQ" });
    expect(h.createdCommands).toHaveLength(1);
    expect(h.startedTurns).toHaveLength(1);

    // Per-Project propose-for-approval override forces proposals even at Full access.
    const proposeHarness = harness({
      coordinatorAccess: "full-access",
      settings: {
        coordinatorStarting: "start-without-asking",
        coordinatorStartingByProject: { [ids.project]: "propose-for-approval" },
      },
    });
    await proposeHarness.designateCoordinator();
    const proposed = await proposeHarness.service.start({
      callerThreadId: String(ids.coordinator),
      windowId: ids.window,
      profileAllowsStart: true,
      fields: { operation: "start", title: "Review slides", prompt: "Review the slide deck." },
    });
    expect(proposed.isError).toBe(false);
    expect(proposed.result).toMatchObject({ status: "proposed" });
    expect(proposeHarness.createdCommands).toHaveLength(0);
  });

  it("refuses start in Plan, for non-coordinator or worker threads, for escaping folders, and under Strict taint at Full access", async () => {
    const hPlan = harness({ coordinatorAccess: "plan" });
    await hPlan.designateCoordinator();
    expect(
      await hPlan.service.start({
        callerThreadId: String(ids.coordinator),
        windowId: ids.window,
        profileAllowsStart: true,
        fields: { operation: "start", title: "Blocked in plan", prompt: "Should not start." },
      }),
    ).toMatchObject({ isError: true, result: { status: "refused", reason: "policy" } });

    const hOrdinary = harness({ coordinatorAccess: "full-access" });
    await hOrdinary.designateCoordinator();
    expect(
      await hOrdinary.service.start({
        callerThreadId: String(ids.sibling),
        windowId: ids.window,
        profileAllowsStart: true,
        fields: { operation: "start", title: "Not a coordinator", prompt: "Should not start." },
      }),
    ).toMatchObject({ isError: true, result: { status: "refused", reason: "unauthorized" } });

    // Escaping workingDirectory is refused before creation.
    expect(
      await hOrdinary.service.start({
        callerThreadId: String(ids.coordinator),
        windowId: ids.window,
        profileAllowsStart: true,
        fields: {
          operation: "start",
          title: "Escape attempt",
          prompt: "Try to escape folder.",
          workingDirectory: "../outside",
        },
      }),
    ).toMatchObject({ isError: true, result: { status: "refused", reason: "policy" } });

    // Strict + outside-content mark refuses explicit Full access worker starts.
    const hTainted = harness({
      coordinatorAccess: "full-access",
      strict: true,
      markedThreadIds: new Set([String(ids.coordinator)]),
    });
    await hTainted.designateCoordinator();
    expect(
      await hTainted.service.start({
        callerThreadId: String(ids.coordinator),
        windowId: ids.window,
        profileAllowsStart: true,
        fields: {
          operation: "start",
          title: "Tainted full",
          prompt: "Run at full.",
          level: "full-access",
        },
      }),
    ).toMatchObject({
      isError: true,
      result: { status: "refused", reason: "policy" },
    });
  });

  it("rechecks the next Work worker before notifying after an asynchronous wake", async () => {
    const worker = makeThread(ids.workerSubmitted, { coordinatorThreadId: ids.coordinator });
    const seen: ThreadId[] = [];
    const h = harness({
      latestTurn: () => ({ id: "failed", failed: true }),
      onWorkerNotice: async (notice) => {
        seen.push(notice.workerThreadId);
        h.threads.set(worker.id, { ...worker, projectId: ids.otherProject });
        return false;
      },
    });
    await h.designateCoordinator();
    h.threads.set(ids.sibling, makeThread(ids.sibling, { coordinatorThreadId: ids.coordinator }));
    h.threads.set(worker.id, worker);
    h.threadStates.set(ids.sibling, "working");
    h.threadStates.set(worker.id, "working");
    await h.service.sweep();
    h.threadStates.set(ids.sibling, "idle");
    h.threadStates.set(worker.id, "idle");
    await h.service.sweep();
    expect(seen).toEqual([ids.sibling]);
    expect(h.service.contextFor(ids.coordinator)).not.toContain(worker.id);
  });

  it("tells a busy Work coordinator about a finished worker once it is idle, and only once", async () => {
    const onWorkerNotice = vi.fn(async () => true);
    const h = harness({ onWorkerNotice });
    await h.designateCoordinator();
    const worker = makeThread(ids.sibling, { coordinatorThreadId: ids.coordinator });
    h.threads.set(worker.id, worker);
    h.threadStates.set(ids.coordinator, "working");
    h.threadStates.set(worker.id, "working");
    await h.service.sweep();
    h.threadStates.set(worker.id, "idle");
    await h.service.sweep();
    expect(onWorkerNotice).not.toHaveBeenCalled();
    h.threadStates.set(ids.coordinator, "idle");
    await h.service.sweep();
    await h.service.sweep();
    expect(onWorkerNotice).toHaveBeenCalledExactlyOnceWith({
      coordinatorThreadId: ids.coordinator,
      workerThreadId: worker.id,
      state: "idle",
    });
  });

  it("wakes a Work coordinator that stopped at a usage limit once the limit has cleared", async () => {
    const cleared = new Set<string>();
    const onWorkerNotice = vi.fn(async () => true);
    const h = harness({ onWorkerNotice, usageLimitCleared: (threadId) => cleared.has(threadId) });
    await h.designateCoordinator();
    const worker = makeThread(ids.sibling, { coordinatorThreadId: ids.coordinator });
    h.threads.set(worker.id, worker);
    h.threadStates.set(ids.coordinator, "waiting-for-person");
    h.threadStates.set(worker.id, "working");
    await h.service.sweep();
    h.threadStates.set(worker.id, "idle");
    await h.service.sweep();
    expect(onWorkerNotice).not.toHaveBeenCalled();
    cleared.add(ids.coordinator);
    await h.service.sweep();
    await h.service.sweep();
    expect(onWorkerNotice).toHaveBeenCalledExactlyOnceWith({
      coordinatorThreadId: ids.coordinator,
      workerThreadId: worker.id,
      state: "idle",
    });
  });

  it("tells a Work coordinator when a worker stops at a usage limit, and not again once the limit clears", async () => {
    const cleared = new Set<string>();
    const onWorkerNotice = vi.fn(async () => true);
    const h = harness({ onWorkerNotice, usageLimitCleared: (threadId) => cleared.has(threadId) });
    await h.designateCoordinator();
    const worker = makeThread(ids.sibling, { coordinatorThreadId: ids.coordinator });
    h.threads.set(worker.id, worker);
    h.threadStates.set(worker.id, "working");
    await h.service.sweep();
    h.threadStates.set(worker.id, "waiting-for-person");
    await h.service.sweep();
    cleared.add(worker.id);
    await h.service.sweep();
    expect(onWorkerNotice).toHaveBeenCalledExactlyOnceWith({
      coordinatorThreadId: ids.coordinator,
      workerThreadId: worker.id,
      state: "waiting-for-person",
    });
  });

  it("tells a Work coordinator's wake how many more workers changed while it worked", async () => {
    const onWorkerNotice = vi.fn(async () => true);
    const h = harness({ onWorkerNotice });
    await h.designateCoordinator();
    for (const id of [ids.sibling, ids.workerSubmitted])
      h.threads.set(id, makeThread(id, { coordinatorThreadId: ids.coordinator }));
    const both = (state: "working" | "idle") => {
      for (const id of [ids.sibling, ids.workerSubmitted]) h.threadStates.set(id, state);
    };
    h.threadStates.set(ids.coordinator, "working");
    both("working");
    await h.service.sweep();
    both("idle");
    await h.service.sweep();
    h.threadStates.set(ids.coordinator, "idle");
    await h.service.sweep();
    expect(onWorkerNotice).toHaveBeenCalledExactlyOnceWith({
      coordinatorThreadId: ids.coordinator,
      workerThreadId: ids.sibling,
      state: "idle",
      others: 1,
    });
  });

  it("asks again for a wake a Work coordinator's bounds held back", async () => {
    let allowed = false;
    const onWorkerNotice = vi.fn(async () => allowed);
    const h = harness({ onWorkerNotice });
    await h.designateCoordinator();
    const worker = makeThread(ids.sibling, { coordinatorThreadId: ids.coordinator });
    h.threads.set(worker.id, worker);
    h.threadStates.set(worker.id, "working");
    await h.service.sweep();
    h.threadStates.set(worker.id, "idle");
    await h.service.sweep();
    allowed = true;
    await h.service.sweep();
    await h.service.sweep();
    expect(onWorkerNotice).toHaveBeenCalledTimes(2);
  });

  it("does not wake a Work coordinator for what its own turn carried or looked at", async () => {
    const onWorkerNotice = vi.fn(async () => true);
    let turn = { id: "first", failed: false };
    const h = harness({ onWorkerNotice, latestTurn: () => turn });
    await h.designateCoordinator();
    const worker = makeThread(ids.sibling, { coordinatorThreadId: ids.coordinator });
    h.threads.set(worker.id, worker);
    const finishWhileBusy = async (id: string) => {
      h.threadStates.set(ids.coordinator, "working");
      h.threadStates.set(worker.id, "working");
      await h.service.sweep();
      turn = { id, failed: false };
      h.threadStates.set(worker.id, "idle");
      await h.service.sweep();
    };

    await finishWhileBusy("second");
    expect(h.service.contextFor(ids.coordinator)).toContain("became idle");
    h.threadStates.set(ids.coordinator, "idle");
    await h.service.sweep();

    await finishWhileBusy("third");
    h.service.saw(ids.coordinator, referenceTo(worker.id), "idle");
    h.threadStates.set(ids.coordinator, "idle");
    await h.service.sweep();
    expect(onWorkerNotice).not.toHaveBeenCalled();

    await finishWhileBusy("fourth");
    h.threadStates.set(ids.coordinator, "idle");
    await h.service.sweep();
    expect(onWorkerNotice).toHaveBeenCalledOnce();
  });

  it("wakes a Work coordinator for a second request in the turn whose first one it read", async () => {
    const onWorkerNotice = vi.fn(async () => true);
    const h = harness({ onWorkerNotice, latestTurn: () => ({ id: "turn", failed: false }) });
    await h.designateCoordinator();
    const worker = makeThread(ids.sibling, { coordinatorThreadId: ids.coordinator });
    h.threads.set(worker.id, worker);
    const workerBecomes = async (state: "working" | "waiting-for-person") => {
      h.threadStates.set(worker.id, state);
      await h.service.sweep();
    };
    h.threadStates.set(ids.coordinator, "working");
    await workerBecomes("working");
    await workerBecomes("waiting-for-person");
    h.service.saw(ids.coordinator, referenceTo(worker.id), "waiting-for-person");
    h.threadStates.set(ids.coordinator, "idle");
    await workerBecomes("working");
    expect(onWorkerNotice).not.toHaveBeenCalled();
    await workerBecomes("waiting-for-person");
    expect(onWorkerNotice).toHaveBeenCalledOnce();
  });

  it("does not wake a Work coordinator for a worker that works again, or for another thread's look", async () => {
    const onWorkerNotice = vi.fn(async () => true);
    const h = harness({ onWorkerNotice, latestTurn: () => ({ id: "turn", failed: false }) });
    await h.designateCoordinator();
    const worker = makeThread(ids.sibling, { coordinatorThreadId: ids.coordinator });
    h.threads.set(worker.id, worker);
    const become = async (
      state: "working" | "waiting-for-person",
      coordinator: "working" | "idle",
    ) => {
      h.threadStates.set(ids.coordinator, coordinator);
      h.threadStates.set(worker.id, state);
      await h.service.sweep();
    };
    await become("working", "working");
    await become("waiting-for-person", "working");
    // The person answered the worker before the coordinator's turn ended.
    await become("working", "idle");
    expect(onWorkerNotice).not.toHaveBeenCalled();

    await become("waiting-for-person", "working");
    h.service.saw(ids.otherProjectThread, referenceTo(worker.id), "waiting-for-person");
    await become("waiting-for-person", "idle");
    expect(onWorkerNotice).toHaveBeenCalledOnce();
  });

  it("wakes a Work coordinator for what a worker did after its look, and not for what came before a Stop", async () => {
    const onWorkerNotice = vi.fn(async () => true);
    const turns = new Map<string, CoordinatorTurn>();
    const h = harness({ onWorkerNotice, latestTurn: (id) => turns.get(String(id)) });
    await h.designateCoordinator();
    const worker = makeThread(ids.sibling, { coordinatorThreadId: ids.coordinator });
    h.threads.set(worker.id, worker);
    const become = async (state: "working" | "idle", coordinator: "working" | "idle") => {
      h.threadStates.set(ids.coordinator, coordinator);
      h.threadStates.set(worker.id, state);
      await h.service.sweep();
    };
    turns.set(ids.coordinator, { id: "own", failed: false });
    turns.set(worker.id, { id: "first", failed: false });
    await become("working", "working");
    await become("idle", "working");
    turns.set(ids.coordinator, { id: "own", failed: false, stopped: true });
    await become("idle", "idle");
    await become("idle", "idle");
    expect(onWorkerNotice).not.toHaveBeenCalled();
    expect(h.service.contextFor(ids.coordinator)).toContain("became idle");

    // The person writes to the worker while the coordinator's read is answered.
    turns.set(ids.coordinator, { id: "next", failed: false });
    turns.set(worker.id, { id: "second", failed: false });
    await become("working", "working");
    h.service.saw(ids.coordinator, referenceTo(worker.id), "idle");
    await become("idle", "idle");
    expect(onWorkerNotice).toHaveBeenCalledExactlyOnceWith({
      coordinatorThreadId: ids.coordinator,
      workerThreadId: worker.id,
      state: "idle",
    });
  });

  it("does not wake a Work coordinator for a linked worker it looked at, or one that works again", async () => {
    let changes: ReadonlyArray<LinkedWorkerChange> = [];
    let allowed = false;
    const saw = vi.fn();
    const onWorkerNotice = vi.fn(async () => allowed);
    const h = harness({
      onWorkerNotice,
      linkedWorkers: () => fakeLinkedWorkers({ refresh: async () => changes, saw }),
    });
    await h.designateCoordinator();
    const poll = async (state?: LinkedWorkerChange["state"]) => {
      changes = state === undefined ? [] : [{ threadId: ids.workerSubmitted, state }];
      await h.service.sweep();
    };
    const linked = `${referenceTo(ids.workerSubmitted)}@30000000-0000-4000-8000-000000000001`;
    await poll("waiting-for-person");
    h.service.saw(ids.coordinator, linked, "waiting-for-person");
    expect(saw).toHaveBeenCalledExactlyOnceWith(ids.coordinator, linked, "waiting-for-person");
    await poll("waiting-for-person");
    await poll("working");
    expect(onWorkerNotice).toHaveBeenCalledTimes(2);

    allowed = true;
    await poll();
    expect(onWorkerNotice).toHaveBeenCalledTimes(2);
    await poll("idle");
    expect(onWorkerNotice).toHaveBeenCalledTimes(3);
  });

  it("tells the wake bounds of a worker a Work coordinator started, and of the turn it started with", async () => {
    const onWorkerStarted = vi.fn();
    const h = harness({ coordinatorAccess: "full-access", onWorkerStarted });
    await h.designateCoordinator();
    await h.service.start({
      callerThreadId: String(ids.coordinator),
      windowId: ids.window,
      profileAllowsStart: true,
      fields: { operation: "start", title: "Research pricing", prompt: "Compare prices." },
    });
    expect(onWorkerStarted).toHaveBeenCalledExactlyOnceWith({
      coordinatorThreadId: ids.coordinator,
      workerThreadId: h.startedTurns[0]?.threadId,
      turnId: "turn-1",
    });
  });

  it("drops a queued failure when the Work worker moves to another Project", async () => {
    const h = harness({ latestTurn: () => ({ id: "failed", failed: true }) });
    await h.designateCoordinator();
    const worker = makeThread(ids.sibling, { coordinatorThreadId: ids.coordinator });
    h.threads.set(worker.id, worker);
    h.threadStates.set(worker.id, "working");
    await h.service.sweep();
    h.threadStates.set(worker.id, "idle");
    await h.service.sweep();
    h.threads.set(worker.id, { ...worker, projectId: ids.otherProject });
    expect(h.service.contextFor(ids.coordinator)).not.toContain(worker.id);
  });

  it("reports a failed folder turn and the cause of completion without carrying worker text", async () => {
    const onWorkerNotice = vi.fn();
    const turn = { id: "failed", failed: true, error: "private error", summary: "private summary" };
    const h = harness({ latestTurn: () => turn, onWorkerNotice });
    await h.designateCoordinator();
    const worker = makeThread(ids.sibling, { coordinatorThreadId: ids.coordinator });
    h.threads.set(worker.id, worker);
    h.threadStates.set(worker.id, "working");
    await h.service.sweep();
    h.threadStates.set(worker.id, "idle");
    await h.service.sweep();
    const context = h.service.contextFor(ids.coordinator);
    expect(context).toContain(": idle (last turn failed)");
    expect(context).toContain("became idle (last turn failed)");
    expect(context).not.toContain("private");

    h.threads.set(worker.id, { ...worker, completionConfirmed: true });
    await h.service.sweep();
    const done = h.service.contextFor(ids.coordinator);
    expect(done).toContain(": done (last turn failed, reason: marked-done)");
    expect(done).toContain("became done (last turn failed, reason: marked-done)");
    expect(onWorkerNotice).toHaveBeenLastCalledWith({
      coordinatorThreadId: ids.coordinator,
      workerThreadId: worker.id,
      state: "done",
      latestTurnFailed: true,
      doneReason: "marked-done",
    });
    h.threads.set(worker.id, { ...worker, lifecycle: "archived" });
    expect(h.service.contextFor(ids.coordinator)).toContain("reason: archived");
    h.threads.set(worker.id, {
      ...worker,
      completedAt: decodeUtcTimestamp(baseNow),
      settledBy: "inactivity",
    });
    expect(h.service.contextFor(ids.coordinator)).toContain("reason: inactivity");
  });

  it("exposes octant_threads start only to the designated Work coordinator outside Plan, and injects host-fact roster and notices", async () => {
    const h = harness({ coordinatorAccess: "full-access" });
    await h.designateCoordinator();

    const makeTools = (threadId: ThreadId) =>
      createThreadsTools({
        mode: "work",
        windowId: ids.window,
        callerThreadId: String(threadId),
        toolConstraints: [],
        profileDisplayName: "Default",
        service: { answer: vi.fn() },
        source: {
          list: () => [],
          read: () => undefined,
          readThread: () => undefined,
          readState: () => undefined,
        } as never,
        coordinator: h.service,
      });

    const coordinatorDefs = makeTools(ids.coordinator).definitions;
    expect(JSON.stringify(coordinatorDefs)).toContain('"start"');

    const ordinaryDefs = makeTools(ids.sibling).definitions;
    expect(JSON.stringify(ordinaryDefs)).not.toContain('"start"');

    // Start a worker and confirm host-fact roster + one-shot state notice appear in contextFor.
    await h.service.start({
      callerThreadId: String(ids.coordinator),
      windowId: ids.window,
      profileAllowsStart: true,
      fields: {
        operation: "start",
        title: "Research pricing",
        prompt: "Compare competitor pricing.",
      },
    });
    const worker = [...h.threads.values()].find(
      (thread) => String(thread.coordinatorThreadId) === String(ids.coordinator),
    );
    if (worker === undefined) throw new Error("expected worker");

    h.threadStates.set(String(worker.id), "working");
    await h.service.sweep();
    h.threadStates.set(String(worker.id), "waiting-for-person");
    await h.service.sweep();

    const firstContext = h.service.contextFor(String(ids.coordinator));
    expect(firstContext).toContain(`${String(worker.id)}@${String(ids.project)}`);
    expect(firstContext).toContain("became waiting-for-person");
    // Host facts never echo agent-written titles into coordinator context.
    expect(firstContext).not.toContain("Research pricing");

    // Notices are one-shot: next context read carries the roster without repeating the notice.
    const secondContext = h.service.contextFor(String(ids.coordinator));
    expect(secondContext).toContain(`${String(worker.id)}@${String(ids.project)}`);
    expect(secondContext).not.toContain("became waiting-for-person");
  });

  it("tells a Work coordinator to end its turn only while a worker would wake it, and of other computers only while one is linked", async () => {
    let computers = false;
    let wakes = false;
    const h = harness({
      linkedWorkers: () => fakeLinkedWorkers({ hasComputers: () => computers }),
      workerChangeWouldWake: (threadId) => wakes && threadId === ids.coordinator,
    });
    await h.designateCoordinator();
    const roster = () => h.service.contextFor(ids.coordinator);
    expect(roster()).not.toContain("end your turn");
    wakes = true;
    expect(roster()).toContain("end your turn instead of calling wait");

    expect(roster()).not.toContain("another computer");
    computers = true;
    expect(roster()).toContain("For work on another computer");
  });

  it("preserves proposed model options through Work coordinator proposal confirmation on the proposed model and omits them on a different model", async () => {
    const h = harness({
      coordinatorAccess: "ask-first",
      readModelOptions: () => [
        {
          id: "thought_level",
          displayName: "Thought level",
          kind: "selection",
          values: ["low", "medium", "high"],
        },
      ],
    });
    await h.designateCoordinator();

    const started = await h.service.start({
      callerThreadId: String(ids.coordinator),
      windowId: ids.window,
      profileAllowsStart: true,
      fields: {
        operation: "start",
        title: "Deep audit",
        prompt: "Audit the policy assumptions.",
        options: { thought_level: "high" },
      },
    });
    expect(started.isError).toBe(false);
    expect(started.result).toMatchObject({ status: "proposed" });

    const proposal = h.service.readView(ids.window, ids.project).proposals[0];
    if (proposal === undefined) throw new Error("expected pending proposal");
    expect(proposal.proposal.workerOptions).toMatchObject({
      providerInstanceId: ids.provider,
      modelId: ids.model,
      modelOptionValues: { thought_level: "high" },
    });

    const confirmed = await h.service.resolveProposal(ids.window, {
      kind: "confirm-work-coordinator-proposal",
      proposalId: proposal.proposal.id,
      expectedVersion: proposal.proposalVersion,
      creation: {
        kind: THREAD_COMMAND.folder.create,
        threadId: ids.workerSubmitted,
        hostId: ids.host,
        projectId: ids.project,
        title: "Deep audit",
        providerInstanceId: ids.provider,
        modelId: ids.model,
        bindingRevisionId: ids.binding,
        access: "ask-first",
      },
    });
    expect(confirmed).toMatchObject({ status: "confirmed" });
    expect(h.createdCommands[0]?.command).toMatchObject({
      providerInstanceId: ids.provider,
      modelId: ids.model,
      modelOptionValues: { thought_level: "high" },
    });

    await h.service.start({
      callerThreadId: String(ids.coordinator),
      windowId: ids.window,
      profileAllowsStart: true,
      fields: {
        operation: "start",
        title: "Second audit",
        prompt: "Check another model.",
        options: { thought_level: "high" },
      },
    });
    const second = h.service
      .readView(ids.window, ids.project)
      .proposals.find((entry) => entry.proposal.status === "pending");
    if (second === undefined) throw new Error("expected second pending proposal");
    const confirmedOtherModel = await h.service.resolveProposal(ids.window, {
      kind: "confirm-work-coordinator-proposal",
      proposalId: second.proposal.id,
      expectedVersion: second.proposalVersion,
      creation: {
        kind: THREAD_COMMAND.folder.create,
        threadId: decodeThreadId("20000000-0000-4000-8000-000000000099"),
        hostId: ids.host,
        projectId: ids.project,
        title: "Second audit",
        providerInstanceId: ids.provider,
        modelId: "other-model" as never,
        bindingRevisionId: ids.binding,
        access: "ask-first",
      },
    });
    expect(confirmedOtherModel).toMatchObject({ status: "confirmed" });
    expect(h.createdCommands[1]?.command.modelOptionValues).toBeUndefined();
  });

  it("recognizes a bound folder Project conversation as an active coordinator without consuming designation", async () => {
    const notices: Array<{ coordinatorThreadId: ThreadId; workerThreadId: ThreadId }> = [];
    const h = harness({ coordinatorAccess: "ask-first" });
    const service = new WorkCoordinatorService({
      ...h.options,
      isProjectConversation: (thread) => String(thread.id) === String(ids.coordinator),
      hasProjectConversations: () => true,
      onWorkerNotice: async (notice) => {
        notices.push({
          coordinatorThreadId: notice.coordinatorThreadId,
          workerThreadId: notice.workerThreadId,
        });
        return true;
      },
    });
    expect(service.isCoordinator(String(ids.coordinator))).toBe(true);
    expect(service.designatedThreadIds()).toContain(ids.coordinator);
    const context = service.contextFor(String(ids.coordinator));
    expect(context).toContain("This is the lasting Project conversation.");

    // Refuses manually designating the lasting Project conversation.
    const designated = await service.execute(ids.window, {
      kind: "designate-work-coordinator-thread",
      projectId: ids.project,
      threadId: ids.coordinator,
      expectedVersion: decodeAggregateVersion(0),
    });
    expect(designated).toMatchObject({
      status: "refused",
      reason: "coordinator-already-designated",
    });

    const proposed = await service.start({
      callerThreadId: String(ids.coordinator),
      windowId: ids.window,
      profileAllowsStart: true,
      fields: {
        operation: "start",
        title: "Draft vendor checklist",
        prompt: "Prepare the vendor review checklist.",
      },
    });
    expect(proposed.isError).toBe(false);
    expect(proposed.result).toMatchObject({ status: "proposed" });

    // Sweeps workers of the lasting Project conversation even with no manual designation.
    const workerId = decodeThreadId("20000000-0000-4000-8000-000000000077");
    h.threads.set(
      String(workerId),
      makeThread(workerId, {
        title: "Checklist worker",
        coordinatorThreadId: ids.coordinator,
      }),
    );
    h.threadStates.set(String(workerId), "working");
    await service.sweep();
    h.threadStates.set(String(workerId), "idle");
    await service.sweep();
    expect(notices).toEqual([{ coordinatorThreadId: ids.coordinator, workerThreadId: workerId }]);
  });

  it("does not inherit a manually designated coordinator's fixed workerLevel on the Project conversation", async () => {
    const manualCoordId = decodeThreadId("20000000-0000-4000-8000-000000000088");
    const h = harness({
      coordinatorAccess: "full-access",
      settings: { coordinatorStarting: "start-without-asking" },
      markedThreadIds: new Set([String(ids.coordinator)]),
    });
    h.threads.set(
      String(ids.coordinator),
      makeThread(ids.coordinator, {
        title: "Work Project",
        access: "full-access",
        strict: true,
      }),
    );
    h.threads.set(
      String(manualCoordId),
      makeThread(manualCoordId, {
        title: "Manual coordinator",
        access: "full-access",
      }),
    );
    const service = new WorkCoordinatorService({
      ...h.options,
      isProjectConversation: (thread) => String(thread.id) === String(ids.coordinator),
      hasProjectConversations: () => true,
    });
    const designated = await service.execute(ids.window, {
      kind: "designate-work-coordinator-thread",
      projectId: ids.project,
      threadId: manualCoordId,
      expectedVersion: decodeAggregateVersion(0),
      workerLevel: "full-access",
    });
    expect(designated).toMatchObject({ status: "designated" });

    // The marked, Strict Project conversation must NOT inherit manualCoordId's
    // fixed full-access workerLevel exception; it falls back to policy checks.
    const answer = await service.start({
      callerThreadId: String(ids.coordinator),
      windowId: ids.window,
      profileAllowsStart: true,
      fields: {
        operation: "start",
        title: "Marked strict worker",
        prompt: "Try to start at full access.",
        level: "full-access",
      },
    });
    expect(answer.isError).toBe(true);
    expect(answer.result).toMatchObject({ status: "refused", reason: "policy" });
  });
});
