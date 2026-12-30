import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import type { EventActor } from "@octant/contracts";
import type { PrincipalKind } from "@octant/domain/remote-access-policy";
import type {
  DecisionResolved,
  DecisionSuggestion,
  PendingQuestionDeferral,
  ResolveDecision,
  WaitingAsk,
} from "@octant/contracts/pending-requests";
import {
  decodePendingRequestList,
  MAX_PENDING_REQUESTS,
  type PendingRequest,
  type PendingRequestList,
  type ProductSurfaceSettings,
  type TurnDecisionReview,
  type WindowId,
  type WorkflowQuestionPendingRequest,
} from "@octant/contracts";
import { enabledModes } from "@octant/domain";
import { actsAsHostPerson } from "@octant/domain/remote-access-policy";
import { principalAuthorityKind, type ClientPrincipal } from "./clientPrincipal";
import {
  DecisionHistory,
  decisionKeyFor,
  type DecisionHistoryRead,
} from "./turnDecisions/decisionHistory";

/**
 * Who reads the list: a window of this computer or a paired device, by the
 * service scope its authenticated principal resolved to. The services that
 * hold asks decide differently for the two, so the kind and authenticated
 * principal travel with the scope instead of being guessed from it.
 */
export interface PendingRequestReader {
  readonly kind: PrincipalKind;
  readonly scopeId: WindowId;
  readonly principal?: ClientPrincipal;
}

export interface PendingRequestSources {
  readonly deferrals?: {
    readonly resolved?: (key: string) => boolean;
    readonly resolve?: (change: DecisionResolved, actor?: EventActor) => void;
    readonly read: (key: string) => string | undefined;
    readonly record: (change: PendingQuestionDeferral, actor?: EventActor) => void;
  };
  /**
   * The second opinion on a decision, by the decision's identity key. It
   * reads what is already known and queues a review in the background, so
   * listing never waits on a model.
   */
  readonly reviews?: {
    readonly reviewFor: (
      key: string,
      decision: Extract<PendingRequest, { readonly kind: "decision" }>,
    ) => TurnDecisionReview | undefined;
  };
  readonly now?: () => number;
  readonly readSettings: () => ProductSurfaceSettings;
  /** Work requests this window could answer, under the Work request service's own access check. */
  readonly [THREAD_ROUTE.folder]: (
    windowId: WindowId,
    history?: DecisionHistoryRead,
  ) => Promise<ReadonlyArray<PendingRequest>>;
  /** Code requests this window could answer, under the scope the Code answer commands pass. */
  readonly [THREAD_ROUTE.checkout]: (
    windowId: WindowId,
    history?: DecisionHistoryRead,
  ) => Promise<ReadonlyArray<PendingRequest>>;
  /** Chat questions a running attempt is parked on; Chat has no per-window authority. */
  readonly [THREAD_ROUTE.text]: () => ReadonlyArray<PendingRequest>;
  readonly folderlessSuggestions?: (threadId?: string) => ReadonlyArray<DecisionSuggestion>;
  /**
   * Subagents, and the agent itself, waiting on the person in a thread this
   * window can open. These rows carry no answer: they find the request, and
   * answering stays on the harness session route, in the thread's own approval
   * card or its Agents tab.
   */
  readonly children: (reader: PendingRequestReader) => Promise<ReadonlyArray<PendingRequest>>;
  /**
   * Every other ask waiting on the person that this reader could answer: MCP
   * tool approvals, Project memory and routine proposals, service offers, and
   * Browser approvals and sign-in cards, a host-run turn's among them. Each
   * comes from its holding service's own list for the reader, and is answered
   * through that service's own route.
   */
  readonly asks?: (
    reader: PendingRequestReader,
    imageOffersOnly: boolean,
  ) => ReadonlyArray<WaitingAsk> | Promise<ReadonlyArray<WaitingAsk>>;
  readonly offerHostRun?: string;
  /**
   * Scripted-workflow questions waiting on the host's person. They belong to a
   * run and carry no thread, and the service asks for them only for a reader
   * that sent the read word and is that person.
   */
  readonly workflowQuestions?: (
    reader: PendingRequestReader,
  ) =>
    | ReadonlyArray<WorkflowQuestionPendingRequest>
    | Promise<ReadonlyArray<WorkflowQuestionPendingRequest>>;
}

/**
 * Every approval and question a window can answer, across modes and
 * Projects. It adds no authority of its own: each mode lists only what its
 * existing answer command would admit for this window, and a disabled mode is
 * not asked at all. A mode that cannot be read fails the whole read rather
 * than returning a list that silently leaves its requests out.
 */
export class PendingRequestService {
  readonly #sources: PendingRequestSources;
  readonly #history = new DecisionHistory();

  constructor(sources: PendingRequestSources) {
    this.#sources = sources;
  }

  async defer(
    windowId: WindowId,
    change: PendingQuestionDeferral | ResolveDecision,
    current: () => boolean,
    actor?: EventActor,
    principal?: ClientPrincipal,
  ): Promise<boolean> {
    const attention = this.#sources.deferrals;
    const kind = principal === undefined ? "local-window" : principalAuthorityKind(principal);
    if (attention === undefined || !actsAsHostPerson(kind)) return false;
    if (
      "until" in change &&
      change.until !== null &&
      (!Number.isFinite(Date.parse(change.until)) ||
        Date.parse(change.until) <= (this.#sources.now?.() ?? Date.now()))
    )
      return false;
    const list = await this.list(
      windowId,
      kind,
      principal,
      false,
      change.threadId,
      false,
      change.threadId !== undefined,
      "outcome" in change && change.outcome === "answered" ? change.key : undefined,
    );
    if (!current() || attention.resolved?.(change.key)) return false;
    const modes = enabledModes(this.#sources.readSettings());
    const visible =
      list.requests.some(
        (request) =>
          (request.kind === "decision" || ("until" in change && request.kind === "question")) &&
          request.deferralKey === change.key &&
          modes.includes(request.mode),
      ) ||
      list.suggestions?.some((row) => row.deferralKey === change.key && modes.includes(row.mode));
    if (!visible) return false;
    if ("outcome" in change) {
      if (attention.resolve === undefined) return false;
      attention.resolve({ key: change.key, outcome: change.outcome }, actor);
    } else {
      attention.record({ key: change.key, until: change.until }, actor);
    }
    return true;
  }

  async list(
    windowId: WindowId,
    readerKind: PendingRequestReader["kind"] = "local-window",
    principal?: ClientPrincipal,
    imageOffersOnly = false,
    threadId?: string,
    readsWorkflowQuestions = false,
    readsDecisions = false,
    answeringKey?: string,
  ): Promise<PendingRequestList> {
    const modes = enabledModes(this.#sources.readSettings());
    const reader: PendingRequestReader = {
      kind: readerKind,
      scopeId: windowId,
      ...(principal === undefined ? {} : { principal }),
    };
    const unopened = new Set<PendingRequest>();
    const history: DecisionHistoryRead | undefined =
      readsDecisions && actsAsHostPerson(readerKind)
        ? {
            // The person's own window finds what waits in every Project its
            // sidebar lists; a paired device already reaches them all.
            ...(readerKind === "local-window"
              ? { onUnopened: (request: PendingRequest) => void unopened.add(request) }
              : {}),
            history: this.#history,
            suggestions: [],
            ...(threadId === undefined ? {} : { threadId }),
            ...(answeringKey === undefined ? {} : { answeringKey }),
          }
        : undefined;
    const [work, code, children, waiting, workflowQuestions] = await Promise.all([
      modes.includes(THREAD_ROUTE.folder)
        ? history === undefined
          ? this.#sources[THREAD_ROUTE.folder](windowId)
          : this.#sources[THREAD_ROUTE.folder](windowId, history)
        : [],
      history === undefined
        ? this.#sources[THREAD_ROUTE.checkout](windowId)
        : this.#sources[THREAD_ROUTE.checkout](windowId, history),
      this.#sources.children(reader),
      this.#sources.asks?.(reader, imageOffersOnly) ?? [],
      // A question is the person's to answer and an older reader cannot decode
      // the kind, so neither another principal nor a reader that did not ask
      // is ever listed one.
      readsWorkflowQuestions && actsAsHostPerson(readerKind)
        ? (this.#sources.workflowQuestions?.(reader) ?? [])
        : [],
    ]);
    // One thread's read is narrowed before the cap, so a thread open on a
    // phone sees its own requests however many wait across the host.
    const inThread = (request: PendingRequest | WaitingAsk) =>
      threadId === undefined || ("threadId" in request && String(request.threadId) === threadId);
    const asks = waiting
      .filter((ask) => modes.includes(ask.mode) && inThread(ask))
      .toSorted(
        (left, right) =>
          left.requestedAt.localeCompare(right.requestedAt) ||
          left.askId.localeCompare(right.askId),
      );
    const textRequests = modes.includes(THREAD_ROUTE.text)
      ? this.#sources[THREAD_ROUTE.text]()
      : [];
    const attention = this.#sources.deferrals;
    const now = this.#sources.now?.() ?? Date.now();
    const deferred = (key: string) => {
      const until = attention?.read(key);
      return until !== undefined && Date.parse(until) > now ? { deferredUntil: until } : {};
    };
    const suggestions =
      history === undefined
        ? []
        : [
            ...history.suggestions,
            ...(modes.includes(THREAD_ROUTE.text)
              ? (this.#sources.folderlessSuggestions?.(threadId) ?? [])
              : []),
          ]
            .filter(
              (row) =>
                (threadId === undefined || row.threadId === threadId) &&
                modes.includes(row.mode) &&
                !attention?.resolved?.(row.deferralKey),
            )
            .sort(
              (a, b) =>
                b.requestedAt.localeCompare(a.requestedAt) ||
                a.deferralKey.localeCompare(b.deferralKey),
            );
    const oldestFirst = [
      ...work,
      ...code,
      ...textRequests,
      ...children.filter((request) => modes.includes(request.mode)),
      ...workflowQuestions.filter((request) => modes.includes(request.mode)),
    ]
      .filter(inThread)
      .filter(
        (row) =>
          row.kind !== "decision" ||
          (!attention?.resolved?.(deferralKeyOf(row)) &&
            (!row.historical || history !== undefined)),
      )
      .sort(
        (left, right) =>
          Number(left.kind === "decision" && left.historical === true) -
            Number(right.kind === "decision" && right.historical === true) ||
          left.requestedAt.localeCompare(right.requestedAt) ||
          requestKey(left).localeCompare(requestKey(right)),
      );
    const listed = oldestFirst.slice(0, MAX_PENDING_REQUESTS);
    const answerInThread = listed.flatMap((request) =>
      unopened.has(request) && (request.kind === "question" || request.kind === "decision")
        ? [deferralKeyOf(request)]
        : [],
    );
    return decodePendingRequestList({
      requests: listed.map((full) => {
        const request = unopened.has(full) ? withoutAnswers(full) : full;
        const review =
          // A second opinion is asked once the window opens the Project.
          request.kind === "decision" && !request.historical && !unopened.has(full)
            ? this.#sources.reviews?.reviewFor(deferralKeyOf(request), request)
            : undefined;
        const reviewed = review === undefined ? request : { ...request, review };
        if (
          (request.kind !== "question" && request.kind !== "decision") ||
          this.#sources.deferrals === undefined
        )
          return reviewed;
        // From the whole request, so a snooze holds when the window opens it.
        const deferralKey = deferralKeyOf(full);
        return { ...reviewed, deferralKey, ...deferred(deferralKey) };
      }),
      truncated:
        oldestFirst.length > MAX_PENDING_REQUESTS ||
        suggestions.length > MAX_PENDING_REQUESTS ||
        asks.length > MAX_PENDING_REQUESTS,
      ...(suggestions.length === 0
        ? {}
        : {
            suggestions: suggestions
              .slice(0, MAX_PENDING_REQUESTS)
              .map((row) => ({ ...row, ...deferred(row.deferralKey) })),
          }),
      // Absent when nothing waits, so the list reads as it did before asks.
      ...(asks.length === 0 ? {} : { asks: asks.slice(0, MAX_PENDING_REQUESTS) }),
      ...(answerInThread.length === 0 ? {} : { answerInThread }),
      ...(this.#sources.offerHostRun === undefined
        ? {}
        : { offerHostRun: this.#sources.offerHostRun }),
    });
  }
}

/** A stable tiebreak, so two requests asked in the same millisecond keep one order. */
function requestKey(request: PendingRequest): string {
  if (request.kind === "workflow-question")
    return `${request.mode}:${request.kind}:${String(request.runId)}:${request.requestId}:${request.attempt}`;
  const handle =
    request.kind === "child-approval" || request.kind === "child-question"
      ? `${request.kind}:${String(request.child.runId)}:${request.text}`
      : request.kind === "lead-approval" || request.kind === "lead-question"
        ? `${request.kind}:${request.text}`
        : JSON.stringify(request.answer);
  return `${request.mode}:${String(request.threadId)}:${handle}`;
}

/**
 * A request in a Project the window has not opened, without what lets a list
 * answer it. The answer commands refuse it there, so the row opens the thread.
 */
function withoutAnswers(request: PendingRequest): PendingRequest {
  if (request.kind === "question") return { ...request, options: [] };
  if (request.kind !== "approval" || request.mode !== THREAD_ROUTE.checkout) return request;
  const {
    answers: _answers,
    approves: _approves,
    canRememberForProject: _remember,
    ...found
  } = request;
  return found;
}

function deferralKeyOf(request: PendingRequest): string {
  // A decision is the ask of one finished turn and never changes, while its
  // answer authority follows the thread's current model. So its identity is
  // the turn that asked, and a later turn's decision starts undeferred.
  if (request.kind === "decision") return decisionKeyFor(request);
  // Identity, choices, version and authority context participate. A changed
  // request cannot inherit a former question's attention preference.
  return createHash("sha256").update(JSON.stringify(request)).digest("hex");
}
