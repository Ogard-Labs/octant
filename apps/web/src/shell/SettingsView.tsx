import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { CloudDocumentSetupClient } from "@octant/client-runtime/cloud-documents";
import { useOctantCommands } from "../palette/CommandRegistry";
import type { NewDeviceAlertsClient } from "@octant/client-runtime/new-device-alerts-client";
import type { AccessActivitySettings } from "../host/AccessActivitySection";
import type { SandboxRestrictionsClient } from "@octant/client-runtime/sandbox-restrictions-client";
import type { SandboxSettingsScope } from "../settings/SandboxRestrictionsSettings";
import { CopyCommand } from "../settings/CopyCommand";
import { HostResourceSettings } from "../settings/HostResourceSettings";
import { ExperimentalSettings } from "../settings/ExperimentalSettings";
import { ExperimentalProviderSettings } from "../settings/ExperimentalProviderSettings";
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { useSettingsListPlace } from "./settingsListPlace";
import { settleSettingsRail } from "./settingsRailScroll";
import type { SkillRootStatus } from "@octant/contracts/extension-rpc";
import { ArrowLeft, Check, Search, X } from "../ui/icons";
import type { ShellSettings } from "@octant/contracts/shell";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { ServerProject } from "@octant/contracts/server-projects";
import {
  isOutsideDriverProviderInstance,
  type ProjectId,
  type ProviderInstanceId,
  type ProviderObservedState,
  type SettingsDeepLink,
  type SettingsSectionId,
  type SettingsSettingId,
} from "@octant/contracts";
import {
  DEFAULT_APP_BACKGROUND,
  decodeSidebarBackgroundPresetId,
  decodeThemeHexColor,
  type SidebarBackground,
} from "@octant/contracts/theme";
import { SIDEBAR_BACKGROUND_PRESETS } from "@octant/theme/backgrounds";
import { drawnInInk } from "@octant/theme/reading-veil";
import { isMediaProfileDriverKind, resolveAppBackground } from "@octant/domain";
import { UNSENT_TEXT_INSTRUCTIONS } from "@octant/domain/folderless-thread-policy";
import { octantHarnessPageListed } from "@octant/domain/octant-harness-policy";
import { resolveEffectiveThemeMode } from "@octant/domain/theme-policy";
import type { RemoteProviderControllers } from "../settings/RemoteComputerProviders";
import { createNativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { createReviewFlowsClient } from "@octant/client-runtime/review-flows-client";
import { ProviderRuntimeSettings } from "../settings/ComputerPreferences";
import type { ProviderController } from "../providers/useProviderController";
import type { DiscoveryController, LocateBinaryOutcome } from "../providers/useDiscoveryController";
import { glassOffNote } from "./useShellPresentation";
import { nativeSetupRowId } from "../providers/ProviderNativeSetupSetting";
import { ProviderSettingsView } from "../providers/ProviderSettingsView";
import { ProviderDiscoverySection } from "../providers/ProviderDiscoverySection";
import { ProviderCatalogView } from "../providers/catalog/ProviderCatalogView";
import {
  installProviderCli,
  stopProviderCliInstall,
} from "../providers/providerCliInstallRequests";
import { ProviderSettingsList } from "../providers/ProviderSettingsList";

import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantKbd } from "../ui/base/OctantKbd";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { SliderField } from "../settings/SliderField";
import { DefaultFolderSettings } from "../settings/DefaultFolderSettings";
import { HideAccountIdentitiesSettings } from "../settings/HideAccountIdentitiesSettings";
import { ComposerSendKeySettings } from "../settings/ComposerSendKeySettings";
import { MarkdownAsYouTypeSettings } from "../settings/MarkdownAsYouTypeSettings";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import {
  isSettingsSectionAvailable,
  resolveSettingsSectionContribution,
  type FirstPartyPluginComponentId,
} from "./contributionRegistry";
import { useFirstPartyPluginsEffective } from "./firstPartyPluginsEffective";
import { SettingsOutline } from "./SettingsOutline";
import {
  SettingsNavigation,
  SettingsPageParts,
  settingsOpenName,
  settingsPartsNamePage,
  type SettingsNavigationItem,
} from "./SettingsNavigation";
import { useSettingsSaved, type SettingsWriteResult } from "./useSettingsSaved";
import { SidebarDestinationSettings } from "./SidebarDestinationSettings";
import { sidebarDestinationWait } from "./sidebarDestinationArranging";
import { PluginSettingsSection } from "./PluginSettingsSection";
import { BrowserFlowsSection } from "../browser/BrowserFlowsSection";
import { BrowserProfilesSection } from "../browser/BrowserProfilesSection";
import { BrowserExtensionsSection } from "../browser/BrowserExtensionsSection";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import { removeTextInstructionsCommand } from "../folderless/autoConfigureFolderlessDefaults";
import type { FolderlessThreadController } from "../folderless/useFolderlessThreadController";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";
import { CheckoutSettingsView } from "../checkout/CheckoutSettingsView";
import { CodeWorktreeSettingsSection } from "../checkout/CodeWorktreeSettingsSection";
import { UsageDashboard } from "../usage/UsageDashboard";
import { ProviderUsageHistoryWorkspace } from "../usage/ProviderUsageHistoryWorkspace";
import { TurnDiagnosticsWorkspace } from "../usage/TurnDiagnosticsWorkspace";
import type { ProviderCliInstallDriverKind, ProviderInstance } from "@octant/contracts";
import type { LocalUsageHistoryClient } from "@octant/client-runtime/provider-usage-history-client";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { UsageClient } from "@octant/client-runtime/usage-client";
import {
  createProviderUsageLimitsClient,
  type ProviderUsageLimitsClient,
} from "@octant/client-runtime/provider-usage-limits-client";
import { DiagnosticsExportControl } from "../support/DiagnosticsExportControl";
import { SupportBundleControl } from "../support/SupportBundleControl";
import { JournalGrowthTable } from "../support/JournalGrowthTable";
import type { DiagnosticsExportClient } from "@octant/client-runtime/diagnostics-export-client";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import { CompactionSettings } from "../settings/CompactionSettings";
import type { HostControlClient } from "@octant/client-runtime/host-control-client";
import {
  createHostUpdateClient,
  type HostUpdateClientOptions,
} from "@octant/client-runtime/host-update-client";
import type { PersonMemoryClient } from "@octant/client-runtime/person-memory-client";
import type { OctantInstructionsClient } from "@octant/client-runtime/octant-instructions-client";
import {
  OctantInstructionsSettings,
  type SavedForTextThreads,
} from "../settings/OctantInstructionsSettings";
import type { ProtectedFilesClient } from "@octant/client-runtime/protected-files-client";
import type { BlockedToolsClient } from "@octant/client-runtime/blocked-tools-client";
import type { ArchivedWorktreesClient } from "@octant/client-runtime/archived-worktrees-client";
import type { DiskCleanupClient } from "@octant/client-runtime/disk-cleanup-client";
import type { SafeNetworksClient } from "@octant/client-runtime/safe-networks-client";
import type { HostFederationLifecycle } from "@octant/client-runtime/host-federation-lifecycle";
import type {
  FederatedHostTransportSlot,
  HostFederationTransports,
} from "@octant/client-runtime/host-federation-transports";
import type { ProviderCloudSessionClient } from "@octant/client-runtime/provider-cloud-session-client";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GitlabClient } from "@octant/client-runtime/gitlab-client";
import type { IntegrationClient } from "@octant/client-runtime/integration-client";
import {
  HostDataMapSection,
  HostDataSettingsSection,
  HostSettingsSection,
  type PrivacyTarget,
} from "../host/HostSettingsSection";
import { BrowserUploadsAndDownloadsSettings } from "../browser/BrowserUploadsAndDownloadsSettings";
import type { AgentGrantClient } from "@octant/client-runtime/agent-grant-client";
import { SecretStoresClientContext } from "../settings/SecretStoresClientContext";
import { SecretStoresSettingsSection } from "../settings/SecretStoresSettingsSection";
import { AutomaticModelSettings } from "../settings/AutomaticModelSettings";
import { PersonMemorySettings } from "../settings/PersonMemorySettings";
import { TodoListHostSettings } from "../todos/TodoListHostSettings";
import { LimitsSettingsPage } from "../settings/LimitsSettingsPage";
import { PermissionsSettingsPage } from "../settings/PermissionsSettingsPage";
import { ArchivedWorktreesSettings } from "../settings/ArchivedWorktreesSettings";
import { CleanedUpWorktreesSettings } from "../settings/CleanedUpWorktreesSettings";
import { HostWorktreesSettings } from "../settings/HostWorktreesSettings";
import { XcodeBuildDataSettings } from "../settings/XcodeBuildDataSettings";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import type { ReplicaMembershipClient } from "@octant/client-runtime/replica-membership-client";
import type { ReplicaStoreSettingsClient } from "@octant/client-runtime/replica-store-settings-client";
import type { SecretStoresClient } from "@octant/client-runtime/secret-stores-client";
import type { ProviderToolingClient } from "@octant/client-runtime/provider-tooling-client";
import type { ShieldServersClient } from "@octant/client-runtime/shield-servers-client";
import type { ServerProjectsClient } from "@octant/client-runtime/server-projects-client";
import type { ServerProjectRelayedPreviewOpener } from "../settings/ServerProjectPreviewTunnel";
import type { ReplicaSyncStatusClient } from "@octant/client-runtime/replica-sync-status-client";
import { AutomationNotificationSettings } from "../host/AutomationNotificationSettings";
import { PhoneNotificationSettings } from "../host/PhoneNotificationSettings";
import { DesktopNotificationSettings } from "../settings/DesktopNotificationSettings";
import { useHostFederationStack } from "../host/useHostFederationLifecycle";
import {
  type SettingsNativeCapabilities,
  type SettingsSectionEntry,
  filterSectionsForNavigator,
  findSection,
  findSetting,
  isSettingAvailable,
  listAvailableSections,
  withoutAbsentContributions,
  searchSettings,
  settingId,
} from "../settings/registry";
import { octantSettingsRegistry, withoutHarnessPage } from "../settings/octantSettingsRegistry";
import { settingsPath } from "../settings/settingsPages";
import { currentSettingsLink } from "../settings/movedSettings";
import {
  AgentAutomationSettings,
  AgentWaitSettings,
  BrowserCaptureLimitSettings,
  CoordinatorsPerProjectSetting,
} from "../settings/OctantLimitsSettings";
import { StalledTurnSettings } from "../settings/StalledTurnSettings";
import { ThreadsSettings } from "../settings/ThreadsSettings";
import { KeybindingSettings } from "../keybindings/KeybindingSettings";
import { NavigatorAssistantSettingsView } from "../settings/NavigatorAssistantSettingsView";
import { VoiceSettingsView } from "../settings/VoiceSettingsView";
import { ImageGenerationSettingsView } from "../settings/ImageGenerationSettingsView";
import { VideoGenerationSettingsView } from "../settings/VideoGenerationSettingsView";
import type { AddEndpointLinks, EndpointOpening } from "../settings/harness/AddProviderFlow";
import type { OctantHarnessControl } from "../settings/harness/harnessPage";
import { OctantHarnessSettings } from "../settings/harness/OctantHarnessSettings";
import { useHarnessAmongProviders } from "../settings/harness/useHarnessAmongProviders";
import { useLocalHarnessControl } from "../settings/harness/useLocalHarnessControl";
import { ComputerUseSettingsView } from "../settings/ComputerUseSettingsView";
import { WebSearchSettingsView } from "../settings/WebSearchSettingsView";
import { DesktopLeaseSettings } from "../settings/DesktopLeaseSettings";
import { DesktopSpendCapSettings } from "../settings/DesktopSpendCapSettings";
import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import { GlassSettings, glassAreaOf } from "../settings/GlassSettings";
import { ManagedToolsSettingsView } from "../settings/ManagedToolsSettingsView";
import { UserProfileSettingsView } from "../profile/UserProfileSettingsView";
import {
  ScopeIndicator,
  SettingAnchor,
  SettingRow,
  SettingsEmptyRow,
  SettingsFold,
  SettingsLinkedSetting,
  SettingsLinkedWhole,
  SettingsOutlineRegistration,
  SettingsPageScope,
  SettingsSection,
  SettingsState,
  type SettingsOutlineEntry,
} from "../settings/primitives";
import {
  resolveSidebarRowLayouts,
  sidebarRowLayoutHasField,
  sidebarRowPropertiesFromLayouts,
} from "@octant/domain";
import { SidebarRowDetailsSettings } from "../settings/SidebarRowDetailsSettings";
import { ThreadGroupsSettings } from "../settings/ThreadGroupsSettings";
import type { FolderSettingsController } from "../folder/useFolderSettings";
import { AppBackgroundSettings } from "../settings/AppBackgroundSettings";
import type { BackgroundImageLibrary } from "../settings/PhotoTiles";
import { SettingsLinkNotShown } from "../settings/SettingsLinkNotShown";
import { SettingsSearchResults, searchResultLink } from "../settings/SettingsSearchResults";
import { isApplePlatform, thisComputerName, useHostPlatform } from "../platform";
import { settingsPageScope } from "../settings/pageScope";
import { useSettingsRoute } from "../settings/useSettingsRoute";
import { StorageHostContext } from "../storage/storageHost";
import { StorageSettings } from "../settings/StorageSettings";
import { CloudDocumentSettings } from "../settings/CloudDocumentSettings";
import { ExtensionsSettingsView } from "../extensions/ExtensionsSettingsView";
import { McpServersSettings } from "../extensions/McpServersSettings";
import { providersRunningAsThemselves } from "../extensions/mcpServerList";
import { ProviderToolingPanel } from "../extensions/ProviderToolingPanel";
import type { ThemeController } from "../theme/useThemeController";
import type { AgentRunSettingsClient } from "@octant/client-runtime/agent-run-settings-client";
import {
  AgentRunSettingsPanel,
  CoordinatorPlaybookSettings,
} from "../agents/AgentRunSettingsPanel";
import { OrchestrationRolesAndFlows } from "../reviewFlows/OrchestrationRolesAndFlows";
import type { ReviewFlowsRecordClient } from "../reviewFlows/useReviewFlowsRecord";
import { modelRolePickerGroups, modelRoleProviderOptions } from "../harness/modelRoleOptions";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { LOCAL_HOST_ID } from "@octant/contracts";
import type { AutomationNotificationClient } from "@octant/client-runtime/automation-notification-client";
import { ResetTheme, ThemeAppearanceEditor } from "../theme/ThemeAppearanceEditor";
import { AppUpdateSettings } from "../settings/AppUpdateSettings";
import { BrowserCapturesSetting } from "../settings/BrowserCapturesSetting";
import { DataFolderSettings } from "../settings/DataFolderSettings";
import { BackgroundHostSettings } from "../settings/BackgroundHostSettings";
import {
  BuiltInIntegrationsSection,
  BuiltInWorkspacesSection,
} from "../settings/BuiltInFeatureSwitches";
import {
  PackageDownloadDisclosure,
  PackageDownloadSettings,
} from "../settings/PackageDownloadSettings";
import { OpenInApplicationSettings } from "../settings/OpenInApplicationSettings";
import { computersPartsAhead } from "../settings/computersParts";
import { SettingsPageBarPlace } from "../settings/SettingsPageBar";
import {
  SettingsOwnParts,
  useSettingsOwnParts,
  type SettingsOwnPart,
  type SettingsOwnPartsFrame,
} from "../settings/SettingsPageTabs";
import { SkillFolderSettingsPanel } from "../settings/SkillFolderSettings";
import { ProviderUsageLimitsPanel } from "../usage/ProviderUsageLimitsPanel";
import {
  hubAdministrationOf,
  remoteAccessAdministrationOf,
  type OctantHostBridge,
} from "./hostBridge";
import { providerSettingsViewProps } from "../providers/providerSettingsViewProps";
import { ProviderAdvancedSettings } from "../providers/ProviderAdvancedSettings";
import type { ProviderKeyHost } from "../providers/providerKeyHost";
import type {
  ProviderOAuthCommand,
  ProviderOAuthCommandResult,
} from "../providers/ProviderOAuthSignIn";
import type { ExternalUrlHost } from "./openExternalUrl";
import {
  ProviderComputerPicker,
  type ProviderComputerPickerProps,
  usePairedProviderComputers,
} from "../settings/ProviderComputerPicker";
import { ApplicationIdentity } from "./ApplicationIdentity";
import { SettingsPages } from "./SettingsPages";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { TerminalSettings } from "../checkout/TerminalSettings";
import "../styles/settings.css";
import "../styles/settings-specialty.css";
import { pageGround } from "../theme/pageGround";
import { useAskedContrast, useIncreasedContrast } from "../theme/ThemeSettingsProvider";
import { useMediaQueryMatches } from "../theme/useMediaQueryMatches";
import "../styles/extensions-settings.css";
import "../styles/extension-library.css";
import "../settings/system-settings.css";
import "../settings/computers-settings.css";

// The paired browser's sections are loaded from here too: they are made of this
// view's own parts, and a second lazy entry over the same parts splits them
// into more chunks and grows the first load.
import {
  RemoteComputerPreferences,
  RemoteNavigatorSettings,
  RemoteOrchestrationSettings,
  SettingsProblem,
} from "../remote/RemoteHostParitySections";
import { pairedHarnessControl, RemoteHarnessSettings } from "../remote/RemoteHarnessSettings";
import { useRemoteShellSettings } from "../remote/useRemoteShellSettings";
export { RemoteComputerPreferences, RemoteHarnessSettings };
export { RemoteHostPermissions } from "../remote/RemoteHostPermissions";
export {
  RemoteHostAutomaticModels,
  RemoteHostOrchestration,
  RemoteHostSyncAndMirror,
} from "../remote/RemoteHostParitySections";
export { RemoteProviderTooling } from "../remote/RemoteProviderTooling";

// The public entrance's page and its screens load only when it is opened.
const LazyPublicEntranceSettings = lazy(() => import("../host/PublicEntranceSettingsSection"));
const LazyComputersSettingsPage = lazy(() => import("./ComputersSettingsPage"));
// Remote provider setup clients load only after the person picks a paired computer.
const LazyRemoteComputerProviderScope = lazy(async () => ({
  default: (await import("../settings/RemoteComputerProviders")).RemoteComputerProviderScope,
}));

export interface SettingsViewProps {
  readonly cloudDocumentSetupClient?: CloudDocumentSetupClient;
  readonly offerEnvFileCloning?: boolean;
  readonly pickSkillFolder?: () => Promise<string | undefined>;
  readonly pickWorktreeFolder?: () => Promise<string | undefined>;
  readonly folderlessThreadController?: FolderlessThreadController;
  /** Work's defaults for new threads; absent where no Work host is reachable. */
  readonly folderSettings?: FolderSettingsController;
  readonly checkoutThreadController?: CheckoutThreadController;
  readonly nativeBoundsAvailable: boolean;
  /** Leaves Settings for what it covers, on an Escape nothing inside had a use for. */
  readonly onBack?: () => void;
  /**
   * Counts the times Settings came on screen. It stays mounted behind another
   * place while a form in it holds unsaved text, so coming back is not a mount.
   */
  readonly visit?: number;
  /** The page last shown in this window, kept by the window; none while the index shows. */
  readonly lastPage?: RefObject<SettingsSectionId | undefined>;
  /** Resolves false when the layout could not be reset. */
  readonly onResetLayout: () => void | Promise<boolean>;
  /** Puts back the panes the last reset replaced; `false` when not all of them came back. */
  readonly onUndoLayoutReset?: () => Promise<boolean>;
  readonly onResetNativeBounds: () => void;
  readonly onSearchChange: (value: string) => void;
  /** May resolve to whether the host accepted the patch; a void result is read as accepted. */
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => Promise<boolean> | boolean | void;
  /** Why the host refused the last change outright; undefined when it may be made again. */
  readonly readSettingsRefusal?: () => string | undefined;
  readonly search: string;
  readonly settings: ShellSettings;
  readonly sidebarVibrancySupported: boolean;
  /** Why Glass is off while it is chosen: "Glass is off because …". */
  readonly glassOffNote?: string;
  /** This window cannot draw Glass whatever is chosen; `glassOffNote` says why. */
  readonly glassUnavailable?: boolean;
  readonly hostBridge?: OctantHostBridge;
  /**
   * Implemented setting ids. Kept as a stable contract of what is implemented;
   * the registry is the source of truth for rendering and search.
   */
  readonly providerController?: ProviderController;
  readonly discoveryController?: DiscoveryController;
  readonly usageClient?: UsageClient;
  readonly checkoutProjects?: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  /** Whether the sidebar has Issues and Linear to draw now; absent where nothing can tell. */
  readonly githubIssuesReadAvailable?: boolean;
  readonly linearIssuesRead?: boolean;
  readonly providerUsageLimitsClient?: ProviderUsageLimitsClient;
  readonly localUsageHistoryClient?: LocalUsageHistoryClient;
  /** Leaves Settings for a thread a Usage or Diagnostics row names. */
  readonly onOpenUsageSubject?: (subjectType: string, subjectId: string) => void;
  readonly diagnosticsExportClient?: DiagnosticsExportClient;
  readonly hostControlClient?: HostControlClient;
  readonly hostUpdatePort?: HostUpdateClientOptions;
  /** Settings › Browser › Browser profiles; absent where the host keeps none. */
  readonly browserAutomationClient?: Pick<
    BrowserAutomationClient,
    "manageExtensions" | "manageFlows" | "manageProfiles"
  >;
  /** Settings › Permissions › Protected files; absent where the host publishes no list. */
  readonly protectedFilesClient?: ProtectedFilesClient;
  /** The host's new-device alerts, read and cleared from this window. */
  readonly newDeviceAlertsClient?: NewDeviceAlertsClient;
  /** Access activity and change notices, with the change feed's revisions for each. */
  readonly accessActivity?: AccessActivitySettings;
  readonly blockedToolsClient?: BlockedToolsClient;
  readonly sandboxRestrictionsClient?: SandboxRestrictionsClient;
  readonly sandboxInitialScope?:
    | import("@octant/contracts/sandbox-policy").SandboxRestrictionsScope
    | undefined;
  readonly sandboxScopes?: ReadonlyArray<SandboxSettingsScope>;
  readonly archivedWorktreesClient?: ArchivedWorktreesClient;
  readonly diskCleanupClient?: DiskCleanupClient;
  readonly personMemoryClient?: PersonMemoryClient;
  /** Settings › Agent instructions: your instructions for Octant. */
  readonly octantInstructionsClient?: OctantInstructionsClient;
  /** Settings › Computers & devices › Public links; absent where the host has no such surface. */
  readonly canvasClient?: Pick<CanvasClient, "publicLinkSettings" | "setPublicLinkSettings">;
  /** Settings › Computer use › the monthly cap for desktops that bill; absent where the host has no route to it. */
  readonly desktopPaneClient?: Pick<DesktopPaneClient, "request">;
  /** Settings › Computers & devices › Sync on this host; absent off it, where store setup is not offered. */
  readonly replicaStoreSettingsClient?: ReplicaStoreSettingsClient;
  /** Absent off the host: linking a secret store and pointing a key at it are host authority. */
  /** Settings › Permissions › Safe networks; absent where the host has no such route. */
  readonly safeNetworksClient?: SafeNetworksClient;
  readonly secretStoresClient?: SecretStoresClient;
  /** Settings › Computers & devices › Your servers; absent off this computer. */
  readonly shieldServersClient?: ShieldServersClient;
  /** Settings › Claude and Codex; absent off this computer. */
  readonly providerToolingClient?: ProviderToolingClient;
  /** Checkout Projects on a registered server; absent off this computer. */
  readonly serverProjectsClient?: ServerProjectsClient;
  /** Agent grants for Settings › Computers & devices › Agent access, from any window. */
  readonly agentGrantClient?: AgentGrantClient;
  /** The local server's address, which Agent access offers an app to sign in at. */
  readonly serverUrl?: string;
  readonly projectTerminalClient?: ProjectTerminalClient;
  readonly projectActionStoragePrefix?: string;
  readonly checkoutProjectId?: ProjectId | undefined;
  readonly folderProjectId?: ProjectId | undefined;
  readonly onOpenServerProject?: (project: ServerProject) => void;
  readonly onOpenWorkflowHistory?: () => void;
  readonly onOpenRelayedServerProjectPreview?: ServerProjectRelayedPreviewOpener;
  /** Creating, joining, and revoking on this host; absent off it. */
  readonly replicaMembershipClient?: ReplicaMembershipClient;
  /** Read-only sync status, used when this client is not on the host. */
  readonly replicaSyncStatusClient?: ReplicaSyncStatusClient;
  /** The host's folder browser, for choosing a synced folder. */
  readonly folderBrowseClient?: Pick<FolderBrowseClient, "browse">;
  readonly folderThreads?: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly projectConversation?: true;
  }>;
  readonly hostFederationLifecycle?: HostFederationLifecycle;
  readonly hostFederationTransports?: HostFederationTransports;
  readonly githubClient?: GithubClient;
  readonly gitlabClient?: GitlabClient;
  readonly integrationClient?: IntegrationClient;
  readonly linearProjects?: ReadonlyArray<import("@octant/contracts").ProjectSummary>;
  readonly onProjectLinearTargetChange?: (
    projectId: ProjectId,
    target: import("@octant/contracts").ProjectLinearTarget | null,
  ) => Promise<boolean>;
  readonly extensionClient?: ExtensionClient;
  /** Project names by Project id, to head the remembered tool approvals. */
  readonly projectNames?: ReadonlyMap<string, string>;
  readonly pickLocalPluginFolder?: () => Promise<
    Readonly<{ receiptId: string; displayName: string }> | undefined
  >;
  /**
   * Optional deep link applied on mount. Other app surfaces request a deep link
   * through the shell controller's `openSettings(section, setting?)`.
   */
  readonly initialDeepLink?: SettingsDeepLink | undefined;
  readonly pendingDeepLink?: SettingsDeepLink | undefined;
  readonly onDeepLinkApplied?: () => void;
  readonly themeController?: ThemeController;
  /** The host's photo library for the welcome background; absent on hosts without one. */
  readonly backgroundImageLibrary?: BackgroundImageLibrary;
  readonly agentRunSettingsClient?: AgentRunSettingsClient;
  readonly nativeHarnessClient?: NativeHarnessClient;
  /** Stands in for this computer's review flows client, which the page otherwise makes itself. */
  readonly reviewFlowsClient?: ReviewFlowsRecordClient;
  readonly automationNotificationClient?: AutomationNotificationClient;
  /**
   * Stand-in override for first-party plugin effectiveness. Production uses
   * the bundled catalog default; tests pass a map to prove a disabled
   * settings-section contribution disappears.
   */
  readonly effectivePlugins?: ReadonlyMap<FirstPartyPluginComponentId, boolean>;
}

const NO_PROJECT_NAMES: ReadonlyMap<string, string> = new Map();

const SECTION_LABELS: Readonly<Partial<Record<SettingsSectionId, string>>> = Object.fromEntries(
  octantSettingsRegistry.sections.map((s) => [s.id, s.label]),
);

/** Where each section is found, as a search's results name the place. */
const SECTION_PATHS: Readonly<Partial<Record<SettingsSectionId, string>>> = Object.fromEntries(
  octantSettingsRegistry.sections.map((s) => [s.id, settingsPath(s.id) ?? s.label]),
);

const HOST_SECTION = (): SettingsSectionEntry => findSection(octantSettingsRegistry, "host")!;

/** What an Escape closes before it reaches the page: an open menu or list, and an editor's own widgets. */
const ESCAPE_OWNERS =
  '[aria-haspopup][aria-expanded="true"], [role="combobox"][aria-expanded="true"], .monaco-editor';

/**
 * Whether a column is drawn. The stylesheet alone decides when there is room
 * for two (from the width Settings has, never the window's), so the page asks
 * it instead of measuring the same thing a second time.
 */
function isDrawn(column: HTMLElement | null): boolean {
  return column !== null && getComputedStyle(column).display !== "none";
}

/** Whether a control is still there to be used: on the page, and in nothing that is hidden. */
function isShown(control: HTMLElement): boolean {
  for (let at: HTMLElement | null = control; at !== null; at = at.parentElement) {
    if (!isDrawn(at)) return false;
  }
  return control.isConnected;
}

/** The name a setting has in search, on whichever page holds it. */
function settingLabel(
  sections: ReadonlyArray<SettingsSectionEntry>,
  settingId: SettingsSettingId | undefined,
): string | undefined {
  if (settingId === undefined) return undefined;
  for (const section of sections) {
    const found = findSetting(section, settingId);
    if (found !== undefined) return found.label;
  }
  return undefined;
}

/** What the host kept of the instructions once saved for text threads, and how to remove it. */
function savedForTextThreads(
  controller: FolderlessThreadController | undefined,
): SavedForTextThreads | undefined {
  const settings = controller?.bootstrap?.settings;
  if (controller === undefined || settings === undefined) return undefined;
  const text = settings.defaultPersonalityInstructions;
  return text === UNSENT_TEXT_INSTRUCTIONS
    ? undefined
    : { text, onRemove: () => controller.updateSettings(removeTextInstructionsCommand(settings)) };
}

export function SettingsView(props: SettingsViewProps) {
  const capabilities: SettingsNativeCapabilities = {
    storageAvailable: useContext(StorageHostContext) !== undefined,
    nativeBoundsAvailable: props.nativeBoundsAvailable,
    sidebarVibrancySupported: props.sidebarVibrancySupported,
    envFileCloningOffered:
      props.offerEnvFileCloning === true && (props.checkoutProjects?.length ?? 0) > 0,
    worktreeListsAvailable: props.archivedWorktreesClient !== undefined,
    diskCleanupAvailable: props.diskCleanupClient !== undefined,
    cloudDocumentsAvailable:
      props.extensionClient !== undefined &&
      props.cloudDocumentSetupClient !== undefined &&
      props.hostBridge?.openBrowserExternal !== undefined,
  };
  const hostEffectivePlugins = useFirstPartyPluginsEffective();
  const effectivePlugins = props.effectivePlugins ?? hostEffectivePlugins;
  const availableSections = withoutAbsentContributions(
    listAvailableSections(octantSettingsRegistry, capabilities).map((section) =>
      section.id === "limits" && !props.settings.workflowsEnabled
        ? {
            ...section,
            settings: section.settings.filter((row) => !row.id.startsWith("workflow-")),
          }
        : section,
    ),
    (contributedSection) => isSettingsSectionAvailable(contributedSection, effectivePlugins),
  );
  // Integrations draws the section each enabled plugin contributes, in the
  // order the page registers their rows.
  const integrationEntryPoints = useMemo(() => {
    const contributed = new Set(
      availableSections
        .find((section) => section.id === "integrations")
        ?.settings.flatMap((setting) => setting.contributedSection ?? []),
    );
    return [...contributed].flatMap(
      (sectionId) =>
        resolveSettingsSectionContribution(sectionId, effectivePlugins)?.entryPoint ?? [],
    );
  }, [availableSections, effectivePlugins]);
  const harnessListed = octantHarnessPageListed(
    props.settings,
    props.providerController?.instances ?? [],
  );
  const featuresShown = {
    workflows: props.settings.workflowsEnabled,
    // Whether the computer keeps an endpoint is known once its providers are
    // read, and a link that comes before that is most likely about one.
    harness: harnessListed || props.providerController?.status === "loading",
  };
  const route = useSettingsRoute({
    availableSections,
    capabilities,
    registry: octantSettingsRegistry,
    ...(props.initialDeepLink === undefined
      ? {}
      : { initialDeepLink: currentSettingsLink(props.initialDeepLink, featuresShown) }),
    initialSection: props.lastPage?.current,
  });
  // A page that is open stays in the list, also where the list leaves it out
  // until its feature is on.
  const listedSections =
    harnessListed || route.activeSection === "harness"
      ? availableSections
      : withoutHarnessPage(availableSections);
  const contentRef = useRef<HTMLElement>(null);
  const previousSection = useRef(route.activeSection);
  const pendingDeepLink = props.pendingDeepLink;
  // Where there is room for one column, the page list is an index and a page
  // replaces it. With room for both this says nothing.
  const [indexShown, setIndexShown] = useState(
    props.initialDeepLink === undefined &&
      pendingDeepLink === undefined &&
      props.lastPage?.current === undefined,
  );
  if (pendingDeepLink !== undefined && indexShown) setIndexShown(false);
  // Beside the sidebar the list stands in it, where the threads were.
  const listPlace = useSettingsListPlace();
  const frame = useRef<HTMLElement>(null);
  const listColumn = useRef<HTMLDivElement>(null);
  const pageColumn = useRef<HTMLDivElement>(null);
  const listTitle = useRef<HTMLHeadingElement>(null);
  const pageTitle = useRef<HTMLHeadingElement>(null);
  const [barPlace, setBarPlace] = useState<HTMLElement | null>(null);
  const navigationScroll = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  // What has the keyboard of the things a change of columns moves or takes away:
  // the list, and the bar with the parts as tabs and the way back.
  const keyboard = useRef<HTMLElement | null>(null);
  const followKeyboard = {
    onBlur: (event: FocusEvent<HTMLElement>) => {
      // One that loses it by going out of sight is not done with it.
      if (isShown(event.target)) keyboard.current = null;
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      keyboard.current = event.target;
    },
  };
  // Beside the page the list has the open page's parts under its row. Where the
  // two take turns they are tabs in the page's bar.
  const [listBeside, setListBeside] = useState(true);
  const isListBeside = () =>
    [listColumn, navigationScroll, pageColumn].every((column) => isDrawn(column.current));
  const readColumns = useEffectEvent(() => {
    // Kept behind another place, Settings is as it was when it was last seen.
    if (frame.current?.closest("[hidden]") == null) setListBeside(isListBeside());
  });
  useLayoutEffect(() => {
    readColumns();
    if (frame.current === null || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => readColumns());
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, [listPlace]);
  // A model endpoint's detail sub-page, which brings its own heading.
  const [harnessEndpoint, setHarnessEndpoint] = useState<string>();
  // The endpoint Octant Harness's page opens on, when another page led to it.
  const [endpointOpening, setEndpointOpening] = useState<EndpointOpening>();
  if (endpointOpening !== undefined && route.activeSection !== "harness") {
    setEndpointOpening(undefined);
  }
  // A Provider catalog entry's setup sub-page, which brings its own heading.
  const [catalogEntry, setCatalogEntry] = useState<string>();
  // Usage draws its rows under one of its tabs alone.
  const [usageRowsShown, setUsageRowsShown] = useState(true);
  // Two parts of Notifications draw their row once it is read.
  const [phoneRowShown, setPhoneRowShown] = useState(false);
  const [automationRowShown, setAutomationRowShown] = useState(false);
  const stackTransports = useHostFederationStack()?.transports;
  const federationTransports = props.hostFederationTransports ?? stackTransports;
  const { localLabel: localProviderComputerLabel, remoteSlots: remoteProviderComputers } =
    usePairedProviderComputers(federationTransports);
  const [selectedProviderHostId, setSelectedProviderHostId] = useState(() => String(LOCAL_HOST_ID));
  const effectiveProviderHostId = remoteProviderComputers.some(
    (slot) => String(slot.hostId) === selectedProviderHostId,
  )
    ? selectedProviderHostId
    : String(LOCAL_HOST_ID);
  const selectedRemoteProviderHost = COMPUTER_SECTIONS.has(route.activeSection)
    ? remoteProviderComputers.find((slot) => String(slot.hostId) === effectiveProviderHostId)
    : undefined;
  const selectProviderHost = useCallback((hostId: string) => {
    setSelectedProviderHostId(hostId);
    setHarnessEndpoint(undefined);
    setCatalogEntry(undefined);
  }, []);
  // What Computers & devices and Usage are read in: the parts each last said it
  // has, and the one that is open. Another page opens on its first, and so does
  // this one the next time.
  const [ownParts, setOwnParts] = useState<
    ReadonlyMap<SettingsSectionId, ReadonlyArray<SettingsOwnPart>>
  >(new Map());
  const [openOwnPart, setOpenOwnPart] = useState<{
    readonly section: SettingsSectionId;
    readonly id: string | undefined;
  }>();
  const partsPage = route.activeSection;
  if (openOwnPart !== undefined && openOwnPart.section !== partsPage) setOpenOwnPart(undefined);
  const activePart = openOwnPart?.section === partsPage ? openOwnPart.id : undefined;
  const onOwnParts = useCallback(
    (parts: ReadonlyArray<SettingsOwnPart>) =>
      setOwnParts((current) => new Map(current).set(partsPage, parts)),
    [partsPage],
  );
  const onOpenOwnPart = useCallback(
    (id: string) => setOpenOwnPart({ section: partsPage, id }),
    [partsPage],
  );
  const ownPartsFrame = useMemo<SettingsOwnPartsFrame>(
    () => ({ open: activePart, onOpen: onOpenOwnPart, onParts: onOwnParts }),
    [activePart, onOpenOwnPart, onOwnParts],
  );
  const openPart = (sectionId: SettingsSectionId, part?: string) => {
    route.openSection(sectionId);
    setOpenOwnPart({ section: sectionId, id: part });
  };
  // Each names its page, since a page kept for its unsaved text still stands
  // behind the one in front.
  const [outline, setOutline] = useState<
    ReadonlyArray<SettingsOutlineEntry & { readonly page: SettingsSectionId }>
  >([]);
  const outlinedPage = route.activeSection;
  const registerSection = useCallback(
    (entry: SettingsOutlineEntry) => {
      setOutline((current) =>
        [
          ...current.filter((other) => other.element !== entry.element),
          { ...entry, page: outlinedPage },
        ].sort((left, right) =>
          left.element.compareDocumentPosition(right.element) & Node.DOCUMENT_POSITION_FOLLOWING
            ? -1
            : 1,
        ),
      );
      return () =>
        setOutline((current) => current.filter((other) => other.element !== entry.element));
    },
    [outlinedPage],
  );
  const { saved, markedRow, acknowledge, rowEvents } = useSettingsSaved();
  // Handlers keep one identity across renders so a section that lists
  // `onSettingsChange` as an effect dependency does not re-run on every save.
  const latestSettingsChange = useRef(props.onSettingsChange);
  const readRefusal = useRef(props.readSettingsRefusal);
  const shownPage = useRef(route.activeSection);
  useEffect(() => {
    latestSettingsChange.current = props.onSettingsChange;
    readRefusal.current = props.readSettingsRefusal;
    shownPage.current = route.activeSection;
  }, [props.onSettingsChange, props.readSettingsRefusal, route.activeSection]);
  // The page whose last change the host did not take, and why when it refused it.
  const [unsaved, setUnsaved] = useState<{
    readonly page: SettingsSectionId;
    readonly refusal: string | undefined;
    /** The row that asked says so itself, on a page so long that its top is out of sight. */
    readonly saidByRow: boolean;
  }>();
  const onSettingsChange = useCallback(
    (patch: Partial<ShellSettings>): SettingsWriteResult => {
      const page = shownPage.current;
      const written = latestSettingsChange.current(patch);
      if (!(written instanceof Promise)) return acknowledge(written);
      return acknowledge(
        written.then((accepted) => {
          setUnsaved(
            accepted
              ? undefined
              : {
                  page,
                  refusal: readRefusal.current?.(),
                  saidByRow: page === "harness" && patch.octantHarness !== undefined,
                },
          );
          return accepted;
        }),
      );
    },
    [acknowledge],
  );
  const harness = useLocalHarnessControl({
    settings: props.settings,
    save: onSettingsChange,
    providers: props.providerController,
    readRefusal: props.readSettingsRefusal,
  });
  const sourceThemeController = props.themeController;
  const themeController = useMemo(
    () =>
      sourceThemeController === undefined
        ? undefined
        : {
            ...sourceThemeController,
            apply: () => acknowledge(sourceThemeController.apply()),
            applyPatch: (patch: Parameters<ThemeController["applyPatch"]>[0]) =>
              acknowledge(sourceThemeController.applyPatch(patch)),
            reset: () => {
              sourceThemeController.reset();
              acknowledge(undefined);
            },
          },
    [acknowledge, sourceThemeController],
  );
  // What the thread pages keep on the host answers with the same mark, a field
  // that saves as it loses focus included.
  const sourceCheckoutThreadController = props.checkoutThreadController;
  const checkoutThreadController = useMemo(
    () =>
      sourceCheckoutThreadController === undefined
        ? undefined
        : {
            ...sourceCheckoutThreadController,
            updateSettings: (
              ...change: Parameters<typeof sourceCheckoutThreadController.updateSettings>
            ) => acknowledge(sourceCheckoutThreadController.updateSettings(...change)),
          },
    [acknowledge, sourceCheckoutThreadController],
  );
  const sourceFolderlessThreadController = props.folderlessThreadController;
  const folderlessThreadController = useMemo(
    () =>
      sourceFolderlessThreadController === undefined
        ? undefined
        : {
            ...sourceFolderlessThreadController,
            updateSettings: (
              ...change: Parameters<typeof sourceFolderlessThreadController.updateSettings>
            ) => acknowledge(sourceFolderlessThreadController.updateSettings(...change)),
          },
    [acknowledge, sourceFolderlessThreadController],
  );
  const sourceFolderSettings = props.folderSettings;
  const folderSettings = useMemo(
    () =>
      sourceFolderSettings === undefined
        ? undefined
        : {
            ...sourceFolderSettings,
            update: (...change: Parameters<typeof sourceFolderSettings.update>) =>
              acknowledge(sourceFolderSettings.update(...change)),
          },
    [acknowledge, sourceFolderSettings],
  );
  const savingProps: SettingsViewProps = {
    ...props,
    onSettingsChange,
    ...(themeController === undefined ? {} : { themeController }),
    ...(checkoutThreadController === undefined ? {} : { checkoutThreadController }),
    ...(folderlessThreadController === undefined ? {} : { folderlessThreadController }),
    ...(folderSettings === undefined ? {} : { folderSettings }),
  };

  const { activeSection, clearFocus } = route;
  const lastPage = props.lastPage;
  useEffect(() => {
    if (lastPage !== undefined) lastPage.current = indexShown ? undefined : activeSection;
  }, [activeSection, indexShown, lastPage]);

  const arrive = useEffectEvent(() => {
    // A page seen beside the list is the page a narrower Settings goes on showing.
    if (isListBeside()) setIndexShown(false);
    // A link to one setting puts focus on its row, and so does one to a page
    // that is a part of another now.
    const link = pendingDeepLink ?? props.initialDeepLink;
    if (link !== undefined && currentSettingsLink(link, featuresShown).setting !== undefined)
      return;
    clearFocus();
    // In one column the title takes it, so a phone's keyboard stays down.
    const landing = !isDrawn(pageColumn.current)
      ? listTitle
      : isDrawn(listColumn.current)
        ? searchInput
        : pageTitle;
    landing.current?.focus({ preventScroll: true });
  });
  useEffect(() => arrive(), [props.visit]);

  /**
   * Shows a page. Where what was pressed is gone with it (the list in one
   * column, a search's results at any width) the page's title takes focus,
   * unless a linked setting on the page has it already.
   */
  const showPage = (open: () => void) => {
    flushSync(() => {
      setIndexShown(false);
      open();
    });
    const holds = (column: HTMLElement | null) =>
      isDrawn(column) && column?.contains(document.activeElement) === true;
    if (holds(listColumn.current) || holds(pageColumn.current)) return;
    pageTitle.current?.focus({ preventScroll: true });
  };
  const showIndex = () => {
    flushSync(() => setIndexShown(true));
    const row = navigationScroll.current?.querySelector<HTMLElement>('[aria-current="page"]');
    (row ?? listTitle.current)?.focus();
  };

  // Hiding or showing the sidebar moves the list to another part of the window,
  // and there, as in a window made wider or narrower, the open page's parts turn
  // from tabs to rows or back. The one that had the keyboard has it afterwards.
  useLayoutEffect(() => {
    const left = keyboard.current;
    // What the columns were just read as is drawn first.
    if (left === null || isListBeside() !== listBeside || isShown(left)) return;
    const named = [listColumn.current, pageColumn.current].flatMap((column) => [
      ...(column?.querySelectorAll<HTMLElement>(
        '.setnav-item, .settings-view__parts [role="tab"]',
      ) ?? []),
    ]);
    const same = named.find((each) => each.textContent === left.textContent && isShown(each));
    const landing = same ?? (isDrawn(listColumn.current) ? searchInput : pageTitle).current;
    landing?.focus({ preventScroll: true });
  }, [listPlace, listBeside]);

  const focusSearch = useCallback(() => {
    if (!isDrawn(listColumn.current)) flushSync(() => setIndexShown(true));
    searchInput.current?.focus();
    searchInput.current?.select();
  }, []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key.toLowerCase() !== "f" || event.shiftKey || event.altKey) return;
      if (!event.metaKey && !event.ctrlKey) return;
      // The keybindings editor is Monaco, which owns Find inside its own text.
      if (event.target instanceof Element && event.target.closest(".monaco-editor") !== null) {
        return;
      }
      // Kept behind another place, Settings has nothing to find.
      if (contentRef.current?.closest("[hidden]") != null) return;
      event.preventDefault();
      focusSearch();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [focusSearch]);

  const focusedSettingId = route.focusedSetting;
  useEffect(() => {
    if (
      focusedSettingId !== undefined &&
      !supportsRemoteSetting(route.activeSection, focusedSettingId)
    ) {
      setSelectedProviderHostId(String(LOCAL_HOST_ID));
    }
  }, [focusedSettingId, route.activeSection]);
  useEffect(() => {
    const sectionChanged = previousSection.current !== route.activeSection;
    previousSection.current = route.activeSection;
    // A focused deep link lets SettingRow scroll the requested control into
    // view. Reset only ordinary section changes, so a user never lands halfway
    // down a newly selected Settings page while deep links keep their target.
    if (!sectionChanged || route.focusedSetting !== undefined) return;
    if (contentRef.current !== null) contentRef.current.scrollTop = 0;
  }, [route.activeSection, route.focusedSetting]);
  // The page and a search's results scroll in one box. Results start at their
  // first, and a page opened from far down them at its top: a result whose row
  // this window does not draw left the page wherever the results had stood. In
  // the layout phase, so a linked row still scrolls itself into view after it.
  useLayoutEffect(() => {
    if (contentRef.current !== null) contentRef.current.scrollTop = 0;
  }, [props.search]);

  // Apply a pending deep link requested from another app surface (e.g. an
  // empty state or provider error) once, then report it consumed.
  const appliedLink = useRef<SettingsDeepLink>(undefined);
  const onDeepLinkApplied = props.onDeepLinkApplied;
  useEffect(() => {
    if (pendingDeepLink === undefined) {
      appliedLink.current = undefined;
      return;
    }
    if (appliedLink.current === pendingDeepLink) return;
    appliedLink.current = pendingDeepLink;
    // The face in the window belongs to this computer, even if a kept
    // Settings page was last editing a paired computer.
    if (pendingDeepLink.section === "navigator" && pendingDeepLink.setting === "navigator-avatar") {
      setSelectedProviderHostId(String(LOCAL_HOST_ID));
    }
    route.applyDeepLink(currentSettingsLink(pendingDeepLink, featuresShown));
    onDeepLinkApplied?.();
  }, [pendingDeepLink, route, onDeepLinkApplied]);

  // Filter synchronously against the live query so search results, section nav,
  // and match highlights stay in lockstep without flashing "No settings match".
  const hasQuery = props.search.trim() !== "";
  const navSections = filterSectionsForNavigator(listedSections, capabilities, props.search);
  const searchResults = searchSettings(listedSections, capabilities, props.search);
  // A worktree preview's page for computers has no parts.
  const computersParts =
    props.hostBridge?.worktreeFrontendReady === undefined
      ? computersPartsAhead({
          managedInOctant: props.hostBridge?.managedInOctant === true,
          publicLinks: props.canvasClient?.publicLinkSettings !== undefined,
        })
      : undefined;
  const namedWithParts = (section: SettingsSectionEntry): SettingsNavigationItem => ({
    id: section.id,
    label: section.label,
    own: ownParts.get(section.id) ?? (section.id === "remote-access" ? computersParts : undefined),
  });
  const openPage = {
    activePart,
    activeSection: route.activeSection,
    sections: listedSections.map(namedWithParts),
  };

  const handleSearchSelect = (link: SettingsDeepLink) => {
    showPage(() => {
      route.applyDeepLink(link);
      props.onSearchChange("");
    });
  };
  // A page without a Computer row is about this computer, and so is the page it
  // leads to, whichever computer the last one with a Computer row was set to.
  const followLink = (link: SettingsDeepLink) => {
    if (COMPUTER_SECTIONS.has(link.section) && !COMPUTER_SECTIONS.has(route.activeSection)) {
      selectProviderHost(String(LOCAL_HOST_ID));
    }
    route.applyDeepLink(link);
  };
  const openHarness = (opening?: EndpointOpening) =>
    showPage(() => {
      setEndpointOpening(opening);
      followLink({ section: "harness" });
    });
  // Enter usually follows the last keystroke by less than the debounce, so
  // the listed results can still be the previous query's: read the query as
  // typed instead, or a fresh search opens nothing and an edited one opens
  // the old top result.
  const openFirstResult = () => {
    const first = searchSettings(listedSections, capabilities, props.search)[0];
    if (first !== undefined) handleSearchSelect(searchResultLink(first));
  };
  const linkedPage = findSection(octantSettingsRegistry, route.activeSection);
  const linkedWhole =
    linkedPage === undefined || route.focusedSetting === undefined
      ? undefined
      : findSetting(linkedPage, route.focusedSetting)?.partOf;
  // A page says once where its settings are kept; its rows then only name a
  // place that differs (see SettingsPageScope).
  const activeSectionEntry =
    selectedRemoteProviderHost !== undefined
      ? undefined
      : availableSections.find((section) => section.id === route.activeSection);
  const activePageScope =
    activeSectionEntry === undefined
      ? undefined
      : settingsPageScope({
          ...activeSectionEntry,
          settings: activeSectionEntry.settings.filter(
            (row) =>
              isSettingAvailable(row, capabilities) &&
              isRowDrawnHere(row.id, props, {
                phone: phoneRowShown,
                automation: automationRowShown,
              }) &&
              (usageRowsShown || !USAGE_PREFERENCE_IDS.has(row.id)),
          ),
        });
  const activeSectionScope = activePageScope?.scope;
  const otherComputer =
    selectedRemoteProviderHost === undefined
      ? undefined
      : route.activeSection === "threads"
        ? `Thread rules on ${selectedRemoteProviderHost.displayName}.`
        : `${SECTION_LABELS[route.activeSection]} on ${selectedRemoteProviderHost.displayName}.`;
  const subPage = hasQuery
    ? undefined
    : route.activeSection === "harness"
      ? harnessEndpoint
      : route.activeSection === "providers"
        ? catalogEntry
        : undefined;
  const currentSectionLabel = hasQuery
    ? "Search settings"
    : (settingsOpenName({ ...openPage, pagesOnly: !listBeside }) ?? "Settings");
  const namedByParts = !hasQuery && !listBeside && settingsPartsNamePage(openPage);
  useLayoutEffect(() => {
    if (navigationScroll.current !== null) settleSettingsRail(navigationScroll.current);
  }, [route.activeSection, activePart, ownParts, listPlace, listBeside]);
  // Escape goes one step at a time: what is open closes itself, then the
  // search clears, then Settings leaves. It is read here and not from the
  // window, so a key pressed in the rail beside it leaves Settings alone.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const target = event.target;
    // A dialog or a menu a page opened stands outside this element, though its
    // keys arrive here, and it closes itself. The list is Settings' own part,
    // also where it stands in the sidebar.
    if (!(target instanceof Element)) return;
    if (![event.currentTarget, listColumn.current].some((part) => part?.contains(target))) return;
    if (target.closest(ESCAPE_OWNERS) !== null) return;
    if (props.search !== "") {
      flushSync(() => props.onSearchChange(""));
      searchInput.current?.focus();
    } else if (props.onBack !== undefined) {
      props.onBack();
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const identity =
    props.hostBridge?.applicationIdentity === undefined ? null : (
      <ApplicationIdentity productName={props.hostBridge.applicationIdentity.productName} />
    );
  const list = (
    <div
      className="settings-view__list"
      data-place={listPlace === null ? undefined : "sidebar"}
      ref={listColumn}
      {...followKeyboard}
    >
      {listPlace === null ? (
        <div className="settings-view__list-head">
          <h2 className="settings-view__list-title" ref={listTitle} tabIndex={-1}>
            Settings
          </h2>
          {identity}
        </div>
      ) : (
        // The field's own words and the pages under it already show where the
        // person is, so here the name is only heard.
        <h2 className="sr-only" ref={listTitle} tabIndex={-1}>
          Settings
        </h2>
      )}
      <SettingsSearchField
        inputRef={searchInput}
        onChange={props.onSearchChange}
        onOpenFirst={openFirstResult}
        value={props.search}
      />
      <div className="settings-view__navigation-scroll" ref={navigationScroll} tabIndex={-1}>
        <SettingsNavigation
          activePart={activePart}
          activeSection={route.activeSection}
          // A new visit has the open page's parts in view and no others.
          key={props.visit}
          onSelect={(sectionId, part) =>
            showPage(() => {
              if (hasQuery) props.onSearchChange("");
              openPart(sectionId, part);
            })
          }
          pagesOnly={hasQuery || !listBeside}
          sections={navSections.map(namedWithParts)}
        />
      </div>
      {listPlace === null || identity === null ? null : (
        <div className="settings-view__list-foot">{identity}</div>
      )}
    </div>
  );

  return (
    <section
      aria-label="Settings"
      className="settings-view"
      data-list={listPlace === null ? undefined : "sidebar"}
      data-view={hasQuery ? "search" : indexShown ? "index" : "page"}
      onKeyDown={onKeyDown}
      ref={frame}
      // A press on a page's text or its empty ground keeps the keyboard in
      // Settings, so Escape still leaves it. The two columns that scroll take
      // it themselves, so the arrow keys and Page Down go on scrolling them.
      tabIndex={-1}
    >
      <div className="settings-view__columns">
        {listPlace === null ? list : createPortal(list, listPlace)}
        <div
          className="settings-view__page"
          // A field of the page, or the picker it opens, has the keyboard from
          // here on, also where what had it before only went out of sight.
          onFocusCapture={() => {
            keyboard.current = null;
          }}
          ref={pageColumn}
        >
          <div className="settings-view__page-bar">
            {/* A sub-page brings its own heading and Back control. */}
            <header
              className="settings-view__header"
              hidden={subPage !== undefined}
              {...followKeyboard}
            >
              {/* Drawn only where the page has replaced the list. */}
              <OctantIconButton
                className="settings-view__back"
                label="Back to Settings"
                onClick={showIndex}
                type="button"
              >
                <ArrowLeft aria-hidden="true" size={16} />
              </OctantIconButton>
              {/* Where the first of its parts has the page's own name, the
                  parts beside it say it, and the name is only heard. */}
              <h1
                className={namedByParts ? "sr-only" : "oct-page-title"}
                id="settings-heading"
                ref={pageTitle}
                tabIndex={-1}
              >
                {currentSectionLabel}
              </h1>
              {/* A page of another computer's settings says whose they are. */}
              {hasQuery || otherComputer === undefined ? null : (
                <p className="settings-view__description">
                  <span className="settings-view__description-text">{otherComputer}</span>
                </p>
              )}
              {/* The page's scope stands in for every matching row's own mark. */}
              {hasQuery ||
              activeSectionScope === undefined ||
              activePageScope?.line !== undefined ? null : (
                <ScopeIndicator scope={activeSectionScope} />
              )}
              {hasQuery || listBeside ? null : (
                <SettingsPageParts {...openPage} onSelect={openPart} />
              )}
            </header>
            <div className="settings-view__bar-place" ref={setBarPlace} />
            {/* A slot of fixed size, so the mark arriving and leaving moves
                nothing around it. The status is inserted only while the mark
                shows, which is what makes a screen reader announce it. */}
            <span className="settings-view__saved" data-on-row={markedRow ? "true" : undefined}>
              {saved ? (
                <span role="status">
                  <Check aria-hidden="true" size={16} />
                  Saved
                </span>
              ) : null}
            </span>
            {hasQuery ||
            route.activeSection !== "appearance" ||
            props.themeController === undefined ? null : (
              <SettingAnchor
                className="settings-view__header-action"
                focused={route.focusedSetting === settingId("reset-appearance")}
                settingId="reset-appearance"
              >
                <ResetTheme controller={props.themeController} />
              </SettingAnchor>
            )}
          </div>
          <main
            aria-labelledby="settings-heading"
            className="settings-view__content oct-under-bar"
            ref={contentRef}
            tabIndex={-1}
            {...rowEvents}
          >
            {/* Links, not headings: the page already has its h1 and one h2 per
              section, and this list only moves the reader between them. */}
            {hasQuery || subPage !== undefined ? null : (
              <SettingsOutline
                entries={outline.filter((entry) => entry.page === route.activeSection)}
                scrollRoot={contentRef}
              />
            )}
            <div className="settings-view__content-inner" ref={pageGround}>
              {hasQuery ? null : (
                <SettingsLinkNotShown
                  inBrowser={props.hostBridge === undefined}
                  label={settingLabel(availableSections, route.focusedSetting)}
                  page={contentRef}
                  settingId={route.focusedSetting}
                />
              )}
              {hasQuery || unsaved?.page !== route.activeSection || unsaved.saidByRow ? null : (
                <OctantAlert className="settings-view__error" tone="danger">
                  Your last change here was not saved.{" "}
                  {unsaved.refusal ?? "Make it again to save it."}
                </OctantAlert>
              )}
              <SettingsPageBarPlace.Provider value={barPlace}>
                <SettingsPages page={hasQuery ? "search" : route.activeSection}>
                  {hasQuery ? (
                    <SettingsSearchResults
                      inBrowser={props.hostBridge === undefined}
                      query={props.search}
                      results={searchResults}
                      sectionLabels={SECTION_PATHS}
                      onSelect={handleSearchSelect}
                      // The way back leaves the person in the field, to type again.
                      onEscape={() => {
                        props.onSearchChange("");
                        searchInput.current?.focus();
                      }}
                    />
                  ) : (
                    <SettingsOwnParts.Provider value={ownPartsFrame}>
                      <SettingsOutlineRegistration.Provider value={registerSection}>
                        <SettingsPageScope.Provider
                          value={
                            selectedRemoteProviderHost === undefined ? activeSectionScope : "remote"
                          }
                        >
                          <SettingsLinkedSetting.Provider value={route.focusedSetting}>
                            <SettingsLinkedWhole.Provider value={linkedWhole}>
                              <SecretStoresClientContext.Provider
                                value={
                                  props.hostBridge?.worktreeFrontendReady === undefined
                                    ? props.secretStoresClient
                                    : undefined
                                }
                              >
                                <ActiveSectionContent
                                  activeSection={route.activeSection}
                                  capabilities={capabilities}
                                  focusedSetting={route.focusedSetting}
                                  localProviderComputerLabel={localProviderComputerLabel}
                                  endpointOpening={endpointOpening}
                                  harness={harness}
                                  onApplyDeepLink={followLink}
                                  onOpenHarness={openHarness}
                                  onHarnessEndpointChange={setHarnessEndpoint}
                                  onCatalogEntryChange={setCatalogEntry}
                                  onUsageRowsShownChange={setUsageRowsShown}
                                  onPhoneRowShownChange={setPhoneRowShown}
                                  onAutomationRowShownChange={setAutomationRowShown}
                                  onSelectProviderHost={selectProviderHost}
                                  subPageOpen={subPage !== undefined}
                                  integrationEntryPoints={integrationEntryPoints}
                                  props={{
                                    ...savingProps,
                                    sandboxInitialScope: route.sandboxScope,
                                  }}
                                  remoteProviderComputers={remoteProviderComputers}
                                  selectedProviderHostId={effectiveProviderHostId}
                                  selectedRemoteProviderHost={selectedRemoteProviderHost}
                                />
                              </SecretStoresClientContext.Provider>
                            </SettingsLinkedWhole.Provider>
                          </SettingsLinkedSetting.Provider>
                        </SettingsPageScope.Provider>
                      </SettingsOutlineRegistration.Provider>
                    </SettingsOwnParts.Provider>
                  )}
                </SettingsPages>
              </SettingsPageBarPlace.Provider>
              {/* Only where the page's rows differ: on a page of one place the
                line would be the same on every page. */}
              {hasQuery || subPage !== undefined || activePageScope?.line === undefined ? null : (
                <p className="settings-view__page-scope">{activePageScope.line}</p>
              )}
              {!hasQuery && availableSections.length === 0 ? (
                <SettingsEmptyRow>No settings are available on this computer.</SettingsEmptyRow>
              ) : null}
            </div>
          </main>
        </div>
      </div>
    </section>
  );
}

function SettingsSearchField(props: {
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onChange: (value: string) => void;
  /** Enter in the field opens the top result, so a search is type, then Enter. */
  readonly onOpenFirst: () => void;
  readonly value: string;
}) {
  const inputId = useId();
  return (
    <div className="settings-view__field settings-view__field--search">
      <label className="settings-view__search-label" htmlFor={inputId}>
        Search settings
      </label>
      <Search aria-hidden="true" className="settings-view__search-icon" size={16} />
      <OctantInput
        aria-keyshortcuts="Meta+F Control+F"
        className="settings-view__search-input"
        id={inputId}
        onChange={(event) => props.onChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            props.onOpenFirst();
          } else if (event.key === "ArrowDown") {
            // Down moves into the results, which own arrow keys from there.
            const results = document.querySelector<HTMLElement>(
              '[aria-label="Settings search results"]',
            );
            if (results !== null) {
              event.preventDefault();
              results.focus();
            }
          }
        }}
        placeholder="Search settings"
        ref={props.inputRef}
        type="search"
        unstyled
        value={props.value}
      />
      {props.value === "" ? (
        <OctantKbd className="settings-view__search-shortcut" decorative form="bare">
          {isApplePlatform() ? "⌘F" : "Ctrl+F"}
        </OctantKbd>
      ) : (
        <OctantIconButton
          className="settings-view__search-clear"
          label="Clear settings search"
          onClick={() => {
            props.onChange("");
            props.inputRef.current?.focus();
          }}
          type="button"
        >
          <X aria-hidden="true" size={16} />
        </OctantIconButton>
      )}
    </div>
  );
}

/** The pages whose rows a paired computer takes changes for, with a Computer row on top. */
const COMPUTER_SECTIONS: ReadonlySet<SettingsSectionId> = new Set([
  "threads",
  "providers",
  "harness",
  "orchestration",
  "navigator",
  "compaction",
]);

/**
 * Orchestration's rows that are set on the computer they run on. Coordinators
 * and playbooks are too: a paired computer's playbook limits need routes it
 * does not offer.
 */
const OWN_COMPUTER_AGENT_SETTINGS: ReadonlySet<string> = new Set([
  "coordinators-per-project",
  "child-run-wait-limit",
  "sibling-thread-wait-limit",
  "agent-routines-start-active",
  "agent-in-thread-routines-card",
]);

function namesProviderAccount(id: string): boolean {
  const page = findSection(octantSettingsRegistry, "providers");
  const setting = page === undefined ? undefined : findSetting(page, settingId(id));
  return setting !== undefined && String(setting.id) !== id;
}

/** A link to a row a paired computer's page lacks goes to this computer's page. */
function supportsRemoteSetting(section: SettingsSectionId, id: string): boolean {
  switch (section) {
    case "threads":
      return (
        id === "threads-computer" ||
        id.startsWith("put-away-") ||
        id === "keep-with-open-pr" ||
        id === "completed-thread-archive"
      );
    case "orchestration":
      return (
        !id.startsWith("playbook-") &&
        !id.startsWith("code-coordinator-") &&
        !OWN_COMPUTER_AGENT_SETTINGS.has(id)
      );
    case "providers":
      // A row that names an account is about an account on this computer.
      return id !== "opencode-managed-update" && !namesProviderAccount(id);
    default:
      return section === "harness" || section === "navigator" || section === "compaction";
  }
}

interface ActiveSectionContentProps {
  readonly activeSection: SettingsSectionId;
  readonly focusedSetting: SettingsSettingId | undefined;
  readonly onApplyDeepLink: (link: SettingsDeepLink) => void;
  /** Octant Harness's switch and limits on this computer. */
  readonly harness: OctantHarnessControl;
  /** Shows Octant Harness's page, on an endpoint's own when one is named. */
  readonly onOpenHarness: (opening?: EndpointOpening) => void;
  readonly endpointOpening: EndpointOpening | undefined;
  readonly onHarnessEndpointChange: (endpointName: string | undefined) => void;
  readonly onCatalogEntryChange: (entryName: string | undefined) => void;
  readonly onUsageRowsShownChange: (shown: boolean) => void;
  readonly onPhoneRowShownChange: (shown: boolean) => void;
  readonly onAutomationRowShownChange: (shown: boolean) => void;
  /** An endpoint's page or a catalog entry's setup stands for the whole page. */
  readonly subPageOpen: boolean;
  readonly integrationEntryPoints: ReadonlyArray<string>;
  readonly props: SettingsViewProps;
  readonly capabilities: SettingsNativeCapabilities;
  readonly localProviderComputerLabel: string;
  readonly remoteProviderComputers: ReadonlyArray<FederatedHostTransportSlot>;
  readonly selectedProviderHostId: string;
  readonly selectedRemoteProviderHost: FederatedHostTransportSlot | undefined;
  readonly onSelectProviderHost: (hostId: string) => void;
}

function WorktreeAdministrationNotice() {
  return (
    <SettingsSection title="Worktree preview">
      <p className="settings-section-line">
        Choose View → Restore Bundled UI to manage this computer in Octant Nightly.
      </p>
    </SettingsSection>
  );
}

function ActiveSectionContent({
  activeSection,
  focusedSetting,
  harness,
  onApplyDeepLink,
  onOpenHarness,
  endpointOpening,
  onHarnessEndpointChange,
  onCatalogEntryChange,
  onUsageRowsShownChange,
  onPhoneRowShownChange,
  onAutomationRowShownChange,
  subPageOpen,
  integrationEntryPoints,
  props,
  capabilities,
  localProviderComputerLabel,
  remoteProviderComputers,
  selectedProviderHostId,
  selectedRemoteProviderHost,
  onSelectProviderHost,
}: ActiveSectionContentProps) {
  // Review flows load with the page from this computer, as the playbook
  // limits do; a stand-in is handed in by a test or a drawn scene.
  const reviewFlowsHost = props.agentRunSettingsClient?.playbookHost;
  const hostReviewFlowsClient = useMemo(
    () => (reviewFlowsHost === undefined ? undefined : createReviewFlowsClient(reviewFlowsHost)),
    [reviewFlowsHost],
  );
  const reviewFlowsClient = props.reviewFlowsClient ?? hostReviewFlowsClient;
  // Voice, image sources and the model roles can all run on an endpoint, so
  // their "connect one" actions land on Octant Harness's endpoints, also while
  // the harness itself is off.
  const openModelEndpoints = () =>
    onApplyDeepLink({ section: "harness", setting: settingId("model-endpoints") });
  // A row that needs a provider or an account nobody has set up leads there.
  const openProviders = () => onApplyDeepLink({ section: "providers" });
  const voiceLinks: AddEndpointLinks["voice"] = {
    settings: props.settings.voice,
    instances: props.providerController?.instances ?? [],
    onUseForTranscription: (providerInstanceId, modelId) => {
      // Choosing an endpoint here replaces Apple Speech, as the Transcribe
      // with menu does.
      const { transcriptionEngine: _engine, ...voice } = props.settings.voice;
      props.onSettingsChange({
        voice: { ...voice, transcription: { providerInstanceId, modelId } },
      });
    },
    onOpenVoice: () => onApplyDeepLink({ section: "voice", setting: settingId("transcription") }),
  };
  const cloudSessions = props.checkoutThreadController?.client.providerCloudSessions;
  const noProviderAccess = (title: string) => (
    <SettingsSection title={title}>
      <SettingsEmptyRow>
        This window can’t change providers. Open Octant on the computer that runs them.
      </SettingsEmptyRow>
    </SettingsSection>
  );
  const pairedExternalUrlHost =
    props.hostBridge?.openBrowserExternal === undefined
      ? undefined
      : { openBrowserExternal: props.hostBridge.openBrowserExternal };
  const computerPicker = (
    id: ProviderComputerPickerProps["settingId"],
    subject: ProviderComputerPickerProps["subject"],
  ) =>
    remoteProviderComputers.length === 0 ? null : (
      <div className="settings-beside-providers" hidden={subPageOpen}>
        <ProviderComputerPicker
          focused={focusedSetting === settingId(id)}
          localLabel={localProviderComputerLabel}
          onSelect={onSelectProviderHost}
          remoteSlots={remoteProviderComputers}
          selectedHostId={selectedProviderHostId}
          selectedRemote={selectedRemoteProviderHost}
          settingId={id}
          subject={subject}
        />
      </div>
    );
  const worktreePreview = props.hostBridge?.worktreeFrontendReady !== undefined;
  switch (activeSection) {
    // The folded pages are never the active one (their links are redirected
    // before they reach the route); they share the page that holds them now.
    case "general":
    case "profile":
      return <GeneralSection focusedSetting={focusedSetting} props={props} />;
    case "notifications":
      return (
        <NotificationsSection
          focusedSetting={focusedSetting}
          onAutomationRowShownChange={onAutomationRowShownChange}
          onPhoneRowShownChange={onPhoneRowShownChange}
          props={props}
        />
      );
    case "integrations":
    case "web-search":
    case "github":
    case "linear":
      return (
        <div className="settings-section-stack" id="settings-integrations">
          <BuiltInIntegrationsSection
            client={props.extensionClient}
            focusedSetting={focusedSetting}
            onOpenConnectors={() => onApplyDeepLink({ section: "connectors" })}
          />
          {integrationEntryPoints.map((entryPoint) => (
            <PluginSettingsSection
              entryPoint={entryPoint}
              focusedSetting={focusedSetting}
              githubClient={props.githubClient}
              gitlabClient={props.gitlabClient}
              integrationClient={props.integrationClient}
              key={entryPoint}
              linearProjects={props.linearProjects}
              onProjectLinearTargetChange={props.onProjectLinearTargetChange}
            />
          ))}
          {worktreePreview ? (
            <WorktreeAdministrationNotice />
          ) : (
            <WebSearchSettingsView
              {...(props.hostControlClient === undefined
                ? {}
                : { client: props.hostControlClient })}
              {...(focusedSetting === undefined ? {} : { focusedSetting })}
              onOpenResearchRoute={() =>
                onApplyDeepLink({ section: "threads", setting: settingId("text-research-backend") })
              }
            />
          )}
        </div>
      );
    case "appearance":
    case "background":
      return (
        <AppearanceSection
          capabilities={capabilities}
          focusedSetting={focusedSetting}
          props={props}
        />
      );
    case "text":
      return (
        <TextSection capabilities={capabilities} focusedSetting={focusedSetting} props={props} />
      );
    case "sidebar":
      return (
        <SidebarSection capabilities={capabilities} focusedSetting={focusedSetting} props={props} />
      );
    case "keybindings":
      return <KeybindingsSection focusedSetting={focusedSetting} />;
    case "instructions":
      return (
        <section
          aria-label="Instructions"
          className="settings-section-stack"
          id="settings-instructions"
        >
          <OctantInstructionsSettings
            client={props.octantInstructionsClient}
            focusedSetting={focusedSetting}
            savedForTextThreads={savedForTextThreads(props.folderlessThreadController)}
          />
        </section>
      );
    case "threads":
      return (
        <div className="settings-section-stack">
          {computerPicker("threads-computer", "thread rules")}
          {selectedRemoteProviderHost === undefined ? (
            <ThreadsSettings
              folderlessThreadController={props.folderlessThreadController}
              checkoutThreadController={props.checkoutThreadController}
              focusedSetting={focusedSetting}
              onOpenProviders={openProviders}
              onSettingsChange={props.onSettingsChange}
              providerController={props.providerController}
              settings={props.settings}
              folderSettings={props.folderSettings}
            />
          ) : (
            <Suspense fallback={null}>
              <LazyRemoteComputerProviderScope slot={selectedRemoteProviderHost} settingsOnly>
                {({ port }) => (
                  <RemoteComputerPreferences
                    section="threads"
                    port={port}
                    focusedSetting={focusedSetting}
                  />
                )}
              </LazyRemoteComputerProviderScope>
            </Suspense>
          )}
        </div>
      );
    case "editor":
      return (
        <div className="settings-section-stack" id="settings-editor">
          {props.checkoutThreadController?.bootstrap === undefined ? (
            <TerminalSettings focusedSetting={focusedSetting} />
          ) : (
            <CheckoutSettingsView
              focusedSetting={focusedSetting}
              onUpdate={props.checkoutThreadController.updateSettings}
              part="editor"
              readCodeToolchains={props.checkoutThreadController.readCodeToolchains}
              settings={props.checkoutThreadController.bootstrap.settings}
            />
          )}
          <OpenInApplicationSettings
            applications={props.settings.openInApplications}
            {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
            onChange={(openInApplications) => props.onSettingsChange({ openInApplications })}
          />
        </div>
      );
    case "worktrees":
      return (
        <WorktreesSection
          capabilities={capabilities}
          focusedSetting={focusedSetting}
          props={props}
        />
      );
    case "voice":
      // Voice, image and video generation all pick a provider to send media
      // through, so they share one page under Models.
      return (
        <div className="settings-section-stack" id="settings-voice">
          <VoiceSettingsView
            focusedSetting={focusedSetting}
            onSettingsChange={props.onSettingsChange}
            onOpenModelEndpoints={openModelEndpoints}
            {...(props.providerController?.snapshot === undefined
              ? {}
              : { providerSnapshot: props.providerController.snapshot })}
            settings={props.settings.voice}
          />
          <ImageGenerationSettingsView
            focusedSetting={focusedSetting}
            onSettingsChange={props.onSettingsChange}
            onOpenModelEndpoints={openModelEndpoints}
            {...(props.providerController?.snapshot === undefined
              ? {}
              : { providerSnapshot: props.providerController.snapshot })}
            {...(props.providerController === undefined
              ? {}
              : { providerController: props.providerController })}
            settings={props.settings.imageGeneration}
          />
          <VideoGenerationSettingsView
            onSettingsChange={props.onSettingsChange}
            {...(props.providerController?.snapshot === undefined
              ? {}
              : { providerSnapshot: props.providerController.snapshot })}
            {...(props.providerController === undefined
              ? {}
              : { providerController: props.providerController })}
            settings={props.settings.videoGeneration}
          />
        </div>
      );
    case "computer-use":
    case "device-tools":
      return (
        <div className="settings-section-stack">
          <ComputerUseSettingsView
            deviceTools={
              <ManagedToolsSettingsView
                {...(props.hostBridge === undefined ? {} : { bridge: props.hostBridge })}
                focusedSetting={focusedSetting}
              />
            }
            focusedSetting={focusedSetting}
            settings={props.settings.computerUse}
            rememberedApps={props.settings.rememberedComputerUseApps}
            rememberedDesktopFiles={props.settings.rememberedDesktopFileTransfers}
            projectNames={props.projectNames ?? NO_PROJECT_NAMES}
            onSettingsChange={props.onSettingsChange}
            {...(props.hostBridge === undefined ? {} : { bridge: props.hostBridge })}
          >
            {props.desktopPaneClient === undefined ? null : (
              <DesktopLeaseSettings
                client={props.desktopPaneClient}
                externalUrlHost={props.hostBridge}
                focusedSetting={focusedSetting}
                spendCap={
                  <DesktopSpendCapSettings
                    client={props.desktopPaneClient}
                    focusedSetting={focusedSetting}
                  />
                }
              />
            )}
            {props.checkoutThreadController?.bootstrap === undefined ? null : (
              <CheckoutSettingsView
                focusedSetting={focusedSetting}
                onUpdate={props.checkoutThreadController.updateSettings}
                part="devices"
                settings={props.checkoutThreadController.bootstrap.settings}
              />
            )}
          </ComputerUseSettingsView>
        </div>
      );
    case "providers": {
      // The catalog of every provider Octant can set up sits under the ones
      // this host has, so finding and configuring a provider is one page. A
      // catalog entry's own page hides the configured list while it is open.
      if (props.providerController === undefined && remoteProviderComputers.length === 0) {
        return noProviderAccess("Providers");
      }
      const scrollToProviders = () =>
        // The list is on this page; once the catalog's setup closes,
        // bring the providers to the top of the view.
        requestAnimationFrame(() =>
          document
            .getElementById("settings-configured-providers")
            ?.scrollIntoView?.({ block: "start" }),
        );
      return (
        <div className="settings-section-stack" id="settings-providers">
          {computerPicker("providers-computer", "providers")}
          {selectedRemoteProviderHost !== undefined ? (
            <Suspense fallback={null}>
              <LazyRemoteComputerProviderScope
                externalUrlHost={pairedExternalUrlHost}
                slot={selectedRemoteProviderHost}
              >
                {(remote) => (
                  <RemoteProviderSetup
                    {...remote}
                    focusedSetting={focusedSetting}
                    onCatalogEntryChange={onCatalogEntryChange}
                    onOpenHarness={onOpenHarness}
                    scanOnOpen
                  />
                )}
              </LazyRemoteComputerProviderScope>
            </Suspense>
          ) : props.providerController === undefined ? (
            noProviderAccess("Providers")
          ) : (
            <>
              <div
                className="settings-section-stack"
                hidden={subPageOpen}
                id="settings-configured-providers"
              >
                <ProvidersSection
                  onOpenExperimental={() =>
                    onApplyDeepLink({ section: "experimental", setting: "claude-code-mode" })
                  }
                  discoveryController={props.discoveryController}
                  endpointLinks={{
                    onCheckModelTools: props.providerController.checkModelTools,
                    ...(props.nativeHarnessClient === undefined
                      ? {}
                      : { roles: { client: props.nativeHarnessClient, hostId: LOCAL_HOST_ID } }),
                    voice: voiceLinks,
                  }}
                  harness={harness}
                  {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
                  onOpenHarness={onOpenHarness}
                  {...(props.hostBridge?.selectRuntimeBinary === undefined
                    ? {}
                    : { selectRuntimeBinary: props.hostBridge.selectRuntimeBinary })}
                  {...(cloudSessions === undefined
                    ? {}
                    : { providerCloudSessionClient: cloudSessions })}
                  {...(props.providerUsageLimitsClient === undefined
                    ? {}
                    : { usageLimitsClient: props.providerUsageLimitsClient })}
                  providerController={props.providerController}
                />
              </div>
              <div className="settings-beside-providers">
                <ProviderAdvancedSettings
                  {...providerSettingsViewProps(props.providerController, props.hostBridge)}
                  catalog={
                    <ProviderCatalogSection
                      onOpenExperimental={() =>
                        onApplyDeepLink({ section: "experimental", setting: "claude-code-mode" })
                      }
                      discoveryController={props.discoveryController}
                      {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
                      {...(props.hostBridge?.selectRuntimeBinary === undefined
                        ? {}
                        : { selectRuntimeBinary: props.hostBridge.selectRuntimeBinary })}
                      onDetailChange={onCatalogEntryChange}
                      onOpenModelEndpoints={openModelEndpoints}
                      onOpenProviders={scrollToProviders}
                      providerController={props.providerController}
                    />
                  }
                  catalogEntryOpen={subPageOpen}
                >
                  <ProviderRuntimeSettings
                    focusedSetting={focusedSetting}
                    onSettingsChange={props.onSettingsChange}
                    settings={props.settings}
                    worktreePreview={worktreePreview}
                  />
                </ProviderAdvancedSettings>
              </div>
            </>
          )}
        </div>
      );
    }
    case "harness": {
      if (props.providerController === undefined && remoteProviderComputers.length === 0) {
        return noProviderAccess("Octant Harness");
      }
      return (
        <div className="settings-section-stack" id="settings-harness">
          {computerPicker("harness-computer", "Octant Harness")}
          {selectedRemoteProviderHost !== undefined ? (
            <Suspense fallback={null}>
              <LazyRemoteComputerProviderScope
                externalUrlHost={pairedExternalUrlHost}
                slot={selectedRemoteProviderHost}
              >
                {(remote) => (
                  <RemoteHarnessSettings
                    {...remote}
                    focusedSetting={focusedSetting}
                    onEndpointOpenChange={onHarnessEndpointChange}
                    opening={endpointOpening}
                  />
                )}
              </LazyRemoteComputerProviderScope>
            </Suspense>
          ) : props.providerController === undefined ? (
            noProviderAccess("Octant Harness")
          ) : (
            <OctantHarnessSettings
              blockedToolsClient={props.blockedToolsClient}
              endpoints={{
                ...providerSettingsViewProps(props.providerController, props.hostBridge),
                ...(cloudSessions === undefined
                  ? {}
                  : { providerCloudSessionClient: cloudSessions }),
                ...(props.discoveryController?.snapshot === undefined
                  ? {}
                  : { discoverySnapshot: props.discoveryController.snapshot }),
                voice: voiceLinks,
              }}
              focusedSetting={focusedSetting}
              harness={harness}
              instructionsClient={props.octantInstructionsClient}
              onEndpointOpenChange={onHarnessEndpointChange}
              opening={endpointOpening}
              providerController={props.providerController}
              routingClient={props.nativeHarnessClient}
            />
          )}
        </div>
      );
    }
    case "compaction":
      return (
        <div className="settings-section-stack">
          {computerPicker("compaction-computer", "compaction settings")}
          {selectedRemoteProviderHost === undefined ? (
            <CompactionSettings
              onOpenExperimental={() =>
                onApplyDeepLink({ section: "experimental", setting: "codex-background-compaction" })
              }
              extensionClient={props.extensionClient}
              focusedSetting={focusedSetting}
              instances={props.providerController?.instances ?? []}
              observedByInstance={
                props.providerController?.observedByInstance ?? NO_OBSERVED_STATES
              }
              onSettingsChange={props.onSettingsChange}
              settings={props.settings}
            />
          ) : (
            <Suspense fallback={null}>
              <LazyRemoteComputerProviderScope
                slot={selectedRemoteProviderHost}
                externalUrlHost={undefined}
              >
                {({ port, providerController }) => (
                  <RemoteComputerPreferences
                    section="compaction"
                    controller={providerController}
                    port={port}
                    focusedSetting={focusedSetting}
                  />
                )}
              </LazyRemoteComputerProviderScope>
            </Suspense>
          )}
        </div>
      );
    case "orchestration":
    case "coordinators": {
      const limits = {
        focusedSetting,
        onSettingsChange: props.onSettingsChange,
        settings: props.settings,
      };
      // What every provider's threads share when work is handed out: how
      // coordinators start workers, which model does which job, the checks a
      // change gets, and how far agents run on their own. Octant Harness's own
      // settings are on its page.
      return (
        <div className="settings-section-stack" id="settings-orchestration">
          {computerPicker("orchestration-computer", "orchestration settings")}
          {selectedRemoteProviderHost !== undefined ? (
            <Suspense fallback={null}>
              <LazyRemoteComputerProviderScope
                slot={selectedRemoteProviderHost}
                externalUrlHost={undefined}
              >
                {(remote) => (
                  <RemoteOrchestrationSettings
                    port={remote.port}
                    providerController={remote.providerController}
                    focusedSetting={focusedSetting}
                    onOpenProviders={openProviders}
                  />
                )}
              </LazyRemoteComputerProviderScope>
            </Suspense>
          ) : (
            <>
              {props.checkoutThreadController?.bootstrap === undefined ? (
                <SettingsSection title="Coordinators">
                  <div className="setgroup">
                    <CoordinatorsPerProjectSetting {...limits} />
                  </div>
                </SettingsSection>
              ) : (
                <CheckoutSettingsView
                  focusedSetting={focusedSetting}
                  onOpenSettings={onApplyDeepLink}
                  onUpdate={props.checkoutThreadController.updateSettings}
                  part="coordinators"
                  settings={props.checkoutThreadController.bootstrap.settings}
                >
                  <CoordinatorsPerProjectSetting {...limits} />
                </CheckoutSettingsView>
              )}
              {props.nativeHarnessClient === undefined ? (
                props.agentRunSettingsClient === undefined ? null : (
                  <AgentRunSettingsPanel
                    client={props.agentRunSettingsClient}
                    focused={focusedSetting === settingId("subagent-creation-posture")}
                  />
                )
              ) : (
                <OrchestrationRolesAndFlows
                  agentRunSettingsClient={props.agentRunSettingsClient}
                  focusedSetting={focusedSetting}
                  groups={modelRolePickerGroups(props.providerController)}
                  hostId={LOCAL_HOST_ID}
                  onOpenProviders={openProviders}
                  providers={modelRoleProviderOptions(props.providerController)}
                  reviewFlowsClient={reviewFlowsClient}
                  routingClient={props.nativeHarnessClient}
                  {...(props.providerController === undefined
                    ? {}
                    : { onVerifyTools: props.providerController.verifyModelTools })}
                />
              )}
              <AgentWaitSettings {...limits} />
              {props.agentRunSettingsClient === undefined ? null : (
                <CoordinatorPlaybookSettings client={props.agentRunSettingsClient} />
              )}
              <StalledTurnSettings {...limits} />
              <AgentAutomationSettings {...limits} />
            </>
          )}
        </div>
      );
    }
    case "navigator":
      // The models Octant itself talks on: Navigator's, and the jobs it runs
      // on a model without being asked. Neither is Octant Harness's.
      return (
        <div className="settings-section-stack" id="settings-navigator">
          {computerPicker("navigator-computer", "Navigator and background task settings")}
          {selectedRemoteProviderHost !== undefined ? (
            <Suspense fallback={null}>
              <LazyRemoteComputerProviderScope
                slot={selectedRemoteProviderHost}
                externalUrlHost={undefined}
              >
                {(remote) => (
                  <RemoteNavigatorSettings
                    port={remote.port}
                    checkoutThreadClient={remote.checkoutThreadClient}
                    providerController={remote.providerController}
                    focusedSetting={focusedSetting}
                    onOpenModelEndpoints={openModelEndpoints}
                    onOpenProviders={openProviders}
                  />
                )}
              </LazyRemoteComputerProviderScope>
            </Suspense>
          ) : (
            <>
              <NavigatorAssistantSettingsView
                focusedSetting={focusedSetting}
                onOpenProviders={openProviders}
                onSettingsChange={props.onSettingsChange}
                {...(props.providerController?.snapshot === undefined
                  ? {}
                  : { providerSnapshot: props.providerController.snapshot })}
                settings={props.settings.navigatorAssistant}
              />
              {props.providerController === undefined ? null : (
                <div id="settings-automatic-models">
                  <AutomaticModelSettings
                    checkoutSettings={props.checkoutThreadController?.bootstrap?.settings}
                    onCodeUpdate={
                      props.checkoutThreadController?.updateSettings ?? (async () => false)
                    }
                    onOpenModelEndpoints={openModelEndpoints}
                    onThreadTitlesChange={(threadTitles) =>
                      props.onSettingsChange({ threadTitles })
                    }
                    personMemoryClient={props.personMemoryClient}
                    providerSnapshot={props.providerController.snapshot}
                    threadTitles={props.settings.threadTitles}
                    {...(focusedSetting === undefined ? {} : { focusedSetting })}
                  />
                </div>
              )}
            </>
          )}
        </div>
      );
    case "usage":
      return props.usageClient !== undefined ? (
        <UsageSettingsSection
          client={props.usageClient}
          focusedSetting={focusedSetting}
          onOpenProviders={openProviders}
          onRowsShownChange={onUsageRowsShownChange}
          settings={props.settings}
          onSettingsChange={props.onSettingsChange}
          {...(props.localUsageHistoryClient === undefined
            ? {}
            : { historyClient: props.localUsageHistoryClient })}
          providers={props.providerController?.instances ?? []}
          {...(props.onOpenUsageSubject === undefined
            ? {}
            : { onOpenSubject: props.onOpenUsageSubject })}
          {...(props.providerUsageLimitsClient === undefined
            ? {}
            : {
                limits: (
                  <ProviderUsageLimitsPanel
                    client={props.providerUsageLimitsClient}
                    instances={props.providerController?.instances ?? []}
                  />
                ),
              })}
        />
      ) : null;
    case "experimental":
    case "public-entrance": {
      // Nightly administers none of this, but search still lands on its switch.
      const managedInOctant = props.hostBridge?.managedInOctant === true;
      const hub = hubAdministrationOf(props.hostBridge);
      const devices = remoteAccessAdministrationOf(props.hostBridge);
      const publicEntrance = (
        <Suspense
          fallback={
            <SettingsSection title="Public entrance">
              <SettingsState kind="loading">Loading Public entrance…</SettingsState>
            </SettingsSection>
          }
        >
          <LazyPublicEntranceSettings
            {...(managedInOctant ? { managedInOctant } : {})}
            {...(hub === undefined || managedInOctant ? {} : { hub })}
            {...(devices === undefined || managedInOctant ? {} : { devices })}
            {...(focusedSetting === undefined ? {} : { focusedSetting: String(focusedSetting) })}
            threadTitles={
              new Map(
                privacyThreadsFromSettings(props).map((thread) => [
                  `${thread.mode}:${thread.id}`,
                  thread.title,
                ]),
              )
            }
          />
        </Suspense>
      );
      return (
        <div className="settings-section-stack" id="settings-experimental">
          <ExperimentalSettings
            extensionClient={props.extensionClient}
            harness={harness}
            onOpenHarness={
              octantHarnessPageListed(props.settings, props.providerController?.instances ?? [])
                ? () => onOpenHarness()
                : undefined
            }
            settings={props.settings}
            focusedSetting={focusedSetting}
            onOpenWorkflowHistory={props.onOpenWorkflowHistory}
            onSettingsChange={props.onSettingsChange}
          />
          <ExperimentalProviderSettings
            focusedSetting={focusedSetting}
            onOpenProviders={openProviders}
            providerController={props.providerController}
            settings={props.settings}
            onSettingsChange={props.onSettingsChange}
          />
          {worktreePreview ? <WorktreeAdministrationNotice /> : publicEntrance}
        </div>
      );
    }
    case "remote-access":
    case "octant-connect":
    case "sync":
      if (worktreePreview) return <WorktreeAdministrationNotice />;
      return (
        <Suspense
          fallback={<SettingsState kind="loading">Loading Computers & devices…</SettingsState>}
        >
          <LazyComputersSettingsPage
            focusedSetting={focusedSetting}
            onApplyDeepLink={onApplyDeepLink}
            view={props}
          />
        </Suspense>
      );
    case "host": {
      const resources =
        props.agentRunSettingsClient === undefined ? undefined : (
          <HostResourceSettings
            client={props.agentRunSettingsClient}
            focusedSetting={String(focusedSetting ?? "")}
            {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
          />
        );
      const maintenance = (
        <MaintenanceSection
          capabilities={capabilities}
          focusedSetting={focusedSetting}
          props={props}
        />
      );
      if (worktreePreview) {
        return (
          <section aria-label="This computer" className="settings-section-stack" id="settings-host">
            <WorktreeAdministrationNotice />
            {maintenance}
          </section>
        );
      }
      return props.hostControlClient !== undefined ? (
        <HostSettingsSection
          view="computer"
          client={props.hostControlClient}
          maintenance={maintenance}
          {...(resources === undefined ? {} : { resources })}
          {...(focusedSetting === undefined ? {} : { focusedSetting })}
        />
      ) : (
        <section aria-label="This computer" className="settings-section-stack" id="settings-host">
          {resources}
          <SettingsSection title="Background service">
            <SettingsState kind="empty">
              Background service controls are available on the computer running Octant only.
            </SettingsState>
          </SettingsSection>
          {maintenance}
        </section>
      );
    }
    case "diagnostics": {
      if (worktreePreview) return <WorktreeAdministrationNotice />;
      const reports = (
        <DiagnosticsReportsSection
          focusedSetting={focusedSetting}
          props={props}
          {...(props.diagnosticsExportClient === undefined
            ? {}
            : { diagnosticsExportClient: props.diagnosticsExportClient })}
        />
      );
      return props.hostControlClient !== undefined ? (
        <HostSettingsSection
          client={props.hostControlClient}
          dataMap={<HostDataMapSection client={props.hostControlClient} />}
          journalGrowth={
            props.diagnosticsExportClient === undefined ? undefined : (
              <JournalGrowthTable
                client={props.diagnosticsExportClient}
                focused={focusedSetting === settingId("journal-growth")}
              />
            )
          }
          reports={reports}
          view="diagnostics"
          {...(focusedSetting === undefined ? {} : { focusedSetting })}
        />
      ) : (
        <section
          aria-label="Diagnostics"
          className="settings-section-stack"
          id="settings-diagnostics"
        >
          {reports}
          <SettingsSection title="This computer's service">
            <p className="settings-section-line">
              Versions, readiness and where files live are read on the computer running Octant.
            </p>
          </SettingsSection>
        </section>
      );
    }
    case "secret-stores":
      if (worktreePreview) return <WorktreeAdministrationNotice />;
      return (
        <SecretStoresSettingsSection
          client={props.secretStoresClient}
          projectNames={props.projectNames ?? new Map()}
          focusedSetting={focusedSetting}
        />
      );
    case "permissions":
    case "access":
      return (
        <PermissionsSettingsPage
          focusedSetting={focusedSetting}
          onApplyDeepLink={onApplyDeepLink}
          view={props}
        />
      );
    case "limits":
      return (
        <LimitsSettingsPage
          focusedSetting={focusedSetting}
          onApplyDeepLink={onApplyDeepLink}
          view={props}
        />
      );
    case "storage":
      return <StorageSettings />;
    case "memory":
      return (
        <div className="settings-section-stack" id="settings-memory">
          <PersonMemorySettings
            client={props.personMemoryClient}
            projectNames={props.projectNames ?? NO_PROJECT_NAMES}
            {...(focusedSetting === undefined ? {} : { focusedSetting })}
          />
        </div>
      );
    case "data":
    case "todos": {
      const hostControlClient = props.hostControlClient;
      const kept = (
        <>
          <SettingsSection title="Tool-call records">
            <div className="setgroup">
              <SettingRow
                description="Shows a limited copy of each tool call in text and folder threads."
                more="Kept on this computer outside the journal, with keys redacted, and removed when its thread is purged. Off keeps no new records; the ones already kept stay until their threads go."
                focused={focusedSetting === settingId("tool-call-records")}
                label="Keep tool inputs and outputs"
                scope="host"
                settingId="tool-call-records"
              >
                <OctantSwitch
                  checked={props.settings.keepToolCallRecords}
                  label="Keep tool inputs and outputs"
                  onCheckedChange={(checked) =>
                    props.onSettingsChange({ keepToolCallRecords: checked })
                  }
                />
              </SettingRow>
            </div>
          </SettingsSection>
          <XcodeBuildDataSettings
            client={props.diskCleanupClient}
            focusedSetting={focusedSetting}
          />
          <TodoListHostSettings focusedSetting={focusedSetting} />
        </>
      );
      if (worktreePreview) {
        return (
          <div className="settings-section-stack" id="settings-data">
            <WorktreeAdministrationNotice />
            {kept}
          </div>
        );
      }
      if (hostControlClient === undefined) {
        return (
          <div className="settings-section-stack" id="settings-data">
            <DataFolderSettings bridge={props.hostBridge} focusedSetting={focusedSetting} />
            <SettingsSection title="Your data">
              <SettingsState kind="empty">
                Backup, recovery and retention are set on the computer running Octant.
              </SettingsState>
            </SettingsSection>
            {kept}
          </div>
        );
      }
      // The data folder's rows lead Your data's group and its notice follows
      // the group; the section is drawn while the folder loads.
      return (
        <DataFolderSettings
          bridge={props.hostBridge}
          focusedSetting={focusedSetting}
          frame={({ rows, notice }) => (
            <HostDataSettingsSection
              client={hostControlClient}
              dataFolder={rows}
              dataFolderNotice={notice}
              restoreBridge={props.hostBridge}
              threads={privacyThreadsFromSettings(props, { conversations: false })}
              {...(focusedSetting === undefined ? {} : { focusedSetting })}
            >
              {kept}
            </HostDataSettingsSection>
          )}
        />
      );
    }
    case "browser":
      return (
        <div className="settings-section-stack" id="settings-browser">
          {props.browserAutomationClient === undefined ? null : (
            <BrowserExtensionsSection
              client={props.browserAutomationClient}
              {...(props.pickLocalPluginFolder === undefined
                ? {}
                : { pickExtensionFolder: props.pickLocalPluginFolder })}
              {...(focusedSetting === undefined ? {} : { focusedSetting })}
            />
          )}
          {props.browserAutomationClient === undefined ? null : (
            <BrowserProfilesSection
              client={props.browserAutomationClient}
              {...(focusedSetting === undefined ? {} : { focusedSetting })}
            />
          )}
          <BrowserUploadsAndDownloadsSettings
            focusedSetting={focusedSetting}
            title="Uploads and downloads"
            onSettingsChange={props.onSettingsChange}
            settings={props.settings}
          />
          <SettingsSection title="Captures">
            <div className="setgroup">
              <BrowserCapturesSetting
                focused={focusedSetting === settingId("browser-captures-per-thread")}
                kept={props.settings.browserCapturesPerThread}
                onSettingsChange={props.onSettingsChange}
              />
            </div>
          </SettingsSection>
          <BrowserCaptureLimitSettings
            focusedSetting={focusedSetting}
            onSettingsChange={props.onSettingsChange}
            settings={props.settings}
          />
          <SettingsSection title="Without windows">
            <div className="setgroup">
              <SettingRow
                label="Keep Browser available without windows"
                scope="host"
                settingId="persistent-browser-owner"
                focused={focusedSetting === settingId("persistent-browser-owner")}
                description="Lets automations keep using the Browser after the last window closes."
                more="It covers session permissions you give an automation or an agent under Automation permissions while this is on. Turning this off ends them, and quitting Octant closes their pages. A thread's own Browser page still closes with its window."
              >
                <OctantSwitch
                  checked={props.settings.persistentBrowserOwner}
                  label="Keep Browser available without windows"
                  onCheckedChange={(checked) =>
                    props.onSettingsChange({ persistentBrowserOwner: checked })
                  }
                />
              </SettingRow>
            </div>
          </SettingsSection>
          {props.browserAutomationClient === undefined ? null : (
            <BrowserFlowsSection
              client={props.browserAutomationClient}
              {...(focusedSetting === undefined ? {} : { focusedSetting })}
            />
          )}
        </div>
      );
    case "connectors":
      // Package downloads is this host's own switch, so it stays reachable
      // while the extension catalog is loading or unavailable.
      return (
        <ConnectorsSection
          focusedSetting={focusedSetting}
          onApplyDeepLink={onApplyDeepLink}
          props={props}
        />
      );
    case "mcp-servers":
      return <McpServersSection onApplyDeepLink={onApplyDeepLink} props={props} />;
    case "claude-codex":
      return <ClaudeAndCodexSection onApplyDeepLink={onApplyDeepLink} props={props} />;
    case "skills":
      return <SkillsSection focusedSetting={focusedSetting} props={props} />;
    default:
      return null;
  }
}

/**
 * Whether the page draws a row now. One that is set up on another computer,
 * comes with a switch that is off, or is not read yet is not there, so the
 * page's scope line does not name it.
 */
function isRowDrawnHere(
  id: string,
  props: Pick<
    SettingsViewProps,
    | "agentRunSettingsClient"
    | "checkoutThreadController"
    | "folderSettings"
    | "settings"
    | "usageClient"
  >,
  notificationRows: { readonly phone: boolean; readonly automation: boolean },
): boolean {
  if (id === "host-phone-notifications") return notificationRows.phone;
  if (id === "host-automation-notifications") return notificationRows.automation;
  if (
    id === "checkout-default-model" ||
    id === "code-background-fetch" ||
    id === "code-auto-pull-default-branch" ||
    id.startsWith("code-worktree-")
  ) {
    return props.checkoutThreadController?.bootstrap !== undefined;
  }
  if (id.startsWith("code-toolchains-")) {
    return (
      props.checkoutThreadController?.bootstrap !== undefined &&
      props.checkoutThreadController.readCodeToolchains !== undefined
    );
  }
  if (id.startsWith("folder-default-") || id === "folder-strict") {
    return props.folderSettings?.settings !== undefined;
  }
  if (id.startsWith("thread-folders-")) return props.settings.threadFoldersEnabled;
  if (id.startsWith("subagent-") || id.startsWith("playbook-")) {
    return props.agentRunSettingsClient !== undefined;
  }
  if (USAGE_PREFERENCE_IDS.has(id)) return props.usageClient !== undefined;
  return true;
}

/** The paired browser and both desktop modes share the same registry, setup
 * flow and runtime controls. No local desktop bridge is used for this target. */
export function RemoteProviderSetup(
  remote: Omit<RemoteProviderControllers, "checkoutThreadClient" | "providerCloudSessionClient"> & {
    readonly providerCloudSessionClient?: ProviderCloudSessionClient;
    readonly focusedSetting?: SettingsSettingId | undefined;
    readonly onCatalogEntryChange?: (name: string | undefined) => void;
    /** Shows that computer's Octant Harness page, on an endpoint's own when one is named. */
    readonly onOpenHarness: (opening?: EndpointOpening) => void;
    readonly scanOnOpen?: boolean;
  },
) {
  const { port, focusedSetting, onCatalogEntryChange, onOpenHarness } = remote;
  const routing = useMemo(() => createNativeHarnessClient(port), [port]);
  const shell = useRemoteShellSettings(port);
  // A paired card shows the host's existing readings. Native capture setup
  // and launching a terminal stay on the computer running the provider.
  const usage = useMemo(() => {
    const { list } = createProviderUsageLimitsClient(port);
    return { list, refresh: list };
  }, [port]);
  const [catalogEntryOpen, setCatalogEntryOpen] = useState(false);
  const catalogChanged = useCallback(
    (name: string | undefined) => {
      setCatalogEntryOpen(name !== undefined);
      onCatalogEntryChange?.(name);
    },
    [onCatalogEntryChange],
  );
  const externalUrlHost =
    remote.externalUrlHost === undefined ? {} : { externalUrlHost: remote.externalUrlHost };
  return (
    <div className="settings-section-stack">
      {shell.error === undefined ? null : <SettingsProblem state={shell} />}
      <div
        className="settings-section-stack"
        hidden={catalogEntryOpen}
        id="settings-configured-providers"
      >
        <ProvidersSection
          scanOnOpen={remote.scanOnOpen === true}
          usageLimitsClient={usage}
          discoveryController={remote.discoveryController}
          endpointLinks={{
            onCheckModelTools: remote.providerController.checkModelTools,
            roles: { client: routing, hostId: LOCAL_HOST_ID },
          }}
          {...externalUrlHost}
          harness={pairedHarnessControl(shell, remote.providerController)}
          hostBridge={remote.keyHost}
          onOpenHarness={onOpenHarness}
          onProviderDeviceSignIn={remote.providerDeviceSignIn}
          onProviderOAuth={remote.providerOAuth}
          {...(remote.providerCloudSessionClient === undefined
            ? {}
            : { providerCloudSessionClient: remote.providerCloudSessionClient })}
          providerController={remote.providerController}
          showManagedOpenCodeUpdate={false}
        />
      </div>
      <div className="settings-beside-providers">
        <ProviderAdvancedSettings
          {...providerSettingsViewProps(
            remote.providerController,
            remote.keyHost,
            remote.externalUrlHost,
          )}
          catalog={
            <ProviderCatalogSection
              discoveryController={remote.discoveryController}
              {...externalUrlHost}
              hostBridge={remote.keyHost}
              onDetailChange={catalogChanged}
              onOpenModelEndpoints={() => onOpenHarness()}
              onOpenProviders={() =>
                requestAnimationFrame(() =>
                  document
                    .getElementById("settings-configured-providers")
                    ?.scrollIntoView?.({ block: "start" }),
                )
              }
              onProviderOAuth={remote.providerOAuth}
              providerController={remote.providerController}
            />
          }
          catalogEntryOpen={catalogEntryOpen}
          showManagedOpenCodeUpdate={false}
        >
          <RemoteComputerPreferences
            section="providers"
            port={remote.port}
            focusedSetting={focusedSetting}
            reading={shell}
          />
        </ProviderAdvancedSettings>
      </div>
    </div>
  );
}

function ProvidersSection(props: {
  readonly scanOnOpen?: boolean;
  readonly onOpenExperimental?: () => void;
  readonly providerController: ProviderController;
  readonly discoveryController: DiscoveryController | undefined;
  readonly endpointLinks: AddEndpointLinks;
  /** Octant Harness's switch on the computer shown. */
  readonly harness: OctantHarnessControl;
  readonly hostBridge?: ProviderKeyHost | null;
  readonly externalUrlHost?: ExternalUrlHost;
  readonly onOpenHarness: (opening?: EndpointOpening) => void;
  readonly selectRuntimeBinary?: OctantHostBridge["selectRuntimeBinary"];
  readonly showManagedOpenCodeUpdate?: boolean;
  readonly onProviderDeviceSignIn?: RemoteProviderControllers["providerDeviceSignIn"];
  readonly onProviderOAuth?: (
    command: ProviderOAuthCommand,
  ) => Promise<ProviderOAuthCommandResult | undefined>;
  readonly providerCloudSessionClient?: ProviderCloudSessionClient;
  readonly usageLimitsClient?: ProviderUsageLimitsClient;
}) {
  const discoveryController = props.discoveryController;
  const scan = discoveryController?.scan;
  const [scanAsked, setScanAsked] = useState(false);

  async function checkInstalledProviders(): Promise<void> {
    await discoveryController?.scan();
    // Discovery may auto-register installed runtimes while the scan is in
    // flight. Read the authoritative registry after the scan so those
    // instances are checked too; disabled auto-registered providers remain
    // untouched until the user explicitly enables them.
    const enabledInstanceIds = props.providerController
      .readInstances()
      .filter(
        (instance) =>
          instance.enabled &&
          !isMediaProfileDriverKind(instance.driverKind) &&
          !isOutsideDriverProviderInstance(instance),
      )
      .map((instance) => instance.id);
    await Promise.all(
      enabledInstanceIds.map((instanceId) => props.providerController.probe(instanceId)),
    );
  }

  useEffect(() => {
    if (scan === undefined || props.scanOnOpen === false) return;
    void scan();
  }, [scan, props.scanOnOpen]);

  const onLocateBinary = locateRuntimeBinary(
    props.providerController,
    discoveryController,
    props.selectRuntimeBinary,
  );
  const onUseScannedBinary = adoptScannedRuntimeBinary(
    props.providerController,
    discoveryController,
  );
  const providers = {
    ...providerSettingsViewProps(props.providerController, props.hostBridge, props.externalUrlHost),
    ...(props.onProviderOAuth === undefined ? {} : { onProviderOAuth: props.onProviderOAuth }),
    ...(props.onProviderDeviceSignIn === undefined
      ? {}
      : { onProviderDeviceSignIn: props.onProviderDeviceSignIn }),
    ...(props.providerCloudSessionClient === undefined
      ? {}
      : { providerCloudSessionClient: props.providerCloudSessionClient }),
    ...(discoveryController?.snapshot === undefined
      ? {}
      : { discoverySnapshot: discoveryController.snapshot }),
  };
  const { harness, onAddProvider, addDialog } = useHarnessAmongProviders({
    control: props.harness,
    links: props.endpointLinks,
    onOpenHarness: props.onOpenHarness,
    probeFailures: props.providerController.probeFailures,
    providers,
  });

  return (
    <div id="settings-providers">
      <ProviderSettingsView
        {...(props.onOpenExperimental === undefined
          ? {}
          : { onOpenExperimental: props.onOpenExperimental })}
        {...providers}
        {...(harness === undefined ? {} : { harness })}
        {...(props.showManagedOpenCodeUpdate === undefined
          ? {}
          : { showManagedOpenCodeUpdate: props.showManagedOpenCodeUpdate })}
        {...(props.usageLimitsClient === undefined
          ? {}
          : { usageLimitsClient: props.usageLimitsClient })}
        onAddProvider={onAddProvider}
        {...(onLocateBinary === undefined ? {} : { onLocateBinary })}
        {...(onUseScannedBinary === undefined ? {} : { onUseScannedBinary })}
        {...(discoveryController === undefined
          ? {}
          : {
              scan: {
                scanning:
                  discoveryController.scanning || props.providerController.probingIds.size > 0,
                onScan: async () => {
                  setScanAsked(true);
                  await checkInstalledProviders();
                },
              },
            })}
        discovery={
          discoveryController === undefined ? null : (
            <ProviderDiscoverySection
              asked={scanAsked}
              connectingPaths={discoveryController.connectingPaths}
              instances={props.providerController.instances}
              {...(discoveryController.message === undefined
                ? {}
                : { message: discoveryController.message })}
              onConnect={discoveryController.connect}
              onScan={checkInstalledProviders}
              scanning={
                discoveryController.scanning || props.providerController.probingIds.size > 0
              }
              snapshot={discoveryController.snapshot}
            />
          )
        }
      />
      {addDialog}
    </div>
  );
}

/**
 * Locate binary needs the desktop's native file picker: a browser or a paired
 * device has no picker authority, so the action is not offered there.
 */
function locateRuntimeBinary(
  providerController: ProviderController,
  discoveryController: DiscoveryController | undefined,
  selectRuntimeBinary: OctantHostBridge["selectRuntimeBinary"] | undefined,
): ((instanceId: ProviderInstanceId) => Promise<LocateBinaryOutcome>) | undefined {
  if (selectRuntimeBinary === undefined || discoveryController === undefined) return undefined;
  return async (instanceId) => {
    let picked: Awaited<ReturnType<typeof selectRuntimeBinary>>;
    try {
      picked = await selectRuntimeBinary();
    } catch (error) {
      return {
        kind: "refused",
        message: error instanceof Error ? error.message : "The binary picker failed.",
      };
    }
    if (picked.kind === "cancelled") return { kind: "cancelled" };
    const outcome = await discoveryController.locateBinary(instanceId, picked.receiptId);
    await refreshAfterLocated(providerController, instanceId, outcome);
    return outcome;
  };
}

/**
 * The card's offer to use a binary the latest scan found. It needs no picker:
 * the host takes only a path its own scan found for that runtime, and checks it
 * the way it checks a picked file.
 */
function adoptScannedRuntimeBinary(
  providerController: ProviderController,
  discoveryController: DiscoveryController | undefined,
):
  | ((instanceId: ProviderInstanceId, binaryPath: string) => Promise<LocateBinaryOutcome>)
  | undefined {
  if (discoveryController === undefined) return undefined;
  return async (instanceId, binaryPath) => {
    const outcome = await discoveryController.adoptScannedBinary(instanceId, binaryPath);
    await refreshAfterLocated(providerController, instanceId, outcome);
    return outcome;
  };
}

/** A relocated binary changes the instance; an enabled one is checked again. */
async function refreshAfterLocated(
  providerController: ProviderController,
  instanceId: ProviderInstanceId,
  outcome: LocateBinaryOutcome,
): Promise<void> {
  if (outcome.kind !== "located") return;
  await providerController.retry();
  const instance = providerController
    .readInstances()
    .find((candidate) => String(candidate.id) === String(instanceId));
  if (instance?.enabled === true) await providerController.probe(instanceId);
}

/**
 * Settings › Provider catalog. It reads the registry and the last discovery
 * scan and never starts a scan by being opened: looking on the host, adding,
 * turning on, and checking are each a step someone chooses. A configured
 * runtime's setup shows its own Providers & Models card, so sign-in, Locate
 * binary, and credentials (which stay in the host's keychain) are that card's.
 */
function ProviderCatalogSection(props: {
  readonly onOpenExperimental?: () => void;
  readonly providerController: ProviderController;
  readonly discoveryController: DiscoveryController | undefined;
  readonly hostBridge?: ProviderKeyHost | null;
  readonly externalUrlHost?: ExternalUrlHost;
  readonly selectRuntimeBinary?: OctantHostBridge["selectRuntimeBinary"];
  readonly onProviderOAuth?: (
    command: ProviderOAuthCommand,
  ) => Promise<ProviderOAuthCommandResult | undefined>;
  readonly onDetailChange: (entryName: string | undefined) => void;
  readonly onOpenModelEndpoints: () => void;
  readonly onOpenProviders: () => void;
}) {
  const controller = props.providerController;
  const client = controller.client;
  const discoveryController = props.discoveryController;
  const onLocateBinary = locateRuntimeBinary(
    controller,
    discoveryController,
    props.selectRuntimeBinary,
  );
  const onUseScannedBinary = adoptScannedRuntimeBinary(controller, discoveryController);
  const cardProps = {
    ...providerSettingsViewProps(controller, props.hostBridge, props.externalUrlHost),
    ...(props.onProviderOAuth === undefined ? {} : { onProviderOAuth: props.onProviderOAuth }),
  };
  const [setupOpen, setSetupOpen] = useState(false);
  return (
    <div id="settings-provider-catalog">
      {/* Every provider Octant can set up is a long reference list. Standing
          open under the providers a person already has, it made this page six
          screens tall; it opens when someone goes looking for one to add. */}
      <div className={setupOpen ? "provider-catalog-group" : "setgroup provider-catalog-group"}>
        <SettingsFold
          // A provider's setup replaces the catalog's lists, so it stands
          // without the fold's own row above it.
          {...(setupOpen ? { className: "provider-catalog--setup-open" } : {})}
          title="Provider catalog"
        >
          <ProviderCatalogView
            busy={controller.busy}
            {...(discoveryController === undefined
              ? {}
              : {
                  discovery: {
                    snapshot: discoveryController.snapshot,
                    scanning: discoveryController.scanning,
                    ...(discoveryController.message === undefined
                      ? {}
                      : { message: discoveryController.message }),
                    connectingPaths: discoveryController.connectingPaths,
                    onScan: discoveryController.scan,
                    onConnect: discoveryController.connect,
                  },
                })}
            instances={controller.instances}
            {...(controller.message === undefined ? {} : { message: controller.message })}
            observedByInstance={controller.observedByInstance}
            {...(client === undefined
              ? {}
              : {
                  onInstallCli: (driverKind: ProviderCliInstallDriverKind) =>
                    installProviderCli(client, driverKind),
                  onStopCliInstall: (driverKind: ProviderCliInstallDriverKind) =>
                    stopProviderCliInstall(client, driverKind),
                })}
            onDetailChange={(entryName) => {
              setSetupOpen(entryName !== undefined);
              props.onDetailChange(entryName);
            }}
            onOpenModelEndpoints={props.onOpenModelEndpoints}
            onOpenProviders={props.onOpenProviders}
            onProbe={(instanceId) => controller.probe(instanceId)}
            onSetEnabled={controller.setEnabled}
            probingIds={controller.probingIds}
            renderRuntimeCard={(instance) => (
              <ProviderSettingsList
                {...(props.onOpenExperimental === undefined
                  ? {}
                  : { onOpenExperimental: props.onOpenExperimental })}
                {...cardProps}
                {...(onLocateBinary === undefined ? {} : { onLocateBinary })}
                {...(onUseScannedBinary === undefined ? {} : { onUseScannedBinary })}
                discoverySnapshot={discoveryController?.snapshot}
                heading="Its provider"
                instances={[instance]}
                showReorder={false}
              />
            )}
            status={controller.status}
          />
        </SettingsFold>
      </div>
    </div>
  );
}

/** What a page shows of its provider instances before the first snapshot arrives. */
const NO_OBSERVED_STATES: ReadonlyMap<ProviderInstanceId, ProviderObservedState> = new Map();

interface SectionProps {
  readonly focusedSetting: SettingsSettingId | undefined;
  readonly props: SettingsViewProps;
}

function GeneralSection({ focusedSetting, props }: SectionProps) {
  const servingHostUpdateClient = useMemo(
    () =>
      props.hostBridge === undefined && props.hostUpdatePort !== undefined
        ? createHostUpdateClient(props.hostUpdatePort)
        : undefined,
    [props.hostBridge, props.hostUpdatePort],
  );
  // The profile is kept on the host, so the host's platform names its computer.
  const hostPlatform = useHostPlatform();
  // Only the Mac app has the ⌘Q menu accelerator the second press guards.
  const quitRow =
    props.hostBridge?.setQuitShortcutSecondPress === undefined || !isApplePlatform() ? null : (
      <SettingRow
        more="Quit in a menu still needs one press, and Octant always asks before it ends running work."
        focused={focusedSetting === settingId("quit-shortcut-second-press")}
        label="Press ⌘Q twice to quit"
        scope="app"
        settingId="quit-shortcut-second-press"
      >
        <OctantSwitch
          checked={props.settings.quitShortcutNeedsSecondPress}
          label="Press ⌘Q twice to quit"
          onCheckedChange={(checked) =>
            props.onSettingsChange({ quitShortcutNeedsSecondPress: checked })
          }
        />
      </SettingRow>
    );
  return (
    <section aria-label="General" className="settings-section-stack" id="settings-general">
      <section aria-label="Your profile" className="setgroup">
        <UserProfileSettingsView
          focused={focusedSetting === settingId("user-profile")}
          onSettingsChange={props.onSettingsChange}
          profile={props.settings.userProfile}
        />
        <HideAccountIdentitiesSettings
          focused={focusedSetting === settingId("hide-account-identities")}
        />
      </section>
      <BackgroundHostSettings
        bridge={props.hostBridge}
        focusedSetting={focusedSetting}
        frame={(rows) =>
          rows === null && quitRow === null ? null : (
            <SettingsSection title="Starting and quitting">
              <div className="setgroup">
                {rows}
                {quitRow}
              </div>
            </SettingsSection>
          )
        }
      />
      <SettingsSection title="Files">
        <div className="setgroup">
          <SettingRow
            description="Where Octant keeps the Projects it makes for you and copies of your artifacts."
            more="A Project can keep its artifact copies in a folder of its own."
            focused={focusedSetting === settingId("default-folder")}
            label="Default folder"
            scope="host"
            settingId="default-folder"
          >
            <DefaultFolderSettings
              folder={props.settings.defaultFolder}
              onFolderChange={(folder) => props.onSettingsChange({ defaultFolder: folder })}
            />
          </SettingRow>
        </div>
      </SettingsSection>
      <SettingsSection
        {...(props.hostBridge?.checkForAppUpdate === undefined
          ? {}
          : {
              description:
                "Octant updates itself only when you ask it to, and never while work is running.",
            })}
        title="Updates"
      >
        <div className="setgroup">
          <AppUpdateSettings
            servingHostUpdateClient={servingHostUpdateClient}
            automaticChecks={props.settings.automaticUpdateChecks}
            fleetUpdate={{
              localDisplayName: thisComputerName(hostPlatform),
              ...(props.providerController?.client === undefined
                ? {}
                : { localProviderClient: props.providerController.client }),
              ...(props.providerController?.snapshot === undefined
                ? {}
                : { localProviderSnapshot: props.providerController.snapshot }),
              ...(props.providerController?.latestVersions === undefined
                ? {}
                : { localLatestVersions: props.providerController.latestVersions }),
              ...(props.hostFederationLifecycle === undefined
                ? {}
                : { hostFederationLifecycle: props.hostFederationLifecycle }),
              ...(props.hostFederationTransports === undefined
                ? {}
                : { hostFederationTransports: props.hostFederationTransports }),
              ...(props.shieldServersClient === undefined
                ? {}
                : { shieldServersClient: props.shieldServersClient }),
            }}
            focused={focusedSetting === settingId("app-updates")}
            {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
            onAutomaticChecksChange={(enabled) =>
              props.onSettingsChange({ automaticUpdateChecks: enabled })
            }
            updateChannel={props.settings.updateChannel}
            onUpdateChannelChange={(updateChannel, releaseRing) =>
              props.onSettingsChange({ updateChannel, releaseRing })
            }
          />
        </div>
      </SettingsSection>
      <BuiltInWorkspacesSection client={props.extensionClient} focusedSetting={focusedSetting} />
    </section>
  );
}

/**
 * What Octant tells you and where: banners on this computer, pushes to a
 * paired phone, and an automation's alerts. They ended General, which had
 * grown past 4,900px, after the thread rules a person sets once.
 */
function NotificationsSection({
  focusedSetting,
  onAutomationRowShownChange,
  onPhoneRowShownChange,
  props,
}: SectionProps &
  Pick<ActiveSectionContentProps, "onAutomationRowShownChange" | "onPhoneRowShownChange">) {
  return (
    <section
      aria-label="Notifications"
      className="settings-section-stack"
      id="settings-notifications"
    >
      <DesktopNotificationSettings
        desktopApp={props.hostBridge?.notifyAttention !== undefined}
        focusedSetting={focusedSetting}
      />
      <PhoneNotificationSettings
        focusedSetting={focusedSetting}
        hub={hubAdministrationOf(props.hostBridge)}
        onRowShownChange={onPhoneRowShownChange}
      />
      {props.automationNotificationClient === undefined ? (
        <SettingsSection title="Automation notifications">
          <SettingsState kind="empty">
            Notifications about automations are set up on the computer running Octant.
          </SettingsState>
        </SettingsSection>
      ) : (
        <AutomationNotificationSettings
          client={props.automationNotificationClient}
          focused={focusedSetting === "host-automation-notifications"}
          onRowShownChange={onAutomationRowShownChange}
        />
      )}
    </section>
  );
}

/** Settings › Connectors: the services agents can use, cloud documents and package downloads. */
function ConnectorsSection({
  focusedSetting,
  onApplyDeepLink,
  props,
}: SectionProps & { readonly onApplyDeepLink: (link: SettingsDeepLink) => void }) {
  const otherComputers = useHostFederationStack()?.transports;
  return (
    <div className="settings-section-stack" id="settings-connectors">
      {props.extensionClient === undefined ? (
        <SettingsSection title="Connectors">
          <SettingsEmptyRow>Connectors are set up on the computer running Octant.</SettingsEmptyRow>
        </SettingsSection>
      ) : (
        <ExtensionsSettingsView
          client={props.extensionClient}
          onOpenIntegrations={() => onApplyDeepLink({ section: "integrations" })}
          onOpenServers={() => onApplyDeepLink({ section: "mcp-servers" })}
          {...(props.cloudDocumentSetupClient === undefined ||
          props.hostBridge?.openBrowserExternal === undefined
            ? {}
            : {
                cloudDocuments: (
                  <CloudDocumentSettings
                    client={props.cloudDocumentSetupClient}
                    openBrowserExternal={props.hostBridge.openBrowserExternal}
                    focused={focusedSetting === "cloud-documents"}
                  />
                ),
              })}
          {...(otherComputers === undefined ? {} : { otherComputers })}
          showHeading={false}
          surface="connectors"
        />
      )}
      <SettingsSection title="Downloads">
        <div className="setgroup">
          <SettingRow
            description="Lets Octant look for new versions and download providers and Connectors."
            focused={focusedSetting === settingId("marketplace-fetches")}
            label="Package downloads"
            scope="host"
            settingId="marketplace-fetches"
          >
            <PackageDownloadSettings
              enabled={props.settings.marketplaceFetchesEnabled}
              onEnabledChange={(enabled) =>
                props.onSettingsChange({ marketplaceFetchesEnabled: enabled })
              }
            />
          </SettingRow>
          <PackageDownloadDisclosure />
        </div>
      </SettingsSection>
    </div>
  );
}

/** The Claude Code and Codex accounts on this host, as the tooling page lists them. */
function toolingAccounts(controller: SettingsViewProps["providerController"]) {
  return (controller?.instances ?? []).flatMap((instance) =>
    instance.driverKind === "claude" || instance.driverKind === "codex"
      ? [
          {
            id: String(instance.id),
            displayName: instance.displayName,
            driverKind: instance.driverKind,
            nativeSetup: instance.nativeSetup !== false,
          },
        ]
      : [],
  );
}

/** Settings › MCP servers: every server agents can use here, with a switch each. */
function McpServersSection({
  onApplyDeepLink,
  props,
}: Pick<SectionProps, "props"> & {
  readonly onApplyDeepLink: (link: SettingsDeepLink) => void;
}) {
  const otherComputers = useHostFederationStack()?.transports;
  const instances = props.providerController?.instances;
  const ownProviders = useMemo(() => providersRunningAsThemselves(instances ?? []), [instances]);
  return (
    <div className="settings-section-stack" id="settings-mcp-servers">
      {props.extensionClient === undefined ? (
        <SettingsSection title="MCP servers">
          <SettingsEmptyRow>
            MCP servers are set up on the computer running Octant.
          </SettingsEmptyRow>
        </SettingsSection>
      ) : (
        <McpServersSettings
          blockedTools={props.blockedToolsClient}
          client={props.extensionClient}
          onOpenClaudeAndCodex={() => onApplyDeepLink({ section: "claude-codex" })}
          onOpenIntegrations={() => onApplyDeepLink({ section: "integrations" })}
          onOpenToolApprovals={() =>
            onApplyDeepLink({ section: "permissions", setting: settingId("tool-approvals") })
          }
          {...(otherComputers === undefined ? {} : { otherComputers })}
          ownProviders={ownProviders}
        />
      )}
    </div>
  );
}

/**
 * Settings › Claude and Codex: what a person adds to those programs
 * themselves. It is a page of its own because opening it asks each program for
 * its list, and Claude Code starts its servers to answer.
 */
function ClaudeAndCodexSection({
  onApplyDeepLink,
  props,
}: Pick<SectionProps, "props"> & {
  readonly onApplyDeepLink: (link: SettingsDeepLink) => void;
}) {
  return (
    <div className="settings-section-stack" id="settings-claude-codex">
      {props.providerToolingClient === undefined || props.providerController === undefined ? (
        <SettingsSection title="Claude and Codex">
          <SettingsEmptyRow>
            Tools for Claude Code and Codex are added on the computer running Octant.
          </SettingsEmptyRow>
        </SettingsSection>
      ) : (
        <ProviderToolingPanel
          accounts={toolingAccounts(props.providerController)}
          client={props.providerToolingClient}
          localHost
          onOpenRunAsItself={(accountId) =>
            onApplyDeepLink({
              section: "providers",
              setting: settingId(nativeSetupRowId(accountId)),
            })
          }
        />
      )}
    </div>
  );
}

/**
 * Settings › Skills: discovered SKILL.md files and skill folder sources. The
 * count of saved skill-folder changes tells discovery to re-index once the host
 * holds the new folders.
 */
function SkillsSection({ focusedSetting, props }: SectionProps) {
  const [skillFolderSaves, setSkillFolderSaves] = useState(0);
  const [skillRoots, setSkillRoots] = useState<ReadonlyArray<SkillRootStatus>>([]);
  const sources = (
    <SkillSourcesSection
      focusedSetting={focusedSetting}
      onFoldersSaved={() => setSkillFolderSaves((count) => count + 1)}
      props={props}
      skillRoots={skillRoots}
    />
  );
  return (
    <div className="settings-section-stack" id="settings-skills">
      {props.extensionClient === undefined ? (
        sources
      ) : (
        <ExtensionsSettingsView
          client={props.extensionClient}
          {...(focusedSetting === undefined ? {} : { focusedSetting: String(focusedSetting) })}
          onSkillRootsChanged={setSkillRoots}
          showHeading={false}
          skillFoldersKey={`${JSON.stringify(props.settings.skillFolders)}:${skillFolderSaves}`}
          sources={sources}
          surface="skills"
        />
      )}
    </div>
  );
}

/** Skill folders beyond a Project's `.agents/skills` and `~/.agents/skills`. */
function SkillSourcesSection({
  onFoldersSaved,
  props,
  skillRoots,
}: SectionProps & {
  readonly onFoldersSaved: () => void;
  readonly skillRoots: ReadonlyArray<SkillRootStatus>;
}) {
  return (
    <SettingsSection
      title="Skill folders"
      actions={
        props.extensionClient === undefined ? undefined : (
          <OctantButton
            aria-label="Refresh folder status"
            onClick={onFoldersSaved}
            type="button"
            variant="secondary"
          >
            Refresh
          </OctantButton>
        )
      }
    >
      <SkillFolderSettingsPanel
        {...(props.pickSkillFolder === undefined ? {} : { pickFolder: props.pickSkillFolder })}
        statuses={skillRoots}
        onChange={async (skillFolders) => {
          const accepted = await props.onSettingsChange({ skillFolders });
          if (accepted !== false) onFoldersSaved();
          return accepted;
        }}
        value={props.settings.skillFolders}
      />
    </SettingsSection>
  );
}

function KeybindingsSection({ focusedSetting }: Pick<SectionProps, "focusedSetting">) {
  return (
    <section aria-label="Keybindings" className="settings-section-stack" id="settings-keybindings">
      {/* The page title names the shortcuts already: the search is the first
          group's row, then each area is a group of its own and a link in the
          page's "On this page" row. */}
      <KeybindingSettings
        focused={focusedSetting === settingId("keybindings")}
        jsonFocused={focusedSetting === settingId("keybindings.json")}
      />
      <SettingsSection title="Typing in the composer">
        <div className="setgroup">
          <ComposerSendKeySettings focused={focusedSetting === settingId("send-key")} />
          <MarkdownAsYouTypeSettings
            focused={focusedSetting === settingId("markdown-as-you-type")}
          />
        </div>
      </SettingsSection>
    </section>
  );
}

interface AppearanceSectionProps extends SectionProps {
  readonly capabilities: SettingsNativeCapabilities;
}

/** Whether a page's setting exists in this window, by its id. */
function settingAvailability(
  page: SettingsSectionId,
  capabilities: SettingsNativeCapabilities,
): (id: string) => boolean {
  const section = findSection(octantSettingsRegistry, page);
  return (id) => {
    const setting = section === undefined ? undefined : findSetting(section, settingId(id));
    return setting !== undefined && isSettingAvailable(setting, capabilities);
  };
}

/**
 * What lies behind the whole window, the panels beside the stage included: a
 * picture they are glass over, or one drawn in the theme's own ink, which they
 * stay nearly solid over (theme/AppBackdrop.tsx).
 */
function useGroundBehindWindow(
  props: Pick<SettingsViewProps, "themeController">,
): "picture" | "drawn" | undefined {
  const theme = useAskedContrast(props.themeController?.draft ?? props.themeController?.settings);
  return useMemo(() => {
    if (theme === undefined) return undefined;
    const ground = resolveAppBackground(theme);
    if (ground.kind === "none" || !ground.coversSidebar) return undefined;
    return drawnInInk(ground) ? "drawn" : "picture";
  }, [theme]);
}

/**
 * Settings › Appearance: the colours, the window's glass and what is drawn
 * behind the work. How text is set is on Text.
 */
function AppearanceSection({ focusedSetting, props, capabilities }: AppearanceSectionProps) {
  const isAvailable = settingAvailability("appearance", capabilities);
  const theme = props.themeController;
  const increasedContrast = useIncreasedContrast();
  const themeDraft = theme?.draft ?? theme?.settings;
  const ground = useGroundBehindWindow(props);
  const systemReducesTransparency = useMediaQueryMatches("(prefers-reduced-transparency: reduce)");
  // The page draws the glass over a picture itself, so the window's host never
  // stands in its way there.
  const groundNote = systemReducesTransparency
    ? glassOffNote("reduced-transparency", true)
    : themeDraft?.reducedTransparency === true
      ? "Glass is off because Reduced transparency is on."
      : ground === "drawn"
        ? "The side panels stay nearly solid over this background, so they can be read."
        : undefined;
  const glass = {
    settings: props.settings,
    sidebarBackground: theme?.draft?.sidebarBackground ?? props.settings.sidebarBackground,
    unavailable: ground === undefined ? props.glassUnavailable === true : groundNote !== undefined,
  };
  const mode =
    themeDraft === undefined
      ? "dark"
      : resolveEffectiveThemeMode(
          themeDraft,
          typeof window !== "undefined" &&
            window.matchMedia?.("(prefers-color-scheme: dark)").matches === true,
        );
  const glassRows = isAvailable("glass-tint") ? (
    <GlassSettings
      {...glass}
      focusedSetting={focusedSetting}
      mode={mode}
      offNote={
        (ground === undefined ? props.glassOffNote : groundNote) ?? glassOffNote(null, false)
      }
      onSettingsChange={(patch) => void props.onSettingsChange(patch)}
      over={ground === undefined ? "desktop" : "scenery"}
      theme={theme}
    />
  ) : undefined;
  // A change made before the theme has been read has no draft to join and
  // would be dropped without a word, so the scenery's controls wait for it.
  const scenery =
    theme?.draft === undefined || !isAvailable("app-background") ? undefined : (
      <AppBackgroundSettings
        background={theme.draft.appBackground ?? DEFAULT_APP_BACKGROUND}
        focused={focusedSetting === settingId("app-background")}
        increasedContrast={increasedContrast || theme.draft.increasedContrast === true}
        latest={() => theme.latest()?.appBackground ?? DEFAULT_APP_BACKGROUND}
        library={props.backgroundImageLibrary}
        mono={theme.draft.style === "mono"}
        onChange={(appBackground) => {
          void theme.applyPatch({ appBackground });
        }}
      />
    );
  return (
    <section aria-label="Appearance" className="settings-section-stack" id="settings-appearance">
      {theme === undefined ? (
        <SettingsSection title="Glass">
          <div className="setgroup">{glassRows}</div>
        </SettingsSection>
      ) : (
        <ThemeAppearanceEditor
          controller={theme}
          glass={glassRows}
          glassArea={glassAreaOf(glass)}
          part="look"
          photoLibrary={props.backgroundImageLibrary}
          scenery={scenery}
          {...(focusedSetting === undefined ? {} : { focusedSetting })}
        />
      )}
    </section>
  );
}

/** Settings › Text: how type is set, in the app and in what you read. */
function TextSection({ focusedSetting, props, capabilities }: AppearanceSectionProps) {
  const isAvailable = settingAvailability("text", capabilities);
  const reading = (
    <SettingsSection title="Reading">
      <div className="setgroup">
        {isAvailable("transcript-text-size") ? (
          <SettingRow
            description={
              <span className="settings-font-sample settings-font-sample--transcript">
                Sample text
              </span>
            }
            focused={focusedSetting === settingId("transcript-text-size")}
            label="Transcript text size"
            scope="app"
            settingId="transcript-text-size"
          >
            <OctantToggleGroup<ShellSettings["transcriptTextSize"]>
              aria-label="Transcript text size"
              onValueChange={(value) => {
                const selected = value[0];
                if (selected !== undefined)
                  props.onSettingsChange({ transcriptTextSize: selected });
              }}
              value={[props.settings.transcriptTextSize]}
            >
              <OctantToggleGroupItem value="small">Small</OctantToggleGroupItem>
              <OctantToggleGroupItem value="medium">Medium</OctantToggleGroupItem>
              <OctantToggleGroupItem value="large">Large</OctantToggleGroupItem>
            </OctantToggleGroup>
          </SettingRow>
        ) : null}
        {isAvailable("transcript-width") ? (
          <SettingRow
            description="Also sets the composer's width."
            focused={focusedSetting === settingId("transcript-width")}
            label="Transcript width"
            scope="app"
            settingId="transcript-width"
          >
            <OctantToggleGroup<ShellSettings["transcriptWidth"]>
              aria-label="Transcript width"
              onValueChange={(value) => {
                const selected = value[0];
                if (selected !== undefined) props.onSettingsChange({ transcriptWidth: selected });
              }}
              value={[props.settings.transcriptWidth]}
            >
              <OctantToggleGroupItem value="narrow">Narrow</OctantToggleGroupItem>
              <OctantToggleGroupItem value="medium">Medium</OctantToggleGroupItem>
              <OctantToggleGroupItem value="wide">Wide</OctantToggleGroupItem>
            </OctantToggleGroup>
          </SettingRow>
        ) : null}
      </div>
    </SettingsSection>
  );
  return (
    <section aria-label="Text" className="settings-section-stack" id="settings-text">
      {props.themeController === undefined ? (
        reading
      ) : (
        <ThemeAppearanceEditor
          afterTypography={reading}
          controller={props.themeController}
          part="text"
          {...(focusedSetting === undefined ? {} : { focusedSetting })}
        />
      )}
    </section>
  );
}

function WorktreesSection({ focusedSetting, props, capabilities }: AppearanceSectionProps) {
  const [refreshKey, setRefreshKey] = useState(0);
  const executeCheckoutThreadCommand = props.checkoutThreadController?.execute;
  const checkLocation = useCallback(
    async (location: string, signal: AbortSignal) => {
      const result = await executeCheckoutThreadCommand?.(
        { kind: "check-code-worktree-location", location },
        signal,
      );
      return result?.kind === "worktree-location-checked" ? result : undefined;
    },
    [executeCheckoutThreadCommand],
  );
  const runCleanupNow = useCallback(
    async (signal: AbortSignal) => {
      const result = await executeCheckoutThreadCommand?.(
        { kind: "run-code-worktree-cleanup-sweep" },
        signal,
      );
      if (result?.kind === "worktree-cleanup-sweep-ran") {
        if (result.reclaimedCount > 0 || (result.abandonedCount ?? 0) > 0) {
          setRefreshKey((count) => count + 1);
        }
        return result;
      }
      return undefined;
    },
    [executeCheckoutThreadCommand],
  );
  return (
    <div className="settings-code-stack" id="settings-worktrees">
      {props.checkoutThreadController?.bootstrap === undefined ? null : (
        <CodeWorktreeSettingsSection
          offerEnvFileCloning={capabilities.envFileCloningOffered === true}
          checkoutProjects={props.checkoutProjects}
          focusedSetting={focusedSetting}
          onUpdate={props.checkoutThreadController.updateSettings}
          settings={props.checkoutThreadController.bootstrap.settings}
          {...(props.pickWorktreeFolder === undefined
            ? {}
            : { pickLocation: props.pickWorktreeFolder })}
          {...(capabilities.worktreeListsAvailable ? { checkLocation, runCleanupNow } : {})}
        />
      )}
      <ArchivedWorktreesSettings
        client={props.archivedWorktreesClient}
        focusedSetting={focusedSetting}
        projectNames={props.projectNames ?? NO_PROJECT_NAMES}
        refreshKey={refreshKey}
      />
      <CleanedUpWorktreesSettings
        client={props.archivedWorktreesClient}
        focusedSetting={focusedSetting}
        projectNames={props.projectNames ?? NO_PROJECT_NAMES}
        refreshKey={refreshKey}
      />
      <HostWorktreesSettings client={props.diskCleanupClient} focusedSetting={focusedSetting} />
    </div>
  );
}

/**
 * How the sidebar is laid out and what its rows say. Split from Appearance,
 * whose page had grown to twelve sections: this one is about one surface and
 * the choices people make about it once.
 */
function SidebarSection({ focusedSetting, props, capabilities }: AppearanceSectionProps) {
  const sidebarDecorationSuspended = useGroundBehindWindow(props) !== undefined;
  const isAvailable = settingAvailability("sidebar", capabilities);
  const hostEffectivePlugins = useFirstPartyPluginsEffective();
  const effectivePlugins = props.effectivePlugins ?? hostEffectivePlugins;
  return (
    <section aria-label="Sidebar" className="settings-section-stack" id="settings-sidebar">
      <SettingsSection title="Layout">
        <div className="setgroup">
          {isAvailable("sidebar-width") ? (
            <SettingRow
              focused={focusedSetting === settingId("sidebar-width")}
              label="Sidebar width"
              scope="app"
              settingId="sidebar-width"
            >
              <SliderField
                aria-label="Sidebar width"
                className="settings-view__range"
                // A width saved by dragging the sidebar's edge is fractional, and
                // the read-out showed all of it: "357.890625px".
                format={(value) => `${String(Math.round(value))} px`}
                max={420}
                min={220}
                onChange={(event) =>
                  props.onSettingsChange({ sidebarWidth: Number(event.currentTarget.value) })
                }
                value={props.settings.sidebarWidth}
              />
            </SettingRow>
          ) : null}
          {isAvailable("sidebar-collapsed") ? (
            <SettingRow
              focused={focusedSetting === settingId("sidebar-collapsed")}
              label="Icon rail"
              scope="app"
              settingId="sidebar-collapsed"
            >
              <OctantToggleGroup<ShellSettings["sidebarCollapsedPresentation"]>
                aria-label="Icon rail"
                onValueChange={(value) => {
                  const selected = value[0];
                  if (selected !== undefined) {
                    props.onSettingsChange({ sidebarCollapsedPresentation: selected });
                  }
                }}
                value={[props.settings.sidebarCollapsedPresentation]}
              >
                <OctantToggleGroupItem value="always">Always</OctantToggleGroupItem>
                <OctantToggleGroupItem value="rail">When hidden</OctantToggleGroupItem>
                <OctantToggleGroupItem value="hidden">Never</OctantToggleGroupItem>
              </OctantToggleGroup>
            </SettingRow>
          ) : null}
          {isAvailable("sidebar-usage") ? (
            <SettingRow
              description="Shows what is left of your plan as a ring around your picture, or as a button."
              focused={focusedSetting === settingId("sidebar-usage")}
              label="Plan usage"
              more="The ring shows the plan that runs out first. The button opens Usage, and pointing at it lists every account. Both stand at the foot of the icon rail, so they show only while the rail does."
              scope="app"
              settingId="sidebar-usage"
            >
              <OctantToggleGroup<ShellSettings["sidebarUsagePresentation"]>
                aria-label="Plan usage"
                onValueChange={(value) => {
                  const selected = value[0];
                  if (selected !== undefined) {
                    props.onSettingsChange({ sidebarUsagePresentation: selected });
                  }
                }}
                value={[props.settings.sidebarUsagePresentation]}
              >
                <OctantToggleGroupItem value="ring">Ring</OctantToggleGroupItem>
                <OctantToggleGroupItem value="button">Button</OctantToggleGroupItem>
                <OctantToggleGroupItem value="hidden">Hidden</OctantToggleGroupItem>
              </OctantToggleGroup>
            </SettingRow>
          ) : null}
        </div>
      </SettingsSection>
      <SettingsSection title="Thread list">
        <div className="setgroup">
          {isAvailable("sidebar-list-headings") ? (
            <SettingRow
              description="Groups threads under Needs you, Finished and Earlier instead of in one list."
              focused={focusedSetting === settingId("sidebar-list-headings")}
              label="Headings in the thread list"
              more="The Activity view uses these headings. Without them, the threads that wait on you come first and the rest follow, newest first."
              scope="app"
              settingId="sidebar-list-headings"
            >
              <OctantSwitch
                checked={props.settings.sidebarListHeadings === true}
                describedBy="sidebar-list-headings-description"
                label="Headings in the thread list"
                onCheckedChange={(checked) =>
                  props.onSettingsChange({ sidebarListHeadings: checked })
                }
              />
            </SettingRow>
          ) : null}
          <ThreadGroupsSettings
            focusedSetting={focusedSetting}
            onSettingsChange={props.onSettingsChange}
            settings={props.settings}
          />
          <SettingRow
            focused={focusedSetting === settingId("project-view-switcher")}
            label="Project view switcher"
            scope="app"
            settingId="project-view-switcher"
          >
            <OctantToggleGroup<ShellSettings["projectViewSwitcherPresentation"]>
              aria-label="Project view switcher"
              onValueChange={(value) => {
                const selected = value[0];
                if (selected !== undefined) {
                  props.onSettingsChange({ projectViewSwitcherPresentation: selected });
                }
              }}
              value={[props.settings.projectViewSwitcherPresentation]}
            >
              <OctantToggleGroupItem value="dropdown">Dropdown</OctantToggleGroupItem>
              <OctantToggleGroupItem value="inline">Buttons</OctantToggleGroupItem>
            </OctantToggleGroup>
          </SettingRow>
        </div>
      </SettingsSection>
      <SettingsSection title="Destinations">
        <div className="setgroup">
          {isAvailable("sidebar-destinations") ? (
            <SettingRow
              description="Drag a destination to move it, or use its menu."
              focused={focusedSetting === settingId("sidebar-destinations")}
              label="Sidebar destinations"
              scope="app"
              settingId="sidebar-destinations"
            >
              <SidebarDestinationSettings
                customization={props.settings.sidebarDestinations}
                moreEnabled={props.settings.sidebarMoreEnabled}
                waitOf={(id) =>
                  sidebarDestinationWait(id, {
                    plugins: effectivePlugins,
                    githubIssues: props.githubIssuesReadAvailable,
                    linearIssues: props.linearIssuesRead,
                  })
                }
                onChange={(sidebarDestinations) => props.onSettingsChange({ sidebarDestinations })}
              />
            </SettingRow>
          ) : null}
          {isAvailable("sidebar-more") ? (
            <SettingRow
              description="Puts destinations you use less under a More button instead of in the account menu."
              focused={focusedSetting === settingId("sidebar-more")}
              label="More row in the sidebar"
              scope="app"
              settingId="sidebar-more"
            >
              <OctantSwitch
                checked={props.settings.sidebarMoreEnabled}
                describedBy="sidebar-more-description"
                label="More row in the sidebar"
                onCheckedChange={(checked) =>
                  props.onSettingsChange({ sidebarMoreEnabled: checked })
                }
              />
            </SettingRow>
          ) : null}
        </div>
      </SettingsSection>
      <SettingsSection title="Background">
        <div className="setgroup">
          {isAvailable("sidebar-background") ? (
            <SidebarBackgroundSettings
              focused={focusedSetting === settingId("sidebar-background")}
              suspended={sidebarDecorationSuspended}
              background={
                props.themeController?.draft?.sidebarBackground ?? props.settings.sidebarBackground
              }
              onSettingsChange={(patch) => {
                if (patch.sidebarBackground !== undefined && props.themeController !== undefined) {
                  void props.themeController.applyPatch({
                    sidebarBackground: patch.sidebarBackground,
                  });
                } else {
                  props.onSettingsChange(patch);
                }
              }}
            />
          ) : null}
        </div>
      </SettingsSection>
      <SettingsSection title="Thread rows">
        <div className="setgroup">
          <SidebarRowDetailsSettings
            focusedSetting={focusedSetting}
            onChange={(sidebarRowLayouts) =>
              props.onSettingsChange({
                sidebarRowLayouts,
                sidebarRowProperties: sidebarRowPropertiesFromLayouts(sidebarRowLayouts),
                showThreadProviderIcons:
                  sidebarRowLayoutHasField(sidebarRowLayouts.projects, "provider") ||
                  sidebarRowLayoutHasField(sidebarRowLayouts.activity, "provider"),
              })
            }
            value={resolveSidebarRowLayouts({
              sidebarRowLayouts: props.settings.sidebarRowLayouts,
              sidebarRowProperties: props.settings.sidebarRowProperties,
              showThreadProviderIcons: props.settings.showThreadProviderIcons,
            })}
          />
        </div>
      </SettingsSection>
    </section>
  );
}

interface MaintenanceSectionProps extends SectionProps {
  readonly capabilities: SettingsNativeCapabilities;
}

interface DiagnosticsReportsSectionProps extends SectionProps {
  readonly diagnosticsExportClient?: DiagnosticsExportClient;
}

/**
 * Usage has two honest answers and this page owes the reader the useful one
 * first.
 *
 * The Octant ledger counts what this host recorded, and states plainly that it
 * has no pricing metadata, so it can never say what anything cost. The
 * provider history reads what the installed providers wrote down themselves,
 * which does carry cost, a daily series, and a per-model share. The cost view
 * was reachable only from a per-thread link, so the page a person opens from
 * the account menu was the one that structurally cannot answer "what am I
 * spending". It leads now, and the ledger stays one row away.
 */
function UsageSettingsSection(props: {
  readonly client: UsageClient;
  readonly historyClient?: LocalUsageHistoryClient;
  readonly limits?: ReactNode;
  readonly providers?: ReadonlyArray<ProviderInstance>;
  readonly onOpenSubject?: (subjectType: string, subjectId: string) => void;
  readonly onOpenProviders: () => void;
  /** Whether the part in front is the one with the preferences. */
  readonly onRowsShownChange: (shown: boolean) => void;
  readonly focusedSetting: SettingsSettingId | undefined;
  readonly settings: ShellSettings;
  readonly onSettingsChange: SettingsViewProps["onSettingsChange"];
}) {
  // The preferences decide what happens when spending meets a limit, so they
  // sit under Spending (under Requests where this host has no Spending), and a
  // search that lands on one opens that part.
  const preferencesSource = props.historyClient === undefined ? "octant" : "provider";
  const { open: source, onOpen: setSource } = useSettingsOwnParts([
    ...(props.historyClient === undefined ? [] : [{ id: "provider", label: "Spending" }]),
    { id: "octant", label: "Requests" },
    // It reads the same host as Requests, so it is always offered.
    { id: "diagnostics", label: "Turn health" },
  ]);
  const focusedPreference =
    props.focusedSetting !== undefined && USAGE_PREFERENCE_IDS.has(String(props.focusedSetting));
  useEffect(() => {
    if (focusedPreference) setSource(preferencesSource);
  }, [focusedPreference, preferencesSource, setSource]);
  const { onRowsShownChange } = props;
  const rowsShown = source === preferencesSource;
  // Before the part is painted, so the page's scope line never stands over one
  // without the rows it names.
  useLayoutEffect(() => {
    onRowsShownChange(rowsShown);
    return () => onRowsShownChange(true);
  }, [onRowsShownChange, rowsShown]);
  return (
    <div className="settings-usage-stack" id="settings-usage">
      {source === "diagnostics" ? (
        <TurnDiagnosticsWorkspace
          client={props.client}
          embedded
          {...(props.providers === undefined ? {} : { providers: props.providers })}
          {...(props.onOpenSubject === undefined ? {} : { onOpenSubject: props.onOpenSubject })}
        />
      ) : source === "provider" && props.historyClient !== undefined ? (
        <ProviderUsageHistoryWorkspace
          client={props.historyClient}
          embedded
          onOpenProviders={props.onOpenProviders}
          {...(props.limits === undefined ? {} : { limits: props.limits })}
        />
      ) : (
        <>
          <UsageDashboard client={props.client} showHeading={false} />
          {props.limits}
        </>
      )}
      {!rowsShown ? null : (
        <SettingsSection ariaLabel="Usage preferences" title="Preferences">
          <div className="setgroup">
            <SettingRow
              description="On threads and Projects, where a ceiling that is set always shows."
              focused={props.focusedSetting === settingId("spend-ceiling-shown")}
              label="Show spend ceiling"
              scope="app"
              settingId="spend-ceiling-shown"
            >
              <OctantSwitch
                checked={props.settings.spendCeilingShown}
                describedBy="spend-ceiling-shown-description"
                label="Show spend ceiling"
                onCheckedChange={(checked) =>
                  props.onSettingsChange({ spendCeilingShown: checked })
                }
              />
            </SettingRow>
            <SettingRow
              description="Goes on by itself when the limit resets, never after a billing problem."
              focused={props.focusedSetting === settingId("usage-limit-resume-by-default")}
              label="Resume at reset by default"
              scope="host"
              settingId="usage-limit-resume-by-default"
            >
              <OctantSwitch
                checked={props.settings.usageLimitResumeAtResetByDefault === true}
                label="Resume at reset by default"
                onCheckedChange={(checked) =>
                  props.onSettingsChange({ usageLimitResumeAtResetByDefault: checked })
                }
              />
            </SettingRow>
            <SettingRow
              description="Hidden until the limit resets, and nothing starts by itself then."
              focused={props.focusedSetting === settingId("usage-limit-snooze-by-default")}
              label="Snooze until reset by default"
              scope="host"
              settingId="usage-limit-snooze-by-default"
            >
              <OctantSwitch
                checked={props.settings.usageLimitSnoozeUntilResetByDefault === true}
                label="Snooze until reset by default"
                onCheckedChange={(checked) =>
                  props.onSettingsChange({ usageLimitSnoozeUntilResetByDefault: checked })
                }
              />
            </SettingRow>
          </div>
        </SettingsSection>
      )}
    </div>
  );
}

const USAGE_PREFERENCE_IDS: ReadonlySet<string> = new Set([
  "spend-ceiling-shown",
  "usage-limit-resume-by-default",
  "usage-limit-snooze-by-default",
]);

type LayoutAnswer = "reset" | "undone" | "partly-undone";

const LAYOUT_ANSWERS: Readonly<Record<LayoutAnswer, string>> = {
  reset: "Layout reset.",
  undone: "Your panes are back.",
  "partly-undone": "Not every pane could be put back.",
};

/** The layout resets, at the end of This computer. */
function MaintenanceSection({ focusedSetting, props, capabilities }: MaintenanceSectionProps) {
  const resetBoundsAvailable = isSettingAvailable(
    findSetting(HOST_SECTION(), settingId("reset-window-bounds"))!,
    capabilities,
  );
  // The panes are behind Settings, so the row is where a reset can be seen.
  const [layout, setLayout] = useState<LayoutAnswer>();
  const [layoutBusy, setLayoutBusy] = useState(false);
  const resetButton = useRef<HTMLButtonElement>(null);
  const undo = props.onUndoLayoutReset;
  async function resetLayout() {
    setLayout(undefined);
    if ((await props.onResetLayout()) !== false) setLayout("reset");
  }
  async function undoReset(putBack: () => Promise<boolean>) {
    setLayoutBusy(true);
    // Undo leaves with its answer, so the keyboard goes back to the button beside it.
    resetButton.current?.focus();
    setLayout((await putBack()) ? "undone" : "partly-undone");
    setLayoutBusy(false);
  }
  return (
    <SettingsSection id="settings-maintenance" title="Maintenance">
      <div className="setgroup">
        {/* The row names what Reset acts on. The spoken name keeps the whole phrase. */}
        <SettingRow
          description="Replaces the panes in this workspace with one start pane."
          more="Your threads and other layouts are kept. Sidebar and dock settings stay the same."
          focused={focusedSetting === settingId("reset-layout")}
          label="Pane layout"
          result={layout === undefined ? undefined : LAYOUT_ANSWERS[layout]}
          scope="app"
          settingId="reset-layout"
        >
          <div className="host-settings__controls">
            {layout === "reset" && undo !== undefined ? (
              <OctantButton
                aria-label="Undo pane layout reset"
                className="settings-view__action"
                disabled={layoutBusy}
                onClick={() => void undoReset(undo)}
                type="button"
                variant="ghost"
              >
                Undo
              </OctantButton>
            ) : null}
            <OctantButton
              aria-label="Reset pane layout"
              className="settings-view__action"
              ref={resetButton}
              onClick={() => void resetLayout()}
              type="button"
              variant="secondary"
            >
              Reset
            </OctantButton>
          </div>
        </SettingRow>
        {resetBoundsAvailable ? (
          <SettingRow
            more="Your data is kept."
            focused={focusedSetting === settingId("reset-window-bounds")}
            label="Window size and position"
            scope="app"
            settingId="reset-window-bounds"
          >
            <OctantButton
              aria-label="Reset window size and position"
              className="settings-view__action"
              onClick={props.onResetNativeBounds}
              type="button"
              variant="secondary"
            >
              Reset
            </OctantButton>
          </SettingRow>
        ) : null}
      </div>
    </SettingsSection>
  );
}

/**
 * The reports a person saves to send with a problem, under Diagnostics'
 * health line.
 */
function DiagnosticsReportsSection({
  focusedSetting,
  props,
  diagnosticsExportClient,
}: DiagnosticsReportsSectionProps) {
  const troubleshoot = useOctantCommands().find(
    (command) => command.id === "settings:troubleshoot",
  )?.action;
  if (diagnosticsExportClient === undefined) {
    return (
      <SettingsSection title="Reports">
        <p className="settings-section-line">Reports are saved on the computer running Octant.</p>
      </SettingsSection>
    );
  }
  return (
    <SettingsSection
      description="For an ordinary problem, start with Troubleshoot Octant. Send the others when support asks for them."
      id="settings-diagnostics-reports"
      title="Reports"
    >
      <div className="setgroup">
        {troubleshoot?.kind === "run" ? (
          <SettingRow
            description="Choose what to include in a brief or bug report without sending it."
            focused={focusedSetting === settingId("troubleshoot-octant")}
            label="Troubleshoot Octant"
            scope="host"
            settingId="troubleshoot-octant"
          >
            <OctantButton
              type="button"
              className="settings-view__action"
              variant="secondary"
              onClick={troubleshoot.run}
            >
              Troubleshoot Octant
            </OctantButton>
          </SettingRow>
        ) : (
          <SettingRow
            description="Run this in a terminal for a brief you can edit; nothing is sent."
            more="It is for you to share yourself. Run it on the computer that runs Octant, in a terminal outside Octant. Add --report for a bug report. With Octant Nightly on a Mac, type octant-nightly instead of octant. In the desktop app, this row opens the same brief in a window."
            focused={focusedSetting === settingId("troubleshoot-octant")}
            label="Troubleshoot Octant"
            scope="host"
            settingId="troubleshoot-octant"
          >
            <CopyCommand command="octant diagnostics triage" />
          </SettingRow>
        )}
        <SettingRow
          description="Saves a file about this computer for you to read and send yourself."
          more="It lists versions, provider status, recent log lines, and activity names, never messages or keys. Nothing is uploaded."
          focused={focusedSetting === settingId("save-diagnostics")}
          label="Save diagnostics"
          scope="host"
          settingId="save-diagnostics"
        >
          <SupportBundleControl
            client={diagnosticsExportClient}
            {...(props.hostBridge?.saveSupportBundle === undefined
              ? {}
              : { saveNatively: props.hostBridge.saveSupportBundle })}
          />
        </SettingRow>
        <SettingRow
          description="A redacted report about one failed action, by the ID shown with its error."
          more="Check it before sharing."
          focused={focusedSetting === settingId("export-diagnostics")}
          label="Failure report"
          scope="host"
          settingId="export-diagnostics"
        >
          <DiagnosticsExportControl client={diagnosticsExportClient} />
        </SettingRow>
      </div>
    </SettingsSection>
  );
}

interface SidebarBackgroundSettingsProps {
  readonly focused: boolean;
  readonly suspended: boolean;
  readonly background: SidebarBackground;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
}

/**
 * The gradient behind the sidebar. Its material (Off, Subtle, Strong) is the
 * Glass control, and there is no Custom choice: nothing in the app uploads a
 * sidebar image, so choosing Custom did nothing and pointed at a picker that
 * does not exist. A background already stored as custom still renders; it
 * reads as None here until another choice replaces it.
 */
function SidebarBackgroundSettings({
  focused,
  suspended,
  background,
  onSettingsChange,
}: SidebarBackgroundSettingsProps) {
  const setBackground = (next: SidebarBackground) => {
    onSettingsChange({ sidebarBackground: next });
  };

  // One row per part, each with its own label in the row's type: under one
  // row's control they were 13px captions beside 14px row labels.
  return (
    <>
      <SettingRow
        {...(suspended
          ? {
              description:
                "The background lies behind the whole window, the sidebar too. To use this one, change Show behind on the Appearance page.",
            }
          : {})}
        focused={focused}
        label="Sidebar background"
        scope="app"
        settingId="sidebar-background"
      >
        <OctantSelectField
          aria-label="Sidebar background type"
          disabled={suspended}
          className="settings-view__select"
          onValueChange={(kind) => {
            if (kind === "none") {
              setBackground({
                kind: "none",
                overlayColor: background.overlayColor,
                overlayOpacity: background.overlayOpacity,
                vibrancyMode: background.vibrancyMode,
              });
            } else if (kind === "preset") {
              const first = SIDEBAR_BACKGROUND_PRESETS[0];
              if (first !== undefined) {
                const wasNone = background.kind === "none";
                setBackground({
                  kind: "preset",
                  presetId: decodeSidebarBackgroundPresetId(first.id),
                  overlayColor: wasNone
                    ? decodeThemeHexColor(first.suggestedOverlayColor)
                    : background.overlayColor,
                  overlayOpacity: wasNone
                    ? first.suggestedOverlayOpacity
                    : background.overlayOpacity,
                  vibrancyMode: background.vibrancyMode,
                });
              }
            }
          }}
          options={[
            { id: "none", label: "None" },
            { id: "preset", label: "Preset" },
          ]}
          value={background.kind === "preset" ? "preset" : "none"}
        />
      </SettingRow>
      {background.kind === "preset" ? (
        <SettingRow label="Preset" scope="app" settingId="sidebar-background-preset">
          <OctantRadioGroup
            aria-label="Sidebar background presets"
            className="settings-view__preset-grid"
            disabled={suspended}
            onValueChange={(next) =>
              setBackground({
                kind: "preset",
                presetId: decodeSidebarBackgroundPresetId(next),
                overlayColor: background.overlayColor,
                overlayOpacity: background.overlayOpacity,
                vibrancyMode: background.vibrancyMode,
              })
            }
            value={background.presetId}
          >
            {SIDEBAR_BACKGROUND_PRESETS.map((preset) => {
              const selected = background.presetId === preset.id;
              return (
                <OctantRadioGroupItem
                  aria-label={preset.displayName}
                  className="settings-view__preset-swatch"
                  key={preset.id}
                  style={{ background: preset.cssBackground }}
                  value={preset.id}
                >
                  {selected ? (
                    <span aria-hidden="true" className="settings-view__selection-mark">
                      <Check size={16} />
                    </span>
                  ) : null}
                </OctantRadioGroupItem>
              );
            })}
          </OctantRadioGroup>
        </SettingRow>
      ) : null}
      {/* The overlay lies on a background; with none there is nothing under it. */}
      {background.kind === "none" ? null : (
        <>
          <SettingRow
            label="Overlay color"
            scope="app"
            settingId="sidebar-background-overlay-color"
          >
            <OctantInput
              aria-label="Sidebar overlay color"
              disabled={suspended}
              className="settings-view__text-input"
              onChange={(event) =>
                setBackground({
                  ...background,
                  overlayColor: event.currentTarget.value as never,
                } as SidebarBackground)
              }
              type="color"
              value={background.overlayColor}
            />
          </SettingRow>
          <SettingRow
            label="Overlay opacity"
            scope="app"
            settingId="sidebar-background-overlay-opacity"
          >
            <SliderField
              aria-label="Sidebar overlay opacity"
              disabled={suspended}
              className="settings-view__range"
              format={(value) => `${String(value)}%`}
              max={100}
              min={0}
              onChange={(event) =>
                setBackground({
                  ...background,
                  overlayOpacity: Number(event.currentTarget.value),
                } as SidebarBackground)
              }
              step={1}
              value={background.overlayOpacity}
            />
          </SettingRow>
        </>
      )}
    </>
  );
}

/**
 * The threads Settings knows by name. A list to choose from leaves a Project's
 * own conversation out: it is erased with its Project, not as one thread.
 */
function privacyThreadsFromSettings(
  props: SettingsViewProps,
  options: { readonly conversations: boolean } = { conversations: true },
): ReadonlyArray<PrivacyTarget> {
  const checkoutConversations = new Set(
    options.conversations
      ? []
      : (props.checkoutThreadController?.bootstrap?.projectConversationIds ?? []).map(String),
  );
  return [
    ...(props.folderlessThreadController?.bootstrap?.threads ?? []).map((thread) => ({
      id: String(thread.id),
      title: thread.title,
      mode: THREAD_ROUTE.text,
    })),
    ...(props.folderThreads ?? [])
      .filter((thread) => options.conversations || thread.projectConversation !== true)
      .map((thread) => ({
        id: String(thread.id),
        title: thread.title,
        mode: THREAD_ROUTE.folder,
      })),
    ...(props.checkoutThreadController?.bootstrap?.threads ?? [])
      .filter((thread) => !checkoutConversations.has(String(thread.id)))
      .map((thread) => ({
        id: String(thread.id),
        title: thread.title,
        mode: THREAD_ROUTE.checkout,
      })),
  ];
}
