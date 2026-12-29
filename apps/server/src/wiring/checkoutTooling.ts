import { THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { hostAttachmentPicturesUnder } from "../image/attachmentPicture";
import { CodeBranchesToPushService } from "../checkout/codeBranchesToPushService";
import { projectConversationId } from "../checkout/projectConversationBinding";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import { terminalShellFor } from "../checkout/terminalShell";
import {
  resolveBoundThreadWorkingDirectory,
  threadWorkingDirectoryCurrent,
} from "../threadWorkingDirectoryAuthority";
import { decodeThreadWorkingDirectory } from "@octant/contracts";
import { resolveStrict, folderAccessOf } from "@octant/domain";
import { clampAgentRunSessionAuthority } from "../agentRun/agentRunSessionRuntime";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { lstat, realpath, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import {
  decodeBrowserThreadId,
  decodeThreadId,
  type ThreadId,
  decodeCodeCheckoutId,
  decodeCodeFileId,
  decodeCodeTerminalId,
  type CodeCheckoutId,
  type ThreadWithCheckout,
  decodeProjectId,
  decodeWindowId,
  type UtcTimestamp,
  type WindowId,
} from "@octant/contracts";
import { Effect, Schema } from "effect";
import {
  AggregateId,
  CorrelationId,
  EventId,
  EventName,
  decodeAggregateVersion,
  decodeUtcTimestamp,
  decodeLocalServerRequestId,
} from "@octant/contracts";
import { createDesktopPreviewService } from "../computerUse/desktopPreviewService";
import type { ComputerUseWiring } from "./computerUse";
import type { LanguageServerHostPlatform } from "@octant/domain";
import {
  BUNDLED_TYPESCRIPT_LANGUAGE_SERVER,
  BUNDLED_TYPESCRIPT_LANGUAGE_SERVER_ENTRY_POINT,
  bundledLanguageServerComponent,
  resolveBundledLanguageServerActivation,
} from "@octant/plugin-host/language-servers";
import {
  createCheckoutThreadRouteHandler,
  MAX_CODE_FILE_BODY_SIZE,
  type CheckoutThreadRouteDependencies,
} from "../checkoutThreadRoutes";
import {
  resolveCodeCheckoutRoot,
  resolveCodeCheckoutRootPathSync,
} from "../checkout/codeCheckoutRootResolver";
import {
  initializeWorktreeSubmodules,
  observeCheckoutSubmodules,
} from "../checkout/managedWorktreeSubmodules";
import { threadReachesCheckout } from "@octant/domain";
import { CodeHomeActivityService } from "../activityHistory/codeHomeActivityService";
import {
  activityRepositoryScope,
  createCodeHomeForgeRead,
} from "../activityHistory/codeHomeForgeRead";
import { activityHistoryHeld, readActivityFacts } from "../persistence/activityHistoryProjection";
import { createPairedMergeUnlockSlot } from "../hub/pairedMergeUnlock";
import { createCodeEditDiagnostics } from "../checkout/codeEditDiagnostics";
import type { HubActScopeSlot } from "../hub/hubActScope";
import { createCodeLanguageAgentTools } from "../checkout/codeLanguageAgentTools";
import {
  createCodeDebugAgentSessionApprovals,
  createCodeDebugAgentTools,
} from "../checkout/codeDebugAgentTools";
import { CodeDebugService } from "../checkout/codeDebugService";
import {
  DEBUG_ATTACH_RECEIPT_SUPERVISOR,
  DEBUG_SESSION_RECEIPT_SUPERVISOR,
  DebugAdapterProcessPort,
} from "../checkout/debugAdapterProcess";
import { createLiveDebugAttachTargetInspector } from "../checkout/debugAttachTargetInspector";
import { DebugConfigurationApprovalStore } from "../checkout/debugConfigurationApprovals";
import { createDebugSessionEgress } from "../checkout/debugSessionEgress";
import { DebugSessionRecords } from "../checkout/debugSessionRecords";
import { CodeToolchainRegistry } from "../checkout/codeToolchainRegistry";
import {
  CodeLanguageService,
  type CodeLanguageServerComponent,
} from "../checkout/codeLanguageService";
import { LanguageServerApprovalStore } from "../checkout/languageServerApprovals";
import { createLanguageServerEgress } from "../checkout/languageServerEgress";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";
import { LanguageServerProcessPort } from "../checkout/languageServerProcess";
import { managedThreadFolder } from "../checkout/managedCheckoutThreadCreation";
import { projectTypeScriptServerBinary } from "../checkout/projectTypeScriptToolchain";
import { EXTENSION_AGGREGATE_TYPE } from "../persistence/extensionProjection";
import { readDeviceRegistration } from "../persistence/remoteAccessProjection";
import {
  createCodeCheckoutOpenRouteHandler,
  createCodeExternalEditorRouteHandler,
  createTerminalPathTargetRouteHandler,
  isCodeCheckoutOpenTargetCurrent,
  isCodeExternalEditorTargetCurrent,
  resolveConfinedDesktopFilePath,
} from "../codeExternalEditorRoutes";
import {
  createCodeOperationApprovalRouteHandler,
  createDeviceCodeOperationApprovalRouteHandler,
} from "../codeOperationApprovalRoutes";
import {
  suggestProjectActions,
  suggestRepositoryConfig,
} from "../checkout/projectActionSuggestions";
import { ProjectTerminalService } from "../checkout/projectTerminalService";
import { resolvePrintedPathTarget } from "../checkout/printedPathTarget";
import { folderThreadStillHoldsShell } from "../folder/folderThreadShellHold";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { createLocalServerRouteHandler } from "../localServerRoutes";
import { createRemoteServerGrantLocalRouteHandler } from "../remoteServerGrantLocalRoutes";
import { RemoteServerGrantService } from "../remote/remoteServerGrantService";
import {
  createLiveLocalListenerHoldingProbe,
  createLiveLocalListenerPort,
} from "../localServers/localListenerPort";
import {
  createLiveLocalServerHealthProbe,
  createLiveLocalServerStopPort,
} from "../localServers/localServerHostPorts";
import { createCheckoutLocalServerScopeResolver } from "../localServers/localServerScopeResolver";
import { createRunningServiceScopeResolver } from "../localServers/runningServiceScopeResolver";
import { LocalServerService } from "../localServers/localServerService";
import { defaultShellSettings, enabledModes, projectExtraFolderRoots } from "@octant/domain";
import { windowAdmitsProject } from "@octant/domain/shell-policy";
import { pathIsProjectConfined } from "./providers";
import { MAX_JSON_REQUEST_BODY_SIZE, type ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { AgentRunsWiring } from "./agentRuns";
import type { WorkspaceWiring } from "./workspace";
import { stableCodeFileId, type CheckoutThreadWiring } from "./checkoutThreads";
import {
  createCheckoutThreadExtraFolderResolver,
  pathInResolvedRoot,
  withProjectExtraFolders,
} from "../checkout/codeProjectFolderRoot";
import type { CheckoutRuntimeWiring } from "./checkoutRuntime";
import type { HarnessStateWiring } from "./harnessState";
import { serverCodeCheckout, serverThreadOf } from "../serverProjects/serverProjectThreads";
import { createServerProjectActions } from "../serverProjects/serverProjectActions";
import { createServerWorkActionTask } from "../serverProjects/serverWorkProjectActions";
import { serverWorkBindingRevisionId } from "../serverProjects/serverFolderThreads";
import { serverTerminalLogin } from "../serverProjects/serverTerminal";
import {
  decodeServerProjectRemovedPayload,
  decodeServerProjectRemovedPayloadV2,
  SERVER_PROJECTS_EVENT_NAMES,
  SERVER_PROJECTS_EVENT_NAMES_V2,
} from "@octant/contracts/server-projects";
import type { ServerPreviewTunnels } from "../serverProjects/serverPreviewTunnel";
import type { FoundationsWiring } from "./foundations";
import type { IntegrationsWiring } from "./integrations";
import type { ProvidersWiring } from "./providers";
import { windowCanAccessFolderProject } from "../windowCodeProjectAccess";
import { providerOwnChannelsFromSettings } from "../providers/providerOwnChannels";
import { nativeSetupOption, sessionNativeSetup } from "../providers/providerNativeSetup";
import { resolveProviderTerminal } from "../providers/providerTerminal";
import { homedir } from "node:os";

export type CheckoutToolingDependencies = Pick<
  ServerStart,
  "options" | "persistence" | "version"
> & {
  readonly proposeFindingLesson?: NonNullable<
    CheckoutThreadRouteDependencies["proposeFindingLesson"]
  >;
  readonly answeredElsewhere: NonNullable<CheckoutThreadRouteDependencies["answeredElsewhere"]>;
} & Pick<ComputerUseWiring, "desktopLeases" | "installDesktopPreviewRequest"> &
  Pick<
    AuthorityWiring,
    | "agentRunPersistence"
    | "codeSessionAuthority"
    | "windowAuthorityStore"
    | "threadReadPositionService"
    | "onWindowRevoked"
    | "isPairedDeviceScope"
    | "isRestrictedDeviceScope"
    | "isPersonPairedDeviceCurrent"
  > & {
    readonly serverPreviewTunnels?: Pick<
      ServerPreviewTunnels,
      "hasRelayGrant" | "openRelayStream" | "reconcile"
    >;
  } & Pick<
    AgentRunsWiring,
    | "childCheckoutThreads"
    | "externalContentIngestionStore"
    | "managedWorktreeReceipts"
    | "managedWorktreeSetReceipts"
  > &
  Pick<WorkspaceWiring, "gitObservationPort" | "projectRootPort" | "projectService"> &
  Pick<
    CheckoutThreadWiring,
    | "canAccessCheckoutProject"
    | "codeProjectAccess"
    | "codeFileWatch"
    | "codeWorkingDirectoryProbePath"
    | "listActivityRepositories"
    | "resolveThreadExtraFolders"
    | "roots"
  > &
  Pick<
    CheckoutRuntimeWiring,
    | "codeOperationRuntime"
    | "contributeCodeTools"
    | "registerCodeEditDiagnostics"
    | "routeCheckoutThreadService"
    | "terminalProcessPort"
  > &
  Pick<
    FoundationsWiring,
    | "readWindowReach"
    | "browserAuthority"
    | "externalLinkedWorktrees"
    | "folderThreadProjection"
    | "resolveThreadStrict"
    | "resolveProjectStrict"
  > &
  Pick<HarnessStateWiring, "serverConnection" | "serverProjectStore"> &
  Pick<
    IntegrationsWiring,
    "toolEgressRules" | "providerRuntimeNetwork" | "repositoryActivitySource" | "forgeAccounts"
  > &
  Pick<
    ProvidersWiring,
    | "extensionLifecycleService"
    | "extensionPackageStore"
    | "worktreePreparation"
    | "childWorktreeSources"
    | "resolveChildWorktree"
    | "configuredDriverOptions"
  > & {
    /** The member's Act item for its hub, bound by the hub side after this is built. */
    readonly hubActScopeSlot: HubActScopeSlot;
  };

export function wireCheckoutTooling(deps: CheckoutToolingDependencies) {
  const {
    readWindowReach,
    childCheckoutThreads,
    hubActScopeSlot,
    browserAuthority,
    folderThreadProjection,
    agentRunPersistence,
    repositoryActivitySource,
    listActivityRepositories,
    canAccessCheckoutProject,
    codeProjectAccess,
    isPairedDeviceScope,
    isRestrictedDeviceScope,
    serverConnection,
    serverProjectStore,
    codeFileWatch,
    codeOperationRuntime,
    worktreePreparation,
    childWorktreeSources,
    resolveChildWorktree,
    codeSessionAuthority,
    contributeCodeTools,
    registerCodeEditDiagnostics,
    codeWorkingDirectoryProbePath,
    externalContentIngestionStore,
    externalLinkedWorktrees,
    gitObservationPort,
    managedWorktreeReceipts,
    managedWorktreeSetReceipts,
    onWindowRevoked,
    options,
    persistence,
    projectRootPort,
    projectService,
    roots,
    routeCheckoutThreadService,
    terminalProcessPort,
    toolEgressRules,
    windowAuthorityStore,
  } = deps;
  // A file in a Project's extra folder is named by absolute path and resolves
  // to that folder; language services and debug sessions treat it as a plain
  // folder with no checkout of its own.
  const toolingExtraFolders = createCheckoutThreadExtraFolderResolver({
    readProject: (projectId) => persistence.readProject(projectId),
    setReceipts: managedWorktreeSetReceipts,
  });
  const resolveRootWithExtraFolders = withProjectExtraFolders({
    resolve: (scopeId, thread, checkout, relativePath) =>
      roots.resolve(scopeId, thread, checkout, relativePath),
    extraFolders: (thread) => toolingExtraFolders.resolve(thread),
    isExtraFolderCurrent: (thread, folder) => toolingExtraFolders.isCurrent(thread, folder),
    probePath: codeWorkingDirectoryProbePath,
    fileId: stableCodeFileId,
    statIdentity: async (path) => {
      const metadata = await lstat(path, { bigint: true });
      if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
        throw new Error("Project folder is unavailable.");
      }
      return { device: metadata.dev.toString(10), inode: metadata.ino.toString(10) };
    },
  });
  // A Code child run is read by its own id, in its own worktree, at its own
  // level; it has no extra folders, and its parent's Strict value holds for it.
  const checkoutOrChildThread = (id: ThreadId) =>
    persistence.readThreadWithCheckout(id) ?? childCheckoutThreads.readThread(id);
  const codeOrChildCheckout = (id: CodeCheckoutId) =>
    persistence.readCodeCheckout(id) ?? childCheckoutThreads.readCheckout(id);
  const isChildThread = (thread: ThreadWithCheckout) =>
    childCheckoutThreads.parentOf(String(thread.id)) !== undefined;
  const strictThreadOf = (threadId: string) => childCheckoutThreads.parentOf(threadId) ?? threadId;
  const resolveCodeOrChildRoot: typeof resolveRootWithExtraFolders = (
    scopeId,
    thread,
    checkout,
    path,
  ) =>
    isChildThread(thread)
      ? childCheckoutThreads.resolveRoot(thread, path)
      : resolveRootWithExtraFolders(scopeId, thread, checkout, path);
  return Effect.gen(function* () {
    // A person's own shell at a folder or checkout Project's root, with no thread.
    // It shares the Code runtime's terminals, so one receipt store, reconcile,
    // and shutdown cover it; the journal records its start and end.
    const sharedTerminals = codeOperationRuntime?.terminals;
    const personPairedDevice = (scopeId: WindowId): boolean =>
      deps.isPairedDeviceScope(scopeId) && !deps.isRestrictedDeviceScope(scopeId);
    // A person-paired device has no persisted window workspace on this host.
    // Retained authorization checks run outside any active HTTP request (for
    // example when an unrelated local window closes and settles authorities),
    // so check the device's live pairing plus active Project directly rather
    // than falling through to a local window workspace check.
    const hasActiveTerminalCheckoutProject = (
      projectId: Parameters<typeof persistence.readProject>[0],
    ): boolean => {
      const local = persistence.readProject(projectId);
      if (local !== undefined)
        return local.type === THREAD_ROUTE.checkout && local.lifecycle === "active";
      const onServer = serverProjectStore.project(String(projectId));
      return (
        onServer !== undefined && (onServer.mode ?? THREAD_ROUTE.checkout) === THREAD_ROUTE.checkout
      );
    };
    const canAccessTerminalCheckoutProject = (
      scopeId: WindowId,
      projectId: Parameters<typeof persistence.readProject>[0],
    ): boolean =>
      personPairedDevice(scopeId)
        ? hasActiveTerminalCheckoutProject(projectId)
        : canAccessCheckoutProject(scopeId, projectId);
    const canAccessTerminalFolderProject = (
      scopeId: WindowId,
      projectId: Parameters<typeof persistence.readProject>[0],
    ): boolean => {
      if (
        !enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
          THREAD_ROUTE.folder,
        )
      )
        return false;
      const project = persistence.readProject(projectId);
      const serverWork = serverProjectStore.workProject(String(projectId));
      const activeWork =
        (project?.type === THREAD_ROUTE.folder && project.lifecycle === "active") ||
        serverWork !== undefined;
      if (!activeWork) return false;
      if (personPairedDevice(scopeId)) return true;
      return (
        windowAuthorityStore.listWindowIds().some((id) => String(id) === String(scopeId)) &&
        windowCanAccessFolderProject({
          workspace: readWindowReach(scopeId),
          projectId,
        })
      );
    };
    const serverActions = createServerProjectActions({
      store: serverProjectStore,
      connection: serverConnection,
      workTask: createServerWorkActionTask({
        store: serverProjectStore,
        readThread: (id) => folderThreadProjection.read(id),
        workspace: readWindowReach,
        isWindowLive: (id) =>
          windowAuthorityStore.listWindowIds().some((live) => String(live) === String(id)),
        isPersonPairedDevice: personPairedDevice,
        folderThreadsEnabled: () =>
          enabledModes(
            persistence.readShellSettings()?.settings ?? defaultShellSettings(),
          ).includes(THREAD_ROUTE.folder),
      }),
      task: async (windowId, projectId, requested) => {
        const view = await routeCheckoutThreadService.read(windowId, requested.threadId);
        if (
          view === undefined ||
          view.thread.lifecycle !== "active" ||
          String(view.thread.projectId) !== String(projectId) ||
          String(view.checkout.id) !== String(requested.checkoutId) ||
          view.checkout.kind !== "remote-root" ||
          view.checkout.availability !== "available"
        )
          return undefined;
        const place = serverThreadOf(serverProjectStore, view.thread);
        if (place === undefined) return undefined;
        const authorityOf = (thread: typeof view.thread) =>
          JSON.stringify({
            executionPolicy: thread.executionPolicy,
            permissionPersistence: thread.permissionPersistence,
            provider: thread.providerInstanceId,
            model: thread.modelId,
            toolConstraints: thread.toolConstraints,
          });
        const authorityRevision = authorityOf(view.thread);
        return {
          threadId: view.thread.id,
          checkoutId: view.checkout.id,
          root: place.folder,
          executionPolicy: view.thread.executionPolicy,
          authorityRevision,
          current: () => {
            const fresh = persistence.readThreadWithCheckout(view.thread.id);
            const checkout = persistence.readCodeCheckout(view.checkout.id);
            const placed =
              fresh === undefined ? undefined : serverThreadOf(serverProjectStore, fresh);
            return (
              fresh !== undefined &&
              fresh.lifecycle === "active" &&
              checkout?.kind === "remote-root" &&
              checkout.availability === "available" &&
              placed?.folder === place.folder &&
              String(fresh.checkoutId) === String(view.checkout.id) &&
              canAccessTerminalCheckoutProject(windowId, projectId) &&
              authorityOf(codeSessionAuthority.effectiveThread(windowId, fresh)) ===
                authorityRevision
            );
          },
        };
      },
    });
    const projectTerminals =
      sharedTerminals === undefined
        ? undefined
        : new ProjectTerminalService({
            network: deps.providerRuntimeNetwork,
            ...serverActions,
            strict: ({ projectId, folderThreadId }) =>
              folderThreadId === undefined
                ? deps.resolveProjectStrict(String(projectId))
                : deps.resolveThreadStrict(folderThreadId),
            terminals: sharedTerminals,
            providerTerminal: ({ folderThreadId, shell, strict, sandboxPolicySelected }) => {
              const thread = folderThreadProjection.read(folderThreadId);
              const access = thread === undefined ? undefined : folderAccessOf(thread.access);
              return resolveProviderTerminal({
                instance:
                  thread === undefined
                    ? undefined
                    : persistence.readProviderInstance(thread.providerInstanceId),
                hostEnvironment: process.env,
                homeDirectory: homedir(),
                ownChannels: (driverKind) =>
                  providerOwnChannelsFromSettings(
                    persistence.readShellSettings()?.settings ?? defaultShellSettings(),
                    driverKind,
                  ),
                platform: process.platform,
                shell,
                strict,
                mode: THREAD_ROUTE.folder,
                ...(access === undefined ? {} : { executionPolicy: access.executionPolicy }),
                fullAccessSandbox: thread?.fullAccessSandbox,
                sandboxPolicySelected,
                // As a folder turn of the thread resolves it, so an ACP agent's
                // CLI opens on the home its turns run on.
                ...(thread === undefined
                  ? {}
                  : nativeSetupOption(
                      sessionNativeSetup(
                        { ...persistence, readStrict: () => strict },
                        {
                          providerInstanceId: thread.providerInstanceId,
                          projectId: thread.projectId,
                          threadId: String(folderThreadId),
                          mode: THREAD_ROUTE.folder,
                          executionPolicy:
                            access?.executionPolicy === "auto-accept-edits"
                              ? "auto-accept-edits"
                              : "approval-gated",
                        },
                      ),
                    )),
                ...(deps.configuredDriverOptions.acpHome === undefined
                  ? {}
                  : { acpHome: deps.configuredDriverOptions.acpHome }),
              });
            },
            shell: () =>
              terminalShellFor({
                platform: process.platform,
                windowsShell: persistence.readCheckoutSettings()?.settings.windowsTerminalShell,
              }),
            worktreePreparation,
            childWorktreeSources,
            readProject: persistence.readProject,
            personPairedDevice,
            isPersonPairedDeviceCurrent: deps.isPersonPairedDeviceCurrent,
            deviceName: (deviceId) =>
              readDeviceRegistration(persistence.connection, deviceId)?.deviceLabel,
            canAccessProject: (scopeId, projectId) => {
              const project = persistence.readProject(projectId);
              const serverWork = serverProjectStore.workProject(String(projectId));
              if (project?.type !== THREAD_ROUTE.folder && serverWork === undefined)
                return canAccessTerminalCheckoutProject(scopeId, projectId);
              return canAccessTerminalFolderProject(scopeId, projectId);
            },
            resolveRoot: async (project) => {
              try {
                const binding = await projectRootPort.validate(
                  project.type,
                  project.binding.canonicalRoot,
                );
                if (binding.canonicalRoot !== project.binding.canonicalRoot) return undefined;
                const details = await lstat(binding.canonicalRoot);
                return details.isDirectory() && !details.isSymbolicLink()
                  ? binding.canonicalRoot
                  : undefined;
              } catch {
                return undefined;
              }
            },
            resolveActionFolderThread: async (windowId, projectId, threadId) => {
              const thread = folderThreadProjection.read(threadId);
              const project = persistence.readProject(projectId);
              if (
                thread === undefined ||
                project?.type !== THREAD_ROUTE.folder ||
                thread.projectId !== projectId ||
                thread.lifecycle !== "active" ||
                !canAccessTerminalFolderProject(windowId, projectId)
              )
                return undefined;
              const selected = approvedWorkingFolderRoot(project, thread.workingFolderId);
              if (selected === undefined) return undefined;
              const root = await resolveBoundThreadWorkingDirectory(
                selected,
                thread.workingDirectory ?? decodeThreadWorkingDirectory("."),
              );
              const physicalCurrent = threadWorkingDirectoryCurrent(selected, root);
              const current = () => {
                const latest = persistence.readProject(projectId);
                return (
                  physicalCurrent() &&
                  latest?.type === THREAD_ROUTE.folder &&
                  approvedWorkingFolderRoot(latest, thread.workingFolderId) === selected &&
                  folderThreadStillHoldsShell(thread, folderThreadProjection.read(threadId)) &&
                  canAccessTerminalFolderProject(windowId, projectId)
                );
              };
              return {
                root,
                executionPolicy: folderAccessOf(thread.access).executionPolicy,
                fullAccessSandbox: thread.fullAccessSandbox,
                current,
                active: current,
              };
            },
            resolveActionCheckout: async (windowId, projectId, requested, childRequestId) => {
              const view = await routeCheckoutThreadService.read(windowId, requested.threadId);
              if (
                view === undefined ||
                String(view.thread.projectId) !== String(projectId) ||
                String(view.checkout.id) !== String(requested.checkoutId) ||
                view.checkout.availability !== "available" ||
                view.checkout.kind === "remote-root"
              )
                return undefined;
              const { thread, checkout } = view;
              const head = checkout.head.kind === "none" ? undefined : checkout.head.oid;
              if (requested.head !== undefined && requested.head !== head) return undefined;
              const rooted = await roots.resolve(
                windowId,
                thread,
                checkout,
                codeWorkingDirectoryProbePath,
              );
              if (rooted === undefined) return undefined;
              const active = () => {
                const fresh = persistence.readThreadWithCheckout(thread.id);
                const present = persistence.readCodeCheckout(checkout.id);
                return (
                  fresh !== undefined &&
                  present !== undefined &&
                  rooted.current?.() === true &&
                  fresh.lifecycle === "active" &&
                  String(fresh.bindingRevisionId) === String(thread.bindingRevisionId) &&
                  String(fresh.checkoutId) === String(checkout.id) &&
                  codeSessionAuthority.effectiveThread(windowId, fresh).executionPolicy ===
                    thread.executionPolicy &&
                  present.availability === "available" &&
                  present.head.kind === checkout.head.kind &&
                  (present.head.kind !== "branch" ||
                    (checkout.head.kind === "branch" && present.head.name === checkout.head.name))
                );
              };
              const current = () => {
                const present = persistence.readCodeCheckout(checkout.id);
                return (
                  active() &&
                  canAccessTerminalCheckoutProject(windowId, projectId) &&
                  present !== undefined &&
                  (present.head.kind === "none" || present.head.oid === head)
                );
              };
              if (childRequestId !== undefined) {
                const project = persistence.readProject(projectId);
                if (project?.type !== THREAD_ROUTE.checkout) return undefined;
                const receipt = await resolveChildWorktree({
                  parentThreadId: String(thread.id),
                  requestId: childRequestId,
                  repositoryId: String(thread.repositoryId),
                  repositoryRoot: project.binding.canonicalRoot,
                  parentCheckoutRoot: rooted.rootPath,
                });
                if (receipt === undefined || !current()) return undefined;
                const run = agentRunPersistence.getByRequestId(childRequestId);
                if (
                  run === undefined ||
                  String(run.parentThreadId) !== String(thread.id) ||
                  run.workspaceReceipt.kind !== THREAD_WORKSPACE.checkout ||
                  run.workspaceReceipt.worktreeRoot !== receipt.canonicalWorktreePath
                )
                  return undefined;
                let preparationAuthority;
                try {
                  preparationAuthority = clampAgentRunSessionAuthority(run);
                } catch {
                  return undefined;
                }
                const childActive = () => {
                  const fresh = agentRunPersistence.getById(run.id);
                  return (
                    active() &&
                    fresh !== undefined &&
                    JSON.stringify(fresh.authority) === JSON.stringify(run.authority) &&
                    JSON.stringify(fresh.routingReceipt.executionResolution) ===
                      JSON.stringify(run.routingReceipt.executionResolution)
                  );
                };
                return {
                  root: receipt.canonicalWorktreePath,
                  receiptId: receipt.receiptId,
                  preparationThread: { threadId: receipt.threadId, checkoutId: receipt.checkoutId },
                  preparationAccess: {
                    commands: preparationAuthority.shell && preparationAuthority.filesystem,
                    network: preparationAuthority.network,
                  },
                  executionPolicy: preparationAuthority.executionPolicy,
                  current: () => current() && childActive(),
                  active: childActive,
                };
              }
              const project = persistence.readProject(projectId);
              const selectedRoot =
                project?.type === THREAD_ROUTE.checkout
                  ? approvedWorkingFolderRoot(project, thread.workingFolderId, rooted.rootPath)
                  : undefined;
              if (selectedRoot === undefined) return undefined;
              const workingRoot =
                thread.workingFolderId === undefined
                  ? rooted.rootPath
                  : await resolveBoundThreadWorkingDirectory(
                      selectedRoot,
                      thread.workingDirectory ?? decodeThreadWorkingDirectory("."),
                    );
              const physicalCurrent = threadWorkingDirectoryCurrent(selectedRoot, workingRoot);
              const folderCurrent = () => {
                const latest = persistence.readProject(projectId);
                return (
                  physicalCurrent() &&
                  current() &&
                  latest?.type === THREAD_ROUTE.checkout &&
                  approvedWorkingFolderRoot(latest, thread.workingFolderId, rooted.rootPath) ===
                    selectedRoot
                );
              };
              return {
                root: rooted.rootPath,
                workingRoot,
                ...(checkout.kind === "managed-worktree"
                  ? { receiptId: String(checkout.ownershipReceiptId) }
                  : {}),
                executionPolicy: thread.executionPolicy,
                ...(head === undefined ? {} : { head }),
                ...(checkout.head.kind === "branch"
                  ? { branch: checkout.head.name }
                  : head === undefined
                    ? {}
                    : { branch: `Detached at ${head.slice(0, 12)}` }),
                current: folderCurrent,
                active: () => active() && folderCurrent(),
              };
            },
            suggestActions: suggestProjectActions,
            suggestRepository: suggestRepositoryConfig,
            serverProject: (projectId) => {
              const project = serverProjectStore.project(String(projectId));
              if (project === undefined) return undefined;
              const registered = serverProjectStore.serverOf(String(projectId));
              const bindingRevisionId =
                project.mode === THREAD_ROUTE.folder
                  ? serverWorkBindingRevisionId(project)
                  : serverCodeCheckout(project).bindingRevisionId;
              return {
                mode: project.mode ?? THREAD_ROUTE.checkout,
                bindingRevisionId,
                ...(project.mode === THREAD_ROUTE.folder
                  ? {
                      developerTools: project.developerTools?.enabled === true,
                      // A server Project has no Strict choice of its own, so
                      // Work's default in Settings decides it.
                      strict: resolveStrict({ settings: folderThreadProjection.settings() }),
                      current: () => {
                        const fresh = serverProjectStore.workProject(String(projectId));
                        const freshServer = serverProjectStore.serverOf(String(projectId));
                        return (
                          fresh !== undefined &&
                          registered !== undefined &&
                          String(serverWorkBindingRevisionId(fresh)) ===
                            String(bindingRevisionId) &&
                          freshServer?.alias === registered.alias &&
                          freshServer.user === registered.user &&
                          freshServer.profile === registered.profile
                        );
                      },
                    }
                  : {}),
                // Read at each start, so a server removed from the registry refuses.
                login: () => {
                  const address = serverProjectStore.addressOf(String(projectId));
                  return address.kind === "address"
                    ? serverTerminalLogin(serverConnection, address.server, address.folder)
                    : undefined;
                },
              };
            },
            readRunning: persistence.readRunningProjectTerminals,
            journal: persistence.journal,
            actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
            uuid: randomUUID,
            clock: () => new Date().toISOString(),
          });
    projectTerminals?.reconcile();
    // Closing a window revokes its in-memory authority without a journal
    // commit. Retire its owned server sessions at that boundary, before another call.
    onWindowRevoked(() => void projectTerminals?.settleAuthorities());
    const unsubscribeProjectTerminalAuthority = persistence.journal.subscribeCommitted((append) => {
      if (projectTerminals === undefined) return;
      for (const event of append.events) {
        if (
          event.aggregateType === "server-projects" ||
          event.aggregateType === "shield-servers" ||
          // Work's Strict default decides whether a server Work shell needs
          // Developer tools, and its projection applies after append returns.
          event.aggregateType === "folder-settings"
        ) {
          // These catalogs apply their records after append returns. Read the
          // committed state, rather than keeping a session against the old one.
          queueMicrotask(() => void projectTerminals.settleAuthorities().catch(() => undefined));
        }
        // A revoke, a sign-out or a lowered level ends the shells that device
        // opened at once, whoever else is showing them, without waiting for
        // the next command or the periodic check.
        if (event.aggregateType === "remote-device" || event.aggregateType === "remote-host")
          queueMicrotask(() => void projectTerminals.settleAuthorities().catch(() => undefined));
        // The folder thread service applies a thread's change to its projection
        // after the append returns, and a shell started for the thread holds
        // only while that projection agrees; read at once, the archive, Done
        // or delete that should end the shell was not there yet.
        if (event.aggregateType === "thread.folder")
          queueMicrotask(() => void projectTerminals.settleAuthorities().catch(() => undefined));
        if (
          event.aggregateType === "thread.checkout" ||
          event.aggregateType === "code-checkout" ||
          event.aggregateType === "shell-settings" ||
          event.aggregateType === "window-workspace"
        )
          void projectTerminals.settleAuthorities();
        if (
          event.aggregateType === "project" &&
          (event.eventName === "project.lifecycle-changed@1" ||
            event.eventName === "project.binding-relinked@1")
        ) {
          void projectTerminals.settleProject(decodeProjectId(event.aggregateId));
        }
        // A removed server Project ends the shells and previews logged in for it,
        // whether a local window or a paired device opened them.
        if (
          event.eventName === SERVER_PROJECTS_EVENT_NAMES.removed ||
          event.eventName === SERVER_PROJECTS_EVENT_NAMES_V2.removed
        ) {
          const removedProjectId =
            event.eventName === SERVER_PROJECTS_EVENT_NAMES_V2.removed
              ? decodeServerProjectRemovedPayloadV2(event.payload).projectId
              : decodeServerProjectRemovedPayload(event.payload).projectId;
          void projectTerminals.revokeProject(removedProjectId);
          queueMicrotask(() => void deps.serverPreviewTunnels?.reconcile().catch(() => undefined));
        }
      }
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        projectTerminals?.close();
        unsubscribeProjectTerminalAuthority();
      }),
    );
    // Language services: confined language servers started on demand for a
    // Code checkout (docs/design/language-services.md). The bundled
    // TypeScript server is on by default, Settings › Editor & terminal turns it off, and
    // it reads as unavailable on an install that has no binary for this host.
    // A server a person installed serves only once it is reviewed and switched
    // on, and after the bundled one for a language both declare.
    const bundledTypeScriptBinary = resolveBundledTypeScriptServerBinary();
    const bundledLanguageServers = bundledLanguageServerComponents(
      bundledTypeScriptBinary,
      () => persistence.readCheckoutSettings()?.settings.bundledLanguageServer !== false,
    );
    const codeToolchains = new CodeToolchainRegistry({
      settings: () => persistence.readCheckoutSettings()?.settings,
      bundledTypeScriptAvailable: () => bundledTypeScriptBinary !== undefined,
    });
    // A `repo-tooling` server needs a person's journaled approval for its
    // checkout or Project, and reaches the network only through its own
    // egress proxy under the Project's rules: loopback on macOS, a Unix
    // socket in a private directory on Linux. Other platforms run no
    // language server at all.
    const languageServerApprovals = new LanguageServerApprovalStore({
      journal: persistence.journal,
      personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    const languageServerEgressDirectory = join(
      persistence.dataDirectory,
      "code",
      "language-server-egress",
    );
    const languageServerEgressEndpoint =
      process.platform === "darwin"
        ? ({ kind: "loopback" } as const)
        : process.platform === "linux"
          ? ({ kind: "unix-socket", parentDirectory: languageServerEgressDirectory } as const)
          : undefined;
    if (languageServerEgressEndpoint?.kind === "unix-socket") {
      mkdirSync(languageServerEgressDirectory, { recursive: true, mode: 0o700 });
    }
    const languageServerProcesses = new LanguageServerProcessPort({
      receiptDirectory: join(persistence.dataDirectory, "code", "language-server-receipts"),
      ...(languageServerEgressEndpoint === undefined
        ? {}
        : {
            egress: createLanguageServerEgress({
              journal: persistence.journal,
              projectRules: (projectId) => toolEgressRules.projectRules(projectId),
              joinRecheck: (proxy) => toolEgressRules.joinRecheck(proxy),
              endpoint: languageServerEgressEndpoint,
              hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
              uuid: randomUUID,
              clock: () => new Date().toISOString(),
            }),
          }),
    });
    const languageService = new CodeLanguageService({
      authority: {
        readThread: checkoutOrChildThread,
        readThreads: () => [
          ...persistence.readThreadsWithCheckout(),
          ...childCheckoutThreads.readThreads(),
        ],
        readCheckout: codeOrChildCheckout,
        // Read for every proxy decision, so it cannot wait on a receipt file:
        // routes through the shared checkout-root resolver synchronously so a
        // managed worktree derives its receipt folder, an external linked
        // worktree reads its read-only binding, and an unproven non-main
        // checkout fails closed instead of falling back to the Project folder.
        readThreadFolder: (thread) => {
          const childFolder = childCheckoutThreads.folderOf(String(thread.id));
          if (childFolder !== undefined) return childFolder;
          const project = persistence.readProject(thread.projectId);
          const checkout = persistence.readCodeCheckout(thread.checkoutId);
          if (project?.type !== THREAD_ROUTE.checkout || checkout === undefined) return undefined;
          return resolveCodeCheckoutRootPathSync({
            project,
            thread,
            checkout,
            resolveManagedWorktreePathSync: managedThreadFolder,
            loadExternalLinkedWorktreeSync: (checkoutId) =>
              externalLinkedWorktrees.loadSync(checkoutId),
          });
        },
        canAccessProject: canAccessCheckoutProject,
        // Independent of any current request's AsyncLocalStorage context so
        // another window's commit does not drop a live Full-access window's
        // server, and checks window/device liveness so a closed window or
        // revoked paired device does not retain an unapproved server.
        canAccessProjectLive: (scopeId, projectId) =>
          codeProjectAccess.standingAuthority(projectId, () =>
            codeProjectAccess.canAccessProject(scopeId, projectId),
          ) ||
          (isPairedDeviceScope(scopeId) &&
            !isRestrictedDeviceScope(scopeId) &&
            codeProjectAccess.hasActiveCheckoutProject(projectId)),
        // Read from the level the turn runs at (window session grant clamped
        // to any active turn posture), never only the thread's stored level.
        effectiveThread: (scopeId, thread) => {
          if (isChildThread(thread))
            return childCheckoutThreads.effectiveFor(String(scopeId), thread);
          const session = codeSessionAuthority.effectiveThread(scopeId, thread);
          return codeOperationRuntime?.threadWithActiveTurnPosture?.(session) ?? session;
        },
        resolveRoot: resolveCodeOrChildRoot,
      },
      approvals: languageServerApprovals,
      // A child's own reads count beside its parent's.
      threadTainted: (threadId) =>
        toolEgressRules.threadTainted(String(threadId)) ||
        toolEgressRules.threadTainted(strictThreadOf(String(threadId))),
      components: () => [
        ...bundledLanguageServers("effective"),
        ...codeToolchains.languageServerComponents(),
      ],
      turnedOffComponents: () => bundledLanguageServers("turned-off"),
      // Read on every request, so the Project's choice holds from the event
      // that journals it.
      usesProjectToolchain: (projectId) => {
        const project = persistence.readProject(projectId);
        return project?.type === THREAD_ROUTE.checkout && project.ownToolchain === "enabled";
      },
      processes: languageServerProcesses,
      platform: languageServerHostPlatform(process.platform),
      threadStrict: (threadId) => deps.resolveThreadStrict(strictThreadOf(String(threadId))),
      cacheRoot: join(persistence.dataDirectory, "code", "language-server-cache"),
      watcher: codeFileWatch,
    });
    // A previous run's servers are ended before this run starts any.
    yield* Effect.promise(() => languageServerProcesses.reconcile().catch(() => undefined));
    languageService.startSweeping();
    // Revoking a window discards its in-memory Full access grants; sweep at
    // once so an unapproved `repo-tooling` server it kept alive stops too.
    onWindowRevoked(() => void languageService.sweep().catch(() => undefined));
    // An archived or completed thread, a checkout that went away, the Settings
    // switch turned off, a Project's toolchain setting changed, or a server
    // whose trust or switch was withdrawn stops at once rather than at the
    // next timed sweep.
    const unsubscribeLanguageServerAuthority = persistence.journal.subscribeCommitted((append) => {
      for (const event of append.events) {
        if (event.eventName === "checkout.removed@1") {
          void languageService.removeCheckoutCache(event.aggregateId).catch(() => undefined);
        } else if (
          event.aggregateType === EXTENSION_AGGREGATE_TYPE &&
          typeof event.payload === "object" &&
          event.payload !== null &&
          (event.payload as { readonly kind?: unknown }).kind === "package-uninstalled"
        ) {
          void languageService.removeComponentCache(event.aggregateId).catch(() => undefined);
        }
      }
      if (
        append.events.some(
          (event) =>
            event.aggregateType === "thread.checkout" ||
            event.aggregateType === "code-checkout" ||
            event.aggregateType === "checkout-settings" ||
            event.aggregateType === "window-workspace" ||
            event.eventName === "project.code-own-toolchain-changed@1" ||
            event.aggregateType === EXTENSION_AGGREGATE_TYPE,
        )
      ) {
        void languageService.sweep().catch(() => undefined);
      }
    });
    yield* Effect.addFinalizer(() => Effect.sync(unsubscribeLanguageServerAuthority));
    yield* Effect.addFinalizer(() => Effect.promise(() => languageService.close()));
    // Debug sessions (docs/design/language-services.md, Debugger addendum):
    // adapters a person installed and reviewed, configurations a person at a
    // local window confirmed, and sessions that person or the thread's agent
    // starts. Below Full
    // access a session's program reaches the network through its own proxy
    // under its thread's rules, the proxy harness commands use; a host with
    // no proxy refuses such a session.
    const debugConfigurationApprovals = new DebugConfigurationApprovalStore({
      journal: persistence.journal,
      personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    const debugSessionRecords = new DebugSessionRecords({
      journal: persistence.journal,
      personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    const debugEgressDirectory = join(persistence.dataDirectory, "code", "debug-egress");
    const debugEgressEndpoint =
      process.platform === "darwin"
        ? ({ kind: "loopback" } as const)
        : process.platform === "linux"
          ? ({ kind: "unix-socket", parentDirectory: debugEgressDirectory } as const)
          : undefined;
    if (debugEgressEndpoint?.kind === "unix-socket") {
      mkdirSync(debugEgressDirectory, { recursive: true, mode: 0o700 });
    }
    const debugReceiptDirectory = join(persistence.dataDirectory, "code", "debug-session-receipts");
    const debugProcesses = new DebugAdapterProcessPort({
      receiptDirectory: debugReceiptDirectory,
      ...(debugEgressEndpoint === undefined
        ? {}
        : {
            egress: createDebugSessionEgress({
              journal: persistence.journal,
              rules: toolEgressRules,
              parentThreadOf: childCheckoutThreads.parentOf,
              endpoint: debugEgressEndpoint,
              hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
              uuid: randomUUID,
              clock: () => new Date().toISOString(),
            }),
          }),
    });
    const octantListeningPorts = new Set<number>();
    if (Number.isSafeInteger(options.port) && options.port > 0) {
      octantListeningPorts.add(options.port);
    }
    if (options.credentialBrokerUrl !== undefined) {
      try {
        const brokerPort = Number(new URL(options.credentialBrokerUrl).port);
        if (Number.isSafeInteger(brokerPort) && brokerPort > 0) {
          octantListeningPorts.add(brokerPort);
        }
      } catch {
        // Unparseable URL contributes no port; PID/ancestry checks still apply.
      }
    }
    const debugAttachInspector = createLiveDebugAttachTargetInspector({
      octantServerPids: () => new Set([process.pid]),
      octantRootPids: () => {
        const roots = new Set<number>([process.pid]);
        if (process.env.OCTANT_DESKTOP_PARENT_WATCH === "1" && process.ppid > 1) {
          roots.add(process.ppid);
        }
        return roots;
      },
      octantListeningPorts: () => octantListeningPorts,
      receiptDirectories: [
        { directory: debugReceiptDirectory, supervisor: DEBUG_SESSION_RECEIPT_SUPERVISOR },
        { directory: debugReceiptDirectory, supervisor: DEBUG_ATTACH_RECEIPT_SUPERVISOR },
        {
          directory: join(persistence.dataDirectory, "code", "language-server-receipts"),
          supervisor: "language-server",
        },
      ],
    });
    const debugStateRoot = join(persistence.dataDirectory, "code", "debug-session-state");
    const debugService = new CodeDebugService({
      authority: {
        readThread: checkoutOrChildThread,
        readCheckout: codeOrChildCheckout,
        canAccessProject: canAccessCheckoutProject,
        effectiveThread: (scopeId, thread) =>
          isChildThread(thread)
            ? childCheckoutThreads.effectiveFor(String(scopeId), thread)
            : codeSessionAuthority.effectiveThread(scopeId, thread),
        resolveRoot: resolveCodeOrChildRoot,
      },
      approvals: debugConfigurationApprovals,
      adapters: () => codeToolchains.debugAdapterComponents(),
      processes: {
        launch: (input) => debugProcesses.launch(input),
        launchAttach: (input) => debugProcesses.launchAttach(input),
        proxies: debugProcesses.proxies,
      },
      attachInspector: debugAttachInspector,
      records: debugSessionRecords,
      platform: languageServerHostPlatform(process.platform),
      threadStrict: (threadId) => deps.resolveThreadStrict(strictThreadOf(String(threadId))),
      stateRoot: debugStateRoot,
      uuid: randomUUID,
    });
    // A previous run's capsules are ended, and its open session records
    // closed, before this run starts any session.
    // A session's state folder is its program's HOME, removed when it ends;
    // one a crashed run left is removed before any session starts.
    yield* Effect.promise(() => debugProcesses.reconcile().catch(() => undefined));
    yield* Effect.promise(() =>
      rm(debugStateRoot, { recursive: true, force: true }).catch(() => undefined),
    );
    debugService.rememberEndedByRestart(debugSessionRecords.endLeftOpen());
    debugService.startSweeping();
    // A thread archived, completed, or moved to Plan or across Full access, a
    // checkout gone, an adapter's package changed, or a confirmation the
    // journal no longer holds ends a session at once.
    const unsubscribeDebugAuthority = debugService.endOnAuthorityChanges(persistence.journal);
    yield* Effect.addFinalizer(() => Effect.sync(unsubscribeDebugAuthority));
    yield* Effect.addFinalizer(() => Effect.promise(() => debugService.close()));
    // The same reads as one app-managed tool on each checkout turn whose provider
    // carries them, Plan included (decision D5), where a server an agent may
    // start covers a file of the checkout. Each call is checked at the
    // tool-call choke point, then by the service on the turn's window.
    contributeCodeTools(({ windowId, thread, readThread, folders }) =>
      createCodeLanguageAgentTools({
        windowId,
        thread,
        readThread,
        folders,
        authority: () =>
          browserAuthority.resolve(decodeBrowserThreadId(String(thread.id)), THREAD_ROUTE.checkout),
        externalContentIngested: () =>
          readThreadExternalContentTaint(persistence.connection, String(thread.id))
            .externalContentIngested,
        recordExternalContentIngestion: (mark) => externalContentIngestionStore.record(mark),
        language: languageService,
        uuid: randomUUID,
      }),
    );
    // Octant Harness `write`, `edit`, and `editFiles` return language-server
    // errors for edited files within the 3.5 s budget under the same authority
    // and launch rules (docs/design/language-services.md).
    registerCodeEditDiagnostics(({ windowId, thread, harnessRoot, mainCheckoutRoot }) =>
      createCodeEditDiagnostics({
        windowId,
        thread,
        harnessRoot,
        mainCheckoutRoot,
        language: languageService,
        recordExternalContentIngestion: (mark) => externalContentIngestionStore.record(mark),
        uuid: randomUUID,
      }),
    );
    // The debugger as one app-managed tool on each checkout turn outside Plan
    // whose provider carries them, on a host where a session could start
    // (decision DB8). It reaches the debug service through the same calls a
    // window's routes make, as the thread's agent, and asks the person in the
    // thread below Full access.
    const debugAgentSessionApprovals = createCodeDebugAgentSessionApprovals();
    contributeCodeTools(({ windowId, thread, readThread, askPerson }) =>
      createCodeDebugAgentTools({
        windowId,
        thread,
        readThread,
        authority: () =>
          browserAuthority.resolve(decodeBrowserThreadId(String(thread.id)), THREAD_ROUTE.checkout),
        externalContentIngested: () =>
          readThreadExternalContentTaint(persistence.connection, String(thread.id))
            .externalContentIngested,
        recordExternalContentIngestion: (mark) => externalContentIngestionStore.record(mark),
        debug: debugService,
        approvals: debugAgentSessionApprovals,
        askPerson,
        uuid: randomUUID,
      }),
    );
    // The hub side is wired after this; it binds the owner unlock a paired
    // client's merge may need into this slot.
    const pairedMergeUnlockSlot = createPairedMergeUnlockSlot();
    // Repository activity history resolves through the source the bundled
    // integration contributed; the host keeps the window's admitted
    // repository scope and the source answers only account and per-repository
    // record requests.
    const { forgeRead, forgeAccount, forgeRepositoryEpoch } = createCodeHomeForgeRead({
      source: repositoryActivitySource,
      listRepositories: listActivityRepositories,
      now: Date.now,
    });
    // Code Home history reads authorized thread-by-thread against the same
    // Project access the Code routes use: an admitted window sees a fact only
    // while its witness thread still lives in a Project that window may read.
    const codeHomeActivity = new CodeHomeActivityService({
      listProjects: async (windowId) =>
        (await projectService.bootstrap(windowId)).active.map((project) => String(project.id)),
      canReadThread: async ({ windowId, mode, threadId, projectId }) => {
        // A projection can still hold a purged thread's row, so the tombstone
        // — not the projection alone — is the purge authority, as the
        // AgentRun parent-thread check treats it.
        if (
          persistence.connection
            .prepare("SELECT 1 FROM thread_purge_tombstone WHERE thread_id = ?")
            .get(threadId) !== undefined
        )
          return false;
        if (mode === THREAD_ROUTE.checkout) {
          const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
          if (thread === undefined) return false;
          return (
            String(thread.projectId) === projectId &&
            canAccessCheckoutProject(windowId, thread.projectId)
          );
        }
        if (mode === THREAD_ROUTE.folder) {
          const thread = folderThreadProjection.read(decodeThreadId(threadId));
          if (thread === undefined) return false;
          return (
            String(thread.projectId) === projectId &&
            (personPairedDevice(windowId) ||
              windowCanAccessFolderProject({
                workspace: readWindowReach(windowId),
                projectId: thread.projectId,
              }))
          );
        }
        const thread = persistence.readThreadWithoutFolder(decodeThreadId(threadId));
        if (
          thread === undefined ||
          thread.lifecycle === "deleting" ||
          thread.lifecycle === "deleted"
        )
          return false;
        // A projectless folderless turn is the person's own; the route already
        // admits only the host person and paired devices acting as them.
        if (thread.projectId === undefined) return projectId === null;
        const workspace = readWindowReach(windowId);
        return (
          String(thread.projectId) === projectId &&
          (personPairedDevice(windowId) ||
            (workspace !== undefined &&
              windowAdmitsProject(workspace, THREAD_ROUTE.text, thread.projectId)))
        );
      },
      threadTitle: ({ mode, threadId }) => {
        const id = decodeThreadId(threadId);
        if (mode === THREAD_ROUTE.checkout) return persistence.readThreadWithCheckout(id)?.title;
        if (mode === THREAD_ROUTE.folder) return folderThreadProjection.read(id)?.title;
        return persistence.readThreadWithoutFolder(id)?.title;
      },
      readFacts: (input) => readActivityFacts(persistence.connection, input),
      projectionHeld: () => activityHistoryHeld(persistence.connection),
      listForgeScope: async (windowId) =>
        (await listActivityRepositories(windowId)).map(activityRepositoryScope),
      forgeRead,
      forgeAccount,
      forgeRepositoryEpoch,
      uuid: randomUUID,
      now: Date.now,
      clock: () => new Date().toISOString() as UtcTimestamp,
    });
    const codeBranchesToPush = new CodeBranchesToPushService({
      listProjects: async (windowId) =>
        (await projectService.bootstrap(windowId)).active.map((project) => {
          if (project.type !== THREAD_ROUTE.checkout) {
            return {
              id: project.id,
              name: project.name,
              type: project.type,
              lifecycle: project.lifecycle,
            };
          }
          const full = persistence.readProject(project.id);
          const bindingRevisionId =
            full?.type === THREAD_ROUTE.checkout
              ? full.bindingHistory.at(-1)?.revisionId
              : undefined;
          return {
            id: project.id,
            name: project.name,
            type: project.type,
            lifecycle: project.lifecycle,
            binding: project.binding,
            ...(bindingRevisionId === undefined ? {} : { bindingRevisionId }),
          };
        }),
      canAccessProject: async (windowId, projectId) =>
        canAccessCheckoutProject(windowId, projectId),
      listThreads: () => persistence.readThreadsWithCheckout(),
      isProjectConversation: (projectId, threadId) =>
        String(projectConversationId(persistence.journal, projectId)) === String(threadId),
      readCheckout: (checkoutId) => persistence.readCodeCheckout(checkoutId),
      resolveCheckoutRoot: async (windowId, thread, checkout, signal) =>
        (await roots.resolve(windowId, thread, checkout, codeWorkingDirectoryProbePath, signal))
          ?.rootPath,
      observeBranchAhead: (root, signal) => gitObservationPort.observeBranchAhead(root, signal),
      clock: () => decodeUtcTimestamp(new Date().toISOString()),
    });
    const resolveSubmoduleCheckout = async (
      windowId: WindowId,
      threadId: ThreadId,
      checkoutId: CodeCheckoutId,
      signal: AbortSignal,
    ) => {
      const thread = persistence.readThreadWithCheckout(threadId);
      if (thread === undefined || !(await canAccessCheckoutProject(windowId, thread.projectId))) {
        throw new Error("Checkout is unauthorized.");
      }
      const reach = threadReachesCheckout(thread, checkoutId, "git-and-review");
      if (!reach.reachable) {
        throw new Error("Checkout is not reachable from this thread.");
      }
      const checkout = persistence.readCodeCheckout(checkoutId);
      if (checkout === undefined || String(checkout.repositoryId) !== String(reach.repositoryId)) {
        throw new Error("Checkout is unavailable.");
      }
      const root = await roots.resolve(
        windowId,
        thread,
        checkout,
        codeWorkingDirectoryProbePath,
        signal,
      );
      if (root === undefined) {
        throw new Error("Checkout root is unavailable.");
      }
      const memberReceipt =
        checkout.kind === "managed-worktree"
          ? await managedWorktreeSetReceipts
              .loadMember(String(checkout.ownershipReceiptId))
              .catch(() => undefined)
          : undefined;
      return { thread, checkout, rootPath: root.rootPath, memberReceipt };
    };
    const checkoutThreadRoutes = createCheckoutThreadRouteHandler({
      service: routeCheckoutThreadService,
      retainReads: (windowId) => codeProjectAccess.retainReads(windowId),
      forgeAccounts: deps.forgeAccounts,
      readPositions: (mode) => deps.threadReadPositionService.positions(mode),
      answeredElsewhere: deps.answeredElsewhere,
      ...(deps.proposeFindingLesson === undefined
        ? {}
        : { proposeFindingLesson: deps.proposeFindingLesson }),
      attachmentPictures: hostAttachmentPicturesUnder(persistence.dataDirectory),
      homeActivity: codeHomeActivity,
      branchesToPush: codeBranchesToPush,
      checkoutSubmodules: {
        list: async (windowId, threadId, checkoutId, signal) => {
          const resolved = await resolveSubmoduleCheckout(windowId, threadId, checkoutId, signal);
          const initFailure =
            resolved.memberReceipt?.submoduleStatus?.state === "failed"
              ? resolved.memberReceipt.submoduleStatus.message
              : undefined;
          return observeCheckoutSubmodules({
            checkoutId,
            checkoutRoot: resolved.rootPath,
            ...(initFailure === undefined ? {} : { initFailure }),
            signal,
          });
        },
        retryInit: async (windowId, threadId, checkoutId, signal) => {
          const resolved = await resolveSubmoduleCheckout(windowId, threadId, checkoutId, signal);
          const effective = codeSessionAuthority.effectiveThread(windowId, resolved.thread);
          if (effective.executionPolicy === "plan") {
            return {
              kind: "checkout-submodules-failed",
              message:
                "Plan access is read-only. Change the access level to initialize submodules.",
            };
          }
          const outcome = await initializeWorktreeSubmodules(resolved.rootPath, signal);
          if (resolved.memberReceipt !== undefined) {
            await managedWorktreeSetReceipts
              .recordMemberSubmoduleStatus(
                resolved.memberReceipt.receiptId,
                outcome.status === "failed"
                  ? { state: "failed", message: outcome.message }
                  : { state: outcome.status },
              )
              .catch(() => undefined);
          }
          const initFailure = outcome.status === "failed" ? outcome.message : undefined;
          const view = await observeCheckoutSubmodules({
            checkoutId,
            checkoutRoot: resolved.rootPath,
            ...(initFailure === undefined ? {} : { initFailure }),
            signal,
          });
          return outcome.status === "failed"
            ? { kind: "checkout-submodules-failed", message: outcome.message, view }
            : { kind: "checkout-submodules-initialized", view };
        },
      },
      pairedMergeUnlock: pairedMergeUnlockSlot.current,
      hubActScope: hubActScopeSlot.current,
      ...(projectTerminals === undefined ? {} : { projectTerminals }),
      language: languageService,
      debug: debugService,
      readCodeToolchains: () => codeToolchains.inventory(),
      windowAuthorityStore,
      maxJsonBodySize: MAX_JSON_REQUEST_BODY_SIZE,
      maxFileBodySize: MAX_CODE_FILE_BODY_SIZE,
    });
    // Local servers. The scope resolver is what decides who may stop a
    // process, so it is bound to the same authoritative thread, checkout, and
    // root resolution the Code workspace already uses. The live observer verifies
    // terminal roots and their descendants; unknown processes remain leftovers.
    const ownedTerminalProcessRoots = async () =>
      (await terminalProcessPort?.ownedProcessRoots()) ?? new Set<number>();
    const localServerService = new LocalServerService({
      listeners: createLiveLocalListenerPort({ ownedProcessRoots: ownedTerminalProcessRoots }),
      health: createLiveLocalServerHealthProbe(),
      stopPort: createLiveLocalServerStopPort(),
      scopes: createCheckoutLocalServerScopeResolver({
        projects: projectService,
        source: {
          readThread: (threadId) => persistence.readThreadWithCheckout(threadId),
          readCheckout: (checkoutId) => persistence.readCodeCheckout(checkoutId),
          resolveCheckoutRoot: async (windowId, thread, checkout) =>
            (await roots.resolve(windowId, thread, checkout, codeWorkingDirectoryProbePath))
              ?.rootPath,
          ownedPids: () => new Set<number>(),
        },
      }),
      hostScopes: createRunningServiceScopeResolver({
        projects: projectService,
        source: {
          readThreads: persistence.readThreadsWithCheckout,
          readCheckout: persistence.readCodeCheckout,
          // Only the ownership receipt or external linked-worktree binding the
          // host wrote for this thread vouches for the folder; the same fields
          // the Code file root authority demands, without its Git observation,
          // because this only names where a listener came from and authorizes
          // nothing.
          managedWorktreeRoot: async (thread, checkout, repositoryRoot) => {
            const project = persistence.readProject(thread.projectId);
            if (
              project?.type !== THREAD_ROUTE.checkout ||
              project.binding.canonicalRoot !== repositoryRoot
            ) {
              return undefined;
            }
            const resolved = await resolveCodeCheckoutRoot({
              project,
              thread,
              checkout,
              loadManagedReceipt: (receiptId) => managedWorktreeReceipts.load(receiptId),
              loadManagedSetForThread: (threadId) =>
                managedWorktreeSetReceipts.loadSetForThread(threadId),
              skipRepositoryObservation: true,
            });
            return resolved?.kind === "managed-worktree" ? resolved.rootPath : undefined;
          },
          externalWorktreeRoot: async (thread, checkout, repositoryRoot) => {
            const project = persistence.readProject(thread.projectId);
            if (
              project?.type !== THREAD_ROUTE.checkout ||
              project.binding.canonicalRoot !== repositoryRoot
            ) {
              return undefined;
            }
            const resolved = await resolveCodeCheckoutRoot({
              project,
              thread,
              checkout,
              loadExternalLinkedWorktree: (checkoutId) => externalLinkedWorktrees.load(checkoutId),
              skipRepositoryObservation: true,
            });
            return resolved?.kind === "external-linked-worktree" ? resolved.rootPath : undefined;
          },
          ownedPids: () => new Set<number>(),
        },
      }),
      // A server Octant stopped ends every grant to it at once; a grant
      // never forwards to whatever takes the port next.
      onStopped: (stopped) => {
        remoteServerGrants.closeServer(stopped);
        void desktopPreviews.serverStopped(stopped);
      },
    });
    const localServerRoutes = createLocalServerRouteHandler({
      service: localServerService,
      persistence,
      projects: projectService,
      windowAuthorityStore,
    });
    // Grants to open an Octant-owned dev server from a paired device. They live
    // in this host's memory, bound to a proxy session; the journal records each
    // opening and closing, and a starting host closes what a past run left open.
    const remoteServerGrants = new RemoteServerGrantService({
      observeTarget: (scopeId, source, signal) =>
        localServerService.observeGrantTarget(scopeId, source, {
          actor: "remote-client",
          ...(signal === undefined ? {} : { signal }),
        }),
      canOpenThread: async (scopeId, threadId) =>
        (await routeCheckoutThreadService.read(scopeId, threadId)) !== undefined,
      readThread: persistence.readThreadWithCheckout,
      readOpenGrants: persistence.readOpenRemoteServerGrants,
      confirmEndpoint: createLiveLocalListenerHoldingProbe({
        ownedProcessRoots: ownedTerminalProcessRoots,
      }),
      areCheckoutThreadsEnabled: () =>
        enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
          THREAD_ROUTE.checkout,
        ),
      ...(deps.serverPreviewTunnels === undefined
        ? {}
        : { serverProjectPreviews: deps.serverPreviewTunnels }),
      journal: persistence.journal,
      hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    const desktopPreviews = createDesktopPreviewService({
      lease: deps.desktopLeases.previewTarget,
      revision: (caller) => {
        const thread = persistence.readThreadWithCheckout(decodeThreadId(caller.owner.threadId));
        return thread === undefined
          ? undefined
          : JSON.stringify([
              thread.projectId,
              thread.checkoutId,
              thread.bindingRevisionId,
              thread.lifecycle,
              thread.executionPolicy,
            ]);
      },
      observe: async (caller, port) => {
        const threadId = decodeThreadId(caller.owner.threadId);
        const thread = persistence.readThreadWithCheckout(threadId);
        if (thread === undefined || caller.scopeId === undefined) return { status: "not-listed" };
        const windowId = decodeWindowId(caller.scopeId);
        const listed = await localServerService.execute(
          windowId,
          {
            kind: "list-local-servers",
            requestId: decodeLocalServerRequestId(randomUUID()),
            threadId,
            projectId: thread.projectId,
          },
          { actor: "local-user" },
        );
        if (listed.kind !== "local-servers-listed") return { status: "not-listed" };
        const matches = listed.snapshot.currentCheckout.filter((row) => row.port === port);
        const row = matches[0];
        if (matches.length !== 1 || row === undefined) return { status: "not-listed" };
        return localServerService.observeGrantTarget(
          windowId,
          {
            surface: "local-servers",
            threadId,
            projectId: thread.projectId,
            listenerId: row.listenerId,
          },
          { actor: "local-user" },
        );
      },
      audit: (kind, payload, caller) => {
        persistence.journal.append({
          aggregate: {
            aggregateType: "desktop-preview",
            aggregateId: Schema.decodeUnknownSync(AggregateId)(payload.grantId),
          },
          expectedVersion: decodeAggregateVersion(kind === "granted" ? 0 : 1),
          events: [
            {
              eventId: Schema.decodeUnknownSync(EventId)(randomUUID()),
              eventName: Schema.decodeUnknownSync(EventName)(`desktop.preview-${kind}@1`),
              eventVersion: 1,
              correlationId: Schema.decodeUnknownSync(CorrelationId)(randomUUID()),
              actor: caller.actor,
              occurredAt: decodeUtcTimestamp(new Date().toISOString()),
              payload,
            },
          ],
        });
      },
    });
    deps.installDesktopPreviewRequest(desktopPreviews.request);
    const previewSweep = setInterval(() => {
      void desktopPreviews.sweep();
    }, 250);
    previewSweep.unref();
    const stopPreviewCommits = persistence.journal.subscribeCommitted(() => {
      void desktopPreviews.sweep();
    });
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        clearInterval(previewSweep);
        stopPreviewCommits();
        await desktopPreviews.close();
      }),
    );
    try {
      remoteServerGrants.reconcile();
    } catch {
      console.error("[remote-server-grants] Grants a past run left open could not be closed.");
    }
    const unsubscribeRemoteServerGrants = persistence.journal.subscribeCommitted((append) =>
      remoteServerGrants.observeCommitted(append),
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        unsubscribeRemoteServerGrants();
        // Proxy sessions do not outlive this process, so neither does a grant.
        remoteServerGrants.closeAll("proxy-session-ended");
      }),
    );
    const remoteServerGrantLocalRoutes = createRemoteServerGrantLocalRouteHandler({
      grants: remoteServerGrants,
      windowAuthorityStore,
    });
    const approvalSteps = {
      prepare: async (
        windowId: WindowId,
        request: Parameters<NonNullable<typeof codeOperationRuntime>["prepareApproval"]>[1],
      ) => await codeOperationRuntime?.prepareApproval(windowId, request),
      confirm: async (
        windowId: WindowId,
        confirmation: Parameters<NonNullable<typeof codeOperationRuntime>["confirmApproval"]>[1],
      ) => await codeOperationRuntime?.confirmApproval(windowId, confirmation),
      cancel: (
        windowId: WindowId,
        confirmation: Parameters<NonNullable<typeof codeOperationRuntime>["confirmApproval"]>[1],
      ) => codeOperationRuntime?.cancelApproval?.(windowId, confirmation),
    };
    const desktopCodeOperationApprovalRoutes = createCodeOperationApprovalRouteHandler({
      desktopBridgeSecret: options.desktopBridgeSecret,
      windowAuthorityStore,
      ...approvalSteps,
    });
    // A paired browser or phone confirms its own action on its own screen.
    const deviceCodeOperationApprovalRoutes = createDeviceCodeOperationApprovalRouteHandler({
      windowAuthorityStore,
      ...approvalSteps,
    });
    const codeOperationApprovalRoutes = async (request: Request) =>
      (await desktopCodeOperationApprovalRoutes(request)) ??
      (await deviceCodeOperationApprovalRoutes(request));
    const codeExternalEditorRoutes = createCodeExternalEditorRouteHandler({
      desktopBridgeSecret: options.desktopBridgeSecret,
      windowAuthorityStore,
      resolve: async (input) => {
        const editor =
          input.defaultApplication === true
            ? undefined
            : persistence.readCheckoutSettings()?.settings.externalEditor;
        if (input.defaultApplication !== true && editor === undefined) return undefined;
        const windowId = decodeWindowId(input.windowId);
        const threadId = decodeThreadId(input.threadId);
        const checkoutId = decodeCodeCheckoutId(input.checkoutId);
        const fileId = decodeCodeFileId(input.fileId);
        try {
          let target: { readonly rootPath: string; readonly relativePath: string } | undefined;
          if (routeCheckoutThreadService.resolveDesktopFileTarget !== undefined) {
            target = await routeCheckoutThreadService.resolveDesktopFileTarget(windowId, {
              threadId,
              checkoutId,
              fileId,
            });
          } else {
            const thread = persistence.readThreadWithCheckout(threadId);
            const checkout = persistence.readCodeCheckout(checkoutId);
            const reference = persistence.readCodeFileReference(fileId);
            if (
              thread === undefined ||
              checkout === undefined ||
              checkout.kind === "remote-root" ||
              reference === undefined ||
              !isCodeExternalEditorTargetCurrent({ thread, checkout, reference }) ||
              reference.relativePath === undefined
            ) {
              return undefined;
            }
            const root = await resolveRootWithExtraFolders(
              windowId,
              thread,
              checkout,
              reference.relativePath,
            );
            if (root === undefined || String(root.fileId) !== String(reference.id)) {
              return undefined;
            }
            target = {
              rootPath: root.rootPath,
              relativePath: pathInResolvedRoot(root, reference.relativePath),
            };
          }
          if (target === undefined) return undefined;
          const file = await resolveConfinedDesktopFilePath({
            rootPath: target.rootPath,
            relativePath: target.relativePath,
            isConfined: pathIsProjectConfined,
          });
          if (file === undefined) return undefined;
          return editor === undefined ? { file } : { file, editor };
        } catch {
          return undefined;
        }
      },
    });
    // A checkout thread's checkout root, for a window that may use the thread.
    const threadCheckoutRoot = async (windowId: WindowId, thread: ThreadWithCheckout) => {
      const checkout = persistence.readCodeCheckout(thread.checkoutId);
      if (checkout === undefined || !isCodeCheckoutOpenTargetCurrent({ thread, checkout })) {
        return undefined;
      }
      try {
        const rooted = await roots.resolve(
          windowId,
          thread,
          checkout,
          codeWorkingDirectoryProbePath,
        );
        return rooted === undefined ? undefined : await realpath(rooted.rootPath);
      } catch {
        return undefined;
      }
    };
    const codeCheckoutOpenRoutes = createCodeCheckoutOpenRouteHandler({
      desktopBridgeSecret: options.desktopBridgeSecret,
      windowAuthorityStore,
      resolve: async (input) => {
        const thread = persistence.readThreadWithCheckout(decodeThreadId(input.threadId));
        if (thread === undefined) return undefined;
        const checkoutRoot = await threadCheckoutRoot(decodeWindowId(input.windowId), thread);
        return checkoutRoot === undefined ? undefined : { checkoutRoot };
      },
    });
    const terminalPathTargetRoutes = createTerminalPathTargetRouteHandler({
      desktopBridgeSecret: options.desktopBridgeSecret,
      windowAuthorityStore,
      resolve: async (input) => {
        const windowId = decodeWindowId(input.windowId);
        if ("projectId" in input) {
          const projectId = decodeProjectId(input.projectId);
          // A server Project's files are the server's; this host opens none
          // of them, whatever the window asks.
          if (serverProjectStore.project(String(projectId)) !== undefined) return undefined;
          const reachable = (await projectService.bootstrap(windowId)).active.some(
            (project) => String(project.id) === String(projectId),
          );
          const project = reachable ? persistence.readProject(projectId) : undefined;
          if (
            project === undefined ||
            project.type === THREAD_ROUTE.text ||
            project.lifecycle !== "active"
          ) {
            return undefined;
          }
          const terminalId =
            input.terminalId === undefined ? undefined : decodeCodeTerminalId(input.terminalId);
          const startedIn =
            terminalId === undefined
              ? undefined
              : projectTerminals?.startedIn(windowId, projectId, terminalId);
          return resolvePrintedPathTarget({
            printed: input.path,
            startsIn: startedIn ?? project.binding.canonicalRoot,
            homeDirectory: homedir(),
            strict:
              terminalId === undefined || projectTerminals === undefined
                ? deps.resolveProjectStrict(String(projectId))
                : projectTerminals.strictFor(windowId, projectId, terminalId),
            boundFolders: [project.binding.canonicalRoot, ...projectExtraFolderRoots(project)],
          });
        }
        const thread = persistence.readThreadWithCheckout(decodeThreadId(input.threadId));
        if (
          thread === undefined ||
          serverProjectStore.project(String(thread.projectId)) !== undefined
        )
          return undefined;
        const checkoutRoot = await threadCheckoutRoot(windowId, thread);
        if (checkoutRoot === undefined) return undefined;
        // The thread's own extra folders, as its Files tab reads them: a
        // worktree set's thread is bound to its member worktrees, never to
        // the original checkouts its Project lists.
        const extraFolders = await deps.resolveThreadExtraFolders(thread).catch(() => []);
        // The renderer has already put the thread's working directory before
        // a relative path, so it is read from the checkout root.
        return resolvePrintedPathTarget({
          printed: input.path,
          startsIn: checkoutRoot,
          homeDirectory: homedir(),
          strict: deps.resolveThreadStrict(String(thread.id)),
          boundFolders: [checkoutRoot, ...extraFolders],
        });
      },
    });
    return {
      codeCheckoutOpenRoutes,
      terminalPathTargetRoutes,
      codeExternalEditorRoutes,
      codeOperationApprovalRoutes,
      checkoutThreadRoutes,
      debugConfigurationApprovals,
      debugService,
      languageServerApprovals,
      languageService,
      localServerRoutes,
      pairedMergeUnlockSlot,
      projectTerminals,
      remoteServerGrantLocalRoutes,
      remoteServerGrants,
    };
  });
}

export type CheckoutToolingWiring = Effect.Success<ReturnType<typeof wireCheckoutTooling>>;

/**
 * The bundled TypeScript server's binary for this host, from the pinned
 * `typescript` package's per-platform native package. Absent when this
 * install has none, which reads as the component being unavailable.
 */
function resolveBundledTypeScriptServerBinary(): string | undefined {
  try {
    const manifest = createRequire(import.meta.url).resolve(
      `@typescript/typescript-${process.platform}-${process.arch}/package.json`,
    );
    const binary = join(dirname(manifest), "lib", "tsc");
    return existsSync(binary) ? realpathSync(binary) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The bundled language servers in Code, read on every request so a component
 * that stops being effective stops contributing at once. `effective` lists
 * the ones that serve; `turned-off` lists the ones that would serve but for
 * the person's Settings › Editor & terminal switch, which is the component's own desired
 * switch on the activation ladder rather than a second gate beside it.
 */
function bundledLanguageServerComponents(
  typeScriptBinary: string | undefined,
  switchedOn: () => boolean,
): (which: "effective" | "turned-off") => ReadonlyArray<CodeLanguageServerComponent> {
  const bundled = bundledLanguageServerComponent(BUNDLED_TYPESCRIPT_LANGUAGE_SERVER);
  const servesWith = (componentDesired: boolean) =>
    resolveBundledLanguageServerActivation(
      BUNDLED_TYPESCRIPT_LANGUAGE_SERVER,
      THREAD_ROUTE.checkout,
      {
        unavailable: typeScriptBinary === undefined,
        componentDesired,
      },
    ).kind === "effective";
  return (which) => {
    const on = switchedOn();
    const listed = which === "effective" ? servesWith(on) : !on && servesWith(true);
    if (
      !listed ||
      typeScriptBinary === undefined ||
      bundled.entryPoint !== BUNDLED_TYPESCRIPT_LANGUAGE_SERVER_ENTRY_POINT
    ) {
      return [];
    }
    const componentKey = `${bundled.manifest.extensionId}:${bundled.component.id}`;
    return [
      {
        componentKey,
        // The bundled server is `static`, which no approval covers.
        approvalKey: componentKey,
        languages: bundled.languageServer.languages,
        launchClass: bundled.languageServer.launchClass,
        executable: async () => typeScriptBinary,
        args: ["--lsp", "--stdio"],
        installRoot: dirname(typeScriptBinary),
        sourceLabel: "typescript",
        projectToolchain: {
          executable: (serverRoot) =>
            projectTypeScriptServerBinary(serverRoot, process.platform, process.arch),
        },
      },
    ];
  };
}

function languageServerHostPlatform(platform: NodeJS.Platform): LanguageServerHostPlatform {
  if (platform === "darwin") return "macos";
  if (platform === "linux") return "linux";
  if (platform === "win32") return "windows";
  return "other";
}
