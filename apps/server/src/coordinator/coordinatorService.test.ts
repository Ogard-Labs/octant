import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  AGENT_MESSAGE_EVENT_NAMES,
  decodeThreadWithCheckout,
  decodeWindowId,
  type CheckoutThreadCommand,
  type CheckoutSettings,
  type ThreadWithCheckout,
  type EventEnvelope,
  type MessageSender,
  type Project,
  type WindowId,
} from "@octant/contracts";
import {
  COORDINATOR_DONE_WHEN_INITIAL_DELAY_MS,
  coordinatorDoneWhenPullRequestKey,
  type CoordinatorDoneWhenPullRequestFact,
} from "@octant/domain";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MIGRATIONS } from "../persistence/migrations";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { createCoordinatorCountStore } from "./coordinatorCountStore";
import type { QueuedCoordinatorStart } from "./coordinatorStagedJournal";
import type { PlaybookRun } from "@octant/contracts/playbook";
import { CoordinatorService, type CoordinatorServicePorts } from "./coordinatorService";
import type { LinkedWorkerChange, LinkedWorkerPort } from "./linkedWorkers";
import { fakeLinkedWorkers } from "./linkedWorkers.test-support";
import type { CoordinatorTurn } from "./workerOutcome";

const now = "2026-11-10T12:00:00.000Z";
const PROJECT = "40000000-0000-4000-8000-000000000001";
const COORDINATOR = "20000000-0000-4000-8000-000000000001";
const WORKER = "20000000-0000-4000-8000-000000000002";
const OTHER = "20000000-0000-4000-8000-000000000003";
const NEW_WORKER = "20000000-0000-4000-8000-0000000000aa";
const windowId = decodeWindowId("10000000-0000-4000-8000-000000000001");

function checkoutThread(id: string, overrides: Record<string, unknown> = {}): ThreadWithCheckout {
  return decodeThreadWithCheckout({
    id,
    projectId: PROJECT,
    bindingRevisionId: "70000000-0000-4000-8000-000000000001",
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId: "30000000-0000-4000-8000-000000000001",
    title: "Thread title an agent may have written",
    lifecycle: "active",
    providerInstanceId: "60000000-0000-4000-8000-000000000001",
    modelId: "model-a",
    executionPolicy: "auto-accept-edits",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/coordinate",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "main",
      outcomeKind: "local-implementation",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

const temporaryDirectories: string[] = [];
const openConnections: SqliteConnection[] = [];

afterEach(() => {
  for (const connection of openConnections.splice(0)) connection.close();
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

/** A host store file holding only the coordinator count tables, opened as a new process would. */
function countStoreFile(): string {
  const directory = mkdtempSync(join(tmpdir(), "octant-coordinator-counts-"));
  temporaryDirectories.push(directory);
  const path = join(directory, "octant.sqlite");
  const connection = openSqlite(path);
  const migration = MIGRATIONS.find((entry) => entry.name === "create_coordinator_count_store");
  if (migration === undefined) throw new Error("The coordinator count migration is missing.");
  connection.exec(migration.sql);
  connection.close();
  return path;
}

function openCountStore(path: string) {
  const connection = openSqlite(path);
  openConnections.push(connection);
  return createCoordinatorCountStore(connection);
}

interface Harness {
  readonly branchNames: string[];
  readonly service: CoordinatorService;
  /** A new service over the same threads and host store, as after a restart. */
  readonly restart: () => CoordinatorService;
  readonly threads: Map<string, ThreadWithCheckout>;
  readonly states: Map<string, "working" | "waiting-for-person" | "idle">;
  readonly marked: Set<string>;
  /** Threads the host resolves as outside Strict; every other thread is Strict. */
  readonly outsideStrict: Set<string>;
  readonly executed: Array<{
    readonly windowId?: WindowId;
    readonly command: CheckoutThreadCommand;
    readonly context: unknown;
  }>;
  readonly hostTurns: Array<{
    readonly threadId: string;
    readonly prompt: string;
    readonly sender: MessageSender;
  }>;
  /** Whether each host turn was started as holding the coordinator's scope. */
  readonly hostTurnScopes: unknown[];
  readonly planners: Set<string>;
  readonly proposals: Array<{
    readonly coordinator: string;
    readonly title: string;
    readonly level: string;
  }>;
  readonly turns: Map<string, CoordinatorTurn>;
  readonly pullRequests: Map<string, CoordinatorDoneWhenPullRequestFact>;
  readonly prChecks: Array<{
    readonly owner: string;
    readonly name: string;
    readonly number: number;
    readonly requiredChecks: boolean;
  }>;
  settings: CheckoutSettings | undefined;
  clock: number;
}

function harness(
  projectConversation = false,
  extraPorts: Partial<CoordinatorServicePorts> = {},
): Harness {
  const storePath = countStoreFile();
  const threads = new Map<string, ThreadWithCheckout>([
    [COORDINATOR, checkoutThread(COORDINATOR, { coordinator: true, messageWake: true })],
  ]);
  const states = new Map<string, "working" | "waiting-for-person" | "idle">();
  const marked = new Set<string>();
  const outsideStrict = new Set<string>();
  const executed: Harness["executed"] = [];
  const branchNames: string[] = [];
  const hostTurns: Harness["hostTurns"] = [];
  const hostTurnScopes: unknown[] = [];
  const proposals: Harness["proposals"] = [];
  const planners = new Set<string>();
  const turns = new Map<string, CoordinatorTurn>();
  const pullRequests = new Map<string, CoordinatorDoneWhenPullRequestFact>();
  const prChecks: Harness["prChecks"] = [];
  const satisfiedDoneWhen = new Map<string, string>();
  const settledWakes: Array<{ readonly wakeId: string; readonly outcome: string }> = [];
  let turnCount = 0;
  const self: { settings: CheckoutSettings | undefined; clock: number } = {
    settings: undefined,
    clock: Date.parse(now),
  };
  const ports: CoordinatorServicePorts = {
    readThread: (id) => threads.get(id),
    readThreads: () => [...threads.values()],
    readProject: () => ({ type: "code", lifecycle: "active" }) as unknown as Project,
    readSettings: () => self.settings,
    isDesignatedPlanner: (id) => planners.has(id),
    isProjectConversation: () => projectConversation,
    isMarked: (id) => marked.has(id),
    isStrict: (id) => !outsideStrict.has(id),
    threadActivity: (id) => ({
      state: states.get(id) ?? "idle",
      latestTurn:
        turns.get(id) ??
        (hostTurns.findLast((turn) => turn.threadId === id) && { id: `turn-${id}`, failed: false }),
    }),
    providerKnown: (id) => id === "60000000-0000-4000-8000-000000000009",
    executeCode: async (callerWindow, command, context) => {
      executed.push({ windowId: callerWindow, command, context });
      if (command.kind === "prepare-code-project-checkout") {
        return {
          kind: "checkout-prepared",
          bindingRevisionId: "70000000-0000-4000-8000-000000000001",
        } as never;
      }
      if (command.kind === THREAD_COMMAND.checkout.createManaged) {
        threads.set(
          String(command.threadId),
          checkoutThread(String(command.threadId), {
            coordinatorThreadId: COORDINATOR,
            executionPolicy: command.executionPolicy,
          }),
        );
        return { kind: "managed-thread-created" } as never;
      }
      if (command.kind === "list-code-worktree-branch-names") {
        return { kind: "worktree-branch-names-listed", names: branchNames } as never;
      }
      throw new Error("unexpected command");
    },
    startHostTurn: async (threadId, prompt, sender, scope) => {
      turnCount += 1;
      hostTurnScopes.push(scope);
      hostTurns.push({ threadId: String(threadId), prompt, sender });
      return { status: "started", operationId: `turn-${String(threadId)}` };
    },
    propose: (coordinator, draft, workerOptions) => {
      proposals.push({
        coordinator: String(coordinator),
        title: draft.title,
        level: workerOptions.executionPolicy,
      });
      return { status: "proposed", proposalId: `proposal-${String(turnCount)}` };
    },
    counts: openCountStore(storePath),
    wakes: {
      decided: () => undefined,
      settled: (_threadId, settled) => settledWakes.push(settled),
      open: () => [],
      markDoneWhenSatisfied: (threadId, key) => {
        satisfiedDoneWhen.set(threadId, key);
      },
      resetDoneWhen: (threadId) => {
        satisfiedDoneWhen.delete(threadId);
      },
      satisfiedDoneWhen: () => new Map(satisfiedDoneWhen),
    },
    observePullRequest: async (target, options) => {
      prChecks.push({
        owner: target.repositoryOwner,
        name: target.repositoryName,
        number: target.number,
        requiredChecks: options.requiredChecks,
      });
      return (
        pullRequests.get(
          coordinatorDoneWhenPullRequestKey(
            target.repositoryOwner,
            target.repositoryName,
            target.number,
          ),
        ) ?? { status: "unavailable" }
      );
    },
    uuid: () => NEW_WORKER,
    now: () => self.clock,
    ...extraPorts,
  };
  const service = new CoordinatorService(ports);
  return Object.assign(self, {
    service,
    restart: () => {
      service.stop();
      return new CoordinatorService({ ...ports, counts: openCountStore(storePath) });
    },
    threads,
    states,
    marked,
    outsideStrict,
    executed,
    branchNames,
    hostTurns,
    hostTurnScopes,
    proposals,
    planners,
    turns,
    pullRequests,
    prChecks,
  });
}

const coordinatorWithBounds = (coordinatorBounds: Record<string, number>): ThreadWithCheckout =>
  checkoutThread(COORDINATOR, { coordinator: true, messageWake: true, coordinatorBounds });

const startCall = (fields: Record<string, unknown>) => ({
  callerThreadId: COORDINATOR,
  windowId,
  fields: {
    operation: "start",
    title: "Fix the flaky test",
    prompt: "Find and fix it.",
    ...fields,
  },
  profileAllowsStart: true,
});

function sent(
  sender: string,
  recipient: string,
  coordinatorScopeOrigin?: { readonly deviceId?: string },
): EventEnvelope {
  return {
    eventName: AGENT_MESSAGE_EVENT_NAMES.sent,
    payload: {
      kind: "message-sent",
      messageId: "50000000-0000-4000-8000-000000000001",
      correlationId: "50000000-0000-4000-8000-000000000002",
      senderThreadId: sender,
      recipientThreadId: recipient,
      bodyReference: {
        contentReference: "agent-message-body-1",
        byteLength: 5,
      },
      ...(coordinatorScopeOrigin === undefined ? {} : { coordinatorScopeOrigin }),
      occurredAt: now,
    },
  } as unknown as EventEnvelope;
}

/** What the threads tool calls the worker, here and on a linked computer. */
const workerReference = `${WORKER}@${PROJECT}`;
const linkedReference = `${NEW_WORKER}@${PROJECT}@${OTHER}`;

describe("starting workers", () => {
  it("keeps linked workers inside the coordinator's bounds, roster and wake policy", async () => {
    const reference = NEW_WORKER + "@" + PROJECT + "@" + OTHER;
    const starts: string[] = [];
    const h = harness(false, {
      linkedWorkers: () =>
        fakeLinkedWorkers({
          openCount: () => starts.length,
          start: async (input) => {
            starts.push(input.prompt);
            return { result: { status: "started", reference }, isError: false };
          },
          roster: () => [reference + " idle"],
          refresh: async () => [{ threadId: NEW_WORKER, state: "idle" }],
        }),
    });
    h.outsideStrict.add(COORDINATOR);
    h.settings = { coordinatorOpenWorkerLimit: 1 } as CheckoutSettings;
    const request = { ...startCall({}), linked: { targets: [], current: () => true } };
    expect(await h.service.start(request)).toMatchObject({ isError: false, result: { reference } });
    expect(h.executed).toEqual([]);
    expect(await h.service.start(request)).toMatchObject({
      isError: true,
      result: { reason: "limit-reached" },
    });
    expect(h.service.contextFor(COORDINATOR)).toContain(reference);
    await h.service.sweep();
    expect(h.hostTurns[0]?.threadId).toBe(COORDINATOR);
    expect(starts).toEqual(["Find and fix it."]);
  });

  it("creates a worker on its own worktree as the coordinator's, then starts its first message as a host turn", async () => {
    const h = harness();
    const answer = await h.service.start(startCall({}));
    expect(answer).toEqual({
      result: {
        status: "started",
        reference: `${NEW_WORKER}@${PROJECT}`,
        firstTurn: "started",
      },
      isError: false,
    });
    const creation = h.executed.find(
      (entry) => entry.command.kind === THREAD_COMMAND.checkout.createManaged,
    );
    expect(creation?.command).toMatchObject({
      projectId: PROJECT,
      executionPolicy: "auto-accept-edits",
      sourceBranch: "main",
    });
    expect(creation?.context).toEqual({ coordinatorThreadId: COORDINATOR });
    expect(h.hostTurns).toEqual([
      {
        threadId: NEW_WORKER,
        prompt: "Find and fix it.",
        sender: { kind: "coordinator", threadId: COORDINATOR, projectId: PROJECT },
      },
    ]);
  });

  it("starts a Project worker at its recorded detached commit even after the checkout moves", async () => {
    const h = harness(true);
    const oid = "a".repeat(40);
    const coordinator = checkoutThread(COORDINATOR, { coordinator: true });
    h.threads.set(COORDINATOR, {
      ...coordinator,
      deliveryTarget: {
        ...coordinator.deliveryTarget,
        branchIntent: "HEAD",
        proposedBaseBranch: oid,
      },
    });
    await h.service.start(startCall({}));
    expect(h.executed.map(({ command }) => command)).toContainEqual(
      expect.objectContaining({
        kind: THREAD_COMMAND.checkout.createManaged,
        sourceRevision: oid,
        startFromOrigin: false,
      }),
    );
  });

  it("links distinct assignments to distinct workers and reuses the first after restart", async () => {
    const h = harness();
    const retries = {
      ...startCall({ title: "Fix updater retries" }),
      assignmentId: "50000000-0000-4000-8000-000000000081",
    };
    const notes = {
      ...startCall({ title: "Draft release notes" }),
      assignmentId: "50000000-0000-4000-8000-000000000082",
    };
    const [first, repeat, second] = await Promise.all([
      h.service.start(retries),
      h.service.start(retries),
      h.service.start(notes),
    ]);
    expect(first.result).toMatchObject({
      status: "started",
      reference: expect.stringContaining(retries.assignmentId),
    });
    expect(repeat.result).toMatchObject({
      status: "started",
      reference: expect.stringContaining(retries.assignmentId),
    });
    expect(second.result).toMatchObject({
      status: "started",
      reference: expect.stringContaining(notes.assignmentId),
    });
    expect((await h.restart().start(retries)).result).toMatchObject({
      status: "started",
      reference: expect.stringContaining(retries.assignmentId),
    });
    expect(h.hostTurns.map((turn) => turn.threadId)).toEqual([
      retries.assignmentId,
      notes.assignmentId,
    ]);
  });

  it("starts a marked coordinator's worker marked and at the coordinator's Full access outside Strict", async () => {
    const h = harness();
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, { coordinator: true, executionPolicy: "full-access" }),
    );
    h.marked.add(COORDINATOR);
    h.outsideStrict.add(COORDINATOR);
    await h.service.start(startCall({}));
    const creation = h.executed.find(
      (entry) => entry.command.kind === THREAD_COMMAND.checkout.createManaged,
    );
    expect(creation?.command).toMatchObject({ executionPolicy: "full-access" });
    expect(creation?.context).toMatchObject({
      inheritedMark: { sourceLabel: "coordinator-start" },
    });
  });

  it("starts a marked coordinator's worker marked and never at Full access under Strict", async () => {
    const h = harness();
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, { coordinator: true, executionPolicy: "full-access" }),
    );
    h.marked.add(COORDINATOR);
    await h.service.start(startCall({}));
    const creation = h.executed.find(
      (entry) => entry.command.kind === THREAD_COMMAND.checkout.createManaged,
    );
    expect(creation?.command).toMatchObject({ executionPolicy: "auto-accept-edits" });
    expect(creation?.context).toEqual({
      coordinatorThreadId: COORDINATOR,
      inheritedMark: {
        sourceLabel: "coordinator-start",
        contentReference: `coordinator-start-${COORDINATOR}-${NEW_WORKER}`,
      },
    });
  });

  it("starts a marked coordinator's worker at the level the person fixed, Full access included", async () => {
    const h = harness();
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, { coordinator: true, coordinatorWorkerLevel: "full-access" }),
    );
    h.marked.add(COORDINATOR);
    await h.service.start(startCall({ level: "approval-gated" }));
    const creation = h.executed.find(
      (entry) => entry.command.kind === THREAD_COMMAND.checkout.createManaged,
    );
    expect(creation?.command).toMatchObject({ executionPolicy: "full-access" });
    // The worker still starts marked: the fixed level lifts the cap, not the mark.
    expect(creation?.context).toMatchObject({
      inheritedMark: { sourceLabel: "coordinator-start" },
    });
  });

  it("starts a worker on a branch under the prefix a person chose for worktrees", async () => {
    const h = harness();
    h.settings = { worktrees: { branchPrefix: "henrik/" } } as unknown as CheckoutSettings;
    await h.service.start(startCall({}));
    const creation = h.executed.find(
      (entry) => entry.command.kind === THREAD_COMMAND.checkout.createManaged,
    );
    expect(creation?.command).toMatchObject({
      deliveryTarget: { branchIntent: expect.stringMatching(/^henrik\/[a-z0-9]+$/) },
    });
  });

  it("starts a worker beside a branch named like the person's prefix", async () => {
    const h = harness();
    h.settings = { worktrees: { branchPrefix: "henrik/" } } as unknown as CheckoutSettings;
    h.branchNames.push("main", "henrik");
    await h.service.start(startCall({}));
    const creation = h.executed.find(
      (entry) => entry.command.kind === THREAD_COMMAND.checkout.createManaged,
    );
    expect(creation?.command).toMatchObject({
      deliveryTarget: { branchIntent: expect.stringMatching(/^henrik-[a-z0-9]+$/) },
    });
  });

  it("proposes instead of creating when a person chose Propose for approval for the Project", async () => {
    const h = harness();
    h.settings = {
      coordinatorStartingByProject: { [PROJECT]: "propose-for-approval" },
    } as unknown as CheckoutSettings;
    const answer = await h.service.start(startCall({}));
    expect(answer.isError).toBe(false);
    expect(answer.result).toMatchObject({ status: "proposed" });
    expect(h.proposals).toEqual([
      { coordinator: COORDINATOR, title: "Fix the flaky test", level: "auto-accept-edits" },
    ]);
    expect(h.executed).toEqual([]);
  });

  it("refuses a thread that is not a coordinator, an unknown provider, and an over-long title", async () => {
    const h = harness();
    h.threads.set(OTHER, checkoutThread(OTHER));
    expect(await h.service.start({ ...startCall({}), callerThreadId: OTHER })).toMatchObject({
      result: { status: "refused", reason: "unauthorized" },
      isError: true,
    });
    expect(
      await h.service.start(
        startCall({ providerInstanceId: "60000000-0000-4000-8000-00000000dead", modelId: "m" }),
      ),
    ).toMatchObject({ result: { reason: "provider-unavailable" } });
    expect(await h.service.start(startCall({ title: "x".repeat(81) }))).toMatchObject({
      result: { reason: "policy" },
    });
    expect(h.executed).toEqual([]);
  });

  it("refuses past the open-worker bound", async () => {
    const h = harness();
    for (let index = 0; index < 6; index += 1) {
      const id = `20000000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`;
      h.threads.set(id, checkoutThread(id, { coordinatorThreadId: COORDINATOR }));
    }
    expect(await h.service.start(startCall({}))).toMatchObject({
      result: { reason: "limit-reached" },
    });
  });

  it("lets a coordinator journaled without bounds make sixty starts an hour, then refuses", async () => {
    const h = harness();
    h.settings = { coordinatorStarting: "propose-for-approval" } as unknown as CheckoutSettings;
    for (let index = 0; index < 60; index += 1) {
      expect(await h.service.start(startCall({}))).toMatchObject({
        result: { status: "proposed" },
      });
    }
    expect(await h.service.start(startCall({}))).toMatchObject({
      result: { status: "refused", reason: "rate-limited" },
    });
  });

  it("still counts an hour's earlier starts after the host restarts", async () => {
    const h = harness();
    h.settings = { coordinatorStarting: "propose-for-approval" } as unknown as CheckoutSettings;
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, { coordinator: true, coordinatorBounds: { startsPerHour: 12 } }),
    );
    for (let index = 0; index < 12; index += 1) {
      expect(await h.service.start(startCall({}))).toMatchObject({
        result: { status: "proposed" },
      });
    }
    const restarted = h.restart();
    expect(await restarted.start(startCall({}))).toMatchObject({
      result: { status: "refused", reason: "rate-limited" },
    });
    h.clock += 60 * 60_000;
    expect(await restarted.start(startCall({}))).toMatchObject({
      result: { status: "proposed" },
    });
  });

  it("counts workers created in the last hour even when no start was recorded", async () => {
    const h = harness();
    h.settings = {
      coordinatorStarting: "propose-for-approval",
      coordinatorOpenWorkerLimit: 16,
    } as unknown as CheckoutSettings;
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, { coordinator: true, coordinatorBounds: { startsPerHour: 12 } }),
    );
    for (let index = 0; index < 12; index += 1) {
      const id = `20000000-0000-4000-8000-0000000002${String(index).padStart(2, "0")}`;
      h.threads.set(id, checkoutThread(id, { coordinatorThreadId: COORDINATOR }));
    }
    expect(await h.service.start(startCall({}))).toMatchObject({
      result: { reason: "rate-limited" },
    });
    expect(h.proposals).toEqual([]);
  });
});

describe("the designated planner", () => {
  const PLANNER = OTHER;

  function plannerHarness(): Harness {
    const h = harness();
    h.threads.set(PLANNER, checkoutThread(PLANNER));
    h.planners.add(PLANNER);
    return h;
  }

  it("reads as a coordinator, so its turns take the coordinator's read-only gate and roster", () => {
    const h = plannerHarness();
    expect(h.service.isCoordinator(PLANNER)).toBe(true);
    expect(h.service.levelOf(PLANNER)).toBe("auto-accept-edits");
    expect(h.service.contextFor(PLANNER)).toContain("every start becomes a proposal");
    h.planners.delete(PLANNER);
    expect(h.service.isCoordinator(PLANNER)).toBe(false);
    expect(h.service.contextFor(PLANNER)).toBeUndefined();
  });

  it("proposes every start, even under Start without asking, and creates nothing", async () => {
    const h = plannerHarness();
    h.settings = { coordinatorStarting: "start-without-asking" } as unknown as CheckoutSettings;
    const answer = await h.service.start({ ...startCall({}), callerThreadId: PLANNER });
    expect(answer).toMatchObject({ result: { status: "proposed" }, isError: false });
    expect(h.proposals).toEqual([
      { coordinator: PLANNER, title: "Fix the flaky test", level: "auto-accept-edits" },
    ]);
    expect(h.executed).toEqual([]);
  });

  it("never makes a worker a coordinator, even one designated as planner", async () => {
    const h = plannerHarness();
    h.threads.set(PLANNER, checkoutThread(PLANNER, { coordinatorThreadId: COORDINATOR }));
    expect(h.service.isCoordinator(PLANNER)).toBe(false);
    expect(await h.service.start({ ...startCall({}), callerThreadId: PLANNER })).toMatchObject({
      result: { reason: "unauthorized" },
    });
    expect(h.proposals).toEqual([]);
  });
});

describe("waking for messages and worker state", () => {
  it("wakes an idle thread whose switch is on, and a worker for its own coordinator", async () => {
    const h = harness();
    h.threads.set(OTHER, checkoutThread(OTHER, { messageWake: true }));
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    h.service.onCommittedEvents([sent(WORKER, OTHER), sent(COORDINATOR, WORKER)]);
    await Promise.resolve();
    await Promise.resolve();
    expect(h.hostTurns.map((turn) => turn.threadId).toSorted()).toEqual([WORKER, OTHER].toSorted());
    // Octant wakes the thread for a message whose words it does not keep.
    expect(h.hostTurns.find((turn) => turn.threadId === OTHER)?.sender).toEqual({
      kind: "wake",
      threadId: WORKER,
      textNotKept: true,
    });
  });

  it("wakes a coordinator with the origin its own worker's message had, and with none for any other thread's", async () => {
    const h = harness();
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    h.threads.set(OTHER, checkoutThread(OTHER));
    h.service.onCommittedEvents([sent(WORKER, COORDINATOR, {})]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    h.service.onCommittedEvents([sent(OTHER, COORDINATOR, {})]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    h.service.onCommittedEvents([sent(WORKER, COORDINATOR)]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.hostTurns.map((turn) => turn.threadId)).toEqual([
      COORDINATOR,
      COORDINATOR,
      COORDINATOR,
    ]);
    expect(h.hostTurnScopes).toEqual([{}, undefined, undefined]);
  });

  it("does not wake a thread with the switch off, or a busy one", async () => {
    const h = harness();
    h.threads.set(OTHER, checkoutThread(OTHER));
    h.threads.set(WORKER, checkoutThread(WORKER, { messageWake: true }));
    h.states.set(WORKER, "working");
    h.service.onCommittedEvents([sent(COORDINATOR, OTHER), sent(COORDINATOR, WORKER)]);
    await Promise.resolve();
    expect(h.hostTurns).toEqual([]);
  });

  it("lets a coordinator journaled without bounds and its worker wake each other for ten rounds", async () => {
    const h = harness();
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    for (let round = 0; round < 11; round += 1) {
      const [sender, recipient] = round % 2 === 0 ? [COORDINATOR, WORKER] : [WORKER, COORDINATOR];
      h.service.onCommittedEvents([sent(sender, recipient)]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(h.hostTurns).toHaveLength(10);
  });

  it("stops a coordinator and a worker waking each other after the rounds a person set", async () => {
    const h = harness();
    h.threads.set(COORDINATOR, coordinatorWithBounds({ rounds: 3 }));
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    // Each reply comes from the turn the previous message woke.
    for (let round = 0; round < 4; round += 1) {
      const [sender, recipient] = round % 2 === 0 ? [COORDINATOR, WORKER] : [WORKER, COORDINATOR];
      h.service.onCommittedEvents([sent(sender, recipient)]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(h.hostTurns).toHaveLength(3);
  });

  it("still refuses a fourth-round wake after the host restarts", async () => {
    const h = harness();
    h.threads.set(COORDINATOR, coordinatorWithBounds({ rounds: 3 }));
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    for (let round = 0; round < 3; round += 1) {
      const [sender, recipient] = round % 2 === 0 ? [COORDINATOR, WORKER] : [WORKER, COORDINATOR];
      h.service.onCommittedEvents([sent(sender, recipient)]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(h.hostTurns).toHaveLength(3);
    const restarted = h.restart();
    // The worker's reply comes from the turn the third message woke.
    restarted.onCommittedEvents([sent(WORKER, COORDINATOR)]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.hostTurns).toHaveLength(3);
  });

  it("keeps a coordinator's six wake turns an hour for its worker across a restart", async () => {
    const h = harness();
    h.threads.set(COORDINATOR, coordinatorWithBounds({ wakesPerHour: 6 }));
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    const restarted = h.restart();
    for (let index = 0; index < 7; index += 1) {
      const service = index < 4 ? h.service : restarted;
      service.onCommittedEvents([sent(COORDINATOR, WORKER)]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(h.hostTurns.filter((turn) => turn.threadId === WORKER)).toHaveLength(6);
  });

  it("wakes a thread no coordinator directs thirty times an hour, and no more", async () => {
    const h = harness();
    h.threads.set(COORDINATOR, coordinatorWithBounds({ wakesPerHour: 2 }));
    h.threads.set(OTHER, checkoutThread(OTHER, { messageWake: true }));
    for (let index = 0; index < 32; index += 1) {
      h.service.onCommittedEvents([sent(COORDINATOR, OTHER)]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(h.hostTurns.filter((turn) => turn.threadId === OTHER)).toHaveLength(30);
  });

  it("tells an idle coordinator when a worker finishes, with a roster that names no titles", async () => {
    const h = harness();
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    h.states.set(WORKER, "working");
    await h.service.sweep();
    expect(h.hostTurns).toEqual([]);
    h.states.set(WORKER, "idle");
    await h.service.sweep();
    expect(h.hostTurns.map((turn) => turn.threadId)).toEqual([COORDINATOR]);
    const roster = h.service.contextFor(COORDINATOR) ?? "";
    expect(roster).toContain(`${WORKER}@${PROJECT}: idle`);
    expect(roster).toContain(`${WORKER}@${PROJECT} became idle`);
    expect(roster).not.toContain("Thread title an agent may have written");
    // The notice is carried once.
    expect(h.service.contextFor(COORDINATOR)).not.toContain("became idle");
    expect(h.service.contextFor(WORKER)).toBeUndefined();
  });

  it("reports the kept turn after rewind without repeating a wake or changing a queued notice", async () => {
    let latest = { id: "first", failed: false };
    let visible: typeof latest | undefined = latest;
    const h = harness(false, {
      threadActivity: (id) =>
        id === WORKER
          ? { state: "idle", latestTurn: latest, latestVisibleTurn: () => visible }
          : { state: "idle", latestTurn: undefined },
    });
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    await h.service.sweep();
    const kept = latest;
    latest = { id: "second", failed: true };
    visible = latest;
    await h.service.sweep();
    visible = kept;
    await h.service.sweep();
    const context = h.service.contextFor(COORDINATOR);
    expect(context).not.toContain(": idle (last turn failed)");
    expect(context).toContain("became idle (last turn failed)");
    visible = undefined;
    expect(h.service.contextFor(COORDINATOR)).not.toContain("last turn failed");
    expect(h.hostTurns).toHaveLength(1);
  });

  it("distinguishes an idle failure from a successful retry without adding a wake", async () => {
    const h = harness();
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    h.turns.set(WORKER, { id: "first", failed: false });
    await h.service.sweep();
    const failed = {
      id: "second",
      failed: true,
      error: "private error",
      summary: "private summary",
    };
    h.turns.set(WORKER, failed);
    await h.service.sweep();
    await h.service.sweep();
    const context = h.service.contextFor(COORDINATOR);
    expect(context).toContain(`${WORKER}@${PROJECT}: idle (last turn failed)`);
    expect(context).toContain(`${WORKER}@${PROJECT} became idle (last turn failed)`);
    expect(context).not.toContain("private");
    expect(h.hostTurns).toHaveLength(1);
    expect(h.service.contextFor(COORDINATOR)).toContain("idle (last turn failed)");
    h.turns.set(WORKER, { id: "retry", failed: false });
    await h.service.sweep();
    const retried = h.service.contextFor(COORDINATOR);
    expect(retried).toContain("became idle at");
    expect(retried).not.toContain("failed");
    expect(h.hostTurns).toHaveLength(2);
  });
});

describe("a worker that finishes while its coordinator works", () => {
  /** A coordinator and its worker, both working, as the first sweep finds them. */
  async function bothWorking(extraPorts: Partial<CoordinatorServicePorts> = {}) {
    const h = harness(false, extraPorts);
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    h.states.set(COORDINATOR, "working");
    h.states.set(WORKER, "working");
    h.turns.set(WORKER, { id: "first", failed: false });
    await h.service.sweep();
    return h;
  }

  it("wakes the coordinator once, as soon as it is idle", async () => {
    const h = await bothWorking();
    h.states.set(WORKER, "idle");
    await h.service.sweep();
    expect(h.hostTurns).toEqual([]);
    h.states.set(COORDINATOR, "idle");
    await h.service.sweep();
    expect(h.hostTurns.map((turn) => turn.threadId)).toEqual([COORDINATOR]);
    expect(h.service.contextFor(COORDINATOR)).toContain(`${WORKER}@${PROJECT} became idle`);
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(1);
  });

  it("wakes it for one that finishes during the turn another worker's wake started", async () => {
    const h = await bothWorking();
    h.threads.set(OTHER, checkoutThread(OTHER, { coordinatorThreadId: COORDINATOR }));
    h.states.set(OTHER, "working");
    h.states.set(COORDINATOR, "idle");
    await h.service.sweep();
    h.states.set(WORKER, "idle");
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(1);
    h.service.contextFor(COORDINATOR);
    h.states.set(COORDINATOR, "working");
    h.states.set(OTHER, "idle");
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(1);
    h.states.set(COORDINATOR, "idle");
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(2);
    expect(h.service.contextFor(COORDINATOR)).toContain(`${OTHER}@${PROJECT} became idle`);
  });

  it("does not wake it for a change the turn a person started already carried", async () => {
    const h = await bothWorking();
    h.states.set(WORKER, "idle");
    await h.service.sweep();
    expect(h.service.contextFor(COORDINATOR)).toContain("became idle");
    h.states.set(COORDINATOR, "idle");
    await h.service.sweep();
    expect(h.hostTurns).toEqual([]);
  });

  it("does not wake it for a finished worker its own read or wait already told it about", async () => {
    const h = await bothWorking();
    h.states.set(WORKER, "idle");
    // The look can come before the sweep finds the change, or after it.
    h.service.saw(COORDINATOR, workerReference, "idle");
    await h.service.sweep();
    h.states.set(COORDINATOR, "idle");
    await h.service.sweep();
    expect(h.hostTurns).toEqual([]);

    h.states.set(COORDINATOR, "working");
    h.turns.set(WORKER, { id: "second", failed: false });
    await h.service.sweep();
    h.service.saw(COORDINATOR, workerReference, "idle");
    h.states.set(COORDINATOR, "idle");
    await h.service.sweep();
    expect(h.hostTurns).toEqual([]);

    // A turn that ended after the coordinator last looked is news again.
    h.turns.set(WORKER, { id: "third", failed: false });
    await h.service.sweep();
    expect(h.hostTurns.map((turn) => turn.threadId)).toEqual([COORDINATOR]);
  });

  it("still wakes it when another thread looked at its worker", async () => {
    const h = await bothWorking();
    h.states.set(WORKER, "idle");
    await h.service.sweep();
    h.service.saw(OTHER, workerReference, "idle");
    h.states.set(COORDINATOR, "idle");
    await h.service.sweep();
    expect(h.hostTurns.map((turn) => turn.threadId)).toEqual([COORDINATOR]);
  });

  it.each([
    { was: "waiting for the person", state: "waiting-for-person", turn: "first" },
    { was: "finished", state: "idle", turn: "second" },
  ] as const)(
    "does not wake it for a worker that was $was and works again",
    async ({ state, turn }) => {
      const h = await bothWorking();
      h.states.set(WORKER, state);
      await h.service.sweep();
      h.states.set(WORKER, "working");
      h.turns.set(WORKER, { id: turn, failed: false });
      h.states.set(COORDINATOR, "idle");
      await h.service.sweep();
      expect(h.hostTurns).toEqual([]);
      h.states.set(WORKER, "idle");
      await h.service.sweep();
      expect(h.hostTurns.map(({ sender }) => sender.worker?.change)).toEqual(["finished"]);
    },
  );

  it("wakes it for a second request in the turn whose first one it read", async () => {
    const h = await bothWorking();
    h.states.set(WORKER, "waiting-for-person");
    await h.service.sweep();
    h.service.saw(COORDINATOR, workerReference, "waiting-for-person");
    h.states.set(COORDINATOR, "idle");
    await h.service.sweep();
    expect(h.hostTurns).toEqual([]);
    h.states.set(WORKER, "working");
    await h.service.sweep();
    h.states.set(WORKER, "waiting-for-person");
    await h.service.sweep();
    expect(h.hostTurns.map((turn) => turn.threadId)).toEqual([COORDINATOR]);
  });

  it("wakes it for a worker that was still working when its wait ran out", async () => {
    const h = await bothWorking();
    h.service.saw(COORDINATOR, workerReference, "working");
    h.states.set(WORKER, "idle");
    h.states.set(COORDINATOR, "idle");
    await h.service.sweep();
    expect(h.hostTurns.map((turn) => turn.threadId)).toEqual([COORDINATOR]);
  });

  it("wakes it for what a worker did after the state its look gave", async () => {
    const h = await bothWorking();
    h.states.set(WORKER, "waiting-for-person");
    h.service.saw(COORDINATOR, workerReference, "idle");
    h.states.set(COORDINATOR, "idle");
    await h.service.sweep();
    expect(h.hostTurns.map(({ sender }) => sender.worker?.change)).toEqual(["needs-person"]);
  });

  it("does not answer a Stop with a wake for what changed during the stopped turn", async () => {
    const h = await bothWorking();
    h.threads.set(OTHER, checkoutThread(OTHER, { coordinatorThreadId: COORDINATOR }));
    h.states.set(OTHER, "working");
    h.turns.set(COORDINATOR, { id: "own", failed: false });
    await h.service.sweep();
    h.states.set(WORKER, "idle");
    await h.service.sweep();
    h.states.set(COORDINATOR, "idle");
    h.turns.set(COORDINATOR, { id: "own", failed: false, stopped: true });
    await h.service.sweep();
    await h.service.sweep();
    expect(h.hostTurns).toEqual([]);

    // A change after the Stop wakes it, and the turn hears of both.
    h.states.set(OTHER, "waiting-for-person");
    await h.service.sweep();
    expect(h.hostTurns.map((turn) => turn.threadId)).toEqual([COORDINATOR]);
    expect(h.service.contextFor(COORDINATOR)).toContain(`${WORKER}@${PROJECT} became idle`);
  });

  it("holds a change its hourly bound refuses until the bound allows a wake again", async () => {
    const h = await bothWorking();
    h.threads.set(COORDINATOR, coordinatorWithBounds({ wakesPerHour: 1 }));
    h.states.set(COORDINATOR, "idle");
    h.states.set(WORKER, "idle");
    await h.service.sweep();
    h.service.contextFor(COORDINATOR);
    h.turns.set(WORKER, { id: "second", failed: false });
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(1);
    h.clock += 60 * 60_000;
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(2);
  });

  it.each([
    { change: "is settled", overrides: { coordinator: true, completedAt: now } },
    { change: "is archived", overrides: { coordinator: true, lifecycle: "archived" } },
    { change: "stops coordinating", overrides: {} },
  ])("forgets the change once the coordinator $change", async ({ overrides }) => {
    const h = await bothWorking();
    h.states.set(WORKER, "idle");
    await h.service.sweep();
    h.states.set(COORDINATOR, "idle");
    h.threads.set(COORDINATOR, checkoutThread(COORDINATOR, { messageWake: true, ...overrides }));
    await h.service.sweep();
    // Taken up again later, it starts nothing of its own accord.
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, { coordinator: true, messageWake: true }),
    );
    await h.service.sweep();
    expect(h.hostTurns).toEqual([]);
  });
});

describe("the worker a wake names", () => {
  const senders = (h: Harness) => h.hostTurns.map(({ sender }) => sender);
  const linkedTo = (refresh: LinkedWorkerPort["refresh"]) =>
    harness(false, { linkedWorkers: () => fakeLinkedWorkers({ refresh }) });

  it.each([
    { change: "finished", state: "idle", failed: false, settled: {} },
    { change: "failed", state: "idle", failed: true, settled: {} },
    { change: "needs-person", state: "waiting-for-person", failed: false, settled: {} },
    { change: "settled", state: "idle", failed: true, settled: { completedAt: now } },
  ] as const)("says that it $change", async ({ change, state, failed, settled }) => {
    const h = harness();
    const worker = { coordinatorThreadId: COORDINATOR };
    h.threads.set(WORKER, checkoutThread(WORKER, worker));
    h.states.set(WORKER, "working");
    await h.service.sweep();
    h.states.set(WORKER, state);
    h.turns.set(WORKER, { id: "turn", failed });
    h.threads.set(WORKER, checkoutThread(WORKER, { ...worker, ...settled }));
    await h.service.sweep();
    expect(senders(h)).toEqual([{ kind: "wake", worker: { threadId: WORKER, change } }]);
  });

  it("counts the others that changed while the coordinator worked", async () => {
    const h = harness();
    for (const id of [WORKER, OTHER]) {
      h.threads.set(id, checkoutThread(id, { coordinatorThreadId: COORDINATOR }));
      h.states.set(id, "working");
    }
    h.states.set(COORDINATOR, "working");
    await h.service.sweep();
    h.states.set(WORKER, "idle");
    await h.service.sweep();
    h.states.set(OTHER, "waiting-for-person");
    await h.service.sweep();
    h.states.set(COORDINATOR, "idle");
    await h.service.sweep();
    expect(senders(h)).toEqual([
      { kind: "wake", worker: { threadId: WORKER, change: "finished", others: 1 } },
    ]);
  });

  it("names the computers of linked workers, and no worker once its computer is gone", async () => {
    let changes: ReadonlyArray<LinkedWorkerChange> = [
      { threadId: NEW_WORKER, state: "waiting-for-person", computer: "MacBook" },
      { threadId: OTHER, state: "idle", computer: "Studio" },
    ];
    const h = linkedTo(async () => changes);
    await h.service.sweep();
    changes = [{ threadId: NEW_WORKER, state: "idle" }];
    await h.service.sweep();
    expect(senders(h)).toEqual([
      {
        kind: "wake",
        worker: { threadId: NEW_WORKER, change: "needs-person", computer: "MacBook", others: 1 },
      },
      { kind: "wake" },
    ]);
  });

  it("does not wake for a linked worker it looked at itself, or one that works again", async () => {
    let changes: ReadonlyArray<LinkedWorkerChange> = [
      { threadId: NEW_WORKER, state: "waiting-for-person" },
    ];
    const seen = vi.fn();
    const h = harness(false, {
      linkedWorkers: () => fakeLinkedWorkers({ refresh: async () => changes, saw: seen }),
    });
    const heldBack = async () => {
      h.threads.set(COORDINATOR, checkoutThread(COORDINATOR, { coordinator: true }));
      await h.service.sweep();
    };
    const allowed = async (next: ReadonlyArray<LinkedWorkerChange>) => {
      changes = next;
      h.threads.set(
        COORDINATOR,
        checkoutThread(COORDINATOR, { coordinator: true, messageWake: true }),
      );
      await h.service.sweep();
    };
    await heldBack();
    h.service.saw(COORDINATOR, linkedReference, "waiting-for-person");
    expect(seen).toHaveBeenCalledExactlyOnceWith(
      COORDINATOR,
      linkedReference,
      "waiting-for-person",
    );
    await allowed([]);
    expect(h.hostTurns).toEqual([]);

    changes = [{ threadId: NEW_WORKER, state: "waiting-for-person" }];
    await heldBack();
    await allowed([{ threadId: NEW_WORKER, state: "working" }]);
    expect(h.hostTurns).toEqual([]);
  });

  it("wakes for a linked worker while a local one's change is past the rounds", async () => {
    let changes: ReadonlyArray<LinkedWorkerChange> = [];
    const h = linkedTo(async () => changes);
    h.threads.set(COORDINATOR, coordinatorWithBounds({ rounds: 1 }));
    await h.service.start(startCall({}));
    h.states.set(NEW_WORKER, "working");
    await h.service.sweep();
    h.states.set(NEW_WORKER, "idle");
    await h.service.sweep();
    expect(senders(h).filter(({ kind }) => kind === "wake")).toEqual([]);
    changes = [{ threadId: OTHER, state: "idle", computer: "Studio" }];
    await h.service.sweep();
    expect(senders(h).filter(({ kind }) => kind === "wake")).toEqual([
      {
        kind: "wake",
        worker: { threadId: OTHER, change: "finished", computer: "Studio", others: 1 },
      },
    ]);
  });

  it("names the worker of a wake it takes up again after a restart", async () => {
    const h = harness();
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    await h.service.continueWakeAfterRestart({
      threadId: COORDINATOR,
      wakeId: "81000000-0000-4000-8000-000000000421",
      cause: "notice",
      senderThreadId: WORKER,
      hop: 0,
      notice: { workerThreadId: WORKER, state: "idle", at: now, latestTurnFailed: true },
    });
    expect(senders(h)).toEqual([{ kind: "wake", worker: { threadId: WORKER, change: "failed" } }]);
  });
});

describe("naming a coordinator's workers", () => {
  it("keeps a linked wake when a local worker moves during refresh", async () => {
    let move: (() => void) | undefined;
    const h = harness(false, {
      linkedWorkers: () =>
        fakeLinkedWorkers({
          refresh: async () => {
            if (!move) return [];
            move();
            move = undefined;
            return [{ threadId: NEW_WORKER, state: "idle" }];
          },
        }),
    });
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    h.states.set(WORKER, "working");
    await h.service.sweep();
    h.states.set(WORKER, "idle");
    move = () => h.threads.set(WORKER, checkoutThread(WORKER));
    await h.service.sweep();
    await h.service.sweep();
    expect(h.hostTurns.map((turn) => turn.threadId)).toEqual([COORDINATOR]);
    expect(h.service.contextFor(COORDINATOR)).not.toContain(WORKER);
  });

  it("drops a queued failure if a worker leaves the Project before delivery", async () => {
    const h = harness();
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    h.states.set(COORDINATOR, "working");
    h.states.set(WORKER, "working");
    await h.service.sweep();
    h.states.set(WORKER, "idle");
    h.turns.set(WORKER, { id: "failed", failed: true });
    await h.service.sweep();
    h.threads.set(
      WORKER,
      checkoutThread(WORKER, {
        coordinatorThreadId: COORDINATOR,
        projectId: "40000000-0000-4000-8000-000000000002",
      }),
    );
    expect(h.service.contextFor(COORDINATOR)).not.toContain(WORKER);
  });

  it("lists only its own unarchived workers and ignores notices from another Project", async () => {
    const h = harness();
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    const elsewhere = "20000000-0000-4000-8000-0000000000bb";
    h.threads.set(
      elsewhere,
      checkoutThread(elsewhere, {
        coordinatorThreadId: COORDINATOR,
        projectId: "40000000-0000-4000-8000-000000000002",
      }),
    );
    h.threads.set(
      NEW_WORKER,
      checkoutThread(NEW_WORKER, { coordinatorThreadId: COORDINATOR, lifecycle: "archived" }),
    );
    h.threads.set(OTHER, checkoutThread(OTHER));

    expect(h.service.workersOf(COORDINATOR)).toEqual({ workers: [WORKER], truncated: false });
    h.states.set(elsewhere, "working");
    await h.service.sweep();
    h.states.set(elsewhere, "idle");
    h.turns.set(elsewhere, { id: "other-project-turn", failed: true });
    await h.service.sweep();
    expect(h.hostTurns).toEqual([]);
    expect(h.service.contextFor(COORDINATOR)).not.toContain(elsewhere);
  });

  it("names nothing for a worker, an ordinary thread, or a thread that stopped coordinating", () => {
    const h = harness();
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    h.threads.set(OTHER, checkoutThread(OTHER));

    expect(h.service.workersOf(WORKER)).toBeUndefined();
    expect(h.service.workersOf(OTHER)).toBeUndefined();
    expect(h.service.workersOf("20000000-0000-4000-8000-0000000000ff")).toBeUndefined();

    // The lineage stays on the worker as history, but the former coordinator
    // no longer reads through it.
    h.threads.set(COORDINATOR, checkoutThread(COORDINATOR));
    expect(h.service.workersOf(COORDINATOR)).toBeUndefined();
  });

  it("names the newest workers and says so when there are more than the roster holds", () => {
    const h = harness();
    for (let index = 0; index < 34; index += 1) {
      const id = `20000000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`;
      h.threads.set(
        id,
        checkoutThread(id, {
          coordinatorThreadId: COORDINATOR,
          updatedAt: new Date(Date.parse(now) + index * 1_000).toISOString(),
        }),
      );
    }

    const roster = h.service.workersOf(COORDINATOR);
    expect(roster?.workers).toHaveLength(32);
    expect(roster?.truncated).toBe(true);
    expect(roster?.workers[0]).toBe("20000000-0000-4000-8000-000000000133");
  });
});

describe("telling a coordinator what its own turn may do", () => {
  it.each([
    { thread: "a named coordinator", projectConversation: false },
    { thread: "the Project conversation", projectConversation: true },
  ])("calls the turn of $thread read-only only while it is Strict", ({ projectConversation }) => {
    const h = harness(projectConversation);
    h.outsideStrict.add(COORDINATOR);
    const roster = h.service.contextFor(COORDINATOR);
    expect(roster).not.toContain("This turn is read-only");
    expect(roster).toContain("start them with octant_threads start and message them with send");

    h.outsideStrict.delete(COORDINATOR);
    expect(h.service.contextFor(COORDINATOR)).toContain("This turn is read-only under Strict");
  });

  it.each([
    { thread: "a named coordinator", projectConversation: false },
    { thread: "the Project conversation", projectConversation: true },
  ])(
    "tells $thread to end its turn only while a worker would wake it",
    ({ projectConversation }) => {
      const h = harness(projectConversation);
      expect(h.service.contextFor(COORDINATOR)).toContain("end your turn instead of calling wait");

      // With its wake switch off, or at Plan, nothing would start the next turn.
      h.threads.set(COORDINATOR, checkoutThread(COORDINATOR, { coordinator: true }));
      expect(h.service.contextFor(COORDINATOR)).not.toContain("end your turn");
      h.threads.set(
        COORDINATOR,
        checkoutThread(COORDINATOR, {
          coordinator: true,
          messageWake: true,
          executionPolicy: "plan",
        }),
      );
      expect(h.service.contextFor(COORDINATOR)).not.toContain("end your turn");
    },
  );

  it("leaves that out of the last turn its rounds allow, and once the hour's wakes are used up", async () => {
    for (const { bounds, advised } of [
      { bounds: { rounds: 4, wakesPerHour: 30 }, advised: [true, false] },
      { bounds: { rounds: 100, wakesPerHour: 2 }, advised: [true, false] },
      { bounds: { rounds: 100, wakesPerHour: 30 }, advised: [true, true] },
    ]) {
      const rosters: string[] = [];
      // The host composes the roster while it starts the turn, as here.
      const h: Harness = harness(false, {
        startHostTurn: async (threadId) => {
          const operationId = `turn-${String(rosters.length)}-${String(threadId)}`;
          if (threadId === COORDINATOR) rosters.push(h.service.contextFor(COORDINATOR) ?? "");
          h.turns.set(String(threadId), { id: operationId, failed: false });
          return { status: "started", operationId };
        },
      });
      h.threads.set(COORDINATOR, coordinatorWithBounds(bounds));
      h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
      h.states.set(WORKER, "working");
      await h.service.sweep();
      h.states.set(WORKER, "idle");
      await h.service.sweep();
      // The coordinator sends its worker a revision, which it finishes.
      h.service.onCommittedEvents([sent(COORDINATOR, WORKER)]);
      await Promise.resolve();
      await h.service.sweep();
      expect(rosters.map((roster) => roster.includes("end your turn instead"))).toEqual(advised);
    }
  });

  it("leaves it out of a turn taken up after a restart that is the last its rounds allow", async () => {
    const rosters: string[] = [];
    const h: Harness = harness(false, {
      startHostTurn: async (threadId) => {
        rosters.push(h.service.contextFor(String(threadId)) ?? "");
        return { status: "started", operationId: `turn-${String(rosters.length)}` };
      },
    });
    h.threads.set(COORDINATOR, coordinatorWithBounds({ rounds: 4, wakesPerHour: 30 }));
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    for (const hop of [1, 2]) {
      await h.service.continueWakeAfterRestart({
        threadId: COORDINATOR,
        wakeId: "81000000-0000-4000-8000-000000000421",
        cause: "notice",
        senderThreadId: WORKER,
        hop,
        notice: { workerThreadId: WORKER, state: "idle", at: now },
      });
    }
    expect(rosters.map((roster) => roster.includes("end your turn instead"))).toEqual([
      true,
      false,
    ]);
  });

  it("explains other computers only while one is linked or holds a worker of its", () => {
    let computers = false;
    let rows: ReadonlyArray<string> = [];
    const h = harness(false, {
      linkedWorkers: () => fakeLinkedWorkers({ roster: () => rows, hasComputers: () => computers }),
    });
    expect(h.service.contextFor(COORDINATOR)).not.toContain("another computer");
    computers = true;
    expect(h.service.contextFor(COORDINATOR)).toContain("For work on another computer");
    computers = false;
    rows = [`- ${NEW_WORKER}@${PROJECT}@${OTHER}: idle`];
    expect(h.service.contextFor(COORDINATOR)).toContain("For work on another computer");
  });
});

describe("after a coordinator stops coordinating", () => {
  it("no longer wakes its former workers without their own switch", async () => {
    const h = harness();
    h.threads.set(COORDINATOR, checkoutThread(COORDINATOR));
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    h.service.onCommittedEvents([sent(COORDINATOR, WORKER)]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.hostTurns).toEqual([]);
  });
});

describe("a worker turn that starts and finishes between sweeps", () => {
  it("still tells the coordinator the worker finished", async () => {
    const h = harness();
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    h.turns.set(WORKER, { id: "turn-a", failed: false });
    await h.service.sweep();
    expect(h.hostTurns).toEqual([]);
    h.turns.set(WORKER, { id: "turn-b", failed: false });
    await h.service.sweep();
    expect(h.hostTurns.map((turn) => turn.threadId)).toEqual([COORDINATOR]);
    expect(h.service.contextFor(COORDINATOR)).toContain(`${WORKER}@${PROJECT} became idle`);
  });
});

describe("coordinator host-checked done-when conditions", () => {
  const doneWhen = {
    items: [
      {
        kind: "pull-request-merged" as const,
        repositoryOwner: "Ogard-Labs",
        repositoryName: "octant",
        number: 42,
      },
      {
        kind: "pull-request-checks-green" as const,
        repositoryOwner: "Ogard-Labs",
        repositoryName: "octant",
        number: 42,
      },
      { kind: "thread-done" as const, threadId: WORKER },
    ],
  };

  const verifiedPr42 = {
    repositoryOwner: "Ogard-Labs",
    repositoryName: "octant",
    number: 42,
    headSha: "a".repeat(40),
    checksHeadSha: "a".repeat(40),
  } as const;

  it("wakes the coordinator with the unmet part of its condition", async () => {
    const h = harness();
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        messageWake: true,
        coordinatorBounds: { rounds: 2, wakesPerHour: 2 },
        coordinatorDoneWhen: doneWhen,
      }),
    );
    h.threads.set(
      WORKER,
      checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR, markedDoneAt: now }),
    );
    const prKey = coordinatorDoneWhenPullRequestKey("Ogard-Labs", "octant", 42);
    h.pullRequests.set(prKey, {
      status: "observed",
      state: "open",
      requiredChecks: "green",
      ...verifiedPr42,
    });

    await h.service.sweep();
    // Both conditions for PR #42 coalesce into one forge read.
    expect(h.prChecks).toHaveLength(1);
    expect(h.prChecks[0]?.requiredChecks).toBe(true);
    expect(h.hostTurns).toHaveLength(1);
    expect(h.hostTurns[0]?.threadId).toBe(COORDINATOR);
    // Reports ONLY the unmet PR merge item; omits green checks and Done thread.
    expect(h.hostTurns[0]?.prompt).toContain(
      "pull request Ogard-Labs/octant#42 is not merged (open)",
    );
    expect(h.hostTurns[0]?.prompt).not.toContain("required checks");
    expect(h.hostTurns[0]?.prompt).not.toContain(WORKER);
    expect(h.service.contextFor(COORDINATOR)).toContain(
      "pull request Ogard-Labs/octant#42 is not merged (open)",
    );

    // Backoff prevents re-checking before the initial delay elapses.
    h.clock += COORDINATOR_DONE_WHEN_INITIAL_DELAY_MS - 1_000;
    await h.service.sweep();
    expect(h.prChecks).toHaveLength(1);
    expect(h.hostTurns).toHaveLength(1);

    // After the initial delay elapses, checks again and wakes once more.
    h.clock += 1_000;
    await h.service.sweep();
    expect(h.prChecks).toHaveLength(2);
    expect(h.hostTurns).toHaveLength(2);

    // Backoff doubles to 2x; sweeping after only 1x does not check.
    h.clock += COORDINATOR_DONE_WHEN_INITIAL_DELAY_MS;
    await h.service.sweep();
    expect(h.prChecks).toHaveLength(2);

    // After 2x, checks again, but coordinator's round/wake bound (2) stops another wake.
    h.clock += COORDINATOR_DONE_WHEN_INITIAL_DELAY_MS;
    await h.service.sweep();
    expect(h.prChecks).toHaveLength(3);
    expect(h.hostTurns).toHaveLength(2);

    // Survives host restart: a new service resumes checking from the journaled thread record.
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        messageWake: true,
        coordinatorBounds: { rounds: 10, wakesPerHour: 10 },
        coordinatorDoneWhen: doneWhen,
      }),
    );
    const restarted = h.restart();
    await restarted.sweep();
    expect(h.prChecks).toHaveLength(4);
    expect(h.hostTurns).toHaveLength(3);
  });

  it("reports a worker settling once and stops checking its condition", async () => {
    const h = harness();
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        messageWake: true,
        coordinatorDoneWhen: { items: [{ kind: "thread-done", threadId: WORKER }] },
      }),
    );
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    await h.service.sweep();
    expect(h.hostTurns[0]?.prompt).toContain(`thread ${WORKER} is not settled`);

    h.threads.set(
      WORKER,
      checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR, completedAt: now }),
    );
    h.clock += COORDINATOR_DONE_WHEN_INITIAL_DELAY_MS;
    await h.service.sweep();
    // The roster change wakes the coordinator independently of condition checks.
    expect(h.hostTurns[1]?.prompt).toContain("one of your workers changed state");
    const roster = h.service.contextFor(COORDINATOR);
    expect(roster).toContain(`${WORKER}@${PROJECT} became settled`);
    expect(roster).not.toContain("Done-when items still unmet");
    h.clock += 60 * 60_000;
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(2);
    expect(h.prChecks).toHaveLength(0);
  });

  it("stops checking once the condition holds", async () => {
    const h = harness();
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        messageWake: true,
        coordinatorDoneWhen: doneWhen,
      }),
    );
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    const prKey = coordinatorDoneWhenPullRequestKey("Ogard-Labs", "octant", 42);
    h.pullRequests.set(prKey, {
      status: "observed",
      state: "open",
      requiredChecks: "failing",
    });

    await h.service.sweep();
    expect(h.prChecks).toHaveLength(1);
    expect(h.hostTurns).toHaveLength(1);

    // Now every condition holds.
    h.pullRequests.set(prKey, {
      status: "observed",
      state: "merged",
      requiredChecks: "green",
      ...verifiedPr42,
    });
    h.threads.set(
      WORKER,
      checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR, markedDoneAt: now }),
    );
    h.clock += COORDINATOR_DONE_WHEN_INITIAL_DELAY_MS;
    await h.service.sweep();
    expect(h.prChecks).toHaveLength(2);
    // Satisfied check does not wake the coordinator again.
    expect(h.hostTurns).toHaveLength(1);
    expect(h.service.contextFor(COORDINATOR)).not.toContain("Done-when items still unmet");

    // Subsequent sweeps far in the future perform no further checks.
    h.clock += 60 * 60_000;
    await h.service.sweep();
    h.clock += 60 * 60_000;
    await h.service.sweep();
    expect(h.prChecks).toHaveLength(2);
    expect(h.hostTurns).toHaveLength(1);

    // Clearing the condition or stopping/archiving the coordinator also stops checking.
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        messageWake: true,
        coordinatorDoneWhen: { items: [{ kind: "thread-done", threadId: OTHER }] },
      }),
    );
    h.threads.set(OTHER, checkoutThread(OTHER));
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(2);
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, { coordinator: true, messageWake: true }),
    );
    h.clock += 60 * 60_000;
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(2);
  });

  it("never starts a worker", async () => {
    const h = harness();
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        messageWake: true,
        coordinatorDoneWhen: doneWhen,
      }),
    );
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    const prKey = coordinatorDoneWhenPullRequestKey("Ogard-Labs", "octant", 42);
    h.pullRequests.set(prKey, {
      status: "observed",
      state: "open",
      requiredChecks: "pending",
    });

    await h.service.sweep();
    h.clock += COORDINATOR_DONE_WHEN_INITIAL_DELAY_MS;
    await h.service.sweep();
    h.pullRequests.set(prKey, {
      status: "observed",
      state: "merged",
      requiredChecks: "green",
    });
    h.threads.set(
      WORKER,
      checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR, markedDoneAt: now }),
    );
    h.clock += COORDINATOR_DONE_WHEN_INITIAL_DELAY_MS * 2;
    await h.service.sweep();

    expect(h.hostTurns.length).toBeGreaterThan(0);
    expect(h.hostTurns.every((turn) => turn.threadId === COORDINATOR)).toBe(true);
    expect(h.executed).toEqual([]);
    expect(h.proposals).toEqual([]);
  });

  it("does not re-arm a satisfied condition after restart even if a check later regresses, and re-arms after clearing", async () => {
    const h = harness();
    const checksOnly = {
      items: [
        {
          kind: "pull-request-checks-green" as const,
          repositoryOwner: "Ogard-Labs",
          repositoryName: "octant",
          number: 42,
        },
      ],
    };
    const prKey = coordinatorDoneWhenPullRequestKey("Ogard-Labs", "octant", 42);
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        messageWake: true,
        coordinatorDoneWhen: checksOnly,
      }),
    );
    h.pullRequests.set(prKey, {
      status: "observed",
      state: "open",
      requiredChecks: "green",
      ...verifiedPr42,
    });

    // Condition holds on first sweep and persists satisfaction.
    await h.service.sweep();
    expect(h.prChecks).toHaveLength(1);
    expect(h.hostTurns).toHaveLength(0);

    // After restart, CI turns red on a new push: the already-satisfied condition stays stopped.
    h.pullRequests.set(prKey, {
      status: "observed",
      state: "open",
      requiredChecks: "failing",
      ...verifiedPr42,
    });
    const restarted = h.restart();
    await restarted.sweep();
    expect(h.prChecks).toHaveLength(1);
    expect(h.hostTurns).toHaveLength(0);

    // Clearing the condition via thread-updated resets satisfaction so re-setting it re-arms checks.
    const cleared = checkoutThread(COORDINATOR, {
      coordinator: true,
      messageWake: true,
      version: 2,
    });
    h.threads.set(COORDINATOR, cleared);
    restarted.onCommittedEvents([
      {
        eventId: "81000000-0000-4000-8000-000000000301",
        eventName: "thread.updated@1",
        eventVersion: 1,
        globalSequence: 1,
        aggregateType: "thread.checkout",
        aggregateId: COORDINATOR,
        aggregateVersion: 2,
        correlationId: "81000000-0000-4000-8000-000000000302",
        actor: { kind: "local-user", actorId: "octant-local" },
        occurredAt: now,
        payload: { kind: "thread-updated", thread: cleared },
      } as unknown as EventEnvelope,
    ]);
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        messageWake: true,
        coordinatorDoneWhen: checksOnly,
        version: 3,
      }),
    );
    const restartedAgain = h.restart();
    await restartedAgain.sweep();
    expect(h.prChecks).toHaveLength(2);
    expect(h.hostTurns).toHaveLength(1);
  });

  it("re-evaluates done-when live on restart wake recovery and drops stale wakes when the condition now holds", async () => {
    const h = harness();
    const prKey = coordinatorDoneWhenPullRequestKey("Ogard-Labs", "octant", 42);
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        messageWake: true,
        coordinatorDoneWhen: doneWhen,
      }),
    );
    h.threads.set(
      WORKER,
      checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR, markedDoneAt: now }),
    );
    // PR merged and checks green while offline: recovered wake must drop without waking.
    h.pullRequests.set(prKey, {
      status: "observed",
      state: "merged",
      requiredChecks: "green",
      ...verifiedPr42,
    });
    const dropped = await h.service.continueWakeAfterRestart({
      threadId: COORDINATOR,
      wakeId: "81000000-0000-4000-8000-000000000401",
      cause: "done-when",
      senderThreadId: COORDINATOR,
      hop: 0,
      unmet: ["pull request Ogard-Labs/octant#42 is not merged (open)"],
    });
    expect(dropped).toEqual({ kind: "superseded" });
    expect(h.hostTurns).toEqual([]);

    // When still unmet, recovery uses fresh unmet items rather than stale saved ones.
    const h2 = harness();
    h2.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        messageWake: true,
        coordinatorDoneWhen: doneWhen,
      }),
    );
    h2.threads.set(
      WORKER,
      checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR, markedDoneAt: now }),
    );
    h2.pullRequests.set(prKey, {
      status: "observed",
      state: "open",
      requiredChecks: "green",
      ...verifiedPr42,
    });
    const dispatched = await h2.service.continueWakeAfterRestart({
      threadId: COORDINATOR,
      wakeId: "81000000-0000-4000-8000-000000000402",
      cause: "done-when",
      senderThreadId: COORDINATOR,
      hop: 0,
      unmet: [
        "pull request Ogard-Labs/octant#42 is not merged (open)",
        "pull request Ogard-Labs/octant#42 required checks are failing",
      ],
    });
    expect(dispatched).toEqual({ kind: "dispatched" });
    expect(h2.hostTurns).toHaveLength(1);
    expect(h2.hostTurns[0]?.prompt).toContain("is not merged (open)");
    expect(h2.hostTurns[0]?.prompt).not.toContain("required checks are failing");
  });

  it("never treats a designated planner thread as Done during done-when evaluation", async () => {
    const h = harness();
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        messageWake: true,
        coordinatorDoneWhen: { items: [{ kind: "thread-done", threadId: OTHER }] },
      }),
    );
    h.threads.set(OTHER, checkoutThread(OTHER, { markedDoneAt: now }));
    h.planners.add(OTHER);

    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(1);
    expect(h.hostTurns[0]?.prompt).toContain(`thread ${OTHER} is not settled`);
  });

  it("skips dispatching a recovered done-when wake if waking is turned off during live evaluation", async () => {
    const h = harness();
    const prKey = coordinatorDoneWhenPullRequestKey("Ogard-Labs", "octant", 42);
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        messageWake: true,
        coordinatorDoneWhen: doneWhen,
      }),
    );
    h.threads.set(
      WORKER,
      checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR, markedDoneAt: now }),
    );
    h.pullRequests.set(prKey, { status: "observed", state: "open", requiredChecks: "green" });

    let markStarted: (() => void) | undefined;
    const observationStarted = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    let releaseObservation: (() => void) | undefined;
    const wait = new Promise<void>((resolve) => {
      releaseObservation = resolve;
    });
    const pausedService = new CoordinatorService({
      readThread: (id) => h.threads.get(id),
      readThreads: () => [...h.threads.values()],
      readProject: () => ({ type: "code", lifecycle: "active" }) as unknown as Project,
      readSettings: () => h.settings,
      isDesignatedPlanner: (id) => h.planners.has(id),
      isMarked: (id) => h.marked.has(id),
      threadActivity: (id) => ({ state: h.states.get(id) ?? "idle", latestTurn: h.turns.get(id) }),
      providerKnown: () => true,
      executeCode: async () => {
        throw new Error("unexpected command");
      },
      startHostTurn: async (threadId, prompt, sender) => {
        h.hostTurns.push({ threadId: String(threadId), prompt, sender });
        return { status: "started", operationId: "turn-1" };
      },
      propose: () => ({ status: "refused", message: "unused" }),
      counts: openCountStore(countStoreFile()),
      observePullRequest: async () => {
        markStarted?.();
        await wait;
        return { status: "observed", state: "open", requiredChecks: "green" };
      },
      uuid: () => NEW_WORKER,
      now: () => h.clock,
    });
    const recovery = pausedService.continueWakeAfterRestart({
      threadId: COORDINATOR,
      wakeId: "81000000-0000-4000-8000-000000000403",
      cause: "done-when",
      senderThreadId: COORDINATOR,
      hop: 0,
      unmet: ["pull request Ogard-Labs/octant#42 is not merged (open)"],
    });
    await observationStarted;
    // Person turns Wake when a message arrives off while live check is in flight.
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        coordinatorDoneWhen: doneWhen,
      }),
    );
    releaseObservation?.();

    expect(await recovery).toEqual({ kind: "superseded" });
    expect(h.hostTurns).toEqual([]);
  });

  it("enforces custom coordinator bounds on restart wake recovery and coalesces overlapping sweeps", async () => {
    const h = harness();
    const prKey = coordinatorDoneWhenPullRequestKey("Ogard-Labs", "octant", 42);
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        messageWake: true,
        coordinatorBounds: { rounds: 1, wakesPerHour: 1 },
        coordinatorDoneWhen: doneWhen,
      }),
    );
    h.threads.set(
      WORKER,
      checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR, markedDoneAt: now }),
    );
    h.pullRequests.set(prKey, { status: "observed", state: "open", requiredChecks: "green" });

    // A recovered wake at hop 1 exceeds the custom rounds: 1 bound and must be
    // dropped rather than falling back to the larger default rounds bound.
    expect(
      await h.service.continueWakeAfterRestart({
        threadId: COORDINATOR,
        wakeId: "81000000-0000-4000-8000-000000000411",
        cause: "done-when",
        senderThreadId: COORDINATOR,
        hop: 1,
        unmet: ["pull request Ogard-Labs/octant#42 is not merged (open)"],
      }),
    ).toEqual({ kind: "superseded" });
    expect(h.hostTurns).toHaveLength(0);

    // Hop 0 remains within the custom rounds: 1 bound and dispatches.
    expect(
      await h.service.continueWakeAfterRestart({
        threadId: COORDINATOR,
        wakeId: "81000000-0000-4000-8000-000000000410",
        cause: "done-when",
        senderThreadId: COORDINATOR,
        hop: 0,
        unmet: ["pull request Ogard-Labs/octant#42 is not merged (open)"],
      }),
    ).toEqual({ kind: "dispatched" });
    expect(h.hostTurns).toHaveLength(1);

    // Overlapping sweep() calls do not perform duplicate pull-request checks or duplicate wakes.
    const h2 = harness();
    h2.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        messageWake: true,
        coordinatorDoneWhen: doneWhen,
      }),
    );
    h2.threads.set(
      WORKER,
      checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR, markedDoneAt: now }),
    );
    let markChecking: (() => void) | undefined;
    const checking = new Promise<void>((resolve) => {
      markChecking = resolve;
    });
    let releaseCheck: (() => void) | undefined;
    const holdCheck = new Promise<void>((resolve) => {
      releaseCheck = resolve;
    });
    let observations = 0;
    const guarded = new CoordinatorService({
      readThread: (id) => h2.threads.get(id),
      readThreads: () => [...h2.threads.values()],
      readProject: () => ({ type: "code", lifecycle: "active" }) as unknown as Project,
      readSettings: () => h2.settings,
      isDesignatedPlanner: (id) => h2.planners.has(id),
      isMarked: (id) => h2.marked.has(id),
      threadActivity: (id) => ({
        state: h2.states.get(id) ?? "idle",
        latestTurn: h2.turns.get(id),
      }),
      providerKnown: () => true,
      executeCode: async () => {
        throw new Error("unexpected command");
      },
      startHostTurn: async (threadId, prompt, sender) => {
        h2.hostTurns.push({ threadId: String(threadId), prompt, sender });
        return { status: "started", operationId: "turn-1" };
      },
      propose: () => ({ status: "refused", message: "unused" }),
      counts: openCountStore(countStoreFile()),
      observePullRequest: async () => {
        observations += 1;
        markChecking?.();
        await holdCheck;
        return { status: "observed", state: "open", requiredChecks: "green" };
      },
      uuid: () => NEW_WORKER,
      now: () => h2.clock,
    });
    const firstSweep = guarded.sweep();
    await checking;
    const overlappingSweep = guarded.sweep();
    releaseCheck?.();
    await Promise.all([firstSweep, overlappingSweep]);
    expect(observations).toBe(1);
    expect(h2.hostTurns).toHaveLength(1);
  });
});

describe("coordinator playbook runs", () => {
  const RUN = "7f000000-0000-4000-8000-000000000001";
  const HELPER_ONE = "7f000000-0000-4000-8000-000000000002";
  const HELPER_TWO = "7f000000-0000-4000-8000-000000000003";

  function liveRun(): PlaybookRun {
    const step = (title: string, kind: "work" | "ask") => ({
      title,
      instructions: `Instruction an agent wrote for ${title}`,
      kind,
      ...(kind === "ask" ? { question: { choices: ["Yes", "No"] } } : {}),
    });
    return {
      playbookRunId: RUN as PlaybookRun["playbookRunId"],
      threadId: COORDINATOR as PlaybookRun["threadId"],
      projectId: PROJECT as PlaybookRun["projectId"],
      playbookId: "7f000000-0000-4000-8000-000000000004" as PlaybookRun["playbookId"],
      revisionId: "7f000000-0000-4000-8000-000000000005" as PlaybookRun["revisionId"],
      name: "Playbook name an agent wrote",
      steps: [step("Survey", "work"), step("Change", "work"), step("Go ahead?", "ask")],
      startedAt: now as PlaybookRun["startedAt"],
      stepStates: [
        {
          step: 1,
          status: "done",
          attempt: 1,
          helperRunId: HELPER_ONE as PlaybookRun["stepStates"][number]["helperRunId"],
          result: { secret: "Result text a helper wrote" },
          resultSource: "helper",
        },
        {
          step: 2,
          status: "running",
          attempt: 1,
          helperRunId: HELPER_TWO as PlaybookRun["stepStates"][number]["helperRunId"],
        },
        { step: 3, status: "pending", attempt: 0 },
      ],
    };
  }

  function playbookPort(changed: Set<string>) {
    return {
      playbooks: {
        liveRunsOf: (threadId: string) => (threadId === COORDINATOR ? [liveRun()] : []),
        playbookCount: () => 2,
        changedThreads: () => [...changed],
        settleChanged: (threadId: string) => {
          changed.delete(threadId);
        },
      },
    } satisfies Partial<CoordinatorServicePorts>;
  }

  it("a coordinator turn after a restart lists each live run's done and running steps, with no title, instruction or result", () => {
    const h = harness(false, playbookPort(new Set()));
    const context = h.restart().contextFor(COORDINATOR) ?? "";
    expect(context).toContain(
      `- ${RUN}: 1 work done helper ${HELPER_ONE}; 2 work running helper ${HELPER_TWO}; 3 ask pending`,
    );
    expect(context).toContain("This Project has 2 saved playbooks.");
    for (const agentText of [
      "Survey",
      "Instruction an agent wrote",
      "Playbook name an agent wrote",
      "Result text a helper wrote",
    ]) {
      expect(context).not.toContain(agentText);
    }
  });

  it("wakes an idle coordinator with a live run after a restart and when a step changes, holds a change its wake bound refuses until the bound allows it, and not when its wake switch is off", async () => {
    // The playbook service queues every coordinator with a live run at start-up.
    const changed = new Set<string>([COORDINATOR]);
    const h = harness(false, playbookPort(changed));
    h.threads.set(COORDINATOR, coordinatorWithBounds({ wakesPerHour: 2 }));

    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(1);
    expect(h.hostTurns[0]?.prompt).toContain("one of your playbook runs or staged starts changed");
    expect(changed.size).toBe(0);

    // A change while the coordinator works waits until it is idle.
    changed.add(COORDINATOR);
    h.states.set(COORDINATOR, "working");
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(1);
    expect(changed.has(COORDINATOR)).toBe(true);
    h.states.set(COORDINATOR, "idle");
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(2);

    // The hourly bound holds: a third change in the hour wakes nothing, and
    // stays queued until the bound allows a wake again.
    changed.add(COORDINATOR);
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(2);
    expect(changed.has(COORDINATOR)).toBe(true);
    h.clock += 60 * 60_000;
    await h.service.sweep();
    expect(h.hostTurns).toHaveLength(3);
    expect(changed.size).toBe(0);

    // With its wake switch off the coordinator is never woken.
    const off = new Set<string>([COORDINATOR]);
    const quiet = harness(false, playbookPort(off));
    quiet.threads.set(COORDINATOR, checkoutThread(COORDINATOR, { coordinator: true }));
    await quiet.service.sweep();
    expect(quiet.hostTurns).toEqual([]);
  });

  it("wakes a coordinator for every change of a run longer than its rounds, since a run's own changes do not count as rounds", async () => {
    const changed = new Set<string>();
    const h = harness(false, playbookPort(changed));
    h.threads.set(COORDINATOR, coordinatorWithBounds({ rounds: 3, wakesPerHour: 30 }));
    for (let step = 1; step <= 8; step += 1) {
      changed.add(COORDINATOR);
      await h.service.sweep();
      expect(h.hostTurns).toHaveLength(step);
      expect(changed.size).toBe(0);
    }
  });

  it("lets a late playbook turn and its worker still wake each other for the rounds", async () => {
    const changed = new Set<string>();
    const h = harness(false, playbookPort(changed));
    h.threads.set(COORDINATOR, coordinatorWithBounds({ rounds: 3, wakesPerHour: 30 }));
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    for (let step = 1; step <= 5; step += 1) {
      changed.add(COORDINATOR);
      await h.service.sweep();
    }
    // The fifth playbook turn asks its worker, and the worker answers.
    h.service.onCommittedEvents([sent(COORDINATOR, WORKER)]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    h.service.onCommittedEvents([sent(WORKER, COORDINATOR)]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.hostTurns.map((turn) => turn.threadId)).toEqual([
      ...Array.from({ length: 5 }, () => COORDINATOR),
      WORKER,
      COORDINATOR,
    ]);
  });

  it("keeps a playbook change that arrives while a wake turn starts for the next wake", async () => {
    const changed = new Set<string>([COORDINATOR]);
    const turns: Array<string> = [];
    const h = harness(false, {
      ...playbookPort(changed),
      startHostTurn: async (threadId) => {
        turns.push(String(threadId));
        // A helper's output lands while the turn is starting.
        changed.add(COORDINATOR);
        return { status: "started", operationId: `turn-${String(threadId)}` };
      },
    });
    h.threads.set(COORDINATOR, coordinatorWithBounds({ wakesPerHour: 5 }));
    await h.service.sweep();
    expect(turns).toEqual([COORDINATOR]);
    expect(changed.has(COORDINATOR)).toBe(true);
  });

  it("records inherited provider, model, and model option values on an approval-gated coordinator proposal", async () => {
    const proposedOptions: Array<unknown> = [];
    const h = harness(false, {
      readModelOptions: () => [
        {
          id: "thought_level",
          displayName: "Thought level",
          kind: "selection",
          values: ["low", "medium", "high"],
        },
      ],
      propose: (_coordinator, _draft, workerOptions) => {
        proposedOptions.push(workerOptions);
        return { status: "proposed", proposalId: "proposal-opts" };
      },
    });
    h.settings = { coordinatorStarting: "propose-for-approval" } as unknown as CheckoutSettings;
    const coordinator = h.threads.get(COORDINATOR);
    const result = await h.service.start(
      startCall({
        options: { thought_level: "high" },
      }),
    );
    expect(result.isError).toBe(false);
    expect(result.result).toMatchObject({ status: "proposed", proposalId: "proposal-opts" });
    expect(proposedOptions[0]).toMatchObject({
      providerInstanceId: String(coordinator?.providerInstanceId),
      modelId: String(coordinator?.modelId),
      modelOptionValues: { thought_level: "high" },
    });
  });

  it("includes Project-wide host-fact work and PR evidence in the Project conversation roster without titles", () => {
    const OTHER_COORD = "20000000-0000-4000-8000-000000000010";
    const OTHER_WORKER = "20000000-0000-4000-8000-000000000011";
    const STANDALONE_WORKING = "20000000-0000-4000-8000-000000000012";
    const STANDALONE_IDLE = "20000000-0000-4000-8000-000000000013";
    const STANDALONE_WITH_PR = "20000000-0000-4000-8000-000000000014";
    const evidence = new Map([
      [
        WORKER,
        {
          pullRequest: { number: 42, state: "open" as const, checks: "passing" as const },
          changedFiles: 3,
          insertions: 48,
          deletions: 12,
        },
      ],
      [
        OTHER_WORKER,
        {
          pullRequest: { number: 43, state: "open" as const, checks: "failing" as const },
        },
      ],
      [
        STANDALONE_WITH_PR,
        {
          pullRequest: { number: 44, state: "draft" as const },
        },
      ],
    ]);
    const h = harness(true, {
      isProjectConversation: (thread) => String(thread.id) === COORDINATOR,
      threadEvidence: () => evidence,
    });
    h.threads.set(
      WORKER,
      checkoutThread(WORKER, {
        coordinatorThreadId: COORDINATOR,
        title: "Secret own worker title",
        updatedAt: "2026-11-10T12:05:00.000Z",
      }),
    );
    h.threads.set(
      OTHER_COORD,
      checkoutThread(OTHER_COORD, {
        coordinator: true,
        title: "Secret other coordinator title",
        updatedAt: "2026-11-10T12:01:00.000Z",
      }),
    );
    h.threads.set(
      OTHER_WORKER,
      checkoutThread(OTHER_WORKER, {
        coordinatorThreadId: OTHER_COORD,
        title: "Secret other worker title",
        updatedAt: "2026-11-10T12:04:00.000Z",
      }),
    );
    h.threads.set(
      STANDALONE_WORKING,
      checkoutThread(STANDALONE_WORKING, {
        title: "Secret standalone title",
        updatedAt: "2026-11-10T12:03:00.000Z",
      }),
    );
    h.threads.set(
      STANDALONE_IDLE,
      checkoutThread(STANDALONE_IDLE, {
        title: "Idle standalone title",
        updatedAt: "2026-11-10T12:02:00.000Z",
      }),
    );
    h.threads.set(
      STANDALONE_WITH_PR,
      checkoutThread(STANDALONE_WITH_PR, {
        title: "Standalone PR title",
        updatedAt: "2026-11-10T12:01:30.000Z",
      }),
    );
    h.states.set(WORKER, "working");
    h.states.set(OTHER_WORKER, "waiting-for-person");
    h.states.set(STANDALONE_WORKING, "working");
    h.states.set(STANDALONE_IDLE, "idle");
    h.states.set(STANDALONE_WITH_PR, "idle");

    const roster = h.service.contextFor(COORDINATOR);
    expect(roster).toContain(
      `- ${WORKER}@${PROJECT}: working, PR #42 open checks:passing, 3 files +48/-12 (updated 2026-11-10T12:05:00.000Z)`,
    );
    expect(roster).toContain(
      "Other active Project work (read-only; cannot direct other coordinators' workers):",
    );
    expect(roster).toContain(
      `- ${OTHER_WORKER}@${PROJECT}: waiting-for-person, coordinator ${OTHER_COORD}@${PROJECT}, PR #43 open checks:failing (updated 2026-11-10T12:04:00.000Z)`,
    );
    expect(roster).toContain(
      `- ${STANDALONE_WORKING}@${PROJECT}: working, standalone (updated 2026-11-10T12:03:00.000Z)`,
    );
    expect(roster).toContain(
      `- ${STANDALONE_WITH_PR}@${PROJECT}: idle, standalone, PR #44 draft (updated 2026-11-10T12:01:30.000Z)`,
    );
    // Quiet idle standalone threads with no active PR are omitted to keep the roster focused.
    expect(roster).not.toContain(STANDALONE_IDLE);
    // No agent-written titles ever leak into the host-fact roster.
    expect(roster).not.toContain("Secret");

    // A named coordinator (not the Project conversation) stays scoped to its own workers.
    const namedRoster = h.service.contextFor(OTHER_COORD);
    expect(namedRoster).toContain(`${OTHER_WORKER}@${PROJECT}: waiting-for-person`);
    expect(namedRoster).not.toContain("Other active Project work");
    expect(namedRoster).not.toContain(WORKER);
  });

  it("queues a staged worker behind after dependencies and dispatches it from the dependency branch once settled", async () => {
    const h = harness();
    h.threads.set(
      WORKER,
      checkoutThread(WORKER, {
        coordinatorThreadId: COORDINATOR,
        deliveryTarget: {
          branchIntent: "octant/worker-one",
          remoteName: "origin",
          proposedBaseRepository: "octant/octant",
          proposedBaseBranch: "main",
          outcomeKind: "local-implementation",
          confirmedAt: now,
        },
      }),
    );
    h.states.set(WORKER, "working");

    const queued = await h.service.start(
      startCall({
        title: "Follow-on worker",
        prompt: "Build on worker one.",
        after: [`${WORKER}@${PROJECT}`],
        baseFromDependency: true,
      }),
    );
    expect(queued.isError).toBe(false);
    expect(queued.result).toMatchObject({
      status: "queued",
      waitingFor: [`${WORKER}@${PROJECT}`],
    });
    expect(h.executed).toHaveLength(0);
    expect(h.service.contextFor(COORDINATOR)).toContain(
      "Queued staged starts (waiting on after dependencies):",
    );

    // Settling WORKER causes the next sweep to dispatch the queued worker from WORKER's branch.
    h.threads.set(
      WORKER,
      checkoutThread(WORKER, {
        coordinatorThreadId: COORDINATOR,
        completedAt: "2026-11-10T12:10:00.000Z",
        deliveryTarget: {
          branchIntent: "octant/worker-one",
          remoteName: "origin",
          proposedBaseRepository: "octant/octant",
          proposedBaseBranch: "main",
          outcomeKind: "local-implementation",
          confirmedAt: now,
        },
      }),
    );
    h.states.set(WORKER, "idle");
    await h.service.sweep();

    const created = h.executed.find(
      (entry) => entry.command.kind === THREAD_COMMAND.checkout.createManaged,
    );
    expect(created).toBeDefined();
    if (created?.command.kind === THREAD_COMMAND.checkout.createManaged) {
      expect(created.command.sourceBranch).toBe("octant/worker-one");
      expect(created.command.title).toBe("Follow-on worker");
    }
  });

  it("blocks a queued staged start and wakes the coordinator if its dependency is archived without settling", async () => {
    const h = harness();
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    h.states.set(WORKER, "working");
    const queued = await h.service.start(
      startCall({
        title: "Dependent worker",
        prompt: "Needs worker one.",
        after: [WORKER],
      }),
    );
    expect(queued.result).toMatchObject({ status: "queued" });

    h.threads.set(
      WORKER,
      checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR, lifecycle: "archived" }),
    );
    await h.service.sweep();

    expect(h.executed).toHaveLength(0);
    expect(h.hostTurns.some((turn) => turn.threadId === COORDINATOR)).toBe(true);
    expect(h.service.contextFor(COORDINATOR)).toContain("blocked:");
  });

  it("lets a worker escalate back to its coordinator without leaking summary text into the untainted roster", async () => {
    const delivered: Array<{ fromThreadId: string; toThreadId: string; text: string }> = [];
    const h = harness(false, {
      sendEscalationMessage: (message) => {
        delivered.push(message);
      },
      threadEvidence: () => new Map([[WORKER, { changedFiles: 2, insertions: 20, deletions: 4 }]]),
    });
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    expect(h.service.isWorkerOfCoordinator(WORKER)).toBe(true);
    expect(h.service.isWorkerOfCoordinator(COORDINATOR)).toBe(false);

    const answer = await h.service.escalate({
      callerThreadId: WORKER,
      fields: {
        operation: "escalate",
        kind: "needs-decision",
        summary: "API contract conflict between v1 and v2 schema.",
        options: ["Keep v1 backward compatible", "Bump to v2"],
      },
    });
    expect(answer.isError).toBe(false);
    expect(answer.result).toMatchObject({
      status: "escalated",
      coordinatorReference: `${COORDINATOR}@${PROJECT}`,
      kind: "needs-decision",
    });
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.text).toContain("API contract conflict");
    expect(delivered[0]?.text).toContain("1. Keep v1 backward compatible");
    // Wakes the coordinator and carries closed-set notice + host evidence without agent summary text.
    expect(h.hostTurns.some((turn) => turn.threadId === COORDINATOR)).toBe(true);
    const roster = h.service.contextFor(COORDINATOR);
    expect(roster).toContain(
      `- ${WORKER}@${PROJECT} escalated (needs-decision), 2 files +20/-4 at ${now}`,
    );
    expect(roster).not.toContain("API contract conflict");
  });

  it("refuses escalate from non-worker threads", async () => {
    const h = harness();
    const answer = await h.service.escalate({
      callerThreadId: COORDINATOR,
      fields: {
        operation: "escalate",
        kind: "blocked",
        summary: "Cannot escalate self.",
      },
    });
    expect(answer.isError).toBe(true);
    expect(answer.result).toMatchObject({ status: "refused", reason: "unauthorized" });
  });

  it("propagates escalation delivery refusal without waking the coordinator", async () => {
    const h = harness(false, {
      sendEscalationMessage: () => ({
        status: "refused" as const,
        reason: "rate-limited",
        message: "This worker already has eight in-flight messages.",
      }),
    });
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    const answer = await h.service.escalate({
      callerThreadId: WORKER,
      fields: {
        operation: "escalate",
        kind: "blocked",
        summary: "Waiting on schema decision.",
      },
    });
    expect(answer.isError).toBe(true);
    expect(answer.result).toMatchObject({
      status: "refused",
      reason: "rate-limited",
      message: "This worker already has eight in-flight messages.",
    });
    expect(h.hostTurns).toHaveLength(0);
    expect(h.service.contextFor(COORDINATOR)).not.toContain("escalated");
  });

  it("automatically starts a cross-provider review worker when enabled, skips same-provider setups, and retries after capacity frees up", async () => {
    const reviewerProvider = "60000000-0000-4000-8000-000000000010";
    // Without configured cross-provider Reviewer roles, auto-review never falls back to same-provider.
    const unconfigured = harness(false, {
      autoReviewWindowId: windowId,
      threadEvidence: () => new Map([[WORKER, { changedFiles: 2, insertions: 15, deletions: 3 }]]),
    });
    unconfigured.settings = {
      coordinatorStarting: "start-without-asking",
      coordinatorAutoReview: true,
    } as unknown as CheckoutSettings;
    unconfigured.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    unconfigured.states.set(WORKER, "working");
    await unconfigured.service.sweep();
    unconfigured.states.set(WORKER, "idle");
    await unconfigured.service.sweep();
    expect(unconfigured.executed).toHaveLength(0);

    // With cross-provider Reviewer roles configured, auto-review retries after open-worker capacity frees up.
    const h = harness(false, {
      autoReviewWindowId: windowId,
      providerKnown: () => true,
      threadEvidence: () => new Map([[WORKER, { changedFiles: 2, insertions: 15, deletions: 3 }]]),
      readRoles: () => ({
        host: {
          slots: [
            {
              id: "default",
              candidates: [
                {
                  hostId: "00000000-0000-4000-8000-0000000000aa",
                  providerInstanceId: "60000000-0000-4000-8000-000000000009",
                  modelId: "builder-model",
                },
              ],
            },
            {
              id: "slow",
              candidates: [
                {
                  hostId: "00000000-0000-4000-8000-0000000000aa",
                  providerInstanceId: reviewerProvider,
                  modelId: "reviewer-model",
                },
              ],
            },
          ] as never,
          jobSlots: [],
        },
      }),
      candidateFacts: (_project, model) => ({
        label: String(model.modelId),
        providerKind:
          String(model.providerInstanceId) === reviewerProvider ? "codex" : "claude-code",
        providerName:
          String(model.providerInstanceId) === reviewerProvider ? "OpenAI" : "Anthropic",
        allowed: true,
        toolsVerified: true,
        readsImages: true,
        contextTokens: 200_000,
      }),
    });
    // Start at open-worker capacity (1) so the first auto-review attempt is refused.
    h.settings = {
      coordinatorStarting: "start-without-asking",
      coordinatorAutoReview: true,
      coordinatorOpenWorkerLimit: 1,
    } as unknown as CheckoutSettings;
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    h.states.set(WORKER, "working");
    await h.service.sweep();
    expect(h.executed).toHaveLength(0);

    h.states.set(WORKER, "idle");
    await h.service.sweep();
    // Refused because open-worker limit (1) is reached by WORKER itself.
    expect(h.executed).toHaveLength(0);

    // If the worker begins a follow-up turn or awaits input before capacity frees up,
    // keep the retry pending instead of reviewing unfinished work.
    h.states.set(WORKER, "working");
    h.settings = {
      coordinatorStarting: "start-without-asking",
      coordinatorAutoReview: true,
      coordinatorOpenWorkerLimit: 4,
    } as unknown as CheckoutSettings;
    await h.service.sweep();
    expect(h.executed).toHaveLength(0);

    h.states.set(WORKER, "waiting-for-person");
    await h.service.sweep();
    expect(h.executed).toHaveLength(0);

    // Once the follow-up finishes and capacity is available, retry and start the cross-provider review worker.
    h.states.set(WORKER, "idle");
    await h.service.sweep();
    const created = h.executed.find(
      (entry) => entry.command.kind === THREAD_COMMAND.checkout.createManaged,
    );
    expect(created).toBeDefined();
    if (created?.command.kind === THREAD_COMMAND.checkout.createManaged) {
      expect(created.command.title).toMatch(/^Review:/);
      expect(String(created.command.providerInstanceId)).toBe(reviewerProvider);
    }

    // Never auto-reviews the same worker a second time once started.
    const countAfterFirst = h.executed.length;
    h.states.set(WORKER, "working");
    await h.service.sweep();
    h.states.set(WORKER, "idle");
    await h.service.sweep();
    expect(h.executed.length).toBe(countAfterFirst);

    // A worker with a clean working tree and no PR still triggers auto-review when
    // branch-relative committed changes exist.
    const committedWorker = "20000000-0000-4000-8000-0000000000cc";
    const committedHarness = harness(false, {
      autoReviewWindowId: windowId,
      providerKnown: () => true,
      threadEvidence: () => new Map(),
      workerCommittedAhead: async (thread) => (String(thread.id) === committedWorker ? 2 : 0),
      readRoles: () => ({
        host: {
          slots: [
            {
              id: "default",
              candidates: [
                {
                  hostId: "00000000-0000-4000-8000-0000000000aa",
                  providerInstanceId: "60000000-0000-4000-8000-000000000009",
                  modelId: "builder-model",
                },
              ],
            },
            {
              id: "slow",
              candidates: [
                {
                  hostId: "00000000-0000-4000-8000-0000000000aa",
                  providerInstanceId: reviewerProvider,
                  modelId: "reviewer-model",
                },
              ],
            },
          ] as never,
          jobSlots: [],
        },
      }),
      candidateFacts: (_project, model) => ({
        label: String(model.modelId),
        providerKind:
          String(model.providerInstanceId) === reviewerProvider ? "codex" : "claude-code",
        providerName:
          String(model.providerInstanceId) === reviewerProvider ? "OpenAI" : "Anthropic",
        allowed: true,
        toolsVerified: true,
        readsImages: true,
        contextTokens: 200_000,
      }),
    });
    committedHarness.settings = {
      coordinatorStarting: "start-without-asking",
      coordinatorAutoReview: true,
    } as unknown as CheckoutSettings;
    committedHarness.threads.set(
      committedWorker,
      checkoutThread(committedWorker, { coordinatorThreadId: COORDINATOR }),
    );
    committedHarness.states.set(committedWorker, "working");
    await committedHarness.service.sweep();
    committedHarness.states.set(committedWorker, "idle");
    await committedHarness.service.sweep();
    const committedReview = committedHarness.executed.find(
      (entry) => entry.command.kind === THREAD_COMMAND.checkout.createManaged,
    );
    expect(committedReview).toBeDefined();
    if (committedReview?.command.kind === THREAD_COMMAND.checkout.createManaged) {
      expect(String(committedReview.command.providerInstanceId)).toBe(reviewerProvider);
    }
  });

  it("charges a staged start only once against the hourly start bound and blocks extra starts while queued", async () => {
    const h = harness();
    h.settings = { coordinatorStarting: "start-without-asking" } as unknown as CheckoutSettings;
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        coordinatorBounds: { startsPerHour: 1 },
      }),
    );
    // Prerequisite started more than an hour ago, leaving exactly 1 start in the current hour.
    h.threads.set(
      WORKER,
      checkoutThread(WORKER, {
        coordinatorThreadId: COORDINATOR,
        createdAt: "2026-11-10T09:00:00.000Z",
      }),
    );
    h.states.set(WORKER, "working");

    const queued = await h.service.start(
      startCall({
        title: "Staged follow-on",
        prompt: "Run after first worker.",
        after: [`${WORKER}@${PROJECT}`],
      }),
    );
    expect(queued.isError).toBe(false);
    expect(queued.result).toMatchObject({ status: "queued" });

    // While the single hourly slot is held by the queued start, another start is refused.
    const second = await h.service.start(
      startCall({
        title: "Extra worker",
        prompt: "Should exceed startsPerHour.",
      }),
    );
    expect(second.isError).toBe(true);
    expect(second.result).toMatchObject({ status: "refused", reason: "rate-limited" });

    // Once the prerequisite settles, dispatch succeeds and consumes that single hourly start.
    h.threads.set(
      WORKER,
      checkoutThread(WORKER, {
        coordinatorThreadId: COORDINATOR,
        createdAt: "2026-11-10T09:00:00.000Z",
        completedAt: now,
      }),
    );
    h.states.set(WORKER, "idle");
    await h.service.sweep();
    expect(
      h.executed.some(
        (entry) =>
          entry.command.kind === THREAD_COMMAND.checkout.createManaged &&
          entry.command.title === "Staged follow-on",
      ),
    ).toBe(true);
  });

  it("reuses the existing queued staged start when replayed with the same deterministic assignmentId", async () => {
    const openStaged = new Map<string, QueuedCoordinatorStart>();
    const replayAssignmentId = "90000000-0000-4000-8000-000000000099";
    const h = harness(false, {
      stagedStarts: {
        queued: (coordinatorThreadId, item) => {
          openStaged.set(item.stagedStartId, {
            stagedStartId: item.stagedStartId,
            coordinatorThreadId,
            projectId: item.projectId,
            windowId: item.windowId,
            after: item.after,
            ...(item.baseFromDependency === undefined
              ? {}
              : { baseFromDependency: item.baseFromDependency }),
            profileAllowsStart: item.profileAllowsStart,
            ...(item.assignmentId === undefined ? {} : { assignmentId: item.assignmentId }),
            call: item.call,
            queuedAt: item.queuedAt,
          });
        },
        settled: (_coordinatorThreadId, settled) => {
          openStaged.delete(settled.stagedStartId);
        },
        open: () => [...openStaged.values()],
        openFor: (coordinatorThreadId) =>
          [...openStaged.values()].filter(
            (entry) => entry.coordinatorThreadId === coordinatorThreadId,
          ),
      },
    });
    h.settings = {
      coordinatorStarting: "start-without-asking",
      coordinatorOpenWorkerLimit: 2,
    } as unknown as CheckoutSettings;
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, {
        coordinator: true,
        coordinatorBounds: { startsPerHour: 1 },
      }),
    );
    h.threads.set(
      WORKER,
      checkoutThread(WORKER, {
        coordinatorThreadId: COORDINATOR,
        createdAt: "2026-11-10T09:00:00.000Z",
      }),
    );
    h.states.set(WORKER, "working");

    const call = {
      ...startCall({
        title: "Staged replay worker",
        prompt: "Wait for prerequisite.",
        after: [`${WORKER}@${PROJECT}`],
      }),
      assignmentId: replayAssignmentId,
    };
    const first = await h.service.start(call);
    expect(first.isError).toBe(false);
    expect(first.result).toMatchObject({ status: "queued" });
    expect(openStaged.size).toBe(1);

    // Replaying the same assignmentId while the single hourly and open-worker slots are
    // already held reuses the original queued start instead of duplicating or refusing it.
    const replayed = await h.service.start(call);
    expect(replayed.isError).toBe(false);
    expect(replayed.result).toEqual(first.result);
    expect(openStaged.size).toBe(1);
  });

  it("cancels queued staged starts when the coordinator is marked Done", async () => {
    const settledEvents: Array<{ readonly outcome: string; readonly reason?: string }> = [];
    const openStaged = new Map<string, QueuedCoordinatorStart>();
    const h = harness(false, {
      stagedStarts: {
        queued: (coordinatorThreadId, item) => {
          openStaged.set(item.stagedStartId, {
            stagedStartId: item.stagedStartId,
            coordinatorThreadId,
            projectId: item.projectId,
            windowId: item.windowId,
            after: item.after,
            ...(item.baseFromDependency === undefined
              ? {}
              : { baseFromDependency: item.baseFromDependency }),
            profileAllowsStart: item.profileAllowsStart,
            ...(item.assignmentId === undefined ? {} : { assignmentId: item.assignmentId }),
            call: item.call,
            queuedAt: item.queuedAt,
          });
        },
        settled: (_coordinatorThreadId, settled) => {
          settledEvents.push({
            outcome: settled.outcome,
            ...(settled.reason === undefined ? {} : { reason: settled.reason }),
          });
          openStaged.delete(settled.stagedStartId);
        },
        open: () => [...openStaged.values()],
        openFor: (coordinatorThreadId) =>
          [...openStaged.values()].filter(
            (entry) => entry.coordinatorThreadId === coordinatorThreadId,
          ),
      },
    });
    h.settings = { coordinatorStarting: "start-without-asking" } as unknown as CheckoutSettings;
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    h.states.set(WORKER, "working");

    const queued = await h.service.start(
      startCall({
        title: "After Done worker",
        prompt: "Must not start once coordinator is Done.",
        after: [`${WORKER}@${PROJECT}`],
      }),
    );
    expect(queued.isError).toBe(false);
    expect(queued.result).toMatchObject({ status: "queued" });

    // Mark the coordinator Done before the prerequisite settles.
    h.threads.set(
      COORDINATOR,
      checkoutThread(COORDINATOR, { coordinator: true, completedAt: now, markedDoneAt: now }),
    );
    h.threads.set(
      WORKER,
      checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR, completedAt: now }),
    );
    h.states.set(WORKER, "idle");
    await h.service.sweep();

    expect(h.executed).toHaveLength(0);
    expect(openStaged.size).toBe(0);
    expect(settledEvents).toEqual([
      { outcome: "cancelled", reason: "Coordinator is marked Done." },
    ]);
  });

  it("reports and wakes the coordinator when a dispatched staged worker's first turn is refused", async () => {
    const settledEvents: Array<{
      readonly outcome: string;
      readonly workerThreadId?: string;
      readonly reason?: string;
    }> = [];
    const openStaged = new Map<string, QueuedCoordinatorStart>();
    const h = harness(false, {
      stagedStarts: {
        queued: (coordinatorThreadId, item) => {
          openStaged.set(item.stagedStartId, {
            stagedStartId: item.stagedStartId,
            coordinatorThreadId,
            projectId: item.projectId,
            windowId: item.windowId,
            after: item.after,
            ...(item.baseFromDependency === undefined
              ? {}
              : { baseFromDependency: item.baseFromDependency }),
            profileAllowsStart: item.profileAllowsStart,
            ...(item.assignmentId === undefined ? {} : { assignmentId: item.assignmentId }),
            call: item.call,
            queuedAt: item.queuedAt,
          });
        },
        settled: (_coordinatorThreadId, settled) => {
          settledEvents.push({
            outcome: settled.outcome,
            ...(settled.workerThreadId === undefined
              ? {}
              : { workerThreadId: settled.workerThreadId }),
            ...(settled.reason === undefined ? {} : { reason: settled.reason }),
          });
          openStaged.delete(settled.stagedStartId);
        },
        open: () => [...openStaged.values()],
        openFor: (coordinatorThreadId) =>
          [...openStaged.values()].filter(
            (entry) => entry.coordinatorThreadId === coordinatorThreadId,
          ),
      },
      startHostTurn: async (threadId) => {
        if (String(threadId) !== COORDINATOR) {
          return { status: "refused", message: "Provider is busy." };
        }
        return { status: "started", operationId: "op-wake-not-started" };
      },
    });
    h.settings = { coordinatorStarting: "start-without-asking" } as unknown as CheckoutSettings;
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    h.states.set(WORKER, "working");

    const queued = await h.service.start(
      startCall({
        title: "Staged turn refusal worker",
        prompt: "Wait then try to start.",
        after: [`${WORKER}@${PROJECT}`],
      }),
    );
    expect(queued.isError).toBe(false);

    h.threads.set(
      WORKER,
      checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR, completedAt: now }),
    );
    h.states.set(WORKER, "idle");
    h.states.set(COORDINATOR, "idle");
    await h.service.sweep();

    expect(settledEvents).toHaveLength(1);
    expect(settledEvents[0]).toMatchObject({
      outcome: "blocked",
      reason: expect.stringContaining("Provider is busy."),
    });
    expect(settledEvents[0]?.workerThreadId).toBeDefined();
    const context = h.service.contextFor(COORDINATOR) ?? "";
    expect(context).toContain("first turn did not start");
    expect(context).toContain("Provider is busy.");
  });

  it("blocks a staged start when its prerequisite worker is moved to another Project", async () => {
    const settledEvents: Array<{ readonly outcome: string; readonly reason?: string }> = [];
    const openStaged = new Map<string, QueuedCoordinatorStart>();
    const otherProject = "40000000-0000-4000-8000-000000000099";
    const h = harness(false, {
      stagedStarts: {
        queued: (coordinatorThreadId, item) => {
          openStaged.set(item.stagedStartId, {
            stagedStartId: item.stagedStartId,
            coordinatorThreadId,
            projectId: item.projectId,
            windowId: item.windowId,
            after: item.after,
            ...(item.baseFromDependency === undefined
              ? {}
              : { baseFromDependency: item.baseFromDependency }),
            profileAllowsStart: item.profileAllowsStart,
            ...(item.assignmentId === undefined ? {} : { assignmentId: item.assignmentId }),
            call: item.call,
            queuedAt: item.queuedAt,
          });
        },
        settled: (_coordinatorThreadId, settled) => {
          settledEvents.push({
            outcome: settled.outcome,
            ...(settled.reason === undefined ? {} : { reason: settled.reason }),
          });
          openStaged.delete(settled.stagedStartId);
        },
        open: () => [...openStaged.values()],
        openFor: (coordinatorThreadId) =>
          [...openStaged.values()].filter(
            (entry) => entry.coordinatorThreadId === coordinatorThreadId,
          ),
      },
    });
    h.settings = { coordinatorStarting: "start-without-asking" } as unknown as CheckoutSettings;
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    h.states.set(WORKER, "working");

    const queued = await h.service.start(
      startCall({
        title: "Stacked follow-on",
        prompt: "Branch from prerequisite once settled.",
        after: [`${WORKER}@${PROJECT}`],
        baseFromDependency: true,
      }),
    );
    expect(queued.isError).toBe(false);
    expect(queued.result).toMatchObject({ status: "queued" });

    // Move prerequisite worker to another Project (preserving coordinatorThreadId, as CheckoutThreadService.#moveThread does)
    // and settle it there: it must NOT satisfy or supply a base branch for the former Project's staged start.
    h.threads.set(
      WORKER,
      checkoutThread(WORKER, {
        projectId: otherProject,
        coordinatorThreadId: COORDINATOR,
        completedAt: now,
      }),
    );
    h.states.set(WORKER, "idle");
    await h.service.sweep();

    expect(h.executed).toHaveLength(0);
    expect(openStaged.size).toBe(0);
    expect(settledEvents).toEqual([expect.objectContaining({ outcome: "blocked" })]);
  });

  it("retains a staged start in durable storage until worker creation finishes and recovers idempotently after restart", async () => {
    const openStaged = new Map<string, QueuedCoordinatorStart>();
    let releaseFirstCreate: (() => void) | undefined;
    let firstCreateStarted: (() => void) | undefined;
    const createStartedPromise = new Promise<void>((resolve) => {
      firstCreateStarted = resolve;
    });
    let pauseFirst = true;
    const h = harness(false, {
      stagedStarts: {
        queued: (coordinatorThreadId, item) => {
          openStaged.set(item.stagedStartId, {
            stagedStartId: item.stagedStartId,
            coordinatorThreadId,
            projectId: item.projectId,
            windowId: item.windowId,
            after: item.after,
            ...(item.baseFromDependency === undefined
              ? {}
              : { baseFromDependency: item.baseFromDependency }),
            profileAllowsStart: item.profileAllowsStart,
            ...(item.assignmentId === undefined ? {} : { assignmentId: item.assignmentId }),
            call: item.call,
            queuedAt: item.queuedAt,
          });
        },
        settled: (_coordinatorThreadId, settled) => {
          openStaged.delete(settled.stagedStartId);
        },
        open: () => [...openStaged.values()],
        openFor: (coordinatorThreadId) =>
          [...openStaged.values()].filter(
            (entry) => entry.coordinatorThreadId === coordinatorThreadId,
          ),
      },
      executeCode: async (_window, command, context) => {
        if (command.kind === "prepare-code-project-checkout") {
          return {
            kind: "checkout-prepared",
            bindingRevisionId: "70000000-0000-4000-8000-000000000001",
          } as never;
        }
        if (command.kind === THREAD_COMMAND.checkout.createManaged) {
          if (pauseFirst) {
            pauseFirst = false;
            firstCreateStarted?.();
            await new Promise<void>((resolve) => {
              releaseFirstCreate = resolve;
            });
          }
          const created = checkoutThread(String(command.threadId), {
            title: command.title,
            coordinatorThreadId: COORDINATOR,
          });
          h.threads.set(String(command.threadId), created);
          h.executed.push({ command, context });
          return { kind: "managed-thread-created", thread: created } as never;
        }
        if (command.kind === "list-code-worktree-branch-names") {
          return { kind: "worktree-branch-names-listed", names: [] } as never;
        }
        throw new Error("unexpected command");
      },
    });
    h.settings = { coordinatorStarting: "start-without-asking" } as unknown as CheckoutSettings;
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    h.states.set(WORKER, "working");

    const queued = await h.service.start(
      startCall({
        title: "Crash-safe worker",
        prompt: "Must survive mid-dispatch restart.",
        after: [`${WORKER}@${PROJECT}`],
      }),
    );
    expect(queued.isError).toBe(false);
    expect(openStaged.size).toBe(1);
    const stagedItem = [...openStaged.values()][0];
    expect(stagedItem?.assignmentId).toBe(stagedItem?.stagedStartId);

    h.threads.set(
      WORKER,
      checkoutThread(WORKER, {
        coordinatorThreadId: COORDINATOR,
        completedAt: now,
      }),
    );
    h.states.set(WORKER, "idle");

    // Start dispatch and pause mid-creation: staged start MUST remain open in durable storage.
    const inFlightSweep = h.service.sweep();
    await createStartedPromise;
    expect(openStaged.size).toBe(1);

    // Simulate a restarted host reading the same durable queue while the prior process died.
    const restarted = h.restart();
    await restarted.sweep();
    expect(openStaged.size).toBe(0);

    // Unblock the original paused promise cleanly.
    releaseFirstCreate?.();
    await inFlightSweep;
    const createdWorkers = h.executed.filter(
      (entry) =>
        entry.command.kind === THREAD_COMMAND.checkout.createManaged &&
        entry.command.title === "Crash-safe worker",
    );
    expect(createdWorkers.length).toBeGreaterThanOrEqual(1);
  });

  it("dispatches staged starts under hostDispatchWindowId instead of the stale originating window", async () => {
    const hostWindow = decodeWindowId("00000000-0000-4000-8000-000000000999");
    const h = harness(false, { hostDispatchWindowId: hostWindow });
    h.settings = { coordinatorStarting: "start-without-asking" } as unknown as CheckoutSettings;
    h.threads.set(WORKER, checkoutThread(WORKER, { coordinatorThreadId: COORDINATOR }));
    h.states.set(WORKER, "working");

    const queued = await h.service.start(
      startCall({
        title: "Host-admitted worker",
        prompt: "Dispatch even after originating window switched Projects.",
        after: [`${WORKER}@${PROJECT}`],
      }),
    );
    expect(queued.isError).toBe(false);

    h.threads.set(
      WORKER,
      checkoutThread(WORKER, {
        coordinatorThreadId: COORDINATOR,
        completedAt: now,
      }),
    );
    h.states.set(WORKER, "idle");
    await h.service.sweep();

    const created = h.executed.find(
      (entry) =>
        entry.command.kind === THREAD_COMMAND.checkout.createManaged &&
        entry.command.title === "Host-admitted worker",
    );
    expect(created?.windowId).toBe(hostWindow);
  });
});
