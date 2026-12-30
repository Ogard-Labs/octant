import { mkdtempSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EventActor,
  GlobalSequence,
  HubMemberId,
  DEFAULT_SIBLING_THREAD_WAIT_LIMIT_MS,
  MAX_SIBLING_THREAD_WAIT_MS,
  MAX_SIBLING_THREAD_READS_PER_TURN,
  MAX_SIBLING_THREAD_WAITS_PER_TURN,
  MAX_THREAD_MENTION_TRANSCRIPT_CHARACTERS,
  MAX_THREAD_MENTION_TRANSCRIPT_ENTRIES,
  SIBLING_THREAD_EVENT_NAMES,
  SIBLING_THREAD_OBSERVATION_AGGREGATE,
  SIBLING_THREADS_TOOL_NAME,
  THREAD_EXTERNAL_CONTENT_AGGREGATE,
  THREAD_EXTERNAL_CONTENT_EVENT_NAMES,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeSiblingThreadId,
  decodeSiblingThreadObserved,
  decodeThreadRetentionThreadId,
  type ConnectorAccessMode,
  type ProviderInstanceId,
  decodeWindowId,
  type SiblingThreadId,
  type ThreadMentionTranscriptEntry,
  type WindowId,
  type FolderThreadAccess,
} from "@octant/contracts";
import {
  SIBLING_THREAD_UNACTIONABLE,
  SIBLING_THREAD_UNREACHABLE,
  remoteSiblingThreadReference,
} from "@octant/domain";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EXTERNAL_CONTENT_FRAME_OPEN_PREFIX } from "../context/externalContentFraming";
import { ExternalContentIngestionStore } from "../context/externalContentIngestionStore";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";
import { createConnectorHistoryPolicy } from "../extensions/connectorHistoryHandoff";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { erasePurgedThread } from "../persistence/threadPurge";
import { openSqlite } from "../persistence/sqlitePort";
import type { CodePlannerToolPort } from "../checkout/codePlannerTools";
import type { WorktreeMoveAnswer } from "../checkout/agentWorktreeMove";
import { navigatorThreadSource } from "./navigatorThreadSource";
import type { CoordinatorToolPort } from "./siblingThreadTools";
import { createFolderThreadReadPort } from "./folderThreadReadPort";
import {
  SiblingThreadsService,
  createThreadsTools,
  type SiblingThreadSnapshot,
  type SiblingThreadSource,
} from "./siblingThreadTools";

const decodeActor = Schema.decodeUnknownSync(EventActor);
const journalStart = Schema.decodeUnknownSync(GlobalSequence)(0);
const now = "2026-10-14T08:00:00.000Z";
const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const projectA = decodeProjectId("a0000000-0000-4000-8000-000000000001");
const projectB = decodeProjectId("b0000000-0000-4000-8000-000000000001");
const ids = {
  caller: thread("c0000000-0000-4000-8000-000000000001"),
  working: thread("c0000000-0000-4000-8000-000000000002"),
  idle: thread("c0000000-0000-4000-8000-000000000003"),
  waiting: thread("c0000000-0000-4000-8000-000000000004"),
  completed: thread("c0000000-0000-4000-8000-000000000005"),
  otherProject: thread("c0000000-0000-4000-8000-000000000006"),
  work: thread("c0000000-0000-4000-8000-000000000007"),
  // A child run is not a thread the host resolves, so its id is unknown here.
  childRun: thread("c0000000-0000-4000-8000-000000000008"),
};

function thread(value: string): SiblingThreadId {
  return decodeSiblingThreadId(value);
}

function referenceTo(threadId: SiblingThreadId, projectId = projectA): string {
  return `${String(threadId)}@${String(projectId)}`;
}

function snapshot(
  threadId: SiblingThreadId,
  overrides: Partial<SiblingThreadSnapshot> = {},
): SiblingThreadSnapshot {
  return {
    threadId,
    projectId: projectA,
    mode: "code",
    closed: false,
    title: `Thread ${String(threadId).slice(-1)}`,
    state: "idle",
    stateChangedAt: "2026-10-14T07:00:00.000Z",
    ...overrides,
  };
}

function transcriptOf(count: number, characters: number): ThreadMentionTranscriptEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
    text: `${String(index).padStart(3, "0")} ${"x".repeat(characters - 4)}`,
    occurredAt: now as never,
  }));
}

interface HarnessOptions {
  readonly markFails?: boolean;
  readonly toolConstraints?: ReadonlyArray<string>;
  readonly mode?: "work" | "code";
  readonly answerProvider?: ProviderInstanceId;
  /** The caller is Navigator's conversation: a text thread no Project holds. */
  readonly navigator?: boolean;
  readonly planner?: CodePlannerToolPort;
  readonly coordinator?: CoordinatorToolPort;
  readonly strict?: () => boolean;
  readonly askApproval?: Parameters<typeof createThreadsTools>[0]["askApproval"];
  readonly readsPerTurn?: () => number;
  readonly waitsPerTurn?: () => number;
  readonly waitLimitMs?: () => number;
  /** How many messages the person has written to the caller since its turn began. */
  readonly personMessages?: () => number;
  readonly worktreeMove?: Parameters<typeof createThreadsTools>[0]["worktreeMove"];
  readonly readPosture?: Parameters<typeof createThreadsTools>[0]["readPosture"];
  readonly workReads?: Parameters<typeof createThreadsTools>[0]["workReads"];
  /** Other computers' threads: the caller's turn is a person's, so it sees wider. */
  readonly remote?: SiblingThreadSource["remote"];
  /** Thread actions on other computers' threads; the turn sees wider. */
  readonly remoteActions?: SiblingThreadSource["remoteActions"];
  readonly lifecycle?: Parameters<typeof createThreadsTools>[0]["lifecycle"];
  readonly workerLifecycle?: Parameters<typeof createThreadsTools>[0]["workerLifecycle"];
  readonly callerAccess?: Parameters<typeof createThreadsTools>[0]["callerAccess"];
  /** Which member's agent started each thread here. */
  readonly memberStart?: SiblingThreadSource["memberStart"];
  readonly memberActs?: SiblingThreadSource["memberActs"];
  readonly requestMove?: SiblingThreadSource["requestMove"];
  readonly threadLevel?: SiblingThreadSource["threadLevel"];
  readonly readCapabilities?: SiblingThreadSource["readCapabilities"];
  /** The caller is a helper standing for its parent thread. */
  readonly helper?: boolean;
  /** The turn runs for a device paired below the person's own grant. */
  readonly deviceRestricted?: boolean;
  readonly coordinatorScopeOrigin?: Parameters<
    typeof createThreadsTools
  >[0]["coordinatorScopeOrigin"];
  readonly widerView?: boolean;
  /** The caller's own worker or coordinator that this turn alone may not reach. */
  readonly scopeWithheldFrom?: SiblingThreadSource["scopeWithheldFrom"];
  readonly messaging?: Parameters<typeof createThreadsTools>[0]["messaging"];
}

function harness(options: HarnessOptions = {}) {
  const directory = mkdtempSync(join(tmpdir(), "octant-sibling-threads-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  const actor = decodeActor({ kind: "system", actorId: "e0000000-0000-4000-8000-000000000001" });
  const ingestion = new ExternalContentIngestionStore({
    journal,
    connection,
    uuid: randomUUID,
    clock: () => now,
    actor,
  });
  const threads = new Map<string, SiblingThreadSnapshot>([
    [String(ids.caller), snapshot(ids.caller, { state: "working" })],
    [
      String(ids.working),
      snapshot(ids.working, { state: "working", stateChangedAt: "2026-10-14T07:30:00.000Z" }),
    ],
    [String(ids.idle), snapshot(ids.idle, { stateChangedAt: "2026-10-14T07:10:00.000Z" })],
    [
      String(ids.waiting),
      snapshot(ids.waiting, {
        state: "waiting-for-person",
        stateChangedAt: "2026-10-14T07:20:00.000Z",
      }),
    ],
    [String(ids.completed), snapshot(ids.completed, { closed: true })],
    [String(ids.otherProject), snapshot(ids.otherProject, { projectId: projectB })],
    [String(ids.work), snapshot(ids.work, { mode: "work" })],
  ]);
  const transcripts = new Map<string, ReadonlyArray<ThreadMentionTranscriptEntry>>([
    [String(ids.working), transcriptOf(3, 40)],
    [String(ids.idle), transcriptOf(3, 40)],
    [String(ids.waiting), transcriptOf(20, 1_000)],
  ]);
  const transcriptReads: string[] = [];
  const projectSource: SiblingThreadSource = {
    thread: (threadId) => threads.get(String(threadId)),
    projectThreads: (projectId) =>
      [...threads.values()].filter((entry) => String(entry.projectId) === String(projectId)),
    readTranscript: async (threadId, readOptions) => {
      transcriptReads.push(String(threadId));
      readOptions?.observeAnswerProvider?.(options.answerProvider);
      return transcripts.get(String(threadId));
    },
    ...(options.widerView === undefined ? {} : { widerView: options.widerView }),
    ...(options.scopeWithheldFrom === undefined
      ? {}
      : { scopeWithheldFrom: options.scopeWithheldFrom }),
    ...(options.remote === undefined ? {} : { widerView: true, remote: options.remote }),
    ...(options.remoteActions === undefined
      ? {}
      : { widerView: true, remoteActions: options.remoteActions }),
    ...(options.memberStart === undefined ? {} : { memberStart: options.memberStart }),
    ...(options.memberActs === undefined ? {} : { memberActs: options.memberActs }),
    ...(options.requestMove ? { requestMove: options.requestMove } : {}),
    ...(options.threadLevel === undefined ? {} : { threadLevel: options.threadLevel }),
    ...(options.readCapabilities === undefined
      ? {}
      : { readCapabilities: options.readCapabilities }),
  };
  const navigatorConversation = {
    id: String(ids.caller) as never,
    title: "Navigator",
    lifecycle: "active" as "active" | "archived",
  };
  if (options.navigator === true) threads.delete(String(ids.caller));
  const source: SiblingThreadSource =
    options.navigator === true
      ? navigatorThreadSource({
          reach: { ...projectSource, allThreads: () => [...threads.values()] },
          conversation: () => navigatorConversation,
          clock: () => now,
        })
      : projectSource;
  let clockMs = Date.parse(now);
  const slept: number[] = [];
  let onSleep: (() => void) | undefined;
  const service = new SiblingThreadsService({
    journal,
    connection,
    uuid: randomUUID,
    clock: () => now,
    actor,
    recordExternalContentIngestion: (input) =>
      options.markFails === true
        ? { kind: "refused", reason: "malformed" }
        : ingestion.record(input),
    now: () => clockMs,
    sleep: async (ms) => {
      slept.push(ms);
      clockMs += ms;
      onSleep?.();
    },
  });
  const newTurn = (
    operationId?: string,
    connectorHistory?: Parameters<typeof createThreadsTools>[0]["connectorHistory"],
  ) =>
    createThreadsTools({
      ...(operationId === undefined ? {} : { operationId }),
      ...(connectorHistory === undefined ? {} : { connectorHistory }),
      ...(options.navigator === true
        ? { mode: "chat" as const, hostConversation: true }
        : { mode: options.mode ?? "code" }),
      windowId: "f0000000-0000-4000-8000-0000000000ff" as WindowId,
      service,
      source,
      callerThreadId: String(ids.caller),
      toolConstraints: options.toolConstraints ?? [],
      profileDisplayName: "Reviewer",
      ...(options.planner === undefined ? {} : { planner: options.planner }),
      ...(options.coordinator === undefined ? {} : { coordinator: options.coordinator }),
      recordExternalContentIngestion: (input) => ingestion.record(input),
      uuid: randomUUID,
      ...(options.strict === undefined ? {} : { strict: options.strict }),
      ...(options.askApproval === undefined ? {} : { askApproval: options.askApproval }),
      ...(options.readsPerTurn === undefined ? {} : { readsPerTurn: options.readsPerTurn }),
      ...(options.waitsPerTurn === undefined ? {} : { waitsPerTurn: options.waitsPerTurn }),
      ...(options.waitLimitMs === undefined ? {} : { waitLimitMs: options.waitLimitMs }),
      ...(options.personMessages === undefined ? {} : { personMessages: options.personMessages }),
      ...(options.worktreeMove === undefined ? {} : { worktreeMove: options.worktreeMove }),
      ...(options.readPosture === undefined ? {} : { readPosture: options.readPosture }),
      ...(options.workReads === undefined ? {} : { workReads: options.workReads }),
      ...(options.lifecycle === undefined ? {} : { lifecycle: options.lifecycle }),
      ...(options.workerLifecycle === undefined
        ? {}
        : { workerLifecycle: options.workerLifecycle }),
      ...(options.callerAccess === undefined ? {} : { callerAccess: options.callerAccess }),
      ...(options.helper === undefined ? {} : { helper: options.helper }),
      ...(options.messaging === undefined ? {} : { messaging: options.messaging }),
      ...(options.deviceRestricted === undefined
        ? {}
        : { deviceRestricted: options.deviceRestricted }),
      ...(options.coordinatorScopeOrigin === undefined
        ? {}
        : { coordinatorScopeOrigin: options.coordinatorScopeOrigin }),
    });
  const tools = newTurn();
  const call = async (input: unknown, signal?: AbortSignal, turn = tools) =>
    await turn.execute({
      name: SIBLING_THREADS_TOOL_NAME,
      inputJson: JSON.stringify(input),
      ...(signal === undefined ? {} : { signal }),
    });
  const events = () => journal.replay({ afterSequence: journalStart, limit: 1_000 });
  const observations = (readerId = String(ids.caller)) =>
    // A journal opened afresh over the same database is what a restarted host replays.
    new Journal({
      connection,
      registry: createPhase1RuntimeRegistries().events,
      projections: createPhase1RuntimeRegistries().projections,
      clock: () => now,
    })
      .replayAggregate({
        aggregateType: SIBLING_THREAD_OBSERVATION_AGGREGATE,
        aggregateId: readerId,
        afterVersion: 0,
        limit: 1_000,
      })
      .map((event) => ({
        eventName: event.eventName,
        payload: decodeSiblingThreadObserved(event.payload),
        payloadJson: JSON.stringify(event.payload),
      }));
  const marks = () =>
    events().filter(
      (event) =>
        event.aggregateType === THREAD_EXTERNAL_CONTENT_AGGREGATE &&
        event.eventName === THREAD_EXTERNAL_CONTENT_EVENT_NAMES.ingested,
    );
  return {
    tools,
    newTurn,
    call,
    threads,
    transcripts,
    transcriptReads,
    events,
    observations,
    marks,
    slept,
    connection,
    journal,
    actor,
    ingestion,
    navigatorConversation,
    setOnSleep: (next: (() => void) | undefined) => {
      onSleep = next;
    },
  };
}

/**
 * The Work records behind a folder turn's search: one folder thread per snapshot
 * the test names, each with one completed turn saying `said`.
 */
function workReadsOver(
  threads: ReadonlyMap<string, SiblingThreadSnapshot>,
  said: ReadonlyMap<string, string>,
) {
  const turnReads: string[] = [];
  const folderThread = (entry: SiblingThreadSnapshot) =>
    ({
      id: String(entry.threadId),
      projectId: entry.projectId,
      title: entry.title,
      // The port lists every active thread; whether one may be read is the
      // tool's admission, so a closed snapshot stays active here.
      lifecycle: "active",
      updatedAt: entry.stateChangedAt,
    }) as never;
  const port = createFolderThreadReadPort({
    listThreads: () => [...threads.values()].map(folderThread),
    readThread: (threadId) => {
      const entry = threads.get(String(threadId));
      return entry === undefined ? undefined : folderThread(entry);
    },
    turns: async (_windowId, threadId) => {
      turnReads.push(String(threadId));
      const text = said.get(String(threadId));
      return text === undefined
        ? []
        : [
            {
              requestId: `${String(threadId)}-turn`,
              status: "completed",
              authority: { providerInstanceId: "provider-a" },
              transcript: [
                { role: "user", text: "What did you find?" },
                { role: "assistant", text },
              ],
            } as never,
          ];
    },
  });
  return { port, turnReads };
}

/** The answer inside a framed result, after checking it arrived as framed data. */
function unframe(result: unknown): Record<string, unknown> {
  expect(typeof result).toBe("string");
  const text = result as string;
  expect(text.startsWith(`${EXTERNAL_CONTENT_FRAME_OPEN_PREFIX} origin="external-content"`)).toBe(
    true,
  );
  const lines = text.split("\n");
  return JSON.parse(lines.slice(1, -1).join("\n")) as Record<string, unknown>;
}

describe("the sibling threads tool", () => {
  it("a delegated thread cannot discover, list, read or wait on a third computer", async () => {
    const other = Schema.decodeUnknownSync(HubMemberId)(randomUUID());
    const parent = randomUUID();
    const sent: string[] = [];
    const reject = async (member: string) => {
      sent.push(member);
      return { status: "refused" as const, kind: "unauthorized" as const };
    };
    const { call } = harness({
      memberStart: () => ({ memberId: parent, fenced: true }),
      memberActs: () => "full-access",
      remote: {
        members: () => [{ memberId: other, name: "Another computer" }],
        captureLink: () => () => true,
        reachable: async () => true,
        grant: reject,
        list: reject,
        read: reject,
        state: reject,
        act: reject,
      },
    });
    const reference = remoteSiblingThreadReference({
      threadId: ids.caller,
      memberId: other,
      projectId: projectA,
    });
    const listed = await call({ operation: "list" });
    expect(JSON.stringify(listed.result)).not.toContain("Another computer");
    for (const entry of [
      { operation: "list", member: other },
      { operation: "read", reference },
      { operation: "wait", reference, timeoutMs: 1 },
    ] as const) {
      expect((await call(entry)).isError).toBe(true);
    }
    expect(sent).toEqual([]);
  });
  it("a list on a person's turn names each connected computer, whether it answered, and what this computer's agents may do there", async () => {
    const desk = "d0000000-0000-4000-8000-000000000001";
    const laptop = "d0000000-0000-4000-8000-000000000002";
    const { call, marks } = harness({
      remote: {
        members: () => [
          { memberId: desk as never, name: "Desk" },
          { memberId: laptop as never, name: "Laptop" },
        ],
        reachable: async (memberId) => String(memberId) === desk,
        captureLink: () => () => true,
        grant: async (memberId) =>
          String(memberId) === desk
            ? {
                status: "granted",
                response: {
                  threadActions: { projects: "all", level: "auto-accept-edits" },
                  providerProfiles: { allowDefault: true, profileIds: [] },
                },
              }
            : { status: "refused", kind: "unreachable" },
        list: async () => ({ status: "refused", kind: "unreachable" }),
        read: async () => ({ status: "refused", kind: "unavailable" }),
        state: async () => ({ status: "refused", kind: "unavailable" }),
        act: async () => ({ status: "refused", kind: "unreachable" }),
      },
    });

    const { result, isError } = await call({ operation: "list" });

    expect(isError).toBe(false);
    expect(unframe(result).members).toEqual([
      {
        memberId: desk,
        name: "Desk",
        reachable: true,
        mayDo: {
          threadActions: { projects: "all", level: "auto-accept-edits" },
          providerProfiles: { allowDefault: true, profileIds: [] },
        },
      },
      { memberId: laptop, name: "Laptop", reachable: false },
    ]);
    // Their names are another computer's text: the caller is marked first.
    expect(marks()).toHaveLength(1);
  });

  it("lists only the other open checkout threads of the caller's Project, most recently changed first", async () => {
    const { call, threads } = harness();
    threads.set(
      String(ids.idle),
      snapshot(ids.idle, {
        title: `  ${"Long title ".repeat(60)}  `,
        stateChangedAt: "2026-10-14T07:10:00.000Z",
      }),
    );

    const { result, isError } = await call({ operation: "list" });

    expect(isError).toBe(false);
    const answer = unframe(result);
    expect(answer.status).toBe("listed");
    expect(answer.truncated).toBe(false);
    const rows = answer.threads as ReadonlyArray<{
      readonly reference: string;
      readonly title: string;
      readonly state: string;
    }>;
    expect(rows.map((row) => row.reference)).toEqual([
      referenceTo(ids.working),
      referenceTo(ids.waiting),
      referenceTo(ids.idle),
    ]);
    expect(rows.map((row) => row.state)).toEqual(["working", "waiting-for-person", "idle"]);
    // A long title is cut to the contract's bound instead of failing the answer.
    expect(rows[2]?.title.length).toBe(400);
    expect(rows[2]?.title.endsWith("…")).toBe(true);
  });

  it("marks the caller for every list, and withholds the titles when the mark cannot be recorded", async () => {
    const marked = harness();
    await marked.call({ operation: "list" });
    await marked.call({ operation: "list" });
    expect(marked.marks()).toHaveLength(2);
    expect(readThreadExternalContentTaint(marked.connection, String(ids.caller))).toEqual({
      externalContentIngested: true,
      ingestedSources: ["sibling-thread"],
    });

    const unmarked = harness({ markFails: true });
    const { result, isError } = await unmarked.call({ operation: "list" });
    expect(isError).toBe(true);
    expect(result).toEqual({
      status: "refused",
      reason: "unavailable",
      message:
        "The host could not record that this thread read outside content, so it returned nothing.",
    });
    expect(JSON.stringify(result)).not.toContain("Thread");
  });

  it("refuses every reference outside the readable set in the words of an unknown one", async () => {
    const { call, marks, observations, transcriptReads, newTurn } = harness();
    const outside = [
      referenceTo(ids.caller),
      referenceTo(ids.completed),
      referenceTo(ids.otherProject, projectB),
      referenceTo(ids.otherProject),
      referenceTo(ids.work),
      referenceTo(ids.childRun),
      referenceTo(ids.working, projectB),
      "not a reference",
    ];

    for (const reference of outside) {
      for (const action of ["read", "wait"] as const) {
        // A fresh turn per call keeps the per-turn bounds out of this case.
        const { result, isError } = await call(
          { operation: action, reference },
          undefined,
          newTurn(),
        );
        expect(isError).toBe(true);
        expect(result).toEqual({
          status: "refused",
          reason: "unauthorized",
          message: SIBLING_THREAD_UNREACHABLE,
        });
      }
    }
    expect(transcriptReads).toEqual([]);
    expect(marks()).toEqual([]);
    expect(observations()).toEqual([]);
  });

  it("reads the mention window as framed data, within 12 entries and 8,000 characters, after marking the reader", async () => {
    const { call, marks } = harness();

    const { result, isError } = await call({
      operation: "read",
      reference: referenceTo(ids.waiting),
    });

    expect(isError).toBe(false);
    expect(marks()).toHaveLength(1);
    const answer = unframe(result);
    expect(answer).toMatchObject({
      status: "read",
      reference: referenceTo(ids.waiting),
      title: "Thread 4",
      state: "waiting-for-person",
      truncated: true,
    });
    const transcript = answer.transcript as ReadonlyArray<{ readonly text: string }>;
    expect(transcript.length).toBeLessThanOrEqual(MAX_THREAD_MENTION_TRANSCRIPT_ENTRIES);
    expect(transcript.reduce((total, entry) => total + entry.text.length, 0)).toBeLessThanOrEqual(
      MAX_THREAD_MENTION_TRANSCRIPT_CHARACTERS,
    );
    // The newest entries survive, the way a mention keeps them.
    expect(transcript.at(-1)?.text.startsWith("019 ")).toBe(true);

    await call({ operation: "read", reference: referenceTo(ids.waiting) });
    expect(marks()).toHaveLength(2);
  });

  it("returns nothing from a read it cannot mark, and journals no observation", async () => {
    const { call, observations } = harness({ markFails: true });

    const { result, isError } = await call({ operation: "read", reference: referenceTo(ids.idle) });

    expect(isError).toBe(true);
    expect(result).toMatchObject({ status: "refused", reason: "unavailable" });
    expect(JSON.stringify(result)).not.toContain("xxx");
    expect(observations()).toEqual([]);
  });

  it("honors provider sharing for sibling transcripts and retains the bindings for later transfers", async () => {
    const original = decodeProviderInstanceId("d0000000-0000-4000-8000-000000000001");
    const other = decodeProviderInstanceId("d0000000-0000-4000-8000-000000000002");
    const { call, newTurn, connection, journal, actor, ingestion, marks, observations } = harness({
      answerProvider: original,
    });
    const binding = `sha256:${"a".repeat(64)}`;
    expect(
      ingestion.record({
        threadId: String(ids.idle),
        provenance: { origin: "tool-result", sourceLabel: "mcp-tool", connectorSource: binding },
        contentReference: "catalog-fixture-result",
        correlationId: randomUUID(),
        authorized: true,
      }),
    ).toMatchObject({ kind: "recorded" });
    let permission: ConnectorAccessMode = "off";
    const requestConnectorHistory = vi.fn(async () => true);
    const policy = createConnectorHistoryPolicy({
      connection,
      journal,
      actor,
      readAncestor: () => undefined,
      readDestination: () => ({ label: "Fixture provider", revision: "1" }),
      access: {
        providerModeForHistory: (candidate, destination) =>
          candidate === binding && destination === other ? permission : "off",
        historyPolicyRevision: () => 0,
      },
      approvals: { requestConnectorHistory },
    });
    const read = (providerInstanceId: ProviderInstanceId) =>
      call(
        { operation: "read", reference: referenceTo(ids.idle) },
        undefined,
        newTurn(undefined, { providerInstanceId, policy }),
      );

    for (const mode of ["off", "ask"] as const) {
      permission = mode;
      const denied = await read(other);
      expect(denied.isError).toBe(true);
      expect(denied.result).toEqual({
        status: "refused",
        reason: "unauthorized",
        message: SIBLING_THREAD_UNREACHABLE,
      });
    }
    expect(requestConnectorHistory).not.toHaveBeenCalled();
    expect(observations()).toEqual([]);
    expect(marks()).toHaveLength(1);

    expect(unframe((await read(original)).result)).toMatchObject({ status: "read" });
    expect(policy.capture?.(String(ids.caller))).toEqual([expect.objectContaining({ binding })]);
    expect(policy.allows(String(ids.caller), other)).toBe(false);

    permission = "allow";
    expect(unframe((await read(other)).result)).toMatchObject({ status: "read" });
    expect(policy.allows(String(ids.caller), other)).toBe(true);
    permission = "off";
    expect(policy.allows(String(ids.caller), other)).toBe(false);
  });

  it("waits until the thread stops working and returns its state alone, unmarked", async () => {
    const { call, threads, marks, setOnSleep, slept } = harness();
    setOnSleep(() => {
      if (slept.length === 3) {
        threads.set(String(ids.working), snapshot(ids.working, { state: "waiting-for-person" }));
      }
    });

    const { result, isError } = await call({
      operation: "wait",
      reference: referenceTo(ids.working),
      timeoutMs: 10_000,
    });

    expect(isError).toBe(false);
    expect(result).toEqual({
      status: "waited",
      reference: referenceTo(ids.working),
      state: "waiting-for-person",
    });
    expect(slept).toHaveLength(3);
    expect(marks()).toEqual([]);
  });

  it("stops waiting at the child-run bound and says the thread is still working", async () => {
    const { call, slept } = harness();

    const defaulted = await call({ operation: "wait", reference: referenceTo(ids.working) });
    expect(defaulted.result).toEqual({
      status: "waited",
      reference: referenceTo(ids.working),
      state: "working",
    });
    expect(slept.reduce((total, ms) => total + ms, 0)).toBe(30_000);

    slept.length = 0;
    await call({
      operation: "wait",
      reference: referenceTo(ids.working),
      timeoutMs: DEFAULT_SIBLING_THREAD_WAIT_LIMIT_MS,
    });
    expect(slept.reduce((total, ms) => total + ms, 0)).toBe(DEFAULT_SIBLING_THREAD_WAIT_LIMIT_MS);

    const beyond = await call({
      operation: "wait",
      reference: referenceTo(ids.working),
      timeoutMs: MAX_SIBLING_THREAD_WAIT_MS + 1,
    });
    expect(beyond.result).toMatchObject({ status: "refused", reason: "policy" });
  });

  it("blocks a 300 second wait until the thread leaves working when the person's wait limit is 600 seconds", async () => {
    const { call, slept, threads, setOnSleep } = harness({ waitLimitMs: () => 600_000 });
    setOnSleep(() => {
      if (slept.reduce((total, ms) => total + ms, 0) >= 200_000) {
        threads.set(String(ids.working), snapshot(ids.working, { state: "idle" }));
      }
    });

    const { result } = await call({
      operation: "wait",
      reference: referenceTo(ids.working),
      timeoutMs: 300_000,
    });

    expect(result).toEqual({
      status: "waited",
      reference: referenceTo(ids.working),
      state: "idle",
    });
    expect(slept.reduce((total, ms) => total + ms, 0)).toBeGreaterThan(120_000);
    expect(slept.reduce((total, ms) => total + ms, 0)).toBeLessThan(300_000);
  });

  it("clamps a wait to the person's wait limit and answers working when that time runs out", async () => {
    const { call, slept } = harness({ waitLimitMs: () => 45_000 });

    const { result } = await call({
      operation: "wait",
      reference: referenceTo(ids.working),
      timeoutMs: 300_000,
    });

    expect(result).toEqual({
      status: "waited",
      reference: referenceTo(ids.working),
      state: "working",
    });
    expect(slept.reduce((total, ms) => total + ms, 0)).toBe(45_000);
  });

  it("ends a wait as soon as the person writes, says so, and leaves the reader unmarked", async () => {
    let written = 0;
    const { call, marks, observations, setOnSleep, slept } = harness({
      personMessages: () => written,
    });
    setOnSleep(() => {
      if (slept.length === 2) written = 1;
    });
    const wait = { operation: "wait", reference: referenceTo(ids.working), timeoutMs: 60_000 };

    const { result, isError } = await call(wait);

    expect(isError).toBe(false);
    expect(result).toEqual({
      status: "waited",
      reference: referenceTo(ids.working),
      state: "working",
      endedBy: "person-message",
      note: expect.stringContaining("The person wrote to you"),
    });
    expect(slept).toHaveLength(2);
    expect(marks()).toEqual([]);
    expect(observations()).toHaveLength(1);

    // The agent knows of that message now, so the next wait runs its time.
    slept.length = 0;
    expect((await call({ ...wait, timeoutMs: 5_000 })).result).toEqual({
      status: "waited",
      reference: referenceTo(ids.working),
      state: "working",
    });
    expect(slept.reduce((total, ms) => total + ms, 0)).toBe(5_000);
  });

  it("ends a wait at once for a message the person wrote just before it, while the turn ran", async () => {
    let written = 0;
    const { call, slept } = harness({ personMessages: () => written });
    written = 1;

    const { result } = await call({ operation: "wait", reference: referenceTo(ids.working) });

    expect(result).toMatchObject({ state: "working", endedBy: "person-message" });
    expect(slept).toEqual([]);
  });

  it("ends every wait a turn has open when the person writes, not only the first", async () => {
    let written = 0;
    const { call, setOnSleep, slept, threads } = harness({ personMessages: () => written });
    threads.set(String(ids.idle), snapshot(ids.idle, { state: "working" }));
    setOnSleep(() => {
      if (slept.length === 4) written = 1;
    });

    const answers = await Promise.all(
      [ids.working, ids.idle].map((id) =>
        call({ operation: "wait", reference: referenceTo(id), timeoutMs: 60_000 }),
      ),
    );

    expect(answers.map(({ result }) => result)).toEqual([
      expect.objectContaining({ state: "working", endedBy: "person-message" }),
      expect.objectContaining({ state: "working", endedBy: "person-message" }),
    ]);
  });

  it("names the thread's new state, not the person, when the thread had stopped anyway", async () => {
    let written = 0;
    const { call, setOnSleep, slept, threads } = harness({ personMessages: () => written });
    setOnSleep(() => {
      if (slept.length !== 1) return;
      written = 1;
      threads.set(String(ids.working), snapshot(ids.working, { state: "idle" }));
    });

    expect((await call({ operation: "wait", reference: referenceTo(ids.working) })).result).toEqual(
      { status: "waited", reference: referenceTo(ids.working), state: "idle" },
    );
  });

  it("ends a wait on another computer's thread between two looks at that computer", async () => {
    const desk = "d0000000-0000-4000-8000-000000000001";
    let written = 0;
    let looks = 0;
    const { call, setOnSleep, slept } = harness({
      personMessages: () => written,
      remote: {
        members: () => [{ memberId: desk as never, name: "Desk" }],
        reachable: async () => true,
        captureLink: () => () => true,
        grant: async () => ({ status: "refused", kind: "unreachable" }),
        list: async () => ({ status: "refused", kind: "unreachable" }),
        read: async () => ({ status: "refused", kind: "unavailable" }),
        state: async () => {
          looks += 1;
          return { status: "state", response: { state: "working" } as never };
        },
        act: async () => ({ status: "refused", kind: "unreachable" }),
      },
    });
    setOnSleep(() => {
      if (slept.length === 2) written = 1;
    });
    const reference = `${referenceTo(ids.working)}@${desk}`;

    const { result } = await call({ operation: "wait", reference, timeoutMs: 60_000 });

    expect(result).toMatchObject({ reference, state: "working", endedBy: "person-message" });
    expect(slept.reduce((total, ms) => total + ms, 0)).toBe(500);
    // One look before the pause, one to answer with the state as it is now.
    expect(looks).toBe(2);
  });

  it("keeps a helper waiting when the person writes to the thread it stands for", async () => {
    const { call, slept } = harness({ helper: true, personMessages: () => 1 });

    expect(
      (
        await call({
          operation: "wait",
          reference: referenceTo(ids.working),
          timeoutMs: 5_000,
        })
      ).result,
    ).toEqual({ status: "waited", reference: referenceTo(ids.working), state: "working" });
    expect(slept.reduce((total, ms) => total + ms, 0)).toBe(5_000);
  });

  it("refuses a listed thread once it is completed, archived, deleted, or moved", async () => {
    const { call, threads, newTurn } = harness();
    const listed = unframe((await call({ operation: "list" })).result);
    const reference = (listed.threads as ReadonlyArray<{ reference: string }>)[0]?.reference;
    expect(reference).toBe(referenceTo(ids.working));

    const unreachable = {
      status: "refused",
      reason: "unauthorized",
      message: SIBLING_THREAD_UNREACHABLE,
    };
    threads.set(String(ids.working), snapshot(ids.working, { closed: true }));
    expect((await call({ operation: "read", reference }, undefined, newTurn())).result).toEqual(
      unreachable,
    );
    threads.set(String(ids.working), snapshot(ids.working, { projectId: projectB }));
    expect((await call({ operation: "read", reference }, undefined, newTurn())).result).toEqual(
      unreachable,
    );
    threads.delete(String(ids.working));
    expect((await call({ operation: "wait", reference }, undefined, newTurn())).result).toEqual(
      unreachable,
    );
  });

  it("refuses a read whose thread closes while its transcript is read, and a wait whose thread closes", async () => {
    const { call, threads, transcripts, setOnSleep, marks, newTurn } = harness();
    const reference = referenceTo(ids.idle);
    transcripts.set(String(ids.idle), transcriptOf(2, 20));
    const turn = newTurn();
    const reading = call({ operation: "read", reference }, undefined, turn);
    threads.set(String(ids.idle), snapshot(ids.idle, { closed: true }));
    expect((await reading).result).toMatchObject({ reason: "unauthorized" });
    expect(marks()).toEqual([]);

    setOnSleep(() => {
      threads.set(String(ids.working), snapshot(ids.working, { closed: true }));
    });
    expect(
      (await call({ operation: "wait", reference: referenceTo(ids.working) }, undefined, newTurn()))
        .result,
    ).toMatchObject({ reason: "unauthorized" });
  });

  it("refuses a read or wait once the caller itself closes or moves, or its turn is cancelled", async () => {
    const { call, threads, setOnSleep, marks, observations, newTurn } = harness();
    const callerRefusal = {
      status: "refused",
      reason: "policy",
      message: "This thread cannot see other threads.",
    };

    const moving = call(
      { operation: "read", reference: referenceTo(ids.idle) },
      undefined,
      newTurn(),
    );
    threads.set(String(ids.caller), snapshot(ids.caller, { projectId: projectB }));
    // A caller that moved away no longer shares a Project with its target.
    expect((await moving).result).toEqual({
      status: "refused",
      reason: "unauthorized",
      message: SIBLING_THREAD_UNREACHABLE,
    });

    threads.set(String(ids.caller), snapshot(ids.caller));
    setOnSleep(() => {
      threads.set(String(ids.caller), snapshot(ids.caller, { closed: true }));
    });
    expect(
      (await call({ operation: "wait", reference: referenceTo(ids.working) }, undefined, newTurn()))
        .result,
    ).toEqual(callerRefusal);
    expect((await call({ operation: "list" }, undefined, newTurn())).result).toEqual(callerRefusal);

    threads.set(String(ids.caller), snapshot(ids.caller));
    const turn = new AbortController();
    const cancelled = call(
      { operation: "read", reference: referenceTo(ids.idle) },
      turn.signal,
      newTurn(),
    );
    turn.abort();
    expect((await cancelled).result).toEqual({
      status: "refused",
      reason: "policy",
      message: "The turn was cancelled.",
    });
    expect(marks()).toEqual([]);
    expect(observations()).toEqual([]);
  });

  it("journals every answered read and wait on the reader, without the text, and replays it", async () => {
    const { call, observations } = harness();

    const read = await call({ operation: "read", reference: referenceTo(ids.idle) });
    await call({ operation: "wait", reference: referenceTo(ids.idle) });

    const replayed = observations();
    expect(replayed.map((entry) => entry.eventName)).toEqual([
      SIBLING_THREAD_EVENT_NAMES.observed,
      SIBLING_THREAD_EVENT_NAMES.observed,
    ]);
    expect(replayed.map((entry) => entry.payload)).toEqual([
      expect.objectContaining({
        kind: "sibling-observed",
        threadId: String(ids.caller),
        targetThreadId: String(ids.idle),
        action: "read",
        returnedBytes: new TextEncoder().encode(read.result as string).length,
        occurredAt: now,
      }),
      expect.objectContaining({
        threadId: String(ids.caller),
        targetThreadId: String(ids.idle),
        action: "wait",
      }),
    ]);
    for (const entry of replayed) {
      expect(entry.payloadJson).not.toContain("xxx");
      expect(entry.payloadJson).not.toContain("Thread 3");
    }
  });

  it("takes a reader's observations with it when the reader is purged", async () => {
    const { call, observations, connection } = harness();
    await call({ operation: "read", reference: referenceTo(ids.idle) });
    expect(observations(String(ids.caller))).toHaveLength(1);

    erasePurgedThread({
      connection,
      mode: "code",
      threadId: decodeThreadRetentionThreadId(String(ids.caller)),
    });

    expect(observations(String(ids.caller))).toEqual([]);
  });

  it("refuses the read and wait past the per-turn bounds, and a new turn starts fresh", async () => {
    const { call, newTurn } = harness();
    const turn = newTurn();
    const reference = referenceTo(ids.idle);

    for (let index = 0; index < MAX_SIBLING_THREAD_READS_PER_TURN; index += 1) {
      expect((await call({ operation: "read", reference }, undefined, turn)).isError).toBe(false);
    }
    expect((await call({ operation: "read", reference }, undefined, turn)).result).toEqual({
      status: "refused",
      reason: "rate-limited",
      message: `This turn has already read ${String(MAX_SIBLING_THREAD_READS_PER_TURN)} threads.`,
    });
    for (let index = 0; index < MAX_SIBLING_THREAD_WAITS_PER_TURN; index += 1) {
      // Probing an unreachable reference spends the bound like a real wait.
      await call({ operation: "wait", reference: referenceTo(ids.completed) }, undefined, turn);
    }
    expect((await call({ operation: "wait", reference }, undefined, turn)).result).toMatchObject({
      reason: "rate-limited",
    });
    for (let index = 0; index < 10; index += 1) {
      expect((await call({ operation: "list" }, undefined, turn)).isError).toBe(false);
    }
    expect((await call({ operation: "read", reference }, undefined, newTurn())).isError).toBe(
      false,
    );
  });

  it("imposes no read or wait cap outside Strict and enforces custom Settings limits under Strict", async () => {
    const reference = referenceTo(ids.idle);
    const open = harness({
      strict: () => false,
      readsPerTurn: () => 2,
      waitsPerTurn: () => 1,
    });
    const openTurn = open.newTurn();
    for (let index = 0; index < MAX_SIBLING_THREAD_READS_PER_TURN + 3; index += 1) {
      expect((await open.call({ operation: "read", reference }, undefined, openTurn)).isError).toBe(
        false,
      );
    }
    for (let index = 0; index < MAX_SIBLING_THREAD_WAITS_PER_TURN + 3; index += 1) {
      expect((await open.call({ operation: "wait", reference }, undefined, openTurn)).isError).toBe(
        false,
      );
    }

    const strictCustom = harness({
      strict: () => true,
      readsPerTurn: () => 10,
      waitsPerTurn: () => 6,
    });
    const strictTurn = strictCustom.newTurn();
    for (let index = 0; index < 10; index += 1) {
      expect(
        (await strictCustom.call({ operation: "read", reference }, undefined, strictTurn)).isError,
      ).toBe(false);
    }
    expect(
      (await strictCustom.call({ operation: "read", reference }, undefined, strictTurn)).result,
    ).toEqual({
      status: "refused",
      reason: "rate-limited",
      message: "This turn has already read 10 threads.",
    });
    for (let index = 0; index < 6; index += 1) {
      expect(
        (await strictCustom.call({ operation: "wait", reference }, undefined, strictTurn)).isError,
      ).toBe(false);
    }
    expect(
      (await strictCustom.call({ operation: "wait", reference }, undefined, strictTurn)).result,
    ).toEqual({
      status: "refused",
      reason: "rate-limited",
      message: "This turn has already waited 6 times.",
    });
  });

  it("is offered in every posture and changes nothing outside the caller's own record", async () => {
    const { tools, call, events } = harness();
    expect(tools.definitions.map((definition) => definition.name)).toEqual([
      SIBLING_THREADS_TOOL_NAME,
    ]);

    await call({ operation: "list" });
    await call({ operation: "read", reference: referenceTo(ids.working) });
    await call({ operation: "wait", reference: referenceTo(ids.idle) });

    const appended = events();
    expect(appended.length).toBeGreaterThan(0);
    for (const event of appended) {
      expect(String(event.aggregateId)).toBe(String(ids.caller));
      expect([THREAD_EXTERNAL_CONTENT_AGGREGATE, SIBLING_THREAD_OBSERVATION_AGGREGATE]).toContain(
        event.aggregateType,
      );
    }
  });

  it("is omitted from a profile that leaves it out, and refuses a call made anyway", async () => {
    const { tools, call } = harness({ toolConstraints: ["octant_terminal"] });

    expect(tools.definitions).toEqual([]);
    expect((await call({ operation: "list" })).result).toEqual({
      status: "refused",
      reason: "policy",
      message: `Profile "Reviewer" does not permit "${SIBLING_THREADS_TOOL_NAME}".`,
    });
  });

  it("refuses a cancelled turn and input that names a Project or path", async () => {
    const { call } = harness();
    const cancelled = new AbortController();
    cancelled.abort();

    expect((await call({ operation: "list" }, cancelled.signal)).result).toMatchObject({
      reason: "policy",
      message: "The turn was cancelled.",
    });
    expect((await call({ operation: "list", projectId: String(projectB) })).result).toMatchObject({
      reason: "policy",
      message: "The tool input is invalid.",
    });
    expect(
      (await call({ operation: "read", reference: referenceTo(ids.idle), path: "/etc" })).result,
    ).toMatchObject({ reason: "policy" });
  });

  it("lets a folder turn list, read, and wait on the other open folder threads of its own Project", async () => {
    const { tools, call, threads } = harness({ mode: "work" });
    // The same Project, now a folder Project: every thread in it is a folder thread.
    for (const [key, entry] of threads) threads.set(key, { ...entry, mode: "work" });
    const schema = tools.definitions[0]?.inputSchema as {
      readonly properties: Record<string, { readonly enum?: ReadonlyArray<string> }>;
    };

    expect(schema.properties.operation?.enum).toEqual(["help", "list", "read", "wait"]);
    expect(Object.keys(schema.properties)).not.toContain("recipients");
    const listed = unframe((await call({ operation: "list" })).result) as {
      readonly threads: ReadonlyArray<{ readonly reference: string }>;
    };
    // Closed and other-Project threads stay out, as they do in Code.
    expect(listed.threads.map((row) => row.reference)).toEqual([
      referenceTo(ids.working),
      referenceTo(ids.waiting),
      referenceTo(ids.idle),
      referenceTo(ids.work),
    ]);
    expect((await call({ operation: "read", reference: referenceTo(ids.idle) })).isError).toBe(
      false,
    );
    for (let read = 1; read < MAX_SIBLING_THREAD_READS_PER_TURN; read += 1) {
      await call({ operation: "read", reference: referenceTo(ids.idle) });
    }
    expect(
      (await call({ operation: "read", reference: referenceTo(ids.idle) })).result,
    ).toMatchObject({ status: "refused", reason: "rate-limited" });
  });

  it("a folder turn's search finds a sibling folder thread by title and by message text and marks the caller", async () => {
    const said = new Map([[String(ids.idle), "The deploy checklist lives in docs/release.md."]]);
    const threadsForPort = new Map<string, SiblingThreadSnapshot>();
    const reads = workReadsOver(threadsForPort, said);
    const { tools, call, threads, marks } = harness({ mode: "work", workReads: reads.port });
    for (const [key, entry] of threads) {
      threads.set(key, { ...entry, mode: "work" });
      threadsForPort.set(key, { ...entry, mode: "work" });
    }
    const schema = tools.definitions[0]?.inputSchema as {
      readonly properties: Record<string, { readonly enum?: ReadonlyArray<string> }>;
    };
    expect(schema.properties.operation?.enum).toEqual(["help", "list", "read", "wait", "search"]);
    expect(Object.keys(schema.properties)).toEqual(
      expect.arrayContaining(["query", "view", "beforePosition", "itemId"]),
    );
    expect(Object.keys(schema.properties)).not.toContain("threads");

    const byTitle = await call({ operation: "search", query: "thread 2" });
    expect(byTitle.isError).toBe(false);
    expect(unframe(byTitle.result)).toMatchObject({
      status: "searched",
      threads: [{ reference: referenceTo(ids.working), matchedBy: "metadata" }],
    });
    const byText = unframe((await call({ operation: "search", query: "checklist" })).result);
    expect(byText).toMatchObject({
      status: "searched",
      total: 1,
      threads: [
        {
          reference: referenceTo(ids.idle),
          matchedBy: "message",
          excerpt: "The deploy checklist lives in docs/release.md.",
        },
      ],
    });
    // Every search brings other threads' text in, so each marks the caller.
    expect(marks()).toHaveLength(2);
  });

  it("a folder turn's search admits no thread its plain read refuses", async () => {
    const said = new Map([
      [String(ids.idle), "secret plan"],
      [String(ids.completed), "secret plan"],
      [String(ids.otherProject), "secret plan"],
    ]);
    const threadsForPort = new Map<string, SiblingThreadSnapshot>();
    const reads = workReadsOver(threadsForPort, said);
    const { call, threads } = harness({ mode: "work", workReads: reads.port });
    for (const [key, entry] of threads) {
      threads.set(key, { ...entry, mode: "work" });
      threadsForPort.set(key, { ...entry, mode: "work" });
    }

    const own = unframe((await call({ operation: "search", query: "secret plan" })).result) as {
      readonly threads: ReadonlyArray<{ readonly reference: string }>;
    };
    const elsewhere = unframe(
      (
        await call({
          operation: "search",
          query: "secret plan",
          projectId: String(projectB),
        })
      ).result,
    ) as { readonly threads: ReadonlyArray<{ readonly reference: string }> };

    const found = [...own.threads, ...elsewhere.threads].map((row) => row.reference);
    expect(found).not.toContain(referenceTo(ids.completed));
    expect(found).not.toContain(referenceTo(ids.otherProject, projectB));
    expect(found).toContain(referenceTo(ids.idle));
    for (const refused of [referenceTo(ids.completed), referenceTo(ids.otherProject, projectB)]) {
      expect((await call({ operation: "read", reference: refused })).result).toEqual({
        status: "refused",
        reason: "unauthorized",
        message: SIBLING_THREAD_UNREACHABLE,
      });
    }
    // Nothing it may not read is opened to look for the text either.
    expect(reads.turnReads).not.toContain(String(ids.completed));
    expect(reads.turnReads).not.toContain(String(ids.otherProject));
  });

  it("lets Navigator's conversation list and read the open threads of every Project its window reaches", async () => {
    const { tools, call, threads, transcripts, marks, observations } = harness({
      navigator: true,
    });
    const reached = { windowCanReachProject: true, providerRuleAdmitsCaller: true };
    transcripts.set(String(ids.otherProject), transcriptOf(3, 40));
    threads.set(
      String(ids.otherProject),
      snapshot(ids.otherProject, { projectId: projectB, ...reached }),
    );
    threads.set(String(ids.work), snapshot(ids.work, { mode: "work", ...reached }));
    // Reachable, but its Project's provider rule keeps Navigator's model out.
    threads.set(
      String(ids.idle),
      snapshot(ids.idle, { ...reached, providerRuleAdmitsCaller: false }),
    );
    const definition = tools.definitions[0];
    const schema = definition?.inputSchema as {
      readonly properties: Record<string, { readonly enum?: ReadonlyArray<string> }>;
    };

    expect(schema.properties.operation?.enum).toEqual(["help", "list", "read", "wait"]);
    expect(definition?.description).toContain("in every Project");
    const listed = unframe((await call({ operation: "list" })).result) as {
      readonly threads: ReadonlyArray<{ readonly reference: string }>;
    };
    expect(listed.threads.map((row) => row.reference).toSorted()).toEqual(
      [referenceTo(ids.otherProject, projectB), referenceTo(ids.work)].toSorted(),
    );

    const read = await call({
      operation: "read",
      reference: referenceTo(ids.otherProject, projectB),
    });
    expect(read.isError).toBe(false);
    expect(unframe(read.result)).toMatchObject({ status: "read", title: "Thread 6" });
    // Marked for the list and for the read, and the read is on Navigator's own record.
    expect(marks()).toHaveLength(2);
    expect(observations().map((entry) => entry.payload.action)).toEqual(["read"]);

    expect((await call({ operation: "read", reference: referenceTo(ids.idle) })).result).toEqual({
      status: "refused",
      reason: "unauthorized",
      message: SIBLING_THREAD_UNREACHABLE,
    });
    expect(
      (await call({ operation: "send", recipients: [referenceTo(ids.work)], message: "Go on." }))
        .result,
    ).toMatchObject({ status: "refused", reason: "policy" });
  });

  it("shows Navigator nothing once its conversation is no longer open", async () => {
    const { call, threads, navigatorConversation } = harness({ navigator: true });
    threads.set(
      String(ids.work),
      snapshot(ids.work, {
        mode: "work",
        windowCanReachProject: true,
        providerRuleAdmitsCaller: true,
      }),
    );
    navigatorConversation.lifecycle = "archived";

    expect((await call({ operation: "list" })).result).toMatchObject({
      status: "refused",
      reason: "policy",
    });
  });

  it("never lets a folder turn see a checkout thread, nor a checkout turn a folder thread", async () => {
    const work = harness({ mode: "work" });
    work.threads.set(String(ids.caller), snapshot(ids.caller, { mode: "work" }));

    const listed = unframe((await work.call({ operation: "list" })).result) as {
      readonly threads: ReadonlyArray<{ readonly reference: string }>;
    };
    // Of this mixed Project only its one folder thread is the Work caller's sibling.
    expect(listed.threads.map((row) => row.reference)).toEqual([referenceTo(ids.work)]);
    expect(
      (await work.call({ operation: "read", reference: referenceTo(ids.idle) })).result,
    ).toEqual({ status: "refused", reason: "unauthorized", message: SIBLING_THREAD_UNREACHABLE });

    const code = harness();
    expect(
      (await code.call({ operation: "read", reference: referenceTo(ids.work) })).result,
    ).toEqual({ status: "refused", reason: "unauthorized", message: SIBLING_THREAD_UNREACHABLE });
  });

  it("refuses board to a thread with no planner designation and keeps it out of the enum", async () => {
    const { tools, call } = harness();
    const schema = tools.definitions[0]?.inputSchema as {
      readonly properties: { readonly operation: { readonly enum: ReadonlyArray<string> } };
    };

    expect(schema.properties.operation.enum).not.toContain("board");
    expect((await call({ operation: "board" })).result).toMatchObject({
      status: "refused",
      reason: "policy",
      message: "Only the thread chosen to survey this Project's board may read it.",
    });
  });

  it("tells a turn that may message and settle threads how to take over another's work", async () => {
    const actions = { lifecycle: {} as never, messaging: {} as never };
    for (const mode of ["work", "code"] as const) {
      const read = async (options: HarnessOptions) => {
        const { tools, call } = harness({ mode, ...options });
        const answer = (await call({ operation: "help" })).result as { readonly help: string };
        return { description: tools.definitions[0]?.description, help: answer.help };
      };
      const offered = await read(actions);
      expect(offered.description).toContain("before taking over another thread's work");
      expect(offered.help).toContain("To take over another thread's work");
      expect(offered.help.includes("merge its committed branch")).toBe(mode === "code");
      const restricted = await read({ ...actions, deviceRestricted: true });
      expect(restricted.description).not.toContain("taking over");
      expect(restricted.help).not.toContain("To take over");
    }
  });

  it("answers help with the usage of exactly the operations this turn is offered", async () => {
    const { tools, call } = harness({ mode: "work" });

    const help = (await call({ operation: "help" })).result as { readonly help: string };

    expect(help.help).toContain("list names");
    expect(help.help).not.toContain("send takes");
    expect(help.help).not.toContain("board reads");
    expect(tools.definitions[0]?.description).toMatch(
      /^See this Project's other open threads\. Every operation names a thread by the reference list returns, <thread id>@<project id>/,
    );
  });
});

describe("starting workers through the threads tool", () => {
  it("offers start to a coordinator and hands the call to the host's coordinator start", async () => {
    const started: unknown[] = [];
    const fixture = harness({
      coordinator: {
        levelOf: () => "approval-gated",
        start: async (input) => {
          started.push(input.fields);
          return { result: { status: "started" }, isError: false };
        },
      },
    });
    const definition = fixture.tools.definitions[0];
    expect(JSON.stringify(definition?.inputSchema)).toContain('"start"');
    const answer = await fixture.call({ operation: "start", title: "Fix it", prompt: "Go." });
    expect(answer).toEqual({ result: { status: "started" }, isError: false });
    expect(started).toEqual([{ operation: "start", title: "Fix it", prompt: "Go." }]);
  });

  it("offers a coordinator flow on start, says in help what it does, and hands the name to the host as written", async () => {
    const started: unknown[] = [];
    const fixture = harness({
      coordinator: {
        levelOf: () => "approval-gated",
        start: async (input) => {
          started.push(input.fields);
          return { result: { status: "started", flow: "Security" }, isError: false };
        },
      },
    });
    const schema = fixture.tools.definitions[0]?.inputSchema as {
      readonly properties: Record<string, { readonly type?: string; readonly maxLength?: number }>;
    };
    expect(schema.properties.flow).toMatchObject({ type: "string", maxLength: 200 });
    const help = (await fixture.call({ operation: "help" })).result as { readonly help: string };
    expect(help.help).toContain(
      "pass flow (the name of the flow you chose): its Build role stands in for the role size picks, with no why",
    );
    expect(help.help).toContain("A review and a linked worker take no flow.");
    const call = { operation: "start", title: "Fix it", prompt: "Go.", flow: " security " };
    expect(await fixture.call(call)).toEqual({
      result: { status: "started", flow: "Security" },
      isError: false,
    });
    expect(started).toEqual([call]);
  });

  it("only accepts linked targets on an authorized coordinator turn and never falls back to a local start", async () => {
    const starts: Parameters<CoordinatorToolPort["start"]>[0][] = [];
    const options: HarnessOptions = {
      remote: {
        members: () => [],
        captureLink: () => () => false,
        reachable: async () => false,
        grant: async () => ({ status: "refused", kind: "unreachable" }),
        list: async () => ({ status: "refused", kind: "unreachable" }),
        read: async () => ({ status: "refused", kind: "unavailable" }),
        state: async () => ({ status: "refused", kind: "unavailable" }),
        act: async () => ({ status: "refused", kind: "unreachable" }),
      },
      coordinator: {
        levelOf: () => "approval-gated",
        start: async (input) => {
          starts.push(input);
          return { result: { status: "started" }, isError: false };
        },
      },
    };
    const target = { member: randomUUID(), projectId: projectB };
    const call = { operation: "start", title: "Run tests", prompt: "Check the build." };
    const h = harness(options);
    expect((await h.call({ ...call, ...target })).isError).toBe(false);
    expect(starts[0]?.linked?.targets).toEqual([target]);
    expect(starts[0]?.fields).toEqual(call);
    const targets = [target, { member: randomUUID(), projectId: projectA }];
    expect((await h.call({ ...call, targets })).isError).toBe(false);
    expect(starts[1]?.linked?.targets).toEqual(targets);
    for (const invalid of [
      { targets: [] },
      { member: target.member },
      { ...target, targets },
      { targets: [{ member: "not-a-computer", projectId: projectA }] },
    ]) {
      expect((await h.call({ ...call, ...invalid })).isError).toBe(true);
    }
    for (const restricted of [
      { deviceRestricted: true },
      { helper: true },
      { memberStart: () => ({ memberId: target.member, fenced: true }) },
      {
        coordinator: {
          ...options.coordinator,
          levelOf: () => "plan" as const,
          start: async () => {
            throw new Error("Plan started work");
          },
        },
      },
    ]) {
      expect(
        (await harness({ ...options, ...restricted }).call({ ...call, ...target })).isError,
      ).toBe(true);
    }
    expect(starts).toHaveLength(2);
  });

  it("reads a Project named alone as one on this computer", async () => {
    const starts: unknown[] = [];
    const coordinator = {
      levelOf: () => "approval-gated" as const,
      start: async ({
        fields,
        linked,
      }: {
        readonly fields: unknown;
        readonly linked?: unknown;
      }) => {
        starts.push({ fields, linked });
        return { result: { status: "started" }, isError: false };
      },
    };
    const call = { operation: "start", title: "Fix", prompt: "Fix it.", projectId: projectB };
    const scoped = { coordinatorScopeOrigin: () => ({}) };
    expect((await harness({ coordinator, ...scoped }).call(call)).isError).toBe(false);
    expect(starts).toEqual([{ fields: call, linked: undefined }]);
    // A turn that is not the person's own names no place the scope holds.
    const folder = { ...call, projectId: undefined, workingFolderId: "folder_1" };
    for (const turn of [{ deviceRestricted: true, ...scoped }, {}]) {
      const held = harness({ coordinator, ...turn });
      for (const elsewhere of [call, folder]) {
        const answer = await held.call(elsewhere);
        expect(answer.isError).toBe(true);
        expect(JSON.stringify(answer.result)).toContain("The person's next message");
      }
      expect(starts).toHaveLength(1);
      expect((await held.call({ ...call, projectId: projectA })).isError).toBe(false);
      starts.length = 1;
    }
  });

  it("replays a provider tool call as the same assignment and distinguishes subsequent calls and turns", async () => {
    const fixture = harness({
      coordinator: {
        levelOf: () => "approval-gated",
        start: async ({ assignmentId }) => ({ result: assignmentId, isError: false }),
      },
    });
    const assign = async (turn: string, call: string) =>
      (
        await fixture.newTurn(turn).execute({
          name: SIBLING_THREADS_TOOL_NAME,
          toolCallId: call,
          inputJson: JSON.stringify({ operation: "start", title: "Retry", prompt: "Fix it." }),
        })
      ).result;
    const first = await assign("turn-a", "call-1");
    expect(first).toEqual(expect.any(String));
    expect(await assign("turn-a", "call-1")).toBe(first);
    expect(await assign("turn-a", "call-2")).not.toBe(first);
    expect(await assign("turn-b", "call-1")).not.toBe(first);
  });

  it("tells the host what state a coordinator's own read or wait gave it, here and on another computer, and nothing for a call that gave none", async () => {
    const desk = "d0000000-0000-4000-8000-000000000001";
    const refuse = async () => ({ status: "refused" as const, kind: "unreachable" as const });
    const saw = vi.fn();
    const { call } = harness({
      coordinator: {
        levelOf: () => "approval-gated",
        start: async () => ({ result: {}, isError: false }),
        saw,
      },
      remote: {
        members: () => [{ memberId: desk as never, name: "Desk" }],
        reachable: async () => true,
        captureLink: () => () => true,
        grant: refuse,
        list: refuse,
        read: async () => ({ status: "refused", kind: "unavailable" }),
        state: async () => ({ status: "state", response: { state: "waiting" } as never }),
        act: refuse,
      },
    });
    const remote = `${referenceTo(ids.working)}@${desk}`;
    await call({ operation: "read", reference: referenceTo(ids.waiting) });
    await call({ operation: "wait", reference: referenceTo(ids.idle) });
    await call({ operation: "wait", reference: remote });
    expect(saw.mock.calls).toEqual([
      [ids.caller, referenceTo(ids.waiting), "waiting-for-person"],
      [ids.caller, referenceTo(ids.idle), "idle"],
      [ids.caller, remote, "waiting-for-person"],
    ]);
    await call({ operation: "list" });
    await call({ operation: "read", reference: referenceTo(ids.completed) });
    await call({ operation: "read", reference: remote });
    expect(saw).toHaveBeenCalledTimes(3);
  });

  it("does not offer start to a thread that is not a coordinator, and refuses the call", async () => {
    const fixture = harness({
      coordinator: {
        levelOf: () => undefined,
        start: async () => ({ result: { status: "started" }, isError: false }),
      },
    });
    expect(JSON.stringify(fixture.tools.definitions[0]?.inputSchema)).not.toContain('"start"');
    const answer = await fixture.call({ operation: "start", title: "Fix it", prompt: "Go." });
    expect(answer.isError).toBe(true);
  });
});

describe("the planner's board in the threads tool", () => {
  function boardCard(index: number) {
    return {
      threadId: `90000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      title: `Card ${String(index)}`,
      status: "ready",
      statusReason: "idle",
      outcomeKind: "opened-pr",
      deliverySatisfaction: "pending",
      executing: false,
      changedFiles: { kind: "none" },
      linkedPullRequest: { kind: "none" },
      checks: { state: "unknown" },
      reviewState: { state: "none" },
      childAgents: { active: 0 },
      planProgress: { kind: "none" },
      followUp: false,
      lastMeaningfulActivityAt: null,
    };
  }
  function planner(
    cards: number,
    designated: { current: boolean } = { current: true },
  ): CodePlannerToolPort {
    return {
      isPlannerThread: () => designated.current,
      board: async () =>
        designated.current
          ? {
              status: "ok",
              board: {
                version: 1,
                query: { version: 1 },
                cards: Array.from({ length: cards }, (_unused, index) => boardCard(index)),
                generatedAt: "2026-10-14T08:00:00.000Z",
              } as never,
            }
          : {
              status: "refused",
              reason: "not-the-planner-thread",
              message: "Only the thread chosen to survey this Project's board may read it.",
            },
      propose: async () => {
        throw new Error("The threads tool never proposes.");
      },
    };
  }
  const operationsOf = (tools: { readonly definitions: ReadonlyArray<{ inputSchema: unknown }> }) =>
    (
      tools.definitions[0]?.inputSchema as {
        readonly properties: { readonly operation: { readonly enum: ReadonlyArray<string> } };
      }
    ).properties.operation.enum;

  it("offers board only to the designated planner, and reads at most 100 cards with truncation stated", async () => {
    const { tools, call, marks } = harness({ planner: planner(150) });

    expect(operationsOf(tools)).toContain("board");
    const { result, isError } = await call({ operation: "board" });

    expect(isError).toBe(false);
    const board = result as { readonly cards: ReadonlyArray<unknown>; readonly truncated?: true };
    expect(board.cards).toHaveLength(100);
    expect(board.truncated).toBe(true);
    // Card titles are text agents wrote, so the planner is marked.
    expect(marks()).toHaveLength(1);
    expect(operationsOf(harness({ planner: planner(0, { current: false }) }).tools)).not.toContain(
      "board",
    );
  });

  it("refuses the board once the thread is no longer the planner, mid-turn", async () => {
    const designated = { current: true };
    const { call, marks } = harness({ planner: planner(2, designated) });
    designated.current = false;

    expect((await call({ operation: "board" })).result).toEqual({
      status: "refused",
      reason: "not-the-planner-thread",
      message: "Only the thread chosen to survey this Project's board may read it.",
    });
    expect(marks()).toEqual([]);
  });

  it("follows its own profile entry, so an allowlist that named only the reads gets no board", async () => {
    const readsOnly = harness({
      planner: planner(1),
      toolConstraints: [SIBLING_THREADS_TOOL_NAME],
    });
    expect(operationsOf(readsOnly.tools)).not.toContain("board");
    expect((await readsOnly.call({ operation: "board" })).result).toMatchObject({
      status: "refused",
      reason: "policy",
    });

    const named = harness({ planner: planner(1), toolConstraints: ["octant_threads.board"] });
    expect(operationsOf(named.tools)).toEqual(["help", "board"]);
    expect((await named.call({ operation: "board" })).isError).toBe(false);
  });
});

describe("moving the caller's own thread into a worktree through the threads tool", () => {
  const operationsOf = (tools: {
    readonly definitions: ReadonlyArray<{ inputSchema: unknown }>;
  }): ReadonlyArray<string> => {
    const schema = tools.definitions[0]?.inputSchema as
      | { readonly properties: { readonly operation: { readonly enum: ReadonlyArray<string> } } }
      | undefined;
    return schema?.properties.operation.enum ?? [];
  };
  it("only proposes moving the calling thread and cannot preapprove a turn", async () => {
    const requestMove = vi.fn(() => true);
    const member = randomUUID();
    const move = { operation: "move", reason: "Run the build on the desktop.", member };
    for (const deny of [
      { helper: true },
      { deviceRestricted: true },
      { memberStart: () => ({ memberId: member, fenced: true }) },
      { navigator: true },
    ]) {
      const blocked = harness({ ...deny, requestMove });
      expect(operationsOf(blocked.tools)).not.toContain("move");
      expect((await blocked.call(move)).isError).toBe(true);
    }
    for (const mode of ["work", "code"] as const) {
      const own = harness({ requestMove, mode, readPosture: () => "plan" });
      expect(operationsOf(own.tools)).toContain("move");
      for (const invalid of [
        { reference: "another" },
        { continueCode: true },
        { continuationPrompt: "Run this on the other computer." },
        { suggestContinuation: "true" },
        { computerName: "A different computer" },
        { member: "other" },
        { reason: " " },
      ])
        expect((await own.call({ ...move, ...invalid })).isError).toBe(true);
      expect(requestMove).not.toHaveBeenCalled();
      expect(await own.call(move)).toMatchObject({
        result: { status: "proposed" },
        isError: false,
      });
      expect(requestMove).toHaveBeenCalledExactlyOnceWith({
        thread: { mode, threadId: String(ids.caller) },
        memberId: member,
        reason: move.reason,
      });
      requestMove.mockClear();
      expect(
        await own.call({
          operation: "move",
          reason: "The laptop needs to restart.",
          computerName: "Office Mac",
          suggestContinuation: true,
        }),
      ).toMatchObject({ result: { status: "proposed" }, isError: false });
      expect(requestMove).toHaveBeenCalledExactlyOnceWith({
        thread: { mode, threadId: String(ids.caller) },
        reason: "The laptop needs to restart.",
        computerName: "Office Mac",
        suggestContinuation: true,
      });
      requestMove.mockClear();
    }
    requestMove.mockReturnValue(false);
    expect((await harness({ requestMove }).call(move)).isError).toBe(true);
  });

  it("schedules the move after the turn, says whether the person was asked, and refuses Plan, offering the operation only where the host can", async () => {
    const plain = harness();
    expect(operationsOf(plain.tools)).not.toContain("move-to-worktree");

    const request = vi.fn(async (): Promise<WorktreeMoveAnswer> => "scheduled");
    const offered = harness({ worktreeMove: { request } });
    expect(operationsOf(offered.tools)).toContain("move-to-worktree");
    const answer = await offered.call({ operation: "move-to-worktree", branch: "octant/split" });
    expect(answer.isError).toBe(false);
    expect(JSON.stringify(answer.result)).toContain("The move is scheduled");
    expect(JSON.stringify(answer.result)).toContain("after this turn");
    expect(request).toHaveBeenCalledWith("octant/split", undefined);

    request.mockResolvedValueOnce("allowed");
    const allowed = await offered.call({ operation: "move-to-worktree" });
    expect(allowed.isError).toBe(false);
    expect(JSON.stringify(allowed.result)).toContain("The person allowed the move");

    request.mockResolvedValueOnce("denied");
    const declined = await offered.call({ operation: "move-to-worktree" });
    expect(declined.isError).toBe(true);
    expect(JSON.stringify(declined.result)).toContain("declined");
    expect(request).toHaveBeenLastCalledWith(undefined, undefined);

    request.mockResolvedValueOnce("unattended");
    const unattended = await offered.call({ operation: "move-to-worktree" });
    expect(unattended.isError).toBe(true);
    expect(JSON.stringify(unattended.result)).toContain("nobody attends this turn");

    request.mockClear();
    const plan = harness({ worktreeMove: { request }, readPosture: () => "plan" });
    const refused = await plan.call({ operation: "move-to-worktree" });
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.result)).toContain("Plan access is read-only");
    expect(request).not.toHaveBeenCalled();
  });
});

describe("acting on another computer's threads", () => {
  const memberX = "d0000000-0000-4000-8000-0000000000aa";
  const memberY = "d0000000-0000-4000-8000-0000000000bb";
  const remoteThread = thread("e0000000-0000-4000-8000-000000000001");
  function remoteHarness(
    answer: Awaited<ReturnType<NonNullable<SiblingThreadSource["remoteActions"]>["act"]>>,
    fencedTo?: string,
    strict?: {
      readonly askApproval: NonNullable<HarnessOptions["askApproval"]>;
      readonly readsPerTurn: number;
      readonly linkVersion?: () => number;
      readonly callerAccess?: NonNullable<HarnessOptions["callerAccess"]>;
    },
  ) {
    const asked: Array<{ readonly memberId: string; readonly request: unknown }> = [];
    const sent: Array<{ readonly outcome: string; readonly action: string }> = [];
    const h = harness({
      ...(strict === undefined
        ? { strict: () => false }
        : {
            strict: () => true,
            askApproval: strict.askApproval,
            readsPerTurn: () => strict.readsPerTurn,
          }),
      // A send or launch needs the caller's own thread actions to be on offer.
      lifecycle: {} as never,
      callerAccess: strict?.callerAccess ?? (() => "auto"),
      remoteActions: {
        members: () => [],
        captureLink: () => {
          const version = strict?.linkVersion?.();
          return () => strict?.linkVersion?.() === version;
        },
        grant: async () => ({ status: "refused", kind: "unsupported" }),
        act: async (memberId, request) => {
          asked.push({ memberId: String(memberId), request });
          return answer;
        },
        recordSent: (_callerThreadId, entry) => {
          sent.push({ outcome: entry.outcome, action: entry.action });
        },
      },
      ...(fencedTo === undefined
        ? {}
        : { memberStart: () => ({ memberId: fencedTo, fenced: true }) }),
    });
    return { ...h, asked, sent };
  }
  const reference = remoteSiblingThreadReference({
    threadId: remoteThread,
    projectId: projectA,
    memberId: memberX as never,
  });

  it("says how to take over a thread on another computer only where this turn may reach one", async () => {
    for (const mode of ["work", "code"] as const) {
      const help = async (options: {
        readonly members: ReadonlyArray<string>;
        readonly held?: string;
      }) => {
        const { call } = harness({
          mode,
          lifecycle: {} as never,
          messaging: {} as never,
          remoteActions: {
            members: () =>
              options.members.map((memberId) => ({ memberId: memberId as never, name: "Studio" })),
            captureLink: () => () => true,
            grant: async () => ({ status: "refused", kind: "unsupported" }),
            act: async () => ({ status: "refused", kind: "unsupported" }),
            recordSent: () => undefined,
          },
          ...(options.held === undefined
            ? {}
            : {
                memberStart: () => ({ memberId: options.held ?? "", fenced: true }),
                memberActs: () => "auto" as const,
              }),
        });
        return ((await call({ operation: "help" })).result as { readonly help: string }).help;
      };
      const linked = await help({ members: [memberX] });
      expect(linked).toContain("For a thread on another computer");
      expect(linked.includes("fetch that branch and merge it here")).toBe(mode === "code");
      expect(linked.includes("attach does not cross")).toBe(mode === "work");
      expect(await help({ members: [] })).not.toContain("For a thread on another computer");
      expect(await help({ members: [memberY], held: memberX })).not.toContain(
        "For a thread on another computer",
      );
    }
  });

  it("sends a message on another computer's thread to that computer with the turn's level, and marks the caller before it reads the answer", async () => {
    const h = remoteHarness({
      status: "acted",
      response: { result: { status: "sent" }, isError: false },
    });

    const { result, isError } = await h.call({
      operation: "send",
      reference,
      message: "Also check lint.",
      mode: "steer",
    });

    expect(isError).toBe(false);
    expect(unframe(result)).toEqual({ status: "sent" });
    expect(h.asked).toEqual([
      {
        memberId: memberX,
        request: {
          operation: "send",
          projectId: projectA,
          threadId: remoteThread,
          callerThreadId: ids.caller,
          callerLevel: "auto",
          fields: { message: "Also check lint.", mode: "steer" },
        },
      },
    ]);
    expect(h.sent).toEqual([{ action: "send", outcome: "done" }]);
    expect(h.marks()).toHaveLength(1);
  });

  it("under Strict on this thread asks before any write on another computer, in the words the same write asks with here, and counts its reads against the read cap", async () => {
    const summaries: string[] = [];
    let answer: "approved" | "denied" = "denied";
    const h = remoteHarness(
      { status: "acted", response: { result: { status: "sent" }, isError: false } },
      undefined,
      {
        askApproval: async (summary) => {
          summaries.push(summary);
          return answer;
        },
        readsPerTurn: 1,
      },
    );

    const declined = await h.call({ operation: "send", reference, message: "Ship it." });
    expect(declined.isError).toBe(true);
    expect(JSON.stringify(declined.result)).toContain("The person declined this action.");
    expect(summaries[0]).toBe(
      `Send message (auto) to thread "${reference}" on another computer?\n\nShip it.`,
    );
    expect(h.asked).toHaveLength(0);

    answer = "approved";
    expect((await h.call({ operation: "interrupt", reference })).isError).toBe(false);
    expect(summaries[1]).toBe(
      `Interrupt active turn on thread "${reference}" on another computer?`,
    );
    expect(h.asked).toHaveLength(1);
    // Every detail the same write's card shows here is on this one too.
    await h.call({
      operation: "send",
      reference,
      message: "Report back.",
      freshContext: true,
      outputSchema: { type: "object" },
    });
    expect(summaries.at(-1)).toBe(
      `Send message (auto, fresh context, structured output) to thread "${reference}" on another computer?\n\nReport back.`,
    );
    await h.call({
      operation: "configure",
      reference,
      modelSelection: { modelId: "model-b", reasoning: "high" },
    });
    expect(summaries.at(-1)).toBe(
      `Change model on thread "${reference}" on another computer to model-b (reasoning: high)?`,
    );
    await h.call({
      operation: "launch",
      member: memberX,
      projectId: String(projectA),
      title: "Helper",
      message: "Run it.",
      level: "auto-accept-edits",
      workspaceStrategy: { type: "worktree", branch: "feat/helper" },
    });
    expect(summaries.at(-1)).toBe(
      `Start 1 thread(s) in Project ${String(projectA)} on another computer?\n- "Helper" at Accept edits or lower [workspace: worktree:feat/helper]: Run it.`,
    );
    h.asked.splice(1);

    // Reading its queue asks nothing, and the second read passes the cap.
    const asks = summaries.length;
    expect((await h.call({ operation: "queue", action: "list", reference })).isError).toBe(false);
    const capped = await h.call({ operation: "queue", action: "list", reference });
    expect(capped.isError).toBe(true);
    expect(summaries).toHaveLength(asks);
    expect(h.asked).toHaveLength(2);
  });

  it("refuses a pending approval when the link or the caller's access changes", async () => {
    let version = 1;
    let access: FolderThreadAccess = "ask-first";
    const h = remoteHarness(
      { status: "acted", response: { result: { status: "sent" }, isError: false } },
      undefined,
      {
        linkVersion: () => version,
        callerAccess: () => access,
        askApproval: async () => {
          if (version === 1) version += 1;
          else access = "full-access";
          return "approved";
        },
        readsPerTurn: 1,
      },
    );
    const send = () => h.call({ operation: "send", reference, message: "Run the tests." });
    expect((await send()).isError).toBe(true);
    expect((await send()).isError).toBe(true);
    expect(h.asked).toHaveLength(0);
    expect((await send()).isError).toBe(false);
    expect(h.asked).toHaveLength(1);
  });

  it("starts threads on the computer a launch names, and fails at once when it does not answer", async () => {
    const h = remoteHarness({ status: "refused", kind: "unreachable" });

    const { result, isError } = await h.call({
      operation: "launch",
      member: memberX,
      projectId: String(projectA),
      title: "Remote helper",
    });

    expect(isError).toBe(true);
    expect(JSON.stringify(result)).toContain("That computer is unreachable right now.");
    expect(h.asked).toHaveLength(1);
    expect(h.sent).toEqual([{ action: "launch", outcome: "unreachable" }]);
    expect(h.marks()).toHaveLength(0);
  });

  it("refuses a thread another computer's agent started here when it acts on a third computer", async () => {
    const h = remoteHarness(
      { status: "acted", response: { result: { status: "sent" }, isError: false } },
      memberY,
    );

    const { result, isError } = await h.call({
      operation: "send",
      reference,
      message: "Pass this on.",
    });

    expect(isError).toBe(true);
    expect(JSON.stringify(result)).toContain(SIBLING_THREAD_UNREACHABLE);
    expect(h.asked).toHaveLength(0);
  });

  it("sends to a coordinator's own worker in another Project under the host's own window, and to a closed one never", async () => {
    const hostWindow = decodeWindowId("99000000-0000-4000-8000-000000000001");
    const sent: string[] = [];
    const port = (name: string) =>
      ({
        sendDirect: async (call: { readonly reference: string; readonly windowId: unknown }) => {
          sent.push(`${name} ${String(call.windowId)}`);
          return { result: { status: "sent" }, isError: false };
        },
      }) as never;
    const h = harness({
      lifecycle: port("own"),
      workerLifecycle: () => ({ windowId: hostWindow, port: port("worker") }),
      callerAccess: () => "auto",
      widerView: true,
    });
    const send = (id: SiblingThreadId) =>
      h.call({ operation: "send", reference: String(id), message: "Carry on." });
    const join = (id: SiblingThreadId, coordinatorReach: "directs" | "closed") =>
      h.threads.set(String(id), { ...h.threads.get(String(id))!, coordinatorReach });

    expect((await send(ids.otherProject)).isError).toBe(true);
    join(ids.otherProject, "directs");
    expect((await send(ids.otherProject)).isError).toBe(false);
    expect(sent).toEqual([`worker ${String(hostWindow)}`]);
    join(ids.otherProject, "closed");
    expect((await send(ids.otherProject)).isError).toBe(true);
    join(ids.idle, "closed");
    expect(JSON.stringify((await send(ids.idle)).result)).toContain("provider rule");
    expect(sent).toHaveLength(1);
  });

  describe("a call that only another turn could make", () => {
    const lifts = "The person's next message in this thread";
    const reference = `${String(ids.otherProject)}@${String(projectB)}`;
    const calls = [
      ["read", { operation: "read", reference }],
      ["wait", { operation: "wait", reference }],
      ["send", { operation: "send", reference, message: "Carry on." }],
      ["message", { operation: "send", recipients: [reference], message: "Carry on." }],
    ] as const;
    const turn = (extra: HarnessOptions = {}) =>
      harness({
        lifecycle: { sendDirect: async () => ({ result: {}, isError: false }) } as never,
        messaging: { recordRefusedSend: async () => {} } as never,
        callerAccess: () => "auto",
        widerView: true,
        ...extra,
      });

    it.each(calls)("says why and what lifts it: %s", async (_name, call) => {
      const h = turn({ scopeWithheldFrom: (id) => String(id) === String(ids.otherProject) });
      const answer = await h.call(call);
      expect(answer.isError).toBe(true);
      const said = JSON.stringify(answer.result);
      expect(said).toContain(lifts);
      expect(said).toContain("A Project that is closed to this coordinator stays closed after it.");
      expect(said.replace(reference, "")).not.toContain(String(projectB));
      expect(said).not.toContain(h.threads.get(String(ids.otherProject))!.title);
    });

    it.each(calls)("says no such thing of any other thread: %s", async (_name, call) => {
      const answer = await turn({ scopeWithheldFrom: () => false }).call(call);
      expect(answer.isError).toBe(true);
      expect(JSON.stringify(answer.result)).not.toContain(lifts);
    });

    it("promises nothing to a thread another computer's agent started", async () => {
      const h = turn({
        scopeWithheldFrom: () => true,
        memberStart: (id) =>
          id === String(ids.caller) ? { memberId: memberX, fenced: true } : undefined,
        memberActs: () => "auto",
      });
      expect(JSON.stringify((await h.call(calls[0][1])).result)).not.toContain(lifts);
    });
  });

  it("holds a thread another computer's agent started here to the threads that agent's computer started at or below its grant now, and starts none", async () => {
    const steered: string[] = [];
    let grant: FolderThreadAccess | undefined = "auto";
    const h = harness({
      lifecycle: {
        sendDirect: async (call: { readonly reference: string }) => {
          steered.push(call.reference);
          return { result: { status: "sent" }, isError: false };
        },
      } as never,
      callerAccess: () => "auto",
      // The caller and the working thread were started by member X's agent;
      // the idle thread is the person's own.
      memberStart: (threadId) =>
        threadId === String(ids.caller) || threadId === String(ids.working)
          ? { memberId: memberX, fenced: true }
          : undefined,
      memberActs: () => grant,
      threadLevel: () => "auto",
    });

    const own = await h.call({
      operation: "send",
      reference: String(ids.working),
      message: "Carry on.",
    });
    expect(own.isError).toBe(false);
    expect(steered).toEqual([String(ids.working)]);

    const persons = await h.call({
      operation: "send",
      reference: String(ids.idle),
      message: "Carry on.",
    });
    expect(persons.isError).toBe(true);
    expect(JSON.stringify(persons.result)).toContain(SIBLING_THREAD_UNACTIONABLE);
    expect(steered).toHaveLength(1);

    const launched = await h.call({ operation: "launch", title: "More help" });
    expect(launched.isError).toBe(true);
    expect(JSON.stringify(launched.result)).toContain("no threads here");

    // A grant lowered below the target's level holds it as well: a held
    // thread's send never reaches a thread running above the grant now.
    grant = "ask-first";
    const lowered = await h.call({
      operation: "send",
      reference: String(ids.working),
      message: "Carry on.",
    });
    expect(lowered.isError).toBe(true);
    expect(JSON.stringify(lowered.result)).toContain(SIBLING_THREAD_UNACTIONABLE);
    expect(steered).toHaveLength(1);

    // Turning that computer's grant off holds the threads it started too.
    grant = undefined;
    const revoked = await h.call({
      operation: "send",
      reference: String(ids.working),
      message: "Carry on.",
    });
    expect(revoked.isError).toBe(true);
    expect(steered).toHaveLength(1);
  });

  it("reads provider capabilities locally and across a linked computer with search filtering without tainting the caller", async () => {
    const auroraId = "60000000-0000-4000-8000-000000000044";
    const remoteQueries: Array<{
      readonly memberId: string;
      readonly projectId?: string;
      readonly search?: string;
    }> = [];
    const h = harness({
      readCapabilities: ({ search }) => ({
        targets:
          search !== undefined && !"claude aurora".includes(search.toLowerCase())
            ? []
            : [
                {
                  providerInstanceId: auroraId,
                  displayName: "Claude Aurora",
                  driverKind: "claude",
                  modelIds: ["claude-opus-5-5"],
                  reasoningByModel: { "claude-opus-5-5": ["low", "medium", "high"] },
                  models: [
                    {
                      id: "claude-opus-5-5",
                      label: "Claude Opus 5.5",
                      options: [
                        {
                          id: "effort",
                          label: "Effort",
                          kind: "selection",
                          values: ["low", "medium", "high"],
                        },
                      ],
                    },
                  ],
                },
              ],
        unavailableTargets: [
          {
            providerInstanceId: "60000000-0000-4000-8000-000000000045",
            displayName: "Claude Archive",
            driverKind: "claude",
            reason: "disabled",
            message: "Disabled in Settings → Providers.",
          },
        ],
      }),
      remote: {
        members: () => [
          {
            memberId: memberX as never,
            name: "macmini-devbox",
          },
        ],
        captureLink: () => () => true,
        reachable: async () => true,
        grant: async () => ({
          status: "granted",
          response: {
            threadActions: { projects: "all", level: "auto" },
            workerProjects: {
              platform: "darwin",
              load: "light",
              projects: [{ projectId: projectB, name: "Octant Remote", mode: "code" }],
            },
          },
        }),
        list: async () => ({ status: "refused", kind: "unreachable" }),
        read: async () => ({ status: "refused", kind: "unavailable" }),
        state: async () => ({ status: "refused", kind: "unavailable" }),
        act: async () => ({ status: "refused", kind: "unreachable" }),
        capabilities: async (memberId, input) => {
          remoteQueries.push({
            memberId: String(memberId),
            ...(input?.projectId === undefined ? {} : { projectId: String(input.projectId) }),
            ...(input?.search === undefined ? {} : { search: input.search }),
          });
          return {
            status: "capabilities",
            response: {
              platform: "darwin",
              load: "light",
              ceiling: "auto",
              projects: [{ projectId: projectB, name: "Octant Remote", mode: "code" }],
              targets: [
                {
                  providerInstanceId: "60000000-0000-4000-8000-000000000099",
                  displayName: "Antigravity Studio",
                  driverKind: "antigravity",
                  modelIds: ["claude-opus-5-5"],
                  reasoningByModel: { "claude-opus-5-5": ["low", "high"] },
                  models: [
                    {
                      id: "claude-opus-5-5",
                      label: "Claude Opus 5.5",
                      options: [
                        {
                          id: "thought_level",
                          label: "Thought level",
                          kind: "selection",
                          values: ["low", "high"],
                        },
                      ],
                    },
                  ],
                },
              ],
              unavailableTargets: [],
            },
          };
        },
      },
    });

    const local = await h.call({ operation: "capabilities", search: "aurora" });
    expect(local.isError).toBe(false);
    expect(local.result).toMatchObject({
      status: "capabilities",
      targets: [{ displayName: "Claude Aurora" }],
      members: [{ memberId: memberX, name: "macmini-devbox" }],
    });
    expect(h.marks()).toHaveLength(0);

    const remote = await h.call({
      operation: "capabilities",
      member: memberX,
      projectId: String(projectB),
      search: "opus",
    });
    expect(remote.isError).toBe(false);
    expect(remote.result).toMatchObject({
      status: "capabilities",
      member: memberX,
      targets: [{ displayName: "Antigravity Studio" }],
    });
    expect(remoteQueries).toEqual([
      { memberId: memberX, projectId: String(projectB), search: "opus" },
    ]);
    expect(h.marks()).toHaveLength(0);
  });
});
