import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { CloudDocumentSetupClient } from "@octant/client-runtime/cloud-documents";
import type { UsageQueryFilter } from "@octant/contracts/usage-rpc";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { ServerProject } from "@octant/contracts/server-projects";
import { createArchivedWorktreesClient } from "@octant/client-runtime/archived-worktrees-client";
import { memo, Suspense, useMemo } from "react";
import { createGitlabClient } from "@octant/client-runtime/gitlab-client";
import type { FolderlessThreadController } from "../folderless/useFolderlessThreadController";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";
import type { useHostFederationLifecycle } from "../host/useHostFederationLifecycle";
import type { useProjectController } from "../projects/useProjectController";
import { openProjectsSentence } from "../projects/openProjectsSentence";
import { isScratchProject, SCRATCH_PROJECT_GROUP_LABEL } from "../projects/scratchProject";
import type { useDiscoveryController } from "../providers/useDiscoveryController";
import type { ProviderController } from "../providers/useProviderController";
import { UsageWorkspace } from "../shell/deferredSurfaces";
import type { OctantHostBridge } from "../shell/hostBridge";
import { ShellSettingsSurface } from "../shell/ShellSettingsSurface";
import { SurfaceLoading } from "../surface/SurfaceLoading";
import {
  SidebarRowPreviewSourceContext,
  type SidebarRowPreviewSource,
} from "../settings/sidebarRowPreviewSource";
import type { useShellController } from "../shell/useShellController";
import type { useBackgroundImageLibrary } from "../shell/useShellPresentation";
import type { useThemeController } from "../theme/useThemeController";
import { UsageNamesProvider } from "../usage/UsageName";
import { usageReach } from "../usage/usageReach";
import type { useFolderSettings } from "../folder/useFolderSettings";
import type { useFolderThreadNavigation } from "../folder/useFolderThreadNavigation";
import type { createLaunchedShellClients } from "./createLaunchedShellClients";
import type { ShellNavigationModel } from "./shellNavigationModel";
import type { ShellActions } from "./shellActions";
import { openUsageSubject as openUsageSubjectThread } from "./usageSubjectOpener";

type HostFederationLifecycle = NonNullable<
  ReturnType<typeof useHostFederationLifecycle>
>["lifecycle"];
type HostFederationTransports = NonNullable<
  ReturnType<typeof useHostFederationLifecycle>
>["transports"];

export interface SettingsContainerProps {
  readonly cloudDocumentSetupClient?: CloudDocumentSetupClient;
  /** Change feed revisions for Settings › Computers & devices' access activity and change notices. */
  readonly accessActivityRevisions?: {
    readonly activity: number;
    readonly notices: number;
  };
  readonly projectTerminalClient?: ProjectTerminalClient;
  readonly projectActionStoragePrefix?: string;
  readonly onOpenServerProject?: (project: ServerProject) => void;
  readonly onOpenWorkflowHistory: () => void;
  readonly onOpenRelayedServerProjectPreview?: Parameters<
    typeof ShellSettingsSurface
  >[0]["onOpenRelayedServerProjectPreview"];
  readonly actions: Pick<
    ShellActions,
    "openThread" | "setUsageOpen" | "selectThread" | "setProjectLinearTarget"
  >;
  readonly allProjects: ReturnType<typeof useProjectController>["allProjects"];
  readonly backgroundImageLibrary: ReturnType<typeof useBackgroundImageLibrary>;
  readonly folderlessThreadController: FolderlessThreadController;
  readonly browserAutomationClient?: Pick<
    BrowserAutomationClient,
    "manageExtensions" | "manageFlows" | "manageProfiles"
  >;
  readonly clients: ReturnType<typeof createLaunchedShellClients>;
  readonly checkoutThreadController: CheckoutThreadController;
  readonly controller: ReturnType<typeof useShellController>;
  readonly discoveryController: ReturnType<typeof useDiscoveryController>;
  /** Whether the sidebar draws Issues and Linear now, which Settings › Sidebar says. */
  readonly githubIssuesReadAvailable: boolean;
  readonly linearIssuesRead: boolean;
  readonly githubClient: NonNullable<Parameters<typeof ShellSettingsSurface>[0]["githubClient"]>;
  readonly hostBridge?: OctantHostBridge;
  readonly hostFederationLifecycle?: HostFederationLifecycle;
  readonly hostFederationTransports?: HostFederationTransports;
  /** The Usage page still asks how wide the window is; Settings asks its own frame. */
  readonly isNarrow: boolean;
  /** Leaves Settings for the thread or page it covers. */
  readonly onLeaveSettings: () => void;
  /** Counts the times Settings came on screen. */
  readonly settingsVisit?: number;
  readonly linearClient: NonNullable<
    Parameters<typeof ShellSettingsSurface>[0]["integrationClient"]
  >;
  readonly nativeBoundsAvailable: boolean;
  readonly pendingUsageFilter?: UsageQueryFilter;
  readonly projectNamesById: ReadonlyMap<string, string>;
  readonly providerController: ProviderController;
  readonly settings: NonNullable<ReturnType<typeof useShellController>["settings"]>;
  /** Which of the two this draws. */
  readonly surface: "settings" | "usage";
  readonly sidebarVibrancySupported: boolean;
  readonly glassOffNote: string;
  readonly glassUnavailable: boolean;
  readonly themeController: ReturnType<typeof useThemeController>;
  readonly folderThreadNavigation: ReturnType<typeof useFolderThreadNavigation>;
  readonly folderSettings: ReturnType<typeof useFolderSettings>;
  /** The sidebar's rows, so Settings › Sidebar › Thread rows can preview them. */
  readonly navigation?: ShellNavigationModel;
}

/**
 * Settings, in the window's stage, and the Usage page, which takes the whole
 * window. Drawn only while one is open, so the transcript underneath pays
 * nothing for them. While open they take the shell's controllers whole,
 * because Settings edits what those controllers own.
 */
export const SettingsContainer = memo(function SettingsContainer(props: SettingsContainerProps) {
  const {
    actions,
    allProjects,
    backgroundImageLibrary,
    folderlessThreadController,
    checkoutThreadController,
    controller,
    discoveryController,
    githubClient,
    hostFederationLifecycle,
    hostFederationTransports,
    isNarrow,
    linearClient,
    nativeBoundsAvailable,
    pendingUsageFilter,
    projectNamesById,
    providerController,
    settings,
    sidebarVibrancySupported,
    glassOffNote,
    glassUnavailable,
    themeController,
    folderThreadNavigation,
    folderSettings,
  } = props;
  const {
    agentGrantClient,
    agentRunSettingsClient,
    automationNotificationClient,
    canvasClient,
    desktopPaneClient,
    diagnosticsExportClient,
    extensionClient,
    folderBrowseClient,
    hostControlClient,
    protectedFilesClient,
    newDeviceAlertsClient,
    blockedToolsClient,
    sandboxRestrictionsClient,
    archivedWorktreesPort,
    diskCleanupClient,
    personMemoryClient,
    octantInstructionsClient,
    localUsageHistoryClient,
    nativeHarnessClient,
    providerUsageLimitsClient,
    replicaMembershipClient,
    replicaStoreSettingsClient,
    replicaSyncStatusClient,
    safeNetworksClient,
    secretStoresClient,
    shieldServersClient,
    providerToolingClient,
    serverProjectsClient,
    usageClient,
    usageDashboardClient,
  } = props.clients;
  // The GitLab routes serve the local window only; a base URL the client
  // refuses leaves Settings with its "read on the owning computer" note.
  const gitlabClient = useMemo(() => {
    try {
      return createGitlabClient(props.clients.gitlabPort);
    } catch {
      return undefined;
    }
  }, [props.clients.gitlabPort]);
  const archivedWorktreesClient = useMemo(
    () => createArchivedWorktreesClient(archivedWorktreesPort),
    [archivedWorktreesPort],
  );
  const selectLocalPluginFolder = props.hostBridge?.selectLocalPluginFolder;
  const selectSkillFolder = props.hostBridge?.selectSkillFolder;
  const selectWorktreeFolder = props.hostBridge?.selectWorktreeFolder;
  const pickSkillFolder = useMemo(
    () =>
      selectSkillFolder === undefined ||
      extensionClient.resolveSkillFolder === undefined ||
      !extensionClient.toolGrantsAvailable
        ? undefined
        : async () => {
            const selected = await selectSkillFolder();
            return selected.kind === "selected"
              ? extensionClient.resolveSkillFolder?.(
                  selected.receiptId,
                  AbortSignal.timeout(15_000),
                )
              : undefined;
          },
    [selectSkillFolder, extensionClient],
  );
  const pickWorktreeFolder = useMemo(
    () =>
      selectWorktreeFolder === undefined ||
      extensionClient.resolveWorktreeFolder === undefined ||
      !extensionClient.toolGrantsAvailable
        ? undefined
        : async () => {
            const selected = await selectWorktreeFolder();
            return selected.kind === "selected"
              ? extensionClient.resolveWorktreeFolder?.(
                  selected.receiptId,
                  AbortSignal.timeout(15_000),
                )
              : undefined;
          },
    [selectWorktreeFolder, extensionClient],
  );
  const folderlessThreads = folderlessThreadController.bootstrap?.threads;
  const folderThreads = folderThreadNavigation.bootstrap?.threads;
  const checkoutThreads = checkoutThreadController.bootstrap?.threads;
  // A Project's own conversation is the Project's, not one of its threads, so
  // no list of threads offers it. Its own restrictions stay reachable, by name.
  const isProjectConversation = (threadId: string) =>
    [checkoutThreadController, folderThreadNavigation].some(
      ({ bootstrap }) =>
        bootstrap?.projectConversationIds?.some((id) => String(id) === threadId) === true,
    );
  const sandboxScopeLabelOf = (thread: { readonly id: string; readonly title: string }) =>
    `${isProjectConversation(String(thread.id)) ? "Project conversation" : "Session"} · ${thread.title}`;
  const checkoutProjects = useMemo(
    () =>
      allProjects
        .filter((project) => project.type === THREAD_ROUTE.checkout)
        .map((project) => ({ id: String(project.id), name: project.name })),
    [allProjects],
  );
  const workspace = controller.workspace;
  const { usageNames, filterableUsageNames } = useMemo(() => {
    const names = new Map<string, string>();
    const filterable = new Map<string, string>();
    const reads = usageReach(workspace);
    const add = (key: string, name: string, readable: boolean) => {
      names.set(key, name);
      if (readable) filterable.set(key, name);
    };
    for (const instance of providerController.instances)
      add(`provider/${instance.id}`, instance.displayName, true);
    for (const project of allProjects) {
      add(
        `project/${project.id}`,
        isScratchProject(project) ? SCRATCH_PROJECT_GROUP_LABEL : project.name,
        reads(String(project.id)),
      );
    }
    for (const thread of folderlessThreads ?? [])
      add(`thread.text/${thread.id}`, thread.title, reads(thread.projectId));
    for (const thread of folderThreads ?? [])
      add(`thread.folder/${thread.id}`, thread.title, reads(thread.projectId));
    for (const thread of checkoutThreads ?? [])
      add(`thread.checkout/${thread.id}`, thread.title, reads(thread.projectId));
    return { usageNames: names, filterableUsageNames: filterable };
  }, [
    allProjects,
    folderlessThreads,
    checkoutThreads,
    providerController.instances,
    folderThreads,
    workspace,
  ]);

  // Only threads can be opened from Usage; any other subject stays put.
  const openUsageSubject = (subjectType: string, subjectId: string) => {
    const leaveUsage = () => {
      actions.setUsageOpen(false);
      if (props.surface === "settings") controller.closeSettings();
    };
    openUsageSubjectThread(subjectType, subjectId, {
      selectThread: (mode, id) => {
        leaveUsage();
        actions.selectThread(mode, id);
      },
      openArchivedThread: (thread) => {
        leaveUsage();
        return actions.openThread(THREAD_ROUTE.text, thread);
      },
      listedFolderlessThreadIds: new Set(
        folderlessThreadController.navigation.map((row) => String(row.threadId)),
      ),
      folderlessThreadRow: (id) => {
        const thread = folderlessThreads?.find((candidate) => String(candidate.id) === id);
        return thread === undefined
          ? undefined
          : { title: thread.title, projectId: thread.projectId };
      },
    });
  };

  const usageSurface = (
    <Suspense fallback={<SurfaceLoading label="Opening usage" measure="list" />}>
      <UsageWorkspace
        client={usageDashboardClient}
        {...(localUsageHistoryClient === undefined
          ? {}
          : { historyClient: localUsageHistoryClient })}
        providers={providerController.instances}
        {...(providerUsageLimitsClient === undefined
          ? {}
          : { providerLimitsClient: providerUsageLimitsClient })}
        isNarrow={isNarrow}
        onBack={() => actions.setUsageOpen(false)}
        onOpenSubject={openUsageSubject}
        {...(pendingUsageFilter === undefined ? {} : { initialFilter: pendingUsageFilter })}
        usageQuery={usageClient}
        diagnosticsClient={usageClient}
      />
    </Suspense>
  );
  // The rows the sidebar lists in the mode it shows, for the thread row
  // editor's Your threads.
  const activeMode = controller.workspace?.activeMode;
  const navigation = props.navigation;
  const sidebarRowPreview = useMemo((): SidebarRowPreviewSource | undefined => {
    if (navigation === undefined) return undefined;
    const listed =
      activeMode === THREAD_ROUTE.checkout
        ? navigation.checkoutSidebarThreads.filter((thread) => thread.projectConversation !== true)
        : activeMode === THREAD_ROUTE.folder
          ? navigation.folderProjectThreads
          : navigation.markedFolderlessThreadNavigation;
    return { threads: listed.map(navigation.withProviderMark), projectNames: projectNamesById };
  }, [activeMode, navigation, projectNamesById]);
  const settingsSurface = (
    <ShellSettingsSurface
      offerEnvFileCloning={props.hostBridge !== undefined}
      folderlessThreadController={folderlessThreadController}
      folderSettings={folderSettings}
      checkoutThreadController={checkoutThreadController}
      discoveryController={discoveryController}
      extensionClient={extensionClient}
      {...((activeMode === THREAD_ROUTE.folder || activeMode === THREAD_ROUTE.checkout) &&
      props.cloudDocumentSetupClient !== undefined
        ? { cloudDocumentSetupClient: props.cloudDocumentSetupClient }
        : {})}
      projectNames={projectNamesById}
      {...(pickSkillFolder === undefined ? {} : { pickSkillFolder })}
      {...(pickWorktreeFolder === undefined ? {} : { pickWorktreeFolder })}
      {...(selectLocalPluginFolder === undefined
        ? {}
        : {
            pickLocalPluginFolder: async () => {
              const selected = await selectLocalPluginFolder();
              return selected.kind === "selected"
                ? { receiptId: selected.receiptId, displayName: selected.displayName }
                : undefined;
            },
          })}
      agentRunSettingsClient={agentRunSettingsClient}
      nativeHarnessClient={nativeHarnessClient}
      automationNotificationClient={automationNotificationClient}
      nativeBoundsAvailable={nativeBoundsAvailable}
      onBack={props.onLeaveSettings}
      {...(props.settingsVisit === undefined ? {} : { visit: props.settingsVisit })}
      lastPage={controller.lastSettingsPage}
      onDeepLinkApplied={controller.clearPendingSettingsDeepLink}
      onResetLayout={controller.resetActiveLayout}
      onUndoLayoutReset={controller.undoLayoutReset}
      onResetNativeBounds={controller.resetNativeBounds}
      onSearchChange={controller.setSettingsSearch}
      onSettingsChange={controller.updateSettings}
      readSettingsRefusal={controller.readSettingsRefusal}
      {...(controller.pendingSettingsDeepLink === undefined
        ? {}
        : { pendingDeepLink: controller.pendingSettingsDeepLink })}
      providerController={providerController}
      search={controller.settingsSearch}
      settings={settings}
      glassOffNote={glassOffNote}
      glassUnavailable={glassUnavailable}
      sidebarVibrancySupported={sidebarVibrancySupported}
      themeController={themeController}
      diagnosticsExportClient={diagnosticsExportClient}
      githubIssuesReadAvailable={props.githubIssuesReadAvailable}
      linearIssuesRead={props.linearIssuesRead}
      hostControlClient={hostControlClient}
      hostUpdatePort={props.clients.hostUpdatePort}
      {...(props.browserAutomationClient === undefined
        ? {}
        : { browserAutomationClient: props.browserAutomationClient })}
      protectedFilesClient={protectedFilesClient}
      newDeviceAlertsClient={newDeviceAlertsClient}
      accessActivity={{
        port: props.clients.accessActivityPort,
        activityRevision: props.accessActivityRevisions?.activity ?? 0,
        noticesRevision: props.accessActivityRevisions?.notices ?? 0,
      }}
      blockedToolsClient={blockedToolsClient}
      sandboxRestrictionsClient={sandboxRestrictionsClient}
      sandboxScopes={[
        ...(checkoutThreads ?? []).map((thread) => ({
          id: String(thread.id),
          label: sandboxScopeLabelOf(thread),
          scope: { kind: "session" as const, threadId: String(thread.id) },
        })),
        ...(folderThreads ?? []).map((thread) => ({
          id: String(thread.id),
          label: sandboxScopeLabelOf(thread),
          scope: { kind: "session" as const, threadId: String(thread.id) },
        })),
        ...allProjects
          .filter((project) => project.type !== THREAD_ROUTE.text && !isScratchProject(project))
          .map((project) => ({
            id: String(project.id),
            label: `Project · ${project.name}`,
            scope: { kind: "project" as const, projectId: project.id },
          })),
      ]}
      archivedWorktreesClient={archivedWorktreesClient}
      diskCleanupClient={diskCleanupClient}
      personMemoryClient={personMemoryClient}
      octantInstructionsClient={octantInstructionsClient}
      {...(canvasClient === undefined ? {} : { canvasClient })}
      {...(desktopPaneClient === undefined ? {} : { desktopPaneClient })}
      {...(replicaStoreSettingsClient === undefined ? {} : { replicaStoreSettingsClient })}
      {...(safeNetworksClient === undefined ? {} : { safeNetworksClient })}
      {...(secretStoresClient === undefined ? {} : { secretStoresClient })}
      {...(shieldServersClient === undefined ? {} : { shieldServersClient })}
      {...(providerToolingClient === undefined ? {} : { providerToolingClient })}
      {...(serverProjectsClient === undefined ? {} : { serverProjectsClient })}
      agentGrantClient={agentGrantClient}
      {...(props.clients.serverUrl === undefined ? {} : { serverUrl: props.clients.serverUrl })}
      checkoutProjectId={
        controller.workspace?.contextByMode[THREAD_ROUTE.checkout].projectId ?? undefined
      }
      folderProjectId={
        controller.workspace?.contextByMode[THREAD_ROUTE.folder].projectId ?? undefined
      }
      {...(props.onOpenServerProject === undefined
        ? {}
        : { onOpenServerProject: props.onOpenServerProject })}
      {...(props.onOpenRelayedServerProjectPreview === undefined
        ? {}
        : { onOpenRelayedServerProjectPreview: props.onOpenRelayedServerProjectPreview })}
      {...(props.projectTerminalClient === undefined
        ? {}
        : { projectTerminalClient: props.projectTerminalClient })}
      {...(props.projectActionStoragePrefix === undefined
        ? {}
        : { projectActionStoragePrefix: props.projectActionStoragePrefix })}
      {...(replicaMembershipClient === undefined ? {} : { replicaMembershipClient })}
      replicaSyncStatusClient={replicaSyncStatusClient}
      folderBrowseClient={folderBrowseClient}
      folderThreads={(folderThreads ?? []).map((thread) => ({
        id: String(thread.id),
        title: thread.title,
        ...(isProjectConversation(String(thread.id)) ? { projectConversation: true as const } : {}),
      }))}
      {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
      {...(hostFederationLifecycle === undefined ? {} : { hostFederationLifecycle })}
      {...(hostFederationTransports === undefined ? {} : { hostFederationTransports })}
      githubClient={githubClient}
      {...(gitlabClient === undefined ? {} : { gitlabClient })}
      integrationClient={linearClient}
      linearProjects={allProjects}
      onProjectLinearTargetChange={actions.setProjectLinearTarget}
      usageClient={usageClient}
      usageScope={openProjectsSentence("Requests and turns", allProjects, workspace)}
      checkoutProjects={checkoutProjects}
      onOpenUsageSubject={openUsageSubject}
      onOpenWorkflowHistory={props.onOpenWorkflowHistory}
      {...(providerUsageLimitsClient === undefined ? {} : { providerUsageLimitsClient })}
      {...(localUsageHistoryClient === undefined ? {} : { localUsageHistoryClient })}
      backgroundImageLibrary={backgroundImageLibrary}
    />
  );

  return (
    <UsageNamesProvider filterable={filterableUsageNames} names={usageNames}>
      {props.surface === "settings" ? (
        <SidebarRowPreviewSourceContext.Provider value={sidebarRowPreview}>
          {settingsSurface}
        </SidebarRowPreviewSourceContext.Provider>
      ) : (
        usageSurface
      )}
    </UsageNamesProvider>
  );
});
