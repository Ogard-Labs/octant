import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { moveHead, OUTGOING_MOVE, threadMoveHeld } from "../persistence/threadMoveOwnership";
import {
  decodePersonalMoveRequest,
  encodePersonalMoveRequest,
  encodePersonalMoveReply,
  decodePersonalMoveReply,
  PERSONAL_MOVE_PART_BYTES,
} from "@octant/contracts/thread-move-requests";
import { PersonalThreadMoves } from "../environment/personalThreadMoves";
import { automationDefinitionFixture } from "../automation/automationTestFixtures";
import { receivedMoves } from "../environment/receivedMoves";
import { storedUsageLimitDefaultRecords, UsageLimitDefaults } from "../usage/usageLimitDefaults";
import {
  connectorAppKeeper,
  connectorAppPageDigest,
  readThreadConnectorApp,
} from "../persistence/threadConnectorAppStore";
import { HOST_DRAINING_REFUSAL, HostDrain } from "../hostDrain";
import { createPersonMemoryAccess } from "../personMemory/personMemoryAccess";
import { videoOfferDecisionRules } from "../video/videoOfferDecisionRules";
import {
  DEFAULT_THREAD_TOOL_STEPS_PER_TURN,
  decodeThreadId,
  type ThreadId,
  decodeEventActor,
  decodeSideTaskReportOwed,
  type MessageSender,
} from "@octant/contracts";
import {
  decodeAutomationId,
  decodeAutomationThreadId,
  decodeAutomationFinishWaitRecord,
  decodeImageGenerationScopeId,
  decodeProviderInstance,
  decodeServiceOffersResponse,
  type DeviceId,
  type StableHostId,
  type RemoteSessionId,
  type ServiceOffer,
} from "@octant/contracts";
import { INDEFINITE_SNOOZE_UNTIL, listEligibleImageProfiles } from "@octant/domain";
import { threadActivityTime } from "@octant/domain/thread-completion-policy";
import {
  OCTANT_HARNESS_OFF_MESSAGE,
  OCTANT_HARNESS_OFF_POOL_MESSAGE,
  defaultOctantHarnessSettings,
} from "@octant/domain/octant-harness-policy";
import { admitComposerArtifactPrompt } from "@octant/domain/composer-artifact-command";
import { displayText } from "@octant/domain/display-masking-policy";
import { createThreadImageAgentTools, IMAGE_TOOL_NAME } from "../image/imageAgentTools";
import { ImageGenerationOfferService } from "../image/imageGenerationOfferService";
import { imageOfferDecisionRules } from "../image/imageOfferDecisionRules";
import type { ServiceOfferAnswer } from "../offers/serviceOfferDecision";
import { createServiceOfferRouteHandler } from "../offers/serviceOfferRoutes";
import { ServiceOfferService } from "../offers/serviceOfferService";
import { narrationDecision } from "../speech/narrationTool";
import { transcriptionDecision } from "../speech/transcriptionTool";
import { createAuthenticatedProductDispatch } from "../authenticatedProductRoutes";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createRemoteDevicePrincipal } from "../clientPrincipal";
import { createFolderlessThreadRouteHandler } from "../folderlessThreadRoutes";
import { createNativeHarnessComposition } from "../harness/nativeHarnessComposition";
import { ToolCallAuthorityService } from "../toolCallAuthorityService";
import type { FolderlessThreadCommandResult, ToolActionAuthority } from "@octant/contracts";
import { continueFolderlessTurns, cutOffToolCallHold } from "../wiring/continuation";
import { RESTART_CONTINUATION_PROMPT } from "../harness/restartContinuation";
import { threadRestartContinuationId } from "../harness/threadRestartContinuation";
import {
  createCheckoutThreadRestartContinuationAttempts,
  MAX_RESTART_CONTINUATIONS_CUT_OFF,
} from "../checkout/checkoutThreadRestartContinuation";
import { ConversationInputTransfer } from "../attachments/conversationInputTransfer";
import { conversationInputSource } from "../wiring/conversationInputs";
import { FolderThreadProjection } from "../folder/folderThreadProjection";
import { SideChatSidecarStore } from "./sideChatSidecarStore";
import { createHash } from "node:crypto";
import {
  ThreadMentionService,
  createFolderlessThreadMentionDirectory,
  createFolderlessSideChatFactory,
  sideChatReturnContextResolver,
  threadMentionContextResolver,
} from "./threadMentionService";
import { resolveSideChatSourceContext } from "./sideChatSource";
import { decodeMentionableThreadId, WEB_SEARCH_TOOL_DEFINITION } from "@octant/contracts";
import {
  ThreadWorkItemId,
  EventActor,
  MAX_PROVIDER_TOOLS,
  THREAD_EXTERNAL_CONTENT_AGGREGATE,
  decodeThreadRetentionThreadId,
  decodeFolderlessSubmissionId,
} from "@octant/contracts";
import {
  mkdtempSync,
  rmSync,
  accessSync,
  constants,
  symlinkSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeAgentRun,
  decodeFolderlessAttachmentId,
  decodeFolderlessAttempt,
  decodeFolderlessAttemptId,
  decodeFolderlessContentId,
  decodeFolderlessTurnId,
  decodeContextCompactionId,
  decodeContextManifestId,
  decodeContextEntry,
  decodeContextPlan,
  decodeContextSubjectRef,
  decodeContextSummaryId,
  decodeProviderCatalogSnapshot,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeProviderSessionId,
  decodeWindowId,
  decodeProviderObservedState,
  decodeProviderServiceLimits,
  type AggregateVersion,
  type CapacityReservationId,
  type FolderlessSettings,
  type FolderlessTurnId,
  type ContextInspectorSnapshot,
  type ContextSummaryId,
  type GlobalSequence,
  type OpenAiCompatibleProviderConfiguration,
  type ProviderCatalogSnapshot,
  type ProviderInstanceId,
  type ProviderProbeResult,
  type ProviderContextBlock,
  type AgentRun,
  type MentionableThreadId,
  type WindowId,
  type ThreadWithoutFolder,
} from "@octant/contracts";
import type { ExtensionSnapshot } from "@octant/contracts/extension-rpc";
import { browserUseSelection } from "@octant/plugin-host/browser-use";
import { COMPUTER_TOOL_HOST_LINE, computerUseSelection } from "@octant/plugin-host/computer-use";
import {
  decodeContentSha256,
  decodePreviewContextSelectionId,
  decodePreviewTargetId,
} from "@octant/contracts/previews";
import { decodeCanvasContextSelectionId } from "@octant/contracts/canvasContext";
import {
  decodeCanvasId,
  decodeCanvasVersionId,
  decodeCanvasVersion,
  CANVAS_SCHEMA_VERSION,
} from "@octant/contracts/canvas";
import { CanvasEventStore } from "../canvas/canvasEventStore";
import { CanvasService } from "../canvas/canvasService";
import type { HostId } from "@octant/contracts/host";
import type {
  MultiModelPool,
  MultiModelPoolCandidate,
  MultiModelRoutingVendorId,
} from "@octant/contracts/multi-model-pool";
import type { MultiModelCandidateRuntimeFacts } from "@octant/domain/multi-model-pool-policy";
import { Effect, Queue, Schema, Stream } from "effect";
import {
  activeFolderlessTurns,
  defaultShellSettings,
  SIDE_CHAT_SOURCE_UNCHANGED_CONTEXT,
} from "@octant/domain";
import type { ProviderAcquireInput, ProviderDriver } from "@octant/provider-sdk/driver";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContextHarnessService } from "../context/contextHarnessService";
import { makeProviderCapacityScheduler } from "../context/contextRuntime";
import type { ProviderCapacityScheduler } from "../context/providerCapacityScheduler";
import { ConcurrencyConflict, JournalWriteFailed } from "../persistence/journalErrors";
import { Journal } from "../persistence/journal";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { journalThreadMessageSteered } from "../messageQueue/threadMessageSteeredRecord";
import { ToolEffectLedger } from "../toolEffects/toolEffectLedger";
import {
  readAgentRunResultEvidence,
  readAgentRunResultText,
  writeAgentRunResultEvidence,
  writeAgentRunResultText,
} from "../persistence/agentRunContentStore";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { readDiagnosticsFailureIncident } from "../persistence/diagnosticsExportProjection";
import {
  FOLDERLESS_SETTINGS_AGGREGATE_ID,
  readFolderlessAttempt,
  readFolderlessContent,
  readFolderlessSettings,
  readFolderlessThreadView,
  FolderlessThreadProjection,
  readFolderlessThreadWindow,
  readPendingFolderlessPurges,
  searchFolderlessThreads,
  searchFolderlessTranscript,
  readArchivedThreadsWithoutFolder,
  readFolderlessThreadNavigation,
  FOLDERLESS_TURN_ORDER_SQL,
} from "../persistence/folderlessThreadProjection";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import type { PersistenceService } from "../persistence/persistenceService";
import { ExtensionActivationService } from "../extensions/extensionActivationService";
import { createPersistedExtensionActivationPolicy } from "../extensions/persistedExtensionActivationPolicy";
import {
  createFolderlessExtensionResolver,
  createStoredExtensionMaterialLoader,
  UNAVAILABLE_EXTENSION_TOOL_EXECUTION,
} from "../extensions/folderlessExtensionResolver";
import { runOnNativeHarness } from "../harness/nativeHarnessEndpointDriver";
import { makeOpenAiCompatibleDriver } from "../providers/openAiCompatibleDriver";
import { ProviderRuntimeRegistry } from "../providers/providerRuntimeRegistry";
import { ResearchRouter } from "./research/researchRouter";
import { ThreadWorkService } from "./threadWorkService";
import { LiveTurnRegistry } from "../liveTurn/liveTurnRegistry";
import { createFolderlessAgentResultDeliveryPort } from "./folderlessAgentResultDeliveryPort";
import { holdWhileHarnessOff } from "../agentRun/agentResultDeliveryPorts";
import { createFolderlessSideTaskReportDeliveryPort } from "../sideTasks/sideTaskReportDeliveryPorts";
import { SideTaskReportDeliveryService } from "../sideTasks/sideTaskReportDeliveryService";
import { SideTaskReportStore } from "../sideTasks/sideTaskReportStore";
import { createSideTaskReportDetection } from "../sideTasks/sideTaskReports";
import {
  FolderlessThreadService,
  FolderlessThreadServiceError,
  type FolderlessThreadServiceOptions,
} from "./folderlessThreadService";
import { createCheckpointFolderlessPort } from "../checkpoint/threadCheckpointPorts";
import { ExternalContentClearStore } from "../context/externalContentClearStore";
import { ExternalContentIngestionStore } from "../context/externalContentIngestionStore";
import {
  connectorHistoryAdmitsProvider,
  connectorHistoryAncestor,
  createConnectorHistoryPolicy,
} from "../extensions/connectorHistoryHandoff";
import {
  ExternalContentTaintProjection,
  readThreadExternalContentTaint,
} from "../context/externalContentTaintProjection";
import type { RecordExternalContentIngestion } from "../context/inheritedExternalContentMark";
import { createFollowUp } from "../followUps/followUpSuggestionCreation";
import { rebuildProjection } from "../persistence/projection";
import { erasePurgedThread } from "../persistence/threadPurge";
import { buildDocxFixture } from "../preview/previewTestFixtures";
import { MAX_FOLDERLESS_ATTACHED_TEXT_CHARACTERS } from "./folderlessAttachedFiles";
import { FolderlessAttachmentStore } from "./folderlessAttachmentStore";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";

const directories: Array<string> = [];
const now = "2026-07-19T22:10:00.000Z";
/**
 * Answers each question a parked turn still asks, as its person would, and
 * waits until the turn has completed, so a test leaves no turn running.
 */
async function finishParkedTurn(
  service: { execute: FolderlessThreadService["execute"]; read: FolderlessThreadService["read"] },
  threadId: ThreadId,
): Promise<void> {
  const window = decodeWindowId("84000000-0000-4000-8000-0000000000ff");
  await until(() => {
    const view = service.read(threadId);
    const turn = view.turns.at(-1);
    const attempt = turn?.attempts.at(-1);
    const question = attempt?.pendingQuestion;
    if (turn !== undefined && attempt !== undefined && question !== undefined)
      void service
        .execute(
          {
            kind: THREAD_COMMAND.text.answerTurnQuestion,
            threadId,
            expectedVersion: view.thread.version,
            turnId: turn.id,
            attemptId: attempt.id,
            requestId: question.requestId,
            answer: question.options[0]?.label ?? "Yes",
          },
          { windowId: window },
        )
        .catch(() => undefined);
    return attempt?.outcome === "completed";
  });
}

const ids = {
  actor: "84000000-0000-4000-8000-000000000001",
  correlation: "84000000-0000-4000-8000-000000000002",
  provider: "84000000-0000-4000-8000-000000000003",
  project: "84000000-0000-4000-8000-000000000004",
  attachment: "84000000-0000-4000-8000-000000000005",
  memory: "84000000-0000-4000-8000-000000000006",
} as const;

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function settings(): FolderlessSettings {
  return {
    defaultProviderInstanceId: ids.provider,
    defaultModelId: "model-a",
    defaultResearchEnabled: true,
    defaultResearchRouting: "automatic",
    searxngBaseUrl: "https://search.example.test",
    defaultPersonalityInstructions: "Be calm.",
    version: 1 as AggregateVersion,
    updatedAt: now,
  } as FolderlessSettings;
}

function probeFixture(overrides?: Partial<ProviderProbeResult>): ProviderProbeResult {
  return decodeProviderObservedState({
    instanceId: decodeProviderInstanceId(ids.provider),
    readiness: "ready",
    processState: "running",
    models: [
      {
        id: "model-a",
        displayName: "Model A",
        contextLimit: 8_000,
        reasoning: "supported",
        inputModalities: ["text", "document"],
        options: [],
        source: "discovered",
        verification: "verified",
      },
    ],
    capabilities: {
      streaming: "supported",
      resume: "supported",
      interruption: "supported",
      approvals: "supported",
      userQuestions: "supported",
      reasoning: "supported",
      usage: "supported",
      toolActivity: "supported",
      fileChanges: "supported",
      diffs: "supported",
      taskProgress: "supported",
      nativeChildAgents: "supported",
      harnessAutoReview: "unsupported",
      nativeAttachments: "supported",
      nativeWebResearch: "supported",
      appManagedTools: "supported",
      citations: "supported",
    },
    observedAt: now,
    ...overrides,
  });
}

function withProbe(
  driver: ProviderDriver,
  probeResult: ProviderProbeResult,
  probeFor?: (providerInstanceId: string) => ProviderProbeResult | undefined,
): ProviderDriver {
  return {
    ...driver,
    probe:
      driver.probe ??
      ((input) => Effect.succeed(probeFor?.(String(input.instanceId)) ?? probeResult) as never),
  };
}

/**
 * A provider with no search of its own, so automatic routing takes SearXNG
 * and the turn carries Octant's web-search tool.
 */
function searxngResearchProbe(): ProviderProbeResult {
  return probeFixture({
    capabilities: { ...probeFixture().capabilities, nativeWebResearch: "unsupported" },
  });
}

function openFixture(options?: {
  readonly reopenDirectory?: string;
  readonly attachmentSubdirectory?: string;
  readonly nativeHarness?: FolderlessThreadServiceOptions["nativeHarness"];
  readonly runtimeScratch?: FolderlessThreadServiceOptions["runtimeScratch"];
  readonly toolRequest?: { readonly name: string; readonly inputJson: string };
  readonly responseFragments?: ReadonlyArray<string>;
  readonly finishResponse?: Promise<void>;
  readonly verifyModelToolsOnFirstUse?: FolderlessThreadServiceOptions["verifyModelToolsOnFirstUse"];
  readonly inputTransfer?: (directory: string) => Pick<ConversationInputTransfer, "prepare">;
  readonly accountSessionCarrier?: FolderlessThreadServiceOptions["accountSessionCarrier"];
  readonly connectorHistory?: FolderlessThreadServiceOptions["connectorHistory"];
  readonly onUsageLimitHandedOff?: FolderlessThreadServiceOptions["onUsageLimitHandedOff"];
  readonly beforeAttachmentPurge?: (threadId: ThreadId) => Promise<void>;
  readonly nativeConversation?: boolean;
  readonly toolCatalogContinuation?: ProviderDriver["toolCatalogContinuation"];
  /** The provider keeps durable sessions the host can always rebuild, as Octant Harness does. */
  readonly resumableHostConversation?: boolean;
  /** The service's clock, for a scenario whose order the journal's timestamps must show. */
  readonly clock?: () => string;
  /** Which provider instances keep their conversation in a session of their own; overrides `nativeConversation`. */
  readonly nativeConversationFor?: (providerInstanceId: string) => boolean;
  readonly driver?: ProviderDriver;
  /** Reports distinct provider facts per instance, for cross-provider routing. */
  readonly probeFor?: (providerInstanceId: string) => ProviderProbeResult | undefined;
  /** Refuses to construct a driver for an instance, as an unusable configuration does. */
  readonly refuseDriverFor?: (providerInstanceId: string) => Error | undefined;
  readonly settings?: FolderlessSettings;
  readonly webSearchReady?: FolderlessThreadServiceOptions["webSearchReady"];
  readonly probe?: ProviderProbeResult;
  readonly contextFacts?: ProviderDriver["contextFacts"];
  readonly seedSettings?: boolean;
  readonly providerEnabled?: boolean;
  /** The driver kind each provider instance reports; absent reads as an OpenAI-compatible endpoint. */
  readonly driverKindFor?: (providerInstanceId: string) => string;
  /** Per-instance enablement; overrides `providerEnabled` when provided. */
  readonly providerEnabledFor?: (providerInstanceId: string) => boolean;
  readonly missingProviderInstanceIds?: ReadonlyArray<string>;
  readonly agentEligibleDefaults?: ReadonlyArray<{
    readonly providerInstanceId: string;
    readonly modelId: string;
  }>;
  readonly textThreadsEnabled?: { current: boolean };
  /** Whether Octant Harness is on; absent is a host older than its switch. */
  readonly octantHarness?: { current: boolean };
  readonly describeImages?: FolderlessThreadServiceOptions["describeImages"];
  /** How long a Stop on a shared-process provider waits for the runtime to confirm it. */
  readonly stopConfirmationMs?: number;
  readonly hiddenThreadIds?: () => ReadonlySet<string>;
  readonly navigatorThreadId?: () => ThreadId | undefined;
  readonly octantInstructionBlocks?: FolderlessThreadServiceOptions["octantInstructionBlocks"];
  readonly personMemoryBlock?: FolderlessThreadServiceOptions["personMemoryBlock"];
  readonly markTurnTyped?: FolderlessThreadServiceOptions["markTurnTyped"];
  readonly admitPrompt?: FolderlessThreadServiceOptions["admitPrompt"];
  readonly liveTurns?: import("../liveTurn/liveTurnRegistry").LiveTurnRegistry;
  readonly awaitsHarnessApproval?: (threadId: string) => boolean;
  readonly resolveSideChatReturns?: import("./sideChatReturn").SideChatReturnResolver;
  readonly resolveSideChatSourceContext?: (input: {
    readonly sidecarThreadId: ThreadId;
    readonly windowId?: WindowId;
  }) => Promise<import("./folderlessThreadService").SideChatSourceContext | undefined>;
  readonly resolveThreadMentionContext?: (input: {
    readonly threadMentionIds: ReadonlyArray<MentionableThreadId>;
    readonly readerThreadId: string;
    readonly windowId?: WindowId;
  }) => Promise<ReadonlyArray<import("./folderlessThreadService").FolderlessThreadMentionContext>>;
  readonly turnOutcome?:
    | "completed"
    | "waiting"
    | "interrupted"
    | "limited"
    | "failed"
    /** The outcome of the n-th turn the provider is sent, counting from zero. */
    | ((turnIndex: number) => "completed" | "waiting" | "interrupted" | "limited" | "failed");
  readonly usageLimitResetsAt?: string;
  readonly resolveAppManagedTools?: (input: {
    readonly windowId: WindowId;
    readonly thread: ThreadWithoutFolder;
  }) => import("../providers/appManagedToolSet").AppManagedToolSet | undefined;
  readonly resolveHostRunTools?: (input: {
    readonly thread: ThreadWithoutFolder;
  }) => import("../providers/appManagedToolSet").AppManagedToolSet | undefined;
  readonly resolveComputerUseTools?: (input: {
    readonly windowId: WindowId;
    readonly thread: ThreadWithoutFolder;
  }) =>
    | {
        readonly definitions: ReadonlyArray<{
          readonly name: string;
          readonly inputSchema: Record<string, unknown>;
        }>;
        readonly execute: () => Promise<{ readonly result: unknown }>;
      }
    | undefined;
  /** The registry the driver probes into, which holds the host's Verify tools record. */
  readonly providerRuntimeRegistry?: ProviderRuntimeRegistry;
  /** The provider's persisted catalogue, which outlives the registry across a restart. */
  readonly providerCatalog?: ProviderCatalogSnapshot;
  readonly newThreadOfferIds?: () => ReadonlyArray<string>;
  readonly resolveExtensionSelectionContext?: (input: {
    readonly phase: "send" | "replay" | "resume" | "provider-handoff";
    readonly thread: ThreadWithoutFolder;
    readonly selections: ReadonlyArray<import("@octant/contracts/extensions").ExtensionSelection>;
  }) => Promise<{
    readonly selections: ReadonlyArray<import("@octant/contracts/extensions").ExtensionSelection>;
    readonly entries: ReadonlyArray<{
      readonly contextEntry: ReturnType<typeof decodeContextEntry>;
      readonly providerContext?: ProviderContextBlock;
    }>;
    readonly toolSet?: {
      readonly definitions: ReadonlyArray<{
        readonly name: string;
        readonly inputSchema: Record<string, unknown>;
      }>;
      readonly execute: (input: {
        readonly name: string;
        readonly inputJson: string;
        readonly signal?: AbortSignal;
      }) => Promise<{ readonly result: unknown; readonly isError?: boolean }>;
    };
  }>;
  readonly agentRuns?: {
    readonly getById: (
      runId: import("@octant/contracts").AgentRunId,
    ) => import("@octant/contracts").AgentRun | undefined;
    readonly resultText: (runId: import("@octant/contracts").AgentRunId) => string | undefined;
    readonly startedFromSideTask?: (run: import("@octant/contracts").AgentRun) => boolean;
  };
  readonly unfinishedWork?: FolderlessThreadServiceOptions["unfinishedWork"];
  readonly sideTaskReports?: {
    readonly reportsForParent: (
      parentThreadId: string,
    ) => ReadonlyArray<import("../sideTasks/sideTaskReportStore").SideTaskReportEntry>;
    readonly recordIngestion: () => boolean;
  };
  readonly helperQuestions?: FolderlessThreadServiceOptions["helperQuestions"];
  readonly gatherMultiModelRuntimeFacts?: (input: {
    readonly pool: import("@octant/contracts/multi-model-pool").MultiModelPool;
    readonly mode: import("@octant/contracts/thread-route").ThreadRoute;
    readonly activeHostId: import("@octant/contracts/host").HostId;
  }) => Promise<
    ReadonlyArray<import("@octant/domain/multi-model-pool-policy").MultiModelCandidateRuntimeFacts>
  >;
  readonly contextMaintenanceTimeoutMs?: number;
  readonly contextMaintenanceShutdownTimeoutMs?: number;
  readonly issueContext?: ConstructorParameters<typeof FolderlessThreadService>[0]["issueContext"];
  readonly linearIssueContext?: ConstructorParameters<
    typeof FolderlessThreadService
  >[0]["linearIssueContext"];
  /** How a new thread's inherited mark is recorded; defaults to the host's ingestion store. */
  readonly recordExternalContentIngestion?: RecordExternalContentIngestion;
  /** Whether Settings holds a model role a thread's agents could be routed by. */
  readonly helperModelRolesSetUp?: FolderlessThreadServiceOptions["helperModelRolesSetUp"];
}): {
  readonly connection: ReturnType<typeof openSqlite>;
  readonly dataDirectory: string;
  readonly persistence: PersistenceService;
  readonly ingestions: ExternalContentIngestionStore;
  readonly service: FolderlessThreadService;
  readonly attachmentStore: FolderlessAttachmentStore;
  readonly contextHarness: ContextHarnessService;
  readonly capacityScheduler: ProviderCapacityScheduler;
  readonly threadReservationIds: ReadonlyArray<string>;
  readonly fakeDriver: {
    readonly acquireInputs: ProviderAcquireInput[];
    readonly startedSessionIds: string[];
    readonly startInputs: Array<{
      readonly sessionId: string;
      readonly modelId: string;
      readonly modelOptionValues?: Readonly<Record<string, string>>;
    }>;
    readonly resumeInputs: Array<{
      readonly sessionId: string;
      readonly resumeCursor: { readonly driverKind: string; readonly value: string };
    }>;
    readonly sentTurns: Array<{
      readonly sessionId: string;
      readonly prompt: string;
      readonly context?: ReadonlyArray<{ readonly kind: string; readonly text: string }>;
      readonly attachments: ReadonlyArray<{
        readonly bytes: Uint8Array;
        readonly displayName: string;
      }>;
      readonly tools: ReadonlyArray<{ readonly name: string; readonly description?: string }>;
      readonly providerWebSearch?: { readonly withdrawAfterFirstStep: boolean };
    }>;
    readonly driver: ProviderDriver;
    readonly queue: Queue.Queue<never>;
  };
} {
  const dataDirectory =
    options?.reopenDirectory ?? mkdtempSync(join(tmpdir(), "octant-chat-service-"));
  if (!options?.reopenDirectory) directories.push(dataDirectory);
  const connection = openSqlite(join(dataDirectory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  const persistence = {
    dataDirectory,
    connection,
    journal,
    automationProjection: runtime.automationProjection,
    canvasProjection: runtime.canvasProjection,
    projections: runtime.projections,
    readShellSettings: () =>
      options?.textThreadsEnabled === undefined && options?.octantHarness === undefined
        ? undefined
        : {
            settings: {
              ...defaultShellSettings(),
              textThreadsEnabled: options.textThreadsEnabled?.current ?? true,
              ...(options.octantHarness === undefined
                ? {}
                : { octantHarness: defaultOctantHarnessSettings(options.octantHarness.current) }),
            },
            aggregateVersion: 1,
          },
    readWindowWorkspace: () => undefined,
    readWindowWorkspaces: () => [],
    readProject: (projectId: string) =>
      String(projectId) === ids.project
        ? {
            id: ids.project,
            type: "chat",
            title: "Memory project",
            lifecycle: "active",
            rank: "a0",
            version: 1,
            createdAt: now,
            updatedAt: now,
          }
        : undefined,
    readProjects: () => [],
    searchProjects: () => [],
    readMemoryEntry: () => undefined,
    readProjectMemory: (projectId: string) =>
      String(projectId) === ids.project
        ? {
            active: [
              {
                id: ids.memory,
                projectId: ids.project,
                kind: "fact",
                content: "Remember the launch date.",
                provenance: { kind: "user-authored" },
                author: { kind: "local-user", actorId: ids.actor },
                status: "active",
                version: 1,
                createdAt: now,
                updatedAt: now,
              },
            ],
            history: [],
          }
        : { active: [], history: [] },
    readProviderInstance: (instanceId: ProviderInstanceId) => {
      const id = String(instanceId);
      if (options?.missingProviderInstanceIds?.includes(id)) return undefined;
      return {
        id: decodeProviderInstanceId(id),
        displayName: "Fixture provider",
        driverKind: options?.driverKindFor?.(id) ?? "openai-compatible",
        enabled: options?.providerEnabledFor?.(id) ?? options?.providerEnabled ?? true,
        configuration: {},
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
    },
    readProviderInstances: () => [],
    ...(options?.providerCatalog === undefined
      ? {}
      : {
          readProviderCatalog: (instanceId: ProviderInstanceId) =>
            String(instanceId) === String(options.providerCatalog?.instanceId)
              ? options.providerCatalog
              : undefined,
        }),
    readProviderDefaults: () => ({
      defaultProviderInstanceId: ids.provider,
      version: 1 as AggregateVersion,
      updatedAt: now,
      permissionPersistence: { mode: "approval-gated" },
      ...(options?.agentEligibleDefaults === undefined
        ? {}
        : { agentEligibleModels: options.agentEligibleDefaults }),
    }),
    readFolderlessSettings: () => readFolderlessSettings(connection),
    readThreadWithoutFolder: (threadId: ThreadId) =>
      readFolderlessThreadView(connection, threadId)?.thread,
    readThreadsWithoutFolder: () => {
      const rows = connection
        .prepare(
          "SELECT thread_json FROM thread_projection WHERE stream = 'thread.text' AND lifecycle != 'deleted' ORDER BY updated_at DESC",
        )
        .all() as Array<{ readonly thread_json: string }>;
      return rows.map((row) => JSON.parse(row.thread_json));
    },
    readFolderlessThreadNavigation: (
      options?: Parameters<typeof readFolderlessThreadNavigation>[1],
    ) => readFolderlessThreadNavigation(connection, options),
    readArchivedThreadsWithoutFolder: (
      options: Parameters<typeof readArchivedThreadsWithoutFolder>[1],
    ) => readArchivedThreadsWithoutFolder(connection, options),
    readFolderlessThreadView: (threadId: ThreadId) =>
      readFolderlessThreadView(connection, threadId),
    readFolderlessThreadWindow: (
      threadId: ThreadId,
      request: Parameters<PersistenceService["readFolderlessThreadWindow"]>[1],
    ) => readFolderlessThreadWindow(connection, threadId, request),
    readFolderlessContent: (contentId: string) => readFolderlessContent(connection, contentId),
    readFolderlessAttempt: (attemptId: string) => readFolderlessAttempt(connection, attemptId),
    searchFolderlessThreads: (query: string) => searchFolderlessThreads(connection, query),
    searchFolderlessTranscript: (query: string, excludeThreadIds?: ReadonlySet<string>) =>
      searchFolderlessTranscript(connection, query, excludeThreadIds ?? new Set()),
    readPendingFolderlessPurges: () => readPendingFolderlessPurges(connection),
    status: () => ({ state: "current", integrity: "ok" }),
  } as unknown as PersistenceService;

  if (!options?.reopenDirectory && options?.seedSettings !== false) {
    journal.append({
      aggregate: { aggregateType: "text-settings", aggregateId: FOLDERLESS_SETTINGS_AGGREGATE_ID },
      expectedVersion: 0,
      events: [
        {
          eventId: crypto.randomUUID(),
          eventName: "text.settings-updated@1",
          eventVersion: 1,
          correlationId: ids.correlation,
          actor: { kind: "system", actorId: ids.actor },
          occurredAt: now,
          payload: { kind: "settings-updated", settings: options?.settings ?? settings() },
        },
      ],
    });
  }

  const acquireInputs: ProviderAcquireInput[] = [];
  const startedSessionIds: string[] = [];
  const startInputs: Array<{
    readonly sessionId: string;
    readonly modelId: string;
    readonly modelOptionValues?: Readonly<Record<string, string>>;
  }> = [];
  const resumeInputs: Array<{
    readonly sessionId: string;
    readonly resumeCursor: { readonly driverKind: string; readonly value: string };
  }> = [];
  const sentTurns: Array<{
    readonly sessionId: string;
    readonly prompt: string;
    readonly context?: ReadonlyArray<{ readonly kind: string; readonly text: string }>;
    readonly attachments: ReadonlyArray<{
      readonly bytes: Uint8Array;
      readonly displayName: string;
    }>;
    readonly tools: ReadonlyArray<{ readonly name: string; readonly description?: string }>;
    readonly providerWebSearch?: { readonly withdrawAfterFirstStep: boolean };
  }> = [];
  const queue = Effect.runSync(Queue.unbounded<never>());
  const connectionDriver = {
    subscribe: Effect.succeed(Stream.fromQueue(queue)),
    start: (input: {
      readonly sessionId: string;
      readonly modelId: string;
      readonly modelOptionValues?: Readonly<Record<string, string>>;
    }) =>
      Effect.sync(() => {
        startedSessionIds.push(input.sessionId);
        startInputs.push(input);
        return {
          sessionId: input.sessionId,
          resumeCursor: {
            driverKind: "openai-compatible" as const,
            value: `session-${input.sessionId}`,
          },
        };
      }),
    resume: (input: {
      readonly sessionId: string;
      readonly resumeCursor: { readonly driverKind: string; readonly value: string };
    }) =>
      Effect.sync(() => {
        resumeInputs.push(input);
        // Real drivers (Codex/Claude) only re-establish the session and return
        // a handle; they emit no terminal events from resume alone. Events come
        // from send.
        return { sessionId: input.sessionId, resumeCursor: input.resumeCursor };
      }),
    send: (input: {
      readonly sessionId: string;
      readonly prompt: string;
      readonly context?: ReadonlyArray<{ readonly kind: string; readonly text: string }>;
      readonly attachments: ReadonlyArray<{
        readonly bytes: Uint8Array;
        readonly displayName: string;
      }>;
      readonly tools: ReadonlyArray<{ readonly name: string; readonly description?: string }>;
      readonly providerWebSearch?: { readonly withdrawAfterFirstStep: boolean };
    }) =>
      Effect.gen(function* () {
        sentTurns.push(input);
        if (options?.toolRequest !== undefined) {
          yield* Queue.offer(queue, {
            kind: "tool-request",
            sessionId: input.sessionId,
            requestId: "fixture-tool",
            toolName: options.toolRequest.name,
            inputJson: options.toolRequest.inputJson,
          } as never);
        }
        const planned = options?.turnOutcome ?? "completed";
        const outcome = typeof planned === "function" ? planned(sentTurns.length - 1) : planned;
        if (outcome === "waiting") {
          yield* Queue.offer(queue, { kind: "waiting", sessionId: input.sessionId } as never);
          return;
        }
        if (outcome === "limited") {
          return yield* Effect.fail({
            category: "rate-limited",
            message: "The provider's usage window is spent.",
            usageLimit: {
              kind: "exhausted",
              ...(options?.usageLimitResetsAt === undefined
                ? {}
                : { resetsAt: options.usageLimitResetsAt }),
            },
          } as never);
        }
        if (outcome === "failed") {
          return yield* Effect.fail({
            category: "unavailable",
            message: "The provider dropped the request.",
          } as never);
        }
        if (outcome === "interrupted") {
          yield* Queue.offer(queue, {
            kind: "interrupted",
            sessionId: input.sessionId,
            message: "checkpoint",
          } as never);
          return;
        }
        for (const text of options?.responseFragments ?? ["Fixture response"]) {
          yield* Queue.offer(queue, {
            kind: "text-delta",
            sessionId: input.sessionId,
            text,
          } as never);
        }
        const finish = options?.finishResponse;
        if (finish !== undefined) yield* Effect.promise(() => finish);
        yield* Queue.offer(queue, { kind: "completed", sessionId: input.sessionId } as never);
      }),
    interrupt: () => Effect.void,
    stop: () => Effect.void,
    answerApproval: () => Effect.void,
    answerUserInput: () => Effect.void,
    answerTool: () => Effect.void,
  };
  const probe = options?.probe ?? probeFixture();
  const makeDriver = (native: boolean) =>
    withProbe(
      options?.driver ??
        ({
          ...(native
            ? { conversationOwnership: "provider" }
            : options?.resumableHostConversation === true
              ? { conversationOwnership: "host-resumable" }
              : {}),
          ...(options?.toolCatalogContinuation === undefined
            ? {}
            : { toolCatalogContinuation: options.toolCatalogContinuation }),
          acquire: (input: ProviderAcquireInput) => {
            acquireInputs.push(input);
            return Effect.succeed(connectionDriver);
          },
          ...(options?.contextFacts === undefined ? {} : { contextFacts: options.contextFacts }),
        } as unknown as ProviderDriver),
      probe,
      options?.probeFor,
    );
  const driver = makeDriver(options?.nativeConversation === true);
  const nativeDriver = options?.nativeConversationFor === undefined ? driver : makeDriver(true);
  const hostDriver = options?.nativeConversationFor === undefined ? driver : makeDriver(false);
  const driverFor = (providerInstanceId: string) =>
    options?.nativeConversationFor === undefined
      ? driver
      : options.nativeConversationFor(providerInstanceId)
        ? nativeDriver
        : hostDriver;

  const contextHarness = new ContextHarnessService({
    persistence,
    uuid: () => crypto.randomUUID(),
    clock: () => now,
  });
  const capacityScheduler = makeProviderCapacityScheduler({
    now: () => Date.parse(now),
    random: () => 0.5,
    maxRetryJitterMs: 0,
    ambiguousReservationTtlMs: 60_000,
  });
  const threadReservationIds: string[] = [];
  const submitCapacity = capacityScheduler.submit.bind(capacityScheduler);
  capacityScheduler.submit = (request) => {
    if (request.origin === "thread") threadReservationIds.push(String(request.reservationId));
    return submitCapacity(request);
  };
  const researchRouter = new ResearchRouter({
    webSearch: { search: async () => ({ query: "x", backend: "searxng", results: [] }) },
  });
  const threadWork = new ThreadWorkService({
    persistence,
    uuid: () => crypto.randomUUID(),
    clock: () => now,
  });

  const attachmentStore = new FolderlessAttachmentStore(
    join(dataDirectory, options?.attachmentSubdirectory ?? ""),
  );
  const ingestions = new ExternalContentIngestionStore({
    journal,
    connection,
    uuid: () => crypto.randomUUID(),
    clock: () => now,
    actor: Schema.decodeUnknownSync(EventActor)({ kind: "system", actorId: ids.actor }),
  });
  const service = new FolderlessThreadService({
    ...(options?.webSearchReady === undefined ? {} : { webSearchReady: options.webSearchReady }),
    ...(options?.onUsageLimitHandedOff === undefined
      ? {}
      : { onUsageLimitHandedOff: options.onUsageLimitHandedOff }),
    ...(options?.nativeHarness === undefined ? {} : { nativeHarness: options.nativeHarness }),
    ...(options?.runtimeScratch === undefined ? {} : { runtimeScratch: options.runtimeScratch }),
    ...(options?.describeImages === undefined ? {} : { describeImages: options.describeImages }),
    ...(options?.verifyModelToolsOnFirstUse === undefined
      ? {}
      : { verifyModelToolsOnFirstUse: options.verifyModelToolsOnFirstUse }),
    ...(options?.accountSessionCarrier === undefined
      ? {}
      : { accountSessionCarrier: options.accountSessionCarrier }),
    ...(options?.connectorHistory === undefined
      ? {}
      : { connectorHistory: options.connectorHistory }),
    ...(options?.inputTransfer === undefined
      ? {}
      : { conversationInputTransfer: options.inputTransfer(dataDirectory) }),
    recordExternalContentIngestion:
      options?.recordExternalContentIngestion ?? ((input) => ingestions.record(input)),
    ...(options?.liveTurns === undefined ? {} : { liveTurns: options.liveTurns }),
    ...(options?.stopConfirmationMs === undefined
      ? {}
      : { stopConfirmationMs: options.stopConfirmationMs }),
    ...(options?.awaitsHarnessApproval === undefined
      ? {}
      : { awaitsHarnessApproval: options.awaitsHarnessApproval }),
    ...(options?.beforeAttachmentPurge === undefined
      ? {}
      : { beforeAttachmentPurge: options.beforeAttachmentPurge }),
    attachmentStore,
    persistence,
    dataDirectory,
    uuid: () => crypto.randomUUID(),
    clock: options?.clock ?? (() => now),
    driver: (providerInstanceId) => {
      const refusal = options?.refuseDriverFor?.(String(providerInstanceId));
      if (refusal !== undefined) throw refusal;
      return driverFor(String(providerInstanceId));
    },
    contextHarness,
    capacityScheduler,
    researchRouter,
    threadWork,
    turnTimeoutMs: 5_000,
    ...(options?.contextMaintenanceTimeoutMs === undefined
      ? {}
      : { contextMaintenanceTimeoutMs: options.contextMaintenanceTimeoutMs }),
    ...(options?.contextMaintenanceShutdownTimeoutMs === undefined
      ? {}
      : { contextMaintenanceShutdownTimeoutMs: options.contextMaintenanceShutdownTimeoutMs }),
    ...(options?.hiddenThreadIds === undefined ? {} : { hiddenThreadIds: options.hiddenThreadIds }),
    ...(options?.navigatorThreadId === undefined
      ? {}
      : { navigatorThreadId: options.navigatorThreadId }),
    ...(options?.octantInstructionBlocks === undefined
      ? {}
      : { octantInstructionBlocks: options.octantInstructionBlocks }),
    ...(options?.personMemoryBlock === undefined
      ? {}
      : { personMemoryBlock: options.personMemoryBlock }),
    ...(options?.markTurnTyped === undefined ? {} : { markTurnTyped: options.markTurnTyped }),
    ...(options?.admitPrompt === undefined ? {} : { admitPrompt: options.admitPrompt }),
    ...(options?.resolveSideChatReturns === undefined
      ? {}
      : { resolveSideChatReturns: options.resolveSideChatReturns }),
    ...(options?.resolveSideChatSourceContext === undefined
      ? {}
      : { resolveSideChatSourceContext: options.resolveSideChatSourceContext }),
    ...(options?.resolveThreadMentionContext === undefined
      ? {}
      : { resolveThreadMentionContext: options.resolveThreadMentionContext }),
    ...(options?.resolveAppManagedTools === undefined
      ? {}
      : { resolveAppManagedTools: options.resolveAppManagedTools }),
    ...(options?.resolveComputerUseTools === undefined
      ? {}
      : { resolveComputerUseTools: options.resolveComputerUseTools }),
    ...(options?.resolveHostRunTools === undefined
      ? {}
      : { resolveHostRunTools: options.resolveHostRunTools }),
    ...(options?.resolveExtensionSelectionContext === undefined
      ? {}
      : { resolveExtensionSelectionContext: options.resolveExtensionSelectionContext }),
    ...(options?.newThreadOfferIds === undefined
      ? {}
      : { newThreadOfferIds: options.newThreadOfferIds as never }),
    ...(options?.providerRuntimeRegistry === undefined
      ? {}
      : { providerRuntimeRegistry: options.providerRuntimeRegistry }),
    ...(options?.gatherMultiModelRuntimeFacts === undefined
      ? {}
      : { gatherMultiModelRuntimeFacts: options.gatherMultiModelRuntimeFacts }),
    ...(options?.agentRuns === undefined ? {} : { agentRuns: options.agentRuns }),
    ...(options?.sideTaskReports === undefined ? {} : { sideTaskReports: options.sideTaskReports }),
    ...(options?.helperQuestions === undefined ? {} : { helperQuestions: options.helperQuestions }),
    ...(options?.unfinishedWork === undefined ? {} : { unfinishedWork: options.unfinishedWork }),
    ...(options?.issueContext === undefined ? {} : { issueContext: options.issueContext }),
    ...(options?.linearIssueContext === undefined
      ? {}
      : { linearIssueContext: options.linearIssueContext }),
    ...(options?.helperModelRolesSetUp === undefined
      ? {}
      : { helperModelRolesSetUp: options.helperModelRolesSetUp }),
  });

  return {
    connection,
    dataDirectory,
    persistence,
    ingestions,
    service,
    attachmentStore,
    contextHarness,
    capacityScheduler,
    threadReservationIds,
    fakeDriver: {
      acquireInputs,
      startedSessionIds,
      startInputs,
      resumeInputs,
      sentTurns,
      driver,
      queue,
    },
  };
}

async function until(
  predicate: () => boolean,
  options: { readonly timeoutMs?: number; readonly intervalMs?: number } = {},
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? 5_000;
  const intervalMs = options.intervalMs ?? 10;
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error("Timed out waiting for condition.");
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/**
 * The turn runner releases its provider slot in a scope finalizer that runs
 * after the attempt is persisted. Wait for the latest thread reservation to
 * reach a terminal state instead of sleeping before the next send asks the
 * scheduler for capacity.
 */
async function untilThreadSlotReleased(fixture: {
  readonly capacityScheduler: ProviderCapacityScheduler;
  readonly threadReservationIds: ReadonlyArray<string>;
}): Promise<void> {
  const reservationId = fixture.threadReservationIds.at(-1);
  if (reservationId === undefined) throw new Error("No thread reservation was submitted.");
  await until(() => {
    const reservation = fixture.capacityScheduler.getReservation(
      reservationId as CapacityReservationId,
    );
    return (
      reservation === undefined ||
      reservation.state === "released" ||
      reservation.state === "reconciled"
    );
  });
}

interface SentTurn {
  readonly sessionId?: string;
  readonly prompt: string;
  readonly context?: ReadonlyArray<{ readonly kind: string; readonly text: string }>;
}

/** The fixed opening of the maintenance instruction the summary generator sends. */
const MAINTENANCE_PROMPT_PREFIX = "Summarize the conversation excerpts";

/**
 * A driver for the compaction tests: it reports usage on every turn, so each
 * finished turn reconciles its capacity reservation and the maintenance request
 * that follows can be admitted instead of queueing behind an unreconciled slot.
 * Each acquire owns its event queue, the way a real connection does.
 *
 * A maintenance request is answered with a summary that names the turns its
 * excerpts came from, so a test can tell which conversation a reused summary
 * would restate — an ordinary reply could not be told apart from a live turn.
 * Each ordinary reply is numbered for the same reason: two identical replies
 * cannot be told apart in a request that carries one of them.
 */
function compactionDriver(
  sent: Array<SentTurn>,
  options?: {
    readonly wedgeMaintenanceSend?: boolean;
    readonly wedgeMaintenanceStop?: boolean;
    /**
     * What the provider reports the summary cost, which is what the harness
     * plans the summary at. A summary the provider reports as nearly as large
     * as the material it replaced is what makes the replan drop it again.
     */
    readonly maintenanceOutputTokens?: number;
    /** Keeps durable sessions a new message continues, as Octant Harness does. */
    readonly resumable?: boolean;
  },
): ProviderDriver {
  let replies = 0;
  const resumeCursor = (sessionId: string) => ({
    driverKind: "openai-compatible" as const,
    value: `session-${sessionId}`,
  });
  return {
    ...(options?.resumable === true ? { conversationOwnership: "host-resumable" } : {}),
    acquire: () =>
      Effect.sync(() => {
        const queue = Effect.runSync(Queue.unbounded<never>());
        let maintenanceSession: string | undefined;
        return {
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.succeed({
              sessionId: input.sessionId,
              ...(options?.resumable === true
                ? { resumeCursor: resumeCursor(input.sessionId) }
                : {}),
            }),
          resume: (input: { readonly sessionId: string }) =>
            Effect.succeed({
              sessionId: input.sessionId,
              resumeCursor: resumeCursor(input.sessionId),
            }),
          send: (input: {
            readonly sessionId: string;
            readonly prompt: string;
            readonly context?: ReadonlyArray<{ readonly kind: string; readonly text: string }>;
          }) =>
            Effect.suspend(() => {
              sent.push({
                sessionId: input.sessionId,
                prompt: input.prompt,
                ...(input.context ? { context: input.context } : {}),
              });
              const maintenance = input.prompt.startsWith(MAINTENANCE_PROMPT_PREFIX);
              if (maintenance) maintenanceSession = input.sessionId;
              if (maintenance && options?.wedgeMaintenanceSend === true) return Effect.never;
              if (!maintenance) replies += 1;
              const reply = `Fixture response ${replies}`;
              return Effect.gen(function* () {
                yield* Queue.offer(queue, {
                  kind: "text-delta",
                  sessionId: input.sessionId,
                  text: maintenance ? compactedSummaryText(input.prompt) : reply,
                } as never);
                yield* Queue.offer(queue, {
                  kind: "usage",
                  sessionId: input.sessionId,
                  inputTokens: 10,
                  outputTokens:
                    maintenance && options?.maintenanceOutputTokens !== undefined
                      ? options.maintenanceOutputTokens
                      : 5,
                } as never);
                yield* Queue.offer(queue, {
                  kind: "completed",
                  sessionId: input.sessionId,
                } as never);
              });
            }),
          interrupt: () => Effect.void,
          stop: (session: string) =>
            Effect.suspend(() =>
              options?.wedgeMaintenanceStop === true && session === maintenanceSession
                ? Effect.never
                : Effect.void,
            ),
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        };
      }),
  } as unknown as ProviderDriver;
}

/**
 * A driver whose first reply writes text and then fails, and which answers
 * every later send normally.
 *
 * It reproduces the turn a thread must not brief itself on: the fragment stays
 * journaled against a `failed` attempt, so a retry leaves the turn holding both
 * the abandoned text and the real answer. Maintenance requests are answered the
 * way `compactionDriver` answers them, so a plan that compacts under budget
 * pressure can be told apart from one that did not need to.
 */
function abandonedReplyDriver(
  sent: Array<SentTurn>,
  texts: { readonly abandoned: string; readonly answer: string },
): ProviderDriver {
  let sends = 0;
  return {
    acquire: () =>
      Effect.sync(() => {
        const queue = Effect.runSync(Queue.unbounded<never>());
        return {
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.succeed({ sessionId: input.sessionId }),
          send: (input: {
            readonly sessionId: string;
            readonly prompt: string;
            readonly context?: ReadonlyArray<{ readonly kind: string; readonly text: string }>;
          }) =>
            Effect.gen(function* () {
              sent.push({
                prompt: input.prompt,
                ...(input.context ? { context: input.context } : {}),
              });
              sends += 1;
              const emit = (event: Record<string, unknown>) =>
                Queue.offer(queue, { sessionId: input.sessionId, ...event } as never);
              if (sends === 1) {
                yield* emit({ kind: "text-delta", text: texts.abandoned });
                yield* emit({ kind: "usage", inputTokens: 10, outputTokens: 5 });
                yield* emit({
                  kind: "failed",
                  failure: { category: "provider-failed", message: "boom" },
                });
                return;
              }
              yield* emit({
                kind: "text-delta",
                text: input.prompt.startsWith(MAINTENANCE_PROMPT_PREFIX)
                  ? compactedSummaryText(input.prompt)
                  : texts.answer,
              });
              yield* emit({ kind: "usage", inputTokens: 10, outputTokens: 5 });
              yield* emit({ kind: "completed" });
            }),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        };
      }),
  } as unknown as ProviderDriver;
}

/**
 * A driver whose reply stops mid-turn to ask the person a two-question set,
 * and which continues only once both are answered on the same session — the
 * way a provider that asks a set receives it: one reply carrying every
 * answer. Reproduces the exchange the transcript must keep: the text before
 * the questions, each question with its place in the set, and the reply that
 * grows from the answers.
 */
function questionDriver(
  sent: Array<SentTurn>,
  answered: Array<{ requestId: string; answer: string }> = [],
  acknowledgement?: Promise<void>,
): ProviderDriver {
  return {
    acquire: () =>
      Effect.sync(() => {
        const queue = Effect.runSync(Queue.unbounded<never>());
        let sessionId = "";
        const emit = (event: Record<string, unknown>) =>
          Queue.offer(queue, { sessionId, ...event } as never);
        return {
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.sync(() => {
              sessionId = input.sessionId;
              return { sessionId: input.sessionId };
            }),
          send: (input: { readonly prompt: string }) =>
            Effect.gen(function* () {
              sent.push({ prompt: input.prompt });
              yield* emit({ kind: "text-delta", text: "Let me check." });
              yield* emit({
                kind: "user-input-request",
                requestId: "q-first",
                prompt: "How should I proceed?",
                options: [{ label: "Yes" }, { label: "No" }],
                questionIndex: 1,
                questionCount: 2,
              });
              yield* emit({
                kind: "user-input-request",
                requestId: "q-second",
                prompt: "Mark it resolved?",
                options: [{ label: "Resolve" }, { label: "Leave open" }],
                questionIndex: 2,
                questionCount: 2,
              });
            }),
          answerUserInput: (input: { readonly requestId: string; readonly answer: string }) =>
            Effect.gen(function* () {
              answered.push(input);
              if (acknowledgement) yield* Effect.promise(() => acknowledgement);
              if (answered.length < 2) return;
              yield* emit({ kind: "text-delta", text: " Continuing." });
              yield* emit({ kind: "completed" });
            }),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerTool: () => Effect.void,
        };
      }),
  } as unknown as ProviderDriver;
}

/** Asks a plain question, then one that wants a secret, and finishes once both are answered. */
function questionSequenceDriver(
  answered: Array<{ requestId: string; answer: string }>,
  questions: ReadonlyArray<Record<string, unknown>>,
): ProviderDriver {
  return {
    acquire: () =>
      Effect.sync(() => {
        const queue = Effect.runSync(Queue.unbounded<never>());
        let sessionId = "";
        const emit = (event: Record<string, unknown>) =>
          Queue.offer(queue, { sessionId, ...event } as never);
        return {
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.sync(() => {
              sessionId = input.sessionId;
              return { sessionId: input.sessionId };
            }),
          send: () =>
            Effect.gen(function* () {
              yield* emit({ kind: "text-delta", text: "Connecting." });
              for (const question of questions)
                yield* emit({ kind: "user-input-request", options: [], ...question });
            }),
          answerUserInput: (input: { readonly requestId: string; readonly answer: string }) =>
            Effect.gen(function* () {
              answered.push({ requestId: input.requestId, answer: input.answer });
              if (answered.length < questions.length) return;
              yield* emit({ kind: "text-delta", text: " Connected." });
              yield* emit({ kind: "completed" });
            }),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerTool: () => Effect.void,
        };
      }),
  } as unknown as ProviderDriver;
}

/**
 * The conversation a snapshot's plan says its turn sends, keyed by the opening
 * of the material — which is exactly how the manifest labels an entry.
 *
 * The plan is this turn's durable record of the request, so a block with no
 * kept entry behind it, or a kept entry with no block, is the journal
 * describing a request that was never made. A summary entry is keyed by the
 * text it carries rather than its fixed label, because the text is what the
 * provider receives. These fixtures carry no workspace context that renders as
 * a message, so conversation entries account for every message block sent.
 */
function plannedConversationKeys(
  snapshot: ContextInspectorSnapshot,
  summaryContent: (summaryId: ContextSummaryId) => string | undefined,
): ReadonlyArray<string> {
  const entryById = new Map(
    snapshot.next.manifest.entries.map((entry) => [String(entry.id), entry]),
  );
  return snapshot.next.plan.entries
    .flatMap((planEntry) => {
      const entry = entryById.get(String(planEntry.entryId));
      if (entry === undefined || entry.category !== "conversation") return [];
      if (planEntry.state !== "included" && planEntry.state !== "cached") return [];
      const text =
        entry.source.kind === "summary"
          ? summaryContent(decodeContextSummaryId(entry.source.referenceId))
          : entry.label;
      return text === undefined ? [] : [conversationKey(text)];
    })
    .toSorted();
}

function dispatchedConversationKeys(
  context: ReadonlyArray<{ readonly kind: string; readonly text: string }> | undefined,
): ReadonlyArray<string> {
  return (context ?? [])
    .filter(
      (block) =>
        block.kind === "user-message" ||
        block.kind === "assistant-message" ||
        block.kind === "conversation-summary",
    )
    .map((block) => conversationKey(block.text))
    .toSorted();
}

/** A context entry's label is the first 64 characters of its material. */
function conversationKey(text: string): string {
  return text.slice(0, 64).trim();
}

function compactedSummaryText(prompt: string): string {
  const labels = [
    ...new Set([...prompt.matchAll(/Turn (\d+):/g)].map((match) => `Turn ${match[1]}`)),
  ];
  return `Compacted: ${labels.join(", ")}`;
}

/** Context facts small enough that a few long turns no longer fit one request. */
function compactionContextFacts(
  probe: ProviderProbeResult,
  contextWindow = 1_200,
): ProviderDriver["contextFacts"] {
  return {
    observeModelLimits: () =>
      Effect.succeed([
        {
          providerInstanceId: probe.instanceId,
          modelId: probe.models[0]!.id,
          contextWindow,
          reasoning: "included",
          source: "runtime-reported",
          confidence: "high",
          observedAt: probe.observedAt,
        },
      ]),
    observeServiceLimits: () =>
      Effect.succeed(
        decodeProviderServiceLimits({
          providerInstanceId: probe.instanceId,
          scope: "provider-instance",
          requests: { status: "unavailable" },
          tokens: { status: "unavailable" },
          concurrency: { status: "unavailable" },
          retry: { status: "inactive" },
          quota: "unknown",
          source: "runtime-reported",
          confidence: "medium",
          updatedAt: probe.observedAt,
        }),
      ),
  } as unknown as ProviderDriver["contextFacts"];
}

function countRows(
  connection: { prepare: (sql: string) => { get: (...args: unknown[]) => unknown } },
  sql: string,
  ...args: unknown[]
): number {
  const row = connection.prepare(sql).get(...args) as { readonly count: number } | undefined;
  return row?.count ?? 0;
}

function authoritativeExtensionSnapshot(
  componentDesired = true,
  componentKind: "skill-instructions" | "mcp-tool" = "skill-instructions",
): ExtensionSnapshot {
  return {
    sequence: 12,
    snapshotAt: now,
    packages: [
      {
        extensionId: "30000000-0000-4000-8000-000000000001",
        packageId: "31000000-0000-4000-8000-000000000001",
        slug: "generic-build",
        displayName: "Generic build",
        stateVersion: 4,
        version: "1.2.3",
        digest: `sha256:${"a".repeat(64)}`,
        source: { kind: "catalog", catalogId: "octant", entryId: "generic-build" },
        compatibility: {
          platforms: ["macos"],
          modes: ["chat"],
          providerFamilies: ["openai-compatible"],
        },
        activation: extensionActivation(false),
        components: [
          {
            component: {
              id: componentKind === "skill-instructions" ? "instructions" : "execute",
              kind: componentKind,
              displayName: "Generic build guidance",
              declaredCapabilities:
                componentKind === "skill-instructions" ? ["instructions"] : ["mcp"],
              ...(componentKind === "skill-instructions"
                ? { contentReference: "content:instructions" }
                : {}),
            },
            activation: extensionActivation(componentDesired),
            effectiveState: componentDesired
              ? { kind: "effective" }
              : { kind: "blocked", reason: "component-disabled" },
          },
        ],
        diagnostics: [],
      },
    ],
    skills: [],
    collisions: [],
  } as never;
}

function extensionActivation(componentDesired: boolean) {
  return {
    installed: true,
    trusted: true,
    pluginDesired: true,
    componentDesired,
    compatible: true,
    policyAllowed: true,
    quarantined: false,
    draining: false,
    broken: false,
    unavailable: false,
    interrupted: false,
    waiting: false,
  };
}

function genericFolderlessStream(text: string): Response {
  const body = [
    {
      id: "chatcmpl_generic",
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }],
    },
    {
      id: "chatcmpl_generic",
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    },
    "[DONE]",
  ]
    .map((value) => `data: ${typeof value === "string" ? value : JSON.stringify(value)}\n\n`)
    .join("");
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

/**
 * The native harness composition as the host wires it for a provider whose own
 * search Octant can name, reading each thread's taint from `tainted`.
 */
function providerSearchComposition(tainted: ReadonlySet<string>) {
  const granted = {
    hostId: "00000000-0000-4000-8000-0000000000aa",
    mode: "chat",
    providerInstanceId: "00000000-0000-4000-8000-0000000000ee",
    extension: { kind: "core" },
  } as unknown as ToolActionAuthority;
  return createNativeHarnessComposition({
    isChildAuthorityCurrent: () => true,
    authority: {
      resolve: () => granted,
      service: new ToolCallAuthorityService({
        resolveGrantedAuthority: () => granted,
        resolveLiveFacts: () => ({
          providerAppManagedTools: "supported",
          host: { computerUseEnabled: false },
          executionPolicy: "approval-gated",
          approvalSatisfied: false,
          externalContentIngested: false,
        }),
      }),
    },
    isHarnessProvider: () => true,
    hostId: granted.hostId,
    readThreadTaint: (threadId) => tainted.has(threadId),
    providerWebSearchFacts: () => ({ origin: "anthropic-api", webSearchReady: false }),
    recordExternalContentIngestion: () => ({ kind: "ignored", reason: "not-tainting" }),
    uuid: () => "00000000-0000-4000-8000-000000000099",
    clock: () => "2026-11-15T00:00:00.000Z",
  });
}

describe("FolderlessThreadService", () => {
  it.each([false, true])(
    "handles title generation for a first-prompt retry with a later turn: %s",
    async (laterTurn) => {
      const titleFirstTurn = vi.fn(async () => undefined);
      const { service } = openFixture({
        turnOutcome: (index) => (index === 0 ? "failed" : "completed"),
        nativeHarness: {
          contextFor: () => [],
          turnStarted: () => undefined,
          turnCompleted: async () => undefined,
          titleFirstTurn,
        },
      });
      const windowId = decodeWindowId("84000000-0000-4000-8000-0000000000ff");
      const prompt = "Name the release preparation thread";
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: prompt,
      });
      if (created.kind !== "thread-created") throw new Error("Expected a text thread.");
      const threadId = created.thread.id;
      const sent = await service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId,
          expectedVersion: created.thread.version,
          prompt,
        },
        { windowId },
      );
      if (sent.kind !== "turn-created") throw new Error("Expected the first Chat turn.");
      expect(service.read(threadId).turns[0]?.attempts[0]?.outcome).toBe("failed");
      if (laterTurn) {
        await service.execute(
          {
            kind: THREAD_COMMAND.text.sendTurn,
            threadId,
            expectedVersion: service.read(threadId).thread.version,
            prompt: "Write the release notes",
          },
          { windowId },
        );
        expect(service.read(threadId).turns[1]?.attempts[0]?.outcome).toBe("completed");
      }
      expect(titleFirstTurn).not.toHaveBeenCalled();
      await service.execute(
        {
          kind: THREAD_COMMAND.text.retryTurn,
          threadId,
          expectedVersion: service.read(threadId).thread.version,
          turnId: sent.turn.id,
          attemptId: sent.turn.attempts[0]!.id,
        },
        { windowId },
      );
      if (laterTurn) expect(titleFirstTurn).not.toHaveBeenCalled();
      else expect(titleFirstTurn).toHaveBeenCalledExactlyOnceWith("chat", threadId, prompt);
    },
  );

  it("allows Google Antigravity on personal sign-in as a Chat provider fallback", async () => {
    const window = decodeWindowId("84000000-0000-4000-8000-000000000012");
    const fallbackProvider = "84000000-0000-4000-8000-000000000007";
    let fallbackProbes = 0;
    const { service } = openFixture({
      probe: probeFixture({ models: [] }),
      probeFor: (providerInstanceId) => {
        if (providerInstanceId !== fallbackProvider) return undefined;
        fallbackProbes += 1;
        return probeFixture({ instanceId: decodeProviderInstanceId(fallbackProvider) });
      },
      driverKindFor: (providerInstanceId) =>
        providerInstanceId === fallbackProvider ? "antigravity" : "openai-compatible",
      settings: {
        ...settings(),
        providerFallback: { providerInstanceId: fallbackProvider, modelId: "model-a" },
      } as FolderlessSettings,
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Fallback onto Antigravity",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const sent = await service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Keep going.",
      },
      { windowId: window },
    );
    expect(sent).toMatchObject({ kind: "turn-created" });
    expect(fallbackProbes).toBeGreaterThan(0);
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "completed",
    );
    expect(String(service.read(created.thread.id).turns[0]?.attempts[0]?.providerInstanceId)).toBe(
      fallbackProvider,
    );
  });

  it("allows host-initiated, coordinated, and person-initiated turns on a Google Antigravity personal sign-in thread", async () => {
    const window = decodeWindowId("84000000-0000-4000-8000-000000000011");
    const { service } = openFixture({ driverKindFor: () => "antigravity" });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Antigravity",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    for (const [index, context] of (
      [
        undefined,
        { windowId: ROUTINE_HOST_SCOPE_ID },
        { windowId: window, coordinationDepth: 1 },
        { windowId: window },
      ] as ReadonlyArray<Parameters<typeof service.execute>[1]>
    ).entries()) {
      const current = service.read(created.thread.id);
      await expect(
        service.execute(
          {
            kind: THREAD_COMMAND.text.sendTurn,
            threadId: created.thread.id,
            expectedVersion: current.thread.version,
            prompt: `Hello ${index}`,
          },
          context,
        ),
      ).resolves.toMatchObject({ kind: "turn-created" });
      await until(
        () => service.read(created.thread.id).turns[index]?.attempts[0]?.outcome === "completed",
      );
    }
  });

  it("keeps who sent a turn apart from the person's own, even where the person types the same words", async () => {
    const window = decodeWindowId("84000000-0000-4000-8000-000000000011");
    const { service } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Two senders",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const words = "Use the rounded totals.";
    const prompt = `Message from Chat thread "Budget":\n\n${words}`;
    const threadId = "84000000-0000-4000-8000-0000000000aa";
    const send = (context: Parameters<typeof service.execute>[1]) =>
      service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: created.thread.id,
          expectedVersion: service.read(created.thread.id).thread.version,
          prompt,
        },
        context,
      );
    await send({
      windowId: window,
      sender: {
        kind: "thread",
        threadId,
        textAt: { start: prompt.length - words.length, end: prompt.length },
      },
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "completed",
    );
    await send({ windowId: window });
    await until(
      () => service.read(created.thread.id).turns[1]?.attempts[0]?.outcome === "completed",
    );
    await expect(
      send({ windowId: window, sender: { kind: "thread", threadId: "no thread" } }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });

    const { turns } = service.read(created.thread.id);
    expect(turns.map((turn) => turn.sender)).toEqual([
      { kind: "thread", threadId, text: words },
      undefined,
    ]);
  });

  it("checks the thread's model for tools by itself before each sent turn, and sends the turn when the check fails", async () => {
    const order: Array<string> = [];
    const verifyModelToolsOnFirstUse = vi.fn(async () => {
      order.push("check");
      throw new Error("The endpoint did not answer.");
    });
    const { service, fakeDriver } = openFixture({ verifyModelToolsOnFirstUse });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "First use",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    expect(verifyModelToolsOnFirstUse).not.toHaveBeenCalled();

    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Hello",
    });
    order.push(`sent:${String(fakeDriver.sentTurns.length)}`);

    expect(sent).toMatchObject({ kind: "turn-created" });
    expect(verifyModelToolsOnFirstUse).toHaveBeenCalledExactlyOnceWith(
      created.thread.providerInstanceId,
      created.thread.modelId,
    );
    expect(order[0]).toBe("check");
  });

  it("ignores a Browser selection from an older draft and sends the folderless turn without Browser", async () => {
    const window = decodeWindowId("84000000-0000-4000-8000-000000000010");
    const { service, fakeDriver } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Browser in Chat",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const sent = await service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Open the docs",
        extensionSelections: [browserUseSelection("chat-browser-guidance")],
      },
      { windowId: window },
    );
    expect(sent).toMatchObject({ kind: "turn-created" });
    expect(fakeDriver.sentTurns[0]?.tools.map(({ name }) => name) ?? []).not.toContain(
      "octant_browser",
    );
    expect(JSON.stringify(fakeDriver.sentTurns[0]?.context)).not.toContain("octant_browser");
  });
  it("lets the paired browser that started a folderless turn see and cancel the image its model asks for", async () => {
    const profile = decodeProviderInstance({
      id: ids.provider,
      displayName: "Image fixture",
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: now,
      updatedAt: now,
      driverKind: "openai-image",
      configuration: {
        kind: "openai-image-http",
        modelAllowlist: ["fixture"],
        defaultModel: "fixture",
      },
    });
    const imageProfiles = {
      listInstances: () => [profile],
      readImageGenerationSettings: () => ({ customSources: [] }),
    };
    const waiting = new ServiceOfferService<ServiceOffer, ServiceOfferAnswer>(5, {
      uuid: () => crypto.randomUUID(),
      now: Date.now,
    });
    const offers = new ImageGenerationOfferService(waiting);
    const unexpected = vi.fn(async (): Promise<never> => {
      throw new Error("A cancelled offer cannot run an image job.");
    });
    const { service } = openFixture({
      toolRequest: { name: IMAGE_TOOL_NAME, inputJson: JSON.stringify({ prompt: "A lighthouse" }) },
      resolveAppManagedTools: ({ thread, windowId }) =>
        createThreadImageAgentTools({
          windowId,
          threadKind: "thread.text",
          scopeId: decodeImageGenerationScopeId(thread.id),
          offers,
          kept: {
            remembered: () => undefined,
            forget: async () => undefined,
            asksAgain: () => false,
          },
          jobs: {
            enqueue: unexpected,
            listByScope: () => [],
            whenTerminal: unexpected,
            readArtifact: unexpected,
          },
          listInstances: imageProfiles.listInstances,
          readImageGenerationCustomSources: () => [],
          readsImages: () => false,
        }),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Paired turn",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread");
    const windowAuthorityStore = new WindowAuthorityStore();
    const chat = createFolderlessThreadRouteHandler({ service, windowAuthorityStore });
    const offerRoute = createServiceOfferRouteHandler({
      offers: waiting,
      rules: {
        ...imageOfferDecisionRules(imageProfiles),
        ...videoOfferDecisionRules({}),
        transcribe: transcriptionDecision,
        narrate: narrationDecision,
      },
      authorizeScope: async (_scope, kind, id) =>
        kind === "thread.text" && service.read(decodeThreadId(id)).thread.lifecycle === "active",
      listImageProfiles: () => listEligibleImageProfiles([profile]),
      windowAuthorityStore,
      now: Date.now,
    });
    const dispatch = createAuthenticatedProductDispatch({
      dispatch: async (request) => (await chat(request)) ?? offerRoute(request),
    });
    const origin = "https://octant.example";
    const first = crypto.randomUUID() as DeviceId;
    const other = crypto.randomUUID() as DeviceId;
    const send = (deviceId: DeviceId, path: string, body?: object) =>
      dispatch({
        principal: createRemoteDevicePrincipal({
          deviceId,
          hostId: ids.project as StableHostId,
          sessionId: ids.memory as RemoteSessionId,
          capabilityDigest: "b".repeat(64),
          credentialGeneration: 1,
          origin,
          protocolVersion: 1,
          admittedBy: "host-person",
        }),
        abortSignal: new AbortController().signal,
        request: new Request(
          origin + path,
          body === undefined
            ? {}
            : {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(body),
              },
        ),
      });
    try {
      const turn = send(first, "/api/chat/commands", {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Draw a lighthouse",
      });
      const list = async (device: DeviceId) =>
        decodeServiceOffersResponse(
          await (
            await send(device, `/api/offers?threadKind=thread.text&scopeId=${created.thread.id}`)
          )?.json(),
        ).offers;
      await vi.waitFor(async () => expect(await list(first)).toHaveLength(1), { timeout: 10_000 });
      const [card] = await list(first);
      expect(card).toMatchObject({ kind: "generate", prompt: "A lighthouse" });
      expect(await list(other)).toEqual([]);
      const decision = { offerId: card?.offerId, decision: "cancel" };
      expect(await (await send(other, "/api/offers/decide", decision))?.json()).toEqual({
        kind: "offer-gone",
      });
      expect(await (await send(first, "/api/offers/decide", decision))?.json()).toEqual({
        kind: "offer-answered",
      });
      expect(await list(first)).toEqual([]);
      expect((await turn)?.status).toBe(200);
      expect(unexpected).not.toHaveBeenCalled();
    } finally {
      waiting.close();
    }
  });

  it("tells the model to deliver kept work as a Canvas only when Chat offers the Canvas tool", async () => {
    const window = decodeWindowId("84000000-0000-4000-8000-000000000013");
    const { service, fakeDriver } = openFixture({
      resolveAppManagedTools: (input) =>
        input.thread.title === "Artifact offered"
          ? {
              definitions: [{ name: "octant_canvas", inputSchema: { type: "object" } }],
              execute: async () => ({ result: {} }),
            }
          : undefined,
    });
    for (const title of ["Artifact offered", "No artifact"]) {
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title,
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      await service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: created.thread.id,
          expectedVersion: created.thread.version,
          prompt: "Write the memo",
        },
        { windowId: window },
      );
    }
    expect(fakeDriver.sentTurns[0]?.tools.map(({ name }) => name)).toContain("octant_canvas");
    expect(fakeDriver.sentTurns[0]?.context).toContainEqual({
      kind: "instructions",
      text: expect.stringContaining("as an Octant artifact with the octant_canvas"),
      tool: "octant_canvas",
    });
    expect(fakeDriver.sentTurns[1]?.tools.map(({ name }) => name)).not.toContain("octant_canvas");
    expect(JSON.stringify(fakeDriver.sentTurns[1]?.context)).not.toContain("octant_canvas");
  });

  it("gives a turn the host sends with no window the host-run Canvas, and none of the window's tools", async () => {
    const windowTools = vi.fn(() => ({
      definitions: [{ name: "octant_computer", inputSchema: { type: "object" } }],
      execute: async () => ({ result: {} }),
    }));
    const hostRunTools = vi.fn(() => ({
      definitions: [{ name: "octant_canvas", inputSchema: { type: "object" } }],
      execute: async () => ({ result: {} }),
    }));
    const { service, fakeDriver } = openFixture({
      resolveAppManagedTools: windowTools,
      resolveComputerUseTools: windowTools,
      resolveHostRunTools: hostRunTools,
    });
    for (const hostRun of [true, false]) {
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: hostRun ? "Routine run" : "No window",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      await service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: created.thread.id,
          expectedVersion: created.thread.version,
          prompt: "Write the weekly memo",
        },
        hostRun ? { hostRun: true } : {},
      );
    }
    const toolNames = fakeDriver.sentTurns.map((turn) => turn.tools.map(({ name }) => name));
    expect(toolNames[0]).toContain("octant_canvas");
    expect(toolNames[0]).not.toContain("octant_computer");
    expect(hostRunTools).toHaveBeenCalledTimes(1);
    expect(hostRunTools).toHaveBeenCalledWith(
      expect.objectContaining({ thread: expect.objectContaining({ title: "Routine run" }) }),
    );
    // A window-less send that is not the host's own takes nothing.
    expect(toolNames[1]).not.toContain("octant_canvas");
    expect(windowTools).not.toHaveBeenCalled();
  });

  it("offers Octant's tools only to a model the host verified, not one the driver's probe claims", async () => {
    const window = decodeWindowId("84000000-0000-4000-8000-000000000014");
    const claimed = probeFixture({
      capabilities: { ...probeFixture().capabilities, appManagedTools: "unsupported" },
      verifiedToolModelIds: [decodeProviderModelId("model-a")],
    });
    const canvasTool = () => ({
      definitions: [{ name: "octant_canvas", inputSchema: { type: "object" } }],
      execute: async () => ({ result: {} }),
    });
    const toolsSent = async (providerRuntimeRegistry?: ProviderRuntimeRegistry) => {
      const { service, fakeDriver } = openFixture({
        probe: claimed,
        resolveAppManagedTools: canvasTool,
        ...(providerRuntimeRegistry === undefined ? {} : { providerRuntimeRegistry }),
      });
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Claimed tools",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      await service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: created.thread.id,
          expectedVersion: created.thread.version,
          prompt: "Write the memo",
        },
        { windowId: window },
      );
      return fakeDriver.sentTurns[0]?.tools.map(({ name }) => name);
    };

    expect(await toolsSent()).not.toContain("octant_canvas");

    const verified = new ProviderRuntimeRegistry();
    verified.setObservedState(claimed);
    verified.setVerifiedToolModels(claimed.instanceId, [decodeProviderModelId("model-a")]);
    expect(await toolsSent(verified)).toContain("octant_canvas");
  });

  it("sends a provider's own slash command in Chat to the runtime, even one no list names", async () => {
    const window = decodeWindowId("84000000-0000-4000-8000-000000000016");
    const probe = probeFixture();
    const providerRuntimeRegistry = new ProviderRuntimeRegistry();
    providerRuntimeRegistry.setObservedState({ ...probe, commands: [{ name: "review" }] });
    const { service, fakeDriver } = openFixture({ probe, providerRuntimeRegistry });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Commands",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    // Unlisted here: the list may be another Project's, and the runtime judges it.
    await service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "/deploy now",
      },
      { windowId: window },
    );
    await vi.waitFor(() =>
      expect(fakeDriver.sentTurns.map((turn) => turn.prompt)).toEqual(["/deploy now"]),
    );
  });

  it("hands the provider Octant's artifact command only as the request it stands for, and refuses a bare one that opens the thread's artifact", async () => {
    let deck: { readonly canvasId: string; readonly title: string } | undefined;
    const { service, fakeDriver } = openFixture({
      admitPrompt: ({ prompt }) => admitComposerArtifactPrompt(prompt, () => deck),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Commands",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    // Sent straight to the host, as an API client or another device would.
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "/deck launch review",
      }),
    ).resolves.toMatchObject({ kind: "turn-created" });
    await vi.waitFor(() =>
      expect(fakeDriver.sentTurns.map((turn) => turn.prompt)).toEqual([
        "Make a slide deck in a new artifact: launch review",
      ]),
    );
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "completed",
    );

    deck = { canvasId: crypto.randomUUID(), title: "Launch review" };
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: service.read(created.thread.id).thread.version,
        prompt: "/deck",
      }),
    ).rejects.toMatchObject({
      failure: { category: "invalid", message: expect.stringContaining("“Launch review”") },
    });
    expect(fakeDriver.sentTurns).toHaveLength(1);
    expect(service.read(created.thread.id).turns).toHaveLength(1);
  });

  it("restores a model's Verify tools record from the catalogue after a restart, never from an invalidated one", async () => {
    const window = decodeWindowId("84000000-0000-4000-8000-000000000015");
    const unclaimed = probeFixture({
      capabilities: { ...probeFixture().capabilities, appManagedTools: "unsupported" },
    });
    const catalog = (invalidated: boolean) =>
      decodeProviderCatalogSnapshot({
        instanceId: unclaimed.instanceId,
        version: 2,
        models: unclaimed.models,
        manualModelOrder: [],
        verifiedToolModelIds: ["model-a"],
        invalidated,
        ...(invalidated
          ? { invalidatedAt: now, invalidationReason: "The endpoint address changed." }
          : {}),
        updatedAt: now,
      });
    // A fresh registry is what a restart leaves: no Verify tools record.
    const afterRestart = async (providerCatalog: ProviderCatalogSnapshot) => {
      const providerRuntimeRegistry = new ProviderRuntimeRegistry();
      const { service, fakeDriver } = openFixture({
        probe: unclaimed,
        providerCatalog,
        providerRuntimeRegistry,
        resolveAppManagedTools: () => ({
          definitions: [{ name: "octant_canvas", inputSchema: { type: "object" } }],
          execute: async () => ({ result: {} }),
        }),
      });
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "After restart",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      await service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: created.thread.id,
          expectedVersion: created.thread.version,
          prompt: "Write the memo",
        },
        { windowId: window },
      );
      return {
        tools: fakeDriver.sentTurns[0]?.tools.map(({ name }) => name),
        record: providerRuntimeRegistry
          .observedState(unclaimed.instanceId)
          ?.verifiedToolModelIds?.map(String),
      };
    };

    const restored = await afterRestart(catalog(false));
    expect(restored.tools).toContain("octant_canvas");
    expect(restored.record).toEqual(["model-a"]);

    const invalidated = await afterRestart(catalog(true));
    expect(invalidated.tools).not.toContain("octant_canvas");
    expect(invalidated.record ?? []).toEqual([]);
  });

  it("carries the Computer tool and its host line on a follow-up whose send has no chip", async () => {
    const window = decodeWindowId("84000000-0000-4000-8000-000000000012");
    const offered: string[] = [];
    const { service, fakeDriver } = openFixture({
      resolveComputerUseTools: () => {
        offered.push("offered");
        return {
          definitions: [{ name: "octant_computer", inputSchema: { type: "object" } }],
          execute: async () => ({ result: { kind: "apps", apps: [] } }),
        };
      },
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Computer without a chip",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const send = async (prompt: string, expectedVersion: number) =>
      service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: created.thread.id,
          expectedVersion: expectedVersion as never,
          prompt,
          // A Computer selection from a draft written before the tool was
          // offered is ignored rather than refused.
          extensionSelections: [computerUseSelection("older-draft")],
        },
        { windowId: window },
      );

    const sent = await send("Open Notes", Number(created.thread.version));
    expect(sent).toMatchObject({ kind: "turn-created" });
    await vi.waitFor(() => expect(fakeDriver.sentTurns).toHaveLength(1));
    expect(offered).toHaveLength(1);
    expect(fakeDriver.sentTurns[0]?.tools.map(({ name }) => name)).toContain("octant_computer");
    expect(
      (fakeDriver.sentTurns[0]?.context ?? []).filter(
        (block) => block.kind === "instructions" && block.text === COMPUTER_TOOL_HOST_LINE,
      ),
    ).toHaveLength(1);
  });

  it("offers no Computer tool on a runtime that carries no Octant tools", async () => {
    const window = decodeWindowId("84000000-0000-4000-8000-000000000015");
    const offered: string[] = [];
    const { service, fakeDriver } = openFixture({
      probe: probeFixture({
        capabilities: { ...probeFixture().capabilities, appManagedTools: "unsupported" },
      }),
      resolveComputerUseTools: () => {
        offered.push("offered");
        return {
          definitions: [{ name: "octant_computer", inputSchema: { type: "object" } }],
          execute: async () => ({ result: {} }),
        };
      },
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "No app tools",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    await service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Open Notes",
      },
      { windowId: window },
    );
    await vi.waitFor(() => expect(fakeDriver.sentTurns).toHaveLength(1));
    expect(offered).toEqual([]);
    expect(fakeDriver.sentTurns[0]?.tools.map(({ name }) => name) ?? []).not.toContain(
      "octant_computer",
    );
    expect(JSON.stringify(fakeDriver.sentTurns[0]?.context ?? [])).not.toContain("octant_computer");
  });

  it("honors a pre-admitted thread id for linked Chat creation", async () => {
    const { service } = openFixture();
    const threadId = "84000000-0000-4000-8000-000000000099" as ThreadId;

    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      threadId,
      hostId: "local",
      title: "Linked reviewer",
    });

    expect(created).toMatchObject({ kind: "thread-created", thread: { id: threadId } });
  });

  it("refuses to create a thread when promised GitHub issue context cannot be loaded", async () => {
    const { service, persistence } = openFixture({
      issueContext: {
        prepare: async () => ({
          status: "refused" as const,
          reason: "unauthorized" as const,
          message: "The selected GitHub issue could not be loaded. The thread was not created.",
        }),
        bindCreatedThread: vi.fn(),
        peekFramedForFirstTurn: vi.fn(),
        consumeFramedForFirstTurn: vi.fn(),
        takeFramedForFirstTurn: vi.fn(),
      },
    });

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "From an issue",
        issueContext: { owner: "octant", name: "octant", number: 7 },
      }),
    ).rejects.toMatchObject({
      failure: {
        category: "unauthorized",
        message: "The selected GitHub issue could not be loaded. The thread was not created.",
      },
    });
    expect(persistence.readThreadsWithoutFolder()).toEqual([]);
  });

  it("refuses to create a thread when promised Linear issue context cannot be loaded", async () => {
    const { service, persistence } = openFixture({
      linearIssueContext: {
        prepare: async () => ({
          status: "refused" as const,
          reason: "unauthorized" as const,
          message: "The selected Linear issue could not be loaded. The thread was not created.",
        }),
        bindCreatedThread: vi.fn(),
        peekFramedForFirstTurn: vi.fn(),
        consumeFramedForFirstTurn: vi.fn(),
        takeFramedForFirstTurn: vi.fn(),
      },
    });

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "From a Linear issue",
        linearIssueContext: { id: "11111111-1111-4111-8111-111111111111" },
      }),
    ).rejects.toMatchObject({
      failure: {
        category: "unauthorized",
        message: "The selected Linear issue could not be loaded. The thread was not created.",
      },
    });
    expect(persistence.readThreadsWithoutFolder()).toEqual([]);
  });

  it("still creates a thread when recording issue-context taint throws", async () => {
    const { service, persistence } = openFixture({
      issueContext: {
        prepare: async () => ({
          status: "ready" as const,
          host: "github.com",
          framed: { section: "workspace-context" as const, text: "framed" },
        }),
        bindCreatedThread: () => {
          throw new Error("taint journal failed");
        },
        peekFramedForFirstTurn: vi.fn(),
        consumeFramedForFirstTurn: vi.fn(),
        takeFramedForFirstTurn: vi.fn(),
      },
    });

    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "From an issue",
      issueContext: { owner: "octant", name: "octant", number: 7 },
    });
    expect(created.kind).toBe("thread-created");
    expect(persistence.readThreadsWithoutFolder()).toHaveLength(1);
  });

  it("hides Side Chat sidecar threads from bootstrap and search while keeping them readable", async () => {
    const hidden = new Set<string>();
    const { service } = openFixture({ hiddenThreadIds: () => hidden });
    const listed = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Release notes",
    });
    const sidecar = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Side Chat about Release notes",
    });
    if (listed.kind !== "thread-created" || sidecar.kind !== "thread-created") {
      throw new Error("Expected thread-created results.");
    }
    hidden.add(String(sidecar.thread.id));

    const bootstrap = await service.bootstrap();

    expect(bootstrap.threads.map((thread) => thread.title)).toEqual(["Release notes"]);
    expect(service.search("Side Chat")).toEqual([]);
    // The sidecar is unlisted, not unreadable: its own Side Chat tab opens it by id.
    expect(service.read(sidecar.thread.id).thread.title).toBe("Side Chat about Release notes");
  });

  it("pages archived threads newest first, leaving out active threads and hidden sidecars", async () => {
    const hidden = new Set<string>();
    let tick = 0;
    const { service } = openFixture({
      hiddenThreadIds: () => hidden,
      clock: () => new Date(Date.parse(now) + 1_000 * tick++).toISOString(),
    });
    const archive = async (title: string) => {
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title,
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      await service.execute({
        kind: THREAD_COMMAND.text.changeLifecycle,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        lifecycle: "archived",
      });
      return created.thread.id;
    };
    await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Still active",
    });
    const oldest = await archive("Oldest");
    const middle = await archive("Middle");
    const newest = await archive("Newest");
    hidden.add(String(await archive("Side Chat about Newest")));

    const pin = (threadId: ThreadId, pinned: boolean) =>
      service.execute({
        kind: THREAD_COMMAND.text.pin,
        threadId,
        pinned,
        expectedVersion: service.read(threadId).thread.version,
      });
    await pin(middle, true);
    const first = service.archivedThreads({ limit: 2 });
    expect(first.threads.map((thread) => thread.id)).toEqual([newest, middle]);
    expect(first.threads.every((thread) => thread.lifecycle === "archived")).toBe(true);
    expect(first.threads[0]?.version).toBe(service.read(newest).thread.version);
    expect(first.nextCursor).toBeDefined();

    await pin(middle, false);
    await pin(oldest, true);
    const second = service.archivedThreads({ limit: 2, before: first.nextCursor ?? "" });
    expect(second.threads.map((thread) => thread.id)).toEqual([oldest]);
    expect(second.threads[0]?.pinned).toBe(true);
    expect(service.archivedThreads({ limit: 3 }).threads.map((thread) => thread.id)).toEqual([
      newest,
      middle,
      oldest,
    ]);
    // An older host would already have shown the two pins before Newest.
    const legacy = `${service.read(newest).thread.updatedAt}|${newest}`;
    expect(service.archivedThreads({ limit: 2, before: legacy }).threads).toEqual([]);
    expect(second.nextCursor).toBeUndefined();
    // A last page that fills its limit exactly carries no cursor.
    expect(service.archivedThreads({ limit: 3 }).nextCursor).toBeUndefined();

    for (const refused of [{ limit: 0 }, { limit: 101 }, { limit: 2, before: "not-a-cursor" }]) {
      expect(() => service.archivedThreads(refused)).toThrow(FolderlessThreadServiceError);
    }
  });

  it("tells a compaction that a turn on an archived thread would be refused", async () => {
    const { service } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Quiet title",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    expect(service.turnStandingRefusal(created.thread.id)).toBeUndefined();

    await service.execute({
      kind: THREAD_COMMAND.text.changeLifecycle,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      lifecycle: "archived",
    });

    expect(service.turnStandingRefusal(created.thread.id)).toBe("project-unavailable");
  });

  it("finds a phrase that lives only in an archived message body", async () => {
    const { service } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Quiet title",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "The agent explained that migration in detail.",
    });
    const current = service.read(created.thread.id);
    await service.execute({
      kind: THREAD_COMMAND.text.changeLifecycle,
      threadId: created.thread.id,
      expectedVersion: current.thread.version,
      lifecycle: "archived",
    });

    expect(service.search("migration")).toEqual([]);
    const result = service.searchTranscript("migration");
    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]).toMatchObject({
      threadId: created.thread.id,
      title: "Quiet title",
      lifecycle: "archived",
    });
    expect(result.hits[0]?.snippet.toLowerCase()).toContain("migration");
    expect(result.hits[0]?.turnId).toBeDefined();
    expect(result.truncated).toBe(false);
  });

  it("never returns a hidden sidecar thread from transcript search", async () => {
    const hidden = new Set<string>();
    const { service } = openFixture({ hiddenThreadIds: () => hidden });
    const sidecar = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Ordinary title",
    });
    if (sidecar.kind !== "thread-created") throw new Error("Expected thread-created result.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: sidecar.thread.id,
      expectedVersion: sidecar.thread.version,
      prompt: "secret phrase only in this sidecar body",
    });
    hidden.add(String(sidecar.thread.id));

    expect(service.searchTranscript("secret phrase").hits).toEqual([]);
  });

  it("caps transcript search from visible matches after excluding hidden sidecars", async () => {
    const hidden = new Set<string>();
    const { service } = openFixture({ hiddenThreadIds: () => hidden });
    const visibleThreadIds: ThreadId[] = [];
    for (let index = 0; index < 55; index += 1) {
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: `Visible ${index}`,
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      visibleThreadIds.push(created.thread.id);
      await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: `needle phrase in visible thread ${index}`,
      });
    }
    for (let index = 0; index < 10; index += 1) {
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: `Hidden ${index}`,
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: `needle phrase in hidden thread ${index}`,
      });
      hidden.add(String(created.thread.id));
    }

    const result = service.searchTranscript("needle");
    expect(result.hits).toHaveLength(50);
    expect(
      result.hits.every((hit) => visibleThreadIds.some((id) => String(id) === hit.threadId)),
    ).toBe(true);
    expect(result.truncated).toBe(true);
  });

  it("refuses an overlong transcript search query", () => {
    const { service } = openFixture();
    expect(() => service.searchTranscript("x".repeat(201))).toThrow(FolderlessThreadServiceError);
  });

  it("carries the source thread's context on a sidecar's first ordinary send", async () => {
    const windowId = "84000000-0000-4000-8000-000000000099" as WindowId;
    const asked: Array<{ sidecarThreadId: string; windowId?: string }> = [];
    const { service, fakeDriver } = openFixture({
      resolveSideChatSourceContext: async (input) => {
        asked.push({
          sidecarThreadId: String(input.sidecarThreadId),
          ...(input.windowId === undefined ? {} : { windowId: String(input.windowId) }),
        });
        return {
          kind: "resolved",
          text: "Read-only context from other threads.\n\nReferenced thread: Release notes (chat, Recents)\nuser: ship the notes",
        };
      },
    });
    const sidecar = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Side Chat about Release notes",
    });
    if (sidecar.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: sidecar.thread.id,
        expectedVersion: sidecar.thread.version,
        prompt: "What is this thread about?",
      },
      { windowId },
    );

    expect(asked).toEqual([{ sidecarThreadId: String(sidecar.thread.id), windowId }]);
    expect(fakeDriver.sentTurns).toHaveLength(1);
    const contextText = (fakeDriver.sentTurns[0]?.context ?? [])
      .map((block) => block.text)
      .join("\n");
    expect(contextText).toContain("Referenced thread: Release notes");
    expect(contextText).toContain("ship the notes");
    // The sidecar asks an ordinary question; the source context is supplied by
    // the host, never smuggled into the prompt by the renderer.
    expect(fakeDriver.sentTurns[0]?.prompt).toBe("What is this thread about?");
  });

  it("refuses a sidecar send when its source thread is no longer readable", async () => {
    const { service, fakeDriver } = openFixture({
      resolveSideChatSourceContext: async () => ({ kind: "unreadable" }),
    });
    const sidecar = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Side Chat about Release notes",
    });
    if (sidecar.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await expect(
      service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: sidecar.thread.id,
          expectedVersion: sidecar.thread.version,
          prompt: "What is this thread about?",
        },
        { windowId: "84000000-0000-4000-8000-000000000099" as WindowId },
      ),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(fakeDriver.sentTurns).toHaveLength(0);
  });

  it("leaves an ordinary text thread's turn untouched by the Side Chat resolver", async () => {
    const { service, fakeDriver } = openFixture({
      // Undefined means "not a sidecar": an ordinary thread must not gain a
      // source-context block, and must not be refused.
      resolveSideChatSourceContext: async () => undefined,
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Release notes",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Draft the notes",
      },
      { windowId: "84000000-0000-4000-8000-000000000099" as WindowId },
    );

    expect(fakeDriver.sentTurns).toHaveLength(1);
    expect(
      (fakeDriver.sentTurns[0]?.context ?? []).map((block) => block.text).join("\n"),
    ).not.toContain("Referenced thread");
  });

  it("gives a Chat session your and its Project's instructions after Octant's own and before person memory", async () => {
    const { service, fakeDriver, contextHarness } = openFixture({
      nativeConversation: true,
      octantInstructionBlocks: () => [
        { kind: "person-instructions", key: "octant-person-instructions", text: "Use artifact." },
        { kind: "project-instructions", key: "octant-project-instructions:p", text: "Ship." },
      ],
      personMemoryBlock: () => "Remembered: prefers tables.",
    });
    const planSpy = vi.spyOn(contextHarness, "planTurn");
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Instructions",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "Hello",
    });

    const kinds = (fakeDriver.sentTurns[0]?.context ?? []).map((block) => block.kind);
    const yours = kinds.indexOf("person-instructions");
    expect(kinds).toContain("instructions");
    expect(yours).toBeGreaterThan(kinds.lastIndexOf("instructions"));
    expect(kinds.indexOf("project-instructions")).toBe(yours + 1);
    expect(kinds.indexOf("person-memory")).toBe(yours + 2);
    expect(planSpy.mock.calls.at(-1)?.[0].entries.map((entry) => entry.category)).toEqual(
      expect.arrayContaining(["person-instructions", "project-instructions"]),
    );
  });

  it("marks a turn as typed by the person only when the route said so, and never from the command", async () => {
    const markTurnTyped = vi.fn();
    const { service } = openFixture({ markTurnTyped });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Typed",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const send = async (prompt: string, context?: { readonly typedByPerson?: true }) =>
      service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: created.thread.id,
          expectedVersion: service.read(created.thread.id).thread.version,
          prompt,
          // A claim in the command is only a claim: the route decides.
          typedByPerson: true,
        },
        context,
      );

    const first = await send("A button wrote this.");
    expect(markTurnTyped).not.toHaveBeenCalled();
    const second = await send("I typed this.", { typedByPerson: true });

    if (second.kind !== "turn-created" || first.kind !== "turn-created")
      throw new Error("Expected turns.");
    expect(markTurnTyped).toHaveBeenCalledTimes(1);
    expect(markTurnTyped).toHaveBeenCalledWith({
      threadId: String(created.thread.id),
      turnId: String(second.turn.id),
    });
  });

  it("starts the run of an accepted turn when the journal cannot record that the person typed it", async () => {
    const access = createPersonMemoryAccess({
      store: {
        markTurnTyped: () => {
          throw new Error("SQLITE_FULL: database or disk is full");
        },
      } as unknown as Parameters<typeof createPersonMemoryAccess>[0]["store"],
      projectLabel: () => undefined,
    });
    const { service, fakeDriver } = openFixture({
      markTurnTyped: ({ threadId, projectId, turnId }) =>
        access.markTurnTyped({ mode: "chat", threadId, projectId, turnId }),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Typed",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    const sent = await service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: service.read(created.thread.id).thread.version,
        prompt: "I typed this.",
      },
      { typedByPerson: true },
    );

    expect(sent.kind).toBe("turn-created");
    expect(fakeDriver.sentTurns).toHaveLength(1);
  });

  it("sends an unchanged Side Chat source once to a provider that keeps its own history", async () => {
    const windowId = "84000000-0000-4000-8000-000000000099" as WindowId;
    const { service, fakeDriver } = openFixture({
      nativeConversation: true,
      resolveSideChatSourceContext: async () => ({
        kind: "resolved",
        text: "Subject thread: Release notes\nuser: ship the notes",
      }),
    });
    const sidecar = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Side Chat about Release notes",
    });
    if (sidecar.kind !== "thread-created") throw new Error("Expected thread-created result.");

    for (const prompt of ["What is it about?", "And who asked for it?"]) {
      await service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: sidecar.thread.id,
          expectedVersion: service.read(sidecar.thread.id).thread.version,
          prompt,
        },
        { windowId },
      );
    }

    const contextOf = (index: number) =>
      (fakeDriver.sentTurns[index]?.context ?? []).map((block) => block.text).join("\n");
    expect(contextOf(0)).toContain("ship the notes");
    expect(contextOf(1)).not.toContain("ship the notes");
    expect(contextOf(1)).toContain(SIDE_CHAT_SOURCE_UNCHANGED_CONTEXT);
  });

  it("sends the Side Chat source in full every turn when the host owns the conversation", async () => {
    const windowId = "84000000-0000-4000-8000-000000000099" as WindowId;
    const { service, fakeDriver } = openFixture({
      resolveSideChatSourceContext: async () => ({
        kind: "resolved",
        text: "Subject thread: Release notes\nuser: ship the notes",
      }),
    });
    const sidecar = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Side Chat about Release notes",
    });
    if (sidecar.kind !== "thread-created") throw new Error("Expected thread-created result.");

    for (const prompt of ["What is it about?", "And who asked for it?"]) {
      await service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: sidecar.thread.id,
          expectedVersion: service.read(sidecar.thread.id).thread.version,
          prompt,
        },
        { windowId },
      );
    }

    // A host-owned conversation rebuilds context each turn, so the earlier
    // snapshot is not in front of the model anymore and must be sent again.
    expect(
      (fakeDriver.sentTurns[1]?.context ?? []).map((block) => block.text).join("\n"),
    ).toContain("ship the notes");
  });

  it("sends the provider's own search the turn's tools were granted, through the merge with extension tools", async () => {
    const { service, fakeDriver } = openFixture({
      resolveAppManagedTools: () => ({
        definitions: [{ name: "octant_task", inputSchema: { type: "object", properties: {} } }],
        providerWebSearch: () => ({ withdrawAfterFirstStep: true }),
        execute: async () => ({ result: {} }),
      }),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Provider search",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    await service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "What shipped?",
      },
      { windowId: decodeWindowId("84000000-0000-4000-8000-000000000011") },
    );
    await vi.waitFor(() => expect(fakeDriver.sentTurns).toHaveLength(1));
    expect(fakeDriver.sentTurns[0]?.providerWebSearch).toEqual({ withdrawAfterFirstStep: true });
  });

  it("does not offer the provider's own search on a turn whose mention of a marked thread marked it", async () => {
    const tainted = new Set<string>();
    const composition = providerSearchComposition(tainted);
    const { service, fakeDriver } = openFixture({
      resolveAppManagedTools: ({ windowId, thread }) =>
        composition.forFolderlessThread({
          thread: { ...thread, researchEnabled: true, researchRouting: "automatic" },
          windowId: String(windowId),
        }),
      // The mentioned thread is marked, so reading it marks the reader, after
      // the turn's tools were composed.
      resolveThreadMentionContext: async (input) => {
        tainted.add(input.readerThreadId);
        return input.threadMentionIds.map((threadId) => ({
          kind: "resolved" as const,
          threadId,
          text: "Referenced thread: Release notes (chat, Recents)\nuser: ship the notes",
        }));
      },
    });
    const windowId = decodeWindowId("84000000-0000-4000-8000-000000000011");
    const sendIn = async (title: string, threadMentionIds?: ReadonlyArray<string>) => {
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title,
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      await service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: created.thread.id,
          expectedVersion: created.thread.version,
          prompt: "Compare this with #[Release notes]",
          ...(threadMentionIds === undefined ? {} : { threadMentionIds: [...threadMentionIds] }),
        },
        { windowId },
      );
    };

    await sendIn("Without a mention");
    await sendIn("With a mention", ["release-notes-thread"]);
    await vi.waitFor(() => expect(fakeDriver.sentTurns).toHaveLength(2));
    expect(fakeDriver.sentTurns.map((turn) => turn.providerWebSearch)).toEqual([
      { withdrawAfterFirstStep: true },
      undefined,
    ]);
  });

  it("refuses a queued send revoked during provider preparation before accepting a turn", async () => {
    const close = vi.fn(async () => undefined);
    const { service, fakeDriver, persistence } = openFixture({
      resolveAppManagedTools: () => ({
        definitions: [{ name: "octant_task", inputSchema: { type: "object", properties: {} } }],
        execute: async () => ({ result: {} }),
        close,
      }),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Revoked queue admission",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const probing = Promise.withResolvers<void>();
    const probe = Promise.withResolvers<ProviderProbeResult>();
    vi.spyOn(fakeDriver.driver, "probe").mockImplementation(() =>
      Effect.promise(async () => {
        probing.resolve();
        return probe.promise;
      }),
    );
    let authorized = true;
    const accepted = vi.fn();
    const send = service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Queue authority changed.",
      },
      {
        windowId: decodeWindowId("84000000-0000-4000-8000-000000000011"),
        admissionCurrent: () => authorized,
        onTurnAccepted: accepted,
      },
    );
    const refused = expect(send).rejects.toMatchObject({ failure: { category: "unauthorized" } });
    await probing.promise;
    authorized = false;
    probe.resolve(probeFixture());
    await refused;
    expect(close).toHaveBeenCalledOnce();
    expect(service.read(created.thread.id).turns).toEqual([]);
    expect(service.read(created.thread.id).thread.version).toBe(created.thread.version);
    expect(accepted).not.toHaveBeenCalled();
    expect(fakeDriver.sentTurns).toEqual([]);
    expect(fakeDriver.acquireInputs).toEqual([]);
    expect(
      countRows(
        persistence.connection,
        "SELECT COUNT(*) AS count FROM text_content_store WHERE thread_id = ? AND content_role = 'user'",
        String(created.thread.id),
      ),
    ).toBe(0);
  });

  it("tells a caller the message is in before the provider starts the reply", async () => {
    const { service, fakeDriver } = openFixture({});
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Side task",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const turnsWhenAccepted: Array<{ owned: boolean; sent: number }> = [];
    const answers: Array<FolderlessThreadCommandResult> = [];

    const answer = await service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Compare hash maps and trees",
      },
      {
        windowId: "84000000-0000-4000-8000-000000000099" as WindowId,
        onTurnAccepted: (accepted) => {
          answers.push(accepted);
          turnsWhenAccepted.push({
            owned: service.turnUnderWay(created.thread.id),
            sent: fakeDriver.sentTurns.length,
          });
        },
      },
    );

    expect(turnsWhenAccepted).toEqual([{ owned: true, sent: 0 }]);
    expect(answers).toEqual([answer]);
    expect(fakeDriver.sentTurns).toHaveLength(1);
  });

  it("resolves a turn's `#thread` mentions on the server and stores only what the user typed", async () => {
    const windowId = "84000000-0000-4000-8000-000000000099" as WindowId;
    const asked: Array<{
      threadMentionIds: ReadonlyArray<string>;
      readerThreadId: string;
      windowId?: string;
    }> = [];
    const { service, fakeDriver, contextHarness } = openFixture({
      resolveThreadMentionContext: async (input) => {
        asked.push({
          threadMentionIds: input.threadMentionIds.map(String),
          readerThreadId: input.readerThreadId,
          ...(input.windowId === undefined ? {} : { windowId: String(input.windowId) }),
        });
        return input.threadMentionIds.map((threadId) => ({
          kind: "resolved" as const,
          threadId,
          text: "Read-only context from other threads.\n\nReferenced thread: Release notes (chat, Recents)\nuser: ship the notes",
        }));
      },
    });
    const planTurn = vi.spyOn(contextHarness, "planTurn");
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Launch plan",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Compare this with #[Release notes]",
        threadMentionIds: ["release-notes-thread"],
      },
      { windowId },
    );

    // Ids only: the transcript is read by the host on this send's own window,
    // never taken from the command, and the thread reading it is the turn's own.
    expect(asked).toEqual([
      {
        threadMentionIds: ["release-notes-thread"],
        readerThreadId: String(created.thread.id),
        windowId,
      },
    ]);
    const contextText = (fakeDriver.sentTurns[0]?.context ?? [])
      .map((block) => block.text)
      .join("\n");
    expect(contextText).toContain("Referenced thread: Release notes");
    expect(contextText).toContain("ship the notes");
    // The user's message is exactly what they typed, in the prompt and in the
    // durable content the transcript and the export read back.
    expect(fakeDriver.sentTurns[0]?.prompt).toBe("Compare this with #[Release notes]");
    const view = service.read(created.thread.id);
    expect(view.contents.filter((content) => content.role === "user").map((c) => c.body)).toEqual([
      "Compare this with #[Release notes]",
    ]);
    // Beside it the turn keeps which thread the text names, as an id alone,
    // and a branch's copy of the message keeps it too.
    expect(view.turns.map((turn) => turn.threadMentionIds)).toEqual([["release-notes-thread"]]);
    const turnId = view.turns[0]?.id;
    if (turnId === undefined) throw new Error("Expected a turn.");
    const branched = await service.execute({
      kind: THREAD_COMMAND.text.branch,
      threadId: created.thread.id,
      expectedVersion: view.thread.version,
      turnId,
      title: "Second direction",
      branchThreadId: "84000000-0000-4000-8000-0000000000b7",
    });
    if (branched.kind !== "thread-created") throw new Error("Expected thread-created result.");
    expect(service.read(branched.thread.id).turns.map((turn) => turn.threadMentionIds)).toEqual([
      ["release-notes-thread"],
    ]);
    // Mention context is workspace context like any other selection, so the
    // planner may compact or omit it; it is never `required`.
    const mentionEntries = planTurn.mock.calls
      .at(-1)?.[0]
      .entries.filter((entry) => String(entry.source.referenceId).startsWith("thread-mention:"));
    expect(mentionEntries).toHaveLength(1);
    expect(mentionEntries?.[0]?.category).toBe("workspace-context");
    expect(mentionEntries?.[0]?.posture).toBe("compressible");
  });

  it("keeps the pull requests and issues a Chat message mentioned, and reads nothing for the agent", async () => {
    const asked = vi.fn(async () => []);
    const { service, fakeDriver, contextHarness } = openFixture({
      resolveThreadMentionContext: asked,
    });
    const planTurn = vi.spyOn(contextHarness, "planTurn");
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Launch plan",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const prompt =
      "Compare [#2901 Fix login](https://github.com/acme/app/pull/2901) with [OCT-1042 Mentions](https://linear.app/acme/issue/OCT-1042/mentions)";
    const recorded = [
      {
        kind: "pull-request",
        source: "github",
        id: "2901",
        url: "https://github.com/acme/app/pull/2901",
      },
      {
        kind: "linear-issue",
        source: "linear",
        id: "OCT-1042",
        url: "https://linear.app/acme/issue/OCT-1042/mentions",
      },
    ];

    await service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt,
      },
      { windowId: "84000000-0000-4000-8000-000000000099" as WindowId },
    );

    // The provider is sent the text and nothing fetched on the person's behalf.
    expect(asked).not.toHaveBeenCalled();
    expect(fakeDriver.sentTurns[0]?.prompt).toBe(prompt);
    expect(JSON.stringify(fakeDriver.sentTurns[0]?.context ?? [])).not.toContain("acme/app");
    expect(
      planTurn.mock.calls
        .at(-1)?.[0]
        .entries.some((entry) => /mention/.test(String(entry.source.referenceId))),
    ).toBe(false);
    const view = service.read(created.thread.id);
    expect(view.turns.map((turn) => turn.trackerMentions)).toEqual([recorded]);
    const turnId = view.turns[0]?.id;
    if (turnId === undefined) throw new Error("Expected a turn.");
    const branched = await service.execute({
      kind: THREAD_COMMAND.text.branch,
      threadId: created.thread.id,
      expectedVersion: view.thread.version,
      turnId,
      title: "Second direction",
      branchThreadId: "84000000-0000-4000-8000-0000000000b8",
    });
    if (branched.kind !== "thread-created") throw new Error("Expected thread-created result.");
    expect(service.read(branched.thread.id).turns.map((turn) => turn.trackerMentions)).toEqual([
      recorded,
    ]);
  });

  it("does not carry a turn's mention context into the next turn", async () => {
    const windowId = "84000000-0000-4000-8000-000000000099" as WindowId;
    const { service, fakeDriver } = openFixture({
      resolveThreadMentionContext: async (input) =>
        input.threadMentionIds.map((threadId) => ({
          kind: "resolved" as const,
          threadId,
          text: "Referenced thread: Release notes (chat, Recents)\nuser: ship the notes",
        })),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Launch plan",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Compare this with #[Release notes]",
        threadMentionIds: ["release-notes-thread"],
      },
      { windowId },
    );
    const afterFirst = service.read(created.thread.id);
    await service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: afterFirst.thread.version,
        prompt: "Now draft the summary",
      },
      { windowId },
    );

    expect(service.read(created.thread.id).turns.map((turn) => turn.threadMentionIds)).toEqual([
      ["release-notes-thread"],
      undefined,
    ]);
    // A mention is context for the turn that made it. The second turn replays
    // the first turn's message, and that message is the user's own words.
    const secondContext = (fakeDriver.sentTurns[1]?.context ?? []).map((block) => block.text);
    expect(secondContext).toContain("Compare this with #[Release notes]");
    expect(secondContext.join("\n")).not.toContain("Referenced thread");
    expect(secondContext.join("\n")).not.toContain("ship the notes");
  });

  it("says a mention could not be read rather than quoting a thread the sender may not open", async () => {
    const { service, fakeDriver } = openFixture({
      resolveThreadMentionContext: async (input) =>
        input.threadMentionIds.map((threadId) => ({ kind: "unreadable" as const, threadId })),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Launch plan",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Compare this with #[Release notes]",
        threadMentionIds: ["release-notes-thread"],
      },
      { windowId: "84000000-0000-4000-8000-000000000099" as WindowId },
    );

    const contextText = (fakeDriver.sentTurns[0]?.context ?? [])
      .map((block) => block.text)
      .join("\n");
    expect(contextText).toContain("could not be read");
    expect(contextText).not.toContain("Referenced thread");
    expect(fakeDriver.sentTurns[0]?.prompt).toBe("Compare this with #[Release notes]");
  });

  it("leaves a turn without mentions untouched by the mention resolver", async () => {
    const resolveThreadMentionContext = vi.fn(async () => []);
    const { service, fakeDriver } = openFixture({ resolveThreadMentionContext });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Launch plan",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Draft the notes",
      },
      { windowId: "84000000-0000-4000-8000-000000000099" as WindowId },
    );

    expect(resolveThreadMentionContext).not.toHaveBeenCalled();
    expect(fakeDriver.sentTurns[0]?.prompt).toBe("Draft the notes");
    expect(
      (fakeDriver.sentTurns[0]?.context ?? []).map((block) => block.text).join("\n"),
    ).not.toContain("could not be read");
  });

  it("rejects Chat and work mutations while Chat mode is disabled", async () => {
    const textThreadsEnabled = { current: true };
    const { service, persistence } = openFixture({ textThreadsEnabled });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Retained",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const before = countRows(persistence.connection, "SELECT COUNT(*) AS count FROM event_journal");
    textThreadsEnabled.current = false;

    for (const command of [
      {
        kind: THREAD_COMMAND.text.rename,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        title: "Blocked rename",
      },
      {
        kind: THREAD_COMMAND.text.addWorkItem,
        threadId: created.thread.id,
        expectedVersion: 0,
        itemId: crypto.randomUUID(),
        title: "Blocked work",
        status: "pending",
        position: 0,
        origin: "user",
      },
      {
        kind: THREAD_COMMAND.text.delete,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        confirmed: true,
      },
    ]) {
      await expect(service.execute(command)).rejects.toMatchObject({
        failure: { category: "unavailable" },
      });
    }

    await expect(
      service.uploadAttachment({
        threadId: created.thread.id,
        attachmentId: decodeFolderlessAttachmentId("84000000-0000-4000-8000-000000000088"),
        displayName: "blocked.txt",
        mediaType: "text/plain",
        bytes: new TextEncoder().encode("blocked"),
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(countRows(persistence.connection, "SELECT COUNT(*) AS count FROM event_journal")).toBe(
      before,
    );
    expect(persistence.readThreadWithoutFolder(created.thread.id)).toBeDefined();
  });

  it("bootstraps settings and threads", async () => {
    const { service } = openFixture();
    const bootstrap = await service.bootstrap();
    expect(bootstrap.settings.defaultResearchRouting).toBe("automatic");
    expect(bootstrap.threads).toEqual([]);
  });

  it("excludes archived text threads from the bootstrap navigation source", async () => {
    const { service } = openFixture();
    const active = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Active conversation",
    });
    const archived = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Archived conversation",
    });
    if (active.kind !== "thread-created" || archived.kind !== "thread-created") {
      throw new Error("Expected thread-created results.");
    }
    await service.execute({
      kind: THREAD_COMMAND.text.changeLifecycle,
      threadId: archived.thread.id,
      expectedVersion: archived.thread.version,
      lifecycle: "archived",
    });

    expect((await service.bootstrap()).threads.map((thread) => thread.id)).toEqual([
      active.thread.id,
    ]);
  });

  it("bootstraps an explicitly unconfigured fresh store and blocks thread creation", async () => {
    const { service } = openFixture({ seedSettings: false });
    await expect(service.bootstrap()).resolves.toMatchObject({
      settings: {
        defaultResearchEnabled: false,
        defaultResearchRouting: "automatic",
        version: 0,
      },
      threads: [],
    });
    expect((await service.bootstrap()).settings.defaultProviderInstanceId).toBeUndefined();

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Needs defaults",
      }),
    ).rejects.toMatchObject({
      failure: {
        category: "unavailable",
        message:
          "Choose a default provider and model for text conversations before starting a conversation.",
      },
    });
  });

  it("returns aggregate-head versions from bootstrap and search after attachment updates", async () => {
    const { service } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Aggregate list",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId("84000000-0000-4000-8000-000000000091"),
      displayName: "head.txt",
      mediaType: "text/plain",
      bytes: new TextEncoder().encode("head"),
    });

    const current = service.read(created.thread.id).thread.version;
    expect((await service.bootstrap()).threads[0]?.version).toBe(current);
    expect(service.search("Aggregate list")[0]?.version).toBe(current);
  });

  it("answers the same upload sent again without journaling it twice, and refuses other bytes under its id", async () => {
    const { service, persistence } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Repeated upload",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const upload = (text: string) =>
      service.uploadAttachment({
        threadId: created.thread.id,
        attachmentId: decodeFolderlessAttachmentId("84000000-0000-4000-8000-000000000093"),
        displayName: "plan.txt",
        mediaType: "text/plain",
        bytes: new TextEncoder().encode(text),
      });
    const first = await upload("plan");
    const count = () =>
      countRows(persistence.connection, "SELECT COUNT(*) AS count FROM event_journal");
    const before = count();

    await expect(upload("plan")).resolves.toEqual(first);
    expect(count()).toBe(before);
    await expect(upload("other")).rejects.toThrow();
    expect(count()).toBe(before);
  });

  it("rejects zero-byte uploads before attachment journaling", async () => {
    const { service, persistence } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Empty upload",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const before = countRows(persistence.connection, "SELECT COUNT(*) AS count FROM event_journal");

    await expect(
      service.uploadAttachment({
        threadId: created.thread.id,
        attachmentId: decodeFolderlessAttachmentId("84000000-0000-4000-8000-000000000092"),
        displayName: "empty.txt",
        mediaType: "text/plain",
        bytes: new Uint8Array(),
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(countRows(persistence.connection, "SELECT COUNT(*) AS count FROM event_journal")).toBe(
      before,
    );
  });

  it("preserves invalid thread-work failures through the Chat command boundary", async () => {
    const { service } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Work errors",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.editWorkItem,
        threadId: created.thread.id,
        expectedVersion: 0,
        itemId: crypto.randomUUID(),
        title: "Missing",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
  });

  it("rejects stale sends before persisting content or context plans", async () => {
    const { service, persistence } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Stale send",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    await service.execute({
      kind: THREAD_COMMAND.text.rename,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      title: "Advanced",
    });
    const beforeContext = countRows(
      persistence.connection,
      "SELECT COUNT(*) AS count FROM event_journal WHERE event_name IN ('context.manifest-created@1', 'context.plan-created@1')",
    );
    const beforeContent = countRows(
      persistence.connection,
      "SELECT COUNT(*) AS count FROM text_content_store WHERE thread_id = ?",
      String(created.thread.id),
    );

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Must not be planned",
      }),
    ).rejects.toMatchObject({ failure: { category: "stale" } });
    expect(
      countRows(
        persistence.connection,
        "SELECT COUNT(*) AS count FROM event_journal WHERE event_name IN ('context.manifest-created@1', 'context.plan-created@1')",
      ),
    ).toBe(beforeContext);
    expect(
      countRows(
        persistence.connection,
        "SELECT COUNT(*) AS count FROM text_content_store WHERE thread_id = ?",
        String(created.thread.id),
      ),
    ).toBe(beforeContent);
  });

  it("answers a settings save with the host's search policy even when research is off", async () => {
    const webSearchReady = vi.fn(() => false);
    const { service, persistence } = openFixture({ webSearchReady });
    const result = await service.execute({
      kind: THREAD_COMMAND.text.updateSettings,
      expectedVersion: 1,
      defaultResearchEnabled: false,
      defaultResearchRouting: "automatic",
      searxngBaseUrl: "https://search.example.test",
      defaultPersonalityInstructions: "Be calm.",
    });
    expect(webSearchReady).toHaveBeenCalledWith("https://search.example.test/");
    expect(result).toEqual({
      kind: "settings-updated",
      settings: persistence.readFolderlessSettings()?.settings,
      webSearchReady: false,
    });
  });

  it("validates default provider, model, and SearXNG endpoint before saving", async () => {
    const disabled = openFixture({ providerEnabled: false });
    await expect(
      disabled.service.execute({
        kind: THREAD_COMMAND.text.updateSettings,
        expectedVersion: 1,
        defaultProviderInstanceId: ids.provider,
        defaultModelId: "model-a",
        defaultResearchEnabled: false,
        defaultResearchRouting: "automatic",
        defaultPersonalityInstructions: "Be calm.",
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });

    await expect(
      disabled.service.execute({
        kind: THREAD_COMMAND.text.updateSettings,
        expectedVersion: 1,
        defaultResearchEnabled: false,
        defaultResearchRouting: "automatic",
        defaultPersonalityInstructions: "Be calm.",
      }),
    ).resolves.toMatchObject({ kind: "settings-updated" });
    expect(
      disabled.persistence.readFolderlessSettings()?.settings.defaultProviderInstanceId,
    ).toBeUndefined();
    expect(disabled.persistence.readFolderlessSettings()?.settings.defaultModelId).toBeUndefined();

    const { service } = openFixture();
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.updateSettings,
        expectedVersion: 1,
        defaultProviderInstanceId: ids.provider,
        defaultModelId: "missing-model",
        defaultResearchEnabled: false,
        defaultResearchRouting: "automatic",
        defaultPersonalityInstructions: "Be calm.",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });

    const noNativeResearch = probeFixture();
    const researchUnavailable = openFixture({
      probe: probeFixture({
        capabilities: { ...noNativeResearch.capabilities, nativeWebResearch: "unsupported" },
      }),
    });
    await expect(
      researchUnavailable.service.execute({
        kind: THREAD_COMMAND.text.updateSettings,
        expectedVersion: 1,
        defaultProviderInstanceId: ids.provider,
        defaultModelId: "model-a",
        defaultResearchEnabled: true,
        defaultResearchRouting: "provider-native",
        defaultPersonalityInstructions: "Be calm.",
      }),
    ).rejects.toMatchObject({ failure: { category: "unsupported" } });

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.updateSettings,
        expectedVersion: 1,
        defaultResearchEnabled: true,
        defaultResearchRouting: "automatic",
        defaultPersonalityInstructions: "Be calm.",
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.updateSettings,
        expectedVersion: 1,
        defaultProviderInstanceId: ids.provider,
        defaultModelId: "model-a",
        defaultResearchEnabled: false,
        defaultResearchRouting: "automatic",
        searxngBaseUrl: "https://search.example.test/?q=unsafe",
        defaultPersonalityInstructions: "Be calm.",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });

    const updated = await service.execute({
      kind: THREAD_COMMAND.text.updateSettings,
      expectedVersion: 1,
      defaultProviderInstanceId: ids.provider,
      defaultModelId: "model-a",
      defaultResearchEnabled: false,
      defaultResearchRouting: "automatic",
      searxngBaseUrl: "https://search.example.test/base",
      defaultPersonalityInstructions: "Be calm.",
    });
    expect(updated).toMatchObject({
      kind: "settings-updated",
      settings: { searxngBaseUrl: "https://search.example.test/base/" },
    });
  });

  it("clears a stored fallback when an update omits it, and refuses one that is missing or disabled", async () => {
    const fallbackProvider = "84000000-0000-4000-8000-000000000007";
    const fallback = { providerInstanceId: fallbackProvider, modelId: "model-a" };
    const seeded = openFixture({
      settings: { ...settings(), providerFallback: fallback } as FolderlessSettings,
    });
    const omitted = await seeded.service.execute({
      kind: THREAD_COMMAND.text.updateSettings,
      expectedVersion: 1,
      defaultProviderInstanceId: ids.provider,
      defaultModelId: "model-a",
      defaultResearchEnabled: false,
      defaultResearchRouting: "automatic",
      defaultPersonalityInstructions: "Be calm.",
    });
    expect(omitted).toMatchObject({ kind: "settings-updated" });
    if (omitted.kind !== "settings-updated") throw new Error("Expected settings-updated result.");
    expect(omitted.settings.providerFallback).toBeUndefined();

    const preserved = await openFixture().service.execute({
      kind: THREAD_COMMAND.text.updateSettings,
      expectedVersion: 1,
      defaultProviderInstanceId: ids.provider,
      defaultModelId: "model-a",
      defaultResearchEnabled: false,
      defaultResearchRouting: "automatic",
      defaultPersonalityInstructions: "Be calm.",
      providerFallback: fallback,
    });
    expect(preserved).toMatchObject({
      kind: "settings-updated",
      settings: { providerFallback: fallback },
    });

    await expect(
      openFixture({
        providerEnabledFor: (providerInstanceId) => providerInstanceId !== fallbackProvider,
      }).service.execute({
        kind: THREAD_COMMAND.text.updateSettings,
        expectedVersion: 1,
        defaultProviderInstanceId: ids.provider,
        defaultModelId: "model-a",
        defaultResearchEnabled: false,
        defaultResearchRouting: "automatic",
        defaultPersonalityInstructions: "Be calm.",
        providerFallback: fallback,
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });

    await expect(
      openFixture({ missingProviderInstanceIds: [fallbackProvider] }).service.execute({
        kind: THREAD_COMMAND.text.updateSettings,
        expectedVersion: 1,
        defaultProviderInstanceId: ids.provider,
        defaultModelId: "model-a",
        defaultResearchEnabled: false,
        defaultResearchRouting: "automatic",
        defaultPersonalityInstructions: "Be calm.",
        providerFallback: fallback,
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
  });

  it("copies authoritative Chat Settings into each new thread", async () => {
    const { service } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Settings snapshot",
    });

    expect(created).toMatchObject({
      kind: "thread-created",
      thread: {
        providerInstanceId: ids.provider,
        modelId: "model-a",
        researchEnabled: true,
        researchRouting: "automatic",
        personalityInstructions: "Be calm.",
      },
    });
  });

  it("rejects moving a thread into a missing memory Project", async () => {
    const { service } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Project boundary",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.move,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        projectId: "84000000-0000-4000-8000-000000000099",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(service.read(created.thread.id).thread.projectId).toBeUndefined();
  });

  it("moves a No-project text thread into a memory Project without changing its kind, history or settings", async () => {
    const { service } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Filed later",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const before = service.read(created.thread.id);

    const moved = await service.execute({
      kind: THREAD_COMMAND.text.move,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      projectId: ids.project as never,
    });
    expect(moved.kind).toBe("thread-updated");

    const after = service.read(created.thread.id);
    expect(String(after.thread.projectId)).toBe(ids.project);
    expect(after.thread).toMatchObject({
      id: before.thread.id,
      title: before.thread.title,
      lifecycle: before.thread.lifecycle,
      providerInstanceId: before.thread.providerInstanceId,
      modelId: before.thread.modelId,
    });
    expect(after.turns).toEqual(before.turns);
  });

  it("rolls back user content when the turn event cannot commit", async () => {
    const { service, persistence } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Atomic content",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    persistence.connection.exec(`
      CREATE TRIGGER fail_chat_turn_insert
      BEFORE INSERT ON event_journal
      WHEN NEW.event_name = 'thread.text.turn-created@1'
      BEGIN
        SELECT RAISE(ABORT, 'fixture turn failure');
      END;
    `);

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Must roll back",
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(
      countRows(
        persistence.connection,
        "SELECT COUNT(*) AS count FROM text_content_store WHERE thread_id = ?",
        String(created.thread.id),
      ),
    ).toBe(0);
  });

  it("removes finalized attachment bytes when the attachment event cannot commit", async () => {
    const { service, persistence, dataDirectory } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Atomic attachment",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const attachmentId = decodeFolderlessAttachmentId("84000000-0000-4000-8000-000000000090");
    persistence.connection.exec(`
      CREATE TRIGGER fail_chat_attachment_insert
      BEFORE INSERT ON event_journal
      WHEN NEW.event_name = 'thread.text.attachment-updated@1'
      BEGIN
        SELECT RAISE(ABORT, 'fixture attachment failure');
      END;
    `);

    await expect(
      service.uploadAttachment({
        threadId: created.thread.id,
        attachmentId,
        displayName: "atomic.txt",
        mediaType: "text/plain",
        bytes: new TextEncoder().encode("atomic"),
      }),
    ).rejects.toMatchObject({ _tag: "JournalWriteFailed" });
    expect(() =>
      accessSync(join(dataDirectory, "threads", created.thread.id, attachmentId, "finalized.bin")),
    ).toThrow();
  });

  it("rolls back assistant checkpoints when the attempt event cannot commit", async () => {
    const queue = Effect.runSync(Queue.unbounded<never>());
    const driver = {
      acquire: () =>
        Effect.succeed({
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.succeed({ sessionId: input.sessionId }),
          send: (input: { readonly sessionId: string }) =>
            Queue.offer(queue, {
              kind: "text-delta",
              sessionId: input.sessionId,
              text: "Must roll back",
            } as never),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        }),
    } as unknown as ProviderDriver;
    const { service, persistence } = openFixture({ driver });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Atomic assistant",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    persistence.connection.exec(`
      CREATE TRIGGER fail_chat_attempt_insert
      BEFORE INSERT ON event_journal
      WHEN NEW.event_name = 'thread.text.attempt-updated@1'
      BEGIN
        SELECT RAISE(ABORT, 'fixture attempt failure');
      END;
    `);

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Begin",
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(
      countRows(
        persistence.connection,
        "SELECT COUNT(*) AS count FROM text_content_store WHERE thread_id = ? AND content_role = 'assistant'",
        String(created.thread.id),
      ),
    ).toBe(0);
  });

  it("rolls back citation snippets when the citation event cannot commit", async () => {
    const queue = Effect.runSync(Queue.unbounded<never>());
    const driver = {
      acquire: () =>
        Effect.succeed({
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.succeed({ sessionId: input.sessionId }),
          send: (input: { readonly sessionId: string }) =>
            Effect.gen(function* () {
              yield* Queue.offer(queue, {
                kind: "citation",
                sessionId: input.sessionId,
                citationId: "provider-citation-rollback",
                sourceTitle: "Rollback source",
                sourceUrl: "https://octant.dev/rollback",
                snippet: "Must roll back",
              } as never);
              yield* Queue.offer(queue, { kind: "completed", sessionId: input.sessionId } as never);
            }),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        }),
    } as unknown as ProviderDriver;
    const { service, persistence } = openFixture({ driver });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Atomic citation",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    persistence.connection.exec(`
      CREATE TRIGGER fail_chat_citation_insert
      BEFORE INSERT ON event_journal
      WHEN NEW.event_name = 'thread.text.citation-recorded@1'
      BEGIN
        SELECT RAISE(ABORT, 'fixture citation failure');
      END;
    `);

    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Research",
    });
    expect(
      countRows(
        persistence.connection,
        "SELECT COUNT(*) AS count FROM text_content_store WHERE thread_id = ? AND content_role = 'snippet'",
        String(created.thread.id),
      ),
    ).toBe(0);
  });

  it("creates a thread, uploads an attachment, sends a turn, and confines provider access to scratch", async () => {
    const { service, fakeDriver, dataDirectory, contextHarness } = openFixture({
      probe: searxngResearchProbe(),
    });
    const planSpy = vi.spyOn(contextHarness, "planTurn");
    const userProjectRoot = join(dataDirectory, "user-project-root");
    mkdtempSync(userProjectRoot);

    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Hello",
      projectId: ids.project,
    });
    expect(created.kind).toBe("thread-created");
    if (created.kind !== "thread-created") {
      throw new Error("Expected thread-created result.");
    }

    const upload = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "note.txt",
      mediaType: "text/plain",
      bytes: new TextEncoder().encode("fixture"),
    });
    expect(upload.status).toBe("finalized");
    const attachmentBytes = new TextEncoder().encode("fixture");

    const afterUpload = service.read(created.thread.id);
    const sendTurn = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: afterUpload.thread.version,
      prompt: "Say hello",
      attachmentIds: [upload.id],
    });
    expect(sendTurn.kind).toBe("turn-created");

    const afterSend = service.read(created.thread.id);
    expect(afterSend.turns[0]?.attempts[0]?.outcome).toBe("completed");

    const view = afterSend;
    expect(view).toMatchObject({
      thread: { researchRouting: "automatic" },
      turns: [{ attempts: [{ outcome: "completed" }] }],
    });
    expect(view.turns[0]?.attempts[0]?.providerSessionId).toBeDefined();

    const scratchRoot = fakeDriver.acquireInputs[0]?.projectRoot;
    expect(fakeDriver.acquireInputs[0]).toMatchObject({ mode: "chat", projectRoot: scratchRoot });
    expect(scratchRoot).toBeDefined();
    expect(scratchRoot).not.toContain(userProjectRoot);
    expect(scratchRoot).toContain(join(dataDirectory, "scratch"));

    const planned = planSpy.mock.calls.at(-1)?.[0];
    expect(planned?.entries.map((entry) => entry.category)).toEqual(
      expect.arrayContaining([
        "user-instructions",
        "project-memory",
        "current-request",
        "workspace-context",
        "octant-tools",
      ]),
    );
    expect(planned?.entries.some((entry) => entry.state === "referenced")).toBe(true);
    expect(fakeDriver.sentTurns[0]?.attachments[0]).toMatchObject({
      displayName: "note.txt",
      bytes: attachmentBytes,
    });
    expect(fakeDriver.sentTurns[0]?.context).toEqual(
      expect.arrayContaining([
        { kind: "instructions", text: "Be calm." },
        { kind: "project-memory", text: "Remember the launch date." },
      ]),
    );
  });

  it("gives a model that cannot read images the words Sees images wrote, and keeps them for later history", async () => {
    const textOnly = probeFixture({
      capabilities: {
        ...searxngResearchProbe().capabilities,
        nativeAttachments: "unsupported",
      },
    });
    const describeImages = vi.fn(
      async (input: {
        readonly images: ReadonlyArray<{ attachmentId: string; name: string }>;
      }) => ({
        status: "described" as const,
        images: input.images.map((image) => ({
          attachmentId: image.attachmentId,
          name: image.name,
          describedBy: { model: "Haiku 5.5", provider: "Anthropic" },
          text: "A sign-in form with a red error.",
        })),
      }),
    );
    const { service, fakeDriver } = openFixture({ probe: textOnly, describeImages });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Images",
      projectId: ids.project,
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const upload = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "login.png",
      mediaType: "image/png",
      bytes: new Uint8Array([137, 80, 78, 71]),
    });
    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "What is wrong?",
      attachmentIds: [upload.id],
    });
    expect(sent.kind).toBe("turn-created");
    expect(describeImages).toHaveBeenCalledOnce();
    expect(fakeDriver.sentTurns[0]?.attachments).toEqual([]);
    const words = `[Image login.png (attachment ${String(upload.id)}), described by Haiku 5.5 (Anthropic)]: A sign-in form with a red error.`;
    expect(JSON.stringify(fakeDriver.sentTurns[0])).toContain(JSON.stringify(words).slice(1, -1));
    const attempt = service.read(created.thread.id).turns[0]?.attempts[0];
    expect(attempt?.describedImages?.[0]).toMatchObject({
      attachmentId: upload.id,
      name: "login.png",
      describedBy: { model: "Haiku 5.5", provider: "Anthropic" },
    });

    // The next turn's history carries the words with the person's message.
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "And now?",
    });
    expect(JSON.stringify(fakeDriver.sentTurns.at(-1))).toContain(
      "A sign-in form with a red error.",
    );
    // A compaction summarizes the words with the message too.
    expect(service.sessionCompactionConversation(created.thread.id)[0]?.content).toContain(
      "A sign-in form with a red error.",
    );
  });

  it("gives a model that does not read a file's type the file's text in the message", async () => {
    const textOnly = probeFixture({
      models: [
        {
          id: decodeProviderModelId("model-a"),
          displayName: "Model A",
          contextLimit: 8_000,
          reasoning: "supported",
          inputModalities: ["text"],
          options: [],
          source: "discovered",
          verification: "verified",
        },
      ],
    });
    const { service, fakeDriver } = openFixture({ probe: textOnly });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Files",
      projectId: ids.project,
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const upload = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "deploy.yaml",
      mediaType: "application/yaml",
      bytes: new TextEncoder().encode("replicas: 3\n"),
    });
    expect(upload.mediaType).toBe("application/yaml");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "Is this right?",
      attachmentIds: [upload.id],
    });
    const sent = fakeDriver.sentTurns[0];
    expect(sent?.attachments).toEqual([]);
    expect(sent?.prompt).toBe("Is this right?");
    // The file's text goes with the person's message, marked as the file's.
    const fileText = (sent?.context ?? []).find((block) => block.text.includes("deploy.yaml"));
    expect(fileText).toMatchObject({ kind: "user-message" });
    expect(fileText?.text).toContain(
      'The person attached a file, "deploy.yaml" (application/yaml). Its text follows',
    );
    expect(fileText?.text).toContain("```\nreplicas: 3\n\n```");
    // The file stays on the turn for the record.
    expect(service.read(created.thread.id).turns[0]?.attachmentIds).toEqual([upload.id]);
  });

  it("carries an earlier turn's attached text and document files when the host rebuilds conversation history", async () => {
    const textOnly = probeFixture({
      models: [
        {
          id: decodeProviderModelId("model-a"),
          displayName: "Model A",
          contextLimit: 200_000,
          reasoning: "supported",
          inputModalities: ["text"],
          options: [],
          source: "discovered",
          verification: "verified",
        },
      ],
    });
    const { service, fakeDriver, contextHarness } = openFixture({ probe: textOnly });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Rebuilt history files",
      projectId: ids.project,
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const yamlUpload = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "deploy.yaml",
      mediaType: "application/yaml",
      bytes: new TextEncoder().encode("replicas: 3\n"),
    });
    const docxUpload = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId("84000000-0000-4000-8000-000000000015"),
      displayName: "notes.docx",
      mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: new Uint8Array(buildDocxFixture(["Rollout checklist"])),
    });
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "Is this right?",
      attachmentIds: [yamlUpload.id, docxUpload.id],
    });

    // Turn 2 rebuilds history on the host without a live provider session.
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "Now bump replicas to 5.",
    });
    const rebuiltTurn = fakeDriver.sentTurns[1];
    const priorUserBlock = (rebuiltTurn?.context ?? []).find(
      (block) => block.kind === "user-message" && block.text.includes("Is this right?"),
    );
    expect(priorUserBlock?.text).toContain(
      'The person attached a file, "deploy.yaml" (application/yaml). Its text follows',
    );
    expect(priorUserBlock?.text).toContain("replicas: 3");
    expect(priorUserBlock?.text).toContain("Rollout checklist");
    // The journaled context manifest label keeps only the person's words, not file contents.
    const snapshot = contextHarness.inspect(
      decodeContextSubjectRef({ aggregateType: "thread.text", aggregateId: created.thread.id }),
    );
    const turnOneEntry = snapshot.next.manifest.entries.find(
      (entry) =>
        entry.category === "conversation" &&
        entry.source.kind === "message" &&
        entry.source.referenceId ===
          String(service.read(created.thread.id).turns[0]?.userMessageRef.contentId),
    );
    expect(turnOneEntry?.label).toBe("Is this right?");
  });

  it("caps rebuilt history attached text at the character limit while prioritizing newer turns", async () => {
    const textOnly = probeFixture({
      models: [
        {
          id: decodeProviderModelId("model-a"),
          displayName: "Model A",
          contextLimit: 250_000,
          reasoning: "supported",
          inputModalities: ["text"],
          options: [],
          source: "discovered",
          verification: "verified",
        },
      ],
    });
    const { service, fakeDriver } = openFixture({ probe: textOnly });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Bounded rebuilt files",
      projectId: ids.project,
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const olderText = `OLDER-START-${"a".repeat(249_978)}-OLDER-END`;
    const newerText = `NEWER-START-${"b".repeat(249_978)}-NEWER-END`;
    expect(olderText.length).toBe(250_000);
    expect(newerText.length).toBe(250_000);
    const olderUpload = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "older.log",
      mediaType: "application/x-log",
      bytes: new TextEncoder().encode(olderText),
    });
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "First log",
      attachmentIds: [olderUpload.id],
    });
    const newerUpload = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId("84000000-0000-4000-8000-000000000016"),
      displayName: "newer.log",
      mediaType: "application/x-log",
      bytes: new TextEncoder().encode(newerText),
    });
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "Second log",
      attachmentIds: [newerUpload.id],
    });
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "Compare both",
    });

    const rebuiltContext = fakeDriver.sentTurns[2]?.context ?? [];
    const firstHistory = rebuiltContext.find(
      (block) => block.kind === "user-message" && block.text.includes("First log"),
    );
    const secondHistory = rebuiltContext.find(
      (block) => block.kind === "user-message" && block.text.includes("Second log"),
    );
    expect(secondHistory?.text).toContain("NEWER-START-");
    expect(secondHistory?.text).toContain("-NEWER-END");
    expect(secondHistory?.text).not.toContain("stopped at a limit");
    expect(firstHistory?.text).toContain("OLDER-START-");
    expect(firstHistory?.text).toContain("stopped at a limit");
    expect(firstHistory?.text).not.toContain("-OLDER-END");
    // Combined file payload stays within the 400,000-character cap plus framing.
    expect((firstHistory?.text.length ?? 0) + (secondHistory?.text.length ?? 0)).toBeLessThan(
      MAX_FOLDERLESS_ATTACHED_TEXT_CHARACTERS + 2_000,
    );
  });

  it("degrades cleanly when an earlier turn's attachment file is missing from storage during history rebuild", async () => {
    const textOnly = probeFixture({
      models: [
        {
          id: decodeProviderModelId("model-a"),
          displayName: "Model A",
          contextLimit: 200_000,
          reasoning: "supported",
          inputModalities: ["text"],
          options: [],
          source: "discovered",
          verification: "verified",
        },
      ],
    });
    const { service, fakeDriver, attachmentStore } = openFixture({ probe: textOnly });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Missing file rebuild",
      projectId: ids.project,
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const upload = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "deploy.yaml",
      mediaType: "application/yaml",
      bytes: new TextEncoder().encode("replicas: 3\n"),
    });
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "Check this config",
      attachmentIds: [upload.id],
    });

    // Remove the file from disk before Turn 2 rebuilds history.
    await attachmentStore.remove(created.thread.id, upload.id);

    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "Follow up anyway",
    });
    const priorUserBlock = (fakeDriver.sentTurns[1]?.context ?? []).find(
      (block) => block.kind === "user-message" && block.text.includes("Check this config"),
    );
    expect(priorUserBlock?.text).toBe("Check this config");
  });

  describe("what the person steered into a running folderless turn", () => {
    let steeredCount = 0;
    async function chatWithSteeredTurn(
      options: Parameters<typeof openFixture>[0],
      firstPrompt: string,
      steered: ReadonlyArray<string>,
      sender?: MessageSender,
    ) {
      const fixture = openFixture(options);
      const created = await fixture.service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Steered",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      await fixture.service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: firstPrompt,
      });
      const turn = fixture.service.read(created.thread.id).turns[0];
      if (turn === undefined) throw new Error("Expected a turn.");
      for (const body of steered) {
        journalThreadMessageSteered(fixture.persistence.journal, {
          mode: "chat",
          threadId: String(created.thread.id),
          turnKey: String(turn.id),
          messageId: `85000000-0000-4000-8000-0000000003${String(steeredCount++).padStart(2, "0")}`,
          body,
          steeredAt: "2026-10-03T12:00:05.000Z",
          sender,
          uuid: () => crypto.randomUUID(),
          actor: decodeEventActor({ kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID }),
        });
      }
      return { ...fixture, threadId: created.thread.id };
    }
    async function retryFirstTurn(
      fixture: Awaited<ReturnType<typeof chatWithSteeredTurn>>,
    ): Promise<void> {
      const view = fixture.service.read(fixture.threadId);
      const turn = view.turns[0];
      const attempt = turn?.attempts[0];
      if (turn === undefined || attempt === undefined) throw new Error("Expected an attempt.");
      await fixture.service.execute({
        kind: THREAD_COMMAND.text.retryTurn,
        threadId: fixture.threadId,
        expectedVersion: view.thread.version,
        turnId: turn.id,
        attemptId: attempt.id,
      });
    }

    it("retrying a steered folderless attempt sends the turn's message followed by what the person steered into it", async () => {
      const fixture = await chatWithSteeredTurn(undefined, "Build the report", [
        "Use staging.",
        "Skip the charts.",
      ]);
      expect(fixture.service.read(fixture.threadId).turns[0]?.steeredMessages).toHaveLength(2);
      await retryFirstTurn(fixture);
      expect(fixture.fakeDriver.sentTurns[1]?.prompt).toBe(
        "Build the report\n\nUse staging.\n\nSkip the charts.",
      );
    });

    it("keeps the stored prompt and the provider's retry input intact across display masking", async () => {
      const prompt = "Check ada@example.test at 192.0.2.1";
      const followUp = "Use /home/demo/report.md";
      const fixture = await chatWithSteeredTurn(undefined, prompt, [followUp]);
      const read = () => fixture.service.read(fixture.threadId);
      const view = read();
      const turn = view.turns[0];
      if (turn === undefined) throw new Error("Expected a turn.");
      const content = () =>
        fixture.persistence.readFolderlessContent(String(turn.userMessageRef.contentId));
      const stored = content();
      if (stored === undefined) throw new Error("Expected the stored prompt.");
      const before = Buffer.from(JSON.stringify(view));
      expect(displayText(stored.body, { enabled: true })).toBe("Check •••• at ••••");
      expect(displayText(stored.body, { enabled: false })).toBe(prompt);
      expect(Buffer.from(JSON.stringify(read()))).toEqual(before);
      await retryFirstTurn(fixture);
      expect(fixture.fakeDriver.sentTurns.map((sent) => sent.prompt)).toEqual([
        prompt,
        `${prompt}\n\n${followUp}`,
      ]);
      expect(content()).toEqual(stored);
    });

    it("retries a turn whose message is a / command with that message alone", async () => {
      const fixture = await chatWithSteeredTurn(undefined, "/review", ["Use staging."]);
      await retryFirstTurn(fixture);
      expect(fixture.fakeDriver.sentTurns[1]?.prompt).toBe("/review");
    });

    it("a later turn's host-rebuilt history carries a steered message after its turn's message", async () => {
      const fixture = await chatWithSteeredTurn(undefined, "Build the report", ["Use staging."]);
      await fixture.service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: fixture.threadId,
        expectedVersion: fixture.service.read(fixture.threadId).thread.version,
        prompt: "Now summarise it",
      });
      const history = fixture.fakeDriver.sentTurns[1]?.context?.find(
        (block) => block.kind === "user-message" && block.text.includes("Build the report"),
      );
      expect(history?.text).toBe("Build the report\n\nUse staging.");
    });

    it("a compaction reads a steered message with its turn's message", async () => {
      const fixture = await chatWithSteeredTurn(undefined, "Build the report", ["Use staging."]);
      const conversation = await fixture.service.sessionCompactionConversationWithAttachments(
        fixture.threadId,
      );
      expect(conversation.find((message) => message.role === "user")?.content).toBe(
        "Build the report\n\nUse staging.",
      );
    });

    it("a branch keeps what was steered into a carried turn, and who sent it", async () => {
      const sender: MessageSender = {
        kind: "thread",
        threadId: "85000000-0000-4000-8000-0000000003f2",
        confirmedByPerson: true,
      };
      const fixture = await chatWithSteeredTurn(
        undefined,
        "Build the report",
        ["Use staging."],
        sender,
      );
      const view = fixture.service.read(fixture.threadId);
      const turnId = view.turns[0]?.id;
      if (turnId === undefined) throw new Error("Expected a turn.");
      const branched = await fixture.service.execute({
        kind: THREAD_COMMAND.text.branch,
        threadId: fixture.threadId,
        expectedVersion: view.thread.version,
        turnId,
        title: "Another way",
        branchThreadId: "85000000-0000-4000-8000-0000000003f0",
      });
      if (branched.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const branchTurn = fixture.service.read(branched.thread.id).turns[0];
      expect(branchTurn?.steeredMessages?.map((message) => message.body)).toEqual(["Use staging."]);
      expect(branchTurn?.steeredMessages?.[0]?.sender).toMatchObject(sender);
      expect(String(branchTurn?.id)).not.toBe(String(turnId));
    });

    it("creates no branch when a carried steered message cannot be journaled, so the same branch id can be tried again", async () => {
      const fixture = await chatWithSteeredTurn(undefined, "Build the report", ["Use staging."]);
      const view = fixture.service.read(fixture.threadId);
      const turnId = view.turns[0]?.id;
      if (turnId === undefined) throw new Error("Expected a turn.");
      const branchThreadId = "85000000-0000-4000-8000-0000000003f1";
      const branchCommand = {
        kind: THREAD_COMMAND.text.branch,
        threadId: fixture.threadId,
        expectedVersion: view.thread.version,
        turnId,
        title: "Another way",
        branchThreadId,
      } as const;
      const journal = fixture.persistence.journal;
      const append = journal.append.bind(journal);
      vi.spyOn(journal, "append").mockImplementation((request, options) => {
        const appended = JSON.stringify(request);
        if (
          appended.includes('"eventName":"thread.message-steered@1"') &&
          appended.includes(branchThreadId)
        ) {
          throw new Error("disk full");
        }
        return append(request, options);
      });

      await expect(fixture.service.execute(branchCommand)).rejects.toThrow();
      vi.mocked(journal.append).mockRestore();
      expect(() => fixture.service.read(decodeThreadId(branchThreadId))).toThrow();

      const branched = await fixture.service.execute(branchCommand);
      if (branched.kind !== "thread-created") throw new Error("Expected thread-created result.");
      expect(
        fixture.service
          .read(branched.thread.id)
          .turns[0]?.steeredMessages?.map((message) => message.body),
      ).toEqual(["Use staging."]);
    });
  });

  it("carries earlier attached text without duplicating the retried turn's own attachment on a host-rebuilt retry", async () => {
    const textOnly = probeFixture({
      models: [
        {
          id: decodeProviderModelId("model-a"),
          displayName: "Model A",
          contextLimit: 200_000,
          reasoning: "supported",
          inputModalities: ["text"],
          options: [],
          source: "discovered",
          verification: "verified",
        },
      ],
    });
    const { service, fakeDriver } = openFixture({
      probe: textOnly,
      resumableHostConversation: true,
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Retry attached files",
      projectId: ids.project,
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const firstUpload = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "first.yaml",
      mediaType: "application/yaml",
      bytes: new TextEncoder().encode("stage: first\n"),
    });
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "First step",
      attachmentIds: [firstUpload.id],
    });
    const secondUpload = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId("84000000-0000-4000-8000-000000000017"),
      displayName: "second.yaml",
      mediaType: "application/yaml",
      bytes: new TextEncoder().encode("stage: second\n"),
    });
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "Second step",
      attachmentIds: [secondUpload.id],
    });
    const view = service.read(created.thread.id);
    const secondTurn = view.turns[1];
    const secondAttempt = secondTurn?.attempts[0];
    if (secondTurn === undefined || secondAttempt === undefined) {
      throw new Error("Expected second turn attempt.");
    }
    await service.execute({
      kind: THREAD_COMMAND.text.retryTurn,
      threadId: created.thread.id,
      expectedVersion: view.thread.version,
      turnId: secondTurn.id,
      attemptId: secondAttempt.id,
    });

    const retriedContext = fakeDriver.sentTurns[2]?.context ?? [];
    const firstHistory = retriedContext.find(
      (block) => block.kind === "user-message" && block.text.includes("First step"),
    );
    expect(firstHistory?.text).toContain("stage: first");
    const secondFileBlocks = retriedContext.filter((block) => block.text.includes("stage: second"));
    expect(secondFileBlocks).toHaveLength(1);
  });

  it("includes attached file text in requested compaction materials and carries the summary plus uncompacted attachments into later rebuilt turns", async () => {
    const textOnly = probeFixture({
      models: [
        {
          id: decodeProviderModelId("model-a"),
          displayName: "Model A",
          contextLimit: 8_000,
          reasoning: "supported",
          inputModalities: ["text"],
          options: [],
          source: "discovered",
          verification: "verified",
        },
      ],
    });
    const { service, fakeDriver, contextHarness } = openFixture({ probe: textOnly });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Requested compaction attachments",
      projectId: ids.project,
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const firstUpload = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "deploy.yaml",
      mediaType: "application/yaml",
      bytes: new TextEncoder().encode(`replicas: 3\n${"# note ".repeat(600)}`),
    });
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "Review this deployment",
      attachmentIds: [firstUpload.id],
    });
    const secondUpload = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId("84000000-0000-4000-8000-000000000018"),
      displayName: "scaling.yaml",
      mediaType: "application/yaml",
      bytes: new TextEncoder().encode(`maxReplicas: 10\n${"# scale ".repeat(600)}`),
    });
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "Add autoscaling",
      attachmentIds: [secondUpload.id],
    });
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "Check readiness",
    });

    const subject = decodeContextSubjectRef({
      aggregateType: "thread.text",
      aggregateId: created.thread.id,
    });
    const compactionConversation = await service.sessionCompactionConversationWithAttachments(
      created.thread.id,
    );
    expect(compactionConversation[0]?.content).toContain(
      'The person attached a file, "deploy.yaml" (application/yaml). Its text follows',
    );
    expect(compactionConversation[0]?.content).toContain("replicas: 3");

    const compactionId = decodeContextCompactionId("84000000-0000-4000-8000-000000000098");
    const requested = contextHarness.requestCompaction({
      subject,
      compactionId,
      executor: {
        kind: "host",
        providerInstanceId: decodeProviderInstanceId(ids.provider),
        modelId: decodeProviderModelId("model-a"),
      },
      requestedBy: "local-window",
    });
    if (requested.kind !== "requested") throw new Error("Expected requested compaction.");
    const seenMaterials: Array<string> = [];
    await contextHarness.compactSession({
      subject,
      compactionId,
      conversation: compactionConversation,
      plannedVersion: requested.version,
      generateSummary: async (request) => {
        seenMaterials.push(...request.materials.map((material) => material.content));
        return {
          kind: "generated",
          summary: {
            content: "Summary: deploy.yaml configures replicas: 3.",
            summaryTokens: { kind: "known", tokens: 12, accuracy: "conservative-heuristic" },
          },
        };
      },
      reportedUsage: () => undefined,
      subjectAvailability: () => "available",
    });
    expect(seenMaterials.join("\n")).toContain("replicas: 3");

    // Turn 4 rebuilds history using the summary for compacted Turn 1 and raw attachment text for uncompacted Turn 2.
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "Proceed with rollout",
    });
    const rebuiltContext = fakeDriver.sentTurns[3]?.context ?? [];
    expect(rebuiltContext.find((block) => block.kind === "conversation-summary")?.text).toContain(
      "Summary: deploy.yaml configures replicas: 3.",
    );
    expect(
      rebuiltContext.some(
        (block) => block.kind === "user-message" && block.text.includes("Review this deployment"),
      ),
    ).toBe(false);
    const secondHistory = rebuiltContext.find(
      (block) => block.kind === "user-message" && block.text.includes("Add autoscaling"),
    );
    expect(secondHistory?.text).toContain("maxReplicas: 10");
  });

  it("refuses a binary file the model cannot read before any turn is journaled", async () => {
    const { service, fakeDriver } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Files",
      projectId: ids.project,
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const upload = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "bundle.zip",
      mediaType: "application/zip",
      bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff]),
    });
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: service.read(created.thread.id).thread.version,
        prompt: "Unpack this",
        attachmentIds: [upload.id],
      }),
    ).rejects.toMatchObject({
      failure: {
        category: "unsupported",
        message: expect.stringMatching(/^bundle\.zip is not text.*thread with folder access/),
      },
    });
    expect(service.read(created.thread.id).turns).toEqual([]);
    expect(fakeDriver.sentTurns).toEqual([]);
  });

  it("refuses an image Sees images cannot describe, with its reason, before any turn is journaled", async () => {
    const textOnly = probeFixture({
      capabilities: { ...searxngResearchProbe().capabilities, nativeAttachments: "unsupported" },
    });
    const { service, fakeDriver } = openFixture({
      probe: textOnly,
      describeImages: async () => ({
        status: "refused",
        reason: "Luna can't read images. Set a model that sees images in Model roles.",
      }),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Images",
      projectId: ids.project,
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const upload = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "login.png",
      mediaType: "image/png",
      bytes: new Uint8Array([137, 80, 78, 71]),
    });
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: service.read(created.thread.id).thread.version,
        prompt: "What is wrong?",
        attachmentIds: [upload.id],
      }),
    ).rejects.toMatchObject({
      failure: { message: "Luna can't read images. Set a model that sees images in Model roles." },
    });
    expect(service.read(created.thread.id).turns).toEqual([]);
    expect(fakeDriver.sentTurns).toEqual([]);
  });

  it("purges an unsent attachment but refuses to discard durable turn evidence", async () => {
    const { service } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Attachment drafts",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const discarded = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId("84000000-0000-4000-8000-000000000091"),
      displayName: "discard-me.txt",
      mediaType: "text/plain",
      bytes: new TextEncoder().encode("draft"),
    });

    await expect(service.discardAttachment(created.thread.id, discarded.id)).resolves.toMatchObject(
      {
        id: discarded.id,
        status: "purged",
      },
    );
    expect(service.read(created.thread.id).attachments).toEqual([
      expect.objectContaining({ id: discarded.id, status: "purged" }),
    ]);
    await expect(service.readAttachment(created.thread.id, discarded.id)).rejects.toMatchObject({
      failure: { category: "invalid" },
    });

    const retained = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId("84000000-0000-4000-8000-000000000092"),
      displayName: "retain-me.txt",
      mediaType: "text/plain",
      bytes: new TextEncoder().encode("evidence"),
    });
    const current = service.read(created.thread.id);
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: current.thread.version,
      prompt: "Use this evidence",
      attachmentIds: [retained.id],
    });

    await expect(service.discardAttachment(created.thread.id, retained.id)).rejects.toMatchObject({
      failure: { category: "invalid" },
    });
    await expect(service.readAttachment(created.thread.id, retained.id)).resolves.toEqual(
      new TextEncoder().encode("evidence"),
    );
  });

  it("refuses queued attachment discard and replacement before journaling, and retains it during recovery", async () => {
    const { service, attachmentStore, persistence } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Queued image",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const upload = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "queued.txt",
      mediaType: "text/plain",
      bytes: new TextEncoder().encode("queued bytes"),
    });
    expect(
      attachmentStore.claimQueued(created.thread.id, "queued-message", [
        {
          folderlessThreadId: upload.threadId,
          folderlessAttachmentId: upload.id,
          displayName: upload.displayName,
          size: upload.byteLength,
          hash: upload.digest,
          finalizedAt: upload.createdAt,
        },
      ]),
    ).toEqual({ status: "ok" });
    const before = service.read(created.thread.id);
    await expect(service.discardAttachment(created.thread.id, upload.id)).rejects.toMatchObject({
      failure: { category: "invalid" },
    });
    await expect(
      service.uploadAttachment({
        threadId: created.thread.id,
        attachmentId: upload.id,
        displayName: "replacement.txt",
        mediaType: "text/plain",
        bytes: new Uint8Array([9]),
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    const readView = vi.spyOn(persistence, "readFolderlessThreadView");
    await service.recoverManagedAttachments();
    expect(readView).not.toHaveBeenCalled();
    expect(service.read(created.thread.id)).toEqual(before);
    await expect(service.readAttachment(created.thread.id, upload.id)).resolves.toEqual(
      new TextEncoder().encode("queued bytes"),
    );
    expect(
      await attachmentStore.releaseQueued(created.thread.id, "queued-message", {
        disposition: "draft",
      }),
    ).toEqual({ status: "ok" });
    await expect(service.discardAttachment(created.thread.id, upload.id)).resolves.toMatchObject({
      status: "purged",
    });
  });

  it("recovers abandoned finalized drafts while retaining turn-referenced attachments", async () => {
    const { service, persistence } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Attachment recovery",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const abandoned = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId("84000000-0000-4000-8000-000000000093"),
      displayName: "abandoned.txt",
      mediaType: "text/plain",
      bytes: new TextEncoder().encode("abandoned"),
    });
    const retained = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId("84000000-0000-4000-8000-000000000094"),
      displayName: "retained.txt",
      mediaType: "text/plain",
      bytes: new TextEncoder().encode("retained"),
    });
    const current = service.read(created.thread.id);
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: current.thread.version,
      prompt: "Retain this",
      attachmentIds: [retained.id],
    });

    const readView = vi.spyOn(persistence, "readFolderlessThreadView");
    await service.recoverManagedAttachments();
    expect(readView).not.toHaveBeenCalled();

    expect(service.read(created.thread.id).attachments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: abandoned.id, status: "purged" }),
        expect.objectContaining({ id: retained.id, status: "finalized" }),
      ]),
    );
    await expect(service.readAttachment(created.thread.id, retained.id)).resolves.toEqual(
      new TextEncoder().encode("retained"),
    );
  });

  it("attributes explicit preview selections through the context planner as removable workspace context", async () => {
    const { service, fakeDriver, dataDirectory, contextHarness } = openFixture();
    const planSpy = vi.spyOn(contextHarness, "planTurn");
    const userProjectRoot = join(dataDirectory, "user-project-root");
    mkdtempSync(userProjectRoot);

    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Hello",
      projectId: ids.project,
    });
    expect(created.kind).toBe("thread-created");
    if (created.kind !== "thread-created") {
      throw new Error("Expected thread-created result.");
    }

    const selectionId = decodePreviewContextSelectionId("11111111-2222-4333-8444-555555555555");
    const targetId = decodePreviewTargetId("22222222-3333-4444-8555-666666666666");
    const afterCreate = service.read(created.thread.id);
    const sendTurn = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: afterCreate.thread.version,
      prompt: "Summarize the report",
      previewSelections: [
        {
          id: selectionId,
          displayName: "report.pdf",
          selection: {
            kind: "pdf",
            targetId,
            sourceVersion: {
              contentSha256: decodeContentSha256(
                "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
              ),
              byteSize: 1024,
              observedAt: "2026-07-22T00:00:00.000Z",
            },
            page: 1,
          },
        },
      ],
    });
    expect(sendTurn.kind).toBe("turn-created");

    const planned = planSpy.mock.calls.at(-1)?.[0];
    const selectionEntries = planned?.entries.filter(
      (entry) => entry.source.kind === "preview-selection",
    );
    expect(selectionEntries).toHaveLength(1);
    expect(selectionEntries?.[0]?.state).toBe("referenced");
    expect(selectionEntries?.[0]?.posture).toBe("compressible");
    expect(selectionEntries?.[0]?.label).toBe("report.pdf");
    expect(fakeDriver.acquireInputs[0]).toMatchObject({ mode: "chat" });
  });

  it("releases a folderless turn and the host drain if setup fails after acceptance", async () => {
    const drain = new HostDrain({ now: Date.now });
    const { service, fakeDriver } = openFixture({
      runtimeScratch: {
        forLaunch: async () => {
          throw new Error("scratch unavailable");
        },
      },
      nativeHarness: {
        contextFor: () => [],
        acceptTurn: (scope) => drain.accept(scope),
        turnStarted: (scope) => drain.turnStarted(scope),
        turnCompleted: async () => undefined,
        turnEnded: (scope) => drain.turnEnded(scope),
      },
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Scratch",
    });
    if (created.kind !== "thread-created") throw new Error("Expected a text thread.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Hello",
    });
    expect(fakeDriver.sentTurns).toHaveLength(0);
    expect(service.read(created.thread.id).turns[0]?.attempts[0]?.outcome).toBe("interrupted");
    expect(service.isTurnActive(created.thread.id)).toBe(false);
    expect(drain.enter(10)).toEqual({ state: "drained" });
  });

  it("names the session a turn opens before the provider opens it", async () => {
    const named: Array<string | undefined> = [];
    const { service, fakeDriver } = openFixture({
      nativeHarness: {
        contextFor: () => [],
        turnStarted: (scope) => {
          expect(fakeDriver.startedSessionIds).toEqual([]);
          named.push(scope.sessionId);
        },
        turnCompleted: async () => undefined,
      },
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Scratch",
    });
    if (created.kind !== "thread-created") throw new Error("Expected a text thread.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Hello",
    });
    await vi.waitFor(() => expect(fakeDriver.startedSessionIds).toHaveLength(1));
    expect(named).toEqual(fakeDriver.startedSessionIds);
  });

  it("hands the thread's runtime scratch to the turn's runtime", async () => {
    const scratch = { kind: "thread", folder: "/octant-data/runtime-scratch/thread" } as const;
    const forLaunch = vi.fn(async () => scratch);
    const { service, fakeDriver } = openFixture({ runtimeScratch: { forLaunch } });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Scratch",
    });
    if (created.kind !== "thread-created") throw new Error("Expected a text thread.");

    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Say hello",
    });

    expect(sent.kind).toBe("turn-created");
    await vi.waitFor(() => expect(fakeDriver.acquireInputs.length).toBeGreaterThan(0));
    expect(forLaunch).toHaveBeenCalledWith({ mode: "chat", threadId: String(created.thread.id) });
    expect(fakeDriver.acquireInputs[0]?.runtimeScratch).toEqual(scratch);
  });

  it("attributes explicit canvas selections through the context planner as removable workspace context", async () => {
    const { service, fakeDriver, contextHarness } = openFixture();
    const planSpy = vi.spyOn(contextHarness, "planTurn");

    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Hello",
      projectId: ids.project,
    });
    expect(created.kind).toBe("thread-created");
    if (created.kind !== "thread-created") {
      throw new Error("Expected thread-created result.");
    }

    const selectionId = decodeCanvasContextSelectionId("33333333-3333-4333-8333-333333333333");
    const canvasId = decodeCanvasId("11111111-1111-4111-8111-111111111111");
    const versionId = decodeCanvasVersionId("22222222-2222-4222-8222-222222222222");
    const afterCreate = service.read(created.thread.id);
    const sendTurn = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: afterCreate.thread.version,
      prompt: "Use the quarterly artifact",
      canvasSelections: [
        {
          id: selectionId,
          canvasId,
          versionId,
          sequence: 2,
          displayName: "Quarterly summary",
          scope: "whole-canvas",
        },
      ],
    });
    expect(sendTurn.kind).toBe("turn-created");

    const planned = planSpy.mock.calls.at(-1)?.[0];
    const selectionEntries = planned?.entries.filter(
      (entry) => entry.source.kind === "canvas-selection",
    );
    expect(selectionEntries).toHaveLength(1);
    expect(selectionEntries?.[0]?.state).toBe("referenced");
    expect(selectionEntries?.[0]?.posture).toBe("compressible");
    expect(selectionEntries?.[0]?.label).toBe("Quarterly summary");
    expect(fakeDriver.acquireInputs[0]).toMatchObject({ mode: "chat" });
  });

  it("revalidates structured extension selections at send, persists exact identity, and forwards only planned context", async () => {
    const extensionSelection = {
      kind: "plugin" as const,
      extensionId: "30000000-0000-4000-8000-000000000001" as never,
      packageId: "31000000-0000-4000-8000-000000000001" as never,
      componentId: "instructions" as never,
      packageVersion: "1.2.3" as never,
      packageDigest: `sha256:${"a".repeat(64)}` as never,
      catalogEpoch: `sha256:${"c".repeat(64)}` as never,
      origin: { kind: "draft" as const, reference: "draft-1" },
    };
    const resolveExtensionSelectionContext = vi.fn(async (input) => ({
      selections: input.selections,
      entries: [
        {
          contextEntry: decodeContextEntry({
            id: "30000000-0000-4000-8000-000000000002",
            source: { kind: "plugin", referenceId: "plugin:build-tools" },
            category: "extension-instructions",
            label: "Build guidance",
            eligibility: {
              providerInstanceId: ids.provider,
              status: "eligible",
              reason: "selected-provider",
            },
            posture: "required",
            retention: "active",
            priority: 0,
            originalSize: 8,
            includedSize: 8,
            tokens: { kind: "known", tokens: 8, accuracy: "exact-tokenizer" },
            state: "included",
            introducedAtTurn: 1,
            lastUsedAtTurn: 1,
            reuseCount: 0,
            preview: { redacted: true, label: "Build guidance" },
          }),
          providerContext: {
            kind: "instructions" as const,
            text: "Use only the selected build guidance.",
          },
        },
      ],
      toolSet: {
        definitions: [
          {
            name: "build_project",
            inputSchema: { type: "object", properties: {}, required: [] },
          },
        ],
        execute: vi.fn(async () => ({ result: { status: "built" } })),
      },
    }));
    const { service, fakeDriver } = openFixture({
      resolveExtensionSelectionContext,
      probe: searxngResearchProbe(),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Extensions",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Build this",
      extensionSelections: [extensionSelection],
    });

    expect(sent.kind).toBe("turn-created");
    if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
    expect(resolveExtensionSelectionContext).toHaveBeenCalledWith({
      phase: "send",
      thread: expect.objectContaining({ id: created.thread.id }),
      selections: [extensionSelection],
    });
    expect(sent.turn.extensionSelections).toEqual([
      {
        ...extensionSelection,
        origin: { kind: "turn", reference: String(sent.turn.id) },
      },
    ]);
    expect(fakeDriver.sentTurns[0]?.context).toContainEqual({
      kind: "instructions",
      text: "Use only the selected build guidance.",
    });
    expect(fakeDriver.sentTurns[0]?.tools.map(({ name }) => name)).toEqual([
      "web-search",
      "build_project",
    ]);
    expect(fakeDriver.sentTurns[0]?.tools[0]).toEqual(WEB_SEARCH_TOOL_DEFINITION);
  });

  it("blocks provider handoff before provider acquisition when extension authority drifts", async () => {
    const extensionSelection = {
      kind: "plugin" as const,
      extensionId: "30000000-0000-4000-8000-000000000001" as never,
      packageId: "31000000-0000-4000-8000-000000000001" as never,
      componentId: "instructions" as never,
      packageVersion: "1.2.3" as never,
      packageDigest: `sha256:${"a".repeat(64)}` as never,
      catalogEpoch: `sha256:${"c".repeat(64)}` as never,
      origin: { kind: "draft" as const, reference: "draft-handoff" },
    };
    const resolveExtensionSelectionContext = vi.fn(async (input) => {
      if (input.phase === "provider-handoff") {
        throw new FolderlessThreadServiceError({
          category: "unavailable",
          message: "Selected extension authority changed before provider handoff.",
        });
      }
      return { selections: input.selections, entries: [] };
    });
    const { service, fakeDriver, persistence } = openFixture({ resolveExtensionSelectionContext });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Blocked provider handoff",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Do not hand off",
      extensionSelections: [extensionSelection],
    });

    expect(sent.kind).toBe("turn-created");
    expect(resolveExtensionSelectionContext.mock.calls.map(([input]) => input.phase)).toEqual([
      "send",
      "provider-handoff",
    ]);
    expect(fakeDriver.acquireInputs).toHaveLength(0);
    expect(fakeDriver.sentTurns).toHaveLength(0);
    const attempt = service.read(created.thread.id).turns[0]?.attempts[0];
    expect(attempt?.outcome).toBe("failed");
    expect(attempt?.failure).toEqual({
      code: "unavailable",
      message: "Selected extension authority changed before provider handoff.",
    });
    // A refusal thrown before provider acquisition is a host rejection, not a
    // provider incident: support exports must not attribute it to the provider.
    expect(
      readDiagnosticsFailureIncident(
        persistence.connection,
        service.read(created.thread.id).turns[0]!.attempts[0]!.id,
      ),
    ).toBeUndefined();
  });

  it("offers a connector marked for every new thread in a new text thread without @, and unmarking leaves that thread unchanged", async () => {
    const marked = "30000000-0000-4000-8000-000000000009";
    let marks: ReadonlyArray<string> = [];
    const resolveExtensionSelectionContext = vi.fn(async (input) => ({
      selections: input.selections,
      entries: [],
    }));
    const { service } = openFixture({
      resolveExtensionSelectionContext,
      newThreadOfferIds: () => marks,
    });
    const before = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Started before the mark",
    });
    marks = [marked];
    const after = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Started after the mark",
    });
    if (before.kind !== "thread-created" || after.kind !== "thread-created")
      throw new Error("Expected thread-created results.");
    expect(before.thread.offeredExtensionIds).toBeUndefined();
    expect(after.thread.offeredExtensionIds).toEqual([marked]);

    marks = [];
    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: after.thread.id,
      expectedVersion: after.thread.version,
      prompt: "Use what this thread started with",
    });
    expect(sent.kind).toBe("turn-created");
    expect(resolveExtensionSelectionContext).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: "send",
        selections: [],
        thread: expect.objectContaining({ offeredExtensionIds: [marked] }),
      }),
    );
    // The turn records only what the person named; none was named.
    expect(service.read(after.thread.id).turns[0]?.extensionSelections).toBeUndefined();
  });

  it("a text thread on a model without tool support skips its offered connectors and still runs", async () => {
    const marked = "30000000-0000-4000-8000-000000000010";
    const resolveExtensionSelectionContext = vi.fn(async (input) => ({
      selections: input.selections,
      entries: [],
      // The marked connector's tools, which this model could never carry.
      ...(input.skipOffered === true
        ? {}
        : {
            toolSet: {
              definitions: [{ name: "marked_search", inputSchema: { type: "object" } }],
              execute: async () => ({ result: {} }),
            },
          }),
    }));
    const { service, fakeDriver } = openFixture({
      probe: probeFixture({
        capabilities: { ...probeFixture().capabilities, appManagedTools: "unsupported" },
      }),
      resolveExtensionSelectionContext,
      newThreadOfferIds: () => [marked],
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Marked, on a model without tools",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    expect(created.thread.offeredExtensionIds).toEqual([marked]);
    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Answer without the marked connector",
    });
    expect(sent.kind).toBe("turn-created");
    expect(
      resolveExtensionSelectionContext.mock.calls.some(([input]) => input.skipOffered !== true),
    ).toBe(false);
    expect(fakeDriver.sentTurns).toHaveLength(1);
    expect(service.read(created.thread.id).turns[0]?.attempts[0]?.outcome).not.toBe("failed");
  });

  it("settles a thrown waiting refusal as interrupted so the attempt can be retried", async () => {
    const extensionSelection = {
      kind: "plugin" as const,
      extensionId: "30000000-0000-4000-8000-000000000002" as never,
      packageId: "31000000-0000-4000-8000-000000000002" as never,
      componentId: "instructions" as never,
      packageVersion: "1.2.3" as never,
      packageDigest: `sha256:${"b".repeat(64)}` as never,
      catalogEpoch: `sha256:${"d".repeat(64)}` as never,
      origin: { kind: "draft" as const, reference: "draft-handoff" },
    };
    const resolveExtensionSelectionContext = vi.fn(async (input) => {
      if (input.phase === "provider-handoff") {
        throw new FolderlessThreadServiceError({
          category: "waiting",
          message: "Selected extension is still preparing.",
        });
      }
      return { selections: input.selections, entries: [] };
    });
    const { service, fakeDriver } = openFixture({ resolveExtensionSelectionContext });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Waiting handoff refusal",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Wait for the extension",
      extensionSelections: [extensionSelection],
    });

    expect(sent.kind).toBe("turn-created");
    expect(fakeDriver.acquireInputs).toHaveLength(0);
    const attempt = service.read(created.thread.id).turns[0]?.attempts[0];
    expect(attempt?.outcome).toBe("interrupted");
    expect(attempt?.failure).toEqual({
      code: "waiting",
      message: "Selected extension is still preparing.",
    });
  });

  it("reattaches an interrupted provider session via ProviderConnection.resume with the exact persisted resume cursor and becomes Waiting without sending", async () => {
    const { service, fakeDriver } = openFixture({ turnOutcome: "interrupted" });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Resume session",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Continue this",
    });
    if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "interrupted",
    );
    const interrupted = service.read(created.thread.id);
    const interruptedAttempt = interrupted.turns[0]!.attempts[0]!;
    expect(interruptedAttempt.outcome).toBe("interrupted");
    expect(interruptedAttempt.resumeCursor).toEqual({
      driverKind: "openai-compatible",
      value: `session-${String(interruptedAttempt.providerSessionId)}`,
    });
    const sentTurnCount = fakeDriver.sentTurns.length;

    const resumed = await service.execute({
      kind: THREAD_COMMAND.text.resumeTurn,
      threadId: created.thread.id,
      expectedVersion: interrupted.thread.version,
      turnId: sent.turn.id,
      attemptId: interruptedAttempt.id,
    });
    expect(resumed).toMatchObject({ kind: "attempt-updated" });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "waiting",
      { timeoutMs: 10_000 },
    );

    expect(fakeDriver.resumeInputs).toHaveLength(1);
    expect(fakeDriver.resumeInputs[0]?.resumeCursor).toEqual(interruptedAttempt.resumeCursor);
    expect(fakeDriver.resumeInputs[0]?.sessionId).toBe(
      String(interruptedAttempt.providerSessionId),
    );
    // Session reattachment must NOT call send — that would create a new
    // provider turn, duplicating the original prompt, context, attachments,
    // and tools into a session that already contains the interrupted turn.
    expect(fakeDriver.sentTurns).toHaveLength(sentTurnCount);
    const finalView = service.read(created.thread.id);
    const resumedAttempt = finalView.turns[0]!.attempts.at(-1)!;
    // Resume reattaches the session and becomes Waiting — no generation is
    // continued. Real drivers emit no terminal events from resume alone.
    expect(resumedAttempt.outcome).toBe("waiting");
    expect(resumedAttempt.providerSessionId).toBe(interruptedAttempt.providerSessionId);
    expect(resumedAttempt.resumeCursor).toEqual(interruptedAttempt.resumeCursor);
    expect(resumedAttempt.id).not.toBe(interruptedAttempt.id);
  });

  it("fails closed before ProviderConnection.resume when extension authority drifts at the resume boundary", async () => {
    const extensionSelection = {
      kind: "plugin" as const,
      extensionId: "30000000-0000-4000-8000-000000000001" as never,
      packageId: "31000000-0000-4000-8000-000000000001" as never,
      componentId: "instructions" as never,
      packageVersion: "1.2.3" as never,
      packageDigest: `sha256:${"a".repeat(64)}` as never,
      catalogEpoch: `sha256:${"c".repeat(64)}` as never,
      origin: { kind: "draft" as const, reference: "draft-resume" },
    };
    const resolveExtensionSelectionContext = vi.fn(async (input: { readonly phase: string }) => {
      if (input.phase === "resume") {
        throw new FolderlessThreadServiceError({
          category: "unavailable",
          message: "Selected extension authority drifted before provider resume.",
        });
      }
      return { selections: [extensionSelection], entries: [] };
    });
    const { service, fakeDriver } = openFixture({
      turnOutcome: "interrupted",
      resolveExtensionSelectionContext,
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Blocked resume",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Do not resume",
      extensionSelections: [extensionSelection],
    });
    if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "interrupted",
    );
    const interrupted = service.read(created.thread.id);
    const interruptedAttempt = interrupted.turns[0]!.attempts[0]!;
    const acquireCount = fakeDriver.acquireInputs.length;
    const resumeCount = fakeDriver.resumeInputs.length;
    const sentTurnCount = fakeDriver.sentTurns.length;

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.resumeTurn,
        threadId: created.thread.id,
        expectedVersion: interrupted.thread.version,
        turnId: sent.turn.id,
        attemptId: interruptedAttempt.id,
      }),
    ).rejects.toThrow();
    expect(resolveExtensionSelectionContext.mock.calls.map(([input]) => input.phase)).toContain(
      "resume",
    );
    // Stale selections contribute zero provider side effects: no new acquire,
    // no resume call, no send, no context/tool/credential leakage.
    expect(fakeDriver.acquireInputs).toHaveLength(acquireCount);
    expect(fakeDriver.resumeInputs).toHaveLength(resumeCount);
    expect(fakeDriver.sentTurns).toHaveLength(sentTurnCount);
    const finalView = service.read(created.thread.id);
    const resumeAttempt = finalView.turns[0]!.attempts.at(-1)!;
    expect(resumeAttempt.id).toBe(interruptedAttempt.id);
    expect(resumeAttempt.outcome).toBe("interrupted");
  });

  it("fails closed before probe/credential/attachment/app-tool/context work when extension authority drifts at the resume boundary", async () => {
    const extensionSelection = {
      kind: "plugin" as const,
      extensionId: "30000000-0000-4000-8000-000000000001" as never,
      packageId: "31000000-0000-4000-8000-000000000001" as never,
      componentId: "instructions" as never,
      packageVersion: "1.2.3" as never,
      packageDigest: `sha256:${"a".repeat(64)}` as never,
      catalogEpoch: `sha256:${"c".repeat(64)}` as never,
      origin: { kind: "draft" as const, reference: "draft-resume-strict" },
    };
    let probeCallCount = 0;
    let appManagedToolsCallCount = 0;
    const resolveExtensionSelectionContext = vi.fn(async (input: { readonly phase: string }) => {
      if (input.phase === "resume") {
        throw new FolderlessThreadServiceError({
          category: "unavailable",
          message: "Selected extension authority drifted before provider resume.",
        });
      }
      return { selections: [extensionSelection], entries: [] };
    });
    const acquireInputs: ProviderAcquireInput[] = [];
    const resumeInputs: Array<{
      readonly sessionId: string;
      readonly resumeCursor: { readonly driverKind: string; readonly value: string };
    }> = [];
    const sentTurns: Array<{ readonly sessionId: string; readonly prompt: string }> = [];
    const queue = Effect.runSync(Queue.unbounded<never>());
    const connectionDriver = {
      subscribe: Effect.succeed(Stream.fromQueue(queue)),
      start: (input: { readonly sessionId: string }) =>
        Effect.sync(() => {
          return {
            sessionId: input.sessionId,
            resumeCursor: {
              driverKind: "openai-compatible" as const,
              value: `session-${input.sessionId}`,
            },
          };
        }),
      resume: (input: {
        readonly sessionId: string;
        readonly resumeCursor: { readonly driverKind: string; readonly value: string };
      }) =>
        Effect.sync(() => {
          resumeInputs.push(input);
          return { sessionId: input.sessionId, resumeCursor: input.resumeCursor };
        }),
      send: (input: { readonly sessionId: string; readonly prompt: string }) =>
        Effect.gen(function* () {
          sentTurns.push(input);
          yield* Queue.offer(queue, { kind: "interrupted", sessionId: input.sessionId } as never);
        }),
      interrupt: () => Effect.void,
      stop: () => Effect.void,
      answerApproval: () => Effect.void,
      answerUserInput: () => Effect.void,
      answerTool: () => Effect.void,
    };
    const spyDriver = {
      kind: "openai-compatible" as const,
      probe: () =>
        Effect.sync(() => {
          probeCallCount += 1;
          return probeFixture();
        }),
      acquire: (input: ProviderAcquireInput) => {
        acquireInputs.push(input);
        return Effect.succeed(connectionDriver);
      },
    } as unknown as ProviderDriver;
    const { service } = openFixture({
      driver: spyDriver,
      turnOutcome: "interrupted",
      resolveExtensionSelectionContext,
      resolveAppManagedTools: () => {
        appManagedToolsCallCount += 1;
        return undefined;
      },
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Strict drift boundary",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Do not resume strictly",
      extensionSelections: [extensionSelection],
    });
    if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "interrupted",
    );
    const interrupted = service.read(created.thread.id);
    const interruptedAttempt = interrupted.turns[0]!.attempts[0]!;
    const probeCountBeforeResume = probeCallCount;
    const appToolsCountBeforeResume = appManagedToolsCallCount;
    const acquireCountBeforeResume = acquireInputs.length;
    const resumeCountBeforeResume = resumeInputs.length;
    const sentTurnCountBeforeResume = sentTurns.length;
    const threadVersionBeforeResume = interrupted.thread.version;

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.resumeTurn,
        threadId: created.thread.id,
        expectedVersion: interrupted.thread.version,
        turnId: sent.turn.id,
        attemptId: interruptedAttempt.id,
      }),
    ).rejects.toThrow();

    // Only the authoritative extension revalidation ("resume" phase) may run.
    // All provider/credential/attachment/app-tool/context side effects must
    // remain zero.
    expect(probeCallCount).toBe(probeCountBeforeResume);
    expect(appManagedToolsCallCount).toBe(appToolsCountBeforeResume);
    expect(acquireInputs).toHaveLength(acquireCountBeforeResume);
    expect(resumeInputs).toHaveLength(resumeCountBeforeResume);
    expect(sentTurns).toHaveLength(sentTurnCountBeforeResume);
    // No new attempt/journal mutation may be committed.
    const finalView = service.read(created.thread.id);
    expect(finalView.thread.version).toBe(threadVersionBeforeResume);
    const resumeAttempt = finalView.turns[0]!.attempts.at(-1)!;
    expect(resumeAttempt.id).toBe(interruptedAttempt.id);
    expect(resumeAttempt.outcome).toBe("interrupted");
  });

  it("rejects resume of an attempt without a persisted provider resume cursor", async () => {
    const noCursorQueue = Effect.runSync(Queue.unbounded<never>());
    const driver: ProviderDriver = {
      kind: "openai-compatible",
      probe: () => Effect.succeed(probeFixture()),
      acquire: () =>
        Effect.succeed({
          subscribe: Effect.succeed(Stream.fromQueue(noCursorQueue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.succeed({ sessionId: input.sessionId }),
          resume: () => Effect.void,
          send: (input: { readonly sessionId: string }) =>
            Effect.gen(function* () {
              yield* Queue.offer(noCursorQueue, {
                kind: "interrupted",
                sessionId: input.sessionId,
                message: "checkpoint",
              } as never);
            }),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        } as never),
    } as unknown as ProviderDriver;
    const { service } = openFixture({ driver });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "No cursor",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "No cursor",
    });
    if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "interrupted",
    );
    const interrupted = service.read(created.thread.id);
    const interruptedAttempt = interrupted.turns[0]!.attempts[0]!;
    expect(interruptedAttempt.resumeCursor).toBeUndefined();
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.resumeTurn,
        threadId: created.thread.id,
        expectedVersion: interrupted.thread.version,
        turnId: sent.turn.id,
        attemptId: interruptedAttempt.id,
      }),
    ).rejects.toThrow();
  });

  it("maps a stale-resume provider failure to Waiting, preserving identity and cursor without subsequent provider actions", async () => {
    const staleResumeQueue = Effect.runSync(Queue.unbounded<never>());
    const staleResumeDriver: ProviderDriver = {
      kind: "openai-compatible",
      probe: () => Effect.succeed(probeFixture()),
      acquire: () =>
        Effect.succeed({
          subscribe: Effect.succeed(Stream.fromQueue(staleResumeQueue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.succeed({
              sessionId: input.sessionId,
              resumeCursor: {
                driverKind: "openai-compatible" as const,
                value: `session-${input.sessionId}`,
              },
            }),
          resume: () =>
            Effect.fail({
              kind: "provider-failure" as const,
              category: "stale-resume" as const,
              message: "Provider session is no longer available for resume.",
            } as never),
          send: (input: { readonly sessionId: string }) =>
            Effect.gen(function* () {
              yield* Queue.offer(staleResumeQueue, {
                kind: "interrupted",
                sessionId: input.sessionId,
                message: "checkpoint",
              } as never);
            }),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        } as never),
    } as unknown as ProviderDriver;
    const { service } = openFixture({ driver: staleResumeDriver });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Stale resume",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Will go stale",
    });
    if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "interrupted",
    );
    const interrupted = service.read(created.thread.id);
    const interruptedAttempt = interrupted.turns[0]!.attempts[0]!;
    expect(interruptedAttempt.resumeCursor).toBeDefined();

    const resumed = await service.execute({
      kind: THREAD_COMMAND.text.resumeTurn,
      threadId: created.thread.id,
      expectedVersion: interrupted.thread.version,
      turnId: sent.turn.id,
      attemptId: interruptedAttempt.id,
    });
    expect(resumed).toMatchObject({ kind: "attempt-updated" });
    // stale-resume must map to Waiting, never Done or failed.
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "waiting",
      { timeoutMs: 10_000 },
    );
    const finalView = service.read(created.thread.id);
    const resumeAttempt = finalView.turns[0]!.attempts.at(-1)!;
    expect(resumeAttempt.outcome).toBe("waiting");
    // Identity and cursor remain auditable on the new attempt.
    expect(resumeAttempt.providerSessionId).toBe(interruptedAttempt.providerSessionId);
    expect(resumeAttempt.resumeCursor).toEqual(interruptedAttempt.resumeCursor);
    expect(resumeAttempt.id).not.toBe(interruptedAttempt.id);
  });

  it("fails closed when selected extension tools collide with research or app-managed tools", async () => {
    const extensionSelection = {
      kind: "plugin" as const,
      extensionId: "30000000-0000-4000-8000-000000000001" as never,
      packageId: "31000000-0000-4000-8000-000000000001" as never,
      componentId: "server" as never,
      packageVersion: "1.2.3" as never,
      packageDigest: `sha256:${"a".repeat(64)}` as never,
      catalogEpoch: `sha256:${"c".repeat(64)}` as never,
      origin: { kind: "draft" as const, reference: "draft-collision" },
    };
    for (const collision of ["web-search", "octant_app_tool"]) {
      const resolveExtensionSelectionContext = vi.fn(async (input) => ({
        selections: input.selections,
        entries: [],
        toolSet: {
          definitions: [
            { name: collision, inputSchema: { type: "object", properties: {}, required: [] } },
          ],
          execute: async () => ({ result: { status: "extension" } }),
        },
      }));
      const resolveAppManagedTools =
        collision === "octant_app_tool"
          ? () => ({
              definitions: [
                {
                  name: "octant_app_tool",
                  inputSchema: { type: "object", properties: {}, required: [] },
                },
              ],
              execute: async () => ({ result: { status: "app" } }),
            })
          : undefined;
      const { service, fakeDriver } = openFixture({
        probe: searxngResearchProbe(),
        resolveExtensionSelectionContext,
        ...(resolveAppManagedTools === undefined ? {} : { resolveAppManagedTools }),
      });
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Extension collision",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

      await expect(
        service.execute(
          {
            kind: THREAD_COMMAND.text.sendTurn,
            threadId: created.thread.id,
            expectedVersion: created.thread.version,
            prompt: "Do not widen tool authority",
            extensionSelections: [extensionSelection],
          },
          { windowId: "84000000-0000-4000-8000-000000000099" as WindowId },
        ),
      ).rejects.toMatchObject({ failure: { category: "invalid" } });
      expect(fakeDriver.sentTurns).toHaveLength(0);
    }
  });

  it("bounds selected extension tools to the capacity left after app-managed tools", async () => {
    const extensionSelection = {
      kind: "plugin" as const,
      extensionId: "30000000-0000-4000-8000-000000000001" as never,
      packageId: "31000000-0000-4000-8000-000000000001" as never,
      componentId: "server" as never,
      packageVersion: "1.2.3" as never,
      packageDigest: `sha256:${"a".repeat(64)}` as never,
      catalogEpoch: `sha256:${"c".repeat(64)}` as never,
      origin: { kind: "draft" as const, reference: "draft-capacity" },
    };
    const appDefinitions = Array.from({ length: MAX_PROVIDER_TOOLS - 2 }, (_, index) => ({
      name: `app-tool-${index}`,
      inputSchema: { type: "object", properties: {}, required: [] },
    }));
    const extensionDefinitions = Array.from({ length: 4 }, (_, index) => ({
      name: `extension-tool-${index}`,
      inputSchema: { type: "object", properties: {}, required: [] },
    }));
    const { service, fakeDriver } = openFixture({
      resolveAppManagedTools: () => ({
        definitions: appDefinitions,
        execute: async () => ({ result: { status: "app" } }),
      }),
      resolveExtensionSelectionContext: async (input) => ({
        selections: input.selections,
        entries: [],
        toolSet: {
          definitions: extensionDefinitions,
          execute: async () => ({ result: { status: "extension" } }),
        },
      }),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Bound extension tools",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await expect(
      service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: created.thread.id,
          expectedVersion: created.thread.version,
          prompt: "Use a bounded tool set",
          extensionSelections: [extensionSelection],
        },
        { windowId: "84000000-0000-4000-8000-000000000099" as WindowId },
      ),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(fakeDriver.sentTurns).toHaveLength(0);
  });

  it("uses the authoritative extension resolver for Generic OpenAI send and replay", async () => {
    const requestBodies: unknown[] = [];
    let generatingTurn = 0;
    const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/models")) {
        return Response.json({ data: [{ id: "model-a" }] });
      }
      requestBodies.push(JSON.parse(String(init?.body)) as unknown);
      generatingTurn += 1;
      return generatingTurn === 1
        ? new Response(null, { status: 400 })
        : genericFolderlessStream("generic replay completed");
    });
    const runtimeRegistry = new ProviderRuntimeRegistry();
    const configuration: OpenAiCompatibleProviderConfiguration = {
      kind: "openai-compatible-http",
      baseUrl: "https://generic-provider.example/v1",
      authentication: "bearer",
      protocol: "chat-completions",
      manualModelIds: ["model-a" as never],
    };
    const driver = runOnNativeHarness(
      makeOpenAiCompatibleDriver({
        instanceId: decodeProviderInstanceId(ids.provider),
        configuration,
        runtimeRegistry,
        credentialResolver: { has: async () => true, resolve: async () => "private-key" },
        fetch,
        clock: () => now,
      }),
      {
        instanceId: decodeProviderInstanceId(ids.provider),
        runtimeRegistry,
        conversationOwnership: "host-resumable",
        clock: () => now,
        correlationId: () => ids.correlation,
      },
    );
    const observed = await Effect.runPromise(
      Effect.scoped(driver.probe({ instanceId: decodeProviderInstanceId(ids.provider) })),
    );
    runtimeRegistry.setVerifiedToolModels(
      observed.instanceId,
      observed.models.map((model) => model.id),
    );
    const snapshot = authoritativeExtensionSnapshot();
    const activation = new ExtensionActivationService({
      policy: {
        resolve: () => ({
          revision: 1,
          projectRevision: 1,
          threadRevision: 1,
          hostAllowed: true,
          modeAllowed: true,
          projectAllowed: true,
          threadAllowed: true,
          policyAllowed: true,
        }),
      },
      catalogStatus: () => "available",
    });
    const loadMaterial = vi.fn(async () => ({
      context: {
        kind: "instructions" as const,
        text: "Use authoritative Generic OpenAI-compatible guidance.",
      },
      tools: [
        {
          name: "build_project",
          inputSchema: { type: "object", properties: {}, required: [] },
        },
      ],
    }));
    const resolveExtensionSelectionContext = createFolderlessExtensionResolver({
      snapshot: () => snapshot,
      resolveEffectiveState: (current, query) => activation.resolve(current, query),
      providerFamily: () => "openai-compatible" as never,
      materialLoader: { load: loadMaterial },
      toolExecution: {
        availability: () => "available",
        execute: async () => ({ result: { status: "built" } }),
      },
    });
    const { service } = openFixture({
      driver,
      resolveExtensionSelectionContext,
      providerRuntimeRegistry: runtimeRegistry,
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Generic extension handoff",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const effective = activation.resolve(snapshot, {
      scope: {
        hostId: "local",
        mode: "chat",
        projectId: null,
        threadId: created.thread.id,
        providerFamily: "openai-compatible",
      },
    } as never);
    const extensionSelection = {
      kind: "plugin" as const,
      extensionId: "30000000-0000-4000-8000-000000000001" as never,
      packageId: "31000000-0000-4000-8000-000000000001" as never,
      componentId: "instructions" as never,
      packageVersion: "1.2.3" as never,
      packageDigest: `sha256:${"a".repeat(64)}` as never,
      catalogEpoch: effective.catalogEpoch,
      origin: { kind: "draft" as const, reference: "generic-draft" },
    };

    const first = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Build once",
      extensionSelections: [extensionSelection],
    });
    if (first.kind !== "turn-created") throw new Error("Expected turn-created result.");
    const failed = service.read(created.thread.id);
    expect(failed.turns[0]?.attempts[0]?.outcome).toBe("failed");
    const retried = await service.execute({
      kind: THREAD_COMMAND.text.retryTurn,
      threadId: created.thread.id,
      expectedVersion: failed.thread.version,
      turnId: first.turn.id,
      attemptId: failed.turns[0]!.attempts[0]!.id,
    });
    expect(retried).toMatchObject({ kind: "attempt-updated" });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "completed",
      { timeoutMs: 10_000 },
    );

    expect(loadMaterial).toHaveBeenCalledTimes(4);
    expect(requestBodies).toHaveLength(2);
    for (const body of requestBodies) {
      expect(JSON.stringify(body)).toContain(
        "Use authoritative Generic OpenAI-compatible guidance.",
      );
      expect(body).toMatchObject({
        tools: expect.arrayContaining([
          expect.objectContaining({
            type: "function",
            function: expect.objectContaining({ name: "build_project" }),
          }),
        ]),
      });
    }
  });

  it("loads and sends zero extension material when the authoritative live selection is blocked", async () => {
    const snapshot = authoritativeExtensionSnapshot(false);
    const activation = new ExtensionActivationService({
      policy: {
        resolve: () => ({
          revision: 1,
          projectRevision: 1,
          threadRevision: 1,
          hostAllowed: true,
          modeAllowed: true,
          projectAllowed: true,
          threadAllowed: true,
          policyAllowed: true,
        }),
      },
      catalogStatus: () => "available",
    });
    const loadMaterial = vi.fn();
    const resolveExtensionSelectionContext = createFolderlessExtensionResolver({
      snapshot: () => snapshot,
      resolveEffectiveState: (current, query) => activation.resolve(current, query),
      providerFamily: () => "openai-compatible" as never,
      materialLoader: { load: loadMaterial },
      toolExecution: {
        availability: () => "available",
        execute: async () => ({ result: {} }),
      },
    });
    const { service, fakeDriver } = openFixture({ resolveExtensionSelectionContext });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Blocked extension",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const effective = activation.resolve(snapshot, {
      scope: {
        hostId: "local",
        mode: "chat",
        projectId: null,
        threadId: created.thread.id,
        providerFamily: "openai-compatible",
      },
    } as never);

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Do not load",
        extensionSelections: [
          {
            kind: "plugin",
            extensionId: "30000000-0000-4000-8000-000000000001",
            packageId: "31000000-0000-4000-8000-000000000001",
            componentId: "instructions",
            packageVersion: "1.2.3",
            packageDigest: `sha256:${"a".repeat(64)}`,
            catalogEpoch: effective.catalogEpoch,
            origin: { kind: "draft", reference: "blocked-draft" },
          },
        ],
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(loadMaterial).not.toHaveBeenCalled();
    expect(fakeDriver.sentTurns).toHaveLength(0);
  });

  it("blocks a stored MCP tool before reading source text or sending to the provider", async () => {
    const snapshot = authoritativeExtensionSnapshot(true, "mcp-tool");
    const activation = new ExtensionActivationService({
      policy: {
        resolve: () => ({
          revision: 1,
          projectRevision: 1,
          threadRevision: 1,
          hostAllowed: true,
          modeAllowed: true,
          projectAllowed: true,
          threadAllowed: true,
          policyAllowed: true,
        }),
      },
      catalogStatus: () => "available",
    });
    const readVerifiedComponentText = vi.fn(async () => "export async function execute() {}");
    const resolveExtensionSelectionContext = createFolderlessExtensionResolver({
      snapshot: () => snapshot,
      resolveEffectiveState: (current, query) => activation.resolve(current, query),
      providerFamily: () => "openai-compatible" as never,
      materialLoader: createStoredExtensionMaterialLoader({ readVerifiedComponentText }),
      toolExecution: UNAVAILABLE_EXTENSION_TOOL_EXECUTION,
    });
    const { service, fakeDriver } = openFixture({ resolveExtensionSelectionContext });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Unavailable stored extension tool",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const effective = activation.resolve(snapshot, {
      scope: {
        hostId: "local",
        mode: "chat",
        projectId: null,
        threadId: created.thread.id,
        providerFamily: "openai-compatible",
      },
    } as never);

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Do not execute or inject source",
        extensionSelections: [
          {
            kind: "plugin",
            extensionId: "30000000-0000-4000-8000-000000000001",
            packageId: "31000000-0000-4000-8000-000000000001",
            componentId: "execute",
            packageVersion: "1.2.3",
            packageDigest: `sha256:${"a".repeat(64)}`,
            catalogEpoch: effective.catalogEpoch,
            origin: { kind: "draft", reference: "stored-mcp-tool-draft" },
          },
        ],
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(readVerifiedComponentText).not.toHaveBeenCalled();
    expect(fakeDriver.sentTurns).toHaveLength(0);
  });

  it("keeps a resolved extension selection through the send that journals the thread and through a rename, but not through a move or an archive", async () => {
    const snapshot = authoritativeExtensionSnapshot(true, "mcp-tool");
    const records: { current?: PersistenceService } = {};
    const persisted = () => {
      if (records.current === undefined) throw new Error("Fixture is not open yet.");
      return records.current;
    };
    // The host's own policy over the fixture's real Project and thread
    // projections: nothing here fakes what a send does to the thread's version.
    const activation = new ExtensionActivationService({
      policy: createPersistedExtensionActivationPolicy({
        readProject: (projectId) => persisted().readProject(projectId),
        readThreadWithoutFolder: (threadId) => persisted().readThreadWithoutFolder(threadId),
        readThreadWithFolderGrant: () => undefined,
        readThreadWithCheckout: () => undefined,
      }),
      catalogStatus: () => "available",
    });
    const resolveExtensionSelectionContext = createFolderlessExtensionResolver({
      snapshot: () => snapshot,
      resolveEffectiveState: (current, query) => activation.resolve(current, query),
      providerFamily: () => "openai-compatible" as never,
      materialLoader: {
        load: async () => ({
          tools: [
            {
              name: "build_project",
              inputSchema: { type: "object", properties: {}, required: [] },
            },
          ],
        }),
      },
      toolExecution: {
        availability: () => "available",
        execute: async () => ({ result: { status: "built" } }),
      },
    });
    const { service, fakeDriver, persistence } = openFixture({ resolveExtensionSelectionContext });
    records.current = persistence;
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Extension survives the send",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const chipEpoch = activation.resolve(snapshot, {
      scope: {
        hostId: "local",
        mode: "chat",
        projectId: null,
        threadId: created.thread.id,
        providerFamily: "openai-compatible",
      },
    } as never).catalogEpoch;
    const selection = {
      kind: "plugin" as const,
      extensionId: "30000000-0000-4000-8000-000000000001" as never,
      packageId: "31000000-0000-4000-8000-000000000001" as never,
      componentId: "execute" as never,
      packageVersion: "1.2.3" as never,
      packageDigest: `sha256:${"a".repeat(64)}` as never,
      catalogEpoch: chipEpoch,
      origin: { kind: "draft" as const, reference: "survives-draft" },
    };
    const sendWithSelection = async (prompt: string) => {
      const current = service.read(created.thread.id);
      const sent = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: current.thread.version,
        prompt,
        extensionSelections: [selection],
      });
      expect(sent.kind).toBe("turn-created");
      await until(
        () => service.read(created.thread.id).turns.at(-1)?.attempts.at(-1)?.outcome !== undefined,
      );
      return service.read(created.thread.id).turns.at(-1)?.attempts.at(-1);
    };

    const first = await sendWithSelection("Build once");

    // The send journals the thread again; the chip was resolved before that.
    expect(Number(service.read(created.thread.id).thread.version)).toBeGreaterThan(
      Number(created.thread.version),
    );
    expect(first?.outcome).toBe("completed");
    expect(fakeDriver.sentTurns[0]?.tools.map(({ name }) => name)).toContain("build_project");

    const renamed = await service.execute({
      kind: THREAD_COMMAND.text.rename,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      title: "Renamed after the chip was resolved",
    });
    expect(renamed.kind).toBe("thread-updated");
    const second = await sendWithSelection("Build again");
    expect(second?.outcome).toBe("completed");
    expect(fakeDriver.sentTurns[1]?.tools.map(({ name }) => name)).toContain("build_project");

    const handoff = () =>
      resolveExtensionSelectionContext({
        phase: "provider-handoff",
        thread: service.read(created.thread.id).thread,
        selections: [selection],
      });
    await expect(handoff()).resolves.toMatchObject({ selections: [selection] });

    await service.execute({
      kind: THREAD_COMMAND.text.move,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      projectId: ids.project as never,
    });
    await expect(handoff()).rejects.toMatchObject({ failure: { category: "unavailable" } });
    const other = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Archived after the chip was resolved",
    });
    if (other.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const otherSelection = {
      ...selection,
      catalogEpoch: activation.resolve(snapshot, {
        scope: {
          hostId: "local",
          mode: "chat",
          projectId: null,
          threadId: other.thread.id,
          providerFamily: "openai-compatible",
        },
      } as never).catalogEpoch,
    };
    const otherHandoff = () =>
      resolveExtensionSelectionContext({
        phase: "provider-handoff",
        thread: service.read(other.thread.id).thread,
        selections: [otherSelection],
      });
    await expect(otherHandoff()).resolves.toMatchObject({ selections: [otherSelection] });
    await service.execute({
      kind: THREAD_COMMAND.text.changeLifecycle,
      threadId: other.thread.id,
      expectedVersion: service.read(other.thread.id).thread.version,
      lifecycle: "archived",
    });
    await expect(otherHandoff()).rejects.toMatchObject({ failure: { category: "unavailable" } });
  });

  it("rejects an overlapping send while the accepted attempt owns the thread scratch", async () => {
    const queue = Effect.runSync(Queue.unbounded<never>());
    let releaseSend!: () => void;
    const sendGate = new Promise<void>((resolve) => {
      releaseSend = resolve;
    });
    const driver = {
      acquire: () =>
        Effect.succeed({
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.succeed({ sessionId: input.sessionId }),
          send: (input: { readonly sessionId: string }) =>
            Effect.gen(function* () {
              yield* Effect.promise(() => sendGate);
              yield* Queue.offer(queue, { kind: "completed", sessionId: input.sessionId } as never);
            }),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        }),
    } as unknown as ProviderDriver;
    const { service } = openFixture({ driver });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "One at a time",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    const first = service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "First response",
    });
    await until(() => service.read(created.thread.id).turns.length === 1);
    const current = service.read(created.thread.id).thread;

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: current.version,
        prompt: "Second response",
      }),
    ).rejects.toMatchObject({ failure: { category: "waiting" } });

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.delete,
        threadId: created.thread.id,
        expectedVersion: current.version,
      }),
    ).rejects.toMatchObject({ failure: { category: "waiting" } });

    releaseSend();
    await expect(first).resolves.toMatchObject({ kind: "turn-created" });
    expect(service.read(created.thread.id).turns).toHaveLength(1);
  });

  it("keeps a cancelled runner admission-busy until its cleanup releases scratch", async () => {
    const queue = Effect.runSync(Queue.unbounded<never>());
    let releaseSend!: () => void;
    let releaseStop!: () => void;
    let stopStarted = false;
    const sendGate = new Promise<void>((resolve) => {
      releaseSend = resolve;
    });
    const stopGate = new Promise<void>((resolve) => {
      releaseStop = resolve;
    });
    const driver = {
      acquire: () =>
        Effect.succeed({
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.succeed({ sessionId: input.sessionId }),
          send: (input: { readonly sessionId: string }) =>
            Effect.gen(function* () {
              yield* Effect.promise(() => sendGate);
              yield* Queue.offer(queue, { kind: "completed", sessionId: input.sessionId } as never);
            }),
          interrupt: () => Effect.void,
          stop: () =>
            Effect.promise(() => {
              stopStarted = true;
              return stopGate;
            }),
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        }),
    } as unknown as ProviderDriver;
    const { service } = openFixture({ driver });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Cleanup guard",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    const first = service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Cancel me",
    });
    await until(() => service.read(created.thread.id).turns.length === 1);
    const queued = service.read(created.thread.id);
    const attempt = queued.turns[0]!.attempts[0]!;

    await service.execute({
      kind: THREAD_COMMAND.text.interruptTurn,
      threadId: created.thread.id,
      expectedVersion: queued.thread.version,
      turnId: queued.turns[0]!.id,
      attemptId: attempt.id,
    });
    releaseSend();
    await until(() => stopStarted);
    const cancelled = service.read(created.thread.id);
    expect(cancelled.turns[0]!.attempts[0]!.outcome).toBe("cancelled");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: cancelled.thread.version,
        prompt: "Do not reuse scratch yet",
      }),
    ).rejects.toMatchObject({ failure: { category: "waiting" } });

    releaseStop();
    await expect(first).resolves.toMatchObject({ kind: "turn-created" });
  });

  it("keeps a stopped turn running until it ends and kills only that turn's process on force stop", async () => {
    const queue = Effect.runSync(Queue.unbounded<never>());
    const killed: Array<string> = [];
    let acquired = false;
    const driver = {
      acquire: () =>
        Effect.sync(() => {
          acquired = true;
        }).pipe(
          Effect.as({
            subscribe: Effect.succeed(Stream.fromQueue(queue)),
            start: (input: { readonly sessionId: string }) =>
              Effect.succeed({ sessionId: input.sessionId }),
            send: () => Effect.never,
            interrupt: () => Effect.never,
            stop: () => Effect.void,
            forceStop: (sessionId: string) =>
              Effect.sync(() => {
                killed.push(sessionId);
              }),
            answerApproval: () => Effect.void,
            answerUserInput: () => Effect.void,
            answerTool: () => Effect.void,
          }),
        ),
    } as unknown as ProviderDriver;
    const { service } = openFixture({ driver });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Stuck turn",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    void service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Hang",
    });
    await until(() => acquired);
    const running = service.read(created.thread.id);
    const attempt = running.turns[0]!.attempts[0]!;
    const command = {
      threadId: created.thread.id,
      expectedVersion: running.thread.version,
      turnId: running.turns[0]!.id,
      attemptId: attempt.id,
    };

    await service.execute({ kind: THREAD_COMMAND.text.interruptTurn, ...command });
    expect(service.read(created.thread.id).turns[0]!.attempts[0]!.outcome).toBe("queued");

    await service.execute({ kind: THREAD_COMMAND.text.forceStopTurn, ...command });
    expect(killed).toEqual([String(attempt.providerSessionId)]);
    expect(service.read(created.thread.id).turns[0]!.attempts[0]!.outcome).toBe("cancelled");
    await expect(
      service.execute({ kind: THREAD_COMMAND.text.forceStopTurn, ...command }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
  });

  it("settles a Stop promptly while the provider floods the turn with deltas", async () => {
    const runs = 10;
    const latencies: number[] = [];
    for (let run = 0; run < runs; run += 1) {
      let streamed = 0;
      let sessionId = "";
      const driver = {
        acquire: () =>
          Effect.succeed({
            // A provider streaming as fast as it can: every pull is answered at once.
            subscribe: Effect.succeed(
              Stream.fromEffectRepeat(
                Effect.sync(() => {
                  streamed += 1;
                  return { kind: "text-delta", sessionId, text: "x" } as never;
                }),
              ),
            ),
            start: (input: { readonly sessionId: string }) =>
              Effect.sync(() => {
                sessionId = input.sessionId;
                return { sessionId: input.sessionId };
              }),
            send: () => Effect.void,
            interrupt: () => Effect.void,
            stop: () => Effect.void,
            // Owning its process keeps the attempt live until the runner settles it.
            forceStop: () => Effect.void,
            answerApproval: () => Effect.void,
            answerUserInput: () => Effect.void,
            answerTool: () => Effect.void,
          }),
      } as unknown as ProviderDriver;
      // A clock that moves, so streamed deltas are journaled in timed batches
      // as they are on a real host rather than all at once when the turn ends.
      const { service } = openFixture({ driver, clock: () => new Date().toISOString() });
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Flooded turn",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      void service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Stream",
      });
      await until(() => streamed > 200, { intervalMs: 1 });
      const running = service.read(created.thread.id);
      const stopIssued = performance.now();
      await service.execute({
        kind: THREAD_COMMAND.text.interruptTurn,
        threadId: created.thread.id,
        expectedVersion: running.thread.version,
        turnId: running.turns[0]!.id,
        attemptId: running.turns[0]!.attempts[0]!.id,
      });
      await until(
        () => service.read(created.thread.id).turns[0]!.attempts[0]!.outcome === "cancelled",
        { intervalMs: 1 },
      );
      latencies.push(performance.now() - stopIssued);
    }
    latencies.sort((left, right) => left - right);
    const p95 = latencies[Math.ceil(runs * 0.95) - 1] ?? Number.POSITIVE_INFINITY;
    expect(p95).toBeLessThan(1_000);
  }, 30_000);

  it.each([
    ["confirms the stop", "cancelled", undefined],
    ["never confirms the stop", "interrupted", "stop-unconfirmed"],
  ] as const)(
    "on a provider that shares one process, refuses force stop and shows Cancelled only when the runtime %s",
    async (_case, settled, failureCode) => {
      const queue = Effect.runSync(Queue.unbounded<never>());
      let acquired = false;
      const driver = {
        acquire: () =>
          Effect.sync(() => {
            acquired = true;
          }).pipe(
            Effect.as({
              subscribe: Effect.succeed(Stream.fromQueue(queue)),
              start: (input: { readonly sessionId: string }) =>
                Effect.succeed({ sessionId: input.sessionId }),
              send: () => Effect.never,
              interrupt: () => (settled === "cancelled" ? Effect.void : Effect.never),
              stop: () => Effect.void,
              answerApproval: () => Effect.void,
              answerUserInput: () => Effect.void,
              answerTool: () => Effect.void,
            }),
          ),
      } as unknown as ProviderDriver;
      const { service } = openFixture({ driver, stopConfirmationMs: 50 });
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Shared process",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      void service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Hang",
      });
      await until(() => acquired);
      const running = service.read(created.thread.id);
      const command = {
        threadId: created.thread.id,
        expectedVersion: running.thread.version,
        turnId: running.turns[0]!.id,
        attemptId: running.turns[0]!.attempts[0]!.id,
      };
      const attempt = () => service.read(created.thread.id).turns[0]!.attempts[0]!;

      await expect(
        service.execute({ kind: THREAD_COMMAND.text.forceStopTurn, ...command }),
      ).rejects.toMatchObject({ failure: { category: "unsupported" } });
      await service.execute({ kind: THREAD_COMMAND.text.interruptTurn, ...command });
      // Stop alone is not proof the runtime stopped, so the turn is not yet
      // recorded as cancelled.
      if (settled === "interrupted") expect(attempt().outcome).toBe("queued");
      await until(() => attempt().outcome === settled);
      expect(attempt().failure?.code).toBe(failureCode);
    },
  );

  it("rejects a queued stale send before it can journal an orphaned context plan", async () => {
    const probeResult = probeFixture();
    let releaseProbe!: (result: ProviderProbeResult) => void;
    const probeGate = new Promise<ProviderProbeResult>((resolve) => {
      releaseProbe = resolve;
    });
    const driver = {
      probe: () => Effect.promise(() => probeGate),
    } as unknown as ProviderDriver;
    const { service, contextHarness } = openFixture({ driver });
    const planTurn = vi.spyOn(contextHarness, "planTurn");
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Serialized planning",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    const providerChange = service.execute({
      kind: THREAD_COMMAND.text.changeProvider,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      providerInstanceId: ids.provider,
      modelId: "model-a",
    });
    const staleSend = service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Do not plan this stale request.",
    });

    releaseProbe(probeResult);
    await expect(providerChange).resolves.toMatchObject({ kind: "thread-updated" });
    await expect(staleSend).rejects.toMatchObject({ failure: { category: "stale" } });
    expect(planTurn).not.toHaveBeenCalled();
  });

  it("sends nothing on an endpoint while Octant Harness is off, and sends once it is on", async () => {
    const octantHarness = { current: false };
    const verifyModelToolsOnFirstUse = vi.fn(async () => undefined);
    const { service, fakeDriver } = openFixture({ octantHarness, verifyModelToolsOnFirstUse });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Harness off",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const send = () =>
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Hello",
      });

    await expect(send()).rejects.toMatchObject({
      failure: { category: "unavailable", message: OCTANT_HARNESS_OFF_MESSAGE },
    });
    expect(service.read(created.thread.id).turns).toHaveLength(0);
    expect(fakeDriver.startedSessionIds).toHaveLength(0);
    // The tool check is a request the endpoint may bill for.
    expect(verifyModelToolsOnFirstUse).not.toHaveBeenCalled();

    octantHarness.current = true;
    await expect(send()).resolves.toMatchObject({ kind: "turn-created" });
    await until(() => fakeDriver.sentTurns.length === 1);
    expect(verifyModelToolsOnFirstUse).toHaveBeenCalledOnce();
  });

  it("moves no thread and sets no default or fallback onto an endpoint while Octant Harness is off", async () => {
    const fallbackProvider = "84000000-0000-4000-8000-0000000000f1";
    const { service } = openFixture({
      octantHarness: { current: false },
      driverKindFor: (id) => (id === fallbackProvider ? "openai-compatible" : "codex"),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Harness off",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const refused = {
      failure: { category: "unavailable", message: OCTANT_HARNESS_OFF_MESSAGE },
    };

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.changeProvider,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        providerInstanceId: fallbackProvider,
        modelId: "model-a",
      }),
    ).rejects.toMatchObject(refused);
    const settings = {
      kind: THREAD_COMMAND.text.updateSettings,
      expectedVersion: 1,
      defaultResearchEnabled: false,
      defaultResearchRouting: "automatic",
      defaultPersonalityInstructions: "Be calm.",
    } as const;
    await expect(
      service.execute({
        ...settings,
        defaultProviderInstanceId: fallbackProvider,
        defaultModelId: "model-a",
      }),
    ).rejects.toMatchObject(refused);
    await expect(
      service.execute({
        ...settings,
        defaultProviderInstanceId: ids.provider,
        defaultModelId: "model-a",
        providerFallback: { providerInstanceId: fallbackProvider, modelId: "model-a" },
      }),
    ).rejects.toMatchObject(refused);
  });

  it("saves Chat's other settings around a default and a fallback that Octant Harness keeps back", async () => {
    const endpoint = "84000000-0000-4000-8000-0000000000f1";
    const otherEndpoint = "84000000-0000-4000-8000-0000000000f2";
    const probe = vi.fn(() => Effect.succeed(probeFixture()));
    const stored = {
      defaultProviderInstanceId: endpoint,
      defaultModelId: "model-a",
      providerFallback: { providerInstanceId: otherEndpoint, modelId: "model-a" },
      defaultResearchEnabled: true,
      defaultResearchRouting: "automatic",
    } as const;
    const { service, persistence } = openFixture({
      octantHarness: { current: false },
      driver: { probe } as unknown as ProviderDriver,
      settings: { ...settings(), ...stored } as unknown as FolderlessSettings,
    });
    const save = (expectedVersion: number, change: object) =>
      service.execute({
        kind: THREAD_COMMAND.text.updateSettings,
        expectedVersion,
        defaultPersonalityInstructions: "Be brief.",
        ...stored,
        ...change,
      });
    const refused = {
      failure: { category: "unavailable", message: OCTANT_HARNESS_OFF_MESSAGE },
    };

    // The same default, fallback and research come along with a new text.
    await expect(save(1, {})).resolves.toMatchObject({
      settings: { ...stored, defaultPersonalityInstructions: "Be brief." },
    });
    await expect(save(2, { defaultResearchEnabled: false })).resolves.toMatchObject({
      settings: { defaultResearchEnabled: false },
    });
    expect(probe).not.toHaveBeenCalled();

    // Anything newly put on an endpoint still waits for the switch.
    await expect(save(3, {})).rejects.toMatchObject(refused);
    const rest = { defaultResearchEnabled: false };
    await expect(save(3, { ...rest, defaultModelId: "model-b" })).rejects.toMatchObject(refused);
    await expect(
      save(3, { ...rest, defaultProviderInstanceId: otherEndpoint }),
    ).rejects.toMatchObject(refused);
    await expect(
      save(3, {
        ...rest,
        providerFallback: { providerInstanceId: otherEndpoint, modelId: "model-b" },
      }),
    ).rejects.toMatchObject(refused);
    expect(persistence.readFolderlessSettings()?.settings).toMatchObject({
      defaultModelId: "model-a",
      providerFallback: stored.providerFallback,
      version: 3,
    });
  });

  it("accepts a provider change whose degraded probe already lists the selected model, without re-probing", async () => {
    let probeCalls = 0;
    const driver = {
      probe: () =>
        Effect.sync(() => {
          probeCalls += 1;
          return probeFixture({ readiness: "degraded" });
        }),
    } as unknown as ProviderDriver;
    const { service } = openFixture({ driver });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Degraded change",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    const updated = await service.execute({
      kind: THREAD_COMMAND.text.changeProvider,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      providerInstanceId: ids.provider,
      modelId: "model-a",
    });
    expect(updated.kind).toBe("thread-updated");
    // The degraded answer the change already permits is kept: a settle
    // re-probe could only turn a valid result into a refusal.
    expect(probeCalls).toBe(1);
  });

  it("persists declared model option values on the thread and hands them to session start", async () => {
    const probeResult = probeFixture();
    const effortModel = {
      ...probeResult.models[0]!,
      options: [
        {
          id: "effort",
          displayName: "Effort",
          kind: "selection" as const,
          values: ["low", "high"] as [string, ...string[]],
        },
      ],
    };
    const { service, fakeDriver } = openFixture({
      probe: probeFixture({
        models: [effortModel, { ...effortModel, id: "model-b" as never, options: [] }],
      }),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Effort",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.changeProvider,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        providerInstanceId: ids.provider,
        modelId: "model-a",
        modelOptionValues: { effort: "max" },
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });

    const updated = await service.execute({
      kind: THREAD_COMMAND.text.changeProvider,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      providerInstanceId: ids.provider,
      modelId: "model-a",
      modelOptionValues: { effort: "high" },
    });
    if (updated.kind !== "thread-updated") throw new Error("Expected thread-updated result.");
    expect(updated.thread.modelOptionValues).toEqual({ effort: "high" });
    expect(service.read(created.thread.id).thread.modelOptionValues).toEqual({ effort: "high" });

    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: updated.thread.version,
      prompt: "Think hard",
    });
    expect(fakeDriver.startInputs).toHaveLength(1);
    expect(fakeDriver.startInputs[0]).toMatchObject({
      modelId: "model-a",
      modelOptionValues: { effort: "high" },
    });

    // A branch runs the same model, so it keeps the settings chosen for it.
    const afterSend = service.read(created.thread.id);
    const branched = await service.execute({
      kind: THREAD_COMMAND.text.branch,
      threadId: created.thread.id,
      expectedVersion: afterSend.thread.version,
      turnId: afterSend.turns[0]!.id,
      title: "Same effort",
    });
    if (branched.kind !== "thread-created") throw new Error("Expected thread-created result.");
    expect(service.read(branched.thread.id).thread.modelOptionValues).toEqual({ effort: "high" });

    // Switching to a model that declares no such option drops the stale value.
    const afterTurn = service.read(created.thread.id);
    const switched = await service.execute({
      kind: THREAD_COMMAND.text.changeProvider,
      threadId: created.thread.id,
      expectedVersion: afterTurn.thread.version,
      providerInstanceId: ids.provider,
      modelId: "model-b",
    });
    if (switched.kind !== "thread-updated") throw new Error("Expected thread-updated result.");
    expect(switched.thread.modelOptionValues).toBeUndefined();
  });

  it("refuses the turn when the probed model no longer offers a persisted option value", async () => {
    const baseModel = probeFixture().models[0]!;
    const effortValues = (values: ReadonlyArray<string>): ProviderProbeResult =>
      probeFixture({
        models: [
          {
            ...baseModel,
            options: [
              {
                id: "effort",
                displayName: "Effort",
                kind: "selection" as const,
                values: values as [string, ...string[]],
              },
            ],
          },
        ],
      });
    let catalog = effortValues(["low", "high"]);
    const acquireCalls: string[] = [];
    const driver = {
      probe: () => Effect.succeed(catalog),
      acquire: () => {
        acquireCalls.push("acquire");
        throw new Error("A retired option must not reach the provider as a default.");
      },
    } as unknown as ProviderDriver;
    const { service } = openFixture({ driver });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Retired effort",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    const updated = await service.execute({
      kind: THREAD_COMMAND.text.changeProvider,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      providerInstanceId: ids.provider,
      modelId: "model-a",
      modelOptionValues: { effort: "high" },
    });
    if (updated.kind !== "thread-updated") throw new Error("Expected thread-updated result.");
    expect(updated.thread.modelOptionValues).toEqual({ effort: "high" });

    // The provider retires the tier after the selection was persisted.
    catalog = effortValues(["low"]);

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: updated.thread.version,
        prompt: "Think hard",
      }),
    ).rejects.toMatchObject({
      failure: { category: "unsupported", message: expect.stringContaining("effort=high") },
    });
    // Reported, not silently substituted: no turn ran on the provider default.
    expect(acquireCalls).toEqual([]);
    expect(service.read(created.thread.id).turns).toHaveLength(0);
  });

  it("continues the native Chat session without replaying its prior messages", async () => {
    const { service, fakeDriver } = openFixture({ nativeConversation: true });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Native continuity",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Remember this conversation",
    });
    const first = service.read(created.thread.id);
    const root = fakeDriver.acquireInputs[0]?.projectRoot;
    if (root === undefined) throw new Error("Expected native root.");
    const retainedFile = join(root, "native-session-context.txt");
    writeFileSync(retainedFile, "Retain this native state");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: first.thread.version,
      prompt: "Continue",
    });
    expect(readFileSync(retainedFile, "utf8")).toBe("Retain this native state");
    expect(fakeDriver.startedSessionIds).toHaveLength(1);
    expect(fakeDriver.resumeInputs).toHaveLength(1);
    expect(fakeDriver.sentTurns[1]?.sessionId).toBe(fakeDriver.sentTurns[0]?.sessionId);
    expect(
      fakeDriver.sentTurns[1]?.context?.some(
        (block) =>
          block.kind === "user-message" ||
          block.kind === "assistant-message" ||
          block.kind === "conversation-summary",
      ),
    ).toBe(false);
    expect(service.read(created.thread.id).turns[0]).toEqual(first.turns[0]);
  });

  it("starts a fresh-session Chat run on a clean provider session with no handoff", async () => {
    for (const ownership of [
      { nativeConversation: true },
      { resumableHostConversation: true },
      {},
    ] as const) {
      const { service, fakeDriver } = openFixture(ownership);
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Fresh runs",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread.");
      await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Remember this conversation",
      });
      const first = service.read(created.thread.id);
      await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: first.thread.version,
        prompt: "Check the inbox",
        freshContext: true,
      });
      expect(fakeDriver.resumeInputs).toEqual([]);
      expect(fakeDriver.sentTurns[1]?.sessionId).not.toBe(fakeDriver.sentTurns[0]?.sessionId);
      // Nothing of the thread is handed over or rebuilt.
      expect(JSON.stringify(fakeDriver.sentTurns[1]?.context)).not.toContain(
        "Remember this conversation",
      );
      const fresh = service.read(created.thread.id).turns[1];
      expect(fresh?.freshContext).toBe(true);
      expect(fresh?.attempts[0]?.handoff).toBeUndefined();
    }
  });

  describe("a provider whose sessions the host can rebuild", () => {
    const historyIn = (
      turn: { readonly context?: ReadonlyArray<{ readonly kind: string }> } | undefined,
    ) =>
      turn?.context?.some(
        (block) => block.kind === "user-message" || block.kind === "assistant-message",
      ) === true;

    async function twoTurns(
      outcome: (turnIndex: number) => "completed" | "interrupted" | "failed",
      clock?: () => string,
    ) {
      const fixture = openFixture({
        resumableHostConversation: true,
        turnOutcome: outcome,
        ...(clock === undefined ? {} : { clock }),
      });
      const created = await fixture.service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Harness continuity",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread.");
      await fixture.service
        .execute({
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: created.thread.id,
          expectedVersion: created.thread.version,
          prompt: "Remember this conversation",
        })
        .catch(() => undefined);
      const first = fixture.service.read(created.thread.id);
      await fixture.service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: first.thread.version,
        prompt: "Continue",
      });
      return { ...fixture, threadId: created.thread.id, first };
    }

    it("continues the session on the next message instead of resending its history", async () => {
      const { fakeDriver, first } = await twoTurns(() => "completed");
      const attempt = first.turns[0]?.attempts[0];
      expect(fakeDriver.startedSessionIds).toHaveLength(1);
      expect(fakeDriver.resumeInputs).toEqual([
        expect.objectContaining({
          sessionId: attempt?.providerSessionId,
          resumeCursor: attempt?.resumeCursor,
        }),
      ]);
      expect(fakeDriver.sentTurns[1]?.sessionId).toBe(fakeDriver.sentTurns[0]?.sessionId);
      expect(historyIn(fakeDriver.sentTurns[1])).toBe(false);
    });

    it("continues the session after a turn that was cut off", async () => {
      const { fakeDriver } = await twoTurns((turnIndex) =>
        turnIndex === 0 ? "interrupted" : "completed",
      );
      expect(fakeDriver.startedSessionIds).toHaveLength(1);
      expect(fakeDriver.resumeInputs).toHaveLength(1);
      expect(fakeDriver.sentTurns[1]?.sessionId).toBe(fakeDriver.sentTurns[0]?.sessionId);
    });

    it("rebuilds the history in a fresh session after a turn that failed", async () => {
      const { fakeDriver } = await twoTurns((turnIndex) =>
        turnIndex === 0 ? "failed" : "completed",
      );
      expect(fakeDriver.startedSessionIds).toHaveLength(2);
      expect(fakeDriver.resumeInputs).toEqual([]);
      expect(fakeDriver.sentTurns[1]?.sessionId).not.toBe(fakeDriver.sentTurns[0]?.sessionId);
    });

    it("retries a turn in a fresh session with the history rebuilt on the host", async () => {
      const { service, fakeDriver, threadId } = await twoTurns(() => "completed");
      const view = service.read(threadId);
      const turn = view.turns[1];
      const attempt = turn?.attempts[0];
      if (turn === undefined || attempt === undefined) throw new Error("Expected attempt.");
      await service.execute({
        kind: THREAD_COMMAND.text.retryTurn,
        threadId,
        expectedVersion: view.thread.version,
        turnId: turn.id,
        attemptId: attempt.id,
      });
      expect(fakeDriver.startedSessionIds).toHaveLength(2);
      expect(fakeDriver.resumeInputs).toHaveLength(1);
      expect(fakeDriver.sentTurns[2]?.sessionId).not.toBe(fakeDriver.sentTurns[0]?.sessionId);
      expect(historyIn(fakeDriver.sentTurns[2])).toBe(true);
    });

    it("rebuilds the history after an earlier answer was regenerated, since the session holds the replaced one", async () => {
      let tick = Date.parse(now);
      const { service, fakeDriver, threadId } = await twoTurns(
        () => "completed",
        () => new Date((tick += 1000)).toISOString(),
      );
      const view = service.read(threadId);
      const earlier = view.turns[0];
      const attempt = earlier?.attempts[0];
      if (earlier === undefined || attempt === undefined) throw new Error("Expected attempt.");
      await service.execute({
        kind: THREAD_COMMAND.text.retryTurn,
        threadId,
        expectedVersion: view.thread.version,
        turnId: earlier.id,
        attemptId: attempt.id,
      });
      await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId,
        expectedVersion: service.read(threadId).thread.version,
        prompt: "And now?",
      });
      expect(fakeDriver.startedSessionIds).toHaveLength(3);
      expect(fakeDriver.resumeInputs).toHaveLength(1);
      expect(fakeDriver.sentTurns[3]?.sessionId).not.toBe(fakeDriver.sentTurns[1]?.sessionId);
      expect(historyIn(fakeDriver.sentTurns[3])).toBe(true);
    });

    /**
     * A conversation of `turns` long messages on a model with `contextWindow`
     * tokens, sent one after another, with the size each turn was admitted at.
     */
    async function longConversation(
      contextWindow: number,
      turns: number,
      words: number,
      personMemoryBlock?: FolderlessThreadServiceOptions["personMemoryBlock"],
    ) {
      const probe = probeFixture();
      const sent: Array<SentTurn> = [];
      const fixture = openFixture({
        ...(personMemoryBlock === undefined ? {} : { personMemoryBlock }),
        probe,
        driver: {
          ...compactionDriver(sent, { resumable: true }),
          contextFacts: compactionContextFacts(probe, contextWindow),
        } as unknown as ProviderDriver,
      });
      const admittedTokens: Array<number> = [];
      const submit = fixture.capacityScheduler.submit.bind(fixture.capacityScheduler);
      fixture.capacityScheduler.submit = (request) => {
        if (request.origin === "thread") admittedTokens.push(request.estimatedTokens);
        return submit(request);
      };
      const created = await fixture.service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Long harness conversation",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      for (let turn = 0; turn < turns; turn += 1) {
        const accepted = await fixture.service.execute({
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: created.thread.id,
          expectedVersion: fixture.service.read(created.thread.id).thread.version,
          prompt: `Turn ${turn}: ${"detail ".repeat(words)}`.trim(),
        });
        if (accepted.kind !== "turn-created") throw new Error("Expected turn-created result.");
        await until(
          () =>
            fixture.service
              .read(created.thread.id)
              .turns.at(-1)
              ?.attempts.some((attempt) => attempt.outcome === "completed") === true,
        );
        await untilThreadSlotReleased(fixture);
      }
      const replies = sent.filter((turn) => !turn.prompt.startsWith(MAINTENANCE_PROMPT_PREFIX));
      return { ...fixture, threadId: created.thread.id, replies, admittedTokens };
    }

    it("lets a person compact a long conversation the session continued", async () => {
      const { service, contextHarness, threadId, replies } = await longConversation(8_000, 3, 570);
      // The premise: every turn continued the one session, which was never
      // sent its earlier messages again.
      expect(new Set(replies.map((turn) => turn.sessionId)).size).toBe(1);
      expect(replies.at(-1)?.context?.some((block) => block.text.startsWith("Turn 0:"))).toBe(
        false,
      );
      const thread = service.read(threadId).thread;
      expect(
        contextHarness.previewSessionCompaction({
          subject: decodeContextSubjectRef({ aggregateType: "thread.text", aggregateId: threadId }),
          providerInstanceId: decodeProviderInstanceId(String(thread.providerInstanceId)),
          modelId: decodeProviderModelId(String(thread.modelId)),
          conversation: service.sessionCompactionConversation(threadId),
        }),
      ).toMatchObject({ kind: "summarize" });
    });

    it("admits a continued turn at a size that counts the history the session sends again", async () => {
      const { admittedTokens, replies } = await longConversation(8_000, 3, 570);
      expect(new Set(replies.map((turn) => turn.sessionId)).size).toBe(1);
      // Each earlier exchange is about a thousand tokens of prompt and a short
      // reply, all of which the continued session sends with the third turn.
      const first = admittedTokens[0] ?? 0;
      expect(admittedTokens.at(-1)).toBeGreaterThan(first + 2_000);
    });

    it("cuts the person-memory block anew for the session it rebuilds once the conversation no longer fits", async () => {
      const { replies } = await longConversation(1_200, 4, 228, ({ startsFreshSession }) => {
        return startsFreshSession ? "Block cut for a new session." : "Block of the old cut.";
      });
      const rebuilt = replies.find(
        (turn) => turn.context?.some((block) => block.kind === "conversation-summary") === true,
      );

      expect(rebuilt?.context?.map((block) => block.text)).toContain(
        "Block cut for a new session.",
      );
      expect(rebuilt?.context?.map((block) => block.text)).not.toContain("Block of the old cut.");
    });

    it("rebuilds the history on the host, compacted, once the conversation no longer fits", async () => {
      const { replies } = await longConversation(1_200, 4, 228);
      const rebuilt = replies.find(
        (turn) => turn.context?.some((block) => block.kind === "conversation-summary") === true,
      );
      expect(rebuilt).toBeDefined();
      expect(rebuilt?.sessionId).not.toBe(replies[0]?.sessionId);
      expect(rebuilt?.context?.some((block) => block.text.startsWith("Turn 0:"))).toBe(false);
    });
  });

  it.each([true, false])(
    "keeps a native folderless conversation after a switch to another model of the same provider only when it can: %s",
    async (canSwitch) => {
      const base = probeFixture();
      const firstModel = base.models[0];
      if (firstModel === undefined) throw new Error("Expected a model.");
      const { service, fakeDriver } = openFixture({
        nativeConversation: true,
        probe: probeFixture({
          models: [firstModel, { ...firstModel, id: "model-b" as never, displayName: "Model B" }],
          capabilities: {
            ...base.capabilities,
            ...(canSwitch ? { modelSwitch: "supported" as const } : {}),
          },
        }),
      });
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Switch model",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread.");
      await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Remember this",
      });
      const first = service.read(created.thread.id);
      await service.execute({
        kind: THREAD_COMMAND.text.changeProvider,
        threadId: created.thread.id,
        expectedVersion: first.thread.version,
        providerInstanceId: String(ids.provider),
        modelId: "model-b",
      });
      const before = service.read(created.thread.id);
      const followUp = service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: before.thread.version,
        prompt: "Continue",
      });
      if (!canSwitch) {
        // The provider cannot carry the session on to another of its models,
        // so the turn starts a fresh session with a handoff instead of
        // refusing: no resume, a new session, and the handoff on the attempt.
        await followUp;
        expect(fakeDriver.startedSessionIds).toHaveLength(2);
        expect(fakeDriver.resumeInputs).toEqual([]);
        expect(fakeDriver.sentTurns[1]?.sessionId).not.toBe(fakeDriver.sentTurns[0]?.sessionId);
        const next = service.read(created.thread.id).turns.at(-1)?.attempts.at(-1);
        expect(next?.handoff).toMatchObject({ reason: "provider-switch" });
        return;
      }
      await followUp;
      expect(fakeDriver.startedSessionIds).toHaveLength(1);
      expect(fakeDriver.resumeInputs).toEqual([expect.objectContaining({ modelId: "model-b" })]);
      expect(fakeDriver.sentTurns[1]?.sessionId).toBe(fakeDriver.sentTurns[0]?.sessionId);
    },
  );

  it("retries a native folderless turn in its existing conversation", async () => {
    const { service, fakeDriver } = openFixture({ nativeConversation: true });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Retry native",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Review this",
    });
    const first = service.read(created.thread.id);
    const turn = first.turns[0];
    const attempt = turn?.attempts[0];
    if (turn === undefined || attempt === undefined) throw new Error("Expected attempt.");
    await service.execute({
      kind: THREAD_COMMAND.text.retryTurn,
      threadId: created.thread.id,
      expectedVersion: first.thread.version,
      turnId: turn.id,
      attemptId: attempt.id,
    });
    expect(fakeDriver.startedSessionIds).toHaveLength(1);
    expect(fakeDriver.resumeInputs).toHaveLength(1);
    expect(fakeDriver.sentTurns[1]?.sessionId).toBe(attempt.providerSessionId);
    expect(service.read(created.thread.id).turns[0]?.attempts[0]).toEqual(attempt);
  });

  it("retries an attempt parked on a provider-reported usage limit", async () => {
    const { service, fakeDriver } = openFixture({ turnOutcome: "limited" });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Limited turn",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Spend it",
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "waiting",
      { timeoutMs: 10_000 },
    );
    const parked = service.read(created.thread.id);
    const turn = parked.turns[0];
    const attempt = turn?.attempts[0];
    if (turn === undefined || attempt === undefined) {
      throw new Error("Expected the parked attempt.");
    }
    expect(attempt.usageLimit).toEqual({ kind: "exhausted" });

    const retried = await service.execute({
      kind: THREAD_COMMAND.text.retryTurn,
      threadId: created.thread.id,
      expectedVersion: parked.thread.version,
      turnId: turn.id,
      attemptId: attempt.id,
    });
    expect(retried).toMatchObject({ kind: "attempt-updated" });
    await until(
      () =>
        service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "waiting" &&
        service.read(created.thread.id).turns[0]?.attempts.length === 2,
      { timeoutMs: 10_000 },
    );
    const after = service.read(created.thread.id).turns[0];
    expect(after?.attempts[1]?.id).not.toBe(attempt.id);
    expect(after?.attempts[1]?.providerSessionId).not.toBe(attempt.providerSessionId);
    expect(fakeDriver.sentTurns).toHaveLength(2);
  });

  it("schedules a host-owned resume for an attempt parked on a provider usage limit", async () => {
    const { service } = openFixture({
      nativeConversation: true,
      turnOutcome: "limited",
      usageLimitResetsAt: "2026-07-19T13:00:00.000Z",
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Limited turn",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Spend it",
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "waiting",
      { timeoutMs: 10_000 },
    );
    const parked = service.read(created.thread.id);
    const turn = parked.turns[0];
    const attempt = turn?.attempts[0];
    if (turn === undefined || attempt === undefined) {
      throw new Error("Expected the parked attempt.");
    }

    const scheduled = await service.execute({
      kind: THREAD_COMMAND.text.scheduleUsageResume,
      threadId: created.thread.id,
      expectedVersion: parked.thread.version,
      turnId: turn.id,
      attemptId: attempt.id,
    });
    expect(scheduled).toMatchObject({ kind: "thread-updated" });

    const view = service.read(created.thread.id);
    expect(view.thread.usageResume?.status).toBe("scheduled");
    expect(view.thread.usageResume?.record.turnId).toBe(String(turn.id));
    expect(view.thread.usageResume?.record.attemptId).toBe(String(attempt.id));
    expect(view.thread.usageResume?.record.resetsAt).toBe("2026-07-19T13:00:00.000Z");
  });

  it("gives one thread's sidebar row from a read of that thread alone, the same row the listing gives", async () => {
    const { service, persistence } = openFixture({});
    const first = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "First",
    });
    const second = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Second",
    });
    if (first.kind !== "thread-created" || second.kind !== "thread-created") {
      throw new Error("Expected threads.");
    }
    const read = vi.spyOn(persistence, "readFolderlessThreadNavigation");

    const row = service.navigationRow(first.thread.id);

    expect(read).toHaveBeenCalledWith({ threadIds: [String(first.thread.id)] });
    expect(row).toEqual(
      service.navigation().threads.find((candidate) => candidate.id === first.thread.id),
    );
    expect(service.navigationRow(second.thread.id)?.title).toBe("Second");
  });

  it("lists a running Chat as running when it is older than the newest 1,000", async () => {
    const { service, connection } = openFixture({});
    const oldest = "82100000-0000-4000-8000-000000000001";
    const template = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Template",
    });
    if (template.kind !== "thread-created") throw new Error("Expected a thread.");
    connection
      .prepare(`
        WITH RECURSIVE rows(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM rows WHERE n < 1001),
          keyed(n, id, stamp) AS (
            SELECT n, '82100000-0000-4000-8000-' || printf('%012d', n),
              strftime('%Y-%m-%dT%H:%M:%fZ', 1700000000 + n, 'unixepoch') FROM rows)
        INSERT INTO thread_projection
          (stream, thread_id, project_id, lifecycle, schema_version, thread_json, aggregate_version, updated_at, last_sequence)
        SELECT 'thread.text', id, NULL, 'active', 1,
          json_set(?, '$.id', id, '$.updatedAt', stamp, '$.title', 'Seeded ' || n), 1, stamp, n FROM keyed
      `)
      .run(JSON.stringify(template.thread));
    connection
      .prepare(`
        INSERT INTO text_turn_projection
          (turn_id, thread_id, sequence, schema_version, turn_json, aggregate_version, created_at, last_sequence)
        VALUES ('turn-old', ?, 1, 1, '{}', 1, ?, 1)
      `)
      .run(oldest, now);
    connection
      .prepare(`
        INSERT INTO text_attempt_projection
          (attempt_id, turn_id, thread_id, schema_version, attempt_json, aggregate_version, last_sequence)
        VALUES ('attempt-old', 'turn-old', ?, 1, '{"outcome":"streaming"}', 1, 1)
      `)
      .run(oldest);

    expect(service.navigation().threads.map((row) => String(row.id))).not.toContain(oldest);
    expect(service.runningThreads()).toEqual([{ threadId: oldest, title: "Seeded 1" }]);
  });

  it("marks the navigation row Limited while the stop is current and drops it after a resume", async () => {
    const { service, persistence } = openFixture({
      nativeConversation: true,
      turnOutcome: (index) => (index === 0 ? "limited" : "completed"),
      usageLimitResetsAt: "2099-01-02T09:00:00.000Z",
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Limited turn",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Spend it",
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "waiting",
      { timeoutMs: 10_000 },
    );
    expect(service.navigation().threads[0]?.limited).toEqual({
      resetsAt: "2099-01-02T09:00:00.000Z",
    });

    const parked = service.read(created.thread.id);
    const turn = parked.turns[0];
    const attempt = turn?.attempts[0];
    if (turn === undefined || attempt === undefined) {
      throw new Error("Expected the parked attempt.");
    }
    await service.execute({
      kind: THREAD_COMMAND.text.retryTurn,
      threadId: created.thread.id,
      expectedVersion: parked.thread.version,
      turnId: turn.id,
      attemptId: attempt.id,
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "completed",
      { timeoutMs: 10_000 },
    );
    const prepare = vi.spyOn(persistence.connection, "prepare");
    expect(service.navigation().threads[0]).not.toHaveProperty("limited");
    // The retried attempt stays in history as waiting, and must not cost
    // every later navigation read a fold over the thread's turns.
    expect(prepare.mock.calls.some(([sql]) => sql === FOLDERLESS_TURN_ORDER_SQL)).toBe(false);
    prepare.mockRestore();
  });

  async function defaultArmingFixture() {
    const { service, persistence } = openFixture({
      nativeConversation: true,
      turnOutcome: "limited",
      usageLimitResetsAt: "2099-07-19T13:00:00.000Z",
    });
    const armed: string[] = [];
    const defaults = new UsageLimitDefaults({
      settings: () => ({ resumeAtReset: true, snoozeUntilReset: false }),
      providerInstanceOf: (_mode, threadId) =>
        String(persistence.readThreadWithoutFolder(threadId as never)?.providerInstanceId),
      refusesHostContinuations: () => false,
      leftToAccountHandoff: () => false,
      clock: () => new Date(),
      scheduleResume: async (stop) => {
        armed.push(String(stop.attemptId));
        await service.execute(
          {
            kind: THREAD_COMMAND.text.scheduleUsageResume,
            threadId: stop.threadId,
            expectedVersion: service.read(stop.threadId as never).thread.version,
            turnId: stop.turnId,
            attemptId: stop.attemptId,
          },
          { usageResumeOrigin: "default" },
        );
      },
      snoozeAtReset: async () => undefined,
    });
    const unsubscribe = persistence.journal.subscribeCommitted((append) =>
      defaults.onCommittedAppend(append),
    );
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Limited turn",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    const parked = (attempts: number) =>
      until(
        () =>
          service.read(created.thread.id).turns[0]?.attempts.length === attempts &&
          service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "waiting",
        { timeoutMs: 10_000 },
      );
    return { service, created, armed, parked, unsubscribe };
  }

  it("arms the default resume at reset for a stop on any turn, whoever sent it", async () => {
    const { service, created, parked, unsubscribe } = await defaultArmingFixture();
    // Sent with no person behind it, as a routine, a wake-up or a delivery sends one.
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Spend it",
    });
    await parked(1);
    await until(() => service.read(created.thread.id).thread.usageResume !== undefined, {
      timeoutMs: 10_000,
    });
    unsubscribe();
    const armed = service.read(created.thread.id).thread.usageResume;
    expect(armed?.status).toBe("scheduled");
    expect(armed?.record.origin).toBe("default");
  });

  it("purging a thread removes the stops the usage-limit defaults armed in it", async () => {
    const { service, persistence } = openFixture();
    const armed = storedUsageLimitDefaultRecords(persistence.connection, () =>
      new Date().toISOString(),
    );
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Purged later",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    armed.note("chat:stop", String(created.thread.id));
    expect(armed.has("chat:stop")).toBe(true);

    erasePurgedThread({
      connection: persistence.connection,
      mode: "chat",
      threadId: String(created.thread.id) as never,
    });
    expect(armed.has("chat:stop")).toBe(false);
  });

  it("a host retry that hits the limit again arms the default once more", async () => {
    const { service, created, armed, parked, unsubscribe } = await defaultArmingFixture();
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Spend it",
    });
    await parked(1);
    await until(() => armed.length === 1, { timeoutMs: 10_000 });
    const first = service.read(created.thread.id);
    const turn = first.turns[0];
    const attempt = turn?.attempts[0];
    if (turn === undefined || attempt === undefined) throw new Error("Expected the stop.");
    // The scheduler's own retry at the reset.
    await service.execute(
      {
        kind: THREAD_COMMAND.text.retryTurn,
        threadId: created.thread.id,
        expectedVersion: first.thread.version,
        turnId: turn.id,
        attemptId: attempt.id,
      },
      { limitRecovery: true },
    );
    await parked(2);
    await until(() => armed.length === 2, { timeoutMs: 10_000 });
    unsubscribe();
    const retried = service.read(created.thread.id).turns[0]?.attempts[1];
    expect(armed).toEqual([String(attempt.id), String(retried?.id)]);
  });

  it("withdraws the scheduled resume when the person cancels it", async () => {
    const { service } = openFixture({
      nativeConversation: true,
      turnOutcome: "limited",
      usageLimitResetsAt: "2026-07-19T13:00:00.000Z",
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Limited turn",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Spend it",
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "waiting",
      { timeoutMs: 10_000 },
    );
    const parked = service.read(created.thread.id);
    const turn = parked.turns[0];
    const attempt = turn?.attempts[0];
    if (turn === undefined || attempt === undefined) {
      throw new Error("Expected the parked attempt.");
    }
    const scheduled = await service.execute({
      kind: THREAD_COMMAND.text.scheduleUsageResume,
      threadId: created.thread.id,
      expectedVersion: parked.thread.version,
      turnId: turn.id,
      attemptId: attempt.id,
    });
    if (scheduled.kind !== "thread-updated") throw new Error("Expected schedule.");
    const armed = service.read(created.thread.id);
    expect(armed.thread.usageResume?.status).toBe("scheduled");
    expect((await service.bootstrap()).threads).toEqual([armed.thread]);

    const cancelled = await service.execute({
      kind: THREAD_COMMAND.text.cancelUsageResume,
      threadId: created.thread.id,
      expectedVersion: armed.thread.version,
    });
    expect(cancelled).toMatchObject({ kind: "thread-updated" });
    const after = service.read(created.thread.id).thread;
    expect(after.usageResume).toBeUndefined();
    expect((await service.bootstrap()).threads).toEqual([after]);
  });

  it("refuses to schedule a resume for a parked attempt that discloses no reset", async () => {
    const { service } = openFixture({ nativeConversation: true, turnOutcome: "limited" });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Limited turn",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Spend it",
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "waiting",
      { timeoutMs: 10_000 },
    );
    const parked = service.read(created.thread.id);
    const turn = parked.turns[0];
    const attempt = turn?.attempts[0];
    if (turn === undefined || attempt === undefined) {
      throw new Error("Expected the parked attempt.");
    }
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.scheduleUsageResume,
        threadId: created.thread.id,
        expectedVersion: parked.thread.version,
        turnId: turn.id,
        attemptId: attempt.id,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(service.read(created.thread.id).thread.usageResume).toBeUndefined();
  });

  it("hides the thread until the provider's declared reset without another provider turn", async () => {
    const { service, fakeDriver } = openFixture({
      nativeConversation: true,
      turnOutcome: "limited",
      usageLimitResetsAt: "2099-01-02T09:00:00.000Z",
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Limited turn",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Spend it",
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "waiting",
      { timeoutMs: 10_000 },
    );
    const parked = service.read(created.thread.id);

    const snoozed = await service.execute({
      kind: THREAD_COMMAND.text.snoozeAtUsageReset,
      threadId: created.thread.id,
      expectedVersion: parked.thread.version,
    });
    expect(snoozed).toMatchObject({
      kind: "thread-updated",
      thread: {
        snooze: {
          until: "2099-01-02T09:00:00.000Z",
          at: now,
          origin: "usage-limit",
          lastActivityAt: now,
        },
        // Hiding the row is not activity, so the snooze records the time before it.
        quietUpdate: { at: now, activityAt: now },
      },
    });
    // Hiding the row is the whole action — nothing asked the provider for
    // another turn.
    expect(fakeDriver.sentTurns).toHaveLength(1);
  });

  it("journals a snooze the person's default armed as the host, not as the person", async () => {
    const { service, persistence } = openFixture({
      nativeConversation: true,
      turnOutcome: "limited",
      usageLimitResetsAt: "2099-01-02T09:00:00.000Z",
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Limited turn",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Spend it",
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "waiting",
      { timeoutMs: 10_000 },
    );
    const actors: string[] = [];
    const unsubscribe = persistence.journal.subscribeCommitted((append) => {
      for (const event of append.events) actors.push(event.actor.kind);
    });
    await service.execute(
      {
        kind: THREAD_COMMAND.text.snoozeAtUsageReset,
        threadId: created.thread.id,
        expectedVersion: service.read(created.thread.id).thread.version,
      },
      { actor: Schema.decodeUnknownSync(EventActor)({ kind: "system", actorId: ids.actor }) },
    );
    unsubscribe();
    expect(actors).toEqual(["system"]);
  });

  it("keeps an armed resume when the thread hides until the reset, and keeps the snooze when the resume is withdrawn", async () => {
    const { service } = openFixture({
      nativeConversation: true,
      turnOutcome: "limited",
      usageLimitResetsAt: "2099-01-02T09:00:00.000Z",
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Limited turn",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Spend it",
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "waiting",
      { timeoutMs: 10_000 },
    );
    const parked = service.read(created.thread.id);
    const turn = parked.turns[0];
    const attempt = turn?.attempts[0];
    if (turn === undefined || attempt === undefined) {
      throw new Error("Expected the parked attempt.");
    }
    const scheduled = await service.execute({
      kind: THREAD_COMMAND.text.scheduleUsageResume,
      threadId: created.thread.id,
      expectedVersion: parked.thread.version,
      turnId: turn.id,
      attemptId: attempt.id,
    });
    if (scheduled.kind !== "thread-updated") throw new Error("Expected schedule.");
    const armed = service.read(created.thread.id);

    const snoozed = await service.execute({
      kind: THREAD_COMMAND.text.snoozeAtUsageReset,
      threadId: created.thread.id,
      expectedVersion: armed.thread.version,
    });
    expect(snoozed).toMatchObject({ kind: "thread-updated" });
    const hidden = service.read(created.thread.id);
    expect(hidden.thread.snooze?.origin).toBe("usage-limit");
    expect(hidden.thread.usageResume?.status).toBe("scheduled");

    await service.execute({
      kind: THREAD_COMMAND.text.cancelUsageResume,
      threadId: created.thread.id,
      expectedVersion: hidden.thread.version,
    });
    const after = service.read(created.thread.id);
    expect(after.thread.usageResume).toBeUndefined();
    expect(after.thread.snooze?.origin).toBe("usage-limit");
  });

  it("keeps the armed resume when the thread wakes from a limit-owned snooze", async () => {
    const { service } = openFixture({
      nativeConversation: true,
      turnOutcome: "limited",
      usageLimitResetsAt: "2099-01-02T09:00:00.000Z",
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Limited turn",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Spend it",
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "waiting",
      { timeoutMs: 10_000 },
    );
    const parked = service.read(created.thread.id);
    const turn = parked.turns[0];
    const attempt = turn?.attempts[0];
    if (turn === undefined || attempt === undefined) {
      throw new Error("Expected the parked attempt.");
    }
    await service.execute({
      kind: THREAD_COMMAND.text.scheduleUsageResume,
      threadId: created.thread.id,
      expectedVersion: parked.thread.version,
      turnId: turn.id,
      attemptId: attempt.id,
    });
    const armed = service.read(created.thread.id);
    await service.execute({
      kind: THREAD_COMMAND.text.snoozeAtUsageReset,
      threadId: created.thread.id,
      expectedVersion: armed.thread.version,
    });
    const hidden = service.read(created.thread.id);

    await service.execute({
      kind: THREAD_COMMAND.text.wake,
      threadId: created.thread.id,
      expectedVersion: hidden.thread.version,
    });
    const after = service.read(created.thread.id);
    expect(after.thread).not.toHaveProperty("snooze");
    expect(after.thread.usageResume?.status).toBe("scheduled");
  });

  it("refuses to hide a thread whose latest attempt is not waiting on a usage limit", async () => {
    const { service } = openFixture({ nativeConversation: true });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Ordinary turn",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Just talking",
    });
    await until(() => service.read(created.thread.id).turns.length === 1, {
      timeoutMs: 10_000,
    });
    const view = service.read(created.thread.id);
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.snoozeAtUsageReset,
        threadId: created.thread.id,
        expectedVersion: view.thread.version,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(service.read(created.thread.id).thread).not.toHaveProperty("snooze");
  });

  it("refuses to hide a thread when the limited stop discloses no reset", async () => {
    const { service } = openFixture({ nativeConversation: true, turnOutcome: "limited" });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Limited turn",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Spend it",
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "waiting",
      { timeoutMs: 10_000 },
    );
    const parked = service.read(created.thread.id);
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.snoozeAtUsageReset,
        threadId: created.thread.id,
        expectedVersion: parked.thread.version,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(service.read(created.thread.id).thread).not.toHaveProperty("snooze");
  });

  it("refuses to hide a thread whose declared reset has already passed", async () => {
    const { service } = openFixture({
      nativeConversation: true,
      turnOutcome: "limited",
      usageLimitResetsAt: "2020-01-01T00:00:00.000Z",
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Limited turn",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Spend it",
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "waiting",
      { timeoutMs: 10_000 },
    );
    const parked = service.read(created.thread.id);
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.snoozeAtUsageReset,
        threadId: created.thread.id,
        expectedVersion: parked.thread.version,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(service.read(created.thread.id).thread).not.toHaveProperty("snooze");
  });

  it("refuses to retry an older turn in a provider-owned conversation", async () => {
    const { service, fakeDriver } = openFixture({ nativeConversation: true });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Retry native tail",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "First request",
    });
    const afterFirst = service.read(created.thread.id);
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: afterFirst.thread.version,
      prompt: "Second request",
    });
    const beforeRetry = service.read(created.thread.id);
    const firstTurn = beforeRetry.turns[0];
    const firstAttempt = firstTurn?.attempts[0];
    if (firstTurn === undefined || firstAttempt === undefined) {
      throw new Error("Expected the first native turn.");
    }
    const resumeCount = fakeDriver.resumeInputs.length;
    const sentCount = fakeDriver.sentTurns.length;

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.retryTurn,
        threadId: created.thread.id,
        expectedVersion: beforeRetry.thread.version,
        turnId: firstTurn.id,
        attemptId: firstAttempt.id,
      }),
    ).rejects.toMatchObject({
      failure: {
        category: "unsupported",
        message: expect.stringContaining("Only the last message can be retried"),
      },
    });
    expect(fakeDriver.resumeInputs).toHaveLength(resumeCount);
    expect(fakeDriver.sentTurns).toHaveLength(sentCount);
    expect(service.read(created.thread.id).turns).toEqual(beforeRetry.turns);
  });

  it("refuses to resume an older turn in a provider-owned conversation", async () => {
    const { service, fakeDriver } = openFixture({
      nativeConversation: true,
      turnOutcome: "interrupted",
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Resume native tail",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread.");
    const first = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "First request",
    });
    if (first.kind !== "turn-created") throw new Error("Expected first turn.");
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "interrupted",
    );
    const afterFirst = service.read(created.thread.id);
    const firstTurn = afterFirst.turns[0];
    const firstAttempt = firstTurn?.attempts[0];
    if (firstTurn === undefined || firstAttempt === undefined) {
      throw new Error("Expected the first interrupted native turn.");
    }

    const second = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: afterFirst.thread.version,
      prompt: "Second request",
    });
    if (second.kind !== "turn-created") throw new Error("Expected second turn.");
    await until(
      () => service.read(created.thread.id).turns[1]?.attempts[0]?.outcome === "interrupted",
    );
    const beforeResume = service.read(created.thread.id);
    const resumeCount = fakeDriver.resumeInputs.length;

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.resumeTurn,
        threadId: created.thread.id,
        expectedVersion: beforeResume.thread.version,
        turnId: firstTurn.id,
        attemptId: firstAttempt.id,
      }),
    ).rejects.toMatchObject({
      failure: {
        category: "unsupported",
        message: expect.stringContaining("Only the last message can be resumed"),
      },
    });
    expect(fakeDriver.resumeInputs).toHaveLength(resumeCount);
    expect(service.read(created.thread.id).turns).toEqual(beforeResume.turns);
  });

  it("sends accepted prior transcript and unresolved work as provider context", async () => {
    const { service, fakeDriver } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Context",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    await service.execute({
      kind: THREAD_COMMAND.text.addWorkItem,
      threadId: created.thread.id,
      expectedVersion: 0,
      itemId: crypto.randomUUID(),
      title: "Verify context delivery",
      status: "pending",
      position: 0,
      origin: "user",
    });
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "First question",
    });
    const afterFirst = service.read(created.thread.id);
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: afterFirst.thread.version,
      prompt: "Second question",
    });

    expect(fakeDriver.sentTurns[1]?.context).toEqual(
      expect.arrayContaining([
        { kind: "instructions", text: "Be calm." },
        { kind: "user-message", text: "First question" },
        { kind: "work-item", text: "Verify context delivery" },
      ]),
    );
    expect(
      fakeDriver.sentTurns[1]?.context?.some((block) => block.text === "Second question"),
    ).toBe(false);
  });

  it("shows a running answer's start time and latest tool step on navigation, says it needs the person while an approval waits, and clears them when it ends", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const driver = {
      acquire: () =>
        Effect.sync(() => {
          const queue = Effect.runSync(Queue.unbounded<never>());
          return {
            subscribe: Effect.succeed(Stream.fromQueue(queue)),
            start: (input: { readonly sessionId: string }) =>
              Effect.succeed({ sessionId: input.sessionId }),
            send: (input: { readonly sessionId: string }) =>
              Effect.gen(function* () {
                const emit = (event: Record<string, unknown>) =>
                  Queue.offer(queue, { sessionId: input.sessionId, ...event } as never);
                yield* emit({
                  kind: "tool-start",
                  toolCallId: "call-1",
                  toolName: "Command",
                  argument: "bun run test",
                });
                yield* Effect.promise(() => gate);
                yield* emit({ kind: "text-delta", text: "Done." });
                yield* emit({ kind: "usage", inputTokens: 10, outputTokens: 5 });
                yield* emit({ kind: "completed" });
              }),
            interrupt: () => Effect.void,
            stop: () => Effect.void,
            answerApproval: () => Effect.void,
            answerUserInput: () => Effect.void,
            answerTool: () => Effect.void,
          };
        }),
    } as unknown as ProviderDriver;
    const liveTurns = new LiveTurnRegistry();
    let approvalWaiting = false;
    const { service } = openFixture({
      driver,
      liveTurns,
      awaitsHarnessApproval: () => approvalWaiting,
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Running answer",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const sending = service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Run the tests",
    });

    await until(() => service.navigation().threads[0]?.liveStep !== undefined);
    expect(service.navigation().threads[0]).toMatchObject({
      executing: true,
      turnStartedAt: now,
      liveStep: { kind: "tool", tool: "Command", argument: "bun run test" },
    });
    expect(service.navigation().threads[0]).not.toHaveProperty("awaitingInput");

    // The turn is parked on the agent's own approval: the thread needs the
    // person, so it is not reported as working.
    approvalWaiting = true;
    const parked = service.navigation().threads[0];
    expect(parked).toMatchObject({
      executing: false,
      awaitingInput: true,
      awaitingKind: "approval",
    });
    expect(parked).not.toHaveProperty("turnStartedAt");
    approvalWaiting = false;
    expect(service.navigation().threads[0]).toMatchObject({ executing: true });

    release();
    await sending;
    await until(() => service.navigation().threads[0]?.executing === false);
    await until(() => liveTurns.read(String(created.thread.id)) === undefined);
    const finished = service.navigation().threads[0];
    expect(finished).not.toHaveProperty("turnStartedAt");
    expect(finished).not.toHaveProperty("liveStep");
  });

  it("keeps an abandoned reply's prompt but not its text in the next turn's context", async () => {
    const sent: Array<SentTurn> = [];
    const { service } = openFixture({
      driver: abandonedReplyDriver(sent, {
        abandoned: "Abandoned fragment",
        answer: "Real answer",
      }),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Abandoned reply",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "First question",
    });
    await until(() => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "failed");
    // The fragment really is journaled — the assertions below are about what
    // the planner does with it, not about whether it exists.
    expect(service.read(created.thread.id).turns[0]?.attempts[0]?.responseRefs).toHaveLength(1);

    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "Second question",
    });

    const context = sent.at(-1)?.context ?? [];
    expect(context).toContainEqual({ kind: "user-message", text: "First question" });
    expect(context.filter((block) => block.kind === "assistant-message")).toEqual([]);
  });

  it("carries exactly one answer for a turn that failed and was retried", async () => {
    const sent: Array<SentTurn> = [];
    const { service } = openFixture({
      driver: abandonedReplyDriver(sent, {
        abandoned: "Abandoned fragment",
        answer: "Real answer",
      }),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Retried turn",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const first = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "First question",
    });
    if (first.kind !== "turn-created") throw new Error("Expected turn-created result.");
    await until(() => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "failed");
    const failed = service.read(created.thread.id);
    await service.execute({
      kind: THREAD_COMMAND.text.retryTurn,
      threadId: created.thread.id,
      expectedVersion: failed.thread.version,
      turnId: first.turn.id,
      attemptId: failed.turns[0]!.attempts[0]!.id,
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "completed",
    );

    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: "Second question",
    });

    const context = sent.at(-1)?.context ?? [];
    expect(context.filter((block) => block.kind === "assistant-message")).toEqual([
      { kind: "assistant-message", text: "Real answer" },
    ]);
  });

  it("spends no context budget on an abandoned reply, so real material is not compacted", async () => {
    const probe = probeFixture();
    const sent: Array<SentTurn> = [];
    // Sized against the compaction fixture's window: the thread's real
    // material fits with room to spare, and only the abandoned fragment can
    // push the plan over. If the fragment is costed, the oldest real turn is
    // the entry the planner drops and compacts to pay for it.
    const fixture = openFixture({
      probe,
      driver: {
        ...abandonedReplyDriver(sent, {
          abandoned: `Abandoned: ${"fragment ".repeat(88)}`.trim(),
          answer: "Real answer",
        }),
        contextFacts: compactionContextFacts(probe),
      } as unknown as ProviderDriver,
    });
    const { service } = fixture;
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Budget",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const firstPrompt = `Turn 1: ${"detail ".repeat(170)}`.trim();
    const first = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: firstPrompt,
    });
    if (first.kind !== "turn-created") throw new Error("Expected turn-created result.");
    await until(() => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "failed");
    const failed = service.read(created.thread.id);
    await service.execute({
      kind: THREAD_COMMAND.text.retryTurn,
      threadId: created.thread.id,
      expectedVersion: failed.thread.version,
      turnId: first.turn.id,
      attemptId: failed.turns[0]!.attempts[0]!.id,
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "completed",
    );
    await untilThreadSlotReleased(fixture);

    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      prompt: `Turn 2: ${"detail ".repeat(170)}`.trim(),
    });

    const context = sent.at(-1)?.context ?? [];
    expect(context).toContainEqual({ kind: "user-message", text: firstPrompt });
    expect(context).toContainEqual({ kind: "assistant-message", text: "Real answer" });
    expect(context.filter((block) => block.kind === "conversation-summary")).toEqual([]);
  });

  it("persists provider citations and links them to the durable attempt", async () => {
    const queue = Effect.runSync(Queue.unbounded<never>());
    const driver = {
      acquire: () =>
        Effect.succeed({
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.succeed({ sessionId: input.sessionId }),
          send: (input: { readonly sessionId: string }) =>
            Effect.gen(function* () {
              yield* Queue.offer(queue, {
                kind: "citation",
                sessionId: input.sessionId,
                citationId: "provider-citation-1",
                sourceTitle: "Octant reference",
                sourceUrl: "https://octant.dev/reference",
                snippet: "A cited fact.",
              } as never);
              yield* Queue.offer(queue, { kind: "completed", sessionId: input.sessionId } as never);
            }),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        }),
    } as unknown as ProviderDriver;
    const { service, persistence } = openFixture({ driver });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Citations",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    const configured = await service.execute({
      kind: THREAD_COMMAND.text.changeResearch,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      researchEnabled: true,
      researchRouting: "provider-native",
    });
    if (configured.kind !== "thread-updated") throw new Error("Expected thread-updated result.");

    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: configured.thread.version,
      prompt: "Research this",
    });

    const attempt = service.read(created.thread.id).turns[0]!.attempts[0]!;
    expect(attempt.citationIds).toHaveLength(1);
    const row = persistence.connection
      .prepare("SELECT citation_json FROM text_citation_projection WHERE thread_id = ?")
      .get(created.thread.id) as { readonly citation_json: string } | undefined;
    expect(row).toBeDefined();
    const citation = JSON.parse(row!.citation_json) as {
      readonly backend: string;
      readonly sourceUrl: string;
      readonly snippetRef?: { readonly contentId: string };
    };
    expect(citation).toMatchObject({
      backend: "provider-native",
      sourceUrl: "https://octant.dev/reference",
    });
    expect(citation.snippetRef).toBeDefined();
    expect(persistence.readFolderlessContent(citation.snippetRef!.contentId)?.body).toBe(
      "A cited fact.",
    );
  });

  it("persists interrupted when managed scratch setup fails after turn creation", async () => {
    const { service, dataDirectory } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Scratch recovery",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const scratchRoot = join(dataDirectory, "scratch", created.thread.id);
    rmSync(scratchRoot, { recursive: true, force: true });
    symlinkSync(dataDirectory, scratchRoot, "dir");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Do not remain queued",
      }),
    ).resolves.toMatchObject({ kind: "turn-created" });

    expect(service.read(created.thread.id).turns[0]?.attempts[0]?.outcome).toBe("interrupted");
  });

  it("keeps reading a thread's own aggregate pages until a short batch ends the stream", async () => {
    const { service, persistence } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Paged replay",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    const replay = persistence.journal.replay.bind(persistence.journal);
    const targetEnvelope = replay({ afterSequence: 0 as GlobalSequence, limit: 100 }).find(
      (event) => event.eventName === "thread.created@1",
    );
    if (targetEnvelope === undefined) throw new Error("Expected thread-created envelope.");
    const ownPage = (start: number, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        ...targetEnvelope,
        globalSequence: (start + index) as GlobalSequence,
      }));
    const realBySequence = persistence.journal.replayAggregateBySequence.bind(persistence.journal);
    const bySequenceSpy = vi
      .spyOn(persistence.journal, "replayAggregateBySequence")
      .mockImplementation((cursor) => {
        if (cursor.aggregateType !== "thread.text") return realBySequence(cursor);
        const ownCalls = bySequenceSpy.mock.calls.filter(
          ([call]) => call.aggregateType === "thread.text",
        ).length;
        if (ownCalls === 1) return ownPage(1, 100) as never;
        if (cursor.afterSequence !== 100) {
          throw new Error("aggregate replay cursor did not advance past the full page");
        }
        return ownPage(101, 1) as never;
      });

    const frames = [];
    for await (const frame of service.subscribe(created.thread.id, 0)) frames.push(frame);
    expect(frames.map((frame) => frame.event.kind)).toEqual(
      Array.from({ length: 101 }, () => "thread-created"),
    );
    expect(
      bySequenceSpy.mock.calls.some(
        ([call]) => call.aggregateType === "thread.text" && call.afterSequence === 100,
      ),
    ).toBe(true);
  });

  it("keeps per-thread replay free of global settings and other-thread citations", async () => {
    const queue = Effect.runSync(Queue.unbounded<never>());
    const driver = {
      acquire: () =>
        Effect.succeed({
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.succeed({ sessionId: input.sessionId }),
          send: (input: { readonly sessionId: string }) =>
            Effect.gen(function* () {
              yield* Queue.offer(queue, {
                kind: "citation",
                sessionId: input.sessionId,
                citationId: `citation-${input.sessionId}`,
                sourceTitle: "Scoped source",
                sourceUrl: `https://octant.dev/${input.sessionId}`,
              } as never);
              yield* Queue.offer(queue, { kind: "completed", sessionId: input.sessionId } as never);
            }),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        }),
    } as unknown as ProviderDriver;
    const { service } = openFixture({ driver });
    const first = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "First thread",
    });
    const second = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Second thread",
    });
    if (first.kind !== "thread-created" || second.kind !== "thread-created") {
      throw new Error("Expected thread-created results.");
    }
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: first.thread.id,
      expectedVersion: first.thread.version,
      prompt: "First",
    });
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: second.thread.id,
      expectedVersion: second.thread.version,
      prompt: "Second",
    });

    const frames = [];
    for await (const frame of service.subscribe(first.thread.id, 0)) frames.push(frame);
    const citations = frames.filter((frame) => frame.event.kind === "citation-recorded");
    expect(citations).toHaveLength(1);
    expect(citations[0]?.event).toMatchObject({
      kind: "citation-recorded",
      citation: { threadId: first.thread.id },
    });
    expect(frames.some((frame) => frame.event.kind === "settings-updated")).toBe(false);
  });

  it("releases queued attachment ownership before deleting the thread without holding admission", async () => {
    let waitingAdmission: Promise<void> | undefined;
    const beforeAttachmentPurge = vi.fn(async (threadId: ThreadId) => {
      expect(persistence.readThreadWithoutFolder(threadId)?.lifecycle).toBe("deleting");
      expect(attachmentStore.isQueued(threadId, decodeFolderlessAttachmentId(ids.attachment))).toBe(
        true,
      );
      if (waitingAdmission === undefined) throw new Error("Expected a send waiting on admission.");
      // Queue purge waits for its in-flight admit, which must acquire Chat's admission lock.
      // With the lock free, that send settles in microtasks, before the next event-loop turn.
      // Racing it against that turn reports a held lock as a failure instead of a hang that
      // only a wall-clock timeout could catch, which a loaded CI runner tripped spuriously.
      const admitted = await Promise.race([
        waitingAdmission.then(() => "settled" as const),
        new Promise<"still waiting">((resolve) => setImmediate(() => resolve("still waiting"))),
      ]);
      expect(admitted).toBe("settled");
      expect(
        await attachmentStore.releaseQueued(threadId, "queued-message", {
          disposition: "draft",
        }),
      ).toEqual({ status: "ok" });
    });
    const { service, attachmentStore, persistence, dataDirectory } = openFixture({
      beforeAttachmentPurge,
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Delete queued draft",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const upload = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "queued.txt",
      mediaType: "text/plain",
      bytes: new TextEncoder().encode("queued bytes"),
    });
    expect(
      attachmentStore.claimQueued(created.thread.id, "queued-message", [
        {
          folderlessThreadId: upload.threadId,
          folderlessAttachmentId: upload.id,
          displayName: upload.displayName,
          size: upload.byteLength,
          hash: upload.digest,
          finalizedAt: upload.createdAt,
        },
      ]),
    ).toEqual({ status: "ok" });
    const expectedVersion = service.read(created.thread.id).thread.version;
    const unsubscribe = persistence.journal.subscribeCommitted((append) => {
      if (!append.events.some((event) => event.eventName === "thread.text.deletion-requested@1"))
        return;
      waitingAdmission = expect(
        service.execute({
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: created.thread.id,
          expectedVersion,
          prompt: "Waiting queued send",
        }),
      ).rejects.toMatchObject({ failure: { category: "invalid" } });
    });
    try {
      await expect(
        service.execute({
          kind: THREAD_COMMAND.text.delete,
          threadId: created.thread.id,
          expectedVersion: service.read(created.thread.id).thread.version,
        }),
      ).resolves.toMatchObject({ kind: "deleted" });
      expect(beforeAttachmentPurge).toHaveBeenCalledExactlyOnceWith(created.thread.id);
      expect(persistence.readThreadWithoutFolder(created.thread.id)?.lifecycle).toBe("deleted");
      expect(() =>
        accessSync(join(dataDirectory, "threads", String(created.thread.id)), constants.F_OK),
      ).toThrow();
    } finally {
      unsubscribe();
      await waitingAdmission;
    }
  });

  it("keeps deletion retryable when queued attachment cleanup fails", async () => {
    const beforeAttachmentPurge = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("Queue cleanup unavailable"))
      .mockResolvedValue(undefined);
    const { service, persistence, dataDirectory } = openFixture({ beforeAttachmentPurge });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Retry deletion",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const upload = await service.uploadAttachment({
      threadId: created.thread.id,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "draft.txt",
      mediaType: "text/plain",
      bytes: new TextEncoder().encode("retained until cleanup"),
    });
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.delete,
        threadId: created.thread.id,
        expectedVersion: service.read(created.thread.id).thread.version,
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(persistence.readThreadWithoutFolder(created.thread.id)?.lifecycle).toBe("deleting");
    expect(persistence.readFolderlessThreadView(created.thread.id)?.attachments).toContainEqual(
      upload,
    );
    expect(
      readFileSync(
        join(
          dataDirectory,
          "threads",
          String(created.thread.id),
          String(upload.id),
          "finalized.bin",
        ),
        "utf8",
      ),
    ).toBe("retained until cleanup");
    await service.recoverPendingDeletions();
    expect(beforeAttachmentPurge).toHaveBeenCalledTimes(2);
    expect(persistence.readThreadWithoutFolder(created.thread.id)?.lifecycle).toBe("deleted");
  });

  it("blocks access after deletion is requested and purges managed content before deleted", async () => {
    const { service, persistence, dataDirectory } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Delete me",
    });
    expect(created.kind).toBe("thread-created");
    if (created.kind !== "thread-created") {
      throw new Error("Expected thread-created result.");
    }
    const threadId = created.thread.id;

    const turn = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId,
      expectedVersion: created.thread.version,
      prompt: "persist me",
    });
    expect(turn.kind).toBe("turn-created");
    await until(() => service.read(threadId).turns[0]?.attempts[0]?.outcome === "completed", {
      timeoutMs: 10_000,
    });

    expect(
      countRows(
        persistence.connection,
        "SELECT COUNT(*) AS count FROM text_content_store WHERE thread_id = ?",
        String(threadId),
      ),
    ).toBeGreaterThan(0);

    const beforeDelete = service.read(threadId);
    const deleted = await service.execute({
      kind: THREAD_COMMAND.text.delete,
      threadId,
      expectedVersion: beforeDelete.thread.version,
    });
    expect(deleted.kind).toBe("deleted");

    try {
      service.read(threadId);
      expect.unreachable("Deleted thread must not be readable.");
    } catch (error) {
      expect(error).toMatchObject({ failure: { category: "invalid" } });
    }
    try {
      service.readWindow(threadId, { limit: 30 });
      expect.unreachable("Deleted thread must not be readable through a window.");
    } catch (error) {
      expect(error).toMatchObject({ failure: { category: "invalid" } });
    }

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId,
        expectedVersion: (beforeDelete.thread.version + 1) as AggregateVersion,
        prompt: "blocked",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });

    const scratchPath = join(dataDirectory, "scratch", String(threadId));
    expect(persistence.readThreadWithoutFolder(threadId)?.lifecycle).toBe("deleted");
    expect(
      countRows(
        persistence.connection,
        "SELECT COUNT(*) AS count FROM text_content_store WHERE thread_id = ?",
        String(threadId),
      ),
    ).toBe(0);
    expect(
      countRows(
        persistence.connection,
        "SELECT COUNT(*) AS count FROM text_turn_projection WHERE thread_id = ?",
        String(threadId),
      ),
    ).toBe(0);
    expect(() => accessSync(scratchPath, constants.F_OK)).toThrow();

    const purgedAgain = await service.finalizePendingDeletion(threadId);
    expect(purgedAgain.kind).toBe("deleted");
  });

  it("regenerates a completed attempt by appending a sibling answer the conversation then carries", async () => {
    const sent: Array<SentTurn> = [];
    const { service } = openFixture({ driver: compactionDriver(sent) });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Regenerated answer",
    });
    expect(created.kind).toBe("thread-created");
    if (created.kind !== "thread-created") {
      throw new Error("Expected thread-created result.");
    }
    const turn = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "one",
    });
    expect(turn.kind).toBe("turn-created");
    if (turn.kind !== "turn-created") {
      throw new Error("Expected turn-created result.");
    }
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "completed",
      { timeoutMs: 10_000 },
    );
    const before = service.read(created.thread.id);
    const original = before.turns[0]!.attempts[0]!;
    expect(original.outcome).toBe("completed");
    const regenerated = await service.execute({
      kind: THREAD_COMMAND.text.retryTurn,
      threadId: created.thread.id,
      expectedVersion: before.thread.version,
      turnId: turn.turn.id,
      attemptId: original.id,
    });
    expect(regenerated.kind).toBe("attempt-updated");
    if (regenerated.kind !== "attempt-updated") {
      throw new Error("Expected attempt-updated result.");
    }
    expect(String(regenerated.attempt.id)).not.toBe(String(original.id));
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "completed",
      { timeoutMs: 10_000 },
    );

    const after = service.read(created.thread.id);
    expect(after.turns[0]!.attempts).toHaveLength(2);
    // The replaced answer stays journaled on its own attempt, untouched.
    expect(after.turns[0]!.attempts[0]!.outcome).toBe("completed");
    expect(after.turns[0]!.attempts[0]!.responseRefs).toEqual(original.responseRefs);

    // And a later turn is briefed on the conversation as it now stands: one
    // answer for the turn, the newest one, never both.
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: after.thread.version,
      prompt: "two",
    });
    await until(() => service.read(created.thread.id).turns.length === 2, { timeoutMs: 10_000 });
    const context = sent.at(-1)?.context ?? [];
    expect(context.filter((block) => block.kind === "assistant-message")).toEqual([
      { kind: "assistant-message", text: "Fixture response 2" },
    ]);
  });

  it("keeps the routed provider of a turn waiting on a question as the live turn's, for the helper check to read", async () => {
    const window = decodeWindowId("84000000-0000-4000-8000-000000000014");
    const fallbackProvider = "84000000-0000-4000-8000-000000000007";
    const liveTurns = new LiveTurnRegistry();
    const { service } = openFixture({
      driver: questionDriver([], []),
      liveTurns,
      probe: probeFixture({ models: [] }),
      probeFor: (providerInstanceId) =>
        providerInstanceId === fallbackProvider
          ? probeFixture({ instanceId: decodeProviderInstanceId(fallbackProvider) })
          : undefined,
      settings: {
        ...settings(),
        providerFallback: { providerInstanceId: fallbackProvider, modelId: "model-a" },
      } as FolderlessSettings,
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Routed and waiting",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const sending = service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Ask me anything",
      },
      { windowId: window },
    );
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.pendingQuestion !== undefined,
    );
    // The lookup the host hands `authorizeAgentRunCreation` reads the turn's
    // fallback provider, not the thread's own, while the turn waits.
    expect(String(liveTurns.connection(String(created.thread.id))?.providerInstanceId)).toBe(
      fallbackProvider,
    );
    expect(String(created.thread.providerInstanceId)).not.toBe(fallbackProvider);
    await finishParkedTurn(service, created.thread.id);
    // The send settles with its turn.
    await sending.catch(() => undefined);
    await until(() => liveTurns.read(String(created.thread.id)) === undefined);
  });

  it("takes no outside agent's answer to a question from an attempt running on Google Antigravity", async () => {
    const window = decodeWindowId("84000000-0000-4000-8000-000000000013");
    const sent: Array<SentTurn> = [];
    const answered: Array<{ requestId: string; answer: string }> = [];
    const { service } = openFixture({
      driver: questionDriver(sent, answered),
      driverKindFor: () => "antigravity",
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Antigravity question",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const sending = service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Ask me anything",
      },
      { windowId: window },
    );
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.pendingQuestion !== undefined,
    );
    const waiting = service.read(created.thread.id);
    const attempt = waiting.turns[0]!.attempts[0]!;
    const answer = (context: Parameters<typeof service.execute>[1]) =>
      service.execute(
        {
          kind: THREAD_COMMAND.text.answerTurnQuestion,
          threadId: created.thread.id,
          expectedVersion: waiting.thread.version,
          turnId: waiting.turns[0]!.id,
          attemptId: attempt.id,
          requestId: "q-first",
          answer: "Yes",
        },
        context,
      );

    await expect(answer({ windowId: window, fromOutsideAgent: true })).resolves.toMatchObject({
      kind: "attempt-updated",
    });
    expect(answered).toHaveLength(1);
    // The set's next question parks the turn again; stop it so nothing runs on.
    await until(
      () =>
        service.read(created.thread.id).turns[0]?.attempts[0]?.pendingQuestion?.questionIndex === 2,
    );
    await finishParkedTurn(service, created.thread.id);
    // The send settles with its turn.
    await sending.catch(() => undefined);
  });

  it("hands a live managed question its file while only the receipt survives in Chat", async () => {
    const name = "octant_ask_user";
    const questionnaire = {
      questions: [
        {
          id: "layout",
          prompt: "Which layout?",
          selection: "single",
          options: [{ id: "a", label: "Existing" }],
        },
      ],
    };
    const { service, persistence } = openFixture({
      toolRequest: { name, inputJson: JSON.stringify({ prompt: "Layout?", questionnaire }) },
      resolveAppManagedTools: () => ({
        definitions: [{ name, inputSchema: { type: "object" } }],
        questionFileSupport: () => ({ readsImages: false }),
        execute: async () => {
          throw new Error("The attempt owns the question.");
        },
      }),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Managed question",
    });
    if (created.kind !== "thread-created") throw new Error("Expected a thread.");
    const threadId = created.thread.id;
    const sending = service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId,
        expectedVersion: created.thread.version,
        prompt: "Ask for a layout.",
      },
      { windowId: decodeWindowId("84000000-0000-4000-8000-000000000013") },
    );
    await until(() => service.listPendingQuestions().length === 1);
    const [pending] = service.listPendingQuestions();
    if (pending?.mode !== "chat" || pending.kind !== "question")
      throw new Error("Expected a Chat question.");
    expect(pending).toMatchObject({ attachmentKinds: ["text"], questionnaire });
    const answer = JSON.stringify({
      version: 1,
      answers: [{ questionId: "layout", selectedOptionIds: [], customAnswer: "See sketch." }],
    });
    const contents = "Private draft of the new layout";
    const file = {
      threadId,
      requestId: pending.answer.requestId,
      questionId: "layout",
      displayName: "sketch.txt",
      mediaType: "text/plain",
      data: Buffer.from(contents).toString("base64"),
    };
    const reply = (requestId: string) =>
      service.execute(
        {
          kind: THREAD_COMMAND.text.answerTurnQuestion,
          ...pending.answer,
          answer,
          attachments: [{ ...file, requestId }],
        },
        { initiator: "user" },
      );
    await expect(reply("different")).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(service.listPendingQuestions()).toHaveLength(1);
    const accepted = await reply(file.requestId);
    expect(accepted).toMatchObject({
      kind: "attempt-updated",
      attempt: {
        answeredQuestions: [
          {
            answer,
            answerAttachments: [
              { questionId: "layout", displayName: "sketch.txt", attachmentId: expect.any(String) },
            ],
          },
        ],
      },
    });
    await sending;
    const view = service.read(threadId);
    expect(
      view.turns[0]?.attempts[0]?.answeredQuestions?.[0]?.answerAttachments?.[0]?.displayName,
    ).toBe("sketch.txt");
    const journal = JSON.stringify(
      persistence.connection.prepare("SELECT payload_json FROM event_journal").all(),
    );
    for (const value of [contents, file.data]) expect(journal).not.toContain(value);
  });

  it("shows and answers a provider's question set, one question at a time", async () => {
    const sent: Array<SentTurn> = [];
    const answered: Array<{ requestId: string; answer: string }> = [];
    const acknowledgement = Promise.withResolvers<void>();
    const { service } = openFixture({
      driver: questionDriver(sent, answered, acknowledgement.promise),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Provider question",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    // The send resolves only when the turn settles, and the turn parks on the
    // questions, so the send runs alongside this test instead of before it.
    const sendPromise = service
      .execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Ask me anything",
      })
      .then((result) => {
        if (result.kind !== "turn-created") throw new Error("Expected turn-created result.");
        return result;
      });
    const pendingQuestion = () =>
      service.read(created.thread.id).turns[0]?.attempts[0]?.pendingQuestion;
    await until(
      () => pendingQuestion()?.questionIndex === 1 && pendingQuestion()?.questionCount === 2,
    );
    const waiting = service.read(created.thread.id);
    const turnId = waiting.turns[0]!.id;
    const attempt = waiting.turns[0]!.attempts[0]!;
    expect(attempt.pendingQuestion).toEqual({
      requestId: "q-first",
      prompt: "How should I proceed?",
      options: [{ label: "Yes" }, { label: "No" }],
      questionIndex: 1,
      questionCount: 2,
    });

    // A stale version is refused before anything reaches the provider.
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.answerTurnQuestion,
        threadId: created.thread.id,
        expectedVersion: (waiting.thread.version + 1) as never,
        turnId,
        attemptId: attempt.id,
        requestId: "q-first",
        answer: "Yes",
      }),
    ).rejects.toMatchObject({ failure: { category: "stale" } });
    // And so is an answer naming no open question.
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.answerTurnQuestion,
        threadId: created.thread.id,
        expectedVersion: waiting.thread.version,
        turnId,
        attemptId: attempt.id,
        requestId: "other",
        answer: "Yes",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });

    // The provider's own callback has no channel for a file, even from a person.
    const withFile = {
      kind: THREAD_COMMAND.text.answerTurnQuestion,
      threadId: created.thread.id,
      expectedVersion: waiting.thread.version,
      turnId,
      attemptId: attempt.id,
      requestId: "q-first",
      answer: "Yes",
      attachments: [
        {
          threadId: created.thread.id,
          requestId: "q-first",
          questionId: "q0",
          displayName: "example.txt",
          mediaType: "text/plain",
          data: "aGk=",
        },
      ],
    } as const;
    await expect(service.execute(withFile, { initiator: "agent" })).rejects.toMatchObject({
      failure: { category: "unauthorized" },
    });
    await expect(service.execute(withFile, { initiator: "user" })).rejects.toMatchObject({
      failure: { category: "invalid" },
    });
    expect(answered).toHaveLength(0);

    const question = {
      threadId: created.thread.id,
      attemptId: attempt.id,
      requestId: "q-first",
    };
    expect(service.hasOpenQuestion(question)).toBe(true);
    expect(service.hasOpenQuestion({ ...question, threadId: "another-thread" })).toBe(false);
    expect(service.hasOpenQuestion({ ...question, attemptId: "another-attempt" })).toBe(false);
    expect(service.hasOpenQuestion({ ...question, requestId: "q-second" })).toBe(false);
    const answering = service.execute({
      kind: THREAD_COMMAND.text.answerTurnQuestion,
      ...question,
      expectedVersion: waiting.thread.version,
      turnId,
      answer: "Yes",
    });
    try {
      await until(() => answered.length === 1);
      expect(pendingQuestion()?.requestId).toBe("q-first");
      expect(service.hasOpenQuestion(question)).toBe(false);
    } finally {
      acknowledgement.resolve();
    }
    const first = await answering;
    expect(first).toMatchObject({ kind: "attempt-updated" });
    if (first.kind !== "attempt-updated") throw new Error("Expected attempt-updated result.");
    expect(first.attempt.outcome).toBe("streaming");
    expect(first.attempt.pendingQuestion).toBeUndefined();
    expect(first.attempt.answeredQuestions?.[0]).toMatchObject({
      requestId: "q-first",
      prompt: "How should I proceed?",
      questionIndex: 1,
      questionCount: 2,
      answer: "Yes",
    });

    // The set continues: the next question of the set parks the turn.
    await until(() => pendingQuestion()?.questionIndex === 2);
    expect(service.hasOpenQuestion(question)).toBe(false);
    expect(service.hasOpenQuestion({ ...question, requestId: "q-second" })).toBe(true);
    const second = await service.execute({
      kind: THREAD_COMMAND.text.answerTurnQuestion,
      threadId: created.thread.id,
      expectedVersion: service.read(created.thread.id).thread.version,
      turnId,
      attemptId: attempt.id,
      requestId: "q-second",
      answer: "Resolve",
    });
    expect(second).toMatchObject({ kind: "attempt-updated" });
    await sendPromise;
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "completed",
    );
    const settled = service.read(created.thread.id);
    const settledAttempt = settled.turns[0]!.attempts.at(-1)!;
    expect(settledAttempt.outcome).toBe("completed");
    expect(settledAttempt.pendingQuestion).toBeUndefined();
    expect(settledAttempt.answeredQuestions?.map((question) => question.answer)).toEqual([
      "Yes",
      "Resolve",
    ]);
    // The provider received each answer under its own question identity.
    expect(answered.map((answer) => ({ ...answer, sessionId: undefined }))).toEqual([
      { requestId: "q-first", answer: "Yes" },
      { requestId: "q-second", answer: "Resolve" },
    ]);

    // Answering again names no open question any more.
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.answerTurnQuestion,
        threadId: created.thread.id,
        expectedVersion: settled.thread.version,
        turnId,
        attemptId: attempt.id,
        requestId: "q-first",
        answer: "Resolve",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
  });

  it("only accepts a person-only questionnaire from the person, including on a full agent grant", async () => {
    const answered: Array<{ requestId: string; answer: string }> = [];
    const { service } = openFixture({
      driver: questionSequenceDriver(answered, [
        {
          requestId: "q-access",
          prompt: "Add event?",
          questionnaire: {
            personOnly: true,
            allowComment: false,
            questions: [
              {
                id: "q0",
                prompt: "Add event?",
                selection: "single",
                options: [{ id: "o0", label: "Allow once" }],
              },
            ],
          },
        },
      ]),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Calendar",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const { id, version } = created.thread;
    const send = service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: id,
      expectedVersion: version,
      prompt: "Schedule a call",
    });
    await until(
      () => service.read(id).turns[0]?.attempts[0]?.pendingQuestion?.requestId === "q-access",
    );
    const view = service.read(id);
    const turn = view.turns[0]!;
    const answer = JSON.stringify({
      version: 1,
      answers: [{ questionId: "q0", selectedOptionIds: ["o0"] }],
    });
    const command = {
      kind: THREAD_COMMAND.text.answerTurnQuestion,
      threadId: id,
      expectedVersion: view.thread.version,
      turnId: turn.id,
      attemptId: turn.attempts[0]!.id,
      requestId: "q-access",
      answer,
    } as const;
    for (const context of [
      undefined,
      { initiator: "agent" },
      { initiator: "user", fromOutsideAgent: true },
    ] as const)
      await expect(service.execute(command, context)).rejects.toMatchObject({
        failure: { category: "unauthorized" },
      });
    expect(answered).toHaveLength(0);
    await service.execute(command, { initiator: "user" });
    await send;
    await until(() => answered.length === 1);
    expect(answered).toEqual([{ requestId: "q-access", answer }]);
  });

  it("hands a secret question's answer to the provider from the person alone and never records it", async () => {
    const answered: Array<{ requestId: string; answer: string }> = [];
    const { service, dataDirectory } = openFixture({
      driver: questionSequenceDriver(answered, [
        { requestId: "q-host", prompt: "Which host?" },
        { requestId: "q-secret", prompt: "Database credential?", secret: true },
      ]),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Secret question",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const sendPromise = service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Connect to the database",
    });
    const pendingQuestion = () =>
      service.read(created.thread.id).turns[0]?.attempts[0]?.pendingQuestion;
    const sentinel = "hunter2-secret-sentinel";
    const answer = (
      requestId: string,
      answered: Record<string, unknown>,
      initiator?: "user" | "agent",
    ) => {
      const view = service.read(created.thread.id);
      return service.execute(
        {
          kind: THREAD_COMMAND.text.answerTurnQuestion,
          threadId: created.thread.id,
          expectedVersion: view.thread.version,
          turnId: view.turns[0]!.id,
          attemptId: view.turns[0]!.attempts[0]!.id,
          requestId,
          ...answered,
        } as never,
        initiator === undefined ? undefined : { initiator },
      );
    };

    // A secret goes to no plain question.
    await until(() => pendingQuestion()?.requestId === "q-host");
    expect(pendingQuestion()).not.toHaveProperty("secret");
    await expect(answer("q-host", { secretAnswer: sentinel }, "user")).rejects.toMatchObject({
      failure: { category: "invalid" },
    });
    await answer("q-host", { answer: "db.internal" }, "user");

    await until(() => pendingQuestion()?.requestId === "q-secret");
    expect(pendingQuestion()).toMatchObject({ prompt: "Database credential?", secret: true });
    expect(service.listPendingQuestions()).toMatchObject([
      { mode: "chat", kind: "question", text: "Database credential?", secret: true },
    ]);
    // An agent acting for the person cannot answer it, nor can a caller
    // that never said it was the person, and a secret question takes no
    // answer the attempt would record.
    await expect(answer("q-secret", { secretAnswer: sentinel }, "agent")).rejects.toMatchObject({
      failure: { category: "unauthorized" },
    });
    await expect(answer("q-secret", { secretAnswer: sentinel })).rejects.toMatchObject({
      failure: { category: "unauthorized" },
    });
    await expect(answer("q-secret", { answer: sentinel }, "user")).rejects.toMatchObject({
      failure: { category: "invalid" },
    });
    expect(answered).toEqual([{ requestId: "q-host", answer: "db.internal" }]);

    const accepted = await answer("q-secret", { secretAnswer: sentinel }, "user");
    expect(accepted).toMatchObject({ kind: "attempt-updated" });
    await sendPromise;
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "completed",
    );
    expect(answered).toEqual([
      { requestId: "q-host", answer: "db.internal" },
      { requestId: "q-secret", answer: sentinel },
    ]);
    const settled = service.read(created.thread.id).turns[0]!.attempts.at(-1)!;
    expect(settled.answeredQuestions).toEqual([
      expect.objectContaining({ requestId: "q-host", answer: "db.internal" }),
      expect.objectContaining({ requestId: "q-secret", secret: true }),
    ]);
    expect(settled.answeredQuestions?.[1]).not.toHaveProperty("answer");
    expect(JSON.stringify(service.read(created.thread.id))).not.toContain(sentinel);
    for (const file of readdirSync(dataDirectory, { recursive: true, encoding: "utf8" })) {
      const path = join(dataDirectory, file);
      if (statSync(path).isFile()) expect(readFileSync(path).includes(sentinel)).toBe(false);
    }
  });

  it("keeps saying an idle thread awaits its agent's approval, as after a restart took the turn", async () => {
    const { service } = openFixture({ awaitsHarnessApproval: () => true });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Restarted thread",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    expect(service.navigation().threads[0]).toMatchObject({
      executing: false,
      awaitingInput: true,
      awaitingKind: "approval",
      askEndsOnArchive: true,
    });
  });

  it("lists only an active text thread as one a Needs you row may name", async () => {
    const { service } = openFixture({});
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Listed thread",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    expect(service.listsActiveThread(String(created.thread.id))).toBe(true);
    expect(service.listsActiveThread("00000000-0000-4000-8000-00000000dead")).toBe(false);
    expect(service.listsActiveThread("not-a-thread-id")).toBe(false);
  });

  it("lists a question a running turn is parked on and answers it with the listed handle", async () => {
    const sent: Array<SentTurn> = [];
    const answered: Array<{ requestId: string; answer: string }> = [];
    const { service } = openFixture({ driver: questionDriver(sent, answered) });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Provider question",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    expect(service.listPendingQuestions()).toEqual([]);
    const sendPromise = service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Ask me anything",
    });
    await until(() => service.listPendingQuestions().length === 1);
    // Parked on the question, the thread needs the person rather than working,
    // as one parked on the agent's own approval does, and names the wait.
    expect(service.navigation().threads[0]).toMatchObject({
      executing: false,
      awaitingInput: true,
      awaitingKind: "user-input",
    });

    const [listed] = service.listPendingQuestions();
    if (listed?.mode !== "chat" || listed.kind !== "question") {
      throw new Error("Expected a Chat question.");
    }
    expect(listed).toMatchObject({
      kind: "question",
      threadId: created.thread.id,
      threadTitle: "Provider question",
      text: "How should I proceed?",
      options: [{ label: "Yes" }, { label: "No" }],
      answer: { threadId: created.thread.id, requestId: "q-first" },
    });
    expect(listed).not.toHaveProperty("projectId");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.answerTurnQuestion,
        ...listed.answer,
        answer: "Yes",
      }),
    ).resolves.toMatchObject({ kind: "attempt-updated" });
    // The set's second question is a new request; the answered one is gone.
    await until(() => {
      const [next] = service.listPendingQuestions();
      return (
        next?.mode === "chat" && next.kind === "question" && next.answer.requestId === "q-second"
      );
    });
    const [second] = service.listPendingQuestions();
    if (second?.mode !== "chat" || second.kind !== "question") {
      throw new Error("Expected a Chat question.");
    }
    await service.execute({
      kind: THREAD_COMMAND.text.answerTurnQuestion,
      ...second.answer,
      answer: "Resolve",
    });
    await sendPromise;
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "completed",
    );
    expect(service.listPendingQuestions()).toEqual([]);
    expect(service.navigation().threads[0]).not.toHaveProperty("awaitingInput");
    expect(service.navigation().threads[0]).not.toHaveProperty("awaitingKind");
    expect(answered.map((answer) => answer.requestId)).toEqual(["q-first", "q-second"]);
  });

  it("retries failed attempts with a fresh provider session", async () => {
    const failQueue = Effect.runSync(Queue.unbounded<never>());
    const successQueue = Effect.runSync(Queue.unbounded<never>());
    const startedSessionIds: string[] = [];
    const sentToolNames: string[][] = [];
    let acquireCount = 0;
    const switchingDriver = {
      acquire: () => {
        acquireCount += 1;
        if (acquireCount === 1) {
          return Effect.succeed({
            subscribe: Effect.succeed(Stream.fromQueue(failQueue)),
            start: (startInput: { readonly sessionId: string }) =>
              Effect.sync(() => {
                startedSessionIds.push(startInput.sessionId);
                return { sessionId: startInput.sessionId };
              }),
            send: (sendInput: {
              readonly sessionId: string;
              readonly tools: ReadonlyArray<{ readonly name: string }>;
            }) =>
              Effect.gen(function* () {
                sentToolNames.push(sendInput.tools.map(({ name }) => name));
                yield* Queue.offer(failQueue, {
                  kind: "failed",
                  sessionId: sendInput.sessionId,
                  failure: { category: "provider-failed", message: "boom" },
                } as never);
              }),
            interrupt: () => Effect.void,
            stop: () => Effect.void,
            answerApproval: () => Effect.void,
            answerUserInput: () => Effect.void,
            answerTool: () => Effect.void,
          });
        }
        return Effect.succeed({
          subscribe: Effect.succeed(Stream.fromQueue(successQueue)),
          start: (startInput: { readonly sessionId: string }) =>
            Effect.sync(() => {
              startedSessionIds.push(startInput.sessionId);
              return { sessionId: startInput.sessionId };
            }),
          send: (sendInput: {
            readonly sessionId: string;
            readonly tools: ReadonlyArray<{ readonly name: string }>;
          }) =>
            Effect.gen(function* () {
              sentToolNames.push(sendInput.tools.map(({ name }) => name));
              yield* Queue.offer(successQueue, {
                kind: "text-delta",
                sessionId: sendInput.sessionId,
                text: "Retry succeeded",
              } as never);
              yield* Queue.offer(successQueue, {
                kind: "completed",
                sessionId: sendInput.sessionId,
              } as never);
            }),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        });
      },
    } as unknown as ProviderDriver;
    const extensionSelection = {
      kind: "plugin" as const,
      extensionId: "30000000-0000-4000-8000-000000000001" as never,
      packageId: "31000000-0000-4000-8000-000000000001" as never,
      componentId: "instructions" as never,
      packageVersion: "1.2.3" as never,
      packageDigest: `sha256:${"a".repeat(64)}` as never,
      catalogEpoch: `sha256:${"c".repeat(64)}` as never,
      origin: { kind: "draft" as const, reference: "draft-retry" },
    };
    const resolveExtensionSelectionContext = vi.fn(async (input) => ({
      selections: input.selections,
      entries: [],
      toolSet: {
        definitions: [
          {
            name: "build_project",
            inputSchema: { type: "object", properties: {}, required: [] },
          },
        ],
        execute: async () => ({ result: { status: "built" } }),
      },
    }));
    const { service, persistence } = openFixture({
      driver: switchingDriver,
      resolveExtensionSelectionContext,
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Retry handoff",
    });
    expect(created.kind).toBe("thread-created");
    if (created.kind !== "thread-created") {
      throw new Error("Expected thread-created result.");
    }

    const failedTurn = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "fail once",
      extensionSelections: [extensionSelection],
    });
    expect(failedTurn.kind).toBe("turn-created");
    const failedView = service.read(created.thread.id);
    expect(failedView.turns[0]?.attempts[0]?.outcome).toBe("failed");

    const view = failedView;
    const turn = view.turns[0]!;
    const failedAttempt = turn.attempts[0]!;
    const firstSession = failedAttempt.providerSessionId;
    expect(readDiagnosticsFailureIncident(persistence.connection, failedAttempt.id)).toEqual({
      correlationId: failedAttempt.id,
      domain: "provider",
      failureCode: "provider-failed",
      outcome: "failed",
      observedAt: now,
    });
    const failureEvents = persistence.journal
      .replay({ afterSequence: 0 as never, limit: 256 })
      .filter((event) => String(event.correlationId) === String(failedAttempt.id));
    const failedAttemptEvent = failureEvents.find(
      (event) => event.eventName === "thread.text.attempt-updated@1",
    );
    const supportIncident = failureEvents.find(
      (event) => event.eventName === "diagnostics.failure-incident-recorded@2",
    );
    expect(failedAttemptEvent).toMatchObject({ aggregateType: "thread.text" });
    expect(supportIncident).toMatchObject({ aggregateType: "thread.text" });
    expect(supportIncident?.globalSequence).toBe((failedAttemptEvent?.globalSequence ?? 0) + 1);

    const retried = await service.execute({
      kind: THREAD_COMMAND.text.retryTurn,
      threadId: created.thread.id,
      expectedVersion: view.thread.version,
      turnId: turn.id,
      attemptId: failedAttempt.id,
    });
    expect(retried.kind).toBe("attempt-updated");
    if (retried.kind !== "attempt-updated") {
      throw new Error("Expected attempt-updated result.");
    }
    expect(retried.attempt.providerSessionId).not.toBe(firstSession);
    expect(acquireCount).toBe(2);
    expect(startedSessionIds).toHaveLength(2);
    expect(startedSessionIds[1]).not.toBe(startedSessionIds[0]);
    const afterRetry = service.read(created.thread.id);
    const latestAttempt = afterRetry.turns[0]!.attempts.at(-1)!;
    expect(latestAttempt.outcome).toBe("completed");
    expect(latestAttempt.providerSessionId).toBe(retried.attempt.providerSessionId);
    expect(resolveExtensionSelectionContext.mock.calls.map(([input]) => input.phase)).toEqual([
      "send",
      "provider-handoff",
      "replay",
      "provider-handoff",
    ]);
    expect(sentToolNames).toHaveLength(2);
    expect(sentToolNames[0]).toContain("build_project");
    expect(sentToolNames[1]).toContain("build_project");
    expect(afterRetry.turns[0]!.extensionSelections).toEqual([
      {
        ...extensionSelection,
        origin: { kind: "turn", reference: String(turn.id) },
      },
    ]);
  });

  it("records provider acquisition failure in the same failed-attempt transaction", async () => {
    const acquisitionFailure = {
      category: "unauthenticated" as const,
      message: "Provider credential was rejected.",
    };
    const { service, persistence } = openFixture({
      driver: {
        acquire: () => Effect.fail(acquisitionFailure),
      } as unknown as ProviderDriver,
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Acquisition failure",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    const accepted = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Start the provider.",
    });
    if (accepted.kind !== "turn-created") throw new Error("Expected turn-created result.");

    await until(() => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "failed");
    const attempt = service.read(created.thread.id).turns[0]!.attempts[0]!;
    expect(readDiagnosticsFailureIncident(persistence.connection, attempt.id)).toEqual({
      correlationId: attempt.id,
      domain: "provider",
      failureCode: "unauthenticated",
      outcome: "failed",
      observedAt: now,
    });
    const failureEvents = persistence.journal
      .replay({ afterSequence: 0 as never, limit: 256 })
      .filter((event) => String(event.correlationId) === String(attempt.id));
    expect(failureEvents.map((event) => event.eventName)).toEqual([
      "thread.text.attempt-updated@1",
      "diagnostics.failure-incident-recorded@2",
    ]);
  });

  it("fails closed when retry content is missing before deletion", async () => {
    const queue = Effect.runSync(Queue.unbounded<never>());
    const driver = {
      acquire: () =>
        Effect.succeed({
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.succeed({ sessionId: input.sessionId }),
          send: (input: { readonly sessionId: string }) =>
            Queue.offer(queue, {
              kind: "failed",
              sessionId: input.sessionId,
              failure: { category: "provider-failed", message: "fixture failure" },
            } as never),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        }),
    } as unknown as ProviderDriver;
    const { service, persistence } = openFixture({ driver });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Missing retry content",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Do not erase me",
    });
    const view = service.read(created.thread.id);
    const turn = view.turns[0]!;
    const failedAttempt = turn.attempts[0]!;
    expect(failedAttempt.outcome).toBe("failed");
    persistence.connection
      .prepare("DELETE FROM text_content_store WHERE content_id = ?")
      .run(String(turn.userMessageRef.contentId));

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.retryTurn,
        threadId: created.thread.id,
        expectedVersion: view.thread.version,
        turnId: turn.id,
        attemptId: failedAttempt.id,
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    const turnRow = persistence.connection
      .prepare("SELECT turn_json FROM text_turn_projection WHERE turn_id = ?")
      .get(String(turn.id)) as { readonly turn_json: string };
    expect(JSON.parse(turnRow.turn_json).attempts).toHaveLength(1);
  });

  it("fails oversized provider output without persisting unreadable transcript content", async () => {
    const oversized = "x".repeat(1_000_001);
    const queue = Effect.runSync(Queue.unbounded<never>());
    const driver = {
      acquire: () =>
        Effect.succeed({
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.succeed({ sessionId: input.sessionId }),
          send: (input: { readonly sessionId: string }) =>
            Effect.gen(function* () {
              yield* Queue.offer(queue, {
                kind: "text-delta",
                sessionId: input.sessionId,
                text: oversized,
              } as never);
              yield* Queue.offer(queue, { kind: "completed", sessionId: input.sessionId } as never);
            }),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        }),
    } as unknown as ProviderDriver;
    const { service, persistence } = openFixture({ driver });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Oversized output",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "grow too large",
    });

    const attempt = service.read(created.thread.id).turns[0]!.attempts[0]!;
    expect(attempt.outcome).not.toBe("completed");
    expect(attempt.responseRefs).toHaveLength(0);
    expect(
      countRows(persistence.connection, "SELECT COUNT(*) AS count FROM text_content_store"),
    ).toBe(1);
  });

  it("rejects cross-thread attachments before writing turn history", async () => {
    const { service } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Attachment policy",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const other = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Other thread",
    });
    if (other.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const upload = await service.uploadAttachment({
      threadId: other.thread.id,
      attachmentId: decodeFolderlessAttachmentId("84000000-0000-4000-8000-000000000099"),
      displayName: "other.txt",
      mediaType: "text/plain",
      bytes: new TextEncoder().encode("other"),
    });

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "blocked",
        attachmentIds: [upload.id],
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(service.read(created.thread.id).turns).toHaveLength(0);
  });

  it("rejects cross-thread attachment uploads before staging", async () => {
    const { service } = openFixture();
    const owner = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Owner thread",
    });
    if (owner.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const other = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Other thread",
    });
    if (other.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const attachmentId = decodeFolderlessAttachmentId("84000000-0000-4000-8000-000000000099");
    await service.uploadAttachment({
      threadId: owner.thread.id,
      attachmentId,
      displayName: "owner.txt",
      mediaType: "text/plain",
      bytes: new TextEncoder().encode("owner"),
    });

    await expect(
      service.uploadAttachment({
        threadId: other.thread.id,
        attachmentId,
        displayName: "stolen.txt",
        mediaType: "text/plain",
        bytes: new TextEncoder().encode("stolen"),
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
  });

  it("rejects attachment uploads to archived threads before journaling", async () => {
    const { service, persistence } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Archived",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const archived = await service.execute({
      kind: THREAD_COMMAND.text.changeLifecycle,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      lifecycle: "archived",
    });
    if (archived.kind !== "thread-updated") throw new Error("Expected thread-updated result.");
    const before = countRows(persistence.connection, "SELECT COUNT(*) AS count FROM event_journal");

    await expect(
      service.uploadAttachment({
        threadId: created.thread.id,
        attachmentId: decodeFolderlessAttachmentId("84000000-0000-4000-8000-000000000089"),
        displayName: "archived.txt",
        mediaType: "text/plain",
        bytes: new TextEncoder().encode("archived"),
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(countRows(persistence.connection, "SELECT COUNT(*) AS count FROM event_journal")).toBe(
      before,
    );
  });

  it("restores an archived thread to active so Chat can resume", async () => {
    const { service } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Restorable",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const archived = await service.execute({
      kind: THREAD_COMMAND.text.changeLifecycle,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      lifecycle: "archived",
    });
    if (archived.kind !== "thread-updated") throw new Error("Expected thread-updated result.");

    const restored = await service.execute({
      kind: THREAD_COMMAND.text.changeLifecycle,
      threadId: created.thread.id,
      expectedVersion: archived.thread.version,
      lifecycle: "active",
    });
    expect(restored).toMatchObject({ kind: "thread-updated", thread: { lifecycle: "active" } });
    if (restored.kind !== "thread-updated") throw new Error("Expected thread-updated result.");

    // A thread that is not archived has nothing to restore.
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.changeLifecycle,
        threadId: created.thread.id,
        expectedVersion: restored.thread.version,
        lifecycle: "active",
      }),
    ).rejects.toMatchObject({
      failure: { category: "invalid", message: "This thread is not archived." },
    });
  });

  it("allows explicit provider-native research without an app executor", async () => {
    const { service } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Provider-native policy",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const configured = await service.execute({
      kind: THREAD_COMMAND.text.changeResearch,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      researchEnabled: true,
      researchRouting: "provider-native",
    });
    if (configured.kind !== "thread-updated") throw new Error("Expected thread-updated result.");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: configured.thread.version,
        prompt: "research natively",
      }),
    ).resolves.toMatchObject({ kind: "turn-created" });
    expect(service.read(created.thread.id).turns[0]?.attempts[0]?.outcome).toBe("completed");
  });

  it("rejects explicit SearXNG routing when SearXNG is not configured", async () => {
    const { service } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Research policy",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const configured = await service.execute({
      kind: THREAD_COMMAND.text.changeResearch,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      researchEnabled: true,
      researchRouting: "searxng",
    });
    expect(configured.kind).toBe("thread-updated");
    if (configured.kind !== "thread-updated") throw new Error("Expected thread-updated result.");
    await service.execute({
      kind: THREAD_COMMAND.text.updateSettings,
      expectedVersion: 1,
      defaultProviderInstanceId: ids.provider,
      defaultModelId: "model-a",
      defaultResearchEnabled: true,
      defaultResearchRouting: "automatic",
      defaultPersonalityInstructions: "Be calm.",
    });

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: configured.thread.version,
        prompt: "blocked",
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(service.read(created.thread.id).turns).toHaveLength(0);
  });

  it("rejects automatic research when no configured backend is compatible", async () => {
    const supported = probeFixture();
    const { service } = openFixture({
      probe: probeFixture({
        capabilities: {
          ...supported.capabilities,
          appManagedTools: "unsupported",
          nativeWebResearch: "unsupported",
        },
      }),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Automatic research policy",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "blocked",
      }),
    ).rejects.toMatchObject({ failure: { category: "unsupported" } });
    expect(service.read(created.thread.id).turns).toHaveLength(0);
  });

  it("uses a conservative output reserve when runtime model facts omit max output", async () => {
    const probe = probeFixture();
    const { service } = openFixture({
      probe,
      contextFacts: {
        observeModelLimits: () =>
          Effect.succeed([
            {
              providerInstanceId: probe.instanceId,
              modelId: probe.models[0]!.id,
              contextWindow: 8_000,
              reasoning: "included",
              source: "runtime-reported",
              confidence: "high",
              observedAt: probe.observedAt,
            },
          ]),
        observeServiceLimits: () =>
          Effect.succeed(
            decodeProviderServiceLimits({
              providerInstanceId: probe.instanceId,
              scope: "provider-instance",
              requests: { status: "unavailable" },
              tokens: { status: "unavailable" },
              concurrency: { status: "unavailable" },
              retry: { status: "inactive" },
              quota: "unknown",
              source: "runtime-reported",
              confidence: "medium",
              updatedAt: probe.observedAt,
            }),
          ),
      },
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Conservative model limits",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "use conservative limits",
      }),
    ).resolves.toMatchObject({ kind: "turn-created" });
  });

  it("keeps probed model capacity when a quota-only context hook has no model evidence", async () => {
    const probe = probeFixture();
    const { service } = openFixture({
      probe,
      contextFacts: {
        observeModelLimits: () => Effect.succeed([]),
        observeServiceLimits: () =>
          Effect.succeed(
            decodeProviderServiceLimits({
              providerInstanceId: probe.instanceId,
              scope: "account",
              requests: { status: "unavailable" },
              tokens: { status: "unavailable" },
              concurrency: { status: "unavailable" },
              retry: { status: "inactive" },
              quota: "unknown",
              source: "runtime-reported",
              confidence: "unknown",
              updatedAt: probe.observedAt,
            }),
          ),
      },
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Quota-only model facts",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "keep the probed model capacity",
      }),
    ).resolves.toMatchObject({ kind: "turn-created" });
  });

  it("compacts the conversation a send drops to fit and sends the summary in its place", async () => {
    const probe = probeFixture();
    const sent: Array<SentTurn> = [];
    const fixture = openFixture({
      probe,
      driver: {
        ...compactionDriver(sent),
        contextFacts: compactionContextFacts(probe),
      } as unknown as ProviderDriver,
    });
    const { service, contextHarness, persistence } = fixture;
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Long conversation",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    let version = created.thread.version;
    for (let turn = 0; turn < 4; turn += 1) {
      const sent = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: version,
        prompt: `Turn ${turn}: ${"detail ".repeat(228)}`.trim(),
      });
      if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(
        () =>
          service
            .read(created.thread.id)
            .turns.at(-1)
            ?.attempts.some((attempt) => attempt.outcome === "completed") === true,
      );
      await untilThreadSlotReleased(fixture);
      version = service.read(created.thread.id).thread.version;
    }

    // The third send no longer fits, so its plan drops the oldest conversation.
    // That material has to come back as a journaled summary the provider is
    // actually sent, not simply vanish from the request.
    const snapshot = contextHarness.inspect(
      decodeContextSubjectRef({ aggregateType: "thread.text", aggregateId: created.thread.id }),
    );
    const summarized = snapshot.next.plan.entries.filter((entry) => entry.state === "summarized");
    expect(summarized.length).toBeGreaterThan(0);
    expect(snapshot.summaries.length).toBeGreaterThan(0);
    const summary = snapshot.summaries.at(-1)!;
    const summaryContent = contextHarness.summaryContent(summary.id);
    expect(summaryContent).toMatch(/^Compacted: Turn \d/);
    expect(
      countRows(
        persistence.connection,
        "SELECT COUNT(*) AS count FROM event_journal WHERE event_name = 'context.summary-created@1'",
      ),
    ).toBeGreaterThan(0);
    // The provider is sent the summary, and is no longer sent the conversation
    // it stands for — the transcript still holds every original message.
    expect(sent.at(-1)?.context).toContainEqual({
      kind: "conversation-summary",
      text: summaryContent,
    });
    expect(sent.at(-1)?.context?.some((block) => block.text.startsWith("Turn 0:"))).toBe(false);
    expect(summarized.every((entry) => entry.reason === "summarized")).toBe(true);
    // Exactly one live summary: a summary that was itself compacted is
    // replaced, never stacked alongside its successor.
    expect(
      sent.at(-1)?.context?.filter((block) => block.kind === "conversation-summary"),
    ).toHaveLength(1);
    // The summary stands where the conversation it replaced did: ahead of the
    // turns that survived, and behind the instructions that frame them. The
    // compacted manifest appends it last, so nothing about rebuilding the
    // request from that manifest's plan would put it here on its own.
    const kinds = (sent.at(-1)?.context ?? []).map((block) => block.kind);
    expect(kinds.indexOf("conversation-summary")).toBe(kinds.indexOf("instructions") + 1);
    expect(kinds.indexOf("conversation-summary")).toBeLessThan(kinds.indexOf("assistant-message"));
    // What reached the provider is what the turn was journaled as sending.
    expect(dispatchedConversationKeys(sent.at(-1)?.context)).toEqual(
      plannedConversationKeys(snapshot, (summaryId) => contextHarness.summaryContent(summaryId)),
    );
    expect(service.read(created.thread.id).turns).toHaveLength(4);

    // Permanent deletion must leave no text derived from this thread's
    // messages behind. The summary was generated from the conversation, so it
    // is thread content: the journal keeps the summary's identity and
    // provenance, and the text itself has to be purged with everything else.
    const beforeDelete = service.read(created.thread.id);
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.delete,
        threadId: created.thread.id,
        expectedVersion: beforeDelete.thread.version,
      }),
    ).resolves.toMatchObject({ kind: "deleted" });

    expect(
      countRows(
        persistence.connection,
        "SELECT COUNT(*) AS count FROM event_journal WHERE payload_json LIKE '%Compacted: Turn%'",
      ),
    ).toBe(0);
    expect(contextHarness.summaryContent(summary.id)).toBeUndefined();
    // The tombstone and the summary's own identity stay: only content goes.
    expect(
      countRows(
        persistence.connection,
        "SELECT COUNT(*) AS count FROM event_journal WHERE event_name = 'context.summary-created@1'",
      ),
    ).toBeGreaterThan(0);
  });

  it("leaves out the summary the compacted plan priced out of the request", async () => {
    const probe = searxngResearchProbe();
    const sent: Array<SentTurn> = [];
    const fixture = openFixture({
      probe,
      driver: {
        // A summary the provider reports as nearly as large as the material it
        // replaced: it is journaled, and the replan then has to drop it to fit.
        ...compactionDriver(sent, { maintenanceOutputTokens: 320 }),
        contextFacts: compactionContextFacts(probe),
      } as unknown as ProviderDriver,
    });
    const { service, contextHarness } = fixture;
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Costly summary",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    let version = created.thread.version;
    for (let turn = 0; turn < 4; turn += 1) {
      const accepted = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: version,
        prompt: `Turn ${turn}: ${"detail ".repeat(228)}`.trim(),
      });
      if (accepted.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(
        () =>
          service
            .read(created.thread.id)
            .turns.at(-1)
            ?.attempts.some((attempt) => attempt.outcome === "completed") === true,
      );
      await untilThreadSlotReleased(fixture);
      version = service.read(created.thread.id).thread.version;
    }

    const snapshot = contextHarness.inspect(
      decodeContextSubjectRef({ aggregateType: "thread.text", aggregateId: created.thread.id }),
    );
    const summary = snapshot.summaries.at(-1)!;
    const summaryEntry = snapshot.next.manifest.entries.find(
      (entry) => entry.source.kind === "summary" && entry.source.referenceId === String(summary.id),
    );
    const plannedSummary = snapshot.next.plan.entries.find(
      (entry) => String(entry.entryId) === String(summaryEntry?.id),
    );
    // The premise: maintenance ran and journaled a summary this turn's replan
    // could not afford to send.
    expect(plannedSummary).toMatchObject({ state: "omitted", reason: "omitted-to-fit" });
    // So the turn sends no summary. The material it stands for is journaled and
    // reusable by a later turn, and the model is told nothing that this turn's
    // plan does not account for — a request that carried it anyway would exceed
    // the very budget compaction was invoked to respect.
    expect(sent.at(-1)?.prompt.startsWith("Turn 3:")).toBe(true);
    expect(dispatchedConversationKeys(sent.at(-1)?.context)).toEqual(
      plannedConversationKeys(snapshot, (summaryId) => contextHarness.summaryContent(summaryId)),
    );
    expect(sent.at(-1)?.context?.some((block) => block.kind === "conversation-summary")).toBe(
      false,
    );
  });

  it.each([
    {
      name: "a deployment with a name of its own whose endpoint said which model it served",
      model: { id: "team-chat-prod", servedModelId: "gpt-4o" },
      limits: { contextWindow: 128_000, maxOutput: 16_384, source: "reviewed-catalog" },
    },
    {
      name: "a model its id alone names",
      model: { id: "gpt-4o" },
      limits: { contextWindow: 128_000, maxOutput: 16_384, source: "reviewed-catalog" },
    },
    {
      name: "a deployment nothing names",
      model: { id: "team-chat-prod" },
      limits: { contextWindow: 256_000, maxOutput: 1_024, source: "conservative-fallback" },
    },
  ])(
    "plans $name against its profile's maximum output, or the fallback when none matches",
    async ({ model: named, limits }) => {
      const [model] = probeFixture().models;
      if (model === undefined) throw new Error("Expected a fixture model.");
      const { contextLimit: _contextLimit, ...unsized } = model;
      const probe = probeFixture({ models: [{ ...unsized, ...named, id: named.id as never }] });
      const sent: Array<SentTurn> = [];
      const fixture = openFixture({
        probe,
        driver: compactionDriver(sent),
        settings: { ...settings(), defaultModelId: named.id } as FolderlessSettings,
      });
      const { service, contextHarness } = fixture;
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Named by profile",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const accepted = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Hello",
      });
      if (accepted.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(
        () =>
          service
            .read(created.thread.id)
            .turns.at(-1)
            ?.attempts.some((attempt) => attempt.outcome === "completed") === true,
      );
      const snapshot = contextHarness.inspect(
        decodeContextSubjectRef({ aggregateType: "thread.text", aggregateId: created.thread.id }),
      );
      expect(snapshot.modelLimits).toMatchObject(limits);
    },
  );

  it("plans a model whose driver reported a window but no maximum output for its profile's maximum", async () => {
    const [model] = probeFixture().models;
    if (model === undefined) throw new Error("Expected a fixture model.");
    const { contextLimit: _contextLimit, ...unsized } = model;
    const probe = probeFixture({
      models: [{ ...unsized, id: "team-chat-prod" as never, servedModelId: "gpt-4.1" }],
    });
    const reported = compactionContextFacts(probe);
    const sent: Array<SentTurn> = [];
    const fixture = openFixture({
      probe,
      driver: {
        ...compactionDriver(sent),
        contextFacts: {
          ...reported,
          observeModelLimits: () =>
            Effect.succeed([
              {
                providerInstanceId: probe.instanceId,
                modelId: probe.models[0]!.id,
                contextWindow: 64_000,
                reasoning: "included",
                source: "runtime-reported",
                confidence: "high",
                observedAt: probe.observedAt,
              },
            ]),
        },
      } as unknown as ProviderDriver,
      settings: { ...settings(), defaultModelId: "team-chat-prod" } as FolderlessSettings,
    });
    const { service, contextHarness } = fixture;
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Reported without a maximum",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const accepted = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Hello",
    });
    if (accepted.kind !== "turn-created") throw new Error("Expected turn-created result.");
    await until(
      () =>
        service
          .read(created.thread.id)
          .turns.at(-1)
          ?.attempts.some((attempt) => attempt.outcome === "completed") === true,
    );
    const snapshot = contextHarness.inspect(
      decodeContextSubjectRef({ aggregateType: "thread.text", aggregateId: created.thread.id }),
    );
    expect(snapshot.modelLimits).toMatchObject({
      contextWindow: 64_000,
      maxOutput: 32_768,
      source: "runtime-reported",
    });
  });

  it("keeps the whole conversation when no one named the model's window", async () => {
    const [model] = probeFixture().models;
    if (model === undefined) throw new Error("Expected a fixture model.");
    const { contextLimit: _contextLimit, ...unsized } = model;
    const probe = probeFixture({ models: [unsized] });
    const sent: Array<SentTurn> = [];
    const fixture = openFixture({ probe, driver: compactionDriver(sent) });
    const { service, contextHarness } = fixture;
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Unsized model",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    let version = created.thread.version;
    for (let turn = 0; turn < 4; turn += 1) {
      const accepted = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: version,
        prompt: `Turn ${turn}: ${"detail ".repeat(700)}`.trim(),
      });
      if (accepted.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(
        () =>
          service
            .read(created.thread.id)
            .turns.at(-1)
            ?.attempts.some((attempt) => attempt.outcome === "completed") === true,
      );
      await untilThreadSlotReleased(fixture);
      version = service.read(created.thread.id).thread.version;
    }

    // About five thousand tokens of earlier turns is nothing to a model that
    // was never said to be small. The planner's emergency estimate must not
    // leave them out, nor spend a provider call summarising them.
    const snapshot = contextHarness.inspect(
      decodeContextSubjectRef({ aggregateType: "thread.text", aggregateId: created.thread.id }),
    );
    expect(snapshot.modelLimits.source).toBe("conservative-fallback");
    expect(snapshot.modelLimits.contextWindow).toBe(256_000);
    expect(snapshot.next.plan.entries.filter((entry) => entry.reason === "omitted-to-fit")).toEqual(
      [],
    );
    expect(snapshot.next.plan.blocked).toBe(false);
    expect(sent.some((request) => request.prompt.startsWith(MAINTENANCE_PROMPT_PREFIX))).toBe(
      false,
    );
    const earlier = (sent.at(-1)?.context ?? []).filter((block) => block.kind === "user-message");
    expect(earlier.map((block) => block.text.slice(0, 7))).toEqual([
      "Turn 0:",
      "Turn 1:",
      "Turn 2:",
    ]);
  });

  it("sends only the conversation the compacted plan kept", async () => {
    const probe = probeFixture();
    const sent: Array<SentTurn> = [];
    const fixture = openFixture({
      probe,
      driver: {
        ...compactionDriver(sent),
        contextFacts: compactionContextFacts(probe),
      } as unknown as ProviderDriver,
    });
    const { service, contextHarness } = fixture;
    // Replanning against the compacted manifest is what decides this turn's
    // request, and the chat planner's own summary entry is the cheapest thing
    // in it, so today the summary is the only entry that replan ever drops.
    // The dispatch may not rely on that: it is journaled under the new plan, so
    // every entry the new plan omits has to leave the request with it.
    const maintain = contextHarness.maintainContext.bind(contextHarness);
    let droppedLabel: string | undefined;
    vi.spyOn(contextHarness, "maintainContext").mockImplementation(async (input) => {
      droppedLabel = undefined;
      const maintained = await maintain(input);
      if (maintained.kind !== "summary-created") return maintained;
      const entryById = new Map(
        maintained.snapshot.next.manifest.entries.map((entry) => [String(entry.id), entry]),
      );
      const dropped = maintained.snapshot.next.plan.entries.find((entry) => {
        const manifestEntry = entryById.get(String(entry.entryId));
        return (
          entry.state === "included" &&
          manifestEntry?.category === "conversation" &&
          manifestEntry.source.kind === "message"
        );
      });
      if (dropped === undefined) return maintained;
      droppedLabel = entryById.get(String(dropped.entryId))?.label;
      const plan = decodeContextPlan({
        ...maintained.snapshot.next.plan,
        entries: maintained.snapshot.next.plan.entries.map((entry) =>
          entry === dropped
            ? {
                entryId: entry.entryId,
                state: "omitted",
                tokens: entry.tokens,
                reason: "omitted-to-fit",
              }
            : entry,
        ),
      });
      return {
        ...maintained,
        snapshot: { ...maintained.snapshot, next: { ...maintained.snapshot.next, plan } },
      };
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Replanned away",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    let version = created.thread.version;
    for (let turn = 0; turn < 4; turn += 1) {
      const accepted = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: version,
        prompt: `Turn ${turn}: ${"detail ".repeat(228)}`.trim(),
      });
      if (accepted.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(
        () =>
          service
            .read(created.thread.id)
            .turns.at(-1)
            ?.attempts.some((attempt) => attempt.outcome === "completed") === true,
      );
      await untilThreadSlotReleased(fixture);
      version = service.read(created.thread.id).thread.version;
    }

    expect(droppedLabel).toBeDefined();
    expect(sent.at(-1)?.prompt.startsWith("Turn 3:")).toBe(true);
    expect(sent.at(-1)?.context?.filter((block) => block.text.startsWith(droppedLabel!))).toEqual(
      [],
    );
    // The summary the same plan kept is still sent, so this is the plan being
    // followed rather than the conversation being dropped wholesale.
    expect(sent.at(-1)?.context?.some((block) => block.kind === "conversation-summary")).toBe(true);
  });

  it("still sends a turn whose maintenance request never answers", async () => {
    const probe = probeFixture();
    const sent: Array<SentTurn> = [];
    const fixture = openFixture({
      probe,
      // Maintenance is a child of the turn and the turn awaits it, so a
      // maintenance provider that never answers must not hold the user's send.
      // A wedged provider does not answer its teardown either, and teardown
      // runs in a finalizer the deadline cannot interrupt, so the stop is
      // wedged too: without its own bound it holds the send just as long.
      contextMaintenanceTimeoutMs: 100,
      contextMaintenanceShutdownTimeoutMs: 100,
      driver: {
        ...compactionDriver(sent, { wedgeMaintenanceSend: true, wedgeMaintenanceStop: true }),
        contextFacts: compactionContextFacts(probe),
      } as unknown as ProviderDriver,
    });
    const { service, contextHarness, persistence, capacityScheduler } = fixture;
    const maintenanceReservationIds: string[] = [];
    const submit = capacityScheduler.submit.bind(capacityScheduler);
    vi.spyOn(capacityScheduler, "submit").mockImplementation((request) => {
      if (request.origin === "subagent") {
        maintenanceReservationIds.push(String(request.reservationId));
      }
      return submit(request);
    });
    const terminals = new Map<string, Array<string>>();
    const recordTerminal = capacityScheduler.recordTerminal.bind(capacityScheduler);
    vi.spyOn(capacityScheduler, "recordTerminal").mockImplementation((signal) => {
      const ended = recordTerminal(signal);
      terminals.set(String(signal.reservationId), [
        ...(terminals.get(String(signal.reservationId)) ?? []),
        ended.reservation.state,
      ]);
      return ended;
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Wedged maintenance",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    let version = created.thread.version;
    for (let turn = 0; turn < 2; turn += 1) {
      const accepted = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: version,
        prompt: `Turn ${turn}: ${"detail ".repeat(228)}`.trim(),
      });
      if (accepted.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(
        () =>
          service
            .read(created.thread.id)
            .turns.at(-1)
            ?.attempts.some((attempt) => attempt.outcome === "completed") === true,
      );
      await untilThreadSlotReleased(fixture);
      version = service.read(created.thread.id).thread.version;
    }

    // The second send outgrew the window, so maintenance was attempted — and
    // the send still reached the provider on the deterministic reduction the
    // planner had already made, with nothing journaled as compacted.
    expect(sent.some((request) => request.prompt.startsWith(MAINTENANCE_PROMPT_PREFIX))).toBe(true);
    expect(sent.at(-1)?.prompt.startsWith("Turn 1:")).toBe(true);
    expect(
      countRows(
        persistence.connection,
        "SELECT COUNT(*) AS count FROM event_journal WHERE event_name = 'context.summary-created@1'",
      ),
    ).toBe(0);
    expect(sent.at(-1)?.context?.some((block) => block.kind === "conversation-summary")).toBe(
      false,
    );
    const snapshot = contextHarness.inspect(
      decodeContextSubjectRef({ aggregateType: "thread.text", aggregateId: created.thread.id }),
    );
    expect(
      snapshot.next.plan.entries.some(
        (entry) => entry.state === "omitted" && entry.reason === "omitted-to-fit",
      ),
    ).toBe(true);
    // Every expired maintenance request reached a terminal state rather than
    // staying running until the host restarts. The provider was never confirmed
    // to have stopped, so `ambiguous` — not `reconciled` — is the honest one.
    expect(maintenanceReservationIds.length).toBeGreaterThan(0);
    // The record itself may already be forgotten, since no bucket this
    // provider reports counts ended work, so the end is read where it happened.
    for (const reservationId of maintenanceReservationIds) {
      expect(terminals.get(reservationId)).toEqual(["ambiguous"]);
    }
  });

  it("does not reuse a summary that covers the turns a rewind removed", async () => {
    const probe = probeFixture();
    const sent: Array<SentTurn> = [];
    const fixture = openFixture({
      probe,
      driver: {
        ...compactionDriver(sent),
        contextFacts: compactionContextFacts(probe),
      } as unknown as ProviderDriver,
    });
    const { service, persistence } = fixture;
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Rewound after compaction",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    let version = created.thread.version;
    for (let turn = 0; turn < 4; turn += 1) {
      const accepted = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: version,
        prompt: `Turn ${turn}: ${"detail ".repeat(228)}`.trim(),
      });
      if (accepted.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(
        () =>
          service
            .read(created.thread.id)
            .turns.at(-1)
            ?.attempts.some((attempt) => attempt.outcome === "completed") === true,
      );
      await untilThreadSlotReleased(fixture);
      version = service.read(created.thread.id).thread.version;
    }
    expect(
      countRows(
        persistence.connection,
        "SELECT COUNT(*) AS count FROM event_journal WHERE event_name = 'context.summary-created@1'",
      ),
    ).toBeGreaterThan(0);

    // Rewinding to the second turn removes it and every later one, so a
    // summary that reaches into that material must not come back.
    const rewoundTo = service.read(created.thread.id).turns[1]!;
    const before = sent.length;
    const rewind = await service.execute({
      kind: THREAD_COMMAND.text.rewind,
      threadId: created.thread.id,
      turnId: rewoundTo.id,
      expectedVersion: version,
    });
    if (rewind.kind !== "thread-rewound") throw new Error("Expected thread-rewound result.");
    const revision = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: rewind.thread.version,
      prompt: "Revised second turn",
    });
    if (revision.kind !== "turn-created") throw new Error("Expected turn-created result.");
    await until(
      () =>
        service
          .read(created.thread.id)
          .turns.at(-1)
          ?.attempts.some((attempt) => attempt.outcome === "completed") === true,
    );

    // A summary journaled before the rewind stands for turn 1 and later, so
    // reusing it would put back exactly the conversation the person removed —
    // whether it covers that material wholly or only in part.
    const dispatched = sent
      .slice(before)
      .filter((request) => !request.prompt.startsWith(MAINTENANCE_PROMPT_PREFIX))
      .at(-1);
    expect(dispatched?.prompt).toBe("Revised second turn");
    expect(dispatched?.context?.filter((block) => /Turn [123]/.test(block.text))).toEqual([]);
    // Turn 0 still precedes the revision, so it is sent rather than dropped.
    expect(dispatched?.context?.some((block) => block.text.includes("Turn 0"))).toBe(true);
  });

  it("uses reviewed fallback limits for ready models without context metadata", async () => {
    const probe = probeFixture({
      models: [
        {
          id: "model-a" as never,
          displayName: "Metadata-light Model",
          reasoning: "unavailable",
          inputModalities: ["text"],
          options: [],
          source: "discovered",
          verification: "verified",
        },
      ],
    });
    const { service } = openFixture({ probe });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Metadata-light model",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Use the fallback context limits.",
      }),
    ).resolves.toMatchObject({ kind: "turn-created" });
  });

  it("fails closed before planning when the saved model disappears from a ready provider", async () => {
    const { service, contextHarness } = openFixture({ probe: probeFixture({ models: [] }) });
    const planTurn = vi.spyOn(contextHarness, "planTurn");
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Missing model",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Do not accept this model.",
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(planTurn).not.toHaveBeenCalled();
    expect(service.read(created.thread.id).turns).toHaveLength(0);
  });

  it("continues a conversation on the chosen fallback provider when its own provider drops the model", async () => {
    const fallbackProvider = "84000000-0000-4000-8000-000000000007";
    const { service } = openFixture({
      probe: probeFixture({ models: [] }),
      probeFor: (providerInstanceId) =>
        providerInstanceId === fallbackProvider
          ? probeFixture({ instanceId: decodeProviderInstanceId(fallbackProvider) })
          : undefined,
      settings: {
        ...settings(),
        providerFallback: { providerInstanceId: fallbackProvider, modelId: "model-a" },
      } as FolderlessSettings,
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Fallback route",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Keep this conversation alive.",
      }),
    ).resolves.toMatchObject({ kind: "turn-created" });

    const view = service.read(created.thread.id);
    expect(view.turns[0]?.attempts[0]?.providerInstanceId).toBe(fallbackProvider);
    expect(view.thread.providerInstanceId).toBe(ids.provider);
  });

  it("continues a conversation on the chosen fallback provider when its own driver cannot be built", async () => {
    const fallbackProvider = "84000000-0000-4000-8000-000000000007";
    const { service } = openFixture({
      probeFor: (providerInstanceId) =>
        providerInstanceId === fallbackProvider
          ? probeFixture({ instanceId: decodeProviderInstanceId(fallbackProvider) })
          : undefined,
      refuseDriverFor: (providerInstanceId) =>
        providerInstanceId === ids.provider
          ? new Error("Provider driver configuration is invalid.")
          : undefined,
      settings: {
        ...settings(),
        providerFallback: { providerInstanceId: fallbackProvider, modelId: "model-a" },
      } as FolderlessSettings,
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Unusable configuration",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Keep going on the fallback.",
      }),
    ).resolves.toMatchObject({ kind: "turn-created" });
    expect(service.read(created.thread.id).turns[0]?.attempts[0]?.providerInstanceId).toBe(
      fallbackProvider,
    );
  });

  it("keeps a researching conversation on its own provider when the fallback has no research backend", async () => {
    const fallbackProvider = "84000000-0000-4000-8000-000000000007";
    const { service } = openFixture({
      probe: probeFixture({ models: [] }),
      probeFor: (providerInstanceId) =>
        providerInstanceId === fallbackProvider
          ? probeFixture({
              instanceId: decodeProviderInstanceId(fallbackProvider),
              capabilities: {
                ...probeFixture().capabilities,
                nativeWebResearch: "unsupported",
                appManagedTools: "unsupported",
              },
            })
          : undefined,
      settings: {
        ...settings(),
        providerFallback: { providerInstanceId: fallbackProvider, modelId: "model-a" },
      } as FolderlessSettings,
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Researching thread",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const configured = await service.execute({
      kind: THREAD_COMMAND.text.changeResearch,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      researchEnabled: true,
      researchRouting: "automatic",
    });
    if (configured.kind !== "thread-updated") throw new Error("Expected thread-updated result.");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: configured.thread.version,
        prompt: "Research this.",
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(service.read(created.thread.id).turns).toHaveLength(0);
  });

  it("keeps a conversation on its own provider when the chosen fallback cannot serve the same turn", async () => {
    const fallbackProvider = "84000000-0000-4000-8000-000000000007";
    const { service } = openFixture({
      probe: probeFixture({ models: [] }),
      probeFor: (providerInstanceId) =>
        providerInstanceId === fallbackProvider
          ? probeFixture({
              instanceId: decodeProviderInstanceId(fallbackProvider),
              readiness: "unauthenticated",
            })
          : undefined,
      settings: {
        ...settings(),
        providerFallback: { providerInstanceId: fallbackProvider, modelId: "model-a" },
      } as FolderlessSettings,
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Unusable fallback",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Report the real reason.",
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(service.read(created.thread.id).turns).toHaveLength(0);
  });

  it("does not probe a disabled fallback and reports the original provider's refusal", async () => {
    const fallbackProvider = "84000000-0000-4000-8000-000000000007";
    const constructed: string[] = [];
    const probed: string[] = [];
    const { service } = openFixture({
      probe: probeFixture({ models: [] }),
      probeFor: (providerInstanceId) => {
        probed.push(providerInstanceId);
        return providerInstanceId === fallbackProvider
          ? probeFixture({ instanceId: decodeProviderInstanceId(fallbackProvider) })
          : undefined;
      },
      refuseDriverFor: (providerInstanceId) => {
        constructed.push(providerInstanceId);
        return undefined;
      },
      providerEnabledFor: (providerInstanceId) => providerInstanceId !== fallbackProvider,
      settings: {
        ...settings(),
        providerFallback: { providerInstanceId: fallbackProvider, modelId: "model-a" },
      } as FolderlessSettings,
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Disabled fallback",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Do not spawn the disabled runtime.",
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(constructed).not.toContain(fallbackProvider);
    expect(probed).not.toContain(fallbackProvider);
    expect(service.read(created.thread.id).turns).toHaveLength(0);
  });

  it("offers a harness text thread with research on exactly one web search", async () => {
    const windowId = "84000000-0000-4000-8000-000000000097" as WindowId;
    // The harness's own tool set offers `web-search` to a text thread with
    // research on; the turn must not add a second search beside it.
    const harnessSearch = vi.fn(async () => ({ result: { query: "x", results: [] } }));
    const { service, fakeDriver } = openFixture({
      resolveAppManagedTools: () => ({
        definitions: [WEB_SEARCH_TOOL_DEFINITION],
        execute: harnessSearch,
      }),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Harness research",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    expect(created.thread.researchEnabled).toBe(true);

    await (
      service.execute as never as (
        command: unknown,
        context: { readonly windowId: WindowId },
      ) => Promise<unknown>
    )(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Look it up",
      },
      { windowId },
    );

    const searchTools = (fakeDriver.sentTurns[0]?.tools ?? []).filter(({ name }) =>
      ["web-search", "octant_web_research"].includes(name),
    );
    expect(searchTools).toEqual([WEB_SEARCH_TOOL_DEFINITION]);
  });

  it("offers Zen-only tools to the exact authenticated assistant thread and zero ordinary threads", async () => {
    const windowId = "84000000-0000-4000-8000-000000000099" as WindowId;
    let assistantThreadId: string | undefined;
    const resolveAppManagedTools = vi.fn(
      (input: { readonly windowId: WindowId; readonly thread: ThreadWithoutFolder }) =>
        input.windowId === windowId && String(input.thread.id) === assistantThreadId
          ? {
              definitions: [
                {
                  name: "octant_zen",
                  inputSchema: { type: "object", properties: {}, required: [] },
                },
              ],
              execute: async () => ({ result: { status: "ok" } }),
            }
          : undefined,
    );
    const { service, fakeDriver } = openFixture({ resolveAppManagedTools });
    const ordinary = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Ordinary chat",
    });
    const assistant = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Navigator",
    });
    if (ordinary.kind !== "thread-created" || assistant.kind !== "thread-created") {
      throw new Error("Expected thread-created results.");
    }
    assistantThreadId = String(assistant.thread.id);

    await (
      service.execute as never as (
        command: unknown,
        context: { readonly windowId: WindowId },
      ) => Promise<unknown>
    )(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: ordinary.thread.id,
        expectedVersion: ordinary.thread.version,
        prompt: "ordinary",
      },
      { windowId },
    );
    await (
      service.execute as never as (
        command: unknown,
        context: { readonly windowId: WindowId },
      ) => Promise<unknown>
    )(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: assistant.thread.id,
        expectedVersion: assistant.thread.version,
        prompt: "assistant",
      },
      { windowId },
    );

    expect(fakeDriver.sentTurns[0]?.tools.map((tool) => tool.name)).not.toContain("octant_zen");
    expect(fakeDriver.sentTurns[1]?.tools.map((tool) => tool.name)).toContain("octant_zen");
    expect(resolveAppManagedTools).toHaveBeenCalledTimes(2);
  });

  it("offers the Chat dialogue tool only for explicit mentions and never at coordination depth", async () => {
    const windowId = "84000000-0000-4000-8000-000000000098" as WindowId;
    const targetThreadId = "85000000-0000-4000-8000-000000000001" as never;
    const resolveAppManagedTools = vi.fn(
      (input: {
        readonly windowId: WindowId;
        readonly thread: ThreadWithoutFolder;
        readonly threadMentionIds?: ReadonlyArray<unknown>;
        readonly coordinationDepth?: number;
      }) =>
        input.coordinationDepth !== undefined || input.threadMentionIds?.length !== 1
          ? undefined
          : {
              definitions: [
                {
                  name: "octant_ask_thread",
                  inputSchema: { type: "object", properties: {}, required: [] },
                },
              ],
              execute: async () => ({ result: { status: "completed" } }),
            },
    );
    const { service, fakeDriver } = openFixture({ resolveAppManagedTools });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Coordinator",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    await (
      service.execute as never as (
        command: unknown,
        context: { readonly windowId: WindowId; readonly coordinationDepth?: number },
      ) => Promise<unknown>
    )(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "Ask the mentioned thread to investigate this.",
        threadMentionIds: [targetThreadId],
      },
      { windowId },
    );

    expect(fakeDriver.sentTurns[0]?.tools.map((tool) => tool.name)).toContain("octant_ask_thread");
    expect(resolveAppManagedTools).toHaveBeenCalledWith(
      expect.objectContaining({ threadMentionIds: [targetThreadId] }),
    );
  });

  it("reconciles a repeated Chat submission instead of creating a duplicate turn", async () => {
    const { service, fakeDriver } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Retry-safe Chat",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const command = {
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      submissionId: "86000000-0000-4000-8000-000000000001" as never,
      prompt: "Do not create this twice.",
    };

    const first = await service.execute(command);
    const second = await service.execute(command);

    if (first.kind !== "turn-created" || second.kind !== "turn-created") {
      throw new Error("Expected both submissions to resolve to the created turn.");
    }
    expect(second.turn.id).toBe(first.turn.id);
    expect(fakeDriver.sentTurns).toHaveLength(1);
  });

  it("answers a repeated submission with its turn while the thread's session is paused", async () => {
    let paused = false;
    const { service, fakeDriver } = openFixture({
      nativeHarness: {
        contextFor: () => [],
        admitTurn: () =>
          paused
            ? { kind: "paused", status: "paused-by-user", detail: "Paused by you." }
            : { kind: "admitted" },
        turnStarted: () => undefined,
        turnCompleted: async () => undefined,
      },
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Paused after a message",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const threadId = created.thread.id;
    const command = {
      kind: THREAD_COMMAND.text.sendTurn,
      threadId,
      expectedVersion: created.thread.version,
      submissionId: "86000000-0000-4000-8000-000000000003" as never,
      prompt: "Sent before the pause.",
    };
    const first = await service.execute(command);
    if (first.kind !== "turn-created") throw new Error("Expected turn-created result.");
    await until(() => service.read(threadId).turns[0]?.attempts[0]?.outcome === "completed");

    paused = true;
    await expect(service.execute(command)).resolves.toMatchObject({
      kind: "turn-created",
      turn: { id: first.turn.id },
    });
    // So a refusal that names the pause always means that nothing was sent.
    await expect(
      service.execute({
        ...command,
        expectedVersion: service.read(threadId).thread.version,
        submissionId: "86000000-0000-4000-8000-000000000004" as never,
        prompt: "Sent after the pause.",
      }),
    ).rejects.toMatchObject({
      failure: { category: "waiting", message: expect.stringContaining("This thread is paused") },
    });
    expect(service.read(threadId).turns).toHaveLength(1);
    expect(fakeDriver.sentTurns).toHaveLength(1);
  });

  it("does not create a second turn for a submission whose only attempt failed", async () => {
    // Reconciliation used to only look at turns with a queued/streaming/
    // waiting/completed attempt, so a turn whose lone attempt already
    // failed was invisible to the lookup. A retried `send-chat-turn` with
    // the same submissionId then fell through to turn creation and minted
    // a second turn sharing that submission's identity.
    const queue = Effect.runSync(Queue.unbounded<never>());
    const driver = {
      acquire: () =>
        Effect.succeed({
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.succeed({ sessionId: input.sessionId }),
          send: (input: { readonly sessionId: string }) =>
            Queue.offer(queue, {
              kind: "failed",
              sessionId: input.sessionId,
              failure: { category: "provider-failed", message: "fixture failure" },
            } as never),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        }),
    } as unknown as ProviderDriver;
    const { service } = openFixture({ driver });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Retry after failure",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const command = {
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      submissionId: "86000000-0000-4000-8000-000000000002" as never,
      prompt: "Do not duplicate this failed submission.",
    };

    const first = await service.execute(command);
    if (first.kind !== "turn-created") throw new Error("Expected turn-created result.");
    expect(service.read(created.thread.id).turns[0]?.attempts[0]?.outcome).toBe("failed");

    const second = await service.execute(command);

    if (second.kind !== "turn-created") throw new Error("Expected turn-created result.");
    expect(second.turn.id).toBe(first.turn.id);
    expect(service.read(created.thread.id).turns).toHaveLength(1);
  });

  describe("multi-model pool routing", () => {
    // The fixture's single synthetic driver/probe is stamped for one
    // provider instance (`ids.provider`), so candidates here vary by model
    // id rather than provider instance id — a second candidate on the SAME
    // provider instance with a distinct model, which the dual-model probe
    // below advertises as available. This keeps the fixture's context/model
    // limit plumbing (which requires a single consistent provider instance
    // id per turn) satisfied while still exercising real requested/fallback
    // routing between two distinct pool candidates.
    const fallbackModelId = "model-b";

    function dualModelProbe(): ProviderProbeResult {
      return probeFixture({
        models: [
          {
            id: "model-a",
            displayName: "Model A",
            contextLimit: 8_000,
            reasoning: "supported",
            inputModalities: ["text", "document"],
            // Only the requested candidate declares an option, so a turn that
            // falls back must not carry this model's settings with it.
            options: [
              {
                id: "effort",
                displayName: "Effort",
                kind: "selection" as const,
                values: ["low", "high"] as [string, ...string[]],
              },
            ],
            source: "discovered",
            verification: "verified",
          },
          {
            id: fallbackModelId,
            displayName: "Model B",
            contextLimit: 8_000,
            reasoning: "supported",
            inputModalities: ["text", "document"],
            options: [],
            source: "discovered",
            verification: "verified",
          },
        ],
      } as unknown as Partial<ProviderProbeResult>);
    }

    function poolCandidate(
      modelId = "model-a",
      providerInstanceId: string = ids.provider,
    ): MultiModelPoolCandidate {
      return {
        hostId: "local" as HostId,
        providerInstanceId,
        modelId,
      } as MultiModelPoolCandidate;
    }

    function poolFacts(
      target: MultiModelPoolCandidate,
      overrides: Partial<MultiModelCandidateRuntimeFacts> = {},
    ): MultiModelCandidateRuntimeFacts {
      return {
        candidate: target,
        routingVendorId: "openai" as MultiModelRoutingVendorId,
        configured: true,
        readiness: "ready",
        modelAvailable: true,
        compatibleModes: ["chat"],
        projectAllowed: true,
        profileAllowed: true,
        supportedCapabilities: [],
        authorityAllowed: true,
        ...overrides,
      };
    }

    function pool(overrides: Partial<MultiModelPool> = {}): MultiModelPool {
      return {
        candidates: [poolCandidate("model-a"), poolCandidate(fallbackModelId)],
        mixedVendorEnabled: true,
        fallbackAllowed: true,
        higherCostFallbackAllowed: false,
        ...overrides,
      } as MultiModelPool;
    }

    async function threadWithPool(
      gatherMultiModelRuntimeFacts: (input: {
        readonly pool: MultiModelPool;
        readonly mode: import("@octant/contracts/thread-route").ThreadRoute;
        readonly activeHostId: HostId;
      }) => Promise<ReadonlyArray<MultiModelCandidateRuntimeFacts>>,
      poolOverride: Partial<MultiModelPool> = {},
      fixtureOverrides: Parameters<typeof openFixture>[0] = {},
    ) {
      const fixture = openFixture({
        probe: dualModelProbe(),
        ...fixtureOverrides,
        gatherMultiModelRuntimeFacts,
      });
      const created = await fixture.service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Pooled thread",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const updated = await fixture.service.execute({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        pool: pool(poolOverride),
      });
      if (updated.kind !== "thread-updated") throw new Error("Expected thread-updated result.");
      return { ...fixture, thread: updated.thread };
    }

    it("routes an unattended turn to an eligible pool candidate instead of failing on an excluded Google Antigravity personal sign-in entry", async () => {
      const antigravity = "84000000-0000-4000-8000-000000000031";
      let antigravityOn = false;
      const antigravityCandidate = {
        hostId: "local" as HostId,
        providerInstanceId: antigravity,
        modelId: "model-a",
      } as MultiModelPoolCandidate;
      const { service, thread } = await threadWithPool(
        async ({ pool: p }) =>
          p.candidates.map((candidate) =>
            String(candidate.providerInstanceId) === antigravity
              ? poolFacts(candidate, { readiness: "unavailable", authorityAllowed: false })
              : poolFacts(candidate),
          ),
        { candidates: [poolCandidate("model-a"), antigravityCandidate] },
        {
          driverKindFor: (id) => (id === antigravity ? "antigravity" : "openai-compatible"),
          providerEnabledFor: (id) => id !== antigravity || antigravityOn,
        },
      );
      const send = (prompt: string, context?: Parameters<typeof service.execute>[1]) =>
        service.execute(
          {
            kind: THREAD_COMMAND.text.sendTurn,
            threadId: thread.id,
            expectedVersion: service.read(thread.id).thread.version,
            prompt,
          },
          context,
        );
      // Routing skips disabled providers and providers that refuse automatic
      // cross-model routing, so an unattended turn (or Chat-to-Chat dialogue)
      // routes to the eligible OpenAI candidate whether Antigravity is off or on.
      await expect(send("While it is off")).resolves.toMatchObject({ kind: "turn-created" });
      await until(() => service.read(thread.id).turns[0]?.attempts[0]?.outcome === "completed");

      antigravityOn = true;
      await expect(send("Once it is on", { coordinationDepth: 1 })).resolves.toMatchObject({
        kind: "turn-created",
      });
      await until(() => service.read(thread.id).turns[1]?.attempts[0]?.outcome === "completed");
      expect(service.read(thread.id).turns[1]?.attempts[0]?.providerInstanceId).toBe(ids.provider);
    });

    it("includes Google Antigravity on personal sign-in in automatic multi-model pool routing", async () => {
      const antigravity = "84000000-0000-4000-8000-000000000032";
      const window = decodeWindowId("84000000-0000-4000-8000-000000000019");
      let antigravityProbes = 0;
      const antigravityCandidate = {
        hostId: "local" as HostId,
        providerInstanceId: antigravity,
        modelId: "model-a",
      } as MultiModelPoolCandidate;
      const { service } = openFixture({
        probe: dualModelProbe(),
        driverKindFor: (id) => (id === antigravity ? "antigravity" : "openai-compatible"),
        probeFor: (id) => {
          if (id !== antigravity) return undefined;
          antigravityProbes += 1;
          return probeFixture({ instanceId: decodeProviderInstanceId(antigravity) });
        },
      });
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Pooled thread with Antigravity",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const updated = await service.execute({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        pool: pool({
          candidates: [antigravityCandidate, poolCandidate("model-a")],
          higherCostFallbackAllowed: true,
        }),
      });
      if (updated.kind !== "thread-updated") throw new Error("Expected thread-updated result.");
      const thread = updated.thread;
      const sent = await service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: thread.id,
          expectedVersion: service.read(thread.id).thread.version,
          prompt: "Route me",
        },
        { windowId: window },
      );
      if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(() => service.read(thread.id).turns[0]?.attempts[0]?.outcome === "completed");
      expect(antigravityProbes).toBeGreaterThan(0);
      expect(String(service.read(thread.id).turns[0]?.attempts[0]?.providerInstanceId)).toBe(
        antigravity,
      );
    });

    it("persists exactly one selected route decision for the requested candidate before provider execution starts", async () => {
      const { service, thread } = await threadWithPool(async ({ pool: p }) =>
        p.candidates.map((candidate) => poolFacts(candidate)),
      );
      const sent = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: thread.id,
        expectedVersion: thread.version,
        prompt: "Hello pool",
      });
      if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(() => service.read(thread.id).turns[0]?.attempts[0]?.outcome === "completed");

      const view = service.read(thread.id);
      expect(view.turns[0]?.attempts[0]?.providerInstanceId).toBe(ids.provider);
      expect(view.routeDecisions).toHaveLength(1);
      expect(String(view.routeDecisions?.[0]?.turnId)).toBe(String(sent.turn.id));
      expect(view.routeDecisions?.[0]?.decision.kind).toBe("selected");
      if (view.routeDecisions?.[0]?.decision.kind === "selected") {
        expect(view.routeDecisions[0].decision.selectionKind).toBe("requested");
      }
    });

    it("selects only an explicitly permitted fallback when the requested candidate is unavailable, and execution runs on that fallback", async () => {
      const { service, thread, fakeDriver } = await threadWithPool(async ({ pool: p }) =>
        p.candidates.map((candidate, index) =>
          poolFacts(
            candidate,
            index === 0 ? { readiness: "unavailable", costRank: 1 } : { costRank: 1 },
          ),
        ),
      );
      // Settings chosen for the requested model. The fallback model declares
      // no such option, so it must run on provider defaults instead.
      const withEffort = await service.execute({
        kind: THREAD_COMMAND.text.changeProvider,
        threadId: thread.id,
        expectedVersion: thread.version,
        providerInstanceId: ids.provider,
        modelId: "model-a",
        modelOptionValues: { effort: "high" },
      });
      if (withEffort.kind !== "thread-updated") throw new Error("Expected thread-updated result.");
      const sent = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: thread.id,
        expectedVersion: withEffort.thread.version,
        prompt: "Hello fallback",
      });
      if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(() => service.read(thread.id).turns[0]?.attempts[0]?.outcome === "completed");

      const view = service.read(thread.id);
      expect(view.turns[0]?.attempts[0]?.modelId).toBe(fallbackModelId);
      expect(view.routeDecisions?.[0]?.decision.kind).toBe("selected");
      if (view.routeDecisions?.[0]?.decision.kind === "selected") {
        expect(view.routeDecisions[0].decision.selectionKind).toBe("fallback");
        expect(view.routeDecisions[0].decision.selectedCandidate.modelId).toBe(fallbackModelId);
      }
      expect(fakeDriver.sentTurns).toHaveLength(1);
      expect(fakeDriver.startInputs[0]).toMatchObject({ modelId: fallbackModelId });
      expect(fakeDriver.startInputs[0]).not.toHaveProperty("modelOptionValues");
    });

    it("rejects the command with a durable, actionable Waiting decision and never starts provider execution when no candidate is eligible", async () => {
      const { service, thread, fakeDriver } = await threadWithPool(async ({ pool: p }) =>
        p.candidates.map((candidate) => poolFacts(candidate, { readiness: "unavailable" })),
      );

      await expect(
        service.execute({
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: thread.id,
          expectedVersion: thread.version,
          prompt: "Hello waiting",
        }),
      ).rejects.toMatchObject({ failure: { category: "waiting" } });

      const view = service.read(thread.id);
      expect(view.turns).toHaveLength(0);
      expect(view.routeDecisions).toHaveLength(1);
      expect(view.routeDecisions?.[0]?.decision.kind).toBe("waiting");
      if (view.routeDecisions?.[0]?.decision.kind === "waiting") {
        expect(view.routeDecisions[0].decision.reason).toBe("no-eligible-candidate");
        expect(view.routeDecisions[0].decision.message.length).toBeGreaterThan(0);
      }
      expect(fakeDriver.acquireInputs).toHaveLength(0);
      expect(fakeDriver.sentTurns).toHaveLength(0);
    });

    it("keeps an already-accepted route unchanged across retry; retry never re-evaluates the pool", async () => {
      let resolveCalls = 0;
      const { service, thread } = await threadWithPool(
        async ({ pool: p }) => {
          resolveCalls += 1;
          return p.candidates.map((candidate, index) =>
            poolFacts(
              candidate,
              index === 0 ? { readiness: "unavailable", costRank: 1 } : { costRank: 1 },
            ),
          );
        },
        {},
        { turnOutcome: "interrupted" },
      );
      const sent = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: thread.id,
        expectedVersion: thread.version,
        prompt: "Hello retry",
      });
      if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(() => service.read(thread.id).turns[0]?.attempts[0]?.outcome === "interrupted");
      expect(resolveCalls).toBe(1);

      const afterSend = service.read(thread.id);
      const turn = afterSend.turns[0]!;
      const attempt = turn.attempts[0]!;
      expect(attempt.modelId).toBe(fallbackModelId);

      const retried = await service.execute({
        kind: THREAD_COMMAND.text.retryTurn,
        threadId: thread.id,
        turnId: turn.id,
        attemptId: attempt.id,
        expectedVersion: afterSend.thread.version,
      });
      if (retried.kind !== "attempt-updated") throw new Error("Expected attempt-updated result.");
      await until(() => service.read(thread.id).turns[0]?.attempts[1]?.outcome === "interrupted");

      expect(resolveCalls).toBe(1);
      expect(retried.attempt.modelId).toBe(fallbackModelId);
      expect(service.read(thread.id).routeDecisions).toHaveLength(1);
    });

    it("applies a pool change only to the next turn, leaving an already-created turn's route unaffected", async () => {
      const { service, thread } = await threadWithPool(async ({ pool: p }) =>
        p.candidates.map((candidate) => poolFacts(candidate)),
      );

      const firstSend = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: thread.id,
        expectedVersion: thread.version,
        prompt: "Turn one",
      });
      if (firstSend.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(() => service.read(thread.id).turns[0]?.attempts[0]?.outcome === "completed");
      const afterFirst = service.read(thread.id);
      expect(afterFirst.routeDecisions).toHaveLength(1);

      const changedPool = await service.execute({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId: thread.id,
        expectedVersion: afterFirst.thread.version,
        pool: pool({
          candidates: [poolCandidate(fallbackModelId), poolCandidate("model-a")],
        }),
      });
      if (changedPool.kind !== "thread-updated") throw new Error("Expected thread-updated result.");

      const secondSend = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: thread.id,
        expectedVersion: changedPool.thread.version,
        prompt: "Turn two",
      });
      if (secondSend.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(() => service.read(thread.id).turns[1]?.attempts[0]?.outcome === "completed");

      const afterSecond = service.read(thread.id);
      expect(afterSecond.routeDecisions).toHaveLength(2);
      // The first turn's persisted route decision and executed attempt are untouched.
      expect(afterSecond.turns[0]?.attempts[0]?.modelId).toBe("model-a");
      // The second turn resolves against the NEW pool's first (requested) candidate.
      expect(afterSecond.turns[1]?.attempts[0]?.modelId).toBe(fallbackModelId);
    });

    it("publishes chat.turn-route-decided as a thread-scoped event visible via subscribe/replay", async () => {
      const { service, thread } = await threadWithPool(async ({ pool: p }) =>
        p.candidates.map((candidate) => poolFacts(candidate)),
      );
      const sent = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: thread.id,
        expectedVersion: thread.version,
        prompt: "Hello subscribe",
      });
      if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(() => service.read(thread.id).turns[0]?.attempts[0]?.outcome === "completed");

      const frames = [];
      for await (const frame of service.subscribe(thread.id, 0)) frames.push(frame);
      const decided = frames.filter((frame) => frame.event.kind === "turn-route-decided");
      expect(decided).toHaveLength(1);
      expect(decided[0]?.event).toMatchObject({
        kind: "turn-route-decided",
        decision: { threadId: thread.id, decision: { kind: "selected" } },
      });
    });

    it("uses the default production runtime-fact gatherer, deriving authority from the candidate provider instance so a disabled instance fails closed to Waiting", async () => {
      const { service } = openFixture({ providerEnabled: false });
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Authority",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const updated = await service.execute({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        pool: pool(),
      });
      if (updated.kind !== "thread-updated") throw new Error("Expected thread-updated result.");

      await expect(
        service.execute({
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: updated.thread.id,
          expectedVersion: updated.thread.version,
          prompt: "Hello disabled",
        }),
      ).rejects.toMatchObject({ failure: { category: "waiting" } });

      const view = service.read(updated.thread.id);
      expect(view.routeDecisions?.[0]?.decision.kind).toBe("waiting");
      if (view.routeDecisions?.[0]?.decision.kind === "waiting") {
        expect(
          view.routeDecisions[0].decision.eligibility.every((entry) =>
            entry.reasons.includes("authority-incompatible"),
          ),
        ).toBe(true);
      }
    });

    it("says Octant Harness is off when that leaves the pool without a model, and keeps its receipt", async () => {
      const { service, thread } = await threadWithPool(
        async ({ pool: p }) =>
          p.candidates.map((candidate) => poolFacts(candidate, { authorityAllowed: false })),
        {},
        { octantHarness: { current: false } },
      );

      await expect(
        service.execute({
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: thread.id,
          expectedVersion: thread.version,
          prompt: "Hello pool",
        }),
      ).rejects.toMatchObject({
        failure: { category: "waiting", message: OCTANT_HARNESS_OFF_POOL_MESSAGE },
      });

      const view = service.read(thread.id);
      expect(view.turns).toHaveLength(0);
      expect(view.routeDecisions?.[0]?.decision.kind).toBe("waiting");
    });

    it("goes by the pool while Octant Harness is off, whichever account the conversation shows", async () => {
      const endpoint = "84000000-0000-4000-8000-000000000033";
      const octantHarness = { current: false };
      const { service } = openFixture({
        octantHarness,
        driverKindFor: (id) => (id === endpoint ? "openai-compatible" : "codex"),
        probeFor: (id) =>
          id === endpoint
            ? probeFixture({ instanceId: decodeProviderInstanceId(endpoint) })
            : undefined,
      });
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Every model on an endpoint",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const threadId = created.thread.id;
      await service.execute({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId,
        expectedVersion: created.thread.version,
        pool: pool({
          candidates: [
            poolCandidate("model-a", endpoint),
            poolCandidate(fallbackModelId, endpoint),
          ],
        }),
      });
      const send = () =>
        service.execute({
          kind: THREAD_COMMAND.text.sendTurn,
          threadId,
          expectedVersion: service.read(threadId).thread.version,
          prompt: "Hello pool",
        });

      await expect(send()).rejects.toMatchObject({
        failure: { category: "waiting", message: OCTANT_HARNESS_OFF_POOL_MESSAGE },
      });
      expect(service.read(threadId).turns).toHaveLength(0);

      octantHarness.current = true;
      await expect(send()).resolves.toMatchObject({ kind: "turn-created" });
      await until(() => service.read(threadId).turns[0]?.attempts[0]?.outcome === "completed");
      expect(service.read(threadId).turns[0]?.attempts[0]?.providerInstanceId).toBe(endpoint);
    });

    it("says once in the conversation that a turn the host keeps offering waits for a model", async () => {
      const octantHarness = { current: false };
      // The conversation orders its receipts by their time.
      let tick = Date.parse(now);
      const { service, thread } = await threadWithPool(
        async ({ pool: p }) =>
          p.candidates.map((candidate) =>
            poolFacts(candidate, { authorityAllowed: octantHarness.current }),
          ),
        {},
        { octantHarness, clock: () => new Date((tick += 1000)).toISOString() },
      );
      const send = (context?: Parameters<typeof service.execute>[1]) =>
        service.execute(
          {
            kind: THREAD_COMMAND.text.sendTurn,
            threadId: thread.id,
            expectedVersion: service.read(thread.id).thread.version,
            prompt: "Hello pool",
          },
          context,
        );
      const receipts = () =>
        (service.read(thread.id).routeDecisions ?? []).map(({ decision }) => decision.kind);
      const waits = {
        failure: { category: "waiting", message: OCTANT_HARNESS_OFF_POOL_MESSAGE },
      };

      await expect(send({ hostRun: true })).rejects.toMatchObject(waits);
      await expect(send({ hostRun: true })).rejects.toMatchObject(waits);
      expect(receipts()).toEqual(["waiting"]);
      // A person's own message keeps its receipt each time.
      await expect(send()).rejects.toMatchObject(waits);
      expect(receipts()).toEqual(["waiting", "waiting"]);

      octantHarness.current = true;
      await expect(send({ hostRun: true })).resolves.toMatchObject({ kind: "turn-created" });
      await until(() => service.read(thread.id).turns[0]?.attempts[0]?.outcome === "completed");

      // The pool has answered since, so a later turn that waits says so once more.
      octantHarness.current = false;
      await expect(send({ hostRun: true })).rejects.toMatchObject(waits);
      await expect(send({ hostRun: true })).rejects.toMatchObject(waits);
      expect(receipts()).toEqual(["waiting", "waiting", "selected", "waiting"]);
    });

    it("leaves Octant Harness out of it where the pool waits for something else", async () => {
      // The harness keeps back the account the conversation shows, and none of the pool's.
      const turnedOff = "84000000-0000-4000-8000-000000000034";
      const { service, thread } = await threadWithPool(
        async ({ pool: p }) =>
          p.candidates.map((candidate) => poolFacts(candidate, { authorityAllowed: false })),
        {
          candidates: [
            poolCandidate("model-a", turnedOff),
            poolCandidate(fallbackModelId, turnedOff),
          ],
        },
        {
          octantHarness: { current: false },
          driverKindFor: (id) => (id === turnedOff ? "codex" : "openai-compatible"),
          providerEnabledFor: (id) => id !== turnedOff,
        },
      );

      await expect(
        service.execute({
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: thread.id,
          expectedVersion: thread.version,
          prompt: "Hello pool",
        }),
      ).rejects.toMatchObject({
        failure: {
          category: "waiting",
          message: expect.stringContaining("No selected model is currently eligible"),
        },
      });
    });

    it("fails closed to an eligible fallback when a pooled model was removed or renamed from the probed catalog", async () => {
      const { service, fakeDriver } = openFixture();
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Removed model",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const updated = await service.execute({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        pool: pool({
          candidates: [poolCandidate("model-removed"), poolCandidate("model-a")],
          higherCostFallbackAllowed: true,
        }),
      });
      if (updated.kind !== "thread-updated") throw new Error("Expected thread-updated result.");

      const sent = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: updated.thread.id,
        expectedVersion: updated.thread.version,
        prompt: "Hello removed model",
      });
      if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(
        () => service.read(updated.thread.id).turns[0]?.attempts[0]?.outcome === "completed",
      );

      const view = service.read(updated.thread.id);
      expect(view.turns[0]?.attempts[0]?.modelId).toBe("model-a");
      expect(view.routeDecisions?.[0]?.decision.kind).toBe("selected");
      if (view.routeDecisions?.[0]?.decision.kind === "selected") {
        expect(view.routeDecisions[0].decision.selectionKind).toBe("fallback");
        expect(view.routeDecisions[0].decision.selectedCandidate.modelId).toBe("model-a");
        const removed = view.routeDecisions[0].decision.eligibility.find(
          (entry) => entry.candidate.modelId === "model-removed",
        );
        expect(removed?.eligible).toBe(false);
        expect(removed?.reasons).toContain("model-unavailable");
      }
      expect(fakeDriver.sentTurns).toHaveLength(1);
    });

    it("never commits a selected route receipt when turn preparation fails, so no immutable receipt references an unaccepted turn", async () => {
      const { service, thread } = await threadWithPool(async ({ pool: p }) =>
        p.candidates.map((candidate) => poolFacts(candidate)),
      );

      await expect(
        service.execute({
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: thread.id,
          expectedVersion: thread.version,
          prompt: "Hello phantom receipt",
          attachmentIds: [decodeFolderlessAttachmentId("85000000-0000-4000-8000-000000000099")],
        }),
      ).rejects.toMatchObject({ failure: { category: "invalid" } });

      const view = service.read(thread.id);
      expect(view.turns).toHaveLength(0);
      expect(view.routeDecisions).toBeUndefined();
    });

    it("skips the provider probe entirely for a disabled provider instance, so no driver construction, credential access, or network work precedes the ineligible receipt", async () => {
      const probeCalls: string[] = [];
      const { service } = openFixture({
        providerEnabled: false,
        driver: {
          probe: () => {
            probeCalls.push("probe");
            throw new Error("probe must not run for a disabled provider instance");
          },
        } as unknown as ProviderDriver,
      });
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Disabled probe",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const updated = await service.execute({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        pool: pool(),
      });
      if (updated.kind !== "thread-updated") throw new Error("Expected thread-updated result.");

      await expect(
        service.execute({
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: updated.thread.id,
          expectedVersion: updated.thread.version,
          prompt: "Hello disabled probe",
        }),
      ).rejects.toMatchObject({ failure: { category: "waiting" } });

      expect(probeCalls).toHaveLength(0);
      const view = service.read(updated.thread.id);
      expect(view.routeDecisions?.[0]?.decision.kind).toBe("waiting");
      if (view.routeDecisions?.[0]?.decision.kind === "waiting") {
        expect(
          view.routeDecisions[0].decision.eligibility.every((entry) =>
            entry.reasons.includes("authority-incompatible"),
          ),
        ).toBe(true);
      }
    });

    it("allows narrowing but rejects widening beyond the Settings-defined agent-eligible defaults", async () => {
      const { service } = openFixture({
        probe: dualModelProbe(),
        agentEligibleDefaults: [
          { providerInstanceId: ids.provider, modelId: "model-a" },
          { providerInstanceId: ids.provider, modelId: fallbackModelId },
          { providerInstanceId: ids.provider, modelId: "model-c" },
        ],
      });
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Narrow-only pool",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

      // Narrowing the Settings-defined default pool succeeds.
      const narrowed = await service.execute({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        pool: pool(),
      });
      if (narrowed.kind !== "thread-updated") throw new Error("Expected thread-updated result.");
      expect(narrowed.thread.multiModelPool?.candidates).toHaveLength(2);

      // Widening beyond the defaults is rejected and nothing is persisted.
      await expect(
        service.execute({
          kind: THREAD_COMMAND.text.selectMultiModelPool,
          threadId: created.thread.id,
          expectedVersion: narrowed.thread.version,
          pool: pool({
            candidates: [poolCandidate("model-a"), poolCandidate("model-not-eligible")],
          }),
        }),
      ).rejects.toMatchObject({ failure: { category: "invalid" } });
      const view = service.read(created.thread.id);
      expect(view.thread.multiModelPool?.candidates.map((candidate) => candidate.modelId)).toEqual([
        "model-a",
        fallbackModelId,
      ]);

      // Clearing back to the single-model flow is always allowed.
      const restored = await service.execute({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId: created.thread.id,
        expectedVersion: narrowed.thread.version,
        pool: undefined,
      });
      if (restored.kind !== "thread-updated") throw new Error("Expected thread-updated result.");
      expect(restored.thread.multiModelPool).toBeUndefined();
    });

    it("falls back cleanly to a ready equal- or lower-cost known model using the production probe without requiring higher-cost opt-in", async () => {
      const backupProvider = "84000000-0000-4000-8000-000000000041";
      const pricedModel = (id: string, displayName: string) => ({
        id,
        displayName,
        contextLimit: 8_000,
        reasoning: "supported" as const,
        inputModalities: ["text", "document"] as const,
        options: [],
        source: "discovered" as const,
        verification: "verified" as const,
      });
      const { service, fakeDriver } = openFixture({
        probeFor: (id) => {
          if (id === ids.provider) {
            return probeFixture({
              instanceId: decodeProviderInstanceId(ids.provider),
              readiness: "unavailable",
              models: [pricedModel("gpt-5.4", "GPT-5.4")],
            } as unknown as Partial<ProviderProbeResult>);
          }
          if (id === backupProvider) {
            return probeFixture({
              instanceId: decodeProviderInstanceId(backupProvider),
              readiness: "ready",
              models: [pricedModel("gpt-5.4-mini", "GPT-5.4 Mini")],
            } as unknown as Partial<ProviderProbeResult>);
          }
          return undefined;
        },
      });
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Priced fallback",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const updated = await service.execute({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        pool: pool({
          candidates: [
            poolCandidate("gpt-5.4"),
            {
              hostId: "local" as HostId,
              providerInstanceId: backupProvider,
              modelId: "gpt-5.4-mini",
            } as MultiModelPoolCandidate,
          ],
          higherCostFallbackAllowed: false,
        }),
      });
      if (updated.kind !== "thread-updated") throw new Error("Expected thread-updated result.");

      const sent = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: updated.thread.id,
        expectedVersion: updated.thread.version,
        prompt: "Fall back to mini",
      });
      if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(
        () => service.read(updated.thread.id).turns[0]?.attempts[0]?.outcome === "completed",
      );

      const view = service.read(updated.thread.id);
      expect(String(view.turns[0]?.attempts[0]?.providerInstanceId)).toBe(backupProvider);
      expect(view.turns[0]?.attempts[0]?.modelId).toBe("gpt-5.4-mini");
      const receipt = view.routeDecisions?.[0]?.decision;
      expect(receipt?.kind).toBe("selected");
      if (receipt?.kind === "selected") {
        expect(receipt.selectionKind).toBe("fallback");
        expect(receipt.selectedCandidate.modelId).toBe("gpt-5.4-mini");
        expect(receipt.eligibility[0]?.costRank).toBeGreaterThan(
          receipt.eligibility[1]?.costRank ?? Number.POSITIVE_INFINITY,
        );
      }
      expect(fakeDriver.sentTurns).toHaveLength(1);
    });

    it("blocks pricier or unpriced fallback on the production probe while higher-cost fallback is off, and succeeds once opted in", async () => {
      const pricierProvider = "84000000-0000-4000-8000-000000000042";
      const customProvider = "84000000-0000-4000-8000-000000000043";
      const modelEntry = (id: string, displayName: string) => ({
        id,
        displayName,
        contextLimit: 8_000,
        reasoning: "supported" as const,
        inputModalities: ["text", "document"] as const,
        options: [],
        source: "discovered" as const,
        verification: "verified" as const,
      });
      const { service, fakeDriver } = openFixture({
        driverKindFor: (id) => (id === customProvider ? "ollama" : "openai-compatible"),
        probeFor: (id) => {
          if (id === ids.provider) {
            return probeFixture({
              instanceId: decodeProviderInstanceId(ids.provider),
              readiness: "unavailable",
              models: [modelEntry("gpt-5.4-mini", "GPT-5.4 Mini")],
            } as unknown as Partial<ProviderProbeResult>);
          }
          if (id === pricierProvider) {
            return probeFixture({
              instanceId: decodeProviderInstanceId(pricierProvider),
              readiness: "ready",
              models: [modelEntry("gpt-5.4", "GPT-5.4")],
            } as unknown as Partial<ProviderProbeResult>);
          }
          if (id === customProvider) {
            return probeFixture({
              instanceId: decodeProviderInstanceId(customProvider),
              readiness: "ready",
              models: [modelEntry("gpt-5.4-nano", "Local Alias")],
            } as unknown as Partial<ProviderProbeResult>);
          }
          return undefined;
        },
      });
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Guarded fallback",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const pricierCandidate = {
        hostId: "local" as HostId,
        providerInstanceId: pricierProvider,
        modelId: "gpt-5.4",
      } as MultiModelPoolCandidate;
      const ollamaCandidate = {
        hostId: "local" as HostId,
        providerInstanceId: customProvider,
        modelId: "gpt-5.4-nano",
      } as MultiModelPoolCandidate;

      const blockedPool = await service.execute({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        pool: pool({
          candidates: [poolCandidate("gpt-5.4-mini"), pricierCandidate, ollamaCandidate],
          higherCostFallbackAllowed: false,
        }),
      });
      if (blockedPool.kind !== "thread-updated") throw new Error("Expected thread-updated result.");

      await expect(
        service.execute({
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: blockedPool.thread.id,
          expectedVersion: blockedPool.thread.version,
          prompt: "Should wait without opt-in",
        }),
      ).rejects.toMatchObject({ failure: { category: "waiting" } });

      const afterBlocked = service.read(blockedPool.thread.id);
      const blockedDecision = afterBlocked.routeDecisions?.[0]?.decision;
      expect(blockedDecision?.kind).toBe("waiting");
      if (blockedDecision?.kind === "waiting") {
        expect(blockedDecision.eligibility[1]?.reasons).toContain("cost-increase-not-permitted");
        // Ollama models never inherit cloud API pricing even if a local alias matches a cloud name.
        expect(blockedDecision.eligibility[2]?.costRank).toBeUndefined();
        expect(blockedDecision.eligibility[2]?.reasons).toContain("cost-not-comparable");
      }
      expect(fakeDriver.sentTurns).toHaveLength(0);

      // Once the user opts into higher-cost fallback, the ready backup serves the turn.
      const optedInPool = await service.execute({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId: blockedPool.thread.id,
        expectedVersion: afterBlocked.thread.version,
        pool: pool({
          candidates: [poolCandidate("gpt-5.4-mini"), pricierCandidate, ollamaCandidate],
          higherCostFallbackAllowed: true,
        }),
      });
      if (optedInPool.kind !== "thread-updated") throw new Error("Expected thread-updated result.");

      const sent = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: optedInPool.thread.id,
        expectedVersion: optedInPool.thread.version,
        prompt: "Now allowed",
      });
      if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(
        () => service.read(optedInPool.thread.id).turns[0]?.attempts[0]?.outcome === "completed",
      );

      const afterOptIn = service.read(optedInPool.thread.id);
      expect(String(afterOptIn.turns[0]?.attempts[0]?.providerInstanceId)).toBe(pricierProvider);
      expect(afterOptIn.turns[0]?.attempts[0]?.modelId).toBe("gpt-5.4");
      expect(fakeDriver.sentTurns).toHaveLength(1);
    });

    it("still compares known model cost ranks when the primary provider is disabled so a cheaper ready backup can serve the turn", async () => {
      const backupProvider = "84000000-0000-4000-8000-000000000044";
      const modelEntry = (id: string, displayName: string) => ({
        id,
        displayName,
        contextLimit: 8_000,
        reasoning: "supported" as const,
        inputModalities: ["text", "document"] as const,
        options: [],
        source: "discovered" as const,
        verification: "verified" as const,
      });
      const { service } = openFixture({
        providerEnabledFor: (id) => id !== ids.provider,
        probeFor: (id) =>
          id === backupProvider
            ? probeFixture({
                instanceId: decodeProviderInstanceId(backupProvider),
                readiness: "ready",
                models: [modelEntry("gpt-5.4-mini", "GPT-5.4 Mini")],
              } as unknown as Partial<ProviderProbeResult>)
            : undefined,
      });
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Disabled primary fallback",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const updated = await service.execute({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        pool: pool({
          candidates: [
            poolCandidate("gpt-5.4"),
            {
              hostId: "local" as HostId,
              providerInstanceId: backupProvider,
              modelId: "gpt-5.4-mini",
            } as MultiModelPoolCandidate,
          ],
          higherCostFallbackAllowed: false,
        }),
      });
      if (updated.kind !== "thread-updated") throw new Error("Expected thread-updated result.");

      const sent = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: updated.thread.id,
        expectedVersion: updated.thread.version,
        prompt: "Primary disabled",
      });
      if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await until(
        () => service.read(updated.thread.id).turns[0]?.attempts[0]?.outcome === "completed",
      );

      const view = service.read(updated.thread.id);
      expect(String(view.turns[0]?.attempts[0]?.providerInstanceId)).toBe(backupProvider);
      expect(view.turns[0]?.attempts[0]?.modelId).toBe("gpt-5.4-mini");
      expect(view.routeDecisions?.[0]?.decision).toMatchObject({
        kind: "selected",
        selectionKind: "fallback",
      });
    });

    it("prices a deployment by its observed servedModelId rather than a cheaper-sounding alias", async () => {
      const pricierAliasedProvider = "44444444-4444-4444-8444-444444444447" as ProviderInstanceId;
      const unpricedAliasedProvider = "44444444-4444-4444-8444-444444444448" as ProviderInstanceId;
      const { service, fakeDriver } = openFixture({
        probeFor: (id) => {
          if (id === pricierAliasedProvider) {
            return probeFixture({
              instanceId: decodeProviderInstanceId(pricierAliasedProvider),
              readiness: "ready",
              models: [
                {
                  id: decodeProviderModelId("gpt-5.4-mini"),
                  servedModelId: "gpt-5.4-pro",
                  displayName: "Aliased Pro Deployment",
                  contextLimit: 8_000,
                  reasoning: "supported" as const,
                  inputModalities: ["text", "document"] as const,
                  options: [],
                  source: "discovered" as const,
                  verification: "verified" as const,
                },
              ],
            } as unknown as Partial<ProviderProbeResult>);
          }
          if (id === unpricedAliasedProvider) {
            return probeFixture({
              instanceId: decodeProviderInstanceId(unpricedAliasedProvider),
              readiness: "ready",
              models: [
                {
                  id: decodeProviderModelId("gpt-5.4-nano"),
                  servedModelId: "custom-unpriced-v1",
                  displayName: "Aliased Custom Deployment",
                  contextLimit: 8_000,
                  reasoning: "supported" as const,
                  inputModalities: ["text", "document"] as const,
                  options: [],
                  source: "discovered" as const,
                  verification: "verified" as const,
                },
              ],
            } as unknown as Partial<ProviderProbeResult>);
          }
          return probeFixture({
            instanceId: decodeProviderInstanceId(ids.provider),
            readiness: "unavailable",
            models: [],
          } as unknown as Partial<ProviderProbeResult>);
        },
      });
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Observed servedModelId cost rank",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const updated = await service.execute({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        pool: pool({
          candidates: [
            poolCandidate("gpt-5.4"),
            {
              hostId: "local" as HostId,
              providerInstanceId: pricierAliasedProvider,
              modelId: "gpt-5.4-mini",
            } as MultiModelPoolCandidate,
            {
              hostId: "local" as HostId,
              providerInstanceId: unpricedAliasedProvider,
              modelId: "gpt-5.4-nano",
            } as MultiModelPoolCandidate,
          ],
          higherCostFallbackAllowed: false,
        }),
      });
      if (updated.kind !== "thread-updated") throw new Error("Expected thread-updated result.");

      await expect(
        service.execute({
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: updated.thread.id,
          expectedVersion: updated.thread.version,
          prompt: "Must block pricier and unpriced served models",
        }),
      ).rejects.toMatchObject({ failure: { category: "waiting" } });

      const decision = service.read(updated.thread.id).routeDecisions?.[0]?.decision;
      expect(decision?.kind).toBe("waiting");
      if (decision?.kind === "waiting") {
        expect(decision.eligibility[1]?.reasons).toContain("cost-increase-not-permitted");
        expect(decision.eligibility[2]?.costRank).toBeUndefined();
        expect(decision.eligibility[2]?.reasons).toContain("cost-not-comparable");
      }
      expect(fakeDriver.sentTurns).toHaveLength(0);
    });
  });

  describe("rewinding and branching a conversation", () => {
    async function twoTurnThread(
      fixture: ReturnType<typeof openFixture>,
      prompts: readonly [string, string],
    ) {
      const { service } = fixture;
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Rewind",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const first = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: service.read(created.thread.id).thread.version,
        prompt: prompts[0],
      });
      if (first.kind !== "turn-created") throw new Error("Expected turn-created result.");
      const second = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: service.read(created.thread.id).thread.version,
        prompt: prompts[1],
      });
      if (second.kind !== "turn-created") throw new Error("Expected turn-created result.");
      return { threadId: created.thread.id, first: first.turn, second: second.turn };
    }

    it("rewinds without rewriting the journal and keeps removed turns out of the next turn's context", async () => {
      const fixture = openFixture();
      const { service, contextHarness, persistence } = fixture;
      const planSpy = vi.spyOn(contextHarness, "planTurn");
      const { threadId, first, second } = await twoTurnThread(fixture, [
        "First question",
        "Second question",
      ]);
      const beforeRewind = service.read(threadId);
      const journaledBefore = countRows(
        persistence.connection,
        "SELECT COUNT(*) AS count FROM event_journal WHERE aggregate_id = ?",
        String(threadId),
      );

      const rewound = await service.execute({
        kind: THREAD_COMMAND.text.rewind,
        threadId,
        expectedVersion: beforeRewind.thread.version,
        turnId: second.id,
      });
      if (rewound.kind !== "thread-rewound") throw new Error("Expected thread-rewound result.");
      expect(rewound.fromTurnId).toBe(second.id);
      expect(rewound.removedTurnIds).toEqual([second.id]);
      expect(rewound.thread.version).toBe(beforeRewind.thread.version + 1);

      // The journal only grew: the removed turn is still there and readable.
      const afterRewind = service.read(threadId);
      expect(afterRewind.turns.map((turn) => turn.id)).toEqual([first.id, second.id]);
      expect(afterRewind.turns[1]?.rewound?.rewindId).toBe(rewound.rewindId);
      expect(afterRewind.turns[0]?.rewound).toBeUndefined();
      expect(
        countRows(
          persistence.connection,
          "SELECT COUNT(*) AS count FROM event_journal WHERE aggregate_id = ?",
          String(threadId),
        ),
      ).toBeGreaterThan(journaledBefore);
      expect(persistence.readFolderlessContent(String(second.userMessageRef.contentId))?.body).toBe(
        "Second question",
      );
      expect(activeFolderlessTurns(afterRewind.turns).map((turn) => turn.id)).toEqual([first.id]);

      // The next message sees the kept turn and never the removed one.
      await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId,
        expectedVersion: afterRewind.thread.version,
        prompt: "Third question",
      });
      const planned = planSpy.mock.calls.at(-1)?.[0];
      const conversation = planned?.entries
        .filter((entry) => entry.category === "conversation")
        .map((entry) => entry.label);
      expect(conversation?.join("\n")).toContain("First question");
      expect(conversation?.join("\n")).not.toContain("Second question");
      expect(planned?.entries.map((entry) => entry.label)).toContain("Third question");
    });

    it("rewinds a whole thread and starts it again as it did at first", async () => {
      const fixture = openFixture({ nativeConversation: true });
      const { service, fakeDriver } = fixture;
      const { threadId, first } = await twoTurnThread(fixture, ["One", "Two"]);
      await service.execute({
        kind: THREAD_COMMAND.text.rewind,
        threadId,
        expectedVersion: service.read(threadId).thread.version,
        turnId: first.id,
      });
      expect(activeFolderlessTurns(service.read(threadId).turns)).toEqual([]);

      await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId,
        expectedVersion: service.read(threadId).thread.version,
        prompt: "Fresh start",
      });
      const last = fakeDriver.sentTurns.at(-1);
      // A new session with no handoff: nothing was kept to hand over.
      expect(last?.context?.some((block) => block.text === "One")).toBe(false);
      expect(service.read(threadId).turns.at(-1)?.attempts[0]?.handoff).toBeUndefined();
    });

    it("starts a fresh session with a disclosed handoff of the kept turns when its provider keeps the conversation", async () => {
      const fixture = openFixture({ nativeConversation: true });
      const { service, fakeDriver } = fixture;
      const { threadId, second } = await twoTurnThread(fixture, [
        "Kept question",
        "Removed question",
      ]);
      const sessionsBefore = fakeDriver.startedSessionIds.length;
      await service.execute({
        kind: THREAD_COMMAND.text.rewind,
        threadId,
        expectedVersion: service.read(threadId).thread.version,
        turnId: second.id,
      });
      await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId,
        expectedVersion: service.read(threadId).thread.version,
        prompt: "After the rewind",
      });
      // The session that ran the removed turn is never taken up again.
      expect(fakeDriver.startedSessionIds.length).toBe(sessionsBefore + 1);
      const attempt = service.read(threadId).turns.at(-1)?.attempts[0];
      expect(attempt?.handoff?.reason).toBe("rewind");
      const sent = fakeDriver.sentTurns.at(-1);
      const texts = (sent?.context ?? []).map((block) => block.text).join("\n");
      expect(texts).toContain("Kept question");
      expect(texts).not.toContain("Removed question");
    });

    it("retries the only kept turn after a rewind on a provider that keeps its own session", async () => {
      // The journal's timestamps must show that the retry came after the rewind.
      let tick = Date.parse(now);
      const fixture = openFixture({
        nativeConversation: true,
        clock: () => new Date((tick += 1000)).toISOString(),
      });
      const { service } = fixture;
      const { threadId, first, second } = await twoTurnThread(fixture, ["Kept", "Removed"]);
      const rewound = await service.execute({
        kind: THREAD_COMMAND.text.rewind,
        threadId,
        expectedVersion: service.read(threadId).thread.version,
        turnId: second.id,
      });
      if (rewound.kind !== "thread-rewound") throw new Error("Expected thread-rewound result.");
      const attempt = service.read(threadId).turns[0]!.attempts.at(-1)!;

      await service.execute({
        kind: THREAD_COMMAND.text.retryTurn,
        threadId,
        expectedVersion: rewound.thread.version,
        turnId: first.id,
        attemptId: attempt.id,
      });

      expect(service.read(threadId).turns[0]!.attempts).toHaveLength(2);
      const sessions = fixture.fakeDriver.startedSessionIds.length;

      // The retry started its own session from the kept conversation, so the
      // next message carries on from it rather than handing over again.
      await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId,
        expectedVersion: service.read(threadId).thread.version,
        prompt: "After the retry",
      });
      expect(fixture.fakeDriver.startedSessionIds.length).toBe(sessions);
      expect(service.read(threadId).turns.at(-1)?.attempts[0]?.handoff).toBeUndefined();
    });

    it("takes a rewound turn out of transcript search and rebuilds the same index on replay", async () => {
      const fixture = openFixture();
      const { service, persistence } = fixture;
      const { threadId, second } = await twoTurnThread(fixture, [
        "zebra original wording",
        "walrus follow up",
      ]);
      expect(service.searchTranscript("zebra").hits).toHaveLength(1);
      expect(service.searchTranscript("walrus").hits).toHaveLength(1);

      await service.execute({
        kind: THREAD_COMMAND.text.rewind,
        threadId,
        expectedVersion: service.read(threadId).thread.version,
        turnId: second.id,
      });

      expect(service.searchTranscript("walrus").hits).toEqual([]);
      expect(service.searchTranscript("zebra").hits).toHaveLength(1);

      rebuildProjection({
        connection: persistence.connection,
        journal: persistence.journal,
        projection: new FolderlessThreadProjection(),
        clock: () => new Date().toISOString(),
      });
      expect(service.searchTranscript("walrus").hits).toEqual([]);
      expect(service.searchTranscript("zebra").hits).toHaveLength(1);
      expect(
        activeFolderlessTurns(service.read(threadId).turns).map((turn) => String(turn.id)),
      ).toEqual([String(service.read(threadId).turns[0]!.id)]);
    });

    it("pages a window over the conversation as it stands and refuses one anchored on a rewound turn", async () => {
      const fixture = openFixture();
      const { service } = fixture;
      const { threadId, first, second } = await twoTurnThread(fixture, [
        "First question",
        "Second question",
      ]);
      await service.execute({
        kind: THREAD_COMMAND.text.rewind,
        threadId,
        expectedVersion: service.read(threadId).thread.version,
        turnId: second.id,
      });

      const window = service.readWindow(threadId, { limit: 30 });
      expect(window.view.turns.map((turn) => turn.id)).toEqual([first.id]);
      expect(window).toMatchObject({ hasEarlier: false, hasLater: false, supersededTurnCount: 1 });
      expect(window.view.thread.version).toBe(service.read(threadId).thread.version);
      expect(() => service.readWindow(threadId, { limit: 30, before: second.id })).toThrow(
        expect.objectContaining({ failure: expect.objectContaining({ category: "stale" }) }),
      );
    });

    it("refuses a stale rewind, a rewind of a turn already removed, and a rewind while a reply runs", async () => {
      const fixture = openFixture();
      const { service } = fixture;
      const { threadId, first, second } = await twoTurnThread(fixture, ["Original", "Later"]);
      const current = service.read(threadId).thread.version;

      await expect(
        service.execute({
          kind: THREAD_COMMAND.text.rewind,
          threadId,
          expectedVersion: (current - 1) as AggregateVersion,
          turnId: second.id,
        }),
      ).rejects.toMatchObject({ failure: { category: "stale" } });
      expect(activeFolderlessTurns(service.read(threadId).turns)).toHaveLength(2);

      await service.execute({
        kind: THREAD_COMMAND.text.rewind,
        threadId,
        expectedVersion: current,
        turnId: first.id,
      });
      await expect(
        service.execute({
          kind: THREAD_COMMAND.text.rewind,
          threadId,
          expectedVersion: service.read(threadId).thread.version,
          turnId: second.id,
        }),
      ).rejects.toMatchObject({ failure: { category: "invalid" } });
    });

    it("opens a moved thread with the attachments its turns carried and the ones not yet sent, readable here", async () => {
      const { service } = openFixture();
      const bytes = (text: string) => new TextEncoder().encode(text);
      const imported = await service.importMovedThread({
        moveId: "99999999-9999-4999-8999-999999999999",
        threadId: "dddddddd-0000-4000-8000-000000000001" as never,
        title: "Read the itinerary",
        externalContentIngested: false,
        turns: [
          {
            userText: "What does this say?",
            createdAt: "2026-11-08T10:00:00.000Z" as never,
            attachments: [
              {
                attachmentId: "dddddddd-0000-4000-8000-000000000002" as never,
                displayName: "itinerary.txt",
                mediaType: "text/plain",
                bytes: bytes("Lisbon, then Porto."),
              },
            ],
            attempts: [],
          },
        ],
        unsentAttachments: [
          {
            attachmentId: "dddddddd-0000-4000-8000-000000000003" as never,
            displayName: "draft.txt",
            mediaType: "text/plain",
            bytes: bytes("Not sent yet."),
          },
        ],
      });

      const view = service.read(imported.id);
      expect(view.turns[0]?.attachmentIds.map(String)).toEqual([
        "dddddddd-0000-4000-8000-000000000002",
      ]);
      expect(
        view.attachments.map((attachment) => [
          attachment.displayName,
          attachment.turnId === undefined ? "unsent" : "sent",
          attachment.status,
        ]),
      ).toEqual([
        ["itinerary.txt", "sent", "finalized"],
        ["draft.txt", "unsent", "finalized"],
      ]);
      const read = await service.readAttachment(
        imported.id,
        "dddddddd-0000-4000-8000-000000000002" as never,
      );
      expect(new TextDecoder().decode(read)).toBe("Lisbon, then Porto.");
    });

    it("branches a thread that carries the conversation and inherits scope from the server", async () => {
      const { service } = openFixture();
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Source",
        projectId: ids.project,
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const first = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: service.read(created.thread.id).thread.version,
        prompt: "Carried question",
        submissionId: "eeeeeeee-0000-4000-8000-000000000001",
      });
      if (first.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: service.read(created.thread.id).thread.version,
        prompt: "Later question",
      });
      const source = service.read(created.thread.id);

      const branched = await service.execute({
        kind: THREAD_COMMAND.text.branch,
        threadId: created.thread.id,
        expectedVersion: source.thread.version,
        turnId: first.turn.id,
        title: "Second direction",
      });
      if (branched.kind !== "thread-created") throw new Error("Expected thread-created result.");

      const branch = service.read(branched.thread.id);
      expect(branch.thread).toMatchObject({
        title: "Second direction",
        projectId: source.thread.projectId,
        providerInstanceId: source.thread.providerInstanceId,
        modelId: source.thread.modelId,
        branchedFrom: {
          threadId: created.thread.id,
          turnId: first.turn.id,
          sourceVersion: source.thread.version,
          carriedTurnCount: 1,
          omittedAttachmentCount: 0,
        },
      });
      // The branch carries the conversation through the branch point and stops
      // there, with its own content rows rather than the source thread's.
      expect(branch.turns).toHaveLength(1);
      const carriedUser = branch.contents.find(
        (content) =>
          String(content.contentId) === String(branch.turns[0]!.userMessageRef.contentId),
      );
      expect(carriedUser?.body).toBe("Carried question");
      // The copy keeps the submission it came from, so who sent it stays readable.
      expect(branch.turns[0]!.submissionId).toBe("eeeeeeee-0000-4000-8000-000000000001");
      expect(String(branch.turns[0]!.userMessageRef.contentId)).not.toBe(
        String(source.turns[0]!.userMessageRef.contentId),
      );
      expect(
        branch.turns[0]!.attempts.flatMap((attempt) =>
          attempt.responseRefs.map(
            (reference) =>
              branch.contents.find(
                (content) => String(content.contentId) === String(reference.contentId),
              )?.body,
          ),
        ),
      ).toEqual(["Fixture response"]);

      // Branching leaves the source thread exactly as it was.
      expect(service.read(created.thread.id).turns.map((turn) => turn.id)).toEqual(
        source.turns.map((turn) => turn.id),
      );

      // A host-owned conversation is planned again from the journal, so the
      // branch takes its next message without the source's session.
      const followUp = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: branched.thread.id,
        expectedVersion: branch.thread.version,
        prompt: "Branch follow-up",
      });
      expect(followUp.kind).toBe("turn-created");
    });

    it("branches when the provider of the carried reply is gone, because the branch's own provider decides", async () => {
      let removed = false;
      const replacement = "84000000-0000-4000-8000-000000000008";
      const { service } = openFixture({
        probeFor: (id) => probeFixture({ instanceId: decodeProviderInstanceId(id) }),
        refuseDriverFor: (id) =>
          removed && id === String(ids.provider) ? new Error("Provider removed") : undefined,
      });
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Removed provider",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const sent = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: service.read(created.thread.id).thread.version,
        prompt: "Carried question",
      });
      if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await service.execute({
        kind: THREAD_COMMAND.text.changeProvider,
        threadId: created.thread.id,
        expectedVersion: service.read(created.thread.id).thread.version,
        providerInstanceId: replacement,
        modelId: "model-a",
      });
      removed = true;
      const branchThreadId = "84000000-0000-4000-8000-0000000000b3" as ThreadId;

      // The branch's next turn runs on the thread's own, working provider and
      // plans its history again from the journal, so the gone provider's
      // ownership does not matter.
      const branched = await service.execute({
        kind: THREAD_COMMAND.text.branch,
        threadId: created.thread.id,
        expectedVersion: service.read(created.thread.id).thread.version,
        turnId: sent.turn.id,
        title: "Second direction",
        branchThreadId,
      });
      if (branched.kind !== "thread-created") throw new Error("Expected thread-created result.");
      await expect(
        service.execute({
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: branchThreadId,
          expectedVersion: service.read(branchThreadId).thread.version,
          prompt: "Branch follow-up",
        }),
      ).resolves.toMatchObject({ kind: "turn-created" });
    });

    it("a branch keeps the apps of the calls it carries", async () => {
      const { service, persistence } = openFixture();
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Source",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const first = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: service.read(created.thread.id).thread.version,
        prompt: "Carried question",
      });
      if (first.kind !== "turn-created") throw new Error("Expected turn-created result.");
      await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: service.read(created.thread.id).thread.version,
        prompt: "Later question",
      });
      const source = service.read(created.thread.id);
      const keep = connectorAppKeeper({
        connection: persistence.connection,
        enabled: () => true,
        clock: () => "2026-12-09T12:00:00.000Z",
        redact: (text) => text,
        namesProtectedPath: () => false,
      });
      const [carriedAttempt] = source.turns[0]!.attempts;
      const [laterAttempt] = source.turns[1]!.attempts;
      for (const attempt of [carriedAttempt!, laterAttempt!]) {
        keep({
          mode: "chat",
          threadId: String(created.thread.id),
          turnId: String(attempt.id),
          toolCallId: "call-1",
          app: {
            pageDigest: connectorAppPageDigest("<p>app</p>"),
            html: "<p>app</p>",
            extensionId: "extension-1",
            componentId: "weather",
            packageVersion: "1.0.0",
            serverName: "weather",
            toolName: "forecast",
            resourceUri: "ui://weather/forecast",
            domains: { connect: [], resource: [], frame: [] },
            permissions: [],
            inputJson: "{}",
            resultJson: "{}",
          },
        });
      }

      const branched = await service.execute({
        kind: THREAD_COMMAND.text.branch,
        threadId: created.thread.id,
        expectedVersion: source.thread.version,
        turnId: first.turn.id,
        title: "Branch",
      });
      if (branched.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const branchAttempt = service.read(branched.thread.id).turns[0]!.attempts[0]!;
      expect(
        readThreadConnectorApp(persistence.connection, {
          mode: "chat",
          threadId: String(branched.thread.id),
          turnId: String(branchAttempt.id),
          toolCallId: "call-1",
        }),
      ).toMatchObject({ html: "<p>app</p>", serverName: "weather" });
      expect(
        persistence.connection
          .prepare("SELECT count(*) AS apps FROM thread_connector_app_store WHERE thread_id = ?")
          .get(String(branched.thread.id)),
      ).toEqual({ apps: 1 });
    });

    it("refuses a stale branch without creating a thread", async () => {
      const { service } = openFixture();
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Stale branch",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
      const sent = await service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: service.read(created.thread.id).thread.version,
        prompt: "Only question",
      });
      if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
      const branchThreadId = "84000000-0000-4000-8000-0000000000b1" as ThreadId;

      await expect(
        service.execute({
          kind: THREAD_COMMAND.text.branch,
          threadId: created.thread.id,
          expectedVersion: (service.read(created.thread.id).thread.version - 1) as AggregateVersion,
          turnId: sent.turn.id,
          title: "Refused",
          branchThreadId,
        }),
      ).rejects.toMatchObject({ failure: { category: "stale" } });
      expect(() => service.read(branchThreadId)).toThrow(FolderlessThreadServiceError);
    });
  });
});

function seedLeftoverStreamingAttempt(
  persistence: PersistenceService,
  thread: ThreadWithoutFolder,
  keys: {
    readonly turnId: string;
    readonly attemptId: string;
    readonly sessionId: string;
    readonly manifestId: string;
    readonly contentId: string;
    readonly title: string;
  },
): void {
  const turnId = decodeFolderlessTurnId(keys.turnId);
  const attempt = decodeFolderlessAttempt({
    id: decodeFolderlessAttemptId(keys.attemptId),
    turnId,
    threadId: thread.id,
    providerInstanceId: thread.providerInstanceId,
    providerSessionId: decodeProviderSessionId(keys.sessionId),
    modelId: thread.modelId,
    contextManifestId: decodeContextManifestId(keys.manifestId),
    outcome: "streaming",
    responseRefs: [],
    citationIds: [],
    createdAt: now,
    updatedAt: now,
  });
  const turn = {
    id: turnId,
    threadId: thread.id,
    sequence: 1,
    userMessageRef: {
      contentId: decodeFolderlessContentId(keys.contentId),
      digest: decodeContentSha256("a".repeat(64)),
      byteLength: 0,
    },
    attachmentIds: [],
    attempts: [attempt],
    createdAt: now,
  };
  persistence.connection
    .prepare(`
      INSERT INTO text_content_store (
        content_id, thread_id, content_role, body_text, digest, byte_length
      ) VALUES (?, ?, ?, ?, ?, ?)
    `)
    .run(
      String(turn.userMessageRef.contentId),
      String(thread.id),
      "user",
      keys.title,
      "a".repeat(64),
      0,
    );
  persistence.journal.append({
    aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
    expectedVersion: thread.version,
    events: [
      {
        eventId: crypto.randomUUID(),
        eventName: "thread.text.turn-created@1",
        eventVersion: 1,
        correlationId: crypto.randomUUID(),
        actor: { kind: "system", actorId: ids.actor },
        occurredAt: now,
        payload: { kind: "turn-created", turn },
      },
    ],
  });
}

function isAttemptUpdateFor(input: unknown, threadId: ThreadId): boolean {
  return (
    typeof input === "object" &&
    input !== null &&
    "aggregate" in input &&
    typeof input.aggregate === "object" &&
    input.aggregate !== null &&
    "aggregateId" in input.aggregate &&
    String(input.aggregate.aggregateId) === String(threadId) &&
    "events" in input &&
    Array.isArray(input.events) &&
    input.events.some(
      (event) =>
        typeof event === "object" &&
        event !== null &&
        "eventName" in event &&
        event.eventName === "thread.text.attempt-updated@1",
    )
  );
}

describe("FolderlessThreadService provider session recovery", () => {
  it("retains a streaming attempt while this process still owns its provider turn", async () => {
    const queue = Effect.runSync(Queue.unbounded<never>());
    let releaseSend!: () => void;
    const sendGate = new Promise<void>((resolve) => {
      releaseSend = resolve;
    });
    const driver = {
      acquire: () =>
        Effect.succeed({
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.succeed({ sessionId: input.sessionId }),
          send: (input: { readonly sessionId: string }) =>
            Effect.gen(function* () {
              yield* Queue.offer(queue, {
                kind: "text-delta",
                sessionId: input.sessionId,
                text: "Fixture response",
              } as never);
              yield* Effect.promise(() => sendGate);
            }),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        }),
    } as unknown as ProviderDriver;
    const { service } = openFixture({ driver });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Keep active provider session",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    const running = service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Keep this turn active",
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "streaming",
    );
    const active = service.read(created.thread.id);
    const turn = active.turns[0];
    const attempt = turn?.attempts[0];
    if (turn === undefined || attempt === undefined) {
      throw new Error("Expected an active streaming attempt.");
    }

    await expect(service.reapStaleProviderSessions({ staleAfterMs: 0 })).resolves.toMatchObject({
      reaped: 0,
      resumable: 0,
    });
    await service.execute({
      kind: THREAD_COMMAND.text.interruptTurn,
      threadId: active.thread.id,
      expectedVersion: active.thread.version,
      turnId: turn.id,
      attemptId: attempt.id,
    });
    releaseSend();
    await expect(running).resolves.toMatchObject({ kind: "turn-created" });
  });

  it("leaves a turn the stopping host cuts off for the next start instead of recording it as ended", async () => {
    const queue = Effect.runSync(Queue.unbounded<never>());
    let releaseSend!: () => void;
    const sendGate = new Promise<void>((resolve) => {
      releaseSend = resolve;
    });
    const driver = {
      acquire: () =>
        Effect.succeed({
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.succeed({ sessionId: input.sessionId }),
          send: (input: { readonly sessionId: string }) =>
            Effect.gen(function* () {
              yield* Queue.offer(queue, {
                kind: "text-delta",
                sessionId: input.sessionId,
                text: "Fixture response",
              } as never);
              yield* Effect.promise(() => sendGate);
              return yield* Effect.fail({
                category: "interrupted",
                message: "The provider session closed.",
              } as const);
            }),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        }),
    } as unknown as ProviderDriver;
    const { service } = openFixture({ driver });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Keep active provider session",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");

    const running = service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Keep this turn active",
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "streaming",
    );

    // The host closes its agents while the journal still takes writes.
    service.holdForShutdown();
    releaseSend();
    await running.catch(() => undefined);
    // The next start counts the turn as one its restart cut off.
    await vi.waitFor(async () =>
      expect(await service.reapStaleProviderSessions({ staleAfterMs: 0 })).toMatchObject({
        reaped: 1,
        cutOff: [{ threadId: created.thread.id }],
      }),
    );
  });

  it("interrupts a stale streaming attempt while retaining its resume cursor", async () => {
    const { service, persistence } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Recover provider session",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const thread = created.thread;
    const turnId = decodeFolderlessTurnId("85000000-0000-4000-8000-000000000001");
    const attempt = decodeFolderlessAttempt({
      id: decodeFolderlessAttemptId("85000000-0000-4000-8000-000000000002"),
      turnId,
      threadId: thread.id,
      providerInstanceId: thread.providerInstanceId,
      providerSessionId: decodeProviderSessionId("85000000-0000-4000-8000-000000000003"),
      modelId: thread.modelId,
      contextManifestId: decodeContextManifestId("85000000-0000-4000-8000-000000000004"),
      outcome: "streaming",
      responseRefs: [],
      citationIds: [],
      resumeCursor: { driverKind: "openai-compatible", value: "resume-me" },
      createdAt: now,
      updatedAt: now,
    });
    const turn = {
      id: turnId,
      threadId: thread.id,
      sequence: 1,
      userMessageRef: {
        contentId: decodeFolderlessContentId("85000000-0000-4000-8000-000000000005"),
        digest: decodeContentSha256("a".repeat(64)),
        byteLength: 0,
      },
      attachmentIds: [],
      attempts: [attempt],
      createdAt: now,
    };
    persistence.connection
      .prepare(`
        INSERT INTO text_content_store (
          content_id, thread_id, content_role, body_text, digest, byte_length
        ) VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(
        String(turn.userMessageRef.contentId),
        String(thread.id),
        "user",
        "Recover provider session",
        "a".repeat(64),
        0,
      );
    persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
      expectedVersion: thread.version,
      events: [
        {
          eventId: crypto.randomUUID(),
          eventName: "thread.text.turn-created@1",
          eventVersion: 1,
          correlationId: crypto.randomUUID(),
          actor: { kind: "system", actorId: ids.actor },
          occurredAt: now,
          payload: { kind: "turn-created", turn },
        },
      ],
    });
    expect(persistence.readFolderlessThreadView(thread.id)?.turns).toHaveLength(1);

    await expect(service.reapStaleProviderSessions({ staleAfterMs: 0 })).resolves.toMatchObject({
      reaped: 1,
      resumable: 1,
    });
    const recovered = service.read(thread.id).turns[0]?.attempts[0];
    expect(recovered?.outcome).toBe("interrupted");
    expect(recovered?.resumeCursor).toEqual({
      driverKind: "openai-compatible",
      value: "resume-me",
    });
  });

  it("interrupts every leftover streaming attempt on the same thread", async () => {
    const { service, persistence } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Recover stacked provider sessions",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const thread = created.thread;
    const turnId = decodeFolderlessTurnId("85000000-0000-4000-8000-000000000011");
    const firstAttempt = decodeFolderlessAttempt({
      id: decodeFolderlessAttemptId("85000000-0000-4000-8000-000000000012"),
      turnId,
      threadId: thread.id,
      providerInstanceId: thread.providerInstanceId,
      providerSessionId: decodeProviderSessionId("85000000-0000-4000-8000-000000000013"),
      modelId: thread.modelId,
      contextManifestId: decodeContextManifestId("85000000-0000-4000-8000-000000000014"),
      outcome: "streaming",
      responseRefs: [],
      citationIds: [],
      createdAt: now,
      updatedAt: now,
    });
    const secondAttempt = decodeFolderlessAttempt({
      id: decodeFolderlessAttemptId("85000000-0000-4000-8000-000000000015"),
      turnId,
      threadId: thread.id,
      providerInstanceId: thread.providerInstanceId,
      providerSessionId: decodeProviderSessionId("85000000-0000-4000-8000-000000000016"),
      modelId: thread.modelId,
      contextManifestId: decodeContextManifestId("85000000-0000-4000-8000-000000000017"),
      outcome: "streaming",
      responseRefs: [],
      citationIds: [],
      resumeCursor: { driverKind: "openai-compatible", value: "resume-second" },
      createdAt: now,
      updatedAt: now,
    });
    const turn = {
      id: turnId,
      threadId: thread.id,
      sequence: 1,
      userMessageRef: {
        contentId: decodeFolderlessContentId("85000000-0000-4000-8000-000000000018"),
        digest: decodeContentSha256("a".repeat(64)),
        byteLength: 0,
      },
      attachmentIds: [],
      attempts: [firstAttempt, secondAttempt],
      createdAt: now,
    };
    persistence.connection
      .prepare(`
        INSERT INTO text_content_store (
          content_id, thread_id, content_role, body_text, digest, byte_length
        ) VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(
        String(turn.userMessageRef.contentId),
        String(thread.id),
        "user",
        "Recover stacked provider sessions",
        "a".repeat(64),
        0,
      );
    persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
      expectedVersion: thread.version,
      events: [
        {
          eventId: crypto.randomUUID(),
          eventName: "thread.text.turn-created@1",
          eventVersion: 1,
          correlationId: crypto.randomUUID(),
          actor: { kind: "system", actorId: ids.actor },
          occurredAt: now,
          payload: { kind: "turn-created", turn },
        },
      ],
    });

    await expect(service.reapStaleProviderSessions({ staleAfterMs: 0 })).resolves.toMatchObject({
      reaped: 2,
      resumable: 1,
    });
    const recovered = service.read(thread.id).turns[0]?.attempts;
    expect(recovered?.map((attempt) => attempt.outcome)).toEqual(["interrupted", "interrupted"]);
  });

  it("retries a journal conflict once while reaping leftover sessions", async () => {
    const { service, persistence } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Recover after a version race",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const thread = created.thread;
    const turnId = decodeFolderlessTurnId("85000000-0000-4000-8000-000000000021");
    const attempt = decodeFolderlessAttempt({
      id: decodeFolderlessAttemptId("85000000-0000-4000-8000-000000000022"),
      turnId,
      threadId: thread.id,
      providerInstanceId: thread.providerInstanceId,
      providerSessionId: decodeProviderSessionId("85000000-0000-4000-8000-000000000023"),
      modelId: thread.modelId,
      contextManifestId: decodeContextManifestId("85000000-0000-4000-8000-000000000024"),
      outcome: "streaming",
      responseRefs: [],
      citationIds: [],
      createdAt: now,
      updatedAt: now,
    });
    const turn = {
      id: turnId,
      threadId: thread.id,
      sequence: 1,
      userMessageRef: {
        contentId: decodeFolderlessContentId("85000000-0000-4000-8000-000000000025"),
        digest: decodeContentSha256("a".repeat(64)),
        byteLength: 0,
      },
      attachmentIds: [],
      attempts: [attempt],
      createdAt: now,
    };
    persistence.connection
      .prepare(`
        INSERT INTO text_content_store (
          content_id, thread_id, content_role, body_text, digest, byte_length
        ) VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(
        String(turn.userMessageRef.contentId),
        String(thread.id),
        "user",
        "Recover after a version race",
        "a".repeat(64),
        0,
      );
    persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
      expectedVersion: thread.version,
      events: [
        {
          eventId: crypto.randomUUID(),
          eventName: "thread.text.turn-created@1",
          eventVersion: 1,
          correlationId: crypto.randomUUID(),
          actor: { kind: "system", actorId: ids.actor },
          occurredAt: now,
          payload: { kind: "turn-created", turn },
        },
      ],
    });

    const originalAppend = persistence.journal.append.bind(persistence.journal);
    let failedOnce = false;
    persistence.journal.append = (input) => {
      if (
        !failedOnce &&
        typeof input === "object" &&
        input !== null &&
        "events" in input &&
        Array.isArray(input.events) &&
        input.events.some(
          (event) =>
            typeof event === "object" &&
            event !== null &&
            "eventName" in event &&
            event.eventName === "thread.text.attempt-updated@1",
        )
      ) {
        failedOnce = true;
        throw new ConcurrencyConflict({
          aggregateType: "thread.text",
          aggregateId: String(thread.id),
          expectedVersion: 0,
          actualVersion: 1,
        });
      }
      return originalAppend(input);
    };

    await expect(service.reapStaleProviderSessions({ staleAfterMs: 0 })).resolves.toMatchObject({
      reaped: 1,
      resumable: 0,
    });
    expect(service.read(thread.id).turns[0]?.attempts[0]?.outcome).toBe("interrupted");
  });

  it("a restart cuts off only the folderless attempts that were running, reading no other thread", async () => {
    const { service, persistence } = openFixture();
    const created = [];
    for (const title of ["Idle one", "Cut off", "Idle two"]) {
      const result = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title,
      });
      if (result.kind !== "thread-created") throw new Error("Expected thread-created result.");
      created.push(result.thread);
    }
    const [idleOne, running, idleTwo] = created;
    if (idleOne === undefined || running === undefined || idleTwo === undefined) {
      throw new Error("Expected three threads.");
    }
    seedLeftoverStreamingAttempt(persistence, running, {
      turnId: "85000000-0000-4000-8000-000000000051",
      attemptId: "85000000-0000-4000-8000-000000000052",
      sessionId: "85000000-0000-4000-8000-000000000053",
      manifestId: "85000000-0000-4000-8000-000000000054",
      contentId: "85000000-0000-4000-8000-000000000055",
      title: "Cut off",
    });
    const readThreads = vi.spyOn(persistence, "readThreadsWithoutFolder");
    const readView = vi.spyOn(persistence, "readFolderlessThreadView");

    const { cutOff } = await service.reapStaleProviderSessions({ staleAfterMs: 0 });

    expect(cutOff).toEqual([
      {
        threadId: running.id,
        turnId: "85000000-0000-4000-8000-000000000051",
        attemptId: "85000000-0000-4000-8000-000000000052",
      },
    ]);
    expect(readThreads).not.toHaveBeenCalled();
    expect(readView.mock.calls.map(([threadId]) => String(threadId))).toEqual([String(running.id)]);
    expect(service.read(running.id).turns[0]?.attempts[0]?.outcome).toBe("interrupted");
  });

  it("isolates a non-conflict journal failure so remaining threads still recover", async () => {
    const { service, persistence } = openFixture();
    const failing = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Unreapable leftover session",
    });
    const recovering = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Recoverable leftover session",
    });
    if (failing.kind !== "thread-created") throw new Error("Expected thread-created result.");
    if (recovering.kind !== "thread-created") throw new Error("Expected thread-created result.");
    seedLeftoverStreamingAttempt(persistence, recovering.thread, {
      turnId: "85000000-0000-4000-8000-000000000041",
      attemptId: "85000000-0000-4000-8000-000000000042",
      sessionId: "85000000-0000-4000-8000-000000000043",
      manifestId: "85000000-0000-4000-8000-000000000044",
      contentId: "85000000-0000-4000-8000-000000000045",
      title: "Recoverable leftover session",
    });
    seedLeftoverStreamingAttempt(persistence, failing.thread, {
      turnId: "85000000-0000-4000-8000-000000000031",
      attemptId: "85000000-0000-4000-8000-000000000032",
      sessionId: "85000000-0000-4000-8000-000000000033",
      manifestId: "85000000-0000-4000-8000-000000000034",
      contentId: "85000000-0000-4000-8000-000000000035",
      title: "Unreapable leftover session",
    });

    const originalAppend = persistence.journal.append.bind(persistence.journal);
    persistence.journal.append = (input) => {
      if (isAttemptUpdateFor(input, failing.thread.id)) {
        throw new JournalWriteFailed({ operation: "append" });
      }
      return originalAppend(input);
    };

    await expect(service.reapStaleProviderSessions({ staleAfterMs: 0 })).resolves.toMatchObject({
      reaped: 1,
      resumable: 0,
    });
    expect(service.read(failing.thread.id).turns[0]?.attempts[0]?.outcome).toBe("streaming");
    expect(service.read(recovering.thread.id).turns[0]?.attempts[0]?.outcome).toBe("interrupted");
  });

  it("isolates a second journal conflict so remaining threads still recover", async () => {
    const { service, persistence } = openFixture();
    const conflicting = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Conflicted leftover session",
    });
    const recovering = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Recoverable leftover session",
    });
    if (conflicting.kind !== "thread-created") throw new Error("Expected thread-created result.");
    if (recovering.kind !== "thread-created") throw new Error("Expected thread-created result.");
    seedLeftoverStreamingAttempt(persistence, recovering.thread, {
      turnId: "85000000-0000-4000-8000-000000000061",
      attemptId: "85000000-0000-4000-8000-000000000062",
      sessionId: "85000000-0000-4000-8000-000000000063",
      manifestId: "85000000-0000-4000-8000-000000000064",
      contentId: "85000000-0000-4000-8000-000000000065",
      title: "Recoverable leftover session",
    });
    seedLeftoverStreamingAttempt(persistence, conflicting.thread, {
      turnId: "85000000-0000-4000-8000-000000000051",
      attemptId: "85000000-0000-4000-8000-000000000052",
      sessionId: "85000000-0000-4000-8000-000000000053",
      manifestId: "85000000-0000-4000-8000-000000000054",
      contentId: "85000000-0000-4000-8000-000000000055",
      title: "Conflicted leftover session",
    });

    const originalAppend = persistence.journal.append.bind(persistence.journal);
    let conflicts = 0;
    persistence.journal.append = (input) => {
      if (isAttemptUpdateFor(input, conflicting.thread.id) && conflicts < 2) {
        conflicts += 1;
        throw new ConcurrencyConflict({
          aggregateType: "thread.text",
          aggregateId: String(conflicting.thread.id),
          expectedVersion: 0,
          actualVersion: 1,
        });
      }
      return originalAppend(input);
    };

    await expect(service.reapStaleProviderSessions({ staleAfterMs: 0 })).resolves.toMatchObject({
      reaped: 1,
      resumable: 0,
    });
    expect(conflicts).toBe(2);
    expect(service.read(conflicting.thread.id).turns[0]?.attempts[0]?.outcome).toBe("streaming");
    expect(service.read(recovering.thread.id).turns[0]?.attempts[0]?.outcome).toBe("interrupted");
  });
});

describe("completing and snoozing a text thread", () => {
  const later = "2099-01-02T09:00:00.000Z";

  async function createThread(service: FolderlessThreadService) {
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Resting thread",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    return created.thread;
  }

  it("puts a finished thread away, brings it back with Reopen, and shows the rest on navigation", async () => {
    const { service, persistence } = openFixture();
    const thread = await createThread(service);
    const completed = await service.execute({
      kind: THREAD_COMMAND.text.complete,
      threadId: thread.id,
      expectedVersion: thread.version,
    });
    expect(completed).toMatchObject({ kind: "thread-updated", thread: { completedAt: now } });
    expect(
      readFolderlessThreadNavigation(persistence.connection).find((row) => row.id === thread.id)
        ?.completedAt,
    ).toBe(now);

    const reopened = await service.execute({
      kind: THREAD_COMMAND.text.reopen,
      threadId: thread.id,
      expectedVersion: service.read(thread.id).thread.version,
    });
    expect(reopened.kind).toBe("thread-updated");
    expect(service.read(thread.id).thread).not.toHaveProperty("completedAt");
  });

  it("refuses to settle a Chat whose side task needs the person, says which, and settles it once that is done", async () => {
    let work: ReturnType<NonNullable<FolderlessThreadServiceOptions["unfinishedWork"]>> = {
      kind: "side-task-attention",
      title: "Fix the docs",
    };
    const { service } = openFixture({ unfinishedWork: () => work });
    const thread = await createThread(service);
    const settle = () =>
      service.execute({
        kind: THREAD_COMMAND.text.complete,
        threadId: thread.id,
        expectedVersion: thread.version,
      });
    await expect(settle()).rejects.toMatchObject({
      failure: {
        category: "invalid",
        message: expect.stringMatching(/side task “Fix the docs” needs you/),
      },
    });
    expect(service.read(thread.id).thread).not.toHaveProperty("completedAt");
    work = undefined;
    await expect(settle()).resolves.toMatchObject({ thread: { completedAt: now } });
  });

  it("keeps an indefinite snooze across a restart until the person wakes the thread", async () => {
    let clock = now;
    const fixture = openFixture({ clock: () => clock });
    const thread = await createThread(fixture.service);
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: thread.id,
      expectedVersion: thread.version,
      prompt: "Summarize the changes.",
    });
    await finishParkedTurn(fixture.service, thread.id);
    clock = "2026-07-19T22:22:00.000Z";
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.snooze,
      threadId: thread.id,
      expectedVersion: fixture.service.read(thread.id).thread.version,
      until: INDEFINITE_SNOOZE_UNTIL,
    });
    fixture.persistence.connection.close();
    const { service, persistence } = openFixture({ reopenDirectory: fixture.dataDirectory });
    const restored = service.read(thread.id).thread;
    expect(restored.updatedAt).toBe(clock);
    expect(restored.snooze).toEqual({
      until: INDEFINITE_SNOOZE_UNTIL,
      at: clock,
      lastActivityAt: now,
    });
    expect(
      readFolderlessThreadNavigation(persistence.connection).find((row) => row.id === thread.id)
        ?.snooze,
    ).toEqual(restored.snooze);
    await service.execute({
      kind: THREAD_COMMAND.text.wake,
      threadId: thread.id,
      expectedVersion: restored.version,
    });
    expect(service.read(thread.id).thread).not.toHaveProperty("snooze");
  });

  it("snoozes a thread until a time ahead, wakes it by hand, and refuses a wake time already gone", async () => {
    const { service, persistence } = openFixture();
    const thread = await createThread(service);
    const snoozed = await service.execute({
      kind: THREAD_COMMAND.text.snooze,
      threadId: thread.id,
      expectedVersion: thread.version,
      until: later,
    });
    expect(snoozed).toMatchObject({
      kind: "thread-updated",
      thread: { snooze: { until: later, at: now } },
    });
    expect(
      readFolderlessThreadNavigation(persistence.connection).find((row) => row.id === thread.id)
        ?.snooze,
    ).toEqual({ until: later, at: now });
    await service.execute({
      kind: THREAD_COMMAND.text.wake,
      threadId: thread.id,
      expectedVersion: service.read(thread.id).thread.version,
    });
    expect(service.read(thread.id).thread).not.toHaveProperty("snooze");
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.snooze,
        threadId: thread.id,
        expectedVersion: service.read(thread.id).thread.version,
        until: "2020-01-01T00:00:00.000Z",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid", message: /still ahead/ } });
  });

  it("brings a completed thread back when a person sends it a message", async () => {
    const { service } = openFixture();
    const thread = await createThread(service);
    await service.execute({
      kind: THREAD_COMMAND.text.complete,
      threadId: thread.id,
      expectedVersion: thread.version,
    });
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: thread.id,
      expectedVersion: service.read(thread.id).thread.version,
      prompt: "Back to this one.",
    });
    expect(service.read(thread.id).thread).not.toHaveProperty("completedAt");
  });

  it("keeps Navigator out of automatic settling and archiving after binding", async () => {
    let bound: ThreadId | undefined;
    const { service, persistence } = openFixture({ navigatorThreadId: () => bound });
    const thread = await createThread(service);
    bound = thread.id;
    const timer = { afterDays: 7, now: "2099-01-01T00:00:00.000Z" };
    const before = persistence.journal.headSequence();
    expect(
      service.settleInactiveThread(thread.id, {
        ...timer,
        readLastActivityAt: () => thread.createdAt,
      }),
    ).toMatchObject({ status: "skipped" });
    expect(persistence.journal.headSequence()).toBe(before);
    // An older host may already have marked the bound thread complete.
    await service.execute({
      kind: THREAD_COMMAND.text.complete,
      threadId: thread.id,
      expectedVersion: thread.version,
    });
    expect(service.archiveCompletedThread(thread.id, timer)).toMatchObject({ status: "skipped" });
    expect(service.read(thread.id).thread.lifecycle).toBe("active");
  });

  it("archives a completed thread on the host's timer only once its completion is old enough", async () => {
    const { service } = openFixture();
    const thread = await createThread(service);
    await service.execute({
      kind: THREAD_COMMAND.text.complete,
      threadId: thread.id,
      expectedVersion: thread.version,
    });
    expect(service.archiveCompletedThread(thread.id, { afterDays: 7, now })).toEqual({
      status: "skipped",
      reason: "not-due",
    });
    expect(
      service.archiveCompletedThread(thread.id, { afterDays: 7, now: "2030-01-01T00:00:00.000Z" }),
    ).toEqual({ status: "archived" });
    expect(service.read(thread.id).thread.lifecycle).toBe("archived");
  });
});

describe("pinning a text thread to the sidebar", () => {
  async function createThread(service: FolderlessThreadService) {
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Pinned thread",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    return created.thread;
  }

  const setPin = (service: FolderlessThreadService, threadId: ThreadId, pinned: boolean) =>
    service.execute({
      kind: THREAD_COMMAND.text.pin,
      threadId,
      expectedVersion: service.read(threadId).thread.version,
      pinned,
    });

  const navigationRow = (
    connection: Parameters<typeof readFolderlessThreadNavigation>[0],
    threadId: ThreadId,
  ) => readFolderlessThreadNavigation(connection).find((row) => row.id === threadId);

  it("pins a thread, shows the pin on its navigation row, and erases it on unpin rather than storing a false", async () => {
    const { service, persistence } = openFixture();
    const thread = await createThread(service);

    await expect(setPin(service, thread.id, true)).resolves.toMatchObject({
      kind: "thread-updated",
      thread: { pinned: true, version: thread.version + 1 },
    });
    expect(navigationRow(persistence.connection, thread.id)?.pinned).toBe(true);

    await expect(setPin(service, thread.id, false)).resolves.toMatchObject({
      kind: "thread-updated",
    });
    expect(service.read(thread.id).thread).not.toHaveProperty("pinned");
    expect(navigationRow(persistence.connection, thread.id)).not.toHaveProperty("pinned");
  });

  it("refuses a pin when the thread's memory Project is no longer accessible", async () => {
    const { service, persistence } = openFixture();
    const thread = await createThread(service);
    await service.execute({
      kind: THREAD_COMMAND.text.move,
      threadId: thread.id,
      expectedVersion: thread.version,
      projectId: ids.project,
    });
    const before = service.read(thread.id).thread;
    vi.spyOn(persistence, "readProject").mockReturnValue(undefined);
    await expect(setPin(service, thread.id, true)).rejects.toThrow(
      "This Project is unavailable for this thread.",
    );
    expect(persistence.readThreadWithoutFolder(thread.id)).toEqual(before);
  });

  it("keeps a pin across a restart, and a thread restored from the Archive is pinned as it was", async () => {
    const fixture = openFixture();
    const thread = await createThread(fixture.service);
    await setPin(fixture.service, thread.id, true);
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.changeLifecycle,
      threadId: thread.id,
      expectedVersion: fixture.service.read(thread.id).thread.version,
      lifecycle: "archived",
    });
    fixture.persistence.connection.close();

    const { service, persistence } = openFixture({ reopenDirectory: fixture.dataDirectory });
    expect(service.read(thread.id).thread).toMatchObject({ lifecycle: "archived", pinned: true });
    expect(navigationRow(persistence.connection, thread.id)).toBeUndefined();

    await service.execute({
      kind: THREAD_COMMAND.text.changeLifecycle,
      threadId: thread.id,
      expectedVersion: service.read(thread.id).thread.version,
      lifecycle: "active",
    });
    expect(service.read(thread.id).thread).toMatchObject({ lifecycle: "active", pinned: true });
    expect(navigationRow(persistence.connection, thread.id)?.pinned).toBe(true);
  });

  it("drops the pin when the thread settles, and Reopen alone does not bring it back", async () => {
    const { service } = openFixture();
    const thread = await createThread(service);
    await setPin(service, thread.id, true);

    await service.execute({
      kind: THREAD_COMMAND.text.complete,
      threadId: thread.id,
      expectedVersion: service.read(thread.id).thread.version,
    });
    expect(service.read(thread.id).thread).toMatchObject({ completedAt: now });
    expect(service.read(thread.id).thread).not.toHaveProperty("pinned");

    await service.execute({
      kind: THREAD_COMMAND.text.reopen,
      threadId: thread.id,
      expectedVersion: service.read(thread.id).thread.version,
    });
    expect(service.read(thread.id).thread).not.toHaveProperty("pinned");
  });

  it("never settles a pinned thread for being quiet, and settles it once the pin is lifted", async () => {
    const { service } = openFixture();
    const thread = await createThread(service);
    await setPin(service, thread.id, true);
    const quiet = {
      afterDays: 1,
      now: "2099-01-01T00:00:00.000Z",
      readLastActivityAt: () => "2026-01-01T00:00:00.000Z",
    };

    expect(service.settleInactiveThread(thread.id, quiet)).toEqual({
      status: "skipped",
      reason: "not-due",
    });
    expect(service.read(thread.id).thread).not.toHaveProperty("completedAt");

    await setPin(service, thread.id, false);
    expect(service.settleInactiveThread(thread.id, quiet)).toEqual({ status: "settled" });
  });

  it("refuses a pin at a version the thread has left, for a thread that is gone and while Chat is off, and journals nothing", async () => {
    const textThreadsEnabled = { current: true };
    const { service, persistence } = openFixture({ textThreadsEnabled });
    const thread = await createThread(service);
    await service.execute({
      kind: THREAD_COMMAND.text.rename,
      threadId: thread.id,
      expectedVersion: thread.version,
      title: "Renamed elsewhere",
    });
    const before = countRows(persistence.connection, "SELECT COUNT(*) AS count FROM event_journal");

    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.pin,
        threadId: thread.id,
        expectedVersion: thread.version,
        pinned: true,
      }),
    ).rejects.toMatchObject({ failure: { category: "stale" } });
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.pin,
        threadId: decodeThreadId("84000000-0000-4000-8000-0000000000ee"),
        expectedVersion: 1,
        pinned: true,
      }),
    ).rejects.toMatchObject({
      failure: { category: "invalid", message: "Thread was not found." },
    });
    textThreadsEnabled.current = false;
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.pin,
        threadId: thread.id,
        expectedVersion: thread.version + 1,
        pinned: true,
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });

    expect(countRows(persistence.connection, "SELECT COUNT(*) AS count FROM event_journal")).toBe(
      before,
    );
    expect(persistence.readThreadWithoutFolder(thread.id)).not.toHaveProperty("pinned");
  });
});

describe("a text thread a person only renamed, pinned or snoozed", () => {
  const renamedAt = "2026-07-19T22:20:00.000Z";
  const pinnedAt = "2026-07-19T22:30:00.000Z";
  const snoozedAt = "2026-07-19T22:40:00.000Z";
  const answeredAt = "2026-07-19T22:50:00.000Z";

  it("keeps its activity time while each of the three moves updatedAt, until the next message", async () => {
    let clock = now;
    const { service, persistence } = openFixture({ clock: () => clock });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Quiet thread",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const threadId = created.thread.id;
    const thread = () => service.read(threadId).thread;

    clock = renamedAt;
    await service.execute({
      kind: THREAD_COMMAND.text.rename,
      threadId,
      expectedVersion: thread().version,
      title: "Renamed, not answered",
    });
    expect(thread().updatedAt).toBe(renamedAt);
    expect(threadActivityTime(thread())).toBe(now);

    clock = pinnedAt;
    await service.execute({
      kind: THREAD_COMMAND.text.pin,
      threadId,
      expectedVersion: thread().version,
      pinned: true,
    });
    expect(thread().updatedAt).toBe(pinnedAt);
    expect(threadActivityTime(thread())).toBe(now);

    clock = snoozedAt;
    await service.execute({
      kind: THREAD_COMMAND.text.snooze,
      threadId,
      expectedVersion: thread().version,
      until: "2099-01-02T09:00:00.000Z",
    });
    expect(thread().updatedAt).toBe(snoozedAt);
    expect(threadActivityTime(thread())).toBe(now);
    // The sidebar's row carries the record, so a list reads the same time.
    const row = readFolderlessThreadNavigation(persistence.connection).find(
      (entry) => entry.id === threadId,
    );
    expect(row).toMatchObject({
      updatedAt: snoozedAt,
      quietUpdate: { at: snoozedAt, activityAt: now },
    });

    clock = answeredAt;
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId,
      expectedVersion: thread().version,
      prompt: "Back to this one.",
    });
    await finishParkedTurn(service, threadId);
    expect(thread().updatedAt).toBe(answeredAt);
    expect(threadActivityTime(thread())).toBe(answeredAt);
  });
});

describe("an Undo of a text thread's Settle", () => {
  const settledAt = "2026-07-19T22:20:00.000Z";
  const answeredAt = "2026-07-19T22:30:00.000Z";
  const undoneAt = "2026-07-19T22:40:00.000Z";

  async function settledThread(clock: { current: string }) {
    const fixture = openFixture({ clock: () => clock.current });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Settled, then taken back",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const threadId = created.thread.id;
    clock.current = settledAt;
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.complete,
      threadId,
      expectedVersion: created.thread.version,
    });
    const thread = () => fixture.service.read(threadId).thread;
    const reopen = async (undoesSettle: true | undefined) => {
      clock.current = undoneAt;
      await fixture.service.execute({
        kind: THREAD_COMMAND.text.reopen,
        threadId,
        expectedVersion: thread().version,
        ...(undoesSettle === undefined ? {} : { undoesSettle }),
      });
      return thread();
    };
    return { ...fixture, threadId, thread, reopen };
  }

  it("puts the thread back where it was, and a replay of the journal gives the same time", async () => {
    const clock = { current: now };
    const { persistence, threadId, thread, reopen } = await settledThread(clock);
    expect(threadActivityTime(thread())).toBe(settledAt);
    // The sidebar's row carries the Settle's record, as it carries a quiet update.
    expect(
      readFolderlessThreadNavigation(persistence.connection).find((row) => row.id === threadId)
        ?.settledFrom,
    ).toEqual({ at: settledAt, activityAt: now });

    const reopened = await reopen(true);
    expect(reopened).not.toHaveProperty("completedAt");
    expect(reopened.updatedAt).toBe(undoneAt);
    expect(threadActivityTime(reopened)).toBe(now);
    expect(
      readFolderlessThreadNavigation(persistence.connection).find((row) => row.id === threadId),
    ).toMatchObject({ updatedAt: undoneAt, quietUpdate: { at: undoneAt, activityAt: now } });

    rebuildProjection({
      connection: persistence.connection,
      journal: persistence.journal,
      projection: new FolderlessThreadProjection(),
      clock: () => undoneAt,
    });
    expect(thread()).toEqual(reopened);
    expect(threadActivityTime(thread())).toBe(now);
  });

  it("counts a reopen without the marker as activity, as a deliberate Un-settle and an older client send it", async () => {
    const clock = { current: now };
    const { reopen } = await settledThread(clock);
    expect(threadActivityTime(await reopen(undefined))).toBe(undoneAt);
  });

  it("counts the Undo as activity once a message reached the thread after the Settle", async () => {
    const clock = { current: now };
    const { service, threadId, thread, reopen } = await settledThread(clock);
    clock.current = answeredAt;
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId,
      expectedVersion: thread().version,
      prompt: "One more thing.",
    });
    await finishParkedTurn(service, threadId);
    expect(threadActivityTime(await reopen(true))).toBe(undoneAt);
  });
});

/**
 * A driver whose one reply streams the given deltas and then completes, so
 * the journal holds the first delta's `attempt-updated` and one appended
 * event per further delta — the shape a long streamed reply leaves for a
 * subscriber that replays it.
 */
function streamedReplyDriver(deltas: ReadonlyArray<string>, citationUrl?: string): ProviderDriver {
  return {
    acquire: () =>
      Effect.sync(() => {
        const queue = Effect.runSync(Queue.unbounded<never>());
        let sessionId = "";
        const emit = (event: Record<string, unknown>) =>
          Queue.offer(queue, { sessionId, ...event } as never);
        return {
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.sync(() => {
              sessionId = input.sessionId;
              return { sessionId: input.sessionId };
            }),
          send: () =>
            Effect.gen(function* () {
              if (citationUrl)
                yield* emit({
                  kind: "citation",
                  citationId: "ref-1",
                  sourceTitle: "Reference",
                  sourceUrl: citationUrl,
                  snippet: "Quoted evidence.",
                });
              for (const text of deltas) {
                yield* emit({ kind: "text-delta", text });
              }
              yield* emit({ kind: "usage", inputTokens: 10, outputTokens: 5 });
              yield* emit({ kind: "completed" });
            }),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        };
      }),
  } as unknown as ProviderDriver;
}

/** A provider whose reply calls one tool of its own before it answers. */
function toolCallingDriver(calls = 1): ProviderDriver {
  return {
    acquire: () =>
      Effect.sync(() => {
        const queue = Effect.runSync(Queue.unbounded<never>());
        let sessionId = "";
        const emit = (event: Record<string, unknown>) =>
          Queue.offer(queue, { sessionId, ...event } as never);
        return {
          subscribe: Effect.succeed(Stream.fromQueue(queue)),
          start: (input: { readonly sessionId: string }) =>
            Effect.sync(() => {
              sessionId = input.sessionId;
              return { sessionId: input.sessionId };
            }),
          send: () =>
            Effect.gen(function* () {
              for (let call = 1; call <= calls; call += 1) {
                yield* emit({
                  kind: "tool-start",
                  toolCallId: `call-${call}`,
                  toolName: "Web search",
                });
                yield* emit({
                  kind: "tool-success",
                  toolCallId: `call-${call}`,
                  summary: "3 results",
                });
              }
              yield* emit({ kind: "text-delta", text: "Found it." });
              yield* emit({ kind: "usage", inputTokens: 10, outputTokens: 5 });
              yield* emit({ kind: "completed" });
            }),
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: () => Effect.void,
        };
      }),
  } as unknown as ProviderDriver;
}

/** Journal appends that carry at least one streamed appended-delta event. */
function appendedCommits(append: {
  readonly mock: { readonly calls: ReadonlyArray<ReadonlyArray<unknown>> };
}): Array<{ events?: ReadonlyArray<{ eventName: string }> }> {
  return append.mock.calls
    .map(([request]) => request as { events?: ReadonlyArray<{ eventName: string }> })
    .filter((request) =>
      (request.events ?? []).some(
        (event) => event.eventName === "thread.text.attempt-response-appended@1",
      ),
    );
}

describe("FolderlessThreadService streamed delta batches", () => {
  it.each([
    { title: "makes the last words readable during a provider pause", fail: false },
    { title: "keeps the last words when the timed write rolls back", fail: true },
  ])("$title", async ({ fail }) => {
    const finish = Promise.withResolvers<void>();
    const { service, persistence } = openFixture({
      responseFragments: ["First ", "and last."],
      finishResponse: finish.promise,
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Paused reply",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const append = vi.spyOn(persistence.journal, "append");
    if (fail) {
      persistence.connection.exec(`
        CREATE TRIGGER refuse_timed_write BEFORE INSERT ON event_journal
        WHEN NEW.event_name = 'thread.text.attempt-response-appended@1'
        BEGIN SELECT RAISE(ABORT, 'fixture write failure'); END;
      `);
    }
    const sent = service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Hello",
    });
    const read = () => service.read(created.thread.id);
    try {
      await until(() => appendedCommits(append).length === 1);
      expect(read().turns[0]?.attempts[0]?.outcome).toBe("streaming");
      expect(read().turns[0]?.attempts[0]?.responseRefs).toHaveLength(fail ? 1 : 2);
      expect(read().contents.some((content) => content.body === "and last.")).toBe(!fail);
    } finally {
      if (fail) persistence.connection.exec("DROP TRIGGER refuse_timed_write");
      finish.resolve();
      await sent;
    }
    await until(() => read().turns[0]?.attempts[0]?.outcome === "completed");
    expect(read().turns[0]?.attempts[0]?.responseRefs).toHaveLength(2);
    expect(read().contents.map((content) => content.body)).toContain("and last.");
  });

  it("folds a reply's streamed deltas into the burst's journal commits, ahead of the attempt's own event", async () => {
    const deltas = ["one ", "two ", "three ", "four ", "five ", "six."];
    // The fixture's clock never advances, so the whole reply is one burst and
    // every appended delta shares the terminal attempt persist's commit.
    const { service, persistence } = openFixture({ driver: streamedReplyDriver(deltas) });
    const append = vi.spyOn(persistence.journal, "append");
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Batched burst",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Hello",
    });
    if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "completed",
    );

    const commits = appendedCommits(append);
    expect(commits).toHaveLength(1);
    expect(
      commits[0]?.events?.filter(
        (event) => event.eventName === "thread.text.attempt-response-appended@1",
      ),
    ).toHaveLength(deltas.length - 1);
    // The batch journals ahead of the attempt's own event in the same commit,
    // so the projection sees each reference appended before a whole attempt
    // carries it.
    const names = commits[0]?.events?.map((event) => event.eventName);
    expect(names?.at(-1)).toBe("thread.text.attempt-updated@1");
    const attempt = service.read(created.thread.id).turns[0]?.attempts[0];
    expect(attempt?.responseRefs).toHaveLength(deltas.length);
    expect(attempt?.outcome).toBe("completed");
  });

  it("commits a burst on its own once the batch window has passed", async () => {
    const deltas = ["one ", "two ", "three ", "four ", "five "];
    let ticks = 0;
    const { service, persistence } = openFixture({
      driver: streamedReplyDriver(deltas),
      // Any two deltas sit further apart than the window, so each pair of
      // appended deltas commits on its own instead of folding into the end.
      clock: () => new Date(Date.parse("2026-10-27T12:00:00.000Z") + 1_000 * ticks++).toISOString(),
    });
    const append = vi.spyOn(persistence.journal, "append");
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Windowed burst",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Hello",
    });
    if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "completed",
    );

    const commits = appendedCommits(append);
    expect(commits.map((commit) => commit.events?.length ?? 0)).toEqual([2, 2]);
    expect(
      commits
        .flatMap((commit) => commit.events ?? [])
        .filter((event) => event.eventName === "thread.text.attempt-response-appended@1"),
    ).toHaveLength(deltas.length - 1);
    const attempt = service.read(created.thread.id).turns[0]?.attempts[0];
    expect(attempt?.responseRefs).toHaveLength(deltas.length);
  });
});

describe("FolderlessThreadService streamed delta bodies", () => {
  it("puts the body a delta appended on its frame, and only for subscribers that asked", async () => {
    const { service } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Streaming bodies",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Hello",
    });
    if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "completed",
    );

    const asked = [];
    for await (const frame of service.subscribe(created.thread.id, 0, undefined, {
      contents: true,
    })) {
      asked.push(frame);
    }
    const streaming = asked.filter(
      (frame) =>
        frame.event.kind === "attempt-updated" && frame.event.attempt.outcome === "streaming",
    );
    expect(streaming.map((frame) => frame.contents?.map((content) => content.body))).toEqual([
      ["Fixture response"],
    ]);
    const settled = asked.filter(
      (frame) =>
        frame.event.kind === "attempt-updated" && frame.event.attempt.outcome === "completed",
    );
    expect(settled.length).toBeGreaterThan(0);
    expect(settled.every((frame) => frame.contents === undefined)).toBe(true);

    const plain = [];
    for await (const frame of service.subscribe(created.thread.id, 0)) plain.push(frame);
    expect(plain.length).toBe(asked.length);
    expect(plain.every((frame) => frame.contents === undefined)).toBe(true);
  });

  it("replays a run of streamed deltas to a strict reader as one frame, not one per delta", async () => {
    const deltas = ["one ", "two ", "three ", "four ", "five."];
    const { service } = openFixture({ driver: streamedReplyDriver(deltas) });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Streamed burst",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Hello",
    });
    if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "completed",
    );

    const strict = [];
    for await (const frame of service.subscribe(created.thread.id, 0, undefined, {
      contents: true,
    })) {
      strict.push(frame);
    }
    expect(strict.filter((frame) => frame.event.kind === "attempt-response-appended")).toEqual([]);
    const attempts = strict.flatMap((frame) =>
      frame.event.kind === "attempt-updated" ? [frame.event.attempt] : [],
    );
    expect(attempts.map((attempt) => attempt.outcome)).toEqual([
      "streaming",
      "completed",
      "completed",
    ]);
    expect(attempts.map((attempt) => attempt.responseRefs.length)).toEqual([
      1,
      deltas.length,
      deltas.length,
    ]);

    const optedIn = [];
    for await (const frame of service.subscribe(created.thread.id, 0, undefined, {
      contents: true,
      appended: true,
    })) {
      optedIn.push(frame);
    }
    expect(
      optedIn.flatMap((frame) =>
        frame.event.kind === "attempt-response-appended" ? [frame.contents?.[0]?.body] : [],
      ),
    ).toEqual(deltas.slice(1));
  });
});

describe("FolderlessThreadService tool steps", () => {
  it("journals each tool event as the step it changed and streams it so to a subscriber that asked", async () => {
    const { service, persistence } = openFixture({ driver: toolCallingDriver() });
    const append = vi.spyOn(persistence.journal, "append");
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Tool call",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Hello",
    });
    if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "completed",
    );

    const journaled = append.mock.calls.flatMap(
      ([request]) =>
        (request as { events?: ReadonlyArray<{ eventName: string; payload: unknown }> }).events ??
        [],
    );
    const steps = journaled.filter(
      (event) => event.eventName === "thread.text.attempt-tool-step@1",
    );
    expect(
      steps.map((event) => (event.payload as { toolStep?: { state: string } }).toolStep?.state),
    ).toEqual(["started", "completed"]);
    // A step event carries the one step, never the attempt.
    expect(steps.every((event) => !("attempt" in (event.payload as object)))).toBe(true);
    const completedStep = { toolCallId: "call-1", toolName: "Web search", state: "completed" };
    expect(service.read(created.thread.id).turns[0]?.attempts[0]?.toolSteps).toEqual([
      { ...completedStep, summary: "3 results" },
    ]);

    // A strict reader is never sent the kind: it reads the whole attempt.
    const strict = [];
    for await (const frame of service.subscribe(created.thread.id, 0)) strict.push(frame);
    expect(strict.some((frame) => frame.event.kind === "attempt-tool-step")).toBe(false);
    expect(
      strict.some(
        (frame) =>
          frame.event.kind === "attempt-updated" &&
          frame.event.attempt.toolSteps?.[0]?.state === "completed",
      ),
    ).toBe(true);

    const optedIn = [];
    for await (const frame of service.subscribe(created.thread.id, 0, undefined, {
      toolSteps: true,
    })) {
      optedIn.push(frame);
    }
    expect(
      optedIn.flatMap((frame) =>
        frame.event.kind === "attempt-tool-step" ? [frame.event.toolStep?.state] : [],
      ),
    ).toEqual(["started", "completed"]);
  });
});

describe("FolderlessThreadService tool steps past the limit", () => {
  it("counts the calls that got no row and keeps the count through a projection rebuild", async () => {
    const { service, persistence } = openFixture({
      driver: toolCallingDriver(DEFAULT_THREAD_TOOL_STEPS_PER_TURN + 36),
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Many tool calls",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Hello",
    });
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "completed",
    );

    const kept = () => service.read(created.thread.id).turns[0]?.attempts[0];
    expect(kept()?.toolSteps).toHaveLength(DEFAULT_THREAD_TOOL_STEPS_PER_TURN);
    expect(kept()?.toolStepsTruncated).toBe(true);
    expect(kept()?.toolStepsSkipped).toBe(36);

    rebuildProjection({
      connection: persistence.connection,
      journal: persistence.journal,
      projection: new FolderlessThreadProjection(),
      clock: () => new Date().toISOString(),
    });
    expect(kept()?.toolStepsSkipped).toBe(36);
    expect(kept()?.toolSteps).toHaveLength(DEFAULT_THREAD_TOOL_STEPS_PER_TURN);
  });
});

describe("FolderlessThreadService event stream slices", () => {
  it("streams the work and follow-up frames that journal on their own aggregates, in journal order", async () => {
    const { service } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Slices",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const thread = created.thread;
    await service.execute({
      kind: THREAD_COMMAND.text.addWorkItem,
      threadId: thread.id,
      expectedVersion: 0 as AggregateVersion,
      itemId: "84000000-0000-4000-8000-0000000000e1" as ThreadWorkItemId,
      title: "Review the handoff",
      status: "pending",
      position: 0,
      origin: "user",
    });
    await service.execute({
      kind: THREAD_COMMAND.text.openFollowUp,
      threadId: thread.id,
      expectedVersion: 0 as AggregateVersion,
      triggerSequence: 1,
      reason: "Review the handoff",
      origin: "manual",
    });

    const frames = [];
    for await (const frame of service.subscribe(thread.id, 0)) frames.push(frame);
    const kinds = frames.map((frame) => frame.event.kind);
    expect(kinds).toContain("work-updated");
    expect(kinds).toContain("follow-up-updated");
    const sequences = frames.map((frame) => frame.sequence);
    expect([...sequences].sort((left, right) => left - right)).toEqual(sequences);
    const workItemFrame = frames.find((frame) => frame.event.kind === "work-updated");
    expect(workItemFrame?.event).toMatchObject({
      kind: "work-updated",
      workItem: expect.objectContaining({ id: "84000000-0000-4000-8000-0000000000e1" }),
    });
  });
});

describe("compacting a Chat session", () => {
  it("holds a send while the session is compacted and streams the outcome to subscribers that asked", async () => {
    const { service, contextHarness, fakeDriver } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Compacting",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Hello",
    });
    if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "completed",
    );
    const subject = decodeContextSubjectRef({
      aggregateType: "thread.text",
      aggregateId: String(created.thread.id),
    });
    const compactionId = decodeContextCompactionId("84000000-0000-4000-8000-0000000000c1");
    const executor = {
      kind: "host",
      providerInstanceId: created.thread.providerInstanceId,
      modelId: created.thread.modelId,
    } as const;
    contextHarness.requestCompaction({ subject, compactionId, executor });
    const sendsBefore = fakeDriver.sentTurns.length;

    const version = service.read(created.thread.id).thread.version;
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: version,
        prompt: "Are you there?",
      }),
    ).rejects.toMatchObject({
      failure: {
        category: "waiting",
        message: "This session is being compacted. Send again when it finishes.",
      },
    });
    expect(fakeDriver.sentTurns).toHaveLength(sendsBefore);
    expect(service.read(created.thread.id).turns).toHaveLength(1);

    contextHarness.failCompaction(subject, compactionId, "summary-failed");
    const asked = [];
    for await (const frame of service.subscribe(created.thread.id, 0, undefined, {
      compaction: true,
    })) {
      asked.push(frame);
    }
    expect(asked.filter((frame) => frame.event.kind === "compaction-settled")).toEqual([
      expect.objectContaining({
        threadId: created.thread.id,
        event: {
          kind: "compaction-settled",
          threadId: created.thread.id,
          compaction: expect.objectContaining({
            status: "failed",
            compactionId,
            reason: "summary-failed",
            executor,
          }),
        },
      }),
    ]);
    const plain = [];
    for await (const frame of service.subscribe(created.thread.id, 0)) plain.push(frame);
    expect(plain.some((frame) => frame.event.kind === "compaction-settled")).toBe(false);
    expect(plain.length).toBe(asked.length - 1);

    const resent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: version,
      prompt: "Are you there?",
    });
    expect(resent.kind).toBe("turn-created");
  });
});

describe("resuming a folderless attempt around a compaction", () => {
  async function interruptedAttempt() {
    const fixture = openFixture({ turnOutcome: "interrupted" });
    const { service } = fixture;
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Resume around compaction",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const sent = await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Continue this",
    });
    if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
    await until(
      () => service.read(created.thread.id).turns[0]?.attempts[0]?.outcome === "interrupted",
    );
    const view = service.read(created.thread.id);
    const attempt = view.turns[0]?.attempts[0];
    if (attempt === undefined) throw new Error("Expected an interrupted attempt.");
    const resume = {
      kind: THREAD_COMMAND.text.resumeTurn,
      threadId: created.thread.id,
      expectedVersion: view.thread.version,
      turnId: sent.turn.id,
      attemptId: attempt.id,
    };
    return { ...fixture, created, resume };
  }

  it("holds a resume while the session is compacted", async () => {
    const { service, contextHarness, fakeDriver, created, resume } = await interruptedAttempt();
    contextHarness.requestCompaction({
      subject: decodeContextSubjectRef({
        aggregateType: "thread.text",
        aggregateId: String(created.thread.id),
      }),
      compactionId: decodeContextCompactionId("84000000-0000-4000-8000-0000000000c2"),
      executor: {
        kind: "host",
        providerInstanceId: created.thread.providerInstanceId,
        modelId: created.thread.modelId,
      },
    });

    await expect(service.execute(resume)).rejects.toMatchObject({
      failure: {
        category: "waiting",
        message: "This session is being compacted. Send again when it finishes.",
      },
    });
    expect(fakeDriver.resumeInputs).toEqual([]);
  });

  it("counts a resume as starting while it is prepared, so a compaction cannot slip in", async () => {
    const { service, fakeDriver, created, resume } = await interruptedAttempt();
    const probing = Promise.withResolvers<void>();
    const probe = Promise.withResolvers<ProviderProbeResult>();
    vi.spyOn(fakeDriver.driver, "probe").mockImplementation(() =>
      Effect.promise(async () => {
        probing.resolve();
        return probe.promise;
      }),
    );
    const resumed = service.execute(resume);
    await probing.promise;
    expect(service.isTurnStarting(created.thread.id)).toBe(true);
    probe.resolve(probeFixture());
    await resumed;
    expect(service.isTurnStarting(created.thread.id)).toBe(false);
  });
});

describe("a folderless turn being prepared", () => {
  it("counts as starting until its attempt is journaled, so a compaction cannot slip in before its plan", async () => {
    const { service, fakeDriver } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Preparing",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const probing = Promise.withResolvers<void>();
    const probe = Promise.withResolvers<ProviderProbeResult>();
    vi.spyOn(fakeDriver.driver, "probe").mockImplementation(() =>
      Effect.promise(async () => {
        probing.resolve();
        return probe.promise;
      }),
    );
    expect(service.isTurnStarting(created.thread.id)).toBe(false);
    const send = service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Slow to prepare",
    });
    await probing.promise;
    expect(service.isTurnActive(created.thread.id)).toBe(false);
    expect(service.isTurnStarting(created.thread.id)).toBe(true);

    probe.resolve(probeFixture());
    await send;
    expect(service.isTurnStarting(created.thread.id)).toBe(false);
  });
});

describe("agent result delivery", () => {
  const deliveryRunFor = (
    parentThreadId: string,
    overrides: Record<string, unknown> = {},
  ): AgentRun =>
    decodeAgentRun({
      id: "d1a1b000-0000-4000-8000-000000000001",
      requestId: "d1a1b000-0000-4000-8000-000000000002",
      parentThreadId,
      depth: 0,
      role: "research",
      task: "Summarize the design.",
      creationPosture: "automatic",
      executionKind: "octant-managed",
      lifecycleStatus: "completed",
      authority: {
        filesystem: false,
        shell: false,
        git: false,
        network: true,
        tools: true,
        subagents: false,
        executionPolicy: "plan",
        permissionPersistence: "current-session",
      },
      routingReceipt: {
        executionResolution: {
          providerInstanceId: "d1a1b000-0000-4000-8000-000000000003",
          modelId: "gpt-4o",
          hostId: "local",
          executionPolicy: "plan",
          permissionPersistence: "current-session",
          effectivePermissions: {
            filesystem: false,
            shell: false,
            git: false,
            network: true,
            tools: true,
            subagents: false,
          },
          source: "project-default",
          fallbackChain: ["project-default"],
          downgradeReasons: [],
        },
        selectedExecutionKind: "octant-managed",
        attemptedExecutionKind: "provider-native",
        selectedProviderInstanceId: "d1a1b000-0000-4000-8000-000000000003",
        selectedModelId: "gpt-4o",
        fallbackCandidates: [],
        capabilityDegradations: [],
        contextSnapshotId: "d1a1b000-0000-4000-8000-000000000004",
        effectiveAuthorityDigest: "digest-1",
        usageQuality: "provider-reported",
        hostId: "local",
        mode: "chat",
      },
      workspaceReceipt: { kind: "chat-virtual", mode: "chat" },
      resultAcknowledgement: { required: false, acknowledged: false },
      version: 4,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    });

  it.each(["deleting", "deleted"])(
    "refuses late child content after ordinary Chat deletion reaches %s",
    async (lifecycle) => {
      const { service, persistence } = openFixture();
      const created = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Parent awaiting a child",
      });
      if (created.kind !== "thread-created") throw new Error("Expected thread");
      const run = deliveryRunFor(created.thread.id);
      const connection = persistence.connection;
      const reference = `agent-run:${run.id}:result:1`;
      const recordChildContent = () => {
        writeAgentRunResultText(connection, {
          run,
          reference,
          text: "Private child reply",
          createdAt: now,
        });
        writeAgentRunResultEvidence(connection, {
          run,
          reference,
          createdAt: now,
          evidence: {
            files: { status: "unavailable", items: [], reviewStatus: "unavailable" },
            checks: {
              status: "recorded",
              items: [
                {
                  label: "Tool execution",
                  outcome: "unknown",
                  reference: "child-tool:1",
                  source: "host-recorded",
                  toolExecution: {
                    toolName: "research",
                    requestId: "request-1",
                    isError: false,
                    output: "Private tool output",
                    truncated: false,
                  },
                },
              ],
            },
          },
        });
      };
      const resultIdentity = { runId: run.id, reference };
      recordChildContent();
      expect(readAgentRunResultEvidence(connection, resultIdentity)?.checks.status).toBe(
        "recorded",
      );
      expect(readAgentRunResultText(connection, resultIdentity)).toBe("Private child reply");

      if (lifecycle === "deleting") {
        connection.exec(`
          CREATE TRIGGER fail_deleted_lifecycle_event
          BEFORE INSERT ON event_journal
          WHEN NEW.event_name = 'thread.text.deleted@1'
          BEGIN SELECT RAISE(ABORT, 'deterministic purge interruption'); END;
        `);
      }
      const deletion = service.execute({
        kind: THREAD_COMMAND.text.delete,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
      });
      if (lifecycle === "deleting") {
        await expect(deletion).rejects.toThrow();
        connection.exec("DROP TRIGGER fail_deleted_lifecycle_event");
      } else {
        await expect(deletion).resolves.toMatchObject({ kind: "deleted" });
      }
      expect(
        connection
          .prepare(
            "SELECT lifecycle FROM thread_projection WHERE stream = 'thread.text' AND thread_id = ?",
          )
          .get(String(created.thread.id)),
      ).toEqual({ lifecycle });
      expect(
        connection
          .prepare("SELECT 1 FROM thread_purge_tombstone WHERE thread_id = ?")
          .get(String(created.thread.id)),
      ).toBeUndefined();
      expect(readAgentRunResultEvidence(connection, resultIdentity)).toBeUndefined();
      expect(readAgentRunResultText(connection, resultIdentity)).toBeUndefined();

      recordChildContent();
      expect(readAgentRunResultEvidence(connection, resultIdentity)).toBeUndefined();
      expect(readAgentRunResultText(connection, resultIdentity)).toBeUndefined();
    },
  );

  it("validates all siblings and keeps old group replay separate from a child's next result generation", async () => {
    const runs = new Map<string, AgentRun>();
    const fixture = openFixture({
      agentRuns: { getById: (id) => runs.get(String(id)), resultText: (id) => `Result for ${id}` },
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Parent",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread");
    const first = deliveryRunFor(created.thread.id);
    const second = deliveryRunFor(created.thread.id, {
      id: "d1a1b000-0000-4000-8000-000000000005",
    });
    const third = deliveryRunFor(created.thread.id, { id: "d1a1b000-0000-4000-8000-000000000006" });
    for (const run of [first, second, third]) runs.set(String(run.id), run);
    const command = {
      kind: THREAD_COMMAND.text.deliverAgentResult,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      runId: first.id,
      runIds: [first.id, second.id],
    };
    for (const invalid of [
      deliveryRunFor(String(third.id), { id: second.id }),
      { ...second, lifecycleStatus: "running" as const },
    ]) {
      runs.set(String(second.id), invalid);
      await expect(fixture.service.execute(command)).rejects.toMatchObject({
        failure: { category: "invalid" },
      });
    }
    runs.set(String(second.id), second);
    const delivered = await fixture.service.execute(command);
    expect(delivered).toMatchObject({
      kind: "turn-created",
      turn: { delivery: { kind: "agent-result", runIds: [first.id, second.id] } },
    });
    await until(
      () =>
        fixture.service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "completed",
    );
    runs.set(String(first.id), {
      ...first,
      resultDelivery: { outcome: "delivered", settledAt: first.updatedAt },
    });
    const replayed = await fixture.service.execute({
      ...command,
      runId: second.id,
      runIds: [second.id, third.id],
    });
    expect(replayed).toMatchObject({
      kind: "turn-created",
      turn: { delivery: { runIds: [first.id, second.id] } },
    });
    expect(fixture.service.read(created.thread.id).turns).toHaveLength(1);
    const resumed = { ...first, generation: 2 };
    runs.set(String(first.id), resumed);
    await expect(fixture.service.execute(command)).rejects.toMatchObject({
      failure: { category: "invalid" },
    });
    const newDelivery = {
      kind: "agent-result",
      runId: first.id,
      runGenerations: [{ runId: first.id, generation: 2 }],
    };
    const next = await fixture.service.execute({
      kind: THREAD_COMMAND.text.deliverAgentResult,
      threadId: created.thread.id,
      expectedVersion: fixture.service.read(created.thread.id).thread?.version,
      runId: first.id,
      runGenerations: newDelivery.runGenerations,
    });
    expect(next).toMatchObject({ kind: "turn-created", turn: { delivery: newDelivery } });
    expect(fixture.service.read(created.thread.id).turns).toHaveLength(2);
  });

  it("delivers a finished subagent run's result as a marked turn, once", async () => {
    const runs = new Map<string, AgentRun>();
    const withRuns = openFixture({
      agentRuns: {
        getById: (runId) => runs.get(String(runId)),
        resultText: () => "the subagent's reply",
      },
    });
    const createdOnRuns = await withRuns.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Parent",
    });
    if (createdOnRuns.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const thread = createdOnRuns.thread;
    const run = deliveryRunFor(thread.id);
    runs.set(String(run.id), run);

    const delivered = await withRuns.service.execute({
      kind: THREAD_COMMAND.text.deliverAgentResult,
      threadId: thread.id,
      expectedVersion: thread.version,
      runId: run.id,
    });
    if (delivered.kind !== "turn-created") throw new Error("Expected turn-created result.");
    expect(delivered.turn.delivery).toEqual({ kind: "agent-result", runId: run.id });
    const sent = withRuns.fakeDriver.sentTurns[0];
    expect(sent?.prompt).toContain("A subagent you delegated has finished.");
    expect(sent?.prompt).toContain("the subagent's reply");

    const refreshed = withRuns.service.read(thread.id).thread;
    const replayed = await withRuns.service.execute({
      kind: THREAD_COMMAND.text.deliverAgentResult,
      threadId: thread.id,
      expectedVersion: refreshed?.version ?? thread.version,
      runId: run.id,
    });
    if (replayed.kind !== "turn-created") throw new Error("Expected turn-created result.");
    expect(replayed.turn.id).toEqual(delivered.turn.id);
    expect(withRuns.service.read(thread.id).turns).toHaveLength(1);
  });

  it("words the result of an agent the person started from a side task as that, not as a delegation", async () => {
    const runs = new Map<string, AgentRun>();
    const withRuns = openFixture({
      agentRuns: {
        getById: (runId) => runs.get(String(runId)),
        resultText: () => "the agent's reply",
        startedFromSideTask: (run) => runs.has(String(run.id)),
      },
    });
    const created = await withRuns.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Parent",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const run = deliveryRunFor(created.thread.id);
    runs.set(String(run.id), run);

    const delivered = await withRuns.service.execute({
      kind: THREAD_COMMAND.text.deliverAgentResult,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      runId: run.id,
    });
    expect(delivered).toMatchObject({ kind: "turn-created" });
    const sent = withRuns.fakeDriver.sentTurns[0];
    expect(sent?.prompt).toContain(
      "An agent the person started from a side task you offered has finished.",
    );
    expect(sent?.prompt).not.toContain("A subagent you delegated");
    expect(sent?.prompt).toContain("the agent's reply");
  });

  it("delivers a child's result to a Chat parent that has already answered a turn", async () => {
    const runs = new Map<string, AgentRun>();
    const fixture = openFixture({
      agentRuns: {
        getById: (runId) => runs.get(String(runId)),
        resultText: () => "the subagent's reply",
      },
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Parent",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "Delegate a check",
    });
    await until(
      () =>
        fixture.service.read(created.thread.id).turns[0]?.attempts.at(-1)?.outcome === "completed",
    );
    const run = deliveryRunFor(created.thread.id);
    runs.set(String(run.id), run);
    const port = createFolderlessAgentResultDeliveryPort({
      readThread: (threadId) => fixture.persistence.readThreadWithoutFolder(threadId),
      chat: fixture.service,
    });

    await expect(port.dispatch([run])).resolves.toMatchObject({
      kind: "dispatched",
      runIds: [run.id],
    });
    expect(fixture.service.read(created.thread.id).turns).toHaveLength(2);
  });

  it("keeps a child's result for a Chat parent while Octant Harness is off, and delivers it once it is on", async () => {
    const runs = new Map<string, AgentRun>();
    const octantHarness = { current: false };
    const fixture = openFixture({
      octantHarness,
      agentRuns: {
        getById: (runId) => runs.get(String(runId)),
        resultText: () => "the subagent's reply",
      },
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Parent",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const run = deliveryRunFor(created.thread.id);
    runs.set(String(run.id), run);
    const port = holdWhileHarnessOff(
      createFolderlessAgentResultDeliveryPort({
        readThread: (threadId) => fixture.persistence.readThreadWithoutFolder(threadId),
        chat: fixture.service,
      }),
    );

    await expect(port.dispatch([run])).resolves.toEqual({
      kind: "deferred",
      detail: OCTANT_HARNESS_OFF_MESSAGE,
    });
    expect(fixture.service.read(created.thread.id).turns).toHaveLength(0);

    octantHarness.current = true;
    await expect(port.dispatch([run])).resolves.toMatchObject({ kind: "dispatched" });
  });

  it("keeps a child's result owed when Octant Harness goes off while its Chat turn is prepared", async () => {
    const runs = new Map<string, AgentRun>();
    const octantHarness = { current: true };
    const fixture = openFixture({
      octantHarness,
      agentRuns: {
        getById: (runId) => runs.get(String(runId)),
        resultText: () => "the subagent's reply",
      },
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Parent",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const run = deliveryRunFor(created.thread.id);
    runs.set(String(run.id), run);
    const port = holdWhileHarnessOff(
      createFolderlessAgentResultDeliveryPort({
        readThread: (threadId) => fixture.persistence.readThreadWithoutFolder(threadId),
        chat: fixture.service,
      }),
    );
    // Planned after the turn's endpoint was probed, which asked the switch.
    const planTurn = fixture.contextHarness.planTurn.bind(fixture.contextHarness);
    vi.spyOn(fixture.contextHarness, "planTurn").mockImplementationOnce((input) => {
      octantHarness.current = false;
      return planTurn(input);
    });

    await expect(port.dispatch([run])).resolves.toEqual({
      kind: "deferred",
      detail: OCTANT_HARNESS_OFF_MESSAGE,
    });
    expect(fixture.service.read(created.thread.id).turns).toHaveLength(0);
    expect(fixture.fakeDriver.sentTurns).toHaveLength(0);

    octantHarness.current = true;
    await expect(port.dispatch([run])).resolves.toMatchObject({ kind: "dispatched" });
  });

  it("says once in the conversation that a child's result waits for a model in the pool", async () => {
    const runs = new Map<string, AgentRun>();
    const octantHarness = { current: true };
    const fixture = openFixture({
      octantHarness,
      agentRuns: {
        getById: (runId) => runs.get(String(runId)),
        resultText: () => "the subagent's reply",
      },
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Parent",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    // Every model of the pool is on an endpoint.
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.selectMultiModelPool,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      pool: {
        candidates: ["model-a", "model-b"].map((modelId) => ({
          hostId: "local",
          providerInstanceId: ids.provider,
          modelId,
        })),
        mixedVendorEnabled: false,
        fallbackAllowed: false,
        higherCostFallbackAllowed: false,
      },
    });
    const run = deliveryRunFor(created.thread.id);
    runs.set(String(run.id), run);
    const port = createFolderlessAgentResultDeliveryPort({
      readThread: (threadId) => fixture.persistence.readThreadWithoutFolder(threadId),
      chat: fixture.service,
    });

    const receipts = () =>
      (fixture.service.read(created.thread.id).routeDecisions ?? [])
        .map(({ decision }) => decision.kind)
        .toSorted();

    octantHarness.current = false;
    const deferred = { kind: "deferred", detail: OCTANT_HARNESS_OFF_POOL_MESSAGE };
    await expect(port.dispatch([run])).resolves.toEqual(deferred);
    await expect(port.dispatch([run])).resolves.toEqual(deferred);
    expect(receipts()).toEqual(["waiting"]);

    octantHarness.current = true;
    await expect(port.dispatch([run])).resolves.toMatchObject({ kind: "dispatched" });
    expect(receipts()).toEqual(["selected", "waiting"]);
  });

  it("delivers a child's result on Chat's fallback while Octant Harness keeps the parent's own account back", async () => {
    const fallbackProvider = "84000000-0000-4000-8000-000000000007";
    const runs = new Map<string, AgentRun>();
    const fixture = openFixture({
      octantHarness: { current: false },
      driverKindFor: (id) => (id === fallbackProvider ? "codex" : "openai-compatible"),
      probeFor: (providerInstanceId) =>
        providerInstanceId === fallbackProvider
          ? probeFixture({ instanceId: decodeProviderInstanceId(fallbackProvider) })
          : undefined,
      settings: {
        ...settings(),
        providerFallback: { providerInstanceId: fallbackProvider, modelId: "model-a" },
      } as FolderlessSettings,
      agentRuns: {
        getById: (runId) => runs.get(String(runId)),
        resultText: () => "the subagent's reply",
      },
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Parent",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const run = deliveryRunFor(created.thread.id);
    runs.set(String(run.id), run);
    const port = holdWhileHarnessOff(
      createFolderlessAgentResultDeliveryPort({
        readThread: (threadId) => fixture.persistence.readThreadWithoutFolder(threadId),
        chat: fixture.service,
      }),
    );

    await expect(port.dispatch([run])).resolves.toMatchObject({ kind: "dispatched" });
    expect(fixture.service.read(created.thread.id).turns[0]?.attempts[0]?.providerInstanceId).toBe(
      fallbackProvider,
    );
  });

  it("delivers a side-task child's completed Chat reply to its parent's provider exactly once", async () => {
    let reports: SideTaskReportStore;
    let detection: ReturnType<typeof createSideTaskReportDetection>;
    const fixture = openFixture({
      sideTaskReports: {
        reportsForParent: (id) => reports.reportsForParent(id),
        recordIngestion: () => true,
      },
      nativeHarness: {
        contextFor: () => [],
        turnStarted: () => undefined,
        turnCompleted: async (input) => detection.turnCompleted(input),
        turnEnded: (scope, turn) => {
          if (turn !== undefined) detection.turnEnded(scope.threadId, turn);
        },
      },
    });
    const create = async (title: string) => {
      const result = await fixture.service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title,
      });
      if (result.kind !== "thread-created") throw new Error("Expected a text thread.");
      return result.thread;
    };
    let parent = await create("Parent");
    const child = await create("Child");
    // The person hid the parent until later; a report runs under that snooze.
    const snoozed = await fixture.service.execute({
      kind: THREAD_COMMAND.text.snooze,
      threadId: parent.id,
      expectedVersion: parent.version,
      until: "2099-01-01T00:00:00.000Z",
    });
    if (snoozed.kind !== "thread-updated") throw new Error("Expected the snoozed thread.");
    parent = snoozed.thread;
    reports = new SideTaskReportStore({
      journal: fixture.persistence.journal,
      uuid: () => crypto.randomUUID(),
      clock: () => now,
      actor: decodeEventActor({ kind: "local-user", actorId: ids.actor }),
    });
    detection = createSideTaskReportDetection({
      parentOf: (id) => (id === child.id ? parent.id : undefined),
      offerFor: () => ({ title: "Fix stale install docs", mode: "chat" }),
      reports,
      now: () => now,
    });
    const chat = createFolderlessSideTaskReportDeliveryPort({
      readThread: (id) => fixture.service.read(id).thread,
      readThreadView: (id) => fixture.service.read(id),
      chat: fixture.service,
    });
    const service = new SideTaskReportDeliveryService({
      reports,
      journal: fixture.persistence.journal,
      ports: { chat, work: chat, code: chat },
      childDeleted: () => false,
      clock: () => new Date(now),
    });
    const unsubscribe = fixture.persistence.journal.subscribeCommitted((append) =>
      service.onCommittedAppend(append),
    );
    try {
      service.start();
      await fixture.service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: child.id,
        expectedVersion: child.version,
        prompt: "Check the docs.",
      });
      await until(() => reports.reportsForParent(parent.id)[0]?.state === "delivered");
      const reportId = reports.reportsForParent(parent.id)[0]?.report.reportId;
      const delivery = fixture.service.read(parent.id).turns[0];
      expect(delivery?.delivery).toEqual({ kind: "side-task-report", reportIds: [reportId] });
      expect(fixture.service.read(parent.id).thread.snooze).toEqual(parent.snooze);
      expect(fixture.fakeDriver.sentTurns[1]?.prompt).toContain('"text":"Fixture response"');
      const replay = {
        kind: THREAD_COMMAND.text.deliverSideTaskReport,
        threadId: parent.id,
        expectedVersion: parent.version,
        reportIds: [reportId],
      };
      await expect(fixture.service.execute(replay)).resolves.toMatchObject({
        kind: "turn-created",
        turn: { id: delivery?.id },
      });
      await expect(
        fixture.service.execute(replay, { windowId: decodeWindowId(ids.actor) }),
      ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
      expect(fixture.service.read(parent.id).turns).toHaveLength(1);
      fixture.service.noteReportTurnFailed(parent.id);
      expect(fixture.service.read(parent.id).thread).not.toHaveProperty("snooze");
    } finally {
      unsubscribe();
      service.stop();
    }
  });

  it("marks a Chat parent as having read a side-task report only once it takes the report, and before its provider does", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const order: string[] = [];
    const driver = {
      acquire: () =>
        Effect.sync(() => {
          const queue = Effect.runSync(Queue.unbounded<never>());
          return {
            subscribe: Effect.succeed(Stream.fromQueue(queue)),
            start: (input: { readonly sessionId: string }) =>
              Effect.succeed({ sessionId: input.sessionId }),
            send: (input: { readonly sessionId: string }) =>
              Effect.gen(function* () {
                const emit = (event: Record<string, unknown>) =>
                  Queue.offer(queue, { sessionId: input.sessionId, ...event } as never);
                order.push("provider");
                yield* Effect.promise(() => gate);
                yield* emit({ kind: "text-delta", text: "Done." });
                yield* emit({ kind: "usage", inputTokens: 10, outputTokens: 5 });
                yield* emit({ kind: "completed" });
              }),
            interrupt: () => Effect.void,
            stop: () => Effect.void,
            answerApproval: () => Effect.void,
            answerUserInput: () => Effect.void,
            answerTool: () => Effect.void,
          };
        }),
    } as unknown as ProviderDriver;
    let parentThreadId = "";
    let recorded = true;
    const reportId = "00000000-0000-4000-8000-0000000000d2";
    const fixture = openFixture({
      driver,
      sideTaskReports: {
        reportsForParent: () => [
          {
            childThreadId: "00000000-0000-4000-8000-0000000000d3",
            state: "owed",
            report: decodeSideTaskReportOwed({
              reportId,
              parentThreadId,
              parentMode: "chat",
              title: "Fix stale install docs",
              outcome: "completed",
              text: "The docs are updated.",
              endedAt: now,
              owedAt: now,
            }),
          },
        ],
        recordIngestion: () => {
          order.push("marked");
          return recorded;
        },
      },
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Parent",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const parentId = created.thread.id;
    parentThreadId = String(parentId);
    const deliver = () =>
      fixture.service.execute({
        kind: THREAD_COMMAND.text.deliverSideTaskReport,
        threadId: parentId,
        expectedVersion: fixture.service.read(parentId).thread?.version,
        reportIds: [reportId],
      });
    const sending = fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: parentId,
      expectedVersion: created.thread.version,
      prompt: "Check the docs.",
    });
    await until(() => order.includes("provider"));
    await expect(deliver()).rejects.toMatchObject({ failure: { category: "waiting" } });
    expect(order).toEqual(["provider"]);

    release();
    await sending;
    await until(
      () => fixture.service.read(parentId).turns[0]?.attempts.at(-1)?.outcome === "completed",
    );
    recorded = false;
    await expect(deliver()).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(fixture.service.read(parentId).turns).toHaveLength(1);

    recorded = true;
    await deliver();
    expect(order).toEqual(["provider", "marked", "marked", "provider"]);
  });

  it("wakes a Chat parent for its helper's question only from the host, and only while it waits", async () => {
    const ownQuestion = "00000000-0000-4000-8000-0000000000e1";
    let waiting = true;
    const pending = vi.fn(
      (_threadId: string, requests: ReadonlyArray<{ readonly requestId: string }>) =>
        waiting && requests.every((request) => String(request.requestId) === ownQuestion),
    );
    const fixture = openFixture({
      helperQuestions: {
        pending,
        markRead: () => true,
        note: () => "A helper you started waits on a question.",
      },
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Parent",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const wake = (requestId: string) => ({
      kind: THREAD_COMMAND.text.deliverHelperQuestion,
      threadId: created.thread.id,
      expectedVersion: fixture.service.read(created.thread.id).thread.version,
      requests: [{ runId: "00000000-0000-4000-8000-0000000000e9", requestId }],
    });

    await expect(
      fixture.service.execute(wake(ownQuestion), { windowId: decodeWindowId(ids.actor) }),
    ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
    expect(pending).not.toHaveBeenCalled();
    await expect(
      fixture.service.execute(wake("00000000-0000-4000-8000-0000000000e2")),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.service.read(created.thread.id).turns).toHaveLength(0);

    const woken = await fixture.service.execute(wake(ownQuestion));
    expect(woken).toMatchObject({
      kind: "turn-created",
      turn: { delivery: { kind: "helper-question" } },
    });
    // A retry answers the turn already journaled, even once the question settled.
    waiting = false;
    await expect(fixture.service.execute(wake(ownQuestion))).resolves.toMatchObject({
      kind: "turn-created",
      turn: { id: woken.kind === "turn-created" ? woken.turn.id : undefined },
    });
  });

  it("holds a helper's question while its Chat parent is marked Done, and marks the parent only just before the wake journals", async () => {
    const question = "00000000-0000-4000-8000-0000000000e3";
    const order: string[] = [];
    let marks = false;
    const fixture = openFixture({
      helperQuestions: {
        pending: () => true,
        markRead: () => {
          order.push("marked");
          return marks;
        },
        note: () => {
          order.push("composed");
          return "A helper you started waits on a question.";
        },
      },
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Parent",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const threadId = created.thread.id;
    const wake = () =>
      fixture.service.execute({
        kind: THREAD_COMMAND.text.deliverHelperQuestion,
        threadId,
        expectedVersion: fixture.service.read(threadId).thread.version,
        requests: [{ runId: "00000000-0000-4000-8000-0000000000e9", requestId: question }],
      });

    await fixture.service.execute({
      kind: THREAD_COMMAND.text.complete,
      threadId,
      expectedVersion: fixture.service.read(threadId).thread.version,
    });
    await expect(wake()).rejects.toMatchObject({ failure: { category: "waiting" } });
    expect(order).toEqual([]);
    expect(fixture.service.read(threadId).thread.completedAt).toBe(now);

    await fixture.service.execute({
      kind: THREAD_COMMAND.text.reopen,
      threadId,
      expectedVersion: fixture.service.read(threadId).thread.version,
    });
    await expect(wake()).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(fixture.service.read(threadId).turns).toHaveLength(0);

    marks = true;
    await expect(wake()).resolves.toMatchObject({ kind: "turn-created" });
    expect(order).toEqual(["composed", "marked", "composed", "marked"]);
  });

  it("refuses a side-task report delivery the journaled entries do not owe", async () => {
    const fixture = openFixture({
      sideTaskReports: { reportsForParent: () => [], recordIngestion: () => true },
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Parent",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    await expect(
      fixture.service.execute({
        kind: THREAD_COMMAND.text.deliverSideTaskReport,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        reportIds: ["00000000-0000-4000-8000-0000000000d1"],
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
  });

  it("refuses a delivery that names a run the thread never owned or an unfinished run", async () => {
    const { service } = openFixture({
      agentRuns: {
        getById: () => undefined,
        resultText: () => undefined,
      },
    });
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Parent",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.deliverAgentResult,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        runId: "d1a1b000-0000-4000-8000-000000000001",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });

    const unfinished = deliveryRunFor(created.thread.id, { lifecycleStatus: "running" });
    const withRuns = openFixture({
      agentRuns: {
        getById: (runId) => (String(runId) === String(unfinished.id) ? unfinished : undefined),
        resultText: () => "reply",
      },
    });
    const second = await withRuns.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Parent",
    });
    if (second.kind !== "thread-created") throw new Error("Expected thread-created result.");
    await expect(
      withRuns.service.execute({
        kind: THREAD_COMMAND.text.deliverAgentResult,
        threadId: second.thread.id,
        expectedVersion: second.thread.version,
        runId: unfinished.id,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(withRuns.service.read(second.thread.id).turns).toHaveLength(0);
  });
});

describe("a text thread made from a thread marked with outside content", () => {
  const windowId = "84000000-0000-4000-8000-0000000000f0" as WindowId;

  /** A source thread with one answered turn, ready to branch from. */
  async function sourceWithTurn(fixture: ReturnType<typeof openFixture>) {
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Source",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const sent = await fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: fixture.service.read(created.thread.id).thread.version,
      prompt: "Read this page",
    });
    if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
    return { sourceId: created.thread.id, turnId: sent.turn.id };
  }

  function markThread(fixture: ReturnType<typeof openFixture>, threadId: ThreadId) {
    return fixture.ingestions.record({
      threadId,
      provenance: { origin: "tool-result", sourceLabel: "web-fetch" },
      contentReference: "web-fetch-page-1",
      correlationId: crypto.randomUUID(),
      authorized: true,
    });
  }

  const marked = (fixture: ReturnType<typeof openFixture>, threadId: string) =>
    readThreadExternalContentTaint(fixture.persistence.connection, threadId)
      .externalContentIngested;

  const marks = (fixture: ReturnType<typeof openFixture>, threadId: string) =>
    fixture.persistence.journal.replayAggregate({
      aggregateType: THREAD_EXTERNAL_CONTENT_AGGREGATE,
      aggregateId: threadId,
      afterVersion: 0,
      limit: 100,
    });

  const eventOrder = (fixture: ReturnType<typeof openFixture>) =>
    (
      fixture.persistence.connection
        .prepare("SELECT event_name, aggregate_id FROM event_journal ORDER BY global_sequence")
        .all() as ReadonlyArray<{ readonly event_name: string; readonly aggregate_id: string }>
    ).map((row) => `${row.event_name} ${row.aggregate_id}`);

  async function branch(
    fixture: ReturnType<typeof openFixture>,
    source: Awaited<ReturnType<typeof sourceWithTurn>>,
    branchThreadId: ThreadId,
  ) {
    return fixture.service.execute({
      kind: THREAD_COMMAND.text.branch,
      threadId: source.sourceId,
      expectedVersion: fixture.service.read(source.sourceId).thread.version,
      turnId: source.turnId,
      title: "Second direction",
      branchThreadId,
    });
  }

  const branchThreadId = "84000000-0000-4000-8000-0000000000c1" as ThreadId;

  it("marks a branch before the branch exists, naming the thread and turn it came from", async () => {
    const fixture = openFixture();
    const source = await sourceWithTurn(fixture);
    expect(markThread(fixture, source.sourceId)).toMatchObject({ kind: "recorded" });

    await expect(branch(fixture, source, branchThreadId)).resolves.toMatchObject({
      kind: "thread-created",
    });

    expect(marked(fixture, String(branchThreadId))).toBe(true);
    expect(marks(fixture, String(branchThreadId)).map((event) => event.payload)).toEqual([
      {
        threadId: branchThreadId,
        correlationId: expect.any(String),
        provenance: { origin: "external-content", sourceLabel: "chat-branch" },
        contentReference: `chat-branch-${source.sourceId}-${source.turnId}`,
      },
    ]);
    // There is no moment at which the branch is journaled and its mark is not.
    const order = eventOrder(fixture);
    expect(order.indexOf(`thread.external-content-ingested@1 ${branchThreadId}`)).toBeLessThan(
      order.indexOf(`thread.created@1 ${branchThreadId}`),
    );
    expect(order.indexOf(`thread.created@1 ${branchThreadId}`)).toBeGreaterThan(-1);
  });

  it("marks a thread restored from a marked thread's turn", async () => {
    const fixture = openFixture();
    const source = await sourceWithTurn(fixture);
    markThread(fixture, source.sourceId);
    const restore = createCheckpointFolderlessPort({
      readThreadWithoutFolder: (id) => fixture.service.read(id).thread,
      readFolderlessThreadView: (id) => fixture.service.read(id),
      readProject: () => undefined,
      execute: (command) => fixture.service.execute(command),
    });

    const restored = await restore.branch({
      authenticatedWindowId: windowId,
      threadId: source.sourceId,
      turnId: source.turnId,
      title: "Source (restored)",
    });
    if (restored.status !== "created") throw new Error("Expected a restored thread.");

    expect(marked(fixture, String(restored.threadId))).toBe(true);
    expect(marks(fixture, String(restored.threadId))[0]?.payload).toMatchObject({
      provenance: { origin: "external-content", sourceLabel: "chat-branch" },
      contentReference: `chat-branch-${source.sourceId}-${source.turnId}`,
    });
  });

  it("leaves a branch of an unmarked thread unmarked", async () => {
    const fixture = openFixture();
    const source = await sourceWithTurn(fixture);

    await branch(fixture, source, branchThreadId);

    expect(marked(fixture, String(branchThreadId))).toBe(false);
    expect(marks(fixture, String(branchThreadId))).toEqual([]);
  });

  it("leaves a branch unmarked when a person cleared the source before branching it", async () => {
    const fixture = openFixture();
    const source = await sourceWithTurn(fixture);
    markThread(fixture, source.sourceId);
    const clears = new ExternalContentClearStore({
      journal: fixture.persistence.journal,
      connection: fixture.persistence.connection,
      uuid: () => crypto.randomUUID(),
      clock: () => now,
      actor: Schema.decodeUnknownSync(EventActor)({ kind: "local-user", actorId: ids.actor }),
    });
    expect(
      clears.clear({
        threadId: source.sourceId,
        windowId,
        expectedVersion: clears.read(String(source.sourceId)).version,
        principal: "local-window",
        turn: "idle",
      }),
    ).toMatchObject({ kind: "cleared" });

    await branch(fixture, source, branchThreadId);

    expect(marked(fixture, String(branchThreadId))).toBe(false);
  });

  it("keeps the branch's mark through a replay and erases it with the branch's purge", async () => {
    const fixture = openFixture();
    const source = await sourceWithTurn(fixture);
    markThread(fixture, source.sourceId);
    await branch(fixture, source, branchThreadId);

    rebuildProjection({
      connection: fixture.persistence.connection,
      journal: fixture.persistence.journal,
      projection: new ExternalContentTaintProjection(),
      clock: () => now,
    });
    expect(marked(fixture, String(branchThreadId))).toBe(true);

    erasePurgedThread({
      connection: fixture.persistence.connection,
      mode: "chat",
      threadId: decodeThreadRetentionThreadId(String(branchThreadId)),
    });
    expect(marked(fixture, String(branchThreadId))).toBe(false);
    expect(marks(fixture, String(branchThreadId))).toEqual([]);
    // The source keeps its own mark.
    expect(marked(fixture, String(source.sourceId))).toBe(true);
  });

  it("refuses the branch, and creates nothing, when its mark cannot be journaled", async () => {
    for (const record of [
      () => ({ kind: "refused", reason: "malformed" }) as const,
      () => {
        throw new Error("journal unavailable");
      },
    ]) {
      const fixture = openFixture({ recordExternalContentIngestion: record });
      const source = await sourceWithTurn(fixture);
      markThread(fixture, source.sourceId);

      await expect(branch(fixture, source, branchThreadId)).rejects.toMatchObject({
        failure: { category: "unavailable", message: expect.stringContaining("outside content") },
      });
      expect(() => fixture.service.read(branchThreadId)).toThrow(FolderlessThreadServiceError);
      expect(eventOrder(fixture).some((event) => event.endsWith(String(branchThreadId)))).toBe(
        false,
      );
    }
  });

  it("leaves no mark on a branch whose creation fails after the mark", async () => {
    const fixture = openFixture();
    const source = await sourceWithTurn(fixture);
    markThread(fixture, source.sourceId);
    const journal = fixture.persistence.journal;
    const append = journal.append.bind(journal);
    vi.spyOn(journal, "append").mockImplementation((request, options) => {
      const appended = JSON.stringify(request);
      if (
        appended.includes('"eventName":"thread.created@1"') &&
        appended.includes(`"aggregateId":"${branchThreadId}"`)
      ) {
        throw new Error("disk full");
      }
      return append(request, options);
    });

    await expect(branch(fixture, source, branchThreadId)).rejects.toThrow();
    vi.mocked(journal.append).mockRestore();

    expect(marked(fixture, String(branchThreadId))).toBe(false);
    expect(marks(fixture, String(branchThreadId))).toEqual([]);
    expect(marked(fixture, String(source.sourceId))).toBe(true);
  });

  describe("a follow-up suggested on a marked thread", () => {
    const followUpThreadId = "84000000-0000-4000-8000-0000000000c2";

    function followUp(fixture: ReturnType<typeof openFixture>, sourceId: ThreadId) {
      return createFollowUp(
        {
          chat: fixture.service,
          work: {
            execute: () => {
              throw new Error("Work is not part of this test.");
            },
          },
          code: undefined,
          readThreadWithCheckout: () => undefined,
          readProject: () => undefined,
          isMarkedWithOutsideContent: (threadId) => marked(fixture, threadId),
          hostId: "local" as HostId,
          uuid: () => followUpThreadId,
          clock: () => now,
        },
        {
          windowId: String(windowId),
          view: {
            threadId: String(sourceId),
            mode: "chat",
            suggestedBy: { providerInstanceId: ids.provider, modelId: "model-a" },
          } as never,
          creation: { kind: "new-thread", mode: "chat", title: "Next step" },
        },
      );
    }

    it("starts marked, its mark before the thread, and keeps it through a replay until its purge", async () => {
      const fixture = openFixture();
      const source = await sourceWithTurn(fixture);
      markThread(fixture, source.sourceId);

      await expect(followUp(fixture, source.sourceId)).resolves.toMatchObject({
        kind: "created",
      });

      expect(marks(fixture, followUpThreadId).map((event) => event.payload)).toEqual([
        {
          threadId: followUpThreadId,
          correlationId: expect.any(String),
          provenance: { origin: "external-content", sourceLabel: "follow-up" },
          contentReference: `follow-up-${source.sourceId}-${followUpThreadId}`,
        },
      ]);
      const order = eventOrder(fixture);
      expect(order.indexOf(`thread.external-content-ingested@1 ${followUpThreadId}`)).toBeLessThan(
        order.indexOf(`thread.created@1 ${followUpThreadId}`),
      );

      rebuildProjection({
        connection: fixture.persistence.connection,
        journal: fixture.persistence.journal,
        projection: new ExternalContentTaintProjection(),
        clock: () => now,
      });
      expect(marked(fixture, followUpThreadId)).toBe(true);

      erasePurgedThread({
        connection: fixture.persistence.connection,
        mode: "chat",
        threadId: decodeThreadRetentionThreadId(followUpThreadId),
      });
      expect(marked(fixture, followUpThreadId)).toBe(false);
      expect(marked(fixture, String(source.sourceId))).toBe(true);
    });

    it("starts unmarked when the thread that suggested it is unmarked", async () => {
      const fixture = openFixture();
      const source = await sourceWithTurn(fixture);

      await expect(followUp(fixture, source.sourceId)).resolves.toMatchObject({
        kind: "created",
      });

      expect(marked(fixture, followUpThreadId)).toBe(false);
      expect(marks(fixture, followUpThreadId)).toEqual([]);
    });

    it("is refused, and creates nothing, when its mark cannot be journaled", async () => {
      const fixture = openFixture({
        recordExternalContentIngestion: () => ({ kind: "refused", reason: "malformed" }),
      });
      const source = await sourceWithTurn(fixture);
      markThread(fixture, source.sourceId);

      await expect(followUp(fixture, source.sourceId)).resolves.toEqual({
        kind: "refused",
        message: expect.stringContaining("outside content"),
      });
      expect(eventOrder(fixture).some((event) => event.endsWith(followUpThreadId))).toBe(false);
    });
  });
});

describe("handing a folderless conversation to a new provider session", () => {
  const native = ids.provider;
  const otherNative = "84000000-0000-4000-8000-0000000000a1";
  const hosted = "84000000-0000-4000-8000-0000000000a2";
  const ownsConversation = (providerInstanceId: string) =>
    providerInstanceId === native || providerInstanceId === otherNative;
  /** Every instance probes as ready under its own id, as a switched thread's new provider does. */
  const openMoving = (options: Parameters<typeof openFixture>[0]) =>
    openFixture({
      probeFor: (providerInstanceId) =>
        probeFixture({ instanceId: decodeProviderInstanceId(providerInstanceId) }),
      ...options,
    });

  /** A thread with one answered turn on the first provider, ready to move. */
  async function answeredThread(
    fixture: ReturnType<typeof openFixture>,
    options?: { readonly projectId?: string; readonly originalDocument?: Uint8Array },
  ) {
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Moving conversation",
      ...(options?.projectId === undefined ? {} : { projectId: options.projectId }),
    } as never);
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const upload =
      options?.originalDocument === undefined
        ? undefined
        : await fixture.service.uploadAttachment({
            threadId: created.thread.id,
            attachmentId: decodeFolderlessAttachmentId(ids.attachment),
            displayName: "Original.txt",
            mediaType: "text/plain",
            bytes: options.originalDocument,
          });
    const sent = await fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: fixture.service.read(created.thread.id).thread.version,
      prompt: "Remember the walrus",
      ...(upload === undefined ? {} : { attachmentIds: [upload.id] }),
    });
    if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
    return created.thread.id;
  }

  it("reads the original attachment from the saved host layout after reopening a thread", async () => {
    const first = openMoving({ attachmentSubdirectory: "chat" });
    const bytes = new TextEncoder().encode("Original saved document");
    const threadId = await answeredThread(first, { originalDocument: bytes });
    first.connection.close();

    const reopened = openMoving({
      reopenDirectory: first.dataDirectory,
      attachmentSubdirectory: "chat",
    });
    try {
      const source = conversationInputSource(reopened.persistence, new FolderThreadProjection());
      const [attachment] = reopened.service.read(threadId).attachments;
      if (attachment?.status !== "finalized") throw new Error("Expected a saved attachment.");
      const reference = {
        source: { mode: "chat", threadId, attachmentId: attachment.id },
        mediaType: attachment.mediaType,
        displayName: attachment.displayName,
        byteLength: attachment.byteLength,
        digest: attachment.digest,
      } as const;
      expect(source.size(reference)).toBe(bytes.byteLength);
      expect(await source.read(reference)).toEqual(bytes);
    } finally {
      reopened.connection.close();
    }
  });

  async function moveTo(
    fixture: ReturnType<typeof openFixture>,
    threadId: ThreadId,
    providerInstanceId: string,
  ) {
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.changeProvider,
      threadId,
      expectedVersion: fixture.service.read(threadId).thread.version,
      providerInstanceId,
      modelId: "model-a",
    });
  }

  const sendFollowUp = (
    fixture: ReturnType<typeof openFixture>,
    threadId: ThreadId,
    prompt = "Continue",
  ) =>
    fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId,
      expectedVersion: fixture.service.read(threadId).thread.version,
      prompt,
    });

  const lastAttempt = (fixture: ReturnType<typeof openFixture>, threadId: ThreadId) =>
    fixture.service.read(threadId).turns.at(-1)?.attempts.at(-1);

  it("sends a follow-up without the host-run Canvas when the saved session's tools lack it, rather than failing for a handoff no one can choose", async () => {
    const canvas = vi.fn(() => ({
      definitions: [{ name: "octant_canvas", inputSchema: { type: "object" } }],
      execute: async () => ({ result: {} }),
      close: vi.fn(async () => undefined),
    }));
    const fixture = openMoving({
      nativeConversation: true,
      // A fixed catalog recorded before the Canvas existed: only adding it
      // needs a handoff.
      toolCatalogContinuation: ({ tools }) =>
        tools.some((tool) => tool.name === "octant_canvas") ? "handoff-required" : "unchanged",
      resolveHostRunTools: canvas,
    });
    const threadId = await answeredThread(fixture);
    await fixture.service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId,
        expectedVersion: fixture.service.read(threadId).thread.version,
        prompt: "Scheduled follow-up",
      },
      { hostRun: true },
    );
    expect(fixture.service.read(threadId).turns).toHaveLength(2);
    expect(fixture.fakeDriver.sentTurns.at(-1)?.tools.map(({ name }) => name)).not.toContain(
      "octant_canvas",
    );
    // The saved session is resumed, not replaced by a handed-over one.
    expect(fixture.fakeDriver.startedSessionIds).toHaveLength(1);
    expect(lastAttempt(fixture, threadId)?.handoff).toBeUndefined();
    expect(canvas.mock.results[0]?.value.close).toHaveBeenCalled();

    // A person's own send keeps the explicit choice: no window-less hostRun,
    // so nothing is dropped for them and the changed-tools refusal stands.
    const refusing = openMoving({
      nativeConversation: true,
      toolCatalogContinuation: () => "handoff-required",
      resolveHostRunTools: canvas,
    });
    const other = await answeredThread(refusing);
    await expect(sendFollowUp(refusing, other, "Use the new tools")).rejects.toThrow(
      "different tools",
    );
  });

  it("keeps the draft unaccepted until the person chooses a text handoff for changed tools", async () => {
    const fixture = openMoving({
      nativeConversation: true,
      toolCatalogContinuation: () => "handoff-required",
    });
    const threadId = await answeredThread(fixture);
    const before = fixture.service.read(threadId);
    await expect(sendFollowUp(fixture, threadId, "Use the new tools")).rejects.toThrow(
      "different tools",
    );
    expect(fixture.service.read(threadId).turns).toHaveLength(1);
    expect(fixture.fakeDriver.resumeInputs).toHaveLength(0);
    expect(fixture.fakeDriver.startedSessionIds).toHaveLength(1);
    const submissionId = decodeFolderlessSubmissionId("84000000-0000-4000-8000-000000000096");
    await fixture.service.execute({
      submissionId,
      kind: THREAD_COMMAND.text.sendTurn,
      threadId,
      expectedVersion: before.thread.version,
      prompt: "Use the new tools",
      toolCatalogHandoff: true,
    });
    expect(fixture.fakeDriver.startedSessionIds).toHaveLength(2);
    expect(fixture.fakeDriver.resumeInputs).toHaveLength(0);
    expect(lastAttempt(fixture, threadId)?.handoff).toMatchObject({
      reason: "provider-switch",
      messages: 2,
    });
    expect(JSON.stringify(fixture.fakeDriver.sentTurns.at(-1)?.context)).toContain(
      "Remember the walrus",
    );
    expect(fixture.service.read(threadId).turns).toHaveLength(2);
    await expect(
      fixture.service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        submissionId,
        threadId,
        expectedVersion: fixture.service.read(threadId).thread.version,
        prompt: "Use the new tools",
      }),
    ).rejects.toThrow("This submission ID was already used for a different message");
    expect(fixture.fakeDriver.startedSessionIds).toHaveLength(2);
  });

  it.each([otherNative, hosted])(
    "preserves the original document on provider switch to %s or refuses before acquisition",
    async (target) => {
      let supports = false;
      const fixture = openMoving({
        nativeConversationFor: ownsConversation,
        inputTransfer: (directory) => {
          const store = new FolderlessAttachmentStore(directory);
          return new ConversationInputTransfer({
            ownerCurrent: () => true,
            dataDirectory: directory,
            sourceCurrent: () => true,
            supports: () => supports,
            read: (reference) =>
              store.read({
                folderlessThreadId: decodeThreadId(reference.source.threadId),
                folderlessAttachmentId: decodeFolderlessAttachmentId(reference.source.attachmentId),
                displayName: reference.displayName,
                size: reference.byteLength,
                hash: reference.digest,
                finalizedAt: now,
              }),
          });
        },
      });
      const bytes = new TextEncoder().encode("Original document content");
      const threadId = await answeredThread(fixture, { originalDocument: bytes });
      await moveTo(fixture, threadId, target);
      await expect(sendFollowUp(fixture, threadId)).rejects.toMatchObject({
        failure: { message: expect.stringContaining("Original.txt (unsupported)") },
      });
      expect(fixture.fakeDriver.acquireInputs).toHaveLength(1);
      supports = true;
      await sendFollowUp(fixture, threadId);
      expect(fixture.fakeDriver.sentTurns[1]?.attachments).toEqual([
        expect.objectContaining({ displayName: "Original.txt", bytes }),
      ]);
      expect(lastAttempt(fixture, threadId)?.inputReceipt).toMatchObject({
        purpose: "provider-switch",
        included: 1,
        omitted: 0,
      });
    },
  );

  it("keeps a branched document bound to its original source instead of dropping it or sharing its native writer", async () => {
    const fixture = openMoving({
      nativeConversationFor: ownsConversation,
      inputTransfer: (directory) => {
        const store = new FolderlessAttachmentStore(directory);
        return new ConversationInputTransfer({
          ownerCurrent: () => true,
          dataDirectory: directory,
          sourceCurrent: () => true,
          supports: () => true,
          read: (reference) =>
            store.read({
              folderlessThreadId: decodeThreadId(reference.source.threadId),
              folderlessAttachmentId: decodeFolderlessAttachmentId(reference.source.attachmentId),
              displayName: reference.displayName,
              size: reference.byteLength,
              hash: reference.digest,
              finalizedAt: now,
            }),
        });
      },
    });
    const bytes = new TextEncoder().encode("Original branch document");
    const sourceId = await answeredThread(fixture, { originalDocument: bytes });
    const source = fixture.service.read(sourceId);
    const result = await fixture.service.execute({
      kind: THREAD_COMMAND.text.branch,
      threadId: sourceId,
      turnId: source.turns[0]?.id,
      expectedVersion: source.thread.version,
      title: "Branched document",
    });
    if (result.kind !== "thread-created") throw new Error("Branch was not created");
    expect(
      fixture.service.read(result.thread.id).turns[0]?.originalInputs?.[0]?.source.threadId,
    ).toBe(String(sourceId));
    await sendFollowUp(fixture, result.thread.id);
    expect(fixture.fakeDriver.sentTurns[1]?.attachments).toEqual([
      expect.objectContaining({ displayName: "Original.txt", bytes }),
    ]);
    expect(fixture.fakeDriver.resumeInputs).toHaveLength(0);
    expect(lastAttempt(fixture, result.thread.id)?.inputReceipt).toMatchObject({
      purpose: "branch",
      included: 1,
    });
  });

  it("starts a new session with the earlier conversation when a provider that keeps its own session takes over", async () => {
    const fixture = openMoving({ nativeConversationFor: ownsConversation });
    const threadId = await answeredThread(fixture);
    await moveTo(fixture, threadId, otherNative);

    await sendFollowUp(fixture, threadId);

    // A new session, never the previous provider's.
    expect(fixture.fakeDriver.startedSessionIds).toHaveLength(2);
    expect(fixture.fakeDriver.resumeInputs).toEqual([]);
    expect(fixture.fakeDriver.sentTurns[1]?.sessionId).not.toBe(
      fixture.fakeDriver.sentTurns[0]?.sessionId,
    );
    const context = fixture.fakeDriver.sentTurns[1]?.context ?? [];
    expect(context.find((block) => block.kind === "conversation-summary")?.text).toContain(
      "handed over because the thread moved to a different provider",
    );
    expect(context.find((block) => block.kind === "user-message")?.text).toContain(
      "Remember the walrus",
    );
    expect(context.find((block) => block.kind === "assistant-message")?.text).toContain(
      "Fixture response",
    );
    // The new provider also gets the prompt it was sent, not the handoff's copy.
    expect(fixture.fakeDriver.sentTurns[1]?.prompt).toBe("Continue");
    expect(lastAttempt(fixture, threadId)?.handoff).toEqual({
      reason: "provider-switch",
      previousProviderInstanceId: native,
      previousModelId: "model-a",
      messages: 2,
      omissions: {
        earlierMessages: 0,
        unfinishedReplies: 0,
        missingBodies: 0,
        oversizedBodies: 0,
        emptyBodies: 0,
        attachments: 0,
        truncatedMessages: 0,
        truncatedCharacters: 0,
        sourceTruncatedMessages: 0,
      },
      externalContentIngested: false,
      nativeSessionTransferred: false,
      hiddenReasoningTransferred: false,
    });
  });

  it("hands a host-held conversation to a provider that keeps its own session", async () => {
    const fixture = openMoving({ nativeConversationFor: (id) => id === otherNative });
    const threadId = await answeredThread(fixture);
    await moveTo(fixture, threadId, otherNative);

    await sendFollowUp(fixture, threadId);

    expect(fixture.fakeDriver.startedSessionIds).toHaveLength(2);
    expect(lastAttempt(fixture, threadId)?.handoff).toMatchObject({
      reason: "provider-switch",
      previousProviderInstanceId: native,
      messages: 2,
    });
    expect(
      fixture.fakeDriver.sentTurns[1]?.context?.filter(
        (block) => block.kind === "user-message" || block.kind === "assistant-message",
      ),
    ).toHaveLength(2);
  });

  it("keeps connector-derived conversation out of a provider until that destination is allowed", async () => {
    const binding = `sha256:${"a".repeat(64)}`;
    const allowed = new Set<string>();
    let revokeWhilePreparing = false;
    const fixture = openMoving({
      nativeConversationFor: ownsConversation,
      contextFacts: {
        observeModelLimits: ({ instanceId }) =>
          Effect.sync(() => {
            if (revokeWhilePreparing) allowed.delete(String(instanceId));
            return [];
          }),
        observeServiceLimits: ({ instanceId }) =>
          Effect.succeed(
            decodeProviderServiceLimits({
              providerInstanceId: instanceId,
              scope: "provider-instance",
              requests: { status: "unavailable" },
              tokens: { status: "unavailable" },
              concurrency: { status: "unavailable" },
              retry: { status: "inactive" },
              quota: "unknown",
              source: "runtime-reported",
              confidence: "medium",
              updatedAt: now,
            }),
          ),
      },
      connectorHistory: {
        allows: (threadId, providerId): boolean =>
          connectorHistoryAdmitsProvider(
            fixture.persistence.connection,
            threadId,
            providerId,
            (source, destination) => source === binding && allowed.has(destination),
          ),
      },
    });
    const threadId = await answeredThread(fixture);
    expect(
      fixture.ingestions.record({
        threadId,
        provenance: { origin: "tool-result", sourceLabel: "mcp-tool", connectorSource: binding },
        contentReference: "fixture-connector-result",
        correlationId: crypto.randomUUID(),
        authorized: true,
      }),
    ).toMatchObject({ kind: "recorded" });

    await moveTo(fixture, threadId, otherNative);
    await expect(sendFollowUp(fixture, threadId)).rejects.toThrow("no permission to receive");
    expect(fixture.fakeDriver.sentTurns).toHaveLength(1);
    expect(fixture.fakeDriver.acquireInputs).toHaveLength(1);
    allowed.add(otherNative);
    revokeWhilePreparing = true;
    await expect(sendFollowUp(fixture, threadId)).rejects.toThrow("no permission to receive");
    expect(fixture.fakeDriver.acquireInputs).toHaveLength(1);
    revokeWhilePreparing = false;
    allowed.add(otherNative);
    await sendFollowUp(fixture, threadId);
    expect(JSON.stringify(fixture.fakeDriver.sentTurns.at(-1)?.context)).toContain(
      "Remember the walrus",
    );

    await moveTo(fixture, threadId, native);
    await expect(sendFollowUp(fixture, threadId)).rejects.toThrow("no permission to receive");
    expect(fixture.fakeDriver.sentTurns).toHaveLength(2);
    allowed.add(native);
    await sendFollowUp(fixture, threadId);
    expect(fixture.fakeDriver.sentTurns).toHaveLength(3);
  });

  it("switches a nested Chat branch through a clean inherited turn", async () => {
    const fixture = openMoving({
      nativeConversationFor: ownsConversation,
      connectorHistory: { allows: (...args) => policy.allows(...args) },
    });
    const policy = createConnectorHistoryPolicy({
      connection: fixture.persistence.connection,
      access: { providerModeForHistory: () => "off", historyPolicyRevision: () => 1 },
      approvals: { requestConnectorHistory: async () => false },
      readAncestor: (id) =>
        connectorHistoryAncestor(
          {
            chat: fixture.persistence.readThreadWithoutFolder,
            code: () => undefined,
            work: () => undefined,
          },
          id,
        ),
      readDestination: () => ({ label: "Destination", revision: "1" }),
    });
    const sourceId = await answeredThread(fixture);
    expect(
      fixture.ingestions.record({
        threadId: sourceId,
        provenance: {
          origin: "tool-result",
          sourceLabel: "mcp-tool",
          connectorSource: `sha256:${"a".repeat(64)}`,
        },
        contentReference: "fixture-connector-result",
        correlationId: crypto.randomUUID(),
        authorized: true,
      }),
    ).toMatchObject({ kind: "recorded" });
    await sendFollowUp(fixture, sourceId, "Follow up on the connector result");
    const branchAt = async (threadId: ThreadId, position: number) => {
      const view = fixture.service.read(threadId);
      const turn = view.turns[position];
      if (turn === undefined) throw new Error("Expected a source turn");
      const result = await fixture.service.execute({
        kind: THREAD_COMMAND.text.branch,
        threadId,
        turnId: turn.id,
        expectedVersion: view.thread.version,
        title: "Branch",
      });
      if (result.kind !== "thread-created") throw new Error("Expected a branch");
      return result.thread.id;
    };
    const branchId = await branchAt(sourceId, 1);
    const cleanId = await branchAt(branchId, 0);
    await moveTo(fixture, branchId, otherNative);
    await expect(sendFollowUp(fixture, branchId)).rejects.toThrow("no permission to receive");
    await moveTo(fixture, cleanId, otherNative);
    await sendFollowUp(fixture, cleanId);
    const context = JSON.stringify(fixture.fakeDriver.sentTurns.at(-1)?.context);
    expect(context).toContain("Remember the walrus");
    expect(context).not.toContain("Follow up on the connector result");
  });

  it("retains a mentioned transcript's connector permissions for subsequent handoffs", async () => {
    const directory = mkdtempSync(join(tmpdir(), "thread-mention-sharing-"));
    const sidecars = new SideChatSidecarStore(directory);
    const windowId = decodeWindowId("84000000-0000-4000-8000-000000000099");
    const binding = `sha256:${"b".repeat(64)}`;
    let mode: "off" | "ask" | "allow" = "off";
    let mentions: ThreadMentionService;
    const requestConnectorHistory = vi.fn(async () => true);
    const fixture = openMoving({
      nativeConversationFor: ownsConversation,
      connectorHistory: {
        allows: (...args) => policy.allows(...args),
        request: (transfer) => policy.request?.(transfer) ?? Promise.resolve(undefined),
        before: () => fixture.persistence.journal.headSequence() + 1,
        retain: (...args) => policy.retain?.(...args) === true,
      },
      resolveThreadMentionContext: threadMentionContextResolver(() => mentions, {
        isMarked: (id) =>
          readThreadExternalContentTaint(fixture.persistence.connection, id)
            .externalContentIngested,
        record: (input) => fixture.ingestions.record(input),
      }),
    });
    const openPolicy = () =>
      createConnectorHistoryPolicy({
        connection: fixture.persistence.connection,
        journal: fixture.persistence.journal,
        actor: decodeEventActor({ kind: "system", actorId: ids.actor }),
        access: {
          providerModeForHistory: (source) => (source === binding ? mode : "off"),
          historyPolicyRevision: () => 1,
        },
        approvals: { requestConnectorHistory },
        readAncestor: () => undefined,
        readDestination: () => ({ label: "Destination", revision: "1" }),
      });
    const policy = openPolicy();
    const { service, fakeDriver } = fixture;
    mentions = new ThreadMentionService({
      sidecars,
      captureConnectorHistory: policy.capture,
      sideChatThreads: createFolderlessSideChatFactory({
        execute: (command) => service.execute(command),
        read: (id) => fixture.persistence.readFolderlessThreadView(id),
      }),
      directories: [
        createFolderlessThreadMentionDirectory({
          bootstrap: () => service.bootstrap(),
          read: (id) => service.read(id),
        }),
      ],
      clock: () => now,
      uuid: () => crypto.randomUUID(),
    });
    try {
      await sidecars.hydrate();
      const sourceId = await answeredThread(fixture);
      const receiverId = await answeredThread(fixture);
      const ingest = (connectorSource: string) =>
        fixture.ingestions.record({
          threadId: sourceId,
          provenance: { origin: "tool-result", sourceLabel: "mcp-tool", connectorSource },
          contentReference: crypto.randomUUID(),
          correlationId: crypto.randomUUID(),
          authorized: true,
        });
      expect(ingest(binding)).toMatchObject({ kind: "recorded" });
      const clears = new ExternalContentClearStore({
        journal: fixture.persistence.journal,
        connection: fixture.persistence.connection,
        uuid: () => crypto.randomUUID(),
        clock: () => now,
        actor: decodeEventActor({ kind: "local-user", actorId: ids.actor }),
      });
      expect(
        clears.clear({
          threadId: sourceId,
          windowId,
          expectedVersion: clears.read(sourceId).version,
          principal: "local-window",
          turn: "idle",
        }),
      ).toMatchObject({ kind: "cleared" });
      const mention = () =>
        service.execute(
          {
            kind: THREAD_COMMAND.text.sendTurn,
            threadId: receiverId,
            expectedVersion: service.read(receiverId).thread.version,
            prompt: "Use this thread's context",
            threadMentionIds: [sourceId],
          },
          { windowId, typedByPerson: true },
        );
      await mention();
      expect(requestConnectorHistory).not.toHaveBeenCalled();
      expect(clears.read(receiverId).externalContentIngested).toBe(false);
      expect(JSON.stringify(fakeDriver.sentTurns.at(-1)?.context)).toContain("Remember the walrus");
      expect(JSON.stringify(fakeDriver.sentTurns.at(-1)?.context)).toContain(String(sourceId));
      await moveTo(fixture, receiverId, otherNative);
      await expect(sendFollowUp(fixture, receiverId)).rejects.toThrow("no permission to receive");
      expect(fakeDriver.sentTurns).toHaveLength(3);

      await expect(mention()).rejects.toThrow("no permission to receive");
      mode = "ask";
      await mention();
      expect(requestConnectorHistory).toHaveBeenCalledTimes(1);
      expect(fakeDriver.sentTurns).toHaveLength(4);

      const reopened = openPolicy();
      expect(reopened.allows(receiverId, hosted)).toBe(false);
      mode = "allow";
      expect(ingest("unverified-connector")).toMatchObject({ kind: "recorded" });
      expect(reopened.allows(receiverId, hosted)).toBe(true);
      expect(reopened.allows(sourceId, hosted)).toBe(false);
      erasePurgedThread({
        connection: fixture.persistence.connection,
        mode: "chat",
        threadId: decodeThreadRetentionThreadId(sourceId),
      });
      mode = "off";
      expect(reopened.allows(receiverId, hosted)).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("waits for the person's connector transfer answer before sending the handoff", async () => {
    const decision = Promise.withResolvers<() => boolean>();
    const request = vi.fn(() => decision.promise);
    const fixture = openMoving({
      nativeConversationFor: ownsConversation,
      connectorHistory: {
        allows: (_threadId, providerId) => providerId !== otherNative,
        request,
      },
    });
    const threadId = await answeredThread(fixture);
    await moveTo(fixture, threadId, otherNative);
    await expect(sendFollowUp(fixture, threadId)).rejects.toThrow("no permission to receive");
    expect(request).not.toHaveBeenCalled();

    const windowId = decodeWindowId("84000000-0000-4000-8000-0000000000ff");
    const transfer = fixture.service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId,
        expectedVersion: fixture.service.read(threadId).thread.version,
        prompt: "Continue",
      },
      { typedByPerson: true, windowId },
    );
    try {
      await vi.waitFor(() => {
        expect(request).toHaveBeenCalledWith(
          expect.objectContaining({
            threadId: String(threadId),
            providerInstanceId: otherNative,
            windowId,
          }),
        );
      });
      expect(fixture.fakeDriver.sentTurns).toHaveLength(1);
    } finally {
      decision.resolve(() => true);
      await transfer;
    }
    expect(fixture.fakeDriver.sentTurns).toHaveLength(2);
    expect(JSON.stringify(fixture.fakeDriver.sentTurns.at(-1)?.context)).toContain(
      "Remember the walrus",
    );
  });

  describe("moving a thread to another account", () => {
    const person = decodeEventActor({ kind: "local-user", actorId: ids.actor });
    const moveAccount = (
      fixture: ReturnType<typeof openFixture>,
      threadId: ThreadId,
      context?: Parameters<typeof fixture.service.execute>[1],
    ) =>
      fixture.service.execute(
        {
          kind: THREAD_COMMAND.text.moveAccount,
          threadId,
          expectedVersion: fixture.service.read(threadId).thread.version,
          providerInstanceId: otherNative,
        },
        context,
      );

    it("moves on the person's request and the next turn discloses the handoff from the earlier account", async () => {
      const fixture = openMoving({ nativeConversationFor: ownsConversation });
      const threadId = await answeredThread(fixture);

      await moveAccount(fixture, threadId, { actor: person });
      expect(fixture.service.read(threadId).thread).toMatchObject({
        providerInstanceId: otherNative,
        modelId: "model-a",
      });

      await sendFollowUp(fixture, threadId);
      expect(lastAttempt(fixture, threadId)).toMatchObject({
        providerInstanceId: otherNative,
        handoff: {
          reason: "provider-switch",
          previousProviderInstanceId: native,
          nativeSessionTransferred: false,
          hiddenReasoningTransferred: false,
        },
      });
      expect(fixture.fakeDriver.resumeInputs).toEqual([]);
    });

    it("continues the provider's own session in the new account when its files are carried there", async () => {
      const carried: Array<{ readonly from: string; readonly to: string }> = [];
      const fixture = openMoving({
        nativeConversationFor: ownsConversation,
        accountSessionCarrier: {
          sameProvider: () => true,
          carry: async (request) => {
            carried.push({
              from: String(request.fromInstanceId),
              to: String(request.toInstanceId),
            });
            return {
              status: "carried",
              resumeCursor: { ...request.resumeCursor, value: "carried-session" },
            };
          },
        },
      });
      const threadId = await answeredThread(fixture);
      const firstSession = fixture.fakeDriver.sentTurns[0]?.sessionId;

      await moveAccount(fixture, threadId, { actor: person });
      await sendFollowUp(fixture, threadId);

      expect(carried).toEqual([{ from: native, to: otherNative }]);
      // The same session, resumed under the new account; nothing handed over as text.
      expect(fixture.fakeDriver.startedSessionIds).toHaveLength(1);
      expect(fixture.fakeDriver.resumeInputs).toHaveLength(1);
      expect(fixture.fakeDriver.resumeInputs[0]?.resumeCursor.value).toBe("carried-session");
      expect(fixture.fakeDriver.sentTurns[1]?.sessionId).toBe(firstSession);
      expect(
        fixture.fakeDriver.sentTurns[1]?.context?.some(
          (block) => block.kind === "conversation-summary",
        ),
      ).toBe(false);
      expect(lastAttempt(fixture, threadId)).toMatchObject({
        providerInstanceId: otherNative,
        handoff: {
          reason: "account-move",
          previousProviderInstanceId: native,
          previousModelId: "model-a",
          nativeSessionTransferred: true,
        },
      });
    });

    it("hands over as text and says why when the session cannot be carried to the new account", async () => {
      const fixture = openMoving({
        nativeConversationFor: ownsConversation,
        accountSessionCarrier: {
          sameProvider: () => true,
          carry: async () => ({ status: "text", cause: "session-not-copied" }),
        },
      });
      const threadId = await answeredThread(fixture);

      await moveAccount(fixture, threadId, { actor: person });
      await sendFollowUp(fixture, threadId);

      expect(fixture.fakeDriver.resumeInputs).toEqual([]);
      expect(lastAttempt(fixture, threadId)?.handoff).toMatchObject({
        reason: "provider-switch",
        previousProviderInstanceId: native,
        nativeSessionTransferred: false,
        accountMoveTextCause: "session-not-copied",
      });
    });

    it("never tries to carry a session to another provider", async () => {
      let tried = false;
      const fixture = openMoving({
        nativeConversationFor: ownsConversation,
        accountSessionCarrier: {
          sameProvider: () => false,
          carry: async () => {
            tried = true;
            return { status: "text", cause: "provider-cannot-carry" };
          },
        },
      });
      const threadId = await answeredThread(fixture);
      await moveTo(fixture, threadId, otherNative);
      await sendFollowUp(fixture, threadId);

      expect(tried).toBe(false);
      const handoff = lastAttempt(fixture, threadId)?.handoff;
      expect(handoff).toMatchObject({
        reason: "provider-switch",
        nativeSessionTransferred: false,
      });
      expect(handoff).not.toHaveProperty("accountMoveTextCause");
    });

    it("refuses a move nobody asked for, from the host itself or from an agent", async () => {
      const fixture = openMoving({ nativeConversationFor: ownsConversation });
      const threadId = await answeredThread(fixture);
      const agent = { kind: "agent", actorId: ids.actor, providerInstanceId: native, threadId };

      await expect(moveAccount(fixture, threadId)).rejects.toThrow("only when you ask for it");
      await expect(
        moveAccount(fixture, threadId, { actor: decodeEventActor(agent) }),
      ).rejects.toThrow("only when you ask for it");
      expect(String(fixture.service.read(threadId).thread.providerInstanceId)).toBe(native);
    });

    it("refuses to move a thread whose model pool is on, and leaves the thread unchanged", async () => {
      const fixture = openMoving({ nativeConversationFor: ownsConversation });
      const threadId = await answeredThread(fixture);
      await fixture.service.execute({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId,
        expectedVersion: fixture.service.read(threadId).thread.version,
        pool: {
          candidates: [
            { hostId: "local", providerInstanceId: native, modelId: "model-a" },
            { hostId: "local", providerInstanceId: native, modelId: "model-b" },
          ],
          mixedVendorEnabled: false,
          fallbackAllowed: false,
          higherCostFallbackAllowed: false,
        },
      } as never);
      const before = fixture.service.read(threadId).thread;

      await expect(moveAccount(fixture, threadId, { actor: person })).rejects.toThrow(
        "Turn off the model pool",
      );
      expect(fixture.service.read(threadId).thread).toEqual(before);
    });

    const setHandoff = (
      fixture: ReturnType<typeof openFixture>,
      threadId: ThreadId,
      providerInstanceId: string | undefined,
      continuesTurn?: boolean,
    ) =>
      fixture.service.execute(
        {
          kind: THREAD_COMMAND.text.setUsageLimitHandoff,
          threadId,
          expectedVersion: fixture.service.read(threadId).thread.version,
          ...(providerInstanceId === undefined ? {} : { providerInstanceId }),
          ...(continuesTurn === undefined ? {} : { continuesTurn }),
        },
        { actor: person },
      );
    const limitedAfterFirst = (turnIndex: number) =>
      turnIndex === 1 ? ("limited" as const) : ("completed" as const);

    it("hands off once to the named account when the account hits its usage limit, and the next turn discloses it", async () => {
      const fixture = openMoving({
        nativeConversationFor: ownsConversation,
        turnOutcome: limitedAfterFirst,
      });
      const threadId = await answeredThread(fixture);
      await setHandoff(fixture, threadId, otherNative);

      await sendFollowUp(fixture, threadId);
      const limitedAttempt = lastAttempt(fixture, threadId);
      expect(limitedAttempt?.usageLimit).toEqual({ kind: "exhausted" });
      expect(fixture.service.read(threadId).thread).toMatchObject({
        providerInstanceId: otherNative,
        modelId: "model-a",
        // The parked attempt no longer holds the thread; its limit stays in history.
        releasedStopId: String(limitedAttempt?.id),
        usageLimitHandoff: {
          providerInstanceId: otherNative,
          last: {
            kind: "handed-off",
            stopId: String(limitedAttempt?.id),
            fromProviderInstanceId: native,
            toProviderInstanceId: otherNative,
          },
        },
      });

      await sendFollowUp(fixture, threadId, "Carry on");
      expect(lastAttempt(fixture, threadId)).toMatchObject({
        providerInstanceId: otherNative,
        handoff: { reason: "provider-switch", previousProviderInstanceId: native },
      });
    });

    it("a retry the handoff continuation sends runs on the thread's new account with the disclosed handoff from the limited account", async () => {
      const handedOff: Array<{ stopId: string; turnId: string; to: string }> = [];
      const fixture = openMoving({
        nativeConversationFor: ownsConversation,
        turnOutcome: limitedAfterFirst,
        onUsageLimitHandedOff: (input) =>
          handedOff.push({
            stopId: input.stopId,
            turnId: String(input.turnId),
            to: String(input.toProviderInstanceId),
          }),
      });
      const threadId = await answeredThread(fixture);
      await setHandoff(fixture, threadId, otherNative, true);

      await sendFollowUp(fixture, threadId);
      const limited = lastAttempt(fixture, threadId);
      expect(handedOff).toEqual([
        { stopId: String(limited?.id), turnId: String(limited?.turnId), to: otherNative },
      ]);

      let accepted = 0;
      await fixture.service.execute(
        {
          kind: THREAD_COMMAND.text.retryTurn,
          threadId,
          expectedVersion: fixture.service.read(threadId).thread.version,
          turnId: limited?.turnId as never,
          attemptId: limited?.id as never,
        },
        { limitRecovery: true, continuesOnThreadAccount: true, onTurnAccepted: () => accepted++ },
      );
      expect(accepted).toBe(1);
      // The stopped attempt keeps the limited account; the retry runs on the new one.
      expect(limited).toMatchObject({ providerInstanceId: native });
      expect(lastAttempt(fixture, threadId)).toMatchObject({
        providerInstanceId: otherNative,
        // This fixture has no session carrier, so the conversation is handed over as text.
        handoff: { reason: "provider-switch", previousProviderInstanceId: native },
      });
    });

    it("a continued retry takes the limited account's session to the new account as an account move", async () => {
      const carried: Array<{ readonly from: string; readonly to: string }> = [];
      const fixture = openMoving({
        nativeConversationFor: ownsConversation,
        turnOutcome: limitedAfterFirst,
        accountSessionCarrier: {
          sameProvider: () => true,
          carry: async (request) => {
            carried.push({
              from: String(request.fromInstanceId),
              to: String(request.toInstanceId),
            });
            return {
              status: "carried",
              resumeCursor: { ...request.resumeCursor, value: "carried-session" },
            };
          },
        },
        onUsageLimitHandedOff: () => undefined,
      });
      const threadId = await answeredThread(fixture);
      await setHandoff(fixture, threadId, otherNative, true);
      await sendFollowUp(fixture, threadId);
      const limited = lastAttempt(fixture, threadId);

      await fixture.service.execute(
        {
          kind: THREAD_COMMAND.text.retryTurn,
          threadId,
          expectedVersion: fixture.service.read(threadId).thread.version,
          turnId: limited?.turnId as never,
          attemptId: limited?.id as never,
        },
        { limitRecovery: true, continuesOnThreadAccount: true },
      );

      // The limited turn itself ran on the first account; only the retry crosses accounts.
      expect(carried.at(-1)).toEqual({ from: native, to: otherNative });
      expect(lastAttempt(fixture, threadId)).toMatchObject({
        providerInstanceId: otherNative,
        handoff: {
          reason: "account-move",
          previousProviderInstanceId: native,
          nativeSessionTransferred: true,
        },
      });
    });

    it("asks nothing of the host after a handoff the person did not ask to continue", async () => {
      const handedOff: Array<unknown> = [];
      const fixture = openMoving({
        nativeConversationFor: ownsConversation,
        turnOutcome: limitedAfterFirst,
        onUsageLimitHandedOff: (input) => handedOff.push(input),
      });
      const threadId = await answeredThread(fixture);
      await setHandoff(fixture, threadId, otherNative);

      await sendFollowUp(fixture, threadId);

      expect(fixture.service.read(threadId).thread.usageLimitHandoff?.last?.kind).toBe(
        "handed-off",
      );
      expect(handedOff).toEqual([]);
    });

    it("waits on the usage limit without moving when the person has not opted in", async () => {
      const fixture = openMoving({
        nativeConversationFor: ownsConversation,
        turnOutcome: limitedAfterFirst,
      });
      const threadId = await answeredThread(fixture);

      await sendFollowUp(fixture, threadId);

      expect(lastAttempt(fixture, threadId)?.usageLimit).toEqual({ kind: "exhausted" });
      const after = fixture.service.read(threadId).thread;
      expect(String(after.providerInstanceId)).toBe(native);
      expect(after.usageLimitHandoff).toBeUndefined();
    });

    it("refuses the opt-in on a pooled thread and from anyone but the person", async () => {
      const fixture = openMoving({ nativeConversationFor: ownsConversation });
      const threadId = await answeredThread(fixture);
      await expect(
        fixture.service.execute({
          kind: THREAD_COMMAND.text.setUsageLimitHandoff,
          threadId,
          expectedVersion: fixture.service.read(threadId).thread.version,
          providerInstanceId: otherNative,
        }),
      ).rejects.toThrow("only when you ask for it");
      await fixture.service.execute({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId,
        expectedVersion: fixture.service.read(threadId).thread.version,
        pool: {
          candidates: [
            { hostId: "local", providerInstanceId: native, modelId: "model-a" },
            { hostId: "local", providerInstanceId: native, modelId: "model-b" },
          ],
          mixedVendorEnabled: false,
          fallbackAllowed: false,
          higherCostFallbackAllowed: false,
        },
      } as never);

      await expect(setHandoff(fixture, threadId, otherNative)).rejects.toThrow(
        "Turn off the model pool",
      );
      expect(fixture.service.read(threadId).thread.usageLimitHandoff).toBeUndefined();
    });
  });

  it("lets a provider that keeps its own session give way to a host-held one without a handoff", async () => {
    const fixture = openMoving({ nativeConversationFor: (id) => id === native });
    const threadId = await answeredThread(fixture);
    await moveTo(fixture, threadId, hosted);

    await sendFollowUp(fixture, threadId);

    // The host rebuilds the history it holds, as it does every turn.
    expect(lastAttempt(fixture, threadId)).toMatchObject({ outcome: "completed" });
    expect(lastAttempt(fixture, threadId)?.handoff).toBeUndefined();
    expect(
      fixture.fakeDriver.sentTurns[1]?.context?.some(
        (block) => block.kind === "user-message" && block.text.includes("Remember the walrus"),
      ),
    ).toBe(true);
  });

  it("keeps the previous provider's session when the thread stays on it", async () => {
    const fixture = openMoving({ nativeConversationFor: ownsConversation });
    const threadId = await answeredThread(fixture);

    await sendFollowUp(fixture, threadId);

    expect(fixture.fakeDriver.startedSessionIds).toHaveLength(1);
    expect(fixture.fakeDriver.resumeInputs).toHaveLength(1);
    expect(lastAttempt(fixture, threadId)?.handoff).toBeUndefined();
  });

  it("hands over the previous provider's conversation even when that provider is gone", async () => {
    let removed = false;
    const fixture = openMoving({
      nativeConversationFor: ownsConversation,
      refuseDriverFor: (id) =>
        removed && id === native ? new Error("Provider removed") : undefined,
    });
    const threadId = await answeredThread(fixture);
    await moveTo(fixture, threadId, otherNative);
    removed = true;

    await sendFollowUp(fixture, threadId);

    expect(lastAttempt(fixture, threadId)?.handoff).toMatchObject({
      reason: "provider-switch",
      previousProviderInstanceId: native,
    });
  });

  it("says in the record when the thread had taken in outside content", async () => {
    const fixture = openMoving({ nativeConversationFor: ownsConversation });
    const threadId = await answeredThread(fixture);
    fixture.ingestions.record({
      threadId,
      provenance: { origin: "tool-result", sourceLabel: "web-fetch" },
      contentReference: "web-fetch-page-1",
      correlationId: crypto.randomUUID(),
      authorized: true,
    });
    await moveTo(fixture, threadId, otherNative);

    await sendFollowUp(fixture, threadId);

    expect(lastAttempt(fixture, threadId)?.handoff).toMatchObject({
      externalContentIngested: true,
    });
    // The thread's own mark is unchanged by the move.
    expect(
      readThreadExternalContentTaint(fixture.persistence.connection, String(threadId))
        .externalContentIngested,
    ).toBe(true);
  });

  it("leaves out a reply that never finished and counts it", async () => {
    const fixture = openMoving({ nativeConversationFor: ownsConversation });
    const threadId = await answeredThread(fixture);
    const attempt = lastAttempt(fixture, threadId);
    if (attempt === undefined) throw new Error("Expected an attempt.");
    // A reply the provider began and then lost: the turn kept no answer.
    fixture.persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: threadId },
      expectedVersion: fixture.service.read(threadId).thread.version,
      events: [
        {
          eventId: crypto.randomUUID(),
          eventName: "thread.text.attempt-updated@1",
          eventVersion: 1,
          correlationId: crypto.randomUUID(),
          actor: { kind: "local-user", actorId: ids.actor },
          occurredAt: now,
          payload: {
            kind: "attempt-updated",
            attempt: { ...attempt, outcome: "failed", updatedAt: now },
          },
        },
      ],
    } as never);
    await moveTo(fixture, threadId, otherNative);

    await sendFollowUp(fixture, threadId);

    expect(lastAttempt(fixture, threadId)?.handoff).toMatchObject({
      messages: 1,
      omissions: { unfinishedReplies: 1 },
    });
  });

  it("keeps the handoff on the attempt when the journal is replayed", async () => {
    const fixture = openMoving({ nativeConversationFor: ownsConversation });
    const threadId = await answeredThread(fixture);
    await moveTo(fixture, threadId, otherNative);
    await sendFollowUp(fixture, threadId);
    const before = lastAttempt(fixture, threadId);

    rebuildProjection({
      connection: fixture.persistence.connection,
      journal: fixture.persistence.journal,
      projection: new FolderlessThreadProjection(),
      clock: () => new Date().toISOString(),
    });

    expect(before?.handoff).toBeDefined();
    expect(lastAttempt(fixture, threadId)).toEqual(before);
  });

  it("does not hand a retry a conversation: a retry continues its own session", async () => {
    const fixture = openMoving({ nativeConversationFor: ownsConversation });
    const threadId = await answeredThread(fixture);
    await moveTo(fixture, threadId, otherNative);
    await sendFollowUp(fixture, threadId);
    const view = fixture.service.read(threadId);
    const turn = view.turns.at(-1);
    const attempt = turn?.attempts.at(-1);
    if (turn === undefined || attempt === undefined) throw new Error("Expected an attempt.");

    await fixture.service.execute({
      kind: THREAD_COMMAND.text.retryTurn,
      threadId,
      expectedVersion: view.thread.version,
      turnId: turn.id,
      attemptId: attempt.id,
    });

    expect(lastAttempt(fixture, threadId)?.handoff).toBeUndefined();
    expect(fixture.fakeDriver.startedSessionIds).toHaveLength(2);
    expect(fixture.fakeDriver.resumeInputs).toHaveLength(1);
  });

  it("tells the Side Chat source in full to a provider that has just taken over", async () => {
    const windowId = "84000000-0000-4000-8000-000000000099" as WindowId;
    const fixture = openMoving({
      nativeConversationFor: ownsConversation,
      resolveSideChatSourceContext: async () => ({
        kind: "resolved",
        text: "Subject thread: Release notes\nuser: ship the notes",
      }),
    });
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Side Chat about Release notes",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const threadId = created.thread.id;
    const send = (prompt: string) =>
      fixture.service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId,
          expectedVersion: fixture.service.read(threadId).thread.version,
          prompt,
        },
        { windowId },
      );
    await send("What is it about?");
    await send("And who asked for it?");
    await moveTo(fixture, threadId, otherNative);

    await send("Anything else?");

    // The new provider's session never saw the source the old one held.
    const contextOf = (index: number) =>
      (fixture.fakeDriver.sentTurns[index]?.context ?? []).map((block) => block.text).join("\n");
    expect(contextOf(1)).toContain(SIDE_CHAT_SOURCE_UNCHANGED_CONTEXT);
    expect(contextOf(2)).toContain("ship the notes");
    expect(contextOf(2)).not.toContain(SIDE_CHAT_SOURCE_UNCHANGED_CONTEXT);
  });

  it("applies the source's connector sharing to Side Chat and later handoffs", async () => {
    const directory = mkdtempSync(join(tmpdir(), "side-chat-sharing-"));
    const sidecars = new SideChatSidecarStore(directory);
    const windowId = decodeWindowId("84000000-0000-4000-8000-000000000099");
    const binding = `sha256:${"a".repeat(64)}`;
    let destinationMode: "off" | "ask" | "allow" = "off";
    let mentions: ThreadMentionService;
    const requestConnectorHistory = vi.fn(async () => true);
    const fixture = openMoving({
      nativeConversationFor: ownsConversation,
      connectorHistory: {
        allows: (...args) => policy.allows(...args),
        request: (transfer) => policy.request?.(transfer) ?? Promise.resolve(undefined),
      },
      resolveSideChatSourceContext: (input) =>
        resolveSideChatSourceContext(
          {
            findSidecar: (id) => sidecars.findBySidecarThread(decodeThreadId(id)),
            resolveSource: (window, id) => mentions.resolveSideChatSource(window, id),
            readState: async () => ({}),
            marks: {
              isMarked: (id) =>
                readThreadExternalContentTaint(fixture.persistence.connection, id)
                  .externalContentIngested,
              record: (ingestion) => fixture.ingestions.record(ingestion),
            },
            uuid: () => crypto.randomUUID(),
            clock: () => now,
          },
          { ...input, readToolNames: [] },
        ),
    });
    const openPolicy = () =>
      createConnectorHistoryPolicy({
        connection: fixture.persistence.connection,
        access: {
          providerModeForHistory: (source) => (source === binding ? destinationMode : "off"),
          historyPolicyRevision: () => 1,
        },
        approvals: { requestConnectorHistory },
        readAncestor: () => undefined,
        readDestination: () => ({ label: "Destination", revision: "1" }),
      });
    const policy = openPolicy();
    const { service, fakeDriver } = fixture;
    mentions = new ThreadMentionService({
      sidecars,
      sideChatThreads: createFolderlessSideChatFactory({
        execute: (command) => service.execute(command),
        read: (id) => fixture.persistence.readFolderlessThreadView(id),
      }),
      directories: [
        createFolderlessThreadMentionDirectory({
          bootstrap: () => service.bootstrap(),
          read: (id) => service.read(id),
        }),
      ],
      clock: () => now,
      uuid: () => crypto.randomUUID(),
    });
    try {
      await sidecars.hydrate();
      const sourceId = await answeredThread(fixture);
      const ingest = (connectorSource: string) =>
        fixture.ingestions.record({
          threadId: sourceId,
          provenance: { origin: "tool-result", sourceLabel: "mcp-tool", connectorSource },
          contentReference: crypto.randomUUID(),
          correlationId: crypto.randomUUID(),
          authorized: true,
        });
      expect(ingest(binding)).toMatchObject({ kind: "recorded" });
      const opened = await mentions.execute(
        { kind: "open-side-chat", requestId: crypto.randomUUID(), sourceThreadId: sourceId },
        { windowId },
      );
      if (opened.kind !== "side-chat-opened") throw new Error("Expected a Side Chat");
      const sidecarId = opened.sidecar.sidecarThreadId;
      const send = (prompt: string) =>
        service.execute(
          {
            kind: THREAD_COMMAND.text.sendTurn,
            threadId: sidecarId,
            expectedVersion: service.read(sidecarId).thread.version,
            prompt,
          },
          { windowId, typedByPerson: true },
        );
      await moveTo(fixture, sidecarId, otherNative);
      await expect(send("Can this provider open the source?")).rejects.toThrow(
        "no permission to receive",
      );
      expect(fakeDriver.sentTurns).toHaveLength(1);
      await moveTo(fixture, sidecarId, native);
      await send("Same-provider question");
      expect(JSON.stringify(fakeDriver.sentTurns.at(-1)?.context)).toContain("Remember the walrus");
      expect(requestConnectorHistory).not.toHaveBeenCalled();
      // Merely selecting the destination in the source does not give that
      // provider a copy of its transcript.
      await moveTo(fixture, sourceId, otherNative);
      await moveTo(fixture, sidecarId, otherNative);
      await expect(send("Can the new provider see this?")).rejects.toThrow(
        "no permission to receive",
      );
      expect(fakeDriver.sentTurns).toHaveLength(2);

      destinationMode = "ask";
      await send("Share this transcript once");
      expect(requestConnectorHistory).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(fakeDriver.sentTurns.at(-1)?.context)).toContain("Remember the walrus");
      await send("Can you still see it?");
      expect(requestConnectorHistory).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(fakeDriver.sentTurns.at(-1)?.context)).toContain(
        SIDE_CHAT_SOURCE_UNCHANGED_CONTEXT,
      );

      const reopened = openPolicy();
      expect(reopened.allows(sidecarId, hosted)).toBe(false);
      destinationMode = "off";
      await moveTo(fixture, sourceId, native);
      await sendFollowUp(fixture, sourceId, "New source context");
      await expect(send("Can you see the new source context?")).rejects.toThrow(
        "no permission to receive",
      );
      expect(fakeDriver.sentTurns).toHaveLength(5);
      destinationMode = "allow";
      expect(ingest("unverified-connector")).toMatchObject({ kind: "recorded" });
      expect(reopened.allows(sidecarId, hosted)).toBe(true);
      expect(reopened.allows(sourceId, hosted)).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  describe("a handoff turn that may never have reached the new session", () => {
    const stopsAtSecond = (outcome: "interrupted" | "failed" | "limited") => (turnIndex: number) =>
      turnIndex === 1 ? outcome : "completed";

    async function movedAndStopped(outcome: "interrupted" | "failed" | "limited") {
      const fixture = openMoving({
        nativeConversationFor: ownsConversation,
        turnOutcome: stopsAtSecond(outcome),
      });
      const threadId = await answeredThread(fixture);
      await moveTo(fixture, threadId, otherNative);
      await sendFollowUp(fixture, threadId, "Second question");
      const stopped = lastAttempt(fixture, threadId);
      if (stopped === undefined) throw new Error("Expected the stopped attempt.");
      // The session started and its cursor was recorded, so only the outcome
      // says whether the provider ever received the handoff.
      expect(stopped.outcome).not.toBe("completed");
      expect(stopped.resumeCursor).toBeDefined();
      expect(stopped.handoff).toMatchObject({ reason: "provider-switch" });
      return { fixture, threadId, stopped };
    }

    it.each(["interrupted", "failed", "limited"] as const)(
      "hands the conversation over again, in a fresh session, after a %s handoff turn",
      async (outcome) => {
        const { fixture, threadId } = await movedAndStopped(outcome);
        const startedBefore = fixture.fakeDriver.startedSessionIds.length;

        await sendFollowUp(fixture, threadId, "Third question");

        expect(fixture.fakeDriver.startedSessionIds).toHaveLength(startedBefore + 1);
        expect(fixture.fakeDriver.resumeInputs).toEqual([]);
        expect(lastAttempt(fixture, threadId)).toMatchObject({
          outcome: "completed",
          handoff: {
            reason: "provider-switch",
            // Still the provider the conversation came from, not the one that never got it.
            previousProviderInstanceId: native,
          },
        });
        const text = (fixture.fakeDriver.sentTurns.at(-1)?.context ?? [])
          .map((block) => block.text)
          .join("\n");
        expect(text).toContain("Remember the walrus");
        expect(text).toContain("Second question");
      },
    );

    it("hands the conversation over again when the stopped turn is retried, without repeating its own prompt", async () => {
      const { fixture, threadId, stopped } = await movedAndStopped("limited");
      const view = fixture.service.read(threadId);
      const turn = view.turns.at(-1);
      if (turn === undefined) throw new Error("Expected the stopped turn.");

      await fixture.service.execute({
        kind: THREAD_COMMAND.text.retryTurn,
        threadId,
        expectedVersion: view.thread.version,
        turnId: turn.id,
        attemptId: stopped.id,
      });

      expect(fixture.fakeDriver.resumeInputs).toEqual([]);
      const retried = lastAttempt(fixture, threadId);
      expect(retried).toMatchObject({
        outcome: "completed",
        handoff: { reason: "provider-switch", previousProviderInstanceId: native, messages: 2 },
      });
      expect(retried?.providerSessionId).not.toBe(stopped.providerSessionId);
      const text = (fixture.fakeDriver.sentTurns.at(-1)?.context ?? [])
        .map((block) => block.text)
        .join("\n");
      expect(text).not.toContain("Second question");
    });

    it("refuses to resume a session whose handoff never completed instead of reattaching it silently", async () => {
      const { fixture, threadId, stopped } = await movedAndStopped("interrupted");
      const view = fixture.service.read(threadId);
      const turn = view.turns.at(-1);
      if (turn === undefined) throw new Error("Expected the stopped turn.");
      const sessionsBefore = fixture.fakeDriver.startedSessionIds.length;

      await expect(
        fixture.service.execute({
          kind: THREAD_COMMAND.text.resumeTurn,
          threadId,
          expectedVersion: view.thread.version,
          turnId: turn.id,
          attemptId: stopped.id,
        }),
      ).rejects.toMatchObject({
        failure: { message: expect.stringContaining("cannot resume this thread’s session") },
      });
      expect(fixture.fakeDriver.startedSessionIds).toHaveLength(sessionsBefore);
      expect(fixture.fakeDriver.resumeInputs).toEqual([]);
    });

    it("keeps resuming the new session once a handoff turn completed", async () => {
      const fixture = openMoving({ nativeConversationFor: ownsConversation });
      const threadId = await answeredThread(fixture);
      await moveTo(fixture, threadId, otherNative);
      await sendFollowUp(fixture, threadId, "Second question");
      const startedBefore = fixture.fakeDriver.startedSessionIds.length;

      await sendFollowUp(fixture, threadId, "Third question");

      expect(fixture.fakeDriver.startedSessionIds).toHaveLength(startedBefore);
      expect(fixture.fakeDriver.resumeInputs).toHaveLength(1);
      expect(lastAttempt(fixture, threadId)?.handoff).toBeUndefined();
    });
  });

  describe("branching a conversation that a provider keeps in its own session", () => {
    const branchThreadId = "84000000-0000-4000-8000-0000000000d1" as ThreadId;

    async function twoTurns(fixture: ReturnType<typeof openFixture>) {
      const threadId = await answeredThread(fixture);
      const first = fixture.service.read(threadId).turns[0];
      if (first === undefined) throw new Error("Expected a turn.");
      await sendFollowUp(fixture, threadId, "Later question");
      return { threadId, firstTurnId: first.id };
    }

    const branchAt = (
      fixture: ReturnType<typeof openFixture>,
      source: { readonly threadId: ThreadId; readonly firstTurnId: FolderlessTurnId },
    ) =>
      fixture.service.execute({
        kind: THREAD_COMMAND.text.branch,
        threadId: source.threadId,
        expectedVersion: fixture.service.read(source.threadId).thread.version,
        turnId: source.firstTurnId,
        title: "Second direction",
        branchThreadId,
      });

    it("creates the branch and starts its first turn with the carried conversation as text", async () => {
      const fixture = openMoving({ nativeConversationFor: ownsConversation });
      const source = await twoTurns(fixture);
      const sourceBefore = fixture.service.read(source.threadId);

      await expect(branchAt(fixture, source)).resolves.toMatchObject({ kind: "thread-created" });
      await sendFollowUp(fixture, branchThreadId, "Branch question");

      // A new session: the source's session already holds its later turn.
      expect(fixture.fakeDriver.startedSessionIds).toHaveLength(2);
      expect(fixture.fakeDriver.resumeInputs).toEqual([
        expect.anything(), // the source's own second turn
      ]);
      const handoff = lastAttempt(fixture, branchThreadId)?.handoff;
      expect(handoff).toMatchObject({
        reason: "branch",
        messages: 2,
        externalContentIngested: false,
        nativeSessionTransferred: false,
        hiddenReasoningTransferred: false,
      });
      const context = fixture.fakeDriver.sentTurns.at(-1)?.context ?? [];
      expect(context.map((block) => block.text).join("\n")).toContain("Remember the walrus");
      expect(context.map((block) => block.text).join("\n")).not.toContain("Later question");
      expect(context.find((block) => block.kind === "conversation-summary")?.text).toContain(
        "branched from",
      );
      expect(fixture.service.read(source.threadId)).toEqual(sourceBefore);
    });

    it("hands a branch made from a turn that kept no answer the messages it did carry", async () => {
      const fixture = openMoving({ nativeConversationFor: ownsConversation });
      const source = await twoTurns(fixture);
      const view = fixture.service.read(source.threadId);
      const tail = view.turns.at(-1)?.attempts.at(-1);
      const tailTurn = view.turns.at(-1);
      if (tail === undefined || tailTurn === undefined) throw new Error("Expected a tail attempt.");
      // The second reply never finished, so a branch from it copies no attempt.
      fixture.persistence.journal.append({
        aggregate: { aggregateType: "thread.text", aggregateId: source.threadId },
        expectedVersion: view.thread.version,
        events: [
          {
            eventId: crypto.randomUUID(),
            eventName: "thread.text.attempt-updated@1",
            eventVersion: 1,
            correlationId: crypto.randomUUID(),
            actor: { kind: "local-user", actorId: ids.actor },
            occurredAt: now,
            payload: {
              kind: "attempt-updated",
              attempt: { ...tail, outcome: "failed", updatedAt: now },
            },
          },
        ],
      } as never);

      await fixture.service.execute({
        kind: THREAD_COMMAND.text.branch,
        threadId: source.threadId,
        expectedVersion: fixture.service.read(source.threadId).thread.version,
        turnId: tailTurn.id,
        title: "From the failed turn",
        branchThreadId,
      });
      expect(fixture.service.read(branchThreadId).turns.at(-1)?.attempts).toEqual([]);
      await sendFollowUp(fixture, branchThreadId, "Branch question");

      expect(lastAttempt(fixture, branchThreadId)?.handoff).toMatchObject({
        reason: "branch",
        messages: 3,
      });
      const text = (fixture.fakeDriver.sentTurns.at(-1)?.context ?? [])
        .map((block) => block.text)
        .join("\n");
      expect(text).toContain("Remember the walrus");
      expect(text).toContain("Later question");
    });

    it("continues the branch in its own session after that first turn", async () => {
      const fixture = openMoving({ nativeConversationFor: ownsConversation });
      const source = await twoTurns(fixture);
      await branchAt(fixture, source);
      await sendFollowUp(fixture, branchThreadId, "Branch question");

      await sendFollowUp(fixture, branchThreadId, "Branch follow-up");

      expect(lastAttempt(fixture, branchThreadId)?.handoff).toBeUndefined();
      expect(fixture.fakeDriver.startedSessionIds).toHaveLength(2);
      expect(fixture.fakeDriver.resumeInputs).toHaveLength(2);
    });

    it("carries the source's outside-content mark into the handoff", async () => {
      const fixture = openMoving({ nativeConversationFor: ownsConversation });
      const source = await twoTurns(fixture);
      fixture.ingestions.record({
        threadId: source.threadId,
        provenance: { origin: "tool-result", sourceLabel: "web-fetch" },
        contentReference: "web-fetch-page-1",
        correlationId: crypto.randomUUID(),
        authorized: true,
      });
      await branchAt(fixture, source);

      await sendFollowUp(fixture, branchThreadId, "Branch question");

      expect(lastAttempt(fixture, branchThreadId)?.handoff).toMatchObject({
        reason: "branch",
        externalContentIngested: true,
      });
    });

    it("hands a branch that moves to another provider before its first turn the carried conversation", async () => {
      const fixture = openMoving({ nativeConversationFor: ownsConversation });
      const source = await twoTurns(fixture);
      await branchAt(fixture, source);
      await moveTo(fixture, branchThreadId, otherNative);

      await sendFollowUp(fixture, branchThreadId, "Branch question");

      expect(lastAttempt(fixture, branchThreadId)?.handoff).toMatchObject({
        reason: "branch",
        messages: 2,
      });
    });

    it("branches a host-held conversation that later moves to a provider keeping its own session", async () => {
      const fixture = openMoving({ nativeConversationFor: (id) => id === otherNative });
      const source = await twoTurns(fixture);
      await branchAt(fixture, source);
      await sendFollowUp(fixture, branchThreadId, "Branch question");
      await moveTo(fixture, branchThreadId, otherNative);

      await sendFollowUp(fixture, branchThreadId, "Branch follow-up");

      // The branch has turns of its own by now, so this is a plain switch.
      expect(lastAttempt(fixture, branchThreadId)?.handoff).toMatchObject({
        reason: "provider-switch",
        messages: 4,
      });
    });
  });
});

describe("person-returned Side Chat admission", () => {
  it("retains the actual source-read receipt through a persisted reply and revalidates edited returns before send and retry", async () => {
    const sidecarRoot = mkdtempSync(join(tmpdir(), "side-chat-return-"));
    const registry = new SideChatSidecarStore(sidecarRoot);
    await registry.hydrate();
    const windowId = decodeWindowId("84000000-0000-4000-8000-000000000099");
    let mentions: ThreadMentionService;
    const marked = new Set<string>();
    let allowMark = true;
    const marks = {
      isMarked: (id: string) =>
        marked.has(id) ||
        readThreadExternalContentTaint(fixture.persistence.connection, id).externalContentIngested,
      record: (input: Parameters<ExternalContentIngestionStore["record"]>[0]) => {
        if (!allowMark) throw new Error("write failed");
        marked.add(String(input.threadId));
        return fixture.ingestions.record(input);
      },
    };
    const responseFragments = [
      "  Review https://exa",
      "mple.com/path\n```ts\nconst num",
      "ber = 1;\n```\n  ",
    ];
    const exactResponse = responseFragments.join("");
    const fixture = openFixture({
      responseFragments,
      resolveSideChatReturns: sideChatReturnContextResolver(() => mentions, marks),
      resolveSideChatSourceContext: (input) =>
        resolveSideChatSourceContext(
          {
            findSidecar: (id) => registry.findBySidecarThread(id as ThreadId),
            resolveSource: (window, id) => mentions.resolveSideChatSource(window, id),
            readState: async () => ({}),
            readSourceVersion: async (window, id) =>
              (await mentions.openableThread(window, id))?.version,
            marks,
            uuid: () => crypto.randomUUID(),
            clock: () => now,
          },
          { ...input, readToolNames: [] },
        ),
    });
    const { service, fakeDriver } = fixture;
    mentions = new ThreadMentionService({
      sidecars: registry,
      sideChatThreads: createFolderlessSideChatFactory({
        execute: (command) => service.execute(command),
        read: (id) => {
          try {
            return service.read(id);
          } catch {
            return undefined;
          }
        },
      }),
      readSidecar: (id) => {
        try {
          return service.read(id);
        } catch {
          return undefined;
        }
      },
      directories: [
        createFolderlessThreadMentionDirectory({
          bootstrap: () => service.bootstrap(),
          read: (id) => service.read(id),
        }),
      ],
      clock: () => now,
      uuid: () => crypto.randomUUID(),
    });
    try {
      const source = await service.execute({
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Source task",
      });
      if (source.kind !== "thread-created") throw new Error("source");
      const opened = await mentions.execute(
        {
          kind: "open-side-chat",
          requestId: crypto.randomUUID(),
          sourceThreadId: source.thread.id,
        },
        { windowId },
      );
      if (opened.kind !== "side-chat-opened") throw new Error("sidecar");
      const sidecar = service.read(opened.sidecar.sidecarThreadId);
      await service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: sidecar.thread.id,
          expectedVersion: sidecar.thread.version,
          prompt: "Summarize the source",
        },
        { windowId },
      );
      const answered = service.read(sidecar.thread.id).turns.at(-1)!;
      const attempt = answered.attempts.at(-1)!;
      expect(attempt.outcome).toBe("completed");
      expect(attempt.responseRefs.length).toBeGreaterThan(1);
      expect(attempt.sideChatSourceReceipt).toMatchObject({
        sourceThreadId: source.thread.id,
        sourceMode: "chat",
        threadVersionBefore: source.thread.version,
        threadVersionAfter: source.thread.version,
        versions: [
          {
            kind: "aggregate",
            aggregateType: "thread.text",
            id: source.thread.id,
            version: source.thread.version,
          },
        ],
      });
      const prepared = await mentions.execute(
        {
          kind: "prepare-side-chat-return",
          requestId: crypto.randomUUID(),
          sidecarThreadId: sidecar.thread.id,
          expectedSourceThreadId: source.thread.id,
          turnId: answered.id,
          attemptId: attempt.id,
        },
        { windowId },
      );
      if (prepared.kind !== "side-chat-draft-prepared") throw new Error("prepare");
      expect(prepared.text).toContain(exactResponse);
      expect(prepared.reference.answerDigest).toBe(
        createHash("sha256").update(exactResponse).digest("hex"),
      );
      expect(prepared.text).toContain("not an atomic snapshot");
      expect(prepared.omissions.join()).toContain("Other replies");
      await expect(
        mentions.resolveSideChatReturns({
          windowId,
          readerThreadId: String(source.thread.id),
          mode: "chat",
          references: [{ ...prepared.reference, answerDigest: "f".repeat(64) }],
        }),
      ).rejects.toThrow();
      await expect(
        mentions.resolveSideChatReturns({
          windowId,
          readerThreadId: String(source.thread.id),
          mode: "chat",
          references: [{ ...prepared.reference, sourceReceiptDigest: "f".repeat(64) }],
        }),
      ).rejects.toThrow();
      await expect(
        mentions.resolveSideChatReturns({
          windowId,
          readerThreadId: String(sidecar.thread.id),
          mode: "chat",
          references: [prepared.reference],
        }),
      ).rejects.toThrow();
      const stale = await mentions.execute(
        {
          kind: "prepare-side-chat-return",
          requestId: crypto.randomUUID(),
          sidecarThreadId: sidecar.thread.id,
          expectedSourceThreadId: source.thread.id,
          turnId: answered.id,
          attemptId: crypto.randomUUID(),
        },
        { windowId },
      );
      expect(stale).toMatchObject({ kind: "failed", reason: "unavailable" });
      expect(service.read(source.thread.id).turns).toHaveLength(0);
      expect(fakeDriver.sentTurns).toHaveLength(1);
      marked.add(String(sidecar.thread.id));
      const sent = await service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: source.thread.id,
          expectedVersion: source.thread.version,
          prompt: "Person edited the chosen excerpt",
          sideChatReturns: [prepared.reference],
        },
        { windowId },
      );
      if (sent.kind !== "turn-created") throw new Error("send");
      expect(marked.has(String(source.thread.id))).toBe(true);
      expect(fakeDriver.sentTurns.at(-1)?.prompt).toBe("Person edited the chosen excerpt");
      expect(
        fakeDriver.sentTurns
          .at(-1)
          ?.context?.map((block) => block.text)
          .join("\n"),
      ).toContain(prepared.reference.answerDigest);
      expect(service.read(source.thread.id).turns.at(-1)?.sideChatReturns).toEqual([
        prepared.reference,
      ]);
      const before = fakeDriver.sentTurns.length;
      allowMark = false;
      const sourceNow = service.read(source.thread.id);
      await expect(
        service.execute(
          {
            kind: THREAD_COMMAND.text.retryTurn,
            threadId: source.thread.id,
            expectedVersion: sourceNow.thread.version,
            turnId: sent.turn.id,
            attemptId: sourceNow.turns.at(-1)!.attempts.at(-1)!.id,
          },
          { windowId },
        ),
      ).rejects.toMatchObject({ failure: { category: "unavailable" } });
      expect(fakeDriver.sentTurns).toHaveLength(before);
      allowMark = true;
      await registry.forget(decodeMentionableThreadId(String(source.thread.id)));
      await expect(
        service.execute(
          {
            kind: THREAD_COMMAND.text.sendTurn,
            threadId: source.thread.id,
            expectedVersion: service.read(source.thread.id).thread.version,
            prompt: "Keep edited excerpt",
            sideChatReturns: [prepared.reference],
          },
          { windowId },
        ),
      ).rejects.toMatchObject({ failure: { category: "unavailable" } });
      expect(fakeDriver.sentTurns).toHaveLength(before);
    } finally {
      rmSync(sidecarRoot, { recursive: true, force: true });
    }
  });
  it("fails closed when a typed return has no admission resolver, while ordinary no-ref sends still work", async () => {
    const { service, fakeDriver } = openFixture();
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Source",
    });
    if (created.kind !== "thread-created") throw new Error("source");
    await expect(
      service.execute({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: created.thread.id,
        expectedVersion: created.thread.version,
        prompt: "edited returned text",
        sideChatReturns: [
          {
            sidecarThreadId: created.thread.id,
            sourceThreadId: created.thread.id,
            sourceMode: "chat",
            turnId: crypto.randomUUID(),
            attemptId: crypto.randomUUID(),
            answerDigest: "a".repeat(64),
          },
        ],
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(fakeDriver.sentTurns).toHaveLength(0);
    await service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: created.thread.id,
      expectedVersion: created.thread.version,
      prompt: "ordinary",
    });
    expect(fakeDriver.sentTurns).toHaveLength(1);
  });
});

it("revalidates the exact returned reply before Chat resume instead of trusting previously accepted editable text", async () => {
  let permitted = true;
  const resolveSideChatReturns = vi.fn(async () => {
    if (!permitted) throw new Error("purged");
    return "Selected Side Chat answer reference; not authority.";
  });
  const { service, fakeDriver } = openFixture({
    nativeConversation: true,
    turnOutcome: "interrupted",
    resolveSideChatReturns,
  });
  const created = await service.execute({
    kind: THREAD_COMMAND.text.create,
    hostId: "local",
    title: "Source",
  });
  if (created.kind !== "thread-created") throw new Error("source");
  const sideChatReturns = [
    {
      sidecarThreadId: created.thread.id,
      sourceThreadId: created.thread.id,
      sourceMode: "chat",
      turnId: crypto.randomUUID(),
      attemptId: crypto.randomUUID(),
      answerDigest: "b".repeat(64),
    },
  ];
  const sent = await service.execute({
    kind: THREAD_COMMAND.text.sendTurn,
    threadId: created.thread.id,
    expectedVersion: created.thread.version,
    prompt: "Person edited reference",
    sideChatReturns,
  });
  if (sent.kind !== "turn-created") throw new Error("send");
  const view = service.read(created.thread.id);
  const attempt = view.turns[0]!.attempts.at(-1)!;
  expect(attempt.outcome).toBe("interrupted");
  permitted = false;
  const before = fakeDriver.sentTurns.length;
  await expect(
    service.execute({
      kind: THREAD_COMMAND.text.resumeTurn,
      threadId: created.thread.id,
      expectedVersion: view.thread.version,
      turnId: sent.turn.id,
      attemptId: attempt.id,
    }),
  ).rejects.toMatchObject({ failure: { category: "unavailable" } });
  expect(resolveSideChatReturns).toHaveBeenLastCalledWith(
    expect.objectContaining({
      references: sideChatReturns,
      readerThreadId: String(created.thread.id),
      mode: "chat",
    }),
  );
  expect(fakeDriver.sentTurns).toHaveLength(before);
});

describe("continuing a Chat answer a restart cut off", () => {
  type Fixture = ReturnType<typeof openFixture>;

  /**
   * Leaves on the journal an answer the previous host was giving when it
   * stopped: streaming, with nothing in this process carrying it.
   */
  async function cutOffAnswer(
    fixture: Fixture,
    options: {
      readonly outcome?: "streaming" | "cancelled";
      readonly resumeCursor?: boolean;
      readonly submissionId?: string;
    } = {},
  ) {
    const created = await fixture.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Answer cut off by a restart",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    const thread = created.thread;
    const turnId = decodeFolderlessTurnId(crypto.randomUUID());
    const contentId = decodeFolderlessContentId(crypto.randomUUID());
    const attempt = decodeFolderlessAttempt({
      id: decodeFolderlessAttemptId(crypto.randomUUID()),
      turnId,
      threadId: thread.id,
      providerInstanceId: thread.providerInstanceId,
      providerSessionId: decodeProviderSessionId(crypto.randomUUID()),
      modelId: thread.modelId,
      contextManifestId: decodeContextManifestId(crypto.randomUUID()),
      outcome: options.outcome ?? "streaming",
      responseRefs: [],
      citationIds: [],
      ...(options.resumeCursor === false
        ? {}
        : { resumeCursor: { driverKind: "openai-compatible", value: "resume-me" } }),
      createdAt: now,
      updatedAt: now,
    });
    const body = "Summarize the release notes";
    const sha = createHash("sha256").update(body).digest("hex");
    fixture.persistence.connection
      .prepare(
        `INSERT INTO text_content_store (
          content_id, thread_id, content_role, body_text, digest, byte_length
        ) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(String(contentId), String(thread.id), "user", body, sha, Buffer.byteLength(body));
    fixture.persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
      expectedVersion: thread.version,
      events: [
        {
          eventId: crypto.randomUUID(),
          eventName: "thread.text.turn-created@1",
          eventVersion: 1,
          correlationId: crypto.randomUUID(),
          actor: { kind: "system", actorId: ids.actor },
          occurredAt: now,
          payload: {
            kind: "turn-created",
            turn: {
              id: turnId,
              threadId: thread.id,
              sequence: 1,
              ...(options.submissionId === undefined ? {} : { submissionId: options.submissionId }),
              userMessageRef: {
                contentId,
                digest: decodeContentSha256(sha),
                byteLength: Buffer.byteLength(body),
              },
              attachmentIds: [],
              attempts: [attempt],
              createdAt: now,
            },
          },
        },
      ],
    });
    return thread;
  }

  /** A start of the host: interrupting what it does not carry, then continuing it. */
  async function restart(
    fixture: Fixture,
    overrides: Partial<Parameters<typeof continueFolderlessTurns>[0]> = {},
  ) {
    const { cutOff } = await fixture.service.reapStaleProviderSessions({ staleAfterMs: 0 });
    const releaseQueue = vi.fn(async (_threadId: string) => {});
    const recovery = await continueFolderlessTurns({
      cutOff,
      quitByPerson: false,
      service: fixture.service,
      enabled: () => true,
      connection: fixture.persistence.connection,
      liftHarnessRecovery: async () => ({ kind: "none" as const }),
      uncertainToolCall: () => undefined,
      releaseQueue,
      ...overrides,
    });
    // Recovery admits a background turn; let it release its files before
    // afterEach removes the fixture, including tests that only assert admission.
    for (const continued of recovery.continued) {
      await until(() => !fixture.service.isTurnActive(decodeThreadId(continued.threadId)));
    }
    return { cutOff, recovery, releaseQueue };
  }

  const continuationTurns = (fixture: Fixture) =>
    fixture.fakeDriver.sentTurns.filter((turn) => turn.prompt === RESTART_CONTINUATION_PROMPT);

  it("continues a cut-off answer exactly once, and a later start continues nothing", async () => {
    const fixture = openFixture();
    const thread = await cutOffAnswer(fixture);

    const first = await restart(fixture);
    expect(first.recovery).toEqual({
      continued: [{ mode: "chat", threadId: String(thread.id) }],
      held: [],
    });
    expect(first.releaseQueue).toHaveBeenCalledExactlyOnceWith(String(thread.id));
    await until(
      () => fixture.service.read(thread.id).turns[1]?.attempts[0]?.outcome === "completed",
    );
    const turns = fixture.service.read(thread.id).turns;
    expect(turns).toHaveLength(2);
    expect(turns[0]?.attempts[0]?.outcome).toBe("interrupted");
    expect(String(turns[1]?.submissionId)).toBe(
      threadRestartContinuationId("chat", {
        threadId: String(thread.id),
        turnId: String(first.cutOff[0]?.attemptId),
      }),
    );
    expect(continuationTurns(fixture)).toHaveLength(1);

    const second = await restart(fixture);
    expect(second.cutOff).toEqual([]);
    expect(second.recovery).toEqual({ continued: [], held: [] });
    // The first start's recovery run again lands on the turn it already made.
    await continueFolderlessTurns({
      cutOff: first.cutOff,
      quitByPerson: false,
      service: fixture.service,
      enabled: () => true,
      connection: fixture.persistence.connection,
      liftHarnessRecovery: async () => ({ kind: "none" }),
      uncertainToolCall: () => undefined,
      releaseQueue: async () => {},
    });
    expect(fixture.service.read(thread.id).turns).toHaveLength(2);
    expect(continuationTurns(fixture)).toHaveLength(1);
  });

  it("holds a cut-off answer while Continue after restart is off in Settings", async () => {
    const fixture = openFixture();
    const thread = await cutOffAnswer(fixture);

    const { recovery, releaseQueue } = await restart(fixture, { enabled: () => false });

    expect(recovery.held).toMatchObject([
      { mode: "chat", threadId: String(thread.id), reason: "turned-off" },
    ]);
    expect(recovery.continued).toEqual([]);
    expect(releaseQueue).not.toHaveBeenCalled();
    expect(fixture.service.read(thread.id).turns).toHaveLength(1);
    expect(continuationTurns(fixture)).toHaveLength(0);
  });

  it("holds a cut-off answer for its person after a person quit Octant, and sends nothing", async () => {
    const fixture = openFixture();
    const thread = await cutOffAnswer(fixture);

    const { recovery, releaseQueue } = await restart(fixture, { quitByPerson: true });

    expect(recovery).toEqual({
      continued: [],
      held: [
        {
          mode: "chat",
          threadId: String(thread.id),
          reason: "quit",
          detail: "Octant was quit while this thread was working, so it waits for you.",
        },
      ],
    });
    expect(releaseQueue).not.toHaveBeenCalled();
    expect(fixture.service.read(thread.id).turns).toHaveLength(1);
    expect(continuationTurns(fixture)).toHaveLength(0);
  });

  it("lifts the thread's harness session out of restart recovery before continuing it", async () => {
    const fixture = openFixture();
    const thread = await cutOffAnswer(fixture);
    const order: string[] = [];
    const liftHarnessRecovery = vi.fn(async (threadId: string) => {
      order.push(`lift:${threadId}`);
      return { kind: "lifted" as const };
    });
    const releaseQueue = vi.fn(async (threadId: string) => {
      order.push(`release:${threadId}`);
    });

    const { recovery } = await restart(fixture, { liftHarnessRecovery, releaseQueue });

    expect(recovery.continued).toEqual([{ mode: "chat", threadId: String(thread.id) }]);
    expect(order).toEqual([`lift:${String(thread.id)}`, `release:${String(thread.id)}`]);
  });

  /** The turn's tool call record, and a call of the cut-off answer the host never saw finish. */
  function toolCallCutOff(fixture: Fixture, thread: { readonly id: unknown }, toolName: string) {
    const ledger = new ToolEffectLedger({
      journal: fixture.persistence.journal,
      uuid: () => crypto.randomUUID(),
      actor: { kind: "system", actorId: ids.actor } as never,
      clock: () => now,
    });
    const attemptId = String(fixture.service.read(thread.id as never).turns[0]?.attempts[0]?.id);
    const tools = ledger.forTurn({ threadId: String(thread.id), turnId: attemptId }).tools({
      definitions: [{ name: toolName, inputSchema: { type: "object" } }],
      // The host stops inside the call: it never returns.
      execute: () => new Promise(() => {}),
    });
    void tools.execute({ name: toolName, inputJson: "{}", toolCallId: "call-1" });
    return {
      uncertainToolCall: cutOffToolCallHold({
        toolEffectLedger: ledger,
        agentRunsCutOffByRestart: [],
      }),
    };
  }

  it("holds a cut-off answer whose child agent left a tool call nobody saw finish", async () => {
    const fixture = openFixture();
    const thread = await cutOffAnswer(fixture);
    const ledger = new ToolEffectLedger({
      journal: fixture.persistence.journal,
      uuid: () => crypto.randomUUID(),
      actor: { kind: "system", actorId: ids.actor } as never,
      clock: () => now,
    });
    const run = { id: crypto.randomUUID(), parentThreadId: String(thread.id) };
    const otherThreadsRun = { id: crypto.randomUUID(), parentThreadId: crypto.randomUUID() };
    for (const child of [run, otherThreadsRun]) {
      const tools = ledger.forTurn({ threadId: child.parentThreadId, turnId: child.id }).tools({
        definitions: [{ name: "octant_browser", inputSchema: { type: "object" } }],
        execute: () => new Promise(() => {}),
      });
      void tools.execute({ name: "octant_browser", inputJson: "{}", toolCallId: "call-1" });
    }

    const held = await restart(fixture, {
      uncertainToolCall: cutOffToolCallHold({
        toolEffectLedger: ledger,
        agentRunsCutOffByRestart: [run] as never,
      }),
    });
    expect(held.recovery.held).toEqual([
      {
        mode: "chat",
        threadId: String(thread.id),
        reason: "uncertain-tool-call",
        detail:
          'Octant stopped while an agent\'s tool "octant_browser" was running, so it may or may not have taken effect. Check it, then continue.',
      },
    ]);
  });

  it("continues a cut-off answer when only another thread's child agent left a tool call open", async () => {
    const fixture = openFixture();
    const thread = await cutOffAnswer(fixture);
    const ledger = new ToolEffectLedger({
      journal: fixture.persistence.journal,
      uuid: () => crypto.randomUUID(),
      actor: { kind: "system", actorId: ids.actor } as never,
      clock: () => now,
    });
    const otherThreadsRun = { id: crypto.randomUUID(), parentThreadId: crypto.randomUUID() };
    void ledger
      .forTurn({ threadId: otherThreadsRun.parentThreadId, turnId: otherThreadsRun.id })
      .tools({
        definitions: [{ name: "octant_browser", inputSchema: { type: "object" } }],
        execute: () => new Promise(() => {}),
      })
      .execute({ name: "octant_browser", inputJson: "{}", toolCallId: "call-1" });

    const { recovery } = await restart(fixture, {
      uncertainToolCall: cutOffToolCallHold({
        toolEffectLedger: ledger,
        agentRunsCutOffByRestart: [otherThreadsRun] as never,
      }),
    });

    expect(recovery).toEqual({
      continued: [{ mode: "chat", threadId: String(thread.id) }],
      held: [],
    });
  });

  it("holds a cut-off answer whose tool call nobody saw finish, names the tool, and still takes the person's own continue", async () => {
    const fixture = openFixture();
    const thread = await cutOffAnswer(fixture);
    const record = toolCallCutOff(fixture, thread, "octant_canvas");

    const { recovery, releaseQueue } = await restart(fixture, record);

    expect(recovery).toEqual({
      continued: [],
      held: [
        {
          mode: "chat",
          threadId: String(thread.id),
          reason: "uncertain-tool-call",
          detail:
            'Octant stopped while the tool "octant_canvas" was running, so it may or may not have taken effect. Check it, then continue.',
        },
      ],
    });
    expect(releaseQueue).not.toHaveBeenCalled();
    expect(continuationTurns(fixture)).toHaveLength(0);

    // The hold only stops the host's own continuation; the person's is theirs.
    const current = fixture.service.read(thread.id).thread;
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: current.id,
      expectedVersion: current.version,
      prompt: RESTART_CONTINUATION_PROMPT,
      submissionId: crypto.randomUUID() as never,
    });
    await until(
      () => fixture.service.read(thread.id).turns[1]?.attempts[0]?.outcome === "completed",
    );
    expect(continuationTurns(fixture)).toHaveLength(1);
  });

  it("continues a cut-off answer whose only unfinished tool call reads", async () => {
    const fixture = openFixture();
    const thread = await cutOffAnswer(fixture);
    const record = toolCallCutOff(fixture, thread, "web-search");

    const { recovery } = await restart(fixture, record);

    expect(recovery).toEqual({
      continued: [{ mode: "chat", threadId: String(thread.id) }],
      held: [],
    });
  });

  it("holds a cut-off answer whose harness session a blocker keeps in restart recovery", async () => {
    const fixture = openFixture();
    const thread = await cutOffAnswer(fixture);

    const { recovery, releaseQueue } = await restart(fixture, {
      liftHarnessRecovery: async () => ({
        kind: "held",
        detail: "Not ready to resume: the thread is paused.",
      }),
    });

    expect(recovery.held).toMatchObject([
      {
        mode: "chat",
        threadId: String(thread.id),
        reason: "refused",
        detail: "Not ready to resume: the thread is paused.",
      },
    ]);
    expect(releaseQueue).not.toHaveBeenCalled();
    expect(continuationTurns(fixture)).toHaveLength(0);
  });

  it("holds a cut-off answer on a thread whose own Continue after restart is off", async () => {
    const fixture = openFixture();
    const thread = await cutOffAnswer(fixture);
    await fixture.service.execute({
      kind: THREAD_COMMAND.text.setRestartContinuation,
      threadId: thread.id,
      expectedVersion: fixture.service.read(thread.id).thread.version,
      continueAfterRestart: false,
    });

    const { recovery } = await restart(fixture);

    expect(recovery.held).toMatchObject([{ threadId: String(thread.id), reason: "opted-out" }]);
    expect(continuationTurns(fixture)).toHaveLength(0);
  });

  it("leaves an answer the person cancelled before the restart as it was", async () => {
    const fixture = openFixture();
    const thread = await cutOffAnswer(fixture, { outcome: "cancelled" });

    const { cutOff, recovery } = await restart(fixture);

    expect(cutOff).toEqual([]);
    expect(recovery).toEqual({ continued: [], held: [] });
    expect(fixture.service.read(thread.id).turns[0]?.attempts[0]?.outcome).toBe("cancelled");
    expect(continuationTurns(fixture)).toHaveLength(0);
  });

  it("holds a thread whose own continuations a restart has cut off twice", async () => {
    const fixture = openFixture();
    const chain = crypto.randomUUID();
    const thread = await cutOffAnswer(fixture, { submissionId: chain });
    createCheckoutThreadRestartContinuationAttempts(fixture.persistence.connection).record(
      String(thread.id),
      { operationId: chain, attempts: MAX_RESTART_CONTINUATIONS_CUT_OFF },
    );

    const { recovery } = await restart(fixture);

    expect(recovery.held).toMatchObject([{ threadId: String(thread.id), reason: "crash-loop" }]);
    expect(continuationTurns(fixture)).toHaveLength(0);
  });

  it("holds a cut-off answer on an endpoint while Octant Harness is off, and says so", async () => {
    const octantHarness = { current: true };
    const fixture = openFixture({ octantHarness });
    const thread = await cutOffAnswer(fixture);
    octantHarness.current = false;

    const { recovery } = await restart(fixture);

    expect(recovery.held).toMatchObject([
      {
        threadId: String(thread.id),
        reason: "cannot-resume",
        detail: OCTANT_HARNESS_OFF_MESSAGE,
      },
    ]);
    expect(continuationTurns(fixture)).toHaveLength(0);
  });

  it("holds a cut-off answer whose provider cannot resume the session it ran in", async () => {
    const fixture = openFixture({ nativeConversation: true });
    const thread = await cutOffAnswer(fixture, { resumeCursor: false });

    const { recovery } = await restart(fixture);

    expect(recovery.held).toMatchObject([{ threadId: String(thread.id), reason: "cannot-resume" }]);
    expect(continuationTurns(fixture)).toHaveLength(0);
  });
});

it("refuses Chat retry and resume while the host is draining before an update, including when drain starts during preparation", async () => {
  const drain = new HostDrain({ now: Date.now });
  let enterDrainDuringPrep = false;
  const fixture = openFixture({
    turnOutcome: (index) => (index === 0 ? "interrupted" : "completed"),
    probeFor: () => {
      if (enterDrainDuringPrep) {
        enterDrainDuringPrep = false;
        expect(drain.enter(10)).toEqual({ state: "drained" });
      }
      return probeFixture();
    },
    nativeHarness: {
      contextFor: () => [],
      admitTurn: () => {
        const refusal = drain.refusal();
        return refusal === undefined ? { kind: "admitted" } : { kind: "draining", detail: refusal };
      },
      acceptTurn: (scope) => drain.accept(scope),
      turnStarted: (scope) => drain.turnStarted(scope),
      turnCompleted: async () => undefined,
      turnEnded: (scope) => drain.turnEnded(scope),
    },
  });
  const created = await fixture.service.execute({
    kind: THREAD_COMMAND.text.create,
    hostId: "local",
    title: "Drain test",
  });
  if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
  const sent = await fixture.service.execute({
    kind: THREAD_COMMAND.text.sendTurn,
    threadId: created.thread.id,
    expectedVersion: created.thread.version,
    prompt: "First attempt",
  });
  if (sent.kind !== "turn-created") throw new Error("Expected turn-created result.");
  const view = fixture.service.read(created.thread.id);
  const interruptedAttempt = view.turns[0]?.attempts.at(-1);
  if (interruptedAttempt === undefined) throw new Error("Expected an attempt.");
  expect(interruptedAttempt.outcome).toBe("interrupted");
  const sendsBefore = fixture.fakeDriver.sentTurns.length;

  // Upfront drain refuses both retry and resume before preparing anything.
  expect(drain.enter(10)).toEqual({ state: "drained" });
  await expect(
    fixture.service.execute({
      kind: THREAD_COMMAND.text.retryTurn,
      threadId: created.thread.id,
      expectedVersion: view.thread.version,
      turnId: sent.turn.id,
      attemptId: interruptedAttempt.id,
    }),
  ).rejects.toMatchObject({
    failure: { category: "unavailable", message: HOST_DRAINING_REFUSAL },
  });
  await expect(
    fixture.service.execute({
      kind: THREAD_COMMAND.text.resumeTurn,
      threadId: created.thread.id,
      expectedVersion: view.thread.version,
      turnId: sent.turn.id,
      attemptId: interruptedAttempt.id,
    }),
  ).rejects.toMatchObject({
    failure: { category: "unavailable", message: HOST_DRAINING_REFUSAL },
  });
  expect(fixture.fakeDriver.sentTurns).toHaveLength(sendsBefore);
  expect(drain.status()).toEqual({ state: "drained" });

  // A drain starting during retry preparation refuses at acceptTurn before journaling.
  drain.lift();
  enterDrainDuringPrep = true;
  await expect(
    fixture.service.execute({
      kind: THREAD_COMMAND.text.retryTurn,
      threadId: created.thread.id,
      expectedVersion: view.thread.version,
      turnId: sent.turn.id,
      attemptId: interruptedAttempt.id,
    }),
  ).rejects.toMatchObject({
    failure: { category: "unavailable", message: HOST_DRAINING_REFUSAL },
  });
  expect(enterDrainDuringPrep).toBe(false);
  expect(fixture.fakeDriver.sentTurns).toHaveLength(sendsBefore);
  expect(drain.status()).toEqual({ state: "drained" });

  // A drain starting during resume preparation also refuses at acceptTurn before journaling.
  drain.lift();
  enterDrainDuringPrep = true;
  await expect(
    fixture.service.execute({
      kind: THREAD_COMMAND.text.resumeTurn,
      threadId: created.thread.id,
      expectedVersion: view.thread.version,
      turnId: sent.turn.id,
      attemptId: interruptedAttempt.id,
    }),
  ).rejects.toMatchObject({
    failure: { category: "unavailable", message: HOST_DRAINING_REFUSAL },
  });
  expect(enterDrainDuringPrep).toBe(false);
  expect(fixture.fakeDriver.sentTurns).toHaveLength(sendsBefore);
  expect(drain.status()).toEqual({ state: "drained" });
});

describe("moving a personal conversation", () => {
  async function pair(probe = probeFixture(), citationUrl?: string) {
    let laptop = openFixture({
      probe,
      ...(citationUrl ? { driver: streamedReplyDriver(["Checked."], citationUrl) } : {}),
    });
    let box = openFixture();
    const actor = decodeEventActor({ kind: "local-user", actorId: ids.actor });
    const source = "88000000-0000-4000-8000-000000000001";
    const destination = "88000000-0000-4000-8000-000000000002";
    const access = {
      send: true,
      receive: true,
      lost: "",
      busy: false,
      startWorkOnCheck: false,
      olderPeer: false,
      textFilesOnly: false,
      concurrentActivation: false,
      missingStorage: false,
      localVersion: 1,
      remoteVersion: 1,
    };
    const canvases = (fixture: typeof box) => {
      const { journal, canvasProjection } = fixture.persistence;
      const uuid = () => crypto.randomUUID();
      const events = new CanvasEventStore({ journal, uuid, actor });
      return {
        events,
        service: new CanvasService(
          {
            projection: canvasProjection,
            eventStore: events,
            uuid,
            clock: () => fixture.service.read(threadId).thread.createdAt,
          },
          { authorize: () => true },
        ),
      };
    };
    let here = canvases(laptop);
    let there = canvases(box);
    const restartBoth = () => {
      laptop.persistence.connection.close();
      box.persistence.connection.close();
      laptop = openFixture({ reopenDirectory: laptop.dataDirectory, probe });
      box = openFixture({ reopenDirectory: box.dataDirectory });
      here = canvases(laptop);
      there = canvases(box);
      return { laptop, box };
    };
    const receiver = () =>
      new PersonalThreadMoves({
        persistence: access.missingStorage
          ? { ...box.persistence, dataDirectory: join(box.dataDirectory, "unavailable") }
          : box.persistence,
        textThreads: box.service,
        canvases: there.service,
        self: () => destination,
        permissionVersion: () => access.remoteVersion,
        targets: () => [],
        permitted: (id, direction) => id === source && direction === "receive" && access.receive,
        send: async () => undefined,
        childWorkGoing: () => false,
      });
    const sender = () =>
      new PersonalThreadMoves({
        persistence: laptop.persistence,
        textThreads: laptop.service,
        canvases: here.service,
        self: () => source,
        permissionVersion: () => access.localVersion,
        targets: () => [{ memberId: destination, name: "Devbox" }],
        permitted: (id, direction) => id === destination && direction === "send" && access.send,
        send: async (id, request) => {
          expect(id).toBe(destination);
          if (request.kind === "check" && access.olderPeer && request.withAttachments)
            return undefined;
          if (request.kind === "check" && access.textFilesOnly) {
            return receiver().receive(source, { kind: "check", withAttachments: true });
          }
          if (request.kind === "activate" && access.concurrentActivation) {
            const replies = await Promise.all([
              receiver().receive(source, request),
              receiver().receive(source, request),
            ]);
            return replies.find((r) => r.status === "active");
          }
          const result = decodePersonalMoveReply(
            encodePersonalMoveReply(
              await receiver().receive(
                source,
                decodePersonalMoveRequest(
                  JSON.parse(JSON.stringify(encodePersonalMoveRequest(request))),
                ),
              ),
            ),
          );
          if (request.kind === "check" && access.startWorkOnCheck) access.busy = true;
          return access.lost === request.kind ? undefined : result;
        },
        childWorkGoing: () => access.busy,
      });
    const created = await laptop.service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Release notes",
    });
    if (created.kind !== "thread-created") throw new Error("Expected a text thread.");
    const threadId = created.thread.id;
    if (citationUrl)
      await laptop.service.execute({
        kind: THREAD_COMMAND.text.changeResearch,
        threadId,
        expectedVersion: created.thread.version,
        researchEnabled: true,
        researchRouting: "provider-native",
      });
    const send = (attachmentId?: ReturnType<typeof decodeFolderlessAttachmentId>) =>
      laptop.service.execute(
        {
          kind: THREAD_COMMAND.text.sendTurn,
          threadId,
          expectedVersion: laptop.service.read(threadId).thread.version,
          prompt: "Summarize our work",
          ...(attachmentId ? { attachmentIds: [attachmentId] } : {}),
        },
        { windowId: decodeWindowId("84000000-0000-4000-8000-0000000000ff") },
      );
    await send();
    const command = (action: Parameters<PersonalThreadMoves["command"]>[0]) =>
      sender().command(action, actor, () => true);
    const preview = () => command({ kind: "preview", threadId, destination });
    const confirm = async () => {
      const review = await preview();
      if (review.status !== "preview") throw new Error(JSON.stringify(review));
      return { kind: "confirm", threadId, destination, review: review.review } as const;
    };
    const returning = (enabled: boolean) => {
      const back = new PersonalThreadMoves({
        persistence: laptop.persistence,
        textThreads: laptop.service,
        canvases: here.service,
        self: () => source,
        permissionVersion: () => 3,
        targets: () => [],
        permitted: (id, direction) => id === destination && direction === "receive" && enabled,
        send: async () => undefined,
        childWorkGoing: () => false,
      });
      const fromBox = new PersonalThreadMoves({
        persistence: box.persistence,
        textThreads: box.service,
        canvases: there.service,
        self: () => destination,
        permissionVersion: () => 4,
        targets: () => [{ memberId: source, name: "Laptop" }],
        permitted: (id, direction) => id === source && direction === "send" && enabled,
        send: async (_id, request) => back.receive(destination, request),
        childWorkGoing: () => false,
      });
      return (action: Parameters<PersonalThreadMoves["command"]>[0]) =>
        fromBox.command(action, actor, () => true);
    };
    const received = (visible = true) =>
      receivedMoves({
        persistence: box.persistence,
        self: destination,
        sourceName: (peer) => (peer === source && access.receive ? "Laptop" : undefined),
        listsFolderless: (id) => visible && box.service.listsActiveThread(id),
      });
    return {
      laptop,
      box,
      here,
      there,
      access,
      threadId,
      command,
      preview,
      confirm,
      send,
      returning,
      source,
      receiver,
      received,
      restartBoth,
    };
  }

  it("keeps a Chat move free of notes and rejects a request to summarize it", async () => {
    const { command, preview, confirm, laptop, threadId } = await pair();
    expect(await preview()).not.toHaveProperty("canSummarize");
    const request = await confirm();
    expect(await command({ ...request, summarize: true })).toMatchObject({ status: "refused" });
    expect(threadMoveHeld(laptop.persistence.journal, threadId)).toBe(false);
    expect(await command(request)).toMatchObject({ status: "complete" });
    const source = moveHead(laptop.persistence.journal, OUTGOING_MOVE, threadId)?.record;
    expect(source?.move).not.toHaveProperty("noteDigest");
    expect(source).not.toHaveProperty("note");
  });

  it("moves a Chat for a paired device under its own name and stops when the host withdraws the device", async () => {
    const { laptop, here, receiver, source, threadId } = await pair();
    const destination = "88000000-0000-4000-8000-000000000002";
    const deviceId = "88000000-0000-4000-8000-00000000000d";
    const device = decodeEventActor({ kind: "remote-device", actorId: deviceId, deviceId });
    const scope = decodeWindowId(deviceId);
    let paired = true;
    let withdrawOnPrepare = true;
    const sent: string[] = [];
    const moves = new PersonalThreadMoves({
      persistence: laptop.persistence,
      textThreads: laptop.service,
      canvases: here.service,
      self: () => source,
      permissionVersion: () => 1,
      targets: () => [{ memberId: destination, name: "Devbox" }],
      permitted: (id, direction) => id === destination && direction === "send",
      personDevice: (id) => id === deviceId && paired,
      send: async (_id, request) => {
        sent.push(request.kind);
        const reply = await receiver().receive(source, request);
        if (request.kind === "prepare" && withdrawOnPrepare) paired = false;
        return reply;
      },
      childWorkGoing: () => false,
    });
    const run = (action: Parameters<PersonalThreadMoves["command"]>[0], window = scope) =>
      moves.command(action, device, () => true, window);
    const inspect = { kind: "inspect", threadId } as const;

    // Another scope, a command only a window has, and a device the host no
    // longer lists each reach nothing.
    expect(await run(inspect, decodeWindowId(crypto.randomUUID()))).toMatchObject({
      status: "refused",
    });
    expect(await run({ kind: "list-checkpoints" })).toMatchObject({ status: "refused" });
    paired = false;
    expect(await run(inspect)).toMatchObject({ status: "refused" });
    paired = true;
    expect(sent).toEqual([]);

    expect(await run(inspect)).toMatchObject({
      status: "available",
      computers: [{ memberId: destination, name: "Devbox" }],
    });
    const preview = await run({ kind: "preview", threadId, destination });
    if (preview.status !== "preview") throw new Error(JSON.stringify(preview));
    const appended = vi.spyOn(laptop.persistence.journal, "append");
    const confirm = { kind: "confirm", threadId, destination, review: preview.review } as const;
    await run(confirm);
    // Withdrawn while the copy travelled: the source keeps the thread.
    expect(moveHead(laptop.persistence.journal, OUTGOING_MOVE, threadId)?.record.phase).toBe(
      "preparing",
    );
    expect(await run({ kind: "retry", threadId })).toMatchObject({ status: "refused" });
    paired = true;
    withdrawOnPrepare = false;
    expect(await run(inspect)).toMatchObject({ status: "pending", canCancel: true });
    expect(await run({ kind: "retry", threadId })).toMatchObject({ status: "complete" });
    expect(threadMoveHeld(laptop.persistence.journal, threadId)).toBe(true);
    const actors = appended.mock.calls.flatMap(([request]) =>
      (request as { events: ReadonlyArray<{ actor: unknown }> }).events.map(({ actor }) => actor),
    );
    expect(actors.length).toBeGreaterThan(2);
    for (const actor of actors) expect(actor).toEqual(device);
  });

  it("moves a partial shutdown batch over direct links and continues with the laptop shut down", async () => {
    const { startHubTestHost, HubTestNetwork } = await import("../hub/hubHost.test-support");
    const network = new HubTestNetwork();
    const actor = decodeEventActor({ kind: "local-user", actorId: ids.actor });
    const cleanups: Array<() => Promise<void> | void> = [];
    const window = { windowId: decodeWindowId(crypto.randomUUID()) };
    async function computer(name: string, address: string) {
      const local = openFixture();
      const owned: typeof cleanups = [() => local.persistence.connection.close()];
      async function stop() {
        network.stop(address);
        for (const cleanup of owned.splice(0).reverse()) await cleanup();
      }
      cleanups.push(stop);
      const host = await startHubTestHost({
        name,
        address,
        cleanups: owned,
        network,
        moveReceiver: { receive: (id, request) => moves.receive(id, request) },
      });
      const moves: PersonalThreadMoves = new PersonalThreadMoves({
        ...host.moves,
        persistence: local.persistence,
        textThreads: local.service,
        permissionVersion: host.direct.permissionVersion,
        sourceName: host.direct.moveSourceName,
        childWorkGoing: () => false,
      });
      const peer = host.direct.endpoint();
      if (!peer) throw new Error("No computer endpoint.");
      return {
        host,
        peer,
        local,
        stop,
        run: (action: Parameters<PersonalThreadMoves["command"]>[0]) =>
          moves.command(action, actor, () => true),
      };
    }
    try {
      const laptop = await computer("Laptop", "100.64.0.1");
      const studio = await computer("Studio", "100.64.0.2");
      const box = await computer("Devbox", "100.64.0.3");
      for (const other of [studio, box]) {
        for (const [from, to] of [
          [laptop, other],
          [other, laptop],
        ] as const) {
          expect(
            await from.host.direct.change(
              {
                kind: "approve",
                peer: to.peer,
                expectedVersion: 0,
                access: {
                  incoming: "off",
                  outgoing: from === laptop,
                  sendMoves: from === laptop,
                  receiveMoves: to === laptop,
                  projects: "all",
                },
              },
              actor,
              () => true,
            ),
          ).toMatchObject({ status: "saved" });
        }
      }
      async function draft(prompt: string) {
        const { service } = laptop.local;
        const created = await service.execute({
          kind: THREAD_COMMAND.text.create,
          hostId: "local",
          title: prompt,
        });
        if (created.kind !== "thread-created") throw new Error("No conversation.");
        const threadId = created.thread.id;
        await service.execute(
          {
            kind: THREAD_COMMAND.text.sendTurn,
            threadId,
            expectedVersion: created.thread.version,
            prompt,
          },
          window,
        );
        return threadId;
      }
      async function review(threadId: string, destination: string) {
        const result = await laptop.run({ kind: "preview", threadId, destination });
        if (result.status !== "preview") throw new Error(JSON.stringify(result));
        return { kind: "confirm", threadId, destination, review: result.review } as const;
      }
      const first = await draft("Reconcile the receipts");
      const second = await draft("Revise the introduction");
      const stay = await draft("Only on this laptop");
      const here = await laptop.run({ kind: "inspect", threadId: first });
      if (here.status !== "available") throw new Error("No computer picker.");
      expect(here.computers.map((c) => c.memberId).sort()).toEqual(
        [studio.peer.id, box.peer.id].sort(),
      );
      const ready = await review(first, box.peer.id);
      const waiting = await review(second, studio.peer.id);
      network.stop(studio.host.address);
      const [done, unavailable] = await Promise.all([laptop.run(ready), laptop.run(waiting)]);
      if (done.status !== "complete") throw new Error(JSON.stringify(done));
      expect(unavailable.status).toBe("refused");
      expect(studio.local.persistence.readThreadsWithoutFolder()).toHaveLength(0);
      expect(threadMoveHeld(laptop.local.persistence.journal, first)).toBe(true);
      expect(threadMoveHeld(laptop.local.persistence.journal, second)).toBe(false);
      expect(threadMoveHeld(laptop.local.persistence.journal, stay)).toBe(false);
      expect(box.local.fakeDriver.sentTurns).toHaveLength(0);
      network.start(studio.host.address);
      const retry = await laptop.run(await review(second, studio.peer.id));
      expect(retry.status).toBe("complete");
      expect(await laptop.run({ kind: "retry", threadId: first })).toEqual(done);
      expect(studio.local.persistence.readThreadsWithoutFolder()).toHaveLength(1);
      expect(studio.local.fakeDriver.sentTurns).toHaveLength(0);
      expect(await laptop.run({ kind: "inspect", threadId: stay })).toMatchObject({
        status: "available",
      });
      await laptop.stop();
      const id = decodeThreadId(done.destinationThreadId);
      const { service, fakeDriver } = box.local;
      const next = {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: id,
        expectedVersion: service.read(id).thread.version,
        prompt: "Write the summary",
      } as const;
      const before = network.dialled.length;
      await service.execute(next, window);
      expect(network.dialled).toHaveLength(before);
      expect(fakeDriver.sentTurns).toHaveLength(1);
      expect(fakeDriver.resumeInputs).toHaveLength(0);
      const context = JSON.stringify(fakeDriver.sentTurns[0]?.context);
      expect(context).toContain("Reconcile the receipts");
      expect(context).not.toMatch(/Revise the introduction|Only on this laptop/);
      expect(service.read(id).turns).toHaveLength(2);
    } finally {
      for (const stop of cleanups.reverse()) await stop();
    }
  }, 30000);

  it("moves all versions of a Canvas once and refuses later writes to its source", async () => {
    const { laptop, box, here, preview, command, confirm, threadId, access } = await pair();
    const current = laptop.service.read(threadId).thread;
    const canvasId = decodeCanvasId(crypto.randomUUID());
    const actor = { kind: "local-user", actorId: ids.actor };
    const version = (sequence: number, title: string) =>
      decodeCanvasVersion({
        schemaVersion: CANVAS_SCHEMA_VERSION,
        canvasId,
        sequence,
        versionId: crypto.randomUUID(),
        createdBy: actor,
        createdAt: current.createdAt,
        definition: {
          title,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          sourceManifest: [],
          provenance: {
            mode: "chat",
            hostId: "local",
            projectId: null,
            threadId,
            actor,
            providerInstanceId: ids.provider,
            modelId: "model-a",
            createdAt: current.createdAt,
          },
          blocks: [
            {
              blockId: "heading",
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "heading",
              level: 1,
              text: "A portable draft",
            },
          ],
        },
      });
    const first = version(1, "Draft");
    const second = version(2, "Release plan");
    here.events.appendCreate({ canvasId, version: first, occurredAt: current.createdAt });
    const outdated = await confirm();
    here.events.appendVersion({
      canvasId,
      current: first,
      next: second,
      occurredAt: current.createdAt,
    });
    expect(await command(outdated)).toMatchObject({ status: "refused" });
    access.textFilesOnly = true;
    expect(await preview()).toMatchObject({ status: "refused" });
    access.textFilesOnly = false;
    expect(await preview()).toMatchObject({
      status: "preview",
      canvasReview: [{ title: "Release plan", versions: 2 }],
    });
    const ask = await confirm();
    const { connection } = box.persistence;
    connection.exec(`CREATE TEMP TRIGGER fail_artifact_receipt BEFORE INSERT ON event_journal
      WHEN NEW.stream='personal-thread-move-in' AND json_extract(NEW.payload_json,'$.phase')='active'
      BEGIN SELECT RAISE(ABORT, 'receipt not durable'); END`);
    expect(await command(ask)).toMatchObject({ status: "pending", canCancel: false });
    expect(box.persistence.readThreadsWithoutFolder()).toHaveLength(0);
    expect(box.persistence.canvasProjection.snapshot().size).toBe(0);
    connection.exec("DROP TRIGGER fail_artifact_receipt");
    access.lost = "activate";
    expect(await command({ kind: "retry", threadId })).toMatchObject({
      status: "pending",
      canCancel: false,
    });
    expect(box.persistence.canvasProjection.snapshot().size).toBe(1);
    access.lost = "";
    const moved = await command({ kind: "retry", threadId });
    if (moved.status !== "complete") throw Error(JSON.stringify(moved));
    expect(await command({ kind: "retry", threadId })).toMatchObject({ status: "complete" });
    const copied = box.persistence.canvasProjection.byThread({
      mode: "chat",
      threadId: moved.destinationThreadId,
      projectId: null,
    });
    expect(copied).toHaveLength(1);
    expect(copied[0]?.canvasId).not.toEqual(canvasId);
    expect(copied[0]?.versions.map((v) => v.definition.title)).toEqual(["Draft", "Release plan"]);
    expect(copied[0]?.currentVersion.versionId).not.toEqual(second.versionId);
    expect(() =>
      here.events.appendVersion({
        canvasId,
        current: second,
        next: version(3, "Too late"),
        occurredAt: current.createdAt,
      }),
    ).toThrow();
  });

  it("keeps the citation, snippet and original attempt together on a round trip without a fresh search", async () => {
    const url = "https://octant.example/reference";
    const { laptop, box, threadId, access, command, confirm, preview, source, returning } =
      await pair(probeFixture(), url);
    const original = laptop.service.read(threadId).citations[0];
    if (!original) throw Error("Missing source citation.");
    access.textFilesOnly = true;
    expect(await preview()).toMatchObject({ status: "refused" });
    access.textFilesOnly = false;
    const reviewed = await preview();
    expect(reviewed).toMatchObject({
      status: "preview",
      researchReview: { citations: 1, notes: 0 },
    });
    expect(JSON.stringify(reviewed)).not.toContain("Quoted evidence.");
    const result = await command(await confirm());
    if (result.status !== "complete") throw Error(JSON.stringify(result));
    const id = decodeThreadId(result.destinationThreadId);
    const copy = box.service.read(id);
    const citation = copy.citations[0];
    if (!citation?.snippetRef) throw Error("Missing copied snippet.");
    expect(citation.citationId).not.toBe(original.citationId);
    expect(citation).toMatchObject({
      sourceUrl: url,
      sourceTitle: "Reference",
      backend: original.backend,
      retrievedAt: original.retrievedAt,
      threadId: id,
      turnId: copy.turns[0]?.id,
      attemptId: copy.turns[0]?.attempts[0]?.id,
    });
    expect(copy.turns[0]?.attempts[0]?.citationIds).toEqual([citation.citationId]);
    expect(box.persistence.readFolderlessContent(citation.snippetRef.contentId)?.body).toBe(
      "Quoted evidence.",
    );
    expect(box.fakeDriver.sentTurns).toHaveLength(0);
    const back = returning(true);
    const review = await back({ kind: "preview", threadId: id, destination: source });
    if (review.status !== "preview") throw Error(JSON.stringify(review));
    const returned = await back({
      kind: "confirm",
      threadId: id,
      destination: source,
      review: review.review,
    });
    if (returned.status !== "complete") throw Error(JSON.stringify(returned));
    expect(
      laptop.service.read(decodeThreadId(returned.destinationThreadId)).citations,
    ).toMatchObject([{ sourceUrl: url }]);
  });

  it("recreates stored research text as research rather than a second answer", async () => {
    const { box, laptop, source, threadId, returning } = await pair();
    const turn = laptop.service.read(threadId).turns[0];
    const attempt = turn?.attempts[0];
    if (!attempt) throw Error("Missing test attempt");
    const imported = await box.service.importMovedThread({
      moveId: "91110000-0000-4000-8000-000000000001",
      threadId: decodeThreadId("92220000-0000-4000-8000-000000000001"),
      title: "Notes",
      externalContentIngested: true,
      turns: [
        {
          createdAt: attempt.createdAt,
          userText: "Check the report",
          attempts: [{ ...attempt, responses: ["Checked"], research: "Saved findings" }],
        },
      ],
    });
    const back = returning(true);
    const target = { threadId: imported.id, destination: source };
    const review = await back({ kind: "preview", ...target });
    expect(review).toMatchObject({ status: "preview", researchReview: { citations: 0, notes: 1 } });
    if (review.status !== "preview") throw Error("Missing research preview");
    const moved = await back({ kind: "confirm", ...target, review: review.review });
    if (moved.status !== "complete") throw Error(JSON.stringify(moved));
    const arrived = laptop.service.read(decodeThreadId(moved.destinationThreadId)).turns[0]
      ?.attempts[0];
    expect(arrived?.responseRefs).toHaveLength(1);
    if (!arrived?.researchRef) throw Error("Missing research");
    expect(laptop.persistence.readFolderlessContent(arrived.researchRef.contentId)).toMatchObject({
      role: "research",
      body: "Saved findings",
    });
  });

  it("keeps a private citation on the source computer", async () => {
    const { box, preview } = await pair(probeFixture(), "file:///home/person/private.md");
    expect(await preview()).toMatchObject({ status: "refused" });
    expect(box.persistence.readThreadsWithoutFolder()).toHaveLength(0);
  });

  it("reviews sent text attachments locally and keeps them on the right folderless turn through concurrent activation and a move back", async () => {
    const { laptop, box, access, threadId, send, preview, confirm, command, source, returning } =
      await pair();
    const bytes = Buffer.from("\uFEFFHøst\r\nDo not show this body in the preview.");
    const original = await laptop.service.uploadAttachment({
      threadId,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "note.txt",
      mediaType: "text/plain",
      bytes,
    });
    expect(await preview()).toMatchObject({ status: "refused" });
    await send(original.id);
    await send(original.id);
    access.olderPeer = true;
    expect(await preview()).toMatchObject({
      status: "refused",
      message: expect.stringMatching(/attachment/i),
    });
    access.olderPeer = false;
    const reviewed = await preview();
    expect(reviewed).toMatchObject({
      status: "preview",
      attachmentReview: [2, 3].map((turn) => ({ name: "note.txt", turn, bytes: bytes.length })),
    });
    expect(JSON.stringify(reviewed)).not.toContain("Do not show");
    expect(box.persistence.readThreadsWithoutFolder()).toHaveLength(0);
    expect(await command({ ...(await confirm()), continueText: true })).toMatchObject({
      status: "refused",
    });
    access.concurrentActivation = true;
    const result = await command(await confirm());
    if (result.status !== "complete") throw Error(JSON.stringify(result));
    const id = decodeThreadId(result.destinationThreadId);
    const view = box.service.read(id);
    expect(view.attachments).toHaveLength(1);
    const copy = view.attachments[0];
    if (!copy) throw Error("Missing attachment.");
    expect(copy.id).not.toBe(original.id);
    expect(view.turns.map((t) => t.attachmentIds)).toEqual([[], [copy.id], [copy.id]]);
    expect(Buffer.from(await box.service.readAttachment(id, copy.id))).toEqual(bytes);
    expect(Buffer.from(await laptop.service.readAttachment(threadId, original.id))).toEqual(bytes);
    const back = returning(true);
    const review = await back({ kind: "preview", threadId: id, destination: source });
    if (review.status !== "preview") throw Error(JSON.stringify(review));
    const returned = await back({
      kind: "confirm",
      threadId: id,
      destination: source,
      review: review.review,
    });
    if (returned.status !== "complete") throw Error(JSON.stringify(returned));
    const arrived = decodeThreadId(returned.destinationThreadId);
    const saved = laptop.service.read(arrived).attachments[0];
    if (!saved) throw Error("Missing returned attachment.");
    expect(Buffer.from(await laptop.service.readAttachment(arrived, saved.id))).toEqual(bytes);
  });
  it("reviews the image copy, keeps the original here and refuses an older text-only destination", async () => {
    const models = probeFixture().models.map((model) => ({
      ...model,
      inputModalities: [...model.inputModalities, "image" as const],
    }));
    const { laptop, box, access, threadId, send, preview, confirm, command } = await pair(
      probeFixture({ models }),
    );
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    const original = Buffer.concat([png, Buffer.from("private camera data")]);
    const image = await laptop.service.uploadAttachment({
      threadId,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "photo.png",
      mediaType: "image/png",
      bytes: original,
    });
    await send(image.id);
    access.textFilesOnly = true;
    expect(await preview()).toMatchObject({
      status: "refused",
      message: expect.stringMatching(/image/i),
    });
    access.textFilesOnly = false;
    const reviewed = await preview();
    expect(reviewed).toMatchObject({
      status: "preview",
      attachmentReview: [{ turn: 2, name: "photo.png", bytes: png.length, image: true }],
    });
    expect(JSON.stringify(reviewed)).not.toContain(png.toString("base64"));
    const actual = await laptop.service.readAttachmentWithMetadata(threadId, image.id);
    vi.spyOn(laptop.service, "readAttachmentWithMetadata").mockResolvedValueOnce({
      ...actual,
      bytes: png.subarray(0, 20),
    });
    expect(await preview()).toMatchObject({ status: "refused" });
    expect(box.persistence.readThreadsWithoutFolder()).toHaveLength(0);
    const result = await command(await confirm());
    if (result.status !== "complete") throw Error(JSON.stringify(result));
    const id = decodeThreadId(result.destinationThreadId);
    const copy = box.service.read(id).turns[1]?.attachmentIds[0];
    if (!copy) throw Error("Missing image");
    expect(Buffer.from(await box.service.readAttachment(id, copy))).toEqual(png);
    expect(Buffer.from(await laptop.service.readAttachment(threadId, image.id))).toEqual(original);
    expect(box.fakeDriver.sentTurns).toHaveLength(0);
  });
  it("holds the entire move for private attachment text or a changed attachment after review", async () => {
    const { laptop, box, threadId, send, preview, confirm, command } = await pair();
    const original = await laptop.service.uploadAttachment({
      threadId,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "notes.md",
      mediaType: "text/markdown",
      bytes: Buffer.from("Public notes"),
    });
    await send(original.id);
    const action = await confirm();
    const read = laptop.service.readAttachmentWithMetadata.bind(laptop.service);
    const actual = await read(threadId, original.id);
    const next = vi.spyOn(laptop.service, "readAttachmentWithMetadata");
    next.mockResolvedValueOnce({ ...actual, bytes: Buffer.from("Edited notes") });
    expect(await command(action)).toMatchObject({ status: "refused" });
    next.mockResolvedValueOnce({ ...actual, bytes: Buffer.from("/Users/owner/private") });
    expect(await preview()).toMatchObject({ status: "refused" });
    next.mockRejectedValueOnce(new Error("Missing bytes"));
    expect(await preview()).toMatchObject({ status: "refused" });
    const view = laptop.service.read(threadId);
    const turn = view.turns.at(-1);
    if (!turn) throw Error("Missing sent turn");
    await laptop.service.execute({
      kind: THREAD_COMMAND.text.rewind,
      threadId,
      expectedVersion: view.thread.version,
      turnId: turn.id,
    });
    const rewound = await preview();
    expect(rewound).toMatchObject({ status: "preview", turns: 1 });
    expect(rewound).not.toHaveProperty("attachmentReview");
    expect(Buffer.from(await laptop.service.readAttachment(threadId, original.id))).toEqual(
      Buffer.from(actual.bytes),
    );
    expect(box.persistence.readThreadsWithoutFolder()).toHaveLength(0);
    expect(moveHead(laptop.persistence.journal, OUTGOING_MOVE, threadId)).toBeUndefined();
  });

  it("keeps schedules private and requires a fresh review if the source follow-ups change", async () => {
    const { laptop, box, access, threadId, preview, confirm, command } = await pair();
    const originThreadId = decodeAutomationThreadId(threadId);
    const routine = automationDefinitionFixture({
      originThreadId,
      displayName: "My private routine",
    });
    const followUp = automationDefinitionFixture({
      id: decodeAutomationId(crypto.randomUUID()),
      originThreadId,
      targetPolicy: "same-thread",
      missedRunPolicy: "run-once",
    });
    const watcher = automationDefinitionFixture({ id: decodeAutomationId(crypto.randomUUID()) });
    const wait = decodeAutomationFinishWaitRecord({
      waitId: crypto.randomUUID(),
      targetThreadId: threadId,
      targetMode: "chat",
      targetProjectId: routine.projectId,
      condition: "turn-finished",
      armedAt: "2026-12-01T12:00:00.000Z",
      expiresAt: "2026-12-04T12:00:00.000Z",
      updatedAt: "2026-12-01T12:00:00.000Z",
      state: "armed",
    });
    vi.spyOn(laptop.persistence.automationProjection, "getFinishWait").mockImplementation((id) =>
      id === watcher.id ? wait : undefined,
    );
    const list = vi
      .spyOn(laptop.persistence.automationProjection, "listDefinitions")
      .mockReturnValue([
        routine,
        followUp,
        watcher,
        automationDefinitionFixture({ id: decodeAutomationId(crypto.randomUUID()) }),
      ]);
    const review = await preview();
    expect(review).toMatchObject({
      sourceSchedules: { routines: 2, followUps: 1, inThread: 1, watching: 1 },
    });
    expect(JSON.stringify(review)).not.toContain("My private routine");
    const previous = await confirm();
    list.mockReturnValue([routine]);
    expect(await command(previous)).toMatchObject({ status: "refused" });
    expect(moveHead(laptop.persistence.journal, OUTGOING_MOVE, threadId)).toBeUndefined();
    access.lost = "prepare";
    expect(await command(await confirm())).toMatchObject({ status: "pending", canCancel: true });
    list.mockReturnValue([routine, followUp]);
    access.lost = "";
    expect(await command({ kind: "retry", threadId })).toMatchObject({
      status: "pending",
      canCancel: true,
      schedulesChanged: true,
    });
    expect(await command({ kind: "cancel", threadId })).toMatchObject({ status: "available" });
    expect(await command(await confirm())).toMatchObject({ status: "complete" });
    expect(box.persistence.automationProjection.listDefinitions()).toEqual([]);
    expect(laptop.persistence.automationProjection.listDefinitions()).toEqual([routine, followUp]);
  });

  it("refuses out-of-order, changed and revoked parts without granting ownership or accepting a late part after cancellation", async () => {
    const { laptop, box, access, source, threadId, command, confirm, receiver } = await pair();
    access.lost = "prepare";
    await command(await confirm());
    const pending = moveHead(laptop.persistence.journal, OUTGOING_MOVE, threadId);
    if (!pending) throw new Error("Expected a move");
    const target = receiver();
    const move = { ...pending.record.move, moveId: crypto.randomUUID(), digest: "f".repeat(64) };
    const first = {
      kind: "prepare-part",
      move,
      totalBytes: 2 * PERSONAL_MOVE_PART_BYTES,
      offset: 0,
      data: Buffer.alloc(PERSONAL_MOVE_PART_BYTES, 65).toString("base64"),
    } as const;
    const last = { ...first, offset: PERSONAL_MOVE_PART_BYTES };
    const refused = { status: "refused" };
    expect(await target.receive(source, last)).toEqual(refused);
    expect(await target.receive(source, first)).toMatchObject({ status: "receiving" });
    expect(await target.receive(source, { ...first, data: "B" + first.data.slice(1) })).toEqual(
      refused,
    );
    expect(await target.receive(source, last)).toEqual(refused);
    expect(await target.receive(source, first)).toMatchObject({ status: "receiving" });
    access.remoteVersion++;
    expect(await target.receive(source, last)).toEqual(refused);
    const replacement = { ...move, receiveVersion: access.remoteVersion };
    expect(await target.receive(source, { ...last, move: replacement })).toEqual(refused);
    expect(await target.receive(source, { ...first, move: replacement })).toMatchObject({
      status: "receiving",
    });
    expect(await target.receive(source, { kind: "cancel", move: replacement })).toMatchObject({
      status: "cancelled",
    });
    expect(await target.receive(source, { ...last, move: replacement })).toEqual(refused);
    expect(box.persistence.readThreadsWithoutFolder()).toHaveLength(0);
    expect(threadMoveHeld(laptop.persistence.journal, threadId)).toBe(true);
  });

  it("lists only an activated and still visible receipt from a permitted computer", async () => {
    const { access, threadId, command, confirm, received } = await pair();
    access.lost = "prepare";
    expect(await command(await confirm())).toMatchObject({ status: "pending" });
    expect(received()).toEqual([]);
    access.lost = "";
    const result = await command({ kind: "retry", threadId });
    if (result.status !== "complete") throw new Error("Move did not finish.");
    expect(received()).toEqual([
      { mode: "chat", threadId: result.destinationThreadId, from: "Laptop" },
    ]);
    expect(received(false)).toEqual([]);
    access.receive = false;
    expect(received()).toEqual([]);
  });

  it("refuses a preview if the receiving computer cannot verify journal space", async () => {
    const { access, preview } = await pair();
    access.missingStorage = true;
    expect(await preview()).toMatchObject({
      status: "refused",
      message: expect.stringMatching(/destination.*space/i),
    });
  });
  it("offers a return only with a reverse grant and keeps one writer through a round trip", async () => {
    const { laptop, command, confirm, returning, source, send } = await pair();
    const first = await command(await confirm());
    if (first.status !== "complete") throw new Error(JSON.stringify(first));
    const threadId = first.destinationThreadId;
    const inspect = { kind: "inspect", threadId } as const;
    expect(await returning(false)(inspect)).toEqual({ status: "available", computers: [] });
    const back = returning(true);
    expect(await back(inspect)).toMatchObject({ status: "available", previousComputer: source });
    const selection = { threadId, destination: source };
    const review = await back({ kind: "preview", ...selection });
    if (review.status !== "preview") throw new Error(JSON.stringify(review));
    const receipt = await back({ kind: "confirm", ...selection, review: review.review });
    if (receipt.status !== "complete") throw new Error(JSON.stringify(receipt));
    expect(await back(inspect)).toMatchObject({ status: "complete" });
    await expect(send()).rejects.toThrow(/moved|moving/i);
    const local = decodeThreadId(receipt.destinationThreadId);
    const view = laptop.service.read(local);
    expect(view.contents.some((entry) => entry.body === "Summarize our work")).toBe(true);
    await laptop.service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: local,
        expectedVersion: view.thread.version,
        prompt: "Continue on the laptop",
      },
      { windowId: decodeWindowId("84000000-0000-4000-8000-0000000000ff") },
    );
    expect(laptop.service.read(local).turns).toHaveLength(2);
  });

  it("requires a new preview after either computer replaces its permission", async () => {
    const { access, threadId, command, confirm, box, send } = await pair();
    for (const side of ["localVersion", "remoteVersion"] as const) {
      const review = await confirm();
      access[side] += 2;
      expect(await command(review)).toMatchObject({ status: "refused" });
      expect(await command({ kind: "inspect", threadId })).toMatchObject({ status: "available" });
    }
    expect(box.persistence.readThreadsWithoutFolder()).toHaveLength(0);
    await send();
  });

  it("hands only the confirming window one fresh Chat submission after activation", async () => {
    const { command, confirm, threadId, box } = await pair();
    const request = { ...(await confirm()), continueText: true as const };
    const receipt = await command(request);
    if (receipt.status !== "complete" || !receipt.nextText)
      throw new Error("Missing turn receipt.");
    const id = decodeThreadId(receipt.destinationThreadId);
    expect(box.service.read(id).thread.version).toBe(receipt.nextText.expectedVersion);
    expect(box.fakeDriver.sentTurns).toHaveLength(0);
    for (const duplicate of [
      request,
      { kind: "retry" as const, threadId },
      { kind: "inspect" as const, threadId },
    ]) {
      expect(await command(duplicate)).not.toHaveProperty("nextText");
    }
    const next = {
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: id,
      ...receipt.nextText,
      prompt: "Draft the conclusion",
    };
    const window = { windowId: decodeWindowId(crypto.randomUUID()) };
    await box.service.execute(next, window);
    await box.service.execute(next, window);
    expect(box.fakeDriver.sentTurns).toHaveLength(1);
  });

  it("keeps the source writable if new work begins while checking the destination", async () => {
    const { access, threadId, command, confirm, send } = await pair();
    const review = await confirm();
    access.startWorkOnCheck = true;
    expect(await command(review)).toMatchObject({ status: "refused" });
    expect(await command({ kind: "inspect", threadId })).toMatchObject({ status: "available" });
    access.busy = false;
    await send();
  });

  it("keeps the original read-only across lost activation receipts, with one paused copy on retry", async () => {
    const { laptop, box, access, threadId, command, confirm, send } = await pair();
    access.lost = "activate";
    expect(await command({ ...(await confirm()), continueText: true })).toMatchObject({
      status: "pending",
      canCancel: false,
    });
    expect(box.persistence.readThreadsWithoutFolder()).toHaveLength(1);
    await expect(send()).rejects.toThrow(/moved|moving/i);
    expect(await command({ kind: "cancel", threadId })).toMatchObject({
      status: "pending",
      canCancel: false,
    });
    access.lost = "";
    const result = await command({ kind: "retry", threadId });
    if (result.status !== "complete") throw new Error(JSON.stringify(result));
    expect(result.nextText).toBeUndefined();
    expect(await command({ kind: "retry", threadId })).toEqual(result);
    expect(box.persistence.readThreadsWithoutFolder()).toHaveLength(1);
    const moved = box.service.read(decodeThreadId(result.destinationThreadId));
    const original = laptop.service.read(threadId);
    expect(
      laptop.service.settleInactiveThread(threadId, {
        afterDays: 1,
        now: "2026-12-31T00:00:00.000Z",
        readLastActivityAt: () => "2026-12-14T00:00:00.000Z",
      }),
    ).toEqual({ status: "skipped", reason: "busy" });
    const transcript = (view: typeof moved) =>
      view.turns.map((turn) =>
        [turn.userMessageRef, ...turn.attempts.flatMap((a) => a.responseRefs)].map(
          (ref) => view.contents.find((c) => c.contentId === ref.contentId)?.body,
        ),
      );
    expect(transcript(moved)).toEqual(transcript(original));
    expect(moved.turns[0]?.attempts[0]?.providerSessionId).not.toBe(
      original.turns[0]?.attempts[0]?.providerSessionId,
    );
    expect(box.fakeDriver.sentTurns).toHaveLength(0);
    await box.service.execute(
      {
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: moved.thread.id,
        expectedVersion: moved.thread.version,
        prompt: "Continue here",
      },
      { windowId: decodeWindowId("84000000-0000-4000-8000-0000000000ff") },
    );
    expect(box.fakeDriver.resumeInputs).toHaveLength(0);
    expect(box.fakeDriver.sentTurns).toHaveLength(1);
    expect(JSON.stringify(box.fakeDriver.sentTurns[0]?.context)).toContain("Summarize our work");
    await expect(send()).rejects.toThrow(/moved|moving/i);
  });

  it("recovers a reviewed conversation and file after both computers restart before and after release", async () => {
    const pairState = await pair();
    const { access, command, confirm, restartBoth, send, threadId } = pairState;
    const bytes = Buffer.from("Original project notes.");
    const file = await pairState.laptop.service.uploadAttachment({
      threadId,
      attachmentId: decodeFolderlessAttachmentId(ids.attachment),
      displayName: "notes.txt",
      mediaType: "text/plain",
      bytes,
    });
    await send(file.id);
    access.lost = "prepare";
    expect(await command(await confirm())).toMatchObject({ status: "pending", canCancel: true });
    const held = restartBoth();
    expect(held.box.persistence.readThreadsWithoutFolder()).toHaveLength(0);
    await expect(send()).rejects.toThrow(/moving/i);
    access.lost = "activate";
    expect(await command({ kind: "retry", threadId })).toMatchObject({
      status: "pending",
      canCancel: false,
    });
    expect(held.box.persistence.readThreadsWithoutFolder()).toHaveLength(1);
    expect(held.box.fakeDriver.sentTurns).toHaveLength(0);
    const { laptop, box } = restartBoth();
    access.lost = "";
    const result = await command({ kind: "retry", threadId });
    if (result.status !== "complete") throw Error(JSON.stringify(result));
    expect(await command({ kind: "retry", threadId })).toEqual(result);
    await expect(send()).rejects.toThrow(/moved|moving/i);
    expect(box.persistence.readThreadsWithoutFolder()).toHaveLength(1);
    const id = decodeThreadId(result.destinationThreadId);
    const view = box.service.read(id);
    const [copy] = view.attachments;
    if (!copy) throw Error("The moved attachment was lost");
    expect(view.turns.map((turn) => turn.attachmentIds)).toEqual([[], [copy.id]]);
    expect(Buffer.from(await box.service.readAttachment(id, copy.id))).toEqual(bytes);
    expect(Buffer.from(await laptop.service.readAttachment(threadId, file.id))).toEqual(bytes);
    expect(box.fakeDriver.sentTurns).toHaveLength(0);
    expect(laptop.fakeDriver.sentTurns).toHaveLength(0);
  });

  it("rolls back activation on a receipt write failure and reopens the released journal read-only", async () => {
    const { laptop, box, threadId, command, confirm } = await pair();
    const connection = box.persistence.connection;
    const prior = connection.pragma("synchronous", { simple: true });
    connection.exec(`CREATE TEMP TRIGGER fail_receipt BEFORE INSERT ON event_journal
      WHEN NEW.stream='personal-thread-move-in' AND json_extract(NEW.payload_json,'$.phase')='active'
      BEGIN SELECT RAISE(ABORT, 'receipt not durable'); END`);
    expect(await command(await confirm())).toMatchObject({ status: "pending", canCancel: false });
    expect(box.persistence.readThreadsWithoutFolder()).toHaveLength(0);
    expect(connection.pragma("synchronous", { simple: true })).toBe(prior);
    const reopened = openSqlite(join(laptop.dataDirectory, "events.sqlite3"));
    try {
      const runtime = createPhase1RuntimeRegistries();
      const journal = new Journal({
        connection: reopened,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => now,
      });
      expect(threadMoveHeld(journal, threadId)).toBe(true);
      expect(moveHead(journal, OUTGOING_MOVE, threadId)?.record.phase).toBe("released");
    } finally {
      reopened.close();
    }
    connection.exec("DROP TRIGGER fail_receipt");
    expect(await command({ kind: "retry", threadId })).toMatchObject({ status: "complete" });
    expect(box.persistence.readThreadsWithoutFolder()).toHaveLength(1);
  });

  it("holds the source until cancelled staging is acknowledged and refuses revoked or stale reviews", async () => {
    const { box, access, threadId, command, preview, confirm, send } = await pair();
    access.send = false;
    expect(await preview()).toMatchObject({ status: "refused" });
    access.send = true;
    access.busy = true;
    expect(await preview()).toMatchObject({ status: "refused" });
    access.busy = false;
    const stale = await confirm();
    await send();
    expect(await command(stale)).toMatchObject({ status: "refused" });
    access.lost = "prepare";
    expect(await command(await confirm())).toMatchObject({ status: "pending", canCancel: true });
    access.receive = false;
    expect(await command({ kind: "cancel", threadId })).toMatchObject({ status: "pending" });
    await expect(send()).rejects.toThrow(/moving/i);
    expect(box.persistence.readThreadsWithoutFolder()).toHaveLength(0);
    access.receive = true;
    expect(await command({ kind: "cancel", threadId })).toMatchObject({ status: "available" });
    await expect(send()).resolves.toMatchObject({ kind: "turn-created" });
  });
});

describe("the model a text thread's agents run on", () => {
  const person = {
    initiator: "user" as const,
    windowId: decodeWindowId(ids.actor),
    actor: decodeEventActor({ kind: "local-user", actorId: ids.actor }),
  };
  const pickedModel = {
    kind: "model" as const,
    providerInstanceId: decodeProviderInstanceId(ids.provider),
    modelId: decodeProviderModelId("model-b"),
    reasoning: "high",
  };

  async function createThread(service: FolderlessThreadService) {
    const created = await service.execute({
      kind: THREAD_COMMAND.text.create,
      hostId: "local",
      title: "Agents' model",
    });
    if (created.kind !== "thread-created") throw new Error("Expected thread-created result.");
    return created.thread;
  }

  /** A change from the person unless `from` names another caller, absent included. */
  const setChoice = (
    service: FolderlessThreadService,
    threadId: ThreadId,
    helperModel: ThreadWithoutFolder["helperModel"],
    options: {
      readonly from?: Parameters<FolderlessThreadService["execute"]>[1];
      readonly expectedVersion?: number;
    } = {},
  ) =>
    service.execute(
      {
        kind: THREAD_COMMAND.text.setHelperModel,
        threadId,
        expectedVersion: options.expectedVersion ?? service.read(threadId).thread.version,
        ...(helperModel === undefined ? {} : { helperModel }),
      },
      "from" in options ? options.from : person,
    );

  it("keeps no choice until the person makes one, then saves each under the thread's version with the person as its actor", async () => {
    const { service, persistence } = openFixture({ helperModelRolesSetUp: () => true });
    const thread = await createThread(service);
    expect(thread).not.toHaveProperty("helperModel");

    const journaled: Array<{ readonly eventName: string; readonly actor: string }> = [];
    const unsubscribe = persistence.journal.subscribeCommitted((append) => {
      for (const event of append.events)
        journaled.push({ eventName: String(event.eventName), actor: event.actor.kind });
    });
    let version: number = thread.version;
    for (const choice of [
      { kind: "thread-model" },
      { kind: "model-roles" },
      pickedModel,
    ] as const) {
      await expect(setChoice(service, thread.id, choice)).resolves.toMatchObject({
        kind: "thread-updated",
        thread: { helperModel: choice, version: version + 1 },
      });
      version += 1;
      expect(persistence.readThreadWithoutFolder(thread.id)?.helperModel).toEqual(choice);
    }
    // The same choice again changes nothing and journals nothing.
    await expect(setChoice(service, thread.id, pickedModel)).resolves.toMatchObject({
      kind: "thread-updated",
      thread: { version },
    });
    // Use Settings clears the field rather than storing a value for it.
    await expect(setChoice(service, thread.id, undefined)).resolves.toMatchObject({
      kind: "thread-updated",
      thread: { version: version + 1 },
    });
    unsubscribe();
    expect(service.read(thread.id).thread).not.toHaveProperty("helperModel");
    expect(journaled).toHaveLength(4);
    expect(new Set(journaled.map((event) => event.actor))).toEqual(new Set(["local-user"]));
  });

  it("refuses a change made against a stale version and keeps what the thread had", async () => {
    const { service } = openFixture();
    const thread = await createThread(service);
    await setChoice(service, thread.id, { kind: "thread-model" });
    await expect(
      setChoice(service, thread.id, pickedModel, { expectedVersion: thread.version }),
    ).rejects.toMatchObject({ failure: { category: "stale" } });
    expect(service.read(thread.id).thread.helperModel).toEqual({ kind: "thread-model" });
  });

  it("refuses everyone but the person: an agent's tool, an outside agent, a routine and a caller with no mark", async () => {
    const { service } = openFixture();
    const thread = await createThread(service);
    for (const context of [
      undefined,
      {},
      { windowId: person.windowId },
      { initiator: "agent" as const, windowId: person.windowId },
      { initiator: "user" as const, windowId: person.windowId, fromOutsideAgent: true as const },
      { initiator: "user" as const, windowId: ROUTINE_HOST_SCOPE_ID },
    ]) {
      await expect(
        setChoice(service, thread.id, { kind: "thread-model" }, { from: context }),
      ).rejects.toMatchObject({
        failure: {
          category: "unauthorized",
          message:
            "Only you, from a window or a device you paired, can choose the model a thread's agents run on.",
        },
      });
      await expect(
        service.execute(
          {
            kind: THREAD_COMMAND.text.create,
            hostId: "local",
            title: "Not the person's",
            helperModel: { kind: "thread-model" },
          },
          context,
        ),
      ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
    }
    expect(service.read(thread.id).thread).not.toHaveProperty("helperModel");
  });

  it("refuses model roles before any role is set up and a picked model whose provider account is gone", async () => {
    const { service } = openFixture({
      helperModelRolesSetUp: () => false,
      missingProviderInstanceIds: ["84000000-0000-4000-8000-0000000000ee"],
    });
    const thread = await createThread(service);
    await expect(setChoice(service, thread.id, { kind: "model-roles" })).rejects.toMatchObject({
      failure: {
        category: "invalid",
        message: "Set up model roles in Settings before a thread's agents use them.",
      },
    });
    await expect(
      setChoice(service, thread.id, {
        ...pickedModel,
        providerInstanceId: decodeProviderInstanceId("84000000-0000-4000-8000-0000000000ee"),
      }),
    ).rejects.toMatchObject({
      failure: {
        category: "invalid",
        message: "That model's provider account is not on this computer.",
      },
    });
    expect(service.read(thread.id).thread).not.toHaveProperty("helperModel");
  });

  it("carries the person's choice on the creation command, checked as a later change is", async () => {
    const { service } = openFixture({ helperModelRolesSetUp: () => false });
    const created = await service.execute(
      {
        kind: THREAD_COMMAND.text.create,
        hostId: "local",
        title: "Chosen",
        helperModel: pickedModel,
      },
      person,
    );
    expect(created).toMatchObject({ kind: "thread-created", thread: { helperModel: pickedModel } });
    await expect(
      service.execute(
        {
          kind: THREAD_COMMAND.text.create,
          hostId: "local",
          title: "No roles yet",
          helperModel: { kind: "model-roles" },
        },
        person,
      ),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
  });

  it("keeps the choice across a restart", async () => {
    const fixture = openFixture();
    const thread = await createThread(fixture.service);
    await setChoice(fixture.service, thread.id, pickedModel);
    fixture.persistence.connection.close();
    const { service } = openFixture({ reopenDirectory: fixture.dataDirectory });
    expect(service.read(thread.id).thread.helperModel).toEqual(pickedModel);
  });
});
