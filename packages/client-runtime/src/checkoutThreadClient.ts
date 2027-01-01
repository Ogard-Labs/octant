import {
  CoordinatorFallbackOutcome,
  CoordinatorWorkspaceGraphSnapshot,
  decodeCoordinatorFallbackCommand,
  type CoordinatorFallbackCommand,
} from "@octant/contracts/coordinator-delegation-graph";
import {
  THREAD_COMMAND_PATH,
  serializeThreadCommand,
  THREAD_COMMAND,
  THREAD_HEADERS,
} from "@octant/contracts/thread-protocol";
import type {
  CodeBranchConflictQuery,
  CodeBranchConflicts,
  CodeBranchPreview,
  CodeBranchPreviewQuery,
} from "@octant/contracts/code-branch-preview";
import type {
  CodeChangesSinceMessageQuery,
  CodeChangesSinceMessageResult,
} from "@octant/contracts/code-changes-since-message";
import {
  CodeLineAttributionResult,
  decodeCodeLineAttributionQuery,
  type CodeLineAttributionQuery,
} from "@octant/contracts/code-operations";
import { createProjectHookClient, type ProjectHookClient } from "./projectHookClient";
import { sendWithTypedClaim } from "./typedClaim";
import { threadFailureWords } from "@octant/contracts/thread-responses";
import type {
  CodeProviderFileReviewRead,
  CodeProviderFileReviewDecisionRequest,
  CodeProviderFileReviewRequest,
} from "@octant/contracts/code-provider-file-review";
import type { ProviderFileReviewDecision } from "@octant/contracts/provider-file-review";
import {
  createProviderCloudSessionClient,
  type ProviderCloudSessionClient,
} from "./providerCloudSessionClient";
import {
  decodeCodeCheckoutId,
  decodeCodeBoardQuery,
  decodeCheckoutThreadCommand,
  decodeCodeEvidenceContentId,
  decodeCodeEvidenceBatchRequest,
  decodeCodeFollowUpCommand,
  decodeCodePlannerCommand,
  decodeCodePlannerProposalCommand,
  decodeProjectId,
  decodeCodeOperationCommand,
  decodeCodeOperationId,
  decodeCodeTerminalInspectionRequest,
  decodeCodeTerminalLiveRequest,
  decodeCodeProjectFilePath,
  decodeCheckoutAttachmentId,
  decodeCheckoutAttachmentMediaType,
  decodeThreadId,
  type ThreadId,
  decodeCheckoutConversationTurnStepsRequest,
  decodeCodeConversationWindowRequest,
  type CheckoutAttachmentId,
  type CheckoutAttachmentMediaType,
  CheckoutAttachmentReference,
  type CodeBoardQuery,
  CodeBoardView,
  type CodeProjectPullRequestQuery,
  type CodeProjectPullRequestRefreshCommand,
  type CodeProjectPullRequestView,
  type CodeProjectPullRequestDetailQuery,
  type CodeProjectPullRequestDetailRefreshCommand,
  type CodeProjectPullRequestDetailView,
  type CodeProjectPullRequestAutoFixCommand,
  type CodeProjectPullRequestActionCommand,
  type CodeProjectPullRequestActionContext,
  type CodeProjectPullRequestActionContextQuery,
  type CodeProjectPullRequestActionOutcome,
  type CodeProjectPullRequestMergeCommand,
  type CodeProjectPullRequestMergeOutcome,
  type CodeProjectPullRequestStackMergeCommand,
  type CodeProjectPullRequestStackMergeOutcome,
  type CodeProjectPullRequestStackRebaseCommand,
  type CodeProjectPullRequestStackRebaseOutcome,
  type CodeProjectPullRequestMergeWhenReadyCommand,
  type CodeProjectPullRequestSwitchOutcome,
  type CodeProjectPullRequestSwitchTarget,
  type CodeProjectPullRequestForgeTarget,
  type CodeProjectPullRequestSwitchesView,
  CheckoutThreadBootstrap,
  type CodeCheckTarget,
  isCodeCheckTarget,
  CheckoutArchivedThreads,
  CheckoutThreadNavigation,
  type CodeCheckoutId,
  type CheckoutThreadCommand,
  CheckoutThreadCommandResult,
  type CodeWorktreeCreationProgress,
  type CodeEvidenceContentId,
  CodeEvidenceReference,
  type CodeEvidenceBatchRequest,
  CodeEvidenceBatchResponse,
  CheckoutThreadEventFrame,
  CheckoutThreadFailure,
  type CodeFollowUpCommand,
  type CodePlannerCommand,
  CodePlannerCommandOutcome,
  type CodePlannerProposalCommand,
  CodePlannerProposalOutcome,
  CodePlannerView,
  CheckoutThreadFollowUpUpdated,
  CheckoutThreadFollowUpView,
  CheckoutThreadOpenFollowUps,
  type ProjectId,
  type CodeOperationCommand,
  CheckoutConversationPage,
  CheckoutConversationTurnSteps,
  type CheckoutConversationTurnStepsRequest,
  CheckoutConversationWindow,
  type CheckoutConversationWindowRequest,
  type CodeOperationId,
  CodeOperationResult,
  CodeTerminalInspection,
  CodeTerminalLiveFrame,
  type CodeTerminalInspectionRequest,
  type CodeTerminalLiveRequest,
  type CodeFileOpenPublicResult,
  type CodeCitedFileResult,
  type CodeFileSavePublicResult,
  type CodeRelativePath,
  CodeRepositoryTestListing,
  CodeRepositoryTestStatus,
  type CheckoutThreadView,
  CheckoutThreadViewCleanup,
  MAX_CODE_OPERATION_EVIDENCE_BYTES,
  MAX_CHECKOUT_ATTACHMENT_BYTES,
  MAX_CODE_OPERATION_TEXT_BYTES,
  MAX_CHECKOUT_CONVERSATION_PAGE_SIZE,
  CodeCheckoutIdentity,
  CodeFileOpenResultEnvelope,
  CodeCitedFileResultEnvelope,
  MAX_CODE_CITED_FILE_PATH_LENGTH,
  CodeFileSaveResultEnvelope,
  ThreadWithCheckout,
  CodeToolchainInventory,
  decodeHostAnswer,
  CheckoutTranscriptSearch,
  APPROVAL_ANSWERS_READ,
} from "@octant/contracts";
import type { CodeOperationStreamFrame } from "@octant/contracts/code-operation-events";
import {
  CodeLanguageApprovalResult,
  CodeLanguageDocumentResult,
  CodeLanguageReadResult,
  decodeCodeLanguageApprovalRequest,
  decodeCodeLanguageDocumentRequest,
  decodeCodeLanguageReadRequest,
  type CodeLanguageApprovalRequest,
  type CodeLanguageDocumentRequest,
  type CodeLanguageReadRequest,
} from "@octant/contracts/code-language";
import {
  ActivityView,
  decodeActivityQuery,
  encodeActivityQuery,
  type ActivityQuery,
} from "@octant/contracts/code-home-activity";
import { CodeBranchesToPushView } from "@octant/contracts/code-branches-to-push";
import { bindFetchPort } from "./bindFetchPort";
import { ListReader } from "./listReader";
import { iterateNdjsonLines } from "./ndjsonStream";

/** The attachment route, addressed by thread and attachment. */
function attachmentUrl(baseUrl: string, threadId: string, attachmentId: string): URL {
  const url = new URL("/api/code/attachments", baseUrl);
  url.searchParams.set("thread", String(threadId));
  url.searchParams.set("attachment", String(attachmentId));
  return url;
}

export const MAX_CODE_NDJSON_LINE_BYTES = 1_048_576;
export const MAX_CODE_REPLAY_FRAMES = 100;
export const MAX_CODE_FILE_SAVE_BYTES = 5 * 1024 * 1024;

export interface CheckoutThreadClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
  /**
   * How thread events are followed. `"poll"` asks the host not to wait for
   * the next change (`wait=0`), for a window that reaches its host through a
   * bounded request channel that cannot hold a request open; the controller
   * then reads again on a timer. Absent, the host holds the read until a change.
   */
  readonly threadEvents?: "wait" | "poll";
}

export interface CodeFileIdentity {
  readonly device: string;
  readonly inode: string;
}

export type CodeFileSaveResult = CodeFileSavePublicResult;

export type CodeFileOpenResult = CodeFileOpenPublicResult;

export interface CodeFileSave {
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  readonly path: CodeRelativePath;
  readonly expectedIdentity: CodeFileIdentity;
  readonly expectedDigest: string;
  readonly text: string;
}

/** Choices from the thread's cached, authorized list. Admission rechecks the head on the host. */
export function pendingCodeCheckTargets(
  view: CodeProjectPullRequestView,
  thread: Pick<ThreadWithCheckout, "id" | "projectId">,
): ReadonlyArray<CodeCheckTarget> {
  const project = view.projects.find((entry) => entry.projectId === thread.projectId);
  const freshness =
    view.projectFreshness === undefined
      ? view.freshness
      : view.projectFreshness.find((entry) => entry.projectId === thread.projectId)?.freshness;
  if (project?.kind !== "connected" || freshness?.status !== "fresh") return [];
  const seen = new Set<number>();
  return view.rows.flatMap((row) => {
    if (
      row.projectId !== thread.projectId ||
      row.forge !== project.forge ||
      row.state !== "open" ||
      row.repositoryOwner.toLowerCase() !== project.repositoryOwner.toLowerCase() ||
      row.repositoryName.toLowerCase() !== project.repositoryName.toLowerCase() ||
      !row.linkedThreads.some((link) => link.threadId === thread.id) ||
      (row.checks !== "pending" && !row.checkRuns?.some((run) => run.state === "pending"))
    )
      return [];
    const target = {
      projectId: row.projectId,
      forge: row.forge ?? "github",
      host: project.host ?? "github.com",
      repositoryOwner: row.repositoryOwner,
      repositoryName: row.repositoryName,
      number: row.number,
      headSha: row.headSha,
    };
    if (!isCodeCheckTarget(target) || seen.has(row.number)) return [];
    seen.add(row.number);
    return [target];
  });
}

export interface CheckoutThreadClient extends Partial<ProjectHookClient> {
  readonly repoLessonNotes?: true;
  /** `"poll"` when thread events are read without waiting; see `CheckoutThreadClientOptions`. */
  readonly threadEvents?: "poll";
  readChangesSinceMessage?(
    input: CodeChangesSinceMessageQuery,
    signal?: AbortSignal,
  ): Promise<CodeChangesSinceMessageResult>;
  readLineAttribution?(
    input: CodeLineAttributionQuery,
    signal?: AbortSignal,
  ): Promise<CodeLineAttributionResult>;
  readProviderFileReview?(
    input: CodeProviderFileReviewRequest,
    signal?: AbortSignal,
  ): Promise<typeof CodeProviderFileReviewRead.Type>;
  decideProviderFileReview?(
    input: CodeProviderFileReviewDecisionRequest,
    signal?: AbortSignal,
  ): Promise<ProviderFileReviewDecision>;
  readonly providerCloudSessions?: ProviderCloudSessionClient;
  bootstrap(): Promise<CheckoutThreadBootstrap>;
  /** Read-only host PATH & configured Code language servers and debug adapters. */
  readCodeToolchains?(signal?: AbortSignal): Promise<CodeToolchainInventory>;
  navigation(): Promise<CheckoutThreadNavigation>;
  /** One page of archived threads, newest first, which navigation and bootstrap leave out. */
  archivedThreads?(page?: {
    readonly before?: string;
    readonly limit?: number;
  }): Promise<CheckoutArchivedThreads>;
  /** Message search over the checkout threads the host lists for this window. */
  searchTranscript(query: string): Promise<CheckoutTranscriptSearch>;
  thread(threadId: ThreadId, signal?: AbortSignal): Promise<CheckoutThreadView>;
  execute(
    command: CheckoutThreadCommand,
    signal?: AbortSignal,
    onWorktreeProgress?: (progress: CodeWorktreeCreationProgress) => void,
  ): Promise<CheckoutThreadCommandResult>;
  executeOperation(
    command: CodeOperationCommand,
    signal?: AbortSignal,
  ): Promise<CodeOperationResult>;
  inspectTerminal(request: CodeTerminalInspectionRequest): Promise<CodeTerminalInspection>;
  /**
   * A terminal's output as it is printed, outside the journal, for as long as
   * the caller keeps the signal open. A frame's `characters` is the offset to
   * resume from if the stream drops. A host that refuses the stream, or has
   * none, throws a failure before the first frame, and the caller reads the
   * journal instead; the stream ending is only "not live any more".
   */
  watchTerminal?(
    request: CodeTerminalLiveRequest,
    signal: AbortSignal,
  ): AsyncIterable<CodeTerminalLiveFrame>;
  conversation(
    threadId: ThreadId,
    afterCursor: number,
    limit: number,
    signal?: AbortSignal,
  ): Promise<CheckoutConversationPage>;
  /**
   * One page of the thread's own turns: the newest, or the page before or
   * ending with one turn. A host without the route answers 404, which arrives
   * as a failure whose `status` is 404; the caller then walks `conversation`.
   * An anchor the thread no longer holds answers `stale` (409).
   */
  conversationWindow?(
    threadId: ThreadId,
    request: CheckoutConversationWindowRequest,
    signal?: AbortSignal,
  ): Promise<CheckoutConversationWindow>;
  /**
   * One page of a turn's kept steps past the 64 the conversation page
   * carries. A host without the route answers 404, which arrives as an
   * `unsupported` failure; the turn then keeps the steps it was read with.
   */
  turnSteps?(
    threadId: ThreadId,
    operationId: CodeOperationId,
    request: CheckoutConversationTurnStepsRequest,
    signal?: AbortSignal,
  ): Promise<CheckoutConversationTurnSteps>;
  branchConflicts?(
    query: CodeBranchConflictQuery,
    signal?: AbortSignal,
  ): Promise<CodeBranchConflicts>;
  previewBranches?(query: CodeBranchPreviewQuery, signal?: AbortSignal): Promise<CodeBranchPreview>;
  queryBoard(query: CodeBoardQuery): Promise<CodeBoardView>;
  queryProjectPullRequests(query: CodeProjectPullRequestQuery): Promise<CodeProjectPullRequestView>;
  refreshProjectPullRequests(
    command: CodeProjectPullRequestRefreshCommand,
  ): Promise<CodeProjectPullRequestView>;
  queryProjectPullRequestDetail(
    query: CodeProjectPullRequestDetailQuery,
  ): Promise<CodeProjectPullRequestDetailView>;
  refreshProjectPullRequestDetail(
    command: CodeProjectPullRequestDetailRefreshCommand,
  ): Promise<CodeProjectPullRequestDetailView>;
  mergeProjectPullRequest?(
    command: CodeProjectPullRequestMergeCommand,
  ): Promise<CodeProjectPullRequestMergeOutcome>;
  /** Merge a whole stack in one step, from the bottom; the person has confirmed each head. */
  mergeProjectPullRequestStack?(
    command: CodeProjectPullRequestStackMergeCommand,
  ): Promise<CodeProjectPullRequestStackMergeOutcome>;
  /** Rebase a whole stack onto its base and push every layer under a lease; the person confirmed each head. */
  rebaseProjectPullRequestStack?(
    command: CodeProjectPullRequestStackRebaseCommand,
  ): Promise<CodeProjectPullRequestStackRebaseOutcome>;
  /** The person's labels, comment, review reply, close, and reopen on a pull request. */
  actOnProjectPullRequest?(
    command: CodeProjectPullRequestActionCommand,
  ): Promise<CodeProjectPullRequestActionOutcome>;
  /** The labels and review threads the person's pull-request controls name. */
  readProjectPullRequestActionContext?(
    query: CodeProjectPullRequestActionContextQuery,
  ): Promise<CodeProjectPullRequestActionContext>;
  /** A pull request's Merge when ready and Auto-fix switches. */
  queryProjectPullRequestSwitches?(
    target: CodeProjectPullRequestSwitchTarget | CodeProjectPullRequestForgeTarget,
  ): Promise<CodeProjectPullRequestSwitchesView>;
  setProjectPullRequestMergeWhenReady?(
    command: CodeProjectPullRequestMergeWhenReadyCommand,
  ): Promise<CodeProjectPullRequestSwitchOutcome>;
  setProjectPullRequestAutoFix?(
    command: CodeProjectPullRequestAutoFixCommand,
  ): Promise<CodeProjectPullRequestSwitchOutcome>;
  /** Tells the host the person is composing in a checkout thread, so Auto-fix holds back. */
  noteComposerActivity?(threadId: ThreadId): Promise<void>;
  /**
   * The authorized Code Home activity view: one initial read with totals and
   * the first page, or a later page of the snapshot that read froze.
   *
   * Optional like `listTests`: a host without the history answers unavailable
   * through the view itself, and a client composite without it renders none.
   */
  readHomeActivity?(query: ActivityQuery): Promise<ActivityView>;
  /**
   * Bounded, local-only host Git read of active checkout Projects' and active Code
   * threads' tracked branches ahead of upstream. Optional so older hosts and
   * non-local client composites can report unavailability honestly.
   */
  readBranchesToPush?(signal?: AbortSignal): Promise<CodeBranchesToPushView>;
  /**
   * Read every visible active checkout thread whose follow-up is currently
   * open in one request. Returns `undefined` against an older host that
   * answers 404 so callers can degrade cleanly.
   */
  listOpenFollowUps?(signal?: AbortSignal): Promise<CheckoutThreadOpenFollowUps | undefined>;
  readFollowUp(threadId: ThreadId): Promise<CheckoutThreadFollowUpView>;
  executeFollowUp(command: CodeFollowUpCommand): Promise<CheckoutThreadFollowUpUpdated>;
  /**
   * A checkout Project's planner designation and its pending work proposals.
   *
   * Optional like `listTests`: the planner is a capability of the surface
   * rather than of every `CheckoutThreadClient` composite the app builds. A caller
   * without it renders no planner state rather than inventing any.
   */
  readPlanner?(projectId: ProjectId): Promise<CodePlannerView>;
  /** Designate or undesignate the Project's planner thread; refusals are values. */
  executePlanner?(command: CodePlannerCommand): Promise<CodePlannerCommandOutcome>;
  /** Confirm (creating through the ordinary path), edit, hold, resume, queue, or decline one proposal. */
  executePlannerProposal?(command: CodePlannerProposalCommand): Promise<CodePlannerProposalOutcome>;
  /** Read-only live coordinator workspace dependency graph, spend, and fallback review snapshot. */
  readCoordinatorGraph?(
    coordinatorThreadId: ThreadId,
    signal?: AbortSignal,
  ): Promise<CoordinatorWorkspaceGraphSnapshot>;
  /** Approve or decline a versioned first-turn fallback review. */
  executeCoordinatorFallback?(
    command: CoordinatorFallbackCommand,
  ): Promise<CoordinatorFallbackOutcome>;
  putEvidence(threadId: ThreadId, text: string): Promise<CodeEvidenceReference>;
  /**
   * Hand the host one image for a thread's next turn. The host answers with
   * the reference a `start-provider-turn` names by id; nothing about the
   * bytes is decided here.
   */
  putAttachment(input: {
    readonly threadId: ThreadId;
    readonly attachmentId: CheckoutAttachmentId;
    readonly displayName: string;
    readonly mediaType: CheckoutAttachmentMediaType;
    readonly bytes: Uint8Array;
  }): Promise<CheckoutAttachmentReference>;
  /** Drop a staged image the composer no longer carries. */
  discardAttachment(threadId: ThreadId, attachmentId: CheckoutAttachmentId): Promise<void>;
  /** The bytes of an image a turn sent, verified against its journalled digest. */
  attachment(
    threadId: ThreadId,
    reference: CheckoutAttachmentReference,
  ): Promise<{ readonly bytes: Uint8Array; readonly mediaType: CheckoutAttachmentMediaType }>;
  content(contentId: CodeEvidenceContentId): Promise<Uint8Array>;
  operationContent(
    threadId: ThreadId,
    operationId: CodeOperationId,
    contentId: CodeEvidenceContentId,
    signal?: AbortSignal,
  ): Promise<Uint8Array>;
  operationContents?(
    input: CodeEvidenceBatchRequest,
    signal?: AbortSignal,
  ): Promise<CodeEvidenceBatchResponse>;
  save(input: CodeFileSave): Promise<CodeFileSaveResult>;
  /**
   * Open a confined file for the editor surface. The host resolves the root
   * and answers with the strict open envelope; the result's content reference
   * is fetched separately through `content`.
   */
  openFile(
    threadId: ThreadId,
    checkoutId: CodeCheckoutId,
    relativePath: CodeRelativePath,
  ): Promise<CodeFileOpenResult>;
  /**
   * Open a path a reply cited, as the reply wrote it. The host answers with a
   * checkout-relative path for `openFile`, or a read-only file elsewhere on
   * the host whose text is fetched through `content`, or why it refused.
   * Optional because only the checkout thread surfaces carry it.
   */
  openCitedFile?(
    threadId: ThreadId,
    checkoutId: CodeCheckoutId,
    path: string,
  ): Promise<CodeCitedFileResult>;
  /**
   * The repository tests the host discovered for a thread's checkout.
   *
   * Optional because it is a capability of the surface rather than of every
   * `CheckoutThreadClient` composite the app builds: a caller that does not have it
   * renders no test definitions rather than inventing any.
   */
  listTests?(threadId: ThreadId, checkoutId: CodeCheckoutId): Promise<CodeRepositoryTestListing>;
  /**
   * The newest repository test result the host still holds for a checkout.
   *
   * Optional like `listTests`: a caller without it renders no remembered
   * result rather than inventing one.
   */
  readTestStatus?(
    threadId: ThreadId,
    checkoutId: CodeCheckoutId,
    signal?: AbortSignal,
  ): Promise<CodeRepositoryTestStatus>;
  /**
   * Tell the host's language server what the editor holds open: `open` names
   * a checkout-relative path and answers with the file reference later
   * requests use. Refusals and waits are answers, not failures.
   *
   * Optional like `listTests`: an editor without it shows no language state
   * and keeps Monaco's own single-file services.
   */
  syncLanguageDocument?(
    request: CodeLanguageDocumentRequest,
    signal?: AbortSignal,
  ): Promise<CodeLanguageDocumentResult>;
  /** Bounded language reads for a document this thread has open. */
  readLanguage?(
    request: CodeLanguageReadRequest,
    signal?: AbortSignal,
  ): Promise<CodeLanguageReadResult>;
  /**
   * The person at a local window approves the server that would read this
   * file to run the repository's tooling, after the host answered
   * `approval-required`. The host refuses it from a paired device.
   */
  approveLanguageServer?(request: CodeLanguageApprovalRequest): Promise<CodeLanguageApprovalResult>;
  subscribe(
    threadId: ThreadId,
    afterSequence: number,
    signal: AbortSignal,
  ): AsyncIterable<CheckoutThreadEventFrame>;
  subscribeOperation(
    threadId: ThreadId,
    operationId: CodeOperationId,
    afterCursor: number,
    signal: AbortSignal,
  ): AsyncIterable<CodeOperationStreamFrame>;
}

export class CheckoutThreadClientFailure extends Error {
  readonly category: CheckoutThreadFailure["category"];
  /** The HTTP status when the host answered one the client reads as more than a category. */
  readonly status: number | undefined;

  constructor(failure: CheckoutThreadFailure, status?: number) {
    super(threadFailureWords(failure.message));
    this.name = "CheckoutThreadClientFailure";
    this.category = failure.category;
    this.status = status;
  }
}

export class CheckoutThreadClientSnapshotRequiredError extends Error {
  readonly code = "snapshot-required";
  readonly reload = true;
  readonly threadId: ThreadId;
  readonly afterSequence: number;
  readonly receivedSequence: number;

  constructor(threadId: ThreadId, afterSequence: number, receivedSequence: number) {
    super("Some updates are missing. Reload the thread.");
    this.name = "CheckoutThreadClientSnapshotRequiredError";
    this.threadId = threadId;
    this.afterSequence = afterSequence;
    this.receivedSequence = receivedSequence;
  }
}

// PR list, review and watch schemas are only needed when the client reads or changes a PR.
const loadPullRequestContracts = () =>
  import("@octant/contracts/code-project-pull-requests").catch(pullRequestControlsUnavailable);
const loadPullRequestSwitchContracts = () =>
  import("@octant/contracts/code-project-pull-request-switches").catch(
    pullRequestControlsUnavailable,
  );

function pullRequestControlsUnavailable(): never {
  throw new PullRequestControlsUnavailableError();
}

export class PullRequestControlsUnavailableError extends CheckoutThreadClientFailure {
  constructor() {
    super({
      category: "unavailable",
      message:
        "Pull request controls could not load. Reload the page in your browser, or quit and reopen the Octant desktop app.",
    });
  }
}

export function createCheckoutThreadClient(
  options: CheckoutThreadClientOptions,
): CheckoutThreadClient {
  const fetch = bindFetchPort(options.fetch);
  validateLoopbackBaseUrl(options.baseUrl);
  const headers = { "x-octant-window-capability": options.windowCapability };
  const lists = new ListReader(CheckoutThreadNavigation, fetch);
  /** False once this host has refused the cleaned-up worktree query, so later reads send one request. */
  let hostReadsWorktreeCleanup = true;
  /** False once this host has refused the approval-answers word, so later reads send one request. */
  let hostReadsApprovalAnswers = true;
  /** False once an older host answers 404 to the batch open follow-ups read. */
  let hostListsOpenFollowUps = true;
  /**
   * A read that carries approvals, saying this client shows what each can be
   * answered with, which an older client's strict decoder would refuse.
   */
  const readWithApprovalAnswers = async (url: URL, init: RequestInit): Promise<Response> => {
    if (!hostReadsApprovalAnswers) return requestRaw(fetch, url.toString(), init);
    const asking = new URL(url);
    asking.searchParams.set("reads", APPROVAL_ANSWERS_READ);
    const response = await requestRaw(fetch, asking.toString(), init);
    // A host built before the word answers 400 to a query it does not know.
    // A 400 the plain read shares is a real one and is shown as it is.
    if (response.status !== 400) return response;
    await response.body?.cancel().catch(() => undefined);
    const plain = await requestRaw(fetch, url.toString(), init);
    if (plain.ok) hostReadsApprovalAnswers = false;
    return plain;
  };
  const mergeRequest = <T>(path: string, body: string, decode: (value: unknown) => T) =>
    request(
      fetch,
      new URL(path, options.baseUrl).toString(),
      { method: "POST", headers: { ...headers, "content-type": "application/json" }, body },
      decode,
    );
  return {
    ...createProjectHookClient(options),
    ...(options.threadEvents === "poll" ? { threadEvents: "poll" as const } : {}),
    providerCloudSessions: createProviderCloudSessionClient(options),
    ...(options.windowCapability === "" ? {} : { repoLessonNotes: true as const }),
    bootstrap() {
      return request(
        fetch,
        new URL("/api/code/bootstrap", options.baseUrl).toString(),
        { method: "GET", headers },
        decodeBootstrap,
      );
    },
    readCodeToolchains(signal) {
      return request(
        fetch,
        new URL("/api/code/toolchains", options.baseUrl).toString(),
        { method: "GET", headers, ...(signal === undefined ? {} : { signal }) },
        decodeHostAnswer(CodeToolchainInventory),
      );
    },
    navigation() {
      return lists.navigation(
        new URL("/api/code/navigation", options.baseUrl),
        (url) => requestRaw(fetch, url, { method: "GET", headers }),
        readJsonAnswer,
        disconnected,
      );
    },
    archivedThreads(page) {
      const url = new URL("/api/code/archived", options.baseUrl);
      if (page?.limit !== undefined) url.searchParams.set("limit", String(page.limit));
      if (page?.before !== undefined) url.searchParams.set("before", page.before);
      return request(
        fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(CheckoutArchivedThreads),
      );
    },
    searchTranscript(query) {
      const url = new URL("/api/code/transcript-search", options.baseUrl);
      url.searchParams.set("q", query);
      return request(
        fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(CheckoutTranscriptSearch),
      );
    },
    async thread(threadId, signal) {
      const path = `/api/code/threads/${encodeURIComponent(threadId)}`;
      const init = { method: "GET", headers, ...(signal === undefined ? {} : { signal }) };
      if (hostReadsWorktreeCleanup) {
        // Says this client reads the cleaned-up worktree field, which an older
        // client's strict view decoder would refuse.
        const response = await requestRaw(
          fetch,
          new URL(`${path}?reads=worktree-cleanup`, options.baseUrl).toString(),
          init,
        );
        // A host built before the query answers 400 to any query. A 400 that
        // the plain read shares is a real one and is shown as it is.
        if (response.status !== 400) return readJsonAnswer(response, decodeThreadView);
        await response.body?.cancel().catch(() => undefined);
        const plain = await requestRaw(fetch, new URL(path, options.baseUrl).toString(), init);
        if (plain.ok) hostReadsWorktreeCleanup = false;
        return readJsonAnswer(plain, decodeThreadView);
      }
      return request(fetch, new URL(path, options.baseUrl).toString(), init, decodeThreadView);
    },
    async execute(command, signal, onWorktreeProgress) {
      let validated: CheckoutThreadCommand;
      try {
        validated = decodeCheckoutThreadCommand(command);
      } catch {
        throw invalidCommand();
      }
      const progress =
        validated.kind === THREAD_COMMAND.checkout.createManaged ? onWorktreeProgress : undefined;
      const readWorktreeCreation =
        progress === undefined ? undefined : (await import("./codeWorktreeCreationStream")).default;
      const response = await requestRaw(
        fetch,
        new URL(THREAD_COMMAND_PATH.checkout, options.baseUrl).toString(),
        {
          method: "POST",
          headers: {
            ...headers,
            "content-type": "application/json",
            ...(progress === undefined ? {} : { accept: "application/x-ndjson" }),
          },
          body: serializeThreadCommand(validated),
          ...(signal === undefined ? {} : { signal }),
        },
      );
      if (
        readWorktreeCreation !== undefined &&
        progress !== undefined &&
        validated.kind === THREAD_COMMAND.checkout.createManaged &&
        response.ok &&
        response.headers.get("content-type")?.split(";", 1)[0] === "application/x-ndjson"
      ) {
        const frame = await readWorktreeCreation(
          response,
          validated.threadId,
          progress,
          MAX_CODE_NDJSON_LINE_BYTES,
        ).catch(() => {
          throw malformedResponse();
        });
        if (frame.kind === "failure") throw new CheckoutThreadClientFailure(frame.failure);
        return frame.result;
      }
      return readJsonAnswer(response, decodeHostAnswer(CheckoutThreadCommandResult));
    },
    async executeOperation(command, signal) {
      let validated: CodeOperationCommand;
      try {
        validated = decodeCodeOperationCommand(command);
      } catch {
        throw invalidCommand();
      }
      return sendWithTypedClaim(
        validated,
        (sent) =>
          request(
            fetch,
            new URL(THREAD_COMMAND_PATH.checkout, options.baseUrl).toString(),
            {
              method: "POST",
              headers: { ...headers, "content-type": "application/json" },
              body: serializeThreadCommand(sent),
              ...(signal === undefined ? {} : { signal }),
            },
            (value) => {
              const result = decodeHostAnswer(CodeOperationResult)(value);
              if (result.operationId !== validated.operationId)
                throw new Error("operation mismatch");
              return result;
            },
          ),
        (error) => error instanceof CheckoutThreadClientFailure && error.category === "invalid",
      );
    },
    async inspectTerminal(input) {
      let validated: CodeTerminalInspectionRequest;
      try {
        validated = decodeCodeTerminalInspectionRequest(input);
      } catch {
        throw invalidCommand();
      }
      return request(
        fetch,
        new URL("/api/code/terminals/inspect", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(CodeTerminalInspection),
      );
    },
    watchTerminal(input, signal) {
      let validated: CodeTerminalLiveRequest;
      try {
        validated = decodeCodeTerminalLiveRequest(input);
      } catch {
        return rejectedFrames<CodeTerminalLiveFrame>(invalidCommand());
      }
      const url = new URL("/api/code/terminals/live", options.baseUrl);
      url.searchParams.set("threadId", String(validated.threadId));
      url.searchParams.set("checkoutId", String(validated.checkoutId));
      url.searchParams.set("terminalId", String(validated.terminalId));
      if (validated.afterCharacters !== undefined) {
        url.searchParams.set("afterCharacters", String(validated.afterCharacters));
      }
      if (validated.operationId !== undefined) {
        url.searchParams.set("operationId", String(validated.operationId));
      }
      if (validated.replayLines !== undefined) {
        url.searchParams.set("replayLines", String(validated.replayLines));
      }
      return parseTerminalLiveFrames(
        requestRaw(fetch, url.toString(), { method: "GET", headers, signal }),
        validated.terminalId,
        signal,
      );
    },
    async branchConflicts(query, signal) {
      const { CodeBranchConflicts, decodeCodeBranchConflictQuery } =
        await import("@octant/contracts/code-branch-preview");
      return request(
        fetch,
        new URL("/api/code/board/branch-conflicts", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(decodeCodeBranchConflictQuery(query)),
          ...(signal === undefined ? {} : { signal }),
        },
        decodeHostAnswer(CodeBranchConflicts),
      );
    },
    async previewBranches(query, signal) {
      const { CodeBranchPreview, decodeCodeBranchPreviewQuery } =
        await import("@octant/contracts/code-branch-preview");
      return request(
        fetch,
        new URL("/api/code/board/branch-preview", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(decodeCodeBranchPreviewQuery(query)),
          ...(signal === undefined ? {} : { signal }),
        },
        decodeHostAnswer(CodeBranchPreview),
      );
    },
    async queryBoard(query) {
      let validated: CodeBoardQuery;
      try {
        validated = decodeCodeBoardQuery(query);
      } catch {
        throw invalidBoardQuery();
      }
      return request(
        fetch,
        new URL("/api/code/board", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(CodeBoardView),
      );
    },
    async queryProjectPullRequests(query) {
      const { decodeCodeProjectPullRequestQuery, CodeProjectPullRequestView } =
        await loadPullRequestContracts();
      let validated: CodeProjectPullRequestQuery;
      try {
        validated = decodeCodeProjectPullRequestQuery(query);
      } catch {
        throw invalidProjectPullRequestQuery();
      }
      return request(
        fetch,
        new URL("/api/code/project-pull-requests", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(CodeProjectPullRequestView),
      );
    },
    async refreshProjectPullRequests(command) {
      const { decodeCodeProjectPullRequestRefreshCommand, CodeProjectPullRequestView } =
        await loadPullRequestContracts();
      let validated: CodeProjectPullRequestRefreshCommand;
      try {
        validated = decodeCodeProjectPullRequestRefreshCommand(command);
      } catch {
        throw invalidProjectPullRequestRefresh();
      }
      return request(
        fetch,
        new URL("/api/code/project-pull-requests/refresh", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(CodeProjectPullRequestView),
      );
    },
    async queryProjectPullRequestDetail(query) {
      const { decodeCodeProjectPullRequestDetailQuery, CodeProjectPullRequestDetailView } =
        await loadPullRequestContracts();
      let validated: CodeProjectPullRequestDetailQuery;
      try {
        validated = decodeCodeProjectPullRequestDetailQuery(query);
      } catch {
        throw invalidProjectPullRequestDetailQuery();
      }
      return request(
        fetch,
        new URL("/api/code/project-pull-requests/detail", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(CodeProjectPullRequestDetailView),
      );
    },
    async refreshProjectPullRequestDetail(command) {
      const { decodeCodeProjectPullRequestDetailRefreshCommand, CodeProjectPullRequestDetailView } =
        await loadPullRequestContracts();
      let validated: CodeProjectPullRequestDetailRefreshCommand;
      try {
        validated = decodeCodeProjectPullRequestDetailRefreshCommand(command);
      } catch {
        throw invalidProjectPullRequestDetailRefresh();
      }
      return request(
        fetch,
        new URL("/api/code/project-pull-requests/detail/refresh", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(CodeProjectPullRequestDetailView),
      );
    },
    async mergeProjectPullRequest(command) {
      const { decodeCodeProjectPullRequestMergeCommand, CodeProjectPullRequestMergeOutcome } =
        await loadPullRequestContracts();
      let validated: CodeProjectPullRequestMergeCommand;
      try {
        validated = decodeCodeProjectPullRequestMergeCommand(command);
      } catch {
        throw invalidProjectPullRequestMerge();
      }
      return mergeRequest(
        "/api/code/project-pull-requests/merge",
        JSON.stringify(validated),
        decodeHostAnswer(CodeProjectPullRequestMergeOutcome),
      );
    },
    async mergeProjectPullRequestStack(command) {
      const {
        decodeCodeProjectPullRequestStackMergeCommand,
        CodeProjectPullRequestStackMergeOutcome,
      } = await loadPullRequestContracts();
      let validated: CodeProjectPullRequestStackMergeCommand;
      try {
        validated = decodeCodeProjectPullRequestStackMergeCommand(command);
      } catch {
        throw invalidProjectPullRequestMerge();
      }
      return mergeRequest(
        "/api/code/project-pull-requests/merge-stack",
        JSON.stringify(validated),
        decodeHostAnswer(CodeProjectPullRequestStackMergeOutcome),
      );
    },
    async rebaseProjectPullRequestStack(command) {
      const {
        decodeCodeProjectPullRequestStackRebaseCommand,
        CodeProjectPullRequestStackRebaseOutcome,
      } = await loadPullRequestContracts();
      let validated: CodeProjectPullRequestStackRebaseCommand;
      try {
        validated = decodeCodeProjectPullRequestStackRebaseCommand(command);
      } catch {
        throw invalidProjectPullRequestAction();
      }
      return request(
        fetch,
        new URL("/api/code/project-pull-requests/rebase-stack", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(CodeProjectPullRequestStackRebaseOutcome),
      );
    },
    async actOnProjectPullRequest(command) {
      const { decodeCodeProjectPullRequestActionCommand, CodeProjectPullRequestActionOutcome } =
        await loadPullRequestContracts();
      let validated: CodeProjectPullRequestActionCommand;
      try {
        validated = decodeCodeProjectPullRequestActionCommand(command);
      } catch {
        throw invalidProjectPullRequestAction();
      }
      return request(
        fetch,
        new URL("/api/code/project-pull-requests/actions", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(CodeProjectPullRequestActionOutcome),
      );
    },
    async readProjectPullRequestActionContext(query) {
      const {
        decodeCodeProjectPullRequestActionContextQuery,
        CodeProjectPullRequestActionContext,
      } = await loadPullRequestContracts();
      let validated: CodeProjectPullRequestActionContextQuery;
      try {
        validated = decodeCodeProjectPullRequestActionContextQuery(query);
      } catch {
        throw invalidProjectPullRequestAction();
      }
      return request(
        fetch,
        new URL("/api/code/project-pull-requests/action-context", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(CodeProjectPullRequestActionContext),
      );
    },
    async queryProjectPullRequestSwitches(target) {
      const {
        decodeCodeProjectPullRequestSwitchTarget,
        decodeCodeProjectPullRequestMergeWhenReadyCommand,
        CodeProjectPullRequestSwitchesView,
      } = await loadPullRequestSwitchContracts();
      let validated: CodeProjectPullRequestSwitchTarget | CodeProjectPullRequestForgeTarget;
      try {
        // A GitLab merge request is named as Merge when ready names it, by its
        // forge and whole path; without a forge the target is GitHub's.
        validated =
          "forge" in target
            ? decodeCodeProjectPullRequestMergeWhenReadyCommand({ kind: "disable", target }).target
            : decodeCodeProjectPullRequestSwitchTarget(target);
      } catch {
        throw invalidProjectPullRequestSwitch();
      }
      return request(
        fetch,
        new URL("/api/code/project-pull-requests/switches", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(CodeProjectPullRequestSwitchesView),
      );
    },
    async setProjectPullRequestMergeWhenReady(command) {
      const {
        decodeCodeProjectPullRequestMergeWhenReadyCommand,
        CodeProjectPullRequestSwitchOutcome,
      } = await loadPullRequestSwitchContracts();
      let validated: CodeProjectPullRequestMergeWhenReadyCommand;
      try {
        validated = decodeCodeProjectPullRequestMergeWhenReadyCommand(command);
      } catch {
        throw invalidProjectPullRequestSwitch();
      }
      return mergeRequest(
        "/api/code/project-pull-requests/merge-when-ready",
        JSON.stringify(validated),
        decodeHostAnswer(CodeProjectPullRequestSwitchOutcome),
      );
    },
    async setProjectPullRequestAutoFix(command) {
      const { decodeCodeProjectPullRequestAutoFixCommand, CodeProjectPullRequestSwitchOutcome } =
        await loadPullRequestSwitchContracts();
      let validated: CodeProjectPullRequestAutoFixCommand;
      try {
        validated = decodeCodeProjectPullRequestAutoFixCommand(command);
      } catch {
        throw invalidProjectPullRequestSwitch();
      }
      return request(
        fetch,
        new URL("/api/code/project-pull-requests/auto-fix", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(CodeProjectPullRequestSwitchOutcome),
      );
    },
    async noteComposerActivity(threadId) {
      let validated: { readonly threadId: ThreadId };
      try {
        validated = { threadId: decodeThreadId(threadId) };
      } catch {
        throw invalidProjectPullRequestSwitch();
      }
      const response = await requestRaw(
        fetch,
        new URL("/api/code/composer-activity", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
      );
      if (!response.ok) await rejectFailure(response);
    },
    async readHomeActivity(query) {
      let validated: ActivityQuery;
      try {
        validated = decodeActivityQuery(query);
      } catch {
        throw invalidCommand();
      }
      return request(
        fetch,
        new URL("/api/code/home-activity", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(encodeActivityQuery(validated)),
        },
        decodeHostAnswer(ActivityView),
      );
    },
    readBranchesToPush(signal) {
      return request(
        fetch,
        new URL("/api/code/branches-to-push", options.baseUrl).toString(),
        { method: "GET", headers, ...(signal === undefined ? {} : { signal }) },
        decodeHostAnswer(CodeBranchesToPushView),
      );
    },
    async listOpenFollowUps(signal) {
      if (!hostListsOpenFollowUps) return undefined;
      const response = await requestRaw(
        fetch,
        new URL("/api/code/follow-ups", options.baseUrl).toString(),
        { method: "GET", headers, ...(signal === undefined ? {} : { signal }) },
      );
      if (response.status === 404) {
        await response.body?.cancel().catch(() => undefined);
        hostListsOpenFollowUps = false;
        return undefined;
      }
      return readJsonAnswer(response, decodeHostAnswer(CheckoutThreadOpenFollowUps));
    },
    readFollowUp(threadId) {
      try {
        decodeThreadId(threadId);
      } catch {
        throw invalidCommand();
      }
      return request(
        fetch,
        new URL(
          `/api/code/threads/${encodeURIComponent(threadId)}/follow-up`,
          options.baseUrl,
        ).toString(),
        { method: "GET", headers },
        decodeHostAnswer(CheckoutThreadFollowUpView),
      );
    },
    async executeFollowUp(command) {
      let validated: CodeFollowUpCommand;
      try {
        validated = decodeCodeFollowUpCommand(command);
      } catch {
        throw invalidCommand();
      }
      return request(
        fetch,
        new URL(
          `/api/code/threads/${encodeURIComponent(validated.threadId)}/follow-up`,
          options.baseUrl,
        ).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: serializeThreadCommand(validated),
        },
        decodeHostAnswer(CheckoutThreadFollowUpUpdated),
      );
    },
    readPlanner(projectId) {
      let validated: ProjectId;
      try {
        validated = decodeProjectId(projectId);
      } catch {
        throw invalidCommand();
      }
      return request(
        fetch,
        new URL(
          `/api/code/planner/${encodeURIComponent(String(validated))}`,
          options.baseUrl,
        ).toString(),
        { method: "GET", headers },
        decodeHostAnswer(CodePlannerView),
      );
    },
    async executePlanner(command) {
      let validated: CodePlannerCommand;
      try {
        validated = decodeCodePlannerCommand(command);
      } catch {
        throw invalidCommand();
      }
      return request(
        fetch,
        new URL("/api/code/planner/commands", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(CodePlannerCommandOutcome),
      );
    },
    async executePlannerProposal(command) {
      let validated: CodePlannerProposalCommand;
      try {
        validated = decodeCodePlannerProposalCommand(command);
      } catch {
        throw invalidCommand();
      }
      return request(
        fetch,
        new URL("/api/code/planner/proposals/commands", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: serializeThreadCommand(validated),
        },
        decodeHostAnswer(CodePlannerProposalOutcome),
      );
    },
    readCoordinatorGraph(coordinatorThreadId, signal) {
      let validated: ThreadId;
      try {
        validated = decodeThreadId(coordinatorThreadId);
      } catch {
        throw invalidCommand();
      }
      const url = new URL("/api/code/coordinator/graph", options.baseUrl);
      url.searchParams.set("coordinatorThreadId", String(validated));
      return request(
        fetch,
        url.toString(),
        {
          method: "GET",
          headers,
          ...(signal === undefined ? {} : { signal }),
        },
        decodeHostAnswer(CoordinatorWorkspaceGraphSnapshot),
      );
    },
    async executeCoordinatorFallback(command) {
      let validated: CoordinatorFallbackCommand;
      try {
        validated = decodeCoordinatorFallbackCommand(command);
      } catch {
        throw invalidCommand();
      }
      return request(
        fetch,
        new URL("/api/code/coordinator/fallback/commands", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(CoordinatorFallbackOutcome),
      );
    },
    async conversation(threadId, afterCursor, limit, signal) {
      try {
        decodeThreadId(threadId);
        if (
          !Number.isSafeInteger(afterCursor) ||
          afterCursor < 0 ||
          !Number.isSafeInteger(limit) ||
          limit < 1 ||
          limit > MAX_CHECKOUT_CONVERSATION_PAGE_SIZE
        ) {
          throw new Error("invalid page");
        }
      } catch {
        throw invalidCommand();
      }
      const url = new URL(
        `/api/code/threads/${encodeURIComponent(threadId)}/conversation`,
        options.baseUrl,
      );
      url.searchParams.set("afterCursor", String(afterCursor));
      url.searchParams.set("limit", String(limit));
      return readJsonAnswer(
        await readWithApprovalAnswers(url, {
          method: "GET",
          headers,
          ...(signal === undefined ? {} : { signal }),
        }),
        decodeHostAnswer(CheckoutConversationPage),
      );
    },
    async conversationWindow(threadId, windowRequest, signal) {
      let validated: CheckoutConversationWindowRequest;
      try {
        decodeThreadId(threadId);
        validated = decodeCodeConversationWindowRequest(windowRequest);
      } catch {
        throw invalidCommand();
      }
      const url = new URL(
        `/api/code/threads/${encodeURIComponent(threadId)}/conversation/window`,
        options.baseUrl,
      );
      url.searchParams.set("limit", String(validated.limit));
      if (validated.before !== undefined) url.searchParams.set("before", validated.before);
      if (validated.through !== undefined) url.searchParams.set("through", validated.through);
      const response = await readWithApprovalAnswers(url, {
        method: "GET",
        headers,
        ...(signal === undefined ? {} : { signal }),
      });
      // An older host has no window route and answers its plain 404.
      if (response.status === 404) {
        throw new CheckoutThreadClientFailure(
          {
            category: "unsupported",
            message: "This host cannot load a section of the conversation.",
          },
          404,
        );
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw malformedResponse(response.ok ? undefined : response.status);
      }
      if (!response.ok) {
        let failure: CheckoutThreadFailure;
        try {
          failure = decodeHostAnswer(CheckoutThreadFailure)(body);
        } catch {
          throw malformedResponse(response.status);
        }
        throw new CheckoutThreadClientFailure(failure, response.status);
      }
      try {
        return decodeHostAnswer(CheckoutConversationWindow)(body);
      } catch {
        throw malformedResponse();
      }
    },
    async turnSteps(threadId, operationId, stepsRequest, signal) {
      let validated: CheckoutConversationTurnStepsRequest;
      try {
        decodeThreadId(threadId);
        decodeCodeOperationId(operationId);
        validated = decodeCheckoutConversationTurnStepsRequest(stepsRequest);
      } catch {
        throw invalidCommand();
      }
      const url = new URL(
        `/api/code/threads/${encodeURIComponent(threadId)}/operations/${encodeURIComponent(operationId)}/steps`,
        options.baseUrl,
      );
      url.searchParams.set("after", String(validated.after));
      url.searchParams.set("limit", String(validated.limit));
      const response = await requestRaw(fetch, url.toString(), {
        method: "GET",
        headers,
        ...(signal === undefined ? {} : { signal }),
      });
      // An older host has no steps route and answers its plain 404.
      if (response.status === 404) {
        throw new CheckoutThreadClientFailure(
          { category: "unsupported", message: "This host cannot show the steps in a turn." },
          404,
        );
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw malformedResponse(response.ok ? undefined : response.status);
      }
      if (!response.ok) {
        let failure: CheckoutThreadFailure;
        try {
          failure = decodeHostAnswer(CheckoutThreadFailure)(body);
        } catch {
          throw malformedResponse(response.status);
        }
        throw new CheckoutThreadClientFailure(failure, response.status);
      }
      try {
        return decodeHostAnswer(CheckoutConversationTurnSteps)(body);
      } catch {
        throw malformedResponse();
      }
    },
    async putEvidence(threadId, text) {
      try {
        decodeThreadId(threadId);
      } catch {
        throw invalidCommand();
      }
      const trimmed = text.trim();
      if (trimmed.length === 0) throw invalidCommand();
      const bytes = utf8Encoder.encode(text);
      if (bytes.byteLength > MAX_CODE_OPERATION_TEXT_BYTES) throw invalidCommand();
      const response = await requestRaw(
        fetch,
        new URL("/api/code/evidence", options.baseUrl).toString(),
        {
          method: "PUT",
          headers: {
            ...headers,
            "content-type": "text/plain; charset=utf-8",
            [THREAD_HEADERS.checkout.threadId]: String(threadId),
          },
          body: text,
        },
      );
      if (!response.ok) await rejectFailure(response);
      return decodeHostAnswer(CodeEvidenceReference)(await response.json());
    },
    async putAttachment(input) {
      try {
        decodeThreadId(input.threadId);
        decodeCheckoutAttachmentId(input.attachmentId);
        decodeCheckoutAttachmentMediaType(input.mediaType);
      } catch {
        throw invalidCommand();
      }
      if (input.bytes.byteLength === 0 || input.bytes.byteLength > MAX_CHECKOUT_ATTACHMENT_BYTES) {
        throw invalidCommand();
      }
      if (input.displayName.trim().length === 0) throw invalidCommand();
      const response = await requestRaw(
        fetch,
        new URL("/api/code/attachments", options.baseUrl).toString(),
        {
          method: "PUT",
          headers: {
            ...headers,
            "content-type": input.mediaType,
            [THREAD_HEADERS.checkout.threadId]: String(input.threadId),
            [THREAD_HEADERS.checkout.attachmentId]: String(input.attachmentId),
            [THREAD_HEADERS.checkout.displayName]: encodeURIComponent(input.displayName),
          },
          body: input.bytes as unknown as BodyInit,
        },
      );
      if (!response.ok) await rejectFailure(response);
      return decodeHostAnswer(CheckoutAttachmentReference)(await response.json());
    },
    async discardAttachment(threadId, attachmentId) {
      const url = attachmentUrl(options.baseUrl, threadId, attachmentId);
      const response = await requestRaw(fetch, url.toString(), { method: "DELETE", headers });
      if (!response.ok) await rejectFailure(response);
    },
    async attachment(threadId, reference) {
      const url = attachmentUrl(options.baseUrl, threadId, reference.attachmentId);
      url.searchParams.set("mediaType", reference.mediaType);
      url.searchParams.set("byteLength", String(reference.byteLength));
      url.searchParams.set("digest", reference.digest);
      const response = await requestRaw(fetch, url.toString(), { method: "GET", headers });
      if (!response.ok) await rejectFailure(response);
      return {
        bytes: new Uint8Array(await response.arrayBuffer()),
        mediaType: reference.mediaType,
      };
    },
    async content(contentId) {
      try {
        decodeCodeEvidenceContentId(contentId);
      } catch {
        throw invalidContent();
      }
      return readVerifiedContent(
        fetch,
        new URL(`/api/code/content/${encodeURIComponent(contentId)}`, options.baseUrl).toString(),
        headers,
      );
    },
    async operationContent(threadId, operationId, contentId, signal) {
      try {
        decodeThreadId(threadId);
        decodeCodeOperationId(operationId);
        decodeCodeEvidenceContentId(contentId);
      } catch {
        throw invalidContent();
      }
      return readVerifiedContent(
        fetch,
        new URL(
          `/api/code/threads/${encodeURIComponent(threadId)}/operations/${encodeURIComponent(operationId)}/evidence/${encodeURIComponent(contentId)}`,
          options.baseUrl,
        ).toString(),
        headers,
        signal,
      );
    },
    async operationContents(input, signal) {
      let validated: CodeEvidenceBatchRequest;
      try {
        validated = decodeCodeEvidenceBatchRequest(input);
      } catch {
        throw invalidContent();
      }
      return request(
        fetch,
        new URL("/api/code/evidence/batch", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
          ...(signal === undefined ? {} : { signal }),
        },
        decodeHostAnswer(CodeEvidenceBatchResponse),
      );
    },
    async readChangesSinceMessage(input, signal) {
      const { decodeCodeChangesSinceMessageQuery, CodeChangesSinceMessageResult } =
        await import("@octant/contracts/code-changes-since-message");
      return request(
        fetch,
        new URL("/api/code/git/changes-since-message", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(decodeCodeChangesSinceMessageQuery(input)),
          ...(signal === undefined ? {} : { signal }),
        },
        decodeHostAnswer(CodeChangesSinceMessageResult),
      );
    },
    async readLineAttribution(input, signal) {
      const query = decodeCodeLineAttributionQuery(input);
      const url = new URL("/api/code/files/line-attribution", options.baseUrl);
      url.searchParams.set("query", JSON.stringify(query));
      return request(
        fetch,
        url.toString(),
        { headers, ...(signal === undefined ? {} : { signal }) },
        decodeHostAnswer(CodeLineAttributionResult),
      );
    },
    async readProviderFileReview(input, signal) {
      const { decodeCodeProviderFileReviewRequest, CodeProviderFileReviewRead } =
        await import("@octant/contracts/code-provider-file-review");
      const validated = decodeCodeProviderFileReviewRequest(input);
      return request(
        fetch,
        new URL("/api/code/provider-file-review", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
          ...(signal === undefined ? {} : { signal }),
        },
        decodeHostAnswer(CodeProviderFileReviewRead),
      );
    },
    async decideProviderFileReview(input, signal) {
      const [{ decodeCodeProviderFileReviewDecisionRequest }, { ProviderFileReviewDecision }] =
        await Promise.all([
          import("@octant/contracts/code-provider-file-review"),
          import("@octant/contracts/provider-file-review"),
        ]);
      const validated = decodeCodeProviderFileReviewDecisionRequest(input);
      return request(
        fetch,
        new URL("/api/code/provider-file-review", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
          ...(signal === undefined ? {} : { signal }),
        },
        decodeHostAnswer(ProviderFileReviewDecision),
      );
    },
    async save(input) {
      const bytes = validSave(input);
      if (bytes === undefined) throw invalidSave();
      const response = await requestRaw(
        fetch,
        new URL("/api/code/files/content", options.baseUrl).toString(),
        {
          method: "PUT",
          headers: {
            ...headers,
            "content-type": "text/plain; charset=utf-8",
            [THREAD_HEADERS.checkout.threadId]: String(input.threadId),
            "x-octant-code-checkout-id": String(input.checkoutId),
            "x-octant-code-relative-path": encodeURIComponent(input.path),
            "x-octant-code-file-device": input.expectedIdentity.device,
            "x-octant-code-file-inode": input.expectedIdentity.inode,
            "x-octant-code-expected-digest": input.expectedDigest,
          },
          body: bytes as unknown as BodyInit,
        },
      );
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw malformedResponse(response.ok ? undefined : response.status);
      }
      if (!response.ok) {
        try {
          throw new CheckoutThreadClientFailure(
            decodeHostAnswer(CheckoutThreadFailure)(body),
            response.status,
          );
        } catch (error) {
          if (error instanceof CheckoutThreadClientFailure) throw error;
          throw malformedResponse(response.status);
        }
      }
      const result = decodeSaveResponse(body);
      if (result === undefined) throw malformedResponse();
      return result;
    },
    async openFile(threadId, checkoutId, relativePath) {
      try {
        decodeThreadId(threadId);
        decodeCodeCheckoutId(checkoutId);
        decodeCodeProjectFilePath(relativePath);
      } catch {
        throw invalidCommand();
      }
      const url = new URL("/api/code/files/open", options.baseUrl);
      url.searchParams.set("threadId", String(threadId));
      url.searchParams.set("checkoutId", String(checkoutId));
      url.searchParams.set("path", String(relativePath));
      return request(
        fetch,
        url.toString(),
        { method: "GET", headers },
        (value) => decodeHostAnswer(CodeFileOpenResultEnvelope)(value).result,
      );
    },
    async openCitedFile(threadId, checkoutId, path) {
      try {
        decodeThreadId(threadId);
        decodeCodeCheckoutId(checkoutId);
      } catch {
        throw invalidCommand();
      }
      if (path.trim() === "" || path.length > MAX_CODE_CITED_FILE_PATH_LENGTH) {
        throw invalidCommand();
      }
      const url = new URL("/api/code/files/cited", options.baseUrl);
      url.searchParams.set("threadId", String(threadId));
      url.searchParams.set("checkoutId", String(checkoutId));
      url.searchParams.set("path", path);
      return request(
        fetch,
        url.toString(),
        { method: "GET", headers },
        (value) => decodeHostAnswer(CodeCitedFileResultEnvelope)(value).result,
      );
    },
    listTests(threadId, checkoutId) {
      try {
        decodeThreadId(threadId);
        decodeCodeCheckoutId(checkoutId);
      } catch {
        throw invalidCommand();
      }
      const url = new URL("/api/code/tests/listing", options.baseUrl);
      url.searchParams.set("threadId", String(threadId));
      url.searchParams.set("checkoutId", String(checkoutId));
      return request(
        fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(CodeRepositoryTestListing),
      );
    },
    async syncLanguageDocument(input, signal) {
      let validated: CodeLanguageDocumentRequest;
      try {
        validated = decodeCodeLanguageDocumentRequest(input);
      } catch {
        throw invalidCommand();
      }
      return request(
        fetch,
        new URL("/api/code/language/documents", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
          ...(signal === undefined ? {} : { signal }),
        },
        decodeHostAnswer(CodeLanguageDocumentResult),
      );
    },
    async approveLanguageServer(input) {
      let validated: CodeLanguageApprovalRequest;
      try {
        validated = decodeCodeLanguageApprovalRequest(input);
      } catch {
        throw invalidCommand();
      }
      return request(
        fetch,
        new URL("/api/code/language/approvals", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(CodeLanguageApprovalResult),
      );
    },
    async readLanguage(input, signal) {
      let validated: CodeLanguageReadRequest;
      try {
        validated = decodeCodeLanguageReadRequest(input);
      } catch {
        throw invalidCommand();
      }
      return request(
        fetch,
        new URL("/api/code/language/read", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
          ...(signal === undefined ? {} : { signal }),
        },
        decodeHostAnswer(CodeLanguageReadResult),
      );
    },
    readTestStatus(threadId, checkoutId, signal) {
      try {
        decodeThreadId(threadId);
        decodeCodeCheckoutId(checkoutId);
      } catch {
        throw invalidCommand();
      }
      const url = new URL("/api/code/tests/status", options.baseUrl);
      url.searchParams.set("threadId", String(threadId));
      url.searchParams.set("checkoutId", String(checkoutId));
      return request(
        fetch,
        url.toString(),
        { method: "GET", headers, ...(signal === undefined ? {} : { signal }) },
        decodeHostAnswer(CodeRepositoryTestStatus),
      );
    },
    subscribe(threadId, afterSequence, signal) {
      if (!validCursor(afterSequence)) return rejectedReplay(invalidCursor());
      const url = new URL(
        `/api/code/threads/${encodeURIComponent(threadId)}/events`,
        options.baseUrl,
      );
      url.searchParams.set("afterSequence", String(afterSequence));
      if (options.threadEvents === "poll") url.searchParams.set("wait", "0");
      return parseNdjsonFrames(
        requestRaw(fetch, url.toString(), { method: "GET", headers, signal }),
        threadId,
        afterSequence,
        signal,
      );
    },
    subscribeOperation(threadId, operationId, afterCursor, signal) {
      try {
        decodeThreadId(threadId);
        decodeCodeOperationId(operationId);
      } catch {
        return rejectedOperationReplay(invalidCursor());
      }
      if (!validCursor(afterCursor)) return rejectedOperationReplay(invalidCursor());
      const url = new URL(
        `/api/code/threads/${encodeURIComponent(threadId)}/operations/${encodeURIComponent(operationId)}/events`,
        options.baseUrl,
      );
      url.searchParams.set("afterCursor", String(afterCursor));
      return parseOperationNdjsonFrames(
        readWithApprovalAnswers(url, { method: "GET", headers, signal }),
        threadId,
        operationId,
        afterCursor,
        signal,
      );
    },
  };
}

function validateLoopbackBaseUrl(value: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Octant Code client requires a loopback base URL.");
  }
  const loopback =
    url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
  if (
    !loopback ||
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username !== "" ||
    url.password !== ""
  ) {
    throw new Error("Octant Code client requires a loopback base URL.");
  }
}

const utf8Encoder = new TextEncoder();

async function* parseNdjsonFrames(
  responsePromise: Promise<Response>,
  threadId: ThreadId,
  afterSequence: number,
  signal: AbortSignal,
): AsyncGenerator<CheckoutThreadEventFrame> {
  const response = await responsePromise;
  if (!response.ok) await rejectFailure(response);
  if (response.body === null) return;
  let lastSequence = afterSequence;
  let frameCount = 0;
  for await (const line of iterateNdjsonLines(response.body, {
    signal,
    maxLineBytes: MAX_CODE_NDJSON_LINE_BYTES,
    onLineTooLarge: malformedResponse,
  })) {
    if (line.length === 0) continue;
    const frame = decodeReplayLine(line, threadId, lastSequence);
    if (frame.sequence !== lastSequence + 1) {
      throw new CheckoutThreadClientSnapshotRequiredError(threadId, afterSequence, frame.sequence);
    }
    if (++frameCount > MAX_CODE_REPLAY_FRAMES) throw malformedResponse();
    lastSequence = frame.sequence;
    yield frame;
  }
}

async function* parseOperationNdjsonFrames(
  responsePromise: Promise<Response>,
  threadId: ThreadId,
  operationId: CodeOperationId,
  afterCursor: number,
  signal: AbortSignal,
): AsyncGenerator<CodeOperationStreamFrame> {
  const response = await responsePromise;
  if (!response.ok) {
    try {
      await rejectFailure(response);
    } catch (error) {
      if (error instanceof CheckoutThreadClientFailure && error.category === "stale") {
        throw new CheckoutThreadClientSnapshotRequiredError(threadId, afterCursor, afterCursor);
      }
      throw error;
    }
  }
  if (response.body === null) return;
  // The event schemas load with the first operation stream, not with the
  // window: the renderer's first load does not need them.
  let events: typeof import("@octant/contracts/code-operation-events");
  try {
    events = await import("@octant/contracts/code-operation-events");
  } catch (error) {
    await response.body.cancel().catch(() => undefined);
    throw error;
  }
  const decodeFrame = decodeHostAnswer(events.CodeOperationStreamFrame);
  let cursor = afterCursor;
  let frameCount = 0;
  for await (const line of iterateNdjsonLines(response.body, {
    signal,
    maxLineBytes: MAX_CODE_NDJSON_LINE_BYTES,
    onLineTooLarge: malformedResponse,
  })) {
    if (line.length === 0) continue;
    let frame: CodeOperationStreamFrame;
    try {
      frame = decodeFrame(JSON.parse(line));
    } catch {
      throw malformedResponse();
    }
    if (
      frame.threadId !== threadId ||
      frame.operationId !== operationId ||
      frame.cursor <= cursor
    ) {
      throw malformedResponse();
    }
    if (frame.cursor !== cursor + 1) {
      throw new CheckoutThreadClientSnapshotRequiredError(threadId, afterCursor, frame.cursor);
    }
    cursor = frame.cursor;
    if (++frameCount > MAX_CODE_REPLAY_FRAMES) throw malformedResponse();
    yield frame;
  }
}

async function* parseTerminalLiveFrames(
  responsePromise: Promise<Response>,
  terminalId: CodeTerminalLiveRequest["terminalId"],
  signal: AbortSignal,
): AsyncGenerator<CodeTerminalLiveFrame> {
  const response = await responsePromise;
  if (!response.ok) await rejectFailure(response);
  if (response.headers.get("content-type")?.split(";", 1)[0] !== "application/x-ndjson") {
    throw malformedResponse();
  }
  if (response.body === null) return;
  const decodeFrame = decodeHostAnswer(CodeTerminalLiveFrame);
  let lastCharacters = -1;
  try {
    for await (const line of iterateNdjsonLines(response.body, {
      signal,
      maxLineBytes: MAX_CODE_NDJSON_LINE_BYTES,
      onLineTooLarge: malformedResponse,
    })) {
      if (line.length === 0) continue;
      let frame: CodeTerminalLiveFrame;
      try {
        frame = decodeFrame(JSON.parse(line));
      } catch {
        throw malformedResponse();
      }
      // A frame for another shell, or one that moves the offset backwards without
      // replacing, would corrupt what the window holds; end the stream instead.
      if (
        String(frame.terminalId) !== String(terminalId) ||
        (!frame.replace && frame.characters < lastCharacters)
      ) {
        throw malformedResponse();
      }
      lastCharacters = frame.characters;
      yield frame;
    }
  } catch (error) {
    // A connection that drops mid-stream is an ordinary end of a live stream;
    // the caller resumes from the last offset it was given.
    if (error instanceof CheckoutThreadClientFailure) throw error;
  }
}

function rejectedFrames<T>(error: Error): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator]() {
      return { next: () => Promise.reject(error) };
    },
  };
}

function decodeReplayLine(
  line: string,
  threadId: ThreadId,
  lastSequence: number,
): CheckoutThreadEventFrame {
  let frame: CheckoutThreadEventFrame;
  try {
    frame = decodeHostAnswer(CheckoutThreadEventFrame)(JSON.parse(line));
  } catch {
    throw malformedResponse();
  }
  if (String(frame.threadId) !== String(threadId) || frame.sequence <= lastSequence) {
    throw malformedResponse();
  }
  return frame;
}

async function request<T>(
  fetch: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
  decode: (value: unknown) => T,
): Promise<T> {
  return readJsonAnswer(await requestRaw(fetch, url, init), decode);
}

async function readJsonAnswer<T>(response: Response, decode: (value: unknown) => T): Promise<T> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw malformedResponse(response.ok ? undefined : response.status);
  }
  if (!response.ok) {
    try {
      throw new CheckoutThreadClientFailure(
        decodeHostAnswer(CheckoutThreadFailure)(body),
        response.status,
      );
    } catch (error) {
      if (error instanceof CheckoutThreadClientFailure) throw error;
      throw malformedResponse(response.status);
    }
  }
  try {
    return decode(body);
  } catch {
    throw malformedResponse();
  }
}

async function requestRaw(
  fetch: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw disconnected();
  }
}

function disconnected(): CheckoutThreadClientFailure {
  return new CheckoutThreadClientFailure({
    category: "disconnected",
    message: "The thread service is unavailable.",
  });
}

async function readVerifiedContent(
  fetcher: typeof globalThis.fetch,
  url: string,
  headers: Readonly<Record<string, string>>,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const response = await requestRaw(fetcher, url, {
    method: "GET",
    headers,
    ...(signal === undefined ? {} : { signal }),
  });
  if (!response.ok) await rejectFailure(response);
  if (response.headers.get("content-type")?.split(";", 1)[0] !== "application/octet-stream") {
    throw malformedResponse();
  }
  const expectedLength = parseContentLength(response.headers.get("x-octant-content-length"));
  const expectedDigest = response.headers.get("x-octant-content-digest");
  if (
    expectedLength === undefined ||
    expectedLength > MAX_CODE_OPERATION_EVIDENCE_BYTES ||
    !validDigest(expectedDigest)
  ) {
    throw malformedResponse();
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch {
    throw malformedResponse();
  }
  if (bytes.byteLength !== expectedLength || (await sha256(bytes)) !== expectedDigest) {
    throw malformedResponse();
  }
  return bytes;
}

async function rejectFailure(response: Response): Promise<never> {
  let body: unknown;
  try {
    body = await response.json();
    throw new CheckoutThreadClientFailure(
      decodeHostAnswer(CheckoutThreadFailure)(body),
      response.status,
    );
  } catch (error) {
    if (error instanceof CheckoutThreadClientFailure) throw error;
    throw malformedResponse(response.status);
  }
}

function validSave(input: CodeFileSave): Uint8Array | undefined {
  try {
    decodeThreadId(input.threadId);
    decodeCodeCheckoutId(input.checkoutId);
    decodeCodeProjectFilePath(input.path);
  } catch {
    return undefined;
  }
  if (
    !validIdentity(input.expectedIdentity) ||
    !validDigest(input.expectedDigest) ||
    typeof input.text !== "string"
  ) {
    return undefined;
  }
  const bytes = utf8Encoder.encode(input.text);
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes) === input.text &&
    bytes.byteLength <= MAX_CODE_FILE_SAVE_BYTES
    ? bytes
    : undefined;
}

function decodeSaveResponse(value: unknown): CodeFileSaveResult | undefined {
  try {
    return decodeHostAnswer(CodeFileSaveResultEnvelope)(value).result;
  } catch {
    return undefined;
  }
}

function validIdentity(value: unknown): value is CodeFileIdentity {
  return (
    isRecord(value) &&
    exactKeys(value, ["device", "inode"]) &&
    typeof value.device === "string" &&
    value.device.length > 0 &&
    typeof value.inode === "string" &&
    value.inode.length > 0
  );
}

function validDigest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function parseContentLength(value: string | null): number | undefined {
  if (value === null || !/^(?:0|[1-9][0-9]*)$/.test(value)) return undefined;
  const length = Number(value);
  return Number.isSafeInteger(length) ? length : undefined;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const source = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  const digest = await crypto.subtle.digest("SHA-256", source);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function validCursor(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function rejectedReplay(error: Error): AsyncIterable<CheckoutThreadEventFrame> {
  return {
    [Symbol.asyncIterator]() {
      return { next: () => Promise.reject(error) };
    },
  };
}

function rejectedOperationReplay(error: Error): AsyncIterable<CodeOperationStreamFrame> {
  return {
    [Symbol.asyncIterator]() {
      return { next: () => Promise.reject(error) };
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && actual.every((key) => keys.includes(key));
}

function decodeBootstrap(value: unknown): CheckoutThreadBootstrap {
  if (
    !isRecord(value) ||
    Object.keys(value).some((key) => !Object.hasOwn(CheckoutThreadBootstrap.fields, key))
  ) {
    throw new Error("invalid");
  }
  return decodeHostAnswer(CheckoutThreadBootstrap)(value);
}

function decodeThreadView(value: unknown): CheckoutThreadView {
  if (
    !isRecord(value) ||
    !(
      exactKeys(value, ["thread", "checkout", "lastSequence"]) ||
      exactKeys(value, ["thread", "checkout", "lastSequence", "worktreeCleanup"])
    )
  ) {
    throw new Error("invalid");
  }
  if (
    typeof value.lastSequence !== "number" ||
    !Number.isSafeInteger(value.lastSequence) ||
    value.lastSequence < 0
  ) {
    throw new Error("invalid");
  }
  return {
    thread: decodeHostAnswer(ThreadWithCheckout)(value.thread),
    checkout: decodeHostAnswer(CodeCheckoutIdentity)(value.checkout),
    lastSequence: value.lastSequence as CheckoutThreadView["lastSequence"],
    ...cleanupOf(value.worktreeCleanup),
  };
}

/** A standing this build does not know is left out: the thread still reads, as it did before. */
function cleanupOf(value: unknown): {
  readonly worktreeCleanup?: CheckoutThreadView["worktreeCleanup"];
} {
  try {
    return value === undefined
      ? {}
      : { worktreeCleanup: decodeHostAnswer(CheckoutThreadViewCleanup)(value) };
  } catch {
    return {};
  }
}

function invalidCommand(): CheckoutThreadClientFailure {
  return new CheckoutThreadClientFailure({
    category: "invalid",
    message: "Thread command is invalid.",
  });
}

function invalidBoardQuery(): CheckoutThreadClientFailure {
  return new CheckoutThreadClientFailure({
    category: "invalid",
    message: "Board query is invalid.",
  });
}

function invalidProjectPullRequestQuery(): CheckoutThreadClientFailure {
  return new CheckoutThreadClientFailure({
    category: "invalid",
    message: "Project pull-request query is invalid.",
  });
}

function invalidProjectPullRequestRefresh(): CheckoutThreadClientFailure {
  return new CheckoutThreadClientFailure({
    category: "invalid",
    message: "Project pull-request refresh is invalid.",
  });
}

function invalidProjectPullRequestDetailQuery(): CheckoutThreadClientFailure {
  return new CheckoutThreadClientFailure({
    category: "invalid",
    message: "Project pull-request detail query is invalid.",
  });
}

function invalidProjectPullRequestDetailRefresh(): CheckoutThreadClientFailure {
  return new CheckoutThreadClientFailure({
    category: "invalid",
    message: "Project pull-request detail refresh is invalid.",
  });
}

function invalidProjectPullRequestMerge(): CheckoutThreadClientFailure {
  return new CheckoutThreadClientFailure({
    category: "invalid",
    message: "Project pull-request merge is invalid.",
  });
}

function invalidProjectPullRequestAction(): CheckoutThreadClientFailure {
  return new CheckoutThreadClientFailure({
    category: "invalid",
    message: "Project pull-request action is invalid.",
  });
}

function invalidProjectPullRequestSwitch(): CheckoutThreadClientFailure {
  return new CheckoutThreadClientFailure({
    category: "invalid",
    message: "Project pull-request switch command is invalid.",
  });
}

function invalidSave(): CheckoutThreadClientFailure {
  return new CheckoutThreadClientFailure({ category: "invalid", message: "File save is invalid." });
}

function invalidContent(): CheckoutThreadClientFailure {
  return new CheckoutThreadClientFailure({
    category: "invalid",
    message: "Content ID is invalid.",
  });
}

function invalidCursor(): CheckoutThreadClientFailure {
  return new CheckoutThreadClientFailure({
    category: "invalid",
    message: "Replay cursor is invalid.",
  });
}

function malformedResponse(status?: number): CheckoutThreadClientFailure {
  return new CheckoutThreadClientFailure(
    {
      category: "unavailable",
      message: "The thread service returned an invalid response.",
    },
    status,
  );
}
