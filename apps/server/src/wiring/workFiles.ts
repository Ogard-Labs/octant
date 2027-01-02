import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { CodeFilePreviews } from "../preview/codeFilePreviews";
import { CheckoutThreadService } from "../checkout/checkoutThreadService";
import { approvedWorkingFolderId, approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import type { ProjectTerminalService } from "../checkout/projectTerminalService";
import type { PreviewTarget } from "@octant/contracts/previews";
import {
  decodeThreadId,
  decodeThreadMessageQueueCommand,
  decodeThreadMessageQueueScope,
  decodeWindowId,
  IMAGE_LIBRARY_SCOPE_ID,
  type ImageGenerationSaveResult,
  type ProjectId,
  type Project,
  type ProviderInstance,
  type ProviderInstanceId,
  type ThreadId,
  type ThreadWithCheckout,
  type ThreadWithFolderGrant,
  type WindowId,
} from "@octant/contracts";
import { createHash, randomUUID } from "node:crypto";
import { createWorkMutationRouteHandler } from "../workMutationRoutes";
import { createWorkFileListingRouteHandler } from "../workFileListingRoutes";
import { WorkFileListingService } from "../folder/workFileListingService";
import { WorkFilePreviewRefs } from "../folder/workFilePreviewRefs";
import { liveWorkFilesystem } from "../folder/workFilesystemPort";
import { WorkMutationEventStore } from "../folder/workMutationEventStore";
import type { WorkArtifactEntry } from "../folder/workArtifactProjection";
import { WorkMutationService } from "../folder/workMutationService";
import { WorkResolutionService } from "../folder/workResolutionService";
import { createWorkResearchRouteHandler } from "../workResearchRoutes";
import { WorkResearchService } from "../folder/workResearchService";
import { WorkResearchEventStore } from "../folder/workResearchEventStore";
import type { FolderThreadProjection } from "../folder/folderThreadProjection";
import { WorkResearchProjection } from "../folder/workResearchProjection";
import { createWorkResearchSourcePort } from "../folder/workResearchSourcePort";
import { saveGeneratedCodeImage, saveGeneratedImageUnder } from "../image/generatedImageSave";
import { createImageRouteHandler } from "../image/imageRoutes";
import { createVideoRouteHandler } from "../video/videoRoutes";
import { videoOfferDecisionRules } from "../video/videoOfferDecisionRules";
import { imageOfferDecisionRules } from "../image/imageOfferDecisionRules";
import { RepoLessonService } from "../lessons/repoLessonService";
import { repoLessonRoots } from "../lessons/repoLessonRoots";
import type { HarnessWiring } from "./harness";
import { harnessOffRefusal, type OctantHarnessSwitchStore } from "../harness/octantHarnessSwitch";
import { createServiceOfferRouteHandler } from "../offers/serviceOfferRoutes";
import type { AppleSpeechEngine } from "../speech/appleSpeechEngine";
import { createSpeechRouteHandler } from "../speech/speechRoutes";
import { narrationDecision } from "../speech/narrationTool";
import { transcriptionDecision } from "../speech/transcriptionTool";
import {
  createPreviewRouteHandler,
  resolvePreviewActiveContext,
  resolvePreviewAuthority,
} from "../previewRoutes";
import { createPreviewHandoffBridgeRouteHandler } from "../previewHandoffRoutes";
import { createOfficeScope } from "../preview/previewOfficeScope";
import { PreviewService } from "../preview/previewService";
import { derivePreviewHostId } from "../preview/previewHostIdentity";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import {
  defaultShellSettings,
  listEligibleImageProfiles,
  type PreviewPosture,
} from "@octant/domain";
import { MAX_JSON_REQUEST_BODY_SIZE, type ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { FoundationsWiring } from "./foundations";
import type { WorkspaceWiring } from "./workspace";
import type { ProvidersWiring } from "./providers";
import type { CheckoutRuntimeWiring } from "./checkoutRuntime";
import type { CheckoutThreadWiring } from "./checkoutThreads";
import type { FolderThreadWiring } from "./folderThreads";
import type { ContextWiring } from "./context";
import type { HarnessStateWiring } from "./harnessState";
import { CitedHostContentStore } from "../fileImagePreview";
import { createServerWorkFileListing } from "../serverProjects/serverWorkFiles";

export type WorkFilesDependencies = Pick<ServerStart, "options" | "persistence"> &
  Pick<
    AuthorityWiring,
    | "codeSessionAuthority"
    | "isAuthenticatedPairedDeviceSessionCurrent"
    | "onWindowRevoked"
    | "serviceOffers"
    | "speechGates"
    | "windowAuthorityStore"
  > &
  Pick<
    WorkspaceWiring,
    "keptImageChoices" | "keptVideoChoices" | "projectService" | "shellService"
  > &
  Pick<
    ProvidersWiring,
    | "credentialResolver"
    | "imageJobService"
    | "providerDataDirectory"
    | "subscriptionOAuth"
    | "videoJobService"
  > &
  Pick<HarnessWiring, "completeRepoLesson"> &
  Pick<
    CheckoutRuntimeWiring,
    | "routeCheckoutThreadService"
    | "checkoutThreadService"
    | "codeOperationRuntime"
    | "coordinatorService"
  > &
  Pick<CheckoutThreadWiring, "roots"> &
  Pick<
    FolderThreadWiring,
    | "folderThreadService"
    | "folderTurnService"
    | "canOpenWorkspaceThread"
    | "workCoordinatorService"
    | "sendThreadTurn"
    | "threadMessageQueue"
  > &
  Readonly<{
    localSpeechEngine: AppleSpeechEngine;
    folderThreadProjection: FolderThreadProjection;
    /** Absent where the host runs no terminals. */
    projectTerminals: Pick<ProjectTerminalService, "startedIn"> | undefined;
  }> &
  Pick<ContextWiring, "windowCanOpenThread"> &
  Pick<HarnessStateWiring, "serverConnection" | "serverProjectStore"> &
  Pick<
    FoundationsWiring,
    "resolveThreadStrict" | "resolveHostStrict" | "workArtifactProjection" | "folderTurnProjection"
  >;

export function wireWorkFiles(deps: WorkFilesDependencies) {
  const {
    credentialResolver,
    serviceOffers,
    imageJobService,
    videoJobService,
    isAuthenticatedPairedDeviceSessionCurrent,
    onWindowRevoked,
    keptImageChoices,
    keptVideoChoices,
    options,
    persistence,
    projectService,
    providerDataDirectory,
    routeCheckoutThreadService,
    roots,
    shellService,
    windowAuthorityStore,
    windowCanOpenThread,
    workArtifactProjection,
    folderThreadService,
    folderThreadProjection,
    folderTurnProjection,
    serverConnection,
    serverProjectStore,
  } = deps;

  const previewHostId = derivePreviewHostId(providerDataDirectory);
  const workResolutionService = new WorkResolutionService(liveWorkFilesystem);
  const workMutationEventStore = new WorkMutationEventStore({
    journal: persistence.journal,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
  });
  const workMutationService = new WorkMutationService({
    filesystem: liveWorkFilesystem,
    resolution: workResolutionService,
    projection: workArtifactProjection,
    eventStore: workMutationEventStore,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    hostId: previewHostId,
  });
  const workMutationRoutes = createWorkMutationRouteHandler({
    service: workMutationService,
    persistence,
    readThread: (threadId) => folderThreadProjection.read(threadId),
    readArtifact: (artifactId) => workArtifactProjection.lookup(artifactId),
    projects: projectService,
    windowAuthorityStore,
    maxJsonBodySize: MAX_JSON_REQUEST_BODY_SIZE,
  });
  // Minted by the folder listing, read by the preview target resolver. It
  // holds no authority of its own: a resolved path is still confined to the
  // Project root, and the preview route still requires that Project to be the
  // window's active one.
  const workFilePreviewRefs = new WorkFilePreviewRefs({
    hostId: previewHostId,
    uuid: randomUUID,
  });
  // Shared by the Files panel route and a Side Chat about a folder thread, so
  // both list a Project folder with the same confinement and ordering.
  const workFileListingService = new WorkFileListingService({
    filesystem: liveWorkFilesystem,
    previewRefs: {
      hostId: previewHostId,
      mint: (id, path, project) =>
        project === undefined ? undefined : workFilePreviewRefs.mint(id, path, project),
    },
    // The same projection the mutation service writes to, so a file the
    // panel calls Work's own is one this host recorded writing.
    artifactsForProject: (projectId) => {
      const project = persistence.readProject(projectId);
      if (project?.type !== THREAD_ROUTE.folder) return [];
      return [...workArtifactProjection.snapshot().values()].flatMap((entry) => {
        const source = workArtifactPreviewSource(project, entry);
        if (!source.ok) return [];
        return [
          {
            ...entry,
            relativePath:
              source.folder === project.binding.canonicalRoot
                ? entry.relativePath
                : `${source.folder}/${entry.relativePath}`,
          },
        ];
      });
    },
    // A provider writes with its own tools and never calls the mutation
    // service, so the artifact projection alone would show most of a
    // Project's real output as files the folder merely happened to hold.
    // The turns' own observations are the other half of that answer.
    pathsWrittenByTurns: (projectId) =>
      folderTurnProjection
        .listForProject(projectId)
        .flatMap((turn) => turn.wroteFiles?.paths ?? []),
  });
  const workCitedHostContent = new CitedHostContentStore();
  onWindowRevoked((windowId) => workCitedHostContent.revokeWindow(windowId));
  const workFileListingRoutes = createWorkFileListingRouteHandler({
    service: workFileListingService,
    persistence,
    projects: projectService,
    windowAuthorityStore,
    readThread: (threadId) => folderThreadProjection.read(threadId),
    previewRefs: workFilePreviewRefs,
    resolveStrict: deps.resolveThreadStrict,
    citedHostContent: workCitedHostContent,
    ...(deps.projectTerminals === undefined ? {} : { projectTerminals: deps.projectTerminals }),
    server: createServerWorkFileListing({
      store: serverProjectStore,
      connection: serverConnection,
      thread: (id) => folderThreadProjection.read(id),
      canOpen: (windowId, threadId) => windowCanOpenThread(windowId, "thread.folder", threadId),
      clock: () => new Date().toISOString(),
    }),
  });
  const speechRoutes = createSpeechRouteHandler({
    gates: deps.speechGates,
    localEngine: deps.localSpeechEngine,
    readVoiceSettings: () =>
      (persistence.readShellSettings()?.settings ?? defaultShellSettings()).voice,
    listInstances: () => persistence.readProviderInstances(),
    readStrict: deps.resolveHostStrict,
    windowAuthorityStore,
    ...(credentialResolver === undefined ? {} : { credentialResolver }),
    ...(deps.subscriptionOAuth === undefined
      ? {}
      : { subscriptionOAuthHost: deps.subscriptionOAuth }),
    verifyCallTarget: async ({ principal, target }) => {
      if (principal.kind !== "local-window") {
        return {
          ok: false,
          message: "Live voice sessions require a local desktop window.",
          status: 403,
        };
      }
      const threadKind =
        target.mode === THREAD_ROUTE.checkout
          ? ("thread.checkout" as const)
          : target.mode === THREAD_ROUTE.folder
            ? ("thread.folder" as const)
            : ("thread.text" as const);
      let threadId: ReturnType<typeof decodeThreadId>;
      try {
        threadId = decodeThreadId(target.threadId);
      } catch {
        return { ok: false, message: "The requested call thread ID is invalid.", status: 400 };
      }
      const canOpen = await windowCanOpenThread(
        decodeWindowId(principal.windowId),
        threadKind,
        String(threadId),
        principal,
      );
      if (!canOpen) {
        return { ok: false, message: "This window cannot open the requested thread.", status: 403 };
      }
      if (target.mode === THREAD_ROUTE.checkout) {
        const thread = persistence.readThreadWithCheckout(threadId);
        if (
          thread === undefined ||
          thread.lifecycle !== "active" ||
          thread.completedAt !== undefined
        ) {
          return {
            ok: false,
            message: "Voice calls require an active thread that is not marked Done.",
            status: 409,
          };
        }
        return { ok: true };
      }
      if (target.mode === THREAD_ROUTE.folder) {
        const thread = folderThreadProjection.read(threadId);
        if (
          thread === undefined ||
          thread.lifecycle !== "active" ||
          thread.completedAt !== undefined
        ) {
          return {
            ok: false,
            message: "Voice calls require an active thread that is not marked Done.",
            status: 409,
          };
        }
        return { ok: true };
      }
      const textView = persistence.readFolderlessThreadView(threadId);
      if (textView === undefined || textView.thread.lifecycle !== "active") {
        return {
          ok: false,
          message: "Voice calls require an active thread.",
          status: 409,
        };
      }
      return { ok: true };
    },
    coordinatorVoice: {
      readEvidence: async ({ principal, mode, coordinatorThreadId }) => {
        if (principal.kind !== "local-window") {
          return {
            ok: false,
            message: "Coordinator voice briefings require a local desktop window.",
            status: 403,
          };
        }
        const winId = decodeWindowId(principal.windowId);
        const threadKind =
          mode === "checkout" ? ("thread.checkout" as const) : ("thread.folder" as const);
        const canOpen = await windowCanOpenThread(
          winId,
          threadKind,
          coordinatorThreadId,
          principal,
        );
        if (!canOpen) {
          return {
            ok: false,
            message: "This window cannot access the requested coordinator thread.",
            status: 403,
          };
        }
        if (mode === "folder") {
          const rawWorkItems = deps.workCoordinatorService.readVoiceEvidence(
            coordinatorThreadId,
            winId,
          );
          const visibleWorkIds = new Set<string>();
          for (const item of rawWorkItems) {
            if (item.evidenceKey.startsWith("linked:")) {
              if (item.grantActive && item.visibleToCaller) visibleWorkIds.add(item.workerId);
              continue;
            }
            const allowed = await windowCanOpenThread(
              winId,
              "thread.folder",
              item.workerId,
              principal,
            );
            if (allowed) visibleWorkIds.add(item.workerId);
          }
          return {
            ok: true,
            items: rawWorkItems.map((item) => ({
              ...item,
              visibleToCaller: item.visibleToCaller && visibleWorkIds.has(item.workerId),
            })),
          };
        }
        // Pre-verify caller visibility on every local Code worker and active grant on linked workers.
        const rawItems = deps.coordinatorService.readVoiceEvidence(coordinatorThreadId);
        const visibleIds = new Set<string>();
        for (const item of rawItems) {
          if (item.evidenceKey.startsWith("linked:")) {
            if (item.grantActive && item.visibleToCaller) visibleIds.add(item.workerId);
            continue;
          }
          const allowed = await windowCanOpenThread(
            winId,
            "thread.checkout",
            item.workerId,
            principal,
          );
          if (allowed) visibleIds.add(item.workerId);
        }
        return {
          ok: true,
          items: rawItems.map((item) => ({
            ...item,
            visibleToCaller: item.visibleToCaller && visibleIds.has(item.workerId),
          })),
        };
      },
      sendToWorker: async ({
        principal,
        mode,
        coordinatorThreadId,
        workerId,
        text,
        utteranceId,
      }) => {
        if (principal.kind !== "local-window") {
          return {
            status: "refused",
            message: "Coordinator voice follow-ups require a local host window.",
          };
        }
        const winId = decodeWindowId(principal.windowId);
        // Revalidate live coordinator membership immediately before dispatch.
        const liveRoster =
          mode === "folder"
            ? deps.workCoordinatorService.readVoiceEvidence(coordinatorThreadId, winId)
            : deps.coordinatorService.readVoiceEvidence(coordinatorThreadId);
        const member = liveRoster.find((item) => item.workerId === workerId);
        if (member === undefined || !member.linked || !member.grantActive) {
          return {
            status: "refused",
            message:
              "That worker is no longer in this coordinator's active scope. Nothing was sent.",
          };
        }
        if (member.evidenceKey.startsWith("linked:")) {
          return {
            status: "refused",
            message:
              "Cross-computer spoken follow-ups are not dispatched locally. Open that linked worker directly.",
          };
        }
        const threadKind =
          mode === "checkout" ? ("thread.checkout" as const) : ("thread.folder" as const);
        const canOpen = await windowCanOpenThread(winId, threadKind, workerId, principal);
        if (!canOpen) {
          return {
            status: "refused",
            message: "This window cannot access that worker thread. Nothing was sent.",
          };
        }
        const harnessOff = workerHarnessRefusal(
          persistence,
          folderThreadProjection,
          mode,
          workerId,
        );
        if (harnessOff !== undefined) {
          return { status: "refused", message: harnessOff, mayResend: true };
        }
        const routeMode = mode === "checkout" ? THREAD_ROUTE.checkout : THREAD_ROUTE.folder;
        try {
          const accepted = await deps.sendThreadTurn({
            windowId: principal.windowId,
            mode: routeMode,
            threadId: workerId,
            prompt: text,
          });
          if (accepted) return { receiptId: utteranceId };
          // If the worker is currently busy, enqueue via the thread message queue with
          // idempotent utteranceId instead of reporting an uncertain receipt.
          const scope = decodeThreadMessageQueueScope({ mode: routeMode, threadId: workerId });
          const read = await deps.threadMessageQueue.read(winId, scope);
          if (read.status !== "ready") {
            return {
              status: "refused",
              message: "That worker cannot accept queued follow-ups right now.",
              mayResend: true,
            };
          }
          const queued = await deps.threadMessageQueue.execute(
            winId,
            decodeThreadMessageQueueCommand({
              kind: "enqueue",
              scope,
              requestId: randomUUID(),
              expectedVersion: read.snapshot.version,
              messageId: utteranceIdToQueueGuid(utteranceId),
              payload: {
                mode: routeMode,
                prompt: text,
              },
            }),
          );
          if (queued.status === "applied" || queued.status === "duplicate") {
            return { receiptId: utteranceId };
          }
          if (queued.status === "refused") {
            return {
              status: "refused",
              message: queued.message ?? "Could not queue follow-up for that busy worker.",
              mayResend: true,
            };
          }
          return { status: "uncertain" };
        } catch {
          return { status: "uncertain" };
        }
      },
    },
  });
  const imageProfiles = {
    listInstances: () => persistence.readProviderInstances(),
    readImageGenerationSettings: () =>
      (persistence.readShellSettings()?.settings ?? defaultShellSettings()).imageGeneration,
  };
  const repoLessons = new RepoLessonService({
    offers: serviceOffers,
    root: repoLessonRoots({
      persistence,
      checkoutThreads: routeCheckoutThreadService,
      codeSessions: deps.codeSessionAuthority,
      codeRoots: roots,
      folderThreads: folderThreadProjection,
      canOpen: windowCanOpenThread,
    }),
    complete: deps.completeRepoLesson,
  });
  const serviceOfferRoutes = createServiceOfferRouteHandler({
    lessons: repoLessons,
    offers: serviceOffers,
    rules: {
      ...imageOfferDecisionRules({
        ...imageProfiles,
        kept: keptImageChoices,
      }),
      ...videoOfferDecisionRules({ kept: keptVideoChoices }),
      transcribe: transcriptionDecision,
      narrate: narrationDecision,
    },
    listImageProfiles: () =>
      listEligibleImageProfiles(
        imageProfiles.listInstances(),
        imageProfiles.readImageGenerationSettings().customSources,
      ),
    authorizeScope: (windowId, threadKind, scopeId, principal) =>
      windowCanOpenThread(windowId, threadKind, String(scopeId), principal),
    windowAuthorityStore,
    now: Date.now,
  });
  const videoRoutes = createVideoRouteHandler({
    jobs: videoJobService,
    authorizeScope: (windowId, threadKind, scopeId, principal) =>
      windowCanOpenThread(windowId, threadKind, String(scopeId), principal),
    isPairedDeviceSessionCurrent: isAuthenticatedPairedDeviceSessionCurrent,
    windowAuthorityStore,
  });
  onWindowRevoked((windowId) => videoRoutes.revokeWindow(windowId));
  const imageRoutes = createImageRouteHandler({
    jobs: imageJobService,
    ...imageProfiles,
    authorizeScope: async (windowId, threadKind, scopeId, principal) => {
      const threadId = String(scopeId);
      // The library is host-wide: window capability already proved the
      // caller is a registered window, and the scope id is fixed.
      if (threadKind === "image-library") return threadId === String(IMAGE_LIBRARY_SCOPE_ID);
      return windowCanOpenThread(windowId, threadKind, threadId, principal);
    },
    saveToProject: async (input) => {
      if (input.threadKind === "thread.text") {
        return {
          status: "refused",
          reason: "These artifacts do not grant access to files.",
        } satisfies ImageGenerationSaveResult;
      }
      try {
        if (input.threadKind === "thread.checkout") {
          const view = await routeCheckoutThreadService.read(
            input.windowId,
            decodeThreadId(String(input.scopeId)),
          );
          return await saveGeneratedCodeImage({ ...input, view }, roots);
        }
        if (input.threadKind === "thread.folder") {
          const thread = await folderThreadService
            .thread(input.windowId, String(input.scopeId))
            .catch(() => undefined);
          const project =
            thread === undefined ? undefined : persistence.readProject(thread.projectId);
          if (
            project === undefined ||
            project.type !== THREAD_ROUTE.folder ||
            project.lifecycle !== "active"
          ) {
            return {
              status: "refused",
              reason: "The Project is unavailable.",
            } satisfies ImageGenerationSaveResult;
          }
          return await saveGeneratedImageUnder({
            root: project.binding.canonicalRoot,
            relativePath: input.relativePath,
            bytes: input.bytes,
          });
        }
        return {
          status: "refused",
          reason: "The Image Library grants no filesystem authority.",
        } satisfies ImageGenerationSaveResult;
      } catch {
        return {
          status: "failed",
          reason: "The image could not be saved.",
        } satisfies ImageGenerationSaveResult;
      }
    },
    windowAuthorityStore,
  });
  // Work research. Sources are observed read-only through the
  // confined filesystem port, so a brief can only cite files inside the
  // approved Project root; kinds this host cannot re-read without egress
  // are reported unsupported rather than recorded as fresh.
  const workResearchProjection = new WorkResearchProjection();
  const workResearchService = new WorkResearchService({
    projection: workResearchProjection,
    eventStore: new WorkResearchEventStore({
      journal: persistence.journal,
      uuid: randomUUID,
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    }),
    sources: createWorkResearchSourcePort({
      filesystem: liveWorkFilesystem,
      resolveProjectRoot: (projectId) => {
        const project = persistence.readProject(projectId);
        if (project === undefined || project.type !== THREAD_ROUTE.folder) return undefined;
        if (project.lifecycle !== "active") return undefined;
        return project.binding.canonicalRoot;
      },
    }),
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString(),
  });
  // Hydration replays only `work-research` history, so unrelated journal
  // growth cannot abort it. If the research history itself outgrows the scan
  // bound the projection is not a faithful rebuild, so the routes report
  // research unavailable instead of serving a projection that would read as
  // "you have no briefs" and answer mutations on durable briefs as missing.
  const workResearchProjectionRebuilt =
    workResearchService.hydrate().status !== "snapshot-required";
  if (!workResearchProjectionRebuilt) {
    console.warn(
      "Work research projection requires a snapshot; research reports unavailable on this host.",
    );
  }
  const workResearchRoutes = createWorkResearchRouteHandler({
    service: workResearchService,
    projection: workResearchProjection,
    projectionRebuilt: () => workResearchProjectionRebuilt,
    persistence,
    projects: projectService,
    windowAuthorityStore,
    maxJsonBodySize: MAX_JSON_REQUEST_BODY_SIZE,
  });
  const codeFiles = new CodeFilePreviews({
    hostId: previewHostId,
    uuid: randomUUID,
    withOfficeSave: deps.codeOperationRuntime?.withOfficeSave,
    async resolve(windowId, request) {
      const project = persistence.readProject(request.projectId);
      if (
        !(deps.checkoutThreadService instanceof CheckoutThreadService) ||
        project?.type !== THREAD_ROUTE.checkout ||
        project.lifecycle !== "active"
      )
        return undefined;
      const source = await deps.checkoutThreadService.resolvePreviewFile(windowId, request);
      if (source === undefined) return undefined;
      const binding = (current: Project | undefined) => {
        if (current?.type !== THREAD_ROUTE.checkout || current.lifecycle !== "active")
          return undefined;
        return approvedWorkingFolderId(
          current,
          request.relativePath.startsWith("/") ? source.folder : current.binding.canonicalRoot,
        );
      };
      const folder = binding(project);
      if (folder === undefined) return undefined;
      return {
        ...source,
        identity: JSON.stringify([source.identity, folder]),
        current: () =>
          source.current() && binding(persistence.readProject(request.projectId)) === folder,
      };
    },
  });
  const previewService = new PreviewService({
    officeScope: createOfficeScope({
      persistence,
      artifacts: workArtifactProjection,
      readThread: (id) => folderThreadProjection.read(id),
      runningAccess: (id) => deps.folderTurnService.runningTurnAccess(id),
      effectiveCode: (windowId, thread) => {
        if (!deps.canOpenWorkspaceThread(windowId, THREAD_ROUTE.checkout, thread.id)) return;
        const session = deps.codeSessionAuthority.effectiveThread(windowId, thread);
        return (deps.codeOperationRuntime?.threadWithActiveTurnPosture?.(session) ?? session)
          .executionPolicy;
      },
    }),
    hostId: previewHostId,
    budget: {
      maxSniffBytes: 4096,
      maxByteSize: 8 * 1024 * 1024,
      maxRenderBytes: 4 * 1024 * 1024,
    },
    textBudget: { maxLinesPerChunk: 200, maxBytesPerChunk: 64 * 1024 },
    targetResolver: {
      async resolve(target, windowId, limit) {
        const { projectId, opaqueRef, kind } = target;
        if (kind === "file") {
          if (target.checkoutThreadId !== undefined) {
            const source = await codeFiles.resolveFile(windowId, target, limit);
            return source === undefined
              ? { ok: false, code: "not-found" }
              : { ok: true, ...source };
          }
          const resolve = () =>
            workFilePreviewRefs.resolveFile(persistence.readProject(projectId), target);
          const source = resolve();
          return source === undefined
            ? { ok: false, code: "not-found" }
            : { ok: true, ...source, current: () => resolve() !== undefined };
        }
        if (kind !== "artifact-version") return { ok: false, code: "not-found" };
        for (const entry of workArtifactProjection.snapshot().values()) {
          if (entry.projectId === projectId && entry.artifactRef === opaqueRef && !entry.deleted) {
            return workArtifactPreviewSource(persistence.readProject(projectId), entry);
          }
        }
        return { ok: false, code: "not-found" };
      },
    },
    projectRootResolver: {
      async resolve(id) {
        const project = persistence.readProject(id);
        if (
          project === undefined ||
          project.type === THREAD_ROUTE.text ||
          project.lifecycle !== "active"
        ) {
          return { ok: false, code: "unavailable" };
        }
        return { ok: true, canonicalRoot: project.binding.canonicalRoot };
      },
    },
  });
  const previewRouteDependencies = {
    service: previewService,
    codeFile: codeFiles.mint.bind(codeFiles),
    windowAuthorityStore,
    projects: projectService,
    activeContextResolver: (windowId: WindowId, target?: PreviewTarget) =>
      resolvePreviewActiveContext(shellService.bootstrap(windowId), target),
    // Plan mode is a checkout execution policy. Hide and server-enforce
    // every host handoff flag for plan-mode threads so Finder reveal,
    // Quick Look, and open-external can never be commanded from a read-only
    // thread even when a renderer capability flag slipped through.
    postureResolver: (
      windowId: WindowId,
      projectId: ProjectId,
      resolvedThreadId?: ReturnType<typeof decodeThreadId>,
    ): PreviewPosture => {
      const activeContext = resolvePreviewActiveContext(shellService.bootstrap(windowId), {
        projectId,
      });
      const threadId = resolvedThreadId ?? activeContext.activeThreadId;
      if (activeContext.mode !== THREAD_ROUTE.checkout || threadId === undefined) {
        return "approval-gated";
      }
      const thread = persistence.readThreadWithCheckout(threadId);
      if (thread === undefined) return "approval-gated";
      if (thread.executionPolicy === "plan") return "plan";
      if (thread.executionPolicy === "full-access") return "full";
      return "approval-gated";
    },
    checkoutThreadResolver: (threadId: ReturnType<typeof decodeThreadId>) =>
      persistence.readThreadWithCheckout(threadId),
    hostId: previewHostId,
    maxJsonBodySize: MAX_JSON_REQUEST_BODY_SIZE,
  };
  const previewRoutes = createPreviewRouteHandler(previewRouteDependencies);
  const previewHandoffBridgeRoutes = createPreviewHandoffBridgeRouteHandler({
    desktopBridgeSecret: options.desktopBridgeSecret,
    windowAuthorityStore,
    resolve: async ({ windowId, target, kind, signal }) => {
      const authority = await resolvePreviewAuthority(previewRouteDependencies, windowId, target);
      if (authority.kind !== "ok") {
        return { kind: "unauthorized", targetId: target.targetId };
      }
      // The desktop bridge is always the local host, but the handoff still
      // re-runs the full preview authority (mode/Project/thread/posture) and
      // resolves the opaque ref to the confined path before the native
      // executor touches the filesystem.
      return previewService.handoff({
        authority: authority.context,
        principalKind: "local-window",
        target,
        kind,
        ...(signal === undefined ? {} : { signal }),
      });
    },
  });
  return {
    imageRoutes,
    videoRoutes,
    serviceOfferRoutes,
    repoLessons,
    previewHandoffBridgeRoutes,
    previewRoutes,
    speechRoutes,
    workFileListingRoutes,
    workFileListingService,
    workMutationRoutes,
    workResearchProjection,
    workResearchRoutes,
  };
}

export type WorkFilesWiring = ReturnType<typeof wireWorkFiles>;

const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRAILING_GUID_PATTERN = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/**
 * Maps any voice utterance ID (including prefixed desktop IDs like `call-utt-<uuid>`
 * or provider call IDs) to a deterministic RFC 4122 GUID so busy-worker queue
 * commands satisfy `GuidSchema` while preserving exact duplicate idempotency.
 */
export function utteranceIdToQueueGuid(utteranceId: string): string {
  const trimmed = utteranceId.trim();
  if (GUID_PATTERN.test(trimmed)) return trimmed.toLowerCase();
  const embedded = TRAILING_GUID_PATTERN.exec(trimmed);
  if (embedded?.[1] !== undefined) return embedded[1].toLowerCase();
  const bytes = Uint8Array.from(
    createHash("sha256").update(`octant-voice-utt:${trimmed}`).digest().subarray(0, 16),
  );
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Buffer.from(bytes).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Why a worker takes no spoken follow-up now: Octant Harness runs it, and the
 * harness is off. Asked before anything is sent or queued, so the person hears
 * a refusal and never that the delivery is uncertain.
 */
export function workerHarnessRefusal(
  store: OctantHarnessSwitchStore & {
    readonly readThreadWithCheckout: (
      id: ThreadId,
    ) => Pick<ThreadWithCheckout, "providerInstanceId"> | undefined;
    readonly readProviderInstance: (
      id: ProviderInstanceId,
    ) => Pick<ProviderInstance, "driverKind"> | undefined;
  },
  folderThreads: {
    readonly read: (id: ThreadId) => Pick<ThreadWithFolderGrant, "providerInstanceId"> | undefined;
  },
  mode: "checkout" | "folder",
  workerId: string,
): string | undefined {
  const id = decodeThreadId(workerId);
  const worker = mode === "checkout" ? store.readThreadWithCheckout(id) : folderThreads.read(id);
  return worker === undefined
    ? undefined
    : harnessOffRefusal(store, store.readProviderInstance(worker.providerInstanceId));
}

/** A saved artifact's root is its immutable recorded add/binding identity, never today's default. */
export function workArtifactPreviewSource(project: Project | undefined, entry: WorkArtifactEntry) {
  if (
    project?.type !== THREAD_ROUTE.folder ||
    project.lifecycle !== "active" ||
    String(project.id) !== String(entry.projectId) ||
    entry.deleted
  )
    return { ok: false, code: "not-found" } as const;
  const folder = approvedWorkingFolderRoot(project, entry.workingFolderId);
  if (folder === undefined) return { ok: false, code: "not-found" } as const;
  return {
    ok: true,
    folder,
    relativePath: entry.relativePath,
    displayName: entry.displayName,
  } as const;
}
