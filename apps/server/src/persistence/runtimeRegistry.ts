import { FolderThreadEvents } from "./threadProjection";
import {
  GitHandoverRecord,
  PersonalMoveHistory,
  PersonalMoveRecord,
  PersistedPersonalMoveRecord,
} from "@octant/contracts/thread-move-requests";
import {
  CHANGE_NOTICE_DISMISSED,
  ChangeNoticeDismissed,
  GROUP_ENDED,
  GroupEnded,
} from "@octant/contracts/access-activity";
import {
  BROWSER_DOWNLOAD_PERMISSION_EVENT,
  BrowserDownloadPermissionChanged,
} from "@octant/contracts/browser-download-permissions";
import {
  BROWSER_UPLOAD_PERMISSION_EVENT,
  BrowserUploadPermissionChanged,
} from "@octant/contracts/browser-upload-permissions";
import {
  DecisionReviewRecorded,
  DecisionResolved,
  PendingQuestionDeferral,
} from "@octant/contracts/pending-requests";
import {
  OWNER_APPROVAL_AUDIT_EVENT,
  OwnerApprovalAuditRecord,
} from "@octant/contracts/owner-approvals";
import {
  BROWSER_SESSION_EVENT_NAMES,
  BrowserSessionGranted,
  BrowserSessionRevoked,
  BrowserSessionExpired,
  BrowserSessionChanged,
  BrowserSessionHeld,
  BrowserSessionResumed,
} from "@octant/contracts/browser-session-grants";
import {
  ActivityDeliveryObserved,
  CODE_HOME_DELIVERY_OBSERVED,
} from "@octant/contracts/code-home-activity";
import {
  CHILD_WORKTREE_SOURCE_UPDATED,
  ChildWorktreeSourceUpdated,
  CHILD_WORKTREE_SEED_UPDATED,
  ChildWorktreeSeedUpdated,
  THREAD_WAKEUP_CHANGED,
  THREAD_WAKEUP_CHANGED_V2,
  ThreadWakeupChanged,
  ThreadWakeupChangedV2,
  OCTANT_IMPORT_RECORDED,
  OctantImportRecorded,
  FOLDER_PROJECT_CONVERSATION_BOUND_EVENT,
  FolderProjectConversationBound,
} from "@octant/contracts";
import {
  LEGACY_OWNER_BROWSER_AUDIT_EVENT,
  LegacyOwnerBrowserAuditRecord,
  PAIRED_BROWSER_HOLD_ENDED_EVENT,
  PAIRED_BROWSER_HOLD_STARTED_EVENT,
  PairedBrowserHoldEndedPayload,
  PairedBrowserHoldStartedPayload,
} from "@octant/contracts/paired-browser-control";
import {
  registerThreadMessageQueueEvents,
  ThreadMessageQueueProjection,
} from "../messageQueue/threadMessageQueuePersistence";
import { registerThreadFolderEvents, ThreadFolderProjection } from "./threadFolderProjection";
import {
  registerThreadReadPositionEvents,
  ThreadReadPositionProjection,
} from "./threadReadPositionProjection";
import { registerProviderCloudSessionEvents } from "../cloud/providerCloudSessionStore";
import {
  CONTEXT_COMPACTION_EVENT_NAMES,
  ContextCapacityReservationUpdated,
  ContextCompactionCompleted,
  ContextCompactionFailed,
  ContextCompactionRequested,
  ContextManifestCreated,
  ContextOverridesUpdated,
  ContextPlanCreated,
  ContextSummaryCreated,
  ContextUsageReconciled,
  FolderlessAttachmentUpdated,
  FolderlessAttemptResponseAppended,
  FolderlessAttemptToolStepChanged,
  FolderlessAttemptUpdated,
  FolderlessCitationRecorded,
  FolderlessThreadDeleted,
  FolderlessThreadDeletionRequested,
  FolderlessSettingsUpdated,
  ThreadCreated,
  ThreadUpdated,
  FolderThreadCreated,
  FolderThreadUpdated,
  PersistedCheckoutThreadCreated,
  PersistedCheckoutThreadUpdated,
  FolderlessThreadRewound,
  FolderlessTurnCreated,
  FolderlessTurnLoopNoticed,
  FolderlessTurnLoopStopped,
  FolderlessTurnStallNoticed,
  FolderlessTurnRouteDecided,
  CodeProjectAccessChanged,
  CodeProjectGithubProfileChanged,
  CheckoutProjectNewThreadWorkspaceChanged,
  CodeProjectPermissionModeChanged,
  CodeProjectAutoReviewerChanged,
  CodeProjectAgentDefaultBranchPushChanged,
  CodeProjectAgentOwnBranchReplaceChanged,
  CodeProjectIssueUpdatesChanged,
  CodeProjectAgentMergeChanged,
  CodeProjectDelegatedCodeChanged,
  CodeProjectOwnToolchainChanged,
  CodeProjectAgentPullRequestCommentsChanged,
  CodeProjectPullRequestBackgroundRefreshChanged,
  CODE_PROJECT_PULL_REQUEST_ACTION_RECORDED,
  CODE_PROJECT_PULL_REQUEST_MERGE_RECORDED,
  CODE_PROJECT_PULL_REQUEST_STACK_REBASE_RECORDED,
  CodeProjectPullRequestActionRecorded,
  CodeProjectPullRequestMergeRecorded,
  CodeProjectPullRequestStackRebaseRecorded,
  CODE_PROJECT_PULL_REQUEST_MERGE_WHEN_READY_RECORDED,
  CodeProjectPullRequestMergeWhenReadyRecorded,
  CODE_PROJECT_PULL_REQUEST_AUTO_FIX_RECORDED,
  CodeProjectPullRequestAutoFixRecorded,
  CODE_PROJECT_PULL_REQUEST_WATCH_RECORDED,
  CodeProjectPullRequestWatchRecorded,
  CODE_PULL_REQUEST_LINK_CREATED,
  CodePullRequestLinkCreated,
  CODE_PULL_REQUEST_LINK_THREAD_ATTACHED,
  CheckoutPullRequestLinkThreadAttached,
  CODE_PULL_REQUEST_LINK_FORGE_IDS_BACKFILLED,
  CodePullRequestLinkForgeIdsBackfilled,
  CODE_PULL_REQUEST_LINK_DISPLAY_UPDATED,
  CodePullRequestLinkDisplayUpdated,
  CODE_PULL_REQUEST_LINK_MERGED_INTO,
  CodePullRequestLinkMergedInto,
  CODE_PULL_REQUEST_LINK_CREATED_V2,
  CodePullRequestLinkCreatedV2,
  CODE_PULL_REQUEST_LINK_DISPLAY_UPDATED_V2,
  CodePullRequestLinkDisplayUpdatedV2,
  CODE_PROJECT_PULL_REQUEST_MERGE_RECORDED_V2,
  CodeProjectPullRequestMergeRecordedV2,
  CODE_PROJECT_PULL_REQUEST_ACTION_RECORDED_V2,
  CodeProjectPullRequestActionRecordedV2,
  CODE_PROJECT_PULL_REQUEST_STACK_REBASE_RECORDED_V2,
  CodeProjectPullRequestStackRebaseRecordedV2,
  CODE_PROJECT_PULL_REQUEST_MERGE_WHEN_READY_RECORDED_V2,
  CodeProjectPullRequestMergeWhenReadyRecordedV2,
  CODE_PROJECT_PULL_REQUEST_AUTO_FIX_RECORDED_V2,
  CodeProjectPullRequestAutoFixRecordedV2,
  CODE_PROJECT_PULL_REQUEST_WATCH_RECORDED_V2,
  CodeProjectPullRequestWatchRecordedV2,
  WorkProjectStatusFileChanged,
  ProjectAgentMemoryWritesChanged,
  ProjectAccessLimitChanged,
  ProjectCrossProjectThreadReadsChanged,
  ProjectImageGenerationChoiceChanged,
  ProjectBrandKitChanged,
  ProjectDesignSystemChanged,
  ProjectLinearTargetChanged,
  WorkProjectDeveloperToolsChanged,
  ScratchProjectPromoted,
  WorkProjectActionsChanged,
  WorkProjectPermissionModeChanged,
  WorkProjectAutoReviewerChanged,
  GUARDRAIL_LEVEL_LOWERED,
  GUARDRAIL_ACCESS_RAISED,
  GUARDRAIL_LEVEL_CHANGED,
  GuardrailLevelLowered,
  GuardrailLevelChange,
  PROVIDER_TOOLING_APPLIED,
  ProviderToolingAppliedRecordSchema,
  PROVIDER_ACP_AGENT_INSTALL_SCRIPTS_RAN,
  ProviderAcpAgentInstallScriptsRan,
  CodeProjectActionsChanged,
  ProjectExtraFolderAdded,
  ProjectExtraFolderRemoved,
  CodeProjectDesktopRecipeChanged,
  WorkProjectDesktopRecipeChanged,
  CodeCheckoutObserved,
  CodeCheckoutRemoved,
  CHECKOUT_THREAD_MOVED_TO_WORKTREE,
  THREAD_LINKED_ISSUE_EVENT_NAMES,
  ThreadIssueLinked,
  ThreadIssueUnlinked,
  TRACKER_ISSUE_WRITE_RECORDED,
  TrackerIssueWriteRecorded,
  ISSUE_ACTION_EVENT_NAMES,
  IssueActionSettled,
  IssueActionStarted,
  ThreadMovedToWorktree,
  CodeFileReferenceUpdated,
  CheckoutRuntimeWorkUpdated,
  CodeReviewFindingUpdated,
  CodePlannerDesignationUpdated,
  CodePlannerProposalUpdated,
  CheckoutThreadFollowUpUpdated,
  PersistedCheckoutThreadFollowUpUpdated,
  CheckoutSettingsUpdated,
  CodeCheckWaitRecorded,
  CheckoutProjectConversationBound,
  ThreadRepositoriesSelected,
  WorkArtifactMutationFrame,
  FolderThreadCompletionConfirmed,
  FolderSettingsUpdated,
  WORK_COORDINATOR_EVENT_NAMES,
  WorkCoordinatorDesignationUpdated,
  WorkCoordinatorProposalUpdated,
  FolderTurnAccepted,
  FolderTurnLoopNoticed,
  FolderTurnLoopStopped,
  FolderTurnStallNoticed,
  FolderTurnUpdated,
  FolderThreadRewound,
  WorkPromotionFrame,
  WorkResearchFrame,
  WorkRequestFrame,
  WorkflowFrame,
  UsageResumeCancelled,
  UsageResumeScheduled,
  UsageResumeSettled,
  USAGE_RESUME_CANCELLED,
  USAGE_RESUME_SCHEDULED,
  USAGE_RESUME_SETTLED,
  EnvironmentPresentationReplaced,
  MemoryEntryCreated,
  MemoryEntryRetracted,
  MemoryEntrySuperseded,
  MemoryEntryTransferred,
  NAVIGATOR_ASSISTANT_EVENT_NAMES,
  NavigatorAssistantThreadBound,
  OllamaHistoryRecorded,
  ClaudeResumeIdentityRecorded,
  NATIVE_SESSION_HISTORY_IMPORTED_EVENT,
  NativeSessionHistoryImported,
  ProjectBindingRelinked,
  ProjectCreated,
  ProjectLifecycleChanged,
  ProjectOrderChanged,
  ProjectProviderPolicyChanged,
  ProjectNativeProvidersChanged,
  ProjectHooksChanged,
  ProjectHookRun,
  PROJECT_HOOK_RUN_RECORDED,
  ProjectColorChanged,
  ProjectRenamed,
  ProviderDefaultsUpdated,
  ProviderCatalogUpdated,
  ProviderInstanceBinaryChanged,
  ProviderInstanceConfigurationChanged,
  ProviderInstanceDriverQuarantined,
  ProviderInstanceDriverRebound,
  ProviderInstanceCreated,
  ProviderInstanceDataTagsChanged,
  ProviderInstanceNativeSetupChanged,
  ProviderInstanceOwnMemoryChanged,
  ProviderInstanceEnabledChanged,
  ProviderInstanceRemoved,
  ProviderInstanceRenamed,
  ShellSettingsReplaced,
  THREAD_GOAL_EVENT_NAMES,
  THREAD_PLAN_EVENT_NAMES,
  ZEN_FOCUS_ZONE_EVENT_NAMES,
  ThreadFollowUpUpdated,
  ThemeSettingsUpdated,
  ThreadGoalUpdated,
  ThreadPlanUpdated,
  ZenFocusZoneRecorded,
  ThreadWorkUpdated,
  ValidationEvidenceRecorded,
  ValidationPlanCreated,
  ValidationReportCompleted,
  ZenSpaceSnapshotRecorded,
  ZenSpaceSnapshotRecordedV1,
  ZenWidgetMutationRecorded,
  AgentProfileCreated,
  AgentProfileUpdated,
  AgentProfileRemoved,
  AgentRunPolicySettings,
  AgentRunRequested,
  AgentRunResultAcknowledged,
  AgentRunResultDeliverySettled,
  AgentResultSteered,
  HelperQuestionSteered,
  ThreadMessageSteered,
  AgentRunStatusChanged,
  AutomationNotificationDeliveryRecorded,
  AutomationNotificationPreferences,
  CanvasActionReceiptRecorded,
  CanvasCreated,
  CanvasRefreshReceiptRecorded,
  CanvasVersionAppended,
  DiagnosticsExportReceiptRecorded,
  SUPPORT_BUNDLE_EXPORTED_EVENT,
  SupportBundleExported,
  DiagnosticsFailureIncidentRecorded,
  DiagnosticsFailureIncidentRecordedV1,
  ExtensionLifecycleEvent,
  CONNECTOR_ACCESS_CHANGED,
  ConnectorAccessChanged,
  EXTENSION_TOOL_GRANT_EVENT_NAMES,
  ExtensionToolGrantRecorded,
  ExtensionToolGrantRevoked,
  EXTENSION_PROJECT_PIN_EVENT_NAMES,
  ExtensionProjectOfferChanged,
  ExtensionProjectPinChanged,
  EXTENSION_NEW_THREAD_OFFER_EVENT_NAMES,
  ExtensionNewThreadOfferChanged,
  BUNDLED_PLUGIN_SWITCH_EVENT_NAMES,
  BundledPluginSwitched,
  ProductFeedbackCaptured,
  ProductFeedbackDelivered,
  ProductFeedbackUpdated,
  WORKTREE_PREPARATION_UPDATED,
  WorktreePreparationUpdated,
  PROJECT_TERMINAL_EVENT_NAMES,
  ProjectTerminalEnded,
  ProjectTerminalStarted,
  ProductFeedbackDiscarded,
  HUB_MEMBERSHIP_CHANGED,
  COMPUTER_LINK_CHANGED,
  ComputerLinkChanged,
  COMPUTER_LINK_USED,
  COMPUTER_ROUTES_ORDERED,
  ComputerRoutesOrdered,
  ComputerLinkUsed,
  HUB_THREADS_READ,
  HUB_THREAD_ACTION,
  HUB_THREAD_ACTIONS_GRANT_CHANGED,
  HubThreadActionPayload,
  HubThreadActionsGrantChangedPayload,
  THREAD_MEMBER_ACTION_SENT,
  ThreadMemberActionSentPayload,
  HubMembershipChangedPayload,
  PersistedHubMembershipChangedPayload,
  HubThreadsReadPayload,
  HOST_PUSH_SENDER_EVENT_NAMES,
  HostPushSenderChangedV1,
  REMOTE_PUSH_DELIVERY_EVENT_NAMES,
  REMOTE_PUSH_DEVICE_JOINED_DELIVERY_EVENT_NAMES,
  REMOTE_PUSH_REGISTRATION_EVENT_NAMES,
  REMOTE_PORT_FORWARD_CLOSED,
  REMOTE_PORT_FORWARD_OPENED,
  REMOTE_PORT_FORWARD_OPENED_V2,
  REMOTE_SERVER_GRANT_CLOSED,
  REMOTE_SERVER_GRANT_OPENED,
  RemotePushDeliveryRecordedV1,
  RemotePushDeviceJoinedDeliveryRecordedV1,
  RemotePushTestDeliveryRecordedV1,
  REMOTE_PUSH_TEST_DELIVERY_EVENT_NAMES,
  RemotePushSummaryDeliveryRecordedV1,
  REMOTE_PUSH_SUMMARY_DELIVERY_EVENT_NAMES,
  RemotePushRegistrationClearedV1,
  RemotePushRegistrationRecordedV1,
  RemotePortForwardClosedPayload,
  RemotePortForwardOpenedPayload,
  RemotePortForwardOpenedPayloadV2,
  RemoteServerGrantClosedPayload,
  RemoteServerGrantOpenedPayload,
  BROWSER_EXTENSION_EVENT_NAMES,
  BROWSER_PROFILE_EVENT_NAMES,
  BrowserExtensionDisabled,
  BrowserExtensionEnabled,
  BrowserExtensionInstalled,
  BrowserExtensionRemoved,
  BrowserExtensionUpdated,
  BrowserCookiesImported,
  BrowserProfileCleared,
  TERMINAL_BROWSER_GRANT_EVENT_NAMES,
  TerminalBrowserGrantIssued,
  TerminalBrowserGrantRevoked,
  ThreadCheckpointForgotten,
  ThreadCheckpointMarked,
  ThreadCheckpointRestored,
  GithubCloneRequested,
  GithubCloneTransitioned,
  IMAGE_JOB_QUEUED,
  IMAGE_JOB_STATUS_CHANGED,
  ImageJobQueued,
  ImageJobStatusChanged,
  BROWSER_CAPTURE_KEPT,
  BROWSER_PAGE_CLOSED,
  BROWSER_PAGE_OPENED,
  BrowserPageClosed,
  BrowserPageOpened,
  BROWSER_STEP_RECORDED,
  BrowserCaptureKept,
  BROWSER_DOWNLOAD_EVENT_NAMES,
  BrowserDownloadRefused,
  BrowserDownloadSaved,
  BrowserDownloadSelectedSaved,
  BROWSER_FLOW_EVENT_NAMES,
  BrowserFlowDeleted,
  BrowserFlowSaved,
  BrowserStep,
  HOST_MEMORY_LIMITS_EVENT_NAME,
  HostMemoryLimitsChanged,
  HOST_UPDATE_REQUESTED_EVENT_NAME,
  HOST_UPDATE_STEP_EVENT_NAME,
  HostUpdateRequested,
  HostUpdateStepRecorded,
  WEB_SEARCH_SETTINGS_EVENT_NAME,
  WebSearchSettingsChanged,
  WEB_SEARCH_CALL_ROUTED_EVENT_NAME,
  WebSearchCallRouted,
  THREAD_RETENTION_EVENT_NAMES,
  ThreadRetentionThreadPurged,
  ThreadRetentionWindowSet,
  ContentClearedPayload,
  ConnectorHistoryRetainedPayload,
  ContentIngestedPayload,
  THREAD_EXTERNAL_CONTENT_EVENT_NAMES,
  THREAD_STANDING_ANSWER_RECORDED,
  ThreadStandingAnswerRecorded,
  SIBLING_THREAD_EVENT_NAMES,
  SiblingThreadObserved,
  SiblingThreadObservedRemote,
  SPEND_CEILING_EVENT_NAMES,
  SpendCeilingSet,
  SpendCeilingRaised,
  SpendCeilingCleared,
  SpendCeilingOverrunRecorded,
  SpendTurnRecorded,
  AGENT_MESSAGE_EVENT_NAMES,
  AgentMessageSent,
  AgentMessageDelivered,
  AgentMessageRefused,
  AgentMessageExpired,
  AgentMessageAcknowledged,
  ThreadEgressDecisionsRecordedPayload,
  ThreadEgressLaunchStartedPayload,
  ThreadEgressLaunchSummarizedPayload,
  SHIELD_TAG_EVENT_NAMES,
  ShieldTagRecordedPayload,
  SHIELD_FORGE_CHANGE_EVENT_NAMES,
  ShieldForgeChangeObservedPayload,
  ShieldForgeChangeObservedPayloadV2,
} from "@octant/contracts";
import { CodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import {
  VIDEO_JOB_PROVIDER_COPY_CHANGED,
  VIDEO_JOB_QUEUED,
  VIDEO_JOB_STATUS_CHANGED,
  VideoJobProviderCopyChanged,
  VideoJobQueued,
  VideoJobStatusChanged,
} from "@octant/contracts/video-generation";
import {
  MemberInstallRequestedPayload,
  MemberInstallStepRecordedPayload,
  MemberRemovalRequestedPayload,
  MemberRemovalStepRecordedPayload,
  MemberUpdateRequestedPayload,
  MemberUpdateRequestedPayloadV1,
  MemberUpdateStepRecordedPayload,
  SHIELD_REMOTE_COMMAND_EVENT_NAMES,
  SHIELD_SERVERS_EVENT_NAMES,
  ShieldRemoteCommandRanPayload,
  ShieldProjectServersClearedPayload,
  ShieldProjectServersSetPayload,
  ShieldServerRemovedPayload,
  ShieldServerSetPayload,
  ShieldSshDiscoveryChangedPayload,
} from "@octant/contracts/shield-servers";
import {
  SERVER_ATTACHMENT_CLEANUP_EVENT_NAMES,
  SERVER_PROJECTS_EVENT_NAMES,
  SERVER_PROJECTS_EVENT_NAMES_V2,
  SERVER_PROJECTS_PORT_FORWARD_CLOSED,
  SERVER_PROJECTS_PORT_FORWARD_OPENED,
  SERVER_PROJECTS_PREVIEW_OUTCOME_V1,
  ServerAttachmentCleanupPendingPayload,
  ServerAttachmentCleanupSettledPayload,
  ServerPortForwardClosedPayload,
  ServerPortForwardOpenedPayload,
  ServerPreviewOutcomePayloadV1,
  ServerPreviewOutcomePayloadV2,
  ServerProjectActionsReplacedPayload,
  ServerProjectActionsReplacedPayloadV2,
  ServerProjectBoundPayload,
  ServerProjectBoundPayloadV2,
  ServerProjectRemovedPayload,
  ServerProjectRemovedPayloadV2,
  ServerProjectRenamedPayload,
  ServerProjectRenamedPayloadV2,
  ServerWorkDeveloperToolsChangedPayload,
  ServerWorkDeveloperToolsChangedPayloadV2,
} from "@octant/contracts/server-projects";
import {
  CLOUD_MACHINES_EVENT_NAMES,
  CLOUD_MACHINES_EVENT_NAMES_V2,
  CloudMachineCreatedPayload,
  CloudMachineCreationEndedPayload,
  CloudMachineCreationRequestedPayload,
  CloudMachineCreationRequestedPayloadV2,
  CloudMachineDestroyedPayload,
  CloudMachineDestroyedPayloadV2,
  CloudMachineProjectBoundPayload,
  CloudMachineProjectBoundPayloadV2,
  CloudMachineStateChangedPayload,
  CloudMachineStateChangedPayloadV2,
} from "@octant/contracts/cloud-machines";
import {
  RUNTIME_NETWORK_EVENT_NAMES,
  RuntimeNetworkDecisionsRecordedPayload,
  RuntimeNetworkLaunchStartedPayload,
  RuntimeNetworkLaunchSummarizedPayload,
  RuntimeNetworkReviewerAllowedPayload,
  SAFE_NETWORKS_EVENT_NAMES,
  SafeNetworksLimitsSetPayload,
  SafeNetworksPlacesSetPayload,
  SafeNetworksProjectOverrideClearedPayload,
} from "@octant/contracts/safe-networks";
import {
  CODE_LANGUAGE_SERVER_EVENT_NAMES,
  CodeLanguageServerApprovalGranted,
} from "@octant/contracts/code-language";
import {
  CODE_DEBUG_EVENT_NAMES,
  CodeDebugConfigurationApproved,
  CodeDebugSessionEnded,
  CodeDebugSessionStarted,
} from "@octant/contracts/code-debug";
import { HostOAuthJournalRecord } from "@octant/contracts/host-oauth";
import { ProviderKeyJournalRecord } from "@octant/contracts/provider-key-journal";
import { SecretStoreJournalRecord } from "@octant/contracts/secret-stores";
import {
  THREAD_SECRET_EVENT_NAME,
  THREAD_SECRET_MEMORY_EVENT_NAME,
  ThreadSecretJournalRecord,
  ThreadSecretMemoryRecord,
} from "@octant/contracts/thread-secrets";
import {
  REMOTE_ACCESS_EVENT_NAMES,
  DeviceAccessLevelChangedV1,
  RemoteAccessPauseChangedV1,
  DeviceKeyRotatedV1,
  DeviceRegisteredV1,
  DeviceRevokedV1,
  DeviceCredentialExpiredV1,
  DeviceRegistrationDeadlineChangedV1,
  HostKeyRotatedV1,
  RemoteCommandReceiptRecordedV1,
  RemoteSessionInvalidatedV1,
  HostIdentityInitializedV1,
  SecurityAuditRecordedV1,
  DeviceAlertChangedV1,
} from "@octant/contracts/remote-access";
import { Schema } from "effect";
import { AggregateHeadsProjection } from "./aggregateHeadsProjection";
import { AgentProfileProjection } from "./agentProfileProjection";
import { FolderlessThreadProjection } from "./folderlessThreadProjection";
import { CheckoutThreadProjection } from "./checkoutThreadProjection";
import { CheckoutTranscriptSearchProjection } from "./checkoutTranscriptSearchProjection";
import { ThreadSearchProjection } from "./threadSearchProjection";
import { ContextProjection } from "./contextProjection";
import { EventRegistry } from "./eventRegistry";
import { ProjectionRegistry } from "./projection";
import { ProjectProjection } from "./projectProjection";
import { ProviderProjection } from "../providers/providerProjection";
import {
  PersistedEnvironmentPresentationReplaced,
  PersistedShellSettingsReplaced,
  PersistedWorkspaceLayoutReplaced,
} from "./shellPersistenceSchema";
import { ShellProjection } from "./shellProjection";
import {
  RETIRED_EVENT_NAMES,
  RETIRED_EXTRA_EVENT_VERSIONS,
  RetiredEventPayload,
} from "./retiredEvents";
import { ZenProjection } from "./zenProjection";
import { CodeUsageProjection, UsageProjection } from "./usageProjection";
import { ValidationEvidenceProjection } from "../validation/validationEvidenceProjection";
import { ThemeProjection } from "./themeProjection";
import { ExtensionProjection, EXTENSION_LIFECYCLE_EVENT } from "./extensionProjection";
import { ExtensionToolGrantProjection } from "./extensionToolGrantProjection";
import { ExtensionProjectPinProjection } from "./extensionProjectPinProjection";
import { ExtensionNewThreadOfferProjection } from "./extensionNewThreadOfferProjection";
import { BundledPluginSwitchProjection } from "./bundledPluginSwitchProjection";
import { ThreadNativeSetupProjection } from "./threadNativeSetupProjection";
import {
  THREAD_NATIVE_SETUP_EVENT_NAMES,
  ThreadNativeSetupChanged,
} from "@octant/contracts/thread-native-setup";
import { RemoteAccessProjection } from "./remoteAccessProjection";
import {
  PRODUCT_FEEDBACK_CAPTURED,
  PRODUCT_FEEDBACK_DELIVERED,
  PRODUCT_FEEDBACK_UPDATED,
  PRODUCT_FEEDBACK_DISCARDED,
  ProductFeedbackProjection,
} from "./productFeedbackProjection";
import { BrowserPageProjection } from "./browserPageProjection";
import { ProjectTerminalProjection } from "./projectTerminalProjection";
import { RemoteServerGrantProjection } from "./remoteServerGrantProjection";
import { PushDeliveryRecentProjection } from "./pushDeliveryRecentProjection";
import { AgentAccessProjection } from "./agentAccessProjection";
import {
  AGENT_ACCESS_EVENT_NAMES,
  AGENT_MUTATION_RECEIPT_EVENT_NAMES,
  AgentDirectKeyRotatedV1,
  AgentGrantChangedV1,
  AgentGrantCreatedV1,
  AgentGrantRevokedV1,
  AgentKeyEnrolledV1,
  AgentKeyRemovedV1,
  AgentMutationClaimedV1,
  AgentMutationSettledV1,
  AgentOAuthConnectedV1,
  AgentOAuthDisconnectedV1,
  AgentThreadStartedV1,
  AgentTurnSentV1,
} from "@octant/contracts/agent-access";
import { HostMemoryLimitsProjection } from "./hostMemoryLimitsProjection";
import { WebSearchSettingsProjection } from "./webSearchSettingsProjection";
import { ThreadRetentionProjection } from "./threadRetentionProjection";
import { SpendCeilingProjection } from "./spendCeilingProjection";
import { UsageResumeProjection } from "./usageResumeProjection";
import { ExternalContentTaintProjection } from "../context/externalContentTaintProjection";
import {
  THREAD_CHECKPOINT_FORGOTTEN,
  THREAD_CHECKPOINT_MARKED,
  THREAD_CHECKPOINT_RESTORED,
  ThreadCheckpointProjection,
} from "./threadCheckpointProjection";
import {
  DiagnosticsExportProjection,
  DIAGNOSTICS_EXPORT_RECEIPT_RECORDED,
  DIAGNOSTICS_FAILURE_INCIDENT_RECORDED,
  DIAGNOSTICS_FAILURE_INCIDENT_RECORDED_V1,
} from "./diagnosticsExportProjection";
import { AgentRunProjection } from "../agentRun/agentRunProjection";
import { ActivityHistoryProjection } from "./activityHistoryProjection";
import { AGENT_RESULT_STEERED } from "../agentRun/agentResultSteeredRecord";
import { HELPER_QUESTION_STEERED } from "../agentRun/helperQuestionSteeredRecord";
import { THREAD_MESSAGE_STEERED } from "../messageQueue/threadMessageSteeredRecord";
import {
  AGENT_RUN_REQUESTED,
  AGENT_RUN_RESULT_ACKNOWLEDGED,
  AGENT_RUN_RESULT_DELIVERY_SETTLED,
  AGENT_RUN_STATUS_CHANGED,
} from "../agentRun/agentRunEventStore";
import { registerAutomationEvents } from "../automation/automationEventStore";
import { AutomationProjection } from "../automation/automationProjection";
import { AGENT_RUN_SETTINGS_UPDATED } from "../agentRun/agentRunSettingsStore";
import { CanvasProjection } from "../canvas/canvasProjection";
import {
  CANVAS_ACTION_RECEIPT_RECORDED,
  CANVAS_CREATED,
  CANVAS_REFRESH_RECEIPT_RECORDED,
  CANVAS_VERSION_APPENDED,
} from "../canvas/canvasEventStore";
import { registerArtifactDeliveryEvents } from "../canvas/artifactDeliveryJournal";
import { registerArtifactMirrorEvents } from "../canvas/artifactMirrorEventStore";
import { registerGoalLoopEvents } from "../goal/goalLoopEventStore";
import { registerCoordinatorScopeOriginEvents } from "../coordinator/coordinatorScopeOrigins";
import { registerCoordinatorWakeEvents } from "../coordinator/coordinatorWakeJournal";
import { registerCoordinatorStagedStartEvents } from "../coordinator/coordinatorStagedJournal";
import { registerCoordinatorEscalationEvents } from "../coordinator/coordinatorEscalationJournal";
import {
  CLOUD_DOCUMENT_CONNECTIONS_UPDATED,
  CloudDocumentConnectionsUpdated,
} from "../documents/cloudDocumentConnections";
import {
  ProfileRecord as StorageProfileRecord,
  LinkRecord as StorageLinkRecord,
  HistoryPolicy as StorageHistoryPolicy,
  HistoryEvent as StorageHistoryEvent,
} from "../storage/storageJournal";
import {
  CLOUD_DOCUMENT_OPERATION_RECORDED,
  CloudDocumentOperationRecord,
} from "../documents/cloudDocumentJournal";
import { registerFollowUpSuggestionEvents } from "../followUps/threadFollowUpSuggestionStore";
import { registerTerminalSessionEvents } from "../terminalSessions/terminalSessionImports";
import { registerComputerLinkEvents } from "../environment/computerLinkJournal";
import { registerNativeHarnessEvents } from "../harness/nativeHarnessEvents";
import { registerTurnMetricsEvents } from "../metrics/turnMetricsStore";
import { registerToolEffectEvents } from "../toolEffects/toolEffectLedger";
import { registerSideTaskEvents } from "../sideTasks/sideTaskStore";
import { registerSideTaskReportEvents } from "../sideTasks/sideTaskReportStore";
import { registerFinishedReceiptEvents } from "../finishedReceipts/finishedReceiptStore";
import { registerThreadNoteEvents } from "../threadNotes/threadNotes";
import { registerShipEvents } from "../ship/shipEventStore";
import { registerCanvasChoiceAnswerEvents } from "../canvas/canvasChoiceAnswerService";
import { registerCanvasCommentEvents } from "../canvas/canvasCommentService";
import { registerCanvasSuggestionEvents } from "../canvas/canvasSuggestionStore";
import { registerCanvasTagEvents } from "../canvas/canvasTagService";
import { registerCanvasShareEvents } from "../canvas/canvasShareEventStore";
import { registerCanvasExportEvents } from "../canvas/canvasExportEventStore";
import { registerCanvasLibraryEvents } from "../canvas/canvasLibraryService";
import { registerCanvasPublicShareEvents } from "../canvas/canvasPublicShareService";
import { registerPersonMemoryEvents } from "../personMemory/personMemoryStore";
import { registerSandboxRestrictionsEvents } from "../sandboxRestrictionsService";
import { registerSavedNoteEvents } from "../todos/savedNoteStore";
import { registerTodoEvents } from "../todos/todoStore";
import { registerOctantInstructionsEvents } from "../octantInstructions/octantInstructionsStore";
import { registerReviewFlowsEvents } from "../reviewFlows/reviewFlowsStore";
import { registerProtectedFilesEvents } from "../protectedFilesService";
import { registerMcpPlanReadOnlyEvents } from "../providers/mcpPlanReadOnlyService";
import {
  PLAYBOOK_EVENT_NAMES,
  PlaybookDeleted,
  PlaybookLimitsSet,
  PlaybookRunSettled,
  PlaybookRunStarted,
  PlaybookRunStepChanged,
  PlaybookSaved,
} from "@octant/contracts/playbook";
import { registerBlockedToolsEvents } from "../providers/blockedToolsService";
import { registerCanvasExportFolderEvents } from "../canvas/canvasExportFolderEventStore";
import { registerCanvasNetworkAccessEvents } from "../canvas/canvasNetworkAccessService";
import { registerCanvasOutsideContentEvents } from "../canvas/canvasOutsideContentMark";
import { registerCanvasVersionImagesEvents } from "../canvas/canvasVersionImages";
import type { HostIdentityMigrationRegistry } from "./hostIdentityMigration";
import { createRuntimeHostIdentityMigrationRegistry } from "./hostIdentityTransforms";
import {
  GITHUB_CLONE_REQUESTED,
  GITHUB_CLONE_TRANSITIONED,
  GithubCloneProjection,
} from "./githubCloneProjection";
import { ImageJobProjection } from "../image/imageJobProjection";
import { VideoJobProjection } from "../video/videoJobProjection";
import { registerBotIdentityEvents } from "../bots/botFoundation";
import { registerBotAssignmentEvents } from "../bots/botAssignmentStore";
import { registerScriptedWorkflowEvents } from "../scriptedWorkflows/scriptedWorkflowEventStore";
import { ScriptedWorkflowProjection } from "../scriptedWorkflows/scriptedWorkflowProjection";
import { registerPullRequestReviewEvents } from "../pullRequestReviewers/pullRequestReviewService";
import { registerPullRequestGuideEvents } from "../pullRequestGuides/pullRequestGuideService";
import {
  DesktopLeaseProjection,
  registerDesktopLeaseEvents,
} from "../computerUse/desktopLeaseProjection";
import {
  registerReplicaMembershipEvents,
  ReplicaMembershipProjection,
} from "../replica/replicaMembershipProjection";
import { ReplicaArtifactProjection } from "../replica/replicaArtifactProjection";
import { registerReplicaStoreSettingsEvents } from "../replica/replicaStoreSettingsEvents";

const fixtureRecordedPayload = Schema.Struct({
  value: Schema.String,
  threadId: Schema.optional(Schema.String),
});

export interface Phase1RuntimeRegistries {
  readonly events: EventRegistry;
  readonly projections: ProjectionRegistry;
  readonly agentRunProjection: AgentRunProjection;
  readonly canvasProjection: CanvasProjection;
  readonly automationProjection: AutomationProjection;
  readonly githubCloneProjection: GithubCloneProjection;
  readonly imageJobProjection: ImageJobProjection;
  readonly videoJobProjection: VideoJobProjection;
  readonly scriptedWorkflowProjection: ScriptedWorkflowProjection;
  readonly desktopLeaseProjection: DesktopLeaseProjection;
  readonly replicaMembershipProjection: ReplicaMembershipProjection;
  readonly replicaArtifactProjection: ReplicaArtifactProjection;
  readonly hostIdentityMigrations: HostIdentityMigrationRegistry;
}

export function createPhase1RuntimeRegistries(): Phase1RuntimeRegistries {
  const events = new EventRegistry()
    .register("fixture.recorded", 1, fixtureRecordedPayload)
    .register("shell.settings-replaced", 1, ShellSettingsReplaced, {
      persistedSchema: PersistedShellSettingsReplaced,
    })
    .register("workspace.layout-replaced", 1, PersistedWorkspaceLayoutReplaced)
    .register("shell.environment-presentation-replaced", 1, EnvironmentPresentationReplaced, {
      persistedSchema: PersistedEnvironmentPresentationReplaced,
    })
    .register("project.created@1", 1, ProjectCreated)
    .register("project.renamed@1", 1, ProjectRenamed)
    .register("project.color-changed@1", 1, ProjectColorChanged)
    .register("project.order-changed@1", 1, ProjectOrderChanged)
    .register("project.lifecycle-changed@1", 1, ProjectLifecycleChanged)
    .register("project.binding-relinked@1", 1, ProjectBindingRelinked)
    .register("project.code-access-changed@1", 1, CodeProjectAccessChanged)
    .register("project.code-permission-mode-changed@1", 1, CodeProjectPermissionModeChanged)
    .register("project.code-auto-reviewer-changed@1", 1, CodeProjectAutoReviewerChanged)
    .register(
      "project.code-new-thread-workspace-changed@1",
      1,
      CheckoutProjectNewThreadWorkspaceChanged,
    )
    .register(
      "project.code-pull-request-background-refresh-changed@1",
      1,
      CodeProjectPullRequestBackgroundRefreshChanged,
    )
    .register("project.code-agent-merge-changed@1", 1, CodeProjectAgentMergeChanged)
    .register("project.code-delegated-code-changed@1", 1, CodeProjectDelegatedCodeChanged)
    .register("project.code-own-toolchain-changed@1", 1, CodeProjectOwnToolchainChanged)
    .register(
      "project.code-agent-pull-request-comments-changed@1",
      1,
      CodeProjectAgentPullRequestCommentsChanged,
    )
    .register(
      "project.code-agent-default-branch-push-changed@1",
      1,
      CodeProjectAgentDefaultBranchPushChanged,
    )
    .register(
      "project.code-agent-own-branch-replace-changed@1",
      1,
      CodeProjectAgentOwnBranchReplaceChanged,
    )
    .register("project.code-issue-updates-changed@1", 1, CodeProjectIssueUpdatesChanged)
    .register(CODE_PROJECT_PULL_REQUEST_MERGE_RECORDED, 1, CodeProjectPullRequestMergeRecorded)
    .register(
      CODE_PROJECT_PULL_REQUEST_STACK_REBASE_RECORDED,
      1,
      CodeProjectPullRequestStackRebaseRecorded,
    )
    .register(GUARDRAIL_LEVEL_LOWERED, 1, GuardrailLevelLowered)
    .register(GUARDRAIL_ACCESS_RAISED, 1, GuardrailLevelChange)
    .register(GUARDRAIL_LEVEL_CHANGED, 1, GuardrailLevelChange)
    .register(CHANGE_NOTICE_DISMISSED, 1, ChangeNoticeDismissed)
    .register(PROVIDER_TOOLING_APPLIED, 1, ProviderToolingAppliedRecordSchema)
    .register(CODE_PROJECT_PULL_REQUEST_ACTION_RECORDED, 1, CodeProjectPullRequestActionRecorded)
    .register(
      CODE_PROJECT_PULL_REQUEST_MERGE_WHEN_READY_RECORDED,
      1,
      CodeProjectPullRequestMergeWhenReadyRecorded,
    )
    .register(CODE_PROJECT_PULL_REQUEST_AUTO_FIX_RECORDED, 1, CodeProjectPullRequestAutoFixRecorded)
    .register(CODE_PROJECT_PULL_REQUEST_WATCH_RECORDED, 1, CodeProjectPullRequestWatchRecorded)
    .register(CODE_PULL_REQUEST_LINK_CREATED, 1, CodePullRequestLinkCreated)
    .register(CODE_PULL_REQUEST_LINK_THREAD_ATTACHED, 1, CheckoutPullRequestLinkThreadAttached)
    .register(CODE_PULL_REQUEST_LINK_FORGE_IDS_BACKFILLED, 1, CodePullRequestLinkForgeIdsBackfilled)
    .register(CODE_PULL_REQUEST_LINK_DISPLAY_UPDATED, 1, CodePullRequestLinkDisplayUpdated)
    .register(CODE_PULL_REQUEST_LINK_MERGED_INTO, 1, CodePullRequestLinkMergedInto)
    // The `@2` identity events, for a repository `@1` cannot hold (such as a
    // nested GitLab path). Readers branch on the name; both stay registered.
    .register(CODE_PULL_REQUEST_LINK_CREATED_V2, 1, CodePullRequestLinkCreatedV2)
    .register(CODE_PULL_REQUEST_LINK_DISPLAY_UPDATED_V2, 1, CodePullRequestLinkDisplayUpdatedV2)
    .register(CODE_PROJECT_PULL_REQUEST_MERGE_RECORDED_V2, 1, CodeProjectPullRequestMergeRecordedV2)
    .register(
      CODE_PROJECT_PULL_REQUEST_ACTION_RECORDED_V2,
      1,
      CodeProjectPullRequestActionRecordedV2,
    )
    .register(
      CODE_PROJECT_PULL_REQUEST_STACK_REBASE_RECORDED_V2,
      1,
      CodeProjectPullRequestStackRebaseRecordedV2,
    )
    .register(
      CODE_PROJECT_PULL_REQUEST_MERGE_WHEN_READY_RECORDED_V2,
      1,
      CodeProjectPullRequestMergeWhenReadyRecordedV2,
    )
    .register(
      CODE_PROJECT_PULL_REQUEST_AUTO_FIX_RECORDED_V2,
      1,
      CodeProjectPullRequestAutoFixRecordedV2,
    )
    .register(CODE_PROJECT_PULL_REQUEST_WATCH_RECORDED_V2, 1, CodeProjectPullRequestWatchRecordedV2)
    .register("project.provider-policy-changed@1", 1, ProjectProviderPolicyChanged)
    .register("project.native-providers-changed@1", 1, ProjectNativeProvidersChanged)
    .register("project.hooks-changed@1", 1, ProjectHooksChanged)
    .register(PROJECT_HOOK_RUN_RECORDED, 1, ProjectHookRun)
    .register("project.work-status-file-changed@1", 1, WorkProjectStatusFileChanged)
    .register("project.work-developer-tools-changed@1", 1, WorkProjectDeveloperToolsChanged)
    .register("project.scratch-promoted@1", 1, ScratchProjectPromoted)
    .register("project.work-permission-mode-changed@1", 1, WorkProjectPermissionModeChanged)
    .register("project.work-auto-reviewer-changed@1", 1, WorkProjectAutoReviewerChanged)
    .register("project.work-actions-changed@1", 1, WorkProjectActionsChanged)
    .register("project.agent-memory-writes-changed@1", 1, ProjectAgentMemoryWritesChanged)
    .register(
      "project.cross-project-thread-reads-changed@1",
      1,
      ProjectCrossProjectThreadReadsChanged,
    )
    .register("project.access-limit-changed@1", 1, ProjectAccessLimitChanged)
    .register("project.image-generation-choice-changed@1", 1, ProjectImageGenerationChoiceChanged)
    .register("project.brand-kit-changed@1", 1, ProjectBrandKitChanged)
    .register("project.design-system-changed@1", 1, ProjectDesignSystemChanged)
    .register("project.code-github-profile-changed@1", 1, CodeProjectGithubProfileChanged)
    .register("project.linear-target-changed@1", 1, ProjectLinearTargetChanged)
    .register("project.code-actions-changed@1", 1, CodeProjectActionsChanged)
    .register("project.extra-folder-added@1", 1, ProjectExtraFolderAdded)
    .register("project.extra-folder-removed@1", 1, ProjectExtraFolderRemoved)
    .register("project.code-desktop-recipe-changed@1", 1, CodeProjectDesktopRecipeChanged)
    .register("project.work-desktop-recipe-changed@1", 1, WorkProjectDesktopRecipeChanged)
    .register("memory.entry-created@1", 1, MemoryEntryCreated)
    .register("memory.entry-superseded@1", 1, MemoryEntrySuperseded)
    .register("memory.entry-retracted@1", 1, MemoryEntryRetracted)
    .register("memory.entry-transferred@1", 1, MemoryEntryTransferred)
    .register("provider.instance-created@1", 1, ProviderInstanceCreated)
    .register("provider.instance-renamed@1", 1, ProviderInstanceRenamed)
    .register("provider.instance-binary-changed@1", 1, ProviderInstanceBinaryChanged)
    .register("provider.instance-configuration-changed@1", 1, ProviderInstanceConfigurationChanged)
    .register("provider.instance-driver-rebound@1", 1, ProviderInstanceDriverRebound)
    .register("provider.instance-driver-quarantined@1", 1, ProviderInstanceDriverQuarantined)
    .register("provider.instance-data-tags-changed@1", 1, ProviderInstanceDataTagsChanged)
    .register("provider.instance-enabled-changed@1", 1, ProviderInstanceEnabledChanged)
    .register("provider.instance-native-setup-changed@1", 1, ProviderInstanceNativeSetupChanged)
    .register("provider.instance-own-memory-changed@1", 1, ProviderInstanceOwnMemoryChanged)
    .register("provider.instance-removed@1", 1, ProviderInstanceRemoved)
    .register("provider.defaults-updated@1", 1, ProviderDefaultsUpdated)
    .register("provider.catalog-updated@1", 1, ProviderCatalogUpdated)
    .register(PROVIDER_ACP_AGENT_INSTALL_SCRIPTS_RAN, 1, ProviderAcpAgentInstallScriptsRan)
    .register("host-oauth.recorded@1", 1, HostOAuthJournalRecord)
    .register(CLOUD_DOCUMENT_OPERATION_RECORDED, 1, CloudDocumentOperationRecord)
    .register("storage.profile-changed", 1, StorageProfileRecord)
    .register("storage.link-changed", 1, StorageLinkRecord)
    .register("storage.history-policy-changed", 1, StorageHistoryPolicy)
    .register("storage.history-entry-changed", 1, StorageHistoryEvent)
    .register(CLOUD_DOCUMENT_CONNECTIONS_UPDATED, 1, CloudDocumentConnectionsUpdated)
    .register("provider-key.recorded@1", 1, ProviderKeyJournalRecord)
    .register("pending-question.deferred@1", 1, PendingQuestionDeferral)
    .register("decision.resolved@1", 1, DecisionResolved)
    .register("decision-review.recorded@1", 1, DecisionReviewRecorded)
    .register("secret-store.recorded@1", 1, SecretStoreJournalRecord)
    .register(THREAD_SECRET_EVENT_NAME, 1, ThreadSecretJournalRecord)
    .register(THREAD_SECRET_MEMORY_EVENT_NAME, 1, ThreadSecretMemoryRecord)
    .register("ollama.history-recorded@1", 1, OllamaHistoryRecorded)
    .register("claude.resume-identity-recorded@1", 1, ClaudeResumeIdentityRecorded)
    .register(NATIVE_SESSION_HISTORY_IMPORTED_EVENT, 1, NativeSessionHistoryImported)
    .register("context.manifest-created@1", 1, ContextManifestCreated)
    .register("context.overrides-updated@1", 1, ContextOverridesUpdated)
    .register("context.plan-created@1", 1, ContextPlanCreated)
    .register("context.summary-created@1", 1, ContextSummaryCreated)
    .register("context.usage-reconciled@1", 1, ContextUsageReconciled)
    .register(USAGE_RESUME_SCHEDULED, 1, UsageResumeScheduled)
    .register(USAGE_RESUME_CANCELLED, 1, UsageResumeCancelled)
    .register(USAGE_RESUME_SETTLED, 1, UsageResumeSettled)
    .register("context.capacity-reservation-updated@1", 1, ContextCapacityReservationUpdated)
    .register(CONTEXT_COMPACTION_EVENT_NAMES.requested, 1, ContextCompactionRequested)
    .register(CONTEXT_COMPACTION_EVENT_NAMES.completed, 1, ContextCompactionCompleted)
    .register(CONTEXT_COMPACTION_EVENT_NAMES.failed, 1, ContextCompactionFailed)
    .register("thread.personal-move@1", 1, PersonalMoveRecord, {
      persistedSchema: PersistedPersonalMoveRecord,
    })
    .register("thread.git-handover@1", 1, GitHandoverRecord)
    .register("thread.personal-history@1", 1, PersonalMoveHistory)
    .register("text.settings-updated@1", 1, FolderlessSettingsUpdated)
    // A folder writer can omit its default access. A checkout writer must
    // always confirm a delivery outcome. Only replay can supply the old one.
    .register("thread.created@1", 1, Schema.Union([ThreadCreated, FolderThreadCreated]), {
      persistedSchema: Schema.Union([
        ThreadCreated,
        FolderThreadCreated,
        PersistedCheckoutThreadCreated,
      ]),
    })
    .register("thread.updated@1", 1, Schema.Union([ThreadUpdated, FolderThreadUpdated]), {
      persistedSchema: Schema.Union([
        ThreadUpdated,
        FolderThreadUpdated,
        PersistedCheckoutThreadUpdated,
      ]),
    })
    .register("thread.transcript-rewound@1", 1, FolderlessThreadRewound)
    .register("thread.text.turn-created@1", 1, FolderlessTurnCreated)
    .register("thread.text.attempt-updated@1", 1, FolderlessAttemptUpdated)
    .register("thread.text.attempt-response-appended@1", 1, FolderlessAttemptResponseAppended)
    .register("thread.text.attempt-tool-step@1", 1, FolderlessAttemptToolStepChanged)
    .register("thread.text.turn-loop-noticed@1", 1, FolderlessTurnLoopNoticed)
    .register("thread.text.turn-loop-stopped@1", 1, FolderlessTurnLoopStopped)
    .register("thread.text.turn-stall-noticed@1", 1, FolderlessTurnStallNoticed)
    .register("thread.text.turn-route-decided@1", 1, FolderlessTurnRouteDecided)
    .register("thread.text.attachment-updated@1", 1, FolderlessAttachmentUpdated)
    .register("thread.text.citation-recorded@1", 1, FolderlessCitationRecorded)
    .register("thread.work-updated@1", 1, ThreadWorkUpdated)
    .register("thread.follow-up-updated@1", 1, ThreadFollowUpUpdated)
    .register(THREAD_GOAL_EVENT_NAMES.updated, 1, ThreadGoalUpdated)
    .register(ZEN_FOCUS_ZONE_EVENT_NAMES.updated, 1, ZenFocusZoneRecorded)
    .register(THREAD_PLAN_EVENT_NAMES.updated, 1, ThreadPlanUpdated)
    .register(PLAYBOOK_EVENT_NAMES.saved, 1, PlaybookSaved)
    .register(PLAYBOOK_EVENT_NAMES.deleted, 1, PlaybookDeleted)
    .register(PLAYBOOK_EVENT_NAMES.runStarted, 1, PlaybookRunStarted)
    .register(PLAYBOOK_EVENT_NAMES.runStepChanged, 1, PlaybookRunStepChanged)
    .register(PLAYBOOK_EVENT_NAMES.runSettled, 1, PlaybookRunSettled)
    .register(PLAYBOOK_EVENT_NAMES.limitsSet, 1, PlaybookLimitsSet)
    .register(NAVIGATOR_ASSISTANT_EVENT_NAMES.threadBound, 1, NavigatorAssistantThreadBound)
    .register("thread.text.deletion-requested@1", 1, FolderlessThreadDeletionRequested)
    .register("thread.text.deleted@1", 1, FolderlessThreadDeleted)
    .register("checkout.settings-updated@1", 1, CheckoutSettingsUpdated)
    .register("checkout.project-conversation-bound@1", 1, CheckoutProjectConversationBound)
    .register(FOLDER_PROJECT_CONVERSATION_BOUND_EVENT, 1, FolderProjectConversationBound)
    .register("thread.repositories-selected@1", 1, ThreadRepositoriesSelected)
    .register("thread.checkout.check-wait-recorded@1", 1, CodeCheckWaitRecorded)
    .register("checkout.observed@1", 1, CodeCheckoutObserved)
    .register("checkout.removed@1", 1, CodeCheckoutRemoved)
    .register(CHECKOUT_THREAD_MOVED_TO_WORKTREE, 1, ThreadMovedToWorktree)
    .register(THREAD_LINKED_ISSUE_EVENT_NAMES.linked, 1, ThreadIssueLinked)
    .register(THREAD_LINKED_ISSUE_EVENT_NAMES.unlinked, 1, ThreadIssueUnlinked)
    .register(TRACKER_ISSUE_WRITE_RECORDED, 1, TrackerIssueWriteRecorded)
    .register(ISSUE_ACTION_EVENT_NAMES.started, 1, IssueActionStarted)
    .register(ISSUE_ACTION_EVENT_NAMES.settled, 1, IssueActionSettled)
    .register("thread.checkout.file-reference-updated@1", 1, CodeFileReferenceUpdated)
    .register("thread.checkout.runtime-work-updated@1", 1, CheckoutRuntimeWorkUpdated)
    .register("thread.checkout.review-finding-updated@1", 1, CodeReviewFindingUpdated)
    .register("thread.checkout.follow-up-updated@1", 1, CheckoutThreadFollowUpUpdated, {
      persistedSchema: PersistedCheckoutThreadFollowUpUpdated,
    })
    .register("thread.checkout.operation-event-recorded@1", 1, CodeOperationEventFrame)
    .register(CODE_HOME_DELIVERY_OBSERVED, 1, ActivityDeliveryObserved)
    .register("checkout.planner-designation-updated@1", 1, CodePlannerDesignationUpdated)
    .register("checkout.planner-proposal-updated@1", 1, CodePlannerProposalUpdated)
    .register(
      CODE_LANGUAGE_SERVER_EVENT_NAMES.approvalGranted,
      1,
      CodeLanguageServerApprovalGranted,
    )
    // A `repo-tooling` language server's egress is audited with the payloads
    // a harness command's `proxied` launch uses, under names of its own.
    .register(
      CODE_LANGUAGE_SERVER_EVENT_NAMES.egressLaunchStarted,
      1,
      ThreadEgressLaunchStartedPayload,
    )
    .register(
      CODE_LANGUAGE_SERVER_EVENT_NAMES.egressDecisionsRecorded,
      1,
      ThreadEgressDecisionsRecordedPayload,
    )
    .register(
      CODE_LANGUAGE_SERVER_EVENT_NAMES.egressLaunchSummarized,
      1,
      ThreadEgressLaunchSummarizedPayload,
    )
    .register(CODE_DEBUG_EVENT_NAMES.configurationApproved, 1, CodeDebugConfigurationApproved)
    .register(CODE_DEBUG_EVENT_NAMES.sessionStarted, 1, CodeDebugSessionStarted)
    .register(CODE_DEBUG_EVENT_NAMES.sessionEnded, 1, CodeDebugSessionEnded)
    // A debug session's egress is audited with the payloads a harness
    // command's `proxied` launch uses, under names of its own.
    .register(CODE_DEBUG_EVENT_NAMES.egressLaunchStarted, 1, ThreadEgressLaunchStartedPayload)
    .register(
      CODE_DEBUG_EVENT_NAMES.egressDecisionsRecorded,
      1,
      ThreadEgressDecisionsRecordedPayload,
    )
    .register(CODE_DEBUG_EVENT_NAMES.egressLaunchSummarized, 1, ThreadEgressLaunchSummarizedPayload)
    .register(SHIELD_SERVERS_EVENT_NAMES.serverSet, 1, ShieldServerSetPayload)
    .register(SHIELD_SERVERS_EVENT_NAMES.serverRemoved, 1, ShieldServerRemovedPayload)
    .register(SHIELD_SERVERS_EVENT_NAMES.projectServersSet, 1, ShieldProjectServersSetPayload)
    .register(
      SHIELD_SERVERS_EVENT_NAMES.projectOverrideCleared,
      1,
      ShieldProjectServersClearedPayload,
    )
    .register(SHIELD_SERVERS_EVENT_NAMES.sshDiscoveryChanged, 1, ShieldSshDiscoveryChangedPayload)
    .register(SHIELD_SERVERS_EVENT_NAMES.memberInstallRequested, 1, MemberInstallRequestedPayload)
    .register(
      SHIELD_SERVERS_EVENT_NAMES.memberInstallStepRecorded,
      1,
      MemberInstallStepRecordedPayload,
    )
    .register(SHIELD_SERVERS_EVENT_NAMES.memberUpdateRequestedV1, 1, MemberUpdateRequestedPayloadV1)
    .register(SHIELD_SERVERS_EVENT_NAMES.memberUpdateRequested, 1, MemberUpdateRequestedPayload)
    .register(
      SHIELD_SERVERS_EVENT_NAMES.memberUpdateStepRecorded,
      1,
      MemberUpdateStepRecordedPayload,
    )
    .register(SHIELD_SERVERS_EVENT_NAMES.memberRemovalRequested, 1, MemberRemovalRequestedPayload)
    .register(
      SHIELD_SERVERS_EVENT_NAMES.memberRemovalStepRecorded,
      1,
      MemberRemovalStepRecordedPayload,
    )
    .register(SHIELD_REMOTE_COMMAND_EVENT_NAMES.ran, 1, ShieldRemoteCommandRanPayload)
    .register(SERVER_PROJECTS_EVENT_NAMES.bound, 1, ServerProjectBoundPayload)
    .register(SERVER_PROJECTS_EVENT_NAMES_V2.bound, 1, ServerProjectBoundPayloadV2)
    .register(SERVER_PROJECTS_EVENT_NAMES.renamed, 1, ServerProjectRenamedPayload)
    .register(SERVER_PROJECTS_EVENT_NAMES_V2.renamed, 1, ServerProjectRenamedPayloadV2)
    .register(SERVER_PROJECTS_EVENT_NAMES.removed, 1, ServerProjectRemovedPayload)
    .register(SERVER_PROJECTS_EVENT_NAMES_V2.removed, 1, ServerProjectRemovedPayloadV2)
    .register(SERVER_PROJECTS_EVENT_NAMES.actionsReplaced, 1, ServerProjectActionsReplacedPayload)
    .register(
      SERVER_PROJECTS_EVENT_NAMES_V2.actionsReplaced,
      1,
      ServerProjectActionsReplacedPayloadV2,
    )
    .register(
      SERVER_PROJECTS_EVENT_NAMES.developerToolsChanged,
      1,
      ServerWorkDeveloperToolsChangedPayload,
    )
    .register(
      SERVER_PROJECTS_EVENT_NAMES_V2.developerToolsChanged,
      1,
      ServerWorkDeveloperToolsChangedPayloadV2,
    )
    .register(SERVER_PROJECTS_PREVIEW_OUTCOME_V1, 1, ServerPreviewOutcomePayloadV1)
    .register(SERVER_PROJECTS_EVENT_NAMES_V2.previewOutcome, 1, ServerPreviewOutcomePayloadV2)
    .register(SERVER_PROJECTS_PORT_FORWARD_OPENED, 1, ServerPortForwardOpenedPayload)
    .register(SERVER_PROJECTS_PORT_FORWARD_CLOSED, 1, ServerPortForwardClosedPayload)
    .register(
      SERVER_ATTACHMENT_CLEANUP_EVENT_NAMES.pending,
      1,
      ServerAttachmentCleanupPendingPayload,
    )
    .register(
      SERVER_ATTACHMENT_CLEANUP_EVENT_NAMES.settled,
      1,
      ServerAttachmentCleanupSettledPayload,
    )
    .register(CLOUD_MACHINES_EVENT_NAMES.creationRequested, 1, CloudMachineCreationRequestedPayload)
    .register(
      CLOUD_MACHINES_EVENT_NAMES_V2.creationRequested,
      1,
      CloudMachineCreationRequestedPayloadV2,
    )
    .register(CLOUD_MACHINES_EVENT_NAMES.created, 1, CloudMachineCreatedPayload)
    .register(CLOUD_MACHINES_EVENT_NAMES.creationEnded, 1, CloudMachineCreationEndedPayload)
    .register(CLOUD_MACHINES_EVENT_NAMES.projectBound, 1, CloudMachineProjectBoundPayload)
    .register(CLOUD_MACHINES_EVENT_NAMES_V2.projectBound, 1, CloudMachineProjectBoundPayloadV2)
    .register(CLOUD_MACHINES_EVENT_NAMES.stateChanged, 1, CloudMachineStateChangedPayload)
    .register(CLOUD_MACHINES_EVENT_NAMES_V2.stateChanged, 1, CloudMachineStateChangedPayloadV2)
    .register(CLOUD_MACHINES_EVENT_NAMES.destroyed, 1, CloudMachineDestroyedPayload)
    .register(CLOUD_MACHINES_EVENT_NAMES_V2.destroyed, 1, CloudMachineDestroyedPayloadV2)
    .register(SHIELD_TAG_EVENT_NAMES.recorded, 1, ShieldTagRecordedPayload)
    .register(SHIELD_FORGE_CHANGE_EVENT_NAMES.observed, 1, ShieldForgeChangeObservedPayload)
    .register(SHIELD_FORGE_CHANGE_EVENT_NAMES.observedV2, 1, ShieldForgeChangeObservedPayloadV2)
    .register(SAFE_NETWORKS_EVENT_NAMES.limitsSet, 1, SafeNetworksLimitsSetPayload)
    .register(SAFE_NETWORKS_EVENT_NAMES.placesSet, 1, SafeNetworksPlacesSetPayload)
    .register(
      SAFE_NETWORKS_EVENT_NAMES.projectOverrideCleared,
      1,
      SafeNetworksProjectOverrideClearedPayload,
    )
    .register(RUNTIME_NETWORK_EVENT_NAMES.launchStarted, 1, RuntimeNetworkLaunchStartedPayload)
    .register(
      RUNTIME_NETWORK_EVENT_NAMES.decisionsRecorded,
      1,
      RuntimeNetworkDecisionsRecordedPayload,
    )
    .register(
      RUNTIME_NETWORK_EVENT_NAMES.launchSummarized,
      1,
      RuntimeNetworkLaunchSummarizedPayload,
    )
    .register(RUNTIME_NETWORK_EVENT_NAMES.reviewerAllowed, 1, RuntimeNetworkReviewerAllowedPayload)
    .register(AGENT_RUN_REQUESTED, 1, AgentRunRequested)
    .register(AGENT_RUN_STATUS_CHANGED, 1, AgentRunStatusChanged)
    .register(AGENT_RUN_RESULT_ACKNOWLEDGED, 1, AgentRunResultAcknowledged)
    .register(AGENT_RUN_RESULT_DELIVERY_SETTLED, 1, AgentRunResultDeliverySettled)
    .register(AGENT_RESULT_STEERED, 1, AgentResultSteered)
    .register(HELPER_QUESTION_STEERED, 1, HelperQuestionSteered)
    .register(THREAD_MESSAGE_STEERED, 1, ThreadMessageSteered)
    .register(AGENT_RUN_SETTINGS_UPDATED, 1, AgentRunPolicySettings)
    .register(AGENT_MESSAGE_EVENT_NAMES.sent, 1, AgentMessageSent)
    .register(AGENT_MESSAGE_EVENT_NAMES.delivered, 1, AgentMessageDelivered)
    .register(AGENT_MESSAGE_EVENT_NAMES.refused, 1, AgentMessageRefused)
    .register(AGENT_MESSAGE_EVENT_NAMES.expired, 1, AgentMessageExpired)
    .register(AGENT_MESSAGE_EVENT_NAMES.acknowledged, 1, AgentMessageAcknowledged)
    .register("automation-notification-preferences-updated@1", 1, AutomationNotificationPreferences)
    .register(
      "automation-notification-delivery-recorded@1",
      1,
      AutomationNotificationDeliveryRecorded,
    )
    .register(CANVAS_CREATED, 1, CanvasCreated)
    .register(CANVAS_VERSION_APPENDED, 1, CanvasVersionAppended)
    .register(CANVAS_REFRESH_RECEIPT_RECORDED, 1, CanvasRefreshReceiptRecorded)
    .register(CANVAS_ACTION_RECEIPT_RECORDED, 1, CanvasActionReceiptRecorded)
    .register(DIAGNOSTICS_FAILURE_INCIDENT_RECORDED_V1, 1, DiagnosticsFailureIncidentRecordedV1)
    .register(DIAGNOSTICS_FAILURE_INCIDENT_RECORDED, 1, DiagnosticsFailureIncidentRecorded)
    .register(DIAGNOSTICS_EXPORT_RECEIPT_RECORDED, 1, DiagnosticsExportReceiptRecorded)
    .register(SUPPORT_BUNDLE_EXPORTED_EVENT, 1, SupportBundleExported)
    .register("thread.completion-confirmed@1", 1, FolderThreadCompletionConfirmed)
    .register("folder.settings-updated@1", 1, FolderSettingsUpdated)
    .register(WORK_COORDINATOR_EVENT_NAMES.designationUpdated, 1, WorkCoordinatorDesignationUpdated)
    .register(WORK_COORDINATOR_EVENT_NAMES.proposalUpdated, 1, WorkCoordinatorProposalUpdated)
    .register("thread.folder.turn-accepted@1", 1, FolderTurnAccepted)
    .register("thread.folder.turn-updated@1", 1, FolderTurnUpdated)
    .register("thread.folder.turn-loop-noticed@1", 1, FolderTurnLoopNoticed)
    .register("thread.folder.turn-loop-stopped@1", 1, FolderTurnLoopStopped)
    .register("thread.folder.turn-stall-noticed@1", 1, FolderTurnStallNoticed)
    .register("thread.folder-rewound@1", 1, FolderThreadRewound)
    .register("folder.artifact-mutation-recorded@1", 1, WorkArtifactMutationFrame)
    .register("folder.promotion-recorded@1", 1, WorkPromotionFrame)
    .register("folder.research-recorded@1", 1, WorkResearchFrame)
    .register("folder.workflow-recorded@1", 1, WorkflowFrame)
    .register(THREAD_WAKEUP_CHANGED, 1, ThreadWakeupChanged)
    .register(THREAD_WAKEUP_CHANGED_V2, 1, ThreadWakeupChangedV2)
    .register(OCTANT_IMPORT_RECORDED, 1, OctantImportRecorded)
    .register("thread.folder.request-recorded@1", 1, WorkRequestFrame)
    .register("zen.space-snapshot-recorded@1", 1, ZenSpaceSnapshotRecordedV1)
    .register("zen.space-snapshot-recorded@2", 1, ZenSpaceSnapshotRecorded)
    .register("zen.widget-mutation-recorded@1", 1, ZenWidgetMutationRecorded)
    .register("agent.profile-created@1", 1, AgentProfileCreated)
    .register("agent.profile-updated@1", 1, AgentProfileUpdated)
    .register("agent.profile-removed@1", 1, AgentProfileRemoved)
    .register("validation.plan-created@1", 1, ValidationPlanCreated)
    .register("validation.evidence-recorded@1", 1, ValidationEvidenceRecorded)
    .register("validation.report-completed@1", 1, ValidationReportCompleted)
    .register("theme.settings-updated@1", 1, ThemeSettingsUpdated)
    .register(EXTENSION_LIFECYCLE_EVENT, 1, ExtensionLifecycleEvent)
    .register(CONNECTOR_ACCESS_CHANGED, 1, ConnectorAccessChanged)
    .register(EXTENSION_TOOL_GRANT_EVENT_NAMES.recorded, 1, ExtensionToolGrantRecorded)
    .register(EXTENSION_TOOL_GRANT_EVENT_NAMES.revoked, 1, ExtensionToolGrantRevoked)
    .register(EXTENSION_PROJECT_PIN_EVENT_NAMES.changed, 1, ExtensionProjectPinChanged)
    .register(EXTENSION_PROJECT_PIN_EVENT_NAMES.offerChanged, 1, ExtensionProjectOfferChanged)
    .register(EXTENSION_NEW_THREAD_OFFER_EVENT_NAMES.changed, 1, ExtensionNewThreadOfferChanged)
    .register(BUNDLED_PLUGIN_SWITCH_EVENT_NAMES.switched, 1, BundledPluginSwitched)
    .register(THREAD_NATIVE_SETUP_EVENT_NAMES.changed, 1, ThreadNativeSetupChanged)
    .register(REMOTE_ACCESS_EVENT_NAMES.hostIdentityInitialized, 1, HostIdentityInitializedV1)
    .register(REMOTE_ACCESS_EVENT_NAMES.deviceRegistered, 1, DeviceRegisteredV1)
    .register(REMOTE_ACCESS_EVENT_NAMES.deviceKeyRotated, 1, DeviceKeyRotatedV1)
    .register(REMOTE_ACCESS_EVENT_NAMES.deviceRevoked, 1, DeviceRevokedV1)
    .register(REMOTE_ACCESS_EVENT_NAMES.deviceCredentialExpired, 1, DeviceCredentialExpiredV1)
    .register(
      REMOTE_ACCESS_EVENT_NAMES.deviceRegistrationDeadlineChanged,
      1,
      DeviceRegistrationDeadlineChangedV1,
    )
    .register(REMOTE_ACCESS_EVENT_NAMES.hostKeyRotated, 1, HostKeyRotatedV1)
    .register(REMOTE_ACCESS_EVENT_NAMES.deviceAccessLevelChanged, 1, DeviceAccessLevelChangedV1)
    .register(REMOTE_ACCESS_EVENT_NAMES.remoteAccessPauseChanged, 1, RemoteAccessPauseChangedV1)
    .register(REMOTE_ACCESS_EVENT_NAMES.sessionInvalidated, 1, RemoteSessionInvalidatedV1)
    .register(REMOTE_ACCESS_EVENT_NAMES.commandReceiptRecorded, 1, RemoteCommandReceiptRecordedV1)
    .register(REMOTE_ACCESS_EVENT_NAMES.securityAuditRecorded, 1, SecurityAuditRecordedV1)
    .register(REMOTE_ACCESS_EVENT_NAMES.deviceAlertChanged, 1, DeviceAlertChangedV1)
    .register(HOST_PUSH_SENDER_EVENT_NAMES.changed, 1, HostPushSenderChangedV1)
    .register(REMOTE_PUSH_REGISTRATION_EVENT_NAMES.recorded, 1, RemotePushRegistrationRecordedV1)
    .register(REMOTE_PUSH_REGISTRATION_EVENT_NAMES.cleared, 1, RemotePushRegistrationClearedV1)
    .register(REMOTE_PUSH_DELIVERY_EVENT_NAMES.recorded, 1, RemotePushDeliveryRecordedV1)
    .register(
      REMOTE_PUSH_DEVICE_JOINED_DELIVERY_EVENT_NAMES.recorded,
      1,
      RemotePushDeviceJoinedDeliveryRecordedV1,
    )
    .register(REMOTE_PUSH_TEST_DELIVERY_EVENT_NAMES.recorded, 1, RemotePushTestDeliveryRecordedV1)
    .register(
      REMOTE_PUSH_SUMMARY_DELIVERY_EVENT_NAMES.recorded,
      1,
      RemotePushSummaryDeliveryRecordedV1,
    )
    .register(PRODUCT_FEEDBACK_CAPTURED, 1, ProductFeedbackCaptured)
    .register(PRODUCT_FEEDBACK_DISCARDED, 1, ProductFeedbackDiscarded)
    .register(PRODUCT_FEEDBACK_DELIVERED, 1, ProductFeedbackDelivered)
    .register(PRODUCT_FEEDBACK_UPDATED, 1, ProductFeedbackUpdated)
    .register(WORKTREE_PREPARATION_UPDATED, 1, WorktreePreparationUpdated)
    .register(CHILD_WORKTREE_SOURCE_UPDATED, 1, ChildWorktreeSourceUpdated)
    .register(CHILD_WORKTREE_SEED_UPDATED, 1, ChildWorktreeSeedUpdated)
    .register(PROJECT_TERMINAL_EVENT_NAMES.started, 1, ProjectTerminalStarted)
    .register(PROJECT_TERMINAL_EVENT_NAMES.ended, 1, ProjectTerminalEnded)
    .register(BROWSER_PROFILE_EVENT_NAMES.cleared, 1, BrowserProfileCleared)
    .register(BROWSER_EXTENSION_EVENT_NAMES.installed, 1, BrowserExtensionInstalled)
    .register(BROWSER_EXTENSION_EVENT_NAMES.updated, 1, BrowserExtensionUpdated)
    .register(BROWSER_EXTENSION_EVENT_NAMES.removed, 1, BrowserExtensionRemoved)
    .register(BROWSER_EXTENSION_EVENT_NAMES.enabled, 1, BrowserExtensionEnabled)
    .register(BROWSER_EXTENSION_EVENT_NAMES.disabled, 1, BrowserExtensionDisabled)
    .register(BROWSER_PROFILE_EVENT_NAMES.cookiesImported, 1, BrowserCookiesImported)
    .register(TERMINAL_BROWSER_GRANT_EVENT_NAMES.issued, 1, TerminalBrowserGrantIssued)
    .register(TERMINAL_BROWSER_GRANT_EVENT_NAMES.revoked, 1, TerminalBrowserGrantRevoked)
    .register(HUB_MEMBERSHIP_CHANGED, 1, HubMembershipChangedPayload, {
      persistedSchema: PersistedHubMembershipChangedPayload,
    })
    .register(GROUP_ENDED, 1, GroupEnded)
    .register(LEGACY_OWNER_BROWSER_AUDIT_EVENT, 1, LegacyOwnerBrowserAuditRecord)
    .register(PAIRED_BROWSER_HOLD_STARTED_EVENT, 1, PairedBrowserHoldStartedPayload)
    .register(PAIRED_BROWSER_HOLD_ENDED_EVENT, 1, PairedBrowserHoldEndedPayload)
    .register(OWNER_APPROVAL_AUDIT_EVENT, 1, OwnerApprovalAuditRecord)
    .register(HUB_THREADS_READ, 1, HubThreadsReadPayload)
    .register(HUB_THREAD_ACTION, 1, HubThreadActionPayload)
    .register(COMPUTER_LINK_CHANGED, 1, ComputerLinkChanged)
    .register(COMPUTER_LINK_USED, 1, ComputerLinkUsed)
    .register(COMPUTER_ROUTES_ORDERED, 1, ComputerRoutesOrdered)
    .register(HUB_THREAD_ACTIONS_GRANT_CHANGED, 1, HubThreadActionsGrantChangedPayload)
    .register(THREAD_MEMBER_ACTION_SENT, 1, ThreadMemberActionSentPayload)
    .register(AGENT_ACCESS_EVENT_NAMES.grantCreated, 1, AgentGrantCreatedV1)
    .register(AGENT_ACCESS_EVENT_NAMES.grantChanged, 1, AgentGrantChangedV1)
    .register(AGENT_ACCESS_EVENT_NAMES.keyEnrolled, 1, AgentKeyEnrolledV1)
    .register(AGENT_ACCESS_EVENT_NAMES.keyRemoved, 1, AgentKeyRemovedV1)
    .register(AGENT_ACCESS_EVENT_NAMES.directKeyRotated, 1, AgentDirectKeyRotatedV1)
    .register(AGENT_ACCESS_EVENT_NAMES.grantRevoked, 1, AgentGrantRevokedV1)
    .register(AGENT_ACCESS_EVENT_NAMES.threadStarted, 1, AgentThreadStartedV1)
    .register(AGENT_ACCESS_EVENT_NAMES.turnSent, 1, AgentTurnSentV1)
    .register(AGENT_ACCESS_EVENT_NAMES.oauthConnected, 1, AgentOAuthConnectedV1)
    .register(AGENT_ACCESS_EVENT_NAMES.oauthDisconnected, 1, AgentOAuthDisconnectedV1)
    .register(AGENT_MUTATION_RECEIPT_EVENT_NAMES.claimed, 1, AgentMutationClaimedV1)
    .register(AGENT_MUTATION_RECEIPT_EVENT_NAMES.settled, 1, AgentMutationSettledV1)
    .register(REMOTE_SERVER_GRANT_OPENED, 1, RemoteServerGrantOpenedPayload)
    .register(REMOTE_SERVER_GRANT_CLOSED, 1, RemoteServerGrantClosedPayload)
    .register(REMOTE_PORT_FORWARD_OPENED, 1, RemotePortForwardOpenedPayload)
    .register(REMOTE_PORT_FORWARD_OPENED_V2, 1, RemotePortForwardOpenedPayloadV2)
    .register(REMOTE_PORT_FORWARD_CLOSED, 1, RemotePortForwardClosedPayload)
    .register(THREAD_CHECKPOINT_MARKED, 1, ThreadCheckpointMarked)
    .register(THREAD_CHECKPOINT_FORGOTTEN, 1, ThreadCheckpointForgotten)
    .register(THREAD_CHECKPOINT_RESTORED, 1, ThreadCheckpointRestored)
    .register(GITHUB_CLONE_REQUESTED, 1, GithubCloneRequested)
    .register(GITHUB_CLONE_TRANSITIONED, 1, GithubCloneTransitioned)
    .register(IMAGE_JOB_QUEUED, 1, ImageJobQueued)
    .register(IMAGE_JOB_STATUS_CHANGED, 1, ImageJobStatusChanged)
    .register(VIDEO_JOB_QUEUED, 1, VideoJobQueued)
    .register(VIDEO_JOB_STATUS_CHANGED, 1, VideoJobStatusChanged)
    .register(VIDEO_JOB_PROVIDER_COPY_CHANGED, 1, VideoJobProviderCopyChanged)
    .register(BROWSER_CAPTURE_KEPT, 1, BrowserCaptureKept)
    .register(BROWSER_PAGE_OPENED, 1, BrowserPageOpened)
    .register(BROWSER_PAGE_CLOSED, 1, BrowserPageClosed)
    .register(BROWSER_DOWNLOAD_EVENT_NAMES.saved, 1, BrowserDownloadSaved)
    .register(BROWSER_DOWNLOAD_EVENT_NAMES.selectedSaved, 1, BrowserDownloadSelectedSaved)
    .register(BROWSER_DOWNLOAD_EVENT_NAMES.refused, 1, BrowserDownloadRefused)
    .register(BROWSER_UPLOAD_PERMISSION_EVENT, 1, BrowserUploadPermissionChanged)
    .register(BROWSER_DOWNLOAD_PERMISSION_EVENT, 1, BrowserDownloadPermissionChanged)
    .register(BROWSER_SESSION_EVENT_NAMES.granted, 1, BrowserSessionGranted)
    .register(BROWSER_SESSION_EVENT_NAMES.revoked, 1, BrowserSessionRevoked)
    .register(BROWSER_SESSION_EVENT_NAMES.expired, 1, BrowserSessionExpired)
    .register(BROWSER_SESSION_EVENT_NAMES.changed, 1, BrowserSessionChanged)
    .register(BROWSER_SESSION_EVENT_NAMES.held, 1, BrowserSessionHeld)
    .register(BROWSER_SESSION_EVENT_NAMES.resumed, 1, BrowserSessionResumed)
    .register(BROWSER_FLOW_EVENT_NAMES.saved, 1, BrowserFlowSaved)
    .register(BROWSER_FLOW_EVENT_NAMES.deleted, 1, BrowserFlowDeleted)
    .register(BROWSER_STEP_RECORDED, 1, BrowserStep)
    .register(HOST_MEMORY_LIMITS_EVENT_NAME, 1, HostMemoryLimitsChanged)
    .register(HOST_UPDATE_REQUESTED_EVENT_NAME, 1, HostUpdateRequested)
    .register(HOST_UPDATE_STEP_EVENT_NAME, 1, HostUpdateStepRecorded)
    .register(WEB_SEARCH_SETTINGS_EVENT_NAME, 1, WebSearchSettingsChanged)
    .register(WEB_SEARCH_CALL_ROUTED_EVENT_NAME, 1, WebSearchCallRouted)
    .register(THREAD_RETENTION_EVENT_NAMES.windowSet, 1, ThreadRetentionWindowSet)
    .register(THREAD_RETENTION_EVENT_NAMES.threadPurged, 1, ThreadRetentionThreadPurged)
    .register(THREAD_EXTERNAL_CONTENT_EVENT_NAMES.ingested, 1, ContentIngestedPayload)
    .register(THREAD_EXTERNAL_CONTENT_EVENT_NAMES.cleared, 1, ContentClearedPayload)
    .register(
      THREAD_EXTERNAL_CONTENT_EVENT_NAMES.connectorHistoryRetained,
      1,
      ConnectorHistoryRetainedPayload,
    )
    .register(THREAD_STANDING_ANSWER_RECORDED, 1, ThreadStandingAnswerRecorded)
    .register(SIBLING_THREAD_EVENT_NAMES.observed, 1, SiblingThreadObserved)
    .register(SIBLING_THREAD_EVENT_NAMES.observedRemote, 1, SiblingThreadObservedRemote)
    .register(SPEND_CEILING_EVENT_NAMES.set, 1, SpendCeilingSet)
    .register(SPEND_CEILING_EVENT_NAMES.raised, 1, SpendCeilingRaised)
    .register(SPEND_CEILING_EVENT_NAMES.cleared, 1, SpendCeilingCleared)
    .register(SPEND_CEILING_EVENT_NAMES.overrunRecorded, 1, SpendCeilingOverrunRecorded)
    .register(SPEND_CEILING_EVENT_NAMES.turnRecorded, 1, SpendTurnRecorded);
  for (const eventName of RETIRED_EVENT_NAMES) {
    events.register(eventName, 1, RetiredEventPayload);
  }
  for (const { eventName, eventVersion } of RETIRED_EXTRA_EVENT_VERSIONS) {
    events.register(eventName, eventVersion, RetiredEventPayload);
  }
  registerBotIdentityEvents(events);
  registerBotAssignmentEvents(events);
  registerAutomationEvents(events);
  registerCanvasShareEvents(events);
  registerCanvasExportEvents(events);
  registerCanvasPublicShareEvents(events);
  registerProtectedFilesEvents(events);
  registerSandboxRestrictionsEvents(events);
  registerMcpPlanReadOnlyEvents(events);
  registerBlockedToolsEvents(events);
  registerPersonMemoryEvents(events);
  registerTodoEvents(events);
  registerSavedNoteEvents(events);
  registerOctantInstructionsEvents(events);
  registerReviewFlowsEvents(events);
  registerCanvasExportFolderEvents(events);
  registerCanvasNetworkAccessEvents(events);
  registerCanvasOutsideContentEvents(events);
  registerCanvasVersionImagesEvents(events);
  registerCanvasCommentEvents(events);
  registerCanvasSuggestionEvents(events);
  registerCanvasChoiceAnswerEvents(events);
  registerCanvasTagEvents(events);
  registerCanvasLibraryEvents(events);
  registerArtifactMirrorEvents(events);
  registerArtifactDeliveryEvents(events);
  registerGoalLoopEvents(events);
  registerCoordinatorScopeOriginEvents(events);
  registerCoordinatorWakeEvents(events);
  registerCoordinatorStagedStartEvents(events);
  registerCoordinatorEscalationEvents(events);
  registerNativeHarnessEvents(events);
  registerTurnMetricsEvents(events);
  registerToolEffectEvents(events);
  registerFollowUpSuggestionEvents(events);
  registerTerminalSessionEvents(events);
  registerComputerLinkEvents(events);
  registerSideTaskEvents(events);
  registerSideTaskReportEvents(events);
  registerFinishedReceiptEvents(events);
  registerThreadNoteEvents(events);
  registerShipEvents(events);
  registerThreadMessageQueueEvents(events);
  registerProviderCloudSessionEvents(events);
  registerReplicaMembershipEvents(events);
  registerReplicaStoreSettingsEvents(events);
  registerDesktopLeaseEvents(events);
  registerScriptedWorkflowEvents(events);
  registerPullRequestReviewEvents(events);
  registerPullRequestGuideEvents(events);
  registerThreadFolderEvents(events);
  registerThreadReadPositionEvents(events);

  const hostIdentityMigrations = createRuntimeHostIdentityMigrationRegistry(events);
  const agentRunProjection = new AgentRunProjection();
  const canvasProjection = new CanvasProjection();
  const automationProjection = new AutomationProjection();
  const githubCloneProjection = new GithubCloneProjection();
  const imageJobProjection = new ImageJobProjection();
  const videoJobProjection = new VideoJobProjection();
  const scriptedWorkflowProjection = new ScriptedWorkflowProjection();
  const desktopLeaseProjection = new DesktopLeaseProjection();
  const replicaMembershipProjection = new ReplicaMembershipProjection();
  const replicaArtifactProjection = new ReplicaArtifactProjection();

  return {
    events,
    hostIdentityMigrations,
    agentRunProjection,
    canvasProjection,
    automationProjection,
    githubCloneProjection,
    imageJobProjection,
    videoJobProjection,
    scriptedWorkflowProjection,
    desktopLeaseProjection,
    replicaMembershipProjection,
    replicaArtifactProjection,
    projections: new ProjectionRegistry()
      .register(new AggregateHeadsProjection())
      .register(new ProjectProjection())
      .register(new ProviderProjection())
      .register(new ContextProjection())
      .register(new UsageProjection())
      .register(new CodeUsageProjection())
      .register(new DiagnosticsExportProjection())
      .register(new ShellProjection())
      .register(new FolderlessThreadProjection())
      .register(new CheckoutThreadProjection())
      .register(new FolderThreadEvents())
      .register(new CheckoutTranscriptSearchProjection())
      .register(new ThreadSearchProjection())
      .register(agentRunProjection)
      .register(canvasProjection)
      .register(automationProjection)
      .register(githubCloneProjection)
      .register(imageJobProjection)
      .register(videoJobProjection)
      .register(scriptedWorkflowProjection)
      .register(desktopLeaseProjection)
      .register(new ZenProjection())
      .register(new AgentProfileProjection())
      .register(new ValidationEvidenceProjection())
      .register(new ThemeProjection())
      .register(new ExtensionProjection())
      .register(new ExtensionToolGrantProjection())
      .register(new ExtensionProjectPinProjection())
      .register(new ExtensionNewThreadOfferProjection())
      .register(new BundledPluginSwitchProjection())
      .register(new ThreadNativeSetupProjection())
      .register(new RemoteAccessProjection())
      .register(new ThreadCheckpointProjection())
      .register(new ActivityHistoryProjection())
      .register(new ProductFeedbackProjection())
      .register(new ProjectTerminalProjection())
      .register(new BrowserPageProjection())
      .register(new RemoteServerGrantProjection())
      .register(new PushDeliveryRecentProjection())
      .register(new AgentAccessProjection())
      .register(new ThreadRetentionProjection())
      .register(new HostMemoryLimitsProjection())
      .register(new WebSearchSettingsProjection())
      .register(new ExternalContentTaintProjection())
      .register(new UsageResumeProjection())
      .register(new SpendCeilingProjection())
      .register(new ThreadMessageQueueProjection())
      .register(new ThreadFolderProjection())
      .register(new ThreadReadPositionProjection())
      .register(replicaMembershipProjection)
      .register(replicaArtifactProjection),
  };
}
