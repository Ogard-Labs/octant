import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  ActorId,
  CorrelationId,
  EventId,
  LOCAL_HOST_ID,
  THREAD_RETENTION_EVENT_NAMES,
  UtcTimestamp,
  decodeProjectId,
  type EventActor,
  type ThreadRoute,
  type ProjectId,
  type PurgeThreadsOutcome,
  type PurgeThreadsRequest,
  type SetThreadRetentionOutcome,
  type SetThreadRetentionRequest,
  type ThreadRetentionState,
  type ThreadPurgeKeptFile,
  type ThreadRetentionThreadId,
  THREAD_PURGE_KEPT_FILES_LISTED,
} from "@octant/contracts";
import {
  decidePurgeThreads,
  decideSetRetentionWindow,
  selectThreadsForPurge,
  THREAD_PURGE_DELETED_SCOPES,
  THREAD_PURGE_RETAINED_SCOPES,
  THREAD_PURGE_DELINKED_SCOPES,
  type PrincipalKind,
  type ThreadRetentionSubject,
} from "@octant/domain";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { Schema } from "effect";
import { readProject } from "./persistence/projectProjection";
import { readThreadWithCheckout } from "./persistence/checkoutThreadProjection";
import { readAggregateVersion } from "./persistence/folderlessThreadProjection";
import type { Journal } from "./persistence/journal";
import type { SqliteConnection } from "./persistence/sqlitePort";
import { threadIdHeldByAnotherRoute } from "./persistence/threadIdentity";
import {
  mirroredFilesStillThere,
  type MirrorFileCandidate,
} from "./persistence/threadArtifactPurge";
import {
  erasePurgedProjectData,
  erasePurgedThread,
  type AggregateKey,
  listProjectCanvasIds,
  listProjectedThreadSubjects,
  retainedThreadExists,
  listThreadFileAnchors,
} from "./persistence/threadPurge";
import {
  readThreadPurgeTombstone,
  readThreadRetentionState,
  THREAD_RETENTION_AGGREGATE,
  THREAD_RETENTION_AGGREGATE_ID,
} from "./persistence/threadRetentionProjection";

const LOCAL_ACTOR_ID = "00000000-0000-4000-8000-000000000001";
const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

interface ProjectErase {
  readonly deleted: ReadonlyArray<"project-memory" | "project-canvases">;
  readonly notDeleted: ReadonlyArray<MirrorFileCandidate>;
}

/** What a workflow quiesce holds quiet until the purge ends it. */
export type ThreadRetentionWorkflowScope =
  | { readonly kind: "thread"; readonly threadId: string }
  | { readonly kind: "project"; readonly projectId: string };

/**
 * A purge that stopped after it had erased some threads. The threads before
 * it are gone; the rest, and a Project's own records, are not. A retry takes
 * a fresh selection and finishes them.
 */
export class ThreadPurgeStopped extends Error {
  readonly erasedThreads: number;
  readonly projectRecordsLeft: boolean;

  constructor(cause: unknown, erasedThreads: number, projectRecordsLeft: boolean) {
    const reason = cause instanceof Error ? cause.message : "The purge stopped before it finished.";
    super(
      `${reason} It erased ${erasedThreads} ${erasedThreads === 1 ? "thread" : "threads"} first${
        projectRecordsLeft ? "; the Project's own records are not erased yet" : ""
      }. Run the purge again to finish.`,
    );
    this.name = "ThreadPurgeStopped";
    this.erasedThreads = erasedThreads;
    this.projectRecordsLeft = projectRecordsLeft;
  }
}

export interface ThreadRetentionServiceOptions {
  readonly connection: SqliteConnection;
  readonly journal: Journal;
  readonly clock: () => string;
  readonly uuid: () => string;
  /** Navigator can bind its private conversation after the host starts. */
  readonly navigatorThreadId?: () => string | undefined;
  readonly forgetFolderThread?: (threadId: string) => void;
  /** Drops erased Canvases from the live projection so reads stop serving them at once. */
  readonly forgetCanvases?: (canvasIds: ReadonlyArray<string>) => void;
  /**
   * Removes the files an erased Project's Canvases mirrored, while their
   * receipts still exist, and returns the files it did not delete.
   */
  readonly purgeCanvasFiles?: (
    canvasIds: ReadonlyArray<string>,
  ) => Promise<ReadonlyArray<MirrorFileCandidate> | void> | void;
  /** Drops what live services hold for an erased Project's data, such as its egress rules. */
  readonly forgetProjectData?: (projectId: string) => void;
  /**
   * Removes a thread's files and side stores, and returns the mirrored files
   * it did not delete. It runs `beforeRemoval` once it may remove anything,
   * before it does; a throw there stops the purge with the thread whole.
   */
  readonly purgeThreadArtifacts?: (input: {
    readonly mode: ThreadRoute;
    readonly threadId: ThreadRetentionThreadId;
    readonly beforeRemoval: () => Promise<void>;
  }) => Promise<ReadonlyArray<MirrorFileCandidate> | void> | void;
  /**
   * Makes workflow runs in the scope quiet before anything is removed, and
   * holds new ones back until `end`. A throw stops the purge, nothing erased.
   */
  readonly quiesceWorkflows?: (
    scope: ThreadRetentionWorkflowScope,
  ) => Promise<{ readonly end: () => void }>;
  /** Drops erased journal aggregates from live projections that hold them in memory. */
  readonly forgetErasedAggregates?: (aggregates: ReadonlyArray<AggregateKey>) => void;
  /**
   * Drops presentation choices kept for erased threads outside their own
   * records, such as a thread's own Reply detail level in shell settings, so
   * nothing about a thread that no longer exists stays behind.
   */
  readonly forgetThreadPresentation?: (
    threads: ReadonlyArray<{
      readonly mode: ThreadRoute;
      readonly threadId: ThreadRetentionThreadId;
    }>,
  ) => void;
}

export class ThreadRetentionService {
  readonly #connection: SqliteConnection;
  readonly #journal: Journal;
  readonly #clock: () => string;
  readonly #uuid: () => string;
  readonly #navigatorThreadId: ThreadRetentionServiceOptions["navigatorThreadId"];
  readonly #forgetFolderThread: ((threadId: string) => void) | undefined;
  readonly #forgetCanvases: ThreadRetentionServiceOptions["forgetCanvases"];
  readonly #purgeCanvasFiles: ThreadRetentionServiceOptions["purgeCanvasFiles"];
  readonly #purgeThreadArtifacts: ThreadRetentionServiceOptions["purgeThreadArtifacts"];
  readonly #forgetProjectData: ThreadRetentionServiceOptions["forgetProjectData"];
  readonly #forgetThreadPresentation: ThreadRetentionServiceOptions["forgetThreadPresentation"];
  readonly #quiesceWorkflows: ThreadRetentionServiceOptions["quiesceWorkflows"];
  readonly #forgetErasedAggregates: ThreadRetentionServiceOptions["forgetErasedAggregates"];

  constructor(options: ThreadRetentionServiceOptions) {
    this.#connection = options.connection;
    this.#journal = options.journal;
    this.#clock = options.clock;
    this.#uuid = options.uuid;
    this.#navigatorThreadId = options.navigatorThreadId;
    this.#forgetFolderThread = options.forgetFolderThread;
    this.#forgetCanvases = options.forgetCanvases;
    this.#purgeCanvasFiles = options.purgeCanvasFiles;
    this.#purgeThreadArtifacts = options.purgeThreadArtifacts;
    this.#forgetProjectData = options.forgetProjectData;
    this.#forgetThreadPresentation = options.forgetThreadPresentation;
    this.#quiesceWorkflows = options.quiesceWorkflows;
    this.#forgetErasedAggregates = options.forgetErasedAggregates;
  }

  readState(): ThreadRetentionState {
    const state = readThreadRetentionState(this.#connection);
    const navigator = this.#navigatorThreadId?.();
    if (navigator === undefined) return state;
    // A previous host may already have recorded a window or tombstone.
    return {
      windows: state.windows.filter(
        ({ scope }) =>
          scope.kind !== "thread" ||
          scope.mode !== THREAD_ROUTE.text ||
          scope.threadId !== navigator,
      ),
      tombstones: state.tombstones.filter(
        (entry) => entry.mode !== THREAD_ROUTE.text || entry.threadId !== navigator,
      ),
    };
  }

  setWindow(
    request: SetThreadRetentionRequest,
    principalKind: PrincipalKind,
    /** The paired device that asked. Absent, the change is the local person's. */
    actor?: EventActor,
  ): SetThreadRetentionOutcome {
    const existence = this.#existence(request.scope);
    const decision = decideSetRetentionWindow({
      principalKind,
      scope: request.scope,
      ...existence,
    });
    if (decision.kind === "refused") return decision;
    const updatedAt = decodeTimestamp(this.#clock());
    this.#append(
      THREAD_RETENTION_EVENT_NAMES.windowSet,
      { kind: "window-set", scope: request.scope, window: request.window, updatedAt },
      actor,
    );
    return this.readState();
  }

  async purge(
    request: PurgeThreadsRequest,
    principalKind: PrincipalKind,
    actor?: EventActor,
  ): Promise<PurgeThreadsOutcome> {
    const existence = this.#existence(request.scope);
    const decision = decidePurgeThreads({
      principalKind,
      confirm: request.confirm,
      scope: request.scope,
      ...existence,
      ...(request.scope.kind === "thread"
        ? {
            threadIdHeldByAnotherRoute: threadIdHeldByAnotherRoute(
              this.#connection,
              request.scope.mode,
              String(request.scope.threadId),
            ),
          }
        : {}),
    });
    if (decision.kind === "refused") return decision;
    const occurredAt = decodeTimestamp(this.#clock());
    const state = this.readState();
    // A Project or host purge passes over a thread whose id another mode's
    // thread also holds, for the reason a purge of that thread alone refuses.
    const selected = selectThreadsForPurge({
      scope: request.scope,
      subjects: this.#subjects(),
      windows: state.windows,
      now: occurredAt,
    }).filter(
      (subject) =>
        !threadIdHeldByAnotherRoute(this.#connection, subject.mode, String(subject.threadId)),
    );
    const alreadyPurged =
      request.scope.kind === "thread" && existence.threadAlreadyPurged === true
        ? [
            {
              mode: request.scope.mode,
              threadId: request.scope.threadId,
              ...(this.#tombstoneProject(request.scope.mode, request.scope.threadId) === undefined
                ? {}
                : {
                    projectId: this.#tombstoneProject(request.scope.mode, request.scope.threadId),
                  }),
            },
          ]
        : [];
    const notDeleted: MirrorFileCandidate[] = [];
    const erased: Array<{
      readonly mode: ThreadRoute;
      readonly threadId: ThreadRetentionThreadId;
    }> = [];
    // A Project's barrier covers the whole Project, whatever threads the
    // selection picked, and holds until its own records are erased.
    const projectQuiet =
      request.scope.kind === "project"
        ? await this.#quiesceWorkflows?.({
            kind: "project",
            projectId: String(request.scope.projectId),
          })
        : undefined;
    let projectErase: ProjectErase;
    try {
      for (const subject of selected) {
        try {
          await this.#purgeOne(subject, occurredAt, notDeleted, actor);
        } catch (error) {
          // A step that cannot finish stops the purge on this thread, after
          // the threads before it were erased: their presentation choices go
          // now, not at the next purge.
          if (erased.length > 0) this.#forgetThreadPresentation?.(erased);
          if (erased.length === 0) throw error;
          throw new ThreadPurgeStopped(error, erased.length, request.scope.kind === "project");
        }
        erased.push({ mode: subject.mode, threadId: subject.threadId });
      }
      if (erased.length > 0) this.#forgetThreadPresentation?.(erased);
      try {
        projectErase =
          request.scope.kind === "project"
            ? await this.#eraseProjectData(String(request.scope.projectId))
            : { deleted: [], notDeleted: [] };
      } catch (error) {
        // The threads are gone already; the report says so, and that the
        // Project's own records wait for the retry.
        if (erased.length === 0) throw error;
        throw new ThreadPurgeStopped(error, erased.length, true);
      }
    } finally {
      projectQuiet?.end();
    }
    const projectScopeDeleted = projectErase.deleted;
    // Checked once, after every thread's removals and the Project's, so a
    // file one of them went on to delete is not named as left.
    const candidates = [...notDeleted, ...projectErase.notDeleted];
    const keptFiles = candidates.length === 0 ? [] : await mirroredFilesStillThere(candidates);
    return {
      operation: "purge-threads",
      scope: request.scope,
      purged: selected.map((subject) => ({
        mode: subject.mode,
        threadId: subject.threadId,
        ...(subject.projectId === undefined ? {} : { projectId: subject.projectId }),
      })),
      alreadyPurged,
      retained: [...THREAD_PURGE_RETAINED_SCOPES],
      // A purge that erased no thread reports no thread scope as changed,
      // whether it found nothing past its window or passed over a collision.
      delinked: selected.length === 0 ? [] : [...THREAD_PURGE_DELINKED_SCOPES],
      deleted:
        selected.length === 0
          ? [...projectScopeDeleted]
          : [...THREAD_PURGE_DELETED_SCOPES, ...projectScopeDeleted],
      ...keptFilesReport(keptFiles, principalKind),
      occurredAt,
    };
  }

  /**
   * One thread: its workflow runs made quiet, its files and side stores
   * removed, its purge recorded, then its journal and projections erased.
   * The workflow hold ends once the erasure is done or the thread stopped.
   */
  async #purgeOne(
    subject: ThreadRetentionSubject,
    occurredAt: UtcTimestamp,
    notDeleted: MirrorFileCandidate[],
    actor: EventActor | undefined,
  ): Promise<void> {
    let quiet: { readonly end: () => void } | undefined;
    const beforeRemoval = async () => {
      quiet ??= await this.#quiesceWorkflows?.({
        kind: "thread",
        threadId: String(subject.threadId),
      });
    };
    try {
      if (this.#purgeThreadArtifacts !== undefined) {
        const kept = await this.#purgeThreadArtifacts({
          mode: subject.mode,
          threadId: subject.threadId,
          beforeRemoval,
        });
        if (kept !== undefined) notDeleted.push(...kept);
      }
      // Without an artifact step that reached its removal hook, the runs
      // still go quiet before the journal is erased.
      await beforeRemoval();
      if (subject.mode === THREAD_ROUTE.checkout)
        this.#releaseDirectedBy(String(subject.threadId), occurredAt, actor);
      this.#append(
        THREAD_RETENTION_EVENT_NAMES.threadPurged,
        {
          kind: "thread-purged",
          mode: subject.mode,
          threadId: subject.threadId,
          ...(subject.projectId === undefined ? {} : { projectId: subject.projectId }),
          purgedAt: occurredAt,
        },
        actor,
      );
      const canvasIds = listThreadFileAnchors(
        this.#connection,
        subject.mode,
        String(subject.threadId),
      ).canvasIds;
      const aggregates = erasePurgedThread({
        connection: this.#connection,
        mode: subject.mode,
        threadId: subject.threadId,
      });
      this.#forgetErasedAggregates?.(aggregates);
      if (canvasIds.length > 0) this.#forgetCanvases?.(canvasIds);
      if (subject.mode === THREAD_ROUTE.folder)
        this.#forgetFolderThread?.(String(subject.threadId));
    } finally {
      quiet?.end();
    }
  }

  /**
   * Hands back every thread the person put under this one. Their own records
   * name it, so they would keep naming a coordinator that is gone.
   */
  #releaseDirectedBy(
    coordinatorId: string,
    updatedAt: UtcTimestamp,
    actor: EventActor | undefined,
  ): void {
    this.#journal.transaction(() => {
      const directed = this.#connection
        .prepare(
          `SELECT thread_id FROM thread_projection WHERE stream = 'thread.checkout'
           AND json_extract(thread_json, '$.coordinatorDirection.coordinatorThreadId') = ?`,
        )
        .all(coordinatorId) as ReadonlyArray<{ readonly thread_id: string }>;
      for (const row of directed) {
        const thread = readThreadWithCheckout(this.#connection, decodeThreadId(row.thread_id));
        if (thread === undefined) continue;
        const { coordinatorDirection: _ended, ...undirected } = thread;
        this.#journal.append({
          aggregate: { aggregateType: "thread.checkout", aggregateId: thread.id as never },
          expectedVersion: thread.version,
          events: [
            {
              eventId: decodeEventId(this.#uuid()),
              eventName: "thread.updated@1",
              eventVersion: 1,
              hostId: LOCAL_HOST_ID,
              correlationId: decodeCorrelationId(this.#uuid()),
              actor: actor ?? { kind: "local-user", actorId: decodeActorId(LOCAL_ACTOR_ID) },
              occurredAt: updatedAt,
              payload: {
                kind: "thread-updated",
                thread: { ...undirected, version: thread.version + 1, updatedAt },
              },
            },
          ],
        });
      }
    });
  }

  #subjects(): ReadonlyArray<ThreadRetentionSubject> {
    const navigator = this.#navigatorThreadId?.();
    return listProjectedThreadSubjects(this.#connection).filter(
      (thread) => thread.mode !== THREAD_ROUTE.text || thread.threadId !== navigator,
    );
  }

  #existence(scope: SetThreadRetentionRequest["scope"]): {
    readonly threadExists?: boolean;
    readonly threadAlreadyPurged?: boolean;
    readonly projectExists?: boolean;
  } {
    if (scope.kind === "host") return {};
    if (scope.kind === "project") {
      try {
        return {
          projectExists:
            readProject(this.#connection, decodeProjectId(scope.projectId)) !== undefined,
        };
      } catch {
        return { projectExists: false };
      }
    }
    if (scope.mode === THREAD_ROUTE.text && scope.threadId === this.#navigatorThreadId?.()) {
      return { threadExists: false };
    }
    if (readThreadPurgeTombstone(this.#connection, scope.mode, scope.threadId) !== undefined) {
      return { threadAlreadyPurged: true, threadExists: false };
    }
    return { threadExists: retainedThreadExists(this.#connection, scope.mode, scope.threadId) };
  }

  #tombstoneProject(mode: ThreadRoute, threadId: ThreadRetentionThreadId): ProjectId | undefined {
    return readThreadPurgeTombstone(this.#connection, mode, threadId)?.projectId;
  }

  #append(eventName: string, payload: unknown, actor?: EventActor): void {
    const version = readAggregateVersion(
      this.#connection,
      THREAD_RETENTION_AGGREGATE,
      THREAD_RETENTION_AGGREGATE_ID,
    );
    this.#journal.append({
      aggregate: {
        aggregateType: THREAD_RETENTION_AGGREGATE,
        aggregateId: THREAD_RETENTION_AGGREGATE_ID,
      },
      expectedVersion: version,
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName,
          eventVersion: 1,
          hostId: LOCAL_HOST_ID,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor: actor ?? { kind: "local-user" as const, actorId: decodeActorId(LOCAL_ACTOR_ID) },
          occurredAt: decodeTimestamp(this.#clock()),
          payload,
        },
      ],
    });
  }

  /**
   * A Project-scoped erase removes Project-owned data a thread purge cannot
   * reach: the Project's memory entries and every Canvas it owns, with each
   * Canvas's comments, share and access history, receipts, and mirrored
   * files. Files go first, while receipts still name them; the journal and
   * projection rows follow; the live Canvas projection is evicted last so
   * inventory and reads stop serving the Canvases at once, not at restart.
   * Returns the scopes this pass deleted and the mirrored files it did not
   * delete, so the report names what went and what may remain.
   */
  async #eraseProjectData(projectId: string): Promise<ProjectErase> {
    const canvasIds = listProjectCanvasIds(this.#connection, projectId);
    const notDeleted =
      canvasIds.length === 0 ? undefined : await this.#purgeCanvasFiles?.(canvasIds);
    const { memoryErased, erased } = erasePurgedProjectData({
      connection: this.#connection,
      projectId,
      canvasIds,
    });
    this.#forgetErasedAggregates?.(erased);
    if (canvasIds.length > 0) this.#forgetCanvases?.(canvasIds);
    this.#forgetProjectData?.(projectId);
    return {
      deleted: [
        ...(memoryErased ? (["project-memory"] as const) : []),
        ...(canvasIds.length > 0 ? (["project-canvases"] as const) : []),
      ],
      notDeleted: notDeleted ?? [],
    };
  }
}

/**
 * What the purge report says about files it left on disk. Paths go to a
 * local window only: a paired device, even one paired at Full, is told how
 * many stayed and not where, since these paths name folders on this computer
 * that the device was not otherwise shown. Past the listed limit, and for a
 * path too long for the report, files are counted rather than named.
 */
function keptFilesReport(
  keptFiles: ReadonlyArray<ThreadPurgeKeptFile>,
  principalKind: PrincipalKind,
): {
  readonly keptFiles?: ReadonlyArray<ThreadPurgeKeptFile>;
  readonly keptFileCount?: number;
} {
  if (keptFiles.length === 0) return {};
  const keptFileCount = keptFiles.length;
  if (principalKind !== "local-window") return { keptFileCount };
  const listed = keptFiles
    .filter(
      (file) => file.folder.length <= 4_096 && file.path.length > 0 && file.path.length <= 4_096,
    )
    .slice(0, THREAD_PURGE_KEPT_FILES_LISTED);
  return { ...(listed.length === 0 ? {} : { keptFiles: listed }), keptFileCount };
}
