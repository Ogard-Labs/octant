import { Schema } from "effect";
import { AggregateVersion, UtcTimestamp } from "./events";
import { OfferedExtensionIds } from "./extensionIdentity";
import { FinishedReceiptId } from "./finishedReceipt";
import { BrowserProfileChoice } from "./projectBrowser";
import {
  ProviderInstanceId,
  ProviderModelId,
  ProviderModelOptionValues,
  ThreadProviderHandoff,
} from "./providers";
import { NonEmptyTrimmedString } from "./schemaPrimitives";
import { ThreadId } from "./threadId";
import { ThreadHelperModel } from "./threadHelperModel";
import { ThreadActivityFields, ThreadRestFields } from "./threadRest";
import { FolderBoundRoute } from "./threadRoute";
import { ThreadDocumentDelivery } from "./threadToolSteps";
import { ThreadUsageLimitHandoff } from "./usageLimitHandoff";
import { UsageResumeThreadState } from "./usageResume";
import { ProjectWorkingFolderId, ThreadWorkingDirectory } from "./workingDirectory";

export const ThreadLifecycle = Schema.Literals([
  "active",
  "archived",
  "deleting",
  "deleted",
  "waiting",
  "interrupted",
]);
export type ThreadLifecycle = typeof ThreadLifecycle.Type;
export const ThreadLifecycleWithoutCheckout = Schema.Literals([
  "active",
  "archived",
  "deleting",
  "deleted",
]);

/** The fields owned by the thread, shared by the host and versioned transport schemas. */
export const ThreadFields = {
  id: ThreadId,
  title: NonEmptyTrimmedString,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  /**
   * Chosen values for options the selected model declares (effort, reasoning,
   * speed tier). Absent or empty means provider defaults. The server keeps only
   * values valid for the current model and hands them to the provider harness
   * on session start.
   */
  modelOptionValues: Schema.optional(ProviderModelOptionValues),
  /**
   * The thread's pending usage-resume opt-in, when a person asked the host to
   * resume a usage-limited attempt at the provider's declared reset. Journaled
   * on this thread's own stream; absent means no recovery is pending.
   */
  usageResume: Schema.optional(UsageResumeThreadState),
  /**
   * The person's opt-in to hand this thread to one named account when its
   * account hits its usage limit; see {@link ThreadUsageLimitHandoff}.
   */
  usageLimitHandoff: Schema.optional(ThreadUsageLimitHandoff),
  /**
   * The person's choice of which model this thread's helpers run on; see
   * {@link ThreadHelperModel}. Absent, the thread follows Settings.
   */
  helperModel: Schema.optional(ThreadHelperModel),
  /**
   * Set when a person turned off **Continue after restart** for this thread:
   * an answer a host restart cuts off waits for them instead of continuing by
   * itself. Absent, the host setting decides.
   */
  restartContinuationOff: Schema.optional(Schema.Literal(true)),
  /**
   * The connectors the person had marked to be offered in every new thread
   * when this thread was created. Each turn offers them, beside the turn's own
   * selections, while they stay effective and Agent access is not Off; a later
   * change to the marks leaves this thread alone. Absent means none.
   */
  offeredExtensionIds: Schema.optional(OfferedExtensionIds),
  /** A missing pin on an older thread means the same as false. */
  pinned: Schema.optional(Schema.Boolean),
  ...ThreadRestFields,
  ...ThreadActivityFields,
  version: AggregateVersion,
  createdAt: UtcTimestamp,
  updatedAt: UtcTimestamp,
} as const;

/** Shared whenever a folder is bound, whether or not there is a checkout. */
export const ThreadWorkspaceFields = {
  /** Fresh finished receipt recorded as completion evidence when a person marked the thread Done. */
  completionReceiptId: Schema.optional(FinishedReceiptId),
  /**
   * When a person marked the thread Done, dropped with the mark. A mark that
   * does not put the thread away leaves `completedAt` unset, and a finish wait
   * still needs the time it was made. Absent on a mark journaled before this
   * field existed.
   */
  markedDoneAt: Schema.optional(UtcTimestamp),
  providerHandoff: Schema.optional(ThreadProviderHandoff),
  workingDirectory: Schema.optional(ThreadWorkingDirectory),
  workingFolderId: Schema.optional(ProjectWorkingFolderId),
  /** Full access with confinement and proxied egress, without approval prompts. */
  fullAccessSandbox: Schema.optional(Schema.Boolean),
  strict: Schema.optional(Schema.Boolean),
  /** A per-run flag on the host. Clear it when the thread leaves Full access. */
  fullAccessRunFlag: Schema.optional(Schema.Literal(true)),
  /** Only the person can select provider-native delivery. */
  documentDelivery: Schema.optional(ThreadDocumentDelivery),
  /** A person's default for the thread’s new browser pages; a profile choice grants no access. */
  browserTaskProfile: Schema.optional(BrowserProfileChoice),
  /**
   * Set when a person turned on **Wake when a message arrives** for this
   * thread: a message from a sibling thread starts a turn on it while it
   * is idle, under the wake bounds. Absent, the message waits for its next turn.
   */
  messageWake: Schema.optional(Schema.Literal(true)),
  /**
   * The coordinator thread that started this worker thread, recorded by
   * the host at creation and never changed. No wire command can set it.
   */
  coordinatorThreadId: Schema.optional(ThreadId),
  /**
   * Mode of the owning coordinator when a worker is coordinated across modes
   * (for example, a Work worker started by a Code coordinator). Absent means
   * the worker's own mode; existing journals without this field replay
   * unchanged. No wire command can set it.
   */
  coordinatorMode: Schema.optional(FolderBoundRoute),
  /**
   * Set when a person turned off **Wake for coordinator** on a worker;
   * absent, a worker wakes for its own coordinator's messages.
   */
  coordinatorWakeOff: Schema.optional(Schema.Literal(true)),
} as const;
