import { threadCommandDecoder, threadCommandKind } from "./threadCommandSchema";
import { encodeThreadApproval, THREAD_COMMAND, THREAD_PROTOCOL } from "./threadProtocol";
import { MAX_REPO_LESSON_CORRECTION } from "./repoLessons";
import {
  GuidString,
  NonEmptyTrimmedString,
  PositiveInt,
  STRICT_DECODE_OPTIONS,
} from "./schemaPrimitives";
import { ConversationInputReceipt, ConversationInputPolicy } from "./conversationInputs";
import { MAX_SECRET_ANSWER_LENGTH } from "./questionnaire";
import { SideChatDraftReturnReferences } from "./sideChatReturn";
import {
  CodeGitHunk,
  CodeGitHunkScope,
  CodeGitHunkUnavailable,
  MAX_CODE_GIT_HUNKS,
  MAX_CODE_SELECTED_GIT_HUNKS,
} from "./gitHunks";
import { personDecides } from "./hostAnswer";
import { ApprovalDeclineReason, ApprovalDeclineReasonOutcome } from "./approvalAnswers";
import { AccountMoveTextHandoffCause, ContextHandoffOmissions } from "./contextHandoff";
import { ProviderNativeSessionId } from "./providerNativeSession";
import {
  ThreadCanvasPreviewReceipt,
  ThreadConnectorAppReceipt,
  ThreadPublishedPage,
} from "./threadToolSteps";
import { ReplyBytes, ThreadCallTiming } from "./threadToolStepList";
import { ThreadRoutineReceipt } from "./threadRoutineReceipt";
import { ThreadBoardFinishedMark } from "./finishedReceipt";
import { PullRequestCheckItem } from "./threadBoardPullRequests";
import { DescribedTurnImages } from "./imageDescription";
import { MessageSender, ThreadSentMessageReceipts } from "./messageSender";
import { Schema } from "effect";
import {
  AgentResultsSteeredIntoTurn,
  HelperQuestionsSteeredIntoTurn,
  MAX_AGENT_RUN_ADMITTED_CONTEXT_BLOCKS,
} from "./agentRun";
import { ThreadDeliveryMark } from "./sideTasks";
import { ThreadMessagesSteeredIntoTurn } from "./threadMessageSteering";
import { ExtensionSelection } from "./extensions";
import { ComputerUseDestinationSelection } from "./desktopLease";
import { AppleActionRequest } from "./appleToolchain";
import { AndroidEmulatorRequest } from "./androidToolchain";
import { ThreadId } from "./threadId";
import {
  CheckoutAttachmentId,
  CheckoutAttachmentReference,
  CodeCheckoutId,
  CodeApprovalId,
  CodeCheckoutHead,
  CodeDeliveryOutcomeKind,
  CodeDigest,
  CodeEvidenceContentId,
  CodeEvidenceReference,
  CheckoutThreadFailure,
  CodeFileId,
  CodeFileMetadata,
  CodeFileSaveFailure,
  CodeGitOperationId,
  CodeRelativePath,
  CodeRepositoryId,
  CodeReviewFindingId,
  CheckoutRuntimeWorkId,
  CodeTerminalId,
  CodeTestRunId,
  ThreadWithCheckout,
  CheckoutForkOrigin,
  CreateManagedCheckoutThreadCommand,
  MAX_CODE_CITED_FILE_PATH_LENGTH,
  MAX_CODE_OPERATION_EVIDENCE_BYTES,
  MAX_CHECKOUT_TURN_ATTACHMENTS,
  PreviewableImageMediaType,
  WorktreeReceiptId,
} from "./checkoutThreads";
export {
  CodeEvidenceReference,
  MAX_CODE_CITED_FILE_PATH_LENGTH,
  MAX_CODE_OPERATION_EVIDENCE_BYTES,
  PreviewableImageMediaType,
};
import { CodeRepositoryTestDefinition, CodeRepositoryTestConcern } from "./codeTestDefinitions";
import { ScaffoldDirectoryName, ScaffoldId, ScaffoldRun, ScaffoldRunId } from "./scaffolds";
import { AggregateVersion, UtcTimestamp } from "./events";
import { ProjectId } from "./projects";
import { ReviewDecision, ToolOutsideContentMark } from "./shield";
import { TerminalBrowserGrantOutcome } from "./terminalBrowserGrants";
import {
  PermissionPersistence,
  ProviderExecutionPolicy,
  ProviderInstanceId,
  ProviderModelId,
  ProviderSessionId,
  ProviderContextBreakdown,
} from "./providers";
import { CanvasContextSelection, MAX_FOLDERLESS_TURN_CANVAS_SELECTIONS } from "./canvasContext";
import { FileMentionPathInput, MAX_FILE_MENTIONS_PER_TURN } from "./fileMention";
import { ThreadMentionIds } from "./threadMentionIdentity";
import { TrackerMentions } from "./trackerMention";
import { ThreadBoardReason, ThreadBoardStatus } from "./threadBoard";
import { ThreadBoardPullRequestSummaries } from "./threadBoardPullRequests";
import {
  GithubRepositoryName,
  GithubRepositoryNodeId,
  GithubRepositoryOwner,
} from "./githubCatalogue";
import { GithubPullRequestNodeId } from "./pullRequestIdentity";
import { ThreadWindowBoundsFields } from "./threadWindow";
import { StrictKeptProtections } from "./strictNotice";
import { TurnLoopNotice, TurnStallNotice } from "./turnLoopNotice";

const encoder = new TextEncoder();
export const boundedText = (maximumBytes: number) =>
  Schema.String.check(
    Schema.makeFilter((value) => encoder.encode(value).byteLength <= maximumBytes),
  );
export const boundedNonEmptyText = (maximumBytes: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.makeFilter((value) => encoder.encode(value).byteLength <= maximumBytes),
  );
const uniqueArray = <S extends Schema.Top>(schema: S, maximum: number) =>
  Schema.Array(schema).check(
    Schema.makeFilter(
      (values) => values.length <= maximum && new Set(values).size === values.length,
    ),
  );

export const MAX_CODE_OPERATION_TERMINAL_INPUT_BYTES = 64 * 1024;
export const MAX_CODE_OPERATION_TEXT_BYTES = 64 * 1024;
export const MAX_CODE_OPERATION_SUMMARY_BYTES = 2_048;
export const MAX_CODE_OPERATION_PATHS = 10_000;
export const MAX_CODE_OPERATION_REPLAY_LIMIT = 1_000;

export const CodeOperationId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("CodeOperationId"),
);
export type CodeOperationId = typeof CodeOperationId.Type;

/**
 * Public answer to opening a confined Code file for the editor surface. Every
 * variant carries the server-resolved file identity and never a root path; the
 * editable and image variants hand back a content reference the content route serves.
 */
export const CodeFileOpenPublicResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("editable"),
    fileId: CodeFileId,
    metadata: CodeFileMetadata,
    content: CodeEvidenceReference,
  }),
  Schema.Struct({
    status: Schema.Literal("image"),
    fileId: CodeFileId,
    metadata: CodeFileMetadata,
    mediaType: PreviewableImageMediaType,
    content: CodeEvidenceReference,
  }),
  Schema.Struct({
    status: Schema.Literal("read-only"),
    fileId: CodeFileId,
    metadata: CodeFileMetadata,
    reason: Schema.Literals(["binary", "oversized"]),
  }),
  Schema.Struct({
    status: Schema.Literal("interrupted"),
    fileId: CodeFileId,
    rescanRequired: Schema.Literal(true),
  }),
  Schema.Struct({
    status: Schema.Literal("failed"),
    fileId: CodeFileId,
    failure: CodeFileSaveFailure,
  }),
]);
export type CodeFileOpenPublicResult = typeof CodeFileOpenPublicResult.Type;

export const CodeFileOpenResultEnvelope = Schema.Struct({
  kind: Schema.Literal("code-file-open-result"),
  result: CodeFileOpenPublicResult,
});
export type CodeFileOpenResultEnvelope = typeof CodeFileOpenResultEnvelope.Type;

/**
 * Answer to opening a path a reply cited. A path inside the thread's checkout
 * comes back checkout-relative, for the ordinary confined open and its editor;
 * a file elsewhere on the host comes back read-only, by its resolved absolute
 * path, with its text or verified image bytes staged behind a content reference.
 */
export const CodeCitedFileResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("checkout"),
    relativePath: CodeRelativePath,
  }),
  Schema.Struct({
    status: Schema.Literal("host-file"),
    path: Schema.String,
    content: CodeEvidenceReference,
  }),
  Schema.Struct({
    status: Schema.Literal("host-image"),
    path: Schema.String,
    mediaType: PreviewableImageMediaType,
    content: CodeEvidenceReference,
  }),
  Schema.Struct({
    status: Schema.Literal("host-read-only"),
    path: Schema.String,
    byteLength: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    reason: Schema.Literals(["binary", "oversized"]),
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: Schema.Literals([
      "not-found",
      "not-a-file",
      "protected",
      "person-only",
      "on-server",
      "unreadable",
      "strict",
    ]),
    message: Schema.String,
  }),
]);
export type CodeCitedFileResult = typeof CodeCitedFileResult.Type;

export const CodeCitedFileResultEnvelope = Schema.Struct({
  kind: Schema.Literal(THREAD_PROTOCOL.checkoutCitedFileResult),
  result: CodeCitedFileResult,
});
export type CodeCitedFileResultEnvelope = typeof CodeCitedFileResultEnvelope.Type;

const OperationScope = {
  operationId: CodeOperationId,
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
} as const;
export const CodeTerminalInspectionRequest = Schema.Struct({
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  terminalId: CodeTerminalId,
});
export type CodeTerminalInspectionRequest = typeof CodeTerminalInspectionRequest.Type;

export const CodeTerminalInspection = Schema.Struct({
  terminalId: CodeTerminalId,
  state: Schema.Literals(["running", "exited", "interrupted"]),
});
export type CodeTerminalInspection = typeof CodeTerminalInspection.Type;

/** The most UTF-8 bytes of text one live terminal frame carries; longer output is split across frames. */
export const MAX_CODE_TERMINAL_LIVE_FRAME_BYTES = 64 * 1024;

/**
 * The most lines a window may ask to be replayed when it reattaches to a
 * terminal: the largest scrollback a window may keep. The host still sends no
 * more than the transcript it holds (8 MiB).
 */
export const MAX_TERMINAL_REPLAY_LINES = 100_000;

/** How many lines of output a reattaching window keeps, and so asks to be replayed. */
export const TerminalReplayLines = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: MAX_TERMINAL_REPLAY_LINES }),
);

/**
 * What a window asks to follow a terminal's output live. `afterCharacters` is
 * the absolute offset of the last character the window holds, as the previous
 * frame's `characters` reported it; absent, the host answers with the terminal's
 * current output as a replace.
 */
export const CodeTerminalLiveRequest = Schema.Struct({
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  terminalId: CodeTerminalId,
  afterCharacters: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /**
   * The lines of output the window keeps. A window that cannot continue from
   * `afterCharacters` is replayed this many of the last lines rather than a
   * 64 KiB tail; absent (an older window), it gets the tail.
   */
  replayLines: Schema.optional(TerminalReplayLines),
  /**
   * The operation whose journal the window also follows this terminal through.
   * A window reading live stops reading that journal, and the host collects the
   * journals nobody reads; naming it keeps a window that is on screen from
   * being collected. It grants nothing and is never trusted for authority.
   */
  operationId: Schema.optional(CodeOperationId),
});
export type CodeTerminalLiveRequest = typeof CodeTerminalLiveRequest.Type;

/**
 * The program running in a terminal in place of its shell, by base name (no
 * path, no arguments), for its tab and the question before stopping it. It
 * reaches only a reader of that terminal's output, which already shows the
 * command typed, and is never journaled.
 */
export const TerminalRunningProgram = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(64),
);

/**
 * One publish of a terminal's output on the live path. The journal is not
 * involved: `characters` is the terminal's own absolute offset, so a window
 * that lost the stream resumes from it, and `replace` says the text stands in
 * for everything the window held (the host's answer when it cannot continue
 * from the offset it was given).
 */
export const CodeTerminalLiveFrame = Schema.Struct({
  terminalId: CodeTerminalId,
  text: boundedText(MAX_CODE_TERMINAL_LIVE_FRAME_BYTES),
  replace: Schema.Boolean,
  /** Only new output observed while running. Catch-up can also append, even across many frames. */
  live: Schema.optional(Schema.Literal(true)),
  characters: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  state: Schema.Literals(["running", "exited", "interrupted"]),
  exitCode: Schema.optional(Schema.NullOr(Schema.Int)),
  /** Absent at the shell's prompt, where the host cannot say, or from an older host. */
  runningProgram: Schema.optional(TerminalRunningProgram),
});
export type CodeTerminalLiveFrame = typeof CodeTerminalLiveFrame.Type;

const TerminalGeometry = {
  columns: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
  rows: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
} as const;
const CredentialReference = Schema.String.check(Schema.isPattern(/^[A-Z_][A-Z0-9_]{0,127}$/));
const GitStateToken = CodeDigest;
export const GitObjectId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/));
const GitRemoteName = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9._-]{1,255}$/));
export const GitBranchName = Schema.String.check(
  Schema.isMaxLength(255),
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/),
  Schema.makeFilter(
    (value) =>
      !value.includes("..") &&
      !value.includes("//") &&
      !value.includes("@{") &&
      !value.endsWith("/") &&
      !value.endsWith(".lock"),
  ),
);
const GitBranchRef = Schema.String.check(
  Schema.isPattern(/^refs\/heads\/[A-Za-z0-9][A-Za-z0-9._/-]*$/),
  Schema.makeFilter(
    (value) =>
      !value.includes("..") &&
      !value.includes("//") &&
      !value.includes("@{") &&
      !value.endsWith("/") &&
      !value.endsWith(".lock"),
  ),
);
const CodeOperationCheckoutHead = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("branch"),
    name: GitBranchName,
    oid: GitObjectId,
  }),
  Schema.Struct({ kind: Schema.Literal("detached"), oid: GitObjectId }), // A checkout with no commits yet points HEAD at a branch that does not exist,
  // so it has a name but no object to identify.
  Schema.Struct({ kind: Schema.Literal("unborn"), name: GitBranchName }),
]);
const GitStatusCode = Schema.String.check(Schema.isPattern(/^[ MADRCUT?!]$/));
const GitStatusEntry = Schema.Struct({
  path: CodeRelativePath,
  originalPath: Schema.optional(CodeRelativePath),
  index: GitStatusCode,
  worktree: GitStatusCode,
});
const GitStagePath = CodeRelativePath.check(Schema.makeFilter((path) => !path.startsWith("-")));
const StagedGitStatusEntry = GitStatusEntry.check(
  Schema.makeFilter((entry) => entry.index !== " " && entry.index !== "?"),
);
const GitAuthorization = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("approved"), approvalId: CodeApprovalId }),
  Schema.Struct({ kind: Schema.Literal("full-access") }),
]);
/**
 * What allowed a merge. Besides the approval for one act, the person may have
 * stored a standing choice: the Project's "agents may merge" setting, or a
 * routine created with merging allowed. The command only names the choice it
 * relies on; the host checks it again and refuses a claim the stored choice
 * does not back.
 */
export const CodeMergeStandingSource = Schema.Literals(["project", "routine"]);
export type CodeMergeStandingSource = typeof CodeMergeStandingSource.Type;
const MergeAuthorization = Schema.Union([
  GitAuthorization,
  Schema.Struct({
    kind: Schema.Literal("standing"),
    allowedBy: CodeMergeStandingSource,
  }),
]);
/**
 * What allowed a comment or a review reply. Besides the approval for one post
 * and Full access, the Project's "Agents may comment on pull requests" switch
 * stands in for the ask below Full access. As for a merge, the command only
 * names the choice; the host reads it again and refuses a claim it does not
 * back.
 */
const CommentAuthorization = Schema.Union([
  GitAuthorization,
  Schema.Struct({
    kind: Schema.Literal("standing"),
    allowedBy: Schema.Literal("project"),
  }),
]);
/**
 * What allowed a push. Besides the approval for one act and Full access, the
 * Project's "Agents may replace their own branch" switch stands in for the
 * approval a force-push needs. As for a merge, the command only names the
 * choice; the host reads it again and refuses a claim it does not back.
 */
const PushAuthorization = Schema.Union([
  GitAuthorization,
  Schema.Struct({
    kind: Schema.Literal("standing"),
    allowedBy: Schema.Literal("project"),
  }),
]);
const GitPushConfirmation = Schema.Struct({
  remote: GitRemoteName,
  refspec: boundedNonEmptyText(1_024).check(
    Schema.makeFilter((value) => !value.startsWith("+") && !value.includes(" --")),
  ),
});
export const CodeReviewLocation = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("line"),
    line: PositiveInt,
  }),
  Schema.Struct({
    kind: Schema.Literal("selection"),
    startLine: PositiveInt,
    startColumn: PositiveInt,
    endLine: PositiveInt,
    endColumn: PositiveInt,
  })

    .check(
      Schema.makeFilter(
        (value) =>
          value.endLine > value.startLine ||
          (value.endLine === value.startLine && value.endColumn >= value.startColumn),
      ),
    ),
]);
export type CodeReviewLocation = typeof CodeReviewLocation.Type;

export const CodeReviewAuthor = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("local-user"),
    actorId: boundedNonEmptyText(255),
  }),
  Schema.Struct({
    kind: Schema.Literal("agent"),
    providerInstanceId: ProviderInstanceId,
    sessionId: boundedNonEmptyText(512),
  }),
]);
export type CodeReviewAuthor = typeof CodeReviewAuthor.Type;

export const CodeReviewProvenance = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("manual") }),
  Schema.Struct({
    kind: Schema.Literals(["provider", "test", "git"]),
    sourceId: boundedNonEmptyText(512),
  }),
  Schema.Struct({
    kind: Schema.Literal("pull-request-reviewer"),
    reviewerId: boundedNonEmptyText(128),
    reviewId: boundedNonEmptyText(128),
    runId: Schema.optional(boundedNonEmptyText(128)),
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
    effort: Schema.optional(boundedNonEmptyText(64)),
    headSha: GitObjectId,
  }),
]);
export type CodeReviewProvenance = typeof CodeReviewProvenance.Type;

/** A host-observed comparison identity; reconstructed hunks are never whole-file snapshots. */
export const CodeReviewRevision = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("working-tree"),
    stateToken: boundedNonEmptyText(512),
  }),
  Schema.Struct({
    kind: Schema.Literal("branch"),
    head: boundedNonEmptyText(128),
    base: Schema.optional(boundedNonEmptyText(128)),
    baseRef: boundedNonEmptyText(512),
  }),
  Schema.Struct({
    kind: Schema.Literal("turn-capture"),
    operationId: CodeOperationId,
    captureCursor: PositiveInt,
    version: PositiveInt,
    baseline: GitObjectId,
    tree: GitObjectId,
  }),
]);
export type CodeReviewRevision = typeof CodeReviewRevision.Type;
export const CodeReviewDiffAnchor = Schema.Struct({
  kind: Schema.Literal("captured-diff"),
  reviewOperationId: CodeOperationId,
  diff: CodeEvidenceReference,
  revision: CodeReviewRevision,
  side: Schema.Literals(["original", "modified"]),
  capturedAt: UtcTimestamp,
});
export type CodeReviewDiffAnchor = typeof CodeReviewDiffAnchor.Type;
export const CodeReviewTarget = Schema.Struct({
  fileId: CodeFileId,
  path: CodeRelativePath,
  /** For a captured-diff anchor this hashes the compared side's regions AND original line mapping. */
  fileDigest: CodeDigest,
  location: CodeReviewLocation,
  anchor: CodeReviewDiffAnchor,
});
export type CodeReviewTarget = typeof CodeReviewTarget.Type;
export const MAX_CODE_REVIEW_CORRECTION_FINDINGS = 16;
export const CodeReviewFindingReference = Schema.Struct({
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  findingId: CodeReviewFindingId,
  version: AggregateVersion,
  anchorDigest: CodeDigest,
});
export type CodeReviewFindingReference = typeof CodeReviewFindingReference.Type;
export const CodeReviewFindingReferences = Schema.Array(CodeReviewFindingReference).check(
  Schema.isMaxLength(MAX_CODE_REVIEW_CORRECTION_FINDINGS),
);

export const CodeReviewFinding = Schema.Struct({
  id: CodeReviewFindingId,
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  fileId: CodeFileId,
  path: CodeRelativePath,
  fileDigest: CodeDigest,
  anchor: Schema.optional(CodeReviewDiffAnchor),
  location: CodeReviewLocation,
  severity: Schema.Literals(["note", "warning", "error"]),
  author: CodeReviewAuthor,
  provenance: CodeReviewProvenance,
  summary: boundedNonEmptyText(4_096),
  state: Schema.Literals(["open", "resolved", "dismissed"]),
  version: AggregateVersion,
  createdAt: UtcTimestamp,
  updatedAt: UtcTimestamp,
});
export type CodeReviewFinding = typeof CodeReviewFinding.Type;

export const CodeReviewFindingUpdated = Schema.Struct({
  kind: Schema.Literal("review-finding-updated"),
  finding: CodeReviewFinding,
});
export type CodeReviewFindingUpdated = typeof CodeReviewFindingUpdated.Type;

export const ProviderRequestId = boundedNonEmptyText(255);
/** A provider's question identity as the journal and `answer-provider-input` carry it. */
export const CodeProviderRequestId = ProviderRequestId;
export const MAX_CODE_OPERATION_FAILURE_MESSAGE_BYTES = 8 * 1024;
export const CodeOperationFailure = CheckoutThreadFailure.check(
  Schema.makeFilter(
    (failure) =>
      encoder.encode(failure.message).byteLength <= MAX_CODE_OPERATION_FAILURE_MESSAGE_BYTES,
  ),
);
export type CodeOperationFailure = typeof CodeOperationFailure.Type;

const StartTerminal = Schema.Struct({
  kind: Schema.Literal("start-terminal"),
  ...OperationScope,
  terminalId: CodeTerminalId,
  ...TerminalGeometry,
  credentialRefs: uniqueArray(CredentialReference, 64),
  /**
   * Start this thread terminal with its Browser grant on. Absent means the
   * terminal is started as before. Only the person at a local window can ask:
   * the host refuses it for any other caller and then starts no terminal.
   */
  browserGrant: Schema.optional(Schema.Literal("on")),
  /**
   * Which of the Project's folders the shell starts in: the real path of one
   * extra folder, exactly as the Project lists it. Absent means the thread's
   * working directory. The host refuses any other path.
   */
  folder: Schema.optional(Schema.String.check(Schema.isMaxLength(4_096))),
  /**
   * Start the thread's provider's own command-line program, interactively,
   * instead of a shell. The host resolves the program, its account folder and
   * its environment from the thread's provider; the command names none of
   * them. Only the person may ask: the host refuses it for every other caller.
   */
  program: Schema.optional(Schema.Literal("provider")),
});
const AttachTerminal = Schema.Struct({
  kind: Schema.Literal("attach-terminal"),
  ...OperationScope,
  terminalId: CodeTerminalId,
});
const WriteTerminal = Schema.Struct({
  kind: Schema.Literal("write-terminal"),
  ...OperationScope,
  terminalId: CodeTerminalId,
  data: boundedText(MAX_CODE_OPERATION_TERMINAL_INPUT_BYTES).check(
    Schema.makeFilter((value) => !value.includes("\0")),
  ),
});
const ResizeTerminal = Schema.Struct({
  kind: Schema.Literal("resize-terminal"),
  ...OperationScope,
  terminalId: CodeTerminalId,
  ...TerminalGeometry,
});
const StopTerminal = Schema.Struct({
  kind: Schema.Literal("stop-terminal"),
  ...OperationScope,
  terminalId: CodeTerminalId,
});
/**
 * Switch a live terminal Browser grant off without closing the terminal. It
 * only narrows authority, so it is never gated.
 */
const RevokeTerminalBrowserGrant = Schema.Struct({
  kind: Schema.Literal("revoke-terminal-browser-grant"),
  ...OperationScope,
  terminalId: CodeTerminalId,
});
/**
 * The person's word on a pull request update or merge whose outcome a restart
 * left unconfirmed. Octant cannot tell such a step from an earlier one by
 * looking at GitHub, so only the person, having checked, can settle it:
 * `happened`, `did-not-happen`, or `unknown` (stop waiting without saying).
 * It changes nothing on GitHub, so it is never gated, but only the person at
 * a local window may send it.
 */
export const CodeUnconfirmedStepOutcome = Schema.Literals([
  "happened",
  "did-not-happen",
  "unknown",
]);
export type CodeUnconfirmedStepOutcome = typeof CodeUnconfirmedStepOutcome.Type;
const ResolveUnconfirmedStep = Schema.Struct({
  kind: Schema.Literal("resolve-unconfirmed-step"),
  ...OperationScope,
  workId: CheckoutRuntimeWorkId,
  outcome: CodeUnconfirmedStepOutcome,
});
const RunRepositoryTest = Schema.Struct({
  kind: Schema.Literal("run-repository-test"),
  ...OperationScope,
  testRunId: CodeTestRunId,
  definition: CodeRepositoryTestDefinition,
});
const CancelRepositoryTest = Schema.Struct({
  kind: Schema.Literal("cancel-repository-test"),
  ...OperationScope,
  testRunId: CodeTestRunId,
});
/**
 * Start a curated scaffold in this checkout.
 *
 * The command names an entry and a directory; it carries no command line. The
 * host resolves the entry from its own catalog and composes the argv, so a
 * caller cannot reach a generator the host does not offer.
 */
const RunScaffold = Schema.Struct({
  kind: Schema.Literal("run-scaffold"),
  ...OperationScope,
  scaffoldRunId: ScaffoldRunId,
  scaffoldId: ScaffoldId,
  directoryName: ScaffoldDirectoryName,
});
const ObserveGit = Schema.Struct({
  kind: Schema.Literal("observe-git"),
  ...OperationScope,
  gitOperationId: CodeGitOperationId,
  maxDiffBytes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1024 * 1024 })),
  /** Narrow only the patch text to one literal path or both names of a rename. */
  diffPaths: Schema.optional(uniqueArray(CodeRelativePath, 2).check(Schema.isMinLength(1))),
  /** Read the diff with Git's `-w`; only the diff text changes, never the checkout state. */
  ignoreWhitespace: Schema.optional(Schema.Boolean),
  /**
   * Read the porcelain listing with `--untracked-files=all`: every file under
   * an untracked directory is its own status entry, so the state token a
   * switch is consented against changes when one nested file is added.
   */
  untrackedFiles: Schema.optional(Schema.Literal("all")),
});
const PrepareGitHunks = Schema.Struct({
  kind: Schema.Literal("prepare-git-hunks"),
  ...OperationScope,
  gitOperationId: CodeGitOperationId,
  scope: CodeGitHunkScope,
});
const SelectedGitHunkFields = {
  ...OperationScope,
  gitOperationId: CodeGitOperationId,
  comparisonOperationId: CodeOperationId,
  selected: uniqueArray(CodeDigest, MAX_CODE_SELECTED_GIT_HUNKS).check(Schema.isMinLength(1)),
};
const StageGitHunks = Schema.Struct({
  kind: Schema.Literal("stage-git-hunks"),
  ...SelectedGitHunkFields,
});
const UnstageGitHunks = Schema.Struct({
  kind: Schema.Literal("unstage-git-hunks"),
  ...SelectedGitHunkFields,
});
const ReverseGitHunks = Schema.Struct({
  kind: Schema.Literal("reverse-git-hunks"),
  ...SelectedGitHunkFields,
});
const StageGit = Schema.Struct({
  kind: Schema.Literal("stage-git"),
  ...OperationScope,
  gitOperationId: CodeGitOperationId,
  paths: Schema.NonEmptyArray(GitStagePath).check(
    Schema.makeFilter(
      (paths) => paths.length <= MAX_CODE_OPERATION_PATHS && new Set(paths).size === paths.length,
    ),
  ),
  expectedStateToken: GitStateToken,
});
/**
 * Take listed paths back out of the index, leaving the files themselves
 * exactly as they are. Nothing is lost, so this is an ordinary index write
 * rather than a destructive operation.
 */
const UnstageGit = Schema.Struct({
  kind: Schema.Literal("unstage-git"),
  ...OperationScope,
  gitOperationId: CodeGitOperationId,
  paths: Schema.NonEmptyArray(GitStagePath).check(
    Schema.makeFilter(
      (paths) => paths.length <= MAX_CODE_OPERATION_PATHS && new Set(paths).size === paths.length,
    ),
  ),
  expectedStateToken: GitStateToken,
});
/** The branches and exact head commit shown in the open pull request. */
export const CodeGitDraftReview = Schema.Struct({
  baseBranch: GitBranchName,
  headBranch: GitBranchName,
  headSha: GitObjectId,
});
export type CodeGitDraftReview = typeof CodeGitDraftReview.Type;
/**
 * Ask this thread's own provider to draft delivery text from the change the
 * checkout already shows.
 *
 * Reading a diff and writing a sentence changes nothing, so this needs no
 * approval and never touches the checkout. The draft is a suggestion the user
 * edits and sends themselves; nothing here commits, pushes, or opens anything.
 */
const DraftGitText = Schema.Struct({
  kind: Schema.Literal("draft-git-text"),
  ...OperationScope,
  purpose: Schema.Literals(["commit-message", "pull-request"]),
  reviewedPullRequest: Schema.optional(CodeGitDraftReview),
}).check(
  Schema.makeFilter(
    (draft) => draft.reviewedPullRequest === undefined || draft.purpose === "pull-request",
  ),
);
/**
 * Throw away uncommitted work in the checkout. This is the one Git command
 * here that destroys content instead of recording it: what it removes was
 * never committed, so nothing in the repository can bring it back. It is
 * therefore an approval-class `destructive-or-irreversible` operation, carries
 * the exact paths in the receipt, and is never covered by a posture that
 * accepts edits on its own.
 */
const DiscardGitChanges = Schema.Struct({
  kind: Schema.Literal("discard-git-changes"),
  ...OperationScope,
  gitOperationId: CodeGitOperationId,
  paths: Schema.NonEmptyArray(GitStagePath).check(
    Schema.makeFilter(
      (paths) => paths.length <= MAX_CODE_OPERATION_PATHS && new Set(paths).size === paths.length,
    ),
  ),
  expectedStateToken: GitStateToken,
});
const CommitGit = Schema.Struct({
  kind: Schema.Literal("commit-git"),
  ...OperationScope,
  gitOperationId: CodeGitOperationId,
  message: boundedNonEmptyText(MAX_CODE_OPERATION_TEXT_BYTES).check(
    Schema.makeFilter((value) => !value.includes("\0")),
  ),
  stagedSummary: Schema.NonEmptyArray(StagedGitStatusEntry).check(
    Schema.makeFilter((entries) => entries.length <= MAX_CODE_OPERATION_PATHS),
  ),
  expectedStateToken: GitStateToken,
});
/**
 * Point this thread's checkout at another local branch.
 *
 * Only the host's own person sends it, from a window or from a device they
 * paired at Full; no agent tool, no other device and no agent grant does.
 * The branch must name an exact local ref the host can verify — never a
 * revision, a remote name or a guessed upstream — and the checkout must be
 * idle, so the state token binds the switch to the observation the person
 * saw. `dirty` says what uncommitted work may do: `refuse` lets a dirty tree
 * stop the switch, and `stash` asks the host to save tracked and untracked
 * work aside first (never to pop or discard it). Committing belongs to the
 * ordinary stage/commit form before this command, not to a flag on it.
 */
const SwitchGitBranch = Schema.Struct({
  kind: Schema.Literal("switch-git-branch"),
  ...OperationScope,
  gitOperationId: CodeGitOperationId,
  branch: GitBranchName,
  expectedStateToken: GitStateToken,
  dirty: Schema.Literals(["refuse", "stash"]),
});
/**
 * Make a local branch at this checkout's current commit and move the checkout
 * onto it, with every uncommitted change left as it is, staged or not. The
 * person sends it to commit on a new branch, under the same rules as
 * `switch-git-branch`. The host refuses a name Git does not accept or that is
 * already taken, and it never resets, stashes or commits anything. The token
 * is the one the stage and commit form reads, because the changes on that form
 * are what the new branch carries.
 */
const CreateGitBranch = Schema.Struct({
  kind: Schema.Literal("create-git-branch"),
  ...OperationScope,
  gitOperationId: CodeGitOperationId,
  branch: GitBranchName,
  expectedStateToken: GitStateToken,
});
/**
 * Fast-forward this thread's checkout to the delivery remote's branch of the
 * same name. The host fetches that branch first and refuses a branch that has
 * diverged; it never merges or rebases. Only the person, or a device paired as
 * the person, sends it; no agent tool does. The state token and head bind the
 * pull to the checkout as it was read when the person clicked.
 */
const PullGit = Schema.Struct({
  kind: Schema.Literal("pull-git"),
  ...OperationScope,
  gitOperationId: CodeGitOperationId,
  expectedStateToken: GitStateToken,
  expectedHeadOid: GitObjectId,
});
const PushGit = Schema.Struct({
  kind: Schema.Literal("push-git"),
  ...OperationScope,
  gitOperationId: CodeGitOperationId,
  remote: GitRemoteName,
  localRef: GitBranchRef,
  remoteRef: GitBranchRef,
  expectedHeadOid: GitObjectId,
  expectedStateToken: GitStateToken,
  confirmation: GitPushConfirmation,
  /**
   * Replace the remote branch's history instead of adding to it. `with-lease`
   * names the remote head it expects to replace, so a branch that moved since
   * is refused by Git; `plain` overwrites whatever is there. The host accepts
   * either on the thread's own branch only, and only with an approval for this
   * one act, never on a standing Full access grant. A Project that lets agents
   * replace their own branch stands in for the approval, with a lease only.
   */
  force: Schema.optional(
    Schema.Union([
      Schema.Struct({
        mode: Schema.Literal("with-lease"),
        expectedRemoteOid: GitObjectId,
      }),
      Schema.Struct({ mode: Schema.Literal("plain") }),
    ]),
  ),
  authorization: PushAuthorization,
})

  .check(
    Schema.makeFilter(
      (command) =>
        command.confirmation.remote === command.remote &&
        command.confirmation.refspec === `${command.localRef}:${command.remoteRef}` &&
        (command.authorization.kind !== "standing" || command.force?.mode === "with-lease"),
    ),
  );
export const MAX_CHECKOUT_TURN_CHANGED_PATHS = 32;
const CodeCheckpointTrees = Schema.Struct({ worktree: GitObjectId, index: GitObjectId });
const RewindPaths = Schema.Array(CodeRelativePath).check(
  Schema.isMaxLength(MAX_CHECKOUT_TURN_CHANGED_PATHS),
);

/**
 * The state of a checkout at one moment, recorded as ordinary Git objects so
 * nothing outside the repository has to hold the content.
 *
 * `worktree` is every tracked and untracked-but-not-ignored file as it stood;
 * `index` is what was staged at the same moment, so restoring puts back the
 * same staged/unstaged split the user had. Ignored files are not captured and
 * are never touched by a restore.
 */
export const CodeCheckpoint = Schema.Struct({
  worktree: GitObjectId,
  index: GitObjectId,
  /** The commit the checkout was on. Absent in a repository with no commits. */
  head: Schema.optional(GitObjectId),
  /** Only a selective undo carries these. The host matches the entire point against its journal. */
  selection: Schema.optional(
    Schema.Struct({
      paths: RewindPaths,
      restored: CodeCheckpointTrees,
    }),
  ),
});
export type CodeCheckpoint = typeof CodeCheckpoint.Type;

/**
 * A transcript is not a file manager: a turn that rewrites a large tree reports
 * `truncated` and points at the checkout's own review surfaces.
 */
export const CheckoutTurnChangedFile = Schema.Struct({
  path: CodeRelativePath,
  /** Host comparison at this turn's matching file-change event. The claim alone is not proof. */
  confirmedAt: Schema.optional(CodeCheckpointTrees),
  insertions: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  deletions: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** Git counts no lines in a binary file; both counts are then zero. */
  binary: Schema.optional(Schema.Literal(true)),
  /**
   * Repository label when a turn spanned a multi-repository checkout Project.
   * Omitted on single-repository threads so their records stay unchanged.
   */
  repository: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255))),
  /**
   * Checkout id of `repository` when the turn spanned linked repositories, so
   * selecting the file opens Review on that repository's checkout. Omitted on
   * single-repository threads.
   */
  checkoutId: Schema.optional(CodeCheckoutId),
});
export type CheckoutTurnChangedFile = typeof CheckoutTurnChangedFile.Type;
/**
 * What differed in the checkout between the moment a turn started and the
 * moment it settled.
 *
 * An observation, never an attribution: the host compares two states of a
 * folder and cannot know who wrote what, so a file the person saved from an
 * editor while the turn ran is recorded exactly like one the provider wrote.
 * Every surface says "changed while this ran", never "created" or "wrote".
 *
 * `truncated` is authoritative. It is set when more paths changed than the
 * record holds, and when a path Git named was refused by the confined
 * relative-path contract rather than normalized into one a later read would
 * resolve elsewhere. A turn with no record was not observed at all, which is
 * not the same as a turn that changed nothing.
 */
export const CheckoutTurnChangedFiles = Schema.Struct({
  /** Final comparison trees, only for a turn with no overlapping checkout writer.
   * Evidence for path matching, never an authorized restore point. */
  settled: Schema.optional(CodeCheckpointTrees),
  files: Schema.Array(CheckoutTurnChangedFile).check(
    Schema.isMaxLength(MAX_CHECKOUT_TURN_CHANGED_PATHS),
  ),
  /** How many paths changed in all, including those `files` leaves out. */
  total: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  truncated: Schema.Boolean,
});
export type CheckoutTurnChangedFiles = typeof CheckoutTurnChangedFiles.Type;

export const MAX_CODE_LINE_ATTRIBUTION_LINES = 5_000;
export const CodeLineAttributionQuery = Schema.Struct({
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  path: CodeRelativePath,
  startLine: PositiveInt,
  endLine: PositiveInt,
  expectedDigest: Schema.optional(CodeDigest),
  expectedBlob: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-f0-9]{7,64}$/))),
  // A review asks about its own immutable, final right-hand side.
  capture: Schema.optional(Schema.Struct({ operationId: CodeOperationId, cursor: PositiveInt })),
}).check(
  Schema.makeFilter(
    ({ startLine, endLine, expectedDigest, expectedBlob, capture }) =>
      endLine >= startLine &&
      endLine - startLine < MAX_CODE_LINE_ATTRIBUTION_LINES &&
      (expectedDigest === undefined || (expectedBlob === undefined && capture === undefined)) &&
      (expectedBlob === undefined || capture === undefined),
  ),
);
export type CodeLineAttributionQuery = typeof CodeLineAttributionQuery.Type;
export const decodeCodeLineAttributionQuery = Schema.decodeUnknownSync(
  CodeLineAttributionQuery,
  STRICT_DECODE_OPTIONS,
);

const CodeLineOrigin = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("turn"), operationId: CodeOperationId }),
  Schema.Struct({ kind: Schema.Literals(["outside", "not-recorded", "unavailable"]) }),
]);
export type CodeLineOrigin = typeof CodeLineOrigin.Type;
const CodeLineAttributionTurn = Schema.Struct({
  operationId: CodeOperationId,
  at: UtcTimestamp,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  promptExcerpt: Schema.String.check(Schema.isMaxLength(200)),
});
export type CodeLineAttributionTurn = typeof CodeLineAttributionTurn.Type;
const CodeLineAttributionRange = Schema.Struct({
  startLine: PositiveInt,
  endLine: PositiveInt,
  origin: CodeLineOrigin,
});
export type CodeLineAttributionRange = typeof CodeLineAttributionRange.Type;
export const CodeLineAttributionResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("attributed"),
    ranges: Schema.Array(CodeLineAttributionRange).check(
      Schema.isMaxLength(MAX_CODE_LINE_ATTRIBUTION_LINES),
    ),
    turns: Schema.Array(CodeLineAttributionTurn).check(
      Schema.isMaxLength(MAX_CODE_LINE_ATTRIBUTION_LINES),
    ),
    unavailableBefore: Schema.optional(
      Schema.Struct({ operationId: CodeOperationId, at: UtcTimestamp }),
    ),
  }),
  Schema.Struct({ status: Schema.Literal("unavailable"), message: boundedNonEmptyText(512) }),
]);
export type CodeLineAttributionResult = typeof CodeLineAttributionResult.Type;
export const decodeCodeLineAttributionResult = Schema.decodeUnknownSync(
  CodeLineAttributionResult,
  STRICT_DECODE_OPTIONS,
);

/** A bounded immutable comparison from the turn's original checkpoint, not exclusive authorship. */
export const CheckoutTurnReviewCapture = Schema.Struct({
  checkoutId: CodeCheckoutId,
  version: PositiveInt,
  cursor: PositiveInt,
  baseline: GitObjectId,
  tree: GitObjectId,
  diff: CodeEvidenceReference,
  changedFiles: CheckoutTurnChangedFiles,
  capturedAt: UtcTimestamp,
  final: Schema.Boolean,
  /**
   * Commits the checkout received from upstream while the turn ran (a merge,
   * rebase or pull). `excluded` says their files are left out of this
   * comparison; false means the turn also edited every one of them, so the
   * whole comparison is kept and labelled.
   */
  incoming: Schema.optional(
    Schema.Struct({
      head: GitObjectId,
      commits: PositiveInt,
      excluded: Schema.Boolean,
    }),
  ),
});
export type CheckoutTurnReviewCapture = typeof CheckoutTurnReviewCapture.Type;
export const CheckoutTurnReviewPreview = Schema.Struct({
  status: Schema.Literals(["capturing", "ready", "unavailable"]),
  /** Last valid capture remains readable while a later capture waits or fails. */
  capture: Schema.optional(CheckoutTurnReviewCapture),
  explanation: boundedNonEmptyText(1_024),
  /** Added by a scoped metadata read from the owning turn's recorded outcome. */
  settled: Schema.optional(Schema.Boolean),
})

  .check(
    Schema.makeFilter((preview) => preview.status !== "ready" || preview.capture !== undefined),
  );
export type CheckoutTurnReviewPreview = typeof CheckoutTurnReviewPreview.Type;
export const decodeCheckoutTurnReviewCapture = Schema.decodeUnknownSync(
  CheckoutTurnReviewCapture,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutTurnReviewPreview = Schema.decodeUnknownSync(
  CheckoutTurnReviewPreview,
  STRICT_DECODE_OPTIONS,
);
/**
 * Put the checkout's files back the way a checkpoint recorded them.
 *
 * This overwrites uncommitted work with older content, so it is an
 * approval-class `destructive-or-irreversible` operation like discarding. What
 * it replaces is not lost: the host records a checkpoint of the current state
 * first, and reports it back, so the restore is itself undoable.
 *
 * Unlike the other Git mutations this carries no state token. It does not
 * apply a change to the state the caller was looking at; it names an exact
 * recorded state to return to, which stays well defined however far the
 * checkout has moved since — and moving on is precisely when a restore is
 * wanted.
 */
const RestoreGitCheckpoint = Schema.Struct({
  kind: Schema.Literal("restore-git-checkpoint"),
  ...OperationScope,
  gitOperationId: CodeGitOperationId,
  checkpoint: CodeCheckpoint,
});
/**
 * What a rewind takes back. `conversation` removes the named turn and every
 * later one from the thread, `files` puts the checkout back the way it was
 * just before the named turn, and `both` does the two together.
 */
export const CodeRewindScope = Schema.Literals(["conversation", "files", "both"]);
export type CodeRewindScope = typeof CodeRewindScope.Type;
/**
 * Show what rewinding to just before a turn would change, without changing
 * anything: how many turns would leave the conversation and which files differ
 * from the checkpoint the files would come back from.
 */
const PreviewCodeRewind = Schema.Struct({
  kind: Schema.Literal("preview-code-rewind"),
  ...OperationScope,
  /** The first turn the rewind would remove. */
  fromOperationId: CodeOperationId,
});
/**
 * Rewind a checkout thread in place to just before one of its turns.
 *
 * The host resolves which checkpoint the files come back from; the client
 * names only the turn. A file restore is journaled as an ordinary restore
 * under `filesOperationId`, so it leaves Undo restore behind like any other.
 * The removed turns stay in the journal, and this operation's own result is
 * the record that removes them from the thread.
 */
const RewindCheckoutThread = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.checkout.rewind),
  ...OperationScope,
  fromOperationId: CodeOperationId,
  scope: CodeRewindScope,
  /** Required by the host for a file write. A missing fileScope never opts into the folder. */
  previewOperationId: Schema.optional(CodeOperationId),
  fileScope: Schema.optional(Schema.Literals(["thread", "folder"])),
  filesOperationId: CodeOperationId,
  gitOperationId: CodeGitOperationId,
});
/**
 * What a finished run amounts to, measured against the branch it is meant to
 * come home to.
 *
 * This is the same Git the diff pane already renders, scoped to the branch
 * rather than the working tree: the commits this run added, the files it
 * touched, and whether the base could take them as they stand. Nothing here
 * mutates anything — reviewing a run is a read.
 */
export const CodeRunOutcome = Schema.Struct({
  branch: GitBranchName,
  baseRef: boundedNonEmptyText(512),
  head: GitObjectId,
  /** Absent when the base ref cannot be resolved in this repository. */
  base: Schema.optional(GitObjectId),
  ahead: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  behind: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  changedPaths: Schema.Array(CodeRelativePath).check(
    Schema.makeFilter((paths) => paths.length <= MAX_CODE_OPERATION_PATHS),
  ),
  diff: CodeEvidenceReference,
  /** Files still uncommitted in the run's own worktree, which no merge carries. */
  uncommittedPaths: Schema.Array(CodeRelativePath).check(
    Schema.makeFilter((paths) => paths.length <= MAX_CODE_OPERATION_PATHS),
  ),
  /**
   * Whether the base could take this run as it stands. `unknown` is an honest
   * answer from a Git that could not be asked, never an optimistic one.
   */
  mergeability: Schema.Literals(["clean", "conflicts", "nothing-to-merge", "unknown"]),
});
export type CodeRunOutcome = typeof CodeRunOutcome.Type;

/**
 * Read what a run produced, against the branch it targets. Read-only, so it
 * runs under the ordinary read gate and never needs an approval.
 */
const ReviewRun = Schema.Struct({
  kind: Schema.Literal("review-run"),
  ...OperationScope,
  gitOperationId: CodeGitOperationId,
  maxDiffBytes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1024 * 1024 })),
  ignoreWhitespace: Schema.optional(Schema.Boolean),
});

/**
 * Bring a finished run home: merge its branch into the base, in the base
 * checkout.
 *
 * This mutates the checkout the person works in, so it carries the same
 * explicit confirmation a push does — the branch and base named here must match
 * what the host resolves — and the same approval class. The host records what
 * the checkout looked like first, so the merge can be put back.
 */
const MergeRun = Schema.Struct({
  kind: Schema.Literal("merge-run"),
  ...OperationScope,
  gitOperationId: CodeGitOperationId,
  confirmation: Schema.Struct({
    branch: GitBranchName,
    baseBranch: GitBranchName,
    expectedHeadOid: GitObjectId,
  }),
  authorization: GitAuthorization,
});

/**
 * Open the pull request for the thread's own delivery branch. The head is
 * the host's resolved delivery branch unless `headBranch` names another local
 * branch, which the host accepts only when it exists, is checked out in a
 * worktree of the same repository, and is not the base branch. A caller
 * chooses the text, whether it opens as a draft, and, for a stacked pull
 * request, a base other than the delivery target's — which the host accepts
 * only when that branch has an open pull request of its own in the same
 * repository.
 */
const CreatePullRequest = Schema.Struct({
  kind: Schema.Literal("create-pull-request"),
  ...OperationScope,
  title: boundedNonEmptyText(512),
  body: boundedText(MAX_CODE_OPERATION_TEXT_BYTES),
  draft: Schema.optional(Schema.Boolean),
  baseBranch: Schema.optional(GitBranchName),
  headBranch: Schema.optional(GitBranchName),
  /**
   * Accepted from older clients and ignored. A create is made safe to repeat
   * by its operation id instead: submissions with one id run once, and the
   * host looks for the thread's pull request before it opens another.
   */
  idempotencyKey: Schema.optional(
    Schema.String.check(Schema.isPattern(/^[A-Za-z0-9._:-]{1,255}$/)),
  ),
  authorization: GitAuthorization,
});
/**
 * Change the open pull request of the thread's own delivery branch: its
 * title, its body, or whether it is a draft (`draft: false` marks it ready
 * for review). Merging, closing, and every other pull-request change stay
 * out of reach.
 */
const PullRequestLabelName = Schema.String.check(
  Schema.makeFilter(
    (value) =>
      value.length >= 1 &&
      value.length <= 50 &&
      !value.includes("\0") &&
      !/[\n\r,]/.test(value) &&
      value.trim() === value,
  ),
);
const UpdatePullRequest = Schema.Struct({
  kind: Schema.Literal("update-pull-request"),
  ...OperationScope,
  title: Schema.optional(boundedNonEmptyText(512)),
  body: Schema.optional(boundedText(MAX_CODE_OPERATION_TEXT_BYTES)),
  draft: Schema.optional(Schema.Boolean),
  /** Existing repository labels only; a label the repository lacks is refused. */
  addLabels: Schema.optional(Schema.Array(PullRequestLabelName).check(Schema.isMaxLength(20))),
  removeLabels: Schema.optional(Schema.Array(PullRequestLabelName).check(Schema.isMaxLength(20))),
  /** `closed` closes the open pull request; `open` reopens a closed one. The branch is kept. */
  state: Schema.optional(Schema.Literals(["closed", "open"])),
  authorization: GitAuthorization,
})

  .pipe(
    Schema.check(
      Schema.makeFilter(
        (command) =>
          command.title !== undefined ||
          command.body !== undefined ||
          command.draft !== undefined ||
          (command.addLabels?.length ?? 0) > 0 ||
          (command.removeLabels?.length ?? 0) > 0 ||
          command.state !== undefined,
      ),
    ), // Closing or reopening is a change of its own, not a side effect of an edit.
    Schema.check(
      Schema.makeFilter(
        (command) =>
          command.state === undefined ||
          (command.title === undefined &&
            command.body === undefined &&
            command.draft === undefined &&
            (command.addLabels?.length ?? 0) === 0 &&
            (command.removeLabels?.length ?? 0) === 0),
      ),
    ),
  );
/**
 * Post a comment on the thread's own pull request, or reply in one of its
 * review threads, under the person's name. Full access posts without asking;
 * below it each post is approved for that one act, with the whole text shown,
 * unless the Project's switch stands in for the ask.
 */
const CommentPullRequest = Schema.Struct({
  kind: Schema.Literal("comment-pull-request"),
  ...OperationScope,
  body: boundedNonEmptyText(MAX_CODE_OPERATION_TEXT_BYTES),
  reviewThreadId: Schema.optional(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_=-]{1,128}$/))),
  authorization: CommentAuthorization,
});
/**
 * Merge the thread's own open pull request on the person's say. The merge names
 * the head the person saw and the method; the host refuses it unless that head
 * is still current and the required checks pass, and an approval for this one
 * act is required at every guardrail level.
 */
const MergePullRequest = Schema.Struct({
  kind: Schema.Literal("merge-pull-request"),
  ...OperationScope,
  method: Schema.Literals(["merge", "squash", "rebase"]),
  headSha: GitObjectId,
  authorization: MergeAuthorization,
});
const ObservePullRequest = Schema.Struct({
  kind: Schema.Literal("observe-pull-request"),
  ...OperationScope,
  maxDiffBytes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1024 * 1024 })),
});
const CreateReviewFinding = Schema.Struct({
  kind: Schema.Literal("create-review-finding"),
  ...OperationScope,
  findingId: CodeReviewFindingId,
  fileId: CodeFileId,
  path: CodeRelativePath,
  fileDigest: CodeDigest,
  anchor: Schema.optional(CodeReviewDiffAnchor),
  location: CodeReviewLocation,
  severity: Schema.Literals(["note", "warning", "error"]),
  summary: boundedNonEmptyText(4_096),
});
const UpdateReviewFinding = Schema.Struct({
  kind: Schema.Literal("update-review-finding"),
  ...OperationScope,
  findingId: CodeReviewFindingId,
  expectedVersion: AggregateVersion,
  state: Schema.Literals(["open", "resolved", "dismissed"]),
  note: Schema.optional(boundedNonEmptyText(MAX_REPO_LESSON_CORRECTION)),
}).check(
  Schema.makeFilter((command) => command.note === undefined || command.state === "resolved"),
);
const PrepareReviewTarget = Schema.Struct({
  kind: Schema.Literal("prepare-review-target"),
  ...OperationScope,
  reviewOperationId: CodeOperationId,
  /** Exact immutable preview frame; absent for ordinary captured checkout/branch comparisons. */
  captureCursor: Schema.optional(PositiveInt),
  path: CodeRelativePath,
  side: Schema.Literals(["original", "modified"]),
  line: PositiveInt,
});
const ObserveTurnReview = Schema.Struct({
  kind: Schema.Literal("observe-turn-review"),
  ...OperationScope,
  turnOperationId: CodeOperationId,
  /** False reads durable metadata only. True explicitly requests a bounded fresh capture of this live turn. */
  refresh: Schema.Boolean,
});
const ListReviewFindings = Schema.Struct({
  kind: Schema.Literal("list-review-findings"),
  ...OperationScope,
});
const PrepareReviewCorrection = Schema.Struct({
  kind: Schema.Literal("prepare-review-correction"),
  ...OperationScope,
  findings: Schema.Array(
    Schema.Struct({
      findingId: CodeReviewFindingId,
      expectedVersion: AggregateVersion,
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_CODE_REVIEW_CORRECTION_FINDINGS)),
});
/**
 * Pull request whose diff a set of line notes came from. The host resolves
 * the observed pull request's author against the signed-in `gh` viewer login
 * before starting the turn; when they differ or either cannot be read, the
 * host marks the thread as having read outside content.
 */
export const CodePullRequestLineNotesSource = Schema.Struct({
  repositoryOwner: GithubRepositoryOwner,
  repositoryName: GithubRepositoryName,
  number: PositiveInt,
});
export type CodePullRequestLineNotesSource = typeof CodePullRequestLineNotesSource.Type;

const StartProviderTurn = Schema.Struct({
  /** First message confirmed during a personal move. The operation id identifies the move. */
  expectedFirstTurn: Schema.optional(Schema.Struct({ threadVersion: PositiveInt })),
  kind: Schema.Literal("start-provider-turn"),
  /** Explicit consent to a fresh native session with a bounded conversation handoff. */
  toolCatalogHandoff: Schema.optional(Schema.Boolean),
  /** Start a fresh provider session on this thread without resuming or handing off prior context. */
  freshContext: Schema.optional(Schema.Boolean),
  contextInputPolicy: Schema.optional(ConversationInputPolicy),
  ...OperationScope,
  sessionId: ProviderSessionId,
  prompt: CodeEvidenceReference,
  /**
   * The person typed (pasted, or dictated) this message into a composer. Only
   * a composer sets it; a button, template, routine, side task, delivery, or
   * outside agent does not. The host honours it on the person's own routes
   * alone and ignores it everywhere else.
   */
  typedByPerson: Schema.optional(Schema.Literal(true)),
  extensionSelections: Schema.optional(
    Schema.Array(ExtensionSelection).check(Schema.isMaxLength(32)),
  ),
  computerUseSelection: Schema.optional(ExtensionSelection),
  /**
   * Where the selected Computer tool acts when not on this Mac: one of the
   * thread's own desktop leases. Valid only beside `computerUseSelection`.
   */
  computerUseDestination: Schema.optional(ComputerUseDestinationSelection),
  /**
   * `#thread` mentions this turn points at. Ids only: the host
   * re-derives the sender's Open authority over each thread and reads its
   * bounded transcript at turn time, so a mention contributes read-only
   * context to this turn alone and never enters the prompt evidence the
   * journal records as the user's message. A transcript the browser resolved
   * is never trusted, and never sent.
   */
  /**
   * Images already staged for this thread. Ids only: the host reads the bytes
   * it staged itself, so a renderer cannot send the provider an image the host
   * never accepted, and the journal records the attachment by name and digest
   * rather than by content.
   */
  attachmentIds: Schema.optional(
    Schema.Array(CheckoutAttachmentId).check(Schema.isMaxLength(MAX_CHECKOUT_TURN_ATTACHMENTS)),
  ),
  sideChatReturns: Schema.optional(SideChatDraftReturnReferences),
  reviewFindingReferences: Schema.optional(CodeReviewFindingReferences),
  pullRequestLineNotesSource: Schema.optional(CodePullRequestLineNotesSource),
  threadMentionIds: Schema.optional(ThreadMentionIds),
  /**
   * `@file` mentions this turn points at. Relative paths only: the host
   * classifies each path against the thread's bound checkout and reads the
   * file itself, so a renderer cannot include bytes from outside the root.
   * A path that escapes is refused before any read.
   */
  fileMentionPaths: Schema.optional(
    Schema.Array(FileMentionPathInput).check(Schema.isMaxLength(MAX_FILE_MENTIONS_PER_TURN)),
  ),
  /** Opaque artifact/element references; the message's own text names the artifact and the part. */
  canvasSelections: Schema.optional(
    Schema.Array(CanvasContextSelection).check(
      Schema.isMaxLength(MAX_FOLDERLESS_TURN_CANVAS_SELECTIONS),
    ),
  ),
  /**
   * The posture this turn asks to run under. The host clamps it to the
   * thread's grant: a turn may only narrow, never widen. Absent means the
   * thread's own posture.
   */
  executionPolicy: Schema.optional(ProviderExecutionPolicy),
  /**
   * Set only by the host's own delivery of owed reports — a finished
   * subagent run's result or a side task's report: the turn carries them
   * into this thread and the mark is verified against the journaled records
   * before the turn is admitted, so a caller cannot claim a delivery the
   * journal does not record.
   */
  delivery: Schema.optional(ThreadDeliveryMark),
});
/** The longest secret answer the host passes on; the same bound on every surface. */
export const MAX_CODE_SECRET_ANSWER_LENGTH = MAX_SECRET_ANSWER_LENGTH;
const AnswerProviderInput = Schema.Struct({
  kind: Schema.Literal("answer-provider-input"),
  ...OperationScope,
  requestId: ProviderRequestId,
  /** The answer, put as evidence first. Every question but a secret one. */
  response: Schema.optional(CodeEvidenceReference),
  /**
   * A secret question's answer (see `input-requested`'s `secret`), carried in
   * the command itself so it reaches the provider in memory and never the
   * evidence store. Exactly one of this and `response` is given; the host
   * checks that, the bound and the question, so a decode failure never prints
   * the value.
   */
  secretAnswer: Schema.optional(Schema.String),
});
const AnswerProviderApproval = Schema.Struct({
  kind: Schema.Literal("answer-provider-approval"),
  ...OperationScope,
  approvalId: CodeApprovalId,
  decision: Schema.Literals(["approved", "denied"]),
  /**
   * With `approved`, on an ask whose `approval-requested` offers
   * `canRememberForProject`: the person chose "Remember for this Project".
   * The host honors it only from a person, and only while the ask still
   * offers it; otherwise the answer allows this one ask.
   */
  rememberForProject: Schema.optional(Schema.Literal(true)),
  /**
   * With `denied`, on an ask whose `approval-requested` offers `answers.reason`:
   * why the person declined. The host hands it to the runtime with the denial
   * where the runtime takes one, and journals it as the answerer's message on
   * the asking turn; the result's `declineReason` says whether it did.
   */
  reason: Schema.optional(ApprovalDeclineReason),
  /**
   * With `approved`, on an ask whose `approval-requested` offers
   * `answers.session`: the person chose Allow for this session. The host keeps
   * it only while the thread still keeps answers for its session; otherwise
   * the answer allows this one call.
   */
  keepForSession: Schema.optional(Schema.Literal(true)),
}).check(
  Schema.makeFilter((answer) => answer.reason === undefined || answer.decision === "denied", {
    jsonSchema: {},
  }),
  Schema.makeFilter(
    (answer) => answer.keepForSession === undefined || answer.decision === "approved",
    { jsonSchema: {} },
  ),
);
const ForceStopProviderTurn = Schema.Struct({
  kind: Schema.Literal("force-stop-provider-turn"),
  ...OperationScope,
  turnOperationId: CodeOperationId,
});
const CancelProviderTurn = Schema.Struct({
  kind: Schema.Literal("cancel-provider-turn"),
  ...OperationScope,
  /**
   * The turn this Stop was pressed for. A Stop that names a turn no longer
   * current is refused, so one that arrives late cannot stop the turn that
   * replaced it (a queued message the host sent on, or a continuation).
   * Optional so a client built before it existed still stops the live turn.
   */
  turnOperationId: Schema.optional(CodeOperationId),
});
export const CODE_OPERATION_COMMAND_KINDS = [
  "start-terminal",
  "attach-terminal",
  "write-terminal",
  "resize-terminal",
  "stop-terminal",
  "run-repository-test",
  "cancel-repository-test",
  "run-scaffold",
  "observe-git",
  "review-run",
  "merge-run",
  "prepare-git-hunks",
  "stage-git-hunks",
  "unstage-git-hunks",
  "reverse-git-hunks",
  "stage-git",
  "commit-git",
  "switch-git-branch",
  "create-git-branch",
  "pull-git",
  "push-git",
  "create-pull-request",
  "update-pull-request",
  "comment-pull-request",
  "merge-pull-request",
  "observe-pull-request",
  "create-review-finding",
  "update-review-finding",
  "prepare-review-target",
  "observe-turn-review",
  "list-review-findings",
  "prepare-review-correction",
  "start-provider-turn",
  "answer-provider-input",
  "answer-provider-approval",
  "cancel-provider-turn",
  "force-stop-provider-turn",
] as const;

export const CodeOperationCommand = Schema.Union([
  PrepareReviewTarget,
  ObserveTurnReview,
  ListReviewFindings,
  PrepareReviewCorrection,
  ReviewRun,
  MergeRun,
  StartTerminal,
  AttachTerminal,
  WriteTerminal,
  ResizeTerminal,
  StopTerminal,
  RevokeTerminalBrowserGrant,
  ResolveUnconfirmedStep,
  RunRepositoryTest,
  CancelRepositoryTest,
  RunScaffold,
  ObserveGit,
  PrepareGitHunks,
  StageGitHunks,
  UnstageGitHunks,
  ReverseGitHunks,
  StageGit,
  DiscardGitChanges,
  CommitGit,
  SwitchGitBranch,
  CreateGitBranch,
  PullGit,
  PushGit,
  UnstageGit,
  DraftGitText,
  RestoreGitCheckpoint,
  PreviewCodeRewind,
  RewindCheckoutThread,
  CreatePullRequest,
  UpdatePullRequest,
  CommentPullRequest,
  MergePullRequest,
  ObservePullRequest,
  CreateReviewFinding,
  UpdateReviewFinding,
  StartProviderTurn,
  AnswerProviderInput,
  AnswerProviderApproval,
  CancelProviderTurn,
  ForceStopProviderTurn,
]);
export type CodeOperationCommand = typeof CodeOperationCommand.Type;

const GitRemoteUrl = Schema.String.check(
  Schema.isMaxLength(2_048),
  Schema.makeFilter((value) => {
    try {
      const url = new URL(value);
      return (
        (url.protocol === "https:" || url.protocol === "ssh:") &&
        url.password === "" &&
        url.search === "" &&
        url.hash === "" &&
        (url.protocol !== "https:" || url.username === "")
      );
    } catch {
      return false;
    }
  }),
);
const GitRemoteEndpoint = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("network"), url: GitRemoteUrl }),
  Schema.Struct({ kind: Schema.Literal("local") }),
]);
const GitObservation = Schema.Struct({
  reviewScope: Schema.optional(Schema.Struct({ threadId: ThreadId, checkoutId: CodeCheckoutId })),
  kind: Schema.Literal("git-observed"),
  operationId: CodeOperationId,
  gitOperationId: CodeGitOperationId,
  head: CodeOperationCheckoutHead,
  stateToken: GitStateToken,
  status: Schema.Array(GitStatusEntry).check(
    Schema.makeFilter((entries) => entries.length <= MAX_CODE_OPERATION_PATHS),
  ),
  changedPaths: uniqueArray(CodeRelativePath, MAX_CODE_OPERATION_PATHS),
  insertions: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  deletions: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  diff: CodeEvidenceReference,
  remotes: Schema.Array(
    Schema.Struct({
      name: GitRemoteName,
      fetch: GitRemoteEndpoint,
      push: GitRemoteEndpoint,
    }),
  ).check(Schema.makeFilter((remotes) => remotes.length <= 64)),
  upstream: Schema.NullOr(Schema.Struct({ remote: GitRemoteName, mergeRef: GitBranchRef })),
  worktrees: Schema.Array(
    Schema.Struct({
      checkoutId: CodeCheckoutId,
      head: CodeOperationCheckoutHead,
      state: Schema.Literals(["active", "locked", "prunable", "unavailable"]),
    }),
  ).check(Schema.makeFilter((worktrees) => worktrees.length <= 1_000)),
});
const GitHunksResult = Schema.Struct({
  kind: Schema.Literal("git-hunks"),
  operationId: CodeOperationId,
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  gitOperationId: CodeGitOperationId,
  scope: CodeGitHunkScope,
  stateToken: GitStateToken,
  digest: CodeDigest,
  /** Opaque host root/binding witness; never a renderer path or inode. */
  rootDigest: CodeDigest,
  diff: CodeEvidenceReference,
  hunks: Schema.Array(CodeGitHunk).check(Schema.isMaxLength(MAX_CODE_GIT_HUNKS)),
  unavailable: Schema.Array(CodeGitHunkUnavailable).check(
    Schema.isMaxLength(MAX_CODE_OPERATION_PATHS),
  ),
});
const TerminalStateFields = {
  operationId: CodeOperationId,
  terminalId: CodeTerminalId,
  transcript: Schema.optional(CodeEvidenceReference),
  /**
   * Present when the command asked for, or switched off, the terminal's Browser
   * grant, and on an attach to a running terminal that holds a live one.
   */
  browserGrant: Schema.optional(TerminalBrowserGrantOutcome),
  /**
   * The extra folder the shell started in, when a restart picked one; absent
   * for a shell in the thread's working directory. A relative path the shell
   * prints is relative to it, so a window that attaches later learns it here.
   */
  startedIn: Schema.optional(Schema.String.check(Schema.isMaxLength(4_096))),
} as const;
const TerminalStateResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("terminal-state"),
    ...TerminalStateFields,
    state: Schema.Literal("running"),
  }),
  Schema.Struct({
    kind: Schema.Literal("terminal-state"),
    ...TerminalStateFields,
    state: Schema.Literal("exited"),
    exitCode: Schema.NullOr(Schema.Int),
  }),
  Schema.Struct({
    kind: Schema.Literal("terminal-state"),
    ...TerminalStateFields,
    state: Schema.Literals(["interrupted", "unavailable", "failed"]),
  }),
]);
/**
 * What a test run waits for before the host may start it: other apps keep the
 * computer busy, its memory is short, new work is paused, or the commands
 * already running fill the places there are.
 */
export const CodeRepositoryTestWait = Schema.Literals([
  "computer-busy",
  "low-memory",
  "paused",
  "other-commands",
]);
export type CodeRepositoryTestWait = typeof CodeRepositoryTestWait.Type;
const RepositoryTestStateFields = {
  operationId: CodeOperationId,
  testRunId: CodeTestRunId,
  evidence: Schema.optional(CodeEvidenceReference),
  concerns: Schema.Array(CodeRepositoryTestConcern).check(
    Schema.makeFilter((concerns) => new Set(concerns).size === concerns.length),
  ),
  /** Set when the run ended before its command started: what it was still waiting for. */
  neverStarted: Schema.optional(CodeRepositoryTestWait),
} as const;
const RepositoryTestResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("repository-test-state"),
    ...RepositoryTestStateFields,
    state: Schema.Literal("completed"),
    verdict: Schema.Literals(["passed", "failed", "cancelled", "inconclusive", "unavailable"]),
  }),
  Schema.Struct({
    kind: Schema.Literal("repository-test-state"),
    ...RepositoryTestStateFields,
    state: Schema.Literals(["running", "interrupted", "unavailable", "failed"]),
  }),
]);
/**
 * The newest repository test result the host still holds for a thread's
 * checkout, read when the Tests surface mounts.
 *
 * The result is the same `repository-test-state` an in-flight run resolves to;
 * the host replays it from the operation journal rather than keeping a second
 * history beside it. `result` is absent when the thread has run no test, and
 * the renderer shows "Not run" rather than inventing a remembered one.
 *
 * `active` is the run the host is working on now, which no journal holds yet;
 * `waitingFor` is set while its command has not started.
 */
export const CodeRepositoryTestStatus = Schema.Struct({
  kind: Schema.Literal("code-repository-test-status"),
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  result: Schema.optional(RepositoryTestResult),
  active: Schema.optional(
    Schema.Struct({
      testRunId: CodeTestRunId,
      definitionId: CodeRepositoryTestDefinition.fields.id,
      waitingFor: Schema.optional(CodeRepositoryTestWait),
    }),
  ),
});
export type CodeRepositoryTestStatus = typeof CodeRepositoryTestStatus.Type;
const ScaffoldResult = Schema.Struct({
  kind: Schema.Literal("scaffold-run"),
  operationId: CodeOperationId,
  run: ScaffoldRun,
});
const GitMutationResult = Schema.Struct({
  kind: Schema.Literal("git-mutation-state"),
  operationId: CodeOperationId,
  gitOperationId: CodeGitOperationId,
  mutation: Schema.Literals([
    "stage-hunks",
    "unstage-hunks",
    "reverse-hunks",
    "stage",
    "unstage",
    "discard",
    "commit",
    "switch-branch",
    "create-branch",
    "pull",
    "push",
    "revert",
    "restore-checkpoint",
    "merge-run",
  ]),
  state: Schema.Literals(["completed", "rejected", "failed"]),
  /**
   * Why a refused mutation was refused, so the pane can say what to do next
   * rather than pointing at the checkout. `identity-missing` names the one
   * refusal whose remedy is not a refresh.
   */
  reason: Schema.optional(
    Schema.Literals([
      "index-locked",
      "invalid-paths",
      "invalid-message",
      "invalid-commit",
      "empty-staged-summary",
      "invalid-remote",
      "invalid-refspec",
      "unconfirmed-target",
      "ignored-path-collision",
      "identity-missing",
      "stale-state",
      "unlisted-path",
      "untracked-path",
      "invalid-hunks",
      "hunk-offset",
      "read-only",
      "invalid-branch",
      "branch-in-use",
      "branch-exists",
      "dirty-checkout",
      "unsupported-git",
      "no-remote-branch",
      "not-fast-forward",
    ]),
  ),
  /**
   * Git's own words for a failed mutation, so a missing identity or an unusable
   * index is reported as itself rather than as something to refresh. Absent
   * when the command produced no usable stderr.
   */
  detail: Schema.optional(Schema.String.check(Schema.isMaxLength(2_048))),
  /**
   * Set on a failed push whose outcome Git never reported: the connection
   * broke or the command ran out of time after the push started, so the
   * commits may have reached the remote. A rejection Git did report (a
   * non-fast-forward, a stale lease, refused credentials) never carries it.
   */
  unconfirmed: Schema.optional(Schema.Literal(true)),
  headOid: Schema.optional(GitObjectId),
  /**
   * The branch the checkout reports after the mutation, read back rather
   * than echoed from the request. Present on a completed branch switch and on
   * a branch the host made.
   */
  headBranch: Schema.optional(GitBranchName),
  /**
   * The state this mutation replaced, recorded before it ran. Present on a
   * completed restore, which is what makes undoing one possible, and on a
   * failed one, which may have moved files before it stopped.
   */
  undo: Schema.optional(CodeCheckpoint),
  /** Identifies an interrupted rewind's own journaled restore on retry. */
  rewind: Schema.optional(CodeDigest),
  /**
   * The checkout a restore ran on, so its way back is offered and accepted
   * only there. Absent on every other mutation, and on restores journaled
   * before the host recorded it.
   */
  checkoutId: Schema.optional(CodeCheckoutId),
});
const PullRequestUrl = Schema.String.check(
  Schema.isMaxLength(2_048),
  Schema.makeFilter((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && url.username === "" && url.password === "";
    } catch {
      return false;
    }
  }),
);
const PullRequestResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("pull-request-state"),
    operationId: CodeOperationId,
    state: Schema.Literals(["created", "existing", "merged"]),
    /** Only on creation. Older operation journals have no record of who opened it. */
    openedBy: Schema.optional(Schema.Literals(["person", "agent"])),
    number: PositiveInt,
    url: PullRequestUrl,
    headRepository: boundedNonEmptyText(512),
    headBranch: GitBranchName,
    baseRepository: boundedNonEmptyText(512),
    baseBranch: GitBranchName,
    /** Whether GitHub holds it as a draft, when the host knows. */
    draft: Schema.optional(Schema.Boolean),
    /** GitHub GraphQL node ID of the pull request, when available. */
    pullRequestNodeId: Schema.optional(GithubPullRequestNodeId),
    /** GitHub GraphQL node ID of the base repository, when available. */
    baseRepositoryNodeId: Schema.optional(GithubRepositoryNodeId),
    /**
     * Set when the host created or found a GitLab merge request; absent means
     * a GitHub pull request. Readers that take a frame for a GitHub pull
     * request skip one that carries it. Spelled here rather than imported
     * because the pull-request contracts import this module.
     */
    forge: Schema.optional(Schema.Literal("gitlab")),
  }).check(
    Schema.makeFilter((result) => result.forge === undefined || result.state !== "merged"),
    Schema.makeFilter((result) => result.openedBy === undefined || result.state === "created"),
  ),
  Schema.Struct({
    kind: Schema.Literal("pull-request-state"),
    operationId: CodeOperationId,
    state: Schema.Literals(["unavailable", "failed"]),
    failureCode: Schema.optional(
      Schema.Literals([
        "conflict",
        "checks",
        "auth",
        "not-found",
        "sha-mismatch",
        "dirty",
        "not-mergeable",
        "no-remote",
        "invalid-base",
        "invalid",
        "label-not-found",
        "not-open",
        "not-closed",
        "already-merged",
        "checks-not-passing",
        "checks-unknown",
      ]),
    ),
  }),
]);
export const MAX_CODE_PULL_REQUEST_REVIEW_ITEMS = 500;

/**
 * The seven read-only sections of the linked-PR review window. When GitHub could
 * not refresh a section its identifier appears in `staleSections` for display.
 */
export const CodePullRequestReviewSection = Schema.Literals([
  "description",
  "commits",
  "files",
  "diff",
  "checks",
  "reviews",
  "comments",
]);
export type CodePullRequestReviewSection = typeof CodePullRequestReviewSection.Type;

export const CodePullRequestReviewCommit = Schema.Struct({
  oid: boundedNonEmptyText(64),
  messageHeadline: boundedText(1_024),
  author: boundedText(255),
});
export type CodePullRequestReviewCommit = typeof CodePullRequestReviewCommit.Type;

export const CodePullRequestReviewChangedFile = Schema.Struct({
  path: boundedNonEmptyText(4_096),
  additions: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  deletions: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type CodePullRequestReviewChangedFile = typeof CodePullRequestReviewChangedFile.Type;

export const CodePullRequestReviewCheck = PullRequestCheckItem;
export type CodePullRequestReviewCheck = typeof CodePullRequestReviewCheck.Type;

export const CodePullRequestReactionContent = Schema.Literals([
  "THUMBS_UP",
  "THUMBS_DOWN",
  "LAUGH",
  "HOORAY",
  "CONFUSED",
  "HEART",
  "ROCKET",
  "EYES",
]);
export type CodePullRequestReactionContent = typeof CodePullRequestReactionContent.Type;

export const CodePullRequestReactionGroup = Schema.Struct({
  content: CodePullRequestReactionContent,
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  viewerHasReacted: Schema.Boolean,
});
export type CodePullRequestReactionGroup = typeof CodePullRequestReactionGroup.Type;

const PullRequestGraphqlNodeId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_=-]{1,128}$/));

export const CodePullRequestReviewOpinion = Schema.Struct({
  id: Schema.optional(PullRequestGraphqlNodeId),
  author: boundedText(255),
  state: Schema.Literals([
    "approved",
    "changes-requested",
    "commented",
    "dismissed",
    "pending",
    "unknown",
  ]),
  body: boundedText(8_192),
  reactions: Schema.optional(
    Schema.Array(CodePullRequestReactionGroup).check(Schema.isMaxLength(8)),
  ),
});
export type CodePullRequestReviewOpinion = typeof CodePullRequestReviewOpinion.Type;

export const CodePullRequestReviewComment = Schema.Struct({
  id: Schema.optional(PullRequestGraphqlNodeId),
  author: boundedText(255),
  body: boundedText(16_384),
  reactions: Schema.optional(
    Schema.Array(CodePullRequestReactionGroup).check(Schema.isMaxLength(8)),
  ),
});
export type CodePullRequestReviewComment = typeof CodePullRequestReviewComment.Type;

const boundedReviewArray = <S extends Schema.Top>(schema: S) =>
  Schema.Array(schema).check(
    Schema.makeFilter((values) => values.length <= MAX_CODE_PULL_REQUEST_REVIEW_ITEMS),
  );

/**
 * The observation of the pull request linked to the thread's delivery branch.
 * `observed` carries every read-only review section; `none` means no matching PR
 * was found; `unavailable` means GitHub could not be observed at all. The
 * observation never mutates GitHub: commenting, approving, requesting changes,
 * closing, and reopening remain on GitHub in v1. `ambiguous` is true
 * whenever the observation is stale or otherwise cannot be presented as a
 * settled result, so the window shows `Waiting` rather than `Done`.
 */
const PullRequestReviewResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("pull-request-review"),
    operationId: CodeOperationId,
    state: Schema.Literal("observed"),
    freshness: Schema.Literals(["fresh", "stale"]),
    ambiguous: Schema.Boolean,
    staleSections: uniqueArray(CodePullRequestReviewSection, 7),
    number: PositiveInt,
    url: PullRequestUrl,
    title: boundedText(1_024),
    pullRequestState: Schema.Literals(["open", "merged", "closed", "draft"]),
    baseRepository: boundedNonEmptyText(512),
    baseBranch: boundedNonEmptyText(255),
    headRepository: boundedText(512),
    headBranch: boundedNonEmptyText(255),
    /** Authoritative pull request head commit SHA reported by the forge, when available. */
    headSha: Schema.optional(boundedNonEmptyText(64)),
    author: boundedText(255),
    matchesDeliveryBranch: Schema.Boolean,
    description: CodeEvidenceReference,
    diff: CodeEvidenceReference,
    commits: boundedReviewArray(CodePullRequestReviewCommit),
    files: boundedReviewArray(CodePullRequestReviewChangedFile),
    checks: boundedReviewArray(CodePullRequestReviewCheck),
    reviews: boundedReviewArray(CodePullRequestReviewOpinion),
    comments: boundedReviewArray(CodePullRequestReviewComment),
    /** GitHub GraphQL node ID of the pull request, when available. */
    pullRequestNodeId: Schema.optional(GithubPullRequestNodeId),
    /** GitHub GraphQL node ID of the base repository, when available. */
    baseRepositoryNodeId: Schema.optional(GithubRepositoryNodeId),
  }),
  Schema.Struct({
    kind: Schema.Literal("pull-request-review"),
    operationId: CodeOperationId,
    state: Schema.Literals(["none", "unavailable"]),
    freshness: Schema.Literals(["fresh", "stale"]),
    /**
     * The checkout has no GitHub fetch or push remote, so review cannot be
     * observed or opened from this checkout.
     */
    failureCode: Schema.optional(Schema.Literal("no-remote")),
  }),
]);
export const CodeReviewFindingAssessment = Schema.Struct({
  finding: CodeReviewFinding,
  anchorState: Schema.Literals(["current", "outdated", "unavailable", "legacy"]),
  explanation: boundedNonEmptyText(512),
});
export type CodeReviewFindingAssessment = typeof CodeReviewFindingAssessment.Type;
export const CodeReviewCorrectionPrepared = Schema.Struct({
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  text: boundedNonEmptyText(64_000),
  references: CodeReviewFindingReferences,
  omissions: Schema.Array(boundedNonEmptyText(512)).check(Schema.isMaxLength(16)),
});
export type CodeReviewCorrectionPrepared = typeof CodeReviewCorrectionPrepared.Type;
const ReviewTargetResult = Schema.Struct({
  kind: Schema.Literal("review-target-state"),
  operationId: CodeOperationId,
  target: CodeReviewTarget,
  anchorState: Schema.Literals(["current", "outdated", "unavailable"]),
  explanation: boundedNonEmptyText(512),
});
const TurnReviewPreviewResult = Schema.Struct({
  kind: Schema.Literal("turn-review-preview"),
  operationId: CodeOperationId,
  turnOperationId: CodeOperationId,
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  preview: CheckoutTurnReviewPreview,
});
const ReviewFindingsResult = Schema.Struct({
  kind: Schema.Literal("review-findings-state"),
  operationId: CodeOperationId,
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  findings: Schema.Array(CodeReviewFindingAssessment).check(Schema.isMaxLength(256)),
  truncated: Schema.Boolean,
});
const ReviewCorrectionResult = Schema.Struct({
  kind: Schema.Literal("review-correction-prepared"),
  operationId: CodeOperationId,
  prepared: CodeReviewCorrectionPrepared,
});
const ReviewFindingResult = Schema.Struct({
  kind: Schema.Literal("review-finding-state"),
  operationId: CodeOperationId,
  finding: CodeReviewFinding,
  lessonRefusal: Schema.optional(boundedNonEmptyText(2_000)),
});
const ProviderTurnResult = Schema.Struct({
  kind: Schema.Literal("provider-turn-state"),
  operationId: CodeOperationId,
  state: Schema.Literals(["running", "waiting", "completed", "interrupted", "failed"]),
  evidence: Schema.optional(CodeEvidenceReference),
  /** The journaled delivery actually covered, including a prior turn found on replay. */
  delivery: Schema.optional(ThreadDeliveryMark),
  /**
   * Why a turn was refused or failed, when the host can name it. A start that
   * is refused before the provider is reached carries the host's own sentence
   * here; without it the client can only say the turn could not be started.
   */
  failure: Schema.optional(CodeOperationFailure),
  /** The host proved that preparation ended before this attempt could launch. */
  admission: Schema.optional(Schema.Literal("refused")),
  /**
   * On a denial that carried a reason: whether the runtime took it with the
   * denial. Absent when no reason was passed on.
   */
  declineReason: Schema.optional(ApprovalDeclineReasonOutcome),
})

  .check(
    Schema.makeFilter(
      (result) =>
        result.admission === undefined ||
        (result.state === "failed" && result.failure !== undefined),
    ),
  );
const OperationAccepted = Schema.Struct({
  kind: Schema.Literal("operation-accepted"),
  operationId: CodeOperationId,
});
const OperationFailed = Schema.Struct({
  kind: Schema.Literal("operation-failed"),
  operationId: CodeOperationId,
  failure: CodeOperationFailure,
  /** A durable pre-launch refusal permits a new, explicitly authorized attempt. */
  admission: Schema.optional(Schema.Literal("refused")),
});

/**
 * Delivery text a provider drafted from the checkout's own change. Plain
 * suggestion: the user reads it, edits it, and decides whether to use it, so
 * nothing here has been committed, pushed, or opened.
 */
const GitDraftResult = Schema.Struct({
  kind: Schema.Literal("git-draft-state"),
  operationId: CodeOperationId,
  purpose: Schema.Literals(["commit-message", "pull-request"]),
  state: Schema.Literals(["completed", "unavailable", "failed"]),
  /** The one-line subject. Absent unless the draft completed. */
  title: Schema.optional(boundedNonEmptyText(512)),
  /** The longer body, when the provider wrote one. */
  body: Schema.optional(boundedNonEmptyText(MAX_CODE_OPERATION_TEXT_BYTES)),
});

const RunReviewResult = Schema.Struct({
  reviewScope: Schema.optional(Schema.Struct({ threadId: ThreadId, checkoutId: CodeCheckoutId })),
  kind: Schema.Literal("run-reviewed"),
  operationId: CodeOperationId,
  gitOperationId: CodeGitOperationId,
  outcome: CodeRunOutcome,
});

/**
 * Why a rewind's files cannot be put back: a thread on a registered server
 * takes no checkpoints, a Plan thread writes nothing, a turn wrote files the
 * host never recorded, or the checkout could not be read.
 */
export const CodeRewindFilesUnavailableReason = Schema.Literals([
  "server-project",
  "plan",
  "unrecorded",
  "unreadable",
]);
export type CodeRewindFilesUnavailableReason = typeof CodeRewindFilesUnavailableReason.Type;
/**
 * A finer reason beside `reason`: `other-checkout` says the point was recorded
 * in another checkout than the one the thread is on now, sent with the reason
 * `unreadable`. It is a field of its own rather than a reason because a phone
 * built before it decodes only the reasons it knows and would refuse the whole
 * preview, so it could not rewind at all; a host answer drops a field it does
 * not know, so that phone still decodes the preview, shows its own sentence
 * for `unreadable`, and rewinds the conversation only.
 */
export const CodeRewindFilesUnavailableDetail = Schema.Literals(["other-checkout", "worktree-set"]);
export type CodeRewindFilesUnavailableDetail = typeof CodeRewindFilesUnavailableDetail.Type;
/**
 * What a rewind would change. `rollback` says how the conversation continues
 * after it: `native` when the provider can cut its own session back to the
 * last kept turn, `handoff` when the next turn starts a fresh session with a
 * disclosed text handoff of the kept turns.
 */
const RewindPreviewResult = Schema.Struct({
  kind: Schema.Literal("rewind-preview"),
  operationId: CodeOperationId,
  fromOperationId: CodeOperationId,
  removedTurns: PositiveInt,
  files: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("changes"),
      changes: CheckoutTurnChangedFiles,
      /** Absent on older previews. File commands name the preview, never their own paths. */
      selection: Schema.optional(
        Schema.Struct({ threadPaths: RewindPaths, stateToken: GitStateToken }),
      ),
    }),
    Schema.Struct({ kind: Schema.Literal("unchanged") }),
    Schema.Struct({
      kind: Schema.Literal("unavailable"),
      reason: CodeRewindFilesUnavailableReason,
      detail: Schema.optional(CodeRewindFilesUnavailableDetail),
    }),
  ]),
  rollback: Schema.Literals(["native", "handoff"]),
});
/**
 * A rewind that ran. When it took back the conversation, this result is what
 * removes `fromOperationId` and every later turn from the thread; the person's
 * message from that turn comes back as `prompt` for the composer.
 */
const ThreadRewoundResult = Schema.Struct({
  kind: Schema.Literal("thread-rewound"),
  operationId: CodeOperationId,
  fromOperationId: CodeOperationId,
  scope: CodeRewindScope,
  /** Turns removed from the conversation; 0 when only files were rewound. */
  removedTurns: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  files: Schema.Literals(["restored", "unchanged", "not-requested"]),
  /** The way back from the file restore, as Undo restore offers it. */
  undo: Schema.optional(CodeCheckpoint),
  prompt: Schema.optional(CodeEvidenceReference),
});

export const CodeOperationResult = Schema.Union([
  ReviewTargetResult,
  TurnReviewPreviewResult,
  ReviewFindingsResult,
  ReviewCorrectionResult,
  RunReviewResult,
  OperationAccepted,
  TerminalStateResult,
  RepositoryTestResult,
  ScaffoldResult,
  GitObservation,
  GitHunksResult,
  GitMutationResult,
  GitDraftResult,
  PullRequestResult,
  PullRequestReviewResult,
  ReviewFindingResult,
  ProviderTurnResult,
  RewindPreviewResult,
  ThreadRewoundResult,
  OperationFailed,
]);
export type CodeOperationResult = typeof CodeOperationResult.Type;

export type CodePullRequestReview = Extract<
  CodeOperationResult,
  { readonly kind: "pull-request-review" }
>;
export type CodePullRequestReviewObserved = Extract<
  CodePullRequestReview,
  { readonly state: "observed" }
>;

/**
 * The bounds a Code approval or question is journaled under. Exported so a
 * read that shows a pending request outside its operation stream carries the
 * text under exactly these bounds, never looser ones.
 */
export const CodeApprovalSummaryText = boundedNonEmptyText(MAX_CODE_OPERATION_SUMMARY_BYTES);
export const MAX_CODE_QUESTION_PROMPT_BYTES = 8 * 1024;
export const CodeQuestionPromptText = boundedNonEmptyText(MAX_CODE_QUESTION_PROMPT_BYTES);
export const CodeQuestionOptionText = boundedNonEmptyText(1_024);
export const MAX_CODE_QUESTION_OPTIONS = 32;

/** A provider runtime's own id for a session it keeps; see {@link ProviderNativeSessionId}. */
export const CodeNativeSessionId = ProviderNativeSessionId;
export type CodeNativeSessionId = typeof CodeNativeSessionId.Type;
export const decodeCodeNativeSessionId = Schema.decodeUnknownSync(
  CodeNativeSessionId,
  STRICT_DECODE_OPTIONS,
);

/** The omissions a Code handoff counts; Chat and Work journal the same shape. */
export const CodeContextHandoffOmissions = ContextHandoffOmissions;
export type CodeContextHandoffOmissions = typeof CodeContextHandoffOmissions.Type;

const handoffMessages = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: MAX_AGENT_RUN_ADMITTED_CONTEXT_BLOCKS - 1 }),
);

/**
 * The disclosed summary of a provider-switch handoff, as the conversation page
 * shows it beside the turn that carried it. The handed-over text itself stays
 * in the content store the event names.
 */
export const ProviderSwitchHandoff = Schema.Struct({
  inputReceipt: Schema.optional(ConversationInputReceipt),
  /**
   * `rewind`: the thread was rewound in place and its provider cannot cut its
   * own session back, so the next turn started a fresh session with the kept
   * turns as text. The previous fields then name the session it left behind.
   */
  reason: Schema.Literals(["provider-switch", "rewind"]),
  previousProviderInstanceId: ProviderInstanceId,
  previousModelId: ProviderModelId,
  /** Conversation messages the handoff carried, not counting its summary. */
  messages: handoffMessages,
  omissions: CodeContextHandoffOmissions,
  /** Whether the thread had taken in outside content when the handoff was read. */
  externalContentIngested: Schema.Boolean,
  /**
   * Present when the thread is a fork: the handoff also carried the source's
   * conversation through the fork point, ahead of the thread's own turns.
   * `messages` and `omissions` above cover both; these say how much of the
   * carried text came from the source.
   */
  inherited: Schema.optional(
    Schema.Struct({
      forkedFrom: CheckoutForkOrigin,
      /** Carried messages that came from the source; may be 0 after the budget. */
      messages: Schema.Int.check(
        Schema.isBetween({ minimum: 0, maximum: MAX_AGENT_RUN_ADMITTED_CONTEXT_BLOCKS - 1 }),
      ),
      /** Whether the source thread had taken in outside content when it was read. */
      externalContentIngested: Schema.Boolean,
    }),
  ),
  /**
   * Present when the handoff led with the summary the limit rule wrote with
   * the earlier provider before it compacted the thread.
   */
  handoverSummary: Schema.optional(Schema.Literal(true)),
  /** Present when the change was to another account of the same provider: why its session stayed behind. */
  accountMoveTextCause: Schema.optional(AccountMoveTextHandoffCause),
});

/**
 * A fork's first turn read the source thread's conversation through the fork
 * point as text, because its provider could not take up the source's own
 * session there. Each carried message names the provider and model that wrote
 * it, so the summary does not repeat them.
 */
export const ForkTextHandoff = Schema.Struct({
  inputReceipt: Schema.optional(ConversationInputReceipt),
  reason: Schema.Literal("fork"),
  forkedFrom: CheckoutForkOrigin,
  messages: handoffMessages,
  omissions: CodeContextHandoffOmissions,
  /** Whether the source thread had taken in outside content when it was read. */
  externalContentIngested: Schema.Boolean,
});

/**
 * A fork's first turn resumed a copy of the source's own provider session cut
 * at the fork point, so the provider kept its messages and tool activity
 * rather than reading a text excerpt.
 */
export const ForkNativeSessionHandoff = Schema.Struct({
  reason: Schema.Literal("fork-native-session"),
  forkedFrom: CheckoutForkOrigin,
});

/**
 * The first turn after a rewind resumed a copy of the thread's own provider
 * session cut back at the last kept turn, so the provider kept that turn's
 * messages and tool activity and never sees the removed ones.
 */
export const RewindNativeSessionHandoff = Schema.Struct({
  reason: Schema.Literal("rewind-native-session"),
  previousSessionId: ProviderSessionId,
  throughOperationId: CodeOperationId,
});

/**
 * The first turn after the person moved the thread to another account of the
 * same provider resumed the provider's own session there: its files were
 * copied into the new account's directory, so the provider kept the
 * conversation and its tool activity, and no text was handed over. The
 * previous fields name the account and session it came from.
 */
export const AccountMoveNativeSessionHandoff = Schema.Struct({
  reason: Schema.Literal("account-move-native-session"),
  previousProviderInstanceId: ProviderInstanceId,
  previousModelId: ProviderModelId,
  previousSessionId: ProviderSessionId,
});

/**
 * The most fork merges one turn carries; any later ones wait for the next
 * turn. Each merge is a full bounded handoff (up to 24 blocks of 4,000
 * characters), so a turn never takes an unbounded pile of them at once.
 */
export const MAX_CODE_FORK_MERGE_BACKS_PER_TURN = 2;

/**
 * The disclosed summary of a fork's conversation merged back into the thread
 * it was forked from: the fork's own turns after the fork point, or after its
 * previous merge back, through the named fork turn. Each carried message names
 * the provider and model that wrote it. Only conversation moves this way; the
 * fork's file changes reach the source only through Git review.
 */
export const CodeForkMergeBack = Schema.Struct({
  inputReceipt: Schema.optional(ConversationInputReceipt),
  forkThreadId: ThreadId,
  /** The fork turn the previous merge back ended at; absent for the first one. */
  afterOperationId: Schema.optional(CodeOperationId),
  throughOperationId: CodeOperationId,
  messages: handoffMessages,
  omissions: CodeContextHandoffOmissions,
  /** Whether the fork had taken in outside content when it was read. */
  externalContentIngested: Schema.Boolean,
});
export type CodeForkMergeBack = typeof CodeForkMergeBack.Type;

/** What a turn started its session with that it did not write itself, by cause. */
export const CheckoutConversationTurnHandoff = Schema.Union([
  ProviderSwitchHandoff,
  ForkTextHandoff,
  ForkNativeSessionHandoff,
  RewindNativeSessionHandoff,
  AccountMoveNativeSessionHandoff,
]);
export type CheckoutConversationTurnHandoff = typeof CheckoutConversationTurnHandoff.Type;

export const MAX_CHECKOUT_CONVERSATION_PAGE_SIZE = 100;
export const MAX_CHECKOUT_CONVERSATION_ASSISTANT_PARTS = 256;
/**
 * How much of a turn's work the durable conversation carries back.
 *
 * A single turn can journal thousands of tool events; replaying all of them
 * would make reopening a thread as expensive as running it. The projection
 * keeps the first steps in arrival order and stops, so the transcript is
 * honest about the shape of the turn without pretending to be its journal —
 * the full record stays in the operation event stream.
 */
export const MAX_CHECKOUT_CONVERSATION_TURN_STEPS = 64;

/**
 * One thing a turn did besides writing its message: a tool call, or a stretch
 * of reasoning-channel output. Steps are what the live transcript already
 * shows; recording them on the turn is what lets a reopened thread show the
 * same rows instead of a bare message.
 */
export const CheckoutConversationStep = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("tool"),
    toolCallId: ProviderRequestId,
    toolName: boundedNonEmptyText(255),
    state: Schema.Literals(["started", "running", "completed", "failed"]),
    summary: Schema.optional(boundedNonEmptyText(MAX_CODE_OPERATION_SUMMARY_BYTES)),
    /** What the call was asked to do, kept from its start (see `tool-activity`). */
    argument: Schema.optional(boundedNonEmptyText(MAX_CODE_OPERATION_SUMMARY_BYTES)),
    published: Schema.optional(ThreadPublishedPage),
    outsideContent: Schema.optional(ToolOutsideContentMark),
    routine: Schema.optional(ThreadRoutineReceipt),
    sentMessages: Schema.optional(ThreadSentMessageReceipts),
    canvasPreview: Schema.optional(ThreadCanvasPreviewReceipt),
    connectorApp: Schema.optional(ThreadConnectorAppReceipt),
    /** Present only on a completed step whose bounds were trusted. */
    timing: Schema.optional(ThreadCallTiming),
    replyBytes: Schema.optional(ReplyBytes),
  }),
  Schema.Struct({
    kind: Schema.Literal("reasoning"),
    content: CodeEvidenceReference,
  }) /** An approval Octant Shield answered, shown in the turn beside its tool rows. */,
  Schema.Struct({
    kind: Schema.Literal("review"),
    summary: CodeApprovalSummaryText,
    decision: ReviewDecision,
    replyBytes: Schema.optional(ReplyBytes),
  }),
]);
export type CheckoutConversationStep = typeof CheckoutConversationStep.Type;

export const CheckoutConversationTurnUsage = Schema.Struct({
  inputTokens: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  outputTokens: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** Absent means the provider did not report cache usage. */
  cacheReadInputTokens: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  cacheWriteInputTokens: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),

  /** The provider's own price for the turn. Never one the host derived. */
  costUsd: Schema.optional(
    Schema.Number.check(Schema.isGreaterThanOrEqualTo(0), Schema.isFinite()),
  ),
  /** The window and its fill after this turn, when the provider reported them. */
  contextWindow: Schema.optional(PositiveInt),
  contextTokens: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /**
   * Where the runtime compacts the conversation by itself, in tokens of the
   * window the last request filled. Present only when the runtime said
   * compaction is on and will fire at that point; absent means the runtime
   * said nothing, said it is off, or the host could not read the unit, and
   * no reader may infer a figure from the model's window.
   */
  autoCompactThreshold: Schema.optional(PositiveInt),
  /**
   * What the window held after this report: the runtime's own categories, or
   * the parts Octant counted when it reported none. Absent means neither.
   */
  contextBreakdown: Schema.optional(ProviderContextBreakdown),
});
export type CheckoutConversationTurnUsage = typeof CheckoutConversationTurnUsage.Type;

/**
 * How much of a provider usage window this account has spent, as last
 * reported. Account state rather than turn state, so it belongs to the page.
 */
export const CodeProviderLimit = Schema.Struct({
  window: boundedNonEmptyText(64),
  status: Schema.Literals(["allowed", "warning", "exhausted"]),
  utilization: Schema.optional(Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
  resetsAt: Schema.optional(UtcTimestamp),
});
export type CodeProviderLimit = typeof CodeProviderLimit.Type;

export const CheckoutConversationTurn = Schema.Struct({
  operationId: CodeOperationId,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  sessionId: ProviderSessionId,
  prompt: CodeEvidenceReference,
  checkoutId: Schema.optional(CodeCheckoutId),
  reviewFindingReferences: Schema.optional(CodeReviewFindingReferences),
  /** The threads this turn's message mentioned; absent when it mentioned none. */
  threadMentionIds: Schema.optional(ThreadMentionIds),
  /** The pull requests and issues this turn's message mentioned; absent when it mentioned none. */
  trackerMentions: Schema.optional(TrackerMentions),
  reviewPreview: Schema.optional(CheckoutTurnReviewPreview),
  /** Images the user attached to this turn. Absent when it attached none. */
  attachments: Schema.optional(
    Schema.Array(CheckoutAttachmentReference).check(
      Schema.isMaxLength(MAX_CHECKOUT_TURN_ATTACHMENTS),
    ),
  ),
  /** The attached images a Sees images model described, and which model. */
  describedImages: Schema.optional(DescribedTurnImages),
  /** The checkout as it stood before this turn ran, when the host caught it. */
  checkpoint: Schema.optional(CodeCheckpoint),
  /**
   * The posture this turn ran under. Absent on turns journaled before the
   * host recorded it, which is not the same as the thread's current grant.
   */
  executionPolicy: Schema.optional(ProviderExecutionPolicy),
  /**
   * What this turn consumed, as the provider reported it. Absent on a turn
   * whose provider reported nothing, which is not the same as zero.
   */
  usage: Schema.optional(CheckoutConversationTurnUsage),
  assistant: Schema.Array(CodeEvidenceReference).check(
    Schema.makeFilter((parts) => parts.length <= MAX_CHECKOUT_CONVERSATION_ASSISTANT_PARTS),
  ),
  /** Bounded, in arrival order. Absent on a turn that recorded no steps. */
  steps: Schema.optional(
    Schema.Array(CheckoutConversationStep).check(
      Schema.makeFilter((steps) => steps.length <= MAX_CHECKOUT_CONVERSATION_TURN_STEPS),
    ),
  ),
  /**
   * Whether the turn journaled more steps than `steps` carries. The paged
   * steps read returns the rest, up to the person's tool-step setting.
   */
  stepsTruncated: Schema.optional(Schema.Boolean),
  /**
   * Whether the turn's reply had more parts than `assistant` carries. The
   * parts past the limit are not kept, so a reader says the reply was cut
   * short instead of showing it as whole.
   */
  assistantTruncated: Schema.optional(Schema.Literal(true)),
  /**
   * Cumulative reasoning-channel span time in whole milliseconds, from the
   * journaled `reasoning-time` totals. Absent on turns that recorded none and
   * every turn journaled before them.
   */
  reasoningMs: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /**
   * What this turn's new provider session started with beyond its own prompt:
   * a provider switch's text handoff, or a fork's text handoff or copied
   * native session. Absent on every turn that continued its session or
   * started an unforked thread.
   */
  handoff: Schema.optional(CheckoutConversationTurnHandoff),
  /**
   * What Strict kept for the provider launch this turn ran on. Absent when
   * the launch was not Strict or the host did not record it.
   */
  strictKept: Schema.optional(StrictKeptProtections),
  /** Repeated identical tool call notice or Strict stop recorded on this turn. */
  loopNotice: Schema.optional(TurnLoopNotice),
  /** Silent-turn notice recorded outside Strict when the stalled-turn limit elapsed. */
  stallNotice: Schema.optional(TurnStallNotice),
  /**
   * Forks of this thread whose conversation this turn carried because a
   * person merged it back, oldest first. Absent on every other turn.
   */
  forkMergeBacks: Schema.optional(
    Schema.Array(CodeForkMergeBack).check(Schema.isMaxLength(MAX_CODE_FORK_MERGE_BACKS_PER_TURN)),
  ),
  /**
   * What changed in the checkout while this turn ran. Absent when the host
   * could not observe it: a Plan turn, a checkout it could not read, a turn
   * still running, and every turn journaled before the host kept the record.
   */
  changedFiles: Schema.optional(CheckoutTurnChangedFiles),
  /**
   * Finished children's results the host steered into this turn while it
   * ran, in arrival order. Absent on a turn that took none.
   */
  steeredResults: Schema.optional(AgentResultsSteeredIntoTurn),
  /** Helpers' questions the host steered into this turn while it ran, in arrival order. */
  steeredQuestions: Schema.optional(HelperQuestionsSteeredIntoTurn),
  /**
   * The person's messages the runtime took into this turn while it ran, in
   * arrival order. Absent on a turn that took none.
   */
  steeredMessages: Schema.optional(ThreadMessagesSteeredIntoTurn),
  /**
   * Set only on a turn the host started to deliver owed reports, journaled
   * with the turn's start so replay keeps the mark and the transcript can
   * attribute the message to the report rather than to the person.
   */
  delivery: Schema.optional(ThreadDeliveryMark),
  /** Who sent this turn's message when it was not the person here. */
  sender: Schema.optional(MessageSender),
  status: Schema.Literals(["waiting", "completed", "interrupted", "failed", "incomplete"]),
  /**
   * The person asked to stop this turn, so an `interrupted` one ended by their
   * choice, whatever had been written by then. Absent on every other turn.
   */
  stopRequested: Schema.optional(Schema.Literal(true)),
  /**
   * Why a failed turn failed, or the usage limit a waiting turn stopped at, as
   * the provider or the host reported it. Absent on a turn that did neither,
   * and on one journaled before the host kept the reason.
   */
  failure: Schema.optional(CodeOperationFailure),
  startedAt: UtcTimestamp,
  updatedAt: UtcTimestamp,
});
export type CheckoutConversationTurn = typeof CheckoutConversationTurn.Type;

export const CheckoutConversationPage = Schema.Struct({
  /**
   * Version 3 added the posture a turn ran under. A client that only knows
   * version 2 refuses the page outright rather than rendering a message
   * while silently dropping the access the turn actually had. Version 2
   * added the images a turn carried.
   */
  version: Schema.Literal(3),
  threadId: ThreadId,
  turns: Schema.Array(CheckoutConversationTurn).check(
    Schema.makeFilter((turns) => turns.length <= MAX_CHECKOUT_CONVERSATION_PAGE_SIZE),
  ),
  nextCursor: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  hasMore: Schema.Boolean,
  /**
   * The provider usage windows this thread last heard about, most recent
   * report per window. Absent when the provider reported none.
   */
  limits: Schema.optional(Schema.Array(CodeProviderLimit).check(Schema.isMaxLength(8))),
  /**
   * What this thread's most recent restore replaced, as the host recorded it
   * before overwriting the checkout. Thread state rather than turn state, so it
   * belongs to the page: the surface that ran the restore is gone as soon as the
   * user opens another tab, and the way back must outlive it. Absent when the
   * thread has never restored, or when its last restore was rejected and so
   * replaced nothing.
   */
  restoreUndo: Schema.optional(CodeCheckpoint),
  /**
   * The conversation was rewound after the thread's latest provider session
   * was recorded. That session still holds the removed turns, so the next
   * turn neither resumes it nor copies it to another account: a window says
   * so before the person sends. Thread state, as `restoreUndo` is.
   */
  rewoundAfterSession: Schema.optional(Schema.Literal(true)),
});
export type CheckoutConversationPage = typeof CheckoutConversationPage.Type;

/**
 * The usage of a run of turns, folded the way a client totals a thread: sums
 * of what each turn reported (a turn's last report is its own total), how
 * many of those turns measured cache use, and the window figures of the
 * latest turn that named them. A windowed read carries the fold of every turn
 * older than its first, so a client that holds only the newest turns still
 * shows the thread's whole usage.
 */
export const CheckoutConversationUsageTotals = Schema.Struct({
  /** Turns whose provider reported usage; never zero, the fold is absent then. */
  reportedTurns: PositiveInt,
  inputTokens: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  outputTokens: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  cacheRead: Schema.Struct({
    measuredTurns: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    measuredTokens: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
  cacheWrite: Schema.Struct({
    measuredTurns: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    measuredTokens: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
  /** Absent when no folded turn reported a price. */
  costUsd: Schema.optional(
    Schema.Number.check(Schema.isGreaterThanOrEqualTo(0), Schema.isFinite()),
  ),
  contextWindow: Schema.optional(PositiveInt),
  contextTokens: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /** The latest reporting turn's figure, absent when that turn named none. */
  autoCompactThreshold: Schema.optional(PositiveInt),
  contextBreakdown: Schema.optional(ProviderContextBreakdown),
});
export type CheckoutConversationUsageTotals = typeof CheckoutConversationUsageTotals.Type;

/**
 * One page of a checkout thread for a client that opens on its newest turns: a
 * contiguous run of the thread's own turns, oldest first. Without an anchor
 * it is the newest turns; `before` is the page just before the named turn and
 * `through` the page that ends with it. `earlierUsage` folds every turn of the
 * thread older than the page's first, so totals stay whole while earlier
 * pages are not loaded. `limits`, `restoreUndo` and `rewoundAfterSession` are
 * thread state and come on the newest page only, as the forward page would
 * report them.
 */
export const CheckoutConversationWindow = Schema.Struct({
  version: Schema.Literal(1),
  threadId: ThreadId,
  turns: Schema.Array(CheckoutConversationTurn).check(
    Schema.isMaxLength(MAX_CHECKOUT_CONVERSATION_PAGE_SIZE),
  ),
  ...ThreadWindowBoundsFields,
  earlierUsage: Schema.optional(CheckoutConversationUsageTotals),
  limits: Schema.optional(Schema.Array(CodeProviderLimit).check(Schema.isMaxLength(8))),
  restoreUndo: Schema.optional(CodeCheckpoint),
  rewoundAfterSession: Schema.optional(Schema.Literal(true)),
});
export type CheckoutConversationWindow = typeof CheckoutConversationWindow.Type;

/** Most steps one page of a turn's steps read carries. */
export const MAX_CHECKOUT_TURN_STEPS_PAGE_SIZE = 256;
/** Most steps a turn's steps read returns in all, whatever the tool-step setting. */
export const MAX_CHECKOUT_TURN_STEPS_READ = 4096;

/**
 * One page of a turn's kept steps, in arrival order. The conversation page
 * carries only the first steps of a turn so reopening a thread stays cheap;
 * this read returns the rest, up to the tool-step setting. `nextCursor` is
 * the count of steps already returned and is absent on the last page.
 * `truncated` says the turn made more steps than the setting keeps.
 */
export const CheckoutConversationTurnSteps = Schema.Struct({
  steps: Schema.Array(CheckoutConversationStep).check(
    Schema.isMaxLength(MAX_CHECKOUT_TURN_STEPS_PAGE_SIZE),
  ),
  nextCursor: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  truncated: Schema.Boolean,
});
export type CheckoutConversationTurnSteps = typeof CheckoutConversationTurnSteps.Type;

/** Where a turn's steps read starts: the count of steps already read, and a page size. */
export const CheckoutConversationTurnStepsRequest = Schema.Struct({
  after: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  limit: Schema.Int.check(
    Schema.isBetween({ minimum: 1, maximum: MAX_CHECKOUT_TURN_STEPS_PAGE_SIZE }),
  ),
});
export type CheckoutConversationTurnStepsRequest = typeof CheckoutConversationTurnStepsRequest.Type;

/** What a window read asks for: a page size and at most one anchor turn of the thread. */
export const CheckoutConversationWindowRequest = Schema.Struct({
  limit: Schema.Int.check(
    Schema.isBetween({ minimum: 1, maximum: MAX_CHECKOUT_CONVERSATION_PAGE_SIZE }),
  ),
  before: Schema.optional(CodeOperationId),
  through: Schema.optional(CodeOperationId),
})

  .check(
    Schema.makeFilter((request) => request.before === undefined || request.through === undefined),
  );
export type CheckoutConversationWindowRequest = typeof CheckoutConversationWindowRequest.Type;

// At the per-item text ceiling, 64 items remain below the authenticated
// remote route's 8 MiB response budget after JSON framing.
export const MAX_CODE_EVIDENCE_BATCH_ITEMS = 64;

/** References whose immutable display text one conversation page needs. */
export const CodeEvidenceBatchRequest = Schema.Struct({
  threadId: ThreadId,
  items: Schema.Array(
    Schema.Struct({
      operationId: CodeOperationId,
      contentId: CodeEvidenceContentId,
    }),
  ).check(Schema.isMaxLength(MAX_CODE_EVIDENCE_BATCH_ITEMS)),
});
export type CodeEvidenceBatchRequest = typeof CodeEvidenceBatchRequest.Type;

export const CodeEvidenceBatchResponse = Schema.Struct({
  threadId: ThreadId,
  items: Schema.Array(
    Schema.Struct({
      operationId: CodeOperationId,
      contentId: CodeEvidenceContentId,
      text: boundedText(MAX_CODE_OPERATION_TEXT_BYTES),
    }),
  ).check(Schema.isMaxLength(MAX_CODE_EVIDENCE_BATCH_ITEMS)),
});
export type CodeEvidenceBatchResponse = typeof CodeEvidenceBatchResponse.Type;

export const MAX_CHECKOUT_THREAD_METADATA_VIEW_SIZE = 5_000;
export const MAX_CHECKOUT_THREAD_METADATA_RECOVERY_REASONS = 8;

/**
 * Whether a piece of derived checkout thread metadata reflects a successful live
 * observation (`fresh`) or a last-known value that could not be refreshed
 * (`stale`). Cached observations retain that distinction on replay.
 */
export const CodeMetadataFreshness = Schema.Literals(["fresh", "stale"]);
export type CodeMetadataFreshness = typeof CodeMetadataFreshness.Type;

/**
 * The checkout/worktree a checkout thread operates in. `unavailable` means the
 * managed worktree could not be observed this projection; its Git-derived
 * metadata is therefore treated as stale.
 */
export const ThreadWorktreeMetadata = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("available"),
    checkoutId: CodeCheckoutId,
    path: boundedNonEmptyText(4_096),
    head: CodeCheckoutHead,
    receiptId: Schema.optional(WorktreeReceiptId),
  }),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    checkoutId: CodeCheckoutId,
  }),
]);
export type ThreadWorktreeMetadata = typeof ThreadWorktreeMetadata.Type;

/**
 * Changed-file state for the thread's worktree. `observed` carries the path
 * counts, insertion and deletion totals, and the committed-ahead/working-tree
 * signals from the latest observation.
 * `unavailable` means the worktree could not be observed and therefore carries
 * no counts.
 */
export const ThreadChangedFileState = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("observed"),
    freshness: CodeMetadataFreshness,
    changedPathCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    stagedCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    committedAhead: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    workingTreeClean: Schema.Boolean,
    insertions: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    deletions: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
  }),
]);
export type ThreadChangedFileState = typeof ThreadChangedFileState.Type;

export const ThreadPullRequestState = Schema.Literals(["open", "merged", "closed"]);
export type ThreadPullRequestState = typeof ThreadPullRequestState.Type;

/**
 * The pull request linked to the thread's delivery branch, or `none` when no
 * matching pull request was observed. `freshness` reflects whether the GitHub
 * observation succeeded or the projection used cached evidence.
 */
export const ThreadLinkedPullRequest = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("linked"),
    freshness: CodeMetadataFreshness,
    number: PositiveInt,
    url: PullRequestUrl,
    baseRepository: boundedNonEmptyText(512),
    baseBranch: boundedNonEmptyText(255),
    headBranch: boundedNonEmptyText(255),
    state: ThreadPullRequestState,
    matchesDeliveryBranch: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("none"),
    freshness: CodeMetadataFreshness,
  }),
]);
export type ThreadLinkedPullRequest = typeof ThreadLinkedPullRequest.Type;

export const ThreadCheckState = Schema.Struct({
  freshness: CodeMetadataFreshness,
  state: Schema.Literals(["unknown", "pending", "passing", "failing"]),
});
export type ThreadCheckState = typeof ThreadCheckState.Type;

export const ThreadReviewState = Schema.Struct({
  freshness: CodeMetadataFreshness,
  state: Schema.Literals(["unknown", "none", "pending", "approved", "changes-requested"]),
});
export type ThreadReviewState = typeof ThreadReviewState.Type;

/**
 * A summary of the thread's child agents derived from operation-journal
 * activity. `active` counts non-terminal child runs; `unacknowledgedResults`
 * counts terminal child runs whose required result the user has not yet
 * acknowledged. Either being non-zero keeps an otherwise-satisfied delivery
 * target in `waiting`.
 */
export const CheckoutThreadChildAgentSummary = Schema.Struct({
  active: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  completed: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  failed: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  unacknowledgedResults: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  latestSummary: Schema.optional(boundedNonEmptyText(2_048)),
  latestActivityAt: Schema.optional(UtcTimestamp),
});
export type CheckoutThreadChildAgentSummary = typeof CheckoutThreadChildAgentSummary.Type;

export const CheckoutThreadMetadataRecoveryReason = Schema.Literals([
  "project-projection-missing",
  "operation-journal-rebuild-required",
]);
export type CheckoutThreadMetadataRecoveryReason = typeof CheckoutThreadMetadataRecoveryReason.Type;

/**
 * A board card's plan-completion count: how many of the thread's live
 * plan's steps are done, out of how many the plan carries. `none` covers a
 * thread with no live plan (a thread keeps at most one). Only the count crosses
 * onto the board; step titles, rationale, and per-step status stay in the
 * thread's own Plan dock.
 */
export const CodeBoardPlanProgress = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("none") }),
  Schema.Struct({
    kind: Schema.Literal("present"),
    done: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    total: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
]);
export type CodeBoardPlanProgress = typeof CodeBoardPlanProgress.Type;

/**
 * Recovery status for a thread's metadata card. `ok` means the projection is
 * whole. `recovering` keeps the thread visible with one or more actionable
 * reasons (e.g. a temporarily missing Project projection) instead of dropping
 * the card.
 */
export const CheckoutThreadMetadataRecovery = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("ok") }),
  Schema.Struct({
    kind: Schema.Literal("recovering"),
    reasons: Schema.NonEmptyArray(CheckoutThreadMetadataRecoveryReason).check(
      Schema.makeFilter(
        (reasons) =>
          reasons.length <= MAX_CHECKOUT_THREAD_METADATA_RECOVERY_REASONS &&
          new Set(reasons).size === reasons.length,
      ),
    ),
  }),
]);
export type CheckoutThreadMetadataRecovery = typeof CheckoutThreadMetadataRecovery.Type;

/**
 * Compatibility field for earlier clients. Only a recorded human mark yields
 * `done`. Older snapshots may still contain `waiting`.
 */
export const CheckoutThreadDeliverySatisfaction = Schema.Literals(["pending", "waiting", "done"]);
export type CheckoutThreadDeliverySatisfaction = typeof CheckoutThreadDeliverySatisfaction.Type;

/**
 * The journal-rebuildable operational metadata projection for a single
 * non-archived checkout thread: worktree/branch, changed-file state, linked pull
 * request, checks, review state, active child-agent summary, and last
 * meaningful activity, plus the legacy completion mark and recovery
 * status. Every field is a projection over the operation journal, the Git
 * observation, the GitHub observation, and managed-worktree receipts; nothing
 * here is independently mutable.
 */
export const CheckoutThreadOperationalMetadata = Schema.Struct({
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  outcomeKind: CodeDeliveryOutcomeKind,
  worktree: ThreadWorktreeMetadata,
  changedFiles: ThreadChangedFileState,
  linkedPullRequest: ThreadLinkedPullRequest,
  checks: ThreadCheckState,
  reviewState: ThreadReviewState,
  childAgents: CheckoutThreadChildAgentSummary,
  lastMeaningfulActivityAt: Schema.NullOr(UtcTimestamp),
  githubFreshness: CodeMetadataFreshness,
  deliverySatisfaction: CheckoutThreadDeliverySatisfaction,
  recovery: CheckoutThreadMetadataRecovery,
  rebuiltFromJournal: Schema.Boolean,
});
export type CheckoutThreadOperationalMetadata = typeof CheckoutThreadOperationalMetadata.Type;

export const CheckoutThreadOperationalMetadataView = Schema.Struct({
  version: Schema.Literal(1),
  threads: Schema.Array(CheckoutThreadOperationalMetadata).check(
    Schema.makeFilter(
      (threads) =>
        threads.length <= MAX_CHECKOUT_THREAD_METADATA_VIEW_SIZE &&
        new Set(threads.map((thread) => thread.threadId)).size === threads.length,
    ),
  ),
});
export type CheckoutThreadOperationalMetadataView =
  typeof CheckoutThreadOperationalMetadataView.Type;

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/**
 * Persistent follow-up marker for a single checkout thread. It is a user obligation
 * to revisit the thread, deliberately independent of unread, runtime status, and
 * work-item state: viewing the thread, completing every task, or a runtime status
 * change never clears it. Only an explicit `thread.checkout.completeFollowUp` command
 * acknowledges the current trigger. It shares the normalized `ThreadFollowUp`
 * shape used by Chat/Work so a single durable model spans every mode.
 */
export const CheckoutThreadFollowUp = Schema.Struct({
  threadId: ThreadId,
  state: Schema.Literals(["open", "completed"]),
  origin: Schema.Literals(["manual", "automatic"]),
  reason: NonEmptyTrimmedString,
  triggerSequence: NonNegativeInt,
  acknowledgedThroughSequence: NonNegativeInt,
  createdAt: UtcTimestamp,
  completedAt: Schema.optional(UtcTimestamp),
});
export type CheckoutThreadFollowUp = typeof CheckoutThreadFollowUp.Type;

/**
 * Opens (or re-triggers) follow-up on a checkout thread. `manual` origin is a direct
 * user `Mark for follow-up`; `automatic` origin is an edge-derived trigger (a new
 * approval, question, waiting task, or failed operation). `triggerSequence` is the
 * monotonic source sequence used for edge-based, idempotent, replay-safe
 * evaluation: a strictly newer sequence than the acknowledged one reopens an
 * acknowledged marker exactly once.
 */
export const OpenCodeFollowUpCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.checkout.openFollowUp),
  threadId: ThreadId,
  expectedVersion: AggregateVersion,
  reason: NonEmptyTrimmedString,
  origin: Schema.Literals(["manual", "automatic"]),
  triggerSequence: NonNegativeInt,
});
export type OpenCodeFollowUpCommand = typeof OpenCodeFollowUpCommand.Type;

/**
 * Acknowledges the current follow-up obligation. `acknowledgedThroughSequence`
 * must match the open marker's current `triggerSequence`; a later trigger can
 * reopen it, but a previously acknowledged sequence never does.
 */
export const CompleteCodeFollowUpCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.checkout.completeFollowUp),
  threadId: ThreadId,
  expectedVersion: AggregateVersion,
  acknowledgedThroughSequence: NonNegativeInt,
});
export type CompleteCodeFollowUpCommand = typeof CompleteCodeFollowUpCommand.Type;

export const CodeFollowUpCommand = Schema.Union([
  OpenCodeFollowUpCommand,
  CompleteCodeFollowUpCommand,
]);
export type CodeFollowUpCommand = typeof CodeFollowUpCommand.Type;

export const CheckoutThreadFollowUpUpdated = Schema.Struct({
  kind: Schema.Literal("follow-up-updated"),
  followUp: CheckoutThreadFollowUp,
});
export type CheckoutThreadFollowUpUpdated = typeof CheckoutThreadFollowUpUpdated.Type;

/** Replay-only compatibility for events emitted before the payload kind was
 * aligned with the other mode-specific follow-up event contracts. */
export const PersistedCheckoutThreadFollowUpUpdated = Schema.Union([
  CheckoutThreadFollowUpUpdated,
  Schema.Struct({
    kind: Schema.Literal("code-follow-up-updated"),
    followUp: CheckoutThreadFollowUp,
  }),
]);
export type PersistedCheckoutThreadFollowUpUpdated =
  typeof PersistedCheckoutThreadFollowUpUpdated.Type;

/**
 * The follow-up projection for one checkout thread. `followUpVersion` is the
 * authoritative aggregate version callers echo back as `expectedVersion`;
 * `followUp` is absent until the marker is first opened.
 */
export const CheckoutThreadFollowUpView = Schema.Struct({
  threadId: ThreadId,
  followUpVersion: AggregateVersion,
  followUp: Schema.optional(CheckoutThreadFollowUp),
});
export type CheckoutThreadFollowUpView = typeof CheckoutThreadFollowUpView.Type;

/**
 * Every visible active checkout thread whose follow-up marker is currently
 * open. Returned as one batch so the shell does not issue one follow-up read
 * per listed thread on startup.
 */
export const CheckoutThreadOpenFollowUps = Schema.Struct({
  followUps: Schema.Array(CheckoutThreadFollowUpView),
});
export type CheckoutThreadOpenFollowUps = typeof CheckoutThreadOpenFollowUps.Type;

export const MAX_CODE_BOARD_SEARCH_BYTES = 1_024;
export const MAX_CODE_BOARD_QUERY_PROJECTS = 1_000;
export const MAX_CODE_BOARD_QUERY_PROVIDERS = 256;
export const MAX_CODE_BOARD_CARDS = 5_000;
export const MAX_CODE_BOARD_CARD_BLOCKING_REASON_BYTES = 2_048;

/**
 * The runtime-derived status of a checkout thread on the board. It is the shared
 * Work and Code `ThreadBoardStatus`: always projected from authoritative
 * runtime, recovery, and delivery-target evidence, never assigned by hand.
 * Ambiguous or stale evidence can never produce `done`.
 */
export const CodeBoardStatus = ThreadBoardStatus;
export type CodeBoardStatus = ThreadBoardStatus;
export const CodeBoardStatusReason = ThreadBoardReason;
export type CodeBoardStatusReason = ThreadBoardReason;

/**
 * The pull-request filter on the board toolbar. `any` disables the filter;
 * `linked` matches any linked PR; `none` matches threads with no linked PR; the
 * remaining values match a linked PR in that GitHub state.
 */
export const CodeBoardPullRequestFilter = Schema.Literals([
  "any",
  "linked",
  "none",
  "open",
  "merged",
  "closed",
]);
export type CodeBoardPullRequestFilter = typeof CodeBoardPullRequestFilter.Type;

export const CodeBoardCheckFilter = Schema.Literals([
  "any",
  "unknown",
  "pending",
  "passing",
  "failing",
]);
export type CodeBoardCheckFilter = typeof CodeBoardCheckFilter.Type;

/**
 * The follow-up filter. `any` disables it; `only` keeps threads flagged for
 * follow-up; `excluded` hides them. Follow-up remains independent of runtime
 * status (a Done card may still carry follow-up).
 */
export const CodeBoardFollowUpFilter = Schema.Literals(["any", "only", "excluded"]);
export type CodeBoardFollowUpFilter = typeof CodeBoardFollowUpFilter.Type;

/**
 * The server-side board query. Every filter is optional; an omitted `statuses`
 * filter means the default all-status board (`ready`, `in-progress`, `waiting`,
 * and `done`), so completed threads are never implicitly suppressed. Grouping is
 * a client concern and is deliberately not part of the query: switching between
 * Status and Project grouping issues no command and changes no server state.
 */
export const CodeBoardQuery = Schema.Struct({
  version: Schema.Literal(1),
  text: Schema.optional(boundedText(MAX_CODE_BOARD_SEARCH_BYTES)),
  statuses: Schema.optional(uniqueArray(CodeBoardStatus, 4)),
  projectIds: Schema.optional(uniqueArray(ProjectId, MAX_CODE_BOARD_QUERY_PROJECTS)),
  providerInstanceIds: Schema.optional(
    uniqueArray(ProviderInstanceId, MAX_CODE_BOARD_QUERY_PROVIDERS),
  ),
  deliveryTargets: Schema.optional(uniqueArray(CodeDeliveryOutcomeKind, 4)),
  pullRequest: Schema.optional(CodeBoardPullRequestFilter),
  checks: Schema.optional(CodeBoardCheckFilter),
  followUp: Schema.optional(CodeBoardFollowUpFilter),
  /** Keeps only the threads one coordinator directs (docs/design/coordinator-threads.md). */
  coordinatorThreadId: Schema.optional(ThreadId),
});
export type CodeBoardQuery = typeof CodeBoardQuery.Type;

/**
 * One normalized, server-resolved board card per non-archived checkout thread that
 * matches the active query. It composes the journal-rebuildable operational
 * metadata (worktree/branch, changed files, linked PR, checks, review, child
 * agents, recovery, delivery satisfaction, activity) with the derived board
 * `status` and `statusReason`, live `executing` activity, and
 * permission-filtered thread identity. Follow-up is carried but never
 * influences `status`. Client-specific unread is omitted: each client overlays
 * its own unread projection.
 */
export const CodeBoardCard = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  checkoutId: CodeCheckoutId,
  checkoutKind: Schema.Literals([
    "existing-worktree",
    "managed-worktree",
    "plain-folder",
    "remote-root",
  ]),
  title: boundedNonEmptyText(512),
  status: CodeBoardStatus,
  statusReason: CodeBoardStatusReason,
  /**
   * The turn ended, but an agent the thread started still works, so it waits
   * and is not finished. The reason stays one an older client knows; without
   * this field that client files the thread as it did before.
   */
  waitingForAgents: Schema.optional(Schema.Literal(true)),
  outcomeKind: CodeDeliveryOutcomeKind,
  deliverySatisfaction: CheckoutThreadDeliverySatisfaction,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  executing: Schema.Boolean,
  worktree: ThreadWorktreeMetadata,
  changedFiles: ThreadChangedFileState,
  linkedPullRequest: ThreadLinkedPullRequest,
  pullRequestSummaries: ThreadBoardPullRequestSummaries,
  checks: ThreadCheckState,
  reviewState: ThreadReviewState,
  childAgents: CheckoutThreadChildAgentSummary,
  planProgress: CodeBoardPlanProgress,
  recovery: CheckoutThreadMetadataRecovery,
  githubFreshness: CodeMetadataFreshness,
  blockingReason: Schema.optional(boundedNonEmptyText(MAX_CODE_BOARD_CARD_BLOCKING_REASON_BYTES)),
  /**
   * The thread rests as interrupted because its latest turn ended on an error,
   * so a list says Failed. Absent when it was stopped, or could not go on.
   */
  latestTurnFailed: Schema.optional(Schema.Literal(true)),
  /**
   * Pull request updates and merges whose outcome a restart left unconfirmed
   * and that only the person can settle (`resolve-unconfirmed-step`). Absent
   * when the thread has none.
   */
  unconfirmedPullRequestSteps: Schema.optional(
    Schema.Array(
      Schema.Struct({
        workId: CheckoutRuntimeWorkId,
        action: Schema.Literals(["update", "merge"]),
      }),
    ).check(Schema.isMaxLength(16)),
  ),
  followUp: Schema.Boolean,
  lastMeaningfulActivityAt: Schema.NullOr(UtcTimestamp),
  /**
   * The thread has read outside content since its mark was last cleared:
   * `flagged` when Octant Shield's Watcher found injection-shaped content in
   * it. Absent on an unmarked thread. The card carries a small mark; it never
   * asks or blocks.
   */
  outsideContent: Schema.optional(Schema.Literals(["read", "flagged"])),
  /**
   * The coordinator that started this worker, as the host recorded it at
   * creation. Absent on a thread no coordinator started. A coordinator itself
   * is never a card.
   */
  coordinatorThreadId: Schema.optional(ThreadId),
  /** The coordinator a person put this thread under. Its starter stays its own. */
  directorThreadId: Schema.optional(ThreadId),
  /** Fresh finished-with-proof mark; absent when none exists or when stale. Never moves the column. */
  finishedReceipt: Schema.optional(ThreadBoardFinishedMark),
});
export type CodeBoardCard = typeof CodeBoardCard.Type;

/**
 * One ordered, runtime-derived board result. `query` echoes the effective query
 * (with any applied status filter) so the client can summarize which filters are
 * active. `cards` is a single ordered set; both Status and Project grouping are
 * pure client projections over it and can never reclassify or duplicate a card.
 */
export const CodeBoardView = Schema.Struct({
  version: Schema.Literal(1),
  query: CodeBoardQuery,
  cards: Schema.Array(CodeBoardCard).check(
    Schema.makeFilter(
      (cards) =>
        cards.length <= MAX_CODE_BOARD_CARDS &&
        new Set(cards.map((card) => card.threadId)).size === cards.length,
    ),
  ),
  generatedAt: UtcTimestamp,
});
export type CodeBoardView = typeof CodeBoardView.Type;

/**
 * The effects a thread may seek an approval for.
 *
 * A command absent here cannot be approved at all, so in the approval-gated and
 * auto-accept-edits postures it is not merely unprompted: the request fails to
 * decode and the command never reaches the service. Every Git effect the
 * renderer gates therefore has to appear, including the three that take work
 * back out of the index or off the disk.
 */
const APPROVAL_GATED_OPERATION_KINDS = new Set([
  "stage-git-hunks",
  "unstage-git-hunks",
  "reverse-git-hunks",
  "start-terminal",
  "run-repository-test",
  "cancel-repository-test",
  "run-scaffold",
  "stage-git",
  "unstage-git",
  "discard-git-changes",
  "restore-git-checkpoint",
  // A rewind that puts files back is approved as the restore it performs.
  THREAD_COMMAND.checkout.rewind,
  "commit-git",
  "switch-git-branch",
  "create-git-branch",
  "pull-git",
  "push-git",
  "create-pull-request",
  "update-pull-request",
  "comment-pull-request",
  "merge-pull-request",
  "create-review-finding",
  "update-review-finding",
]);

export const CodeApprovalEffect = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("operation"),
    command: CodeOperationCommand.check(
      Schema.makeFilter((command) => APPROVAL_GATED_OPERATION_KINDS.has(command.kind)),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("apple-action"),
    request: AppleActionRequest,
  }),
  Schema.Struct({
    kind: Schema.Literal("android-action"),
    request: AndroidEmulatorRequest,
  }),
  Schema.Struct({
    kind: Schema.Literal("create-thread-full-access"),
    thread: ThreadWithCheckout.check(
      Schema.makeFilter((thread) => thread.executionPolicy === "full-access"),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal(THREAD_PROTOCOL.managedFullAccess),
    command: CreateManagedCheckoutThreadCommand.check(
      Schema.makeFilter((command) => command.executionPolicy === "full-access"),
    ),
    source: Schema.optional(
      Schema.Struct({
        bindingRevisionId: GuidString,
        repositoryId: CodeRepositoryId,
        checkoutId: CodeCheckoutId,
        checkoutHead: CodeCheckoutHead,
      }),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("change-thread-full-access"),
    threadId: ThreadId,
    expectedVersion: AggregateVersion,
    permissionPersistence: PermissionPersistence,
  }),
]);
export type CodeApprovalEffect = typeof CodeApprovalEffect.Type;

export const CodeOperationApprovalRequest = Schema.Struct({
  effect: CodeApprovalEffect,
});
export type CodeOperationApprovalRequest = typeof CodeOperationApprovalRequest.Type;

export const CodeOperationApprovalReceipt = Schema.Struct({
  approvalId: CodeApprovalId,
});
export type CodeOperationApprovalReceipt = typeof CodeOperationApprovalReceipt.Type;

export const CodeOperationApprovalChallenge = Schema.Struct({
  challengeId: CodeApprovalId,
  effectDigest: CodeDigest,
  contextDigest: CodeDigest,
  projectId: ProjectId,
  threadId: ThreadId,
  threadTitle: boundedNonEmptyText(512),
  checkoutId: CodeCheckoutId,
  repositoryId: CodeRepositoryId,
  checkoutHead: CodeCheckoutHead,
  pullRequestTarget: Schema.optional(
    Schema.Struct({
      baseRepository: boundedNonEmptyText(512),
      baseBranch: boundedNonEmptyText(255),
      head: boundedNonEmptyText(255),
    }),
  ),
  message: boundedNonEmptyText(512),
  // A challenge includes the full bounded effect plus authoritative scope metadata.
  detail: boundedNonEmptyText(MAX_CODE_OPERATION_TEXT_BYTES + 4_096),
}).annotate(personDecides);
export type CodeOperationApprovalChallenge = typeof CodeOperationApprovalChallenge.Type;

export const CodeOperationApprovalConfirmation = Schema.Struct({
  challengeId: CodeApprovalId,
});
export type CodeOperationApprovalConfirmation = typeof CodeOperationApprovalConfirmation.Type;

export const decodeCodeOperationId = Schema.decodeUnknownSync(
  CodeOperationId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeTerminalInspectionRequest = Schema.decodeUnknownSync(
  CodeTerminalInspectionRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeTerminalInspection = Schema.decodeUnknownSync(
  CodeTerminalInspection,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeTerminalLiveFrame = Schema.decodeUnknownSync(
  CodeTerminalLiveFrame,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeTerminalLiveRequest = Schema.decodeUnknownSync(
  CodeTerminalLiveRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeApprovalId = Schema.decodeUnknownSync(CodeApprovalId, STRICT_DECODE_OPTIONS);
export const decodeCodeEvidenceReference = Schema.decodeUnknownSync(
  CodeEvidenceReference,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeFileOpenResultEnvelope = Schema.decodeUnknownSync(
  CodeFileOpenResultEnvelope,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeCitedFileResultEnvelope = Schema.decodeUnknownSync(
  CodeCitedFileResultEnvelope,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeOperationCommand = threadCommandDecoder(CodeOperationCommand);
export const decodeCodeRunOutcome = Schema.decodeUnknownSync(CodeRunOutcome, STRICT_DECODE_OPTIONS);
export const decodeCodeOperationResult = Schema.decodeUnknownSync(
  CodeOperationResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeRepositoryTestStatus = Schema.decodeUnknownSync(
  CodeRepositoryTestStatus,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutConversationTurn = Schema.decodeUnknownSync(
  CheckoutConversationTurn,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeConversationPage = Schema.decodeUnknownSync(
  CheckoutConversationPage,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeConversationWindow = Schema.decodeUnknownSync(
  CheckoutConversationWindow,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeConversationWindowRequest = Schema.decodeUnknownSync(
  CheckoutConversationWindowRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutConversationTurnSteps = Schema.decodeUnknownSync(
  CheckoutConversationTurnSteps,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutConversationTurnStepsRequest = Schema.decodeUnknownSync(
  CheckoutConversationTurnStepsRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeConversationUsageTotals = Schema.decodeUnknownSync(
  CheckoutConversationUsageTotals,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeEvidenceBatchRequest = Schema.decodeUnknownSync(
  CodeEvidenceBatchRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeEvidenceBatchResponse = Schema.decodeUnknownSync(
  CodeEvidenceBatchResponse,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeOperationApprovalRequest = threadCommandDecoder(
  CodeOperationApprovalRequest,
  encodeThreadApproval,
);
export const decodeCodeOperationApprovalReceipt = Schema.decodeUnknownSync(
  CodeOperationApprovalReceipt,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeOperationApprovalChallenge = Schema.decodeUnknownSync(
  CodeOperationApprovalChallenge,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeOperationApprovalConfirmation = Schema.decodeUnknownSync(
  CodeOperationApprovalConfirmation,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutThreadOperationalMetadata = Schema.decodeUnknownSync(
  CheckoutThreadOperationalMetadata,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutThreadOperationalMetadataView = Schema.decodeUnknownSync(
  CheckoutThreadOperationalMetadataView,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeBoardStatus = Schema.decodeUnknownSync(
  CodeBoardStatus,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeBoardStatusReason = Schema.decodeUnknownSync(
  CodeBoardStatusReason,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeBoardQuery = Schema.decodeUnknownSync(CodeBoardQuery, STRICT_DECODE_OPTIONS);
export const decodeCodeBoardCard = Schema.decodeUnknownSync(CodeBoardCard, STRICT_DECODE_OPTIONS);
export const decodeCodeBoardView = Schema.decodeUnknownSync(CodeBoardView, STRICT_DECODE_OPTIONS);
export const decodeCodeReviewLocation = Schema.decodeUnknownSync(
  CodeReviewLocation,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeReviewAuthor = Schema.decodeUnknownSync(
  CodeReviewAuthor,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeReviewProvenance = Schema.decodeUnknownSync(
  CodeReviewProvenance,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeReviewFinding = Schema.decodeUnknownSync(
  CodeReviewFinding,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeReviewFindingUpdated = Schema.decodeUnknownSync(
  CodeReviewFindingUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutThreadFollowUp = Schema.decodeUnknownSync(
  CheckoutThreadFollowUp,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeFollowUpCommand = threadCommandDecoder(CodeFollowUpCommand);
export const decodeCheckoutThreadFollowUpUpdated = Schema.decodeUnknownSync(
  CheckoutThreadFollowUpUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodePersistedCheckoutThreadFollowUpUpdated = Schema.decodeUnknownSync(
  PersistedCheckoutThreadFollowUpUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutThreadFollowUpView = Schema.decodeUnknownSync(
  CheckoutThreadFollowUpView,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutThreadOpenFollowUps = Schema.decodeUnknownSync(
  CheckoutThreadOpenFollowUps,
  STRICT_DECODE_OPTIONS,
);

export const decodeCodeReviewTarget = Schema.decodeUnknownSync(
  CodeReviewTarget,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeReviewFindingReferences = Schema.decodeUnknownSync(
  CodeReviewFindingReferences,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeReviewCorrectionPrepared = Schema.decodeUnknownSync(
  CodeReviewCorrectionPrepared,
  STRICT_DECODE_OPTIONS,
);

export type {
  CodeOperationEvent,
  CodeOperationEventFrame,
  CodeOperationStreamFrame,
} from "./codeOperationEvents";
