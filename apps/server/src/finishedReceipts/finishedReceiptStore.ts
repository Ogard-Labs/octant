import {
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventActor,
  EventId,
  FinishedReceiptRecorded,
  MAX_FINISHED_RECEIPTS_PER_THREAD,
  THREAD_FINISHED_RECEIPT_AGGREGATE_TYPE,
  THREAD_FINISHED_RECEIPT_EVENT_NAMES,
  TOOL_EFFECT_AGGREGATE_TYPE,
  TOOL_EFFECT_EVENT_NAMES,
  decodeFinishedReceiptRecorded,
  decodeProject,
  type BoundProject,
  type EventEnvelope,
  type ThreadBoardFinishedMark,
  type ThreadFinishedReceipt,
} from "@octant/contracts";
import {
  finishedBoardMarkFromReceipts,
  projectThreadFinishedReceipts,
  type FinishedReceiptFileChangeSignal,
  type SequencedFinishedReceipt,
} from "@octant/domain/finished-receipt-policy";
import { Schema } from "effect";
import { approvedWorkingFolderChoices, approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import { replayAggregateTypesInOrder } from "../persistence/journalHydration";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);

const CODE_MUTATING_GIT_ACTIONS = new Set<string>([
  "reverse-hunks",
  "discard",
  "commit",
  "revert",
  "restore-checkpoint",
  "merge-run",
]);

const FILE_WRITE_TOOL_NAMES = new Set<string>([
  "edit",
  "write",
  "Edit",
  "Write",
  "NotebookEdit",
  "apply_patch",
]);

type JournalPort = Pick<Journal, "append" | "replayAggregateType">;

export function registerFinishedReceiptEvents(registry: EventRegistry): EventRegistry {
  return registry.register(
    THREAD_FINISHED_RECEIPT_EVENT_NAMES.recorded,
    1,
    FinishedReceiptRecorded,
  );
}

interface WorkFolderScope {
  readonly projectId: string;
  /** Approved working folder id when targeting an explicit folder; omitted for the Project's main folder. */
  readonly workingFolderId?: string | undefined;
  /** Normalized relative path inside the folder root (`"."` for the root itself). */
  readonly workingDirectory: string;
  /** Canonical root path captured when the Project binding was active at this event's journal sequence. */
  readonly resolvedRoot?: string | undefined;
}

interface ProjectFolderRegistry {
  mainRoot: string;
  /** Maps every observed approved workingFolderId (including historical binding revisions) to its canonical root. */
  readonly rootsByFolderId: Map<string, string>;
}

interface ThreadReceiptRecord {
  readonly receipts: SequencedFinishedReceipt[];
  readonly receiptIds: Set<string>;
  readonly fileChanges: FinishedReceiptFileChangeSignal[];
  workFolder?: WorkFolderScope | undefined;
  version: number;
}

interface PendingWriteCall {
  readonly threadId: string;
}

/**
 * Journal-backed store of host-built finished receipts across Work and Code
 * threads. Ordering and staleness come strictly from journal event sequence
 * numbers: both startup replay and live journal commits feed the exact same
 * event classifier and domain policy.
 */
export class ThreadFinishedReceiptStore {
  readonly #journal: JournalPort;
  readonly #uuid: () => string;
  readonly #actor: typeof EventActor.Type;
  readonly #clock: () => string;
  readonly #threads = new Map<string, ThreadReceiptRecord>();
  /** Project main and extra folder roots folded in journal order so replay matches the binding active at each event. */
  readonly #projectFolders = new Map<string, ProjectFolderRegistry>();
  /** Current Work folder scope per Work thread id, populated from work-thread and work-turn journal events. */
  readonly #workThreadFolders = new Map<string, WorkFolderScope>();
  /** Work thread ids that currently hold at least one recorded finished receipt. */
  readonly #workThreadsWithReceipts = new Set<string>();
  /** Retained folder scope per Work artifact id from created/revised/in-app-exported frames so deletes and exports stay folder-accurate. */
  readonly #workArtifactFolders = new Map<string, WorkFolderScope>();
  /** In-flight file-writing tool calls keyed by `${threadId}:${toolCallId}` until settled. */
  readonly #pendingWriteCalls = new Map<string, PendingWriteCall>();

  constructor(options: {
    readonly journal: JournalPort;
    readonly uuid: () => string;
    readonly actor: typeof EventActor.Type;
    readonly clock: () => string;
  }) {
    this.#journal = options.journal;
    this.#uuid = options.uuid;
    this.#actor = decodeActor(options.actor);
    this.#clock = options.clock;
    this.#hydrate();
  }

  /**
   * Append a newly verified finished receipt to the journal and return its
   * projected state. Only called after every check has passed (no failed items).
   */
  record(input: FinishedReceiptRecorded): ThreadFinishedReceipt {
    const receipt = decodeFinishedReceiptRecorded(input);
    const thread = this.#ensureThread(receipt.threadId);
    const committed = this.#journal.append({
      aggregate: {
        aggregateType: THREAD_FINISHED_RECEIPT_AGGREGATE_TYPE,
        aggregateId: decodeAggregateId(receipt.threadId),
      },
      expectedVersion: decodeAggregateVersion(thread.version),
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName: THREAD_FINISHED_RECEIPT_EVENT_NAMES.recorded,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor: this.#actor,
          occurredAt: this.#clock(),
          payload: receipt,
        },
      ],
    });
    const envelope = committed.events[0];
    if (envelope !== undefined) {
      this.#applyEnvelope(envelope);
    }
    const projected = this.read(receipt.threadId).find(
      (candidate) => String(candidate.receipt.receiptId) === String(receipt.receiptId),
    );
    if (projected !== undefined) return projected;
    return {
      receipt,
      status: "claimed",
      stale: false,
      provenCount: 0,
      claimedCount: 0,
      failedCount: 0,
      unavailableCount: 0,
    };
  }

  /** Apply newly committed journal envelopes live so staleness updates immediately. */
  onCommittedEvents(events: ReadonlyArray<EventEnvelope>): void {
    for (const envelope of events) {
      this.#applyEnvelope(envelope);
    }
  }

  /** Every recorded finished receipt for one thread, oldest first, capped to the contract ceiling. */
  read(threadId: string): ReadonlyArray<ThreadFinishedReceipt> {
    const thread = this.#threads.get(threadId);
    if (thread === undefined || thread.receipts.length === 0) return [];
    const projected = projectThreadFinishedReceipts({
      receipts: thread.receipts,
      fileChanges: thread.fileChanges,
    });
    return projected.length <= MAX_FINISHED_RECEIPTS_PER_THREAD
      ? projected
      : projected.slice(-MAX_FINISHED_RECEIPTS_PER_THREAD);
  }

  /** The newest finished receipt for a thread, whether fresh or stale. */
  latest(threadId: string): ThreadFinishedReceipt | undefined {
    const all = this.read(threadId);
    return all.at(-1);
  }

  /**
   * Compact board mark for a thread card: present only when the latest receipt
   * exists and is still fresh. Disappears automatically when a later file-change
   * journal event marks the receipt stale.
   */
  boardMark(threadId: string): ThreadBoardFinishedMark | undefined {
    return finishedBoardMarkFromReceipts(this.read(threadId));
  }

  #hydrate(): void {
    // Phase 1: replay lightweight project, receipt, and work-thread metadata.
    // When no thread holds a recorded finished receipt, skip replaying the
    // high-volume code-operation, work-turn, and artifact streams altogether.
    for (const envelope of replayAggregateTypesInOrder(this.#journal, [
      "project",
      THREAD_FINISHED_RECEIPT_AGGREGATE_TYPE,
      "work-thread",
    ])) {
      this.#applyEnvelope(envelope);
    }
    if (this.#threads.size === 0) return;

    let minReceiptSequence = Number.POSITIVE_INFINITY;
    for (const thread of this.#threads.values()) {
      for (const entry of thread.receipts) {
        if (entry.sequence < minReceiptSequence) minReceiptSequence = entry.sequence;
      }
    }
    if (!Number.isFinite(minReceiptSequence)) return;

    // Work threads with receipts need work-turn/work-artifact folder history
    // folded in order with projects and receipts so folder-scoped invalidation
    // resolves the exact binding active at each receipt.
    if (this.#workThreadsWithReceipts.size > 0) {
      this.#threads.clear();
      this.#projectFolders.clear();
      this.#workThreadFolders.clear();
      this.#workThreadsWithReceipts.clear();
      this.#workArtifactFolders.clear();
      this.#pendingWriteCalls.clear();
      for (const envelope of replayAggregateTypesInOrder(this.#journal, [
        "project",
        THREAD_FINISHED_RECEIPT_AGGREGATE_TYPE,
        "work-thread",
        "work-turn",
        "work-artifact",
        TOOL_EFFECT_AGGREGATE_TYPE,
      ])) {
        this.#applyEnvelope(envelope);
      }
    } else {
      for (const envelope of replayAggregateTypesInOrder(this.#journal, [
        TOOL_EFFECT_AGGREGATE_TYPE,
      ])) {
        this.#applyEnvelope(envelope);
      }
    }

    // Code file-change events at or before the earliest receipt can never mark
    // any receipt stale and mutate no other store state, so only scan the tail.
    for (const envelope of replayAggregateTypesInOrder(
      this.#journal,
      ["code-operation", "code-file"],
      minReceiptSequence,
    )) {
      this.#applyEnvelope(envelope);
    }
  }

  #ensureThread(threadId: string): ThreadReceiptRecord {
    const existing = this.#threads.get(threadId);
    if (existing !== undefined) return existing;
    const created: ThreadReceiptRecord = {
      receipts: [],
      receiptIds: new Set<string>(),
      fileChanges: [],
      version: 0,
    };
    this.#threads.set(threadId, created);
    return created;
  }

  #recordFileChange(threadId: string, signal: FinishedReceiptFileChangeSignal): void {
    const thread = this.#threads.get(threadId);
    if (thread === undefined || thread.receipts.length === 0) return;
    thread.fileChanges.push(signal);
  }

  #applyProjectSnapshot(project: BoundProject): void {
    const projectId = String(project.id);
    const existing = this.#projectFolders.get(projectId);
    const entry: ProjectFolderRegistry = existing ?? {
      mainRoot: project.binding.canonicalRoot,
      rootsByFolderId: new Map<string, string>(),
    };
    entry.mainRoot = project.binding.canonicalRoot;
    try {
      for (const choice of approvedWorkingFolderChoices(project)) {
        const root = approvedWorkingFolderRoot(project, choice.id);
        if (root !== undefined) {
          entry.rootsByFolderId.set(String(choice.id), root);
        }
      }
    } catch {
      // Ignore malformed historical binding history; mainRoot is still updated.
    }
    this.#projectFolders.set(projectId, entry);
  }

  #resolveRootFor(projectId: string, workingFolderId: string | undefined): string | undefined {
    const registry = this.#projectFolders.get(projectId);
    if (registry === undefined) return undefined;
    if (workingFolderId === undefined) return registry.mainRoot;
    return registry.rootsByFolderId.get(workingFolderId);
  }

  #folderIdentity(scope: WorkFolderScope): string {
    const resolvedRoot =
      scope.resolvedRoot ?? this.#resolveRootFor(scope.projectId, scope.workingFolderId);
    if (resolvedRoot !== undefined) return `root:${resolvedRoot}`;
    return scope.workingFolderId === undefined ? "main" : `id:${scope.workingFolderId}`;
  }

  #workFoldersOverlap(a: WorkFolderScope, b: WorkFolderScope): boolean {
    if (a.projectId !== b.projectId) return false;
    if (this.#folderIdentity(a) !== this.#folderIdentity(b)) return false;
    return workingDirectoriesOverlap(a.workingDirectory, b.workingDirectory);
  }

  /**
   * Record a Work file change on the writing thread (preserving same-turn
   * exclusion when `turnId` is supplied) and also invalidate sibling Work
   * threads whose receipts share an overlapping Project working folder.
   */
  #recordWorkFolderFileChange(
    writerThreadId: string,
    signal: FinishedReceiptFileChangeSignal,
  ): void {
    this.#recordFileChange(writerThreadId, signal);
    const writerScope =
      this.#workThreadFolders.get(writerThreadId) ?? this.#threads.get(writerThreadId)?.workFolder;
    if (writerScope === undefined) return;
    for (const siblingThreadId of this.#workThreadsWithReceipts) {
      if (siblingThreadId === writerThreadId) continue;
      const siblingScope =
        this.#threads.get(siblingThreadId)?.workFolder ??
        this.#workThreadFolders.get(siblingThreadId);
      if (siblingScope !== undefined && this.#workFoldersOverlap(writerScope, siblingScope)) {
        this.#recordFileChange(siblingThreadId, { sequence: signal.sequence });
      }
    }
  }

  #applyEnvelope(envelope: EventEnvelope): void {
    if (envelope.aggregateType === "project" && envelope.eventVersion === 1) {
      const project = extractBoundProject(envelope.payload);
      if (project !== undefined) {
        this.#applyProjectSnapshot(project);
      }
      return;
    }

    if (
      envelope.aggregateType === THREAD_FINISHED_RECEIPT_AGGREGATE_TYPE &&
      envelope.eventName === THREAD_FINISHED_RECEIPT_EVENT_NAMES.recorded &&
      envelope.eventVersion === 1
    ) {
      let receipt: FinishedReceiptRecorded;
      try {
        receipt = decodeFinishedReceiptRecorded(envelope.payload);
      } catch {
        return;
      }
      const thread = this.#ensureThread(receipt.threadId);
      const idKey = String(receipt.receiptId);
      if (thread.receiptIds.has(idKey)) return;
      thread.receiptIds.add(idKey);
      thread.receipts.push({ sequence: envelope.globalSequence, receipt });
      thread.version = Math.max(thread.version, envelope.aggregateVersion);
      if (receipt.mode === "work") {
        const baseScope = this.#workThreadFolders.get(receipt.threadId) ?? {
          projectId: String(receipt.projectId),
          workingDirectory: ".",
        };
        if (!this.#workThreadFolders.has(receipt.threadId)) {
          this.#workThreadFolders.set(receipt.threadId, baseScope);
        }
        const resolvedRoot = this.#resolveRootFor(baseScope.projectId, baseScope.workingFolderId);
        thread.workFolder = resolvedRoot === undefined ? baseScope : { ...baseScope, resolvedRoot };
        this.#workThreadsWithReceipts.add(receipt.threadId);
      }
      return;
    }

    if (
      envelope.aggregateType === "code-operation" &&
      envelope.eventName === "code.operation-event-recorded@1" &&
      envelope.eventVersion === 1
    ) {
      const classified = classifyCodeOperationEvent(envelope.payload);
      if (classified !== undefined) {
        this.#recordFileChange(classified.threadId, {
          sequence: envelope.globalSequence,
          ...(classified.turnId === undefined ? {} : { turnId: classified.turnId }),
        });
      }
      return;
    }

    if (
      envelope.aggregateType === "code-file" &&
      envelope.eventName === "code.file-reference-updated@1" &&
      envelope.eventVersion === 1
    ) {
      const classified = classifyCodeFileReferenceUpdated(envelope.payload);
      if (classified !== undefined) {
        this.#recordFileChange(classified.threadId, { sequence: envelope.globalSequence });
      }
      return;
    }

    if (
      envelope.aggregateType === "work-thread" &&
      (envelope.eventName === "work.thread-created@1" ||
        envelope.eventName === "work.thread-updated@1") &&
      envelope.eventVersion === 1
    ) {
      const extracted = extractWorkThreadFolder(envelope.payload);
      if (extracted !== undefined) {
        this.#workThreadFolders.set(extracted.threadId, extracted.scope);
      }
      return;
    }

    if (envelope.aggregateType === "work-turn" && envelope.eventVersion === 1) {
      if (envelope.eventName === "work.turn-accepted@1") {
        const extracted = extractWorkTurnAcceptedFolder(envelope.payload);
        if (extracted !== undefined) {
          this.#workThreadFolders.set(extracted.threadId, extracted.scope);
        }
        return;
      }
      if (envelope.eventName === "work.turn-updated@1") {
        const classified = classifyWorkTurnUpdated(envelope.payload);
        if (classified !== undefined) {
          this.#recordWorkFolderFileChange(classified.threadId, {
            sequence: envelope.globalSequence,
            ...(classified.turnId === undefined ? {} : { turnId: classified.turnId }),
          });
        }
        return;
      }
      if (envelope.eventName === "work.thread-rewound@1") {
        const threadId = readStringField(envelope.payload, "threadId");
        if (threadId !== undefined) {
          this.#recordFileChange(threadId, { sequence: envelope.globalSequence });
        }
        return;
      }
      return;
    }

    if (
      envelope.aggregateType === "work-artifact" &&
      envelope.eventName === "work.artifact-mutation-recorded@1" &&
      envelope.eventVersion === 1
    ) {
      const mutation = classifyWorkArtifactMutation(envelope.payload, this.#workArtifactFolders);
      if (mutation !== undefined) {
        for (const threadId of this.#workThreadsWithReceipts) {
          const threadScope =
            this.#threads.get(threadId)?.workFolder ?? this.#workThreadFolders.get(threadId);
          if (threadScope === undefined) continue;
          const matches =
            mutation.kind === "folder"
              ? this.#workFoldersOverlap(mutation.scope, threadScope)
              : threadScope.projectId === mutation.projectId;
          if (matches) {
            this.#recordFileChange(threadId, { sequence: envelope.globalSequence });
          }
        }
      }
      return;
    }

    if (envelope.aggregateType === TOOL_EFFECT_AGGREGATE_TYPE && envelope.eventVersion === 1) {
      if (envelope.eventName === TOOL_EFFECT_EVENT_NAMES.intended) {
        const threadId = readStringField(envelope.payload, "threadId");
        const toolCallId = readStringField(envelope.payload, "toolCallId");
        const toolName = readStringField(envelope.payload, "toolName");
        if (
          threadId !== undefined &&
          toolCallId !== undefined &&
          toolName !== undefined &&
          FILE_WRITE_TOOL_NAMES.has(toolName)
        ) {
          this.#pendingWriteCalls.set(`${threadId}:${toolCallId}`, { threadId });
        }
        return;
      }
      if (envelope.eventName === TOOL_EFFECT_EVENT_NAMES.settled) {
        const threadId = readStringField(envelope.payload, "threadId");
        const toolCallId = readStringField(envelope.payload, "toolCallId");
        const outcome = readStringField(envelope.payload, "outcome");
        if (threadId !== undefined && toolCallId !== undefined) {
          const key = `${threadId}:${toolCallId}`;
          const pending = this.#pendingWriteCalls.get(key);
          this.#pendingWriteCalls.delete(key);
          if (pending !== undefined && outcome === "succeeded") {
            if (this.#workThreadFolders.has(pending.threadId)) {
              this.#recordWorkFolderFileChange(pending.threadId, {
                sequence: envelope.globalSequence,
              });
            } else {
              this.#recordFileChange(pending.threadId, { sequence: envelope.globalSequence });
            }
          }
        }
      }
    }
  }
}

function extractBoundProject(payload: unknown): BoundProject | undefined {
  const frame = asRecord(payload);
  const candidate = frame?.project;
  if (candidate === undefined) return undefined;
  try {
    const decoded = decodeProject(candidate);
    return decoded.type === "chat" ? undefined : decoded;
  } catch {
    return undefined;
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function readStringField(value: unknown, field: string): string | undefined {
  const record = asRecord(value);
  const candidate = record?.[field];
  return typeof candidate === "string" && candidate.length > 0 ? candidate : undefined;
}

function classifyCodeOperationEvent(
  payload: unknown,
): { readonly threadId: string; readonly turnId?: string } | undefined {
  const frame = asRecord(payload);
  if (frame === undefined) return undefined;
  const threadId = readStringField(frame, "threadId");
  const operationId = readStringField(frame, "operationId");
  const event = asRecord(frame.event);
  if (threadId === undefined || event === undefined) return undefined;
  const kind = event.kind;
  if (kind === "file-change" || kind === "diff") {
    return { threadId };
  }
  if (kind === "conversation-turn-changed-files") {
    const changed = asRecord(event.changedFiles);
    const total = typeof changed?.total === "number" ? changed.total : 0;
    const truncated = changed?.truncated === true;
    if (total > 0 || truncated) {
      return operationId === undefined ? { threadId } : { threadId, turnId: operationId };
    }
    return undefined;
  }
  if (kind === "operation-result") {
    const result = asRecord(event.result);
    if (result === undefined) return undefined;
    if (
      result.kind === "git-mutation-state" &&
      result.state === "completed" &&
      typeof result.mutation === "string" &&
      CODE_MUTATING_GIT_ACTIONS.has(result.mutation)
    ) {
      return { threadId };
    }
    if (result.kind === "thread-rewound" && result.files === "restored") {
      return { threadId };
    }
  }
  return undefined;
}

/**
 * Classify `code.file-reference-updated@1` journal events from `CodeService.saveFile`.
 * Only terminal `state === "completed"` means bytes landed in the checkout;
 * `"saving"`, `"available"`, `"read-only"`, `"conflict"`, `"failed"`,
 * `"interrupted"`, `"deleted"`, and `"rescan-required"` do not mark a receipt stale.
 */
function classifyCodeFileReferenceUpdated(
  payload: unknown,
): { readonly threadId: string } | undefined {
  const frame = asRecord(payload);
  if (frame === undefined || frame.kind !== "file-reference-updated") return undefined;
  const file = asRecord(frame.file);
  if (file === undefined || file.state !== "completed") return undefined;
  const threadId = readStringField(file, "threadId");
  return threadId === undefined ? undefined : { threadId };
}

function normalizeWorkingDirectory(value: string | undefined): string {
  if (value === undefined) return ".";
  const trimmed = value.replace(/^\.\/+/, "").replace(/\/+$/, "");
  return trimmed.length === 0 ? "." : trimmed;
}

function workingDirectoriesOverlap(a: string, b: string): boolean {
  if (a === "." || b === ".") return true;
  if (a === b) return true;
  return a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

function extractWorkThreadFolder(
  payload: unknown,
): { readonly threadId: string; readonly scope: WorkFolderScope } | undefined {
  const frame = asRecord(payload);
  const thread = asRecord(frame?.thread);
  if (thread === undefined) return undefined;
  const threadId = readStringField(thread, "id");
  const projectId = readStringField(thread, "projectId");
  if (threadId === undefined || projectId === undefined) return undefined;
  const workingFolderId = readStringField(thread, "workingFolderId");
  const workingDirectory = normalizeWorkingDirectory(readStringField(thread, "workingDirectory"));
  return {
    threadId,
    scope: {
      projectId,
      ...(workingFolderId === undefined ? {} : { workingFolderId }),
      workingDirectory,
    },
  };
}

function extractWorkTurnAcceptedFolder(
  payload: unknown,
): { readonly threadId: string; readonly scope: WorkFolderScope } | undefined {
  const frame = asRecord(payload);
  if (frame === undefined) return undefined;
  const threadId = readStringField(frame, "threadId");
  const authority = asRecord(frame.authority);
  const projectId = readStringField(authority, "projectId") ?? readStringField(frame, "projectId");
  if (threadId === undefined || projectId === undefined) return undefined;
  const workingFolderId = readStringField(authority, "workingFolderId");
  const workingDirectory = normalizeWorkingDirectory(
    readStringField(authority, "workingDirectory"),
  );
  return {
    threadId,
    scope: {
      projectId,
      ...(workingFolderId === undefined ? {} : { workingFolderId }),
      workingDirectory,
    },
  };
}

type ClassifiedWorkArtifactMutation =
  | { readonly kind: "folder"; readonly scope: WorkFolderScope }
  | { readonly kind: "project-wide"; readonly projectId: string };

/**
 * Resolve the affected Work folder scope for `work.artifact-mutation-recorded@1`.
 * `created` and `revised` outcomes carry `outcome.artifact` and populate
 * `artifactFolders`; `exported` and `deleted` outcomes omit `outcome.artifact`
 * and reuse the retained artifact folder (also propagating it to in-app
 * exported versions). If a mutation arrives without any known folder identity,
 * fall back conservatively to `project-wide` invalidation so extra-folder
 * receipts are never silently left fresh.
 */
function classifyWorkArtifactMutation(
  payload: unknown,
  artifactFolders: Map<string, WorkFolderScope>,
): ClassifiedWorkArtifactMutation | undefined {
  const frame = asRecord(payload);
  if (frame === undefined) return undefined;
  const outcome = asRecord(frame.outcome);
  const outcomeKind = outcome?.kind;

  if (outcomeKind === "created" || outcomeKind === "revised") {
    const artifact = asRecord(outcome?.artifact);
    const projectId = readStringField(artifact, "projectId") ?? readStringField(frame, "projectId");
    if (projectId === undefined) return undefined;
    const workingFolderId = readStringField(artifact, "workingFolderId");
    const workingDirectory = normalizeWorkingDirectory(readStringField(artifact, "directory"));
    const scope: WorkFolderScope = {
      projectId,
      ...(workingFolderId === undefined ? {} : { workingFolderId }),
      workingDirectory,
    };
    const artifactId = readStringField(artifact, "artifactId");
    if (artifactId !== undefined) {
      artifactFolders.set(artifactId, scope);
    }
    return { kind: "folder", scope };
  }

  if (outcomeKind === "exported") {
    const handoff = asRecord(outcome?.handoff);
    const projectId =
      readStringField(frame, "projectId") ??
      readStringField(asRecord(handoff?.producedVersion), "projectId");
    const sourceArtifactId = readStringField(handoff, "artifactId");
    const known =
      sourceArtifactId === undefined ? undefined : artifactFolders.get(sourceArtifactId);
    if (known !== undefined) {
      const producedArtifactId = readStringField(asRecord(handoff?.producedVersion), "artifactId");
      if (producedArtifactId !== undefined) {
        artifactFolders.set(producedArtifactId, known);
      }
      return { kind: "folder", scope: known };
    }
    return projectId === undefined ? undefined : { kind: "project-wide", projectId };
  }

  if (outcomeKind === "deleted") {
    const projectId = readStringField(outcome, "projectId") ?? readStringField(frame, "projectId");
    const artifactId = readStringField(outcome, "artifactId");
    const known = artifactId === undefined ? undefined : artifactFolders.get(artifactId);
    if (known !== undefined) {
      return { kind: "folder", scope: known };
    }
    return projectId === undefined ? undefined : { kind: "project-wide", projectId };
  }

  const projectId = readStringField(frame, "projectId");
  return projectId === undefined ? undefined : { kind: "project-wide", projectId };
}

function classifyWorkTurnUpdated(
  payload: unknown,
): { readonly threadId: string; readonly turnId?: string } | undefined {
  const updated = asRecord(payload);
  if (updated === undefined) return undefined;
  const threadId = readStringField(updated, "threadId");
  const turnId = readStringField(updated, "turnId");
  const wroteFiles = asRecord(updated.wroteFiles);
  if (threadId === undefined || wroteFiles === undefined) return undefined;
  const paths = Array.isArray(wroteFiles.paths) ? wroteFiles.paths : [];
  const truncated = wroteFiles.truncated === true;
  if (paths.length === 0 && !truncated) return undefined;
  return turnId === undefined ? { threadId } : { threadId, turnId };
}
