import type { CloudDocumentSetupClient } from "@octant/client-runtime/cloud-documents";
import { useOctantCommands } from "../palette/CommandRegistry";
import type { ChangeNoticeLocalActions } from "../host/ChangeNotices";
import { AgentAccessResult, decodeAgentAccessCommand, decodeHostAnswer } from "@octant/contracts";
import type { NewDeviceAlertsClient } from "@octant/client-runtime/new-device-alerts-client";
import type { AccessActivitySettings } from "../host/RemoteAccessSettingsSection";
import { AccessActivitySection } from "../host/RemoteAccessSettingsSection";
import { SandboxRestrictionsSettings } from "../settings/SandboxRestrictionsSettings";
import type { SandboxRestrictionsClient } from "@octant/client-runtime/sandbox-restrictions-client";
import type { SandboxSettingsScope } from "../settings/SandboxRestrictionsSettings";
import { HostResourceSettings } from "../settings/HostResourceSettings";
import { ExperimentalSettings } from "../settings/ExperimentalSettings";
import { ExperimentalProviderSettings } from "../settings/ExperimentalProviderSettings";
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import type { BenchmarksClient, ChatClient } from "@octant/client-runtime";
import type { ProviderRegistrySnapshot } from "@octant/contracts/providers";
import { settleSettingsRail } from "./settingsRailScroll";
import type { SkillRootStatus } from "@octant/contracts/extension-rpc";
import { ArrowLeft, Check, Menu, Search, X } from "../ui/icons";
import type { ShellSettings } from "@octant/contracts/shell";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { ServerProject } from "@octant/contracts/server-projects";
import {
  ANY_BROWSER_ORIGIN,
  type ProjectId,
  type ProviderInstanceId,
  type ProviderObservedState,
  type SettingsDeepLink,
  type SettingsSectionId,
  type SettingsSettingId,
} from "@octant/contracts";
import {
  DEFAULT_APP_BACKGROUND,
  GLASS_TINT_DEFAULTS,
  GLASS_TINT_FLOOR,
  decodeSidebarBackgroundPresetId,
  decodeThemeHexColor,
  type SidebarBackground,
  type SidebarVibrancyMode,
} from "@octant/contracts/theme";
import { SIDEBAR_BACKGROUND_PRESETS } from "@octant/theme/backgrounds";
import { isMediaProfileDriverKind, resolveAppBackground } from "@octant/domain";
import { resolveEffectiveThemeMode } from "@octant/domain/theme-policy";
import { effectiveThreadSettleRules } from "@octant/domain/thread-completion-policy";
import type { ProviderController } from "../providers/useProviderController";
import type { DiscoveryController, LocateBinaryOutcome } from "../providers/useDiscoveryController";
import { glassOffNote } from "./useShellPresentation";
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
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantKbd } from "../ui/base/OctantKbd";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { SliderField } from "../settings/SliderField";
import { DefaultFolderSettings } from "../settings/DefaultFolderSettings";
import { NextMessageSuggestionsSettings } from "../settings/NextMessageSuggestionsSettings";
import { TurnSendSettings } from "../settings/TurnSendSettings";
import { HideAccountIdentitiesSettings } from "../settings/HideAccountIdentitiesSettings";
import { ComposerSendKeySettings } from "../settings/ComposerSendKeySettings";
import { MarkdownAsYouTypeSettings } from "../settings/MarkdownAsYouTypeSettings";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import {
  isSettingsSectionAvailable,
  resolveSettingsSectionContribution,
  type FirstPartyPluginComponentId,
} from "./contributionRegistry";
import { useFirstPartyPluginsEffective } from "./firstPartyPluginsEffective";
import { SettingsOutlineRow, SETTINGS_OUTLINE_PAGES } from "./SettingsOutlineRow";
import { SettingsNavigation, type SettingsNavigationItem } from "./SettingsNavigation";
import { useSettingsSaved, type SettingsWriteResult } from "./useSettingsSaved";
import { SidebarDestinationSettings } from "./SidebarDestinationSettings";
import { PluginSettingsSection } from "./PluginSettingsSection";
import { BrowserFlowsSection } from "../browser/BrowserFlowsSection";
import { BrowserProfilesSection } from "../browser/BrowserProfilesSection";
import { BrowserExtensionsSection } from "../browser/BrowserExtensionsSection";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { RememberedBrowserProfileSite } from "@octant/contracts/shell";
import { browserProfileKey } from "@octant/domain";
import { ChatSettingsView } from "../chat/ChatSettingsView";
import {
  REPLY_DETAIL_DESCRIPTIONS,
  REPLY_DETAIL_LABELS,
  REPLY_DETAIL_LEVELS,
} from "../transcript/replyDetail";
import type { ChatController } from "../chat/useChatController";
import type { CodeController } from "../code/useCodeController";
import { CodeSettingsView } from "../code/CodeSettingsView";
import { CodeWorktreeSettingsSection } from "../code/CodeWorktreeSettingsSection";
import { UsageDashboard } from "../usage/UsageDashboard";
import { ProviderUsageHistoryWorkspace } from "../usage/ProviderUsageHistoryWorkspace";
import { TurnDiagnosticsWorkspace } from "../usage/TurnDiagnosticsWorkspace";
import { BenchmarksWorkspace } from "../usage/benchmarks/BenchmarksWorkspace";
import type { ProviderCliInstallDriverKind, ProviderInstance } from "@octant/contracts";
import type { LocalUsageHistoryClient } from "@octant/client-runtime/provider-usage-history-client";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { UsageClient } from "@octant/client-runtime/usage-client";
import type { ProviderUsageLimitsClient } from "@octant/client-runtime/provider-usage-limits-client";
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
import { OctantInstructionsSettings } from "../settings/OctantInstructionsSettings";
import type { ProtectedFilesClient } from "@octant/client-runtime/protected-files-client";
import type { BlockedToolsClient } from "@octant/client-runtime/blocked-tools-client";
import type { ArchivedWorktreesClient } from "@octant/client-runtime/archived-worktrees-client";
import type { DiskCleanupClient } from "@octant/client-runtime/disk-cleanup-client";
import type { SafeNetworksClient } from "@octant/client-runtime/safe-networks-client";
import { SafeNetworksSettings } from "../settings/SafeNetworksSettings";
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
import { RememberedToolApprovalsPanel } from "../extensions/RememberedToolApprovalsPanel";
import { BrowserHubSection } from "../host/BrowserHubSection";
import { BrowserUploadsAndDownloadsSettings } from "../browser/BrowserUploadsAndDownloadsSettings";
import { RemoteAccessSettingsSection } from "../host/RemoteAccessSettingsSection";
import { AgentAccessSettingsSection } from "../agentAccess/AgentAccessSettingsSection";
import type { AgentGrantClient } from "@octant/client-runtime/agent-grant-client";
import { PublicLinkSettings } from "../settings/PublicLinkSettings";
import { SecretStoresClientContext } from "../settings/SecretStoresClientContext";
import { SecretStoresSettingsSection } from "../settings/SecretStoresSettingsSection";
import { AutomaticModelSettings } from "../settings/AutomaticModelSettings";
import { PersonMemorySettings } from "../settings/PersonMemorySettings";
import { TodoListHostSettings } from "../todos/TodoListHostSettings";
import { ProtectedFilesSettings } from "../settings/ProtectedFilesSettings";
import { BlockedToolsSettings } from "../settings/BlockedToolsSettings";
import { ProviderCredentialPassThroughSettings } from "../settings/ProviderCredentialPassThroughSettings";
import { ArchivedWorktreesSettings } from "../settings/ArchivedWorktreesSettings";
import { CleanedUpWorktreesSettings } from "../settings/CleanedUpWorktreesSettings";
import { HostWorktreesSettings } from "../settings/HostWorktreesSettings";
import { XcodeBuildDataSettings } from "../settings/XcodeBuildDataSettings";
import { SyncSettingsSection } from "../settings/SyncSettingsSection";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import type { ReplicaMembershipClient } from "@octant/client-runtime/replica-membership-client";
import type { ReplicaStoreSettingsClient } from "@octant/client-runtime/replica-store-settings-client";
import type { SecretStoresClient } from "@octant/client-runtime/secret-stores-client";
import type { ProviderToolingClient } from "@octant/client-runtime/provider-tooling-client";
import type { ShieldServersClient } from "@octant/client-runtime/shield-servers-client";
import type { ServerProjectsClient } from "@octant/client-runtime/server-projects-client";
import type { ServerProjectRelayedPreviewOpener } from "../settings/ServerProjectPreviewTunnel";
import { ServerAccessSettings } from "../settings/ServerProjectsSettings";
import { RemoteSetupGuide } from "../settings/RemoteSetupGuide";
import type { ReplicaSyncStatusClient } from "@octant/client-runtime/replica-sync-status-client";
import { AutomationNotificationSettings } from "../host/AutomationNotificationSettings";
import { PhoneNotificationSettings } from "../host/PhoneNotificationSettings";
import { DesktopNotificationSettings } from "../settings/DesktopNotificationSettings";
import { FederatedHostsLifecyclePanel } from "../host/FederatedHostsLifecyclePanel";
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
import { octantSettingsRegistry } from "../settings/octantSettingsRegistry";
import { currentSettingsLink } from "../settings/movedSettings";
import { OctantLimitsSettings } from "../settings/OctantLimitsSettings";
import { KeybindingSettings } from "../keybindings/KeybindingSettings";
import { NavigatorAssistantSettingsView } from "../settings/NavigatorAssistantSettingsView";
import { VoiceSettingsView } from "../settings/VoiceSettingsView";
import { ImageGenerationSettingsView } from "../settings/ImageGenerationSettingsView";
import { VideoGenerationSettingsView } from "../settings/VideoGenerationSettingsView";
import { ModelEndpointSettingsView } from "../settings/ModelEndpointSettingsView";
import { ComputerUseSettingsView } from "../settings/ComputerUseSettingsView";
import { WebSearchSettingsView } from "../settings/WebSearchSettingsView";
import { DesktopLeaseSettings } from "../settings/DesktopLeaseSettings";
import { DesktopSpendCapSettings } from "../settings/DesktopSpendCapSettings";
import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import { ManagedToolsSettingsView } from "../settings/ManagedToolsSettingsView";
import { UserProfileSettingsView } from "../profile/UserProfileSettingsView";
import {
  ScopeIndicator,
  SettingRow,
  SettingsFold,
  SettingsOutlineRegistration,
  SettingsPageScope,
  SettingsSection,
  SettingsState,
  type SettingsOutlineEntry,
} from "../settings/primitives";
import {
  resolveSidebarRowLayouts,
  setSidebarRowProviderVisibility,
  sidebarRowLayoutHasField,
  sidebarRowPropertiesFromLayouts,
} from "@octant/domain";
import { SidebarRowDetailsSettings } from "../settings/SidebarRowDetailsSettings";
import { WorkSettingsView } from "../work/WorkSettingsView";
import type { WorkSettingsController } from "../work/useWorkSettings";
import {
  AppBackgroundSettings,
  type BackgroundImageLibrary,
} from "../settings/AppBackgroundSettings";
import { SettingsSearchResults, searchResultLink } from "../settings/SettingsSearchResults";
import { isApplePlatform, thisComputerName, useHostPlatform } from "../platform";
import { useSettingsRoute } from "../settings/useSettingsRoute";
import { CloudDocumentSettings } from "../settings/CloudDocumentSettings";
import { ExtensionsSettingsView } from "../extensions/ExtensionsSettingsView";
import { ProviderToolingPanel } from "../extensions/ProviderToolingPanel";
import type { ThemeController } from "../theme/useThemeController";
import type { AgentRunSettingsClient } from "@octant/client-runtime/agent-run-settings-client";
import { AgentRunSettingsPanel } from "../agents/AgentRunSettingsPanel";
import {
  NativeHarnessRoutingPanel,
  nativeHarnessSlotsUsing,
} from "../harness/NativeHarnessRoutingPanel";
import { modelRolePickerGroups, modelRoleProviderOptions } from "../harness/modelRoleOptions";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import {
  DEFAULT_BROWSER_CAPTURES_PER_THREAD,
  DEFAULT_THREAD_TOOL_STEPS_PER_TURN,
  LOCAL_HOST_ID,
  MAX_BROWSER_CAPTURES_PER_THREAD,
  MAX_THREAD_TOOL_STEPS_SETTING,
  RUNTIME_EVENTS_PER_TOOL_STEP,
  DEFAULT_RUNTIME_TURNS_PER_TURN,
  MAX_RUNTIME_TURNS_PER_TURN_SETTING,
} from "@octant/contracts";
import type { AutomationNotificationClient } from "@octant/client-runtime/automation-notification-client";
import { ThemeAppearanceEditor } from "../theme/ThemeAppearanceEditor";
import { AppUpdateSettings } from "../settings/AppUpdateSettings";
import { DataFolderSettings } from "../settings/DataFolderSettings";
import { BackgroundHostSettings } from "../settings/BackgroundHostSettings";
import {
  MarketplaceFetchDisclosure,
  MarketplaceFetchSettings,
} from "../settings/MarketplaceFetchSettings";
import { OpenInApplicationSettings } from "../settings/OpenInApplicationSettings";
import { SkillFolderSettingsPanel } from "../settings/SkillFolderSettings";
import { ProviderUsageLimitsPanel } from "../usage/ProviderUsageLimitsPanel";
import {
  pairedComputersOf,
  hubAdministrationOf,
  ownerUnlockOf,
  remoteAccessAdministrationOf,
  agentAccessAdministrationOf,
  type AgentAccessAdministrationBridge,
  type OctantHostBridge,
  type RemoteAccessAdministrationBridge,
} from "./hostBridge";
import { providerSettingsViewProps } from "../providers/providerSettingsViewProps";
import type { ProviderKeyHost } from "../providers/providerKeyHost";
import type {
  ProviderOAuthCommand,
  ProviderOAuthCommandResult,
} from "../providers/ProviderOAuthSignIn";
import type { ExternalUrlHost } from "./openExternalUrl";
import {
  ProviderComputerPicker,
  usePairedProviderComputers,
} from "../settings/ProviderComputerPicker";
import { ApplicationIdentity } from "./ApplicationIdentity";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { TerminalTextSettings } from "../code/TerminalTextSettings";
import "../styles/settings.css";
import "../styles/settings-specialty.css";
import "../styles/extensions-settings.css";
import "../styles/extension-library.css";
import "../settings/system-settings.css";
import "../settings/computers-settings.css";

// The paired browser's sections are loaded from here too: they are made of this
// view's own parts, and a second lazy entry over the same parts splits them
// into more chunks and grows the first load.
export { RemoteHostPermissions } from "../remote/RemoteHostPermissions";
export {
  RemoteHostAutomaticModels,
  RemoteHostModelEndpoints,
  RemoteHostSyncAndMirror,
} from "../remote/RemoteHostParitySections";
export { RemoteProviderTooling } from "../remote/RemoteProviderTooling";

// The public entrance's page and its screens load only when it is opened.
const LazyPublicEntranceSettings = lazy(() => import("../host/PublicEntranceSettingsSection"));
const LazyOctantConnectSettings = lazy(() => import("../connect/OctantConnectSettings"));
// Remote provider setup clients load only after the person picks a paired computer.
const LazyRemoteComputerProviderScope = lazy(async () => ({
  default: (await import("../settings/RemoteComputerProviders")).RemoteComputerProviderScope,
}));

export interface SettingsViewProps {
  readonly cloudDocumentSetupClient?: CloudDocumentSetupClient;
  readonly offerEnvFileCloning?: boolean;
  readonly pickSkillFolder?: () => Promise<string | undefined>;
  readonly pickWorktreeFolder?: () => Promise<string | undefined>;
  readonly chatController?: ChatController;
  /** Work's defaults for new threads; absent where no Work host is reachable. */
  readonly workSettings?: WorkSettingsController;
  readonly codeController?: CodeController;
  readonly nativeBoundsAvailable: boolean;
  /**
   * The native window draws its traffic lights over the top-left corner, so
   * the Settings rail keeps a row of its own for them. Elsewhere there is no
   * such row.
   */
  readonly reservesTitlebarInset?: boolean;
  readonly onBack?: () => void;
  readonly onResetLayout: () => void;
  readonly onResetNativeBounds: () => void;
  readonly onSearchChange: (value: string) => void;
  /** May resolve to whether the host accepted the patch; a void result is read as accepted. */
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => Promise<boolean> | boolean | void;
  readonly search: string;
  readonly settings: ShellSettings;
  readonly sidebarVibrancySupported: boolean;
  /** Why Glass is off while it is chosen: "Glass is off because …". */
  readonly glassOffNote?: string;
  readonly hostBridge?: OctantHostBridge;
  /**
   * Implemented setting ids. Kept as a stable contract of what is implemented;
   * the registry is the source of truth for rendering and search.
   */
  readonly providerController?: ProviderController;
  readonly discoveryController?: DiscoveryController;
  readonly usageClient?: UsageClient;
  readonly benchmarksClient?: BenchmarksClient;
  readonly chatClient?: Pick<ChatClient, "thread">;
  readonly codeProjects?: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly providerUsageLimitsClient?: ProviderUsageLimitsClient;
  readonly localUsageHistoryClient?: LocalUsageHistoryClient;
  /** Leaves Settings for a thread a Usage or Diagnostics row names. */
  readonly onOpenUsageSubject?: (subjectType: string, subjectId: string) => void;
  readonly diagnosticsExportClient?: DiagnosticsExportClient;
  readonly hostControlClient?: HostControlClient;
  readonly hostUpdatePort?: HostUpdateClientOptions;
  /** Settings › Data & privacy › Browser profiles; absent where the host keeps none. */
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
  /** Your instructions for Octant, under Your identity. */
  readonly octantInstructionsClient?: OctantInstructionsClient;
  /** Settings › Data & privacy › Public links; absent where the host has no such surface. */
  readonly canvasClient?: Pick<CanvasClient, "publicLinkSettings" | "setPublicLinkSettings">;
  /** Settings › Computer use › the monthly cap for desktops that bill; absent where the host has no route to it. */
  readonly desktopPaneClient?: Pick<DesktopPaneClient, "request">;
  /** Settings › Sync on this host; absent off it, where store setup is not offered. */
  readonly replicaStoreSettingsClient?: ReplicaStoreSettingsClient;
  /** Absent off the host: linking a secret store and pointing a key at it are host authority. */
  /** Settings › Permissions › Safe networks; absent where the host has no such route. */
  readonly safeNetworksClient?: SafeNetworksClient;
  readonly secretStoresClient?: SecretStoresClient;
  /** Settings › Permissions › Your servers; absent off this computer. */
  readonly shieldServersClient?: ShieldServersClient;
  /** Settings › Skills & Extensions › Claude and Codex; absent off this computer. */
  readonly providerToolingClient?: ProviderToolingClient;
  /** Code Projects on a registered server; absent off this computer. */
  readonly serverProjectsClient?: ServerProjectsClient;
  /** Agent grants for Settings › Remote access › Agent access, from any window. */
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
  /** Creating, joining, and revoking on this host; absent off it. */
  readonly replicaMembershipClient?: ReplicaMembershipClient;
  /** Read-only sync status, used when this client is not on the host. */
  readonly replicaSyncStatusClient?: ReplicaSyncStatusClient;
  /** The host's folder browser, for choosing a synced folder. */
  readonly folderBrowseClient?: Pick<FolderBrowseClient, "browse">;
  readonly workThreads?: ReadonlyArray<{ readonly id: string; readonly title: string }>;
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
  /** The Code and Work Projects by id, which the hub grant's Act item can name. */
  readonly actProjectNames?: ReadonlyMap<string, string>;
  readonly pickLocalPluginFolder?: () => Promise<
    Readonly<{ receiptId: string; displayName: string }> | undefined
  >;
  readonly isNarrow?: boolean;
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

const SECTION_DESCRIPTIONS: Readonly<Partial<Record<SettingsSectionId, string>>> = {
  general: "Your profile, defaults, updates, and threads.",
  notifications: "What Octant tells you, on this computer and on your phone.",
  "chat-work": "Shared instructions, reply preferences and defaults for earlier threads.",
  voice: "Speech, text-to-speech, and image providers.",
  providers: "Accounts, API providers and model endpoints, and the models each offers.",
  harness: "Which model does each job, and how agents and playbooks run.",
  skills: "Review skills, then trust and enable only what you want.",
  background: "What Octant draws behind your work.",
  text: "Fonts and sizes for the interface, code, terminals and transcripts.",
  integrations: "The services Octant connects to on this computer.",
  host: "Octant's background service, and how much of this computer it may use.",
  "remote-access": "Pair devices and other computers.",
  "octant-connect": "Sign in to a service you run, to find and reach your computers.",
  experimental: "Try features that are still in development.",
  permissions: "Files agents may not touch, places they may reach, and what you have allowed.",
  limits: "How far an agent runs on its own before Octant stops it or asks you.",
  memory: "What Octant remembers about you, and how to keep things out.",
  data: "What this computer stores and how to back it up.",
  browser: "What the agent's Browser keeps: extensions, sign-ins, and what it may fetch or send.",
  diagnostics: "Reports to send with a problem, versions, and where each file lives.",
  "secret-stores": "Use a password manager for API keys.",
  sync: "Where artifact versions go when sync is on.",
  appearance: "Theme, colors, and how the window looks.",
  sidebar: "What the sidebar lists, and in what order.",
  keybindings: "The keys for each command.",
  code: "How new threads start and where files open.",
  worktrees: "Where worktrees are made, and when Octant cleans them up.",
  compaction: "How a long thread's history is summarized to make room.",
  usage: "What your threads used, how turns went, and model benchmarks.",
};

const SIDEBAR_SECTION = (): SettingsSectionEntry => findSection(octantSettingsRegistry, "sidebar")!;
const HOST_SECTION = (): SettingsSectionEntry => findSection(octantSettingsRegistry, "host")!;

export function SettingsView(props: SettingsViewProps) {
  const capabilities: SettingsNativeCapabilities = {
    nativeBoundsAvailable: props.nativeBoundsAvailable,
    sidebarVibrancySupported: props.sidebarVibrancySupported,
    envFileCloningOffered:
      props.offerEnvFileCloning === true && (props.codeProjects?.length ?? 0) > 0,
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
  const route = useSettingsRoute({
    availableSections,
    capabilities,
    registry: octantSettingsRegistry,
    ...(props.initialDeepLink === undefined
      ? {}
      : {
          initialDeepLink: currentSettingsLink(
            props.initialDeepLink,
            props.settings.workflowsEnabled,
          ),
        }),
  });
  const narrow = props.isNarrow === true;
  const contentRef = useRef<HTMLDivElement>(null);
  const previousSection = useRef(route.activeSection);
  const [navigationOpen, setNavigationOpen] = useState(false);
  if (!narrow && navigationOpen) setNavigationOpen(false);
  const navigationTrigger = useRef<HTMLButtonElement>(null);
  const navigationClose = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  // A model endpoint's detail sub-page, which brings its own heading.
  const [harnessEndpoint, setHarnessEndpoint] = useState<string>();
  // A Provider catalog entry's setup sub-page, which brings its own heading.
  const [catalogEntry, setCatalogEntry] = useState<string>();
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
  const selectedRemoteProviderHost =
    route.activeSection === "providers" || route.activeSection === "harness"
      ? remoteProviderComputers.find((slot) => String(slot.hostId) === effectiveProviderHostId)
      : undefined;
  const selectProviderHost = useCallback((hostId: string) => {
    setSelectedProviderHostId(hostId);
    setHarnessEndpoint(undefined);
    setCatalogEntry(undefined);
  }, []);
  const [outline, setOutline] = useState<ReadonlyArray<SettingsOutlineEntry>>([]);
  const registerSection = useCallback((entry: SettingsOutlineEntry) => {
    setOutline((current) =>
      [...current.filter((other) => other.element !== entry.element), entry].sort((left, right) =>
        left.element.compareDocumentPosition(right.element) & Node.DOCUMENT_POSITION_FOLLOWING
          ? -1
          : 1,
      ),
    );
    return () =>
      setOutline((current) => current.filter((other) => other.element !== entry.element));
  }, []);
  const { saved, acknowledge } = useSettingsSaved();
  // Handlers keep one identity across renders so a section that lists
  // `onSettingsChange` as an effect dependency does not re-run on every save.
  const latestSettingsChange = useRef(props.onSettingsChange);
  useEffect(() => {
    latestSettingsChange.current = props.onSettingsChange;
  }, [props.onSettingsChange]);
  const onSettingsChange = useCallback(
    (patch: Partial<ShellSettings>): SettingsWriteResult =>
      acknowledge(latestSettingsChange.current(patch)),
    [acknowledge],
  );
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
  const savingProps: SettingsViewProps = {
    ...props,
    onSettingsChange,
    ...(themeController === undefined ? {} : { themeController }),
  };

  const focusSearch = useCallback(() => {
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
      !REMOTE_PROVIDER_SUPPORTED_SETTINGS.has(String(focusedSettingId))
    ) {
      setSelectedProviderHostId(String(LOCAL_HOST_ID));
    }
  }, [focusedSettingId]);
  useEffect(() => {
    const sectionChanged = previousSection.current !== route.activeSection;
    previousSection.current = route.activeSection;
    // A focused deep link lets SettingRow scroll the requested control into
    // view. Reset only ordinary section changes, so a user never lands halfway
    // down a newly selected Settings page while deep links keep their target.
    if (!sectionChanged || route.focusedSetting !== undefined) return;
    if (contentRef.current !== null) contentRef.current.scrollTop = 0;
  }, [route.activeSection, route.focusedSetting]);

  // Apply a pending deep link requested from another app surface (e.g. an
  // empty state or provider error) once, then report it consumed.
  const appliedPendingRef = useRef(false);
  const pendingDeepLink = props.pendingDeepLink;
  const onDeepLinkApplied = props.onDeepLinkApplied;
  useEffect(() => {
    if (pendingDeepLink === undefined) {
      appliedPendingRef.current = false;
      return;
    }
    if (appliedPendingRef.current) return;
    appliedPendingRef.current = true;
    route.applyDeepLink(currentSettingsLink(pendingDeepLink, props.settings.workflowsEnabled));
    onDeepLinkApplied?.();
  }, [pendingDeepLink, route, onDeepLinkApplied]);

  // Filter synchronously against the live query so search results, section nav,
  // and match highlights stay in lockstep without flashing "No settings match".
  const hasQuery = props.search.trim() !== "";
  const navSections = filterSectionsForNavigator(availableSections, capabilities, props.search);
  const searchResults = searchSettings(availableSections, capabilities, props.search);
  const navItems: SettingsNavigationItem[] = navSections.map((section) => ({
    id: section.id,
    label: section.label,
  }));

  const handleSearchSelect = (link: SettingsDeepLink) => {
    route.applyDeepLink(link);
    props.onSearchChange("");
  };
  // Enter usually follows the last keystroke by less than the debounce, so
  // the listed results can still be the previous query's: read the query as
  // typed instead, or a fresh search opens nothing and an edited one opens
  // the old top result.
  const openFirstResult = () => {
    const first = searchSettings(availableSections, capabilities, props.search)[0];
    if (first !== undefined) handleSearchSelect(searchResultLink(first));
  };
  // A page says once which scope it applies to; its rows then only name a
  // scope that differs (see SettingsPageScope).
  const activeSectionScope =
    selectedRemoteProviderHost !== undefined
      ? undefined
      : availableSections.find((section) => section.id === route.activeSection)?.scope;
  const hostComputer = thisComputerName(useHostPlatform());
  const activeSectionDescription =
    selectedRemoteProviderHost !== undefined
      ? route.activeSection === "providers"
        ? `Providers and model endpoints on ${selectedRemoteProviderHost.displayName}.`
        : `Octant Harness on ${selectedRemoteProviderHost.displayName}.`
      : route.activeSection === "computer-use"
        ? `Let agents use apps on ${hostComputer}, and keep the simulator tools current.`
        : SECTION_DESCRIPTIONS[route.activeSection];
  const subPage = hasQuery
    ? undefined
    : route.activeSection === "providers"
      ? (harnessEndpoint ?? catalogEntry)
      : undefined;
  const currentSectionLabel = hasQuery
    ? "Search settings"
    : (SECTION_LABELS[route.activeSection] ?? "Settings");
  const navigationScroll = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (navigationScroll.current !== null) settleSettingsRail(navigationScroll.current);
  }, [route.activeSection]);
  const navigation = (
    <SettingsNavigation
      activeSection={route.activeSection}
      onSelect={(sectionId) => {
        if (hasQuery) props.onSearchChange("");
        route.openSection(sectionId);
        setNavigationOpen(false);
      }}
      sections={navItems}
    />
  );

  return (
    <section
      aria-label="Settings"
      className={narrow ? "settings-view settings-view--narrow" : "settings-view"}
    >
      {narrow ? null : (
        <aside aria-label="Settings sidebar" className="settings-view__sidebar">
          {props.reservesTitlebarInset === true ? (
            <div className="settings-view__sidebar-titlebar window-drag-region">
              <span aria-hidden="true" className="settings-view__traffic-light-space" />
              <span className="settings-view__drag-space" />
            </div>
          ) : null}
          {props.hostBridge?.applicationIdentity !== undefined ? (
            <div className="sidebar__application-identity">
              <ApplicationIdentity productName={props.hostBridge.applicationIdentity.productName} />
            </div>
          ) : null}
          <div className="settings-view__sidebar-content">
            <div className="settings-view__rail-head">
              <h2 className="settings-view__rail-title">Settings</h2>
            </div>
            <SettingsSearchField
              inputRef={searchInput}
              onChange={props.onSearchChange}
              onOpenFirst={openFirstResult}
              value={props.search}
            />
            <div className="settings-view__navigation-scroll" ref={navigationScroll}>
              {navigation}
            </div>
            {props.onBack === undefined ? null : (
              <footer className="settings-view__sidebar-footer">
                <OctantButton
                  className="oct-nav-name setnav-item window-no-drag settings-view__back justify-start rounded-lg"
                  onClick={props.onBack}
                  type="button"
                  variant="bare"
                >
                  <ArrowLeft aria-hidden="true" className="icon" size={16} />
                  <span>Back to app</span>
                  <OctantKbd className="ms-auto" decorative form="bare">
                    Esc
                  </OctantKbd>
                </OctantButton>
              </footer>
            )}
          </div>
        </aside>
      )}
      <div className="settings-view__workspace">
        {narrow ? (
          <header className="settings-view__mobile-header">
            <div
              className="settings-view__mobile-titlebar window-drag-region"
              data-native-inset={props.reservesTitlebarInset || undefined}
            >
              {props.onBack === undefined ? null : (
                <OctantButton
                  className="settings-view__mobile-back window-no-drag text-muted-foreground"
                  onClick={props.onBack}
                  type="button"
                  variant="ghost"
                >
                  <ArrowLeft aria-hidden="true" size={16} />
                  <span className="settings-view__mobile-label">Back to app</span>
                </OctantButton>
              )}
              {/* The bar says where the window is. The page's own 22px title
                  names the page under it; the bar repeated that name. */}
              <span
                className={
                  props.hostBridge?.applicationIdentity !== undefined
                    ? "settings-view__mobile-title settings-view__mobile-title--nightly"
                    : "settings-view__mobile-title"
                }
              >
                {props.hostBridge?.applicationIdentity !== undefined ? (
                  <>
                    <span className="settings-view__mobile-section-name">Settings</span>
                    <ApplicationIdentity
                      productName={props.hostBridge.applicationIdentity.productName}
                    />
                  </>
                ) : (
                  "Settings"
                )}
              </span>
              <span className="settings-view__saved window-no-drag">
                {saved ? (
                  <span role="status">
                    <Check aria-hidden="true" size={16} />
                    <span>Saved</span>
                  </span>
                ) : null}
              </span>
              <OctantButton
                aria-expanded={navigationOpen}
                aria-haspopup="dialog"
                className="settings-view__mobile-sections window-no-drag text-muted-foreground"
                onClick={() => setNavigationOpen(true)}
                ref={navigationTrigger}
                size="sm"
                type="button"
                variant="ghost"
              >
                <Menu aria-hidden="true" size={16} />
                <span className="settings-view__mobile-label">Settings sections</span>
              </OctantButton>
            </div>
            <SettingsSearchField
              className="settings-view__mobile-search"
              inputRef={searchInput}
              onChange={props.onSearchChange}
              onOpenFirst={openFirstResult}
              value={props.search}
            />
          </header>
        ) : (
          // No breadcrumb: the rail's selected row names the page, and a
          // sub-page carries its own Back control.
          <div className="settings-view__workspace-titlebar window-drag-region">
            {/* A slot of fixed size, so the mark arriving and leaving moves
                nothing around it. The status is inserted only while the mark
                shows, which is what makes a screen reader announce it. */}
            <span className="settings-view__saved window-no-drag">
              {saved ? (
                <span role="status">
                  <Check aria-hidden="true" size={16} />
                  Saved
                </span>
              ) : null}
            </span>
          </div>
        )}
        <main className="settings-view__content" ref={contentRef}>
          <div className="settings-view__content-inner">
            {/* A sub-page brings its own heading and Back control. */}
            <div className="settings-view__page-head" hidden={subPage !== undefined}>
              <header className="settings-view__header">
                <div className="settings-view__header-text">
                  <h1 className="oct-page-title" id="settings-heading">
                    {currentSectionLabel}
                  </h1>
                  {/* The page scope stands in for every matching row's own mark,
                      so it shows whether or not the page has a description:
                      Remote access has none, and its host-scoped rows had no
                      scope at all. The description keeps to one line and the
                      scope sits outside its ellipsis, so a long one never hides
                      the scope. */}
                  {!hasQuery &&
                  (activeSectionDescription !== undefined || activeSectionScope !== undefined) ? (
                    <p className="settings-view__description">
                      {activeSectionDescription === undefined ? null : (
                        <span
                          className="settings-view__description-text"
                          title={activeSectionDescription}
                        >
                          {activeSectionDescription}
                        </span>
                      )}
                      {activeSectionScope === undefined ? null : (
                        <ScopeIndicator scope={activeSectionScope} />
                      )}
                    </p>
                  ) : null}
                </div>
              </header>
              {/* Links, not headings: the page already has its h1 and one h2 per
                  section, and this row only moves the reader between them. */}
              {!hasQuery && SETTINGS_OUTLINE_PAGES.has(route.activeSection) ? (
                <SettingsOutlineRow entries={outline} scrollRoot={contentRef} />
              ) : null}
            </div>
            {hasQuery ? (
              <SettingsSearchResults
                query={props.search}
                results={searchResults}
                sectionLabels={SECTION_LABELS}
                onSelect={handleSearchSelect}
                // The way back leaves the person in the field, to type again.
                onEscape={() => {
                  props.onSearchChange("");
                  searchInput.current?.focus();
                }}
              />
            ) : (
              <SettingsOutlineRegistration.Provider value={registerSection}>
                <SettingsPageScope.Provider value={activeSectionScope}>
                  <SecretStoresClientContext.Provider value={props.secretStoresClient}>
                    <ActiveSectionContent
                      activeSection={route.activeSection}
                      capabilities={capabilities}
                      focusedSetting={route.focusedSetting}
                      localProviderComputerLabel={localProviderComputerLabel}
                      onApplyDeepLink={route.applyDeepLink}
                      onHarnessEndpointChange={setHarnessEndpoint}
                      onCatalogEntryChange={setCatalogEntry}
                      onSelectProviderHost={selectProviderHost}
                      harnessEndpointOpen={subPage !== undefined}
                      catalogEntryOpen={catalogEntry !== undefined}
                      integrationEntryPoints={integrationEntryPoints}
                      props={{ ...savingProps, sandboxInitialScope: route.sandboxScope }}
                      remoteProviderComputers={remoteProviderComputers}
                      selectedProviderHostId={effectiveProviderHostId}
                      selectedRemoteProviderHost={selectedRemoteProviderHost}
                    />
                  </SecretStoresClientContext.Provider>
                </SettingsPageScope.Provider>
              </SettingsOutlineRegistration.Provider>
            )}
            {!hasQuery && availableSections.length === 0 ? (
              <p className="settings-view__empty" role="status">
                No settings are available on this computer.
              </p>
            ) : null}
          </div>
        </main>
      </div>
      <OctantDialogPresence>
        {narrow && navigationOpen ? (
          <OctantDialog
            className="settings-view__drawer"
            initialFocus={navigationClose}
            label="Settings sections"
            onClose={() => setNavigationOpen(false)}
            open
            restoreFocus={navigationTrigger}
          >
            <header className="settings-view__drawer-header">
              <h2>Settings sections</h2>
              <OctantIconButton
                label="Close Settings sections"
                onClick={() => setNavigationOpen(false)}
                ref={navigationClose}
                type="button"
              >
                <X aria-hidden="true" size={16} />
              </OctantIconButton>
            </header>
            <div className="settings-view__drawer-body">{navigation}</div>
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
    </section>
  );
}

function SettingsSearchField(props: {
  readonly className?: string;
  readonly inputRef?: RefObject<HTMLInputElement | null>;
  readonly onChange: (value: string) => void;
  /** Enter in the field opens the top result, so a search is type, then Enter. */
  readonly onOpenFirst: () => void;
  readonly value: string;
}) {
  const ownInput = useRef<HTMLInputElement>(null);
  const input = props.inputRef ?? ownInput;
  const inputId = useId();
  return (
    <div
      className={
        props.className === undefined
          ? "settings-view__field settings-view__field--search"
          : `settings-view__field settings-view__field--search ${props.className}`
      }
    >
      <label className="settings-view__search-label" htmlFor={inputId}>
        Search settings
      </label>
      <Search aria-hidden="true" className="settings-view__search-icon" size={16} />
      <OctantInput
        aria-keyshortcuts="Meta+F Control+F"
        className="settings-view__text-input"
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
          } else if (event.key === "Escape" && props.value !== "") {
            // A first Escape clears the query and stops here, so the Settings
            // page stays open. Escape on an empty field returns to the app.
            event.preventDefault();
            event.stopPropagation();
            props.onChange("");
          }
        }}
        placeholder="Search settings"
        ref={input}
        type="search"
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
            input.current?.focus();
          }}
          type="button"
        >
          <X aria-hidden="true" size={16} />
        </OctantIconButton>
      )}
    </div>
  );
}

const REMOTE_PROVIDER_SUPPORTED_SETTINGS: ReadonlySet<string> = new Set([
  "providers-computer",
  "harness-computer",
  "model-endpoints",
  "provider-cloud-sessions",
]);

interface ActiveSectionContentProps {
  readonly activeSection: SettingsSectionId;
  readonly focusedSetting: SettingsSettingId | undefined;
  readonly onApplyDeepLink: (link: SettingsDeepLink) => void;
  readonly onHarnessEndpointChange: (endpointName: string | undefined) => void;
  readonly onCatalogEntryChange: (entryName: string | undefined) => void;
  readonly harnessEndpointOpen: boolean;
  /** A Provider catalog entry's setup is open; Model endpoints steps aside. */
  readonly catalogEntryOpen: boolean;
  readonly integrationEntryPoints: ReadonlyArray<string>;
  readonly props: SettingsViewProps;
  readonly capabilities: SettingsNativeCapabilities;
  readonly localProviderComputerLabel: string;
  readonly remoteProviderComputers: ReadonlyArray<FederatedHostTransportSlot>;
  readonly selectedProviderHostId: string;
  readonly selectedRemoteProviderHost: FederatedHostTransportSlot | undefined;
  readonly onSelectProviderHost: (hostId: string) => void;
}

function ActiveSectionContent({
  activeSection,
  focusedSetting,
  onApplyDeepLink,
  onHarnessEndpointChange,
  onCatalogEntryChange,
  harnessEndpointOpen,
  catalogEntryOpen,
  integrationEntryPoints,
  props,
  capabilities,
  localProviderComputerLabel,
  remoteProviderComputers,
  selectedProviderHostId,
  selectedRemoteProviderHost,
  onSelectProviderHost,
}: ActiveSectionContentProps) {
  // Add endpoint can assign Octant Harness roles; the roles panel then reads
  // them again rather than keep a table whose version the host has moved past.
  const [rolesRevision, setRolesRevision] = useState(0);
  // Voice, image sources, and the harness model roles all run on model
  // endpoints, so their "connect one" actions land on the add-endpoint row,
  // which is on Providers & Models with every other provider.
  const openModelEndpoints = () =>
    onApplyDeepLink({ section: "providers", setting: settingId("model-endpoints") });
  // Add provider stands at the top of the page and opens the one setup flow,
  // which the Model endpoints section hosts because it alone holds an added
  // endpoint's state between the flow's steps.
  const [addProviderRequest, setAddProviderRequest] = useState(0);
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
          onApplyDeepLink={onApplyDeepLink}
          props={props}
        />
      );
    case "integrations":
    case "web-search":
    case "github":
    case "linear":
      return (
        <div className="settings-section-stack" id="settings-integrations">
          <WebSearchSettingsView
            {...(props.hostControlClient === undefined ? {} : { client: props.hostControlClient })}
            {...(focusedSetting === undefined ? {} : { focusedSetting })}
            onOpenResearchRoute={() =>
              onApplyDeepLink({ section: "chat-work", setting: settingId("chat-research-backend") })
            }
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
        </div>
      );
    case "appearance":
    case "background":
    case "text":
      return (
        <AppearanceSection
          capabilities={capabilities}
          focusedSetting={focusedSetting}
          onOpenText={() => onApplyDeepLink({ section: "text" })}
          page={activeSection}
          props={props}
        />
      );
    case "sidebar":
      return (
        <SidebarSection capabilities={capabilities} focusedSetting={focusedSetting} props={props} />
      );
    case "keybindings":
      return <KeybindingsSection focusedSetting={focusedSetting} />;
    case "chat-work":
    case "chat":
    case "work":
      // Stream replies is this app's own preference, so it stays on the page
      // while the host's Chat defaults are still loading or unreachable. It
      // covers every mode's transcript, so it follows both sets of defaults.
      return (
        <div className="settings-section-stack" id="settings-chat-work">
          <SettingsSection description="Guidance for agents across threads." title="Instructions">
            <div className="setgroup">
              <OctantInstructionsSettings
                client={props.octantInstructionsClient}
                focusedSetting={focusedSetting}
              />
            </div>
          </SettingsSection>
          {props.chatController?.bootstrap === undefined ? null : (
            <ChatSettingsView
              {...(props.chatController.settingsMessage === undefined
                ? {}
                : { message: props.chatController.settingsMessage })}
              focusedSetting={focusedSetting}
              onUpdate={props.chatController.updateSettings}
              {...(props.providerController?.snapshot === undefined
                ? {}
                : { providerSnapshot: props.providerController.snapshot })}
              settings={props.chatController.bootstrap.settings}
            />
          )}
          {props.workSettings === undefined ? (
            <p className="settings-view__empty" role="status">
              Settings for older folder threads are unavailable on this computer.
            </p>
          ) : (
            <WorkSettingsView
              controller={props.workSettings}
              focusedSetting={focusedSetting}
              providerSnapshot={props.providerController?.snapshot}
            />
          )}
          <SettingsSection title="Replies">
            <div className="setgroup">
              <SettingRow
                label="Stream replies"
                description="Show answers as they arrive."
                more="Off waits for the full answer; reasoning stays expandable."
                scope="app"
                settingId="stream-replies"
                focused={focusedSetting === settingId("stream-replies")}
              >
                <OctantSwitch
                  label="Stream replies"
                  checked={props.settings.streamReplies !== false}
                  onCheckedChange={(checked) => props.onSettingsChange({ streamReplies: checked })}
                />
              </SettingRow>
            </div>
          </SettingsSection>
        </div>
      );
    case "code":
      return (
        <div className="settings-code-stack" id="settings-code">
          {props.codeController?.bootstrap === undefined ? null : (
            <CodeSettingsView
              providerSnapshot={props.providerController?.snapshot}
              focusedSetting={focusedSetting}
              onUpdate={props.codeController.updateSettings}
              settings={props.codeController.bootstrap.settings}
            />
          )}
          <XcodeBuildDataSettings
            client={props.diskCleanupClient}
            focusedSetting={focusedSetting}
          />
          <OpenInApplicationSettings
            applications={props.settings.openInApplications}
            {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
            onChange={(openInApplications) => props.onSettingsChange({ openInApplications })}
          />
          <SettingsSection title="Sidebar">
            <div className="setgroup">
              <SettingRow
                description="How the sidebar shows saved Project views."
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
      // through, so they share one page under AI.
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
        <>
          <ComputerUseSettingsView
            focusedSetting={focusedSetting}
            settings={props.settings.computerUse}
            rememberedApps={props.settings.rememberedComputerUseApps}
            rememberedDesktopFiles={props.settings.rememberedDesktopFileTransfers}
            projectNames={props.projectNames ?? NO_PROJECT_NAMES}
            onSettingsChange={props.onSettingsChange}
            {...(props.hostBridge === undefined ? {} : { bridge: props.hostBridge })}
          />
          {props.desktopPaneClient === undefined ? null : (
            <>
              <DesktopSpendCapSettings
                client={props.desktopPaneClient}
                focusedSetting={focusedSetting}
              />
              <DesktopLeaseSettings
                client={props.desktopPaneClient}
                externalUrlHost={props.hostBridge}
                focusedSetting={focusedSetting}
              />
            </>
          )}
          <ManagedToolsSettingsView
            {...(props.hostBridge === undefined ? {} : { bridge: props.hostBridge })}
            focusedSetting={focusedSetting}
          />
        </>
      );
    case "providers": {
      // The catalog of every provider Octant can set up sits under the ones
      // this host has, so finding and configuring a provider is one page. A
      // catalog entry's own page hides the configured list while it is open.
      if (props.providerController === undefined && remoteProviderComputers.length === 0) {
        return null;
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
          {remoteProviderComputers.length === 0 ? null : (
            <div hidden={harnessEndpointOpen}>
              <ProviderComputerPicker
                focused={focusedSetting === settingId("providers-computer")}
                localLabel={localProviderComputerLabel}
                onSelect={onSelectProviderHost}
                remoteSlots={remoteProviderComputers}
                selectedHostId={selectedProviderHostId}
                selectedRemote={selectedRemoteProviderHost}
                settingId="providers-computer"
                subject="providers"
              />
            </div>
          )}
          {selectedRemoteProviderHost !== undefined ? (
            <Suspense fallback={null}>
              <LazyRemoteComputerProviderScope
                externalUrlHost={
                  props.hostBridge?.openBrowserExternal === undefined
                    ? undefined
                    : { openBrowserExternal: props.hostBridge.openBrowserExternal }
                }
                slot={selectedRemoteProviderHost}
              >
                {(remote) => (
                  <>
                    <div
                      className="settings-section-stack"
                      hidden={harnessEndpointOpen}
                      id="settings-configured-providers"
                    >
                      <ProvidersSection
                        allowAdoptScannedBinary={false}
                        discoveryController={remote.discoveryController}
                        {...(remote.externalUrlHost === undefined
                          ? {}
                          : { externalUrlHost: remote.externalUrlHost })}
                        hostBridge={remote.keyHost}
                        onProviderOAuth={remote.providerOAuth}
                        providerCloudSessionClient={remote.providerCloudSessionClient}
                        providerController={remote.providerController}
                        showManagedOpenCodeUpdate={false}
                        onAddProvider={() => setAddProviderRequest((request) => request + 1)}
                      />
                    </div>
                    <div hidden={catalogEntryOpen}>
                      <ModelEndpointSettingsView
                        {...providerSettingsViewProps(
                          remote.providerController,
                          remote.keyHost,
                          remote.externalUrlHost,
                        )}
                        addProviderRequest={addProviderRequest}
                        providerCloudSessionClient={remote.providerCloudSessionClient}
                        onProviderOAuth={remote.providerOAuth}
                        onProviderDeviceSignIn={remote.providerDeviceSignIn}
                        {...(remote.discoveryController?.snapshot === undefined
                          ? {}
                          : { discoverySnapshot: remote.discoveryController.snapshot })}
                        focused={focusedSetting === settingId("model-endpoints")}
                        onDetailChange={onHarnessEndpointChange}
                        probeFailures={remote.providerController.probeFailures}
                        onCheckModelTools={remote.providerController.checkModelTools}
                      />
                    </div>
                    <ProviderCatalogSection
                      allowAdoptScannedBinary={false}
                      discoveryController={remote.discoveryController}
                      {...(remote.externalUrlHost === undefined
                        ? {}
                        : { externalUrlHost: remote.externalUrlHost })}
                      hostBridge={remote.keyHost}
                      onDetailChange={onCatalogEntryChange}
                      onOpenModelEndpoints={openModelEndpoints}
                      onOpenProviders={scrollToProviders}
                      onProviderOAuth={remote.providerOAuth}
                      providerController={remote.providerController}
                    />
                    <p className="oct-meta" hidden={harnessEndpointOpen}>
                      Stalled turns and provider channel settings are changed on{" "}
                      {selectedRemoteProviderHost.displayName}. Each computer keeps its own sign-ins
                      and API keys.
                    </p>
                  </>
                )}
              </LazyRemoteComputerProviderScope>
            </Suspense>
          ) : props.providerController === undefined ? null : (
            <>
              <div
                className="settings-section-stack"
                hidden={harnessEndpointOpen}
                id="settings-configured-providers"
              >
                <ProvidersSection
                  onOpenExperimental={() =>
                    onApplyDeepLink({ section: "experimental", setting: "claude-code-mode" })
                  }
                  discoveryController={props.discoveryController}
                  {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
                  {...(props.hostBridge?.selectRuntimeBinary === undefined
                    ? {}
                    : { selectRuntimeBinary: props.hostBridge.selectRuntimeBinary })}
                  {...(props.providerUsageLimitsClient === undefined
                    ? {}
                    : { usageLimitsClient: props.providerUsageLimitsClient })}
                  providerController={props.providerController}
                  onAddProvider={() => setAddProviderRequest((request) => request + 1)}
                />
              </div>
              <div hidden={catalogEntryOpen} id="settings-model-endpoints-section">
                {props.providerController === undefined ? null : (
                  <ModelEndpointSettingsView
                    {...providerSettingsViewProps(props.providerController, props.hostBridge)}
                    {...(props.codeController?.client.providerCloudSessions === undefined
                      ? {}
                      : {
                          providerCloudSessionClient:
                            props.codeController.client.providerCloudSessions,
                        })}
                    {...(props.discoveryController?.snapshot === undefined
                      ? {}
                      : { discoverySnapshot: props.discoveryController.snapshot })}
                    addProviderRequest={addProviderRequest}
                    focused={focusedSetting === settingId("model-endpoints")}
                    onDetailChange={onHarnessEndpointChange}
                    voice={{
                      settings: props.settings.voice,
                      onUseForTranscription: (providerInstanceId, modelId) => {
                        // Choosing an endpoint here replaces Apple Speech, as the
                        // Transcribe with menu does.
                        const { transcriptionEngine: _engine, ...voice } = props.settings.voice;
                        props.onSettingsChange({
                          voice: { ...voice, transcription: { providerInstanceId, modelId } },
                        });
                      },
                      onOpenVoice: () =>
                        onApplyDeepLink({ section: "voice", setting: settingId("transcription") }),
                    }}
                    probeFailures={props.providerController.probeFailures}
                    onCheckModelTools={props.providerController.checkModelTools}
                    {...(props.nativeHarnessClient === undefined
                      ? {}
                      : {
                          onRolesUsing: nativeHarnessRolesUsing(props.nativeHarnessClient),
                          roles: { client: props.nativeHarnessClient, hostId: LOCAL_HOST_ID },
                          onRolesSaved: () => setRolesRevision((revision) => revision + 1),
                        })}
                  />
                )}
              </div>
              <div hidden={harnessEndpointOpen} id="settings-stalled-turns">
                <SettingsSection title="Stalled turns">
                  <div className="setgroup">
                    <SettingRow
                      description="Notices a turn when its provider sends nothing for this long, and ends it under Strict."
                      more="A tool call the provider reports as running is not silence, up to the tool-call pause limit. Changes to this limit and the two below apply from the next turn."
                      focused={focusedSetting === settingId("stalled-turn-limit")}
                      label="Stalled-turn limit"
                      scope="host"
                      settingId="stalled-turn-limit"
                    >
                      <StalledTurnLimitSelect
                        minutes={props.settings.stalledTurnLimitMinutes}
                        onChange={(minutes) =>
                          props.onSettingsChange({ stalledTurnLimitMinutes: minutes })
                        }
                      />
                    </SettingRow>
                    {/* The other three limits are rarely changed; in a closed fold
                        row they no longer stand between the providers and
                        their channels. */}
                    <SettingsFold title="More limits">
                      <SettingRow
                        description="How long a turn can stall at Full access."
                        atDefault={props.settings.fullAccessStalledTurnLimitMinutes === null}
                        defaultValue="Off"
                        more="Off by default, since Full access adds no limit of Octant's own; a thread under Strict keeps the stalled-turn limit above at every level."
                        focused={focusedSetting === settingId("full-access-stalled-turn-limit")}
                        label="Stalled-turn limit at Full access"
                        scope="host"
                        settingId="full-access-stalled-turn-limit"
                      >
                        <StalledTurnLimitSelect
                          id="full-access-stalled-turn-limit"
                          label="Stalled-turn limit at Full access"
                          minutes={props.settings.fullAccessStalledTurnLimitMinutes}
                          onChange={(minutes) =>
                            props.onSettingsChange({ fullAccessStalledTurnLimitMinutes: minutes })
                          }
                        />
                      </SettingRow>
                      <SettingRow
                        description="Pauses the stalled-turn limit for up to this long while a running tool call has not finished."
                        focused={focusedSetting === settingId("provider-tool-call-pause-limit")}
                        label="Tool-call pause limit"
                        scope="host"
                        settingId="provider-tool-call-pause-limit"
                      >
                        <ProviderToolCallPauseLimitSelect
                          minutes={props.settings.providerToolCallPauseLimitMinutes}
                          onChange={(minutes) =>
                            props.onSettingsChange({ providerToolCallPauseLimitMinutes: minutes })
                          }
                        />
                      </SettingRow>
                      <SettingRow
                        description="Stops a provider session that only runs background work once its thread has had no turn for this long."
                        more="Background work is something like a dev server. Its tasks stop with it."
                        focused={focusedSetting === settingId("background-session-idle-limit")}
                        label="Background work limit"
                        scope="host"
                        settingId="background-session-idle-limit"
                      >
                        <ProviderToolCallPauseLimitSelect
                          id="background-session-idle-limit"
                          label="Background work limit"
                          minutes={props.settings.backgroundSessionIdleLimitMinutes}
                          onChange={(minutes) =>
                            props.onSettingsChange({ backgroundSessionIdleLimitMinutes: minutes })
                          }
                        />
                      </SettingRow>
                    </SettingsFold>
                  </div>
                </SettingsSection>
              </div>
              <div hidden={harnessEndpointOpen} id="settings-claude-code">
                <SettingsSection title="Claude Code">
                  <div className="setgroup">
                    <SettingRow
                      description="Lets Claude Code use your signed-in browser through its installed extension."
                      more="Applies to subscription accounts on this computer for general and older folder threads with native MCP enabled, outside Strict, Plan and sandboxed sessions. Claude handles the connection and site permissions. Changes apply to new sessions."
                      focused={focusedSetting === settingId("claude-in-chrome")}
                      label="Claude in Chrome"
                      scope="host"
                      settingId="claude-in-chrome"
                    >
                      <OctantSwitch
                        checked={props.settings.claudeChrome === true}
                        label="Claude in Chrome"
                        onCheckedChange={(checked) =>
                          props.onSettingsChange({ claudeChrome: checked })
                        }
                      />
                    </SettingRow>
                  </div>
                </SettingsSection>
              </div>
              <div hidden={harnessEndpointOpen} id="settings-provider-channels">
                <SettingsSection title="Provider channels">
                  <div className="setgroup">
                    <SettingRow
                      description="Leaves each provider's own usage metrics, error reports and feedback uploads to its own settings."
                      more="Off by default: Octant turns them off at launch. Strict turns them off whatever this says. This switch and the one below apply from the next turn."
                      focused={focusedSetting === settingId("provider-own-telemetry")}
                      label="Let providers send their own telemetry"
                      scope="host"
                      settingId="provider-own-telemetry"
                    >
                      <OctantSwitch
                        label="Let providers send their own telemetry"
                        checked={props.settings.providerTelemetry}
                        onCheckedChange={(checked) =>
                          props.onSettingsChange({ providerTelemetry: checked })
                        }
                      />
                    </SettingRow>
                    <SettingRow
                      description="Lets each provider check for and install a newer version of itself."
                      more="Off by default, since Octant installs and updates provider CLIs; Update CLI is unaffected. Strict keeps it off."
                      focused={focusedSetting === settingId("provider-self-update")}
                      label="Let providers update themselves"
                      scope="host"
                      settingId="provider-self-update"
                    >
                      <OctantSwitch
                        label="Let providers update themselves"
                        checked={props.settings.providerSelfUpdate}
                        onCheckedChange={(checked) =>
                          props.onSettingsChange({ providerSelfUpdate: checked })
                        }
                      />
                    </SettingRow>
                  </div>
                </SettingsSection>
                <ProviderCredentialPassThroughSettings
                  focusedSetting={focusedSetting}
                  onChange={(next) =>
                    props.onSettingsChange({ providerCredentialPassThrough: next })
                  }
                  value={props.settings.providerCredentialPassThrough}
                />
              </div>
              {/* An endpoint's detail page stands alone, without the catalog under it. */}
              <div hidden={harnessEndpointOpen && !catalogEntryOpen}>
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
              </div>
            </>
          )}
        </div>
      );
    }
    case "compaction":
      return (
        <CompactionSettings
          onOpenExperimental={() =>
            onApplyDeepLink({ section: "experimental", setting: "codex-background-compaction" })
          }
          extensionClient={props.extensionClient}
          focusedSetting={focusedSetting}
          instances={props.providerController?.instances ?? []}
          observedByInstance={props.providerController?.observedByInstance ?? NO_OBSERVED_STATES}
          onSettingsChange={props.onSettingsChange}
          settings={props.settings}
        />
      );
    case "harness":
      // What the Octant Harness decides lives on this one page: which model
      // does which job, and whether its model may start helper agents (the
      // one place the creation posture's Ask and Automatic differ). The model
      // endpoints it calls are providers, so they are on Providers & Models.
      return (
        <div className="settings-section-stack" id="settings-harness">
          {remoteProviderComputers.length === 0 ? null : (
            <div hidden={harnessEndpointOpen}>
              <ProviderComputerPicker
                focused={focusedSetting === settingId("harness-computer")}
                localLabel={localProviderComputerLabel}
                onSelect={onSelectProviderHost}
                remoteSlots={remoteProviderComputers}
                selectedHostId={selectedProviderHostId}
                selectedRemote={selectedRemoteProviderHost}
                settingId="harness-computer"
                subject="model endpoints"
              />
            </div>
          )}
          {selectedRemoteProviderHost !== undefined ? (
            <Suspense fallback={null}>
              <LazyRemoteComputerProviderScope
                externalUrlHost={
                  props.hostBridge?.openBrowserExternal === undefined
                    ? undefined
                    : { openBrowserExternal: props.hostBridge.openBrowserExternal }
                }
                slot={selectedRemoteProviderHost}
              >
                {() => (
                  <p className="oct-meta" hidden={harnessEndpointOpen}>
                    Model roles, agent settings, Navigator models, and automatic model calls are
                    changed on {selectedRemoteProviderHost.displayName}. Its model endpoints are
                    under Providers &amp; Models.
                  </p>
                )}
              </LazyRemoteComputerProviderScope>
            </Suspense>
          ) : (
            <>
              {props.nativeHarnessClient === undefined ? null : (
                <div className="settings-section-stack" hidden={harnessEndpointOpen}>
                  <NativeHarnessRoutingPanel
                    client={props.nativeHarnessClient}
                    focused={focusedSetting === settingId("model-roles")}
                    groups={modelRolePickerGroups(props.providerController)}
                    key={rolesRevision}
                    hostId={LOCAL_HOST_ID}
                    onOpenModelEndpoints={openModelEndpoints}
                    providers={modelRoleProviderOptions(props.providerController)}
                    {...(props.providerController === undefined
                      ? {}
                      : { onVerifyTools: props.providerController.verifyModelTools })}
                  />
                </div>
              )}
              {props.agentRunSettingsClient === undefined ? null : (
                <div className="settings-section-stack" hidden={harnessEndpointOpen}>
                  <AgentRunSettingsPanel
                    client={props.agentRunSettingsClient}
                    focused={focusedSetting === settingId("subagent-creation-posture")}
                  />
                </div>
              )}
              {/* Navigator's models are one more job a model does, so they sit
              with the roles rather than on a page of their own. */}
              <div className="settings-section-stack" hidden={harnessEndpointOpen}>
                <NavigatorAssistantSettingsView
                  focusedSetting={focusedSetting}
                  onSettingsChange={props.onSettingsChange}
                  {...(props.providerController?.snapshot === undefined
                    ? {}
                    : { providerSnapshot: props.providerController.snapshot })}
                  settings={props.settings.navigatorAssistant}
                />
              </div>
              {/* The jobs Octant runs on a model by itself are more jobs a
                  model does, so they sit with the roles. */}
              {props.providerController === undefined ? null : (
                <div hidden={harnessEndpointOpen} id="settings-automatic-models">
                  <AutomaticModelSettings
                    codeSettings={props.codeController?.bootstrap?.settings}
                    onCodeUpdate={props.codeController?.updateSettings ?? (async () => false)}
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
          {...(props.benchmarksClient === undefined
            ? {}
            : { benchmarksClient: props.benchmarksClient })}
          {...(props.chatClient === undefined ? {} : { chatClient: props.chatClient })}
          {...(props.codeProjects === undefined ? {} : { codeProjects: props.codeProjects })}
          {...(props.providerController?.snapshot === undefined
            ? {}
            : { providerSnapshot: props.providerController.snapshot })}
          {...(props.isNarrow === undefined ? {} : { isNarrow: props.isNarrow })}
          focusedSetting={focusedSetting}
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
            settings={props.settings}
            focusedSetting={focusedSetting}
            onOpenWorkflowHistory={props.onOpenWorkflowHistory}
            onSettingsChange={props.onSettingsChange}
          />
          <ExperimentalProviderSettings
            focusedSetting={focusedSetting}
            providerController={props.providerController}
            settings={props.settings}
            onSettingsChange={props.onSettingsChange}
          />
          {publicEntrance}
        </div>
      );
    }
    case "remote-access": {
      if (props.hostBridge?.managedInOctant === true)
        return (
          <section aria-label="Remote access" id="settings-remote-access">
            <p className="settings-managed-in-octant">
              Managed in Octant. Remote access, paired computers and hubs are set up in the Octant
              app.
            </p>
          </section>
        );
      const administration = remoteAccessAdministrationOf(props.hostBridge);
      const agentAccessAdministration = agentAccessAdministrationOf(props.hostBridge);
      const agentAccess = (
        <AgentAccessSettingsSection
          {...(agentAccessAdministration === undefined
            ? {}
            : { administration: agentAccessAdministration })}
          {...(props.agentGrantClient === undefined ? {} : { client: props.agentGrantClient })}
          endpoints={{
            ...(props.serverUrl === undefined ? {} : { loopbackUrl: props.serverUrl }),
            ...(administration === undefined
              ? {}
              : { readListener: administration.getPrivateListenerStatus }),
          }}
          projectNames={props.projectNames ?? NO_PROJECT_NAMES}
        />
      );
      const setupGuide = (
        <RemoteSetupGuide
          externalUrlHost={props.hostBridge}
          focusedSetting={focusedSetting}
          canConfigureHost={administration !== undefined}
          checks={props.serverProjectsClient}
          servers={props.shieldServersClient}
          readHostStatus={administration?.getPrivateListenerStatus}
          onOpenConnect={
            administration === undefined
              ? undefined
              : () => onApplyDeepLink({ section: "octant-connect" })
          }
          onContinue={(intent) =>
            onApplyDeepLink(
              intent === "control-host"
                ? { section: "remote-access", setting: settingId("remote-listener") }
                : {
                    section: "permissions",
                    setting: settingId(
                      intent === "server-folder" ? "server-projects" : "shield-servers-add",
                    ),
                  },
            )
          }
        />
      );
      return administration !== undefined ? (
        <div className="settings-section-stack">
          {setupGuide}
          <RemoteAccessSettingsSection
            bridge={administration}
            focusedSetting={focusedSetting}
            hub={hubAdministrationOf(props.hostBridge)}
            onPairedDeviceLifetimeChange={(lifetime) =>
              props.onSettingsChange({ pairedDeviceLifetime: lifetime })
            }
            ownerUnlock={ownerUnlockOf(props.hostBridge)}
            pairedComputers={pairedComputersOf(props.hostBridge)}
            projectNames={props.actProjectNames ?? NO_PROJECT_NAMES}
            pairedDeviceLifetime={props.settings.pairedDeviceLifetime}
            newDeviceAlerts={props.newDeviceAlertsClient}
            accessActivity={
              props.accessActivity === undefined
                ? undefined
                : {
                    ...props.accessActivity,
                    ...changeNoticeLocalActionsOf(
                      props.hostBridge,
                      administration,
                      agentAccessAdministration,
                    ),
                  }
            }
          />
          {agentAccess}
        </div>
      ) : (
        <div className="settings-section-stack">
          {setupGuide}
          <section aria-label="Remote access" id="settings-remote-access">
            <p>
              Turn on the remote listener and pair devices on the computer running Octant, in the
              Octant desktop app or with the <code>octant pair</code> and <code>octant auth</code>{" "}
              commands.
            </p>
            <BrowserHubSection hubAdministration={hubAdministrationOf(props.hostBridge)} />
            <AccessActivitySection accessActivity={props.accessActivity} />
          </section>
          {agentAccess}
        </div>
      );
    }
    case "octant-connect": {
      if (props.hostBridge?.managedInOctant === true)
        return (
          <p className="settings-managed-in-octant">
            Managed in Octant. Sign in to Octant Connect in the Octant app.
          </p>
        );
      // A paired browser reads the page's one line: only a window on this
      // computer, holding the host's bridge, may sign it in.
      const local = remoteAccessAdministrationOf(props.hostBridge) !== undefined;
      const hub = local ? hubAdministrationOf(props.hostBridge) : undefined;
      return (
        <Suspense fallback={<SettingsState kind="loading">Loading Octant Connect…</SettingsState>}>
          <LazyOctantConnectSettings
            addComputerThroughConnect={props.hostBridge?.addComputerThroughConnect}
            externalUrlHost={props.hostBridge}
            focusedSetting={focusedSetting}
            hub={hub}
            onSettingsChange={props.onSettingsChange}
            publicLinks={props.canvasClient}
            settings={props.settings}
          />
        </Suspense>
      );
    }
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
          {...(props.diagnosticsExportClient === undefined
            ? {}
            : { diagnosticsExportClient: props.diagnosticsExportClient })}
        />
      );
      return props.hostControlClient !== undefined ? (
        <HostSettingsSection
          view="computer"
          client={props.hostControlClient}
          {...(props.hostFederationLifecycle === undefined
            ? {}
            : { hostFederationLifecycle: props.hostFederationLifecycle })}
          maintenance={maintenance}
          {...(resources === undefined ? {} : { resources })}
          {...(focusedSetting === undefined ? {} : { focusedSetting })}
        />
      ) : (
        <section aria-label="This computer" className="settings-section-stack" id="settings-host">
          {resources}
          <p>Background service controls are available on the computer running Octant only.</p>
          {props.hostFederationLifecycle === undefined ? null : (
            <FederatedHostsLifecyclePanel lifecycle={props.hostFederationLifecycle} />
          )}
          {maintenance}
        </section>
      );
    }
    case "diagnostics": {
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
      return (
        <SecretStoresSettingsSection
          client={props.secretStoresClient}
          projectNames={props.projectNames ?? new Map()}
          focusedSetting={focusedSetting}
        />
      );
    case "sync":
      return (
        <SyncSettingsSection
          client={props.replicaStoreSettingsClient}
          focusedSetting={focusedSetting}
          folderBrowse={props.folderBrowseClient}
          membership={props.replicaMembershipClient}
          status={props.replicaSyncStatusClient}
        />
      );
    case "permissions":
    case "access":
      return (
        <div className="settings-section-stack" id="settings-permissions">
          <SandboxRestrictionsSettings
            client={props.sandboxRestrictionsClient}
            scopes={props.sandboxScopes}
            initialScope={props.sandboxInitialScope}
            focusedSetting={focusedSetting}
          />
          <ProtectedFilesSettings
            client={props.protectedFilesClient}
            focusedSetting={focusedSetting}
          />
          <BlockedToolsSettings client={props.blockedToolsClient} focusedSetting={focusedSetting} />
          <SafeNetworksSettings
            client={props.safeNetworksClient}
            projectNames={props.projectNames ?? NO_PROJECT_NAMES}
            {...(focusedSetting === undefined ? {} : { focusedSetting })}
          />
          <ServerAccessSettings
            cloudMachineProvisioningEnabled={props.settings.cloudMachineProvisioningEnabled}
            codeProjectId={props.codeProjectId}
            workProjectId={props.workProjectId}
            {...(props.workSettings?.settings?.defaultStrict === undefined
              ? {}
              : { workStrict: props.workSettings.settings.defaultStrict })}
            {...(props.onOpenServerProject === undefined
              ? {}
              : { onOpenServerProject: props.onOpenServerProject })}
            {...(props.onOpenRelayedServerProjectPreview === undefined
              ? {}
              : { onOpenRelayedPreview: props.onOpenRelayedServerProjectPreview })}
            {...(props.projectTerminalClient === undefined
              ? {}
              : { terminalClient: props.projectTerminalClient })}
            {...(props.projectActionStoragePrefix === undefined
              ? {}
              : { actionStoragePrefix: props.projectActionStoragePrefix })}
            focusedSetting={focusedSetting}
            onOpenPrivateNetworkGuide={() =>
              onApplyDeepLink({
                section: "remote-access",
                setting: settingId("remote-setup-checks"),
              })
            }
            projectNames={props.projectNames ?? NO_PROJECT_NAMES}
            projects={props.serverProjectsClient}
            servers={props.shieldServersClient}
          />
          <SettingsSection title="Tool-call records">
            <div className="setgroup">
              <SettingRow
                description="Shows a limited copy of each tool call’s input and output in text conversations and older folder threads."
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
          {props.canvasClient?.publicLinkSettings === undefined ? null : (
            <SettingsSection title="Public links">
              <div className="setgroup">
                <PublicLinkSettings
                  externalUrlHost={props.hostBridge}
                  client={props.canvasClient}
                  focusedSetting={focusedSetting}
                />
              </div>
            </SettingsSection>
          )}
          {/* What the person chose to always allow, as one group of fold
              rows, each closed line saying how much is remembered. */}
          <SettingsSection title="Remembered approvals">
            <div className="setgroup">
              <RememberedBrowserOriginsPanel
                origins={props.settings.rememberedBrowserOrigins}
                profileSites={props.settings.rememberedBrowserProfileSites}
                projectNames={props.projectNames ?? NO_PROJECT_NAMES}
                {...(focusedSetting === undefined ? {} : { focusedSetting })}
                onForget={(origin) =>
                  props.onSettingsChange({
                    rememberedBrowserOrigins: props.settings.rememberedBrowserOrigins.filter(
                      (entry) => entry !== origin,
                    ),
                  })
                }
                onForgetProfileSite={(site) =>
                  props.onSettingsChange({
                    rememberedBrowserProfileSites:
                      props.settings.rememberedBrowserProfileSites.filter(
                        (entry) =>
                          entry.origin !== site.origin ||
                          browserProfileKey(entry.profile) !== browserProfileKey(site.profile),
                      ),
                  })
                }
              />
              {props.extensionClient === undefined ? null : (
                <RememberedToolApprovalsPanel
                  client={props.extensionClient}
                  projectNames={props.projectNames ?? NO_PROJECT_NAMES}
                  {...(focusedSetting === undefined ? {} : { focusedSetting })}
                />
              )}
            </div>
          </SettingsSection>
        </div>
      );
    case "limits":
      return (
        <div className="settings-section-stack" id="settings-limits">
          <SettingsSection title="Tool steps">
            <div className="setgroup">
              <SettingRow
                atDefault={props.settings.toolStepsPerTurn === DEFAULT_THREAD_TOOL_STEPS_PER_TURN}
                defaultValue={String(DEFAULT_THREAD_TOOL_STEPS_PER_TURN)}
                description="How many tool calls Octant shows and records per turn below Full access."
                more={`A turn that calls more still runs; its later calls have no row. A turn stops after ${RUNTIME_EVENTS_PER_TOOL_STEP} runtime events for each step kept.`}
                focused={focusedSetting === settingId("tool-steps-per-turn")}
                label="Tool steps kept per turn"
                scope="host"
                settingId="tool-steps-per-turn"
              >
                <OctantNumberStepper
                  field
                  label="Tool steps kept per turn"
                  max={MAX_THREAD_TOOL_STEPS_SETTING}
                  min={1}
                  onChange={(value) => props.onSettingsChange({ toolStepsPerTurn: value })}
                  value={props.settings.toolStepsPerTurn}
                />
              </SettingRow>
              <SettingRow
                atDefault={props.settings.fullAccessToolStepsPerTurn === 0}
                defaultValue="0, no limit"
                description="At Full access, 0 means no limit on the tool calls Octant shows and records per turn."
                more="With no limit every call is kept, no event count stops the turn, and the spend ceiling is what bounds it."
                focused={focusedSetting === settingId("tool-steps-per-turn-full-access")}
                label="Tool steps kept per turn at Full access"
                scope="host"
                settingId="tool-steps-per-turn-full-access"
              >
                <OctantNumberStepper
                  field
                  label="Tool steps kept per turn at Full access"
                  max={MAX_THREAD_TOOL_STEPS_SETTING}
                  min={0}
                  onChange={(value) =>
                    props.onSettingsChange({ fullAccessToolStepsPerTurn: value })
                  }
                  value={props.settings.fullAccessToolStepsPerTurn}
                />
              </SettingRow>
              <SettingRow
                atDefault={props.settings.runtimeTurnsPerTurn === DEFAULT_RUNTIME_TURNS_PER_TURN}
                defaultValue={String(DEFAULT_RUNTIME_TURNS_PER_TURN)}
                description="How many turns a runtime may start by itself inside one of your turns below Full access."
                more="A runtime starts one when a background command ends or a watch reports. Past the limit your turn completes and its session stops. Full access has no such count, and a message you send meanwhile goes into the turn."
                focused={focusedSetting === settingId("runtime-turns-per-turn")}
                label="Turns a runtime starts by itself"
                scope="host"
                settingId="runtime-turns-per-turn"
              >
                <OctantNumberStepper
                  field
                  label="Turns a runtime starts by itself"
                  max={MAX_RUNTIME_TURNS_PER_TURN_SETTING}
                  min={1}
                  onChange={(value) => props.onSettingsChange({ runtimeTurnsPerTurn: value })}
                  value={props.settings.runtimeTurnsPerTurn}
                />
              </SettingRow>
            </div>
          </SettingsSection>
          <OctantLimitsSettings
            focusedSetting={focusedSetting}
            onSettingsChange={props.onSettingsChange}
            settings={props.settings}
          />
        </div>
      );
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
      return (
        <div className="settings-section-stack" id="settings-data">
          {hostControlClient !== undefined ? (
            // The data folder's rows lead Your data's group and its notice
            // follows the group; the section is drawn while the folder loads.
            <DataFolderSettings
              bridge={props.hostBridge}
              focusedSetting={focusedSetting}
              frame={({ rows, notice }) => (
                <HostDataSettingsSection
                  client={hostControlClient}
                  dataFolder={rows}
                  dataFolderNotice={notice}
                  threads={privacyThreadsFromSettings(props)}
                  {...(focusedSetting === undefined ? {} : { focusedSetting })}
                />
              )}
            />
          ) : (
            <>
              <DataFolderSettings bridge={props.hostBridge} focusedSetting={focusedSetting} />
              <section aria-label="Data & storage">
                <p>
                  Backup, recovery, and retention controls are available on the computer running
                  Octant only.
                </p>
              </section>
            </>
          )}
          <TodoListHostSettings focusedSetting={focusedSetting} />
        </div>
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
              <SettingRow
                atDefault={
                  props.settings.browserCapturesPerThread === DEFAULT_BROWSER_CAPTURES_PER_THREAD
                }
                defaultValue={String(DEFAULT_BROWSER_CAPTURES_PER_THREAD)}
                description="How many screenshots and recordings each thread keeps; lowering it deletes older ones for good."
                more="The newest are kept. Raising the number again does not bring deleted captures back."
                focused={focusedSetting === settingId("browser-captures-per-thread")}
                label="Captures kept per thread"
                scope="host"
                settingId="browser-captures-per-thread"
              >
                <OctantNumberStepper
                  field
                  label="Captures kept per thread"
                  max={MAX_BROWSER_CAPTURES_PER_THREAD}
                  min={1}
                  onChange={(value) => props.onSettingsChange({ browserCapturesPerThread: value })}
                  value={props.settings.browserCapturesPerThread}
                />
              </SettingRow>
            </div>
          </SettingsSection>
          {/* Named for what it keeps, not "Background": Look & feel has a
              Background page that sets something else. */}
          <SettingsSection title="Without windows">
            <div className="setgroup">
              <SettingRow
                label="Keep Browser available without windows"
                scope="host"
                settingId="persistent-browser-owner"
                focused={focusedSetting === settingId("persistent-browser-owner")}
                description="Keeps the agent's Browser running after the last window closes."
                more="Thread permissions reviewed after that keep working without a window. It starts no thread, copies no sign-ins, and adds no permission. Turning it off or quitting Octant ends it."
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
    case "skills":
      // Marketplace fetches is this host's own switch, so it stays reachable
      // while the extension catalog is loading or unavailable.
      return (
        <SkillsSection
          focusedSetting={focusedSetting}
          onApplyDeepLink={onApplyDeepLink}
          props={props}
        />
      );
    default:
      return null;
  }
}

/**
 * Sites a thread's Browser may open without asking, granted with "Always
 * allow" on its approval prompt. Forgetting an origin makes the next open ask
 * again; browsing contexts already open keep their grant.
 */
function RememberedBrowserOriginsPanel(props: {
  readonly origins: ReadonlyArray<string>;
  /** Sites remembered for one signed-in profile; the profile is shown beside each. */
  readonly profileSites: ReadonlyArray<RememberedBrowserProfileSite>;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly onForget: (origin: string) => Promise<boolean> | boolean | void;
  readonly onForgetProfileSite: (
    site: RememberedBrowserProfileSite,
  ) => Promise<boolean> | boolean | void;
  readonly focusedSetting?: string | undefined;
}) {
  const [forgetting, setForgetting] = useState<string>();
  const forget = async (origin: string) => {
    setForgetting(origin);
    try {
      await props.onForget(origin);
    } finally {
      setForgetting(undefined);
    }
  };
  const forgetProfileSite = async (site: RememberedBrowserProfileSite) => {
    const key = `${browserProfileKey(site.profile)}\0${site.origin}`;
    setForgetting(key);
    try {
      await props.onForgetProfileSite(site);
    } finally {
      setForgetting(undefined);
    }
  };
  const count = props.origins.length + props.profileSites.length;
  return (
    // Sites the Browser may open without asking are authority, so any
    // remembered one opens the fold; the closed line still counts them.
    <SettingsFold
      defaultOpen={count > 0}
      state={
        count === 0
          ? "None remembered"
          : count === 1
            ? "1 site always allowed"
            : `${count} sites always allowed`
      }
      title="Remembered websites"
    >
      <p className="oct-meta">
        Granted by “Always allow” or “Allow all sites in this profile” on a Browser approval. Forget
        one and the next open asks again.
      </p>
      {props.origins.length === 0 && props.profileSites.length === 0 ? (
        <SettingsState kind="empty">No remembered websites.</SettingsState>
      ) : (
        <div className="setgroup">
          {props.profileSites.map((site) => {
            const key = `${browserProfileKey(site.profile)}\0${site.origin}`;
            const profileName =
              site.profile.kind === "personal"
                ? "Personal profile"
                : site.profile.kind === "account"
                  ? `Account ${String(site.profile.profileId).slice(0, 8)} profile`
                  : `${props.projectNames.get(String(site.profile.projectId)) ?? "Project"} profile`;
            // "Allow all sites in this profile" is stored as the any-site entry.
            const everySite = site.origin === ANY_BROWSER_ORIGIN;
            return (
              <SettingRow
                description={
                  everySite
                    ? `Browser acts as you on every site in the ${profileName}, without asking.`
                    : `Browser acts as you on this site in the ${profileName}, without asking.`
                }
                key={key}
                label={`${everySite ? "All sites" : site.origin} · ${profileName}`}
                scope="host"
                settingId="browser-site-approvals"
              >
                <OctantButton
                  disabled={forgetting === key}
                  onClick={() => void forgetProfileSite(site)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Forget
                </OctantButton>
              </SettingRow>
            );
          })}
          {props.origins.map((origin, index) => (
            <SettingRow
              description="Browser opens this site without asking."
              focused={props.focusedSetting === "browser-site-approvals" && index === 0}
              key={origin}
              label={origin}
              scope="host"
              settingId="browser-site-approvals"
            >
              <OctantButton
                disabled={forgetting === origin}
                onClick={() => void forget(origin)}
                size="sm"
                type="button"
                variant="secondary"
              >
                Forget
              </OctantButton>
            </SettingRow>
          ))}
        </div>
      )}
    </SettingsFold>
  );
}

function ProvidersSection(props: {
  readonly onOpenExperimental?: () => void;
  readonly providerController: ProviderController;
  readonly discoveryController: DiscoveryController | undefined;
  readonly hostBridge?: ProviderKeyHost | null;
  readonly externalUrlHost?: ExternalUrlHost;
  readonly selectRuntimeBinary?: OctantHostBridge["selectRuntimeBinary"];
  readonly allowAdoptScannedBinary?: boolean;
  readonly showManagedOpenCodeUpdate?: boolean;
  readonly onProviderOAuth?: (
    command: ProviderOAuthCommand,
  ) => Promise<ProviderOAuthCommandResult | undefined>;
  readonly providerCloudSessionClient?: ProviderCloudSessionClient;
  readonly usageLimitsClient?: ProviderUsageLimitsClient;
  /** Opens the one Add provider flow, for accounts and API providers alike. */
  readonly onAddProvider?: () => void;
}) {
  const discoveryController = props.discoveryController;
  const scan = discoveryController?.scan;

  async function checkInstalledProviders(): Promise<void> {
    await discoveryController?.scan();
    // Discovery may auto-register installed runtimes while the scan is in
    // flight. Read the authoritative registry after the scan so those
    // instances are checked too; disabled auto-registered providers remain
    // untouched until the user explicitly enables them.
    const enabledInstanceIds = props.providerController
      .readInstances()
      .filter((instance) => instance.enabled && !isMediaProfileDriverKind(instance.driverKind))
      .map((instance) => instance.id);
    await Promise.all(
      enabledInstanceIds.map((instanceId) => props.providerController.probe(instanceId)),
    );
  }

  useEffect(() => {
    if (scan === undefined) return;
    void scan();
  }, [scan]);

  const onLocateBinary = locateRuntimeBinary(
    props.providerController,
    discoveryController,
    props.selectRuntimeBinary,
  );
  const onUseScannedBinary =
    props.allowAdoptScannedBinary === false
      ? undefined
      : adoptScannedRuntimeBinary(props.providerController, discoveryController);

  return (
    <div id="settings-providers">
      <ProviderSettingsView
        {...(props.onOpenExperimental === undefined
          ? {}
          : { onOpenExperimental: props.onOpenExperimental })}
        {...providerSettingsViewProps(
          props.providerController,
          props.hostBridge,
          props.externalUrlHost,
        )}
        {...(props.onProviderOAuth === undefined ? {} : { onProviderOAuth: props.onProviderOAuth })}
        {...(props.providerCloudSessionClient === undefined
          ? {}
          : { providerCloudSessionClient: props.providerCloudSessionClient })}
        {...(props.showManagedOpenCodeUpdate === undefined
          ? {}
          : { showManagedOpenCodeUpdate: props.showManagedOpenCodeUpdate })}
        {...(props.usageLimitsClient === undefined
          ? {}
          : { usageLimitsClient: props.usageLimitsClient })}
        {...(props.onAddProvider === undefined ? {} : { onAddProvider: props.onAddProvider })}
        {...(onLocateBinary === undefined ? {} : { onLocateBinary })}
        {...(onUseScannedBinary === undefined ? {} : { onUseScannedBinary })}
        discovery={
          discoveryController === undefined ? null : (
            <ProviderDiscoverySection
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
        {...(props.discoveryController?.snapshot === undefined
          ? {}
          : { discoverySnapshot: props.discoveryController.snapshot })}
      />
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
  readonly allowAdoptScannedBinary?: boolean;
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
  const onUseScannedBinary =
    props.allowAdoptScannedBinary === false
      ? undefined
      : adoptScannedRuntimeBinary(controller, discoveryController);
  const cardProps = {
    ...providerSettingsViewProps(controller, props.hostBridge, props.externalUrlHost),
    ...(props.onProviderOAuth === undefined ? {} : { onProviderOAuth: props.onProviderOAuth }),
  };
  const [setupOpen, setSetupOpen] = useState(false);
  // The catalog is one drill-in row, so On this page names it once; its own
  // lists stay out of that row, which named them while they were folded away.
  const registerSection = useContext(SettingsOutlineRegistration);
  const catalogElement = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (registerSection === undefined || catalogElement.current === null) return;
    return registerSection({
      id: "settings-provider-catalog",
      title: "Provider catalog",
      element: catalogElement.current,
    });
  }, [registerSection]);
  return (
    <div id="settings-provider-catalog" ref={catalogElement}>
      {/* Every provider Octant can set up is a long reference list. Standing
          open under the providers a person already has, it made this page six
          screens tall; it opens when someone goes looking for one to add. It
          is the shared fold row in a grey group of its own, like the page's
          other folds; with its chevron at the end it read as a second kind. */}
      <div className={setupOpen ? "provider-catalog-group" : "setgroup provider-catalog-group"}>
        <SettingsFold
          // A provider's setup replaces the catalog's lists, so it stands
          // without the fold's own row above it.
          {...(setupOpen ? { className: "provider-catalog--setup-open" } : {})}
          state="Every runtime and endpoint Octant can set up"
          title="Provider catalog"
        >
          <SettingsOutlineRegistration.Provider value={undefined}>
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
              credentialManagementAvailable={controller.credentialManagementAvailable}
              instances={controller.instances}
              {...(controller.message === undefined ? {} : { message: controller.message })}
              observedByInstance={controller.observedByInstance}
              onAddOutsideProvider={controller.createOutsideProvider}
              {...(client === undefined
                ? {}
                : {
                    onInstallCli: (driverKind: ProviderCliInstallDriverKind) =>
                      installProviderCli(client, driverKind),
                    onStopCliInstall: (driverKind: ProviderCliInstallDriverKind) =>
                      stopProviderCliInstall(client, driverKind),
                  })}
              {...(controller.snapshot?.outsideDrivers === undefined
                ? {}
                : { outsideDrivers: controller.snapshot.outsideDrivers })}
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
                  note="The same card as on Providers & Models: sign-in, Locate binary, and what its last check found."
                  showAgentEligibleModels={false}
                  showReorder={false}
                />
              )}
              status={controller.status}
            />
          </SettingsOutlineRegistration.Provider>
        </SettingsFold>
      </div>
    </div>
  );
}

/**
 * The provider-instance props every Settings page that lists provider
 * instances shares: Providers & Models lists agent runtimes and Octant
 * Harness lists model endpoints, over the same controller.
 */
const NO_OBSERVED_STATES: ReadonlyMap<ProviderInstanceId, ProviderObservedState> = new Map();

interface SectionProps {
  readonly focusedSetting: SettingsSettingId | undefined;
  readonly props: SettingsViewProps;
}

/** One switch for each rule that settles a thread on its own. */
const SETTLE_RULE_ROWS = [
  {
    settingId: "put-away-on-done",
    key: "whenMarkedDone",
    field: "markedDone",
    label: "When you mark it Done",
    description: "Marking a thread Done also settles it.",
  },
  {
    settingId: "put-away-on-report",
    key: "whenFinishedReport",
    field: "finishedReport",
    label: "When its agent reports it finished",
    description: "Settles a thread when its agent files a finished report and that turn completes.",
  },
  {
    settingId: "put-away-on-merge",
    key: "whenPullRequestMerges",
    field: "merge",
    label: "When its pull request merges",
    description: "Settles a thread once a pull request it delivers merges.",
  },
  {
    settingId: "put-away-on-pr-closed",
    key: "whenPullRequestClosesUnmerged",
    field: "closed",
    label: "When its pull request closes without merging",
    description: "Settles a thread whose only pull request was closed.",
    more: "An agent that closes a pull request to open a replacement can be settled in the gap before the new one opens.",
  },
  {
    settingId: "keep-with-open-pr",
    key: "keepWithOpenPullRequest",
    field: "keepOpen",
    label: "Keep threads that have an open pull request",
    description: "Holds a finished report's settle while its pull request is open.",
    more: "Marking the thread Done or settling it yourself still works.",
  },
] as const;

const INACTIVE_SETTLE_CHOICES: ReadonlyArray<1 | 3 | 7 | 14 | 30> = [1, 3, 7, 14, 30];

/** Quiet days before a thread settles by itself, plus Off. */
function InactiveSettleSelect(props: {
  readonly afterDays: 1 | 3 | 7 | 14 | 30 | undefined;
  readonly disabled: boolean;
  readonly onChange: (afterDays: 1 | 3 | 7 | 14 | 30 | undefined) => void;
}) {
  return (
    <OctantSelectField
      aria-label="Settle after no activity"
      disabled={props.disabled}
      id="put-away-when-inactive"
      onValueChange={(value) => {
        const days = INACTIVE_SETTLE_CHOICES.find((count) => String(count) === value);
        props.onChange(days);
      }}
      options={[
        { id: "off", label: "Off" },
        ...INACTIVE_SETTLE_CHOICES.map((count) => ({
          id: String(count),
          label: count === 1 ? "After 1 day" : `After ${String(count)} days`,
        })),
      ]}
      value={props.afterDays === undefined ? "off" : String(props.afterDays)}
    />
  );
}

const COMPLETED_THREAD_ARCHIVE_CHOICES: ReadonlyArray<number> = [1, 3, 7, 14, 30, 90];

/**
 * The window before a settled thread is archived, as a short list of
 * choices plus Never. A value chosen elsewhere that the list lacks is still
 * shown as itself rather than snapping to the nearest choice.
 */
function CompletedThreadArchiveSelect(props: {
  readonly afterDays: number | null;
  readonly onChange: (afterDays: number | null) => void;
}) {
  const days =
    props.afterDays === null || COMPLETED_THREAD_ARCHIVE_CHOICES.includes(props.afterDays)
      ? COMPLETED_THREAD_ARCHIVE_CHOICES
      : [...COMPLETED_THREAD_ARCHIVE_CHOICES, props.afterDays].sort((left, right) => left - right);
  return (
    <OctantSelectField
      aria-label="Archive settled threads"
      id="completed-thread-archive"
      onValueChange={(value) => props.onChange(value === "never" ? null : Number(value))}
      options={[
        { id: "never", label: "Never" },
        ...days.map((count) => ({
          id: String(count),
          label: count === 1 ? "After 1 day" : `After ${String(count)} days`,
        })),
      ]}
      value={props.afterDays === null ? "never" : String(props.afterDays)}
    />
  );
}

const STALLED_TURN_LIMIT_CHOICES: ReadonlyArray<number> = [5, 15, 30, 60, 120, 240, 480];

/** How long a turn may go without a provider event before it is cut off, plus Off. */
function StalledTurnLimitSelect(props: {
  readonly minutes: number | null;
  readonly onChange: (minutes: number | null) => void;
  readonly label?: string;
  readonly id?: string;
}) {
  const choices =
    props.minutes === null || STALLED_TURN_LIMIT_CHOICES.includes(props.minutes)
      ? STALLED_TURN_LIMIT_CHOICES
      : [...STALLED_TURN_LIMIT_CHOICES, props.minutes].sort((left, right) => left - right);
  return (
    <OctantSelectField
      aria-label={props.label ?? "Stalled-turn limit"}
      id={props.id ?? "stalled-turn-limit"}
      onValueChange={(value) => props.onChange(value === "off" ? null : Number(value))}
      options={[
        ...choices.map((minutes) => ({ id: String(minutes), label: durationChoiceLabel(minutes) })),
        { id: "off", label: "Off" },
      ]}
      value={props.minutes === null ? "off" : String(props.minutes)}
    />
  );
}

const PROVIDER_TOOL_CALL_PAUSE_LIMIT_CHOICES: ReadonlyArray<number> = [30, 60, 120, 240, 480, 1440];

/**
 * How long one provider tool call may pause the stalled-turn limit, plus Off.
 * The background work limit offers the same lengths under its own name.
 */
function ProviderToolCallPauseLimitSelect(props: {
  readonly id?: string;
  readonly label?: string;
  readonly minutes: number | null;
  readonly onChange: (minutes: number | null) => void;
}) {
  const choices =
    props.minutes === null || PROVIDER_TOOL_CALL_PAUSE_LIMIT_CHOICES.includes(props.minutes)
      ? PROVIDER_TOOL_CALL_PAUSE_LIMIT_CHOICES
      : [...PROVIDER_TOOL_CALL_PAUSE_LIMIT_CHOICES, props.minutes].sort(
          (left, right) => left - right,
        );
  return (
    <OctantSelectField
      aria-label={props.label ?? "Tool-call pause limit"}
      id={props.id ?? "provider-tool-call-pause-limit"}
      onValueChange={(value) => props.onChange(value === "off" ? null : Number(value))}
      options={[
        ...choices.map((minutes) => ({ id: String(minutes), label: durationChoiceLabel(minutes) })),
        { id: "off", label: "Off" },
      ]}
      value={props.minutes === null ? "off" : String(props.minutes)}
    />
  );
}

/** A turn limit's choice, read as the length it allows; both turn limits share it. */
function durationChoiceLabel(minutes: number): string {
  return minutes < 60
    ? `${String(minutes)} minutes`
    : minutes === 60
      ? "1 hour"
      : `${String(minutes / 60)} hours`;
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
  // The rules as the host reads them while the main switch is on, so each
  // switch shows its own choice even while the main switch is off.
  const settleRules = effectiveThreadSettleRules({
    putAwayThreadsWhenDone: true,
    ...(props.settings.threadSettleRules === undefined
      ? {}
      : { threadSettleRules: props.settings.threadSettleRules }),
  });
  return (
    <section aria-label="General" className="settings-section-stack" id="settings-general">
      <SettingsSection
        description={`Everything is optional and kept on ${thisComputerName(hostPlatform)}.`}
        title="Your identity"
      >
        <div className="setgroup">
          <SettingRow
            description="How you appear inside Octant."
            more="There is no account, and none of this is required."
            focused={focusedSetting === settingId("user-profile")}
            label="Your profile"
            scope="app"
            settingId="user-profile"
          >
            <UserProfileSettingsView
              onSettingsChange={props.onSettingsChange}
              profile={props.settings.userProfile}
            />
          </SettingRow>
          <HideAccountIdentitiesSettings
            focused={focusedSetting === settingId("hide-account-identities")}
          />
        </div>
      </SettingsSection>
      <SettingsSection title="Available features">
        <div className="setgroup">
          <SettingRow
            description="Show conversations without file or shell access."
            more="Hidden threads stay saved."
            focused={focusedSetting === settingId("enable-chat")}
            label="Text conversations"
            scope="app"
            settingId="enable-chat"
          >
            <OctantSwitch
              checked={props.settings.chatEnabled}
              label="Show text conversations"
              onCheckedChange={(checked) => props.onSettingsChange({ chatEnabled: checked })}
            />
          </SettingRow>
          <SettingRow
            description="Keep access to earlier folder-based conversations and their Projects."
            more="Hidden threads stay saved."
            focused={focusedSetting === settingId("enable-work")}
            label="Older folder threads"
            scope="app"
            settingId="enable-work"
          >
            <OctantSwitch
              checked={props.settings.workEnabled}
              label="Show older folder threads"
              onCheckedChange={(checked) => props.onSettingsChange({ workEnabled: checked })}
            />
          </SettingRow>
          <BackgroundHostSettings
            bridge={props.hostBridge}
            focused={focusedSetting === settingId("background-host")}
            focusedSetting={focusedSetting}
          />
        </div>
      </SettingsSection>
      <SettingsSection title="Composer">
        <div className="setgroup">
          <NextMessageSuggestionsSettings
            focusedSetting={focusedSetting}
            onChange={(next) => props.onSettingsChange({ nextMessageSuggestions: next })}
            value={props.settings.nextMessageSuggestions}
          />
          <TurnSendSettings focused={focusedSetting === settingId("while-turn-runs")} />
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
      {/* Only the Mac app has the ⌘Q menu accelerator the second press guards. */}
      {props.hostBridge?.setQuitShortcutSecondPress === undefined || !isApplePlatform() ? null : (
        <SettingsSection title="Quitting">
          <div className="setgroup">
            <SettingRow
              description="The first ⌘Q shows a notice; a second one soon after quits."
              more="Off: one press quits. Choosing Quit from a menu always quits at once, and Octant still asks before stopping running work."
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
          </div>
        </SettingsSection>
      )}
      <SettingsSection title="Files">
        <div className="setgroup">
          <SettingRow
            description="Where Octant keeps default Projects and mirrored artifacts."
            more="A Project can choose a different location for artifacts. With No project, each new thread that uses tools gets its own private folder elsewhere."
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
      <SettingsSection title="Threads">
        <div className="setgroup">
          <SettingRow
            description="Moves a thread to Settled by the rules below."
            more="Turning this off settles nothing on its own, whatever the rules say. You can still settle a thread yourself, and set a single thread to Never from its menu. Un-settle brings a thread back."
            focused={focusedSetting === settingId("put-away-when-done")}
            label="Settle threads automatically"
            scope="host"
            settingId="put-away-when-done"
          >
            <OctantSwitch
              checked={props.settings.putAwayThreadsWhenDone}
              label="Settle threads automatically"
              onCheckedChange={(checked) =>
                props.onSettingsChange({ putAwayThreadsWhenDone: checked })
              }
            />
          </SettingRow>
          {SETTLE_RULE_ROWS.map((rule) => (
            <SettingRow
              dependent={props.settings.putAwayThreadsWhenDone ? "active" : "inactive"}
              description={rule.description}
              {...("more" in rule ? { more: rule.more } : {})}
              focused={focusedSetting === settingId(rule.settingId)}
              key={rule.settingId}
              label={rule.label}
              scope="host"
              settingId={rule.settingId}
            >
              <OctantSwitch
                checked={settleRules[rule.field]}
                disabled={!props.settings.putAwayThreadsWhenDone}
                label={rule.label}
                onCheckedChange={(checked) =>
                  props.onSettingsChange({
                    threadSettleRules: {
                      ...props.settings.threadSettleRules,
                      [rule.key]: checked,
                    },
                  })
                }
              />
            </SettingRow>
          ))}
          <SettingRow
            dependent={props.settings.putAwayThreadsWhenDone ? "active" : "inactive"}
            description="Settles a thread that has had no activity for this long."
            more="A queued follow-up, a wake-up or an automation that waits on the thread keeps it open. Settled threads are archived by the setting below."
            focused={focusedSetting === settingId("put-away-when-inactive")}
            label="Settle after no activity"
            scope="host"
            settingId="put-away-when-inactive"
          >
            <InactiveSettleSelect
              afterDays={props.settings.threadSettleRules?.afterInactiveDays}
              disabled={!props.settings.putAwayThreadsWhenDone}
              onChange={(afterInactiveDays) => {
                const { afterInactiveDays: _previous, ...others } =
                  props.settings.threadSettleRules ?? {};
                props.onSettingsChange({
                  threadSettleRules:
                    afterInactiveDays === undefined ? others : { ...others, afterInactiveDays },
                });
              }}
            />
          </SettingRow>
          <SettingRow
            description="A settled thread rests under Settled, then moves to the archive."
            more="Archiving keeps everything."
            focused={focusedSetting === settingId("completed-thread-archive")}
            label="Archive settled threads"
            scope="host"
            settingId="completed-thread-archive"
          >
            <CompletedThreadArchiveSelect
              afterDays={props.settings.completedThreadArchiveAfterDays}
              onChange={(afterDays) =>
                props.onSettingsChange({ completedThreadArchiveAfterDays: afterDays })
              }
            />
          </SettingRow>
        </div>
      </SettingsSection>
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
  onApplyDeepLink,
  props,
}: SectionProps & { readonly onApplyDeepLink: (link: SettingsDeepLink) => void }) {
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
      />
      {/* Push sender stays with the hub it belongs to; people look for it
          here, so this page names it and opens it. */}
      <SettingsSection title="Push for other computers">
        <div className="setgroup">
          <SettingRow
            description="Lets a hub send its other computers' phone notifications with this computer's keys."
            label="Push sender"
            scope="host"
            settingId="notifications-push-sender"
          >
            <OctantButton
              onClick={() =>
                onApplyDeepLink({ section: "remote-access", setting: settingId("hub-push-sender") })
              }
              size="sm"
              type="button"
              variant="secondary"
            >
              Open Remote access
            </OctantButton>
          </SettingRow>
        </div>
      </SettingsSection>
      {props.automationNotificationClient === undefined ? (
        <SettingsSection title="Automation notifications">
          <p className="settings-section-line">
            Notifications are set up on the computer running Octant.
          </p>
        </SettingsSection>
      ) : (
        <AutomationNotificationSettings
          client={props.automationNotificationClient}
          focused={focusedSetting === "host-automation-notifications"}
        />
      )}
    </section>
  );
}

/**
 * Skills & Extensions with its skill folders and marketplace switch. The count
 * of saved skill-folder changes tells the extension list to discover again once
 * the host holds the new folders, not while the save is still in flight.
 */
function SkillsSection({
  focusedSetting,
  onApplyDeepLink,
  props,
}: SectionProps & { readonly onApplyDeepLink: (link: SettingsDeepLink) => void }) {
  const [skillFolderSaves, setSkillFolderSaves] = useState(0);
  const [skillRoots, setSkillRoots] = useState<ReadonlyArray<SkillRootStatus>>([]);
  const otherComputers = useHostFederationStack()?.transports;
  return (
    <div className="settings-section-stack" id="settings-skills">
      {props.extensionClient === undefined ? null : (
        <ExtensionsSettingsView
          client={props.extensionClient}
          onSkillRootsChanged={setSkillRoots}
          {...(props.cloudDocumentSetupClient === undefined ||
          props.hostBridge?.openBrowserExternal === undefined
            ? {}
            : {
                focusCloudDocuments: focusedSetting === "cloud-documents",
                cloudDocuments: (
                  <CloudDocumentSettings
                    client={props.cloudDocumentSetupClient}
                    openBrowserExternal={props.hostBridge.openBrowserExternal}
                    focused={focusedSetting === "cloud-documents"}
                  />
                ),
              })}
          {...(otherComputers === undefined ? {} : { otherComputers })}
          marketplaceFetchesEnabled={props.settings.marketplaceFetchesEnabled}
          skillFoldersKey={`${JSON.stringify(props.settings.skillFolders)}:${skillFolderSaves}`}
          showHeading={false}
          {...(props.providerToolingClient === undefined || props.providerController === undefined
            ? {}
            : {
                accountTools: (
                  <ProviderToolingPanel
                    accounts={props.providerController.instances.flatMap((instance) =>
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
                    )}
                    client={props.providerToolingClient}
                    localHost
                    onOpenRunAsItself={(accountId) =>
                      onApplyDeepLink({
                        section: "providers",
                        setting: `provider-${accountId}-native-setup`,
                      })
                    }
                  />
                ),
              })}
          {...(props.pickLocalPluginFolder === undefined
            ? {}
            : { pickLocalPluginFolder: props.pickLocalPluginFolder })}
        />
      )}
      <SkillFoldersSection
        skillRoots={skillRoots}
        onSaved={() => setSkillFolderSaves((count) => count + 1)}
        props={props}
      />
      <MarketplaceSection focusedSetting={focusedSetting} props={props} />
    </div>
  );
}

/**
 * The key providers' own skill folders and folders the person adds. Listing a
 * folder indexes its skills only; the activation ladder still applies.
 */
function SkillFoldersSection({
  skillRoots,
  onSaved,
  props,
}: Pick<SectionProps, "props"> & {
  readonly onSaved: () => void;
  readonly skillRoots: ReadonlyArray<SkillRootStatus>;
}) {
  return (
    <SettingsSection
      title="Skill folders"
      actions={
        props.extensionClient === undefined ? undefined : (
          <OctantButton
            aria-label="Refresh folder status"
            onClick={onSaved}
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
          if (accepted !== false) onSaved();
          return accepted;
        }}
        value={props.settings.skillFolders}
      />
    </SettingsSection>
  );
}

/**
 * Whether catalog search may reach third-party registries. It lived in
 * General, but the only thing it changes is Skills & Extensions, which sent
 * its readers back to General to find it.
 */
function MarketplaceSection({ focusedSetting, props }: SectionProps) {
  return (
    <SettingsSection title="Marketplace">
      <div className="setgroup">
        <SettingRow
          description="Skill and extension search contacts outside registries only when you ask."
          focused={focusedSetting === settingId("marketplace-fetches")}
          label="Marketplace fetches"
          scope="host"
          settingId="marketplace-fetches"
        >
          <MarketplaceFetchSettings
            enabled={props.settings.marketplaceFetchesEnabled}
            onEnabledChange={(enabled) =>
              props.onSettingsChange({ marketplaceFetchesEnabled: enabled })
            }
          />
        </SettingRow>
        <MarketplaceFetchDisclosure />
      </div>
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

/**
 * Appearance, Background and Text: one page held all three until it reached
 * forty settings. Appearance is the colours and the material, Background is
 * what is drawn behind the window's content, and Text is how type is set.
 */
function AppearanceSection({
  focusedSetting,
  props,
  capabilities,
  page,
  onOpenText,
}: AppearanceSectionProps & {
  readonly page: "appearance" | "background" | "text";
  readonly onOpenText?: () => void;
}) {
  const isAvailable = (id: string) =>
    isSettingAvailable(
      findSetting(findSection(octantSettingsRegistry, page)!, settingId(id))!,
      capabilities,
    );
  const sidebarBackground =
    props.themeController?.draft?.sidebarBackground ?? props.settings.sidebarBackground;
  // Simple scope choice: solid (Off), translucent sidebar + rail only (Sidebar),
  // or translucent whole window (Window), paired with one Opacity slider.
  type TransparencyScope = "off" | "sidebar" | "window";
  const transparency: TransparencyScope =
    props.settings.sidebarMaterial !== "system" || sidebarBackground.vibrancyMode === "off"
      ? "off"
      : props.settings.workspaceMaterial === "system"
        ? "window"
        : "sidebar";
  const themeDraft = props.themeController?.draft ?? props.themeController?.settings;
  const resolvedMode =
    themeDraft === undefined
      ? "dark"
      : resolveEffectiveThemeMode(
          themeDraft,
          typeof window !== "undefined" &&
            window.matchMedia?.("(prefers-color-scheme: dark)").matches === true,
        );
  const minOpacity = GLASS_TINT_FLOOR[resolvedMode];
  // Until a person moves the slider it shows the mode's default opacity.
  const opacity = Math.max(
    minOpacity,
    themeDraft?.glassTint ??
      GLASS_TINT_DEFAULTS[resolvedMode][
        sidebarBackground.vibrancyMode === "strong" ? "strong" : "subtle"
      ],
  );
  const applyTransparencyScope = (selected: TransparencyScope) => {
    props.onSettingsChange({
      sidebarMaterial: selected === "off" ? "opaque" : "system",
      workspaceMaterial: selected === "window" ? "system" : "opaque",
    });
    const nextVibrancy: SidebarVibrancyMode = selected === "off" ? "off" : "subtle";
    if (nextVibrancy === sidebarBackground.vibrancyMode) return;
    const next = { ...sidebarBackground, vibrancyMode: nextVibrancy };
    if (props.themeController !== undefined) {
      void props.themeController.applyPatch({ sidebarBackground: next });
    } else {
      props.onSettingsChange({ sidebarBackground: next });
    }
  };
  const windowSection = () => (
    <SettingsSection title="Window">
      <div className="setgroup">
        {isAvailable("sidebar-material") ? (
          <SettingRow
            description="Let the desktop show softly behind the sidebar or the whole window."
            more="Off makes the window solid."
            focused={focusedSetting === settingId("sidebar-material")}
            label="Transparency"
            scope="app"
            settingId="sidebar-material"
          >
            <div
              aria-label="Transparency"
              className="settings-transparency"
              role="group"
              style={
                {
                  "--settings-transparency-opacity": `${String(opacity)}%`,
                } as CSSProperties
              }
            >
              {(
                [
                  { value: "off", label: "Off", hint: "Solid window" },
                  { value: "sidebar", label: "Sidebar", hint: "Solid sheet" },
                  { value: "window", label: "Window", hint: "Whole frame" },
                ] as const
              ).map((option) => (
                <OctantButton
                  aria-label={option.label}
                  aria-pressed={transparency === option.value}
                  className="settings-transparency__card window-no-drag"
                  data-scope={option.value}
                  key={option.value}
                  onClick={() => applyTransparencyScope(option.value)}
                  type="button"
                  variant="bare"
                >
                  <span aria-hidden="true" className="settings-transparency__desktop">
                    <span className="settings-transparency__window">
                      <span className="settings-transparency__rail">
                        <span />
                        <span />
                        <span />
                      </span>
                      <span className="settings-transparency__sidebar">
                        <span className="settings-transparency__dots">
                          <span />
                          <span />
                          <span />
                        </span>
                        <span className="settings-transparency__line" />
                        <span className="settings-transparency__line settings-transparency__line--short" />
                        <span className="settings-transparency__line" />
                      </span>
                      <span className="settings-transparency__stage">
                        <span className="settings-transparency__sheet">
                          <span className="settings-transparency__prose">
                            <span className="settings-transparency__line settings-transparency__line--short" />
                            <span className="settings-transparency__line" />
                          </span>
                          <span className="settings-transparency__composer" />
                        </span>
                      </span>
                    </span>
                  </span>
                  <span aria-hidden="true" className="settings-transparency__foot">
                    <span className="settings-transparency__label">{option.label}</span>
                    <span className="settings-transparency__hint">{option.hint}</span>
                  </span>
                </OctantButton>
              ))}
            </div>
            {props.settings.sidebarMaterial === "system" ? (
              <p
                className="settings-view__effective-note"
                data-visible-when-material="opaque"
                id="translucent-sidebar-effective-note"
              >
                {props.glassOffNote ?? glassOffNote(null, false)}
              </p>
            ) : null}
          </SettingRow>
        ) : null}
        {isAvailable("glass-tint") &&
        transparency !== "off" &&
        props.themeController !== undefined ? (
          <SettingRow
            description="How solid the translucent surface stays."
            more="Lower lets more of the desktop through."
            focused={focusedSetting === settingId("glass-tint")}
            label="Opacity"
            scope="app"
            settingId="glass-tint"
          >
            <SliderField
              aria-label="Opacity"
              className="settings-view__range"
              format={(value) => `${String(value)}%`}
              max={90}
              min={minOpacity}
              onChange={(event) => {
                void props.themeController?.applyPatch({
                  glassTint: Number(event.currentTarget.value),
                });
              }}
              step={1}
              value={opacity}
            />
          </SettingRow>
        ) : null}
      </div>
    </SettingsSection>
  );
  const readingSection = () => (
    <SettingsSection title="Reading">
      <div className="setgroup">
        {isAvailable("transcript-text-size") ? (
          <SettingRow
            description="The size of messages in every thread."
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
            description="Maximum width of transcript and composer columns."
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
        {isAvailable("reply-detail") ? (
          <SettingRow
            description={REPLY_DETAIL_DESCRIPTIONS[props.settings.replyDetail]}
            more="Every thread starts here unless it sets its own."
            focused={focusedSetting === settingId("reply-detail")}
            label="Reply detail"
            scope="app"
            settingId="reply-detail"
          >
            <OctantToggleGroup<ShellSettings["replyDetail"]>
              aria-label="Reply detail"
              onValueChange={(value) => {
                const selected = value[0];
                if (selected !== undefined) props.onSettingsChange({ replyDetail: selected });
              }}
              value={[props.settings.replyDetail]}
            >
              {REPLY_DETAIL_LEVELS.map((level) => (
                <OctantToggleGroupItem key={level} value={level}>
                  {REPLY_DETAIL_LABELS[level]}
                </OctantToggleGroupItem>
              ))}
            </OctantToggleGroup>
          </SettingRow>
        ) : null}
      </div>
    </SettingsSection>
  );
  const terminalSection = () =>
    isAvailable("terminal-scrollback") ? (
      <TerminalTextSettings focusedSetting={focusedSetting} />
    ) : null;
  if (page === "background") {
    const theme = props.themeController;
    return (
      <section
        aria-label="Background"
        className="settings-section-stack settings-background-page"
        id="settings-background"
      >
        {/* A refused save answers here, in the slot the theme editor gives it
            on Appearance and Text: that editor is not on this page. */}
        <div aria-live="polite" className="settings-feedback-slot">
          {theme?.error === undefined ? null : (
            <OctantAlert className="settings-view__error" tone="danger">
              {theme.error}
            </OctantAlert>
          )}
        </div>
        {theme === undefined || !isAvailable("app-background") ? (
          <SettingsSection title="What is drawn">
            <SettingsState kind="empty">
              The background cannot be changed in this window.
            </SettingsState>
          </SettingsSection>
        ) : theme.draft === undefined ? (
          // A change made before the theme has been read has no draft to
          // join and would be dropped without a word, so the controls wait.
          // A read that failed says so above and is not still "loading".
          theme.status === "loading" ? (
            <p className="settings-view__empty" role="status">
              Loading Background settings…
            </p>
          ) : theme.error === undefined ? (
            <SettingsState kind="empty">Background settings are unavailable.</SettingsState>
          ) : null
        ) : (
          <AppBackgroundSettings
            background={theme.draft.appBackground ?? DEFAULT_APP_BACKGROUND}
            focused={focusedSetting === settingId("app-background")}
            increasedContrast={theme.draft.increasedContrast === true}
            library={props.backgroundImageLibrary}
            onChange={(appBackground) => {
              void theme.applyPatch({ appBackground });
            }}
            onPreview={(appBackground) => {
              theme.updateDraft({ appBackground });
            }}
          />
        )}
      </section>
    );
  }
  if (page === "text") {
    return (
      <section aria-label="Text" className="settings-section-stack" id="settings-text">
        {props.themeController === undefined ? (
          <>
            {readingSection()}
            {terminalSection()}
          </>
        ) : (
          <ThemeAppearanceEditor
            afterTypography={
              <>
                {readingSection()}
                {terminalSection()}
              </>
            }
            controller={props.themeController}
            part="text"
            {...(focusedSetting === undefined ? {} : { focusedSetting })}
          />
        )}
      </section>
    );
  }
  return (
    <section aria-label="Appearance" className="settings-section-stack" id="settings-appearance">
      {props.themeController === undefined ? (
        windowSection()
      ) : (
        <ThemeAppearanceEditor
          afterScheme={windowSection()}
          controller={props.themeController}
          {...(onOpenText === undefined ? {} : { onOpenText })}
          part="look"
          photoLibrary={props.backgroundImageLibrary}
          {...(focusedSetting === undefined ? {} : { focusedSetting })}
        />
      )}
    </section>
  );
}

function WorktreesSection({ focusedSetting, props, capabilities }: AppearanceSectionProps) {
  const [refreshKey, setRefreshKey] = useState(0);
  const executeCodeCommand = props.codeController?.execute;
  const checkLocation = useCallback(
    async (location: string, signal: AbortSignal) => {
      const result = await executeCodeCommand?.(
        { kind: "check-code-worktree-location", location },
        signal,
      );
      return result?.kind === "worktree-location-checked" ? result : undefined;
    },
    [executeCodeCommand],
  );
  const runCleanupNow = useCallback(
    async (signal: AbortSignal) => {
      const result = await executeCodeCommand?.(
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
    [executeCodeCommand],
  );
  return (
    <div className="settings-code-stack" id="settings-worktrees">
      {props.codeController?.bootstrap === undefined ? null : (
        <CodeWorktreeSettingsSection
          offerEnvFileCloning={capabilities.envFileCloningOffered === true}
          codeProjects={props.codeProjects}
          focusedSetting={focusedSetting}
          onUpdate={props.codeController.updateSettings}
          settings={props.codeController.bootstrap.settings}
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
  const theme = props.themeController?.draft ?? props.themeController?.settings;
  const resolvedBackground = theme === undefined ? undefined : resolveAppBackground(theme);
  const sidebarDecorationSuspended =
    resolvedBackground !== undefined &&
    resolvedBackground.kind !== "none" &&
    resolvedBackground.coversSidebar;
  const isAvailable = (id: string) =>
    isSettingAvailable(findSetting(SIDEBAR_SECTION(), settingId(id))!, capabilities);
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
          {isAvailable("sidebar-destinations") ? (
            <SettingRow
              description="Choose which destinations the sidebar shows, and their order."
              focused={focusedSetting === settingId("sidebar-destinations")}
              label="Sidebar destinations"
              scope="app"
              settingId="sidebar-destinations"
            >
              <SidebarDestinationSettings
                customization={props.settings.sidebarDestinations}
                onChange={(sidebarDestinations) => props.onSettingsChange({ sidebarDestinations })}
              />
            </SettingRow>
          ) : null}
          {isAvailable("sidebar-more") ? (
            <SettingRow
              description="Put menu-only destinations and Customize sidebar under a More row."
              more="Off keeps them in the account menu."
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
          {isAvailable("sidebar-list-headings") ? (
            <SettingRow
              description="Group the Status list under headings such as Needs you and Idle."
              more="Off lists every thread in one run: what waits on you first, then the rest by activity."
              focused={focusedSetting === settingId("sidebar-list-headings")}
              label="Headings in the thread list"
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
          {isAvailable("sidebar-collapsed") ? (
            <SettingRow
              description="A narrow column of destinations beside the sidebar, only when the sidebar is hidden, or never."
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
              description="A ring round your account face for the plan that runs out first, a Usage button above it, or neither."
              focused={focusedSetting === settingId("sidebar-usage")}
              label="Plan usage"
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
          {isAvailable("thread-provider-icons") ? (
            <SettingRow
              description="Show a compact provider mark before each thread title."
              focused={focusedSetting === settingId("thread-provider-icons")}
              label="Provider icons in thread list"
              scope="app"
              settingId="thread-provider-icons"
            >
              <OctantSwitch
                checked={props.settings.showThreadProviderIcons}
                label="Provider icons in thread list"
                onCheckedChange={(showThreadProviderIcons) => {
                  const nextLayouts =
                    props.settings.sidebarRowLayouts === undefined
                      ? undefined
                      : setSidebarRowProviderVisibility(
                          props.settings.sidebarRowLayouts,
                          showThreadProviderIcons,
                        );
                  props.onSettingsChange({
                    showThreadProviderIcons,
                    ...(nextLayouts === undefined ? {} : { sidebarRowLayouts: nextLayouts }),
                  });
                }}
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
      <SettingsSection
        description="Choose what each thread row shows, where it sits, and whether rows share one height."
        title="Thread rows"
      >
        <div className="settings-panel__body">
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
 * spending". It leads now, and the ledger stays one toggle away.
 */
function UsageSettingsSection(props: {
  readonly client: UsageClient;
  readonly benchmarksClient?: BenchmarksClient;
  readonly chatClient?: Pick<ChatClient, "thread">;
  readonly codeProjects?: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly providerSnapshot?: ProviderRegistrySnapshot | undefined;
  readonly historyClient?: LocalUsageHistoryClient;
  readonly isNarrow?: boolean;
  readonly limits?: ReactNode;
  readonly providers?: ReadonlyArray<ProviderInstance>;
  readonly onOpenSubject?: (subjectType: string, subjectId: string) => void;
  readonly focusedSetting: SettingsSettingId | undefined;
  readonly settings: ShellSettings;
  readonly onSettingsChange: SettingsViewProps["onSettingsChange"];
}) {
  // The preferences decide what happens when spending meets a limit, so they
  // sit under Spending (under Requests where this host has no Spending), and a
  // search that lands on one opens that tab.
  const preferencesSource = props.historyClient === undefined ? "octant" : "provider";
  const [source, setSource] = useState<"provider" | "octant" | "diagnostics" | "benchmarks">(
    preferencesSource,
  );
  const focusedPreference =
    props.focusedSetting !== undefined && USAGE_PREFERENCE_IDS.has(String(props.focusedSetting));
  useEffect(() => {
    if (focusedPreference) setSource(preferencesSource);
  }, [focusedPreference, preferencesSource]);
  // Diagnostics reads the same host as Octant records, so it is always offered.
  const sourceControl = (
    <OctantToggleGroup<"provider" | "octant" | "diagnostics" | "benchmarks">
      aria-label="Usage source"
      className="usage-source"
      value={[source]}
      onValueChange={(values) => {
        const next = values[0];
        if (next !== undefined) setSource(next);
      }}
    >
      {props.historyClient === undefined ? null : (
        <OctantToggleGroupItem value="provider">Spending</OctantToggleGroupItem>
      )}
      <OctantToggleGroupItem value="octant">Requests</OctantToggleGroupItem>
      <OctantToggleGroupItem value="diagnostics">Turn health</OctantToggleGroupItem>
      {props.benchmarksClient === undefined ? null : (
        <OctantToggleGroupItem value="benchmarks">Benchmarks</OctantToggleGroupItem>
      )}
    </OctantToggleGroup>
  );
  return (
    <div className="settings-usage-stack" id="settings-usage">
      {source === "diagnostics" ? (
        <TurnDiagnosticsWorkspace
          client={props.client}
          embedded
          sourceControl={sourceControl}
          {...(props.providers === undefined ? {} : { providers: props.providers })}
          {...(props.onOpenSubject === undefined ? {} : { onOpenSubject: props.onOpenSubject })}
        />
      ) : source === "benchmarks" && props.benchmarksClient !== undefined ? (
        <BenchmarksWorkspace
          client={props.benchmarksClient}
          diagnosticsClient={props.client}
          embedded
          sourceControl={sourceControl}
          {...(props.chatClient === undefined ? {} : { chatClient: props.chatClient })}
          {...(props.codeProjects === undefined ? {} : { codeProjects: props.codeProjects })}
          {...(props.providers === undefined ? {} : { providers: props.providers })}
          {...(props.providerSnapshot === undefined
            ? {}
            : { providerSnapshot: props.providerSnapshot })}
          {...(props.onOpenSubject === undefined ? {} : { onOpenSubject: props.onOpenSubject })}
        />
      ) : source === "provider" && props.historyClient !== undefined ? (
        <ProviderUsageHistoryWorkspace
          client={props.historyClient}
          embedded
          sourceControl={sourceControl}
          {...(props.limits === undefined ? {} : { limits: props.limits })}
        />
      ) : (
        <>
          <UsageDashboard
            client={props.client}
            {...(props.isNarrow === undefined ? {} : { isNarrow: props.isNarrow })}
            showHeading={false}
            sourceControl={sourceControl}
          />
          {props.limits}
        </>
      )}
      {source !== preferencesSource ? null : (
        <SettingsSection ariaLabel="Usage preferences" title="Preferences">
          <div className="setgroup">
            <SettingRow
              description="Show the spend ceiling row on threads and Projects."
              more="A ceiling that is set always shows."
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
              description="When a provider's usage limit stops any turn and says when it resets, schedule the resume at that reset."
              focused={props.focusedSetting === settingId("usage-limit-resume-by-default")}
              label="Resume at reset by default"
              more="Whoever started the turn. Never for a billing problem or a provider that refuses Octant's own continuations."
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
              description="When a provider's usage limit stops any turn and says when it resets, hide the thread until then."
              focused={props.focusedSetting === settingId("usage-limit-snooze-by-default")}
              label="Snooze until reset by default"
              more="Whoever started the turn. It starts nothing."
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

/** Layout resets and the diagnostics bundle, at the end of the Host page. */
function MaintenanceSection({
  focusedSetting,
  props,
  capabilities,
  diagnosticsExportClient,
}: MaintenanceSectionProps) {
  const resetBoundsAvailable = isSettingAvailable(
    findSetting(HOST_SECTION(), settingId("reset-window-bounds"))!,
    capabilities,
  );
  return (
    <SettingsSection id="settings-maintenance" title="Maintenance">
      <div className="setgroup">
        {/* The row names what Reset acts on. The spoken name keeps the whole phrase. */}
        <SettingRow
          description="Replaces the panes in this workspace with one start pane."
          more="Your threads and other layouts are kept. Sidebar and dock settings stay the same."
          focused={focusedSetting === settingId("reset-layout")}
          label="Pane layout"
          scope="app"
          settingId="reset-layout"
        >
          <OctantButton
            aria-label="Reset pane layout"
            className="settings-view__action"
            onClick={props.onResetLayout}
            type="button"
            variant="secondary"
          >
            Reset
          </OctantButton>
        </SettingRow>
        {resetBoundsAvailable ? (
          <SettingRow
            description="Puts the window back at its default size and place."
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
 * The reports a person saves to send with a problem, first on Diagnostics.
 * They closed This computer, under layout resets, below everything the page
 * says about the computer.
 */
function DiagnosticsReportsSection({
  focusedSetting,
  props,
  diagnosticsExportClient,
}: Omit<MaintenanceSectionProps, "capabilities">) {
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
      description="Review information about this computer before you share it."
      id="settings-diagnostics-reports"
      title="Reports"
    >
      <div className="setgroup">
        <SettingRow
          description="Choose what to include in a brief or bug report without sending it."
          focused={focusedSetting === settingId("troubleshoot-octant")}
          label="Troubleshoot Octant"
          scope="host"
          settingId="troubleshoot-octant"
        >
          {troubleshoot?.kind === "run" ? (
            <OctantButton
              type="button"
              className="settings-view__action"
              variant="secondary"
              onClick={troubleshoot.run}
            >
              Troubleshoot Octant
            </OctantButton>
          ) : (
            <span>Open the desktop app or run octant diagnostics triage.</span>
          )}
        </SettingRow>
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
          description="Saves a redacted report about one failed action, found by the ID shown with the error."
          more="Check it before sharing."
          focused={focusedSetting === settingId("export-diagnostics")}
          label="Failure report"
          scope="host"
          settingId="export-diagnostics"
        >
          <DiagnosticsExportControl client={diagnosticsExportClient} />
        </SettingRow>
        <JournalGrowthTable
          client={diagnosticsExportClient}
          focused={focusedSetting === settingId("journal-growth")}
        />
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
        description={
          suspended
            ? "The workspace background sits behind everything, including the sidebar. Set it to show behind the start screens only to use these saved settings."
            : "A preset gradient behind the sidebar, or none."
        }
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
      <SettingRow
        description="Laid over the background so the sidebar's text stays readable."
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
  );
}

/** The model roles whose models come from one endpoint, named as Settings names them. */
function nativeHarnessRolesUsing(
  client: NativeHarnessClient,
): (instanceId: string) => Promise<ReadonlyArray<string>> {
  return async (instanceId) => {
    const { configuration } = await client.routing();
    return nativeHarnessSlotsUsing(configuration, instanceId);
  };
}

function privacyThreadsFromSettings(props: SettingsViewProps): ReadonlyArray<PrivacyTarget> {
  return [
    ...(props.chatController?.bootstrap?.threads ?? []).map((thread) => ({
      id: String(thread.id),
      title: thread.title,
      mode: "chat" as const,
    })),
    ...(props.workThreads ?? []).map((thread) => ({
      id: String(thread.id),
      title: thread.title,
      mode: "work" as const,
    })),
    ...(props.codeController?.bootstrap?.threads ?? []).map((thread) => ({
      id: String(thread.id),
      title: thread.title,
      mode: "code" as const,
    })),
  ];
}

/**
 * A desktop window's own key, device and grant controls for a change notice:
 * the host takes these from a window only with the desktop bridge's secret,
 * which the desktop adds and a renderer never holds. Absent elsewhere, where
 * a window's notice routes refuse them.
 */
function changeNoticeLocalActionsOf(
  hostBridge: OctantHostBridge | undefined,
  administration:
    | Pick<RemoteAccessAdministrationBridge, "revokeRemoteDevice" | "undoAccessChangeNotice">
    | undefined,
  agentAccess: AgentAccessAdministrationBridge | undefined,
): { readonly localActions?: ChangeNoticeLocalActions } {
  if (hostBridge === undefined || administration === undefined || agentAccess === undefined) {
    return {};
  }
  // An older build's bridge has no Undo; it stays absent so the action
  // refuses rather than removing the key outright.
  const undoAccessChangeNotice = administration.undoAccessChangeNotice;
  return {
    localActions: {
      ...(undoAccessChangeNotice === undefined ? {} : { undoAccessChangeNotice }),
      revokeDevice: (deviceId) => administration.revokeRemoteDevice(deviceId),
      endAgentGrant: async (grantId) => {
        const answer = await agentAccess.agentAccessRequest({
          kind: "command",
          command: decodeAgentAccessCommand({
            kind: "revoke",
            grantId,
            stopRunningTurns: false,
          }),
        });
        const result = decodeHostAnswer(AgentAccessResult)(answer.body);
        if (result.kind === "refused") throw new Error(result.message);
      },
    },
  };
}
