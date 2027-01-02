import { threadCommandDecoder, threadCommandKind } from "./threadCommandSchema";
import { THREAD_COMMAND } from "./threadProtocol";
import { ThreadFields, ThreadWorkspaceFields } from "./threadFields";
import { ThreadId } from "./threadId";
import { CodeToolchainSettings } from "./codeToolchain";
import { ConversationInputPolicy } from "./conversationInputs";
import {
  GuidString,
  NonEmptyTrimmedString,
  NonNegativeInt,
  STRICT_DECODE_OPTIONS,
} from "./schemaPrimitives";
import { AnyAttachmentMediaType, NATIVE_IMAGE_ATTACHMENT_MEDIA_TYPES } from "./attachmentMediaType";
import { Effect, Schema, SchemaGetter } from "effect";
import { AgentProfileId } from "./agentProfile";
import { AggregateVersion, GlobalSequence, UtcTimestamp } from "./events";
import { ThreadReadStateFields } from "./threadReadPositions";
import { ThreadReopenFields, ThreadLimitedFields, ThreadTurnFailedFields } from "./threadRest";
import { CoordinatorProgressFields, ThreadLiveTurnFields } from "./threadLiveTurn";
import { GithubRepositoryName, GithubRepositoryOwner } from "./githubCatalogue";
import { ForgeRepositoryPath, ChangeRequestForgeId } from "./forgeIdentity";
import { GithubRepositoryHost } from "./githubOnboarding";
import { GithubIssueContextRequest } from "./githubIssueContext";
import { TerminalSessionImportRequest } from "./terminalSessions";
import { LinearIssueContextRequest } from "./linearIssueContext";
import { BindingReceiptId, BindingRevisionId, ProjectFolderPath, ProjectId } from "./projects";
import {
  CoordinatorAutoReviewByProject,
  CoordinatorBounds,
  CoordinatorChange,
  CoordinatorChangeDigest,
  CoordinatorChangePreviewed,
  CoordinatorChoices,
  CoordinatorDirection,
  CoordinatorDirectionPreviewed,
  CoordinatorPlaces,
  CoordinatorScope,
  CoordinatorOpenWorkerLimit,
  CoordinatorStartingByProject,
  CoordinatorWorkerListing,
  CoordinatorWorkerListingByProject,
  CoordinatorStartingChoice,
  CoordinatorWorkerChoice,
  CoordinatorWorkerLevel,
  MAX_COORDINATOR_DIRECTION_THREADS,
  MAX_COORDINATOR_START_AFTER,
} from "./coordinator";
import { ReviewFlowName, ReviewFlowsByProject } from "./reviewFlowNames";
import { AutoReviewer, ShieldModelChoice } from "./shield";
import { ThreadWorkingDirectory, ProjectWorkingFolderId } from "./workingDirectory";
import {
  PermissionPersistence,
  ProviderExecutionPolicy,
  ProviderInstanceId,
  ProviderModelId,
  ProviderModelOptionValues,
  ProviderUsageLimit,
} from "./providers";
import { ThreadHelperModel } from "./threadHelperModel";
import { BrowserProfileChoice } from "./projectBrowser";
import { ThreadDocumentDelivery } from "./threadToolSteps";
import {
  ThreadBoardPullRequestSummaries,
  ThreadNavigationPullRequestSummaries,
} from "./threadBoardPullRequests";
import { ThreadTouchedIssues } from "./threadTouchedIssues";
import { LinkedIssueRef, ThreadLinkedIssues } from "./threadLinkedIssues";

/** The most pull requests a thread remembers a person unlinked from it. */
export const MAX_CHECKOUT_THREAD_UNLINKED_PULL_REQUESTS = 50;

export const ThreadUnlinkedPullRequest = Schema.Struct({
  owner: GithubRepositoryOwner,
  repository: GithubRepositoryName,
  number: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999_999_999 })),
  unlinkedAt: UtcTimestamp,
});
export type ThreadUnlinkedPullRequest = typeof ThreadUnlinkedPullRequest.Type;

/** The most pull requests a thread keeps that a person linked to it by hand. */
export const MAX_CHECKOUT_THREAD_LINKED_PULL_REQUESTS = 50;

export const ThreadHandLinkedPullRequest = Schema.Struct({
  owner: GithubRepositoryOwner,
  repository: GithubRepositoryName,
  number: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999_999_999 })),
  linkedAt: UtcTimestamp,
});
export type ThreadHandLinkedPullRequest = typeof ThreadHandLinkedPullRequest.Type;
const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.String.pipe(Schema.check(Schema.isGUID()), Schema.brand<B>(brand));
const brandedString = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.Trimmed.pipe(Schema.check(Schema.isNonEmpty()), Schema.brand<B>(brand));
const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));

/** A person's check snooze names the exact head shown when they chose it. */
export const CodeCheckTarget = Schema.Struct({
  projectId: ProjectId,
  forge: Schema.Literals(["github", "gitlab"]),
  host: GithubRepositoryHost,
  repositoryOwner: Schema.String,
  repositoryName: Schema.String,
  number: PositiveInt,
  headSha: Schema.String.check(Schema.isPattern(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)),
}).check(
  Schema.makeFilter(({ forge, repositoryOwner, repositoryName }) =>
    forge === "github"
      ? Schema.is(GithubRepositoryOwner)(repositoryOwner) &&
        Schema.is(GithubRepositoryName)(repositoryName)
      : !repositoryName.includes("/") &&
        Schema.is(ForgeRepositoryPath)(repositoryOwner + "/" + repositoryName),
  ),
);
export type CodeCheckTarget = typeof CodeCheckTarget.Type;
export const isCodeCheckTarget = Schema.is(CodeCheckTarget);

const checkWaitFields = {
  generation: GuidString,
  target: CodeCheckTarget,
  outcome: Schema.Literals(["waiting", "passed", "failed", "head-changed", "closed", "link-lost"]),
} as const;
export const CodeCheckWait = Schema.Struct(checkWaitFields);
export type CodeCheckWait = typeof CodeCheckWait.Type;

/** Private companion to the ordinary Code snooze. Owned and purged by threadId. */
export const CodeCheckWaitRecorded = Schema.Struct({
  threadId: ThreadId,
  requestId: ChangeRequestForgeId,
  ...checkWaitFields,
});
export type CodeCheckWaitRecorded = typeof CodeCheckWaitRecorded.Type;
export const decodeCodeCheckWaitRecorded = Schema.decodeUnknownSync(
  CodeCheckWaitRecorded,
  STRICT_DECODE_OPTIONS,
);

export const CodeCheckoutId = brandedUuid("CodeCheckoutId");
export type CodeCheckoutId = typeof CodeCheckoutId.Type;
export const CodeFileId = brandedUuid("CodeFileId");
export type CodeFileId = typeof CodeFileId.Type;
export const CodeTerminalId = brandedUuid("CodeTerminalId");
export type CodeTerminalId = typeof CodeTerminalId.Type;
export const CodeTestRunId = brandedUuid("CodeTestRunId");
export type CodeTestRunId = typeof CodeTestRunId.Type;
export const CodeGitOperationId = brandedUuid("CodeGitOperationId");
export type CodeGitOperationId = typeof CodeGitOperationId.Type;
export const CodeReviewFindingId = brandedUuid("CodeReviewFindingId");
export type CodeReviewFindingId = typeof CodeReviewFindingId.Type;
export const ManagedRootGrantId = brandedUuid("ManagedRootGrantId");

/** Maximum host-checked "done when" conditions on one coordinator thread. */
export const MAX_COORDINATOR_DONE_WHEN_ITEMS = 16;

export const CoordinatorDoneWhenPullRequest = Schema.Struct({
  kind: Schema.Literals(["pull-request-merged", "pull-request-checks-green"]),
  repositoryOwner: GithubRepositoryOwner,
  repositoryName: GithubRepositoryName,
  number: PositiveInt,
});
export type CoordinatorDoneWhenPullRequest = typeof CoordinatorDoneWhenPullRequest.Type;

export const CoordinatorDoneWhenThread = Schema.Struct({
  kind: Schema.Literal("thread-done"),
  threadId: ThreadId,
});
export type CoordinatorDoneWhenThread = typeof CoordinatorDoneWhenThread.Type;

/**
 * One host-checked condition a person sets on a coordinator thread
 * (docs/design/coordinator-threads.md). Closed set: a pull request merged,
 * a pull request's required checks green, or a checkout thread Done.
 */
export const CoordinatorDoneWhenItem = Schema.Union([
  CoordinatorDoneWhenPullRequest,
  CoordinatorDoneWhenThread,
]);
export type CoordinatorDoneWhenItem = typeof CoordinatorDoneWhenItem.Type;

const doneWhenItemKey = (item: CoordinatorDoneWhenItem): string =>
  item.kind === "thread-done"
    ? `${item.kind}:${String(item.threadId)}`
    : `${item.kind}:${item.repositoryOwner.toLowerCase()}/${item.repositoryName.toLowerCase()}#${String(item.number)}`;

/**
 * A coordinator's host-checked "done when" condition as a person set it.
 * All listed items must hold for the condition to be satisfied.
 */
export const CoordinatorDoneWhen = Schema.Struct({
  items: Schema.Array(CoordinatorDoneWhenItem).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_COORDINATOR_DONE_WHEN_ITEMS),
    Schema.makeFilter((items) => new Set(items.map(doneWhenItemKey)).size === items.length, {
      message: "Duplicate done-when items are not permitted.",
    }),
  ),
});
export type CoordinatorDoneWhen = typeof CoordinatorDoneWhen.Type;
export const decodeCoordinatorDoneWhen = Schema.decodeUnknownSync(
  CoordinatorDoneWhen,
  STRICT_DECODE_OPTIONS,
);
export type ManagedRootGrantId = typeof ManagedRootGrantId.Type;
export const WorktreeReceiptId = brandedUuid("WorktreeReceiptId");
export type WorktreeReceiptId = typeof WorktreeReceiptId.Type;
export const CodeEvidenceContentId = brandedUuid("CodeEvidenceContentId");
export type CodeEvidenceContentId = typeof CodeEvidenceContentId.Type;
export const CheckoutRuntimeWorkId = brandedUuid("CheckoutRuntimeWorkId");
export type CheckoutRuntimeWorkId = typeof CheckoutRuntimeWorkId.Type;
export const CodeApprovalId = brandedUuid("CodeApprovalId");
export type CodeApprovalId = typeof CodeApprovalId.Type;
export const CheckoutAttachmentId = brandedUuid("CheckoutAttachmentId");
export type CheckoutAttachmentId = typeof CheckoutAttachmentId.Type;

/**
 * Code attachments are files of any type (maintainer decision, 2026-11-16). An
 * image in {@link CHECKOUT_ATTACHMENT_MEDIA_TYPES} goes to a model that reads images
 * as a picture; any other file stays in the thread's attachments folder, which
 * the session reads at every level and never writes, and the turn names its
 * path for the agent to open with its own tools.
 */
export const CHECKOUT_ATTACHMENT_MEDIA_TYPES = NATIVE_IMAGE_ATTACHMENT_MEDIA_TYPES;
export const CheckoutAttachmentMediaType = AnyAttachmentMediaType;
export type CheckoutAttachmentMediaType = typeof CheckoutAttachmentMediaType.Type;
export const MAX_CHECKOUT_ATTACHMENT_BYTES = 10_485_760;
export const MAX_CHECKOUT_TURN_ATTACHMENTS = 20;
export const MAX_CHECKOUT_ATTACHMENT_DISPLAY_NAME_LENGTH = 255;

export const CodeRepositoryId = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^repo_[a-f0-9]{64}$/)),
  Schema.brand("CodeRepositoryId"),
);
export type CodeRepositoryId = typeof CodeRepositoryId.Type;

const textEncoder = new TextEncoder();
export const MAX_CODE_RELATIVE_PATH_BYTES = 4_096;
function isCodeRelativePath(value: string): boolean {
  if (
    value.length === 0 ||
    value.includes("\0") ||
    value.includes("\\") ||
    value.startsWith("/") ||
    value.endsWith("/") ||
    value.normalize("NFC") !== value ||
    textEncoder.encode(value).byteLength > MAX_CODE_RELATIVE_PATH_BYTES
  ) {
    return false;
  }
  return value
    .split("/")
    .every((component) => component !== "" && component !== "." && component !== "..");
}
export const CodeRelativePath = Schema.String.pipe(
  Schema.check(Schema.makeFilter(isCodeRelativePath)),
  Schema.brand("CodeRelativePath"),
);
export type CodeRelativePath = typeof CodeRelativePath.Type;

/**
 * A file named in a checkout Project: relative to the checkout, or absolute inside
 * one of the Project's extra folders. The schema cannot tell an extra folder
 * from any other absolute path, so the host places an absolute path in one of
 * the Project's extra folders before it opens or reads anything.
 */
export const CodeProjectFilePath = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) => {
      if (value.startsWith("/")) {
        return value.length > 1 && !value.startsWith("//") && isCodeRelativePath(value.slice(1));
      }
      return isCodeRelativePath(value);
    }),
  ), // The brand is shared on purpose: the type is the same path, and the places
  // that join it to a root first place it in a folder.
  Schema.brand("CodeRelativePath"),
);
export type CodeProjectFilePath = typeof CodeProjectFilePath.Type;

const GitObjectId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/));
/**
 * What a checkout's HEAD points at. `none` is the head of a plain folder: a
 * checkout Project bound to a directory that is not a Git repository, allowed when
 * Code settings do not require one. It carries no object id, so every path
 * that needs a revision — branches, worktrees, diffs, pushes, pull requests —
 * has to say what it does without one rather than invent one.
 */
export const CodeCheckoutHead = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("branch"),
    name: brandedString("GitBranchName"),
    oid: GitObjectId,
  }),
  Schema.Struct({ kind: Schema.Literal("detached"), oid: GitObjectId }),
  Schema.Struct({ kind: Schema.Literal("none") }),
]);
export type CodeCheckoutHead = typeof CodeCheckoutHead.Type;

export const CodeCheckoutIdentity = Schema.Union([
  Schema.Struct({
    id: CodeCheckoutId,
    repositoryId: CodeRepositoryId,
    kind: Schema.Literal("existing-worktree"),
    availability: Schema.Literals(["available", "unavailable", "waiting"]),
    head: CodeCheckoutHead,
    observedAt: UtcTimestamp,
  }) /**
   * The bound folder itself, with no repository behind it. Its identity is a
   * digest of the canonical root rather than of a Git common directory, since
   * there is none; a relink to another folder is a different checkout.
   */,
  Schema.Struct({
    id: CodeCheckoutId,
    repositoryId: CodeRepositoryId,
    kind: Schema.Literal("plain-folder"),
    availability: Schema.Literals(["available", "unavailable", "waiting"]),
    head: Schema.Struct({ kind: Schema.Literal("none") }),
    observedAt: UtcTimestamp,
  }),
  Schema.Struct({
    id: CodeCheckoutId,
    repositoryId: CodeRepositoryId,
    kind: Schema.Literal("managed-worktree"),
    availability: Schema.Literals(["available", "unavailable", "waiting"]),
    head: CodeCheckoutHead,
    ownershipReceiptId: WorktreeReceiptId,
    observedAt: UtcTimestamp,
  }) /**
   * A folder on another machine, from the build that could bind a Project to
   * an SSH target. Those bindings are gone, but their journaled checkouts
   * still replay, so the kind stays decodable. It is never a folder of this
   * host and carries no head.
   */,
  Schema.Struct({
    id: CodeCheckoutId,
    repositoryId: CodeRepositoryId,
    kind: Schema.Literal("remote-root"),
    availability: Schema.Literals(["available", "unavailable", "waiting"]),
    head: Schema.Struct({ kind: Schema.Literal("none") }),
    observedAt: UtcTimestamp,
  }),
]);
export type CodeCheckoutIdentity = typeof CodeCheckoutIdentity.Type;

/**
 * Historical values remain readable on the wire and in journals. New clients
 * write the neutral local value for compatibility. Only repository, branch
 * and remote facts are used to perform Git operations.
 */
export const CodeDeliveryOutcomeKind = Schema.Literals([
  "investigation-result",
  "local-implementation",
  "opened-pr",
  "merged-pr",
]);
export type CodeDeliveryOutcomeKind = typeof CodeDeliveryOutcomeKind.Type;

/** Old proposals are inert and retained for replay. */
export const CodeDeliveryOutcomeProposal = Schema.Struct({
  outcomeKind: CodeDeliveryOutcomeKind,
  rationale: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1_024))),
  proposedAt: UtcTimestamp,
});
export type CodeDeliveryOutcomeProposal = typeof CodeDeliveryOutcomeProposal.Type;

export const CodeDeliveryTarget = Schema.Struct({
  branchIntent: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255)),
  remoteName: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255)),
  proposedBaseRepository: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  proposedBaseBranch: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255)),
  outcomeKind: CodeDeliveryOutcomeKind,
  confirmedAt: UtcTimestamp,
  proposedOutcome: Schema.optional(CodeDeliveryOutcomeProposal),
});
export type CodeDeliveryTarget = typeof CodeDeliveryTarget.Type;

/** Pre-outcome journals decode to the same neutral value new clients use. */
export const CODE_DELIVERY_OUTCOME_REPLAY_DEFAULT =
  "local-implementation" as const satisfies CodeDeliveryOutcomeKind;

/**
 * Backward-compatible decode of a persisted delivery target. Identical to
 * {@link CodeDeliveryTarget} except that a missing `outcomeKind` is filled with
 * {@link CODE_DELIVERY_OUTCOME_REPLAY_DEFAULT} instead of being rejected. It is
 * used only on the persistence replay path, never for validating new writes.
 */
export const PersistedCodeDeliveryTarget = Schema.Struct({
  ...CodeDeliveryTarget.fields,
  outcomeKind: CodeDeliveryOutcomeKind.pipe(
    Schema.withDecodingDefaultType(Effect.succeed(CODE_DELIVERY_OUTCOME_REPLAY_DEFAULT)),
  ),
});
export type PersistedCodeDeliveryTarget = typeof PersistedCodeDeliveryTarget.Type;

/**
 * Bound on a thread title the user types. A title is a sidebar row, not a
 * document; anything longer would be truncated on screen anyway, and bounding
 * it here keeps the journal from carrying a paragraph as an identity.
 */
export const MAX_CHECKOUT_THREAD_TITLE_LENGTH = 200;

export const ThreadLifecycleWithCheckout = Schema.Literals([
  "active",
  "archived",
  "waiting",
  "interrupted",
]);
export type ThreadLifecycleWithCheckout = typeof ThreadLifecycleWithCheckout.Type;

/**
 * Where a forked thread branched from: the thread it came out of, and the last
 * turn of that thread it inherits.
 *
 * A fork carries the source conversation through this turn as read-only context
 * on its own first turn, so its provider genuinely knows the history the
 * transcript implies rather than only appearing to. The operation id is a plain
 * UUID rather than the branded `CodeOperationId` because operations import
 * threads, not the other way round; every comparison against it is by string.
 */
export const CheckoutForkOrigin = Schema.Struct({
  threadId: ThreadId,
  throughOperationId: GuidString,
});
export type CheckoutForkOrigin = typeof CheckoutForkOrigin.Type;

/**
 * Retired: Full access once had a sandboxed form (Trusted) and an unsandboxed
 * one (Off), told apart by a thread `sandboxOff` stamp and a Settings switch.
 * They are one level now, Full access with no sandbox and no prompts, so a
 * journal or store that carries either value still decodes and the value is
 * dropped: both old forms replay as Full access.
 */
const RetiredSandboxOffSwitch = Schema.optional(Schema.Boolean).pipe(
  Schema.decodeTo(Schema.optionalKey(Schema.Never), {
    decode: SchemaGetter.omit(),
    encode: SchemaGetter.omit(),
  }),
);

export const MAX_CHECKOUT_THREAD_LINKED_CHECKOUTS = 15;

/**
 * A secondary Git checkout reachable from a multi-repository checkout thread for
 * per-repository Diff, Git, and pull-request actions. Absent on single-repo
 * threads so their records and wire payloads stay unchanged.
 */
export const CodeLinkedCheckout = Schema.Struct({
  checkoutId: CodeCheckoutId,
  repositoryId: CodeRepositoryId,
  label: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255)),
});
export type CodeLinkedCheckout = typeof CodeLinkedCheckout.Type;

export const ThreadCheckoutFields = {
  repositoryId: CodeRepositoryId,
  checkoutId: CodeCheckoutId,
  /**
   * Additional Git checkouts reachable from this thread in a multi-repository
   * checkout Project (at most 15 beside the primary checkout). Omitted on
   * single-repository threads so their journal records and wire shape stay
   * unchanged.
   */
  linkedCheckouts: Schema.optional(
    Schema.Array(CodeLinkedCheckout).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_CHECKOUT_THREAD_LINKED_CHECKOUTS),
    ),
  ),
  /**
   * Present on a coordinator thread (docs/design/coordinator-threads.md): only
   * a person sets or clears it, and while it is present its agent may start
   * workers. Under Strict the thread's own actions run under Plan's read-only
   * gate; outside Strict they follow the thread's level.
   * Absent on every thread written before coordinators existed.
   */
  coordinator: Schema.optional(Schema.Literal(true)),
  /**
   * A coordinator's wake, round and start bounds as a person set them. Absent
   * is the defaults, which is also how a coordinator journaled before the
   * bounds were settable reads.
   */
  coordinatorBounds: Schema.optional(CoordinatorBounds),
  /**
   * A coordinator's host-checked "done when" condition as a person set it.
   * Absent on ordinary threads, cleared coordinators, and threads journaled
   * before done-when conditions existed.
   */
  coordinatorDoneWhen: Schema.optional(CoordinatorDoneWhen),
  /**
   * The level a person fixed for this coordinator's workers when making it.
   * Absent, a worker starts at the level named, never above the coordinator's.
   */
  coordinatorWorkerLevel: Schema.optional(CoordinatorWorkerLevel),
  /**
   * What a coordinator a person made keeps for itself: its own models for a
   * model role, review flows off, and its default flow; see
   * {@link CoordinatorChoices}. Absent, it follows the Project in all three.
   * Only a person sets it, and Stop coordinating drops it with the role.
   */
  coordinatorChoices: Schema.optional(CoordinatorChoices),
  /**
   * The Projects and folders beside its home Project's main folder that a
   * person lets this coordinator send work to; see {@link CoordinatorScope}.
   * Absent, it works in its home Project alone. Only a person sets it, and
   * Stop coordinating drops it with the role.
   */
  coordinatorScope: Schema.optional(CoordinatorScope),
  /**
   * The coordinator a person put this thread under, though it did not start
   * it; see {@link CoordinatorDirection}. A worker has its lineage instead,
   * so the two never stand together. Only a person's command sets it.
   */
  coordinatorDirection: Schema.optional(CoordinatorDirection),
  /**
   * How the host chose this worker's model from the model roles, recorded at
   * creation (and again only when its first request failed before any work
   * and the host started it on the next model). No wire command can set it.
   */
  coordinatorChoice: Schema.optional(CoordinatorWorkerChoice),
  /**
   * The review flow this worker was started with, by the name Settings held
   * for it then. Recorded by the host at creation and never changed, so the
   * worker keeps it after Stop coordinating as it keeps its lineage. Absent on
   * a worker started without one and on every other thread. No wire command
   * can set it.
   */
  coordinatorFlow: Schema.optional(ReviewFlowName),
  /**
   * Recorded sibling worker prerequisites this worker waited on (or started
   * after) when created by its coordinator. Written only by the host at
   * creation so the dependency graph shows recorded links even after immediate
   * dispatch and across restarts. No wire command can set it.
   */
  coordinatorAfter: Schema.optional(
    Schema.Array(ThreadId).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_COORDINATOR_START_AFTER),
    ),
  ),
  /**
   * Every merged (or, under the closed rule, closed) pull request the host has
   * already accounted for when it put this thread away, those still visible first, at most 32. A thread a person takes back
   * out of the Put away shelf stays out until a pull request merges that is
   * not here, whatever its number and whichever cache still shows the older
   * ones. Absent until a merge put the thread away.
   */
  putAwayForPullRequests: Schema.optional(
    Schema.Array(
      Schema.Struct({
        baseRepository: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
        number: Schema.Int.check(Schema.isGreaterThan(0)),
        /** Absent means the pull request merged. */
        outcome: Schema.optional(Schema.Literal("closed")),
      }),
    ).check(Schema.isMaxLength(32)),
  ),
  /**
   * Pull requests a person unlinked from this thread, each with when. An
   * unlink wins over every kind of linking evidence (the delivery branch,
   * Octant's own pull-request operations, a tool call) until the thread
   * touches that pull request again after it. Absent on every thread nobody
   * unlinked from.
   */
  unlinkedPullRequests: Schema.optional(
    Schema.Array(ThreadUnlinkedPullRequest).check(
      Schema.isMaxLength(MAX_CHECKOUT_THREAD_UNLINKED_PULL_REQUESTS),
    ),
  ),
  /**
   * Pull requests a person linked to this thread by hand, each with when. A
   * link lists the pull request as a read of it does, and is never the
   * thread's own work on it. The newer of a link and an unlink of one pull
   * request holds. Absent on every thread nobody linked one to.
   */
  linkedPullRequests: Schema.optional(
    Schema.Array(ThreadHandLinkedPullRequest).check(
      Schema.isMaxLength(MAX_CHECKOUT_THREAD_LINKED_PULL_REQUESTS),
    ),
  ),
  executionPolicy: ProviderExecutionPolicy,
  permissionPersistence: PermissionPersistence,
  /**
   * The level the thread returns to when its agent asks to leave Plan and the
   * person approves. Recorded only when the thread entered Plan at its
   * agent's request (`EnterPlanMode`) and dropped when it leaves Plan; never
   * Full access, which only the person chooses. Absent on every other thread.
   */
  planReturnPolicy: Schema.optional(ProviderExecutionPolicy),
  /**
   * The profile this thread runs under, recorded so the thread can say which
   * working mode produced its posture. Optional so a journal written before
   * profiles bound threads replays as "no profile" rather than being rejected.
   * The posture itself is already in `executionPolicy`: a profile narrows it at
   * creation and is never consulted again for authority, so a profile edited
   * afterwards cannot change what a running thread may do.
   */
  profileId: Schema.optional(AgentProfileId),
  /**
   * Display name of the profile that produced this thread's posture and tool
   * allowlist. Snapshotted so a later refusal can name the profile without
   * reloading it. Optional for the same replay reason as `profileId`.
   */
  profileDisplayName: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255)),
  ),
  /**
   * The profile's tool allowlist, snapshotted at creation so a later profile
   * edit cannot change what this thread may call. Absent or empty means no
   * constraint, matching how an empty model constraint list allows every model.
   * Optional so a journal written before this field existed replays as "no
   * constraint" rather than being rejected. The live profile is never consulted
   * for this list.
   */
  toolConstraints: Schema.optional(
    Schema.Array(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128))),
  ),
  /**
   * Instructions and skill allowlist copied from the profile when this thread
   * started. Optional so a journal written before profiles contributed context
   * replays as unconstrained. Later turns read this snapshot, never the live
   * profile, so editing a profile cannot change a thread already running under
   * it.
   */
  profileContext: Schema.optional(
    Schema.Struct({
      displayName: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255)),
      instructions: Schema.optional(
        Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(100_000)),
      ),
      approvedSkillIds: Schema.Array(
        Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
      ),
    }),
  ),
  deliveryTarget: CodeDeliveryTarget,
  /**
   * Whether the harness may answer approval prompts on the user's behalf using
   * its native reviewer (Codex `auto_review`, Claude `permissionMode: "auto"`).
   * Optional so a journal written before the flag existed replays as `false`.
   * Orthogonal to the posture: the posture says what the sandbox permits and
   * which classes prompt; this says who answers the prompts. Inert under `plan`
   * and `full-access` (no prompts exist). Clamped by taint and capability.
   */
  autoApprove: Schema.optional(Schema.Boolean),
  sandboxOff: RetiredSandboxOffSwitch,
} as const;

/** Compatibility codec for the existing Code API and journal. */
export const ThreadWithCheckout = Schema.Struct({
  ...ThreadFields,
  ...ThreadWorkspaceFields,
  projectId: ProjectId,
  lifecycle: ThreadLifecycleWithCheckout,
  bindingRevisionId: BindingRevisionId,
  /**
   * Set only on a thread that was forked from another one. Optional so a
   * journal written before forking existed replays unchanged; absent means this
   * thread started on its own.
   */
  forkedFrom: Schema.optional(CheckoutForkOrigin),
  ...ThreadCheckoutFields,
});
export type ThreadWithCheckout = typeof ThreadWithCheckout.Type;

/**
 * Backward-compatible decode of a persisted thread. Identical to
 * {@link ThreadWithCheckout} except that its delivery target tolerates a missing
 * `outcomeKind` on pre-outcome journals (see
 * {@link CODE_DELIVERY_OUTCOME_REPLAY_DEFAULT}). Used only on replay.
 */
export const PersistedThreadWithCheckout = Schema.Struct({
  ...ThreadWithCheckout.fields,
  deliveryTarget: PersistedCodeDeliveryTarget,
});
export type PersistedThreadWithCheckout = typeof PersistedThreadWithCheckout.Type;

export const CodeExternalEditor = Schema.Struct({
  executable: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.makeFilter((value) => value.startsWith("/")),
  ),
  arguments: Schema.Array(Schema.String.check(Schema.isMaxLength(1_024))).check(
    Schema.makeFilter((arguments_) => arguments_.length <= 32),
  ),
});
export type CodeExternalEditor = typeof CodeExternalEditor.Type;

/** How Review shows a checkout diff: stacked files, or one file beside its pair. */
export const CodeDiffLayout = Schema.Literals(["unified", "side-by-side"]);
export type CodeDiffLayout = typeof CodeDiffLayout.Type;

/**
 * The shell a Code or Project terminal opens on a Windows host. Windows has no
 * login shell to read, and guessing a POSIX shell there opened nothing, so the
 * person names one: Windows PowerShell (`powershell`, the default, which every
 * Windows install carries), PowerShell 7 (`pwsh`), or Command Prompt (`cmd`).
 * macOS and Linux hosts keep the login shell and ignore this.
 */
export const WindowsTerminalShell = Schema.Literals(["powershell", "pwsh", "cmd"]);
export type WindowsTerminalShell = typeof WindowsTerminalShell.Type;

/**
 * Threads without a Project once had their own Code switch beside the Git
 * requirement. It folded into that requirement: a store, journal event, or
 * window from before still carries it, so it is accepted on the way in and
 * dropped, and nothing reads or reports it. Every pair the host ever stored
 * keeps the Git requirement it had; the host refused the one pair (on with
 * Git required) that would have meant something else.
 */
const RetiredDefaultFolderThreadsSwitch = Schema.optional(Schema.Boolean).pipe(
  Schema.decodeTo(Schema.optionalKey(Schema.Never), {
    decode: SchemaGetter.omit(),
    encode: SchemaGetter.omit(),
  }),
);

export const CheckoutDefaultModel = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
});

/**
 * The start of a branch name Octant generates for a new managed worktree
 * (`octant/`, `henrik/`, `wip-`). It uses the characters Octant generates and
 * none Git treats specially: no segment ends with `.` or `.lock`, and none holds
 * `..`. The domain naming policy repeats the check.
 */
export const CodeBranchPrefix = Schema.String.check(
  Schema.isMaxLength(40),
  Schema.isPattern(
    /^(?!.*\.(?:\.|(?:lock)?(?:\/|$)))[A-Za-z0-9][\w.-]*(?:\/[A-Za-z0-9][\w.-]*)*\/?$/,
  ),
);

/**
 * Conventional semantic branch prefixes a model may choose when semantic
 * branch naming is enabled. Kept as a closed list so model output can never
 * invent an arbitrary ref namespace.
 */
export const CodeSemanticBranchPrefix = Schema.Literals([
  "feat/",
  "fix/",
  "refactor/",
  "docs/",
  "test/",
  "chore/",
  "perf/",
  "build/",
  "ci/",
  "style/",
]);
export type CodeSemanticBranchPrefix = typeof CodeSemanticBranchPrefix.Type;

/**
 * How automatic restorable cleanup handles ignored files (`node_modules`,
 * build artifacts, `.env`). `"keep"` refuses cleanup when any ignored file is
 * present; `"remove"` keeps uncommitted and untracked files while allowing Git
 * to remove ignored files.
 */
export const CodeWorktreeIgnoredFilesPolicy = Schema.Literals(["keep", "remove"]);
export type CodeWorktreeIgnoredFilesPolicy = typeof CodeWorktreeIgnoredFilesPolicy.Type;

/**
 * Host-local directory where new managed worktrees are created (for example
 * `/Volumes/Data/Worktrees`, `~/worktrees`, or `D:\worktrees`). Existing
 * worktrees stay where they are.
 */
export const CodeWorktreeLocation = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(1_024),
  Schema.makeFilter(
    (value) => !value.includes("\0") && !value.includes("\n") && !value.includes("\r"),
    { message: "Worktree location cannot contain control characters." },
  ),
  Schema.makeFilter((value) => !/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(value), {
    message: "Worktree location cannot contain parent-directory segments.",
  }),
  Schema.makeFilter(
    (value) =>
      value.startsWith("/") ||
      value.startsWith("~/") ||
      value === "~" ||
      /^[A-Za-z]:[\\/]/.test(value),
    { message: "Worktree location must be an absolute path or start with ~/." },
  ),
  Schema.makeFilter((value) => !/^\/+$/.test(value) && !/^[A-Za-z]:[\\/]+$/.test(value), {
    message: "Worktree location cannot be a filesystem root.",
  }),
);
export type CodeWorktreeLocation = typeof CodeWorktreeLocation.Type;

const WorktreeInactivityDays = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 365 }));
const WorktreeSettledDays = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 365 }));

/**
 * When the host removes a managed worktree folder. Every field is optional;
 * absent is what the host did before the setting existed.
 */
export const CodeWorktreeCleanupSettings = Schema.Struct({
  /** Remove a clean, delivered worktree when its thread is archived. Absent is on. */
  onArchive: Schema.optional(Schema.Boolean),
  /**
   * Also remove, from a thread still open, a clean worktree whose commit is
   * pushed/merged or whose linked pull request is merged with no newer local
   * commits. The checkout can be restored. Absent is off.
   */
  whenMerged: Schema.optional(Schema.Boolean),
  /**
   * Remove a clean worktree nobody has worked in for this many days, from an
   * open or archived thread. The checkout can be restored. Absent is off.
   */
  inactivityDays: Schema.optional(WorktreeInactivityDays),
  /**
   * Remove a clean worktree this many days after its thread is settled. `0`
   * removes it on the next cleanup pass. The checkout can be restored. Absent
   * is off.
   */
  settledDays: Schema.optional(WorktreeSettledDays),
  /**
   * Remove a clean worktree with no commits beyond the commit it started from.
   * The checkout can be restored. Absent is off.
   */
  whenUnchanged: Schema.optional(Schema.Boolean),
  /**
   * Whether automatic restorable cleanup keeps or deletes ignored files
   * (including `.env` and build output). Absent is `"keep"`.
   */
  ignoredFiles: Schema.optional(CodeWorktreeIgnoredFilesPolicy),
});
export type CodeWorktreeCleanupSettings = typeof CodeWorktreeCleanupSettings.Type;

/**
 * Per-Project cleanup override. Setting `inactivityDays: null` or
 * `settledDays: null` explicitly turns that rule off for this Project even
 * when the every-Project policy enables it; omitting a key inherits global.
 */
export const CodeWorktreeProjectCleanupOverride = Schema.Struct({
  onArchive: Schema.optional(Schema.Boolean),
  whenMerged: Schema.optional(Schema.Boolean),
  inactivityDays: Schema.optional(Schema.NullOr(WorktreeInactivityDays)),
  settledDays: Schema.optional(Schema.NullOr(WorktreeSettledDays)),
  whenUnchanged: Schema.optional(Schema.Boolean),
  ignoredFiles: Schema.optional(CodeWorktreeIgnoredFilesPolicy),
});
export type CodeWorktreeProjectCleanupOverride = typeof CodeWorktreeProjectCleanupOverride.Type;

export const CodeWorktreeNaming = Schema.Literals(["short-id", "prompt", "semantic-model"]);
export type CodeWorktreeNaming = typeof CodeWorktreeNaming.Type;

const CodeWorktreePolicyFields = {
  /** Custom folder on this host where new worktrees are created. Absent uses the sibling worktree folder. */
  location: Schema.optional(CodeWorktreeLocation),
  /** Whether new managed worktrees default to fetching and starting from remote. Absent is on. */
  startFromOrigin: Schema.optional(Schema.Boolean),
  /** Clone installed dependencies into new worktrees. Absent is on unless overridden. */
  cloneDependencies: Schema.optional(Schema.Boolean),
  /**
   * Seconds between background fetches of each active Code checkout's
   * delivery remote. Absent is 30; `0` turns background fetch off.
   */
  backgroundFetchSeconds: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 86_400 })),
  ),
  /**
   * After a background fetch, fast-forward a Project's own folder when it is
   * on the default branch, clean, with nothing to push, and behind. Absent is off.
   */
  autoPullDefaultBranch: Schema.optional(Schema.Boolean),
  /** Absent is `octant/`. */
  branchPrefix: Schema.optional(CodeBranchPrefix),
  /** Absent is `short-id`: the prefix and a short id, with no words from the prompt. */
  branchNaming: Schema.optional(CodeWorktreeNaming),
  cleanup: Schema.optional(CodeWorktreeCleanupSettings),
};

/**
 * Per-Project worktree override. Setting `location: null` explicitly selects
 * the default sibling folder for this Project even when the every-Project
 * policy sets a custom location; omitting a key inherits global.
 */
export const CodeWorktreeProjectOverride = Schema.Struct({
  location: Schema.optional(Schema.NullOr(CodeWorktreeLocation)),
  startFromOrigin: Schema.optional(Schema.Boolean),
  /** Clone installed dependencies into new worktrees. Absent is on unless overridden. */
  cloneDependencies: Schema.optional(Schema.Boolean),
  autoPullDefaultBranch: Schema.optional(Schema.Boolean),
  branchPrefix: Schema.optional(CodeBranchPrefix),
  branchNaming: Schema.optional(CodeWorktreeNaming),
  cleanup: Schema.optional(CodeWorktreeProjectCleanupOverride),
});
export type CodeWorktreeProjectOverride = typeof CodeWorktreeProjectOverride.Type;

/** At most this many Projects may carry their own worktree settings override. */
export const MAX_WORKTREE_PROJECT_OVERRIDES = 256;

export const CodeWorktreeSettingsByProject = Schema.Record(
  ProjectId,
  CodeWorktreeProjectOverride,
).check(
  Schema.makeFilter((entries) => Object.keys(entries).length <= MAX_WORKTREE_PROJECT_OVERRIDES, {
    message: "Too many Project worktree overrides.",
  }),
);
export type CodeWorktreeSettingsByProject = typeof CodeWorktreeSettingsByProject.Type;

/** Settings › Worktrees: where new worktrees live, how they start, how branches are named, and when they are cleaned up. */
export const CodeWorktreeSettings = Schema.Struct({
  ...CodeWorktreePolicyFields,
  /** Per-Project overrides; a Project not listed follows the every-Project worktree settings above. */
  byProject: Schema.optional(CodeWorktreeSettingsByProject),
});
export type CodeWorktreeSettings = typeof CodeWorktreeSettings.Type;

const CloneEnvFilesProjectIds = Schema.Array(ProjectId).check(
  Schema.isMaxLength(MAX_WORKTREE_PROJECT_OVERRIDES),
);

export const CheckoutSettings = Schema.Struct({
  defaultModel: Schema.optional(CheckoutDefaultModel),
  defaultExecutionPolicy: ProviderExecutionPolicy,
  defaultPermissionPersistence: PermissionPersistence,
  externalEditor: Schema.optional(CodeExternalEditor),
  /**
   * Whether a checkout thread may only start in a folder that is a Git repository.
   * Off by default so Code can start in a plain folder or without a chosen
   * Project (using the default Project under `<default folder>/Code`), with
   * Git-backed features reporting unavailable when no repository is present.
   * On, a non-repository folder refuses thread start with the `git init`
   * advice.
   */
  requireGitRepository: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.succeed(false))),
  allowDefaultFolderThreads: RetiredDefaultFolderThreadsSwitch,
  /**
   * The Review layout a checkout thread uses until this window stores one for it.
   * A store persisted before the choice existed decodes to unified.
   */
  defaultDiffLayout: CodeDiffLayout.pipe(Schema.withDecodingDefaultType(Effect.succeed("unified"))),
  /**
   * Whether the TypeScript language server bundled with Octant serves Code
   * editors (docs/design/language-services.md, decision D2). It is on by
   * default, so a store persisted before the switch existed, which has no
   * value, reads as on. Off, the host starts no bundled server, stops the
   * ones running, and answers the editor's language reads `turned-off`.
   */
  bundledLanguageServer: Schema.optional(Schema.Boolean),
  /**
   * Host-owner language server and debug adapter presets and custom binaries
   * configured in Settings › Editor & terminal.
   */
  codeToolchains: Schema.optional(CodeToolchainSettings),
  /**
   * Whether new threads start in Auto: the default posture with the
   * provider's own reviewer answering. First run asks; absent reads as off,
   * which is what a store persisted before the question existed did.
   */
  defaultAutoApprove: Schema.optional(Schema.Boolean),
  /**
   * New checkout threads at Full access keep the sandbox (`fullAccessSandbox`)
   * unless the thread says otherwise. Absent is off: Full access stays open.
   */
  defaultFullAccessSandbox: Schema.optional(Schema.Boolean),
  /**
   * Strict for checkout threads whose thread and Project did not choose. Absent
   * is off: the provider's own settings decide.
   */
  defaultStrict: Schema.optional(Schema.Boolean),
  /**
   * Whether an Android emulator Octant boots may load and save a quickboot
   * snapshot. Absent is off: every boot is cold, which is what a store
   * persisted before the switch existed did. Cold is the default because a
   * snapshot saved at power-off loaded "successfully" and then left `adb`
   * showing the emulator offline for minutes, so the boot timed out
   * (docs/design/device-workbench.md, Boot from the Android pane).
   */
  androidEmulatorSnapshotBoot: Schema.optional(Schema.Boolean),
  /**
   * Who answers prompts at Auto, as an account default a checkout Project may
   * override. Absent means the provider's own reviewer where it has one and
   * Octant Shield everywhere else, which is also what "provider" means on a
   * provider without one.
   */
  autoReviewer: Schema.optional(AutoReviewer),
  /**
   * The model Octant Shield judges with. Absent means each thread's own
   * provider account with that provider's smallest model.
   */
  shieldModel: Schema.optional(ShieldModelChoice),
  /**
   * Settings › Orchestration › Coordinators › Starting workers. Absent is
   * `start-without-asking`; `propose-for-approval` turns a coordinator's
   * `start` into a proposal a person approves.
   */
  coordinatorStarting: Schema.optional(CoordinatorStartingChoice),
  /**
   * Per-Project overrides of {@link coordinatorStarting}, keyed by Project id;
   * a Project not listed uses Settings.
   */
  coordinatorStartingByProject: Schema.optional(CoordinatorStartingByProject),
  /**
   * Optional automatic cross-provider review when a non-review coordinator
   * worker finishes with observed changes or an open PR. Absent is off.
   */
  coordinatorAutoReview: Schema.optional(Schema.Boolean),
  /** Per-Project overrides of {@link coordinatorAutoReview}. */
  coordinatorAutoReviewByProject: Schema.optional(CoordinatorAutoReviewByProject),
  /**
   * Settings › Orchestration › Coordinators › Show workers. Absent is off for both the
   * sidebar and the board.
   */
  coordinatorWorkerListing: Schema.optional(CoordinatorWorkerListing),
  /** Per-Project overrides of {@link coordinatorWorkerListing}; a Project not listed uses Settings. */
  coordinatorWorkerListingByProject: Schema.optional(CoordinatorWorkerListingByProject),
  /**
   * Each checkout Project's own Review flows choice, keyed by Project id. Off is
   * the only stored value; a Project not listed uses Settings.
   */
  reviewFlowsByProject: Schema.optional(ReviewFlowsByProject),
  /** How many open workers one coordinator may have; absent is the default. */
  coordinatorOpenWorkerLimit: Schema.optional(CoordinatorOpenWorkerLimit),
  /**
   * Settings › Threads › Continue after restart: whether the host continues, by
   * itself, a checkout turn a restart cut off. Absent is on, which is also what a
   * store persisted before the switch existed reads as.
   */
  restartContinuation: Schema.optional(Schema.Boolean),
  /**
   * Settings › Editor & terminal › Terminal shell on a Windows host. Absent is Windows
   * PowerShell, which is also what a store persisted before the choice existed
   * reads as.
   */
  windowsTerminalShell: Schema.optional(WindowsTerminalShell),
  /** Settings › Worktrees. Absent is the host's own defaults. */
  worktrees: Schema.optional(CodeWorktreeSettings),
  /** Only Projects explicitly selected in a local window may clone ignored .env files. */
  cloneEnvFilesProjectIds: Schema.optional(CloneEnvFilesProjectIds),
  fullAccessSandboxOff: RetiredSandboxOffSwitch,
  version: AggregateVersion,
  updatedAt: UtcTimestamp,
});
export type CheckoutSettings = typeof CheckoutSettings.Type;

export const CodeWorktreeSourcePreviewFailureReason = Schema.Literals([
  "remote-unavailable",
  "fetch-rejected",
  "cancelled",
  "ambiguous-ref",
  "ref-unavailable",
  "unavailable",
]);
export type CodeWorktreeSourcePreviewFailureReason =
  typeof CodeWorktreeSourcePreviewFailureReason.Type;

const WorktreeSourceBranch = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512));
const WorktreeSourceRemote = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255));

export const CodeWorktreeSourcePreview = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("origin"),
    remoteName: WorktreeSourceRemote,
    branch: WorktreeSourceBranch,
    resolvedHead: GitObjectId,
    fetchedAt: UtcTimestamp,
  }),
  Schema.Struct({
    kind: Schema.Literal("local"),
    branch: WorktreeSourceBranch,
    resolvedHead: GitObjectId,
    remoteName: Schema.optional(WorktreeSourceRemote),
  }),
  Schema.Struct({
    kind: Schema.Literal("failed"),
    reason: CodeWorktreeSourcePreviewFailureReason,
  }),
]);
export type CodeWorktreeSourcePreview = typeof CodeWorktreeSourcePreview.Type;

export const CodeWorktreeSourceProvenance = Schema.Struct({
  receiptId: WorktreeReceiptId,
  mode: Schema.Literals(["origin", "local"]),
  branch: WorktreeSourceBranch,
  resolvedHead: GitObjectId,
  remoteName: Schema.optional(WorktreeSourceRemote),
  fetchedAt: Schema.optional(UtcTimestamp),
});
export type CodeWorktreeSourceProvenance = typeof CodeWorktreeSourceProvenance.Type;

const CheckoutThreadCommandFields = {
  threadId: ThreadId,
  expectedVersion: AggregateVersion,
} as const;

export const CodeWorktreeRemoteFacts = Schema.Struct({
  remotes: Schema.Array(WorktreeSourceRemote),
  upstreamRemote: Schema.optional(WorktreeSourceRemote),
  defaultRemote: Schema.optional(WorktreeSourceRemote),
});
export type CodeWorktreeRemoteFacts = typeof CodeWorktreeRemoteFacts.Type;

/** One selectable git ref for the composer's branch/worktree selector. */
export const CodeWorktreeRef = Schema.Struct({
  /** Short ref name, e.g. `development` or `origin/development`. */
  name: WorktreeSourceBranch,
  kind: Schema.Literals(["local", "remote"]),
  remoteName: Schema.optional(WorktreeSourceRemote),
  /** True when this ref is the current checkout head. */
  isCurrent: Schema.optional(Schema.Boolean),
  /** True when a linked worktree currently has this branch checked out. */
  hasWorktree: Schema.optional(Schema.Boolean),
});
export type CodeWorktreeRef = typeof CodeWorktreeRef.Type;

/**
 * The managed-worktree creation command, exported as a named member so the
 * planner proposal confirmation can reuse the exact command the create dialog
 * sends: a confirmed proposal creates its thread through this same contract,
 * never through a parallel creation path.
 */
/**
 * One repository chosen when starting a multi-repository managed worktree set.
 * Single-repository Projects omit `repositories` on the command entirely.
 */
export const ManagedThreadRepositorySelection = Schema.Struct({
  repositoryId: CodeRepositoryId,
  sourceBranch: Schema.optional(WorktreeSourceBranch),
  remoteName: Schema.optional(WorktreeSourceRemote),
  startFromOrigin: Schema.optional(Schema.Boolean),
});
export type ManagedThreadRepositorySelection = typeof ManagedThreadRepositorySelection.Type;

export const CreateManagedCheckoutThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.checkout.createManaged),
  threadId: ThreadId,
  projectId: ProjectId,
  bindingRevisionId: BindingRevisionId,
  workingFolderId: Schema.optional(ProjectWorkingFolderId),
  workingDirectory: Schema.optional(ThreadWorkingDirectory),
  title: NonEmptyTrimmedString,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  modelOptionValues: Schema.optional(ProviderModelOptionValues),
  executionPolicy: ProviderExecutionPolicy,
  permissionPersistence: PermissionPersistence,
  /** Start in Auto: see `ThreadWithCheckout.autoApprove`. */
  autoApprove: Schema.optional(Schema.Boolean),
  deliveryTarget: CodeDeliveryTarget,
  sourceBranch: WorktreeSourceBranch,
  startFromOrigin: Schema.Boolean,
  remoteName: Schema.optional(WorktreeSourceRemote),
  /**
   * Chosen repositories when creating a multi-repository worktree set under one
   * shared thread folder on the same branch name. Omitted for single-repository
   * Projects so paths and receipts stay identical.
   */
  repositories: Schema.optional(
    Schema.Array(ManagedThreadRepositorySelection).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(16),
      Schema.makeFilter(
        (entries) => new Set(entries.map((e) => e.repositoryId)).size === entries.length,
      ),
    ),
  ),
  /**
   * Start the worktree from this exact revision instead of the tip of
   * `sourceBranch`. Present when the thread is taking up a recorded point in
   * another thread's history, where the branch tip has since moved on and
   * only the revision names what the user asked to return to. A revision
   * source never fetches: the object is already in the repository, or the
   * creation fails closed.
   */
  sourceRevision: Schema.optional(GitObjectId),
  /**
   * The thread and turn this one continues, so the new thread's first turn
   * carries that history as read-only context. The source thread is never
   * touched.
   */
  forkedFrom: Schema.optional(CheckoutForkOrigin),
  /**
   * The profile the thread starts under. Optional because a thread may run
   * with no profile at all; when present it narrows the requested posture
   * before any authority gate runs.
   */
  profileId: Schema.optional(AgentProfileId),
  approvalId: Schema.optional(CodeApprovalId),
  issueContext: Schema.optional(GithubIssueContextRequest),
  linearIssueContext: Schema.optional(LinearIssueContextRequest),
  /** A terminal session in the Project's folder the thread starts from. */
  terminalSession: Schema.optional(TerminalSessionImportRequest),
  /**
   * The person's choice for this thread's helpers, made on the start screen
   * beside its model. Only a person may send it, and the host checks it as a
   * later change.
   */
  helperModel: Schema.optional(ThreadHelperModel),
})

  .check(
    Schema.makeFilter(
      (command) => command.sourceRevision === undefined || !command.startFromOrigin,
    ),
  );
export type CreateManagedCheckoutThreadCommand = typeof CreateManagedCheckoutThreadCommand.Type;

/**
 * The prepared-checkout creation command, exported for the same reason as
 * {@link CreateManagedCheckoutThreadCommand}.
 */
export const CreateCheckoutThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.checkout.create),
  thread: ThreadWithCheckout,
  approvalId: Schema.optional(CodeApprovalId),
  issueContext: Schema.optional(GithubIssueContextRequest),
  linearIssueContext: Schema.optional(LinearIssueContextRequest),
  /** A terminal session in the Project's folder the thread starts from. */
  terminalSession: Schema.optional(TerminalSessionImportRequest),
});
export type CreateCheckoutThreadCommand = typeof CreateCheckoutThreadCommand.Type;

/**
 * Fork a thread at one of its finished turns onto its own managed worktree.
 *
 * The caller names only the point; the host reads which files stood there
 * from its own record of the source — the checkout as the next turn found it,
 * or as it stands now when the named turn is the newest — so a client cannot
 * point a fork at a tree it chose. The fork starts from that state, including
 * work never committed, on a new branch, and the source is never touched.
 */
export const ForkCheckoutThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.checkout.fork),
  threadId: ThreadId,
  sourceThreadId: ThreadId,
  throughOperationId: GuidString,
  title: NonEmptyTrimmedString,
});
export type ForkCheckoutThreadCommand = typeof ForkCheckoutThreadCommand.Type;

/**
 * Merge a fork's conversation back into the thread it was forked from: the
 * fork's turns after the fork point, or after its previous merge back, through
 * the named fork turn. The host reads them itself and journals them on the
 * source, whose next turn carries them. It adds context only: nothing runs,
 * and the fork's file changes still reach the source only through Git review.
 */
export const MergeCodeForkContextCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.checkout.mergeForkContext),
  contextInputPolicy: Schema.optional(ConversationInputPolicy),
  /** The fork. */
  threadId: ThreadId,
  throughOperationId: GuidString,
});
export type MergeCodeForkContextCommand = typeof MergeCodeForkContextCommand.Type;

export const CheckoutProjectConversationBound = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
});
export const decodeCodeProjectConversationBound = Schema.decodeUnknownSync(
  CheckoutProjectConversationBound,
  STRICT_DECODE_OPTIONS,
);

export const CodeProjectReportCursor = Schema.Struct({
  sequence: GlobalSequence,
  operationId: CheckoutRuntimeWorkId,
});
export type CodeProjectReportCursor = typeof CodeProjectReportCursor.Type;

/** A person's selection is an observation, never an execution or file grant. */
const RepositoryFileAccess = Schema.Literals(["inspect", "read", "edit"]);
const RepositoryAgentAccess = Schema.Literals(["off", "read", "edit"]);
const SelectedRepositoryFields = {
  /** Omitted for Git checkouts, including selections from older hosts. */
  plainFolder: Schema.optional(Schema.Literal(true)),
  agentAccess: Schema.optional(RepositoryAgentAccess),
  worktreeOf: Schema.optional(CodeCheckoutId),
  /** Older selections permit only identity and HEAD inspection. */
  fileAccess: Schema.optional(RepositoryFileAccess),
  canonicalRoot: ProjectFolderPath,
  repositoryId: CodeRepositoryId,
  checkoutId: CodeCheckoutId,
} as const;

const FileIdentityNumber = Schema.String.check(Schema.isPattern(/^[0-9]{1,32}$/));
const CodeSelectedRepository = Schema.Struct({
  ...SelectedRepositoryFields,
  device: FileIdentityNumber,
  inode: FileIdentityNumber,
});
export type CodeSelectedRepository = typeof CodeSelectedRepository.Type;

/** Host-only snapshot on the thread's own repository selection stream. */
export const ThreadRepositoriesSelected = Schema.Struct({
  threadId: ThreadId,
  threadVersion: AggregateVersion,
  projectId: ProjectId,
  bindingRevisionId: BindingRevisionId,
  primaryCheckoutId: CodeCheckoutId,
  repositories: Schema.Array(CodeSelectedRepository).check(
    Schema.isMaxLength(MAX_CHECKOUT_THREAD_LINKED_CHECKOUTS),
  ),
});
export type ThreadRepositoriesSelected = typeof ThreadRepositoriesSelected.Type;
export const decodeThreadRepositoriesSelected = Schema.decodeUnknownSync(
  ThreadRepositoriesSelected,
  STRICT_DECODE_OPTIONS,
);

export const CodeDigest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
export type CodeDigest = typeof CodeDigest.Type;

const RepositoryRequestFields = {
  ...CheckoutThreadCommandFields,
  expectedSelectionVersion: AggregateVersion,
  checkoutId: CodeCheckoutId,
} as const;
const RepositoryDiffScope = Schema.Literals(["staged", "unstaged"]);
export const MAX_CODE_REPOSITORY_TEXT_BYTES = 512 * 1024;
const RepositoryFileText = Schema.String.check(
  Schema.isMaxLength(MAX_CODE_REPOSITORY_TEXT_BYTES),
  Schema.makeFilter(
    (text) =>
      text.isWellFormed() &&
      !text.includes("\0") &&
      textEncoder.encode(text).byteLength <= MAX_CODE_REPOSITORY_TEXT_BYTES,
  ),
);

export const ThreadRepositoryCommand = Schema.Union([
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.readRepositories),
    ...CheckoutThreadCommandFields,
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.selectRepository),
    ...CheckoutThreadCommandFields,
    expectedSelectionVersion: AggregateVersion,
    receiptId: BindingReceiptId,
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.selectFolder),
    ...CheckoutThreadCommandFields,
    expectedSelectionVersion: AggregateVersion,
    receiptId: BindingReceiptId,
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.removeRepository),
    ...RepositoryRequestFields,
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.setRepositoryAccess),
    ...RepositoryRequestFields,
    fileAccess: RepositoryFileAccess,
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.setRepositoryAgentAccess),
    ...RepositoryRequestFields,
    agentAccess: RepositoryAgentAccess,
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.updateRepositoryIndex),
    ...RepositoryRequestFields,
    scope: RepositoryDiffScope,
    indexReceipt: BindingReceiptId,
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.openRepositoryFile),
    ...RepositoryRequestFields,
    relativePath: CodeRelativePath,
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.saveRepositoryFile),
    ...RepositoryRequestFields,
    relativePath: CodeRelativePath,
    expectedIdentity: Schema.Struct({ device: FileIdentityNumber, inode: FileIdentityNumber }),
    expectedDigest: CodeDigest,
    text: RepositoryFileText,
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.readRepositoryDiff),
    ...RepositoryRequestFields,
    scope: RepositoryDiffScope,
  }),
]);
export type ThreadRepositoryCommand = typeof ThreadRepositoryCommand.Type;

export const CheckoutThreadCommand = Schema.Union([
  ThreadRepositoryCommand,
  Schema.Struct({
    kind: Schema.Literal("read-code-project-report-page"),
    projectId: ProjectId,
    before: Schema.optional(CodeProjectReportCursor),
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.openProjectConversation),
    projectId: ProjectId,
    model: Schema.optional(CheckoutDefaultModel),
  }),
  Schema.Struct({
    kind: Schema.Literal("prepare-code-project-checkout"),
    projectId: ProjectId,
  }),
  Schema.Struct({
    kind: Schema.Literal("get-worktree-remote-facts"),
    projectId: ProjectId,
  }),
  Schema.Struct({
    kind: Schema.Literal("list-code-worktree-refs"),
    projectId: ProjectId,
  }) /**
   * The names a new worktree's branch must not collide with: local branches,
   * remote branches without the remote's name, and tags. A bounded read of
   * names only, apart from the display list the Where picker shows.
   */,
  Schema.Struct({
    kind: Schema.Literal("list-code-worktree-branch-names"),
    projectId: ProjectId,
  }) /**
   * The person asked a model for words to name a new worktree's branch. It
   * carries the draft text and the model the composer has selected, and nothing
   * else about the Project or the checkout.
   */,
  Schema.Struct({
    kind: Schema.Literal("suggest-code-worktree-branch"),
    projectId: ProjectId,
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
    draft: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(8_000)),
    /** When true, ask the model for a semantic branch prefix (`feat/`, `fix/`, etc.) with the words. */
    semantic: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    kind: Schema.Literal("check-code-worktree-location"),
    location: CodeWorktreeLocation,
  }),
  Schema.Struct({
    kind: Schema.Literal("run-code-worktree-cleanup-sweep"),
  }),
  Schema.Struct({
    kind: Schema.Literal("preview-code-worktree-source"),
    projectId: ProjectId,
    bindingRevisionId: BindingRevisionId,
    repositoryId: CodeRepositoryId,
    refIntent: WorktreeSourceBranch,
    startFromOrigin: Schema.Boolean,
    remoteName: Schema.optional(WorktreeSourceRemote),
  }),
  CreateManagedCheckoutThreadCommand,
  ForkCheckoutThreadCommand,
  MergeCodeForkContextCommand,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.updateSettings),
    defaultModel: Schema.optional(Schema.NullOr(CheckoutDefaultModel)),
    expectedVersion: AggregateVersion,
    defaultExecutionPolicy: ProviderExecutionPolicy,
    defaultPermissionPersistence: PermissionPersistence,
    externalEditor: Schema.optional(CodeExternalEditor),
    requireGitRepository: Schema.optional(Schema.Boolean),
    allowDefaultFolderThreads: RetiredDefaultFolderThreadsSwitch,
    defaultDiffLayout: Schema.optional(CodeDiffLayout),
    bundledLanguageServer: Schema.optional(Schema.Boolean),
    /** Absent keeps the stored choice; a present value replaces it. */
    codeToolchains: Schema.optional(CodeToolchainSettings),
    defaultAutoApprove: Schema.optional(Schema.Boolean),
    /** Absent keeps the stored choice. */
    defaultFullAccessSandbox: Schema.optional(Schema.Boolean),
    /** Absent keeps the stored choice. */
    defaultStrict: Schema.optional(Schema.Boolean),
    /** Absent keeps the stored choice. */
    androidEmulatorSnapshotBoot: Schema.optional(Schema.Boolean),
    /** Absent keeps the stored choice. */
    autoReviewer: Schema.optional(AutoReviewer),
    /** Absent keeps the stored choice; null returns to each thread's own provider. */
    shieldModel: Schema.optional(Schema.NullOr(ShieldModelChoice)),
    /** Absent keeps the stored choice. */
    coordinatorStarting: Schema.optional(CoordinatorStartingChoice),
    /** Absent keeps the stored overrides; a present map replaces them. */
    coordinatorStartingByProject: Schema.optional(CoordinatorStartingByProject),
    /** Absent keeps the stored choice. */
    coordinatorAutoReview: Schema.optional(Schema.Boolean),
    /** Absent keeps the stored overrides; a present map replaces them. */
    coordinatorAutoReviewByProject: Schema.optional(CoordinatorAutoReviewByProject),
    /** Absent keeps the stored choice. */
    coordinatorWorkerListing: Schema.optional(CoordinatorWorkerListing),
    /** Absent keeps the stored overrides; a present map replaces them. */
    coordinatorWorkerListingByProject: Schema.optional(CoordinatorWorkerListingByProject),
    /** Absent keeps the stored choices; a present map replaces them. */
    reviewFlowsByProject: Schema.optional(ReviewFlowsByProject),
    /** Absent keeps the stored limit. */
    coordinatorOpenWorkerLimit: Schema.optional(CoordinatorOpenWorkerLimit),
    /** Absent keeps the stored choice. */
    restartContinuation: Schema.optional(Schema.Boolean),
    /** Absent keeps the stored choice. */
    windowsTerminalShell: Schema.optional(WindowsTerminalShell),
    /** Absent keeps the stored choice; a present value replaces it, `{}` returns to the defaults. */
    worktrees: Schema.optional(CodeWorktreeSettings),
    /** Absent keeps the stored list. A present list replaces it. */
    cloneEnvFilesProjectIds: Schema.optional(CloneEnvFilesProjectIds),
  }),
  CreateCheckoutThreadCommand,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.changeLifecycle),
    ...CheckoutThreadCommandFields,
    lifecycle: Schema.Literals(["active", "archived"]),
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.rename),
    ...CheckoutThreadCommandFields,
    title: Schema.Trimmed.check(
      Schema.isNonEmpty(),
      Schema.isMaxLength(MAX_CHECKOUT_THREAD_TITLE_LENGTH),
    ),
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.pin),
    ...CheckoutThreadCommandFields,
    pinned: Schema.Boolean,
  }) /** Make Coordinator and Stop coordinating; only a person at a local window. */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.setCoordinator),
    ...CheckoutThreadCommandFields,
    coordinator: Schema.Boolean,
    /** Fixes every worker's level; accepted only while making the coordinator. */
    workerLevel: Schema.optional(CoordinatorWorkerLevel),
    /** From the preview of Stop coordinating; the host refuses a Stop that would reach other work. */
    previewDigest: Schema.optional(CoordinatorChangeDigest),
  }) /**
   * The other Projects and the folders a coordinator may send work to; only a
   * person sets them. They replace the stored ones. A change that reaches work
   * already given out needs the digest of its preview.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.setCoordinatorScope),
    ...CheckoutThreadCommandFields,
    places: CoordinatorPlaces,
    previewDigest: Schema.optional(CoordinatorChangeDigest),
  }) /** Lists the work a scope change or Stop coordinating reaches. Changes nothing. */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.previewCoordinatorChange),
    ...CheckoutThreadCommandFields,
    change: CoordinatorChange,
  }) /**
   * What putting the named threads under this coordinator would do. The
   * command names the coordinator's own thread. Changes nothing.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.previewDirection),
    ...CheckoutThreadCommandFields,
    threadIds: Schema.Array(ThreadId).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_COORDINATOR_DIRECTION_THREADS),
      Schema.makeFilter((ids) => new Set(ids).size === ids.length, {
        message: "A thread may be named once.",
      }),
    ),
  }) /**
   * Coordinate: puts existing threads under this coordinator, all of them or
   * none. Only a person sends it. Each names the version they reviewed.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.directThreads),
    ...CheckoutThreadCommandFields,
    threads: Schema.Array(
      Schema.Struct({ threadId: ThreadId, expectedVersion: AggregateVersion }),
    ).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_COORDINATOR_DIRECTION_THREADS),
      Schema.makeFilter(
        (threads) => new Set(threads.map((entry) => entry.threadId)).size === threads.length,
        { message: "A thread may be named once." },
      ),
    ),
    wake: Schema.Boolean,
  }) /** Hand back: ends the direction of this thread. Only a person sends it. */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.handBack),
    ...CheckoutThreadCommandFields,
  }) /**
   * A coordinator's wake, round and start bounds; only a person at a local
   * window. The bounds replace the stored ones, so a field left out returns
   * to its default.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.setCoordinatorBounds),
    ...CheckoutThreadCommandFields,
    bounds: CoordinatorBounds,
  }) /**
   * A coordinator's own choices: its models for a model role, review flows
   * off, and its default flow. Only a person at a local window or a device
   * they paired sends it; no agent does. The choices replace the stored ones,
   * so a part left out returns to the Project's. Refused on the Project
   * conversation and on a designated planner, which keep none.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.setCoordinatorChoices),
    ...CheckoutThreadCommandFields,
    choices: CoordinatorChoices,
  }) /**
   * A coordinator's host-checked "done when" condition; only a person at a
   * local window or person-paired device may set or clear it. Leaving
   * `doneWhen` out clears the condition.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.setCoordinatorDoneWhen),
    ...CheckoutThreadCommandFields,
    doneWhen: Schema.optional(CoordinatorDoneWhen),
  }) /** The Wake when a message arrives switch; only a person at a local window. */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.setMessageWake),
    ...CheckoutThreadCommandFields,
    wake: Schema.Boolean,
  }) /** A worker's Wake for coordinator switch; only a person at a local window. */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.setCoordinatorWake),
    ...CheckoutThreadCommandFields,
    wake: Schema.Boolean,
  }) /** The thread's Continue after restart switch; only a person at a local window. */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.setRestartContinuation),
    ...CheckoutThreadCommandFields,
    continueAfterRestart: Schema.Boolean,
  }) /**
   * The person's choice of which model this thread's helpers run on. Leaving
   * `helperModel` out returns the thread to Settings. Only a person sends it,
   * at a window or on a device they paired; no agent does. Refused on a
   * coordinator and on a worker.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.setHelperModel),
    ...CheckoutThreadCommandFields,
    helperModel: Schema.optional(ThreadHelperModel),
  }) /**
   * Put a finished thread away without archiving it. The host refuses while a
   * turn is running or the thread waits on the person, so a thread never
   * disappears with work in flight.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.complete),
    ...CheckoutThreadCommandFields,
  }) /** Choose whether the host may settle this thread on its own. `default` lifts Never. */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.setAutoSettle),
    ...CheckoutThreadCommandFields,
    autoSettle: Schema.Literals(["default", "never"]),
  }) /** Brings a put-away thread back, and clears a person's Done mark. */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.reopen),
    ...CheckoutThreadCommandFields,
    /** An Undo of the Settle just made; see {@link ThreadReopenFields}. */
    ...ThreadReopenFields,
  }) /**
   * Older clients and Undo can restore a person's original Done mark.
   * Only a person may send it: the host refuses it from a routine or anything
   * else acting as the host, and no provider tool can send it.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.markDone),
    ...CheckoutThreadCommandFields,
  }) /**
   * A person unlinks one pull request from the thread: the thread stops
   * listing it and stops being one of its linked threads until the thread
   * touches it again. Only a person may send it, as with Mark Done.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.unlinkPullRequest),
    ...CheckoutThreadCommandFields,
    owner: GithubRepositoryOwner,
    repository: GithubRepositoryName,
    number: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999_999_999 })),
  }) /**
   * A person links one pull request to the thread by hand: the thread lists it
   * as one it read. Only a person may send it, as with the unlink.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.linkPullRequest),
    ...CheckoutThreadCommandFields,
    owner: GithubRepositoryOwner,
    repository: GithubRepositoryName,
    number: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999_999_999 })),
  }) /**
   * Hide the thread until `until`. The wake time is the first kind of wake
   * condition; the host refuses one that is not in the future.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.snooze),
    ...CheckoutThreadCommandFields,
    until: UtcTimestamp,
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.snoozeUntilChecks),
    ...CheckoutThreadCommandFields,
    target: CodeCheckTarget,
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.wake),
    ...CheckoutThreadCommandFields,
  }) /**
   * Hide the thread until the current usage-limited stop's declared reset.
   * The host derives the wake time from the journaled limit fact rather than
   * the caller's clock and refuses when there is no current stop or its reset
   * is unknown or already past. Carries no `until`: the client never
   * supplies it.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.snoozeAtUsageReset),
    ...CheckoutThreadCommandFields,
  }) /**
   * Move a thread onto the checkout its Project binds now.
   *
   * A thread's checkout id is derived from the binding revision it was created
   * against, so rebinding the Project supersedes it and no later observation
   * can produce the thread's own id again. Without this the thread is
   * fail-closed for good, which is never an acceptable resting state. The act is
   * the user's, never inferred from a matching filesystem root: what authority
   * a thread holds only changes because someone asked.
   */,
  /**
   * Link an issue to the thread, from a reference the person typed:
   * `#12` (the thread's delivery repository), `owner/repo#12`, or a Linear
   * identifier such as `ENG-12`. Links live on their own aggregate, so no
   * thread version is expected.
   */
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.linkIssue),
    threadId: ThreadId,
    reference: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.unlinkIssue),
    threadId: ThreadId,
    issue: LinkedIssueRef,
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.rebindCheckout),
    ...CheckoutThreadCommandFields,
  }) /**
   * Move a thread off a checkout it shares onto a managed worktree of its own,
   * copying its uncommitted changes there. The move writes none of the source
   * checkout's files, so the source keeps those changes; discarding them there
   * is the person's own later step. Without `branchName` the host names the
   * branch as it does for a fork.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.moveToWorktree),
    ...CheckoutThreadCommandFields,
    branchName: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255))),
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.changeAccess),
    ...CheckoutThreadCommandFields,
    executionPolicy: ProviderExecutionPolicy,
    permissionPersistence: PermissionPersistence,
    /**
     * Set only with `executionPolicy: "plan"` when the person approved the
     * agent's own ask to plan: the level the thread returns to when the
     * person later approves its plan. The host refuses Full access here.
     */
    planReturnPolicy: Schema.optional(ProviderExecutionPolicy),
    approvalId: Schema.optional(CodeApprovalId),
    autoApprove: Schema.optional(Schema.Boolean),
    /**
     * The opt-in sandbox at Full access, chosen with the mode. Absent keeps
     * the thread's current choice; the host drops it below Full access.
     */
    fullAccessSandbox: Schema.optional(Schema.Boolean),
    /**
     * Strict, chosen with the mode at any level. Absent keeps the thread's
     * current choice; null returns it to its Project's and Settings' default.
     */
    strict: Schema.optional(Schema.NullOr(Schema.Boolean)),
  }) /**
   * The person moves the thread to another account (provider instance) of the
   * same provider, keeping its model. The host accepts it only from the
   * person and only while no turn runs; the next turn starts on the new
   * account with the disclosed conversation handoff.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.moveAccount),
    ...CheckoutThreadCommandFields,
    providerInstanceId: ProviderInstanceId,
  }) /**
   * The person's "when this account hits its usage limit, hand off to"
   * choice for the thread. Absent `providerInstanceId` turns it off.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.setUsageLimitHandoff),
    ...CheckoutThreadCommandFields,
    providerInstanceId: Schema.optional(ProviderInstanceId),
    /** "And continue there"; `false` clears it, absent keeps it for the same account. */
    continuesTurn: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.changeProvider),
    ...CheckoutThreadCommandFields,
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
    modelOptionValues: Schema.optional(ProviderModelOptionValues),
  }) /**
   * Chooses how this thread delivers documents. Turning on `native-artifacts`
   * enables the provider runtime's usage telemetry for the thread's turns, so
   * only a person at a window on this host may choose it; a paired device may
   * choose Canvas.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.changeBrowserProfile),
    ...CheckoutThreadCommandFields,
    browserTaskProfile: BrowserProfileChoice,
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.changeDocumentDelivery),
    ...CheckoutThreadCommandFields,
    documentDelivery: ThreadDocumentDelivery,
  }) /**
   * Files a checkout thread into another checkout Project bound to the same folder
   * (or one that contains it, when the thread's checkout stays valid there).
   * The thread keeps its history, guardrail level and checkout; the host
   * refuses any Project under which the checkout would not stay valid.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.move),
    ...CheckoutThreadCommandFields,
    projectId: ProjectId,
  }),
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.changeWorkingDirectory),
    ...CheckoutThreadCommandFields,
    workingDirectory: ThreadWorkingDirectory,
    workingFolderId: Schema.optional(ProjectWorkingFolderId),
  }) /**
   * Opts this thread into resuming a usage-limited provider turn when the
   * provider's declared reset arrives. The server reads the limit and reset
   * from the journaled turn rather than trusting the command, and journals
   * the opt-in on the thread's stream so every client and the host scheduler
   * see it. The operation id is a plain UUID for the same import-boundary
   * reason as `throughOperationId`: operations import threads, not the other
   * way round.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.scheduleUsageResume),
    ...CheckoutThreadCommandFields,
    operationId: GuidString,
  }) /**
   * Withdraws the thread's pending usage-resume opt-in before it fires.
   */,
  Schema.Struct({
    kind: threadCommandKind(THREAD_COMMAND.checkout.cancelUsageResume),
    ...CheckoutThreadCommandFields,
  }),
]);
export type CheckoutThreadCommand = typeof CheckoutThreadCommand.Type;

export const CheckoutThreadFailure = Schema.Struct({
  category: Schema.Literals([
    "unavailable",
    "tools-changed",
    "unauthorized",
    "unsupported",
    "waiting",
    "interrupted",
    "failed",
    "disconnected",
    "stale",
    "invalid",
    "conflict",
  ]),
  message: NonEmptyTrimmedString,
  retryAfterMs: Schema.optional(PositiveInt),
  /**
   * The provider's own usage-limit signal, when stopping this operation was
   * one. Absolute `resetsAt` supersedes the bounded `retryAfterMs` for
   * longer-lived limits the provider disclosed.
   */
  usageLimit: Schema.optional(ProviderUsageLimit),
  /**
   * Why the host ended or refused the operation, where the category alone
   * cannot say: `restart` for a turn a host restart cut off or left
   * unlaunched, and `spend-ceiling` for a start the spend ceiling refused. A
   * workflow reads a cut-off only from `restart`, so no other interruption
   * reads as one.
   */
  cause: Schema.optional(Schema.Literals(["restart", "spend-ceiling"])),
  /** The threads a save of several was refused for, so the person sees which. */
  threadIds: Schema.optional(
    Schema.Array(ThreadId).check(Schema.isMaxLength(MAX_COORDINATOR_DIRECTION_THREADS)),
  ),
});
export type CheckoutThreadFailure = typeof CheckoutThreadFailure.Type;

/**
 * What the journal keeps about one attached image: enough to name it, to read
 * its bytes back out of the managed attachment store, and to prove they are the
 * bytes the turn was sent. The image itself never enters the event journal.
 */
export const CheckoutAttachmentReference = Schema.Struct({
  attachmentId: CheckoutAttachmentId,
  displayName: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(MAX_CHECKOUT_ATTACHMENT_DISPLAY_NAME_LENGTH),
  ),
  mediaType: CheckoutAttachmentMediaType,
  byteLength: Schema.Int.check(
    Schema.isBetween({ minimum: 1, maximum: MAX_CHECKOUT_ATTACHMENT_BYTES }),
  ),
  digest: CodeDigest,
});
export type CheckoutAttachmentReference = typeof CheckoutAttachmentReference.Type;

export const CodeFileMetadata = Schema.Struct({
  identity: Schema.Struct({
    device: NonEmptyTrimmedString,
    inode: NonEmptyTrimmedString,
  }),
  byteLength: NonNegativeInt,
  modifiedNanoseconds: NonEmptyTrimmedString,
  digest: CodeDigest,
});
export type CodeFileMetadata = typeof CodeFileMetadata.Type;

export const CodeFileSaveFailure = Schema.Struct({
  category: Schema.Literals(["conflict", "failed", "invalid", "unavailable"]),
  code: NonEmptyTrimmedString,
});
export type CodeFileSaveFailure = typeof CodeFileSaveFailure.Type;

export const CodeFileSavePublicResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("completed"), metadata: CodeFileMetadata }),
  Schema.Struct({ status: Schema.Literal("conflict"), failure: CodeFileSaveFailure }),
  Schema.Struct({
    status: Schema.Literal("interrupted"),
    rescanRequired: Schema.Literal(true),
  }),
  Schema.Struct({ status: Schema.Literal("failed"), failure: CodeFileSaveFailure }),
]);
export type CodeFileSavePublicResult = typeof CodeFileSavePublicResult.Type;

export const CodeFileSaveResultEnvelope = Schema.Struct({
  kind: Schema.Literal("code-file-save-result"),
  result: CodeFileSavePublicResult,
});
export type CodeFileSaveResultEnvelope = typeof CodeFileSaveResultEnvelope.Type;

const RepositoryResponseFields = {
  threadId: ThreadId,
  selectionVersion: AggregateVersion,
} as const;

export const ThreadRepositoryResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("thread-repositories-updated"),
    ...RepositoryResponseFields,
    /** A previously dispatched operation has yet to acknowledge shutdown. */
    stopping: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({
    kind: Schema.Literal("thread-repository-file"),
    ...RepositoryResponseFields,
    checkoutId: CodeCheckoutId,
    relativePath: CodeRelativePath,
    text: RepositoryFileText,
    metadata: CodeFileMetadata,
  }),
  Schema.Struct({
    kind: Schema.Literal("thread-repository-file-saved"),
    ...RepositoryResponseFields,
    checkoutId: CodeCheckoutId,
    relativePath: CodeRelativePath,
    result: CodeFileSavePublicResult,
  }),
  Schema.Struct({
    kind: Schema.Literal("thread-repository-index-updated"),
    ...RepositoryResponseFields,
    checkoutId: CodeCheckoutId,
    scope: RepositoryDiffScope,
  }),
  Schema.Struct({
    kind: Schema.Literal("thread-repository-diff"),
    indexReceipt: Schema.optional(BindingReceiptId),
    ...RepositoryResponseFields,
    checkoutId: CodeCheckoutId,
    scope: RepositoryDiffScope,
    paths: Schema.Array(CodeRelativePath).check(Schema.isMaxLength(4096)),
    diff: Schema.Struct({
      text: Schema.String.check(Schema.isMaxLength(262_144)),
      byteLength: NonNegativeInt,
      truncated: Schema.Boolean,
    }),
  }),
  Schema.Struct({
    kind: Schema.Literal("thread-repositories"),
    ...RepositoryResponseFields,
    /** A previously dispatched operation has yet to acknowledge shutdown. */
    stopping: Schema.optional(Schema.Literal(true)),
    repositories: Schema.Array(
      Schema.Struct({
        ...SelectedRepositoryFields,
        /** Absent when the exact selected checkout can no longer be verified. */
        head: Schema.optional(CodeCheckoutHead),
      }),
    ).check(Schema.isMaxLength(MAX_CHECKOUT_THREAD_LINKED_CHECKOUTS)),
  }),
]);
export type ThreadRepositoryResult = typeof ThreadRepositoryResult.Type;
export const decodeThreadRepositoryResult = Schema.decodeUnknownSync(
  ThreadRepositoryResult,
  STRICT_DECODE_OPTIONS,
);

export const CodeFileLifecycle = Schema.Literals([
  "available",
  "read-only",
  "saving",
  "completed",
  "conflict",
  "interrupted",
  "failed",
  "deleted",
  "rescan-required",
]);
export type CodeFileLifecycle = typeof CodeFileLifecycle.Type;

export const CodeFileReference = Schema.Struct({
  id: CodeFileId,
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  relativePath: Schema.optional(CodeProjectFilePath),
  contentId: Schema.optional(CodeEvidenceContentId),
  digest: CodeDigest,
  byteLength: NonNegativeInt,
  state: CodeFileLifecycle,
  version: AggregateVersion,
  updatedAt: UtcTimestamp,
});
export type CodeFileReference = typeof CodeFileReference.Type;

export const CheckoutRuntimeWorkKind = Schema.Literals([
  "provider-turn",
  "file",
  "terminal",
  "test",
  "git",
  "delivery",
  "review",
]);
export type CheckoutRuntimeWorkKind = typeof CheckoutRuntimeWorkKind.Type;

export const CheckoutRuntimeWorkState = Schema.Literals([
  "running",
  "ambiguous",
  "waiting",
  "interrupted",
  "completed",
  "failed",
]);
export type CheckoutRuntimeWorkState = typeof CheckoutRuntimeWorkState.Type;

export const CheckoutRuntimeRemoteStep = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("push"),
    remote: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9._-]{1,255}$/)),
    remoteRef: Schema.String.check(
      Schema.isMaxLength(1_024),
      Schema.isPattern(/^refs\/heads\/[A-Za-z0-9][A-Za-z0-9._/-]*$/),
    ),
    /** The commit the push sent: the remote branch pointing at it means the push landed. */
    commitOid: Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/)),
    /**
     * Git said this push made the branch on the remote: no one else's branch
     * of that name was there. Kept for the thread's primary checkout only.
     * Absent when one was there, or when the host never learned how the push
     * ended.
     */
    createdBranch: Schema.optional(Schema.Literal(true)),
    /**
     * For a force-push sent on the Project's "Agents may replace their own
     * branch" switch: the commit it set out to replace, and that switch as what
     * allowed it. One the person allowed on a card keeps that approval instead.
     */
    replaced: Schema.optional(
      Schema.Struct({
        commitOid: Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/)),
        allowedBy: Schema.Literal("project"),
      }),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("pull-request"),
    action: Schema.Literals(["create", "update", "comment", "merge"]),
    /**
     * For a comment: the SHA-256 of its body, so a comment the host lost can
     * be recognised among the person's own comments without keeping its text
     * on the board record.
     */
    commentDigest: Schema.optional(CodeDigest),
    /** For a review reply: the review thread it answers. */
    reviewThreadId: Schema.optional(
      Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_=-]{1,128}$/)),
    ),
    /**
     * For a comment: the pull request it was posted to, recorded once the
     * host resolved it and before posting. A lost comment is looked for there
     * and nowhere else; the branch may since carry a different pull request.
     */
    pullRequest: Schema.optional(
      Schema.Struct({
        owner: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.-]{1,100}$/)),
        name: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.-]{1,100}$/)),
        number: Schema.Int.check(Schema.isGreaterThan(0)),
      }),
    ),
    /**
     * For a comment: how many of the person's own comments there already had
     * this text just before posting. Only a count above it shows the post
     * landed; an older identical comment ("Fixed.") does not.
     */
    priorMatches: Schema.optional(NonNegativeInt),
  }),
]);
export type CheckoutRuntimeRemoteStep = typeof CheckoutRuntimeRemoteStep.Type;

const CheckoutRuntimeWorkFields = {
  id: CheckoutRuntimeWorkId,
  threadId: ThreadId,
  kind: CheckoutRuntimeWorkKind,
  state: CheckoutRuntimeWorkState,
  updatedAt: UtcTimestamp,
  /**
   * The remote effect this work makes (a push, or a pull request step), so if
   * the host loses it mid-flight the effect may have landed without the host
   * learning so. Restart reconciliation leaves such work `ambiguous` rather
   * than `interrupted`, and the push's target lets a later look at the remote
   * settle it.
   */
  remoteStep: Schema.optional(CheckoutRuntimeRemoteStep),
} as const;
// The member with evidence comes first: a client ignores unknown fields in a
// host answer, so the bare member listed first would accept an evidence-bearing
// value and silently drop its evidence reference.
export const CheckoutRuntimeWork = Schema.Union([
  Schema.Struct({
    ...CheckoutRuntimeWorkFields,
    evidenceContentId: CodeEvidenceContentId,
    digest: CodeDigest,
    byteLength: NonNegativeInt,
  }),
  Schema.Struct(CheckoutRuntimeWorkFields),
]);
export type CheckoutRuntimeWork = typeof CheckoutRuntimeWork.Type;

export const CheckoutSettingsUpdated = Schema.Struct({
  kind: Schema.Literal("settings-updated"),
  settings: CheckoutSettings,
});
export type CheckoutSettingsUpdated = typeof CheckoutSettingsUpdated.Type;

export const CheckoutThreadCreated = Schema.Struct({
  kind: Schema.Literal("thread-created"),
  thread: ThreadWithCheckout,
});
export type CheckoutThreadCreated = typeof CheckoutThreadCreated.Type;

export const CheckoutThreadUpdated = Schema.Struct({
  kind: Schema.Literal("thread-updated"),
  thread: ThreadWithCheckout,
});
export type CheckoutThreadUpdated = typeof CheckoutThreadUpdated.Type;

/**
 * Replay-only variants of the `code.thread-*@1` events. They embed a
 * {@link PersistedThreadWithCheckout} so historical journals written before delivery
 * outcomes existed still decode, defaulting the missing `outcomeKind`. New
 * events are always emitted with the strict {@link CheckoutThreadCreated} /
 * {@link CheckoutThreadUpdated} shapes carrying a confirmed outcome.
 */
export const PersistedCheckoutThreadCreated = Schema.Struct({
  kind: Schema.Literal("thread-created"),
  thread: PersistedThreadWithCheckout,
});
export type PersistedCheckoutThreadCreated = typeof PersistedCheckoutThreadCreated.Type;

export const PersistedCheckoutThreadUpdated = Schema.Struct({
  kind: Schema.Literal("thread-updated"),
  thread: PersistedThreadWithCheckout,
});
export type PersistedCheckoutThreadUpdated = typeof PersistedCheckoutThreadUpdated.Type;

export const CodeCheckoutObserved = Schema.Struct({
  kind: Schema.Literal("checkout-observed"),
  checkout: CodeCheckoutIdentity,
});
export type CodeCheckoutObserved = typeof CodeCheckoutObserved.Type;

export const CodeCheckoutRemoved = Schema.Struct({
  kind: Schema.Literal("checkout-removed"),
  checkoutId: CodeCheckoutId,
});
export type CodeCheckoutRemoved = typeof CodeCheckoutRemoved.Type;

export const CodeFileReferenceUpdated = Schema.Struct({
  kind: Schema.Literal("file-reference-updated"),
  file: CodeFileReference,
});
export type CodeFileReferenceUpdated = typeof CodeFileReferenceUpdated.Type;

export const CheckoutRuntimeWorkUpdated = Schema.Struct({
  kind: Schema.Literal("runtime-work-updated"),
  work: CheckoutRuntimeWork,
});
export type CheckoutRuntimeWorkUpdated = typeof CheckoutRuntimeWorkUpdated.Type;

export const CODE_EVENT_SCHEMAS = {
  "checkout.settings-updated@1": CheckoutSettingsUpdated,
  "thread.created@1": CheckoutThreadCreated,
  "thread.updated@1": CheckoutThreadUpdated,
  "checkout.observed@1": CodeCheckoutObserved,
  "checkout.removed@1": CodeCheckoutRemoved,
  "thread.checkout.file-reference-updated@1": CodeFileReferenceUpdated,
  "thread.checkout.runtime-work-updated@1": CheckoutRuntimeWorkUpdated,
} as const;

export type CheckoutThreadPersistenceEventName = keyof typeof CODE_EVENT_SCHEMAS;
export const CODE_EVENT_NAMES = Object.freeze(
  Object.keys(CODE_EVENT_SCHEMAS) as Array<CheckoutThreadPersistenceEventName>,
);

export const CodePublicEvent = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("thread-created"), thread: ThreadWithCheckout }),
  Schema.Struct({ kind: Schema.Literal("thread-updated"), thread: ThreadWithCheckout }),
  Schema.Struct({
    kind: Schema.Literal("thread-lifecycle-changed"),
    threadId: ThreadId,
    lifecycle: Schema.Literals(["active", "archived"]),
    version: AggregateVersion,
  }),
  Schema.Struct({ kind: Schema.Literal("settings-updated"), settings: CheckoutSettings }),
]);
export type CodePublicEvent = typeof CodePublicEvent.Type;
export const CodePreparedLinkedCheckout = Schema.Struct({
  checkout: CodeCheckoutIdentity,
  label: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255)),
});
export type CodePreparedLinkedCheckout = typeof CodePreparedLinkedCheckout.Type;

export const CodeCheckoutPrepared = Schema.Struct({
  kind: Schema.Literal("checkout-prepared"),
  bindingRevisionId: BindingRevisionId,
  checkout: CodeCheckoutIdentity,
  /**
   * Additional repositories discovered inside this checkout Project's granted
   * folders. Omitted for single-repository Projects so their wire shape stays
   * unchanged.
   */
  linkedCheckouts: Schema.optional(
    Schema.Array(CodePreparedLinkedCheckout).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_CHECKOUT_THREAD_LINKED_CHECKOUTS),
    ),
  ),
});
export type CodeCheckoutPrepared = typeof CodeCheckoutPrepared.Type;
export const CodeWorktreeSourcePreviewed = Schema.Struct({
  kind: Schema.Literal("worktree-source-previewed"),
  preview: CodeWorktreeSourcePreview,
});
export type CodeWorktreeSourcePreviewed = typeof CodeWorktreeSourcePreviewed.Type;
export const ManagedCheckoutThreadCreated = Schema.Struct({
  kind: Schema.Literal("managed-thread-created"),
  thread: ThreadWithCheckout,
  checkout: CodeCheckoutIdentity,
  provenance: CodeWorktreeSourceProvenance,
});
export type ManagedCheckoutThreadCreated = typeof ManagedCheckoutThreadCreated.Type;
export const CodeWorktreeRemoteFactsRetrieved = Schema.Struct({
  kind: Schema.Literal("worktree-remote-facts-retrieved"),
  projectId: ProjectId,
  facts: CodeWorktreeRemoteFacts,
  /** The host observed a plain folder with no linked Git checkouts. Absence proves nothing. */
  plainFolder: Schema.optional(Schema.Literal(true)),
});
export type CodeWorktreeRemoteFactsRetrieved = typeof CodeWorktreeRemoteFactsRetrieved.Type;
/** The most names one read returns; a repository with more is `truncated` and the composer falls back to the id name. */
export const MAX_WORKTREE_BRANCH_NAMES = 20_000;
export const CodeWorktreeBranchNamesListed = Schema.Struct({
  kind: Schema.Literal("worktree-branch-names-listed"),
  projectId: ProjectId,
  names: Schema.Array(Schema.String.check(Schema.isMaxLength(255))).check(
    Schema.isMaxLength(MAX_WORKTREE_BRANCH_NAMES),
  ),
  /** More names exist than were returned, or they could not be read: nothing here proves a name is free. */
  truncated: Schema.Boolean,
});
export type CodeWorktreeBranchNamesListed = typeof CodeWorktreeBranchNamesListed.Type;
export const CodeWorktreeBranchSuggested = Schema.Struct({
  kind: Schema.Literal("worktree-branch-suggested"),
  projectId: ProjectId,
  /** Lower-case words joined by dashes; the composer adds the prefix and checks collisions. */
  words: Schema.String.check(
    Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    Schema.isMaxLength(40),
  ),
  /** Semantic prefix chosen by the model when semantic naming was requested. */
  semanticPrefix: Schema.optional(CodeSemanticBranchPrefix),
});
export type CodeWorktreeBranchSuggested = typeof CodeWorktreeBranchSuggested.Type;
export const CodeWorktreeBranchSuggestionDeclined = Schema.Struct({
  kind: Schema.Literal("worktree-branch-suggestion-declined"),
  projectId: ProjectId,
  reason: Schema.Literals([
    "provider-unavailable",
    "not-allowed",
    "spend-limited",
    "busy",
    "failed",
  ]),
});
export type CodeWorktreeBranchSuggestionDeclined = typeof CodeWorktreeBranchSuggestionDeclined.Type;
export const CodeWorktreeLocationChecked = Schema.Struct({
  kind: Schema.Literal("worktree-location-checked"),
  status: Schema.Literals(["ready", "will-create", "unmounted", "invalid"]),
  resolvedPath: Schema.optional(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1_024)),
  ),
});
export type CodeWorktreeLocationChecked = typeof CodeWorktreeLocationChecked.Type;
export const CodeWorktreeCleanupSweepRan = Schema.Struct({
  kind: Schema.Literal("worktree-cleanup-sweep-ran"),
  reclaimedCount: NonNegativeInt,
  skippedCount: NonNegativeInt,
  /** Optional so older hosts decode without it; nonzero means interrupted cleanups were returned to working checkouts. */
  abandonedCount: Schema.optional(NonNegativeInt),
});
export type CodeWorktreeCleanupSweepRan = typeof CodeWorktreeCleanupSweepRan.Type;
export const CodeWorktreeRefsListed = Schema.Struct({
  kind: Schema.Literal("worktree-refs-listed"),
  projectId: ProjectId,
  refs: Schema.Array(CodeWorktreeRef),
});
export type CodeWorktreeRefsListed = typeof CodeWorktreeRefsListed.Type;
/**
 * Why a checkout rebind was refused.
 *
 * `already-bound` means the thread is on the checkout its Project binds, so
 * there is nothing to recover. `managed-worktree` means the thread owns its own
 * worktree: that checkout is the thread's, not the Project's, and moving it
 * would hand the thread a tree it never asked for. `checkout-unavailable` means
 * the Project's own checkout could not be observed, so there is no destination
 * to name.
 */
export const ThreadCheckoutRebindRefusal = Schema.Literals([
  "already-bound",
  "managed-worktree",
  "checkout-unavailable",
]);
export type ThreadCheckoutRebindRefusal = typeof ThreadCheckoutRebindRefusal.Type;

export const ThreadCheckoutRebindOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("rebound"),
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: ThreadCheckoutRebindRefusal,
  }),
]);
export type ThreadCheckoutRebindOutcome = typeof ThreadCheckoutRebindOutcome.Type;

/** Why a thread was not moved onto a worktree of its own; each is an expected answer. */
export const ThreadWorktreeMoveRefusal = Schema.Literals([
  "already-own-worktree",
  "not-a-repository",
  "server-project",
  "plan",
  "turn-running",
  "checkout-in-use",
  "capture-failed",
  "nested-changes",
  "apply-failed",
  "working-folder",
  "unavailable",
]);
export type ThreadWorktreeMoveRefusal = typeof ThreadWorktreeMoveRefusal.Type;

export const ThreadWorktreeMoveOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("moved"),
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    /** The checkout the thread left, which still holds the copied changes. */
    fromCheckoutId: CodeCheckoutId,
    branch: NonEmptyTrimmedString,
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: ThreadWorktreeMoveRefusal,
    /**
     * With `nested-changes`: the submodules and nested repositories whose own
     * changes a copy would leave behind, so nothing is claimed as copied.
     */
    paths: Schema.optional(Schema.Array(Schema.String).check(Schema.isMaxLength(50))),
    /** With `nested-changes`: submodules with uncommitted or untracked changes of their own. */
    submodulePaths: Schema.optional(Schema.Array(Schema.String).check(Schema.isMaxLength(50))),
    /** With `nested-changes`: untracked folders that hold a separate Git repository. */
    nestedRepositoryPaths: Schema.optional(
      Schema.Array(Schema.String).check(Schema.isMaxLength(50)),
    ),
    /** With `checkout-in-use`: the names of the threads whose turns run there now. */
    workingThreadTitles: Schema.optional(Schema.Array(Schema.String).check(Schema.isMaxLength(50))),
  }),
]);
export type ThreadWorktreeMoveOutcome = typeof ThreadWorktreeMoveOutcome.Type;

export const ThreadMovedToWorktreeResult = Schema.Struct({
  kind: Schema.Literal("thread-moved-to-worktree"),
  threadId: ThreadId,
  outcome: ThreadWorktreeMoveOutcome,
});
export type ThreadMovedToWorktreeResult = typeof ThreadMovedToWorktreeResult.Type;

/**
 * The record of one move, appended on the thread's own aggregate just before
 * the `thread.updated@1` that carries its new checkout (the thread's
 * version advances by two, as for other paired thread events). It says where
 * the thread came from and what was copied, for the audit trail, the "moved"
 * notice and the next turn's handoff.
 */
export const CHECKOUT_THREAD_MOVED_TO_WORKTREE = "thread.moved-to-worktree@1";
export const ThreadMovedToWorktree = Schema.Struct({
  kind: Schema.Literal("thread-moved-to-worktree"),
  threadId: ThreadId,
  fromCheckoutId: CodeCheckoutId,
  toCheckoutId: CodeCheckoutId,
  branch: NonEmptyTrimmedString,
  sourceHead: GitObjectId,
  /** The uncommitted work the move copied. Absent when nothing was copied. */
  capturedTrees: Schema.optional(Schema.Struct({ worktree: GitObjectId, index: GitObjectId })),
  /**
   * Set when the thread came from Octant and left Octant's worktree for one of
   * this host's own before its first turn here. Nothing is copied from
   * Octant's folder, so this says what stayed behind there: `clean` (nothing),
   * `uncommitted-changes-left`, `unread` (the folder could not be read), or
   * `missing` (the folder was gone, and the worktree came from the branch).
   */
  fromOctant: Schema.optional(
    Schema.Struct({
      octantFolder: Schema.Literals(["clean", "uncommitted-changes-left", "unread", "missing"]),
    }),
  ),
  movedAt: UtcTimestamp,
});
export type ThreadMovedToWorktree = typeof ThreadMovedToWorktree.Type;
export const decodeThreadMovedToWorktree = Schema.decodeUnknownSync(
  ThreadMovedToWorktree,
  STRICT_DECODE_OPTIONS,
);

/** Why a link or unlink did not change the thread's issues; each is an expected answer. */
export const ThreadIssueLinkRefusal = Schema.Literals([
  "invalid-reference",
  "not-found",
  "too-many",
  "not-linked",
  "linear-unavailable",
  // The GitHub host the issue lives on has no gh sign-in: nothing is linked,
  // least of all a same-named github.com issue.
  "github-signed-out",
]);
export type ThreadIssueLinkRefusal = typeof ThreadIssueLinkRefusal.Type;

export const ThreadIssueLinksResult = Schema.Struct({
  kind: Schema.Literal("thread-issue-links"),
  threadId: ThreadId,
  outcome: Schema.Union([
    Schema.Struct({
      status: Schema.Literals(["linked", "unlinked", "unchanged"]),
      linkedIssues: ThreadLinkedIssues,
    }),
    Schema.Struct({
      status: Schema.Literal("refused"),
      reason: ThreadIssueLinkRefusal,
      /** The signed-out GitHub host, for the sign-in line. */
      host: Schema.optional(GithubRepositoryHost),
    }),
  ]),
});
export type ThreadIssueLinksResult = typeof ThreadIssueLinksResult.Type;

/**
 * A refusal here is an expected answer, not a fault: the Project may be
 * unreadable or the thread may already be where it belongs. Carrying it as a
 * value keeps every caller handling it instead of catching it.
 */
export const ThreadCheckoutRebound = Schema.Struct({
  kind: Schema.Literal("thread-checkout-rebind"),
  threadId: ThreadId,
  outcome: ThreadCheckoutRebindOutcome,
});
export type ThreadCheckoutRebound = typeof ThreadCheckoutRebound.Type;

/**
 * Why a fork's conversation was not merged back. Each is an expected answer
 * the person can act on, so it is a value rather than a fault.
 */
export const CodeForkMergeBackRefusal = Schema.Literals([
  "unsupported",
  "not-a-fork",
  "source-unavailable",
  "source-unauthorized",
  "foreign-project",
  "point-unavailable",
  "already-merged",
  "nothing-new",
  "merges-pending",
  "fork-unreadable",
  "unsaved",
]);
export type CodeForkMergeBackRefusal = typeof CodeForkMergeBackRefusal.Type;

export const CodeForkMergeBackOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("merged"),
    sourceThreadId: ThreadId,
    /** Conversation messages merged, not counting the summary. */
    messages: Schema.Int.check(Schema.isGreaterThan(0)),
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: CodeForkMergeBackRefusal,
    message: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1024))),
  }),
]);
export type CodeForkMergeBackOutcome = typeof CodeForkMergeBackOutcome.Type;

export const CodeForkContextMerged = Schema.Struct({
  kind: Schema.Literal("fork-context-merge"),
  threadId: ThreadId,
  outcome: CodeForkMergeBackOutcome,
});
export type CodeForkContextMerged = typeof CodeForkContextMerged.Type;

export const CodeProjectReportEvidence = Schema.Struct({
  changedFiles: Schema.optional(NonNegativeInt),
  insertions: Schema.optional(NonNegativeInt),
  deletions: Schema.optional(NonNegativeInt),
});
export type CodeProjectReportEvidence = typeof CodeProjectReportEvidence.Type;

export const CodeProjectReport = Schema.Struct({
  workerId: ThreadId,
  operationId: CheckoutRuntimeWorkId,
  sequence: GlobalSequence,
  title: Schema.String,
  state: Schema.Literals(["completed", "interrupted", "failed", "ambiguous", "waiting"]),
  summary: Schema.String,
  updatedAt: UtcTimestamp,
  evidence: Schema.optional(CodeProjectReportEvidence),
});
export type CodeProjectReport = typeof CodeProjectReport.Type;
export const decodeCodeProjectReport = Schema.decodeUnknownSync(
  CodeProjectReport,
  STRICT_DECODE_OPTIONS,
);

export const CodeProjectReportPage = Schema.Struct({
  kind: Schema.Literal("project-report-page"),
  reports: Schema.Array(CodeProjectReport),
  next: Schema.optional(CodeProjectReportCursor),
});
export type CodeProjectReportPage = typeof CodeProjectReportPage.Type;

export const CheckoutThreadCommandResult = Schema.Union([
  CoordinatorChangePreviewed,
  CoordinatorDirectionPreviewed,
  Schema.Struct({
    kind: Schema.Literal("threads-directed"),
    threads: Schema.Array(ThreadWithCheckout),
  }),
  ThreadRepositoryResult,
  CodeProjectReportPage,
  Schema.Struct({
    kind: Schema.Literal("project-conversation-opened"),
    thread: ThreadWithCheckout,
  }),
  CodePublicEvent,
  CodeCheckoutPrepared,
  CodeWorktreeSourcePreviewed,
  ManagedCheckoutThreadCreated,
  CodeWorktreeRemoteFactsRetrieved,
  CodeWorktreeRefsListed,
  CodeWorktreeBranchNamesListed,
  CodeWorktreeBranchSuggested,
  CodeWorktreeBranchSuggestionDeclined,
  CodeWorktreeLocationChecked,
  CodeWorktreeCleanupSweepRan,
  ThreadCheckoutRebound,
  ThreadMovedToWorktreeResult,
  ThreadIssueLinksResult,
  CodeForkContextMerged,
]);
export type CheckoutThreadCommandResult = typeof CheckoutThreadCommandResult.Type;

/** Where the cleanup of a thread's managed worktree stands; see `CheckoutThreadView`. */
export const CheckoutThreadViewCleanup = Schema.Literals([
  "cleaned-up",
  "cleaning-up",
  "restoring",
]);

export const CheckoutThreadView = Schema.Struct({
  thread: ThreadWithCheckout,
  checkout: CodeCheckoutIdentity,
  /**
   * Checkout identities for `thread.linkedCheckouts` on multi-repository
   * threads. Omitted on single-repository threads so their wire shape stays
   * unchanged.
   */
  linkedCheckouts: Schema.optional(
    Schema.Array(CodeCheckoutIdentity).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_CHECKOUT_THREAD_LINKED_CHECKOUTS),
    ),
  ),
  lastSequence: GlobalSequence,
  /**
   * Present while the host has removed the thread's managed worktree folder
   * (or is part way through removing or restoring it). The thread keeps its
   * branch but takes no turn, and the thread view offers a restore. An earlier
   * client's strict view decoder refuses a key it does not know, so the host
   * sends this only to a client that asks for it (`?reads=worktree-cleanup`
   * on the thread read); an earlier client sees the unavailable checkout it
   * always saw.
   */
  worktreeCleanup: Schema.optional(CheckoutThreadViewCleanup),
});
export type CheckoutThreadView = typeof CheckoutThreadView.Type;

/**
 * How far a thread's own activity has advanced, as a journal position.
 *
 * A thread's aggregate version cannot answer this. Provider turns are journaled
 * on the `code-operation` aggregate, so a turn that runs and finishes moves
 * nothing on the `thread.checkout` aggregate: version and `updatedAt` both stand
 * still. A client comparing those would report a thread that worked for an hour
 * as untouched. This sequence moves with the operation events themselves, so it
 * is the one a read cursor can be compared against.
 */
export const CheckoutThreadActivity = Schema.Struct({
  projectReportCount: Schema.optional(NonNegativeInt),
  projectReportSequence: Schema.optional(GlobalSequence),
  threadId: ThreadId,
  lastSequence: GlobalSequence,
  /**
   * When the thread's last turn last moved: the message that started it, what
   * the agent wrote, did or asked, an answer, a Stop, or the turn's result.
   * `lastSequence` cannot say this, because it also moves when a window only
   * reads the thread's checkout. A list ages and orders the thread by the
   * later of this and the thread's own activity time. Absent for a thread
   * that never ran a turn, and from an older host.
   */
  lastTurnAt: Schema.optional(UtcTimestamp),
  /**
   * Present only for the host's own person (a local window or a device they
   * paired); absent from an older host, and for a guest. 0 means the host has
   * no position for the thread.
   */
  ...ThreadReadStateFields,
});
export type CheckoutThreadActivity = typeof CheckoutThreadActivity.Type;

/**
 * Live run state and optional checkout chip for one Code sidebar row.
 *
 * Kept off durable {@link ThreadWithCheckout}: executing is runtime-derived the same
 * way board reasons are, and the chip is a projection over the persisted
 * checkout identity (no filesystem probe on a navigation tick). `checkoutChip`
 * is absent for plain folders; existing and managed Git worktrees name their head.
 *
 * `pullRequestSummaries` carries the same bounded, authority-filtered join the
 * board card shows, read from the cached snapshot and never from GitHub. It is
 * absent — not empty — when the thread has no exact linked pull request, when
 * GitHub authority is revoked, or when the host wired no snapshot, so a row
 * with nothing to show costs nothing on the wire.
 */
export const CheckoutThreadNavigationRuntime = Schema.Struct({
  /** Only a supporting host reports these to its own person's window. */
  checkWaitSupported: Schema.optional(Schema.Literal(true)),
  checkWait: Schema.optional(CodeCheckWait),
  threadId: ThreadId,
  executing: Schema.Boolean,
  /**
   * The thread's running turn is parked on the person: an approval or a
   * question is waiting. Carried only when true, with `executing` false, so the
   * sidebar says the thread needs the person rather than that it is working.
   * Optional so an older host's payload still decodes; absent reads as not
   * waiting.
   */
  awaitingInput: Schema.optional(Schema.Literal(true)),
  /** What the person is asked. Absent from an older host, which only reported an approval. */
  awaitingKind: Schema.optional(Schema.Literals(["approval", "user-input"])),
  /**
   * Octant itself asked what waits here, so archiving the thread withdraws it
   * and Restore brings no card back. Absent when a provider's own request
   * waits, which Restore returns to, and from an older host.
   */
  askEndsOnArchive: Schema.optional(Schema.Literal(true)),
  checkoutChip: Schema.optional(
    Schema.Struct({
      checkoutKind: Schema.Literals(["existing-worktree", "managed-worktree"]),
      label: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255)),
      /** Persisted HEAD, so a new commit invalidates a preview even on the
       * same branch. Absent on older hosts or when the checkout has no HEAD. */
      headOid: Schema.optional(GitObjectId),
    }),
  ),
  pullRequestSummaries: Schema.optional(ThreadBoardPullRequestSummaries),
  /**
   * Every pull request the thread worked on, up to the navigation bound, in
   * flight first. A separate field rather than a longer `pullRequestSummaries`:
   * a client decodes a host's answer dropping fields it does not know but
   * refusing a known field out of its range, so a previous build reading a
   * thread with four pull requests would have lost the whole navigation.
   * Current clients read this one and fall back to `pullRequestSummaries`.
   */
  threadPullRequests: Schema.optional(ThreadNavigationPullRequestSummaries),
  /** The issues the thread's tool calls wrote to, newest first; absent when none. */
  touchedIssues: Schema.optional(ThreadTouchedIssues),
  /** The issues the thread works on, oldest link first; absent when none. */
  linkedIssues: Schema.optional(ThreadLinkedIssues),
  /**
   * Between turns the thread waits on a pull request (its agent's watch, or
   * babysitting or Auto-fix it repairs), since this time. Absent while a turn
   * runs or waits on the person, and from an older host.
   */
  waitingSince: Schema.optional(UtcTimestamp),
  /**
   * The wait is for the thread's coordinator, which it asked something: its
   * ended turn is no finished one, so a client does not say Finished for it.
   * Carried only beside `waitingSince`, and absent from an older host.
   */
  waitingForCoordinator: Schema.optional(Schema.Literal(true)),
  /**
   * An agent the thread started still works or will start by itself, so its
   * ended turn is no finished one either. Carried only beside `waitingSince`,
   * and absent from an older host.
   */
  waitingForAgents: Schema.optional(Schema.Literal(true)),
  /** The latest turn's start and latest step while it runs; absent otherwise. */
  ...ThreadLiveTurnFields,
  /** The latest turn's current usage-limit stop; absent otherwise. */
  ...ThreadLimitedFields,
  /** The latest turn failed and nothing has replaced it; absent otherwise. */
  ...ThreadTurnFailedFields,
  /**
   * The provider turn the row's failure or usage-limit stop belongs to, so a
   * client tells a later turn that stopped again from the stop it already
   * announced. Absent with neither.
   */
  stoppedTurnId: Schema.optional(CheckoutRuntimeWorkId),
  /** Running terminals owned by this thread; omitted when zero so idle rows carry nothing extra. */
  runningTerminalCount: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000 })),
  ),
  /** Running child subagents owned by this thread; omitted when zero. */
  runningSubagentCount: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000 })),
  ),
  /** Host-derived coordinator progress line; absent for ordinary threads and older hosts. */
  ...CoordinatorProgressFields,
});
export type CheckoutThreadNavigationRuntime = typeof CheckoutThreadNavigationRuntime.Type;

/**
 * The visible threads their Project designated as its planner. The designated
 * planner reads as a coordinator whose starts always need approval
 * (docs/design/coordinator-threads.md). The host derives the list from the
 * designation on every read, so it is not a field of the journaled thread;
 * an older host omits it, and a reader treats an absent list as no planner.
 */
const CheckoutPlannerThreadIds = Schema.optional(Schema.Array(ThreadId));

/**
 * The visible threads that stopped coordinating and left proposals nobody has
 * declined, so a client shows those on the thread. Absent with none and from
 * an older host.
 */
const LeftProposalThreadIds = Schema.optional(Schema.Array(ThreadId));

/**
 * Whether this window may link a pull request to a thread by hand. Said once
 * for the whole list, as it holds for every thread in it; absent for a window
 * that may not, and from a host that cannot.
 */
const PullRequestLinkSupported = Schema.optional(Schema.Literal(true));

export const CheckoutThreadBootstrap = Schema.Struct({
  settings: CheckoutSettings,
  threads: Schema.Array(ThreadWithCheckout),
  checkouts: Schema.Array(CodeCheckoutIdentity),
  /**
   * One entry per thread in `threads` that has journaled operation activity.
   * A thread with none is absent rather than reported at zero, so "nothing has
   * happened yet" and "the host did not say" stay distinguishable.
   *
   * The field itself is optional because a paired remote client and its host
   * update on their own schedules. Requiring it would make an updated client
   * refuse Code bootstrap from a host that predates this field, which fails the
   * whole surface rather than the one thing the field feeds; an empty list
   * degrades to the unread behavior that host already had.
   */
  activity: Schema.Array(CheckoutThreadActivity).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => [])),
  ),
  /**
   * Live executing flag and optional checkout chip per visible thread. Same
   * optional-compat story as `activity`: an older host omits it and the
   * sidebar stays quiet rather than refusing bootstrap.
   */
  runtime: Schema.Array(CheckoutThreadNavigationRuntime).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => [])),
  ),
  plannerThreadIds: CheckoutPlannerThreadIds,
  projectConversationIds: Schema.optional(Schema.Array(ThreadId)),
  leftProposalThreadIds: LeftProposalThreadIds,
  pullRequestLinkSupported: PullRequestLinkSupported,
});
export type CheckoutThreadBootstrap = typeof CheckoutThreadBootstrap.Type;

/**
 * The bounded read used to keep the Code sidebar current. It carries only
 * thread row metadata, journaled activity, and a runtime sidecar. Checkout
 * filesystem observation belongs to bootstrap: a navigation tick that probed
 * every checkout would contend with thread switching and title-bar work on the
 * packaged host.
 */
export const CheckoutThreadNavigation = Schema.Struct({
  threads: Schema.Array(ThreadWithCheckout),
  activity: Schema.Array(CheckoutThreadActivity).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => [])),
  ),
  runtime: Schema.Array(CheckoutThreadNavigationRuntime).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => [])),
  ),
  plannerThreadIds: CheckoutPlannerThreadIds,
  projectConversationIds: Schema.optional(Schema.Array(ThreadId)),
  leftProposalThreadIds: LeftProposalThreadIds,
  pullRequestLinkSupported: PullRequestLinkSupported,
});
export type CheckoutThreadNavigation = typeof CheckoutThreadNavigation.Type;

/** The most archived threads one archive read answers. */
export const MAX_ARCHIVED_THREADS_PAGE = 100;

/**
 * One page of archived threads, newest first. Navigation and bootstrap leave
 * archived threads out so a list stops growing with history; this read pages
 * them for the Archive page and search. `nextCursor` is opaque and present only
 * while older archived threads remain.
 */
export const CheckoutArchivedThreads = Schema.Struct({
  threads: Schema.Array(ThreadWithCheckout).check(Schema.isMaxLength(MAX_ARCHIVED_THREADS_PAGE)),
  nextCursor: Schema.optional(Schema.String.check(Schema.isMaxLength(300))),
});
export type CheckoutArchivedThreads = typeof CheckoutArchivedThreads.Type;

export const CheckoutThreadEventFrame = Schema.Struct({
  threadId: ThreadId,
  sequence: GlobalSequence.check(Schema.isGreaterThan(0)),
  event: CodePublicEvent,
});
export type CheckoutThreadEventFrame = typeof CheckoutThreadEventFrame.Type;

export const decodeCodeRepositoryId = Schema.decodeUnknownSync(
  CodeRepositoryId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeCheckoutId = Schema.decodeUnknownSync(CodeCheckoutId, STRICT_DECODE_OPTIONS);
export const decodeWorktreeReceiptId = Schema.decodeUnknownSync(
  WorktreeReceiptId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeTerminalId = Schema.decodeUnknownSync(CodeTerminalId, STRICT_DECODE_OPTIONS);
export const decodeCodeTestRunId = Schema.decodeUnknownSync(CodeTestRunId, STRICT_DECODE_OPTIONS);
export const decodeCodeFileId = Schema.decodeUnknownSync(CodeFileId, STRICT_DECODE_OPTIONS);
export const decodeCodeReviewFindingId = Schema.decodeUnknownSync(
  CodeReviewFindingId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeEvidenceContentId = Schema.decodeUnknownSync(
  CodeEvidenceContentId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutAttachmentId = Schema.decodeUnknownSync(
  CheckoutAttachmentId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutAttachmentMediaType = Schema.decodeUnknownSync(
  CheckoutAttachmentMediaType,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutAttachmentReference = Schema.decodeUnknownSync(
  CheckoutAttachmentReference,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeRuntimeWorkId = Schema.decodeUnknownSync(
  CheckoutRuntimeWorkId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeRelativePath = Schema.decodeUnknownSync(
  CodeRelativePath,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectFilePath = Schema.decodeUnknownSync(
  CodeProjectFilePath,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeCheckoutHead = Schema.decodeUnknownSync(
  CodeCheckoutHead,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeCheckoutIdentity = Schema.decodeUnknownSync(
  CodeCheckoutIdentity,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadWithCheckout = Schema.decodeUnknownSync(
  ThreadWithCheckout,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeDeliveryOutcomeKind = Schema.decodeUnknownSync(
  CodeDeliveryOutcomeKind,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeDeliveryTarget = Schema.decodeUnknownSync(
  CodeDeliveryTarget,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutSettings = Schema.decodeUnknownSync(
  CheckoutSettings,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutThreadCommand = threadCommandDecoder(CheckoutThreadCommand);
export const decodeCheckoutThreadCommandResult = Schema.decodeUnknownSync(
  CheckoutThreadCommandResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeWorktreeSourcePreview = Schema.decodeUnknownSync(
  CodeWorktreeSourcePreview,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeWorktreeSourcePreviewed = Schema.decodeUnknownSync(
  CodeWorktreeSourcePreviewed,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeWorktreeSourceProvenance = Schema.decodeUnknownSync(
  CodeWorktreeSourceProvenance,
  STRICT_DECODE_OPTIONS,
);
export const decodeManagedCheckoutThreadCreated = Schema.decodeUnknownSync(
  ManagedCheckoutThreadCreated,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeWorktreeRemoteFacts = Schema.decodeUnknownSync(
  CodeWorktreeRemoteFacts,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeWorktreeRemoteFactsRetrieved = Schema.decodeUnknownSync(
  CodeWorktreeRemoteFactsRetrieved,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeWorktreeRef = Schema.decodeUnknownSync(
  CodeWorktreeRef,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeWorktreeRefsListed = Schema.decodeUnknownSync(
  CodeWorktreeRefsListed,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutThreadFailure = Schema.decodeUnknownSync(
  CheckoutThreadFailure,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutThreadBootstrap = Schema.decodeUnknownSync(
  CheckoutThreadBootstrap,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutThreadNavigation = Schema.decodeUnknownSync(
  CheckoutThreadNavigation,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutArchivedThreads = Schema.decodeUnknownSync(
  CheckoutArchivedThreads,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutThreadNavigationRuntime = Schema.decodeUnknownSync(
  CheckoutThreadNavigationRuntime,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutThreadActivity = Schema.decodeUnknownSync(
  CheckoutThreadActivity,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutThreadView = Schema.decodeUnknownSync(
  CheckoutThreadView,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeFileMetadata = Schema.decodeUnknownSync(
  CodeFileMetadata,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeFileSavePublicResult = Schema.decodeUnknownSync(
  CodeFileSavePublicResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeFileSaveResultEnvelope = Schema.decodeUnknownSync(
  CodeFileSaveResultEnvelope,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeFileReference = Schema.decodeUnknownSync(
  CodeFileReference,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeRuntimeWork = Schema.decodeUnknownSync(
  CheckoutRuntimeWork,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutSettingsUpdated = Schema.decodeUnknownSync(
  CheckoutSettingsUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutThreadCreated = Schema.decodeUnknownSync(
  CheckoutThreadCreated,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutThreadUpdated = Schema.decodeUnknownSync(
  CheckoutThreadUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodePersistedCodeDeliveryTarget = Schema.decodeUnknownSync(
  PersistedCodeDeliveryTarget,
  STRICT_DECODE_OPTIONS,
);
export const decodePersistedThreadWithCheckout = Schema.decodeUnknownSync(
  PersistedThreadWithCheckout,
  STRICT_DECODE_OPTIONS,
);
export const decodePersistedCheckoutThreadCreated = Schema.decodeUnknownSync(
  PersistedCheckoutThreadCreated,
  STRICT_DECODE_OPTIONS,
);
export const decodePersistedCheckoutThreadUpdated = Schema.decodeUnknownSync(
  PersistedCheckoutThreadUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeCheckoutObserved = Schema.decodeUnknownSync(
  CodeCheckoutObserved,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeCheckoutRemoved = Schema.decodeUnknownSync(
  CodeCheckoutRemoved,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeFileReferenceUpdated = Schema.decodeUnknownSync(
  CodeFileReferenceUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeRuntimeWorkUpdated = Schema.decodeUnknownSync(
  CheckoutRuntimeWorkUpdated,
  STRICT_DECODE_OPTIONS,
);
export const MAX_CODE_OPERATION_EVIDENCE_BYTES = 64 * 1024 * 1024;

export const CodeEvidenceReference = Schema.Struct({
  contentId: CodeEvidenceContentId,
  digest: CodeDigest,
  byteLength: Schema.Int.check(
    Schema.isBetween({ minimum: 0, maximum: MAX_CODE_OPERATION_EVIDENCE_BYTES }),
  ),
  truncated: Schema.optional(Schema.Boolean),
});
export type CodeEvidenceReference = typeof CodeEvidenceReference.Type;

/**
 * Safe image media types the Files viewer may render read-only in an `<img>`.
 * The host decides this from magic bytes (never from a renderer-supplied type);
 * unsupported binaries stay behind the read-only binary notice.
 */
export const PreviewableImageMediaType = Schema.Literals([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/x-icon",
  "image/svg+xml",
]);
export type PreviewableImageMediaType = typeof PreviewableImageMediaType.Type;

/** The longest path, in characters, a cited-file open carries as the reply wrote it. */
export const MAX_CODE_CITED_FILE_PATH_LENGTH = 4_096;

export const decodeCheckoutThreadEventFrame = Schema.decodeUnknownSync(
  CheckoutThreadEventFrame,
  STRICT_DECODE_OPTIONS,
);

export function decodeCheckoutThreadPersistenceEventPayload(
  eventName: CheckoutThreadPersistenceEventName | string,
  payload: unknown,
): unknown {
  switch (eventName) {
    case "checkout.settings-updated@1":
      return decodeCheckoutSettingsUpdated(payload);
    case "thread.created@1":
      // Replay must tolerate pre-outcome journals: decode through the
      // persisted variant, which defaults a missing delivery `outcomeKind`.
      return decodePersistedCheckoutThreadCreated(payload);
    case "thread.updated@1":
      return decodePersistedCheckoutThreadUpdated(payload);
    case "checkout.observed@1":
      return decodeCodeCheckoutObserved(payload);
    case "checkout.removed@1":
      return decodeCodeCheckoutRemoved(payload);
    case "thread.checkout.file-reference-updated@1":
      return decodeCodeFileReferenceUpdated(payload);
    case "thread.checkout.runtime-work-updated@1":
      return decodeCodeRuntimeWorkUpdated(payload);
    default:
      throw new Error("Unknown Code persistence event");
  }
}
