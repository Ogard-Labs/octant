import { THREAD_ROUTE, THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import {
  type ThreadRoute,
  decodeCodeOperationId,
  decodeThreadId,
  type ThreadId,
  decodeEventActor,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeProviderSessionId,
  type CodeOperationId,
} from "@octant/contracts";
import { CodeEvidenceStore } from "../checkout/codeEvidenceStore";
import { CodeOperationEventStore } from "../checkout/codeOperationEventStore";
import { writeFolderlessContent } from "../persistence/folderlessThreadProjection";
import type { PersistenceService } from "../persistence/persistenceService";

/**
 * A deterministic store at the size the performance budgets are written for:
 * 16 Projects, 6,000 threads over Chat, Work and Code, transcripts drawn from
 * the measured distribution (median 41 items, 90th percentile 205, 99th
 * percentile 1,945), and 28 turns still running. Every identifier, time and
 * text comes from a fixed-seed generator, so two runs append the same events
 * and a budget measured on one holds on the next.
 *
 * Full transcripts are seeded only for a stratified sample of threads; every
 * other thread has one turn. The reads under budget grow with thread count,
 * and a sample is enough to give them realistic transcripts to skip.
 */
export interface ScaleFixtureOptions {
  readonly threadsPerMode: number;
  /** Threads per mode that get a full transcript: one at p99, 30% at p90, the rest at the median. */
  readonly sampledPerMode: number;
  readonly projectsPerType: number;
  readonly liveRunsPerMode: number;
}

export const SCALE_FIXTURE: ScaleFixtureOptions = {
  threadsPerMode: 2_000,
  sampledPerMode: 20,
  projectsPerType: 8,
  liveRunsPerMode: 14,
};

export interface ScaleFixtureSummary {
  readonly journalHead: number;
  readonly projects: number;
  readonly threads: Readonly<Record<ThreadRoute, number>>;
  readonly archived: number;
  readonly liveRuns: number;
  readonly firstThreadIds: Readonly<Record<ThreadRoute, string>>;
  /** A live checkout turn: its thread and open operation. */
  readonly liveCode: { readonly threadId: string; readonly operationId: string };
  readonly liveCheckoutTurns: ReadonlyArray<{
    readonly threadId: ThreadId;
    readonly operationId: CodeOperationId;
    readonly cursor: number;
  }>;
  readonly liveFolderThreadIds: ReadonlyArray<ThreadId>;
  /** A checkout thread with a full transcript. */
  readonly sampledCode: { readonly threadId: string; readonly turns: number };
}

const TRANSCRIPT_ITEMS = { p50: 41, p90: 205, p99: 1_945 } as const;
const AGGREGATES_PER_TRANSACTION = 500;
const BASE_TIME = Date.parse("2026-06-01T00:00:00.000Z");

/** Small, fast, and stable across runtimes; the fixture needs no better. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function seedScaleStore(
  persistence: PersistenceService,
  options: ScaleFixtureOptions = SCALE_FIXTURE,
): ScaleFixtureSummary {
  const random = generator(20_261_213);
  const hex = (length: number) =>
    Array.from({ length }, () => Math.floor(random() * 16).toString(16)).join("");
  const uuid = () => `${hex(8)}-${hex(4)}-4${hex(3)}-8${hex(3)}-${hex(12)}`;
  const at = (minute: number) => new Date(BASE_TIME + minute * 60_000).toISOString();
  const actor = decodeEventActor({ kind: "system", actorId: uuid() });
  const providerInstanceId = decodeProviderInstanceId(uuid());
  const modelId = decodeProviderModelId("fixture-model");
  const providerSessionId = decodeProviderSessionId(uuid());
  const bindingRevisionId = uuid();
  const binding = { canonicalRoot: persistence.dataDirectory };

  const append = (
    aggregateType: string,
    aggregateId: string,
    expectedVersion: number,
    eventName: string,
    payload: object,
    occurredAt: string,
  ) =>
    persistence.journal.append({
      aggregate: { aggregateType, aggregateId },
      expectedVersion,
      events: [
        {
          eventId: uuid(),
          eventName,
          eventVersion: 1,
          correlationId: uuid(),
          actor,
          occurredAt,
          payload,
        },
      ],
    });

  const evidence = new CodeEvidenceStore({
    connection: persistence.connection,
    newContentId: uuid,
    clock: () => at(0),
  });
  let codeClock = 0;
  const codeEvents = new CodeOperationEventStore({
    journal: persistence.journal,
    actor,
    clock: () => at(codeClock),
    uuid,
  });

  const folderProjects: Array<string> = [];
  const checkoutProjects: Array<string> = [];
  // A plain-folder Project's threads share the folder's one checkout.
  const repositoryId = `repo_${"a".repeat(64)}`;
  const checkoutByProject = new Map<string, string>();
  persistence.journal.transaction(() => {
    for (const [type, ids] of [
      [THREAD_ROUTE.folder, folderProjects],
      [THREAD_ROUTE.checkout, checkoutProjects],
    ] as const) {
      for (let index = 0; index < options.projectsPerType; index += 1) {
        const projectId = uuid();
        ids.push(projectId);
        append(
          "project",
          projectId,
          0,
          "project.created@1",
          {
            project: {
              id: projectId,
              type,
              name: `Synthetic ${type} project ${index + 1}`,
              lifecycle: "active",
              pinned: false,
              rank: `${index}/1`,
              version: 1,
              createdAt: at(0),
              updatedAt: at(0),
              ...(type === THREAD_ROUTE.checkout
                ? { codeAccessPersistence: "project-default" }
                : {}),
              binding,
              bindingHistory: [
                {
                  revisionId: bindingRevisionId,
                  revision: 1,
                  currentBinding: binding,
                  actor,
                  changedAt: at(0),
                },
              ],
            },
          },
          at(0),
        );
        if (type === THREAD_ROUTE.checkout) {
          const checkoutId = uuid();
          checkoutByProject.set(projectId, checkoutId);
          append(
            "code-checkout",
            checkoutId,
            0,
            "checkout.observed@1",
            {
              kind: "checkout-observed",
              checkout: {
                id: checkoutId,
                repositoryId,
                kind: "plain-folder",
                availability: "available",
                head: { kind: "none" },
                observedAt: at(0),
              },
            },
            at(0),
          );
        }
      }
    }
  });

  // Which threads carry a full transcript, and how long: a stratified sample
  // of the three measured percentiles. The rest have one turn.
  const sampleLengths = (): ReadonlyArray<number> => {
    const sample = options.sampledPerMode;
    const p99 = sample >= 10 ? 1 : 0;
    const p90 = Math.round(sample * 0.3);
    return Array.from({ length: sample }, (_, index) =>
      index < p99
        ? TRANSCRIPT_ITEMS.p99
        : index < p99 + p90
          ? TRANSCRIPT_ITEMS.p90
          : TRANSCRIPT_ITEMS.p50,
    );
  };
  const lengths = sampleLengths();
  const stride = Math.max(1, Math.floor(options.threadsPerMode / Math.max(1, lengths.length)));
  const turnsFor = (index: number): number => {
    if (index % stride !== 0) return 1;
    return lengths[index / stride] ?? 1;
  };
  const isArchived = (index: number) => index % 10 >= 7;
  // Running turns sit on threads a list shows and that have one turn, spread
  // across the thread range.
  const liveIndexes = new Set<number>();
  const interval = Math.max(1, Math.floor(options.threadsPerMode / options.liveRunsPerMode));
  for (let block = 0; block < options.liveRunsPerMode; block += 1) {
    let index = block * interval + 5;
    while (isArchived(index) || index % stride === 0) index += 1;
    liveIndexes.add(index);
  }
  const isLive = (index: number) => liveIndexes.has(index);

  const thread = (index: number, projectId?: string) => ({
    title: `Synthetic thread ${index + 1}`,
    lifecycle: isArchived(index) ? "archived" : "active",
    providerInstanceId,
    modelId,
    version: 1,
    createdAt: at(index),
    updatedAt: at(index + 1),
    ...(projectId === undefined ? {} : { projectId }),
  });
  const text = (kind: string, index: number, turn: number) =>
    `${kind} ${index + 1}, step ${turn + 1}. ${"Compare the recorded result with the expected state and list the outstanding questions. ".repeat(3 + (turn % 5)).trim()}`;

  let archived = 0;
  const liveFolderThreadIds: ThreadId[] = [];
  const liveCheckoutTurns: Array<ScaleFixtureSummary["liveCheckoutTurns"][number]> = [];
  let sampledCode: ScaleFixtureSummary["sampledCode"] | undefined;
  const firstThreadIds: Partial<Record<ThreadRoute, string>> = {};

  // Chat, then Work, then Code, each in transactions of 500 aggregates.
  const inBatches = (count: number, seedOne: (index: number) => void) => {
    for (let start = 0; start < count; start += AGGREGATES_PER_TRANSACTION) {
      persistence.journal.transaction(() => {
        for (
          let index = start;
          index < Math.min(count, start + AGGREGATES_PER_TRANSACTION);
          index += 1
        ) {
          seedOne(index);
        }
      });
    }
  };

  inBatches(options.threadsPerMode, (index) => {
    const id = uuid();
    firstThreadIds[THREAD_ROUTE.text] ??= id;
    if (isArchived(index)) archived += 1;
    append(
      "thread.text",
      id,
      0,
      "thread.created@1",
      {
        kind: "thread-created",
        thread: {
          ...thread(index),
          id,
          researchEnabled: false,
          researchRouting: "automatic",
          personalityInstructions: "Summarize the investigation.",
        },
      },
      at(index),
    );
    for (let turn = 0; turn < turnsFor(index); turn += 1) {
      const body = text("Chat", index, turn);
      const contentId = uuid();
      const content = {
        contentId,
        digest: createHash("sha256").update(body).digest("hex"),
        byteLength: Buffer.byteLength(body),
      };
      persistence.journal.append(
        {
          aggregate: { aggregateType: "thread.text", aggregateId: id },
          expectedVersion: turn + 1,
          events: [
            {
              eventId: uuid(),
              eventName: "thread.text.turn-created@1",
              eventVersion: 1,
              correlationId: uuid(),
              actor,
              occurredAt: at(index + turn),
              payload: {
                kind: "turn-created",
                turn: {
                  id: uuid(),
                  threadId: id,
                  sequence: turn + 1,
                  userMessageRef: content,
                  attachmentIds: [],
                  attempts: [],
                  createdAt: at(index + turn),
                },
              },
            },
          ],
        },
        {
          beforeEvents(connection) {
            writeFolderlessContent(connection, { ...content, body, threadId: id, role: "user" });
          },
        },
      );
    }
  });

  inBatches(options.threadsPerMode, (index) => {
    const id = decodeThreadId(uuid());
    firstThreadIds[THREAD_ROUTE.folder] ??= String(id);
    const projectId = folderProjects[index % folderProjects.length] ?? "";
    if (isArchived(index)) archived += 1;
    append(
      "thread.folder",
      id,
      0,
      "thread.created@1",
      { kind: "thread-created", thread: { ...thread(index, projectId), id, access: "ask-first" } },
      at(index),
    );
    const live = isLive(index);
    if (live) liveFolderThreadIds.push(id);
    for (let turn = 0; turn < turnsFor(index); turn += 1) {
      const requestId = uuid();
      const turnId = uuid();
      append(
        THREAD_PROTOCOL.folderTurn,
        requestId,
        0,
        "thread.folder.turn-accepted@1",
        {
          kind: "turn-accepted",
          requestId,
          threadId: id,
          turnId,
          projectId,
          authority: {
            hostId: "local",
            projectId,
            bindingRevisionId,
            workingDirectory: ".",
            confinementPosture: "project-root-confined",
            providerInstanceId,
            modelId,
          },
          providerSessionId,
          prompt: text("Work prompt", index, turn),
          capabilities: {
            workspace: "project-backed",
            confinement: "project-root-confined",
            shell: "denied",
            git: "denied",
            worktree: "denied",
            pullRequest: "denied",
            code: "denied",
          },
          acceptedAt: at(index + turn),
        },
        at(index + turn),
      );
      if (live && turn === turnsFor(index) - 1) continue;
      append(
        THREAD_PROTOCOL.folderTurn,
        requestId,
        1,
        "thread.folder.turn-updated@1",
        {
          kind: "turn-updated",
          requestId,
          threadId: id,
          turnId,
          status: "completed",
          response: text("Work reply", index, turn),
          updatedAt: at(index + turn),
        },
        at(index + turn),
      );
    }
  });

  inBatches(options.threadsPerMode, (index) => {
    const id = decodeThreadId(uuid());
    firstThreadIds[THREAD_ROUTE.checkout] ??= String(id);
    const projectId = checkoutProjects[index % checkoutProjects.length] ?? "";
    if (isArchived(index)) archived += 1;
    append(
      "thread.checkout",
      id,
      0,
      "thread.created@1",
      {
        kind: "thread-created",
        thread: {
          ...thread(index, projectId),
          id,
          bindingRevisionId,
          checkoutId: checkoutByProject.get(projectId) ?? "",
          repositoryId,
          executionPolicy: "approval-gated",
          permissionPersistence: "current-session",
          deliveryTarget: {
            branchIntent: `feature/synthetic-${index + 1}`,
            remoteName: "origin",
            proposedBaseRepository: "example/project",
            proposedBaseBranch: "main",
            outcomeKind: "opened-pr",
            confirmedAt: at(index),
          },
        },
      },
      at(index),
    );
    const live = isLive(index);
    const turns = turnsFor(index);
    for (let turn = 0; turn < turns; turn += 1) {
      codeClock = index + turn;
      const operation = { threadId: id, operationId: decodeCodeOperationId(uuid()) };
      codeEvents.append({
        ...operation,
        expectedCursor: 0,
        event: {
          kind: "conversation-turn-started",
          providerInstanceId,
          modelId,
          sessionId: providerSessionId,
          prompt: evidence.put(text("Code prompt", index, turn)),
        },
      });
      const reply = codeEvents.append({
        ...operation,
        expectedCursor: 1,
        event: {
          kind: "provider-content",
          channel: "message",
          content: evidence.put(text("Code reply", index, turn)),
        },
      });
      if (live && turn === turns - 1) {
        liveCheckoutTurns.push({ ...operation, cursor: reply.cursor });
        continue;
      }
      codeEvents.append({
        ...operation,
        expectedCursor: 2,
        event: { kind: "operation-state", state: "completed" },
      });
    }
    if (turns > 1 && !isArchived(index)) sampledCode ??= { threadId: String(id), turns };
  });

  const {
    [THREAD_ROUTE.text]: firstText,
    [THREAD_ROUTE.folder]: firstFolder,
    [THREAD_ROUTE.checkout]: firstCheckout,
  } = firstThreadIds;
  const [liveCode] = liveCheckoutTurns;
  if (
    firstText === undefined ||
    firstFolder === undefined ||
    firstCheckout === undefined ||
    liveCode === undefined ||
    sampledCode === undefined
  ) {
    throw new Error("The scale fixture is too small to hold its sampled and live threads.");
  }
  return {
    journalHead: persistence.journal.headSequence(),
    projects: folderProjects.length + checkoutProjects.length,
    threads: {
      [THREAD_ROUTE.text]: options.threadsPerMode,
      [THREAD_ROUTE.folder]: options.threadsPerMode,
      [THREAD_ROUTE.checkout]: options.threadsPerMode,
    },
    archived,
    liveRuns: liveCheckoutTurns.length + liveFolderThreadIds.length,
    liveCheckoutTurns,
    liveFolderThreadIds,
    firstThreadIds: {
      [THREAD_ROUTE.text]: firstText,
      [THREAD_ROUTE.folder]: firstFolder,
      [THREAD_ROUTE.checkout]: firstCheckout,
    },
    liveCode,
    sampledCode,
  };
}
