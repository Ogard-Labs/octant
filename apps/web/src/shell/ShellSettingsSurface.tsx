import type { CloudDocumentSetupClient } from "@octant/client-runtime/cloud-documents";
import type { NewDeviceAlertsClient } from "@octant/client-runtime/new-device-alerts-client";
import type { AccessActivitySettings } from "../host/AccessActivitySection";
import type { SandboxRestrictionsClient } from "@octant/client-runtime/sandbox-restrictions-client";
import type { SandboxSettingsScope } from "../settings/SandboxRestrictionsSettings";
import type { ServerProjectRelayedPreviewOpener } from "../settings/ServerProjectPreviewTunnel";
import type { AgentGrantClient } from "@octant/client-runtime/agent-grant-client";
import { lazy, Suspense } from "react";
import type { WorkSettingsController } from "../work/useWorkSettings";
import type { AgentRunSettingsClient } from "@octant/client-runtime/agent-run-settings-client";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import type { AutomationNotificationClient } from "@octant/client-runtime/automation-notification-client";
import type { DiagnosticsExportClient } from "@octant/client-runtime/diagnostics-export-client";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GitlabClient } from "@octant/client-runtime/gitlab-client";
import type { IntegrationClient } from "@octant/client-runtime/integration-client";
import type { HostControlClient } from "@octant/client-runtime/host-control-client";
import type { HostUpdateClientOptions } from "@octant/client-runtime/host-update-client";
import type { PersonMemoryClient } from "@octant/client-runtime/person-memory-client";
import type { OctantInstructionsClient } from "@octant/client-runtime/octant-instructions-client";
import type { ProtectedFilesClient } from "@octant/client-runtime/protected-files-client";
import type { BlockedToolsClient } from "@octant/client-runtime/blocked-tools-client";
import type { ArchivedWorktreesClient } from "@octant/client-runtime/archived-worktrees-client";
import type { DiskCleanupClient } from "@octant/client-runtime/disk-cleanup-client";
import type { SafeNetworksClient } from "@octant/client-runtime/safe-networks-client";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import type { ReplicaMembershipClient } from "@octant/client-runtime/replica-membership-client";
import type { ReplicaStoreSettingsClient } from "@octant/client-runtime/replica-store-settings-client";
import type { SecretStoresClient } from "@octant/client-runtime/secret-stores-client";
import type { ProviderToolingClient } from "@octant/client-runtime/provider-tooling-client";
import type { ShieldServersClient } from "@octant/client-runtime/shield-servers-client";
import type { ServerProjectsClient } from "@octant/client-runtime/server-projects-client";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { ReplicaSyncStatusClient } from "@octant/client-runtime/replica-sync-status-client";
import type { HostFederationLifecycle } from "@octant/client-runtime/host-federation-lifecycle";
import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import type { BenchmarksClient, ChatClient } from "@octant/client-runtime";
import type { UsageClient } from "@octant/client-runtime/usage-client";
import type { ProviderUsageLimitsClient } from "@octant/client-runtime/provider-usage-limits-client";
import type { LocalUsageHistoryClient } from "@octant/client-runtime/provider-usage-history-client";
import type {
  ProjectId,
  ProjectLinearTarget,
  ProjectSummary,
  SettingsDeepLink,
} from "@octant/contracts";
import type { ServerProject } from "@octant/contracts/server-projects";
import type { ShellSettings } from "@octant/contracts/shell";
import type { ThemeTypography } from "@octant/contracts/theme";
import type { ChatController } from "../chat/useChatController";
import type { CodeController } from "../code/useCodeController";
import type { DiscoveryController } from "../providers/useDiscoveryController";
import type { ProviderController } from "../providers/useProviderController";
import type { ThemeController } from "../theme/useThemeController";
import { visuallyHiddenStyle } from "./shellCommandWiring";
import { SettingsSurfaceErrorBoundary } from "./SettingsSurfaceErrorBoundary";
import { SettingsLoading } from "./SettingsLoading";
import { ShellThemeRoot } from "./ShellFrame";
import type { OctantHostBridge } from "./hostBridge";
import type { BackgroundImageLibrary } from "../settings/AppBackgroundSettings";

const LazySettingsView = lazy(async () => {
  const module = await import("./SettingsView");
  return { default: module.SettingsView };
});

export interface ShellSettingsSurfaceProps {
  readonly cloudDocumentSetupClient?: CloudDocumentSetupClient;
  readonly offerEnvFileCloning?: boolean;
  readonly pickSkillFolder?: () => Promise<string | undefined>;
  readonly pickWorktreeFolder?: () => Promise<string | undefined>;
  readonly availableFonts?: ReadonlyArray<string>;
  readonly typography?: ThemeTypography;
  readonly theme?: ThemeController["draft"];
  readonly chatController: ChatController;
  readonly workSettings?: WorkSettingsController;
  readonly codeController: CodeController;
  readonly discoveryController: DiscoveryController;
  readonly pickLocalPluginFolder?: () => Promise<
    Readonly<{ receiptId: string; displayName: string }> | undefined
  >;
  readonly agentRunSettingsClient: AgentRunSettingsClient;
  readonly nativeHarnessClient?: NativeHarnessClient;
  readonly automationNotificationClient: AutomationNotificationClient;
  readonly isNarrow: boolean;
  readonly nativeBoundsAvailable: boolean;
  readonly reservesTitlebarInset?: boolean;
  readonly onBack: () => void;
  readonly onDeepLinkApplied: () => void;
  readonly onResetLayout: () => void;
  readonly onResetNativeBounds: () => void;
  readonly onSearchChange: (value: string) => void;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => Promise<boolean> | void;
  readonly pendingDeepLink?: SettingsDeepLink;
  readonly providerController: ProviderController;
  readonly search: string;
  readonly settings: ShellSettings;
  readonly sidebarVibrancySupported: boolean;
  readonly glassOffNote?: string;
  readonly glassUnavailable?: boolean;
  readonly themeController: ThemeController;
  readonly diagnosticsExportClient: DiagnosticsExportClient;
  readonly hostControlClient: HostControlClient;
  readonly hostUpdatePort?: HostUpdateClientOptions;
  readonly browserAutomationClient?: Pick<
    BrowserAutomationClient,
    "manageExtensions" | "manageFlows" | "manageProfiles"
  >;
  readonly protectedFilesClient?: ProtectedFilesClient;
  readonly newDeviceAlertsClient?: NewDeviceAlertsClient;
  readonly accessActivity?: AccessActivitySettings;
  readonly blockedToolsClient?: BlockedToolsClient;
  readonly sandboxRestrictionsClient?: SandboxRestrictionsClient;
  readonly sandboxScopes?: ReadonlyArray<SandboxSettingsScope>;
  readonly archivedWorktreesClient?: ArchivedWorktreesClient;
  readonly diskCleanupClient?: DiskCleanupClient;
  readonly personMemoryClient?: PersonMemoryClient;
  readonly octantInstructionsClient?: OctantInstructionsClient;
  readonly canvasClient?: Pick<CanvasClient, "publicLinkSettings" | "setPublicLinkSettings">;
  readonly desktopPaneClient?: Pick<DesktopPaneClient, "request">;
  readonly replicaStoreSettingsClient?: ReplicaStoreSettingsClient;
  readonly safeNetworksClient?: SafeNetworksClient;
  readonly secretStoresClient?: SecretStoresClient;
  readonly shieldServersClient?: ShieldServersClient;
  readonly providerToolingClient?: ProviderToolingClient;
  readonly serverProjectsClient?: ServerProjectsClient;
  readonly agentGrantClient?: AgentGrantClient;
  /** The local server's address, which Agent access offers an app to sign in at. */
  readonly serverUrl?: string;
  readonly projectTerminalClient?: ProjectTerminalClient;
  readonly projectActionStoragePrefix?: string;
  readonly codeProjectId?: ProjectId | undefined;
  readonly workProjectId?: ProjectId | undefined;
  readonly onOpenServerProject?: (project: ServerProject) => void;
  readonly onOpenWorkflowHistory?: () => void;
  readonly onOpenRelayedServerProjectPreview?: ServerProjectRelayedPreviewOpener;
  readonly replicaMembershipClient?: ReplicaMembershipClient;
  readonly replicaSyncStatusClient?: ReplicaSyncStatusClient;
  readonly folderBrowseClient?: Pick<FolderBrowseClient, "browse">;
  readonly workThreads?: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly hostFederationLifecycle?: HostFederationLifecycle;
  readonly hostFederationTransports?: HostFederationTransports;
  readonly hostBridge?: OctantHostBridge;
  readonly githubClient: GithubClient;
  readonly gitlabClient?: GitlabClient;
  readonly integrationClient?: IntegrationClient;
  readonly linearProjects?: ReadonlyArray<ProjectSummary>;
  readonly onProjectLinearTargetChange?: (
    projectId: ProjectId,
    target: ProjectLinearTarget | null,
  ) => Promise<boolean>;
  readonly usageClient: UsageClient;
  readonly benchmarksClient?: BenchmarksClient;
  readonly chatClient?: Pick<ChatClient, "thread">;
  readonly codeProjects?: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly providerUsageLimitsClient?: ProviderUsageLimitsClient;
  readonly localUsageHistoryClient?: LocalUsageHistoryClient;
  readonly onOpenUsageSubject?: (subjectType: string, subjectId: string) => void;
  readonly backgroundImageLibrary?: BackgroundImageLibrary;
  readonly announcement: string;
  readonly announcementSequence: number;
  readonly extensionClient: ExtensionClient;
  /** Project names by Project id, to head the remembered tool approvals. */
  readonly projectNames?: ReadonlyMap<string, string>;
  /** The Code and Work Projects, which the hub grant's Act item can name. */
  readonly actProjectNames?: ReadonlyMap<string, string>;
}

export function ShellSettingsSurface(props: ShellSettingsSurfaceProps) {
  return (
    <ShellThemeRoot
      {...(props.availableFonts === undefined ? {} : { availableFonts: props.availableFonts })}
      {...(props.typography === undefined ? {} : { typography: props.typography })}
      {...(props.theme === undefined ? {} : { theme: props.theme })}
    >
      <SettingsSurfaceErrorBoundary onReload={() => globalThis.location.reload()}>
        <Suspense fallback={<SettingsLoading narrow={props.isNarrow} />}>
          <LazySettingsView
            offerEnvFileCloning={props.offerEnvFileCloning === true}
            chatController={props.chatController}
            {...(props.workSettings === undefined ? {} : { workSettings: props.workSettings })}
            codeController={props.codeController}
            discoveryController={props.discoveryController}
            extensionClient={props.extensionClient}
            {...(props.cloudDocumentSetupClient === undefined
              ? {}
              : { cloudDocumentSetupClient: props.cloudDocumentSetupClient })}
            {...(props.pickSkillFolder === undefined
              ? {}
              : { pickSkillFolder: props.pickSkillFolder })}
            {...(props.pickWorktreeFolder === undefined
              ? {}
              : { pickWorktreeFolder: props.pickWorktreeFolder })}
            {...(props.projectNames === undefined ? {} : { projectNames: props.projectNames })}
            {...(props.actProjectNames === undefined
              ? {}
              : { actProjectNames: props.actProjectNames })}
            {...(props.pickLocalPluginFolder === undefined
              ? {}
              : { pickLocalPluginFolder: props.pickLocalPluginFolder })}
            agentRunSettingsClient={props.agentRunSettingsClient}
            {...(props.nativeHarnessClient === undefined
              ? {}
              : { nativeHarnessClient: props.nativeHarnessClient })}
            automationNotificationClient={props.automationNotificationClient}
            isNarrow={props.isNarrow}
            nativeBoundsAvailable={props.nativeBoundsAvailable}
            {...(props.reservesTitlebarInset === undefined
              ? {}
              : { reservesTitlebarInset: props.reservesTitlebarInset })}
            onBack={props.onBack}
            onDeepLinkApplied={props.onDeepLinkApplied}
            onResetLayout={props.onResetLayout}
            onResetNativeBounds={props.onResetNativeBounds}
            onSearchChange={props.onSearchChange}
            onSettingsChange={props.onSettingsChange}
            pendingDeepLink={props.pendingDeepLink}
            providerController={props.providerController}
            search={props.search}
            settings={props.settings}
            {...(props.glassOffNote === undefined ? {} : { glassOffNote: props.glassOffNote })}
            {...(props.glassUnavailable === undefined
              ? {}
              : { glassUnavailable: props.glassUnavailable })}
            sidebarVibrancySupported={props.sidebarVibrancySupported}
            themeController={props.themeController}
            {...(props.backgroundImageLibrary === undefined
              ? {}
              : { backgroundImageLibrary: props.backgroundImageLibrary })}
            diagnosticsExportClient={props.diagnosticsExportClient}
            hostControlClient={props.hostControlClient}
            {...(props.hostUpdatePort === undefined
              ? {}
              : { hostUpdatePort: props.hostUpdatePort })}
            {...(props.browserAutomationClient === undefined
              ? {}
              : { browserAutomationClient: props.browserAutomationClient })}
            {...(props.sandboxRestrictionsClient === undefined
              ? {}
              : { sandboxRestrictionsClient: props.sandboxRestrictionsClient })}
            {...(props.sandboxScopes === undefined ? {} : { sandboxScopes: props.sandboxScopes })}
            {...(props.newDeviceAlertsClient === undefined
              ? {}
              : { newDeviceAlertsClient: props.newDeviceAlertsClient })}
            {...(props.accessActivity === undefined
              ? {}
              : { accessActivity: props.accessActivity })}
            {...(props.protectedFilesClient === undefined
              ? {}
              : { protectedFilesClient: props.protectedFilesClient })}
            {...(props.blockedToolsClient === undefined
              ? {}
              : { blockedToolsClient: props.blockedToolsClient })}
            {...(props.archivedWorktreesClient === undefined
              ? {}
              : { archivedWorktreesClient: props.archivedWorktreesClient })}
            {...(props.diskCleanupClient === undefined
              ? {}
              : { diskCleanupClient: props.diskCleanupClient })}
            {...(props.octantInstructionsClient === undefined
              ? {}
              : { octantInstructionsClient: props.octantInstructionsClient })}
            {...(props.personMemoryClient === undefined
              ? {}
              : { personMemoryClient: props.personMemoryClient })}
            {...(props.canvasClient === undefined ? {} : { canvasClient: props.canvasClient })}
            {...(props.desktopPaneClient === undefined
              ? {}
              : { desktopPaneClient: props.desktopPaneClient })}
            {...(props.replicaStoreSettingsClient === undefined
              ? {}
              : { replicaStoreSettingsClient: props.replicaStoreSettingsClient })}
            {...(props.safeNetworksClient === undefined
              ? {}
              : { safeNetworksClient: props.safeNetworksClient })}
            {...(props.secretStoresClient === undefined
              ? {}
              : { secretStoresClient: props.secretStoresClient })}
            {...(props.shieldServersClient === undefined
              ? {}
              : { shieldServersClient: props.shieldServersClient })}
            {...(props.providerToolingClient === undefined
              ? {}
              : { providerToolingClient: props.providerToolingClient })}
            {...(props.agentGrantClient === undefined
              ? {}
              : { agentGrantClient: props.agentGrantClient })}
            {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
            {...(props.serverProjectsClient === undefined
              ? {}
              : { serverProjectsClient: props.serverProjectsClient })}
            codeProjectId={props.codeProjectId}
            workProjectId={props.workProjectId}
            {...(props.onOpenServerProject === undefined
              ? {}
              : { onOpenServerProject: props.onOpenServerProject })}
            {...(props.onOpenWorkflowHistory === undefined
              ? {}
              : { onOpenWorkflowHistory: props.onOpenWorkflowHistory })}
            {...(props.onOpenRelayedServerProjectPreview === undefined
              ? {}
              : {
                  onOpenRelayedServerProjectPreview: props.onOpenRelayedServerProjectPreview,
                })}
            {...(props.projectTerminalClient === undefined
              ? {}
              : { projectTerminalClient: props.projectTerminalClient })}
            {...(props.projectActionStoragePrefix === undefined
              ? {}
              : { projectActionStoragePrefix: props.projectActionStoragePrefix })}
            {...(props.replicaMembershipClient === undefined
              ? {}
              : { replicaMembershipClient: props.replicaMembershipClient })}
            {...(props.replicaSyncStatusClient === undefined
              ? {}
              : { replicaSyncStatusClient: props.replicaSyncStatusClient })}
            {...(props.folderBrowseClient === undefined
              ? {}
              : { folderBrowseClient: props.folderBrowseClient })}
            {...(props.workThreads === undefined ? {} : { workThreads: props.workThreads })}
            {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
            {...(props.hostFederationLifecycle === undefined
              ? {}
              : { hostFederationLifecycle: props.hostFederationLifecycle })}
            {...(props.hostFederationTransports === undefined
              ? {}
              : { hostFederationTransports: props.hostFederationTransports })}
            githubClient={props.githubClient}
            {...(props.gitlabClient === undefined ? {} : { gitlabClient: props.gitlabClient })}
            {...(props.integrationClient === undefined
              ? {}
              : { integrationClient: props.integrationClient })}
            {...(props.linearProjects === undefined
              ? {}
              : { linearProjects: props.linearProjects })}
            {...(props.onProjectLinearTargetChange === undefined
              ? {}
              : { onProjectLinearTargetChange: props.onProjectLinearTargetChange })}
            usageClient={props.usageClient}
            {...(props.benchmarksClient === undefined
              ? {}
              : { benchmarksClient: props.benchmarksClient })}
            {...(props.chatClient === undefined ? {} : { chatClient: props.chatClient })}
            {...(props.codeProjects === undefined ? {} : { codeProjects: props.codeProjects })}
            {...(props.providerUsageLimitsClient === undefined
              ? {}
              : { providerUsageLimitsClient: props.providerUsageLimitsClient })}
            {...(props.localUsageHistoryClient === undefined
              ? {}
              : { localUsageHistoryClient: props.localUsageHistoryClient })}
            {...(props.onOpenUsageSubject === undefined
              ? {}
              : { onOpenUsageSubject: props.onOpenUsageSubject })}
          />
        </Suspense>
      </SettingsSurfaceErrorBoundary>
      <p
        aria-atomic="true"
        aria-live="polite"
        className="sr-only"
        data-announcement-sequence={props.announcementSequence}
        style={visuallyHiddenStyle}
      >
        {props.announcement}
      </p>
    </ShellThemeRoot>
  );
}
