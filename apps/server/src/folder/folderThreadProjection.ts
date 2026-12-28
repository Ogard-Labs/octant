import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { hasThreadCheckout, hasThreadFolder } from "@octant/domain/thread-policy";
import { listThreadSnapshots, readThreadSnapshot } from "../persistence/threadProjection";
import type { SqliteConnection } from "../persistence/sqlitePort";
import {
  USAGE_RESUME_CANCELLED,
  USAGE_RESUME_SCHEDULED,
  USAGE_RESUME_SETTLED,
  FOLDER_PROJECT_CONVERSATION_AGGREGATE_TYPE,
  FOLDER_PROJECT_CONVERSATION_BOUND_EVENT,
  FolderThreadCreated as FolderThreadCreatedSchema,
  FolderThreadUpdated as FolderThreadUpdatedSchema,
  FolderThreadCompletionConfirmed as FolderThreadCompletionConfirmedSchema,
  decodeUsageResumeCancelled,
  decodeUsageResumeScheduled,
  decodeUsageResumeSettled,
  decodeWorkProjectConversationBound,
  decodeFolderSettingsUpdated,
  type UsageResumeThreadState,
  type FolderProjectConversationBound,
  type FolderSettings,
  type FolderSettingsUpdated,
  type ThreadWithFolderGrant,
  type FolderThreadCompletionConfirmed,
  type FolderThreadCreated,
  type ThreadId,
  type Thread,
  type FolderThreadUpdated,
  type ProjectId,
} from "@octant/contracts";
import { Schema } from "effect";
import { immutableProjection } from "../persistence/immutableProjection";
import { hydrateJournalProjection } from "../persistence/journalHydration";
import type { WorkflowThreadLifecycleFact } from "./workflowService";

const decodeFolderThreadCreated = Schema.decodeUnknownSync(FolderThreadCreatedSchema);
const decodeFolderThreadUpdated = Schema.decodeUnknownSync(FolderThreadUpdatedSchema);
const decodeFolderThreadCompletionConfirmed = Schema.decodeUnknownSync(
  FolderThreadCompletionConfirmedSchema,
);

function folderSnapshot(thread: Thread): ThreadWithFolderGrant {
  if (!hasThreadFolder(thread) || hasThreadCheckout(thread))
    throw new Error("Invalid folder snapshot");
  return thread;
}

/** Adapter for versioned folder operations and workflow reconciliation.
 * A live host always reads the shared, committed projection. Journal-only
 * replays can fold events without an open store. */
export class FolderThreadProjection {
  readonly #connection: SqliteConnection | undefined;
  readonly #replayed = new Map<ThreadId, Thread>();
  readonly #factVersions = new Map<ThreadId, number>();

  constructor(connection?: SqliteConnection) {
    this.#connection = connection;
  }
  #listed: ReadonlyArray<ThreadWithFolderGrant> | undefined;
  readonly #lifecycleFacts: Array<WorkflowThreadLifecycleFact> = [];
  #settings: FolderSettings | undefined;
  readonly #projectConversations = new Map<ProjectId, ThreadId>();

  /** Lasting folder Project conversation id bound to a Project, if any. */
  projectConversationId(projectId: ProjectId): ThreadId | undefined {
    return this.#projectConversations.get(projectId);
  }

  hasProjectConversations(): boolean {
    return this.#projectConversations.size > 0;
  }

  applyProjectConversationBound(binding: FolderProjectConversationBound): void {
    const decoded = decodeWorkProjectConversationBound(binding);
    this.#projectConversations.set(decoded.projectId, decoded.threadId);
  }

  clearProjectConversations(): void {
    this.#projectConversations.clear();
  }

  /** Work's defaults for new threads, as last journaled; undefined until first saved. */
  settings(): FolderSettings | undefined {
    return this.#settings;
  }

  applySettings(event: FolderSettingsUpdated): void {
    const settings = decodeFolderSettingsUpdated(event).settings;
    if (this.#settings !== undefined && settings.version <= this.#settings.version) return;
    this.#settings = settings;
  }

  clearThreads(): void {
    this.#replayed.clear();
    this.#factVersions.clear();
    this.#listed = undefined;
    this.#lifecycleFacts.length = 0;
    this.#usageResumeByThread.clear();
  }

  clearSettings(): void {
    this.#settings = undefined;
  }

  apply(event: FolderThreadCreated | FolderThreadUpdated | FolderThreadCompletionConfirmed): void {
    this.applyDecoded(
      event.kind === "thread-created"
        ? decodeFolderThreadCreated(event)
        : event.kind === "thread-updated"
          ? decodeFolderThreadUpdated(event)
          : decodeFolderThreadCompletionConfirmed(event),
    );
  }

  /**
   * Applies an event its caller has just decoded, as replay does, without
   * decoding it a second time.
   */
  applyDecoded(
    event: FolderThreadCreated | FolderThreadUpdated | FolderThreadCompletionConfirmed,
  ): void {
    const thread = event.thread;
    const existing = this.#factVersions.get(thread.id);
    if (existing !== undefined && thread.version <= existing) return;
    this.#factVersions.set(thread.id, thread.version);
    this.#listed = undefined;
    if (!this.#connection) this.#replayed.set(thread.id, immutableProjection(thread));
    this.#lifecycleFacts.push({
      projectId: thread.projectId,
      relatedThreadId: thread.id,
      label: thread.title,
      lifecycle: event.kind === "thread-completion-confirmed" ? "completed" : thread.lifecycle,
    });
  }

  // Offline replay folds usage-resume events separately from snapshots.
  // Live reads use the durable usage-resume overlay on every route.
  readonly #usageResumeByThread = new Map<string, UsageResumeThreadState>();

  read(threadId: ThreadId): ThreadWithFolderGrant | undefined {
    if (this.#connection) {
      const thread = readThreadSnapshot(this.#connection, threadId, THREAD_ROUTE.folder);
      return thread === undefined ? undefined : folderSnapshot(thread);
    }
    const thread = this.#replayed.get(threadId);
    return thread === undefined ? undefined : this.#withUsageResume(folderSnapshot(thread));
  }

  forget(threadId: ThreadId): void {
    this.#replayed.delete(threadId);
    this.#factVersions.delete(threadId);
    this.#listed = undefined;
    this.#usageResumeByThread.delete(String(threadId));
  }

  hasThreads(): boolean {
    if (this.#connection) return this.list().length > 0;
    for (const thread of this.#replayed.values()) {
      if (thread.lifecycle !== "deleted") return true;
    }
    return false;
  }

  list(): ReadonlyArray<ThreadWithFolderGrant> {
    if (this.#connection)
      return listThreadSnapshots(this.#connection, THREAD_ROUTE.folder).map(folderSnapshot);
    // Live progress and turn events don't change the order of the durable rows.
    // Project visibility and live state are still checked by each reader.
    if (this.#listed !== undefined) return this.#listed;
    this.#listed = Object.freeze(
      [...this.#replayed.values()]
        .map(folderSnapshot)
        .filter((thread) => thread.lifecycle !== "deleted")
        .sort(
          (left, right) => right.updatedAt.localeCompare(left.updatedAt) || compareIds(left, right),
        )
        .map((thread) => this.#withUsageResume(thread)),
    );
    return this.#listed;
  }

  #withUsageResume(thread: ThreadWithFolderGrant): ThreadWithFolderGrant {
    const usageResume = this.#usageResumeByThread.get(String(thread.id));
    if (usageResume === undefined && thread.usageResume === undefined) return thread;
    const { usageResume: _embedded, ...rest } = thread;
    return immutableProjection(usageResume === undefined ? rest : { ...rest, usageResume });
  }

  applyUsageResume(event: { readonly eventName: string; readonly payload: unknown }): void {
    this.#listed = undefined;
    if (this.#connection) return;
    if (event.eventName === USAGE_RESUME_SCHEDULED) {
      const { resume } = decodeUsageResumeScheduled(event.payload);
      this.#usageResumeByThread.set(resume.threadId, { record: resume, status: "scheduled" });
      return;
    }
    if (event.eventName === USAGE_RESUME_CANCELLED) {
      const { resume } = decodeUsageResumeCancelled(event.payload);
      this.#usageResumeByThread.delete(resume.threadId);
      return;
    }
    if (event.eventName === USAGE_RESUME_SETTLED) {
      const settled = decodeUsageResumeSettled(event.payload);
      this.#usageResumeByThread.set(settled.resume.threadId, {
        record: settled.resume,
        status: settled.outcome,
        ...(settled.detail === undefined ? {} : { detail: settled.detail }),
      });
    }
  }

  /**
   * Every applied thread lifecycle fact in journal order. Used by workflow
   * reconciliation to rebuild side-channel transitions that were lost after
   * the authoritative thread append committed.
   */
  listLifecycleFacts(): ReadonlyArray<WorkflowThreadLifecycleFact> {
    return [...this.#lifecycleFacts];
  }

  listByProject(projectId: ProjectId): ReadonlyArray<ThreadWithFolderGrant> {
    return this.list().filter((thread) => String(thread.projectId) === String(projectId));
  }
}

export function hydrateFolderThreadProjectionFromJournal(input: {
  readonly replay: (cursor: {
    afterSequence: number;
    limit: number;
    aggregateType?: string;
  }) => ReadonlyArray<{
    readonly globalSequence: number;
    readonly aggregateType?: string;
    readonly eventName: string;
    readonly eventVersion: number;
    readonly payload: unknown;
  }>;
  readonly projection: FolderThreadProjection;
  readonly maxScan?: number;
}): "ok" | "snapshot-required" {
  input.projection.clearThreads();
  try {
    const status = hydrateJournalProjection({
      replay: input.replay,
      aggregateType: "thread.folder",
      ...(input.maxScan === undefined ? {} : { maxScan: input.maxScan }),
      apply: (envelope) => {
        if (
          (envelope.aggregateType !== undefined && envelope.aggregateType !== "thread.folder") ||
          envelope.eventVersion !== 1
        ) {
          return;
        }
        if (
          envelope.eventName === USAGE_RESUME_SCHEDULED ||
          envelope.eventName === USAGE_RESUME_CANCELLED ||
          envelope.eventName === USAGE_RESUME_SETTLED
        ) {
          input.projection.applyUsageResume({
            eventName: envelope.eventName,
            payload: envelope.payload,
          });
          return;
        }
        if (
          envelope.eventName !== "thread.created@1" &&
          envelope.eventName !== "thread.updated@1" &&
          envelope.eventName !== "thread.completion-confirmed@1"
        ) {
          return;
        }
        input.projection.applyDecoded(
          envelope.eventName === "thread.created@1"
            ? decodeFolderThreadCreated(envelope.payload)
            : envelope.eventName === "thread.updated@1"
              ? decodeFolderThreadUpdated(envelope.payload)
              : decodeFolderThreadCompletionConfirmed(envelope.payload),
        );
      },
    });
    if (status !== "ok") {
      input.projection.clearThreads();
      return status;
    }
    return "ok";
  } catch (error) {
    input.projection.clearThreads();
    throw error;
  }
}

/** Rebuilds Work's defaults from their own journal aggregate. */
export function hydrateFolderSettingsFromJournal(input: {
  readonly replay: Parameters<typeof hydrateFolderThreadProjectionFromJournal>[0]["replay"];
  readonly projection: FolderThreadProjection;
  readonly maxScan?: number;
}): "ok" | "snapshot-required" {
  input.projection.clearSettings();
  try {
    const status = hydrateJournalProjection({
      replay: input.replay,
      aggregateType: "folder-settings",
      ...(input.maxScan === undefined ? {} : { maxScan: input.maxScan }),
      apply: (envelope) => {
        if (
          (envelope.aggregateType !== undefined && envelope.aggregateType !== "folder-settings") ||
          envelope.eventVersion !== 1 ||
          envelope.eventName !== "folder.settings-updated@1"
        ) {
          return;
        }
        input.projection.applySettings(decodeFolderSettingsUpdated(envelope.payload));
      },
    });
    if (status !== "ok") {
      input.projection.clearSettings();
      return status;
    }
    return "ok";
  } catch (error) {
    input.projection.clearSettings();
    throw error;
  }
}

/** Rebuilds folder Project lasting conversation bindings from their own journal aggregate. */
export function hydrateFolderProjectConversationsFromJournal(input: {
  readonly replay: Parameters<typeof hydrateFolderThreadProjectionFromJournal>[0]["replay"];
  readonly projection: FolderThreadProjection;
  readonly maxScan?: number;
}): "ok" | "snapshot-required" {
  input.projection.clearProjectConversations();
  try {
    const status = hydrateJournalProjection({
      replay: input.replay,
      aggregateType: FOLDER_PROJECT_CONVERSATION_AGGREGATE_TYPE,
      ...(input.maxScan === undefined ? {} : { maxScan: input.maxScan }),
      apply: (envelope) => {
        if (
          (envelope.aggregateType !== undefined &&
            envelope.aggregateType !== FOLDER_PROJECT_CONVERSATION_AGGREGATE_TYPE) ||
          envelope.eventVersion !== 1 ||
          envelope.eventName !== FOLDER_PROJECT_CONVERSATION_BOUND_EVENT
        ) {
          return;
        }
        input.projection.applyProjectConversationBound(
          decodeWorkProjectConversationBound(envelope.payload),
        );
      },
    });
    if (status !== "ok") {
      input.projection.clearProjectConversations();
      return status;
    }
    return "ok";
  } catch (error) {
    input.projection.clearProjectConversations();
    throw error;
  }
}

function compareIds(left: ThreadWithFolderGrant, right: ThreadWithFolderGrant): number {
  return String(left.id).localeCompare(String(right.id));
}
