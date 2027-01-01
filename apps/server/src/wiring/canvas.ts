import type { ArtifactStoragePort } from "../canvas/artifactStoragePort";
import { wireArtifactDelivery } from "./artifactDelivery";
import { THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { type FolderBoundRoute, type ThreadStream } from "@octant/contracts/thread-route";
import { readToolEnabledThreadWithoutFolder } from "../folderless/folderlessToolAuthority";
import { resolveCodeCheckoutRoot } from "../checkout/codeCheckoutRootResolver";
import type { ExternalLinkedWorktreeBinding } from "../checkout/externalLinkedWorktreeStore";
import type { LoadedManagedWorktreeSet } from "../checkout/managedWorktreeSetReceiptStore";
import type { RepositoryIdentityObservation } from "../checkout/repositoryIdentity";
import { randomUUID } from "node:crypto";
import { homedir, networkInterfaces } from "node:os";
import { join } from "node:path";
import {
  CANVAS_DESIGN_ASSET_MAX_BYTES,
  CANVAS_REFRESH_MAX_SKILL_OPTIONS,
  type CanvasId,
  type CanvasRefreshRequest,
  type CanvasRefreshSkill,
  type CanvasWorkspaceScope,
  decodeCanvasDefinition,
  decodeAgentRunId,
  decodeBrowserThreadId,
  decodeCanvasId,
  decodeThreadId,
  decodeProjectId,
  type EventActor,
  LOCAL_HOST_ID,
  type ThreadRoute,
  type ProjectId,
  ThreadCreationRootId,
  type UtcTimestamp,
  type VideoJob,
  type VideoJobId,
} from "@octant/contracts";
import type { StandaloneSkillRecord } from "@octant/contracts/extensions";
import { Schema } from "effect";
import { liveWorkFilesystem } from "../folder/workFilesystemPort";
import { MAX_FOLDERLESS_ATTACHMENT_BYTES } from "../folderless/folderlessAttachmentStore";
import { MAX_CODE_FILE_BODY_SIZE } from "../checkoutThreadRoutes";
import { GitObservationPort } from "../checkout/gitObservationPort";
import { GitMutationPort } from "../checkout/gitMutationPort";
import { GitService } from "../checkout/gitService";
import { createGhGistCreationPort } from "../github/gistCreationPort";
import { createAgentRunForestCanvasSnapshot } from "../agentRun/agentRunCanvasSnapshot";
import type { AgentRunRouteDependencies } from "../agentRun/agentRunRoutes";
import { DEFAULT_FOLDER_ARTIFACTS_SUBFOLDER, effectiveDefaultFolder } from "../defaultFolder";
import { createArtifactLibraryRouteHandler } from "../artifactLibraryRoutes";
import { createArtifactMirrorRouteHandler } from "../artifactMirrorRoutes";
import { ArtifactLibraryService } from "../canvas/artifactLibraryService";
import { copyClaudePageToCanvas } from "../canvas/claudePageCanvasCopy";
import { createCanvasRouteHandler, resolveCanvasActiveContext } from "../canvasRoutes";
import { CanvasEventStore } from "../canvas/canvasEventStore";
import { canvasProjectFileRoot } from "../canvas/canvasProjectFileRoot";
import {
  canvasOutsideContentWriters,
  isSharedArtifactWriter,
  markCanvasReader,
} from "../canvas/canvasOutsideContentMark";
import { CanvasVersionImageStore } from "../canvas/canvasVersionImages";
import type { CanvasProjectionEntry } from "../canvas/canvasProjection";
import { CanvasService, type CanvasServiceDependencies } from "../canvas/canvasService";
import { CanvasChoiceAnswerService } from "../canvas/canvasChoiceAnswerService";
import { CanvasCommentService } from "../canvas/canvasCommentService";
import { CanvasSuggestionStore } from "../canvas/canvasSuggestionStore";
import { CanvasTagService, MediaArtifactTagService } from "../canvas/canvasTagService";
import type { VideoRouteHandler } from "../video/videoRoutes";
import { CanvasShareEventStore } from "../canvas/canvasShareEventStore";
import { CanvasShareService } from "../canvas/canvasShareService";
import { CanvasExportEventStore } from "../canvas/canvasExportEventStore";
import { CanvasExportService, type CanvasShareImagesVersion } from "../canvas/canvasExportService";
import { CanvasPublicShareService } from "../canvas/canvasPublicShareService";
import {
  createHttpCanvasPublicShareServicePort,
  type CanvasPublicShareConnect,
} from "../canvas/canvasPublicShareServicePort";
import { makeCanvasPublicShareSecretBrokerClient } from "../providers/credentialBrokerClient";
import { createCanvasRefreshSourceResolver } from "../canvas/canvasRefreshSourceResolver";
import { readCanvasRefreshFile, resolveCanvasRefreshFile } from "../canvas/canvasRefreshFileRead";
import type {
  CanvasDesignAssetResolution,
  CanvasDefinition,
  CanvasDesignBlock,
  CanvasProvenance,
  CanvasVersion,
} from "@octant/contracts/canvas";
import { CanvasDesignRunTickets } from "../canvas/canvasDesignPage";
import { isInItsOwnThread, type CanvasEnclosedCopies } from "../canvas/canvasEnclosedCopies";
import { CanvasEnclosureCollector } from "../canvas/canvasEnclosureCollector";
import { CanvasEnclosureStore } from "../canvas/canvasEnclosureStore";
import { CanvasKeptImageStore } from "../canvas/canvasKeptImageStore";
import { CanvasShareImageStore } from "../canvas/canvasShareImageStore";
import { sniffGeneratedImageMediaType } from "../image/generatedImageStore";
import { CanvasNetworkAccessService } from "../canvas/canvasNetworkAccessService";
import { CanvasNetworkProxy } from "../canvas/canvasNetworkProxy";
import { DesignSystemFiles, designSystemFolders } from "../designSystems/designSystemFiles";
import {
  projectCanvasBrand,
  resolveCanvasDesignSystem,
} from "../designSystems/designSystemContext";
import {
  type CanvasDesignAssetPorts,
  type CanvasDesignAssetVersionContext,
  readCanvasDesignAssetFile,
  resolveCanvasDesignAssets,
  resolveCanvasShareImages,
} from "../canvas/canvasDesignAssets";
import { CanvasLibraryService } from "../canvas/canvasLibraryService";
import {
  createCanvasFontCatalogService,
  type CanvasDesignFontResolutionTarget,
} from "../canvas/canvasFontCatalogService";
import { createCanvasMapTileService } from "../canvas/canvasMapTileService";
import { resolveConfinedPath } from "../preview/previewTargetRegistry";
import { isProtectedSecretPath } from "../process/secretGuard";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { ArtifactMirrorEventStore } from "../canvas/artifactMirrorEventStore";
import {
  createArtifactMirrorFilePort,
  isInsideHomeDirectory,
  realPathThroughExistingAncestors,
} from "../canvas/artifactMirrorFilePort";
import { createArtifactMirrorCommitPort } from "../canvas/artifactMirrorCommitPort";
import { ArtifactMirrorService } from "../canvas/artifactMirrorService";
import { createCanvasExportFilePort } from "../canvas/canvasExportFilePort";
import { CanvasExportFolderService } from "../canvas/canvasExportFolderService";
import {
  canvasExportTargetBindings,
  type CanvasExportTargetRegistration,
} from "../canvas/canvasExportTargets";
import { createSharehtmlPort } from "../canvas/sharehtmlPort";
import {
  authorizeCanvasInventoryAccess,
  folderlessThreadHoldsCanvas as threadLifecycleHoldsCanvas,
  classifyThreadOwnedCanvasTab,
  defaultShellSettings,
} from "@octant/domain";
import { type CanvasAgentToolPort, createChildCanvasAgentTools } from "../canvas/canvasAgentTools";
import { loadChildCanvasWorkspace } from "../canvas/childCanvasWorkspace";
import { effectiveAgentRunExecutionTarget } from "@octant/domain/agent-run-policy";
import { canvasVideoName } from "@octant/domain/canvas-enclosures";
import type { ConnectLibraryService } from "../connect/library/connectLibraryService";
import type { ConnectSharedService } from "../connect/shared/connectSharedService";
import { createCanvasPreviewService } from "../canvas/canvasPreviewService";
import { createPlaywrightCanvasPreviewRenderer } from "../canvas/canvasPreviewRenderer";
import {
  ReplicaArtifactSyncService,
  replicaSyncedLibraryEntries,
} from "../replica/replicaArtifactSyncService";
import { replicaVersionsBefore } from "../replica/replicaArtifactProjection";
import type { ReplicaMembershipState } from "../replica/replicaMembershipProjection";
import { localArtifactSyncFacts } from "../replica/syncedArtifactService";
import { resolveWebAssetsPath } from "../webAssetsPath";
import type { ProvidersWiring } from "./providers";
import type { ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { FoundationsWiring } from "./foundations";
import type { AgentRunsWiring } from "./agentRuns";
import type { IntegrationsWiring } from "./integrations";
import type { WorkspaceWiring } from "./workspace";
import type { CheckoutThreadWiring } from "./checkoutThreads";

/**
 * Whether a Canvas's owning folder or checkout thread is in Plan mode. Chat has no
 * Plan mode; missing threads return false here while other authority checks
 * refuse missing threads separately.
 */
export function isCanvasProvenanceInPlanMode(input: {
  readonly provenance: Pick<CanvasProvenance, "mode" | "threadId">;
  readonly readThreadWithFolderGrant: (threadId: string) => { readonly access: string } | undefined;
  readonly readThreadWithCheckout: (
    threadId: string,
  ) => { readonly executionPolicy: string } | undefined;
}): boolean {
  const { provenance } = input;
  if (provenance.mode === THREAD_ROUTE.folder) {
    return input.readThreadWithFolderGrant(String(provenance.threadId))?.access === "plan";
  }
  if (provenance.mode !== THREAD_ROUTE.checkout) return false;
  return input.readThreadWithCheckout(String(provenance.threadId))?.executionPolicy === "plan";
}

/**
 * Does a Canvas's refresh request stand in the scope of this skill record?
 *
 * A Project-root skill carries no thread scope for a client to echo, so its
 * Project is checked against the Canvas itself: another Project's Canvas, or
 * a Chat Canvas, never sees it.
 */
export function sameCanvasSkillScope(
  record: Pick<StandaloneSkillRecord, "scope" | "projectScope">,
  recipeScope: CanvasRefreshSkill["scope"],
  request: Pick<CanvasRefreshRequest, "mode" | "workspace" | "originThreadId">,
): boolean {
  const projectScope = record.projectScope;
  if (
    projectScope !== undefined &&
    (projectScope.mode !== request.mode ||
      request.workspace.projectId === null ||
      String(projectScope.projectId) !== String(request.workspace.projectId))
  ) {
    return false;
  }
  const recordScope = record.scope;
  if (recordScope === undefined) return recipeScope === undefined;
  if (recipeScope === undefined || recipeScope.mode !== request.mode) return false;
  return (
    recordScope.mode === recipeScope.mode &&
    String(recordScope.projectId) === String(recipeScope.projectId) &&
    String(recordScope.threadRef) === String(recipeScope.threadRef) &&
    String(recipeScope.projectId) === String(request.workspace.projectId) &&
    String(recipeScope.threadRef) === String(request.originThreadId)
  );
}

export type CanvasDependencies = Pick<ServerStart, "options" | "persistence"> &
  Pick<AuthorityWiring, "agentRunPersistence" | "browserCaptures" | "windowAuthorityStore"> &
  Pick<
    AgentRunsWiring,
    "contributeChildTools" | "managedWorktreeReceipts" | "managedWorktreeSetReceipts"
  > &
  Pick<
    IntegrationsWiring,
    "gistConnection" | "githubIntegrationIsEffective" | "threadOutsideContentMarks"
  > &
  Pick<WorkspaceWiring, "projectService" | "shellService"> &
  Pick<CheckoutThreadWiring, "folderBrowseService"> &
  Pick<
    ProvidersWiring,
    "textDataDirectory" | "extensionApiService" | "imageJobService" | "videoJobService"
  > &
  Pick<
    FoundationsWiring,
    | "codeRepository"
    | "externalLinkedWorktrees"
    | "providerRuntimeRegistry"
    | "workArtifactProjection"
    | "folderThreadProjection"
  > & {
    readonly storage?: ArtifactStoragePort;
    /** Late-bound clip ticket issuer from `videoRoutes`. */
    readonly issueVideoClipTicket?: VideoRouteHandler["issueClipTicket"];
    /**
     * Every page a folder or checkout thread published to claude.ai, for the
     * Artifacts library. Wired after Work and Code exist; read per listing.
     */
    readonly claudePublishes?: NonNullable<
      ConstructorParameters<typeof ArtifactLibraryService>[0]["claudePublishes"]
    >;
    /** Wired after Work and Code exist; read only when a request asks. */
    readonly findPublishedSnapshot?: NonNullable<
      Parameters<typeof createCanvasRouteHandler>[0]["findPublishedSnapshot"]
    >;
    /** Wired after Chat, Work and Code exist; read only when a window asks for an app. */
    readonly findConnectorApp?: NonNullable<
      Parameters<typeof createCanvasRouteHandler>[0]["findConnectorApp"]
    >;
    /** Wired after Chat, Work and Code exist; read only when a paired device asks. */
    readonly threadReadAuthority?: NonNullable<
      Parameters<typeof createCanvasRouteHandler>[0]["threadReadAuthority"]
    >;
    /**
     * The names this host's own listeners answer to, which a Canvas page's
     * proxy never fetches from. Wired after the remote listener exists; read
     * on every proxied request.
     */
    readonly canvasNetworkOwnHosts?: () => ReadonlyArray<string>;
  };

export function wireCanvas(deps: CanvasDependencies) {
  const {
    agentRunPersistence,
    browserCaptures,
    textDataDirectory,
    codeRepository,
    contributeChildTools,
    extensionApiService,
    externalLinkedWorktrees,
    folderBrowseService,
    gistConnection,
    githubIntegrationIsEffective,
    imageJobService,
    videoJobService,
    managedWorktreeReceipts,
    managedWorktreeSetReceipts,
    options,
    persistence,
    projectService,
    providerRuntimeRegistry,
    shellService,
    threadOutsideContentMarks,
    windowAuthorityStore,
    workArtifactProjection,
    folderThreadProjection,
  } = deps;

  // A version written while its thread, or the child writing it, is marked
  // with outside content makes the Canvas carry that mark, whoever reads it
  // later and whatever a person clears on the writer afterwards.
  const canvasEventStore = new CanvasEventStore({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    writerMarked: threadOutsideContentMarks.isMarked,
  });
  // Versions taken from another computer before they recorded their own
  // author still name the thread they landed in, which a Clear exempts.
  try {
    canvasEventStore.carryAdoptedVersionWriters({
      versionIdsOf: (canvasId) =>
        persistence.canvasProjection
          .getById(decodeCanvasId(canvasId))
          ?.versions.map((version) => String(version.versionId)),
      occurredAt: new Date().toISOString() as UtcTimestamp,
    });
  } catch {
    // The next start tries again; a read refuses when the mark is unreadable.
  }
  // One server-owned Canvas authority, shared by every Canvas mutation
  // including sharing, so a share can never be admitted under weaker checks
  // than a revise or a refresh.
  // A text thread in no memory Project may own a Canvas of its own. Such a
  // Canvas is read wherever its thread is: a person's window in Chat may
  // reach it while the thread exists and is not being deleted, whatever
  // Project the window shows, because the thread itself has no Project
  // authority to match; an agent reaches it only from the thread that owns
  // it, since no Project makes it a neighbour's. Deleting the thread takes
  // the Canvas out of reach; the purge erases it with the thread. The shell
  // restores and opens such a Canvas's tab under the same lifecycle rule.
  const folderlessThreadHoldsCanvas = (threadId: string): boolean => {
    let thread;
    try {
      thread = readToolEnabledThreadWithoutFolder(persistence, decodeThreadId(threadId));
    } catch {
      return false;
    }
    return threadLifecycleHoldsCanvas(thread);
  };
  const authorizeCanvas: CanvasServiceDependencies["authorize"] = (entry, context, project) => {
    const provenance = entry.currentVersion.definition.provenance;
    if (provenance.projectId === null) {
      return (
        context.mode === THREAD_ROUTE.text &&
        (context.originThreadId === undefined ||
          context.originThreadId === String(provenance.threadId)) &&
        folderlessThreadHoldsCanvas(String(provenance.threadId))
      );
    }
    if (context.projectId === null || project === undefined || project.lifecycle !== "active") {
      return false;
    }
    let activeProjectId: ProjectId;
    try {
      activeProjectId = decodeProjectId(context.projectId);
    } catch {
      return false;
    }
    return (
      authorizeCanvasInventoryAccess({
        requestedProjectId: provenance.projectId,
        activeProjectId,
        activeMode: context.mode,
        projectMode: project.type,
      }) && provenance.mode === project.type
    );
  };
  // Resolved from the Canvas's own provenance and durable host state, so
  // the scope a client echoes is never the scope that authorizes it.
  // Takes only what it reads, so a caller that has a thread but no full
  // provenance — a hand-off, for one — derives its scope the same way
  // rather than building a parallel one.
  const resolveCanvasWorkspace = (provenance: {
    readonly mode: ThreadRoute;
    readonly threadId: string;
  }): import("@octant/contracts/canvas-cards").CanvasWorkspaceScope | undefined => {
    if (provenance.mode === THREAD_ROUTE.text) {
      const thread = readToolEnabledThreadWithoutFolder(persistence, provenance.threadId as never);
      if (thread === undefined || thread.lifecycle !== "active") return undefined;
      return { kind: THREAD_WORKSPACE.text, projectId: null };
    }
    if (provenance.mode === THREAD_ROUTE.folder) {
      const thread = folderThreadProjection.read(provenance.threadId as never);
      const project = thread === undefined ? undefined : persistence.readProject(thread.projectId);
      const revision =
        project?.type === THREAD_ROUTE.folder ? project.bindingHistory.at(-1) : undefined;
      if (
        thread === undefined ||
        thread.lifecycle !== "active" ||
        revision === undefined ||
        String(thread.bindingRevisionId) !== String(revision.revisionId)
      ) {
        return undefined;
      }
      return {
        kind: THREAD_WORKSPACE.folder,
        projectId: thread.projectId,
        rootId: Schema.decodeUnknownSync(ThreadCreationRootId)(revision.revisionId),
      };
    }
    const thread = persistence.readThreadWithCheckout(provenance.threadId as never);
    if (thread === undefined || thread.lifecycle !== "active") return undefined;
    const project = persistence.readProject(thread.projectId);
    const revision =
      project?.type === THREAD_ROUTE.checkout ? project.bindingHistory.at(-1) : undefined;
    const checkout = persistence.readCodeCheckout(thread.checkoutId);
    if (
      project?.type !== THREAD_ROUTE.checkout ||
      project.lifecycle !== "active" ||
      revision === undefined ||
      String(revision.revisionId) !== String(thread.bindingRevisionId) ||
      checkout === undefined ||
      checkout.availability !== "available"
    ) {
      return undefined;
    }
    return {
      kind: THREAD_WORKSPACE.checkout,
      projectId: thread.projectId,
      repositoryId: thread.repositoryId,
      bindingRevisionId: thread.bindingRevisionId,
      checkoutId: thread.checkoutId,
      verified: true,
    };
  };

  /**
   * The checkout an active checkout thread is bound to now: the Project's own
   * repository for an existing worktree, or a managed worktree only while
   * its ownership receipt still names this thread, checkout, and repository.
   * Undefined refuses.
   */
  const threadCheckoutRoot = (threadId: string, projectId: string): Promise<string | undefined> =>
    resolveThreadCheckoutRoot({
      threadId,
      projectId,
      readThreadWithCheckout: (id) => persistence.readThreadWithCheckout(id as never),
      readProject: (id) => persistence.readProject(id),
      readCodeCheckout: (id) => persistence.readCodeCheckout(id),
      loadManagedReceipt: (id) => managedWorktreeReceipts.load(id),
      loadManagedSetForThread: (id) => managedWorktreeSetReceipts.loadSetForThread(id),
      loadExternalLinkedWorktree: (id) => externalLinkedWorktrees.load(id),
      observeRepository: (root, signal) => codeRepository.observe(root, signal),
    });

  const threadProjectAssetRoot = async (input: {
    readonly mode: FolderBoundRoute;
    readonly projectId: string;
    readonly threadId: string;
  }): Promise<string | undefined> => {
    const { mode, projectId, threadId } = input;
    const workspace = resolveCanvasWorkspace({ mode, threadId });
    if (
      workspace?.kind === THREAD_WORKSPACE.checkout &&
      String(workspace.projectId) === projectId
    ) {
      return threadCheckoutRoot(threadId, projectId);
    }
    if (workspace?.kind === THREAD_WORKSPACE.folder && String(workspace.projectId) === projectId) {
      const project = persistence.readProject(workspace.projectId);
      if (project?.type === THREAD_ROUTE.folder && project.lifecycle === "active") {
        return project.binding.canonicalRoot;
      }
    }
    return undefined;
  };

  /**
   * Where a Canvas design's declared images are read from. Every call
   * re-derives authority from the Canvas version's provenance and durable
   * host state: a generated image only from a thread of the same Project,
   * a Work file only under the Project root while the thread is bound to its
   * current revision, and a Code file only under the thread's checkout.
   */
  // The pictures image blocks keep with their Project when an agent writes
  // them from a file, kept apart from the journal.
  const canvasKeptImages = new CanvasKeptImageStore(persistence.dataDirectory);
  const canvasDesignAssetPorts: CanvasDesignAssetPorts = {
    generatedImage: async ({ imageId, projectId, threadId, maximumBytes }) => {
      const job = imageJobService.completedJobFor(imageId);
      if (job === undefined) return { status: "unavailable", reason: "missing" };
      const artifact = job.artifacts.find(
        (candidate) => String(candidate.attachmentId) === String(imageId),
      );
      if (artifact === undefined) return { status: "unavailable", reason: "missing" };
      const owner =
        job.threadKind === "thread.text"
          ? readToolEnabledThreadWithoutFolder(persistence, job.scopeId as never)
          : job.threadKind === "thread.folder"
            ? folderThreadProjection.read(job.scopeId as never)
            : job.threadKind === "thread.checkout"
              ? persistence.readThreadWithCheckout(job.scopeId as never)
              : undefined;
      // The host-wide image library belongs to no Project, so no Canvas
      // reaches it through a design.
      if (owner === undefined) return { status: "unavailable", reason: "refused" };
      if (owner.lifecycle === "deleted" || owner.lifecycle === "deleting") {
        return { status: "unavailable", reason: "missing" };
      }
      // A Canvas owned by its thread reaches only images that thread made;
      // a Project Canvas reaches those of any thread in its Project.
      if (projectId === null) {
        if (job.threadKind !== "thread.text" || String(job.scopeId) !== threadId) {
          return { status: "unavailable", reason: "refused" };
        }
      } else if (owner.projectId === undefined || String(owner.projectId) !== projectId) {
        return { status: "unavailable", reason: "refused" };
      }
      if (artifact.size > maximumBytes) return { status: "unavailable", reason: "too-large" };
      // The attachment store throws when a finalized image's file is gone or
      // no longer matches its hash; that image is missing, and the design's
      // other assets still resolve.
      const read = await imageJobService
        .readArtifact(job.id, artifact.attachmentId)
        .catch(() => undefined);
      return read === undefined
        ? { status: "unavailable", reason: "missing" }
        : { status: "read", bytes: read.bytes };
    },
    browserCapture: async ({ captureId, threadId, maximumBytes }) => {
      // The service lists only the captures this thread kept, so another
      // thread's capture id is simply not found, and so is one already dropped.
      // A recording's video is no picture a design can draw; it is answered
      // as such without reading its bytes (capabilities reported honestly).
      const listed = browserCaptures
        .list(decodeBrowserThreadId(threadId))
        .find((capture) => capture.captureId === captureId);
      if (listed?.mime === "video/webm") return { status: "unavailable", reason: "not-an-image" };
      const kept = await browserCaptures
        .read(decodeBrowserThreadId(threadId), captureId)
        .catch(() => undefined);
      if (kept === undefined) return { status: "unavailable", reason: "missing" };
      if (kept.bytes.byteLength > maximumBytes) {
        return { status: "unavailable", reason: "too-large" };
      }
      return { status: "read", bytes: kept.bytes };
    },
    projectFile: async ({ mode, projectId, threadId, path, maximumBytes, unfitAt }) => {
      const root = await threadProjectAssetRoot({ mode, projectId, threadId });
      if (root === undefined) return { status: "unavailable", reason: "refused" };
      return await readCanvasDesignAssetFile({
        filesystem: liveWorkFilesystem,
        root,
        path,
        maximumBytes,
        pathRefused: isProtectedSecretPath,
        unfitAt,
      });
    },
    keptImage: (input) => canvasKeptImages.read(input),
  };
  // The pictures, videos and fonts that artifacts show, where the artifacts are
  // kept together with the person's other computers: this computer's own as
  // they were when a version was made, and those that came along from others.
  const canvasEnclosures = new CanvasEnclosureStore({
    folder: join(persistence.dataDirectory, "artifact-enclosures"),
  });
  const enclosedCopiesOf = (
    version: Pick<CanvasVersion, "canvasId" | "versionId"> | undefined,
  ): CanvasEnclosedCopies | undefined => {
    if (version === undefined) return undefined;
    const canvasId = String(version.canvasId);
    const versionId = String(version.versionId);
    const isIt = (each: { readonly versionId: string }) => String(each.versionId) === versionId;
    const { artifact, outbox } = persistence.replicaArtifactProjection.state();
    const synced = artifact(version.canvasId)?.versions.find(isIt);
    // One that was restored a moment ago may still wait to go.
    const made = synced?.bundle ?? outbox.find(({ bundle }) => isIt(bundle.octant))?.bundle;
    const inThread = persistence.canvasProjection.getById(version.canvasId)?.versions.find(isIt);
    const madeAt = inThread === undefined ? undefined : Date.parse(inThread.createdAt);
    const isInAnother =
      made !== undefined &&
      inThread !== undefined &&
      !isInItsOwnThread(made.definition, inThread.definition);
    return {
      isFromElsewhere: synced?.local === false || isInAnother,
      names: () => canvasEnclosures.namesOf(canvasId),
      find: (name) => canvasEnclosures.find(canvasId, versionId, name, madeAt),
      read: (sha256) => canvasEnclosures.read(canvasId, sha256),
    };
  };
  /** A finished video, where its thread is still there and the artifact may show it. */
  const canvasVideoJob = (
    jobId: VideoJobId,
    provenance: Pick<CanvasProvenance, "projectId" | "threadId">,
  ): VideoJob | undefined => {
    const job = videoJobService.getById(jobId);
    if (job === undefined || job.status !== "completed" || job.clip === undefined) return undefined;
    const owner = threadOwnershipForScope(job.threadKind, String(job.scopeId));
    if (!owner.alive) return undefined;
    const mayShow =
      provenance.projectId === null
        ? job.threadKind === "thread.text" && String(job.scopeId) === String(provenance.threadId)
        : owner.projectId !== undefined && String(owner.projectId) === String(provenance.projectId);
    return mayShow ? job : undefined;
  };
  const canvasEnclosureCollector = new CanvasEnclosureCollector({
    store: canvasEnclosures,
    ports: canvasDesignAssetPorts,
    inThread: (canvasId, versionId) => {
      const entry = persistence.canvasProjection.getById(decodeCanvasId(canvasId));
      if (entry === undefined) return undefined;
      const version = entry.versions.find((each) => String(each.versionId) === versionId);
      const isCurrent = String(entry.currentVersion.versionId) === versionId;
      return { version, isCurrent };
    },
    madeFrom: (canvasId, versionId) =>
      replicaVersionsBefore(
        persistence.replicaArtifactProjection.state(),
        decodeCanvasId(canvasId),
        versionId,
      ),
    isPlan: (provenance) => isPlanProvenance(provenance),
    recorded: (canvasId, versionId) => canvasVersionImages.recordForVersion(canvasId, versionId),
    googleFaces: (font) => canvasFontCatalog.downloadedFaces(font),
    video: (jobId, provenance) => {
      const job = canvasVideoJob(jobId, provenance);
      return job === undefined ? undefined : videoJobService.clipFile(job);
    },
  });
  videoJobService.onCompleted(() => canvasEnclosureCollector.sourcesChanged());
  /**
   * Keep a picture an agent named by a file in its thread's folder or
   * checkout. The file is read through the same confined read a design's
   * Project image uses (no path that leaves the folder, no protected secret
   * file), under the thread's own binding, and only a raster image is kept.
   */
  const keepCanvasImageFile: NonNullable<CanvasAgentToolPort["keepImageFile"]> = async (input) => {
    const root = await threadProjectAssetRoot(input);
    if (root === undefined) {
      return { status: "refused", reason: "This thread's folder is unavailable." };
    }
    const read = await readCanvasDesignAssetFile({
      filesystem: liveWorkFilesystem,
      root,
      path: input.path,
      maximumBytes: CANVAS_DESIGN_ASSET_MAX_BYTES,
      pathRefused: isProtectedSecretPath,
    });
    if (read.status !== "read") {
      return {
        status: "refused",
        reason:
          read.reason === "missing"
            ? `No file at ${input.path} in this thread's folder.`
            : read.reason === "too-large"
              ? `${input.path} is over the ${String(CANVAS_DESIGN_ASSET_MAX_BYTES / (1024 * 1024))} MB image cap.`
              : `${input.path} must be a path inside this thread's folder, and not a protected file.`,
      };
    }
    if (sniffGeneratedImageMediaType(read.bytes) === undefined) {
      return { status: "refused", reason: `${input.path} is not a PNG, JPEG, GIF, or WebP image.` };
    }
    return canvasKeptImages.keep(input.projectId, read.bytes);
  };
  const canvasVersionImages = new CanvasVersionImageStore({
    journal: persistence.journal,
    ports: canvasDesignAssetPorts,
    canvasExists: (canvasId) =>
      persistence.canvasProjection.getById(decodeCanvasId(canvasId)) !== undefined,
    uuid: randomUUID,
    actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
  });
  const resolveDesignAssets = async (
    block: Pick<CanvasDesignBlock, "blockId" | "assets">,
    provenance: CanvasProvenance,
    version?: CanvasDesignAssetVersionContext,
  ): Promise<ReadonlyArray<CanvasDesignAssetResolution>> => {
    const live = {
      copies: enclosedCopiesOf(version),
      clientSupportsMarks: version?.legacyClient !== true,
    };
    const hasProjectFile = (block.assets ?? []).some(
      (asset) => asset.source.kind === "project-file",
    );
    if (version === undefined || !hasProjectFile) {
      return resolveCanvasDesignAssets(block, provenance, canvasDesignAssetPorts, live);
    }
    const entry = persistence.canvasProjection.getById(version.canvasId);
    const isCurrent =
      entry !== undefined && String(entry.currentVersion.versionId) === String(version.versionId);
    const shouldCompare = !isCurrent || version.marks === "recorded";
    if (!shouldCompare) {
      return resolveCanvasDesignAssets(block, provenance, canvasDesignAssetPorts, live);
    }
    const recorded = await canvasVersionImages.forBlock(
      String(version.canvasId),
      String(version.versionId),
      String(block.blockId),
    );
    return resolveCanvasDesignAssets(block, provenance, canvasDesignAssetPorts, {
      ...live,
      mode: "compare",
      ...(recorded === undefined ? {} : { recorded }),
    });
  };
  // A slide that runs script leaves as the still the export service draws
  // of it, from the version being shared; the service is made further down.
  let drawShareStills: CanvasExportService["shareStills"] | undefined;
  const resolveShareImages = (
    definition: Pick<CanvasDefinition, "blocks" | "provenance">,
    version?: CanvasShareImagesVersion,
  ) =>
    resolveCanvasShareImages(
      definition,
      canvasDesignAssetPorts,
      version === undefined || drawShareStills === undefined
        ? undefined
        : (stills) => drawShareStills?.(version, stills) ?? Promise.resolve(new Map()),
      enclosedCopiesOf(version),
    );

  const artifactMirrorEvents = new ArtifactMirrorEventStore({
    journal: persistence.journal,
    uuid: randomUUID,
    clock: () => new Date().toISOString() as never,
    actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
  });
  // The mirror listens for committed versions rather than being called by
  // each surface that can revise, so every revision materializes the same way
  // wherever it came from. It is constructed before the service it listens to
  // so the hook below can name it.
  // Artifact sync is built with the replica services further down; the
  // version hook below reaches it through this slot, which is filled before
  // the host serves its first request.
  const replicaArtifactSync: {
    service?: ReplicaArtifactSyncService;
    /** The library on Octant Connect, where pictures, videos and fonts go along. */
    library?: Pick<ConnectLibraryService, "versionMade">;
    /** Artifacts shared with other people through Octant Connect. */
    shares?: Pick<ConnectSharedService, "versionMade">;
    /** Who shares the store that sync uses now: a replica, or the library on Octant Connect. */
    membership?: () => ReplicaMembershipState;
  } = {};
  const syncMembership = () =>
    replicaArtifactSync.membership?.() ?? persistence.replicaMembershipProjection.state();
  // Read-only is a Hard Line for Plan threads in both Work and Code: a Plan
  // thread may write only its own Canvas revisions, never mirror, sync, share,
  // export, or publish them. Chat has no Plan mode.
  const isPlanProvenance = (provenance: Pick<CanvasProvenance, "mode" | "threadId">): boolean =>
    isCanvasProvenanceInPlanMode({
      provenance,
      readThreadWithFolderGrant: (threadId) => folderThreadProjection.read(threadId as never),
      readThreadWithCheckout: (threadId) => persistence.readThreadWithCheckout(threadId as never),
    });
  const isCanvasInPlanMode = (
    canvasId: CanvasId,
    definition?: Pick<CanvasDefinition, "provenance">,
  ): boolean => {
    const currentProvenance =
      persistence.canvasProjection.getById(canvasId)?.currentVersion.definition.provenance;
    if (currentProvenance !== undefined && isPlanProvenance(currentProvenance)) return true;
    if (definition !== undefined && isPlanProvenance(definition.provenance)) return true;
    return false;
  };

  const artifactMirrorService = new ArtifactMirrorService({
    files: createArtifactMirrorFilePort(),
    currentVersion: (canvasId) => persistence.canvasProjection.getById(canvasId)?.currentVersion,
    projects: {
      read: (projectId: string) => {
        const project = persistence
          .readProjects()
          .find((candidate) => String(candidate.id) === projectId);
        if (project === undefined) return undefined;
        return {
          name: project.name,
          ...(project.type === THREAD_ROUTE.text
            ? {}
            : { checkoutRoot: project.binding.canonicalRoot }),
        };
      },
    },
    // A folder the person picked is theirs to pick, but only inside their own
    // home: anywhere else needs the access-outside-project grant, which has no
    // surface yet, so it fails closed rather than being assumed.
    outsideRootApproved: (destination) =>
      destination.kind !== "global-folder" ||
      isInsideHomeDirectory(destination.canonicalRoot, homedir()),
    // A chosen default folder is stored by its real path. Until one is chosen
    // the default sits under the home folder, which is named by its real path
    // here so a home that is itself a link does not leave the default
    // Artifacts folder refused by the mirror's stored-real-path rule.
    defaultFallback: () => ({
      kind: "global-folder",
      canonicalRoot: join(
        effectiveDefaultFolder(
          persistence.readShellSettings()?.settings ?? defaultShellSettings(),
          realPathThroughExistingAncestors(homedir()),
        ),
        DEFAULT_FOLDER_ARTIFACTS_SUBFOLDER,
      ),
    }),
    // Read-only is a promise about the disk as well as the journal, so a
    // Folder or checkout thread in Plan writes no files. Chat has no Plan.
    planMode: (version) => isPlanProvenance(version.definition.provenance),
    // What lies in a folder has no outside-content mark, so once somebody else
    // wrote in an artifact through a share, the mirror leaves it out.
    writtenByOthers: (canvasId) =>
      canvasOutsideContentWriters(persistence.journal, String(canvasId)).some(
        isSharedArtifactWriter,
      ),
    // Taking an edited file back in goes through `revise` — the same path a
    // person or an agent takes — so it is authorized, journaled, and counted
    // as a version like any other. Nothing here can replace a version.
    appendVersionFromBundle: (input) =>
      appendArtifactMirrorBundleVersion({
        ...input,
        readCanvasEntry: (canvasId) => persistence.canvasProjection.getById(canvasId),
        readProject: (projectId) => persistence.readProject(projectId),
        resolveCanvasWorkspace,
        canvasService,
        uuid: randomUUID,
      }),
    // Auto-commit is off unless the person turned it on, and even then it
    // commits only what the mirror wrote. Its Git service is this host's own
    // rather than the Code runtime's: the commit is authorized against the
    // index as it stands at that moment, so anything staged underneath
    // refuses the commit rather than joining it.
    commitMirroredFiles: createArtifactMirrorCommitPort(
      new GitService(new GitObservationPort(), new GitMutationPort()),
    ),
    journal: artifactMirrorEvents,
    receiptNotJournaled: (failure) => console.error("[artifact-mirror]", failure),
    clock: () => new Date().toISOString() as never,
  });

  // The person's own looks and templates, kept on this computer. Only the
  // person's routes change it; no agent tool reaches it.
  const canvasLibrary = new CanvasLibraryService({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString() as never,
  });

  const artifactDelivery =
    deps.storage && wireArtifactDelivery(deps, deps.storage, () => canvasPreviewRenderer);
  const canvasService = new CanvasService(
    {
      projection: persistence.canvasProjection,
      eventStore: canvasEventStore,
      uuid: randomUUID,
      clock: () => new Date().toISOString() as never,
      onVersionCommitted: (version, locallyAuthored) => {
        let keepMirror = true;
        if (locallyAuthored && artifactDelivery) {
          try {
            keepMirror = artifactDelivery.keepMirror(version);
          } catch {
            keepMirror = false;
            console.error("[artifact-delivery] Unable to verify the destination rule.");
          }
        }
        // materialize reports what it can, so a rejection here is a broken
        // invariant: surfaced by name rather than left unhandled.
        if (keepMirror)
          artifactMirrorService.materialize(version).catch((error: unknown) => {
            console.error("[artifact-mirror] materialize failed", {
              canvasId: String(version.canvasId),
              error: error instanceof Error ? error.name : "unknown",
            });
          });
        // The replica publish listens on the same seam as the mirror, so
        // every surface's revisions publish the same way.
        void replicaArtifactSync.service?.versionCommitted(version);
        replicaArtifactSync.library?.versionMade(String(version.versionId));
        replicaArtifactSync.shares?.versionMade(version);
      },
      onLocalVersionCommitted: (version) => {
        void canvasVersionImages.record(version);
      },
      // An agent's revision of a Canvas set to have it suggest is held here,
      // in the Canvas's own suggestions aggregate, never as a version; neither
      // the mirror nor artifact sync is told until the person accepts.
      suggestions: new CanvasSuggestionStore({
        journal: persistence.journal,
        uuid: randomUUID,
        actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      }),
    },
    {
      // Reauthorize every source against authoritative server state; the
      // resolver fails closed (missing/revoked/offline/unauthorized/failed)
      // when a source is gone, deleted, offline, or not refreshable.
      libraryTemplate: (templateId) => canvasLibrary.template(templateId),
      refreshSource: createCanvasRefreshSourceResolver({
        clock: () => new Date().toISOString() as never,
        artifactState: (projectId, opaqueRef) => {
          for (const entry of workArtifactProjection.snapshot().values()) {
            if (String(entry.projectId) === projectId && entry.artifactRef === opaqueRef) {
              return {
                displayName: entry.displayName,
                relativePath: entry.relativePath,
                contentSha256: entry.currentSourceVersion.contentSha256,
                deleted: entry.deleted,
              };
            }
          }
          return undefined;
        },
        threadState: (projectId, threadId, mode) => {
          if (mode === THREAD_ROUTE.text) {
            const thread = readToolEnabledThreadWithoutFolder(persistence, threadId as never);
            if (thread === undefined || String(thread.projectId) !== projectId) return undefined;
            return {
              title: thread.title,
              updatedAt: thread.updatedAt,
              lifecycle: thread.lifecycle,
            };
          }
          if (mode === THREAD_ROUTE.checkout) {
            const thread = persistence.readThreadWithCheckout(threadId as never);
            if (thread === undefined || String(thread.projectId) !== projectId) return undefined;
            return {
              title: thread.title,
              updatedAt: thread.updatedAt,
              lifecycle: thread.lifecycle,
            };
          }
          const thread = folderThreadProjection.read(threadId as never);
          if (thread === undefined || String(thread.projectId) !== projectId) return undefined;
          return {
            title: thread.title,
            updatedAt: thread.updatedAt,
            lifecycle: thread.lifecycle,
          };
        },
        fileState: {
          resolve: async (projectId, opaqueRef, request) => {
            const project = persistence.readProject(projectId as never);
            if (project === undefined || project.lifecycle !== "active") {
              return undefined;
            }
            if (project.type === THREAD_ROUTE.text) {
              const thread = readToolEnabledThreadWithoutFolder(
                persistence,
                request.originThreadId as never,
              );
              if (
                thread === undefined ||
                thread.lifecycle !== "active" ||
                thread.projectId === undefined ||
                String(thread.projectId) !== projectId
              ) {
                return undefined;
              }
              const view = persistence.readFolderlessThreadView(thread.id);
              const source = request.recipe.sourceManifest.find(
                (entry) => String(entry.opaqueRef) === opaqueRef,
              );
              if (
                request.mode !== THREAD_ROUTE.text ||
                (source?.kind !== "attachment" && source?.kind !== "image")
              ) {
                return undefined;
              }
              const attachment = view?.attachments.find(
                (candidate) =>
                  String(candidate.id) === opaqueRef &&
                  String(candidate.threadId) === String(thread.id) &&
                  candidate.status === "finalized",
              );
              if (attachment === undefined) return undefined;
              const attachmentPath = join(
                textDataDirectory,
                "threads",
                String(request.originThreadId),
                String(attachment.id),
                "finalized.bin",
              );
              return await resolveCanvasRefreshFile(liveWorkFilesystem, {
                absolutePath: attachmentPath,
                displayName: attachment.displayName,
                relativePath: String(attachment.id),
                expectedDigest: attachment.digest,
                expectedByteLength: attachment.byteLength,
              });
            }
            if (project.type === THREAD_ROUTE.checkout) {
              const thread = persistence.readThreadWithCheckout(request.originThreadId as never);
              if (
                thread === undefined ||
                String(thread.projectId) !== projectId ||
                thread.lifecycle !== "active"
              ) {
                return undefined;
              }
              const reference = persistence
                .readCodeFileReferences(thread.id)
                .find((candidate) => String(candidate.id) === opaqueRef);
              if (
                reference === undefined ||
                reference.relativePath === undefined ||
                (reference.state !== "available" &&
                  reference.state !== "read-only" &&
                  reference.state !== "completed")
              )
                return undefined;
              const checkoutRoot = await threadCheckoutRoot(thread.id, projectId);
              if (checkoutRoot === undefined) return undefined;
              const resolved = resolveConfinedPath(checkoutRoot, reference.relativePath);
              if (!resolved.ok) return undefined;
              return await resolveCanvasRefreshFile(liveWorkFilesystem, {
                absolutePath: resolved.absolutePath,
                displayName: reference.relativePath,
                relativePath: reference.relativePath,
              });
            }
            for (const entry of workArtifactProjection.snapshot().values()) {
              if (
                String(entry.projectId) === projectId &&
                entry.artifactRef === opaqueRef &&
                !entry.deleted
              ) {
                const resolved = resolveConfinedPath(
                  project.binding.canonicalRoot,
                  entry.relativePath,
                );
                if (!resolved.ok) return undefined;
                return await resolveCanvasRefreshFile(liveWorkFilesystem, {
                  absolutePath: resolved.absolutePath,
                  displayName: entry.displayName,
                  relativePath: entry.relativePath,
                });
              }
            }
            return undefined;
          },
          read: async (file) =>
            await readCanvasRefreshFile({
              filesystem: liveWorkFilesystem,
              file,
              maxBytes: Math.max(MAX_FOLDERLESS_ATTACHMENT_BYTES, MAX_CODE_FILE_BODY_SIZE),
            }),
        },
        providerObserved: (providerInstanceId, modelId) => {
          const observed = providerRuntimeRegistry.observedState(providerInstanceId as never);
          return (
            observed?.readiness === "ready" &&
            observed.models.some((model) => String(model.id) === modelId)
          );
        },
      }),
      // The Canvas's only source of authorized skill identity. A renderer
      // cannot mint a digest-pinned qualifiedId, so the host publishes the
      // skills already trusted, enabled, effective, and in scope for this
      // Canvas. Every option here is one `skillAuthorized` below would
      // admit — it is offered, not granted, and the refresh re-checks it.
      listRefreshSkills: (provenance, workspace) => {
        const scopeContext = {
          mode: provenance.mode,
          workspace,
          originThreadId: provenance.threadId,
        };
        return (extensionApiService.snapshot().skills ?? [])
          .filter(
            (record) =>
              record.desiredEnabled &&
              record.effectiveState.kind === "effective" &&
              // The record's own scope is what a client would echo back, so
              // the eligibility test is the admission test run against it.
              sameCanvasSkillScope(record, record.scope, scopeContext),
          )
          .map((record) => ({
            skill: {
              qualifiedId: record.skill.qualifiedId,
              ...(record.version === undefined ? {} : { version: record.version }),
              ...(record.scope === undefined ? {} : { scope: record.scope }),
            },
            displayName: record.displayName,
          }))
          .slice(0, CANVAS_REFRESH_MAX_SKILL_OPTIONS);
      },
      skillAuthorized: (skill, request) => {
        const record = extensionApiService
          .snapshot()
          .skills?.find(
            (candidate) => String(candidate.skill.qualifiedId) === String(skill.qualifiedId),
          );
        return (
          record !== undefined &&
          record.desiredEnabled &&
          record.effectiveState.kind === "effective" &&
          (record.version === undefined ||
            skill.version === undefined ||
            String(record.version) === String(skill.version)) &&
          sameCanvasSkillScope(record, skill.scope, request)
        );
      },
      parameterAuthorized: (parameter, request, currentDefinition) => {
        if (!parameter.value.startsWith("ref:")) return false;
        const reference = parameter.value.slice("ref:".length);
        const allowed = new Set([
          String(request.canvasId),
          String(request.originThreadId),
          ...currentDefinition.sourceManifest.map((source) => String(source.sourceId)),
        ]);
        return allowed.has(reference);
      },
      resolveWorkspace: resolveCanvasWorkspace,
      authorize: authorizeCanvas,
      // Only an active text thread outside every memory Project owns its own
      // Canvas; a thread in a Project has that Project to hold it.
      threadMayOwnCanvas: (threadId) => {
        let thread;
        try {
          thread = readToolEnabledThreadWithoutFolder(persistence, decodeThreadId(threadId));
        } catch {
          return false;
        }
        return (
          thread !== undefined && thread.lifecycle === "active" && thread.projectId === undefined
        );
      },
    },
  );
  // One browser seam draws both the agent's preview and a picture export.
  // The preview page ships beside the web build, so it follows the same
  // folder a host injects for the app; otherwise every preview would report
  // no renderer on that host.
  const canvasPreviewRenderer = createPlaywrightCanvasPreviewRenderer({
    webAssetsPath: options.webAssetsPath ?? resolveWebAssetsPath(),
  });
  // Comments are journaled facts of the Canvas, authored as the local user
  // with the originating device recorded beside the author; the service
  // rebuilds them from the journal and refuses reads a workspace may not make.
  const canvasCommentService = new CanvasCommentService(
    {
      journal: persistence.journal,
      projection: persistence.canvasProjection,
      uuid: randomUUID,
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      // A person's comment change on a Canvas the replica carries goes to
      // their other computers; one taken in from another computer does not.
      committed: (canvasId, event) => {
        void replicaArtifactSync.service?.commentCommitted({ canvasId, event });
      },
    },
    { authorize: authorizeCanvas },
  );
  // A person's answers to a decision form are journaled facts of the Canvas,
  // authored as the local user. No agent operation reaches this service.
  const canvasChoiceAnswerService = new CanvasChoiceAnswerService(
    {
      journal: persistence.journal,
      projection: persistence.canvasProjection,
      uuid: randomUUID,
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      now: () => new Date().toISOString() as UtcTimestamp,
      // A person's answer or clear on a Canvas the replica carries goes to
      // their other computers; one taken in from another computer does not.
      committed: (canvasId, event) => {
        void replicaArtifactSync.service?.choiceAnswerCommitted({ canvasId, event });
      },
    },
    { authorize: authorizeCanvas },
  );
  // What a text thread's agent may do with a Canvas: write blocks into one,
  // through the same service and the same Project the person clicking New
  // Canvas reaches. The Project and workspace are resolved from the window
  // here, never taken from the agent.
  const designSystemFiles = new DesignSystemFiles();
  const canvasFontCatalog = createCanvasFontCatalogService({
    cacheDir: join(persistence.dataDirectory, "canvas-fonts"),
    onDownloaded: () => canvasEnclosureCollector.sourcesChanged(),
  });
  const canvasMapTileService = createCanvasMapTileService({
    cacheDir: join(persistence.dataDirectory, "canvas-map-tiles"),
  });
  const resolveDesignFonts = (
    block: CanvasDesignFontResolutionTarget,
    provenance: CanvasProvenance | undefined,
    version?: Pick<CanvasVersion, "canvasId" | "versionId">,
  ) =>
    canvasFontCatalog.resolveDesignFonts(
      block,
      provenance,
      canvasDesignAssetPorts,
      enclosedCopiesOf(version),
    );
  const canvasAgentToolPort: CanvasAgentToolPort = {
    activeContext: (windowId) => resolveCanvasActiveContext(shellService.bootstrap(windowId)),
    project: async (windowId, projectId) => {
      const bootstrap = await projectService.bootstrap(windowId);
      const project = bootstrap.active.find((candidate) => String(candidate.id) === projectId);
      return project === undefined
        ? undefined
        : { id: String(project.id), type: project.type, lifecycle: project.lifecycle };
    },
    // A host-run folderless turn has no window, so its Canvas reads the thread's
    // own Project as recorded; the tool still requires an active Chat one.
    threadProject: (projectId) => {
      const project = persistence.readProject(decodeProjectId(projectId));
      return project === undefined
        ? undefined
        : { id: String(project.id), type: project.type, lifecycle: project.lifecycle };
    },
    // The design system in the Project's folder outranks the kit on its
    // record, so a design follows the same tokens the Project's code does.
    brandKit: async (projectId) => {
      const project = persistence.readProject(decodeProjectId(projectId));
      if (project === undefined) return undefined;
      return projectCanvasBrand({
        files: designSystemFiles,
        folders: designSystemFolders(project),
        brandKit: project.brandKit,
      });
    },
    canvas: canvasService,
    pendingSuggestion: (canvasId) => canvasService.pendingSuggestion(canvasId),
    commentRequests: (canvasId) => canvasCommentService.agentRequests(canvasId),
    addAgentComments: (input) => canvasCommentService.addAgentComments(input),
    choiceAnswers: (canvasId) => canvasChoiceAnswerService.answersForAgent(canvasId),
    markReader: ({ readerId, canvasId }) => {
      const entry = persistence.canvasProjection.getById(canvasId);
      if (entry === undefined) return { status: "refused" };
      return markCanvasReader({
        journal: persistence.journal,
        marks: threadOutsideContentMarks,
        readerId,
        canvasId: String(canvasId),
        canvasThreadId: String(entry.currentVersion.definition.provenance.threadId),
        correlationId: randomUUID,
      });
    },
    preview: createCanvasPreviewService({
      canvas: canvasService,
      resolveDesignAssets,
      resolveDesignFonts,
      renderer: canvasPreviewRenderer,
    }),
    imagesInToolResults: ({ providerInstanceId, modelId }) => {
      const model = providerRuntimeRegistry
        .observedState(providerInstanceId)
        ?.models.find((candidate) => String(candidate.id) === String(modelId));
      return model?.inputModalities.includes("image") === true;
    },
    uuid: randomUUID,
    hostId: LOCAL_HOST_ID,
    resolveWorkspace: resolveCanvasWorkspace,
    keepImageFile: keepCanvasImageFile,
  };
  // A managed child writes into a Canvas through the same port, inside the
  // workspace its own run recorded rather than one a window shows.
  contributeChildTools((input) => {
    const target = effectiveAgentRunExecutionTarget(input.run.routingReceipt);
    return createChildCanvasAgentTools({
      port: {
        ...canvasAgentToolPort,
        resolveChildWorkspace: (query) =>
          loadChildCanvasWorkspace(
            {
              readRun: (runId) => {
                try {
                  return agentRunPersistence.getById(decodeAgentRunId(runId));
                } catch {
                  return undefined;
                }
              },
              readProject: (projectId) => {
                try {
                  const project = persistence.readProject(decodeProjectId(projectId));
                  if (project === undefined) return undefined;
                  if (project.type === THREAD_ROUTE.text) {
                    return {
                      id: String(project.id),
                      type: project.type,
                      lifecycle: project.lifecycle,
                    };
                  }
                  return {
                    id: String(project.id),
                    type: project.type,
                    lifecycle: project.lifecycle,
                    binding: project.binding,
                    bindingHistory: project.bindingHistory,
                  };
                } catch {
                  return undefined;
                }
              },
              readThreadWithCheckout: (threadId) => {
                try {
                  return persistence.readThreadWithCheckout(decodeThreadId(threadId));
                } catch {
                  return undefined;
                }
              },
              findManagedWorktreeReceipt: (lookup) => managedWorktreeReceipts.findActive(lookup),
            },
            query.runId,
          ),
      },
      run: {
        id: String(input.run.id),
        parentThreadId: String(input.run.parentThreadId),
        mode: input.run.routingReceipt.mode,
        ...("projectId" in input.run.workspaceReceipt
          ? { projectId: String(input.run.workspaceReceipt.projectId) }
          : {}),
        providerInstanceId: target.providerInstanceId,
        modelId: target.modelId,
      },
    });
  });
  // Canvas sharing is local-only: a snapshot is served over the loopback
  // Canvas API to a principal this host authenticates, never uploaded or
  // linked. Lifecycle is journaled, so revocation survives restart and the
  // access log is rebuilt by replay.
  // A shared snapshot's image bytes, kept apart from the journal.
  const canvasShareImages = new CanvasShareImageStore(persistence.dataDirectory);
  const canvasShareService = new CanvasShareService(
    {
      projection: persistence.canvasProjection,
      eventStore: new CanvasShareEventStore({
        journal: persistence.journal,
        uuid: randomUUID,
        actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      }),
      uuid: randomUUID,
      clock: () => new Date().toISOString() as never,
      hostId: String(LOCAL_HOST_ID),
      owner: { kind: "local-user", actorId: String(OCTANT_LOCAL_ACTOR_ID) },
    },
    {
      authorize: authorizeCanvas,
      planMode: (version) => isCanvasInPlanMode(version.canvasId, version.definition),
    },
  );
  // Bytes kept for a snapshot the host stopped before recording, or whose
  // record a purge erased, are named by no snapshot and go at start.
  void canvasShareImages
    .reconcile((snapshotId, sha256) => canvasShareService.namesImage(snapshotId, sha256))
    .catch(() => undefined);
  /**
   * Whether any Canvas of a Project, other than those being purged, has a
   * version whose image block names this kept picture. Every version counts,
   * so restoring an older version still finds its screenshots.
   */
  const keptImageNamed =
    (purged: ReadonlySet<string>) =>
    (projectId: string, sha256: string): boolean => {
      let project: ProjectId;
      try {
        project = decodeProjectId(projectId);
      } catch {
        return true;
      }
      return persistence.canvasProjection
        .byProject(project)
        .some(
          (entry) =>
            !purged.has(String(entry.canvasId)) &&
            entry.versions.some((version) =>
              version.definition.blocks.some(
                (block) =>
                  (block.kind === "image" && block.keptImage?.sha256 === sha256) ||
                  (block.kind === "design" &&
                    block.assets?.some(
                      ({ source }) => source.kind === "kept-image" && source.sha256 === sha256,
                    ) === true),
              ),
            ),
        );
    };
  // A copy no Canvas names, kept for a write that never committed or by a
  // Canvas a purge erased while the host was down, goes at start.
  void canvasKeptImages.sweep(keptImageNamed(new Set())).catch(() => undefined);
  /**
   * Remove the images the snapshots of purged Canvases kept, and the
   * pictures their image blocks kept that no other Canvas still names.
   */
  const forgetPurgedCanvasImages = async (canvasIds: ReadonlyArray<string>): Promise<void> => {
    for (const snapshotId of canvasShareService.snapshotIdsOf(canvasIds)) {
      await canvasShareImages.forget(snapshotId).catch(() => undefined);
    }
    await canvasKeptImages.sweep(keptImageNamed(new Set(canvasIds))).catch(() => undefined);
  };
  // Where a Project's exports are written, and whether that folder is still
  // usable. Choosing one is a person's act on this machine: the host resolves
  // the browser's candidate to a path itself, and the choice is judged against
  // the same authority the artifact mirror's global folder uses — inside home
  // unless the standing access-outside-project grant exists, which has no
  // surface yet, so an outside folder fails closed.
  const canvasExportFilePort = createCanvasExportFilePort();
  const canvasExportFolderService = new CanvasExportFolderService({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString() as never,
    files: canvasExportFilePort,
    home: homedir(),
    standingOutsideApproval: false,
  });
  // Public links: off until the person turns them on, published only through
  // the export card, and the owner secrets kept in the broker's own namespace.
  // The only calls made unprompted finish a revoke the host already owes and
  // delete an expired link's secret; both run from the host's start.
  /** Octant Connect is wired with remote access, later; until then no link needs its pass. */
  const canvasSharePasses: { current?: CanvasPublicShareConnect } = {};
  const canvasPublicShareService = new CanvasPublicShareService({
    journal: persistence.journal,
    service: createHttpCanvasPublicShareServicePort(globalThis.fetch, async (link) =>
      canvasSharePasses.current?.passFor(link),
    ),
    secrets:
      options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
        ? undefined
        : makeCanvasPublicShareSecretBrokerClient({
            url: options.credentialBrokerUrl,
            token: options.credentialBrokerToken,
          }),
    uuid: randomUUID,
    clock: () => new Date().toISOString() as never,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    planMode: (canvasId) => isCanvasInPlanMode(canvasId),
    mostDays: (serviceUrl) => canvasSharePasses.current?.mostDays(serviceUrl),
  });
  const canvasExportRegistration: CanvasExportTargetRegistration = {
    folderAvailability: (canvasId) => {
      const entry = persistence.canvasProjection.getById(canvasId);
      if (entry === undefined) return { kind: "not-chosen" };
      // A Canvas owned by its thread exports to the host folder, the one
      // chosen for everything without a Project of its own.
      const projectId = entry.currentVersion.definition.provenance.projectId;
      return canvasExportFolderService.availabilityFor(
        projectId === null ? undefined : String(projectId),
      );
    },
    files: canvasExportFilePort,
    newTempId: randomUUID,
    // The gist destination reuses the GitHub connection Octant already has:
    // the same host-managed credential `gh` resolves, and the snapshot the
    // host keeps current. It reads that credential nowhere here.
    gist: {
      availability: () => gistConnection.availability(),
      gists: createGhGistCreationPort(options.ghExecutable),
      isEffective: githubIntegrationIsEffective,
    },
    // The sharehtml.org destination needs no local account: anonymous uploads
    // are part of its API, and the page is unlisted by default.
    sharehtml: { pages: createSharehtmlPort() },
    publicLinks: canvasPublicShareService,
  };
  const canvasExportService = new CanvasExportService({
    load: (canvasId, versionId) => {
      const entry = persistence.canvasProjection.getById(canvasId);
      if (entry === undefined) return undefined;
      const version =
        versionId === undefined
          ? entry.currentVersion
          : entry.versions.find((candidate) => String(candidate.versionId) === String(versionId));
      if (version === undefined) return undefined;
      return {
        canvasId: version.canvasId,
        versionId: version.versionId,
        sequence: version.sequence,
        createdAt: version.createdAt,
        title: version.definition.title,
        blocks: version.definition.blocks,
        definition: version.definition,
      };
    },
    targets: (canvasId) => canvasExportTargetBindings(canvasExportRegistration, canvasId),
    eventStore: new CanvasExportEventStore({
      journal: persistence.journal,
      uuid: randomUUID,
    }),
    uuid: randomUUID,
    clock: () => new Date().toISOString() as never,
    // A picture export is drawn by the same browser, under the same no-route
    // switches and interception, that the agent's preview uses.
    renderer: canvasPreviewRenderer,
    resolveShareImages,
    resolveDesignAssets,
    resolveDesignFonts,
    planMode: (document) => isCanvasInPlanMode(document.canvasId, document.definition),
  });
  drawShareStills = (version, stills) => canvasExportService.shareStills(version, stills);
  canvasEnclosures.onArrived((canvasId) => canvasExportService.redraw(canvasId));
  // Settle exports a previous run cut off mid-delivery before any new one is
  // decided: recorded as unconfirmed for the person, never sent again.
  canvasExportService.settleUnconfirmed({ kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID });
  // The library is a host-wide read of the same journal-derived projection
  // the per-Project inventory reads. It is deliberately wider than a window's
  // Project scope; the service, not the route, decides what a given
  // principal may see. A Canvas a text thread owns outside every Project is
  // listed for a window on this host under no Project, while its thread still
  // holds it — the same rule that authorizes its tab.
  const threadHoldsCanvas = (entry: CanvasProjectionEntry): boolean => {
    const provenance = entry.currentVersion.definition.provenance;
    // A Canvas that names no Project is owned by a text thread; the mode check
    // is what lets the thread id be read as the text thread id it is.
    const thread =
      provenance.mode === THREAD_ROUTE.text
        ? readToolEnabledThreadWithoutFolder(persistence, provenance.threadId)
        : undefined;
    return (
      classifyThreadOwnedCanvasTab({
        mode: THREAD_ROUTE.text,
        canvas: { projectId: provenance.projectId },
        thread,
      }) === "bound"
    );
  };
  // Tags are the person's own filing facts on a Canvas, journaled beside the
  // document; they change no version and leave this computer with nothing.
  const canvasTagService = new CanvasTagService(
    {
      journal: persistence.journal,
      projection: persistence.canvasProjection,
      uuid: randomUUID,
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      clock: () => new Date().toISOString() as never,
    },
    { threadHoldsCanvas },
  );
  const threadOwnershipForScope = (
    threadKind: ThreadStream | "image-library",
    scopeId: string,
  ): { readonly alive: boolean; readonly mode?: ThreadRoute; readonly projectId?: ProjectId } => {
    if (threadKind === "image-library") return { alive: true };
    if (threadKind === "thread.text") {
      const thread = readToolEnabledThreadWithoutFolder(persistence, scopeId as never);
      if (
        thread === undefined ||
        thread.lifecycle === "deleted" ||
        thread.lifecycle === "deleting"
      ) {
        return { alive: false };
      }
      return {
        alive: true,
        mode: THREAD_ROUTE.text,
        ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
      };
    }
    if (threadKind === "thread.folder") {
      const thread = folderThreadProjection.read(scopeId as never);
      if (thread === undefined) {
        return { alive: false };
      }
      return { alive: true, mode: THREAD_ROUTE.folder, projectId: thread.projectId };
    }
    const thread = persistence.readThreadWithCheckout(scopeId as never);
    if (thread === undefined) {
      return { alive: false };
    }
    return { alive: true, mode: THREAD_ROUTE.checkout, projectId: thread.projectId };
  };
  const mediaArtifactTagService = new MediaArtifactTagService(
    {
      journal: persistence.journal,
      uuid: randomUUID,
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      clock: () => new Date().toISOString() as never,
    },
    {
      exists: (target) => {
        if (target.kind === "image") {
          const job = imageJobService.completedJobFor(target.attachmentId);
          if (job === undefined) return false;
          return threadOwnershipForScope(job.threadKind, String(job.scopeId)).alive;
        }
        const job = videoJobService.getById(target.jobId);
        if (job === undefined || job.status !== "completed" || job.clip === undefined) return false;
        return threadOwnershipForScope(job.threadKind, String(job.scopeId)).alive;
      },
    },
  );
  const artifactLibraryService = new ArtifactLibraryService({
    projection: persistence.canvasProjection,
    projects: () =>
      persistence.readProjects().map((project) => ({
        id: project.id,
        name: project.name,
        type: project.type,
        lifecycle: project.lifecycle,
        ...(project.type !== THREAD_ROUTE.text && project.origin !== undefined
          ? { origin: project.origin }
          : {}),
      })),
    liveShares: () => canvasShareService.liveShareCanvasIds(),
    tags: (canvasId) => canvasTagService.tags(canvasId),
    mediaTags: (target) => mediaArtifactTagService.tags(target),
    images: () =>
      imageJobService.list().flatMap((job) => {
        if (job.status !== "completed") return [];
        const owner = threadOwnershipForScope(job.threadKind, String(job.scopeId));
        if (!owner.alive) return [];
        return job.artifacts.map((artifact) => ({
          attachmentId: artifact.attachmentId,
          jobId: job.id,
          ...(owner.projectId === undefined ? {} : { projectId: owner.projectId }),
          ...(owner.mode === undefined ? {} : { mode: owner.mode }),
          threadKind: job.threadKind,
          scopeId: job.scopeId,
          mime: artifact.mime,
          size: artifact.size,
          createdAt: job.updatedAt,
        }));
      }),
    videos: () =>
      videoJobService.list().flatMap((job) => {
        if (job.status !== "completed" || job.clip === undefined) return [];
        const owner = threadOwnershipForScope(job.threadKind, String(job.scopeId));
        if (!owner.alive) return [];
        return [
          {
            jobId: job.id,
            ...(owner.projectId === undefined ? {} : { projectId: owner.projectId }),
            ...(owner.mode === undefined ? {} : { mode: owner.mode }),
            threadKind: job.threadKind,
            scopeId: job.scopeId,
            durationSeconds: job.clip.durationSeconds,
            resolution: job.clip.resolution,
            aspectRatio: job.clip.aspectRatio,
            audio: job.options.audio,
            size: job.clip.size,
            createdAt: job.updatedAt,
          },
        ];
      }),
    threadHoldsCanvas,
    ...(deps.claudePublishes === undefined ? {} : { claudePublishes: deps.claudePublishes }),
    claudeAccountName: (account) =>
      persistence.readProviderInstances().find((instance) => String(instance.id) === account)
        ?.displayName,
    synced: () =>
      replicaSyncedLibraryEntries(
        persistence.replicaArtifactProjection.state(),
        syncMembership().local,
      ),
    syncFacts: (entry) =>
      localArtifactSyncFacts(
        persistence.replicaArtifactProjection.state(),
        syncMembership(),
        entry,
      ),
    clock: () => new Date().toISOString() as never,
  });
  const findPublishedSnapshot = deps.findPublishedSnapshot;
  const artifactLibraryRoutes = createArtifactLibraryRouteHandler({
    library: artifactLibraryService,
    windowAuthorityStore,
    tags: canvasTagService,
    mediaTags: mediaArtifactTagService,
    ...(findPublishedSnapshot === undefined
      ? {}
      : {
          findPublishedSnapshot,
          copyClaudePage: (windowId, request) =>
            copyClaudePageToCanvas(
              {
                hostId: LOCAL_HOST_ID,
                findPublishedSnapshot,
                resolveThreadWorkspace: resolveCanvasWorkspace,
                readProject: (projectId) => {
                  const project = persistence.readProject(decodeProjectId(projectId));
                  return project === undefined
                    ? undefined
                    : { id: String(project.id), type: project.type, lifecycle: project.lifecycle };
                },
                importHtml: (request, context, project) =>
                  canvasService.importHtml(request, context, project),
                requestId: randomUUID,
              },
              windowId,
              request,
            ),
        }),
  });
  const artifactMirrorRoutes = createArtifactMirrorRouteHandler({
    mirror: artifactMirrorService,
    allowedRendererHttpOrigin: options.allowedRendererHttpOrigin,
    ...(artifactDelivery ? { delivery: artifactDelivery.delivery } : {}),
    windowAuthorityStore,
  });
  const snapshotCanvas: NonNullable<AgentRunRouteDependencies["snapshotCanvas"]> = (input) =>
    createAgentRunForestCanvasSnapshot({
      mode: input.mode,
      parentThreadId: String(input.parentThreadId),
      title: input.title,
      blocks: input.blocks,
      uuid: randomUUID,
      resolveWorkspace: resolveCanvasWorkspace,
      readProject: (projectId) => {
        try {
          const project = persistence.readProject(decodeProjectId(projectId));
          if (project === undefined) return undefined;
          return { id: String(project.id), type: project.type, lifecycle: project.lifecycle };
        } catch {
          return undefined;
        }
      },
      readMemoryProjectId: (threadId) => {
        try {
          const thread = readToolEnabledThreadWithoutFolder(persistence, decodeThreadId(threadId));
          return thread?.projectId === undefined ? undefined : String(thread.projectId);
        } catch {
          return undefined;
        }
      },
      createCanvas: (request, context, project, blocks) =>
        canvasService.create(request, context, project, blocks),
    });
  // A Canvas's "Allow network" switch is off until a person at this machine
  // turns it on, and its pages then reach the network only through the proxy.
  // The machine's own interface addresses are read on every request, since a
  // laptop's networks change, so no Octant listener is reachable through it
  // even where the machine holds a public address.
  const canvasNetworkAccess = new CanvasNetworkAccessService({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString() as never,
  });
  const canvasNetworkProxy = new CanvasNetworkProxy({
    reserved: () => ({
      addresses: Object.values(networkInterfaces()).flatMap((entries) =>
        (entries ?? []).map((entry) => entry.address),
      ),
      hosts: deps.canvasNetworkOwnHosts?.() ?? [],
    }),
  });
  const designRunTickets = new CanvasDesignRunTickets();
  const canvasRoutes = createCanvasRouteHandler({
    canvasProjection: persistence.canvasProjection,
    canvasService,
    canvasFontCatalog,
    canvasMapTileService,
    resolveDesignFonts,
    canvasLibrary,
    canvasCarriesOutsideContent: (canvasId) =>
      canvasOutsideContentWriters(persistence.journal, canvasId).length > 0,
    canvasNetwork: { access: canvasNetworkAccess, proxy: canvasNetworkProxy },
    ...(options.desktopBridgeSecret === undefined
      ? {}
      : { desktopBridgeSecret: options.desktopBridgeSecret }),
    // `@` in a Canvas document names a file of the Canvas's own thread's
    // folder, the one a cited file opens from: the route checks the reader
    // before it asks where the folder is.
    projectFiles: {
      folder: (owner) =>
        canvasProjectFileRoot(owner, {
          readProject: (projectId) => persistence.readProject(projectId),
          readThreadWithFolderGrant: (threadId) => folderThreadProjection.read(threadId as never),
          codeCheckoutRoot: threadCheckoutRoot,
        }),
    },
    listDesignSystems: async (projectId) => {
      const project = persistence.readProject(decodeProjectId(projectId));
      const folders = project === undefined ? undefined : designSystemFolders(project);
      return folders === undefined ? undefined : designSystemFiles.list(folders);
    },
    resolveDesignSystem: async (projectId, location) => {
      const project = persistence.readProject(decodeProjectId(projectId));
      return resolveCanvasDesignSystem(
        designSystemFiles,
        project === undefined ? undefined : designSystemFolders(project),
        location,
      );
    },
    resolveDesignAssets,
    issueCanvasVideoTicket: ({ jobId, principal, sessionNow, version, windowId }) => {
      const { provenance } = version.definition;
      const holder = { windowId, principal, ...(sessionNow === undefined ? {} : { sessionNow }) };
      if (canvasVideoJob(jobId, provenance) !== undefined) {
        return deps.issueVideoClipTicket?.({
          ...holder,
          jobId,
          authorize: async () => canvasVideoJob(jobId, provenance) !== undefined,
        });
      }
      const canvasId = String(version.canvasId);
      const copy = enclosedCopiesOf(version)?.find(canvasVideoName(String(jobId)));
      if (copy?.status === "comes") return "on-its-way";
      if (copy === undefined) return undefined;
      const { bytes, sha256 } = copy;
      return deps.issueVideoClipTicket?.({
        ...holder,
        // Gone with the artifact, also while somebody watches.
        file: async () => {
          const path = await canvasEnclosures.pathOf(canvasId, sha256);
          return path === undefined ? undefined : { path, size: bytes };
        },
      });
    },
    resolveShareImages,
    shareImages: canvasShareImages,
    designRunTickets,
    ...(deps.findPublishedSnapshot === undefined
      ? {}
      : { findPublishedSnapshot: deps.findPublishedSnapshot }),
    ...(deps.findConnectorApp === undefined ? {} : { findConnectorApp: deps.findConnectorApp }),
    ...(deps.threadReadAuthority === undefined
      ? {}
      : { threadReadAuthority: deps.threadReadAuthority }),
    canvasShareService,
    canvasExportService,
    canvasPublicShareService,
    // A host with no usable `gh` has no GitHub state to read; the gist
    // destination then stays not-connected without spawning anything.
    ...(options.ghExecutable === undefined
      ? {}
      : {
          refreshCanvasExportTargets: () =>
            githubIntegrationIsEffective() ? gistConnection.refresh() : Promise.resolve(),
        }),
    canvasExportFolderService,
    resolveFolderCandidate: (windowId, input) =>
      folderBrowseService.resolveCandidate(windowId, input, { requireOriginalPath: true }),
    canvasCommentService,
    canvasChoiceAnswerService,
    windowAuthorityStore,
    projects: projectService,
    activeContextResolver: (windowId) =>
      resolveCanvasActiveContext(shellService.bootstrap(windowId)),
  });
  return {
    artifactLibraryRoutes,
    artifactLibraryService,
    artifactMirrorRoutes,
    canvasAgentToolPort,
    canvasPreviewRenderer,
    canvasNetworkProxy,
    canvasKeptImages,
    canvasChoiceAnswerService,
    canvasCommentService,
    canvasNetworkAccess,
    canvasPublicShareService,
    canvasRoutes,
    canvasSharePasses,
    canvasService,
    canvasEnclosures,
    canvasEnclosureCollector,
    canvasEventStore,
    canvasFontCatalog,
    canvasVersionImages,
    designRunTickets,
    forgetPurgedCanvasImages,
    replicaArtifactSync,
    resolveCanvasWorkspace,
    threadProjectAssetRoot,
    snapshotCanvas,
  };
}

export type CanvasWiring = ReturnType<typeof wireCanvas>;

/**
 * Appends a re-imported mirrored artifact bundle as a new Canvas version.
 *
 * `CanvasReviseRequest.actor` is restricted to `CanvasActor` (`system`,
 * `local-user`, `agent`), so a person-paired device's `EventActor` travels
 * separately to `CanvasService.revise` for journal envelope attribution.
 */
export function appendArtifactMirrorBundleVersion(input: {
  readonly canvasId: CanvasId;
  readonly definition: unknown;
  readonly actor?: EventActor;
  readonly readCanvasEntry: (canvasId: CanvasId) => CanvasProjectionEntry | undefined;
  readonly readProject: (projectId: ProjectId) =>
    | {
        readonly id: ProjectId;
        readonly type: ThreadRoute;
        readonly lifecycle: "active" | "archived";
      }
    | undefined;
  readonly resolveCanvasWorkspace: (provenance: {
    readonly mode: ThreadRoute;
    readonly threadId: string;
  }) => CanvasWorkspaceScope | undefined;
  readonly canvasService: Pick<CanvasService, "revise">;
  readonly uuid: () => string;
}):
  | { readonly kind: "accepted"; readonly versionId: string }
  | { readonly kind: "denied"; readonly message: string } {
  const entry = input.readCanvasEntry(input.canvasId);
  if (entry === undefined) {
    return { kind: "denied", message: "That artifact is no longer available." };
  }
  let blocks;
  try {
    blocks = decodeCanvasDefinition(input.definition).blocks;
  } catch {
    return { kind: "denied", message: "The file is not a readable artifact bundle." };
  }
  const current = entry.currentVersion;
  const provenance = current.definition.provenance;
  const workspace = input.resolveCanvasWorkspace(provenance);
  if (workspace === undefined) {
    return {
      kind: "denied",
      message: "The Project or thread this artifact belongs to is no longer available.",
    };
  }
  const project =
    provenance.projectId === null ? undefined : input.readProject(provenance.projectId);
  const result = input.canvasService.revise(
    {
      schemaVersion: 1,
      kind: "canvas-revise",
      requestId: input.uuid(),
      canvasId: input.canvasId,
      expectedSequence: current.sequence,
      hostId: LOCAL_HOST_ID,
      mode: provenance.mode,
      workspace,
      originThreadId: provenance.threadId,
      prompt: "Re-imported from the mirrored file.",
      actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
      providerInstanceId: provenance.providerInstanceId,
      modelId: provenance.modelId,
      requestedAuthority: {
        filesystem: false,
        shell: false,
        git: false,
        network: false,
        tools: false,
        subagents: false,
        executionPolicy: "plan",
        permissionPersistence: "current-session",
      },
    },
    {
      mode: provenance.mode,
      projectId: provenance.projectId === null ? null : String(provenance.projectId),
      hostId: String(LOCAL_HOST_ID),
      workspace,
      originThreadId: String(provenance.threadId),
    },
    project === undefined
      ? undefined
      : { id: String(project.id), type: project.type, lifecycle: project.lifecycle },
    blocks,
    undefined,
    input.actor,
  );
  if (result.kind === "accepted") {
    return { kind: "accepted", versionId: String(result.receipt.versionId) };
  }
  // The host's own re-import is never an agent's, so it is never held as a
  // suggestion; were it held, nothing was written.
  return {
    kind: "denied",
    message:
      result.kind === "denied"
        ? result.message
        : "The artifact held the re-import as a suggestion and wrote nothing.",
  };
}

/**
 * Resolves a checkout thread's live checkout root (its managed worktree, external
 * linked worktree, plain folder, or the Project's own main checkout), routing
 * through the shared fail-closed resolver so a missing or moved linked
 * worktree never falls back to the Project's own folder.
 */
export async function resolveThreadCheckoutRoot(input: {
  readonly threadId: string;
  readonly projectId: string;
  readonly readThreadWithCheckout: (
    threadId: string,
  ) => ReturnType<ServerStart["persistence"]["readThreadWithCheckout"]>;
  readonly readProject: ServerStart["persistence"]["readProject"];
  readonly readCodeCheckout: ServerStart["persistence"]["readCodeCheckout"];
  readonly loadManagedReceipt: (
    receiptId: string,
  ) => ReturnType<CanvasDependencies["managedWorktreeReceipts"]["load"]>;
  readonly loadManagedSetForThread?: (
    threadId: string,
  ) => Promise<LoadedManagedWorktreeSet | undefined>;
  readonly loadExternalLinkedWorktree?: (
    checkoutId: string,
  ) => Promise<ExternalLinkedWorktreeBinding | undefined>;
  readonly observeRepository?: (
    repositoryRoot: string,
    signal: AbortSignal,
  ) => Promise<RepositoryIdentityObservation>;
}): Promise<string | undefined> {
  const thread = input.readThreadWithCheckout(input.threadId);
  if (
    thread === undefined ||
    String(thread.projectId) !== input.projectId ||
    thread.lifecycle !== "active"
  ) {
    return undefined;
  }
  const project = input.readProject(thread.projectId);
  const checkout = input.readCodeCheckout(thread.checkoutId);
  const resolved = await resolveCodeCheckoutRoot({
    thread,
    checkout,
    project,
    loadManagedReceipt: input.loadManagedReceipt,
    ...(input.loadManagedSetForThread === undefined
      ? {}
      : { loadManagedSetForThread: input.loadManagedSetForThread }),
    ...(input.loadExternalLinkedWorktree === undefined
      ? {}
      : { loadExternalLinkedWorktree: input.loadExternalLinkedWorktree }),
    ...(input.observeRepository === undefined
      ? {}
      : { observeRepository: input.observeRepository }),
  });
  return resolved?.rootPath;
}
