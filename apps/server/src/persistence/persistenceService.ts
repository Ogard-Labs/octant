import { listThreadSnapshots, readThread } from "./threadProjection";
import type { Thread } from "@octant/contracts/thread";
import {
  createHostStartProgressWriter,
  type WindowsHostProfilePaths,
  type WindowsSqliteStores,
} from "@octant/host-runtime";
import { win32 } from "node:path";
import { readThreadNativeSetup } from "./threadNativeSetupProjection";
import { homedir } from "node:os";
import type {
  AgentProfile,
  AgentProfileId,
  AgentProfileScope,
  FolderlessAttempt,
  ThreadWithoutFolder,
  ThreadId,
  FolderlessThreadView,
  ThreadRoute,
  CodeCheckoutId,
  CodeCheckoutIdentity,
  CodeFileId,
  CodeFileReference,
  CodeReviewFindingId,
  CodeReviewFinding,
  CheckoutRuntimeWork,
  CheckoutRuntimeWorkId,
  ThreadWithCheckout,
  CheckoutThreadActivity,
  CheckoutThreadView,
  MemoryEntry,
  MemoryEntryId,
  ProfileScopeKind,
  Project,
  ProjectId,
  ProjectMemoryView,
  ProviderDefaults,
  ProviderCatalogSnapshot,
  ProviderInstance,
  ProductFeedbackNote,
  ProductFeedbackNoteId,
  ProviderInstanceId,
  ThreadCheckpoint,
  ThreadCheckpointId,
  UtcTimestamp,
  WindowId,
  ZenSpace,
  ZenSpaceId,
} from "@octant/contracts";
import { Context, Data, Effect, Layer } from "effect";
import { readCheckoutThreadActivityTime } from "../inactiveThreadActivity";
import { classifySqliteFailure } from "./journalErrors";
import { Journal } from "./journal";
import {
  BackupVerificationFailed,
  DataLifecycleOperationFailed,
  MigrationDowngradeRefused,
  MigrationInterruptedRestored,
  PathOutsideDataDirectory,
  StoreBackupFailed,
  StoreRestoreFailed,
} from "./dataLifecycleErrors";
import { hasPendingLocalDataRemoval } from "./dataLifecycle";
import { bundledBuildIdentity, type BuildIdentity } from "./buildIdentity";
import { migrateStoreWithBackup } from "./migrationBackup";
import { refreshPlannerStatistics } from "./plannerStatistics";
import {
  backupPathFor,
  createStoreBackup,
  createStoreBackupOnWorker,
  type BackupWorker,
  type StoreBackupReceipt,
} from "./storeBackup";
import {
  DatabaseVersionTooNew,
  MigrationChecksumMismatch,
  MigrationFailed,
  MigrationHistoryMismatch,
} from "./migrationErrors";
import { MIGRATIONS } from "./migrations";
import { compactClosedBrowserPages } from "./browserPageProjection";
import { compactSupersededPersonMemory } from "./personMemoryCompaction";
import { compactSupersededCheckoutObservations } from "./journalCompaction";
import {
  clearJournalWatermark,
  journalVerificationFingerprint,
  readJournalWatermark,
  recordJournalWatermark,
} from "./journalWatermark";
import { sweepPurgeLeftovers } from "./purgeLeftoverSweep";
import { sweepUnnamedCheckoutText } from "./unnamedCheckoutTextSweep";
import { sweepUnrecordedSessionData } from "./unrecordedSessionSweep";
import { releaseInheritedGitRequirement } from "./inheritedGitRequirement";
import {
  CheckpointAheadOfJournal,
  ProjectionQuarantined,
  ProjectionRegistry,
  ProjectionStorageFailed,
  catchUpProjection,
  quarantineIncompatibleJournal,
  rebuildProjection,
} from "./projection";
import {
  readMemoryEntry,
  readProject,
  readProjectMemory,
  readProjects,
  searchProjects,
  type ProjectReadFilter,
} from "./projectProjection";
import {
  readAgentProfile,
  readAgentProfileBinding,
  readAgentProfiles,
  readProfilesForScope,
} from "./agentProfileProjection";
import {
  readFolderlessAttempt,
  readFolderlessContent,
  readFolderlessSettings,
  readThreadWithoutFolder,
  readThreadsWithoutFolder,
  readArchivedThreadsWithoutFolder,
  readFolderlessThreadNavigation,
  readFolderlessThreadView,
  readFolderlessThreadWindow,
  readPendingFolderlessPurges,
  type FolderlessThreadWindowAnchor,
  type FolderlessThreadWindowRead,
  searchFolderlessThreads,
  searchFolderlessTranscript,
  type FolderlessTranscriptSearchRows,
  type ProjectedFolderlessSettings,
} from "./folderlessThreadProjection";
import {
  searchThreads,
  type ThreadSearchRows,
  type ThreadSearchVisibleThread,
} from "./threadSearchProjection";
import {
  searchCheckoutTranscript,
  type CheckoutTranscriptSearchRows,
} from "./checkoutTranscriptSearchProjection";
import type {
  PendingFolderlessPurge,
  ProjectedFolderlessContent,
} from "./folderlessThreadPersistenceSchema";
import type { ProjectedCheckoutSettings } from "./checkoutThreadPersistenceSchema";
import {
  type ArchivedThreadsPage,
  readArchivedThreadsWithCheckout,
  readCodeCheckout,
  readCodeCheckoutsById,
  readCodeCheckoutAggregateVersion,
  readCodeCheckouts,
  readCodePlannerDesignation,
  readCodeFileReference,
  readCodeFileReferences,
  readCodeFileReferencesByContentId,
  readCheckoutRuntimeWork,
  readCheckoutRuntimeWorkAggregateVersion,
  readCheckoutRuntimeWorks,
  readCheckoutRuntimeWorksForThreads,
  readWaitingCheckoutTurns,
  readCheckoutCoordinatorThreads,
  readCheckoutThreadsWithUnconfirmedRemoteSteps,
  readListedThreadsWithCheckout,
  readCodeReviewFinding,
  readCodeReviewFindings,
  readCheckoutSettings,
  readThreadWithCheckout,
  readCheckoutThreadActivity,
  readThreadsWithCheckout,
  readCheckoutThreadView,
  reconcileCheckoutThreadRestart,
  type CheckoutTurnCutOffByRestart,
  type ProjectedCheckoutRuntimeWork,
  readOpenCoordinatorProposerIds,
} from "./checkoutThreadProjection";
import { readProductFeedbackNote, readProductFeedbackNotes } from "./productFeedbackProjection";
import { readRunningProjectTerminals } from "./projectTerminalProjection";
import { readOpenRemoteServerGrants } from "./remoteServerGrantProjection";
import { readThreadCheckpoint, readThreadCheckpoints } from "./threadCheckpointProjection";
import {
  damageIsProjectionOnly,
  databaseStatus,
  rebuildAll,
  verifyDatabase,
  type DatabaseStatus,
} from "./recovery";
import {
  readProviderDefaults,
  readProviderCatalog,
  readProviderCatalogs,
  readProviderInstance,
  readProviderInstances,
  readRemovedProviderInstanceIds,
} from "../providers/providerProjection";
import type { ScriptedWorkflowProjection } from "../scriptedWorkflows/scriptedWorkflowProjection";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import {
  readShellSettings,
  readWindowWorkspace,
  readWindowWorkspaces,
  readEnvironmentPresentation,
  type ProjectedShellSettings,
  type ProjectedWindowWorkspace,
  type ProjectedEnvironmentPresentation,
} from "./shellProjection";
import { readThreadFolderState } from "./threadFolderProjection";
import type { ThreadReadState } from "@octant/domain/thread-read-policy";
import { readThreadReadPositions } from "./threadReadPositionProjection";
import type { ThreadFolderState } from "@octant/contracts/thread-folders";
import { withStartupFailureReason } from "../startupFailureReason";
import { openAdmittedSqlite, openSqlite, type SqliteConnection } from "./sqlitePort";
import { prepareStore } from "./storePath";
import { startStoreWorker, type StoreWorker } from "./storeWorker";
import { loadZenSpace, loadZenSpaceByWindowId, loadZenSpaces } from "./zenProjection";
import { readThemeSettings, type ProjectedThemeSettings } from "./themeProjection";
import type { AgentRunProjection } from "../agentRun/agentRunProjection";
import type { AutomationProjection } from "../automation/automationProjection";
import type { CanvasProjection } from "../canvas/canvasProjection";
import type { GithubCloneProjection } from "./githubCloneProjection";
import { scanFolderTurns, type ScannedFolderTurns } from "../folder/folderTurnProjection";
import type { ImageJobProjection } from "../image/imageJobProjection";
import type { VideoJobProjection } from "../video/videoJobProjection";
import type { DesktopLeaseProjection } from "../computerUse/desktopLeaseProjection";
import type { ReplicaMembershipProjection } from "../replica/replicaMembershipProjection";
import type { ReplicaArtifactProjection } from "../replica/replicaArtifactProjection";
import { readThreadRoutes, readRoutesForThreadId } from "./threadIdentity";
import { forgetKeptAggregate, forgetKeptRows, keptRowsOf } from "./keptRows";

export interface VerifiedStoreBackupReceipt extends StoreBackupReceipt {
  readonly path: string;
}

export interface PersistenceService {
  readonly dataDirectory: string;
  readonly connection: SqliteConnection;
  /**
   * The thread that checkpoints the WAL off the host thread, started once the
   * store is migrated and inspected. Absent on Windows.
   */
  readonly storeWorker: StoreWorker;
  /**
   * Creates a verified online backup of the live store. The label is a
   * confined identifier, never a path; the snapshot always lands beside the
   * canonical store inside the data directory. `VACUUM INTO` and the check of
   * the snapshot run on the store worker's connection while the host awaits
   * them, or on the host connection where no worker runs (Windows).
   */
  readonly createVerifiedBackup: (label: string) => Promise<VerifiedStoreBackupReceipt>;
  readonly journal: Journal;
  /**
   * What this start's decoding depends on (build, event registry, schema
   * head), as the journal watermark records it. Absent in source runs, which
   * trust no state an earlier start saved.
   */
  readonly journalFingerprint?: string;
  /** Single-use folder turn state from this start's full verification, before steering. */
  readonly takeScannedFolderTurns?: () => ScannedFolderTurns | undefined;
  readonly projections: ProjectionRegistry;
  readonly agentRunProjection: AgentRunProjection;
  readonly canvasProjection: CanvasProjection;
  readonly automationProjection: AutomationProjection;
  readonly githubCloneProjection: GithubCloneProjection;
  readonly imageJobProjection: ImageJobProjection;
  readonly videoJobProjection: VideoJobProjection;
  /** Workflow runs, read by every host path that asks whether a workflow owns a turn. */
  readonly scriptedWorkflowProjection: ScriptedWorkflowProjection;
  readonly desktopLeaseProjection: DesktopLeaseProjection;
  readonly replicaMembershipProjection: ReplicaMembershipProjection;
  readonly replicaArtifactProjection: ReplicaArtifactProjection;
  readonly readShellSettings: () => ProjectedShellSettings | undefined;
  readonly readThreadFolderState: (mode: ThreadRoute) => ThreadFolderState;
  readonly readThreadReadPositions: (mode: ThreadRoute) => ReadonlyMap<string, ThreadReadState>;
  readonly readWindowWorkspace: (windowId: WindowId) => ProjectedWindowWorkspace | undefined;
  readonly readWindowWorkspaces: () => ReadonlyArray<ProjectedWindowWorkspace>;
  readonly readEnvironmentPresentation: (
    windowId: WindowId,
  ) => ProjectedEnvironmentPresentation | undefined;
  readonly readProject: (projectId: ProjectId) => Project | undefined;
  readonly readProjects: (filter?: ProjectReadFilter) => ReadonlyArray<Project>;
  readonly searchProjects: (query: string, filter?: ProjectReadFilter) => ReadonlyArray<Project>;
  readonly readMemoryEntry: (
    projectId: ProjectId,
    entryId: MemoryEntryId,
  ) => MemoryEntry | undefined;
  readonly readProjectMemory: (projectId: ProjectId) => ProjectMemoryView;
  readonly readProviderInstance: (instanceId: ProviderInstanceId) => ProviderInstance | undefined;
  readonly readProviderInstances: () => ReadonlyArray<ProviderInstance>;
  /** A thread's own choice about its key provider's native setup; undefined when it inherits. */
  readonly readThreadNativeSetup: (threadId: string) => "on" | "off" | undefined;
  readonly readRemovedProviderInstanceIds?: () => ReadonlyArray<string>;
  readonly readProviderDefaults: () => ProviderDefaults;
  readonly readProviderCatalog?: (
    instanceId: ProviderInstanceId,
  ) => ProviderCatalogSnapshot | undefined;
  readonly readProviderCatalogs?: () => ReadonlyArray<ProviderCatalogSnapshot>;
  readonly readFolderlessSettings: () => ProjectedFolderlessSettings | undefined;
  readonly readThread: (threadId: ThreadId) => Thread | undefined;
  readonly readThreads: (routes: ReadonlyArray<ThreadRoute>) => ReadonlyArray<Thread>;
  readonly readThreadWithoutFolder: (threadId: ThreadId) => ThreadWithoutFolder | undefined;
  readonly readThreadsWithoutFolder: () => ReadonlyArray<ThreadWithoutFolder>;
  /** One page of archived threads, newest first; see `readArchivedThreadsWithoutFolder`. */
  readonly readArchivedThreadsWithoutFolder: (
    options: Parameters<typeof readArchivedThreadsWithoutFolder>[1],
  ) => ReadonlyArray<ThreadWithoutFolder>;
  readonly readFolderlessThreadNavigation: (
    options?: Parameters<typeof readFolderlessThreadNavigation>[1],
  ) => ReturnType<typeof readFolderlessThreadNavigation>;
  readonly readFolderlessThreadView: (threadId: ThreadId) => FolderlessThreadView | undefined;
  /** One page of a thread's active turns; see `readFolderlessThreadWindow`. */
  readonly readFolderlessThreadWindow: (
    threadId: ThreadId,
    request: { readonly limit: number; readonly anchor: FolderlessThreadWindowAnchor },
  ) => FolderlessThreadWindowRead;
  readonly readFolderlessContent: (contentId: string) => ProjectedFolderlessContent | undefined;
  readonly readFolderlessAttempt: (attemptId: string) => FolderlessAttempt | undefined;
  readonly searchFolderlessThreads: (query: string) => ReadonlyArray<ThreadWithoutFolder>;
  readonly searchFolderlessTranscript: (
    query: string,
    excludeThreadIds?: ReadonlySet<string>,
  ) => FolderlessTranscriptSearchRows;
  readonly readPendingFolderlessPurges: () => ReadonlyArray<PendingFolderlessPurge>;
  readonly readThreadCheckpoint: (checkpointId: ThreadCheckpointId) => ThreadCheckpoint | undefined;
  readonly readThreadCheckpoints: (threadId: string) => ReadonlyArray<ThreadCheckpoint>;
  readonly readProductFeedbackNote: (
    noteId: ProductFeedbackNoteId,
  ) => ProductFeedbackNote | undefined;
  readonly readProductFeedbackNotes: (threadId: string) => ReadonlyArray<ProductFeedbackNote>;
  readonly readRunningProjectTerminals: () => ReturnType<typeof readRunningProjectTerminals>;
  readonly readOpenRemoteServerGrants: () => ReturnType<typeof readOpenRemoteServerGrants>;
  readonly readCheckoutSettings: () => ProjectedCheckoutSettings | undefined;
  readonly readThemeSettings: () => ProjectedThemeSettings | undefined;
  readonly readThreadWithCheckout: (threadId: ThreadId) => ThreadWithCheckout | undefined;
  /** The modes whose journaled thread answers to this id; see `readRoutesForThreadId`. */
  readonly readRoutesForThreadId: (threadId: string) => ReadonlyArray<ThreadRoute>;
  /** Thread identities for a whole page in one read. */
  readonly readThreadRoutes: (
    threadIds: ReadonlyArray<string>,
  ) => ReturnType<typeof readThreadRoutes>;
  readonly readThreadsWithCheckout: () => ReadonlyArray<ThreadWithCheckout>;
  readonly readCheckoutCoordinatorThreads: () => ReadonlyArray<ThreadWithCheckout>;
  /** The threads a list shows: those not archived. */
  readonly readListedThreadsWithCheckout: (
    scope?: "navigation" | "listed",
  ) => ReadonlyArray<ThreadWithCheckout>;
  /** One page of archived threads, newest first. */
  readonly readArchivedThreadsWithCheckout: (
    page: ArchivedThreadsPage,
  ) => ReadonlyArray<ThreadWithCheckout>;
  readonly searchCheckoutTranscript: (
    query: string,
    visibleThreadIds: ReadonlySet<string>,
  ) => CheckoutTranscriptSearchRows;
  /** Search across modes, among the threads the caller may see. */
  readonly searchThreads: (
    query: string,
    visible: ReadonlyArray<ThreadSearchVisibleThread>,
    limit: number,
    order?: "turn",
  ) => ThreadSearchRows;
  /** The thread a checkout Project designated as its planner, if any. */
  readonly readCheckoutPlannerThreadId: (projectId: ProjectId) => ThreadId | undefined;
  readonly readOpenCoordinatorProposerIds: () => ReadonlyArray<string>;
  readonly readCheckoutThreadActivity: () => ReadonlyArray<CheckoutThreadActivity>;
  readonly readCheckoutThreadActivityTime: (threadId: ThreadId) => UtcTimestamp | undefined;
  readonly readCodeCheckout: (checkoutId: CodeCheckoutId) => CodeCheckoutIdentity | undefined;
  readonly readCodeCheckoutAggregateVersion: (checkoutId: CodeCheckoutId) => number;
  readonly readCodeCheckouts: () => ReadonlyArray<CodeCheckoutIdentity>;
  readonly readCodeFileReference: (fileId: CodeFileId) => CodeFileReference | undefined;
  readonly readCodeFileReferences: (threadId: ThreadId) => ReadonlyArray<CodeFileReference>;
  readonly readCodeFileReferencesByContentId: (
    contentId: string,
  ) => ReturnType<typeof readCodeFileReferencesByContentId>;
  readonly readCheckoutRuntimeWorkAggregateVersion: (workId: CheckoutRuntimeWorkId) => number;
  readonly readCheckoutRuntimeWork: (
    workId: CheckoutRuntimeWorkId,
  ) => CheckoutRuntimeWork | undefined;
  readonly readCheckoutRuntimeWorks: (
    threadId: ThreadId,
  ) => ReadonlyArray<ProjectedCheckoutRuntimeWork>;
  readonly readCheckoutRuntimeWorksForThreads: (
    threadIds: ReadonlyArray<ThreadId>,
  ) => ReadonlyMap<string, ReadonlyArray<ProjectedCheckoutRuntimeWork>>;
  readonly readCodeCheckoutsById: (
    checkoutIds: ReadonlyArray<CodeCheckoutId>,
  ) => ReadonlyMap<string, CodeCheckoutIdentity>;
  /** The provider turns this start found the previous host still running. */
  readonly checkoutTurnsCutOffByRestart: ReadonlyArray<CheckoutTurnCutOffByRestart>;
  readonly readWaitingCheckoutTurns: () => ReadonlyArray<CheckoutTurnCutOffByRestart>;
  readonly readCheckoutThreadsWithUnconfirmedRemoteSteps: () => ReadonlyArray<ThreadId>;
  readonly readCodeReviewFinding: (findingId: CodeReviewFindingId) => CodeReviewFinding | undefined;
  readonly readCodeReviewFindings: (threadId: ThreadId) => ReadonlyArray<CodeReviewFinding>;
  readonly readCheckoutThreadView: (threadId: ThreadId) => CheckoutThreadView | undefined;
  readonly readZenSpace: (spaceId: ZenSpaceId) => ZenSpace | null;
  readonly readZenSpaceByWindowId: (windowId: WindowId) => ZenSpace | null;
  readonly readZenSpaces: () => ReadonlyArray<ZenSpace>;
  readonly readAgentProfile: (profileId: AgentProfileId) => AgentProfile | undefined;
  readonly readAgentProfileBinding: (
    profileId: AgentProfileId,
  ) => { readonly profile: AgentProfile; readonly scope: AgentProfileScope } | undefined;
  readonly readAgentProfiles: () => ReadonlyArray<AgentProfile>;
  readonly readProfilesForScope: (
    scopeKind: ProfileScopeKind,
    scopeRef: string,
  ) => ReadonlyArray<AgentProfile>;
  /**
   * Whether the store is usable, as the latest inspection found it: the one
   * startup ran, or a later one a caller asked for with `fresh`. Readiness
   * gates read it without inspecting; see `inspectedStatus` below.
   */
  readonly status: (options?: { readonly fresh?: boolean }) => DatabaseStatus;
  /**
   * A fresh inspection, as `status({ fresh: true })`, with SQLite's
   * `integrity_check` run on the store worker's connection while the host
   * awaits it. The journal decode stays on the host thread, in slices that
   * give the event loop a turn every 20 ms. Without a worker the integrity
   * check runs on the host connection as before. The readiness gates then
   * follow what it found.
   */
  readonly inspectStatus: () => Promise<DatabaseStatus>;
  readonly projectionCatchUp: ReadonlyArray<{
    readonly projection: string;
    readonly durationMs: number;
  }>;
}

export class Persistence extends Context.Service<Persistence, PersistenceService>()(
  "@octant/server/Persistence",
) {}

export type PersistenceFailureCategory =
  | "migration-incompatible"
  | "recovery-required"
  | "storage-busy"
  | "storage-unavailable";

/**
 * What a `recovery-required` refusal needs, so the desktop recovery screen
 * offers only actions that can help: a damaged store can be rebuilt or
 * restored from a verified backup, while an unfinished local data removal must
 * be finished by the removal itself and is never rebuilt over.
 */
export type PersistenceRecovery = "store-damaged" | "removal-unfinished";

export class PersistenceStartupFailed extends Data.TaggedError("PersistenceStartupFailed")<{
  readonly category: PersistenceFailureCategory;
  readonly message: string;
  readonly recovery?: PersistenceRecovery;
}> {}

export interface PersistenceLiveOptions {
  readonly windowsProfile?: {
    readonly paths: WindowsHostProfilePaths;
    readonly files: WindowsSqliteStores;
  };
  readonly dataDirectory?: string;
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly clock?: () => string;
  readonly openConnection?: (path: string) => SqliteConnection;
  /** Absent in source runs, which never use the startup watermark. */
  readonly buildIdentity?: BuildIdentity;
}

const defaultBuildIdentity = bundledBuildIdentity(import.meta.url);

export function makePersistenceLive(
  options: PersistenceLiveOptions,
): Layer.Layer<Persistence, PersistenceStartupFailed> {
  return Layer.effect(
    Persistence,
    Effect.acquireRelease(
      Effect.tryPromise({
        try: () => acquirePersistence(options),
        catch: redactStartupFailure,
      }),
      (service) => Effect.promise(() => releasePersistence(service)),
    ),
  );
}

/**
 * Flushes the batched derived views, closes the host connection at once, as
 * it always has, then stops the store worker and waits for it. Waiting for
 * the worker first gave work a stopping host had abandoned time to commit
 * after the stop. The worker is told to
 * stop only once the host connection is closed because its last step closes
 * its own handle on the `-shm` file, and closing any handle to a file drops
 * every lock this process holds on it, the host connection's included
 * (SQLite's "How To Corrupt An SQLite Database File", 2.2).
 */
async function releasePersistence(service: PersistenceService): Promise<void> {
  try {
    service.journal.settleDerivedViews();
    service.connection.close();
  } finally {
    await service.storeWorker.stop();
  }
}

export const PersistenceLive = makePersistenceLive({ environment: process.env });

function fingerprintFor(
  buildIdentity: BuildIdentity,
  events: Parameters<typeof journalVerificationFingerprint>[1],
  connection: SqliteConnection,
): string | undefined {
  const build = buildIdentity();
  return build === undefined
    ? undefined
    : journalVerificationFingerprint(build, events, connection);
}

async function acquirePersistence(options: PersistenceLiveOptions): Promise<PersistenceService> {
  const clock = options.clock ?? (() => new Date().toISOString());
  if (process.platform === "win32" && options.windowsProfile === undefined)
    throw new PersistenceStartupFailed({
      category: "storage-unavailable",
      message: "Windows storage requires its native owned profile.",
    });
  const windows = options.windowsProfile;
  const store =
    windows === undefined
      ? await prepareStore({
          env:
            options.environment ??
            (options.dataDirectory === undefined ? {} : { OCTANT_DATA_DIR: options.dataDirectory }),
          platform: process.platform,
          home: homedir(),
        })
      : {
          directory: windows.paths.dataDirectory,
          databasePath: win32.join(windows.paths.dataDirectory, "octant.sqlite3"),
        };
  if (windows?.files.inspect(store.databasePath).status === "refused")
    throw new PersistenceStartupFailed({
      category: "storage-unavailable",
      message: "Windows storage requires its native owned profile.",
    });
  const openConnection =
    windows === undefined
      ? (options.openConnection ?? openSqlite)
      : (path: string) => {
          if (path !== store.databasePath) throw new Error("Windows store admission was refused.");
          const admission = windows.files.main();
          if (admission.status !== "ready") throw new Error("Windows store admission was refused.");
          return openAdmittedSqlite(admission);
        };
  // A staged database is an authoritative pending destructive operation. Do
  // not create a replacement canonical store on ordinary startup: recovery
  // must reconcile the Keychain result through the maintenance remove command.
  if (
    hasPendingLocalDataRemoval({
      dataDirectory: store.directory,
      databasePath: store.databasePath,
    })
  ) {
    throw new PersistenceStartupFailed({
      category: "recovery-required",
      message: "Octant storage requires recovery before startup.",
      recovery: "removal-unfinished",
    });
  }
  // The desktop waits while this moves instead of stopping the host at 60 s.
  // Only a store the desktop can watch (a POSIX data directory) gets a record.
  const startProgress =
    windows === undefined ? createHostStartProgressWriter(store.directory) : undefined;
  startProgress?.report("migrating", 0, 0);
  // Reuse the normal startup scan. On an upgrade it must finish while the
  // verified backup is still available, before the host accepts any work.
  const inspectJournal = (connection: SqliteConnection, migratedThisStart: boolean) => {
    // After migrations, so a new index starts with statistics too.
    try {
      refreshPlannerStatistics(connection, { initial: true });
    } catch {
      // Statistics only steer the planner; a start must not fail for them.
    }
    const runtime = createPhase1RuntimeRegistries();
    const projections = runtime.projections;
    const journal = new Journal({ connection, registry: runtime.events, projections, clock });
    // Rows an earlier start already found compatible are skipped, but only by
    // the same bundled build on an unmigrated schema. A migrating start, a
    // source run or an unreadable build scans everything. The fingerprint is
    // taken after the migrations, so a migrating start still records the
    // watermark once its scan has proved the journal; without that, the start
    // after every nightly update that migrated paid a second full scan.
    const fingerprint = fingerprintFor(
      options.buildIdentity ?? defaultBuildIdentity,
      runtime.events,
      connection,
    );
    const scannedHead = journal.headSequence();
    const verifiedThrough =
      fingerprint === undefined || migratedThisStart
        ? 0
        : readJournalWatermark(connection, fingerprint, scannedHead);
    const turns =
      verifiedThrough === 0 && fingerprint !== undefined && scannedHead > 0
        ? scanFolderTurns()
        : undefined;
    const compatibility = journal.inspectCompatibility(
      100,
      verifiedThrough,
      (done, total) => startProgress?.report("verifying", done, total),
      turns?.accept,
    );
    return {
      runtime,
      projections,
      journal,
      fingerprint,
      scannedHead,
      verifiedThrough,
      turns,
      compatibility,
    };
  };
  let upgraded: ReturnType<typeof inspectJournal> | undefined;
  let migration: ReturnType<typeof migrateStoreWithBackup>;
  try {
    migration = migrateStoreWithBackup({
      databasePath: store.databasePath,
      dataDirectory: store.directory,
      migrations: MIGRATIONS,
      clock,
      openConnection,
      verifyUpgrade: (connection) => {
        upgraded = inspectJournal(connection, true);
        return upgraded.compatibility;
      },
      onProgress: (phase, done, total) => startProgress?.report(phase, done, total),
      ...(windows === undefined ? {} : { windowsFiles: windows.files }),
    });
  } catch (error) {
    // The record promises a start that is working; a refused start must not
    // leave it behind for the next desktop to read as progress.
    startProgress?.clear();
    throw error;
  }
  const connection = migration.connection;

  try {
    const {
      runtime,
      projections,
      journal,
      fingerprint,
      scannedHead,
      verifiedThrough,
      turns,
      compatibility,
    } = upgraded ?? inspectJournal(connection, false);
    // A committed append rewrote the rows of the aggregates it touched.
    let publishedHead = 0;
    journal.subscribeCommitted(({ events, firstSequence, lastSequence }) => {
      // A gap or a reused sequence leaves the list's intervening writes unknown.
      if (firstSequence !== publishedHead + 1) forgetKeptRows(connection);
      for (const event of events) forgetKeptAggregate(connection, event);
      publishedHead = lastSequence;
    });
    if (!compatibility.compatible) {
      clearJournalWatermark(connection);
      quarantineIncompatibleJournal({
        connection,
        projections,
        issue: compatibility.issue,
        clock,
      });
    }

    const projectionCatchUp: Array<{
      readonly projection: string;
      readonly durationMs: number;
    }> = [];
    // The journal is authoritative and projections are rebuildable, so damage
    // confined to projections is repaired here rather than refused. The repair
    // is bounded to one full rebuild per start: damage the rebuild does not
    // clear is not projection-only, and the status check below refuses it.
    let projectionsRebuilt = false;
    let leftoverRecordsRemoved = 0;
    const erasePurgeLeftoversOnce = () => {
      const sweep = sweepPurgeLeftovers(connection);
      if (sweep.status === "swept" && sweep.recordsRemoved + sweep.textsRemoved > 0) {
        leftoverRecordsRemoved = sweep.recordsRemoved;
        console.warn(
          `Octant removed ${sweep.recordsRemoved} record(s) and ${sweep.textsRemoved} checkout text(s) that earlier thread purges left behind.`,
        );
      }
      // After the records are gone, so a text only they named is unnamed now.
      const unnamed = sweepUnnamedCheckoutText(connection);
      if (unnamed.status === "swept" && unnamed.textsRemoved > 0) {
        console.warn(
          `Octant removed ${unnamed.textsRemoved} old checkout text(s) that no record names any more.`,
        );
      }
    };
    const rebuildProjectionsOnce = () => {
      projectionsRebuilt = true;
      // A rebuild cannot replay what a purge left of a thread that is gone.
      erasePurgeLeftoversOnce();
      const rebuildHead = journal.headSequence();
      startProgress?.report("rebuilding", 0, rebuildHead);
      rebuildAll({
        connection,
        journal,
        projections,
        clock,
        onProgress: (sequence) => startProgress?.report("rebuilding", sequence, rebuildHead),
      });
      console.warn("Octant rebuilt its projections from the journal at startup.");
    };
    try {
      const allProjections = projections.all();
      const catchUpHead = journal.headSequence();
      startProgress?.report("catching-up", 0, catchUpHead);
      for (const projection of allProjections) {
        const startedAt = performance.now();
        try {
          catchUpProjection({
            connection,
            journal,
            projection,
            clock,
            onProgress: (sequence) => startProgress?.report("catching-up", sequence, catchUpHead),
          });
        } catch (error) {
          // A derived view that cannot apply an event stays quarantined and
          // held behind it, as it does when an append hits the same failure;
          // no command reads it, so it does not stop the host from starting.
          if (!(projection.derived === true && error instanceof ProjectionQuarantined)) throw error;
        }
        projectionCatchUp.push({
          projection: projection.name,
          durationMs: Math.max(0, performance.now() - startedAt),
        });
      }
    } catch (error) {
      if (!(error instanceof CheckpointAheadOfJournal || error instanceof ProjectionQuarantined))
        throw error;
      rebuildProjectionsOnce();
    }
    // After catch-up so heads and the checkout projection are current, and
    // before restart reconciliation so its append continues from the compacted
    // head rather than racing the renumbering.
    const checkoutCompaction = compactSupersededCheckoutObservations(connection);
    if (checkoutCompaction.eventsRemoved > 0) {
      console.warn(
        `Octant journal compaction removed ${checkoutCompaction.eventsRemoved} superseded checkout observation(s) across ${checkoutCompaction.checkoutsCompacted} checkout(s).`,
      );
    }
    // The pages a Browser pane held and then ended leave here and nowhere else:
    // no deletion at run time may clear the verification watermark.
    const pageCompaction = compactClosedBrowserPages(connection);
    // Superseded person memory leaves here too, for the same reason: a run
    // never erases it, because that would clear the watermark.
    const memoryCompaction = compactSupersededPersonMemory(connection);
    // Whole aggregates leave (an ended page with both of its events, a
    // superseded cut, digest or mark with its only one, a purged thread's
    // record before a rebuild above), so every row that
    // stays is the row the scan decoded: their deletion clears the watermark
    // (migration 96) and this start records it again at the head that is left.
    // Checkout compaction cuts single events out of aggregates that stay, so it
    // leaves the clearing.
    const wholeAggregateEventsRemoved =
      pageCompaction.eventsRemoved + memoryCompaction.eventsRemoved + leftoverRecordsRemoved;
    const compaction = { eventsRemoved: checkoutCompaction.eventsRemoved };
    const recordedHead = wholeAggregateEventsRemoved === 0 ? scannedHead : journal.headSequence();
    if (
      compaction.eventsRemoved === 0 &&
      fingerprint !== undefined &&
      (recordedHead !== verifiedThrough || wholeAggregateEventsRemoved > 0)
    ) {
      // Only a scan that found the journal compatible and left its rows
      // untouched may move the watermark; a start that rewrote rows leaves the
      // deletion's clearing in place. The status check below clears it
      // again if it refuses the start, so a refused tail is never skipped.
      recordJournalWatermark(connection, fingerprint, recordedHead, clock());
    }
    // The status inspection trusts rows at or below the watermark only while
    // they are the same rows the earlier start verified.
    const statusVerifiedThrough =
      compatibility.compatible && compaction.eventsRemoved === 0 ? verifiedThrough : 0;
    // Before the restart reconciliation, which would add to a purged thread's
    // runtime work, and before the session sweep, which keeps a session that
    // such a thread's leftover request still names.
    erasePurgeLeftoversOnce();
    // Before any service can start a provider session, so no live session
    // can still be waiting to journal its record.
    const sessionSweep = sweepUnrecordedSessionData(connection);
    if (
      sessionSweep.status === "swept" &&
      sessionSweep.resumeIdentitiesRemoved + sessionSweep.transcriptsRemoved > 0
    ) {
      console.warn(
        `Octant removed ${sessionSweep.resumeIdentitiesRemoved} Claude resume identit(ies) and ${sessionSweep.transcriptsRemoved} Octant Harness transcript(s) that no thread or child run records.`,
      );
    }
    const checkoutTurnsCutOffByRestart = reconcileCheckoutThreadRestart({
      connection,
      journal,
      reconciledAt: clock(),
    });

    // quick_check only for a start that has no trusted watermark to lean on (a
    // new build's first start, or a migrating one). A start that trusted a
    // watermark and then found its tail suspicious falls back to the full
    // check, so index damage cannot pass into a projection rebuild.
    const startIntegrityCheck = statusVerifiedThrough === 0 ? "quick" : "full";
    let status = databaseStatus({
      connection,
      journal,
      projections,
      compatibility,
      verifiedThrough: statusVerifiedThrough,
      integrityCheck: startIntegrityCheck,
    });
    // Lagging, inconsistent or quarantined projections over a journal that
    // decodes and passes the integrity check are rebuilt from it. A previously
    // quarantined event can also become readable after a compatible upcast
    // ships, since quarantine is projection state, not journal authority. A
    // genuinely invalid event quarantines again during replay and the check
    // below still fails closed without changing the journal.
    if (
      status.state !== "current" &&
      status.integrity === "ok" &&
      compatibility.compatible &&
      !projectionsRebuilt &&
      damageIsProjectionOnly(
        verifyDatabase({
          connection,
          journal,
          projections,
          compatibility,
          integrityCheck: startIntegrityCheck,
        }),
      )
    ) {
      rebuildProjectionsOnce();
      status = databaseStatus({
        connection,
        journal,
        projections,
        compatibility,
        verifiedThrough: statusVerifiedThrough,
        integrityCheck: startIntegrityCheck,
      });
    } else if (status.heldDerivedViews !== undefined && status.integrity === "ok") {
      // A held view that catch-up brought to the head (a fixed build applied
      // the event it failed on) still has its quarantine row, which would
      // hold it again at the next append. Only a rebuild retires the row.
      const caughtUp = status.projections.filter(
        (projection) => projection.lag === 0 && status.heldDerivedViews?.includes(projection.name),
      );
      for (const { name } of caughtUp) {
        const projection = projections.get(name);
        if (projection === undefined) continue;
        try {
          rebuildProjection({ connection, journal, projection, clock });
        } catch (error) {
          if (!(error instanceof ProjectionQuarantined)) throw error;
        }
      }
      if (caughtUp.length > 0) {
        status = databaseStatus({
          connection,
          journal,
          projections,
          compatibility,
          verifiedThrough: statusVerifiedThrough,
          integrityCheck: startIntegrityCheck,
        });
      }
    }
    if (status.heldDerivedViews !== undefined) {
      console.warn(
        `Octant derived view(s) ${status.heldDerivedViews.join(", ")} are quarantined; run db:rebuild after updating to repair them.`,
      );
    }
    if (status.state !== "current" || status.integrity !== "ok") {
      clearJournalWatermark(connection);
      throw new PersistenceStartupFailed({
        category: "recovery-required",
        message: "Octant storage requires recovery before startup.",
        recovery: "store-damaged",
      });
    }
    // Only a store that just passed its checks takes this write, so a refused
    // start leaves its journal as it found it.
    if (releaseInheritedGitRequirement({ connection, journal, now: clock() })) {
      status = databaseStatus({
        connection,
        journal,
        projections,
        compatibility,
        verifiedThrough: statusVerifiedThrough,
        sqliteIntegrity: "ok",
      });
    }
    // Readiness gates answer from the latest inspection and never start one.
    // A fresh inspection runs SQLite's integrity check and walks every journal
    // row, and every service calls `status()` before every read: run each
    // time, a CPU profile put a third of all server time here, and even a
    // re-inspection every 10 s held the event loop for 0.9 to 1.7 s on a
    // 32,000-row journal, stalling an open window's reads every ten seconds.
    // Only this process writes the store, and everything that changes what an
    // inspection finds (migration, recovery, a restored backup) runs at
    // startup or offline, so the startup inspection stays the answer.
    // Diagnostics that must look again pass `fresh`, and the gates then
    // follow what that inspection found.
    let inspectedStatus = status;
    publishedHead = status.journalHead;
    startProgress?.clear();
    // Last, after migration, repair and every startup write: nothing above
    // restores, rebuilds or imports into the store while it runs. Restore,
    // rebuild and import otherwise run only in maintenance commands, which
    // refuse a store the host has open.
    const storeWorker = startStoreWorker({
      connection,
      databasePath: store.databasePath,
      ...(windows === undefined ? {} : { platform: "win32" as const }),
    });
    // A status, host diagnostics and a backup report the search views' lag
    // (`pendingDerivedViews`) rather than refuse over it: the flush retries on
    // its own, and the next start's catch-up applies what it could not.
    const flushDerivedViewsForDiagnostics = () => {
      try {
        journal.flushDerivedViews();
      } catch {
        // The lag shows in the status this flush was for.
      }
    };
    // A fresh inspection and a backup are awaited and read no batched table,
    // so they let the event loop turn between chunks of a long backlog.
    const flushDerivedViewsYieldingForDiagnostics = () =>
      journal.flushDerivedViewsYielding().catch(() => {
        // The lag shows in the status this flush was for.
      });
    const createVerifiedBackupNow = async (label: string) => {
      if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(label)) {
        throw new StoreBackupFailed({ operation: "create" });
      }
      const backupPath = backupPathFor(store.databasePath, label);
      if (storeWorker.state() === "ready") {
        const onWorker = await createStoreBackupOnWorker({
          dataDirectory: store.directory,
          backupPath,
          worker: backupWorker(storeWorker),
        });
        // A worker that exited mid-backup leaves the host to take it.
        if (onWorker !== "unavailable") return { ...onWorker, path: backupPath };
      }
      const receipt = createStoreBackup({
        connection,
        dataDirectory: store.directory,
        backupPath,
        ...(windows === undefined ? {} : { windowsFiles: windows.files }),
      });
      return { ...receipt, path: backupPath };
    };
    // One backup at a time, as when they ran on the host thread. Two that
    // overlapped on the worker wrote and checked the same snapshot path: both
    // were refused, or one put an empty store in place of the other's.
    let earlierBackups: Promise<unknown> = Promise.resolve();
    const listed = () => readListedThreadsWithCheckout(connection);
    const coordinators = () => readCheckoutCoordinatorThreads(connection);
    const navigationHead = connection.prepare(
      "SELECT coalesce(max(global_sequence), 0) AS sequence FROM event_journal",
    );
    const activity = () => readCheckoutThreadActivity(connection);
    const navigationPublished = () => {
      // A transaction publishes one append at a time. An earlier listener
      // already sees all its writes, including ones we have yet to invalidate.
      // Inside an open journal transaction the new head is unpublished too.
      const head = navigationHead.get() as { readonly sequence: number };
      return head.sequence === publishedHead;
    };
    return {
      dataDirectory: store.directory,
      connection,
      storeWorker,
      createVerifiedBackup: (label) => {
        const backup = earlierBackups.then(async () => {
          // The copy then holds no derived view behind its own journal; when
          // the flush fails, the next start's catch-up applies the copy's lag.
          await flushDerivedViewsYieldingForDiagnostics();
          return createVerifiedBackupNow(label);
        });
        earlierBackups = backup.catch(() => undefined);
        return backup;
      },
      journal,
      ...(fingerprint === undefined ? {} : { journalFingerprint: fingerprint }),
      takeScannedFolderTurns: () => {
        const scan = turns?.take();
        // A delete or rewrite clears the watermark even at an unchanged
        // head. Never reuse a partial scan, a repaired store or a stale view.
        if (
          scan?.throughSequence !== scannedHead ||
          fingerprint === undefined ||
          projectionsRebuilt ||
          compaction.eventsRemoved > 0 ||
          wholeAggregateEventsRemoved > 0 ||
          !compatibility.compatible ||
          readJournalWatermark(connection, fingerprint, journal.headSequence()) !== scannedHead
        )
          return undefined;
        return scan;
      },
      projections,
      agentRunProjection: runtime.agentRunProjection,
      canvasProjection: runtime.canvasProjection,
      automationProjection: runtime.automationProjection,
      githubCloneProjection: runtime.githubCloneProjection,
      imageJobProjection: runtime.imageJobProjection,
      videoJobProjection: runtime.videoJobProjection,
      scriptedWorkflowProjection: runtime.scriptedWorkflowProjection,
      desktopLeaseProjection: runtime.desktopLeaseProjection,
      replicaMembershipProjection: runtime.replicaMembershipProjection,
      replicaArtifactProjection: runtime.replicaArtifactProjection,
      readShellSettings: () => readShellSettings(connection),
      readThreadFolderState: (mode) => readThreadFolderState(connection, mode),
      readThreadReadPositions: (mode) => readThreadReadPositions(connection, mode),
      readWindowWorkspace: (windowId) => readWindowWorkspace(connection, windowId),
      readWindowWorkspaces: () => readWindowWorkspaces(connection),
      readEnvironmentPresentation: (windowId) => readEnvironmentPresentation(connection, windowId),
      readProject: (projectId) => readProject(connection, projectId),
      readProjects: (filter) => readProjects(connection, filter),
      searchProjects: (query, filter) => searchProjects(connection, query, filter),
      readMemoryEntry: (projectId, entryId) => readMemoryEntry(connection, projectId, entryId),
      readProjectMemory: (projectId) => readProjectMemory(connection, projectId),
      readProviderInstance: (instanceId) => readProviderInstance(connection, instanceId),
      readProviderInstances: () => readProviderInstances(connection),
      readThreadNativeSetup: (threadId) => readThreadNativeSetup(connection, threadId),
      readRemovedProviderInstanceIds: () => readRemovedProviderInstanceIds(connection),
      readProviderDefaults: () => readProviderDefaults(connection),
      readProviderCatalog: (instanceId) => readProviderCatalog(connection, instanceId),
      readProviderCatalogs: () => readProviderCatalogs(connection),
      readFolderlessSettings: () => readFolderlessSettings(connection),
      readThread: (threadId) => readThread(connection, threadId),
      readThreads: (routes) => listThreadSnapshots(connection, routes),
      readThreadWithoutFolder: (threadId) => readThreadWithoutFolder(connection, threadId),
      readThreadsWithoutFolder: () => readThreadsWithoutFolder(connection),
      readArchivedThreadsWithoutFolder: (options) =>
        readArchivedThreadsWithoutFolder(connection, options),
      readFolderlessThreadNavigation: (options) =>
        readFolderlessThreadNavigation(connection, options),
      readFolderlessThreadView: (threadId) => readFolderlessThreadView(connection, threadId),
      readFolderlessThreadWindow: (threadId, request) =>
        readFolderlessThreadWindow(connection, threadId, request),
      readFolderlessContent: (contentId) => readFolderlessContent(connection, contentId),
      readFolderlessAttempt: (attemptId) => readFolderlessAttempt(connection, attemptId),
      searchFolderlessThreads: (query) => searchFolderlessThreads(connection, query),
      searchFolderlessTranscript: (query, excludeThreadIds) =>
        searchFolderlessTranscript(connection, query, excludeThreadIds ?? new Set()),
      readPendingFolderlessPurges: () => readPendingFolderlessPurges(connection),
      readThreadCheckpoint: (checkpointId) => readThreadCheckpoint(connection, checkpointId),
      readThreadCheckpoints: (threadId) => readThreadCheckpoints(connection, threadId),
      readProductFeedbackNote: (noteId) => readProductFeedbackNote(connection, noteId),
      readProductFeedbackNotes: (threadId) => readProductFeedbackNotes(connection, threadId),
      readRunningProjectTerminals: () => readRunningProjectTerminals(connection),
      readOpenRemoteServerGrants: () => readOpenRemoteServerGrants(connection),
      readCheckoutSettings: () => readCheckoutSettings(connection),
      readThemeSettings: () => readThemeSettings(connection),
      readThreadWithCheckout: (threadId) => readThreadWithCheckout(connection, threadId),
      readRoutesForThreadId: (threadId) => readRoutesForThreadId(connection, threadId),
      readThreadRoutes: (threadIds) => readThreadRoutes(connection, threadIds),
      readThreadsWithCheckout: () => readThreadsWithCheckout(connection),
      readCheckoutCoordinatorThreads: () =>
        navigationPublished()
          ? keptRowsOf(connection).threads.list("coordinator", connection, coordinators)
          : coordinators(),
      readListedThreadsWithCheckout: (scope) =>
        scope === "navigation" && navigationPublished()
          ? keptRowsOf(connection).threads.list("navigation", connection, listed)
          : listed(),
      readArchivedThreadsWithCheckout: (page) => readArchivedThreadsWithCheckout(connection, page),
      searchCheckoutTranscript: (query, visibleThreadIds) =>
        searchCheckoutTranscript(connection, query, visibleThreadIds),
      searchThreads: (query, visible, limit, order) =>
        searchThreads(connection, query, visible, limit, order),
      readOpenCoordinatorProposerIds: () => readOpenCoordinatorProposerIds(connection),
      readCheckoutPlannerThreadId: (projectId) => {
        const designation = readCodePlannerDesignation(connection, projectId);
        return designation?.kind === "designated" ? designation.plannerThreadId : undefined;
      },
      readCheckoutThreadActivity: () =>
        navigationPublished()
          ? keptRowsOf(connection).navigationActivity.navigation(connection, activity)
          : activity(),
      readCheckoutThreadActivityTime: (threadId) =>
        readCheckoutThreadActivityTime(connection, threadId),
      readCodeCheckout: (checkoutId) => readCodeCheckout(connection, checkoutId),
      readCodeCheckoutAggregateVersion: (checkoutId) =>
        readCodeCheckoutAggregateVersion(connection, checkoutId),
      readCodeCheckouts: () => readCodeCheckouts(connection),
      readCodeFileReference: (fileId) => readCodeFileReference(connection, fileId),
      readCodeFileReferences: (threadId) => readCodeFileReferences(connection, threadId),
      readCodeFileReferencesByContentId: (contentId) =>
        readCodeFileReferencesByContentId(connection, contentId),
      readCheckoutRuntimeWorkAggregateVersion: (workId) =>
        readCheckoutRuntimeWorkAggregateVersion(connection, workId),
      readCheckoutRuntimeWork: (workId) => readCheckoutRuntimeWork(connection, workId),
      readCheckoutRuntimeWorks: (threadId) => readCheckoutRuntimeWorks(connection, threadId),
      readCheckoutRuntimeWorksForThreads: (threadIds) =>
        readCheckoutRuntimeWorksForThreads(connection, threadIds),
      readCodeCheckoutsById: (checkoutIds) => readCodeCheckoutsById(connection, checkoutIds),
      checkoutTurnsCutOffByRestart,
      readWaitingCheckoutTurns: () => readWaitingCheckoutTurns(connection),
      readCheckoutThreadsWithUnconfirmedRemoteSteps: () =>
        readCheckoutThreadsWithUnconfirmedRemoteSteps(connection),
      readCodeReviewFinding: (findingId) => readCodeReviewFinding(connection, findingId),
      readCodeReviewFindings: (threadId) => readCodeReviewFindings(connection, threadId),
      readCheckoutThreadView: (threadId) => readCheckoutThreadView(connection, threadId),
      readZenSpace: (spaceId) => loadZenSpace(connection, spaceId),
      readZenSpaceByWindowId: (windowId) => loadZenSpaceByWindowId(connection, windowId),
      readZenSpaces: () => loadZenSpaces(connection),
      readAgentProfile: (profileId) => readAgentProfile(connection, profileId),
      readAgentProfileBinding: (profileId) => readAgentProfileBinding(connection, profileId),
      readAgentProfiles: () => readAgentProfiles(connection),
      readProfilesForScope: (scopeKind, scopeRef) =>
        readProfilesForScope(connection, scopeKind, scopeRef),
      status: (statusOptions) => {
        if (statusOptions?.fresh === true) {
          flushDerivedViewsForDiagnostics();
          inspectedStatus = databaseStatus({ connection, journal, projections });
        }
        return inspectedStatus;
      },
      inspectStatus: async () => {
        await flushDerivedViewsYieldingForDiagnostics();
        const [check, compatibility] = await Promise.all([
          storeWorker.run({ kind: "integrity-check", check: "full" }),
          journal.inspectCompatibilityYielding(),
        ]);
        inspectedStatus = databaseStatus({
          connection,
          journal,
          projections,
          compatibility,
          // Without a worker's answer the check runs here, as it always did,
          // and a statement that fails throws to the caller as before.
          ...(check.status === "done" && check.result.kind === "integrity-check"
            ? { sqliteIntegrity: check.result.integrity }
            : {}),
        });
        return inspectedStatus;
      },
      projectionCatchUp,
    };
  } catch (error) {
    startProgress?.clear();
    connection.close();
    throw error;
  }
}

function backupWorker(storeWorker: StoreWorker): BackupWorker {
  return {
    vacuumInto: async (path) => {
      const run = await storeWorker.run({ kind: "vacuum-into", path });
      return run.status === "done" ? "done" : run.status;
    },
    inspectBackup: async (path) => {
      const run = await storeWorker.run({ kind: "inspect-backup", path });
      if (run.status !== "done") return run.status;
      return run.result.kind === "inspect-backup" ? run.result.facts : "failed";
    },
  };
}

function redactStartupFailure(error: unknown): PersistenceStartupFailed {
  if (error instanceof PersistenceStartupFailed) return error;
  if (
    error instanceof MigrationChecksumMismatch ||
    error instanceof MigrationHistoryMismatch ||
    error instanceof DatabaseVersionTooNew ||
    error instanceof MigrationFailed ||
    error instanceof MigrationDowngradeRefused ||
    error instanceof MigrationInterruptedRestored
  ) {
    return new PersistenceStartupFailed({
      category: "migration-incompatible",
      message: "Octant cannot use this database migration state.",
    });
  }
  if (
    error instanceof StoreBackupFailed ||
    error instanceof StoreRestoreFailed ||
    error instanceof BackupVerificationFailed ||
    error instanceof DataLifecycleOperationFailed ||
    error instanceof PathOutsideDataDirectory
  ) {
    return new PersistenceStartupFailed({
      category: "recovery-required",
      message: "Octant storage requires recovery before startup.",
      recovery: "store-damaged",
    });
  }
  if (error instanceof ProjectionQuarantined || error instanceof CheckpointAheadOfJournal) {
    return new PersistenceStartupFailed({
      category: "recovery-required",
      message: "Octant storage requires recovery before startup.",
      recovery: "store-damaged",
    });
  }
  if (error instanceof ProjectionStorageFailed) {
    return storageFailure(error.category);
  }
  const sqliteFailure = classifySqliteFailure(error);
  return storageFailure(sqliteFailure === "write-race" ? "busy" : "unavailable", error);
}

function storageFailure(
  category: "busy" | "unavailable",
  cause?: unknown,
): PersistenceStartupFailed {
  return category === "busy"
    ? new PersistenceStartupFailed({
        category: "storage-busy",
        message: "Octant storage is busy; retry after other work stops.",
      })
    : new PersistenceStartupFailed({
        category: "storage-unavailable",
        message: withStartupFailureReason("Octant storage is unavailable.", cause),
      });
}
