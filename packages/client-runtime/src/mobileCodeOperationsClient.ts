import {
  THREAD_COMMAND_PATH,
  serializeThreadCommand,
  THREAD_HEADERS,
  THREAD_PROTOCOL,
} from "@octant/contracts/thread-protocol";
import { sameMobilePullRequest } from "./mobilePullRequestTarget";
import { postWithTypedClaim } from "./typedClaim";
import { stagedCheckoutAttachmentIds } from "./stagedCheckoutAttachmentIds";
import { decidesCodeEffectsByApproval, newTestSkips, type NewTestSkip } from "@octant/domain";
import {
  HELD_STREAM_MEDIA_TYPE,
  MAX_CHECKOUT_CONVERSATION_PAGE_SIZE,
  MAX_CODE_EVIDENCE_BATCH_ITEMS,
  MAX_CODE_OPERATION_TEXT_BYTES,
  type CodeApprovalId,
  type CheckoutConversationTurn,
  type ThreadRoutineReceipt,
  type CodeOperationCommand,
  type ComputerUseDestinationSelection,
  type SideChatDraftReturnReference,
  CodeOperationResult,
  type CodePullRequestReview,
  ThreadWithCheckout,
  CheckoutThreadView,
  CheckoutConversationPage,
  CheckoutConversationWindow,
  CheckoutThreadCommandResult,
  CodePlannerProposalOutcome,
  CodePlannerView,
  CodeEvidenceBatchResponse,
  CodeEvidenceReference,
  CheckoutThreadFailure,
  decodeCodeOperationCommand,
  decodeHostAnswer,
  OWNER_UNLOCK_HEADER,
  CodeProjectPullRequestDetailView,
  CodeProjectPullRequestMergeOutcome,
  CodeProjectPullRequestStackMergeOutcome,
  CodeProjectPullRequestSwitchOutcome,
  CodeProjectPullRequestSwitchesView,
  type CodeProjectPullRequestMergeMethod,
  type TerminalBrowserGrantRefusalReason,
} from "@octant/contracts";
import type { CodeOperationStreamFrame } from "@octant/contracts/code-operation-events";
import { MobileInboxFailure, type MobileRemoteTransport } from "./mobileInboxClient";
import { fetchMobileCheckoutSettings } from "./mobileHostSettings";
import { iterateNdjsonLineBatches } from "./ndjsonStream";
import { threadRoutineReceipts } from "./threadRoutineReceipts";
import type {
  CoordinatorProposalDecisionPort,
  CoordinatorProposalEntry,
} from "./coordinatorProposalApproval";
import {
  sendWithOwnerUnlock,
  type OwnerMergeUnlock,
  type OwnerUnlockNotGiven,
} from "./ownerMergeUnlock";

async function decodeJson<T>(
  response: Response,
  decode: (value: unknown) => T,
  failureMessage: string,
): Promise<T> {
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      failureMessage,
    );
  }
  try {
    return decode(await response.json());
  } catch {
    throw new MobileInboxFailure(
      "unavailable",
      `${failureMessage} The host returned an invalid response.`,
    );
  }
}

function newOperationId(): string {
  return crypto.randomUUID();
}

/**
 * Resolve a checkout thread (including checkoutId) through its own read. The host
 * bootstrap lists every checkout thread, so a phone polling an open thread through
 * it downloaded the whole list on every tick. The thread read shows the
 * thread as its window sees it, so its execution policy is the effective one.
 */
export async function loadMobileCheckoutThreadView(
  transport: MobileRemoteTransport,
  threadId: string,
): Promise<CheckoutThreadView> {
  const view = await decodeJson(
    await transport.authenticatedFetch({
      method: "GET",
      path: `/api/code/threads/${encodeURIComponent(threadId)}`,
    }),
    decodeHostAnswer(CheckoutThreadView),
    "Could not load the thread from the host.",
  );
  if (
    String(view.thread.id) !== threadId ||
    view.thread.checkoutId !== view.checkout.id ||
    view.thread.repositoryId !== view.checkout.repositoryId
  ) {
    throw new MobileInboxFailure("unavailable", "Thread or checkout identity mismatch.");
  }
  return view;
}

export async function loadMobileCheckoutThread(
  transport: MobileRemoteTransport,
  threadId: string,
): Promise<ThreadWithCheckout> {
  return (await loadMobileCheckoutThreadView(transport, threadId)).thread;
}

/** One pending worker a coordinator proposed, with the version a decision echoes. */
export type MobileCoordinatorProposal = CoordinatorProposalEntry;

/**
 * A coordinator's own pending proposals, read through the planner view the
 * remote session may read. A device the host's own person paired approves or
 * declines them through `mobileCoordinatorProposalPort`; the host refuses that
 * decision from every other device session.
 */
export async function loadMobileCoordinatorProposals(
  transport: MobileRemoteTransport,
  thread: Pick<ThreadWithCheckout, "id" | "projectId">,
): Promise<ReadonlyArray<MobileCoordinatorProposal>> {
  const view = await decodeJson(
    await transport.authenticatedFetch({
      method: "GET",
      path: `/api/code/planner/${encodeURIComponent(String(thread.projectId))}`,
    }),
    decodeHostAnswer(CodePlannerView),
    "Proposed workers could not be read over the remote session.",
  );
  return view.proposals.filter(
    (entry) =>
      entry.proposal.fromCoordinator === true &&
      entry.proposal.status === "pending" &&
      String(entry.proposal.plannerThreadId) === String(thread.id),
  );
}

/** The host calls a proposal decision makes, over the phone's remote session. */
export function mobileCoordinatorProposalPort(
  transport: MobileRemoteTransport,
): CoordinatorProposalDecisionPort {
  return {
    execute: async (command) =>
      decodeJson(
        await transport.authenticatedFetch({
          method: "POST",
          path: THREAD_COMMAND_PATH.checkout,
          body: serializeThreadCommand(command),
        }),
        decodeHostAnswer(CheckoutThreadCommandResult),
        "The host could not prepare the worker.",
      ),
    executePlannerProposal: async (command) =>
      decodeJson(
        await transport.authenticatedFetch({
          method: "POST",
          path: "/api/code/planner/proposals/commands",
          body: serializeThreadCommand(command),
        }),
        decodeHostAnswer(CodePlannerProposalOutcome),
        "The proposal decision could not reach the host.",
      ),
    putEvidence: async (threadId, text) =>
      decodeJson(
        await transport.authenticatedFetch({
          method: "PUT",
          path: "/api/code/evidence",
          body: text,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            [THREAD_HEADERS.checkout.threadId]: String(threadId),
          },
          contentType: "text/plain; charset=utf-8",
        }),
        decodeHostAnswer(CodeEvidenceReference),
        "The worker's first message could not be staged on the host.",
      ),
    executeOperation: (command) => executeMobileCodeOperation(transport, command),
    readBranchPrefix: async () => {
      const { response, decode } = await fetchMobileCheckoutSettings(transport);
      const settings = await decodeJson(
        response,
        decode,
        "The host's worktree settings could not be read.",
      );
      return settings.worktrees?.branchPrefix;
    },
  };
}

export async function executeMobileCodeOperation(
  transport: MobileRemoteTransport,
  command: CodeOperationCommand,
): Promise<CodeOperationResult> {
  const response = await postWithTypedClaim(command, (body) =>
    transport.authenticatedFetch({
      method: "POST",
      path: THREAD_COMMAND_PATH.checkout,
      body: serializeThreadCommand(body),
    }),
  );
  if (!response.ok) {
    const parsed = (await response.json().catch(() => undefined)) as
      | { readonly category?: unknown; readonly message?: unknown }
      | undefined;
    if (parsed?.category === "tools-changed") {
      throw new MobileInboxFailure(
        "tools-changed",
        typeof parsed.message === "string" && parsed.message.length > 0
          ? parsed.message
          : "Tools changed since this session started.",
      );
    }
    if (response.status === 400 && command.kind === "observe-git" && command.diffPaths) {
      throw new MobileInboxFailure(
        "incompatible",
        "This computer cannot read a single file's diff.",
      );
    }
    // A computer from before the operation cannot read the command, and says 400.
    if (response.status === 400 && command.kind === "create-git-branch") {
      throw new MobileInboxFailure("incompatible", "This computer cannot make a branch.");
    }
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      "Operation failed over the remote session.",
    );
  }
  const result = await decodeJson(
    response,
    decodeHostAnswer(CodeOperationResult),
    "Operation failed over the remote session.",
  );
  if (result.operationId !== command.operationId) {
    throw new MobileInboxFailure("unavailable", "The host returned a different operation.");
  }
  return result;
}

export async function observeMobilePullRequest(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly checkoutId: string;
  readonly maxDiffBytes?: number;
}): Promise<CodePullRequestReview> {
  const result = await executeMobileCodeOperation(input.transport, {
    kind: "observe-pull-request",
    operationId: newOperationId() as CodeOperationCommand["operationId"],
    threadId: input.threadId as CodeOperationCommand["threadId"],
    checkoutId: input.checkoutId as CodeOperationCommand["checkoutId"],
    maxDiffBytes: input.maxDiffBytes ?? 262_144,
  });
  if (result.kind !== "pull-request-review") {
    throw new MobileInboxFailure("unavailable", "Pull request observation returned no review.");
  }
  return result;
}

/** The pull request a phone merges, named the way the review names it. */
export interface MobilePullRequestTarget {
  readonly forge?: "gitlab" | undefined;
  readonly projectId: string;
  /** `owner/name` or a GitLab project path including its full namespace. */
  readonly baseRepository: string;
  readonly number: number;
}

export interface MobileTestSkips {
  readonly skips: ReadonlyArray<NewTestSkip>;
  readonly truncated: boolean;
}

/** Use only the patch that came with this head, never an earlier review or a saved page. */
export function mobilePullRequestTestSkips(
  view: CodeProjectPullRequestDetailView,
): MobileTestSkips | undefined {
  const { detail } = view;
  if (
    view.freshness.status !== "fresh" ||
    detail.state !== "observed" ||
    detail.freshness !== "fresh" ||
    detail.ambiguous ||
    detail.staleSections.includes("diff") ||
    !detail.headSha ||
    !detail.diff
  )
    return undefined;
  return { skips: newTestSkips(detail.diff), truncated: detail.diffTruncated };
}

/** What the phone shows before it offers to merge. */
export interface MobilePullRequestMergeState {
  /** The head the phone will name when the person confirms. */
  readonly headSha: string;
  readonly headBranch: string;
  readonly baseBranch: string;
  /** Open, fresh, and mergeable: the same bar the desktop review sets. */
  readonly mergeable: boolean;
  readonly mergeWhenReady: CodeProjectPullRequestSwitchesView["mergeWhenReady"] | undefined;
  readonly testSkips: MobileTestSkips | undefined;
}

function projectTarget(target: MobilePullRequestTarget) {
  const parts = target.baseRepository.split("/");
  const name = parts.pop();
  if (
    !name ||
    !parts.length ||
    parts.includes("") ||
    (target.forge === undefined && parts.length !== 1)
  ) {
    throw new MobileInboxFailure("unavailable", "The pull request's repository is unreadable.");
  }
  return {
    projectId: target.projectId,
    forge: target.forge,
    repositoryOwner: parts.join("/"),
    repositoryName: name,
    number: target.number,
  };
}

async function postProject(
  transport: MobileRemoteTransport,
  path: string,
  body: unknown,
): Promise<Response> {
  return transport.authenticatedFetch({
    method: "POST",
    path: `/api/code/project-pull-requests/${path}`,
    body: JSON.stringify(body),
    contentType: "application/json",
  });
}

/**
 * A merge route: sent once, and again with an owner unlock when the host asks
 * for one and this phone is one of its owner devices. Both sends carry the same
 * body, which the unlock is bound to.
 */
async function postMerge<T extends { readonly status: string }>(input: {
  readonly transport: MobileRemoteTransport;
  readonly path: string;
  readonly body: unknown;
  readonly decode: (value: unknown) => T;
  readonly failure: string;
  readonly unlock: OwnerMergeUnlock | undefined;
}): Promise<T | OwnerUnlockNotGiven> {
  const path = `/api/code/project-pull-requests/${input.path}`;
  const body = JSON.stringify(input.body);
  return sendWithOwnerUnlock({
    path,
    body,
    unlock: input.unlock,
    send: async (proof) =>
      decodeJson(
        await input.transport.authenticatedFetch({
          method: "POST",
          path,
          body,
          contentType: "application/json",
          ...(proof === undefined ? {} : { headers: { [OWNER_UNLOCK_HEADER]: proof } }),
        }),
        input.decode,
        input.failure,
      ),
  });
}

/**
 * Re-reads the request from its forge for its current head, so the head the
 * person confirms is one the host just saw, and reads the Merge when ready
 * switch beside it.
 */
export async function loadMobilePullRequestMergeState(
  transport: MobileRemoteTransport,
  target: MobilePullRequestTarget,
): Promise<MobilePullRequestMergeState> {
  const identity = projectTarget(target);
  const view = await decodeJson(
    await postProject(transport, "detail/refresh", identity),
    decodeHostAnswer(CodeProjectPullRequestDetailView),
    "The pull request could not be read over the remote session.",
  );
  if (
    view.detail.state !== "observed" ||
    !sameMobilePullRequest(view.query, identity) ||
    view.detail.number !== target.number
  ) {
    throw new MobileInboxFailure(
      "unavailable",
      "The requested head could not be read from the forge.",
    );
  }
  const detail = view.detail;
  const switches = await decodeJson(
    await postProject(transport, "switches", identity),
    decodeHostAnswer(CodeProjectPullRequestSwitchesView),
    "Merge when ready could not be read over the remote session.",
  ).catch(() => undefined);
  return {
    headSha: detail.headSha,
    headBranch: detail.headBranch,
    baseBranch: detail.baseBranch,
    testSkips: mobilePullRequestTestSkips(view),
    mergeable:
      (target.forge === undefined ||
        (detail.mergeOptions !== undefined &&
          detail.mergeOptions.viewerMayMerge !== false &&
          !detail.mergeOptions.autoMerge &&
          !detail.mergeOptions.rebaseNeeded)) &&
      detail.headSha !== "" &&
      detail.pullRequestState === "open" &&
      detail.mergeability === "mergeable" &&
      view.freshness.status === "fresh" &&
      !detail.ambiguous &&
      detail.freshness === "fresh",
    mergeWhenReady:
      switches && sameMobilePullRequest(switches.target, identity)
        ? switches.mergeWhenReady
        : undefined,
  };
}

/**
 * Merges one pull request. Sending this is the person's confirmation of
 * `headSha` and of the checks the repository requires; the host refuses unless
 * the head is still that one and the required checks pass.
 */
export async function mergeMobilePullRequest(
  transport: MobileRemoteTransport,
  input: MobilePullRequestTarget & {
    readonly method: CodeProjectPullRequestMergeMethod;
    readonly headSha: string;
    readonly baseBranch?: string;
  },
  unlock?: OwnerMergeUnlock,
): Promise<CodeProjectPullRequestMergeOutcome | OwnerUnlockNotGiven> {
  return postMerge({
    transport,
    path: "merge",
    body: {
      ...projectTarget(input),
      method: input.method,
      headSha: input.headSha,
      confirmed: true,
      ...(input.baseBranch === undefined ? {} : { baseBranch: input.baseBranch }),
    },
    decode: decodeHostAnswer(CodeProjectPullRequestMergeOutcome),
    failure: "The merge could not be sent over the remote session.",
    unlock,
  });
}

/**
 * Merges a whole stack in one step, bottom first, through the host's stack
 * merge route. Every layer carries the head the person just reviewed; owner
 * unlock runs the same flow as a single merge.
 */
export async function mergeMobilePullRequestStack(
  transport: MobileRemoteTransport,
  input: {
    readonly projectId: string;
    readonly forge?: "gitlab" | undefined;
    readonly repositoryOwner: string;
    readonly repositoryName: string;
    readonly method: CodeProjectPullRequestMergeMethod;
    readonly baseBranch?: string;
    readonly items: ReadonlyArray<{ readonly number: number; readonly headSha: string }>;
  },
  unlock?: OwnerMergeUnlock,
): Promise<CodeProjectPullRequestStackMergeOutcome | OwnerUnlockNotGiven> {
  return postMerge({
    transport,
    path: "merge-stack",
    body: {
      projectId: input.projectId,
      forge: input.forge,
      repositoryOwner: input.repositoryOwner,
      repositoryName: input.repositoryName,
      method: input.method,
      confirmed: true,
      ...(input.baseBranch === undefined ? {} : { baseBranch: input.baseBranch }),
      items: input.items,
    },
    decode: decodeHostAnswer(CodeProjectPullRequestStackMergeOutcome),
    failure: "The stack merge could not be sent over the remote session.",
    unlock,
  });
}

/**
 * Turns the forge's auto-merge on for the head the person confirmed, or off.
 * The forge then merges once the required checks and reviews pass.
 */
export async function setMobileMergeWhenReady(
  transport: MobileRemoteTransport,
  input: MobilePullRequestTarget &
    (
      | {
          readonly enabled: true;
          readonly method: CodeProjectPullRequestMergeMethod;
          readonly headSha: string;
        }
      | { readonly enabled: false }
    ),
  unlock?: OwnerMergeUnlock,
): Promise<CodeProjectPullRequestSwitchOutcome | OwnerUnlockNotGiven> {
  const target = projectTarget(input);
  const outcome = await postMerge({
    transport,
    path: "merge-when-ready",
    body: input.enabled
      ? {
          kind: "enable",
          target,
          headSha: input.headSha,
          method: input.method,
          confirmed: true,
        }
      : { kind: "disable", target },
    decode: decodeHostAnswer(CodeProjectPullRequestSwitchOutcome),
    failure: "Merge when ready could not be changed over the remote session.",
    unlock,
  });
  return outcome.status === "applied" && !sameMobilePullRequest(outcome.view.target, target)
    ? { status: "unavailable", reason: "unavailable" }
    : outcome;
}

export interface MobileCheckoutConversationTurn {
  readonly operationId: string;
  readonly status: CheckoutConversationTurn["status"];
  readonly providerInstanceId?: string;
  readonly modelId?: string;
  readonly handoff?: CheckoutConversationTurn["handoff"];
  readonly prompt: string;
  /** The computer no longer gives the prompt's text, which is not a prompt with none. */
  readonly promptMissing?: true;
  /**
   * The turn's one reply. The host keeps a streamed reply as one piece of
   * evidence per chunk, so the pieces are joined here, unchanged, before
   * anything reads them: a piece on its own is not Markdown.
   */
  readonly reply: string;
  /** The host kept only the reply's first parts, so it is shown as cut short. */
  readonly replyTruncated?: true;
  /** The computer no longer gives some of the reply's text; `reply` holds the pieces it does. */
  readonly replyMissing?: true;
  /** Why a turn that failed or was interrupted ended, in the host's sanitized words. */
  readonly failure?: Pick<NonNullable<CheckoutConversationTurn["failure"]>, "message">;
  /** The person asked to stop this turn, whatever reason its end carries. */
  readonly stopRequested?: true;
  /** What Strict kept for the launch this turn ran on; absent when it was not Strict. */
  readonly strictKept?: NonNullable<CheckoutConversationTurn["strictKept"]>;
  /** The host started this turn to deliver owed reports; its message is not the person's. */
  readonly delivery?: NonNullable<CheckoutConversationTurn["delivery"]>;
  /** Who sent the turn's message when it was not the person here. */
  readonly sender?: NonNullable<CheckoutConversationTurn["sender"]>;
  /** What the turn did besides writing its message, oldest first; reasoning text is not read. */
  readonly steps: ReadonlyArray<MobileCheckoutTurnStep>;
  readonly stepsTruncated: boolean;
  readonly reasoningMs?: number;
  /** What changed in the checkout while the turn ran; absent when the host did not observe it. */
  readonly changedFiles?: NonNullable<CheckoutConversationTurn["changedFiles"]>;
  readonly loopNotice?: NonNullable<CheckoutConversationTurn["loopNotice"]>;
  readonly stallNotice?: NonNullable<CheckoutConversationTurn["stallNotice"]>;
  /** The routines the turn's tool calls created, for the receipt cards under it. */
  readonly routines: ReadonlyArray<ThreadRoutineReceipt>;
  /**
   * The provider usage limit a waiting turn stopped at, so the phone can offer
   * to resume it at reset. Absent on every other turn.
   */
  readonly usageLimit?: NonNullable<CheckoutConversationTurn["failure"]>["usageLimit"];
  /** The person's messages the runtime took into this turn while it ran; absent when none. */
  readonly steeredMessages?: NonNullable<CheckoutConversationTurn["steeredMessages"]>;
  /** What the person sent with the turn's message, for the pictures under it; absent when nothing. */
  readonly attachments?: NonNullable<CheckoutConversationTurn["attachments"]>;
  readonly startedAt: string;
  readonly updatedAt: string;
}

export type MobileCheckoutTurnStep = Extract<
  NonNullable<CheckoutConversationTurn["steps"]>[number],
  { readonly kind: "tool" | "review" }
>;

/**
 * How many of a checkout thread's turns the phone reads at once: the newest, those
 * ending at a message search hit, or the page before the oldest it shows.
 * Load earlier adds pages, so a live turn's page stays small.
 */
export const MOBILE_CHECKOUT_CONVERSATION_TURNS = 20;

/**
 * How many pieces of evidence one page resolves. A reply can take up to 256 of
 * them, so this holds the longest one whole and leaves room for older turns.
 */
export const MOBILE_CHECKOUT_CONVERSATION_EVIDENCE_ITEMS = 8 * MAX_CODE_EVIDENCE_BATCH_ITEMS;

/** The forward walk's page bound, for a host without the window read. */
const MAX_MOBILE_FORWARD_PAGES = 100;

export interface MobileCheckoutConversation {
  /** One contiguous run of the thread's turns, oldest first: its newest unless `hasLater`. */
  readonly turns: ReadonlyArray<MobileCheckoutConversationTurn>;
  /** The thread has turns older than the first one here. */
  readonly hasEarlier: boolean;
  /** The thread has turns newer than the last one here: the run ends at an earlier turn. */
  readonly hasLater: boolean;
  /**
   * The text of every part shown, keyed `${operationId}:${contentId}`. A later
   * read passes it back as `knownText` so no part is downloaded twice.
   */
  readonly text: ReadonlyMap<string, string>;
}

/**
 * A checkout thread's newest turn, its identity and status alone, from one turn
 * of the window read and none of the text behind it: the phone's light look at
 * a thread it shows settled, since a turn started elsewhere reaches it no
 * other way, and one may start and finish between two looks. Null for a
 * thread with no turn; undefined from a host without the window read.
 */
export async function readMobileCheckoutNewestTurn(
  transport: MobileRemoteTransport,
  threadId: string,
): Promise<
  Pick<MobileCheckoutConversationTurn, "operationId" | "status" | "usageLimit"> | null | undefined
> {
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: `/api/code/threads/${encodeURIComponent(threadId)}/conversation/window`,
    query: "?limit=1",
  });
  if (response.status === 404) return undefined;
  const window = await decodeJson(
    response,
    decodeHostAnswer(CheckoutConversationWindow),
    "Could not load the conversation from the host.",
  );
  if (String(window.threadId) !== threadId) {
    throw new MobileInboxFailure("unavailable", "The host returned a different conversation.");
  }
  const newest = window.turns.at(-1);
  return newest === undefined
    ? null
    : {
        operationId: String(newest.operationId),
        status: newest.status,
        ...(newest.status === "waiting" && newest.failure?.usageLimit !== undefined
          ? { usageLimit: newest.failure.usageLimit }
          : {}),
      };
}

/**
 * A checkout thread's newest turns with the text behind every prompt and reply.
 * The window route hands back references; the evidence batch route resolves
 * them, in as many batches as they take. Turns are kept newest first while
 * their references fit the page's bound, so the newest turn always shows whole
 * and an older turn is left out rather than shown blank.
 */
export async function loadMobileCheckoutConversation(
  transport: MobileRemoteTransport,
  threadId: string,
  options: {
    /**
     * Read the page that ends with this provider turn instead of the newest
     * (a message search hit older than the newest page). A host that no
     * longer holds the turn, or has no window read, answers the newest.
     */
    readonly through?: string;
    /**
     * Read the page of turns before this provider turn, to put above the turns
     * the phone already shows. A host that no longer holds the turn answers
     * the newest page, which the caller joins by turn identity.
     */
    readonly before?: string;
    /**
     * Text a previous read of this thread already holds, keyed as
     * `MobileCheckoutConversation.text`. A part found here is never requested
     * again: a part's text cannot change, and a running turn's new words come
     * as new parts. Known parts still count toward the page's evidence bound
     * (`MOBILE_CHECKOUT_CONVERSATION_EVIDENCE_ITEMS`), so the page kept is the
     * page a read without them would keep.
     */
    readonly knownText?: ReadonlyMap<string, string>;
  } = {},
): Promise<MobileCheckoutConversation> {
  const read = await readCheckoutTurns(transport, threadId, options);
  const kept: CheckoutConversationTurn[] = [];
  const wanted: EvidenceItem[] = [];
  for (const turn of [...read.turns].reverse()) {
    const items = [
      { operationId: String(turn.operationId), contentId: String(turn.prompt.contentId) },
      ...turn.assistant.map((part) => ({
        operationId: String(turn.operationId),
        contentId: String(part.contentId),
      })),
    ];
    if (
      kept.length > 0 &&
      wanted.length + items.length > MOBILE_CHECKOUT_CONVERSATION_EVIDENCE_ITEMS
    ) {
      break;
    }
    kept.unshift(turn);
    wanted.push(...items);
  }
  const text = new Map<string, string>();
  const known = options.knownText;
  const requested = wanted.filter((item) => {
    const key = `${item.operationId}:${item.contentId}`;
    const held = known?.get(key);
    if (held === undefined) return true;
    text.set(key, held);
    return false;
  });
  // What a page read again still lacks of an older turn may have been refused
  // before. Asked for apart, it does not cost the newest turn's words their batch.
  const newest = String(kept.at(-1)?.operationId);
  const readAgain = text.size > 0;
  const refusedBefore = (item: EvidenceItem) => readAgain && item.operationId !== newest;
  const evidence = await readEvidence(transport, threadId, [
    requested.filter((item) => !refusedBefore(item)),
    requested.filter(refusedBefore),
  ]);
  for (const item of evidence.items) {
    text.set(`${item.operationId}:${item.contentId}`, item.text);
  }
  // With nothing to show of the whole page, Code is out of order rather than a
  // piece lost, and a page of blanks would replace the one the phone saved.
  if (evidence.refused && text.size === 0) {
    throw new MobileInboxFailure("unavailable", EVIDENCE_UNREAD);
  }
  const resolve = (operationId: string, contentId: string) =>
    text.get(`${operationId}:${contentId}`) ?? "";
  return {
    turns: kept.map((turn) => ({
      operationId: String(turn.operationId),
      status: turn.status,
      providerInstanceId: String(turn.providerInstanceId),
      modelId: String(turn.modelId),
      ...(turn.handoff === undefined ? {} : { handoff: turn.handoff }),
      prompt: resolve(String(turn.operationId), String(turn.prompt.contentId)),
      ...(text.has(`${String(turn.operationId)}:${String(turn.prompt.contentId)}`)
        ? {}
        : { promptMissing: true as const }),
      reply: turn.assistant
        .map((part) => resolve(String(turn.operationId), String(part.contentId)))
        .join(""),
      ...(turn.assistantTruncated === true ? { replyTruncated: true as const } : {}),
      ...(turn.assistant.every((part) =>
        text.has(`${String(turn.operationId)}:${String(part.contentId)}`),
      )
        ? {}
        : { replyMissing: true as const }),
      ...((turn.status === "failed" || turn.status === "interrupted") && turn.failure !== undefined
        ? { failure: { message: turn.failure.message } }
        : {}),
      ...(turn.stopRequested === undefined ? {} : { stopRequested: turn.stopRequested }),
      ...(turn.strictKept === undefined ? {} : { strictKept: turn.strictKept }),
      ...(turn.delivery === undefined ? {} : { delivery: turn.delivery }),
      ...(turn.sender === undefined ? {} : { sender: turn.sender }),
      steps: (turn.steps ?? []).filter(
        (step): step is MobileCheckoutTurnStep => step.kind !== "reasoning",
      ),
      stepsTruncated: turn.stepsTruncated === true,
      ...(turn.reasoningMs === undefined ? {} : { reasoningMs: turn.reasoningMs }),
      ...(turn.changedFiles === undefined ? {} : { changedFiles: turn.changedFiles }),
      ...(turn.loopNotice === undefined ? {} : { loopNotice: turn.loopNotice }),
      ...(turn.stallNotice === undefined ? {} : { stallNotice: turn.stallNotice }),
      routines: threadRoutineReceipts(
        (turn.steps ?? []).flatMap((step) => (step.kind === "tool" ? [step] : [])),
      ),
      ...(turn.status === "waiting" && turn.failure?.usageLimit !== undefined
        ? { usageLimit: turn.failure.usageLimit }
        : {}),
      ...(turn.steeredMessages === undefined || turn.steeredMessages.length === 0
        ? {}
        : { steeredMessages: turn.steeredMessages }),
      ...(turn.attachments === undefined || turn.attachments.length === 0
        ? {}
        : { attachments: turn.attachments }),
      startedAt: turn.startedAt,
      updatedAt: turn.updatedAt,
    })),
    hasEarlier: read.hasEarlier || kept.length < read.turns.length,
    hasLater: read.hasLater,
    text,
  };
}

interface EvidenceItem {
  readonly operationId: string;
  readonly contentId: string;
}

const EVIDENCE_UNREAD = "Could not load the conversation text from the host.";

/** How many parts of refused batches are asked for at once, to spare a phone's connection. */
const EVIDENCE_PARTS_AT_ONCE = 4;
/**
 * How many requests one read spends on refused batches. Finding a lost piece in
 * a full batch takes 12; a host that refuses everything is not asked piece by
 * piece for a whole page.
 */
const EVIDENCE_PART_REQUESTS = 32;

/**
 * The text behind groups of a page's evidence references, in as many batches as
 * they take. The host refuses a whole batch when it cannot give one piece of it,
 * so a refused batch is asked for again in halves until the pieces refused are
 * on their own, and only those are left out.
 */
async function readEvidence(
  transport: MobileRemoteTransport,
  threadId: string,
  groups: ReadonlyArray<ReadonlyArray<EvidenceItem>>,
): Promise<{ readonly items: CodeEvidenceBatchResponse["items"]; readonly refused: boolean }> {
  const items: Array<CodeEvidenceBatchResponse["items"][number]> = [];
  let refused = false;
  /** Read one batch; the halves to ask for instead when it was refused. */
  const read = async (asked: ReadonlyArray<EvidenceItem>) => {
    const answer = await readEvidenceBatch(transport, threadId, asked);
    if (answer !== undefined) {
      items.push(...answer);
      return [];
    }
    refused = true;
    const middle = Math.ceil(asked.length / 2);
    return asked.length === 1 ? [] : [asked.slice(0, middle), asked.slice(middle)];
  };
  const batches = groups.flatMap((group) =>
    Array.from({ length: Math.ceil(group.length / MAX_CODE_EVIDENCE_BATCH_ITEMS) }, (_, at) =>
      group.slice(at * MAX_CODE_EVIDENCE_BATCH_ITEMS, (at + 1) * MAX_CODE_EVIDENCE_BATCH_ITEMS),
    ),
  );
  let parts = (await Promise.all(batches.map(read))).flat();
  for (let left = EVIDENCE_PART_REQUESTS; parts.length > 0 && left > 0;) {
    const now = parts.slice(0, Math.min(EVIDENCE_PARTS_AT_ONCE, left));
    left -= now.length;
    parts = [...parts.slice(now.length), ...(await Promise.all(now.map(read))).flat()];
  }
  return { items, refused };
}

/** The text behind up to one batch of a thread's evidence references; undefined when refused. */
async function readEvidenceBatch(
  transport: MobileRemoteTransport,
  threadId: string,
  items: ReadonlyArray<EvidenceItem>,
): Promise<CodeEvidenceBatchResponse["items"] | undefined> {
  const response = await transport.authenticatedFetch({
    method: "POST",
    path: "/api/code/evidence/batch",
    body: JSON.stringify({ threadId, items }),
  });
  if (!response.ok && (await refusedByCode(response))) return undefined;
  const batch = await decodeJson(
    response,
    decodeHostAnswer(CodeEvidenceBatchResponse),
    EVIDENCE_UNREAD,
  );
  if (String(batch.threadId) !== threadId) {
    throw new MobileInboxFailure("unavailable", "The host returned details for a different turn.");
  }
  return batch.items;
}

/**
 * Whether Code itself refused the request, so asking for less can help. The
 * remote gate's own refusal (signed out, too many requests) says the same of
 * every request and names the product, which Code's answer never does.
 */
async function refusedByCode(response: Response): Promise<boolean> {
  try {
    const answer: unknown = await response.clone().json();
    decodeHostAnswer(CheckoutThreadFailure)(answer);
    return !Object.hasOwn(answer as object, "product");
  } catch {
    return false;
  }
}

/**
 * A page of the thread's turns from the window read: the newest, or the one
 * ending with `through`. A `through` anchor the thread no longer holds (409)
 * falls back to the newest page; a `before` anchor it no longer holds is
 * refused, since the newest page would be put above the turns held. A host without the window route answers 404; its
 * forward read lists turns oldest first, so it is walked to the end and only
 * its tail is kept.
 */
async function readCheckoutTurns(
  transport: MobileRemoteTransport,
  threadId: string,
  anchor: { readonly through?: string | undefined; readonly before?: string | undefined },
): Promise<{
  readonly turns: ReadonlyArray<CheckoutConversationTurn>;
  readonly hasEarlier: boolean;
  readonly hasLater: boolean;
}> {
  const path = `/api/code/threads/${encodeURIComponent(threadId)}/conversation`;
  const { through, before } = anchor;
  const anchored =
    through !== undefined
      ? `&through=${encodeURIComponent(through)}`
      : before !== undefined
        ? `&before=${encodeURIComponent(before)}`
        : "";
  let response = await transport.authenticatedFetch({
    method: "GET",
    path: `${path}/window`,
    query: `?limit=${MOBILE_CHECKOUT_CONVERSATION_TURNS}${anchored}`,
  });
  if (before !== undefined && through === undefined && response.status === 409) {
    throw new MobileInboxFailure("stale", "The earlier turns changed; read the thread again.");
  }
  if (anchored !== "" && response.status === 409) {
    response = await transport.authenticatedFetch({
      method: "GET",
      path: `${path}/window`,
      query: `?limit=${MOBILE_CHECKOUT_CONVERSATION_TURNS}`,
    });
  }
  if (response.status !== 404) {
    const window = await decodeJson(
      response,
      decodeHostAnswer(CheckoutConversationWindow),
      "Could not load the conversation from the host.",
    );
    if (String(window.threadId) !== threadId) {
      throw new MobileInboxFailure("unavailable", "The host returned a different conversation.");
    }
    return { turns: window.turns, hasEarlier: window.hasEarlier, hasLater: window.hasLater };
  }
  const turns: CheckoutConversationTurn[] = [];
  let listed = 0;
  let cursor = 0;
  for (let pages = 1; ; pages += 1) {
    const page = await decodeJson(
      await transport.authenticatedFetch({
        method: "GET",
        path,
        query: `?afterCursor=${cursor}&limit=${MAX_CHECKOUT_CONVERSATION_PAGE_SIZE}`,
      }),
      decodeHostAnswer(CheckoutConversationPage),
      "Could not load the conversation from the host.",
    );
    if (String(page.threadId) !== threadId) {
      throw new MobileInboxFailure("unavailable", "The host returned a different conversation.");
    }
    listed += page.turns.length;
    turns.push(...page.turns);
    // Only the tail is shown, so nothing older than it is held while walking.
    turns.splice(0, Math.max(0, turns.length - MOBILE_CHECKOUT_CONVERSATION_TURNS));
    if (!page.hasMore) break;
    if (page.nextCursor <= cursor || pages >= MAX_MOBILE_FORWARD_PAGES) {
      throw new MobileInboxFailure("unavailable", "The conversation did not advance.");
    }
    cursor = page.nextCursor;
  }
  return { turns, hasEarlier: listed > turns.length, hasLater: false };
}

/**
 * Send a follow-up on an existing checkout thread: stage the prompt as evidence,
 * then start a provider turn on the thread's own checkout. The posture is the
 * thread's; the phone asks for nothing wider, and approvals the turn raises
 * stay on the host.
 */
export async function sendMobileCheckoutTurn(input: {
  /** The person typed the prompt into the composer; a claim, believed only on their own routes. */
  readonly typedByPerson?: true;
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly prompt: string;
  /** Images already staged for this thread with `uploadMobileCheckoutAttachment`. */
  readonly attachmentIds?: ReadonlyArray<string>;
  /** Relative `@file` paths picked in the composer; the host classifies and reads them. */
  readonly fileMentionPaths?: ReadonlyArray<string>;
  /** Side Chat replies in this draft; the host checks each again before it sends. */
  readonly sideChatReturns?: ReadonlyArray<SideChatDraftReturnReference>;
  /** Explicitly starts a fresh provider session after an external tool catalog change. */
  readonly toolCatalogHandoff?: boolean;
  /** Explicit per-turn computer-use destination (e.g. a ready disposable desktop lease). */
  readonly computerUseDestination?: ComputerUseDestinationSelection;
}): Promise<Extract<CodeOperationResult, { readonly kind: "provider-turn-state" }>> {
  const prompt = input.prompt.trim();
  if (prompt.length === 0) {
    throw new MobileInboxFailure("unavailable", "Prompt text is required.");
  }
  if (new TextEncoder().encode(prompt).byteLength > MAX_CODE_OPERATION_TEXT_BYTES) {
    throw new MobileInboxFailure("rejected", "Prompts must be at most 64 KiB.");
  }
  const thread = await loadMobileCheckoutThread(input.transport, input.threadId);
  const evidence = await decodeJson(
    await input.transport.authenticatedFetch({
      method: "PUT",
      path: "/api/code/evidence",
      body: prompt,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        [THREAD_HEADERS.checkout.threadId]: String(thread.id),
      },
      contentType: "text/plain; charset=utf-8",
    }),
    decodeHostAnswer(CodeEvidenceReference),
    "The prompt could not be staged on the host.",
  );
  const started = await executeMobileCodeOperation(input.transport, {
    kind: "start-provider-turn",
    operationId: newOperationId() as CodeOperationCommand["operationId"],
    threadId: thread.id,
    checkoutId: thread.checkoutId,
    sessionId: newOperationId() as Extract<
      CodeOperationCommand,
      { readonly kind: "start-provider-turn" }
    >["sessionId"],
    prompt: evidence,
    ...(input.typedByPerson === true ? { typedByPerson: true as const } : {}),
    ...(input.attachmentIds === undefined || input.attachmentIds.length === 0
      ? {}
      : {
          attachmentIds: stagedCheckoutAttachmentIds(input.attachmentIds),
        }),
    ...(input.fileMentionPaths === undefined || input.fileMentionPaths.length === 0
      ? {}
      : { fileMentionPaths: [...input.fileMentionPaths] }),
    ...(input.sideChatReturns === undefined || input.sideChatReturns.length === 0
      ? {}
      : { sideChatReturns: [...input.sideChatReturns] }),
    ...(input.toolCatalogHandoff === true ? { toolCatalogHandoff: true } : {}),
    ...(input.computerUseDestination === undefined
      ? {}
      : { computerUseDestination: input.computerUseDestination }),
  });
  if (started.kind !== "provider-turn-state") {
    throw new MobileInboxFailure("unavailable", "The host did not start the turn.");
  }
  return started;
}

/** The branch a checkout stands on and where the phone would push it. */
export interface MobilePushTarget {
  readonly branch: string;
  readonly remote: string;
  /** The network destination, without the transport or its user. */
  readonly repository?: string;
  readonly headOid: string;
  readonly stateToken: string;
}

export type MobilePushTargetRead =
  | { readonly status: "ready"; readonly value: MobilePushTarget }
  | { readonly status: "no-branch" }
  | { readonly status: "no-remote" }
  | { readonly status: "failed"; readonly message?: string };

/** Where a push from this observation goes: the branch, to its own name on its remote. */
export function mobilePushTarget(
  observed: Extract<CodeOperationResult, { readonly kind: "git-observed" }>,
  thread: Pick<ThreadWithCheckout, "deliveryTarget">,
): MobilePushTargetRead {
  if (observed.head.kind !== "branch") return { status: "no-branch" };
  const names = observed.remotes.map((remote) => String(remote.name));
  const delivery = thread.deliveryTarget.remoteName;
  const remote =
    observed.upstream?.remote ??
    (delivery !== undefined && names.includes(delivery) ? delivery : names[0]);
  if (remote === undefined) return { status: "no-remote" };
  const endpoint = observed.remotes.find((entry) => entry.name === remote)?.push;
  const url = endpoint?.kind === "network" ? new URL(endpoint.url) : undefined;
  return {
    status: "ready",
    value: {
      branch: observed.head.name,
      remote,
      ...(url === undefined
        ? {}
        : { repository: `${url.host}${url.pathname.replace(/\.git$/u, "")}` }),
      headOid: observed.head.oid,
      stateToken: observed.stateToken,
    },
  };
}

export async function readMobilePushTarget(
  transport: MobileRemoteTransport,
  thread: ThreadWithCheckout,
): Promise<MobilePushTargetRead> {
  const observed = await executeMobileCodeOperation(
    transport,
    decodeCodeOperationCommand({
      kind: "observe-git",
      operationId: newOperationId(),
      gitOperationId: newOperationId(),
      threadId: thread.id,
      checkoutId: thread.checkoutId,
      maxDiffBytes: 1,
    }),
  );
  if (observed.kind === "operation-failed")
    return { status: "failed", message: observed.failure.message };
  return observed.kind === "git-observed"
    ? mobilePushTarget(observed, thread)
    : { status: "failed" };
}

/** Worktree and index tokens can change during a push. The reviewed
 * destination and revision must stay the same throughout. */
export function sameMobilePushTarget(shown: MobilePushTarget, current: MobilePushTarget): boolean {
  return (
    shown.branch === current.branch &&
    shown.remote === current.remote &&
    shown.headOid === current.headOid &&
    shown.repository === current.repository
  );
}

export type MobilePushOutcome =
  | { readonly status: "pushed"; readonly branch: string; readonly remote: string }
  | {
      readonly status: "refused";
      /**
       * `branch-moved`: the checkout stands on another branch than the one the
       * person was shown. `unconfirmed`: the push started and nobody can say
       * whether it arrived.
       */
      readonly reason:
        | "read-only"
        | "approval-unavailable"
        | "cancelled"
        | "no-branch"
        | "no-remote"
        | "branch-moved"
        | "changed"
        | "unconfirmed"
        | "failed";
      /** The host's or Git's own words, where it gave some. */
      readonly detail?: string;
    };

/**
 * Pushes the branch a checkout thread's checkout stands on to its own name on its
 * remote. It never forces. `shownBranch` is the branch the person's button
 * named: a checkout that has moved since is refused rather than pushed unseen.
 */
export async function pushMobileCodeBranch(input: {
  readonly transport: MobileRemoteTransport;
  readonly thread: ThreadWithCheckout;
  readonly shownBranch?: string;
  readonly shownTarget?: MobilePushTarget;
  readonly confirmOperation?: (command: CodeOperationCommand) => Promise<string | undefined>;
}): Promise<MobilePushOutcome> {
  if (input.thread.executionPolicy === "plan") return { status: "refused", reason: "read-only" };
  const asks = decidesCodeEffectsByApproval(input.thread.executionPolicy);
  if (asks && input.confirmOperation === undefined)
    return { status: "refused", reason: "approval-unavailable" };
  let sent = false;
  try {
    const target = await readMobilePushTarget(input.transport, input.thread);
    if (target.status === "failed")
      return {
        status: "refused",
        reason: "failed",
        ...(target.message === undefined ? {} : { detail: target.message }),
      };
    if (target.status !== "ready") return { status: "refused", reason: target.status };
    const { branch, remote, headOid, stateToken } = target.value;
    if (input.shownBranch !== undefined && input.shownBranch !== branch)
      return { status: "refused", reason: "branch-moved" };
    if (input.shownTarget && !sameMobilePushTarget(input.shownTarget, target.value))
      return { status: "refused", reason: "changed" };
    const ref = `refs/heads/${branch}`;
    const command = {
      kind: "push-git",
      operationId: newOperationId(),
      gitOperationId: newOperationId(),
      threadId: input.thread.id,
      checkoutId: input.thread.checkoutId,
      remote,
      localRef: ref,
      remoteRef: ref,
      expectedHeadOid: headOid,
      expectedStateToken: stateToken,
      confirmation: { remote, refspec: `${ref}:${ref}` },
      authorization: { kind: "full-access" },
    };
    const shown = decodeCodeOperationCommand(command);
    const approvalId = asks ? await input.confirmOperation?.(shown) : undefined;
    if (asks && approvalId === undefined) return { status: "refused", reason: "cancelled" };
    const push =
      approvalId === undefined
        ? shown
        : decodeCodeOperationCommand({
            ...command,
            authorization: { kind: "approved", approvalId },
          });
    sent = true;
    const result = await executeMobileCodeOperation(input.transport, push);
    if (result.kind === "operation-failed")
      return { status: "refused", reason: "failed", detail: result.failure.message };
    if (result.kind !== "git-mutation-state" || result.mutation !== "push")
      return { status: "refused", reason: "failed" };
    if (result.state === "completed") return { status: "pushed", branch, remote };
    const detail = result.detail === undefined ? {} : { detail: result.detail };
    if (result.unconfirmed === true) return { status: "refused", reason: "unconfirmed", ...detail };
    if (result.reason === "invalid-remote") return { status: "refused", reason: "no-remote" };
    return {
      status: "refused",
      reason:
        result.reason === "stale-state" || result.reason === "unconfirmed-target"
          ? "changed"
          : "failed",
      ...detail,
    };
  } catch (cause) {
    // A request that never got an answer may still have run on the computer.
    if (sent && !(cause instanceof MobileInboxFailure && cause.category === "rejected"))
      return { status: "refused", reason: "unconfirmed" };
    return {
      status: "refused",
      reason: "failed",
      ...(cause instanceof MobileInboxFailure ? { detail: cause.message } : {}),
    };
  }
}

function pushBeforeOpenMessage(
  outcome: Extract<MobilePushOutcome, { readonly status: "refused" }>,
): string {
  switch (outcome.reason) {
    case "cancelled":
      return "Push was cancelled; no pull request was opened.";
    case "no-branch":
      return "The checkout is not on a branch that can be pushed.";
    case "no-remote":
      return "No repository remote is configured for this branch.";
    case "branch-moved":
    case "changed":
      return "The checkout changed while pushing. Try again.";
    case "unconfirmed":
      return "The push may have reached the remote, but nothing confirmed it. No pull request was opened.";
    case "read-only":
    case "approval-unavailable":
    case "failed":
      return outcome.detail ?? "The branch could not be pushed before opening the pull request.";
  }
}

export type MobileCreatePullRequestOutcome =
  | {
      readonly status: "created";
      readonly number: number;
      readonly url: string;
      readonly existing: boolean;
    }
  | {
      readonly status: "refused";
      readonly message: string;
      readonly targetChanged?: boolean;
      readonly pushed?: boolean;
    };

/**
 * Opens a pull request for a checkout thread's delivery branch (optionally pushing
 * unpushed local commits first). On approval-gated threads, mints a one-use
 * device approval through `confirmOperation` for push and create.
 */
export async function createMobilePullRequest(input: {
  readonly transport: MobileRemoteTransport;
  readonly thread: ThreadWithCheckout;
  readonly title: string;
  readonly body: string;
  readonly baseBranch?: string;
  readonly draft?: boolean;
  readonly pushBeforeOpen?: boolean;
  /** The branch and revision the person reviewed, or the thread's
   * existing delivery branch when explicitly opening without a checkout. */
  readonly shownTarget?: MobilePushTarget | "delivery";
  readonly confirmOperation?: (command: CodeOperationCommand) => Promise<string | undefined>;
}): Promise<MobileCreatePullRequestOutcome> {
  const title = input.title.trim();
  if (title.length === 0) {
    return { status: "refused", message: "Enter a pull request title first." };
  }
  if (input.thread.executionPolicy === "plan") {
    return {
      status: "refused",
      message: "Plan access is read-only; creating a pull request is unavailable.",
    };
  }
  const asks = decidesCodeEffectsByApproval(input.thread.executionPolicy);
  if (asks && input.confirmOperation === undefined) {
    return {
      status: "refused",
      message: "Approval is unavailable on this phone, so no pull request was opened.",
    };
  }
  let pushCompleted = false;
  let createSent = false;
  const refused = (message: string): MobileCreatePullRequestOutcome => ({
    status: "refused",
    ...(pushCompleted ? { pushed: true } : {}),
    message,
  });
  const unconfirmed = "The host did not confirm pull request creation.";
  try {
    // The checkout may stand on another branch than the thread was made for,
    // after a switch or a commit on a new branch. The pull request is for the
    // branch the work is on.
    const { shownTarget, ...ports } = input;
    const changed = (): MobileCreatePullRequestOutcome => ({
      status: "refused",
      targetChanged: true,
      pushed: pushCompleted,
      message: pushCompleted
        ? "The branch was pushed, then the checkout changed. Review the revision again."
        : "The checkout changed. Review the branch and revision again.",
    });
    const trimmedBase = input.baseBranch?.trim();
    let branch: string | undefined;
    if (input.pushBeforeOpen === true) {
      if (
        shownTarget === "delivery" ||
        (shownTarget &&
          shownTarget.branch === (trimmedBase || input.thread.deliveryTarget.proposedBaseBranch))
      )
        return changed();
      const pushed = await pushMobileCodeBranch({
        ...ports,
        ...(shownTarget ? { shownTarget } : {}),
      });
      if (pushed.status !== "pushed") {
        if (
          shownTarget &&
          (pushed.reason === "changed" ||
            pushed.reason === "branch-moved" ||
            pushed.reason === "no-branch" ||
            pushed.reason === "no-remote")
        )
          return changed();
        return { status: "refused", message: pushBeforeOpenMessage(pushed) };
      }
      pushCompleted = true;
      branch = pushed.branch;
    } else if (shownTarget !== "delivery") {
      const target = await readMobilePushTarget(input.transport, input.thread);
      if (shownTarget && target.status === "failed")
        return refused(target.message ?? "The branches could not be read.");
      if (
        shownTarget &&
        (target.status !== "ready" || !sameMobilePushTarget(shownTarget, target.value))
      )
        return changed();
      branch = target.status === "ready" ? target.value.branch : undefined;
    }

    const createBase = decodeCodeOperationCommand({
      kind: "create-pull-request",
      operationId: newOperationId(),
      threadId: input.thread.id,
      checkoutId: input.thread.checkoutId,
      title,
      body: input.body,
      ...(input.draft === true ? { draft: true } : {}),
      ...(trimmedBase !== undefined && trimmedBase.length > 0 ? { baseBranch: trimmedBase } : {}),
      ...(branch === undefined ||
      branch === input.thread.deliveryTarget.branchIntent ||
      branch === (trimmedBase || input.thread.deliveryTarget.proposedBaseBranch)
        ? {}
        : { headBranch: branch }),
      authorization: { kind: "full-access" },
    });
    const createApprovalId = asks ? await input.confirmOperation?.(createBase) : undefined;
    if (asks && createApprovalId === undefined) {
      return refused("Pull request creation was cancelled.");
    }
    // A push or a device confirmation can take a while. Never replace the
    // reviewed branch with a new one after either asynchronous step.
    if (shownTarget && shownTarget !== "delivery" && (input.pushBeforeOpen || asks)) {
      const current = await readMobilePushTarget(input.transport, input.thread);
      if (current.status === "failed")
        return refused(current.message ?? "The branches could not be read.");
      if (current.status !== "ready" || !sameMobilePushTarget(shownTarget, current.value))
        return changed();
    }
    const create = decodeCodeOperationCommand({
      ...createBase,
      authorization:
        createApprovalId === undefined
          ? { kind: "full-access" }
          : { kind: "approved", approvalId: createApprovalId as CodeApprovalId },
    });
    createSent = true;
    const created = await executeMobileCodeOperation(input.transport, create);
    if (created.kind === "operation-failed") {
      return refused(created.failure.message);
    }
    if (created.kind === "pull-request-state") {
      if (created.state === "created" || created.state === "existing") {
        return {
          status: "created",
          number: created.number,
          url: created.url,
          existing: created.state === "existing",
        };
      }
      if (created.state === "unavailable" || created.state === "failed") {
        const message =
          created.failureCode === "auth"
            ? "Sign in to GitHub on your computer before opening a pull request."
            : created.failureCode === "no-remote"
              ? "No repository remote is configured for this branch."
              : created.failureCode === "invalid-base"
                ? "That base branch could not be found on the remote."
                : created.failureCode === "dirty"
                  ? "Commit or stash local changes before opening a pull request."
                  : "The pull request could not be opened on the host.";
        return refused(message);
      }
    }
    return refused(unconfirmed);
  } catch (cause) {
    if (
      createSent &&
      !(
        cause instanceof MobileInboxFailure &&
        (cause.category === "rejected" || cause.category === "tools-changed")
      )
    )
      return refused(unconfirmed);
    return refused(
      cause instanceof MobileInboxFailure
        ? cause.message
        : "The pull request could not be created.",
    );
  }
}

export type MobilePullBranchOutcome =
  | { readonly status: "ok" }
  | { readonly status: "refused"; readonly message: string };

/**
 * Fast-forwards a checkout thread's checkout to its delivery remote branch of the
 * same name (`observe-git` -> `pull-git`). Never merges or rebases.
 */
export async function pullMobileCodeBranch(input: {
  readonly transport: MobileRemoteTransport;
  readonly thread: ThreadWithCheckout;
  readonly confirmOperation?: (command: CodeOperationCommand) => Promise<string | undefined>;
}): Promise<MobilePullBranchOutcome> {
  if (input.thread.executionPolicy === "plan") {
    return { status: "refused", message: "Plan access is read-only; pulling is unavailable." };
  }
  try {
    const observed = await executeMobileCodeOperation(
      input.transport,
      decodeCodeOperationCommand({
        kind: "observe-git",
        operationId: newOperationId(),
        gitOperationId: newOperationId(),
        threadId: input.thread.id,
        checkoutId: input.thread.checkoutId,
        maxDiffBytes: 1,
      }),
    );
    if (observed.kind === "operation-failed") {
      return { status: "refused", message: observed.failure.message };
    }
    if (observed.kind !== "git-observed" || observed.head.kind !== "branch") {
      return { status: "refused", message: "The checkout is not on a branch that can be pulled." };
    }
    const command = decodeCodeOperationCommand({
      kind: "pull-git",
      operationId: newOperationId(),
      gitOperationId: newOperationId(),
      threadId: input.thread.id,
      checkoutId: input.thread.checkoutId,
      expectedStateToken: observed.stateToken,
      expectedHeadOid: observed.head.oid,
    });
    if (
      decidesCodeEffectsByApproval(input.thread.executionPolicy) &&
      input.confirmOperation !== undefined
    ) {
      const approvalId = await input.confirmOperation(command);
      if (approvalId === undefined) {
        return { status: "refused", message: "The pull was not approved." };
      }
    }
    const result = await executeMobileCodeOperation(input.transport, command);
    if (result.kind === "operation-failed") {
      return { status: "refused", message: result.failure.message };
    }
    if (result.kind !== "git-mutation-state" || result.mutation !== "pull") {
      return { status: "refused", message: "This computer did not answer the pull." };
    }
    if (result.state === "completed") return { status: "ok" };
    return {
      status: "refused",
      message:
        result.reason === "not-fast-forward"
          ? "This branch and its remote have both moved on. Merge or rebase it on your computer; nothing was changed."
          : result.reason === "no-remote-branch"
            ? "The remote has no branch with this name."
            : result.reason === "stale-state"
              ? "The checkout changed while pulling. Try again."
              : (result.detail ?? "The branch could not be pulled."),
    };
  } catch (cause) {
    return {
      status: "refused",
      message:
        cause instanceof MobileInboxFailure
          ? cause.message
          : "The branch could not be pulled. Reconnect and retry.",
    };
  }
}

const TERMINAL_BROWSER_GRANT_REFUSALS: Readonly<Record<TerminalBrowserGrantRefusalReason, string>> =
  {
    "not-local-window":
      "Only the person at a window on this computer can change Browser access for a terminal.",
    [THREAD_PROTOCOL.checkoutRequired]: "This terminal cannot use the Browser.",
    "thread-not-active":
      "This thread is archived or settled, so its terminal cannot change Browser access.",
    "window-cannot-open-thread": "This session cannot open this thread's Project.",
    "browser-unavailable": "This thread has no Browser to lend.",
    "terminal-already-granted": "This terminal can already use the Browser.",
    "no-live-grant": "This terminal was not using the Browser.",
    "grant-unavailable": "Octant could not change Browser access for this terminal.",
  };

/** Revokes an active Terminal Browser grant on a checkout thread terminal without stopping the shell. */
export async function revokeMobileTerminalBrowserGrant(input: {
  readonly transport: MobileRemoteTransport;
  readonly thread: Pick<ThreadWithCheckout, "id" | "checkoutId">;
  readonly terminalId: string;
}): Promise<
  | { readonly status: "revoked"; readonly result: CodeOperationResult }
  | { readonly status: "refused"; readonly message: string }
> {
  const command = decodeCodeOperationCommand({
    kind: "revoke-terminal-browser-grant",
    operationId: globalThis.crypto.randomUUID(),
    threadId: input.thread.id,
    checkoutId: input.thread.checkoutId,
    terminalId: input.terminalId,
  });
  try {
    const result = await executeMobileCodeOperation(input.transport, command);
    if (result.kind === "operation-failed") {
      return { status: "refused", message: result.failure.message };
    }
    if (result.kind !== "terminal-state") {
      return {
        status: "refused",
        message: "The host did not confirm Browser access was revoked.",
      };
    }
    const grant = result.browserGrant;
    if (grant?.status === "revoked") {
      return { status: "revoked", result };
    }
    if (grant?.status === "refused") {
      return { status: "refused", message: TERMINAL_BROWSER_GRANT_REFUSALS[grant.reason] };
    }
    return {
      status: "refused",
      message: "The host did not confirm Browser access was revoked.",
    };
  } catch (cause) {
    return {
      status: "refused",
      message:
        cause instanceof MobileInboxFailure
          ? cause.message
          : "Could not revoke Browser access for that terminal.",
    };
  }
}

/** How one read of a running Code operation's event frames ended. */
export type MobileCodeOperationFollow =
  /** The host closed the answer; its frames were handed over as they came. */
  | { readonly status: "closed" }
  /** The host cannot continue the replay from this cursor: read the conversation again. */
  | { readonly status: "snapshot-required" }
  /** A host without the route: the phone keeps reading the conversation window instead. */
  | { readonly status: "unsupported" };

/**
 * One read of a running Code operation after `afterCursor`, with the provider
 * text already inline. The host is asked to keep the answer open while the
 * turn runs and to send each frame as it is journaled. A host that cannot
 * answers with what it has (at most 100 frames) and closes, or, when nothing
 * follows the cursor yet while the turn runs, with the next frame once it is
 * journaled (at most five seconds later, then possibly nothing). Both reach
 * the caller the same way: `onFrames` gets the frames that arrived together,
 * while the read may still go on, so a reply grows at the cost of its frames
 * and not of the conversation window with every turn's text behind it. The
 * caller asks again from the last frame's cursor. `onHeard` is told each time
 * more of the answer arrives, a quiet host's blank lines too, so a caller can
 * tell a long download from a connection that went silent. A broken read
 * throws; what came before it was handed over.
 */
export async function followMobileCodeOperation(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly operationId: string;
  readonly afterCursor: number;
  readonly onFrames: (frames: ReadonlyArray<CodeOperationStreamFrame>) => void;
  readonly signal?: AbortSignal;
  readonly onHeard?: () => void;
}): Promise<MobileCodeOperationFollow> {
  const { threadId, operationId } = input;
  const response = await input.transport.authenticatedFetch({
    method: "GET",
    path: `/api/code/threads/${encodeURIComponent(threadId)}/operations/${encodeURIComponent(operationId)}/events`,
    query: `?afterCursor=${String(input.afterCursor)}`,
    headers: { accept: `application/x-ndjson, ${HELD_STREAM_MEDIA_TYPE}` },
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (response.status === 409) return { status: "snapshot-required" };
  if (response.status === 404 || response.status === 503) return { status: "unsupported" };
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      "Could not follow the turn on the host.",
    );
  }
  input.onHeard?.();
  // The event schemas load with the first stream, not with the conversation read.
  const { CodeOperationStreamFrame: frameSchema } =
    await import("@octant/contracts/code-operation-events");
  const decodeFrame = decodeHostAnswer(frameSchema);
  let cursor = input.afterCursor;
  // The phone's own Response, which the demo answers with, has no body to follow.
  const batches = response.body
    ? iterateNdjsonLineBatches(response.body, {
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        ...(input.onHeard === undefined ? {} : { onBytes: input.onHeard }),
      })
    : [(await response.text()).split("\n")];
  for await (const lines of batches) {
    const frames: CodeOperationStreamFrame[] = [];
    let ending: "invalid" | "snapshot-required" | undefined;
    for (const line of lines) {
      if (line.trim() === "") continue;
      let frame: CodeOperationStreamFrame;
      try {
        frame = decodeFrame(JSON.parse(line));
      } catch {
        ending = "invalid";
        break;
      }
      if (
        String(frame.threadId) !== threadId ||
        String(frame.operationId) !== operationId ||
        frame.cursor !== cursor + 1
      ) {
        // A gap or a foreign frame: the replay cannot be trusted past here.
        ending = "snapshot-required";
        break;
      }
      cursor = frame.cursor;
      frames.push(frame);
    }
    if (frames.length > 0) input.onFrames(frames);
    if (ending === "snapshot-required") return { status: "snapshot-required" };
    if (ending === "invalid") {
      throw new MobileInboxFailure("unavailable", "The host returned an invalid turn stream.");
    }
  }
  return { status: "closed" };
}
