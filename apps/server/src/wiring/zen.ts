import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { readToolEnabledTextView } from "../folderless/folderlessToolAuthority";
import { hostAttachmentPicturesUnder } from "../image/attachmentPicture";
import { randomUUID } from "node:crypto";
import { assistantTranscript } from "../folderless/assistantTranscript";
import { createFolderTurnRouteHandler } from "../folderTurnRoutes";
import type { HubActScopeSlot } from "../hub/hubActScope";
import { createNavigatorAssistantRouteHandler } from "../navigatorAssistant/navigatorAssistantRoutes";
import {
  NavigatorAssistantService,
  NavigatorAssistantServiceError,
} from "../navigatorAssistant/navigatorAssistantService";
import { readCanvasForWindow, resolveCanvasActiveContext } from "../canvasRoutes";
import { createZenRouteHandler } from "../zenRoutes";
import { createZenBackgroundRouteHandler } from "../zenBackgroundRoutes";
import { ZenFocusZoneStore } from "../zen/zenFocusZoneStore";
import { ZenService } from "../zen/zenService";
import { ZenBackgroundStore } from "../zen/zenBackgroundStore";
import {
  LOCAL_HOST_ID,
  ZenError,
  type ThreadWithoutFolder,
  type ThreadId,
  type WindowId,
} from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain";
import { ZenThreadCatalog } from "../zen/zenThreadCatalog";
import { localHostDisplayName } from "../localHostDisplayName";
import { isFirstPartyIntegrationEffective } from "../github/githubIntegrationEffective";
import { ZenAssistantTools } from "../zen/zenAssistantTools";
import { isRoutineHostScope } from "../routineHostScope";
import {
  hostSiblingThreadSource,
  type HostSiblingThreadsSlot,
} from "../siblingThreads/hostSiblingThreadSource";
import {
  navigatorThreadSource,
  navigatorThreadTools,
  resolveNavigatorThread,
} from "../siblingThreads/navigatorThreadSource";
import { NavigatorFollowedThreads } from "../navigatorAssistant/navigatorFollowedThreads";
import { NavigatorOpenRequests } from "../navigatorAssistant/navigatorOpenRequests";
import { NavigatorProposalService } from "../navigatorAssistant/navigatorProposalService";
import {
  NavigatorSavedFollowingService,
  type NavigatorSavedFollowingDataSlot,
} from "../navigatorAssistant/navigatorSavedFollowingService";
import { JournalNavigatorSavedFollowingStore } from "../navigatorAssistant/navigatorSavedFollowingStore";
import { createNavigatorTools, type NavigatorStopSlot } from "../navigatorAssistant/navigatorTools";
import { readApprovalOutsideContent } from "../context/externalContentTaintProjection";
import type { SiblingThreadSource } from "../siblingThreads/siblingThreadTools";
import { zenLayoutOf } from "../zen/zenLayoutReadPort";
import { MAX_JSON_REQUEST_BODY_SIZE, type ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { FoundationsWiring } from "./foundations";
import type { UsageWiring } from "./usage";
import type { WorkspaceWiring } from "./workspace";
import type { ProvidersWiring } from "./providers";
import type { BrowserWiring } from "./browser";
import type { CheckoutRuntimeWiring } from "./checkoutRuntime";
import type { CheckoutToolingWiring } from "./checkoutTooling";
import type { FolderlessThreadWiring } from "./folderlessThreads";
import type { FolderThreadWiring } from "./folderThreads";
import type { IntegrationsWiring } from "./integrations";

export type ZenDependencies = Pick<ServerStart, "persistence"> &
  Pick<IntegrationsWiring, "githubExtensionSnapshot" | "siblingThreadsService"> &
  Pick<
    AuthorityWiring,
    | "windowAuthorityStore"
    | "isPairedDeviceScope"
    | "isRestrictedDeviceScope"
    | "liveTurns"
    | "machineChangeFeed"
    | "onWindowRevoked"
  > &
  Pick<UsageWiring, "zenEventStore"> &
  Pick<WorkspaceWiring, "projectService" | "shellService"> &
  Pick<ProvidersWiring, "providerDataDirectory" | "connectorHistory"> &
  Pick<BrowserWiring, "windowHoldsProject"> &
  Pick<CheckoutRuntimeWiring, "codeOperationRuntime"> &
  Pick<CheckoutToolingWiring, "projectTerminals"> &
  Pick<
    FolderlessThreadWiring,
    "folderlessThreadService" | "contributeFolderlessTools" | "navigatorAssistantBindings"
  > &
  Pick<FolderThreadWiring, "folderTurnService" | "sendThreadTurn" | "startProjectThread"> &
  Pick<
    FoundationsWiring,
    "providerRuntimeRegistry" | "folderThreadProjection" | "resolveThreadStrict" | "zenDeskSlot"
  > & {
    /** The host's view of open folder and checkout threads, bound once those runtimes exist. */
    readonly hostSiblingThreadsSlot: HostSiblingThreadsSlot;
    /** The host's Stop for a thread, bound after this is built. */
    readonly navigatorStopSlot: NavigatorStopSlot;
    /** Authoritative live data for Navigator's saved following and briefings, bound after Work/Code wire. */
    readonly navigatorSavedFollowingDataSlot?: NavigatorSavedFollowingDataSlot;
    /** The member's Act item for its hub, bound by the hub side after this is built. */
    readonly hubActScopeSlot: HubActScopeSlot;
  };

/** What a caller sees before the host's thread view is bound: no thread at all. */
const NO_THREADS: SiblingThreadSource = {
  thread: () => undefined,
  projectThreads: () => [],
  readTranscript: async () => undefined,
};

export function wireZen(deps: ZenDependencies) {
  const {
    hostSiblingThreadsSlot,
    liveTurns,
    machineChangeFeed,
    navigatorStopSlot,
    onWindowRevoked,
    sendThreadTurn,
    startProjectThread,
    isPairedDeviceScope,
    isRestrictedDeviceScope,
    resolveThreadStrict,
    siblingThreadsService,
    hubActScopeSlot,
    folderlessThreadService,
    codeOperationRuntime,
    contributeFolderlessTools,
    navigatorAssistantBindings,
    persistence,
    projectService,
    projectTerminals,
    providerDataDirectory,
    providerRuntimeRegistry,
    shellService,
    windowAuthorityStore,
    windowHoldsProject,
    folderThreadProjection,
    folderTurnService,
    zenDeskSlot,
    zenEventStore,
    githubExtensionSnapshot,
  } = deps;

  // Bundled Zen is on by default: a missing extension-store row keeps today's
  // routes and tools. The snapshot is read on every request, the same reader
  // the GitHub and Linear gates use, so the person's switch takes effect at
  // once. Switching Zen off never deletes layouts, backgrounds, focus zones
  // or events; it only refuses the routes and withholds the tool.
  const zenIsEffective = () =>
    isFirstPartyIntegrationEffective(githubExtensionSnapshot.read(), "zen", {
      missingRow: "effective",
    });

  const zenThreadCatalog = new ZenThreadCatalog({
    localHostId: LOCAL_HOST_ID,
    localHostDisplayName: localHostDisplayName(),
    readSettings: () => persistence.readShellSettings()?.settings ?? defaultShellSettings(),
    readProjects: (windowId) => projectService.bootstrap(windowId),
    readThreads: (routes) => persistence.readThreads(routes),
    readCodeCheckout: (checkoutId) => persistence.readCodeCheckout(checkoutId),
  });
  const zenFocusZones = new ZenFocusZoneStore({
    journal: persistence.journal,
    uuid: randomUUID,
  });
  const zenService = new ZenService({
    loadSpace: (spaceId) => persistence.readZenSpace(spaceId),
    loadSpaceByWindow: (windowId) => persistence.readZenSpaceByWindowId(windowId),
    focusZone: {
      read: (windowId) => zenFocusZones.read(windowId),
      write: (zone) => zenFocusZones.write(zone),
    },
    // Pinning a terminal asks Code whether this window owns it. Without the
    // Code runtime there is nothing to own a shell, so there is nothing to
    // pin and Zen refuses rather than inventing an answer.
    ...(codeOperationRuntime === undefined
      ? {}
      : {
          codeTerminals: {
            read: (windowId, request) => codeOperationRuntime.inspectTerminal(windowId, request),
          },
        }),
    // Docking a Project's browser asks the same question its owner asks
    // before opening a page: does this window hold that folder or checkout Project.
    projectBrowsers: {
      resolve: (windowId, projectId) => {
        const project = persistence.readProject(projectId);
        if (
          project === undefined ||
          project.type === THREAD_ROUTE.text ||
          project.lifecycle !== "active"
        ) {
          return undefined;
        }
        return windowHoldsProject(windowId, projectId, project.type)
          ? { mode: project.type }
          : undefined;
      },
    },
    ...(projectTerminals === undefined
      ? {}
      : {
          projectTerminals: {
            read: (windowId, projectId, terminalId) => {
              if (!projectTerminals.reaches(windowId, projectId, terminalId)) return undefined;
              const project = persistence.readProject(projectId);
              if (project === undefined) return undefined;
              const program = projectTerminals.program(terminalId);
              const programName = projectTerminals.programName(terminalId);
              return {
                title: project.name,
                ...(program === undefined ? {} : { program }),
                ...(programName === undefined ? {} : { programName }),
              };
            },
          },
        }),
    // Pinning a canvas asks Canvas whether this window may read it, the same
    // question the read route asks, so a card and a tab agree about what is
    // reachable instead of each keeping an answer of its own.
    canvases: {
      read: (windowId, canvasId) =>
        readCanvasForWindow(
          {
            canvasProjection: persistence.canvasProjection,
            projects: projectService,
            activeContextResolver: (id) => resolveCanvasActiveContext(shellService.bootstrap(id)),
          },
          windowId,
          canvasId,
        ),
    },
    eventStore: zenEventStore,
    localHostId: LOCAL_HOST_ID,
    threadCatalog: zenThreadCatalog,
    uuid: randomUUID,
    assistantThread: {
      // Zen's assistant is a front on the host's one Navigator conversation,
      // not a conversation of its own. Opening runs through Navigator's own
      // `open-conversation` command so an unconfigured Navigator refuses
      // instead of minting a thread on Chat's default model, and a model
      // change re-pins the thread before Zen binds and inspects it.
      create: async (windowId) => {
        try {
          const opened = await navigatorAssistantService.execute(windowId, {
            kind: "open-conversation",
          });
          if (opened.snapshot.threadId === null) {
            throw new ZenError({
              reason: "unavailable-source",
              message: "Navigator conversation is unavailable.",
            });
          }
          const view = readToolEnabledTextView(
            persistence,
            opened.snapshot.threadId,
            folderlessThreadService,
          );
          if (view === undefined) throw new Error("Navigator conversation is unavailable.");
          return view.thread;
        } catch (error) {
          if (error instanceof ZenError) throw error;
          if (error instanceof NavigatorAssistantServiceError) {
            throw new ZenError({
              reason: "unavailable-source",
              message: error.message,
            });
          }
          throw new Error("Navigator conversation is unavailable.");
        }
      },
      read: (threadId) => {
        try {
          return readToolEnabledTextView(persistence, threadId, folderlessThreadService);
        } catch {
          return undefined;
        }
      },
    },
    assistantProviderState: (thread) => {
      const instance = persistence.readProviderInstance(thread.providerInstanceId);
      const observed = providerRuntimeRegistry.observedState(thread.providerInstanceId);
      const model = observed?.models.find(
        (candidate) => String(candidate.id) === String(thread.modelId),
      );
      const verifiedForModel =
        observed?.verifiedToolModelIds?.some(
          (candidate) => String(candidate) === String(thread.modelId),
        ) ?? false;
      const toolCapability =
        observed?.capabilities.appManagedTools === "supported" || verifiedForModel
          ? "supported"
          : (observed?.capabilities.appManagedTools ?? "unavailable");
      return {
        providerInstanceId: thread.providerInstanceId,
        providerLabel: instance?.displayName ?? String(thread.providerInstanceId),
        modelId: thread.modelId,
        modelLabel: model?.displayName ?? String(thread.modelId),
        readiness: observed?.readiness ?? "unavailable",
        toolCapability,
        ...(toolCapability === "supported"
          ? {}
          : {
              toolCapabilityReason:
                toolCapability === "unsupported"
                  ? "This provider/model does not support app-managed tools. Use the manual Zen controls."
                  : "Tool capability has not been verified. Use the manual Zen controls.",
            }),
      };
    },
  });
  // From here on the threads on a desk count as shown by the window it is in
  // front of. Switched off, Zen shows nothing, whatever a space recorded.
  zenDeskSlot.current = {
    isWindowLive: (windowId) => windowAuthorityStore.listWindowIds().includes(windowId),
    inFront: (windowId) => (zenIsEffective() ? zenService.deskInFront(windowId) : undefined),
  };
  const zenAssistantTools = new ZenAssistantTools({
    zenService,
    zenLayout: { layout: (windowId) => zenLayoutOf(zenService.bootstrap(windowId).space) },
    isEffective: zenIsEffective,
  });
  contributeFolderlessTools((windowId, thread) => zenAssistantTools.forThread(windowId, thread));
  const zenRoutes = createZenRouteHandler({
    zenService,
    windowAuthorityStore,
    isEffective: zenIsEffective,
  });
  // Navigator is the production consumer of the `navigatorAssistant`
  // settings section: the conversation runs on the configured default model
  // through the ordinary Chat commands below, and reports itself
  // unconfigured — never silently re-routed — when no default model is set.
  const navigatorAssistantService = new NavigatorAssistantService({
    localHostId: LOCAL_HOST_ID,
    readSettings: () =>
      (persistence.readShellSettings()?.settings ?? defaultShellSettings()).navigatorAssistant,
    bindings: navigatorAssistantBindings,
    [THREAD_ROUTE.text]: {
      create: async ({ threadId, title }) => {
        const result = await folderlessThreadService.execute({
          kind: THREAD_COMMAND.text.create,
          hostId: LOCAL_HOST_ID,
          threadId,
          title,
        });
        if (result.kind !== "thread-created") {
          throw new Error("Navigator conversation creation failed.");
        }
      },
      read: (threadId) => {
        try {
          const view = readToolEnabledTextView(persistence, threadId, folderlessThreadService);
          if (view === undefined) return undefined;
          return {
            threadId: view.thread.id,
            version: view.thread.version,
            lifecycle: view.thread.lifecycle,
            providerInstanceId: view.thread.providerInstanceId,
            modelId: view.thread.modelId,
            // The same fold Zen's assistant reads, so the Navigator dock
            // panel and Zen's assistant show one conversation, not two
            // readings of it.
            transcript: assistantTranscript(view),
          };
        } catch {
          return undefined;
        }
      },
      restore: async ({ threadId, expectedVersion }) => {
        await folderlessThreadService.execute({
          kind: THREAD_COMMAND.text.changeLifecycle,
          threadId,
          expectedVersion,
          lifecycle: "active",
        });
      },
      selectModel: async ({ threadId, expectedVersion, providerInstanceId, modelId }) => {
        await folderlessThreadService.execute({
          kind: THREAD_COMMAND.text.changeProvider,
          threadId,
          expectedVersion,
          providerInstanceId,
          modelId,
        });
      },
    },
    // Image capability comes from the host's observed provider catalog, the
    // same facts Settings renders; an unobserved model stays `unknown`.
    modelFacts: ({ providerInstanceId, modelId }) =>
      providerRuntimeRegistry
        .observedState(providerInstanceId)
        ?.models.find((candidate) => String(candidate.id) === String(modelId)),
    clock: () => new Date().toISOString(),
  });
  // Navigator follows the person's work in every Project, so its conversation
  // carries the read operations of the threads tool: the open Work and Code
  // threads this window reaches, never a message, a start, or a stop. Given
  // only to a turn a person sent from a window or a device they paired in
  // full, as the wider view is in Work and Code. The tool marks and frames its
  // own answers, so it stays outside Chat's taint wrapper as it does there.
  const navigatorSettings = () =>
    persistence.readShellSettings()?.settings ?? defaultShellSettings();
  const navigatorThreadId = () => navigatorAssistantBindings.read();
  const navigatorPersonTurn = (windowId: WindowId) =>
    !isRoutineHostScope(windowId) &&
    !isRestrictedDeviceScope(windowId) &&
    (isPairedDeviceScope(windowId) || windowAuthorityStore.listWindowIds().includes(windowId));
  const navigatorReach = (windowId: WindowId, thread: ThreadWithoutFolder) =>
    hostSiblingThreadSource({
      slot: hostSiblingThreadsSlot,
      // Navigator belongs to neither mode; this names only whose
      // same-Project list to fall back on, which Navigator never uses.
      callerMode: THREAD_ROUTE.folder,
      windowId,
      widerView: true,
      hubReads: true,
      callerProviderInstanceId: thread.providerInstanceId,
      callerModelId: thread.modelId,
      fallback: NO_THREADS,
    });
  const navigatorConversation = (threadId: ThreadId) => {
    try {
      return readToolEnabledTextView(persistence, threadId, folderlessThreadService)?.thread;
    } catch {
      return undefined;
    }
  };
  contributeFolderlessTools(
    navigatorThreadTools({
      navigatorThreadId,
      personTurn: navigatorPersonTurn,
      reach: navigatorReach,
      conversation: navigatorConversation,
      service: siblingThreadsService,
      connectorHistory: deps.connectorHistory,
      strict: resolveThreadStrict,
      readsPerTurn: () => navigatorSettings().siblingThreadReadsPerTurn,
      waitsPerTurn: () => navigatorSettings().siblingThreadWaitsPerTurn,
      waitLimitMs: () => navigatorSettings().siblingThreadWaitLimitSeconds * 1_000,
      personMessages: (threadId) => liveTurns.personMessages(threadId),
      clock: () => new Date().toISOString(),
    }),
    { results: "host-answers" },
  );
  // What Navigator asks to do for the person waits here for their answer:
  // nothing is sent, stopped, or changed on Navigator's word.
  const navigatorProposals = new NavigatorProposalService({
    uuid: randomUUID,
    now: Date.now,
    onChanged: () => machineChangeFeed.publish(["tool-approvals"]),
  });
  // What Navigator asked a window to show, until that window takes it.
  const navigatorOpens = new NavigatorOpenRequests({
    uuid: randomUUID,
    now: Date.now,
    onChanged: () => machineChangeFeed.publish(["tool-approvals"]),
  });
  // The threads a confirmed card started or messaged, for that window's panel.
  const navigatorFollowed = new NavigatorFollowedThreads({
    now: Date.now,
    onChanged: () => machineChangeFeed.publish(["tool-approvals"]),
  });
  // Explicit Saved selections persisted in the journal, separate from Recent.
  const navigatorSavedFollowingStore = new JournalNavigatorSavedFollowingStore({
    journal: persistence.journal,
    uuid: randomUUID,
    onChanged: () => machineChangeFeed.publish(["tool-approvals"]),
  });
  const navigatorSavedFollowing = new NavigatorSavedFollowingService({
    store: navigatorSavedFollowingStore,
    data: () => deps.navigatorSavedFollowingDataSlot?.current(),
    clock: () => new Date().toISOString(),
    onChanged: () => machineChangeFeed.publish(["tool-approvals"]),
  });
  onWindowRevoked((windowId) => {
    navigatorProposals.revokeWindow(windowId);
    navigatorOpens.revokeWindow(windowId);
    navigatorFollowed.revokeWindow(windowId);
  });
  contributeFolderlessTools(
    (windowId, thread) => {
      const own = navigatorThreadId();
      if (own === undefined || String(own) !== String(thread.id)) return undefined;
      if (!navigatorPersonTurn(windowId)) return undefined;
      return createNavigatorTools({
        windowId,
        threadId: thread.id,
        proposals: navigatorProposals,
        resolveThread: (reference) => {
          const target = resolveNavigatorThread({
            source: navigatorThreadSource({
              reach: navigatorReach(windowId, thread),
              conversation: () => navigatorConversation(thread.id),
              clock: () => new Date().toISOString(),
            }),
            conversationId: thread.id,
            reference,
          });
          if (target === undefined || target.projectId === undefined) return undefined;
          const projectTitle = persistence.readProject(target.projectId)?.name;
          return {
            threadId: String(target.threadId),
            mode: target.mode,
            title: target.title,
            ...(projectTitle === undefined ? {} : { projectTitle }),
          };
        },
        sendTurn: ({ windowId: confirming, mode, threadId, prompt, sender }) =>
          sendThreadTurn({ windowId: String(confirming), mode, threadId, prompt, sender }),
        stopThread: () => navigatorStopSlot.current,
        readSettings: () => shellService.readSettings(),
        replaceSettings: ({ windowId: confirming, settings, expectedVersion }) => {
          shellService.execute({
            kind: "replace-settings",
            windowId: confirming,
            expectedVersion,
            settings,
          });
        },
        outsideContent: () => readApprovalOutsideContent(persistence.connection, String(thread.id)),
        requestOpen: (target) => navigatorOpens.request(windowId, target),
        listProjects: () => {
          const host = hostSiblingThreadsSlot.currentHost();
          if (host === undefined) return [];
          return persistence
            .readProjects()
            .flatMap((project) =>
              project.type !== THREAD_ROUTE.text &&
              project.lifecycle === "active" &&
              host.windowCanReachProject(windowId, project)
                ? [{ projectId: String(project.id), title: project.name, mode: project.type }]
                : [],
            );
        },
        startThread: ({ windowId: confirming, projectId, title, prompt, sender }) =>
          startProjectThread({ windowId: String(confirming), projectId, title, prompt, sender }),
        follow: ({ windowId: confirming, ...thread }) =>
          navigatorFollowed.follow(confirming, thread),
      });
    },
    { results: "host-answers" },
  );
  const navigatorAssistantRoutes = createNavigatorAssistantRouteHandler({
    service: navigatorAssistantService,
    proposals: navigatorProposals,
    opens: navigatorOpens,
    followed: navigatorFollowed,
    savedFollowing: navigatorSavedFollowing,
    windowAuthorityStore,
    // Navigator is host-owned, so there is no thread or Project target to
    // authorize; what must be proven is that the authenticated window is a
    // live workspace of this host. A capability whose window the host no
    // longer tracks cannot open the conversation or spend a provider turn.
    // Fresh local-session browsers mint a new window id and POST bootstrap
    // with workspaceVersion 0, so the durable projection is empty until a
    // later layout command. Treating that empty row as 403 refused every
    // first renderer connect after launch even though the window was live.
    authorizeWindow: ({ windowId }) => shellService.hasLiveWindow(windowId),
  });
  const zenBackgroundRoutes = createZenBackgroundRouteHandler({
    store: new ZenBackgroundStore({ dataDirectory: providerDataDirectory }),
    zenService,
    windowAuthorityStore,
    isEffective: zenIsEffective,
    liveAssets: () =>
      new Map(
        persistence.readZenSpaces().flatMap((space) => {
          if (space.appearance.background.kind !== "image") return [];
          const owner = { ownerWindowId: space.windowId, spaceId: space.spaceId };
          return [
            [String(space.appearance.background.assetId), owner] as const,
            ...(space.appearance.background.stillAssetId === undefined
              ? []
              : [[String(space.appearance.background.stillAssetId), owner] as const]),
          ];
        }),
      ),
  });
  const folderTurnRoutes = createFolderTurnRouteHandler({
    service: folderTurnService,
    attachmentPictures: hostAttachmentPicturesUnder(persistence.dataDirectory),
    windowAuthorityStore,
    maxJsonBodySize: MAX_JSON_REQUEST_BODY_SIZE,
    hubActScope: hubActScopeSlot.current,
    threadProjectId: (threadId) => {
      const projectId = folderThreadProjection.read(threadId)?.projectId;
      return projectId === undefined ? undefined : String(projectId);
    },
  });
  return { navigatorAssistantRoutes, folderTurnRoutes, zenBackgroundRoutes, zenRoutes, zenService };
}

export type ZenWiring = ReturnType<typeof wireZen>;
