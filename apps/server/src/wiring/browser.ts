import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import { REMOTE_ACCESS_EVENT_NAMES } from "@octant/contracts/remote-access";
import { readAutomationProfile } from "@octant/domain/automation-profile";
import { windowAdmitsProject } from "@octant/domain/shell-policy";
import { BrowserDownloadPermissions } from "../browser/browserDownloadPermissions";
import { browserDownloadPermissionJournal } from "../browser/browserDownloadPermissionJournal";
import { BrowserUploadPermissions } from "../browser/browserUploadPermissions";
import { browserUploadPermissionJournal } from "../browser/browserUploadPermissionJournal";
import { approvedWorkingFolderChoices, approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import {
  currentRoutineBrowserTarget,
  routineBrowserExecutionIsCurrent,
  routineBrowserToolLevel,
} from "../browser/browserRoutineSessions";
import { deriveToolHostId } from "../browser/browserAuthorityResolver";
import type {
  AutomationRunReference,
  AutomationId,
  ToolActionAuthority,
  BrowserThreadId,
} from "@octant/contracts";
import type { BrowserRuntimePort } from "../browser/browserRuntimePort";
import type { BrowserCredentialTarget } from "@octant/contracts/browser-credential-use";
import { createNativeBrowserPresentationRoutes } from "../browser/nativeBrowserPresentationRoutes";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  decodeAggregateVersion,
  decodeThreadId,
  type ThreadId,
  LOCAL_HOST_ID,
  type EventActor,
  type ProjectId,
  type RememberedBrowserTransfer,
  type ShellSettings,
  type StoredBrowserProfile,
  sameToolActionAuthority,
  type WindowId,
} from "@octant/contracts";
import { Effect } from "effect";
import { createHostPersonScopes, createPersonProjectReach } from "../hostPersonScope";
import {
  readDeviceAccessLevel,
  readDeviceRegistration,
  readDeviceRegistrations,
} from "../persistence/remoteAccessProjection";
import { PairedBrowserControlService } from "../browser/pairedBrowserControl";
import { createPairedBrowserJournal } from "../browser/pairedBrowserJournal";
import { createProductFeedbackRouteHandler } from "../productFeedbackRoutes";
import {
  decodeBrowserContextId,
  decodeBrowserThreadId,
} from "@octant/contracts/browser-automation";
import { decodeCodeEvidenceReference } from "@octant/contracts/code-operations";
import { ProductFeedbackService } from "../browser/productFeedbackService";
import { createProductFeedbackThreadScope } from "../browser/productFeedbackThreadScope";
import { isRoutineHostScope, ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { isCoordinatorHostTurn } from "./threadSecrets";
import { BrowserExtensionService } from "../browser/browserExtensionService";
import { BrowserProfileService } from "../browser/browserProfileService";
import {
  BrowserFlowRecorder,
  BrowserFlowService,
  type BrowserFlowToolPort,
} from "../browser/browserFlows";
import { createBrowserCookieReader } from "../browser/cookieImport/browserCookieReader";
import { readKeychainPasswordWithSecurityTool } from "../browser/cookieImport/keychainPassword";
import { ProjectBrowserService } from "../browser/projectBrowserService";
import { BrowserPageOffers } from "../browser/browserPageOffers";
import { BrowserPageSessions } from "../browser/browserPageSessions";
import { OCTANT_LOCAL_ACTOR_ID, ShellServiceError, type ShellService } from "../shellService";
import type { PersistenceService } from "../persistence/persistenceService";
import {
  BrowserAutomationService,
  createBrowserToolCallAuthorityService,
} from "../browser/browserAutomationService";
import { BrowserToolApprovalService } from "../browser/browserToolApprovalService";
import { createBrowserCredentialUseService } from "../browser/browserCredentialUseService";
import { makeSecretStoreBrokerClient } from "../secretStores/secretStoreBrokerClient";
import { secretStoresJournal } from "../secretStores/secretStoresJournal";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";
import { createPlaywrightBrowserRuntime } from "../browser/playwrightBrowserRuntime";
import { createDesktopBrowserRuntimeFromEnvironment } from "../browser/desktopBrowserRuntime";
import { RoutingBrowserRuntime } from "../browser/routingBrowserRuntime";
import {
  browserToolTransport,
  isToolAllowedByAllowlist,
  browserTransferLimits,
  browserTransferRemembered,
  defaultShellSettings,
  enabledModes,
  browserProfileSiteListed,
  isBrowserProfileSiteRemembered,
  folderAccessOf,
  type AppToolThreadLevel,
} from "@octant/domain";
import {
  prepareBrowserDownloadHoldRoot,
  type BrowserComponentReadBudget,
} from "@octant/host-runtime";
import { createBrowserDownloadJournal } from "../browser/browserDownloadJournal";
import type { ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { FoundationsWiring } from "./foundations";
import type { AgentRunsWiring } from "./agentRuns";
import type { WorkspaceWiring } from "./workspace";
import type { ProvidersWiring } from "./providers";
import type { HarnessStateWiring } from "./harnessState";
import {
  BrowserSessionGrants,
  type CurrentBrowserSessionTarget,
} from "../browser/browserSessionGrants";
import {
  BrowserDelegatedChildren,
  currentManagedChildBrowserTarget,
} from "../browser/browserDelegatedChildren";
import {
  browserSessionGrantJournal,
  heldBrowserSessionGrants,
} from "../browser/browserSessionGrantJournal";
import type { TerminalBrowserGrantId, ProviderExecutionPolicy } from "@octant/contracts";
import type { BrowserSessionGrantee } from "@octant/contracts/browser-session-grants";
import { decodeAgentRunId, type AgentRun } from "@octant/contracts";

export type BrowserDependencies = Pick<ServerStart, "options" | "persistence"> &
  Pick<
    AuthorityWiring,
    | "browserCaptures"
    | "machineChangeFeed"
    | "onThreadArchived"
    | "onWaitingAsk"
    | "onWindowRevoked"
    | "isRestrictedDeviceScope"
    | "processAuthorityTime"
    | "windowAuthorityStore"
    | "codeSessionAuthority"
  > &
  Pick<AgentRunsWiring, "externalContentIngestionStore" | "contributeChildTools"> &
  Pick<HarnessStateWiring, "agentRunInteractions"> &
  Pick<WorkspaceWiring, "shellService"> &
  Pick<ProvidersWiring, "localPluginImportReceipts" | "providerDataDirectory"> &
  Pick<
    FoundationsWiring,
    | "readWindowReach"
    | "browserAuthority"
    | "codeEvidence"
    | "personDevices"
    | "providerRuntimeRegistry"
    | "resolveProjectStrict"
    | "resolveThreadStrict"
    | "folderThreadProjection"
  > & {
    /**
     * True when the thread currently runs a host-scope turn that is NOT an
     * admitted local coordinator/worker turn (e.g. a routine or peer-member
     * thread action), so Browser's service layer keeps it unattended.
     */
    readonly hasUnattendedHostTurn?: (threadId: string) => boolean;
  };

export function wireBrowser(deps: BrowserDependencies) {
  const {
    readWindowReach,
    browserAuthority,
    providerRuntimeRegistry,
    resolveProjectStrict,
    resolveThreadStrict,
    contributeChildTools,
    agentRunInteractions,
    browserCaptures,
    codeSessionAuthority,
    codeEvidence,
    externalContentIngestionStore,
    localPluginImportReceipts,
    machineChangeFeed,
    onThreadArchived,
    onWaitingAsk,
    onWindowRevoked,
    isRestrictedDeviceScope,
    options,
    persistence,
    processAuthorityTime,
    providerDataDirectory,
    shellService,
    windowAuthorityStore,
    folderThreadProjection,
  } = deps;
  return Effect.gen(function* () {
    // Approvals and session, upload, and download permissions are reviewed by
    // the host's own person: at a live window, or on a device that person
    // paired, whose record then names the device.
    const hostPersonScopes = createHostPersonScopes({
      localWindows: () => windowAuthorityStore.listWindowIds(),
      devices: () => readDeviceRegistrations(persistence.connection),
      approvedByPerson: deps.personDevices.isPersonDevice,
      hasFullAccess: (deviceId) =>
        readDeviceAccessLevel(persistence.connection, deviceId) === "full",
    });
    const rememberedBrowserOrigins = () =>
      (persistence.readShellSettings()?.settings ?? defaultShellSettings())
        .rememberedBrowserOrigins;
    const rememberedProfileSites = () =>
      (persistence.readShellSettings()?.settings ?? defaultShellSettings())
        .rememberedBrowserProfileSites;
    const { rememberBrowserOrigin, rememberBrowserProfileSite, rememberBrowserTransfer } =
      createBrowserRememberCallbacks({ persistence, shellService, hostPersonScopes });
    const browserToolApprovalService = new BrowserToolApprovalService({
      uuid: randomUUID,
      now: processAuthorityTime,
      authorityIsCurrent: (threadId, authority, windowId) => {
        const decodedThreadId = decodeBrowserThreadId(threadId);
        const current = browserAuthority.resolve(decodedThreadId, authority.mode);
        return (
          current !== undefined &&
          sameToolActionAuthority(current, authority) &&
          browserAuthority.canAccessWindow(windowId, decodedThreadId, authority.mode)
        );
      },
      rememberOrigin: (origin, windowId, profile, actor) =>
        profile === undefined
          ? rememberBrowserOrigin(windowId, origin, actor)
          : rememberBrowserProfileSite(windowId, origin, profile, actor),
      // A remembered Private origin never covers a profile page, and a pair for
      // one profile never covers another, so each branch reads only its own set.
      isOriginRemembered: (origin, profile) =>
        profile === undefined
          ? rememberedBrowserOrigins().includes(origin)
          : isBrowserProfileSiteRemembered(rememberedProfileSites(), origin, profile),
      rememberTransfer: (transfer, windowId, actor) =>
        rememberBrowserTransfer(windowId, transfer, actor),
      isTransferRemembered: (transfer) =>
        browserTransferRemembered(
          (persistence.readShellSettings()?.settings ?? defaultShellSettings())
            .rememberedBrowserTransfers,
          transfer,
        ),
      isHostScope: isRoutineHostScope,
      isLocalWindow: hostPersonScopes.actsAsHostPerson,
      isRestrictedDevice: (windowId) =>
        isRestrictedBrowserDevice({
          hostPersonScopes,
          isRestrictedDeviceScope,
          isRoutineHostScope,
          windowId,
        }),
      extensionsEnabledIn: (profile) => extensionFoldersFor(profile).length,
      profileLabel: async (profile) => {
        if (profile.kind !== "account") return undefined;
        const rows = await browserRuntime.profiles?.list(false);
        return rows?.find(
          (entry) =>
            entry.profile.kind === "account" &&
            String(entry.profile.profileId) === String(profile.profileId),
        )?.label;
      },
      onChanged: () => machineChangeFeed.publish(["tool-approvals"]),
      onAsked: onWaitingAsk,
    });
    onWindowRevoked((windowId) => browserToolApprovalService.revokeWindow(windowId));
    onThreadArchived((threadId) => browserToolApprovalService.withdrawThread(threadId));
    const headlessBrowserRuntime = createPlaywrightBrowserRuntime(persistence.dataDirectory, {
      receiptDirectory: join(providerDataDirectory, "browser", "runtime-receipts"),
    });
    // The extensions enabled in a profile, read from the journal when a page opens
    // there. The service is built after the runtime, so the runtime reads it late.
    let extensionFoldersFor: BrowserExtensionService["enabledFolders"] = () => [];
    const desktopBrowserRuntime = createDesktopBrowserRuntimeFromEnvironment(process.env, {
      extensionsFor: (profile) => extensionFoldersFor(profile),
    });
    const browserRuntime: BrowserRuntimePort =
      options.browserRuntime ??
      (desktopBrowserRuntime === undefined
        ? headlessBrowserRuntime
        : new RoutingBrowserRuntime({
            native: desktopBrowserRuntime,
            headless: headlessBrowserRuntime,
          }));
    const persistentOwnerEnabled = () =>
      (persistence.readShellSettings()?.settings ?? defaultShellSettings()).persistentBrowserOwner;
    let persistentSessionPermissions: BrowserSessionGrants | undefined;
    let ownerConfiguration = Promise.resolve();
    const configurePersistentOwner = () => {
      ownerConfiguration = ownerConfiguration
        .then(async () => {
          const state = await browserRuntime.persistentOwner?.configure(persistentOwnerEnabled());
          if (state?.status === "ready" || !persistentOwnerEnabled())
            persistentSessionPermissions?.invalidateExecutionOwners(
              state?.status === "ready" ? state.ownerId : undefined,
            );
        })
        .catch(() => undefined);
      return ownerConfiguration;
    };
    yield* Effect.promise(configurePersistentOwner);
    const unsubscribePersistentOwner = persistence.journal.subscribeCommitted((append) => {
      if (append.events.some((event) => event.eventName === "shell.settings-replaced"))
        void configurePersistentOwner();
    });
    yield* Effect.addFinalizer(() => Effect.sync(unsubscribePersistentOwner));
    const childSessionTarget = (run: AgentRun): CurrentBrowserSessionTarget | undefined =>
      currentManagedChildBrowserTarget(run, {
        canReview: (candidate) => agentRunInteractions.canReviewSession(candidate),
        resolveParent: (threadId, mode) => browserAuthority.resolve(threadId, mode),
        supportsTools: (providerInstanceId, modelId, level) =>
          browserToolTransport(
            providerRuntimeRegistry.observedState(providerInstanceId),
            String(modelId),
            level,
          ) === true,
      });
    const routineSessionTarget = (
      routineId: AutomationId,
      turnLevel?: AppToolThreadLevel,
    ): CurrentBrowserSessionTarget | undefined => {
      const definition = persistence.automationProjection.getThreadDefinition(routineId);
      if (definition === undefined) return undefined;
      const provider = persistence.readProviderInstance(
        definition.executionProfile.providerInstanceId,
      );
      const observed = providerRuntimeRegistry.observedState(
        definition.executionProfile.providerInstanceId,
      );
      const profile = readAutomationProfile(
        (id) => persistence.readAgentProfile(id),
        definition.executionProfile.profileId,
      );
      const binding = definition.binding;
      const checkout =
        binding.kind === THREAD_ROUTE.checkout
          ? persistence.readCodeCheckout(binding.checkoutId)
          : undefined;
      if (
        binding.kind === THREAD_ROUTE.checkout &&
        (checkout?.availability !== "available" ||
          String(checkout.repositoryId) !== String(binding.repositoryId))
      )
        return undefined;
      return currentRoutineBrowserTarget({
        definition,
        project: persistence.readProject(definition.projectId),
        toolHostId: deriveToolHostId(persistence.dataDirectory),
        providerEligible:
          provider?.enabled === true &&
          browserToolTransport(
            observed,
            String(definition.executionProfile.modelId),
            routineBrowserToolLevel(definition, turnLevel),
          ) === true,
        executionProfileCurrent:
          profile !== undefined &&
          isToolAllowedByAllowlist(profile.toolConstraints, "octant_browser") &&
          profile.version === definition.executionProfile.profileVersion &&
          profile.defaultExecutionPolicy === definition.executionProfile.executionPolicy,
      });
    };
    const transferRecipient = (routineId: AutomationId) => {
      const recipient = routineSessionTarget(routineId);
      if (recipient === undefined) return undefined;
      const projectId = recipient.target.authority.projectId;
      const project = projectId === undefined ? undefined : persistence.readProject(projectId);
      if (project === undefined || project.type === THREAD_ROUTE.text) return undefined;
      return {
        recipient,
        folders: approvedWorkingFolderChoices(project),
        rootFor: (folderId: Parameters<typeof approvedWorkingFolderRoot>[1]) =>
          approvedWorkingFolderRoot(project, folderId),
      };
    };
    const personHoldsProject = createPersonProjectReach<ProjectId, FolderBoundRoute>({
      windowHoldsProject: (scopeId, projectId, mode) =>
        windowHoldsProject(scopeId, projectId, mode),
      isPersonPairedDevice: (scopeId) => hostPersonScopes.deviceActor(scopeId) !== undefined,
      isActiveProject: (projectId, mode) => {
        const project = persistence.readProject(projectId);
        return project !== undefined && project.type === mode && project.lifecycle === "active";
      },
    });
    // Upload and download permissions live only in this process, so their
    // review windows and their minutes run on the authority clock.
    const browserUploadPermissions = new BrowserUploadPermissions({
      now: processAuthorityTime,
      uuid: randomUUID,
      isLocalWindow: hostPersonScopes.actsAsHostPerson,
      canReview: (windowId, target) =>
        target.authority.mode !== THREAD_ROUTE.text &&
        personHoldsProject(windowId, target.authority.projectId, target.authority.mode),
      current: transferRecipient,
      targets: () =>
        persistence.automationProjection.listDefinitions().flatMap((definition) => {
          const row = transferRecipient(definition.id);
          return row === undefined ? [] : [row];
        }),
      record: browserUploadPermissionJournal({
        journal: persistence.journal,
        connection: persistence.connection,
        uuid: randomUUID,
        now: Date.now,
        personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
        deviceActor: hostPersonScopes.deviceActor,
      }),
    });
    yield* Effect.addFinalizer(() => Effect.sync(() => browserUploadPermissions.close()));
    const browserDownloadPermissions = new BrowserDownloadPermissions({
      now: processAuthorityTime,
      uuid: randomUUID,
      isLocalWindow: hostPersonScopes.actsAsHostPerson,
      canReview: (windowId, target) =>
        target.authority.mode !== THREAD_ROUTE.text &&
        personHoldsProject(windowId, target.authority.projectId, target.authority.mode),
      current: transferRecipient,
      targets: () =>
        persistence.automationProjection.listDefinitions().flatMap((definition) => {
          const row = transferRecipient(definition.id);
          return row === undefined ? [] : [row];
        }),
      record: browserDownloadPermissionJournal({
        journal: persistence.journal,
        connection: persistence.connection,
        uuid: randomUUID,
        now: Date.now,
        personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
        deviceActor: hostPersonScopes.deviceActor,
      }),
    });
    yield* Effect.addFinalizer(() => Effect.sync(() => browserDownloadPermissions.close()));
    let terminalSessionSource:
      | {
          readonly current: (
            grantId: TerminalBrowserGrantId,
          ) => CurrentBrowserSessionTarget | undefined;
          readonly targets: () => ReadonlyArray<CurrentBrowserSessionTarget>;
        }
      | undefined;
    const currentSessionTarget = (
      grantee: BrowserSessionGrantee,
    ): CurrentBrowserSessionTarget | undefined => {
      if (grantee.kind === "routine") return routineSessionTarget(grantee.routineId);
      if (grantee.kind === "terminal") return terminalSessionSource?.current(grantee.grantId);
      if (grantee.kind !== "child") return undefined;
      const run = persistence.agentRunProjection.getById(grantee.runId);
      return run === undefined ? undefined : childSessionTarget(run);
    };
    let delegatedChildren: BrowserDelegatedChildren | undefined;
    const browserSessionGrants = new BrowserSessionGrants({
      persistentOwnerStatus: async () => {
        await ownerConfiguration;
        if (!persistentOwnerEnabled()) return { status: "disabled" };
        const current = (await browserRuntime.persistentOwner?.status()) ?? {
          status: "unavailable",
        };
        if (current.status === "disabled") {
          await configurePersistentOwner();
          return (await browserRuntime.persistentOwner?.status()) ?? { status: "unavailable" };
        }
        return current;
      },
      now: processAuthorityTime,
      uuid: randomUUID,
      isLocalWindow: hostPersonScopes.actsAsHostPerson,
      localWindows: () => windowAuthorityStore.listWindowIds(),
      canReview: (windowId, target) => {
        if (target.grantee.kind === "routine" || target.grantee.kind === "terminal")
          return (
            target.authority.mode !== THREAD_ROUTE.text &&
            personHoldsProject(windowId, target.authority.projectId, target.authority.mode)
          );
        if (target.grantee.kind !== "child") return false;
        const run = persistence.agentRunProjection.getById(target.grantee.runId);
        if (run === undefined) return false;
        const parentThreadId = decodeBrowserThreadId(String(run.parentThreadId));
        if (browserAuthority.canAccessWindow(windowId, parentThreadId, target.authority.mode))
          return true;
        // A device the person paired has no workspace for the window check to
        // read; it reviews a child's page where the parent thread's Project
        // is one it reaches.
        const projectId = browserAuthority.resolve(
          parentThreadId,
          target.authority.mode,
        )?.projectId;
        return (
          target.authority.mode !== THREAD_ROUTE.text &&
          projectId !== undefined &&
          projectId !== null &&
          hostPersonScopes.deviceActor(windowId) !== undefined &&
          personHoldsProject(windowId, projectId, target.authority.mode)
        );
      },
      targets: () => [
        ...(terminalSessionSource?.targets() ?? []),
        ...persistence.automationProjection.listDefinitions().flatMap((definition) => {
          const row = routineSessionTarget(definition.id);
          return row === undefined ? [] : [row];
        }),
        ...persistence.agentRunProjection
          .listCenterCandidates({ status: "all", mode: "all" })
          .flatMap(({ run }) => {
            const target = childSessionTarget(run);
            return target === undefined ? [] : [target];
          }),
      ],
      current: currentSessionTarget,
      profileLabel: (profile) => browserProfileService.labelOfStoredProfile(profile),
      record: browserSessionGrantJournal({
        journal: persistence.journal,
        connection: persistence.connection,
        uuid: randomUUID,
        now: Date.now,
        personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
        deviceActor: hostPersonScopes.deviceActor,
      }),
      held: heldBrowserSessionGrants(persistence.journal),
      onRevoked: (grantId) => {
        void delegatedChildren?.revoke(grantId);
        machineChangeFeed.publish(["tool-approvals"]);
      },
    });
    const browserWaitLimitMs = () =>
      (persistence.readShellSettings()?.settings ?? defaultShellSettings())
        .browserWaitLimitMinutes * 60_000;
    const pageToolsEnabled = () => {
      try {
        return persistence.readShellSettings()?.settings.browserPageToolsEnabled === true;
      } catch {
        // An unreadable choice cannot opt the host in or disable ordinary browsing.
        return false;
      }
    };
    delegatedChildren = new BrowserDelegatedChildren({
      dataDirectory: persistence.dataDirectory,
      pageToolsEnabled,
      persistentOwnerEnabled,
      runtime: browserRuntime,
      grants: browserSessionGrants,
      recordExternalContentIngestion: (input) => externalContentIngestionStore.record(input),
      agentDownloadsEnabled: () =>
        (persistence.readShellSettings()?.settings ?? defaultShellSettings()).agentBrowserDownloads,
      waitLimitMs: browserWaitLimitMs,
      strict: ({ threadId, projectId }) => {
        if (
          threadId !== undefined &&
          (persistence.readThreadWithCheckout(threadId as ThreadId) !== undefined ||
            folderThreadProjection.read(threadId as ThreadId) !== undefined)
        ) {
          return resolveThreadStrict(threadId);
        }
        return projectId === undefined ? true : resolveProjectStrict(String(projectId));
      },
      downloads: createBrowserDownloadJournal({
        journal: persistence.journal,
        connection: persistence.connection,
        uuid: randomUUID,
        clock: () => new Date().toISOString(),
      }),
      uuid: randomUUID,
      now: Date.now,
    });
    persistentSessionPermissions = browserSessionGrants;
    const browserDelegatedChildren = delegatedChildren;
    const requestProfileSignIn =
      (threadId: BrowserThreadId, mode: ThreadRoute, projectId: ProjectId | undefined) =>
      async (origin: string, profile: StoredBrowserProfile, signal?: AbortSignal) => {
        if (mode === THREAD_ROUTE.text) return "denied" as const;
        const authority = browserAuthority.resolve(threadId, mode);
        if (authority === undefined || projectId === undefined || authority.projectId !== projectId)
          return "denied" as const;
        return browserToolApprovalService.request({
          windowId: ROUTINE_HOST_SCOPE_ID,
          threadId: String(threadId),
          authority,
          origin,
          profile,
          signIn: {
            reason:
              "Background work is waiting. Open this site in a separate Browser page on the execution computer and choose the profile shown here.",
          },
          ...(signal === undefined ? {} : { signal }),
        });
      };
    const bindTerminalBrowserSessions = (source: NonNullable<typeof terminalSessionSource>) => {
      terminalSessionSource = source;
      return () => {
        if (terminalSessionSource === source) terminalSessionSource = undefined;
        browserSessionGrants.revalidate();
        browserUploadPermissions.revalidate();
        browserDownloadPermissions.revalidate();
        void browserDelegatedChildren.settle();
      };
    };
    const terminalBrowserTools = (input: {
      readonly grantId: TerminalBrowserGrantId;
      readonly threadId: BrowserThreadId;
      readonly executionPolicy: ProviderExecutionPolicy;
    }) => {
      const initial = terminalSessionSource?.current(input.grantId);
      if (initial === undefined) return undefined;
      return browserDelegatedChildren.tools({
        target: initial.target,
        executionId: String(input.grantId),
        contentThreadId: input.threadId,
        executionPolicy: input.executionPolicy,
        current: () => {
          const row = terminalSessionSource?.current(input.grantId);
          return row?.revision === initial.revision ? row.target : undefined;
        },
      });
    };
    const routineBrowserTools = (input: {
      readonly routineRun: AutomationRunReference;
      readonly threadId: BrowserThreadId;
      readonly currentAuthority: () => ToolActionAuthority | undefined;
      readonly currentModelId: () => string | undefined;
      /** The level the routine's running turn holds. */
      readonly turnLevel: AppToolThreadLevel;
      readonly inPlan: () => boolean;
    }) => {
      const initial = routineSessionTarget(input.routineRun.automationId, input.turnLevel);
      if (initial === undefined) return undefined;
      const current = () => {
        const definition = persistence.automationProjection.getThreadDefinition(
          input.routineRun.automationId,
        );
        const target = routineSessionTarget(input.routineRun.automationId, input.turnLevel);
        if (String(input.currentModelId()) !== String(target?.target.modelId)) return undefined;
        return routineBrowserExecutionIsCurrent({
          run: persistence.automationProjection.getThreadRun(input.routineRun.runId),
          definition,
          target,
          threadId: input.threadId,
          authority: input.currentAuthority(),
          codeExecution:
            definition?.mode === THREAD_ROUTE.checkout
              ? (() => {
                  const thread = persistence.readThreadWithCheckout(
                    decodeThreadId(String(input.threadId)),
                  );
                  return {
                    thread,
                    checkout:
                      thread === undefined
                        ? undefined
                        : persistence.readCodeCheckout(thread.checkoutId),
                  };
                })()
              : undefined,
        })
          ? target?.target
          : undefined;
      };
      return browserDelegatedChildren.tools({
        target: initial.target,
        requestSignIn: requestProfileSignIn(
          input.threadId,
          initial.target.authority.mode,
          initial.target.authority.projectId,
        ),
        executionAuthority: () => (current() === undefined ? undefined : input.currentAuthority()),
        uploadPermissions: browserUploadPermissions,
        downloadPermissions: browserDownloadPermissions,
        executionId: String(input.routineRun.runId),
        contentThreadId: input.threadId,
        inPlan: input.inPlan,
        executionPolicy:
          input.turnLevel.executionPolicy === "plan"
            ? "plan"
            : (persistence.automationProjection.getThreadDefinition(input.routineRun.automationId)
                ?.executionProfile.executionPolicy ?? "plan"),
        current,
      });
    };
    contributeChildTools(({ run, authority }) => {
      const target = childSessionTarget(run)?.target;
      if (target === undefined || !authority.tools) return undefined;
      return browserDelegatedChildren.tools({
        target,
        requestSignIn: requestProfileSignIn(
          decodeBrowserThreadId(String(run.parentThreadId)),
          target.authority.mode,
          target.authority.projectId,
        ),
        strictThreadId: String(run.parentThreadId),
        executionPolicy: authority.executionPolicy,
        current: () =>
          agentRunInteractions.isCurrent(run)
            ? currentSessionTarget({ kind: "child", runId: decodeAgentRunId(String(run.id)) })
                ?.target
            : undefined,
      });
    });
    const unsubscribeSessionAuthority = persistence.journal.subscribeCommitted((append) => {
      if (
        !append.events.some((event) =>
          [
            "terminal-browser-grant",
            "automation-definition",
            "automation-run",
            "project",
            "provider-instance",
            "agent-profile",
            "thread.checkout",
            "thread.folder",
          ].includes(event.aggregateType),
        )
      )
        return;
      const settle = () => {
        browserSessionGrants.revalidate();
        browserUploadPermissions.revalidate();
        browserDownloadPermissions.revalidate();
        void browserDelegatedChildren.settle();
      };
      // SQLite-backed task authority is current at commit. Inspect it now so
      // changing a model away and back cannot preserve the earlier permission.
      settle();
      // Automation/Work in-memory projections apply after the journal append.
      queueMicrotask(settle);
    });
    yield* Effect.addFinalizer(() => Effect.sync(unsubscribeSessionAuthority));
    onWindowRevoked((windowId) => {
      browserSessionGrants.revokeWindow(windowId);
      browserUploadPermissions.revokeWindow(windowId);
      browserDownloadPermissions.revokeWindow(windowId);
      void browserDelegatedChildren.closeWindow(windowId);
    });
    yield* Effect.promise(() => browserRuntime.reconcile?.() ?? Promise.resolve());
    // A file an earlier run held for an agent has no page and no question left.
    yield* Effect.promise(() =>
      prepareBrowserDownloadHoldRoot("headless", persistence.dataDirectory).then(
        () => undefined,
        (error: unknown) => {
          console.warn(
            `Octant could not clear the Browser's held downloads: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        },
      ),
    );
    // A person's own browser for a folder or checkout Project, with no thread. It
    // shares the runtime, so shutdown closes its pages too, but it lives apart
    // from the thread-owned automation service so no agent tool can reach it.
    const windowHoldsProject = (
      windowId: WindowId,
      projectId: ProjectId,
      mode: FolderBoundRoute,
    ): boolean => {
      const workspace = readWindowReach(windowId);
      const context = workspace?.contextByMode[mode];
      return (
        workspace !== undefined &&
        context !== undefined &&
        context.mode === mode &&
        String(context.host) === String(LOCAL_HOST_ID) &&
        windowAdmitsProject(workspace, mode, projectId)
      );
    };
    const liveProjectBrowsers = new ProjectBrowserService({
      runtime: browserRuntime,
      readProject: persistence.readProject,
      // A device the host's own person paired has no workspace here and
      // reaches every active Project, as it does when it opens a thread there.
      canAccessProject: personHoldsProject,
      isModeEnabled: (mode) =>
        enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
          mode,
        ),
      uuid: randomUUID,
      now: Date.now,
    });
    const projectBrowserService = liveProjectBrowsers;
    onWindowRevoked((windowId) => void projectBrowserService.revokeWindow(windowId));
    // Every change that can take a page away from its window: the Project's
    // lifecycle or binding, the window moving to another Project, or its mode
    // being turned off.
    const unsubscribeProjectBrowserAuthority = persistence.journal.subscribeCommitted((append) => {
      if (
        append.events.some(
          (event) =>
            event.eventName === "project.lifecycle-changed@1" ||
            event.eventName === "project.binding-relinked@1" ||
            event.eventName === "workspace.layout-replaced" ||
            event.eventName === "shell.settings-replaced" ||
            // A revoked or expired device's pages close with its authority.
            event.eventName === REMOTE_ACCESS_EVENT_NAMES.deviceRevoked ||
            event.eventName === REMOTE_ACCESS_EVENT_NAMES.deviceCredentialExpired,
        )
      ) {
        void liveProjectBrowsers.settle();
      }
    });
    yield* Effect.addFinalizer(() => Effect.sync(unsubscribeProjectBrowserAuthority));
    // The pages the person had open when the last run ended, settled before any
    // command is served: a page whose thread can no longer open a Browser is
    // ended, and the newest page of each other thread stays offered.
    const pageSessions = new BrowserPageSessions({
      journal: persistence.journal,
      connection: persistence.connection,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    // Only an archived or deleted thread ends its page for good. A thread whose
    // mode is off or whose Project is archived keeps the record, unseen, until
    // it can open a Browser again.
    const offeredPageIds = pageSessions.settleAtStart((page) => {
      const thread =
        page.mode === THREAD_ROUTE.folder
          ? folderThreadProjection.read(decodeThreadId(page.threadId))
          : persistence.readThreadWithCheckout(decodeThreadId(page.threadId));
      return thread === undefined || thread.lifecycle !== "active";
    });
    onThreadArchived((threadId) => {
      for (const page of pageSessions.openOfThread(threadId)) {
        pageSessions.ended(page.pageId, threadId, "thread-ended");
      }
    });
    const browserAutomationService = new BrowserAutomationService({
      dataDirectory: persistence.dataDirectory,
      pageToolsEnabled,
      pageSessions,
      runtime: browserRuntime,
      pageScriptPolicy: (windowId, threadId, mode) => {
        if (
          mode === THREAD_ROUTE.text ||
          isRoutineHostScope(windowId) ||
          !windowAuthorityStore.listWindowIds().some((id) => String(id) === String(windowId))
        )
          return undefined;
        if (mode === THREAD_ROUTE.folder) {
          // Below Full access the tool asks the one-use permission before it
          // dispatches; the service admits that only with its live answer.
          const work = folderThreadProjection.read(decodeThreadId(String(threadId)));
          return work?.lifecycle === "active"
            ? folderAccessOf(work.access).executionPolicy
            : undefined;
        }
        const thread = persistence.readThreadWithCheckout(decodeThreadId(String(threadId)));
        return thread?.lifecycle === "active"
          ? codeSessionAuthority.effectiveThread(windowId, thread).executionPolicy
          : undefined;
      },
      authority: browserAuthority,
      captures: browserCaptures,
      toolCallAuthority: createBrowserToolCallAuthorityService(
        browserAuthority,
        () => new Date().toISOString(),
        (threadId) => readThreadExternalContentTaint(persistence.connection, threadId),
        (threadId) => {
          const thread = persistence.readThreadWithCheckout(threadId as never);
          if (thread === undefined) return undefined;
          return {
            ...(thread.toolConstraints === undefined
              ? {}
              : { toolConstraints: thread.toolConstraints }),
            ...(thread.profileDisplayName === undefined
              ? {}
              : { profileDisplayName: thread.profileDisplayName }),
          };
        },
      ),
      recordExternalContentIngestion: (input) => externalContentIngestionStore.record(input),
      isUnattendedScope: (windowId, threadId) => {
        if (!isRoutineHostScope(windowId)) return false;
        if (threadId === undefined) return true;
        const key = String(threadId);
        if (deps.hasUnattendedHostTurn?.(key) === true) return true;
        try {
          const thread = persistence.readThreadWithCheckout(decodeThreadId(key));
          return thread === undefined || !isCoordinatorHostTurn(windowId, thread);
        } catch {
          return true;
        }
      },
      // The person's "Let agents download files" switch, read each time: it
      // lives in shell settings, which only a local window writes.
      agentDownloadsEnabled: () =>
        (persistence.readShellSettings()?.settings ?? defaultShellSettings()).agentBrowserDownloads,
      transferLimits: () =>
        browserTransferLimits(persistence.readShellSettings()?.settings ?? defaultShellSettings()),
      waitLimitMs: browserWaitLimitMs,
      strict: resolveThreadStrict,
      recordingFrameRate: () =>
        (persistence.readShellSettings()?.settings ?? defaultShellSettings())
          .browserRecordingFrameRate,
      recordingSizeLimitMegabytes: () =>
        (persistence.readShellSettings()?.settings ?? defaultShellSettings())
          .browserRecordingSizeLimitMegabytes,
      downloads: createBrowserDownloadJournal({
        journal: persistence.journal,
        connection: persistence.connection,
        uuid: randomUUID,
        clock: () => new Date().toISOString(),
      }),
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      now: Date.now,
    });
    onWindowRevoked(
      (windowId, revocation) =>
        void browserAutomationService.revokeWindow(
          windowId,
          // The desktop's revoke route is the local person's own request.
          revocation === undefined
            ? undefined
            : {
                appQuitting: revocation.appQuitting,
                actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
              },
        ),
    );
    const browserPageOffers = new BrowserPageOffers({
      sessions: pageSessions,
      offeredAtStart: offeredPageIds,
      canOpenBrowser: (windowId, threadId, mode) =>
        browserAuthority.canAccessWindow(windowId, threadId, mode),
      hasOpenPage: (threadId) => browserAutomationService.hasOpenPage(threadId),
      profileState: (profile) => browserAutomationService.profileState(profile),
    });
    onWindowRevoked((windowId) => browserPageOffers.releaseWindow(windowId));
    const credentialMetadataBroker =
      options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
        ? undefined
        : makeSecretStoreBrokerClient({
            url: options.credentialBrokerUrl,
            token: options.credentialBrokerToken,
          });
    const credentialUseJournal = secretStoresJournal({
      journal: persistence.journal,
      connection: persistence.connection,
      uuid: randomUUID,
      now: () => new Date().toISOString(),
    });
    // The native page answers to the window that owns it, also when the
    // device holding its paired lease asks under its own scope.
    const credentialFillOwner = (windowId: WindowId, target: BrowserCredentialTarget) =>
      browserAutomationService.credentialFillOwner(target.contextId, windowId) ?? {
        windowId,
        threadId: target.threadId,
      };
    const browserCredentialUseService = createBrowserCredentialUseService({
      fill: {
        owner: credentialFillOwner,
        prepare: async (windowId, target) =>
          (await browserRuntime.prepareCredentialFill?.(
            target.contextId,
            credentialFillOwner(windowId, target),
            target.topOrigin,
          )) ?? { status: "refused", reason: "unavailable" },
        hold: (windowId, target, planId) =>
          browserAutomationService.holdCredentialFill(windowId, target, planId),
        host: async (command) =>
          (await credentialMetadataBroker?.browserFill?.(command)) ?? {
            status: "refused",
            reason: "unavailable",
          },
        cancel: async (windowId, target, planId) =>
          browserRuntime.cancelCredentialFill?.(
            target.contextId,
            credentialFillOwner(windowId, target),
            planId,
          ),
        submit: async (windowId, target, planId, expiresAt) =>
          (await browserRuntime.submitCredentialFill?.(
            target.contextId,
            credentialFillOwner(windowId, target),
            planId,
            expiresAt,
          )) ?? { status: "failed", effect: "none" },
      },
      currentTarget: (windowId, command, held) =>
        browserAutomationService.credentialUseTarget(windowId, command, held),
      metadata: async (item) =>
        (await credentialMetadataBroker?.browserMetadata?.(item)) ?? { status: "unavailable" },
      candidates: async (origin) =>
        (await credentialMetadataBroker?.browserCandidates?.(origin)) ?? { status: "unavailable" },
      record: (record, actor) => credentialUseJournal.record(record, actor),
      now: processAuthorityTime,
      uuid: randomUUID,
      strict: (threadId) => resolveThreadStrict(String(threadId)),
    });
    const browserExtensionService = new BrowserExtensionService({
      dataDirectory: persistence.dataDirectory,
      journal: persistence.journal,
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      receipts: localPluginImportReceipts,
      runtime: browserRuntime,
      // Another browser's extensions are listed and copied only on the person's pick.
      importHome: homedir(),
      readProject: persistence.readProject,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      now: Date.now,
    });
    extensionFoldersFor = (profile) => browserExtensionService.enabledFolders(profile);
    // The profiles the desktop app stores, listed and cleared by the person.
    // Clearing closes the server's own records of the profile's pages first, then
    // asks the desktop app to remove the store.
    const browserProfileService = new BrowserProfileService({
      runtime: browserRuntime,
      readProject: persistence.readProject,
      journal: persistence.journal,
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      closePages: async (profile) => {
        browserSessionGrants.invalidateProfile(profile);
        browserUploadPermissions.invalidateProfile(profile);
        browserDownloadPermissions.invalidateProfile(profile);
        if (!browserCredentialUseService.invalidateProfile(profile))
          throw new Error("Profile login permission revocations could not be recorded.");
        await Promise.all([
          liveProjectBrowsers.closeProfile(profile),
          browserAutomationService.closeProfile(profile),
        ]);
      },
      // Another browser's cookies are read only on the person's pick, through
      // the platform's own Keychain prompt, and only on a Mac.
      cookieReader: createBrowserCookieReader({
        home: homedir(),
        readKeychainPassword: readKeychainPasswordWithSecurityTool,
        now: Date.now,
      }),
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    // The Project's saved Browser flows and the recorder of each page's run.
    // Both live as long as the host, because a turn's tool set is rebuilt each
    // turn and the run it recorded must outlive it.
    const browserFlowService = new BrowserFlowService({
      journal: persistence.journal,
      connection: persistence.connection,
      readProject: persistence.readProject,
      personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    const browserFlows: BrowserFlowToolPort = {
      service: browserFlowService,
      recorder: new BrowserFlowRecorder(),
      caller: (windowId) =>
        browserToolApprovalService.isRestrictedDevice(windowId)
          ? "paired-device"
          : browserToolApprovalService.isUnattendedScope(windowId)
            ? "unattended"
            : "person",
    };
    // Notes the user points at the running product. The service owns the
    // authority check and resolves the element itself; the crop lives in the
    // same purgeable evidence store the rest of Code's bulk content uses, and
    // the journal keeps only the reference.
    const resolveFeedbackThread = createProductFeedbackThreadScope({
      readThreadWithCheckout: persistence.readThreadWithCheckout,
      readThreadWithFolderGrant: (threadId) => folderThreadProjection.read(threadId),
      readProject: persistence.readProject,
      canUseWindow: (windowId) =>
        windowAuthorityStore.listWindowIds().includes(windowId) &&
        !browserToolApprovalService.isPairedDevice(windowId) &&
        !isRoutineHostScope(windowId),
      windowHoldsProject,
    });
    const productFeedbackService = new ProductFeedbackService({
      journal: persistence.journal,
      browser: {
        describePoint: async (input) =>
          (await browserAutomationService?.describePoint({
            windowId: input.windowId,
            threadId: decodeBrowserThreadId(input.threadId),
            contextId: decodeBrowserContextId(input.contextId),
            point: input.point,
            ...(input.selectionId === undefined ? {} : { selectionId: input.selectionId }),
            ...(input.expectedObservationRevision === undefined
              ? {}
              : { expectedObservationRevision: input.expectedObservationRevision }),
            ...feedbackPointRead({
              withMarkup: input.withMarkup === true,
              // Only a pick asks; a note keeps the sign-in check whatever the level.
              strict: input.withMarkup !== true || resolveThreadStrict(input.threadId),
              settings: persistence.readShellSettings()?.settings ?? defaultShellSettings(),
            }),
            ...(input.current === undefined ? {} : { current: input.current }),
            ...(input.signal === undefined ? {} : { signal: input.signal }),
          })) ?? { status: "unavailable" },
      },
      crops: {
        put: (dataUrl) => {
          const reference = codeEvidence.put(dataUrl);
          return {
            contentId: String(reference.contentId),
            digest: reference.digest,
            byteLength: reference.byteLength,
          };
        },
        read: (crop) => {
          try {
            return codeEvidence.read(
              decodeCodeEvidenceReference({
                contentId: crop.contentId,
                digest: crop.digest,
                byteLength: crop.byteLength,
              }),
            );
          } catch {
            return undefined;
          }
        },
      },
      readNote: (noteId) => persistence.readProductFeedbackNote(noteId),
      readNotes: (threadId) => persistence.readProductFeedbackNotes(threadId),
      canAccessThread: async (windowId, threadId) =>
        resolveFeedbackThread(windowId, threadId) !== undefined,
      resolveThread: async (windowId, threadId) => resolveFeedbackThread(windowId, threadId),
      transaction: (body) => {
        try {
          return persistence.journal.transaction(body);
        } catch (error) {
          codeEvidence.reconcileCapacity();
          throw error;
        }
      },
      recordExternalContentIngestion: (input) => externalContentIngestionStore.record(input),
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    onWindowRevoked((windowId) => productFeedbackService.revokeWindow(windowId));
    const unsubscribeFeedbackAuthority = persistence.journal.subscribeCommitted((append) => {
      if (
        append.events.some((event) =>
          /^(?:code\.thread-|work\.thread-|project\.|workspace\.)/.test(event.eventName),
        )
      )
        productFeedbackService.revalidatePreviews();
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        unsubscribeFeedbackAuthority();
        productFeedbackService.close();
      }),
    );
    const productFeedbackRoutes = createProductFeedbackRouteHandler({
      feedback: productFeedbackService,
      windowAuthorityStore,
    });
    const nativeBrowserPresentationRoutes = createNativeBrowserPresentationRoutes({
      store: windowAuthorityStore,
      runtime: browserRuntime,
      owns: (windowId, request) =>
        browserAutomationService.ownsHumanPresentation(
          windowId,
          request.contextId,
          request.threadId,
        ) ||
        projectBrowserService.ownsHumanPresentation(windowId, request.contextId, request.threadId),
      now: Date.now,
    });
    const pairedBrowserControlService = new PairedBrowserControlService({
      host: browserAutomationService.pairedBrowserHost(),
      now: Date.now,
      timestamp: () => new Date().toISOString(),
      uuid: randomUUID,
      journal: createPairedBrowserJournal({
        journal: persistence.journal,
        connection: persistence.connection,
        uuid: randomUUID,
        clock: () => new Date().toISOString(),
      }),
      onReclaim: (listener) => browserAutomationService.onPairedLeaseReclaimed(listener),
      onPageEnded: (listener) => browserAutomationService.onPairedLeasePageEnded(listener),
      onSignInSettled: (listener) => browserAutomationService.onPairedLeaseSignInSettled(listener),
      onAuthorityChange: (listener) => persistence.journal.subscribeCommitted(listener),
    });
    yield* Effect.addFinalizer(() => Effect.promise(() => pairedBrowserControlService.close()));
    const resolvePairedDeviceName = (deviceId: string): string | undefined =>
      readDeviceRegistration(persistence.connection, deviceId)?.deviceLabel;
    return {
      pairedBrowserControlService,
      resolvePairedDeviceName,
      nativeBrowserPresentationRoutes,
      browserSessionGrants,
      browserUploadPermissions,
      browserDownloadPermissions,
      routineBrowserTools,
      bindTerminalBrowserSessions,
      terminalBrowserTools,
      browserDelegatedChildren,
      browserAutomationService,
      browserPageOffers,
      browserCredentialUseService,
      browserExtensionService,
      browserFlowService,
      browserFlows,
      browserProfileService,
      browserToolApprovalService,
      liveProjectBrowsers,
      productFeedbackRoutes,
      productFeedbackService,
      resolveFeedbackThread,
      projectBrowserService,
      windowHoldsProject,
    };
  });
}

/**
 * Whether a Browser approval's answerer is held to one answer instead of the
 * person's remembered one: a hub-introduced, below-Full or unproved device, or
 * any scope that is neither a person's window or Full device nor the host.
 */
export function isRestrictedBrowserDevice(input: {
  readonly hostPersonScopes: ReturnType<typeof createHostPersonScopes>;
  readonly isRestrictedDeviceScope: (windowId: WindowId) => boolean;
  readonly isRoutineHostScope: (windowId: WindowId) => boolean;
  readonly windowId: WindowId;
}): boolean {
  return (
    input.isRestrictedDeviceScope(input.windowId) ||
    (!input.hostPersonScopes.actsAsHostPerson(input.windowId) &&
      !input.isRoutineHostScope(input.windowId))
  );
}

export type BrowserWiring = Effect.Success<ReturnType<typeof wireBrowser>>;

/**
 * Host-owned persistence callbacks for Browser "Always allow" approvals
 * (origins, signed-in profile sites, and upload/download transfers). A live
 * local window journals through its registered shell window id; a live device
 * the host's own person paired has no shell window registration, so its live
 * device actor is resolved from `hostPersonScopes` and passed to `ShellService`
 * so the preference persists and is attributed to that device. Hub-introduced,
 * restricted, and revoked devices are refused before reaching `ShellService`.
 */
export function createBrowserRememberCallbacks(input: {
  readonly persistence: Pick<PersistenceService, "readShellSettings">;
  readonly shellService: Pick<
    ShellService,
    "rememberBrowserOrigins" | "rememberBrowserProfileSites" | "rememberBrowserTransfers"
  >;
  readonly hostPersonScopes: ReturnType<typeof createHostPersonScopes>;
}) {
  const resolvePersonDeviceActor = (windowId: WindowId, actor?: EventActor) => {
    if (!input.hostPersonScopes.actsAsHostPerson(windowId)) return { allowed: false as const };
    const scopeDeviceActor = input.hostPersonScopes.deviceActor(windowId);
    const deviceActor =
      actor?.kind === "remote-device" && scopeDeviceActor !== undefined ? actor : scopeDeviceActor;
    return {
      allowed: true as const,
      deviceActor,
    };
  };

  const rememberBrowserOrigin = (windowId: WindowId, origin: string, actor?: EventActor) => {
    const scope = resolvePersonDeviceActor(windowId, actor);
    if (!scope.allowed) return;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const stored = input.persistence.readShellSettings();
      const current = stored?.settings ?? defaultShellSettings();
      if (current.rememberedBrowserOrigins.includes(origin)) return;
      try {
        input.shellService.rememberBrowserOrigins({
          windowId,
          expectedVersion: stored?.aggregateVersion ?? decodeAggregateVersion(0),
          origins: [origin],
          ...(scope.deviceActor === undefined ? {} : { deviceActor: scope.deviceActor }),
        });
        return;
      } catch (error) {
        if (!(error instanceof ShellServiceError && error.failure.category === "conflict")) {
          console.warn(
            `Octant could not remember a browser origin approval: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return;
        }
      }
    }
  };

  const rememberBrowserProfileSite = (
    windowId: WindowId,
    origin: string,
    profile: StoredBrowserProfile,
    actor?: EventActor,
  ) => {
    const scope = resolvePersonDeviceActor(windowId, actor);
    if (!scope.allowed) return;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const stored = input.persistence.readShellSettings();
      const current = stored?.settings ?? defaultShellSettings();
      if (browserProfileSiteListed(current.rememberedBrowserProfileSites, origin, profile)) {
        return;
      }
      try {
        input.shellService.rememberBrowserProfileSites({
          windowId,
          expectedVersion: stored?.aggregateVersion ?? decodeAggregateVersion(0),
          sites: [{ origin, profile }],
          ...(scope.deviceActor === undefined ? {} : { deviceActor: scope.deviceActor }),
        });
        return;
      } catch (error) {
        if (!(error instanceof ShellServiceError && error.failure.category === "conflict")) {
          console.warn(
            `Octant could not remember a signed-in site approval: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return;
        }
      }
    }
  };

  const rememberBrowserTransfer = (
    windowId: WindowId,
    transfer: RememberedBrowserTransfer,
    actor?: EventActor,
  ) => {
    const scope = resolvePersonDeviceActor(windowId, actor);
    if (!scope.allowed) return;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const stored = input.persistence.readShellSettings();
      const current = stored?.settings ?? defaultShellSettings();
      if (browserTransferRemembered(current.rememberedBrowserTransfers, transfer)) return;
      try {
        input.shellService.rememberBrowserTransfers({
          windowId,
          expectedVersion: stored?.aggregateVersion ?? decodeAggregateVersion(0),
          transfers: [transfer],
          ...(scope.deviceActor === undefined ? {} : { deviceActor: scope.deviceActor }),
        });
        return;
      } catch (error) {
        if (!(error instanceof ShellServiceError && error.failure.category === "conflict")) {
          console.warn(
            `Octant could not remember a Browser ${transfer.direction} approval: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return;
        }
      }
    }
  };

  return { rememberBrowserOrigin, rememberBrowserProfileSite, rememberBrowserTransfer };
}

/**
 * What the feedback service's point read asks the Browser for. Only the
 * element picker reads markup; its component read is held to the person's
 * Settings › Limits values, and outside Strict a sign-in field does not refuse
 * it. Under Strict, and for every note, the all-frame sign-in check stays.
 */
export function feedbackPointRead(input: {
  readonly withMarkup: boolean;
  readonly strict: boolean;
  readonly settings: Pick<ShellSettings, "pickComponentPropertyReads" | "pickComponentDepth">;
}): {
  readonly withMarkup?: true;
  readonly componentRead?: BrowserComponentReadBudget;
  readonly readsSignInPages?: true;
} {
  if (!input.withMarkup) return {};
  return {
    withMarkup: true,
    componentRead: {
      propertyReads: input.settings.pickComponentPropertyReads,
      depth: input.settings.pickComponentDepth,
    },
    ...(input.strict ? {} : { readsSignInPages: true }),
  };
}
